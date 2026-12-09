import { readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import preferences from '@ohos.data.preferences';
import util from '@ohos.util';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ReaderRuntimeOwnerPort } from '../../../common/ReaderRuntimeOwnerPort';
import { getCurrentRuntimeOwner, isCurrentRuntimeOwner } from '../../../app/ReaderRuntimeIdentity';
import { registerLibraryActivationCacheReset } from '../../../app/ReaderLibraryActivationRegistry';
import { requireNonNegativeInteger, requireObject, requireString } from './ReadingRpcCodec';

export type ReadingRecord = { deviceId: string; bookName: string; readTime: number; lastRead: number };
type ReadingRecordReceipt = {
  operationId: string; sequence: number; deviceId: string; bookName: string;
  author: string; elapsedMillis: number; readAt: number; record: ReadingRecord;
};

/** Fixed UI-accepted delta. Native identity is assigned once before Core dispatch. */
export class ReadingRecordIntent {
  readonly acceptanceId: string;
  readonly bookName: string;
  readonly elapsedMillis: number;
  readonly readAt: number;
  operationId: string | undefined = undefined;
  sequence: number | undefined = undefined;
  deviceId: string | undefined = undefined;
  constructor(acceptanceId: string, bookName: string, elapsedMillis: number, readAt: number) {
    this.acceptanceId = acceptanceId; this.bookName = bookName;
    this.elapsedMillis = elapsedMillis; this.readAt = readAt;
  }
}

class ReadingRecordRecoveryError extends Error {
  readonly kind: 'pending' | 'blocked';
  readonly diagnostic: string;
  constructor(kind: 'pending' | 'blocked', message: string, diagnostic: string = '') {
    super(message); this.kind = kind; this.diagnostic = diagnostic;
  }
}

type ReadingRecordRecoveryState = {
  pendingBooks: number; pendingMillis: number; memoryOnlyBooks: number;
  durable: boolean; recovering: boolean; lastError: string; lastConfirmedReadAt: number;
};
type ReadingRecordOutbox = { version: number; active?: ReadingRecordIntent; tail: ReadingRecordIntent[] };
type LegacySlot = { acceptanceId: string; bookName: string; elapsedMillis: number; readAt: number };
type LegacyJournal = LegacySlot & { phase?: string; deviceId?: string; sequence?: number; operationId?: string; receipt?: unknown };

const PREFS_NAME = 'reader_read_record_host_v1';
const DEVICE_ID_KEY = 'device-id';
const LEGACY_JOURNAL_KEY = 'delta-journal-v1';
const OUTBOX_KEY = 'delta-outbox-v2';
const LEGACY_PENDING_KEY = 'delta-pending-v1';
const OUTBOX_LIMIT = 128;
const OUTBOX_BYTES = 1048576;

class ReadingRecordProcessState {
  readonly writeLane: AsyncSerialLane = new AsyncSerialLane();
  readonly storeLane: AsyncSerialLane = new AsyncSerialLane();
  readonly unconfirmedDeviceIds: Map<string, string> = new Map();
  retiredMemory: ReadingRecordIntent[] = [];
  currentReceiver: ReadingRecordGateway | undefined = undefined;
}

/** Single durable idempotent outbox across Ability/Runtime lifetimes. */
export class ReadingRecordGateway {
  private readonly runtimeOwner: ReaderRuntimeOwnerPort;
  private store: preferences.Preferences | undefined = undefined;
  private deviceIdTask: Promise<string> | undefined = undefined;
  private static readonly shared: ReadingRecordProcessState = new ReadingRecordProcessState();
  private readonly outboxLane: AsyncSerialLane = new AsyncSerialLane();
  private outboxLoaded: boolean = false;
  private legacyPendingNeedsClear: boolean = false;
  private legacyPending: ReadingRecordIntent[] = [];
  private legacyJournalNeedsClear: boolean = false;
  private outboxActive: ReadingRecordIntent | undefined;
  private disposeActivationReset?: () => void;
  private outboxTail: ReadingRecordIntent[] = [];
  private readonly acceptedObjects: WeakSet<ReadingRecordIntent> = new WeakSet<ReadingRecordIntent>();
  private readonly inbox: Map<string, ReadingRecordIntent> = new Map<string, ReadingRecordIntent>();
  private backgroundTask: Promise<void> | undefined;
  private retryTimer: number = -1;
  private retryDelay: number = 1000;
  private stopped: boolean = false;
  private dirty: boolean = false;
  private lastError: string = '';
  private lastConfirmedReadAt: number = 0;

