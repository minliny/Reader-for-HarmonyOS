/**
 * Pure control, back-precedence, gesture, zoom-pan, and layout policy for MangaReadingSurface.
 * Uses only self-contained TypeScript so Node `--experimental-strip-types` can test it directly.
 */

import { errorMessageOf, isLoginCancelledError } from '../../../common/ErrorMessage';
import type { MangaDisplayHints } from '../../../common/MangaContracts';
import { mangaTileDecodeHeight, MANGA_FOREGROUND_VIEWPORT_BYTES, MANGA_MAX_TILE_BYTES, MANGA_POST_SCALE_ROUNDING_PIXELS } from '../../../common/reading/MangaTileGeometry';

/** Optical clearance below a live status/cutout edge for the 54vp control top bar. */
export const READER_CONTROL_SAFE_TOP_GAP = 10;

export const MANGA_BOUNDARY_PULL_THRESHOLD_VP = 64;
export const MANGA_MIN_ZOOM = 1;
export const MANGA_MAX_ZOOM = 3;

export type MangaBackAction =
  | 'keyboard'
  | 'more'
  | 'modeSheet'
  | 'settingsSheet'
  | 'directory'
  | 'downloads'
  | 'controls'
  | 'resetZoom'
  | 'exit';

export interface MangaBackState {
  readonly keyboardOpen: boolean;
  readonly more: boolean;
  readonly modeSheet?: boolean;
  readonly settingsSheet?: boolean;
  readonly directory: boolean;
  readonly downloads: boolean;
  readonly controls: boolean;
  readonly zoom: number;
  readonly errorActive?: boolean;
}

/**
 * MANGA-05 Back precedence:
 * IME keyboard -> more menu -> modal sheets -> downloads -> directory -> controls -> zoom reset -> exit.
 */
export function resolveMangaBackAction(state: MangaBackState): MangaBackAction {
  if (state.keyboardOpen) return 'keyboard';
  if (state.more) return 'more';
  if (state.modeSheet === true) return 'modeSheet';
  if (state.settingsSheet === true) return 'settingsSheet';
  if (state.downloads) return 'downloads';
  if (state.directory) return 'directory';
  if (state.controls && state.errorActive !== true) return 'controls';
  if (Number.isFinite(state.zoom) && state.zoom > 1) return 'resetZoom';
  return 'exit';
}

export interface MangaBoundaryPullStartInput {
  readonly horizontal: boolean;
  readonly isAtEnd: boolean;
  readonly yOffset: number;
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly zoom: number;
  readonly controlsVisible?: boolean;
}

export interface MangaBoundaryPullUpdateInput {
  readonly horizontal: boolean;
  readonly boundaryDirection: number;
  readonly distance: number;
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly zoom: number;
  readonly thresholdVp?: number;
  readonly controlsVisible?: boolean;
}

export interface MangaBoundaryPullEndInput {
  readonly horizontal: boolean;
  readonly boundaryDirection: number;
  readonly distance: number;
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly zoom: number;
  readonly thresholdVp?: number;
}

/**
 * Resolves the initial boundary pull direction on PanGesture start.
 * MANGA-05 prohibits pull-down previous chapter (`-1` at vertical top when `pageIndex <= 0`),
 * while preserving pull-up next page/chapter at bottom `isAtEnd()` (when controls are hidden)
 * and intra-chapter previous page.
 */
export function resolveMangaBoundaryPullDirection(input: MangaBoundaryPullStartInput): -1 | 0 | 1 {
  if (!Number.isFinite(input.zoom) || input.zoom > 1) return 0;
  if (input.horizontal) return 1;
  if (input.isAtEnd) {
    return input.controlsVisible === true ? 0 : 1;
  }
  if (Number.isFinite(input.yOffset) && input.yOffset <= 1 && input.pageIndex > 0) {
    return -1;
  }
  return 0;
}

/**
 * Computes the normalized [0, 1] pull ratio for the chapter-end pull-up feedback bar.
 * Never activates for pull-down (`boundaryDirection < 0`), zoomed panning, or visible controls.
 */
