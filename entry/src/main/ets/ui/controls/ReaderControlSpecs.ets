import { TOK_SPACE_XS, TOK_BORDER_W, TOK_SPACE_MD, TOK_SPACE_CARD_PADDING, TOK_SPACE_SM, TOK_SPACE_LG, TOK_SPACE_CONTROL_INLINE } from '../foundation/ReaderTokens';
import type { ReaderAppColorRole } from '../foundation/ReaderAppColors';
import { readerIslandControlPaint } from '../foundation/ReaderIslandControlPaint';
import { SEARCH_CONTROL_MIN_TARGET, SEARCH_HISTORY_HORIZONTAL_PADDING, SEARCH_HISTORY_VISUAL_HEIGHT } from '../foundation/ReaderSearchControlGeometry';
import { MESSAGE_ACTION } from '../foundation/ReaderMessageStyle';
import { SOURCE_FOOTER_ACTION_HEIGHT } from '../foundation/ReaderLayoutTokens';
import {
  TYPE_APP_FILTER_OPTION, TYPE_SEARCH_FIELD_ACTION_WIDE, TYPE_SEARCH_HISTORY_KEYWORD, TYPE_SEARCH_PROGRESS_META, TYPE_SEARCH_RETRY_ACTION, TYPE_SEARCH_SCOPE_LABEL, TYPE_SEARCH_SCOPE_SELECTED, TYPE_DISCOVER_CATEGORY, TYPE_SYNC_BACKUP_ACTION,
  ReaderTextStyle, ReaderInheritedTextStyle, TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT, TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_PLACEHOLDER, TYPE_FORM_HINT, TYPE_SOURCE_TOOLS_ACTION,
  TYPE_SOURCE_TOOLS_COMPACT_ACTION,
  TYPE_RULES_MANAGEMENT_ACTION, TYPE_RULES_COMPACT_ACTION,
  TYPE_APP_COMPACT_PRIMARY_ACTION,
  TYPE_FORM_BODY_INPUT, TYPE_FORM_LABEL_ACTION, TYPE_FORM_COMPACT_ACTION, TYPE_FORM_URL_INPUT,
  TYPE_APP_PRIMARY_ACTION, TYPE_APP_SECONDARY_ACTION, TYPE_APP_SMALL_LABEL, TYPE_RSS_STATE_ACTION, TYPE_RSS_LINK_ACTION,
  TYPE_SHELF_MANAGEMENT_BUTTON, TYPE_SHELF_MANAGEMENT_SMALL_ACTION, TYPE_SHELF_MANAGEMENT_ROW_ACTION, TYPE_RSS_BOTTOM_ACTION, TYPE_SOURCE_TOOLS_CODE_INPUT,
} from '../foundation/ReaderTypography';

export type ReaderIconButtonSpecId = 'toolbar-standard' | 'toolbar-wide' | 'navigation-back' | 'toolbar-compact' |
  'floating-more' | 'manga-reader-action' | 'manga-dock-step' | 'reader-chapter-step' | 'form-primary-icon' |
  'shelf-view-segment' | 'shelf-section' | 'shelf-list-more';
export interface ReaderIconButtonSpec {
  boxSize: number;
  paintSize?: number;
  iconSize: number;
  radius: number;
  pressedRadius: number;
  pressFeedback?: boolean;
  restingFill?: ReaderAppColorRole;
  restingBorder?: ReaderAppColorRole;
  activeFill?: ReaderAppColorRole;
  activeBorder?: ReaderAppColorRole;
}
// Preserve every current target; bookshelf Search and gated Discover Refresh
// share one actual specification rather than copying the same geometry.
const TOOLBAR_STANDARD_ICON: ReaderIconButtonSpec = { boxSize: 44, iconSize: 24, radius: 22, pressedRadius: 12 };
const TOOLBAR_WIDE_ICON: ReaderIconButtonSpec = { boxSize: 44, iconSize: 44, radius: 22, pressedRadius: 12, pressFeedback: false };
const NAVIGATION_BACK_ICON: ReaderIconButtonSpec = { boxSize: 32, iconSize: 20, radius: 16, pressedRadius: 12 };
const TOOLBAR_COMPACT_ICON: ReaderIconButtonSpec = { boxSize: 44, iconSize: 20, radius: 22, pressedRadius: 12 };
// Approved manga/floating toolbar geometry, with shared eligibility/feedback.
const FLOATING_MORE_ICON: ReaderIconButtonSpec = { boxSize: 44, iconSize: 24, radius: 0, pressedRadius: 12 };
const MANGA_READER_ACTION_ICON: ReaderIconButtonSpec = { boxSize: 44, iconSize: 22, radius: 22, pressedRadius: 12 };
const MANGA_DOCK_STEP_ICON: ReaderIconButtonSpec = { boxSize: 44, paintSize: 32,
  iconSize: 20, radius: 16, pressedRadius: 16 };
const READER_CHAPTER_STEP_ICON: ReaderIconButtonSpec = { boxSize: 34, iconSize: 20, radius: 999, pressedRadius: 999, pressFeedback: false };
const FORM_PRIMARY_ICON: ReaderIconButtonSpec = { boxSize: 40, iconSize: 18, radius: 12, pressedRadius: 12 };
export const READER_SHELF_SECTION_CONTROL_SIZE = 34;
export const READER_SHELF_SEGMENT_SELECTION_HEIGHT = 28;
const SHELF_VIEW_SEGMENT_ICON: ReaderIconButtonSpec = { boxSize: READER_SHELF_SECTION_CONTROL_SIZE,
  paintSize: READER_SHELF_SEGMENT_SELECTION_HEIGHT, iconSize: 15, radius: 14, pressedRadius: 14 };
const SHELF_SECTION_ICON: ReaderIconButtonSpec = { boxSize: READER_SHELF_SECTION_CONTROL_SIZE, iconSize: 15, radius: 17, pressedRadius: 17,
  restingFill: 'TOK_CARD_BG', restingBorder: 'TOK_LINE', activeFill: 'TOK_PRIMARY_SOFT', activeBorder: 'TOK_PRIMARY_BORDER' };
// Use the shelf title's 18vp nominal line box. ReaderIconButton still reserves a 44vp response region.
const SHELF_LIST_MORE_ICON: ReaderIconButtonSpec = { boxSize: 18, iconSize: 18, radius: 9, pressedRadius: 9 };
export function resolveReaderIconButtonSpec(id: ReaderIconButtonSpecId): ReaderIconButtonSpec {
  if (id === 'toolbar-standard') return TOOLBAR_STANDARD_ICON;
  if (id === 'toolbar-wide') return TOOLBAR_WIDE_ICON;
  if (id === 'navigation-back') return NAVIGATION_BACK_ICON;
  if (id === 'toolbar-compact') return TOOLBAR_COMPACT_ICON;
  if (id === 'floating-more') return FLOATING_MORE_ICON;
  if (id === 'manga-reader-action') return MANGA_READER_ACTION_ICON;
  if (id === 'manga-dock-step') return MANGA_DOCK_STEP_ICON;
  if (id === 'reader-chapter-step') return READER_CHAPTER_STEP_ICON;
  if (id === 'form-primary-icon') return FORM_PRIMARY_ICON;
  if (id === 'shelf-view-segment') return SHELF_VIEW_SEGMENT_ICON;
  if (id === 'shelf-section') return SHELF_SECTION_ICON;
  if (id === 'shelf-list-more') return SHELF_LIST_MORE_ICON;
  throw new Error('Unknown ReaderIconButton specification');
}

