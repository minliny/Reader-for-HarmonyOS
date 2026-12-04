import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { BookshelfFlowGateway, type BookshelfFilter, BookshelfOperationOwner, type BookshelfOperationSnapshot,
  BookshelfReadableAdmissionOwner, type BookshelfReadableAdmissionSnapshot,
  BookshelfCatalogOwner } from './BookshelfFlowGateway';
import { BookshelfManagementOrchestrator } from './BookshelfManagementOrchestrator';
export {
  EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT,
  type BookshelfManagementSnapshot,
} from './BookshelfManagementOrchestrator';

class ShelfRuntime {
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
  private readonly emitOperation: (snapshot: BookshelfOperationSnapshot, owner: ReaderRuntimeOwner) => void;
  private readonly emitReadable: (snapshots: BookshelfReadableAdmissionSnapshot[], owner: ReaderRuntimeOwner) => void;

  constructor(emitOperation: (snapshot: BookshelfOperationSnapshot, owner: ReaderRuntimeOwner) => void = (): void => {},
    emitReadable: (snapshots: BookshelfReadableAdmissionSnapshot[], owner: ReaderRuntimeOwner) => void = (): void => {}) {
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

  management(owner: ReaderRuntimeOwner): BookshelfManagementOrchestrator | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return undefined;
    const runtime = this.runtime(owner);
    runtime.management ??= new BookshelfManagementOrchestrator((): void => {}, (): boolean => false, owner);
    return runtime.management;
  }

}
