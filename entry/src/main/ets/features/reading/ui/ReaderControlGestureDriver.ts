import {
  beginReaderControlDragSegment, collapseReaderControlSession, copyReaderControlLocation,
  expandReaderControlSession, holdReaderControlSession, readerControlContentLocation,
  readerControlTargetLocation, releaseReaderControlSessionHold, sampleReaderControlSession,
  resumeReaderControlSessionTarget, retargetReaderControlTransition, toggleReaderControlSession,
  trackReaderControlTransition, type ReaderControlLocation, type ReaderControlSessionState,
  type ReaderControlVisualFrame, type ReaderControlTransition, copyReaderControlSessionState,
  type ReaderControlTransitionKind,
} from './ReaderControlSessionState.ts';
import {
  READER_CONTROL_OPEN_MS, READER_CONTROL_EXPAND_MS, READER_CONTROL_COLLAPSE_MS, READER_CONTROL_DISMISS_MS,
  READER_CONTROL_RESTORE_MS,
} from '../../../ui/foundation/ProductMotionTiming.ts';

export type ReaderControlDragDirection = 'none' | 'up' | 'down';

/** Screen-space vp anchors; hidden is the Quick composition's hidden anchor.
 * Its difference from Quick is the shared whole-dock show/hide travel.
 */
export interface ReaderControlMeasuredAxis {
  quickGrabberScreenY: number;
  fullGrabberScreenY: number;
  hiddenGrabberScreenY: number;
}

export interface ReaderControlGestureConfig {
  axis: ReaderControlMeasuredAxis;
  tapMaxDurationMs: number;
  directionSlopVp: number;
  settleDurationMs: number;
  showDurationMs?: number;
  dismissDurationMs?: number;
  coordinatedMotion?: boolean;
}

export interface ReaderControlGestureState {
  pointerId: number;
  sessionEpoch: number;
  downTimeMs: number;
  lastTimeMs: number;
  lastPointerScreenY: number;
  directionAnchorScreenY: number;
  recentDirection: ReaderControlDragDirection;
  moved: boolean;
  velocityYVpPerSecond: number;
  velocitySampleIntervalMs: number;
  // Real finger travel outside a bounded visual path. Reversal must consume
  // this residue before the composition moves back inside the path.
  blockedDeltaVp: number;
  wasAnimating: boolean;
  pausedSessionEpoch: number;
  pointerDisplaced: boolean;
  pausedTargetProgress: number;
  pausedTargetLocation: ReaderControlLocation;
  downLocation: ReaderControlLocation;
  config: ReaderControlGestureConfig;
}

export interface ReaderControlGestureResult {
  session: ReaderControlSessionState;
  gesture: ReaderControlGestureState;
  consumed: boolean;
  finishedTouch: boolean;
}

function copyAxis(axis: ReaderControlMeasuredAxis): ReaderControlMeasuredAxis {
  return { quickGrabberScreenY: axis.quickGrabberScreenY,
    fullGrabberScreenY: axis.fullGrabberScreenY, hiddenGrabberScreenY: axis.hiddenGrabberScreenY };
}

function copyConfig(config: ReaderControlGestureConfig): ReaderControlGestureConfig {
  return { axis: copyAxis(config.axis), tapMaxDurationMs: Math.max(0, config.tapMaxDurationMs),
    directionSlopVp: Math.max(0, config.directionSlopVp),
    settleDurationMs: Math.max(0, config.settleDurationMs),
    showDurationMs: config.showDurationMs, dismissDurationMs: config.dismissDurationMs,
    coordinatedMotion: config.coordinatedMotion };
}

function copyGesture(gesture: ReaderControlGestureState): ReaderControlGestureState {
  return {
    pointerId: gesture.pointerId, sessionEpoch: gesture.sessionEpoch,
    downTimeMs: gesture.downTimeMs, lastTimeMs: gesture.lastTimeMs,
    lastPointerScreenY: gesture.lastPointerScreenY,
    directionAnchorScreenY: gesture.directionAnchorScreenY,
    recentDirection: gesture.recentDirection, moved: gesture.moved,
    velocityYVpPerSecond: gesture.velocityYVpPerSecond,
    velocitySampleIntervalMs: gesture.velocitySampleIntervalMs,
    blockedDeltaVp: gesture.blockedDeltaVp,
    wasAnimating: gesture.wasAnimating, pausedTargetProgress: gesture.pausedTargetProgress,
    pausedSessionEpoch: gesture.pausedSessionEpoch, pointerDisplaced: gesture.pointerDisplaced,
    pausedTargetLocation: copyReaderControlLocation(gesture.pausedTargetLocation),
    downLocation: copyReaderControlLocation(gesture.downLocation),
    config: copyConfig(gesture.config),
  };
}

