import { hilog } from '@kit.PerformanceAnalysisKit';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import type { JsonObject } from '@reader/core-harmony';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { projectOperationFacts, type CommitConfirmationKind, type CommitReadbackPhase, type OperationFacts } from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import { BOOKSHELF_GROUPS_REVISION_STORAGE_KEY } from './BookshelfFlowGateway';
import {
  BookshelfManagementGateway,
  isBookshelfRemovalMethod,
  type BookGroup, type BookshelfManagementMethod, type BookshelfManagementMutationState,
  type BookshelfManagementData, type BookshelfOriginalIdentity,
  type BookshelfManagementPort,
} from './BookshelfManagementGateway';
const DOMAIN = 0x5244;
let bookshelfManagementGeneration: number = 0;

export interface BookshelfManagementSnapshot {
  data: BookshelfManagementData;
  busy: boolean;
  statusMessage: string;
  receipt?: PersistedReceiptProjection<BookshelfManagementData>;
  readFacts?: OperationFacts<BookshelfManagementData>;
  mutationBlocked?: boolean;
  managementMutation?: BookshelfManagementMutationState;
  batchGroupResults: BookshelfBatchGroupResult[];
}

export interface BookshelfBatchGroupResult {
  sourceId: string;
  bookId: string;
  title: string;
  confirmation: CommitConfirmationKind;
  readback: CommitReadbackPhase;
}

interface BookshelfChange { method: BookshelfManagementMethod; params: JsonObject; book?: ShelfBook; }

// A recovered assignment can publish several receipts while the shelf reloads.
// Only the first confirmed transition for the original book changes its group.
export function recoveredShelfGroup(book: ShelfBook, previous: BookshelfManagementMutationState | undefined,
  next: BookshelfManagementMutationState | undefined): string | undefined {
  if (next?.method !== 'bookshelf.group.assign' || !next.operationId || next.blocked ||
    next.confirmation !== 'confirmed' || next.sourceId !== book.sourceId || next.bookId !== book.bookId) return undefined;
  if (previous?.blocked) {
    if (previous.operationId !== next.operationId || previous.sequence !== next.sequence || previous.method !== next.method ||
      previous.sourceId !== next.sourceId || previous.bookId !== next.bookId || previous.group !== next.group) return undefined;
  } else if (previous?.operationId === next.operationId) return undefined;
  return next.group;
}