export type ReaderButtonSpecId = 'source-tools-action' | 'source-tools-compact' | 'source-action' | 'source-compact' | 'rules-action' | 'rules-compact' | 'sync-action' | 'form-action' | 'form-busy-action' | 'form-document-action' | 'search-primary' | 'search-secondary' | 'discover-page' | 'rss-mode-tab' | 'rss-state' | 'rss-source-link' | 'shelf-action' | 'shelf-small' | 'shelf-row-edit' | 'shelf-row-select' | 'rss-detail-bottom' | 'rss-filter' | 'sync-config-test' | 'sync-config-save' | 'source-management-retry' | 'source-management-category' | 'source-management-status-compact' | 'source-management-status-wide' | 'source-management-detect' | 'source-management-login' | 'source-management-manage' | 'search-field-wide' | 'search-history-keyword' | 'search-filter-option' | 'search-retry-progress' | 'search-error-retry' | 'search-error-source' | 'discover-category' | 'sync-empty-backup';
export type ReaderButtonLayout = 'intrinsic' | 'equal' | 'full';
export type ReaderButtonVariant = 'primary' | 'tonal' | 'reader-tonal' | 'subtle' | 'danger' |
  'reader-island' | 'reader-island-selected';
export type ReaderButtonSize = 'large' | 'medium' | 'small';

export interface ReaderButtonMatrixSize {
  height: number;
  horizontalPadding: number;
  fontSize: number;
  lineHeight: number;
}

export const READER_DIALOG_FORM_ACTION_SIZE: ReaderButtonMatrixSize = {
  height: 44, horizontalPadding: 16, fontSize: 13, lineHeight: 20,
};

const BUTTON_MATRIX_SIZES: Record<ReaderButtonSize, ReaderButtonMatrixSize> = {
  'large': { height: 44, horizontalPadding: 24, fontSize: 14, lineHeight: 20 },
  'medium': { height: 38, horizontalPadding: 16, fontSize: 13, lineHeight: 20 },
  'small': { height: 30, horizontalPadding: 12, fontSize: 12, lineHeight: 18 },
};

export interface ReaderButtonMatrixPaint {
  surface: ReaderAppColorRole;
  ink: ReaderAppColorRole;
  border?: ReaderAppColorRole;
}

const BUTTON_MATRIX_PAINT: Record<ReaderButtonVariant, ReaderButtonMatrixPaint> = {
  'primary': { surface: 'TOK_PRIMARY_DARK', ink: 'TOK_ON_PRIMARY' },
  'tonal': { surface: 'TOK_PRIMARY_SOFT', ink: 'TOK_PRIMARY_DARK' },
  'reader-tonal': { surface: 'TOK_READ_ACTIVE_SOFT', ink: 'TOK_READ_PRIMARY' },
  'subtle': { surface: 'TOK_SURFACE_FIELD', ink: 'TOK_INK' },
  'danger': { surface: 'app.action.destructiveSoft', ink: 'app.action.destructive' },
  'reader-island': readerIslandControlPaint(true),
  'reader-island-selected': readerIslandControlPaint(true, 'selected'),
};

const DISABLED_BUTTON_PAINT: ReaderButtonMatrixPaint = { surface: 'TOK_SURFACE_FIELD', ink: 'TOK_MUTED' };

export function resolveReaderButtonMatrixSize(size: ReaderButtonSize): ReaderButtonMatrixSize {
  return BUTTON_MATRIX_SIZES[size];
}

export function resolveReaderButtonMatrixPaint(variant: ReaderButtonVariant, enabled: boolean): ReaderButtonMatrixPaint {
  if (!enabled && (variant === 'reader-island' || variant === 'reader-island-selected')) {
    return readerIslandControlPaint(false);
  }
  return enabled ? BUTTON_MATRIX_PAINT[variant] : DISABLED_BUTTON_PAINT;
}

