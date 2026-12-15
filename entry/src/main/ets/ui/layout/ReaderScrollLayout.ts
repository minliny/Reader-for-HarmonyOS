import type { ReaderPageFooterGeometry, ReaderPageGeometry } from './ReaderPageGeometry';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { APP_FLOATING_HEADER_BAR_HEIGHT } from '../foundation/ReaderHeaderMetrics';
import { TOK_SCREEN_INSET } from '../foundation/ReaderLayoutTokens';
import { READER_CIRCULAR_ACTION_DISC_VP, readerScaledBarHeight } from '../foundation/ReaderSurfaceResolvers';
import { READER_STANDARD_PAGE_CONTENT_GAP } from './ReaderPageShell';

/** How a native scrollable consumes the resolved content insets. */
export type ReaderScrollInsetMode = 'padding' | 'contentOffset';

export class ReaderScrollLayout {
  readonly startInset: number;
  readonly endInset: number;
  readonly mode: ReaderScrollInsetMode;

  constructor(startInset: number, endInset: number, mode: ReaderScrollInsetMode) {
    this.startInset = Math.max(0, Number.isFinite(startInset) ? startInset : 0);
    this.endInset = Math.max(0, Number.isFinite(endInset) ? endInset : 0);
    this.mode = mode;
  }
}

export interface ReaderScrollLayoutOptions {
  mode?: ReaderScrollInsetMode;
  /** Additional scroll tail after the resolved geometry end inset. */
  extraEndInset?: number;
}

/** One scroll layout from page geometry. The native component still owns its
 * scrolling, anchors and item lifecycle; only the inset source is shared. */
export function readerScrollLayout(geometry: ReaderPageGeometry,
  options: ReaderScrollLayoutOptions = {}): ReaderScrollLayout {
  const endInset = geometry.content.endInset + Math.max(0, options.extraEndInset ?? 0);
  return new ReaderScrollLayout(geometry.content.startInset, endInset, options.mode ?? 'padding');
}

export function readerScrollTopPadding(layout: ReaderScrollLayout): number {
  return layout.mode === 'padding' ? layout.startInset : 0;
}

export function readerScrollBottomPadding(layout: ReaderScrollLayout): number {
  return layout.mode === 'padding' ? layout.endInset : 0;
}

export function readerScrollStartOffset(layout: ReaderScrollLayout): number {
  return layout.mode === 'contentOffset' ? layout.startInset : 0;
}

export function readerScrollEndOffset(layout: ReaderScrollLayout): number {
  return layout.mode === 'contentOffset' ? layout.endInset : 0;
}

/** A native List with a start offset reports -startOffset at its top edge. */
export function readerScrollDistanceFromTop(rawOffsetY: number | undefined, startOffset: number): number {
  return rawOffsetY !== undefined && Number.isFinite(rawOffsetY) ? rawOffsetY + startOffset : 0;
}

export function readerScrollHeaderScrolled(rawOffsetY: number | undefined, startOffset: number,
  thresholdVp: number = 4, firstVisibleIndex: number = 0): boolean {
  return firstVisibleIndex > 0 || readerScrollDistanceFromTop(rawOffsetY, startOffset) > thresholdVp;
}

export function readerScrollRawOffsetForDistance(distanceFromTop: number, startOffset: number): number {
  return distanceFromTop - startOffset;
}

export interface ReaderHomeScrollSnapshot {
  offsetY: number;
  nativeTitle: boolean;
}

/** Top is the restore policy when Settings Home changes its title layout. */
export function readerHomeScrollRestore(snapshot: ReaderHomeScrollSnapshot | undefined, nativeTitle: boolean): number {
  return snapshot !== undefined && snapshot.nativeTitle === nativeTitle ? snapshot.offsetY : 0;
}

export function readerImmersiveTitleFallbackHeight(systemFontScale: number): number {
  const scale = Number.isFinite(systemFontScale) && systemFontScale > 0 ? systemFontScale : 1;
  return Math.max(52, Math.ceil(40 * scale));
}

