export type KeyedListDiffOp =
  | { readonly type: 'reload' }
  | { readonly type: 'delete'; readonly index: number; readonly count: number }
  | { readonly type: 'move'; readonly from: number; readonly to: number }
  | { readonly type: 'add'; readonly index: number; readonly count: number; readonly keys?: string[] }
  | { readonly type: 'change'; readonly index: number; readonly key?: string };

function isStrictlyIncreasing(values: readonly number[]): boolean {
  for (let i = 1; i < values.length; i++) {
    if (values[i] <= values[i - 1]) return false;
  }
  return true;
}

function renderKeyOf(stableKey: string, renderKeys?: ReadonlyMap<string, string>): string {
  return renderKeys?.get(stableKey) ?? stableKey;
}

function buildChangeOp(index: number, stableKey: string, renderKeys?: ReadonlyMap<string, string>): KeyedListDiffOp {
  const renderKey = renderKeys?.get(stableKey);
  return renderKey !== undefined
    ? { type: 'change', index, key: renderKey }
    : { type: 'change', index };
}

function detectSingleMove(oldKeys: readonly string[], newKeys: readonly string[]): { from: number; to: number } | undefined {
  const n = oldKeys.length;
  if (n !== newKeys.length || n < 2) return undefined;
  let left = 0;
  while (left < n && oldKeys[left] === newKeys[left]) left++;
  if (left === n) return undefined;
  let right = n - 1;
  while (right > left && oldKeys[right] === newKeys[right]) right--;
  if (left === right) return undefined;

  // Candidate 1: element moved forward from `left` to `right`
  if (oldKeys[left] === newKeys[right]) {
    let shiftedMatches = true;
    for (let i = left; i < right; i++) {
      if (oldKeys[i + 1] !== newKeys[i]) {
        shiftedMatches = false;
        break;
      }
    }
    if (shiftedMatches) return { from: left, to: right };
  }

  // Candidate 2: element moved backward from `right` to `left`
  if (oldKeys[right] === newKeys[left]) {
    let shiftedMatches = true;
    for (let i = left; i < right; i++) {
      if (oldKeys[i] !== newKeys[i + 1]) {
        shiftedMatches = false;
        break;
      }
    }
    if (shiftedMatches) return { from: right, to: left };
  }

  return undefined;
}

/**
 * Computes LazyForEach batch `onDatasetChange` diff ops whose indices strictly reference
 * `oldKeys` prior to mutation. Only safe pre-mutation batches are emitted incrementally
 * (pure `change`, tail `add` + prefix `change`, single contiguous `add`, pure descending
 * `delete` ranges, or pure single `move`); mixed or multi-reorder transitions fall back to `reload`.
 */