export interface ReaderButtonMargin { top?: number; right?: number; bottom?: number; left?: number; }
export interface ReaderButtonSpec {
  text: ReaderTextStyle | ReaderInheritedTextStyle;
  height: number | undefined;
  radius: number;
  horizontalPadding: number;
  stacked: boolean;
  primarySurface: ReaderAppColorRole;
  secondarySurface: ReaderAppColorRole;
  primaryBorder: ReaderAppColorRole;
  secondaryBorder: ReaderAppColorRole;
  disabledOpacity: number;
  primaryDisabledOpacity: number | undefined;
  hasBorder: boolean;
  primaryHasBorder: boolean;
  hasSurface: boolean;
  outerRadius: boolean;
  primaryText: ReaderAppColorRole;
  secondaryText: ReaderAppColorRole;
  verticalPadding: number;
  allPadding: number | undefined;
  maxLines: number;
  fixedWidth: number;
  scaleWidth?: boolean;
  minWidth?: number;
  minHeight?: number;
  responseOffset: number | undefined;
  busyOpacity: number;
  centerText: boolean;
  outerMargin: ReaderButtonMargin | undefined;
  selectedWeight: number | undefined;
  textEllipsis: boolean;
  verticalOnlyPadding: boolean;
  maxWidthKind: 'none' | 'history' | 'scope';
  responseHeight: number;
  leadingSlot: boolean;
  responsiveStatusWidth: boolean;
}
const SOURCE_ACTION: ReaderButtonSpec = {
  text: TYPE_SOURCE_TOOLS_ACTION, height: 44, minWidth: 44, radius: 8, horizontalPadding: 14, stacked: false,
  primarySurface: 'TOK_PRIMARY_DARK', secondarySurface: 'TOK_SURFACE_PANEL_SOFT',
  primaryBorder: 'TOK_PRIMARY_DARK', secondaryBorder: 'TOK_BORDER', disabledOpacity: 1, primaryDisabledOpacity: undefined, hasBorder: true, primaryHasBorder: true, hasSurface: true, outerRadius: true,
  primaryText: 'TOK_ON_PRIMARY', secondaryText: 'TOK_PRIMARY_TEXT', verticalPadding: 0, allPadding: undefined, maxLines: 0, fixedWidth: 0, responseOffset: undefined, busyOpacity: 1, centerText: true, outerMargin: undefined, selectedWeight: undefined, textEllipsis: false, verticalOnlyPadding: false, maxWidthKind: 'none', responseHeight: 44, leadingSlot: false, responsiveStatusWidth: false,
};
// Named variants retain current physical tuples; callers receive no style bag.
function copyReaderButtonSpec(): ReaderButtonSpec {
  // Named variants below declare their own finite target minima.
  return { scaleWidth: SOURCE_ACTION.scaleWidth, minWidth: undefined,
    text: SOURCE_ACTION.text, height: SOURCE_ACTION.height, radius: SOURCE_ACTION.radius,
    horizontalPadding: SOURCE_ACTION.horizontalPadding, stacked: SOURCE_ACTION.stacked,
    primarySurface: SOURCE_ACTION.primarySurface, secondarySurface: SOURCE_ACTION.secondarySurface,
    primaryBorder: SOURCE_ACTION.primaryBorder, secondaryBorder: SOURCE_ACTION.secondaryBorder,
    disabledOpacity: SOURCE_ACTION.disabledOpacity, primaryDisabledOpacity: SOURCE_ACTION.primaryDisabledOpacity, hasBorder: SOURCE_ACTION.hasBorder, primaryHasBorder: SOURCE_ACTION.primaryHasBorder,
    hasSurface: SOURCE_ACTION.hasSurface, outerRadius: SOURCE_ACTION.outerRadius,
    primaryText: SOURCE_ACTION.primaryText, secondaryText: SOURCE_ACTION.secondaryText, verticalPadding: SOURCE_ACTION.verticalPadding, allPadding: SOURCE_ACTION.allPadding,
    maxLines: SOURCE_ACTION.maxLines, fixedWidth: SOURCE_ACTION.fixedWidth, responseOffset: SOURCE_ACTION.responseOffset, busyOpacity: SOURCE_ACTION.busyOpacity, centerText: SOURCE_ACTION.centerText, outerMargin: SOURCE_ACTION.outerMargin, selectedWeight: SOURCE_ACTION.selectedWeight, textEllipsis: SOURCE_ACTION.textEllipsis, verticalOnlyPadding: SOURCE_ACTION.verticalOnlyPadding, maxWidthKind: SOURCE_ACTION.maxWidthKind, responseHeight: SOURCE_ACTION.responseHeight, leadingSlot: SOURCE_ACTION.leadingSlot, responsiveStatusWidth: SOURCE_ACTION.responsiveStatusWidth };
}
const SOURCE_COMPACT: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_COMPACT.text = TYPE_SOURCE_TOOLS_COMPACT_ACTION;
SOURCE_COMPACT.height = 30; SOURCE_COMPACT.radius = 7; SOURCE_COMPACT.horizontalPadding = 10;
SOURCE_COMPACT.minWidth = 44; SOURCE_COMPACT.responseOffset = -7; SOURCE_COMPACT.responseHeight = 44;
// Tools actions pay their own target width without changing retained source variants.
const SOURCE_TOOLS_ACTION: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_TOOLS_ACTION.height = undefined;
SOURCE_TOOLS_ACTION.minHeight = 44;
SOURCE_TOOLS_ACTION.verticalPadding = 12;
SOURCE_TOOLS_ACTION.horizontalPadding = 10;
SOURCE_TOOLS_ACTION.minWidth = 44;
const SOURCE_TOOLS_COMPACT: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_TOOLS_COMPACT.text = TYPE_SOURCE_TOOLS_COMPACT_ACTION;
SOURCE_TOOLS_COMPACT.height = 44;
SOURCE_TOOLS_COMPACT.fixedWidth = 44;
SOURCE_TOOLS_COMPACT.horizontalPadding = 0;
SOURCE_TOOLS_COMPACT.minWidth = 44;
SOURCE_TOOLS_COMPACT.scaleWidth = true;

