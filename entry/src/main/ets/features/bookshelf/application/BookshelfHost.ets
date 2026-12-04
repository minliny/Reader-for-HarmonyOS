import { ReaderCoreGateway, type BookshelfAddReceipt, type ShelfBook, type ShelfBookUpsert } from '../../../app/ReaderCoreGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { BookshelfFlowGateway, type BookshelfFilter, BookshelfOperationOwner, type BookshelfOperationSnapshot,
  BookshelfReadableAdmissionOwner, type BookshelfReadableAdmissionSnapshot, BookshelfProjectionOwner,
  BookshelfCatalogOwner } from './BookshelfFlowGateway';
import { SourceGateway } from '../../../app/services/SourceService';
import {
  BookshelfManagementOrchestrator,
  type BookshelfManagementSnapshot,
} from './BookshelfManagementOrchestrator';
export {
  EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT,
  type BookshelfManagementSnapshot,
} from './BookshelfManagementOrchestrator';

class ShelfRuntime {
  projection?: BookshelfProjectionOwner = undefined;
  catalog?: BookshelfCatalogOwner = undefined;
  readability?: BookshelfReadableAdmissionOwner = undefined;
  operation?: BookshelfOperationOwner = undefined;
  management?: BookshelfManagementOrchestrator = undefined;
}

export class BookshelfHost {
  private static readonly runtimes = new WeakMap<ReaderRuntimeOwner, ShelfRuntime>();
  private readableSubscription?: () => void = undefined;
  private operationSubscription?: () => void = undefined;
  private subscribedReadable?: BookshelfReadableAdmissionOwner = undefined;
  private subscribedOperation?: BookshelfOperationOwner = undefined;
  private managementPresentationIdentity = '';
  private managementOrchestrator?: BookshelfManagementOrchestrator = undefined;
  private readonly owner: () => ReaderRuntimeOwner;
  private readonly emitManagementSnapshot: (snapshot: BookshelfManagementSnapshot) => void;
  private readonly emitOperation: (snapshot: BookshelfOperationSnapshot, owner: ReaderRuntimeOwner) => void;
  private readonly emitReadable: (snapshots: BookshelfReadableAdmissionSnapshot[], owner: ReaderRuntimeOwner) => void;

