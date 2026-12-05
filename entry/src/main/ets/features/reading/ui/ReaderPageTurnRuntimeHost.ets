import curves from '@ohos.curves';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import type { UIContext } from '@ohos.arkui.UIContext';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import type { ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import type { ReaderProgressProducerHost } from '../application/ReaderProgressProducerHost';
import {
  readerPageTransitionUsesPreparedPages, readerPageTurnStyle, type ReaderPageTurnStyle,
  type ReaderSettingsSnapshot,
} from '../../../common/reading/ReaderSettingsState';
import { lastVisibleReadingScalar } from '../application/ReadingChapterOpening';
import type { ReadingChapterWindow, ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type {
  ReadingExitProgressCoordinator, ReadingProgressIdentity,
} from '../application/ReadingExitProgressCoordinator';
import { type CoreReadingLayout, CoreReadingAnchor } from '../application/ReadingMeasurementFacts';
import {
  type ReaderPreparedNeighbourOwner, ReadingPageTurnCoordinator, type ReaderFrozenPageTurnProjection,
  type ReaderPageTurnGestureRenderer, type ReaderRapidPageTurnHost, type ReaderPageTurnSlideHost,
} from '../application/ReadingPageTurnCoordinator';
import type { ReadingPaginationKey } from '../application/ReadingPaginationIndex';
import {
  ReaderPreparedPageSettlement, type ReaderPageTurnOriginReceipt, type ReaderPageTurnProgressGateway,
  type ReaderPageTurnProgressTarget,
} from '../application/ReaderPreparedPageSettlement';
import type { ReadingSessionFlowGateway } from '../application/ReadingSessionFlowGateway';
import { readingChapterLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import type { LocalReadingProgress } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDeferredChapterSelection } from '../presentation/ReaderChapterSelectionOwner';
import {
  type ReaderAutomaticPageStart, ReaderMaterializedChapterContext, PreparedReaderPageTurn,
  ReaderPageTurnPreparation,
} from '../presentation/ReaderPagePresentationModels';
import {
  stopBookTurnMotion, beginBookTurnMotion, bookTurnInput, updateBookTurnMotionInPlace,
} from './BookTurnMotionState';
import {
  type BookTurnNativeEvent, type BookTurnPresentationSession, BOOK_TURN_TEXTURE_CURRENT,
  BOOK_TURN_TEXTURE_NEXT, BOOK_TURN_TEXTURE_PREVIOUS, BOOK_TURN_PROFILE_AUTOMATIC, BOOK_TURN_PROFILE_MANUAL,
  BOOK_TURN_PROFILE_RAPID,
} from './BookTurnPresentationSession';
import type { ReaderBookmarkInteractionHost } from './ReaderBookmarkInteractionHost';
import type { ReaderAutoPageCoordinator } from './ReaderAutoPageCoordinator';
import type { ReaderAutoPageState } from './ReaderAutoPageState';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderMeasuredPagePublication } from './ReaderMeasuredPagePublication';
import {
  cancelReaderPagePan, createReaderPageGestureState, readerBookTurnRuntimeSpec,
  type ReaderBookTurnRuntimeSpec, type ReaderPageGesturePhase, type ReaderPageTurnDirection,
  abandonReaderPageGestureTracking, completeReaderPageGestureSettlement, resumeReaderPagePan,
  type ReaderPageGestureState, type ReaderPageTapIntent, type ReaderPageTurnOutcome,
} from './ReaderPageGestureState';
import {
  ReaderPageTurnNativeHost, ReaderPageTurnTextureGate, ReaderPageTurnTextureGeometry,
  ReaderPageTurnPresentation,
} from './ReaderPageTurnNativeHost';
import type { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import {
  type ReaderAdjacentPageEvidence, type ReaderPageTurnTarget, ReaderPagePreparationQueue,
  type ReaderPagePreparationAttempt,
} from './ReaderPhysicalPaginationOwner';
import type {
  ReaderReadingSurfaceHostPort as ReaderReadingSurfaceHost, ReaderPageTurnInputHostPort,
} from './ReaderReadingHostContracts';
import type { ReadingPageTurnRenderSnapshot, ReadingPageTurnRenderUpdate } from './ReadingRenderSnapshots';
import type { ReaderSessionCapsuleSnapshot } from './ReaderSessionCapsuleModel';
import type { ReaderPageTurnOrigin, ReaderTtsFollowLease } from './ReaderTtsPageFollow';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { persistReaderMeasuredProgress } from '../application/ReaderFirstPageAdmission';
import type { ReaderDeferredControlMinimum } from './ReaderControlMinimumState';

export interface ReaderPageTurnRuntimeScene {
  readonly lifecycle: () => number;
  readonly selection: () => number;
  readonly mounted: () => boolean;
  readonly isMountedToken: (lifecycle: number) => boolean;
  readonly active: (lifecycle: number) => boolean;
  readonly exiting: () => boolean;
  readonly foreground: () => boolean;
  readonly identity: () => ReadingProgressIdentity;
  readonly phase: () => 'loading' | 'measuring' | 'ready' | 'failed';
  readonly interactionEnabled: () => boolean;
  readonly controlVisible: () => boolean;
  readonly controlObscured: () => boolean;
  readonly interactionBlocked: () => boolean;
  readonly windowPolicyPending: () => boolean;
  readonly speechFollowCurrent: (lease: ReaderTtsFollowLease) => boolean;
}

export interface ReaderPageTurnRuntimeDocument {
  readonly measured: () => ReaderMeasuredPagePublication;
  readonly currentChapter: () => number;
  readonly currentPaginationKey: () => ReadingPaginationKey;
  readonly paginationKey: (chapter: number) => ReadingPaginationKey | undefined;
  readonly paginationLayoutSignature: () => string;
  readonly knownContentVersion: (chapter: number) => string | undefined;
  readonly adjacentChapter: (chapter: number, step: number) => number | undefined;
  readonly catalogPending: () => boolean;
  readonly catalogInFlight: () => boolean;
  readonly chapterPosition: (chapter: number) => number | undefined;
  readonly catalogCount: () => number | undefined;
  readonly hydrateCatalog: () => Promise<void>;
  readonly measureCommittedPage: (offset: number) => void;
  readonly openChapter: (chapter: number, offset: number) => boolean;
  readonly requestChapter: (direction: ReaderPageTurnDirection, chapter: number) => void;
  readonly admitContentVersion: (chapter: number, version: string) => void;
}

export interface ReaderPageTurnRuntimeRender {
  readonly projection: () => ReadingPageTurnRenderSnapshot;
  readonly publish: (update: ReadingPageTurnRenderUpdate) => void;
  readonly settings: () => ReaderSettingsSnapshot;
  readonly appearance: () => ReaderAppearanceSnapshot;
  readonly layout: () => ReaderReadingLayoutSnapshot;
  readonly viewportWidth: () => number;
  readonly viewportHeight: () => number;
  readonly reduceMotion: () => boolean;
  readonly context: () => UIContext;
  readonly currentPage: () => ReaderPageTurnRenderPage;
  readonly preparedPage: (direction: ReaderPageTurnDirection) => ReaderPageTurnRenderPage | undefined;
  readonly captureCapsule: () => ReaderSessionCapsuleSnapshot | undefined;
  readonly continuousSurface: () => ReaderReadingSurfaceHost;
  readonly launchRenderWorkBlocked: () => boolean;
  readonly publishChapter: (showTitle: boolean, title: string) => void;
  readonly publishPhase: (phase: 'loading' | 'ready') => void;
}

export interface ReaderPageTurnRuntimeProgress {
  readonly gateway: () => ReadingSessionFlowGateway;
  readonly exitProgress: () => ReadingExitProgressCoordinator;
  readonly producers: () => ReaderProgressProducerHost;
  readonly layout: () => CoreReadingLayout;
  readonly canPresentOrdinaryPage: (chapter: ReadingSessionChapter) => boolean;
  readonly visiblePageCurrent: (page: PhysicalReadingPage, chapter: ReadingSessionChapter, selection: number, lifecycle: number) => boolean;
  readonly admit: (stored: LocalReadingProgress) => void;
  readonly retireOrdinaryMeasurement: () => void;
}

export interface ReaderPageTurnRuntimeEffects {
  readonly automatic: () => Readonly<ReaderAutoPageState>;
  readonly autoPage: () => ReaderAutoPageCoordinator;
  readonly bookmark: () => ReaderBookmarkInteractionHost;
  readonly observeChapterTransition: (chapterIndex: number) => void;
  readonly resumeAutomaticTurn: () => void;
  readonly resumeSpeechFollow: () => void;
  readonly invalidateSpeechFollow: () => void;
  readonly speechFollowFailed: (lease: ReaderTtsFollowLease) => void;
  readonly openControl: () => void;
  readonly flushDeferredChrome: () => void;
  readonly prefetchInteraction: (manual: boolean) => void;
  readonly releaseImages: () => void;
  readonly resolveImages: (chapter: ReadingSessionChapter, page: PhysicalReadingPage) => void;
  readonly settlePresentationRecovery: () => void;
  readonly notifyReadingReady: (chapter: ReadingSessionChapter, page: PhysicalReadingPage,
    selection: number, lifecycle: number) => boolean;
  readonly prefetchNextChapter: (chapter: ReadingSessionChapter, lifecycle: number, selection: number) => void;
  readonly automaticPageCommitted: () => void;
  readonly armAutomaticTimer: () => void;
}

/** One mounted reader's input, destination, native frame and preparation lanes.
 * These owners survive view re-evaluation and keep independent ACK and progress identities. */
export class ReaderPageTurnRuntimeHost {
  readonly settlement: ReaderPageTurnSettlementHost;
  readonly input: ReaderPageTurnInputHost;
  readonly presentation: ReaderPageTurnPresentation<PreparedReaderPageTurn>;
  readonly preparation: ReaderPageTurnPreparationHost;
  private readonly chapters: ReadingChapterWindow;
  private readonly scene: ReaderPageTurnRuntimeScene;
  private readonly document: ReaderPageTurnRuntimeDocument;
  private readonly render: ReaderPageTurnRuntimeRender;
  private readonly progress: ReaderPageTurnRuntimeProgress;
  private readonly effects: ReaderPageTurnRuntimeEffects;
  readonly neighbourOwner: ReaderPreparedNeighbourOwner;
  private pendingAutomaticStart: ReaderAutomaticPageStart | undefined = undefined;
  private perfStartedAtMs: number = 0;
  private perfStyle: string = '';
  private perfPath: string = '';
  private perfDirection: string = '';

  constructor(componentId: string, chapters: ReadingChapterWindow, scene: ReaderPageTurnRuntimeScene,
    document: ReaderPageTurnRuntimeDocument, render: ReaderPageTurnRuntimeRender, progress: ReaderPageTurnRuntimeProgress,
    effects: ReaderPageTurnRuntimeEffects, deferred: ReaderPageTurnDeferredEffects) {
    this.chapters = chapters;
    this.scene = scene;
    this.document = document;
    this.render = render;
    this.progress = progress;
    this.effects = effects;
    this.neighbourOwner = {
      mounted: scene.mounted,
      generation: (): number => this.preparation.generation,
      visibleChapter: (): number | undefined => document.measured().chapter?.chapterIndex,
      visiblePageStart: (): number | undefined => document.measured().page?.startScalar,
      sourceId: (): string => scene.identity().sourceId,
      bookId: (): string => scene.identity().bookId,
      layoutSignature: document.paginationLayoutSignature,
      contentVersion: document.knownContentVersion,
    };
    this.settlement = new ReaderPageTurnSettlementHost(this, scene, document, render, progress, effects, deferred);
    this.input = new ReaderPageTurnInputHost(this, scene, render, document, effects);
    this.presentation = this.createPresentation(componentId);
    this.preparation = new ReaderPageTurnPreparationHost(this, scene, document, render, effects, chapters);
  }

  get pageTurn(): ReadingPageTurnCoordinator<ReaderReadingLayoutSnapshot, ReaderPageTurnRenderPage, PreparedReaderPageTurn,
    ReaderDeferredChapterSelection, ReaderAppearanceSnapshot, ReaderSettingsSnapshot> {
    return this.settlement.pageTurn;
  }

  get prepared(): ReaderPreparedPageSettlement<PreparedReaderPageTurn> { return this.settlement.prepared; }
  get automaticStart(): ReaderAutomaticPageStart | undefined { return this.pendingAutomaticStart; }

  clearAutomaticStart(): void { this.setAutomaticStart(undefined); }

  setAutomaticStart(start: ReaderAutomaticPageStart | undefined): void { this.pendingAutomaticStart = start; }

  usesBookTurnSimulation(): boolean { return this.nativeMode().simulationActive; }
  shouldMountBookTurnSurface(): boolean { return this.nativeMode().mountSurface; }

  effectivePageTurnStyle(): ReaderPageTurnStyle {
    const selected = readerPageTurnStyle(this.render.settings());
    return this.render.reduceMotion() || (selected === 'simulation' && this.render.projection().bookTurnRuntimeFailed) ?
      'none' : selected;
  }

  usesNoAnimationPageTurnRuntime(): boolean { return this.effectivePageTurnStyle() === 'none'; }

  inputPhase(): ReaderPageGesturePhase {
    return this.pageTurn.phase(this.render.projection().pageTurnSettlementActive, this.pageTurn.gesture.phase);
  }

  tapOnlyInput(): boolean {
    return this.scene.windowPolicyPending() || this.render.projection().pageTurnSettlementActive || this.prepared.prepared !== undefined;
  }

  canTurnPage(): boolean {
    const measured = this.document.measured();
    return this.scene.mounted() && !this.scene.exiting() && !this.scene.windowPolicyPending() &&
      !this.scene.controlVisible() && this.scene.phase() === 'ready' &&
      !measured.measurementCompleting && this.preparation.pending === undefined &&
      this.prepared.prepared === undefined && !this.progress.exitProgress().writeActive && measured.page !== undefined &&
      measured.chapter !== undefined && measured.selection === this.scene.selection() &&
      measured.materializedChapterSelectionToken === this.scene.selection();
  }

  invalidate(restorePreparation: boolean, preserveRapidPageTarget: boolean = false, preserveTtsFollow: boolean = false): void {
    const measured = this.document.measured();
    this.progress.retireOrdinaryMeasurement();
    measured.retirePreviousLayoutPreparation();
    if (!preserveTtsFollow) this.effects.invalidateSpeechFollow();
    this.pendingAutomaticStart = undefined;
    this.settlement.clearOrigin();
    measured.canonicalModeAnchor = -1;
    this.pageTurn.cancelSlide();
    measured.adjacentMeasurementContext = undefined;
    this.render.publish({ pageTurnInputRevision: this.render.projection().pageTurnInputRevision + 1 });
    this.pageTurn.clearProjection();
    this.finishPerformance('invalidated');
    this.effects.bookmark().invalidatePageTurn();
    const discovery = measured.previousChapterMeasurement?.prepareOnly ? measured.previousChapterMeasurement : undefined;
    const preparation = this.preparation.invalidate((): void => {
      this.pageTurn.generation += 1;
      this.presentation.surfaceGeneration += 1;
      this.render.publish({ bookTurnSurfaceOpacity: 0 });
    }, (): void => {
      if (discovery !== undefined) measured.previousChapterMeasurement = undefined;
    });
    if (!preserveRapidPageTarget) this.pageTurn.cancelRapid();
    this.pageTurn.releaseDeferredPointer();
    this.effects.autoPage().cancelPendingTurn();
    this.pageTurn.clearNeighbours();
    this.prepared.discardDestination();
    this.pageTurn.animationFinished = false;
    this.prepared.clearResult();
    this.settlement.clearLayout();
    this.render.publish({ pageTurnSettlementActive: false });
    this.presentation.phase = 'idle';
    this.presentation.staticFallbackPending = false;
    this.prepared.cancelDeadline();
    this.render.publish({ pageTurnPresentationWidth: 0 });
    this.render.publish({ pageTurnOffsetX: 0 });
    this.render.publish({ pageTurnDirection: { value: undefined } });
    this.pageTurn.gesture = createReaderPageGestureState();
    this.render.publish({ pageTurnInputOwned: false });
    this.input.clearCapsule();
    this.prepared.releaseCommit();
    this.presentation.motion = undefined;
    this.presentation.awaitingSlots = false;
    this.effects.bookmark().clearPageTurnPreview();
    this.presentation.texture.invalidate(true);
    this.presentation.session.clearCapturedTextures();
    this.presentation.texture.releaseContent();
    this.presentation.session.releasePendingSnapshot();
    this.advanceRenderRevision();

    if (preparation !== undefined || discovery !== undefined) {
      this.interruptAdjacentMeasurement(false);
      const origin = preparation?.origin ?? discovery?.origin;
      if (restorePreparation && this.scene.mounted() && origin !== undefined) {
        measured.restoreMaterializedChapterContext(origin, false);
        this.render.publishPhase(measured.page === undefined ? 'loading' : 'ready');
      }
    }
    this.effects.releaseImages();
  }

  releaseRecoveryInput(): void {
    this.render.publish({ bookTurnRuntimeFailed: true });
    this.progress.exitProgress().invalidateWrite();
    // Keep the admitted origin while the Core receipt is still unknown.
    this.invalidate(true);
    this.settlement.resumeDeferred();
  }

  rollbackForDeferredMutation(): void {
    if (this.pageTurn.gesture.owner === 'bookmark') {
      this.input.retirePointer();
      return;
    }
    const phase = this.inputPhase();
    if (phase === 'settling') {
      this.rollbackUncommittedBookTurnSettlement();
      return;
    }
    if (phase !== 'tracking' && phase !== 'dragging') return;
    const cancelled = cancelReaderPagePan(this.pageTurn.gesture);
    if (cancelled !== this.pageTurn.gesture) this.input.gestureChanged(cancelled);
  }

  rollbackUncommittedBookTurnSettlement(): boolean {
    if (!this.usesBookTurnSimulation() || this.prepared.prepared === undefined ||
      this.pageTurn.animationFinished || this.prepared.commitStarted) return false;
    const generation = this.pageTurn.generation;
    this.prepared.discardDestination();
    this.prepared.clearResult();
    this.effects.autoPage().retryTurn(this.effects.automatic().generation);
    if (!this.presentation.session.settle(generation, false)) this.presentation.fail();
    return true;
  }

  retireForReduceMotion(): void {
    if (!this.scene.mounted() || (!this.render.projection().pageTurnSettlementActive && this.presentation.motion === undefined &&
      !this.pageTurn.hasSlide())) return;
    const generation = this.presentation.motion?.generation ?? this.pageTurn.generation;
    this.pageTurn.generation = generation;
    this.presentation.surfaceGeneration = generation;
    this.pageTurn.cancelSlide();
    this.pendingAutomaticStart = undefined;
    this.presentation.texture.invalidate(true);
    this.render.publish({ bookTurnSurfaceOpacity: 0 });
    if (this.presentation.motion !== undefined) stopBookTurnMotion(this.presentation.motion);
    this.presentation.motion = undefined;
    this.presentation.awaitingSlots = false;
    this.presentation.session.clearCapturedTextures();
    this.presentation.session.releaseTerminalFrame(generation);
    this.presentation.session.clearSurface(generation);
    if (this.pageTurn.animationFinished && this.prepared.commitStarted) {
      // A dispatched Core write retains its original decision and generation.
      if (this.prepared.prepared !== undefined) {
        if (this.prepared.commitFinished) this.settlement.join(generation);
      } else if (this.prepared.commitFinished && this.prepared.commitSucceeded) {
        this.presentation.staticFallbackPending = true;
        this.advanceRenderRevision();
        if (!this.presentation.completeStaticFallback(generation)) this.presentation.armDeadline(generation);
      }
      return;
    }
    this.prepared.discardDestination();
    this.prepared.releaseCommit();
    this.prepared.clearResult();
    this.settlement.finishRollback(generation);
  }

  cancelAutomaticPageStart(origin?: ReaderPageTurnOrigin): void {
    const start = this.pendingAutomaticStart;
    if (start === undefined || start.started || (origin !== undefined && start.origin !== origin)) return;
    this.pendingAutomaticStart = undefined;
    if (!this.render.projection().pageTurnSettlementActive || start.generation !== this.pageTurn.generation ||
      this.prepared.commitStarted) return;
    this.prepared.discardDestination();
    if (start.origin === 'autoTimer') this.effects.autoPage().retryTurn(start.autoGeneration);
    this.settlement.rollback(true);
  }

  beginPerformance(direction: ReaderPageTurnDirection, path: string): void {
    if (this.perfStartedAtMs > 0) return;
    this.perfStartedAtMs = readerMotionNowMs();
    this.perfStyle = this.effectivePageTurnStyle();
    this.perfPath = path;
    this.perfDirection = direction;
  }

  finishPerformance(outcome: string): void {
    if (this.perfStartedAtMs <= 0) return;
    const completedAtMs = readerMotionNowMs();
    const totalMs = Math.max(0, completedAtMs - this.perfStartedAtMs);
    const automatic = this.pendingAutomaticStart;
    hilog.info(0x5244, 'Reader',
      'PAGETURN_PERF style=%{public}s path=%{public}s dir=%{public}s outcome=%{public}s totalMs=%{public}d startedAtMs=%{public}d completedAtMs=%{public}d',
      this.perfStyle, this.perfPath, this.perfDirection, outcome, totalMs, this.perfStartedAtMs, completedAtMs);
    if (automatic !== undefined) hilog.info(0x5244, 'Reader',
      'PAGETURN_AUTO generation=%{public}d origin=%{public}s bufferEventAtMs=%{public}d showRequestedAtMs=%{public}d startAckAtMs=%{public}d completedAtMs=%{public}d',
      automatic.generation, automatic.origin, automatic.bufferEventReceivedAtMs, automatic.showRequestedAtMs,
      automatic.startedAtMs, completedAtMs);
    this.perfStartedAtMs = 0;
    this.perfStyle = '';
    this.perfPath = '';
    this.perfDirection = '';
  }

  private nativeMode(): ReaderBookTurnRuntimeSpec {
    const settings = this.render.settings();
    return readerBookTurnRuntimeSpec(settings.navigationMode, settings.pageTransition,
      this.render.reduceMotion(), this.render.projection().bookTurnRuntimeFailed);
  }

  private isAutomaticPageStartCurrent(start: ReaderAutomaticPageStart): boolean {
    if (this.pendingAutomaticStart !== start || !this.scene.mounted() || !this.scene.foreground() || this.scene.exiting() ||
      start.lifecycleToken !== this.scene.lifecycle() || start.generation !== this.pageTurn.generation ||
      start.generation !== this.presentation.surfaceGeneration || !this.render.projection().pageTurnSettlementActive ||
      this.presentation.phase !== 'settling' || this.prepared.prepared === undefined || this.scene.controlVisible() ||
      this.scene.controlObscured() || this.scene.interactionBlocked() || this.input.pointerId >= 0) return false;
    if (start.origin === 'ttsFollow') return start.ttsOwner !== undefined && this.scene.speechFollowCurrent(start.ttsOwner);
    const automatic = this.effects.automatic();
    return automatic.status === 'running' && automatic.generation === start.autoGeneration;
  }

  private admitAutomaticPageStart(event: BookTurnNativeEvent): void {
    const start = this.pendingAutomaticStart;
    if (start === undefined || start.started || start.scheduled || event.generation !== start.generation) return;
    if (!this.isAutomaticPageStartCurrent(start) || !Number.isSafeInteger(event.detail) || event.detail <= 0) {
      this.cancelAutomaticPageStart();
      return;
    }
    start.surfaceToken = event.detail;
    start.bufferEventReceivedAtMs = readerMotionNowMs();
    // Native submitted the buffer. Wait for the ArkUI frame before accepting the timeline.
    start.showRequestedAtMs = readerMotionNowMs();
    start.scheduled = true;
    try {
      this.render.context().postFrameCallback(new ReaderUIFrameCallback((): void => {
        if (this.pendingAutomaticStart !== start || start.started) return;
        if (!this.isAutomaticPageStartCurrent(start)) { this.cancelAutomaticPageStart(); return; }
        if (!this.presentation.session.startAutomaticTimeline(start.generation, start.surfaceToken)) {
          this.cancelAutomaticPageStart();
          return;
        }
        start.started = true;
        start.startedAtMs = readerMotionNowMs();
      }));
    } catch (_) { this.cancelAutomaticPageStart(); }
  }

  advanceRenderRevision(): void {
    this.render.publish({ pageTurnRenderRevision: this.render.projection().pageTurnRenderRevision + 1 });
  }

  drainInputAndResume(): void {
    this.input.drain();
    this.effects.resumeAutomaticTurn();
    this.effects.resumeSpeechFollow();
  }

  interruptAdjacentMeasurement(clearDeferredRequest: boolean): void {
    const measured = this.document.measured();
    measured.physicalPagination.index.invalidateMeasurement();
    measured.measurementCompleting = false;
    if (clearDeferredRequest) measured.measurementCoordinator.clearDeferredRequest();
    measured.batchProcessing = false;
    measured.nativeMeasurement.clear();
    measured.nativeMeasurement.clearBatch();
    measured.resetPendingPage();
    measured.measurementRun.cancelDeadline();
    this.render.publish({ measurementEpoch: this.render.projection().measurementEpoch + 1 });
  }

  adjacentEvidence(page: PhysicalReadingPage, chapter: ReadingSessionChapter): ReaderAdjacentPageEvidence {
    return {
      chapterIndex: chapter.chapterIndex, startScalar: page.startScalar, endScalar: page.endScalar,
      window: this.chapters,
      currentKey: this.document.currentPaginationKey,
      chapterKey: this.document.paginationKey,
      lastVisibleScalar: (): number => lastVisibleReadingScalar(chapter.content, this.document.measured().requireChapterLayoutMap()),
    };
  }

  publishDestination(prepared: PreparedReaderPageTurn): void {
    const measured = this.document.measured();
    const context = prepared.context;
    measured.restoreMaterializedChapterContext(context, true);
    measured.admit(prepared.page, this.scene.selection());
    this.render.publish({ visibleFragments: prepared.page.fragments });
    measured.desiredChapterOffset = prepared.page.startScalar;
    measured.desiredChapterProgress = context.layoutMap.scalarCount() === 0 ? 0 :
      prepared.page.startScalar / context.layoutMap.scalarCount();
    this.render.publishChapter(measured.isChapterFirstPageStart(prepared.page.startScalar), context.chapter.chapterTitle);
    this.render.publishPhase('ready');
    this.effects.releaseImages();
    this.preparation.schedule();
  }

  afterDestination(prepared: PreparedReaderPageTurn, selection: number, lifecycle: number): void {
    const chapter = prepared.context.chapter;
    if (!this.effects.notifyReadingReady(chapter, prepared.page, selection, lifecycle)) return;
    this.effects.prefetchNextChapter(chapter, lifecycle, selection);
    this.effects.automaticPageCommitted();
  }

  progressInFlight(): boolean {
    return this.progress.exitProgress().writeActive || this.progress.producers().continuousInFlight;
  }

  automaticSurfaceBlocked(): boolean {
    const scene = this.scene;
    return !scene.foreground() || scene.exiting() || scene.controlVisible() ||
      scene.controlObscured() || scene.interactionBlocked();
  }

  finishInterruptedBookmark(): void {
    this.effects.bookmark().interruptPageTurnGesture();
    this.pageTurn.clearProjection();
    this.pageTurn.gesture = createReaderPageGestureState();
    this.render.publish({ pageTurnInputOwned: false });
    this.presentation.phase = 'idle';
    this.effects.flushDeferredChrome();
    this.settlement.resumeDeferred();
  }

  private createPresentation(componentId: string): ReaderPageTurnPresentation<PreparedReaderPageTurn> {
    const scene = this.scene;
    const render = this.render;
    return new ReaderPageTurnPresentation<PreparedReaderPageTurn>(componentId, this.pageTurn, this.prepared,
      (session: BookTurnPresentationSession): ReaderPageTurnNativeHost => new ReaderPageTurnNativeHost(
        session,
        render.context,
        (): ReaderPageTurnTextureGate => new ReaderPageTurnTextureGate(
          scene.mounted(), render.launchRenderWorkBlocked(), this.usesBookTurnSimulation(), scene.controlVisible(),
          render.projection().bookTurnRuntimeFailed, scene.exiting(), scene.phase() === 'ready',
          this.preparation.pending !== undefined, this.inputPhase(), this.preparation.generation, this.presentation.scheduledRevision),
        (): ReaderPageTurnTextureGeometry =>
          new ReaderPageTurnTextureGeometry(render.viewportWidth(), render.viewportHeight(), render.projection().pageTurnCurrentSlot),
        render.layout,
        render.appearance,
        render.currentPage,
        render.preparedPage,
        (): void => {
          // Release the completed user intent through the admitted static path.
          this.presentation.fail();
          this.input.drain();
        },
      ), {
        mounted: scene.mounted,
        exiting: scene.exiting,
        lifecycle: scene.lifecycle,
        surfaceMounted: (): boolean => this.shouldMountBookTurnSurface(),
        simulation: (): boolean => this.usesBookTurnSimulation(),
        inputPhase: (): ReaderPageGesturePhase => this.inputPhase(),
        viewportWidth: render.viewportWidth,
        viewportHeight: render.viewportHeight,
        reduceMotion: render.reduceMotion,
        textureIdentity: (): string => render.currentPage().textureIdentity,
        projection: render.projection,
        publish: render.publish,
        context: render.context,
        errorMessage: (error: Error): string => error.message,
      }, {
        textureReady: (): void => this.drainInputAndResume(),
        framePresented: (event: BookTurnNativeEvent): void => this.admitAutomaticPageStart(event),
        finishCommit: (generation: number): void => this.settlement.join(generation),
        finishRollback: (generation: number): void => this.settlement.finishRollback(generation),
        finishSuccessfulPresentation: (generation: number): void => this.settlement.finishPresentation(generation),
        automaticStartPending: (): boolean => this.pendingAutomaticStart !== undefined && !this.pendingAutomaticStart.started,
        clearAutomaticStart: (): void => this.clearAutomaticStart(),
        cancelAutomaticStart: (): void => this.cancelAutomaticPageStart(),
        animateRollback: (): void => this.settlement.rollback(),
        onPresentationReady: this.effects.settlePresentationRecovery,
        handoffPendingProgress: (): void => this.progress.gateway().handoffPendingProgress(),
        releaseRecoveryInput: (): void => this.releaseRecoveryInput(),
      });
  }

}

/** Owns the speculative neighbour queue and its one candidate. Native
 * measurement supplies the exact ticket and pagination key. Accepted work
 * joins the existing turn coordinator as a neighbour of the current page. */
export class ReaderPageTurnPreparationHost {
  private readonly queue: ReaderPagePreparationQueue = new ReaderPagePreparationQueue();
  private candidate: ReaderPageTurnPreparation | undefined = undefined;
  private revision: number = 0;

  private readonly turn: ReaderPageTurnRuntimeHost;
  private readonly scene: ReaderPageTurnRuntimeScene;
  private readonly document: ReaderPageTurnRuntimeDocument;
  private readonly render: ReaderPageTurnRuntimeRender;
  private readonly effects: ReaderPageTurnRuntimeEffects;
  private readonly chapters: ReadingChapterWindow;

  constructor(
    turn: ReaderPageTurnRuntimeHost,
    scene: ReaderPageTurnRuntimeScene,
    document: ReaderPageTurnRuntimeDocument,
    render: ReaderPageTurnRuntimeRender,
    effects: ReaderPageTurnRuntimeEffects,
    chapters: ReadingChapterWindow,
  ) {
    this.turn = turn;
    this.scene = scene;
    this.document = document;
    this.render = render;
    this.effects = effects;
    this.chapters = chapters;
  }

  private get texture(): ReaderPageTurnNativeHost { return this.turn.presentation.texture; }

  get pending(): ReaderPageTurnPreparation | undefined { return this.candidate; }
  get generation(): number { return this.revision; }

  contains(direction: ReaderPageTurnDirection): boolean { return this.queue.contains(direction); }
  hasQueued(): boolean { return this.queue.hasQueued(); }
  remove(direction: ReaderPageTurnDirection): void { this.queue.remove(direction); }
  promoteQueued(direction: ReaderPageTurnDirection): void { this.queue.promoteQueued(direction); }
  cancelRetry(): void { this.queue.cancelRetry(); }

  /** Scene and reverse-lane retirement run at their existing publication
   * points. The caller uses the retired origin for any materialized restore. */
  invalidate(beforeClear: () => void, afterClear: () => void): ReaderPageTurnPreparation | undefined {
    const preparation = this.candidate;
    this.revision += 1;
    beforeClear();
    this.candidate = undefined;
    afterClear();
    this.queue.reset();
    return preparation;
  }

  schedule(): void {
    this.revision += 1;
    this.turn.pageTurn.clearNeighbours();
    this.queue.reset(readerPageTransitionUsesPreparedPages(this.render.settings()) ? this.texture.preferredDirection : undefined);
    this.turn.advanceRenderRevision();
    const generation = this.generation;
    setTimeout((): void => {
      if (generation === this.generation) this.drain();
    }, 0);
  }

  enqueue(direction: ReaderPageTurnDirection): void {
    if (!readerPageTransitionUsesPreparedPages(this.render.settings()) || this.queue.contains(direction) || this.turn.input.prepared(direction) !== undefined) {
      return;
    }
    this.queue.append(direction);
    this.drain();
  }

  requeuePreviousDiscovery(): void {
    this.queue.restoreFront('previous');
    this.drain();
  }

  drain(): void {
    this.queue.drain({
      renderWorkBlocked: (): boolean => this.render.launchRenderWorkBlocked(),
      laneBlocked: (): boolean => this.candidate !== undefined || this.document.measured().preparingPreviousLayout ||
        this.turn.prepared.prepared !== undefined || this.turn.pageTurn.gesture.phase !== 'idle' ||
        !readerPageTransitionUsesPreparedPages(this.render.settings()) || !this.turn.canTurnPage(),
      ready: (direction: ReaderPageTurnDirection): boolean => this.turn.input.prepared(direction) !== undefined,
      prepare: (direction: ReaderPageTurnDirection): ReaderPagePreparationAttempt => this.prepare(direction),
      idle: (): void => this.texture.schedule(),
      captureCurrent: (): (() => boolean) => {
        const generation = this.generation;
        const selection = this.scene.selection();
        return (): boolean => generation === this.generation && selection === this.scene.selection();
      },
    });
  }

  private prepare(direction: ReaderPageTurnDirection): ReaderPagePreparationAttempt {
    const page = this.document.measured().page;
    const chapter = this.document.measured().chapter;
    const target = page === undefined || chapter === undefined ? undefined :
      this.document.measured().physicalPagination.adjacentTarget(direction, this.turn.adjacentEvidence(page, chapter));
    if (target !== undefined) return this.begin(direction, target);
    const currentChapter = this.document.measured().chapter;
    if (currentChapter !== undefined && this.turn.input.isUnknownCatalogEdge(currentChapter.chapterIndex, direction)) {
      this.turn.input.requestCatalog();
      return 'wait';
    }
    return direction === 'previous' && this.turn.input.knownBoundary('previous') === undefined &&
      this.document.measured().startPreviousPagePreparationDiscovery() ? 'wait' : 'abandon';
  }

  private begin(direction: ReaderPageTurnDirection, target: ReaderPageTurnTarget): ReaderPagePreparationAttempt {
    const visiblePage = this.document.measured().page;
    const originChapter = this.document.measured().chapter;
    if (visiblePage === undefined || originChapter === undefined || !this.turn.canTurnPage()) return 'retry';
    const sameChapter = target.chapterIndex === originChapter.chapterIndex;
    const targetChapter = sameChapter ? originChapter : this.chapters.get(target.chapterIndex);
    if (targetChapter === undefined) {
      this.document.requestChapter(direction, target.chapterIndex);
      return 'abandon';
    }
    const origin = this.document.measured().captureMaterializedChapterContext();
    const targetMap = sameChapter ? origin.layoutMap : readingChapterLayoutMap(targetChapter);
    if (targetMap.scalarCount() === 0) return 'abandon';
    this.document.admitContentVersion(targetChapter.chapterIndex, targetChapter.contentVersion);
    this.candidate = new ReaderPageTurnPreparation(direction, origin, originChapter.chapterIndex,
      visiblePage.startScalar, this.generation);
    const lastVisible = lastVisibleReadingScalar(targetChapter.content, targetMap);
    const targetOffset = Math.max(0, Math.min(lastVisible, target.chapterOffset));
    const context = new ReaderMaterializedChapterContext(
      targetChapter, targetMap, targetChapter.contentVersion,
      sameChapter ? origin.paragraphRanges : [], sameChapter ? origin.paginationDraft : undefined,
      targetOffset, targetMap.scalarCount() === 0 ? 0 : targetOffset / targetMap.scalarCount(), -1,
    );
    const measured = this.document.measured();
    measured.adjacentMeasurementContext = context;
    measured.beginMeasurement(this.scene.lifecycle());
    if (!measured.isAdjacentMeasurementRunning()) {
      // Layout admission may defer or refuse this attempt. Give the shared
      // lane back with the presented page and canonical position untouched.
      this.document.measured().clearAdjacentMeasurementContext();
      this.candidate = undefined;
      return 'retry';
    }
    return 'begun';
  }

  complete(page: PhysicalReadingPage, generation: number, selection: number, lifecycle: number): void {
    const preparation = this.candidate;
    const measured = this.document.measured();
    if (preparation === undefined || preparation.generation !== this.generation ||
      !measured.isMeasurementCurrent(generation, selection, lifecycle)) return;
    const context = measured.captureMeasurementChapterContext();
    const prepared = new PreparedReaderPageTurn(
      preparation.direction, page, context, measured.measurementPaginationKey(),
      preparation.originChapterIndex, preparation.originPageStartScalar, preparation.generation,
    );
    this.candidate = undefined;
    this.turn.pageTurn.setNeighbour(prepared.direction, prepared);
    measured.finishAdjacentMeasurementContext();
    measured.measurementCompleting = false;
    measured.physicalPagination.index.finishMeasurement();
    this.render.publishPhase('ready');
    this.turn.advanceRenderRevision();
    this.effects.resolveImages(context.chapter, page);
    this.effects.releaseImages();
    this.turn.drainInputAndResume();
    this.resumeAfterTextureFrame();
  }

  recover(error: Error, lifecycle: number): void {
    if (this.candidate === undefined || !this.scene.active(lifecycle)) return;
    hilog.error(0x5244, 'Reader', '%{private}s', `ReadingExperience page-turn preparation failed: ${error.message}`);
    this.candidate = undefined;
    this.turn.interruptAdjacentMeasurement(true);
    this.document.measured().clearAdjacentMeasurementContext();
    this.render.publishPhase('ready');
    this.turn.advanceRenderRevision();
    this.effects.releaseImages();
    this.texture.schedule();
  }

  suspend(): void {
    const measured = this.document.measured();
    if (measured.adjacentMeasurementContext === undefined) return;
    const direction = this.candidate?.direction ?? 'previous';
    measured.finishAdjacentMeasurementContext();
    this.candidate = undefined;
    if (measured.previousChapterMeasurement?.prepareOnly) measured.previousChapterMeasurement = undefined;
    measured.retirePreviousLayoutPreparation();
    this.turn.interruptAdjacentMeasurement(false);
    this.render.publishPhase(measured.page === undefined ? 'loading' : 'ready');
    this.queue.restoreFront(direction);
  }

  prepareHeld(direction: ReaderPageTurnDirection): void {
    if (this.turn.input.pointerId < 0 || this.render.projection().pageTurnSettlementActive) return;
    // The physical pointer lease remains held while its candidate runs.
    this.texture.preferredDirection = direction;
    this.suspend();
    this.turn.pageTurn.gesture = createReaderPageGestureState();
    this.render.publish({ pageTurnInputOwned: false });
    this.turn.pageTurn.clearProjection();
    this.queue.prioritize(direction);
    this.drain();
    this.texture.schedule();
  }

  resumeAfterTextureFrame(): void {
    this.texture.invalidate();
    const generation = this.generation;
    // Capture the ready current/requested pages before measuring the other direction.
    this.render.context().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (!this.scene.mounted() || generation !== this.generation) return;
      void this.texture.refresh().finally((): void => {
        if (this.scene.mounted() && generation === this.generation) this.drain();
      });
    }));
  }
}

