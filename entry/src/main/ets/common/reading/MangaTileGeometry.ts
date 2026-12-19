/** Decoded RGBA limits for one native viewport and one encoded source strip. */
export const MANGA_ACTIVE_TILE_BYTES = 16 * 1024 * 1024;
export const MANGA_MAX_TILE_BYTES = 4 * 1024 * 1024;
export const MANGA_POST_SCALE_ROUNDING_PIXELS = 1;
/** The outgoing viewport leaves one strip's worth for an unconfirmed chapter. */
export const MANGA_FOREGROUND_VIEWPORT_BYTES = MANGA_ACTIVE_TILE_BYTES - MANGA_MAX_TILE_BYTES;

export interface MangaTileDecodeTarget {
  readonly width?: number;
  readonly heightLimit?: number;
}

export function mangaTileDecodeHeight(
  sourceWidth: number, sourceHeight: number, targetWidth: number, heightLimit: number = Infinity,
): number {
  return Math.max(1, Math.min(heightLimit, Math.floor(sourceHeight * targetWidth / sourceWidth)));
}

/** Use the absolute strip edges so the final edge equals the fitted page height. */
export function mangaTileDisplayHeight(sourceHeight: number, tileHeight: number, region: number, displayHeight: number): number {
  const start = Math.min(sourceHeight, region * tileHeight) / sourceHeight * displayHeight;
  const end = Math.min(sourceHeight, (region + 1) * tileHeight) / sourceHeight * displayHeight;
  return end - start;
}
