/** Runtime scroll adaptation, separate from the authored actor geometry/clock.
 * S freezes the real Full position when input hands over to the morph; N is
 * the actual native offset. Shared actors draw at authoredY-S*p, Full-only
 * actors at authoredY-S. A completed, untouched Quick discards S. Reaching
 * p=0 while held does not: the same gesture can still reverse continuously.
 */
export interface ReaderControlMorphScrollState {
  fullScrollOffset: number;
  nativeScrollOffset: number;
  fullScrollActive: boolean;
  resettingFullScroll: boolean;
}

export interface ReaderControlMorphScrollUpdate {
  state: ReaderControlMorphScrollState;
  targetOffset?: number;
}

/** Row-based lists may also scroll in Quick. A new expansion converges from
 * its current Quick row to Full top; a collapse converges from current Full
 * row to Quick top. Keep this immutable path until an untouched endpoint. */
export interface ReaderControlMorphScrollPath { quickOffset: number; fullOffset: number; }
export function readerControlMorphScrollPath(start: number, currentOffset: number): ReaderControlMorphScrollPath {
  const value = offset(currentOffset, 0);
  return { quickOffset: start === 0 ? value : 0, fullOffset: start === 1 ? value : 0 };
}
export function sampleReaderControlMorphScrollPath(path: ReaderControlMorphScrollPath, progress: number): number {
  return path.quickOffset + (path.fullOffset - path.quickOffset) * Math.max(0, Math.min(1, progress));
}

function offset(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : fallback;
}

export function createReaderControlMorphScroll(): ReaderControlMorphScrollState {
  return { fullScrollOffset: 0, nativeScrollOffset: 0, fullScrollActive: false, resettingFullScroll: false };
}

export function observeReaderControlMorphScroll(state: ReaderControlMorphScrollState,
  nativeOffset: number, fullInput: boolean): ReaderControlMorphScrollState {
  const native = offset(nativeOffset, state.nativeScrollOffset);
  const anchor = fullInput && !state.resettingFullScroll ? native : state.fullScrollOffset;
  const resetting = state.resettingFullScroll && native !== 0;
  if (native === state.nativeScrollOffset && anchor === state.fullScrollOffset &&
    resetting === state.resettingFullScroll) return state;
  return { fullScrollOffset: anchor, nativeScrollOffset: native,
    fullScrollActive: state.fullScrollActive, resettingFullScroll: resetting };
}

export function advanceReaderControlMorphScroll(state: ReaderControlMorphScrollState,
  progress: number, inputEnabled: boolean, nativeOffset: number): ReaderControlMorphScrollUpdate {
  const full = progress === 1 && inputEnabled;
  const measured = observeReaderControlMorphScroll(state, nativeOffset, full || state.fullScrollActive);
  let anchor = measured.fullScrollOffset;
  let resetting = measured.resettingFullScroll;
  let target: number | undefined = undefined;
  // Same-position, non-animated handoff cancels inertia, not a rewind.
  if (state.fullScrollActive && !full) target = measured.nativeScrollOffset;
  if (progress === 0 && inputEnabled && anchor > 0) {
    anchor = 0;
    resetting = measured.nativeScrollOffset !== 0;
    target = 0;
  }
  if (anchor === state.fullScrollOffset && measured.nativeScrollOffset === state.nativeScrollOffset &&
    full === state.fullScrollActive && resetting === state.resettingFullScroll) return { state: state, targetOffset: target };
  return { state: { fullScrollOffset: anchor, nativeScrollOffset: measured.nativeScrollOffset,
    fullScrollActive: full, resettingFullScroll: resetting }, targetOffset: target };
}

export function readerControlMorphScrollTranslation(state: ReaderControlMorphScrollState,
  progress: number, role: 'shared' | 'fullOnly' | 'quickOnly' = 'shared'): number {
  return state.nativeScrollOffset - state.fullScrollOffset *
    (role === 'fullOnly' ? 1 : role === 'quickOnly' ? 0 : progress);
}

export function readerControlMorphScrollExtent(state: ReaderControlMorphScrollState): number {
  return Math.max(state.fullScrollOffset, state.nativeScrollOffset);
}

export function readerControlMorphScrollAllowsNative(state: ReaderControlMorphScrollState,
  fullInput: boolean, programmatic: boolean): boolean {
  return fullInput || (state.resettingFullScroll && programmatic);
}

export interface ReaderControlMorphScrollViewport {
  scrollMotion: ReaderControlMorphScrollState;
  minimumScrollPath: ReaderControlMorphScrollPath | undefined;
  minimumQuickScrollOffset: number;
}

export interface ReaderControlMorphScrollHandoff {
  targetOffset: number;
  readBackFullScroll: boolean;
}

export function syncReaderControlMorphScrollState(state: ReaderControlMorphScrollViewport,
  offset: number | undefined, progress: number, motionProgress: number,
  inputEnabled: boolean, quickPresentation: boolean): ReaderControlMorphScrollHandoff | undefined {
  if (offset === undefined || !Number.isFinite(offset)) return undefined;
  const path = state.minimumScrollPath;
  if (path !== undefined) {
    const target = sampleReaderControlMorphScrollPath(path, progress);
    state.scrollMotion = observeReaderControlMorphScroll(state.scrollMotion, offset, false);
    if (inputEnabled && (progress === 0 || progress === 1)) {
      state.minimumQuickScrollOffset = progress === 0 ? path.quickOffset : 0;
      state.minimumScrollPath = undefined;
    }
    return Math.abs(offset - target) > 0.1 ? { targetOffset: target, readBackFullScroll: false } : undefined;
  }
  if (quickPresentation) {
    state.scrollMotion = observeReaderControlMorphScroll(state.scrollMotion, offset, false);
    state.minimumQuickScrollOffset = offset;
    return undefined;
  }
  const update = advanceReaderControlMorphScroll(state.scrollMotion, motionProgress, inputEnabled, offset);
  state.scrollMotion = update.state;
  return update.targetOffset !== undefined ? { targetOffset: update.targetOffset, readBackFullScroll: true } : undefined;
}

export function observeReaderControlFullScrollOffset(
  state: ReaderControlMorphScrollViewport,
  offset: number | undefined,
  fullInput: boolean,
  quickPresentation: boolean,
): boolean {
  if (offset === undefined || !Number.isFinite(offset)) return false;
  state.scrollMotion = observeReaderControlMorphScroll(state.scrollMotion, offset, fullInput);
  if (quickPresentation) state.minimumQuickScrollOffset = offset;
  return true;
}

export function resolveReaderControlNativeScrollY(
  state: ReaderControlMorphScrollViewport,
  y: number,
  isScrollerSource: boolean,
  quickInput: boolean,
  fullInput: boolean,
): number {
  if (quickInput || (state.minimumScrollPath !== undefined && isScrollerSource)) return y;
  return readerControlMorphScrollAllowsNative(state.scrollMotion, fullInput, isScrollerSource) ? y : 0;
}

export function resolveReaderControlSharedScrollTranslation(
  state: ReaderControlMorphScrollViewport,
  progress: number,
  motionProgress: number,
  quickPresentation: boolean,
): number {
  if (state.minimumScrollPath !== undefined) {
    return state.scrollMotion.nativeScrollOffset -
      sampleReaderControlMorphScrollPath(state.minimumScrollPath, progress);
  }
  if (quickPresentation) return 0;
  return readerControlMorphScrollTranslation(state.scrollMotion, motionProgress);
}
