import { shelfBucketColumns, shelfColumns } from '../application/BookshelfRows';
import {
  READER_SHELF_LIST_MORE_CONTROL_SIZE,
  READER_SHELF_SECTION_CONTROL_SIZE,
} from '../../../ui/foundation/ReaderSurfaceResolvers';

export const BOOKSHELF_LIST_COVER_WIDTH = 54;
export const BOOKSHELF_LIST_COVER_HEIGHT = 76;
export const BOOKSHELF_LIST_COVER_RADIUS = 6;
export const BOOKSHELF_GRID_COVER_RADIUS = 8;
export const BOOKSHELF_LIST_CARD_PADDING = 12;
export const BOOKSHELF_LIST_TITLE_MORE_GAP = 4;
export const BOOKSHELF_LIST_MORE_CARRIER_SIZE = 44;
export const BOOKSHELF_LIST_MORE_TITLE_RESERVE = Math.max(0, BOOKSHELF_LIST_MORE_CARRIER_SIZE - BOOKSHELF_LIST_CARD_PADDING);
export const BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE = 44;
export const BOOKSHELF_VIEW_SEGMENT_PADDING = (BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE - READER_SHELF_SECTION_CONTROL_SIZE) / 2;
export const BOOKSHELF_VIEW_SEGMENT_GAP = BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE - READER_SHELF_SECTION_CONTROL_SIZE;
export const BOOKSHELF_VIEW_SEGMENT_WIDTH = 2 * BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE;
export const BOOKSHELF_VIEW_SEGMENT_CARRIER_HEIGHT = BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE;
export const BOOKSHELF_LIST_COVER_GAP = 12;
export const BOOKSHELF_LIST_COLUMN_GAP = 10;
export const BOOKSHELF_LIST_ROW_GAP_EXPANDED = 10;
export const BOOKSHELF_GRID_ROW_GAP = 10;
export const BOOKSHELF_GRID_TEXT_GAP = 6;
export const BOOKSHELF_VIEW_SWITCH_INCOMING_DELAY_MS = 60;

export interface BookshelfProjectionMetrics {
  readonly contentWidth: number;
  readonly expanded: boolean;
  readonly fontScale: number;
  readonly gridColumns: number;
  readonly listColumns: number;
  readonly bucketColumns: number;
  readonly gridColumnGap: number;
  readonly gridCardWidth: number;
  readonly gridCoverHeight: number;
  readonly gridTitleHeight: number;
  readonly gridProgressHeight: number;
  readonly gridDetailsY: number;
  readonly gridCardHeight: number;
  readonly listCardWidth: number;
  readonly listRowGap: number;
  readonly listDetailsX: number;
  readonly listDetailsY: number;
  readonly listDetailsWidth: number;
  readonly listContentHeight: number;
  readonly listRowHeight: number;
  readonly coverListScaleX: number;
  readonly coverListScaleY: number;
  readonly coverListRadius: number;
  readonly coverCompX: number;
  readonly coverCompY: number;
}

export interface BookshelfViewSwitchPlan {
  readonly targetListProgress: number;
  readonly targetGridOpacity: number;
  readonly targetListOpacity: number;
  readonly outgoingTarget: 'grid' | 'list';
  readonly reflowDurationMs: number;
  readonly outgoingDurationMs: number;
  readonly incomingDelayMs: number;
  readonly incomingDurationMs: number;
  readonly safetyTimeoutMs: number;
}

function clampUnitProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  return progress <= 0 ? 0 : (progress >= 1 ? 1 : progress);
}

function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * clampUnitProgress(progress);
}

