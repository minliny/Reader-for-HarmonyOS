import { AsyncSerialLane } from '../../../common/AsyncSerialLane';

export type BookshelfViewMode = 'cover' | 'list';

export interface BookshelfViewModeStoragePort {
  readMode(): Promise<BookshelfViewMode | undefined>;
  writeMode(mode: BookshelfViewMode): Promise<void>;
  isRestorePending?(): Promise<boolean>;
}

export const DEFAULT_BOOKSHELF_VIEW_MODE: BookshelfViewMode = 'list';

/**
 * Serialized bookshelf view-mode preference authority decoupled from `WebDavConfiguration` (ADR-C = B).
 */
export class BookshelfViewModeStore {
  private readonly storage: BookshelfViewModeStoragePort;
  private readonly lane: AsyncSerialLane = new AsyncSerialLane();
  private cachedMode: BookshelfViewMode | undefined;
  private generation: number = 0;

  constructor(storage: BookshelfViewModeStoragePort) {
    this.storage = storage;
  }

  current(): BookshelfViewMode | undefined {
    return this.cachedMode;
  }

  resetContext(): void {
    this.generation += 1;
    this.cachedMode = undefined;
  }

  load(): Promise<BookshelfViewMode> {
    const gen = this.generation;
    return this.lane.enqueue(async (): Promise<BookshelfViewMode> => {
      if (gen !== this.generation) {
        throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      }
      const stored = await this.storage.readMode();
      if (gen !== this.generation) {
        throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      }
      const resolved = stored === 'cover' ? 'cover' : DEFAULT_BOOKSHELF_VIEW_MODE;
      this.cachedMode = resolved;
      return resolved;
    });
  }

  save(mode: BookshelfViewMode, allowDuringRestore: boolean = false): Promise<void> {
    const gen = this.generation;
    return this.lane.enqueue(async (): Promise<void> => {
      if (gen !== this.generation) {
        throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      }
      if (!allowDuringRestore && this.storage.isRestorePending !== undefined) {
        const restorePending = await this.storage.isRestorePending();
        if (restorePending) {
          throw new Error('BOOKSHELF_RESTORE_PENDING');
        }
      }
      if (gen !== this.generation) {
        throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      }
      await this.storage.writeMode(mode);
      if (gen === this.generation) {
        this.cachedMode = mode;
      }
    });
  }
}
