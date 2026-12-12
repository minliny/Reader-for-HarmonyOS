import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics.ts';

export const READER_CONTROL_DIRECTORY_TAB_GAP = 6;
export const READER_CONTROL_SEARCH_ROW_HEIGHT = 68;

/** Computes the catalog viewport height inside ReaderControlDirectoryContent, subtracting both
 * the tab strip container (minimum 44vp) and the 6vp Column gap between tabs and catalog. */
export function readerControlDirectoryCatalogViewportHeight(
  availableHeight: number,
  tabHeight: number,
): number {
  const safeAvailable = Number.isFinite(availableHeight) ? Math.max(0, availableHeight) : 0;
  const safeTab = Number.isFinite(tabHeight) ? Math.max(0, tabHeight) : 0;
  const tabStripHeight = Math.max(44, safeTab + 12);
  return Math.max(0, safeAvailable - tabStripHeight - READER_CONTROL_DIRECTORY_TAB_GAP);
}

/** Computes a bounded editing reveal context for ReaderControlSearchContent that depends on
 * intrinsic search-bar + minimal task context height rather than availableHeight, preventing
 * keyboard upward-push oscillation loops. */
export function resolveReaderControlSearchEditingContext(
  field: ReaderRectVp,
  availableWidth: number,
  hasResults: boolean,
  fontScale: number,
  keyboardLaneHeight: number = 0,
): ReaderRectVp {
  const safeWidth = Number.isFinite(availableWidth) ? Math.max(field.width, availableWidth - 12) : field.width;
  const barHeight = Math.max(0, field.height) + 12;
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const contextExtra = hasResults
    ? READER_CONTROL_SEARCH_ROW_HEIGHT + 6
    : Math.ceil(22 * Math.max(1, scale)) + 6;
  const desiredHeight = barHeight + contextExtra;
  const laneCap = Number.isFinite(keyboardLaneHeight) && keyboardLaneHeight > 0
    ? Math.max(barHeight, keyboardLaneHeight - 16)
    : desiredHeight;
  return new ReaderRectVp(field.left - 6, field.top - 6, safeWidth, Math.min(desiredHeight, laneCap));
}

export function readerControlReplaceEndpoint(progress: number, enabled: boolean): 'none' | 'quick' | 'full' {
  if (!enabled) return 'none';
  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  return p === 0 ? 'quick' : p === 1 ? 'full' : 'none';
}
