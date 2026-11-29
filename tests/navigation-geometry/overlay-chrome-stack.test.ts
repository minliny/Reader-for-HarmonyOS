import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReaderOverlayChromeStack } from '../../entry/src/main/ets/app/ReaderOverlayChromeStack.ts';

test('ReaderOverlayChromeStack maintains LIFO claims and restores previous overlay style', () => {
  const stack = new ReaderOverlayChromeStack<string>();
  assert.equal(stack.active(), undefined);

  assert.equal(stack.upsert('search', 'scrim-search'), 'scrim-search');
  assert.equal(stack.upsert('dialog', 'scrim-dialog'), 'scrim-dialog');
  assert.equal(stack.active(), 'scrim-dialog');

  // Re-upserting an existing token promotes its updated style to top.
  assert.equal(stack.upsert('search', 'scrim-search-night'), 'scrim-search-night');
  assert.equal(stack.active(), 'scrim-search-night');

  // Removing a non-top entry does not report top change.
  assert.deepEqual(stack.remove('dialog'), { changed: false, active: 'scrim-search-night' });
  // Removing an absent token is a no-op.
  assert.deepEqual(stack.remove('missing'), { changed: false, active: 'scrim-search-night' });

  // Removing the top entry restores empty active state when nothing remains.
  assert.deepEqual(stack.remove('search'), { changed: true, active: undefined });
  assert.equal(stack.active(), undefined);

  // Nested restore keeps prior claim active until the outer claim is removed.
  stack.upsert('outer', 'style-outer');
  stack.upsert('inner', 'style-inner');
  assert.deepEqual(stack.remove('inner'), { changed: true, active: 'style-outer' });
  stack.clear();
  assert.equal(stack.active(), undefined);
});