export function createReaderControlGestureState(config: ReaderControlGestureConfig): ReaderControlGestureState {
  return { pointerId: -1, sessionEpoch: -1, downTimeMs: 0, lastTimeMs: 0,
    lastPointerScreenY: 0, directionAnchorScreenY: 0, recentDirection: 'none', moved: false,
    velocityYVpPerSecond: 0, velocitySampleIntervalMs: 0, blockedDeltaVp: 0,
    wasAnimating: false, pausedTargetProgress: 1, pausedSessionEpoch: -1, pointerDisplaced: false,
    pausedTargetLocation: { level: 'hidden', module: 'directory', directoryTab: 'directory', form: 'quick' },
    downLocation: { level: 'hidden', module: 'directory', directoryTab: 'directory', form: 'quick' },
    config: copyConfig(config) };
}

export function readerControlGrabberScreenY(frame: ReaderControlVisualFrame,
  axis: ReaderControlMeasuredAxis): number {
  return readerControlSpatialY(frame, axis);
}

function result(session: ReaderControlSessionState, gesture: ReaderControlGestureState,
  consumed: boolean, finishedTouch: boolean = false): ReaderControlGestureResult {
  return { session: session, gesture: gesture, consumed: consumed, finishedTouch: finishedTouch };
}

function owns(session: ReaderControlSessionState, gesture: ReaderControlGestureState,
  pointerId: number): boolean {
  return pointerId >= 0 && pointerId === gesture.pointerId && pointerId === session.heldPointerId &&
    gesture.sessionEpoch === session.epoch;
}

export function beginReaderControlGesture(session: ReaderControlSessionState,
  gesture: ReaderControlGestureState, pointerId: number, pointerScreenY: number,
  eventTimeMs: number): ReaderControlGestureResult {
  if (!Number.isFinite(pointerScreenY) || !Number.isFinite(eventTimeMs) ||
    gesture.pointerId >= 0 && gesture.sessionEpoch === session.epoch) return result(session, gesture, false);
  const held = holdReaderControlSession(session, pointerId);
  if (held === session) return result(session, gesture, false);
  const next = createReaderControlGestureState(gesture.config);
  next.pointerId = pointerId;
  next.sessionEpoch = held.epoch;
  next.downTimeMs = eventTimeMs;
  next.lastTimeMs = eventTimeMs;
  next.lastPointerScreenY = pointerScreenY;
  next.directionAnchorScreenY = pointerScreenY;
  next.wasAnimating = session.transition !== undefined;
  next.pausedSessionEpoch = held.epoch;
  next.pausedTargetProgress = session.transition === undefined ? 1 : session.transition.targetProgress;
  next.pausedTargetLocation = readerControlTargetLocation(session);
  next.downLocation = readerControlContentLocation(session);
  return result(held, next, true);
}

