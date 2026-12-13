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

export function searchResultsContentStartOffset(headerBottom: number): number {
  return Math.max(0, Number.isFinite(headerBottom) ? headerBottom : 0) + SEARCH_RESULTS_START_GAP;
}

export function searchResultsContentEndOffset(floatingIndicatorVisible: boolean): number {
  return floatingIndicatorVisible ? SEARCH_RESULTS_TAIL_STREAMING : SEARCH_RESULTS_TAIL_IDLE;
}

function normalizeStreamingCountChoice(choice: ReaderOptionChoice): ReaderOptionChoice {
  const normalizedLabel = choice.label.replace(/\s*(?:\(\d+\)|\d+)$/, (suffix: string): string =>
    suffix.includes('(') ? ' (99)' : ' 99');
  if (normalizedLabel === choice.label) return choice;
  return {
    id: choice.id,
    label: normalizedLabel,
    controlId: choice.controlId,
    accessibilityLabel: choice.accessibilityLabel,
  };
}

export function searchFilterInset(expanded: boolean): number { return expanded ? 24 : 16; }

export function searchFilterContentWidth(viewportWidth: number, expanded: boolean, border: number): number {
  return viewportWidth - 2 * (searchFilterInset(expanded) + SEARCH_FILTER_CARD_PADDING + border);
}

export function searchFilterAxisChipsWidth(contentWidth: number, fontScale: number): number {
  const scale = normalizeSearchFontScale(fontScale);
  return contentWidth - (Math.ceil(SEARCH_FILTER_AXIS_LABEL_WIDTH * scale) + SEARCH_FILTER_AXIS_GAP);
}

export function searchFilterAxisInline(contentWidth: number, fontScale: number,
  typeChoices: readonly ReaderOptionChoice[], sourceChoices: readonly ReaderOptionChoice[]): boolean {
  if (!(contentWidth > 0)) return false;
  const chipsWidth = searchFilterAxisChipsWidth(contentWidth, fontScale);
  if (chipsWidth <= 0) return false;
  const stableTypes = typeChoices.map((choice: ReaderOptionChoice): ReaderOptionChoice => normalizeStreamingCountChoice(choice));
  const stableSources = sourceChoices.map((choice: ReaderOptionChoice): ReaderOptionChoice => normalizeStreamingCountChoice(choice));
  const minWidth = Math.max(optionGroupMinRowWidth(stableTypes, fontScale, true),
    optionGroupMinRowWidth(stableSources, fontScale, true));
  return !shouldStackOptionGroup(fontScale, chipsWidth, minWidth);
}

export function searchFilterSummary(source: string, media: SearchContentType): string {
  if (source === '全部') return media === '全部类型' ? '' : media;
  return media === '全部类型' ? source : `${media} · ${source}`;
}

/** Leave room for the status row, both chip rows and at least one book cover.
 * Wrapped choices need the scrollable sheet, even on a tall window. */
export function searchFiltersFitInline(contentWidth: number, contentHeight: number, fontScale: number,
  typeChoices: readonly ReaderOptionChoice[], sourceChoices: readonly ReaderOptionChoice[], border: number): boolean {
  if (!(contentWidth > 0 && contentHeight > 0)) return false;
  const stableTypes = typeChoices.map((choice: ReaderOptionChoice): ReaderOptionChoice => normalizeStreamingCountChoice(choice));
  const stableSources = sourceChoices.map((choice: ReaderOptionChoice): ReaderOptionChoice => normalizeStreamingCountChoice(choice));
  const minWidth = Math.max(optionGroupMinRowWidth(stableTypes, fontScale, true),
    optionGroupMinRowWidth(stableSources, fontScale, true));
  if (shouldStackOptionGroup(fontScale, contentWidth, minWidth)) return false;
  const scale = normalizeSearchFontScale(fontScale);
  const inlineAxis = searchFilterAxisInline(contentWidth, fontScale, stableTypes, stableSources);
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
