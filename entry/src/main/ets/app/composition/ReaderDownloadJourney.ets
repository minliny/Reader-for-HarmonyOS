import type { ShelfBook } from '../ReaderCoreGatewayTypes';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import type { DetailReturnRoute, DownloadOrigin, DownloadReadingLaunchMeta, ReaderNavigation, ReaderNavigationSnapshot, ReaderReturnContext } from '../navigation/ReaderNavigation';
import { downloadBookFromReadingDetail, remoteReadingSeedForShelf } from '../../common/reading/ReadingBookDetail';
import { readingEntrySeedForContentKind } from '../../features/reading/presentation/ReadingEntryDto';
import { LOCAL_SOURCE_ID } from '../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingBookSeed } from '../../common/reading/ReadingFlowTypes';
import type { ReadingEntryPresentation } from '../../features/reading/presentation/ReadingEntryPresentation';
import type { DownloadReadingEntry, SharedDownloadPresentation } from '../../features/downloads/presentation/SharedDownloadPresentation';
import type { SharedDownloadOpeningIntent, SharedDownloadReturnState } from '../../features/downloads/presentation/SharedDownloadUiContract';
import type { ReaderReadingEntryActions } from './ReaderReadingEntryActions';
import type { ReaderExitActions } from './ReaderExitActions';

export interface ReaderDownloadJourneyScope {
  instance: number;
  mounting: number;
  inputAllowed: boolean;
}

export interface ReaderDownloadJourneyPorts {
  scope: () => ReaderDownloadJourneyScope;
  runtime: () => ReaderRuntimeOwner | undefined;
  downloads: () => SharedDownloadPresentation;
  reading: () => ReadingEntryPresentation;
  readingActions: () => ReaderReadingEntryActions;
  exitActions: () => ReaderExitActions;
  shelfBooks: () => ShelfBook[];
  advance: (preserveActiveReading?: boolean) => void;
  publish: (snapshot: ReaderNavigationSnapshot) => void;
  showBookshelf: () => void;
  showSettings: () => void;
  openDetailDirectory: () => void;
  openReaderControlDirectory?: () => void;
  feedback: (message: string) => void;
}

/** Connects downloads to existing reading admission, exit and return owners. */
export class ReaderDownloadJourney {
  private readonly navigation: ReaderNavigation;
  private readonly ports: ReaderDownloadJourneyPorts;
  constructor(navigation: ReaderNavigation, ports: ReaderDownloadJourneyPorts) {
    this.navigation = navigation;
    this.ports = ports;
  }

  open(intent: SharedDownloadOpeningIntent = { kind: 'fresh', detailKey: '' }, afterRoutePublish?: () => void): void {
    const owner = this.ports.runtime();
    if (owner === undefined) return;
    const reading = this.ports.reading();
    const activeReaderRequest = reading.sessionActive && intent.kind === 'readerRequest';
    const preserveActiveReading = activeReaderRequest && afterRoutePublish === undefined;
    const launchMeta: DownloadReadingLaunchMeta | undefined = activeReaderRequest ? {
      chapterIndex: reading.requestedChapterIndex ?? (reading.directoryCurrentChapterIndex >= 0 ? reading.directoryCurrentChapterIndex : undefined),
      mangaOfflineChapterId: reading.requestedMangaOfflineChapterId,
    } : undefined;
    const next = this.navigation.openDownloads(intent, (): ShelfBook | undefined => this.currentBook(),
      (): void => { this.ports.advance(preserveActiveReading); }, reading.seed,
      afterRoutePublish === undefined && activeReaderRequest
        ? (): ReaderReturnContext | undefined => this.captureReaderReturn()
        : undefined,
      launchMeta);
    if (next === undefined) return;
    const generation = next.generation, scope = this.ports.scope();
    const identity = JSON.stringify([scope.instance, scope.mounting, generation, 'downloads']);
    this.ports.publish(next);
    if (afterRoutePublish !== undefined) afterRoutePublish();
    if (intent.kind === 'resume') {
      this.navigation.returns.flushPendingDownloadViewRestore(owner, (state: SharedDownloadReturnState): void =>
        this.ports.downloads().restoreReturn(owner, state));
    }
    this.ports.downloads().open(owner, identity,
      (): boolean => this.ports.runtime() === owner && this.navigation.snapshot().route === 'downloads' &&
        this.navigation.snapshot().generation === generation,
      intent, this.currentBook(), this.ports.feedback, this.ports.shelfBooks());
  }

  currentBook(): ShelfBook | undefined {
    return downloadBookFromReadingDetail(this.ports.reading().book, this.ports.shelfBooks());
  }

  requestFromReader(detailKey: string = ''): void {
    this.ports.exitActions().requestDownloads(this.currentBook(), detailKey);
  }

