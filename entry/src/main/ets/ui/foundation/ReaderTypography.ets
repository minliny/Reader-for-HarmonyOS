import { MAIN_TAB_LABEL_LINE_HEIGHT } from './ReaderLayoutTokens';
import { SEARCH_HISTORY_FONT_SIZE, SEARCH_HISTORY_LINE_HEIGHT } from './ReaderSearchControlGeometry';
import {
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
  READER_FONT_NOTO_SERIF_SC_BOLD,
} from './ReaderFontFamilies.ts';
import { DIRECTORY_CHROME_VISUAL as MANGA_DIRECTORY_VISUAL } from './ReaderDirectoryChromeVisual';

/** The owner of a text size: app/system scaling or the reader appearance snapshot. */
export type ReaderFontScalePolicy = 'system' | 'readerAppearance';

/** Evidence carried with a role so a later audit can distinguish design facts from calibration. */
export type ReaderTypographySource =
  | 'figmaVariable'
  | 'figmaNode'
  | 'appBaseline'
  | 'platformCalibration'
  | 'runtimeAppearance';

/**
 * Complete typography contract for a semantic role.
 *
 * `lineHeightFp === undefined` deliberately means ArkUI AUTO. Roles with an
 * authored line height carry it independently of the font size.
 */
export class ReaderTextStyle {
  readonly fontFamily: string;
  readonly fontWeight: number;
  readonly fontSizeFp: number;
  readonly lineHeightFp: number | undefined;
  readonly letterSpacingFp: number | undefined;
  readonly scalePolicy: ReaderFontScalePolicy;
  readonly source: ReaderTypographySource;

  constructor(
    fontFamily: string,
    fontWeight: number,
    fontSizeFp: number,
    lineHeightFp: number | undefined,
    letterSpacingFp: number | undefined,
    scalePolicy: ReaderFontScalePolicy,
    source: ReaderTypographySource,
  ) {
    this.fontFamily = fontFamily;
    this.fontWeight = fontWeight;
    this.fontSizeFp = fontSizeFp;
    this.lineHeightFp = lineHeightFp;
    this.letterSpacingFp = letterSpacingFp;
    this.scalePolicy = scalePolicy;
    this.source = source;
  }
}

/** A role may explicitly retain ArkUI's inherited family or default weight.
 * Consumers must omit undefined modifiers, rather than inventing a font tuple
 * during architecture migration. Existing fully specified roles stay strict. */
export class ReaderInheritedTextStyle {
  readonly fontFamily: string | undefined;
  readonly fontWeight: number | undefined;
  readonly fontSizeFp: number;
  readonly lineHeightFp: number | undefined;
  readonly letterSpacingFp: number | undefined;
  readonly scalePolicy: ReaderFontScalePolicy;
  readonly source: ReaderTypographySource;

  constructor(
    fontFamily: string | undefined,
    fontWeight: number | undefined,
    fontSizeFp: number,
    lineHeightFp: number | undefined,
    letterSpacingFp: number | undefined,
    scalePolicy: ReaderFontScalePolicy,
    source: ReaderTypographySource,
  ) {
    this.fontFamily = fontFamily;
    this.fontWeight = fontWeight;
    this.fontSizeFp = fontSizeFp;
    this.lineHeightFp = lineHeightFp;
    this.letterSpacingFp = letterSpacingFp;
    this.scalePolicy = scalePolicy;
    this.source = source;
  }
}

// Shared application heading roles from the Paper & Pine typography scale.
export const TYPE_APP_HOME_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 24, 32, undefined, 'system', 'appBaseline');
export const TYPE_PAGE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 17, 24, undefined, 'system', 'appBaseline');
export const TYPE_SECTION_HEADING = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 13, 18, undefined, 'system', 'appBaseline');
export const TYPE_CARD_SECTION_HEADING = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 20, undefined, 'system', 'appBaseline');
export const TYPE_APP_ROW_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 15, 21, undefined, 'system', 'appBaseline');
export const TYPE_APP_ROW_DETAIL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_MAIN_TAB_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, MAIN_TAB_LABEL_LINE_HEIGHT, undefined, 'system', 'figmaNode');

// Select triggers share a full-glyph Medium face. Options keep their own sizes.
export const TYPE_SELECT_DEFAULT_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 13, 18, undefined, 'system', 'appBaseline');
export const TYPE_SELECT_APPEARANCE_VALUE = TYPE_SELECT_DEFAULT_VALUE;
export const TYPE_SELECT_SETTINGS_VALUE = TYPE_SELECT_DEFAULT_VALUE;
export const TYPE_SELECT_SOURCE_GROUP_VALUE = TYPE_SELECT_DEFAULT_VALUE;
export const TYPE_SELECT_OPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_SELECT_VALUE_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 18, undefined, 'system', 'appBaseline');
export const TYPE_SELECT_OPTION_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 21, undefined, 'system', 'appBaseline');
export const TYPE_DOWNLOAD_HEADER_TITLE = TYPE_PAGE_TITLE;

// SettingsSelectOverlay keeps separate phone and tablet option sizes.
export const TYPE_SETTINGS_SELECT_TITLE = TYPE_SECTION_HEADING;
export const TYPE_SETTINGS_SELECT_PHONE_OPTION = TYPE_APP_ROW_LABEL;
export const TYPE_SETTINGS_SELECT_PHONE_CANCEL = TYPE_SELECT_DEFAULT_VALUE;
export const TYPE_SETTINGS_SELECT_TABLET_OPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 14, 20, undefined, 'system', 'appBaseline');

export const TYPE_SETTINGS_SELECT_PHONE_OPTION_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 15, 21, undefined, 'system', 'appBaseline');
export const TYPE_SETTINGS_SELECT_TABLET_OPTION_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 20, undefined, 'system', 'appBaseline');

// Search-field variants share input behavior but not geometry or typography.
export const TYPE_SEARCH_BOOK_INPUT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 14, 21, undefined, 'system', 'figmaNode');
export const TYPE_SEARCH_BOOK_PANEL_INPUT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 14, 20, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_SOURCE_INPUT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 18, undefined, 'system', 'figmaNode');
export const TYPE_SEARCH_SOURCE_GROUP_INPUT = TYPE_SEARCH_SOURCE_INPUT;
export const TYPE_SEARCH_DIRECTORY_INPUT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 18, undefined, 'system', 'figmaNode');
export const TYPE_SEARCH_DIRECTORY_SHEET_INPUT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11.5, 16, undefined, 'system', 'appBaseline');
// The frozen complex-directory demo specifies an explicit 13/20 line box.
export const TYPE_SEARCH_MANGA_DIRECTORY_INPUT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, MANGA_DIRECTORY_VISUAL.searchFontSize,
  MANGA_DIRECTORY_VISUAL.searchLineHeight, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_READER_QUICK_INPUT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 18, undefined, 'system', 'figmaNode');
export const TYPE_SEARCH_RSS_HINT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 14, 20, undefined, 'system', 'figmaNode');

