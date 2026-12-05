import { TOK_SPACE_CONTROL_INLINE, TOK_SPACE_ROW_BLOCK } from '../foundation/ReaderTokens';
import type { ReaderAppColorRole } from '../foundation/ReaderAppColors';
import { ReaderTextStyle, ReaderInheritedTextStyle, TYPE_DISCOVER_FILTER_LABEL } from '../foundation/ReaderTypography';

export type ReaderLabeledIconActionSpecId = 'discover-apply';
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
const DISCOVER_APPLY: ReaderLabeledIconActionSpec = {
  labelMarginLeft: TOK_SPACE_ROW_BLOCK, leftPaddingOnly: true,
  gradientStart: 'app.action.applyGradientStart', gradientEnd: 'app.action.applyGradientEnd',
  text: TYPE_DISCOVER_FILTER_LABEL, textRole: 'TOK_ON_PRIMARY',
  dangerRole: undefined, surfaceRole: undefined, borderRole: 'app.action.applyBorder',
  divided: false, iconSize: 14, rowHeight: 34, gap: 0, surfaceOnHit: false, rowWidth: 69.097,
  horizontalPadding: TOK_SPACE_CONTROL_INLINE,
  radius: 8, centerRow: false, outerHit: false, equalLayout: false, responseOffset: undefined,
  naturalHeight: true,
};
const SPECS: Record<ReaderLabeledIconActionSpecId, ReaderLabeledIconActionSpec> = {
  'discover-apply': DISCOVER_APPLY,
};
export function resolveReaderLabeledIconActionSpec(id: ReaderLabeledIconActionSpecId): ReaderLabeledIconActionSpec { return SPECS[id]; }
