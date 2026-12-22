import type { ShelfBook } from '../ReaderCoreGatewayTypes';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import type { DetailReturnRoute, ReaderNavigation, ReaderReturnContext } from '../navigation/ReaderNavigation';
import type { MangaSourceSwitchPresentation, MangaSourceSwitchScene } from '../../features/manga/presentation/MangaSourceSwitchPresentation';
import type { ReaderReadingEntryActions } from './ReaderReadingEntryActions';
import type { ReadingBookDetail } from '../../common/reading/ReadingBookDetail';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../common/reading/ReadingFlowTypes';
import type { CommittedReadingSourceOpening, ReadingEntryPorts, ReadingEntryPresentation } from '../../features/reading/presentation/ReadingEntryPresentation';
import type { LibrarySearchPresentation } from '../../features/search/presentation/LibrarySearchPresentation';
import type { SearchBook } from '../../features/search/application/SearchGateway';
import type { SourceSwitchHost } from '../../features/source/application/SourceSwitchHost';
import type { SourceSwitchPresentation, SourceSwitchScene, SourceSwitchWorkflowPorts } from '../../features/source/presentation/SourceSwitchPresentation';
import { readableBookshelfSourceName, type BookshelfNamedSource } from '../../common/BookshelfSourceNameProjection';

export interface ReaderSourceSwitchScope {
  owner?: ReaderRuntimeOwner;
  retired: boolean;
  mount: number;
}

export function resolveSourceSwitchReturnDestination(returnToReading: boolean): 'reading' | 'detail' {
  return returnToReading ? 'reading' : 'detail';
}

export interface ReaderSourceSwitchJourneyPorts {
  scope: () => ReaderSourceSwitchScope;
  runtime: () => ReaderRuntimeOwner | undefined;
  entry: () => ReadingEntryPresentation;
  entryActions: () => ReaderReadingEntryActions;
  entryPorts: (owner: ReaderRuntimeOwner) => ReadingEntryPorts;
  source: () => SourceSwitchPresentation;
  manga: () => MangaSourceSwitchPresentation;
  search: () => LibrarySearchPresentation;
  shelfBooks: () => ShelfBook[];
  removalPending: () => boolean;
  captureReturn: () => ReaderReturnContext | undefined;
  restoreReturn: (context: ReaderReturnContext | undefined) => boolean;
  advance: () => void;
  showReading: () => void;
  leaveReader: () => void;
  bindReader: () => void;
  sourceName: (sourceId: string, persistedName?: string) => string;
  invalidateDownloads: () => void;
  refreshShelf: () => void;
  navigationSettled: () => void;
  detailFeedback: (sourceName: string, current: () => boolean) => void;
}

/** Connects text and manga switch outcomes to the same reading and return path. */
export class ReaderSourceSwitchJourney {
  private readonly navigation: ReaderNavigation;
  private readonly ports: ReaderSourceSwitchJourneyPorts;
  constructor(navigation: ReaderNavigation, ports: ReaderSourceSwitchJourneyPorts) {
    this.navigation = navigation;
    this.ports = ports;
  }

  scene(): SourceSwitchScene {
    const scope = this.ports.scope();
    const entry = this.ports.entry();
    return { owner: scope.owner, retired: scope.retired, mount: scope.mount,
      navigation: this.navigation.snapshot().generation, book: entry.book, reading: entry.sessionActive };
  }

  mangaScene(): MangaSourceSwitchScene {
    const scope = this.ports.scope();
    const route = this.navigation.snapshot();
    const entry = this.ports.entry();
    return { owner: scope.owner, retired: scope.retired, mounting: scope.mount, navigation: route.generation,
      route: route.route, book: entry.book, session: entry.session, reading: entry.sessionActive, inBookshelf: entry.inBookshelf };
  }

  host(): SourceSwitchHost | undefined { return this.ports.source().acquire(this.scene()); }

  workflow(): SourceSwitchWorkflowPorts {
    const fromSearch = (): boolean => this.navigation.returns.snapshot().detailParent === 'search';
    this.cacheNamedCandidates();
    return {
      scene: (): SourceSwitchScene => this.scene(),
      entry: this.ports.entry,
      shelfBook: (sourceId: string, bookId: string): ShelfBook | undefined => this.ports.shelfBooks().find(
        (book: ShelfBook): boolean => book.sourceId === sourceId && book.bookId === bookId),
      searchCandidates: (): SearchBook[] => fromSearch() ? this.ports.search().candidates() : [],
      preview: (seed: RemoteReadingBookSeed, sourceName: string, session: RemoteReadingSession, shelfSnapshot: ShelfBook | undefined): void =>
        this.preview(seed, sourceName, session, shelfSnapshot),
      target: (book: ShelfBook, session: RemoteReadingSession, chapterIndex: number): void =>
        this.commit(book, session, chapterIndex),
      reopen: (book: ShelfBook): void => {
        this.cacheNamedCandidates();
        this.reopenCommitted(book, this.ports.sourceName(book.sourceId, book.sourceName));
      },
      invalidateDownloads: (book: ShelfBook): void => this.invalidateDownloadsFor(book),
      detailForShelf: (book: ShelfBook): ReadingBookDetail => {
        this.cacheNamedCandidates();
        return this.ports.entry().detailForShelf(book, this.ports.sourceName(book.sourceId, book.sourceName));
      },
      clearSession: (): void => this.ports.entry().installSession(this.ports.runtime(), undefined, this.ports.bindReader),
      restored: (identitiesChanged: boolean): void => {
        if (!this.ports.entry().sessionActive) return;
        this.ports.entry().resumeRestoredSource(this.ports.runtime(), identitiesChanged);
        this.presentReader();
      },
      failed: (): void => this.presentReaderFailure(),
      refreshShelf: this.ports.refreshShelf,
      closed: this.ports.navigationSettled,
    };
  }

