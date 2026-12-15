import util from '@ohos.util';
import type { JsonObject } from '@reader/core-harmony';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { sha256Hex } from '../../../app/BundledBookSourceSupply';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { ReaderCoreGateway, type BookshelfRemoveTarget, type ShelfBook } from '../../../app/ReaderCoreGateway';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { errorMessageOf } from '../../../common/ErrorMessage';

export type BookshelfManagementMethod = 'book-group.create' | 'book-group.update' | 'book-group.delete' | 'bookshelf.group.assign' | 'bookshelf.remove' | 'bookshelf.removeBatch';
export function isBookshelfRemovalMethod(method: BookshelfManagementMethod | undefined): boolean {
  return method === 'bookshelf.remove' || method === 'bookshelf.removeBatch';
}
type BookshelfManagementSurface = 'group' | 'removal';

interface ManagementOriginal {
  operationId: string;
  sequence: number;
  mutation: { method: BookshelfManagementMethod; params: JsonObject };
  receipt?: ManagementReceipt;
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
const IDLE_MUTATION: BookshelfManagementMutationState = {
  confirmation: 'undispatched', blocked: false, canContinueOriginal: false, message: '',
};

export interface BookshelfManagementPort {
  writesBlocked(): boolean;
  mutationSnapshot(surface?: BookshelfManagementSurface): BookshelfManagementMutationState;
  recoverWrites(admitted: () => boolean, continuation?: BookshelfOriginalIdentity): Promise<BookshelfManagementMutationState>;
  load(includeRecords?: boolean): Promise<BookshelfManagementData>;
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
  private static readonly gateways = new WeakMap<ReaderRuntimeOwner, BookshelfManagementGateway>();

  static forRuntime(owner: ReaderRuntimeOwner): BookshelfManagementGateway {
    let gateway = this.gateways.get(owner);
    if (gateway === undefined) {
      gateway = new BookshelfManagementGateway(owner);
      this.gateways.set(owner, gateway);
    }
    return gateway;
  }

  // Core keeps only the latest exact receipt, so an unresolved operation owns
  // this runtime's write lane until it settles or its library is retired.
  private readonly lane = new AsyncSerialLane();
  private readonly core: ReaderCoreGateway;
  private readonly owner: ReaderRuntimeOwner;
  private activationCurrent?: () => boolean;
  private original?: ManagementOriginal;
  private settledRemoval?: BookshelfManagementMutationState;
  private state = IDLE_MUTATION;

  private constructor(owner: ReaderRuntimeOwner) {
    this.owner = owner;
    this.core = new ReaderCoreGateway(owner);
  }

  writesBlocked(): boolean {
    this.invalidateRetired();
    return ReaderRuntimeOwner.isCurrent(this.owner) && this.original !== undefined;
  }

  mutationSnapshot(surface: BookshelfManagementSurface = 'group'): BookshelfManagementMutationState {
    this.invalidateRetired();
    return ReaderRuntimeOwner.isCurrent(this.owner) && this.state.method !== undefined &&
      isBookshelfRemovalMethod(this.state.method) === (surface === 'removal')
      ? { ...this.state } : { ...IDLE_MUTATION };
  }

  private invalidateRetired(): void {
    if (this.activationCurrent?.() === false && !this.owner.isLibraryReplacementInProgress()) {
      this.activationCurrent = undefined;
      this.original = undefined;
      this.settledRemoval = undefined;
      this.state = IDLE_MUTATION;
    }
  }

  private admission(admitted: () => boolean): () => boolean {
    this.invalidateRetired();
    if (this.activationCurrent === undefined) {
      this.activationCurrent = this.owner.currentLibraryActivationChecker();
    }
    const active = this.activationCurrent;
    return (): boolean => {
      try { return ReaderRuntimeOwner.isCurrent(this.owner) && active() && admitted(); } catch (_) { return false; }
    };
  }

