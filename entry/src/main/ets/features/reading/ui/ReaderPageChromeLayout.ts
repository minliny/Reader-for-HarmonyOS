import type { ReaderReadingLayoutMetrics } from './ReaderLayoutGeometry';
import type { ReaderDisplayCornerVp } from '../../../ui/foundation/ReaderWindowMetrics';

/** Figma `Reader/ImmersiveInfo`/`Reader/ImmersiveFooterStatus` semantic tracks. */
export const READER_PAGE_CHROME_TOP_INSET = 25;
/** Minimum breathing room after a visible system status/cutout edge. */
export const READER_PAGE_CHROME_SAFE_TOP_GAP = 8;
export const READER_PAGE_CHROME_BOTTOM_INSET = 23;
export const READER_PAGE_CHROME_FOOTER_HEIGHT = 24;
export const READER_SESSION_CAPSULE_MIN_TARGET_HEIGHT = 44;
export const READER_PAGE_CHROME_FOOTER_GAP = 5;
// A stable semantic slot keeps the clock still during bookmark drag/ACK.
export const READER_PAGE_CHROME_BOOKMARK_SIZE = 24;
// Same-page VYG-AL30 captures show a ~12px optical difference for a 57px
// measured AUTO line. Use a proportional correction, not a device pixel
// offset; the complete line remains constrained to the measured status lane.
export const READER_SYSTEM_STATUS_TEXT_SHIFT_RATIO = 0.2;

export const READER_PAGE_CHROME_TOP_TITLE_LINES = 2;
export const READER_PAGE_CHROME_BATTERY_WIDTH = 21;
export const READER_PAGE_CHROME_BATTERY_HEIGHT = 10;
export const READER_PAGE_CHROME_BATTERY_GAP = 5;

export interface ReaderPageChromeTopEndSize {
  readonly width: number;
  readonly height: number;
}

export function readerPageChromeHasBattery(batteryPercent: number): boolean {
  return Number.isFinite(batteryPercent) && batteryPercent >= 0;
}

export function resolveReaderPageChromeTopEndSize(
  clockText: string,
  clockWidth: number,
  clockHeight: number,
  batteryPercent: number,
): ReaderPageChromeTopEndSize {
  const hasBattery = readerPageChromeHasBattery(batteryPercent);
  const batteryWidth = hasBattery
    ? (clockText.length > 0 ? READER_PAGE_CHROME_BATTERY_GAP : 0) + READER_PAGE_CHROME_BATTERY_WIDTH
    : 0;
  return {
    width: finiteLength(clockWidth) + batteryWidth,
    height: Math.max(finiteLength(clockHeight), hasBattery ? READER_PAGE_CHROME_BATTERY_HEIGHT : 0),
  };
}

export function readerEffectiveHideStatusBar(
  hideStatusBarSetting: boolean | undefined,
  statusBarTemporarilyVisible: boolean,
): boolean {
  return hideStatusBarSetting === true && !statusBarTemporarilyVisible;
}

/** With the navigation bar hidden there is no indicator to clear; keep a balanced optical gap. */
export const READER_PAGE_CHROME_HIDDEN_NAV_BOTTOM_INSET = 14;

export function readerPageChromeBottomInset(safeBottom: number, hideNavigationBar: boolean = false): number {
  return Math.max(hideNavigationBar ? READER_PAGE_CHROME_HIDDEN_NAV_BOTTOM_INSET : READER_PAGE_CHROME_BOTTOM_INSET, safeBottom);
}

export class ReaderPageChromeMeasurements {
  topStartWidth: number;
  topStartHeight: number;
  topEndWidth: number;
  topEndHeight: number;
  bottomStartWidth: number;
  bottomStartHeight: number;
  bottomEndWidth: number;
  bottomEndHeight: number;
  sessionVisible: boolean;
  sessionWidth: number;
  sessionHeight: number;
  topAccessoryWidth: number;
  topAccessoryHeight: number;

