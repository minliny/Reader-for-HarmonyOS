import {
  advanceReaderControlSession, copyReaderControlLocation, copyReaderControlSessionState,
  createReaderControlSessionState, readerControlSessionStateEquals, type ReaderControlSessionState,
  type ReaderControlTransition, type ReaderControlLocation, type ReaderControlTransitionKind,
  type ReaderControlVisualFrame, rebaseReaderControlTransitionProgress, sampleReaderControlSession,
} from './ReaderControlSessionState.ts';
import {
  beginReaderControlGesture, cancelReaderControlGesture, createReaderControlGestureState,
  endReaderControlGesture, updateReaderControlGesture, readerControlGrabberScreenY,
  rebaseReaderControlGesture, type ReaderControlGestureConfig, type ReaderControlGestureResult,
  type ReaderControlGestureState, type ReaderControlMeasuredAxis, projectReaderControlSpatialPath,
  readerControlMotionCommandTiming, sampleReaderControlMotionContinuation,
} from './ReaderControlGestureDriver.ts';

export interface ReaderControlRuntimeUpdate {
  session: ReaderControlSessionState;
  offsetY: number;
  endpoint: ReaderControlSessionState | undefined;
  layoutRebase?: ReaderControlRuntimeRebase;
  releaseMotion?: ReaderControlVerificationReleaseMotion;
  cancelMotion?: ReaderControlVerificationCancelMotion;
}

interface ReaderControlVerificationReleasePoint {
  epoch: number;
  ticket: number;
  heldPointerId: number;
  pointerWindowYVp: number;
  expansionProgress: number;
  visibilityProgress: number;
  grabberScreenYVp: number;
}

interface ReaderControlVerificationReleaseBoundary {
  pointerId: number;
  upWindowYVp: number;
  before: ReaderControlVerificationReleasePoint;
  held: ReaderControlVerificationReleasePoint;
  released: ReaderControlVerificationReleasePoint;
}

export interface ReaderControlVerificationReleaseMotion {
  travelVp: number;
  velocityYVpPerSecond: number;
  boundary: ReaderControlVerificationReleaseBoundary;
}

export interface ReaderControlVerificationCancelMotion {
  priorTarget: ReaderControlLocation;
  held: ReaderControlVerificationReleasePoint;
  cancelled: ReaderControlVerificationReleasePoint;
}

interface ReaderControlRuntimeRebaseSample {
  axis: ReaderControlMeasuredAxis;
  transition: ReaderControlRuntimeRebaseTransition;
  compensation: ReaderControlLayoutCompensation;
  compensatedGrabberScreenY: number;
}

interface ReaderControlRuntimeRebaseTransition {
  kind: ReaderControlTransitionKind;
  progress: number;
  startProgress: number;
  targetProgress: number;
  elapsedMs: number;
  durationMs: number;
  from: ReaderControlVisualFrame;
  to: ReaderControlVisualFrame;
}

export interface ReaderControlRuntimeRebase {
  epoch: number;
  fromTicket: number;
  toTicket: number;
  beforeTickMs: number;
  ticketStartTickMs: number;
  rebaseReason: ReaderControlLayoutRebaseReason;
  anchorPreserved: boolean;
  before: ReaderControlRuntimeRebaseSample;
  after: ReaderControlRuntimeRebaseSample;
}

function rebaseSample(state: ReaderControlSessionState, transition: ReaderControlTransition,
  axis: ReaderControlMeasuredAxis, compensation: ReaderControlLayoutCompensation): ReaderControlRuntimeRebaseSample {
  return {
    axis: { ...axis },
    transition: {
      kind: transition.kind, progress: transition.progress, startProgress: transition.startProgress,
      targetProgress: transition.targetProgress, elapsedMs: transition.elapsedMs, durationMs: transition.durationMs,
      from: { ...transition.from }, to: { ...transition.to },
    },
    compensation: { ...compensation },
    compensatedGrabberScreenY: readerControlGrabberScreenY(sampleReaderControlSession(state), axis) + compensation.offsetY,
  };
}