  constructor(runtimeOwner: ReaderRuntimeOwnerPort = getCurrentRuntimeOwner() as ReaderRuntimeOwnerPort) {
    this.runtimeOwner = runtimeOwner;
    if (isCurrentRuntimeOwner(runtimeOwner)) ReadingRecordGateway.shared.currentReceiver = this;
    this.disposeActivationReset = registerLibraryActivationCacheReset((): void => {
      this.outboxLoaded = false;
      this.outboxActive = undefined;
      this.outboxTail = [];
      this.inbox.clear();
      this.legacyPending = [];
      this.legacyPendingNeedsClear = false;
      this.legacyJournalNeedsClear = false;
      this.dirty = false;
      this.lastError = '';
      this.lastConfirmedReadAt = 0;
      if (this.retryTimer >= 0) {
        clearTimeout(this.retryTimer);
        this.retryTimer = -1;
      }
      ReadingRecordGateway.shared.retiredMemory = [];
      ReadingRecordGateway.shared.unconfirmedDeviceIds.clear();
    }, runtimeOwner);
  }

  handoff(intent: ReadingRecordIntent): void {
    if (this.acceptedObjects.has(intent)) return;
    if (!this.stopped && isCurrentRuntimeOwner(this.runtimeOwner) &&
      ReadingRecordGateway.shared.retiredMemory.includes(intent)) {
      this.acceptedObjects.add(intent);
      void this.recover();
      return;
    }
    if (!this.validSlot(intent) || intent.operationId !== undefined || intent.sequence !== undefined || intent.deviceId !== undefined) {
      throw new ReadingRecordRecoveryError('blocked', '阅读时长暂存身份无效，未覆盖原记录。');
    }
    if (this.stopped || !isCurrentRuntimeOwner(this.runtimeOwner)) {
      const receiver = ReadingRecordGateway.shared.currentReceiver;
      if (receiver !== undefined && receiver !== this && !receiver.stopped && isCurrentRuntimeOwner(receiver.runtimeOwner)) {
        receiver.handoff(intent);
      } else {
        ReadingRecordGateway.shared.retiredMemory.push(intent);
      }
      this.acceptedObjects.add(intent);
      return;
    }
    const existing = this.inbox.get(intent.bookName);
    this.inbox.set(intent.bookName, existing === undefined ? intent : this.mergeElapsed(existing, intent));
    this.acceptedObjects.add(intent);
    this.dirty = true;
    void this.mutateOutbox((): void => this.admitInbox()).catch((error: Error): void => this.noteFailure(error));
    void this.recover();
  }

  recoveryState(): ReadingRecordRecoveryState {
    const pending = [...this.outboxTail, ...Array.from(this.inbox.values())];
    if (this.outboxActive !== undefined) pending.push(this.outboxActive);
    return {
      pendingBooks: new Set<string>(pending.map((item) => item.bookName)).size,
      pendingMillis: pending.reduce((sum, item) => Math.min(Number.MAX_SAFE_INTEGER, sum + item.elapsedMillis), 0),
      memoryOnlyBooks: this.inbox.size,
      durable: this.outboxLoaded && !this.dirty && this.inbox.size === 0,
      recovering: this.backgroundTask !== undefined,
      lastError: this.lastError,
      lastConfirmedReadAt: this.lastConfirmedReadAt,
    };
  }

