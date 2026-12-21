
/**
 * Pure state for one automatic-page-turn session.
 *
 * This file deliberately owns no timer, ArkUI component, Reader Core command,
 * or Host capability. The reading surface supplies elapsed time and reports a
 * committed page turn; this state only makes those transitions deterministic.
 */
export type ReaderAutoPageStatus = 'stopped' | 'running' | 'paused';

export type ReaderAutoPagePauseReason = 'manual' | 'background' | 'touch' | 'chapterUnavailable';

export type ReaderAutoPageStopReason = 'manual' | 'bookEnd' | 'lifecycle' | 'catalogUnavailable';

export type ReaderAutoPageState = {
  status: ReaderAutoPageStatus;
  speedSeconds: number;
  remainingSeconds: number;
  generation: number;
  awaitingPageCommit: boolean;
  pauseReason: ReaderAutoPagePauseReason | undefined;
  stopReason: ReaderAutoPageStopReason | undefined;
};

export function createReaderAutoPageState(speedSeconds: number): ReaderAutoPageState {
  const speed = requirePositiveSeconds(speedSeconds, 'speedSeconds');
  return {
    status: 'stopped',
    speedSeconds: speed,
    remainingSeconds: speed,
    generation: 0,
    awaitingPageCommit: false,
    pauseReason: undefined,
    stopReason: undefined,
  };
}

export function startReaderAutoPage(state: ReaderAutoPageState): ReaderAutoPageState {
  if (state.status === 'running') {
    return state;
  }
  if (state.status === 'paused') {
    return resumeReaderAutoPage(state);
  }
  return {
    status: 'running',
    speedSeconds: state.speedSeconds,
    remainingSeconds: state.speedSeconds,
    generation: nextGeneration(state.generation),
    awaitingPageCommit: false,
    pauseReason: undefined,
    stopReason: undefined,
  };
}

export function pauseReaderAutoPage(
  state: ReaderAutoPageState,
  reason: ReaderAutoPagePauseReason,
): ReaderAutoPageState {
  if (state.status !== 'running') {
    return state;
  }
  return {
    status: 'paused',
    speedSeconds: state.speedSeconds,
    remainingSeconds: state.remainingSeconds,
    // A page commit already in flight must still be admitted. No countdown
    // timer remains live in that phase, so retaining its generation is safe.
    generation: state.awaitingPageCommit ? state.generation : nextGeneration(state.generation),
    awaitingPageCommit: state.awaitingPageCommit,
    pauseReason: reason,
    stopReason: undefined,
  };
}

export function resumeReaderAutoPage(state: ReaderAutoPageState): ReaderAutoPageState {
  if (state.status !== 'paused') {
    return state;
  }
  return {
    status: 'running',
    speedSeconds: state.speedSeconds,
    remainingSeconds: state.remainingSeconds,
    // As above, preserve the token of an in-flight page commit. Otherwise a
    // fresh generation prevents a delayed pre-pause countdown from firing.
    generation: state.awaitingPageCommit ? state.generation : nextGeneration(state.generation),
    awaitingPageCommit: state.awaitingPageCommit,
    pauseReason: undefined,
    stopReason: undefined,
  };
}

export function stopReaderAutoPage(
  state: ReaderAutoPageState,
  reason: ReaderAutoPageStopReason = 'manual',
): ReaderAutoPageState {
  if (state.status === 'stopped' && state.stopReason === reason) {
    return state;
  }
  return stoppedState(state, reason);
}

export function setReaderAutoPageSpeed(
  state: ReaderAutoPageState,
  speedSeconds: number,
): ReaderAutoPageState {
  const speed = requirePositiveSeconds(speedSeconds, 'speedSeconds');
  if (speed === state.speedSeconds) {
    return state;
  }
  return {
    status: state.status,
    speedSeconds: speed,
    // A new speed defines the next complete interval. While a page commit is
    // pending, the new interval begins only after that commit is admitted.
    remainingSeconds: state.awaitingPageCommit ? state.remainingSeconds : speed,
    generation: state.awaitingPageCommit ? state.generation : nextGeneration(state.generation),
    awaitingPageCommit: state.awaitingPageCommit,
    pauseReason: state.pauseReason,
    stopReason: state.stopReason,
  };
}

export function tickReaderAutoPage(
  state: ReaderAutoPageState,
  generation: number,
  elapsedSeconds: number = 1,
): ReaderAutoPageState {
  const elapsed = requirePositiveSeconds(elapsedSeconds, 'elapsedSeconds');
  if (generation !== state.generation || state.status !== 'running' || state.awaitingPageCommit) {
    return state;
  }
  const remaining = Math.max(0, state.remainingSeconds - elapsed);
  if (remaining === state.remainingSeconds) {
    return state;
  }
  return {
    status: state.status,
    speedSeconds: state.speedSeconds,
    remainingSeconds: remaining,
    generation: state.generation,
    awaitingPageCommit: remaining === 0,
    pauseReason: undefined,
    stopReason: undefined,
  };
}

