import { readerIsExpandedWidth } from '../../../ui/foundation/ReaderWidthClass.ts';
import {
  readerCompactSearchHeight, SEARCH_CONTROL_MIN_TARGET,
} from '../../../ui/foundation/ReaderSearchControlGeometry';
import { MANGA_DIRECTORY_VISUAL, mangaDirectoryScale } from '../../../ui/patterns/MangaDirectoryVisual';

/** Presentation only: phone landscape keeps its image canvas; tablet owns a
 * stable directory column. The image view restores its admitted anchor when
 * this width class changes, never for control visibility changes. */
export function mangaUsesPersistentDirectory(width: number, height: number, deviceIsTablet: boolean): boolean {
  if (!readerIsExpandedWidth(width) || !Number.isFinite(height) || height <= 0) return false;
  return deviceIsTablet || width >= 900 || height >= 600;
}

export function mangaDirectoryColumnWidth(width: number): number {
  return width <= 700 ? 168 : 258;
}

export const MANGA_DIRECTORY_UTILITY_ACTION_LINE = 18;

export interface MangaDirectoryUtilityGeometry {
  searchHeight: number;
  gap: number;
  actionHeight: number;
  actionResponseY: number;
  actionResponseHeight: number;
  bottomInset: number;
  height: number;
}

export function mangaDirectoryUtilityGeometry(fontScale: number): MangaDirectoryUtilityGeometry {
  const scale = Math.max(1, mangaDirectoryScale(fontScale));
  const searchHeight = readerCompactSearchHeight(36, MANGA_DIRECTORY_VISUAL.searchLineHeight, scale);
  const gap = 6;
  const actionHeight = Math.ceil(MANGA_DIRECTORY_UTILITY_ACTION_LINE * scale + 12);
  const searchOutset = Math.max(0, SEARCH_CONTROL_MIN_TARGET - searchHeight) / 2;
  const actionResponseHeight = Math.max(actionHeight, SEARCH_CONTROL_MIN_TARGET);
  const actionOutset = (actionResponseHeight - actionHeight) / 2;
  const actionResponseY = -Math.min(actionOutset, gap - searchOutset);
  const bottomInset = actionResponseHeight - actionHeight + actionResponseY;
  return { searchHeight, gap, actionHeight, actionResponseY, actionResponseHeight, bottomInset,
    height: searchHeight + gap + actionHeight + bottomInset };
}
