import { readerPresentedHeaderBottom } from './ReaderPageShell';
import type { ReaderFooterSurface } from './ReaderPageShell';
import { createDefaultReaderWindowMetrics, readerInteractiveSafeLeft, readerInteractiveSafeRight,
  readerVisualSafeLeft, readerVisualSafeRight } from '../foundation/ReaderWindowMetrics';
import type { ReaderWindowMetricsSnapshot } from '../foundation/ReaderWindowMetrics';
import { SurfaceHorizontalFrame, SurfaceWidthSpec, resolveHorizontalFrame } from './SurfaceHorizontalGeometry';
import type { SurfaceHorizontalAlignment } from './SurfaceHorizontalGeometry';
import { readerWidthClass } from '../foundation/ReaderWidthClass';
import type { ReaderWidthClass } from '../foundation/ReaderWidthClass';
import { APP_FLOATING_HEADER_TOP_GAP } from '../foundation/ReaderHeaderMetrics';
import { isReaderSolidFooterMode, type ReaderFooterMode } from './ReaderFrameStyle';

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function readableViewport(value: number, fallback: number): number {
  const resolved = Number.isFinite(value) && value > 0 ? value : fallback;
  return Number.isFinite(resolved) && resolved > 0 ? resolved : 0;
}

export class ReaderPageHeaderGeometry {
  top: number = 0;
  height: number = 0;
  bottom: number = 0;
  insetLeft: number = 0;
  insetRight: number = 0;
  clearance: number = 0;
}

export class ReaderPageFooterGeometry {
  height: number = 0;
  bottom: number = 0;
  safeBottom: number = 0;
  keyboardLift: number = 0;
  top: number = 0;
  insetLeft: number = 0;
  insetRight: number = 0;
  surface: ReaderFooterSurface = 'transparent';
  mode: ReaderFooterMode = 'floating';
}

export class ReaderPageContentGeometry {
  frame: SurfaceHorizontalFrame = new SurfaceHorizontalFrame(0, 0, 0);
  startInset: number = 0;
  /** Tail budget inside a Scroll/List body. */
  endInset: number = 0;
  /** Native viewport clearance for bodies that cannot scroll past a footer. */
  nativeEndInset: number = 0;
}

export class ReaderPageGeometry {
  revision: number = 0;
  widthClass: ReaderWidthClass = 'compact';
  frameInsetLeft: number = 0;
  frameInsetRight: number = 0;
  header: ReaderPageHeaderGeometry = new ReaderPageHeaderGeometry();
  footer: ReaderPageFooterGeometry = new ReaderPageFooterGeometry();
  content: ReaderPageContentGeometry = new ReaderPageContentGeometry();
  chromeMode: 'overlay' | 'inline' = 'overlay';
}

/**
 * Page-owned design intents plus measured facts. Arithmetic belongs to the
 * resolver, not to individual page builders.
 */
export class ReaderPageGeometryInput {
  metrics: ReaderWindowMetricsSnapshot;
  viewportWidth: number = 0;
  viewportHeight: number = 0;
  /** Window-relative left edge of a page embedded in a split pane. */
  originX: number | undefined = undefined;
  measurementRevision: number = 0;
  headerHeight: number = 0;
  headerTop: number = 0;
  headerInsetLeft: number = 0;
  headerInsetRight: number = 0;
  footerHeight: number = 0;
  footerBottom: number = 0;
  footerSafeBottom: number = 0;
  footerKeyboardLift: number = 0;
  footerInsetLeft: number = 0;
  footerInsetRight: number = 0;
  footerSurface: ReaderFooterSurface = 'transparent';
  footerMode: ReaderFooterMode = 'floating';
  contentGap: number = 0;
  /** Scroll paint may start beneath overlay chrome; header.clearance remains
   * the text/notice/interaction safety line. Zero preserves normal avoidance. */
  contentUnderlap: number = 0;
  contentEndInset: number = 0;
  contentTrailingGap: number = 0;
  contentMaxWidth: number = Number.MAX_SAFE_INTEGER;
  contentHorizontalPadding: number = 0;
  /** Negative means "not authored"; the symmetric padding still applies. */
  contentLeftGap: number = -1;
  contentRightGap: number = -1;
  contentAlignment: SurfaceHorizontalAlignment = 'center';
  /** Catalog rows and similar touch lanes also avoid navigation and gesture edges. */
  contentHorizontalSafeArea: 'visual' | 'interactive' = 'visual';
  /** Navigation rail drawn inside the page viewport, ahead of the content. */
  contentLeadingRail: number = 0;
  frameInsetLeft: number = 0;
  frameInsetRight: number = 0;
  chromeMode: 'overlay' | 'inline' = 'overlay';

