import { READER_BOOKMARK_TRIGGER_VP } from '../presentation/ReaderBookmarkProjection.ts';
import { readerPaperPullOffset } from '../../../common/reading/ReaderPaperPullMotion.ts';
import {
  createIdleReaderPageGestureState,
  createReaderPageGestureState,
  type ReaderPageGestureAxis,
  type ReaderPageGestureDecision,
  type ReaderPageGestureOwner,
  type ReaderPageGesturePhase,
  type ReaderPageGestureSettleTarget,
  type ReaderPageGestureState,
  type ReaderPageTapIntent,
  type ReaderPageTurnDirection,
  type ReaderPageTurnOutcome,
} from '../application/ReaderPageGestureModel.ts';

export {
  createIdleReaderPageGestureState,
  createReaderPageGestureState,
  type ReaderPageGestureAxis,
  type ReaderPageGestureDecision,
  type ReaderPageGestureOwner,
  type ReaderPageGesturePhase,
  type ReaderPageGestureSettleTarget,
  type ReaderPageGestureState,
  type ReaderPageTapIntent,
  type ReaderPageTurnDirection,
  type ReaderPageTurnOutcome,
};

export const READER_PAGE_GESTURE_TOUCH_SLOP = 8;
export const READER_PAGE_GESTURE_DIRECTION_CONFIRM_SLOP = 12;
export const READER_PAGE_GESTURE_LONG_PRESS_MS = 500;
/** Raw slop for terminal owner admission and unavailable feedback. */
export const READER_PAGE_GESTURE_BOOKMARK_SLOP = 48;
const READER_PAGE_GESTURE_BOOKMARK_START_SLOP = 24;
const READER_PAGE_GESTURE_VERTICAL_CONE_RATIO = 1.8;
const READER_PAGE_GESTURE_BOOKMARK_WITHDRAWAL_RATIO = 1.5;

export function readerPageGestureIsHorizontal(
  inputOffsetX: number,
  inputOffsetY: number,
  horizontalSlop: number = READER_PAGE_GESTURE_DIRECTION_CONFIRM_SLOP,
): boolean {
  const absoluteX = Math.abs(inputOffsetX);
  return absoluteX >= horizontalSlop && Math.abs(inputOffsetY) < absoluteX * READER_PAGE_GESTURE_VERTICAL_CONE_RATIO;
}

export function readerPagePointerCoordinate(
  coordinate: number,
  touchTargetExtent: number,
  pageStageExtent: number,
): number {
  if (!Number.isFinite(coordinate)) return 0;
  if (!Number.isFinite(touchTargetExtent) || touchTargetExtent <= 0 ||
    !Number.isFinite(pageStageExtent) || pageStageExtent <= 0) {
    return coordinate;
  }
  return coordinate * pageStageExtent / touchTargetExtent;
}

export function beginReaderPageGesture(
  viewportWidth: number,
  localX: number = 0,
  localY: number = 0,
  eventTimeMs: number = 0,
  viewportHeight: number = 0,
  allowLongPress: boolean = true,
): ReaderPageGestureState {
  return trackingReaderPageGestureState(viewportWidth, viewportHeight, localX, localY, eventTimeMs, allowLongPress);
}

export function moveReaderPageGesture(
  state: ReaderPageGestureState,
  offsetX: number,
  offsetY: number = state.currentOffsetY,
  velocityX: number = state.velocityX,
  localX: number = state.startLocalX + offsetX,
  localY: number = state.startLocalY + offsetY,
  velocityY: number = state.velocityY,
  eventTimeMs: number = state.eventTimeMs,
  inputOffsetX: number = offsetX,
  inputOffsetY: number = offsetY,
  finalSample: boolean = false,
): ReaderPageGestureState {
  if (!state.active || state.consumed) return state;
  return applyReaderPageGestureSample(
    state, offsetX, offsetY, velocityX, localX, localY, velocityY, eventTimeMs,
    inputOffsetX, inputOffsetY, finalSample,
  );
}