export function diffKeyedList(
  oldKeys: readonly string[],
  newKeys: readonly string[],
  changedKeys?: ReadonlySet<string>,
  renderKeys?: ReadonlyMap<string, string>,
): KeyedListDiffOp[] {
  if (oldKeys.length === 0 && newKeys.length === 0) return [];
  if (oldKeys.length === 0 || newKeys.length === 0) return [{ type: 'reload' }];

  const oldIndexByKey = new Map<string, number>();
  for (let i = 0; i < oldKeys.length; i++) {
    if (oldIndexByKey.has(oldKeys[i])) return [{ type: 'reload' }];
    oldIndexByKey.set(oldKeys[i], i);
  }

  const newIndexByKey = new Map<string, number>();
  let overlap = 0;
  for (let i = 0; i < newKeys.length; i++) {
    const key = newKeys[i];
    if (newIndexByKey.has(key)) return [{ type: 'reload' }];
    newIndexByKey.set(key, i);
    if (oldIndexByKey.has(key)) overlap++;
  }
  if (overlap === 0) return [{ type: 'reload' }];

  const hasChanges = changedKeys !== undefined && changedKeys.size > 0;

  // Case A: identical length & order -> pure `change`
  if (oldKeys.length === newKeys.length && overlap === oldKeys.length) {
    let identicalOrder = true;
    for (let i = 0; i < oldKeys.length; i++) {
      if (oldKeys[i] !== newKeys[i]) {
        identicalOrder = false;
        break;
      }
    }
    if (identicalOrder) {
      if (!hasChanges) return [];
      const ops: KeyedListDiffOp[] = [];
      for (let i = 0; i < oldKeys.length; i++) {
        const key = oldKeys[i];
        if (changedKeys.has(key)) ops.push(buildChangeOp(i, key, renderKeys));
      }
      return ops;
    }

    // Case E: pure single `move` (no metadata changes)
    if (!hasChanges) {
      const singleMove = detectSingleMove(oldKeys, newKeys);
      if (singleMove !== undefined) return [{ type: 'move', from: singleMove.from, to: singleMove.to }];
    }
    return [{ type: 'reload' }];
  }

  // Case B & C: additions only (all `oldKeys` survive in exact relative order)
  if (newKeys.length > oldKeys.length && overlap === oldKeys.length) {
    let prefixMatches = true;
    for (let i = 0; i < oldKeys.length; i++) {
      if (oldKeys[i] !== newKeys[i]) {
        prefixMatches = false;
        break;
      }
    }
    if (prefixMatches) {
      const addedKeys = newKeys.slice(oldKeys.length).map((key: string): string => renderKeyOf(key, renderKeys));
      const ops: KeyedListDiffOp[] = [
        { type: 'add', index: oldKeys.length, count: addedKeys.length, keys: addedKeys },
      ];
      if (hasChanges) {
        for (let i = 0; i < oldKeys.length; i++) {
          const key = oldKeys[i];
          if (changedKeys.has(key)) ops.push(buildChangeOp(i, key, renderKeys));
        }
      }
      return ops;
    }

    if (!hasChanges) {
      const oldNewPositions = oldKeys.map((key: string): number => newIndexByKey.get(key) as number);
      if (isStrictlyIncreasing(oldNewPositions)) {
        // Count contiguous inserted blocks inside `newKeys`
        let addStart = -1;
        let addEnd = -1;
        let blockCount = 0;
        for (let i = 0; i < newKeys.length;) {
          if (oldIndexByKey.has(newKeys[i])) {
            i++;
            continue;
          }
          blockCount++;
          if (blockCount > 1) return [{ type: 'reload' }];
          addStart = i;
          while (i < newKeys.length && !oldIndexByKey.has(newKeys[i])) i++;
          addEnd = i;
        }
        if (blockCount === 1 && addStart >= 0 && addStart <= oldKeys.length) {
          const addedKeys = newKeys.slice(addStart, addEnd).map((key: string): string => renderKeyOf(key, renderKeys));
          return [{ type: 'add', index: addStart, count: addedKeys.length, keys: addedKeys }];
        }
      }
    }
    return [{ type: 'reload' }];
  }

  // Case D: deletions only (all `newKeys` come from `oldKeys` in exact relative order, no surviving changes)
  if (newKeys.length < oldKeys.length && overlap === newKeys.length && !hasChanges) {
    const newOldPositions = newKeys.map((key: string): number => oldIndexByKey.get(key) as number);
    if (isStrictlyIncreasing(newOldPositions)) {
      const ops: KeyedListDiffOp[] = [];
      for (let i = oldKeys.length - 1; i >= 0;) {
        if (newIndexByKey.has(oldKeys[i])) {
          i--;
          continue;
        }
        const end = i;
        while (i >= 0 && !newIndexByKey.has(oldKeys[i])) i--;
        const start = i + 1;
        ops.push({ type: 'delete', index: start, count: end - i });
      }
      return ops;
    }
  }

  return [{ type: 'reload' }];
}

// Each notification is indexed against its own pre-mutation snapshot. Plan the
// entire transition first, so a broad reorder never publishes a partial diff.
const MAX_STRUCTURAL_BATCHES = 8;

interface StructuralBatch {
  ids: string[];
  ops: KeyedListDiffOp[];
}

