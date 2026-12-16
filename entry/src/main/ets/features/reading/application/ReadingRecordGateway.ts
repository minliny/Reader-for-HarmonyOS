import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import util from '@ohos.util';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { JsonObject } from '@reader/core-harmony';
import type { LibraryActivationIdentity, ReaderRuntimeOwnerPort } from '../../../common/ReaderRuntimeOwnerPort';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { openReaderHostPreferences, removeReaderHostPreferencesFromCache, type ReaderHostPreferencesStore } from '../../../app/ReaderHostPreferences';
import { isCurrentRuntimeOwner } from '../../../app/ReaderRuntimeIdentity';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { requireNonNegativeInteger, requireObject, requireString } from '../../../common/reading/ReadingRpcCodec';

export interface ReadingRecordIntent {
  readonly acceptanceId: string;
  readonly bookName: string;
  readonly elapsedMillis: number;
  readonly readAt: number;
}

interface ReadingRecordBinding {
  operationId: string;
  sequence: number;
  deviceId: string;
}

interface LegacyDelta extends ReadingRecordIntent {
  operationId?: string;
  sequence?: number;
  deviceId?: string;
}

interface PendingReadingRecord {
  delta: LegacyDelta;
  confirmed: () => void;
  retired: (error: Error) => void;
}

interface ReadingRecordReceiver {
  scope: string;
  wake: () => void;
}

/** Keeps only an interrupted Runtime's live deltas until a verified same-process successor takes them. */
export class ReadingRecordSuccessorHandoff {
  private readonly retired: Map<string, Map<ReadingRecordIntent, PendingReadingRecord>> = new Map();
  private receiver?: ReadingRecordReceiver;

  observe(scope: string, wake: () => void): void { this.receiver = { scope, wake }; }

  detach(wake: () => void): void {
    if (this.receiver?.wake === wake) this.receiver = undefined;
  }

  hasPending(): boolean { return this.retired.size > 0; }

  receive(scope: string): Map<ReadingRecordIntent, PendingReadingRecord> | undefined {
    const pending = this.retired.get(scope);
    this.retired.delete(scope);
    return pending;
  }

  retain(scope: string, pending: Map<ReadingRecordIntent, PendingReadingRecord>): void {
    const retired = this.retired.get(scope) ?? new Map<ReadingRecordIntent, PendingReadingRecord>();
    for (const [intent, record] of pending) retired.set(intent, record);
    this.retired.set(scope, retired);
    if (this.receiver?.scope === scope) this.receiver.wake();
  }
}

interface VerifiedReadingRecordScope {
  key: string;
  current: () => boolean;
}

export interface ReadingRecordSuccessorPort {
  readonly handoff: ReadingRecordSuccessorHandoff;
  readonly readIdentity: () => Promise<LibraryActivationIdentity | undefined>;
}

interface LegacyJournal extends LegacyDelta {
  phase: string;
  receipt?: unknown;
}

interface LegacyOutbox {
  version: number;
  active?: LegacyDelta;
  tail: LegacyDelta[];
}

const PREFS_NAME = 'reader_read_record_host_v1';
const DEVICE_ID = 'device-id';
const JOURNAL = 'delta-journal-v1';
const OUTBOX = 'delta-outbox-v2';
const PENDING = 'delta-pending-v1';
const LEGACY_OUTBOX_LIMIT = 128;
const LEGACY_OUTBOX_BYTES = 1048576;

class LegacyReadingRecordError extends Error {}

/** Core owns the read-modify-write and the exact receipt. Only legacy deltas ever touch the old outbox. */
export class ReadingRecordGateway {
  private readonly runtime: ReaderRuntimeOwnerPort;
  private readonly lane: AsyncSerialLane = new AsyncSerialLane();
  private readonly pending: Map<ReadingRecordIntent, PendingReadingRecord> = new Map();
  private readonly submitted: WeakMap<ReadingRecordIntent, Promise<void>> = new WeakMap();
  private readonly clocks: Set<() => void> = new Set();
  private retirement?: Promise<void>;
  private device?: string;
  private migrated: boolean = false;
  private active: (() => boolean) | undefined;
  private readonly disposeReset: () => void;
  private readonly captureActivation: () => () => boolean;
  private readonly successor?: ReadingRecordSuccessorPort;
  private verifiedScope?: VerifiedReadingRecordScope;
  private retiredScope?: string;
  private readonly wakeSuccessor: () => void = (): void => {
    if (this.retirement === undefined) void this.recover().catch((error: Error): void => this.report(error));
  };

