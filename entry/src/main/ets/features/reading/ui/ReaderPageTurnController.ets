import type { AnimatorResult } from '@ohos.animator';
import curves from '@ohos.curves';
import type { UIContext } from '@ohos.arkui.UIContext';
import vibrator from '@ohos.vibrator';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingBookmark, LocalReadingProgress } from '../../../common/reading/LocalReadingFlowTypes';
import {
  readerPageTransitionUsesPreparedPages,
  readerPageTurnStyle,
  type ReaderPageTurnStyle,
} from '../../../common/reading/ReaderSettingsState';
import type { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { motionAnimateParam, readerMotionStandardCurve } from '../../../ui/foundation/MotionSpec';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import {
  readerAppColor,
  readerThemeDefinition,
  type ReaderThemeDefinition,
} from '../../../ui/foundation/ReaderThemeRegistry';
import { readerTransitionFrameSamplingEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import type { ReaderAppearanceSnapshot, ReaderAppearanceTheme } from '../application/ReaderAppearanceState';
import { lastVisibleReadingScalar, persistReaderMeasuredProgress } from '../application/ReadingEntryLifecycle';
import {
  CoreReadingAnchor,
  createCoreReadingLayout,
  type CoreReadingLayout,
} from '../application/ReadingMeasurementFacts';
import {
  ReaderPreparedPageSettlement,
  type ReaderPageTurnOriginReceipt,
  type ReaderPageTurnProgressGateway,
} from '../application/ReaderPreparedPageSettlement';
import {
  ReadingPageTurnCoordinator,
  type ReaderFrozenPageTurnProjection,
  type ReaderPageTurnDeferredWork,
  type ReaderPageTurnFrameEvidence,
  type ReaderPageTurnGestureRenderer,
  type ReaderPageTurnSlideHost,
  type ReaderPreparedNeighbourOwner,
  type ReaderRapidPageTurnHost,
} from '../application/ReadingPageTurnCoordinator';
import { readingChapterLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReaderDeferredChapterSelection } from '../presentation/ReaderChapterSelectionOwner';
import {
  READER_BOOKMARK_RIBBON_REST_EXPOSED_VP,
  ReaderBookmarkRibbonFrame,
  ReaderPageBookmarkSnapshot,
  readerBookmarkHintAlpha,
  readerBookmarkPageStatus,
  readerBookmarkRibbonPull,
  readerBookmarkRibbonRest,
  type ReaderBookmarkStatus,
  type ReaderPageBookmarkToggleRequest,
} from '../presentation/ReaderBookmarkProjection';
import {
  PreparedReaderPageTurn,
  ReaderPageTurnPreparation,
  ReaderPageTurnTarget,
  type ReaderAutomaticPageStart,
  type ReaderMaterializedChapterContext,
} from '../presentation/ReaderPagePresentationModels';
import type { ReaderPageTurnOrigin, ReaderTtsFollowLease } from '../presentation/ReaderReadingFollowTypes';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import {
  readerAppearanceSnapshotFontFamily,
  readerAppearanceChromeTone,
} from './ReaderAppearanceRenderStyle';
import {
  BOOK_TURN_PROFILE_AUTOMATIC,
  BOOK_TURN_PROFILE_MANUAL,
  BOOK_TURN_PROFILE_RAPID,
  BookTurnNativeBridge,
  BookTurnNativeEvent,
  beginBookTurnMotion,
  bookTurnInput,
  stopBookTurnMotion,
  updateBookTurnMotionInPlace,
} from './BookTurnNativeBridge';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import {
  READER_PAGE_CHROME_BATTERY_GAP,
  READER_PAGE_CHROME_BATTERY_WIDTH,
  type ReaderPageChromeLayoutSnapshot,
} from './ReaderPageChromeLayout';
import type { ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import { readerControlHostVisible } from './ReaderControlState';
import {
  createIdleReaderPageGestureState,
  readerBookTurnRuntimeSpec,
  readerRenderStageKind,
  resumeReaderPagePan,
  type ReaderBookTurnRuntimeSpec,
  type ReaderPageGesturePhase,
  type ReaderPageGestureState,
  type ReaderPageTapIntent,
  type ReaderPageTurnDirection,
  type ReaderPageTurnOutcome,
} from './ReaderPageGestureState';
import type { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import {
  ReaderPagePreparationQueue,
  type ReaderAdjacentPageEvidence,
  type ReaderPagePreparationAttempt,
  type ReaderPagePreparationPort,
} from './ReaderPhysicalPaginationOwner';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderBookmarkHintTone } from './ReadingRenderState';
import type { ReaderBookmarkGestureFinish, ReadingSessionContext } from './ReadingSessionContext';

const BOOKMARK_UNAVAILABLE_TIMEOUT_MS = 1800;

interface ReaderBookmarkGestureTicket {
  readonly id: number;
  readonly anchor: string;
  readonly chapterIndex: number;
  readonly contentVersion: string;
  readonly initialStatus: 'empty' | 'bookmarked';
}

export type ReaderBookmarkUnavailableReason = 'busy' | 'unavailable';

interface ReaderSlidingOrigin {
  readonly target: number;
  readonly generation: number;
  readonly chapterIndex: number;
  readonly pageStartScalar: number;
}

interface ReaderSettlementTimer {
  set: (delayMs: number, callback: () => void) => number;
  clear: (timer: number) => void;
}

export type ReaderDeferredTurnWork = ReaderPageTurnDeferredWork<ReaderDeferredChapterSelection, ReaderAppearanceSnapshot, boolean>;

/** Owns page-turn runtime, native book-turn coordination, preparation queue, gesture input, settlement and bookmark pull. */
export class ReaderPageTurnController {
  private readonly ctx: ReadingSessionContext;
  private readonly settlementTimer: ReaderSettlementTimer = {
    set: (delayMs: number, callback: () => void): number => setTimeout(callback, delayMs),
    clear: (timer: number): void => clearTimeout(timer),
  };
  private readonly settlement: ReaderPreparedPageSettlement<PreparedReaderPageTurn>;
  private readonly coordinator: ReadingPageTurnCoordinator<
    ReaderReadingLayoutSnapshot,
    PhysicalReadingPage,
    PreparedReaderPageTurn,
    ReaderDeferredChapterSelection,
    ReaderAppearanceSnapshot,
    boolean
  >;
  readonly bridge: BookTurnNativeBridge<PreparedReaderPageTurn>;
  private readonly preparationQueue: ReaderPagePreparationQueue;
  private readonly bookmarkTransientFeedback: ReaderTransientFeedback;

  private activePreparation: ReaderPageTurnPreparation | undefined = undefined;
  private automaticStart: ReaderAutomaticPageStart | undefined = undefined;
  private automaticPresentationGeneration: number = 0;
  private activePreparedOrigin: ReaderPageTurnOrigin = 'manual';
  private activePreparedAutoGeneration: number = 0;

  private activePointerId: number = -1;
  private pointerDown: boolean = false;
  private rollbackRevisionGeneration: number = -1;
  private pointerCompletionTimer: number = -1;
  private deferredResolutionPending: boolean = false;
  private pendingPointerDirection: ReaderPageTurnDirection | undefined = undefined;
  private pendingAutomaticDirection: ReaderPageTurnDirection | undefined = undefined;
  private slideCancelTimer: number = -1;
  private nativeSlideTimer: number = -1;
  private frozenLayout: ReaderReadingLayoutSnapshot | undefined = undefined;
  private originReceipt: ReaderPageTurnOriginReceipt | undefined = undefined;
  private slidingOrigin: ReaderSlidingOrigin | undefined = undefined;
  private activePerformanceTrace: string = '';

  // Bookmark pull gesture & ribbon state
  private bookmarkGeneration: number = 0;
  private activeBookmarkGesture: ReaderBookmarkGestureTicket | undefined = undefined;
  private bookmarkPreviewStatus: ReaderBookmarkStatus = 'unknown';
  private bookmarkPreviewAnchor: string = '';
  private bookmarkPendingAnchor: string = '';
  private bookmarkLastLatchedTarget: boolean | undefined = undefined;
  private bookmarkRollbackAnimator: AnimatorResult | undefined = undefined;
  private bookmarkRollbackTimer: number = -1;
  private bookmarkLatchTimer: number = -1;
  private bookmarkUnavailableTimer: number = -1;
  private bookmarkUnavailableGeneration: number = 0;
  private bookmarkUnavailableOwner: string = '';

  private playbackController() {
    return this.ctx.controllers.playbackAndControl;
  }

  private readonly flushCapsuleMeasurement: () => void;
  private readonly applyDeferredViewport: (work: ReaderDeferredTurnWork) => void;
  private readonly applyDeferredReplace: () => void;

  constructor(ctx: ReadingSessionContext, flushCapsuleMeasurement: () => void,
    applyDeferredViewport: (work: ReaderDeferredTurnWork) => void, applyDeferredReplace: () => void) {
    this.ctx = ctx;
    this.flushCapsuleMeasurement = flushCapsuleMeasurement;
    this.applyDeferredViewport = applyDeferredViewport;
    this.applyDeferredReplace = applyDeferredReplace;
    this.bookmarkTransientFeedback = ctx.shared.transientFeedback;
    this.settlement = new ReaderPreparedPageSettlement<PreparedReaderPageTurn>({
      current: (prepared: PreparedReaderPageTurn, lifecycle: number, generation: number): boolean =>
        this.settlementCurrent(prepared, lifecycle, generation),
      canPresent: (_prepared: PreparedReaderPageTurn): boolean =>
        this.ctx.controllers.chapterSession.progressGateway().canPersistPresentedProgress(),
      persistPresented: (prepared: PreparedReaderPageTurn, lifecycle: number): Promise<void> =>
        this.persistPresentedPrepared(prepared, lifecycle),
      write: (prepared: PreparedReaderPageTurn, current: () => boolean): Promise<LocalReadingProgress> =>
        this.writePrepared(prepared, current),
      acquireWrite: (_lifecycle: number): (() => void) =>
        this.ctx.shared.exitProgress.acquireWrite((): boolean => this.ctx.renderState.published.mounted),
      gateway: (): ReaderPageTurnProgressGateway => ({
        runProgressCommitSerial: (operation: () => Promise<void>): Promise<void> =>
          this.ctx.controllers.chapterSession.progressGateway().runProgressCommitSerial(operation),
        loadProgress: (bookId: string, isCurrent: () => boolean) =>
          this.ctx.controllers.chapterSession.progressGateway().loadProgress(bookId, isCurrent),
        handoffPendingProgress: (): void => this.ctx.controllers.chapterSession.handoffPendingProgress(),
      }),
      bookId: (): string => this.ctx.route.bookId(),
      position: (prepared: PreparedReaderPageTurn): CoreReadingAnchor => this.preparedAnchor(prepared),
      origin: (): ReaderPageTurnOriginReceipt | undefined => this.originReceipt,
      releaseUnknownInput: (): void => this.releaseRecoveryInput(),
      finish: (generation: number, presented?: boolean): void => this.join(generation, presented === true),
      reportFailure: (error: Error): void => {
        hilog.error(0x5244, 'Reader', '%{private}s', `Page turn persistence failed: ${errorMessageOf(error)}`);
      },
    }, this.settlementTimer, undefined, ctx.renderState.published.pageTurnDestination);
    this.coordinator = new ReadingPageTurnCoordinator<
      ReaderReadingLayoutSnapshot,
      PhysicalReadingPage,
      PreparedReaderPageTurn,
      ReaderDeferredChapterSelection,
      ReaderAppearanceSnapshot,
      boolean
    >(this.settlement, ctx.renderState.published.pageTurnInput);
    this.bridge = new BookTurnNativeBridge<PreparedReaderPageTurn>(
      ctx.bookTurnComponentId,
      this.coordinator,
      this.settlement,
      {
        projection: ctx.renderState.pageTurn,
        context: (): UIContext => this.ctx.route.uiContext(),
        mounted: (): boolean => this.ctx.renderState.published.mounted,
        exiting: (): boolean => this.ctx.renderState.published.exiting,
        lifecycle: (): number => this.ctx.renderState.published.lifecycleGeneration,
        surfaceMounted: (): boolean => this.shouldMountBookTurnSurface(),
        simulation: (): boolean => this.usesBookTurnSimulation(),
        launchBlocked: (): boolean => this.ctx.renderState.overlay.launchRenderWorkBlocked(),
        controlVisible: (): boolean => readerControlHostVisible(this.ctx.renderState.chrome.controlSession),
        ready: (): boolean => this.ctx.renderState.published.ready && this.ctx.controllers.pagination.hasPages(),
        preparing: (): boolean => this.preparing(),
        preparationGeneration: (): number => this.ctx.renderState.published.preparationGeneration,
        inputPhase: (): ReaderPageGesturePhase => this.inputPhase(),
        viewportWidth: (): number => this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
        viewportHeight: (): number => this.ctx.shared.pageGeometry.sessionViewportHeight(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
        reduceMotion: (): boolean => this.ctx.route.reduceMotion(),
        layout: (): ReaderReadingLayoutSnapshot => this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
        appearance: (): ReaderAppearanceSnapshot => this.ctx.renderState.chrome.appearanceSnapshot,
        currentPage: (): ReaderPageTurnRenderPage => this.ctx.controllers.pagination.currentRenderPage(),
        preparedPage: (direction: ReaderPageTurnDirection): ReaderPageTurnRenderPage | undefined => {
          const candidate = this.prepared(direction);
          return candidate === undefined ? undefined : this.ctx.controllers.pagination.renderPageForPrepared(candidate);
        },
        textureReady: (): void => this.resumeAfterTextureFrame(),
        framePresented: (event: BookTurnNativeEvent): void => this.admitAutomaticPageStart(event),
        join: (generation: number): void => this.join(generation),
        finishRollback: (generation: number): void => this.finishRollback(generation),
        finishSuccessfulPresentation: (generation: number): void => this.finishPresentation(generation),
        automaticStartPending: (): boolean => this.automaticStart !== undefined && !this.automaticStart.started,
        clearAutomaticStart: (): void => this.setAutomaticStart(undefined),
        cancelAutomaticStart: (): void => this.cancelAutomaticPageStart(),
        animateRollback: (): void => {
          this.rollback(false);
        },
        onPresentationReady: (): void => this.ctx.controllers.pageChromeAndContinuous.markChapterPresented(),
        handoffPendingProgress: (): void => this.ctx.controllers.chapterSession.handoffPendingProgress(),
        releaseRecoveryInput: (): void => this.releaseRecoveryInput(),
        drainInput: (): void => this.drainInputAndResume(),
      },
    );
    this.preparationQueue = new ReaderPagePreparationQueue(
      (run: () => void, delayMs: number): number => setTimeout(run, delayMs),
      (timer: number): void => clearTimeout(timer),
    );
    this.mount();
  }

  mount(): void {
    this.bridge.session.mount((event: BookTurnNativeEvent): void => this.onNativeEvent(event));
  }

  private settlementCurrent(prepared: PreparedReaderPageTurn, lifecycle: number, generation: number): boolean {
    return this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
      generation === this.coordinator.generation &&
      this.settlement.prepared === prepared &&
      this.ctx.controllers.chapterSession.isCurrentIdentity(prepared.key.sourceId, prepared.key.bookId);
  }

  private preparedAnchor(prepared: PreparedReaderPageTurn): CoreReadingAnchor {
    const length = Math.max(1, prepared.context.layoutMap.scalarCount());
    const progress = Math.max(0, Math.min(1, prepared.page.startScalar / length));
    const selection = this.ctx.route.chapterSelectionToken();
    const proof = this.ctx.shared.directoryJumpProof.forProgress(prepared.context.chapter, selection) ??
      prepared.context.chapter.directoryTargetProof;
    return new CoreReadingAnchor(
      prepared.context.chapter.chapterIndex,
      prepared.page.startScalar,
      progress,
      prepared.context.chapter.bodyVersion,
      prepared.context.chapter.processingVersion,
      proof,
    );
  }

  private coreLayout(): CoreReadingLayout {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const appearance = this.ctx.renderState.chrome.appearanceSnapshot;
    return createCoreReadingLayout(
      layout.viewportWidth,
      layout.viewportHeight,
      appearance.fontSize,
      appearance.lineHeightMultiplier,
    );
  }

  private writePrepared(prepared: PreparedReaderPageTurn, current: () => boolean): Promise<LocalReadingProgress> {
    const gateway = this.ctx.controllers.chapterSession.progressGateway();
    const selection = this.ctx.route.chapterSelectionToken();
    const anchor = this.preparedAnchor(prepared);
    return persistReaderMeasuredProgress(
      () => ({
        hasPendingSourceSwitch: (): boolean => gateway.hasPendingSourceSwitch(),
        persistPresentedProgress: (
          bookId: string,
          title: string | undefined,
          anchor: CoreReadingAnchor,
          layout: CoreReadingLayout,
          isAdmitted: () => boolean,
        ) => gateway.persistPresentedProgress(bookId, title, anchor, layout, isAdmitted),
        persistCanonicalProgress: (
          bookId: string,
          title: string | undefined,
          anchor: CoreReadingAnchor,
          layout: CoreReadingLayout,
          isAdmitted: () => boolean,
        ) => gateway.persistCanonicalProgress(bookId, title, anchor, layout, isAdmitted),
      }),
      prepared.key.bookId,
      prepared.context.chapter.chapterTitle,
      anchor,
      this.coreLayout(),
      current,
    ).then((stored: LocalReadingProgress): LocalReadingProgress => {
      if (anchor.directoryTargetProof !== undefined) {
        this.ctx.shared.directoryJumpProof.acknowledge(
          selection,
          anchor.directoryTargetProof,
          stored.bookId,
          stored.chapterIndex,
        );
      }
      return stored;
    });
  }

  private async persistPresentedPrepared(prepared: PreparedReaderPageTurn, lifecycle: number): Promise<void> {
    const gateway = this.ctx.controllers.chapterSession.progressGateway();
    const anchor = this.preparedAnchor(prepared);
    const selection = this.ctx.route.chapterSelectionToken();
    const isAdmitted = (): boolean =>
      this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
      this.ctx.controllers.chapterSession.isCurrentIdentity(prepared.key.sourceId, prepared.key.bookId);
    const stored = await gateway.persistPresentedProgress(
      prepared.key.bookId,
      prepared.context.chapter.chapterTitle,
      anchor,
      this.coreLayout(),
      isAdmitted,
    );
    if (!isAdmitted()) return;
    if (anchor.directoryTargetProof !== undefined) {
      this.ctx.shared.directoryJumpProof.acknowledge(
        selection,
        anchor.directoryTargetProof,
        stored.bookId,
        stored.chapterIndex,
      );
    }
    this.ctx.controllers.chapterSession.recordCommittedProgress(stored);
  }

  // ---- Native bridge & style queries ----

  private nativeMode(): ReaderBookTurnRuntimeSpec {
    const settings = this.ctx.renderState.chrome.readerSettingsSnapshot;
    return readerBookTurnRuntimeSpec(
      settings.navigationMode,
      settings.pageTransition,
      this.ctx.route.reduceMotion(),
      this.ctx.renderState.pageTurn.bookTurnRuntimeFailed,
    );
  }

  usesBookTurnSimulation(): boolean {
    return this.nativeMode().simulationActive;
  }

  shouldMountBookTurnSurface(): boolean {
    return this.nativeMode().mountSurface;
  }

  effectivePageTurnStyle(): ReaderPageTurnStyle {
    const style = readerPageTurnStyle(this.ctx.renderState.chrome.readerSettingsSnapshot);
    if (this.ctx.route.reduceMotion()) return 'none';
    if (style === 'simulation' && this.ctx.renderState.pageTurn.bookTurnRuntimeFailed) return 'none';
    return style;
  }

  usesNoAnimationPageTurnRuntime(): boolean {
    return this.effectivePageTurnStyle() === 'none';
  }

  inputPhase(): ReaderPageGesturePhase {
    return this.coordinator.phase(this.ctx.renderState.pageTurn.pageTurnSettlementActive, this.coordinator.gesture.phase);
  }

  tapOnlyInput(): boolean {
    return this.ctx.controllers.playbackAndControl.interactionBlockedOrSelectionActive() ||
      this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode === 'continuous' ||
      this.usesNoAnimationPageTurnRuntime();
  }

  canTurnPage(): boolean {
    if (!this.ctx.renderState.published.ready || this.ctx.renderState.session.loadingChapterIndex !== undefined) {
      return false;
    }
    const pagination = this.ctx.controllers.pagination;
    if (!pagination.hasPages() || !pagination.isPublishedSelectionCurrent()) return false;
    if (this.ctx.shared.exitProgress.writeActive || this.preparing()) return false;
    if (this.playbackController().interactionBlockedOrSelectionActive()) return false;
    return !this.ctx.renderState.pageTurn.pageTurnSettlementActive && this.coordinator.gesture.phase !== 'dragging';
  }

  beginControlOpen(): boolean {
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive &&
      this.settlement.commitStarted && !this.settlement.commitFinished) {
      this.ctx.controllers.chapterSession.handoffPendingProgress();
      this.releaseRecoveryInput();
    }
    if (this.inputPhase() !== 'idle') return false;
    this.coordinator.cancelRapid();
    return true;
  }

  preparing(): boolean {
    return this.activePreparation !== undefined;
  }

  activePreparationValue(): ReaderPageTurnPreparation | undefined {
    return this.activePreparation;
  }

  setAutomaticStart(start: ReaderAutomaticPageStart | undefined): void {
    this.automaticStart = start;
  }

  clearAutomaticStart(): void {
    this.automaticStart = undefined;
  }

  private isAutomaticPageStartCurrent(start: ReaderAutomaticPageStart): boolean {
    const active = this.automaticStart;
    return active === start &&
      this.ctx.renderState.published.mounted &&
      !this.ctx.renderState.published.exiting &&
      start.lifecycleToken === this.ctx.renderState.published.lifecycleGeneration &&
      start.generation === this.coordinator.generation &&
      this.usesBookTurnSimulation() &&
      !readerControlHostVisible(this.ctx.renderState.chrome.controlSession) &&
      (start.origin !== 'autoTimer' || this.ctx.controllers.playbackAndControl.isAutoPageGenerationCurrent(start.autoGeneration)) &&
      (start.origin !== 'ttsFollow' ||
        (start.ttsOwner !== undefined && this.ctx.controllers.playbackAndControl.isTtsFollowCurrent(start.ttsOwner)));
  }

  private admitAutomaticPageStart(event: BookTurnNativeEvent): void {
    const start = this.automaticStart;
    if (start === undefined || start.started || start.generation !== event.generation) return;
    if (!this.isAutomaticPageStartCurrent(start)) {
      this.cancelAutomaticPageStart();
      return;
    }
    const token = Math.floor(event.detail);
    if (token <= 0) return;
    start.surfaceToken = token;
    start.bufferEventReceivedAtMs = Date.now();
    if (start.scheduled) return;
    start.scheduled = true;
    // Two-step automatic page turn / TTS-follow handshake: require FRAME_PRESENTED
    // with a positive surfaceToken, then wait 1 frame before starting the native timeline.
    this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
      const pending = this.automaticStart;
      if (pending !== start || pending.started) return;
      pending.scheduled = false;
      if (!this.isAutomaticPageStartCurrent(pending)) {
        this.cancelAutomaticPageStart();
        return;
      }
      if (!this.bridge.session.startAutomaticTimeline(pending.generation, pending.surfaceToken)) {
        this.cancelAutomaticPageStart();
        return;
      }
      pending.started = true;
      pending.startedAtMs = Date.now();
      this.automaticPresentationGeneration = pending.generation;
      this.automaticStart = undefined;
      this.bridge.armDeadline(pending.generation);
    }));
  }

  cancelAutomaticPageStart(origin?: ReaderPageTurnOrigin): void {
    const start = this.automaticStart;
    if (start === undefined || (origin !== undefined && start.origin !== origin)) return;
    this.automaticStart = undefined;
    if (!start.started && !this.settlement.commitStarted &&
      start.generation === this.coordinator.generation &&
      this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      if (start.origin === 'autoTimer') {
        const playback = this.playbackController();
        playback.autoPageCoordinator.retryTurn(start.autoGeneration);
        this.rollback(true);
        playback.rearmAutomaticAfterRollback();
      } else {
        this.rollback(true);
      }
    }
  }

  scheduleBookTurnTextures(): void {
    this.bridge.scheduleTextures();
  }

  surfaceLoaded(): void {
    this.bridge.surfaceLoaded();
  }

  onNativeEvent(event: BookTurnNativeEvent): void {
    this.bridge.onNativeEvent(event);
  }

  recoverIfIdle(): void {
    this.bridge.recoverIfIdle();
  }

  updateDynamicHighlights(identity: string, rects: import('./ReaderDynamicHighlight').ReaderDynamicHighlightRect[]): void {
    this.bridge.updateHighlights(identity, rects);
  }

  advanceRenderRevision(): void {
    this.ctx.renderState.pageTurn.pageTurnRenderRevision += 1;
    this.scheduleBookTurnTextures();
  }

  resumePendingPlayback(): void {
    this.ctx.controllers.playbackAndControl.resumeAutomatic();
    this.ctx.controllers.playbackAndControl.scheduleTtsFollow();
  }

  drainInputAndResume(): void {
    this.drain();
    this.drainPreparation();
    this.resumePendingPlayback();
  }

  interruptAdjacentMeasurement(clearDeferredRequest: boolean): void {
    if (this.activePreparation !== undefined) {
      this.activePreparation = undefined;
    }
    this.ctx.controllers.pagination.interruptAdjacentMeasurement();
    if (clearDeferredRequest) this.coordinator.clearDeferredWork();
  }

  adjacentEvidence(): ReaderAdjacentPageEvidence {
    const page = this.ctx.renderState.published.requireCurrentPage();
    const chapter = this.ctx.renderState.published.requireCurrentChapter();
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    return {
      chapterIndex: chapter.chapterIndex,
      startScalar: page.startScalar,
      endScalar: page.endScalar,
      window: this.ctx.shared.chapterWindow,
      currentKey: () => this.ctx.controllers.pagination.chapterKey(
        chapter.chapterIndex,
        chapter.contentVersion,
        layout,
      ),
      chapterKey: (chapterIndex: number) => this.ctx.controllers.pagination.existingChapterKey(chapterIndex),
      lastVisibleScalar: () => lastVisibleReadingScalar(chapter.content, readingChapterLayoutMap(chapter)),
    };
  }

  publishDestination(prepared: PreparedReaderPageTurn): void {
    this.ctx.controllers.pagination.publishPreparedDestination(prepared);
  }

  afterDestination(prepared: PreparedReaderPageTurn, selection: number, lifecycle: number): void {
    if (!this.ctx.renderState.published.mounted) return;
    if (selection !== this.ctx.route.chapterSelectionToken()) return;
    this.ctx.controllers.chapterSession.afterPageCommitted(prepared.key.chapterIndex, prepared.context.chapter.chapterTitle);
    this.ctx.controllers.playbackAndControl.syncAfterPageTurn(prepared.key.chapterIndex, prepared.page.startScalar);
    this.ctx.shared.directoryOps.notifyReadingReady(
      prepared.key.chapterIndex,
      prepared.context.chapter.chapterTitle,
      prepared.page,
      selection,
      lifecycle,
    );
  }

  progressInFlight(): boolean {
    return this.ctx.shared.exitProgress.writeActive || this.ctx.shared.progressProducers.continuousInFlight;
  }

  automaticSurfaceBlocked(): boolean {
    return this.usesBookTurnSimulation() && (this.ctx.renderState.pageTurn.bookTurnRuntimeFailed || !this.bridge.session.isReady());
  }

  finishInterruptedBookmark(): void {
    this.interruptBookmarkGesture();
  }

  beginPerformance(direction: ReaderPageTurnDirection, path: string): void {
    this.activePerformanceTrace = `${direction}:${path}`;
  }

  finishPerformance(_outcome: string): void {
    this.activePerformanceTrace = '';
  }

  // ---- Invalidation & teardown ----

  invalidate(
    restorePreparation: boolean,
    preserveRapidPageTarget: boolean = false,
    preserveTtsFollow: boolean = false,
  ): void {
    this.interruptAdjacentMeasurement(!preserveRapidPageTarget);
    this.activePreparation = undefined;
    this.coordinator.clearProjection();
    this.coordinator.clearNeighbours();
    this.preparationQueue.reset(restorePreparation ? this.bridge.preferredDirection : undefined);
    this.preparationQueue.cancelRetry();
    this.cancelSlideAnimation(0);
    this.clearAutomaticStart();
    if (!preserveRapidPageTarget) {
      this.coordinator.cancelRapid();
      this.pendingPointerDirection = undefined;
      this.pendingAutomaticDirection = undefined;
      this.coordinator.releaseDeferredPointer();
      this.deferredResolutionPending = false;
    }
    if (!preserveTtsFollow) {
      this.playbackController().invalidateSpeechFollow();
    }
    this.activePreparedOrigin = 'manual';
    this.activePreparedAutoGeneration = 0;
    this.bridge.invalidateTextures();
    this.settlement.cancelDeadline();
    this.settlement.discardDestination();
    this.settlement.releaseCommit();
    this.settlement.clearResult();
    this.bridge.motion = undefined;
    this.bridge.phase = 'idle';
    this.bridge.awaitingSlots = false;
    this.ctx.renderState.pageTurn.pageTurnSettlementActive = false;
    this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
    this.ctx.renderState.pageTurn.pageTurnPresentationWidth = 0;
    this.ctx.renderState.pageTurn.pageTurnDirection = undefined;
    this.ctx.renderState.pageTurn.bookTurnSurfaceOpacity = 0;
    this.ctx.renderState.pageTurn.pageTurnInputRevision += 1;
    this.retirePointer();
    this.finishInterruptedBookmark();
  }

  releaseRecoveryInput(): void {
    this.pointerDown = false;
    this.activePointerId = -1;
    this.ctx.renderState.pageTurn.pageTurnInputOwned = false;
    this.ctx.renderState.pageTurn.pageTurnInputRevision += 1;
  }

  rollbackForDeferredMutation(): void {
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive || this.bridge.motion !== undefined) {
      this.rollback(true);
    }
  }

  rollbackUncommittedBookTurnSettlement(): boolean {
    if (!this.ctx.renderState.pageTurn.pageTurnSettlementActive || this.settlement.commitStarted) return false;
    const start = this.automaticStart;
    const retryAuto = (start !== undefined && start.origin === 'autoTimer') ||
      this.activePreparedOrigin === 'autoTimer';
    const generation = start?.autoGeneration ?? this.activePreparedAutoGeneration;
    if (retryAuto) {
      const playback = this.playbackController();
      playback.autoPageCoordinator.retryTurn(generation);
      this.rollback(true);
      playback.rearmAutomaticAfterRollback();
    } else {
      this.rollback(true);
    }
    return true;
  }

  retireForReduceMotion(): void {
    this.invalidate(false);
    this.bridge.releaseContent();
    this.bridge.session.clearCapturedTextures();
    this.ctx.renderState.pageTurn.bookTurnSurfaceOpacity = 0;
  }

  dispose(): void {
    this.invalidate(false);
    this.bridge.staticFallbackPending = false;
    this.bridge.surfaceRecoveryPending = false;
    this.clearOrigin();
    this.clearNativeSlideTimer();
    this.clearBookmarkTimers();
    this.stopBookmarkRollbackAnimator();
    this.settlement.cancelDeadline();
    this.preparationQueue.cancelRetry();
    this.bridge.invalidateTextures(false);
    this.bridge.releaseContent();
    this.bridge.session.release();
  }

  // ---- Preparation Queue ----

  containsDirection(direction: ReaderPageTurnDirection): boolean {
    return this.preparationQueue.contains(direction);
  }

  hasQueuedPreparation(): boolean {
    return this.preparationQueue.hasQueued();
  }

  removePreparedDirection(direction: ReaderPageTurnDirection): void {
    this.preparationQueue.remove(direction);
  }

  promoteQueuedDirection(direction: ReaderPageTurnDirection): void {
    this.preparationQueue.promoteQueued(direction);
  }

  cancelPreparationRetry(): void {
    this.preparationQueue.cancelRetry();
  }

  schedulePreparation(): void {
    if (!this.ctx.renderState.published.mounted || !this.ctx.renderState.published.ready) return;
    if ((readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous')) return;
    this.preparationQueue.reset(this.bridge.preferredDirection);
    this.drainPreparation();
  }

  enqueuePreparation(direction: ReaderPageTurnDirection): void {
    this.preparationQueue.prioritize(direction);
    this.drainPreparation();
  }

  requeuePreviousDiscovery(): void {
    this.preparationQueue.restoreFront('previous');
    this.drainPreparation();
  }

  private preparationPort(): ReaderPagePreparationPort {
    return {
      renderWorkBlocked: (): boolean => this.ctx.renderState.overlay.launchRenderWorkBlocked(),
      laneBlocked: (): boolean =>
        !this.ctx.renderState.published.mounted ||
        !this.ctx.renderState.published.ready ||
        (readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous') ||
        this.activePreparation !== undefined ||
        this.ctx.controllers.pagination.isMeasurementBusy(),
      ready: (direction: ReaderPageTurnDirection): boolean => this.prepared(direction) !== undefined,
      prepare: (direction: ReaderPageTurnDirection): ReaderPagePreparationAttempt => this.prepareDirection(direction),
      idle: (): void => {
        this.scheduleBookTurnTextures();
      },
      captureCurrent: (): (() => boolean) => {
        const selectionToken = this.ctx.route.chapterSelectionToken();
        const lifecycleToken = this.ctx.renderState.published.lifecycleGeneration;
        const generation = this.ctx.renderState.published.preparationGeneration;
        return (): boolean =>
          this.ctx.renderState.published.mounted &&
          selectionToken === this.ctx.route.chapterSelectionToken() &&
          lifecycleToken === this.ctx.renderState.published.lifecycleGeneration &&
          generation === this.ctx.renderState.published.preparationGeneration;
      },
    };
  }

  drainPreparation(): void {
    this.preparationQueue.drain(this.preparationPort());
  }

  private prepareDirection(direction: ReaderPageTurnDirection): ReaderPagePreparationAttempt {
    const context = this.ctx.renderState.published.materializedContext();
    const page = this.ctx.renderState.published.currentPage;
    if (context === undefined || page === undefined) return 'retry';
    const boundary = this.knownBoundary(direction);
    if (boundary !== undefined) return 'abandon';
    const target = this.ctx.controllers.pagination.adjacentTarget(direction, this.adjacentEvidence());
    if (target === undefined) {
      if (direction === 'previous') {
        const previousChapter = this.ctx.shared.chapterWindow.adjacentChapterIndex(context.chapter.chapterIndex, -1);
        if (previousChapter !== undefined) {
          this.ctx.controllers.pagination.discoverPreviousChapterLastPage(
            previousChapter,
            context.chapter.chapterIndex,
            page.startScalar,
            true,
            context,
          );
          return 'begun';
        }
      }
      return 'abandon';
    }
    return this.beginPreparation(direction, target, context, page);
  }

  private beginPreparation(
    direction: ReaderPageTurnDirection,
    target: ReaderPageTurnTarget,
    originContext: ReaderMaterializedChapterContext,
    originPage: PhysicalReadingPage,
  ): ReaderPagePreparationAttempt {
    const generation = this.ctx.renderState.published.preparationGeneration;
    const prep = new ReaderPageTurnPreparation(
      direction,
      originContext,
      originContext.chapter.chapterIndex,
      originPage.startScalar,
      generation,
    );
    this.activePreparation = prep;
    const selectionToken = this.ctx.route.chapterSelectionToken();
    const lifecycleToken = this.ctx.renderState.published.lifecycleGeneration;
    this.ctx.controllers.pagination.prepareAdjacentTarget(
      target,
      direction,
      prep,
      selectionToken,
      lifecycleToken,
      (preparedPage: PreparedReaderPageTurn): void => {
        if (this.activePreparation !== prep) return;
        this.activePreparation = undefined;
        this.completePreparedTurn(preparedPage, selectionToken, lifecycleToken);
      },
      (error: Error): void => {
        if (this.activePreparation !== prep) return;
        this.activePreparation = undefined;
        this.recoverPreparation(error, lifecycleToken);
      },
    );
    return 'begun';
  }

  private completePreparedTurn(
    prepared: PreparedReaderPageTurn,
    selection: number,
    lifecycle: number,
  ): void {
    if (!this.ctx.renderState.published.mounted ||
      selection !== this.ctx.route.chapterSelectionToken() ||
      lifecycle !== this.ctx.renderState.published.lifecycleGeneration) {
      return;
    }
    this.coordinator.setNeighbour(prepared.direction, prepared);
    this.coordinator.admitPrepared(prepared);
    this.advanceRenderRevision();
    if (this.pendingAutomaticDirection === prepared.direction) {
      this.pendingAutomaticDirection = undefined;
    } else if (this.pendingPointerDirection === prepared.direction) {
      this.pendingPointerDirection = undefined;
    }
    this.drain();
    this.resumePendingPlayback();
    this.scheduleBookTurnTextures();
    // Defer the next-direction preparation out of the active measurement capture
    // frame so chaining into another cached chapter never re-enters captureLayout.
    this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (this.ctx.renderState.published.mounted &&
        selection === this.ctx.route.chapterSelectionToken() &&
        lifecycle === this.ctx.renderState.published.lifecycleGeneration) {
        this.drainPreparation();
        this.scheduleBookTurnTextures();
      }
    }));
  }

  completeReversePreparedTurn(
    page: PhysicalReadingPage,
    context: ReaderMaterializedChapterContext,
    key: import('../application/ReadingPaginationIndex').ReadingPaginationKey,
    originChapterIndex: number,
    originPageStartScalar: number,
    generation: number,
    selection: number,
    lifecycle: number,
  ): void {
    const prepared = new PreparedReaderPageTurn(
      'previous',
      page,
      context,
      key,
      originChapterIndex,
      originPageStartScalar,
      generation,
    );
    this.completePreparedTurn(prepared, selection, lifecycle);
  }

  recoverPreparation(error: Error, lifecycle: number): void {
    if (!this.ctx.renderState.published.mounted ||
      lifecycle !== this.ctx.renderState.published.lifecycleGeneration) {
      return;
    }
    hilog.warn(0x5244, 'Reader', 'Adjacent page preparation failed: %{public}s', errorMessageOf(error));
    this.advanceRenderRevision();
    this.drain();
    this.resumePendingPlayback();
    this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (this.ctx.renderState.published.mounted &&
        lifecycle === this.ctx.renderState.published.lifecycleGeneration) {
        this.drainPreparation();
      }
    }));
  }

  suspendPreparation(): void {
    this.activePreparation = undefined;
    this.preparationQueue.cancelRetry();
  }

  prepareHeldDirection(direction: ReaderPageTurnDirection): void {
    if (this.prepared(direction) !== undefined) return;
    this.enqueuePreparation(direction);
  }

  resumeAfterTextureFrame(): void {
    this.drainPreparation();
    this.drain();
  }

  // ---- Input, gesture, rapid & direct turns ----

  acquirePointer(pointerId: number): boolean {
    if (!this.ctx.renderState.published.mounted || this.ctx.renderState.published.exiting) return false;
    if (this.pointerDown && this.activePointerId !== pointerId) return false;
    this.clearPointerCompletionTimer();
    this.coordinator.expireNativePointerTurn();
    this.pointerDown = true;
    this.activePointerId = pointerId;
    return true;
  }

  releasePointer(pointerId: number): void {
    if (this.activePointerId !== pointerId && this.pointerDown) return;
    this.pointerDown = false;
    this.activePointerId = -1;
    this.schedulePointerCompletion();
  }

  private clearPointerCompletionTimer(): void {
    if (this.pointerCompletionTimer >= 0) {
      clearTimeout(this.pointerCompletionTimer);
      this.pointerCompletionTimer = -1;
    }
  }

  private schedulePointerCompletion(): void {
    this.clearPointerCompletionTimer();
    this.pointerCompletionTimer = setTimeout((): void => {
      this.pointerCompletionTimer = -1;
      this.coordinator.expireNativePointerTurn();
      this.drain();
      this.drainPreparation();
      this.resumePendingPlayback();
    }, 16);
  }

  retirePointer(): void {
    this.clearPointerCompletionTimer();
    this.coordinator.expireNativePointerTurn();
    if (this.coordinator.gesture.phase !== 'idle') {
      this.coordinator.gesture = createIdleReaderPageGestureState(false);
    }
    this.pointerDown = false;
    this.activePointerId = -1;
    this.ctx.renderState.pageTurn.pageTurnInputOwned = false;
    this.ctx.renderState.pageTurn.pageTurnInputRevision += 1;
  }

  private neighbourOwner(): ReaderPreparedNeighbourOwner {
    return {
      mounted: (): boolean => this.ctx.renderState.published.mounted,
      generation: (): number => this.ctx.renderState.published.preparationGeneration,
      visibleChapter: (): number => this.ctx.controllers.pagination.renderedCurrentChapterIndex(),
      visiblePageStart: (): number => this.ctx.controllers.pagination.renderedCurrentPageStartScalar(),
      sourceId: (): string => this.ctx.route.sourceId(),
      bookId: (): string => this.ctx.route.bookId(),
      layoutSignature: (): string => this.ctx.shared.pageGeometry.sessionPaginationLayoutSignature(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
      contentVersion: (chapterIndex: number): string | undefined =>
        this.ctx.controllers.pagination.knownContentVersion(chapterIndex),
    };
  }

  preparedIsFresh(candidate: PreparedReaderPageTurn): boolean {
    return this.coordinator.freshPrepared(candidate, this.neighbourOwner());
  }

  prepared(direction: ReaderPageTurnDirection): PreparedReaderPageTurn | undefined {
    return this.coordinator.preparedPageTurn(direction, this.pointerDown, this.neighbourOwner());
  }

  canStart(direction: ReaderPageTurnDirection): boolean {
    if (!this.canTurnPage()) return false;
    if ((readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous')) return true;
    const candidate = this.prepared(direction);
    if (candidate === undefined) return false;
    if (this.usesBookTurnSimulation() && !this.bridge.session.canStart(direction)) {
      return false;
    }
    return true;
  }

  private freeze(): void {
    const context = this.ctx.renderState.published.materializedContext();
    const page = this.ctx.renderState.published.currentPage;
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    if (context === undefined || page === undefined) return;
    this.coordinator.freeze((): ReaderFrozenPageTurnProjection<ReaderReadingLayoutSnapshot, PhysicalReadingPage> => ({
      revision: this.ctx.renderState.pageTurn.pageTurnRenderRevision,
      layout,
      current: page,
      previous: this.prepared('previous')?.page,
      next: this.prepared('next')?.page,
    }));
    this.frozenLayout = layout;
  }

  regrab(
    width: number,
    height: number,
    x: number,
    y: number,
    time: number,
    requestedDirection: ReaderPageTurnDirection,
  ): ReaderPageGestureState | undefined {
    const direction = this.ctx.renderState.pageTurn.pageTurnDirection;
    if (requestedDirection === direction || direction === undefined ||
      !this.coordinator.canRegrab(this.ctx.renderState.pageTurn.pageTurnSettlementActive, direction)) {
      return undefined;
    }
    let offset = this.ctx.renderState.pageTurn.pageTurnOffsetX;
    if (this.usesBookTurnSimulation()) {
      const motion = beginBookTurnMotion(
        this.coordinator.generation + 1,
        direction,
        this.usesVerticalPrevious(),
        width,
        height,
        x,
        y,
        x,
        y,
        time,
      );
      const frame = this.bridge.session.regrab(bookTurnInput(motion), this.coordinator.generation);
      if (frame === undefined) return undefined;
      offset = frame.edgeX - (direction === 'next' ? width : 0);
      this.bridge.motion = motion;
      this.bridge.surfaceGeneration = motion.generation;
    } else if (!this.coordinator.hasSlide()) {
      return undefined;
    } else {
      const liveOffset = this.coordinator.slidePosition(time);
      if (liveOffset !== undefined) offset = liveOffset;
    }
    this.coordinator.cancelSlide();
    if (!this.usesBookTurnSimulation()) this.cancelSlideAnimation(offset);
    this.settlement.cancelDeadline();
    this.coordinator.generation += 1;
    this.ctx.renderState.pageTurn.pageTurnSettlementActive = false;
    this.settlement.discardDestination();
    this.settlement.clearResult();
    this.coordinator.completeRapid(direction);
    this.bridge.phase = 'tracking';
    return resumeReaderPagePan(direction, offset, width, height, x, y, time);
  }

  private usesVerticalPrevious(): boolean {
    return false;
  }

  gestureChanged(state: ReaderPageGestureState): void {
    this.coordinator.gesture = state;
    if (!this.ctx.renderState.published.mounted) return;
    const renderer: ReaderPageTurnGestureRenderer = {
      simulation: (): boolean => this.usesBookTurnSimulation(),
      slide: (): boolean => {
        const style = this.effectivePageTurnStyle();
        return style === 'slide' || style === 'cover';
      },
    };
    const action = this.coordinator.gestureAction(state, renderer);
    if (action === 'bookmark') return;
    if (state.phase === 'dragging' && state.direction !== undefined) {
      this.beginPerformance(state.direction, 'gesture');
      this.bridge.preferredDirection = state.direction;
    }
    if (action === 'simulation') {
      this.updateNativeGesture(state);
      return;
    }
    if (action === 'direct') {
      if (state.phase === 'idle') this.drainIdlePreparation(state);
      return;
    }
    if (action === 'slideDrag' && state.direction !== undefined) {
      const prepared = this.prepared(state.direction);
      if (prepared === undefined) {
        this.queueMissingDragDirection(state.direction);
        return;
      }
      this.freeze();
      this.ctx.renderState.pageTurn.pageTurnDirection = state.direction;
      this.ctx.renderState.pageTurn.pageTurnPresentationWidth = this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
      this.ctx.renderState.pageTurn.pageTurnOffsetX = this.clampOffset(state.direction, state.currentOffsetX);
      return;
    }
    if (action === 'rollback') {
      this.rollback(false);
      return;
    }
    if (action === 'reset') {
      this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
      if (state.phase === 'idle') this.drainIdlePreparation(state);
    }
  }

  private updateNativeGesture(state: ReaderPageGestureState): void {
    const width = this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const height = this.ctx.shared.pageGeometry.sessionViewportHeight(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    if (state.phase === 'dragging' && state.direction !== undefined) {
      this.freeze();
      const motion = this.bridge.motion;
      if (motion === undefined || !motion.active) {
        this.coordinator.generation += 1;
        const generation = this.coordinator.generation;
        this.bridge.surfaceGeneration = generation;
        this.ctx.renderState.pageTurn.pageTurnDirection = state.direction;
        this.ctx.renderState.pageTurn.pageTurnSettlementActive = true;
        this.coordinator.animationFinished = false;
        this.bridge.phase = 'tracking';
        const nextMotion = beginBookTurnMotion(
          generation,
          state.direction,
          this.usesVerticalPrevious(),
          width,
          height,
          state.startLocalX,
          state.startLocalY,
          state.currentLocalX,
          state.currentLocalY,
          state.eventTimeMs,
        );
        this.bridge.motion = nextMotion;
        this.bridge.session.updateInput(bookTurnInput(nextMotion));
      } else {
        updateBookTurnMotionInPlace(
          motion,
          state.currentLocalX,
          state.currentLocalY,
          state.eventTimeMs,
        );
        this.bridge.session.updateInput(bookTurnInput(motion));
      }
      return;
    }
    if (state.phase === 'settling' && this.bridge.motion !== undefined) {
      const motion = this.bridge.motion;
      updateBookTurnMotionInPlace(
        motion,
        state.currentLocalX,
        state.currentLocalY,
        state.eventTimeMs,
      );
      if (!motion.active) return;
      stopBookTurnMotion(motion);
      const candidate = state.settleTarget === 'commit' && state.direction !== undefined ? this.prepared(state.direction) : undefined;
      const commit = candidate !== undefined && this.coordinator.canStagePrepared(this.preparedIsFresh(candidate), width);
      this.bridge.phase = commit ? 'settling' : 'rollback';
      if (commit && candidate !== undefined) {
        this.captureOriginReceipt();
        this.settlement.stage(candidate);
      }
      if (!this.bridge.session.endGesture(bookTurnInput(motion), commit)) {
        this.ctx.renderState.pageTurn.bookTurnRuntimeFailed = true;
        this.finishRollback(motion.generation);
        return;
      }
      if (commit && candidate !== undefined) this.coordinator.acknowledgeNativePointerTurn(candidate.direction);
      this.bridge.armDeadline(motion.generation);
      return;
    }
    if (state.phase === 'idle') {
      this.drainIdlePreparation(state);
    }
  }

  private clampOffset(direction: ReaderPageTurnDirection, offset: number): number {
    const width = Math.max(1, this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()));
    return direction === 'next' ? Math.max(-width, Math.min(0, offset)) : Math.max(0, Math.min(width, offset));
  }

  private queueMissingDragDirection(direction: ReaderPageTurnDirection): void {
    this.pendingPointerDirection = direction;
    this.enqueuePreparation(direction);
  }

  private drainIdlePreparation(_state: ReaderPageGestureState): void {
    this.drainPreparation();
    this.scheduleBookTurnTextures();
  }

  private rapidHost(origin: ReaderPageTurnOrigin = 'manual'): ReaderRapidPageTurnHost {
    return {
      invalidateSpeechFollow: (): void => {
        if (origin !== 'ttsFollow') this.ctx.controllers.playbackAndControl.invalidateSpeechFollow();
      },
      lifecycleActive: (): boolean =>
        this.ctx.renderState.published.mounted && !this.ctx.renderState.published.exiting,
      interactionEnabled: (): boolean => !this.ctx.controllers.playbackAndControl.interactionBlockedOrSelectionActive(),
      controlVisible: (): boolean => readerControlHostVisible(this.ctx.renderState.chrome.controlSession),
      pointerHeld: (): boolean => this.pointerDown,
      workInFlight: (): boolean =>
        this.ctx.renderState.pageTurn.pageTurnSettlementActive ||
        this.ctx.controllers.pagination.isMeasurementBusy(),
      canTurnPage: (): boolean => this.canTurnPage(),
      continuous: (): boolean => (readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous'),
      requiresPreparedPage: (): boolean =>
        !this.usesNoAnimationPageTurnRuntime() &&
        readerPageTransitionUsesPreparedPages(this.ctx.renderState.chrome.readerSettingsSnapshot),
      prepared: (direction: ReaderPageTurnDirection): boolean => this.prepared(direction) !== undefined,
      prepare: (direction: ReaderPageTurnDirection): void => this.enqueuePreparation(direction),
      prioritize: (direction: ReaderPageTurnDirection): void => this.preparationQueue.prioritize(direction),
      directBoundary: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome | undefined =>
        this.knownBoundary(direction),
      finishDirectGesture: (): void => this.finishDirect(),
      openControl: (): void => this.ctx.controllers.playbackAndControl.openControl(),
      perform: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => this.perform(direction, origin),
      recordStarted: (): void => {},
    };
  }

  inFlightDirection(): ReaderPageTurnDirection | undefined {
    return this.coordinator.inFlightDirection;
  }

  completeRapid(direction?: ReaderPageTurnDirection): void {
    this.coordinator.completeRapid(direction);
  }

  completeDirectTurn(direction?: ReaderPageTurnDirection): void {
    const activeDir = direction ?? this.coordinator.inFlightDirection;
    if (activeDir !== undefined) {
      this.coordinator.completeRapid(activeDir);
    }
    this.ctx.controllers.playbackAndControl.autoPageCoordinator.pageCommitted();
    this.drain();
    this.resumePendingPlayback();
  }

  request(direction: ReaderPageTurnDirection, origin: ReaderPageTurnOrigin = 'manual'): ReaderPageTurnOutcome {
    return this.coordinator.request(direction, this.rapidHost(origin), origin === 'manual');
  }

  retryRapid(): void {
    this.coordinator.retryRapid((): void => {
      hilog.warn(0x5244, 'Reader', 'Rapid page turn retries exhausted');
    });
  }

  drain(): ReaderPageTurnOutcome {
    return this.coordinator.drain(this.rapidHost());
  }

  reserveDeferred(): boolean {
    this.deferredResolutionPending = this.coordinator.reserveDeferredPointer();
    return this.deferredResolutionPending;
  }

  resolveDeferred(intent: ReaderPageTapIntent | undefined): void {
    this.deferredResolutionPending = false;
    this.coordinator.releaseDeferredPointer();
    if (intent === undefined) return;
    if (intent === 'control') {
      this.ctx.controllers.playbackAndControl.openControl();
      return;
    }
    this.request(intent);
  }

  perform(
    direction: ReaderPageTurnDirection,
    origin: ReaderPageTurnOrigin = 'manual',
    autoGeneration: number = 0,
    ttsOwner?: ReaderTtsFollowLease,
  ): ReaderPageTurnOutcome {
    const host = this.rapidHost(origin);
    if (!host.lifecycleActive()) {
      this.finishPerformance('blocked');
      return { kind: 'blocked', reason: 'lifecycle' };
    }
    if (origin === 'ttsFollow' && (ttsOwner === undefined || !this.ctx.controllers.playbackAndControl.isTtsFollowCurrent(ttsOwner))) {
      this.finishPerformance('blocked');
      return { kind: 'blocked', reason: 'lifecycle' };
    }
    if (origin === 'manual' && !host.interactionEnabled()) {
      this.finishPerformance('blocked');
      return { kind: 'blocked', reason: host.controlVisible() ? 'control' : 'overlay' };
    }
    if (origin !== 'manual' && (!host.interactionEnabled() || this.automaticSurfaceBlocked() ||
      this.coordinator.deferredPointerReserved || this.progressInFlight() || this.coordinator.hasRapidWork())) {
      this.finishPerformance('busy');
      return { kind: 'busy' };
    }
    if ((readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous')) {
      return this.ctx.controllers.pageChromeAndContinuous.stepContinuousPage(direction);
    }
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive || this.ctx.controllers.pagination.isMeasurementBusy()) {
      this.finishPerformance('busy');
      return { kind: 'busy' };
    }
    const boundary = this.knownBoundary(direction);
    if (boundary !== undefined) {
      this.finishPerformance('boundary');
      return boundary;
    }
    const prepared = this.prepared(direction);
    if (prepared !== undefined && !this.usesNoAnimationPageTurnRuntime()) {
      return this.start(direction, prepared, origin, autoGeneration, ttsOwner);
    }
    const direct = direction === 'next' ? this.turnNext() : this.turnPrevious();
    if (direct.kind === 'started') this.beginPerformance(direction, 'direct');
    else this.finishPerformance(direct.kind);
    return direct;
  }

  finishDirect(): void {
    this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
    this.ctx.renderState.pageTurn.pageTurnPresentationWidth = 0;
    this.ctx.renderState.pageTurn.pageTurnDirection = undefined;
    this.ctx.renderState.pageTurn.pageTurnSettlementActive = false;
  }

  isUnknownCatalogEdge(chapterIndex: number, direction: ReaderPageTurnDirection): boolean {
    const delta = direction === 'next' ? 1 : -1;
    return this.ctx.shared.chapterWindow.adjacentChapterIndex(chapterIndex, delta) === undefined &&
      this.ctx.controllers.chapterSession.catalogPending();
  }

  requestCatalog(): void {
    this.ctx.controllers.chapterSession.scheduleCatalog();
  }

  knownBoundary(direction: ReaderPageTurnDirection): ReaderPageTurnOutcome | undefined {
    const page = this.ctx.renderState.published.currentPage;
    if (page === undefined) return { kind: 'busy' };
    const chapter = this.ctx.renderState.published.requireCurrentChapter();
    if (this.isUnknownCatalogEdge(chapter.chapterIndex, direction)) {
      this.requestCatalog();
      return { kind: 'preparing' };
    }
    const boundary = this.ctx.controllers.pagination.knownBoundary(
      direction,
      this.adjacentEvidence(),
      (): number | undefined => this.ctx.controllers.pagination.firstParagraphStart(chapter),
    );
    return boundary === undefined ? undefined : { kind: 'boundary', edge: boundary };
  }

  private turnNext(): ReaderPageTurnOutcome {
    const page = this.ctx.renderState.published.requireCurrentPage();
    const chapter = this.ctx.renderState.published.requireCurrentChapter();
    if (this.ctx.controllers.pagination.advanceLocalPage()) {
      return { kind: 'started' };
    }
    const lastScalar = lastVisibleReadingScalar(chapter.content, readingChapterLayoutMap(chapter));
    if (page.endScalar <= lastScalar) {
      this.ctx.controllers.pagination.measureNextSlice(chapter, page.endScalar);
      return { kind: 'preparing' };
    }
    const nextChapter = this.ctx.shared.chapterWindow.adjacentChapterIndex(chapter.chapterIndex, 1);
    if (nextChapter === undefined) {
      if (this.ctx.controllers.chapterSession.catalogPending()) {
        this.requestCatalog();
        return { kind: 'preparing' };
      }
      return { kind: 'boundary', edge: 'end' };
    }
    this.ctx.controllers.chapterSession.openChapterByIndex(nextChapter, 0, 'next');
    return { kind: 'started' };
  }

  private turnPrevious(): ReaderPageTurnOutcome {
    const page = this.ctx.renderState.published.requireCurrentPage();
    const chapter = this.ctx.renderState.published.requireCurrentChapter();
    const pagination = this.ctx.controllers.pagination;
    if (pagination.retreatLocalPage()) {
      return { kind: 'started' };
    }
    const target = pagination.adjacentTarget('previous', this.adjacentEvidence());
    if (target !== undefined) {
      if (target.chapterIndex === chapter.chapterIndex) {
        pagination.measureAnchorSlice(chapter, target.chapterOffset, 'previous');
        return { kind: 'preparing' };
      }
      return this.turnToPreviousChapter(target.chapterIndex, chapter.chapterIndex, page.startScalar) ?
        { kind: 'started' } :
        { kind: 'preparing' };
    }
    const previousChapter = this.ctx.shared.chapterWindow.adjacentChapterIndex(chapter.chapterIndex, -1);
    if (previousChapter === undefined) {
      if (this.ctx.controllers.chapterSession.catalogPending()) {
        this.requestCatalog();
        return { kind: 'preparing' };
      }
      return { kind: 'boundary', edge: 'start' };
    }
    pagination.discoverPreviousChapterLastPage(
      previousChapter,
      chapter.chapterIndex,
      page.startScalar,
      false,
      this.ctx.renderState.published.materializedContext(),
    );
    return { kind: 'preparing' };
  }

  turnToPreviousChapter(chapter: number, originChapter: number, originOffset: number): boolean {
    return this.ctx.controllers.pagination.turnToPreviousChapter(chapter, originChapter, originOffset);
  }

  // ---- Settlement, slides & deferred work ----

  private clearNativeSlideTimer(): void {
    if (this.nativeSlideTimer >= 0) {
      clearTimeout(this.nativeSlideTimer);
      this.nativeSlideTimer = -1;
    }
  }

  cancelSlideAnimation(snapOffset?: number): void {
    this.coordinator.cancelSlide();
    if (this.slideCancelTimer >= 0) {
      clearTimeout(this.slideCancelTimer);
      this.slideCancelTimer = -1;
    }
    this.clearNativeSlideTimer();
    if (snapOffset !== undefined) {
      this.ctx.renderState.pageTurn.pageTurnOffsetX = snapOffset;
    }
  }

  private captureOriginReceipt(): void {
    const chapter = this.ctx.renderState.published.requireCurrentChapter();
    const stored = this.ctx.shared.exitProgress.committed;
    this.originReceipt = stored?.sourceId === chapter.sourceId && stored.bookId === chapter.bookId &&
      stored.chapterIndex === chapter.chapterIndex && stored.bodyVersion === chapter.bodyVersion &&
      stored.processingVersion === chapter.processingVersion && stored.chapterOffset === (this.ctx.renderState.published.currentPage?.startScalar ?? 0) ? stored : undefined;
  }

  clearOrigin(): void {
    this.originReceipt = undefined;
    this.slidingOrigin = undefined;
  }

  clearLayout(): void {
    this.frozenLayout = undefined;
  }

  start(
    direction: ReaderPageTurnDirection,
    prepared: PreparedReaderPageTurn,
    origin: ReaderPageTurnOrigin = 'manual',
    autoGeneration: number = 0,
    ttsOwner?: ReaderTtsFollowLease,
  ): ReaderPageTurnOutcome {
    const width = this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    if (!this.coordinator.canStagePrepared(this.preparedIsFresh(prepared), width)) {
      this.finishPerformance('busy');
      return { kind: 'busy' };
    }
    const currentChapter = this.ctx.renderState.published.requireCurrentChapter();
    if (prepared.context.chapter.chapterIndex !== currentChapter.chapterIndex) {
      this.ctx.controllers.pageChromeAndContinuous.observeChapterTransition(
        this.ctx.route.sourceId() === this.ctx.localSourceId ? 'local' : 'cache',
        prepared.context.chapter.chapterIndex,
        currentChapter.chapterIndex,
      );
    }
    this.beginPerformance(direction, 'prepared');
    this.activePreparedOrigin = origin;
    this.activePreparedAutoGeneration = autoGeneration;
    this.coordinator.generation += 1;
    const generation = this.coordinator.generation;
    const currentPage = this.ctx.renderState.published.requireCurrentPage();
    this.captureOriginReceipt();
    this.slidingOrigin = {
      target: direction === 'next' ? -width : width,
      generation,
      chapterIndex: currentChapter.chapterIndex,
      pageStartScalar: currentPage.startScalar,
    };
    this.freeze();
    this.settlement.stage(prepared);
    this.coordinator.animationFinished = false;
    this.ctx.renderState.pageTurn.pageTurnDirection = direction;
    this.ctx.renderState.pageTurn.pageTurnPresentationWidth = width;
    this.ctx.renderState.pageTurn.pageTurnSettlementActive = true;

    if (this.usesBookTurnSimulation()) {
      this.bridge.surfaceGeneration = generation;
      this.bridge.phase = 'settling';
      const profile = origin === 'manual' ?
        (this.coordinator.hasRapidWork() ? BOOK_TURN_PROFILE_RAPID : BOOK_TURN_PROFILE_MANUAL) :
        BOOK_TURN_PROFILE_AUTOMATIC;
      const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
      if (profile === BOOK_TURN_PROFILE_AUTOMATIC) {
        this.automaticStart = {
          generation,
          lifecycleToken: lifecycle,
          origin,
          autoGeneration,
          ttsOwner,
          surfaceToken: 0,
          scheduled: false,
          started: false,
          bufferEventReceivedAtMs: 0,
          showRequestedAtMs: Date.now(),
          startedAtMs: 0,
        };
      }
      if (!this.bridge.session.startProgrammatic(generation, direction, profile)) {
        this.rollback(true);
        return { kind: 'busy' };
      }
      this.bridge.armDeadline(generation);
      return { kind: 'started' };
    }

    const targetOffset = direction === 'next' ? -width : width;
    this.startSlide(targetOffset, generation);
    this.bridge.armDeadline(generation);
    return { kind: 'started' };
  }

  private commitCurrent(prepared: PreparedReaderPageTurn, lifecycle: number, generation: number): boolean {
    return this.settlementCurrent(prepared, lifecycle, generation);
  }

  join(generation: number, presentedPersistence: boolean = false): void {
    const result = this.coordinator.joinPersistence(
      generation,
      presentedPersistence,
      (candidate: PreparedReaderPageTurn): boolean => this.preparedIsFresh(candidate),
    );
    if (result.action === 'wait') return;
    if (result.action === 'rollback') {
      const automaticRollback = this.activePreparedOrigin === 'autoTimer';
      const autoGeneration = this.activePreparedAutoGeneration;
      if (automaticRollback) {
        this.playbackController().autoPageCoordinator.retryTurn(autoGeneration);
      }
      this.rollback(false);
      return;
    }
    if (result.action === 'promote') {
      this.promote(result.prepared, result.stored);
    }
  }

  private promote(prepared: PreparedReaderPageTurn, stored?: LocalReadingProgress): void {
    const generation = this.coordinator.generation;
    const selection = this.ctx.route.chapterSelectionToken();
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const direction = prepared.direction;
    const originContext = this.ctx.renderState.published.materializedContext();
    const originPage = this.ctx.renderState.published.currentPage;
    const originChapter = this.ctx.renderState.published.currentChapter;
    this.ctx.renderState.pageTurn.promotePageTurnSlot();
    this.publishDestination(prepared);
    if (originContext !== undefined && originPage !== undefined && originChapter !== undefined) {
      const reverseDirection: ReaderPageTurnDirection = direction === 'next' ? 'previous' : 'next';
      const layout = this.ctx.shared.pageGeometry.sessionLayout(
        this.ctx.renderState.chrome,
        this.ctx.route,
        ReaderWindowCoordinator.metrics(),
      );
      const originKey = this.ctx.controllers.pagination.chapterKey(
        originChapter.chapterIndex,
        originContext.contentVersion,
        layout,
      );
      const reverse = new PreparedReaderPageTurn(
        reverseDirection,
        originPage,
        originContext,
        originKey,
        prepared.context.chapter.chapterIndex,
        prepared.page.startScalar,
        this.ctx.renderState.published.preparationGeneration,
      );
      this.coordinator.setNeighbour(reverseDirection, reverse);
    }
    if (this.usesBookTurnSimulation()) {
      this.bridge.awaitingSlots = true;
      this.bridge.phase = 'logicalPromoted';
      if (!this.bridge.session.commitSlots(generation, direction)) {
        this.bridge.requestStaticFallback(generation);
      }
      this.bridge.armDeadline(generation);
    }
    if (stored !== undefined) {
      this.ctx.controllers.chapterSession.recordCommittedProgress(stored);
    }
    this.afterDestination(prepared, selection, lifecycle);
    if (!this.usesBookTurnSimulation()) {
      this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => this.finishPresentation(generation)));
    }
  }

  rollback(preserveGeneration: boolean = false): void {
    const generation = this.coordinator.generation;
    this.clearAutomaticStart();
    this.settlement.discardDestination();
    this.settlement.releaseCommit();
    this.settlement.clearResult();
    if (this.usesBookTurnSimulation() && this.bridge.surfaceGeneration === generation && this.bridge.phase !== 'released') {
      if (this.bridge.phase === 'rollback') return;
      const motion = this.bridge.motion;
      const accepted = motion?.active === true ? this.bridge.session.endGesture(bookTurnInput(stopBookTurnMotion(motion)), false) :
        this.bridge.session.settle(generation, false);
      if (accepted) {
        this.bridge.phase = 'rollback';
        this.bridge.armDeadline(generation);
        return;
      }
      this.ctx.renderState.pageTurn.bookTurnRuntimeFailed = true;
    }
    if (!preserveGeneration && !this.usesNoAnimationPageTurnRuntime() &&
      this.ctx.renderState.pageTurn.pageTurnOffsetX !== 0) {
      this.ctx.renderState.pageTurn.pageTurnSettlementActive = true;
      this.startSlide(0, generation);
      return;
    }
    this.completeRollback(generation, !preserveGeneration);
  }

  private completeRollback(generation: number, rearm: boolean): void {
    if (generation !== this.coordinator.generation) return;
    this.coordinator.generation += 1;
    this.clearOrigin();
    this.clearLayout();
    this.cancelSlideAnimation(0);
    this.settlement.cancelDeadline();
    this.settlement.discardDestination();
    this.settlement.releaseCommit();
    this.settlement.clearResult();
    this.activePreparedOrigin = 'manual';
    this.activePreparedAutoGeneration = 0;
    this.bridge.motion = undefined;
    this.bridge.phase = 'idle';
    this.bridge.awaitingSlots = false;
    this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
    this.ctx.renderState.pageTurn.pageTurnPresentationWidth = 0;
    this.ctx.renderState.pageTurn.pageTurnDirection = undefined;
    this.ctx.renderState.pageTurn.pageTurnSettlementActive = false;
    this.ctx.renderState.pageTurn.bookTurnSurfaceOpacity = 0;
    this.retryRapid();
    this.finishPerformance('rollback');
    if (rearm) this.rearmAutomaticAfterRollback();
    this.flushDeferredAfterSettlement();
    this.resumeDeferred();
    this.drain();
    this.resumePendingPlayback();
    this.drainPreparation();
  }

  private slideHost(): ReaderPageTurnSlideHost {
    return {
      now: (): number => readerMotionNowMs(),
      mounted: (): boolean => this.ctx.renderState.published.mounted,
      generation: (): number => this.coordinator.generation,
      publishOffset: (offset: number): void => {
        this.ctx.renderState.pageTurn.pageTurnOffsetX = offset;
      },
      finished: (generation: number): void => {
        const status = this.coordinator.finishSlide(generation, this.ctx.renderState.published.lifecycleGeneration);
        if (status === 'rollback') this.finishRollback(generation);
      },
      postFrame: (callback: () => void): void => {
        this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback(callback));
      },
      animateOffset: (target: number, durationMs: number, onFinish: () => void): (() => void) | undefined => {
        if (durationMs <= 0) return undefined;
        let cancelled = false;
        this.ctx.route.uiContext().animateTo(
          {
            duration: durationMs,
            curve: curves.cubicBezierCurve(0.22, 1, 0.36, 1),
            onFinish: (): void => {
              if (!cancelled) onFinish();
            },
          },
          (): void => {
            this.ctx.renderState.pageTurn.pageTurnOffsetX = target;
          },
        );
        return (): void => {
          cancelled = true;
        };
      },
    };
  }

  private startSlide(targetOffset: number, generation: number): void {
    const width = Math.max(1, this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()));
    this.coordinator.startSlide(
      targetOffset,
      generation,
      {
        offset: this.ctx.renderState.pageTurn.pageTurnOffsetX,
        width,
        velocity: 0,
        gestureUndecided: this.coordinator.gesture.axis === 'undecided',
      },
      this.slideHost(),
    );
  }

  finishRollback(generation: number): void {
    if (generation !== this.coordinator.generation) return;
    if (this.usesBookTurnSimulation() && this.bridge.phase !== 'released' && this.bridge.surfaceGeneration === generation) {
      if (this.bridge.session.retainedTerminalGeneration() === generation) {
        this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
        this.ctx.renderState.pageTurn.pageTurnDirection = undefined;
        if (this.rollbackRevisionGeneration !== generation) {
          this.rollbackRevisionGeneration = generation;
          this.ctx.renderState.pageTurn.pageTurnRenderRevision += 1;
        }
        this.bridge.armDeadline(generation);
        this.bridge.scheduleSurfaceRelease(generation);
        return;
      }
      this.ctx.renderState.pageTurn.bookTurnRuntimeFailed = true;
    }
    this.completeRollback(generation, true);
  }

  finishPresentation(generation: number): void {
    if (generation !== this.coordinator.generation) return;
    this.finishPerformance('committed');
    const direction = this.ctx.renderState.pageTurn.pageTurnDirection;
    this.settlement.cancelDeadline();
    this.settlement.discardDestination();
    this.settlement.releaseCommit();
    this.settlement.clearResult();
    this.activePreparedOrigin = 'manual';
    this.activePreparedAutoGeneration = 0;
    this.bridge.motion = undefined;
    this.bridge.phase = 'idle';
    this.bridge.awaitingSlots = false;
    this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
    this.ctx.renderState.pageTurn.pageTurnPresentationWidth = 0;
    this.ctx.renderState.pageTurn.pageTurnDirection = undefined;
    this.ctx.renderState.pageTurn.pageTurnSettlementActive = false;
    this.ctx.renderState.pageTurn.bookTurnSurfaceOpacity = 0;
    this.coordinator.clearProjection();
    this.clearOrigin();
    this.clearLayout();
    if (direction !== undefined) {
      this.coordinator.completeRapid(direction);
    }
    this.flushDeferredAfterSettlement();
    this.resumeDeferred();
    this.schedulePreparation();
    this.drain();
    this.resumePendingPlayback();
    this.scheduleBookTurnTextures();
  }

  private flushDeferredAfterSettlement(): void {
    this.ctx.controllers.pagination.flushDeferredReadingImagePixels();
    this.flushCapsuleMeasurement();
  }

  private rearmAutomaticAfterRollback(): void {
    this.playbackController().rearmAutomaticAfterRollback();
  }

  resumeDeferred(): void {
    const work = this.coordinator.takeDeferredWork(
      this.ctx.renderState.pageTurn.pageTurnSettlementActive,
      this.ctx.renderState.published.mounted,
    );
    if (work === undefined) return;
    if (work.exit) {
      this.ctx.controllers.chapterSession.requestExit();
      return;
    }
    const chapterSession = this.ctx.controllers.chapterSession;
    const chapterAction = this.coordinator.deferredChapterAction(work);
    if (chapterAction === 'requested') {
      chapterSession.onRequestedChapterChanged();
    } else if (chapterAction === 'selected' && work.selection !== undefined) {
      chapterSession.applyDeferredChapterSelection(work.selection);
    } else if (chapterAction === 'replace') {
      this.applyDeferredReplace();
    } else if (chapterAction === 'projection') {
      this.ctx.controllers.pagination.reprojectChapter(work.projectionChapter);
    }
    this.applyDeferredViewport(work);
  }

  clearDeferred(): void {
    this.coordinator.clearDeferredWork();
  }

  deferExit(pending: boolean): void { this.coordinator.deferExit(pending); }
  deferRequestedChapter(): void { this.coordinator.deferRequestedChapter(); }
  deferChapterSelection(selection: ReaderDeferredChapterSelection): void { this.coordinator.deferChapterSelection(selection); }
  discardDeferredSelectionIf(stale: (selection: ReaderDeferredChapterSelection) => boolean): void {
    this.coordinator.discardDeferredSelectionIf(stale);
  }
  deferReplaceReload(): void { this.coordinator.deferReplaceReload(); }
  deferAppearance(appearance: ReaderAppearanceSnapshot): void { this.coordinator.deferAppearance(appearance); }
  deferViewport(width: number, height: number): void { this.coordinator.deferViewport(width, height); }
  deferWindowReflow(): void { this.coordinator.deferWindowReflow(); }
  deferWindowSettings(settings: boolean): void { this.coordinator.deferWindowSettings(settings); }

  // ---- Bookmark pull interaction & chrome snapshot ----

  private clearBookmarkTimers(): void {
    if (this.bookmarkRollbackTimer >= 0) {
      clearTimeout(this.bookmarkRollbackTimer);
      this.bookmarkRollbackTimer = -1;
    }
    if (this.bookmarkLatchTimer >= 0) {
      clearTimeout(this.bookmarkLatchTimer);
      this.bookmarkLatchTimer = -1;
    }
    if (this.bookmarkUnavailableTimer >= 0) {
      clearTimeout(this.bookmarkUnavailableTimer);
      this.bookmarkUnavailableTimer = -1;
    }
  }

  private stopBookmarkRollbackAnimator(): void {
    if (this.bookmarkRollbackAnimator !== undefined) {
      try { this.bookmarkRollbackAnimator.cancel(); } catch (_error) { /* Animator already finished. */ }
      this.bookmarkRollbackAnimator = undefined;
    }
  }

  canStartBookmarkGesture(): boolean {
    if (!this.ctx.renderState.published.mounted) return false;
    const anchor = this.bookmarkFeedbackAnchor();
    if (anchor.length === 0) return false;
    if (!this.bookmarkWriteEnabled()) {
      this.showBookmarkUnavailable('unavailable');
      return false;
    }
    if (this.bookmarkCurrentStatus() === 'unknown' || this.bookmarkPendingAt(anchor)) {
      this.showBookmarkUnavailable('unavailable');
      return false;
    }
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.showBookmarkUnavailable('busy');
      return false;
    }
    return true;
  }

  updateBookmarkGesture(state: ReaderPageGestureState): void {
    if (!this.ctx.renderState.published.mounted) return;
    const currentStatus = this.bookmarkCurrentStatus();
    if (currentStatus === 'unknown') return;
    if (this.activeBookmarkGesture === undefined) {
      this.bookmarkGeneration += 1;
      const chapter = this.ctx.renderState.published.requireCurrentChapter();
      this.activeBookmarkGesture = {
        id: this.bookmarkGeneration,
        anchor: this.bookmarkFeedbackAnchor(),
        chapterIndex: chapter.chapterIndex,
        contentVersion: chapter.contentVersion,
        initialStatus: currentStatus,
      };
      this.bookmarkPreviewAnchor = this.activeBookmarkGesture.anchor;
      this.bookmarkPreviewStatus = currentStatus;
      this.bookmarkLastLatchedTarget = undefined;
    }
    const pull = Math.max(0, state.bookmarkOffsetY);
    const armed = state.bookmarkPreviewChanged;
    const targetBookmarked = armed
      ? this.activeBookmarkGesture.initialStatus !== 'bookmarked'
      : this.activeBookmarkGesture.initialStatus === 'bookmarked';
    const nextPreview: ReaderBookmarkStatus = targetBookmarked ? 'bookmarked' : 'empty';
    this.bookmarkPreviewStatus = nextPreview;
    if (armed && this.bookmarkLastLatchedTarget !== targetBookmarked) {
      this.bookmarkLastLatchedTarget = targetBookmarked;
      this.triggerBookmarkLatchPulse(targetBookmarked);
    } else if (!armed) {
      this.bookmarkLastLatchedTarget = undefined;
    }
    const reduceMotion = this.ctx.route.reduceMotion();
    const frame = readerBookmarkRibbonPull(pull, targetBookmarked, reduceMotion);
    this.ctx.renderState.pageTurn.bookmarkPageOffsetY = pull;
    this.ctx.renderState.pageTurn.bookmarkPullMounted = true;
    this.ctx.renderState.pageTurn.bookmarkRibbonFrame = frame;
    this.ctx.renderState.pageTurn.bookmarkPreviewChanged = armed;
    this.ctx.renderState.pageTurn.bookmarkPullHintOpacity = readerBookmarkHintAlpha(pull);
    this.ctx.renderState.pageTurn.bookmarkPullHintText = this.bookmarkGestureHint(armed);
    this.ctx.renderState.pageTurn.bookmarkPullHintTone = armed ? 'primary' : 'meta';
    this.ctx.renderState.pageTurn.bookmarkPresentationRevision += 1;
  }

  private triggerBookmarkLatchPulse(bookmarked: boolean): void {
    if (this.ctx.route.reduceMotion()) return;
    try {
      vibrator.startVibration({ type: 'time', duration: 12 }, { id: 0, usage: 'touch' });
    } catch (_error) {
      // Vibration is best-effort tactile feedback.
    }
    const peak = bookmarked ? 1.08 : 0.94;
    this.ctx.renderState.pageTurn.bookmarkRibbonLatchScale = peak;
    if (this.bookmarkLatchTimer >= 0) clearTimeout(this.bookmarkLatchTimer);
    this.bookmarkLatchTimer = setTimeout((): void => {
      this.bookmarkLatchTimer = -1;
      if (!this.ctx.renderState.published.mounted) return;
      this.ctx.renderState.pageTurn.bookmarkRibbonLatchScale = 1;
    }, 120);
  }

  releaseBookmarkGesture(changed: boolean): void {
    const ticket = this.activeBookmarkGesture;
    this.activeBookmarkGesture = undefined;
    if (ticket === undefined || !this.bookmarkGestureCurrent(ticket)) {
      this.clearBookmarkMotion();
      return;
    }
    if (changed) {
      this.ctx.renderState.pageTurn.bookmarkPullHintText = this.bookmarkPreviewStatus === 'bookmarked' ? '已移出书签' : '已夹入书签';
      this.ctx.renderState.pageTurn.bookmarkPullHintTone = this.bookmarkPreviewStatus === 'bookmarked' ? 'accent' : 'primary';
      this.toggleBookmark();
    }
    const finalBookmarked = this.bookmarkPreviewStatus === 'bookmarked';
    const target = readerBookmarkRibbonRest(finalBookmarked, this.ctx.route.reduceMotion());
    const finish = (): void => {
      this.clearBookmarkMotion();
      this.drain();
    };
    if (this.ctx.route.reduceMotion() || this.ctx.renderState.pageTurn.bookmarkPageOffsetY <= 0) {
      const param = readerMotionReducedFadeParam(finish);
      this.ctx.route.uiContext().animateTo(param, (): void => {
        this.ctx.renderState.pageTurn.bookmarkPageOffsetY = 0;
        this.ctx.renderState.pageTurn.bookmarkPullHintOpacity = 0;
        this.ctx.renderState.pageTurn.bookmarkRibbonFrame = target;
      });
      return;
    }
    this.bookmarkGeneration += 1;
    this.animateBookmarkRollback(this.bookmarkGeneration, finish, target);
  }

  private bookmarkGestureCurrent(ticket: ReaderBookmarkGestureTicket): boolean {
    if (!this.ctx.renderState.published.mounted) return false;
    const currentAnchor = this.bookmarkFeedbackAnchor();
    return currentAnchor.length > 0 && currentAnchor === ticket.anchor;
  }

  private animateBookmarkRollback(generation: number, finish: () => void, target: ReaderBookmarkRibbonFrame): void {
    this.stopBookmarkRollbackAnimator();
    const startOffset = this.ctx.renderState.pageTurn.bookmarkPageOffsetY;
    const startOpacity = this.ctx.renderState.pageTurn.bookmarkPullHintOpacity;
    const param = motionAnimateParam('reader.bookmark.rollback', finish);
    const duration = param.duration ?? 220;
    const curve = readerMotionStandardCurve();
    const animator = this.ctx.route.uiContext().createAnimator({
      duration,
      easing: 'linear',
      delay: 0,
      fill: 'forwards',
      direction: 'normal',
      iterations: 1,
      begin: 0,
      end: 1,
    });
    this.bookmarkRollbackAnimator = animator;
    animator.onFrame = (fraction: number): void => {
      if (generation !== this.bookmarkGeneration || !this.ctx.renderState.published.mounted) return;
      const eased = curve.interpolate(Math.max(0, Math.min(1, fraction)));
      this.ctx.renderState.pageTurn.bookmarkPageOffsetY = startOffset * (1 - eased);
      this.ctx.renderState.pageTurn.bookmarkPullHintOpacity = startOpacity * (1 - eased);
      this.ctx.renderState.pageTurn.bookmarkRibbonFrame = readerBookmarkRibbonPull(
        this.ctx.renderState.pageTurn.bookmarkPageOffsetY,
        this.bookmarkPreviewStatus === 'bookmarked',
        false,
      );
    };
    animator.onFinish = (): void => {
      if (this.bookmarkRollbackAnimator === animator) this.bookmarkRollbackAnimator = undefined;
      if (generation === this.bookmarkGeneration) {
        this.ctx.renderState.pageTurn.bookmarkRibbonFrame = target;
        finish();
      }
    };
    animator.play();
  }

  private clearBookmarkMotion(): void {
    this.ctx.renderState.pageTurn.bookmarkPageOffsetY = 0;
    this.ctx.renderState.pageTurn.bookmarkPullMounted = false;
    this.ctx.renderState.pageTurn.bookmarkPullHintOpacity = 0;
    this.ctx.renderState.pageTurn.bookmarkPullHintText = '';
    this.ctx.renderState.pageTurn.bookmarkPullHintTone = 'meta';
    this.ctx.renderState.pageTurn.bookmarkPreviewChanged = false;
    this.ctx.renderState.pageTurn.bookmarkRibbonLatchScale = 1;
    this.ctx.renderState.pageTurn.bookmarkRibbonFrame = undefined;
    this.bookmarkPreviewAnchor = '';
    this.bookmarkPreviewStatus = 'unknown';
    this.bookmarkLastLatchedTarget = undefined;
  }

  backgroundBookmark(): void {
    this.interruptBookmarkGesture();
  }

  invalidateBookmarkPageTurn(): void {
    this.clearBookmarkPreview();
    this.clearBookmarkUnavailable();
  }

  private clearBookmarkUnavailable(): void {
    if (this.bookmarkUnavailableTimer >= 0) {
      clearTimeout(this.bookmarkUnavailableTimer);
      this.bookmarkUnavailableTimer = -1;
    }
    this.bookmarkUnavailableOwner = '';
    this.ctx.renderState.overlay.bookmarkUnavailableMessage = '';
  }

  interruptBookmarkGesture(): void {
    this.activeBookmarkGesture = undefined;
    this.bookmarkGeneration += 1;
    this.stopBookmarkRollbackAnimator();
    this.clearBookmarkMotion();
  }

  clearBookmarkPreview(): void {
    this.bookmarkPreviewAnchor = '';
    this.bookmarkPreviewStatus = 'unknown';
  }

  retireBookmark(): void {
    this.interruptBookmarkGesture();
    this.bookmarkPendingAnchor = '';
    this.ctx.renderState.pageTurn.bookmarkPendingTarget = '';
  }

  onBookmarkDirectoryChanged(): void {
    this.reconcileBookmarkPending();
    this.bumpBookmarkPresentationRevision();
  }

  private bumpBookmarkPresentationRevision(): void {
    this.ctx.renderState.pageTurn.bookmarkPresentationRevision += 1;
    this.scheduleBookTurnTextures();
  }

  private bookmarkWriteEnabled(): boolean {
    return this.ctx.route.bookmarkIdentity() !== undefined;
  }

  private matchesBookmarkChapter(mark: LocalReadingBookmark): boolean {
    const chapter = this.ctx.renderState.published.currentChapter;
    if (chapter === undefined || mark.chapterIndex !== chapter.chapterIndex) return false;
    const identity = this.ctx.route.bookmarkIdentity();
    if (identity === undefined) return false;
    return mark.positionScope === undefined ||
      (mark.positionScope.sourceId === identity.sourceId && mark.positionScope.bookId === identity.bookId);
  }

  bookmarkControlStatus(_revision: number): ReaderBookmarkStatus {
    return this.bookmarkCurrentStatus();
  }

  bookmarkControlEnabled(revision: number): boolean {
    const anchor = this.bookmarkFeedbackAnchor();
    return anchor.length > 0 && this.bookmarkWriteEnabled() &&
      this.bookmarkControlStatus(revision) !== 'unknown' && !this.bookmarkPendingAt(anchor);
  }

  private bookmarkCurrentStatus(): ReaderBookmarkStatus {
    const page = this.ctx.renderState.published.currentPage;
    if (page === undefined) return 'unknown';
    const marks = this.ctx.controllers.chapterSession.chapterBookmarks();
    const status = readerBookmarkPageStatus(
      marks,
      page.startScalar,
      page.endScalar,
      (mark: LocalReadingBookmark): boolean => this.matchesBookmarkChapter(mark),
    );
    return status;
  }

  private bookmarkFeedbackAnchor(): string {
    const page = this.ctx.renderState.published.currentPage;
    const chapter = this.ctx.renderState.published.currentChapter;
    if (page === undefined || chapter === undefined) return '';
    return `${this.ctx.route.sourceId()}:${this.ctx.route.bookId()}:${chapter.chapterIndex}:${page.startScalar}:${page.endScalar}`;
  }

  private bookmarkPendingAt(anchor: string): boolean {
    return anchor.length > 0 && this.bookmarkPendingAnchor === anchor &&
      this.ctx.renderState.pageTurn.bookmarkPendingTarget.length > 0;
  }

  bookmarkFeedbackFilled(): boolean {
    const anchor = this.bookmarkFeedbackAnchor();
    const target = this.ctx.renderState.pageTurn.bookmarkPendingTarget;
    if (anchor.length > 0 && anchor === this.bookmarkPendingAnchor && target.length > 0) {
      return target === 'bookmarked';
    }
    if (this.activeBookmarkGesture !== undefined && this.bookmarkPreviewAnchor === anchor) {
      return this.bookmarkPreviewStatus === 'bookmarked';
    }
    return this.bookmarkCurrentStatus() === 'bookmarked';
  }

  bookmarkFeedbackMode(_renderRevision: number): 'hidden' | 'filled' | 'outline' {
    return this.bookmarkFeedbackFilled() ? 'filled' : 'hidden';
  }

  bookmarkFeedbackOpacity(): number {
    return this.bookmarkFeedbackFilled() ? 1 : 0;
  }

  bookmarkRibbonFrame(_renderRevision: number): ReaderBookmarkRibbonFrame | undefined {
    const projection = this.ctx.renderState.pageTurn;
    const frame = projection.bookmarkRibbonFrame;
    if (frame === undefined && projection.bookmarkPullMounted) {
      return readerBookmarkRibbonPull(projection.bookmarkPageOffsetY, this.bookmarkPreviewStatus === 'bookmarked', true);
    }
    return frame;
  }

  bookmarkSnapshotCurrent(_renderRevision: number): ReaderPageBookmarkSnapshot {
    const status = this.bookmarkCurrentStatus();
    return this.buildBookmarkSnapshot(status === 'bookmarked');
  }

  bookmarkSnapshotPrepared(
    chapterIndex: number,
    sourceId: string,
    bookId: string,
    _bodyVersion: string | undefined,
    startScalar: number,
    endScalar: number,
  ): ReaderPageBookmarkSnapshot {
    const marks = this.ctx.controllers.chapterSession.chapterBookmarksFor(chapterIndex, sourceId, bookId);
    const status = readerBookmarkPageStatus(
      marks,
      startScalar,
      endScalar,
      (mark: LocalReadingBookmark): boolean =>
        mark.chapterIndex === chapterIndex &&
        (mark.positionScope === undefined || (mark.positionScope.sourceId === sourceId && mark.positionScope.bookId === bookId)),
    );
    return this.buildBookmarkSnapshot(status === 'bookmarked');
  }

  private buildBookmarkSnapshot(bookmarked: boolean): ReaderPageBookmarkSnapshot {
    const x = this.bookmarkSpineRibbonX();
    return new ReaderPageBookmarkSnapshot(
      bookmarked ? 'filled' : 'hidden',
      bookmarked ? 1 : 0,
      x,
      this.bookmarkPullPaperTop(),
    );
  }

  private reconcileBookmarkPending(): void {
    const anchor = this.bookmarkFeedbackAnchor();
    const target = this.ctx.renderState.pageTurn.bookmarkPendingTarget;
    if (target.length === 0 || anchor !== this.bookmarkPendingAnchor) return;
    const actual = this.bookmarkCurrentStatus();
    if (actual === target) {
      this.clearBookmarkPending();
    }
  }

  private clearBookmarkPending(): void {
    this.bookmarkPendingAnchor = '';
    this.ctx.renderState.pageTurn.bookmarkPendingTarget = '';
  }

  toggleBookmark(): void {
    if (!this.bookmarkWriteEnabled()) {
      this.showBookmarkUnavailable('unavailable');
      return;
    }
    const page = this.ctx.renderState.published.currentPage;
    const chapter = this.ctx.renderState.published.currentChapter;
    if (page === undefined || chapter === undefined) {
      this.showBookmarkUnavailable('unavailable');
      return;
    }
    const anchor = this.bookmarkFeedbackAnchor();
    const existing = this.ctx.controllers.chapterSession.chapterBookmarksInRange(
      chapter.chapterIndex,
      page.startScalar,
      page.endScalar,
    );
    const bookmarkTimes = existing.map((mark: LocalReadingBookmark): number => mark.time);
    this.bookmarkPendingAnchor = anchor;
    this.ctx.renderState.pageTurn.bookmarkPendingTarget = bookmarkTimes.length > 0 ? 'empty' : 'bookmarked';
    const request: ReaderPageBookmarkToggleRequest = {
      positionScope: chapter.bodyVersion !== undefined && chapter.processingVersion !== undefined ? {
        sourceId: this.ctx.route.sourceId(),
        bookId: this.ctx.route.bookId(),
        chapterIndex: chapter.chapterIndex,
        bodyVersion: chapter.bodyVersion,
        processingVersion: chapter.processingVersion,
      } : undefined,
      chapterIndex: chapter.chapterIndex,
      chapterOffset: page.startScalar,
      chapterTitle: chapter.chapterTitle,
      bookmarkTimes,
      bookText: this.bookmarkExcerptText(page),
      onSettled: (_success: boolean): void => {
        if (this.bookmarkPendingAnchor === anchor) {
          this.clearBookmarkPending();
        }
        this.bumpBookmarkPresentationRevision();
      },
    };
    this.ctx.route.onTogglePageBookmark(request);
    this.bumpBookmarkPresentationRevision();
  }

  private bookmarkExcerptText(page: PhysicalReadingPage): string {
    const parts: string[] = [];
    for (const fragment of page.fragments) {
      const trimmed = fragment.text.trim();
      if (trimmed.length > 0) parts.push(trimmed);
      if (parts.join(' ').length >= 60) break;
    }
    return parts.join(' ').slice(0, 60);
  }

  gestureUnavailable(reason: ReaderBookmarkUnavailableReason): void {
    if (!this.playbackController().isReaderPageInteractionEnabled()) return;
    this.showBookmarkUnavailable(reason);
  }

  private showBookmarkUnavailable(reason: ReaderBookmarkUnavailableReason): void {
    const anchor = this.bookmarkFeedbackAnchor();
    const text = this.bookmarkUnavailableText(reason, anchor);
    if (text.length === 0) return;
    const generation = ++this.bookmarkUnavailableGeneration;
    if (this.bookmarkUnavailableTimer >= 0) {
      clearTimeout(this.bookmarkUnavailableTimer);
      this.bookmarkUnavailableTimer = -1;
    }
    this.bookmarkUnavailableOwner = anchor;
    if (!this.ctx.shared.pageGeometry.bookmarkUnavailableHintFits()) {
      this.ctx.renderState.overlay.bookmarkUnavailableMessage = '';
      try {
        this.bookmarkTransientFeedback.show((): UIContext => this.ctx.route.uiContext(), { message: text }, (): boolean =>
          this.ctx.renderState.published.mounted && !this.ctx.renderState.published.exiting &&
          this.bookmarkUnavailableGeneration === generation && this.bookmarkUnavailableOwner === anchor);
      } catch (error) {
        hilog.warn(0x5244, 'Reader', 'Bookmark unavailable toast warning: %{public}s', errorMessageOf(error as Error));
      }
      return;
    }
    this.ctx.renderState.overlay.bookmarkUnavailableMessage = text;
    this.bookmarkUnavailableTimer = setTimeout((): void => {
      this.bookmarkUnavailableTimer = -1;
      if (!this.ctx.renderState.published.mounted || generation !== this.bookmarkUnavailableGeneration) return;
      if (this.bookmarkUnavailableOwner === anchor) {
        this.ctx.renderState.overlay.bookmarkUnavailableMessage = '';
      }
    }, BOOKMARK_UNAVAILABLE_TIMEOUT_MS);
  }

  private bookmarkUnavailableText(reason: ReaderBookmarkUnavailableReason, anchor: string): string {
    if (reason === 'busy') return '页面切换中，请稍后下拉';
    if (this.bookmarkPendingAt(anchor)) return '书签正在保存，请稍后再试';
    const recovery = this.ctx.route.bookmarkRecovery();
    if (recovery.bookmarks.visible) {
      return '原书签操作待核对，请在“更多 → 待处理事项”中核对原记录';
    }
    return this.bookmarkCurrentStatus() === 'unknown' ? '书签尚未加载，请稍后下拉' : '页面尚未就绪，请稍后下拉';
  }

  bookmarkHintLabel(): string {
    return this.bookmarkGestureHint(this.ctx.renderState.pageTurn.bookmarkPreviewChanged);
  }

  private bookmarkGestureHint(armed: boolean): string {
    const initial = this.activeBookmarkGesture?.initialStatus ?? this.bookmarkCurrentStatus();
    const remove = initial === 'bookmarked';
    return (armed ? '松手' : '下拉') + (remove ? '移出书签' : '夹入书签');
  }

  bookmarkUnavailableCurrent(_renderRevision: number): boolean {
    return this.ctx.renderState.overlay.bookmarkUnavailableMessage.length > 0;
  }

  bookmarkHintAlpha(_renderRevision: number): number {
    return this.ctx.renderState.pageTurn.bookmarkPullHintOpacity;
  }

  bookmarkPullOffset(): number {
    return this.ctx.renderState.pageTurn.bookmarkPageOffsetY;
  }

  bookmarkPullMounted(): boolean {
    return this.ctx.renderState.pageTurn.bookmarkPullMounted;
  }

  bookmarkPullPaperTop(): number {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const hideStatusBar = this.ctx.renderState.chrome.readerSettingsSnapshot.hideStatusBar === true;
    return this.ctx.shared.pageGeometry.bookmarkRibbonPaperTop(layout, hideStatusBar);
  }

  bookmarkPullHintTopInset(): number {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const hideStatusBar = this.ctx.renderState.chrome.readerSettingsSnapshot.hideStatusBar === true;
    return this.ctx.shared.pageGeometry.bookmarkPullHintTopInset(layout, hideStatusBar);
  }

  private bookmarkCornerLayout(): ReaderPageChromeLayoutSnapshot {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    return this.ctx.shared.pageGeometry.bookmarkCornerLayout(
      layout,
      this.ctx.route.uiContext(),
      this.ctx.route.bookTitle(),
      this.ctx.renderState.chrome.pageChromeClockText,
      this.ctx.renderState.chrome.readerSettingsSnapshot,
    );
  }

  bookmarkSpineRibbonX(): number {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const hideStatusBar = this.ctx.renderState.chrome.readerSettingsSnapshot.hideStatusBar === true;
    return this.ctx.shared.pageGeometry.bookmarkRibbonX(this.bookmarkCornerLayout(), layout, hideStatusBar);
  }

  bookmarkSpineRibbonFrame(renderRevision: number): ReaderBookmarkRibbonFrame {
    return this.bookmarkRibbonFrame(renderRevision) ??
      readerBookmarkRibbonRest(this.bookmarkFeedbackFilled(), this.ctx.route.reduceMotion());
  }

  bookmarkRibbonLatchScale(): number {
    return this.ctx.renderState.pageTurn.bookmarkRibbonLatchScale;
  }

  bookmarkContinuousMarkerFrame(renderRevision: number): ReaderBookmarkRibbonFrame {
    return this.bookmarkRibbonFrame(renderRevision) ??
      readerBookmarkRibbonRest(this.bookmarkFeedbackFilled(), true);
  }

  bookmarkMarkerNight(): boolean {
    return readerAppearanceChromeTone(this.bookmarkThemeKey()) === 'light';
  }

  private bookmarkThemeKey(): ReaderAppearanceTheme {
    return this.ctx.renderState.chrome.appearanceSnapshot.activeTheme;
  }

  bookmarkFeedbackTheme(): ReaderThemeDefinition {
    return readerThemeDefinition(this.bookmarkThemeKey());
  }

  bookmarkPullHintInk(): string {
    const theme = this.bookmarkFeedbackTheme();
    const tone: ReaderBookmarkHintTone = this.ctx.renderState.pageTurn.bookmarkPullHintTone;
    if (tone === 'primary') return readerAppColor('TOK_READ_PRIMARY', theme.scheme);
    if (tone === 'accent') return readerAppColor('TOK_ACCENT', theme.scheme);
    return theme.chromeMeta;
  }

  bookmarkQuietHintText(_renderRevision: number): string {
    return this.ctx.renderState.overlay.bookmarkUnavailableMessage;
  }

  bookmarkHintGeometry(): ReaderPageGeometryHost {
    return this.ctx.shared.pageGeometry;
  }
}
