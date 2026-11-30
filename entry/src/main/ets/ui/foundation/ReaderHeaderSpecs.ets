import { TOK_BORDER_W } from './ReaderTokens';
import {
  APP_FLOATING_HEADER_BAR_HEIGHT,
  APP_FLOATING_HEADER_TOP_GAP,
  BOOKSHELF_HEADER_CONTENT_GAP,
  BOOKSHELF_HEADER_TITLE_LINE_HEIGHT,
  SEARCH_HEADER_BAR_VERTICAL_PADDING,
  SEARCH_HEADER_FIELD_GAP,
} from './ReaderHeaderMetrics';

// One threshold for raised shelf/detail chrome; consumers only publish a
// material change when content crosses this logical distance.
export const READER_NATIVE_HEADER_SCROLL_THRESHOLD_VP: number = 8;
const RAISED_HEADER_SCROLL_THRESHOLD_VP: number = READER_NATIVE_HEADER_SCROLL_THRESHOLD_VP;

/**
 * Bookshelf floating header contract. The bar, its top inset and the gap below
 * the header are one surface: shell, content and route layers read the derived
 * frame/clearance instead of repeating the dimensions independently.
 */
export class BookshelfHeaderSpec {
  readonly titleFontSize: number = 19;
  readonly titleLineHeight: number = BOOKSHELF_HEADER_TITLE_LINE_HEIGHT;
  readonly innerInset: number = 9;
  readonly actionExtent: number = 44;
  readonly iconExtent: number = 24;
  readonly retainedActionIconExtent: number = 20;
  readonly retainedActionRadius: number = 14;
  readonly retainedLeadingInset: number = 3;
  readonly retainedTrailingInset: number = 5;
  readonly titleSideInset: number = this.actionExtent + Math.max(this.retainedLeadingInset, this.retainedTrailingInset);
  readonly panelRadius: number = 18;
  readonly minWindowInset: number = 8;
  readonly barHeight: number;
  readonly topInset: number;
  readonly contentGap: number;
  readonly contentUnderlap: number = 8;
  readonly scrollThreshold: number = RAISED_HEADER_SCROLL_THRESHOLD_VP;
  readonly frameHeight: number;
  readonly contentClearance: number;

  constructor(barHeight: number, topInset: number, contentGap: number) {
    this.barHeight = barHeight;
    this.topInset = topInset;
    this.contentGap = contentGap;
    this.frameHeight = barHeight + topInset;
    this.contentClearance = barHeight + topInset + contentGap;
  }
}

const BOOKSHELF_HEADER_SPEC = new BookshelfHeaderSpec(APP_FLOATING_HEADER_BAR_HEIGHT, APP_FLOATING_HEADER_TOP_GAP, BOOKSHELF_HEADER_CONTENT_GAP);

export function bookshelfHeaderSpec(): BookshelfHeaderSpec {
  return BOOKSHELF_HEADER_SPEC;
}

/** Inputs for the floating detail header. The page resolver owns clearance. */
export class DetailHeaderSpec {
  readonly topGap: number = APP_FLOATING_HEADER_TOP_GAP;
  readonly barHeight: number = APP_FLOATING_HEADER_BAR_HEIGHT;
  readonly contentGap: number = 16;
  readonly contentUnderlap: number = 8;
  readonly scrollThreshold: number = RAISED_HEADER_SCROLL_THRESHOLD_VP;

  headerTop(topInset: number): number {
    return Math.max(0, topInset) + this.topGap;
  }
}

const DETAIL_HEADER_SPEC = new DetailHeaderSpec();

export function detailHeaderSpec(): DetailHeaderSpec {
  return DETAIL_HEADER_SPEC;
}

/** The shared Library header reports the measured height after mounting. */
export function readerPageInitialHeaderHeight(kind: 'bookshelf'): number {
  if (kind !== 'bookshelf') throw new Error('Unknown Reader initial header kind');
  return BOOKSHELF_HEADER_SPEC.frameHeight;
}

/**
 * Search header contract. The panel builder and the pre-measurement fallback
 * read the same values, so the first frame matches the natural-height panel.
 */
export class SearchHeaderSpec {
  readonly panelInnerInset: number = 14;
  readonly outerInsetPhone: number = 14;
  readonly outerInsetTablet: number = 20;
  readonly historyRadius: number = 26;
  readonly borderWidth: number = TOK_BORDER_W;
  readonly panelBottomGap: number = 6;
  readonly barPaddingLeft: number = 5;
  readonly barPaddingRight: number = 7;
  readonly barPaddingTop: number = SEARCH_HEADER_BAR_VERTICAL_PADDING;
  readonly barPaddingBottom: number = SEARCH_HEADER_BAR_VERTICAL_PADDING;
  readonly fieldGap: number = SEARCH_HEADER_FIELD_GAP;
  readonly barHeightExtra: number;
  readonly filterMinHeight: number = 44;
  readonly filterLabelLineHeight: number = 17;
  readonly filterVerticalReserve: number = 12;
  readonly filterGroupBottomPadding: number = 8;
  readonly filterMinExpandedHeight: number = 88;
  readonly filterViewportReserve: number = 180;
  readonly unmeasuredViewportHeight: number = 300;
  readonly summaryMinHeight: number = 34;
  readonly summaryLineHeight: number = 21;
  readonly summaryStackedLineHeight: number = 39;
  readonly summaryPaddingTop: number = 4;
  readonly summaryPaddingBottom: number = 4;
  readonly summaryVerticalPadding: number;
  readonly summaryStackedWidth: number = 158;
  readonly statsFallbackHeight: number = 36;
  readonly statsPaddingTop: number = 4;
  readonly statsPaddingBottom: number = 4;
  readonly statsVerticalPadding: number;

  constructor() {
    this.barHeightExtra = this.barPaddingTop + this.barPaddingBottom;
    this.summaryVerticalPadding = this.summaryPaddingTop + this.summaryPaddingBottom;
    this.statsVerticalPadding = this.statsPaddingTop + this.statsPaddingBottom;
  }

  outerInset(expandedLayout: boolean): number {
    return expandedLayout ? this.outerInsetTablet : this.outerInsetPhone;
  }

  barHeight(controlHeight: number): number {
    return controlHeight + this.barHeightExtra;
  }

  filterHeight(fontScale: number): number {
    return Math.max(this.filterMinHeight, this.filterLabelLineHeight * fontScale + this.filterVerticalReserve);
  }
  filterLabelWidth(fontScale: number): number { return 51 * Math.max(1, fontScale); }

  summaryStacked(resultWidth: number, fontScale: number): boolean {
    const width = resultWidth - 24;
    return width > 0 && width < this.summaryStackedWidth * fontScale;
  }

  summaryHeight(stacked: boolean, fontScale: number): number {
    if (stacked) return this.summaryVerticalPadding + this.summaryStackedLineHeight * fontScale;
    return Math.max(this.summaryMinHeight, this.summaryVerticalPadding + this.summaryLineHeight * fontScale);
  }
}

const SEARCH_HEADER_SPEC = new SearchHeaderSpec();

export function searchHeaderSpec(): SearchHeaderSpec {
  return SEARCH_HEADER_SPEC;
}
