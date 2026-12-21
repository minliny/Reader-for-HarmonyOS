import type { AnimatorResult } from '@ohos.animator';
import curves from '@ohos.curves';
import type { UIContext } from '@ohos.arkui.UIContext';
import vibrator from '@ohos.vibrator';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingBookmark, LocalReadingProgress, LocalReadingProgressState } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import {
  readerPageTransitionUsesPreparedPages,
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
import type { ReaderAppearanceSnapshot, ReaderAppearanceTheme } from '../application/ReaderAppearanceState';
import { lastVisibleReadingScalar, persistReaderMeasuredProgress, type ReaderMeasuredProgressGateway } from '../application/ReadingFirstPageOpening';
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
  type ReaderPageTurnDeferredWork,
  type ReaderPageTurnGestureRenderer,
  type ReaderPageTurnSlideHost,
  type ReaderPreparedNeighbourOwner,
  type ReaderRapidPageTurnHost,
} from '../application/ReadingPageTurnCoordinator';
import { readingChapterLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReaderDeferredChapterSelection } from '../presentation/ReaderChapterSelectionOwner';
import {
  ReaderBookmarkRibbonFrame,
  ReaderPageBookmarkSnapshot,
  readerBookmarkCommittedHint,
  readerBookmarkGestureMatchesRelease,
  readerBookmarkHintAlpha,
  readerBookmarkInterpolateFrame,
  readerBookmarkMatchesChapterVersion,
  readerBookmarkPageStatus,
  readerBookmarkRibbonPull,
  readerBookmarkRibbonRest,
  type ReaderCurrentPageBookmarkRequest,
  type ReaderPageBookmarkDecision,
  type ReaderPageBookmarkToggleRequest,
} from '../presentation/ReaderBookmarkProjection';
import {
  PreparedReaderPageTurn,
  ReaderPageTurnPreparation,
  ReaderPageTurnTarget,
  readerStatusBarTemporarilyVisible,
  type ReaderAutomaticPageStart,
  type ReaderMaterializedChapterContext,
} from '../presentation/ReaderPagePresentationModels';
import type { ReaderPageTurnOrigin, ReaderTtsFollowLease } from '../presentation/ReaderReadingFollowTypes';
import type { PhysicalReadingPage, ReadingSurfacePageFragment } from '../presentation/ReadingPhysicalPageModels';
import {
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
  type BookTurnMotionState,
} from './BookTurnNativeBridge';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import {
  readerEffectiveHideStatusBar,
  type ReaderPageChromeLayoutSnapshot,
} from './ReaderPageChromeLayout';
import { firstReaderParagraphStart, type ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import { readerControlHostVisible } from '../presentation/ReaderControlState';
import {
  createIdleReaderPageGestureState, readerBookTurnRuntimeSpec, readerPageDragStartOrigin,
  readerPageDragVisualOffset, resumeReaderPagePan, type ReaderBookTurnRuntimeSpec,
  type ReaderPageGesturePhase, type ReaderPageGestureState, type ReaderPageTapIntent,
  type ReaderPageTurnDirection, type ReaderPageTurnOutcome,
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
import type { ReaderPageTurnInputs } from './ReadingSessionContext';

const BOOKMARK_UNAVAILABLE_TIMEOUT_MS = 1800;

interface ReaderBookmarkGestureTicket {
  readonly id: number;
  readonly anchor: string;
  readonly chapterIndex: number;
  readonly contentVersion: string;
  readonly initialStatus: 'empty' | 'bookmarked';
}

interface ReaderCapturedPageBookmarkAnchor {
  anchor: string;
  chapterIndex: number;
  chapterOffset: number;
  chapterTitle: string;
  positionScope?: RemoteReadingPositionScope;
  bookText: string;
  startScalar: number;
  endScalar: number;
}

export type ReaderBookmarkUnavailableReason = 'busy' | 'unavailable' | 'multipleHistory';

interface ReaderSettlementTimer {
  set: (delayMs: number, callback: () => void) => number;
  clear: (timer: number) => void;
}

export type ReaderDeferredTurnWork = ReaderPageTurnDeferredWork<ReaderDeferredChapterSelection, ReaderAppearanceSnapshot, boolean>;

export interface ReaderPageTurnSession extends ReaderMeasuredProgressGateway {
  canPersistPresentedProgress(): boolean;
  runProgressCommitSerial(operation: () => Promise<void>): Promise<void>;
  loadProgress(bookId: string, isCurrent: () => boolean): Promise<LocalReadingProgressState>;
}

export interface ReaderPageTurnEffects {
  readonly session: () => ReaderPageTurnSession;
  readonly handoffPendingProgress: () => void;
  readonly onProgressConfirmed: (stored: LocalReadingProgress) => void;
  readonly onChapterCommitted: (chapter: number, title: string) => void;
  readonly requestCatalog: () => void;
  readonly openNextChapter: (chapter: number, origin: ReaderPageTurnOrigin, autoGeneration: number) => void;
  readonly retireChapterPlayback: (origin: ReaderPageTurnOrigin) => void;
  readonly requestExit: () => void;
  readonly applyRequestedChapter: () => void;
  readonly applyDeferredChapterSelection: (selection: ReaderDeferredChapterSelection) => void;
  readonly renderPage: (prepared?: PreparedReaderPageTurn) => ReaderPageTurnRenderPage;
  readonly scheduleSpeechFollow: () => void;
  readonly invalidateSpeechFollow: (detachManual?: boolean) => void;
  readonly onPageTurnCommitted: () => void;
  readonly openControl: () => void;
  readonly stepContinuous: (direction: ReaderPageTurnDirection, origin?: ReaderPageTurnOrigin, automaticGeneration?: number) => ReaderPageTurnOutcome;
  readonly discardAdjacentMeasurement: () => void;
  readonly publishDestination: (prepared: PreparedReaderPageTurn) => void;
  readonly prepareNeighbour: (target: ReaderPageTurnTarget, direction: ReaderPageTurnDirection,
    preparation: ReaderPageTurnPreparation, selection: number, lifecycle: number,
    onReady: (prepared: PreparedReaderPageTurn) => void, onError: (error: Error) => void) => void;
  readonly measurePreviousChapter: (chapterIndex: number, originChapter: number, originOffset: number,
    prepareOnly: boolean, origin?: ReaderMaterializedChapterContext, targetOffset?: number) => void;
  readonly measurePageAt: (chapter: ReadingSessionChapter, scalar: number, playbackCurrent?: () => boolean) => void;
  readonly observeChapterTransition: (source: 'local' | 'cache', chapterIndex: number, originChapter: number) => void;
  readonly flushDeferredImages: () => void;
  readonly resumeDeferredMeasurement: () => void;
  readonly reprojectChapter: (chapterIndex: number) => void;
}

/** Owns page-turn runtime, native book-turn coordination, preparation queue, gesture input, settlement and bookmark pull. */
export class ReaderPageTurnController {
  private readonly ctx: ReaderPageTurnInputs;
  private readonly settlementTimer: ReaderSettlementTimer = {
    set: (delayMs: number, callback: () => void): number => setTimeout(callback, delayMs),
    clear: (timer: number): void => clearTimeout(timer),
  };
  private readonly settlement: ReaderPreparedPageSettlement<PreparedReaderPageTurn>;
  private readonly coordinator: ReadingPageTurnCoordinator<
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
  private activePreparedOrigin: ReaderPageTurnOrigin = 'manual';
  private activePreparedAutoGeneration: number = 0;

  private activePointerId: number = -1;
  private pointerDown: boolean = false;
  private rollbackRevisionGeneration: number = -1;
  private pendingRollbackRearmAuto: boolean = true;
  private pointerCompletionTimer: number = -1;
  private nativeSlideTimer: number = -1;
  private nativeSlideToken: number = 0;
  private dragOriginOffsetX: number | undefined = undefined;
  private originReceipt: ReaderPageTurnOriginReceipt | undefined = undefined;

  // Bookmark pull gesture & ribbon state
  private bookmarkGeneration: number = 0;
  private activeBookmarkGesture: ReaderBookmarkGestureTicket | undefined = undefined;
  private bookmarkLastLatchedTarget: boolean | undefined = undefined;
  private bookmarkRollbackAnimator: AnimatorResult | undefined = undefined;
  private bookmarkLatchTimer: number = -1;
  private bookmarkUnavailableTimer: number = -1;
  private bookmarkUnavailableGeneration: number = 0;
  private bookmarkUnavailableOwner: string = '';

  private readonly effects: ReaderPageTurnEffects;
  private readonly flushCapsuleMeasurement: () => void;
  private readonly applyDeferredViewport: (work: ReaderDeferredTurnWork) => void;
  private readonly applyDeferredReplace: () => void;

  constructor(ctx: ReaderPageTurnInputs, flushCapsuleMeasurement: () => void,
    applyDeferredViewport: (work: ReaderDeferredTurnWork) => void, applyDeferredReplace: () => void,
    effects: ReaderPageTurnEffects) {
    this.ctx = ctx;
    this.effects = effects;
    this.flushCapsuleMeasurement = flushCapsuleMeasurement;
    this.applyDeferredViewport = applyDeferredViewport;
    this.applyDeferredReplace = applyDeferredReplace;
    this.bookmarkTransientFeedback = ctx.shared.transientFeedback;
    this.settlement = new ReaderPreparedPageSettlement<PreparedReaderPageTurn>({
      current: (prepared: PreparedReaderPageTurn, lifecycle: number, generation: number): boolean =>
        this.settlementCurrent(prepared, lifecycle, generation),
      canPresent: (_prepared: PreparedReaderPageTurn): boolean =>
        this.effects.session().canPersistPresentedProgress(),
      persistPresented: (prepared: PreparedReaderPageTurn, lifecycle: number): Promise<void> =>
        this.persistPresentedPrepared(prepared, lifecycle),
      write: (prepared: PreparedReaderPageTurn, current: () => boolean): Promise<LocalReadingProgress> =>
        this.writePrepared(prepared, current),
      acquireWrite: (_lifecycle: number): (() => void) =>
        this.ctx.shared.exitProgress.acquireWrite((): boolean => this.ctx.renderState.published.mounted),
      gateway: (): ReaderPageTurnProgressGateway => ({
        runProgressCommitSerial: (operation: () => Promise<void>): Promise<void> =>
          this.effects.session().runProgressCommitSerial(operation),
        loadProgress: (bookId: string, isCurrent: () => boolean) =>
          this.effects.session().loadProgress(bookId, isCurrent),
        handoffPendingProgress: (): void => this.effects.handoffPendingProgress(),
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
        mounted: (): boolean => this.ctx.renderState.published.mounted && this.ctx.route.appForeground(),
        sessionMounted: (): boolean => this.ctx.renderState.published.mounted,
        exiting: (): boolean => this.ctx.renderState.published.exiting,
        lifecycle: (): number => this.ctx.renderState.published.lifecycleGeneration,
        surfaceMounted: (): boolean => this.shouldMountBookTurnSurface(),
        simulation: (): boolean => this.usesBookTurnSimulation(),
        launchBlocked: (): boolean => this.ctx.renderState.overlay.launchRenderWorkBlocked(),
        controlVisible: (): boolean => readerControlHostVisible(this.ctx.renderState.chrome.controlSession),
        ready: (): boolean => this.ctx.renderState.published.ready && this.ctx.renderState.published.currentPage !== undefined,
        preparing: (): boolean => this.preparing(),
        preparationGeneration: (): number => this.ctx.renderState.published.preparationGeneration,
        inputPhase: (): ReaderPageGesturePhase => this.inputPhase(),
        viewportWidth: (): number => this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
        viewportHeight: (): number => this.ctx.shared.pageGeometry.sessionViewportHeight(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
        reduceMotion: (): boolean => this.ctx.route.reduceMotion(),
        layout: (): ReaderReadingLayoutSnapshot => this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
        appearance: (): ReaderAppearanceSnapshot => this.ctx.renderState.chrome.appearanceSnapshot,
        currentPage: (): ReaderPageTurnRenderPage => this.effects.renderPage(),
        preparedPage: (direction: ReaderPageTurnDirection): ReaderPageTurnRenderPage | undefined => {
          const candidate = this.prepared(direction);
          return candidate === undefined ? undefined : this.effects.renderPage(candidate);
        },
        textureReady: (): void => this.resumeAfterTextureFrame(),
        framePresented: (event: BookTurnNativeEvent): void => this.admitAutomaticPageStart(event),
        join: (generation: number): void => this.join(generation),
        finishRollback: (generation: number): void => this.finishRollback(generation),
        finishSuccessfulPresentation: (generation: number): void => this.finishPresentation(generation),
        automaticStartPending: (): boolean => this.automaticStart !== undefined && !this.automaticStart.started,
        clearAutomaticStart: (): void => this.clearAutomaticStart(),
        cancelAutomaticStart: (): void => this.cancelAutomaticPageStart(),
        animateRollback: (): void => {
          this.rollback(false);
        },
        onPresentationReady: (): void => {
          this.ctx.renderState.pageTurn.chapterPresentationRevision += 1;
        },
        handoffPendingProgress: (): void => this.effects.handoffPendingProgress(),
        releaseRecoveryInput: (): void => this.releaseRecoveryInput(),
        drainInput: (): void => this.drainInputAndResume(),
      },
    );
    this.preparationQueue = new ReaderPagePreparationQueue(
      (run: () => void, delayMs: number): number => setTimeout(run, delayMs),
      (timer: number): void => clearTimeout(timer),
    );
  }

  mount(): void {
    if (!this.ctx.route.appForeground()) return;
    this.bridge.session.mount((event: BookTurnNativeEvent): void => this.onNativeEvent(event));
    if (this.ctx.renderState.published.paginationWork.busy) this.effects.resumeDeferredMeasurement();
    this.drainPreparation();
  }

  suspendBookTurnSurface(): void {
    const active = this.ctx.renderState.pageTurn.pageTurnSettlementActive || this.bridge.motion !== undefined;
    const uncommitted = active && !this.settlement.commitStarted;
    this.retirePointer();
    if (this.shouldMountBookTurnSurface()) {
      this.bridge.session.release(true);
      this.bridge.releaseContent();
      if (uncommitted) {
        this.coordinator.cancelRapid();
        this.completeRollback(this.coordinator.generation, false);
      } else if (active) {
        this.pendingRollbackRearmAuto = false;
        this.bridge.fail();
        if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
          this.effects.handoffPendingProgress();
          this.releaseRecoveryInput();
        }
      }
      return;
    }
    if (uncommitted) {
      this.coordinator.cancelRapid();
      this.completeRollback(this.coordinator.generation, false);
    } else if (active) {
      switch (this.settlement.commitOutcome()) {
        case 'ready-to-join':
          this.join(this.coordinator.generation);
          if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
            this.finishPresentation(this.coordinator.generation);
          }
          return;
        case 'promoted':
          this.finishPresentation(this.coordinator.generation);
          return;
        case 'failed':
          this.coordinator.cancelRapid();
          this.completeRollback(this.coordinator.generation, false);
          return;
        case 'in-flight':
        case 'idle':
          this.effects.handoffPendingProgress();
          this.releaseRecoveryInput();
          return;
      }
    }
  }

  refreshBookTurnViewport(): void {
    this.bridge.refreshViewport();
  }

  private settlementCurrent(prepared: PreparedReaderPageTurn, lifecycle: number, generation: number): boolean {
    return this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
      generation === this.coordinator.generation &&
      this.settlement.prepared === prepared &&
      this.ctx.route.matchesReaderIdentity(prepared.key.sourceId, prepared.key.bookId);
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
    const gateway = this.effects.session();
    const selection = this.ctx.route.chapterSelectionToken();
    const anchor = this.preparedAnchor(prepared);
    return persistReaderMeasuredProgress(
      () => gateway,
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
    const gateway = this.effects.session();
    const anchor = this.preparedAnchor(prepared);
    const selection = this.ctx.route.chapterSelectionToken();
    const isAdmitted = (): boolean =>
      this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
      this.ctx.route.matchesReaderIdentity(prepared.key.sourceId, prepared.key.bookId);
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
    this.effects.onProgressConfirmed(stored);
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
    return this.ctx.renderState.effectivePageTurnStyle(this.ctx.route.reduceMotion());
  }

  usesNoAnimationPageTurnRuntime(): boolean {
    return this.effectivePageTurnStyle() === 'none';
  }

  inputPhase(): ReaderPageGesturePhase {
    return this.coordinator.phase(this.ctx.renderState.pageTurn.pageTurnSettlementActive, this.coordinator.gesture.phase);
  }

  private pageInputEnabled(): boolean {
    return this.ctx.renderState.pageInteractionEnabled(this.ctx.route) && !this.ctx.renderState.pageTurn.textSelectionActive;
  }

  tapOnlyInput(): boolean {
    return this.coordinator.isTapOnlyInput(
      this.pageInputEnabled(),
      this.ctx.renderState.chrome.readerWindowPolicyPending,
      this.ctx.renderState.pageTurn.pageTurnSettlementActive,
    );
  }

  canTurnPage(direction?: ReaderPageTurnDirection): boolean {
    const published = this.ctx.renderState.published;
    const preparing = this.preparing() && !this.canAllowReadyForwardOverReverseSpeculation(direction);
    return this.coordinator.canAdmitPageTurn({
      ready: published.ready, loadingChapter: this.ctx.renderState.session.loadingChapterIndex !== undefined,
      hasCurrentPage: published.currentPage !== undefined, selectionPublished: published.selectionPublished(this.ctx.route.chapterSelectionToken()),
      writeActive: this.ctx.shared.exitProgress.writeActive, preparing, inputEnabled: this.pageInputEnabled(),
      windowPolicyPending: this.ctx.renderState.chrome.readerWindowPolicyPending, settlementActive: this.ctx.renderState.pageTurn.pageTurnSettlementActive,
    });
  }

  hasOnlySpeculativeReversePreparation(): boolean {
    const work = this.ctx.renderState.published.paginationWork;
    if (!work.busy) return false;
    const activeDir = this.activePreparation?.direction;
    if (activeDir !== undefined && activeDir !== 'previous') return false;
    const pendingJob = work.pendingAdjacentJob;
    if (pendingJob !== undefined && pendingJob.direction !== 'previous') return false;
    const prevMeasurement = work.previousChapterMeasurement;
    if (prevMeasurement !== undefined && !prevMeasurement.prepareOnly) return false;
    if (work.activeChapter !== undefined && prevMeasurement?.prepareOnly !== true &&
      pendingJob?.direction !== 'previous') {
      return false;
    }
    return prevMeasurement?.prepareOnly === true || pendingJob?.direction === 'previous' ||
      activeDir === 'previous';
  }

  private canAllowReadyForwardOverReverseSpeculation(direction?: ReaderPageTurnDirection): boolean {
    return direction === 'next' && this.hasOnlySpeculativeReversePreparation();
  }

  private interruptSpeculativeReverseForForward(direction: ReaderPageTurnDirection): void {
    // Only interrupt active/pending measurement or reverse activePreparation; leave an idle in-flight
    // loadAdjacent alive so rollback can resume it and promotion retires it (preserving a05 deferral invariants).
    const work = this.ctx.renderState.published.paginationWork;
    if (direction === 'next' && this.hasOnlySpeculativeReversePreparation() &&
      (this.activePreparation?.direction === 'previous' ||
        work.activeChapter !== undefined || work.pendingAdjacentJob !== undefined)) {
      this.interruptAdjacentMeasurement();
    }
  }

  beginControlOpen(): boolean {
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive &&
      this.settlement.commitStarted && !this.settlement.commitFinished) {
      this.effects.handoffPendingProgress();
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

  clearAutomaticStart(): void {
    this.automaticStart = undefined;
  }

  private autoPageGenerationCurrent(generation: number): boolean {
    const state = this.ctx.shared.autoPage.snapshot(this.ctx.renderState.session.autoPageRevision);
    return state.generation === generation && state.status === 'running';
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
      (start.origin !== 'autoTimer' || this.autoPageGenerationCurrent(start.autoGeneration)) &&
      (start.origin !== 'ttsFollow' ||
        (start.ttsOwner !== undefined && this.ctx.renderState.isTtsFollowCurrent(start.ttsOwner)));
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
      this.automaticStart = undefined;
      this.bridge.armDeadline(pending.generation);
    }));
  }

  cancelAutomaticPageStart(origin?: ReaderPageTurnOrigin): void {
    const start = this.automaticStart;
    const activeOrigin = start?.origin ?? this.activePreparedOrigin;
    if (!this.coordinator.canRetireAutomaticTurn(this.ctx.renderState.pageTurn.pageTurnSettlementActive, activeOrigin, origin)) {
      if (start !== undefined && (origin === undefined || start.origin === origin)) this.clearAutomaticStart();
      return;
    }
    if (start !== undefined && start.generation !== this.coordinator.generation) return;
    this.rollback(true, true);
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

  finishChapterTurn(continuous: boolean): void {
    if (!continuous && this.usesNoAnimationPageTurnRuntime()) {
      this.completeDirectTurn();
    } else {
      if (!continuous) this.completeRapid();
      this.ctx.shared.autoPage.pageCommitted();
    }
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
    this.ctx.shared.autoPage.resumePendingTurn();
    this.effects.scheduleSpeechFollow();
  }

  drainInputAndResume(): void {
    this.drain();
    this.drainPreparation();
    this.resumePendingPlayback();
  }

  private interruptAdjacentMeasurement(): void {
    this.activePreparation = undefined;
    this.effects.discardAdjacentMeasurement();
  }

  private adjacentEvidence(): ReaderAdjacentPageEvidence {
    const renderState = this.ctx.renderState;
    const route = this.ctx.route;
    const geometry = this.ctx.shared.pageGeometry;
    const page = renderState.published.requireCurrentPage();
    const chapter = renderState.published.requireCurrentChapter();
    const map = renderState.published.currentLayoutMap ?? readingChapterLayoutMap(chapter);
    return {
      chapterIndex: chapter.chapterIndex,
      startScalar: page.startScalar,
      endScalar: page.endScalar,
      window: this.ctx.shared.chapterWindow,
      currentKey: () => geometry.chapterKey(renderState, route, ReaderWindowCoordinator.metrics(), chapter.chapterIndex, chapter.contentVersion),
      chapterKey: (chapterIndex: number) => geometry.existingChapterKey(renderState, route, ReaderWindowCoordinator.metrics(), chapterIndex),
      lastVisibleScalar: () => lastVisibleReadingScalar(chapter.content, map),
      chapterStartsAtPage: (): boolean => renderState.published.chapterStartsAt(page.startScalar),
      gapText: (startScalar: number, endScalar: number): string | undefined => {
        if (startScalar < map.residentStart() || endScalar > map.residentEnd() || startScalar > endScalar) {
          return undefined;
        }
        return map.sliceByScalar(startScalar, endScalar);
      },
    };
  }

  publishDestination(prepared: PreparedReaderPageTurn): void {
    this.effects.publishDestination(prepared);
  }

  afterDestination(prepared: PreparedReaderPageTurn, selection: number, lifecycle: number): void {
    if (!this.ctx.renderState.published.mounted) return;
    if (selection !== this.ctx.route.chapterSelectionToken()) return;
    this.effects.onChapterCommitted(prepared.key.chapterIndex, prepared.context.chapter.chapterTitle);
    this.effects.onPageTurnCommitted();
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

  // ---- Invalidation & teardown ----

  private resetTurnSettlement(
    reason: 'committed' | 'rollback' | 'invalidate' | 'unknown-handoff',
    snapOffset: number = 0,
  ): void {
    const activeSurfaceGeneration =
      (reason === 'invalidate' || reason === 'unknown-handoff') &&
      this.bridge.surfaceGeneration > 0 &&
      this.bridge.phase !== 'idle' &&
      this.bridge.phase !== 'released'
        ? this.bridge.surfaceGeneration
        : 0;
    if (activeSurfaceGeneration > 0) {
      this.bridge.clearActiveSurface(activeSurfaceGeneration);
    }
    this.coordinator.generation += 1;
    this.coordinator.animationFinished = false;
    this.cancelSlideAnimation(snapOffset);
    this.coordinator.clearAdmittedPrepared();
    this.clearOrigin();
    this.clearAutomaticStart();
    this.rollbackRevisionGeneration = -1;
    this.pendingRollbackRearmAuto = true;
    this.activePreparedOrigin = 'manual';
    this.activePreparedAutoGeneration = 0;
    this.dragOriginOffsetX = undefined;
    this.settlement.cancelDeadline();
    this.settlement.reset();
    this.bridge.motion = undefined;
    this.bridge.surfaceGeneration = 0;
    this.bridge.phase = 'idle';
    this.bridge.awaitingSlots = false;
    this.bridge.staticFallbackPending = false;
    this.ctx.renderState.pageTurn.pageTurnSettlementActive = false;
    this.ctx.renderState.pageTurn.pageTurnOffsetX = snapOffset;
    this.ctx.renderState.pageTurn.pageTurnPresentationWidth = 0;
    this.ctx.renderState.pageTurn.pageTurnDirection = undefined;
    this.ctx.renderState.pageTurn.bookTurnSurfaceOpacity = 0;
  }

  invalidate(
    restorePreparation: boolean,
    preserveRapidPageTarget: boolean = false,
    preserveTtsFollow: boolean = false,
  ): void {
    this.interruptAdjacentMeasurement();
    if (!preserveRapidPageTarget) this.coordinator.clearDeferredWork();
    this.coordinator.clearNeighbours();
    this.preparationQueue.reset(restorePreparation ? this.bridge.preferredDirection : undefined);
    this.preparationQueue.cancelRetry();
    if (!preserveRapidPageTarget) {
      this.coordinator.cancelRapid();
      this.coordinator.releaseDeferredPointer();
    }
    if (!preserveTtsFollow) {
      this.effects.invalidateSpeechFollow();
    }
    this.bridge.invalidateTextures();
    this.resetTurnSettlement('invalidate');
    this.retirePointer();
    this.finishInterruptedBookmark();
  }

  releaseRecoveryInput(): void {
    this.interruptAdjacentMeasurement();
    this.resetTurnSettlement('unknown-handoff');
    this.coordinator.cancelRapid();
    this.retirePointer();
  }

  rollbackUncommittedBookTurnSettlement(): boolean {
    if (!this.ctx.renderState.pageTurn.pageTurnSettlementActive || this.settlement.commitStarted) return false;
    this.rollback(true, false);
    return true;
  }

  private retryUncommittedAutomaticPage(): boolean {
    const start = this.automaticStart;
    if (start?.origin === 'autoTimer') {
      this.ctx.shared.autoPage.retryTurn(start.autoGeneration);
      return true;
    }
    if (this.activePreparedOrigin === 'autoTimer') {
      this.ctx.shared.autoPage.retryTurn(this.activePreparedAutoGeneration);
      return true;
    }
    return false;
  }

  retireForReduceMotion(): void {
    this.invalidate(false);
    this.bridge.releaseContent();
    this.bridge.session.clearCapturedTextures();
    this.ctx.renderState.pageTurn.bookTurnSurfaceOpacity = 0;
  }

  /** Final release after input invalidation, stage detach and texture drain. */
  dispose(): void {
    this.bridge.staticFallbackPending = false;
    this.bridge.surfaceRecoveryPending = false;
    this.clearOrigin();
    this.clearNativeSlideTimer();
    this.clearBookmarkTimers();
    this.clearBookmarkUnavailable();
    this.stopBookmarkRollbackAnimator();
    this.settlement.cancelDeadline();
    this.preparationQueue.cancelRetry();
    this.bridge.session.release();
  }

  // ---- Preparation Queue ----

  cancelRapid(): void {
    this.coordinator.cancelRapid();
  }

  cancelPreparationRetry(): void {
    this.preparationQueue.cancelRetry();
  }

  schedulePreparation(): void {
    if (!this.ctx.renderState.published.mounted || !this.ctx.renderState.published.ready) return;
    if (this.ctx.renderState.continuousActive()) return;
    this.preparationQueue.reset(this.bridge.preferredDirection);
    this.drainPreparation();
  }

  enqueuePreparation(direction: ReaderPageTurnDirection): void {
    this.preparationQueue.prioritize(direction);
    this.drainPreparation();
  }

  private preparationPort(): ReaderPagePreparationPort {
    return {
      renderWorkBlocked: (): boolean => this.ctx.renderState.overlay.launchRenderWorkBlocked(),
      laneBlocked: (): boolean =>
        !this.ctx.renderState.published.mounted || this.ctx.renderState.published.exiting ||
        this.pointerDown ||
        this.ctx.renderState.pageTurn.pageTurnSettlementActive ||
        !this.ctx.route.appForeground() ||
        !this.ctx.renderState.published.ready ||
        this.ctx.renderState.continuousActive() ||
        this.activePreparation !== undefined ||
        this.ctx.renderState.published.paginationWork.busy,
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
    const target = this.ctx.renderState.published.physicalPagination.adjacentTarget(direction, this.adjacentEvidence());
    if (target === undefined) {
      if (direction === 'previous') {
        const previousChapter = this.unindexedPreviousChapter(context.chapter);
        if (previousChapter !== undefined) {
          this.effects.measurePreviousChapter(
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
    this.effects.prepareNeighbour(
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
        this.recoverPreparation(direction, error, lifecycleToken);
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
      lifecycle !== this.ctx.renderState.published.lifecycleGeneration ||
      !this.preparedIsFresh(prepared)) {
      return;
    }
    this.coordinator.setNeighbour(prepared.direction, prepared);
    this.coordinator.admitPrepared(prepared);
    this.advanceRenderRevision();
    this.drain();
    this.resumeDeferred();
    if (this.ctx.renderState.published.exiting) return;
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

  recoverPreparation(direction: ReaderPageTurnDirection, error: Error, lifecycle: number): void {
    if (!this.ctx.renderState.published.mounted ||
      lifecycle !== this.ctx.renderState.published.lifecycleGeneration) {
      return;
    }
    hilog.warn(0x5244, 'Reader', 'Adjacent page preparation failed: %{private}s', errorMessageOf(error));
    this.preparationQueue.remove(direction);
    this.advanceRenderRevision();
    this.coordinator.failPreparation(direction, this.rapidHost());
    this.resumeDeferred();
    if (this.ctx.renderState.published.exiting) return;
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
      this.resumeDeferred();
      if (this.ctx.renderState.published.exiting) return;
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
      visibleChapter: (): number => this.ctx.renderState.published.renderedChapterIndex,
      visiblePageStart: (): number => this.ctx.renderState.published.renderedPageStartScalar,
      sourceId: (): string => this.ctx.route.sourceId(),
      bookId: (): string => this.ctx.route.bookId(),
      layoutSignature: (): string => this.ctx.shared.pageGeometry.sessionPaginationLayoutSignature(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
      contentVersion: (chapterIndex: number): string | undefined =>
        this.ctx.renderState.published.chapterKeys.get(chapterIndex)?.contentVersion,
    };
  }

  preparedIsFresh(candidate: PreparedReaderPageTurn): boolean {
    return this.coordinator.freshPrepared(candidate, this.neighbourOwner());
  }

  prepared(direction: ReaderPageTurnDirection): PreparedReaderPageTurn | undefined {
    return this.coordinator.preparedPageTurn(direction, this.pointerDown, this.neighbourOwner());
  }

  canStart(direction: ReaderPageTurnDirection): boolean {
    if (!this.canTurnPage(direction)) return false;
    if (this.ctx.renderState.continuousActive()) return true;
    const candidate = this.prepared(direction);
    if (candidate === undefined) return false;
    if (this.usesBookTurnSimulation() && !this.bridge.session.canStart(direction)) {
      return false;
    }
    return true;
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
    let motion: BookTurnMotionState | undefined = undefined;
    if (this.usesBookTurnSimulation()) {
      motion = beginBookTurnMotion(
        this.coordinator.generation + 1,
        direction,
        false,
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
    } else if (!this.coordinator.hasSlide()) {
      return undefined;
    } else {
      const liveOffset = this.coordinator.slidePosition(time);
      if (liveOffset !== undefined) offset = liveOffset;
    }
    const preserveOpacity = motion !== undefined ? this.ctx.renderState.pageTurn.bookTurnSurfaceOpacity : 0;
    if (!this.settlement.commitSucceeded) {
      this.retryUncommittedAutomaticPage();
    }
    this.resetTurnSettlement('rollback', motion === undefined ? offset : 0);
    this.coordinator.completeRapid(direction);
    this.dragOriginOffsetX = 0;
    if (motion !== undefined) {
      this.bridge.motion = motion;
      this.bridge.surfaceGeneration = motion.generation;
      this.bridge.phase = 'tracking';
      this.ctx.renderState.pageTurn.pageTurnDirection = direction;
      this.ctx.renderState.pageTurn.pageTurnSettlementActive = true;
      this.ctx.renderState.pageTurn.bookTurnSurfaceOpacity = preserveOpacity;
    }
    return resumeReaderPagePan(direction, offset, width, height, x, y, time);
  }

  private completeGestureSettlement(): void {
    this.coordinator.completeGestureSettlement();
    this.dragOriginOffsetX = undefined;
    if (!this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.ctx.renderState.pageTurn.pageTurnInputOwned = false;
    }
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
    if (action === 'bookmark') {
      this.ctx.renderState.pageTurn.pageTurnInputOwned = state.active || state.phase === 'settling';
      return;
    }
    if (state.phase === 'dragging' && state.direction !== undefined) {
      this.bridge.preferredDirection = state.direction;
      this.ctx.renderState.pageTurn.pageTurnInputOwned = true;
    }
    if (action === 'simulation') {
      this.updateNativeGesture(state);
      return;
    }
    if (action === 'direct') {
      this.ctx.renderState.pageTurn.pageTurnDirection = undefined;
      this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
      if (state.phase === 'settling') {
        this.completeGestureSettlement();
      }
      if (state.phase === 'idle') this.drainIdlePreparation(state);
      return;
    }
    if (action === 'slideDrag' && state.direction !== undefined) {
      const prepared = this.prepared(state.direction);
      if (prepared === undefined) {
        this.enqueuePreparation(state.direction);
        return;
      }
      if (this.dragOriginOffsetX === undefined) {
        this.dragOriginOffsetX = readerPageDragStartOrigin(state.direction, state.currentOffsetX, this.ctx.renderState.pageTurn.pageTurnOffsetX);
      }
      this.ctx.renderState.pageTurn.pageTurnDirection = state.direction;
      this.ctx.renderState.pageTurn.pageTurnPresentationWidth = this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
      const visualOffset = readerPageDragVisualOffset(state.direction, state.currentOffsetX, this.dragOriginOffsetX);
      this.ctx.renderState.pageTurn.pageTurnOffsetX = this.clampOffset(state.direction, visualOffset);
      return;
    }
    if (action === 'rollback') { this.rollback(false); return; }
    if (action === 'reset') {
      if (!this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
        this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
        this.dragOriginOffsetX = undefined;
        this.ctx.renderState.pageTurn.pageTurnInputOwned = false;
      }
      if (state.phase === 'idle') this.drainIdlePreparation(state);
    }
  }

  private updateNativeGesture(state: ReaderPageGestureState): void {
    const width = this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const height = this.ctx.shared.pageGeometry.sessionViewportHeight(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    if (state.phase === 'dragging' && state.direction !== undefined) {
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
          false,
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
        this.interruptSpeculativeReverseForForward(candidate.direction);
        this.captureOriginReceipt();
        this.settlement.stage(candidate);
      }
      if (!this.bridge.session.endGesture(bookTurnInput(motion), commit)) {
        this.ctx.renderState.pageTurn.bookTurnRuntimeFailed = true;
        this.finishRollback(motion.generation);
        // Consume the paired onTurn emitted right after gestureChanged so a rolled-back
        // native drag does not immediately trigger a second page turn.
        if (state.settleTarget === 'commit' && state.direction !== undefined) {
          this.coordinator.acknowledgeNativePointerTurn(state.direction);
        }
        return;
      }
      if (state.settleTarget === 'commit' && state.direction !== undefined) {
        this.coordinator.acknowledgeNativePointerTurn(state.direction);
      }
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

  private drainIdlePreparation(_state: ReaderPageGestureState): void {
    this.drainPreparation();
    this.scheduleBookTurnTextures();
  }

  private rapidHost(origin: ReaderPageTurnOrigin = 'manual'): ReaderRapidPageTurnHost {
    return {
      invalidateSpeechFollow: (): void => {
        if (origin !== 'ttsFollow') this.effects.invalidateSpeechFollow(origin === 'manual');
      },
      lifecycleActive: (): boolean =>
        this.ctx.renderState.published.mounted && !this.ctx.renderState.published.exiting,
      interactionEnabled: (): boolean => this.pageInputEnabled(),
      controlVisible: (): boolean => readerControlHostVisible(this.ctx.renderState.chrome.controlSession),
      pointerHeld: (): boolean => this.pointerDown,
      workInFlight: (): boolean =>
        this.ctx.renderState.pageTurn.pageTurnSettlementActive ||
        (this.ctx.renderState.published.paginationWork.busy &&
          !this.canAllowReadyForwardOverReverseSpeculation(this.coordinator.direction())),
      canTurnPage: (): boolean => this.canTurnPage(this.coordinator.direction()),
      continuous: (): boolean => this.ctx.renderState.continuousActive(),
      requiresPreparedPage: (): boolean =>
        !this.usesNoAnimationPageTurnRuntime() &&
        readerPageTransitionUsesPreparedPages(this.ctx.renderState.chrome.readerSettingsSnapshot),
      prepared: (direction: ReaderPageTurnDirection): boolean => this.prepared(direction) !== undefined,
      prepare: (direction: ReaderPageTurnDirection): void => this.enqueuePreparation(direction),
      prioritize: (direction: ReaderPageTurnDirection): void => this.preparationQueue.prioritize(direction),
      directBoundary: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome | undefined =>
        this.knownBoundary(direction, origin === 'manual'),
      finishDirectGesture: (): void => this.finishDirect(),
      openControl: (): void => this.effects.openControl(),
      perform: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => this.perform(direction, origin),
      recordStarted: (): void => {},
    };
  }

  completeRapid(direction?: ReaderPageTurnDirection): void {
    this.coordinator.completeRapid(direction);
  }

  completeDirectTurn(direction?: ReaderPageTurnDirection): void {
    this.completeGestureSettlement();
    const activeDir = direction ?? this.coordinator.inFlightDirection;
    if (activeDir !== undefined) {
      this.coordinator.completeRapid(activeDir);
    }
    this.ctx.shared.autoPage.pageCommitted();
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
    return this.coordinator.reserveDeferredPointer();
  }

  promoteDeferred(): void {
    this.coordinator.releaseDeferredPointer();
  }

  resolveDeferred(intent: ReaderPageTapIntent | undefined): void {
    this.coordinator.releaseDeferredPointer();
    if (intent === undefined) return;
    if (intent === 'control') {
      if (this.ctx.renderState.pageTurn.pageTurnSettlementActive ||
        this.inputPhase() !== 'idle' ||
        this.coordinator.inFlightDirection !== undefined ||
        (this.ctx.renderState.published.paginationWork.busy && !this.hasOnlySpeculativeReversePreparation())) {
        if (this.pageInputEnabled()) {
          this.coordinator.requestControl();
          this.drain();
        }
        return;
      }
      this.effects.openControl();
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
      return { kind: 'blocked', reason: 'lifecycle' };
    }
    if (origin === 'ttsFollow' && (ttsOwner === undefined || !this.ctx.renderState.isTtsFollowCurrent(ttsOwner))) {
      return { kind: 'blocked', reason: 'lifecycle' };
    }
    if (origin === 'manual' && !host.interactionEnabled()) {
      return { kind: 'blocked', reason: host.controlVisible() ? 'control' : 'overlay' };
    }
    if (origin !== 'manual' && (!host.interactionEnabled() || this.automaticSurfaceBlocked() ||
      this.coordinator.deferredPointerReserved || this.progressInFlight() || this.coordinator.hasRapidWork())) {
      return { kind: 'busy' };
    }
    if (this.ctx.renderState.continuousActive()) {
      const automatic = origin === 'autoTimer' && direction === 'next';
      const outcome = this.effects.stepContinuous(direction, origin, automatic ? autoGeneration : undefined);
      return automatic && outcome.kind === 'boundary'
        ? this.turnNextChapter(this.ctx.renderState.published.requireCurrentChapter(), origin, autoGeneration)
        : outcome;
    }
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive ||
      (this.ctx.renderState.published.paginationWork.busy &&
        !this.canAllowReadyForwardOverReverseSpeculation(direction))) {
      return { kind: 'busy' };
    }
    const boundary = this.knownBoundary(direction, origin === 'manual');
    if (boundary !== undefined) {
      return boundary;
    }
    const prepared = this.prepared(direction);
    if (prepared !== undefined && !this.usesNoAnimationPageTurnRuntime()) {
      return this.start(direction, prepared, origin, autoGeneration, ttsOwner);
    }
    const playbackCurrent = origin === 'autoTimer' ? (): boolean => this.autoPageGenerationCurrent(autoGeneration) :
      ttsOwner === undefined ? undefined : (): boolean => this.ctx.renderState.isTtsFollowCurrent(ttsOwner);
    return direction === 'next' ? this.turnNext(origin, autoGeneration, playbackCurrent) : this.turnPrevious(origin, playbackCurrent);
  }

  finishDirect(): void {
    this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
    this.ctx.renderState.pageTurn.pageTurnPresentationWidth = 0;
    this.ctx.renderState.pageTurn.pageTurnDirection = undefined;
    this.ctx.renderState.pageTurn.pageTurnSettlementActive = false;
    this.completeGestureSettlement();
  }

  isUnknownCatalogEdge(chapterIndex: number, direction: ReaderPageTurnDirection): boolean {
    const delta = direction === 'next' ? 1 : -1;
    return this.ctx.shared.chapterWindow.adjacentChapterIndex(chapterIndex, delta) === undefined &&
      (this.ctx.renderState.published.catalogPending || this.ctx.renderState.session.entryCatalogLoadFailed);
  }

  requestCatalog(): void {
    this.effects.requestCatalog();
  }

  knownBoundary(direction: ReaderPageTurnDirection, retryFailedCatalog: boolean = false): ReaderPageTurnOutcome | undefined {
    const page = this.ctx.renderState.published.currentPage;
    if (page === undefined) return { kind: 'busy' };
    const chapter = this.ctx.renderState.published.requireCurrentChapter();
    const boundary = this.ctx.renderState.published.physicalPagination.knownBoundary(
      direction, this.adjacentEvidence(), (): number | undefined => this.firstChapterParagraphStart(chapter),
    );
    if (boundary !== undefined && this.isUnknownCatalogEdge(chapter.chapterIndex, direction)) {
      if (this.ctx.renderState.published.catalogPending || retryFailedCatalog) this.requestCatalog();
      return { kind: 'preparing' };
    }
    return boundary === undefined ? undefined : { kind: 'boundary', edge: boundary };
  }

  private firstChapterParagraphStart(chapter: ReadingSessionChapter): number | undefined {
    return (chapter.documentRange?.startScalar ?? 0) > 0 ? undefined :
      firstReaderParagraphStart(chapter, this.ctx.route.bookKind());
  }

  private unindexedPreviousChapter(chapter: ReadingSessionChapter): number | undefined {
    return this.ctx.renderState.published.physicalPagination.unindexedPreviousChapter(
      this.adjacentEvidence(), this.firstChapterParagraphStart(chapter));
  }

  private turnNext(origin: ReaderPageTurnOrigin, autoGeneration: number, playbackCurrent?: () => boolean): ReaderPageTurnOutcome {
    const page = this.ctx.renderState.published.requireCurrentPage();
    const chapter = this.ctx.renderState.published.requireCurrentChapter();
    const lastScalar = lastVisibleReadingScalar(chapter.content, readingChapterLayoutMap(chapter));
    if (page.endScalar <= lastScalar) {
      this.interruptSpeculativeReverseForForward('next');
      this.effects.measurePageAt(chapter, page.endScalar, playbackCurrent);
      return { kind: 'preparing' };
    }
    return this.turnNextChapter(chapter, origin, autoGeneration);
  }

  turnAutomaticContinuousBoundary(autoGeneration: number): ReaderPageTurnOutcome {
    if (!this.autoPageGenerationCurrent(autoGeneration) || !this.ctx.renderState.continuousActive() ||
      !this.ctx.renderState.published.mounted || !this.ctx.renderState.published.ready) {
      return { kind: 'blocked', reason: 'lifecycle' };
    }
    const chapter = this.ctx.renderState.published.currentChapter;
    if (chapter === undefined) return { kind: 'busy' };
    return this.turnNextChapter(chapter, 'autoTimer', autoGeneration);
  }

  private turnNextChapter(chapter: ReadingSessionChapter, origin: ReaderPageTurnOrigin,
    autoGeneration: number): ReaderPageTurnOutcome {
    const nextChapter = this.ctx.shared.chapterWindow.adjacentChapterIndex(chapter.chapterIndex, 1);
    if (nextChapter === undefined) {
      if (this.ctx.renderState.published.catalogPending) {
        this.requestCatalog();
        return { kind: 'preparing' };
      }
      if (this.ctx.renderState.session.entryCatalogLoadFailed) {
        if (origin === 'autoTimer') return { kind: 'blocked', reason: 'catalogUnavailable' };
        if (origin === 'manual') this.requestCatalog();
        return { kind: 'preparing' };
      }
      return { kind: 'boundary', edge: 'end' };
    }
    this.interruptSpeculativeReverseForForward('next');
    this.effects.openNextChapter(nextChapter, origin, autoGeneration);
    return { kind: 'started' };
  }

  private turnPrevious(origin: ReaderPageTurnOrigin, playbackCurrent?: () => boolean): ReaderPageTurnOutcome {
    const page = this.ctx.renderState.published.requireCurrentPage();
    const chapter = this.ctx.renderState.published.requireCurrentChapter();
    const target = this.ctx.renderState.published.physicalPagination.adjacentTarget('previous', this.adjacentEvidence());
    if (target !== undefined) {
      if (target.chapterIndex === chapter.chapterIndex) {
        this.effects.measurePageAt(chapter, target.chapterOffset, playbackCurrent);
        return { kind: 'preparing' };
      }
      const facts = this.ctx.renderState.published;
      const materializedOrigin = facts.currentLayoutMap === undefined ? undefined : facts.captureMaterializedChapterContext();
      this.effects.measurePreviousChapter(
        target.chapterIndex,
        chapter.chapterIndex,
        page.startScalar,
        false,
        materializedOrigin,
        target.chapterOffset,
      );
      return { kind: 'preparing' };
    }
    const previousChapter = this.unindexedPreviousChapter(chapter);
    if (previousChapter === undefined) {
      if (this.ctx.renderState.published.catalogPending || this.ctx.renderState.session.entryCatalogLoadFailed) {
        if (this.ctx.renderState.published.catalogPending || origin === 'manual') this.requestCatalog();
        return { kind: 'preparing' };
      }
      return { kind: 'boundary', edge: 'start' };
    }
    this.effects.measurePreviousChapter(
      previousChapter,
      chapter.chapterIndex,
      page.startScalar,
      false,
      this.ctx.renderState.published.materializedContext(),
    );
    return { kind: 'preparing' };
  }

  // ---- Settlement, slides & deferred work ----

  private clearNativeSlideTimer(): void {
    if (this.nativeSlideTimer >= 0) {
      clearTimeout(this.nativeSlideTimer);
      this.nativeSlideTimer = -1;
    }
  }

  cancelSlideAnimation(snapOffset?: number): void {
    this.nativeSlideToken += 1;
    this.coordinator.cancelSlide();
    this.clearNativeSlideTimer();
    if (snapOffset === undefined || this.ctx.renderState.pageTurn.pageTurnOffsetX === snapOffset) return;
    try {
      this.ctx.route.uiContext().animateTo({ duration: 0 }, (): void => { this.ctx.renderState.pageTurn.pageTurnOffsetX = snapOffset; });
    } catch (_error) {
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
      return { kind: 'busy' };
    }
    const currentChapter = this.ctx.renderState.published.requireCurrentChapter();
    if (prepared.context.chapter.chapterIndex !== currentChapter.chapterIndex) {
      this.effects.observeChapterTransition(
        this.ctx.route.sourceId() === this.ctx.localSourceId ? 'local' : 'cache',
        prepared.context.chapter.chapterIndex,
        currentChapter.chapterIndex,
      );
    }
    this.interruptSpeculativeReverseForForward(direction);
    this.activePreparedOrigin = origin;
    this.activePreparedAutoGeneration = autoGeneration;
    this.coordinator.generation += 1;
    const generation = this.coordinator.generation;
    this.captureOriginReceipt();
    this.settlement.stage(prepared);
    this.coordinator.animationFinished = false;
    this.ctx.renderState.pageTurn.pageTurnDirection = direction;
    this.ctx.renderState.pageTurn.pageTurnPresentationWidth = width;
    this.ctx.renderState.pageTurn.pageTurnSettlementActive = true;
    this.ctx.renderState.pageTurn.pageTurnInputOwned = true;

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
        this.ctx.renderState.pageTurn.bookTurnRuntimeFailed = true;
        this.rollback(true, true);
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

  join(generation: number, presentedPersistence: boolean = false): void {
    const result = this.coordinator.joinPersistence(
      generation,
      presentedPersistence,
      (candidate: PreparedReaderPageTurn): boolean => this.preparedIsFresh(candidate),
    );
    if (result.action === 'wait') return;
    if (result.action === 'rollback') {
      this.rollback(false, true);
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
    if (originChapter !== undefined && originChapter.chapterIndex !== prepared.key.chapterIndex) {
      this.effects.retireChapterPlayback(this.activePreparedOrigin);
    }
    // Pending neighbours belong to the outgoing page. Keep deferred navigation and viewport work.
    this.interruptAdjacentMeasurement();
    this.ctx.renderState.pageTurn.promotePageTurnSlot();
    this.publishDestination(prepared);
    this.completeGestureSettlement();
    if (originContext !== undefined && originPage !== undefined && originChapter !== undefined) {
      const reverseDirection: ReaderPageTurnDirection = direction === 'next' ? 'previous' : 'next';
      const originKey = this.ctx.shared.pageGeometry.chapterKey(this.ctx.renderState, this.ctx.route,
        ReaderWindowCoordinator.metrics(), originChapter.chapterIndex, originContext.contentVersion);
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
      this.effects.onProgressConfirmed(stored);
    }
    this.afterDestination(prepared, selection, lifecycle);
    if (!this.usesBookTurnSimulation()) {
      this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => this.finishPresentation(generation)));
    }
  }

  rollback(preserveGeneration: boolean = false, rearmAuto: boolean = true): void {
    const generation = this.coordinator.generation;
    this.pendingRollbackRearmAuto = rearmAuto;
    this.clearAutomaticStart();
    this.settlement.reset();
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
    this.completeRollback(generation, rearmAuto);
  }

  private completeRollback(generation: number, rearmAuto: boolean): void {
    if (generation !== this.coordinator.generation) return;
    if (!this.settlement.commitSucceeded) {
      this.retryUncommittedAutomaticPage();
    }
    this.resetTurnSettlement('rollback');
    this.completeGestureSettlement();
    this.bridge.recoverIfIdle();
    this.retryRapid();
    this.flushDeferredAfterSettlement();
    this.resumeDeferred();
    if (this.ctx.renderState.published.exiting) return;
    if (rearmAuto) this.rearmAutomaticAfterRollback();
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
        const token = ++this.nativeSlideToken;
        this.clearNativeSlideTimer();
        const complete = (): void => {
          if (token !== this.nativeSlideToken) return;
          this.clearNativeSlideTimer();
          onFinish();
        };
        const cancel = (): void => {
          if (token !== this.nativeSlideToken) return;
          this.nativeSlideToken += 1;
          this.clearNativeSlideTimer();
        };
        try {
          this.nativeSlideTimer = setTimeout(complete, durationMs + 80);
          this.ctx.route.uiContext().animateTo({
            duration: durationMs, curve: curves.cubicBezierCurve(0.22, 0.61, 0.36, 1), onFinish: complete,
          }, (): void => { this.ctx.renderState.pageTurn.pageTurnOffsetX = target; });
          return cancel;
        } catch (_error) {
          cancel();
          return undefined;
        }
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
        velocity: this.coordinator.gesture.velocityX,
        gestureUndecided: this.coordinator.gesture.owner === 'undecided',
      },
      this.slideHost(),
    );
  }

  finishRollback(generation: number): void {
    if (generation !== this.coordinator.generation) return;
    this.nativeSlideToken += 1;
    this.clearNativeSlideTimer();
    if (this.usesBookTurnSimulation() && this.bridge.phase !== 'released' && this.bridge.surfaceGeneration === generation) {
      if (this.bridge.session.retainedTerminalGeneration() === generation &&
        this.rollbackRevisionGeneration !== generation) {
        this.ctx.renderState.pageTurn.pageTurnOffsetX = 0;
        this.ctx.renderState.pageTurn.pageTurnDirection = undefined;
        this.rollbackRevisionGeneration = generation;
        this.ctx.renderState.pageTurn.pageTurnRenderRevision += 1;
        this.bridge.armDeadline(generation);
        this.bridge.scheduleSurfaceRelease(generation);
        return;
      }
      this.ctx.renderState.pageTurn.bookTurnRuntimeFailed = true;
      this.bridge.clearActiveSurface(generation);
    }
    this.completeRollback(generation, this.pendingRollbackRearmAuto);
  }

  finishPresentation(generation: number): void {
    if (generation !== this.coordinator.generation) return;
    const direction = this.ctx.renderState.pageTurn.pageTurnDirection;
    this.resetTurnSettlement('committed');
    this.completeGestureSettlement();
    if (direction !== undefined) {
      this.coordinator.completeRapid(direction);
    }
    this.flushDeferredAfterSettlement();
    this.resumeDeferred();
    if (this.ctx.renderState.published.exiting) return;
    this.schedulePreparation();
    this.drain();
    this.resumePendingPlayback();
    this.bridge.recoverIfIdle();
    this.scheduleBookTurnTextures();
  }

  private flushDeferredAfterSettlement(): void {
    this.effects.flushDeferredImages();
    this.flushCapsuleMeasurement();
  }

  private rearmAutomaticAfterRollback(): void {
    const autoPage = this.ctx.shared.autoPage;
    const state = autoPage.snapshot(this.ctx.renderState.session.autoPageRevision);
    if (state.status === 'running' && !state.awaitingPageCommit) autoPage.armPageTimer(true);
  }

  resumeDeferred(): void {
    const work = this.coordinator.takeDeferredWork(
      this.ctx.renderState.pageTurn.pageTurnSettlementActive,
      this.ctx.renderState.published.mounted,
    );
    if (work === undefined) return;
    if (work.exit || this.ctx.renderState.published.exiting) {
      this.interruptAdjacentMeasurement();
      if (work.exit) this.effects.requestExit();
      return;
    }
    const chapterAction = this.coordinator.deferredChapterAction(work);
    if (chapterAction === 'requested') {
      this.effects.applyRequestedChapter();
    } else if (chapterAction === 'selected' && work.selection !== undefined) {
      this.effects.applyDeferredChapterSelection(work.selection);
    } else if (chapterAction === 'replace') {
      this.applyDeferredReplace();
    } else if (chapterAction === 'projection') {
      this.effects.reprojectChapter(work.projectionChapter);
    }
    this.applyDeferredViewport(work);
    if (this.ctx.route.appForeground()) this.effects.resumeDeferredMeasurement();
  }

  deferExit(pending: boolean): void { this.coordinator.deferExit(pending); }
  deferRequestedChapter(): void { this.coordinator.deferRequestedChapter(); }
  deferChapterSelection(selection: ReaderDeferredChapterSelection): void { this.coordinator.deferChapterSelection(selection); }
  deferReplaceReload(): void { this.coordinator.deferReplaceReload(); }
  deferAppearance(appearance: ReaderAppearanceSnapshot): void { this.coordinator.deferAppearance(appearance); }
  deferViewport(width: number, height: number): void { this.coordinator.deferViewport(width, height); }
  deferWindowReflow(): void { this.coordinator.deferWindowReflow(); }
  deferWindowSettings(settings: boolean): void { this.coordinator.deferWindowSettings(settings); }

  // ---- Bookmark pull interaction & chrome snapshot ----

  private clearBookmarkTimers(): void {
    if (this.bookmarkLatchTimer >= 0) {
      clearTimeout(this.bookmarkLatchTimer);
      this.bookmarkLatchTimer = -1;
    }
  }

  private stopBookmarkRollbackAnimator(): void {
    if (this.bookmarkRollbackAnimator !== undefined) {
      try { this.bookmarkRollbackAnimator.cancel(); } catch (_error) { /* Animator already finished. */ }
      this.bookmarkRollbackAnimator = undefined;
    }
  }

  canStartBookmarkGesture(): boolean {
    const published = this.ctx.renderState.published;
    if (!published.mounted || !this.pageInputEnabled()) return false;
    const anchor = this.ctx.renderState.bookmarkFeedbackAnchor(this.ctx.route);
    if (anchor.length === 0) return false;
    if (!this.bookmarkWriteEnabled()) {
      this.showBookmarkUnavailable('unavailable');
      return false;
    }
    const decision = this.ctx.renderState.pageBookmarkDecision(this.ctx.route);
    if (!decision.canToggleSingle) {
      this.showDecisionUnavailable(decision);
      return false;
    }
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive || this.tapOnlyInput()) {
      this.showBookmarkUnavailable('busy');
      return false;
    }
    if (!this.coordinator.canAdmitPageTurn({
      ready: published.ready, loadingChapter: this.ctx.renderState.session.loadingChapterIndex !== undefined,
      hasCurrentPage: published.currentPage !== undefined, selectionPublished: published.selectionPublished(this.ctx.route.chapterSelectionToken()),
      writeActive: this.ctx.shared.exitProgress.writeActive, preparing: false, inputEnabled: true,
      windowPolicyPending: this.ctx.renderState.chrome.readerWindowPolicyPending, settlementActive: false,
    })) {
      this.showBookmarkUnavailable('unavailable');
      return false;
    }
    return true;
  }

  updateBookmarkGesture(state: ReaderPageGestureState): void {
    if (!this.ctx.renderState.published.mounted) return;
    const currentStatus = this.ctx.renderState.pageBookmarkStatus(this.ctx.route);
    if (currentStatus === 'unknown') return;
    if (this.activeBookmarkGesture === undefined) {
      this.bookmarkGeneration += 1;
      const chapter = this.ctx.renderState.published.requireCurrentChapter();
      this.activeBookmarkGesture = {
        id: this.bookmarkGeneration,
        anchor: this.ctx.renderState.bookmarkFeedbackAnchor(this.ctx.route),
        chapterIndex: chapter.chapterIndex,
        contentVersion: chapter.contentVersion,
        initialStatus: currentStatus,
      };
      this.bookmarkLastLatchedTarget = undefined;
    }
    const pull = Math.max(0, state.bookmarkOffsetY);
    const armed = state.bookmarkPreviewChanged;
    const initialBookmarked = this.activeBookmarkGesture.initialStatus === 'bookmarked';
    const targetBookmarked = armed ? !initialBookmarked : initialBookmarked;
    if (armed && this.bookmarkLastLatchedTarget !== targetBookmarked) {
      this.bookmarkLastLatchedTarget = targetBookmarked;
      this.triggerBookmarkLatchPulse(targetBookmarked);
    } else if (!armed) {
      this.bookmarkLastLatchedTarget = undefined;
    }
    const reduceMotion = this.ctx.route.reduceMotion();
    const frame = readerBookmarkRibbonPull(pull, initialBookmarked, reduceMotion);
    this.ctx.renderState.pageTurn.bookmarkPageOffsetY = pull;
    this.ctx.renderState.pageTurn.bookmarkPullMounted = true;
    this.ctx.renderState.pageTurn.bookmarkRibbonFrame = frame;
    this.ctx.renderState.pageTurn.bookmarkPreviewChanged = armed;
    this.ctx.renderState.pageTurn.bookmarkPullHintOpacity = readerBookmarkHintAlpha(pull);
    this.ctx.renderState.pageTurn.bookmarkPullHintText = this.bookmarkGestureHint(armed);
    this.ctx.renderState.pageTurn.bookmarkPullHintTone = armed ? (initialBookmarked ? 'accent' : 'primary') : 'meta';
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
      this.completeGestureSettlement();
      return;
    }
    if (changed) {
      const committed = readerBookmarkCommittedHint(ticket.initialStatus);
      this.ctx.renderState.pageTurn.bookmarkPullHintText = committed.text;
      this.ctx.renderState.pageTurn.bookmarkPullHintTone = committed.tone;
      this.toggleBookmark();
    }
    const initialBookmarked = ticket.initialStatus === 'bookmarked';
    const finalBookmarked = changed ? !initialBookmarked : initialBookmarked;
    const target = readerBookmarkRibbonRest(finalBookmarked, this.ctx.route.reduceMotion());
    const finish = (): void => {
      this.clearBookmarkMotion();
      this.completeGestureSettlement();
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
    const chapter = this.ctx.renderState.published.currentChapter;
    return readerBookmarkGestureMatchesRelease(ticket, {
      mounted: this.ctx.renderState.published.mounted && !this.ctx.renderState.published.exiting,
      anchor: this.ctx.renderState.bookmarkFeedbackAnchor(this.ctx.route),
      chapterIndex: chapter?.chapterIndex,
      contentVersion: chapter?.contentVersion,
      currentStatus: this.ctx.renderState.pageBookmarkStatus(this.ctx.route),
    });
  }

  private animateBookmarkRollback(generation: number, finish: () => void, target: ReaderBookmarkRibbonFrame): void {
    this.stopBookmarkRollbackAnimator();
    const startOffset = this.ctx.renderState.pageTurn.bookmarkPageOffsetY;
    const startOpacity = this.ctx.renderState.pageTurn.bookmarkPullHintOpacity;
    const startRibbon = this.ctx.renderState.pageTurn.bookmarkRibbonFrame ?? target;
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
      const remaining = 1 - curve.interpolate(Math.max(0, Math.min(1, fraction)));
      this.ctx.renderState.pageTurn.bookmarkPageOffsetY = startOffset * remaining;
      this.ctx.renderState.pageTurn.bookmarkPullHintOpacity = startOpacity * remaining;
      this.ctx.renderState.pageTurn.bookmarkRibbonFrame = readerBookmarkInterpolateFrame(startRibbon, target, remaining);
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
    this.bookmarkLastLatchedTarget = undefined;
  }

  backgroundBookmark(): void {
    this.interruptBookmarkGesture();
  }

  invalidateBookmarkPageTurn(): void {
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
    this.completeGestureSettlement();
  }

  retireBookmark(): void {
    this.interruptBookmarkGesture();
    this.ctx.renderState.published.bookmarkPendingAnchor = '';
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

  bookmarkFeedbackFilled(): boolean {
    const anchor = this.ctx.renderState.bookmarkFeedbackAnchor(this.ctx.route);
    const target = this.ctx.renderState.pageTurn.bookmarkPendingTarget;
    if (anchor.length > 0 && anchor === this.ctx.renderState.published.bookmarkPendingAnchor && target.length > 0) {
      return target === 'bookmarked';
    }
    if (this.activeBookmarkGesture !== undefined && this.activeBookmarkGesture.anchor === anchor) {
      const initialBookmarked = this.activeBookmarkGesture.initialStatus === 'bookmarked';
      return this.ctx.renderState.pageTurn.bookmarkPreviewChanged ? !initialBookmarked : initialBookmarked;
    }
    return this.ctx.renderState.pageBookmarkStatus(this.ctx.route) === 'bookmarked';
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
      return readerBookmarkRibbonPull(projection.bookmarkPageOffsetY, this.activeBookmarkGesture?.initialStatus === 'bookmarked', true);
    }
    return frame;
  }

  bookmarkSnapshotCurrent(_renderRevision: number): ReaderPageBookmarkSnapshot {
    const status = this.ctx.renderState.pageBookmarkStatus(this.ctx.route);
    return this.buildBookmarkSnapshot(status === 'bookmarked');
  }

  bookmarkSnapshotPrepared(
    chapterIndex: number,
    sourceId: string,
    bookId: string,
    bodyVersion: string | undefined,
    startScalar: number,
    endScalar: number,
    preparedProcessingVersion?: string,
  ): ReaderPageBookmarkSnapshot {
    const currentChapter = this.ctx.renderState.published.currentChapter;
    const processingVersion = preparedProcessingVersion ??
      (currentChapter !== undefined && currentChapter.chapterIndex === chapterIndex ? currentChapter.processingVersion : undefined);
    const status = readerBookmarkPageStatus(
      this.ctx.renderState.published.chapterBookmarks,
      startScalar,
      endScalar,
      (mark: LocalReadingBookmark): boolean => readerBookmarkMatchesChapterVersion(mark, {
        sourceId,
        bookId,
        chapterIndex,
        bodyVersion,
        processingVersion,
      }),
    );
    return this.buildBookmarkSnapshot(status === 'bookmarked');
  }

  private buildBookmarkSnapshot(bookmarked: boolean): ReaderPageBookmarkSnapshot {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const hideStatusBar = this.restingHideStatusBar();
    const cornerLayout = this.bookmarkCornerLayout();
    const x = this.ctx.shared.pageGeometry.bookmarkRibbonX(cornerLayout, layout, hideStatusBar);
    const y = this.ctx.shared.pageGeometry.bookmarkRibbonPaperTop(layout, hideStatusBar, cornerLayout);
    return new ReaderPageBookmarkSnapshot(
      bookmarked ? 'filled' : 'hidden',
      bookmarked ? 1 : 0,
      x,
      y,
    );
  }

  private reconcileBookmarkPending(): void {
    const anchor = this.ctx.renderState.bookmarkFeedbackAnchor(this.ctx.route);
    const target = this.ctx.renderState.pageTurn.bookmarkPendingTarget;
    if (target.length === 0 || anchor !== this.ctx.renderState.published.bookmarkPendingAnchor) return;
    const actual = this.ctx.renderState.pageBookmarkStatus(this.ctx.route);
    if (actual === target) {
      this.clearBookmarkPending();
    }
  }

  private clearBookmarkPending(): void {
    this.ctx.renderState.published.bookmarkPendingAnchor = '';
    this.ctx.renderState.pageTurn.bookmarkPendingTarget = '';
  }

  private captureCurrentPageBookmarkAnchor(): ReaderCapturedPageBookmarkAnchor | undefined {
    if (!this.bookmarkWriteEnabled()) {
      this.showBookmarkUnavailable('unavailable');
      return undefined;
    }
    const chapter = this.ctx.renderState.published.currentChapter;
    const range = this.ctx.renderState.bookmarkViewportRange();
    if (chapter === undefined || range === undefined) {
      this.showBookmarkUnavailable('unavailable');
      return undefined;
    }
    const projection = this.ctx.renderState.published.continuousProjection;
    const visibleFragments = range.continuous
      ? projection.fragments.slice(
        Math.max(0, projection.visibleStart),
        Math.min(projection.fragments.length, projection.visibleEnd + 1),
      )
      : (this.ctx.renderState.published.currentPage?.fragments ?? []);
    return {
      anchor: this.ctx.renderState.bookmarkFeedbackAnchor(this.ctx.route),
      chapterIndex: range.chapterIndex,
      chapterOffset: range.startScalar,
      chapterTitle: chapter.chapterTitle,
      positionScope: chapter.bodyVersion !== undefined && chapter.processingVersion !== undefined ? {
        sourceId: this.ctx.route.sourceId(),
        bookId: this.ctx.route.bookId(),
        chapterIndex: range.chapterIndex,
        bodyVersion: chapter.bodyVersion,
        processingVersion: chapter.processingVersion,
      } : undefined,
      bookText: this.bookmarkExcerptText(visibleFragments),
      startScalar: range.startScalar,
      endScalar: range.endScalar,
    };
  }

  private showDecisionUnavailable(decision: ReaderPageBookmarkDecision): void {
    this.showBookmarkUnavailable(decision.kind === 'multipleHistory' ? 'multipleHistory' : 'unavailable');
  }

  createCurrentPageBookmark(): void {
    const decision = this.ctx.renderState.pageBookmarkDecision(this.ctx.route);
    if (!decision.canCreateCurrentPage) {
      this.showDecisionUnavailable(decision);
      return;
    }
    const captured = this.captureCurrentPageBookmarkAnchor();
    if (captured === undefined) return;
    this.ctx.renderState.published.bookmarkPendingAnchor = captured.anchor;
    this.ctx.renderState.pageTurn.bookmarkPendingTarget = 'bookmarked';
    const request: ReaderCurrentPageBookmarkRequest = {
      positionScope: captured.positionScope,
      chapterIndex: captured.chapterIndex,
      chapterOffset: captured.chapterOffset,
      chapterTitle: captured.chapterTitle,
      bookText: captured.bookText,
      onSettled: (_success: boolean): void => {
        if (this.ctx.renderState.published.bookmarkPendingAnchor === captured.anchor) {
          this.clearBookmarkPending();
        }
        this.bumpBookmarkPresentationRevision();
      },
    };
    this.ctx.route.onCreateCurrentPageBookmark(request);
    this.bumpBookmarkPresentationRevision();
  }

  toggleBookmark(): void {
    const decision = this.ctx.renderState.pageBookmarkDecision(this.ctx.route);
    if (!decision.canToggleSingle) {
      this.showDecisionUnavailable(decision);
      return;
    }
    const captured = this.captureCurrentPageBookmarkAnchor();
    if (captured === undefined) return;
    const bookmarkTimes: number[] = [...decision.matchingTimes];
    this.ctx.renderState.published.bookmarkPendingAnchor = captured.anchor;
    this.ctx.renderState.pageTurn.bookmarkPendingTarget = bookmarkTimes.length > 0 ? 'empty' : 'bookmarked';
    const request: ReaderPageBookmarkToggleRequest = {
      positionScope: captured.positionScope,
      chapterIndex: captured.chapterIndex,
      chapterOffset: captured.chapterOffset,
      chapterTitle: captured.chapterTitle,
      bookmarkTimes,
      bookText: captured.bookText,
      onSettled: (_success: boolean): void => {
        if (this.ctx.renderState.published.bookmarkPendingAnchor === captured.anchor) {
          this.clearBookmarkPending();
        }
        this.bumpBookmarkPresentationRevision();
      },
    };
    this.ctx.route.onTogglePageBookmark(request);
    this.bumpBookmarkPresentationRevision();
  }

  private bookmarkExcerptText(fragments: ReadingSurfacePageFragment[]): string {
    const parts: string[] = [];
    for (const fragment of fragments) {
      const trimmed = fragment.text.trim();
      if (trimmed.length > 0) parts.push(trimmed);
      if (parts.join(' ').length >= 60) break;
    }
    return parts.join(' ').slice(0, 60);
  }

  gestureUnavailable(reason: ReaderBookmarkUnavailableReason): void {
    if (!this.ctx.renderState.pageInteractionEnabled(this.ctx.route)) return;
    this.showBookmarkUnavailable(reason);
  }

  private showBookmarkUnavailable(reason: ReaderBookmarkUnavailableReason): void {
    const anchor = this.ctx.renderState.bookmarkFeedbackAnchor(this.ctx.route);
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
        hilog.warn(0x5244, 'Reader', 'Bookmark unavailable toast warning: %{private}s', errorMessageOf(error as Error));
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
    if (reason === 'multipleHistory') return '当前页有多条历史书签，请在目录书签页逐条管理';
    if (this.ctx.renderState.bookmarkPendingAt(anchor)) return '书签正在保存，请稍后再试';
    const recovery = this.ctx.route.bookmarkRecovery();
    if (recovery.bookmarks.visible) {
      return '原书签操作待核对，请在“更多 → 待处理事项”中核对原记录';
    }
    const decision = this.ctx.renderState.pageBookmarkDecision(this.ctx.route);
    if (decision.kind === 'pendingVerification') return '书签尚未加载，请稍后下拉';
    if (this.ctx.renderState.bookmarkViewportRange() !== undefined &&
      this.ctx.route.bookmarkIdentity() !== undefined) {
      return '当前位置暂不可操作书签';
    }
    return '页面尚未就绪，请稍后下拉';
  }

  bookmarkHintLabel(): string {
    return this.bookmarkGestureHint(this.ctx.renderState.pageTurn.bookmarkPreviewChanged);
  }

  private bookmarkGestureHint(armed: boolean): string {
    const initial = this.activeBookmarkGesture?.initialStatus ?? this.ctx.renderState.pageBookmarkStatus(this.ctx.route);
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

  private restingHideStatusBar(): boolean {
    return this.ctx.renderState.chrome.readerSettingsSnapshot.hideStatusBar === true;
  }

  private effectiveHideStatusBar(): boolean {
    return readerEffectiveHideStatusBar(
      this.ctx.renderState.chrome.readerSettingsSnapshot.hideStatusBar,
      readerStatusBarTemporarilyVisible({
        controlSession: this.ctx.renderState.chrome.controlSession,
        sessionControlClosing: this.ctx.renderState.chrome.sessionControlClosing,
        launchRenderWorkBlocked: this.ctx.renderState.overlay.launchRenderWorkBlocked(),
        windowControlsPresented: this.ctx.renderState.chrome.windowControlsPresented,
      }),
    );
  }

  bookmarkPullPaperTop(): number {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const hideStatusBar = this.effectiveHideStatusBar();
    return this.ctx.shared.pageGeometry.bookmarkPullPaperTop(layout, hideStatusBar);
  }

  bookmarkPullHintTopInset(): number {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const hideStatusBar = this.effectiveHideStatusBar();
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
      this.ctx.renderState.chrome.pageChromeBatteryPercent,
    );
  }

  bookmarkSpineRibbonX(): number {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const hideStatusBar = this.effectiveHideStatusBar();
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