// Approved 2026-10-28 static search hierarchy. These App metadata roles use
// the same registered static UI family as the input; reader body roles stay separate.
export const TYPE_SEARCH_RESULT_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 16, 24, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_RESULT_AUTHOR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10.5, 16.3, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_RESULT_CHAPTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 16, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_RESULT_INTRO = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 18.7, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_RESULT_TAG = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9.5, 15.2, undefined, 'system', 'appBaseline');

// The chapter title is a reading-surface role, but it is not user body text.
// Its line height remains owned by the responsive ReadingSurface layout map.
export const TYPE_READER_CHAPTER_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SERIF_SC_BOLD, 700, 23, undefined, undefined, 'system', 'figmaNode');
export const TYPE_READER_CONTROL_BOOK_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 16, 19.2, 0, 'system', 'figmaNode');
export const TYPE_READER_CONTROL_CHAPTER_SOURCE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 14.4, 0, 'system', 'figmaNode');
export const TYPE_READER_CONTROL_SOURCE_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 14.4, 0, 'system', 'figmaNode');
// The chapter switch row is a compact control role, separate from the
// top-bar chapter/source metadata. Its explicit line box prevents ArkUI from
// choosing a different auto baseline when the retained control tree is
// translated during the open/close morph.
export const TYPE_READER_CONTROL_CHAPTER_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 16.25, 0, 'system', 'figmaNode');

// Bookshelf metadata stays on fixed physical families and explicit line boxes.
// These roles preserve the current Cover/List baseline while preventing the
// retained projection's opacity/translate transition from inheriting ArkUI's
// variable-font auto baseline for small author/chapter labels.
export const TYPE_SHELF_LIST_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 15, 18, 0, 'system', 'figmaNode');
export const TYPE_SHELF_LIST_AUTHOR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 14, 0, 'system', 'figmaNode');
export const TYPE_SHELF_LIST_CHAPTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 14, 0, 'system', 'figmaNode');
export const TYPE_SHELF_LIST_STATUS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 14, 0, 'system', 'figmaNode');
// Approved compact shelf design: content/origin tags remain independent of
// chapter progress, with the same fixed face used by adjacent metadata.
export const TYPE_SHELF_METADATA_TAG = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 16, 0, 'system', 'figmaNode');
export const TYPE_SHELF_CONTINUE_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 18, 0, 'system', 'figmaNode');
export const TYPE_SHELF_CONTINUE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 16, 23, 0, 'system', 'figmaNode');
export const TYPE_SHELF_CONTINUE_AUTHOR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 15, 0, 'system', 'figmaNode');
export const TYPE_SHELF_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 16, 0, 'system', 'figmaNode');

// Source-switch candidates keep their compact Figma text tuples separate so
// the shared typography owner can change the row as one unit without changing
// its latency/chapter column geometry or state-specific colors.
export const TYPE_SOURCE_SWITCH_NAME = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, 12, undefined, 'system', 'figmaNode');
export const TYPE_SOURCE_SWITCH_LATENCY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 10, undefined, 'system', 'figmaNode');
export const TYPE_SOURCE_SWITCH_CHAPTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 9, 10, undefined, 'system', 'figmaNode');

// Selected 2026-10-06 novel source drawer.
// Generated from Reader-UI/design/source-switch/source-switch.visual.json. Do not edit.
// SHA256 15fcb934931e2715e7aa71f978ad4aed3787af578504b4d71b20da9323f8e3d7
// HarmonyOS uses the shared static UI faces with the reference line boxes.
export const TYPE_SOURCE_SWITCH_NOVEL_HEADING = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 24, 32.4, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_BOOK_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 16, 21, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_METADATA = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 17, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_CAPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 16.5, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_CURRENT_SOURCE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 19.2, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_COLUMN = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 16.5, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 17, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_DISCOVERY_STATUS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 20, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_DISCOVERY_COUNT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 14, 20, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_DISCOVERY_PHASE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 16.5, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_NAME = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 14, 20, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_CHAPTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_LATENCY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 20, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_LATENCY_UNIT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 20, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_FOOTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_EMPTY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 22.1, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_TOAST = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 19.8, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_SWITCH_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 20, 30, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_SWITCH_SOURCE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 15, 24, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 22.1, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_SWITCH_CAPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 20.4, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_NOVEL_ACTION_COMPACT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 17, undefined, 'system', 'appBaseline');

export const TYPE_SOURCE_SWITCH_NOVEL_DISCOVERY_STATUS_NARROW = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 20, undefined, 'system', 'appBaseline');

// Source-management rows use one compact metadata tuple for category, URL and
// the optional latest-check summary. They remain a single role so those three
// fields cannot drift while the primary source title keeps its own role.
export const TYPE_SOURCE_MANAGEMENT_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18, undefined, 'system', 'appBaseline');

// Source tools share the application UI faces and keep AUTO line boxes where needed.
export const TYPE_SOURCE_TOOLS_HEADING = TYPE_CARD_SECTION_HEADING;
export const TYPE_SOURCE_TOOLS_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_COMPACT_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_BODY = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_HINT = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_CAPTION = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_NOTE = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 16, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_DESCRIPTION = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 17, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_STATUS = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_URL = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_DEBUG_ID = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_CODE_INPUT = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_DEBUG_LOG = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 16, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_TOOLS_INHERITED_META = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, undefined, undefined, 'system', 'appBaseline');

// RulesManagementPage keeps its current compact editor geometry while moving
// the three repeated text tuples into named semantic roles. These values are
// deliberately identical to the existing page-local tuples; this slice only
// changes ownership so a later visual pass can update the rules surface from
// one place without changing its current baseline.
export const TYPE_RULES_MANAGEMENT_HEADING = TYPE_CARD_SECTION_HEADING;
export const TYPE_RULES_MANAGEMENT_INPUT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RULES_MANAGEMENT_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, undefined, undefined, 'system', 'figmaNode');

// Bookshelf-management roles.
export const TYPE_SHELF_MANAGEMENT_NOTE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 16, undefined, 'system', 'figmaNode');
export const TYPE_SHELF_MANAGEMENT_STATUS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18, undefined, 'system', 'figmaNode');
export const TYPE_SHELF_MANAGEMENT_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, undefined, undefined, 'system', 'figmaNode');
export const TYPE_SHELF_MANAGEMENT_BODY_MUTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, undefined, undefined, 'system', 'figmaNode');
export const TYPE_SHELF_MANAGEMENT_META = TYPE_APP_ROW_DETAIL;
export const TYPE_SHELF_MANAGEMENT_GROUP_TITLE = TYPE_APP_ROW_LABEL;
export const TYPE_SHELF_MANAGEMENT_ROW_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, undefined, undefined, 'system', 'figmaNode');
export const TYPE_SHELF_MANAGEMENT_BOOK_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, undefined, undefined, 'system', 'figmaNode');
export const TYPE_SHELF_MANAGEMENT_HEADING = TYPE_CARD_SECTION_HEADING;
export const TYPE_SHELF_MANAGEMENT_BUTTON = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, undefined, undefined, 'system', 'figmaNode');
export const TYPE_SHELF_MANAGEMENT_SMALL_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, undefined, undefined, 'system', 'figmaNode');

