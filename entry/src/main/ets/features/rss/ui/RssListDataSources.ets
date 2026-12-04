import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';

export interface RssArticleListRowInput {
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

export interface RssArticleListRow extends RssArticleListRowInput {
  readonly renderKey: string;
}

/** Virtualized keyed DataSource for RssPage article rows using batch onDatasetChange diffs. */
export class RssArticleListDataSource implements IDataSource {
  private rows: RssArticleListRow[] = [];
  private listeners: DataChangeListener[] = [];
  private revisions: Map<string, number> = new Map<string, number>();

  totalCount(): number { return this.rows.length; }

  getData(index: number): RssArticleListRow { return this.rows[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
  }

  sync(nextRows: readonly RssArticleListRowInput[]): void {
    const prevByKey = new Map<string, RssArticleListRow>();
    const oldKeys: string[] = [];
    for (const row of this.rows) {
      prevByKey.set(row.key, row);
      oldKeys.push(row.key);
    }

    const next: RssArticleListRow[] = [];
    const nextKeys: string[] = [];
    const changedKeys = new Set<string>();
    const nextRevisions = new Map<string, number>();
    const renderKeys = new Map<string, string>();
    for (const row of nextRows) {
      const prev = prevByKey.get(row.key);
      const changed = prev !== undefined && prev.signature !== row.signature;
      if (changed) {
        changedKeys.add(row.key);
      }
      const revision = prev === undefined ? 0 : (changed ? (this.revisions.get(row.key) ?? 0) + 1 : (this.revisions.get(row.key) ?? 0));
      nextRevisions.set(row.key, revision);
      const renderKey = `${row.key}#${revision}`;
      renderKeys.set(row.key, renderKey);
      next.push({
        key: row.key,
        renderKey,
        title: row.title,
        subtitle: row.subtitle,
        description: row.description,
        showUnreadMarker: row.showUnreadMarker,
        isFirst: row.isFirst,
        isLast: row.isLast,
        subscriptionId: row.subscriptionId,
        guid: row.guid,
        signature: row.signature,
      });
      nextKeys.push(row.key);
    }

    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys, renderKeys);
    if (ops.length === 0) return;
    this.revisions = nextRevisions;
    this.rows = next;
    notifyKeyedListDiff(this.listeners, ops);
  }
}