export function readerFloatingHeaderBarFallbackHeight(
  systemFontScale: number,
  titleLineHeightFp: number = 24,
  hasSubtitle: boolean = false,
): number {
  const scale = Number.isFinite(systemFontScale) && systemFontScale > 0 ? Math.max(1, systemFontScale) : 1;
  const lineHeight = Number.isFinite(titleLineHeightFp) && titleLineHeightFp > 0 ? titleLineHeightFp : 24;
  const baseHeight = readerScaledBarHeight(APP_FLOATING_HEADER_BAR_HEIGHT, lineHeight, scale, 0);
  return hasSubtitle ? Math.max(baseHeight, Math.ceil(35 * scale) + 12) : baseHeight;
}

export interface ReaderScrollAnchorRequest {
  readonly token: number;
  readonly targetOffsetY: number;
}

export interface ReaderScrollInsetAnchorRequest {
  readonly token: number;
  readonly previousStartInset: number;
  readonly nextStartInset: number;
}

export interface ReaderStandardScrollAnchorInput {
  readonly previousStartInset: number;
  readonly nextStartInset: number;
  readonly previousImmersiveTitleHeight: number;
  readonly nextImmersiveTitleHeight: number;
  readonly currentOffsetY: number | undefined;
  readonly chromeChanged: boolean;
}

export interface ReaderStandardScrollAnchorDecision {
  readonly compensate: boolean;
  readonly targetOffsetY: number;
  readonly deltaY: number;
}

/**
 * Preserves the visible content anchor across native<->classic header height
 * changes (e.g. 52vp <-> 68vp / 74vp at 2.4x) without forcing scrollEdge(Edge.Top).
 */
export function resolveReaderStandardScrollAnchor(
  input: ReaderStandardScrollAnchorInput,
): ReaderStandardScrollAnchorDecision {
  const prevOrigin = (Number.isFinite(input.previousStartInset) ? Math.max(0, input.previousStartInset) : 0) +
    (Number.isFinite(input.previousImmersiveTitleHeight) ? Math.max(0, input.previousImmersiveTitleHeight) : 0);
  const nextOrigin = (Number.isFinite(input.nextStartInset) ? Math.max(0, input.nextStartInset) : 0) +
    (Number.isFinite(input.nextImmersiveTitleHeight) ? Math.max(0, input.nextImmersiveTitleHeight) : 0);
  const deltaY = nextOrigin - prevOrigin;
  const currentY = input.currentOffsetY !== undefined && Number.isFinite(input.currentOffsetY) ? input.currentOffsetY : 0;
  if (!input.chromeChanged || currentY <= 0) {
    return { compensate: false, targetOffsetY: Math.max(0, currentY), deltaY };
  }
  const targetOffsetY = Math.max(0, currentY + deltaY);
  return { compensate: Math.abs(deltaY) > 0.05, targetOffsetY, deltaY };
}

export interface ReaderNativeListScrollAnchorInput {
  readonly previousStartInset: number;
  readonly nextStartInset: number;
  readonly rawOffsetY: number | undefined;
  readonly chromeChanged: boolean;
}

export interface ReaderNativeListScrollAnchorDecision {
  readonly compensate: boolean;
  readonly targetOffsetY: number;
  readonly restingAtTop: boolean;
}

/**
 * Keeps a List using `.contentStartOffset(...)` resting cleanly at `-nextStartInset`
 * when at the top edge, while leaving scrolled items' viewport positions untouched.
 */
export function resolveReaderNativeListScrollAnchor(
  input: ReaderNativeListScrollAnchorInput,
): ReaderNativeListScrollAnchorDecision {
  const prevStart = Number.isFinite(input.previousStartInset) ? Math.max(0, input.previousStartInset) : 0;
  const nextStart = Number.isFinite(input.nextStartInset) ? Math.max(0, input.nextStartInset) : 0;
  const rawY = input.rawOffsetY !== undefined && Number.isFinite(input.rawOffsetY) ? input.rawOffsetY : -prevStart;
  const distanceFromTop = rawY + prevStart;
  const restingAtTop = distanceFromTop <= 0.5;
  if (!input.chromeChanged) {
    return { compensate: false, targetOffsetY: rawY, restingAtTop };
  }
  if (restingAtTop) {
    return {
      compensate: Math.abs(nextStart - prevStart) > 0.05,
      targetOffsetY: -nextStart,
      restingAtTop: true,
    };
  }
  if (rawY < -nextStart) {
    return {
      compensate: Math.abs(-nextStart - rawY) > 0.05,
      targetOffsetY: -nextStart,
      restingAtTop: false,
    };
  }
  return { compensate: false, targetOffsetY: rawY, restingAtTop: false };
}

