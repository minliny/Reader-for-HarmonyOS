import { type KeyedListDiffOp } from './ReaderKeyedListDiff';

export function toArkUIDataOperations(ops: readonly KeyedListDiffOp[]): DataOperation[] {
  return ops.map((op: KeyedListDiffOp): DataOperation => {
    if (op.type === 'reload') return { type: DataOperationType.RELOAD };
    if (op.type === 'delete') return { type: DataOperationType.DELETE, index: op.index, count: op.count };
    if (op.type === 'move') return { type: DataOperationType.MOVE, index: { from: op.from, to: op.to } };
    if (op.type === 'add') return { type: DataOperationType.ADD, index: op.index, count: op.count, key: op.keys };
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
