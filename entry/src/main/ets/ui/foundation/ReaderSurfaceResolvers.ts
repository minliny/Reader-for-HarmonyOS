import {
  ReaderWindowMetricsSnapshot,
  readerStableVisualSafeTop,
} from './ReaderWindowMetrics';

export const READER_CIRCULAR_ACTION_DISC_VP = 36;
export const READER_CIRCULAR_ACTION_TARGET_VP = 44;
export const READER_CIRCULAR_ACTION_RADIUS_VP = READER_CIRCULAR_ACTION_DISC_VP / 2;
export const READER_CIRCULAR_ACTION_TARGET_OFFSET_VP =
  (READER_CIRCULAR_ACTION_DISC_VP - READER_CIRCULAR_ACTION_TARGET_VP) / 2;

export const READER_SHELF_SECTION_CONTROL_SIZE = 34;
export const READER_SHELF_SEGMENT_SELECTION_HEIGHT = 28;
export const READER_CHAPTER_STEP_CONTROL_SIZE = 34;
export const READER_SHELF_LIST_MORE_CONTROL_SIZE = 18;

export interface ReaderIconHitLimits {
  readonly minimumTargetSize?: number;
  readonly verticalTargetLimit?: number;
  readonly leadingOverhang?: number;
  readonly trailingOverhang?: number;
  readonly topOverhang?: number;
  readonly bottomOverhang?: number;
}

export interface ReaderIconResponseRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ReaderAdjacentSegmentHitConstraints {
  readonly leadingOverhang: number;
  readonly trailingOverhang: number;
}

/** Decouples a compact icon button's visual box from its declared responseRegion with optional edge overhang limits. */
export function resolveReaderIconResponseRegion(
  boxSize: number,
  limits: ReaderIconHitLimits = {},
): ReaderIconResponseRegion {
  const safeBox = finiteNonNegative(boxSize);
  const minTarget = finiteNonNegative(limits.minimumTargetSize ?? 0);
  const baseTarget = Math.max(44, minTarget, safeBox);
  const defaultHorizontalOverhang = Math.max(0, (baseTarget - safeBox) / 2);
  const verticalLimit = limits.verticalTargetLimit ?? 0;
  const defaultVerticalTarget = verticalLimit > 0 ? Math.max(safeBox, Math.min(baseTarget, verticalLimit)) : baseTarget;
  const defaultVerticalOverhang = Math.max(0, (defaultVerticalTarget - safeBox) / 2);
  const left = limits.leadingOverhang !== undefined && Number.isFinite(limits.leadingOverhang) && limits.leadingOverhang >= 0
    ? limits.leadingOverhang
    : defaultHorizontalOverhang;
  const right = limits.trailingOverhang !== undefined && Number.isFinite(limits.trailingOverhang) && limits.trailingOverhang >= 0
    ? limits.trailingOverhang
    : defaultHorizontalOverhang;
  const top = limits.topOverhang !== undefined && Number.isFinite(limits.topOverhang) && limits.topOverhang >= 0
    ? limits.topOverhang
    : defaultVerticalOverhang;
  const bottom = limits.bottomOverhang !== undefined && Number.isFinite(limits.bottomOverhang) && limits.bottomOverhang >= 0
    ? limits.bottomOverhang
    : defaultVerticalOverhang;
  return {
    x: -left,
    y: -top,
    width: safeBox + left + right,
    height: safeBox + top + bottom,
  };
}

/** Allocates non-overlapping horizontal overhang limits for adjacent controls inside a segmented container. */
export function resolveAdjacentIconSegmentHitConstraints(
  segmentCount: number,
  index: number,
  containerPadding: number,
  gap: number = 0,
  neighborLeadingOverhang: number = 0,
  outerGap: number = 0,
): ReaderAdjacentSegmentHitConstraints {
  const safeCount = Math.max(1, Math.floor(segmentCount));
  const safePadding = finiteNonNegative(containerPadding);
  const halfGap = finiteNonNegative(gap) / 2;
  const leadingOverhang = index <= 0 ? safePadding : halfGap;
  let trailingOverhang = index >= safeCount - 1 ? safePadding : halfGap;
  if (index >= safeCount - 1 && Number.isFinite(neighborLeadingOverhang) && neighborLeadingOverhang > 0) {
    const maxTrailing = Math.max(0, safePadding + finiteNonNegative(outerGap) - neighborLeadingOverhang);
    trailingOverhang = Math.min(trailingOverhang, maxTrailing);
  }
  return { leadingOverhang, trailingOverhang };
}

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function readableScale(fontScale: number): number {
  return Number.isFinite(fontScale) && fontScale > 0 ? Math.max(1, fontScale) : 1;
}

