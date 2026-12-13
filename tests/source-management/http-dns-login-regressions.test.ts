import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SourceLoginScopedState } from '../../entry/src/main/ets/common/SourceLoginSession.ts';
import { HttpDnsLookupCoordinator } from '../../entry/src/main/ets/platform/network/HttpRequestOwnership.ts';

test('SourceLoginScopedState merges case-insensitively without conflicting duplicate header names', () => {
  const store = new SourceLoginScopedState();
  store.remember('src-1', { updatedLoginHeader: { Authorization: 'Bearer stale', 'X-Token': 'abc' } });

  const merged = store.injectHeaders('src-1', { AUTHORIZATION: '', 'x-extra': '1' });
  assert.equal(merged['Authorization'], undefined);
  assert.equal(merged['AUTHORIZATION'], '');
  assert.equal(merged['X-Token'], 'abc');
  assert.equal(merged['x-extra'], '1');

  store.remember('src-2', { updatedLoginHeader: { Cookie: 'a', cookie: 'b' } });
  const deduped = store.injectHeaders('src-2', { COOKIE: 'c', 'x-case': '1', 'X-CASE': '2' });
  assert.equal(deduped['Cookie'], undefined);
  assert.equal(deduped['cookie'], undefined);
  assert.equal(deduped['COOKIE'], 'c');
  assert.equal(deduped['x-case'], undefined);
  assert.equal(deduped['X-CASE'], '2');
});

test('HttpDnsLookupCoordinator.clearCache isolates in-flight pre-clear DNS queries from polluting post-clear cache', async () => {
  let now = 1_000;
  let lookupCalls = 0;
  const coordinator = new HttpDnsLookupCoordinator({
    now: () => now,
    cacheTtlMs: 30_000,
    negativeCacheTtlMs: 30_000,
    retryDelayMs: 0,
  });

  const slowOld = Promise.withResolvers<string[]>();
  const oldPromise = coordinator.resolve('1:0:example.test', () => {
    lookupCalls += 1;
    return slowOld.promise;
  });

  coordinator.clearCache();

  let newLookupStarted = 0;
  const postClearPromise = coordinator.resolve('1:0:example.test', async () => {
    lookupCalls += 1;
    newLookupStarted += 1;
    return ['2.2.2.2'];
  });

  slowOld.resolve(['1.1.1.1']);
  assert.deepEqual(await oldPromise, ['1.1.1.1']);
  assert.deepEqual(await postClearPromise, ['2.2.2.2']);
  assert.equal(newLookupStarted, 1);

  const cachedAfter = await coordinator.resolve('1:0:example.test', async () => ['3.3.3.3']);
  assert.deepEqual(cachedAfter, ['2.2.2.2']);
  assert.equal(lookupCalls, 2);
});
