import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';

export interface RssArticleListRow {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly showUnreadMarker: boolean;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly subscriptionId: string;
  readonly guid: string;
  readonly signature: string;
}

/** Virtualized keyed DataSource for RssPage article rows using batch onDatasetChange diffs. */
export class RssArticleListDataSource implements IDataSource {
  private rows: RssArticleListRow[] = [];
  private listeners: DataChangeListener[] = [];

  totalCount(): number { return this.rows.length; }

  getData(index: number): RssArticleListRow { return this.rows[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
  }

  sync(nextRows: readonly RssArticleListRow[]): void {
    const prevByKey = new Map<string, RssArticleListRow>();
    const oldKeys: string[] = [];
    for (const row of this.rows) {
      prevByKey.set(row.key, row);
      oldKeys.push(row.key);
    }

    const next: RssArticleListRow[] = [];
    const nextKeys: string[] = [];
    const changedKeys = new Set<string>();
    for (const row of nextRows) {
      next.push(row);
      nextKeys.push(row.key);
      const prev = prevByKey.get(row.key);
      if (prev !== undefined && prev.signature !== row.signature) {
        changedKeys.add(row.key);
      }
    }

    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys);
    if (ops.length === 0) return;
    this.rows = next;
    notifyKeyedListDiff(this.listeners, ops);
  }
}