export function resolveBookshelfProjectionMetrics(
  contentWidth: number,
  expanded: boolean,
  fontScale: number,
): BookshelfProjectionMetrics {
  const safeWidth = Math.max(240, Number.isFinite(contentWidth) && contentWidth > 0 ? contentWidth : 240);
  const safeScale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const large = safeScale >= 1.6;
  const gridColumns = shelfColumns(true, expanded, safeScale);
  const listColumns = shelfColumns(false, expanded, safeScale);
  const bucketColumns = shelfBucketColumns(gridColumns, listColumns);
  const gridColumnGap = expanded ? 14 : 10;
  const gridCardWidth = Math.max(76, Math.floor((safeWidth - gridColumnGap * (gridColumns - 1)) / gridColumns));
  const gridCoverHeight = Math.round(gridCardWidth * 4.1 / 3);
  const gridTitleHeight = Math.ceil(17 * safeScale) * 2;
  const gridProgressHeight = Math.ceil(14 * safeScale) * (large ? 2 : 1);
  const gridDetailsY = gridCoverHeight + BOOKSHELF_GRID_TEXT_GAP;
  const gridCardHeight = gridDetailsY + gridTitleHeight + 2 + gridProgressHeight;

  const listCardWidth = Math.max(120, (safeWidth - BOOKSHELF_LIST_COLUMN_GAP * (listColumns - 1)) / listColumns);
  const listRowGap = expanded ? BOOKSHELF_LIST_ROW_GAP_EXPANDED : 0;
  const listDetailsX = BOOKSHELF_LIST_CARD_PADDING + BOOKSHELF_LIST_COVER_WIDTH + BOOKSHELF_LIST_COVER_GAP;
  const listDetailsY = BOOKSHELF_LIST_CARD_PADDING;
  const listDetailsWidth = Math.max(80, listCardWidth - listDetailsX - BOOKSHELF_LIST_CARD_PADDING);

  const titleH = Math.max(18, Math.ceil(18 * safeScale) * (large ? 2 : 1));
  const authorRowH = large
    ? (Math.ceil(14 * safeScale) * 2 + 4 + Math.ceil(12 * safeScale) + 2)
    : Math.max(16, Math.ceil(14 * safeScale));
  const positionH = Math.ceil(16 * safeScale) * (large ? 2 : 1);
  const secondaryH = Math.ceil(15 * safeScale) * (large ? 2 : 1);
  const progressH = 2 + Math.ceil(14 * safeScale);
  const listContentHeight = Math.max(
    BOOKSHELF_LIST_COVER_HEIGHT,
    titleH + authorRowH + positionH + secondaryH + progressH + 8,
  );
  const listRowHeight = listContentHeight + 2 * BOOKSHELF_LIST_CARD_PADDING;

  const coverListScaleX = BOOKSHELF_LIST_COVER_WIDTH / Math.max(1, gridCardWidth);
  const coverListScaleY = BOOKSHELF_LIST_COVER_HEIGHT / Math.max(1, gridCoverHeight);
  const coverListRadius = BOOKSHELF_LIST_COVER_RADIUS / Math.max(0.01, (coverListScaleX + coverListScaleY) / 2);
  const coverCompX = (BOOKSHELF_LIST_CARD_PADDING + BOOKSHELF_LIST_COVER_WIDTH / 2) - gridCardWidth / 2;
  const coverCompY = (listRowHeight / 2) - gridCoverHeight / 2;

  return {
    contentWidth: safeWidth,
    expanded,
    fontScale: safeScale,
    gridColumns,
    listColumns,
    bucketColumns,
    gridColumnGap,
    gridCardWidth,
    gridCoverHeight,
    gridTitleHeight,
    gridProgressHeight,
    gridDetailsY,
    gridCardHeight,
    listCardWidth,
    listRowGap,
    listDetailsX,
    listDetailsY,
    listDetailsWidth,
    listContentHeight,
    listRowHeight,
    coverListScaleX,
    coverListScaleY,
    coverListRadius,
    coverCompX,
    coverCompY,
  };
}

export function projectionBucketHeightForProgress(
  metrics: BookshelfProjectionMetrics,
  rowBookCount: number,
  progress: number,
): number {
  if (rowBookCount <= 0) return 0;
  const gridSubRows = Math.ceil(rowBookCount / metrics.gridColumns);
  const gridHeight = gridSubRows * metrics.gridCardHeight + Math.max(0, gridSubRows - 1) * BOOKSHELF_GRID_ROW_GAP;
  const listSubRows = Math.ceil(rowBookCount / metrics.listColumns);
  const listHeight = listSubRows * metrics.listRowHeight + Math.max(0, listSubRows - 1) * metrics.listRowGap;
  return lerp(gridHeight, listHeight, progress);
}

export function projectionBucketTopMarginForProgress(
  metrics: BookshelfProjectionMetrics,
  hasPreviousBucket: boolean,
  progress: number,
): number {
  if (!hasPreviousBucket) return 0;
  if (metrics.expanded) return BOOKSHELF_GRID_ROW_GAP;
  return lerp(BOOKSHELF_GRID_ROW_GAP, 0, progress);
}

export function projectionListSlotX(metrics: BookshelfProjectionMetrics, col: number): number {
  return (col % metrics.listColumns) * (metrics.listCardWidth + BOOKSHELF_LIST_COLUMN_GAP);
}

export function projectionListSlotY(metrics: BookshelfProjectionMetrics, col: number): number {
  return Math.floor(col / metrics.listColumns) * (metrics.listRowHeight + metrics.listRowGap);
}

export function projectionBookTranslateXForProgress(
  metrics: BookshelfProjectionMetrics,
  col: number,
  progress: number,
): number {
  const gridX = (col % metrics.gridColumns) * (metrics.gridCardWidth + metrics.gridColumnGap);
  const listX = projectionListSlotX(metrics, col);
  return lerp(gridX, listX, progress);
}

