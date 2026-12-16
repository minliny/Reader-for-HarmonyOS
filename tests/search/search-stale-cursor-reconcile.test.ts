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

test('R1-D #1: 9 concurrent sources (8 in-flight, 9th queued) -> remove all sources and return -> 9th never dispatched, stale results pruned, local preserved', async () => {
  const sources = Array.from({ length: 9 }, (_, index) => ({
    sourceId: `src-${index + 1}`,
    sourceVersion: 'v1',
    name: `Source ${index + 1}`,
    enabled: true,
    bookSourceType: 0,
  }));

  let listCall = 0;
  let visible = true;
  const deferredList2 = Promise.withResolvers<Record<string, unknown>>();
  const inFlightSearch = new Map<string, ReturnType<typeof Promise.withResolvers<Record<string, unknown>>>>();
  const dispatchedSources: string[] = [];

  const runtime = createRuntime(async (method, params) => {
    if (method === 'source.list') {
      listCall += 1;
      if (listCall === 1) return { sources };
      return deferredList2.promise;
    }
    if (method === 'bookshelf.list') {
      return {
        books: [{
          sourceId: 'local',
          bookId: 'local-1',
          title: 'Local Anchor',
          author: 'Local Author',
        }],
      };
    }
    if (method === 'search.history.list') return { keywords: [], count: 0 };
    if (method === 'search.history.add') return {};
    if (method === 'book.search') {
      const sid = String(params['sourceId']);
      dispatchedSources.push(sid);
      const resolver = Promise.withResolvers<Record<string, unknown>>();
      inFlightSearch.set(sid, resolver);
      return resolver.promise;
    }
    throw new Error(`unexpected RPC ${method}`);
  });
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = runtime;

  const presentation = new LibrarySearchPresentation(() => visible, () => false);
  presentation.mount();
  presentation.open(() => {});
  await waitFor(() => presentation.host.sourceState === 'ready');

  presentation.search('Anchor');
  await waitFor(() => dispatchedSources.length === 8);
  assert.equal(dispatchedSources.includes('src-9'), false, 'only first 8 workers should be in flight initially');

  // User navigates to source management (search page becomes invisible), and src-1 completes before returning,
  // so worker 0 pauses at visibility gate before picking src-9.
  visible = false;
  presentation.host.visibilityChanged();
  inFlightSearch.get('src-1')!.resolve({
    sourceId: 'src-1',
    sourceVersion: 'v1',
    contentKind: 'text',
    books: [{ bookId: 'b1', title: 'Stale Hit 1', author: 'A' }],
  });
  await waitFor(() => presentation.host.presentation().results.some(b => b.bookId === 'b1'));

  // User deletes all sources in source management and returns to search page while source.list #2 is still in flight.
  visible = true;
  presentation.returnFromSourceManagement();
  await waitFor(() => listCall === 2);
  await setImmediate();

  // Even while source.list #2 is pending (and src-2 resolves now), src-9 must NOT be dispatched!
  inFlightSearch.get('src-2')!.resolve({
    sourceId: 'src-2',
    sourceVersion: 'v1',
    contentKind: 'text',
    books: [{ bookId: 'b2', title: 'Stale Hit 2', author: 'A' }],
  });
  await setImmediate();
  assert.equal(dispatchedSources.includes('src-9'), false, 'src-9 must not dispatch while sourcesStale check is pending');

  // source.list #2 resolves empty (all sources removed).
  deferredList2.resolve({ sources: [] });
  await waitFor(() => presentation.host.sourceState === 'ready' && presentation.host.presentation().total === 0);

  // Release remaining in-flight old sources (src-3..src-8).
  for (let i = 3; i <= 8; i += 1) {
    inFlightSearch.get(`src-${i}`)!.resolve({
      sourceId: `src-${i}`,
      sourceVersion: 'v1',
      contentKind: 'text',
      books: [{ bookId: `b${i}`, title: `Stale Hit ${i}`, author: 'A' }],
    });
  }
  await waitFor(() => !presentation.host.isRunning());

  assert.equal(dispatchedSources.includes('src-9'), false, '9th source must never be dispatched after all sources removed');
  const snap = presentation.host.presentation();
  assert.deepEqual(snap.results.map(b => b.bookId), ['local-1'], 'only local book must remain after pruning stale online hits');
  assert.equal(snap.total, 0);
  assert.equal(snap.scanned, 0);
  assert.equal(snap.kind, 'results');
  presentation.close();
});

