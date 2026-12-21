import type { ShelfBook } from '../ReaderCoreGatewayTypes';
import { ReaderCoreGateway } from '../ReaderCoreGateway';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import type { ReaderEntryStartupTrace } from '../../common/ReaderStartupTrace';
import type { DetailReturnRoute, ReaderNavigation, ReaderReturnContext, ReaderRoute } from '../navigation/ReaderNavigation';
import type { DownloadReadingEntry } from '../../features/downloads/presentation/SharedDownloadPresentation';
import type { SharedDownloadOpeningIntent } from '../../features/downloads/presentation/SharedDownloadUiContract';
import type { LibrarySearchPresentation } from '../../features/search/presentation/LibrarySearchPresentation';
import type { SourceSwitchPresentation } from '../../features/source/presentation/SourceSwitchPresentation';
import type { ReaderDirectoryTargetProof } from '../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderBookmarkAnchorRequest } from '../../features/reading/presentation/ReaderBookmarkProjection';
import type { RemoteReadingBookSeed, RemoteReadingEntryInput, RemoteReadingSession } from '../../common/reading/ReadingFlowTypes';
import { readingEntryInputForSearchContext, readingEntryInputForShelfSnapshot } from '../../features/reading/presentation/ReadingEntryDto';
import { LOCAL_SOURCE_ID } from '../../common/reading/LocalReadingFlowTypes';
import { remoteReadingEntryKind } from '../../common/reading/ReadingBookDetail';
import type { PreparedReaderOpening, ReadingEntryPorts, ReadingEntryPresentation, ReadingShelfEntryIntent,
  RemoteDetailOpening } from '../../features/reading/presentation/ReadingEntryPresentation';

interface DetailContinuation {
  readonly generation: number;
  readonly scopeId: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
}

export interface ReaderReadingEntryActionPorts {
  runtime: () => ReaderRuntimeOwner | undefined;
  mounting: () => number;
  entry: () => ReadingEntryPresentation;
  search: () => LibrarySearchPresentation;
  sourceSwitch: () => SourceSwitchPresentation;
  shelfBooks: () => ShelfBook[];
  removalPending: () => boolean;
  advance: (publish?: boolean) => number;
  show: (route: ReaderRoute, motion?: 'pop') => void;
  bindReader: () => void;
  restoreReaderReturn: (context: ReaderReturnContext | undefined) => boolean;
  entryPorts: (owner: ReaderRuntimeOwner) => ReadingEntryPorts;
  sourceName: (sourceId: string, persistedName?: string) => string;
  detailReadAllowed?: () => boolean;
  failure: (title: string, message: string) => void;
  afterOpening: (project: () => void) => void;
  postFrame: (action: () => void) => void;
  refreshNearEnd: (session: RemoteReadingSession, chapterIndex: number) => void;
  requestDownloadChapterSwitch?: (run: () => boolean, canAdmit?: () => boolean) => boolean;
}

/** Connects the reading entry owner to navigation and the retained scene. */
@Observed
export class ReaderReadingEntryActions {
  shelfPreparing: boolean = false;
  private shelfEntryNavigation: number = -1;
  private detailReadGeneration: number = 0;
  private detailContinuation: DetailContinuation | undefined;
  private readonly navigation: ReaderNavigation;
  private readonly startup: ReaderEntryStartupTrace;
  private readonly ports: ReaderReadingEntryActionPorts;

  constructor(navigation: ReaderNavigation, startup: ReaderEntryStartupTrace, ports: ReaderReadingEntryActionPorts) {
    this.navigation = navigation;
    this.startup = startup;
    this.ports = ports;
  }

  retirePreparation(): void {
    this.shelfPreparing = false;
    this.detailReadGeneration += 1;
    this.detailContinuation = undefined;
  }

  cancelPendingDetailRead(): void {
    this.detailReadGeneration += 1;
  }

  async refreshDetailAcquisition(): Promise<void> {
    const owner = this.ports.runtime();
    if (owner !== undefined && this.navigation.snapshot().route === 'detail' && !this.ports.sourceSwitch().visible) {
      await this.ports.entry().refreshDetailAcquisition(owner, this.ports.entryPorts(owner));
    }
  }

