import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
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

const { BookRequestNotDispatchedError, BookRequestScheduler } = await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
const { LibrarySearchPresentation } = await import('../../entry/src/main/ets/features/search/presentation/LibrarySearchPresentation.ets');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

async function waitFor(predicate: () => boolean, message = 'search did not reach expected state'): Promise<void> {
  for (let turn = 0; turn < 500 && !predicate(); turn += 1) await setImmediate();
  assert.ok(predicate(), message);
}

interface DeferredResult {
  resolve: (data: JsonObject) => void;
  reject: (error: Error) => void;
}

function makeSources(count: number, version = 'v1') {
  return Array.from({ length: count }, (_, index) => ({
    sourceId: `src-${index + 1}`,
    sourceVersion: version,
    name: `Source ${index + 1}`,
    enabled: true,
    bookSourceType: 0,
  }));
}

function createScheduledHarness(
  onSourceList: (call: number) => Promise<JsonObject>,
) {
  let listCall = 0;
  const dispatchedSearchSources: string[] = [];
  const cancelledSearchSources: string[] = [];
  const inFlightSearch = new Map<string, DeferredResult>();
  const inFlightDetails = new Map<string, DeferredResult>();
  const sourceVersions = new Map<string, string>();

  const execute = async (method: string, params: JsonObject, _options: BookRequestOptions): Promise<ReaderCoreResultEvent> => {
    if (method === 'source.list') {
      listCall += 1;
      const data = await onSourceList(listCall);
      const rows = data['sources'];
      if (Array.isArray(rows)) {
        sourceVersions.clear();
        for (const row of rows) {
          if (row !== null && typeof row === 'object' && !Array.isArray(row)) {
            const obj = row as JsonObject;
            if (obj['enabled'] === true && typeof obj['sourceId'] === 'string' && typeof obj['sourceVersion'] === 'string') {
              sourceVersions.set(obj['sourceId'], obj['sourceVersion']);
            }
          }
        }
      }
      return { data } as ReaderCoreResultEvent;
    }
    if (method === 'bookshelf.list') {
      return {
        data: {
          books: [{
            sourceId: 'local',
            bookId: 'local-1',
            title: 'Local Anchor',
            author: 'Local Author',
          }],
        },
      } as ReaderCoreResultEvent;
    }
    if (method === 'search.history.list') return { data: { keywords: [], count: 0 } } as ReaderCoreResultEvent;
    if (method === 'search.history.add') return { data: {} } as ReaderCoreResultEvent;
    if (method === 'book.search') {
      const sid = String(params['sourceId']);
      const key = `${sid}:${String(params['expectedSourceVersion'] ?? sourceVersions.get(sid) ?? '')}`;
      dispatchedSearchSources.push(sid);
      const deferred = Promise.withResolvers<JsonObject>();
      inFlightSearch.set(key, deferred);
      inFlightSearch.set(sid, deferred);
      return { data: await deferred.promise } as ReaderCoreResultEvent;
    }
    if (method === 'book.detail') {
      const key = `${String(params['sourceId'])}:${String(params['bookId'])}`;
      const deferred = Promise.withResolvers<JsonObject>();
      inFlightDetails.set(key, deferred);
      return { data: await deferred.promise } as ReaderCoreResultEvent;
    }
    throw new Error(`unexpected RPC ${method}`);
  };

  const scheduler = new BookRequestScheduler(execute);
  const coordinator = {
    beginSearch() {},
    endSearch() {},
    setPreparationVisible() {},
    visibilityChanged() { scheduler.visibilityChanged(); },
    subscribe() { return () => {}; },
  };
  const runtime = {
    bookAcquisitions() { return coordinator; },
    supportsCoreCapability() { return false; },
    visibilityChanged() { scheduler.visibilityChanged(); },
    request(method: string, params: JsonObject, options: BookRequestOptions = {}): Promise<ReaderCoreResultEvent> {
      if (method === 'book.search' || method === 'book.detail') {
        const sid = String(params['sourceId'] ?? '');
        const priority = method === 'book.detail' ? 'foreground' : 'search';
        const pending = scheduler.request(method, params, options, sourceVersions.get(sid) ?? '', priority);
        if (method === 'book.search') {
          void pending.catch((error: unknown): void => {
            if (error instanceof BookRequestNotDispatchedError) cancelledSearchSources.push(sid);
          });
        }
        return pending;
      }
      return execute(method, params, options);
    },
  };

  return {
    scheduler,
    runtime,
    dispatchedSearchSources,
    cancelledSearchSources,
    inFlightSearch,
    inFlightDetails,
    getListCall: () => listCall,
    startForegroundDetail(sourceId = 'detail-src', bookId = 'detail-book') {
      return runtime.request('book.detail', { sourceId, bookId }, {});
    },
    resolveSearch(sourceId: string, bookId: string, version = 'v1', keyOverride?: string) {
      const lookup = keyOverride ?? sourceId;
      const deferred = inFlightSearch.get(lookup);
      assert.ok(deferred, `missing in-flight search for ${lookup}`);
      deferred.resolve({
        sourceId,
        sourceVersion: version,
        contentKind: 'text',
        books: [{ bookId, title: `Hit ${bookId}`, author: 'Author' }],
      });
    },
  };
}