/** Production control clock. No UI builders, business data, timers or framework
 * state live here. The owning component renders every actor from one update.
 * A frame ticket is revoked by every command, input and lifecycle boundary.
 */
export class ReaderControlRuntime {
  private session: ReaderControlSessionState = createReaderControlSessionState();
  private semantic: ReaderControlSessionState = createReaderControlSessionState();
  private gesture: ReaderControlGestureState;
  private compensation: ReaderControlLayoutCompensation = createReaderControlLayoutCompensation();
  private config: ReaderControlGestureConfig;
  private active: boolean = false;
  private revision: number = 0;
  private previousTimeMs: number = -1;
  private continuationSlope: number | undefined = undefined;
  private readonly now: (() => number) | undefined;

  constructor(config: ReaderControlGestureConfig, now?: () => number) {
    this.config = config;
    this.now = now;
    this.gesture = createReaderControlGestureState(config);
  }

  start(session: ReaderControlSessionState): ReaderControlRuntimeUpdate {
    this.active = true;
    this.session = copyReaderControlSessionState(this.timedCommand(session));
    this.semantic = copyReaderControlSessionState(session);
    this.gesture = createReaderControlGestureState(this.config);
    this.compensation = createReaderControlLayoutCompensation();
    this.continuationSlope = undefined;
    this.invalidate();
    return this.snapshot();
  }

  stop(): void { this.active = false; this.invalidate(); }

  setEnabled(enabled: boolean): ReaderControlRuntimeUpdate {
    if (this.active === enabled) return this.snapshot();
    const previous = this.session;
    if (!enabled && this.gesture.pointerId >= 0) {
      const result = cancelReaderControlGesture(this.session, this.gesture, this.gesture.pointerId);
      this.session = result.session;
      this.gesture = result.gesture;
    }
    this.active = enabled;
    this.invalidate();
    return this.snapshot(previous);
  }

  /** Re-delivery of an unchanged host command must not rewind local progress. */
  command(next: ReaderControlSessionState): ReaderControlRuntimeUpdate {
    if (readerControlSessionStateEquals(next, this.semantic)) return this.snapshot();
    this.semantic = copyReaderControlSessionState(next);
    this.session = copyReaderControlSessionState(this.timedCommand(next));
    this.continuationSlope = undefined;
    this.gesture = createReaderControlGestureState(this.config);
    this.compensation = settleReaderControlLayoutCompensation(this.compensation,
      this.session, this.config.settleDurationMs);
    this.invalidate();
    return this.snapshot();
  }

  configure(config: ReaderControlGestureConfig, observeLayoutRebase: boolean = false): ReaderControlRuntimeUpdate {
    const previous = this.session;
    const previousAxis = this.gesture.config.axis;
    const previousCompensation = this.compensation;
    const fromTicket = this.revision;
    const beforeTickMs = this.previousTimeMs;
    const rebased = rebaseReaderControlLayout(this.session, this.gesture, this.compensation, config.axis);
    this.config = config;
    if (!rebased.accepted) return this.snapshot();
    this.session = rebased.session;
    this.gesture = rebased.gesture;
    // A held pointer keeps its captured physical context. Any new release
    // transition uses the current motion policy rather than the DOWN clock.
    this.gesture.config = { ...this.gesture.config, settleDurationMs: config.settleDurationMs,
      showDurationMs: config.showDurationMs, dismissDurationMs: config.dismissDurationMs,
      coordinatedMotion: config.coordinatedMotion };
    this.compensation = rebased.compensation;
    if (config.settleDurationMs === 0 && this.session.heldPointerId < 0) {
      this.session = advanceReaderControlSession(this.session, Number.MAX_SAFE_INTEGER, this.session.epoch, (p: number): number => p);
      this.compensation = createReaderControlLayoutCompensation();
      this.invalidate();
      return this.snapshot(previous);
    }
    if (rebased.reason !== 'unchanged') this.invalidate();
    const update = this.snapshot();
    const before = previous.transition;
    const after = this.session.transition;
    if (observeLayoutRebase && this.active && this.now !== undefined && this.revision !== fromTicket &&
      this.continuationSlope === undefined && this.session.epoch === previous.epoch &&
      previous.heldPointerId < 0 && this.session.heldPointerId < 0 &&
      before !== undefined && after !== undefined && before.kind === after.kind) {
      update.layoutRebase = {
        epoch: this.session.epoch, fromTicket: fromTicket, toTicket: this.revision,
        beforeTickMs: beforeTickMs, ticketStartTickMs: this.previousTimeMs,
        rebaseReason: rebased.reason, anchorPreserved: rebased.anchorPreserved,
        before: rebaseSample(previous, before, previousAxis, previousCompensation),
        after: rebaseSample(this.session, after, this.gesture.config.axis, this.compensation),
      };
    }
    return update;
  }

