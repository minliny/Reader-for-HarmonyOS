import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

(globalThis as Record<string, unknown>).__wave8Discover = {
  sources: async () => [],
  exploreKinds: async () => [],
  explore: async () => [],
};

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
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
    '/SourceGateway': `
      export class SourceGateway {
        async loadSources() { return await globalThis.__wave8Discover.sources(); }
      }
    `,
    '/DiscoverGateway': `
      export class DiscoverGateway {
        async loadExploreKinds(sourceId) { return await globalThis.__wave8Discover.exploreKinds(sourceId); }
        async loadExplore(sourceId, url, page) { return await globalThis.__wave8Discover.explore(sourceId, url, page); }
      }
    `,
    '/BundledBookSourceSupply': 'export function sha256Hex() { return "0".repeat(64); }',
    '/ReaderTransientFeedback': 'export function registerReaderSourceActionHandler() {}',
  },
});

const { SearchGateway } = await import('../../entry/src/main/ets/features/search/application/SearchGateway.ts');
const { SearchHost } = await import('../../entry/src/main/ets/features/search/application/SearchHost.ts');
const { DiscoverOrchestrator, EMPTY_DISCOVER_PRESENTATION } = await import('../../entry/src/main/ets/features/discover/application/DiscoverOrchestrator.ets');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

async function settleTurns(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !predicate(); i += 1) {
    await setImmediate();
  }
  assert.ok(predicate(), 'predicate did not settle in time');
}

test('H-4171-2: SearchGateway accepts empty comic soft-skip without contentKind while rejecting mismatched non-empty comic hits', async () => {
  const gw = new SearchGateway({
    supportsCoreCapability: () => false,
    request: async (_method, params) => {
      if (params['keyword'] === 'empty-soft-skip') {
        return { data: { sourceId: 'comic-1', books: [] } };
      }
      return {
        data: {
          sourceId: 'comic-1',
          contentKind: 'text',
          books: [{ bookId: 'b1', title: 'Misclassified', author: 'A', bookUrl: 'https://x/1' }],
        },
      };
    },
  });

  const softSkipped = await gw.searchBySource(
    { sourceId: 'comic-1', name: 'Comic', enabled: true, category: 'comic' },
    'empty-soft-skip',
    () => true,
  );
  assert.equal(softSkipped.ok, true);
  assert.deepEqual(softSkipped.results, []);

  const mismatched = await gw.searchBySource(
    { sourceId: 'comic-1', name: 'Comic', enabled: true, category: 'comic' },
    'bad-kind',
    () => true,
  );
  assert.equal(mismatched.ok, false);
  assert.match(mismatched.error ?? '', /invalid Core search books/);
});

