import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { SearchHost } from '../../entry/src/main/ets/features/search/application/SearchHost.ts';
import type { SearchCore, SearchSource } from '../../entry/src/main/ets/features/search/application/SearchGateway.ts';

const snapshot = JSON.parse(readFileSync(new URL('../contracts/rpc-projections.json', import.meta.url), 'utf8'));
const [primary, alternate] = snapshot.search.responses;

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500 && !predicate(); turn += 1) await setImmediate();
  assert.ok(predicate(), 'search did not reach expected state');
}

test('R19: retry after stop runs unstarted cursors even when partial results already exist', async () => {
  const sourceA: SearchSource = {
    sourceId: primary.sourceId,
    sourceVersion: primary.sourceVersion,
    name: 'A',
    enabled: true,
    bookSourceType: 0,
  };
  const sourceB: SearchSource = {
    sourceId: alternate.sourceId,
    sourceVersion: alternate.sourceVersion,
    name: 'B',
    enabled: true,
    bookSourceType: 0,
  };
  const calls = new Map<string, number>();
  const unblockB = Promise.withResolvers<void>();

  const core: SearchCore = {
    supportsCoreCapability: () => false,
    async request(method, params) {
      if (method === 'source.list') return { data: { sources: [sourceA, sourceB] } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'bookshelf.list') return { data: { books: [] } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'search.history.add') return { data: {} } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'book.search') {
        const sid = String(params['sourceId']);
        calls.set(sid, (calls.get(sid) ?? 0) + 1);
        if (sid === sourceA.sourceId) {
          return {
            data: {
              ...primary,
              sourceVersion: sourceA.sourceVersion,
              books: [{ ...primary.books[0], bookId: 'book-a', title: 'Hit From A' }],
            },
          } as Awaited<ReturnType<SearchCore['request']>>;
        }
        await unblockB.promise;
        return {
          data: {
            ...alternate,
            sourceVersion: sourceB.sourceVersion,
            books: [{ ...alternate.books[0], bookId: 'book-b', title: 'Hit From B' }],
          },
        } as Awaited<ReturnType<SearchCore['request']>>;
      }
      throw new Error(`unexpected RPC ${method}`);
    },
  };

  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('novel');
  await waitFor(() => host.presentation().results.some(b => b.bookId === 'book-a'));
  host.stop();
  await waitFor(() => !host.presentation().running && host.presentation().stopped);
  unblockB.resolve();
  const aCallsBeforeRetry = calls.get(sourceA.sourceId) ?? 0;

  host.retry();
  await waitFor(() => !host.presentation().running && host.presentation().results.some(b => b.bookId === 'book-b'));
  assert.ok(host.presentation().results.some(b => b.bookId === 'book-a'));
  assert.ok(host.presentation().results.some(b => b.bookId === 'book-b'));
  assert.equal(calls.get(sourceA.sourceId), aCallsBeforeRetry);
  host.close();
});