  constructor(runtime: ReaderRuntimeOwnerPort, active: () => boolean = (): boolean => isCurrentRuntimeOwner(runtime),
    captureActivation: () => () => boolean = (): (() => boolean) => (): boolean => true,
    successor?: ReadingRecordSuccessorPort) {
    this.runtime = runtime;
    this.active = active;
    this.captureActivation = captureActivation;
    this.successor = successor;
    this.disposeReset = registerLibraryActivationCacheReset((): void => {
      this.verifiedScope = undefined;
      this.successor?.handoff.detach(this.wakeSuccessor);
      this.retirePending();
    }, runtime);
  }

  currentDeviceId(): Promise<string> {
    return this.lane.enqueue((): Promise<string> => this.deviceId());
  }

  private async deviceId(): Promise<string> {
    this.assertCurrent();
    return this.device ??= await this.loadDeviceId();
  }

  createIntent(bookName: string, elapsedMillis: number, readAt: number): ReadingRecordIntent {
    const intent = { acceptanceId: util.generateRandomUUID(), bookName: bookName.trim(), elapsedMillis, readAt };
    this.decodeDelta(intent);
    return intent;
  }

  observeClockRetirement(retire: () => void): () => void {
    this.clocks.add(retire);
    return (): void => { this.clocks.delete(retire); };
  }

  handoff(intent: ReadingRecordIntent): Promise<void> {
    const submitted = this.submitted.get(intent);
    if (submitted !== undefined) return submitted;
    const delta = this.decodeDelta(intent);
    const retirement = this.retirement;
    if (retirement === undefined) this.assertCurrent();
    const confirmed = new Promise<void>((resolve: () => void, reject: (error: Error) => void): void => {
      const record: PendingReadingRecord = { delta, confirmed: resolve, retired: reject };
      if (retirement === undefined) {
        this.pending.set(intent, record);
        this.wakeSuccessor();
      } else {
        const forward = (): void => {
          const scope = this.retiredScope;
          if (scope === undefined || this.successor === undefined) {
            reject(new Error('阅读时长没有可核验的后继服务。'));
            return;
          }
          const late = new Map<ReadingRecordIntent, PendingReadingRecord>();
          late.set(intent, record);
          this.successor.handoff.retain(scope, late);
        };
        void retirement.then(forward, forward);
      }
    });
    this.submitted.set(intent, confirmed);
    return confirmed;
  }

  recover(): Promise<void> {
    const activation = this.captureActivation();
    const current = (): boolean => this.current() && activation();
    return this.lane.enqueue(async (): Promise<void> => {
      if (!current()) return;
      await this.receiveRetired(current);
      if (!current()) return;
      if (!this.migrated) {
        try {
          await this.drainLegacy(current);
        } catch (error) {
          // Invalid or superseded records cannot be replayed safely. Keep their
          // bytes and let the current reader keep recording against Core's head.
          if (!(error instanceof LegacyReadingRecordError)) throw error;
          this.report(error);
        }
        this.migrated = true;
      }
      for (const [intent, pending] of this.pending) {
        const delta = pending.delta;
        const receipt = await this.readHead(current);
        const sequence = this.sequence(receipt);
        if (delta.sequence === undefined) Object.assign(delta, this.assign(await this.deviceId(), sequence));
        await this.accumulate(delta, receipt, current);
        this.pending.delete(intent);
        pending.confirmed();
      }
    });
  }

  stopBackground(): Promise<void> {
    if (this.retirement === undefined) {
      for (const retire of this.clocks) retire();
      this.clocks.clear();
      this.successor?.handoff.detach(this.wakeSuccessor);
      const activation = this.captureActivation();
      const current = (): boolean => this.current() && activation();
      this.retirement = this.recover().finally(async (): Promise<void> => {
        const scope = await this.retirementScope(current);
        if (scope !== undefined && this.successor !== undefined && current()) {
          this.retiredScope = scope;
          if (this.pending.size > 0) {
            this.successor.handoff.retain(scope, this.pending);
            this.pending.clear();
          }
        }
        this.active = undefined;
        this.disposeReset();
        this.retirePending();
      });
    }
    return this.retirement;
  }

