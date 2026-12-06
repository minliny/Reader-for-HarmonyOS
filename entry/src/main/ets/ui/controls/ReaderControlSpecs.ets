import { TOK_SPACE_XS, TOK_BORDER_W, TOK_SPACE_SM } from '../foundation/ReaderTokens';
import type { ReaderAppColorRole } from '../foundation/ReaderAppColors';
import { readerIslandControlPaint } from '../foundation/ReaderIslandControlPaint';
import { SEARCH_CONTROL_MIN_TARGET, SEARCH_HISTORY_HORIZONTAL_PADDING, SEARCH_HISTORY_VISUAL_HEIGHT } from '../foundation/ReaderSearchControlGeometry';
import { MESSAGE_ACTION } from '../foundation/ReaderMessageStyle';
import {
  TYPE_SEARCH_HISTORY_KEYWORD, TYPE_DISCOVER_CATEGORY,
  ReaderTextStyle, ReaderInheritedTextStyle, TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT, TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_PLACEHOLDER,
  TYPE_SOURCE_TOOLS_ACTION,
  TYPE_RULES_COMPACT_ACTION, TYPE_APP_COMPACT_PRIMARY_ACTION,
  TYPE_FORM_BODY_INPUT, TYPE_FORM_LABEL_ACTION, TYPE_FORM_URL_INPUT,
  TYPE_APP_PRIMARY_ACTION, TYPE_APP_SECONDARY_ACTION, TYPE_APP_SMALL_LABEL,
  TYPE_SHELF_MANAGEMENT_BUTTON,
} from '../foundation/ReaderTypography';

export type ReaderIconButtonSpecId = 'toolbar-standard' | 'navigation-back' | 'reader-chapter-step' |
  'shelf-view-segment' | 'shelf-section';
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
const NAVIGATION_BACK_ICON: ReaderIconButtonSpec = { boxSize: 32, iconSize: 20, radius: 16, pressedRadius: 12 };
const READER_CHAPTER_STEP_ICON: ReaderIconButtonSpec = { boxSize: 34, iconSize: 20, radius: 999, pressedRadius: 999, pressFeedback: false };
const SHELF_VIEW_SEGMENT_ICON: ReaderIconButtonSpec = { boxSize: 30, paintSize: 28, iconSize: 15, radius: 14, pressedRadius: 14 };
const SHELF_SECTION_ICON: ReaderIconButtonSpec = { boxSize: 34, paintSize: 34, iconSize: 15, radius: 17, pressedRadius: 17,
  restingFill: 'TOK_CARD_BG', restingBorder: 'TOK_LINE', activeFill: 'TOK_PRIMARY_SOFT', activeBorder: 'TOK_PRIMARY_BORDER' };
export function resolveReaderIconButtonSpec(id: ReaderIconButtonSpecId): ReaderIconButtonSpec {
  if (id === 'toolbar-standard') return TOOLBAR_STANDARD_ICON;
  if (id === 'navigation-back') return NAVIGATION_BACK_ICON;
  if (id === 'reader-chapter-step') return READER_CHAPTER_STEP_ICON;
  if (id === 'shelf-view-segment') return SHELF_VIEW_SEGMENT_ICON;
  if (id === 'shelf-section') return SHELF_SECTION_ICON;
  throw new Error('Unknown ReaderIconButton specification');
}

export type ReaderButtonSpecId = 'source-action' | 'rules-compact' | 'form-action' | 'search-primary' | 'search-secondary' | 'discover-page' | 'shelf-action' | 'search-history-keyword' | 'search-retry-progress' | 'discover-category';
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
  text: TYPE_SOURCE_TOOLS_ACTION, height: 44, minWidth: 44, radius: 8, horizontalPadding: 0, stacked: false,
  primarySurface: 'TOK_PRIMARY_DARK', secondarySurface: 'TOK_SURFACE_PANEL_SOFT',
  primaryBorder: 'TOK_PRIMARY_DARK', secondaryBorder: 'TOK_BORDER', disabledOpacity: 0.62, primaryDisabledOpacity: undefined, hasBorder: true, primaryHasBorder: true, hasSurface: true, outerRadius: true,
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
const RULES_COMPACT: ReaderButtonSpec = copyReaderButtonSpec();
RULES_COMPACT.text = TYPE_RULES_COMPACT_ACTION;
RULES_COMPACT.height = undefined; RULES_COMPACT.minHeight = 44; RULES_COMPACT.minWidth = 44;
RULES_COMPACT.verticalPadding = 10; RULES_COMPACT.radius = 7; RULES_COMPACT.horizontalPadding = 12;
const FORM_ACTION: ReaderButtonSpec = copyReaderButtonSpec();
FORM_ACTION.text = TYPE_FORM_LABEL_ACTION; FORM_ACTION.height = 44;
FORM_ACTION.hasBorder = false; FORM_ACTION.disabledOpacity = 1;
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

const SHELF_ACTION: ReaderButtonSpec = copyReaderButtonSpec();
SHELF_ACTION.text = TYPE_SHELF_MANAGEMENT_BUTTON; SHELF_ACTION.height = undefined; SHELF_ACTION.minHeight = 44; SHELF_ACTION.minWidth = 44; SHELF_ACTION.horizontalPadding = 8; SHELF_ACTION.verticalPadding = 12; SHELF_ACTION.hasBorder = false;

