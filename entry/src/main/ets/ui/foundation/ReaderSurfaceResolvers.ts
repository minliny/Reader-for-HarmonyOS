import {
  ReaderWindowMetricsSnapshot,
  readerStableVisualSafeTop,
} from './ReaderWindowMetrics';

export const READER_CIRCULAR_ACTION_DISC_VP = 36;
export const READER_CIRCULAR_ACTION_TARGET_VP = 44;
export const READER_CIRCULAR_ACTION_RADIUS_VP = READER_CIRCULAR_ACTION_DISC_VP / 2;
export const READER_CIRCULAR_ACTION_TARGET_OFFSET_VP =
  (READER_CIRCULAR_ACTION_DISC_VP - READER_CIRCULAR_ACTION_TARGET_VP) / 2;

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

/** A retained bookshelf/search header animates its content box inside the panel borders. */
export function readerLibraryHeaderContentHeight(
  bookshelfBarHeight: number,
  bookshelfTitleLineHeight: number,
  fontScale: number,
  borderWidth: number,
  searchBarHeight?: number,
  searchProgress: number = 0,
): number {
  const idle = readerScaledBarHeight(bookshelfBarHeight - 2 * borderWidth, bookshelfTitleLineHeight, fontScale, 0);
  if (searchBarHeight === undefined) return idle;
  return idle + (searchBarHeight - idle) * searchProgress;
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
