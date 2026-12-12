import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffKeyedList, indexedListRows, KeyedListRows, type KeyedListDiffOp } from '../../entry/src/main/ets/ui/foundation/ReaderKeyedListDiff.ts';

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

type Row = { id: string; title: string };

function rowSequence() {
  const rows = new KeyedListRows<Row>();
  const events: KeyedListDiffOp[][] = [];
  let painted: string[] = [];
  const publish = (next: Row[], ops: KeyedListDiffOp[]) => {
    const keys = next.map(row => rows.renderKey(row));
    if (ops[0]?.type === 'reload') {
      painted = keys;
    } else {
      for (const op of ops) {
        if (op.type === 'add') painted.splice(op.index, 0, ...op.keys!);
        if (op.type === 'delete') painted.splice(op.index, op.count);
        if (op.type === 'move') painted.splice(op.to, 0, painted.splice(op.from, 1)[0]);
        if (op.type === 'change') painted[op.index] = op.key!;
      }
      assert.deepEqual(painted, keys);
    }
    events.push(ops);
  };
  const sync = (...titles: string[]) => {
    events.length = 0;
    rows.sync(titles.map(title => ({ id: title.toLowerCase(), title })), row => row.id,
      (old, next) => old.title !== next.title, publish);
    return events.map(batch => batch.map(op => op.type));
  };
  return { sync, events, keys: () => painted.slice() };
}

test('keyed rows keep render keys for unchanged and moved items and replace only changed keys', () => {
  const seq = rowSequence();
  assert.deepEqual(seq.sync(), []);
  assert.deepEqual(seq.sync('a', 'b', 'c'), [['reload']]);
  const [a, b, c] = seq.keys();
  assert.deepEqual(seq.sync('a', 'b', 'c'), []);
  assert.deepEqual(seq.sync('c', 'a', 'b'), [['move']]);
  assert.deepEqual(seq.keys(), [c, a, b]);
  assert.deepEqual(seq.sync('c', 'A', 'b', 'd'), [['add', 'change']]);
  assert.notEqual(seq.keys()[1], a);
  assert.deepEqual(seq.sync('c', 'b'), [['delete', 'delete']]);
  assert.deepEqual(seq.keys(), [c, b]);
});

test('late exact hits at the head, trailing results and changed variants never reload surviving cards', () => {
  const seq = rowSequence();
  seq.sync('a', 'b', 'c');
  const [, b] = seq.keys();
  assert.deepEqual(seq.sync('x', 'A', 'b', 'c', 'y'), [['add'], ['add'], ['change']]);
  assert.equal(seq.keys()[2], b);
  assert.deepEqual(seq.sync('b', 'x', 'z', 'Y'), [['delete', 'delete'], ['move'], ['add'], ['change']]);
  assert.equal(seq.keys()[0], b);
  assert.deepEqual(seq.sync('m', 'n'), [['reload']]);
  assert.deepEqual(seq.sync(), [['delete']]);
});

test('a broad reorder reloads once without publishing a partial sequence', () => {
  const seq = rowSequence();
  const ids = Array.from('abcdefghijklmnopqrst');
  seq.sync(...ids);
  assert.deepEqual(seq.sync(...ids.reverse()), [['reload']]);
  assert.deepEqual(seq.sync(...ids), []);
});

test('repeated labels get distinct IDs that survive insertion of unrelated records', () => {
  const first = indexedListRows(['a', 'a'], value => value);
  const next = indexedListRows(['b', 'a', 'a'], value => value);
  assert.notEqual(first[0].id, first[1].id);
  assert.deepEqual(next.slice(1).map(row => row.id), first.map(row => row.id));
  assert.equal(next[2].index, 2);
});
