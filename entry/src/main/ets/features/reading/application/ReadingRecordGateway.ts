import { readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import preferences from '@ohos.data.preferences';
import util from '@ohos.util';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { JsonObject } from '@reader/core-harmony';
import type { ReaderRuntimeOwnerPort } from '../../../common/ReaderRuntimeOwnerPort';
import { getCurrentRuntimeOwner, isCurrentRuntimeOwner } from '../../../app/ReaderRuntimeIdentity';
import {
  ReadingRecordIntent,
  ReadingRecordRecoveryError,
  type ReadingRecord,
  type ReadingRecordReceipt,
  type ReadingRecordRecoveryState,
} from './ReaderReadingRecordState';

const READING_RECORD_PREFERENCES_NAME = 'reader_read_record_host_v1';
const READING_RECORD_DEVICE_ID_KEY = 'device-id';
const ACTIVE_JOURNAL_KEY = 'delta-journal-v1';
const PENDING_QUEUE_KEY = 'delta-pending-v1';
const LEGACY_OUTBOX_KEY = 'delta-outbox-v2';

export type { ReadingRecord } from './ReaderReadingRecordState';

type ReadingRecordErrorMetadata = { name?: string; code?: string | number; event?: { error?: { code?: string } } };
type LegacyOutboxPayload = { version?: number; active?: ReadingRecordIntent; tail?: ReadingRecordIntent[] };
type ActiveJournalPayload = {
  phase: 'pending' | 'confirmed'; acceptanceId: string; deviceId: string; bookName: string;
  elapsedMillis: number; readAt: number; operationId: string; sequence: number; receipt?: ReadingRecordReceipt;
};
type PendingSlotPayload = { acceptanceId: string; bookName: string; elapsedMillis: number; readAt: number };

/** Core RPC gateway for reading-time deltas with single-slot pre-dispatch
 * journal (`delta-journal-v1`), compact unassigned coalescing (`delta-pending-v1`),
 * and per-item atomic legacy `delta-outbox-v2` upgrade drain. */
export class ReadingRecordGateway {
  private readonly runtimeOwner: ReaderRuntimeOwnerPort;
  private store: preferences.Preferences | undefined = undefined;
  private deviceIdTask: Promise<string> | undefined = undefined;
  private writeTail: Promise<void> = Promise.resolve();
  private storeTail: Promise<void> = Promise.resolve();
  private legacyDrained: boolean = false;
  private pendingLoaded: boolean = false;
  private readonly settledAcceptanceIds: Set<string> = new Set<string>();
  private readonly acceptedObjects: WeakSet<ReadingRecordIntent> = new WeakSet<ReadingRecordIntent>();
  private readonly inbox: Map<string, ReadingRecordIntent> = new Map<string, ReadingRecordIntent>();
  private activeIntent: ReadingRecordIntent | undefined = undefined;
  private backgroundTask: Promise<void> | undefined;
  private retryTimer: number = -1;
  private retryDelay: number = 1000;
  private stopped: boolean = false;
  private dirty: boolean = false;
  private lastError: string = '';
  private lastConfirmedReadAt: number = 0;

  constructor(runtimeOwner: ReaderRuntimeOwnerPort = getCurrentRuntimeOwner() as ReaderRuntimeOwnerPort) {
    this.runtimeOwner = runtimeOwner;
  }

  handoff(intent: ReadingRecordIntent): void {
    if (this.acceptedObjects.has(intent)) return;
    if (this.stopped || !isCurrentRuntimeOwner(this.runtimeOwner)) {
      throw new ReadingRecordRecoveryError('pending', '阅读时长服务已退役，待核对时长已保留。');
    }
    this.checkUnassignedIntent(intent);
    const existing = this.inbox.get(intent.bookName);
    this.inbox.set(intent.bookName, existing === undefined ? intent : this.mergeElapsed(existing, intent));
    this.acceptedObjects.add(intent);
    this.dirty = true;
    void this.persistPendingInbox().catch((error: Error): void => this.noteFailure(error));
    void this.recover();
  }

  recoveryState(): ReadingRecordRecoveryState {
    const pending = Array.from(this.inbox.values());
    if (this.activeIntent !== undefined) pending.push(this.activeIntent);
    return {
      pendingBooks: new Set<string>(pending.map((item) => item.bookName)).size,
      pendingMillis: pending.reduce((total, item) => Math.min(Number.MAX_SAFE_INTEGER, total + item.elapsedMillis), 0),
      memoryOnlyBooks: this.dirty ? this.inbox.size : 0,
      durable: this.legacyDrained && !this.dirty && this.inbox.size === 0 && this.activeIntent === undefined,
      recovering: this.backgroundTask !== undefined,
      lastError: this.lastError,
      lastConfirmedReadAt: this.lastConfirmedReadAt,
    };
  }

  recover(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.backgroundTask !== undefined) return this.backgroundTask;
    if (this.retryTimer >= 0) { clearTimeout(this.retryTimer); this.retryTimer = -1; }
    const work = this.drainPending().then((): void => {
      this.retryDelay = 1000;
      if (this.inbox.size === 0 && this.activeIntent === undefined) this.lastError = '';
    }).catch((error: Error): void => this.noteFailure(error));
    const observed = work.finally((): void => {
      if (this.backgroundTask === observed) this.backgroundTask = undefined;
      if (!this.stopped && (this.lastError.length > 0 || this.inbox.size > 0 || this.activeIntent !== undefined)) {
        this.retryTimer = setTimeout((): void => { this.retryTimer = -1; void this.recover(); }, this.retryDelay);
        this.retryDelay = Math.min(60000, this.retryDelay * 2);
      }
    });
    this.backgroundTask = observed;
    return observed;
  }

  stopBackground(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.retryTimer >= 0) clearTimeout(this.retryTimer);
    this.retryTimer = -1;
  }

  currentDeviceId(): Promise<string> {
    this.assertCurrent();
    return this.deviceId().then((id: string): string => { this.assertCurrent(); return id; });
  }

  createIntent(bookName: string, elapsedMillis: number, readAt: number): ReadingRecordIntent {
    const normalized = bookName.trim();
    if (normalized.length === 0 || this.utf8Bytes(normalized) > 4096 ||
      !Number.isSafeInteger(elapsedMillis) || elapsedMillis <= 0 ||
      !Number.isSafeInteger(readAt) || readAt < 0) {
      throw new Error('read-record delta requires valid identity/time');
    }
    return new ReadingRecordIntent(util.generateRandomUUID(), normalized, elapsedMillis, readAt);
  }

  async accumulate(intent: ReadingRecordIntent): Promise<ReadingRecord> {
    const prior = this.writeTail;
    let release: () => void = (): void => {};
    this.writeTail = new Promise<void>((resolve): void => { release = resolve; });
    await prior;
    let stage = 'accumulate.owner';
    try {
      this.assertCurrent();
      stage = 'store.open';
      const store = await this.ensureStore();
      stage = 'journal.read';
      let journal = await this.readActiveJournal(store);
      if (journal !== undefined) {
        if (journal.acceptanceId === intent.acceptanceId) this.checkJournalMatchesIntent(journal, intent);
        const record = await this.settleJournal(store, journal);
        this.lastConfirmedReadAt = Math.max(this.lastConfirmedReadAt, journal.readAt);
        await this.removeAcceptanceFromPendingStores(store, journal.acceptanceId);
        await this.clearKey(store, ACTIVE_JOURNAL_KEY);
        if (journal.acceptanceId === intent.acceptanceId) {
          intent.operationId = journal.operationId;
          intent.sequence = journal.sequence;
          intent.deviceId = journal.deviceId;
          return record;
        }
      }
      stage = 'receipt.read';
      const head = await this.readHead();
      stage = 'receipt.check';
      if (intent.sequence !== undefined || intent.operationId !== undefined || intent.deviceId !== undefined) {
        journal = this.assignedJournal(intent);
        if (head !== undefined && head.sequence > journal.sequence) {
          throw new ReadingRecordRecoveryError('blocked', '当前流水已越过这段待核对时长，最新回执无法证明它是否已累计。');
        }
        if (head?.sequence === journal.sequence) {
          this.checkReceipt(head, journal);
          journal = { ...journal, phase: 'confirmed', receipt: head };
        } else if ((head?.sequence ?? 0) !== journal.sequence - 1) {
          throw new ReadingRecordRecoveryError('blocked', '阅读时长水位与原流水不连续，无法安全继续。');
        }
      } else {
        const watermark = head?.sequence ?? 0;
        if (!Number.isSafeInteger(watermark) || watermark >= Number.MAX_SAFE_INTEGER) {
          throw new ReadingRecordRecoveryError('blocked', '阅读时长流水号已达到上限，不能重置或继续累计。');
        }
        stage = 'device.identity';
        const deviceId = await this.deviceId();
        const sequence = watermark + 1;
        journal = {
          phase: 'pending', acceptanceId: intent.acceptanceId, deviceId,
          bookName: intent.bookName, elapsedMillis: intent.elapsedMillis, readAt: intent.readAt,
          operationId: `${deviceId}/${sequence}`, sequence,
        };
        intent.operationId = journal.operationId;
        intent.sequence = sequence;
        intent.deviceId = deviceId;
      }
      await this.writeActiveJournal(store, journal);
      const settled = await this.settleJournal(store, journal);
      this.lastConfirmedReadAt = Math.max(this.lastConfirmedReadAt, journal.readAt);
      await this.removeAcceptanceFromPendingStores(store, journal.acceptanceId);
      await this.clearKey(store, ACTIVE_JOURNAL_KEY);
      return settled;
    } catch (error) {
      throw this.diagnosticError(stage, error);
    } finally {
      release();
    }
  }

  private async drainPending(): Promise<void> {
    await this.serializedStore(async (): Promise<void> => {
      this.assertCurrent();
      await this.ensureStore();
    });
    const store = await this.ensureStore();
    if (!this.legacyDrained) {
      await this.drainLegacyOutboxAndJournal(store);
      this.legacyDrained = true;
    }
    let diskPending = await this.readPendingSlots(store);
    while (!this.stopped && diskPending.length > 0) {
      const slot = diskPending[0];
      if (this.activeIntent?.acceptanceId === slot.acceptanceId ||
        this.settledAcceptanceIds.has(slot.acceptanceId) ||
        Array.from(this.inbox.values()).some((item) => item.acceptanceId === slot.acceptanceId)) {
        diskPending = diskPending.slice(1);
        continue;
      }
      const restored = new ReadingRecordIntent(slot.acceptanceId, slot.bookName, slot.elapsedMillis, slot.readAt);
      this.activeIntent = restored;
      await this.accumulate(restored);
      this.activeIntent = undefined;
      diskPending = await this.readPendingSlots(store);
    }
    this.pendingLoaded = true;
    await this.persistPendingInbox();
    if (this.activeIntent !== undefined) {
      const settling = this.activeIntent;
      await this.accumulate(settling);
      this.activeIntent = undefined;
    }
    while (!this.stopped && this.inbox.size > 0) {
      const next = this.inbox.entries().next();
      if (next.done) break;
      const [bookName, intent] = next.value;
      this.inbox.delete(bookName);
      // Numbered activeIntent stays isolated from future handoff() deltas on the same book.
      this.activeIntent = intent;
      await this.accumulate(intent);
      this.activeIntent = undefined;
    }
  }

  private async drainLegacyOutboxAndJournal(store: preferences.Preferences): Promise<void> {
    const activeJournal = await this.readActiveJournal(store);
    if (activeJournal !== undefined) {
      const dummy = new ReadingRecordIntent(
        activeJournal.acceptanceId, activeJournal.bookName, activeJournal.elapsedMillis, activeJournal.readAt);
      dummy.operationId = activeJournal.operationId;
      dummy.sequence = activeJournal.sequence;
      dummy.deviceId = activeJournal.deviceId;
      await this.accumulate(dummy);
    }
    let items = await this.readLegacyOutboxItems(store);
    while (!this.stopped && items.length > 0) {
      const current = items[0];
      await this.accumulate(current);
      items = items.slice(1);
      await this.writeLegacyOutboxItems(store, items);
    }
  }

  private async settleJournal(store: preferences.Preferences, journal: ActiveJournalPayload): Promise<ReadingRecord> {
    let stage = 'journal.owner';
    try {
      this.assertCurrent();
      const head = await this.readHead();
      stage = 'receipt.check';
      if (head !== undefined && head.sequence > journal.sequence && journal.phase === 'pending') {
        throw new ReadingRecordRecoveryError('blocked', '当前流水已越过这段待核对时长，最新回执无法证明它是否已累计。');
      }
      if (journal.phase === 'confirmed') {
        if (head === undefined || head.sequence < journal.sequence) {
          if (journal.receipt !== undefined) return journal.receipt.record;
          throw new ReadingRecordRecoveryError('blocked', '已确认时长缺少精确回执，已停止覆盖。');
        }
        if (head.sequence === journal.sequence) {
          this.checkReceipt(head, journal);
          return head.record;
        }
        if (journal.receipt === undefined) throw new ReadingRecordRecoveryError('blocked', '已确认时长缺少精确回执，已停止覆盖。');
        this.checkReceipt(journal.receipt, journal);
        return journal.receipt.record;
      }
      let receipt: ReadingRecordReceipt;
      if (head?.sequence === journal.sequence) {
        this.checkReceipt(head, journal);
        receipt = head;
      } else {
        this.assertCurrent();
        stage = 'core.accumulate';
        const result = await this.runtimeOwner.request('read-record.accumulate', {
          operationId: journal.operationId, sequence: journal.sequence, deviceId: journal.deviceId,
          bookName: journal.bookName, elapsedMillis: journal.elapsedMillis, readAt: journal.readAt,
        }, { timeoutMs: 15000 });
        stage = 'receipt.decode';
        receipt = this.decodeReceipt(result.data['receipt']);
        this.checkReceipt(receipt, journal);
      }
      this.assertCurrent();
      await this.writeActiveJournal(store, { ...journal, phase: 'confirmed', receipt });
      return receipt.record;
    } catch (error) { throw this.diagnosticError(stage, error); }
  }

  private async persistPendingInbox(): Promise<void> {
    await this.serializedStore(async (): Promise<void> => {
      this.assertCurrent();
      const store = await this.ensureStore();
      const map = new Map<string, PendingSlotPayload>();
      if (!this.pendingLoaded) {
        for (const slot of await this.readPendingSlots(store)) {
          if (this.activeIntent?.acceptanceId === slot.acceptanceId || this.settledAcceptanceIds.has(slot.acceptanceId)) continue;
          map.set(slot.acceptanceId, slot);
        }
      }
      if (this.activeIntent !== undefined && !this.settledAcceptanceIds.has(this.activeIntent.acceptanceId)) {
        map.set(this.activeIntent.acceptanceId, {
          acceptanceId: this.activeIntent.acceptanceId,
          bookName: this.activeIntent.bookName,
          elapsedMillis: this.activeIntent.elapsedMillis,
          readAt: this.activeIntent.readAt,
        });
      }
      for (const item of this.inbox.values()) {
        map.set(item.acceptanceId, {
          acceptanceId: item.acceptanceId, bookName: item.bookName,
          elapsedMillis: item.elapsedMillis, readAt: item.readAt,
        });
      }
      const next = Array.from(map.values());
      await store.put(PENDING_QUEUE_KEY, next.length === 0 ? '' : JSON.stringify(next));
      await store.flush();
      this.dirty = false;
    });
  }

  private async removeAcceptanceFromPendingStores(store: preferences.Preferences, acceptanceId: string): Promise<void> {
    this.settledAcceptanceIds.add(acceptanceId);
    const outbox = await this.readLegacyOutboxItems(store);
    const filteredOutbox = outbox.filter((item) => item.acceptanceId !== acceptanceId);
    if (filteredOutbox.length !== outbox.length) {
      await this.writeLegacyOutboxItems(store, filteredOutbox);
    }
    const pending = await this.readPendingSlots(store);
    const filteredPending = pending.filter((slot) => slot.acceptanceId !== acceptanceId);
    if (filteredPending.length !== pending.length) {
      await this.serializedStore(async (): Promise<void> => {
        this.assertCurrent();
        await store.put(PENDING_QUEUE_KEY, filteredPending.length === 0 ? '' : JSON.stringify(filteredPending));
        await store.flush();
      });
    }
  }

  private async readPendingSlots(store: preferences.Preferences): Promise<PendingSlotPayload[]> {
    const raw = await store.get(PENDING_QUEUE_KEY, '');
    if (typeof raw !== 'string' || raw.length === 0) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      const result: PendingSlotPayload[] = [];
      for (const item of parsed) {
        const slot = item as PendingSlotPayload;
        if (typeof slot?.acceptanceId === 'string' && slot.acceptanceId.length > 0 &&
          typeof slot.bookName === 'string' && slot.bookName.trim().length > 0 &&
          Number.isSafeInteger(slot.elapsedMillis) && slot.elapsedMillis > 0 &&
          Number.isSafeInteger(slot.readAt) && slot.readAt >= 0) {
          result.push(slot);
        }
      }
      return result;
    } catch (_) { return []; }
  }

  private async readLegacyOutboxItems(store: preferences.Preferences): Promise<ReadingRecordIntent[]> {
    const raw = await store.get(LEGACY_OUTBOX_KEY, '');
    if (typeof raw !== 'string' || raw.length === 0) return [];
    try {
      const parsed = JSON.parse(raw) as LegacyOutboxPayload;
      const rawItems: ReadingRecordIntent[] = [];
      if (parsed.active !== undefined) rawItems.push(parsed.active);
      if (Array.isArray(parsed.tail)) rawItems.push(...parsed.tail);
      const valid: ReadingRecordIntent[] = [];
      for (const item of rawItems) {
        if (typeof item !== 'object' || item === null || typeof item.acceptanceId !== 'string' ||
          item.acceptanceId.length === 0 || typeof item.bookName !== 'string' ||
          item.bookName.trim().length === 0 || !Number.isSafeInteger(item.elapsedMillis) ||
          item.elapsedMillis <= 0 || !Number.isSafeInteger(item.readAt) || item.readAt < 0) continue;
        const intent = new ReadingRecordIntent(item.acceptanceId, item.bookName, item.elapsedMillis, item.readAt);
        intent.operationId = item.operationId;
        intent.sequence = item.sequence;
        intent.deviceId = item.deviceId;
        valid.push(intent);
      }
      return valid;
    } catch (_) {
      await this.clearKey(store, LEGACY_OUTBOX_KEY);
      return [];
    }
  }

  private async writeLegacyOutboxItems(store: preferences.Preferences, items: ReadingRecordIntent[]): Promise<void> {
    await this.serializedStore(async (): Promise<void> => {
      this.assertCurrent();
      if (items.length === 0) {
        await store.put(LEGACY_OUTBOX_KEY, '');
      } else {
        const payload: LegacyOutboxPayload = { version: 2, active: items[0], tail: items.slice(1) };
        await store.put(LEGACY_OUTBOX_KEY, JSON.stringify(payload));
      }
      await store.flush();
    });
  }

  private async readActiveJournal(store: preferences.Preferences): Promise<ActiveJournalPayload | undefined> {
    const raw = await store.get(ACTIVE_JOURNAL_KEY, '');
    if (typeof raw !== 'string' || raw.length === 0) return undefined;
    if (raw.length > 262144) { await this.clearKey(store, ACTIVE_JOURNAL_KEY); return undefined; }
    let value: ActiveJournalPayload;
    try { value = JSON.parse(raw) as ActiveJournalPayload; }
    catch (_) { await this.clearKey(store, ACTIVE_JOURNAL_KEY); return undefined; }
    if ((value?.phase !== 'pending' && value?.phase !== 'confirmed') ||
      typeof value.acceptanceId !== 'string' || value.acceptanceId.length === 0 || value.acceptanceId.length > 256 ||
      typeof value.deviceId !== 'string' || value.deviceId.length === 0 || value.deviceId.length > 128 ||
      typeof value.bookName !== 'string' || value.bookName.trim().length === 0 || this.utf8Bytes(value.bookName) > 4096 ||
      !Number.isSafeInteger(value.sequence) || value.sequence <= 0 || value.operationId !== `${value.deviceId}/${value.sequence}` ||
      !Number.isSafeInteger(value.elapsedMillis) || value.elapsedMillis <= 0 || !Number.isSafeInteger(value.readAt) || value.readAt < 0) {
      await this.clearKey(store, ACTIVE_JOURNAL_KEY);
      return undefined;
    }
    if (value.phase === 'confirmed') {
      try {
        value.receipt = this.decodeReceipt(value.receipt);
        this.checkReceipt(value.receipt, value);
      } catch (_) { await this.clearKey(store, ACTIVE_JOURNAL_KEY); return undefined; }
    }
    return value;
  }

  private async writeActiveJournal(store: preferences.Preferences, journal: ActiveJournalPayload): Promise<void> {
    await this.serializedStore(async (): Promise<void> => {
      this.assertCurrent();
      await store.put(ACTIVE_JOURNAL_KEY, JSON.stringify(journal));
      await store.flush();
    });
  }

  private async clearKey(store: preferences.Preferences, key: string): Promise<void> {
    await this.serializedStore(async (): Promise<void> => {
      this.assertCurrent();
      await store.put(key, '');
      await store.flush();
    });
  }

  private noteFailure(error: Error): void {
    const diagnostic = this.diagnosticError('recovery', error).diagnostic;
    if (diagnostic !== this.lastError) {
      try { hilog.warn(0x5244, 'Reader', 'Reading duration recovery: %{public}s', diagnostic); } catch (_) { /* noop */ }
    }
    this.lastError = diagnostic;
  }

  private diagnosticError(stage: string, error: unknown): ReadingRecordRecoveryError {
    if (error instanceof ReadingRecordRecoveryError && error.diagnostic.length > 0) return error;
    const raw = typeof error === 'object' && error !== null ? error as ReadingRecordErrorMetadata : undefined;
    const names = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'BusinessError', 'ReaderCoreRequestError'];
    const name = raw?.name !== undefined && names.includes(raw.name) ? raw.name : 'Other';
    const candidate = raw?.event?.error?.code ?? raw?.code;
    const codes = ['UNKNOWN_METHOD', 'INVALID_PARAMS', 'INVALID_PROTOCOL_VERSION', 'CANCELLED',
      'TIMEOUT', 'INVALID_MESSAGE', 'INTERNAL', 'TRANSACTION_PENDING', 'BUSY', 'RESOURCE_EXHAUSTED'];
    let code = typeof candidate === 'number' && Number.isSafeInteger(candidate) ? String(candidate) :
      typeof candidate === 'string' && codes.includes(candidate) ? candidate : 'UNCLASSIFIED';
    if (error instanceof Error && /^Reader-Core request timed out: [0-9]+$/.test(error.message)) code = 'TIMEOUT';
    if (error instanceof Error && error.message ===
      'Reader-Core command was not admitted: runtime result reservation contract failed; drain and recreate') {
      code = 'RESERVATION_CONTRACT_FAULT';
    }
    const kind = error instanceof ReadingRecordRecoveryError ? error.kind : 'pending';
    return new ReadingRecordRecoveryError(kind, error instanceof ReadingRecordRecoveryError ? error.message :
      '阅读时长等待后台核对，待核对记录已保留。', `stage=${stage};kind=${kind};name=${name};code=${code}`);
  }

  private utf8Bytes(value: string): number { return new util.TextEncoder().encodeInto(value).byteLength; }

  private checkUnassignedIntent(intent: ReadingRecordIntent): void {
    if (typeof intent.acceptanceId !== 'string' || intent.acceptanceId.length === 0 || intent.acceptanceId.length > 256 ||
      typeof intent.bookName !== 'string' || intent.bookName.trim().length === 0 || this.utf8Bytes(intent.bookName) > 4096 ||
      !Number.isSafeInteger(intent.elapsedMillis) || intent.elapsedMillis <= 0 || !Number.isSafeInteger(intent.readAt) || intent.readAt < 0 ||
      intent.operationId !== undefined || intent.sequence !== undefined || intent.deviceId !== undefined) {
      throw new ReadingRecordRecoveryError('blocked', '阅读时长暂存身份无效，未覆盖原记录。');
    }
  }

  private checkJournalMatchesIntent(journal: ActiveJournalPayload, intent: ReadingRecordIntent): void {
    if (journal.bookName !== intent.bookName || journal.elapsedMillis !== intent.elapsedMillis || journal.readAt !== intent.readAt ||
      (intent.sequence !== undefined && intent.sequence !== journal.sequence) ||
      (intent.operationId !== undefined && intent.operationId !== journal.operationId) ||
      (intent.deviceId !== undefined && intent.deviceId !== journal.deviceId)) {
      throw new ReadingRecordRecoveryError('blocked', '相同阅读时长标识的内容发生变化，已拒绝覆盖。');
    }
  }

  private assignedJournal(intent: ReadingRecordIntent): ActiveJournalPayload {
    if (intent.sequence === undefined || !Number.isSafeInteger(intent.sequence) || intent.sequence <= 0 ||
      intent.deviceId === undefined || intent.deviceId.length === 0 || intent.deviceId.length > 128 ||
      intent.operationId !== `${intent.deviceId}/${intent.sequence}`) {
      throw new ReadingRecordRecoveryError('blocked', '阅读时长原流水身份不完整，已拒绝重新分配。');
    }
    return {
      phase: 'pending', acceptanceId: intent.acceptanceId, deviceId: intent.deviceId,
      bookName: intent.bookName, elapsedMillis: intent.elapsedMillis, readAt: intent.readAt,
      operationId: intent.operationId, sequence: intent.sequence,
    };
  }

  private mergeElapsed(prior: ReadingRecordIntent, next: ReadingRecordIntent): ReadingRecordIntent {
    const elapsed = prior.elapsedMillis + next.elapsedMillis;
    if (!Number.isSafeInteger(elapsed)) throw new ReadingRecordRecoveryError('blocked', '阅读时长合并超过整数范围，原记录已保留。');
    return new ReadingRecordIntent(prior.acceptanceId, prior.bookName, elapsed, Math.max(prior.readAt, next.readAt));
  }

  private serializedStore<T>(operation: () => Promise<T>): Promise<T> {
    const work = this.storeTail.then(operation);
    this.storeTail = work.then((): void => {}, (): void => {});
    return work;
  }

  private async readHead(): Promise<ReadingRecordReceipt | undefined> {
    let stage = 'receipt.read';
    try {
      this.assertCurrent();
      const result = await this.runtimeOwner.request('read-record.accumulate-receipt', {}, { timeoutMs: 15000 });
      stage = 'receipt.decode';
      return result.data['receipt'] === null ? undefined : this.decodeReceipt(result.data['receipt']);
    } catch (error) { throw this.diagnosticError(stage, error); }
  }

  private assertCurrent(): void {
    if (this.stopped || !isCurrentRuntimeOwner(this.runtimeOwner)) {
      throw new ReadingRecordRecoveryError('pending', '阅读时长服务已退役，核对未完成；请由当前服务继续核对。');
    }
  }

  private checkReceipt(receipt: ReadingRecordReceipt, journal: ActiveJournalPayload): void {
    if (receipt.operationId !== journal.operationId || receipt.sequence !== journal.sequence ||
      receipt.deviceId !== journal.deviceId || receipt.bookName !== journal.bookName ||
      receipt.author !== '' || receipt.elapsedMillis !== journal.elapsedMillis || receipt.readAt !== journal.readAt) {
      throw new ReadingRecordRecoveryError('blocked', '阅读时长回执与待核对记录不一致，已拒绝再次累计。');
    }
  }

  private decodeReceipt(value: unknown): ReadingRecordReceipt {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('invalid reading delta receipt');
    const raw = value as JsonObject;
    const record = this.decodeRecord(raw['record']);
    if (typeof raw['author'] !== 'string') throw new Error('invalid reading delta author');
    const receipt: ReadingRecordReceipt = {
      operationId: this.requiredString(raw, 'operationId'),
      sequence: this.nonNegativeInteger(raw, 'sequence'),
      deviceId: this.requiredString(raw, 'deviceId'),
      bookName: this.requiredString(raw, 'bookName'),
      author: raw['author'] as string,
      elapsedMillis: this.nonNegativeInteger(raw, 'elapsedMillis'),
      readAt: this.nonNegativeInteger(raw, 'readAt'),
      record,
    };
    if (receipt.sequence <= 0 || receipt.elapsedMillis <= 0 || receipt.operationId !== `${receipt.deviceId}/${receipt.sequence}` ||
      record.deviceId !== receipt.deviceId || record.bookName !== receipt.bookName ||
      record.readTime < receipt.elapsedMillis || record.lastRead !== receipt.readAt) {
      throw new Error('mismatched reading delta receipt');
    }
    return receipt;
  }

  private async deviceId(): Promise<string> {
    if (this.deviceIdTask !== undefined) return this.deviceIdTask;
    this.deviceIdTask = this.serializedStore(async (): Promise<string> => {
      this.assertCurrent();
      const store = await this.ensureStore();
      const existing = ((await store.get(READING_RECORD_DEVICE_ID_KEY, '')) as string).trim();
      if (existing.length > 0) return existing;
      const fresh = `harmony-${util.generateRandomUUID()}`;
      await store.put(READING_RECORD_DEVICE_ID_KEY, fresh);
      await store.flush();
      return fresh;
    });
    try { return await this.deviceIdTask; } catch (error) { this.deviceIdTask = undefined; throw error; }
  }

  private async ensureStore(): Promise<preferences.Preferences> {
    if (this.store !== undefined) return this.store;
    this.store = await preferences.getPreferences(
      this.runtimeOwner.getUIAbilityContext(),
      readerHostPreferencesName(this.runtimeOwner.getUIAbilityContext().filesDir, READING_RECORD_PREFERENCES_NAME),
    );
    return this.store;
  }

  private decodeRecord(value: unknown): ReadingRecord {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('read-record.accumulate returned an invalid record');
    }
    const raw = value as JsonObject;
    return {
      deviceId: this.requiredString(raw, 'deviceId'),
      bookName: this.requiredString(raw, 'bookName'),
      readTime: this.nonNegativeInteger(raw, 'readTime'),
      lastRead: this.nonNegativeInteger(raw, 'lastRead'),
    };
  }

  private requiredString(value: JsonObject, key: string): string {
    const candidate = value[key];
    if (typeof candidate !== 'string' || candidate.length === 0) throw new Error(`read-record protocol returned invalid ${key}`);
    return candidate;
  }

  private nonNegativeInteger(value: JsonObject, key: string): number {
    const candidate = value[key];
    if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate) || candidate < 0) {
      throw new Error(`read-record protocol returned invalid ${key}`);
    }
    return candidate;
  }
}
