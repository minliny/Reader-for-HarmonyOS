import {
  SEARCH_RESULT_CARD_PADDING,
  SEARCH_RESULT_COVER_HEIGHT,
} from './SearchFilterLayout';
export { SEARCH_RESULT_CARD_PADDING, SEARCH_RESULT_COVER_HEIGHT } from './SearchFilterLayout';

export const SEARCH_RESULT_COVER_WIDTH = 60;
export const SEARCH_RESULT_COLUMN_GAP = 4;
export const SEARCH_RESULT_SOURCE_MARGIN_TOP = 2;
export const SEARCH_RESULT_TITLE_LINE_HEIGHT = 21;
export const SEARCH_RESULT_AUTHOR_LINE_HEIGHT = 17;
export const SEARCH_RESULT_INTRO_LINE_HEIGHT = 18;
export const SEARCH_RESULT_CHAPTER_LINE_HEIGHT = 17;
export const SEARCH_RESULT_TAG_LINE_HEIGHT = 14;
export const SEARCH_RESULT_TAG_VERTICAL_PADDING = 4;
export const SEARCH_RESULT_TAG_COLUMN_GAP = 6;
export const SEARCH_RESULT_TITLE_MAX_LINES = 2;
export const SEARCH_RESULT_EXCERPT_MAX_LINES = 2;
export const SEARCH_RESULT_STACKED_FONT_SCALE = 1.6;

export interface SearchResultRowState {
  readonly systemFontScale: number;
  readonly inBookshelf: boolean;
  readonly title: string;
  readonly intro: string;
  readonly chapter: string;
  readonly sourceCount: number;
}

export interface SearchResultRowSlots {
  readonly titleSlotHeight: number;
  readonly authorSlotHeight: number;
  readonly excerptSlotHeight: number;
  readonly sourceRowHeight: number;
  readonly sourceSlotHeight: number;
  readonly contentHeight: number;
  readonly cardHeight: number;
  readonly titleLines: number;
  readonly excerptLines: number;
  readonly tagReserved: boolean;
  readonly sourceVariantReserved: boolean;
}

function readableScale(fontScale: number): number {
  return Number.isFinite(fontScale) && fontScale > 0 ? Math.max(1, fontScale) : 1;
}

function scaledLineHeight(lineHeight: number, scale: number): number {
  return Math.ceil(lineHeight * scale);
}

/** Resolve fixed row slots. Shelf membership, excerpt availability and source
 * variants only fill reserved slots; none of them may change the row budget. */
export function resolveSearchResultRowSlots(state: SearchResultRowState): SearchResultRowSlots {
  const scale = readableScale(state.systemFontScale);
  const stacked = scale >= SEARCH_RESULT_STACKED_FONT_SCALE;
  const tagLineHeight = scaledLineHeight(SEARCH_RESULT_TAG_LINE_HEIGHT, scale);
  const tagHeight = tagLineHeight + SEARCH_RESULT_TAG_VERTICAL_PADDING;
  const titleSlotHeight = SEARCH_RESULT_TITLE_MAX_LINES * scaledLineHeight(SEARCH_RESULT_TITLE_LINE_HEIGHT, scale) +
    (stacked ? SEARCH_RESULT_TAG_COLUMN_GAP + tagHeight : 0);
  const authorSlotHeight = scaledLineHeight(SEARCH_RESULT_AUTHOR_LINE_HEIGHT, scale);
  const excerptSlotHeight = SEARCH_RESULT_EXCERPT_MAX_LINES * scaledLineHeight(SEARCH_RESULT_INTRO_LINE_HEIGHT, scale);
  const sourceRowHeight = tagHeight + (stacked ? SEARCH_RESULT_TAG_COLUMN_GAP + tagLineHeight : 0);
  const sourceSlotHeight = sourceRowHeight + SEARCH_RESULT_SOURCE_MARGIN_TOP;
  const contentHeight = titleSlotHeight + authorSlotHeight + excerptSlotHeight + sourceSlotHeight +
    3 * SEARCH_RESULT_COLUMN_GAP;
  const cardHeight = 2 * SEARCH_RESULT_CARD_PADDING + Math.max(SEARCH_RESULT_COVER_HEIGHT, contentHeight);
  return {
    titleSlotHeight,
    authorSlotHeight,
    excerptSlotHeight,
    sourceRowHeight,
    sourceSlotHeight,
    contentHeight,
    cardHeight,
    titleLines: SEARCH_RESULT_TITLE_MAX_LINES,
    excerptLines: SEARCH_RESULT_EXCERPT_MAX_LINES,
    tagReserved: true,
    sourceVariantReserved: true,
  };
}
