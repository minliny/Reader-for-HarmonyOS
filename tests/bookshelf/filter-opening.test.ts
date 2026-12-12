import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShelfFilterOpening } from '../../entry/src/main/ets/features/bookshelf/presentation/ShelfBookPresentation.ts';

test('a closing shelf filter loses input even if the same page reopens the card immediately', () => {
  const first = new ShelfFilterOpening(4, 1);
  const second = new ShelfFilterOpening(4, 2);
  assert.equal(first.accepts(first, 4), true);
  assert.equal(first.accepts(undefined, 4), false);
  assert.equal(first.accepts(second, 4), false);
  assert.equal(second.accepts(second, 4), true);
});

test('a filter callback cannot cross a page rebind even when the opening number is reused', () => {
  const original = new ShelfFilterOpening(4, 1);
  const replacement = new ShelfFilterOpening(5, 1);
  assert.equal(original.accepts(original, -1), false);
  assert.equal(original.accepts(original, 5), false);
  assert.equal(original.accepts(replacement, 4), false);
  assert.equal(original.accepts(replacement, 5), false);
  assert.equal(replacement.accepts(replacement, 5), true);
});
