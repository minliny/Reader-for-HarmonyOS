import type { ReaderDirectoryNavigationNode } from '../../../common/reading/ReaderDirectoryNavigationTypes';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingEntryNavigation, ReadingEntryNavigationItem } from '../application/ReadingEntrySnapshot';
import {
  SEARCH_CONTROL_COMPACT_CLEAR_END_INSET,
  SEARCH_CONTROL_COMPACT_CLEAR_SLOT,
  SEARCH_CONTROL_MIN_TARGET,
  SEARCH_SHEET_CLEAR_SLOT,
  SEARCH_SHEET_FIELD_HEIGHT,
} from '../../../ui/foundation/ReaderSearchControlGeometry';

/** Expansion updates paint on the retained row. A different role or content
 * rebuilds it, so a previous target cannot inherit another node's actions. */
export function readerDirectoryNavigationRowKey(manga: boolean, key: string, node?: ReaderDirectoryNavigationNode): string {
  return `reader-navigation:${JSON.stringify([manga, key, node?.kind, node?.hasChildren])}`;
}

export function readerDirectoryNodeNeedsRebuild(prev: ReaderDirectoryNavigationNode, next: ReaderDirectoryNavigationNode): boolean {
  return prev.nodeId !== next.nodeId || prev.title !== next.title || prev.displayTitle !== next.displayTitle ||
    prev.isVip !== next.isVip || prev.isPay !== next.isPay || prev.contextTitle !== next.contextTitle ||
    prev.parentTitle !== next.parentTitle || prev.readableDescendantCount !== next.readableDescendantCount ||
    prev.depth !== next.depth || prev.kind !== next.kind || prev.hasChildren !== next.hasChildren ||
    prev.chapterIndex !== next.chapterIndex;
}

export interface ReaderDirectoryProjectionBookmark {
  time: number;
  chapterIndex: number;
  chapterOffset: number;
  chapterTitle: string;
  content: string;
}

export interface ReaderDirectoryProjectionEntry {
  index: number;
  title: string;
  displayTitle?: string;
  contextTitle?: string;
  bookmarks?: ReaderDirectoryProjectionBookmark[];
}

export function projectReaderDirectoryEntries<T extends ReaderDirectoryProjectionEntry>(
  entries: T[],
  query: string,
  ascending: boolean,
  mangaSearch: boolean = false,
): T[] {
  const searchable = (text: string): string => (mangaSearch ? text.normalize('NFKC') : text).toLocaleLowerCase();
  const normalizedQuery = searchable(query);
  const visible: T[] = [];
  for (const entry of entries) {
    if (normalizedQuery.length > 0 && (mangaSearch ? [entry.title, entry.displayTitle ?? '', entry.contextTitle ?? ''] : [entry.title])
        .every((text: string): boolean => searchable(text).indexOf(normalizedQuery) < 0)) {
      continue;
    }
    visible.push(entry);
  }
  if (!ascending) {
    visible.reverse();
  }
  return visible;
}

/** While a refresh completes, the session owns titles and the parent owns markers and offline state. */
export function projectReaderControlDirectoryTitles(
  parentEntries: LocalReadingTocEntry[],
  sessionEntries: LocalReadingTocEntry[],
): LocalReadingTocEntry[] {
  const projectedByChapter = new Map<number, LocalReadingTocEntry>();
  for (const projected of sessionEntries) {
    projectedByChapter.set(projected.index, projected);
  }
  return parentEntries.map((entry: LocalReadingTocEntry): LocalReadingTocEntry => {
    const projected = projectedByChapter.get(entry.index);
    return projected === undefined ? entry : {
      index: entry.index,
      title: projected.title,
      displayTitle: entry.displayTitle, isVip: entry.isVip, isPay: entry.isPay, contextTitle: entry.contextTitle,
      level: projected.level ?? entry.level,
      downloadState: entry.downloadState,
      navigable: entry.navigable,
      bookmarks: entry.bookmarks,
    };
  });
}

export function readableReaderDirectoryEntries(entries: LocalReadingTocEntry[]): LocalReadingTocEntry[] {
  return entries.filter((entry: LocalReadingTocEntry): boolean => entry.navigable !== false);
}

export function readableTocCount(entries: LocalReadingTocEntry[]): number {
  let count = 0;
  for (const entry of entries) {
    if (entry.navigable !== false) count += 1;
  }
  return count;
}

export function readableTocPosition(entries: LocalReadingTocEntry[], chapterIndex: number): number {
  let position = 0;
  for (const entry of entries) {
    if (entry.navigable === false) continue;
    if (entry.index === chapterIndex) return position;
    position += 1;
  }
  return -1;
}