  constructor(metrics: ReaderWindowMetricsSnapshot = createDefaultReaderWindowMetrics()) {
    this.metrics = metrics;
  }
}

export { isReaderSolidFooterMode, type ReaderFooterMode };

/** Single-source footer geometry contract: 'floating' and 'floatingActionBar'
 * extend scroll beneath the dock with endInset tail clearance; 'solid' docks
 * an opaque footer via nativeEndInset with contentEndInset forced to 0. */
export function applyReaderPageChromeFooter(input: ReaderPageGeometryInput, mode: ReaderFooterMode,
  footerHeight: number, trailingGap: number = 0): void {
  const height = finiteNonNegative(footerHeight);
  const gap = finiteNonNegative(trailingGap);
  const effectiveBottom = Math.max(
    finiteNonNegative(input.footerBottom),
    finiteNonNegative(input.footerSafeBottom),
    finiteNonNegative(input.footerKeyboardLift),
  );
  input.footerMode = mode;
  input.footerSurface = isReaderSolidFooterMode(mode) ? 'solid' : 'transparent';
  input.footerHeight = height;
  input.contentTrailingGap = gap;
  input.contentEndInset = isReaderSolidFooterMode(mode) ? 0 : height + effectiveBottom + gap;
}

export const READER_STANDARD_FLOATING_HEADER_INSET = 14;

/** Standard floating page chrome starts below the route's already safe top. */
export function applyReaderStandardFloatingHeader(input: ReaderPageGeometryInput): void {
  input.headerTop = APP_FLOATING_HEADER_TOP_GAP;
  input.headerInsetLeft = Math.max(READER_STANDARD_FLOATING_HEADER_INSET, readerPageSafeLeft(input.metrics, input.originX, true));
  input.headerInsetRight = Math.max(READER_STANDARD_FLOATING_HEADER_INSET,
    readerPageSafeRight(input.metrics, input.originX, input.viewportWidth, true));
}

export function readerPageSafeLeft(metrics: ReaderWindowMetricsSnapshot, originX?: number, interactive: boolean = false): number {
  const safe = interactive ? readerInteractiveSafeLeft(metrics) : readerVisualSafeLeft(metrics);
  return Math.max(0, safe - finiteNonNegative(originX ?? 0));
}

