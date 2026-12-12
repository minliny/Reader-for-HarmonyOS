import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ReaderBatchActionItem,
  readerBatchActionCanDispatch,
  readerBatchActionForId,
  readerBatchActionRows,
  readerDirectoryActionEnabled,
  readerDirectoryLocateLabel,
} from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';

test('replacing a batch action array rebinds the row instance and click admission for the retained ID', () => {
  const id = 'delete';
  const normal = new ReaderBatchActionItem({ id, label: '删除', enabled: true, busy: false, icon: 'trash', tone: 'danger' });
  let items = [normal];
  const canDispatch = () => readerBatchActionCanDispatch(items, id);
  const initialRow = readerBatchActionRows(items)[0];
  assert.equal(initialRow.item, normal);
  assert.equal(readerBatchActionForId(items, id), normal);
  assert.equal(canDispatch(), true);

  const busy = new ReaderBatchActionItem({ ...normal, label: '正在删除', busy: true });
  items = [busy];
  const busyRow = readerBatchActionRows(items)[0];
  assert.equal(readerBatchActionForId(items, id), busy);
  assert.equal(busyRow.item, busy);
  assert.notEqual(busyRow.key, initialRow.key);
  assert.equal(initialRow.item, normal);
  assert.equal(initialRow.item.busy, false);
  assert.equal(canDispatch(), false);

  const recovered = new ReaderBatchActionItem(normal);
  items = [recovered];
  const recoveredRow = readerBatchActionRows(items)[0];
  assert.equal(readerBatchActionForId(items, id), recovered);
  assert.equal(recoveredRow.item, recovered);
  assert.notEqual(recoveredRow.key, initialRow.key);
  assert.equal(canDispatch(), true);
  assert.equal(readerBatchActionCanDispatch(items, id, initialRow.key), false);
  assert.equal(readerBatchActionCanDispatch(items, id, recoveredRow.key), true);
  items = [];
  assert.equal(canDispatch(), false);
});

test('in-place changes to the linked item update click admission without replacing the row or array', () => {
  const item = new ReaderBatchActionItem({ id: 'delete', label: '删除', enabled: true, busy: false, icon: 'trash', tone: 'danger' });
  const items = [item];
  const row = readerBatchActionRows(items)[0];
  const canDispatch = () => readerBatchActionCanDispatch(items, item.id);
  assert.equal(canDispatch(), true);
  item.busy = true;
  assert.equal(canDispatch(), false);
  assert.equal(row.item.busy, true);
  item.busy = false;
  item.enabled = false;
  assert.equal(canDispatch(), false);
  assert.equal(row.item.enabled, false);
  item.enabled = true;
  assert.equal(canDispatch(), true);
  assert.equal(readerBatchActionForId(items, item.id), item);
  assert.equal(readerBatchActionRows(items)[0].item, row.item);
  assert.equal(readerBatchActionRows(items)[0].key, row.key);
});

test('ambiguous batch IDs are neither shown nor dispatched, regardless of order or instance identity', () => {
  const remove = new ReaderBatchActionItem({ id: 'remove', label: '删除', enabled: true, busy: false, icon: 'trash', tone: 'danger' });
  const busy = new ReaderBatchActionItem({ ...remove, busy: true });
  const move = new ReaderBatchActionItem({ ...remove, id: 'move', label: '移动' });
  for (const items of [[remove, move, busy], [busy, move, remove], [remove, move, remove], [remove, busy, move, remove]]) {
    assert.deepEqual(readerBatchActionRows(items), [{ key: move.rowKey, item: move }]);
    assert.equal(readerBatchActionForId(items, remove.id), undefined);
    assert.equal(readerBatchActionCanDispatch(items, remove.id), false);
    assert.equal(readerBatchActionCanDispatch(items, remove.id, remove.rowKey), false);
    assert.equal(readerBatchActionCanDispatch(items, move.id, move.rowKey), true);
  }
  const items = [remove, move, busy];
  items.pop();
  assert.deepEqual(readerBatchActionRows(items).map(row => row.item), [remove, move]);
  assert.equal(readerBatchActionCanDispatch(items, remove.id, remove.rowKey), true);
  assert.equal(readerBatchActionCanDispatch(items, remove.id, busy.rowKey), false);
});

test('only the locate action needs a current chapter, even when no ordinal can be displayed', () => {
  assert.equal(readerDirectoryActionEnabled('locate', true), true);
  assert.equal(readerDirectoryLocateLabel(true, -1, 0), '定位');
  assert.equal(readerDirectoryActionEnabled('locate', false), false);
  assert.equal(readerDirectoryActionEnabled('top', false), true);
  assert.equal(readerDirectoryActionEnabled('bottom', false), true);
});

test('directory locate retains the complete ordinal and total when available', () => {
  assert.equal(readerDirectoryLocateLabel(true, 12852, 49024), '定位 12852/49024');
  assert.equal(readerDirectoryLocateLabel(true, 12852, 0), '定位');
  assert.equal(readerDirectoryLocateLabel(true, -1, 49024), '定位');
  assert.equal(readerDirectoryLocateLabel(false, 12852, 49024), '定位');
});
