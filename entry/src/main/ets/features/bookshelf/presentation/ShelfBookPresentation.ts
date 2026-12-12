import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { MangaBookPresentation } from '../../../common/MangaBookPresentation.ts';

/** An outgoing filter card may still have queued actions during its exit transition. */
export class ShelfFilterOpening {
  readonly navigation: number;
  readonly generation: number;

  constructor(navigation: number, generation: number) {
    this.navigation = navigation;
    this.generation = generation;
  }

  accepts(current: ShelfFilterOpening | undefined, boundNavigation: number): boolean {
    return current !== undefined && this.navigation === boundNavigation && current.navigation === this.navigation &&
      current.generation === this.generation;
  }
}

export class ShelfBookPresentation {
  static listSecondary(book: ShelfBook): string {
    const chapter = book.lastChapter?.trim() ?? '';
    return chapter === '' || chapter === '暂无最新章节' ? '' : `最新 ${chapter}`;
  }
  static listUpdateBadge(book: ShelfBook): string {
    const count = book.unreadCount ?? 0;
    return count > 0 ? `更新 ${count} 章` : '';
  }
  static listProgress(book: ShelfBook): string {
    const value = this.percent(book);
    if (book.contentKind === 'manga') {
      if (value === 0 && MangaBookPresentation.outcome(book.sourceId, book.bookId) === 'confirmed-none') return '未读';
      if (!this.mangaPercentAvailable(book)) return '*%';
    } else if (value === 0) {
      const title = book.currentChapterTitle?.trim() || '尚未阅读';
      if (title === '尚未阅读' && book.readingPosition === undefined) return '未读';
      if (book.readProgress === undefined || !Number.isFinite(book.readProgress) || book.readProgress < 0) return '进度未知';
    }
    return value > 0 && value < 1 ? '<1%' : `${Math.floor(value)}%`;
  }
  private static percent(book: ShelfBook): number {
    if (book.contentKind === 'manga' && !this.mangaPercentAvailable(book)) return 0;
    const value = book.readProgress ?? 0;
    return Number.isFinite(value) ? Math.max(0, Math.min(10000, value)) / 100 : 0;
  }
  private static mangaPercentAvailable(book: ShelfBook): boolean {
    const count = book.chapterCount, value = book.readProgress;
    return count !== undefined && Number.isSafeInteger(count) && count > 0 &&
      value !== undefined && Number.isFinite(value) && value >= 0 && value <= 10000;
  }
  static visible(books: ShelfBook[], selectedGroup: string,
    readingState: string = 'all', sourceKind: string = 'all', contentKind: string = 'all'): ShelfBook[] {
    return books.filter((book: ShelfBook): boolean => {
      const group = book.group?.trim() ?? '';
      const inGroup = selectedGroup === '' || (selectedGroup === '默认' ? group === '' || group === '默认' : group === selectedGroup);
      const progress = this.percent(book);
      const manga = book.contentKind === 'manga';
      const outcome = manga ? MangaBookPresentation.outcome(book.sourceId, book.bookId) : 'unknown';
      const inState = readingState === 'unread' ? (manga ? outcome === 'confirmed-none' : progress === 0) :
        readingState === 'reading' ? (manga ? outcome === 'confirmed-position' : progress > 0 && progress < 100) :
          readingState === 'finished' ? !manga && progress === 100 : true;
      const inSource = sourceKind === 'local' ? book.sourceId === 'local' : sourceKind === 'online' ? book.sourceId !== 'local' : true;
      const inContent = contentKind === 'manga' ? manga : contentKind === 'text' ? !manga : true;
      return inGroup && inState && inSource && inContent;
    });
  }
}
