import type { LocalReadingBookmark } from '../../../common/reading/LocalReadingFlowTypes';

export type ReaderBookmarkStatus = 'unknown' | 'empty' | 'bookmarked';

export interface ReaderBookmarkChapterVersion {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly bodyVersion?: string;
  readonly processingVersion?: string;
}

export function readerBookmarkMatchesChapter(mark: LocalReadingBookmark, chapter: ReaderBookmarkChapterVersion): boolean {
  const scope = mark.positionScope;
  return scope !== undefined && scope.sourceId === chapter.sourceId && scope.bookId === chapter.bookId &&
    scope.chapterIndex === chapter.chapterIndex && mark.chapterIndex === chapter.chapterIndex &&
    scope.bodyVersion === chapter.bodyVersion && scope.processingVersion === chapter.processingVersion;
}

export function readerBookmarkInViewport(offset: number, start: number, end: number): boolean {
  return end > start ? offset >= start && offset < end : offset === start;
}

export function readerBookmarkPageStatus(marks: LocalReadingBookmark[] | undefined, start: number, end: number,
  matches: (mark: LocalReadingBookmark) => boolean): ReaderBookmarkStatus {
  if (marks === undefined) return 'unknown';
  return marks.some((mark: LocalReadingBookmark): boolean => matches(mark) && readerBookmarkInViewport(mark.chapterOffset, start, end)) ?
    'bookmarked' : 'empty';
}

/** Page-owned bookmark presentation facts. Business writes and acknowledgements
 * remain owned by LocalReadingExperience; this model only crosses render slots. */
export type ReaderPageBookmarkMode = 'hidden' | 'filled' | 'outline';

export const READER_BOOKMARK_TRIGGER_VP = 46;
export const READER_BOOKMARK_MAX_PULL_VP = 86;
export const READER_BOOKMARK_RIBBON_WIDTH = 18;
export const READER_BOOKMARK_RIBBON_HEIGHT = 28;
export const READER_BOOKMARK_GLYPH_HEIGHT_VP = 14;
export const READER_BOOKMARK_GLYPH_WIDTH_VP =
  READER_BOOKMARK_GLYPH_HEIGHT_VP * READER_BOOKMARK_RIBBON_WIDTH / READER_BOOKMARK_RIBBON_HEIGHT;
export const READER_BOOKMARK_RIBBON_REST_Y = 0;
export const READER_BOOKMARK_RIBBON_REST_EXPOSED_VP = READER_BOOKMARK_RIBBON_HEIGHT + READER_BOOKMARK_RIBBON_REST_Y;
export const READER_BOOKMARK_RIBBON_HIDDEN_Y = -READER_BOOKMARK_RIBBON_HEIGHT;
export const READER_BOOKMARK_RIBBON_REMOVE_LIFT_VP = 8;
export const READER_BOOKMARK_RIBBON_OVERPULL_MAX_STRETCH = 0.05;
export const READER_BOOKMARK_RIBBON_LATCH_ADD_SCALE = 1.05;
export const READER_BOOKMARK_RIBBON_LATCH_REMOVE_SCALE = 0.96;

export class ReaderBookmarkRibbonFrame {
  y: number;
  fillHeight: number;
  opacity: number;
  stretchY: number;

  constructor(y: number, fillHeight: number, opacity: number, stretchY: number = 1) {
    this.y = y;
    this.fillHeight = fillHeight;
    this.opacity = opacity;
    this.stretchY = stretchY;
  }
}

export function readerBookmarkRibbonRest(bookmarked: boolean, reduceMotion: boolean = false): ReaderBookmarkRibbonFrame {
  return new ReaderBookmarkRibbonFrame(bookmarked || reduceMotion ? READER_BOOKMARK_RIBBON_REST_Y :
    READER_BOOKMARK_RIBBON_HIDDEN_Y, bookmarked ? READER_BOOKMARK_RIBBON_HEIGHT : 0, bookmarked ? 1 : 0, 1);
}

export function readerBookmarkRibbonPull(offset: number, bookmarked: boolean, reduceMotion: boolean): ReaderBookmarkRibbonFrame {
  if (offset <= 0) return readerBookmarkRibbonRest(bookmarked, reduceMotion);
  const progress = Math.min(1, offset / READER_BOOKMARK_TRIGGER_VP);
  const overRatio = Math.max(0, Math.min(1, (offset - READER_BOOKMARK_TRIGGER_VP) /
    (READER_BOOKMARK_MAX_PULL_VP - READER_BOOKMARK_TRIGGER_VP)));
  const y = bookmarked ? READER_BOOKMARK_RIBBON_REST_Y - progress * READER_BOOKMARK_RIBBON_REMOVE_LIFT_VP :
    (READER_BOOKMARK_RIBBON_HIDDEN_Y * (1 - progress)) || 0;
  const visibleTop = Math.max(0, -y);
  const visibleHeight = Math.max(0, READER_BOOKMARK_RIBBON_HEIGHT - visibleTop);
  const fillHeight = visibleTop + visibleHeight * (bookmarked ? 1 - progress : progress);
  const opacity = bookmarked ? 1 - progress * 0.35 : Math.min(1, offset / 8) * (0.4 + progress * 0.6);
  const stretchY = bookmarked ? 1 : 1 + overRatio * READER_BOOKMARK_RIBBON_OVERPULL_MAX_STRETCH;
  if (reduceMotion) {
    return new ReaderBookmarkRibbonFrame(READER_BOOKMARK_RIBBON_REST_Y, bookmarked ?
      READER_BOOKMARK_RIBBON_HEIGHT : 0, opacity, 1);
  }
  return new ReaderBookmarkRibbonFrame(y, fillHeight, opacity, stretchY);
}

export function readerBookmarkHintAlpha(offset: number): number {
  return Math.max(0, Math.min(0.92, (offset - 10) / 24));
}

export class ReaderPageBookmarkSnapshot {
  mode: ReaderPageBookmarkMode;
  opacity: number;
  topAccessoryX: number;
  topAccessoryY: number;
  topAccessoryWidth: number;
  topAccessoryHeight: number;

  constructor(
    mode: ReaderPageBookmarkMode = 'hidden',
    opacity: number = 0,
    topAccessoryX: number = 0,
    topAccessoryY: number = 0,
    topAccessoryWidth: number = 0,
    topAccessoryHeight: number = 0,
  ) {
    this.mode = mode;
    this.opacity = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 0;
    this.topAccessoryX = finiteLength(topAccessoryX);
    this.topAccessoryY = finiteLength(topAccessoryY);
    this.topAccessoryWidth = finiteLength(topAccessoryWidth);
    this.topAccessoryHeight = finiteLength(topAccessoryHeight);
  }
}

function finiteLength(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}