  constructor(
    topStartWidth: number = 0,
    topStartHeight: number = 0,
    topEndWidth: number = 0,
    topEndHeight: number = 0,
    bottomStartWidth: number = 0,
    bottomStartHeight: number = 0,
    bottomEndWidth: number = 0,
    bottomEndHeight: number = 0,
    sessionVisible: boolean = false,
    sessionWidth: number = 0,
    sessionHeight: number = 0,
    topAccessoryWidth: number = 0,
    topAccessoryHeight: number = 0,
  ) {
    this.topStartWidth = finiteLength(topStartWidth);
    this.topStartHeight = finiteLength(topStartHeight);
    this.topEndWidth = finiteLength(topEndWidth);
    this.topEndHeight = finiteLength(topEndHeight);
    this.bottomStartWidth = finiteLength(bottomStartWidth);
    this.bottomStartHeight = finiteLength(bottomStartHeight);
    this.bottomEndWidth = finiteLength(bottomEndWidth);
    this.bottomEndHeight = finiteLength(bottomEndHeight);
    this.sessionVisible = sessionVisible && sessionWidth > 0 && sessionHeight > 0;
    this.sessionWidth = this.sessionVisible ? finiteLength(sessionWidth) : 0;
    this.sessionHeight = this.sessionVisible ? finiteLength(sessionHeight) : 0;
    this.topAccessoryWidth = finiteLength(topAccessoryWidth);
    this.topAccessoryHeight = finiteLength(topAccessoryHeight);
  }
}

export class ReaderPageChromeLayoutSnapshot {
  topStartX: number;
  topStartY: number;
  topStartMaxWidth: number;
  topEndX: number;
  topEndY: number;
  topEndMaxWidth: number;
  topAccessoryX: number;
  topAccessoryY: number;
  topAccessoryWidth: number;
  topAccessoryHeight: number;
  bottomStartX: number;
  bottomStartY: number;
  bottomStartMaxWidth: number;
  bottomEndX: number;
  bottomEndY: number;
  bottomEndMaxWidth: number;
  sessionX: number;
  sessionY: number;
  footerRight: number;
  footerTop: number;

  constructor() {
    this.topStartX = 0;
    this.topStartY = 0;
    this.topStartMaxWidth = 0;
    this.topEndX = 0;
    this.topEndY = 0;
    this.topEndMaxWidth = 0;
    this.topAccessoryX = 0;
    this.topAccessoryY = 0;
    this.topAccessoryWidth = 0;
    this.topAccessoryHeight = 0;
    this.bottomStartX = 0;
    this.bottomStartY = 0;
    this.bottomStartMaxWidth = 0;
    this.bottomEndX = 0;
    this.bottomEndY = 0;
    this.bottomEndMaxWidth = 0;
    this.sessionX = 0;
    this.sessionY = 0;
    this.footerRight = 0;
    this.footerTop = 0;
  }
}

/**
 * Resolves four-corner chrome and the live capsule from content measurements.
 * Figma reference coordinates are reproduced by formula at their reference
 * viewport, while safe areas and longer localized strings remain bounded.
 */