  returnFromDownloads(): void {
    if (this.ports.runtime() === undefined) return;
    this.navigation.returnFromDownloads({
      showBookshelf: this.ports.showBookshelf,
      showSettings: this.ports.showSettings,
      restoreReader: (context: ReaderReturnContext | undefined): boolean => this.restoreReaderReturn(context),
      revealReader: (book: ShelfBook, context: ReaderReturnContext | undefined, origin: DownloadOrigin,
        commitReveal?: () => void): boolean => {
        const owner = this.ports.runtime();
        const reading = this.ports.reading();
        if (owner === undefined || !reading.sessionActive || reading.book === undefined) return false;
        if (context !== undefined && context.owner !== owner) return false;
        if (reading.book.sourceId !== book.sourceId || reading.book.bookId !== book.bookId) return false;
        const targetRoute = origin.readerRoute === 'directory' ? 'directory' : 'reading';
        const next = this.navigation.show(targetRoute, 'pop');
        commitReveal?.();
        this.ports.publish(next);
        return true;
      },
      resumeReader: (book: ShelfBook, context?: ReaderReturnContext, origin?: DownloadOrigin): boolean => {
        const owner = this.ports.runtime();
        if (owner === undefined) return false;
        const actions = this.ports.readingActions();
        const reading = this.ports.reading();
        const chapterIndex = origin?.chapterIndex ?? context?.chapterIndex;
        const offlineId = origin?.mangaOfflineChapterId ?? context?.mangaOfflineChapterId;
        const detailSeed = origin?.detailSeed ?? context?.detailSeed;
        let admitted = false;
        let matched = false;
        try {
          if (book.sourceId !== LOCAL_SOURCE_ID &&
            (book.addedAt === 0 || detailSeed !== undefined || offlineId !== undefined)) {
            const retained = reading.book?.sourceId === book.sourceId && reading.book.bookId === book.bookId;
            const validatedSession = retained && reading.session?.identity.sourceId === book.sourceId &&
              reading.session.identity.bookId === book.bookId ? reading.session : undefined;
            const shelf = book.addedAt === 0 ? undefined : this.ports.shelfBooks().find((row: ShelfBook): boolean =>
              row.sourceId === book.sourceId && row.bookId === book.bookId);
            const seed = detailSeed ?? remoteReadingSeedForShelf(book);
            const downloadEntry: DownloadReadingEntry | undefined = chapterIndex !== undefined || offlineId !== undefined ? {
              shelfBook: book,
              chapterIndex: chapterIndex ?? 0,
              mangaOfflineChapterId: offlineId,
              seed: readingEntrySeedForContentKind(seed, book.contentKind ?? seed.contentKind),
              sourceLabel: book.sourceName ?? '',
              session: validatedSession,
            } : undefined;
            admitted = actions.openRemoteDetail({
              seed: readingEntrySeedForContentKind(seed, book.contentKind ?? seed.contentKind),
              sourceName: book.sourceName ?? '',
              shelfSnapshot: shelf,
              resumeImmediately: true,
              validatedSession,
              displayCoverUrl: retained ? reading.book?.displayCoverUrl : undefined,
            }, context?.detailParent ?? origin?.detailParent, downloadEntry, undefined, chapterIndex);
          } else {
            admitted = actions.resumeShelf(book, chapterIndex, offlineId);
          }
          if (!admitted) return false;
          const after = this.navigation.snapshot();
          const current = this.ports.reading().book;
          matched = after.route === 'reading' && this.ports.reading().sessionActive &&
            current?.sourceId === book.sourceId && current?.bookId === book.bookId;
          if (!matched) return false;
          if (origin?.readerRoute === 'directory') {
            this.ports.openReaderControlDirectory?.();
          }
          return true;
        } finally {
          if (!admitted || !matched) {
            actions.cancelPendingDetailRead();
          }
        }
      },
      showBook: (book: ShelfBook, parent: DetailReturnRoute, restoreDirectory: boolean, detailSeed?: RemoteReadingBookSeed): void => {
        this.reopenDetail(book, parent, detailSeed);
        const current = this.ports.reading().book;
        if (restoreDirectory && this.navigation.snapshot().route === 'detail' &&
          current?.sourceId === book.sourceId && current?.bookId === book.bookId) {
          this.ports.openDetailDirectory();
        }
      },
    });
  }

  private reopenDetail(book: ShelfBook, parent: DetailReturnRoute, detailSeed?: RemoteReadingBookSeed): void {
    const actions = this.ports.readingActions();
    if (book.sourceId === LOCAL_SOURCE_ID) {
      actions.openShelfEntry(book, 'info', parent);
      return;
    }
    const reading = this.ports.reading();
    const current = reading.book;
    const retained = current?.sourceId === book.sourceId && current.bookId === book.bookId;
    const session = reading.session;
    const validatedSession = retained && session?.identity.sourceId === book.sourceId &&
      session.identity.bookId === book.bookId ? session : undefined;
    const shelf = this.ports.shelfBooks().find((row: ShelfBook): boolean => row.sourceId === book.sourceId && row.bookId === book.bookId);
    const seed = detailSeed ?? remoteReadingSeedForShelf(book);
    actions.openRemoteDetail({ seed: readingEntrySeedForContentKind(seed, book.contentKind ?? seed.contentKind), sourceName: book.sourceName ?? '',
      shelfSnapshot: shelf?.contentKind === undefined ? undefined : shelf, validatedSession,
      displayCoverUrl: retained ? current?.displayCoverUrl : undefined }, parent);
  }

  openChapter(entry: DownloadReadingEntry): void {
    if (!this.ports.scope().inputAllowed) return;
    this.ports.readingActions().openDownloadChapter(entry, (intent: SharedDownloadOpeningIntent): void => this.open(intent));
  }

  captureReaderReturn(): ReaderReturnContext | undefined {
    const owner = this.ports.runtime();
    if (owner === undefined) return undefined;
    const reading = this.ports.reading();
    return this.navigation.returns.captureReaderReturn(owner, (): SharedDownloadReturnState =>
      this.ports.downloads().captureReturn(owner), {
      detailSeed: reading.seed,
      chapterIndex: reading.requestedChapterIndex ?? (reading.directoryCurrentChapterIndex >= 0 ? reading.directoryCurrentChapterIndex : undefined),
      mangaOfflineChapterId: reading.requestedMangaOfflineChapterId,
    });
  }

  restoreReaderReturn(context: ReaderReturnContext | undefined): boolean {
    if (context === undefined || this.ports.runtime() !== context.owner) return false;
    this.navigation.returns.restoreReaderReturn(context, (state: SharedDownloadReturnState): void =>
      this.ports.downloads().restoreReturn(context.owner, state));
    return true;
  }
}
