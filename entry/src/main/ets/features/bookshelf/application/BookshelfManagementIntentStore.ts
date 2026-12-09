import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import fileIo from '@ohos.file.fs';
import type { BusinessError } from '@ohos.base';
import util from '@ohos.util';
import type { JsonObject } from '@reader/core-harmony';
import { BookRequestNotDispatchedError } from '../../../app/BookRequestScheduler';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { replaceReaderAtomicSnapshot, quarantineCorruptSnapshotFile } from '../../../app/ReaderAtomicSnapshotFile';
import { sha256Hex } from '../../../app/BundledBookSourceSupply';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { registerLibraryActivationCacheReset } from '../../../app/ReaderLibraryActivationRegistry';
import { matchesLibraryActivation, readLibraryActivationState } from '../../../common/ReaderRuntimeOwnerPort';
import { ReaderCoreGateway, type ShelfBook } from '../../../app/ReaderCoreGateway';

export type BookshelfManagementMethod = 'book-group.create' | 'book-group.update' | 'book-group.delete' | 'bookshelf.group.assign' | 'bookshelf.remove' | 'bookshelf.removeBatch';
export function isBookshelfRemovalMethod(method: BookshelfManagementMethod | undefined): boolean {
  return method === 'bookshelf.remove' || method === 'bookshelf.removeBatch';
}
export interface BookshelfManagementIntent {
  version: 1; operationId: string; sequence: number;
  mutation: { method: BookshelfManagementMethod; params: JsonObject };
  terminal?: JsonObject;
  recordFingerprint?: string;
  libraryId?: string;
  writerInstanceId?: string;
}
export interface BookshelfManagementMutationState {
  confirmation: 'undispatched' | 'unknown' | 'confirmed';
  blocked: boolean; canContinueOriginal: boolean; message: string;
  operationId?: string; sequence?: number; method?: BookshelfManagementMethod;
  sourceId?: string; bookId?: string; group?: string;
}
export interface BookshelfOriginalIdentity { operationId: string; method: BookshelfManagementMethod; }
interface ManagementReceipt { binding: { operationId: string; sequence: number; payloadFingerprint: string };
  method: BookshelfManagementMethod; outcome: 'applied' | 'rejected'; data: JsonObject; ackFingerprint: string; }
interface ManagementQuery { head?: { operationId: string; sequence: number; payloadFingerprint?: string };
  receipt?: ManagementReceipt; canApplySameOriginal: boolean; }
const METHODS: BookshelfManagementMethod[] = ['book-group.create', 'book-group.update', 'book-group.delete', 'bookshelf.group.assign', 'bookshelf.remove', 'bookshelf.removeBatch'];

type OriginalQualification<T> = (method: BookshelfManagementMethod, params: JsonObject, data: JsonObject) => T;

/** Core retains only its latest exact receipt. Keep the v1 original until that
 * receipt and any post-removal asset cleanup have been confirmed. */
export class BookshelfManagementIntentStore {
  private static readonly retained = new WeakMap<ReaderRuntimeOwner, BookshelfManagementIntentStore>();
  private static readonly lane = new AsyncSerialLane();
  static forRuntime(owner: ReaderRuntimeOwner): BookshelfManagementIntentStore {
    if (!ReaderRuntimeOwner.isCurrent(owner)) throw new Error('BOOKSHELF_MANAGEMENT_OWNER_RETIRED');
    const store = this.retained.get(owner) ?? new BookshelfManagementIntentStore(owner);
    this.retained.set(owner, store);
    return store;
  }
  private state: BookshelfManagementMutationState = {
    confirmation: 'undispatched', blocked: false, canContinueOriginal: false, message: '',
  };

  private readonly owner: ReaderRuntimeOwner;
  constructor(owner: ReaderRuntimeOwner) {
    this.owner = owner;
    registerLibraryActivationCacheReset((): void => {
      this.state = { confirmation: 'undispatched', blocked: false, canContinueOriginal: false, message: '' };
    });
  }
  snapshot(): BookshelfManagementMutationState {
    return JSON.parse(JSON.stringify(this.state)) as BookshelfManagementMutationState;
  }