export function resolveMangaBoundaryPullRatio(input: MangaBoundaryPullUpdateInput): number {
  if (!Number.isFinite(input.zoom) || input.zoom > 1) return 0;
  if (input.horizontal || input.controlsVisible === true) return 0;
  if (input.boundaryDirection <= 0 || input.distance >= 0) return 0;
  if (input.totalPages <= 0 || input.pageIndex < input.totalPages - 1) return 0;
  const threshold = input.thresholdVp !== undefined && Number.isFinite(input.thresholdVp) && input.thresholdVp > 0
    ? input.thresholdVp
    : MANGA_BOUNDARY_PULL_THRESHOLD_VP;
  return Math.min(1, Math.abs(input.distance) / threshold);
}

/**
 * Resolves whether releasing a PanGesture turns page/chapter (`-1`, `0`, or `1`).
 * Vertical pull-down at `pageIndex <= 0` (previous chapter) is strictly prohibited.
 */
export function resolveMangaBoundaryTurnDirection(input: MangaBoundaryPullEndInput): -1 | 0 | 1 {
  if (!Number.isFinite(input.zoom) || input.zoom > 1) return 0;
  if (!Number.isFinite(input.distance)) return 0;
  const threshold = input.thresholdVp !== undefined && Number.isFinite(input.thresholdVp) && input.thresholdVp > 0
    ? input.thresholdVp
    : MANGA_BOUNDARY_PULL_THRESHOLD_VP;
  if (Math.abs(input.distance) < threshold) return 0;
  const direction: -1 | 1 = input.distance < 0 ? 1 : -1;
  if (input.horizontal) return direction;
  if (direction === 1 && input.boundaryDirection === 1) return 1;
  if (direction === -1 && input.boundaryDirection === -1 && input.pageIndex > 0) return -1;
  return 0;
}

export interface MangaScaledContentSize {
  readonly width: number;
  readonly height: number;
}

export function clampMangaZoom(
  zoom: number,
  minZoom: number = MANGA_MIN_ZOOM,
  maxZoom: number = MANGA_MAX_ZOOM,
): number {
  if (!Number.isFinite(zoom)) return minZoom;
  return Math.min(maxZoom, Math.max(minZoom, zoom));
}

export type MangaFitMode = 'source' | 'width' | 'contain';

/**
 * Tri-state fit preference: `source` consumes the Core display hint, while
 * explicit user choices always override it.
 */
export function resolveEffectiveMangaFit(
  fitMode: MangaFitMode,
  hints?: MangaDisplayHints,
): 'width' | 'contain' {
  if (fitMode === 'source') return hints?.fit ?? 'width';
  return fitMode;
}

export interface MangaVisibleTileWindowInput {
  readonly geometryWidth: number;
  readonly geometryHeight: number;
  readonly tileHeight: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly pixelsPerVp?: number;
  readonly budgetBytes?: number;
  readonly fit: boolean;
  readonly zoom: number;
  readonly firstVisibleRegion: number;
  readonly lastVisibleRegion: number;
}

export interface MangaVisibleTileWindow {
  readonly totalRegions: number;
  readonly tileIndexes: number[];
  readonly decodeWidth?: number;
  readonly decodeHeightLimit?: number;
}

