import { ComponentContent } from '@kit.ArkUI';
import type { BusinessError } from '@kit.BasicServicesKit';
import { image } from '@kit.ImageKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { UIContext } from '@ohos.arkui.UIContext';
import bookTurnNative from 'libreader_bookturn_napi.so';
import { observeReaderMemoryTrim } from '../../../app/ReaderMemoryTrim';
import type { ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import type { ReaderPreparedPageSettlement } from '../application/ReaderPreparedPageSettlement';
import type {
  ReaderPageTurnFrameEvidence,
  ReaderPageTurnNativeEvent,
  ReaderPageTurnNativeEvidence,
  ReaderPageTurnPresentationPhase,
} from '../application/ReadingPageTurnCoordinator';
import {
  BOOK_TURN_TEXTURE_CURRENT,
  BOOK_TURN_TEXTURE_NEXT,
  BOOK_TURN_TEXTURE_PREVIOUS,
  BookTurnTextureCapture,
  bookTurnTextureSnapshotScale,
  captureDecodedBookTurnBitmap,
  type BookTurnTextureCache,
  type BookTurnTexturePlan,
  type BookTurnTextureSlot,
  type BookTurnTextureStep,
} from './BookTurnTextureCapture';
import { readerHighlightValuesEqual, readerNativeHighlightValues, type ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import {
  cancelReaderPagePan,
  type ReaderPageGesturePhase,
  type ReaderPageGestureState,
  type ReaderPageTurnDirection,
} from './ReaderPageGestureState';
import { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import { ReadingSurface, type ReadingSurfacePageFragment } from './ReadingSurface';
import type { ReadingPageTurnState } from './ReadingRenderState';

export { BOOK_TURN_TEXTURE_CURRENT, BOOK_TURN_TEXTURE_NEXT, BOOK_TURN_TEXTURE_PREVIOUS };
export type { BookTurnTextureSlot };

export const READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID = 'reader-book-turn-current-page';

export const BOOK_TURN_PROFILE_MANUAL = 0;
export const BOOK_TURN_PROFILE_RAPID = 1;
export const BOOK_TURN_PROFILE_AUTOMATIC = 2;

export const BOOK_TURN_EVENT_SURFACE_READY = 1;
export const BOOK_TURN_EVENT_TEXTURE_READY = 2;
export const BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT = 3;
export const BOOK_TURN_EVENT_ROLLBACK_COMPLETE = 4;
export const BOOK_TURN_EVENT_SURFACE_LOST = 5;
export const BOOK_TURN_EVENT_RENDER_FAILURE = 6;
export const BOOK_TURN_EVENT_SLOTS_COMMITTED = 7;
export const BOOK_TURN_EVENT_TERMINAL_RELEASED = 8;
export const BOOK_TURN_EVENT_FRAME_PRESENTED = 9;

export interface BookTurnRegrabFrame {
  generation: number;
  edgeX: number;
  edgeY: number;
  theta: number;
}

export interface BookTurnInput {
  generation: number;
  direction: ReaderPageTurnDirection;
  verticalPrevious: boolean;
  viewportWidth: number;
  viewportHeight: number;
  startX: number;
  startY: number;
  pointerX: number;
  pointerY: number;
  eventTimeMs: number;
}

/** Presentation-only mailbox record created after shared input grants ownership. */
export interface BookTurnMotionState extends BookTurnInput {
  active: boolean;
}

export function beginBookTurnMotion(
  generation: number,
  direction: ReaderPageTurnDirection,
  verticalPrevious: boolean,
  viewportWidth: number,
  viewportHeight: number,
  startX: number,
  startY: number,
  pointerX: number,
  pointerY: number,
  eventTimeMs: number,
): BookTurnMotionState {
  const width = finitePositive(viewportWidth);
  const height = finitePositive(viewportHeight);
  const sourceX = direction === 'next' ? width : 0;
  const normalizedStartX = finiteCoordinate(startX, sourceX);
  const normalizedStartY = finiteCoordinate(startY, 0);
  const state: BookTurnMotionState = {
    active: true,
    generation,
    direction,
    verticalPrevious,
    viewportWidth: width,
    viewportHeight: height,
    startX: normalizedStartX,
    startY: normalizedStartY,
    pointerX: 0,
    pointerY: 0,
    eventTimeMs: 0,
  };
  return updateBookTurnMotionInPlace(
    state,
    finiteCoordinate(pointerX, normalizedStartX),
    finiteCoordinate(pointerY, normalizedStartY),
    finiteTime(eventTimeMs),
  );
}

/** Consume the newest physical sample directly; no EMA, spring, or replay queue. */
export function updateBookTurnMotionInPlace(
  state: BookTurnMotionState,
  pointerX: number,
  pointerY: number,
  eventTimeMs: number,
): BookTurnMotionState {
  if (!state.active || state.viewportWidth <= 0 || state.viewportHeight <= 0 ||
    !Number.isFinite(pointerX) || !Number.isFinite(pointerY)) {
    return state;
  }
  state.pointerX = pointerX;
  state.pointerY = pointerY;
  state.eventTimeMs = finiteTime(eventTimeMs, state.eventTimeMs);
  return state;
}

export function stopBookTurnMotion(state: BookTurnMotionState): BookTurnMotionState {
  state.active = false;
  return state;
}

export function bookTurnInput(state: BookTurnMotionState): BookTurnInput {
  return state;
}

function finitePositive(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function finiteCoordinate(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function finiteTime(value: number, fallback: number = 0): number {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

interface BookTurnPendingSnapshot {
  identity: string;
  pageGeneration: number;
  pixelMap: image.PixelMap;
}

export class BookTurnNativeEvent {
  event: number;
  generation: number;
  detail: number;

  constructor(event: number, generation: number, detail: number) {
    this.event = event;
    this.generation = generation;
    this.detail = detail;
  }
}

function nativeDirection(direction: ReaderPageTurnDirection): number {
  return direction === 'next' ? -1 : 1;
}

/** Presentation-only native NAPI bridge for textures, input, and surface barriers. */
export class BookTurnPresentationSession implements BookTurnTextureCache<image.PixelMap> {
  readonly componentId: string;
  private capturedIdentities: string[] = ['', '', ''];
  private pendingSlotGeneration: number = -1;
  private pendingSlotDirection: ReaderPageTurnDirection | undefined = undefined;
  private pendingSnapshot: BookTurnPendingSnapshot | undefined = undefined;
  private stopPendingSnapshotTrim: (() => void) | undefined = undefined;
  private highlightIdentity: string = '';
  private highlightValues: number[] = [];
  private configuredWidth: number = 0;
  private configuredHeight: number = 0;
  private eventListener: ((event: BookTurnNativeEvent) => void) | undefined;
  private ownership: 'active' | 'suspended' | 'released' = 'released';

  constructor(componentId: string) {
    this.componentId = componentId;
  }

  mount(listener: (event: BookTurnNativeEvent) => void): void {
    this.eventListener = listener;
    if (this.ownership === 'active') return;
    if (bookTurnNative.setEventCallback(this.componentId, (event: number, generation: number, detail: number): void => {
      this.onNativeEvent(event, generation, detail);
    })) {
      this.ownership = 'active';
    }
  }

  confirmNativeEvent(event: number, generation: number, detail: number): void {
    this.onNativeEvent(event, generation, detail);
  }

  private onNativeEvent(event: number, generation: number, detail: number): void {
    if (this.ownership !== 'active') return;
    // A new EGL surface has no resident textures; READY must revoke old uploads too.
    if (event === BOOK_TURN_EVENT_SURFACE_READY) this.clearCapturedTextures();
    if (event === BOOK_TURN_EVENT_SURFACE_READY || event === BOOK_TURN_EVENT_SURFACE_LOST ||
      event === BOOK_TURN_EVENT_RENDER_FAILURE) {
      this.highlightIdentity = '';
    }
    if (event === BOOK_TURN_EVENT_SLOTS_COMMITTED && generation === this.pendingSlotGeneration) {
      const direction = this.pendingSlotDirection;
      this.pendingSlotGeneration = -1;
      this.pendingSlotDirection = undefined;
      if (direction === 'next') this.capturedIdentities = [this.capturedIdentities[1], this.capturedIdentities[2], ''];
      else if (direction === 'previous') this.capturedIdentities = ['', this.capturedIdentities[0], this.capturedIdentities[1]];
    }
    this.eventListener?.(new BookTurnNativeEvent(event, generation, detail));
  }

  release(suspend: boolean = false): void {
    if (this.ownership === 'released' || (suspend && this.ownership === 'suspended')) return;
    this.ownership = suspend ? 'suspended' : 'released';
    this.eventListener = undefined;
    this.clearCapturedTextures();
    bookTurnNative.releaseHost(this.componentId, suspend);
  }

  capturedIdentity(slot: BookTurnTextureSlot): string {
    return (this.readyMask() & (1 << slot)) !== 0 ? this.capturedIdentities[slot] : '';
  }

  /** Revokes in-flight upload publication and the retained CPU bitmap together. */
  clearCapturedTextures(): void {
    this.capturedIdentities = ['', '', ''];
    this.pendingSlotGeneration = -1;
    this.pendingSlotDirection = undefined;
    this.releasePendingSnapshot();
  }

  retainPendingSnapshot(identity: string, pageGeneration: number, pixelMap: image.PixelMap): void {
    this.releasePendingSnapshot();
    this.pendingSnapshot = { identity, pageGeneration, pixelMap };
    this.stopPendingSnapshotTrim = observeReaderMemoryTrim((): void => this.releasePendingSnapshot());
  }

  takePendingSnapshot(identity: string, pageGeneration: number): image.PixelMap | undefined {
    const pending = this.pendingSnapshot;
    if (pending === undefined) return undefined;
    if (pending.pageGeneration !== pageGeneration) {
      this.releasePendingSnapshot();
      return undefined;
    }
    if (pending.identity !== identity) return undefined;
    this.pendingSnapshot = undefined;
    this.stopPendingSnapshotTrim?.();
    this.stopPendingSnapshotTrim = undefined;
    return pending.pixelMap;
  }

  releasePendingSnapshot(): void {
    const pending = this.pendingSnapshot;
    this.pendingSnapshot = undefined;
    this.stopPendingSnapshotTrim?.();
    this.stopPendingSnapshotTrim = undefined;
    if (pending !== undefined) {
      try { pending.pixelMap.release(); } catch (_) { /* PixelMap may already be released during teardown. */ }
    }
  }

  setDynamicHighlights(identity: string, values: number[]): boolean {
    if (identity.length > 0 && identity === this.highlightIdentity && readerHighlightValuesEqual(values, this.highlightValues)) {
      return true;
    }
    const accepted: boolean = bookTurnNative.setDynamicHighlights(this.componentId, identity, values);
    if (accepted) {
      this.highlightIdentity = identity;
      this.highlightValues = values.slice();
    }
    return accepted;
  }

  configure(widthVp: number, heightVp: number): boolean {
    if (!bookTurnNative.configure(this.componentId, widthVp, heightVp)) return false;
    if (widthVp !== this.configuredWidth || heightVp !== this.configuredHeight) {
      this.highlightIdentity = '';
      this.configuredWidth = widthVp;
      this.configuredHeight = heightVp;
    }
    return true;
  }

  updateViewport(width: number, height: number): boolean {
    if (this.ownership !== 'active' || width <= 0 || height <= 0 ||
      (width === this.configuredWidth && height === this.configuredHeight)) return false;
    return this.configure(width, height);
  }

  isReady(): boolean { return bookTurnNative.isReady(this.componentId); }
  readyMask(): number { return bookTurnNative.readyMask(this.componentId); }
  canStart(direction: ReaderPageTurnDirection): boolean { return bookTurnNative.canStart(this.componentId, nativeDirection(direction)); }

  async uploadTexture(
    slot: BookTurnTextureSlot,
    pixelMap: image.PixelMap,
    identity: string,
    canPublish: () => boolean,
  ): Promise<boolean> {
    if (!canPublish()) return false;
    const identities = this.capturedIdentities;
    const canUpload = (): boolean => identities === this.capturedIdentities && canPublish();
    const accepted: boolean = await bookTurnNative.uploadTexture(this.componentId, slot, pixelMap, identity, canUpload);
    if (!accepted || !canUpload()) return false;
    this.capturedIdentities[slot] = identity;
    return true;
  }

  updateInput(input: BookTurnInput): boolean {
    return bookTurnNative.updateInput(
      this.componentId, input.generation, nativeDirection(input.direction), input.verticalPrevious,
      input.viewportWidth, input.viewportHeight, input.startX, input.startY,
      input.pointerX, input.pointerY, input.eventTimeMs,
    );
  }

  endGesture(input: BookTurnInput, commit: boolean): boolean {
    return bookTurnNative.endGesture(
      this.componentId, input.generation, nativeDirection(input.direction), input.verticalPrevious,
      input.viewportWidth, input.viewportHeight, input.startX, input.startY,
      input.pointerX, input.pointerY, input.eventTimeMs, commit,
    );
  }

  regrab(input: BookTurnInput, previousGeneration: number): BookTurnRegrabFrame | undefined {
    return bookTurnNative.regrab(
      this.componentId, input.generation, nativeDirection(input.direction), input.verticalPrevious,
      input.viewportWidth, input.viewportHeight, input.startX, input.startY,
      input.pointerX, input.pointerY, input.eventTimeMs, previousGeneration,
    );
  }

  settle(generation: number, commit: boolean): boolean {
    return bookTurnNative.settle(this.componentId, generation, commit);
  }

  startProgrammatic(
    generation: number,
    direction: ReaderPageTurnDirection,
    profile: number = BOOK_TURN_PROFILE_MANUAL,
  ): boolean {
    return bookTurnNative.startProgrammatic(this.componentId, generation, nativeDirection(direction), profile);
  }

  startAutomaticTimeline(generation: number, surfaceToken: number): boolean {
    return bookTurnNative.startAutomaticTimeline(this.componentId, generation, surfaceToken);
  }

  commitSlots(generation: number, direction: ReaderPageTurnDirection): boolean {
    this.pendingSlotGeneration = generation;
    this.pendingSlotDirection = direction;
    const accepted: boolean = bookTurnNative.commitSlots(this.componentId, generation, nativeDirection(direction));
    if (!accepted && this.pendingSlotGeneration === generation) {
      this.pendingSlotGeneration = -1;
      this.pendingSlotDirection = undefined;
    }
    return accepted;
  }

  retainTerminalFrame(generation: number): boolean { return bookTurnNative.retainTerminalFrame(this.componentId, generation); }
  releaseTerminalFrame(generation: number): boolean { return bookTurnNative.releaseTerminalFrame(this.componentId, generation); }
  clearSurface(generation: number): boolean { return bookTurnNative.clearSurface(this.componentId, generation); }
  committedSlotsGeneration(): number { return bookTurnNative.committedSlotsGeneration(this.componentId); }
  completedTerminalGeneration(): number { return bookTurnNative.completedTerminalGeneration(this.componentId); }
  retainedTerminalGeneration(): number { return bookTurnNative.retainedTerminalGeneration(this.componentId); }
}

function mapNativeEventKind(event: number): ReaderPageTurnNativeEvent | undefined {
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

export interface BookTurnNativePolicy {
  generation: number;
  animationFinished: boolean;
  gesture: ReaderPageGestureState;
  nativeEvent(event: ReaderPageTurnNativeEvent, generation: number, evidence: ReaderPageTurnNativeEvidence): ReaderPageTurnNativeEvent | undefined;
  confirmFrame(generation: number, evidence: ReaderPageTurnFrameEvidence): boolean;
  canScheduleFrame(generation: number, evidence: ReaderPageTurnFrameEvidence): boolean;
  recordVisualEndpoint(generation: number, lifecycle: number): void;
}

export interface BookTurnBridgeHost {
  readonly projection: ReadingPageTurnState;
  readonly context: () => UIContext;
  readonly mounted: () => boolean;
  readonly sessionMounted: () => boolean;
  readonly exiting: () => boolean;
  readonly lifecycle: () => number;
  readonly surfaceMounted: () => boolean;
  readonly simulation: () => boolean;
  readonly launchBlocked: () => boolean;
  readonly controlVisible: () => boolean;
  readonly ready: () => boolean;
  readonly preparing: () => boolean;
  readonly preparationGeneration: () => number;
  readonly inputPhase: () => ReaderPageGesturePhase;
  readonly viewportWidth: () => number;
  readonly viewportHeight: () => number;
  readonly reduceMotion: () => boolean;
  readonly layout: () => ReaderReadingLayoutSnapshot;
  readonly appearance: () => ReaderAppearanceSnapshot;
  readonly currentPage: () => ReaderPageTurnRenderPage;
  readonly preparedPage: (direction: ReaderPageTurnDirection) => ReaderPageTurnRenderPage | undefined;
  readonly textureReady: () => void;
  readonly framePresented: (event: BookTurnNativeEvent) => void;
  readonly join: (generation: number) => void;
  readonly finishRollback: (generation: number) => void;
  readonly finishSuccessfulPresentation: (generation: number) => void;
  readonly automaticStartPending: () => boolean;
  readonly clearAutomaticStart: () => void;
  readonly cancelAutomaticStart: () => void;
  readonly animateRollback: () => void;
  readonly onPresentationReady: () => void;
  readonly handoffPendingProgress: () => void;
  readonly releaseRecoveryInput: () => void;
  readonly drainInput: () => void;
}

/** Owns the native XComponent session, offscreen snapshot lane, and 4-phase EGL barrier. */
export class BookTurnNativeBridge<TPrepared> {
  readonly session: BookTurnPresentationSession;
  private readonly capture: BookTurnTextureCapture<ReaderPageTurnRenderPage, image.PixelMap>;
  private readonly policy: BookTurnNativePolicy;
  private readonly prepared: ReaderPreparedPageSettlement<TPrepared>;
  private readonly host: BookTurnBridgeHost;
  private readonly nativeTurnEvidence: ReaderPageTurnNativeEvidence;

  private content: ComponentContent<BookTurnTextureBuildInput> | undefined = undefined;
  private buildPage: ReaderPageTurnRenderPage | undefined = undefined;
  private highlightIdentity: string = '';
  private highlightValues: number[] = [];

  preferredDirection: ReaderPageTurnDirection = 'next';
  motion: BookTurnMotionState | undefined = undefined;
  phase: ReaderPageTurnPresentationPhase = 'idle';
  surfaceGeneration: number = 0;
  scheduledRevision: number = -1;
  readyRevision: number = -1;
  staticFallbackPending: boolean = false;
  surfaceRecoveryPending: boolean = false;
  awaitingSlots: boolean = false;

  constructor(
    componentId: string,
    policy: BookTurnNativePolicy,
    prepared: ReaderPreparedPageSettlement<TPrepared>,
    host: BookTurnBridgeHost,
  ) {
    this.policy = policy;
    this.prepared = prepared;
    this.host = host;
    this.session = new BookTurnPresentationSession(componentId);
    this.capture = new BookTurnTextureCapture<ReaderPageTurnRenderPage, image.PixelMap>({
      postFrame: (callback: () => void): void => this.host.context().postFrameCallback(new ReaderUIFrameCallback(callback)),
      mounted: (): boolean => this.host.mounted(),
      plan: (): BookTurnTexturePlan<ReaderPageTurnRenderPage> | undefined => this.capturePlan(),
      preferredDirection: (): ReaderPageTurnDirection => this.preferredDirection,
      pageGeneration: (): number => this.host.preparationGeneration(),
      allows: (step: BookTurnTextureStep): boolean => this.allowsCapture(step),
      snapshot: (
        slot: BookTurnTextureSlot,
        page: ReaderPageTurnRenderPage,
        retained: boolean,
        mayDecode: () => boolean,
      ): Promise<image.PixelMap | undefined> | undefined => this.captureSnapshot(slot, page, retained, mayDecode),
      captureFailed: (slot: BookTurnTextureSlot, generation: number, message: string): void =>
        this.onCaptureFailed(slot, generation, message),
      release: (bitmap: image.PixelMap): void => { bitmap.release(); },
    }, this.session);
    this.nativeTurnEvidence = {
      mounted: (): boolean => this.host.mounted(),
      surfaceMounted: (): boolean => this.host.surfaceMounted(),
      simulation: (): boolean => this.host.simulation(),
      active: (): boolean => this.host.projection.pageTurnSettlementActive,
      surfaceGeneration: (): number => this.surfaceGeneration,
      automaticStartPending: (): boolean => this.host.automaticStartPending(),
      awaitingSlots: (): boolean => this.awaitingSlots,
      phase: (): ReaderPageTurnPresentationPhase => this.phase,
    };
  }

  scheduleTextures(): void {
    if (this.host.mounted() && this.host.simulation() && !this.host.launchBlocked()) {
      this.capture.schedule();
    }
  }

  invalidateTextures(resident?: boolean): void { this.capture.invalidate(resident); }
  replaceSurface(): void { this.capture.replaceSurface(); }
  refreshTextures(): Promise<void> { return this.capture.refresh(); }

  releaseContent(): void {
    // The detached stage may never receive another frame. Actual captures still drain below.
    this.capture.invalidate(true);
    const content = this.content;
    this.content = undefined;
    this.buildPage = undefined;
    if (content !== undefined) this.capture.disposeAfterRefresh((): void => content.dispose());
  }

  updateHighlights(identity: string, rects: ReaderDynamicHighlightRect[]): void {
    if (!this.host.mounted() || !this.host.simulation() || identity !== this.host.currentPage().textureIdentity) return;
    try {
      const width = this.host.viewportWidth();
      const height = this.host.viewportHeight();
      this.highlightIdentity = identity;
      this.highlightValues = readerNativeHighlightValues(rects, width, height);
      this.session.setDynamicHighlights(identity, this.highlightValues);
    } catch (error) {
      hilog.error(0x5244, 'Reader', '%{private}s', (error as Error).message);
      this.fail();
    }
  }

  surfaceLoaded(): void {
    if (!this.host.mounted() || !this.host.simulation()) return;
    this.session.configure(this.host.viewportWidth(), this.host.viewportHeight());
    this.scheduleTextures();
  }

  refreshViewport(): void {
    if (!this.host.mounted() || !this.host.surfaceMounted() || !this.host.simulation()) return;
    if (!this.session.updateViewport(this.host.viewportWidth(), this.host.viewportHeight())) return;
    this.highlightIdentity = '';
    this.highlightValues = [];
    this.invalidateTextures(true);
    this.scheduleTextures();
  }

  onNativeEvent(event: BookTurnNativeEvent): void {
    const kind = mapNativeEventKind(event.event);
    if (kind === undefined) return;
    switch (this.policy.nativeEvent(kind, event.generation, this.nativeTurnEvidence)) {
      case 'surfaceReady':
        this.replaceSurface();
        this.surfaceRecoveryPending = true;
        if (this.host.projection.pageTurnSettlementActive || this.motion !== undefined) this.fail(true);
        this.recoverIfIdle();
        return;
      case 'textureReady':
        if (this.highlightIdentity.length > 0) this.session.setDynamicHighlights(this.highlightIdentity, this.highlightValues);
        this.host.projection.pageTurnReadinessRevision += 1;
        this.host.textureReady();
        return;
      case 'framePresented':
        this.host.projection.bookTurnSurfaceOpacity = 1;
        this.host.framePresented(event);
        return;
      case 'commitEndpoint':
        this.policy.recordVisualEndpoint(event.generation, this.host.lifecycle());
        this.host.join(event.generation);
        return;
      case 'rollbackComplete':
        this.phase = 'rollback';
        this.prepared.reset();
        this.host.finishRollback(event.generation);
        return;
      case 'slotsCommitted':
        this.awaitingSlots = false;
        this.scheduleSurfaceRelease(event.generation);
        return;
      case 'terminalReleased':
        this.finishSettledSurface(event.generation);
        return;
      case 'surfaceFailed':
        this.fail();
        return;
    }
  }

  recoverIfIdle(): void {
    if (!this.surfaceRecoveryPending || !this.host.mounted() || this.host.exiting() ||
      !this.host.surfaceMounted() || this.host.projection.pageTurnSettlementActive || this.motion !== undefined) {
      return;
    }
    this.surfaceRecoveryPending = false;
    this.host.projection.bookTurnRuntimeFailed = false;
    this.awaitingSlots = false;
    this.host.projection.bookTurnSurfaceOpacity = 0;
    this.phase = 'idle';
    this.session.configure(this.host.viewportWidth(), this.host.viewportHeight());
    this.scheduleTextures();
  }

  fail(recoverWhenIdle: boolean = false): void {
    this.host.clearAutomaticStart();
    this.surfaceRecoveryPending = recoverWhenIdle;
    this.host.projection.bookTurnRuntimeFailed = true;
    this.host.projection.bookTurnSurfaceOpacity = 0;
    this.session.clearCapturedTextures();
    if (this.policy.animationFinished && this.prepared.commitStarted) {
      switch (this.prepared.commitOutcome()) {
        case 'promoted':
          this.requestStaticFallback(this.policy.generation);
          return;
        case 'ready-to-join':
          this.host.join(this.policy.generation);
          return;
        case 'failed':
          break;
        case 'in-flight':
        case 'idle':
          return;
      }
    }
    this.prepared.reset();
    if (!this.host.projection.pageTurnSettlementActive && this.motion === undefined &&
      this.policy.gesture.phase !== 'dragging' && this.policy.gesture.phase !== 'settling') {
      return;
    }
    const generation = this.motion?.generation ?? this.policy.generation;
    this.policy.generation = generation;
    if (this.policy.gesture.phase === 'tracking' || this.policy.gesture.phase === 'dragging') {
      this.policy.gesture = cancelReaderPagePan(this.policy.gesture);
    }
    this.host.finishRollback(generation);
  }

  armDeadline(generation: number): void {
    this.prepared.armDeadline((): void => this.recoverDeadline(generation));
  }

  private recoverDeadline(generation: number): void {
    if (!this.host.projection.pageTurnSettlementActive || this.policy.generation !== generation) return;
    if (this.host.automaticStartPending()) {
      this.host.cancelAutomaticStart();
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
        this.session.confirmNativeEvent(BOOK_TURN_EVENT_SLOTS_COMMITTED, generation, 0);
        this.armDeadline(generation);
        return;
      case 'cleanup-surface':
        this.postHiddenFrame(generation, true);
        return;
      case 'fallback':
        this.requestStaticFallback(generation);
        return;
      case 'handoff-unknown': {
        const prepared = this.prepared.prepared;
        if (prepared !== undefined) this.prepared.handoffUnknown(prepared, this.host.lifecycle(), generation);
        return;
      }
      case 'finish-receipt':
        this.policy.animationFinished = true;
        this.host.join(generation);
        return;
      case 'rollback':
        this.prepared.discardDestination();
        this.prepared.releaseCommit();
        this.host.animateRollback();
        return;
      case 'finish-rollback':
        this.host.finishRollback(generation);
        return;
    }
  }

  private frameEvidence(): ReaderPageTurnFrameEvidence {
    return {
      active: this.host.mounted() && !this.host.exiting(),
      simulation: this.host.simulation(),
      surfaceGeneration: this.surfaceGeneration,
      awaitingSlots: this.awaitingSlots,
      expectedRevision: this.host.projection.pageTurnRenderRevision,
      readyRevision: this.readyRevision,
      scheduledRevision: this.scheduledRevision,
      phase: this.phase,
    };
  }

  private confirmPresented(settlementGeneration: number): void {
    if (!this.policy.confirmFrame(settlementGeneration, this.frameEvidence())) return;
    this.phase = 'arkuiPresented';
    this.host.projection.bookTurnSurfaceOpacity = 0;
    this.phase = 'surfaceHidden';
    this.postHiddenFrame(settlementGeneration, false);
  }

  private postHiddenFrame(generation: number, fallback: boolean): void {
    this.host.context().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (!this.host.mounted() || this.host.exiting() || generation !== this.surfaceGeneration ||
        generation !== this.policy.generation || this.phase !== 'surfaceHidden' ||
        this.host.projection.bookTurnSurfaceOpacity !== 0) return;
      if (fallback && this.session.completedTerminalGeneration() !== generation) {
        if (!this.host.reduceMotion()) this.host.projection.bookTurnRuntimeFailed = true;
        this.session.clearCapturedTextures();
      }
      this.releaseHiddenSurface(generation);
      if (fallback) this.finishSettledSurface(generation);
    }));
  }

  private finishSettledSurface(generation: number): void {
    this.phase = 'released';
    if (this.prepared.commitSucceeded) this.host.finishSuccessfulPresentation(generation);
    else this.host.finishRollback(generation);
    this.scheduleTextures();
  }

  clearActiveSurface(generation: number): void {
    if (generation <= 0) return;
    if (this.motion?.active === true) {
      this.session.endGesture(bookTurnInput(stopBookTurnMotion(this.motion)), false);
    } else if (this.phase === 'tracking' || this.phase === 'settling') {
      this.session.settle(generation, false);
    }
    this.releaseHiddenSurface(generation);
  }

  private releaseHiddenSurface(generation: number): void {
    // Clear also accepts an already released generation, including a lost JS ACK.
    this.session.releaseTerminalFrame(generation);
    this.session.clearSurface(generation);
  }

  onFrameScheduled(revision: number): void {
    if (!this.host.mounted() || this.host.exiting() ||
      revision !== this.host.projection.pageTurnRenderRevision) {
      return;
    }
    if (this.scheduledRevision !== revision) {
      this.scheduledRevision = revision;
      if (this.host.simulation() && this.host.inputPhase() === 'idle') this.scheduleTextures();
    }
    if (this.staticFallbackPending) {
      this.completeStaticFallback(this.policy.generation);
      return;
    }
    if (this.awaitingSlots || (this.phase !== 'logicalPromoted' && this.phase !== 'rollback')) return;
    this.confirmPresented(this.policy.generation);
  }

  scheduleSurfaceRelease(settlementGeneration: number): void {
    if (!this.policy.canScheduleFrame(settlementGeneration, this.frameEvidence())) return;
    this.host.context().postFrameCallback(new ReaderUIFrameCallback((): void => {
      this.confirmPresented(settlementGeneration);
    }));
  }

  onContentReady(revision: number): void {
    if (!this.host.mounted() || this.host.exiting() || revision !== this.host.projection.pageTurnRenderRevision) return;
    this.readyRevision = revision;
    const lifecycle = this.host.lifecycle();
    void Promise.resolve().then((): void => {
      if (!this.host.mounted() || this.host.exiting() || lifecycle !== this.host.lifecycle() ||
        revision !== this.host.projection.pageTurnRenderRevision) {
        return;
      }
      this.host.onPresentationReady();
      if (this.staticFallbackPending) this.completeStaticFallback(this.policy.generation);
      else if (!this.awaitingSlots) this.scheduleSurfaceRelease(this.policy.generation);
    });
  }

  requestStaticFallback(generation: number): void {
    if (!this.host.sessionMounted() || this.host.exiting() || !this.host.projection.pageTurnSettlementActive ||
      generation !== this.policy.generation) {
      return;
    }
    this.staticFallbackPending = true;
    if (this.completeStaticFallback(generation)) return;
    this.host.handoffPendingProgress();
    this.host.releaseRecoveryInput();
  }

  completeStaticFallback(generation: number): boolean {
    if (!this.host.mounted() || this.host.exiting() || !this.host.projection.pageTurnSettlementActive ||
      !this.staticFallbackPending || generation !== this.policy.generation ||
      generation !== this.surfaceGeneration ||
      this.readyRevision !== this.host.projection.pageTurnRenderRevision ||
      this.scheduledRevision !== this.readyRevision || this.prepared.prepared !== undefined) {
      return false;
    }
    this.staticFallbackPending = false;
    this.host.projection.bookTurnSurfaceOpacity = 0;
    this.awaitingSlots = false;
    this.phase = 'surfaceHidden';
    this.postHiddenFrame(generation, true);
    return true;
  }

  private capturePlan(): BookTurnTexturePlan<ReaderPageTurnRenderPage> | undefined {
    if (!this.host.mounted() || this.host.launchBlocked() || !this.host.simulation() || this.host.controlVisible() ||
      this.host.projection.bookTurnRuntimeFailed || !this.session.isReady() || !this.host.ready() ||
      this.host.preparing() || this.host.inputPhase() !== 'idle') {
      return undefined;
    }
    const current = this.host.currentPage();
    if (this.scheduledRevision !== current.renderRevision) return undefined;
    return {
      current,
      previous: this.host.preparedPage('previous'),
      next: this.host.preparedPage('next'),
    };
  }

  private allowsCapture(step: BookTurnTextureStep): boolean {
    if (!this.host.mounted()) return false;
    switch (step) {
      case 'snapshot':
      case 'upload':
        return !this.host.launchBlocked() && this.host.simulation() && !this.host.controlVisible() &&
          !this.host.projection.bookTurnRuntimeFailed && this.host.ready() && this.host.inputPhase() === 'idle';
      case 'decode':
        return this.host.simulation() && !this.host.controlVisible() && this.host.ready() &&
          this.host.inputPhase() === 'idle' && !this.host.projection.bookTurnRuntimeFailed;
      case 'before-upload':
        return this.host.simulation() && !this.host.controlVisible() && this.host.inputPhase() === 'idle';
      case 'retain':
        return !this.host.exiting() && this.host.simulation() && !this.host.projection.bookTurnRuntimeFailed;
    }
  }

  private captureSnapshot(
    slot: BookTurnTextureSlot,
    page: ReaderPageTurnRenderPage,
    retained: boolean,
    mayDecode: () => boolean,
  ): Promise<image.PixelMap | undefined> | undefined {
    const uiContext = this.host.context();
    const snapshot = uiContext.getComponentSnapshot();
    const hasBodyImages = page.fragments.some((fragment: ReadingSurfacePageFragment): boolean =>
      (fragment.fileUri?.length ?? 0) > 0 || fragment.imageSource !== undefined);
    if (retained) return undefined;
    const width = this.host.viewportWidth();
    const height = this.host.viewportHeight();
    const scale = bookTurnTextureSnapshotScale(uiContext.vp2px(width), uiContext.vp2px(height));
    if (slot === BOOK_TURN_TEXTURE_CURRENT && !hasBodyImages) {
      return snapshot.get(`${READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID}-${this.host.projection.pageTurnCurrentSlot}`, {
        scale,
        waitUntilRenderFinished: true,
      });
    }
    const input: BookTurnTextureBuildInput = {
      page,
      viewportWidth: width,
      viewportHeight: height,
      layout: this.host.layout(),
      appearance: page.appearance ?? this.host.appearance(),
      fragmentsProvider: (): ReadingSurfacePageFragment[] => this.buildPage?.fragments ?? [],
    };
    this.buildPage = page;
    let content = this.content;
    if (content === undefined) {
      content = new ComponentContent<BookTurnTextureBuildInput>(uiContext, wrapBuilder(BookTurnTextureBuilder), input);
      this.content = content;
    } else {
      content.update(input);
    }
    const captureContent = content;
    return captureDecodedBookTurnBitmap<image.PixelMap>(
      (delay: number): Promise<image.PixelMap> => this.host.context().getComponentSnapshot().createFromComponent(
        captureContent, delay, true, { scale, waitUntilRenderFinished: true }),
      mayDecode,
      (error: Error): boolean => (error as BusinessError).code === 160001,
    );
  }

  private onCaptureFailed(slot: BookTurnTextureSlot, generation: number, message: string): void {
    hilog.error(0x5244, 'Reader', '%{private}s', `ReadingExperience book-turn texture failed slot=${slot}: ${message}`);
    if (this.capture.isCurrent(generation) && this.host.mounted() && this.host.simulation()) {
      this.fail();
      this.host.drainInput();
    }
  }
}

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
      pageChrome: input.page.chrome,
      showSessionChrome: false,
    });
  }
  .width(input.viewportWidth)
  .height(input.viewportHeight)
  .clip(true);
}