  execute<T>(method: BookshelfManagementMethod, params: JsonObject, qualify: OriginalQualification<T>,
    evidence: ReaderWriteEvidence | undefined, admitted: () => boolean): Promise<T> {
    return BookshelfManagementIntentStore.lane.enqueue(async (): Promise<T> => {
      this.check(admitted);
      let original: BookshelfManagementIntent | undefined;
      let sent = false;
      let loadFailed = false;
      let saveAttempted = false;
      try {
        this.requireCapability(method);
        let retained: BookshelfManagementIntent | undefined;
        try { retained = await this.load(); }
        catch (loadError) { loadFailed = true; throw loadError; }
        if (retained !== undefined) { this.pending(retained); throw new Error(this.state.message); }
        const sequence = ((await this.query(undefined, admitted)).head?.sequence ?? 0) + 1;
        if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('书架管理流水号不可继续');
        this.check(admitted);
        const activation = await readLibraryActivationState(this.owner);
        original = { version: 1, operationId: `${util.generateRandomUUID()}/${sequence}`, sequence,
          mutation: { method, params: JSON.parse(JSON.stringify(params)) as JsonObject },
          ...(activation.status === 'ok' && activation.identity !== undefined
            ? { libraryId: activation.identity.libraryId, writerInstanceId: activation.identity.writerInstanceId }
            : {}) };
        saveAttempted = true;
        await this.save(original);
        this.pending(original);
        const receipt = await this.apply(original, admitted, (): void => { sent = true; evidence?.dispatched(); });
        if (!sent) throw new Error('未收到书架操作的执行结果');
        if (receipt.outcome === 'rejected') {
          evidence?.rejectedBeforeExecution();
          await this.finish(original, receipt);
          throw new Error(this.state.message);
        }
        const result = qualify(method, original.mutation.params, receipt.data);
        evidence?.confirmed();
        await this.finish(original, receipt);
        return result;
      } catch (error) {
        if (original !== undefined && !sent && error instanceof BookRequestNotDispatchedError) {
          evidence?.rejectedBeforeExecution();
          this.state.confirmation = 'undispatched';
          try { await this.retire(original); } catch (_) { this.block('书架记录清理尚未确认'); }
        } else if (loadFailed || saveAttempted || sent || this.state.blocked) {
          this.block(errorMessage(error));
        }
        throw error as Error;
      }
    });
  }

  recover(qualify: OriginalQualification<unknown>, admitted: () => boolean, continuation?: BookshelfOriginalIdentity):
    Promise<BookshelfManagementMutationState> {
    return BookshelfManagementIntentStore.lane.enqueue(async (): Promise<BookshelfManagementMutationState> => {
      this.check(admitted);
      try {
        const original = await this.load();
        if (original === undefined) {
          this.state.blocked = false;
          this.state.canContinueOriginal = false;
          return this.snapshot();
        }
        this.pending(original);
        let receipt = original.terminal === undefined ? undefined : await this.qualifyReceipt(original.terminal, original);
        if (receipt === undefined) {
          this.requireCapability(original.mutation.method);
          const query = await this.query(original, admitted);
          receipt = query.receipt;
          if (receipt === undefined) {
            this.state.canContinueOriginal = query.canApplySameOriginal;
            if (!query.canApplySameOriginal || continuation === undefined || original.operationId !== continuation.operationId ||
              original.mutation.method !== continuation.method) return this.snapshot();
            await this.save(original);
            let sent = false;
            receipt = await this.apply(original, admitted, (): void => { sent = true; });
            if (!sent) throw new Error('未收到原书架操作的执行结果');
          }
        }
        if (receipt.outcome === 'applied') qualify(original.mutation.method, original.mutation.params, receipt.data);
        await this.finish(original, receipt);
        return this.snapshot();
      } catch (error) { this.block(errorMessage(error)); throw error as Error; }
    });
  }