export function settleReaderPageGesture(
  state: ReaderPageGestureState,
  offsetX: number,
  offsetY: number = state.currentOffsetY,
  velocityX: number = state.velocityX,
  localX: number = state.startLocalX + offsetX,
  localY: number = state.startLocalY + offsetY,
  velocityY: number = state.velocityY,
  eventTimeMs: number = state.eventTimeMs,
  inputOffsetX: number = offsetX,
  inputOffsetY: number = offsetY,
): ReaderPageGestureDecision {
  if (!state.active || state.consumed) {
    return { state, direction: undefined, bookmarkChanged: false };
  }
  const sampled = moveReaderPageGesture(
    state, offsetX, offsetY, velocityX, localX, localY, velocityY, eventTimeMs,
    inputOffsetX, inputOffsetY, true,
  );
  const direction = committedDirection(sampled);
  const bookmarkChanged = shouldCommitBookmark(sampled);
  return {
    state: settlingReaderPageGestureState(
      sampled,
      direction !== undefined || bookmarkChanged ? 'commit' : 'rollback',
    ),
    direction,
    bookmarkChanged,
  };
}

export function completeReaderPageGestureSettlement(state: ReaderPageGestureState): ReaderPageGestureState {
  return state.phase === 'settling' ? idleReaderPageGestureState(false) : state;
}

export function abandonReaderPageGestureTracking(state: ReaderPageGestureState): ReaderPageGestureState {
  return state.phase === 'tracking' ? idleReaderPageGestureState(false) : state;
}

export function startReaderPagePan(
  viewportWidth: number,
  localX: number = 0,
  localY: number = 0,
  eventTimeMs: number = 0,
  viewportHeight: number = 0,
  allowLongPress: boolean = true,
): ReaderPageGestureState {
  return beginReaderPageGesture(viewportWidth, localX, localY, eventTimeMs, viewportHeight, allowLongPress);
}

export function updateReaderPagePan(
  state: ReaderPageGestureState,
  offsetX: number,
  offsetY: number = state.currentOffsetY,
  velocityX: number = state.velocityX,
  localX: number = state.startLocalX + offsetX,
  localY: number = state.startLocalY + offsetY,
  velocityY: number = state.velocityY,
  eventTimeMs: number = state.eventTimeMs,
  inputOffsetX: number = offsetX,
  inputOffsetY: number = offsetY,
  finalSample: boolean = false,
): ReaderPageGestureState {
  return moveReaderPageGesture(
    state, offsetX, offsetY, velocityX, localX, localY, velocityY, eventTimeMs,
    inputOffsetX, inputOffsetY, finalSample,
  );
}

/** Allocation-free live MOVE path. */
export function updateReaderPagePanInPlace(
  state: ReaderPageGestureState,
  offsetX: number,
  offsetY: number = state.currentOffsetY,
  velocityX: number = state.velocityX,
  localX: number = state.startLocalX + offsetX,
  localY: number = state.startLocalY + offsetY,
  velocityY: number = state.velocityY,
  eventTimeMs: number = state.eventTimeMs,
  inputOffsetX: number = offsetX,
  inputOffsetY: number = offsetY,
  finalSample: boolean = false,
): ReaderPageGestureState {
  if (!state.active || state.consumed) return state;
  return applyReaderPageGestureSample(
    state, offsetX, offsetY, velocityX, localX, localY, velocityY, eventTimeMs,
    inputOffsetX, inputOffsetY, finalSample, true,
  );
}

export function readerPageTapSegmentWidth(viewportWidth: number): number {
  return Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth / 3 : 0;
}

export function readerPageTapIntent(localX: number, viewportWidth: number): ReaderPageTapIntent | undefined {
  const segmentWidth = readerPageTapSegmentWidth(viewportWidth);
  if (!Number.isFinite(localX) || segmentWidth <= 0 ||
    localX < 0 || localX > viewportWidth) {
    return undefined;
  }
  if (localX < segmentWidth) return 'previous';
  if (localX > segmentWidth * 2) return 'next';
  return 'control';
}

/** A re-grab keeps the currently published page displacement at the new
 * physical touch point. Ownership is already known, including near-rest poses. */
