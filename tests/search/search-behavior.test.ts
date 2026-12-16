import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { SearchHost, SearchReturnState } from '../../entry/src/main/ets/features/search/application/SearchHost.ts';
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

test('unversioned source pins the first validated receipt to this cursor and rejects a later version', async () => {
  const calls: unknown[] = [];
  const core = fixtureCore(params => {
    calls.push(params.expectedSourceVersion);
    const page = Number(params.page);
    const version = page === 1 ? 'rule-before' : 'rule-after';
    const hex = String(page).padStart(64, '0');
    return { ...primary, sourceVersion: version, books: page === 1 ? [] : primary.books,
      pageReceipt: { sourceId: primary.sourceId, sourceVersion: version, query: params.keyword, requestedPage: page,
        state: page === 1 ? 'next' : 'end', ...(page === 1 ? { nextPage: 2 } : {}),
        requestFingerprint: hex, responseFingerprint: hex, candidateFingerprint: hex } };
  }, [{ ...coreSources[0], sourceVersion: undefined }], true);
  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  host.search('Fixture novel');
  await waitFor(() => calls.length === 2 && !host.observeWriteLease().active);
  assert.deepEqual(calls, [undefined, 'rule-before']);
  assert.equal(host.presentation().failedSourceCount, 1);
  assert.notEqual(host.presentation().kind, 'results');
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
  assert.deepEqual(rows[1].variants.map(book => book.sourceId).sort(), [primary.sourceId, alternate.sourceId].sort());
  assert.ok(rows[1].variants.every(book => book.bookId === 'another-book'));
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

test('first local hit publishes immediately, remote hits share a 150 ms trailing window and completion flushes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const replies = [primary, alternate, snapshot.search.responses[2]];
  const sources = replies.map(row => ({ ...coreSources[0], sourceId: row.sourceId, sourceVersion: row.sourceVersion }));
  const pending = replies.map(() => Promise.withResolvers<Reply>());
  const local = Promise.withResolvers<Reply>();
  const core = fixtureCore(params => pending[replies.findIndex(row => row.sourceId === params.sourceId)].promise,
    sources, false, () => local.promise);
  const published: Array<[number, boolean]> = [];
  const host = new SearchHost(() => core, () => true, () => {
    const view = host.presentation();
    if (view.results.length) published.push([view.results.length, view.running]);
  });
  host.open();
  host.search('Fixture novel');
  await waitFor(() => host.presentation().total === 3);
  local.resolve({ books: [{ sourceId: 'local', bookId: 'local-id', title: 'Fixture novel' }] });
  await waitFor(() => host.presentation().results.length === 1);
  assert.deepEqual(published, [[1, true]]);
  pending[0].resolve(primary);
  await waitFor(() => host.presentation().results.length === 2);
  t.mock.timers.tick(100);
  pending[1].resolve(alternate);
  await waitFor(() => host.presentation().results.length === 3);
  t.mock.timers.tick(49);
  assert.deepEqual(published, [[1, true]]);
  t.mock.timers.tick(1);
  assert.deepEqual(published, [[1, true], [3, true]]);
  pending[2].resolve(replies[2]);
  await waitFor(() => !host.presentation().running);
  assert.deepEqual(published, [[1, true], [3, true], [4, false]]);
  t.mock.timers.tick(150);
  assert.equal(published.length, 3);
  host.close();
});

for (const action of ['stop', 'close', 'replace'] as const) {
  test(`first remote hit bypasses progress and ${action} retires the pending trailing publication`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const first = Promise.withResolvers<Reply>(), second = Promise.withResolvers<Reply>();
    const local = Promise.withResolvers<Reply>(), replacement = Promise.withResolvers<Reply>();
    const core = fixtureCore(params => params.keyword === 'replacement' ? replacement.promise :
      params.sourceId === primary.sourceId ? first.promise : second.promise, coreSources, false, () => local.promise);
    const publications: number[] = [];
    const host = new SearchHost(() => core, () => true, () => { publications.push(host.presentation().results.length); });
    host.open();
    host.search('Fixture novel');
    await waitFor(() => host.presentation().total === 2);
    publications.length = 0;
    t.mock.timers.tick(50);
    first.resolve(primary);
    await waitFor(() => host.presentation().results.length === 1);
    second.resolve(alternate);
    await waitFor(() => host.presentation().results.length === 2);
    t.mock.timers.tick(100);
    assert.deepEqual(publications, [1]);
    if (action === 'replace') host.search('replacement');
    else if (action === 'stop') host.stop();
    else host.close();
    assert.deepEqual(publications, action === 'stop' ? [1, 2] : action === 'replace' ? [1, 0] : [1]);
    const count = publications.length;
    local.resolve({ books: [] });
    await setImmediate();
    t.mock.timers.tick(50);
    assert.equal(publications.length, count);
    host.close();
    replacement.resolve(primary);
    await setImmediate();
    t.mock.timers.tick(150);
    assert.equal(publications.length, count);
  });
}

test('late exact title and author outrank retained results without disturbing their relative order', async () => {
  const core = fixtureCore(() => ({ ...primary, books: [
    { ...primary.books[0], bookId: 'partial', title: 'Other Fixture novel' },
    { ...primary.books[0], bookId: 'prefix', title: 'Fixture novel part II' },
    { ...primary.books[0], bookId: 'author', title: 'Other title', author: '作者：Fixture novel' },
    { ...primary.books[0], bookId: 'title', title: 'Fixture novel' },
    { ...primary.books[0], bookId: 'later', title: 'Fixture novel part III' },
  ] }), coreSources.slice(0, 1));
  const host = new SearchHost(() => core, () => true, () => {});
  host.open();
  const query = '  FIXTURE novel ';
  host.search(query);
  await waitFor(() => !host.presentation().running);
  const books = host.presentation().results;
  const prior = groupedSearchResults(books.slice(0, 2), [], query).reverse().map(row => row.key);
  const withAuthor = groupedSearchResults(books.slice(0, 3), [], query, prior);
  assert.deepEqual(withAuthor.map(row => row.book.bookId), ['author', 'partial', 'prefix']);
  const withTitle = groupedSearchResults(books, [], query, withAuthor.map(row => row.key));
  assert.deepEqual(withTitle.map(row => row.book.bookId), ['title', 'author', 'partial', 'prefix', 'later']);
  host.close();
});

test('search return follows the visible work across late exact hits and keeps the top at zero', () => {
  const view = new SearchReturnState();
  view.updateShownKeys(['a', 'b', 'c']);
  view.anchorIndex = 1;
  view.updateShownKeys(['author', 'a', 'b', 'c']);
  assert.equal(view.anchorIndex, 2);
  view.updateShownKeys(['title', 'author', 'a', 'b', 'c']);
  assert.equal(view.anchorIndex, 3);
  view.updateShownKeys(['other']);
  assert.equal(view.anchorIndex, 0);
  view.updateShownKeys(['exact', 'other']);
  assert.equal(view.anchorIndex, 0);
});