  completeRemoval(id: string, cleanup: (intent: BookshelfManagementIntent) => Promise<void>, admitted: () => boolean): Promise<void> {
    return BookshelfManagementIntentStore.lane.enqueue(async (): Promise<void> => {
      this.check(admitted);
      const original = await this.load();
      if (original === undefined || original.operationId !== id || !isBookshelfRemovalMethod(original.mutation.method) ||
        original.terminal?.['outcome'] !== 'applied') throw new Error('待清理的原删除操作已变化');
      this.pending(original);
      try {
        this.check(admitted);
        await cleanup(original);
        this.check(admitted);
        await this.retire(original);
      } catch (error) {
        this.block('书籍已移出书架；本地文件清理未完成');
        this.state.canContinueOriginal = this.current(admitted);
        throw error as Error;
      }
    });
  }
  private async apply(original: BookshelfManagementIntent, admitted: () => boolean, sent: () => void): Promise<ManagementReceipt> {
    this.check(admitted);
    const event = await this.owner.request('bookshelf.management.mutation.apply', this.params(original),
      { canDispatch: (): boolean => this.current(admitted), onDispatch: sent });
    return this.qualifyReceipt(event.data, original);
  }
  private async query(original: BookshelfManagementIntent | undefined, admitted: () => boolean): Promise<ManagementQuery> {
    const query: JsonObject = original === undefined ? {} : { operationId: original.operationId, expected: this.params(original) };
    const raw = (await this.owner.request('bookshelf.management.mutation.query', query,
      { canDispatch: (): boolean => this.current(admitted) })).data;
    const result: ManagementQuery = { canApplySameOriginal: raw['canApplySameOriginal'] === true };
    if (typeof raw['canApplySameOriginal'] !== 'boolean') throw new Error('书架原操作续办状态无效');
    if (raw['head'] !== null) {
      const head = object(raw['head']);
      if (typeof head['operationId'] !== 'string' || !Number.isSafeInteger(head['sequence']) || (head['sequence'] as number) < 1 ||
        (head['payloadFingerprint'] !== undefined && !fingerprint(head['payloadFingerprint']))) throw new Error('书架流水号无效');
      result.head = head as unknown as ManagementQuery['head'];
    }
    if (raw['receipt'] !== null) {
      if (original === undefined) throw new Error('书架查询收到未指定的回执');
      const receipt = await this.qualifyReceipt(object(raw['receipt']), original);
      const head = result.head;
      if (head === undefined || head.sequence < receipt.binding.sequence || (head.sequence === receipt.binding.sequence &&
        (head.operationId !== receipt.binding.operationId ||
          (head.payloadFingerprint !== undefined && head.payloadFingerprint !== receipt.binding.payloadFingerprint))))
        throw new Error('书架流水号与原回执不符');
      result.receipt = receipt;
    }
    if (result.canApplySameOriginal && (original === undefined ||
      (result.head?.sequence ?? 0) !== original.sequence - (result.receipt === undefined ? 1 : 0)))
      throw new Error('原书架操作续办标识无效');
    return result;
  }
  private async qualifyReceipt(raw: JsonObject, original: BookshelfManagementIntent): Promise<ManagementReceipt> {
    const binding = object(raw['binding']);
    if (binding['operationId'] !== original.operationId || binding['sequence'] !== original.sequence ||
      !fingerprint(binding['payloadFingerprint']) || (raw['outcome'] !== 'applied' && raw['outcome'] !== 'rejected') ||
      raw['method'] !== original.mutation.method) throw new Error('书架回执与原操作不符');
    const data = object(raw['data']);
    if (!fingerprint(raw['ackFingerprint']) || raw['ackFingerprint'] !== await sha256Hex(JSON.stringify([raw['method'], raw['outcome'], data])))
      throw new Error('书架回执校验失败');
    return raw as unknown as ManagementReceipt;
  }
  private async finish(original: BookshelfManagementIntent, receipt: ManagementReceipt): Promise<void> {
    original.terminal = receipt as unknown as JsonObject;
    this.pending(original);
    const removal = receipt.outcome === 'applied' && isBookshelfRemovalMethod(original.mutation.method);
    try {
      if (removal) {
        await this.save(original);
        this.state.canContinueOriginal = true;
        this.state.message = '书籍已移出书架；本地文件清理仍需完成';
      } else {
        await this.retire(original);
        if (receipt.outcome === 'rejected') {
          const error = receipt.data['error'];
          this.state.message = error !== null && typeof error === 'object' && typeof (error as JsonObject)['message'] === 'string' ?
            (error as JsonObject)['message'] as string : '书架操作未生效';
        }
      }
    } catch (_) { this.block('书架操作已核对；原记录清理尚未确认'); }
  }
  private pending(original: BookshelfManagementIntent): void {
    const method = original.mutation.method, params = original.mutation.params;
    const outcome = original.terminal?.['outcome'];
    this.state = { confirmation: outcome === 'applied' ? 'confirmed' : outcome === 'rejected' ? 'undispatched' : 'unknown',
      blocked: true, canContinueOriginal: false, message: '上次书架操作需要核对',
      operationId: original.operationId, sequence: original.sequence, method,
      sourceId: params['sourceId'] as string, bookId: params['bookId'] as string, group: params['group'] as string };
  }
  private block(message: string): void {
    this.state.blocked = true;
    this.state.canContinueOriginal = false;
    this.state.message = message;
  }

