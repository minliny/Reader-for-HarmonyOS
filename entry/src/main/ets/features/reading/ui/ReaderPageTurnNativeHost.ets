import { ComponentContent } from '@kit.ArkUI';
import type { BusinessError } from '@kit.BasicServicesKit';
import { image } from '@kit.ImageKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import type {
  ReaderPageTurnNativeEvent,
  ReaderPageTurnFrameEvidence,
  ReaderPageTurnNativeEvidence,
  ReaderPageTurnPresentationPhase,
} from '../application/ReadingPageTurnCoordinator';
import {
  BOOK_TURN_EVENT_FRAME_PRESENTED,
  BOOK_TURN_EVENT_RENDER_FAILURE,
  BOOK_TURN_EVENT_ROLLBACK_COMPLETE,
  BOOK_TURN_EVENT_SLOTS_COMMITTED,
  BOOK_TURN_EVENT_SURFACE_LOST,
  BOOK_TURN_EVENT_SURFACE_READY,
  BOOK_TURN_EVENT_TERMINAL_RELEASED,
  BOOK_TURN_EVENT_TEXTURE_READY,
  BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT,
  BookTurnPresentationSession,
  BookTurnNativeEvent,
} from './BookTurnPresentationSession';
import {
  BOOK_TURN_TEXTURE_CURRENT, BookTurnTextureCapture, bookTurnTextureSnapshotScale, captureDecodedBookTurnBitmap,
  type BookTurnTexturePlan, type BookTurnTextureSlot, type BookTurnTextureStep,
} from './BookTurnTextureCapture';
import { readerNativeHighlightValues, type ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import {
  type ReaderPageGesturePhase,
  type ReaderPageTurnDirection,
  cancelReaderPagePan,
  type ReaderPageGestureState,
} from './ReaderPageGestureState';
import { ReaderPageTurnRenderPage, type ReaderPageTurnSlot } from './ReaderPageTurnStage';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import { type ReadingSurfacePageFragment, ReadingSurface } from './ReadingSurface';
import type { UIContext } from '@ohos.arkui.UIContext';
import type { BookTurnMotionState } from './BookTurnMotionState';
import type { ReaderPreparedPageSettlement } from '../application/ReaderPreparedPageSettlement';
import type { ReadingPageTurnRenderSnapshot, ReadingPageTurnRenderUpdate } from './ReadingRenderSnapshots';

export const READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID = 'reader-book-turn-current-page';

function readerPageTurnNativeEvent(event: number): ReaderPageTurnNativeEvent | undefined {
  switch (event) {
    case BOOK_TURN_EVENT_SURFACE_READY: return 'surfaceReady';
    case BOOK_TURN_EVENT_TEXTURE_READY: return 'textureReady';
    case BOOK_TURN_EVENT_FRAME_PRESENTED: return 'framePresented';
    case BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT: return 'commitEndpoint';
    case BOOK_TURN_EVENT_ROLLBACK_COMPLETE: return 'rollbackComplete';
    case BOOK_TURN_EVENT_SLOTS_COMMITTED: return 'slotsCommitted';
    case BOOK_TURN_EVENT_TERMINAL_RELEASED: return 'terminalReleased';
    case BOOK_TURN_EVENT_SURFACE_LOST:
    case BOOK_TURN_EVENT_RENDER_FAILURE: return 'surfaceFailed';
    default: return undefined;
  }
}

export class ReaderPageTurnTextureGate {
  readonly mounted: boolean;
  readonly launchBlocked: boolean;
  readonly simulation: boolean;
  readonly controlVisible: boolean;
  readonly runtimeFailed: boolean;
  readonly exitRequested: boolean;
  readonly ready: boolean;
  readonly preparing: boolean;
  readonly inputPhase: ReaderPageGesturePhase;
  readonly generation: number;
  readonly contentRevision: number;

  constructor(
    mounted: boolean,
    launchBlocked: boolean,
    simulation: boolean,
    controlVisible: boolean,
    runtimeFailed: boolean,
    exitRequested: boolean,
    ready: boolean,
    preparing: boolean,
    inputPhase: ReaderPageGesturePhase,
    generation: number,
    contentRevision: number,
  ) {
    this.mounted = mounted;
    this.launchBlocked = launchBlocked;
    this.simulation = simulation;
    this.controlVisible = controlVisible;
    this.runtimeFailed = runtimeFailed;
    this.exitRequested = exitRequested;
    this.ready = ready;
    this.preparing = preparing;
    this.inputPhase = inputPhase;
    this.generation = generation;
    this.contentRevision = contentRevision;
  }
}

export class ReaderPageTurnTextureGeometry {
  readonly width: number;
  readonly height: number;
  readonly slot: ReaderPageTurnSlot;

  constructor(
    width: number,
    height: number,
    slot: ReaderPageTurnSlot,
  ) {
    this.width = width;
    this.height = height;
    this.slot = slot;
  }
}

/** Owns the bounded native offscreen tree and the serialized snapshot lease.
 * The same live presentation session still owns the XComponent and native texture slots. */
export class ReaderPageTurnNativeHost {
  private readonly capture: BookTurnTextureCapture<ReaderPageTurnRenderPage, image.PixelMap>;
  private content: ComponentContent<BookTurnTextureBuildInput> | undefined = undefined;
  private buildPage: ReaderPageTurnRenderPage | undefined = undefined;
  private highlightIdentity: string = '';
  private highlightValues: number[] = [];
  preferredDirection: ReaderPageTurnDirection = 'next';

  private readonly session: BookTurnPresentationSession;
  private readonly context: () => UIContext;
  private readonly gate: () => ReaderPageTurnTextureGate;
  private readonly geometry: () => ReaderPageTurnTextureGeometry;
  private readonly layout: () => ReaderReadingLayoutSnapshot;
  private readonly appearance: () => ReaderAppearanceSnapshot;
  private readonly current: () => ReaderPageTurnRenderPage;
  private readonly adjacent: (direction: ReaderPageTurnDirection) => ReaderPageTurnRenderPage | undefined;
  private readonly onCaptureFailure: () => void;

  constructor(
    session: BookTurnPresentationSession,
    context: () => UIContext,
    gate: () => ReaderPageTurnTextureGate,
    geometry: () => ReaderPageTurnTextureGeometry,
    layout: () => ReaderReadingLayoutSnapshot,
    appearance: () => ReaderAppearanceSnapshot,
    current: () => ReaderPageTurnRenderPage,
    adjacent: (direction: ReaderPageTurnDirection) => ReaderPageTurnRenderPage | undefined,
    onCaptureFailure: () => void,
  ) {
    this.session = session;
    this.context = context;
    this.gate = gate;
    this.geometry = geometry;
    this.layout = layout;
    this.appearance = appearance;
    this.current = current;
    this.adjacent = adjacent;
    this.onCaptureFailure = onCaptureFailure;
    this.capture = new BookTurnTextureCapture<ReaderPageTurnRenderPage, image.PixelMap>({
      postFrame: (callback: () => void): void => this.context().postFrameCallback(new ReaderUIFrameCallback(callback)),
      mounted: (): boolean => this.gate().mounted,
      plan: (): BookTurnTexturePlan<ReaderPageTurnRenderPage> | undefined => this.plan(),
      preferredDirection: (): ReaderPageTurnDirection => this.preferredDirection,
      pageGeneration: (): number => this.gate().generation,
      allows: (step: BookTurnTextureStep): boolean => this.allows(step),
      snapshot: (slot: BookTurnTextureSlot, page: ReaderPageTurnRenderPage, retained: boolean, mayDecode: () => boolean):
        Promise<image.PixelMap | undefined> | undefined => this.snapshot(slot, page, retained, mayDecode),
      captureFailed: (slot: BookTurnTextureSlot, generation: number, message: string): void =>
        this.captureFailed(slot, generation, message),
      release: (bitmap: image.PixelMap): void => { bitmap.release(); },
    }, session);
  }

  updateHighlights(identity: string, rects: ReaderDynamicHighlightRect[]): void {
    const bounds = this.geometry();
    this.highlightIdentity = identity;
    this.highlightValues = readerNativeHighlightValues(rects, bounds.width, bounds.height);
    this.session.setDynamicHighlights(identity, this.highlightValues);
  }

  replayHighlights(): void {
    if (this.highlightIdentity.length > 0) this.session.setDynamicHighlights(this.highlightIdentity, this.highlightValues);
  }

  schedule(): void {
    const gate = this.gate();
    if (gate.mounted && gate.simulation && !gate.launchBlocked) this.capture.schedule();
  }

  invalidate(resident?: boolean): void { this.capture.invalidate(resident); }

  replaceSurface(): void { this.capture.replaceSurface(); }

  refresh(): Promise<void> { return this.capture.refresh(); }

  releaseContent(): void {
    const content = this.content;
    this.content = undefined;
    this.buildPage = undefined;
    if (content !== undefined) this.capture.disposeAfterRefresh((): void => content.dispose());
  }

  private plan(): BookTurnTexturePlan<ReaderPageTurnRenderPage> | undefined {
    const gate = this.gate();
    if (!gate.mounted || gate.launchBlocked || !gate.simulation || gate.controlVisible || gate.runtimeFailed ||
      !this.session.isReady() || !gate.ready || gate.preparing || gate.inputPhase !== 'idle') return undefined;
    const current = this.current();
    // Snapshot paint readiness cannot acknowledge a pending parent revision.
    if (gate.contentRevision !== current.renderRevision) return undefined;
    return { current, previous: this.adjacent('previous'), next: this.adjacent('next') };
  }

  private allows(step: BookTurnTextureStep): boolean {
    const gate = this.gate();
    if (!gate.mounted) return false;
    switch (step) {
      case 'snapshot':
      case 'upload':
        return !gate.launchBlocked && gate.simulation && !gate.controlVisible &&
          !gate.runtimeFailed && gate.ready && gate.inputPhase === 'idle';
      case 'decode':
        return gate.simulation && !gate.controlVisible && gate.ready && gate.inputPhase === 'idle' && !gate.runtimeFailed;
      case 'before-upload':
        return gate.simulation && !gate.controlVisible && gate.inputPhase === 'idle';
      case 'retain':
        return !gate.exitRequested && gate.simulation && !gate.runtimeFailed;
    }
  }

  private snapshot(slot: BookTurnTextureSlot, page: ReaderPageTurnRenderPage,
    retained: boolean, mayDecode: () => boolean): Promise<image.PixelMap | undefined> | undefined {
    const uiContext = this.context();
    const snapshot = uiContext.getComponentSnapshot();
    const hasBodyImages = page.fragments.some((fragment: ReadingSurfacePageFragment): boolean =>
      (fragment.fileUri?.length ?? 0) > 0 || fragment.imageSource !== undefined);
    if (retained) return undefined;
    const bounds = this.geometry();
    if (slot === BOOK_TURN_TEXTURE_CURRENT && !hasBodyImages) {
      // The mounted physical slot may supply only the current text-only page.
      return snapshot.get(`${READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID}-${bounds.slot}`, {
        scale: this.scale(), waitUntilRenderFinished: true,
      });
    }
    // Keep one offscreen tree. Checked capture verifies its decoded images.
    const input: BookTurnTextureBuildInput = {
      page, viewportWidth: bounds.width, viewportHeight: bounds.height, layout: this.layout(),
      appearance: page.appearance ?? this.appearance(),
      fragmentsProvider: (): ReadingSurfacePageFragment[] => this.buildPage?.fragments ?? [],
    };
    this.buildPage = page;
    let content = this.content;
    if (content === undefined) {
      content = new ComponentContent<BookTurnTextureBuildInput>(uiContext, wrapBuilder(BookTurnTextureBuilder), input);
      this.content = content;
    } else content.update(input);
    const captureContent = content;
    return captureDecodedBookTurnBitmap<image.PixelMap>(
      (delay: number): Promise<image.PixelMap> => this.context().getComponentSnapshot().createFromComponent(
        captureContent, delay, true, { scale: this.scale(), waitUntilRenderFinished: true }),
      mayDecode, (error: Error): boolean => (error as BusinessError).code === 160001);
  }

  private captureFailed(slot: BookTurnTextureSlot, generation: number, message: string): void {
    hilog.error(0x5244, 'Reader', '%{private}s', `ReadingExperience book-turn texture failed slot=${slot}: ${message}`);
    const gate = this.gate();
    if (this.capture.isCurrent(generation) && gate.mounted && gate.simulation) this.onCaptureFailure();
  }

  private scale(): number {
    const context = this.context();
    const bounds = this.geometry();
    return bookTurnTextureSnapshotScale(context.vp2px(bounds.width), context.vp2px(bounds.height));
  }
}

interface ReaderPageTurnNativePolicy {
  generation: number;
  animationFinished: boolean;
  gesture: ReaderPageGestureState;
  nativeEvent(event: ReaderPageTurnNativeEvent, generation: number, evidence: ReaderPageTurnNativeEvidence): ReaderPageTurnNativeEvent | undefined;
  confirmFrame(generation: number, evidence: ReaderPageTurnFrameEvidence): boolean;
  canScheduleFrame(generation: number, evidence: ReaderPageTurnFrameEvidence): boolean;
  recordVisualEndpoint(generation: number, lifecycle: number): void;
}

export interface ReaderPageTurnPresentationView {
  readonly mounted: () => boolean;
  readonly exiting: () => boolean;
  readonly lifecycle: () => number;
  readonly surfaceMounted: () => boolean;
  readonly simulation: () => boolean;
  readonly inputPhase: () => 'idle' | 'tracking' | 'dragging' | 'settling';
  readonly viewportWidth: () => number;
  readonly viewportHeight: () => number;
  readonly reduceMotion: () => boolean;
  readonly textureIdentity: () => string;
  readonly projection: () => ReadingPageTurnRenderSnapshot;
  readonly publish: (update: ReadingPageTurnRenderUpdate) => void;
  readonly context: () => UIContext;
  readonly errorMessage: (error: Error) => string;
}

export interface ReaderPageTurnPresentationEffects {
  readonly textureReady: () => void;
  readonly framePresented: (event: BookTurnNativeEvent) => void;
  readonly finishCommit: (generation: number) => void;
  readonly finishRollback: (generation: number) => void;
  readonly finishSuccessfulPresentation: (generation: number) => void;
  readonly automaticStartPending: () => boolean;
  readonly clearAutomaticStart: () => void;
  readonly cancelAutomaticStart: () => void;
  readonly animateRollback: () => void;
  readonly onPresentationReady: () => void;
  readonly handoffPendingProgress: () => void;
  readonly releaseRecoveryInput: () => void;
}

/** Owns the resident ArkUI/native slot admission, fallback and terminal
 * release. Native generations and ArkUI ready/scheduled revisions each keep
 * a separate lease; a durable commit alone cannot release a display slot. */
export class ReaderPageTurnPresentation<TPrepared> {
  readonly session: BookTurnPresentationSession;
  readonly texture: ReaderPageTurnNativeHost;
  motion: BookTurnMotionState | undefined = undefined;
  phase: ReaderPageTurnPresentationPhase = 'idle';
  surfaceGeneration: number = 0;
  scheduledRevision: number = -1;
  readyRevision: number = -1;
  staticFallbackPending: boolean = false;
  surfaceRecoveryPending: boolean = false;
  awaitingSlots: boolean = false;
  private readonly policy: ReaderPageTurnNativePolicy;
  private readonly prepared: ReaderPreparedPageSettlement<TPrepared>;
  private readonly view: ReaderPageTurnPresentationView;
  private readonly effects: ReaderPageTurnPresentationEffects;
  private readonly nativeTurnEvidence: ReaderPageTurnNativeEvidence;

  constructor(componentId: string, policy: ReaderPageTurnNativePolicy, prepared: ReaderPreparedPageSettlement<TPrepared>,
    texture: (session: BookTurnPresentationSession) => ReaderPageTurnNativeHost,
    view: ReaderPageTurnPresentationView, effects: ReaderPageTurnPresentationEffects) {
    this.policy = policy;
    this.prepared = prepared;
    this.view = view;
    this.effects = effects;
    this.session = new BookTurnPresentationSession(componentId);
    this.texture = texture(this.session);
    this.nativeTurnEvidence = {
      mounted: (): boolean => this.view.mounted(),
      surfaceMounted: (): boolean => this.view.surfaceMounted(),
      simulation: (): boolean => this.view.simulation(),
      active: (): boolean => this.view.projection().pageTurnSettlementActive,
      surfaceGeneration: (): number => this.surfaceGeneration,
      automaticStartPending: (): boolean => this.effects.automaticStartPending(),
      awaitingSlots: (): boolean => this.awaitingSlots,
      phase: (): ReaderPageTurnPresentationPhase => this.phase,
    };
  }

  updateHighlights(identity: string, rects: ReaderDynamicHighlightRect[]): void {
    if (!this.view.mounted() || !this.view.simulation() || identity !== this.view.textureIdentity()) return;
    try {
      this.texture.updateHighlights(identity, rects);
    } catch (error) {
      hilog.error(0x5244, 'Reader', '%{private}s', this.view.errorMessage(error as Error));
      this.fail();
    }
  }

  surfaceLoaded(): void {
    if (!this.view.mounted() || !this.view.simulation()) return;
    this.session.configure(this.view.viewportWidth(), this.view.viewportHeight());
    this.texture.schedule();
  }

  onNativeEvent(event: BookTurnNativeEvent): void {
    const kind = readerPageTurnNativeEvent(event.event);
    if (kind === undefined) return;
    switch (this.policy.nativeEvent(kind, event.generation, this.nativeTurnEvidence)) {
      case 'surfaceReady':
        this.texture.replaceSurface();
        this.surfaceRecoveryPending = true;
        // READY can replace a generation whose old LOST was discarded at the JS queue boundary.
        if (this.view.projection().pageTurnSettlementActive || this.motion !== undefined) this.fail(true);
        this.recoverIfIdle();
        return;
      case 'textureReady':
        this.texture.replayHighlights();
        this.view.publish({ pageTurnReadinessRevision: this.view.projection().pageTurnReadinessRevision + 1 });
        this.effects.textureReady();
        return;
      case 'framePresented':
        // Hide the previous EGL buffer until the accepted generation draws.
        this.view.publish({ bookTurnSurfaceOpacity: 1 });
        this.effects.framePresented(event);
        return;
      case 'commitEndpoint':
        this.policy.recordVisualEndpoint(event.generation, this.view.lifecycle());
        this.effects.finishCommit(event.generation);
        return;
      case 'rollbackComplete':
        this.effects.finishRollback(event.generation);
        return;
      case 'slotsCommitted':
        this.awaitingSlots = false;
        // Re-announce the logical owner after the native barrier. Its earlier watch may have
        // arrived while slots were still pending. The scheduled frame is not a display fence.
        this.view.publish({ pageTurnRenderRevision: this.view.projection().pageTurnRenderRevision + 1 });
        this.scheduleSurfaceRelease(event.generation);
        return;
      case 'terminalReleased':
        this.phase = 'released';
        if (this.prepared.commitSucceeded) this.effects.finishSuccessfulPresentation(event.generation);
        else this.effects.finishRollback(event.generation);
        this.phase = 'idle';
        this.texture.schedule();
        return;
      case 'surfaceFailed':
        // A deliberate simulation teardown was discarded at event admission.
        this.fail();
        return;
    }
  }

  recoverIfIdle(): void {
    if (!this.surfaceRecoveryPending || !this.view.mounted() || this.view.exiting() ||
      !this.view.surfaceMounted() || this.view.projection().pageTurnSettlementActive || this.motion !== undefined) return;
    this.surfaceRecoveryPending = false;
    this.view.publish({ bookTurnRuntimeFailed: false });
    this.awaitingSlots = false;
    this.view.publish({ bookTurnSurfaceOpacity: 0 });
    this.phase = 'idle';
    this.session.configure(this.view.viewportWidth(), this.view.viewportHeight());
    this.texture.schedule();
  }

  fail(recoverWhenIdle: boolean = false): void {
    this.effects.clearAutomaticStart();
    this.surfaceRecoveryPending = recoverWhenIdle;
    this.view.publish({ bookTurnRuntimeFailed: true });
    this.view.publish({ bookTurnSurfaceOpacity: 0 });
    this.session.clearCapturedTextures();
    // Once the visual endpoint has been reported, the Core transaction owns
    // the result. Keep that atomic decision and reveal the static admitted
    // page when it finishes; before the endpoint no progress write has begun.
    if (this.policy.animationFinished && this.prepared.commitStarted) {
      // Once the authoritative page is promoted, lost Native slots have no
      // remaining decision to make. Do not retry their old generation forever.
      if (this.prepared.commitFinished && this.prepared.commitSucceeded && this.prepared.prepared === undefined) {
        this.requestStaticFallback(this.policy.generation);
      }
      return;
    }
    this.prepared.discardDestination();
    this.prepared.releaseCommit();
    this.prepared.clearResult();
    if (!this.view.projection().pageTurnSettlementActive && this.motion === undefined &&
      this.policy.gesture.phase !== 'dragging' && this.policy.gesture.phase !== 'settling') return;
    const generation = this.motion?.generation ?? this.policy.generation;
    this.policy.generation = generation;
    if (this.policy.gesture.phase === 'tracking' || this.policy.gesture.phase === 'dragging') {
      this.policy.gesture = cancelReaderPagePan(this.policy.gesture);
    }
    this.effects.finishRollback(generation);
  }

  armDeadline(generation: number): void {
    this.prepared.armDeadline((): void => this.recoverDeadline(generation));
  }

  private recoverDeadline(generation: number): void {
    if (!this.view.projection().pageTurnSettlementActive || this.policy.generation !== generation) return;
    if (this.effects.automaticStartPending()) {
      this.effects.cancelAutomaticStart();
      return;
    }
    hilog.warn(0x5244, 'Reader', 'Page turn settlement deadline fired; converging generation %{public}d', generation);
    const action = this.prepared.deadlineAction({
      terminalReleased: (): boolean => this.session.completedTerminalGeneration() === generation,
      awaitingSlots: (): boolean => this.awaitingSlots,
      slotsCommitted: (): boolean => this.session.committedSlotsGeneration() === generation,
      phase: (): string => this.phase,
    });
    switch (action) {
      case 'terminal-ack':
        this.onNativeEvent(new BookTurnNativeEvent(BOOK_TURN_EVENT_TERMINAL_RELEASED, generation, 0));
        return;
      case 'slots-ack':
        this.onNativeEvent(new BookTurnNativeEvent(BOOK_TURN_EVENT_SLOTS_COMMITTED, generation, 0));
        this.armDeadline(generation);
        return;
      case 'cleanup-surface':
        this.session.releaseTerminalFrame(generation);
        this.session.clearSurface(generation);
        this.requestStaticFallback(generation);
        return;
      case 'fallback':
        this.requestStaticFallback(generation);
        return;
      case 'handoff-unknown': {
        const prepared = this.prepared.prepared;
        if (prepared !== undefined) this.prepared.handoffUnknown(prepared, this.view.lifecycle(), generation);
        return;
      }
      case 'finish-receipt':
        this.policy.animationFinished = true;
        this.effects.finishCommit(generation);
        return;
      case 'rollback':
        this.prepared.discardDestination();
        this.prepared.releaseCommit();
        this.effects.animateRollback();
        return;
      case 'finish-rollback':
        this.effects.finishRollback(generation);
        return;
    }
  }

  private frameEvidence(): ReaderPageTurnFrameEvidence {
    return {
      active: this.view.mounted() && !this.view.exiting(), simulation: this.view.simulation(),
      surfaceGeneration: this.surfaceGeneration, awaitingSlots: this.awaitingSlots,
      expectedRevision: this.view.projection().pageTurnRenderRevision, readyRevision: this.readyRevision,
      scheduledRevision: this.scheduledRevision, phase: this.phase,
    };
  }

  private confirmPresented(settlementGeneration: number): void {
    if (!this.policy.confirmFrame(settlementGeneration, this.frameEvidence())) return;
    this.phase = 'arkuiPresented';
    // Hide through opacity without rebuilding the XComponent or submitting
    // a transparent Native buffer. Release follows a scheduled frame callback;
    // an actual display acknowledgement is not available here.
    this.view.publish({ bookTurnSurfaceOpacity: 0 });
    this.phase = 'surfaceHidden';
    const generation = this.surfaceGeneration;
    this.view.context().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (!this.view.mounted() || this.view.exiting() || generation !== this.surfaceGeneration ||
        this.view.projection().bookTurnSurfaceOpacity !== 0) return;
      // Queue release and clear together; the native render thread processes
      // them in order, and its generation gate accepts clear while release is
      // still queued. No visible transparent swap is submitted.
      if (this.session.releaseTerminalFrame(settlementGeneration)) {
        this.session.clearSurface(settlementGeneration);
      }
    }));
  }

  onFrameScheduled(revision: number): void {
    if (!this.view.mounted() || this.view.exiting() || !this.view.simulation() ||
      revision !== this.view.projection().pageTurnRenderRevision) return;
    if (this.scheduledRevision !== revision) {
      this.scheduledRevision = revision;
      if (this.view.inputPhase() === 'idle') this.texture.schedule();
    }
    if (this.awaitingSlots || (this.phase !== 'logicalPromoted' &&
      this.phase !== 'rollback')) return;
    this.confirmPresented(this.policy.generation);
  }

  scheduleSurfaceRelease(settlementGeneration: number): void {
    if (!this.policy.canScheduleFrame(settlementGeneration, this.frameEvidence())) return;
    // The resident target's exact revision and its scheduling acknowledgement
    // are both required. Elapsed frames never stand in for content admission.
    this.view.context().postFrameCallback(new ReaderUIFrameCallback((): void => {
      this.confirmPresented(settlementGeneration);
    }));
  }

  onContentReady(revision: number): void {
    if (!this.view.mounted() || this.view.exiting() || revision !== this.view.projection().pageTurnRenderRevision) return;
    this.readyRevision = revision;
    const lifecycle = this.view.lifecycle();
    void Promise.resolve().then((): void => {
      if (!this.view.mounted() || this.view.exiting() || lifecycle !== this.view.lifecycle() || revision !== this.view.projection().pageTurnRenderRevision) return;
      this.effects.onPresentationReady();
      if (this.staticFallbackPending) this.completeStaticFallback(this.policy.generation);
    });
  }

  requestStaticFallback(generation: number): void {
    if (!this.view.mounted() || this.view.exiting() || !this.view.projection().pageTurnSettlementActive ||
      generation !== this.policy.generation) return;
    this.staticFallbackPending = true;
    if (this.completeStaticFallback(generation)) return;
    // Rebuild the existing admitted page using the ordinary 2D stage. An
    // absent native/ArkUI callback must not retain the whole input owner.
    this.effects.handoffPendingProgress();
    this.effects.releaseRecoveryInput();
  }

  completeStaticFallback(generation: number): boolean {
    if (!this.view.mounted() || this.view.exiting() || !this.view.projection().pageTurnSettlementActive || !this.staticFallbackPending ||
      generation !== this.policy.generation ||
      generation !== this.surfaceGeneration ||
      this.readyRevision !== this.view.projection().pageTurnRenderRevision ||
      this.prepared.prepared !== undefined) return false;
    this.staticFallbackPending = false;
    if (!this.view.reduceMotion()) this.view.publish({ bookTurnRuntimeFailed: true });
    this.view.publish({ bookTurnSurfaceOpacity: 0 });
    this.awaitingSlots = false;
    this.session.clearCapturedTextures();
    // No transparent swap. Best-effort cleanup remains generation/epoch gated;
    // UI ownership no longer depends on a lost native completion notification.
    this.session.releaseTerminalFrame(generation);
    this.session.clearSurface(generation);
    this.phase = 'released';
    if (this.prepared.commitSucceeded) this.effects.finishSuccessfulPresentation(generation);
    else this.effects.finishRollback(generation);
    this.phase = 'idle';
    return true;
  }
}

