import { ReaderCoreGateway, type BookshelfAddReceipt, type ShelfBook, type ShelfBookUpsert } from '../../../app/ReaderCoreGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { BookshelfFlowGateway } from './BookshelfFlowGateway';
import type { BookshelfFilter } from './BookshelfFlowGateway';
import { BookshelfOperationOwner, type BookshelfOperationSnapshot } from './BookshelfOperationOwner';
import { BookshelfReadableAdmissionOwner, type BookshelfReadableAdmissionSnapshot } from './BookshelfReadableAdmissionOwner';
import { BookshelfProjectionOwner } from './BookshelfProjectionOwner';
import { BookshelfCatalogOwner } from './BookshelfCatalogOwner';
import { SourceGateway } from '../../../app/services/SourceService';
import {
  BookshelfManagementOrchestrator,
  type BookshelfManagementSnapshot,
} from './BookshelfManagementOrchestrator';

export {
  EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT,
  type BookshelfManagementSnapshot,
} from './BookshelfManagementOrchestrator';

/**
 * Entry-owned bookshelf domain boundary. Index keeps navigation, temporary
 * presentation leases and ArkUI snapshots. This host owns management IO and
 * page read/recovery and catalog scans through existing Core/acquisition boundaries.
 * Page reads use BookshelfFlowGateway; every operation always carries
 * the Runtime and current predicate captured by its originating presentation.
 */
export class BookshelfHost {
  private static readonly projectionOwners: WeakMap<ReaderRuntimeOwner, BookshelfProjectionOwner> = new WeakMap();
  private static readonly catalogOwners: WeakMap<ReaderRuntimeOwner, BookshelfCatalogOwner> = new WeakMap();
  // One feature-local Runtime lane survives Index reconstruction caused by
  // the system picker. It is never an application-wide task/error registry.
  private static readonly readableOwners: WeakMap<ReaderRuntimeOwner, BookshelfReadableAdmissionOwner> = new WeakMap();
  private readableSubscription: (() => void) | undefined;
  private subscribedReadable: BookshelfReadableAdmissionOwner | undefined;
  private static readonly operationOwners: WeakMap<ReaderRuntimeOwner, BookshelfOperationOwner> = new WeakMap();
  private operationSubscription: (() => void) | undefined;
  private subscribedOperation: BookshelfOperationOwner | undefined;
  private static readonly managementOwners: WeakMap<ReaderRuntimeOwner, BookshelfManagementOrchestrator> = new WeakMap();
  private managementPresentationIdentity: string = '';
  private managementOrchestrator: BookshelfManagementOrchestrator | undefined = undefined;
  private readonly emitManagementSnapshot: (snapshot: BookshelfManagementSnapshot) => void;
  private readonly isManagementCurrent: () => boolean;
  private readonly owner: () => ReaderRuntimeOwner;
  private readonly emitReadable: (snapshot: BookshelfReadableAdmissionSnapshot[], owner: ReaderRuntimeOwner) => void;
  private readonly emitOperation: (snapshot: BookshelfOperationSnapshot, owner: ReaderRuntimeOwner) => void;

