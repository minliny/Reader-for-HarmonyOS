import type {
  LocalReadingBookmark,
  LocalReadingChapterStartBookmarkInput,
  LocalReadingPositionBookmarkInput,
} from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingCorePort, ReadingHostDeps } from './ReadingHostDeps';
import { ReadingBookmarkGateway } from './ReadingBookmarkGateway';

export interface BookmarkGatewayPort {
  listBookmarks(bookName: string, bookAuthor: string): Promise<ReadonlyArray<LocalReadingBookmark>>;
  createBookmark(input: LocalReadingPositionBookmarkInput | LocalReadingChapterStartBookmarkInput): Promise<LocalReadingBookmark>;
  deleteBookmarks(times: ReadonlyArray<number>): Promise<void>;
}

export interface BookmarkCoordinatorState {
  readonly loading: boolean;
  readonly bookmarks: ReadonlyArray<LocalReadingBookmark>;
  readonly errorMessage?: string;
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : '书签操作失败';
}

/**
 * Decoupled bookmark state & command coordinator replacing bookmark handling inside
 * `ReadingDirectoryHost` / `ReadingSessionContext` cross-controller meshes.
 */
export class BookmarkCoordinator {
  private readonly gateway: BookmarkGatewayPort;
  private readonly listeners: Set<(state: Readonly<BookmarkCoordinatorState>) => void> = new Set();
  private generation: number = 0;
  private disposed: boolean = false;
  private currentBookName: string = '';
  private currentBookAuthor: string = '';
  private state: BookmarkCoordinatorState = {
    loading: false,
    bookmarks: [],
  };

  constructor(gateway: BookmarkGatewayPort) {
    this.gateway = gateway;
  }

  getState(): Readonly<BookmarkCoordinatorState> {
    return this.state;
  }

  subscribe(listener: (state: Readonly<BookmarkCoordinatorState>) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  async load(bookName: string, bookAuthor: string): Promise<void> {
    if (this.disposed) return;
    this.currentBookName = bookName;
    this.currentBookAuthor = bookAuthor;
    this.generation += 1;
    const gen = this.generation;
    this.publish({
      loading: true,
      bookmarks: this.state.bookmarks,
      errorMessage: undefined,
    });
    try {
      const items = await this.gateway.listBookmarks(bookName, bookAuthor);
      if (this.disposed || gen !== this.generation) return;
      this.publish({
        loading: false,
        bookmarks: items,
        errorMessage: undefined,
      });
    } catch (error) {
      if (this.disposed || gen !== this.generation) return;
      this.publish({
        loading: false,
        bookmarks: this.state.bookmarks,
        errorMessage: errorMessageOf(error),
      });
    }
  }

  async togglePageBookmark(input: LocalReadingPositionBookmarkInput): Promise<'created' | 'deleted' | undefined> {
    if (this.disposed) return undefined;
    const existing = this.state.bookmarks.find(
      (b): boolean => b.chapterIndex === input.chapterIndex && b.chapterOffset === input.chapterOffset,
    );
    if (existing !== undefined) {
      await this.deleteBookmarks([existing.time]);
      return 'deleted';
    }
    const gen = this.generation;
    const created = await this.gateway.createBookmark(input);
    if (this.disposed || gen !== this.generation) return undefined;
    this.publish({
      loading: false,
      bookmarks: [...this.state.bookmarks, created],
      errorMessage: undefined,
    });
    return 'created';
  }

  async createChapterStartBookmark(
    input: LocalReadingChapterStartBookmarkInput,
  ): Promise<LocalReadingBookmark | undefined> {
    if (this.disposed) return undefined;
    const gen = this.generation;
    const created = await this.gateway.createBookmark(input);
    if (this.disposed || gen !== this.generation) return undefined;
    this.publish({
      loading: false,
      bookmarks: [...this.state.bookmarks, created],
      errorMessage: undefined,
    });
    return created;
  }

  async deleteBookmarks(times: ReadonlyArray<number>): Promise<void> {
    if (this.disposed || times.length === 0) return;
    const gen = this.generation;
    await this.gateway.deleteBookmarks(times);
    if (this.disposed || gen !== this.generation) return;
    const removed = new Set<number>(times);
    this.publish({
      loading: false,
      bookmarks: this.state.bookmarks.filter((b): boolean => !removed.has(b.time)),
      errorMessage: undefined,
    });
  }

  async refresh(): Promise<void> {
    if (this.currentBookName.length === 0) return;
    await this.load(this.currentBookName, this.currentBookAuthor);
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.listeners.clear();
  }

  private publish(next: BookmarkCoordinatorState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

export function createBookmarkGatewayPortFromCore(
  core: ReadingCorePort,
  isCurrent?: () => boolean,
): BookmarkGatewayPort {
  return new ReadingBookmarkGateway(core).toBookmarkGatewayPort(isCurrent);
}

export function createBookmarkCoordinatorFromHostDeps(
  hostDeps: ReadingHostDeps,
  isCurrent?: () => boolean,
): BookmarkCoordinator {
  return new BookmarkCoordinator(createBookmarkGatewayPortFromCore(hostDeps.core, isCurrent));
}
