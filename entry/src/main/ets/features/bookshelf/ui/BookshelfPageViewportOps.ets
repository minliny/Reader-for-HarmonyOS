import { LengthMetrics } from '@kit.ArkUI';
import type { ShelfBook } from '../../../app/ReaderCoreGateway';
import { bookshelfHeaderSpec } from '../../../ui/foundation/ReaderHeaderSpecs';
import { ReaderSurfaceRect, ReaderSurfaceRectIdentity } from '../../../ui/layout/ReaderSurfaceRect';
import { readerMeasureSurfaceRect } from '../../../ui/layout/ReaderSurfaceRectMeasurement';
import { BookshelfViewState } from '../presentation/BookshelfViewState';
import {
  BookshelfBookActionFocusFrame,
  BookshelfMotionFrameCallback,
  BookshelfRowDataSource,
} from './BookshelfPageDataSource';

export interface RestoreShelfViewportOpsParams {
  context: UIContext;
  scroller: Scroller;
  viewState: BookshelfViewState;
  rowDataSource: BookshelfRowDataSource;
  navigation: number;
  generation: number;
  shelfHeaderItems: number;
  startInset: number;
  isCurrent: () => boolean;
  onPublishHeaderScrolled: (scrolled: boolean) => void;
  onSetFirstVisibleItem: (item: number) => void;
  onSetViewportRestored: (restored: boolean) => void;
  onRestored: () => void;
}

export interface ScheduleContinueCardParams {
  context: UIContext;
  viewportId: string;
  navigation: number;
  bookKey: string;
  rectId: string;
  headerClearance: number;
  contentEndInset: number;
  isCurrent: () => boolean;
  onContinueCardRect: (rect: ReaderSurfaceRect | undefined, navigation: number, bookKey: string) => void;
}

export interface ScheduleHeaderScrollParams {
  context: UIContext;
  scroller: Scroller;
  navigation: number;
  restoration: number;
  firstVisibleItem: number;
  startInset: number;
  isCurrent: () => boolean;
  onHeaderScrolledChanged: (scrolled: boolean, navigation: number) => void;
}

export interface RestoreBookActionFocusParams {
  context: UIContext;
  book: ShelfBook | undefined;
  books: ShelfBook[];
  target: string;
  listMoreKey: string;
  viewMode: string;
  isCurrent: () => boolean;
}

export class BookshelfContinueHeaderTracker {
  private continueCardMeasureQueued: string = '';
  private continueCardPublishedKey: string = '';
  private continueCardPublishedNavigation: number = -1;
  private continueCardPublishedRect: ReaderSurfaceRect | undefined = undefined;
  private headerScrollFrameQueued: string = '';
  private headerScrollPublishedNavigation: number = -1;
  headerScrolled: boolean = false;

  resetQueues(): void {
    this.continueCardMeasureQueued = '';
    this.headerScrollFrameQueued = '';
  }

  invalidateHeaderScroll(): void {
    this.headerScrollPublishedNavigation = -1;
  }

  clearContinueCardForChangedBook(
    bookKey: string,
    navigation: number,
    onContinueCardRect: (rect: ReaderSurfaceRect | undefined, navigation: number, bookKey: string) => void,
  ): void {
    if (bookKey !== this.continueCardPublishedKey) {
      this.publishContinueCardRect(undefined, navigation, bookKey, onContinueCardRect);
    }
  }

  publishContinueCardRect(
    rect: ReaderSurfaceRect | undefined,
    navigation: number,
    key: string,
    onContinueCardRect: (rect: ReaderSurfaceRect | undefined, navigation: number, bookKey: string) => void,
  ): void {
    const previous = this.continueCardPublishedRect;
    const sameRect = previous === undefined ? rect === undefined : rect !== undefined &&
      Math.abs(previous.x - rect.x) < 0.1 && Math.abs(previous.y - rect.y) < 0.1 &&
      Math.abs(previous.width - rect.width) < 0.1 && Math.abs(previous.height - rect.height) < 0.1;
    if (navigation === this.continueCardPublishedNavigation && key === this.continueCardPublishedKey && sameRect) return;
    this.continueCardPublishedNavigation = navigation;
    this.continueCardPublishedKey = key;
    this.continueCardPublishedRect = rect;
    onContinueCardRect(rect, navigation, key);
  }