/** Component-side sanitizer for a system font scale read from window metrics. */
export function readerReadableFontScale(fontScale: number): number {
  return readableScale(fontScale);
}

export interface ReaderBatchActionState {
  readonly id: string;
  label: string;
  enabled: boolean;
  busy: boolean;
}

export type ReaderBatchActionTone = 'normal' | 'danger';

export interface ReaderBatchActionItemState<Icon> extends ReaderBatchActionState {
  icon: Icon;
  tone: ReaderBatchActionTone;
}

let nextBatchActionInstance = 0;

export interface ReaderBatchActionRowItem extends ReaderBatchActionState {
  readonly rowKey: string;
}

export class ReaderBatchActionItem<Icon> implements ReaderBatchActionItemState<Icon>, ReaderBatchActionRowItem {
  readonly rowKey: string = String(++nextBatchActionInstance);
  readonly id: string;
  label: string;
  icon: Icon;
  tone: ReaderBatchActionTone;
  enabled: boolean;
  busy: boolean;

  constructor(item: ReaderBatchActionItemState<Icon>) {
    this.id = item.id;
    this.label = item.label;
    this.icon = item.icon;
    this.tone = item.tone;
    this.enabled = item.enabled;
    this.busy = item.busy;
  }
}

export interface ReaderBatchActionRowBinding<Item> {
  readonly key: string;
  readonly item: Item;
}

// onAction carries only an ID. Hide ambiguous entries and reject their callbacks even
// if a duplicate was inserted between rendering and the click.
function batchActionsById<Item extends ReaderBatchActionState>(items: Item[]): Map<string, Item | undefined> {
  const byId = new Map<string, Item | undefined>();
  for (const item of items) {
    byId.set(item.id, byId.has(item.id) ? undefined : item);
  }
  return byId;
}

export function readerBatchActionRows<Item extends ReaderBatchActionRowItem>(items: Item[]): ReaderBatchActionRowBinding<Item>[] {
  const rows: ReaderBatchActionRowBinding<Item>[] = [];
  batchActionsById(items).forEach((item: Item | undefined): void => {
    if (item !== undefined) rows.push({ key: item.rowKey, item });
  });
  return rows;
}

export function readerBatchActionForId<Item extends ReaderBatchActionState>(
  items: Item[], id: string,
): Item | undefined {
  return batchActionsById(items).get(id);
}

export function readerBatchActionEnabled(item: ReaderBatchActionState | undefined): boolean {
  return item !== undefined && item.enabled && !item.busy;
}

export function readerBatchActionCanDispatch(items: ReaderBatchActionRowItem[], id: string, rowKey?: string): boolean {
  const item = readerBatchActionForId(items, id);
  return readerBatchActionEnabled(item) && (rowKey === undefined || item?.rowKey === rowKey);
}

export type ReaderDirectoryAction = 'top' | 'locate' | 'bottom';

export function readerDirectoryActionEnabled(kind: ReaderDirectoryAction, canLocate: boolean): boolean {
  return kind !== 'locate' || canLocate;
}

export function readerDirectoryLocateLabel(canLocate: boolean, currentOrdinal: number, totalCount: number): string {
  return canLocate && currentOrdinal >= 0 && totalCount > 0 ? `定位 ${currentOrdinal}/${totalCount}` : '定位';
}

/** Keep an authored control height while adding the line box growth so the
 * label keeps its original vertical padding instead of being clipped. */
export function readerScaledControlHeight(
  baseHeight: number,
  lineHeight: number,
  fontScale: number,
): number {
  return Math.ceil(finiteNonNegative(baseHeight) +
    finiteNonNegative(lineHeight) * Math.max(0, readableScale(fontScale) - 1));
}

export const READER_DIALOG_STACKED_ACTION_GAP = 16;
export const READER_DIALOG_CLOSE_HEADER_MIN_HEIGHT = 44;

export function readerDialogCloseHeaderMaxLines(fontScale: number): number {
  return readableScale(fontScale) >= 1.6 ? 2 : 1;
}