  ticket(): number { return this.revision; }
  owner(): number { return this.gesture.pointerId; }
  verificationContinuationSlope(): number | undefined { return this.continuationSlope; }
  private verificationReleasePoint(): ReaderControlVerificationReleasePoint {
    const axis = this.gesture.config.axis;
    const visual = sampleReaderControlSession(this.session);
    return {
      epoch: this.session.epoch, ticket: this.revision, heldPointerId: this.session.heldPointerId,
      pointerWindowYVp: this.gesture.lastPointerScreenY,
      expansionProgress: visual.expansionProgress, visibilityProgress: visual.visibilityProgress,
      grabberScreenYVp: readerControlGrabberScreenY(visual, axis) + this.compensation.offsetY,
    };
  }
  lastPointerY(): number { return this.gesture.lastPointerScreenY; }
  resetInputVelocity(id: number, timeMs: number): void {
    if (id !== this.gesture.pointerId || !Number.isFinite(timeMs)) return;
    this.gesture.velocityYVpPerSecond = 0;
    this.gesture.velocitySampleIntervalMs = 0;
    this.gesture.lastTimeMs = timeMs;
  }
  needsFrame(): boolean {
    return this.active && this.session.heldPointerId < 0 &&
      (this.session.transition !== undefined || this.compensation.running);
  }

  frame(timeMs: number, ticket: number,
    curve: (fraction: number) => number): ReaderControlRuntimeUpdate | undefined {
    if (ticket !== this.revision || !this.needsFrame() || !Number.isFinite(timeMs)) return undefined;
    const elapsed = this.previousTimeMs < 0 ? 0 : Math.max(0, timeMs - this.previousTimeMs);
    this.previousTimeMs = timeMs;
    const previous = this.session;
    const slope = this.continuationSlope;
    const clock = slope === undefined ? curve : (t: number): number => sampleReaderControlMotionContinuation(t, slope);
    this.compensation = advanceReaderControlLayoutCompensation(this.compensation, previous,
      elapsed, this.compensation.revision, clock);
    this.session = advanceReaderControlSession(previous, elapsed, previous.epoch, clock);
    return this.snapshot(previous);
  }

  down(id: number, y: number, timeMs: number): ReaderControlRuntimeUpdate {
    if (!this.active || this.gesture.pointerId >= 0) return this.snapshot();
    this.gesture = createReaderControlGestureState(this.config);
    return this.accept(beginReaderControlGesture(this.session, this.gesture, id, y, timeMs));
  }

  move(id: number, y: number, timeMs: number): ReaderControlRuntimeUpdate {
    if (!this.active) return this.snapshot();
    return this.accept(updateReaderControlGesture(this.session, this.gesture, id, y, timeMs));
  }

  up(id: number, y: number, timeMs: number, observeRelease: boolean = false): ReaderControlRuntimeUpdate {
    if (!this.active || id !== this.gesture.pointerId) return this.snapshot();
    const before = observeRelease ? this.verificationReleasePoint() : undefined;
    if (y !== this.gesture.lastPointerScreenY) this.move(id, y, timeMs);
    const held = observeRelease ? this.verificationReleasePoint() : undefined;
    const update = this.accept(endReaderControlGesture(this.session, this.gesture, id, timeMs));
    const transition = update.session.transition;
    if (before === undefined || held === undefined || transition === undefined ||
        !this.gesture.moved || this.gesture.pointerId >= 0) return update;
    const axis = this.gesture.config.axis;
    update.releaseMotion = {
      travelVp: Math.abs(readerControlGrabberScreenY(transition.to, axis) - readerControlGrabberScreenY(transition.from, axis)),
      velocityYVpPerSecond: this.gesture.velocityYVpPerSecond,
      boundary: { pointerId: id, upWindowYVp: y, before, held, released: this.verificationReleasePoint() },
    };
    return update;
  }