  private async load(): Promise<BookshelfManagementIntent | undefined> {
    this.check();
    let raw: string;
    try { raw = await fileIo.readText(this.path()); }
    catch (error) { if ((error as BusinessError).code === 13900002) return undefined; throw error as Error; }
    if (raw === '') return undefined;
    const original = JSON.parse(raw) as BookshelfManagementIntent;
    if (original?.version !== 1 || !Number.isSafeInteger(original.sequence) || original.sequence < 1 ||
      typeof original.operationId !== 'string' ||
      !new RegExp('^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/' + original.sequence + '$').test(original.operationId) ||
      !METHODS.includes(original.mutation?.method) || !fingerprint(original.recordFingerprint) ||
      await sha256Hex(this.raw(original, false)) !== original.recordFingerprint) throw new Error('原书架记录无效，已保留');
    object(original.mutation.params);
    if (this.owner.readLibraryBackupIdentity !== undefined) {
      const activation = await readLibraryActivationState(this.owner);
      if (matchesLibraryActivation(original, activation) === 'mismatch') {
        await quarantineCorruptSnapshotFile(this.path(), this.directory(), '');
        this.state = { confirmation: 'undispatched', blocked: false, canContinueOriginal: false, message: '' };
        return undefined;
      }
    }
    if (original.terminal !== undefined) await this.qualifyReceipt(original.terminal, original);
    return original;
  }
  private async save(original: BookshelfManagementIntent): Promise<void> {
    this.check();
    original.recordFingerprint = await sha256Hex(this.raw(original, false));
    this.check();
    const path = this.path(), raw = this.raw(original, true);
    await replaceReaderAtomicSnapshot(path, this.directory(), raw);
    if (await fileIo.readText(path) !== raw) throw new Error('原书架记录写入尚未确认');
  }
  private async retire(original: BookshelfManagementIntent): Promise<void> {
    const retained = await this.load();
    if (retained?.operationId !== original.operationId || JSON.stringify(retained.mutation) !== JSON.stringify(original.mutation))
      throw new Error('原书架操作已变化');
    this.check();
    await replaceReaderAtomicSnapshot(this.path(), this.directory(), '');
    if (await fileIo.readText(this.path()) !== '') throw new Error('原书架记录尚未清除');
    const outcome = original.terminal?.['outcome'];
    this.state = {
      confirmation: outcome === 'applied' ? 'confirmed' : 'undispatched',
      blocked: false,
      canContinueOriginal: false,
      message: '',
    };
  }
  private raw(original: BookshelfManagementIntent, fingerprint: boolean): string {
    const payload: Record<string, unknown> = {
      version: original.version, operationId: original.operationId, sequence: original.sequence,
      mutation: original.mutation, terminal: original.terminal,
      recordFingerprint: fingerprint ? original.recordFingerprint : undefined,
    };
    if (original.libraryId !== undefined) payload['libraryId'] = original.libraryId;
    if (original.writerInstanceId !== undefined) payload['writerInstanceId'] = original.writerInstanceId;
    return JSON.stringify(payload);
  }
  private params(original: BookshelfManagementIntent): JsonObject {
    return { operationId: original.operationId, sequence: original.sequence, mutation: original.mutation };
  }
  private directory(): string { return readerHostFilesDirectory(this.owner.getUIAbilityContext().filesDir); }
  private path(): string { return this.directory() + '/reader-bookshelf-management-intent-v1.json'; }
  private current(admitted?: () => boolean): boolean {
    try { return ReaderRuntimeOwner.isCurrent(this.owner) && (admitted?.() ?? true); } catch (_) { return false; }
  }
  private check(admitted?: () => boolean): void {
    if (!this.current(admitted)) throw new Error('原书架服务已退役，保留记录由当前服务核对');
  }
  private requireCapability(method: BookshelfManagementMethod): void {
    if (!this.owner.supportsCoreCapability(isBookshelfRemovalMethod(method) ? 'bookshelf.removalMutation.v1' : 'bookshelf.managementMutation.v1'))
      throw new Error('当前版本不支持此书架操作');
  }
}

function fingerprint(value: unknown): boolean { return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value); }
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : '书架操作未确认'; }

export interface BookshelfManagementPort {
  mutationSnapshot(): BookshelfManagementMutationState;
  recoverWrites(admitted: () => boolean, continuation?: BookshelfOriginalIdentity): Promise<BookshelfManagementMutationState>;
  load(): Promise<BookshelfManagementData>;
  write(method: BookshelfManagementMethod, params: JsonObject, evidence: ReaderWriteEvidence, current: () => boolean): Promise<void>;
}

export interface BookGroup {
  groupId: number;
  groupName: string;
  order: number;
  enableRefresh: boolean;
  show: boolean;
}

export interface ShelfReadRecord {
  deviceId: string;
  bookName: string;
  readTime: number;
  lastRead: number;
}

export interface BookshelfManagementData {
  groups: BookGroup[];
  books: ShelfBook[];
  records: ShelfReadRecord[];
  totalReadTime: number;
  latestReadAt: number;
}

