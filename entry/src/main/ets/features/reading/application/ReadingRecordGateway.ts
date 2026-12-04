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
const LEGACY_JOURNAL_KEY = 'delta-journal-v1';
const LEGACY_OUTBOX_KEY = 'delta-outbox-v2';

export type { ReadingRecord } from './ReaderReadingRecordState';

type ReadingRecordErrorMetadata = { name?: string; code?: string | number; event?: { error?: { code?: string } } };
type LegacyOutboxPayload = { version?: number; active?: ReadingRecordIntent; tail?: ReadingRecordIntent[] };
type LegacyJournalPayload = {
  phase?: string; acceptanceId?: string; deviceId?: string; bookName?: string;
  elapsedMillis?: number; readAt?: number; operationId?: string; sequence?: number;
};

/** Direct Core RPC gateway for reading-time deltas, with bounded in-memory
 * coalescing while offline/retrying and one-shot legacy Preferences drain. */
export class ReadingRecordGateway {
  private readonly runtimeOwner: ReaderRuntimeOwnerPort;
  private store: preferences.Preferences | undefined = undefined;
  private deviceIdTask: Promise<string> | undefined = undefined;
  private writeTail: Promise<void> = Promise.resolve();
  private storeTail: Promise<void> = Promise.resolve();
  private legacyDrained: boolean = false;
  private readonly acceptedObjects: WeakSet<ReadingRecordIntent> = new WeakSet<ReadingRecordIntent>();
  private readonly inbox: Map<string, ReadingRecordIntent> = new Map<string, ReadingRecordIntent>();
  private backgroundTask: Promise<void> | undefined;
  private retryTimer: number = -1;
  private retryDelay: number = 1000;
  private stopped: boolean = false;
  private lastError: string = '';
  private lastConfirmedReadAt: number = 0;

  constructor(runtimeOwner: ReaderRuntimeOwnerPort = getCurrentRuntimeOwner() as ReaderRuntimeOwnerPort) {
    this.runtimeOwner = runtimeOwner;
  }

  handoff(intent: ReadingRecordIntent): void {
    if (this.acceptedObjects.has(intent) || this.stopped || !isCurrentRuntimeOwner(this.runtimeOwner)) return;
    this.checkUnassignedIntent(intent);
    const existing = this.inbox.get(intent.bookName);
    this.inbox.set(intent.bookName, existing === undefined ? intent : this.mergeElapsed(existing, intent));
    this.acceptedObjects.add(intent);
    void this.recover();
  }

  recoveryState(): ReadingRecordRecoveryState {
    const pending = Array.from(this.inbox.values());
    return {
      pendingBooks: pending.length,
      pendingMillis: pending.reduce((total, item) => Math.min(Number.MAX_SAFE_INTEGER, total + item.elapsedMillis), 0),
      memoryOnlyBooks: this.inbox.size,
      durable: this.legacyDrained && this.inbox.size === 0,
      recovering: this.backgroundTask !== undefined,
      lastError: this.lastError,
      lastConfirmedReadAt: this.lastConfirmedReadAt,
    };
  }

