import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readingDetailShelfControl, resolveReadingDetailShelfAction } from '../../entry/src/main/ets/features/reading/presentation/ReadingDetailShelfActionPolicy.ts';

const remote = { inBookshelf: false, bookAvailable: true, removalEnabled: true,
  removing: false, adding: false, cancellingAdd: false };

test('static membership determines an enabled add or remove action', () => {
  assert.deepEqual(resolveReadingDetailShelfAction(remote),
    { label: '加入书架', enabled: true, busy: false, tone: 'accent' });
  assert.deepEqual(resolveReadingDetailShelfAction({ ...remote, inBookshelf: true }),
    { label: '移除书架', enabled: true, busy: false, tone: 'ink' });
});

test('an add can be cancelled until cancellation is in flight', () => {
  assert.deepEqual(resolveReadingDetailShelfAction({ ...remote, adding: true }),
    { label: '取消加入', enabled: true, busy: false, tone: 'accent' });
  assert.deepEqual(resolveReadingDetailShelfAction({ ...remote, adding: true, cancellingAdd: true }),
    { label: '取消加入', enabled: false, busy: true, tone: 'accent' });
});

test('removed local books and active writes disable the shelf action', () => {
  assert.deepEqual(resolveReadingDetailShelfAction({ ...remote, bookAvailable: false }),
    { label: '已移除', enabled: false, busy: false, tone: 'accent' });
  assert.deepEqual(resolveReadingDetailShelfAction({ ...remote, inBookshelf: true, removing: true }),
    { label: '移除书架', enabled: false, busy: true, tone: 'ink' });
  assert.deepEqual(resolveReadingDetailShelfAction({ ...remote, inBookshelf: true, removalEnabled: false }),
    { label: '移除书架', enabled: false, busy: false, tone: 'ink' });
});

test('shelf actions use membership symbols and keep their native focus IDs and accessible action names', () => {
  assert.deepEqual(readingDetailShelfControl(resolveReadingDetailShelfAction(remote), false), {
    id: 'reader-detail-shelf-action:加入书架', accessibilityText: '加入书架',
    enabled: true, loading: false, selected: false, symbol: 'bookshelfAdd',
  });
  assert.deepEqual(readingDetailShelfControl(resolveReadingDetailShelfAction({ ...remote, inBookshelf: true }), false), {
    id: 'reader-detail-shelf-action:移除书架', accessibilityText: '移除书架',
    enabled: true, loading: false, selected: true, symbol: 'bookshelfAdded',
  });
});

test('the shelf spinner preserves cancel-add and disables actions during cancellation and removal', () => {
  const adding = readingDetailShelfControl(resolveReadingDetailShelfAction({ ...remote, adding: true }), true);
  assert.equal(adding.accessibilityText, '取消加入');
  assert.equal(adding.id, 'reader-detail-shelf-action:取消加入');
  assert.equal(adding.loading, true);
  assert.equal(adding.enabled, true);
  const cancelling = readingDetailShelfControl(resolveReadingDetailShelfAction({ ...remote, adding: true, cancellingAdd: true }), true);
  assert.equal(cancelling.accessibilityText, '取消加入');
  assert.equal(cancelling.loading, true);
  assert.equal(cancelling.enabled, false);
  const removing = readingDetailShelfControl(resolveReadingDetailShelfAction({ ...remote, inBookshelf: true, removing: true }), false);
  assert.equal(removing.accessibilityText, '移除书架');
  assert.equal(removing.loading, true);
  assert.equal(removing.enabled, false);
  const removed = readingDetailShelfControl(resolveReadingDetailShelfAction({ ...remote, bookAvailable: false }), false);
  assert.equal(removed.accessibilityText, '已移除');
  assert.equal(removed.loading, false);
  assert.equal(removed.enabled, false);
});