function object(value: unknown): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('书架操作返回格式无效');
  return value as JsonObject;
}
function groupValue(raw: unknown): BookGroup {
  const value = object(raw);
  if (!Number.isSafeInteger(value['groupId']) || !Number.isSafeInteger(value['order']) ||
    typeof value['groupName'] !== 'string' || typeof value['enableRefresh'] !== 'boolean' || typeof value['show'] !== 'boolean')
    throw new Error('分组结果格式无效');
  return value as unknown as BookGroup;
}
export class BookshelfManagementGateway implements BookshelfManagementPort {
  private readonly core: ReaderCoreGateway;
  private readonly intents: BookshelfManagementIntentStore;

  private readonly owner: ReaderRuntimeOwner;
  constructor(owner: ReaderRuntimeOwner = ReaderRuntimeOwner.current(), intents?: BookshelfManagementIntentStore) {
    this.owner = owner;
    this.core = new ReaderCoreGateway(owner);
    this.intents = intents ?? BookshelfManagementIntentStore.forRuntime(owner);
  }
  mutationSnapshot(): BookshelfManagementMutationState { return this.intents.snapshot(); }

  async load(): Promise<BookshelfManagementData> {
    const [groups, records, shelf] = await Promise.all([
      this.owner.request('book-group.list', {}), this.owner.request('read-record.list', {}),
      this.core.loadBookshelf({ sortBy: 'manual', sortDirection: 'ascending' }),
    ]);
    const rawGroups = groups.data['groups'], rawRecords = records.data['records'];
    if (!Array.isArray(rawGroups) || !Array.isArray(rawRecords)) throw new Error('书架管理列表格式无效');
    let totalReadTime = 0, latestReadAt = 0;
    const logs = rawRecords.map((raw: unknown): ShelfReadRecord => {
      const record = object(raw);
      if (typeof record['deviceId'] !== 'string' || typeof record['bookName'] !== 'string' ||
        !Number.isSafeInteger(record['readTime']) || !Number.isSafeInteger(record['lastRead']))
        throw new Error('阅读记录格式无效');
      const time = record['readTime'] as number, last = record['lastRead'] as number;
      if (time < 0 || last < 0) throw new Error('阅读记录时间无效');
      totalReadTime += time;
      latestReadAt = Math.max(latestReadAt, last);
      return { deviceId: record['deviceId'], bookName: record['bookName'], readTime: time, lastRead: last };
    });
    if (!Number.isSafeInteger(totalReadTime)) throw new Error('阅读总时长超出安全范围');
    return { groups: rawGroups.map(groupValue), books: shelf.books, records: logs, totalReadTime, latestReadAt };
  }

  qualifyOriginal(method: BookshelfManagementMethod, params: JsonObject, data: JsonObject): void {
    if (method === 'bookshelf.remove') { this.core.qualifyBookRemoval(data); return; }
    if (method === 'bookshelf.removeBatch') {
      this.core.qualifyBookBatchRemoval(params['targets'] as { sourceId: string; bookId: string }[], data);
      return;
    }
    if (method === 'book-group.delete') {
      if (data['groupId'] !== params['groupId'] || typeof data['deleted'] !== 'boolean') throw new Error('删除结果与原请求不符');
      return;
    }
    if (method === 'bookshelf.group.assign') {
      const book = object(data['book']), group = book['group'];
      if (book['sourceId'] !== params['sourceId'] || book['bookId'] !== params['bookId'] ||
        (group != null && typeof group !== 'string') || ((group as string | undefined) ?? '').trim() !== params['group'])
        throw new Error('分配结果与原请求不符');
      return;
    }
    const group = groupValue(data['group']);
    const fields = ['groupId', 'groupName', 'order', 'enableRefresh', 'show'];
    const result = group as unknown as JsonObject;
    for (const field of fields) {
      if (params[field] !== undefined && params[field] !== result[field]) throw new Error('分组结果与原请求不符');
    }
  }

  recoverWrites(current: () => boolean, continuation?: BookshelfOriginalIdentity): Promise<BookshelfManagementMutationState> {
    return this.intents.recover((method, params, data) => this.qualifyOriginal(method, params, data), current,
      isBookshelfRemovalMethod(continuation?.method) ? undefined : continuation);
  }

  write(method: BookshelfManagementMethod, params: JsonObject, evidence: ReaderWriteEvidence, current: () => boolean): Promise<void> {
    return this.intents.execute(method, params, (actual, original, data): void => this.qualifyOriginal(actual, original, data), evidence, current);
  }
}