test('H-4171-7 & H-4171-8: SearchHost isolates metadata tokens per book and reports error when all eligible sources are skipped', async () => {
  const relatedCalls: Array<{ sourceId: string; bookId: string }> = [];
  let resolveA!: (value: { data: Record<string, unknown> }) => void;
  let callCount = 0;

  const host = new SearchHost(
    () => ({
      supportsCoreCapability: () => false,
      request: async (method: string, params: Record<string, unknown>) => {
        if (method === 'source.list') {
          return {
            data: {
              sources: [
                { sourceId: 's1', sourceVersion: 'v1', name: 'Source 1', enabled: true, bookSourceType: 0 },
              ],
            },
          };
        }
        if (method === 'bookshelf.list') return { data: { books: [] } };
        if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
        if (method === 'search.history.add') return { data: {} };
        if (method === 'book.search') {
          return {
            data: {
              sourceId: 's1',
              sourceVersion: 'v1',
              contentKind: 'text',
              books: [
                { bookId: 'b1', title: 'Book One', author: 'Author' },
                { bookId: 'b2', title: 'Book Two', author: 'Author' },
              ],
            },
          };
        }
        if (method === 'search-book.batch.get') {
          const identities = params['identities'] as Array<{ sourceId: string; bookId: string }>;
          relatedCalls.push(...identities);
          callCount += 1;
          if (callCount === 1) {
            return await new Promise<{ data: Record<string, unknown> }>((resolve) => {
              resolveA = resolve;
            });
          }
          return {
            data: {
              complete: true,
              sourceVersions: [{ sourceId: 's1', sourceVersion: 'v1', enabled: true }],
              books: [
                {
                  origin: 's1',
                  bookUrl: 'b2',
                  acquisition: { sourceVersion: 'v1', enriched: 'b2' },
                },
              ],
            },
          };
        }
        throw new Error(`unexpected ${method}`);
      },
    }),
    () => true,
    () => {},
  );

  host.open();
  await settleTurns(() => host.sourceState === 'ready');
  host.search('query');
  await settleTurns(() => {
    const p = host.presentation();
    return p.kind === 'results' && !p.running && p.results.length === 2;
  });

  // Concurrent refresh for Book A (held pending) then Book B must NOT cancel Book A's in-flight update.
  host.refreshCandidates({
    identities: [{ sourceId: 's1', bookId: 'b1' }],
    revision: 1,
    reset: false,
  });
  host.refreshCandidates({
    identities: [{ sourceId: 's1', bookId: 'b2' }],
    revision: 2,
    reset: false,
  });

  await settleTurns(() => host.presentation().results.some((r) => r.bookId === 'b2' && r.acquisition?.['enriched'] === 'b2'));
  assert.ok(resolveA !== undefined, `first search-book.batch.get should be in flight (callCount=${callCount}, results=${JSON.stringify(host.presentation().results.map(r => [r.sourceId, r.bookId, r.acquisition]))})`);
  resolveA({
    data: {
      complete: true,
      sourceVersions: [{ sourceId: 's1', sourceVersion: 'v1', enabled: true }],
      books: [
        {
          origin: 's1',
          bookUrl: 'b1',
          acquisition: { sourceVersion: 'v1', enriched: 'b1' },
        },
      ],
    },
  });
  await settleTurns(() => host.presentation().results.some((r) => r.bookId === 'b1' && r.acquisition?.['enriched'] === 'b1'));
  assert.equal(relatedCalls.length, 2);

  // Cooldown / all-skipped zero-source search (H-4171-8): seed failure to trip cooldown, then search again.
  const allSkippedHost = new SearchHost(
    () => ({
      supportsCoreCapability: () => true,
      request: async (method: string) => {
        if (method === 'source.list') {
          return {
            data: {
              sources: [{ sourceId: 's-cool', name: 'CooldownSrc', enabled: true, bookSourceType: 0 }],
            },
          };
        }
        if (method === 'bookshelf.list') return { data: { books: [] } };
        if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
        if (method === 'search.history.add') return { data: {} };
        if (method === 'book.search') throw new Error('network error');
        return { data: {} };
      },
    }),
    () => true,
    () => {},
  );
  allSkippedHost.open();
  await settleTurns(() => allSkippedHost.sourceState === 'ready');
  for (let i = 0; i < 3; i += 1) {
    allSkippedHost.search(`fail-${i}`);
    await settleTurns(() => !allSkippedHost.presentation().running);
  }
  allSkippedHost.search('cooled-query');
  await settleTurns(() => !allSkippedHost.presentation().running);
  const p = allSkippedHost.presentation();
  assert.equal(p.scanned, 0);
  assert.equal(p.skippedSourceCount, 1);
  assert.equal(p.kind, 'error');
});

