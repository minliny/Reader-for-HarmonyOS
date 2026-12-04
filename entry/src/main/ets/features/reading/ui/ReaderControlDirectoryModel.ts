import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { projectReaderDirectoryEntries } from '../presentation/ReaderDirectoryProjection.ts';
import { projectReaderBookmarkRows, readerBookmarkLoadState,
  type ReaderBookIdentity, type ReaderBookmarkRowModel } from '../presentation/ReaderBookmarkProjection.ts';
import { readerControlNearestBookmarkRow, readerControlCenteredListOffset } from './ReaderControlListPositioning.ts';

export interface ReaderControlDirectoryRow {
  key: string;
  chapter: LocalReadingTocEntry | undefined;
  bookmark: ReaderBookmarkRowModel | undefined;
}

export interface ReaderControlDirectorySnapshot {
  rows: ReaderControlDirectoryRow[];
  loading: boolean;
  bookmarkFilteredEmpty: boolean;
  catalogState: 'ready' | 'partial' | 'loading' | 'failed';
  currentTitle: string;
  currentPosition: string;
  targetRow: number;
}

export interface ReaderControlDirectoryCatalog {
  complete: boolean;
  chapterCount: number;
  currentPosition: number;
  readableChapterCount?: number;
  readablePosition?: number;
  loading?: boolean;
  loadFailed?: boolean;
}

export function readerControlDirectorySnapshot(entries: LocalReadingTocEntry[], tab: string,
  query: string, ascending: boolean, currentChapter: number,
  identity?: ReaderBookIdentity, catalog?: ReaderControlDirectoryCatalog, mangaSearch: boolean = false): ReaderControlDirectorySnapshot {
  const currentOrdinal = entries.findIndex((entry: LocalReadingTocEntry): boolean => entry.index === currentChapter);
  const rows: ReaderControlDirectoryRow[] = [];
  let targetRow = -1;
  if (tab === 'bookmarks') {
    const bookmarks = projectReaderBookmarkRows(entries, query, identity);
    for (const bookmark of bookmarks) rows.push({ key: `bookmark:${bookmark.bookmarkId}`,
      chapter: undefined, bookmark: bookmark });
    const ordinals = new Map<number, number>();
    entries.forEach((entry: LocalReadingTocEntry, ordinal: number): void => { ordinals.set(entry.index, ordinal); });
    const positions = bookmarks.map((bookmark: ReaderBookmarkRowModel) => ({
      chapterOrdinal: ordinals.get(bookmark.chapterIndex) ?? -1,
      chapterOffset: bookmark.chapterOffset,
    }));
    targetRow = readerControlNearestBookmarkRow(positions, currentOrdinal) ?? -1;
  } else {
    for (const entry of projectReaderDirectoryEntries(entries, query, ascending, mangaSearch)) {
      if (entry.index === currentChapter) targetRow = rows.length;
      rows.push({ key: `chapter:${entry.index}`, chapter: entry, bookmark: undefined });
    }
  }
  const readable = entries.filter((entry): boolean => entry.navigable !== false);
  const readableOrdinal = readable.findIndex((entry): boolean => entry.index === currentChapter);
  const count = catalog?.complete === false ? catalog.readableChapterCount : readable.length;
  const position = catalog?.complete === false ? catalog.readablePosition : readableOrdinal;
  const currentPosition = count !== undefined && position !== undefined && position >= 0 && position < count ?
    `${position + 1} / ${count}` : '';
  const catalogState = catalog?.complete === false ?
    (catalog.loading === true ? 'loading' : catalog.loadFailed === true ? 'failed' : 'partial') : 'ready';
  return { rows: rows, catalogState, loading: entries.length === 0 ||
    (tab === 'bookmarks' && readerBookmarkLoadState(entries) === 'loading'), targetRow: targetRow,
    bookmarkFilteredEmpty: tab === 'bookmarks' && rows.length === 0 && query.trim().length > 0,
    currentTitle: currentOrdinal < 0 ? '' : entries[currentOrdinal].title,
    currentPosition };
}

/** One placement request per actual list opening. Data arriving late can fulfill
 * it; data refresh and Quick/Full geometry changes cannot create another request.
 * User scrolling cancels a pending request before it can seize the viewport.
 */
export class ReaderControlDirectoryPosition {
  private key: string = '';
  private pending: boolean = true;
  private revision: number = 0;
  open(key: string): void {
    if (key === this.key) return;
    this.key = key; this.pending = true; this.revision += 1;
  }
  userScroll(): void { this.pending = false; this.revision += 1; }
  ticket(): number { return this.revision; }
  offset(snapshot: ReaderControlDirectorySnapshot, height: number, rowHeight: number,
    ticket: number): number | undefined {
    if (!this.pending || ticket !== this.revision || snapshot.loading || snapshot.targetRow < 0) return undefined;
    return readerControlCenteredListOffset({ viewportHeight: height,
      contentHeight: snapshot.rows.length * rowHeight, targetTop: snapshot.targetRow * rowHeight,
      targetHeight: rowHeight });
  }
  commit(ticket: number): void { if (ticket === this.revision) this.pending = false; }
}