export interface ReaderDirectoryLocateOrdinalInput {
  readonly currentChapterIndex: number;
  readonly entries: LocalReadingTocEntry[];
  readonly catalogReadablePosition?: number;
  readonly catalogReadableChapterCount?: number;
  readonly catalogChapterCount?: number;
}

/** Resolve 1-based readable chapter ordinal against full catalog totals when available. */
export function resolveReaderDirectoryLocateOrdinal(input: ReaderDirectoryLocateOrdinalInput): string {
  if (input.currentChapterIndex < 0) return '';
  const readableTotal = input.catalogReadableChapterCount ?? 0;
  const readablePos = input.catalogReadablePosition ?? -1;
  if (readableTotal > 0) {
    if (readablePos >= 0 && readablePos < readableTotal) {
      return `${readablePos + 1}/${readableTotal}`;
    }
    return '';
  }
  if ((input.catalogChapterCount ?? 0) > 0) return '';
  const localCount = readableTocCount(input.entries);
  if (localCount === 0) return '';
  const localPos = readableTocPosition(input.entries, input.currentChapterIndex);
  return localPos >= 0 ? `${localPos + 1}/${localCount}` : '';
}

export function readerDirectoryEntryRanks(entries: LocalReadingTocEntry[]): Map<number, number> {
  const ranks = new Map<number, number>();
  entries.forEach((entry: LocalReadingTocEntry, position: number): void => { ranks.set(entry.index, position); });
  return ranks;
}

export function readerEntryNavigationItem(
  window: ReadingEntryNavigation | undefined,
  chapterIndex: number,
): ReadingEntryNavigationItem | undefined {
  if (window === undefined) return undefined;
  return [...window.before, window.current, ...window.after]
    .find((entry: ReadingEntryNavigationItem): boolean => entry.index === chapterIndex);
}

export interface ReaderDirectoryProgressTarget {
  position: number;
  chapterProgress: number;
}

/** A seek on a catalog without exact scalar metrics distributes entries evenly. */
export function readerDirectoryProgressTarget(
  count: number,
  percent: number,
): ReaderDirectoryProgressTarget | undefined {
  if (count === 0) return undefined;
  const normalized = Math.max(0, Math.min(1, percent / 100));
  const scaled = normalized >= 1 ? count : normalized * count;
  const position = Math.min(count - 1, Math.floor(scaled));
  const chapterProgress = normalized >= 1 ? 1 : scaled - position;
  return { position, chapterProgress };
}

export function readerDirectoryChapterTitle(entry: LocalReadingTocEntry): string {
  const title = entry.title.trim();
  return title.length > 0 && title !== '第话' && title !== '第 话'
    ? entry.title : `第${Math.max(1, entry.index + 1)}话`;
}

export const DIRECTORY_TOOL_SIZE = 36;
export const DIRECTORY_TOOL_TARGET = SEARCH_CONTROL_MIN_TARGET;
export const DIRECTORY_TOOL_GAP = DIRECTORY_TOOL_TARGET - DIRECTORY_TOOL_SIZE;
export const DIRECTORY_TOOL_OUTSET = DIRECTORY_TOOL_GAP / 2;
export const DIRECTORY_TOOL_SIDE_INSET = 10;

export const DIRECTORY_SHEET_FIELD_HEIGHT = SEARCH_SHEET_FIELD_HEIGHT;
export const DIRECTORY_SHEET_TOOL_SIZE = 28;
export const DIRECTORY_SHEET_TOOL_GAP = 4;
export const DIRECTORY_SHEET_TOOL_SIDE_INSET = 12;
export const DIRECTORY_SHEET_TOOLBAR_CHROME_Y = 6;
export const DIRECTORY_SHEET_CLEAR_SLOT = SEARCH_SHEET_CLEAR_SLOT;
export const DIRECTORY_SHEET_SORT_PILL_WIDTH = 62;
export const DIRECTORY_CATALOG_SORT_PILL_WIDTH = 68;

export interface ReaderFullDirectoryHeights {
  panel: number;
  content: number;
  body: number;
  chapterList: number;
  bookmarkList: number;
}

export interface ReaderDirectoryToolbarBudget {
  stacked: boolean;
  height: number;
  fieldMinimumWidth: number;
  actionsWidth: number;
}

export function readerDirectoryFieldChromeWidth(readingPalette: boolean): number {
  const leading = readingPalette ? 10 + 14 + 6 : 12 + 15 + 7;
  const trailing = SEARCH_CONTROL_COMPACT_CLEAR_SLOT + SEARCH_CONTROL_COMPACT_CLEAR_END_INSET;
  return leading + trailing + 2;
}