test('R2-D #1: 9th search request queued behind foreground detail is NOT dispatched when returning to search with source.list loading and foreground releases', async () => {
  const initialSources = makeSources(9);
  const deferredList2 = Promise.withResolvers<JsonObject>();
  let visible = true;

  const harness = createScheduledHarness(async (call) => {
    if (call === 1) return { sources: initialSources };
    if (call === 2) return deferredList2.promise;
    return { sources: [initialSources[8]] };
  });
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = harness.runtime;

  const presentation = new LibrarySearchPresentation(() => visible, () => false);
  presentation.mount();
  presentation.open(() => {});
  await waitFor(() => presentation.host.sourceState === 'ready');

  presentation.search('Anchor');
  await waitFor(() => harness.dispatchedSearchSources.length === 8);
  assert.equal(harness.dispatchedSearchSources.includes('src-9'), false);

  // Foreground book.detail occupies slot 9 while 8 searches are active.
  const detailPromise = harness.startForegroundDetail();
  await waitFor(() => harness.inFlightDetails.has('detail-src:detail-book'));

  // src-1 finishes -> scheduler.active drops from 9 to 8 (7 search + 1 foreground),
  // so SearchHost submits src-9 into BookRequestScheduler.queue waiting for foreground slot release.
  harness.resolveSearch('src-1', 'hit-1');
  await waitFor(() => presentation.host.presentation().results.some(b => b.bookId === 'hit-1'));

  // User navigates to source management and returns while source.list #2 is loading.
  visible = false;
  presentation.host.visibilityChanged();
  harness.scheduler.visibilityChanged();
  visible = true;
  presentation.returnFromSourceManagement();
  await waitFor(() => harness.getListCall() === 2);

  // Foreground detail releases its slot while source.list #2 is still loading!
  harness.inFlightDetails.get('detail-src:detail-book')!.resolve({ bookId: 'detail-book', title: 'Detail' });
  await detailPromise;
  await setImmediate();
  await setImmediate();

  assert.equal(
    harness.dispatchedSearchSources.includes('src-9'),
    false,
    '9th queued source must NOT be dispatched from BookRequestScheduler while source.list is loading',
  );

  // Clean up remaining pending requests.
  deferredList2.resolve({ sources: [] });
  for (let i = 2; i <= 8; i += 1) harness.resolveSearch(`src-${i}`, `hit-${i}`);
  await waitFor(() => !presentation.host.isRunning());
  presentation.close();
  harness.scheduler.close();
});