  readingReadyCallback(sourceId: string, bookId: string, generation: number): (chapterIndex: number) => void {
    return (chapterIndex: number): void => {
      const owner = this.ports.runtime();
      if (owner === undefined || !this.ports.entry().acceptReaderPageReady(owner, sourceId, bookId, generation, chapterIndex)) return;
      this.presentPreparedReading(chapterIndex);
      this.scheduleNavigationBackfillAfterReady(owner, sourceId, bookId, generation);
    };
  }

  private scheduleNavigationBackfillAfterReady(owner: ReaderRuntimeOwner, sourceId: string, bookId: string,
    generation: number): void {
    const route = this.navigation.snapshot();
    if (route.route !== 'reading') return;
    const navigation = route.generation, mounting = this.ports.mounting();
    this.ports.entry().armLocalDirectoryBackfill({ owner, sourceId, bookId, generation, navigation,
      current: (): boolean => this.ports.runtime() === owner && this.navigation.snapshot().generation === navigation &&
        this.ports.mounting() === mounting,
      postFrame: this.ports.postFrame,
    });
  }

  acceptReaderSession(session: RemoteReadingSession, refreshDirectoryDisplay: boolean = false): void {
    const entry = this.ports.entry();
    if (!entry.sessionActive) return;
    const owner = this.ports.runtime();
    if (owner === undefined) return;
    entry.acceptReaderSession(owner, session, refreshDirectoryDisplay, this.ports.bindReader,
      (chapterIndex: number): void => this.ports.refreshNearEnd(session, chapterIndex));
  }

  resumeShelf(book: ShelfBook, chapterIndex?: number, mangaOfflineChapterId?: string): boolean {
    const owner = this.ports.runtime();
    if (owner === undefined) return false;
    const entry = this.ports.entry();
    if (!entry.admitShelfResume(owner, book, this.ports.failure)) return false;
    const route = this.navigation.snapshot();
    if (route.route === 'bookshelf') {
      entry.beginReaderPresentation();
      this.shelfEntryNavigation = route.generation;
      this.startup.beginShelf(route.generation);
      this.navigation.returns.rememberBookshelfReaderOrigin();
    }
    return this.openShelfEntry(book, 'resume', undefined, undefined, chapterIndex, mangaOfflineChapterId);
  }

  openShelfEntry(book: ShelfBook, intent: ReadingShelfEntryIntent, parent?: DetailReturnRoute,
    sourceNameOverride?: string, chapterIndex?: number, mangaOfflineChapterId?: string): boolean {
    const owner = this.ports.runtime();
    if (owner === undefined) return false;
    const overrideName = sourceNameOverride?.trim();
    return this.ports.entry().openShelfEntry(owner, book, intent, {
      sourceName: (): string => overrideName !== undefined && overrideName.length > 0
        ? overrideName : this.ports.sourceName(book.sourceId, book.sourceName),
      local: (selection: ShelfBook, resume: boolean): boolean => this.openLocalDetail(selection, resume, parent, undefined, chapterIndex),
      remote: (input: RemoteReadingEntryInput): boolean => this.openRemoteDetail(input, parent, undefined, undefined, chapterIndex, mangaOfflineChapterId),
    });
  }

  private canAdmitDownloadChapter(download: DownloadReadingEntry): boolean {
    const owner = this.ports.runtime();
    if (owner === undefined || this.ports.removalPending()) return false;
    if (download.seed === undefined) return download.shelfBook.sourceId === LOCAL_SOURCE_ID;
    if (download.shelfBook.contentKind === undefined) return true;
    const kind = remoteReadingEntryKind(download.seed, download.shelfBook, download.session) ??
      owner.bookAcquisitions().presentationContentKind?.(download.seed);
    return kind !== 'audio';
  }