export function resumeReaderPagePan(direction: ReaderPageTurnDirection, offsetX: number,
  width: number, height: number, localX: number, localY: number, eventTimeMs: number): ReaderPageGestureState {
  const state = startReaderPagePan(width, localX - offsetX, localY, eventTimeMs, height);
  updateReaderPagePanInPlace(state, offsetX, 0, 0, localX, localY, 0, eventTimeMs);
  state.phase = 'dragging'; state.owner = 'horizontalPage'; state.axis = 'horizontal';
  state.direction = direction; state.currentDirection = direction; state.active = true;
  state.consumed = false;
  return state;
}

export function readerPageGestureCanTap(state: ReaderPageGestureState, eventTimeMs: number): boolean {
  return state.owner === 'undecided' && state.maxDistance2D < READER_PAGE_GESTURE_TOUCH_SLOP &&
    eventTimeMs - state.startEventTimeMs < READER_PAGE_GESTURE_LONG_PRESS_MS;
}

export function finishReaderPagePan(
  state: ReaderPageGestureState,
  offsetX: number,
  offsetY: number = state.currentOffsetY,
  velocityX: number = state.velocityX,
  localX: number = state.startLocalX + offsetX,
  localY: number = state.startLocalY + offsetY,
  velocityY: number = state.velocityY,
  eventTimeMs: number = state.eventTimeMs,
  inputOffsetX: number = offsetX,
  inputOffsetY: number = offsetY,
): ReaderPageGestureDecision {
  return settleReaderPageGesture(
    state, offsetX, offsetY, velocityX, localX, localY, velocityY, eventTimeMs,
    inputOffsetX, inputOffsetY,
  );
}

/** System CANCEL can only roll back, including bookmark preview. */
export function cancelReaderPagePan(state: ReaderPageGestureState): ReaderPageGestureState {
  if (!state.active || state.consumed) return state;
  return settlingReaderPageGestureState(state, 'rollback');
}

function committedDirection(state: ReaderPageGestureState): ReaderPageTurnDirection | undefined {
  if (state.owner === 'horizontalPage' && state.direction !== undefined) {
    const signedDistance = directionSign(state.direction) * state.inputOffsetX;
    return signedDistance >= READER_PAGE_GESTURE_TOUCH_SLOP ? state.direction : undefined;
  }
  return undefined;
}

function shouldCommitBookmark(state: ReaderPageGestureState): boolean {
  return state.owner === 'bookmark' && state.bookmarkPreviewChanged;
}