const RULES_ACTION: ReaderButtonSpec = copyReaderButtonSpec();
RULES_ACTION.text = TYPE_RULES_MANAGEMENT_ACTION; RULES_ACTION.height = undefined;
RULES_ACTION.minHeight = 44; RULES_ACTION.minWidth = 44;
RULES_ACTION.verticalPadding = 12; RULES_ACTION.horizontalPadding = 10;
const RULES_COMPACT: ReaderButtonSpec = copyReaderButtonSpec();
RULES_COMPACT.text = TYPE_RULES_COMPACT_ACTION;
RULES_COMPACT.height = undefined; RULES_COMPACT.minHeight = 44; RULES_COMPACT.minWidth = 44;
RULES_COMPACT.verticalPadding = 10; RULES_COMPACT.radius = 7; RULES_COMPACT.horizontalPadding = 12;
const SYNC_ACTION: ReaderButtonSpec = copyReaderButtonSpec();
SYNC_ACTION.text = TYPE_APP_COMPACT_PRIMARY_ACTION;
SYNC_ACTION.height = undefined; SYNC_ACTION.minHeight = 44; SYNC_ACTION.minWidth = 44; SYNC_ACTION.verticalPadding = 12; SYNC_ACTION.radius = 10; SYNC_ACTION.stacked = true;
SYNC_ACTION.primarySurface = 'app.sync.actionSurface'; SYNC_ACTION.secondarySurface = 'app.sync.ghostSurface';
SYNC_ACTION.primaryBorder = 'app.sync.actionSurface'; SYNC_ACTION.secondaryBorder = 'app.sync.ghostBorder';
SYNC_ACTION.disabledOpacity = 1; SYNC_ACTION.centerText = false;
const FORM_ACTION: ReaderButtonSpec = copyReaderButtonSpec();
FORM_ACTION.text = TYPE_FORM_LABEL_ACTION; FORM_ACTION.height = 44;
FORM_ACTION.hasBorder = false; FORM_ACTION.disabledOpacity = 1;
const FORM_BUSY_ACTION: ReaderButtonSpec = copyReaderButtonSpec();
FORM_BUSY_ACTION.text = TYPE_FORM_LABEL_ACTION; FORM_BUSY_ACTION.height = 44; FORM_BUSY_ACTION.hasBorder = false;
FORM_BUSY_ACTION.busyOpacity = 0.62;
const FORM_DOCUMENT_ACTION: ReaderButtonSpec = copyReaderButtonSpec();
FORM_DOCUMENT_ACTION.text = TYPE_FORM_COMPACT_ACTION; FORM_DOCUMENT_ACTION.height = undefined; FORM_DOCUMENT_ACTION.minHeight = 44; FORM_DOCUMENT_ACTION.minWidth = 44; FORM_DOCUMENT_ACTION.verticalPadding = 12;
FORM_DOCUMENT_ACTION.hasBorder = false; FORM_DOCUMENT_ACTION.disabledOpacity = 1;
FORM_DOCUMENT_ACTION.secondarySurface = 'TOK_PRIMARY_SOFT';
const SEARCH_PRIMARY: ReaderButtonSpec = copyReaderButtonSpec();
SEARCH_PRIMARY.centerText = false; SEARCH_PRIMARY.text = TYPE_APP_PRIMARY_ACTION; SEARCH_PRIMARY.height = undefined;
SEARCH_PRIMARY.radius = 999; SEARCH_PRIMARY.horizontalPadding = 18; SEARCH_PRIMARY.verticalPadding = 11.5;
SEARCH_PRIMARY.hasBorder = false; SEARCH_PRIMARY.disabledOpacity = 1; SEARCH_PRIMARY.responseOffset = -4;
SEARCH_PRIMARY.minWidth = 44; SEARCH_PRIMARY.minHeight = 44;
SEARCH_PRIMARY.primarySurface = 'app.action.fill';
const SEARCH_SECONDARY: ReaderButtonSpec = copyReaderButtonSpec();
SEARCH_SECONDARY.centerText = false; SEARCH_SECONDARY.text = TYPE_APP_SECONDARY_ACTION; SEARCH_SECONDARY.height = undefined;
SEARCH_SECONDARY.radius = 999; SEARCH_SECONDARY.horizontalPadding = 18.5; SEARCH_SECONDARY.verticalPadding = 11.5;
SEARCH_SECONDARY.disabledOpacity = 1; SEARCH_SECONDARY.responseOffset = -4;
SEARCH_SECONDARY.minHeight = 44; SEARCH_SECONDARY.minWidth = 44;
SEARCH_SECONDARY.secondarySurface = 'TOK_CARD_BG'; SEARCH_SECONDARY.secondaryText = 'TOK_MUTED';
const DISCOVER_PAGE: ReaderButtonSpec = copyReaderButtonSpec();
DISCOVER_PAGE.centerText = false; DISCOVER_PAGE.text = TYPE_APP_SMALL_LABEL; DISCOVER_PAGE.height = undefined;
DISCOVER_PAGE.minHeight = 44; DISCOVER_PAGE.minWidth = 44;
DISCOVER_PAGE.radius = 999; DISCOVER_PAGE.horizontalPadding = 12; DISCOVER_PAGE.verticalPadding = 8;
DISCOVER_PAGE.hasBorder = false; DISCOVER_PAGE.disabledOpacity = 1; DISCOVER_PAGE.busyOpacity = 0.6;
DISCOVER_PAGE.primarySurface = 'app.action.fill'; DISCOVER_PAGE.secondarySurface = 'app.discover.categorySurface';
DISCOVER_PAGE.secondaryText = 'TOK_MUTED';
const RSS_MODE: ReaderButtonSpec = copyReaderButtonSpec();
RSS_MODE.text = TYPE_APP_COMPACT_PRIMARY_ACTION; RSS_MODE.height = undefined; RSS_MODE.minHeight = 44; RSS_MODE.verticalPadding = 8; RSS_MODE.radius = 999;
RSS_MODE.horizontalPadding = 10; RSS_MODE.stacked = true; RSS_MODE.maxLines = 0;
RSS_MODE.hasBorder = false; RSS_MODE.disabledOpacity = 1; RSS_MODE.responseOffset = undefined;
RSS_MODE.primarySurface = 'app.action.fill'; RSS_MODE.secondarySurface = 'app.feed.actionSoft';
RSS_MODE.secondaryText = 'app.text.feedTab';
const RSS_STATE: ReaderButtonSpec = copyReaderButtonSpec();
RSS_STATE.centerText = false; RSS_STATE.text = TYPE_RSS_STATE_ACTION; RSS_STATE.height = undefined; RSS_STATE.minHeight = 44; RSS_STATE.verticalPadding = 8; RSS_STATE.radius = 999;
RSS_STATE.stacked = true; RSS_STATE.maxLines = 0; RSS_STATE.fixedWidth = 0; RSS_STATE.horizontalPadding = 12;
RSS_STATE.hasBorder = false; RSS_STATE.disabledOpacity = 1; RSS_STATE.responseOffset = undefined;
RSS_STATE.primarySurface = 'app.action.fill'; RSS_STATE.secondarySurface = 'TOK_PRIMARY_SOFT';
const RSS_SOURCE_LINK: ReaderButtonSpec = copyReaderButtonSpec();
RSS_SOURCE_LINK.text = TYPE_RSS_LINK_ACTION; RSS_SOURCE_LINK.height = undefined; RSS_SOURCE_LINK.minHeight = 44; RSS_SOURCE_LINK.verticalPadding = 8; RSS_SOURCE_LINK.radius = 999;
RSS_SOURCE_LINK.horizontalPadding = 9; RSS_SOURCE_LINK.hasBorder = false; RSS_SOURCE_LINK.disabledOpacity = 1;
RSS_SOURCE_LINK.secondarySurface = 'TOK_PRIMARY_SOFT'; RSS_SOURCE_LINK.responseOffset = undefined;