/** Owns a held physical pointer segment and its frozen page/capsule. The
 * application coordinator remains the authority for gesture decisions and
 * rapid direction. This host connects those decisions to mounted surfaces. */
export class ReaderPageTurnInputHost implements ReaderPageTurnInputHostPort {
  private readonly rapid: ReaderRapidPageTurnHost;
  private readonly gestureRenderer: ReaderPageTurnGestureRenderer;
  private heldPointer: number = -1;
  private epoch: number = 0;
  private startedSerial: number = 0;
  private frozenCapsule: ReaderSessionCapsuleSnapshot | undefined = undefined;

  private readonly turn: ReaderPageTurnRuntimeHost;
  private readonly scene: ReaderPageTurnRuntimeScene;
  private readonly render: ReaderPageTurnRuntimeRender;
  private readonly document: ReaderPageTurnRuntimeDocument;
  private readonly effects: ReaderPageTurnRuntimeEffects;

  constructor(
    turn: ReaderPageTurnRuntimeHost,
    scene: ReaderPageTurnRuntimeScene,
    render: ReaderPageTurnRuntimeRender,
    document: ReaderPageTurnRuntimeDocument,
    effects: ReaderPageTurnRuntimeEffects,
  ) {
    this.turn = turn;
    this.scene = scene;
    this.render = render;
    this.document = document;
    this.effects = effects;
    this.gestureRenderer = {
      simulation: (): boolean => this.turn.usesBookTurnSimulation(),
      slide: (): boolean => this.requiresPreparedPage() && !this.turn.usesNoAnimationPageTurnRuntime(),
    };
    this.rapid = {
      invalidateSpeechFollow: (): void => this.effects.invalidateSpeechFollow(),
      lifecycleActive: (): boolean => this.scene.mounted() && !this.scene.exiting(),
      interactionEnabled: (): boolean => this.scene.interactionEnabled(),
      controlVisible: (): boolean => this.scene.controlVisible(),
      directBoundary: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome | undefined =>
        this.continuous() || !this.turn.canTurnPage() ? undefined : this.knownBoundary(direction),
      finishDirectGesture: (): void => this.finishDirect(),
      pointerHeld: (): boolean => this.heldPointer >= 0,
      workInFlight: (): boolean => this.render.projection().pageTurnSettlementActive ||
        this.turn.settlement.prepared.prepared !== undefined || this.turn.preparation.pending !== undefined ||
        this.turn.progressInFlight(),
      openControl: (): void => this.effects.openControl(),
      canTurnPage: (): boolean => this.turn.canTurnPage(),
      continuous: (): boolean => this.continuous(),
      requiresPreparedPage: (): boolean => this.requiresPreparedPage() && !this.turn.usesNoAnimationPageTurnRuntime(),
      prepared: (direction: ReaderPageTurnDirection): boolean => this.prepared(direction) !== undefined,
      prepare: (direction: ReaderPageTurnDirection): void => this.turn.preparation.enqueue(direction),
      prioritize: (direction: ReaderPageTurnDirection): void => {
        this.turn.presentation.texture.preferredDirection = direction;
        this.turn.preparation.promoteQueued(direction);
      },
      perform: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => this.perform(direction),
      recordStarted: (): void => { this.startedSerial += 1; },
    };
  }