export function readerDialogStacksActions(forceStack: boolean, fontScale: number, count: number, cardWidth: number): boolean {
  return forceStack || fontScale >= 1.6 || (count >= 3 && (fontScale >= 1.15 || cardWidth < 360));
}

export function readerDialogActionHeight(baseHeight: number, lineHeight: number, fontScale: number, stacked: boolean): number {
  const height = readerScaledControlHeight(baseHeight, lineHeight, fontScale);
  return stacked ? Math.max(44, height) : height;
}

/** Reserve the shared dialog surface chrome (padding, 1vp border, header, gaps, and row/stacked actions)
 * so an inner Scroll keeps the title close action and footer buttons reachable across font scales. */
export function readerDialogBodyMaxHeight(
  containerHeightVp: number,
  fontScale: number,
  padding: number,
  headerLineHeight: number,
  headerGap: number,
  bodyActionsGap: number,
  actionHeight: number,
  actionLineHeight: number,
  actionCount: number,
  forceStack: boolean,
  cardWidthVp: number,
  minBodyHeight: number = 64,
): number {
  const scale = readableScale(fontScale);
  const stacked = readerDialogStacksActions(forceStack, scale, actionCount, cardWidthVp);
  const headerLines = readerDialogCloseHeaderMaxLines(scale);
  const headerH = Math.max(READER_DIALOG_CLOSE_HEADER_MIN_HEIGHT, Math.ceil(finiteNonNegative(headerLineHeight) * scale * headerLines));
  const perActionH = readerDialogActionHeight(actionHeight, actionLineHeight, scale, stacked);
  const actionsH = actionCount <= 0 ? 0 : stacked
    ? actionCount * perActionH + Math.max(0, actionCount - 1) * READER_DIALOG_STACKED_ACTION_GAP
    : perActionH;
  const chrome = finiteNonNegative(padding) * 2 + 2 + headerH + finiteNonNegative(headerGap) +
    finiteNonNegative(bodyActionsGap) + actionsH + 8;
  return Math.max(finiteNonNegative(minBodyHeight), Math.floor(finiteNonNegative(containerHeightVp) - chrome));
}

/** Fixed bar heights become minimums so enlarged text cannot be clipped. */
export function readerScaledBarHeight(
  baseHeight: number,
  lineHeight: number,
  fontScale: number,
  verticalPadding: number,
): number {
  const contentHeight = finiteNonNegative(lineHeight) * readableScale(fontScale) +
    finiteNonNegative(verticalPadding) * 2;
  return Math.ceil(Math.max(finiteNonNegative(baseHeight), contentHeight));
}

/** Measured page height already reflects platform resize; fall back to the window. */
export function readerAvailableWindowHeight(
  metrics: ReaderWindowMetricsSnapshot,
  pageHeight: number = 0,
): number {
  if (Number.isFinite(pageHeight) && pageHeight > 0) return pageHeight;
  return Math.max(0, metrics.windowRect.height - readerStableVisualSafeTop(metrics));
}

export function readerSurfaceMaxHeight(
  availableHeight: number,
  reservedHeight: number,
): number {
  return Math.max(0, finiteNonNegative(availableHeight) - finiteNonNegative(reservedHeight));
}

export class ReaderVerticalTouchBounds {
  readonly y: number;
  readonly height: number;
  constructor(y: number, height: number) {
    this.y = y;
    this.height = height;
  }
}

export function readerScaledWidth(
  baseWidth: number,
  fontScale: number,
  maxWidth: number = Number.MAX_SAFE_INTEGER,
): number {
  const scaled = Math.ceil(finiteNonNegative(baseWidth) * readableScale(fontScale));
  return Math.min(finiteNonNegative(maxWidth), scaled);
}

export function readerExpandedVerticalTouchBounds(
  visualHeight: number,
  minTarget: number = 44,
): ReaderVerticalTouchBounds {
  const h = finiteNonNegative(visualHeight);
  const target = finiteNonNegative(minTarget);
  return new ReaderVerticalTouchBounds(Math.min(0, (h - target) / 2), Math.max(target, h));
}

export function readerDynamicSurfaceWidth(
  maxWidth: number,
  availableWidth: number,
): number {
  return Math.min(finiteNonNegative(maxWidth), finiteNonNegative(availableWidth));
}