export function updateReaderControlGesture(session: ReaderControlSessionState,
  gesture: ReaderControlGestureState, pointerId: number, pointerScreenY: number,
  eventTimeMs: number): ReaderControlGestureResult {
  if (!owns(session, gesture, pointerId) || !Number.isFinite(pointerScreenY) ||
    !Number.isFinite(eventTimeMs) || eventTimeMs < gesture.lastTimeMs) return result(session, gesture, false);
  const next = copyGesture(gesture);
  const delta = pointerScreenY - gesture.lastPointerScreenY;
  const deltaMs = eventTimeMs - gesture.lastTimeMs;
  next.velocityYVpPerSecond = deltaMs > 0 ? delta / deltaMs * 1000 : 0;
  next.velocitySampleIntervalMs = deltaMs;
  next.lastPointerScreenY = pointerScreenY;
  next.lastTimeMs = eventTimeMs;
  const intentDelta = pointerScreenY - gesture.directionAnchorScreenY;
  if (Math.abs(intentDelta) > next.config.directionSlopVp) {
    next.recentDirection = intentDelta < 0 ? 'up' : 'down';
    next.directionAnchorScreenY = pointerScreenY;
    next.moved = true;
  }
  if (delta === 0) return result(session, next, true);
  next.pointerDisplaced = true;
  let remainingDelta = delta + gesture.blockedDeltaVp;
  next.blockedDeltaVp = 0;
  if (gesture.blockedDeltaVp !== 0 &&
    Math.sign(remainingDelta) === Math.sign(gesture.blockedDeltaVp)) {
    next.blockedDeltaVp = remainingDelta;
    return result(session, next, true);
  }
  if (remainingDelta === 0) return result(session, next, true);
  let current = beginReaderControlDragSegment(session, remainingDelta < 0 ? 'up' : 'down',
    next.config.settleDurationMs);
  next.sessionEpoch = current.epoch;
  for (let segment = 0; segment < 2; segment += 1) {
    const transition = current.transition;
    if (transition === undefined) break;
    const moved = moveReaderControlSpatialPath(transition, next.config.axis, remainingDelta);
    if (!Number.isFinite(moved.progress) || !Number.isFinite(moved.remainingDelta)) break;
    current = trackReaderControlTransition(current, moved.progress, current.epoch);
    remainingDelta = moved.remainingDelta;
    if (Math.abs(remainingDelta) <= 1e-7 || !moved.atBoundary) break;
    const continued = beginReaderControlDragSegment(current, remainingDelta < 0 ? 'up' : 'down',
      next.config.settleDurationMs);
    if (continued === current) break;
    current = continued;
    next.sessionEpoch = current.epoch;
  }
  if (Number.isFinite(remainingDelta)) next.blockedDeltaVp = remainingDelta;
  return result(current, next, true);
}

/** Direction chooses the destination. This policy only chooses continuation time. */
export function readerControlGestureTargetDuration(session: ReaderControlSessionState,
  config: ReaderControlGestureConfig, target: ReaderControlLocation,
  visualTarget?: ReaderControlVisualFrame): number {
  if (config.coordinatedMotion && config.settleDurationMs > 0) {
    const tts = readerControlMotionTargetDuration(session, target, visualTarget);
    if (tts !== undefined) return tts;
  }
  const frame = sampleReaderControlSession(session);
  const targetExpansion = visualTarget !== undefined ? visualTarget.expansionProgress :
    target.level === 'secondary' && target.form === 'full' ? 1 : 0;
  // A mixed restoration still changes the composition: MR1 show timing cannot
  // compress that morph. Callers retracing a close pass its actual capture
  // frame, which can be mid-morph and need not equal the logical Full endpoint.
  const changesExpansion = target.level !== 'hidden' && frame.expansionProgress !== targetExpansion;
  const override = target.level === 'hidden' ? config.dismissDurationMs :
    !changesExpansion && frame.visibilityProgress < 1 ? config.showDurationMs : undefined;
  return override !== undefined && Number.isFinite(override) && override >= 0 ? override :
    Math.max(0, config.settleDurationMs);
}

export function readerControlGestureToggleDuration(session: ReaderControlSessionState,
  config: ReaderControlGestureConfig): number {
  const transition = session.transition;
  const target = transition === undefined ? copyReaderControlLocation(readerControlTargetLocation(session)) :
    transition.targetProgress === 1 ? transition.fromLocation : transition.toLocation;
  if (transition === undefined && target.level === 'secondary') target.form = target.form === 'full' ? 'quick' : 'full';
  const visualTarget = transition === undefined ? undefined :
    transition.targetProgress === 1 ? transition.from : transition.to;
  return readerControlGestureTargetDuration(session, config, target, visualTarget);
}

function releaseDuration(session: ReaderControlSessionState, gesture: ReaderControlGestureState,
  targetProgress: number): number {
  const transition = session.transition;
  if (transition === undefined) return gesture.config.settleDurationMs;
  const targetLocation = targetProgress === 0 ? transition.fromLocation : transition.toLocation;
  const nominal = readerControlGestureTargetDuration(session, gesture.config, targetLocation,
    targetProgress === 0 ? transition.from : transition.to);
  const remaining = Math.abs(targetProgress - transition.progress);
  const travel = Math.abs(readerControlGrabberScreenY(transition.to, gesture.config.axis) -
    readerControlGrabberScreenY(transition.from, gesture.config.axis));
  const speedFactor = travel > Number.EPSILON ?
    1 + Math.abs(gesture.velocityYVpPerSecond) * nominal / (1000 * travel) : 1;
  return nominal * remaining / speedFactor;
}

