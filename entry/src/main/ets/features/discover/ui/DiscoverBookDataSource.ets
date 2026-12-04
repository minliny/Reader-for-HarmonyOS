import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import type { DiscoverBook } from '../application/DiscoverContracts';

export interface DiscoverBookRowEntry {
  readonly key: string;
  readonly book: DiscoverBook;
  readonly coverUrl: string;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly signature: string;
}

/** Virtualized keyed DataSource for DiscoverPage book rows using batch onDatasetChange diffs. */
export class DiscoverBookDataSource implements IDataSource {
  private rows: DiscoverBookRowEntry[] = [];
  private listeners: DataChangeListener[] = [];

  totalCount(): number { return this.rows.length; }

  getData(index: number): DiscoverBookRowEntry { return this.rows[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
  }

  sync(books: readonly DiscoverBook[], failedCovers: ReadonlySet<string>, generation: number): void {
    const prevByKey = new Map<string, DiscoverBookRowEntry>();
    const oldKeys: string[] = [];
    for (const row of this.rows) {
      prevByKey.set(row.key, row);
      oldKeys.push(row.key);
    }

    const next: DiscoverBookRowEntry[] = [];
    const nextKeys: string[] = [];
    const changedKeys = new Set<string>();
    const lastIndex = books.length - 1;
    for (let index = 0; index < books.length; index += 1) {
      const book = books[index];
      const key = JSON.stringify([book.sourceId, book.bookId]);
      const rawUrl = book.coverUrl.trim();
      const coverUrl = failedCovers.has(rawUrl) ? '' : rawUrl;
      const isFirst = index === 0;
      const isLast = index === lastIndex;
      const signature = [
        key,
        book.name,
        book.author,
        book.intro,
        book.category,
        coverUrl,
        isFirst ? 1 : 0,
        isLast ? 1 : 0,
        generation,
      ].join('\u0000');
      next.push({ key, book, coverUrl, isFirst, isLast, signature });
      nextKeys.push(key);
      const prev = prevByKey.get(key);
      if (prev !== undefined && prev.signature !== signature) {
        changedKeys.add(key);
      }
    }

    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys);
    if (ops.length === 0) return;
    this.rows = next;
    notifyKeyedListDiff(this.listeners, ops);
  }
}
