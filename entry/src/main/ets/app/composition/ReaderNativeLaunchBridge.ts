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
  readonly contentKind?: 'text' | 'manga' | 'audio';
}

export interface NativeLaunchDispatchPort {
  readonly canDispatch: () => boolean;
  readonly readingActive?: () => boolean;
  readonly requestReadingExit?: () => boolean;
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
  private exitRequestedIntent: string = '';
  private inFlightShortcutId: number | undefined = undefined;

  private readonly ownerToken: object = new Object();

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
    this.exitRequestedIntent = '';
    this.inFlightShortcutId = undefined;
    this.lastShareKey = '';
    ReaderKnockShareHost.setPayload(undefined, this.ownerToken);
    ReaderContinuationState.setActive(undefined, this.ownerToken);
  }

  syncActiveReading(
    route: ReaderRoute,
    book: NativeLaunchBookSummary | undefined,
    chapterIndex: number,
  ): void {
    if ((route !== 'reading' && route !== 'detail') || book === undefined || book.title.trim().length === 0) {
      if (this.lastShareKey.length > 0) {
        this.lastShareKey = '';
        ReaderKnockShareHost.setPayload(undefined, this.ownerToken);
        ReaderContinuationState.setActive(undefined, this.ownerToken);
      }
      return;
    }
    const normalizedChapter = chapterIndex >= 0 ? chapterIndex : undefined;
    const contentKind = book.contentKind === 'text' || book.contentKind === 'manga' || book.contentKind === 'audio'
      ? book.contentKind
      : undefined;
    const key = `${route}:${book.sourceId}:${book.bookId}:${normalizedChapter ?? -1}:${book.title}:${book.author}:${contentKind ?? ''}`;
    if (key === this.lastShareKey) return;
    this.lastShareKey = key;
    if (contentKind !== undefined) {
      ReaderContinuationState.setActive({
        version: 1,
        sourceId: book.sourceId,
        bookId: book.bookId,
        chapterIndex: normalizedChapter,
        bookTitle: book.title,
        bookAuthor: book.author.trim().length > 0 ? book.author : undefined,
        contentKind,
      }, this.ownerToken);
    } else {
      ReaderContinuationState.setActive({
        version: 1,
        sourceId: book.sourceId,
        bookId: book.bookId,
        chapterIndex: normalizedChapter,
        bookTitle: book.title,
        bookAuthor: book.author.trim().length > 0 ? book.author : undefined,
      }, this.ownerToken);
    }
    ReaderKnockShareHost.setPayload({
      title: book.title,
      subtitle: book.author.trim().length > 0 ? book.author : undefined,
      text: book.author.trim().length > 0 ? `《${book.title}》 · ${book.author}` : `《${book.title}》`,
    }, this.ownerToken);
  }

  clearExitRequest(): void {
    this.exitRequestedIntent = '';
  }

  dispatchPending(port: NativeLaunchDispatchPort): void {
    if (this.inFlightShortcutId !== undefined) return;
    const pendingShortcut = ReaderAppShortcutHost.peekIntent();
    const pendingContinuation = ReaderContinuationState.peekIncoming();
    if (port.readingActive?.() === true && (pendingShortcut !== undefined || pendingContinuation !== undefined)) {
      const intentKey = pendingShortcut !== undefined
        ? `shortcut:${pendingShortcut.id}:${pendingShortcut.action}`
        : `continuation:${pendingContinuation!.sourceId}:${pendingContinuation!.bookId}:${pendingContinuation!.chapterIndex ?? -1}`;
      if (this.exitRequestedIntent !== intentKey && port.requestReadingExit !== undefined) {
        this.exitRequestedIntent = intentKey;
        const accepted = port.requestReadingExit();
        if (!accepted) {
          // Exit was refused/cancelled; keep intent pending and allow retry without wedging.
          this.exitRequestedIntent = '';
        }
      }
      return;
    }
    this.exitRequestedIntent = '';
    if (!port.canDispatch()) return;

    // Iteratively dispatch up to one follow-up intent if a newer shortcut arrives synchronously mid-dispatch.
    let followUpAllowed = true;
    while (true) {
      const shortcut = ReaderAppShortcutHost.peekIntent();
      if (shortcut === undefined) break;
      if (shortcut.action === 'continueReading' && !port.shelfReady()) return;
      const previous = ReaderContinuationState.peekIncoming();
      let admitted = false;
      let settledWithoutTarget = false;
      let threw = false;
      this.inFlightShortcutId = shortcut.id;
      try {
        if (shortcut.action === 'search') admitted = port.openSearch();
        else if (shortcut.action === 'importLocal') admitted = port.openImport();
        else {
          const target = port.continueReadingBook();
          if (target !== undefined) admitted = port.openShelfBook(target);
          else settledWithoutTarget = true;
        }
      } catch (error) {
        threw = true;
        throw error;
      } finally {
        this.inFlightShortcutId = undefined;
      }
      if (admitted || settledWithoutTarget) {
        // Consume strictly the exact intent id we just dispatched; never wipe a newer same-name intent.
        ReaderAppShortcutHost.consumeIf(shortcut.id);
      }
      if (admitted) {
        // Only an accepted launcher action supersedes the handoff it replaced.
        if (ReaderContinuationState.peekIncoming() === previous) ReaderContinuationState.consumeIncoming();
        if (this.continuationLookup?.payload === previous) this.continuationLookup = undefined;
      }
      const nextShortcut = ReaderAppShortcutHost.peekIntent();
      if (!threw && followUpAllowed && nextShortcut !== undefined && nextShortcut.id !== shortcut.id && port.canDispatch()) {
        followUpAllowed = false;
        continue;
      }
      if (admitted) return;
      if (!port.canDispatch()) return;
      break;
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
