import { KeyedListRows, type KeyedListDiffOp } from './ReaderKeyedListDiff';

export function toArkUIDataOperations(ops: readonly KeyedListDiffOp[]): DataOperation[] {
  return ops.map((op: KeyedListDiffOp): DataOperation => {
    if (op.type === 'reload') return { type: DataOperationType.RELOAD };
    if (op.type === 'delete') return { type: DataOperationType.DELETE, index: op.index, count: op.count };
    if (op.type === 'move') return { type: DataOperationType.MOVE, index: { from: op.from, to: op.to } };
    if (op.type === 'add') {
      return op.keys !== undefined
        ? { type: DataOperationType.ADD, index: op.index, count: op.count, key: op.keys }
        : { type: DataOperationType.ADD, index: op.index, count: op.count };
    }
    return op.key !== undefined
      ? { type: DataOperationType.CHANGE, index: op.index, key: op.key }
      : { type: DataOperationType.CHANGE, index: op.index };
  });
}

export function notifyKeyedListDiff(listeners: readonly DataChangeListener[], ops: readonly KeyedListDiffOp[]): void {
  if (ops.length === 0 || listeners.length === 0) return;
  const operations = toArkUIDataOperations(ops);
  for (const listener of listeners.slice()) {
    listener.onDatasetChange(operations);
  }
}

export abstract class ReaderBaseDataSource<T> implements IDataSource {
  private listeners: DataChangeListener[] = [];

  abstract totalCount(): number;
  abstract getData(index: number): T;

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) {
      this.listeners.push(listener);
    }
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    const index = this.listeners.indexOf(listener);
    if (index >= 0) {
      this.listeners.splice(index, 1);
    }
  }

  protected hasListeners(): boolean {
    return this.listeners.length > 0;
  }

  protected notifyDiff(ops: readonly KeyedListDiffOp[]): void {
    notifyKeyedListDiff(this.listeners, ops);
  }

  protected notifyReload(): void {
    this.notifyDiff([{ type: 'reload' }]);
  }
}

export class ReaderArrayDataSource<T> extends ReaderBaseDataSource<T> {
  protected rows: T[] = [];

  private keyed?: KeyedListRows<T>;

  syncRows(rows: readonly T[], keyFn: (row: T) => string, changedFn: (old: T, next: T) => boolean): void {
    if (this.keyed === undefined) this.keyed = new KeyedListRows<T>();
    this.rows = this.keyed.sync(rows, keyFn, changedFn, (snapshot: T[], ops: KeyedListDiffOp[]): void => {
      this.rows = snapshot;
      this.notifyDiff(ops);
    });
  }

  renderKey(row: T): string {
    return this.keyed!.renderKey(row);
  }

  replaceRows(rows: T[]): void {
    this.keyed = undefined;
    this.rows = rows.slice();
    this.notifyReload();
  }

  totalCount(): number {
    return this.rows.length;
  }

  getData(index: number): T {
    return this.rows[index];
  }
}
