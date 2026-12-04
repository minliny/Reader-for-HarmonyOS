import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffKeyedList, type KeyedListDiffOp } from '../../entry/src/main/ets/ui/foundation/ReaderKeyedListDiff.ts';

function replayDiff(oldKeys: readonly string[], newKeys: readonly string[], ops: readonly KeyedListDiffOp[]): {
  keys: string[];
  changed: Array<{ index: number; key?: string }>;
  reloaded: boolean;
} {
  if (ops.length === 1 && ops[0].type === 'reload') {
    return { keys: newKeys.slice(), changed: [], reloaded: true };
  }
  const hasDelete = ops.some((op) => op.type === 'delete');
  const hasMove = ops.some((op) => op.type === 'move');
  const hasAdd = ops.some((op) => op.type === 'add');
  const hasChange = ops.some((op) => op.type === 'change');

  // ArkUI onDatasetChange batch contract: all indices reference `oldKeys` prior to mutation.
  // Only pure `change`, pure descending `delete`, single `move`, single contiguous `add`,
  // or tail `add` at oldKeys.length + `change` at < oldKeys.length are unambiguous under pre-mutation indexing.
  if (hasDelete && (hasMove || hasAdd || hasChange)) {
    throw new Error('delete combined with other op types cannot rely safely on pre-mutation indices');
  }
  if (hasMove && (ops.length !== 1)) {
    throw new Error('move must be a sole operation under pre-mutation indices');
  }
  const addOps = ops.filter((op) => op.type === 'add');
  if (addOps.length > 1) {
    throw new Error('multiple add ops violate unambiguous pre-mutation indexing');
  }
  if (addOps.length === 1 && hasChange && addOps[0].index !== oldKeys.length) {
    throw new Error('add + change requires tail append at oldKeys.length');
  }

  for (const op of ops) {
    if (op.type === 'reload') throw new Error('reload must be the sole operation');
    if (op.type === 'delete') {
      assert.ok(op.index >= 0 && op.count >= 1 && op.index + op.count <= oldKeys.length,
        `delete range [${op.index}, ${op.index + op.count}) out of oldKeys bounds (${oldKeys.length})`);
    } else if (op.type === 'move') {
      assert.ok(op.from >= 0 && op.from < oldKeys.length && op.to >= 0 && op.to < oldKeys.length,
        `move (${op.from} -> ${op.to}) out of oldKeys bounds (${oldKeys.length})`);
    } else if (op.type === 'add') {
      assert.equal(op.keys.length, op.count);
      assert.ok(op.index >= 0 && op.index <= oldKeys.length,
        `add index ${op.index} out of oldKeys bounds [0, ${oldKeys.length}]`);
    } else if (op.type === 'change') {
      assert.ok(op.index >= 0 && op.index < oldKeys.length,
        `change index ${op.index} out of oldKeys bounds (${oldKeys.length})`);
    }
  }

  // Validate descending disjoint delete ranges and apply against a copy of oldKeys
  const current = oldKeys.slice();
  const changed: Array<{ index: number; key?: string }> = [];
  let prevDeleteStart = oldKeys.length + 1;
  for (const op of ops) {
    if (op.type === 'delete') {
      assert.ok(op.index + op.count <= prevDeleteStart, 'delete ranges must be disjoint and ordered descending');
      prevDeleteStart = op.index;
      current.splice(op.index, op.count);
    } else if (op.type === 'move') {
      const [moved] = current.splice(op.from, 1);
      current.splice(op.to, 0, moved);
    } else if (op.type === 'add') {
      current.splice(op.index, 0, ...op.keys.map((k) => k.split('#')[0]));
    } else if (op.type === 'change') {
      changed.push({ index: op.index, key: op.key });
    }
  }
  return { keys: current, changed, reloaded: false };
}