function splitStructuralDiff(old: string[], keys: string[], renders: Map<string, string>): StructuralBatch[] {
  const oldIds = new Set<string>(old);
  if (oldIds.size !== old.length || renders.size !== keys.length || old.length === 0) return [];
  if (keys.length === 0) return [{ ids: [], ops: [{ type: 'delete', index: 0, count: old.length }] }];
  let current = old.filter((id: string): boolean => renders.has(id));
  if (current.length === 0) return [];
  const batches: StructuralBatch[] = [];
  if (old.length !== current.length) {
    batches.push({ ids: current.slice(), ops: diffKeyedList(old, current) });
  }
  const retained = keys.filter((id: string): boolean => oldIds.has(id));
  const move = detectSingleMove(current, retained);
  if (move !== undefined) {
    current.splice(move.to, 0, current.splice(move.from, 1)[0]);
    batches.push({ ids: current.slice(), ops: [{ type: 'move', from: move.from, to: move.to }] });
  }
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] === current[i]) continue;
    if (batches.length >= MAX_STRUCTURAL_BATCHES) return [];
    if (oldIds.has(keys[i])) {
      const from = current.indexOf(keys[i], i + 1);
      current.splice(i, 0, current.splice(from, 1)[0]);
      batches.push({ ids: current.slice(), ops: [{ type: 'move', from, to: i }] });
    } else {
      let end = i + 1;
      while (end < keys.length && !oldIds.has(keys[end])) end++;
      const added = keys.slice(i, end);
      const renderKeys = added.map((id: string): string => renders.get(id)!);
      current = current.slice(0, i).concat(added, current.slice(i));
      batches.push({ ids: current.slice(), ops: [{ type: 'add', index: i, count: added.length, keys: renderKeys }] });
      i = end - 1;
    }
  }
  return batches;
}

type PublishRows<T> = (rows: T[], ops: KeyedListDiffOp[]) => void;

/** Stable IDs determine position. Only a changed row gets a new LazyForEach render key.
 * Supply immutable row snapshots, including external inputs that affect a cached cell. */
export class KeyedListRows<T> {
  private keys: string[] = [];
  private byId: Map<string, T> = new Map<string, T>();
  private renderKeys: Map<string, string> = new Map<string, string>();
  private keyOf?: (row: T) => string;
  private revision: number = 0;

  renderKey(row: T): string {
    const id = this.keyOf!(row);
    return this.renderKeys.get(id) ?? id;
  }

  sync(input: readonly T[], keyFn: (row: T) => string, changedFn: (old: T, next: T) => boolean,
    publish: PublishRows<T>): T[] {
    const rows = input.slice();
    const keys: string[] = [];
    const next = new Map<string, T>();
    const changed = new Set<string>();
    const renders = new Map<string, string>();
    for (const row of rows) {
      const id = keyFn(row);
      keys.push(id);
      next.set(id, row);
      const old = this.byId.get(id);
      if (old !== undefined && changedFn(old, row)) changed.add(id);
      const retained = changed.has(id) ? undefined : this.renderKeys.get(id);
      renders.set(id, retained ?? `${id}#${++this.revision}`);
    }
    let ops = diffKeyedList(this.keys, keys, changed, renders);
    this.keyOf = keyFn;
    if (ops[0]?.type === 'reload') {
      const batches = splitStructuralDiff(this.keys, keys, renders);
      if (batches.length > 0) {
        // Keep surviving cells and their original render keys until the final CHANGE batch.
        for (const batch of batches) {
          const snapshot = batch.ids.map((id: string): T => {
            if (this.byId.has(id)) return this.byId.get(id)!;
            this.renderKeys.set(id, renders.get(id)!);
            return next.get(id)!;
          });
          publish(snapshot, batch.ops);
        }
        ops = changed.size === 0 ? [] : diffKeyedList(keys, keys, changed, renders);
      }
    }
    this.keys = keys;
    this.byId = next;
    this.renderKeys = renders;
    if (ops.length > 0) publish(rows, ops);
    return rows;
  }
}

export interface IndexedListRow<T> {
  id: string;
  value: T;
  index: number;
}

/** For feeds without a unique record ID, count occurrences within each identity only. */
export function indexedListRows<T>(values: readonly T[], identity: (value: T) => string): IndexedListRow<T>[] {
  const counts = new Map<string, number>();
  return values.map((value: T, index: number): IndexedListRow<T> => {
    const key = identity(value);
    const occurrence = counts.get(key) ?? 0;
    counts.set(key, occurrence + 1);
    return { id: `${key}#${occurrence}`, value, index };
  });
}