  recover(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.backgroundTask !== undefined) return this.backgroundTask;
    if (this.retryTimer >= 0) {
      clearTimeout(this.retryTimer);
      this.retryTimer = -1;
    }
    const work = this.drainPending().then((): void => {
      this.retryDelay = 1000;
      if (this.inbox.size === 0) this.lastError = '';
    }).catch((error: Error): void => this.noteFailure(error));
    const observed = work.finally((): void => {
      if (this.backgroundTask === observed) this.backgroundTask = undefined;
      if (!this.stopped && (this.lastError.length > 0 || this.inbox.size > 0)) {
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
      stage = 'receipt.read';
      const head = await this.readHead();
      stage = 'receipt.check';
      if (intent.sequence !== undefined || intent.operationId !== undefined || intent.deviceId !== undefined) {
        this.assertAssignedTuple(intent);
        if (head !== undefined && head.sequence > intent.sequence!) {
          throw new ReadingRecordRecoveryError('blocked', '当前流水已越过这段待核对时长，最新回执无法证明它是否已累计。');
        }
        if (head?.sequence === intent.sequence) {
          this.checkReceipt(head, intent);
          return head.record;
        }
        if ((head?.sequence ?? 0) !== intent.sequence! - 1) {
          throw new ReadingRecordRecoveryError('blocked', '阅读时长水位与原流水不连续，无法安全继续。');
        }
      } else {
        const watermark = head?.sequence ?? 0;
        if (!Number.isSafeInteger(watermark) || watermark >= Number.MAX_SAFE_INTEGER) {
          throw new ReadingRecordRecoveryError('blocked', '阅读时长流水号已达到上限，不能重置或继续累计。');
        }
        stage = 'device.identity';
        const deviceId = await this.deviceId();
        intent.sequence = watermark + 1;
        intent.deviceId = deviceId;
        intent.operationId = `${deviceId}/${intent.sequence}`;
      }
      this.assertCurrent();
      stage = 'core.accumulate';
      const result = await this.runtimeOwner.request('read-record.accumulate', {
        operationId: intent.operationId!, sequence: intent.sequence!, deviceId: intent.deviceId!,
        bookName: intent.bookName, elapsedMillis: intent.elapsedMillis, readAt: intent.readAt,
      }, { timeoutMs: 15000 });
      stage = 'receipt.decode';
      const receipt = this.decodeReceipt(result.data['receipt']);
      this.checkReceipt(receipt, intent);
      return receipt.record;
    } catch (error) {
      throw this.diagnosticError(stage, error);
    } finally {
      release();
    }
  }

  private async drainPending(): Promise<void> {
    if (!this.legacyDrained) {
      await this.drainLegacyPreferences();
      this.legacyDrained = true;
    }
    while (!this.stopped && this.inbox.size > 0) {
      const next = this.inbox.entries().next();
      if (next.done) break;
      const [bookName, intent] = next.value;
      this.inbox.delete(bookName);
      try {
        await this.accumulate(intent);
        this.lastConfirmedReadAt = Math.max(this.lastConfirmedReadAt, intent.readAt);
      } catch (error) {
        if (!this.stopped) {
          const current = this.inbox.get(bookName);
          this.inbox.set(bookName, current === undefined ? intent : this.mergeElapsed(intent, current));
        }
        throw error;
      }
    }
  }

  private async drainLegacyPreferences(): Promise<void> {
    this.assertCurrent();
    const store = await this.ensureStore();
    const rawJournal = await this.serializedStore((): Promise<preferences.ValueType> => store.get(LEGACY_JOURNAL_KEY, ''));
    if (typeof rawJournal === 'string' && rawJournal.length > 0) {
      await this.drainLegacyJournal(store, rawJournal);
    }
    const rawOutbox = await this.serializedStore((): Promise<preferences.ValueType> => store.get(LEGACY_OUTBOX_KEY, ''));
    if (typeof rawOutbox === 'string' && rawOutbox.length > 0) {
      await this.drainLegacyOutbox(store, rawOutbox);
    }
  }

  private async drainLegacyJournal(store: preferences.Preferences, raw: string): Promise<void> {
    try {
      const parsed = JSON.parse(raw) as LegacyJournalPayload;
      if (parsed.phase === 'pending' && typeof parsed.acceptanceId === 'string' &&
        typeof parsed.bookName === 'string' && parsed.bookName.trim().length > 0 &&
        typeof parsed.elapsedMillis === 'number' && parsed.elapsedMillis > 0 &&
        typeof parsed.readAt === 'number' && parsed.readAt >= 0) {
        const intent = new ReadingRecordIntent(parsed.acceptanceId, parsed.bookName, parsed.elapsedMillis, parsed.readAt);
        intent.deviceId = typeof parsed.deviceId === 'string' ? parsed.deviceId : undefined;
        intent.sequence = typeof parsed.sequence === 'number' ? parsed.sequence : undefined;
        intent.operationId = typeof parsed.operationId === 'string' ? parsed.operationId : undefined;
        await this.accumulate(intent);
        this.lastConfirmedReadAt = Math.max(this.lastConfirmedReadAt, intent.readAt);
      }
    } catch (error) {
      if (error instanceof ReadingRecordRecoveryError && error.kind === 'pending') throw error;
    }
    await this.clearLegacyKey(store, LEGACY_JOURNAL_KEY);
  }

  private async drainLegacyOutbox(store: preferences.Preferences, raw: string): Promise<void> {
    const items: ReadingRecordIntent[] = [];
    try {
      const parsed = JSON.parse(raw) as LegacyOutboxPayload;
      if (parsed.active !== undefined) items.push(parsed.active);
      if (Array.isArray(parsed.tail)) items.push(...parsed.tail);
    } catch (_) {
      await this.clearLegacyKey(store, LEGACY_OUTBOX_KEY);
      return;
    }
    for (const rawItem of items) {
      if (typeof rawItem !== 'object' || rawItem === null || typeof rawItem.acceptanceId !== 'string' ||
        typeof rawItem.bookName !== 'string' || rawItem.bookName.trim().length === 0 ||
        !Number.isSafeInteger(rawItem.elapsedMillis) || rawItem.elapsedMillis <= 0 ||
        !Number.isSafeInteger(rawItem.readAt) || rawItem.readAt < 0) continue;
      const intent = new ReadingRecordIntent(rawItem.acceptanceId, rawItem.bookName, rawItem.elapsedMillis, rawItem.readAt);
      intent.operationId = rawItem.operationId;
      intent.sequence = rawItem.sequence;
      intent.deviceId = rawItem.deviceId;
      await this.accumulate(intent);
      this.lastConfirmedReadAt = Math.max(this.lastConfirmedReadAt, intent.readAt);
    }
    await this.clearLegacyKey(store, LEGACY_OUTBOX_KEY);
  }

  private async clearLegacyKey(store: preferences.Preferences, key: string): Promise<void> {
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

  private assertAssignedTuple(intent: ReadingRecordIntent): void {
    if (intent.sequence === undefined || !Number.isSafeInteger(intent.sequence) || intent.sequence <= 0 ||
      intent.deviceId === undefined || intent.deviceId.length === 0 || intent.deviceId.length > 128 ||
      intent.operationId !== `${intent.deviceId}/${intent.sequence}`) {
      throw new ReadingRecordRecoveryError('blocked', '阅读时长原流水身份不完整，已拒绝重新分配。');
    }
  }

  private checkReceipt(receipt: ReadingRecordReceipt, intent: ReadingRecordIntent): void {
    if (receipt.operationId !== intent.operationId || receipt.sequence !== intent.sequence ||
      receipt.deviceId !== intent.deviceId || receipt.bookName !== intent.bookName ||
      receipt.author !== '' || receipt.elapsedMillis !== intent.elapsedMillis || receipt.readAt !== intent.readAt) {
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
