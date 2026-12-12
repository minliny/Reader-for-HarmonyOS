import type { ReaderPageFooterGeometry, ReaderPageGeometry } from './ReaderPageGeometry';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { TOK_SCREEN_INSET } from '../foundation/ReaderLayoutTokens';
import { READER_CIRCULAR_ACTION_DISC_VP } from '../foundation/ReaderSurfaceResolvers';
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

export function readerTopGradientBlurOptions(viewportHeight: number, safeTop: number, progress: number,
  barHeight: number = READER_TOP_BAR_HEIGHT_VP, featherVp: number = READER_TOP_FEATHER_VP):
  ReaderTopGradientBlur | undefined {
  const radius = Math.round(READER_TOP_FEATHER_VP * readerUnitProgress(progress));
  const topBand = safeTop + barHeight;
  const fadeEnd = topBand + featherVp;
  if (radius === 0 || !Number.isFinite(viewportHeight) || !Number.isFinite(fadeEnd) ||
    safeTop < 0 || viewportHeight <= fadeEnd) return undefined;
  const safeStop = safeTop / viewportHeight;
  const bandStop = topBand / viewportHeight;
  const endStop = fadeEnd / viewportHeight;
  if (safeStop >= bandStop || bandStop >= endStop) return undefined;
  const fractionStops: ReaderFractionStop[] = [[1, 0]];
  if (safeStop > 0) fractionStops.push([0.72, safeStop]);
  fractionStops.push([0.28, bandStop], [0, endStop]);
  return { radius, options: { fractionStops, direction: READER_TOP_GRADIENT_DIRECTION } };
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

const READER_FOOTER_VEIL_FEATHER_VP = 56;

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
  const paper = readerPaperVeilColor(rgb, 1);
  return { height, colors: [
    [readerPaperVeilColor(rgb, 0), 0],
    [readerPaperVeilColor(rgb, 0.25), feather * 0.35 / height],
    [readerPaperVeilColor(rgb, 0.65), feather * 0.70 / height],
    [readerPaperVeilColor(rgb, 0.90), feather / height],
    [readerPaperVeilColor(rgb, 0.98), (feather + footer.height / 2) / height],
    [paper, (feather + footer.height) / height],
    [paper, 1],
  ] };
}
