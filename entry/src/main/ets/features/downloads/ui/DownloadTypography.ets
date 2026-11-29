import { ReaderTextStyle } from '../../../ui/foundation/ReaderTypography';
import {
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
} from '../../../ui/foundation/ReaderFontFamilies';
import { DOWNLOAD_VISUAL } from './SharedDownloadVisualSpec';

// The download demo's resolved CSS owns these complete text tuples. Its font
// shorthand fixes a 21px line box even when a child changes only font-size;
// those line heights must not silently become ArkUI AUTO. Shared UI faces
// supply the weights and glyphs used by these line boxes.
export const TYPE_DOWNLOAD_CONTROL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, DOWNLOAD_VISUAL.fontMediumWeight,
  DOWNLOAD_VISUAL.controlFontSize, 16, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  DOWNLOAD_VISUAL.metaFontSize, 15, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_QUICK_SELECT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  DOWNLOAD_VISUAL.chapterQuickFontSize, 15, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_TAG = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, DOWNLOAD_VISUAL.fontMediumWeight,
  DOWNLOAD_VISUAL.tagFontSize, 14, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_BOOK_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, DOWNLOAD_VISUAL.fontBoldWeight,
  15, 20, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_SECTION_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, DOWNLOAD_VISUAL.fontMediumWeight,
  DOWNLOAD_VISUAL.bodyFontSize, 18, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_SHEET_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, DOWNLOAD_VISUAL.fontBoldWeight,
  17, 24, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_EMPTY_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, DOWNLOAD_VISUAL.fontMediumWeight,
  DOWNLOAD_VISUAL.emptyTitleFontSize, DOWNLOAD_VISUAL.emptyTitleLineHeight, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_CONFIRM_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, DOWNLOAD_VISUAL.fontBoldWeight,
  DOWNLOAD_VISUAL.confirmTitleFontSize, 22, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_META_LINE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  12, 16, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_STORAGE_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, DOWNLOAD_VISUAL.fontMediumWeight,
  13, 18, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_STORAGE_TOTAL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, DOWNLOAD_VISUAL.fontBoldWeight,
  20, 26, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_STORAGE_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, DOWNLOAD_VISUAL.storageValueWeight,
  DOWNLOAD_VISUAL.storageValueFontSize, 20, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_STATUS_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  DOWNLOAD_VISUAL.bodyFontSize, 19, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_CONFIRM_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  13, 19, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_READ_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  12, 17, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_IDENTITY_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  DOWNLOAD_VISUAL.settingsHintFontSize, 16, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_COVER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, DOWNLOAD_VISUAL.fontBoldWeight,
  DOWNLOAD_VISUAL.coverFontSize, DOWNLOAD_VISUAL.coverLineHeight, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_TAB = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, DOWNLOAD_VISUAL.fontMediumWeight,
  DOWNLOAD_VISUAL.tabFontSize, DOWNLOAD_VISUAL.tabLineHeight, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_TAB_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, DOWNLOAD_VISUAL.fontBoldWeight,
  DOWNLOAD_VISUAL.tabFontSize, DOWNLOAD_VISUAL.tabLineHeight, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_SEARCH = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  DOWNLOAD_VISUAL.searchFontSize, DOWNLOAD_VISUAL.searchLineHeight, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_LIST_TOOLS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, DOWNLOAD_VISUAL.fontMediumWeight,
  DOWNLOAD_VISUAL.listToolsFontSize, 16, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_SOURCE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  12, 16, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_RANGE_HINT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, DOWNLOAD_VISUAL.fontRegularWeight,
  DOWNLOAD_VISUAL.rangeHintFontSize, 16, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_CHAPTER_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, DOWNLOAD_VISUAL.fontMediumWeight,
  14, 20, undefined, 'system', 'appBaseline');
