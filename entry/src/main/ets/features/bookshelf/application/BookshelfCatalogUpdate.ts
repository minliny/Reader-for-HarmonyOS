import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { RemoteReadingSession } from '../../reading/application/RemoteReadingFlowGateway';

export interface BookshelfCatalogIdentity {
  readonly sourceId: string;
  readonly bookId: string;
}

export function bookshelfCatalogBookKey(book: BookshelfCatalogIdentity): string {
  return JSON.stringify([book.sourceId, book.bookId]);
}

export function isBookshelfBookEligibleForCatalogUpdate(
  book: ShelfBook,
  automatic: boolean,
  intervalMs: number,
  nowMs: number,
  failedCheckAt?: ReadonlyMap<string, number>,
): boolean {
  if (book.sourceId === 'local') return false;
  if (!automatic) return true;
  if (book.lastCheckAt !== undefined && nowMs - book.lastCheckAt * 1000 < intervalMs) return false;
  if (failedCheckAt !== undefined) {
    const failedAt = failedCheckAt.get(bookshelfCatalogBookKey(book));
    if (failedAt !== undefined && nowMs - failedAt < intervalMs) return false;
  }
  return true;
}

export interface BookshelfCatalogProgress {
  total: number;
  attempted: number;
  succeeded: number;
  failed: number;
  preparationFailed: number;
  cancelled: boolean;
}

export type BookshelfCatalogBookOutcome = 'succeeded' | 'failed';

/** Domain-local sweep; the existing BookshelfHost owns creation and scans.
 * An exact Runtime/operation predicate is supplied once, never reacquired.
 * Generic source scheduling/acquisition remains the existing Coordinator. */
export class BookshelfCatalogUpdate {
  private readonly owner: ReaderRuntimeOwner;
  private readonly now: () => number;

  constructor(owner: ReaderRuntimeOwner, now: () => number = Date.now) {
    this.owner = owner;
    this.now = now;
  }

  async run(
    books: ShelfBook[],
    automatic: boolean,
    intervalMs: number,
    current: () => boolean,
    prefetch: (session: RemoteReadingSession, current: () => boolean) => Promise<void>,
    emit: (progress: BookshelfCatalogProgress) => void,
    failedCheckAt?: ReadonlyMap<string, number>,
    onBookOutcome?: (book: ShelfBook, outcome: BookshelfCatalogBookOutcome) => void,
  ): Promise<BookshelfCatalogProgress> {
    const nowMs = this.now();
    const targets = books.filter((book: ShelfBook): boolean =>
      isBookshelfBookEligibleForCatalogUpdate(book, automatic, intervalMs, nowMs, failedCheckAt));
    const progress: BookshelfCatalogProgress = { total: targets.length, attempted: 0, succeeded: 0,
      failed: 0, preparationFailed: 0, cancelled: false };
    if (!current()) { progress.cancelled = true; return progress; }
    try { emit({ ...progress }); } catch (_error) { /* Presentation cannot erase accepted catalog facts. */ }
    if (targets.length === 0) return progress;
    // Two sliding worker lanes prevent one slow or timed-out source from blocking the other lane.
    let next = 0;
    const concurrency = Math.min(2, targets.length);
    const worker = async (): Promise<void> => {
      while (next < targets.length) {
        if (!current()) { progress.cancelled = true; return; }
        const book = targets[next++];
        if (book === undefined) return;
        const outcome = await this.one(book, automatic, current, prefetch, onBookOutcome);
        progress.attempted += outcome.attempted;
        progress.succeeded += outcome.succeeded;
        progress.failed += outcome.failed;
        progress.preparationFailed += outcome.preparationFailed;
        progress.cancelled = progress.cancelled || outcome.cancelled;
        if (!current()) { progress.cancelled = true; return; }
        try { emit({ ...progress }); } catch (_error) { /* Presentation cannot erase accepted catalog facts. */ }
      }
    };
    const workers: Promise<void>[] = [];
    for (let index = 0; index < concurrency; index += 1) workers.push(worker());
    await Promise.all(workers);
    return progress;
  }

  private async one(
    book: ShelfBook,
    automatic: boolean,
    current: () => boolean,
    prefetch: (session: RemoteReadingSession, current: () => boolean) => Promise<void>,
    onBookOutcome?: (book: ShelfBook, outcome: BookshelfCatalogBookOutcome) => void,
  ): Promise<BookshelfCatalogProgress> {
    const result: BookshelfCatalogProgress = { total: 1, attempted: 0, succeeded: 0,
      failed: 0, preparationFailed: 0, cancelled: false };
    if (!current()) { result.cancelled = true; return result; }
    result.attempted = 1;
    try {
      const session = await this.owner.bookAcquisitions().acquireBook({ sourceId: book.sourceId, bookId: book.bookId,
        detailUrl: book.bookId, title: book.title, author: book.author, coverUrl: book.coverUrl,
        intro: book.intro, lastChapter: book.lastChapter },
        { forceRefresh: true, isCurrent: current, canDispatch: current }, automatic ? 'background' : 'foreground');
      // Acquired fresh catalog and optional body preparation are two facts.
      result.succeeded = 1;
      if (current()) {
        try { onBookOutcome?.(book, 'succeeded'); } catch (_error) { /* Outcome observer is UI-side; its failure must not change the recorded success. */ }
      }
      if (!current()) { result.cancelled = true; return result; }
      if (!automatic) {
        try { await prefetch(session, current); }
        catch (_error) { if (current()) result.preparationFailed = 1; }
      }
      if (!current()) result.cancelled = true;
    } catch (_error) {
      if (current()) {
        result.failed = 1;
        try { onBookOutcome?.(book, 'failed'); } catch (_callbackError) { /* Outcome observer is UI-side; its failure must not change the recorded failure. */ }
      } else {
        result.cancelled = true;
      }
    }
    return result;
  }
}
