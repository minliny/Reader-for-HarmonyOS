import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveSyncHistoryListMaxHeight } from '../../entry/src/main/ets/features/sync/presentation/SyncHistoryBudget.ts';

test('resolveSyncHistoryListMaxHeight scales with window height across compact, landscape, narrow, and wide viewports', () => {
  // Compact / landscape window heights (350vp, 366vp) stay well below 360vp so the list does not overflow.
  assert.equal(resolveSyncHistoryListMaxHeight(350), 152);
  assert.equal(resolveSyncHistoryListMaxHeight(366), 165);
  assert.equal(resolveSyncHistoryListMaxHeight(280), 140);

  // Standard portrait phone and wide/tablet viewports cap cleanly at 360vp.
  assert.equal(resolveSyncHistoryListMaxHeight(780), 360);
  assert.equal(resolveSyncHistoryListMaxHeight(844), 360);
  assert.equal(resolveSyncHistoryListMaxHeight(1200), 360);

  // Invalid/unset window height falls back to 780vp baseline -> 360vp cap.
  assert.equal(resolveSyncHistoryListMaxHeight(0), 360);
  assert.equal(resolveSyncHistoryListMaxHeight(-100), 360);
  assert.equal(resolveSyncHistoryListMaxHeight(Number.NaN), 360);
});