  async load(includeRecords: boolean = true): Promise<BookshelfManagementData> {
    const [groups, shelf, records] = await Promise.all([
      this.owner.request('book-group.list', {}),
      this.core.loadBookshelf({ sortBy: 'manual', sortDirection: 'ascending' }),
      includeRecords ? this.owner.request('read-record.list', {}) : Promise.resolve(undefined),
    ]);
    const rawGroups = groups.data['groups'];
    if (!Array.isArray(rawGroups)) throw new Error('书架分组列表格式无效');
    if (records === undefined) {
      return { groups: rawGroups.map(groupValue), books: shelf.books, records: [], totalReadTime: 0, latestReadAt: 0 };
    }
    const rawRecords = records.data['records'];
    if (!Array.isArray(rawRecords)) throw new Error('书架管理列表格式无效');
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

  private qualifyOriginal(method: BookshelfManagementMethod, params: JsonObject, data: JsonObject): void {
    if (method === 'bookshelf.remove') {
      if (typeof data['removed'] !== 'boolean') throw new Error('bookshelf.remove returned invalid data');
      return;
    }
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

  write(method: BookshelfManagementMethod, params: JsonObject, evidence: ReaderWriteEvidence, admitted: () => boolean,
    onDispatched?: (original: BookshelfManagementMutationState) => void): Promise<void> {
    const current = this.admission(admitted);
    const removal = isBookshelfRemovalMethod(method);
    const terminal = removal ? this.owner.currentLibraryActivationChecker() : current;
    const payload = JSON.parse(JSON.stringify(params)) as JsonObject;
    const task: Promise<void> = this.lane.enqueue(async (): Promise<void> => {
      this.check(current);
      if (this.original !== undefined) throw new Error(this.state.message);
      this.requireCapability(method);
      const sequence = ((await this.query(undefined, current)).head?.sequence ?? 0) + 1;
      if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('书架管理流水号不可继续');
      this.check(current);
      const original: ManagementOriginal = {
        operationId: `${util.generateRandomUUID()}/${sequence}`, sequence, mutation: { method, params: payload },
      };
      try {
        const receipt = await this.apply(original, current, terminal, (): void => {
          if (removal) {
            this.settledRemoval = undefined;
            this.owner.trackLibraryOperation(task, (): Promise<void> => this.finishBeforeRetirement(terminal));
          }
          this.original = original;
          this.state = this.pending(original);
          evidence.dispatched();
          onDispatched?.({ ...this.state });
        });
        const settled = await this.settle(original, receipt, terminal, evidence);
        if (receipt.outcome === 'rejected') throw new Error(settled.message);
      } catch (error) {
        this.recordFailure(original, error);
        throw error as Error;
      }
    });
    return task;
  }

  private finishBeforeRetirement(current: () => boolean): Promise<void> {
    return this.lane.enqueue(async (): Promise<void> => {
      const original = this.original;
      if (!current() || original === undefined || !isBookshelfRemovalMethod(original.mutation.method)) return;
      try {
        const receipt = original.receipt ?? (await this.query(original, current)).receipt;
        if (receipt !== undefined) this.settledRemoval = await this.settle(original, receipt, current);
      } catch (error) { this.recordFailure(original, error); }
    });
  }

  recoverWrites(admitted: () => boolean, continuation?: BookshelfOriginalIdentity, surface: BookshelfManagementSurface = 'group',
    observedRemovalId?: string): Promise<BookshelfManagementMutationState> {
    const current = this.admission(admitted);
    const terminal = surface === 'removal' ? this.owner.currentLibraryActivationChecker() : current;
    const task: Promise<BookshelfManagementMutationState> = this.lane.enqueue(async (): Promise<BookshelfManagementMutationState> => {
      this.check(current);
      const settled = this.settledRemoval;
      if (surface === 'removal' && settled !== undefined && settled.operationId === observedRemovalId) return { ...settled };
      const original = this.original;
      if (original === undefined || isBookshelfRemovalMethod(original.mutation.method) !== (surface === 'removal')) {
        return { ...IDLE_MUTATION };
      }
      const matches = continuation?.operationId === original.operationId && continuation.method === original.mutation.method;
      try {
        let receipt = original.receipt;
        if (receipt !== undefined && !matches) return this.mutationSnapshot(surface);
        if (surface === 'removal') this.owner.trackLibraryOperation(task);
        if (receipt === undefined) {
          this.requireCapability(original.mutation.method);
          const query = await this.query(original, current, terminal);
          this.state.canContinueOriginal = query.canApplySameOriginal;
          receipt = query.receipt;
          if (receipt === undefined) {
            if (!matches || !query.canApplySameOriginal) return this.mutationSnapshot(surface);
            receipt = await this.apply(original, current, terminal);
          }
        }
        return await this.settle(original, receipt, terminal);
      } catch (error) {
        this.recordFailure(original, error);
        throw error as Error;
      }
    });
    return task;
  }

  private async settle(original: ManagementOriginal, receipt: ManagementReceipt, current: () => boolean,
    evidence?: ReaderWriteEvidence): Promise<BookshelfManagementMutationState> {
    this.check(current);
    const { method, params } = original.mutation;
    let message = '';
    if (receipt.outcome === 'applied') {
      this.qualifyOriginal(method, params, receipt.data);
      evidence?.confirmed();
      if (isBookshelfRemovalMethod(method)) {
        original.receipt = receipt;
        this.state = this.pending(original);
        const targets: BookshelfRemoveTarget[] = method === 'bookshelf.remove'
          ? [{ sourceId: params['sourceId'] as string, bookId: params['bookId'] as string }]
          : params['targets'] as BookshelfRemoveTarget[];
        await this.core.finishBookRemoval(targets, current);
        this.check(current);
      }
    } else {
      evidence?.rejectedBeforeExecution();
      const error = object(receipt.data['error']);
      message = typeof error['message'] === 'string' ? error['message'] : '书架操作未生效';
    }
    const settled: BookshelfManagementMutationState = { ...this.state, confirmation: receipt.outcome === 'applied' ? 'confirmed' : 'undispatched',
      message, blocked: false, canContinueOriginal: false };
    this.original = undefined;
    this.state = IDLE_MUTATION;
    return settled;
  }

  private pending(original: ManagementOriginal): BookshelfManagementMutationState {
    const { method, params } = original.mutation;
    return {
      confirmation: original.receipt === undefined ? 'unknown' : 'confirmed',
      blocked: true, canContinueOriginal: original.receipt !== undefined, message: '上次书架操作需要核对',
      operationId: original.operationId, sequence: original.sequence, method,
      sourceId: params['sourceId'] as string, bookId: params['bookId'] as string, group: params['group'] as string,
    };
  }

  private recordFailure(original: ManagementOriginal, error: unknown): void {
    this.invalidateRetired();
    if (this.original !== original) return;
    this.state.canContinueOriginal = original.receipt !== undefined;
    this.state.message = original.receipt === undefined
      ? errorMessageOf(error) : '书籍已移出书架；本地文件清理未完成';
  }

  private async apply(original: ManagementOriginal, current: () => boolean, terminal: () => boolean,
    onDispatch?: () => void): Promise<ManagementReceipt> {
    this.check(current);
    let sent = false;
    try {
      const event = await this.owner.request('bookshelf.management.mutation.apply', this.params(original),
        { canDispatch: current, onDispatch: (): void => { sent = true; onDispatch?.(); } });
      if (!sent) throw new Error('未收到书架操作的执行结果');
      return await this.qualifyReceipt(event.data, original);
    } catch (error) {
      if (sent && isBookshelfRemovalMethod(original.mutation.method) && terminal()) {
        const receipt = await this.query(original, terminal).then(result => result.receipt, () => undefined);
        if (receipt !== undefined) return receipt;
      }
      throw error as Error;
    }
  }
  private async query(original: ManagementOriginal | undefined, current: () => boolean,
    terminal: () => boolean = current): Promise<ManagementQuery> {
    const query: JsonObject = original === undefined ? {} : { operationId: original.operationId, expected: this.params(original) };
    const raw = (await this.owner.request('bookshelf.management.mutation.query', query,
      { canDispatch: current })).data;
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
    this.check(result.receipt === undefined ? current : terminal);
    return result;
  }
  private async qualifyReceipt(raw: JsonObject, original: ManagementOriginal): Promise<ManagementReceipt> {
    const binding = object(raw['binding']);
    if (binding['operationId'] !== original.operationId || binding['sequence'] !== original.sequence ||
      !fingerprint(binding['payloadFingerprint']) || (raw['outcome'] !== 'applied' && raw['outcome'] !== 'rejected') ||
      raw['method'] !== original.mutation.method) throw new Error('书架回执与原操作不符');
    const data = object(raw['data']);
    if (!fingerprint(raw['ackFingerprint']) || raw['ackFingerprint'] !== await sha256Hex(JSON.stringify([raw['method'], raw['outcome'], data])))
      throw new Error('书架回执校验失败');
    return raw as unknown as ManagementReceipt;
  }
  private params(original: ManagementOriginal): JsonObject {
    return { operationId: original.operationId, sequence: original.sequence, mutation: original.mutation };
  }
  private check(current: () => boolean): void {
    if (!current()) throw new Error('原书架服务已退役');
  }
  private requireCapability(method: BookshelfManagementMethod): void {
    if (!this.owner.supportsCoreCapability(isBookshelfRemovalMethod(method) ? 'bookshelf.removalMutation.v1' : 'bookshelf.managementMutation.v1'))
      throw new Error('当前版本不支持此书架操作');
  }
}

function fingerprint(value: unknown): boolean { return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value); }
