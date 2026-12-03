import { type BookSource } from '../../../common/SourceContracts';
import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';

function sourceListItemSignature(source: BookSource): string {
  return `${source.name}-${source.baseUrl}-${source.group ?? ''}-${source.category}-` +
    `${source.loginUrl ?? ''}-${source.sourceVersion ?? ''}-${source.enabled}-${source.checkState ?? 'unchecked'}-` +
    `${source.checkMessage ?? ''}-${source.loginState ?? 'unknown'}-${source.checkReports?.[0]?.report.traceId ?? ''}`;
}

export class SourceListDataSource implements IDataSource {
  private items: BookSource[] = [];
  private listeners: DataChangeListener[] = [];

  totalCount(): number {
    return this.items.length;
  }

  getData(index: number): BookSource {
    return this.items[index];
  }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (this.listeners.indexOf(listener) < 0) {
      this.listeners.push(listener);
    }
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    const index = this.listeners.indexOf(listener);
    if (index >= 0) {
      this.listeners.splice(index, 1);
    }
  }

  replace(items: BookSource[]): void {
    const previous = this.items;
    const oldKeys = previous.map((source: BookSource): string => source.sourceId);
    const prevByKey = new Map<string, BookSource>();
    for (const source of previous) prevByKey.set(source.sourceId, source);
    const nextKeys: string[] = [];
    const changedKeys = new Set<string>();
    for (const item of items) {
      nextKeys.push(item.sourceId);
      const prev = prevByKey.get(item.sourceId);
      if (prev !== undefined && prev !== item && sourceListItemSignature(prev) !== sourceListItemSignature(item)) {
        changedKeys.add(item.sourceId);
      }
    }
    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys);
    this.items = items;
    notifyKeyedListDiff(this.listeners, ops);
  }

  changeIndices(indices: readonly number[]): void {
    if (this.items.length === 0 || indices.length === 0 || this.listeners.length === 0) return;
    const operations: DataOperation[] = [];
    const seen = new Set<number>();
    for (const index of indices) {
      if (index >= 0 && index < this.items.length && !seen.has(index)) {
        seen.add(index);
        operations.push({ type: DataOperationType.CHANGE, index });
      }
    }
    if (operations.length === 0) return;
    for (const listener of this.listeners) {
      listener.onDatasetChange(operations);
    }
  }

  changeAll(): void {
    if (this.items.length === 0 || this.listeners.length === 0) return;
    const operations: DataOperation[] = [];
    for (let index = 0; index < this.items.length; index += 1) {
      operations.push({ type: DataOperationType.CHANGE, index });
    }
    for (const listener of this.listeners) {
      listener.onDatasetChange(operations);
    }
  }

  change(index: number): void {
    if (index < 0 || index >= this.items.length) return;
    for (const listener of this.listeners) {
      listener.onDataChange(index);
    }
  }
}
