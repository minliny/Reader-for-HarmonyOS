import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ReaderInsetsVp,
  ReaderRectVp,
  ReaderWindowMetricsSnapshot,
  nextReaderWindowRevision,
  readerWindowRevisionChanges,
} from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import {
  ReaderBatchActionItem,
  readerBatchActionCanDispatch,
  readerBatchActionForId,
  readerBatchActionRows,
  readerDirectoryLocateLabel,
} from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';

test('window layout and avoidance invalidate independently while native startup invalidates both', () => {
  const previous = new ReaderWindowMetricsSnapshot();
  const next = new ReaderWindowMetricsSnapshot();
  next.ready = true;
  assert.deepEqual(readerWindowRevisionChanges(previous, next), { layout: true, avoidance: true });
  previous.ready = true;
  assert.deepEqual(readerWindowRevisionChanges(previous, next), { layout: false, avoidance: false });
  for (const layout of [
    { windowRect: new ReaderRectVp(0, 0, 420, 720) }, { densityPixels: 2 }, { systemFontScale: 1.8 },
    { foldable: true, foldCreaseRects: [new ReaderRectVp(210, 0, 4, 720)] },
  ]) {
    assert.deepEqual(readerWindowRevisionChanges(previous, { ...next, ...layout }), { layout: true, avoidance: false });
  }
  for (const avoidance of [
    { keyboardInsets: new ReaderInsetsVp(0, 0, 0, 280) },
    { statusBarRect: new ReaderRectVp(0, 0, 420, 24), statusBarHeight: 24 },
    { stableVisualSafeBottom: 20 },
  ]) {
    assert.deepEqual(readerWindowRevisionChanges(previous, { ...next, ...avoidance }), { layout: false, avoidance: true });
  }
  assert.equal(nextReaderWindowRevision(8), 9);
  assert.equal(nextReaderWindowRevision(Number.MAX_SAFE_INTEGER), 1);
});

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

test('directory locate retains the complete ordinal and total when available', () => {
  assert.equal(readerDirectoryLocateLabel(true, 12852, 49024), '定位 12852/49024');
  assert.equal(readerDirectoryLocateLabel(true, -1, 49024), '定位');
  assert.equal(readerDirectoryLocateLabel(false, 12852, 49024), '定位');
});