const SHELF_ACTION: ReaderButtonSpec = copyReaderButtonSpec();
SHELF_ACTION.text = TYPE_SHELF_MANAGEMENT_BUTTON; SHELF_ACTION.height = undefined; SHELF_ACTION.minHeight = 44; SHELF_ACTION.minWidth = 44; SHELF_ACTION.verticalPadding = 12; SHELF_ACTION.hasBorder = false;
const SHELF_SMALL: ReaderButtonSpec = copyReaderButtonSpec();
SHELF_SMALL.text = TYPE_SHELF_MANAGEMENT_SMALL_ACTION; SHELF_SMALL.height = undefined; SHELF_SMALL.minWidth = 44; SHELF_SMALL.minHeight = 44;
SHELF_SMALL.centerText = false; SHELF_SMALL.horizontalPadding = 9; SHELF_SMALL.verticalPadding = 7;
SHELF_SMALL.disabledOpacity = 1; SHELF_SMALL.secondarySurface = 'TOK_SURFACE_SOLID';
const SHELF_ROW_EDIT: ReaderButtonSpec = copyReaderButtonSpec();
SHELF_ROW_EDIT.text = TYPE_SHELF_MANAGEMENT_ROW_ACTION; SHELF_ROW_EDIT.height = undefined; SHELF_ROW_EDIT.minWidth = 44; SHELF_ROW_EDIT.minHeight = 44;
SHELF_ROW_EDIT.centerText = false; SHELF_ROW_EDIT.allPadding = 8;
SHELF_ROW_EDIT.hasBorder = false; SHELF_ROW_EDIT.disabledOpacity = 1; SHELF_ROW_EDIT.hasSurface = false; SHELF_ROW_EDIT.outerRadius = false;
const SHELF_ROW_SELECT: ReaderButtonSpec = copyReaderButtonSpec();
SHELF_ROW_SELECT.text = TYPE_SHELF_MANAGEMENT_ROW_ACTION; SHELF_ROW_SELECT.height = undefined; SHELF_ROW_SELECT.minWidth = 44; SHELF_ROW_SELECT.minHeight = 44;
SHELF_ROW_SELECT.centerText = false; SHELF_ROW_SELECT.allPadding = 8;
SHELF_ROW_SELECT.hasBorder = false; SHELF_ROW_SELECT.disabledOpacity = 1;
const RSS_DETAIL_BOTTOM: ReaderButtonSpec = copyReaderButtonSpec();
RSS_DETAIL_BOTTOM.text = TYPE_RSS_BOTTOM_ACTION; RSS_DETAIL_BOTTOM.height = undefined; RSS_DETAIL_BOTTOM.minHeight = 44; RSS_DETAIL_BOTTOM.minWidth = 44; RSS_DETAIL_BOTTOM.verticalPadding = 12; RSS_DETAIL_BOTTOM.radius = 999;
RSS_DETAIL_BOTTOM.disabledOpacity = 0.38; RSS_DETAIL_BOTTOM.primaryDisabledOpacity = 1; RSS_DETAIL_BOTTOM.primaryHasBorder = false;
RSS_DETAIL_BOTTOM.secondarySurface = 'TOK_CARD_BG_HI'; RSS_DETAIL_BOTTOM.secondaryBorder = 'app.border.contentCard';
const RSS_FILTER: ReaderButtonSpec = copyReaderButtonSpec();
RSS_FILTER.text = TYPE_APP_COMPACT_PRIMARY_ACTION; RSS_FILTER.height = undefined; RSS_FILTER.minHeight = 44; RSS_FILTER.verticalPadding = 8; RSS_FILTER.radius = 999;
RSS_FILTER.horizontalPadding = 10; RSS_FILTER.stacked = true; RSS_FILTER.maxLines = 0;
RSS_FILTER.hasBorder = false; RSS_FILTER.disabledOpacity = 1;
RSS_FILTER.primarySurface = 'app.action.fill'; RSS_FILTER.secondarySurface = 'app.feed.actionSoft';
RSS_FILTER.secondaryText = 'app.text.feedTab'; RSS_FILTER.outerMargin = { right: 6, bottom: 6 };
const SYNC_CONFIG_TEST: ReaderButtonSpec = copyReaderButtonSpec();
SYNC_CONFIG_TEST.text = TYPE_APP_COMPACT_PRIMARY_ACTION; SYNC_CONFIG_TEST.height = undefined; SYNC_CONFIG_TEST.minHeight = 44; SYNC_CONFIG_TEST.minWidth = 44; SYNC_CONFIG_TEST.verticalPadding = 12; SYNC_CONFIG_TEST.stacked = true;
SYNC_CONFIG_TEST.radius = 8; SYNC_CONFIG_TEST.disabledOpacity = 1; SYNC_CONFIG_TEST.centerText = false;
SYNC_CONFIG_TEST.secondarySurface = 'app.sync.ghostSurface'; SYNC_CONFIG_TEST.secondaryBorder = 'app.sync.ghostBorder';
const SYNC_CONFIG_SAVE: ReaderButtonSpec = copyReaderButtonSpec();
SYNC_CONFIG_SAVE.text = TYPE_APP_COMPACT_PRIMARY_ACTION; SYNC_CONFIG_SAVE.height = undefined; SYNC_CONFIG_SAVE.minHeight = 44; SYNC_CONFIG_SAVE.minWidth = 44; SYNC_CONFIG_SAVE.verticalPadding = 12; SYNC_CONFIG_SAVE.stacked = true;
SYNC_CONFIG_SAVE.radius = 12; SYNC_CONFIG_SAVE.disabledOpacity = 1; SYNC_CONFIG_SAVE.centerText = false;
SYNC_CONFIG_SAVE.primarySurface = 'app.sync.actionSurface'; SYNC_CONFIG_SAVE.primaryBorder = 'app.sync.actionSurface';


