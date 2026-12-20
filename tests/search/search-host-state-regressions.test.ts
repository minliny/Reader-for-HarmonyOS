import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static currentOwner = undefined;
        static current() { return ReaderRuntimeOwner.currentOwner; }
        static isCurrent(owner) { return owner !== undefined && owner === ReaderRuntimeOwner.currentOwner; }
      }
    `,
  },
});

const { LibrarySearchPresentation } = await import('../../entry/src/main/ets/features/search/presentation/LibrarySearchPresentation.ets');
const { SearchHost } = await import('../../entry/src/main/ets/features/search/application/SearchHost.ts');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500 && !predicate(); turn += 1) await setImmediate();
  assert.ok(predicate(), 'search did not reach expected state');
}

function createRuntime(handler: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>) {
  const coordinator = {
    beginSearch() {},
    endSearch() {},
    setPreparationVisible() {},
    visibilityChanged() {},
    subscribe() { return () => {}; },
  };
  return {
    bookAcquisitions() { return coordinator; },
    supportsCoreCapability() { return false; },
    async request(method: string, params: Record<string, unknown>) {
      return { data: await handler(method, params) };
    },
  };
}

test('P1-H #1: retrying failed sources from input mode after editing keyword only reloads sources and never revives old search', async () => {
  let failSourceList = true;
  let sourceListCalls = 0;
  const searchedKeywords: string[] = [];

  const runtime = createRuntime(async (method, params) => {
    if (method === 'source.list') {
      sourceListCalls += 1;
      if (failSourceList) throw new Error('source list unavailable');
      return {
        sources: [{ sourceId: 's1', sourceVersion: 'v1', name: 'Source 1', enabled: true, bookSourceType: 0 }],
      };
    }
    if (method === 'bookshelf.list') return { books: [] };
    if (method === 'search.history.list') return { keywords: [], count: 0 };
    if (method === 'search.history.add') return {};
    if (method === 'book.search') {
      searchedKeywords.push(String(params['keyword'] ?? ''));
      return {
        sourceId: 's1',
        sourceVersion: 'v1',
        contentKind: 'text',
        books: [{ bookId: 'b1', title: `Hit for ${String(params['keyword'])}`, author: 'Author' }],
      };
    }
    throw new Error(`unexpected RPC ${method}`);
  });
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = runtime;

  const presentation = new LibrarySearchPresentation(() => true, () => false);
  presentation.mount();
  presentation.open(() => {});
  await waitFor(() => presentation.host.sourceState === 'failed');

  // Step 1: search 'old' while source.list fails.
  presentation.search('old');
  await waitFor(() => !presentation.host.isRunning() && presentation.host.presentation().kind === 'error');
  assert.deepEqual(searchedKeywords, []);

  // Step 2: return to edit mode and change keyword draft to 'new'.
  presentation.edit();
  assert.equal(presentation.mode, 'input');
  presentation.host.viewState.keywordDraft = 'new';

  // Step 3: source list recovers and user taps input-mode "暂时无法读取书源" retry.
  failSourceList = false;
  const callsBeforeSourceRetry = sourceListCalls;
  presentation.retrySources();
  await waitFor(() => presentation.host.sourceState === 'ready');
  await setImmediate();

  assert.equal(sourceListCalls, callsBeforeSourceRetry + 1);
  assert.deepEqual(searchedKeywords, [], 'input-mode source retry must never revive stopped old search');
  assert.equal(presentation.mode, 'input');
  assert.equal(presentation.host.isRunning(), false);
  assert.equal(presentation.host.viewState.keywordDraft, 'new');

  // Even calling retryOrResearch() while still in input mode must not revive 'old'.
  presentation.retryOrResearch();
  await setImmediate();
  assert.deepEqual(searchedKeywords, []);

  // Submitting 'new' searches only 'new'.
  presentation.search('new');
  await waitFor(() => !presentation.host.isRunning() && presentation.host.presentation().kind === 'results');
  assert.deepEqual(searchedKeywords, ['new']);
  presentation.close();
});

test('P1-H #2: search consumer and sourceState strictly discard stale source.list responses and errors', async () => {
  // Case A: stale source.list resolves AFTER fresh source.list succeeded; search awaited stale request and must consume fresh sources.
  {
    const staleList = Promise.withResolvers<Record<string, unknown>>();
    const freshList = Promise.withResolvers<Record<string, unknown>>();
    let listCall = 0;
    const searchedSources: string[] = [];

    const runtime = createRuntime(async (method, params) => {
      if (method === 'source.list') {
        listCall += 1;
        return listCall === 1 ? staleList.promise : freshList.promise;
      }
      if (method === 'bookshelf.list') return { books: [] };
      if (method === 'search.history.list') return { keywords: [], count: 0 };
      if (method === 'search.history.add') return {};
      if (method === 'book.search') {
        searchedSources.push(String(params['sourceId']));
        return {
          sourceId: String(params['sourceId']),
          sourceVersion: 'v2',
          contentKind: 'text',
          books: [{ bookId: 'b-fresh', title: 'Fresh Book', author: 'Author' }],
        };
      }
      throw new Error(`unexpected RPC ${method}`);
    });
    const host = new SearchHost(() => runtime as never, () => true, () => {});
    host.open();
    await waitFor(() => listCall === 1);

    // Search starts while request #1 is still in flight, so online() enters readSources(false).
    host.search('novel');
    await setImmediate();

    // Request #2 supersedes request #1 with removed/disabled source gone and fresh source active.
    host.refreshSources();
    await waitFor(() => listCall === 2);

    // Stale #1 resolves first while #2 is still in flight: must NOT return stale sources to search consumer.
    staleList.resolve({
      sources: [{ sourceId: 'removed-source', sourceVersion: 'v1', name: 'Removed', enabled: true, bookSourceType: 0 }],
    });
    await setImmediate();
    assert.deepEqual(searchedSources, [], 'stale source.list must not be consumed while newer generation is in flight');

    // Fresh #2 resolves: search consumer must search fresh-source only.
    freshList.resolve({
      sources: [{ sourceId: 'fresh-source', sourceVersion: 'v2', name: 'Fresh', enabled: true, bookSourceType: 0 }],
    });
    await waitFor(() => !host.presentation().running);
    assert.deepEqual(searchedSources, ['fresh-source']);
    assert.deepEqual(host.sources().map((s) => s.sourceId), ['fresh-source']);
    host.close();
  }

  // Case B: stale source.list REJECTS AFTER fresh source.list already became ready; must neither corrupt sourceState nor fail search.
  {
    const staleList = Promise.withResolvers<Record<string, unknown>>();
    const freshList = Promise.withResolvers<Record<string, unknown>>();
    let listCall = 0;
    const searchedSources: string[] = [];

    const runtime = createRuntime(async (method, params) => {
      if (method === 'source.list') {
        listCall += 1;
        return listCall === 1 ? staleList.promise : freshList.promise;
      }
      if (method === 'bookshelf.list') return { books: [] };
      if (method === 'search.history.list') return { keywords: [], count: 0 };
      if (method === 'search.history.add') return {};
      if (method === 'book.search') {
        searchedSources.push(String(params['sourceId']));
        return {
          sourceId: String(params['sourceId']),
          sourceVersion: 'v2',
          contentKind: 'text',
          books: [{ bookId: 'b-ok', title: 'OK', author: 'A' }],
        };
      }
      throw new Error(`unexpected RPC ${method}`);
    });
    const host = new SearchHost(() => runtime as never, () => true, () => {});
    host.open();
    await waitFor(() => listCall === 1);

    host.search('novel');
    await setImmediate();

    host.refreshSources();
    await waitFor(() => listCall === 2);

    freshList.resolve({
      sources: [{ sourceId: 'fresh-source', sourceVersion: 'v2', name: 'Fresh', enabled: true, bookSourceType: 0 }],
    });
    await waitFor(() => host.sourceState === 'ready' && !host.presentation().running);

    // Now the stale #1 rejects!
    staleList.reject(new Error('stale source.list timeout'));
    await setImmediate();

    assert.equal(host.sourceState, 'ready');
    assert.equal(host.presentation().sourcesFailed, false);
    assert.deepEqual(searchedSources, ['fresh-source']);
    host.close();
  }

  // Case C: fresh source.list REJECTS, then stale source.list RESOLVES late: must keep failed state and never search stale sources.
  {
    const staleList = Promise.withResolvers<Record<string, unknown>>();
    const freshList = Promise.withResolvers<Record<string, unknown>>();
    let listCall = 0;
    const searchedSources: string[] = [];

    const runtime = createRuntime(async (method, params) => {
      if (method === 'source.list') {
        listCall += 1;
        return listCall === 1 ? staleList.promise : freshList.promise;
      }
      if (method === 'bookshelf.list') return { books: [] };
      if (method === 'search.history.list') return { keywords: [], count: 0 };
      if (method === 'search.history.add') return {};
      if (method === 'book.search') {
        searchedSources.push(String(params['sourceId']));
        return { sourceId: String(params['sourceId']), books: [] };
      }
      throw new Error(`unexpected RPC ${method}`);
    });
    const host = new SearchHost(() => runtime as never, () => true, () => {});
    host.open();
    await waitFor(() => listCall === 1);

    host.search('novel');
    await setImmediate();

    host.refreshSources();
    await waitFor(() => listCall === 2);

    freshList.reject(new Error('fresh source.list failed'));
    await waitFor(() => host.sourceState === 'failed' && !host.presentation().running);

    staleList.resolve({
      sources: [{ sourceId: 'removed-source', sourceVersion: 'v1', name: 'Removed', enabled: true, bookSourceType: 0 }],
    });
    await setImmediate();

    assert.equal(host.sourceState, 'failed');
    assert.equal(host.presentation().sourcesFailed, true);
    assert.deepEqual(searchedSources, []);
    host.close();
  }
});

test('P1-H #3: local shelf hits do not mask online source-list failure and results projection exposes distinct recovery state', async () => {
  let sourceMode: 'fail' | 'empty' | 'ready' = 'fail';
  const runtime = createRuntime(async (method, params) => {
    if (method === 'source.list') {
      if (sourceMode === 'fail') throw new Error('source.list failed');
      if (sourceMode === 'empty') return { sources: [] };
      return { sources: [{ sourceId: 's1', sourceVersion: 'v1', name: 'Online S1', enabled: true, bookSourceType: 0 }] };
    }
    if (method === 'bookshelf.list') {
      return {
        books: [{
          sourceId: 'local',
          bookId: 'local-1',
          title: 'Local Treasure',
          author: 'Local Author',
        }],
      };
    }
    if (method === 'search.history.list') return { keywords: [], count: 0 };
    if (method === 'search.history.add') return {};
    if (method === 'book.search') {
      return {
        sourceId: String(params['sourceId']),
        sourceVersion: 'v1',
        contentKind: 'text',
        books: [{ bookId: 'online-1', title: 'Online Treasure', author: 'Online Author' }],
      };
    }
    throw new Error(`unexpected RPC ${method}`);
  });
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = runtime;

  // Baseline: 0 enabled online sources + local hit -> sourcesFailed is false.
  sourceMode = 'empty';
  const emptyOnline = new LibrarySearchPresentation(() => true, () => false);
  emptyOnline.mount();
  emptyOnline.open(() => {});
  await waitFor(() => emptyOnline.host.sourceState === 'ready');
  emptyOnline.search('Local');
  await waitFor(() => !emptyOnline.host.isRunning());
  const emptySnap = emptyOnline.host.presentation();
  const emptyStatus = emptyOnline.resultsStatus(emptySnap.results.length);
  assert.equal(emptySnap.kind, 'results');
  assert.equal(emptySnap.results.length, 1);
  assert.equal(emptySnap.sourcesFailed, false);
  assert.equal(emptyStatus.onlineSourcesFailed, false);
  emptyOnline.close();

  // Failure: online source.list fails + local hit -> local hit preserved, sourcesFailed is true & projection clearly distinct.
  sourceMode = 'fail';
  const failedOnline = new LibrarySearchPresentation(() => true, () => false);
  failedOnline.mount();
  failedOnline.open(() => {});
  await waitFor(() => failedOnline.host.sourceState === 'failed');
  failedOnline.search('Local');
  await waitFor(() => !failedOnline.host.isRunning());
  const failedSnap = failedOnline.host.presentation();
  const failedStatus = failedOnline.resultsStatus(failedSnap.results.length);

  assert.equal(failedSnap.kind, 'results');
  assert.deepEqual(failedSnap.results.map((b) => b.bookId), ['local-1']);
  assert.equal(failedSnap.sourcesFailed, true);
  assert.equal(failedStatus.onlineSourcesFailed, true);
  assert.notEqual(failedStatus.summaryText, emptyStatus.summaryText);
  assert.ok(failedStatus.onlineSourceFailureTitle.length > 0);
  assert.ok(failedStatus.onlineSourceFailureMessage.length > 0);
  assert.ok(failedStatus.onlineSourceRetryLabel.length > 0);

  // Recovering via results-mode retryOrResearch() reloads sources, runs online search, clears sourcesFailed, and keeps local hit.
  sourceMode = 'ready';
  failedOnline.retryOrResearch();
  await waitFor(() => !failedOnline.host.isRunning() && failedOnline.host.presentation().results.length === 2);
  const recoveredSnap = failedOnline.host.presentation();
  const recoveredStatus = failedOnline.resultsStatus(recoveredSnap.results.length);
  assert.equal(recoveredSnap.sourcesFailed, false);
  assert.equal(recoveredStatus.onlineSourcesFailed, false);
  assert.deepEqual(recoveredSnap.results.map((b) => b.bookId), ['local-1', 'online-1']);
  failedOnline.close();
});
