import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readingListTailFits } from './vm-journey-cases.mjs';

test('a visible terminal directory row must be complete and clear of the native dock', () => {
  const viewport = [40, 770, 1240, 2560];
  const row = [80, 2480, 1150, 2544];
  const dock = [40, 2560, 1240, 2720];
  assert.equal(readingListTailFits(row, row, viewport, dock), true);
  assert.equal(readingListTailFits([80, 2480, 1150, 2515], row, viewport, dock), false);
  assert.equal(readingListTailFits(row, row, viewport, [40, 2520, 1240, 2720]), false);
  assert.equal(readingListTailFits(row, row, viewport, undefined), false);
});
