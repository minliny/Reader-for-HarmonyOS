import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type {
  LocalReadingBookmark,
  LocalReadingProgress,
  LocalReadingProgressState,
  LocalReadingToc,
  LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';
import type {
  RemoteReadingBookSeed,
  RemoteReadingSession,
} from '../../../common/reading/ReadingFlowTypes';
import type { RemoteReadingPositionContext } from '../../../common/reading/RemoteReadingPositionMigration';
import { readerPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import {
  readerBookmarkPageStatus,
} from '../presentation/ReaderPageBookmarkModel';
import {
  ReaderMaterializedChapterContext,
  ReaderRetainedPresentation,
} from '../presentation/ReaderPagePresentationModels';
import {
  ReaderDeferredChapterSelection,
} from '../presentation/ReaderChapterSelectionOwner';
import {
  ReaderRetainedPageInput,
  readingEntryHandoff,
  retainConfirmedReadingPage,
} from '../presentation/ReaderRetainedPresentationHost';
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkAnchorRequest';
import type { ReaderTtsFollowLease } from '../presentation/ReaderReadingFollowTypes';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import { ReadingCommit } from '../application/ReadingCommit';
import {
  ReadingEntryHydrationCoordinator,
  admitObservedReadingCatalog,
  prepareReadingChapterOpening,
  resolveReadingChapterOpeningAnchor,
  type InitialReadingOpenRequest,
  type InitialReadingSelection,
  type InitialReadingSnapshot,
  type ReadingCatalogProtectedWindow,
  type ReadingChapterPositionUpdate,
  type ReadingFirstFrameRead,
  type ReadingInitialChapterPorts,
} from '../application/ReadingEntryLifecycle';
import {
  readPreparedReadingEntrySnapshot,
  readingEntryToc,
  type ReadingEntryNavigation,
  type ReadingEntrySnapshot,
} from '../application/ReadingEntrySnapshot';
import { CoreReadingAnchor, createCoreReadingLayout, type CoreReadingLayout } from '../application/ReadingMeasurementFacts';
import type { ReadingChapterMeasurementProjection } from '../application/ReadingMeasurementPipeline';
import { readingParagraphBoundaryMode, type ReadingParagraphBoundaryMode } from '../application/ReadingParagraphProjection';
import type { ReaderProgressProducerIntent, ReadingProgressIdentity } from '../application/ReadingProgressCoordinator';
import { ReadingSessionGateway, recoverReadingProgress } from '../application/ReadingSessionGateway';
import { readingChapterLayoutMap, type ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import type { ReadingGatewayRuntime } from '../application/ReadingGatewayRuntime';
import { remoteReadingFailureKindOf } from '../application/RemoteContentAdmission';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReadingSessionContext } from './ReadingSessionContext';

interface ReadingSessionDeadlineTimer {
  set: (delayMs: number, callback: () => void) => number;
  clear: (handle: number) => void;
}

/** Owns session mount/unmount lifecycle, entry hydration, chapter acquisition, TOC navigation and progress persistence. */
export class ReaderChapterSessionController {
  private readonly ctx: ReadingSessionContext;
  private readonly hydration: ReadingEntryHydrationCoordinator;
  private catalogNavigationValue: ReadingEntryNavigation | undefined = undefined;

  private gateway: ReadingSessionGateway | undefined = undefined;
  private mountedState: boolean = false;
  private exitingState: boolean = false;
  private readyState: boolean = false;
  private lifecycleToken: number = 0;
  private startupTraceId: number = 0;
  private catalogPendingState: boolean = false;
  private tocEntries: LocalReadingTocEntry[] = [];
  private activeChapterIndexValue: number = -1;
  private activeChapterTitleValue: string = '';
  private lastRestoredProgress: LocalReadingProgressState | undefined = undefined;
  private lastRequestedBookmark: ReaderBookmarkAnchorRequest | undefined = undefined;
  private entryPresentation: ReaderRetainedPresentation | undefined = undefined;
  private remoteSessionSubscription: (() => void) | undefined = undefined;
  private exitRegistrationCleanup: (() => void) | undefined = undefined;
  private sessionOpenedAtMs: number = 0;
  private chapterBookmarksCache: LocalReadingBookmark[] = [];

  private readonly deadlineTimer: ReadingSessionDeadlineTimer = {
    set: (delayMs: number, callback: () => void): number => setTimeout(callback, delayMs),
    clear: (handle: number): void => clearTimeout(handle),
  };

  constructor(ctx: ReadingSessionContext) {
    this.ctx = ctx;
    this.hydration = new ReadingEntryHydrationCoordinator(
      {
        isSessionActive: (lifecycle: number): boolean => this.mountedState && lifecycle === this.lifecycleToken,
        chapterWindow: this.ctx.shared.chapterWindow,
        catalog: {
          pending: (): boolean => this.catalogPendingState,
          startRequest: () => ({
            isCurrent: (): boolean => this.mountedState && this.ctx.route.isReaderIdentityCurrent(),
            load: (): Promise<LocalReadingToc> => this.progressGateway().loadToc(
              this.ctx.route.bookId(),
              (): boolean => this.mountedState && this.ctx.route.isReaderIdentityCurrent(),
            ),
          }),
          currentChapter: (): ReadingSessionChapter | undefined => this.ctx.controllers.pagination.currentChapterMaybe(),
          resumeOnlyChapterIndex: (): number | undefined => undefined,
          installCatalog: (entries: LocalReadingTocEntry[], current: ReadingSessionChapter): void => {
            this.admitTocEntries(entries);
            this.ctx.shared.chapterWindow.configure(
              this.ctx.route.sourceId(),
              this.ctx.route.bookId(),
              this.chapterOrder(),
            );
            this.ctx.shared.chapterWindow.setCurrent(current);
          },
          afterAdmitted: (_entries: LocalReadingTocEntry[]): void => {
            this.ctx.controllers.pageTurn.drainPreparation();
          },
          fail: (isCurrent: () => boolean): void => {
            if (!isCurrent()) return;
            this.ctx.renderState.session.entryCatalogLoading = false;
            this.ctx.renderState.session.entryCatalogLoadFailed = true;
          },
          finish: (): void => {
            this.catalogPendingState = false;
            this.ctx.renderState.session.entryCatalogLoading = false;
          },
          resumePaging: (): void => {
            this.ctx.controllers.pageTurn.drain();
            this.ctx.controllers.pageTurn.drainPreparation();
          },
          reportDeferredFailure: (error: Error): void => {
            hilog.warn(0x5244, 'Reader', 'Catalog acquisition deferred failure: %{public}s', errorMessageOf(error));
          },
        },
        captureWindowSelection: (chapter: ReadingSessionChapter): (() => boolean) => {
          const selection = this.ctx.route.chapterSelectionToken();
          const lifecycle = this.lifecycleToken;
          return (): boolean =>
            this.mountedState &&
            lifecycle === this.lifecycleToken &&
            selection === this.ctx.route.chapterSelectionToken() &&
            this.ctx.controllers.pagination.currentChapterMaybe()?.chapterIndex === chapter.chapterIndex;
        },
        captureWindowRequest: (chapter: ReadingSessionChapter, _lane) => ({
          isCurrent: (): boolean =>
            this.mountedState && this.ctx.route.isReaderIdentityCurrent(),
          complete: (isCurrent: () => boolean): Promise<ReadingSessionChapter> =>
            this.progressGateway().loadChapter(this.ctx.route.bookId(), chapter.chapterIndex, isCurrent),
          boundaryMode: (): ReadingParagraphBoundaryMode =>
            readingParagraphBoundaryMode(this.ctx.route.sourceId(), this.ctx.route.bookKind()),
          admit: (completed: ReadingSessionChapter, _ranges, map: ReadingSurfaceLayoutMap): void => {
            this.ctx.shared.chapterWindow.admitNeighbour(completed);
            this.ctx.controllers.pagination.indexChapterImages(completed);
            void map;
          },
        }),
        postFrame: (run: () => void): void => {
          this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback(run));
        },
        reportWindowFailure: (error: Error): void => {
          hilog.warn(0x5244, 'Reader', 'Window expansion failed: %{public}s', errorMessageOf(error));
        },
      },
      {
        now: (): number => Date.now(),
        mark: (entryId: number, phase: string, status: string): void => {
          hilog.debug(0x5244, 'Reader', 'Startup entry=%{public}d phase=%{public}s status=%{public}s', entryId, phase, status);
        },
        phase: (phase: string, lifecycle: number, elapsedMs: number): void => {
          hilog.debug(0x5244, 'Reader', 'Reading mount phase=%{public}s lifecycle=%{public}d elapsed=%{public}d',
            phase, lifecycle, elapsedMs);
        },
        firstBuild: (outcome, elapsedMs: number): void => {
          hilog.debug(0x5244, 'Reader', 'First build=%{public}s elapsed=%{public}d', outcome, elapsedMs);
        },
      },
      {
        set: this.deadlineTimer.set,
        clear: this.deadlineTimer.clear,
        visibleBody: (): boolean => this.ctx.renderState.pageTurn.visibleFragments.length > 0,
        ready: (): boolean => this.readyState,
        activeSelection: (lifecycle: number, selection: number): boolean =>
          this.mountedState && lifecycle === this.lifecycleToken && selection === this.ctx.route.chapterSelectionToken(),
        completing: (): boolean => this.ctx.controllers.pagination.isMeasurementBusy(),
        restartMeasurement: (): void => {
          const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
          if (chapter !== undefined) {
            this.ctx.controllers.pagination.measureAndPublishFirstPage(
              chapter,
              this.ctx.controllers.pagination.visiblePageStartScalar(),
              0,
              this.ctx.route.chapterSelectionToken(),
              this.lifecycleToken,
            );
          }
        },
        fail: (error: Error, lifecycle: number): void => {
          this.onSessionFailure(error, lifecycle);
        },
      },
    );
  }

  // ---- Public accessors ----

  mounted(): boolean {
    return this.mountedState;
  }

  exiting(): boolean {
    return this.exitingState;
  }

  ready(): boolean {
    return this.readyState;
  }

  lifecycleGeneration(): number {
    return this.lifecycleToken;
  }

  activeChapterIndex(): number {
    return this.activeChapterIndexValue;
  }

  activeChapterTitle(): string {
    return this.activeChapterTitleValue;
  }

  chapterCount(): number {
    return Math.max(this.tocEntries.length, this.ctx.route.totalChapters());
  }

  catalogPending(): boolean {
    return this.catalogPendingState;
  }

  get entryCatalogPending(): boolean {
    return this.catalogPendingState;
  }

  get entryCatalogNavigation(): ReadingEntryNavigation | undefined {
    return this.catalogNavigationValue;
  }

  hydrateCatalog(): Promise<void> {
    return this.hydration.hydrateCatalog();
  }

  beginExit(): void {
    this.requestExit();
  }

  finishStartupTrace(lifecycle: number): void {
    this.hydration.finishTrace(lifecycle);
  }

  openDirectorySelection(request: ReaderDeferredChapterSelection, lifecycle: number, selection: number): void {
    if (!this.mountedState || lifecycle !== this.lifecycleToken || selection !== this.ctx.route.chapterSelectionToken()) {
      return;
    }
    this.ctx.controllers.pageTurn.invalidate(false);
    this.ctx.controllers.pagination.invalidateMeasurements();
    void this.loadAndPresentChapter(
      request.chapterIndex,
      request.chapterOffset,
      selection,
      lifecycle,
      request.positionContext,
    ).catch((error: Error): void => {
      hilog.error(0x5244, 'Reader', 'Directory selection open failed: %{public}s', errorMessageOf(error));
      this.onSessionFailure(error, lifecycle);
    });
  }

  async reopenRefreshedChapter(
    chapterIndex: number,
    offset: number,
    positionContext: RemoteReadingPositionContext | undefined,
  ): Promise<void> {
    if (!this.mountedState) return;
    this.ctx.controllers.pageTurn.invalidate(false);
    this.ctx.controllers.pagination.invalidateMeasurements();
    const selectionToken = this.ctx.route.advanceChapterSelectionToken();
    await this.loadAndPresentChapter(chapterIndex, offset, selectionToken, this.lifecycleToken, positionContext);
  }

  publishDirectoryFailure(code: string, message: string): void {
    this.ctx.renderState.session.loadingChapterIndex = undefined;
    this.ctx.renderState.session.phase = 'failed';
    this.ctx.renderState.overlay.failureCode = code;
    this.ctx.renderState.overlay.readerRecoveryView = {
      message,
      visible: true,
      canRetry: true,
      generation: this.ctx.renderState.overlay.readerRecoveryView.generation + 1,
    };
  }

  showDirectoryRecovery(message: string): void {
    this.ctx.renderState.overlay.readerRecoveryView = {
      message,
      visible: true,
      canRetry: true,
      generation: this.ctx.renderState.overlay.readerRecoveryView.generation + 1,
    };
  }

  isCurrentIdentity(sourceId: string, bookId: string): boolean {
    return this.ctx.route.sourceId() === sourceId && this.ctx.route.bookId() === bookId && this.ctx.route.isReaderIdentityCurrent();
  }

  progressGateway(): ReadingSessionGateway {
    if (this.gateway === undefined) {
      throw new Error('READER_SESSION_GATEWAY_NOT_READY');
    }
    return this.gateway;
  }

  hasGateway(): boolean {
    return this.gateway !== undefined;
  }

  chapterBookmarks(): LocalReadingBookmark[] {
    return this.chapterBookmarksCache;
  }

  chapterBookmarksFor(chapterIndex: number, sourceId: string, bookId: string): LocalReadingBookmark[] {
    return this.chapterBookmarksCache.filter((mark: LocalReadingBookmark): boolean =>
      mark.chapterIndex === chapterIndex &&
      (mark.positionScope === undefined ||
        (mark.positionScope.sourceId === sourceId && mark.positionScope.bookId === bookId)));
  }

  chapterBookmarksInRange(chapterIndex: number, startScalar: number, endScalar: number): LocalReadingBookmark[] {
    return this.chapterBookmarksCache.filter((mark: LocalReadingBookmark): boolean =>
      mark.chapterIndex === chapterIndex &&
      readerBookmarkPageStatus([mark], startScalar, endScalar,
        (candidate: LocalReadingBookmark): boolean => candidate.chapterIndex === chapterIndex) === 'bookmarked');
  }

  updateBookmarksCache(bookmarks: LocalReadingBookmark[]): void {
    this.chapterBookmarksCache = bookmarks.slice();
    this.ctx.controllers.pageTurn.onBookmarkDirectoryChanged();
  }

  // ---- Mount & Unmount ----

  mountSession(): void {
    this.lifecycleToken += 1;
    this.mountedState = true;
    this.exitingState = false;
    this.readyState = false;
    this.sessionOpenedAtMs = Date.now();
    this.ctx.renderState.session.mounted = true;
    this.ctx.renderState.session.exitRequested = false;
    this.ctx.renderState.session.phase = 'loading';
    this.ctx.renderState.overlay.readerRecoveryRequested = false;
    this.ctx.renderState.overlay.failureCode = '';
    this.ctx.renderState.overlay.readerRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };

    this.exitRegistrationCleanup = this.ctx.route.registerExit();
    this.ctx.controllers.pageChromeAndContinuous.startClock();
    this.ctx.controllers.viewportAndPrefs.syncViewportOnMount();
    this.ctx.controllers.auxiliarySession.prepareOnMount();

    const retained = this.ctx.route.entryPresentationProvider();
    this.entryPresentation = retained;
    this.startupTraceId += 1;
    this.hydration.beginMount(this.lifecycleToken, this.startupTraceId);

    const buildResult = this.tryRestorePersistedFirstFrame(this.lifecycleToken);
    if (buildResult === 'ready') {
      return;
    }
    void this.hydration.startAsyncEntry(this.lifecycleToken, this.initialChapterHost(this.lifecycleToken));
  }

  unmountSession(): void {
    this.mountedState = false;
    this.readyState = false;
    this.lifecycleToken += 1;
    this.ctx.renderState.session.mounted = false;
    this.hydration.retireMount();
    this.remoteSessionSubscription?.();
    this.remoteSessionSubscription = undefined;
    this.exitRegistrationCleanup?.();
    this.exitRegistrationCleanup = undefined;
    this.ctx.controllers.pageChromeAndContinuous.stopClock();
    this.ctx.controllers.pageTurn.dispose();
    this.ctx.controllers.pagination.dispose();
    this.ctx.controllers.playbackAndControl.dispose();
    this.ctx.controllers.viewportAndPrefs.dispose();
    this.ctx.controllers.auxiliarySession.dispose();
    this.ctx.shared.chapterWindow.clear();
    this.gateway = undefined;
  }

  onIdentityChanged(): void {
    if (!this.mountedState) return;
    this.ctx.controllers.pageTurn.invalidate(false);
    this.ctx.controllers.pagination.reset();
    this.ctx.controllers.pageChromeAndContinuous.resetContinuousState();
    this.ctx.shared.chapterWindow.clear();
    this.ctx.shared.exitProgress.resetProgress();
    this.gateway = undefined;
    this.readyState = false;
    this.lifecycleToken += 1;
    this.ctx.renderState.session.phase = 'loading';
    this.hydration.beginMount(this.lifecycleToken, ++this.startupTraceId);
    void this.hydration.startAsyncEntry(this.lifecycleToken, this.initialChapterHost(this.lifecycleToken));
  }

  onCatalogChanged(): void {
    if (!this.mountedState) return;
    const entries = this.ctx.route.directoryEntries();
    if (entries.length === 0) return;
    const current = this.ctx.controllers.pagination.currentChapterMaybe();
    if (current === undefined) {
      this.admitTocEntries(entries);
      return;
    }
    const remoteSession = this.ctx.route.remoteSession();
    if (remoteSession === undefined) {
      this.admitTocEntries(entries);
      return;
    }
    admitObservedReadingCatalog(
      remoteSession,
      this.gateway?.remoteSession(),
      current,
      this.ctx.route.sourceId(),
      this.ctx.route.bookId(),
      this.ctx.shared.chapterWindow,
      {
        catalogPending: (): boolean => this.catalogPendingState,
        currentToc: (): LocalReadingTocEntry[] => this.tocEntries,
        protectedWindow: (): ReadingCatalogProtectedWindow => ({
          bodies: [current],
          discardUnprotectedPreparations: (): void => {
            this.ctx.controllers.pageTurn.invalidate(true, true, true);
          },
        }),
        admitSession: (): boolean => this.mountedState && this.ctx.route.isReaderIdentityCurrent(),
        beginCatalogUpdate: (): void => {
          this.catalogPendingState = false;
          this.catalogNavigationValue = undefined;
        },
        installCatalog: (newEntries: LocalReadingTocEntry[], cur: ReadingSessionChapter): void => {
          this.admitTocEntries(newEntries);
          this.ctx.shared.chapterWindow.configure(this.ctx.route.sourceId(), this.ctx.route.bookId(), this.chapterOrder());
          this.ctx.shared.chapterWindow.setCurrent(cur);
        },
        afterAdmitted: (): void => {
          this.ctx.controllers.pageTurn.drainPreparation();
          this.ctx.controllers.pageTurn.drain();
        },
      },
    );
  }

  onRequestedChapterChanged(): void {
    if (!this.mountedState) return;
    const requested = this.ctx.route.requestedChapterIndex();
    if (requested === undefined) return;
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.ctx.controllers.pageTurn.deferRequestedChapter();
      return;
    }
    this.openChapterByIndex(requested, 0, 'toc');
  }

  onRequestedBookmarkAnchorChanged(): void {
    if (!this.mountedState) return;
    const anchor = this.ctx.route.requestedBookmarkAnchor();
    if (anchor === undefined || anchor === this.lastRequestedBookmark) return;
    this.lastRequestedBookmark = anchor;
    this.openChapterByIndex(anchor.chapterIndex, anchor.chapterOffset, 'bookmark');
  }

  retryLoad(): void {
    if (!this.mountedState) return;
    this.ctx.renderState.overlay.failureCode = '';
    this.ctx.renderState.overlay.readerRecoveryRequested = false;
    this.ctx.renderState.overlay.readerRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
    this.ctx.renderState.session.phase = 'loading';
    this.lifecycleToken += 1;
    this.hydration.beginMount(this.lifecycleToken, ++this.startupTraceId);
    void this.hydration.startAsyncEntry(this.lifecycleToken, this.initialChapterHost(this.lifecycleToken));
  }

  reloadCurrentChapter(_reason: string): void {
    const chapterIndex = Math.max(0, this.activeChapterIndexValue);
    this.openChapterByIndex(chapterIndex, this.ctx.controllers.pagination.visiblePageStartScalar(), 'reload');
  }

  requestChapterReloadForExpansion(chapterIndex: number): void {
    this.openChapterByIndex(chapterIndex, this.ctx.controllers.pagination.visiblePageStartScalar(), 'expand');
  }

  // ---- Initial hydration host & persisted entry ----

  private tryRestorePersistedFirstFrame(lifecycle: number): string {
    const appearanceReady = true;
    const settingsReady = true;
    const width = this.ctx.controllers.viewportAndPrefs.viewportWidth();
    const height = this.ctx.controllers.viewportAndPrefs.viewportHeight();
    const read: () => ReadingFirstFrameRead = () => ({
      sourceId: this.ctx.route.sourceId(),
      bookId: this.ctx.route.bookId(),
      requestedChapter: this.ctx.route.requestedChapterIndex(),
      bookmark: this.ctx.route.requestedBookmarkAnchor(),
      pendingProgress: this.lastRestoredProgress,
      navigationMode: this.ctx.controllers.viewportAndPrefs.settingsSnapshot().navigationMode,
      isCurrent: (): boolean => this.mountedState && lifecycle === this.lifecycleToken && this.ctx.route.isReaderIdentityCurrent(),
      windowIsCurrent: (): boolean => this.mountedState && lifecycle === this.lifecycleToken,
      read: (chapterIndex, isCurrent, context) => readPreparedReadingEntrySnapshot(
        this.ctx.shared.replaceRuntime as ReadingGatewayRuntime,
        this.ctx.route.sourceId(),
        this.ctx.route.bookId(),
        chapterIndex,
        isCurrent,
        readingParagraphBoundaryMode(this.ctx.route.sourceId(), this.ctx.route.bookKind()),
        context,
      ),
      install: (_snapshot: ReadingEntrySnapshot): boolean => true,
      publish: (entry): void => {
        this.admitTocEntries(entry.entries);
        this.ctx.shared.chapterWindow.configure(this.ctx.route.sourceId(), this.ctx.route.bookId(), this.chapterOrder());
        this.ctx.shared.chapterWindow.setCurrent(entry.snapshot.chapter);
        this.activeChapterIndexValue = entry.snapshot.chapter.chapterIndex;
        this.activeChapterTitleValue = entry.snapshot.chapter.chapterTitle;
        this.ctx.renderState.chrome.chapterTitle = entry.snapshot.chapter.chapterTitle;
      },
      measure: (): 'ready' | 'deferred' | 'failed' => {
        const chapter = this.ctx.shared.chapterWindow.get(this.activeChapterIndexValue);
        if (chapter === undefined) return 'failed';
        this.ctx.controllers.pagination.measureAndPublishFirstPage(
          chapter,
          0,
          0,
          this.ctx.route.advanceChapterSelectionToken(),
          lifecycle,
        );
        return 'ready';
      },
      fail: (error: Error): void => this.onSessionFailure(error, lifecycle),
    });
    return this.hydration.restoreFirstFrame(lifecycle, {
      appearanceReady,
      settingsReady,
      viewportReady: width > 0 && height > 0,
      fontReady: (): boolean => true,
      sourceSwitchPending: (this.ctx.route.sourceSwitchTransactionId()?.length ?? 0) > 0,
      supportsPreparedEntry: (): boolean => this.entryPresentation !== undefined,
      screenDirection: width >= height ? 'landscape' : 'portrait',
      width,
      height,
    }, read);
  }

  private initialChapterHost(lifecycleToken: number): ReadingInitialChapterPorts {
    return {
      selection: {
        token: (): number => this.ctx.route.chapterSelectionToken(),
        isActive: (lc: number, sel: number): boolean =>
          this.mountedState && lc === this.lifecycleToken && sel === this.ctx.route.chapterSelectionToken(),
        hasFailed: (): boolean => this.ctx.renderState.session.phase === 'failed',
        target: (): InitialReadingSelection => ({
          chapterIndex: this.ctx.route.requestedChapterIndex(),
          bookmark: this.ctx.route.requestedBookmarkAnchor(),
        }),
        positionContext: (bookmark: ReaderBookmarkAnchorRequest): RemoteReadingPositionContext | undefined =>
          this.ctx.route.positionContextForScope(bookmark.positionScope, bookmark.chapterIndex, bookmark.chapterOffset, bookmark.directoryTargetProof),
      },
      session: {
        bookId: (): string => this.ctx.route.bookId(),
        isLocal: (): boolean => this.ctx.route.sourceId() === this.ctx.localSourceId,
        sourceSwitchRequested: (): boolean => (this.ctx.route.sourceSwitchTransactionId()?.length ?? 0) > 0,
        hasPendingSourceSwitch: (): boolean => this.gateway?.hasPendingSourceSwitch() ?? false,
        remoteSession: (): RemoteReadingSession | undefined => this.ctx.route.remoteSession(),
        activeGateway: () => this.progressGateway(),
        ensureSession: async (lc: number, _sel: number, _discardPrepared?: boolean): Promise<void> => {
          if (this.gateway !== undefined || !this.mountedState || lc !== this.lifecycleToken) return;
          const runtime: ReadingGatewayRuntime = this.ctx.shared.replaceRuntime as ReadingGatewayRuntime;
          const opened = await ReadingSessionGateway.open({
            sourceId: this.ctx.route.sourceId(),
            bookId: this.ctx.route.bookId(),
            remoteSession: this.ctx.route.remoteSession(),
            remoteBookSeed: this.ctx.route.remoteBookSeed(),
            sourceSwitchTransactionId: this.ctx.route.sourceSwitchTransactionId(),
            isCurrent: (): boolean => this.mountedState && lc === this.lifecycleToken && this.ctx.route.isReaderIdentityCurrent(),
            resolveSourceSwitchTransactionId: (sourceId: string, bookId: string): Promise<string | undefined> =>
              this.ctx.route.resolveSourceSwitchTransactionId(sourceId, bookId),
            onRemoteSessionReady: (session: RemoteReadingSession): void => this.ctx.route.onRemoteSessionReady(session),
          }, runtime);
          if (!this.mountedState || lc !== this.lifecycleToken || opened === undefined) return;
          this.gateway = opened;
          this.remoteSessionSubscription?.();
          this.remoteSessionSubscription = opened.observeRemoteSession((session: RemoteReadingSession): void => {
            this.ctx.route.onRemoteSessionReady(session);
          });
        },
        retirePreparedSession: (): void => {},
        waitForContentIdle: async (): Promise<void> => {},
      },
      layout: {
        loadAppearance: async (_lc: number): Promise<void> => {
          await this.ctx.controllers.viewportAndPrefs.ensureAppearanceLoaded();
        },
        loadSettings: async (_lc: number): Promise<void> => {
          await this.ctx.controllers.viewportAndPrefs.ensureSettingsLoaded();
        },
        paragraphBoundaryMode: (): ReadingParagraphBoundaryMode =>
          readingParagraphBoundaryMode(this.ctx.route.sourceId(), this.ctx.route.bookKind()),
        startTrace: (lc: number): void => this.hydration.startTrace(lc),
        trace: (phase: string, lc: number): void => this.hydration.trace(lc, phase),
      },
      catalog: {
        preparedEntry: () => undefined,
        discardPreparedEntry: (): void => {},
        clearChapterWindow: (): void => this.ctx.shared.chapterWindow.clear(),
        loadToc: (isCurrent: () => boolean): Promise<LocalReadingToc> =>
          this.progressGateway().loadToc(this.ctx.route.bookId(), isCurrent),
        admitFullToc: (entries: LocalReadingTocEntry[]): void => this.admitTocEntries(entries),
        admitSnapshotToc: (snapshot: InitialReadingSnapshot): boolean => {
          this.catalogNavigationValue = snapshot.navigation;
          const entries = readingEntryToc(snapshot as ReadingEntrySnapshot);
          if (entries.length === 0) return false;
          this.admitTocEntries(entries);
          return true;
        },
        configureChapterWindow: (): void => {
          this.ctx.shared.chapterWindow.configure(this.ctx.route.sourceId(), this.ctx.route.bookId(), this.chapterOrder());
        },
        readableToc: (): LocalReadingTocEntry[] => this.tocEntries,
        requireKnownChapter: (chapterIndex: number | undefined): number => {
          if (chapterIndex !== undefined && chapterIndex >= 0) return chapterIndex;
          return this.tocEntries.length > 0 ? this.tocEntries[0].index : 0;
        },
      },
      opening: {
        restoreProgress: (progress: LocalReadingProgressState | undefined): void => {
          this.lastRestoredProgress = progress;
        },
        openInitialChapter: (request: InitialReadingOpenRequest): Promise<void> =>
          this.openInitialChapter(request, lifecycleToken),
        fail: (error: Error, lc: number): void => this.onSessionFailure(error, lc),
      },
    };
  }

  private async openInitialChapter(request: InitialReadingOpenRequest, lifecycleToken: number): Promise<void> {
    await request.layoutReady;
    if (!this.mountedState || lifecycleToken !== this.lifecycleToken) return;
    await this.loadAndPresentChapter(
      request.chapterIndex,
      request.offset ?? 0,
      request.selectionToken,
      lifecycleToken,
      request.positionContext,
    );
  }

  // ---- Chapter acquisition & navigation ----

  openTocItem(index: number): void {
    this.openChapterByIndex(index, 0, 'toc');
  }

  nextChapter(): void {
    const next = this.ctx.shared.chapterWindow.adjacentChapterIndex(this.activeChapterIndexValue, 1);
    if (next !== undefined) this.openChapterByIndex(next, 0, 'next-chapter');
  }

  previousChapter(): void {
    const prev = this.ctx.shared.chapterWindow.adjacentChapterIndex(this.activeChapterIndexValue, -1);
    if (prev !== undefined) this.openChapterByIndex(prev, 0, 'prev-chapter');
  }

  openChapterByIndex(chapterIndex: number, offset: number = 0, source: string = 'navigation'): void {
    if (!this.mountedState) return;
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      const deferred = new ReaderDeferredChapterSelection(
        chapterIndex,
        offset,
        offset <= 0,
        true,
        undefined,
        this.ctx.renderState.chrome.controlOpenRevision,
        true,
        false,
        this.ctx.route.positionContextForScope(undefined, chapterIndex, offset),
      );
      this.ctx.controllers.pageTurn.deferChapterSelection(deferred);
      return;
    }
    this.ctx.controllers.pageTurn.invalidate(false);
    this.ctx.controllers.pagination.invalidateMeasurements();
    const selectionToken = this.ctx.route.advanceChapterSelectionToken();
    const positionContext = this.ctx.route.positionContextForScope(undefined, chapterIndex, offset);
    void this.loadAndPresentChapter(chapterIndex, offset, selectionToken, this.lifecycleToken, positionContext)
      .catch((error: Error): void => {
        hilog.error(0x5244, 'Reader', 'Open chapter(%{public}s) failed: %{public}s', source, errorMessageOf(error));
        this.onSessionFailure(error, this.lifecycleToken);
      });
  }

  applyDeferredChapterSelection(selection: ReaderDeferredChapterSelection): void {
    this.openChapterByIndex(selection.chapterIndex, selection.chapterOffset, 'deferred');
  }

  loadChapterForPreparation(
    chapterIndex: number,
    selectionToken: number,
    lifecycleToken: number,
    onLoaded: (chapter: ReadingSessionChapter) => void,
    onError: (error: Error) => void,
  ): void {
    const cached = this.ctx.shared.chapterWindow.get(chapterIndex);
    if (cached !== undefined) {
      onLoaded(cached);
      return;
    }
    const isCurrent = (): boolean =>
      this.mountedState &&
      lifecycleToken === this.lifecycleToken &&
      selectionToken === this.ctx.route.chapterSelectionToken() &&
      this.ctx.route.isReaderIdentityCurrent();
    void this.progressGateway().loadChapter(this.ctx.route.bookId(), chapterIndex, isCurrent)
      .then((chapter: ReadingSessionChapter): void => {
        if (!isCurrent()) return;
        this.ctx.shared.chapterWindow.admitNeighbour(chapter);
        onLoaded(chapter);
      })
      .catch((error: Error): void => {
        if (isCurrent()) onError(error);
      });
  }

  private async loadAndPresentChapter(
    chapterIndex: number,
    requestedOffset: number,
    selectionToken: number,
    lifecycleToken: number,
    positionContext?: RemoteReadingPositionContext,
  ): Promise<void> {
    this.ctx.renderState.session.loadingChapterIndex = chapterIndex;
    const isCurrent = (): boolean =>
      this.mountedState &&
      lifecycleToken === this.lifecycleToken &&
      selectionToken === this.ctx.route.chapterSelectionToken() &&
      this.ctx.route.isReaderIdentityCurrent();
    const restored = this.lastRestoredProgress?.kind === 'restored' ? this.lastRestoredProgress.progress : undefined;
    let offset = requestedOffset;
    await prepareReadingChapterOpening(
      {
        chapterIndex,
        refreshContent: false,
        restored,
        explicitContext: positionContext,
        prepared: undefined,
        layoutReady: undefined,
      },
      this.ctx.shared.chapterWindow,
      {
        isCurrent,
        contentCurrent: (): boolean => true,
        restartPreparedEntry: async (): Promise<void> => {},
      },
      {
        loadChapter: (ctx: RemoteReadingPositionContext | undefined): Promise<ReadingSessionChapter> =>
          this.progressGateway().loadChapter(this.ctx.route.bookId(), chapterIndex, isCurrent, false, ctx),
        boundaryMode: (): ReadingParagraphBoundaryMode =>
          readingParagraphBoundaryMode(this.ctx.route.sourceId(), this.ctx.route.bookKind()),
        confirmContentMetrics: async (): Promise<boolean> => isCurrent(),
        applyPosition: (update: ReadingChapterPositionUpdate): void => {
          if (update.kind === 'requested') offset = update.offset;
          else this.lastRestoredProgress = update.progress;
        },
        admit: (chapter: ReadingSessionChapter, projection: ReadingChapterMeasurementProjection): void => {
          if (!isCurrent()) return;
          this.ctx.shared.chapterWindow.setCurrent(chapter);
          this.activeChapterIndexValue = chapter.chapterIndex;
          this.activeChapterTitleValue = chapter.chapterTitle;
          this.ctx.renderState.session.loadingChapterIndex = undefined;
          const anchor = resolveReadingChapterOpeningAnchor(chapter, projection.map, this.lastRestoredProgress, offset);
          this.ctx.controllers.pagination.measureAndPublishFirstPage(
            chapter,
            anchor.offset,
            anchor.progress,
            selectionToken,
            lifecycleToken,
          );
        },
        fail: async (error: Error): Promise<void> => {
          this.onSessionFailure(error, lifecycleToken);
        },
      },
    );
  }

  scheduleCatalog(): void {
    if (this.catalogPendingState || !this.mountedState) return;
    this.catalogPendingState = true;
    this.ctx.renderState.session.entryCatalogLoading = true;
    this.hydration.scheduleCatalog();
  }

  private admitTocEntries(entries: LocalReadingTocEntry[]): void {
    this.tocEntries = entries.slice();
    this.ctx.renderState.chrome.tocEntries = this.tocEntries;
    this.ctx.route.onDirectoryProjectionChanged(this.tocEntries);
    this.ctx.renderState.chrome.controlDirectoryEntriesRevision += 1;
  }

  private chapterOrder(): number[] {
    return this.tocEntries.map((entry: LocalReadingTocEntry): number => entry.index);
  }

  // ---- Readiness, commits & progress tracking ----

  markReadingReady(chapter: ReadingSessionChapter, _scalar: number): void {
    this.activeChapterIndexValue = chapter.chapterIndex;
    this.activeChapterTitleValue = chapter.chapterTitle;
    this.readyState = true;
    this.ctx.renderState.session.phase = 'ready';
    this.hydration.cancelReadyDeadline();
    this.hydration.finishTrace(this.lifecycleToken);
    this.ctx.route.onReadingReady(chapter.chapterIndex);
    this.ctx.route.onChapterCommitted(chapter.chapterIndex, chapter.chapterTitle);
    this.ctx.controllers.pageTurn.recoverIfIdle();
  }

  afterPageCommitted(chapterIndex: number, chapterTitle: string): void {
    this.activeChapterIndexValue = chapterIndex;
    this.activeChapterTitleValue = chapterTitle;
    this.ctx.route.onChapterCommitted(chapterIndex, chapterTitle);
  }

  recordCommittedProgress(stored: LocalReadingProgress): void {
    const identity: ReadingProgressIdentity = {
      sourceId: this.ctx.route.sourceId(),
      bookId: this.ctx.route.bookId(),
    };
    this.ctx.shared.exitProgress.admitCommitted(
      identity,
      stored,
      (): void => {},
      (commit: ReadingCommit): void => {
        this.ctx.route.onReadingCommitted(commit);
      },
    );
  }

  commitCurrentProgress(chapter: ReadingSessionChapter, scalar: number): void {
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    const appearance = this.ctx.controllers.viewportAndPrefs.appearanceSnapshot();
    const coreLayout: CoreReadingLayout = createCoreReadingLayout(
      layout.viewportWidth,
      layout.viewportHeight,
      appearance.fontSize,
      appearance.lineHeightMultiplier,
    );
    const map = readingChapterLayoutMap(chapter);
    const count = Math.max(1, map.scalarCount());
    const anchor = new CoreReadingAnchor(chapter.chapterIndex, scalar, Math.max(0, Math.min(1, scalar / count)));
    const intent: ReaderProgressProducerIntent = this.ctx.shared.exitProgress.intent(
      chapter,
      anchor,
      coreLayout,
      () => ({ sourceId: this.ctx.route.sourceId(), bookId: this.ctx.route.bookId() }),
      () => this.progressGateway(),
      (): boolean => this.mountedState,
      (): boolean => this.mountedState && this.ctx.route.isReaderIdentityCurrent(),
      (stored: LocalReadingProgress): void => this.recordCommittedProgress(stored),
    );
    void this.ctx.shared.progressProducers.commitVisible(intent).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Visible progress commit warning: %{public}s', errorMessageOf(error));
    });
  }

  handoffPendingProgress(): void {
    this.gateway?.handoffPendingProgress();
  }

  // ---- Exit & error recovery ----

  requestExit(): void {
    this.ctx.shared.exitProgress.beginExit({
      isActive: (): boolean => this.mountedState && !this.exitingState,
      isMounted: (): boolean => this.mountedState,
      cancelRapidInput: (): void => this.ctx.controllers.pageTurn.cancelPreparationRetry(),
      unknownTurnWrite: (): boolean => this.ctx.controllers.pageTurn.progressInFlight(),
      handoffTurnWrite: (): void => this.handoffPendingProgress(),
      deferExit: (pending: boolean): void => this.ctx.controllers.pageTurn.deferExit(pending),
      releaseTurnRecoveryInput: (): void => this.ctx.controllers.pageTurn.releaseRecoveryInput(),
      inputPhase: () => this.ctx.controllers.pageTurn.inputPhase(),
      cancelTracking: (): boolean => {
        this.ctx.controllers.pageTurn.invalidate(false);
        return this.ctx.controllers.pageTurn.inputPhase() !== 'idle';
      },
      retireBookmarkGesture: (): boolean => {
        this.ctx.controllers.pageTurn.retireBookmark();
        return false;
      },
      rollbackUncommittedTurn: (): boolean => this.ctx.controllers.pageTurn.rollbackUncommittedBookTurnSettlement(),
      markRequested: (): void => {
        this.exitingState = true;
        this.ctx.renderState.session.exitRequested = true;
      },
      observePrefetch: (): void => this.ctx.controllers.playbackAndControl.observePrefetchActivity(),
      retireInputEffects: (): void => {
        this.ctx.controllers.pageTurn.retirePointer();
        this.ctx.controllers.auxiliarySession.cancelLaunch();
      },
      handoffDuration: (): void => {
        this.ctx.shared.readingRecordHost.retire();
      },
      speech: () => this.ctx.controllers.playbackAndControl.captureExitSpeech(),
      handoffProgress: (spoken): void => {
        if (this.gateway === undefined) return;
        const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
        const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
        const appearance = this.ctx.controllers.viewportAndPrefs.appearanceSnapshot();
        const coreLayout = createCoreReadingLayout(
          layout.viewportWidth,
          layout.viewportHeight,
          appearance.fontSize,
          appearance.lineHeightMultiplier,
        );
        this.ctx.shared.exitProgress.handoff(this.gateway, spoken, () => {
          if (chapter === undefined) return undefined;
          return {
            chapter,
            identity: { sourceId: this.ctx.route.sourceId(), bookId: this.ctx.route.bookId() },
            continuous: this.ctx.controllers.pageChromeAndContinuous.continuousActive(),
            ttsOwnsPosition: (): boolean => this.ctx.controllers.playbackAndControl.ttsFollowActive(),
            visibleCurrent: (): boolean => this.ctx.controllers.pagination.hasPages(),
            visibleScalar: (): number => this.ctx.controllers.pagination.visiblePageStartScalar(),
            continuousScalar: (): number => this.ctx.controllers.pageChromeAndContinuous.continuousVisibleScalar(),
            scalarCount: (): number => readingChapterLayoutMap(chapter).scalarCount(),
            layout: (): CoreReadingLayout => coreLayout,
          };
        });
      },
      retainEntry: (): void => {
        const page = this.ctx.controllers.pagination.currentReadingPageMaybe();
        const context = this.ctx.controllers.pagination.currentMaterializedContext();
        const committed = this.ctx.shared.exitProgress.committed;
        if (page === undefined || context === undefined || committed === undefined || this.gateway === undefined) return;
        const owner: ReaderRuntimeOwner = this.ctx.shared.replaceRuntime;
        const signature = this.ctx.controllers.viewportAndPrefs.paginationLayoutSignature();
        const appearance = this.ctx.controllers.viewportAndPrefs.appearanceSnapshot();
        const settings = this.ctx.controllers.viewportAndPrefs.settingsSnapshot();
        const retained = new ReaderRetainedPageInput(
          owner,
          readingEntryHandoff(owner),
          page,
          context.chapter,
          committed,
          this.gateway,
          this.ctx.route.sourceId(),
          this.ctx.route.bookId(),
          this.tocEntries,
          context.paragraphRanges.length,
          (): ReaderMaterializedChapterContext => this.ctx.controllers.pagination.captureMaterializedChapterContext(),
          (key): boolean => key.layoutSignature === signature,
          (): string => `${appearance.activeTheme}:${appearance.fontSize}:${appearance.lineHeightMultiplier}`,
          (): string => `${settings.navigationMode}:${readerPageTurnStyle(settings)}`,
          (): string => signature,
          (): number => this.ctx.route.uiContext().px2vp(1),
          undefined,
          this.catalogPendingState,
        );
        retainConfirmedReadingPage(retained);
      },
      exit: (): void => this.ctx.route.onExit(),
      reportFailure: (phase, error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Exit phase=%{public}s warning: %{public}s', phase, errorMessageOf(error));
      },
    });
  }

  onMeasurementFailed(error: Error): void {
    this.onSessionFailure(error, this.lifecycleToken);
  }

  private onSessionFailure(error: Error, lifecycle: number): void {
    if (!this.mountedState || lifecycle !== this.lifecycleToken) return;
    const message = errorMessageOf(error);
    hilog.warn(0x5244, 'Reader', 'Reading startup failure trace=%{public}d message=%{public}s', this.startupTraceId, message);
    this.ctx.renderState.session.loadingChapterIndex = undefined;
    this.ctx.renderState.session.phase = 'failed';
    this.ctx.renderState.overlay.failureCode = message;
    this.ctx.renderState.overlay.readerRecoveryView = {
      message,
      visible: true,
      canRetry: true,
      generation: this.ctx.renderState.overlay.readerRecoveryView.generation + 1,
    };
    this.ctx.route.onReadingFailure(
      this.ctx.route.sourceId(),
      this.ctx.route.bookId(),
      message,
      remoteReadingFailureKindOf(error),
    );
  }

  runProgressRecovery(): void {
    void recoverReadingProgress(this.ctx.shared.replaceRuntime as ReadingGatewayRuntime).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Progress recovery warning: %{public}s', errorMessageOf(error));
    });
  }

  handleDirectoryOpenNavigation(): void {
    if (!this.mountedState || this.gateway === undefined) return;
  }
}
