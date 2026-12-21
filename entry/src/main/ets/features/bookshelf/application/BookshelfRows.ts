import type { ShelfBook } from '@reader/foundation-contracts';
import { MangaBookPresentation } from '../../../common/MangaBookPresentation';
import { resolveEffectiveCover } from '../../../common/reading/CoverChangePolicy';

interface BookIdentity {
  sourceId: string;
  bookId: string;
}

export function bookIdentity(book: BookIdentity): string {
  return JSON.stringify([book.sourceId, book.bookId]);
}

// A retained cell may still hold an earlier projection. Resolve action payloads
// against the current shelf instead of comparing long descriptions on every diff.
export function currentShelfBook(books: readonly ShelfBook[], member: ShelfBook): ShelfBook | undefined {
  return books.find((book: ShelfBook): boolean => book.sourceId === member.sourceId && book.bookId === member.bookId);
}

export interface ShelfRowBucket {
  id: string;
  books: ShelfBook[];
  columns: number;
  isFirst: boolean;
  isLast: boolean;
  isFirstRow: boolean;
  isLastRow: boolean;
  signature: string;
}

export function shelfColumns(cover: boolean, expanded: boolean, fontScale: number): number {
  if (!cover) return expanded ? 2 : 1;
  if (fontScale >= 1.6) return expanded ? 3 : 2;
  return expanded ? 4 : 3;
}

function shelfColumnGcd(left: number, right: number): number {
  let a = left;
  let b = right;
  while (b > 0) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a;
}

// A bucket must start on a row boundary in both cover and list layouts so that
// each bucket can morph between them without leaving holes or overlapping rows.
export function shelfBucketColumns(gridColumns: number, listColumns: number): number {
  if (!Number.isInteger(gridColumns) || gridColumns < 1) return gridColumns;
  if (!Number.isInteger(listColumns) || listColumns < 1) return gridColumns;
  return (gridColumns / shelfColumnGcd(gridColumns, listColumns)) * listColumns;
}

export function shelfBucketId(row: ShelfRowBucket): string { return row.id; }

export function shelfBucketChanged(previous: ShelfRowBucket, next: ShelfRowBucket): boolean {
  return previous.signature !== next.signature;
}

// Anchor a row on its leading book, including a partially filled last row. Other
// members, their order and first/last card decoration only affect rendering.
export function buildShelfBuckets(books: readonly ShelfBook[], columns: number, _navigation: number,
  coverWidth: number, coverFailures: readonly string[]): ShelfRowBucket[] {
  const buckets: ShelfRowBucket[] = [];
  if (!Number.isInteger(columns) || columns < 1) return buckets;
  const failures = new Set<string>(coverFailures);
  for (let i = 0; i < books.length; i += columns) {
    const slice = books.slice(i, i + columns);
    const isFirst = columns === 1 && i === 0;
    const isLast = columns === 1 && i + columns >= books.length;
    const isFirstRow = i === 0;
    const isLastRow = i + columns >= books.length;
    const content = slice.map((book: ShelfBook): string => {
      const effectiveCover = resolveEffectiveCover(
        book.sourceId, book.coverUrl, book.customCoverUrl, book.customCoverSourceId,
        book.effectiveCoverUrl, book.effectiveCoverSourceId,
      ).effectiveCoverUrl;
      return JSON.stringify([
        book.sourceId, book.bookId, book.title, book.author, book.kind, effectiveCover, failures.has(effectiveCover ?? ''),
        book.contentKind, book.group, book.readProgress, book.readingPosition, book.currentChapterTitle, book.chapterCount,
        book.unreadCount, book.lastChapter, book.contentKind === 'manga' ? MangaBookPresentation.outcome(book.sourceId, book.bookId) : '',
      ]);
    });
    buckets.push({
      id: bookIdentity(slice[0]), books: slice, columns, isFirst, isLast, isFirstRow, isLastRow,
      signature: JSON.stringify([columns, coverWidth, isFirst, isLast, isFirstRow, isLastRow]) + content.join(''),
    });
  }
  return buckets;
}