  cancel(observeCancel: boolean = false): ReaderControlRuntimeUpdate {
    if (this.gesture.pointerId < 0) return this.snapshot();
    const result = cancelReaderControlGesture(this.session, this.gesture, this.gesture.pointerId);
    const held = observeCancel && result.consumed ? this.verificationReleasePoint() : undefined;
    const priorTarget = held === undefined ? undefined : copyReaderControlLocation(this.gesture.pausedTargetLocation);
    const update = this.accept(result, false);
    if (held !== undefined && priorTarget !== undefined) {
      update.cancelMotion = { priorTarget, held, cancelled: this.verificationReleasePoint() };
    }
    return update;
  }

  private accept(result: ReaderControlGestureResult, released: boolean = true): ReaderControlRuntimeUpdate {
    if (!result.consumed) return this.snapshot();
    const previous = this.session;
    if (result.finishedTouch) {
      const transition = result.session.transition;
      if (released && result.gesture.moved && transition !== undefined && this.config.coordinatedMotion) {
        const from = readerControlGrabberScreenY(sampleReaderControlSession(result.session), this.config.axis);
        const to = readerControlGrabberScreenY(transition.targetProgress === 0 ? transition.from : transition.to, this.config.axis);
        this.continuationSlope = Math.abs(to - from) > Number.EPSILON ?
          Math.max(0, Math.min(3, result.gesture.velocityYVpPerSecond * transition.durationMs / (1000 * (to - from)))) : 0;
      } else if (result.session.epoch !== previous.epoch ||
        transition?.targetProgress !== previous.transition?.targetProgress) this.continuationSlope = undefined;
    }
    this.session = result.session;
    this.gesture = result.gesture;
    if (this.session.heldPointerId >= 0) {
      this.compensation = pauseReaderControlLayoutCompensation(this.compensation);
    } else {
      this.compensation = settleReaderControlLayoutCompensation(this.compensation,
        this.session, this.config.settleDurationMs);
    }
    this.invalidate();
    return this.snapshot(previous);
  }

  private invalidate(): void {
    this.revision += 1;
    // Production injects a monotonic clock; pure replays may use explicit frame time.
    this.previousTimeMs = this.now === undefined ? -1 : this.now();
  }

  private timedCommand(state: ReaderControlSessionState): ReaderControlSessionState {
    return this.config.coordinatedMotion && this.config.settleDurationMs > 0 ? readerControlMotionCommandTiming(state) : state;
  }

  private snapshot(previous?: ReaderControlSessionState): ReaderControlRuntimeUpdate {
    const settled = previous !== undefined && this.session.transition === undefined &&
      this.session.heldPointerId < 0 && (previous.transition !== undefined ||
        previous.location.level !== this.session.location.level ||
        previous.location.module !== this.session.location.module ||
        previous.location.form !== this.session.location.form ||
        previous.closeRevision !== this.session.closeRevision);
    const endpoint = settled ? copyReaderControlSessionState(this.session) : undefined;
    if (endpoint !== undefined) this.semantic = copyReaderControlSessionState(endpoint);
    return { session: copyReaderControlSessionState(this.session), offsetY: this.compensation.offsetY,
      endpoint: endpoint };
  }
}

/** Translate the complete control composition, including its input region.
 * This is layout correction, not another expansion/visibility animation owner.
 * The Stage must advance it with the SAME posted frame delta as the session.
 */
interface ReaderControlLayoutCompensation {
  offsetY: number;
  startOffsetY: number;
  elapsedMs: number;
  durationMs: number;
  running: boolean;
  revision: number;
}

type ReaderControlLayoutRebaseReason = 'unchanged' | 'stable-layout' | 'projected' |
  'compensated-stable-hold' | 'compensated-outside-segment' | 'compensated-static-segment' |
  'invalid-axis' | 'invalid-pointer' | 'invalid-compensation';