export const SOURCE_FILTER_CHIP_HEIGHT = 30;
export const SOURCE_FILTER_CHIP_LINE_HEIGHT = 16;
export const SOURCE_FILTER_CHIP_MIN_WIDTH = 48;
export const SOURCE_SELECTED_TAG_HEIGHT = 28;
export const SOURCE_SELECTED_TAG_LINE_HEIGHT = 16;
export const SOURCE_SEARCH_FIELD_HEIGHT = 40;
export const SOURCE_SEARCH_FIELD_LINE_HEIGHT = 18;
export const SOURCE_FORM_INPUT_HEIGHT = 44;
export const SOURCE_FORM_INPUT_LINE_HEIGHT = 20;
export const SOURCE_FORM_INPUT_RADIUS = 12;
export const SOURCE_SEGMENT_CHIP_HEIGHT = 28;
export const SOURCE_SEGMENT_CHIP_LINE_HEIGHT = 15;
export const SOURCE_CATALOG_TITLE_LINE_HEIGHT = 19;
export const SOURCE_CATALOG_DOMAIN_LINE_HEIGHT = 15;
export const SOURCE_CATALOG_LINE_GAP = 2;
export const SOURCE_CATALOG_LARGE_TYPE_SCALE = 1.6;

export function resolveSourceCatalogRowHeight(fontScale: number, border: number): number {
  const singleLinePair = SOURCE_CATALOG_TITLE_LINE_HEIGHT + SOURCE_CATALOG_DOMAIN_LINE_HEIGHT;
  if (fontScale < SOURCE_CATALOG_LARGE_TYPE_SCALE) return readerScaledControlHeight(56, singleLinePair, fontScale);
  return readerScaledBarHeight(readerScaledControlHeight(84, 52, fontScale),
    2 * singleLinePair, fontScale, SOURCE_CATALOG_LINE_GAP / 2 + border);
}

export const SOURCE_CHECK_CATEGORY_BADGE_SIZE = 28;
export const SOURCE_CHECK_CATEGORY_BADGE_LINE_HEIGHT = 17;

export type SourceControlGeometryKind = 'filterChip' | 'selectedTag' | 'searchField' | 'formInput' | 'segmentChip' | 'checkCategoryBadge';

export function resolveSourceControlHeight(kind: SourceControlGeometryKind, fontScale: number): number {
  switch (kind) {
    case 'filterChip':
      return readerScaledControlHeight(SOURCE_FILTER_CHIP_HEIGHT, SOURCE_FILTER_CHIP_LINE_HEIGHT, fontScale);
    case 'selectedTag':
      return readerScaledControlHeight(SOURCE_SELECTED_TAG_HEIGHT, SOURCE_SELECTED_TAG_LINE_HEIGHT, fontScale);
    case 'searchField':
      return readerScaledControlHeight(SOURCE_SEARCH_FIELD_HEIGHT, SOURCE_SEARCH_FIELD_LINE_HEIGHT, fontScale);
    case 'formInput':
      return readerScaledControlHeight(SOURCE_FORM_INPUT_HEIGHT, SOURCE_FORM_INPUT_LINE_HEIGHT, fontScale);
    case 'segmentChip':
      return readerScaledControlHeight(SOURCE_SEGMENT_CHIP_HEIGHT, SOURCE_SEGMENT_CHIP_LINE_HEIGHT, fontScale);
    case 'checkCategoryBadge':
      return readerScaledBarHeight(SOURCE_CHECK_CATEGORY_BADGE_SIZE, SOURCE_CHECK_CATEGORY_BADGE_LINE_HEIGHT, fontScale, 0);
  }
}

/** Stack the two 5-char rules bundle buttons vertically when large font scale
 * or narrow pane width would force unequal wrapping inside an equal-width Row. */
export function shouldStackRulesBundleActions(viewportWidthVp: number, fontScale: number): boolean {
  const scale = readableScale(fontScale);
  if (scale >= 1.6) return true;
  if (!Number.isFinite(viewportWidthVp) || viewportWidthVp <= 0) return false;
  const availableWidth = viewportWidthVp - 32;
  // Two medium ReaderButtons (13fp * 5 chars + 16*2 horizontal padding each) + 8vp gap + 16vp slack.
  const requiredPairWidth = 2 * (Math.ceil(65 * scale) + 32) + 8 + 16;
  return availableWidth < requiredPairWidth;
}
