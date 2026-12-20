import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

(globalThis as Record<string, unknown>).__b4bDiscover = {
  sources: async () => [],
  exploreKinds: async () => [],
  explore: async () => [],
};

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
    '/SourceGateway': `
      export class SourceGateway {
        async loadSources() { return await globalThis.__b4bDiscover.sources(); }
      }
    `,
    '/DiscoverGateway': `
      export class DiscoverGateway {
        async loadExploreKinds(sourceId) { return await globalThis.__b4bDiscover.exploreKinds(sourceId); }
        async loadExplore(sourceId, url, page) { return await globalThis.__b4bDiscover.explore(sourceId, url, page); }
      }
    `,
    '/BundledBookSourceSupply': 'export function sha256Hex() { return "0".repeat(64); }',
    '/ReaderTransientFeedback': 'export function registerReaderSourceActionHandler() { return () => {}; }',
  },
});

const { SearchGateway } = await import('../../entry/src/main/ets/features/search/application/SearchGateway.ts');
const {
  LibrarySearchPresentation,
  projectSearchResultsStatus,
} = await import('../../entry/src/main/ets/features/search/presentation/LibrarySearchPresentation.ets');
const { DiscoverOrchestrator } = await import('../../entry/src/main/ets/features/discover/application/DiscoverOrchestrator.ets');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !predicate(); i += 1) await setImmediate();
  assert.ok(predicate(), 'predicate did not settle');
}

function makeLocalBooks(total: number, hitCount: number) {
  return Array.from({ length: total }, (_v, idx) => ({
    sourceId: 'local',
    bookId: `local-${idx}`,
    title: idx < hitCount ? `命中书籍 ${idx}` : `其他书籍 ${idx}`,
    author: '作者',
    contentKind: 'text',
  }));
}

test('X-P1-8: SearchGateway local search has no 32-hit request cliff across 0/1/31/32/128 hits', async () => {
  const counts: Record<number, number> = {};
  for (const hitCount of [0, 1, 31, 32, 128]) {
    const books = makeLocalBooks(128, hitCount);
    let requests = 0;
    const gw = new SearchGateway({
      supportsCoreCapability: cap => cap === 'bookshelf.pageProjection.v1',
      request: async (method, params) => {
        requests += 1;
        if (method === 'bookshelf.list') {
          const offset = Number(params.offset ?? 0);
          const limit = Number(params.limit ?? 128);
          const slice = books.slice(offset, offset + limit);
          if (params.pageProjection === true) {
            return {
              data: {
                books: slice,
                total: books.length,
                offset,
                projectionRevision: 'rev-1',
                changed: false,
                unfilteredTotal: books.length,
                unfilteredOnlineTotal: 0,
              },
            };
          }
          return { data: { books: slice, total: books.length } };
        }
        if (method === 'bookshelf.get') {
          const found = books.find(b => b.bookId === params.bookId);
          return { data: { book: found } };
        }
        throw new Error(`unexpected method ${method}`);
      },
    });
    const results = await gw.searchLocalBooks('命中', 'req-1', () => true);
    assert.equal(results.length, hitCount, `hitCount=${hitCount}`);
    counts[hitCount] = requests;
  }
  assert.ok(counts[31] <= 4, `expected <=4 requests for 31 hits (no 32-hit cliff), got ${JSON.stringify(counts)}`);
  assert.equal(counts[31], counts[32], `31 and 32 hits should have same request count, got ${JSON.stringify(counts)}`);
  assert.equal(counts[1], counts[128], `1 and 128 hits should have same request count, got ${JSON.stringify(counts)}`);
});

test('U07: projectSearchResultsStatus distinguishes no eligible sources, online failure with local hits, and empty no-match', () => {
  const base = {
    kind: 'empty' as const,
    keyword: '测试',
    results: [],
    running: false,
    retrying: false,
    stopped: false,
    scanned: 0,
    total: 0,
    failedSourceCount: 0,
    skippedSourceCount: 0,
    hasMore: false,
    localFailed: false,
    sourcesFailed: false,
  };
  const noEligible = projectSearchResultsStatus(base, 0);
  assert.match(noEligible.summaryText, /无可用在线书源|无合格在线/, `got: ${noEligible.summaryText}`);

  const partialLocal = projectSearchResultsStatus({
    ...base,
    kind: 'results',
    total: 2,
    scanned: 2,
    failedSourceCount: 2,
    results: [{
      sourceId: 'local', sourceName: '本地导入', bookSourceUrl: '', bookId: 'l1',
      detailUrl: '', searchRequestId: 'r1', sourceRuleVersion: 'local', category: 'novel',
      title: '本地书', author: '甲', variables: [],
    }],
  }, 1);
  assert.match(partialLocal.summaryText, /本地/, `got: ${partialLocal.summaryText}`);
  assert.match(partialLocal.summaryText, /失败/, `got: ${partialLocal.summaryText}`);

  const noMatch = projectSearchResultsStatus({
    ...base,
    total: 3,
    scanned: 3,
  }, 0);
  assert.match(noMatch.summaryText, /无命中|未找到/, `got: ${noMatch.summaryText}`);
});