test('R1-D #2: late response from removed, disabled, or version-changed source is discarded while local and valid sources + counts stay synced', async () => {
  // Part A: single in-flight source removed / disabled / version-bumped -> late response discarded, local intact.
  for (const mode of ['removed', 'disabled', 'versionBumped'] as const) {
    let sources = [{ sourceId: 's1', sourceVersion: 'v1', name: 'S1', enabled: true, bookSourceType: 0 }];
    const s1InFlight = Promise.withResolvers<Record<string, unknown>>();
    let s1Calls = 0;

    const core = {
      supportsCoreCapability: () => false,
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'source.list') return { data: { sources } };
        if (method === 'bookshelf.list') {
          return { data: { books: [{ sourceId: 'local', bookId: 'local-keep', title: 'Local Keep', author: 'Auth' }] } };
        }
        if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
        if (method === 'search.history.add') return { data: {} };
        if (method === 'book.search') {
          s1Calls += 1;
          if (s1Calls === 1) return s1InFlight.promise;
          return {
            data: {
              sourceId: String(params['sourceId']),
              sourceVersion: 'v2',
              contentKind: 'text',
              books: [{ bookId: 's1-v2-hit', title: 'Fresh V2 Hit', author: 'Auth' }],
            },
          };
        }
        throw new Error(`unexpected RPC ${method}`);
      },
    };

    const host = new SearchHost(() => core as never, () => true, () => {});
    host.open();
    await waitFor(() => host.sourceState === 'ready');
    host.search('Local');
    await waitFor(() => s1Calls === 1 && host.presentation().results.some(b => b.bookId === 'local-keep'));

    if (mode === 'removed') sources = [];
    else if (mode === 'disabled') sources = [{ sourceId: 's1', sourceVersion: 'v1', name: 'S1', enabled: false, bookSourceType: 0 }];
    else sources = [{ sourceId: 's1', sourceVersion: 'v2', name: 'S1', enabled: true, bookSourceType: 0 }];

    host.refreshSources();
    await waitFor(() => host.sourceState === 'ready' &&
      (mode === 'versionBumped' ? host.sources()[0]?.sourceVersion === 'v2' : (mode === 'removed' ? host.sources().length === 0 : host.sources()[0]?.enabled === false)));

    // Release late response from old s1(v1).
    s1InFlight.resolve({
      data: {
        sourceId: 's1',
        sourceVersion: 'v1',
        contentKind: 'text',
        books: [{ bookId: 's1-v1-late', title: 'Late V1 Hit', author: 'Auth' }],
      },
    });
    await waitFor(() => !host.isRunning());

    const snap = host.presentation();
    assert.equal(snap.results.some(b => b.bookId === 's1-v1-late'), false, `late v1 hit must be discarded in mode=${mode}`);
    assert.equal(snap.results.some(b => b.bookId === 'local-keep'), true, `local hit must remain intact in mode=${mode}`);
    if (mode === 'versionBumped') {
      assert.equal(snap.results.some(b => b.bookId === 's1-v2-hit'), true, 'bumped v2 cursor should execute and appear');
      assert.equal(snap.total, 1);
      assert.equal(snap.scanned, 1);
    } else {
      assert.deepEqual(snap.results.map(b => b.bookId), ['local-keep']);
      assert.equal(snap.total, 0);
      assert.equal(snap.scanned, 0);
    }
    host.close();
  }

  // Part B: partial valid sources kept + failed source removed + in-flight source disabled + new source added -> counts/denominator stay in sync.
  {
    let sources = [
      { sourceId: 's1', sourceVersion: 'v1', name: 'S1', enabled: true, bookSourceType: 0 },
      { sourceId: 's2', sourceVersion: 'v1', name: 'S2', enabled: true, bookSourceType: 0 },
      { sourceId: 's3', sourceVersion: 'v1', name: 'S3', enabled: true, bookSourceType: 0 },
    ];
    let visible = true;
    const s3InFlight = Promise.withResolvers<Record<string, unknown>>();
    const runtime = createRuntime(async (method, params) => {
      if (method === 'source.list') return { sources };
      if (method === 'bookshelf.list') {
        return { books: [{ sourceId: 'local', bookId: 'local-1', title: 'Local Keep', author: 'Auth' }] };
      }
      if (method === 'search.history.list') return { keywords: [], count: 0 };
      if (method === 'search.history.add') return {};
      if (method === 'book.search') {
        const sid = String(params['sourceId']);
        if (sid === 's1') {
          return { sourceId: 's1', sourceVersion: 'v1', contentKind: 'text', books: [{ bookId: 'hit-s1', title: 'Valid S1', author: 'A' }] };
        }
        if (sid === 's2') throw new Error('s2 failed');
        if (sid === 's3') return await s3InFlight.promise;
        if (sid === 's4') {
          return { sourceId: 's4', sourceVersion: 'v1', contentKind: 'text', books: [{ bookId: 'hit-s4', title: 'Added S4', author: 'A' }] };
        }
      }
      throw new Error(`unexpected RPC ${method}`);
    });
    (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = runtime;

    const presentation = new LibrarySearchPresentation(() => visible, () => false);
    presentation.mount();
    presentation.open(() => {});
    await waitFor(() => presentation.host.sourceState === 'ready');

    presentation.search('Keep');
    await waitFor(() => {
      const p = presentation.host.presentation();
      return p.scanned === 2 && p.failedSourceCount === 1 && p.total === 3;
    });

    // Leave for source management: delete failed s2, disable in-flight s3, keep valid s1, add new s4.
    visible = false;
    presentation.host.visibilityChanged();
    sources = [
      { sourceId: 's1', sourceVersion: 'v1', name: 'S1', enabled: true, bookSourceType: 0 },
      { sourceId: 's3', sourceVersion: 'v1', name: 'S3', enabled: false, bookSourceType: 0 },
      { sourceId: 's4', sourceVersion: 'v1', name: 'S4', enabled: true, bookSourceType: 0 },
    ];
    visible = true;
    presentation.returnFromSourceManagement();
    await waitFor(() => presentation.host.presentation().total === 2 && presentation.host.presentation().results.some(b => b.bookId === 'hit-s4'));

    // Now release late response from disabled s3.
    s3InFlight.resolve({
      sourceId: 's3',
      sourceVersion: 'v1',
      contentKind: 'text',
      books: [{ bookId: 'hit-s3-late', title: 'Late S3', author: 'A' }],
    });
    await waitFor(() => !presentation.host.isRunning());

    const snap = presentation.host.presentation();
    assert.deepEqual(snap.results.map(b => b.bookId), ['local-1', 'hit-s1', 'hit-s4']);
    assert.equal(snap.total, 2, 'denominator must reflect active enabled sources (s1 + s4)');
    assert.equal(snap.scanned, 2, 'scanned count must reflect active enabled sources completed');
    assert.equal(snap.failedSourceCount, 0, 'removed failed source s2 must no longer inflate failedSourceCount');
    presentation.close();
  }
});

