import { ReaderAppShortcutHost } from './ReaderAppShortcutHost';
import { ReaderContinuationState, type ReaderContinuationPayload } from '../ReaderContinuationState';
import { ReaderKnockShareHost } from '../../platform/share/ReaderKnockShareHost';
import type { ShelfBook } from '../ReaderCoreGatewayTypes';
import type { ReaderRoute } from '../navigation/ReaderNavigation';

export interface NativeLaunchBookSummary {
  readonly sourceId: string;
  readonly bookId: string;
  readonly title: string;
  readonly author: string;
}

export interface NativeLaunchDispatchPort {
  readonly canDispatch: () => boolean;
  readonly shelfReady: () => boolean;
  readonly shelfBooks: () => ShelfBook[];
  readonly continueReadingBook: () => ShelfBook | undefined;
  readonly openSearch: () => void;
  readonly openImport: () => void;
  readonly openShelfBook: (book: ShelfBook, chapterIndex?: number) => void;
  readonly openRemoteContinuation: (payload: ReaderContinuationPayload) => void;
  readonly notifyContinuationUnavailable?: (payload: ReaderContinuationPayload, reason: 'localBookMissing') => void;
}

/** Coordinates desktop shortcuts, cross-device continuation, and knock-to-share payload state. */
export class ReaderNativeLaunchBridge {
  private unsubShortcut: (() => void) | undefined = undefined;
  private unsubContinuation: (() => void) | undefined = undefined;
  private lastShareKey: string = '';

  mount(port: NativeLaunchDispatchPort): void {
    this.dispose();
    this.unsubShortcut = ReaderAppShortcutHost.subscribe((): void => this.dispatchPending(port));
    this.unsubContinuation = ReaderContinuationState.subscribeIncoming((): void => this.dispatchPending(port));
    this.dispatchPending(port);
  }

  dispose(): void {
    this.unsubShortcut?.();
    this.unsubShortcut = undefined;
    this.unsubContinuation?.();
    this.unsubContinuation = undefined;
    this.lastShareKey = '';
    ReaderKnockShareHost.setPayload(undefined);
    ReaderContinuationState.setActive(undefined);
  }

  syncActiveReading(
    route: ReaderRoute,
    book: NativeLaunchBookSummary | undefined,
    chapterIndex: number,
  ): void {
    if ((route !== 'reading' && route !== 'detail') || book === undefined || book.title.trim().length === 0) {
      if (this.lastShareKey.length > 0) {
        this.lastShareKey = '';
        ReaderKnockShareHost.setPayload(undefined);
        ReaderContinuationState.setActive(undefined);
      }
      return;
    }
    const normalizedChapter = chapterIndex >= 0 ? chapterIndex : undefined;
    const key = `${route}:${book.sourceId}:${book.bookId}:${normalizedChapter ?? -1}:${book.title}:${book.author}`;
    if (key === this.lastShareKey) return;
    this.lastShareKey = key;
    ReaderContinuationState.setActive({
      version: 1,
      sourceId: book.sourceId,
      bookId: book.bookId,
      chapterIndex: normalizedChapter,
      bookTitle: book.title,
      bookAuthor: book.author.trim().length > 0 ? book.author : undefined,
    });
    ReaderKnockShareHost.setPayload({
      title: book.title,
      subtitle: book.author.trim().length > 0 ? book.author : undefined,
      text: book.author.trim().length > 0 ? `《${book.title}》 · ${book.author}` : `《${book.title}》`,
    });
  }

  dispatchPending(port: NativeLaunchDispatchPort): void {
    if (!port.canDispatch()) return;
    const continuation = ReaderContinuationState.peekIncoming();
    if (continuation !== undefined) {
      if (!port.shelfReady()) return;
      const books = port.shelfBooks();
      const matched = books.find((item: ShelfBook): boolean =>
        item.sourceId === continuation.sourceId && item.bookId === continuation.bookId);
      if (matched !== undefined) {
        ReaderContinuationState.consumeIncoming();
        port.openShelfBook(matched, continuation.chapterIndex);
        return;
      }
      if (continuation.sourceId !== 'local') {
        ReaderContinuationState.consumeIncoming();
        port.openRemoteContinuation(continuation);
        return;
      }
      ReaderContinuationState.consumeIncoming();
      port.notifyContinuationUnavailable?.(continuation, 'localBookMissing');
    }
    const shortcut = ReaderAppShortcutHost.peek();
    if (shortcut === undefined) return;
    if (shortcut === 'search') {
      ReaderAppShortcutHost.consume();
      port.openSearch();
      return;
    }
    if (shortcut === 'importLocal') {
      ReaderAppShortcutHost.consume();
      port.openImport();
      return;
    }
    if (shortcut === 'continueReading') {
      if (!port.shelfReady()) return;
      const target = port.continueReadingBook();
      ReaderAppShortcutHost.consume();
      if (target !== undefined) {
        port.openShelfBook(target);
      }
    }
  }
}
