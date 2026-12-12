import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { SearchHost } from '../../entry/src/main/ets/features/search/application/SearchHost.ts';
import type { SearchCore } from '../../entry/src/main/ets/features/search/application/SearchGateway.ts';
import { groupedSearchResults } from '../../entry/src/main/ets/features/search/presentation/SearchResults.ts';

const snapshot = JSON.parse(readFileSync(new URL('../contracts/rpc-projections.json', import.meta.url), 'utf8'));
const [primary, alternate] = snapshot.search.responses;
const coreSources = [primary, alternate].map(row => ({ sourceId: row.sourceId, sourceVersion: row.sourceVersion,
  name: row.sourceId, enabled: true, bookSourceType: 0 }));

type Params = Parameters<SearchCore['request']>[1];
type Options = Parameters<SearchCore['request']>[2];
type Reply = ReturnType<SearchCore['request']> extends Promise<infer T> ? T['data'] : never;

function fixtureCore(reply: (params: Params, options: Options) => Promise<Reply> | Reply,
  sources = coreSources, pageReceipts = false, localRead: () => Promise<Reply> | Reply = () => ({ books: [] })): SearchCore {
  const history: string[] = [];
  return {
    supportsCoreCapability: name => pageReceipts && name === 'book.search.page-receipt.v1',
    request: async (method, params, options) => {
      let data: Reply;
      switch (method) {
        case 'book.search': data = await reply(params, options); break;
        case 'source.list': data = { sources }; break;
        case 'bookshelf.list': data = await localRead(); break;
        case 'search.history.list': data = { keywords: history.slice(), count: history.length }; break;
        case 'search.history.add': history.unshift(String(params.keyword)); data = {}; break;
        default: throw new Error(`unexpected RPC ${method}`);
      }
      return { data } as Awaited<ReturnType<SearchCore['request']>>;
    },
  };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500 && !predicate(); turn += 1) await setImmediate();
  assert.ok(predicate(), 'search did not reach the expected public state');
}

test('a new query cancels the old lease and rejects a late reply', async () => {
  const old = Promise.withResolvers<Reply>();
  let cancelOld: (() => boolean) | undefined;
  const core = fixtureCore((params, options) => {
    if (params.keyword === 'first') {
      cancelOld = options?.shouldCancel;
      return old.promise;
    }
    return { ...primary, books: [{ ...primary.books[0], title: 'Second result' }] };
  }, coreSources.slice(0, 1));
  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('first');
  await waitFor(() => cancelOld !== undefined);
  const first = host.observeWriteLease();
  host.search('second');
  assert.equal(cancelOld?.(), true);
  assert.ok(host.observeWriteLease().generation > first.generation);
  await waitFor(() => !host.observeWriteLease().active);
  old.resolve(primary);
  await setImmediate();
  assert.equal(host.presentation().keyword, 'second');
  assert.deepEqual(host.presentation().results.map(book => book.title), ['Second result']);
  host.close();
});

test('the stop action stays available with partial results and rejects late completions after stop', async () => {
  const delayed = Promise.withResolvers<Reply>();
  let waiting = false;
  const core = fixtureCore(params => {
    if (params.sourceId === primary.sourceId) return primary;
    waiting = true;
    return delayed.promise;
  });
  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  assert.equal(host.isRunning(), false);
  host.search('Fixture novel');
  assert.equal(host.isRunning(), true);
  await waitFor(() => waiting && host.presentation().results.length === 1);
  assert.equal(host.isRunning(), true);
  assert.equal(host.presentation().running, true);
  host.stop();
  assert.equal(host.isRunning(), false);
  assert.equal(host.presentation().stopped, true);
  delayed.resolve(alternate);
  await setImmediate();
  assert.equal(host.isRunning(), false);
  assert.deepEqual(host.presentation().results.map(book => book.sourceId), [primary.sourceId]);
  host.close();
});