test('R1-D #3: in-flight response settling while source.list is still pending waits for reconciliation, and failed source.list blocks 9th source and late responses', async () => {
  // Case A: in-flight book.search settles while source.list #2 is still pending -> source.list #2 returns empty -> response discarded.
  {
    let listCall = 0;
    const deferredList2 = Promise.withResolvers<Record<string, unknown>>();
    const s1InFlight = Promise.withResolvers<Record<string, unknown>>();
    const core = {
      supportsCoreCapability: () => false,
      async request(method: string) {
        if (method === 'source.list') {
          listCall += 1;
          if (listCall === 1) {
            return { data: { sources: [{ sourceId: 's1', sourceVersion: 'v1', name: 'S1', enabled: true, bookSourceType: 0 }] } };
          }
          return await deferredList2.promise;
        }
        if (method === 'bookshelf.list') {
          return { data: { books: [{ sourceId: 'local', bookId: 'local-1', title: 'Local Only', author: 'Auth' }] } };
        }
        if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
        if (method === 'search.history.add') return { data: {} };
        if (method === 'book.search') return await s1InFlight.promise;
        throw new Error(`unexpected RPC ${method}`);
      },
    };

    const host = new SearchHost(() => core as never, () => true, () => {});
    host.open();
    await waitFor(() => host.sourceState === 'ready');
    host.search('Only');
    await waitFor(() => host.presentation().results.some(b => b.bookId === 'local-1'));

    host.refreshSources();
    await waitFor(() => listCall === 2);

    // s1 resolves BEFORE source.list #2 finishes.
    s1InFlight.resolve({
      data: {
        sourceId: 's1',
        sourceVersion: 'v1',
        contentKind: 'text',
        books: [{ bookId: 's1-racy', title: 'Racy S1', author: 'Auth' }],
      },
    });
    await setImmediate();
    assert.equal(host.presentation().results.some(b => b.bookId === 's1-racy'), false, 'must not admit unverified hit while source.list is pending');

    deferredList2.resolve({ data: { sources: [] } });
    await waitFor(() => !host.isRunning());
    assert.deepEqual(host.presentation().results.map(b => b.bookId), ['local-1']);
    assert.equal(host.presentation().total, 0);
    host.close();
  }

  // Case B: 9 sources (8 in-flight, 9th queued), source.list #2 fails -> 9th never dispatched, late replies discarded, local preserved, sourcesFailed true.
  {
    const sources = Array.from({ length: 9 }, (_, index) => ({
      sourceId: `src-${index + 1}`,
      sourceVersion: 'v1',
      name: `Source ${index + 1}`,
      enabled: true,
      bookSourceType: 0,
    }));
    let listCall = 0;
    let visible = true;
    const deferredList2 = Promise.withResolvers<Record<string, unknown>>();
    const inFlight = new Map<string, ReturnType<typeof Promise.withResolvers<Record<string, unknown>>>>();
    const dispatched: string[] = [];

    const runtime = createRuntime(async (method, params) => {
      if (method === 'source.list') {
        listCall += 1;
        if (listCall === 1) return { sources };
        return await deferredList2.promise;
      }
      if (method === 'bookshelf.list') {
        return { books: [{ sourceId: 'local', bookId: 'local-1', title: 'Local Safe', author: 'Auth' }] };
      }
      if (method === 'search.history.list') return { keywords: [], count: 0 };
      if (method === 'search.history.add') return {};
      if (method === 'book.search') {
        const sid = String(params['sourceId']);
        dispatched.push(sid);
        const r = Promise.withResolvers<Record<string, unknown>>();
        inFlight.set(sid, r);
        return await r.promise;
      }
      throw new Error(`unexpected RPC ${method}`);
    });
    (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = runtime;

    const presentation = new LibrarySearchPresentation(() => visible, () => false);
    presentation.mount();
    presentation.open(() => {});
    await waitFor(() => presentation.host.sourceState === 'ready');
    presentation.search('Safe');
    await waitFor(() => dispatched.length === 8);

    visible = false;
    presentation.host.visibilityChanged();
    visible = true;
    presentation.returnFromSourceManagement();
    await waitFor(() => listCall === 2);

    deferredList2.reject(new Error('source.list failed on return'));
    await waitFor(() => presentation.host.sourceState === 'failed');

    for (let i = 1; i <= 8; i += 1) {
      inFlight.get(`src-${i}`)!.resolve({
        sourceId: `src-${i}`,
        sourceVersion: 'v1',
        contentKind: 'text',
        books: [{ bookId: `late-${i}`, title: `Late ${i}`, author: 'Auth' }],
      });
    }
    await waitFor(() => !presentation.host.isRunning());

    assert.equal(dispatched.includes('src-9'), false, '9th source must not dispatch when source.list verification fails');
    const snap = presentation.host.presentation();
    assert.deepEqual(snap.results.map(b => b.bookId), ['local-1']);
    assert.equal(snap.sourcesFailed, true);
    presentation.close();
  }
});

test('GM08: a same-ID unversioned replacement starts at page one and rejects the old in-flight response', async () => {
  const old = Promise.withResolvers<Record<string, unknown>>();
  const fresh = Promise.withResolvers<Record<string, unknown>>();
  const pages: number[] = [];
  const source = { sourceId: 'same-id', name: 'Same', enabled: true, bookSourceType: 0 };
  const runtime = createRuntime(async (method, params) => {
    if (method === 'source.list') return { sources: [{ ...source }] };
    if (method === 'search.history.list') return { keywords: [], count: 0 };
    if (method === 'search.history.add') return {};
    if (method === 'book.search') {
      pages.push(Number(params['page']));
      return pages.length === 1 ? old.promise : fresh.promise;
    }
    throw new Error(`unexpected RPC ${method}`);
  });
  const host = new SearchHost(() => runtime as never, () => true, () => {});
  host.open();
  try {
    await waitFor(() => host.sourceState === 'ready');
    host.search('Same', [source.sourceId]);
    await waitFor(() => pages.length === 1);
    await host.refreshSources();
    await waitFor(() => pages.length === 2);
    fresh.resolve({ sourceId: source.sourceId, books: [{ bookId: 'fresh', title: 'Same' }] });
    await waitFor(() => host.presentation().results.some(book => book.bookId === 'fresh'));
    old.resolve({ sourceId: source.sourceId, books: [{ bookId: 'late', title: 'Same' }] });
    await waitFor(() => !host.isRunning());
    assert.deepEqual(pages, [1, 1]);
    assert.deepEqual(host.presentation().results.map(book => book.bookId), ['fresh']);
    assert.equal(host.presentation().scanned, 1);
  } finally {
    host.close();
  }
});

test('GM08: 200 eligible sources run once in list order and a scoped search retains its original readable subset', async () => {
  const sources = Array.from({ length: 200 }, (_, index) => ({
    sourceId: `src-${index + 1}`,
    sourceVersion: 'v1',
    name: `Source ${index + 1}`,
    enabled: true,
    bookSourceType: 0,
  }));
  let listCalls = 0;
  let shelfReads = 0;
  const dispatched: string[] = [];
  const runtime = createRuntime(async (method, params) => {
    if (method === 'source.list') {
      listCalls += 1;
      return { sources: [
        ...sources,
        { ...sources[0], sourceId: 'disabled', enabled: false },
        { ...sources[0], sourceId: 'music', bookSourceType: 1 },
      ] };
    }
    if (method === 'bookshelf.list') {
      shelfReads += 1;
      return { books: [] };
    }
    if (method === 'search.history.list') return { keywords: [], count: 0 };
    if (method === 'search.history.add') return {};
    if (method === 'book.search') {
      const sid = String(params['sourceId']);
      dispatched.push(sid);
      return {
        sourceId: sid,
        sourceVersion: 'v1',
        contentKind: 'text',
        books: [],
      };
    }
    throw new Error(`unexpected RPC ${method}`);
  });

  const host = new SearchHost(() => runtime as never, () => true, () => {});
  host.open();
  try {
    await waitFor(() => host.sourceState === 'ready');

    host.search('Scale');
    await waitFor(() => !host.isRunning());
    assert.equal(listCalls, 1);
    assert.equal(dispatched.length, 200);
    assert.equal(new Set(dispatched).size, 200);
    assert.deepEqual(dispatched, sources.map(source => source.sourceId));

    // Scoped sub-list search must only dispatch the requested readable subset.
    dispatched.length = 0;
    const scope = ['src-5', 'src-150', 'disabled', 'src-12', 'music', 'src-5'];
    host.search('Scoped', scope);
    scope.splice(0, scope.length, 'src-1');
    await waitFor(() => !host.isRunning());
    assert.deepEqual(new Set(dispatched), new Set(['src-5', 'src-12', 'src-150']));
    assert.equal(dispatched.length, 3);
    assert.deepEqual(dispatched, ['src-5', 'src-12', 'src-150']);
    dispatched.length = 0;
    host.search('No selected sources', []);
    await waitFor(() => !host.isRunning());
    assert.deepEqual(dispatched, []);
    assert.equal(host.presentation().total, 0);
    assert.equal(shelfReads, 1);
    assert.equal(listCalls, 1);
  } finally {
    host.close();
  }
});