/**
 * Immutable input for one offscreen page raster.
 *
 * Dynamic TTS/Auto Page highlights, selection UI and the session capsule are
 * deliberately absent. They remain live ArkUI overlays and can never be
 * frozen into a page texture that is reused by the native renderer.
 */
interface BookTurnTextureBuildInput {
  readonly page: ReaderPageTurnRenderPage;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly layout: ReaderReadingLayoutSnapshot;
  readonly appearance: ReaderAppearanceSnapshot;
  readonly fragmentsProvider: () => ReadingSurfacePageFragment[];
}

/** A bounded offscreen tree updated only in the serialized idle snapshot lane. */
@Builder
function BookTurnTextureBuilder(input: BookTurnTextureBuildInput) {
  Stack({ alignContent: Alignment.TopStart }) {
    ReadingSurface({
      snapshotSynchronousImages: true,
      reuseSharedParagraphResources: false,
      chapterTitle: input.page.chapterTitle,
      showChapterTitle: input.page.showChapterTitle,
      pageFragments: input.page.fragments,
      contentRevision: input.page.renderRevision,
      fragmentsProvider: input.fragmentsProvider,
      layout: input.layout,
      appearance: input.appearance,
      facingChapter: input.page.facingChapter,
      bookmark: input.page.bookmark,
      bottomJustifyGap: input.page.bottomJustifyGap,
      chromeTopStartText: input.page.chromeTopStartText,
      chromeTopEndText: input.page.chromeTopEndText,
      chromeBatteryPercent: input.page.chromeBatteryPercent,
      chromeBottomStartText: input.page.chromeBottomStartText,
      chromeBottomEndText: input.page.chromeBottomEndText,
      chromeSessionVisible: false,
      chromeSessionWidth: 0,
      chromeSessionHeight: 0,
    });
  }
  .width(input.viewportWidth)
  .height(input.viewportHeight)
  .clip(true);
}