function resumePausedGesture(session: ReaderControlSessionState,
  gesture: ReaderControlGestureState): ReaderControlSessionState {
  if (session.epoch === gesture.pausedSessionEpoch) {
    if (!gesture.pointerDisplaced || session.transition === undefined) {
      return releaseReaderControlSessionHold(session);
    }
    // Sub-slop jitter (or CANCEL within the original segment) changed the
    // sample, not the operation. Preserve its source/target and unspent time,
    // restarting only the remaining clock from the actual finger-owned frame.
    return retargetReaderControlTransition(session, gesture.pausedTargetProgress,
      Math.max(0, session.transition.durationMs - session.transition.elapsedMs));
  }
  // Crossing a segment invalidates its local progress identity, not the
  // pre-hold logical goal. Rebuild continuously using the actual goal's path.
  return resumeReaderControlSessionTarget(session, gesture.pausedTargetLocation,
    readerControlGestureTargetDuration(session, gesture.config, gesture.pausedTargetLocation));
}

export function endReaderControlGesture(session: ReaderControlSessionState,
  gesture: ReaderControlGestureState, pointerId: number, eventTimeMs: number): ReaderControlGestureResult {
  if (!owns(session, gesture, pointerId) || !Number.isFinite(eventTimeMs) ||
    eventTimeMs < gesture.lastTimeMs) return result(session, gesture, false);
  const next = copyGesture(gesture);
  next.pointerId = -1;
  // Extend the last measured interval to UP. A normal frame gap retains fling
  // velocity; a long stationary pause decays it without an invented time cutoff.
  const releaseGapMs = eventTimeMs - gesture.lastTimeMs;
  const velocityWindowMs = gesture.velocitySampleIntervalMs + releaseGapMs;
  if (velocityWindowMs > 0) {
    next.velocityYVpPerSecond *= gesture.velocitySampleIntervalMs / velocityWindowMs;
  }
  let current: ReaderControlSessionState;
  if (!gesture.moved) {
    const isTap = eventTimeMs - gesture.downTimeMs < gesture.config.tapMaxDurationMs;
    if (isTap) {
      if (gesture.wasAnimating) {
        current = toggleReaderControlSession(session,
          readerControlGestureToggleDuration(session, gesture.config));
      } else if (gesture.downLocation.level === 'secondary') {
        const duration = readerControlGestureToggleDuration(session, gesture.config);
        current = gesture.downLocation.form === 'full' ?
          collapseReaderControlSession(session, duration) :
          expandReaderControlSession(session, duration);
      } else {
        current = retargetReaderControlTransition(session, 0, gesture.config.settleDurationMs);
      }
      if (current.heldPointerId >= 0) current = retargetReaderControlTransition(current,
        gesture.pausedTargetProgress, gesture.config.settleDurationMs);
    } else {
      current = resumePausedGesture(session, gesture);
    }
  } else {
    let target = gesture.pausedTargetProgress;
    const transition = session.transition;
    if (transition !== undefined && gesture.recentDirection !== 'none') {
      const fromY = readerControlGrabberScreenY(transition.from, gesture.config.axis);
      const toY = readerControlGrabberScreenY(transition.to, gesture.config.axis);
      const towardsTo = gesture.recentDirection === 'up' ? toY < fromY : toY > fromY;
      target = towardsTo ? 1 : 0;
    }
    current = retargetReaderControlTransition(session, target, releaseDuration(session, next, target));
  }
  next.sessionEpoch = current.epoch;
  return result(current, next, true, true);
}

/** CANCEL is neither tap nor fling; resume the pre-hold goal or restore the source. */
export function cancelReaderControlGesture(session: ReaderControlSessionState,
  gesture: ReaderControlGestureState, pointerId: number): ReaderControlGestureResult {
  if (!owns(session, gesture, pointerId)) return result(session, gesture, false);
  const next = copyGesture(gesture);
  next.pointerId = -1;
  const current = resumePausedGesture(session, gesture);
  next.sessionEpoch = current.epoch;
  return result(current, next, true, true);
}

/** Layout owns visual compensation. Rebase input without changing the current sample. */
export function rebaseReaderControlGesture(gesture: ReaderControlGestureState,
  axis: ReaderControlMeasuredAxis, pointerScreenY: number): ReaderControlGestureState {
  const next = copyGesture(gesture);
  next.config.axis = copyAxis(axis);
  next.lastPointerScreenY = pointerScreenY;
  next.directionAnchorScreenY = pointerScreenY;
  next.velocityYVpPerSecond = 0;
  next.velocitySampleIntervalMs = 0;
  return next;
}

