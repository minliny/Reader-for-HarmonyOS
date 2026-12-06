import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import {
  DEFAULT_BOOKSHELF_VIEW,
  type BookshelfViewMode,
  type BookshelfViewModePort,
  type BookshelfViewModeSaveOptions,
  type BookshelfViewModeWriteEvidence,
} from '../../../common/BookshelfViewMode';

export type { BookshelfViewMode } from '../../../common/BookshelfViewMode';

export interface BookshelfViewModeStoragePort {
  readMode(allowMigration?: boolean): Promise<BookshelfViewMode | undefined>;
  writeMode(
    mode: BookshelfViewMode,
    observation?: BookshelfViewModeWriteEvidence,
    isCurrent?: () => boolean,
  ): Promise<void>;
  isRestorePending?(restoreOperationId?: string): Promise<boolean>;
}

export const DEFAULT_BOOKSHELF_VIEW_MODE: BookshelfViewMode = DEFAULT_BOOKSHELF_VIEW;

/**
 * Serialized bookshelf view-mode preference authority decoupled from `WebDavConfiguration` (ADR-C = B).
 */
export class BookshelfViewModeStore implements BookshelfViewModePort {
  private readonly storage: BookshelfViewModeStoragePort;
  private readonly lane: AsyncSerialLane = new AsyncSerialLane();
  private cachedMode: BookshelfViewMode | undefined;
  private generation: number = 0;
  private pendingWrites: number = 0;

  constructor(storage: BookshelfViewModeStoragePort) {
    this.storage = storage;
  }

  /** Reuse the current context's acknowledged choice after startup/recovery.
   * Pending writes must take the serialized read path on a route remount. */
  current(): BookshelfViewMode | undefined {
    return this.pendingWrites === 0 ? this.cachedMode : undefined;
  }

  contextGeneration(): number {
    return this.generation;
  }

  resetContext(): void {
    this.generation += 1;
    this.cachedMode = undefined;
  }

  load(allowMigration: boolean = true): Promise<BookshelfViewMode> {
    const gen = this.generation;
    return this.lane.enqueue(async (): Promise<BookshelfViewMode> => {
      try {
        if (gen !== this.generation) {
          throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
        }
        const stored = await this.storage.readMode(allowMigration);
        if (gen !== this.generation) {
          throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
        }
        const resolved = stored === 'cover' ? 'cover' : DEFAULT_BOOKSHELF_VIEW_MODE;
        this.cachedMode = resolved;
        return resolved;
      } catch (error) {
        if (gen === this.generation) {
          this.cachedMode = undefined;
        }
        throw error;
      }
    });
  }

  save(
    mode: BookshelfViewMode,
    allowDuringRestoreOrOptions: boolean | BookshelfViewModeSaveOptions = false,
  ): Promise<void> {
    const options: BookshelfViewModeSaveOptions = typeof allowDuringRestoreOrOptions === 'boolean'
      ? { allowDuringRestore: allowDuringRestoreOrOptions }
      : allowDuringRestoreOrOptions;
    const allowDuringRestore = options.allowDuringRestore === true;
    const restoreOperationId = options.restoreOperationId;
    const observation = options.observation;
    const isCurrent = options.isCurrent;
    const gen = this.generation;
    const current = (): boolean => gen === this.generation && (isCurrent === undefined || isCurrent());
    this.pendingWrites += 1;
    return this.lane.enqueue(async (): Promise<void> => {
      if (!current()) {
        throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      }
      if (!allowDuringRestore && this.storage.isRestorePending !== undefined) {
        const restorePending = await this.storage.isRestorePending(restoreOperationId);
        if (restorePending) {
          throw new Error('BOOKSHELF_RESTORE_PENDING');
        }
      }
      if (!current()) {
        throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      }
      try {
        await this.storage.writeMode(mode, observation, current);
        if (gen === this.generation) {
          this.cachedMode = mode;
        }
      } catch (error) {
        if (gen === this.generation) {
          this.cachedMode = undefined;
        }
        throw error;
      }
    }).finally((): void => {
      this.pendingWrites -= 1;
    });
  }
}