export function projectionBookTranslateYForProgress(
  metrics: BookshelfProjectionMetrics,
  col: number,
  progress: number,
): number {
  const gridY = Math.floor(col / metrics.gridColumns) * (metrics.gridCardHeight + BOOKSHELF_GRID_ROW_GAP);
  const listY = projectionListSlotY(metrics, col);
  return lerp(gridY, listY, progress);
}

export function projectionBookWidthForProgress(
  metrics: BookshelfProjectionMetrics,
  progress: number,
): number {
  return lerp(metrics.gridCardWidth, metrics.listCardWidth, progress);
}

export function projectionBookHeightForProgress(
  metrics: BookshelfProjectionMetrics,
  progress: number,
): number {
  return lerp(metrics.gridCardHeight, metrics.listRowHeight, progress);
}

export function projectionCoverScaleXForProgress(
  metrics: BookshelfProjectionMetrics,
  progress: number,
): number {
  return lerp(1, metrics.coverListScaleX, progress);
}

export function projectionCoverScaleYForProgress(
  metrics: BookshelfProjectionMetrics,
  progress: number,
): number {
  return lerp(1, metrics.coverListScaleY, progress);
}

export function projectionCoverRadiusForProgress(
  metrics: BookshelfProjectionMetrics,
  progress: number,
): number {
  return lerp(BOOKSHELF_GRID_COVER_RADIUS, metrics.coverListRadius, progress);
}

export function projectionCoverCompXForProgress(
  metrics: BookshelfProjectionMetrics,
  progress: number,
): number {
  const p = clampUnitProgress(progress);
  return p === 0 ? 0 : metrics.coverCompX * p;
}

export function projectionCoverCompYForProgress(
  metrics: BookshelfProjectionMetrics,
  progress: number,
): number {
  const p = clampUnitProgress(progress);
  return p === 0 ? 0 : metrics.coverCompY * p;
}

export interface BookshelfListMoreHitLimits {
  readonly leadingOverhang: number;
  readonly trailingOverhang: number;
  readonly topOverhang: number;
  readonly bottomOverhang: number;
}

/** Expands the 18vp list-more icon's responseRegion symmetrically to fill its 44x44vp carrier. */
export function resolveBookshelfListMoreHitLimits(
  carrierSizeVp: number = BOOKSHELF_LIST_MORE_CARRIER_SIZE,
  iconBoxSizeVp: number = READER_SHELF_LIST_MORE_CONTROL_SIZE,
): BookshelfListMoreHitLimits {
  const safeCarrier = Math.max(0, Number.isFinite(carrierSizeVp) ? carrierSizeVp : 0);
  const safeIcon = Math.max(0, Number.isFinite(iconBoxSizeVp) ? iconBoxSizeVp : 0);
  const overhang = Math.max(0, (safeCarrier - safeIcon) / 2);
  return {
    leadingOverhang: overhang,
    trailingOverhang: overhang,
    topOverhang: overhang,
    bottomOverhang: overhang,
  };
}

/** Computes the top-right x offset of the independent 44x44vp list-more carrier within a list card. */
export function resolveBookshelfListMoreCarrierX(
  listCardWidth: number,
  carrierSizeVp: number = BOOKSHELF_LIST_MORE_CARRIER_SIZE,
): number {
  const safeCarrier = Math.max(0, Number.isFinite(carrierSizeVp) ? carrierSizeVp : 0);
  const safeWidth = Math.max(safeCarrier, Number.isFinite(listCardWidth) ? listCardWidth : safeCarrier);
  return safeWidth - safeCarrier;
}

export function resolveBookshelfViewSwitchPlan(
  targetMode: 'cover' | 'list',
  reduceMotion: boolean,
  totalMs: number,
  outgoingMs: number,
  incomingMs: number,
): BookshelfViewSwitchPlan {
  const toList = targetMode === 'list';
  const reflowDurationMs = reduceMotion ? 0 : Math.max(0, totalMs);
  const outgoingDurationMs = reduceMotion ? 0 : Math.max(0, outgoingMs);
  const incomingDurationMs = reduceMotion ? 0 : Math.max(0, incomingMs);
  return {
    targetListProgress: toList ? 1 : 0,
    targetGridOpacity: toList ? 0 : 1,
    targetListOpacity: toList ? 1 : 0,
    outgoingTarget: toList ? 'grid' : 'list',
    reflowDurationMs,
    outgoingDurationMs,
    incomingDelayMs: reduceMotion
      ? 0
      : Math.min(BOOKSHELF_VIEW_SWITCH_INCOMING_DELAY_MS, Math.max(0, reflowDurationMs - incomingDurationMs)),
    incomingDurationMs,
    safetyTimeoutMs: reduceMotion ? 0 : reflowDurationMs + 80,
  };
}