  projection(owner: ReaderRuntimeOwner): BookshelfProjectionOwner | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return undefined;
    let projection = BookshelfHost.projectionOwners.get(owner);
    if (projection === undefined) {
      projection = new BookshelfProjectionOwner(owner, (): boolean => ReaderRuntimeOwner.isCurrent(owner),
        (filter: BookshelfFilter): BookshelfFlowGateway => new BookshelfFlowGateway(owner, filter),
        (ids: string[], current: () => boolean) => new SourceGateway(owner).loadSourcesForIds(ids, current));
      BookshelfHost.projectionOwners.set(owner, projection);
    }
    return projection;
  }

  catalog(owner: ReaderRuntimeOwner): BookshelfCatalogOwner | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return undefined;
    let catalog = BookshelfHost.catalogOwners.get(owner);
    if (catalog === undefined) {
      catalog = new BookshelfCatalogOwner(owner, (): boolean => ReaderRuntimeOwner.isCurrent(owner),
        (filter: BookshelfFilter, background: boolean): BookshelfFlowGateway => new BookshelfFlowGateway(owner, filter, background));
      BookshelfHost.catalogOwners.set(owner, catalog);
    }
    return catalog;
  }

  constructor(
    emitManagementSnapshot: (snapshot: BookshelfManagementSnapshot) => void,
    isManagementCurrent: () => boolean,
    owner?: () => ReaderRuntimeOwner,
    emitOperation: (snapshot: BookshelfOperationSnapshot, owner: ReaderRuntimeOwner) => void = (): void => {},
    emitReadable: (snapshot: BookshelfReadableAdmissionSnapshot[], owner: ReaderRuntimeOwner) => void = (): void => {},
  ) {
    this.emitReadable = emitReadable;
    this.emitOperation = emitOperation;
    this.emitManagementSnapshot = emitManagementSnapshot;
    this.isManagementCurrent = isManagementCurrent;
    this.owner = owner ?? ((): ReaderRuntimeOwner => ReaderRuntimeOwner.current());
  }

  operations(owner: ReaderRuntimeOwner): BookshelfOperationOwner {
    if (!ReaderRuntimeOwner.isCurrent(owner)) {
      // A late close/read of an old Host may inspect its accepted task, but
      // must not replace the current Runtime's shared feature lane.
      if (this.subscribedOperation?.owns(owner)) return this.subscribedOperation;
      const retained = BookshelfHost.operationOwners.get(owner);
      if (retained?.owns(owner)) return retained;
      throw new Error('BOOKSHELF_OPERATION_OWNER_RETIRED');
    }
    let operation = BookshelfHost.operationOwners.get(owner);
    if (operation === undefined) {
      operation = new BookshelfOperationOwner(owner);
      BookshelfHost.operationOwners.set(owner, operation);
    }
    if (this.subscribedOperation !== operation || this.operationSubscription === undefined) {
      this.operationSubscription?.(); this.subscribedOperation = operation;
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
    let readable = BookshelfHost.readableOwners.get(owner);
    if (readable === undefined) {
      readable = new BookshelfReadableAdmissionOwner(owner);
      BookshelfHost.readableOwners.set(owner, readable);
    }
    if (this.subscribedReadable !== readable || this.readableSubscription === undefined) {
      this.readableSubscription?.(); this.subscribedReadable = readable;
      this.readableSubscription = readable.subscribe((snapshots: BookshelfReadableAdmissionSnapshot[]): void => this.emitReadable(snapshots, owner));
      this.emitReadable(readable.current(), owner);
    }
    return readable;
  }
  detachReadablePresentation(): void { this.readableSubscription?.(); this.readableSubscription = undefined; }

  openManagement(identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.open(identity); }
  updateGroupName(value: string, identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.updateGroupName(value, identity); }
  updateGroupOrder(value: string, identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.updateGroupOrder(value, identity); }
  selectGroup(groupId: number, identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.selectGroup(groupId, identity); }
  clearGroupEditor(identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.clearGroupEditor(identity); }
  saveGroup(identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.saveGroup(identity); }
  toggleGroupShown(groupId: number, identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.toggleGroupShown(groupId, identity); }
  deleteGroup(groupId: number, identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.deleteGroup(groupId, identity); }
  selectBook(sourceId: string, bookId: string, identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.selectBook(sourceId, bookId, identity); }
  updateAssignmentGroup(value: string, identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.updateAssignmentGroup(value, identity); }
  assignSelectedBook(identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.assignSelectedBook(identity); }
  reconcileManagement(generation: number, identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.reconcile(generation, identity); }
  continueOriginalManagement(generation: number, identity: string = this.managementPresentationIdentity): void { this.getManagementOrchestrator()?.continueOriginal(generation, identity); }

  bindManagement(owner: ReaderRuntimeOwner, identity: string, current: () => boolean): boolean {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return false;
    try { if (!current()) return false; } catch (_) { return false; }
    let host = BookshelfHost.managementOwners.get(owner);
    if (host === undefined) {
      host = new BookshelfManagementOrchestrator((_snapshot: BookshelfManagementSnapshot): void => {}, (): boolean => false, owner);
      BookshelfHost.managementOwners.set(owner, host);
    }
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
    return this.getManagementOrchestrator()?.assignBookGroup(book, group, identity) ?? Promise.resolve(undefined);
  }
  assignBooksGroup(books: ShelfBook[], group: string, identity: string): Promise<BookshelfManagementSnapshot | undefined> {
    return this.getManagementOrchestrator()?.assignBooksGroup(books, group, identity) ?? Promise.resolve(undefined);
  }


  loadShelfBook(sourceId: string, bookId: string): Promise<ShelfBook | undefined> {
    return new ReaderCoreGateway(this.owner()).loadShelfBook(sourceId, bookId);
  }

  upsertBook(book: ShelfBookUpsert): Promise<BookshelfAddReceipt> {
    return new ReaderCoreGateway(this.owner()).upsertBook(book);
  }

  private getManagementOrchestrator(): BookshelfManagementOrchestrator | undefined {
    return this.managementOrchestrator;
  }
}
