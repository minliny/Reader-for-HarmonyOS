/**
 * Pure control, back-precedence, gesture, zoom-pan, and layout policy for MangaReadingSurface.
 * Uses only self-contained TypeScript so Node `--experimental-strip-types` can test it directly.
 */

import { errorMessageOf, isLoginCancelledError } from '../../../common/ErrorMessage';
import type { MangaDisplayHints } from '../../../common/MangaContracts';
import { mangaTileDecodeHeight, MANGA_FOREGROUND_VIEWPORT_BYTES, MANGA_MAX_TILE_BYTES, MANGA_POST_SCALE_ROUNDING_PIXELS } from '../../../common/reading/MangaTileGeometry';
import { readerPaperPullOffset } from '../../../common/reading/ReaderPaperPullMotion';

/** Optical clearance below a live status/cutout edge for the 54vp control top bar. */
export const READER_CONTROL_SAFE_TOP_GAP = 10;

export const MANGA_BOUNDARY_PULL_MIN_THRESHOLD_VP = 120;
export const MANGA_BOUNDARY_PULL_MAX_THRESHOLD_VP = 180;
export const MANGA_BOUNDARY_PULL_VIEWPORT_RATIO = 0.2;
export const MANGA_HORIZONTAL_SWIPE_THRESHOLD_VP = 64;
export const MANGA_MIN_ZOOM = 1;
export const MANGA_MAX_ZOOM = 3;

export function resolveMangaBoundaryPullThreshold(viewportHeight?: number): number {
  if (viewportHeight === undefined || !Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    return MANGA_BOUNDARY_PULL_MIN_THRESHOLD_VP;
  }
  return Math.max(
    MANGA_BOUNDARY_PULL_MIN_THRESHOLD_VP,
    Math.min(MANGA_BOUNDARY_PULL_MAX_THRESHOLD_VP, viewportHeight * MANGA_BOUNDARY_PULL_VIEWPORT_RATIO),
  );
}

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
  readonly viewportHeight?: number;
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
  readonly viewportHeight?: number;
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
    : resolveMangaBoundaryPullThreshold(input.viewportHeight);
  return Math.min(1, Math.abs(input.distance) / threshold);
}

/** Damped upward displacement (vp <= 0) for chapter-end pull-up feedback. */
export function resolveMangaBoundaryPullOffset(
  distance: number,
  boundaryDirection: number,
  controlsVisible: boolean = false,
  zoom: number = 1,
  isLastPageVisible: boolean = true,
): number {
  if (!Number.isFinite(distance) || distance >= 0 || boundaryDirection <= 0 || controlsVisible) return 0;
  if (!Number.isFinite(zoom) || zoom > 1 || !isLastPageVisible) return 0;
  return -readerPaperPullOffset(Math.abs(distance));
}

