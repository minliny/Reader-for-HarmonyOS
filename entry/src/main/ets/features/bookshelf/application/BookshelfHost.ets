import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { BookshelfCatalogOwner, BookshelfFlowGateway, type BookshelfFilter, BookshelfOperationOwner } from './BookshelfFlowGateway';
import { BookshelfManagementOrchestrator } from './BookshelfManagementOrchestrator';

class ShelfRuntime {
  catalog?: BookshelfCatalogOwner = undefined;
  operation?: BookshelfOperationOwner = undefined;
  management?: BookshelfManagementOrchestrator = undefined;
}

export class BookshelfHost {
  private static readonly runtimes = new WeakMap<ReaderRuntimeOwner, ShelfRuntime>();
  private runtime(owner: ReaderRuntimeOwner): ShelfRuntime {
    let session = BookshelfHost.runtimes.get(owner);
    if (session === undefined) {
      session = new ShelfRuntime();
      const retained = session;
      BookshelfHost.runtimes.set(owner, retained);
      registerLibraryActivationCacheReset((): void => {
        retained.operation = undefined;
        retained.management = undefined;
      }, owner);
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
  operations(owner: ReaderRuntimeOwner): BookshelfOperationOwner | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner) || !owner.currentLibraryActivationChecker()()) return undefined;
    const runtime = this.runtime(owner);
    runtime.operation ??= new BookshelfOperationOwner(owner);
    return runtime.operation;
  }

  management(owner: ReaderRuntimeOwner): BookshelfManagementOrchestrator | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner) || !owner.currentLibraryActivationChecker()()) return undefined;
    const runtime = this.runtime(owner);
    runtime.management ??= new BookshelfManagementOrchestrator((): void => {}, (): boolean => false, owner);
    return runtime.management;
  }
}