export function resolveReaderPageChromeLayout(
  layout: ReaderReadingLayoutMetrics,
  measurements: ReaderPageChromeMeasurements,
): ReaderPageChromeLayoutSnapshot {
  const result = new ReaderPageChromeLayoutSnapshot();
  const visualLeft = Math.max(layout.contentLeft, layout.pageChromeVisualSafeLeft);
  // For a spread, contentRight describes the inside page edge. The footer
  // and status row use the outside margin of the full reading surface.
  const visualRight = Math.max(visualLeft, layout.viewportWidth -
    Math.max(layout.contentLeft, layout.pageChromeVisualSafeRight));
  const metrics = layout.pageChromeStatusMetrics;
  // The authored information row occupies the system status-bar origin. A
  // visible status bar increases the visual safe inset for body content, but
  // must not push the row down a second time; the native bar covers this same
  // lane while controls are presented.
  const informationOrigin = metrics !== undefined && metrics.ready ?
    Math.max(0, metrics.statusBarRect.top) : layout.pageChromeVisualSafeTop;
  const statusHeight = metrics !== undefined && metrics.ready &&
    Number.isFinite(metrics.statusBarRect.height) && metrics.statusBarRect.height > 0 ?
    metrics.statusBarRect.height : 0;
  const cutoutBand = metrics !== undefined && metrics.ready &&
    Number.isFinite(metrics.statusBarCutoutRect.height) && metrics.statusBarCutoutRect.height > 0 &&
    Number.isFinite(metrics.statusBarCutoutRect.top) && metrics.statusBarCutoutRect.top > informationOrigin;
  const laneTop = cutoutBand ? metrics!.statusBarCutoutRect.top : informationOrigin;
  const laneHeight = cutoutBand ? metrics!.statusBarCutoutRect.height : statusHeight;
  const refHeight = measurements.topStartHeight > 0 && measurements.topEndHeight > 0 ?
    Math.min(measurements.topStartHeight, measurements.topEndHeight) :
    Math.max(measurements.topStartHeight, measurements.topEndHeight);
  const statusCenterY = statusHeight > 0 ? (cutoutBand ?
    laneTop + laneHeight / 2 :
    statusContentTop(laneTop, laneHeight, refHeight, false) + refHeight / 2) : 0;
  const statusMinTop = cutoutBand ? informationOrigin : laneTop;
  const statusMaxBottom = cutoutBand ? undefined : laneTop + laneHeight;
  // The larger information lane reserves body/cutout clearance. Align all
  // top-lane items around a single shared vertical center so title, clock,
  // and bookmark/battery sit on the same optical axis regardless of line count.
  const top = statusHeight > 0 ?
    centerInStatusLane(statusCenterY, measurements.topStartHeight, statusMinTop, statusMaxBottom) :
    layout.pageChromeTopRegionHeight > 0 ? informationOrigin +
    Math.max(0, (layout.pageChromeTopRegionHeight - measurements.topStartHeight) / 2) :
    Math.max(READER_PAGE_CHROME_TOP_INSET, informationOrigin + READER_PAGE_CHROME_SAFE_TOP_GAP);
  const safeBottom = layout.hideNavigationBar ? layout.pageChromeVisualSafeBottom :
    Math.max(layout.pageChromeVisualSafeBottom, layout.pageChromeInteractiveSafeBottom);
  const bottomInset = readerPageChromeBottomInset(safeBottom, layout.hideNavigationBar);
  const footerHeight = layout.pageChromeFooterHeight;
  const footerTop = Math.max(top, layout.viewportHeight - bottomInset - footerHeight);

  result.topStartX = visualLeft;
  result.topStartY = top;
  result.topEndX = Math.max(visualLeft, visualRight - measurements.topEndWidth);
  result.topEndY = statusHeight > 0 ?
    centerInStatusLane(statusCenterY, measurements.topEndHeight, statusMinTop, statusMaxBottom) :
    top + Math.max(0, (measurements.topStartHeight - measurements.topEndHeight) / 2);
  result.topStartMaxWidth = Math.max(0,
    result.topEndX - READER_PAGE_CHROME_FOOTER_GAP - visualLeft);
  result.topEndMaxWidth = Math.max(0, visualRight - visualLeft);
  const topTrackHeight = statusHeight > 0 ?
    Math.max(statusHeight, laneTop + laneHeight - informationOrigin) : layout.pageChromeTopRegionHeight;
  const accessoryHeight = topTrackHeight > 0 ?
    Math.min(measurements.topAccessoryHeight, topTrackHeight) : measurements.topAccessoryHeight;
  const accessoryWidth = Math.min(measurements.topAccessoryWidth, accessoryHeight);
  const measuredRowHeight = Math.max(measurements.topStartHeight, measurements.topEndHeight, accessoryHeight);
  let topLeft = visualLeft;
  let topRight = visualRight;
  let topLeftLimit = visualRight;
  let topRightFloor = visualLeft;
  const fallbackRowTop = layout.pageChromeTopRegionHeight > 0 ? informationOrigin +
    Math.max(0, (layout.pageChromeTopRegionHeight - measuredRowHeight) / 2) : top;
  const accessoryTop = statusHeight > 0 ?
    centerInStatusLane(statusCenterY, accessoryHeight, statusMinTop, statusMaxBottom) :
    fallbackRowTop + Math.max(0, (measuredRowHeight - accessoryHeight) / 2);
  const rowTop = statusHeight > 0 ? Math.min(result.topStartY, result.topEndY,
    accessoryWidth > 0 ? accessoryTop : Number.MAX_SAFE_INTEGER) : fallbackRowTop;
  const rowBottom = statusHeight > 0 ? Math.max(result.topStartY + measurements.topStartHeight,
    result.topEndY + measurements.topEndHeight, accessoryWidth > 0 ? accessoryTop + accessoryHeight : 0) :
    fallbackRowTop + measuredRowHeight;
  const rowHeight = Math.max(0, rowBottom - rowTop);
  if (metrics !== undefined && statusHeight > 0) {
    const rect = metrics.statusBarRect;
    // rowTop/rowHeight bound the newly positioned labels and accessory. Use
    // that same interval for physical cutout and corner clearance, including
    // an oversized accessibility line that extends below the status region.
    const left = Math.max(visualLeft, rect.left,
      cornerEdge(metrics.topLeftCorner, rowTop, true));
    const right = Math.min(visualRight, rect.width > 0 ? rect.left + rect.width : visualRight,
      cornerEdge(metrics.topRightCorner, rowTop, false));
    const cutout = metrics.statusBarCutoutRect;
    const intersectsCutout = cutout.width > 0 && cutout.height > 0 &&
      rowTop < cutout.top + cutout.height && rowTop + rowHeight > cutout.top;
    const leftLimit = intersectsCutout ? Math.min(right, cutout.left - READER_PAGE_CHROME_FOOTER_GAP) : right;
    const rightFloor = intersectsCutout ? Math.max(left, cutout.left + cutout.width + READER_PAGE_CHROME_FOOTER_GAP) : left;
    topLeft = left;
    topRight = right;
    topLeftLimit = leftLimit;
    topRightFloor = rightFloor;
    result.topStartX = left;
    result.topEndMaxWidth = Math.max(0, right - rightFloor);
    result.topEndX = Math.max(rightFloor, right - Math.min(measurements.topEndWidth, result.topEndMaxWidth));
    result.topStartMaxWidth = Math.max(0, Math.min(leftLimit,
      result.topEndX - READER_PAGE_CHROME_FOOTER_GAP) - left);
  }

  if (accessoryWidth > 0) {
    // Keep the title/clock at their outer edges. Reserve the bookmark on the
    // inside, moving it to the title lane only when the clock-side lane is full.
    const gap = READER_PAGE_CHROME_FOOTER_GAP;
    const fitsWithClock = topRight - topRightFloor >= measurements.topEndWidth + gap + accessoryWidth;
    result.topAccessoryWidth = Math.min(accessoryWidth,
      Math.max(0, fitsWithClock ? topRight - topRightFloor : topLeftLimit - topLeft - gap));
    result.topAccessoryHeight = Math.min(accessoryHeight, result.topAccessoryWidth);
    result.topEndMaxWidth = Math.max(0, topRight - topRightFloor);
    result.topEndX = Math.max(topRightFloor, topRight - Math.min(measurements.topEndWidth, result.topEndMaxWidth));
    result.topAccessoryX = fitsWithClock ? result.topEndX - gap - result.topAccessoryWidth :
      Math.max(topLeft, Math.min(topLeftLimit, result.topEndX - gap) - result.topAccessoryWidth);
    result.topAccessoryY = statusHeight > 0 ?
      centerInStatusLane(statusCenterY, result.topAccessoryHeight, statusMinTop, statusMaxBottom) :
      rowTop + Math.max(0, (rowHeight - result.topAccessoryHeight) / 2);
    if (statusHeight === 0) {
      result.topEndY = rowTop + Math.max(0, (rowHeight - measurements.topEndHeight) / 2);
      result.topStartY = rowTop + Math.max(0, (rowHeight - measurements.topStartHeight) / 2);
    }
    result.topStartX = topLeft;
    result.topStartMaxWidth = Math.max(0,
      Math.min(topLeftLimit, result.topAccessoryX - gap) - result.topStartX);
  }

  result.footerRight = visualRight;
  result.footerTop = footerTop;
  result.bottomStartX = visualLeft;
  result.bottomStartY = footerTop + Math.max(0,
    (footerHeight - measurements.bottomStartHeight) / 2);

  const reservedSession = measurements.sessionVisible ?
    measurements.sessionWidth + READER_PAGE_CHROME_FOOTER_GAP : 0;
  // The right-hand percentage is a required status slot. Reserve it from the
  // right edge first, then let a long chapter title consume only the remaining
  // left width and ellipsize there; a long title must never hide progress.
  const sessionRight = Math.min(result.footerRight, layout.viewportWidth - layout.pageChromeInteractiveSafeRight);
  const footerEndRight = Math.max(visualLeft, (measurements.sessionVisible ? sessionRight : result.footerRight) - reservedSession);
  result.bottomEndMaxWidth = Math.max(0, footerEndRight - visualLeft);
  const resolvedBottomEndWidth = Math.min(measurements.bottomEndWidth, result.bottomEndMaxWidth);
  result.sessionX = measurements.sessionVisible ?
    Math.max(visualLeft, sessionRight - measurements.sessionWidth) : result.footerRight;
  result.sessionY = Math.max(0, footerTop + (footerHeight - measurements.sessionHeight) / 2);
  const bottomEndRight = measurements.sessionVisible ?
    result.sessionX - READER_PAGE_CHROME_FOOTER_GAP : result.footerRight;
  result.bottomEndX = Math.max(visualLeft, bottomEndRight - resolvedBottomEndWidth);
  result.bottomEndY = footerTop + Math.max(0,
    (footerHeight - measurements.bottomEndHeight) / 2);
  result.bottomStartMaxWidth = Math.max(0,
    result.bottomEndX - READER_PAGE_CHROME_FOOTER_GAP - result.bottomStartX);
  return result;
}