// Immersive page chrome. These roles currently share the Figma
// `Reader/ImmersiveMeta` tuple, but remain separate semantic contracts so a
// later design change to time, progress, or page ordinal does not couple the
// other corners by accident.
export const TYPE_READER_IMMERSIVE_TOP_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12.5, 14, 0, 'system', 'figmaNode');
export const TYPE_READER_IMMERSIVE_TIME = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 16, 0, 'system', 'figmaNode');
export const TYPE_READER_IMMERSIVE_PROGRESS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 16, 0, 'system', 'figmaNode');
export const TYPE_READER_IMMERSIVE_PAGE_ORDINAL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 16, 0, 'system', 'figmaNode');
export const TYPE_READER_SESSION_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 12.5, 0, 'system', 'figmaNode');
export const TYPE_READER_SESSION_COUNTDOWN = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 8, 8, 0, 'system', 'figmaNode');

// Application forms, actions, and metadata.
export const TYPE_FORM_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, undefined, undefined, 'system', 'appBaseline');
export const TYPE_FORM_BODY_INPUT = TYPE_FORM_BODY;
export const TYPE_FORM_LABEL_ACTION = TYPE_CARD_SECTION_HEADING;
export const TYPE_FORM_STATE_BODY = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 14, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_EMPTY_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 19, undefined, undefined, 'system', 'appBaseline');
export const TYPE_APP_SECTION_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 15, 18, undefined, 'system', 'appBaseline');
export const TYPE_APP_INHERITED_BODY = TYPE_APP_ROW_DETAIL;
export const TYPE_APP_FILTER_OPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 18, undefined, 'system', 'appBaseline');
// Shelf capsules keep their own label and update badge line boxes.
export const TYPE_SHELF_FILTER_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_UPDATE_BADGE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 16, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_SELECTION_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 15.6, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_SELECTION_HEADING = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 24, 34.49, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_SELECTION_CHECK = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_SELECTION_REMOVE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 13.31, undefined, 'system', 'appBaseline');
export const TYPE_APP_INHERITED_STATE = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 14, undefined, undefined, 'system', 'appBaseline');
export const TYPE_APP_COMPACT_BADGE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_APP_INHERITED_LABEL = TYPE_APP_ROW_LABEL;
export const TYPE_APP_SEGMENT_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 16, undefined, 'system', 'appBaseline');
export const TYPE_APP_SEGMENT_LABEL_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 16, undefined, 'system', 'appBaseline');
export const TYPE_APP_INHERITED_OPTION = TYPE_APP_SEGMENT_LABEL;
export const TYPE_SHELF_STATE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 17, 25.5, undefined, 'system', 'appBaseline');
export const TYPE_APP_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 19.5, undefined, 'system', 'appBaseline');
export const TYPE_APP_PRIMARY_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 13, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DETAIL_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 20, 26, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DETAIL_WIDE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 18, 23, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DETAIL_AUTHOR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 20, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DETAIL_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 15, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DETAIL_TAG = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 18, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DETAIL_SOURCE_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, 12, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DETAIL_DESCRIPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 21.45, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DETAIL_SUMMARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 24, undefined, 'system', 'appBaseline');
export const TYPE_APP_COMPACT_PRIMARY_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DETAIL_EMPTY = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 21.45, undefined, 'system', 'appBaseline');
export const TYPE_BOOK_DIRECTORY_ENTRY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 14, undefined, undefined, 'system', 'figmaNode');
export const TYPE_BOOK_DETAIL_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 14.3, undefined, 'system', 'appBaseline');
export const TYPE_FILE_IMPORT_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 18, 24.75, undefined, 'system', 'appBaseline');
export const TYPE_FILE_IMPORT_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 19.5, -0.0762, 'system', 'appBaseline');
export const TYPE_FILE_IMPORT_HINT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 16.5, 0.0645, 'system', 'appBaseline');
export const TYPE_FILE_IMPORT_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 19.5, -0.0762, 'system', 'appBaseline');
export const TYPE_FILE_IMPORT_CANCEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 13, 19.5, -0.0762, 'system', 'appBaseline');
export const TYPE_FILE_IMPORT_PROGRESS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 14, 21, undefined, 'system', 'appBaseline');
export const TYPE_FILE_IMPORT_WAIT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 16.5, undefined, 'system', 'appBaseline');
export const TYPE_FILE_IMPORT_NAME = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_APP_INHERITED_HINT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_FILE_IMPORT_BADGE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 15, 0.3672, 'system', 'appBaseline');
export const TYPE_JSON_IMPORT_DESCRIPTION = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 19, undefined, 'system', 'appBaseline');
export const TYPE_FORM_ACTION = TYPE_SHELF_MANAGEMENT_BUTTON;
export const TYPE_FORM_URL_INPUT = TYPE_FORM_BODY_INPUT;
export const TYPE_FORM_NOTE = TYPE_SOURCE_TOOLS_NOTE;
export const TYPE_DIALOG_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 16, undefined, 'system', 'appBaseline');
export const TYPE_SELECT_LIBRARY_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 15, undefined, 'system', 'appBaseline');
export const TYPE_DISCOVER_SOURCE_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 13.2, undefined, 'system', 'appBaseline');
export const TYPE_DISCOVER_CATEGORY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 15.6, undefined, 'system', 'appBaseline');
export const TYPE_DISCOVER_FILTER_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 15.6, undefined, 'system', 'appBaseline');
export const TYPE_DISCOVER_FILTER_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 15.56, undefined, 'system', 'appBaseline');
export const TYPE_DISCOVER_RANK_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 15, 18.75, undefined, 'system', 'appBaseline');
export const TYPE_DISCOVER_STATE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 18, undefined, 'system', 'appBaseline');
export const TYPE_DISCOVER_STATUS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 15, undefined, 'system', 'appBaseline');
export const TYPE_APP_SMALL_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_DISCOVER_AUTHOR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 15.56, undefined, 'system', 'appBaseline');
export const TYPE_DISCOVER_INTRO = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 17.4, undefined, 'system', 'appBaseline');
export const TYPE_RSS_SOURCE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RSS_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, undefined, undefined, 'system', 'figmaNode');
export const TYPE_RSS_LINK_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RSS_ARTICLE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 20, 26, undefined, 'system', 'appBaseline');
export const TYPE_APP_SMALL_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RSS_ARTICLE_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 15, 26, undefined, 'system', 'appBaseline');
export const TYPE_RSS_BOTTOM_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RSS_HOME_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 29, 41, undefined, 'system', 'appBaseline');
export const TYPE_RSS_REFRESH_STATUS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RSS_SECTION_HEADING = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 15, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RSS_UNREAD_COUNT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 16, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RSS_ENTRY_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 16.25, undefined, 'system', 'appBaseline');
export const TYPE_RSS_ENTRY_DESCRIPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 15.95, undefined, 'system', 'appBaseline');
export const TYPE_RSS_STATE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 17, 21.25, undefined, 'system', 'appBaseline');
export const TYPE_RSS_STATE_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18.6, undefined, 'system', 'appBaseline');
export const TYPE_RSS_ERROR_REASON = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RSS_STATE_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, undefined, undefined, 'system', 'appBaseline');
export const TYPE_FORM_STATUS = TYPE_SOURCE_TOOLS_STATUS;
export const TYPE_FORM_HINT = TYPE_SOURCE_TOOLS_HINT;
export const TYPE_FORM_SECTION_HEADING = TYPE_RULES_MANAGEMENT_HEADING;
export const TYPE_FORM_INPUT = TYPE_FORM_BODY_INPUT;
export const TYPE_SEARCH_HISTORY_STATUS = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 20, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_HISTORY_HEADING = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 18, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_HISTORY_KEYWORD = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, SEARCH_HISTORY_FONT_SIZE, SEARCH_HISTORY_LINE_HEIGHT, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_HISTORY_EMPTY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_PROGRESS_META = TYPE_FILE_IMPORT_WAIT;
export const TYPE_SEARCH_RESULT_COUNT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 14, 21, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_STATE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 17, 25.5, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_STATE_DESCRIPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 21.125, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_SUGGESTION_HEADING = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_APP_SECONDARY_ACTION = TYPE_APP_PRIMARY_ACTION;
export const TYPE_SEARCH_SUGGESTION_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 19.5, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_RETRY_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_PANEL_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 13, 18, undefined, 'system', 'appBaseline');
export const TYPE_READER_PANEL_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_PANEL_CAPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_PANEL_NUMBER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, undefined, undefined, 'system', 'appBaseline');
export const TYPE_RULES_INHERITED_DESCRIPTION = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 17, undefined, 'system', 'appBaseline');
export const TYPE_RULES_INHERITED_NOTE = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 16, undefined, 'system', 'appBaseline');
export const TYPE_RULES_ENTITY_TITLE = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_APP_INHERITED_CAPTION = TYPE_SOURCE_TOOLS_INHERITED_META;
export const TYPE_RULES_COMPACT_ACTION = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_SETTINGS_CACHE_ACTION = TYPE_APP_COMPACT_PRIMARY_ACTION;
export const TYPE_SETTINGS_DANGER_LABEL = TYPE_APP_ROW_LABEL;
export const TYPE_SOURCE_MANAGEMENT_COUNT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_MANAGEMENT_STATUS = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_FORM_COMPACT_ACTION = TYPE_SOURCE_TOOLS_COMPACT_ACTION;
export const TYPE_SOURCE_STATE_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 15, 22, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_MANAGEMENT_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 15.34, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_MANAGEMENT_ROW_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 14, 22, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_MANAGEMENT_ROW_URL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 18, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_HEADING = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 12.32, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_SORT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 12, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_COLUMN = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 8, undefined, undefined, 'system', 'appBaseline');
export const TYPE_APP_LOADING_BODY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 20, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_MESSAGE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_RECOVERY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 12, undefined, 'system', 'appBaseline');
export const TYPE_SOURCE_SWITCH_FOOTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 8, 12, undefined, 'system', 'appBaseline');
export const TYPE_SYNC_MUTED_HEADING = TYPE_SECTION_HEADING;
export const TYPE_SYNC_INPUT = TYPE_FORM_BODY_INPUT;
export const TYPE_SYNC_CONFLICT_META = TYPE_APP_ROW_DETAIL;
export const TYPE_SYNC_ROW_LABEL = TYPE_APP_ROW_LABEL;
export const TYPE_SYNC_BACKUP_ACTION = TYPE_APP_SECONDARY_ACTION;
export const TYPE_SYNC_HISTORY_STATUS = TYPE_APP_ROW_DETAIL;
export const TYPE_SHELF_SELECTION_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 16, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_SELECTION_TITLE_WIDE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 16, 19.5, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_SELECTION_AUTHOR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 13.5, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_SELECTION_AUTHOR_WIDE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 13, 16, undefined, 'system', 'appBaseline');
export const TYPE_SHELF_COVER_PLACEHOLDER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 15, 18.3, undefined, 'system', 'appBaseline');
// Search/stop labels share a stable action slot with native LoadingProgress.
export const TYPE_SEARCH_FIELD_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 20, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_FIELD_ACTION_WIDE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 22, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_SCOPE_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 12, undefined, 'system', 'appBaseline');
export const TYPE_SEARCH_SCOPE_SELECTED = TYPE_SOURCE_SWITCH_RECOVERY;