  openDownloadChapter(download: DownloadReadingEntry, restoreDownloads: (intent: SharedDownloadOpeningIntent) => void): boolean {
    const owner = this.ports.runtime();
    if (owner === undefined || this.ports.removalPending()) return false;
    if (download.seed !== undefined && download.shelfBook.contentKind === undefined) {
      const readGeneration = ++this.detailReadGeneration;
      const opening = this.navigation.snapshot();
      const mounting = this.ports.mounting();
      const current = (): boolean => {
        const live = this.navigation.snapshot();
        return this.ports.runtime() === owner &&
          live.route === opening.route &&
          live.visitId === opening.visitId &&
          live.generation === opening.generation &&
          this.ports.mounting() === mounting &&
          readGeneration === this.detailReadGeneration;
      };
      const seed = download.seed;
      void new ReaderCoreGateway(owner).loadShelfBook(seed.sourceId, seed.bookId, current).then((book): void => {
        if (!current() || this.ports.detailReadAllowed?.() === false) return;
        if (book?.contentKind === undefined) {
          this.ports.failure('书籍类型尚未确认', '请重试读取书架信息。');
          return;
        }
        const resolved = readingEntryInputForShelfSnapshot({
          seed,
          sourceName: download.sourceLabel,
          shelfSnapshot: book,
          resumeImmediately: true,
          validatedSession: download.session,
        }, book);
        this.openDownloadChapter({
          shelfBook: book,
          chapterIndex: download.chapterIndex,
          mangaOfflineChapterId: download.mangaOfflineChapterId,
          seed: resolved.seed,
          sourceLabel: download.sourceLabel,
          session: download.session,
        }, restoreDownloads);
      }).catch((_error: Error): void => {
        if (current() && this.ports.detailReadAllowed?.() !== false) this.ports.failure('读取书架信息失败', '请重试读取书架信息。');
      });
      return true;
    }
    return this.navigation.openDownloadChapter({
      openBook: (parent: DetailReturnRoute): void => {
        const book = download.shelfBook;
        if (download.seed === undefined) {
          this.openLocalDetail(book, true, parent, download);
        } else {
          this.openRemoteDetail({ seed: download.seed, sourceName: download.sourceLabel, shelfSnapshot: book,
            resumeImmediately: true, validatedSession: download.session }, parent, download,
            (resolved: DownloadReadingEntry): void => { this.openDownloadChapter(resolved, restoreDownloads); });
        }
      },
      readingActive: (): boolean => this.ports.entry().sessionActive,
      requestReaderHandoff: (): void => {
        this.ports.requestDownloadChapterSwitch?.(
          (): boolean => this.openDownloadChapter(download, restoreDownloads),
          (): boolean => this.canAdmitDownloadChapter(download),
        );
      },
      restoreDownloads,
    });
  }

  openLocalDetail(book: ShelfBook, resume: boolean = false, parent?: DetailReturnRoute, download?: DownloadReadingEntry,
    chapterIndex?: number): boolean {
    const owner = this.ports.runtime();
    if (owner === undefined) return false;
    const admitted = this.ports.entry().enterLocalDetail(owner, book, resume, (): ReadingEntryPorts => {
      this.prepareDetailRoute(owner, resume, parent, download === undefined);
      this.ports.search().host.visibilityChanged();
      return this.ports.entryPorts(owner);
    });
    if (admitted && resume) this.resumeDetail(owner, download, chapterIndex);
    return admitted;
  }