  private async receiveRetired(current: () => boolean): Promise<void> {
    const handoff = this.successor?.handoff;
    if (handoff === undefined) return;
    const hasRetired = handoff.hasPending();
    if (!hasRetired && this.verifiedScope?.current() === true) return;
    const scope = await this.successorScope(current);
    if (scope === undefined || !current()) return;
    if (this.verifiedScope?.current() !== true) this.verifiedScope = { key: scope, current };
    if (this.retirement === undefined) handoff.observe(scope, this.wakeSuccessor);
    if (!hasRetired) return;
    const retired = handoff.receive(scope);
    if (retired === undefined) return;
    for (const [intent, record] of this.pending) retired.set(intent, record);
    this.pending.clear();
    for (const [intent, record] of retired) this.pending.set(intent, record);
  }

  private async retirementScope(current: () => boolean): Promise<string | undefined> {
    const observed = await this.successorScope(current);
    const verified = this.verifiedScope;
    if (verified?.current() !== true) return observed;
    // A temporary read failure does not revoke an identity already proved
    // in this activation. A contradictory observation cannot inherit it.
    return observed === undefined || observed === verified.key ? verified.key : undefined;
  }

  private async successorScope(current: () => boolean): Promise<string | undefined> {
    if (!current() || this.successor === undefined) return undefined;
    try {
      const identity = await this.successor.readIdentity();
      if (!current() || !identity?.libraryId || !identity.writerInstanceId) return undefined;
      const directory = readerHostFilesDirectory(this.runtime.getUIAbilityContext().filesDir);
      return JSON.stringify([directory, identity.libraryId, identity.writerInstanceId]);
    } catch (error) {
      this.report(error as Error);
      return undefined;
    }
  }

  private retirePending(): void {
    for (const pending of this.pending.values()) pending.retired(new Error('阅读时长未获 Core 确认，服务已退役。'));
    this.pending.clear();
  }

  private async loadDeviceId(): Promise<string> {
    const store = await this.open();
    const value = await store.get(DEVICE_ID, '');
    this.assertCurrent();
    if (typeof value !== 'string') throw new Error('Invalid reading record device identity');
    const id = value.trim() || `harmony-${util.generateRandomUUID()}`;
    if (id !== value) await store.put(DEVICE_ID, id);
    await store.flush();
    this.assertCurrent();
    return id;
  }

  private async drainLegacy(current: () => boolean): Promise<void> {
    // A failed flush can leave staged deletions visible in the hot handle.
    // Reopen from disk before trusting absence or advancing Core's only receipt.
    await removeReaderHostPreferencesFromCache(this.runtime.getUIAbilityContext(), PREFS_NAME);
    const store = await this.open();
    const rawOutbox = await this.readLegacy(store, OUTBOX);
    const rawJournal = await this.readLegacy(store, JOURNAL);
    const rawPending = await this.readLegacy(store, PENDING);
    if (rawOutbox === undefined && rawJournal === undefined && rawPending === undefined) return;
    const deltas = this.legacyDeltas(rawOutbox, rawJournal, rawPending);
    // Consolidate only previously saved records before the first replay. One
    // Preferences flush commits all three keys, including removals of aliases.
    if (rawJournal !== undefined || rawPending !== undefined) {
      await this.saveLegacy(store, deltas, current);
    }
    while (deltas.length > 0) {
      const active = deltas[0];
      const receipt = await this.readHead(current);
      const sequence = this.sequence(receipt);
      if (active.sequence === undefined) Object.assign(active, this.assign(await this.deviceId(), sequence));
      // The legacy row and its exact Core identity must be durable before dispatch.
      await this.saveLegacy(store, deltas, current);
      await this.accumulate(active, receipt, current);
      deltas.shift();
      await this.saveLegacy(store, deltas, current);
    }
  }

  private async readLegacy(store: ReaderHostPreferencesStore, key: string): Promise<unknown> {
    const value = await store.get(key, '');
    if (value === '') return undefined;
    if (typeof value !== 'string') throw new LegacyReadingRecordError('旧阅读时长格式无效，原记录已保留。');
    if (key === OUTBOX && this.byteLength(value) > LEGACY_OUTBOX_BYTES)
      throw new LegacyReadingRecordError('旧阅读时长暂存超限，原记录已保留。');
    try { return JSON.parse(value) as unknown; }
    catch (_) { throw new LegacyReadingRecordError('旧阅读时长格式无效，原记录已保留。'); }
  }

