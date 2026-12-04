import { readerReadableFontScale } from '../../../ui/foundation/ReaderSurfaceResolvers';

export interface SourceManagementLayoutInput {
  availableWidth: number;
  fontScale: number;
  hasLogin: boolean;
  detectWidth: number;
  batchStatusWidth?: number;
  actionWidth: number;
  actionHeight: number;
  loginHeight: number;
  filterHeight: number;
  footerHeight: number;
  titleLineHeight: number;
  metaLineHeight: number;
}

export interface SourceManagementLayout {
  rowForm: 'inline' | 'stacked-actions' | 'stacked-leading';
  textMinWidth: number;
  textAvailableWidth: number;
  trailingWidth: number;
  actionsHeight: number;
  actionRowCount: number;
  rowMinHeight: number;
  filterHeight: number;
  footerHeight: number;
  statusContentWidth: number;
}

export const SOURCE_ROW_ICON_WIDTH = 34;
export const SOURCE_STATUS_CHIP_GAP = 5;
export { SOURCE_FOOTER_ACTION_HEIGHT } from '../../../ui/foundation/ReaderLayoutTokens';
const SOURCE_ROW_GAP = 8;
const SOURCE_ROW_CARD_INSETS = 16;
export const SOURCE_ROW_ACTION_GAP = 10;
const SOURCE_ROW_SWITCH_WIDTH = 44;

/** Keep the two text lines together at narrow widths and large font scales. */
export function resolveSourceManagementLayout(input: SourceManagementLayoutInput): SourceManagementLayout {
  const scale = readerReadableFontScale(input.fontScale);
  const width = Math.max(0, input.availableWidth - SOURCE_ROW_CARD_INSETS);
  const leadingWidth = SOURCE_ROW_ICON_WIDTH + SOURCE_ROW_GAP;
  const preferredTextWidth = 96 * scale;
  const hasActions = input.detectWidth > 0 || (input.batchStatusWidth ?? 0) > 0;
  const trailingPreferredWidth = input.detectWidth > 0 ? input.detectWidth + SOURCE_ROW_SWITCH_WIDTH + SOURCE_ROW_ACTION_GAP +
    (input.hasLogin ? input.actionWidth + SOURCE_ROW_ACTION_GAP : 0) : input.batchStatusWidth ?? 0;
  const trailingWidth = Math.min(width, trailingPreferredWidth);
  const infoWidth = Math.max(0, width - leadingWidth);
  const inlineTextWidth = infoWidth - (hasActions ? SOURCE_ROW_GAP + trailingPreferredWidth : 0);
  const rowForm = inlineTextWidth >= preferredTextWidth ? 'inline' :
    infoWidth >= preferredTextWidth && hasActions ? 'stacked-actions' : 'stacked-leading';
  const textAvailableWidth = rowForm === 'inline' ? inlineTextWidth :
    rowForm === 'stacked-actions' ? infoWidth : width;
  const textMinWidth = Math.min(preferredTextWidth, textAvailableWidth);
  const actionRowCount = hasActions ? 1 : 0;
  const actionsHeight = hasActions ? Math.max(input.actionHeight, input.hasLogin ? input.loginHeight : 0) : 0;
  const infoHeight = (input.titleLineHeight + input.metaLineHeight) * scale + 3;
  const bodyHeight = rowForm === 'stacked-leading' ? SOURCE_ROW_ICON_WIDTH + SOURCE_ROW_GAP + infoHeight :
    Math.max(SOURCE_ROW_ICON_WIDTH, infoHeight);
  const rowMinHeight = SOURCE_ROW_CARD_INSETS + Math.ceil(rowForm === 'inline' ? Math.max(bodyHeight, Math.min(actionsHeight, 36)) :
    bodyHeight + (hasActions ? SOURCE_ROW_GAP + actionsHeight : 0));
  return { rowForm, textMinWidth, textAvailableWidth, trailingWidth, actionsHeight, actionRowCount, rowMinHeight,
    filterHeight: input.filterHeight, footerHeight: Math.max(40, input.footerHeight),
    statusContentWidth: input.availableWidth };
}

export interface SourceToolsRowLayoutInput {
  listWidth: number;
  fontScale: number;
  actionWidth: number;
  actionHeight: number;
  infoHeight: number;
  rowPadding: number;
  bottomBorderWidth: number;
  gap: number;
}

export interface SourceToolsRowLayout {
  inline: boolean;
  availableWidth: number;
  textMinWidth: number;
  actionsWidth: number;
  actionColumns: number;
  actionsMinHeight: number;
  rowMinHeight: number;
}

/** The List supplies its measured width after the shared Card has paid its
 * padding and border. Each native action keeps its growing fixed width. */
export function resolveSourceToolsRowLayout(input: SourceToolsRowLayoutInput): SourceToolsRowLayout {
  const availableWidth = Math.max(0, input.listWidth - input.rowPadding * 2);
  const textMinWidth = 120 * input.fontScale;
  const singleLineActions = input.actionWidth * 3 + input.gap * 2;
  const inline = availableWidth >= textMinWidth + input.gap + singleLineActions;
  const actionsWidth = Math.min(availableWidth, singleLineActions);
  const actionColumns = Math.max(1, Math.min(3,
    Math.floor((actionsWidth + input.gap) / (input.actionWidth + input.gap))));
  const actionRows = Math.ceil(3 / actionColumns);
  const actionsMinHeight = actionRows * input.actionHeight + (actionRows - 1) * input.gap;
  const bodyHeight = inline ? Math.max(input.infoHeight, actionsMinHeight) :
    input.infoHeight + input.gap + actionsMinHeight;
  return { inline, availableWidth, textMinWidth, actionsWidth, actionColumns,
    actionsMinHeight, rowMinHeight: Math.ceil(Math.max(58,
      bodyHeight + input.rowPadding * 2 + input.bottomBorderWidth)) };
}