  openRemoteDetail(input: RemoteReadingEntryInput, parent?: DetailReturnRoute, download?: DownloadReadingEntry,
    retryDownload?: (resolved: DownloadReadingEntry) => void, chapterIndex?: number,
    mangaOfflineChapterId?: string): boolean {
    const owner = this.ports.runtime();
    if (owner === undefined) return false;
    const readGeneration = ++this.detailReadGeneration;
    if (download !== undefined && input.shelfSnapshot !== undefined && input.shelfSnapshot.contentKind === undefined) {
      const opening = this.navigation.snapshot(), mounting = this.ports.mounting();
      const current = (): boolean => {
        const live = this.navigation.snapshot();
        return this.ports.runtime() === owner &&
          live.route === opening.route &&
          live.visitId === opening.visitId &&
          live.generation === opening.generation &&
          this.ports.mounting() === mounting &&
          readGeneration === this.detailReadGeneration;
      };
      void new ReaderCoreGateway(owner).loadShelfBook(input.seed.sourceId, input.seed.bookId, current).then((book): void => {
        if (!current() || this.ports.detailReadAllowed?.() === false) return;
        if (book?.contentKind === undefined) {
          this.ports.failure('书籍类型尚未确认', '请重试读取书架信息。');
          return;
        }
        const resolved = readingEntryInputForShelfSnapshot(input, book);
        if (download !== undefined && retryDownload !== undefined) {
          // Re-admit after the asynchronous shelf read so Download still owns Back.
          retryDownload({
            shelfBook: book,
            chapterIndex: download.chapterIndex,
            mangaOfflineChapterId: download.mangaOfflineChapterId,
            seed: resolved.seed,
            sourceLabel: download.sourceLabel,
            session: download.session,
          });
        } else {
          this.openRemoteDetail(resolved, parent, download, undefined, chapterIndex);
        }
      }).catch((_error: Error): void => {
        if (current() && this.ports.detailReadAllowed?.() !== false) this.ports.failure('读取书架信息失败', '请重试读取书架信息。');
      });
      return true;
    }
    const resume = input.resumeImmediately === true;
    const request = readingEntryInputForSearchContext(input, this.navigation.snapshot().route === 'search');
    const entry = this.ports.entry();
    let generation = -1;
    const admitted = entry.enterRemoteDetail(owner,
      request,
      (projectKind: () => void, fallbackSeeds: RemoteReadingBookSeed[]): RemoteDetailOpening => {
        generation = this.prepareDetailRoute(owner, resume, parent, download === undefined);
        projectKind();
        const search = this.ports.search();
        search.host.visibilityChanged();
        const candidates = search.admissionCandidates(input.seed, fallbackSeeds);
        return { shelfBooks: this.ports.shelfBooks(), sourceSwitchPending: this.ports.sourceSwitch().pending !== undefined,
          candidates, ports: this.ports.entryPorts(owner) };
      }, this.ports.failure);
    if (!admitted) return false;
    if (resume) {
      this.resumeDetail(owner, download, chapterIndex, mangaOfflineChapterId);
      return true;
    }
    const route = this.navigation.snapshot();
    if (chapterIndex !== undefined && route.route === 'detail' && route.generation === generation &&
      this.ports.runtime() === owner && entry.scopeId >= 0 && entry.book?.sourceId === input.seed.sourceId &&
      entry.book.bookId === input.seed.bookId) {
      this.detailContinuation = { generation, scopeId: entry.scopeId, sourceId: input.seed.sourceId,
        bookId: input.seed.bookId, chapterIndex };
    }
    return true;
  }

  private resumeDetail(owner: ReaderRuntimeOwner, download: DownloadReadingEntry | undefined, chapterIndex?: number,
    mangaOfflineChapterId?: string): void {
    if (download === undefined) {
      if (chapterIndex !== undefined) {
        const entry = this.ports.entry();
        if (entry.book === undefined || this.ports.removalPending() ||
          (entry.book.sourceId === 'local' && entry.verdict !== 'readable')) return;
        // Cross-device continuation carries an explicit chapter before the
        // local directory has loaded; beginReading forwards it directly.
        if (!entry.isKnownChapter(chapterIndex)) entry.requestedChapterIndex = chapterIndex;
        this.startReading(owner, chapterIndex, undefined, mangaOfflineChapterId);
        return;
      }
      this.openReading(undefined, undefined, 'resume');
      return;
    }
    const book = this.ports.entry().book;
    if (this.ports.runtime() !== owner || this.ports.removalPending() || book === undefined ||
      book.sourceId !== download.shelfBook.sourceId || book.bookId !== download.shelfBook.bookId) return;
    // The download projection has already admitted this chapter. A local
    // resume mounts before its own directory is available.
    this.startReading(owner, download.chapterIndex ?? chapterIndex, undefined, download.mangaOfflineChapterId ?? mangaOfflineChapterId);
  }