test('R2-D #2: 9th search request queued behind foreground detail is NOT dispatched when source.list refresh fails and foreground releases', async () => {
  const initialSources = makeSources(9);
  const deferredList2 = Promise.withResolvers<JsonObject>();
  let visible = true;

  const harness = createScheduledHarness(async (call) => {
    if (call === 1) return { sources: initialSources };
    if (call === 2) return deferredList2.promise;
    return { sources: [initialSources[8]] };
  });
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = harness.runtime;

  const presentation = new LibrarySearchPresentation(() => visible, () => false);
  presentation.mount();
  presentation.open(() => {});
  await waitFor(() => presentation.host.sourceState === 'ready');

  presentation.search('Anchor');
  await waitFor(() => harness.dispatchedSearchSources.length === 8);

  const detailPromise = harness.startForegroundDetail();
  await waitFor(() => harness.inFlightDetails.has('detail-src:detail-book'));

  harness.resolveSearch('src-1', 'hit-1');
  await waitFor(() => presentation.host.presentation().results.some(b => b.bookId === 'hit-1'));

  visible = false;
  presentation.host.visibilityChanged();
  harness.scheduler.visibilityChanged();
  visible = true;
  presentation.returnFromSourceManagement();
  await waitFor(() => harness.getListCall() === 2);

  // source.list #2 fails BEFORE foreground detail releases its slot.
  deferredList2.reject(new Error('source.list failed on return'));
  await waitFor(() => presentation.host.sourceState === 'failed');

  // Foreground detail releases its slot now.
  harness.inFlightDetails.get('detail-src:detail-book')!.resolve({ bookId: 'detail-book', title: 'Detail' });
  await detailPromise;
  await setImmediate();
  await setImmediate();

  assert.equal(
    harness.dispatchedSearchSources.includes('src-9'),
    false,
    '9th queued source must NOT be dispatched when source.list refresh failed',
  );

  // Settle in-flight src-2..8: late responses must be discarded and search must finish with sourcesFailed.
  for (let i = 2; i <= 8; i += 1) harness.resolveSearch(`src-${i}`, `late-${i}`);
  await waitFor(() => !presentation.host.isRunning());

  const snap = presentation.host.presentation();
  assert.equal(snap.sourcesFailed, true);
  assert.equal(harness.cancelledSearchSources.includes('src-9'), true, 'failed source.list must cancel queued src-9 in scheduler');
  assert.equal(snap.results.some(b => b.bookId === 'local-1'), true);
  for (let i = 2; i <= 8; i += 1) {
    assert.equal(snap.results.some(b => b.bookId === `late-${i}`), false, `late-${i} must be discarded after source.list failure`);
  }

  // Subsequent recovery via retryOrResearch() reloads valid src-9 and dispatches it cleanly.
  presentation.retryOrResearch();
  await waitFor(() => harness.dispatchedSearchSources.includes('src-9'));
  harness.resolveSearch('src-9', 'recovered-9');
  await waitFor(() => !presentation.host.isRunning());
  assert.equal(presentation.host.presentation().results.some(b => b.bookId === 'recovered-9'), true);
  presentation.close();
  harness.scheduler.close();
});