export function isMangaHorizontalDominantSwipe(offsetX: number, offsetY: number): boolean {
  return Number.isFinite(offsetX) && Number.isFinite(offsetY) && Math.abs(offsetX) > Math.abs(offsetY);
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
    : (!input.horizontal && input.boundaryDirection === 1
      ? resolveMangaBoundaryPullThreshold(input.viewportHeight)
      : MANGA_HORIZONTAL_SWIPE_THRESHOLD_VP);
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

export interface MangaContinuousTileRowInput {
  readonly ordinal: number;
  readonly tileIndex: number;
  readonly geometryWidth?: number;
  readonly geometryHeight?: number;
  readonly tileHeight?: number;
}

export interface MangaContinuousTileWindowRequest {
  readonly ordinal: number;
  readonly tileIndex: number;
  readonly decodeWidth?: number;
  readonly decodeHeightLimit?: number;
  readonly estimatedBytes: number;
}

export interface MangaContinuousTileWindowInput {
  readonly rows: readonly MangaContinuousTileRowInput[];
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly pixelsPerVp?: number;
  readonly budgetBytes?: number;
  readonly fit: boolean;
  readonly zoom: number;
}

export function resolveMangaUnknownRowHeight(viewportWidth: number, viewportHeight: number): number {
  return Math.max(200, Math.min(Math.round(viewportHeight * 0.6), Math.round(viewportWidth * 0.8)));
}

function hasKnownTileGeometry(row: MangaContinuousTileRowInput): boolean {
  return row.geometryWidth !== undefined && row.geometryHeight !== undefined && row.tileHeight !== undefined;
}

function estimateTileRequestBytes(
  row: MangaContinuousTileRowInput,
  decodeWidth: number | undefined,
  decodeHeightLimit: number | undefined,
): number {
  if (!hasKnownTileGeometry(row)) {
    return MANGA_MAX_TILE_BYTES;
  }
  const extent = Math.min(row.tileHeight!, row.geometryHeight! - row.tileIndex * row.tileHeight!);
  if (extent <= 0) return MANGA_MAX_TILE_BYTES;
  const width = decodeWidth ?? row.geometryWidth!;
  const height = mangaTileDecodeHeight(row.geometryWidth!, extent, width, decodeHeightLimit);
  if (decodeWidth === undefined && decodeHeightLimit === undefined) return width * height * 4;
  const rounding = MANGA_POST_SCALE_ROUNDING_PIXELS;
  return Math.min(MANGA_MAX_TILE_BYTES, (width + rounding) * (height + rounding) * 4);
}

/**
 * Plans decode targets for all visible (page, region) strips in vertical continuous mode
 * while strictly keeping combined RGBA bytes inside `budgetBytes` (matching `tileBudgetBytes`).
 */
export function resolveMangaContinuousTileWindow(
  input: MangaContinuousTileWindowInput,
): MangaContinuousTileWindowRequest[] {
  const budgetBytes = input.budgetBytes !== undefined && Number.isFinite(input.budgetBytes) && input.budgetBytes > 0
    ? input.budgetBytes
    : MANGA_FOREGROUND_VIEWPORT_BYTES;
  const seen = new Set<string>();
  const uniqueRows: MangaContinuousTileRowInput[] = [];
  for (const row of input.rows) {
    if (!Number.isSafeInteger(row.ordinal) || row.ordinal < 0 || !Number.isSafeInteger(row.tileIndex) || row.tileIndex < 0) {
      continue;
    }
    if (!hasKnownTileGeometry(row) && row.tileIndex !== 0) continue;
    const key = `${row.ordinal}:${row.tileIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueRows.push(row);
  }
  if (uniqueRows.length === 0) return [];

  const knownRows: MangaContinuousTileRowInput[] = [];
  const unknownRows: MangaContinuousTileRowInput[] = [];
  for (const row of uniqueRows) {
    if (!hasKnownTileGeometry(row)) {
      unknownRows.push(row);
    } else {
      knownRows.push(row);
    }
  }

  const planKnown = (knownBudget: number): Map<string, MangaContinuousTileWindowRequest> => {
    const planned = new Map<string, MangaContinuousTileWindowRequest>();
    if (knownRows.length === 0 || knownBudget <= 0) return planned;
    const perTileBudget = Math.min(MANGA_MAX_TILE_BYTES, knownBudget / knownRows.length);
    let spent = 0;
    for (const row of knownRows) {
      const single = resolveMangaVisibleTileWindow({
        geometryWidth: row.geometryWidth!,
        geometryHeight: row.geometryHeight!,
        tileHeight: row.tileHeight!,
        viewportWidth: input.viewportWidth,
        viewportHeight: input.viewportHeight,
        pixelsPerVp: input.pixelsPerVp,
        budgetBytes: perTileBudget,
        fit: input.fit,
        zoom: input.zoom,
        firstVisibleRegion: row.tileIndex,
        lastVisibleRegion: row.tileIndex,
      });
      const estimatedBytes = estimateTileRequestBytes(row, single.decodeWidth, single.decodeHeightLimit);
      if (spent + estimatedBytes > knownBudget) continue;
      spent += estimatedBytes;
      planned.set(`${row.ordinal}:${row.tileIndex}`, {
        ordinal: row.ordinal,
        tileIndex: row.tileIndex,
        decodeWidth: single.decodeWidth,
        decodeHeightLimit: single.decodeHeightLimit,
        estimatedBytes,
      });
    }
    return planned;
  };

  let plannedKnown = planKnown(budgetBytes);
  let knownBytes = 0;
  plannedKnown.forEach((req: MangaContinuousTileWindowRequest): void => { knownBytes += req.estimatedBytes; });
  if (unknownRows.length > 0 && budgetBytes - knownBytes < MANGA_MAX_TILE_BYTES &&
    knownRows.length > 0 && budgetBytes >= MANGA_MAX_TILE_BYTES * 2) {
    plannedKnown = planKnown(budgetBytes - MANGA_MAX_TILE_BYTES);
    knownBytes = 0;
    plannedKnown.forEach((req: MangaContinuousTileWindowRequest): void => { knownBytes += req.estimatedBytes; });
  }

  const plannedUnknown = new Map<string, MangaContinuousTileWindowRequest>();
  let remaining = Math.max(0, budgetBytes - knownBytes);
  for (const row of unknownRows) {
    if (remaining < MANGA_MAX_TILE_BYTES) break;
    remaining -= MANGA_MAX_TILE_BYTES;
    plannedUnknown.set(`${row.ordinal}:${row.tileIndex}`, {
      ordinal: row.ordinal,
      tileIndex: row.tileIndex,
      estimatedBytes: MANGA_MAX_TILE_BYTES,
    });
  }

  const ordered: MangaContinuousTileWindowRequest[] = [];
  for (const row of uniqueRows) {
    const key = `${row.ordinal}:${row.tileIndex}`;
    const entry = plannedKnown.get(key) ?? plannedUnknown.get(key);
    if (entry !== undefined) ordered.push(entry);
  }
  return ordered;
}

export interface MangaContinuousRowIdentity {
  readonly page: number;
  readonly region: number;
}

export interface MangaContinuousRelayoutRangeInput {
  readonly previousRows: readonly MangaContinuousRowIdentity[];
  readonly nextRows: readonly MangaContinuousRowIdentity[];
  readonly firstVisibleRowIndex: number;
  readonly lastVisibleRowIndex: number;
  readonly fallbackPage: number;
  readonly pendingRestorePage?: number;
  readonly pendingRestoreRowIndex?: number;
}

export interface MangaContinuousRelayoutRange {
  readonly firstRow: number;
  readonly lastRow: number;
}

function findContinuousRowIndex(
  rows: readonly MangaContinuousRowIdentity[],
  page: number,
  region: number,
): number {
  const exact = rows.findIndex((row: MangaContinuousRowIdentity): boolean =>
    row.page === page && row.region === region);
  if (exact >= 0) return exact;
  const pageMatch = rows.findIndex((row: MangaContinuousRowIdentity): boolean => row.page >= page);
  return pageMatch >= 0 ? pageMatch : Math.max(0, rows.length - 1);
}

/**
 * Re-maps the currently visible continuous row range after async geometry arrives.
 * Preserves the real visible rows instead of snapping back to an old painted anchor,
 * and only anchors to `pendingRestoreRowIndex` while an explicit restore is active.
 */
export function resolveMangaContinuousRelayoutRange(
  input: MangaContinuousRelayoutRangeInput,
): MangaContinuousRelayoutRange {
  if (input.nextRows.length === 0) return { firstRow: 0, lastRow: 0 };
  const maxIndex = input.nextRows.length - 1;
  const clampedPrevFirst = Math.max(0, Math.min(Math.max(0, input.previousRows.length - 1), input.firstVisibleRowIndex));
  const clampedPrevLast = Math.max(clampedPrevFirst, Math.min(Math.max(0, input.previousRows.length - 1), input.lastVisibleRowIndex));
  const span = Math.max(0, clampedPrevLast - clampedPrevFirst);
  if (input.pendingRestorePage !== undefined) {
    const restored = input.pendingRestoreRowIndex !== undefined
      ? Math.max(0, Math.min(maxIndex, input.pendingRestoreRowIndex))
      : findContinuousRowIndex(input.nextRows, input.pendingRestorePage, 0);
    return { firstRow: restored, lastRow: Math.min(maxIndex, restored + span) };
  }
  const prevFirst = input.previousRows[clampedPrevFirst];
  const prevLast = input.previousRows[clampedPrevLast];
  if (prevFirst === undefined) {
    const fallback = findContinuousRowIndex(input.nextRows, input.fallbackPage, 0);
    return { firstRow: fallback, lastRow: Math.min(maxIndex, fallback + span) };
  }
  const firstRow = findContinuousRowIndex(input.nextRows, prevFirst.page, prevFirst.region);
  const lastRow = prevLast === undefined
    ? firstRow
    : Math.max(firstRow, findContinuousRowIndex(input.nextRows, prevLast.page, prevLast.region));
  return { firstRow, lastRow: Math.min(maxIndex, lastRow) };
}

export interface MangaBoundaryPageIndexInput {
  readonly continuous: boolean;
  readonly ordinal: number;
  readonly firstVisiblePage: number;
  readonly lastVisiblePage: number;
  readonly isPullDown: boolean;
}

/**
 * Selects the boundary page for pan gestures: top pull-down uses `firstVisiblePage`
 * (preventing co-visible pages 0 and 1 from arming previous chapter), while bottom
 * pull-up uses `lastVisiblePage` (allowing chapter-end switch even when ordinal is N-2).
 */
export function resolveMangaBoundaryPageIndex(input: MangaBoundaryPageIndexInput): number {
  if (!input.continuous) return input.ordinal;
  return input.isPullDown ? input.firstVisiblePage : input.lastVisiblePage;
}

export interface MangaContinuousActivePageInput {
  readonly firstVisiblePage: number;
  readonly lastVisiblePage: number;
  readonly isAtEnd: boolean;
  readonly yOffset: number;
  readonly explicitPage?: number;
  readonly pendingRestorePage?: number;
}

/**
 * Resolves the active ordinal shown in badges/controls and persisted on stop during
 * vertical continuous flow without bouncing short tail pages back to `firstVisiblePage`.
 */
export function resolveMangaContinuousActivePage(input: MangaContinuousActivePageInput): number {
  if (input.pendingRestorePage !== undefined) return input.pendingRestorePage;
  const first = Math.min(input.firstVisiblePage, input.lastVisiblePage);
  const last = Math.max(input.firstVisiblePage, input.lastVisiblePage);
  if (input.explicitPage !== undefined && input.explicitPage >= first && input.explicitPage <= last) {
    return input.explicitPage;
  }
  if (input.isAtEnd && Number.isFinite(input.yOffset) && input.yOffset > 1) {
    return last;
  }
  return first;
}

interface MangaRetryTileCoord {
  readonly page: number;
  readonly region: number;
}

function parseMangaTileCoord(key: string): MangaRetryTileCoord | undefined {
  const sep = key.indexOf(':');
  if (sep <= 0 || sep >= key.length - 1) return undefined;
  const page = Number(key.slice(0, sep));
  const region = Number(key.slice(sep + 1));
  if (!Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(region) || region < 0) return undefined;
  return { page, region };
}

function compareMangaRetryTileCoords(a: MangaRetryTileCoord, b: MangaRetryTileCoord): number {
  return a.page !== b.page ? a.page - b.page : a.region - b.region;
}

export function formatMangaTileFailureIdentity(generation: number, uri: string): string {
  return `${generation}|${uri}`;
}

export function isMangaTileFailureCurrent(
  identities: ReadonlyMap<string, string>,
  key: string,
  generation: number,
  uri: string,
): boolean {
  const recorded = identities.get(key);
  if (recorded === undefined) return true;
  return recorded === formatMangaTileFailureIdentity(generation, uri);
}

/** Returns sorted failed tile coords that intersect active tiles (or the visible page range when no active tile list exists). */
export function resolveVisibleMangaFailedTiles(input: {
  readonly continuous: boolean;
  readonly displayedOrdinal: number;
  readonly firstVisiblePage: number;
  readonly lastVisiblePage: number;
  readonly failedTileKeys: readonly string[];
  readonly activeTileKeys: readonly string[];
}): MangaRetryTileCoord[] {
  const inVisibleRange = (page: number): boolean => input.continuous
    ? page >= input.firstVisiblePage && page <= input.lastVisiblePage
    : page === input.displayedOrdinal;
  const hasActiveTiles = input.activeTileKeys.length > 0;
  const visible: MangaRetryTileCoord[] = [];
  for (const key of input.failedTileKeys) {
    const failed = parseMangaTileCoord(key);
    if (failed === undefined) continue;
    const isVisible = hasActiveTiles
      ? input.activeTileKeys.includes(key)
      : inVisibleRange(failed.page);
    if (isVisible) {
      visible.push(failed);
    }
  }
  visible.sort(compareMangaRetryTileCoords);
  return visible;
}

/** Resolves the visible failing tile for banner Retry without relying on displayedOrdinal or single-page visiblePages(). */
export function resolveMangaRetryTargetTile(input: {
  readonly continuous: boolean;
  readonly displayedOrdinal: number;
  readonly firstVisiblePage: number;
  readonly lastVisiblePage: number;
  readonly failedTileKeys: readonly string[];
  readonly activeTileKeys: readonly string[];
  readonly preferredTile?: MangaRetryTileCoord;
  readonly visibleRowKeys?: readonly MangaRetryTileCoord[];
  readonly tileErrorOf: (page: number, region: number) => string;
}): MangaRetryTileCoord {
  const failedCoords = resolveVisibleMangaFailedTiles(input);
  if (failedCoords.length > 0) {
    return failedCoords[0];
  }
  const activeCoords: MangaRetryTileCoord[] = [];
  for (const key of input.activeTileKeys) {
    const parsed = parseMangaTileCoord(key);
    if (parsed !== undefined) activeCoords.push(parsed);
  }
  activeCoords.sort(compareMangaRetryTileCoords);
  for (const tile of activeCoords) {
    if (input.tileErrorOf(tile.page, tile.region).length > 0) return tile;
  }
  if (input.continuous && input.visibleRowKeys !== undefined && input.visibleRowKeys.length > 0) {
    const rows = input.visibleRowKeys.slice().sort(compareMangaRetryTileCoords);
    for (const row of rows) {
      if (input.tileErrorOf(row.page, row.region).length > 0) return row;
    }
  }
  return {
    page: input.preferredTile?.page ?? input.displayedOrdinal,
    region: Math.max(0, input.preferredTile?.region ?? 0),
  };
}

/** Clears an explicit continuous page lock when scrolling away, including short chapters with only 1..4vp scroll extent. */
export function shouldClearMangaExplicitContinuousPage(input: {
  readonly firstVisiblePage: number;
  readonly lastVisiblePage: number;
  readonly explicitPage: number | undefined;
  readonly explicitScrollY: number | undefined;
  readonly yOffset: number;
  readonly isAtEnd: boolean;
  readonly pendingAnchorRestore: boolean;
  readonly maxScrollExtent?: number;
}): boolean {
  if (input.pendingAnchorRestore || input.explicitPage === undefined) return false;
  if (input.explicitPage < input.firstVisiblePage || input.explicitPage > input.lastVisiblePage) return true;
  if (input.explicitScrollY === undefined) return false;
  const delta = Math.abs(input.yOffset - input.explicitScrollY);
  if (delta > 4) return true;
  if (input.yOffset <= 0.5 && input.explicitScrollY > 0.5 && !input.isAtEnd) return true;
  if (input.maxScrollExtent !== undefined && input.maxScrollExtent > 0 && input.maxScrollExtent <= 4) {
    if (delta >= 0.5) return true;
    if (input.isAtEnd && input.explicitScrollY < input.maxScrollExtent - 0.5) return true;
  }
  return false;
}

export function resolveMangaContinuousAnchorY(
  scrollY: number,
  rowStartY: number,
  pageDisplayHeight: number,
): number {
  if (!Number.isFinite(scrollY) || !Number.isFinite(rowStartY) || !Number.isFinite(pageDisplayHeight) || pageDisplayHeight <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, (scrollY - rowStartY) / pageDisplayHeight));
}

export function resolveMangaAnchorScrollOffset(
  rowStartY: number,
  pageDisplayHeight: number,
  anchorY: number,
): number {
  const safeStart = Number.isFinite(rowStartY) && rowStartY > 0 ? rowStartY : 0;
  const safeHeight = Number.isFinite(pageDisplayHeight) && pageDisplayHeight > 0 ? pageDisplayHeight : 0;
  const safeAnchor = Number.isFinite(anchorY) ? Math.min(1, Math.max(0, anchorY)) : 0;
  return safeStart + safeAnchor * safeHeight;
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

export interface MangaCatalogEntryItem extends MangaNavigableChapterItem {
  readonly title?: string;
  readonly displayTitle?: string;
}

export interface MangaAdjacentChapterInfo {
  readonly hasTarget: boolean;
  readonly known: boolean;
  readonly index: number | undefined;
  readonly title: string | undefined;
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

/** Resolves prev/next navigable chapter across primary projection with full-catalog fallback. */
export function resolveMangaAdjacentChapterInfo(
  primary: readonly MangaCatalogEntryItem[],
  fallback: readonly MangaCatalogEntryItem[],
  currentIndex: number,
  direction: -1 | 1,
): MangaAdjacentChapterInfo {
  if (!Number.isSafeInteger(currentIndex) || currentIndex < 0) {
    return { hasTarget: false, known: false, index: undefined, title: undefined };
  }
  let entries: readonly MangaCatalogEntryItem[] = primary;
  let pos = primary.findIndex((item: MangaCatalogEntryItem): boolean => item.index === currentIndex);
  if (pos < 0 && fallback.length > 0) {
    entries = fallback;
    pos = fallback.findIndex((item: MangaCatalogEntryItem): boolean => item.index === currentIndex);
  }
  if (pos < 0) {
    return { hasTarget: false, known: false, index: undefined, title: undefined };
  }
  for (let i = pos + direction; i >= 0 && i < entries.length; i += direction) {
    const candidate = entries[i];
    if (isMangaChapterNavigable(candidate)) {
      return {
        hasTarget: true,
        known: true,
        index: candidate.index,
        title: candidate.displayTitle ?? candidate.title,
      };
    }
  }
  return { hasTarget: false, known: true, index: undefined, title: undefined };
}

export function resolveMangaChapterStepAvailability(
  entries: readonly MangaCatalogEntryItem[],
  currentIndex: number,
  fallbackEntries: readonly MangaCatalogEntryItem[] = [],
): MangaChapterStepAvailability {
  const prev = resolveMangaAdjacentChapterInfo(entries, fallbackEntries, currentIndex, -1);
  const next = resolveMangaAdjacentChapterInfo(entries, fallbackEntries, currentIndex, 1);
  return {
    hasPrevious: prev.hasTarget,
    hasNext: next.hasTarget,
    previousIndex: prev.index,
    nextIndex: next.index,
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