/** Each source strip keeps its address, independent of its display resolution. */
export function resolveMangaVisibleTileWindow(input: MangaVisibleTileWindowInput): MangaVisibleTileWindow {
  const geometryWidth = Math.max(1, Number.isFinite(input.geometryWidth) ? Math.floor(input.geometryWidth) : 1);
  const geometryHeight = Math.max(1, Number.isFinite(input.geometryHeight) ? Math.floor(input.geometryHeight) : 1);
  const tileHeight = Math.max(1, Number.isFinite(input.tileHeight) ? Math.floor(input.tileHeight) : 1);
  const totalRegions = Math.ceil(geometryHeight / tileHeight);
  const rawFirst = Number.isFinite(input.firstVisibleRegion) ? Math.floor(input.firstVisibleRegion) : 0;
  const rawLast = Number.isFinite(input.lastVisibleRegion) ? Math.floor(input.lastVisibleRegion) : rawFirst;
  const first = Math.min(totalRegions - 1, Math.max(0, rawFirst));
  const last = Math.min(totalRegions - 1, Math.max(first, rawLast));
  const visibleCount = last - first + 1;
  const scaled = resolveMangaScaledContentSize(geometryWidth, geometryHeight,
    input.viewportWidth, input.viewportHeight, input.fit, input.zoom);
  const visiblePixels = Math.min(MANGA_MAX_TILE_BYTES, (input.budgetBytes ?? MANGA_FOREGROUND_VIEWPORT_BYTES) / visibleCount) / 4;
  const budgetWidth = Math.min(visiblePixels, Math.sqrt(visiblePixels * geometryWidth / tileHeight));
  // A resolution bucket avoids new decode variants on fractional pinch/resize steps.
  const density = Number.isFinite(input.pixelsPerVp) && input.pixelsPerVp !== undefined
    ? Math.max(1, input.pixelsPerVp) : 1;
  const screenWidth = Math.max(1, Math.ceil(scaled.width * density / 32) * 32);
  const rounding = MANGA_POST_SCALE_ROUNDING_PIXELS;
  const fullStripFits = screenWidth >= geometryWidth && geometryWidth * tileHeight <= visiblePixels;
  const width = fullStripFits ? geometryWidth : Math.max(1, Math.floor(Math.min(geometryWidth, screenWidth, budgetWidth - rounding)));
  // Leave room for one pixel on each scaled axis inside the existing visible tile budget.
  const heightLimit = fullStripFits ? tileHeight : Math.max(1, Math.floor(visiblePixels / (width + rounding)) - rounding);
  const tileIndexes: number[] = [];
  for (let region = first; region <= last; region += 1) tileIndexes.push(region);
  return { totalRegions, tileIndexes, decodeWidth: width < geometryWidth ? width : undefined,
    decodeHeightLimit: heightLimit < mangaTileDecodeHeight(geometryWidth, tileHeight, width) ? heightLimit : undefined };
}

export function resolveMangaScaledContentSize(
  geometryWidth: number,
  geometryHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  fit: boolean,
  zoom: number,
): MangaScaledContentSize {
  const safeGeoW = Math.max(1, Number.isFinite(geometryWidth) ? geometryWidth : 1);
  const safeGeoH = Math.max(1, Number.isFinite(geometryHeight) ? geometryHeight : 1);
  const safeVpW = Math.max(1, Number.isFinite(viewportWidth) ? viewportWidth : 1);
  const safeVpH = Math.max(1, Number.isFinite(viewportHeight) ? viewportHeight : 1);
  const safeZoom = clampMangaZoom(zoom);
  const widthScale = safeVpW / safeGeoW;
  const scale = fit ? Math.min(widthScale, safeVpH / safeGeoH) : widthScale;
  return {
    width: Math.max(1, safeGeoW * scale * safeZoom),
    height: Math.max(1, safeGeoH * scale * safeZoom),
  };
}

function clampSymmetric(value: number, maxAbs: number): number {
  const clamped = Math.min(maxAbs, Math.max(-maxAbs, value));
  return clamped === 0 ? 0 : clamped;
}

export function clampMangaPanAxis(
  offset: number,
  zoom: number,
  viewportExtent: number,
  contentExtent?: number,
): number {
  const safeZoom = Number.isFinite(zoom) ? zoom : 1;
  if (safeZoom <= 1) return 0;
  const vp = Number.isFinite(viewportExtent) && viewportExtent > 0 ? viewportExtent : 0;
  const scaled = contentExtent !== undefined && Number.isFinite(contentExtent)
    ? Math.max(0, contentExtent)
    : vp * safeZoom;
  const maxPan = Math.max(0, (scaled - vp) / 2);
  const raw = Number.isFinite(offset) ? offset : 0;
  return clampSymmetric(raw, maxPan);
}

