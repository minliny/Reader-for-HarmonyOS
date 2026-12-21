/** Pure gesture-state and page-turn outcome model shared across reading application, presentation, and UI. */
export type ReaderPageTurnDirection = 'previous' | 'next';

export type ReaderPageTapIntent = ReaderPageTurnDirection | 'control';

export type ReaderPageTurnOutcome =
  | { kind: 'started' }
  | { kind: 'busy' }
  | { kind: 'preparing' }
  | { kind: 'boundary'; edge: 'start' | 'end' }
  | { kind: 'blocked'; reason: 'overlay' | 'control' | 'lifecycle' | 'catalogUnavailable' };

export type ReaderPageGesturePhase = 'idle' | 'tracking' | 'dragging' | 'settling';
export type ReaderPageGestureAxis = 'undecided' | 'horizontal' | 'vertical';
export type ReaderPageGestureOwner = 'undecided' | 'horizontalPage' | 'bookmark' | 'longPress';
export type ReaderPageGestureSettleTarget = 'commit' | 'rollback';

export type ReaderPageGestureState = {
  phase: ReaderPageGesturePhase;
  active: boolean;
  consumed: boolean;
  owner: ReaderPageGestureOwner;
  direction: ReaderPageTurnDirection | undefined;
  currentDirection: ReaderPageTurnDirection | undefined;
  axis: ReaderPageGestureAxis;
  verticalPrevious: boolean;
  allowLongPress: boolean;
  viewportWidth: number;
  viewportHeight: number;
  currentOffsetX: number;
  currentOffsetY: number;
  /** Physical touch-target vp, independent from the page-stage scale. */
  inputOffsetX: number;
  inputOffsetY: number;
  lastOffsetX: number;
  lastOffsetY: number;
  velocityX: number;
  velocityY: number;
  startEventTimeMs: number;
  eventTimeMs: number;
  startLocalX: number;
  startLocalY: number;
  currentLocalX: number;
  currentLocalY: number;
  maxDistance2D: number;
  progress: number;
  bookmarkOffsetY: number;
  bookmarkPreviewChanged: boolean;
  settleTarget: ReaderPageGestureSettleTarget | undefined;
  reversed: boolean;
};

export type ReaderPageGestureDecision = {
  state: ReaderPageGestureState;
  direction: ReaderPageTurnDirection | undefined;
  bookmarkChanged: boolean;
};

export function createIdleReaderPageGestureState(consumed: boolean = false): ReaderPageGestureState {
  return {
    phase: 'idle', active: false, consumed, owner: 'undecided', direction: undefined,
    currentDirection: undefined, axis: 'undecided', verticalPrevious: false, allowLongPress: true,
    viewportWidth: 0, viewportHeight: 0, currentOffsetX: 0, currentOffsetY: 0,
    inputOffsetX: 0, inputOffsetY: 0,
    lastOffsetX: 0, lastOffsetY: 0, velocityX: 0, velocityY: 0,
    startEventTimeMs: 0, eventTimeMs: 0, startLocalX: 0, startLocalY: 0,
    currentLocalX: 0, currentLocalY: 0, maxDistance2D: 0, progress: 0,
    bookmarkOffsetY: 0, bookmarkPreviewChanged: false,
    settleTarget: undefined, reversed: false,
  };
}

export function createReaderPageGestureState(): ReaderPageGestureState {
  return createIdleReaderPageGestureState(false);
}

export function completeReaderPageGestureSettlement(state: ReaderPageGestureState): ReaderPageGestureState {
  return state.phase === 'settling' ? createIdleReaderPageGestureState(false) : state;
}
