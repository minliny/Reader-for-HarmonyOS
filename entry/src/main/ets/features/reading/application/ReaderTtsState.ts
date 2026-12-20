import {
  READER_TTS_RATE_MIN,
  READER_TTS_RATE_MAX,
  READER_TTS_RATE_STEP,
  READER_TTS_RATE_STEP_SCALE,
  isReaderTtsSupportedPlaybackRate,
  readerTtsSupportedPlaybackRates,
} from '../../../platform/contracts/ReaderTtsPlaybackRates.ts';
export {
  READER_TTS_RATE_MIN,
  READER_TTS_RATE_MAX,
  READER_TTS_RATE_STEP,
  READER_TTS_RATE_STEP_SCALE,
  isReaderTtsSupportedPlaybackRate,
  readerTtsSupportedPlaybackRates,
};

export type ReaderTtsSessionStatus =
  'uninitialized' | 'probing' | 'unavailable' | 'idle' | 'preparing' | 'playing' | 'paused' | 'resuming' |
  'interrupted' | 'stopping' | 'completed' | 'error' | 'failed';
export const READER_TTS_TIMER_MIN = 0;
/** Product timer range for an explicit duration (the UI uses five-minute steps). */
export const READER_TTS_TIMER_MAX_MINUTES = 180;
export const READER_TTS_TIMER_MAX_SECONDS = 59;
export const READER_TTS_TIMER_DEFAULT_MINUTES = 25;

/** A timer is either disabled, an absolute duration, or a one-shot chapter boundary. */
export type ReaderTtsTimerMode = 'off' | 'duration' | 'chapterEnd';

export type ReaderTtsPauseReason = 'user' | 'systemInterruption' | 'routeBackground' | 'deviceChange';

export type ReaderTtsStopReason =
  'user' | 'timer' | 'completed' | 'lifecycle' | 'contentChanged' | 'screenOff' |
  'systemInterruption' | 'engineUnavailable' | 'failureLimit' |
  'startFailed' | 'startTimeout' | 'utteranceFailed';

export type ReaderTtsContentVersion = number | string;

export function readerTtsChapterKey(sourceId: string, bookId: string, chapterIndex: number): string {
  return `${sourceId}\u0000${bookId}\u0000${chapterIndex}`;
}

export type ReaderTtsState = {
  status: ReaderTtsSessionStatus;
  sessionGeneration: number;
  utteranceGeneration: number;
  /** Explicit next/previous/seek intent; ordinary speech callbacks cannot rewind it. */
  positionGeneration?: number;
  contentVersion: ReaderTtsContentVersion;
  chapterKey?: string;
  chapterIndex?: number;
  sliceIndex?: number;
  totalSlices: number;
  charStart?: number;
  charEnd?: number;
  requestId?: string;
  rate: number;
  consecutiveFailures: number;
  timerDeadlineMs?: number;
  /** True when the sleep timer countdown is frozen while TTS playback is paused/interrupted. */
  timerPaused?: boolean;
  /** Remaining sleep timer milliseconds captured when paused/interrupted. */
  timerRemainingMs?: number;
  pauseReason?: ReaderTtsPauseReason;
  stopReason?: ReaderTtsStopReason;
  errorMessage?: string;
  /** True only after a real Host onStart callback was applied in this session. */
  audioStarted?: boolean;
};

export function createReaderTtsState(available: boolean = false): ReaderTtsState {
  return {
    status: available ? 'idle' : 'uninitialized',
    sessionGeneration: 0,
    utteranceGeneration: 0,
    contentVersion: 0,
    totalSlices: 0,
    rate: 1,
    consecutiveFailures: 0,
  };
}

export function readerTtsStateWithError(state: ReaderTtsState, errorMessage: string): ReaderTtsState {
  return { ...state, errorMessage };
}

/** Core queue APIs still take a coarse rate. The durable percentage keeps
 * the product's five-point rate precision across a restart. */
export function readerTtsCoreRateForMultiplier(rate: number): number {
  return Math.max(1, Math.min(10, Math.round(rate * 5)));
}

export function readerTtsRatePercentForMultiplier(rate: number): number {
  return Math.max(50, Math.min(200, Math.round(rate * 20) * 5));
}

export function readerTtsMultiplierForConfig(coreRate: number, ratePercent?: number): number {
  if (ratePercent !== undefined && Number.isSafeInteger(ratePercent) && ratePercent >= 50 && ratePercent <= 200) {
    return ratePercent / 100;
  }
  return Math.max(READER_TTS_RATE_MIN, Math.min(READER_TTS_RATE_MAX, coreRate / 5));
}