/**
 * Monotonic bottom-dock width respecting horizontal safe-area insets.
 * Replaces the inverted `viewportWidth >= 600 ? 440 : 560` drop.
 */
export function resolveMangaDockWidth(
  viewportWidth: number,
  leftInset: number = 0,
  rightInset: number = 0,
): number {
  const width = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 0;
  const left = Number.isFinite(leftInset) && leftInset > 0 ? leftInset : 0;
  const right = Number.isFinite(rightInset) && rightInset > 0 ? rightInset : 0;
  const available = Math.max(0, width - 24 - left - right);
  const cap = width >= 600 ? 560 : 440;
  return Math.min(available, cap);
}

export interface MangaToolsPadding {
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

export function resolveMangaToolsPadding(
  topInset: number,
  leftInset: number = 0,
  rightInset: number = 0,
): MangaToolsPadding {
  const safeTop = Number.isFinite(topInset) && topInset > 0 ? topInset : 0;
  const safeLeft = Number.isFinite(leftInset) && leftInset > 0 ? leftInset : 0;
  const safeRight = Number.isFinite(rightInset) && rightInset > 0 ? rightInset : 0;
  return {
    left: Math.max(8, safeLeft + 8),
    right: Math.max(8, safeRight + 8),
    top: Math.max(19, safeTop + READER_CONTROL_SAFE_TOP_GAP),
  };
}

export function resolveMangaRecoveryBannerTop(
  topInset: number,
  toolsVisible: boolean,
  topBarHeight: number = 54,
): number {
  const toolsTop = resolveMangaToolsPadding(topInset).top;
  if (!toolsVisible) return toolsTop;
  const safeBarHeight = Number.isFinite(topBarHeight) && topBarHeight > 0 ? topBarHeight : 54;
  return toolsTop + Math.max(54, safeBarHeight) + 10;
}

export function resolveMangaMoreMenuMaxHeight(
  viewportHeight: number,
  topInset: number,
  bottomInset: number,
  topBarHeight: number = 54,
): number {
  const vpH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 0;
  if (vpH <= 0) return 240;
  const safeBottom = Number.isFinite(bottomInset) && bottomInset > 0 ? bottomInset : 0;
  const topOccupied = resolveMangaRecoveryBannerTop(topInset, true, topBarHeight);
  return Math.max(120, Math.floor(vpH - topOccupied - Math.max(12, safeBottom + 12)));
}

export function resolveMangaBottomDockMaxHeight(
  viewportHeight: number,
  topInset: number,
  bottomInset: number,
  topBarHeight: number = 54,
): number {
  const vpH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 0;
  if (vpH <= 0) return 320;
  const safeBottom = Number.isFinite(bottomInset) && bottomInset > 0 ? bottomInset : 0;
  const topOccupied = resolveMangaRecoveryBannerTop(topInset, true, topBarHeight);
  const dockBottomMargin = Math.max(16, safeBottom + 10);
  return Math.max(120, Math.floor(vpH - topOccupied - dockBottomMargin));
}

export function resolveMangaFeedbackBottomMargin(
  bottomInset: number,
  dockVisible: boolean,
  dockHeight: number,
  pageBadgeVisible: boolean,
  pageBadgeHeight: number = 26,
): number {
  const safeBottom = Number.isFinite(bottomInset) && bottomInset > 0 ? bottomInset : 0;
  const baseMargin = Math.max(16, safeBottom + 10);
  if (dockVisible) {
    const safeDockHeight = Number.isFinite(dockHeight) && dockHeight > 0 ? dockHeight : 188;
    return baseMargin + safeDockHeight + 12;
  }
  if (pageBadgeVisible) {
    const safeBadgeHeight = Number.isFinite(pageBadgeHeight) && pageBadgeHeight > 0 ? pageBadgeHeight : 26;
    return baseMargin + safeBadgeHeight + 10;
  }
  return Math.max(20, safeBottom + 14);
}

export function resolveMangaSliderPageIndex(value: number, totalPages: number): number {
  const safeTotal = Number.isFinite(totalPages) && totalPages > 0 ? Math.floor(totalPages) : 0;
  if (safeTotal <= 1 || !Number.isFinite(value)) return 0;
  return Math.min(safeTotal - 1, Math.max(0, Math.round(value) - 1));
}

export interface MangaPageIndicatorState {
  readonly current: number;
  readonly total: number;
  readonly text: string;
  readonly sliderValue: number;
  readonly sliderMin: number;
  readonly sliderMax: number;
  readonly sliderEnabled: boolean;
  readonly canPreviousPage: boolean;
  readonly canNextPage: boolean;
}

export function resolveMangaPageIndicator(ordinal: number, totalPages: number): MangaPageIndicatorState {
  const safeTotal = Number.isFinite(totalPages) && totalPages > 0 ? Math.floor(totalPages) : 0;
  if (safeTotal <= 0) {
    return {
      current: 0,
      total: 0,
      text: '0 / 0',
      sliderValue: 1,
      sliderMin: 1,
      sliderMax: 2,
      sliderEnabled: false,
      canPreviousPage: false,
      canNextPage: false,
    };
  }
  const rawOrdinal = Number.isFinite(ordinal) ? Math.floor(ordinal) : 0;
  const clampedOrdinal = Math.min(safeTotal - 1, Math.max(0, rawOrdinal));
  const current = clampedOrdinal + 1;
  return {
    current,
    total: safeTotal,
    text: `${current} / ${safeTotal}`,
    sliderValue: current,
    sliderMin: 1,
    sliderMax: Math.max(2, safeTotal),
    sliderEnabled: safeTotal > 1,
    canPreviousPage: clampedOrdinal > 0,
    canNextPage: clampedOrdinal + 1 < safeTotal,
  };
}

export interface MangaNavigableChapterItem {
  readonly index: number;
  readonly navigable?: boolean;
  readonly url?: string;
}

export interface MangaChapterStepAvailability {
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
  readonly previousIndex: number | undefined;
  readonly nextIndex: number | undefined;
}

function isMangaChapterNavigable(item: MangaNavigableChapterItem): boolean {
  if (item.navigable === false) return false;
  if (item.url !== undefined && item.url.trim().length === 0) return false;
  return true;
}

export function resolveMangaChapterStepAvailability(
  entries: readonly MangaNavigableChapterItem[],
  currentIndex: number,
): MangaChapterStepAvailability {
  if (!Number.isSafeInteger(currentIndex) || currentIndex < 0) {
    return { hasPrevious: false, hasNext: false, previousIndex: undefined, nextIndex: undefined };
  }
  const pos = entries.findIndex((item: MangaNavigableChapterItem): boolean => item.index === currentIndex);
  if (pos < 0) {
    return { hasPrevious: false, hasNext: false, previousIndex: undefined, nextIndex: undefined };
  }
  let previousIndex: number | undefined = undefined;
  for (let i = pos - 1; i >= 0; i -= 1) {
    if (isMangaChapterNavigable(entries[i])) {
      previousIndex = entries[i].index;
      break;
    }
  }
  let nextIndex: number | undefined = undefined;
  for (let i = pos + 1; i < entries.length; i += 1) {
    if (isMangaChapterNavigable(entries[i])) {
      nextIndex = entries[i].index;
      break;
    }
  }
  return {
    hasPrevious: previousIndex !== undefined,
    hasNext: nextIndex !== undefined,
    previousIndex,
    nextIndex,
  };
}

export type MangaScreenTimeoutResolution =
  | { readonly kind: 'none'; readonly keepScreenOn: false; readonly durationMs: 0 }
  | { readonly kind: 'always'; readonly keepScreenOn: true; readonly durationMs: 0 }
  | { readonly kind: 'timed'; readonly keepScreenOn: true; readonly durationMs: number };

export function resolveMangaScreenTimeout(
  screenTimeout: string | undefined,
  active: boolean,
): MangaScreenTimeoutResolution {
  if (!active || screenTimeout === undefined || screenTimeout === 'system') {
    return { kind: 'none', keepScreenOn: false, durationMs: 0 };
  }
  if (screenTimeout === 'alwaysOn') {
    return { kind: 'always', keepScreenOn: true, durationMs: 0 };
  }
  const minutes = screenTimeout === 'oneMinute' ? 1 : screenTimeout === 'fiveMinutes' ? 5 :
    screenTimeout === 'tenMinutes' ? 10 : 0;
  if (minutes <= 0) {
    return { kind: 'none', keepScreenOn: false, durationMs: 0 };
  }
  return { kind: 'timed', keepScreenOn: true, durationMs: minutes * 60_000 };
}

export interface MangaScreenAwakeTimerHost {
  schedule(callback: () => void, delayMs: number): number;
  cancel(timerId: number): void;
}

const DEFAULT_SCREEN_AWAKE_TIMER_HOST: MangaScreenAwakeTimerHost = {
  schedule: (callback: () => void, delayMs: number): number => setTimeout(callback, delayMs),
  cancel: (timerId: number): void => { clearTimeout(timerId); },
};

export class MangaScreenAwakeController {
  private readonly timerHost: MangaScreenAwakeTimerHost;
  private timerId: number = -1;
  private generation: number = 0;
  private leaseActive: boolean = false;
  private armedKey: string = '';