interface ReaderControlLayoutRebaseResult {
  session: ReaderControlSessionState;
  gesture: ReaderControlGestureState;
  compensation: ReaderControlLayoutCompensation;
  accepted: boolean;
  anchorPreserved: boolean;
  reason: ReaderControlLayoutRebaseReason;
}

function unit(value: number): number { return Math.max(0, Math.min(1, value)); }

function axisIsValid(axis: ReaderControlMeasuredAxis): boolean {
  return Number.isFinite(axis.quickGrabberScreenY) && Number.isFinite(axis.fullGrabberScreenY) &&
    Number.isFinite(axis.hiddenGrabberScreenY) && axis.fullGrabberScreenY <= axis.quickGrabberScreenY &&
    axis.quickGrabberScreenY <= axis.hiddenGrabberScreenY;
}

function sameAxis(a: ReaderControlMeasuredAxis, b: ReaderControlMeasuredAxis): boolean {
  return a.quickGrabberScreenY === b.quickGrabberScreenY &&
    a.fullGrabberScreenY === b.fullGrabberScreenY && a.hiddenGrabberScreenY === b.hiddenGrabberScreenY;
}

function copyCompensation(value: ReaderControlLayoutCompensation): ReaderControlLayoutCompensation {
  return { offsetY: value.offsetY, startOffsetY: value.startOffsetY, elapsedMs: value.elapsedMs,
    durationMs: value.durationMs, running: value.running, revision: value.revision };
}

function createReaderControlLayoutCompensation(): ReaderControlLayoutCompensation {
  return { offsetY: 0, startOffsetY: 0, elapsedMs: 0, durationMs: 0, running: false, revision: 0 };
}

/** DOWN freezes the currently displayed correction; it never snaps it to zero. */
function pauseReaderControlLayoutCompensation(
  value: ReaderControlLayoutCompensation): ReaderControlLayoutCompensation {
  if (!value.running) return value;
  return { offsetY: value.offsetY, startOffsetY: value.offsetY, elapsedMs: 0,
    durationMs: 0, running: false, revision: value.revision + 1 };
}

/** Call after UP/CANCEL or an explicit command. A stable long hold has no
 * session transition but still needs this geometry-only return to the new layout.
 * Zero duration is an explicit reduced-motion/immediate settlement policy.
 */
function settleReaderControlLayoutCompensation(value: ReaderControlLayoutCompensation,
  session: ReaderControlSessionState, fallbackDurationMs: number): ReaderControlLayoutCompensation {
  if (session.heldPointerId >= 0) return pauseReaderControlLayoutCompensation(value);
  if (value.offsetY === 0) return value.running ? createStoppedCompensation(value, 0) : value;
  const requestedDuration = session.transition === undefined ? fallbackDurationMs :
    Math.max(0, session.transition.durationMs - session.transition.elapsedMs);
  if (!Number.isFinite(requestedDuration) || requestedDuration < 0) return value;
  if (requestedDuration === 0) return createStoppedCompensation(value, 0);
  return { offsetY: value.offsetY, startOffsetY: value.offsetY, elapsedMs: 0,
    durationMs: requestedDuration, running: true, revision: value.revision + 1 };
}

function createStoppedCompensation(value: ReaderControlLayoutCompensation,
  offsetY: number): ReaderControlLayoutCompensation {
  return { offsetY: offsetY, startOffsetY: offsetY, elapsedMs: 0, durationMs: 0,
    running: false, revision: value.revision + 1 };
}

/** No timers, no session writes, and no close side effects. */
function advanceReaderControlLayoutCompensation(value: ReaderControlLayoutCompensation,
  session: ReaderControlSessionState, deltaMs: number, expectedRevision: number,
  clockCurve?: (fraction: number) => number): ReaderControlLayoutCompensation {
  if (!value.running || value.revision !== expectedRevision || session.heldPointerId >= 0 ||
    !Number.isFinite(deltaMs) || deltaMs < 0) return value;
  const next = copyCompensation(value);
  next.elapsedMs += deltaMs;
  const fraction = next.durationMs === 0 ? 1 : unit(next.elapsedMs / next.durationMs);
  const curved = fraction === 1 || clockCurve === undefined ? fraction : clockCurve(fraction);
  if (!Number.isFinite(curved)) return value;
  next.offsetY = fraction === 1 ? 0 : next.startOffsetY * (1 - unit(curved));
  next.running = fraction < 1;
  return next;
}