function applyReaderPageGestureSample(
  state: ReaderPageGestureState,
  offsetX: number,
  offsetY: number,
  velocityX: number,
  localX: number,
  localY: number,
  velocityY: number,
  eventTimeMs: number,
  inputOffsetX: number,
  inputOffsetY: number,
  finalSample: boolean,
  reuseState: boolean = false,
): ReaderPageGestureState {
  if (!Number.isFinite(offsetX)) return state;
  const y = Number.isFinite(offsetY) ? offsetY : state.currentOffsetY;
  const vx = Number.isFinite(velocityX) ? velocityX : state.velocityX;
  const vy = Number.isFinite(velocityY) ? velocityY : state.velocityY;
  const time = Number.isFinite(eventTimeMs) && eventTimeMs >= 0 ? eventTimeMs : state.eventTimeMs;
  const currentX = Number.isFinite(localX) ? localX : state.currentLocalX;
  const currentY = Number.isFinite(localY) ? localY : state.currentLocalY;
  const inputX = Number.isFinite(inputOffsetX) ? inputOffsetX : state.inputOffsetX;
  const inputY = Number.isFinite(inputOffsetY) ? inputOffsetY : state.inputOffsetY;
  const absoluteX = Math.abs(inputX);
  const absoluteY = Math.abs(inputY);
  const distance2D = Math.sqrt(inputX * inputX + inputY * inputY);
  const maxDistance = Math.max(state.maxDistance2D, distance2D);
  let owner = state.owner;
  let direction = state.direction;
  let axis = state.axis;
  let phase = state.phase;

  // The downward vertical cone shares a boundary with horizontal page turns.
  // The upward vertical cone stays available to system gestures.
  if (owner === 'undecided') {
    const horizontalSlop = finalSample ? READER_PAGE_GESTURE_TOUCH_SLOP :
      READER_PAGE_GESTURE_DIRECTION_CONFIRM_SLOP;
    const downwardSlop = finalSample ? READER_PAGE_GESTURE_BOOKMARK_SLOP :
      READER_PAGE_GESTURE_BOOKMARK_START_SLOP;
    if (readerPageGestureIsHorizontal(inputX, inputY, horizontalSlop)) {
      owner = 'horizontalPage';
      direction = directionForOffset(inputX);
      axis = 'horizontal';
      phase = 'dragging';
    } else if (inputY >= downwardSlop &&
      inputY >= absoluteX * READER_PAGE_GESTURE_VERTICAL_CONE_RATIO) {
      owner = 'bookmark';
      axis = 'vertical';
      phase = 'dragging';
    } else if (state.allowLongPress && time - state.startEventTimeMs >= READER_PAGE_GESTURE_LONG_PRESS_MS &&
      maxDistance < READER_PAGE_GESTURE_TOUCH_SLOP) {
      owner = 'longPress';
      axis = 'undecided';
      phase = 'tracking';
    }
  }

  let bookmarkOffsetY = state.bookmarkOffsetY;
  let bookmarkPreviewChanged = state.bookmarkPreviewChanged;
  if (owner === 'bookmark') {
    bookmarkOffsetY = readerPaperPullOffset(Math.max(0, inputY - READER_PAGE_GESTURE_BOOKMARK_START_SLOP));
    bookmarkPreviewChanged = bookmarkOffsetY >= READER_BOOKMARK_TRIGGER_VP &&
      absoluteX < absoluteY * READER_PAGE_GESTURE_BOOKMARK_WITHDRAWAL_RATIO;
  }

  const currentDirection = owner === 'bookmark' ? undefined : directionForOffset(inputX);
  const reversed = direction !== undefined && currentDirection !== undefined && currentDirection !== direction;
  const progress = state.viewportWidth > 0 ? Math.min(1, Math.abs(offsetX) / state.viewportWidth) : 0;
  if (reuseState) {
    const lastX = state.currentOffsetX;
    const lastY = state.currentOffsetY;
    state.phase = phase;
    state.active = phase === 'tracking' || phase === 'dragging';
    state.consumed = false;
    state.owner = owner;
    state.direction = direction;
    state.currentDirection = currentDirection;
    state.axis = axis;
    state.verticalPrevious = false;
    state.currentOffsetX = offsetX;
    state.currentOffsetY = y;
    state.inputOffsetX = inputX;
    state.inputOffsetY = inputY;
    state.lastOffsetX = lastX;
    state.lastOffsetY = lastY;
    state.velocityX = vx;
    state.velocityY = vy;
    state.eventTimeMs = time;
    state.currentLocalX = currentX;
    state.currentLocalY = currentY;
    state.maxDistance2D = maxDistance;
    state.progress = progress;
    state.bookmarkOffsetY = bookmarkOffsetY;
    state.bookmarkPreviewChanged = bookmarkPreviewChanged;
    state.settleTarget = undefined;
    state.reversed = reversed;
    return state;
  }
  return {
    ...state,
    phase,
    active: phase === 'tracking' || phase === 'dragging',
    consumed: false,
    owner,
    direction,
    currentDirection,
    axis,
    verticalPrevious: false,
    currentOffsetX: offsetX,
    currentOffsetY: y,
    inputOffsetX: inputX,
    inputOffsetY: inputY,
    lastOffsetX: state.currentOffsetX,
    lastOffsetY: state.currentOffsetY,
    velocityX: vx,
    velocityY: vy,
    eventTimeMs: time,
    currentLocalX: currentX,
    currentLocalY: currentY,
    maxDistance2D: maxDistance,
    progress,
    bookmarkOffsetY,
    bookmarkPreviewChanged,
    settleTarget: undefined,
    reversed,
  };
}

function idleReaderPageGestureState(consumed: boolean): ReaderPageGestureState {
  return createIdleReaderPageGestureState(consumed);
}