  get pointerId(): number { return this.heldPointer; }
  get pointerEpoch(): number { return this.epoch; }
  get transactionSerial(): number { return this.startedSerial; }
  get capsule(): ReaderSessionCapsuleSnapshot | undefined { return this.frozenCapsule; }

  private continuous(): boolean { return this.render.settings().navigationMode === 'continuous'; }
  private requiresPreparedPage(): boolean { return readerPageTransitionUsesPreparedPages(this.render.settings()); }

  acquirePointer(pointerId: number): boolean {
    if (this.heldPointer >= 0 || this.render.projection().textSelectionActive || !this.scene.interactionEnabled()) return false;
    const gesture = this.turn.settlement.pageTurn.gesture;
    if (gesture.owner === 'bookmark' && gesture.phase === 'settling') return false;
    this.heldPointer = pointerId;
    this.effects.invalidateSpeechFollow();
    this.turn.cancelAutomaticPageStart();
    this.epoch += 1;
    return true;
  }

  releasePointer(pointerId: number): void {
    if (this.heldPointer !== pointerId) return;
    this.heldPointer = -1;
    this.schedulePointerCompletion();
  }

  private schedulePointerCompletion(): void {
    const epoch = this.epoch;
    const lifecycle = this.scene.lifecycle();
    // The UP/CANCEL callback must finish publishing its intent first.
    setTimeout((): void => {
      if (!this.scene.mounted() || lifecycle !== this.scene.lifecycle() || epoch !== this.epoch || this.heldPointer >= 0) return;
      this.drain();
      this.effects.resumeAutomaticTurn();
      this.effects.resumeSpeechFollow();
      this.turn.preparation.drain();
    }, 0);
  }