test('stop releases the retry lease and a late retry cannot overwrite the next attempt', async () => {
  const blocked = Promise.withResolvers<Reply>();
  let calls = 0;
  const core = fixtureCore(() => {
    calls += 1;
    if (calls === 1) throw new Error('initial search failed');
    if (calls === 2) return blocked.promise;
    return primary;
  }, coreSources.slice(0, 1));
  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('Fixture novel');
  await waitFor(() => host.presentation().kind === 'error');
  host.retry();
  await waitFor(() => calls === 2);
  assert.equal(host.isRunning(), true);
  assert.equal(host.presentation().retrying, true);
  host.retry();
  await setImmediate();
  assert.equal(calls, 2);
  host.stop();
  assert.equal(host.presentation().retrying, false);
  assert.equal(host.observeWriteLease().active, false);
  host.retry();
  await waitFor(() => host.presentation().kind === 'results' && !host.observeWriteLease().active);
  assert.equal(host.isRunning(), false);
  blocked.resolve({ ...primary, books: [] });
  await setImmediate();
  assert.equal(calls, 3);
  assert.equal(host.presentation().results.length, 1);
  host.close();
});

test('retrying a failed local read keeps the in-flight online branch and releases only after both settle', async () => {
  const online = Promise.withResolvers<Reply>();
  let localCalls = 0, remoteCalls = 0;
  const core = fixtureCore(() => { remoteCalls += 1; return online.promise; }, coreSources.slice(0, 1), false, () => {
    if (++localCalls === 1) throw new Error('local read failed');
    return { books: [] };
  });
  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('Fixture novel');
  await waitFor(() => host.presentation().localFailed && remoteCalls === 1);
  host.retry();
  await waitFor(() => localCalls === 2);
  assert.equal(host.presentation().retrying, true);
  assert.equal(remoteCalls, 1);
  online.resolve(primary);
  await waitFor(() => !host.observeWriteLease().active);
  assert.equal(host.presentation().retrying, false);
  assert.equal(host.presentation().kind, 'results');
  host.close();
});

test('empty continuation stops after three pages and retry resumes at the next Core cursor', async () => {
  const pages: number[] = [];
  const core = fixtureCore((params) => {
    const page = Number(params.page);
    pages.push(page);
    const hex = page.toString(16).padStart(64, '0');
    const receipt = { sourceId: primary.sourceId, sourceVersion: primary.sourceVersion,
      query: params.keyword, requestedPage: page, requestFingerprint: hex, responseFingerprint: hex, candidateFingerprint: hex,
      state: page === 4 ? 'end' : 'next', ...(page === 4 ? {} : { nextPage: page + 1 }) };
    return { ...primary, books: page === 4 ? primary.books : [], pageReceipt: receipt };
  }, coreSources.slice(0, 1), true);
  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('Fixture novel');
  await waitFor(() => host.presentation().kind === 'empty' && !host.observeWriteLease().active);
  assert.deepEqual(pages, [1, 2, 3]);
  host.retry();
  await waitFor(() => host.presentation().kind === 'results' && !host.observeWriteLease().active);
  assert.deepEqual(pages, [1, 2, 3, 4]);
  host.close();
});

test('returning to the retained query keeps the grouped order and yields the selected focus once', async () => {
  const core = fixtureCore(params => {
    const wire = params.sourceId === primary.sourceId ? primary : alternate;
    return { ...wire, books: [wire.books[0], wire.books[0], { ...wire.books[0], bookId: 'another-book', title: 'Another work' }] };
  });
  let visible = true;
  const host = new SearchHost(() => core, () => visible, () => {});
  host.open();
  host.search('Fixture novel');
  await waitFor(() => host.presentation().kind === 'results' && !host.observeWriteLease().active);
  const view = host.viewState;
  const shelf = snapshot.bookshelf.membership.books;
  const rows = groupedSearchResults(host.presentation().results, shelf, 'Fixture novel');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].book.title, 'Fixture novel');
  assert.equal(rows[0].variants.length, 2);
  assert.equal(rows[0].inBookshelf, true);
  view.shownKeys = rows.map(row => row.key);
  view.anchorIndex = 1;
  view.rememberDetailResult(rows[1].key);
  visible = false;
  host.visibilityChanged();
  view.returnFromDetail();
  visible = true;
  host.resume();
  assert.equal(view.takeReturningResult(), rows[1].key);
  assert.equal(view.takeReturningResult(), '');
  assert.equal(view.anchorIndex, 1);
  assert.deepEqual(groupedSearchResults(host.presentation().results.slice().reverse(), shelf, 'Fixture novel', view.shownKeys)
    .map(row => row.key), view.shownKeys);
  host.close();
});

