import { optionChipHeight, optionGroupMinRowWidth, shouldStackOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroupGeometry';
import { normalizeSearchFontScale } from '../../../ui/foundation/ReaderSearchControlGeometry';
import type { SearchContentType } from './SearchResults';

export const SEARCH_FILTER_CARD_PADDING = 10;
export const SEARCH_FILTER_CARD_GAP = 8;
export const SEARCH_FILTER_AXIS_LABEL_WIDTH = 34;
export const SEARCH_FILTER_AXIS_GAP = 8;
export const SEARCH_RESULTS_START_GAP = 2;
export const SEARCH_RESULTS_LIST_GAP = 8;
export const SEARCH_RESULTS_TAIL_IDLE = 20;
export const SEARCH_RESULTS_TAIL_STREAMING = 92;
export const SEARCH_TOOLS_ROW_MIN_HEIGHT = 44;
export const SEARCH_TOOLS_GAP = 6;
export const SEARCH_PROGRESS_BAR_HEIGHT = 2.5;
export const SEARCH_FILTER_LABEL_LINE_HEIGHT = 18;
export const SEARCH_FILTER_LABEL_GAP = 4;
export const SEARCH_RESULT_CARD_PADDING = 12;
export const SEARCH_RESULT_COVER_HEIGHT = 84;
export const SEARCH_FILTER_COUNT_CAP = 99;
export const SEARCH_FILTER_CAP_BADGE = '99+';
export const SEARCH_FILTER_ONLINE_CONTROL_ID = 'reader-search-filter-online';

interface MutableOptionChoice {
  id: string;
  label: string;
  controlId?: string;
  accessibilityLabel?: string;
}

const SEARCH_FILTER_BUDGET_TYPES: readonly ReaderOptionChoice[] = [
  { id: '全部类型', label: `全部 ${SEARCH_FILTER_CAP_BADGE}` },
  { id: '小说', label: `小说 ${SEARCH_FILTER_CAP_BADGE}` },
  { id: '漫画', label: `漫画 ${SEARCH_FILTER_CAP_BADGE}` },
];

const SEARCH_FILTER_BUDGET_SOURCES: readonly ReaderOptionChoice[] = [
  { id: '全部', label: `全部 ${SEARCH_FILTER_CAP_BADGE}` },
  { id: '本地', label: `本地 ${SEARCH_FILTER_CAP_BADGE}` },
  { id: '在线', label: `在线 ${SEARCH_FILTER_CAP_BADGE}`, controlId: SEARCH_FILTER_ONLINE_CONTROL_ID },
];

function safeSearchFilterCount(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

export function formatSearchFilterCount(count: number): string {
  const safe = safeSearchFilterCount(count);
  return safe > SEARCH_FILTER_COUNT_CAP ? SEARCH_FILTER_CAP_BADGE : String(safe);
}

function buildCountedFilterChoice(id: string, name: string, count: number, controlId?: string): ReaderOptionChoice {
  const safe = safeSearchFilterCount(count);
  const choice: MutableOptionChoice = {
    id,
    label: `${name} ${formatSearchFilterCount(safe)}`,
  };
  if (controlId !== undefined) choice.controlId = controlId;
  if (safe > SEARCH_FILTER_COUNT_CAP) choice.accessibilityLabel = `${name} ${safe}`;
  return choice;
}

export function buildSearchFilterTypeChoices(counts: SearchFilterCounts): ReaderOptionChoice[] {
  return [
    buildCountedFilterChoice('全部类型', '全部', safeSearchFilterCount(counts.novels) + safeSearchFilterCount(counts.comics)),
    buildCountedFilterChoice('小说', '小说', counts.novels),
    buildCountedFilterChoice('漫画', '漫画', counts.comics),
  ];
}

export function buildSearchFilterSourceChoices(counts: SearchFilterCounts,
  onlineControlId: string = SEARCH_FILTER_ONLINE_CONTROL_ID): ReaderOptionChoice[] {
  return [
    buildCountedFilterChoice('全部', '全部', safeSearchFilterCount(counts.local) + safeSearchFilterCount(counts.online)),
    buildCountedFilterChoice('本地', '本地', counts.local),
    buildCountedFilterChoice('在线', '在线', counts.online, onlineControlId),
  ];
}

export function searchFilterBudgetTypeChoices(): readonly ReaderOptionChoice[] {
  return SEARCH_FILTER_BUDGET_TYPES;
}

export function searchFilterBudgetSourceChoices(): readonly ReaderOptionChoice[] {
  return SEARCH_FILTER_BUDGET_SOURCES;
}

export function searchResultsContentStartOffset(headerBottom: number): number {
  return Math.max(0, Number.isFinite(headerBottom) ? headerBottom : 0) + SEARCH_RESULTS_START_GAP;
}

export function searchResultsContentEndOffset(floatingIndicatorVisible: boolean): number {
  return floatingIndicatorVisible ? SEARCH_RESULTS_TAIL_STREAMING : SEARCH_RESULTS_TAIL_IDLE;
}

export function searchFilterInset(expanded: boolean): number { return expanded ? 24 : 16; }

export function searchFilterContentWidth(viewportWidth: number, expanded: boolean, border: number): number {
  return viewportWidth - 2 * (searchFilterInset(expanded) + SEARCH_FILTER_CARD_PADDING + border);
}

export function searchFilterAxisChipsWidth(contentWidth: number, fontScale: number): number {
  const scale = normalizeSearchFontScale(fontScale);
  return contentWidth - (Math.ceil(SEARCH_FILTER_AXIS_LABEL_WIDTH * scale) + SEARCH_FILTER_AXIS_GAP);
}

function maxFilterRowWidth(fontScale: number, typeChoices: readonly ReaderOptionChoice[],
  sourceChoices: readonly ReaderOptionChoice[], budgetTypeChoices?: readonly ReaderOptionChoice[],
  budgetSourceChoices?: readonly ReaderOptionChoice[]): number {
  let minWidth = Math.max(optionGroupMinRowWidth(typeChoices, fontScale, true),
    optionGroupMinRowWidth(sourceChoices, fontScale, true));
  if (budgetTypeChoices !== undefined && budgetTypeChoices.length > 0) {
    minWidth = Math.max(minWidth, optionGroupMinRowWidth(budgetTypeChoices, fontScale, true));
  }
  if (budgetSourceChoices !== undefined && budgetSourceChoices.length > 0) {
    minWidth = Math.max(minWidth, optionGroupMinRowWidth(budgetSourceChoices, fontScale, true));
  }
  return minWidth;
}

export function searchFilterAxisInline(contentWidth: number, fontScale: number,
  typeChoices: readonly ReaderOptionChoice[], sourceChoices: readonly ReaderOptionChoice[],
  budgetTypeChoices?: readonly ReaderOptionChoice[], budgetSourceChoices?: readonly ReaderOptionChoice[]): boolean {
  if (!(contentWidth > 0)) return false;
  const chipsWidth = searchFilterAxisChipsWidth(contentWidth, fontScale);
  if (chipsWidth <= 0) return false;
  const minWidth = maxFilterRowWidth(fontScale, typeChoices, sourceChoices, budgetTypeChoices, budgetSourceChoices);
  return !shouldStackOptionGroup(fontScale, chipsWidth, minWidth);
}

export function searchFilterSummary(source: string, media: SearchContentType): string {
  if (source === '全部') return media === '全部类型' ? '' : media;
  return media === '全部类型' ? source : `${media} · ${source}`;
}

/** Leave room for the status row, both chip rows and at least one book cover.
 * Wrapped choices need the scrollable sheet, even on a tall window. */
export function searchFiltersFitInline(contentWidth: number, contentHeight: number, fontScale: number,
  typeChoices: readonly ReaderOptionChoice[], sourceChoices: readonly ReaderOptionChoice[], border: number,
  budgetTypeChoices?: readonly ReaderOptionChoice[], budgetSourceChoices?: readonly ReaderOptionChoice[]): boolean {
  if (!(contentWidth > 0 && contentHeight > 0)) return false;
  const minWidth = maxFilterRowWidth(fontScale, typeChoices, sourceChoices, budgetTypeChoices, budgetSourceChoices);
  if (shouldStackOptionGroup(fontScale, contentWidth, minWidth)) return false;
  const scale = normalizeSearchFontScale(fontScale);
  const inlineAxis = searchFilterAxisInline(contentWidth, fontScale, typeChoices, sourceChoices,
    budgetTypeChoices, budgetSourceChoices);
  const status = SEARCH_RESULTS_START_GAP + SEARCH_TOOLS_ROW_MIN_HEIGHT + SEARCH_TOOLS_GAP + SEARCH_PROGRESS_BAR_HEIGHT;
  const chipHeight = optionChipHeight(scale, false);
  const axisHeight = inlineAxis
    ? chipHeight
    : Math.ceil(SEARCH_FILTER_LABEL_LINE_HEIGHT * scale) + SEARCH_FILTER_LABEL_GAP + chipHeight;
  const card =
    SEARCH_TOOLS_GAP +
    2 * (SEARCH_FILTER_CARD_PADDING + border) +
    SEARCH_FILTER_CARD_GAP +
    2 * axisHeight;
  const result = SEARCH_RESULTS_LIST_GAP + 2 * SEARCH_RESULT_CARD_PADDING + SEARCH_RESULT_COVER_HEIGHT + 2 * border;
  return contentHeight >= status + card + result;
}

/** A host swap retires the old callbacks even when the same filters stay selected. */
export class SearchFilterOpening {
  readonly generation: number;
  readonly inline: boolean;

  constructor(generation: number, inline: boolean) {
    this.generation = generation;
    this.inline = inline;
  }

  fit(inline: boolean): SearchFilterOpening {
    return this.inline === inline ? this : new SearchFilterOpening(this.generation + 1, inline);
  }

  accepts(active: boolean, current: SearchFilterOpening, inline: boolean): boolean {
    return active && this.generation === current.generation && this.inline === inline;
  }
}

/** The toolbar and its optional filter card share one full-width list item. */
export class SearchResultListLayout {
  readonly columns: number;

  constructor(expanded: boolean) {
    this.columns = expanded ? 2 : 1;
  }

  listIndex(item: number): number { return 1 + Math.floor(item / this.columns); }
  firstItem(index: number): number { return Math.max(0, index - 1) * this.columns; }
  lastItem(index: number, count: number): number {
    return Math.min(count - 1, this.firstItem(index) + this.columns - 1);
  }
}

/** Visit each grouped work once. Counts on one axis only depend on the opposite filter. */
export class SearchFilterCounts {
  novels: number = 0;
  comics: number = 0;
  local: number = 0;
  online: number = 0;

  include(sourceId: string, comic: boolean, source: string, media: SearchContentType): boolean {
    const local = sourceId === 'local';
    const bySource = source === '全部' || (source === '本地') === local;
    const byType = media === '全部类型' || (media === '漫画') === comic;
    if (bySource) {
      if (comic) this.comics++;
      else this.novels++;
    }
    if (byType) {
      if (local) this.local++;
      else this.online++;
    }
    return bySource && byType;
  }
}