  publishHeaderScrolled(
    scrolled: boolean,
    mounted: boolean,
    navigation: number,
    onHeaderScrolledChanged: (scrolled: boolean, navigation: number) => void,
  ): void {
    if (!mounted) return;
    if (navigation === this.headerScrollPublishedNavigation && scrolled === this.headerScrolled) return;
    this.headerScrollPublishedNavigation = navigation;
    this.headerScrolled = scrolled;
    onHeaderScrolledChanged(scrolled, navigation);
  }

  scheduleContinueCardMeasurement(params: ScheduleContinueCardParams): void {
    if (params.bookKey.length === 0) {
      this.publishContinueCardRect(undefined, params.navigation, params.bookKey, params.onContinueCardRect);
      return;
    }
    const request = JSON.stringify([params.navigation, params.bookKey]);
    if (request === this.continueCardMeasureQueued) return;
    this.continueCardMeasureQueued = request;
    const identity: ReaderSurfaceRectIdentity = {
      route: 'bookshelf',
      owner: `continue-card:${params.bookKey}`,
      generation: params.navigation,
    };
    params.context.postFrameCallback(new BookshelfMotionFrameCallback((): void => {
      if (this.continueCardMeasureQueued !== request) return;
      this.continueCardMeasureQueued = '';
      if (!params.isCurrent()) return;
      const local = readerMeasureSurfaceRect(params.context, params.rectId, params.viewportId,
        identity, (): ReaderSurfaceRectIdentity => identity);
      if (local === undefined) {
        this.publishContinueCardRect(undefined, params.navigation, params.bookKey, params.onContinueCardRect);
        return;
      }
      try {
        const viewport = params.context.getFrameNodeById(params.viewportId);
        if (viewport === null) {
          this.publishContinueCardRect(undefined, params.navigation, params.bookKey, params.onContinueCardRect);
          return;
        }
        const bounds = params.context.getComponentUtils().getRectangleById(params.viewportId);
        const height = params.context.px2vp(bounds.size.height);
        if (local.y + local.height <= params.headerClearance || local.y >= height - params.contentEndInset) {
          this.publishContinueCardRect(undefined, params.navigation, params.bookKey, params.onContinueCardRect);
          return;
        }
        const position = viewport.getPositionToWindowWithTransform();
        if (!params.isCurrent()) return;
        this.publishContinueCardRect(
          { x: local.x + position.x, y: local.y + position.y, width: local.width, height: local.height },
          params.navigation,
          params.bookKey,
          params.onContinueCardRect,
        );
      } catch (_error) {
        this.publishContinueCardRect(undefined, params.navigation, params.bookKey, params.onContinueCardRect);
      }
    }));
  }

  scheduleHeaderScrollMeasurement(params: ScheduleHeaderScrollParams): void {
    const request = JSON.stringify([params.navigation, params.restoration]);
    if (request === this.headerScrollFrameQueued) return;
    this.headerScrollFrameQueued = request;
    params.context.postFrameCallback(new BookshelfMotionFrameCallback((): void => {
      if (this.headerScrollFrameQueued !== request) return;
      this.headerScrollFrameQueued = '';
      if (!params.isCurrent()) return;
      if (params.firstVisibleItem > 0) {
        this.publishHeaderScrolled(true, true, params.navigation, params.onHeaderScrolledChanged);
        return;
      }
      try {
        const first = params.scroller.getItemRect(0);
        if (!Number.isFinite(first.y) || !Number.isFinite(first.height) || first.height <= 0) return;
        this.publishHeaderScrolled(
          params.startInset - first.y > bookshelfHeaderSpec().scrollThreshold,
          true,
          params.navigation,
          params.onHeaderScrolledChanged,
        );
      } catch (_error) { /* Detached native List keeps its last published material. */ }
    }));
  }
}

export function captureShelfViewportOp(
  scroller: Scroller,
  viewState: BookshelfViewState,
  firstVisibleItem: number,
  shelfHeaderItems: number,
  rowDataSource: BookshelfRowDataSource,
): void {
  try {
    const offset = scroller.currentOffset().yOffset;
    const itemY = scroller.getItemRect(firstVisibleItem).y;
    if (!Number.isFinite(offset) || !Number.isFinite(itemY)) return;
    const rowIndex = firstVisibleItem - shelfHeaderItems;
    const row = rowDataSource.booksAt(rowIndex);
    const key = row.length > 0 ? JSON.stringify([row[0].sourceId, row[0].bookId]) : '';
    viewState.anchorKey = key;
    viewState.anchorOffset = offset;
    viewState.anchorItemY = itemY;
    viewState.anchorCaptured = true;
  } catch (_error) { /* Keep the last measured position after native detach. */ }
}

