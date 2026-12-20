/**
 * Window facts normalized to ArkUI logical pixels (vp).
 *
 * The platform owner publishes one immutable snapshot. Feature components may
 * derive layout from it, but must never query Window APIs or mix px with vp.
 */
export class ReaderRectVp {
  left: number;
  top: number;
  width: number;
  height: number;

  constructor(left: number = 0, top: number = 0, width: number = 0, height: number = 0) {
    this.left = left;
    this.top = top;
    this.width = width;
    this.height = height;
  }
}

export class ReaderInsetsVp {
  left: number;
  top: number;
  right: number;
  bottom: number;

  constructor(left: number = 0, top: number = 0, right: number = 0, bottom: number = 0) {
    this.left = left;
    this.top = top;
    this.right = right;
    this.bottom = bottom;
  }
}

/** Public display geometry, in this window's logical coordinate space. */
export class ReaderDisplayCornerVp {
  x: number;
  y: number;
  radius: number;
  constructor(x: number = 0, y: number = 0, radius: number = 0) {
    this.x = x; this.y = y; this.radius = radius;
  }
}

/** One TYPE_KEYBOARD receipt. Empty-but-available differs from a failed read. */
export class ReaderKeyboardAreaVp {
  available: boolean;
  visible: boolean;
  rects: ReaderRectVp[];
  constructor(available: boolean = false, visible: boolean = false, rects: ReaderRectVp[] = []) {
    this.available = available; this.visible = visible; this.rects = rects;
  }
}

export type ReaderFoldStatus = 'unknown' | 'expanded' | 'folded' | 'halfFolded';

export interface ReaderFoldCreaseBand {
  readonly left: number;
  readonly right: number;
  readonly width: number;
}

export interface ReaderWideSettingsSplitLayout {
  readonly railWidth: number;
  readonly gap: number;
}

export class ReaderWindowMetricsSnapshot {
  windowRect: ReaderRectVp;
  globalRect: ReaderRectVp;
  systemInsets: ReaderInsetsVp;
  cutoutInsets: ReaderInsetsVp;
  gestureInsets: ReaderInsetsVp;
  navigationInsets: ReaderInsetsVp;
  keyboardInsets: ReaderInsetsVp;
  keyboardArea: ReaderKeyboardAreaVp;
  densityPixels: number;
  systemFontScale: number;
  revision: number;
  ready: boolean;
  statusBarHeight: number;
  statusBarRect: ReaderRectVp;
  statusBarCutoutRect: ReaderRectVp;
  topLeftCorner: ReaderDisplayCornerVp;
  topRightCorner: ReaderDisplayCornerVp;
  /** Last nonimmersive interactive bottom band for the current window geometry. */
  stableSafeBottom: number;
  stableVisualSafeBottom: number;
  /** Last nonimmersive interactive top band for the current window geometry. */
  stableSafeTop: number;
  stableVisualSafeTop: number;
  /** Last nonimmersive interactive left/right bands for the current window geometry. */
  stableSafeLeft: number;
  stableVisualSafeLeft: number;
  stableSafeRight: number;
  stableVisualSafeRight: number;
  foldable: boolean;
  foldStatus: ReaderFoldStatus;
  foldCreaseRects: ReaderRectVp[];