/** Structural axis type keeps this pure sampler independent of GestureDriver. */
export interface ReaderControlSpatialAxis {
  quickGrabberScreenY: number;
  fullGrabberScreenY: number;
  /** Quick hidden pose. hidden-quick is the relative MR1 close displacement;
   * it is NOT a single hidden destination shared by Quick and Full. */
  hiddenGrabberScreenY: number;
}

export interface ReaderControlSpatialProjection {
  progress: number;
  reachable: boolean;
  spatiallyStatic: boolean;
  screenY: number;
  consumedDelta: number;
  remainingDelta: number;
  atBoundary: boolean;
}

function unit(value: number): number { return Math.max(0, Math.min(1, value)); }

export function readerControlSpatialFrameAt(transition: ReaderControlTransition,
  progress: number): ReaderControlVisualFrame {
  return {
    expansionProgress: transition.from.expansionProgress +
      (transition.to.expansionProgress - transition.from.expansionProgress) * progress,
    visibilityProgress: transition.from.visibilityProgress +
      (transition.to.visibilityProgress - transition.from.visibilityProgress) * progress,
  };
}

export function readerControlSpatialY(frame: ReaderControlVisualFrame,
  axis: ReaderControlSpatialAxis): number {
  const visibleY = axis.quickGrabberScreenY +
    (axis.fullGrabberScreenY - axis.quickGrabberScreenY) * frame.expansionProgress;
  const closeTravel = axis.hiddenGrabberScreenY - axis.quickGrabberScreenY;
  return visibleY + closeTravel * (1 - frame.visibilityProgress);
}

export function sampleReaderControlSpatialPath(transition: ReaderControlTransition,
  axis: ReaderControlSpatialAxis, progress: number): number {
  return readerControlSpatialY(readerControlSpatialFrameAt(transition, progress), axis);
}

function projection(transition: ReaderControlTransition, axis: ReaderControlSpatialAxis,
  desiredScreenY: number, currentProgress: number): ReaderControlSpatialProjection {
  const fromY = sampleReaderControlSpatialPath(transition, axis, 0);
  const toY = sampleReaderControlSpatialPath(transition, axis, 1);
  const travel = toY - fromY;
  const currentY = sampleReaderControlSpatialPath(transition, axis, currentProgress);
  const epsilon = Number.EPSILON * Math.max(1, Math.abs(fromY), Math.abs(toY), Math.abs(desiredScreenY)) * 16;
  const spatiallyStatic = Math.abs(travel) <= epsilon;
  let nearest = currentProgress;
  let reachable = Math.abs(currentY - desiredScreenY) <= epsilon;
  if (!reachable && !spatiallyStatic) {
    // MR1 translates the captured composition by 18vp instead of interpolating
    // it towards a shared off-screen point. Even mixed expansion/visibility is
    // therefore affine; the old quadratic term described the wrong geometry.
    const root = (desiredScreenY - fromY) / travel;
    // Arithmetic can produce 1 + one ULP for an exact endpoint. This numeric
    // tolerance is not a product threshold or an unreachable-anchor clamp.
    const progressTolerance = Number.EPSILON * 64;
    if (Number.isFinite(root)) {
      reachable = root >= -progressTolerance && root <= 1 + progressTolerance;
      nearest = unit(root);
    }
  }
  const screenY = sampleReaderControlSpatialPath(transition, axis, nearest);
  return { progress: nearest, reachable: reachable, spatiallyStatic: spatiallyStatic,
    // An in-range projection consumed all physical travel. Reconstructing Y
    // from progress can differ by an ULP; carrying that rounding error as
    // out-of-bounds travel would block every following same-direction MOVE.
    screenY: screenY, consumedDelta: (reachable ? desiredScreenY : screenY) - currentY,
    remainingDelta: reachable ? 0 : desiredScreenY - screenY,
    atBoundary: nearest === 0 || nearest === 1 };
}

/** Absolute layout projection may choose any legal sample. When unreachable,
 * the returned boundary is EXPLICIT: layout must use compensation, not pretend
 * that a bounded progress alone preserved the requested screen anchor.
 */
export function projectReaderControlSpatialPath(transition: ReaderControlTransition,
  axis: ReaderControlSpatialAxis, desiredScreenY: number,
  currentProgress: number = transition.progress): ReaderControlSpatialProjection {
  return projection(transition, axis, desiredScreenY, unit(currentProgress));
}

/** Exact pointer displacement on the same production path as layout rebase.
 * Any beyond-endpoint remainder is explicit; the driver owns its retention.
 */
