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
  const status = 8 + 34 + 10 + 8 + border;
  const card = 8 + 2 * (SEARCH_FILTER_CARD_PADDING + border) + 32 +
    2 * SEARCH_FILTER_CARD_GAP + 2 * (18 + 6 + 32);
  const result = 2 * 12 + 90 + 16;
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

  accepts(active: boolean, current: SearchFilterOpening, inline: boolean): boolean {
    return active && this.generation === current.generation && this.inline === inline;
  }
}
