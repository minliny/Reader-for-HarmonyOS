import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import type { DownloadBookView } from '../presentation/SharedDownloadProjection';

export interface DownloadBookListRowEntry {
  readonly key: string;
  readonly renderKey: string;
  readonly book: DownloadBookView;
  readonly signature: string;
}

/** Virtualized keyed DataSource for SharedDownloadBookList using batch onDatasetChange diffs. */
export class DownloadBookListDataSource implements IDataSource {
  private rows: DownloadBookListRowEntry[] = [];
  private listeners: DataChangeListener[] = [];
  private revisions: Map<string, number> = new Map<string, number>();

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
    ownerGeneration: number = 0,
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
    const nextRevisions = new Map<string, number>();
    const renderKeys = new Map<string, string>();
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
        book.downloadError ?? '',
        book.downloadedChapters ?? -1,
        book.totalChapters ?? -1,
        book.bytes ?? -1,
        book.progressPercent,
        managing ? 1 : 0,
        selected ? 1 : 0,
        hasPaused ? 1 : 0,
        ownerGeneration,
      ].join('\u0000');
      const prev = prevByKey.get(book.key);
      const changed = prev !== undefined && prev.signature !== signature;
      if (changed) {
        changedKeys.add(book.key);
      }
      const revision = prev === undefined ? 0 : (changed ? (this.revisions.get(book.key) ?? 0) + 1 : (this.revisions.get(book.key) ?? 0));
      nextRevisions.set(book.key, revision);
      const renderKey = `${book.key}#${revision}`;
      renderKeys.set(book.key, renderKey);
      next.push({ key: book.key, renderKey, book, signature });
      nextKeys.push(book.key);
    }

    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys, renderKeys);
    if (ops.length === 0) return;
    this.revisions = nextRevisions;
    this.rows = next;
    notifyKeyedListDiff(this.listeners, ops);
  }
}
