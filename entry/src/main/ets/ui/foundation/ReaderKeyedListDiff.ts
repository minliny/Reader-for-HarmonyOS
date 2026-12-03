export type KeyedListDiffOp =
  | { readonly type: 'reload' }
  | { readonly type: 'delete'; readonly index: number; readonly count: number }
  | { readonly type: 'move'; readonly from: number; readonly to: number }
  | { readonly type: 'add'; readonly index: number; readonly count: number; readonly keys: string[] }
  | { readonly type: 'change'; readonly index: number };

function longestIncreasingSubsequenceSet(values: readonly number[]): Set<number> {
  const n = values.length;
  if (n === 0) return new Set();
  const tailIndices: number[] = [];
  const prevIndex = new Array<number>(n).fill(-1);

  for (let i = 0; i < n; i++) {
    const val = values[i];
    let lo = 0;
    let hi = tailIndices.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tailIndices[mid]] < val) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prevIndex[i] = tailIndices[lo - 1];
    tailIndices[lo] = i;
  }

  const keep = new Set<number>();
  let curr = tailIndices.length > 0 ? tailIndices[tailIndices.length - 1] : -1;
  while (curr >= 0) {
    keep.add(curr);
    curr = prevIndex[curr];
  }
  return keep;
}

/**
 * Computes a minimal sequential LazyForEach diff (`delete` -> `move` -> `add` -> `change`)
 * to transform `oldKeys` into `newKeys`, falling back to `reload` when keys repeat,
 * transition between empty and non-empty, or share no surviving elements.
 */
export function diffKeyedList(
  oldKeys: readonly string[],
  newKeys: readonly string[],
  changedKeys?: ReadonlySet<string>,
): KeyedListDiffOp[] {
  if (oldKeys.length === 0 && newKeys.length === 0) return [];
  if (oldKeys.length === 0 || newKeys.length === 0) return [{ type: 'reload' }];

  if (newKeys.length >= oldKeys.length) {
    let prefixMatches = true;
    for (let i = 0; i < oldKeys.length; i++) {
      if (oldKeys[i] !== newKeys[i]) {
        prefixMatches = false;
        break;
      }
    }
    if (prefixMatches) {
      const seen = new Set<string>(oldKeys);
      if (seen.size === oldKeys.length) {
        let allUnique = true;
        for (let i = oldKeys.length; i < newKeys.length; i++) {
          const key = newKeys[i];
          if (seen.has(key)) {
            allUnique = false;
            break;
          }
          seen.add(key);
        }
        if (allUnique) {
          const fastOps: KeyedListDiffOp[] = [];
          if (newKeys.length > oldKeys.length) {
            fastOps.push({
              type: 'add',
              index: oldKeys.length,
              count: newKeys.length - oldKeys.length,
              keys: newKeys.slice(oldKeys.length),
            });
          }
          if (changedKeys !== undefined && changedKeys.size > 0) {
            for (let i = 0; i < oldKeys.length; i++) {
              if (changedKeys.has(oldKeys[i])) {
                fastOps.push({ type: 'change', index: i });
              }
            }
          }
          return fastOps;
        }
      }
    }
  }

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

  const ops: KeyedListDiffOp[] = [];
  const sim = oldKeys.slice();

  for (let i = sim.length - 1; i >= 0;) {
    if (newIndexByKey.has(sim[i])) {
      i--;
      continue;
    }
    const end = i;
    while (i >= 0 && !newIndexByKey.has(sim[i])) i--;
    const start = i + 1;
    const count = end - i;
    sim.splice(start, count);
    ops.push({ type: 'delete', index: start, count });
  }

  const survivingTargetPos = sim.map((key: string): number => newIndexByKey.get(key) as number);
  const lisPositions = longestIncreasingSubsequenceSet(survivingTargetPos);
  const stationary = new Set<string>();
  for (const pos of lisPositions) stationary.add(sim[pos]);

  const survivingInTargetOrder = newKeys.filter((key: string): boolean => oldIndexByKey.has(key));
  for (let i = 0; i < survivingInTargetOrder.length; i++) {
    const key = survivingInTargetOrder[i];
    if (stationary.has(key)) continue;
    const from = sim.indexOf(key);
    const anchor = i === 0 ? 0 : sim.indexOf(survivingInTargetOrder[i - 1]) + 1;
    const to = from < anchor ? anchor - 1 : anchor;
    if (from !== to) {
      sim.splice(from, 1);
      sim.splice(to, 0, key);
      ops.push({ type: 'move', from, to });
    }
  }

  for (let i = 0; i < newKeys.length;) {
    if (oldIndexByKey.has(newKeys[i])) {
      i++;
      continue;
    }
    const start = i;
    while (i < newKeys.length && !oldIndexByKey.has(newKeys[i])) i++;
    const inserted = newKeys.slice(start, i);
    sim.splice(start, 0, ...inserted);
    ops.push({ type: 'add', index: start, count: inserted.length, keys: inserted });
  }

  if (changedKeys !== undefined && changedKeys.size > 0) {
    for (let i = 0; i < newKeys.length; i++) {
      const key = newKeys[i];
      if (oldIndexByKey.has(key) && changedKeys.has(key)) {
        ops.push({ type: 'change', index: i });
      }
    }
  }

  return ops;
}
