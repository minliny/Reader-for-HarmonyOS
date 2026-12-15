import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBookshelfUnreadBadge } from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfBadgeFormat.ts';

test('formatBookshelfUnreadBadge caps display text at 99+ while preserving exact count in accessibilityText', () => {
  assert.deepEqual(formatBookshelfUnreadBadge(undefined), { visible: false, text: '', accessibilityText: '' });
  assert.deepEqual(formatBookshelfUnreadBadge(0), { visible: false, text: '', accessibilityText: '' });
  assert.deepEqual(formatBookshelfUnreadBadge(-3), { visible: false, text: '', accessibilityText: '' });
  assert.deepEqual(formatBookshelfUnreadBadge(Number.NaN), { visible: false, text: '', accessibilityText: '' });
  assert.deepEqual(formatBookshelfUnreadBadge(Number.POSITIVE_INFINITY), { visible: false, text: '', accessibilityText: '' });

  assert.deepEqual(formatBookshelfUnreadBadge(1), {
    visible: true,
    text: '更新 1 章',
    accessibilityText: '更新 1 章',
  });
  assert.deepEqual(formatBookshelfUnreadBadge(99), {
    visible: true,
    text: '更新 99 章',
    accessibilityText: '更新 99 章',
  });
  assert.deepEqual(formatBookshelfUnreadBadge(100), {
    visible: true,
    text: '更新 99+ 章',
    accessibilityText: '更新 100 章',
  });
  assert.deepEqual(formatBookshelfUnreadBadge(1000), {
    visible: true,
    text: '更新 99+ 章',
    accessibilityText: '更新 1000 章',
  });
});