// The appearance library uses physical static faces in both retained states.
// The consumer still owns selected-state choice and native variable-font options.
export const TYPE_SELECT_APPEARANCE_LIBRARY_OPTION_REGULAR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, 13, undefined, 'system', 'appBaseline');
export const TYPE_SELECT_APPEARANCE_LIBRARY_OPTION_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 13, undefined, 'system', 'appBaseline');

// Directory/bookmark chrome uses finite shared roles in both retained and
// compatibility panels. Content, state, hierarchy and motion remain untouched.
export const TYPE_READER_DIRECTORY_HEADING = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 20, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_COLLAPSE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_TAB = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_TITLE_INTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_CURRENT_TITLE = TYPE_SOURCE_TOOLS_COMPACT_ACTION;
export const TYPE_READER_DIRECTORY_CURRENT_CAPTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_POSITION_INTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_EMPTY_TITLE = TYPE_DIALOG_ACTION;
export const TYPE_READER_BOOKMARK_BODY = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_LOADING = TYPE_SOURCE_TOOLS_CAPTION;
export const TYPE_READER_BOOKMARK_CHAPTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_META = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_PENDING = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 8, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_PENDING_LEGACY = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 8, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_EXCERPT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_EXCERPT_LEGACY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_TAB_COMPACT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_SHEET_TAB = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_POSITION = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_FOOTER_META = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_SHEET_CHAPTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_SHEET_META = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9.5, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_BOOKMARK_SHEET_EXCERPT = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 15, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_TAB_LEGACY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_TITLE_LEGACY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 12.32, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_DISCLOSURE = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 18, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_RULE_HEADING = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_BOOK_TITLE = TYPE_SHELF_MANAGEMENT_HEADING;
export const TYPE_READER_DIRECTORY_CHAPTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_DIRECTORY_SOURCE_ACTION = TYPE_RSS_REFRESH_STATUS;
export const TYPE_READER_DIRECTORY_OFFLINE_ACTION = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 13, undefined, undefined, 'system', 'appBaseline');

