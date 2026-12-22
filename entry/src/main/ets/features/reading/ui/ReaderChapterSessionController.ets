import { ChapterPayDeclinedError, RemoteChapterCacheRefreshError } from '../../../common/reading/RemoteReadingErrors';
import { readingPlaybackChapterDisposition, type ReadingPlaybackChapterRequest, type ReadingPlaybackChapterSelection,
  type ReadingPlaybackOwner } from '../application/ReadingAuxiliaryFlowBridge';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { diagnosticCodeOf, errorMessageOf } from '../../../common/ErrorMessage';
import { publishReaderTransientFeedbackFromHost } from '../../../ui/feedback/ReaderTransientFeedback';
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
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkProjection';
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
  type ReadingFirstBuild,
  admitObservedReadingCatalog,
  type ReadingCatalogProtectedWindow,
  type ReadingFirstFrameRead,
} from '../application/ReadingEntryHydration';
import { loadInitialReading, type InitialReadingOpenRequest, type InitialReadingSelection,
  type ReadingInitialChapterPorts } from '../application/ReadingInitialChapter';
import {
  prepareReadingChapterOpening,
  resolveReadingChapterOpeningAnchor,
  type ReadingChapterPositionUpdate,
} from '../application/ReadingFirstPageOpening';
import {
  readPreparedReadingEntrySnapshot,
  readingEntryToc,
  type ReadingEntrySnapshot,
} from '../application/ReadingEntrySnapshot';
import { CoreReadingAnchor, createCoreReadingLayout, type CoreReadingLayout, type ParagraphRange } from '../application/ReadingMeasurementFacts';
import type { ReadingChapterMeasurementProjection } from '../application/ReadingMeasurementPipeline';
import { readingParagraphBoundaryMode, type ReadingParagraphBoundaryMode } from '../application/ReadingParagraphProjection';
import type { ReaderProgressProducerIntent, ReadingExitSpeech, ReadingProgressIdentity } from '../application/ReadingProgressCoordinator';
import type { ReaderTtsProgressCommit } from '../application/ReaderTtsSessionCoordinator';
import { ReadingSessionGateway, type ReadingSessionSource } from '../application/ReadingSessionGateway';
import type { ReadingSessionOpenIntent } from '../application/ReadingSessionContracts';
import { readingChapterLayoutMap, type ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import type { ReadingGatewayRuntime } from '../application/ReadingGatewayRuntime';
import { localBookRematerializeFailureMessage } from '../../../common/LocalBookImportContracts';
import { ReadingEntryHost } from '../application/ReadingEntryLifecycle';
import { isLocalBookUnmaterializedError, remoteReadingFailureKindOf } from '../../../common/reading/RemoteContentAdmission';
import { RemoteReadingGatewayError } from '../../../common/reading/RemoteReadingContract';
import { readingFailureHint } from '../presentation/ReadingFailurePresentation';
import type { ReaderChapterLoadSource } from '../presentation/ReaderChapterPresentationGate';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import { readerRenderStageKind } from './ReaderPageGestureState';
import type { ReaderChapterSessionInputs } from './ReadingSessionContext';

export interface ReaderChapterEntryPreferences {
  readonly admitCached: () => boolean;
  readonly fontReady: () => boolean;
  readonly loadAppearance: () => Promise<void>;
  readonly loadSettings: () => Promise<void>;
  readonly onChapterReady: () => void;
  readonly restartEntry: () => void;
}

export interface ReaderChapterEffects {
  readonly measureEntry: (chapter: ReadingSessionChapter, scalar: number, progress: number, selection: number, lifecycle: number,
    playbackCurrent?: () => boolean) => void;
  readonly admitExpandedWindow: (chapter: ReadingSessionChapter, expanded: ReadingSessionChapter,
    ranges: ParagraphRange[], map: ReadingSurfaceLayoutMap) => boolean;
  readonly invalidateChapterTurn: (preserveTtsFollow?: boolean) => void;
  readonly indexVisibleChapterImages: (chapter: ReadingSessionChapter) => void;
  readonly reprojectRestoredChapter: (scalar: number) => void;
  readonly discardCatalogPreparations: () => void;
  readonly drainTurnPreparation: () => void;
  readonly resumePaging: () => void;
  readonly onCatalogUpdated?: () => void;
  readonly onChapterWindowExpanded: () => void;
  readonly finishChapterTurn: (continuous: boolean) => void;
  readonly onBookmarkDirectoryChanged: () => void;
  readonly deferRequestedChapter: () => void;
  readonly deferChapterSelection: (selection: ReaderDeferredChapterSelection) => void;
  readonly deferReplaceReload?: () => void;
  readonly cancelTurnPreparationRetry: () => void;
  readonly deferExit: (pending: boolean) => void;
  readonly releaseTurnRecoveryInput: () => void;
  readonly cancelTracking: () => boolean;
  readonly retireBookmarkGesture: () => void;
  readonly rollbackUncommittedTurn: () => boolean;
  readonly retirePointer: () => void;
  readonly retireNavigationPlayback: (owner?: ReadingPlaybackOwner) => void;
  readonly retirePlaybackInput: () => void;
  readonly rebuildContinuous: (keep: boolean, scalar?: number) => void;
  readonly beginChapterPresentation: (chapter: number, lifecycle: number, selection: number, load: ReaderChapterLoadSource) => void;
  readonly chapterBodyReady: (lifecycle: number, selection: number) => void;
  readonly finishChapterPresentation: (lifecycle: number, selection: number) => void;
  readonly observePrefetch: () => void;
  readonly captureExitSpeech: () => ReadingExitSpeech | undefined;
  readonly sampleContinuousAnchor?: () => void;
}

interface ReaderChapterSessionDeps {
  readonly openGateway?: (intent: ReadingSessionOpenIntent,
    runtime: ReadingGatewayRuntime) => Promise<ReadingSessionGateway | undefined>;
  readonly createGateway?: (sourceId: string, bookId: string, source: ReadingSessionSource,
    runtime: ReadingGatewayRuntime) => ReadingSessionGateway;
  readonly readFirstFrame?: (runtime: ReadingGatewayRuntime, sourceId: string, bookId: string,
    chapterIndex: number | undefined, isCurrent: () => boolean, mode: ReadingParagraphBoundaryMode,
    positionContext?: RemoteReadingPositionContext) => Promise<ReadingEntrySnapshot | undefined>;
}

/** Owns session mount/unmount lifecycle, entry hydration, chapter acquisition, TOC navigation and progress persistence. */
export class ReaderChapterSessionController {
  private readonly ctx: ReaderChapterSessionInputs;
  private readonly hydration: ReadingEntryHydrationCoordinator;

  private gateway: ReadingSessionGateway | undefined = undefined;
  private gatewayIdentity: ReadingProgressIdentity | undefined = undefined;
  private mountedState: boolean = false;
  private localActivation?: () => boolean;
  private exitingState: boolean = false;
  private playbackChapterSelection: ReadingPlaybackChapterSelection | undefined = undefined;
  private readyState: boolean = false;
  private lifecycleToken: number = 0;
  private startupTraceId: number = 0;
  private resumeOnlyChapterIndex: number | undefined = undefined;
  private readonly contentMetricIndex: LocalReadingContentMetricIndex = new LocalReadingContentMetricIndex();
  private continuousEntryChapter: ReadingSessionChapter | undefined = undefined;
  private continuousEntryScalar: number = 0;
  private pendingVersionRefreshChapter: ReadingSessionChapter | undefined = undefined;
  private tocEntries: LocalReadingTocEntry[] = [];
  private activeChapterTitleValue: string = '';
  private lastRestoredProgress: LocalReadingProgressState | undefined = undefined;
  private lastRequestedBookmark: ReaderBookmarkAnchorRequest | undefined = undefined;
  private entryPresentation: ReaderRetainedPresentation | undefined = undefined;
  private remoteSessionSubscription: (() => void) | undefined = undefined;
  private exitRegistrationCleanup: (() => void) | undefined = undefined;
  private retryCachedChapter: (() => void) | undefined;
  private sessionOpenedAtMs: number = 0;

  private readonly entryPreferences: ReaderChapterEntryPreferences;
  private readonly cancelLaunch: () => void;
  private readonly effects: ReaderChapterEffects;
  private readonly sessionDeps?: ReaderChapterSessionDeps;

  constructor(ctx: ReaderChapterSessionInputs, preferences: ReaderChapterEntryPreferences, cancelLaunch: () => void,
    effects: ReaderChapterEffects, sessionDeps?: ReaderChapterSessionDeps) {
    this.ctx = ctx;
    this.entryPreferences = preferences;
    this.cancelLaunch = cancelLaunch;
    this.effects = effects;
    this.sessionDeps = sessionDeps;
    this.hydration = new ReadingEntryHydrationCoordinator(
      {
        isSessionActive: (lifecycle: number): boolean => this.currentMount(lifecycle),
        chapterWindow: this.ctx.shared.chapterWindow,
        catalog: {
          pending: (): boolean => this.ctx.renderState.published.catalogPending,
          startRequest: () => {
            const lifecycle = this.lifecycleToken;
            const isCurrent = (): boolean => this.currentMount(lifecycle) && this.ctx.route.isReaderIdentityCurrent();
            return { isCurrent, load: (): Promise<LocalReadingToc> => this.progressGateway().loadToc(
              this.ctx.route.bookId(), isCurrent) };
          },
          currentChapter: (): ReadingSessionChapter | undefined => this.ctx.renderState.published.currentChapter,
          resumeOnlyChapterIndex: (): number | undefined => this.resumeOnlyChapterIndex,
          verifyResumeChapter: (entries: LocalReadingTocEntry[], current: ReadingSessionChapter): 'verified' | 'resume-only' | 'mismatch' =>
            this.gateway?.reconcileResumeChapter(current, entries) ??
              (entries.some((entry: LocalReadingTocEntry): boolean => entry.index === current.chapterIndex && entry.navigable !== false) ?
                'verified' : 'resume-only'),
          installCatalog: (entries, current): void => {
            if (this.resumeOnlyChapterIndex === current.chapterIndex &&
              entries.some((entry: LocalReadingTocEntry): boolean => entry.index === current.chapterIndex && entry.navigable !== false)) {
              this.resumeOnlyChapterIndex = undefined;
            }
            if (this.ctx.renderState.published.catalogNavigation?.readableChapterCount === 0 &&
              entries.some((entry: LocalReadingTocEntry): boolean => entry.navigable !== false)) {
              this.ctx.renderState.published.catalogNavigation = undefined;
            }
            this.installEntryCatalog(entries, current, this.resumeOnlyChapterIndex);
          },
          afterAdmitted: (): void => {
            this.effects.drainTurnPreparation();
            this.loadVisibleContentMetrics();
            this.effects.onCatalogUpdated?.();
          },
          fail: (isCurrent: () => boolean): void => {
            if (!isCurrent()) return;
            this.ctx.renderState.session.entryCatalogLoading = false;
            this.ctx.renderState.session.entryCatalogLoadFailed = true;
            this.ctx.shared.autoPage.catalogLoadFailed();
          },
          finish: (): void => {
            this.ctx.renderState.published.catalogPending = false;
            this.ctx.renderState.session.entryCatalogLoading = false;
            this.loadVisibleContentMetrics();
          },
          resumePaging: effects.resumePaging,
          reportDeferredFailure: (error: Error): void => {
            hilog.warn(0x5244, 'Reader', 'Catalog acquisition deferred failure: %{private}s', errorMessageOf(error));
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
              if (!this.effects.admitExpandedWindow(chapter, completed, ranges, map)) return;
              if ((readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous')) {
                this.effects.rebuildContinuous(true);
              }
              this.effects.onChapterWindowExpanded();
            },
          };
        },
        postFrame: (run: () => void): void => {
          this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback(run));
        },
        reportWindowFailure: (error: Error): void => {
          hilog.warn(0x5244, 'Reader', 'Window expansion failed: %{private}s', errorMessageOf(error));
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
        set: (delay, callback): number => setTimeout(callback, delay),
        clear: (handle): void => clearTimeout(handle),
        visibleBody: (): boolean => this.ctx.renderState.pageTurn.visibleFragments.length > 0,
        ready: (): boolean => this.readyState,
        activeSelection: (lifecycle: number, selection: number): boolean =>
          this.currentMount(lifecycle) && selection === this.ctx.route.chapterSelectionToken(),
        completing: (): boolean => this.ctx.renderState.published.paginationWork.busy,
        restartMeasurement: (): void => {
          const chapter = this.ctx.renderState.published.currentChapter;
          if (chapter !== undefined) {
            this.effects.measureEntry(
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
    return this.ctx.renderState.published.activeChapterIndex;
  }

  activeChapterTitle(): string {
    return this.activeChapterTitleValue;
  }

  chapterCount(): number {
    return Math.max(this.tocEntries.length, this.ctx.route.totalChapters());
  }

  hydrateCatalog(): Promise<void> {
    return this.hydration.hydrateCatalog();
  }

  hydrateCatalogIfPending(): Promise<void> | undefined {
    return this.ctx.renderState.published.catalogPending ? this.hydrateCatalog() : undefined;
  }

  beginExit(): void {
    this.requestExit();
  }

  finishStartupTrace(lifecycle: number): void {
    this.hydration.finishTrace(lifecycle);
  }

  openDirectorySelection(request: ReaderDeferredChapterSelection, lifecycle: number, selection: number): void {
    if (!this.currentMount(lifecycle) || selection !== this.ctx.route.chapterSelectionToken()) {
      return;
    }
    const origin = this.ctx.renderState.published.currentChapter;
    if (origin !== undefined && origin.chapterIndex !== request.chapterIndex) {
      this.effects.retireNavigationPlayback(request.ttsOwner === undefined ? undefined : 'speech');
    }
    this.effects.invalidateChapterTurn(
      request.ttsOwner !== undefined || request.playbackRequest?.owner === 'speech' || !request.stopTts,
    );
    const requestedOffset = request.chapterOffset;
    void this.loadAndPresentChapter(
      request.chapterIndex,
      requestedOffset,
      selection,
      lifecycle,
      request.positionContext,
      request.refreshContent,
      undefined,
      request.requestedProgress,
    ).catch((error: Error): void => {
      hilog.error(0x5244, 'Reader', 'Directory selection open failed: %{private}s', errorMessageOf(error));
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
    this.effects.invalidateChapterTurn();
    const selectionToken = this.ctx.route.advanceChapterSelectionToken();
    await this.loadAndPresentChapter(chapterIndex, offset, selectionToken, this.lifecycleToken, positionContext);
  }

  publishDirectoryFailure(code: string, message: string): void {
    this.retryCachedChapter = undefined;
    this.ctx.renderState.session.loadingChapterIndex = undefined;
    this.ctx.renderState.session.phase = 'failed';
    this.ctx.renderState.overlay.failureCode = code;
    this.ctx.renderState.overlay.failureHint = message;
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
    if (!this.mountedState || this.ctx.renderState.pageTurn.pageTurnSettlementActive) return;
    const chapter = this.ctx.renderState.published.currentChapter;
    const chapterIndex = chapter !== undefined ? chapter.chapterIndex : this.refreshChapterIndex();
    if (chapterIndex === undefined) return;
    const offset = this.ctx.renderState.continuousActive() ? this.ctx.renderState.published.continuousVisibleScalar :
      (this.ctx.renderState.published.currentPage?.startScalar ?? 0);
    this.ctx.shared.autoPage.pause('touch');
    const scope: RemoteReadingPositionScope | undefined = chapter === undefined ||
      chapter.bodyVersion === undefined || chapter.processingVersion === undefined ? undefined : {
      sourceId: chapter.sourceId, bookId: chapter.bookId, chapterIndex: chapter.chapterIndex,
      bodyVersion: chapter.bodyVersion, processingVersion: chapter.processingVersion,
    };
    const context = this.ctx.route.positionContextForScope(scope, chapterIndex, offset, chapter?.directoryTargetProof);
    this.ctx.shared.directoryOps.selectAnchor(
      chapterIndex,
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

  private refreshChapterIndex(): number | undefined {
    const published = this.ctx.renderState.published;
    if (published.activeChapterIndex >= 0) return published.activeChapterIndex;
    const loading = this.ctx.renderState.session.loadingChapterIndex;
    if (loading !== undefined && loading >= 0) return loading;
    const requested = this.ctx.route.requestedChapterIndex();
    if (requested !== undefined && requested >= 0) return requested;
    const navigation = published.catalogNavigation;
    return navigation !== undefined ? navigation.current.index : undefined;
  }

  showDirectoryRecovery(message: string, label?: string, retry?: () => void): void {
    const expectedLifecycle = this.lifecycleToken;
    this.retryCachedChapter = retry === undefined ? undefined : (): void => {
      if (!this.currentMount(expectedLifecycle) || this.exitingState) return;
      retry();
    };
    this.ctx.renderState.overlay.readerRecoveryActionLabel = label !== undefined && label.trim().length > 0 ? label : '重试';
    this.ctx.renderState.overlay.readerRecoveryView = {
      message,
      visible: true,
      canRetry: retry !== undefined,
      generation: this.ctx.renderState.overlay.readerRecoveryView.generation + 1,
    };
  }

  progressGateway(): ReadingSessionGateway {
    if (this.gateway === undefined) throw new Error('READER_SESSION_GATEWAY_NOT_READY');
    return this.gateway;
  }

  gatewayOrUndefined(): ReadingSessionGateway | undefined { return this.gateway; }

  updateBookmarksCache(bookmarks: LocalReadingBookmark[]): void {
    this.ctx.renderState.published.chapterBookmarks = bookmarks.slice();
    this.effects.onBookmarkDirectoryChanged();
  }

  // ---- Mount & Unmount ----

  private currentMount(lifecycle: number): boolean {
    return this.mountedState && lifecycle === this.lifecycleToken && this.localActivation?.() !== false;
  }

  private activateMount(): void {
    this.localActivation = this.ctx.route.sourceId() === this.ctx.localSourceId
      ? this.ctx.shared.replaceRuntime.currentLibraryActivationChecker() : undefined;
    this.mountedState = true;
  }

  beginMountSession(): void {
    this.retryCachedChapter = undefined;
    this.lifecycleToken += 1;
    this.activateMount();
    this.exitingState = false;
    this.ctx.renderState.published.suppressInitialUnverifiedPersist = false;
    this.ctx.shared.exitProgress.resetExitDelivery();
    this.readyState = false;
    this.sessionOpenedAtMs = Date.now();
    this.ctx.renderState.session.mounted = true;
    this.ctx.renderState.session.exitRequested = false;
    this.ctx.renderState.session.phase = 'loading';
    this.syncPublishedLifecycle();
    this.ctx.renderState.overlay.readerRecoveryRequested = false;
    this.ctx.renderState.overlay.failureCode = '';
    this.ctx.renderState.overlay.readerRecoveryActionLabel = '重试';
    this.ctx.renderState.overlay.readerRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };

    this.exitRegistrationCleanup = this.ctx.route.registerExit();
  }

  finishMountSession(): void {
    this.syncReadingRecordClock();

    const retained = this.ctx.route.entryPresentationProvider();
    this.entryPresentation = retained;
    this.startupTraceId += 1;
    const lifecycle = this.lifecycleToken;
    this.hydration.beginMount(lifecycle, this.startupTraceId);
    const selection = this.ctx.route.chapterSelectionToken();
    const current = (): boolean => this.currentMount(lifecycle) && !this.exitingState &&
      selection === this.ctx.route.chapterSelectionToken();
    void this.tryRestorePersistedFirstFrame(lifecycle).then(async (outcome: ReadingFirstBuild): Promise<void> => {
      if (outcome === 'unavailable' && current()) await loadInitialReading(lifecycle, this.initialChapterHost());
    }).catch((error: Error): void => {
      if (current()) this.onSessionFailure(error, lifecycle);
    });
  }

  unmountSession(): void {
    this.mountedState = false;
    this.readyState = false;
    this.lifecycleToken += 1;
    this.ctx.renderState.session.mounted = false;
    this.syncPublishedLifecycle();
    this.hydration.retireMount();
    this.retryCachedChapter = undefined;
    this.exitRegistrationCleanup?.();
    this.exitRegistrationCleanup = undefined;
  }

  beginIdentityChange(): void {
    this.retryCachedChapter = undefined;
    this.lifecycleToken += 1;
    this.ctx.route.advanceChapterSelectionToken();
    this.exitingState = false;
    this.ctx.renderState.session.exitRequested = false;
    this.ctx.renderState.session.loadingChapterIndex = undefined;
    this.ctx.renderState.overlay.readerRecoveryRequested = false;
    this.ctx.renderState.overlay.failureCode = '';
    this.ctx.renderState.overlay.readerRecoveryActionLabel = '重试';
    this.ctx.renderState.overlay.readerRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
    this.mountedState = false;
    this.readyState = false;
    this.ctx.renderState.session.mounted = false;
    this.ctx.renderState.session.phase = 'loading';
    this.syncPublishedLifecycle();
  }

  resumeMountAfterIdentityChange(): void {
    this.activateMount();
    this.ctx.renderState.session.mounted = true;
    this.syncPublishedLifecycle();
  }

  finishIdentityChange(): void {
    this.syncReadingRecordClock();
    this.exitRegistrationCleanup?.();
    this.exitRegistrationCleanup = this.ctx.route.registerExit();
    this.hydration.beginMount(this.lifecycleToken, ++this.startupTraceId);
    void loadInitialReading(this.lifecycleToken, this.initialChapterHost());
  }

  syncReadingRecordClock(): void {
    const lifecycle = this.lifecycleToken;
    const current = (): boolean => this.currentMount(lifecycle) && !this.exitingState &&
      this.ctx.route.appForeground() && this.ctx.route.windowChromeActive() && this.ctx.route.isReaderIdentityCurrent();
    if (current()) this.ctx.shared.readingRecordHost.begin(current);
    else this.ctx.shared.readingRecordHost.retire();
  }

  handoffBeforeRetiringPlayback(): void {
    this.ctx.shared.directoryJumpProof.clear();
    this.ctx.shared.readingRecordHost.retire();
    this.handoffReadingPosition(
      this.effects.captureExitSpeech()?.capture(),
      (error: Error): void => this.reportExitFailure('progress', error),
    );
    this.ctx.shared.progressProducers.retireContinuous();
  }

  resetRetiredSession(): void {
    this.playbackChapterSelection = undefined;
    this.ctx.shared.exitProgress.resetProgress();
    this.ctx.shared.exitProgress.invalidateWrite();
    this.ctx.shared.exitProgress.resetExitDelivery();
    this.lastRestoredProgress = undefined;
    this.ctx.renderState.published.suppressInitialUnverifiedPersist = false;
    this.lastRequestedBookmark = undefined;
    this.entryPresentation = undefined;
    this.ctx.renderState.published.catalogNavigation = undefined;
    this.resumeOnlyChapterIndex = undefined;
    this.ctx.renderState.published.catalogPending = false;
    this.continuousEntryChapter = undefined;
    this.ctx.renderState.published.activeChapterIndex = -1;
    this.activeChapterTitleValue = '';
    this.ctx.renderState.published.chapterBookmarks = [];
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
    return (): boolean => this.currentMount(lifecycle) &&
      selection === this.ctx.route.chapterSelectionToken() && this.ctx.route.isReaderIdentityCurrent() &&
      this.ctx.renderState.published.currentChapter === chapter;
  }

  closeGateway(): void {
    this.remoteSessionSubscription?.();
    this.remoteSessionSubscription = undefined;
    this.gateway?.releaseProgressOwnerIfIdle();
    this.gateway = undefined;
    this.gatewayIdentity = undefined;
  }

  private handoffReadingPosition(
    spoken: ReaderTtsProgressCommit | undefined,
    onFailure?: (error: Error) => void,
  ): void {
    const gateway = this.gateway;
    const identity = this.gatewayIdentity;
    if (gateway === undefined || identity === undefined) return;
    const published = this.ctx.renderState.published;
    const publishedChapter = published.currentChapter;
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
        continuous: this.ctx.renderState.continuousActive(),
        suppressInitialUnverifiedPersist: this.ctx.renderState.published.suppressInitialUnverifiedPersist,
        ttsOwnsPosition: (): boolean => this.ctx.renderState.ttsFollowActive(),
        visibleCurrent: (): boolean => published.currentPage !== undefined,
        visibleScalar: (): number => published.currentPage?.startScalar ?? 0,
        continuousScalar: (): number => {
          this.effects.sampleContinuousAnchor?.();
          return published.continuousVisibleScalar;
        },
        scalarCount: (): number => readingChapterLayoutMap(chapter).scalarCount(),
        layout: (): CoreReadingLayout =>
          this.ctx.shared.pageGeometry.progressLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
      };
    }, onFailure);
  }

  private installGateway(gateway: ReadingSessionGateway, identity: ReadingProgressIdentity, lifecycle: number): void {
    this.remoteSessionSubscription?.();
    const previousGateway = this.gateway;
    this.remoteSessionSubscription = gateway.observeRemoteSession((session: RemoteReadingSession): void => {
      if (this.gateway === gateway && lifecycle === this.lifecycleToken &&
        this.ctx.route.matchesReaderIdentity(identity.sourceId, identity.bookId)) this.ctx.route.onRemoteSessionReady(session);
    });
    gateway.attachLiveSession();
    if (previousGateway !== undefined && previousGateway !== gateway) {
      previousGateway.releaseProgressOwnerIfIdle();
    }
    this.gateway = gateway;
    this.gatewayIdentity = identity;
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
        catalogPending: (): boolean => this.ctx.renderState.published.catalogPending,
        currentToc: (): LocalReadingTocEntry[] => this.tocEntries,
        protectedWindow: (): ReadingCatalogProtectedWindow => ({
          bodies: [current],
          discardUnprotectedPreparations: this.effects.discardCatalogPreparations,
        }),
        admitSession: (): boolean => this.mountedState && this.ctx.route.isReaderIdentityCurrent(),
        beginCatalogUpdate: (): void => {
          this.ctx.renderState.published.catalogPending = false;
          this.ctx.renderState.session.entryCatalogLoadFailed = false;
          this.ctx.renderState.published.catalogNavigation = undefined;
        },
        installCatalog: (newEntries, chapter): void => {
          if (this.resumeOnlyChapterIndex === chapter.chapterIndex &&
            this.gateway?.reconcileResumeChapter(chapter, newEntries) === 'verified') {
            this.resumeOnlyChapterIndex = undefined;
          }
          this.installEntryCatalog(newEntries, chapter, this.resumeOnlyChapterIndex);
        },
        afterAdmitted: (): void => { this.effects.onCatalogUpdated?.(); },
      },
    );
  }

  // Initial hydration owns route targets until it has admitted the first chapter.
  onRequestedChapterChanged(): void {
    if (!this.mountedState || !this.readyState) return;
    const requested = this.ctx.route.requestedChapterIndex();
    if (requested === undefined) return;
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.effects.deferRequestedChapter();
      return;
    }
    this.openChapterByIndex(requested, 0, 'toc');
  }

  onRequestedBookmarkAnchorChanged(): void {
    if (!this.mountedState || !this.readyState) return;
    const anchor = this.ctx.route.requestedBookmarkAnchor();
    if (anchor === undefined || anchor === this.lastRequestedBookmark) return;
    this.lastRequestedBookmark = anchor;
    const positionContext = this.ctx.route.positionContextForScope(
      anchor.positionScope,
      anchor.chapterIndex,
      anchor.chapterOffset,
      anchor.directoryTargetProof,
    );
    this.openChapterByIndex(anchor.chapterIndex, anchor.chapterOffset, 'bookmark', undefined, undefined, positionContext);
  }

  retryLoad(): void {
    const retry = this.retryCachedChapter;
    this.retryCachedChapter = undefined;
    if (retry !== undefined) { retry(); return; }
    this.entryPreferences.restartEntry();
    this.syncReadingRecordClock();
  }

  private currentAnchorScalar(): number {
    if (this.ctx.renderState.continuousActive()) {
      this.effects.sampleContinuousAnchor?.();
      return this.ctx.renderState.published.continuousVisibleScalar;
    }
    return this.ctx.renderState.published.currentPage?.startScalar ?? 0;
  }

  reloadCurrentChapter(reason: string): void {
    if (!this.mountedState || this.exitingState) return;
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive && this.effects.deferReplaceReload !== undefined) {
      this.effects.deferReplaceReload();
      return;
    }
    const chapterIndex = Math.max(0, this.activeChapterIndex());
    const anchorOffset = this.currentAnchorScalar();
    const current = this.ctx.renderState.published.currentChapter;
    const scope: RemoteReadingPositionScope | undefined =
      current !== undefined && current.chapterIndex === chapterIndex &&
      current.bodyVersion !== undefined && current.bodyVersion.length > 0 ? {
        sourceId: current.sourceId,
        bookId: current.bookId,
        chapterIndex: current.chapterIndex,
        bodyVersion: current.bodyVersion,
        processingVersion: current.processingVersion ?? '',
      } : undefined;
    const positionContext = this.ctx.route.positionContextForScope(
      scope,
      chapterIndex,
      anchorOffset,
      current?.directoryTargetProof,
    );
    this.openChapterByIndex(chapterIndex, anchorOffset, reason, undefined, undefined, positionContext, true);
  }

  // ---- Initial hydration host & persisted entry ----

  private async tryRestorePersistedFirstFrame(lifecycle: number): Promise<ReadingFirstBuild> {
    const preferencesReady = this.entryPreferences.admitCached();
    const settings = this.ctx.renderState.chrome.readerSettingsSnapshot;
    const metrics = ReaderWindowCoordinator.metrics();
    const width = metrics.windowRect.width;
    const height = metrics.windowRect.height;
    let candidateGateway: ReadingSessionGateway | undefined;
    let candidateInstalled = false;
    const read: () => ReadingFirstFrameRead = () => {
      const sourceId = this.ctx.route.sourceId();
      const bookId = this.ctx.route.bookId();
      const selection = this.ctx.route.chapterSelectionToken();
      const isCurrent = (): boolean => this.currentMount(lifecycle) && !this.exitingState &&
        selection === this.ctx.route.chapterSelectionToken() && this.ctx.route.matchesReaderIdentity(sourceId, bookId);
      const source: ReadingSessionSource = sourceId === this.ctx.localSourceId ? { kind: 'local' } : {
        kind: 'remote', session: this.ctx.route.remoteSession(), seed: this.ctx.route.remoteBookSeed(),
        onSessionReady: (session: RemoteReadingSession): void => {
          if (isCurrent()) this.ctx.route.onRemoteSessionReady(session);
        },
      };
      const gateway = this.sessionDeps?.createGateway !== undefined
        ? this.sessionDeps.createGateway(sourceId, bookId, source, this.ctx.shared.replaceRuntime)
        : new ReadingSessionGateway(sourceId, bookId, source, this.ctx.shared.replaceRuntime);
      candidateGateway = gateway;
      let anchorOffset = 0;
      let anchorProgress = 0;
      return {
        sourceId,
        bookId,
        requestedChapter: this.ctx.route.requestedChapterIndex(),
        bookmark: this.ctx.route.requestedBookmarkAnchor(),
        pendingProgress: (): LocalReadingProgressState | undefined => gateway.pendingPresentedProgress(),
        navigationMode: settings.navigationMode,
        isCurrent,
        windowIsCurrent: (): boolean => ReaderWindowCoordinator.metrics().revision === metrics.revision,
        read: (chapterIndex, isCurrent, context) => (this.sessionDeps?.readFirstFrame ?? readPreparedReadingEntrySnapshot)(
          this.ctx.shared.replaceRuntime as ReadingGatewayRuntime,
          sourceId,
          bookId,
          chapterIndex,
          isCurrent,
          readingParagraphBoundaryMode(sourceId, this.ctx.route.bookKind()),
          context,
        ),
        install: (snapshot: ReadingEntrySnapshot): boolean => {
          if (!isCurrent() || !snapshot.isCurrent() || !snapshot.chapter.bodyVersion || !snapshot.chapter.processingVersion ||
            !this.admitEntryResume(snapshot)) {
            gateway.releaseProgressOwnerIfIdle();
            return false;
          }
          gateway.admitPreparedEntry(snapshot);
          this.installGateway(gateway, { sourceId, bookId }, lifecycle);
          candidateInstalled = true;
          return true;
        },
        publish: (entry): void => {
          this.ctx.renderState.published.catalogNavigation = entry.snapshot.navigation;
          this.installEntryCatalog(entry.entries, entry.snapshot.chapter, this.resumeOnlyChapterIndex, { sourceId, bookId });
          this.ctx.renderState.published.activeChapterIndex = entry.snapshot.chapter.chapterIndex;
          this.activeChapterTitleValue = entry.snapshot.chapter.chapterTitle;
          this.ctx.renderState.chrome.chapterTitle = entry.snapshot.chapter.chapterTitle;
          const anchor = resolveReadingChapterOpeningAnchor(entry.snapshot.chapter, entry.map, entry.progress, entry.requestedScalar);
          anchorOffset = anchor.offset;
          anchorProgress = anchor.progress;
          this.ctx.renderState.published.suppressInitialUnverifiedPersist = entry.progress?.kind === 'missing' && entry.progress.pendingRestoreUnverified === true;
          this.ctx.renderState.published.catalogPending = true;
          this.ctx.renderState.session.entryCatalogLoading = true;
        },
        measure: (): 'ready' | 'deferred' | 'failed' => {
          const chapter = this.ctx.shared.chapterWindow.get(this.activeChapterIndex());
          if (chapter === undefined) return 'failed';
          this.captureContinuousEntryAnchor(chapter, anchorOffset);
          this.effects.measureEntry(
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
    try {
      return await this.hydration.restoreFirstFrame(lifecycle, {
        appearanceReady: preferencesReady,
        settingsReady: preferencesReady,
        viewportReady: metrics.ready && width > 0 && height > 0,
        fontReady: (): boolean => this.entryPreferences.fontReady(),
        sourceSwitchPending: (this.ctx.route.sourceSwitchTransactionId()?.length ?? 0) > 0,
        supportsPreparedEntry: (): boolean => this.ctx.shared.replaceRuntime.supportsCoreCapability('reading.entry.firstFrame.v1'),
        screenDirection: settings.screenDirection,
        width,
        height,
      }, read);
    } finally {
      if (!candidateInstalled && candidateGateway !== undefined && candidateGateway !== this.gateway) {
        candidateGateway.releaseProgressOwnerIfIdle();
      }
    }
  }

  private installEntryCatalog(entries: LocalReadingTocEntry[], chapter: ReadingSessionChapter,
    resumeOnly?: number, captured?: ReadingProgressIdentity): void {
    this.admitTocEntries(entries);
    this.ctx.shared.chapterWindow.configure(captured?.sourceId ?? this.ctx.route.sourceId(),
      captured?.bookId ?? this.ctx.route.bookId(), this.chapterOrder(), resumeOnly);
    this.ctx.shared.chapterWindow.setCurrent(chapter);
  }

  private admitEntryResume(snapshot: ReadingEntrySnapshot): boolean {
    const chapter = snapshot.chapter;
    if (!snapshot.isCurrent() || !this.ctx.route.matchesReaderIdentity(chapter.sourceId, chapter.bookId)) return false;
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

  private initialChapterHost(): ReadingInitialChapterPorts {
    const sourceId = this.ctx.route.sourceId();
    const bookId = this.ctx.route.bookId();
    const active = (lc: number, sel: number): boolean =>
      this.currentMount(lc) && !this.exitingState && sel === this.ctx.route.chapterSelectionToken() &&
      this.ctx.route.matchesReaderIdentity(sourceId, bookId);
    return {
      selection: {
        token: (): number => this.ctx.route.chapterSelectionToken(),
        isActive: active,
        hasFailed: (): boolean => this.ctx.renderState.session.phase === 'failed',
        target: (): InitialReadingSelection => ({
          chapterIndex: this.ctx.route.requestedChapterIndex(),
          bookmark: this.ctx.route.requestedBookmarkAnchor(),
        }),
        positionContext: (bookmark: ReaderBookmarkAnchorRequest): RemoteReadingPositionContext | undefined =>
          this.ctx.route.positionContextForScope(bookmark.positionScope, bookmark.chapterIndex, bookmark.chapterOffset, bookmark.directoryTargetProof),
      },
      session: {
        bookId: (): string => bookId,
        isLocal: (): boolean => sourceId === this.ctx.localSourceId,
        rematerializeLocalBook: (current: () => boolean): Promise<boolean> =>
          ReadingEntryHost.recoverRetainedLocalBook(this.ctx.shared.replaceRuntime, bookId, current),
        sourceSwitchRequested: (): boolean => (this.ctx.route.sourceSwitchTransactionId()?.length ?? 0) > 0,
        remoteSession: (): RemoteReadingSession | undefined => this.ctx.route.remoteSession(),
        activeGateway: () => this.progressGateway(),
        ensureSession: async (lc: number, sel: number): Promise<void> => {
          const current = (): boolean => active(lc, sel);
          if (!current()) return;
          if (this.gateway !== undefined) return;
          const runtime: ReadingGatewayRuntime = this.ctx.shared.replaceRuntime as ReadingGatewayRuntime;
          const opened = await (this.sessionDeps?.openGateway ?? ReadingSessionGateway.open)({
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
          else opened?.releaseProgressOwnerIfIdle();
        },
        retirePreparedSession: (): void => { this.handoffPendingProgress(); this.closeGateway(); },
      },
      layout: {
        loadAppearance: this.entryPreferences.loadAppearance,
        loadSettings: this.entryPreferences.loadSettings,
        paragraphBoundaryMode: (): ReadingParagraphBoundaryMode =>
          readingParagraphBoundaryMode(this.ctx.route.sourceId(), this.ctx.route.bookKind()),
        startTrace: (lc: number): void => this.hydration.startTrace(lc),
        trace: (phase: string, lc: number): void => this.hydration.trace(lc, phase),
      },
      catalog: {
        clearChapterWindow: (): void => this.ctx.shared.chapterWindow.clear(),
        loadToc: (isCurrent: () => boolean): Promise<LocalReadingToc> =>
          this.progressGateway().loadToc(this.ctx.route.bookId(), isCurrent),
        admitFullToc: (entries: LocalReadingTocEntry[]): void => this.admitTocEntries(entries),
        admitSnapshotToc: (snapshot: ReadingEntrySnapshot): boolean => {
          if (!this.admitEntryResume(snapshot)) return false;
          this.ctx.renderState.published.catalogNavigation = snapshot.navigation;
          this.admitTocEntries(readingEntryToc(snapshot));
          this.ctx.renderState.published.catalogPending = true;
          this.ctx.renderState.session.entryCatalogLoading = true;
          return true;
        },
        configureChapterWindow: (): void => {
          this.ctx.shared.chapterWindow.configure(this.ctx.route.sourceId(), this.ctx.route.bookId(), this.chapterOrder(),
            this.resumeOnlyChapterIndex);
        },
        readableToc: (): LocalReadingTocEntry[] => this.tocEntries,
      },
      opening: {
        restoreProgress: (progress: LocalReadingProgressState | undefined): void => {
          this.lastRestoredProgress = progress;
          this.ctx.renderState.published.suppressInitialUnverifiedPersist = progress?.kind === 'missing' && progress.pendingRestoreUnverified === true;
        },
        openInitialChapter: (request: InitialReadingOpenRequest): Promise<void> => this.openInitialChapter(request),
        fail: (error: Error, lc: number): void => this.onSessionFailure(error, lc),
      },
    };
  }

  private async openInitialChapter(request: InitialReadingOpenRequest): Promise<void> {
    const lifecycleToken = request.lifecycleToken;
    await request.layoutReady;
    if (!this.currentMount(lifecycleToken) || this.exitingState || !this.ctx.route.isReaderIdentityCurrent() ||
      request.selectionToken !== this.ctx.route.chapterSelectionToken()) return;
    const restored = this.lastRestoredProgress;
    await this.loadAndPresentChapter(
      request.chapterIndex,
      request.offset,
      request.selectionToken,
      lifecycleToken,
      request.positionContext,
      false,
      restored, undefined, undefined, true,
    );
    if (this.lastRestoredProgress === restored) this.lastRestoredProgress = undefined;
  }

  // ---- Chapter acquisition & navigation ----

  openTocItem(index: number): void {
    this.openChapterByIndex(index, 0, 'toc');
  }

  nextChapter(): void {
    const next = this.ctx.shared.chapterWindow.adjacentChapterIndex(this.activeChapterIndex(), 1);
    if (next !== undefined) this.openChapterByIndex(next, 0, 'next-chapter');
  }

  previousChapter(): void {
    const prev = this.ctx.shared.chapterWindow.adjacentChapterIndex(this.activeChapterIndex(), -1);
    if (prev !== undefined) this.openChapterByIndex(prev, undefined, 'prev-chapter', undefined, 1);
  }

  openChapterByIndex(chapterIndex: number, offset: number | undefined, source: string = 'navigation',
    automaticGeneration?: number, requestedProgress?: number,
    explicitPositionContext?: RemoteReadingPositionContext, refreshContent: boolean = false): void {
    if (!this.mountedState || this.exitingState) return;
    this.retryCachedChapter = undefined;
    const request = this.playbackChapterRequest(source, automaticGeneration);
    if (request?.current() === false) return;
    if (source !== 'tts') this.ctx.renderState.published.suppressInitialUnverifiedPersist = false;
    const contextOffset = offset ?? 0;
    const resolvedPositionContext = explicitPositionContext ??
      this.ctx.route.positionContextForScope(undefined, chapterIndex, contextOffset);
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      const deferred = new ReaderDeferredChapterSelection(
        chapterIndex,
        offset,
        contextOffset <= 0 && requestedProgress === undefined,
        source !== 'tts',
        requestedProgress,
        this.ctx.renderState.chrome.controlOpenRevision,
        true,
        refreshContent,
        resolvedPositionContext,
      );
      deferred.playbackRequest = request;
      this.effects.deferChapterSelection(deferred);
      return;
    }
    this.effects.retireNavigationPlayback(request?.owner);
    this.effects.invalidateChapterTurn(source === 'tts');
    const selectionToken = this.ctx.route.advanceChapterSelectionToken();
    const playback: ReadingPlaybackChapterSelection | undefined = request === undefined ? undefined :
      { request, selection: selectionToken, lifecycle: this.lifecycleToken, originLayoutSignature: this.playbackOriginLayout() };
    this.playbackChapterSelection = playback;
    void this.loadAndPresentChapter(chapterIndex, offset, selectionToken, this.lifecycleToken, resolvedPositionContext,
      refreshContent, undefined, requestedProgress, playback)
      .catch((error: Error): void => {
        hilog.error(0x5244, 'Reader', 'Open chapter(%{public}s) failed: %{private}s', source, errorMessageOf(error));
        this.onSessionFailure(error, this.lifecycleToken);
      });
  }

  applyDeferredChapterSelection(selection: ReaderDeferredChapterSelection): void {
    const playback = selection.playbackRequest;
    if (playback !== undefined) {
      if (playback.current()) {
        this.openChapterByIndex(selection.chapterIndex, selection.chapterOffset,
          playback.owner === 'speech' ? 'tts' : 'autoTimer', playback.automaticGeneration, selection.requestedProgress);
      }
      return;
    }
    if (selection.stopTts) this.ctx.renderState.published.suppressInitialUnverifiedPersist = false;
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

  private playbackChapterRequest(source: string, automaticGeneration?: number): ReadingPlaybackChapterRequest | undefined {
    if (source === 'autoTimer' && automaticGeneration !== undefined) {
      return { owner: 'automaticPage', automaticGeneration, current: (): boolean => {
        const page = this.ctx.shared.autoPage.snapshot();
        return page.status === 'running' && page.generation === automaticGeneration;
      } };
    }
    if (source !== 'tts') return undefined;
    const original = this.ctx.renderState.session.ttsState;
    return { owner: 'speech', current: (): boolean => {
      const current = this.ctx.renderState.session.ttsState;
      const live = current.status === 'playing' || current.status === 'preparing' || current.status === 'paused' ||
        current.status === 'resuming' || current.status === 'interrupted';
      return live && original.sessionGeneration === current.sessionGeneration &&
        original.positionGeneration === current.positionGeneration;
    } };
  }

  private playbackOriginLayout(): string {
    return this.ctx.shared.pageGeometry.sessionPaginationLayoutSignature(
      this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
  }

  private restoreDisplayedChapterSelection(selection: number): boolean {
    const published = this.ctx.renderState.published;
    this.ctx.renderState.session.loadingChapterIndex = undefined;
    this.continuousEntryChapter = undefined;
    if (published.currentChapter !== undefined && published.currentPage !== undefined) {
      published.materializedSelectionToken = selection;
      published.publishedSelectionToken = selection;
      return true;
    }
    return false;
  }

  retireStalePlaybackChapter(): void {
    const lease = this.playbackChapterSelection;
    if (lease === undefined) return;
    const published = this.ctx.renderState.published;
    const selection = this.ctx.route.chapterSelectionToken();
    const disposition = readingPlaybackChapterDisposition(lease, this.mountedState && this.ctx.route.isReaderIdentityCurrent(),
      this.exitingState, selection, this.lifecycleToken, published.selectionPublished(selection));
    if (disposition === 'current') return;
    this.playbackChapterSelection = undefined;
    if (disposition !== 'restore') return;
    this.effects.invalidateChapterTurn();
    this.effects.finishChapterPresentation(lease.lifecycle, lease.selection);
    published.retainedChapterFrame = undefined;
    if (this.restoreDisplayedChapterSelection(selection) && published.currentChapter !== undefined && published.currentPage !== undefined) {
      this.effects.indexVisibleChapterImages(published.currentChapter);
      const continuous = this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode === 'continuous';
      if (lease.originLayoutSignature !== this.playbackOriginLayout()) {
        this.effects.reprojectRestoredChapter(continuous ? published.continuousVisibleScalar : published.currentPage.startScalar);
      } else if (continuous) {
        this.effects.rebuildContinuous(true);
      }
    }
    if (lease.request.automaticGeneration !== undefined) this.ctx.shared.autoPage.retryTurn(lease.request.automaticGeneration);
    this.effects.resumePaging();
  }

  loadChapterForPreparation(
    chapterIndex: number,
    selectionToken: number,
    lifecycleToken: number,
    onLoaded: (chapter: ReadingSessionChapter) => void,
    onError: (error: Error) => void,
  ): void {
    const isCurrent = (): boolean =>
      this.currentMount(lifecycleToken) &&
      selectionToken === this.ctx.route.chapterSelectionToken() &&
      this.ctx.route.isReaderIdentityCurrent();
    if (!isCurrent()) return;
    const cached = this.ctx.shared.chapterWindow.get(chapterIndex);
    if (cached !== undefined) {
      onLoaded(cached);
      return;
    }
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
    playback?: ReadingPlaybackChapterSelection,
    initialOpening: boolean = false,
  ): Promise<void> {
    if (!this.currentMount(lifecycleToken)) return;
    this.ctx.renderState.session.loadingChapterIndex = chapterIndex;
    const loadSource = this.ctx.route.sourceId() === this.ctx.localSourceId ? 'local' :
      this.ctx.shared.chapterWindow.get(chapterIndex) !== undefined && !refreshContent ? 'cache' : 'coldRemote';
    this.effects.beginChapterPresentation(chapterIndex, lifecycleToken, selectionToken, loadSource);
    const selectionCurrent = (): boolean =>
      this.currentMount(lifecycleToken) &&
      selectionToken === this.ctx.route.chapterSelectionToken() &&
      this.ctx.route.isReaderIdentityCurrent();
    const isCurrent = (): boolean => selectionCurrent() && !this.exitingState &&
      (playback === undefined || this.playbackChapterSelection === playback &&
        readingPlaybackChapterDisposition(playback, this.mountedState, this.exitingState,
          this.ctx.route.chapterSelectionToken(), this.lifecycleToken, false) === 'current');
    const gateway = this.progressGateway();
    let contentCurrent = gateway.captureEntryContentValidity();
    const restored = restoredProgress?.kind === 'restored' && restoredProgress.progress.chapterIndex === chapterIndex
      ? restoredProgress.progress : undefined;
    let openingProgress = restored === undefined ? undefined : restoredProgress;
    this.pendingVersionRefreshChapter = undefined;
    const previousChapter = this.ctx.renderState.published.currentChapter;
    let offset = requestedOffset;
    let openedChapter: ReadingSessionChapter | undefined;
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
        contentCurrent: (): boolean => contentCurrent(),
        restartPreparedEntry: (): Promise<void> => this.hydration.restartPreparedEntry(
          lifecycleToken,
          selectionToken,
          Promise.resolve(),
          this.initialChapterHost(),
        ),
      },
      {
        chapterReady: (): void => this.effects.chapterBodyReady(lifecycleToken, selectionToken),
        loadChapter: async (ctx: RemoteReadingPositionContext | undefined): Promise<ReadingSessionChapter> => {
          const chapter = await gateway.loadChapter(this.ctx.route.bookId(), chapterIndex, isCurrent,
            refreshContent, ctx, undefined, this.ctx.route.confirmChapterPay);
          if (refreshContent) contentCurrent = gateway.captureEntryContentValidity();
          openedChapter = chapter;
          return chapter;
        },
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
          openedChapter = admittedChapter;
          if (playback === undefined) {
            if (refreshContent) this.ctx.shared.chapterWindow.clear();
            this.ctx.shared.chapterWindow.setCurrent(admittedChapter);
            this.ctx.renderState.published.activeChapterIndex = admittedChapter.chapterIndex;
            this.activeChapterTitleValue = admittedChapter.chapterTitle;
            this.ctx.renderState.session.loadingChapterIndex = undefined;
          }
          const anchor = resolveReadingChapterOpeningAnchor(admittedChapter, projection.map, openingProgress, offset, requestedProgress);
          this.captureContinuousEntryAnchor(admittedChapter, anchor.offset);
          this.effects.measureEntry(
            admittedChapter,
            anchor.offset,
            anchor.progress,
            selectionToken,
            lifecycleToken,
            playback === undefined ? undefined : isCurrent,
          );
        },
        fail: async (error: Error): Promise<void> => {
          if (!isCurrent()) return;
          this.effects.finishChapterPresentation(lifecycleToken, selectionToken);
          const err = error instanceof Error ? error : new Error(errorMessageOf(error));
          if (initialOpening && loadSource === 'local' && isLocalBookUnmaterializedError(err)) throw err;
          if (err instanceof ChapterPayDeclinedError) {
            this.ctx.shared.directoryOps.selection.reset();
            if (this.restoreDisplayedChapterSelection(this.ctx.route.chapterSelectionToken())) {
              this.effects.resumePaging();
              if (playback !== undefined && playback.request.automaticGeneration !== undefined) {
                this.ctx.shared.autoPage.retryTurn(playback.request.automaticGeneration);
              }
              this.effects.drainTurnPreparation();
            } else if (this.ctx.renderState.published.currentChapter === undefined) {
              this.requestExit();
            }
            return;
          }
          if (err instanceof RemoteChapterCacheRefreshError) {
            this.ctx.shared.directoryOps.selection.reset();
            this.onSessionFailure(error, lifecycleToken, !err.refreshPreserved);
            if (err.refreshPreserved) return;
            this.retryCachedChapter = (): void => {
              if (!isCurrent()) return;
              const retrySelection = this.ctx.route.advanceChapterSelectionToken();
              void this.loadAndPresentChapter(chapterIndex, requestedOffset, retrySelection, lifecycleToken,
                err.positionContext ?? positionContext, true, restoredProgress, requestedProgress);
            };
            return;
          }
          if (this.ctx.shared.directoryOps.selection.ticket?.selectionToken === selectionToken) {
            this.ctx.shared.directoryOps.selection.recover(err, lifecycleToken);
          } else {
            this.onSessionFailure(err, lifecycleToken);
          }
        },
      },
    ).finally((): void => {
      if (playback !== undefined && this.playbackChapterSelection === playback) this.retireStalePlaybackChapter();
    });
    const refreshedBodyVersion = previousChapter !== undefined &&
      previousChapter.chapterIndex === openedChapter?.chapterIndex &&
      (previousChapter.bodyVersion !== openedChapter?.bodyVersion ||
        previousChapter.processingVersion !== openedChapter?.processingVersion);
    if (openedChapter !== undefined &&
      (openedChapter.positionMigration?.status === 'committed' || refreshedBodyVersion) &&
      this.currentMount(lifecycleToken) && !this.exitingState &&
      this.ctx.route.isReaderIdentityCurrent()) {
      const activeChapter = this.ctx.renderState.published.currentChapter;
      const versionMaterialized = activeChapter !== undefined &&
        activeChapter.chapterIndex === openedChapter.chapterIndex &&
        activeChapter.bodyVersion === openedChapter.bodyVersion &&
        activeChapter.processingVersion === openedChapter.processingVersion;
      if (versionMaterialized) {
        this.pendingVersionRefreshChapter = undefined;
        this.ctx.shared.directoryOps.refreshBookmarks(openedChapter, lifecycleToken, selectionToken);
      } else {
        this.pendingVersionRefreshChapter = openedChapter;
      }
    }
  }

  scheduleCatalog(): void {
    if (this.ctx.renderState.published.catalogPending || !this.mountedState) return;
    this.ctx.renderState.session.entryCatalogLoadFailed = false;
    this.ctx.renderState.published.catalogPending = true;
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
      this.ctx.renderState.published.catalogPending || this.ctx.renderState.session.contentMetrics !== undefined) return;
    const current = this.captureWindowSelection(chapter);
    const publishable = (): boolean => current() && this.gateway === gateway;
    void gateway.loadContentMetrics(chapter.bookId, publishable).then((metrics: LocalReadingContentMetrics | undefined): void => {
      if (!publishable() || metrics === undefined) return;
      validateContentMetricsAgainstToc(metrics, this.tocEntries);
      if (this.contentMetricIndex.forChapter(metrics, chapter.chapterIndex)?.scalarLength !== readingChapterLayoutMap(chapter).scalarCount()) return;
      this.ctx.renderState.session.contentMetrics = metrics;
    }).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Reading content metrics warning: %{private}s', errorMessageOf(error));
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

  completeEntryWindow(chapter: ReadingSessionChapter): Promise<void> {
    return this.hydration.expandWindow(chapter);
  }

  markReadingReady(chapter: ReadingSessionChapter, scalar: number): void {
    this.playbackChapterSelection = undefined;
    this.ctx.renderState.session.loadingChapterIndex = undefined;
    this.ctx.renderState.published.activeChapterIndex = chapter.chapterIndex;
    this.activeChapterTitleValue = chapter.chapterTitle;
    this.readyState = true;
    this.ctx.renderState.session.phase = 'ready';
    this.syncPublishedLifecycle();
    if (this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode === 'continuous') {
      const anchor = this.continuousEntryChapter === chapter ? this.continuousEntryScalar : scalar;
      this.effects.rebuildContinuous(true, anchor);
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
    this.entryPreferences.onChapterReady();
    this.effects.observePrefetch();
    const versionChanged = this.pendingVersionRefreshChapter === chapter;
    if (versionChanged) {
      this.pendingVersionRefreshChapter = undefined;
    }
    if ((chapter.positionMigration?.status === 'committed' || versionChanged) &&
      this.mountedState && !this.exitingState && this.ctx.route.isReaderIdentityCurrent()) {
      this.ctx.shared.directoryOps.refreshBookmarks(chapter, this.lifecycleToken,
        this.ctx.route.chapterSelectionToken());
    }
    this.effects.finishChapterTurn(readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode,
      this.ctx.renderState.published.continuousRenderContent) === 'continuous');
  }

  afterPageCommitted(chapterIndex: number, chapterTitle: string): void {
    this.ctx.renderState.published.activeChapterIndex = chapterIndex;
    this.activeChapterTitleValue = chapterTitle;
    this.ctx.route.onChapterCommitted(chapterIndex, chapterTitle);
  }

  recordCommittedProgress(stored: LocalReadingProgress): void {
    this.ctx.renderState.published.suppressInitialUnverifiedPersist = false;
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
      (): boolean => this.currentMount(lifecycle) &&
        this.ctx.route.isReaderIdentityCurrent() && this.ctx.route.chapterSelectionToken() === selection,
      (stored: LocalReadingProgress): void => {
        if (proof !== undefined) {
          this.ctx.shared.directoryJumpProof.acknowledge(selection, proof, stored.bookId, stored.chapterIndex);
        }
        this.recordCommittedProgress(stored);
      },
    );
    void this.ctx.shared.progressProducers.commitVisible(intent).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Visible progress commit warning: %{private}s', errorMessageOf(error));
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
      cancelRapidInput: this.effects.cancelTurnPreparationRetry,
      unknownTurnWrite: (): boolean => this.ctx.shared.exitProgress.writeActive || this.ctx.shared.progressProducers.continuousInFlight,
      handoffTurnWrite: (): void => this.handoffPendingProgress(),
      deferExit: this.effects.deferExit,
      releaseTurnRecoveryInput: this.effects.releaseTurnRecoveryInput,
      inputPhase: () => this.ctx.renderState.pageTurnInputPhase(),
      cancelTracking: this.effects.cancelTracking,
      retireBookmarkGesture: (): boolean => {
        this.effects.retireBookmarkGesture();
        return false;
      },
      rollbackUncommittedTurn: this.effects.rollbackUncommittedTurn,
      markRequested: (): void => {
        this.exitingState = true;
        this.ctx.renderState.session.exitRequested = true;
        this.syncPublishedLifecycle();
      },
      observePrefetch: (): void => this.effects.observePrefetch(),
      retireInputEffects: (): void => {
        this.effects.retirePointer();
        this.effects.retirePlaybackInput();
        this.cancelLaunch();
        const autoPage = this.ctx.shared.autoPage;
        autoPage.cancelPendingTurn();
        autoPage.dispose();
      },
      handoffDuration: (): void => {
        this.ctx.shared.readingRecordHost.retire();
      },
      speech: () => this.effects.captureExitSpeech(),
      handoffProgress: (spoken): void => this.handoffReadingPosition(
        spoken,
        (error: Error): void => this.reportExitFailure('progress', error),
      ),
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
          (): ReaderMaterializedChapterContext => context,
          (key): boolean => key.layoutSignature === signature,
          (): string => `${appearance.activeTheme}:${appearance.fontSize}:${appearance.lineHeightMultiplier}`,
          (): string => `${settings.navigationMode}:${readerPageTurnStyle(settings)}`,
          (): string => signature,
          (): number => this.ctx.route.uiContext().px2vp(1),
          undefined,
          this.ctx.renderState.published.catalogPending,
        );
        retainConfirmedReadingPage(retained);
      },
      exit: (): void => this.ctx.route.onExit(),
      reportFailure: (phase, error: Error): void => this.reportExitFailure(phase, error),
    });
  }

  private reportExitFailure(phase: 'duration' | 'progress' | 'speech' | 'retention', error: Error): void {
    const message = errorMessageOf(error);
    hilog.warn(0x5244, 'Reader', 'Exit phase=%{public}s warning: %{private}s', phase, message);
    if (phase === 'progress' &&
      !message.includes('READING_PRESENTED_PROGRESS_SUPERSEDED') &&
      !message.includes('READING_RETAINED_RECENCY_NOT_DISPATCHED')) {
      publishReaderTransientFeedbackFromHost(
        '阅读进度未能保存（存在更新记录或同步失败）',
        2200,
        'reader-exit-progress-failure',
      );
    }
  }

  onMeasurementFailed(error: Error): void {
    this.onSessionFailure(error, this.lifecycleToken);
  }

  private onSessionFailure(error: Error, lifecycle: number, canRetry: boolean = true): void {
    if (!this.currentMount(lifecycle)) return;
    this.retryCachedChapter = undefined;
    this.ctx.shared.autoPage.stop('lifecycle');
    const rawMessage = errorMessageOf(error);
    const kind = remoteReadingFailureKindOf(error);
    const gatewayError = error instanceof RemoteReadingGatewayError ? error : undefined;
    const publicationFailure = gatewayError?.diagnostic?.chapterPublicationFailure;
    const recoveryHint = gatewayError?.diagnostic?.recoveryHint;
    const hint = kind === 'LOCAL_BOOK_UNMATERIALIZED' && this.ctx.route.sourceId() === this.ctx.localSourceId
      ? localBookRematerializeFailureMessage(this.ctx.route.bookId())
      : readingFailureHint(diagnosticCodeOf(rawMessage), kind, publicationFailure, recoveryHint);
    const terminal = publicationFailure === 'SOURCE_SWITCH_POSITION_PROTECTION' ||
      kind === 'SOURCE_UNAVAILABLE' || kind === 'LOCAL_BOOK_UNMATERIALIZED' ||
      (gatewayError !== undefined && (gatewayError.category === 'SOURCE_DISABLED' ||
        gatewayError.category === 'SOURCE_UNAVAILABLE' || gatewayError.code === 'nonTextChapter'));
    const retryable = canRetry && !terminal;
    hilog.warn(0x5244, 'Reader', 'Reading startup failure trace=%{public}d message=%{private}s', this.startupTraceId, rawMessage);
    this.ctx.renderState.session.loadingChapterIndex = undefined;
    this.ctx.renderState.session.phase = 'failed';
    this.ctx.renderState.overlay.failureCode = rawMessage;
    this.ctx.renderState.overlay.failureHint = hint;
    this.ctx.renderState.overlay.readerRecoveryActionLabel = '重试';
    this.ctx.renderState.overlay.readerRecoveryView = {
      message: hint,
      visible: true,
      canRetry: retryable,
      generation: this.ctx.renderState.overlay.readerRecoveryView.generation + 1,
    };
    this.ctx.route.onReadingFailure(
      this.ctx.route.sourceId(),
      this.ctx.route.bookId(),
      rawMessage,
      kind,
    );
  }

  handleDirectoryOpenNavigation(): void {
    if (!this.mountedState || this.gateway === undefined) return;
  }
}
