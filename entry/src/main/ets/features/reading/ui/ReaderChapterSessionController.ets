import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type {
  LocalReadingContentMetrics,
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
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { RemoteReadingPositionContext, RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { readerPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import {
  readerBookmarkPageStatus,
  type ReaderBookmarkAnchorRequest,
} from '../presentation/ReaderBookmarkProjection';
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
import type { ReaderTtsFollowLease } from '../presentation/ReaderReadingFollowTypes';
import { readingChapterWindowOrder, type ReadingSessionChapter } from '../application/ReadingChapterWindow';
import { validateContentMetricsAgainstToc, LocalReadingContentMetricIndex } from '../application/LocalReadingWholeBookProgress';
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
import { CoreReadingAnchor, createCoreReadingLayout, type CoreReadingLayout, type ParagraphRange } from '../application/ReadingMeasurementFacts';
import type { ReadingChapterMeasurementProjection } from '../application/ReadingMeasurementPipeline';
import { readingParagraphBoundaryMode, type ReadingParagraphBoundaryMode } from '../application/ReadingParagraphProjection';
import type { ReaderProgressProducerIntent, ReadingProgressIdentity } from '../application/ReadingProgressCoordinator';
import type { ReaderTtsProgressCommit } from '../application/ReaderTtsSessionCoordinator';
import { ReadingSessionGateway, recoverReadingProgress, type ReadingSessionSource } from '../application/ReadingSessionGateway';
import { readingChapterLayoutMap, type ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import type { ReadingGatewayRuntime } from '../application/ReadingGatewayRuntime';
import { remoteReadingFailureKindOf } from '../../../common/reading/RemoteContentAdmission';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import { readerRenderStageKind } from './ReaderPageGestureState';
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
  private gatewayIdentity: ReadingProgressIdentity | undefined = undefined;
  private mountedState: boolean = false;
  private exitingState: boolean = false;
  private readyState: boolean = false;
  private lifecycleToken: number = 0;
  private startupTraceId: number = 0;
  private catalogPendingState: boolean = false;
  private resumeOnlyChapterIndex: number | undefined = undefined;
  private readonly contentMetricIndex: LocalReadingContentMetricIndex = new LocalReadingContentMetricIndex();
  private continuousEntryChapter: ReadingSessionChapter | undefined = undefined;
  private continuousEntryScalar: number = 0;
  private tocEntries: LocalReadingTocEntry[] = [];
  private activeChapterIndexValue: number = -1;
  private activeChapterTitleValue: string = '';
  private lastRestoredProgress: LocalReadingProgressState | undefined = undefined;
  private suppressInitialUnverifiedPersist: boolean = false;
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
          currentChapter: (): ReadingSessionChapter | undefined => this.ctx.renderState.published.currentChapter,
          resumeOnlyChapterIndex: (): number | undefined => this.resumeOnlyChapterIndex,
          installCatalog: (entries: LocalReadingTocEntry[], current: ReadingSessionChapter): void => {
            this.admitTocEntries(entries);
            this.ctx.shared.chapterWindow.configure(
              this.ctx.route.sourceId(),
              this.ctx.route.bookId(),
              this.chapterOrder(), this.resumeOnlyChapterIndex,
            );
            this.ctx.shared.chapterWindow.setCurrent(current);
          },
          afterAdmitted: (_entries: LocalReadingTocEntry[]): void => {
            this.ctx.controllers.pageTurn.drainPreparation();
            this.loadVisibleContentMetrics();
          },
          fail: (isCurrent: () => boolean): void => {
            if (!isCurrent()) return;
            this.ctx.renderState.session.entryCatalogLoading = false;
            this.ctx.renderState.session.entryCatalogLoadFailed = true;
            this.ctx.controllers.playbackAndControl.autoPageCoordinator.catalogLoadFailed();
          },
          finish: (): void => {
            this.catalogPendingState = false;
            this.ctx.renderState.session.entryCatalogLoading = false;
            this.loadVisibleContentMetrics();
          },
          resumePaging: (): void => {
            const pageTurn = this.ctx.controllers.pageTurn;
            pageTurn.drain();
            pageTurn.drainPreparation();
            pageTurn.resumePendingPlayback();
          },
          reportDeferredFailure: (error: Error): void => {
            hilog.warn(0x5244, 'Reader', 'Catalog acquisition deferred failure: %{public}s', errorMessageOf(error));
          },
        },
        captureWindowSelection: (chapter: ReadingSessionChapter): (() => boolean) => this.captureWindowSelection(chapter),
        captureWindowRequest: (chapter: ReadingSessionChapter, lane) => {
          const gateway = this.progressGateway();
          const selected = this.captureWindowSelection(chapter);
          const contentCurrent = gateway.captureEntryContentValidity();
          return {
            isCurrent: (): boolean => selected() && gateway === this.gateway && contentCurrent(),
            complete: (isCurrent: () => boolean): Promise<ReadingSessionChapter> =>
              gateway.completeEntryChapter(chapter, isCurrent, lane),
            boundaryMode: (): ReadingParagraphBoundaryMode =>
              readingParagraphBoundaryMode(chapter.sourceId, this.ctx.route.bookKind()),
            admit: (completed: ReadingSessionChapter, ranges: ParagraphRange[], map: ReadingSurfaceLayoutMap): void => {
              if (!this.ctx.controllers.pagination.admitExpandedEntryWindow(chapter, completed, ranges, map)) return;
              this.ctx.shared.chapterWindow.setCurrent(completed);
              if ((readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous')) {
                this.ctx.controllers.pageChromeAndContinuous.rebuildContinuousFragments(true);
              }
              this.ctx.controllers.pageTurn.drainPreparation();
              this.ctx.controllers.pageTurn.drain();
              this.ctx.controllers.playbackAndControl.resumeAutomatic();
            },
          };
        },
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
          const chapter = this.ctx.renderState.published.currentChapter;
          if (chapter !== undefined) {
            this.ctx.controllers.pagination.measureAndPublishFirstPage(
              chapter,
              (this.ctx.renderState.published.currentPage?.startScalar ?? 0),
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

  private syncPublishedLifecycle(): void {
    const published = this.ctx.renderState.published;
    published.mounted = this.mountedState;
    published.exiting = this.exitingState;
    published.ready = this.readyState;
    published.lifecycleGeneration = this.lifecycleToken;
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

  hydrateCatalogIfPending(): Promise<void> | undefined {
    return this.catalogPendingState ? this.hydrateCatalog() : undefined;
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
      request.refreshContent,
      undefined,
      request.requestedProgress,
    ).catch((error: Error): void => {
      hilog.error(0x5244, 'Reader', 'Directory selection open failed: %{public}s', errorMessageOf(error));
      const err = error instanceof Error ? error : new Error(errorMessageOf(error));
      if (this.ctx.shared.directoryOps.selection.ticket?.selectionToken === selection) {
        this.ctx.shared.directoryOps.selection.recover(err, lifecycle);
      } else {
        this.onSessionFailure(err, lifecycle);
      }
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

  matchesDirectoryTarget(chapterIndex: number, proof: ReaderDirectoryTargetProof): boolean {
    return proof.sourceId === this.ctx.route.sourceId() &&
      proof.bookId === this.ctx.route.bookId() &&
      proof.chapterIndex === chapterIndex;
  }

  retireDirectoryProof(): void {
    this.ctx.shared.directoryJumpProof.clear();
  }

  refreshCurrentChapter(): void {
    const chapter = this.ctx.renderState.published.currentChapter;
    if (!this.mountedState || chapter === undefined || this.ctx.renderState.pageTurn.pageTurnSettlementActive) return;
    const chrome = this.ctx.controllers.pageChromeAndContinuous;
    const offset = chrome.continuousActive() ? chrome.continuousVisibleScalar() :
      (this.ctx.renderState.published.currentPage?.startScalar ?? 0);
    this.playbackController().autoPageCoordinator.pause('touch');
    const scope: RemoteReadingPositionScope | undefined = chapter.bodyVersion === undefined ||
      chapter.processingVersion === undefined ? undefined : {
      sourceId: chapter.sourceId, bookId: chapter.bookId, chapterIndex: chapter.chapterIndex,
      bodyVersion: chapter.bodyVersion, processingVersion: chapter.processingVersion,
    };
    const context = this.ctx.route.positionContextForScope(scope, chapter.chapterIndex, offset, chapter.directoryTargetProof);
    this.ctx.shared.directoryOps.selectAnchor(
      chapter.chapterIndex,
      offset,
      false,
      true,
      undefined,
      this.ctx.renderState.chrome.controlOpenRevision,
      false,
      true,
      context,
    );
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

  private playbackController() {
    return this.ctx.controllers.playbackAndControl;
  }

  gatewayOrUndefined(): ReadingSessionGateway | undefined {
    return this.gateway;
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
    this.ctx.controllers.pageTurn.mount();
    this.lifecycleToken += 1;
    this.mountedState = true;
    this.exitingState = false;
    this.suppressInitialUnverifiedPersist = false;
    this.ctx.shared.exitProgress.resetExitDelivery();
    this.readyState = false;
    this.sessionOpenedAtMs = Date.now();
    this.ctx.renderState.session.mounted = true;
    this.ctx.renderState.session.exitRequested = false;
    this.ctx.renderState.session.phase = 'loading';
    this.syncPublishedLifecycle();
    this.ctx.renderState.overlay.readerRecoveryRequested = false;
    this.ctx.renderState.overlay.failureCode = '';
    this.ctx.renderState.overlay.readerRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };

    this.exitRegistrationCleanup = this.ctx.route.registerExit();
    this.ctx.controllers.pageChromeAndContinuous.startClock();
    this.ctx.controllers.viewportAndPrefs.syncViewportOnMount();
    this.ctx.controllers.viewportAndPrefs.resetConversionLoad();
    void this.ctx.controllers.viewportAndPrefs.loadChineseConversionMode(this.lifecycleToken);
    this.ctx.controllers.auxiliarySession.prepareOnMount();
    this.syncReadingRecordClock();

    const retained = this.ctx.route.entryPresentationProvider();
    this.entryPresentation = retained;
    this.startupTraceId += 1;
    this.hydration.beginMount(this.lifecycleToken, this.startupTraceId);

    const buildResult = this.tryRestorePersistedFirstFrame(this.lifecycleToken);
    if (buildResult !== 'unavailable') {
      return;
    }
    void this.hydration.startAsyncEntry(this.lifecycleToken, this.initialChapterHost(this.lifecycleToken));
  }

  unmountSession(): void {
    this.retireReadingSession(false);
    this.mountedState = false;
    this.readyState = false;
    this.lifecycleToken += 1;
    this.ctx.renderState.session.mounted = false;
    this.syncPublishedLifecycle();
    this.hydration.retireMount();
    this.exitRegistrationCleanup?.();
    this.exitRegistrationCleanup = undefined;
    const chrome = this.ctx.controllers.pageChromeAndContinuous;
    chrome.stopClock();
    chrome.clearChapterPresentation();
    this.ctx.controllers.pageTurn.dispose();
    this.ctx.controllers.pagination.dispose();
    this.closeGateway();
    this.ctx.controllers.viewportAndPrefs.resetConversionLoad();
    this.ctx.controllers.viewportAndPrefs.dispose();
    this.ctx.controllers.auxiliarySession.dispose();
    this.ctx.shared.chapterWindow.clear();
  }

  onIdentityChanged(): void {
    if (!this.mountedState) return;
    this.retireReadingSession(false);
    this.ctx.shared.directoryJumpProof.clear();
    const aux = this.ctx.controllers.auxiliarySession;
    aux.cancel('sourceChanged');
    aux.clearStaticCapsuleOrigin();
    this.lifecycleToken += 1;
    this.ctx.route.advanceChapterSelectionToken();
    this.exitingState = false;
    this.ctx.renderState.session.exitRequested = false;
    this.ctx.renderState.session.loadingChapterIndex = undefined;
    this.ctx.renderState.overlay.readerRecoveryRequested = false;
    this.ctx.renderState.overlay.failureCode = '';
    this.ctx.renderState.overlay.readerRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
    this.ctx.controllers.pageTurn.invalidate(false);
    this.ctx.controllers.pagination.reset();
    this.closeGateway();
    this.ctx.controllers.pageChromeAndContinuous.resetContinuousState();
    this.ctx.shared.chapterWindow.clear();
    this.readyState = false;
    this.ctx.renderState.session.phase = 'loading';
    this.syncPublishedLifecycle();
    this.ctx.controllers.pageChromeAndContinuous.startClock();
    this.ctx.controllers.viewportAndPrefs.releaseWindowPolicyOwnership();
    this.ctx.controllers.viewportAndPrefs.retireSystemEvents();
    this.ctx.controllers.viewportAndPrefs.syncViewportOnMount();
    this.ctx.controllers.viewportAndPrefs.resetConversionLoad();
    void this.ctx.controllers.viewportAndPrefs.loadChineseConversionMode(this.lifecycleToken);
    this.exitRegistrationCleanup?.();
    this.exitRegistrationCleanup = this.ctx.route.registerExit();
    this.hydration.beginMount(this.lifecycleToken, ++this.startupTraceId);
    void this.hydration.startAsyncEntry(this.lifecycleToken, this.initialChapterHost(this.lifecycleToken));
  }

  syncReadingRecordClock(): void {
    const lifecycle = this.lifecycleToken;
    const current = (): boolean => this.mountedState && !this.exitingState && lifecycle === this.lifecycleToken &&
      this.ctx.route.appForeground() && this.ctx.route.windowChromeActive() && this.ctx.route.isReaderIdentityCurrent();
    if (current()) this.ctx.shared.readingRecordHost.begin(current);
    else this.ctx.shared.readingRecordHost.retire();
  }

  private retireReadingSession(closeGatewayNow: boolean = true): void {
    this.ctx.shared.directoryJumpProof.clear();
    this.ctx.shared.readingRecordHost.retire();
    const playback = this.playbackController();
    const speech = playback.captureExitSpeech();
    this.handoffReadingPosition(speech?.capture());
    this.ctx.shared.progressProducers.retireContinuous();
    if (closeGatewayNow) {
      this.closeGateway();
    }
    playback.dispose();
    this.ctx.shared.exitProgress.resetProgress();
    this.ctx.shared.exitProgress.invalidateWrite();
    this.ctx.shared.exitProgress.resetExitDelivery();
    this.lastRestoredProgress = undefined;
    this.suppressInitialUnverifiedPersist = false;
    this.lastRequestedBookmark = undefined;
    this.entryPresentation = undefined;
    this.catalogNavigationValue = undefined;
    this.resumeOnlyChapterIndex = undefined;
    this.catalogPendingState = false;
    this.continuousEntryChapter = undefined;
    this.activeChapterIndexValue = -1;
    this.activeChapterTitleValue = '';
    this.chapterBookmarksCache = [];
    this.tocEntries = [];
    this.ctx.renderState.chrome.tocEntries = [];
    this.ctx.renderState.chrome.chapterTitle = '';
    this.ctx.renderState.session.contentMetrics = undefined;
    this.ctx.renderState.session.entryCatalogLoading = false;
    this.ctx.renderState.session.entryCatalogLoadFailed = false;
  }

  private captureWindowSelection(chapter: ReadingSessionChapter): () => boolean {
    const selection = this.ctx.route.chapterSelectionToken();
    const lifecycle = this.lifecycleToken;
    return (): boolean => this.mountedState && lifecycle === this.lifecycleToken &&
      selection === this.ctx.route.chapterSelectionToken() && this.ctx.route.isReaderIdentityCurrent() &&
      this.ctx.renderState.published.currentChapter === chapter;
  }

  private closeGateway(): void {
    this.remoteSessionSubscription?.();
    this.remoteSessionSubscription = undefined;
    this.gateway = undefined;
    this.gatewayIdentity = undefined;
  }

  private handoffReadingPosition(spoken: ReaderTtsProgressCommit | undefined): void {
    const gateway = this.gateway;
    const identity = this.gatewayIdentity;
    if (gateway === undefined || identity === undefined) return;
    const pagination = this.ctx.controllers.pagination;
    const viewport = this.ctx.controllers.viewportAndPrefs;
    const chrome = this.ctx.controllers.pageChromeAndContinuous;
    const publishedChapter = pagination.currentChapterMaybe();
    const spokenMatchesIdentity = spoken !== undefined &&
      spoken.chapter.sourceId === identity.sourceId && spoken.chapter.bookId === identity.bookId;
    const spokenChapter = spokenMatchesIdentity && publishedChapter?.chapterIndex === spoken.chapter.chapterIndex
      ? publishedChapter
      : (spokenMatchesIdentity ? this.ctx.shared.chapterWindow.get(spoken.chapter.chapterIndex) : undefined);
    const chapter = spokenChapter ?? publishedChapter;
    this.ctx.shared.exitProgress.handoff(gateway, spoken, () => {
      if (chapter === undefined || chapter.sourceId !== identity.sourceId || chapter.bookId !== identity.bookId) return undefined;
      return {
        chapter,
        identity,
        continuous: chrome.continuousActive(),
        suppressInitialUnverifiedPersist: this.suppressInitialUnverifiedPersist,
        ttsOwnsPosition: (): boolean => this.ctx.controllers.playbackAndControl.ttsFollowActive(),
        visibleCurrent: (): boolean => pagination.hasPages(),
        visibleScalar: (): number => pagination.visiblePageStartScalar(),
        continuousScalar: (): number => chrome.continuousVisibleScalar(),
        scalarCount: (): number => readingChapterLayoutMap(chapter).scalarCount(),
        layout: (): CoreReadingLayout => {
          const layout = viewport.layoutSnapshot();
          const appearance = viewport.appearanceSnapshot();
          return createCoreReadingLayout(layout.viewportWidth, layout.viewportHeight,
            appearance.fontSize, appearance.lineHeightMultiplier);
        },
      };
    });
  }

  private installGateway(gateway: ReadingSessionGateway, identity: ReadingProgressIdentity, lifecycle: number): void {
    this.remoteSessionSubscription?.();
    this.gateway = gateway;
    this.gatewayIdentity = identity;
    this.remoteSessionSubscription = gateway.observeRemoteSession((session: RemoteReadingSession): void => {
      if (this.gateway === gateway && lifecycle === this.lifecycleToken &&
        this.isCurrentIdentity(identity.sourceId, identity.bookId)) this.ctx.route.onRemoteSessionReady(session);
    });
  }

  onCatalogChanged(): void {
    if (!this.mountedState) return;
    const entries = this.ctx.route.directoryEntries();
    if (entries.length === 0) return;
    const current = this.ctx.renderState.published.currentChapter;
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
          const pageTurn = this.ctx.controllers.pageTurn;
          pageTurn.drainPreparation();
          pageTurn.drain();
          pageTurn.resumePendingPlayback();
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
    this.onIdentityChanged();
    this.syncReadingRecordClock();
  }

  reloadCurrentChapter(_reason: string): void {
    const chapterIndex = Math.max(0, this.activeChapterIndexValue);
    this.openChapterByIndex(chapterIndex, (this.ctx.renderState.published.currentPage?.startScalar ?? 0), 'reload');
  }

  requestChapterReloadForExpansion(chapterIndex: number): void {
    this.openChapterByIndex(chapterIndex, (this.ctx.renderState.published.currentPage?.startScalar ?? 0), 'expand');
  }

  // ---- Initial hydration host & persisted entry ----

  private tryRestorePersistedFirstFrame(lifecycle: number): string {
    const viewport = this.ctx.controllers.viewportAndPrefs;
    const preferencesReady = viewport.admitCachedEntryPreferences();
    const metrics = ReaderWindowCoordinator.metrics();
    const width = metrics.windowRect.width;
    const height = metrics.windowRect.height;
    const read: () => ReadingFirstFrameRead = () => {
      const sourceId = this.ctx.route.sourceId();
      const bookId = this.ctx.route.bookId();
      const selection = this.ctx.route.chapterSelectionToken();
      const isCurrent = (): boolean => this.mountedState && lifecycle === this.lifecycleToken &&
        selection === this.ctx.route.chapterSelectionToken() && this.isCurrentIdentity(sourceId, bookId);
      const source: ReadingSessionSource = sourceId === this.ctx.localSourceId ? { kind: 'local' } : {
        kind: 'remote', session: this.ctx.route.remoteSession(), seed: this.ctx.route.remoteBookSeed(),
        onSessionReady: (session: RemoteReadingSession): void => {
          if (isCurrent()) this.ctx.route.onRemoteSessionReady(session);
        },
      };
      const gateway = new ReadingSessionGateway(sourceId, bookId, source, this.ctx.shared.replaceRuntime);
      let anchorOffset = 0;
      let anchorProgress = 0;
      return {
        sourceId,
        bookId,
        requestedChapter: this.ctx.route.requestedChapterIndex(),
        bookmark: this.ctx.route.requestedBookmarkAnchor(),
        pendingProgress: gateway.pendingPresentedProgress(),
        navigationMode: viewport.settingsSnapshot().navigationMode,
        isCurrent,
        windowIsCurrent: (): boolean => ReaderWindowCoordinator.metrics().revision === metrics.revision,
        read: (chapterIndex, isCurrent, context) => readPreparedReadingEntrySnapshot(
          this.ctx.shared.replaceRuntime as ReadingGatewayRuntime,
          this.ctx.route.sourceId(),
          this.ctx.route.bookId(),
          chapterIndex,
          isCurrent,
          readingParagraphBoundaryMode(this.ctx.route.sourceId(), this.ctx.route.bookKind()),
          context,
        ),
        install: (snapshot: ReadingEntrySnapshot): boolean => {
          if (!isCurrent() || !snapshot.isCurrent() || !snapshot.chapter.bodyVersion || !snapshot.chapter.processingVersion ||
            !this.admitEntryResume(snapshot)) return false;
          gateway.admitPreparedEntry(snapshot);
          this.installGateway(gateway, { sourceId, bookId }, lifecycle);
          return true;
        },
        publish: (entry): void => {
          this.catalogNavigationValue = entry.snapshot.navigation;
          this.admitTocEntries(entry.entries);
          this.ctx.shared.chapterWindow.configure(sourceId, bookId, this.chapterOrder(), this.resumeOnlyChapterIndex);
          this.ctx.shared.chapterWindow.setCurrent(entry.snapshot.chapter);
          this.activeChapterIndexValue = entry.snapshot.chapter.chapterIndex;
          this.activeChapterTitleValue = entry.snapshot.chapter.chapterTitle;
          this.ctx.renderState.chrome.chapterTitle = entry.snapshot.chapter.chapterTitle;
          const anchor = resolveReadingChapterOpeningAnchor(entry.snapshot.chapter, entry.map, entry.progress, entry.requestedScalar);
          anchorOffset = anchor.offset;
          anchorProgress = anchor.progress;
          this.suppressInitialUnverifiedPersist = entry.progress?.kind === 'missing' && entry.progress.pendingRestoreUnverified === true;
          this.catalogPendingState = true;
          this.ctx.renderState.session.entryCatalogLoading = true;
        },
        measure: (): 'ready' | 'deferred' | 'failed' => {
          const chapter = this.ctx.shared.chapterWindow.get(this.activeChapterIndexValue);
          if (chapter === undefined) return 'failed';
          this.captureContinuousEntryAnchor(chapter, anchorOffset);
          this.ctx.controllers.pagination.measureAndPublishFirstPage(
            chapter,
            anchorOffset,
            anchorProgress,
            selection,
            lifecycle,
          );
          return this.readyState ? 'ready' : 'deferred';
        },
        fail: (error: Error): void => this.onSessionFailure(error, lifecycle),
      };
    };
    return this.hydration.restoreFirstFrame(lifecycle, {
      appearanceReady: preferencesReady,
      settingsReady: preferencesReady,
      viewportReady: metrics.ready && width > 0 && height > 0 && viewport.hasMeasuredViewport(),
      fontReady: (): boolean => viewport.entryFontReady(),
      sourceSwitchPending: (this.ctx.route.sourceSwitchTransactionId()?.length ?? 0) > 0,
      supportsPreparedEntry: (): boolean => this.ctx.shared.replaceRuntime.supportsCoreCapability('reading.entry.firstFrame.v1'),
      screenDirection: viewport.settingsSnapshot().screenDirection,
      width,
      height,
    }, read);
  }

  private admitEntryResume(snapshot: InitialReadingSnapshot): boolean {
    const chapter = snapshot.chapter;
    if (!snapshot.isCurrent() || !this.isCurrentIdentity(chapter.sourceId, chapter.bookId)) return false;
    if (snapshot.resumeOnly === true) {
      const progress = snapshot.progress.kind === 'restored' ? snapshot.progress.progress : undefined;
      if (this.ctx.route.requestedChapterIndex() !== undefined || this.ctx.route.requestedBookmarkAnchor() !== undefined ||
        this.ctx.route.sourceSwitchTransactionId() !== undefined || progress?.chapterIndex !== chapter.chapterIndex ||
        progress.bodyVersion !== chapter.bodyVersion || progress.processingVersion !== chapter.processingVersion) return false;
      this.resumeOnlyChapterIndex = chapter.chapterIndex;
    } else {
      if (snapshot.navigation?.current.navigable === false) return false;
      this.resumeOnlyChapterIndex = undefined;
    }
    return true;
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
        ensureSession: async (lc: number, sel: number, discardPrepared?: boolean): Promise<void> => {
          const sourceId = this.ctx.route.sourceId();
          const bookId = this.ctx.route.bookId();
          const current = (): boolean => this.mountedState && lc === this.lifecycleToken &&
            sel === this.ctx.route.chapterSelectionToken() && this.isCurrentIdentity(sourceId, bookId);
          if (!current()) return;
          if (discardPrepared === true) this.closeGateway();
          if (this.gateway !== undefined) return;
          const runtime: ReadingGatewayRuntime = this.ctx.shared.replaceRuntime as ReadingGatewayRuntime;
          const opened = await ReadingSessionGateway.open({
            sourceId,
            bookId,
            remoteSession: this.ctx.route.remoteSession(),
            remoteBookSeed: this.ctx.route.remoteBookSeed(),
            sourceSwitchTransactionId: this.ctx.route.sourceSwitchTransactionId(),
            isCurrent: current,
            resolveSourceSwitchTransactionId: (sourceId: string, bookId: string): Promise<string | undefined> =>
              this.ctx.route.resolveSourceSwitchTransactionId(sourceId, bookId),
            onRemoteSessionReady: (session: RemoteReadingSession): void => this.ctx.route.onRemoteSessionReady(session),
          }, runtime);
          if (current() && opened !== undefined) this.installGateway(opened, { sourceId, bookId }, lc);
        },
        retirePreparedSession: (): void => { this.handoffPendingProgress(); this.closeGateway(); },
        waitForContentIdle: (): Promise<void> => this.ctx.shared.replaceRuntime.waitForReadingContentIdle(
          this.ctx.route.sourceId(), this.ctx.route.bookId()),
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
          if (!this.admitEntryResume(snapshot)) return false;
          this.catalogNavigationValue = snapshot.navigation;
          const entries = readingEntryToc(snapshot as ReadingEntrySnapshot);
          if (entries.length === 0) return false;
          this.admitTocEntries(entries);
          this.catalogPendingState = true;
          this.ctx.renderState.session.entryCatalogLoading = true;
          return true;
        },
        configureChapterWindow: (): void => {
          this.ctx.shared.chapterWindow.configure(this.ctx.route.sourceId(), this.ctx.route.bookId(), this.chapterOrder(),
            this.resumeOnlyChapterIndex);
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
          this.suppressInitialUnverifiedPersist = progress?.kind === 'missing' && progress.pendingRestoreUnverified === true;
        },
        openInitialChapter: (request: InitialReadingOpenRequest): Promise<void> =>
          this.openInitialChapter(request, lifecycleToken),
        fail: (error: Error, lc: number): void => this.onSessionFailure(error, lc),
      },
    };
  }

  private async openInitialChapter(request: InitialReadingOpenRequest, lifecycleToken: number): Promise<void> {
    await request.layoutReady;
    if (!this.mountedState || lifecycleToken !== this.lifecycleToken ||
      request.selectionToken !== this.ctx.route.chapterSelectionToken()) return;
    const restored = this.lastRestoredProgress;
    await this.loadAndPresentChapter(
      request.chapterIndex,
      request.offset,
      request.selectionToken,
      lifecycleToken,
      request.positionContext,
      false,
      restored,
    );
    if (this.lastRestoredProgress === restored) this.lastRestoredProgress = undefined;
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
    if (source !== 'tts') this.suppressInitialUnverifiedPersist = false;
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      const deferred = new ReaderDeferredChapterSelection(
        chapterIndex,
        offset,
        offset <= 0,
        source !== 'tts',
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
    if (selection.stopTts) this.suppressInitialUnverifiedPersist = false;
    this.ctx.shared.directoryOps.selectAnchor(
      selection.chapterIndex,
      selection.chapterOffset,
      selection.requireChapterStart,
      selection.stopTts,
      selection.requestedProgress,
      selection.controlOwnerRevision,
      selection.closeControlOnCommit,
      selection.refreshContent,
      selection.positionContext,
      selection.ttsOwner,
    );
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
    requestedOffset: number | undefined,
    selectionToken: number,
    lifecycleToken: number,
    positionContext?: RemoteReadingPositionContext,
    refreshContent: boolean = false,
    restoredProgress?: LocalReadingProgressState,
    requestedProgress?: number,
  ): Promise<void> {
    this.ctx.renderState.session.loadingChapterIndex = chapterIndex;
    const chrome = this.ctx.controllers.pageChromeAndContinuous;
    const loadSource = this.ctx.route.sourceId() === this.ctx.localSourceId ? 'local' :
      this.ctx.shared.chapterWindow.get(chapterIndex) !== undefined && !refreshContent ? 'cache' : 'coldRemote';
    chrome.beginRetainedChapterPresentation(chapterIndex, lifecycleToken, selectionToken, loadSource);
    const isCurrent = (): boolean =>
      this.mountedState &&
      lifecycleToken === this.lifecycleToken &&
      selectionToken === this.ctx.route.chapterSelectionToken() &&
      this.ctx.route.isReaderIdentityCurrent();
    const gateway = this.progressGateway();
    const contentCurrent = gateway.captureEntryContentValidity();
    const restored = restoredProgress?.kind === 'restored' && restoredProgress.progress.chapterIndex === chapterIndex
      ? restoredProgress.progress : undefined;
    let openingProgress = restored === undefined ? undefined : restoredProgress;
    let offset = requestedOffset;
    await prepareReadingChapterOpening(
      {
        chapterIndex,
        refreshContent,
        restored,
        explicitContext: positionContext,
        prepared: undefined,
        layoutReady: undefined,
      },
      this.ctx.shared.chapterWindow,
      {
        isCurrent,
        contentCurrent,
        restartPreparedEntry: (): Promise<void> => this.hydration.restartPreparedEntry(
          lifecycleToken,
          selectionToken,
          Promise.resolve([]),
          this.initialChapterHost(lifecycleToken),
        ),
      },
      {
        chapterReady: (): void => chrome.markRetainedChapterBodyReady(lifecycleToken, selectionToken),
        loadChapter: (ctx: RemoteReadingPositionContext | undefined): Promise<ReadingSessionChapter> =>
          gateway.loadChapter(this.ctx.route.bookId(), chapterIndex, isCurrent, refreshContent, ctx),
        boundaryMode: (): ReadingParagraphBoundaryMode =>
          readingParagraphBoundaryMode(this.ctx.route.sourceId(), this.ctx.route.bookKind()),
        confirmContentMetrics: (chapter: ReadingSessionChapter, map: ReadingSurfaceLayoutMap,
          current: () => boolean): Promise<boolean> => this.confirmContentMetrics(gateway, chapter, map, current),
        applyPosition: (update: ReadingChapterPositionUpdate): void => {
          if (update.kind === 'requested') offset = update.offset;
          else openingProgress = update.progress;
        },
        admit: (chapter: ReadingSessionChapter, projection: ReadingChapterMeasurementProjection): void => {
          if (!isCurrent()) return;
          const admittedChapter = this.ctx.shared.directoryJumpProof.admit(
            chapter,
            selectionToken,
            positionContext?.directoryTargetProof,
          );
          this.ctx.shared.chapterWindow.setCurrent(admittedChapter);
          this.activeChapterIndexValue = admittedChapter.chapterIndex;
          this.activeChapterTitleValue = admittedChapter.chapterTitle;
          this.ctx.renderState.session.loadingChapterIndex = undefined;
          const anchor = resolveReadingChapterOpeningAnchor(admittedChapter, projection.map, openingProgress, offset, requestedProgress);
          this.captureContinuousEntryAnchor(admittedChapter, anchor.offset);
          this.ctx.controllers.pagination.measureAndPublishFirstPage(
            admittedChapter,
            anchor.offset,
            anchor.progress,
            selectionToken,
            lifecycleToken,
          );
        },
        fail: async (error: Error): Promise<void> => {
          if (!isCurrent()) return;
          chrome.finishRetainedChapterPresentation(lifecycleToken, selectionToken);
          const err = error instanceof Error ? error : new Error(errorMessageOf(error));
          if (this.ctx.shared.directoryOps.selection.ticket?.selectionToken === selectionToken) {
            this.ctx.shared.directoryOps.selection.recover(err, lifecycleToken);
          } else {
            this.onSessionFailure(err, lifecycleToken);
          }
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

  private async confirmContentMetrics(gateway: ReadingSessionGateway, chapter: ReadingSessionChapter,
    map: ReadingSurfaceLayoutMap, current: () => boolean): Promise<boolean> {
    if (!current()) return false;
    if (!gateway.supportsExactContentMetrics()) return true;
    const previous = this.ctx.renderState.session.contentMetrics;
    if (previous === undefined || this.contentMetricIndex.forChapter(previous, chapter.chapterIndex)?.scalarLength === map.scalarCount()) {
      return true;
    }
    const metrics = await gateway.loadContentMetrics(chapter.bookId, current);
    if (!current()) return false;
    if (metrics === undefined) throw new Error('READING_CONTENT_METRICS_MISSING');
    validateContentMetricsAgainstToc(metrics, this.tocEntries);
    if (this.contentMetricIndex.forChapter(metrics, chapter.chapterIndex)?.scalarLength !== map.scalarCount()) {
      throw new Error('READING_CONTENT_METRICS_STALE');
    }
    this.ctx.renderState.session.contentMetrics = metrics;
    return true;
  }

  private loadVisibleContentMetrics(): void {
    const gateway = this.gateway;
    const chapter = this.ctx.renderState.published.currentChapter;
    if (gateway === undefined || chapter === undefined || !gateway.supportsExactContentMetrics() ||
      this.catalogPendingState || this.ctx.renderState.session.contentMetrics !== undefined) return;
    const current = this.captureWindowSelection(chapter);
    const publishable = (): boolean => current() && this.gateway === gateway;
    void gateway.loadContentMetrics(chapter.bookId, publishable).then((metrics: LocalReadingContentMetrics | undefined): void => {
      if (!publishable() || metrics === undefined) return;
      validateContentMetricsAgainstToc(metrics, this.tocEntries);
      if (this.contentMetricIndex.forChapter(metrics, chapter.chapterIndex)?.scalarLength !== readingChapterLayoutMap(chapter).scalarCount()) return;
      this.ctx.renderState.session.contentMetrics = metrics;
    }).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Reading content metrics warning: %{public}s', errorMessageOf(error));
    });
  }

  private admitTocEntries(entries: LocalReadingTocEntry[]): void {
    this.tocEntries = entries.slice();
    this.ctx.shared.directoryOps.admitToc(this.tocEntries, (admitted: LocalReadingTocEntry[]): void => {
      this.ctx.renderState.chrome.tocEntries = admitted;
      this.ctx.route.onDirectoryProjectionChanged(admitted);
    });
  }

  private chapterOrder(): number[] {
    return readingChapterWindowOrder(this.tocEntries, this.resumeOnlyChapterIndex);
  }

  // ---- Readiness, commits & progress tracking ----

  captureContinuousEntryAnchor(chapter: ReadingSessionChapter, scalar: number): void {
    this.continuousEntryChapter = chapter;
    this.continuousEntryScalar = scalar;
  }

  expandEntryWindow(chapter: ReadingSessionChapter): void {
    void this.completeEntryWindow(chapter).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Reading window expansion warning: %{public}s', errorMessageOf(error));
    });
  }

  completeEntryWindow(chapter: ReadingSessionChapter): Promise<void> {
    return this.hydration.expandWindow(chapter);
  }

  markReadingReady(chapter: ReadingSessionChapter, scalar: number): void {
    this.activeChapterIndexValue = chapter.chapterIndex;
    this.activeChapterTitleValue = chapter.chapterTitle;
    this.readyState = true;
    this.ctx.renderState.session.phase = 'ready';
    this.syncPublishedLifecycle();
    if (this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode === 'continuous') {
      const anchor = this.continuousEntryChapter === chapter ? this.continuousEntryScalar : scalar;
      this.ctx.controllers.pageChromeAndContinuous.rebuildContinuousFragments(true, anchor);
    }
    this.continuousEntryChapter = undefined;
    this.hydration.scheduleCatalog();
    this.hydration.scheduleWindow(chapter, this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode,
      this.ctx.renderState.published.continuousRenderContent);
    this.loadVisibleContentMetrics();
    this.hydration.cancelReadyDeadline();
    this.hydration.finishTrace(this.lifecycleToken);
    this.ctx.route.onReadingReady(chapter.chapterIndex);
    this.ctx.route.onChapterCommitted(chapter.chapterIndex, chapter.chapterTitle);
    this.ctx.controllers.viewportAndPrefs.syncVolumeKeyPolicy();
    const playback = this.ctx.controllers.playbackAndControl;
    const pageTurn = this.ctx.controllers.pageTurn;
    playback.observePrefetchActivity();
    if ((readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous')) {
      playback.autoPageCoordinator.pageCommitted();
    } else if (pageTurn.usesNoAnimationPageTurnRuntime()) {
      pageTurn.completeDirectTurn();
    } else {
      pageTurn.completeRapid();
      playback.autoPageCoordinator.pageCommitted();
    }
    pageTurn.recoverIfIdle();
  }

  afterPageCommitted(chapterIndex: number, chapterTitle: string): void {
    this.activeChapterIndexValue = chapterIndex;
    this.activeChapterTitleValue = chapterTitle;
    this.ctx.route.onChapterCommitted(chapterIndex, chapterTitle);
  }

  shouldSuppressInitialProgressPersist(): boolean {
    return this.suppressInitialUnverifiedPersist;
  }

  recordCommittedProgress(stored: LocalReadingProgress): void {
    this.suppressInitialUnverifiedPersist = false;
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
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const appearance = this.ctx.renderState.chrome.appearanceSnapshot;
    const coreLayout: CoreReadingLayout = createCoreReadingLayout(
      layout.viewportWidth,
      layout.viewportHeight,
      appearance.fontSize,
      appearance.lineHeightMultiplier,
    );
    const map = readingChapterLayoutMap(chapter);
    const count = Math.max(1, map.scalarCount());
    const lifecycle = this.lifecycleGeneration();
    const selection = this.ctx.route.chapterSelectionToken();
    const proof = this.ctx.shared.directoryJumpProof.forProgress(chapter, selection) ?? chapter.directoryTargetProof;
    const anchor = new CoreReadingAnchor(chapter.chapterIndex, scalar, Math.max(0, Math.min(1, scalar / count)),
      chapter.bodyVersion, chapter.processingVersion, proof);
    const intent: ReaderProgressProducerIntent = this.ctx.shared.exitProgress.intent(
      chapter,
      anchor,
      coreLayout,
      () => ({ sourceId: this.ctx.route.sourceId(), bookId: this.ctx.route.bookId() }),
      () => this.progressGateway(),
      (): boolean => this.mountedState,
      (): boolean => this.mountedState && this.lifecycleGeneration() === lifecycle &&
        this.ctx.route.isReaderIdentityCurrent() && this.ctx.route.chapterSelectionToken() === selection,
      (stored: LocalReadingProgress): void => {
        if (proof !== undefined) {
          this.ctx.shared.directoryJumpProof.acknowledge(selection, proof, stored.bookId, stored.chapterIndex);
        }
        this.recordCommittedProgress(stored);
      },
    );
    void this.ctx.shared.progressProducers.commitVisible(intent).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Visible progress commit warning: %{public}s', errorMessageOf(error));
    });
  }

  async commitTtsProgress(
    chapter: ReadingSessionChapter,
    anchor: CoreReadingAnchor,
    layout: CoreReadingLayout,
    current: () => boolean,
    selection: number = this.ctx.route.chapterSelectionToken(),
  ): Promise<void> {
    const intent: ReaderProgressProducerIntent = this.ctx.shared.exitProgress.intent(
      chapter,
      anchor,
      layout,
      () => ({ sourceId: chapter.sourceId, bookId: chapter.bookId }),
      () => this.progressGateway(),
      current,
      current,
      (stored: LocalReadingProgress): void => {
        if (anchor.directoryTargetProof !== undefined) {
          this.ctx.shared.directoryJumpProof.acknowledge(selection, anchor.directoryTargetProof, stored.bookId, stored.chapterIndex);
        }
        this.recordCommittedProgress(stored);
      },
    );
    await this.ctx.shared.progressProducers.commitTts(intent);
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
        this.syncPublishedLifecycle();
      },
      observePrefetch: (): void => this.playbackController().observePrefetchActivity(),
      retireInputEffects: (): void => {
        this.ctx.controllers.pageTurn.retirePointer();
        this.ctx.controllers.auxiliarySession.cancelLaunch();
        const autoPage = this.playbackController().autoPageCoordinator;
        autoPage.cancelPendingTurn();
        autoPage.dispose();
      },
      handoffDuration: (): void => {
        this.ctx.shared.readingRecordHost.retire();
      },
      speech: () => this.playbackController().captureExitSpeech(),
      handoffProgress: (spoken): void => this.handoffReadingPosition(spoken),
      retainEntry: (): void => {
        const page = this.ctx.renderState.published.currentPage;
        const context = this.ctx.renderState.published.materializedContext();
        const committed = this.ctx.shared.exitProgress.committed;
        if (page === undefined || context === undefined || committed === undefined || this.gateway === undefined) return;
        const owner: ReaderRuntimeOwner = this.ctx.shared.replaceRuntime;
        const signature = this.ctx.shared.pageGeometry.sessionPaginationLayoutSignature(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
        const appearance = this.ctx.renderState.chrome.appearanceSnapshot;
        const settings = this.ctx.renderState.chrome.readerSettingsSnapshot;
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
    this.playbackController().autoPageCoordinator.stop('lifecycle');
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
