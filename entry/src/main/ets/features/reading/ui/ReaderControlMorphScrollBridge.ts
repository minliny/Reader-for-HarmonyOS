import {
  advanceReaderControlMorphScroll,
  observeReaderControlMorphScroll,
  readerControlMorphScrollAllowsNative,
  readerControlMorphScrollTranslation,
  sampleReaderControlMorphScrollPath,
  type ReaderControlMorphScrollPath,
  type ReaderControlMorphScrollState,
} from './ReaderControlMorphScroll';

export interface ReaderControlMorphScrollBridgeState {
  scrollMotion: ReaderControlMorphScrollState;
  minimumScrollPath: ReaderControlMorphScrollPath | undefined;
  minimumQuickScrollOffset: number;
}

export interface ReaderControlMorphScrollSyncContext {
  readonly offset: number | undefined;
  readonly progress: number;
  readonly motionProgress: number;
  readonly inputEnabled: boolean;
  readonly quickPresentation: boolean;
  readonly scrollToY: (yOffset: number) => void;
  readonly onFullDidScroll: () => void;
}

export function syncReaderControlMorphScrollState(
  state: ReaderControlMorphScrollBridgeState,
  context: ReaderControlMorphScrollSyncContext,
): void {
  const offset = context.offset;
  if (offset === undefined || !Number.isFinite(offset)) return;
  const path = state.minimumScrollPath;
  if (path !== undefined) {
    const target = sampleReaderControlMorphScrollPath(path, context.progress);
    state.scrollMotion = observeReaderControlMorphScroll(state.scrollMotion, offset, false);
    if (Math.abs(offset - target) > 0.1) context.scrollToY(target);
    if (context.inputEnabled && (context.progress === 0 || context.progress === 1)) {
      state.minimumQuickScrollOffset = context.progress === 0 ? path.quickOffset : 0;
      state.minimumScrollPath = undefined;
    }
    return;
  }
  if (context.quickPresentation) {
    state.scrollMotion = observeReaderControlMorphScroll(state.scrollMotion, offset, false);
    state.minimumQuickScrollOffset = offset;
    return;
  }
  const update = advanceReaderControlMorphScroll(
    state.scrollMotion,
    context.motionProgress,
    context.inputEnabled,
    offset,
  );
  state.scrollMotion = update.state;
  if (update.targetOffset !== undefined) {
    context.scrollToY(update.targetOffset);
    context.onFullDidScroll();
  }
}

export function observeReaderControlFullScrollOffset(
  state: ReaderControlMorphScrollBridgeState,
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
  state: ReaderControlMorphScrollBridgeState,
  y: number,
  isScrollerSource: boolean,
  quickInput: boolean,
  fullInput: boolean,
): number {
  if (quickInput || (state.minimumScrollPath !== undefined && isScrollerSource)) return y;
  return readerControlMorphScrollAllowsNative(state.scrollMotion, fullInput, isScrollerSource) ? y : 0;
}

export function resolveReaderControlSharedScrollTranslation(
  state: ReaderControlMorphScrollBridgeState,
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
