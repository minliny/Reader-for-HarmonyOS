import { hilog } from '@kit.PerformanceAnalysisKit';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { projectOperationFacts, type CommitConfirmationKind, type CommitReadbackPhase, type OperationFacts } from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import {
  BookshelfManagementGateway,
  type BookGroup, type BookshelfManagementMutationState,
  type BookshelfManagementData,
  type BookshelfManagementPort,
} from './BookshelfManagementIntentStore';
const DOMAIN = 0x5244;
let bookshelfManagementGeneration: number = 0;

export interface BookshelfManagementSnapshot {
  data: BookshelfManagementData;
  selectedGroupId: number;
  groupNameDraft: string;
  groupOrderDraft: string;
  selectedSourceId: string;
  selectedBookId: string;
  assignmentGroupDraft: string;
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

interface BookshelfBatchGroupWrite {
  confirmed: boolean;
  confirmation: CommitConfirmationKind;
  readback: CommitReadbackPhase;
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
  data: { groups: [], books: [], records: [], totalReadTime: 0, latestReadAt: 0 }, selectedGroupId: 0, groupNameDraft: '',
  groupOrderDraft: '0', selectedSourceId: '', selectedBookId: '', assignmentGroupDraft: '', busy: false, statusMessage: '', batchGroupResults: [],
};

export class BookshelfManagementOrchestrator {
  private readonly lane = new AsyncSerialLane();
  private snapshot = JSON.parse(JSON.stringify(EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT)) as BookshelfManagementSnapshot;
  private identity?: string = undefined;
  private session = 0;
  private pending = 0;