  retirePointer(): void {
    const phase = this.turn.inputPhase();
    const turn = this.turn.settlement.pageTurn;
    const bookmark = turn.gesture.owner === 'bookmark';
    if (this.heldPointer < 0 && !turn.deferredPointerReserved && !bookmark && phase !== 'tracking' && phase !== 'dragging') return;
    this.render.publish({ pageTurnInputRevision: this.render.projection().pageTurnInputRevision + 1 });
    this.heldPointer = -1;
    this.epoch += 1;
    turn.releaseDeferredPointer();
    if (bookmark) {
      this.turn.finishInterruptedBookmark();
      if (this.scene.foreground() && !this.scene.exiting()) this.schedulePointerCompletion();
    } else if (phase === 'tracking' && this.render.projection().textSelectionActive) {
      this.gestureChanged(abandonReaderPageGestureTracking(turn.gesture));
    } else if (phase === 'tracking' || phase === 'dragging') {
      this.turn.rollbackForDeferredMutation();
    }
  }

  clearCapsule(): void {
    this.render.publish({ pageTurnSessionCapsuleFrozen: false });
    this.frozenCapsule = undefined;
  }

  preparedIsFresh(prepared: PreparedReaderPageTurn): boolean {
    return this.turn.settlement.pageTurn.freshPrepared(prepared, this.turn.neighbourOwner);
  }

