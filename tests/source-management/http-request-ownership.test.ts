import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpActiveRequests, HttpDnsLookupCoordinator } from
  '../../entry/src/main/ets/platform/network/HttpRequestOwnership.ts';
import { isDomainResolutionFailure, isNetworkEnvironmentFailure } from
  '../../entry/src/main/ets/common/ErrorMessage.ts';

test('cancelling a shared request ID visits all active operations and respects exact release', () => {
  const active = new HttpActiveRequests<object>();
  const first = {};
  const second = {};
  const unrelated = {};
  active.track(7, first);
  active.track(7, second);
  active.track(8, unrelated);
  const drained: object[] = [];
  active.forEach(7, (operation) => drained.push(operation));
  assert.deepEqual(drained, [first, second]);
  active.release(7, second);
  const remaining: object[] = [];
  active.forEach(7, (operation) => remaining.push(operation));
  assert.deepEqual(remaining, [first]);
});

test('HttpDnsLookupCoordinator coalesces in-flight lookups, enforces concurrency cap, caches positive TTL, and retries once', async () => {
  let clock = 1000;
  let inFlight = 0;
  let maxObserved = 0;
  let hostALookups = 0;
  const coordinator = new HttpDnsLookupCoordinator({
    maxConcurrent: 2,
    cacheTtlMs: 30_000,
    retryDelayMs: 1,
    now: () => clock,
  });

  // 1. Single-flight coalescing + positive cache hit + TTL expiry
  const deferred = Promise.withResolvers<string[]>();
  const firstBatch = Promise.all([
    coordinator.resolve('100:0:example.test', () => {
      hostALookups += 1;
      return deferred.promise;
    }),
    coordinator.resolve('100:0:example.test', () => {
      hostALookups += 1;
      return deferred.promise;
    }),
  ]);
  deferred.resolve(['93.184.216.34']);
  const [a1, a2] = await firstBatch;
  assert.deepEqual(a1, ['93.184.216.34']);
  assert.deepEqual(a2, ['93.184.216.34']);
  assert.equal(hostALookups, 1);

  const cached = await coordinator.resolve('100:0:example.test', async () => {
    hostALookups += 1;
    return ['1.1.1.1'];
  });
  assert.deepEqual(cached, ['93.184.216.34']);
  assert.equal(hostALookups, 1);

  clock += 30_001;
  const refreshed = await coordinator.resolve('100:0:example.test', async () => {
    hostALookups += 1;
    return ['93.184.216.35'];
  });
  assert.deepEqual(refreshed, ['93.184.216.35']);
  assert.equal(hostALookups, 2);

  // 2. Transient retry succeeds once without caching failures
  let flakyCalls = 0;
  const retried = await coordinator.resolve('100:0:flaky.test', async () => {
    flakyCalls += 1;
    if (flakyCalls === 1) throw new Error('transient dns');
    return ['198.51.100.2'];
  });
  assert.deepEqual(retried, ['198.51.100.2']);
  assert.equal(flakyCalls, 2);

  // 3. Persistent failure stays uncached
  let deadCalls = 0;
  await assert.rejects(coordinator.resolve('100:0:dead.test', async () => {
    deadCalls += 1;
    throw new Error('permanent dns');
  }), /permanent dns/);
  assert.equal(deadCalls, 2);

  // 4. Bounded concurrency cap = 2 across distinct hosts
  const gates = [0, 1, 2, 3].map(() => Promise.withResolvers<string[]>());
  const burst = gates.map((gate, idx) => coordinator.resolve(`100:0:host${idx}.test`, async () => {
    inFlight += 1;
    maxObserved = Math.max(maxObserved, inFlight);
    try {
      return await gate.promise;
    } finally {
      inFlight -= 1;
    }
  }));
  await new Promise<void>((resolve) => setTimeout(resolve, 10));
  assert.equal(maxObserved, 2);
  gates.forEach((gate, idx) => gate.resolve([`203.0.113.${idx + 1}`]));
  await Promise.all(burst);
  assert.equal(maxObserved, 2);
});

test('isDomainResolutionFailure distinguishes dns from route/transport network environment failures', () => {
  const dnsWrapped = {
    category: 'NETWORK_ENVIRONMENT',
    causeValue: { details: { category: 'NETWORK_ENVIRONMENT', phase: 'dns', platformCode: 2100003 } },
  };
  const routeWrapped = {
    category: 'NETWORK_ENVIRONMENT',
    causeValue: { details: { category: 'NETWORK_ENVIRONMENT', phase: 'route' } },
  };
  assert.equal(isNetworkEnvironmentFailure(dnsWrapped), true);
  assert.equal(isDomainResolutionFailure(dnsWrapped), true);
  assert.equal(isNetworkEnvironmentFailure(routeWrapped), true);
  assert.equal(isDomainResolutionFailure(routeWrapped), false);
});

test('HttpDnsLookupCoordinator invokes onAsyncResolution for both leader and coalesced follower', async () => {
  const coordinator = new HttpDnsLookupCoordinator({ cacheTtlMs: 0, negativeCacheTtlMs: 0, retryDelayMs: 0 });
  const gate = Promise.withResolvers<string[]>();
  let leaderCallbacks = 0;
  let followerCallbacks = 0;
  const p1 = coordinator.resolve('100:0:coalesce.test', () => gate.promise, () => { leaderCallbacks += 1; });
  const p2 = coordinator.resolve('100:0:coalesce.test', () => Promise.resolve(['1.2.3.4']), () => { followerCallbacks += 1; });
  gate.resolve(['93.184.216.34']);
  const [a, b] = await Promise.all([p1, p2]);
  assert.deepEqual(a, ['93.184.216.34']);
  assert.deepEqual(b, ['93.184.216.34']);
  assert.equal(leaderCallbacks, 1);
  assert.equal(followerCallbacks, 1);
});