// Remaining panel chrome keeps the retained and compatibility contracts
// together. Finite role aliases reuse identical physical contracts; live
// preview faces and motion expressions remain with their existing owner.
export const TYPE_READER_APPEARANCE_FULL_COMPAT_HEADER_LABEL = TYPE_READER_DIRECTORY_HEADING;
export const TYPE_READER_APPEARANCE_FULL_COMPAT_HEADER_COLLAPSE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_FULL_COMPAT_THEME_LIBRARY_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 17, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_FULL_COMPAT_THEME_LIBRARY_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_FULL_COMPAT_FULL_THEME_CARD_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_FULL_COMPAT_THEME_ACTION_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_FULL_COMPAT_FONT_LIBRARY_LABEL = TYPE_SELECT_APPEARANCE_VALUE;
export const TYPE_READER_APPEARANCE_FULL_COMPAT_FONT_LIBRARY_LABEL_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_FULL_COMPAT_FULL_FONT_CELL_PREVIEW = new ReaderInheritedTextStyle(
  undefined, 400, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_FULL_COMPAT_TYPOGRAPHY_LIBRARY_LABEL = TYPE_READER_APPEARANCE_FULL_COMPAT_THEME_LIBRARY_LABEL;
export const TYPE_READER_APPEARANCE_FULL_COMPAT_TYPOGRAPHY_LIBRARY_LABEL_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_FULL_COMPAT_INDENT_ROW_LABEL = TYPE_READER_DIRECTORY_COLLAPSE;
export const TYPE_READER_APPEARANCE_FULL_COMPAT_INDENT_OPTION_LABEL = TYPE_READER_DIRECTORY_POSITION;
export const TYPE_READER_APPEARANCE_FULL_COMPAT_SELECT_FIELD_VALUE = TYPE_READER_DIRECTORY_COLLAPSE;
export const TYPE_READER_APPEARANCE_FULL_COMPAT_SELECT_FIELD_VALUE_SECONDARY = TYPE_READER_BOOKMARK_ACTION;
export const TYPE_READER_APPEARANCE_FULL_COMPAT_STEPPER_ROW_VALUE = TYPE_READER_DIRECTORY_TAB_COMPACT;
export const TYPE_READER_APPEARANCE_FULL_COMPAT_STEPPER_ROW_VALUE_SECONDARY = TYPE_APP_SMALL_LABEL;
export const TYPE_READER_APPEARANCE_FULL_COMPAT_STEP_BUTTON_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_QUICK_COMPAT_THEME_SECTION_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, 9.9, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_QUICK_COMPAT_FONT_SECTION_LABEL = TYPE_READER_APPEARANCE_QUICK_COMPAT_THEME_SECTION_LABEL;
export const TYPE_READER_APPEARANCE_QUICK_COMPAT_COMPACT_FONT_CELL_PREVIEW = new ReaderInheritedTextStyle(
  undefined, 400, 8, 10, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_SHARED_COMPAT_SHARED_THEME_HEADER_LABEL = TYPE_READER_APPEARANCE_QUICK_COMPAT_THEME_SECTION_LABEL;
export const TYPE_READER_APPEARANCE_SHARED_COMPAT_SHARED_THEME_HEADER_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 7.5, 8, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_SHARED_COMPAT_SHARED_FONT_HEADER_LABEL = TYPE_READER_APPEARANCE_QUICK_COMPAT_THEME_SECTION_LABEL;
export const TYPE_READER_APPEARANCE_SHARED_COMPAT_SHARED_FONT_CELL_PREVIEW = TYPE_READER_APPEARANCE_QUICK_COMPAT_COMPACT_FONT_CELL_PREVIEW;
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_HEADER_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 16.8, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_HEADER_COLLAPSE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_COLLAPSED_BACK_ACTOR_BACK = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 10, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_CONTROL_SECTION_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 14.4, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_CONTROL_SECTION_LABEL_SECONDARY = TYPE_SOURCE_SWITCH_NAME;
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_CHAPTER_BUTTON_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, 9, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_RUNNING_BUTTON_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, 9, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_STOP_BUTTON_LABEL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_CHAPTER_BUTTON_VALUE;
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_TIMER_SECTION_LABEL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_CONTROL_SECTION_LABEL;
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_TIMER_SECTION_META = TYPE_SOURCE_SWITCH_NAME;
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_TIMER_SECTION_LABEL_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 11, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_TIMER_SECTION_LABEL_TERTIARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 18, 22, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_TIMER_WHEEL_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 8, 8, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_DETAILS_SECTION_LABEL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_CONTROL_SECTION_LABEL;
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_DETAILS_SECTION_LABEL_SECONDARY = TYPE_SOURCE_SWITCH_NAME;
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_SPEED_ROW_LABEL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_HEADER_COLLAPSE;
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_SPEED_ROW_LABEL_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_SPEED_ROW_LABEL_TERTIARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_FULL_COMPAT_FOLLOW_HIGHLIGHT_ROW_LABEL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_HEADER_COLLAPSE;
export const TYPE_READER_AUTO_PAGE_QUICK_COMPAT_HEADER_BACK = TYPE_READER_AUTO_PAGE_FULL_COMPAT_COLLAPSED_BACK_ACTOR_BACK;
export const TYPE_READER_AUTO_PAGE_QUICK_COMPAT_CHAPTER_CONTROL_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, 9, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_QUICK_COMPAT_RUNNING_CONTROL_LABEL = TYPE_READER_AUTO_PAGE_QUICK_COMPAT_CHAPTER_CONTROL_VALUE;
export const TYPE_READER_AUTO_PAGE_QUICK_COMPAT_STOP_CONTROL_LABEL = TYPE_READER_AUTO_PAGE_QUICK_COMPAT_CHAPTER_CONTROL_VALUE;
export const TYPE_READER_AUTO_PAGE_QUICK_COMPAT_SPEED_CONTROL_LABEL = TYPE_SOURCE_TOOLS_COMPACT_ACTION;
export const TYPE_READER_AUTO_PAGE_QUICK_COMPAT_SPEED_CONTROL_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 11, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_QUICK_COMPAT_SPEED_BUTTON_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 18, 18, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, 9.9, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 7.5, 8, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 17, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_THEME_SHELL_VALUE = TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META_SECONDARY;
export const TYPE_READER_APPEARANCE_RETAINED_THEME_ACTION_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL = TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL;
export const TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 13, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_TERTIARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_FONT_CELL_PREVIEW = new ReaderInheritedTextStyle(
  undefined, 400, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_LAYOUT_LIBRARY_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 13, 17, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_LAYOUT_LIBRARY_LABEL_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_SELECT_FIELD_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE = TYPE_READER_APPEARANCE_RETAINED_SELECT_FIELD_VALUE;
export const TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_APPEARANCE_RETAINED_STEP_BUTTON_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 15, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_LABEL = TYPE_APP_SMALL_LABEL;
export const TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_META = TYPE_SOURCE_TOOLS_URL;
export const TYPE_READER_AUTO_PAGE_RETAINED_QUICK_BACK_BACK = TYPE_READER_BOOKMARK_ACTION;
export const TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE = TYPE_APP_SEGMENT_LABEL;
export const TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META = TYPE_SOURCE_TOOLS_URL;
export const TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE = TYPE_READER_AUTO_PAGE_FULL_COMPAT_CHAPTER_BUTTON_VALUE;
export const TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_RUNNING_BUTTON_LABEL;
export const TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_CHAPTER_BUTTON_VALUE;
export const TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_CONTROL_SECTION_LABEL;
export const TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META = TYPE_SOURCE_SWITCH_NAME;
export const TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY = TYPE_READER_AUTO_PAGE_FULL_COMPAT_TIMER_SECTION_LABEL_SECONDARY;
export const TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY = TYPE_READER_AUTO_PAGE_FULL_COMPAT_TIMER_SECTION_LABEL_TERTIARY;
export const TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 18, 18, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_HEADER_COLLAPSE;
export const TYPE_READER_CONTROLS_RETAINED_CONTROL_HEADER_VALUE = TYPE_READER_DIRECTORY_RULE_HEADING;
export const TYPE_READER_CONTROLS_RETAINED_CONTROL_HEADER_COLLAPSE = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 16.8, undefined, 'system', 'appBaseline');
export const TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL_SECONDARY = TYPE_READER_BOOKMARK_ACTION;
export const TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_CONTROLS_RETAINED_PROGRESS_ROW_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 9, undefined, 'system', 'appBaseline');
export const TYPE_READER_CONTROLS_RETAINED_BRIGHTNESS_RAIL_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 13, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 15, undefined, 'system', 'figmaNode');
export const TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL_ACTIVE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 15, undefined, 'system', 'figmaNode');
export const TYPE_READER_REPLACE_RETAINED_QUICK_BACK_BACK = TYPE_READER_BOOKMARK_ACTION;
export const TYPE_READER_REPLACE_RETAINED_TOOLBAR_BUTTON_LABEL = TYPE_SOURCE_TOOLS_COMPACT_ACTION;
export const TYPE_READER_REPLACE_RETAINED_RULE_ROW_PATTERN = TYPE_READER_DIRECTORY_POSITION;
export const TYPE_READER_REPLACE_RETAINED_RULE_ROW_META = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 8, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_REPLACE_RETAINED_STATUS_CONTENT_STATUS = TYPE_SOURCE_TOOLS_CAPTION;
export const TYPE_READER_REPLACE_RETAINED_TEXT_ACTION_LABEL = TYPE_SOURCE_TOOLS_HINT;
export const TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_BACK = TYPE_SOURCE_TOOLS_HINT;
export const TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_VALUE = TYPE_SHELF_MANAGEMENT_GROUP_TITLE;
export const TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_TITLE = TYPE_SOURCE_TOOLS_BODY;
export const TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_LABEL = TYPE_SOURCE_TOOLS_BODY;
export const TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_STATUS = TYPE_SOURCE_TOOLS_HINT;
export const TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_LABEL_SECONDARY = TYPE_SOURCE_TOOLS_HINT;
export const TYPE_READER_REPLACE_RETAINED_EDITOR_ACTIONS_CANCEL = TYPE_SOURCE_TOOLS_HINT;
export const TYPE_READER_REPLACE_RETAINED_EDITOR_ACTIONS_SAVE = TYPE_SOURCE_TOOLS_HINT;
export const TYPE_READER_REPLACE_RETAINED_EDITOR_FIELDS_LABEL = TYPE_SOURCE_TOOLS_CAPTION;
export const TYPE_READER_REPLACE_RETAINED_EDITOR_TEXT_LABEL = TYPE_SOURCE_TOOLS_CAPTION;
export const TYPE_READER_REPLACE_RETAINED_EDITOR_TEXT_INPUT = TYPE_SOURCE_TOOLS_HINT;
export const TYPE_READER_REPLACE_RETAINED_EDITOR_FLAG_LABEL = TYPE_SOURCE_TOOLS_BODY;
export const TYPE_READER_REPLACE_RETAINED_PREVIEW_CONTENT_TITLE = TYPE_SOURCE_TOOLS_BODY;
export const TYPE_READER_REPLACE_RETAINED_PREVIEW_CONTENT_LABEL = TYPE_SOURCE_TOOLS_CAPTION;
export const TYPE_READER_REPLACE_RETAINED_PREVIEW_CONTENT_LABEL_SECONDARY = TYPE_SOURCE_TOOLS_COMPACT_ACTION;
export const TYPE_READER_REPLACE_RETAINED_PREVIEW_CONTENT_VALUE = TYPE_SOURCE_TOOLS_BODY;
export const TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT = TYPE_SEARCH_READER_QUICK_INPUT;
export const TYPE_READER_SEARCH_RETAINED_QUICK_BACK_BACK = TYPE_APP_COMPACT_BADGE;
export const TYPE_READER_SEARCH_RETAINED_RESULTS_BODY_STATUS = TYPE_SOURCE_TOOLS_HINT;
export const TYPE_READER_SEARCH_RETAINED_LOAD_MORE_ACTION_STATUS = TYPE_READER_DIRECTORY_POSITION;
export const TYPE_READER_SEARCH_RETAINED_RESULT_ROW_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 13.2, undefined, 'system', 'appBaseline');
export const TYPE_READER_SEARCH_RETAINED_RESULT_SNIPPET_SNIPPET = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, 13.95, undefined, 'system', 'appBaseline');
export const TYPE_READER_SETTINGS_RETAINED_SCREEN_GROUP_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_SETTINGS_RETAINED_SEGMENT_ROW_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_SETTINGS_RETAINED_ADDED_GROUP_LABEL = TYPE_READER_SETTINGS_RETAINED_SCREEN_GROUP_LABEL;
export const TYPE_READER_SETTINGS_RETAINED_TOGGLE_ROW_LABEL = TYPE_READER_DIRECTORY_TAB_COMPACT;
export const TYPE_READER_SETTINGS_RETAINED_JUSTIFY_TOGGLE_ROW_LABEL = TYPE_READER_DIRECTORY_TAB_COMPACT;
export const TYPE_READER_TIMER_RETAINED_BUILD_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 8, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_PLAYBACK_STATUS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 12, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 11, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_TIMER_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 12, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_TIMER_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_TIMER_LABEL_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_TIMER_PRESET_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 12, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_TIMER_STEPPER_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_SPEED_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 12, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_TTS_SERVICE_TYPE_TAB_VALUE = TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE;
export const TYPE_READER_TTS_RETAINED_TTS_SERVICE_TYPE_TAB_VALUE_SECONDARY = TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_TERTIARY;
export const TYPE_READER_TTS_RETAINED_TTS_CLOSED_CONFIG_ROW_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_SECTION_HEADER_LABEL = TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE;
export const TYPE_READER_TTS_RETAINED_SECTION_HEADER_META = TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_TERTIARY;
export const TYPE_READER_TTS_RETAINED_VOICE_SELECTOR_ROW_LABEL = TYPE_READER_TTS_RETAINED_TIMER_LABEL;
export const TYPE_READER_TTS_RETAINED_TTS_SELECT_VALUE_FIELD_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_TTS_SELECT_VALUE_FIELD_VALUE_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 12, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_RETAINED_TOGGLE_ROW_VALUE = TYPE_READER_TTS_RETAINED_TIMER_LABEL;
export const TYPE_READER_TTS_RETAINED_ONLINE_SERVICE_INFO_ROW_LABEL = TYPE_READER_TTS_RETAINED_TIMER_LABEL;
export const TYPE_READER_TTS_RETAINED_ONLINE_SERVICE_INFO_ROW_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_SEARCH_QUICK_COMPAT_SEARCH_HEADER_BACK = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_SEARCH_QUICK_COMPAT_SEARCH_HEADER_LABEL = TYPE_APP_COMPACT_BADGE;
export const TYPE_READER_SEARCH_QUICK_COMPAT_RESULTS_BODY_STATUS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, undefined, undefined, 'system', 'figmaNode');
export const TYPE_READER_SEARCH_QUICK_COMPAT_RESULT_ROW_TITLE = TYPE_APP_COMPACT_BADGE;
export const TYPE_READER_SEARCH_QUICK_COMPAT_RESULT_SNIPPET_SNIPPET = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 8, 10, undefined, 'system', 'appBaseline');
export const TYPE_READER_REPLACE_QUICK_COMPAT_HEADER_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 14.04, undefined, 'system', 'appBaseline');
export const TYPE_READER_REPLACE_QUICK_COMPAT_RULE_BODY_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_REPLACE_QUICK_COMPAT_RULE_ROW_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 9, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_REPLACE_QUICK_COMPAT_FOOTER_BUTTON_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 8, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_SEARCH_FULL_COMPAT_HEADER_LABEL = TYPE_RULES_MANAGEMENT_HEADING;
export const TYPE_READER_SEARCH_FULL_COMPAT_HEADER_COLLAPSE = TYPE_READER_BOOKMARK_ACTION;
export const TYPE_READER_SEARCH_FULL_COMPAT_RESULTS_BODY_STATUS = TYPE_SHELF_MANAGEMENT_BODY;
export const TYPE_READER_SEARCH_FULL_COMPAT_RESULT_ROW_TITLE = TYPE_SHELF_MANAGEMENT_BUTTON;
export const TYPE_READER_SEARCH_FULL_COMPAT_RESULT_SNIPPET_SNIPPET = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_SETTINGS_FULL_COMPAT_HEADER_LABEL = TYPE_READER_CONTROLS_RETAINED_REPLACE_HEADER_LABEL;
export const TYPE_READER_SETTINGS_FULL_COMPAT_HEADER_COLLAPSE = TYPE_READER_BOOKMARK_ACTION;
export const TYPE_READER_SETTINGS_FULL_COMPAT_FULL_SEGMENT_ROW_VALUE = TYPE_READER_DIRECTORY_TITLE;
export const TYPE_READER_SETTINGS_FULL_COMPAT_FULL_SEGMENT_OPTION_VALUE = TYPE_READER_SETTINGS_RETAINED_SEGMENT_ROW_VALUE;
export const TYPE_READER_SETTINGS_FULL_COMPAT_SECTION_TITLE_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 14.4, 0.48, 'system', 'appBaseline');
export const TYPE_READER_SETTINGS_FULL_COMPAT_TOGGLE_ROW_LABEL = TYPE_READER_SEARCH_RETAINED_RESULT_ROW_TITLE;
export const TYPE_READER_SETTINGS_FULL_COMPAT_JUSTIFY_TOGGLE_ROW_LABEL = TYPE_READER_SEARCH_RETAINED_RESULT_ROW_TITLE;
export const TYPE_READER_SETTINGS_QUICK_COMPAT_SEGMENT_ROW_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, 12, undefined, 'system', 'appBaseline');
export const TYPE_READER_SETTINGS_QUICK_COMPAT_SEGMENT_OPTION_VALUE = TYPE_READER_DIRECTORY_POSITION;
export const TYPE_READER_TTS_CONFIG_BUILD_STATUS = TYPE_READER_TTS_RETAINED_TTS_CLOSED_CONFIG_ROW_VALUE;
export const TYPE_READER_TTS_CONFIG_BUILD_LABEL = TYPE_READER_TTS_RETAINED_TIMER_LABEL;
export const TYPE_READER_TTS_CONFIG_CHOICE_ROW_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14.28, 14.28, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_CONFIG_CHOICE_ROW_VALUE_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 10, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_CONFIG_CHOICE_ROW_VALUE_TERTIARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, 10, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_CONFIG_MANAGER_FORM_LABEL = TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE_SECONDARY;
export const TYPE_READER_TTS_CONFIG_MANAGER_FORM_INPUT = TYPE_FORM_BODY_INPUT;
export const TYPE_READER_TTS_CONFIG_MANAGER_FORM_INPUT_SECONDARY = TYPE_FORM_URL_INPUT;
export const TYPE_READER_TTS_CONFIG_MANAGER_FORM_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_CONFIG_MANAGER_FORM_STATUS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_CONFIG_MANAGER_FOOTER_CANCEL = TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_SECONDARY;
export const TYPE_READER_TTS_CONFIG_MANAGER_FOOTER_SAVE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_CONFIG_FORMAT_CHOICE_LABEL = TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE_SECONDARY;
export const TYPE_READER_TTS_FULL_COMPAT_HEADER_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 17, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_FULL_COMPAT_HEADER_COLLAPSE = TYPE_READER_AUTO_PAGE_FULL_COMPAT_HEADER_COLLAPSE;
export const TYPE_READER_TTS_FULL_COMPAT_PLAYBACK_SECTION_LABEL = TYPE_APP_SEGMENT_LABEL;
export const TYPE_READER_TTS_FULL_COMPAT_PLAYBACK_SECTION_STATUS = TYPE_READER_DIRECTORY_TAB_LEGACY;
export const TYPE_READER_TTS_FULL_COMPAT_PLAYBACK_SECTION_STATUS_SECONDARY = TYPE_SOURCE_TOOLS_CAPTION;
export const TYPE_READER_TTS_FULL_COMPAT_TIMER_SECTION_LABEL = TYPE_APP_SEGMENT_LABEL;
export const TYPE_READER_TTS_FULL_COMPAT_TIMER_SECTION_META = TYPE_READER_DIRECTORY_TAB_LEGACY;
export const TYPE_READER_TTS_FULL_COMPAT_TIMER_SUMMARY_BLOCK_LABEL = TYPE_SOURCE_TOOLS_URL;
export const TYPE_READER_TTS_FULL_COMPAT_TIMER_SUMMARY_BLOCK_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 20, 22, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_FULL_COMPAT_TIMER_WHEELS_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 18, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_FULL_COMPAT_TIMER_WHEEL_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_FULL_COMPAT_TIMER_WHEEL_VALUE_SECONDARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 17, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_FULL_COMPAT_TIMER_WHEEL_VALUE_TERTIARY = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_FULL_COMPAT_RATE_SECTION_LABEL = TYPE_APP_SEGMENT_LABEL;
export const TYPE_READER_TTS_FULL_COMPAT_RATE_SECTION_VALUE = TYPE_SOURCE_TOOLS_URL;
export const TYPE_READER_TTS_FULL_COMPAT_RATE_SECTION_VALUE_SECONDARY = TYPE_READER_BOOKMARK_META;
export const TYPE_READER_TTS_FULL_COMPAT_TTS_CONFIG_HEADER_LABEL = TYPE_APP_SEGMENT_LABEL;
export const TYPE_READER_TTS_FULL_COMPAT_TTS_CONFIG_HEADER_LABEL_SECONDARY = TYPE_SOURCE_TOOLS_URL;
export const TYPE_READER_TTS_FULL_COMPAT_TTS_SERVICE_TYPE_TAB_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 15.6, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_FULL_COMPAT_TTS_SERVICE_TYPE_TAB_VALUE_SECONDARY = TYPE_READER_APPEARANCE_FULL_COMPAT_HEADER_COLLAPSE;
export const TYPE_READER_TTS_FULL_COMPAT_TTS_CLOSED_CONFIG_ROW_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 15.6, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_FULL_COMPAT_SECTION_HEADER_LABEL = TYPE_APP_SEGMENT_LABEL;
export const TYPE_READER_TTS_FULL_COMPAT_SECTION_HEADER_META = TYPE_SOURCE_TOOLS_URL;
export const TYPE_READER_TTS_FULL_COMPAT_SELECTOR_ROW_LABEL = TYPE_SHELF_MANAGEMENT_BUTTON;
export const TYPE_READER_TTS_FULL_COMPAT_TTS_SELECT_VALUE_FIELD_VALUE = TYPE_SELECT_APPEARANCE_VALUE;
export const TYPE_READER_TTS_FULL_COMPAT_TOGGLE_ROW_LABEL = TYPE_SOURCE_TOOLS_COMPACT_ACTION;
export const TYPE_READER_TTS_QUICK_COMPAT_PLAYBACK_ROW_VALUE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 12, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_QUICK_COMPAT_TIMER_ROW_LABEL = TYPE_READER_TTS_QUICK_COMPAT_PLAYBACK_ROW_VALUE;
export const TYPE_READER_TTS_QUICK_COMPAT_TIMER_ROW_VALUE = TYPE_APP_SEGMENT_LABEL;
export const TYPE_READER_TTS_QUICK_COMPAT_RATE_ROW_LABEL = TYPE_READER_TTS_QUICK_COMPAT_PLAYBACK_ROW_VALUE;
export const TYPE_READER_TTS_QUICK_COMPAT_RATE_ROW_VALUE = TYPE_SOURCE_SWITCH_RECOVERY;