const SOURCE_MANAGEMENT_RETRY: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_MANAGEMENT_RETRY.text = TYPE_FORM_COMPACT_ACTION; SOURCE_MANAGEMENT_RETRY.height = undefined;
SOURCE_MANAGEMENT_RETRY.hasSurface = false; SOURCE_MANAGEMENT_RETRY.hasBorder = false;
SOURCE_MANAGEMENT_RETRY.outerRadius = false; SOURCE_MANAGEMENT_RETRY.centerText = false;
SOURCE_MANAGEMENT_RETRY.disabledOpacity = 1;
const SOURCE_MANAGEMENT_CATEGORY: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_MANAGEMENT_CATEGORY.text = TYPE_FORM_HINT; SOURCE_MANAGEMENT_CATEGORY.height = 32;
SOURCE_MANAGEMENT_CATEGORY.minWidth = 44;
SOURCE_MANAGEMENT_CATEGORY.radius = 16; SOURCE_MANAGEMENT_CATEGORY.horizontalPadding = 12;
SOURCE_MANAGEMENT_CATEGORY.centerText = true; SOURCE_MANAGEMENT_CATEGORY.hasBorder = false;
SOURCE_MANAGEMENT_CATEGORY.disabledOpacity = 1; SOURCE_MANAGEMENT_CATEGORY.secondarySurface = 'TOK_CARD_BG';
SOURCE_MANAGEMENT_CATEGORY.secondaryText = 'TOK_INK';
const SOURCE_MANAGEMENT_STATUS: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_MANAGEMENT_STATUS.text = TYPE_FORM_COMPACT_ACTION; SOURCE_MANAGEMENT_STATUS.height = 44;
SOURCE_MANAGEMENT_STATUS.radius = 16; SOURCE_MANAGEMENT_STATUS.maxLines = 1;
SOURCE_MANAGEMENT_STATUS.disabledOpacity = 0.45; SOURCE_MANAGEMENT_STATUS.secondarySurface = 'TOK_CARD_BG';
SOURCE_MANAGEMENT_STATUS.fixedWidth = 54; SOURCE_MANAGEMENT_STATUS.scaleWidth = true; SOURCE_MANAGEMENT_STATUS.horizontalPadding = 0;
SOURCE_MANAGEMENT_STATUS.secondaryBorder = 'app.border.sourceGroup'; SOURCE_MANAGEMENT_STATUS.secondaryText = 'TOK_INK';
const SOURCE_MANAGEMENT_STATUS_WIDE: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_MANAGEMENT_STATUS_WIDE.text = SOURCE_MANAGEMENT_STATUS.text; SOURCE_MANAGEMENT_STATUS_WIDE.height = SOURCE_MANAGEMENT_STATUS.height;
SOURCE_MANAGEMENT_STATUS_WIDE.radius = SOURCE_MANAGEMENT_STATUS.radius; SOURCE_MANAGEMENT_STATUS_WIDE.maxLines = SOURCE_MANAGEMENT_STATUS.maxLines;
SOURCE_MANAGEMENT_STATUS_WIDE.disabledOpacity = SOURCE_MANAGEMENT_STATUS.disabledOpacity; SOURCE_MANAGEMENT_STATUS_WIDE.secondarySurface = SOURCE_MANAGEMENT_STATUS.secondarySurface;
SOURCE_MANAGEMENT_STATUS_WIDE.secondaryBorder = SOURCE_MANAGEMENT_STATUS.secondaryBorder; SOURCE_MANAGEMENT_STATUS_WIDE.secondaryText = SOURCE_MANAGEMENT_STATUS.secondaryText;
SOURCE_MANAGEMENT_STATUS_WIDE.fixedWidth = 66; SOURCE_MANAGEMENT_STATUS_WIDE.scaleWidth = true; SOURCE_MANAGEMENT_STATUS_WIDE.horizontalPadding = 0;
const SOURCE_MANAGEMENT_DETECT: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_MANAGEMENT_DETECT.text = TYPE_FORM_COMPACT_ACTION; SOURCE_MANAGEMENT_DETECT.height = 44;
SOURCE_MANAGEMENT_DETECT.scaleWidth = true;
SOURCE_MANAGEMENT_DETECT.radius = 7; SOURCE_MANAGEMENT_DETECT.fixedWidth = 62; SOURCE_MANAGEMENT_DETECT.stacked = true;
SOURCE_MANAGEMENT_DETECT.centerText = true; SOURCE_MANAGEMENT_DETECT.maxLines = 1;
SOURCE_MANAGEMENT_DETECT.disabledOpacity = 1; SOURCE_MANAGEMENT_DETECT.busyOpacity = 0.62;
SOURCE_MANAGEMENT_DETECT.hasSurface = false; SOURCE_MANAGEMENT_DETECT.hasBorder = false;
SOURCE_MANAGEMENT_DETECT.horizontalPadding = 0; SOURCE_MANAGEMENT_DETECT.leadingSlot = true;
SOURCE_MANAGEMENT_DETECT.secondaryText = 'TOK_PRIMARY_TEXT';
const SOURCE_MANAGEMENT_LOGIN: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_MANAGEMENT_LOGIN.text = TYPE_FORM_COMPACT_ACTION; SOURCE_MANAGEMENT_LOGIN.height = 28;
SOURCE_MANAGEMENT_LOGIN.scaleWidth = true;
SOURCE_MANAGEMENT_LOGIN.radius = 7; SOURCE_MANAGEMENT_LOGIN.fixedWidth = 44; SOURCE_MANAGEMENT_LOGIN.horizontalPadding = 0; SOURCE_MANAGEMENT_LOGIN.stacked = true;
SOURCE_MANAGEMENT_LOGIN.centerText = true; SOURCE_MANAGEMENT_LOGIN.maxLines = 1; SOURCE_MANAGEMENT_LOGIN.disabledOpacity = 1;
SOURCE_MANAGEMENT_LOGIN.secondarySurface = 'TOK_CARD_BG'; SOURCE_MANAGEMENT_LOGIN.secondaryBorder = 'app.border.sourceGroup';
const SOURCE_MANAGEMENT_MANAGE: ReaderButtonSpec = copyReaderButtonSpec();
SOURCE_MANAGEMENT_MANAGE.text = TYPE_FORM_LABEL_ACTION; SOURCE_MANAGEMENT_MANAGE.height = SOURCE_FOOTER_ACTION_HEIGHT;
SOURCE_MANAGEMENT_MANAGE.radius = 999; SOURCE_MANAGEMENT_MANAGE.horizontalPadding = 0; SOURCE_MANAGEMENT_MANAGE.stacked = false; SOURCE_MANAGEMENT_MANAGE.centerText = true;
SOURCE_MANAGEMENT_MANAGE.maxLines = 1; SOURCE_MANAGEMENT_MANAGE.disabledOpacity = 0.45;
SOURCE_MANAGEMENT_MANAGE.secondarySurface = 'TOK_CARD_BG'; SOURCE_MANAGEMENT_MANAGE.secondaryBorder = 'TOK_LINE';
SOURCE_MANAGEMENT_MANAGE.secondaryText = 'TOK_INK';

// Remaining actual Search/Discover/Sync actions retain their authored tuples.
function bareReaderButton(text: ReaderTextStyle | ReaderInheritedTextStyle): ReaderButtonSpec {
  const spec = copyReaderButtonSpec(); spec.text = text; spec.height = undefined;
  spec.radius = 0; spec.horizontalPadding = 0; spec.hasBorder = false; spec.hasSurface = false;
  spec.outerRadius = false; spec.centerText = false; spec.disabledOpacity = 1; spec.secondaryText = 'TOK_MUTED'; return spec;
}
const SEARCH_FIELD_WIDE: ReaderButtonSpec = bareReaderButton(TYPE_SEARCH_FIELD_ACTION_WIDE);
SEARCH_FIELD_WIDE.stacked = true; SEARCH_FIELD_WIDE.height = 44; SEARCH_FIELD_WIDE.radius = 18;
SEARCH_FIELD_WIDE.horizontalPadding = 0; SEARCH_FIELD_WIDE.secondarySurface = 'app.action.fill';
SEARCH_FIELD_WIDE.secondaryText = 'TOK_ON_PRIMARY'; SEARCH_FIELD_WIDE.disabledOpacity = 0.38;
SEARCH_FIELD_WIDE.hasSurface = true; SEARCH_FIELD_WIDE.hasBorder = false; SEARCH_FIELD_WIDE.leadingSlot = false;
const SEARCH_HISTORY_KEYWORD: ReaderButtonSpec = bareReaderButton(TYPE_SEARCH_HISTORY_KEYWORD);
SEARCH_HISTORY_KEYWORD.height = SEARCH_HISTORY_VISUAL_HEIGHT;
SEARCH_HISTORY_KEYWORD.minWidth = SEARCH_CONTROL_MIN_TARGET;
SEARCH_HISTORY_KEYWORD.radius = 999; SEARCH_HISTORY_KEYWORD.horizontalPadding = SEARCH_HISTORY_HORIZONTAL_PADDING;
SEARCH_HISTORY_KEYWORD.hasSurface = true; SEARCH_HISTORY_KEYWORD.hasBorder = false; SEARCH_HISTORY_KEYWORD.secondarySurface = 'TOK_SURFACE_FIELD';
SEARCH_HISTORY_KEYWORD.secondaryText = 'TOK_INK'; SEARCH_HISTORY_KEYWORD.maxLines = 1;
SEARCH_HISTORY_KEYWORD.textEllipsis = true; SEARCH_HISTORY_KEYWORD.centerText = true;
const SEARCH_SCOPE: ReaderButtonSpec = bareReaderButton(new ReaderTextStyle(
  TYPE_SEARCH_SCOPE_LABEL.fontFamily, TYPE_SEARCH_SCOPE_LABEL.fontWeight,
  TYPE_SEARCH_SCOPE_LABEL.fontSizeFp, 17, TYPE_SEARCH_SCOPE_LABEL.letterSpacingFp,
  TYPE_SEARCH_SCOPE_LABEL.scalePolicy, 'appBaseline'));