function trackingReaderPageGestureState(
  viewportWidth: number,
  viewportHeight: number,
  localX: number,
  localY: number,
  eventTimeMs: number,
  allowLongPress: boolean,
): ReaderPageGestureState {
  const state = idleReaderPageGestureState(false);
  const x = Number.isFinite(localX) ? localX : 0;
  const y = Number.isFinite(localY) ? localY : 0;
  const time = Number.isFinite(eventTimeMs) && eventTimeMs >= 0 ? eventTimeMs : 0;
  return {
    ...state,
    phase: 'tracking', active: true, allowLongPress,
    viewportWidth: finitePositive(viewportWidth), viewportHeight: finitePositive(viewportHeight),
    startLocalX: x, startLocalY: y, currentLocalX: x, currentLocalY: y,
    startEventTimeMs: time, eventTimeMs: time,
  };
}

function settlingReaderPageGestureState(
  state: ReaderPageGestureState,
  settleTarget: ReaderPageGestureSettleTarget,
): ReaderPageGestureState {
  return { ...state, phase: 'settling', active: false, consumed: true, settleTarget };
}

function directionForOffset(offsetX: number): ReaderPageTurnDirection | undefined {
  if (offsetX < 0) return 'next';
  if (offsetX > 0) return 'previous';
  return undefined;
}

function directionSign(direction: ReaderPageTurnDirection): number {
  return direction === 'next' ? -1 : 1;
}