  prepared(direction: ReaderPageTurnDirection): PreparedReaderPageTurn | undefined {
    return this.turn.settlement.pageTurn.preparedPageTurn(direction, this.heldPointer >= 0, this.turn.neighbourOwner);
  }

  canStart(direction: ReaderPageTurnDirection): boolean {
    // A ready neighbour wins over unrelated speculative layout immediately.
    if (this.document.measured().adjacentMeasurementContext !== undefined && this.prepared(direction) !== undefined) {
      this.turn.preparation.suspend();
    }
    if (!this.turn.canTurnPage()) return false;
    if (!this.requiresPreparedPage() || this.turn.usesNoAnimationPageTurnRuntime()) return true;
    const prepared = this.prepared(direction);
    if (prepared === undefined) return false;
    const turn = this.turn.settlement.pageTurn;
    if (!this.turn.usesBookTurnSimulation()) {
      turn.admitPrepared(prepared);
      return true;
    }
    const native = this.turn.presentation;
    if (this.render.projection().bookTurnRuntimeFailed ||
      (native.motion !== undefined && native.motion.direction !== direction)) return false;
    const current = this.render.currentPage();
    const adjacent = this.render.preparedPage(direction);
    const ready = adjacent !== undefined &&
      native.session.capturedIdentity(BOOK_TURN_TEXTURE_CURRENT) === current.textureIdentity &&
      native.session.capturedIdentity(direction === 'next' ? BOOK_TURN_TEXTURE_NEXT : BOOK_TURN_TEXTURE_PREVIOUS) === adjacent.textureIdentity &&
      native.session.canStart(direction);
    if (ready) turn.admitPrepared(prepared);
    return ready;
  }

  private freeze(): void {
    this.turn.settlement.pageTurn.freeze((): ReaderFrozenPageTurnProjection<ReaderReadingLayoutSnapshot, ReaderPageTurnRenderPage> => {
      const layout = this.render.layout();
      const current = this.render.currentPage();
      const previous = this.render.preparedPage('previous');
      const next = this.render.preparedPage('next');
      return { layout, current, previous, next, revision: this.render.projection().pageTurnRenderRevision };
    });
  }

  regrab(width: number, height: number, x: number, y: number, time: number,
    requestedDirection: ReaderPageTurnDirection): ReaderPageGestureState | undefined {
    // A same-direction drag asks for another page; reversing can catch this one.
    const direction = this.render.projection().pageTurnDirection;
    const turn = this.turn.settlement.pageTurn;
    if (requestedDirection === direction || direction === undefined ||
      !turn.canRegrab(this.render.projection().pageTurnSettlementActive, direction)) return undefined;
    let offset = this.render.projection().pageTurnOffsetX;
    const native = this.turn.presentation;
    if (this.turn.usesBookTurnSimulation()) {
      const motion = beginBookTurnMotion(turn.generation + 1, direction, false, width, height, x, y, x, y, time);
      const frame = native.session.regrab(bookTurnInput(motion), turn.generation);
      if (frame === undefined) return undefined;
      offset = frame.edgeX - (direction === 'next' ? width : 0);
      native.motion = motion;
      native.surfaceGeneration = motion.generation;
    } else if (!turn.hasSlide()) {
      return undefined;
    } else {
      const liveOffset = turn.slidePosition(time);
      if (liveOffset !== undefined) offset = liveOffset;
    }
    turn.cancelSlide();
    if (!this.turn.usesBookTurnSimulation()) this.turn.settlement.cancelSlideAnimation(offset);
    this.turn.settlement.prepared.cancelDeadline();
    turn.generation += 1;
    this.render.publish({ pageTurnSettlementActive: false });
    this.turn.settlement.prepared.discardDestination();
    this.turn.settlement.prepared.clearResult();
    // Only the replaced intent retires. Queued requests remain behind the pointer.
    turn.completeRapid(direction);
    native.phase = 'tracking';
    return resumeReaderPagePan(direction, offset, width, height, x, y, time);
  }

  gestureChanged(state: ReaderPageGestureState): void {
    const turn = this.turn.settlement.pageTurn;
    const previousPhase = turn.gesture.phase;
    const gestureActive = state.phase === 'tracking' || state.phase === 'dragging';
    if (gestureActive && turn.frozen(this.render.projection().pageTurnRenderRevision) === undefined) this.freeze();
    if (state.phase === 'idle') turn.clearProjection();
    if (!this.render.projection().pageTurnSessionCapsuleFrozen && gestureActive) {
      this.frozenCapsule = this.render.captureCapsule();
      this.render.publish({ pageTurnSessionCapsuleFrozen: true });
    }
    turn.gesture = state;
    const native = this.turn.presentation;
    const phase = turn.gesturePresentationPhase(state.phase, state.settleTarget === 'rollback',
      this.render.projection().pageTurnSettlementActive);
    if (phase !== undefined) native.phase = phase;
    if (state.phase === 'dragging' && state.direction !== undefined) this.turn.beginPerformance(state.direction, 'gesture');
    const ownsInput = state.phase !== 'idle';
    if (this.render.projection().pageTurnInputOwned !== ownsInput) this.render.publish({ pageTurnInputOwned: ownsInput });
    const action = turn.gestureAction(state, this.gestureRenderer);
    if (action === 'simulation') {
      if (previousPhase === 'idle' && state.phase !== 'idle') {
        // A stale dispatched snapshot may finish, but cannot upload a first frame for this gesture.
        native.texture.invalidate(true);
      }
      this.updateNativeGesture(state);
      return;
    }
    if (action === 'direct') {
      this.render.publish({ pageTurnDirection: { value: undefined } });
      this.render.publish({ pageTurnOffsetX: 0 });
      if (state.phase === 'settling' && state.settleTarget === 'rollback') {
        turn.gesture = completeReaderPageGestureSettlement(state);
        this.render.publish({ pageTurnInputOwned: false });
        native.phase = 'idle';
      }
      if (turn.gesture.phase === 'idle') this.effects.flushDeferredChrome();
      return;
    }
    if (action === 'slideDrag' && state.direction !== undefined) {
      if (this.prepared(state.direction) !== undefined) {
        this.render.publish({ pageTurnDirection: { value: state.direction } });
        this.render.publish({ pageTurnOffsetX: this.clampOffset(state.direction, state.currentOffsetX) });
      } else {
        this.queueMissingDragDirection(state.direction);
        this.render.publish({ pageTurnDirection: { value: undefined } });
        this.render.publish({ pageTurnOffsetX: 0 });
      }
      return;
    }
    if (action === 'rollback') {
      this.turn.settlement.rollback();
      return;
    }
    if (action === 'reset') {
      this.render.publish({ pageTurnDirection: { value: undefined } });
      this.render.publish({ pageTurnOffsetX: 0 });
      this.effects.flushDeferredChrome();
      this.drainIdlePreparation(state);
    }
  }

  private updateNativeGesture(state: ReaderPageGestureState): void {
    this.render.publish({ pageTurnOffsetX: 0 });
    const native = this.turn.presentation;
    if (state.phase === 'dragging' && state.direction !== undefined && state.owner === 'horizontalPage') {
      if (this.prepared(state.direction) === undefined) {
        this.queueMissingDragDirection(state.direction);
        return;
      }
      this.render.publish({ pageTurnDirection: { value: state.direction } });
      if (native.motion === undefined) {
        native.motion = beginBookTurnMotion(this.turn.settlement.pageTurn.generation + 1, state.direction, false,
          state.viewportWidth, state.viewportHeight, state.startLocalX, state.startLocalY,
          state.currentLocalX, state.currentLocalY, state.eventTimeMs);
        native.surfaceGeneration = native.motion.generation;
        // The first successful native frame reveals the surface.
        this.render.publish({ bookTurnSurfaceOpacity: 0 });
      } else {
        updateBookTurnMotionInPlace(native.motion, state.currentLocalX, state.currentLocalY, state.eventTimeMs);
      }
      if (!native.session.updateInput(bookTurnInput(native.motion))) native.fail();
      return;
    }
    if (state.phase === 'settling' && state.settleTarget === 'rollback') {
      this.turn.settlement.rollback();
      return;
    }
    if (state.phase === 'tracking' || state.phase === 'idle') {
      this.render.publish({ pageTurnDirection: { value: undefined } });
      native.motion = undefined;
      this.effects.flushDeferredChrome();
      this.drainIdlePreparation(state);
    }
  }

  private clampOffset(direction: ReaderPageTurnDirection, offset: number): number {
    const width = Math.max(0, this.render.viewportWidth());
    return direction === 'next' ? Math.max(-width, Math.min(0, offset)) : Math.min(width, Math.max(0, offset));
  }

  private queueMissingDragDirection(direction: ReaderPageTurnDirection): void {
    const preparation = this.turn.preparation;
    // Drain's gesture guard leaves speculative measurement until input retires.
    if (!preparation.contains(direction)) {
      hilog.info(0x5244, 'Reader', 'DRAGFOLLOW gate-miss dir=%{public}s queued=true', direction);
    }
    preparation.enqueue(direction);
  }

  private drainIdlePreparation(state: ReaderPageGestureState): void {
    if (state.phase === 'idle' && this.turn.preparation.hasQueued()) this.turn.preparation.drain();
  }

  request(direction: ReaderPageTurnDirection): ReaderPageTurnOutcome {
    return this.turn.settlement.pageTurn.request(direction, this.rapid);
  }