SEARCH_SCOPE.selectedWeight = TYPE_SEARCH_SCOPE_SELECTED.fontWeight; SEARCH_SCOPE.radius = 999;
SEARCH_SCOPE.horizontalPadding = 10; SEARCH_SCOPE.verticalPadding = 5; SEARCH_SCOPE.hasSurface = true; SEARCH_SCOPE.hasBorder = true;
SEARCH_SCOPE.primarySurface = 'app.action.fill'; SEARCH_SCOPE.secondarySurface = 'TOK_PAPER'; SEARCH_SCOPE.primaryBorder = 'TOK_GREEN';
SEARCH_SCOPE.secondaryBorder = 'TOK_BORDER'; SEARCH_SCOPE.secondaryText = 'TOK_INK'; SEARCH_SCOPE.maxLines = 1;
// Search filter choices match Paper & Pine 2.0 solid capsule tokens inside the bounded sheet.
const SEARCH_FILTER_OPTION: ReaderButtonSpec = bareReaderButton(SEARCH_SCOPE.text);
SEARCH_FILTER_OPTION.selectedWeight = SEARCH_SCOPE.selectedWeight; SEARCH_FILTER_OPTION.radius = 999;
SEARCH_FILTER_OPTION.horizontalPadding = 10; SEARCH_FILTER_OPTION.verticalPadding = 5;
SEARCH_FILTER_OPTION.hasSurface = true; SEARCH_FILTER_OPTION.hasBorder = true;
SEARCH_FILTER_OPTION.primarySurface = 'TOK_PRIMARY_DARK'; SEARCH_FILTER_OPTION.secondarySurface = 'TOK_PAPER';
SEARCH_FILTER_OPTION.primaryBorder = 'TOK_PRIMARY_DARK'; SEARCH_FILTER_OPTION.secondaryBorder = 'TOK_LINE';
SEARCH_FILTER_OPTION.primaryText = 'TOK_ON_PRIMARY'; SEARCH_FILTER_OPTION.secondaryText = 'TOK_INK'; SEARCH_FILTER_OPTION.maxLines = 1;
const SEARCH_RETRY_PROGRESS: ReaderButtonSpec = bareReaderButton(MESSAGE_ACTION);
SEARCH_RETRY_PROGRESS.minWidth = 44; SEARCH_RETRY_PROGRESS.minHeight = 44;
SEARCH_RETRY_PROGRESS.secondaryText = 'TOK_GREEN'; SEARCH_RETRY_PROGRESS.maxLines = 1;
SEARCH_RETRY_PROGRESS.disabledOpacity = 0.4;
const SEARCH_ERROR_RETRY: ReaderButtonSpec = bareReaderButton(TYPE_SEARCH_RETRY_ACTION);
SEARCH_ERROR_RETRY.stacked = true; SEARCH_ERROR_RETRY.height = 40; SEARCH_ERROR_RETRY.radius = 999; SEARCH_ERROR_RETRY.horizontalPadding = 28;
SEARCH_ERROR_RETRY.hasSurface = true; SEARCH_ERROR_RETRY.secondarySurface = 'app.action.fill'; SEARCH_ERROR_RETRY.secondaryText = 'TOK_ON_PRIMARY';
SEARCH_ERROR_RETRY.outerMargin = { top: TOK_SPACE_LG }; SEARCH_ERROR_RETRY.responseOffset = -4; SEARCH_ERROR_RETRY.responseHeight = 48;
const SEARCH_ERROR_SOURCE: ReaderButtonSpec = bareReaderButton(TYPE_APP_SECONDARY_ACTION);
SEARCH_ERROR_SOURCE.radius = 999; SEARCH_ERROR_SOURCE.horizontalPadding = 18.5; SEARCH_ERROR_SOURCE.verticalPadding = 11.5;
SEARCH_ERROR_SOURCE.hasSurface = true; SEARCH_ERROR_SOURCE.hasBorder = true; SEARCH_ERROR_SOURCE.secondarySurface = 'TOK_CARD_BG';
SEARCH_ERROR_SOURCE.secondaryBorder = 'TOK_BORDER'; SEARCH_ERROR_SOURCE.outerMargin = { top: TOK_SPACE_CONTROL_INLINE }; SEARCH_ERROR_SOURCE.responseOffset = -4;
const DISCOVER_CATEGORY: ReaderButtonSpec = bareReaderButton(TYPE_DISCOVER_CATEGORY);
DISCOVER_CATEGORY.stacked = true; DISCOVER_CATEGORY.height = undefined; DISCOVER_CATEGORY.minHeight = 44; DISCOVER_CATEGORY.verticalPadding = 8; DISCOVER_CATEGORY.radius = 999; DISCOVER_CATEGORY.horizontalPadding = TOK_SPACE_SM;
DISCOVER_CATEGORY.hasSurface = true; DISCOVER_CATEGORY.maxLines = 0; DISCOVER_CATEGORY.primarySurface = 'app.action.fill';
DISCOVER_CATEGORY.secondarySurface = 'app.discover.categorySurface'; DISCOVER_CATEGORY.secondaryText = 'app.text.filter';
const SYNC_EMPTY_BACKUP: ReaderButtonSpec = bareReaderButton(TYPE_SYNC_BACKUP_ACTION);
SYNC_EMPTY_BACKUP.minHeight = 44; SYNC_EMPTY_BACKUP.minWidth = 44;
SYNC_EMPTY_BACKUP.centerText = true; SYNC_EMPTY_BACKUP.radius = 999; SYNC_EMPTY_BACKUP.verticalPadding = 9; SYNC_EMPTY_BACKUP.verticalOnlyPadding = true;
SYNC_EMPTY_BACKUP.hasSurface = true; SYNC_EMPTY_BACKUP.secondarySurface = 'app.action.fill'; SYNC_EMPTY_BACKUP.secondaryText = 'TOK_ON_PRIMARY';
SYNC_EMPTY_BACKUP.outerMargin = { bottom: TOK_SPACE_MD, left: TOK_SPACE_MD, right: TOK_SPACE_MD };

