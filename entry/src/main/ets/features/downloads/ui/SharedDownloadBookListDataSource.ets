import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import type { DownloadBookView } from '../presentation/SharedDownloadProjection';

export interface DownloadBookListRowEntry {
  readonly key: string;
  readonly book: DownloadBookView;
  readonly signature: string;
}

/** Virtualized keyed DataSource for SharedDownloadBookList using batch onDatasetChange diffs. */
export class DownloadBookListDataSource implements IDataSource {
  private rows: DownloadBookListRowEntry[] = [];
  private listeners: DataChangeListener[] = [];

  totalCount(): number { return this.rows.length; }

  getData(index: number): DownloadBookListRowEntry { return this.rows[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
  }

  sync(
    books: readonly DownloadBookView[],
    managing: boolean,
    selectedKeys: ReadonlySet<string>,
    pausedChapters: ReadonlyMap<string, boolean>,
  ): void {
    const prevByKey = new Map<string, DownloadBookListRowEntry>();
    const oldKeys: string[] = [];
    for (const row of this.rows) {
      prevByKey.set(row.key, row);
      oldKeys.push(row.key);
    }

    const next: DownloadBookListRowEntry[] = [];
    const nextKeys: string[] = [];
    const changedKeys = new Set<string>();
    for (const book of books) {
      const selected = selectedKeys.has(book.key);
      const hasPaused = pausedChapters.get(book.key) === true;
      const signature = [
        book.key,
        book.title,
        book.author,
        book.sourceLabel,
        book.coverUrl ?? '',
        book.statusAction,
        book.stateLabel,
        book.downloadedChapters ?? -1,
        book.totalChapters ?? -1,
        book.bytes ?? -1,
        book.progressPercent,
        managing ? 1 : 0,
        selected ? 1 : 0,
        hasPaused ? 1 : 0,
      ].join('\u0000');
      next.push({ key: book.key, book, signature });
      nextKeys.push(book.key);
      const prev = prevByKey.get(book.key);
      if (prev !== undefined && prev.signature !== signature) {
        changedKeys.add(book.key);
      }
    }

    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys);
    if (ops.length === 0) return;
    this.rows = next;
    notifyKeyedListDiff(this.listeners, ops);
  }
}