  openReader(): void {
    const entry = this.ports.entry();
    const source = this.ports.source();
    if (!entry.sessionActive) {
      this.openDetail();
      return;
    }
    // The picker owns a temporary surface lease over this retained host.
    // A selected target performs its own explicit entry/navigation handoff.
    source.openForEntry(this.workflow(), (): void => {});
  }

  openDetail(): void {
    const route = this.navigation.snapshot();
    const fromDirectory = route.route === 'directory' && route.directoryReturnTarget === 'detail' &&
      !this.ports.entry().sessionActive;
    if ((!fromDirectory && route.route !== this.navigation.returns.snapshot().readingOrigin) ||
      this.ports.manga().selectionVisible || this.ports.removalPending()) return;
    this.ports.source().openForEntry(this.workflow(), (): void => {});
  }

  preview(seed: RemoteReadingBookSeed, sourceName: string, session: RemoteReadingSession, shelfSnapshot: ShelfBook | undefined): void {
    const resumeImmediately = resolveSourceSwitchReturnDestination(this.ports.entry().sessionActive) === 'reading';
    if (!resumeImmediately) {
      this.ports.source().host()?.consumePendingPreviewTarget(seed.sourceId, seed.bookId);
    }
    this.navigation.returns.reopenPreservingReaderReturn(this.ports.captureReturn, (parent: DetailReturnRoute): void => {
      const opened = this.ports.entryActions().openRemoteDetail({ seed, sourceName, shelfSnapshot, resumeImmediately, validatedSession: session }, parent);
      if (resumeImmediately && (!opened || !this.ports.entry().sessionActive)) {
        this.ports.source().host()?.consumePendingPreviewTarget(seed.sourceId, seed.bookId);
      }
    }, this.ports.restoreReturn);
  }

  commit(book: ShelfBook, session?: RemoteReadingSession, chapterIndex?: number): void {
    const owner = this.ports.runtime();
    if (owner === undefined) return;
    this.cacheNamedCandidates();
    const enterReading = resolveSourceSwitchReturnDestination(this.ports.entry().sessionActive) === 'reading';
    // Capture before advance(): navigation retirement clears the named candidate.
    const resolvedSourceName = this.ports.sourceName(book.sourceId, book.sourceName);
    if (!this.ports.entry().adoptCommittedSource(owner, book, session, chapterIndex, (): CommittedReadingSourceOpening => {
      this.invalidateDownloadsFor(book);
      this.ports.advance();
      return { sourceName: resolvedSourceName, ports: this.ports.entryPorts(owner) };
    }, enterReading)) {
      this.retire();
      this.reopenCommitted(book, resolvedSourceName);
    } else if (enterReading) {
      this.presentReader();
    }
    if (!enterReading) {
      const navigation = this.navigation.snapshot().generation;
      const current = (): boolean => {
        const entry = this.ports.entry();
        return this.ports.runtime() === owner && this.navigation.snapshot().generation === navigation &&
          !entry.sessionActive && entry.book?.sourceId === book.sourceId && entry.book?.bookId === book.bookId;
      };
      if (current()) {
        const transactionId = this.ports.source().claimDetailSwitchFeedback(book);
        if (transactionId !== undefined) this.ports.detailFeedback(resolvedSourceName || book.sourceId, current);
      }
    }
  }

  reopenCommitted(book: ShelfBook, resolvedSourceName?: string): void {
    // Retirement clears the named candidate; carry the resolved name into the reopened shelf entry.
    this.cacheNamedCandidates();
    const returnToReading = resolveSourceSwitchReturnDestination(this.ports.entry().sessionActive) === 'reading';
    const resolved = resolvedSourceName ?? this.ports.sourceName(book.sourceId, book.sourceName);
    const trimmed = resolved.trim();
    const sourceNameOverride = readableBookshelfSourceName(book.sourceId, trimmed) ? trimmed : undefined;
    this.navigation.returns.reopenPreservingReaderReturn(this.ports.captureReturn, (parent: DetailReturnRoute): void => {
      this.invalidateDownloadsFor(book);
      if (returnToReading) {
        this.ports.entryActions().openShelfEntry(book, 'committedSource', parent, sourceNameOverride);
      } else {
        this.ports.entryActions().openShelfEntry(book, 'info', parent, sourceNameOverride);
      }
    }, this.ports.restoreReturn);
  }

  retire(): void {
    this.cacheNamedCandidates();
    this.ports.manga().retire();
    this.ports.source().retire();
  }

  private cacheNamedCandidates(): void {
    const source = this.ports.source();
    const rows: BookshelfNamedSource[] = [];
    const state = source.state;
    if (state.kind === 'candidates') {
      for (const candidate of state.candidates) {
        const name = candidate.sourceName?.trim() ?? '';
        if (name.length > 0) rows.push({ sourceId: candidate.sourceId, name });
      }
    }
    const named = source.namedCandidate;
    if (named !== undefined) {
      const name = named.sourceName?.trim() ?? '';
      if (name.length > 0) rows.push({ sourceId: named.sourceId, name });
    }
    this.ports.search().rememberNamedSources(rows);
  }

  presentReaderFailure(): void {
    if (!this.ports.entry().sessionActive) {
      this.ports.source().showEntryAcquisitionFailure();
      return;
    }
    this.ports.showReading();
  }

  private presentReader(): void {
    this.navigation.prepareReaderDestination('reading');
    this.ports.showReading();
  }

  private invalidateDownloadsFor(book: ShelfBook): void {
    const current = this.ports.entry().book;
    if (current?.sourceId !== book.sourceId || current?.bookId !== book.bookId) this.ports.invalidateDownloads();
  }
}