export function moveReaderControlSpatialPath(transition: ReaderControlTransition,
  axis: ReaderControlSpatialAxis, deltaScreenY: number): ReaderControlSpatialProjection {
  const currentProgress = unit(transition.progress);
  const desiredY = sampleReaderControlSpatialPath(transition, axis, currentProgress) + deltaScreenY;
  return projection(transition, axis, desiredY, currentProgress);
}

export function readerControlMotionTargetDuration(state: ReaderControlSessionState,
  target: ReaderControlLocation, visualTarget?: ReaderControlVisualFrame): number | undefined {
  if (target.level === 'hidden') return READER_CONTROL_DISMISS_MS;
  const from = sampleReaderControlSession(state);
  if (target.level === 'home') return from.visibilityProgress < 1 ?
    (state.transition?.kind === 'open' ? READER_CONTROL_OPEN_MS : READER_CONTROL_RESTORE_MS) : undefined;
  const expansion = visualTarget !== undefined ? visualTarget.expansionProgress : target.form === 'full' ? 1 : 0;
  if (expansion !== from.expansionProgress) return expansion > from.expansionProgress ?
    READER_CONTROL_EXPAND_MS : READER_CONTROL_COLLAPSE_MS;
  return from.visibilityProgress < 1 ? READER_CONTROL_RESTORE_MS : undefined;
}

/** Covers external Back/close commands as well as the local collapse button.
 * Never change route, spatial progress, pointer ownership or an existing shorter continuation. */
export function readerControlMotionCommandTiming(state: ReaderControlSessionState): ReaderControlSessionState {
  const transition = state.transition;
  if (transition === undefined || transition.kind === 'navigate') return state;
  if (transition.kind === 'open' && transition.durationMs <= READER_CONTROL_OPEN_MS) return state;
  const target = transition.targetProgress === 0 ? transition.fromLocation : transition.toLocation;
  const end = transition.targetProgress === 0 ? transition.from : transition.to;
  const nominal = readerControlMotionTargetDuration(state, target, end);
  if (nominal === undefined || transition.durationMs === 0) return state;
  const now = sampleReaderControlSession(state);
  const distance = Math.max(Math.abs(end.expansionProgress - now.expansionProgress),
    Math.abs(end.visibilityProgress - now.visibilityProgress));
  const remainingMs = Math.max(0, transition.durationMs - transition.elapsedMs);
  const duration = nominal * distance;
  if (remainingMs <= duration) return state;
  const next = copyReaderControlSessionState(state);
  if (next.transition !== undefined) {
    next.transition.startProgress = next.transition.progress;
    next.transition.elapsedMs = 0;
    next.transition.durationMs = duration;
  }
  return next;
}

/** A monotone release curve with measured initial velocity and zero final velocity.
 * It only drives the existing progress, never a second component animation. */
export function sampleReaderControlMotionContinuation(fraction: number, slope: number): number {
  const t = Math.max(0, Math.min(1, fraction));
  const m = Math.max(0, Math.min(3, slope));
  return ((m - 2) * t + 3 - 2 * m) * t * t + m * t;
}

/** Automatic morphs spend time across the full spatial path instead of
 * reaching almost the endpoint early and then lingering on a long slow tail.
 * Pointer-owned samples and velocity-matched release continuations bypass it. */
export function sampleReaderControlMorphProgress(fraction: number): number {
  const t = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  return t * t * (3 - 2 * t);
}

export type ReaderControlNativeMotionMode = 'visibility' | 'directSheet' | 'moduleNavigate' | 'morph' | 'frameLoop';

/** Decides whether a control-panel transition runs via ArkUI animateTo or JS frame sampling. */
export function readerControlNativeMotionMode(
  transitionKind: ReaderControlTransitionKind | string,
  fixedIslandMode: boolean,
  directSheet: boolean,
  visualDirectSheet: boolean,
  heldPointerId: number,
  transitionsProbed: boolean,
): ReaderControlNativeMotionMode {
  if (transitionsProbed || heldPointerId !== -1) return 'frameLoop';
  if (transitionKind === 'open' || transitionKind === 'dismiss') return 'visibility';
  if (directSheet || visualDirectSheet) return 'directSheet';
  if (fixedIslandMode && transitionKind === 'navigate') return 'moduleNavigate';
  if (transitionKind === 'morph' || transitionKind === 'navigate') return 'morph';
  return 'frameLoop';
}