function statusContentTop(laneTop: number, laneHeight: number, contentHeight: number, exactCutout: boolean): number {
  if (exactCutout) {
    return laneTop + Math.max(0, (laneHeight - contentHeight) / 2);
  }
  const available = Math.max(0, laneHeight - contentHeight);
  return laneTop + Math.min(available, available / 2 + contentHeight * READER_SYSTEM_STATUS_TEXT_SHIFT_RATIO);
}

function centerInStatusLane(centerY: number, contentHeight: number, minTop: number, maxBottom?: number): number {
  const idealTop = centerY - contentHeight / 2;
  if (maxBottom === undefined) {
    return Math.max(minTop, idealTop);
  }
  const maxTop = Math.max(minTop, maxBottom - contentHeight);
  return Math.min(maxTop, Math.max(minTop, idealTop));
}

function cornerEdge(corner: ReaderDisplayCornerVp, rowTop: number, left: boolean): number {
  if (corner.radius <= 0 || rowTop >= corner.y) return left ? 0 : Number.MAX_SAFE_INTEGER;
  const vertical = Math.min(corner.radius, Math.max(0, corner.y - rowTop));
  const horizontal = Math.sqrt(Math.max(0, corner.radius * corner.radius - vertical * vertical));
  return left ? corner.x - horizontal : corner.x + horizontal;
}

function finiteLength(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * Legado-compatible full-page bottom adjustment.
 *
 * A short page keeps its natural top alignment. Only the small residual space
 * left after a page has accepted its last full text line is distributed.
 */
export function readerPageBottomJustifyGap(
  enabled: boolean,
  fragmentCount: number,
  contentHeight: number,
  bodyCapacity: number,
  lastFragmentHeight: number,
  lastFragmentIsImage: boolean,
  paragraphSpacing: number = 0,
): number {
  if (!enabled || fragmentCount <= 1 || lastFragmentIsImage || lastFragmentHeight <= 0) {
    return 0;
  }
  const surplus = bodyCapacity - contentHeight;
  if (!Number.isFinite(surplus) || surplus <= 0 ||
    surplus >= lastFragmentHeight * 2.1 + finiteLength(paragraphSpacing)) {
    return 0;
  }
  return Math.min(6, surplus / (fragmentCount - 1));
}
