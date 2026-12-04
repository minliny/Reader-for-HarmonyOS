import { TOK_SPACE_CONTROL_INLINE, TOK_SPACE_ROW_BLOCK } from '../foundation/ReaderTokens';
import { SOURCE_FOOTER_ACTION_HEIGHT } from '../foundation/ReaderLayoutTokens';
import type { ReaderAppColorRole } from '../foundation/ReaderAppColors';
import { ReaderTextStyle, ReaderInheritedTextStyle, TYPE_FORM_LABEL_ACTION,
  TYPE_DISCOVER_FILTER_LABEL, TYPE_APP_COMPACT_PRIMARY_ACTION } from '../foundation/ReaderTypography';

export type ReaderLabeledIconActionSpecId = 'source-management-add' | 'discover-apply' | 'detail-directory';
export interface ReaderLabeledIconActionSpec {
  text: ReaderTextStyle | ReaderInheritedTextStyle;
  textRole: ReaderAppColorRole;
  labelMarginLeft: number | undefined;
  leftPaddingOnly: boolean;
  gradientStart: ReaderAppColorRole | undefined;
  gradientEnd: ReaderAppColorRole | undefined;
  dangerRole: ReaderAppColorRole | undefined;
  surfaceRole: ReaderAppColorRole | undefined;
  borderRole: ReaderAppColorRole | undefined;
  divided: boolean;
  iconSize: number;
  rowHeight: number | undefined;
  gap: number;
  surfaceOnHit: boolean;
  rowWidth: number | string | undefined;
  horizontalPadding: number | undefined;
  radius: number | undefined;
  centerRow: boolean;
  outerHit: boolean;
  equalLayout: boolean;
  responseOffset: number | undefined;
  pressFeedback?: boolean;
  disabledIconOpacity?: number;
  naturalHeight?: boolean;
}
const SOURCE_ADD: ReaderLabeledIconActionSpec = {
  labelMarginLeft: undefined, leftPaddingOnly: false, gradientStart: undefined, gradientEnd: undefined, text: TYPE_FORM_LABEL_ACTION, textRole: 'TOK_ON_PRIMARY',
  dangerRole: undefined, surfaceRole: 'TOK_PRIMARY_DARK', borderRole: undefined,
  divided: false, iconSize: 16, rowHeight: SOURCE_FOOTER_ACTION_HEIGHT, gap: 8, surfaceOnHit: true, rowWidth: undefined, horizontalPadding: undefined,
  radius: 999, centerRow: false, outerHit: true, equalLayout: true, responseOffset: undefined,
};
function copyReaderLabeledIconActionSpec(): ReaderLabeledIconActionSpec {
  return { labelMarginLeft: SOURCE_ADD.labelMarginLeft, leftPaddingOnly: SOURCE_ADD.leftPaddingOnly, gradientStart: SOURCE_ADD.gradientStart, gradientEnd: SOURCE_ADD.gradientEnd, text: SOURCE_ADD.text, textRole: SOURCE_ADD.textRole, dangerRole: SOURCE_ADD.dangerRole,
    surfaceRole: SOURCE_ADD.surfaceRole, borderRole: SOURCE_ADD.borderRole, divided: SOURCE_ADD.divided,
    iconSize: SOURCE_ADD.iconSize, rowHeight: SOURCE_ADD.rowHeight, gap: SOURCE_ADD.gap, surfaceOnHit: SOURCE_ADD.surfaceOnHit, rowWidth: SOURCE_ADD.rowWidth,
    horizontalPadding: SOURCE_ADD.horizontalPadding, radius: SOURCE_ADD.radius, centerRow: SOURCE_ADD.centerRow,
    outerHit: SOURCE_ADD.outerHit, equalLayout: SOURCE_ADD.equalLayout, responseOffset: SOURCE_ADD.responseOffset };
}
const DISCOVER_APPLY: ReaderLabeledIconActionSpec = copyReaderLabeledIconActionSpec();
DISCOVER_APPLY.divided = false; DISCOVER_APPLY.surfaceOnHit = false; DISCOVER_APPLY.equalLayout = false;
DISCOVER_APPLY.iconSize = 14; DISCOVER_APPLY.dangerRole = undefined;
DISCOVER_APPLY.text = TYPE_DISCOVER_FILTER_LABEL; DISCOVER_APPLY.textRole = 'TOK_ON_PRIMARY';
DISCOVER_APPLY.rowHeight = 34; DISCOVER_APPLY.rowWidth = 69.097;
DISCOVER_APPLY.gap = 0; DISCOVER_APPLY.labelMarginLeft = TOK_SPACE_ROW_BLOCK; DISCOVER_APPLY.horizontalPadding = TOK_SPACE_CONTROL_INLINE; DISCOVER_APPLY.leftPaddingOnly = true;
DISCOVER_APPLY.radius = 8; DISCOVER_APPLY.outerHit = false; DISCOVER_APPLY.surfaceRole = undefined;
DISCOVER_APPLY.borderRole = 'app.action.applyBorder';
DISCOVER_APPLY.gradientStart = 'app.action.applyGradientStart';
DISCOVER_APPLY.gradientEnd = 'app.action.applyGradientEnd';
const DETAIL_DIRECTORY: ReaderLabeledIconActionSpec = copyReaderLabeledIconActionSpec();
DETAIL_DIRECTORY.divided = false; DETAIL_DIRECTORY.surfaceOnHit = false; DETAIL_DIRECTORY.equalLayout = false;
DETAIL_DIRECTORY.iconSize = 14; DETAIL_DIRECTORY.dangerRole = undefined;
DETAIL_DIRECTORY.text = TYPE_APP_COMPACT_PRIMARY_ACTION; DETAIL_DIRECTORY.textRole = 'TOK_PRIMARY_TEXT';
DETAIL_DIRECTORY.surfaceRole = 'app.surface.chapterSection'; DETAIL_DIRECTORY.borderRole = 'TOK_BORDER';
DETAIL_DIRECTORY.gap = 6;
DETAIL_DIRECTORY.naturalHeight = true; DETAIL_DIRECTORY.rowWidth = undefined; DETAIL_DIRECTORY.rowHeight = 30; DETAIL_DIRECTORY.horizontalPadding = 11;
DETAIL_DIRECTORY.pressFeedback = false; DETAIL_DIRECTORY.disabledIconOpacity = 1;
DISCOVER_APPLY.naturalHeight = true;
const SPECS: Record<ReaderLabeledIconActionSpecId, ReaderLabeledIconActionSpec> = {
  'discover-apply': DISCOVER_APPLY, 'source-management-add': SOURCE_ADD,
  'detail-directory': DETAIL_DIRECTORY,
};
export function resolveReaderLabeledIconActionSpec(id: ReaderLabeledIconActionSpecId): ReaderLabeledIconActionSpec { return SPECS[id]; }
