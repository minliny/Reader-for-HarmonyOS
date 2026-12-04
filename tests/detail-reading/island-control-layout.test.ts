import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readerIslandControlPaint } from '../../entry/src/main/ets/ui/foundation/ReaderIslandControlPaint.ts';
import { readerIslandPlaybackLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderPlaybackLayout.ts';
import {
  createDefaultReaderAppearanceSnapshot, moveReaderAppearanceFontSlot,
} from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';

test('unavailable island controls have independent paint in every action tone', () => {
  const disabled = readerIslandControlPaint(false);
  for (const tone of ['normal', 'selected', 'stop', 'marked'] as const) {
    const enabled = readerIslandControlPaint(true, tone);
    assert.notEqual(enabled.surface, disabled.surface);
    assert.notEqual(enabled.border, disabled.border);
    assert.notEqual(enabled.ink, disabled.ink);
    assert.deepEqual(readerIslandControlPaint(false, tone), disabled);
  }
});

test('island transport wraps before the icon and three-character label exceed the native target', () => {
  const fonts = { actionSize: 12, actionLineHeight: 18, statusLineHeight: 18 };
  assert.deepEqual(readerIslandPlaybackLayout(320, 1, 3, fonts),
    { columns: 4, rowHeight: 44, statusHeight: 22, height: 84 });
  assert.deepEqual(readerIslandPlaybackLayout(280, 2, 3, fonts),
    { columns: 2, rowHeight: 44, statusHeight: 36, height: 144 });
  assert.deepEqual(readerIslandPlaybackLayout(168, 2, 3, fonts),
    { columns: 1, rowHeight: 44, statusHeight: 36, height: 244 });
});

test('moving a font one row preserves all other choices and can restore the original order', () => {
  const order = createDefaultReaderAppearanceSnapshot().fontOrder;
  const moved = moveReaderAppearanceFontSlot(order, 1, 2);
  assert.equal(moved[2], order[1]);
  assert.equal(moved[1], order[2]);
  assert.deepEqual(moved.slice(3), order.slice(3));
  assert.deepEqual(moveReaderAppearanceFontSlot(moved, 2, 1), order);
  assert.deepEqual(moveReaderAppearanceFontSlot(order, 0, -1), order);
});