  constructor(timerHost: MangaScreenAwakeTimerHost = DEFAULT_SCREEN_AWAKE_TIMER_HOST) {
    this.timerHost = timerHost;
  }

  isKeepScreenOn(): boolean {
    return this.leaseActive;
  }

  sync(screenTimeout: string | undefined, active: boolean, onExpire: () => void): boolean {
    if (!active) {
      return this.release();
    }
    const key = screenTimeout ?? 'system';
    if (this.armedKey !== key) {
      return this.rearm(screenTimeout, active, onExpire);
    }
    return this.leaseActive;
  }

  rearm(screenTimeout: string | undefined, active: boolean, onExpire: () => void): boolean {
    this.clearTimer();
    this.generation += 1;
    if (!active) {
      this.armedKey = '';
      this.leaseActive = false;
      return false;
    }
    this.armedKey = screenTimeout ?? 'system';
    const resolution = resolveMangaScreenTimeout(screenTimeout, true);
    if (resolution.kind === 'none') {
      this.leaseActive = false;
      return false;
    }
    this.leaseActive = true;
    if (resolution.kind === 'timed') {
      const armedGeneration = this.generation;
      this.timerId = this.timerHost.schedule((): void => {
        if (this.generation !== armedGeneration) return;
        this.timerId = -1;
        this.leaseActive = false;
        onExpire();
      }, resolution.durationMs);
    }
    return true;
  }

  release(): boolean {
    this.clearTimer();
    this.generation += 1;
    this.armedKey = '';
    this.leaseActive = false;
    return false;
  }

  private clearTimer(): void {
    if (this.timerId >= 0) {
      this.timerHost.cancel(this.timerId);
      this.timerId = -1;
    }
  }
}

export interface MangaLoginRetryRecovery {
  readonly cancelled: boolean;
  readonly preservedErrorCode: string;
}

export function resolveMangaLoginRetryRecovery(
  originalErrorCode: string,
  error: unknown,
): MangaLoginRetryRecovery {
  const isMangaCancelled =
    (error instanceof Error && error.message === 'MANGA_SESSION_CANCELLED') ||
    isLoginCancelledError(error);
  if (isMangaCancelled) {
    return { cancelled: true, preservedErrorCode: originalErrorCode };
  }
  const raw = errorMessageOf(error).trim();
  return {
    cancelled: false,
    preservedErrorCode: raw.length > 0 ? raw : 'MANGA_IMAGE_FAILED',
  };
}