test('empty exhausted retry resets cursors and refreshSources rebuilds cursors with latest sources', async () => {
  let activeSources = coreSources.slice(0, 1);
  let calls = 0;
  const queriedSources: string[] = [];
  const core: SearchCore = {
    supportsCoreCapability: name => name === 'book.search.page-receipt.v1',
    request: async (method, params) => {
      if (method === 'source.list') return { data: { sources: activeSources } } as never;
      if (method === 'bookshelf.list') return { data: { books: [] } } as never;
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } } as never;
      if (method === 'search.history.add') return { data: {} } as never;
      if (method === 'book.search') {
        calls += 1;
        queriedSources.push(String(params.sourceId));
        const page = Number(params.page);
        const hex = page.toString(16).padStart(64, '0');
        const source = params.sourceId === alternate.sourceId ? alternate : primary;
        const receipt = { sourceId: source.sourceId, sourceVersion: source.sourceVersion,
          query: params.keyword, requestedPage: page, requestFingerprint: hex, responseFingerprint: hex, candidateFingerprint: hex,
          state: 'end' };
        return { data: { ...source, books: calls >= 2 && params.sourceId === alternate.sourceId ? alternate.books : [], pageReceipt: receipt } } as never;
      }
      throw new Error(`unexpected RPC ${method}`);
    },
  };
  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('Fixture novel');
  await waitFor(() => host.presentation().kind === 'empty' && !host.observeWriteLease().active);
  assert.deepEqual(queriedSources, [primary.sourceId]);
  // Exhausted empty retry should reset cursors and re-query page 1.
  host.retry();
  await waitFor(() => calls === 2 && !host.observeWriteLease().active);
  assert.deepEqual(queriedSources, [primary.sourceId, primary.sourceId]);
  // Returning from source management with a newly added source marks sourcesStale and rebuilds cursors on retry.
  activeSources = coreSources.slice();
  host.refreshSources();
  await waitFor(() => host.sources().length === 2);
  host.retry();
  await waitFor(() => host.presentation().kind === 'results' && !host.observeWriteLease().active);
  assert.ok(queriedSources.slice(2).includes(alternate.sourceId));
  host.close();
});

test('retry queries only failed or skipped sources when results exist and releases retrying if changed throws', async () => {
  let failPrimary = true;
  const queried: string[] = [];
  const core = fixtureCore(params => {
    queried.push(String(params.sourceId));
    if (params.sourceId === primary.sourceId && failPrimary) throw new Error('primary failed');
    return params.sourceId === primary.sourceId ? primary : alternate;
  });
  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('Fixture novel');
  await waitFor(() => host.presentation().kind === 'results' && !host.observeWriteLease().active);
  assert.equal(host.presentation().failedSourceCount, 1);
  queried.length = 0;
  failPrimary = false;
  host.retry();
  await waitFor(() => !host.observeWriteLease().active);
  assert.deepEqual(queried, [primary.sourceId]);
  assert.equal(host.presentation().failedSourceCount, 0);
  // Retrying again when results exist and no source failed/skipped performs zero online queries.
  queried.length = 0;
  host.retry();
  await waitFor(() => !host.observeWriteLease().active);
  assert.deepEqual(queried, []);
  host.close();

  // Verify local-failed + online-running retry settles pending/retrying even if observer throws in readLocal.
  let throwOnChanged = false;
  let localAttempts = 0;
  const online = Promise.withResolvers<Reply>();
  const guardedCore = fixtureCore(() => online.promise, coreSources.slice(0, 1), false, async () => {
    localAttempts += 1;
    if (localAttempts === 1) throw new Error('local down');
    await setImmediate();
    throwOnChanged = true;
    return { books: [] };
  });
  const guardedHost = new SearchHost(() => guardedCore, () => true, () => {
    if (throwOnChanged) {
      throwOnChanged = false;
      throw new Error('listener error');
    }
  });
  guardedHost.open();
  guardedHost.search('Fixture novel');
  await waitFor(() => guardedHost.presentation().localFailed);
  guardedHost.retry();
  await waitFor(() => localAttempts === 2);
  online.resolve(primary);
  await waitFor(() => !guardedHost.observeWriteLease().active);
  assert.equal(guardedHost.presentation().retrying, false);
  guardedHost.close();
});