export function isReaderAutoPageTurnDue(state: ReaderAutoPageState): boolean {
  return state.status === 'running' && state.awaitingPageCommit && state.remainingSeconds === 0;
}

/**
 * Admits the page commit associated with `generation` and starts a fresh
 * interval. A stale asynchronous commit cannot revive or mutate a newer
 * session generation.
 */
export function commitReaderAutoPageTurn(
  state: ReaderAutoPageState,
  generation: number,
): ReaderAutoPageState {
  if (generation !== state.generation || !state.awaitingPageCommit || state.status === 'stopped') {
    return state;
  }
  return {
    status: state.status,
    speedSeconds: state.speedSeconds,
    remainingSeconds: state.speedSeconds,
    generation: nextGeneration(state.generation),
    awaitingPageCommit: false,
    pauseReason: state.pauseReason,
    stopReason: undefined,
  };
}

/**
 * Rejects a prepared page turn which failed to commit and starts a complete
 * countdown interval. Only the admitted generation may recover the session;
 * a stale asynchronous failure cannot reset a newer timer.
 */
export function retryReaderAutoPageTurn(
  state: ReaderAutoPageState,
  generation: number,
): ReaderAutoPageState {
  if (generation !== state.generation || !state.awaitingPageCommit || state.status === 'stopped') {
    return state;
  }
  return {
    status: state.status,
    speedSeconds: state.speedSeconds,
    remainingSeconds: state.speedSeconds,
    generation: nextGeneration(state.generation),
    awaitingPageCommit: false,
    pauseReason: state.pauseReason,
    stopReason: undefined,
  };
}

/** Stops only the current generation when the reading surface reaches EOF. */
export function endReaderAutoPageAtBookEnd(
  state: ReaderAutoPageState,
  generation: number,
): ReaderAutoPageState {
  if (generation !== state.generation || state.status === 'stopped') {
    return state;
  }
  return stoppedState(state, 'bookEnd');
}

/**
 * Invalidates every outstanding timer/commit token when the owning reading
 * component leaves its lifecycle. This is intentionally a stopped state, not
 * a hidden running session.
 */
export function invalidateReaderAutoPageState(state: ReaderAutoPageState): ReaderAutoPageState {
  return stoppedState(state, 'lifecycle');
}

function stoppedState(
  state: ReaderAutoPageState,
  reason: ReaderAutoPageStopReason,
): ReaderAutoPageState {
  return {
    status: 'stopped',
    speedSeconds: state.speedSeconds,
    remainingSeconds: state.speedSeconds,
    generation: nextGeneration(state.generation),
    awaitingPageCommit: false,
    pauseReason: undefined,
    stopReason: reason,
  };
}

function nextGeneration(generation: number): number {
  return generation >= Number.MAX_SAFE_INTEGER ? 1 : generation + 1;
}

