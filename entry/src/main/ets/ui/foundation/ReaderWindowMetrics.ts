export * from '@reader/foundation-contracts';

import type { ReaderDisplayCornerVp, ReaderInsetsVp, ReaderKeyboardAreaVp, ReaderRectVp,
  ReaderWindowMetricsSnapshot } from '@reader/foundation-contracts';

function sameRectVp(a: ReaderRectVp, b: ReaderRectVp): boolean {
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

export function nextReaderWindowRevision(value: number): number {
  return value >= Number.MAX_SAFE_INTEGER ? 1 : value + 1;
}

function sameKeyboardAreaVp(a: ReaderKeyboardAreaVp, b: ReaderKeyboardAreaVp): boolean {
  return a.available === b.available && a.visible === b.visible && a.rects.length === b.rects.length &&
    a.rects.every((rect: ReaderRectVp, index: number): boolean =>
      sameRectVp(rect, b.rects[index]));
}

function sameCornerVp(a: ReaderDisplayCornerVp, b: ReaderDisplayCornerVp): boolean {
  return a.x === b.x && a.y === b.y && a.radius === b.radius;
}

function sameRectVpArray(a: ReaderRectVp[], b: ReaderRectVp[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!sameRectVp(a[i], b[i])) return false;
  }
  return true;
}

function sameInsetsVp(a: ReaderInsetsVp, b: ReaderInsetsVp): boolean {
  return a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
}

export interface ReaderWindowRevisionChanges {
  layout: boolean;
  avoidance: boolean;
}

export function readerWindowRevisionChanges(previous: ReaderWindowMetricsSnapshot,
  next: ReaderWindowMetricsSnapshot): ReaderWindowRevisionChanges {
  return {
    layout: !previous.ready ||
      !sameRectVp(previous.windowRect, next.windowRect) ||
      !sameRectVp(previous.globalRect, next.globalRect) ||
      previous.foldable !== next.foldable || previous.foldStatus !== next.foldStatus ||
      !sameRectVpArray(previous.foldCreaseRects, next.foldCreaseRects) ||
      previous.densityPixels !== next.densityPixels || previous.systemFontScale !== next.systemFontScale,
    avoidance: !previous.ready ||
      previous.statusBarHeight !== next.statusBarHeight ||
      previous.stableSafeBottom !== next.stableSafeBottom ||
      previous.stableVisualSafeBottom !== next.stableVisualSafeBottom ||
      previous.stableSafeTop !== next.stableSafeTop ||
      previous.stableVisualSafeTop !== next.stableVisualSafeTop ||
      !sameRectVp(previous.statusBarRect, next.statusBarRect) ||
      !sameRectVp(previous.statusBarCutoutRect, next.statusBarCutoutRect) ||
      !sameCornerVp(previous.topLeftCorner, next.topLeftCorner) ||
      !sameCornerVp(previous.topRightCorner, next.topRightCorner) ||
      !sameInsetsVp(previous.systemInsets, next.systemInsets) ||
      !sameInsetsVp(previous.cutoutInsets, next.cutoutInsets) ||
      !sameInsetsVp(previous.gestureInsets, next.gestureInsets) ||
      !sameInsetsVp(previous.navigationInsets, next.navigationInsets) ||
      !sameInsetsVp(previous.keyboardInsets, next.keyboardInsets) ||
      !sameKeyboardAreaVp(previous.keyboardArea, next.keyboardArea),
  };
}