  recover(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.backgroundTask !== undefined) return this.backgroundTask;
    if (this.retryTimer >= 0) { clearTimeout(this.retryTimer); this.retryTimer = -1; }
    const work = this.drainOutbox().then((): void => {
      this.retryDelay = 1000;
      if (this.inbox.size === 0) this.lastError = '';
    }).catch((error: Error): void => this.noteFailure(error));
    const observed = work.finally((): void => {
      if (this.backgroundTask === observed) this.backgroundTask = undefined;
      if (!this.stopped && (this.lastError.length > 0 || this.inbox.size > 0 || this.outboxActive !== undefined)) {
        this.retryTimer = setTimeout((): void => { this.retryTimer = -1; void this.recover(); }, this.retryDelay);
        this.retryDelay = Math.min(60000, this.retryDelay * 2);
      }
    });
    this.backgroundTask = observed;
    return observed;
  }

  stopBackground(): void {
    this.disposeActivationReset?.();
    this.disposeActivationReset = undefined;
    if (this.stopped) return;
    this.stopped = true;
    if (ReadingRecordGateway.shared.currentReceiver === this) ReadingRecordGateway.shared.currentReceiver = undefined;
    if (this.retryTimer >= 0) clearTimeout(this.retryTimer);
    this.retryTimer = -1;
    const retained = [...this.outboxTail, ...Array.from(this.inbox.values())];
    if (this.outboxActive !== undefined) retained.unshift(this.outboxActive);
    for (const intent of retained) {
      if (!ReadingRecordGateway.shared.retiredMemory.some((item) => item.acceptanceId === intent.acceptanceId)) {
        ReadingRecordGateway.shared.retiredMemory.push(intent);
      }
    }
  }

  currentDeviceId(): Promise<string> {
    this.assertCurrent();
    return this.deviceId().then((id: string): string => { this.assertCurrent(); return id; });
  }

  createIntent(bookName: string, elapsedMillis: number, readAt: number): ReadingRecordIntent {
    const normalized = bookName.trim();
    if (normalized.length === 0 || this.utf8Bytes(normalized) > 4096 || !Number.isSafeInteger(elapsedMillis) ||
      elapsedMillis <= 0 || !Number.isSafeInteger(readAt) || readAt < 0) {
      throw new Error('read-record delta requires valid identity/time');
    }
    return new ReadingRecordIntent(util.generateRandomUUID(), normalized, elapsedMillis, readAt);
  }

  accumulate(intent: ReadingRecordIntent): Promise<ReadingRecord> {
    return ReadingRecordGateway.shared.writeLane.enqueue(async (): Promise<ReadingRecord> => {
      return this.commitActiveIntent(intent);
    });
  }

  private async drainOutbox(): Promise<void> {
    await this.mutateOutbox((): void => this.admitInbox());
    while (!this.stopped && this.outboxActive !== undefined) {
      const intent = this.outboxActive;
      await this.assignIdentityBeforeDispatch(intent);
      await this.accumulate(intent);
      await this.mutateOutbox((): void => {
        if (this.outboxActive?.acceptanceId === intent.acceptanceId) this.outboxActive = undefined;
        this.lastConfirmedReadAt = Math.max(this.lastConfirmedReadAt, intent.readAt);
        this.admitInbox();

      });
    }
  }

  private async assignIdentityBeforeDispatch(intent: ReadingRecordIntent): Promise<void> {
    if (intent.sequence !== undefined) return;
    const assigned = await ReadingRecordGateway.shared.writeLane.enqueue(async (): Promise<boolean> => {
      this.assertCurrent();
      if (intent.sequence !== undefined) return false;
      const head = await this.readHead();
      const watermark = head?.sequence ?? 0;
      if (!Number.isSafeInteger(watermark) || watermark >= Number.MAX_SAFE_INTEGER) {
        throw new ReadingRecordRecoveryError('blocked', '阅读时长流水号已达到上限，不能重置或继续累计。');
      }
      const sequence = watermark + 1;
      const deviceId = await this.deviceId();
      intent.sequence = sequence;
      intent.deviceId = deviceId;
      intent.operationId = `${deviceId}/${sequence}`;
      return true;
    });
    // Persist the assigned tuple to delta-outbox-v2 before RPC so lost ACKs reconcile idempotently.
    if (assigned) await this.mutateOutbox((): void => {});
  }

  private async commitActiveIntent(intent: ReadingRecordIntent): Promise<ReadingRecord> {
    let stage = 'accumulate.owner';
    try {
      this.assertCurrent();
      stage = 'receipt.read';
      const head = await this.readHead();
      stage = 'receipt.check';
      if (intent.sequence === undefined || !intent.deviceId || intent.operationId !== `${intent.deviceId}/${intent.sequence}`) {
        throw new ReadingRecordRecoveryError('blocked', '阅读时长流水身份尚未持久化，不能累计。');
      }
      if (head !== undefined && head.sequence > intent.sequence) {
        throw new ReadingRecordRecoveryError('blocked', '当前流水已越过这段待核对时长，最新回执无法证明它是否已累计。请继续阅读并保留记录，不能按总时长推断或重写。');
      }
      if (head?.sequence === intent.sequence) {
        this.checkReceipt(head, intent);
        return head.record;
      }
      if ((head?.sequence ?? 0) !== intent.sequence - 1) {
        throw new ReadingRecordRecoveryError('blocked', '阅读时长水位与原流水不连续，无法安全继续。待核对记录已保留。');
      }
      this.assertCurrent();
      stage = 'core.accumulate';
      const result = await this.runtimeOwner.request('read-record.accumulate', {
        operationId: intent.operationId, sequence: intent.sequence, deviceId: intent.deviceId,
        bookName: intent.bookName, elapsedMillis: intent.elapsedMillis, readAt: intent.readAt,
      }, { timeoutMs: 15000 });
      stage = 'receipt.decode';
      const receipt = this.decodeReceipt(result.data['receipt']);
      this.checkReceipt(receipt, intent);
      return receipt.record;
    } catch (error) {
      throw this.diagnosticError(stage, error);
    }
  }

  private mutateOutbox(mutation: () => void): Promise<void> {
    return this.outboxLane.enqueue(async (): Promise<void> => {
      let stage = 'outbox.owner';
      try {
        this.assertCurrent();
        stage = 'store.open';
        const store = await this.ensureStore();
        stage = 'outbox.load';
        if (!this.outboxLoaded) await this.loadOutboxAndMigrate(store);
        this.assertCurrent();
        mutation();
        while (this.legacyPending.length && this.outboxTail.length + (this.outboxActive ? 1 : 0) < OUTBOX_LIMIT) {
          const next = this.legacyPending.shift()!;
          if (this.outboxActive === undefined) this.outboxActive = next;
          else this.outboxTail.push(next);
          this.legacyPendingNeedsClear = true;
        }
        this.dirty = true;
        const snapshot: ReadingRecordOutbox = { version: 2, active: this.outboxActive, tail: this.outboxTail };
        stage = 'outbox.encode';
        const encoded = JSON.stringify(snapshot);
        if (this.utf8Bytes(encoded) > OUTBOX_BYTES) {
          throw new ReadingRecordRecoveryError('blocked', '阅读时长暂存超过容量，原记录与内存时长已保留。');
        }
        await ReadingRecordGateway.shared.storeLane.enqueue(async (): Promise<void> => {
          this.assertCurrent();
          stage = 'outbox.put';
          await store.put(OUTBOX_KEY, encoded);
          stage = 'outbox.flush';
          await store.flush();
          if (this.legacyPendingNeedsClear) {
            await store.put(LEGACY_PENDING_KEY, this.legacyPending.length ? JSON.stringify(this.legacyPending) : '');
          }
          if (this.legacyJournalNeedsClear) await store.put(LEGACY_JOURNAL_KEY, '');
          if (this.legacyPendingNeedsClear || this.legacyJournalNeedsClear) {
            await store.flush();
            this.legacyPendingNeedsClear = false;
            this.legacyJournalNeedsClear = false;
          }
        });
        this.dirty = false;
      } catch (error) {
        throw this.diagnosticError(stage, error);
      }
    });
  }

  private async loadOutboxAndMigrate(store: preferences.Preferences): Promise<void> {
    const raw = await store.get(OUTBOX_KEY, '') as string;
    this.assertCurrent();
    if (typeof raw !== 'string') throw new ReadingRecordRecoveryError('blocked', '阅读时长暂存格式无效，原记录已保留。');
    const restored: ReadingRecordIntent[] = [];
    if (raw.length > 0) {
      if (this.utf8Bytes(raw) > OUTBOX_BYTES) throw new ReadingRecordRecoveryError('blocked', '阅读时长暂存超过容量，原记录已保留。');
      const parsed = JSON.parse(raw) as ReadingRecordOutbox;
      if (parsed.version !== 2 || !Array.isArray(parsed.tail) || parsed.tail.length + (parsed.active === undefined ? 0 : 1) > OUTBOX_LIMIT) {
        throw new ReadingRecordRecoveryError('blocked', '阅读时长暂存格式无效，原记录已保留。');
      }
      if (parsed.active !== undefined) restored.push(this.decodeIntent(parsed.active));
      for (const item of parsed.tail) restored.push(this.decodeIntent(item));
    }
    if (new Set(restored.map((item) => item.acceptanceId)).size !== restored.length) {
      throw new ReadingRecordRecoveryError('blocked', '阅读时长暂存标识重复，原记录已保留。');
    }
    this.mergeRetiredMemory(restored);
    const confirmed = await this.migrateLegacyJournal(store, restored);
    await this.migrateLegacyPending(store, restored, confirmed);
    this.outboxActive = restored.shift();
    this.outboxTail = restored;
    while (this.outboxTail.length + (this.outboxActive === undefined ? 0 : 1) > OUTBOX_LIMIT) {
      this.legacyPending.unshift(this.outboxTail.pop()!);
      this.legacyPendingNeedsClear = true;
    }
    this.outboxLoaded = true;
    ReadingRecordGateway.shared.retiredMemory = [];
  }

  private async migrateLegacyJournal(store: preferences.Preferences, restored: ReadingRecordIntent[]): Promise<string | undefined> {
    const raw = await store.get(LEGACY_JOURNAL_KEY, '');
    this.assertCurrent();
    if (raw === '') { this.legacyJournalNeedsClear = true; return undefined; }
    if (typeof raw !== 'string') throw new ReadingRecordRecoveryError('blocked', '旧阅读时长记录格式无效，已保留原件。');
    const journal = JSON.parse(raw) as LegacyJournal;
    const intent = this.decodeIntent(journal as ReadingRecordIntent);
    if ((journal.phase !== 'pending' && journal.phase !== 'confirmed') || intent.sequence === undefined) {
      throw new ReadingRecordRecoveryError('blocked', '旧阅读时长流水身份无效，已保留原件。');
    }
    const index = restored.findIndex((item) => item.acceptanceId === intent.acceptanceId);
    const prior = restored[index];
    if (prior !== undefined && (prior.bookName !== intent.bookName || prior.elapsedMillis !== intent.elapsedMillis ||
      prior.readAt !== intent.readAt || (prior.sequence !== undefined && prior.operationId !== intent.operationId))) {
      throw new ReadingRecordRecoveryError('blocked', '旧阅读时长记录冲突，已保留原件。');
    }
    if (journal.phase === 'confirmed') {
      this.checkReceipt(this.decodeReceipt(journal.receipt), intent);
      if (index >= 0) restored.splice(index, 1);
      this.legacyJournalNeedsClear = true;
      return intent.acceptanceId;
    }
    if (index >= 0) restored.splice(index, 1);
    restored.unshift(intent);
    this.legacyJournalNeedsClear = true;
    return undefined;
  }

  private async migrateLegacyPending(store: preferences.Preferences, restored: ReadingRecordIntent[], confirmed?: string): Promise<void> {
    const raw = await store.get(LEGACY_PENDING_KEY, '');
    this.assertCurrent();
    if (raw === '') return;
    const values = typeof raw === 'string' ? JSON.parse(raw) as LegacySlot[] : undefined;
    if (!Array.isArray(values)) throw new ReadingRecordRecoveryError('blocked', '旧阅读时长队列格式无效，已保留原件。');
    const known = new Map<string, ReadingRecordIntent>();
    for (const item of restored) known.set(item.acceptanceId, item);
    const pending: ReadingRecordIntent[] = [];
    for (const slot of values) {
      if (!slot || !this.validSlot(slot)) throw new ReadingRecordRecoveryError('blocked', '旧阅读时长条目格式无效，已保留原件。');
      if (slot.acceptanceId === confirmed) continue;
      const prev = known.get(slot.acceptanceId);
      if (prev !== undefined) {
        if (prev.bookName !== slot.bookName || prev.elapsedMillis !== slot.elapsedMillis || prev.readAt !== slot.readAt) {
          throw new ReadingRecordRecoveryError('blocked', '旧阅读时长条目冲突，已保留原件。');
        }
        continue;
      }
      const intent = this.decodeIntent(slot as ReadingRecordIntent);
      known.set(intent.acceptanceId, intent);
      pending.push(intent);
    }
    this.legacyPending = pending;
    this.legacyPendingNeedsClear = true;
  }

  private mergeRetiredMemory(restored: ReadingRecordIntent[]): void {
    for (const intent of ReadingRecordGateway.shared.retiredMemory) {
      this.decodeIntent(intent);
      const prev = restored.find((item) => item.acceptanceId === intent.acceptanceId);
      if (prev === undefined) restored.push(intent);
      else if (prev.bookName === intent.bookName && prev.sequence === undefined && intent.sequence === undefined &&
        prev.elapsedMillis <= intent.elapsedMillis && prev.readAt <= intent.readAt) {
        restored[restored.indexOf(prev)] = intent;
      } else if (prev.bookName === intent.bookName && prev.elapsedMillis === intent.elapsedMillis &&
        prev.readAt === intent.readAt && intent.sequence !== undefined) {
        if (prev.sequence !== undefined && prev.operationId !== intent.operationId) {
          throw new ReadingRecordRecoveryError('blocked', '交接的阅读时长流水身份冲突，已保留原件。');
        }
        prev.operationId = intent.operationId; prev.sequence = intent.sequence; prev.deviceId = intent.deviceId;
      } else if (prev.bookName !== intent.bookName || prev.elapsedMillis !== intent.elapsedMillis || prev.readAt !== intent.readAt) {
        throw new ReadingRecordRecoveryError('blocked', '阅读时长内存与持久暂存内容冲突，原记录已保留。');
      }
      this.acceptedObjects.add(intent);
    }
  }

  private admitInbox(): void {
    for (const [bookName, intent] of this.inbox) {
      const tailIndex = this.outboxTail.findIndex((item) => item.bookName === bookName && item.sequence === undefined);
      if (tailIndex >= 0) this.outboxTail[tailIndex] = this.mergeElapsed(this.outboxTail[tailIndex], intent);
      else {
        if (this.outboxTail.length + (this.outboxActive === undefined ? 0 : 1) >= OUTBOX_LIMIT) continue;
        this.outboxTail.push(intent);
      }
      this.inbox.delete(bookName);
    }
    if (this.outboxActive === undefined) this.outboxActive = this.outboxTail.shift();
    if (this.inbox.size > 0) this.lastError = '阅读时长持久队列容量已满；额外时长仍在应用内存中等待恢复。';
  }

  private async readHead(): Promise<ReadingRecordReceipt | undefined> {
    let stage = 'receipt.read';
    try {
      this.assertCurrent();
      const result = await this.runtimeOwner.request('read-record.accumulate-receipt', {}, { timeoutMs: 15000 });
      stage = 'receipt.decode';
      return result.data['receipt'] === null ? undefined : this.decodeReceipt(result.data['receipt']);
    } catch (error) {
      throw this.diagnosticError(stage, error);
    }
  }

  private decodeIntent(raw: ReadingRecordIntent): ReadingRecordIntent {
    if (typeof raw !== 'object' || raw === null || !this.validSlot(raw)) {
      throw new ReadingRecordRecoveryError('blocked', '阅读时长暂存格式无效，原记录已保留。');
    }
    if ((raw.sequence !== undefined || raw.deviceId !== undefined || raw.operationId !== undefined) &&
      (!Number.isSafeInteger(raw.sequence) || raw.sequence! <= 0 || typeof raw.deviceId !== 'string' ||
      !raw.deviceId || raw.deviceId.length > 128 || raw.operationId !== `${raw.deviceId}/${raw.sequence}`)) {
      throw new ReadingRecordRecoveryError('blocked', '阅读时长流水信息不完整，已保留原件。');
    }
    const intent = new ReadingRecordIntent(raw.acceptanceId, raw.bookName, raw.elapsedMillis, raw.readAt);
    intent.operationId = raw.operationId; intent.sequence = raw.sequence; intent.deviceId = raw.deviceId;
    return intent;
  }

  private decodeReceipt(value: unknown): ReadingRecordReceipt {
    const raw = requireObject(value, 'invalid reading delta receipt');
    const rec = requireObject(raw['record'], 'read-record.accumulate returned an invalid record');
    const record: ReadingRecord = {
      deviceId: requireString(rec, 'deviceId', 'read-record protocol returned invalid deviceId'),
      bookName: requireString(rec, 'bookName', 'read-record protocol returned invalid bookName'),
      readTime: requireNonNegativeInteger(rec, 'readTime', 'read-record protocol returned invalid readTime'),
      lastRead: requireNonNegativeInteger(rec, 'lastRead', 'read-record protocol returned invalid lastRead'),
    };
    if (typeof raw['author'] !== 'string') throw new Error('invalid reading delta author');
    const receipt: ReadingRecordReceipt = {
      operationId: requireString(raw, 'operationId', 'read-record protocol returned invalid operationId'),
      sequence: requireNonNegativeInteger(raw, 'sequence', 'read-record protocol returned invalid sequence'),
      deviceId: requireString(raw, 'deviceId', 'read-record protocol returned invalid deviceId'),
      bookName: requireString(raw, 'bookName', 'read-record protocol returned invalid bookName'),
      author: raw['author'] as string,
      elapsedMillis: requireNonNegativeInteger(raw, 'elapsedMillis', 'read-record protocol returned invalid elapsedMillis'),
      readAt: requireNonNegativeInteger(raw, 'readAt', 'read-record protocol returned invalid readAt'),
      record,
    };
    if (receipt.sequence <= 0 || receipt.elapsedMillis <= 0 || receipt.operationId !== `${receipt.deviceId}/${receipt.sequence}` ||
      record.deviceId !== receipt.deviceId || record.bookName !== receipt.bookName ||
      record.readTime < receipt.elapsedMillis || record.lastRead !== receipt.readAt) {
      throw new Error('mismatched reading delta receipt');
    }
    return receipt;
  }

  private checkReceipt(receipt: ReadingRecordReceipt, intent: ReadingRecordIntent): void {
    if (receipt.operationId !== intent.operationId || receipt.sequence !== intent.sequence ||
      receipt.deviceId !== intent.deviceId || receipt.bookName !== intent.bookName || receipt.author !== '' ||
      receipt.elapsedMillis !== intent.elapsedMillis || receipt.readAt !== intent.readAt) {
      throw new ReadingRecordRecoveryError('blocked', '阅读时长回执与待核对记录不一致，已拒绝再次累计。');
    }
  }

  private validSlot(slot: LegacySlot): boolean {
    return typeof slot.acceptanceId === 'string' && slot.acceptanceId.length > 0 && slot.acceptanceId.length <= 256 &&
      typeof slot.bookName === 'string' && slot.bookName.trim().length > 0 && this.utf8Bytes(slot.bookName) <= 4096 &&
      Number.isSafeInteger(slot.elapsedMillis) && slot.elapsedMillis > 0 && Number.isSafeInteger(slot.readAt) && slot.readAt >= 0;
  }

  private mergeElapsed(prior: ReadingRecordIntent, next: ReadingRecordIntent): ReadingRecordIntent {
    const elapsed = prior.elapsedMillis + next.elapsedMillis;
    if (!Number.isSafeInteger(elapsed)) throw new ReadingRecordRecoveryError('blocked', '阅读时长合并超过整数范围，原记录已保留。');
    return new ReadingRecordIntent(prior.acceptanceId, prior.bookName, elapsed, Math.max(prior.readAt, next.readAt));
  }

  private async deviceId(): Promise<string> {
    if (this.deviceIdTask !== undefined) return this.deviceIdTask;
    this.deviceIdTask = ReadingRecordGateway.shared.storeLane.enqueue(async (): Promise<string> => {
      this.assertCurrent();
      const filesDir = this.runtimeOwner.getUIAbilityContext().filesDir;
      const store = await this.ensureStore();
      const existing = ((await store.get(DEVICE_ID_KEY, '')) as string).trim();
      this.assertCurrent();
      const pending = ReadingRecordGateway.shared.unconfirmedDeviceIds.get(filesDir);
      if (pending === undefined && existing.length > 0) return existing;
      if (pending !== undefined && existing.length > 0 && existing !== pending) throw new Error('READING_RECORD_DEVICE_ID_CONFLICT');
      const original = pending ?? `harmony-${util.generateRandomUUID()}`;
      ReadingRecordGateway.shared.unconfirmedDeviceIds.set(filesDir, original);
      await store.put(DEVICE_ID_KEY, original);
      await store.flush();
      ReadingRecordGateway.shared.unconfirmedDeviceIds.delete(filesDir);
      return original;
    });
    try { return await this.deviceIdTask; } catch (error) { this.deviceIdTask = undefined; throw error; }
  }

  private async ensureStore(): Promise<preferences.Preferences> {
    if (this.store === undefined) {
      const ctx = this.runtimeOwner.getUIAbilityContext();
      this.store = await preferences.getPreferences(ctx, readerHostPreferencesName(ctx.filesDir, PREFS_NAME));
    }
    return this.store;
  }

  private noteFailure(error: Error): void {
    const diagnostic = this.diagnosticError('recovery', error).diagnostic;
    if (diagnostic !== this.lastError) {
      try { hilog.warn(0x5244, 'Reader', 'Reading duration recovery: %{public}s', diagnostic); } catch (_e) { /* ignore hilog failure */ }
    }
    this.lastError = diagnostic;
    this.dirty = true;
  }

  private diagnosticError(stage: string, error: unknown): ReadingRecordRecoveryError {
    if (error instanceof ReadingRecordRecoveryError && error.diagnostic.length > 0) return error;
    const raw = typeof error === 'object' && error !== null ? error as { name?: string; code?: string | number; event?: { error?: { code?: string } } } : undefined;
    const names = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'BusinessError', 'ReaderCoreRequestError'];
    const name = raw?.name !== undefined && names.includes(raw.name) ? raw.name : 'Other';
    const candidate = raw?.event?.error?.code ?? raw?.code;
    const codes = ['UNKNOWN_METHOD', 'INVALID_PARAMS', 'INVALID_PROTOCOL_VERSION', 'CANCELLED', 'TIMEOUT', 'INVALID_MESSAGE', 'INTERNAL', 'TRANSACTION_PENDING', 'BUSY', 'RESOURCE_EXHAUSTED'];
    let code = typeof candidate === 'number' && Number.isSafeInteger(candidate) ? String(candidate) :
      typeof candidate === 'string' && codes.includes(candidate) ? candidate : 'UNCLASSIFIED';
    if (error instanceof Error && /^Reader-Core request timed out: [0-9]+$/.test(error.message)) code = 'TIMEOUT';
    if (error instanceof Error && error.message === 'Reader-Core command was not admitted: runtime result reservation contract failed; drain and recreate') code = 'RESERVATION_CONTRACT_FAULT';
    const kind = error instanceof ReadingRecordRecoveryError ? error.kind : 'pending';
    return new ReadingRecordRecoveryError(kind, error instanceof ReadingRecordRecoveryError ? error.message : '阅读时长等待后台核对，待核对记录已保留。', `stage=${stage};kind=${kind};name=${name};code=${code}`);
  }

  private assertCurrent(): void {
    if (this.stopped || !isCurrentRuntimeOwner(this.runtimeOwner)) {
      throw new ReadingRecordRecoveryError('pending', '阅读时长服务已退役，核对未完成；请由当前服务继续核对。');
    }
  }

  private utf8Bytes(value: string): number {
    return value.length === 0 ? 0 : (new util.TextEncoder().encodeInto(value)?.byteLength ?? 0);
  }
}