export function uniqueBooksByIdentity(books: readonly ShelfBook[]): ShelfBook[] {
  const keys = new Set<string>();
  return books.filter((book: ShelfBook): boolean => {
    const key = JSON.stringify([book.sourceId, book.bookId]);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}
export const EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT: BookshelfManagementSnapshot = {
  data: { groups: [], books: [], records: [], totalReadTime: 0, latestReadAt: 0 }, busy: false, statusMessage: '', batchGroupResults: [],
};

function activeLibrary(owner: ReaderRuntimeOwner): () => boolean {
  const current = owner.currentLibraryActivationChecker();
  return (): boolean => ReaderRuntimeOwner.isCurrent(owner) && current();
}

export class BookshelfManagementOrchestrator {
  private readonly lane = new AsyncSerialLane();
  private snapshot = JSON.parse(JSON.stringify(EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT)) as BookshelfManagementSnapshot;
  private identity?: string = undefined;
  private session = 0;
  private pending = 0;
  private includeRecords = true;
  private writeGeneration = 0;
  private readbackBlocked = false;
  private hasLoadedSnapshot = false;

  private emit: (snapshot: BookshelfManagementSnapshot) => void;
  private current: () => boolean;
  private readonly gateway: BookshelfManagementPort;
  private readonly live: () => boolean;
  constructor(emit: (snapshot: BookshelfManagementSnapshot) => void, current: () => boolean,
    owner: ReaderRuntimeOwner = ReaderRuntimeOwner.current(),
    gateway: BookshelfManagementPort = BookshelfManagementGateway.forRuntime(owner),
    live: () => boolean = activeLibrary(owner)) {
    this.emit = emit;
    this.current = current;
    this.gateway = gateway;
    this.live = live;
  }

  attachPresentation(identity: string, emit: (snapshot: BookshelfManagementSnapshot) => void, current: () => boolean): boolean {
    if (identity === '' || !this.live() || !current()) return false;
    if (identity !== this.identity) {
      this.session += 1;
      this.identity = identity;
      this.emit = emit;
      this.current = current;
      this.publish();
    }
    return true;
  }
  detachPresentation(identity: string): void {
    if (this.identity !== identity) return;
    this.session += 1;
    this.identity = undefined;
    this.current = (): boolean => false;
  }
  isPresentationCurrent(identity: string): boolean { return this.admitted(identity); }
  currentSnapshot(): BookshelfManagementSnapshot {
    const s = this.snapshot;
    const removalBlocked = s.managementMutation?.blocked !== true && this.gateway.mutationSnapshot('removal').blocked;
    const managementMutation: BookshelfManagementMutationState | undefined = removalBlocked ? {
      blocked: true, confirmation: 'unknown', canContinueOriginal: false, message: '有移除操作待核对，请返回书架处理后再管理分组',
    } : s.managementMutation;
    return { data: s.data, busy: this.pending > 0, mutationBlocked: this.blocked(), statusMessage: s.statusMessage,
      receipt: s.receipt, readFacts: s.readFacts, managementMutation, batchGroupResults: s.batchGroupResults };
  }
  private admitted(identity: string | undefined): boolean { return identity === this.identity && this.active(this.session); }
  private active(session: number): boolean {
    try { return this.live() && this.current() && this.session === session; } catch (_) { return false; }
  }
  private writeOrGatewayBlocked(): boolean {
    return this.snapshot.receipt?.receipt.confirmation === 'unknown' || this.gateway.writesBlocked();
  }
  private blocked(): boolean {
    const receipt = this.snapshot.receipt?.receipt;
    return this.readbackBlocked || this.writeOrGatewayBlocked() ||
      (receipt?.confirmation === 'confirmed' && receipt.readback === 'failed');
  }
  private mayWrite(identity: string | undefined): boolean {
    return this.admitted(identity) && this.pending === 0 && !this.blocked();
  }
  private publish(): void {
    if (this.active(this.session)) {
      try { this.emit(this.currentSnapshot()); }
      catch (error) { hilog.warn(DOMAIN, 'Reader', 'Bookshelf management observer: %{private}s', (error as Error).message); }
    }
  }
  private queue(work: (session: number) => Promise<void>, write: boolean = false): Promise<void> {
    const session = this.session;
    this.pending += 1;
    // Reserve the lane before notifying a listener that might synchronously call back.
    const accepted = this.lane.enqueue(async (): Promise<void> => {
      if (this.active(session) && (!write || !this.blocked())) await work(session);
    });
    this.publish();
    return accepted.catch((error: Error): void => {
      hilog.warn(DOMAIN, 'Reader', 'Bookshelf management operation: %{private}s', error.message);
    }).finally((): void => { this.pending -= 1; this.publish(); });
  }

  open(identity?: string, includeRecords: boolean = true): void {
    if (!this.admitted(identity)) return;
    this.includeRecords = includeRecords;
    this.read();
  }
  reconcile(generation: number, identity?: string): void {
    const read = this.snapshot.readFacts, write = this.snapshot.receipt;
    if (this.admitted(identity) && this.pending === 0 && ((read?.generation === generation && read.canRetry) ||
      (write?.facts.generation === generation && (write.facts.canRetry || this.blocked())))) this.read();
  }
  continueOriginal(generation: number, identity?: string): void {
    const original = this.snapshot.managementMutation;
    if (this.admitted(identity) && this.pending === 0 && this.snapshot.receipt?.facts.generation === generation &&
      original?.canContinueOriginal && original.operationId !== undefined && original.method !== undefined &&
      !isBookshelfRemovalMethod(original.method)) this.read({ operationId: original.operationId, method: original.method });
  }
  private read(continuation?: BookshelfOriginalIdentity): void {
    void this.queue(async (session: number): Promise<void> => {
      await this.recover(session, continuation);
      await this.reload(session);
    });
  }
  private async recover(session: number, continuation?: BookshelfOriginalIdentity): Promise<void> {
    let state: BookshelfManagementMutationState;
    try { state = await this.gateway.recoverWrites((): boolean => this.active(session), continuation); }
    catch (_) { state = this.gateway.mutationSnapshot(); }
    if (!this.active(session)) return;
    const previous = this.snapshot.managementMutation;
    if (state.operationId !== undefined &&
      (!previous?.blocked || (previous.operationId === state.operationId && previous.method === state.method))) {
      this.snapshot.managementMutation = state;
      if (!state.blocked && state.confirmation === 'confirmed' && state.method === 'bookshelf.group.assign' &&
        state.sourceId !== undefined && state.bookId !== undefined) {
        this.readbackBlocked = true;
        this.writeGeneration += 1;
        this.applyConfirmedBookGroup(state.sourceId, state.bookId, state.group ?? '');
        this.bumpGroupsRevision();
      }
      this.receipt(state.confirmation, 'reading', state.message || undefined);
    }
  }

  async saveGroup(draft: string, orderDraft: string, groupId: number, identity: string): Promise<BookshelfManagementSnapshot> {
    if (!this.mayWrite(identity)) return this.currentSnapshot();
    const order = Number(orderDraft), name = draft.trim(), group = this.group(groupId);
    if (name === '' || name.length > 256) this.receipt('undispatched', 'failed', '分组名不能为空且不得超过 256 字符');
    else if (!/^-?\d+$/.test(orderDraft) || !Number.isSafeInteger(order)) this.receipt('undispatched', 'failed', '分组顺序必须为整数');
    else if (groupId === 0 || group !== undefined) {
      const params: JsonObject = { groupName: name, order, enableRefresh: group?.enableRefresh ?? true, show: group?.show ?? true };
      if (group !== undefined) params['groupId'] = group.groupId;
      await this.dispatch(identity, group === undefined ? 'book-group.create' : 'book-group.update', params);
    }
    return this.currentSnapshot();
  }
  toggleGroupShown(groupId: number, identity?: string): void {
    const group = this.group(groupId);
    if (group !== undefined) void this.dispatch(identity, 'book-group.update', { groupId, show: !group.show });
  }
  deleteGroup(groupId: number, identity?: string): void {
    if (Number.isSafeInteger(groupId)) void this.dispatch(identity, 'book-group.delete', { groupId });
  }
  private group(groupId: number): BookGroup | undefined {
    return this.snapshot.data.groups.find((item: BookGroup): boolean => item.groupId === groupId);
  }
  assignBookGroup(book: ShelfBook, group: string, identity: string): Promise<BookshelfManagementSnapshot> {
    return this.assignBooksGroup([book], group, identity);
  }
  async assignBooksGroup(books: ShelfBook[], group: string, identity: string): Promise<BookshelfManagementSnapshot> {
    const name = group.trim();
    const changes = uniqueBooksByIdentity(books).map((book: ShelfBook): BookshelfChange =>
      ({ method: 'bookshelf.group.assign', params: { sourceId: book.sourceId, bookId: book.bookId, group: name }, book }));
    await this.dispatchChanges(identity, changes);
    return this.currentSnapshot();
  }
  private dispatch(identity: string | undefined, method: BookshelfManagementMethod, params: JsonObject): Promise<void> {
    return this.dispatchChanges(identity, [{ method, params }]);
  }
  private dispatchChanges(identity: string | undefined, changes: BookshelfChange[]): Promise<void> {
    if (!this.mayWrite(identity) || changes.length === 0) return Promise.resolve();
    return this.queue(async (session: number): Promise<void> => {
      const batch: BookshelfBatchGroupResult[] = [];
      let read = false;
      let failedCount = 0;
      let firstFailure: string | undefined;
      let hadUnknown = false;
      for (const change of changes) {
        if (!this.active(session) || this.writeOrGatewayBlocked()) break;
        const evidence = new ReaderWriteEvidence();
        let failure: string | undefined;
        try { await this.gateway.write(change.method, change.params, evidence, (): boolean => this.active(session)); }
        catch (error) { failure = (error as Error).message; }
        if (!this.active(session)) return;
        const state = this.gateway.mutationSnapshot();
        const confirmation = state.blocked ? state.confirmation : evidence.confirmation();
        const failed = failure !== undefined && confirmation !== 'confirmed';
        if (failed) {
          failedCount += 1;
          firstFailure = firstFailure ?? failure;
          if (confirmation === 'unknown') hadUnknown = true;
        }
        const readback: CommitReadbackPhase = !failed ? 'reading' : 'failed';
        if (!failed) {
          this.readbackBlocked = true;
          this.writeGeneration += 1;
          this.applyConfirmedChange(change);
        }
        this.snapshot.managementMutation = state;
        this.receipt(confirmation, readback, failure);
        read = read || readback === 'reading';
        const book = change.book;
        if (book !== undefined) batch.push({ sourceId: book.sourceId, bookId: book.bookId, title: book.title, confirmation, readback });
      }
      if (!this.active(session)) return;
      const reloaded = read && await this.reload(session, failedCount > 0);
      const readback: CommitReadbackPhase = reloaded ? 'succeeded' : 'failed';
      if (!this.active(session)) return;
      for (const result of batch) if (result.readback === 'reading') result.readback = readback;
      this.snapshot.batchGroupResults = batch;
      if (failedCount > 0) {
        const detail = firstFailure !== undefined && firstFailure.trim().length > 0 ? firstFailure : undefined;
        const failureSummary = changes.length === 1 && detail !== undefined
          ? detail
          : (detail !== undefined
              ? `部分操作未完成（失败 ${failedCount} 项）：${detail}`
              : `部分操作未完成（失败 ${failedCount} 项）`);
        if (reloaded) {
          this.receipt(hadUnknown ? 'unknown' : 'undispatched', 'succeeded', failureSummary);
        } else if (this.snapshot.receipt !== undefined) {
          this.receipt(hadUnknown ? 'unknown' : this.snapshot.receipt.receipt.confirmation, 'failed', failureSummary);
        } else {
          this.publish();
        }
      } else {
        this.publish();
      }
    }, true);
  }
  private applyConfirmedChange(change: BookshelfChange): void {
    const data = this.snapshot.data;
    const params = change.params;
    if (change.method === 'book-group.create') {
      const existing = data.groups;
      let groupId = typeof params['groupId'] === 'number' && Number.isSafeInteger(params['groupId'])
        ? params['groupId'] as number : -1;
      while (existing.some((item: BookGroup): boolean => item.groupId === groupId)) {
        groupId -= 1;
      }
      const created: BookGroup = {
        groupId,
        groupName: typeof params['groupName'] === 'string' ? params['groupName'] as string : '',
        order: typeof params['order'] === 'number' ? params['order'] as number : 0,
        enableRefresh: typeof params['enableRefresh'] === 'boolean' ? params['enableRefresh'] as boolean : true,
        show: typeof params['show'] === 'boolean' ? params['show'] as boolean : true,
      };
      const groups = existing.concat([created]).sort((left: BookGroup, right: BookGroup): number => left.order - right.order);
      this.snapshot.data = { ...data, groups };
      this.bumpGroupsRevision();
      return;
    }
    if (change.method === 'book-group.update') {
      const groupId = params['groupId'];
      const groups = data.groups.map((item: BookGroup): BookGroup => {
        if (item.groupId !== groupId) return item;
        return {
          groupId: item.groupId,
          groupName: typeof params['groupName'] === 'string' ? params['groupName'] as string : item.groupName,
          order: typeof params['order'] === 'number' ? params['order'] as number : item.order,
          enableRefresh: typeof params['enableRefresh'] === 'boolean' ? params['enableRefresh'] as boolean : item.enableRefresh,
          show: typeof params['show'] === 'boolean' ? params['show'] as boolean : item.show,
        };
      }).sort((left: BookGroup, right: BookGroup): number => left.order - right.order);
      this.snapshot.data = { ...data, groups };
      this.bumpGroupsRevision();
      return;
    }
    if (change.method === 'book-group.delete') {
      const groupId = params['groupId'];
      const groups = data.groups.filter((item: BookGroup): boolean => item.groupId !== groupId);
      this.snapshot.data = { ...data, groups };
      this.bumpGroupsRevision();
      return;
    }
    if (change.method === 'bookshelf.group.assign') {
      const sourceId = typeof params['sourceId'] === 'string' ? params['sourceId'] as string : '';
      const bookId = typeof params['bookId'] === 'string' ? params['bookId'] as string : '';
      const group = typeof params['group'] === 'string' ? (params['group'] as string).trim() : '';
      this.applyConfirmedBookGroup(sourceId, bookId, group, change.book);
      this.bumpGroupsRevision();
    }
  }
  private bumpGroupsRevision(): void {
    try {
      if (typeof AppStorage !== 'undefined') {
        const current = AppStorage.get<number>(BOOKSHELF_GROUPS_REVISION_STORAGE_KEY) ?? 0;
        AppStorage.setOrCreate<number>(BOOKSHELF_GROUPS_REVISION_STORAGE_KEY, current + 1);
      }
    } catch (error) {
      hilog.warn(DOMAIN, 'Reader', 'Bookshelf group revision bump failed: %{private}s', (error as Error).message);
    }
  }
  private applyConfirmedBookGroup(sourceId: string, bookId: string, group: string, fallbackBook?: ShelfBook): void {
    const data = this.snapshot.data;
    const normalizedGroup = group.trim();
    const assignedGroup = normalizedGroup.length > 0 ? normalizedGroup : undefined;
    let matched = false;
    const books = data.books.map((item: ShelfBook): ShelfBook => {
      if (item.sourceId !== sourceId || item.bookId !== bookId) return item;
      matched = true;
      return { ...item, group: assignedGroup };
    });
    if (!matched && fallbackBook !== undefined) {
      books.push({ ...fallbackBook, group: assignedGroup });
    }
    this.snapshot.data = { ...data, books };
  }
  private async reload(session: number, suppressSuccessReceipt: boolean = false): Promise<boolean> {
    if (!this.active(session)) return false;
    const writeGeneration = this.writeGeneration;
    try {
      const data = await this.gateway.load(this.includeRecords);
      if (!this.active(session) || writeGeneration !== this.writeGeneration) return false;
      this.hasLoadedSnapshot = true;
      this.readbackBlocked = false;
      this.snapshot.data = this.includeRecords ? data : {
        groups: data.groups,
        books: data.books,
        records: this.snapshot.data.records,
        totalReadTime: this.snapshot.data.totalReadTime,
        latestReadAt: this.snapshot.data.latestReadAt,
      };
      this.snapshot.readFacts = projectOperationFacts({ value: this.snapshot.data, phase: 'succeeded', generation: ++bookshelfManagementGeneration });
      if (this.snapshot.receipt !== undefined && !suppressSuccessReceipt) {
        this.receipt(this.snapshot.receipt.receipt.confirmation, 'succeeded');
      }
      this.publish();
      return true;
    } catch (error) {
      if (!this.active(session) || writeGeneration !== this.writeGeneration) return false;
      const message = (error as Error).message;
      const retainedValue = this.hasLoadedSnapshot || this.readbackBlocked ? this.snapshot.data : undefined;
      this.snapshot.readFacts = projectOperationFacts({
        phase: 'failed',
        value: retainedValue,
        canRetry: true,
        generation: ++bookshelfManagementGeneration,
        message,
      });
      if (this.snapshot.receipt !== undefined) this.receipt(this.snapshot.receipt.receipt.confirmation, 'failed', message);
      this.publish();
      return false;
    }
  }
  private receipt(confirmation: CommitConfirmationKind, readback: CommitReadbackPhase, error?: string): void {
    const receipt = projectPersistedReceipt({ confirmation, readback, refreshError: error,
      value: this.snapshot.readFacts?.value, generation: ++bookshelfManagementGeneration,
      canRetry: readback === 'failed' || confirmation === 'unknown' });
    this.snapshot.receipt = receipt;
    this.snapshot.statusMessage = receipt.facts.message ?? '';
    this.publish();
  }
}