  private legacyDeltas(rawOutbox: unknown, rawJournal: unknown, rawPending: unknown): LegacyDelta[] {
    const deltas: Map<string, LegacyDelta> = new Map();
    let confirmed: LegacyDelta | undefined;
    if (rawJournal !== undefined) {
      const journal = rawJournal as LegacyJournal;
      const delta = this.decodeDelta(journal);
      if (delta.sequence === undefined) throw new LegacyReadingRecordError('旧阅读时长流水身份缺失。');
      if (journal.phase === 'confirmed') {
        this.checkReceipt(journal.receipt, delta);
        confirmed = delta;
      } else if (journal.phase === 'pending') deltas.set(delta.acceptanceId, delta);
      else throw new LegacyReadingRecordError('旧阅读时长流水阶段无效。');
    }
    const remaining: LegacyDelta[] = [];
    if (rawOutbox !== undefined) {
      const outbox = rawOutbox as LegacyOutbox;
      if (!outbox || outbox.version !== 2 || !Array.isArray(outbox.tail) ||
        outbox.tail.length + (outbox.active === undefined ? 0 : 1) > LEGACY_OUTBOX_LIMIT) {
        throw new LegacyReadingRecordError('旧阅读时长暂存格式无效，原记录已保留。');
      }
      const ids = new Set<string>();
      const rows = outbox.active === undefined ? outbox.tail : [outbox.active, ...outbox.tail];
      for (const item of rows) {
        const delta = this.decodeDelta(item);
        if (ids.has(delta.acceptanceId)) {
          throw new LegacyReadingRecordError('旧阅读时长暂存标识重复，原记录已保留。');
        }
        ids.add(delta.acceptanceId);
        remaining.push(delta);
      }
    }
    if (rawPending !== undefined) {
      if (!Array.isArray(rawPending)) throw new LegacyReadingRecordError('旧阅读时长队列无效，原记录已保留。');
      for (const item of rawPending as unknown[]) remaining.push(this.decodeDelta(item));
    }
    for (const delta of remaining) {
      const prior = confirmed?.acceptanceId === delta.acceptanceId ? confirmed : deltas.get(delta.acceptanceId);
      if (prior !== undefined) {
        if (prior.bookName !== delta.bookName || prior.elapsedMillis !== delta.elapsedMillis || prior.readAt !== delta.readAt ||
          (prior.sequence !== undefined && delta.sequence !== undefined && prior.operationId !== delta.operationId)) {
          throw new LegacyReadingRecordError('旧阅读时长标识冲突，原记录已保留。');
        }
        if (prior.sequence === undefined && delta.sequence !== undefined) deltas.set(delta.acceptanceId, delta);
      } else deltas.set(delta.acceptanceId, delta);
    }
    return Array.from(deltas.values());
  }

  private async saveLegacy(store: ReaderHostPreferencesStore, deltas: LegacyDelta[],
    current: () => boolean): Promise<void> {
    if (!current()) throw new Error('阅读时长服务已退役。');
    const encodedDeltas = deltas.map((delta: LegacyDelta): string => JSON.stringify(delta));
    let count = 0;
    let bytes = 40;
    while (count < encodedDeltas.length && count < LEGACY_OUTBOX_LIMIT) {
      bytes += this.byteLength(encodedDeltas[count]) + 1;
      if (bytes > LEGACY_OUTBOX_BYTES) break;
      count += 1;
    }
    if (deltas.length > 0 && count === 0) throw new LegacyReadingRecordError('旧阅读时长暂存超限，原记录已保留。');
    const pending = JSON.stringify(deltas.slice(count));
    if (this.byteLength(pending) > LEGACY_OUTBOX_BYTES)
      throw new LegacyReadingRecordError('旧阅读时长队列超限，原记录已保留。');
    if (count === 0) await store.delete(OUTBOX);
    else {
      const snapshot: LegacyOutbox = { version: 2, active: deltas[0], tail: deltas.slice(1, count) };
      await store.put(OUTBOX, JSON.stringify(snapshot));
    }
    if (count === deltas.length) await store.delete(PENDING);
    else await store.put(PENDING, pending);
    await store.delete(JOURNAL);
    await store.flush();
  }

