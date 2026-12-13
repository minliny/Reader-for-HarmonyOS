/** Shared native search controls; the field, its parent lane and actions use
 * these resolved dimensions rather than growing only the TextInput. */
export const SEARCH_CONTROL_MIN_TARGET = 44;
export const SEARCH_CONTROL_CLEAR_SLOT = 32;
export const SEARCH_CONTROL_CLEAR_ICON_SIZE = 18;
export const SEARCH_CONTROL_CLEAR_END_INSET = 6;
export const SEARCH_CONTROL_COMPACT_CLEAR_SLOT = 28;
export const SEARCH_CONTROL_COMPACT_CLEAR_END_INSET = 4;
export const SEARCH_SHEET_FIELD_HEIGHT = 30;
export const SEARCH_SHEET_CLEAR_SLOT = 24;
export const SEARCH_SHEET_CLEAR_ICON_SIZE = 14;
export const SEARCH_CAPSULE_HEIGHT = 36;
export const SEARCH_CAPSULE_HORIZONTAL_INSET = 12;
export const SEARCH_CAPSULE_ICON_GAP = 7;
export const SEARCH_BOOK_PANEL_ICON_SIZE = 14;
export const SEARCH_HISTORY_FONT_SIZE = 13;
export const SEARCH_HISTORY_LINE_HEIGHT = 18;
export const SEARCH_HISTORY_ROW_HEIGHT = 40;
export const SEARCH_HISTORY_MAX_ROWS = 6;
export const SEARCH_HISTORY_GAP = 8;
export const SEARCH_HISTORY_CHIP_BASE_HEIGHT = 36;

export const SEARCH_SUBMIT_MIN_WIDTH = 56;
export const SEARCH_SUBMIT_RUNNING_MIN_WIDTH = 64;
export const SEARCH_SUBMIT_MAX_WIDTH = 84;
export const SEARCH_SUBMIT_RUNNING_MAX_WIDTH = 96;
export const SEARCH_SUBMIT_LABEL_MAX_FONT_SCALE = 1.35;

export function normalizeSearchFontScale(fontScale: number): number {
  return Number.isFinite(fontScale) && fontScale > 0 ? Math.max(1, fontScale) : 1;
}

/** Paint the nominal border box until the full scaled line needs more room. */
export function readerCompactSearchHeight(baseHeight: number, lineHeight: number, fontScale: number): number {
  const scale = normalizeSearchFontScale(fontScale);
  return Math.max(baseHeight, Math.ceil(lineHeight * scale + 2));
}

export function readerSearchControlHeight(fontScale: number): number {
  return SEARCH_CONTROL_MIN_TARGET + 24 * Math.max(0, normalizeSearchFontScale(fontScale) - 1);
}

/** Visible capsule height inside the interaction frame. */
export function readerSearchControlVisualHeight(fontScale: number): number {
  return Math.max(0, readerSearchControlHeight(fontScale) - 8);
}

/** Single-row submit pill caps text growth so narrow viewports keep an editable field. */
export function readerSearchSubmitLabelFontScale(fontScale: number): number {
  return Math.min(SEARCH_SUBMIT_LABEL_MAX_FONT_SCALE, normalizeSearchFontScale(fontScale));
}

export function readerSearchHistoryChipMinHeight(fontScale: number): number {
  const scale = normalizeSearchFontScale(fontScale);
  return Math.ceil(SEARCH_HISTORY_CHIP_BASE_HEIGHT + SEARCH_HISTORY_LINE_HEIGHT * Math.max(0, scale - 1));
}

export function readerSearchHistoryRowHeight(fontScale: number): number {
  const scale = normalizeSearchFontScale(fontScale);
  return Math.ceil(SEARCH_HISTORY_ROW_HEIGHT + SEARCH_HISTORY_LINE_HEIGHT * Math.max(0, scale - 1));
}