export function restoreShelfViewportOp(params: RestoreShelfViewportOpsParams): void {
  const key = params.viewState.anchorKey;
  const itemY = params.viewState.anchorItemY;
  const offset = params.viewState.anchorOffset;
  const captured = params.viewState.anchorCaptured || key.length > 0 || (Number.isFinite(offset) && offset !== 0);
  params.onPublishHeaderScrolled(key.length > 0 || (captured && Number.isFinite(offset) &&
    offset + params.startInset > bookshelfHeaderSpec().scrollThreshold));
  params.onSetViewportRestored(false);
  params.context.postFrameCallback(new BookshelfMotionFrameCallback((): void => {
    if (!params.isCurrent()) return;
    let anchor = -1;
    for (let index = 0; index < params.rowDataSource.totalCount(); index += 1) {
      if (params.rowDataSource.booksAt(index).some((book: ShelfBook): boolean =>
        JSON.stringify([book.sourceId, book.bookId]) === key)) { anchor = index; break; }
    }
    if (anchor < 0) {
      if (captured && Number.isFinite(offset)) {
        params.scroller.scrollTo({ xOffset: 0, yOffset: offset, animation: false });
      } else {
        params.scroller.scrollEdge(Edge.Top);
      }
      params.onSetViewportRestored(true);
      params.onRestored();
      return;
    }
    const item = anchor + params.shelfHeaderItems;
    params.onSetFirstVisibleItem(item);
    try {
      const currentRect = params.scroller.getItemRect(item);
      if (currentRect.height > 0) {
        const deltaY = currentRect.y - itemY;
        if (Math.abs(deltaY) > 0.5) params.scroller.scrollBy(0, deltaY);
        params.onSetViewportRestored(true);
        params.onRestored();
        return;
      }
    } catch (_error) { /* Offscreen anchors fall back to scrollToIndex below. */ }
    params.scroller.scrollToIndex(item, false, ScrollAlign.START,
      { extraOffset: LengthMetrics.vp(params.startInset - itemY) });
    params.context.postFrameCallback(new BookshelfMotionFrameCallback((): void => {
      if (!params.isCurrent()) return;
      try { params.scroller.scrollBy(0, params.scroller.getItemRect(item).y - itemY); }
      catch (_error) { /* A concurrent removal may discard the saved anchor. */ }
      params.onSetViewportRestored(true);
      params.onRestored();
    }));
  }));
}

export function collectVisibleReadingBooksOp(
  firstVisibleItem: number,
  shelfHeaderItems: number,
  continueReading: ShelfBook | undefined,
  rowDataSource: BookshelfRowDataSource,
): ShelfBook[] {
  const books: ShelfBook[] = [];
  if (firstVisibleItem < shelfHeaderItems && continueReading !== undefined) books.push(continueReading);
  const firstRow = Math.max(0, firstVisibleItem - shelfHeaderItems);
  for (let index = firstRow; index < rowDataSource.totalCount() && books.length < 6; index += 1) {
    for (const book of rowDataSource.booksAt(index)) {
      if (books.length >= 6) break;
      if (!books.some((value: ShelfBook): boolean => value.sourceId === book.sourceId && value.bookId === book.bookId)) {
        books.push(book);
      }
    }
  }
  return books;
}

export function restoreBookActionFocusOp(params: RestoreBookActionFocusParams): void {
  try {
    params.context.postFrameCallback(new BookshelfBookActionFocusFrame((): void => {
      if (!params.isCurrent()) return;
      const focus = params.context.getFocusController();
      if (params.book !== undefined && (params.target !== params.listMoreKey || params.viewMode === 'list') &&
        params.books.some((candidate: ShelfBook): boolean =>
          candidate.sourceId === params.book?.sourceId && candidate.bookId === params.book?.bookId)) {
        try {
          if (params.context.getFrameNodeById(params.target) !== null) {
            focus.requestFocus(params.target);
            return;
          }
        } catch (_unavailableTarget) { /* Restored book target may be unmounted; falls back to the search entry. */ }
      }
      try { focus.requestFocus('reader-bookshelf-search-entry'); } catch (_unavailableFallback) { /* Search entry may not be laid out yet; focus restoration is optional. */ }
    }));
  } catch (_detached) { /* UIContext may be detached before the focus frame is posted. */ }
}