/** An 8vp gap leaves room for each 36vp action's 4vp response outset. */
export function readerDirectoryToolbarBudget(width: number, chapterTools: boolean,
  fieldHeight: number, editableMinimum: number, naturalHeight: number = 0,
  catalog: boolean = false, showCacheTool: boolean = true): ReaderDirectoryToolbarBudget {
  const field = Math.max(DIRECTORY_TOOL_SIZE, Number.isFinite(fieldHeight) ? fieldHeight : DIRECTORY_TOOL_SIZE);
  const text = Math.max(44, Number.isFinite(editableMinimum) ? editableMinimum : 60);
  const fieldMinimumWidth = readerDirectoryFieldChromeWidth(!catalog) + text;
  const actionsWidth = catalog ?
    (showCacheTool ? DIRECTORY_TOOL_SIZE + DIRECTORY_TOOL_GAP : 0) + DIRECTORY_CATALOG_SORT_PILL_WIDTH :
    chapterTools ? 2 * DIRECTORY_TOOL_SIZE + DIRECTORY_CATALOG_SORT_PILL_WIDTH + 2 * DIRECTORY_TOOL_GAP : 0;
  const gutter = (catalog ? 0 : 2 * DIRECTORY_TOOL_SIDE_INSET) + DIRECTORY_TOOL_GAP;
  const stacked = actionsWidth > 0 && Number.isFinite(width) && width > 0 && width - gutter - actionsWidth < fieldMinimumWidth;
  const row = Math.max(DIRECTORY_TOOL_TARGET, field);
  return { stacked, height: Math.max(Number.isFinite(naturalHeight) ? naturalHeight : 0,
    stacked ? field + DIRECTORY_TOOL_SIZE + DIRECTORY_TOOL_GAP + 2 * DIRECTORY_TOOL_OUTSET : row),
    fieldMinimumWidth, actionsWidth };
}

export function readerDirectorySheetFieldChromeWidth(): number {
  const leading = 10 + 13 + 6;
  const trailing = DIRECTORY_SHEET_CLEAR_SLOT + SEARCH_CONTROL_COMPACT_CLEAR_END_INSET;
  return leading + trailing + 2;
}

export function readerDirectorySheetToolbarBudget(width: number, chapterTools: boolean,
  fieldHeight: number, editableMinimum: number, naturalHeight: number = 0): ReaderDirectoryToolbarBudget {
  const field = Math.max(DIRECTORY_SHEET_FIELD_HEIGHT, Number.isFinite(fieldHeight) ? fieldHeight : DIRECTORY_SHEET_FIELD_HEIGHT);
  const text = Math.max(44, Number.isFinite(editableMinimum) ? editableMinimum : 60);
  const fieldMinimumWidth = readerDirectorySheetFieldChromeWidth() + text;
  const actionsWidth = chapterTools ? DIRECTORY_SHEET_SORT_PILL_WIDTH : 0;
  const gutter = 2 * DIRECTORY_SHEET_TOOL_SIDE_INSET + (actionsWidth > 0 ? 6 : 0);
  const stacked = actionsWidth > 0 && Number.isFinite(width) && width > 0 && width - gutter - actionsWidth < fieldMinimumWidth;
  const row = Math.max(field, DIRECTORY_SHEET_TOOL_SIZE) + DIRECTORY_SHEET_TOOLBAR_CHROME_Y;
  return { stacked, height: Math.max(Number.isFinite(naturalHeight) ? naturalHeight : 0,
    stacked ? field + DIRECTORY_SHEET_TOOL_SIZE + 6 + 8 : row),
    fieldMinimumWidth, actionsWidth };
}

export interface ReaderDirectoryNavigationRowMetrics {
  rowHeight: number;
  titleMaxLines: number;
}

/** Keep tree-list rows aligned with the owner's fallback row height and single-line title rhythm. */
export function resolveReaderDirectoryNavigationRowMetrics(
  rowHeight: number,
  _mangaDisplay: boolean,
  compactSheet: boolean = false,
): ReaderDirectoryNavigationRowMetrics {
  const normalizedHeight = Number.isFinite(rowHeight) && rowHeight > 0 ? rowHeight : (compactSheet ? 38 : 44);
  return {
    rowHeight: normalizedHeight,
    titleMaxLines: 1,
  };
}

/** All standalone allocations consume the same admitted viewport. */
export function readerFullDirectoryHeights(panelHeight: number): ReaderFullDirectoryHeights {
  const panel = Number.isFinite(panelHeight) ? Math.max(0, panelHeight) : 0;
  const content = Math.max(0, panel - 32);
  const body = Math.max(0, content - 38);
  return { panel, content, body,
    chapterList: Math.max(0, body - 143),
    bookmarkList: Math.max(0, body - 93) };
}