  private decodeDelta(raw: unknown): LegacyDelta {
    const delta = raw as LegacyDelta;
    if (!delta || typeof delta.acceptanceId !== 'string' || !delta.acceptanceId || delta.acceptanceId.length > 256 ||
      typeof delta.bookName !== 'string' || !delta.bookName.trim() || this.byteLength(delta.bookName) > 4096 ||
      !Number.isSafeInteger(delta.elapsedMillis) || delta.elapsedMillis <= 0 ||
      !Number.isSafeInteger(delta.readAt) || delta.readAt < 0) {
      throw new LegacyReadingRecordError('阅读时长条目无效，原记录已保留。');
    }
    if ((delta.sequence !== undefined || delta.deviceId !== undefined || delta.operationId !== undefined) &&
      (!Number.isSafeInteger(delta.sequence) || (delta.sequence ?? 0) < 1 ||
      typeof delta.deviceId !== 'string' || !delta.deviceId || this.byteLength(delta.deviceId) > 128 ||
      delta.operationId !== `${delta.deviceId}/${delta.sequence}`)) {
      throw new LegacyReadingRecordError('阅读时长流水身份无效，原记录已保留。');
    }
    return {
      acceptanceId: delta.acceptanceId, bookName: delta.bookName, elapsedMillis: delta.elapsedMillis, readAt: delta.readAt,
      operationId: delta.operationId, sequence: delta.sequence, deviceId: delta.deviceId,
    };
  }

  private assign(deviceId: string, head: number): ReadingRecordBinding {
    const sequence = head + 1;
    if (!Number.isSafeInteger(sequence)) throw new Error('阅读时长流水号已达到上限。');
    return { sequence, operationId: `${deviceId}/${sequence}`, deviceId };
  }

  private async readHead(current: () => boolean): Promise<JsonObject | undefined> {
    const result = await this.runtime.request('read-record.accumulate-receipt', {}, {
      canDispatch: current, timeoutMs: 15000,
    });
    const raw = result.data['receipt'];
    return raw === null ? undefined : requireObject(raw, 'invalid reading record head');
  }

  private sequence(receipt?: JsonObject): number {
    return receipt === undefined ? 0 : requireNonNegativeInteger(receipt, 'sequence', 'invalid reading record head');
  }

  private async accumulate(delta: LegacyDelta, receipt: JsonObject | undefined, current: () => boolean): Promise<void> {
    if (!current()) throw new Error('阅读时长服务已退役。');
    const sequence = delta.sequence;
    const head = this.sequence(receipt);
    if (sequence === undefined || sequence < head || sequence > head + 1) {
      throw new LegacyReadingRecordError('旧阅读时长流水与 Core 水位不连续，原记录已保留。');
    }
    if (sequence === head) {
      this.checkReceipt(receipt, delta);
      return;
    }
    const result = await this.runtime.request('read-record.accumulate', {
      operationId: delta.operationId, sequence, deviceId: delta.deviceId,
      bookName: delta.bookName, elapsedMillis: delta.elapsedMillis, readAt: delta.readAt,
    }, { canDispatch: current, timeoutMs: 15000 });
    this.checkReceipt(result.data['receipt'], delta);
  }

  private checkReceipt(value: unknown, delta: LegacyDelta): void {
    try {
      const raw = requireObject(value, 'invalid reading record receipt');
      const record = requireObject(raw['record'], 'invalid reading record');
      if (raw['operationId'] !== delta.operationId || raw['sequence'] !== delta.sequence || raw['deviceId'] !== delta.deviceId ||
        raw['bookName'] !== delta.bookName || raw['author'] !== '' || raw['elapsedMillis'] !== delta.elapsedMillis ||
        raw['readAt'] !== delta.readAt || requireString(record, 'deviceId', '') !== delta.deviceId ||
        requireString(record, 'bookName', '') !== delta.bookName || record['lastRead'] !== delta.readAt ||
        requireNonNegativeInteger(record, 'readTime', '') < delta.elapsedMillis) throw new Error('receipt mismatch');
    } catch (_) {
      throw new LegacyReadingRecordError('阅读时长回执与原记录不一致，已拒绝再次累计。');
    }
  }

  private open(): Promise<ReaderHostPreferencesStore> {
    return openReaderHostPreferences(this.runtime.getUIAbilityContext(), PREFS_NAME);
  }

  private current(): boolean { return this.active?.() === true; }
  private assertCurrent(): void { if (!this.current()) throw new Error('阅读时长服务已退役。'); }
  private byteLength(value: string): number { return new util.TextEncoder().encodeInto(value)?.byteLength ?? 0; }
  private report(error: Error): void {
    hilog.warn(0x5244, 'Reader', 'Reading duration: %{private}s', error.message);
  }
}