function result(session: ReaderControlSessionState, gesture: ReaderControlGestureState,
  compensation: ReaderControlLayoutCompensation, accepted: boolean, anchorPreserved: boolean,
  reason: ReaderControlLayoutRebaseReason): ReaderControlLayoutRebaseResult {
  return { session: session, gesture: gesture, compensation: compensation, accepted: accepted,
    anchorPreserved: anchorPreserved, reason: reason };
}

/** Atomically replace session, gesture AND compensation before rendering new
 * bounds. Old axis comes from gesture.config.axis, before the host overwrites it.
 * pointerScreenY is the actual current/last pointer sample, not the handle Y:
 * the user's contact may be offset from the handle center.
 *
 * accepted=false requires the host to retain its last valid bounds. A shared
 * offset must translate every actor and the hit region, not just the handle.
 */
function rebaseReaderControlLayout(session: ReaderControlSessionState,
  gesture: ReaderControlGestureState, compensation: ReaderControlLayoutCompensation,
  newAxis: ReaderControlMeasuredAxis,
  pointerScreenY: number = gesture.lastPointerScreenY): ReaderControlLayoutRebaseResult {
  const oldAxis = gesture.config.axis;
  if (!axisIsValid(oldAxis) || !axisIsValid(newAxis)) {
    return result(session, gesture, compensation, false, false, 'invalid-axis');
  }
  if (!Number.isFinite(pointerScreenY)) {
    return result(session, gesture, compensation, false, false, 'invalid-pointer');
  }
  if (!Number.isFinite(compensation.offsetY)) {
    return result(session, gesture, compensation, false, false, 'invalid-compensation');
  }
  if (sameAxis(oldAxis, newAxis)) return result(session, gesture, compensation, true, true, 'unchanged');
  const nextGesture = rebaseReaderControlGesture(gesture, newAxis, pointerScreenY);
  const held = session.heldPointerId >= 0;
  if (!held && session.transition === undefined && compensation.offsetY === 0) {
    // Responsive stable layout has no active process or held screen anchor.
    return result(session, nextGesture, compensation, true, false, 'stable-layout');
  }
  const oldY = readerControlGrabberScreenY(sampleReaderControlSession(session), oldAxis) + compensation.offsetY;
  let nextSession = session;
  let reason: ReaderControlLayoutRebaseReason = 'compensated-stable-hold';
  if (session.transition !== undefined) {
    const projected = projectReaderControlSpatialPath(session.transition, newAxis, oldY);
    // An explicit unreachable boundary is useful for MOVE, but resize must not
    // manufacture endpoint arrival: retain progress and translate the group.
    nextSession = rebaseReaderControlTransitionProgress(session,
      projected.reachable ? projected.progress : session.transition.progress, session.epoch);
    reason = projected.spatiallyStatic ? 'compensated-static-segment' : projected.reachable ?
      'projected' : 'compensated-outside-segment';
  }
  const nextY = readerControlGrabberScreenY(sampleReaderControlSession(nextSession), newAxis);
  let nextCompensation = createStoppedCompensation(compensation, oldY - nextY);
  if (!held) {
    const remainingDuration = compensation.running ?
      Math.max(0, compensation.durationMs - compensation.elapsedMs) : 0;
    // A residual remains explicitly represented when no positive return time
    // exists; the host may choose its supplied immediate-settlement policy later.
    const durationMs = nextSession.transition === undefined ? remainingDuration :
      nextSession.transition.durationMs;
    if (durationMs > 0) {
      nextCompensation = settleReaderControlLayoutCompensation(nextCompensation, nextSession, durationMs);
    }
  }
  return result(nextSession, nextGesture, nextCompensation, true, true, reason);
}