test('U08: healthy completed search labels action as 重新搜索 and issues a real re-search while keeping SearchHost.retry failed-only', async () => {
  let searchCalls = 0;
  const searchedSourceIds: string[] = [];
  const owner = {
    bookAcquisitions: () => ({
      beginSearch() {},
      endSearch() {},
      setPreparationVisible() {},
      visibilityChanged() {},
      subscribe: () => () => {},
    }),
    supportsCoreCapability: () => false,
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'source.list') {
        return {
          data: {
            sources: [
              { sourceId: 's1', name: '源一', enabled: true, bookSourceType: 0 },
              { sourceId: 's2', name: '源二', enabled: true, bookSourceType: 0 },
            ],
          },
        };
      }
      if (method === 'bookshelf.list') return { data: { books: [] } };
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
      if (method === 'search.history.add') return { data: {} };
      if (method === 'book.search') {
        searchCalls += 1;
        searchedSourceIds.push(String(params.sourceId));
        return {
          data: {
            sourceId: String(params.sourceId),
            contentKind: 'text',
            books: [{ bookId: 'b1', title: '结果书', author: '作者' }],
          },
        };
      }
      return { data: {} };
    },
  };
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = owner;
  const presentation = new LibrarySearchPresentation(() => true, () => false);
  presentation.mount();
  presentation.open(() => {});
  presentation.search('结果', ['s1']);
  await waitFor(() => presentation.host.presentation().kind === 'results' && !presentation.host.isRunning());
  assert.equal(searchCalls, 1);
  assert.deepEqual(searchedSourceIds, ['s1']);

  const healthySnap = presentation.host.presentation();
  assert.equal(healthySnap.failedSourceCount, 0);
  assert.equal(healthySnap.skippedSourceCount, 0);
  assert.equal(healthySnap.hasMore, false);
  const status = projectSearchResultsStatus(healthySnap, healthySnap.results.length);
  assert.equal(status.taskActionKind, 'research');
  assert.equal(status.taskActionLabel, '重新搜索');

  // Existing failed-only SearchHost.retry contract stays zero-dispatch on healthy results.
  presentation.host.retry();
  await waitFor(() => !presentation.host.isRunning());
  assert.equal(searchCalls, 1);

  // User-facing action performs a real fresh search and preserves the original scope.
  presentation.retryOrResearch();
  await waitFor(() => !presentation.host.isRunning() && searchCalls === 2);
  assert.equal(searchCalls, 2);
  assert.deepEqual(searchedSourceIds, ['s1', 's1']);
  presentation.dispose();
});

test('U09: LibrarySearchPresentation.back after edit without submitting returns to results and restores keyword and anchor', async () => {
  const owner = {
    bookAcquisitions: () => ({
      beginSearch() {},
      endSearch() {},
      setPreparationVisible() {},
      visibilityChanged() {},
      subscribe: () => () => {},
    }),
    supportsCoreCapability: () => false,
    request: async (method: string) => {
      if (method === 'source.list') {
        return { data: { sources: [{ sourceId: 's1', name: '源一', enabled: true, bookSourceType: 0 }] } };
      }
      if (method === 'bookshelf.list') return { data: { books: [] } };
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
      if (method === 'search.history.add') return { data: {} };
      if (method === 'book.search') {
        return {
          data: {
            sourceId: 's1',
            contentKind: 'text',
            books: [
              { bookId: 'b1', title: '第一本', author: '作者' },
              { bookId: 'b2', title: '第二本', author: '作者' },
            ],
          },
        };
      }
      return { data: {} };
    },
  };
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = owner;
  const presentation = new LibrarySearchPresentation(() => true, () => false);
  presentation.mount();
  presentation.open(() => {});
  presentation.search('原关键词');
  await waitFor(() => presentation.host.presentation().results.length === 2 && !presentation.host.isRunning());
  presentation.host.viewState.updateShownKeys(['k1', 'k2']);
  presentation.host.viewState.anchorIndex = 1;

  presentation.edit();
  assert.equal(presentation.mode, 'input');
  presentation.host.viewState.keywordDraft = '未提交的新词';

  const consumers: string[] = [];
  const shouldExitRoute = presentation.back((consumer: string) => { consumers.push(consumer); });
  assert.equal(shouldExitRoute, false, 'first back after unsubmitted edit must NOT exit search route');
  assert.equal(presentation.mode, 'results');
  assert.equal(presentation.host.viewState.keywordDraft, '原关键词');
  assert.equal(presentation.host.viewState.anchorIndex, 1);

  // Second back exits normally.
  const secondExit = presentation.back((consumer: string) => { consumers.push(consumer); });
  assert.equal(secondExit, true);
  assert.equal(consumers.at(-1), 'route');
  presentation.dispose();
});

test('X-P1-9: DiscoverOrchestrator admits enabled comic discover sources and supports direct selectSource', async () => {
  const owner = {};
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = owner;
  const store = globalThis as Record<string, unknown>;
  store.__b4bDiscover = {
    sources: async () => [
      { sourceId: 'novel-1', name: '小说源', enabled: true, enabledExplore: true, category: 'novel' },
      { sourceId: 'comic-1', name: '漫画源', enabled: true, enabledExplore: true, category: 'comic' },
    ],
    exploreKinds: async (sourceId: string) => [{ title: `${sourceId}-榜单`, url: `/${sourceId}` }],
    explore: async (sourceId: string) => [{
      sourceId, bookId: `${sourceId}-b1`, name: `${sourceId}-书`, author: '作者', coverUrl: '', intro: '',
    }],
  };
  let latest = { sources: [] as Array<{ sourceId: string; category: string }>, activeSourceIndex: 0, loading: false };
  const orchestrator = new DiscoverOrchestrator(
    (snap) => { latest = snap; },
    () => true,
    owner as never,
  );
  orchestrator.open();
  await waitFor(() => !latest.loading && latest.sources.length > 0);
  assert.deepEqual(latest.sources.map(s => s.sourceId), ['novel-1', 'comic-1']);
  assert.equal(typeof (orchestrator as { selectSource?: (index: number) => void }).selectSource, 'function');
  (orchestrator as { selectSource: (index: number) => void }).selectSource(1);
  await waitFor(() => !latest.loading && latest.activeSourceIndex === 1);
  assert.equal(latest.sources[latest.activeSourceIndex].sourceId, 'comic-1');
});