  constructor(emitManagementSnapshot: (snapshot: BookshelfManagementSnapshot) => void,
    _isManagementCurrent: () => boolean, owner?: () => ReaderRuntimeOwner,
    emitOperation: (snapshot: BookshelfOperationSnapshot, owner: ReaderRuntimeOwner) => void = (): void => {},
    emitReadable: (snapshots: BookshelfReadableAdmissionSnapshot[], owner: ReaderRuntimeOwner) => void = (): void => {}) {
    this.owner = owner ?? ((): ReaderRuntimeOwner => ReaderRuntimeOwner.current());
    this.emitManagementSnapshot = emitManagementSnapshot;
    this.emitOperation = emitOperation;
    this.emitReadable = emitReadable;
  }
  private runtime(owner: ReaderRuntimeOwner): ShelfRuntime {
    let session = BookshelfHost.runtimes.get(owner);
    if (session === undefined) {
      session = new ShelfRuntime();
      BookshelfHost.runtimes.set(owner, session);
    }
    return session;
  }
  projection(owner: ReaderRuntimeOwner): BookshelfProjectionOwner | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return undefined;
    const session = this.runtime(owner);
    session.projection ??= new BookshelfProjectionOwner(owner, (): boolean => ReaderRuntimeOwner.isCurrent(owner),
      (filter: BookshelfFilter): BookshelfFlowGateway => new BookshelfFlowGateway(owner, filter),
      (ids: string[], current: () => boolean) => new SourceGateway(owner).loadSourcesForIds(ids, current));
    return session.projection;
  }
  catalog(owner: ReaderRuntimeOwner): BookshelfCatalogOwner | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return undefined;
    const session = this.runtime(owner);
    session.catalog ??= new BookshelfCatalogOwner(owner, (): boolean => ReaderRuntimeOwner.isCurrent(owner),
      (filter: BookshelfFilter, background: boolean): BookshelfFlowGateway => new BookshelfFlowGateway(owner, filter, background));
    return session.catalog;
  }
  operations(owner: ReaderRuntimeOwner): BookshelfOperationOwner {
    if (!ReaderRuntimeOwner.isCurrent(owner)) {
      const operation = BookshelfHost.runtimes.get(owner)?.operation;
      if (operation !== undefined) return operation;
      throw new Error('BOOKSHELF_OPERATION_OWNER_RETIRED');
    }
    const session = this.runtime(owner);
    const operation = session.operation ?? new BookshelfOperationOwner(owner);
    session.operation = operation;
    if (this.subscribedOperation !== operation || this.operationSubscription === undefined) {
      this.detachOperationPresentation();
      this.subscribedOperation = operation;
      this.operationSubscription = operation.subscribe((snapshot: BookshelfOperationSnapshot): void => this.emitOperation(snapshot, owner));
    }
    return operation;
  }
  detachOperationPresentation(): void { this.operationSubscription?.(); this.operationSubscription = undefined; }
  readable(owner: ReaderRuntimeOwner): BookshelfReadableAdmissionOwner {
    if (!ReaderRuntimeOwner.isCurrent(owner)) {
      if (this.subscribedReadable?.owns(owner)) return this.subscribedReadable;
      throw new Error('BOOKSHELF_READABLE_OWNER_RETIRED');
    }
    const session = this.runtime(owner);
    const readable = session.readability ?? new BookshelfReadableAdmissionOwner(owner);
    session.readability = readable;
    if (this.subscribedReadable !== readable || this.readableSubscription === undefined) {
      this.detachReadablePresentation();
      this.subscribedReadable = readable;
      this.readableSubscription = readable.subscribe((snapshots: BookshelfReadableAdmissionSnapshot[]): void => this.emitReadable(snapshots, owner));
      this.emitReadable(readable.current(), owner);
    }
    return readable;
  }
  detachReadablePresentation(): void { this.readableSubscription?.(); this.readableSubscription = undefined; }

  openManagement(identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.open(identity); }
  updateGroupName(value: string, identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.updateGroupName(value, identity); }
  updateGroupOrder(value: string, identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.updateGroupOrder(value, identity); }
  selectGroup(groupId: number, identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.selectGroup(groupId, identity); }
  clearGroupEditor(identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.clearGroupEditor(identity); }
  saveGroup(identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.saveGroup(identity); }
  toggleGroupShown(groupId: number, identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.toggleGroupShown(groupId, identity); }
  deleteGroup(groupId: number, identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.deleteGroup(groupId, identity); }
  selectBook(sourceId: string, bookId: string, identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.selectBook(sourceId, bookId, identity); }
  updateAssignmentGroup(value: string, identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.updateAssignmentGroup(value, identity); }
  assignSelectedBook(identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.assignSelectedBook(identity); }
  reconcileManagement(generation: number, identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.reconcile(generation, identity); }
  continueOriginalManagement(generation: number, identity: string = this.managementPresentationIdentity): void { this.managementOrchestrator?.continueOriginal(generation, identity); }

  bindManagement(owner: ReaderRuntimeOwner, identity: string, current: () => boolean): boolean {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return false;
    try { if (!current()) return false; } catch (_) { return false; }
    const session = this.runtime(owner);
    const host = session.management ??
      new BookshelfManagementOrchestrator((_snapshot: BookshelfManagementSnapshot): void => {}, (): boolean => false, owner);
    session.management = host;
    if (this.managementOrchestrator === host && this.managementPresentationIdentity === identity)
      return host.isPresentationCurrent(identity);
    this.detachManagementPresentation(); this.managementOrchestrator = host; this.managementPresentationIdentity = identity;
    return host.attachPresentation(identity, this.emitManagementSnapshot, current);
  }
  isManagementPresentationCurrent(owner: ReaderRuntimeOwner, identity: string): boolean {
    return this.managementOrchestrator?.owns(owner) === true && identity === this.managementPresentationIdentity &&
      this.managementOrchestrator.isPresentationCurrent(identity);
  }
  detachManagementPresentation(): void {
    this.managementOrchestrator?.detachPresentation(this.managementPresentationIdentity);
    this.managementPresentationIdentity = '';
  }
  managementSnapshot(): BookshelfManagementSnapshot | undefined { return this.managementOrchestrator?.currentSnapshot(); }
  assignBookGroup(book: ShelfBook, group: string, identity: string): Promise<BookshelfManagementSnapshot | undefined> {
    return this.managementOrchestrator?.assignBookGroup(book, group, identity) ?? Promise.resolve(undefined);
  }
  assignBooksGroup(books: ShelfBook[], group: string, identity: string): Promise<BookshelfManagementSnapshot | undefined> {
    return this.managementOrchestrator?.assignBooksGroup(books, group, identity) ?? Promise.resolve(undefined);
  }


  loadShelfBook(sourceId: string, bookId: string): Promise<ShelfBook | undefined> {
    return new ReaderCoreGateway(this.owner()).loadShelfBook(sourceId, bookId);
  }

  upsertBook(book: ShelfBookUpsert): Promise<BookshelfAddReceipt> {
    return new ReaderCoreGateway(this.owner()).upsertBook(book);
  }

}
