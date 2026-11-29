import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffKeyedList, type KeyedListDiffOp } from '../../entry/src/main/ets/ui/foundation/ReaderKeyedListDiff.ts';

function replayDiff(oldKeys: readonly string[], newKeys: readonly string[], ops: readonly KeyedListDiffOp[]): {
  keys: string[];
  changed: number[];
  reloaded: boolean;
} {
  if (ops.length === 1 && ops[0].type === 'reload') {
    return { keys: newKeys.slice(), changed: [], reloaded: true };
  }
  const current = oldKeys.slice();
  const changed: number[] = [];
  for (const op of ops) {
    if (op.type === 'reload') throw new Error('reload must be the sole operation');
    if (op.type === 'delete') {
      current.splice(op.index, op.count);
    } else if (op.type === 'move') {
      const [moved] = current.splice(op.from, 1);
      current.splice(op.to, 0, moved);
    } else if (op.type === 'add') {
      assert.equal(op.keys.length, op.count);
      current.splice(op.index, 0, ...op.keys);
    } else if (op.type === 'change') {
      changed.push(op.index);
    }
  }
  return { keys: current, changed, reloaded: false };
}

test('diffKeyedList handles empty, identical, and metadata-only change lists', () => {
  assert.deepEqual(diffKeyedList([], []), []);
  assert.deepEqual(diffKeyedList(['a', 'b', 'c'], ['a', 'b', 'c']), []);

  const changed = diffKeyedList(['a', 'b', 'c'], ['a', 'b', 'c'], new Set(['b', 'missing']));
  assert.deepEqual(changed, [{ type: 'change', index: 1 }]);
  assert.deepEqual(replayDiff(['a', 'b', 'c'], ['a', 'b', 'c'], changed), {
    keys: ['a', 'b', 'c'],
    changed: [1],
    reloaded: false,
  });
});

test('diffKeyedList promotes one item without reloading surviving items', () => {
  const oldKeys = ['a', 'b', 'c', 'd', 'e'];
  const newKeys = ['d', 'a', 'b', 'c', 'e'];
  const ops = diffKeyedList(oldKeys, newKeys);
  assert.equal(ops.some((op) => op.type === 'reload'), false);
  assert.equal(ops.filter((op) => op.type === 'move').length, 1);
  assert.deepEqual(replayDiff(oldKeys, newKeys, ops), {
    keys: newKeys,
    changed: [],
    reloaded: false,
  });
});

test('diffKeyedList emits minimal LIS moves for multi-item reorders with delete, add, and change', () => {
  const oldKeys = ['a', 'x1', 'b', 'c', 'y1', 'y2', 'd', 'e'];
  const newKeys = ['n0', 'd', 'a', 'n1', 'n2', 'c', 'b', 'e', 'n3'];
  const ops = diffKeyedList(oldKeys, newKeys, new Set(['c', 'n0']));
  assert.equal(ops.some((op) => op.type === 'reload'), false);
  const result = replayDiff(oldKeys, newKeys, ops);
  assert.deepEqual(result.keys, newKeys);
  assert.deepEqual(result.changed, [5]);
  assert.equal(result.reloaded, false);
});

test('diffKeyedList falls back to reload only on empty transitions, disjoint keys, or duplicates', () => {
  assert.deepEqual(diffKeyedList([], ['a']), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList(['a'], []), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList(['a', 'b'], ['c', 'd']), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList(['a', 'a'], ['a', 'b']), [{ type: 'reload' }]);
  assert.deepEqual(diffKeyedList(['a', 'b'], ['a', 'a']), [{ type: 'reload' }]);
});
