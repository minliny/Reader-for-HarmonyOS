import {
  SEARCH_CONTROL_COMPACT_CLEAR_END_INSET,
  SEARCH_CONTROL_COMPACT_CLEAR_SLOT,
  SEARCH_CONTROL_MIN_TARGET,
  SEARCH_SHEET_CLEAR_SLOT,
  SEARCH_SHEET_FIELD_HEIGHT,
} from '../../../ui/foundation/ReaderSearchControlGeometry';

export const DIRECTORY_TOOL_SIZE = 36;
export const DIRECTORY_TOOL_TARGET = SEARCH_CONTROL_MIN_TARGET;
export const DIRECTORY_TOOL_GAP = DIRECTORY_TOOL_TARGET - DIRECTORY_TOOL_SIZE;
export const DIRECTORY_TOOL_OUTSET = DIRECTORY_TOOL_GAP / 2;
export const DIRECTORY_TOOL_SIDE_INSET = 10;

export const DIRECTORY_SHEET_FIELD_HEIGHT = SEARCH_SHEET_FIELD_HEIGHT;
export const DIRECTORY_SHEET_TOOL_SIZE = 28;
export const DIRECTORY_SHEET_TOOL_GAP = 4;
export const DIRECTORY_SHEET_TOOL_SIDE_INSET = 12;
export const DIRECTORY_SHEET_TOOLBAR_CHROME_Y = 6;
export const DIRECTORY_SHEET_CLEAR_SLOT = SEARCH_SHEET_CLEAR_SLOT;
export const DIRECTORY_SHEET_SORT_PILL_WIDTH = 62;
export const DIRECTORY_CATALOG_SORT_PILL_WIDTH = 68;

export interface ReaderFullDirectoryHeights {
  panel: number;
  content: number;
  body: number;
  chapterList: number;
  bookmarkList: number;
}

export interface ReaderDirectoryToolbarBudget {
  stacked: boolean;
  height: number;
  fieldMinimumWidth: number;
  actionsWidth: number;
}

export function readerDirectoryFieldChromeWidth(readingPalette: boolean): number {
  const leading = readingPalette ? 10 + 14 + 6 : 12 + 15 + 7;
  const trailing = SEARCH_CONTROL_COMPACT_CLEAR_SLOT + SEARCH_CONTROL_COMPACT_CLEAR_END_INSET;
  return leading + trailing + 2;
}

/** An 8vp gap leaves room for each 36vp action's 4vp response outset. */
export function readerDirectoryToolbarBudget(width: number, chapterTools: boolean,
  fieldHeight: number, editableMinimum: number, naturalHeight: number = 0,
  catalog: boolean = false, showCacheTool: boolean = true): ReaderDirectoryToolbarBudget {
  const field = Math.max(DIRECTORY_TOOL_SIZE, Number.isFinite(fieldHeight) ? fieldHeight : DIRECTORY_TOOL_SIZE);
  const text = Math.max(44, Number.isFinite(editableMinimum) ? editableMinimum : 60);
  const fieldMinimumWidth = readerDirectoryFieldChromeWidth(!catalog) + text;
  const actionsWidth = catalog ?
    (showCacheTool ? DIRECTORY_TOOL_SIZE + DIRECTORY_TOOL_GAP : 0) + DIRECTORY_CATALOG_SORT_PILL_WIDTH :
    chapterTools ? 2 * DIRECTORY_TOOL_SIZE + DIRECTORY_CATALOG_SORT_PILL_WIDTH + 2 * DIRECTORY_TOOL_GAP : 0;
  const gutter = (catalog ? 0 : 2 * DIRECTORY_TOOL_SIDE_INSET) + DIRECTORY_TOOL_GAP;
  const stacked = actionsWidth > 0 && Number.isFinite(width) && width > 0 && width - gutter - actionsWidth < fieldMinimumWidth;
  const row = Math.max(DIRECTORY_TOOL_TARGET, field);
  return { stacked, height: Math.max(Number.isFinite(naturalHeight) ? naturalHeight : 0,
    stacked ? field + DIRECTORY_TOOL_SIZE + DIRECTORY_TOOL_GAP + 2 * DIRECTORY_TOOL_OUTSET : row),
    fieldMinimumWidth, actionsWidth };
}

export function readerDirectorySheetFieldChromeWidth(): number {
  const leading = 10 + 13 + 6;
  const trailing = DIRECTORY_SHEET_CLEAR_SLOT + SEARCH_CONTROL_COMPACT_CLEAR_END_INSET;
  return leading + trailing + 2;
}

export function readerDirectorySheetToolbarBudget(width: number, chapterTools: boolean,
  fieldHeight: number, editableMinimum: number, naturalHeight: number = 0): ReaderDirectoryToolbarBudget {
  const field = Math.max(DIRECTORY_SHEET_FIELD_HEIGHT, Number.isFinite(fieldHeight) ? fieldHeight : DIRECTORY_SHEET_FIELD_HEIGHT);
  const text = Math.max(44, Number.isFinite(editableMinimum) ? editableMinimum : 60);
  const fieldMinimumWidth = readerDirectorySheetFieldChromeWidth() + text;
  const actionsWidth = chapterTools ? DIRECTORY_SHEET_SORT_PILL_WIDTH : 0;
  const gutter = 2 * DIRECTORY_SHEET_TOOL_SIDE_INSET + (actionsWidth > 0 ? 6 : 0);
  const stacked = actionsWidth > 0 && Number.isFinite(width) && width > 0 && width - gutter - actionsWidth < fieldMinimumWidth;
  const row = Math.max(field, DIRECTORY_SHEET_TOOL_SIZE) + DIRECTORY_SHEET_TOOLBAR_CHROME_Y;
  return { stacked, height: Math.max(Number.isFinite(naturalHeight) ? naturalHeight : 0,
    stacked ? field + DIRECTORY_SHEET_TOOL_SIZE + 6 + 8 : row),
    fieldMinimumWidth, actionsWidth };
}

export interface ReaderDirectoryNavigationRowMetrics {
  rowHeight: number;
  titleMaxLines: number;
}

/** Keep tree-list rows aligned with the owner's fallback row height and single-line title rhythm. */
export function resolveReaderDirectoryNavigationRowMetrics(
  rowHeight: number,
  _mangaDisplay: boolean,
  compactSheet: boolean = false,
): ReaderDirectoryNavigationRowMetrics {
  const normalizedHeight = Number.isFinite(rowHeight) && rowHeight > 0 ? rowHeight : (compactSheet ? 38 : 44);
  return {
    rowHeight: normalizedHeight,
    titleMaxLines: 1,
  };
}

/** All standalone allocations consume the same admitted viewport. */
export function readerFullDirectoryHeights(panelHeight: number): ReaderFullDirectoryHeights {
  const panel = Number.isFinite(panelHeight) ? Math.max(0, panelHeight) : 0;
  const content = Math.max(0, panel - 32);
  const body = Math.max(0, content - 38);
  return { panel, content, body,
    chapterList: Math.max(0, body - 143),
    bookmarkList: Math.max(0, body - 93) };
}
