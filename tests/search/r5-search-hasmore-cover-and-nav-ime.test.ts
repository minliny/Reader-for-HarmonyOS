import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@ohos.url': 'export default { URL: { parseURL: (v) => new URL(v) } };',
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static currentOwner = undefined; static current() { return ReaderRuntimeOwner.currentOwner; } static isCurrent(o) { return o === ReaderRuntimeOwner.currentOwner; } }',
  },
});

const {
  LibrarySearchPresentation,
  projectSearchResultsStatus,
} = await import('../../entry/src/main/ets/features/search/presentation/LibrarySearchPresentation.ets');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

const waitFor = async (predicate: () => boolean, timeoutMs = 1500): Promise<void> => {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for predicate');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

test('U10: hasMore without failure is healthy and exposes 重新搜索 rather than dead 重试', async () => {
  const base = {
    kind: 'results' as const,
    keyword: '凡人',
    results: [{
      sourceId: 's1', sourceName: '源一', bookSourceUrl: 'https://s1.example', bookId: 'b1',
      detailUrl: '/b1', searchRequestId: 'r1', sourceRuleVersion: 'v1', category: 'novel' as const,
      title: '凡人修仙传', author: '忘语', variables: [],
    }],
    running: false,
    retrying: false,
    stopped: false,
    scanned: 1,
    total: 1,
    failedSourceCount: 0,
    skippedSourceCount: 0,
    hasMore: true,
    localFailed: false,
    sourcesFailed: false,
  };

  const withHits = projectSearchResultsStatus(base, 1);
  assert.equal(withHits.hasFailureOrSkipped, false, 'hasMore alone must not set hasFailureOrSkipped');
  assert.equal(withHits.taskActionKind, 'research');
  assert.equal(withHits.taskActionLabel, '重新搜索');
  assert.equal(withHits.onlineSourceRetryLabel, '重新搜索');

  const noHits = projectSearchResultsStatus({ ...base, kind: 'empty', results: [] }, 0);
  assert.equal(noHits.hasFailureOrSkipped, false);
  assert.equal(noHits.taskActionKind, 'research');
  assert.equal(noHits.taskActionLabel, '重新搜索');
  assert.equal(noHits.onlineSourceRetryLabel, '重新搜索');

  // Verify real retryOrResearch() triggers a fresh search when only hasMore is true.
  let searchCalls = 0;
  const owner = {
    bookAcquisitions: () => ({
      beginSearch() {}, endSearch() {}, setPreparationVisible() {}, visibilityChanged() {},
      subscribe: () => () => {},
    }),
    supportsCoreCapability: (name: string) => name === 'book.search.page-receipt.v1',
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'source.list') {
        return { data: { sources: [{ sourceId: 's1', name: '源一', enabled: true, bookSourceType: 0, sourceVersion: 'v1' }] } };
      }
      if (method === 'bookshelf.list') return { data: { books: [] } };
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
      if (method === 'search.history.add') return { data: {} };
      if (method === 'book.search') {
        searchCalls += 1;
        return {
          data: {
            sourceId: String(params['sourceId']),
            sourceVersion: 'v1',
            contentKind: 'text',
            books: [{ bookId: 'b1', title: '凡人修仙传', author: '忘语' }],
            pageReceipt: {
              sourceId: String(params['sourceId']),
              sourceVersion: 'v1',
              query: String(params['keyword']),
              requestedPage: Number(params['page']),
              state: 'next',
              nextPage: Number(params['page']) + 1,
              requestFingerprint: '1'.repeat(64),
              responseFingerprint: '2'.repeat(64),
              candidateFingerprint: '3'.repeat(64),
            },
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
  presentation.search('凡人');
  await waitFor(() => presentation.host.presentation().hasMore && !presentation.host.isRunning());
  assert.equal(searchCalls, 1);

  presentation.retryOrResearch();
  await waitFor(() => !presentation.host.isRunning() && searchCalls === 2);
  assert.equal(searchCalls, 2, 'retryOrResearch on healthy hasMore state must re-search instead of calling dead retry()');
  presentation.dispose();
});