  constructor(
    windowRect: ReaderRectVp = new ReaderRectVp(),
    globalRect: ReaderRectVp = new ReaderRectVp(),
    systemInsets: ReaderInsetsVp = new ReaderInsetsVp(),
    cutoutInsets: ReaderInsetsVp = new ReaderInsetsVp(),
    gestureInsets: ReaderInsetsVp = new ReaderInsetsVp(),
    navigationInsets: ReaderInsetsVp = new ReaderInsetsVp(),
    keyboardInsets: ReaderInsetsVp = new ReaderInsetsVp(),
    densityPixels: number = 1,
    systemFontScale: number = 1,
    revision: number = 0,
    ready: boolean = false,
    statusBarHeight: number = systemInsets.top,
    statusBarRect: ReaderRectVp = new ReaderRectVp(0, 0, windowRect.width, statusBarHeight),
    statusBarCutoutRect: ReaderRectVp = new ReaderRectVp(),
    topLeftCorner: ReaderDisplayCornerVp = new ReaderDisplayCornerVp(),
    topRightCorner: ReaderDisplayCornerVp = new ReaderDisplayCornerVp(),
    keyboardArea: ReaderKeyboardAreaVp = new ReaderKeyboardAreaVp(),
    stableSafeBottom: number = Math.max(finiteInset(systemInsets.bottom), finiteInset(cutoutInsets.bottom),
      finiteInset(gestureInsets.bottom), finiteInset(navigationInsets.bottom)),
    stableVisualSafeBottom: number = Math.max(finiteInset(systemInsets.bottom), finiteInset(cutoutInsets.bottom)),
    stableSafeTop: number = Math.max(finiteInset(systemInsets.top), finiteInset(cutoutInsets.top),
      finiteInset(gestureInsets.top), finiteInset(navigationInsets.top)),
    stableVisualSafeTop: number = Math.max(finiteInset(systemInsets.top), finiteInset(cutoutInsets.top)),
    foldable: boolean = false,
    foldStatus: ReaderFoldStatus = 'unknown',
    foldCreaseRects: ReaderRectVp[] = [],
    stableSafeLeft: number = Math.max(finiteInset(systemInsets.left), finiteInset(cutoutInsets.left),
      finiteInset(gestureInsets.left), finiteInset(navigationInsets.left)),
    stableVisualSafeLeft: number = Math.max(finiteInset(systemInsets.left), finiteInset(cutoutInsets.left)),
    stableSafeRight: number = Math.max(finiteInset(systemInsets.right), finiteInset(cutoutInsets.right),
      finiteInset(gestureInsets.right), finiteInset(navigationInsets.right)),
    stableVisualSafeRight: number = Math.max(finiteInset(systemInsets.right), finiteInset(cutoutInsets.right)),
  ) {
    this.windowRect = windowRect;
    this.globalRect = globalRect;
    this.systemInsets = systemInsets;
    this.cutoutInsets = cutoutInsets;
    this.gestureInsets = gestureInsets;
    this.navigationInsets = navigationInsets;
    this.keyboardInsets = keyboardInsets;
    this.keyboardArea = keyboardArea;
    this.densityPixels = densityPixels;
    this.systemFontScale = systemFontScale;
    this.revision = revision;
    this.ready = ready;
    this.statusBarHeight = Math.max(0, statusBarHeight);
    this.statusBarRect = statusBarRect;
    this.statusBarCutoutRect = statusBarCutoutRect;
    this.topLeftCorner = topLeftCorner;
    this.topRightCorner = topRightCorner;
    this.stableVisualSafeBottom = finiteInset(stableVisualSafeBottom);
    this.stableSafeBottom = Math.max(this.stableVisualSafeBottom, finiteInset(stableSafeBottom));
    this.stableVisualSafeTop = finiteInset(stableVisualSafeTop);
    this.stableSafeTop = Math.max(this.stableVisualSafeTop, finiteInset(stableSafeTop));
    this.stableVisualSafeLeft = finiteInset(stableVisualSafeLeft);
    this.stableSafeLeft = Math.max(this.stableVisualSafeLeft, finiteInset(stableSafeLeft));
    this.stableVisualSafeRight = finiteInset(stableVisualSafeRight);
    this.stableSafeRight = Math.max(this.stableVisualSafeRight, finiteInset(stableSafeRight));
    this.foldable = foldable;
    this.foldStatus = foldStatus;
    this.foldCreaseRects = foldCreaseRects;
  }
}

export function createDefaultReaderWindowMetrics(): ReaderWindowMetricsSnapshot {
  return new ReaderWindowMetricsSnapshot();
}

