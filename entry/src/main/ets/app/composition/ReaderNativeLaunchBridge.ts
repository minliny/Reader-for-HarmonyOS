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
  readonly loadShelfBook: (sourceId: string, bookId: string, current: () => boolean) => Promise<ShelfBook | undefined>;
  readonly continueReadingBook: () => ShelfBook | undefined;
  readonly openSearch: () => boolean;
  readonly openImport: () => boolean;
  readonly openShelfBook: (book: ShelfBook, chapterIndex?: number) => boolean;
  readonly openRemoteContinuation: (payload: ReaderContinuationPayload) => boolean;
  readonly notifyContinuationUnavailable?: (payload: ReaderContinuationPayload,
    reason: 'localBookMissing' | 'retryableFailure') => void;
}

interface NativeContinuationLookup {
  readonly payload: ReaderContinuationPayload;
}

/** Coordinates desktop shortcuts, cross-device continuation, and knock-to-share payload state. */
export class ReaderNativeLaunchBridge {
  private unsubShortcut: (() => void) | undefined = undefined;
  private unsubContinuation: (() => void) | undefined = undefined;
  private lastShareKey: string = '';
  private continuationLookup: NativeContinuationLookup | undefined;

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
    this.continuationLookup = undefined;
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
    const shortcut = ReaderAppShortcutHost.peek();
    if (shortcut !== undefined) {
      if (shortcut === 'continueReading' && !port.shelfReady()) return;
      const previous = ReaderContinuationState.peekIncoming();
      ReaderAppShortcutHost.consume();
      let admitted = false;
      if (shortcut === 'search') admitted = port.openSearch();
      else if (shortcut === 'importLocal') admitted = port.openImport();
      else {
        const target = port.continueReadingBook();
        if (target !== undefined) admitted = port.openShelfBook(target);
      }
      if (admitted) {
        // Only an accepted launcher action supersedes the handoff it replaced.
        if (ReaderContinuationState.peekIncoming() === previous) ReaderContinuationState.consumeIncoming();
        if (this.continuationLookup?.payload === previous) this.continuationLookup = undefined;
        return;
      }
      if (!port.canDispatch()) return;
    }
    const continuation = ReaderContinuationState.peekIncoming();
    if (continuation === undefined || !port.shelfReady() || this.continuationLookup?.payload === continuation) return;
    const lookup: NativeContinuationLookup = { payload: continuation };
    this.continuationLookup = lookup;
    void this.resolveContinuation(port, lookup);
  }

  private async resolveContinuation(port: NativeLaunchDispatchPort, lookup: NativeContinuationLookup): Promise<void> {
    const continuation = lookup.payload;
    const ownsIntent = (): boolean => this.continuationLookup === lookup &&
      ReaderContinuationState.peekIncoming() === continuation;
    const current = (): boolean => ownsIntent() && port.canDispatch();
    try {
      const visible = port.shelfBooks().find((item: ShelfBook): boolean =>
        item.sourceId === continuation.sourceId && item.bookId === continuation.bookId);
      const matched = visible ?? await port.loadShelfBook(continuation.sourceId, continuation.bookId, current);
      if (!current()) return;
      if (matched === undefined && continuation.sourceId === 'local') {
        port.notifyContinuationUnavailable?.(continuation, 'localBookMissing');
        if (ownsIntent()) ReaderContinuationState.consumeIncoming();
        return;
      }
      const admitted = matched === undefined ? port.openRemoteContinuation(continuation) :
        port.openShelfBook(matched, continuation.chapterIndex);
      if (!ownsIntent()) return;
      if (admitted) ReaderContinuationState.consumeIncoming();
      else port.notifyContinuationUnavailable?.(continuation, 'retryableFailure');
    } catch (error) {
      // Keep a failed handoff available to retry. Retired lookups are silent.
      if (current() && !(error instanceof Error && error.message === 'BOOKSHELF_READ_RETIRED')) {
        port.notifyContinuationUnavailable?.(continuation, 'retryableFailure');
      }
    } finally {
      if (this.continuationLookup === lookup) this.continuationLookup = undefined;
    }
  }
}