  private emit: (snapshot: BookshelfManagementSnapshot) => void;
  private current: () => boolean;
  private readonly owner: ReaderRuntimeOwner;
  private readonly gateway: BookshelfManagementPort;
  private readonly live: () => boolean;
  constructor(emit: (snapshot: BookshelfManagementSnapshot) => void, current: () => boolean,
    owner: ReaderRuntimeOwner = ReaderRuntimeOwner.current(),
    gateway: BookshelfManagementPort = new BookshelfManagementGateway(owner),
    live: () => boolean = (): boolean => ReaderRuntimeOwner.isCurrent(owner)) {
    this.emit = emit;
    this.current = current;
    this.owner = owner;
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
    const snapshot = JSON.parse(JSON.stringify(this.snapshot)) as BookshelfManagementSnapshot;
    snapshot.busy = this.pending > 0;
    snapshot.mutationBlocked = this.blocked();
    return snapshot;
  }
  owns(owner: ReaderRuntimeOwner): boolean { return this.owner === owner; }
  private admitted(identity: string | undefined): boolean { return identity === this.identity && this.active(this.session); }
  private active(session: number): boolean {
    try { return this.live() && this.current() && this.session === session; } catch (_) { return false; }
  }
  private blocked(): boolean {
    return this.snapshot.receipt?.receipt.confirmation === 'unknown' || this.gateway.mutationSnapshot().blocked;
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

  open(identity?: string): void { if (this.admitted(identity)) this.read(); }
  reconcile(generation: number, identity?: string): void {
    const read = this.snapshot.readFacts, write = this.snapshot.receipt;
    if (this.admitted(identity) && this.pending === 0 && ((read?.generation === generation && read.canRetry) ||
      (write?.facts.generation === generation && (write.facts.canRetry || this.blocked())))) this.read();
  }
  continueOriginal(generation: number, identity?: string): void {
    const original = this.gateway.mutationSnapshot();
    if (this.admitted(identity) && this.pending === 0 && this.snapshot.receipt?.facts.generation === generation &&
      original.canContinueOriginal && original.method !== 'bookshelf.remove' && original.method !== 'bookshelf.removeBatch') this.read(true);
  }
  private read(continuing: boolean = false): void {
    void this.queue(async (session: number): Promise<void> => {
      await this.recover(session, continuing);
      await this.reload(session);
    });
  }
  private async recover(session: number, continueOriginal: boolean = false): Promise<void> {
    let state: BookshelfManagementMutationState;
    try { state = await this.gateway.recoverWrites((): boolean => this.active(session), continueOriginal); }
    catch (_) { state = this.gateway.mutationSnapshot(); }
    if (!this.active(session)) return;
    const removal = state.method === 'bookshelf.remove' || state.method === 'bookshelf.removeBatch';
    if (removal) state.canContinueOriginal = false;
    this.snapshot.managementMutation = state;
    if (!removal && (state.operationId !== undefined || state.blocked))
      this.receipt(state.confirmation, 'reading', state.message || undefined);
  }

  updateGroupName(value: string, identity?: string): void {
    if (this.admitted(identity) && value.length <= 256) { this.snapshot.groupNameDraft = value; this.publish(); }
  }
  updateGroupOrder(value: string, identity?: string): void {
    if (this.admitted(identity) && /^-?\d{0,9}$/.test(value)) { this.snapshot.groupOrderDraft = value; this.publish(); }
  }
  selectGroup(groupId: number, identity?: string): void {
    if (!this.admitted(identity)) return;
    const group = this.group(groupId);
    if (group === undefined) return;
    this.snapshot.selectedGroupId = groupId;
    this.snapshot.groupNameDraft = group.groupName;
    this.snapshot.groupOrderDraft = group.order.toString();
    this.snapshot.assignmentGroupDraft = group.groupName;
    this.publish();
  }
  clearGroupEditor(identity?: string): void {
    if (!this.admitted(identity)) return;
    this.snapshot.selectedGroupId = 0;
    this.snapshot.groupNameDraft = '';
    this.snapshot.groupOrderDraft = '0';
    this.publish();
  }
  saveGroup(identity?: string): void {
    if (!this.mayWrite(identity)) return;
    const name = this.snapshot.groupNameDraft, draft = this.snapshot.groupOrderDraft, order = Number(draft);
    if (!/^-?\d+$/.test(draft) || !Number.isSafeInteger(order)) {
      this.receipt('undispatched', 'failed', '分组顺序必须为整数');
      return;
    }
    const group = this.group(this.snapshot.selectedGroupId);
    void this.dispatch(identity, (): Promise<BookGroup> => group === undefined ?
      this.gateway.createGroup(name, order) : this.gateway.updateGroup(group, name, order),
      (): void => this.clearGroupEditor(identity));
  }
  toggleGroupShown(groupId: number, identity?: string): void {
    const group = this.group(groupId);
    if (group !== undefined) void this.dispatch(identity, (): Promise<BookGroup> => this.gateway.setGroupShown(group, !group.show));
  }
  deleteGroup(groupId: number, identity?: string): void {
    void this.dispatch(identity, (): Promise<boolean> => this.gateway.deleteGroup(groupId));
  }
  private group(groupId: number): BookGroup | undefined {
    return this.snapshot.data.groups.find((item: BookGroup): boolean => item.groupId === groupId);
  }
  private book(sourceId: string, bookId: string): ShelfBook | undefined {
    return this.snapshot.data.books.find((item: ShelfBook): boolean => item.sourceId === sourceId && item.bookId === bookId);
  }
  selectBook(sourceId: string, bookId: string, identity?: string): void {
    if (!this.admitted(identity)) return;
    const book = this.book(sourceId, bookId);
    if (book === undefined) return;
    this.snapshot.selectedSourceId = sourceId;
    this.snapshot.selectedBookId = bookId;
    this.snapshot.assignmentGroupDraft = book.group ?? '';
    this.publish();
  }
  updateAssignmentGroup(value: string, identity?: string): void {
    if (this.admitted(identity) && value.length <= 256) { this.snapshot.assignmentGroupDraft = value; this.publish(); }
  }
  assignSelectedBook(identity?: string): void {
    const book = this.book(this.snapshot.selectedSourceId, this.snapshot.selectedBookId), group = this.snapshot.assignmentGroupDraft;
    if (book !== undefined) void this.dispatch(identity, (): Promise<ShelfBook> => this.gateway.assignGroup(book, group));
  }
  async assignBookGroup(book: ShelfBook, group: string, identity: string): Promise<BookshelfManagementSnapshot> {
    await this.dispatch(identity, (): Promise<ShelfBook> => this.gateway.assignGroup(book, group));
    return this.currentSnapshot();
  }
  private dispatch<T>(identity: string | undefined, run: () => Promise<T>, committed?: () => void): Promise<void> {
    if (!this.mayWrite(identity)) return Promise.resolve();
    return this.queue(async (session: number): Promise<void> => {
      if ((await this.write(session, run)).confirmed && this.active(session)) committed?.();
    }, true);
  }
  async assignBooksGroup(books: ShelfBook[], group: string, identity: string): Promise<BookshelfManagementSnapshot> {
    if (!this.mayWrite(identity) || books.length === 0) return this.currentSnapshot();
    await this.queue(async (session: number): Promise<void> => {
      const result: BookshelfBatchGroupResult[] = [];
      for (const book of uniqueBooksByIdentity(books)) {
        if (!this.active(session) || this.blocked()) break;
        const write = await this.write(session, () => this.gateway.assignGroup(book, group));
        result.push({ sourceId: book.sourceId, bookId: book.bookId, title: book.title,
          confirmation: write.confirmation, readback: write.readback });
      }
      if (this.active(session)) {
        this.snapshot.batchGroupResults = result;
        this.publish();
      }
    }, true);
    return this.currentSnapshot();
  }
  private async write<T>(session: number, work: () => Promise<T>): Promise<BookshelfBatchGroupWrite> {
    const evidence = new ReaderWriteEvidence();
    this.gateway.observeWrites(evidence, (): boolean => this.active(session));
    let failure: string | undefined;
    try { await work(); }
    catch (error) { failure = (error as Error).message; }
    finally { this.gateway.observeWrites(undefined); }
    const state = this.gateway.mutationSnapshot();
    const confirmation = state.blocked ? state.confirmation : evidence.confirmation();
    if (!this.active(session)) return { confirmed: false, confirmation, readback: 'failed' };
    this.snapshot.managementMutation = state;
    this.receipt(confirmation, failure === undefined ? 'reading' : 'failed', failure);
    if (failure !== undefined) return { confirmed: false, confirmation, readback: 'failed' };
    const refreshed = await this.reload(session);
    return { confirmed: confirmation === 'confirmed' && refreshed, confirmation, readback: refreshed ? 'succeeded' : 'failed' };
  }
  private async reload(session: number): Promise<boolean> {
    if (!this.active(session)) return false;
    try {
      const data = await this.gateway.load();
      if (!this.active(session)) return false;
      this.snapshot.data = data;
      this.snapshot.readFacts = projectOperationFacts({ value: data, phase: 'succeeded', generation: ++bookshelfManagementGeneration });
      if (this.snapshot.receipt !== undefined) this.receipt(this.snapshot.receipt.receipt.confirmation, 'succeeded');
      this.publish();
      return true;
    } catch (error) {
      if (!this.active(session)) return false;
      const message = (error as Error).message;
      this.snapshot.readFacts = projectOperationFacts({ phase: 'failed', canRetry: true, generation: ++bookshelfManagementGeneration, message });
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