function finiteInset(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/** Visual-safe edges exclude only pixels that cannot safely display content. */
export function readerVisualSafeLeft(metrics: ReaderWindowMetricsSnapshot): number {
  return Math.max(
    finiteInset(metrics.systemInsets.left),
    finiteInset(metrics.cutoutInsets.left),
  );
}

export function readerVisualSafeTop(metrics: ReaderWindowMetricsSnapshot): number {
  return Math.max(
    finiteInset(metrics.systemInsets.top),
    finiteInset(metrics.cutoutInsets.top),
  );
}

export function readerVisualSafeRight(metrics: ReaderWindowMetricsSnapshot): number {
  return Math.max(
    finiteInset(metrics.systemInsets.right),
    finiteInset(metrics.cutoutInsets.right),
  );
}

export function readerVisualSafeBottom(metrics: ReaderWindowMetricsSnapshot): number {
  return Math.max(
    finiteInset(metrics.systemInsets.bottom),
    finiteInset(metrics.cutoutInsets.bottom),
  );
}

export function readerVisualSafeInsets(metrics: ReaderWindowMetricsSnapshot): ReaderInsetsVp {
  return new ReaderInsetsVp(
    readerVisualSafeLeft(metrics),
    readerVisualSafeTop(metrics),
    readerVisualSafeRight(metrics),
    readerVisualSafeBottom(metrics),
  );
}

/** Interactive-safe edges also avoid gesture/navigation ownership. */
export function readerInteractiveSafeLeft(
  metrics: ReaderWindowMetricsSnapshot,
  includeKeyboard: boolean = false,
): number {
  return Math.max(
    readerVisualSafeLeft(metrics),
    finiteInset(metrics.gestureInsets.left),
    finiteInset(metrics.navigationInsets.left),
    includeKeyboard ? finiteInset(metrics.keyboardInsets.left) : 0,
  );
}

export function readerInteractiveSafeTop(
  metrics: ReaderWindowMetricsSnapshot,
  includeKeyboard: boolean = false,
): number {
  return Math.max(
    readerVisualSafeTop(metrics),
    finiteInset(metrics.gestureInsets.top),
    finiteInset(metrics.navigationInsets.top),
    includeKeyboard ? finiteInset(metrics.keyboardInsets.top) : 0,
  );
}

export function readerInteractiveSafeRight(
  metrics: ReaderWindowMetricsSnapshot,
  includeKeyboard: boolean = false,
): number {
  return Math.max(
    readerVisualSafeRight(metrics),
    finiteInset(metrics.gestureInsets.right),
    finiteInset(metrics.navigationInsets.right),
    includeKeyboard ? finiteInset(metrics.keyboardInsets.right) : 0,
  );
}

export function readerContentSafeTop(metrics: ReaderWindowMetricsSnapshot): number {
  return readerVisualSafeTop(metrics);
}

export function readerContentSafeHorizontal(metrics: ReaderWindowMetricsSnapshot): number {
  return Math.max(
    readerVisualSafeLeft(metrics),
    readerVisualSafeRight(metrics),
  );
}

export function readerInteractiveSafeBottom(
  metrics: ReaderWindowMetricsSnapshot,
  includeKeyboard: boolean = false,
): number {
  return Math.max(
    readerVisualSafeBottom(metrics),
    finiteInset(metrics.gestureInsets.bottom),
    finiteInset(metrics.navigationInsets.bottom),
    includeKeyboard ? finiteInset(metrics.keyboardInsets.bottom) : 0,
  );
}

export function readerStableVisualSafeTop(metrics: ReaderWindowMetricsSnapshot): number {
  return finiteInset(metrics.stableVisualSafeTop);
}

/** The ordinary page top band is available before the status bar has visibly returned. */
export function readerStableContentSafeTop(metrics: ReaderWindowMetricsSnapshot): number {
  return readerStableVisualSafeTop(metrics);
}

export function readerStableInteractiveSafeTop(metrics: ReaderWindowMetricsSnapshot,
  includeKeyboard: boolean = false): number {
  return Math.max(finiteInset(metrics.stableSafeTop), includeKeyboard ? finiteInset(metrics.keyboardInsets.top) : 0);
}

export function readerStableVisualSafeBottom(metrics: ReaderWindowMetricsSnapshot): number {
  return finiteInset(metrics.stableVisualSafeBottom);
}

export function readerStableVisualSafeLeft(metrics: ReaderWindowMetricsSnapshot): number {
  return finiteInset(metrics.stableVisualSafeLeft);
}

export function readerStableVisualSafeRight(metrics: ReaderWindowMetricsSnapshot): number {
  return finiteInset(metrics.stableVisualSafeRight);
}

export function readerStableContentSafeHorizontal(metrics: ReaderWindowMetricsSnapshot): number {
  return Math.max(readerStableVisualSafeLeft(metrics), readerStableVisualSafeRight(metrics));
}

/** The ordinary page band is available before system bars have visibly returned. */
export function readerStableInteractiveSafeBottom(metrics: ReaderWindowMetricsSnapshot,
  includeKeyboard: boolean = false): number {
  return Math.max(finiteInset(metrics.stableSafeBottom), includeKeyboard ? finiteInset(metrics.keyboardInsets.bottom) : 0);
}

export function readerInteractiveSafeInsets(
  metrics: ReaderWindowMetricsSnapshot,
  includeKeyboard: boolean = false,
): ReaderInsetsVp {
  return new ReaderInsetsVp(
    readerInteractiveSafeLeft(metrics, includeKeyboard),
    readerInteractiveSafeTop(metrics, includeKeyboard),
    readerInteractiveSafeRight(metrics, includeKeyboard),
    readerInteractiveSafeBottom(metrics, includeKeyboard),
  );
}

/** Returns the vertical hinge/crease band within the window when unfolded/half-folded, or undefined. */
export function readerVerticalFoldCrease(
  metrics: ReaderWindowMetricsSnapshot,
  minHeightFraction: number = 0.5,
): ReaderFoldCreaseBand | undefined {
  if (!metrics.foldable || metrics.foldStatus === 'folded' || metrics.foldCreaseRects.length === 0) {
    return undefined;
  }
  const windowWidth = finiteInset(metrics.windowRect.width);
  const windowHeight = finiteInset(metrics.windowRect.height);
  if (windowWidth <= 0) return undefined;
  for (const rect of metrics.foldCreaseRects) {
    if (!Number.isFinite(rect.left) || !Number.isFinite(rect.width) || !Number.isFinite(rect.height)) continue;
    if (rect.width <= 0 || rect.height <= rect.width) continue;
    if (windowHeight > 0 && rect.height < windowHeight * minHeightFraction) continue;
    const clampedLeft = Math.max(0, rect.left);
    const clampedRight = Math.min(windowWidth, rect.left + rect.width);
    const width = clampedRight - clampedLeft;
    if (width > 0) {
      return { left: clampedLeft, right: clampedRight, width };
    }
  }
  return undefined;
}

/** Keeps the wide settings rail and split gutter off a vertical fold crease. */
export function readerWideSettingsFoldSplitLayout(
  metrics: ReaderWindowMetricsSnapshot,
  collapsed: boolean,
  baseLeftPadding: number,
  baseGap: number = 10,
): ReaderWideSettingsSplitLayout {
  const defaultRailWidth = collapsed ? 56 : Math.min(208, Math.max(168, Math.round(metrics.windowRect.width * 0.25)));
  const crease = readerVerticalFoldCrease(metrics);
  if (crease === undefined) {
    return { railWidth: defaultRailWidth, gap: baseGap };
  }
  const left = finiteInset(baseLeftPadding);
  const minRailWidth = collapsed ? 56 : 148;
  let railWidth = defaultRailWidth;
  let gap = baseGap;
  const railRight = left + railWidth;
  if (railRight > crease.left && left < crease.right) {
    const spaceBeforeCrease = Math.floor(crease.left - left);
    if (spaceBeforeCrease >= minRailWidth) {
      railWidth = Math.min(railWidth, spaceBeforeCrease);
    }
    const adjustedRight = left + railWidth;
    if (adjustedRight <= crease.right) {
      gap = Math.max(baseGap, Math.ceil(crease.right - adjustedRight) + 4);
    }
  } else if (railRight <= crease.left && railRight + baseGap >= crease.left - 8) {
    gap = Math.max(baseGap, Math.ceil(crease.right - railRight) + 4);
  }
  return { railWidth, gap };
}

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
      previous.stableSafeLeft !== next.stableSafeLeft ||
      previous.stableVisualSafeLeft !== next.stableVisualSafeLeft ||
      previous.stableSafeRight !== next.stableSafeRight ||
      previous.stableVisualSafeRight !== next.stableVisualSafeRight ||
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
