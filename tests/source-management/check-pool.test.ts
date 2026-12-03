import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runV9CandidateChecks } from '../../entry/src/main/ets/features/source/application/SourceV9TransferState.ts';
import { buildSourceCheckEntries } from '../../entry/src/main/ets/features/source/presentation/SourceV9CheckPresentation.ts';

test('stopping a bounded source check prevents dispatch and publication of stale rows', async () => {
  const dispatched: number[] = [];
  const published: number[] = [];
  const settle: (() => void)[] = [];
  let current = true;
  const pending = runV9CandidateChecks([1, 2, 3], () => current, async (row) => {
    dispatched.push(row);
    await new Promise<void>(resolve => settle.push(resolve));
    return row;
  }, () => {}, (_row, result) => published.push(result), assert.fail, 2);
  assert.deepEqual(dispatched, [1, 2]);
  current = false;
  for (const release of settle) release();
  await pending;
  assert.deepEqual(dispatched, [1, 2]);
  assert.deepEqual(published, []);
});

test('buildSourceCheckEntries retains active rows across filters and encodes depth/mode in keys', () => {
  const row = {
    source: {
      sourceId: 's1', name: 'Source 1', baseUrl: 'https://example.test', enabled: true, category: 'novel',
    },
    error: 'failed previously',
  };
  const failEntries = buildSourceCheckEntries([row as never], 'pass', '', 's1', [], true, 'L4', 'search');
  assert.equal(failEntries.length, 1);
  assert.equal(failEntries[0].active, true);
  const passExplore = buildSourceCheckEntries([row as never], 'all', '', '', [], false, 'L5', 'explore');
  assert.notEqual(failEntries[0].key, passExplore[0].key);
  assert.match(passExplore[0].key, /"L5","explore"/);
});
