import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import fileIo from '@ohos.file.fs';
import type { BusinessError } from '@ohos.base';
import util from '@ohos.util';
import type { JsonObject } from '@reader/core-harmony';
import { BookRequestNotDispatchedError } from '../../../app/BookRequestScheduler';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import { sha256Hex } from '../../../app/BundledBookSourceSupply';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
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
}
export interface BookshelfManagementMutationState {
  confirmation: 'undispatched' | 'unknown' | 'confirmed';
  blocked: boolean; canContinueOriginal: boolean; message: string;
  operationId?: string; sequence?: number; method?: BookshelfManagementMethod;
  sourceId?: string; bookId?: string; group?: string;
}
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
  constructor(owner: ReaderRuntimeOwner) { this.owner = owner; }
  snapshot(): BookshelfManagementMutationState {
    return JSON.parse(JSON.stringify(this.state)) as BookshelfManagementMutationState;
  }

  execute<T>(method: BookshelfManagementMethod, params: JsonObject, qualify: OriginalQualification<T>,
    evidence: ReaderWriteEvidence | undefined, admitted: () => boolean): Promise<T> {
    return BookshelfManagementIntentStore.lane.enqueue(async (): Promise<T> => {
      this.check(admitted);
      let original: BookshelfManagementIntent | undefined;
      let sent = false;
      try {
        this.requireCapability(method);
        const retained = await this.load();
        if (retained !== undefined) { this.pending(retained); throw new Error(this.state.message); }
        const sequence = ((await this.query(undefined, admitted)).head?.sequence ?? 0) + 1;
        if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('书架管理流水号不可继续');
        this.check(admitted);
        original = { version: 1, operationId: `${util.generateRandomUUID()}/${sequence}`, sequence,
          mutation: { method, params: JSON.parse(JSON.stringify(params)) as JsonObject } };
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
        } else if (!sent || this.state.blocked) this.block(errorMessage(error));
        throw error as Error;
      }
    });
  }

  recover(qualify: OriginalQualification<unknown>, admitted: () => boolean, continuing: boolean = false):
    Promise<BookshelfManagementMutationState> {
    return BookshelfManagementIntentStore.lane.enqueue(async (): Promise<BookshelfManagementMutationState> => {
      try {
        this.check(admitted);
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
            if (!continuing || !query.canApplySameOriginal) return this.snapshot();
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
    if (original.terminal !== undefined) await this.qualifyReceipt(original.terminal, original);
    return original;
  }
  private async save(original: BookshelfManagementIntent): Promise<void> {
    this.check();
    original.recordFingerprint = await sha256Hex(this.raw(original, false));
    this.check();
    await replaceReaderAtomicSnapshot(this.path(), this.directory(), this.raw(original, true));
  }
  private async retire(original: BookshelfManagementIntent): Promise<void> {
    const retained = await this.load();
    if (retained?.operationId !== original.operationId || JSON.stringify(retained.mutation) !== JSON.stringify(original.mutation))
      throw new Error('原书架操作已变化');
    this.check();
    await replaceReaderAtomicSnapshot(this.path(), this.directory(), '');
    if (await fileIo.readText(this.path()) !== '') throw new Error('原书架记录尚未清除');
    this.state.blocked = false;
    this.state.canContinueOriginal = false;
    this.state.message = '';
  }
  private raw(original: BookshelfManagementIntent, fingerprint: boolean): string {
    return JSON.stringify({ version: original.version, operationId: original.operationId, sequence: original.sequence,
      mutation: original.mutation, terminal: original.terminal, recordFingerprint: fingerprint ? original.recordFingerprint : undefined });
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
  observeWrites(evidence: ReaderWriteEvidence | undefined, admitted?: () => boolean): void;
  mutationSnapshot(): BookshelfManagementMutationState;
  recoverWrites(admitted: () => boolean, continueOriginal?: boolean): Promise<BookshelfManagementMutationState>;
  load(): Promise<BookshelfManagementData>;
  createGroup(name: string, order: number): Promise<BookGroup>;
  updateGroup(group: BookGroup, name: string, order: number): Promise<BookGroup>;
  setGroupShown(group: BookGroup, visible: boolean): Promise<BookGroup>;
  deleteGroup(groupId: number): Promise<boolean>;
  assignGroup(book: ShelfBook, group: string): Promise<ShelfBook>;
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
function bookValue(raw: unknown): ShelfBook {
  const value = object(raw);
  for (const field of ['sourceId', 'bookId', 'title', 'author']) {
    if (typeof value[field] !== 'string') throw new Error('书籍字段格式无效');
  }
  for (const field of ['group', 'coverUrl', 'intro', 'lastChapter']) {
    if (value[field] !== undefined && value[field] !== null && typeof value[field] !== 'string') throw new Error('书籍元数据无效');
  }
  if (!Number.isSafeInteger(value['sortIndex']) || !Number.isSafeInteger(value['addedAt']) || (value['addedAt'] as number) < 0 ||
    (value['lastReadAt'] != null && !Number.isSafeInteger(value['lastReadAt']))) throw new Error('书籍时间或顺序无效');
  return value as unknown as ShelfBook;
}
function groupName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === '' || trimmed.length > 256) throw new Error('分组名不能为空且不得超过 256 字符');
  return trimmed;
}

export class BookshelfManagementGateway implements BookshelfManagementPort {
  private readonly core: ReaderCoreGateway;
  private readonly intents: BookshelfManagementIntentStore;
  private evidence?: ReaderWriteEvidence = undefined;
  private admitted?: () => boolean = undefined;

  private readonly owner: ReaderRuntimeOwner;
  constructor(owner: ReaderRuntimeOwner = ReaderRuntimeOwner.current(), intents?: BookshelfManagementIntentStore) {
    this.owner = owner;
    this.core = new ReaderCoreGateway(owner);
    this.intents = intents ?? BookshelfManagementIntentStore.forRuntime(owner);
  }
  observeWrites(evidence: ReaderWriteEvidence | undefined, admitted?: () => boolean): void {
    this.evidence = evidence;
    this.admitted = admitted;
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
      const book = bookValue(data['book']);
      if (book.sourceId !== params['sourceId'] || book.bookId !== params['bookId'] || (book.group ?? '').trim() !== params['group'])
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

  async recoverWrites(current: () => boolean, continuing: boolean = false): Promise<BookshelfManagementMutationState> {
    const qualify = (method: BookshelfManagementMethod, params: JsonObject, data: JsonObject): void => this.qualifyOriginal(method, params, data);
    const state = await this.intents.recover(qualify, current, false);
    return continuing && state.canContinueOriginal && state.method !== 'bookshelf.remove' && state.method !== 'bookshelf.removeBatch' ?
      this.intents.recover(qualify, current, true) : state;
  }

  private write(method: BookshelfManagementMethod, params: JsonObject): Promise<JsonObject> {
    const current = this.admitted;
    return this.intents.execute(method, params, (actual: BookshelfManagementMethod, original: JsonObject, result: JsonObject): JsonObject => {
      this.qualifyOriginal(actual, original, result);
      return result;
    }, this.evidence, (): boolean => ReaderRuntimeOwner.isCurrent(this.owner) && (current?.() ?? true));
  }
  async createGroup(name: string, order: number): Promise<BookGroup> {
    if (!Number.isSafeInteger(order)) throw new Error('分组顺序无效');
    return groupValue((await this.write('book-group.create', { groupName: groupName(name), order, enableRefresh: true, show: true }))['group']);
  }
  async updateGroup(group: BookGroup, name: string, order: number): Promise<BookGroup> {
    if (!Number.isSafeInteger(group.groupId) || !Number.isSafeInteger(order)) throw new Error('分组标识或顺序无效');
    return groupValue((await this.write('book-group.update', { groupId: group.groupId, groupName: groupName(name), order,
      enableRefresh: group.enableRefresh, show: group.show }))['group']);
  }
  async setGroupShown(group: BookGroup, visible: boolean): Promise<BookGroup> {
    return groupValue((await this.write('book-group.update', { groupId: group.groupId, show: visible }))['group']);
  }
  async deleteGroup(groupId: number): Promise<boolean> {
    if (!Number.isSafeInteger(groupId)) throw new Error('分组标识无效');
    return (await this.write('book-group.delete', { groupId }))['deleted'] === true;
  }
  async assignGroup(book: ShelfBook, group: string): Promise<ShelfBook> {
    return bookValue((await this.write('bookshelf.group.assign',
      { sourceId: book.sourceId, bookId: book.bookId, group: group.trim() }))['book']);
  }
}