test('R2-D #3: empty or removed/disabled/version-changed source.list cancels queued 9th request without dispatch, prunes stale results, and preserves local hits', async () => {
  // Part A: source.list #2 returns empty after foreground slot released during loading.
  {
    const initialSources = makeSources(9);
    const deferredList2 = Promise.withResolvers<JsonObject>();
    let visible = true;

    const harness = createScheduledHarness(async (call) => {
      if (call === 1) return { sources: initialSources };
      return deferredList2.promise;
    });
    (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = harness.runtime;

    const presentation = new LibrarySearchPresentation(() => visible, () => false);
    presentation.mount();
    presentation.open(() => {});
    await waitFor(() => presentation.host.sourceState === 'ready');

    presentation.search('Anchor');
    await waitFor(() => harness.dispatchedSearchSources.length === 8);
    const detailPromise = harness.startForegroundDetail();
    await waitFor(() => harness.inFlightDetails.has('detail-src:detail-book'));

    harness.resolveSearch('src-1', 'hit-1');
    await waitFor(() => presentation.host.presentation().results.some(b => b.bookId === 'hit-1'));

    visible = false;
    presentation.host.visibilityChanged();
    harness.scheduler.visibilityChanged();
    visible = true;
    presentation.returnFromSourceManagement();
    await waitFor(() => harness.getListCall() === 2);

    // Release foreground slot while still loading.
    harness.inFlightDetails.get('detail-src:detail-book')!.resolve({ bookId: 'detail-book', title: 'Detail' });
    await detailPromise;
    await setImmediate();
    assert.equal(harness.dispatchedSearchSources.includes('src-9'), false);

    // Now source.list #2 resolves empty!
    deferredList2.resolve({ sources: [] });
    for (let i = 2; i <= 8; i += 1) harness.resolveSearch(`src-${i}`, `late-${i}`);
    await waitFor(() => !presentation.host.isRunning());

    assert.equal(harness.dispatchedSearchSources.includes('src-9'), false, '9th source must be cancelled without dispatch');
    assert.equal(harness.cancelledSearchSources.includes('src-9'), true, 'scheduler must cancel queued 9th source on empty source.list');
    const snap = presentation.host.presentation();
    assert.deepEqual(snap.results.map(b => b.bookId), ['local-1'], 'stale online hits must be pruned while local hit stays');
    assert.equal(snap.total, 0);
    presentation.close();
    harness.scheduler.close();
  }

  // Part B: source.list #2 disables src-9, removes src-1, and bumps src-8 v1 -> v2.
  {
    const initialSources = makeSources(9, 'v1');
    const deferredList2 = Promise.withResolvers<JsonObject>();
    let visible = true;

    const harness = createScheduledHarness(async (call) => {
      if (call === 1) return { sources: initialSources };
      return deferredList2.promise;
    });
    (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = harness.runtime;

    const presentation = new LibrarySearchPresentation(() => visible, () => false);
    presentation.mount();
    presentation.open(() => {});
    await waitFor(() => presentation.host.sourceState === 'ready');

    presentation.search('Anchor');
    await waitFor(() => harness.dispatchedSearchSources.length === 8);
    const detailPromise = harness.startForegroundDetail();
    await waitFor(() => harness.inFlightDetails.has('detail-src:detail-book'));

    harness.resolveSearch('src-1', 'hit-1');
    await waitFor(() => presentation.host.presentation().results.some(b => b.bookId === 'hit-1'));

    visible = false;
    presentation.host.visibilityChanged();
    harness.scheduler.visibilityChanged();
    visible = true;
    presentation.returnFromSourceManagement();
    await waitFor(() => harness.getListCall() === 2);

    harness.inFlightDetails.get('detail-src:detail-book')!.resolve({ bookId: 'detail-book', title: 'Detail' });
    await detailPromise;
    await setImmediate();
    assert.equal(harness.dispatchedSearchSources.includes('src-9'), false);

    // Resolve with: src-1 removed, src-2..7 kept v1, src-8 bumped to v2, src-9 disabled.
    const nextSources = [
      ...initialSources.slice(1, 7),
      { sourceId: 'src-8', sourceVersion: 'v2', name: 'Source 8', enabled: true, bookSourceType: 0 },
      { sourceId: 'src-9', sourceVersion: 'v1', name: 'Source 9', enabled: false, bookSourceType: 0 },
    ];
    deferredList2.resolve({ sources: nextSources });

    // Resolve old in-flight src-2..7 and old src-8(v1).
    for (let i = 2; i <= 7; i += 1) harness.resolveSearch(`src-${i}`, `hit-${i}`, 'v1', `src-${i}:v1`);
    harness.resolveSearch('src-8', 'stale-8-v1', 'v1', 'src-8:v1');

    // Wait for new src-8(v2) to dispatch and resolve it.
    await waitFor(() => harness.inFlightSearch.has('src-8:v2'));
    harness.resolveSearch('src-8', 'fresh-8-v2', 'v2', 'src-8:v2');
    await waitFor(() => !presentation.host.isRunning());

    assert.equal(harness.dispatchedSearchSources.includes('src-9'), false, 'disabled src-9 must be cancelled without dispatch');
    assert.equal(harness.cancelledSearchSources.includes('src-9'), true, 'scheduler must cancel disabled src-9');
    const ids = presentation.host.presentation().results.map(b => b.bookId);
    assert.equal(ids.includes('local-1'), true);
    assert.equal(ids.includes('hit-1'), false, 'removed src-1 stale hit must be pruned');
    assert.equal(ids.includes('stale-8-v1'), false, 'version-bumped src-8 v1 hit must be discarded');
    assert.equal(ids.includes('fresh-8-v2'), true, 'src-8 v2 hit must be admitted');
    presentation.close();
    harness.scheduler.close();
  }
});

test('R2-D #4: queued 9th search request resumes and dispatches normally once new source.list confirms it is still valid and unchanged', async () => {
  const initialSources = makeSources(9, 'v1');
  const deferredList2 = Promise.withResolvers<JsonObject>();
  let visible = true;

  const harness = createScheduledHarness(async (call) => {
    if (call === 1) return { sources: initialSources };
    if (call === 2) return deferredList2.promise;
    return { sources: [initialSources[8]] };
  });
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = harness.runtime;

  const presentation = new LibrarySearchPresentation(() => visible, () => false);
  presentation.mount();
  presentation.open(() => {});
  await waitFor(() => presentation.host.sourceState === 'ready');

  presentation.search('Anchor');
  await waitFor(() => harness.dispatchedSearchSources.length === 8);

  const detailPromise = harness.startForegroundDetail();
  await waitFor(() => harness.inFlightDetails.has('detail-src:detail-book'));

  harness.resolveSearch('src-1', 'hit-1');
  await waitFor(() => presentation.host.presentation().results.some(b => b.bookId === 'hit-1'));

  visible = false;
  presentation.host.visibilityChanged();
  harness.scheduler.visibilityChanged();
  visible = true;
  presentation.returnFromSourceManagement();
  await waitFor(() => harness.getListCall() === 2);

  // Foreground slot releases while source.list #2 is still loading: src-9 must wait!
  harness.inFlightDetails.get('detail-src:detail-book')!.resolve({ bookId: 'detail-book', title: 'Detail' });
  await detailPromise;
  await setImmediate();
  await setImmediate();
  assert.equal(harness.dispatchedSearchSources.includes('src-9'), false, 'src-9 must wait while source.list is loading');

  // Now source.list #2 resolves with src-9 still valid and unchanged.
  deferredList2.resolve({ sources: initialSources });

  // src-9 must now resume and dispatch through BookRequestScheduler without any extra user action!
  await waitFor(() => harness.dispatchedSearchSources.includes('src-9'), 'valid unchanged src-9 should resume dispatch');
  for (let i = 2; i <= 9; i += 1) harness.resolveSearch(`src-${i}`, `hit-${i}`);
  await waitFor(() => !presentation.host.isRunning());

  const ids = presentation.host.presentation().results.map(b => b.bookId);
  assert.equal(ids.includes('local-1'), true);
  assert.equal(ids.includes('hit-9'), true);
  presentation.close();
  harness.scheduler.close();
});

test('GM08: a hidden refresh that removes one finished source keeps the ninth source pending until return', async () => {
  const sources = makeSources(9);
  const enabled = sources.slice(1);
  let visible = true;
  const harness = createScheduledHarness(async call => ({
    sources: call === 1 ? sources : [{ ...sources[0], enabled: false }, ...enabled],
  }));
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = harness.runtime;
  const presentation = new LibrarySearchPresentation(() => visible, () => false);
  const host = presentation.host;
  presentation.mount();
  presentation.open(() => {});
  try {
    await waitFor(() => host.sourceState === 'ready');
    presentation.search('Anchor');
    await waitFor(() => harness.dispatchedSearchSources.length === 8);
    visible = false;
    host.visibilityChanged();
    for (let i = 1; i <= 8; i += 1) harness.resolveSearch(`src-${i}`, `hit-${i}`);
    await waitFor(() => host.presentation().scanned === 8);

    // A source mutation publishes the reset while management still covers search.
    host.refreshCandidates({ reset: true, identities: [] });
    await waitFor(() => harness.getListCall() === 2 && host.sourceState === 'ready');
    const hidden = host.presentation();
    assert.equal(hidden.total, 8);
    assert.equal(hidden.scanned, 7);
    assert.equal(hidden.results.some(book => book.bookId === 'hit-1'), false);
    assert.equal(hidden.results.some(book => book.bookId === 'local-1'), true);
    for (let i = 2; i <= 8; i += 1) {
      assert.equal(hidden.results.some(book => book.bookId === `hit-${i}`), true, `hit-${i} must stay retained while hidden`);
    }
    assert.equal(hidden.running, true, 'the ninth source still needs a worker');
    assert.equal(harness.dispatchedSearchSources.length, 8);

    visible = true;
    presentation.returnFromSourceManagement();
    await waitFor(() => harness.inFlightSearch.has('src-9'));
    harness.resolveSearch('src-9', 'hit-9');
    await waitFor(() => !host.isRunning());
    assert.equal(harness.getListCall(), 3);
    assert.deepEqual(harness.dispatchedSearchSources, sources.map(source => source.sourceId));
    const finalSnap = host.presentation();
    assert.equal(finalSnap.scanned, 8);
    assert.equal(finalSnap.results.some(book => book.bookId === 'hit-1'), false);
    assert.equal(finalSnap.results.some(book => book.bookId === 'local-1'), true);
    for (let i = 2; i <= 9; i += 1) {
      assert.equal(finalSnap.results.some(book => book.bookId === `hit-${i}`), true, `hit-${i} must be present after return`);
    }
  } finally {
    presentation.close();
    harness.scheduler.close();
  }
});

test('GM08: >8 sources preserve initial wave order and dispatch trailing sources after slot release without duplicates', async () => {
  const sources = makeSources(12, 'v1');
  const harness = createScheduledHarness(async () => ({ sources }));
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = harness.runtime;

  const presentation = new LibrarySearchPresentation(() => true, () => false);
  presentation.mount();
  presentation.open(() => {});
  try {
    await waitFor(() => presentation.host.sourceState === 'ready');

    presentation.search('Ordered');
    await waitFor(() => harness.dispatchedSearchSources.length === 8);
    assert.deepEqual(
      harness.dispatchedSearchSources.slice(0, 8),
      ['src-1', 'src-2', 'src-3', 'src-4', 'src-5', 'src-6', 'src-7', 'src-8'],
    );

    // Resolve first 4 while remaining queued sources take the freed slots in order.
    for (let i = 1; i <= 4; i += 1) {
      harness.resolveSearch(`src-${i}`, `hit-${i}`);
    }
    await waitFor(() => harness.dispatchedSearchSources.length === 12);
    for (let i = 5; i <= 12; i += 1) {
      harness.resolveSearch(`src-${i}`, `hit-${i}`);
    }
    await waitFor(() => !presentation.host.isRunning());

    assert.equal(harness.dispatchedSearchSources.length, 12);
    assert.equal(new Set(harness.dispatchedSearchSources).size, 12, 'zero duplicate dispatches allowed');
    assert.deepEqual(
      harness.dispatchedSearchSources,
      sources.map((source) => source.sourceId),
    );
    assert.equal(harness.getListCall(), 1, 'valid snapshot must not re-fetch source.list unnecessarily');
    const snap = presentation.host.presentation();
    assert.equal(snap.total, 12);
    assert.equal(snap.scanned, 12);
    assert.equal(snap.results.some((b) => b.bookId === 'hit-12'), true);
  } finally {
    presentation.close();
    harness.scheduler.close();
  }
});