// Remaining actual Search/Discover/Sync actions retain their authored tuples.
function bareReaderButton(text: ReaderTextStyle | ReaderInheritedTextStyle): ReaderButtonSpec {
  const spec = copyReaderButtonSpec(); spec.text = text; spec.height = undefined;
  spec.radius = 0; spec.horizontalPadding = 0; spec.hasBorder = false; spec.hasSurface = false;
  spec.outerRadius = false; spec.centerText = false; spec.disabledOpacity = 1; spec.secondaryText = 'TOK_MUTED'; return spec;
}
const SEARCH_HISTORY_KEYWORD: ReaderButtonSpec = bareReaderButton(TYPE_SEARCH_HISTORY_KEYWORD);
SEARCH_HISTORY_KEYWORD.height = SEARCH_HISTORY_VISUAL_HEIGHT;
SEARCH_HISTORY_KEYWORD.minWidth = SEARCH_CONTROL_MIN_TARGET;
SEARCH_HISTORY_KEYWORD.radius = 999; SEARCH_HISTORY_KEYWORD.horizontalPadding = SEARCH_HISTORY_HORIZONTAL_PADDING;
SEARCH_HISTORY_KEYWORD.hasSurface = true; SEARCH_HISTORY_KEYWORD.hasBorder = false; SEARCH_HISTORY_KEYWORD.secondarySurface = 'TOK_SURFACE_FIELD';
SEARCH_HISTORY_KEYWORD.secondaryText = 'TOK_INK'; SEARCH_HISTORY_KEYWORD.maxLines = 1;
SEARCH_HISTORY_KEYWORD.textEllipsis = true; SEARCH_HISTORY_KEYWORD.centerText = true;
const SEARCH_RETRY_PROGRESS: ReaderButtonSpec = bareReaderButton(MESSAGE_ACTION);
SEARCH_RETRY_PROGRESS.minWidth = 44; SEARCH_RETRY_PROGRESS.minHeight = 44;
SEARCH_RETRY_PROGRESS.secondaryText = 'TOK_GREEN'; SEARCH_RETRY_PROGRESS.maxLines = 1;
SEARCH_RETRY_PROGRESS.disabledOpacity = 0.4;
const DISCOVER_CATEGORY: ReaderButtonSpec = bareReaderButton(TYPE_DISCOVER_CATEGORY);
DISCOVER_CATEGORY.stacked = true; DISCOVER_CATEGORY.height = undefined; DISCOVER_CATEGORY.minHeight = 44; DISCOVER_CATEGORY.minWidth = 44; DISCOVER_CATEGORY.verticalPadding = 8; DISCOVER_CATEGORY.radius = 999; DISCOVER_CATEGORY.horizontalPadding = TOK_SPACE_SM;
DISCOVER_CATEGORY.hasSurface = true; DISCOVER_CATEGORY.maxLines = 0; DISCOVER_CATEGORY.primarySurface = 'app.action.fill';
DISCOVER_CATEGORY.secondarySurface = 'app.discover.categorySurface'; DISCOVER_CATEGORY.secondaryText = 'app.text.filter';

const BUTTONS: Record<ReaderButtonSpecId, ReaderButtonSpec> = {
  'search-history-keyword': SEARCH_HISTORY_KEYWORD, 'search-retry-progress': SEARCH_RETRY_PROGRESS, 'discover-category': DISCOVER_CATEGORY,
  'source-action': SOURCE_ACTION, 'rules-compact': RULES_COMPACT, 'form-action': FORM_ACTION,
  'search-primary': SEARCH_PRIMARY, 'search-secondary': SEARCH_SECONDARY, 'discover-page': DISCOVER_PAGE,
  'shelf-action': SHELF_ACTION,
};
export function resolveReaderButtonSpec(id: ReaderButtonSpecId): ReaderButtonSpec { return BUTTONS[id]; }

export type ReaderFormFieldSpecId = 'rules-input' | 'sync-credential' | 'form-url' | 'shelf-native' | 'shelf-order' | 'reader-replace-text' | 'reader-content-search' | 'directory-rule-pattern' | 'directory-rule-level';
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
  'reader-content-search': { width: undefined, nativeLayoutWeight: 1, nativeInsets: undefined, transparentSurface: true,
    text: TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT, placeholderStyle: TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_PLACEHOLDER,
    height: 14, radius: 0, horizontalPadding: undefined, allPadding: 0, textRole: 'TOK_READ_INK', surfaceRole: undefined,
    caretRole: 'TOK_READ_PRIMARY', placeholderRole: 'TOK_READ_MUTED', hasBorder: false, borderRole: 'TOK_LINE', borderWidth: TOK_BORDER_W, multiline: false, numberInput: false },
  'shelf-native': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_LINE_STRONG', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_SURFACE_FIELD', placeholderRole: 'TOK_MUTED', allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
  'shelf-order': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_LINE_STRONG', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_SURFACE_FIELD', placeholderRole: 'TOK_MUTED', allPadding: undefined, hasBorder: true, multiline: false, numberInput: true },
  'form-url': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_URL_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_SURFACE_FIELD', placeholderRole: 'TOK_MUTED', allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
  'rules-input': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_INK', surfaceRole: 'TOK_PAPER', placeholderRole: 'TOK_MUTED', allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
  'sync-credential': { width: '100%', nativeLayoutWeight: undefined, nativeInsets: undefined, transparentSurface: false, borderRole: 'TOK_BORDER', borderWidth: TOK_BORDER_W, caretRole: undefined, placeholderStyle: TYPE_FORM_BODY_INPUT, text: TYPE_FORM_BODY_INPUT, height: 44, radius: 10, horizontalPadding: 12,
    textRole: 'TOK_CONTROL_INK', surfaceRole: 'TOK_FIELD_SURFACE', placeholderRole: 'app.text.syncHint', allPadding: undefined, hasBorder: true, multiline: false, numberInput: false },
};
export function resolveReaderFormFieldSpec(id: ReaderFormFieldSpecId): ReaderFormFieldSpec { return FIELDS[id]; }