export function readerPageSafeRight(metrics: ReaderWindowMetricsSnapshot, originX: number | undefined,
  viewportWidth: number, interactive: boolean = false): number {
  const safe = interactive ? readerInteractiveSafeRight(metrics) : readerVisualSafeRight(metrics);
  if (originX === undefined || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return safe;
  const consumed = Math.max(0, metrics.windowRect.width - finiteNonNegative(originX) - viewportWidth);
  return Math.max(0, safe - consumed);
}

/** Explicit inert geometry for hosts that own their entire frame (reader shell,
 * font-preparation placeholders) and only need scaffold chrome. Call sites must
 * name this exception; it is never a hidden default. */
export function readerEmptyPageGeometry(): ReaderPageGeometry {
  return new ReaderPageGeometry();
}

/** Chrome-only composition never resolves a second content viewport. The
 * active page branch remains the sole owner of its body frame and insets. */
export function readerChromePageGeometry(headerTop: number, headerInsetLeft: number,
  headerInsetRight: number): ReaderPageGeometry {
  const geometry = readerEmptyPageGeometry();
  geometry.header.top = finiteNonNegative(headerTop);
  geometry.header.insetLeft = finiteNonNegative(headerInsetLeft);
  geometry.header.insetRight = finiteNonNegative(headerInsetRight);
  return geometry;
}

export function resolveReaderPageGeometry(input: ReaderPageGeometryInput): ReaderPageGeometry {
  const geometry = new ReaderPageGeometry();
  const metrics = input.metrics;
  const viewportWidth = readableViewport(input.viewportWidth, metrics.windowRect.width);
  const viewportHeight = readableViewport(input.viewportHeight, metrics.windowRect.height);

  geometry.revision = Math.max(0, metrics.revision) * 100003 + Math.max(0, input.measurementRevision);
  geometry.widthClass = readerWidthClass(viewportWidth);
  geometry.frameInsetLeft = finiteNonNegative(input.frameInsetLeft);
  geometry.frameInsetRight = finiteNonNegative(input.frameInsetRight);
  geometry.chromeMode = input.chromeMode;

  const headerTop = finiteNonNegative(input.headerTop);
  geometry.header.top = headerTop;
  geometry.header.height = finiteNonNegative(input.headerHeight);
  geometry.header.bottom = readerPresentedHeaderBottom(headerTop, geometry.header.height);
  geometry.header.insetLeft = finiteNonNegative(input.headerInsetLeft);
  geometry.header.insetRight = finiteNonNegative(input.headerInsetRight);
  geometry.header.clearance = geometry.header.bottom + finiteNonNegative(input.contentGap);

  const safeBottom = finiteNonNegative(input.footerSafeBottom);
  const keyboardLift = finiteNonNegative(input.footerKeyboardLift);
  const effectiveBottom = Math.max(finiteNonNegative(input.footerBottom), safeBottom, keyboardLift);
  geometry.footer.height = finiteNonNegative(input.footerHeight);
  geometry.footer.safeBottom = safeBottom > 0 ? safeBottom : (keyboardLift > 0 ? 0 : effectiveBottom);
  geometry.footer.keyboardLift = keyboardLift;
  geometry.footer.bottom = effectiveBottom;
  geometry.footer.insetLeft = finiteNonNegative(input.footerInsetLeft);
  geometry.footer.insetRight = finiteNonNegative(input.footerInsetRight);
  geometry.footer.surface = input.footerSurface;
  geometry.footer.mode = input.footerSurface === 'solid' ? 'solid' : input.footerMode;
  geometry.footer.top = Math.max(0, viewportHeight - geometry.footer.height - effectiveBottom);

  const symmetricGap = finiteNonNegative(input.contentHorizontalPadding);
  const leftGap = input.contentLeftGap >= 0 ? finiteNonNegative(input.contentLeftGap) : symmetricGap;
  const rightGap = input.contentRightGap >= 0 ? finiteNonNegative(input.contentRightGap) : symmetricGap;
  const rail = Math.min(finiteNonNegative(input.contentLeadingRail), viewportWidth);
  const contentViewportWidth = viewportWidth - rail;
  const interactive = input.contentHorizontalSafeArea === 'interactive';
  geometry.content.frame = resolveHorizontalFrame(
    contentViewportWidth,
    Math.max(0, readerPageSafeLeft(metrics, input.originX, interactive) - rail),
    readerPageSafeRight(metrics, input.originX, input.viewportWidth, interactive),
    new SurfaceWidthSpec(finiteNonNegative(input.contentMaxWidth), leftGap, rightGap, input.contentAlignment),
  );

  // Return a frame in the full host's coordinate space. The resolver above
  // works inside the remaining lane; only this owner adds the rail once.
  geometry.content.frame.left += rail;

  if (input.chromeMode === 'inline') {
    geometry.content.startInset = 0;
    geometry.content.endInset = 0;
    geometry.content.nativeEndInset = 0;
  } else {
    const underlap = finiteNonNegative(input.contentUnderlap);
    geometry.content.startInset = underlap > 0
      ? Math.max(0, geometry.header.bottom - underlap) : geometry.header.clearance;
    geometry.content.endInset = finiteNonNegative(input.contentEndInset);
    geometry.content.nativeEndInset = 0;
    if (input.footerSurface === 'solid') {
      geometry.content.nativeEndInset = geometry.footer.height + geometry.footer.bottom;
      geometry.content.endInset = 0;
    }
  }
  return geometry;
}