  retryRapid(): void {
    this.turn.settlement.pageTurn.retryRapid((): void => {
      console.error('ReadingExperience rapid page turn stopped after repeated single-page failures');
    });
  }

  drain(): ReaderPageTurnOutcome {
    return this.turn.settlement.pageTurn.drain(this.rapid);
  }

  reserveDeferred(): boolean {
    this.effects.autoPage().cancelPendingTurn();
    return this.turn.settlement.pageTurn.reserveDeferredPointer();
  }

  resolveDeferred(intent: ReaderPageTapIntent | undefined): void {
    const turn = this.turn.settlement.pageTurn;
    if (!turn.deferredPointerReserved) return;
    turn.releaseDeferredPointer();
    if (intent === 'control') {
      turn.requestControl();
      this.drain();
    } else if (intent !== undefined) {
      this.request(intent);
    } else {
      this.drain();
    }
  }

  /** Shared mounted entry for manual input, automatic paging and speech follow. */
  perform(direction: ReaderPageTurnDirection, origin: ReaderPageTurnOrigin = 'manual',
    ttsOwner?: ReaderTtsFollowLease): ReaderPageTurnOutcome {
    const turn = this.turn.settlement.pageTurn;
    if (origin === 'manual' && !this.scene.interactionEnabled()) return { kind: 'blocked', reason: 'overlay' };
    if (origin !== 'manual' && (!this.scene.mounted() || this.turn.automaticSurfaceBlocked() ||
      turn.deferredPointerReserved || this.render.projection().pageTurnSettlementActive ||
      this.turn.settlement.prepared.prepared !== undefined || this.turn.progressInFlight() || turn.hasRapidWork())) return { kind: 'busy' };
    if (origin === 'ttsFollow' && (ttsOwner === undefined || !this.scene.speechFollowCurrent(ttsOwner))) {
      return { kind: 'blocked', reason: 'lifecycle' };
    }
    if (this.heldPointer >= 0) return { kind: 'busy' };
    this.effects.prefetchInteraction(origin === 'manual');
    if (this.continuous()) return this.render.continuousSurface().performContinuousPageTurn(direction);
    if (!this.turn.canTurnPage()) {
      this.turn.finishPerformance('busy');
      this.finishDirect();
      return { kind: 'busy' };
    }
    const prepared = this.requiresPreparedPage() ? this.prepared(direction) : undefined;
    if (this.turn.usesBookTurnSimulation() && prepared === undefined) {
      const boundary = this.knownBoundary(direction);
      if (boundary !== undefined) {
        this.turn.finishPerformance('boundary');
        this.finishDirect();
        return boundary;
      }
    }
    if (this.turn.usesBookTurnSimulation() && (prepared === undefined || !this.canStart(direction))) {
      this.turn.preparation.enqueue(direction);
      this.turn.presentation.texture.schedule();
      return { kind: 'preparing' };
    }
    if (prepared !== undefined && this.turn.settlement.start(direction, prepared, origin, ttsOwner)) return { kind: 'started' };
    const result = direction === 'previous' ? this.turnPrevious() : this.turnNext();
    if (result.kind === 'started') this.turn.beginPerformance(direction, 'direct');
    else this.turn.finishPerformance(result.kind);
    this.finishDirect();
    return result;
  }

  finishDirect(): void {
    const turn = this.turn.settlement.pageTurn;
    if (turn.gesture.phase !== 'settling') return;
    if (this.render.projection().pageTurnOffsetX !== 0) {
      this.turn.settlement.rollback();
      return;
    }
    this.render.publish({ pageTurnDirection: { value: undefined } });
    turn.gesture = completeReaderPageGestureSettlement(turn.gesture);
    this.render.publish({ pageTurnInputOwned: false });
    turn.clearProjection();
    this.effects.flushDeferredChrome();
    this.turn.preparation.drain();
  }

  isUnknownCatalogEdge(chapterIndex: number, direction: ReaderPageTurnDirection): boolean {
    if (!this.document.catalogPending() ||
      this.document.adjacentChapter(chapterIndex, direction === 'next' ? 1 : -1) !== undefined) return false;
    const position = this.document.chapterPosition(chapterIndex);
    const count = this.document.catalogCount();
    return position === undefined || count === undefined || (direction === 'next' ? position + 1 < count : position > 0);
  }

  requestCatalog(): void {
    if (this.document.catalogInFlight()) return;
    void this.document.hydrateCatalog().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Reading turn catalog: %{private}s', errorMessageOf(error));
    });
  }

  /** A boundary must be proven by the admitted materialized page and catalog. */
  knownBoundary(direction: ReaderPageTurnDirection): ReaderPageTurnOutcome | undefined {
    const measured = this.document.measured();
    const page = measured.page;
    const chapter = measured.chapter;
    if (page === undefined || chapter === undefined || chapter.documentRange !== undefined) return undefined;
    if (this.isUnknownCatalogEdge(chapter.chapterIndex, direction)) return undefined;
    const edge = measured.physicalPagination.knownBoundary(direction, this.turn.adjacentEvidence(page, chapter),
      (): number | undefined => measured.nativeMeasurement.chapterRanges[0]?.startScalar);
    return edge === undefined ? undefined : { kind: 'boundary', edge };
  }

  private turnNext(): ReaderPageTurnOutcome {
    if (!this.turn.canTurnPage()) return { kind: 'busy' };
    const measured = this.document.measured();
    const page = measured.page as PhysicalReadingPage;
    const chapter = measured.chapter as ReadingSessionChapter;
    const draft = measured.physicalPagination.draft;
    const nextOffset = draft?.matches(this.document.currentPaginationKey()) === true ?
      draft.nextRequestForPageStart(page.startScalar) ?? page.endScalar : page.endScalar;
    const lastVisible = lastVisibleReadingScalar(chapter.content, this.document.measured().requireChapterLayoutMap());
    if (nextOffset <= lastVisible) {
      this.document.measureCommittedPage(nextOffset);
      return { kind: 'started' };
    }
    const nextChapter = this.document.adjacentChapter(chapter.chapterIndex, 1);
    if (nextChapter === undefined) {
      if (this.isUnknownCatalogEdge(chapter.chapterIndex, 'next')) {
        this.requestCatalog();
        return { kind: 'preparing' };
      }
      return { kind: 'boundary', edge: 'end' };
    }
    return this.document.openChapter(nextChapter, 0) ? { kind: 'started' } : { kind: 'busy' };
  }

  private turnPrevious(): ReaderPageTurnOutcome {
    if (!this.turn.canTurnPage()) return { kind: 'busy' };
    const measured = this.document.measured();
    const page = measured.page as PhysicalReadingPage;
    const chapter = measured.chapter as ReadingSessionChapter;
    const key = this.document.currentPaginationKey();
    const previousChapter = this.document.adjacentChapter(chapter.chapterIndex, -1);
    const pagination = measured.physicalPagination;
    const indexed = pagination.index.findContainingPage(key, page.startScalar);
    const containing = indexed?.startScalar === page.startScalar && indexed.endScalarExclusive === page.endScalar ? indexed : undefined;
    const measuredPrevious = pagination.draft?.matches(key) === true ?
      pagination.draft.previousRequestForPageStart(page.startScalar) : undefined;
    if (measuredPrevious !== undefined) {
      this.document.measureCommittedPage(measuredPrevious);
      return { kind: 'started' };
    }
    if (containing === undefined) {
      const prefix = pagination.draft;
      const previousRequest = prefix !== undefined && prefix.matches(key) ? prefix.previousRequestForPageStart(page.startScalar) : undefined;
      if (previousRequest !== undefined) {
        this.document.measureCommittedPage(previousRequest);
        return { kind: 'started' };
      }
      if (previousChapter !== undefined && this.document.measured().requireChapterLayoutMap().residentStart() === 0 &&
        measured.nativeMeasurement.chapterRanges.length > 0 && page.startScalar <= measured.nativeMeasurement.chapterRanges[0].startScalar) {
        return this.turnToPreviousChapter(previousChapter, chapter.chapterIndex, page.startScalar) ? { kind: 'started' } : { kind: 'busy' };
      }
      if (previousChapter === undefined && this.document.measured().requireChapterLayoutMap().residentStart() === 0 &&
        measured.nativeMeasurement.chapterRanges.length > 0 && page.startScalar <= measured.nativeMeasurement.chapterRanges[0].startScalar) {
        if (this.isUnknownCatalogEdge(chapter.chapterIndex, 'previous')) {
          this.requestCatalog();
          return { kind: 'preparing' };
        }
        return { kind: 'boundary', edge: 'start' };
      }
      // A deep restore may need reverse measurement at this exact page start.
      return this.document.measured().startCurrentChapterPredecessorMeasurement(chapter.chapterIndex, page.startScalar) ? { kind: 'started' } : { kind: 'busy' };
    }
    if (containing.pageIndex === 0 && previousChapter !== undefined && this.document.paginationKey(previousChapter) === undefined) {
      return this.turnToPreviousChapter(previousChapter, chapter.chapterIndex, page.startScalar) ? { kind: 'started' } : { kind: 'busy' };
    }
    if (containing.pageIndex === 0 && previousChapter === undefined) {
      if (this.isUnknownCatalogEdge(chapter.chapterIndex, 'previous')) {
        this.requestCatalog();
        return { kind: 'preparing' };
      }
      return { kind: 'boundary', edge: 'start' };
    }
    const previousKey = containing.pageIndex === 0 && previousChapter !== undefined ?
      this.document.paginationKey(previousChapter) as ReadingPaginationKey : null;
    const previous = pagination.index.findPreviousPage(key, page.startScalar, previousKey);
    if (previous.kind === 'manifestRequired' && previousChapter !== undefined && previous.key.chapterIndex === previousChapter) {
      return this.turnToPreviousChapter(previousChapter, chapter.chapterIndex, page.startScalar) ? { kind: 'started' } : { kind: 'busy' };
    }
    if (previous.kind !== 'page') return previousChapter === undefined ? { kind: 'boundary', edge: 'start' } : { kind: 'busy' };
    if (previous.page.key.chapterIndex === chapter.chapterIndex) {
      this.document.measureCommittedPage(previous.page.startScalar);
      return { kind: 'started' };
    }
    return this.document.openChapter(previous.page.key.chapterIndex, previous.page.startScalar) ?
      { kind: 'started' } : { kind: 'busy' };
  }

  turnToPreviousChapter(chapter: number, originChapter: number, originOffset: number): boolean {
    if (this.continuous()) return this.document.openChapter(chapter, Number.MAX_SAFE_INTEGER);
    const key = this.document.paginationKey(chapter);
    if (key !== undefined) {
      const last = this.document.measured().physicalPagination.index.findLastPage(key);
      if (last !== undefined) return this.document.openChapter(chapter, last.startScalar);
    }
    return this.document.measured().startPreviousChapterMeasurement(chapter, originChapter, originOffset);
  }
}