/** Inline emphasis inherits the snippet parent's shared font size and line box.
 * This partial contract cannot invent a dummy size or override body layout. */
export class ReaderInlineTextStyle {
  readonly fontFamily: string | undefined;
  readonly fontWeight: number;
  constructor(fontFamily: string | undefined, fontWeight: number) {
    this.fontFamily = fontFamily; this.fontWeight = fontWeight;
  }
}

// Reading control finite variants and bounded morph endpoints. Timing and
// geometry remain in their original persistent owners.
export const TYPE_READER_THEME_SUMMARY_PHONE = TYPE_READER_APPEARANCE_SHARED_COMPAT_SHARED_THEME_HEADER_META;
export const TYPE_READER_THEME_SUMMARY_TABLET = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 8, 8, undefined, 'system', 'appBaseline');
export const TYPE_READER_TIMER_WHEEL_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 17, 17, undefined, 'system', 'appBaseline');
export const TYPE_READER_TIMER_WHEEL_NEIGHBOUR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 11, undefined, 'system', 'appBaseline');
export const TYPE_READER_TIMER_WHEEL_RETAINED_SELECTED = TYPE_READER_TTS_FULL_COMPAT_TIMER_WHEEL_VALUE_SECONDARY;
export const TYPE_READER_TIMER_WHEEL_RETAINED_NEIGHBOUR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_SPEED_LABEL_QUICK = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_SPEED_LABEL_FULL = TYPE_READER_TTS_FULL_COMPAT_HEADER_COLLAPSE;
export const TYPE_READER_AUTO_SPEED_VALUE_QUICK = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 13, undefined, 'system', 'appBaseline');
export const TYPE_READER_AUTO_SPEED_VALUE_FULL = TYPE_READER_AUTO_PAGE_FULL_COMPAT_SPEED_ROW_LABEL_SECONDARY;
export const TYPE_READER_CONTROL_HEADER_INTER = TYPE_READER_AUTO_PAGE_FULL_COMPAT_HEADER_LABEL;
export const TYPE_READER_CONTROL_HEADER_UI = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 14, 20, undefined, 'system', 'appBaseline');
export const TYPE_READER_CONTROL_COLLAPSE_INTER = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 12, undefined, 'system', 'appBaseline');
export const TYPE_READER_CONTROL_COLLAPSE_UI = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_CONTROL_COLLAPSE_TTS = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 10, undefined, 'system', 'figmaNode');
export const TYPE_READER_REPLACE_RULE_NAME = TYPE_SOURCE_TOOLS_ACTION;
export const TYPE_READER_SETTINGS_SEGMENT_LABEL_QUICK = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 10, 12, undefined, 'system', 'appBaseline');
export const TYPE_READER_SETTINGS_SEGMENT_LABEL_FULL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 11, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_SECTION_SPEED_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 11, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_SECTION_META = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 10, 14, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_QUICK_PLAYBACK_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 16, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_QUICK_SETTING_LABEL = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 12, 18, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_MANAGER_TITLE = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 15, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_CONFIGURATION_TITLE = TYPE_READER_TTS_RETAINED_SECTION_HEADER_LABEL;
export const TYPE_READER_TTS_CHOICE_REGULAR = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 12, 17, undefined, 'system', 'appBaseline');
export const TYPE_READER_TTS_CHOICE_SELECTED = TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL_SECONDARY;
export const TYPE_READER_TTS_VOICE_REGULAR = TYPE_READER_APPEARANCE_RETAINED_LAYOUT_LIBRARY_LABEL;
export const TYPE_READER_TTS_VOICE_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 13, 17, undefined, 'system', 'appBaseline');
export const TYPE_READER_INDENT_OPTION_REGULAR = TYPE_READER_SETTINGS_FULL_COMPAT_FULL_SEGMENT_OPTION_VALUE;
export const TYPE_READER_INDENT_OPTION_SELECTED = new ReaderTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_BOLD, 700, 9, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_SETTINGS_OPTION_REGULAR = TYPE_READER_INDENT_OPTION_REGULAR;
export const TYPE_READER_SETTINGS_OPTION_SELECTED = TYPE_READER_INDENT_OPTION_SELECTED;
export const TYPE_READER_SNIPPET_INLINE_REGULAR = new ReaderInlineTextStyle(undefined, 400);
export const TYPE_READER_SNIPPET_INLINE_MATCH = new ReaderInlineTextStyle(undefined, 700);
export const TYPE_READER_SNIPPET_NOTO_REGULAR = new ReaderInlineTextStyle(READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400);
export const TYPE_READER_SNIPPET_NOTO_MATCH = new ReaderInlineTextStyle(READER_FONT_NOTO_SANS_SC_UI_BOLD, 700);

// Failure text keeps the native AUTO line box.
export const TYPE_READER_READING_FAILURE_TITLE = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, 500, 20, undefined, undefined, 'system', 'appBaseline');
export const TYPE_READER_READING_FAILURE_DETAIL = new ReaderInheritedTextStyle(
  READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400, 16, undefined, undefined, 'system', 'appBaseline');

export const TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_PLACEHOLDER = TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT;

/** Formats a typography role's lineHeight in fp so ArkUI scales it alongside fontSizeFp. */
export function readerLineHeightFp(lineHeightFp: number | undefined, fallbackFontSizeFp: number = 14): string {
  const value = lineHeightFp !== undefined && Number.isFinite(lineHeightFp) && lineHeightFp > 0
    ? lineHeightFp : Math.round(fallbackFontSizeFp * 1.5);
  return `${value}fp`;
}