export const READER_TOP_BAR_HEIGHT_VP = 56;
export const READER_TOP_FEATHER_VP = 28;
export const READER_FLOATING_ACTION_DISC_MARGIN_VP = 4;
export const READER_PRIMARY_ACTION_TOP_GAP_VP = 4;

/** Native secondary pages clear the painted title-bar actions. */
export function readerNativeSecondaryContentStartInset(safeTop: number): number {
  return safeTop + READER_PRIMARY_ACTION_TOP_GAP_VP + READER_FLOATING_ACTION_DISC_MARGIN_VP +
    READER_CIRCULAR_ACTION_DISC_VP + READER_STANDARD_PAGE_CONTENT_GAP;
}

/** The surrounding action row places the painted disc on the content grid. */
export function readerPrimaryActionRightInset(safeRight: number, contentRight: number = 0): number {
  const safeEdge = Number.isFinite(safeRight) ? safeRight : 0;
  const contentEdge = Number.isFinite(contentRight) ? contentRight : 0;
  return Math.max(TOK_SCREEN_INSET, safeEdge, contentEdge) - READER_FLOATING_ACTION_DISC_MARGIN_VP;
}

/** ArkUI GradientDirection.Bottom is numeric 3. These local structural types
 * keep this pure TS module free of ArkUI globals while remaining assignable to
 * the native gradient APIs and callable from Host tests. */
export type ReaderGradientDirection = number;
export type ReaderGradientColor = string;
export type ReaderFractionStop = [number, number];

export interface ReaderLinearGradientBlurOptions {
  fractionStops: ReaderFractionStop[];
  direction: ReaderGradientDirection;
}

const READER_TOP_GRADIENT_DIRECTION: ReaderGradientDirection = 3;

function readerUnitProgress(progress: number): number {
  return Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
}

export function readerTopFadeProgress(distanceFromTop: number, rampVp: number = 44): number {
  if (!Number.isFinite(rampVp) || rampVp <= 0) return 0;
  return Math.round(readerUnitProgress(distanceFromTop / rampVp) * 10) / 10;
}

export interface ReaderTopGradientBlur {
  radius: number;
  options: ReaderLinearGradientBlurOptions;
}

export const READER_BOTTOM_FEATHER_VP: number = 24;

function roundFraction(value: number): number {
  return Math.round(value * 100) / 100;
}