test('R19: retry runs unstarted newly added cursor and prunes deleted/version-bumped stale books on sourcesStale retry', async () => {
  const sourceA: SearchSource = {
    sourceId: primary.sourceId,
    sourceVersion: primary.sourceVersion,
    name: 'A',
    enabled: true,
    bookSourceType: 0,
  };
  const sourceB1: SearchSource = {
    sourceId: alternate.sourceId,
    sourceVersion: alternate.sourceVersion,
    name: 'B',
    enabled: true,
    bookSourceType: 0,
  };
  const sourceB2: SearchSource = {
    sourceId: alternate.sourceId,
    sourceVersion: `${alternate.sourceVersion}-v2`,
    name: 'B',
    enabled: true,
    bookSourceType: 0,
  };
  const sourceC: SearchSource = {
    sourceId: 'source-c',
    sourceVersion: 'c-v1',
    name: 'C',
    enabled: true,
    bookSourceType: 0,
  };

  let currentSources: SearchSource[] = [sourceA, sourceB1];
  const calls: string[] = [];

  const core: SearchCore = {
    supportsCoreCapability: () => false,
    async request(method, params) {
      if (method === 'source.list') return { data: { sources: currentSources } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'bookshelf.list') {
        return {
          data: {
            books: [{
              sourceId: 'local',
              bookId: 'local-1',
              title: 'Local Novel Hit',
              author: 'Local Author',
            }],
          },
        } as Awaited<ReturnType<SearchCore['request']>>;
      }
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'search.history.add') return { data: {} } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'book.search') {
        const sid = String(params['sourceId']);
        const source = currentSources.find(s => s.sourceId === sid);
        calls.push(`${sid}:${source?.sourceVersion ?? 'none'}`);
        if (sid === sourceA.sourceId) {
          return {
            data: {
              ...primary,
              sourceVersion: source?.sourceVersion,
              books: [{ ...primary.books[0], bookId: 'a-old', title: 'Stale A Book' }],
            },
          } as Awaited<ReturnType<SearchCore['request']>>;
        }
        if (sid === alternate.sourceId) {
          const updated = source?.sourceVersion === sourceB2.sourceVersion;
          return {
            data: {
              ...alternate,
              sourceVersion: source?.sourceVersion,
              books: [{ ...alternate.books[0], bookId: updated ? 'b-v2' : 'b-v1', title: updated ? 'Fresh B v2' : 'Stale B v1' }],
            },
          } as Awaited<ReturnType<SearchCore['request']>>;
        }
        if (sid === 'source-c') {
          return {
            data: {
              sourceId: 'source-c',
              sourceVersion: 'c-v1',
              books: [{ bookId: 'c-1', title: 'Fresh C v1', author: 'C' }],
              nextPage: undefined,
              exhausted: true,
            },
          } as Awaited<ReturnType<SearchCore['request']>>;
        }
      }
      throw new Error(`unexpected RPC ${method}`);
    },
  };

  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('novel');
  await waitFor(() => !host.presentation().running && host.presentation().results.some(b => b.bookId === 'b-v1'));

  currentSources = [sourceB2, sourceC];
  host.refreshSources();
  await waitFor(() => host.sources().length === 2);
  host.retry();
  await waitFor(() => !host.presentation().running && host.presentation().results.some(b => b.bookId === 'c-1'));

  const ids = host.presentation().results.map(b => b.bookId);
  assert.equal(ids.includes('a-old'), false, 'deleted source A hits must be pruned');
  assert.equal(ids.includes('b-v1'), false, 'old source B v1 hits must be pruned');
  assert.equal(ids.includes('b-v2'), true, 'bumped source B v2 must run and appear');
  assert.equal(ids.includes('c-1'), true, 'new source C must run and appear');
  assert.equal(ids.includes('local-1'), true, 'local hits must stay intact');
  assert.ok(calls.includes(`${alternate.sourceId}:${sourceB2.sourceVersion}`));
  assert.ok(calls.includes('source-c:c-v1'));
  host.close();
});

