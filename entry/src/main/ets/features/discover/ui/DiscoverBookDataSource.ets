import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import type { DiscoverBook } from '../application/DiscoverContracts';

export interface DiscoverBookRowEntry {
  readonly key: string;
  readonly renderKey: string;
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
  private revisions: Map<string, number> = new Map<string, number>();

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
    const nextRevisions = new Map<string, number>();
    const renderKeys = new Map<string, string>();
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
      const prev = prevByKey.get(key);
      const changed = prev !== undefined && prev.signature !== signature;
      if (changed) {
        changedKeys.add(key);
      }
      const revision = prev === undefined ? 0 : (changed ? (this.revisions.get(key) ?? 0) + 1 : (this.revisions.get(key) ?? 0));
      nextRevisions.set(key, revision);
      const renderKey = `${key}#${revision}`;
      renderKeys.set(key, renderKey);
      next.push({ key, renderKey, book, coverUrl, isFirst, isLast, signature });
      nextKeys.push(key);
    }

    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys, renderKeys);
    if (ops.length === 0) return;
    this.revisions = nextRevisions;
    this.rows = next;
    notifyKeyedListDiff(this.listeners, ops);
  }
}