export function readerTopGradientBlurOptions(viewportHeight: number, safeTop: number, progress: number,
  barHeight: number = READER_TOP_BAR_HEIGHT_VP, featherVp: number = READER_TOP_FEATHER_VP,
  bottomBandHeight: number = 0, bottomFeatherVp: number = READER_BOTTOM_FEATHER_VP):
  ReaderTopGradientBlur | undefined {
  const topRamp = readerUnitProgress(progress);
  const topRadius = Math.round(READER_TOP_FEATHER_VP * topRamp);
  const topBand = safeTop + barHeight;
  const fadeEnd = topBand + featherVp;
  const safeStop = Number.isFinite(viewportHeight) && viewportHeight > 0 ? safeTop / viewportHeight : 0;
  const bandStop = Number.isFinite(viewportHeight) && viewportHeight > 0 ? topBand / viewportHeight : 0;
  const endStop = Number.isFinite(viewportHeight) && viewportHeight > 0 ? fadeEnd / viewportHeight : 0;
  const topValid = topRadius > 0 && Number.isFinite(viewportHeight) && Number.isFinite(fadeEnd) &&
    safeTop >= 0 && viewportHeight > fadeEnd && safeStop < bandStop && bandStop < endStop;

  const hasBottom = Number.isFinite(bottomBandHeight) && bottomBandHeight > 0 &&
    Number.isFinite(bottomFeatherVp) && bottomFeatherVp > 0 && Number.isFinite(viewportHeight) && viewportHeight > 0;
  const bottomStart = hasBottom ? viewportHeight - bottomBandHeight - bottomFeatherVp : -1;
  const bottomDockTop = hasBottom ? viewportHeight - bottomBandHeight : -1;
  const bottomDockMid = hasBottom ? viewportHeight - bottomBandHeight * 0.65 : -1;
  const bottomMinStart = topValid ? fadeEnd : 0;
  const bottomValid = hasBottom && bottomStart > bottomMinStart &&
    bottomDockTop > bottomStart && bottomDockMid > bottomDockTop && viewportHeight > bottomDockMid;

  if (!topValid && !bottomValid) return undefined;
  const fractionStops: ReaderFractionStop[] = [];
  if (topValid) {
    const scale = bottomValid ? topRamp : 1;
    fractionStops.push([roundFraction(scale), 0]);
    if (safeStop > 0) fractionStops.push([roundFraction(0.72 * scale), safeStop]);
    fractionStops.push([roundFraction(0.28 * scale), bandStop], [0, endStop]);
  } else {
    fractionStops.push([0, 0]);
  }
  if (bottomValid) {
    fractionStops.push(
      [0, bottomStart / viewportHeight],
      [0.32, bottomDockTop / viewportHeight],
      [0.78, bottomDockMid / viewportHeight],
      [1, 1],
    );
  }
  return {
    radius: bottomValid ? READER_TOP_FEATHER_VP : topRadius,
    options: { fractionStops, direction: READER_TOP_GRADIENT_DIRECTION },
  };
}

export function readerTopPaperVeilStops(scheme: string, safeTop: number, fadeEnd: number,
  progress: number, translucent: boolean = false): Array<[ReaderGradientColor, number]> {
  const ramp = readerUnitProgress(progress);
  const rgb = readerAppColor('TOK_PAPER', scheme).slice(-6);
  const night = scheme === 'night';
  const topAlpha = translucent ? (night ? 0.48 : 0.34) : (night ? 0.82 : 0.72);
  const safeAlpha = translucent ? (night ? 0.25 : 0.17) : (night ? 0.55 : 0.40);
  const stops: Array<[ReaderGradientColor, number]> = [[readerPaperVeilColor(rgb, topAlpha * ramp), 0]];
  if (safeTop > 0 && safeTop < fadeEnd) {
    stops.push([readerPaperVeilColor(rgb, safeAlpha * ramp), safeTop / fadeEnd]);
  }
  stops.push([readerPaperVeilColor(rgb, 0), 1]);
  return stops;
}

function readerPaperVeilColor(rgb: string, alpha: number): ReaderGradientColor {
  return '#' + Math.round(alpha * 255).toString(16).padStart(2, '0').toUpperCase() + rgb;
}

const READER_FOOTER_VEIL_FEATHER_VP = 24;

export interface ReaderFloatingFooterVeilPaint {
  height: number;
  colors: Array<[ReaderGradientColor, number]>;
}

/** Paint behind the dock without contributing to its measurement or the scroll tail. */
export function readerFloatingFooterVeilPaint(footer: ReaderPageFooterGeometry, scheme: string,
  enabled: boolean = false): ReaderFloatingFooterVeilPaint {
  if (!enabled || footer.mode === 'solid' || !Number.isFinite(footer.height) || footer.height <= 0) {
    return { height: 0, colors: [] };
  }
  const feather = READER_FOOTER_VEIL_FEATHER_VP;
  const height = feather + footer.height + footer.bottom;
  const rgb = readerAppColor('TOK_PAPER', scheme).slice(-6);
  const night = scheme === 'night';
  return { height, colors: [
    [readerPaperVeilColor(rgb, 0), 0],
    [readerPaperVeilColor(rgb, night ? 0.34 : 0.28), feather / height],
    [readerPaperVeilColor(rgb, night ? 0.66 : 0.58), (feather + footer.height / 2) / height],
    [readerPaperVeilColor(rgb, night ? 0.82 : 0.76), (feather + footer.height) / height],
    [readerPaperVeilColor(rgb, night ? 0.92 : 0.88), 1],
  ] };
}