  private prepareDetailRoute(owner: ReaderRuntimeOwner, resume: boolean, parent?: DetailReturnRoute,
    commitRoute: boolean = true): number {
    this.navigation.returns.beginDetailEntry(parent);
    const origin = this.navigation.snapshot().route;
    const route = this.navigation.returns.completeDetailEntry(origin, parent, resume);
    // Commit the destination route before advancing so retirement and the route
    // commit publish one navigation snapshot instead of two Index refreshes.
    // Download chapters mount the reader directly and keep the downloads route until then.
    if (commitRoute) this.navigation.show(route);
    const generation = this.ports.advance();
    if (resume && route === 'bookshelf') this.shelfEntryNavigation = generation;
    this.shelfPreparing = route === 'bookshelf';
    this.ports.entry().finishReading(owner);
    this.ports.sourceSwitch().failureMessage = '';
    this.navigation.prepareReaderDestination('reading');
    return generation;
  }

  openReading(chapterIndex: number | undefined, proof?: ReaderDirectoryTargetProof,
    origin: 'detail' | 'resume' = 'detail', bookmark?: ReaderBookmarkAnchorRequest): boolean {
    const owner = this.ports.runtime();
    const entry = this.ports.entry();
    if (chapterIndex !== undefined) this.detailContinuation = undefined;
    if (owner === undefined || entry.book === undefined ||
      (entry.book.sourceId === 'local' && entry.verdict !== 'readable') ||
      (chapterIndex !== undefined && !entry.isKnownChapter(chapterIndex)) || this.ports.removalPending()) return false;
    const pending = this.detailContinuation;
    this.detailContinuation = undefined;
    const route = this.navigation.snapshot();
    const continuation = pending !== undefined && origin === 'detail' && route.route === 'detail' &&
      pending.generation === route.generation && pending.scopeId === entry.scopeId &&
      pending.sourceId === entry.book.sourceId && pending.bookId === entry.book.bookId ? pending.chapterIndex : undefined;
    this.startReading(owner, chapterIndex ?? continuation, proof, undefined, origin === 'resume', bookmark);
    return true;
  }

  private startReading(owner: ReaderRuntimeOwner, chapterIndex: number | undefined, proof?: ReaderDirectoryTargetProof,
    mangaOfflineChapterId?: string, atomicResume: boolean = false, bookmark?: ReaderBookmarkAnchorRequest): void {
    const entry = this.ports.entry();
    const returningBehindDetail = this.navigation.returns.restoreReaderBehindDetail(this.ports.restoreReaderReturn);
    const shelfEntry = this.shelfPreparing && this.shelfEntryNavigation === this.navigation.snapshot().generation;
    if (!shelfEntry) {
      entry.beginReaderPresentation();
      this.startup.begin();
    }
    const generation = this.ports.advance(!atomicResume);
    if (shelfEntry) this.shelfEntryNavigation = generation;
    this.shelfPreparing = this.navigation.snapshot().route === 'bookshelf';
    this.navigation.prepareReaderDestination('reading');
    // The reader can mount while its catalog or first chapter is still loading.
    entry.beginReading(owner, chapterIndex, proof, mangaOfflineChapterId, bookmark);
    this.ports.show('reading', returningBehindDetail ? 'pop' : undefined);
    this.ports.bindReader();
    this.shelfPreparing = false;
    if (shelfEntry) this.startup.shelfPhase('reader-mount-request', generation);
  }

  presentPreparedReading(chapterIndex: number): void {
    const route = this.navigation.snapshot();
    if (route.route !== 'reading' && route.route !== 'detail' && route.route !== 'directory' &&
      !(route.route === 'bookshelf' && this.shelfPreparing)) return;
    this.ports.entry().presentPreparedPage(chapterIndex, route.route === 'directory', (): PreparedReaderOpening => {
      this.startup.ready(this.shelfPreparing && this.shelfEntryNavigation === route.generation ? route.generation : undefined);
      this.shelfPreparing = false;
      this.ports.show(this.navigation.readerDestinationWhenReady());
      const owner = this.ports.runtime();
      return { runtime: this.ports.runtime, current: (): boolean => owner !== undefined && this.ports.runtime() === owner,
        afterOpening: this.ports.afterOpening };
    });
  }
}
