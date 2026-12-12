import { optionGroupMinRowWidth, shouldStackOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroupGeometry';
import type { SearchContentType } from './SearchResults';

export const SEARCH_FILTER_CARD_PADDING = 12;
export const SEARCH_FILTER_CARD_GAP = 12;

export function searchFilterInset(expanded: boolean): number { return expanded ? 24 : 16; }

export function searchFilterContentWidth(viewportWidth: number, expanded: boolean, border: number): number {
  return viewportWidth - 2 * (searchFilterInset(expanded) + SEARCH_FILTER_CARD_PADDING + border);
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
  const minWidth = Math.max(optionGroupMinRowWidth(typeChoices, fontScale, true),
    optionGroupMinRowWidth(sourceChoices, fontScale, true));
  if (shouldStackOptionGroup(fontScale, contentWidth, minWidth)) return false;
  const scale = Number.isFinite(fontScale) ? Math.max(1, fontScale) : 1;
  const status = 6 + 44 + 8 + 2.5;
  const card = 8 + 2 * (SEARCH_FILTER_CARD_PADDING + border) + 44 +
    2 * SEARCH_FILTER_CARD_GAP + 2 * (18 + 6 + 32);
  const result = 10 + 2 * 12 + 84 + 2 * border;
  return contentHeight >= status + card * scale + result;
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