function finitePositive(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

const SYSTEM_SIDE_EDGE_VP = 12;
const PALM_EDGE_VP = 32;
const POINTER_GEOMETRY_TOLERANCE_VP = 0.5;

export function readerPageSystemOwnsPointer(x: number, width: number, left: number, right: number): boolean {
  return width > 0 && ((left > 0 && x <= Math.min(left, SYSTEM_SIDE_EDGE_VP)) ||
    (right > 0 && width - x <= Math.min(right, SYSTEM_SIDE_EDGE_VP)));
}

export function readerPagePointerBlocksTap(y: number, height: number, bottom: number): boolean {
  return height > 0 && bottom > 0 && y > height - bottom;
}

export function readerPagePointerLocalCoordinate(coordinate: number, target: number, stage: number): number {
  return readerPagePointerCoordinate(Math.max(0, Math.min(target, coordinate)), target, stage);
}

export function readerPagePointerGeometryValueMatches(frozen: number, current: number): boolean {
  return Math.abs(frozen - current) <= POINTER_GEOMETRY_TOLERANCE_VP;
}

export function readerPagePointerAtPalmEdge(x: number, width: number): boolean {
  return x <= PALM_EDGE_VP || width - x <= PALM_EDGE_VP;
}

export function readerPageCanOfferPalmHandoff(state: ReaderPageGestureState, tapOnly: boolean,
  startX: number, width: number): boolean {
  return !tapOnly && state.phase === 'tracking' && (state.owner === 'undecided' || state.owner === 'longPress') &&
    state.maxDistance2D < READER_PAGE_GESTURE_TOUCH_SLOP && readerPagePointerAtPalmEdge(startX, width);
}

/** The candidate's gesture is allocated only on its own DOWN. */
export class ReaderPagePalmCandidate {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly downReceivedMs: number;
  readonly state: ReaderPageGestureState;

  constructor(pointerId: number, startX: number, startY: number, downReceivedMs: number,
    state: ReaderPageGestureState) {
    this.pointerId = pointerId;
    this.startX = startX;
    this.startY = startY;
    this.downReceivedMs = downReceivedMs;
    this.state = state;
  }

  claimsHorizontal(x: number, y: number, finalSample: boolean = false): boolean {
    const horizontalSlop = finalSample ? READER_PAGE_GESTURE_TOUCH_SLOP : READER_PAGE_GESTURE_DIRECTION_CONFIRM_SLOP;
    return readerPageGestureIsHorizontal(x - this.startX, y - this.startY, horizontalSlop);
  }

  replaceLease(oldPointerId: number, end: (id: number) => void, start: (id: number) => boolean): boolean {
    end(oldPointerId);
    return start(this.pointerId);
  }
}

export type ReaderPageGestureAdmission = 'admitted' | 'preparing' | 'bookmark-unavailable';

/** Both a newly claimed and a held gesture use the same presentation gate. */
export function readerPageGestureAdmission(state: ReaderPageGestureState,
  canStartTurn: (direction: ReaderPageTurnDirection) => boolean,
  canStartBookmark: () => boolean): ReaderPageGestureAdmission {
  if (state.owner === 'horizontalPage' && state.direction !== undefined && !canStartTurn(state.direction)) {
    return 'preparing';
  }
  if (state.owner === 'bookmark' && !canStartBookmark()) return 'bookmark-unavailable';
  return 'admitted';
}

/** Maps missing, reset and stalled native timestamps into one gesture clock. */
export class ReaderPageInputClock {
  private initialized: boolean = false;
  private lastNativeMs: number = -1;
  private lastReceivedMs: number = 0;
  private nativeReceivedMs: number = 0;
  private timeMs: number = 0;
  private nativeOffsetMs: number = 0;
  private rebase: boolean = false;
  resetVelocity: boolean = false;

  sample(timestampNs: number, receivedMs: number): number {
    const valid = Number.isFinite(timestampNs) && timestampNs >= 0;
    const nativeMs = valid ? timestampNs / 1_000_000 : -1;
    const received = !Number.isFinite(receivedMs) ? this.lastReceivedMs :
      this.initialized ? Math.max(receivedMs, this.lastReceivedMs) : receivedMs;
    const receiveDelta = received - this.lastReceivedMs;
    const repeated = valid && nativeMs === this.lastNativeMs;
    const repeatAge = received - this.nativeReceivedMs;
    // Coalesced samples within a frame can legitimately share a timestamp.
    const stalled = repeated && (this.rebase || repeatAge >= 16 || (nativeMs === 0 && receiveDelta > 0));
    this.resetVelocity = !valid;
    if (!this.initialized) {
      this.initialized = true;
      this.timeMs = valid ? nativeMs : received;
      this.rebase = !valid;
    } else if (!valid || (this.lastNativeMs >= 0 && nativeMs < this.lastNativeMs) || stalled) {
      this.timeMs += stalled && !this.rebase ? repeatAge : receiveDelta;
      this.rebase = true;
      this.resetVelocity = true;
    } else if (this.rebase) {
      this.timeMs += receiveDelta;
      this.nativeOffsetMs = this.timeMs - nativeMs;
      this.rebase = false;
      this.resetVelocity = true;
    } else {
      this.timeMs = Math.max(this.timeMs, nativeMs + this.nativeOffsetMs);
    }
    if (valid && !repeated) {
      this.lastNativeMs = nativeMs;
      this.nativeReceivedMs = received;
    }
    this.lastReceivedMs = received;
    return this.timeMs;
  }
}

/**
 * The physical reader stage is a rendering choice owned by the reading host.
 * Keeping the decision pure prevents route/overlay state from selecting a
 * different renderer as a side effect. The stage component remains mounted by
 * LocalReadingExperience and retains its existing identity rules.
 */
export type ReaderRenderStageKind = 'continuous' | 'paged';

export function readerRenderStageKind(navigationMode: string, hasContinuousContent: boolean): ReaderRenderStageKind {
  return navigationMode === 'continuous' && hasContinuousContent ? 'continuous' : 'paged';
}

/**
 * Pure capability projection for the optional native book-turn surface.
 * `mountSurface` deliberately remains true after a runtime failure so the
 * persistent native surface is not detached during an unrelated transition;
 * `simulationActive` controls whether the surface receives visible content.
 */
export interface ReaderBookTurnRuntimeSpec {
  simulationActive: boolean;
  mountSurface: boolean;
}

export function readerBookTurnRuntimeSpec(
  navigationMode: string,
  pageTransition: string,
  reduceMotion: boolean,
  runtimeFailed: boolean,
): ReaderBookTurnRuntimeSpec {
  const requested = navigationMode === 'paged' && pageTransition === 'simulation' && !reduceMotion;
  return {
    simulationActive: requested && !runtimeFailed,
    mountSurface: requested,
  };
}