const BUTTONS: Record<ReaderButtonSpecId, ReaderButtonSpec> = {
  'search-field-wide': SEARCH_FIELD_WIDE, 'search-history-keyword': SEARCH_HISTORY_KEYWORD, 'search-filter-option': SEARCH_FILTER_OPTION, 'search-retry-progress': SEARCH_RETRY_PROGRESS, 'search-error-retry': SEARCH_ERROR_RETRY, 'search-error-source': SEARCH_ERROR_SOURCE, 'discover-category': DISCOVER_CATEGORY, 'sync-empty-backup': SYNC_EMPTY_BACKUP,
  'source-tools-action': SOURCE_TOOLS_ACTION, 'source-tools-compact': SOURCE_TOOLS_COMPACT,
  'source-action': SOURCE_ACTION, 'source-compact': SOURCE_COMPACT,
  'rules-action': RULES_ACTION, 'rules-compact': RULES_COMPACT, 'sync-action': SYNC_ACTION,
  'form-action': FORM_ACTION, 'form-busy-action': FORM_BUSY_ACTION, 'form-document-action': FORM_DOCUMENT_ACTION,
  'search-primary': SEARCH_PRIMARY, 'search-secondary': SEARCH_SECONDARY, 'discover-page': DISCOVER_PAGE,
  'rss-mode-tab': RSS_MODE, 'rss-state': RSS_STATE, 'rss-source-link': RSS_SOURCE_LINK,
  'shelf-action': SHELF_ACTION, 'shelf-small': SHELF_SMALL, 'shelf-row-edit': SHELF_ROW_EDIT, 'shelf-row-select': SHELF_ROW_SELECT, 'rss-detail-bottom': RSS_DETAIL_BOTTOM,
  'rss-filter': RSS_FILTER, 'sync-config-test': SYNC_CONFIG_TEST, 'sync-config-save': SYNC_CONFIG_SAVE,
  'source-management-retry': SOURCE_MANAGEMENT_RETRY, 'source-management-category': SOURCE_MANAGEMENT_CATEGORY,
  'source-management-status-compact': SOURCE_MANAGEMENT_STATUS, 'source-management-status-wide': SOURCE_MANAGEMENT_STATUS_WIDE, 'source-management-detect': SOURCE_MANAGEMENT_DETECT,
  'source-management-login': SOURCE_MANAGEMENT_LOGIN, 'source-management-manage': SOURCE_MANAGEMENT_MANAGE,
};
export function resolveReaderButtonSpec(id: ReaderButtonSpecId): ReaderButtonSpec { return BUTTONS[id]; }

export type ReaderFormFieldSpecId = 'source-debug' | 'rules-input' | 'rules-number' | 'sync-credential' | 'form-body' | 'form-url' | 'shelf-native' | 'shelf-order' | 'source-code' | 'reader-replace-text' | 'reader-content-search' | 'directory-rule-pattern' | 'directory-rule-level' | 'tts-manager-name' | 'tts-manager-value';
export interface ReaderFormFieldInsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface ReaderFormFieldSpec {
  text: ReaderTextStyle | ReaderInheritedTextStyle | undefined;
  height: number;
  width: number | string | undefined;
  nativeLayoutWeight: number | undefined;
  nativeInsets: ReaderFormFieldInsets | undefined;
  transparentSurface: boolean;
  borderRole: ReaderAppColorRole;
  borderWidth: number;
  caretRole: ReaderAppColorRole | undefined;
  placeholderStyle: ReaderTextStyle | ReaderInheritedTextStyle | undefined;
  radius: number | undefined;
  horizontalPadding: number | undefined;
  allPadding: number | undefined;
  textRole: ReaderAppColorRole | undefined;
  surfaceRole: ReaderAppColorRole | undefined;
  placeholderRole: ReaderAppColorRole | undefined;
  hasBorder: boolean;
  multiline: boolean;
  numberInput: boolean;
}
const FIELDS: Record<ReaderFormFieldSpecId, ReaderFormFieldSpec> = {
  'reader-replace-text': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, allPadding: undefined, multiline: false, numberInput: false, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_READ_INK', surfaceRole: 'TOK_SURFACE_PANEL_SOFT', placeholderRole: 'TOK_READ_MUTED', hasBorder: true, borderRole: 'TOK_LINE', borderWidth: TOK_BORDER_W },
  'directory-rule-pattern': { width: undefined, nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, allPadding: undefined, multiline: false, numberInput: false, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_PAPER', placeholderRole: undefined, hasBorder: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W },
  'directory-rule-level': { width: 64, nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, allPadding: undefined, multiline: false, numberInput: false, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_PAPER', placeholderRole: undefined, hasBorder: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W },
  'tts-manager-name': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, allPadding: undefined, multiline: false, numberInput: false, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_READ_INK', surfaceRole: 'app.surface.readerInput',
    placeholderRole: 'app.reader.placeholder', hasBorder: true, borderRole: 'app.border.readerConfig', borderWidth: 0.5 },
  'tts-manager-value': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, allPadding: undefined, multiline: false, numberInput: false, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_READ_INK', surfaceRole: 'app.surface.readerInput',
    placeholderRole: 'app.reader.placeholder', hasBorder: true, borderRole: 'app.border.readerConfig', borderWidth: 0.5 },
  'reader-content-search': { width: undefined, nativeLayoutWeight: 1, nativeInsets: undefined, transparentSurface: true,
    text: TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT, placeholderStyle: TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_PLACEHOLDER,
    height: 14, radius: 0, horizontalPadding: undefined, allPadding: 0, textRole: 'TOK_READ_INK', surfaceRole: undefined,
    caretRole: 'TOK_READ_PRIMARY', placeholderRole: 'TOK_READ_MUTED', hasBorder: false, borderRole: 'TOK_LINE', borderWidth: TOK_BORDER_W, multiline: false, numberInput: false },
  'shelf-native': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_LINE_STRONG', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_SURFACE_FIELD', placeholderRole: 'TOK_MUTED', allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
  'shelf-order': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_LINE_STRONG', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_SURFACE_FIELD', placeholderRole: 'TOK_MUTED', allPadding: undefined, hasBorder: true, multiline: false, numberInput: true },
  'source-code': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_SOURCE_TOOLS_CODE_INPUT, height: 320, radius: 10, horizontalPadding: undefined,
    textRole: 'TOK_INK', surfaceRole: 'TOK_PAPER', placeholderRole: undefined, allPadding: 12, hasBorder: true, multiline: true, numberInput: false },
  'form-body': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_PAPER', placeholderRole: undefined, allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
  'form-url': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_URL_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_SURFACE_FIELD', placeholderRole: 'TOK_MUTED', allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
  'source-debug': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_PAPER', placeholderRole: undefined, allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
  'rules-input': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_PAPER', placeholderRole: 'TOK_MUTED', allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
  'rules-number': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_PAPER', placeholderRole: 'TOK_MUTED', allPadding: undefined, hasBorder: true, multiline: false, numberInput: true },
  'sync-credential': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_CONTROL_INK', surfaceRole: 'TOK_FIELD_SURFACE', placeholderRole: 'app.text.syncHint', allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
};
export function resolveReaderFormFieldSpec(id: ReaderFormFieldSpecId): ReaderFormFieldSpec { return FIELDS[id]; }