export interface ReaderPageTurnDeferredEffects {
  readonly controlMinimum: () => ReaderDeferredControlMinimum | undefined;
  readonly clearControlMinimum: () => void;
  readonly admitControlMinimum: (minimum: ReaderDeferredControlMinimum) => void;
  readonly exit: () => void;
  readonly requestedChapterChanged: () => void;
  readonly selectChapter: (selection: ReaderDeferredChapterSelection) => void;
  readonly reloadReplacement: (lifecycle: number, bookId: string) => void;
  readonly reloadProjection: (lifecycle: number, chapterIndex: number) => void;
  readonly appearance: (snapshot: ReaderAppearanceSnapshot) => void;
  readonly viewport: (width: number, height: number, lifecycle: number) => void;
  readonly reflowWindow: () => void;
  readonly windowSettings: (settings: ReaderSettingsSnapshot) => void;
}

/** Holds the presentation-time layout and the actual prepared destination
 * until the visual endpoint joins the Core receipt. Native slot admission
 * and the mounted measured page each keep their own ownership. */
export class ReaderPageTurnSettlementHost {
  readonly prepared: ReaderPreparedPageSettlement<PreparedReaderPageTurn>;
  readonly pageTurn: ReadingPageTurnCoordinator<ReaderReadingLayoutSnapshot, ReaderPageTurnRenderPage, PreparedReaderPageTurn,
    ReaderDeferredChapterSelection, ReaderAppearanceSnapshot, ReaderSettingsSnapshot>;
  private readonly slideHost: ReaderPageTurnSlideHost;
  private origin: ReaderPageTurnOrigin = 'manual';
  private followLease: ReaderTtsFollowLease | undefined = undefined;
  private frozenLayout: ReaderReadingLayoutSnapshot | undefined = undefined;
  private nativeSlideToken: number = 0;
  private nativeSlideTimer: number = -1;

  private readonly turn: ReaderPageTurnRuntimeHost;
  private readonly scene: ReaderPageTurnRuntimeScene;
  private readonly document: ReaderPageTurnRuntimeDocument;
  private readonly render: ReaderPageTurnRuntimeRender;
  private readonly progress: ReaderPageTurnRuntimeProgress;
  private readonly effects: ReaderPageTurnRuntimeEffects;
  private readonly deferred: ReaderPageTurnDeferredEffects;

  constructor(
    turn: ReaderPageTurnRuntimeHost,
    scene: ReaderPageTurnRuntimeScene,
    document: ReaderPageTurnRuntimeDocument,
    render: ReaderPageTurnRuntimeRender,
    progress: ReaderPageTurnRuntimeProgress,
    effects: ReaderPageTurnRuntimeEffects,
    deferred: ReaderPageTurnDeferredEffects,
  ) {
    this.turn = turn;
    this.scene = scene;
    this.document = document;
    this.render = render;
    this.progress = progress;
    this.effects = effects;
    this.deferred = deferred;
    this.prepared = new ReaderPreparedPageSettlement<PreparedReaderPageTurn>({
      current: (prepared: PreparedReaderPageTurn, lifecycle: number, generation: number): boolean =>
        this.commitCurrent(prepared, lifecycle, generation),
      canPresent: (prepared: PreparedReaderPageTurn): boolean => this.progress.canPresentOrdinaryPage(prepared.context.chapter),
      persistPresented: (prepared: PreparedReaderPageTurn, lifecycle: number): Promise<void> =>
        this.persistPresented(prepared, lifecycle),
      write: (prepared: PreparedReaderPageTurn, current: () => boolean): Promise<LocalReadingProgress> =>
        this.writePrepared(prepared, current),
      acquireWrite: (lifecycle: number): (() => void) =>
        this.progress.exitProgress().acquireWrite((): boolean => this.scene.isMountedToken(lifecycle)),
      gateway: (): ReaderPageTurnProgressGateway => this.progress.gateway(),
      bookId: (): string => this.scene.identity().bookId,
      position: (prepared: PreparedReaderPageTurn): ReaderPageTurnProgressTarget => ({
        chapterIndex: prepared.context.chapter.chapterIndex, chapterOffset: prepared.page.startScalar,
        bodyVersion: prepared.context.chapter.bodyVersion, processingVersion: prepared.context.chapter.processingVersion,
      }),
      origin: (): ReaderPageTurnOriginReceipt | undefined => this.progress.exitProgress().committed,
      releaseUnknownInput: (): void => this.turn.releaseRecoveryInput(),
      finish: (generation: number, presented?: boolean): void => this.join(generation, presented),
      reportFailure: (error: Error): void => hilog.error(0x5244, 'Reader', '%{private}s',
        `ReadingExperience prepared page commit failed: ${error.message}`),
    }, {
      set: (delay: number, callback: () => void): number => setTimeout(callback, delay),
      clear: (handle: number): void => clearTimeout(handle),
    });
    this.pageTurn = new ReadingPageTurnCoordinator<
      ReaderReadingLayoutSnapshot, ReaderPageTurnRenderPage, PreparedReaderPageTurn,
      ReaderDeferredChapterSelection, ReaderAppearanceSnapshot, ReaderSettingsSnapshot>(this.prepared);
    this.slideHost = {
      mounted: (): boolean => this.scene.mounted(),
      generation: (): number => this.pageTurn.generation,
      now: (): number => readerMotionNowMs(),
      publishOffset: (offset: number): void => this.render.publish({ pageTurnOffsetX: offset }),
      postFrame: (callback: () => void): void =>
        this.render.context().postFrameCallback(new ReaderUIFrameCallback(callback)),
      finished: (generation: number): void => {
        if (this.pageTurn.finishSlide(generation, this.scene.lifecycle()) === 'rollback') this.finishRollback(generation);
      },
      animateOffset: (target: number, durationMs: number, onFinish: () => void): (() => void) | undefined => {
        const token = ++this.nativeSlideToken;
        this.clearNativeSlideTimer();
        const complete = (): void => {
          if (token !== this.nativeSlideToken) return;
          this.clearNativeSlideTimer();
          onFinish();
        };
        try {
          this.nativeSlideTimer = setTimeout(complete, durationMs + 80);
          this.render.context().animateTo({
            duration: durationMs,
            curve: curves.cubicBezierCurve(0.22, 0.61, 0.36, 1),
            onFinish: complete,
          }, (): void => {
            this.render.publish({ pageTurnOffsetX: target });
          });
          return (): void => {
            if (token === this.nativeSlideToken) {
              this.nativeSlideToken += 1;
              this.clearNativeSlideTimer();
            }
          };
        } catch (_) {
          if (token === this.nativeSlideToken) {
            this.nativeSlideToken += 1;
            this.clearNativeSlideTimer();
          }
          return undefined;
        }
      },
    };
  }

  private clearNativeSlideTimer(): void {
    if (this.nativeSlideTimer >= 0) {
      clearTimeout(this.nativeSlideTimer);
      this.nativeSlideTimer = -1;
    }
  }

  cancelSlideAnimation(snapOffset?: number): void {
    this.nativeSlideToken += 1;
    this.clearNativeSlideTimer();
    if (snapOffset !== undefined) {
      try {
        this.render.context().animateTo({ duration: 0 }, (): void => {
          this.render.publish({ pageTurnOffsetX: snapOffset });
        });
      } catch (_) {
        this.render.publish({ pageTurnOffsetX: snapOffset });
      }
    }
  }

  get layout(): ReaderReadingLayoutSnapshot | undefined { return this.frozenLayout; }

  clearOrigin(): void {
    this.origin = 'manual';
    this.followLease = undefined;
  }

  clearLayout(): void { this.frozenLayout = undefined; }

  start(direction: ReaderPageTurnDirection, prepared: PreparedReaderPageTurn,
    origin: ReaderPageTurnOrigin = 'manual', ttsOwner?: ReaderTtsFollowLease): boolean {
    if (!this.pageTurn.canStagePrepared(this.turn.input.preparedIsFresh(prepared), this.render.viewportWidth())) return false;
    const chapterIndex = prepared.context.chapter.chapterIndex;
    if (chapterIndex !== this.document.currentChapter()) this.effects.observeChapterTransition(chapterIndex);
    const presentation = this.turn.presentation;
    presentation.texture.invalidate(true);
    const lifecycle = this.scene.lifecycle();
    const simulation = this.turn.usesBookTurnSimulation();
    const noAnimation = this.turn.usesNoAnimationPageTurnRuntime();
    const generation = simulation && presentation.motion !== undefined ? presentation.motion.generation : this.pageTurn.generation + 1;
    this.turn.beginPerformance(direction, 'prepared');
    this.frozenLayout = this.render.layout();
    this.pageTurn.generation = generation;
    presentation.surfaceGeneration = generation;
    this.origin = origin;
    this.followLease = ttsOwner;
    const automatic: ReaderAutomaticPageStart | undefined =
      simulation && presentation.motion === undefined && origin !== 'manual' ? {
        generation, lifecycleToken: lifecycle, origin, autoGeneration: this.effects.automatic().generation,
        ttsOwner, surfaceToken: 0, scheduled: false, started: false,
        bufferEventReceivedAtMs: 0, showRequestedAtMs: 0, startedAtMs: 0,
      } : undefined;
    this.turn.setAutomaticStart(automatic);
    presentation.phase = 'settling';
    this.prepared.stage(prepared);
    this.pageTurn.animationFinished = noAnimation && !simulation;
    // Batch initial settlement projection fields into one update.
    this.render.publish({
      bookTurnSurfaceOpacity: simulation ?
        (presentation.motion !== undefined ? this.render.projection().bookTurnSurfaceOpacity : 0) : 1,
      pageTurnSettlementActive: true,
      pageTurnPresentationWidth: this.render.viewportWidth(),
      pageTurnDirection: { value: direction },
      pageTurnInputOwned: true,
    });
    presentation.armDeadline(generation);

    const targetOffset = direction === 'next' ? -this.render.viewportWidth() : this.render.viewportWidth();
    if (simulation) {
      const started = presentation.motion !== undefined ?
        presentation.session.endGesture(bookTurnInput(presentation.motion), true) :
        presentation.session.startProgrammatic(generation, direction, origin !== 'manual' ?
          BOOK_TURN_PROFILE_AUTOMATIC : (Math.abs(this.pageTurn.pendingDelta) > 1 ?
            BOOK_TURN_PROFILE_RAPID : BOOK_TURN_PROFILE_MANUAL));
      if (presentation.motion !== undefined) stopBookTurnMotion(presentation.motion);
      if (!started) {
        this.render.publish({ bookTurnRuntimeFailed: true });
        this.prepared.discardDestination();
        this.rollback();
        return true;
      }
    } else if (noAnimation) {
      this.render.publish({ pageTurnOffsetX: targetOffset });
      this.pageTurn.beginPersistence(prepared, lifecycle, generation);
    } else {
      this.startSlide(targetOffset, generation);
    }
    return true;
  }

  private async persistPresented(prepared: PreparedReaderPageTurn, lifecycle: number): Promise<void> {
    const chapter = prepared.context.chapter;
    const page = prepared.page;
    const selection = this.scene.selection();
    const scalarCount = prepared.context.layoutMap.scalarCount();
    const current = (): boolean => this.progress.visiblePageCurrent(page, chapter, selection, lifecycle);
    const intent = this.progress.exitProgress().intent(chapter,
      new CoreReadingAnchor(chapter.chapterIndex, page.startScalar, scalarCount === 0 ? 0 : page.startScalar / scalarCount,
        chapter.bodyVersion, chapter.processingVersion), this.progress.layout(),
      this.scene.identity, this.progress.gateway, current, current, this.progress.admit);
    try {
      await this.progress.producers().persistPresented(intent, 'READING_PAGE_TURN_PROGRESS_ANCHOR_MISMATCH');
      // A delivered receipt cannot promote/rewind a page or change a texture lease.
    } catch (error) {
      hilog.error(0x5244, 'Reader', '%{private}s',
        `ReadingExperience presented page save pending: ${(error as Error).message}`);
    }
  }