test('R31: zero-result retry resets exhausted cursors even when sourcesStale is true, viewport refreshes stale cursors, and undefined version never short-circuits', async () => {
  const sourceA: SearchSource = {
    sourceId: primary.sourceId,
    name: 'A-unversioned',
    enabled: true,
    bookSourceType: 0,
  };
  let currentSources: SearchSource[] = [sourceA];
  let round = 0;
  const searchCalls: string[] = [];

  const hex64 = (ch: string) => ch.repeat(64);
  const core: SearchCore = {
    supportsCoreCapability: cap => cap === 'book.search.page-receipt.v1',
    async request(method, params) {
      if (method === 'source.list') return { data: { sources: currentSources } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'bookshelf.list') return { data: { books: [] } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'search.history.add') return { data: {} } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'book.search') {
        const sid = String(params['sourceId']);
        const reqPage = Number(params['page'] ?? 1);
        searchCalls.push(`${sid}:r${round}`);
        if (round === 0) {
          return {
            data: {
              sourceId: sid,
              books: [],
              pageReceipt: {
                sourceId: sid,
                query: 'novel',
                requestedPage: reqPage,
                state: 'end',
                requestFingerprint: hex64('a'),
                responseFingerprint: hex64('b'),
                candidateFingerprint: hex64('c'),
              },
            },
          } as Awaited<ReturnType<SearchCore['request']>>;
        }
        return {
          data: {
            sourceId: sid,
            ...(round === 2 ? { sourceVersion: 'd1' } : {}),
            books: [{ bookId: `${sid}-hit-${round}`, title: `Hit ${round}`, author: 'Auth' }],
            pageReceipt: {
              sourceId: sid,
              ...(round === 2 ? { sourceVersion: 'd1' } : {}),
              query: 'novel',
              requestedPage: reqPage,
              state: round === 1 ? 'next' : 'end',
              ...(round === 1 ? { nextPage: reqPage + 1 } : {}),
              requestFingerprint: hex64(round === 1 ? '1' : '4'),
              responseFingerprint: hex64(round === 1 ? '2' : '5'),
              candidateFingerprint: hex64(round === 1 ? '3' : '6'),
            },
          },
        } as Awaited<ReturnType<SearchCore['request']>>;
      }
      throw new Error(`unexpected RPC ${method}`);
    },
  };

  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('novel');
  await waitFor(() => !host.presentation().running && searchCalls.length === 1);
  assert.equal(host.presentation().results.length, 0);

  // Trigger sourcesStale = true with an unchanged-name unversioned source, then retry after 0 results.
  round = 1;
  currentSources = [{ ...sourceA }];
  host.refreshSources();
  await waitFor(() => host.sources().length === 1);
  host.retry();
  await waitFor(() => !host.presentation().running && host.presentation().results.some(b => b.bookId === `${sourceA.sourceId}-hit-1`));

  // Now simulate source disable/swap and viewport expansion (`needMoreResults`), ensuring stale sources are refreshed.
  round = 2;
  const sourceD: SearchSource = { sourceId: 'source-d', sourceVersion: 'd1', name: 'D', enabled: true, bookSourceType: 0 };
  currentSources = [sourceD];
  host.refreshSources();
  await waitFor(() => host.sources().some(s => s.sourceId === 'source-d'));
  host.needMoreResults();
  await waitFor(() => !host.presentation().running && host.presentation().results.some(b => b.bookId === 'source-d-hit-2'));
  assert.equal(host.presentation().results.some(b => b.bookId === `${sourceA.sourceId}-hit-1`), false);
  host.close();
});

test('GM08: failed source enters cooldown across next initial search (skipped) and recovers on retry', async () => {
  const [sourceA, sourceB] = [primary, alternate].map(response => ({
    sourceId: response.sourceId, sourceVersion: response.sourceVersion,
    name: response.sourceId, enabled: true, bookSourceType: 0,
  }));
  let failA = true;
  const searchCalls: string[] = [];

  const core: SearchCore = {
    supportsCoreCapability: () => false,
    async request(method, params) {
      if (method === 'source.list') return { data: { sources: [sourceA, sourceB] } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'bookshelf.list') return { data: { books: [] } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'search.history.add') return { data: {} } as Awaited<ReturnType<SearchCore['request']>>;
      if (method === 'book.search') {
        const sid = String(params['sourceId']);
        searchCalls.push(`${String(params['keyword'])}:${sid}`);
        if (sid === sourceA.sourceId && failA) {
          throw new Error('rule parse error');
        }
        const reply = sid === sourceA.sourceId ? primary : alternate;
        return { data: { ...reply, books: [{ ...reply.books[0], bookId: `${sid}-ok` }] } } as Awaited<ReturnType<SearchCore['request']>>;
      }
      throw new Error(`unexpected RPC ${method}`);
    },
  };

  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  try {
    await waitFor(() => host.sourceState === 'ready');

    // First initial search: A fails, enters 30s cooldown; B succeeds.
    host.search('first');
    await waitFor(() => !host.isRunning());
    assert.equal(host.presentation().failedSourceCount, 1);

    // Second initial search: A is skipped due to active cooldown (zero dispatch for A).
    failA = false;
    host.search('second');
    await waitFor(() => !host.isRunning());
    assert.equal(searchCalls.includes(`second:${sourceA.sourceId}`), false, 'cooled source must be skipped in initial sweep');
    assert.equal(searchCalls.includes(`second:${sourceB.sourceId}`), true);
    assert.equal(host.presentation().skippedSourceCount, 1);

    // Retry sweep picks up skipped A and recovers it without re-running B.
    host.retry();
    await waitFor(() => !host.isRunning() && host.presentation().results.some((b) => b.bookId === `${sourceA.sourceId}-ok`));
    assert.equal(searchCalls.filter((c) => c === `second:${sourceB.sourceId}`).length, 1);
    assert.equal(searchCalls.filter((c) => c === `second:${sourceA.sourceId}`).length, 1);
    assert.equal(host.presentation().skippedSourceCount, 0);
  } finally {
    host.close();
  }
});