test('H-4171-5: DiscoverOrchestrator publishes sources before kinds and kinds before page so switching stays enabled on error', async () => {
  const runtime = { id: 'rt-discover' };
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = runtime;
  const discover = (globalThis as Record<string, unknown>).__wave8Discover as {
    sources: () => Promise<unknown[]>;
    exploreKinds: (sourceId: string) => Promise<unknown[]>;
    explore: (sourceId: string, url: string) => Promise<unknown[]>;
  };
  discover.sources = async () => [
    { sourceId: 's0', name: 'Broken S0', enabled: true, enabledExplore: true, category: 'novel' },
    { sourceId: 's1', name: 'Healthy S1', enabled: true, enabledExplore: true, category: 'novel' },
  ];
  discover.exploreKinds = async (sourceId: string) => {
    if (sourceId === 's0') throw new Error('S0_KINDS_FAILED');
    return [
      { title: 'Broken Kind 0', url: 'https://s1/k0' },
      { title: 'Healthy Kind 1', url: 'https://s1/k1' },
    ];
  };
  discover.explore = async (_sourceId: string, url: string) => {
    if (url === 'https://s1/k0') throw new Error('K0_PAGE_FAILED');
    return [{ bookId: 'b1', title: 'Discover Hit', bookUrl: 'https://s1/b1' }];
  };

  let latest = { sources: [] as unknown[], kinds: [] as unknown[], books: [] as Array<{ title?: string }>, statusMessage: '' };
  const orchestrator = new DiscoverOrchestrator(
    (snapshot) => { latest = snapshot; },
    () => true,
    runtime as never,
  );
  orchestrator.attachPresentation('discover-1', (snapshot) => { latest = snapshot; }, () => true);
  orchestrator.open();
  await settleTurns(() => latest.statusMessage.includes('S0_KINDS_FAILED'));
  // Even though S0 exploreKinds failed, both sources are already published so user can cycle to S1.
  assert.equal(latest.sources.length, 2);

  orchestrator.cycleSource();
  await settleTurns(() => latest.statusMessage.includes('K0_PAGE_FAILED'));
  // Even though S1 kind 0 page failed, both kinds are already published so user can select kind 1.
  assert.equal(latest.kinds.length, 2);

  orchestrator.selectKind(1);
  await settleTurns(() => latest.books.length === 1);
  assert.equal(latest.books[0]?.title, 'Discover Hit');
});