  private writePrepared(prepared: PreparedReaderPageTurn, current: () => boolean): Promise<LocalReadingProgress> {
    const chapter = prepared.context.chapter;
    const scalarCount = prepared.context.layoutMap.scalarCount();
    const offset = prepared.page.startScalar;
    return persistReaderMeasuredProgress(this.progress.gateway, this.scene.identity().bookId, chapter.chapterTitle,
      new CoreReadingAnchor(chapter.chapterIndex, offset, scalarCount === 0 ? 0 : offset / scalarCount,
        chapter.bodyVersion, chapter.processingVersion), this.progress.layout(), current);
  }

  private commitCurrent(prepared: PreparedReaderPageTurn, lifecycle: number, generation: number): boolean {
    return this.scene.isMountedToken(lifecycle) && !this.scene.exiting() && generation === this.pageTurn.generation &&
      this.prepared.prepared === prepared && this.turn.input.preparedIsFresh(prepared);
  }

  join(generation: number, presentedPersistence: boolean = false): void {
    const join = this.pageTurn.joinPersistence(generation, presentedPersistence,
      (prepared: PreparedReaderPageTurn): boolean => this.turn.input.preparedIsFresh(prepared));
    if (join.action === 'rollback') {
      this.effects.autoPage().retryTurn(this.effects.automatic().generation);
      this.rollback();
      return;
    }
    if (join.action !== 'promote') return;
    const prepared = join.prepared;
    this.promote(prepared, join.stored);
    this.prepared.discardDestination();
    this.pageTurn.gesture = completeReaderPageGestureSettlement(this.pageTurn.gesture);
    if (this.turn.usesBookTurnSimulation()) {
      const presentation = this.turn.presentation;
      presentation.awaitingSlots = true;
      // Presentation owns the terminal display buffer beyond the Core ACK.
      presentation.session.retainTerminalFrame(generation);
      presentation.session.commitSlots(generation, prepared.direction);
      presentation.armDeadline(generation);
      return;
    }
    this.render.publish({ pageTurnInputOwned: false });
    // Keep the translated endpoint through the ArkUI scheduling callback.
    this.render.context().postFrameCallback(new ReaderUIFrameCallback((): void => this.finishPresentation(generation)));
  }

  private promote(prepared: PreparedReaderPageTurn, stored?: LocalReadingProgress): void {
    const lifecycle = this.scene.lifecycle();
    const selection = this.scene.selection();
    this.pageTurn.clearProjection();
    const measured = this.document.measured();
    const originContext = measured.captureMaterializedChapterContext();
    const originPage = measured.page as PhysicalReadingPage;
    const originKey = this.document.currentPaginationKey();
    this.turn.publishDestination(prepared);
    const reverseDirection: ReaderPageTurnDirection = prepared.direction === 'next' ? 'previous' : 'next';
    const reverse = new PreparedReaderPageTurn(reverseDirection, originPage, originContext, originKey,
      prepared.context.chapter.chapterIndex, prepared.page.startScalar, this.turn.preparation.generation);
    this.pageTurn.setNeighbour(reverseDirection, reverse);
    this.turn.presentation.phase = 'logicalPromoted';
    // The adjacent physical slot retains its subtree when it becomes current.
    this.render.publish({ pageTurnCurrentSlot: this.render.projection().pageTurnCurrentSlot === 'a' ? 'b' : 'a' });
    this.render.publish({ pageTurnRenderRevision: this.render.projection().pageTurnRenderRevision + 1 });
    if (stored !== undefined) this.progress.admit(stored);
    this.turn.afterDestination(prepared, selection, lifecycle);
  }

  rollback(preserveGeneration: boolean = false): void {
    if (this.prepared.prepared !== undefined) return;
    if (this.frozenLayout === undefined) this.frozenLayout = this.render.layout();
    const presentation = this.turn.presentation;
    this.render.publish({ pageTurnSettlementActive: true });
    presentation.phase = 'rollback';
    this.render.publish({ pageTurnInputOwned: true });
    this.prepared.releaseCommit();
    if (this.render.projection().pageTurnPresentationWidth <= 0) {
      this.render.publish({ pageTurnPresentationWidth: this.render.viewportWidth() });
    }
    const simulation = this.turn.usesBookTurnSimulation();
    const generation = preserveGeneration ? this.pageTurn.generation :
      (simulation && presentation.motion !== undefined ? presentation.motion.generation : this.pageTurn.generation + 1);
    this.turn.setAutomaticStart(undefined);
    this.pageTurn.generation = generation;
    presentation.surfaceGeneration = generation;
    // Hold the terminal buffer until the first valid frame of this generation.
    this.render.publish({ bookTurnSurfaceOpacity: simulation ?
      (presentation.motion !== undefined ? this.render.projection().bookTurnSurfaceOpacity : 0) : 1 });
    this.pageTurn.animationFinished = false;
    presentation.armDeadline(generation);
    if (simulation) {
      const inputActive = presentation.motion?.active === true;
      if (presentation.motion !== undefined) stopBookTurnMotion(presentation.motion);
      if (!(presentation.motion !== undefined && inputActive ?
        presentation.session.endGesture(bookTurnInput(presentation.motion), false) :
        presentation.session.settle(generation, false))) {
        this.render.publish({ bookTurnRuntimeFailed: true });
        this.finishRollback(generation);
      }
      return;
    }
    if (this.render.projection().pageTurnOffsetX === 0 || this.turn.usesNoAnimationPageTurnRuntime()) {
      this.finishRollback(generation);
      return;
    }
    this.startSlide(0, generation);
  }

  private startSlide(targetOffset: number, generation: number): void {
    const projection = this.render.projection();
    this.pageTurn.startSlide(targetOffset, generation, {
      offset: projection.pageTurnOffsetX, width: projection.pageTurnPresentationWidth,
      velocity: this.pageTurn.gesture.velocityX, gestureUndecided: this.pageTurn.gesture.owner === 'undecided',
    }, this.slideHost);
  }

  finishRollback(generation: number): void {
    if (generation !== this.pageTurn.generation) return;
    this.nativeSlideToken += 1;
    this.clearNativeSlideTimer();
    if (this.origin === 'ttsFollow' && this.followLease !== undefined) this.effects.speechFollowFailed(this.followLease);
    this.pageTurn.clearProjection();
    this.turn.finishPerformance('rollback');
    this.turn.setAutomaticStart(undefined);
    this.clearOrigin();
    this.prepared.cancelDeadline();
    this.pageTurn.animationFinished = true;
    this.pageTurn.gesture = completeReaderPageGestureSettlement(this.pageTurn.gesture);
    const presentation = this.turn.presentation;
    if (this.turn.usesBookTurnSimulation() && presentation.phase !== 'released' &&
      presentation.session.retainedTerminalGeneration() === generation) {
      this.render.publish({
        pageTurnOffsetX: 0,
        pageTurnDirection: { value: undefined },
      });
      if (this.scene.mounted() && !this.scene.exiting() && this.turn.usesBookTurnSimulation() &&
        generation === this.pageTurn.generation && generation === presentation.surfaceGeneration) {
        presentation.armDeadline(generation);
        presentation.scheduleSurfaceRelease(generation);
      }
      return;
    }
    this.clearLayout();
    this.render.publish({
      pageTurnOffsetX: 0,
      pageTurnDirection: { value: undefined },
      pageTurnInputOwned: false,
      pageTurnSettlementActive: false,
      pageTurnPresentationWidth: 0,
    });
    this.prepared.releaseCommit();
    presentation.motion = undefined;
    presentation.awaitingSlots = false;
    this.effects.bookmark().clearPageTurnPreview();
    presentation.recoverIfIdle();
    this.effects.flushDeferredChrome();
    this.turn.input.retryRapid();
    this.resumeAndDrain();
    this.rearmAutomaticAfterRollback();
    if (!this.turn.usesBookTurnSimulation()) presentation.phase = 'idle';
    // TERMINAL_RELEASED refreshes the texture after ArkUI restored the page.
  }

  finishPresentation(generation: number): void {
    if (generation !== this.pageTurn.generation) return;
    this.nativeSlideToken += 1;
    this.clearNativeSlideTimer();
    this.turn.finishPerformance('committed');
    this.turn.setAutomaticStart(undefined);
    this.clearOrigin();
    this.prepared.releaseCommit();
    this.prepared.cancelDeadline();
    this.clearLayout();
    const presentation = this.turn.presentation;
    presentation.motion = undefined;
    this.render.publish({
      pageTurnOffsetX: 0,
      pageTurnDirection: { value: undefined },
      pageTurnSettlementActive: false,
      pageTurnPresentationWidth: 0,
      pageTurnInputOwned: false,
    });
    presentation.awaitingSlots = false;
    presentation.recoverIfIdle();
    this.effects.flushDeferredChrome();
    this.pageTurn.completeRapid();
    this.resumeAndDrain();
    if (!this.turn.usesBookTurnSimulation()) presentation.phase = 'idle';
  }

  private rearmAutomaticAfterRollback(): void {
    if (!this.scene.active(this.scene.lifecycle())) return;
    const automatic = this.effects.automatic();
    if (automatic.status === 'running' && !automatic.awaitingPageCommit) this.effects.armAutomaticTimer();
  }

  private resumeAndDrain(): void {
    this.resumeDeferred();
    this.turn.input.drain();
    this.effects.resumeAutomaticTurn();
    this.effects.resumeSpeechFollow();
    this.turn.preparation.drain();
  }

  resumeDeferred(): void {
    const work = this.pageTurn.takeDeferredWork(this.render.projection().pageTurnSettlementActive, this.scene.mounted());
    if (work === undefined) return;
    const minimum = this.deferred.controlMinimum();
    this.deferred.clearControlMinimum();
    if (work.exit) {
      this.deferred.exit();
      return;
    }
    const lifecycle = this.scene.lifecycle();
    switch (this.pageTurn.deferredChapterAction(work)) {
      case 'requested':
        this.deferred.requestedChapterChanged();
        break;
      case 'selected':
        if (work.selection !== undefined) this.deferred.selectChapter(work.selection);
        break;
      case 'replace':
        this.deferred.reloadReplacement(lifecycle, this.scene.identity().bookId);
        break;
      case 'projection':
        this.deferred.reloadProjection(lifecycle, work.projectionChapter);
        break;
    }
    if (work.appearance !== undefined) this.deferred.appearance(work.appearance);
    if (work.viewport !== undefined && work.viewport.width > 0 && work.viewport.height > 0) {
      this.deferred.viewport(work.viewport.width, work.viewport.height, lifecycle);
    }
    if (work.windowReflow) this.deferred.reflowWindow();
    if (work.windowSettings !== undefined) this.deferred.windowSettings(work.windowSettings);
    if (minimum !== undefined) this.deferred.admitControlMinimum(minimum);
  }

  clearDeferred(): void {
    this.pageTurn.clearDeferredWork();
    this.deferred.clearControlMinimum();
  }
}
