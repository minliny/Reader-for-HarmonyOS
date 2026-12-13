const PORTRAIT_WIDTH = 135;
const PORTRAIT_HEIGHT = 188;
const MIN_TALL_WIDTH = 120;
const SQUARE_EDGE = 160;
const ALBUM_WIDTH = 188;
const MIN_ALBUM_HEIGHT = 128;
const ALBUM_EDGE_INSET = 4;
const TOP_GAP = 16;
const ALBUM_TOP_GAP = 28;
const COMPACT_TOP_GAP = 44;
const CLASSIC_TOP_GAP = 14;
const ACTION_CLEARANCE = 60;

export const DETAIL_PAPER_TOP_RADIUS = 28;
export const DETAIL_WIDE_CONTENT_MAX_WIDTH = 880;
export const DETAIL_PAPER_CAP_GAP = 12;

export interface DetailCoverSize {
  width: number;
  height: number;
}

export function resolveDetailViewportSize(
  measuredWidth: number,
  measuredHeight: number,
  fallbackWidth: number,
  fallbackHeight: number,
): DetailCoverSize {
  const width = Number.isFinite(measuredWidth) && measuredWidth > 0
    ? measuredWidth
    : finitePositive(fallbackWidth, 366);
  const height = Number.isFinite(measuredHeight) && measuredHeight > 0
    ? measuredHeight
    : finitePositive(fallbackHeight, 809);
  return { width, height };
}

export function resolveDetailPaperMinHeight(viewportHeight: number): number {
  return finitePositive(viewportHeight, 809);
}

export interface DetailCoverHeroGeometry {
  coverWidth: number;
  coverHeight: number;
  coverTop: number;
  coverBottom: number;
  capHeight: number;
  sheetTop: number;
}

function finitePositive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function naturalCoverSize(ratio: number, heightLimit: number): DetailCoverSize {
  if (ratio === 0) return { width: PORTRAIT_WIDTH, height: PORTRAIT_HEIGHT };
  if (ratio < 0.62) {
    // Use spare height for tall art while keeping the requested minimum width.
    return { width: MIN_TALL_WIDTH, height: Math.max(PORTRAIT_HEIGHT, Math.min(heightLimit, MIN_TALL_WIDTH / ratio)) };
  }
  if (ratio <= 0.92) return { width: PORTRAIT_HEIGHT * ratio, height: PORTRAIT_HEIGHT };
  if (ratio <= 1.15) {
    return { width: Math.min(SQUARE_EDGE, SQUARE_EDGE * ratio), height: Math.min(SQUARE_EDGE, SQUARE_EDGE / ratio) };
  }
  return { width: ALBUM_WIDTH, height: Math.max(MIN_ALBUM_HEIGHT, ALBUM_WIDTH / ratio) };
}

export function resolveDetailCoverHeroGeometry(
  viewportWidth: number,
  viewportHeight: number,
  safeTop: number,
  naturalRatio: number = 0,
  classicHeader: boolean = false,
): DetailCoverHeroGeometry {
  const width = finitePositive(viewportWidth, 366);
  const height = finitePositive(viewportHeight, 809);
  const heightLimit = height * 0.32;
  const ratio = finitePositive(naturalRatio, 0);
  const album = ratio > 1.15;
  const size = naturalCoverSize(ratio, heightLimit);
  const sideLimit = width - ACTION_CLEARANCE * 2;
  const coverWidthAtHeight = size.width * Math.min(1, heightLimit / size.height);
  const belowActions = sideLimit <= 0 || (album && coverWidthAtHeight > sideLimit);
  const coverSlotWidth = belowActions ? Math.max(width * 0.5, width - ALBUM_EDGE_INSET * 2) : sideLimit;
  const widthLimit = Math.min(album ? ALBUM_WIDTH : width * 0.5, coverSlotWidth);
  const topGap = classicHeader ? (belowActions ? 16 : CLASSIC_TOP_GAP) : belowActions ? COMPACT_TOP_GAP : album ? ALBUM_TOP_GAP : TOP_GAP;
  const coverStart = finitePositive(safeTop, 0) + topGap;
  const visibleHeight = Math.min(heightLimit, Math.max(1, height - coverStart));
  const scale = Math.min(1, widthLimit / size.width, visibleHeight / size.height);
  const coverWidth = size.width * scale;
  const coverHeight = size.height * scale;
  const capHeight = Math.max(44, Math.min(62, Math.round(coverHeight * 0.28)));
  const coverTop = Math.max(coverStart, capHeight - coverHeight);
  const coverBottom = coverTop + coverHeight;
  return { coverWidth, coverHeight, coverTop, coverBottom, capHeight, sheetTop: coverBottom - capHeight };
}

/** Keep the decoded source aspect even when Cover crops to a limited frame. */
export function resolveDetailCoverDecodeSize(frameWidthPx: number, frameHeightPx: number, naturalRatio: number): DetailCoverSize {
  const width = finitePositive(frameWidthPx, 1);
  const height = finitePositive(frameHeightPx, 1);
  const ratio = finitePositive(naturalRatio, width / height);
  // Extreme art can otherwise need an arbitrarily large bitmap just to fill the frame.
  const edgeLimit = 2 * Math.max(width, height);
  const coverWidth = Math.max(width, height * ratio);
  const decodedWidth = Math.min(coverWidth, edgeLimit, edgeLimit * ratio);
  return {
    width: Math.max(1, Math.round(decodedWidth)),
    height: Math.max(1, Math.round(decodedWidth / ratio)),
  };
}

export interface DetailCoverHeroMotion {
  backgroundY: number;
  backgroundScale: number;
  coverY: number;
  coverScale: number;
  coverOpacity: number;
}

export function resolveDetailCoverHeroMotion(
  scrollOffset: number,
  coverHeight: number,
  reduceMotion: boolean,
): DetailCoverHeroMotion {
  const offset = Number.isFinite(scrollOffset) ? scrollOffset : 0;
  const scrollY = 0 - offset;
  if (reduceMotion) {
    return { backgroundY: Math.min(0, scrollY), backgroundScale: 1, coverY: scrollY, coverScale: 1, coverOpacity: 1 };
  }
  const up = Math.max(0, offset);
  const pull = Math.max(0, scrollY);
  const fadeDistance = Math.max(72, Math.min(108, coverHeight * 0.45));
  const progress = Math.min(1, up / fadeDistance);
  const stretch = Math.min(1, pull / 72);
  return {
    backgroundY: 0 - up * 0.35,
    backgroundScale: 1 + stretch * 0.09,
    coverY: pull * 0.38 - up * 0.72,
    coverScale: 1 - 0.16 * progress + stretch * 0.07,
    coverOpacity: (1 - progress) * (1 - progress),
  };
}

/** Fit the painted stage to the moving paper corners after top-anchored motion. */
export function resolveDetailCoverBackdropHeight(
  sheetTop: number,
  scrollOffset: number,
  motion: DetailCoverHeroMotion,
): number {
  const offset = Number.isFinite(scrollOffset) ? scrollOffset : 0;
  const cornerBottom = sheetTop + DETAIL_PAPER_TOP_RADIUS - offset;
  return cornerBottom > 0 ? (cornerBottom - motion.backgroundY) / motion.backgroundScale : 0;
}

export function detailCoverUsesDarkBackdrop(scrollOffset: number, sheetTop: number, probeY: number): boolean {
  const offset = Number.isFinite(scrollOffset) ? scrollOffset : 0;
  return offset < sheetTop - probeY;
}