test('M18 & M19: DiscoverOrchestrator delivers library reset to lease listener and preserves loaded source/kind/page when switch fails', async () => {
  const runtime = { id: 'rt-discover-m18-m19' };
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = runtime;
  const discover = (globalThis as Record<string, unknown>).__wave8Discover as {
    sources: () => Promise<unknown[]>;
    exploreKinds: (sourceId: string) => Promise<unknown[]>;
    explore: (sourceId: string, url: string, page?: number) => Promise<unknown[]>;
  };

  const pageRequests: Array<{ sourceId: string; url: string; page: number }> = [];
  discover.sources = async () => [
    { sourceId: 'sA', name: 'Source A', enabled: true, enabledExplore: true, category: 'novel' },
    { sourceId: 'sB', name: 'Source B', enabled: true, enabledExplore: true, category: 'novel' },
  ];
  discover.exploreKinds = async (sourceId: string) => {
    if (sourceId === 'sA') {
      return [
        { title: 'A Kind 0', url: 'https://sA/k0' },
        { title: 'A Kind 1', url: 'https://sA/k1' },
      ];
    }
    return [{ title: 'B Kind 0', url: 'https://sB/k0' }];
  };
  let failSourceB = true;
  let emptyNextPage = false;
  discover.explore = async (sourceId: string, url: string, page?: number) => {
    pageRequests.push({ sourceId, url, page: page ?? 0 });
    if (sourceId === 'sB' && failSourceB) throw new Error('B_PAGE1_FAILED');
    if (sourceId === 'sB' && emptyNextPage && page === 2) return [];
    return [{ bookId: `${sourceId}-hit`, title: `${sourceId}:${url}`, bookUrl: `${url}/book` }];
  };

  const orchestrator = DiscoverOrchestrator.forRuntime(runtime as never)!;
  let latest = EMPTY_DISCOVER_PRESENTATION;
  orchestrator.attachPresentation('discover-m18', (snapshot) => { latest = snapshot; }, () => true);

  // Load Source A pages 1 -> 4 so books.length > 0 and page === 4.
  orchestrator.open();
  await settleTurns(() => !latest.loading && latest.books.length === 1);
  assert.equal(latest.activeSourceIndex, 0);
  assert.equal(latest.page, 1);

  for (const expectedPage of [2, 3, 4]) {
    orchestrator.nextPage();
    await settleTurns(() => !latest.loading && latest.page === expectedPage);
  }
  assert.equal(latest.page, 4);
  assert.equal(latest.hasNext, true);
  const sourceAReload = latest.scrollResetGeneration;

  // M19: Cycle to Source B whose page 1 fails while books are already loaded.
  // Screen must retain Source A activeSourceIndex, kinds, page 4, and books (NOT flip to B while still at page 4).
  orchestrator.cycleSource();
  await settleTurns(() => latest.statusMessage.includes('B_PAGE1_FAILED'));
  assert.equal(latest.activeSourceIndex, 0);
  assert.equal(latest.kinds[0]?.url, 'https://sA/k0');
  assert.equal(latest.page, 4);
  assert.equal(latest.books[0]?.bookId, 'sA-hit');
  assert.equal(latest.scrollResetGeneration, sourceAReload);

  // Calling nextPage() now must request Source A Page 5 (NOT Source B Page 5).
  pageRequests.length = 0;
  orchestrator.nextPage();
  await settleTurns(() => !latest.loading && latest.page === 5);
  assert.equal(latest.activeSourceIndex, 0);
  assert.equal(latest.books[0]?.bookId, 'sA-hit');
  assert.deepEqual(pageRequests, [{ sourceId: 'sA', url: 'https://sA/k0', page: 5 }]);

  // Cycling to Source B again and then calling retryRead() when it fails still retries Source B (and succeeds when unlocked).
  orchestrator.cycleSource();
  await settleTurns(() => latest.statusMessage.includes('B_PAGE1_FAILED'));
  failSourceB = false;
  orchestrator.retryRead(latest.operation!.generation);
  await settleTurns(() => !latest.loading && latest.activeSourceIndex === 1 && latest.page === 1);
  assert.equal(latest.books[0]?.bookId, 'sB-hit');

  const sourceBReload = latest.scrollResetGeneration;
  assert.ok(sourceBReload > sourceAReload);
  orchestrator.refresh();
  await settleTurns(() => !latest.loading && latest.operation!.generation > sourceBReload);
  assert.equal(latest.scrollResetGeneration, sourceBReload);

  failSourceB = true;
  orchestrator.refresh();
  await settleTurns(() => !latest.loading && latest.operation?.fact === 'refreshFailed');
  assert.equal(latest.scrollResetGeneration, sourceBReload);

  failSourceB = false;
  emptyNextPage = true;
  orchestrator.nextPage();
  await settleTurns(() => !latest.loading && !latest.hasNext);
  assert.equal(latest.page, 1);
  assert.equal(latest.scrollResetGeneration, sourceBReload);

  orchestrator.selectKind(latest.activeKindIndex);
  await settleTurns(() => !latest.loading && latest.hasNext);
  assert.equal(latest.page, 1);
  assert.equal(latest.scrollResetGeneration, sourceBReload);

  emptyNextPage = false;
  orchestrator.nextPage();
  await settleTurns(() => !latest.loading && latest.page === 2);
  assert.ok(latest.scrollResetGeneration > sourceBReload);

  // M18: flushRegisteredLibraryCaches() delivers EMPTY_DISCOVER_PRESENTATION to attachPresentation lease listener.
  flushRegisteredLibraryCaches(undefined, runtime);
  assert.deepEqual(latest.sources, []);
  assert.deepEqual(latest.books, []);
  assert.equal(latest.page, 1);
  orchestrator.detachPresentation('discover-m18');
});
