import { readerSearchControlHeight } from './ReaderSearchControlGeometry.ts';

/** App header bar heights. Shared by the measured host and the bar
 * itself; pages must not re-declare either value next to their own inset. */
export const APP_FLOATING_HEADER_BAR_HEIGHT = 52;
export const APP_HEADER_BAR_HEIGHT = 58;
/** App-owned gap between the safe-area top and a floating header bar. */
export const APP_FLOATING_HEADER_TOP_GAP = 8;
export const BOOKSHELF_HEADER_TITLE_LINE_HEIGHT = 28;
export const BOOKSHELF_HEADER_CONTENT_GAP = 8;

export const SEARCH_BAR_NATIVE_HEIGHT = 56;
export const SEARCH_BAR_CLASSIC_HEIGHT = 52;
export const SEARCH_BAR_GAP = 8;
export const SEARCH_BAR_NATIVE_VERTICAL_PADDING = 12;
export const SEARCH_BAR_CLASSIC_VERTICAL_PADDING = 8;

/** Single-row library search bar height shared by native and classic chrome. */
export function readerLibrarySearchBarHeight(nativeChrome: boolean, fontScale: number): number {
  const base = nativeChrome ? SEARCH_BAR_NATIVE_HEIGHT : SEARCH_BAR_CLASSIC_HEIGHT;
  const verticalPadding = nativeChrome ? SEARCH_BAR_NATIVE_VERTICAL_PADDING : SEARCH_BAR_CLASSIC_VERTICAL_PADDING;
  return Math.max(base, Math.ceil(readerSearchControlHeight(fontScale) + verticalPadding));
}

/** Download list, chapter and management modes share this header recipe. */
export const DOWNLOAD_HEADER_HEIGHT = 52;
export const DOWNLOAD_HEADER_ACTION_WIDTH = 40;
export const DOWNLOAD_HEADER_ACTION_HEIGHT = 44;