function requirePositiveSeconds(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${field} must be a positive safe integer`);
  }
  return value;
}

/**
 * Pure configuration bounds for the Phone Full Auto Page panel.
 *
 * Figma source `1764:10223` exposes a 0–180 minute wheel, a 0–59 second
 * wheel, a 2–20 second page interval, and a follow-highlight switch. This
 * file owns only those typed UI constraints; the reading experience remains
 * the sole owner of timers, page commits, and lifecycle interruption.
 */
export const READER_AUTO_PAGE_FULL_MIN_MINUTES = 0;
export const READER_AUTO_PAGE_FULL_MAX_MINUTES = 180;
export const READER_AUTO_PAGE_FULL_MIN_SECONDS = 0;
export const READER_AUTO_PAGE_FULL_MAX_SECONDS = 59;
export const READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS = 2;
export const READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS = 20;

export type ReaderAutoPageFullConfiguration = {
  timerMinutes: number;
  timerSeconds: number;
  speedSeconds: number;
  followHighlight: boolean;
};

export function normalizeReaderAutoPageSpeedSeconds(seconds: number): number {
  return clampInteger(Math.round(seconds), READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS, READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS);
}

export function createDefaultReaderAutoPageFullConfiguration(): ReaderAutoPageFullConfiguration {
  return {
    // Figma Phone Full endpoint `1771:10280` displays a real 15:00
    // selection. Keep the state and the rendered wheel on that same source
    // value instead of pairing a hard-coded summary with a 00:00 model.
    timerMinutes: 15,
    timerSeconds: 0,
    speedSeconds: 8,
    followHighlight: false,
  };
}

export function normalizeReaderAutoPageTimerValue(value: number, minutes: boolean): number {
  return minutes
    ? clampInteger(value, READER_AUTO_PAGE_FULL_MIN_MINUTES, READER_AUTO_PAGE_FULL_MAX_MINUTES)
    : clampInteger(value, READER_AUTO_PAGE_FULL_MIN_SECONDS, READER_AUTO_PAGE_FULL_MAX_SECONDS);
}

export function normalizeReaderAutoPageFullConfiguration(
  value: ReaderAutoPageFullConfiguration,
): ReaderAutoPageFullConfiguration {
  return {
    timerMinutes: normalizeReaderAutoPageTimerValue(value.timerMinutes, true),
    timerSeconds: normalizeReaderAutoPageTimerValue(value.timerSeconds, false),
    speedSeconds: clampInteger(value.speedSeconds,
      READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS, READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS),
    followHighlight: value.followHighlight === true,
  };
}

export function stepReaderAutoPageFullTimer(
  value: ReaderAutoPageFullConfiguration,
  unit: 'minutes' | 'seconds',
  delta: -1 | 1,
): ReaderAutoPageFullConfiguration {
  const current = normalizeReaderAutoPageFullConfiguration(value);
  if (unit === 'minutes') {
    current.timerMinutes = clampInteger(current.timerMinutes + delta,
      READER_AUTO_PAGE_FULL_MIN_MINUTES, READER_AUTO_PAGE_FULL_MAX_MINUTES);
  } else {
    current.timerSeconds = clampInteger(current.timerSeconds + delta,
      READER_AUTO_PAGE_FULL_MIN_SECONDS, READER_AUTO_PAGE_FULL_MAX_SECONDS);
  }
  return current;
}

export function setReaderAutoPageFullSpeed(
  value: ReaderAutoPageFullConfiguration,
  speedSeconds: number,
): ReaderAutoPageFullConfiguration {
  const current = normalizeReaderAutoPageFullConfiguration(value);
  current.speedSeconds = clampInteger(speedSeconds,
    READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS, READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS);
  return current;
}

export function setReaderAutoPageFullFollowHighlight(
  value: ReaderAutoPageFullConfiguration,
  followHighlight: boolean,
): ReaderAutoPageFullConfiguration {
  const current = normalizeReaderAutoPageFullConfiguration(value);
  current.followHighlight = followHighlight;
  return current;
}

export function formatReaderAutoPageFullWheelValue(value: number): string {
  const normalized = Math.max(0, Math.trunc(value));
  return normalized < 10 ? `0${normalized}` : `${normalized}`;
}

export function readerAutoPageFullTimerDurationSeconds(
  value: ReaderAutoPageFullConfiguration,
): number {
  const normalized = normalizeReaderAutoPageFullConfiguration(value);
  return (normalized.timerMinutes * 60) + normalized.timerSeconds;
}

export function formatReaderAutoPageFullTimerSummary(
  value: ReaderAutoPageFullConfiguration,
): string {
  const normalized = normalizeReaderAutoPageFullConfiguration(value);
  return `${formatReaderAutoPageFullWheelValue(normalized.timerMinutes)}:` +
    formatReaderAutoPageFullWheelValue(normalized.timerSeconds);
}

function clampInteger(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) {
    return minimum;
  }
  return Math.max(minimum, Math.min(maximum, Math.trunc(value)));
}

export interface ReaderAutoPageSpeedPreviewState {
  readonly previewSpeed: number;
  readonly pendingSpeed: number;
  readonly generation: number;
}

export function createReaderAutoPageSpeedPreviewState(): ReaderAutoPageSpeedPreviewState {
  return { previewSpeed: -1, pendingSpeed: -1, generation: 0 };
}

export function clearReaderAutoPageSpeedPreview(
  state: ReaderAutoPageSpeedPreviewState,
): ReaderAutoPageSpeedPreviewState {
  return {
    previewSpeed: -1,
    pendingSpeed: -1,
    generation: nextGeneration(state.generation),
  };
}

export function beginReaderAutoPageSpeedPreview(
  state: ReaderAutoPageSpeedPreviewState,
  speedSeconds: number,
): ReaderAutoPageSpeedPreviewState {
  if (!Number.isFinite(speedSeconds)) {
    return clearReaderAutoPageSpeedPreview(state);
  }
  return {
    previewSpeed: normalizeReaderAutoPageSpeedSeconds(speedSeconds),
    pendingSpeed: state.pendingSpeed,
    generation: state.generation,
  };
}

export function effectiveReaderAutoPageSpeed(
  committedSpeed: number,
  state: ReaderAutoPageSpeedPreviewState,
): number {
  if (state.previewSpeed >= READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS) return state.previewSpeed;
  if (state.pendingSpeed >= READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS) return state.pendingSpeed;
  return normalizeReaderAutoPageSpeedSeconds(committedSpeed);
}

/**
 * Computes actual AutoPage turn countdown progress (0..100%) when active and
 * remainingSeconds is known, or -1 when stopped or timer progress is unavailable.
 * Speed-setting ratios are never reported as playback progress.
 */
export function readerAutoPageTimerProgressPercent(
  status: ReaderAutoPageStatus,
  speedSeconds: number,
  remainingSeconds?: number,
  awaitingPageCommit: boolean = false,
): number {
  if (status === 'stopped') return -1;
  if (
    remainingSeconds === undefined ||
    !Number.isFinite(remainingSeconds) ||
    !Number.isFinite(speedSeconds) ||
    speedSeconds <= 0
  ) {
    return -1;
  }
  const elapsed = awaitingPageCommit ? speedSeconds : Math.max(0, speedSeconds - remainingSeconds);
  return Math.min(100, Math.max(0, Math.round((elapsed / speedSeconds) * 100)));
}
