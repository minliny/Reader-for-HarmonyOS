import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import type { ReaderTtsSessionStatus } from '../application/ReaderTtsState';

export type ReaderSessionCapsuleType = 'autoPage' | 'tts';
export type ReaderSessionCapsuleState = 'preparing' | 'playing' | 'paused';

export const READER_SESSION_CAPSULE_HEIGHT = 24;
const AUTO_PAGE_CAPSULE_MIN_WIDTH = 96;
const TTS_CAPSULE_MIN_WIDTH = 94;

export function readerSessionCapsuleMinimumWidth(type: ReaderSessionCapsuleType): number {
  return type === 'autoPage' ? AUTO_PAGE_CAPSULE_MIN_WIDTH : TTS_CAPSULE_MIN_WIDTH;
}

export type ReaderSessionCapsuleInput = {
  mounted: boolean;
  exitRequested: boolean;
  pageReady: boolean;
  controlObscured: boolean;
  interactionBlocked: boolean;
  controlVisible: boolean;
  autoPageStatus: ReaderAutoPageStatus;
  autoPageRemainingSeconds: number;
  ttsStatus: ReaderTtsSessionStatus;
};

export type ReaderSessionCapsuleSnapshot = {
  type: ReaderSessionCapsuleType;
  sessionState: ReaderSessionCapsuleState;
  countdown: number;
};

/** Preparing preserves the authored geometry and reports the honest business state. */
export function deriveReaderSessionCapsule(
  input: ReaderSessionCapsuleInput,
): ReaderSessionCapsuleSnapshot | undefined {
  if (!input.mounted || input.exitRequested || !input.pageReady || input.controlObscured ||
    input.interactionBlocked || input.controlVisible) {
    return undefined;
  }
  if (input.autoPageStatus === 'running' || input.autoPageStatus === 'paused') {
    return {
      type: 'autoPage',
      sessionState: input.autoPageStatus === 'running' ? 'playing' : 'paused',
      countdown: normalizedCountdown(input.autoPageRemainingSeconds),
    };
  }
  if (input.ttsStatus === 'preparing' || input.ttsStatus === 'resuming') {
    return { type: 'tts', sessionState: 'preparing', countdown: 0 };
  }
  if (input.ttsStatus === 'playing') {
    return { type: 'tts', sessionState: 'playing', countdown: 0 };
  }
  if (input.ttsStatus === 'paused' || input.ttsStatus === 'interrupted') {
    return { type: 'tts', sessionState: 'paused', countdown: 0 };
  }
  return undefined;
}

/** A stopping TTS session still owns its audio/runtime teardown. */
export function readerTtsSessionBlocksAutoPageStart(status: ReaderTtsSessionStatus): boolean {
  return status === 'preparing' || status === 'playing' || status === 'paused' || status === 'resuming' ||
    status === 'interrupted' || status === 'stopping';
}

function normalizedCountdown(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

type ReaderSessionCapsuleColor = 'surface' | 'border' | 'ink' | 'primary' | 'onPrimary';

const CAPSULE_COLOR_ROLES: Record<ReaderSessionCapsuleColor, ReaderAppColorRole> = {
  surface: 'app.sessionCapsule.surface',
  border: 'app.sessionCapsule.border',
  ink: 'app.sessionCapsule.ink',
  primary: 'TOK_READ_PRIMARY',
  onPrimary: 'app.sessionCapsule.onPrimary',
};

/** The standing capsule and its launch actor use the same theme roles. */
export function readerSessionCapsuleColor(color: ReaderSessionCapsuleColor, scheme: string, override: string = ''): string {
  return override.length > 0 ? override : readerAppColor(CAPSULE_COLOR_ROLES[color], scheme);
}