test('diffKeyedList handles empty, identical, and metadata-only change lists with renderKeys', () => {
  assert.deepEqual(diffKeyedList([], []), []);
  assert.deepEqual(diffKeyedList(['a', 'b', 'c'], ['a', 'b', 'c']), []);

  const renderKeys = new Map([['a', 'a#0'], ['b', 'b#1'], ['c', 'c#0']]);
  const changed = diffKeyedList(['a', 'b', 'c'], ['a', 'b', 'c'], new Set(['b', 'missing']), renderKeys);
  assert.deepEqual(changed, [{ type: 'change', index: 1, key: 'b#1' }]);
  assert.deepEqual(replayDiff(['a', 'b', 'c'], ['a', 'b', 'c'], changed), {
    keys: ['a', 'b', 'c'],
    changed: [{ index: 1, key: 'b#1' }],
    reloaded: false,
  });
});

test('diffKeyedList promotes or demotes a single item without reloading surviving items', () => {
  const promote = diffKeyedList(['a', 'b', 'c', 'd', 'e'], ['d', 'a', 'b', 'c', 'e']);
  assert.deepEqual(promote, [{ type: 'move', from: 3, to: 0 }]);
  assert.deepEqual(replayDiff(['a', 'b', 'c', 'd', 'e'], ['d', 'a', 'b', 'c', 'e'], promote).keys,
    ['d', 'a', 'b', 'c', 'e']);

  const demote = diffKeyedList(['a', 'b', 'c', 'd', 'e'], ['a', 'c', 'd', 'b', 'e']);
  assert.deepEqual(demote, [{ type: 'move', from: 1, to: 3 }]);
  assert.deepEqual(replayDiff(['a', 'b', 'c', 'd', 'e'], ['a', 'c', 'd', 'b', 'e'], demote).keys,
    ['a', 'c', 'd', 'b', 'e']);
});

test('diffKeyedList emits pre-mutation add, tail-add + prefix-change, and descending pure deletes with renderKeys', () => {
  const renderKeys = new Map([['b', 'b#2'], ['n1', 'n1#0'], ['n2', 'n2#0']]);
  const tailAndChange = diffKeyedList(['a', 'b', 'c'], ['a', 'b', 'c', 'n1', 'n2'], new Set(['b']), renderKeys);
  assert.deepEqual(tailAndChange, [
    { type: 'add', index: 3, count: 2, keys: ['n1#0', 'n2#0'] },
    { type: 'change', index: 1, key: 'b#2' },
  ]);
  const tailResult = replayDiff(['a', 'b', 'c'], ['a', 'b', 'c', 'n1', 'n2'], tailAndChange);
  assert.deepEqual(tailResult.keys, ['a', 'b', 'c', 'n1', 'n2']);
  assert.deepEqual(tailResult.changed, [{ index: 1, key: 'b#2' }]);

  const prepend = diffKeyedList(['c', 'd'], ['a', 'b', 'c', 'd'], undefined, new Map([['a', 'a#0'], ['b', 'b#0']]));
  assert.deepEqual(prepend, [{ type: 'add', index: 0, count: 2, keys: ['a#0', 'b#0'] }]);
  assert.deepEqual(replayDiff(['c', 'd'], ['a', 'b', 'c', 'd'], prepend).keys, ['a', 'b', 'c', 'd']);

  const deleted = diffKeyedList(['a', 'x1', 'x2', 'b', 'y1', 'c'], ['a', 'b', 'c']);
  assert.deepEqual(deleted, [
    { type: 'delete', index: 4, count: 1 },
    { type: 'delete', index: 1, count: 2 },
  ]);
  assert.deepEqual(replayDiff(['a', 'x1', 'x2', 'b', 'y1', 'c'], ['a', 'b', 'c'], deleted).keys, ['a', 'b', 'c']);
});

test('diffKeyedList falls back to reload for mixed/disjoint ops so onDatasetChange never gets shifted indices', () => {
  assert.deepEqual(diffKeyedList(['B', 'D', 'F'], ['A', 'B', 'C', 'D', 'E', 'F'], new Set(['B'])), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList(['a', 'x1', 'b', 'c', 'y1', 'y2', 'd', 'e'],
    ['n0', 'd', 'a', 'n1', 'n2', 'c', 'b', 'e', 'n3'], new Set(['c', 'n0'])), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList([], ['a']), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList(['a'], []), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList(['a', 'b'], ['c', 'd']), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList(['a', 'a'], ['a', 'b']), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList(['a', 'b'], ['a', 'a']), [{ type: 'reload' }]);
});
