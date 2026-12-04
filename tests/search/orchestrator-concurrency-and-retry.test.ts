import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { BookSearchPageProgress } from '../../entry/src/main/ets/app/library/BookSearchPageProgress.ts';
import { projectOperationFacts } from '../../entry/src/main/ets/app/ReaderOperationFacts.ts';
import { errorMessageOf } from '../../entry/src/main/ets/common/ErrorMessage.ts';
import { readerSourceCategoryIsReadable } from '../../entry/src/main/ets/common/ReaderSourceCategory.ts';
import { runBookSourceWorkers } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';

const sourceRoot = new URL('../../entry/src/main/ets/', import.meta.url);
const stripped = (relPath: string): string => {
  const raw = readFileSync(new URL(relPath, sourceRoot), 'utf8');
  return stripTypeScriptTypes(
    raw.replace(/^import[^;]*;\s*/gm, '').replace(/^export\s+\{[\s\S]*?\}\s+from[^;]*;\s*/gm, ''),
  ).replace(/^export /gm, '');
};

function loadSearchOrchestrator(gatewayStub: Record<string, unknown>) {
  class StubRuntimeOwner {
    bookAcquisitions() { return { subscribe: () => () => {} }; }
    static isCurrent() { return true; }
    static current() { return new StubRuntimeOwner(); }
  }
  class StubSearchGateway {
    constructor() { return gatewayStub; }
  }
  const hilog = { info() {}, warn() {}, error() {}, debug() {} };
  const searchBookWithAdmission = (book: Record<string, unknown>, rank: number) => ({ ...book, admittedOrder: rank });
  const searchSourceHealthState = () => 'passed';

  return new Function(
    'BookSearchPageProgress',
    'SearchGateway',
    'searchBookWithAdmission',
    'searchSourceHealthState',
    'projectOperationFacts',
    'runBookSourceWorkers',
    'ReaderRuntimeOwner',
    'hilog',
    'errorMessageOf',
    'readerSourceCategoryIsReadable',
    stripped('features/search/application/SearchOrchestrator.ets') + '; return { SearchOrchestrator };',
  )(
    BookSearchPageProgress,
    StubSearchGateway,
    searchBookWithAdmission,
    searchSourceHealthState,
    projectOperationFacts,
    runBookSourceWorkers,
    StubRuntimeOwner,
    hilog,
    errorMessageOf,
    readerSourceCategoryIsReadable,
  ) as {
    SearchOrchestrator: new (
      emitPresentation: (p: Record<string, unknown>) => void,
      emitSources: (s: Array<Record<string, unknown>>) => void,
      isCurrent: () => boolean,
      owner?: unknown,
    ) => {
      open(): void;
      search(keyword: string, scopeSourceIds?: string[]): void;
      retry(): void;
      close(): void;
      observeWriteLease(): { generation: number; session: number; active: boolean };
    };
  };
}

test('zero-result auto-continuation is capped instead of looping infinitely on empty next receipts', async () => {
  const pagesRequested: number[] = [];
  const gateway = {
    resetBookProjection() {},
    generateSearchRequestId: (kw: string) => `req-${kw}`,
    async loadSources() {
      return [{
        sourceId: 'https://empty.example/s1',
        sourceVersion: 'v1',
        name: 'EmptySource',
        baseUrl: 'https://empty.example',
        enabled: true,
        category: 'novel',
      }];
    },
    async loadHistory() { return { keywords: [], count: 0 }; },
    async addHistory() {},
    async searchLocalBooks() { return []; },
    async searchBySource(source: { sourceId: string }, _kw: string, _guard: unknown, _reqId: string, _disp: unknown, page: number) {
      pagesRequested.push(page);
      if (pagesRequested.length > 20) {
        throw new Error('infinite continuation loop guard triggered');
      }
      const hex = page.toString(16).padStart(64, '0');
      return {
        ok: true,
        results: [],
        pageReceipt: {
          state: 'next',
          requestedPage: page,
          nextPage: page + 1,
          sourceId: source.sourceId,
          sourceVersion: 'v1',
          responseFingerprint: hex,
          candidateFingerprint: hex,
        },
      };
    },
  };

  const { SearchOrchestrator } = loadSearchOrchestrator(gateway);
  let latestPresentation: Record<string, unknown> = {};
  const orch = new SearchOrchestrator((p) => { latestPresentation = p; }, () => {}, () => true);
  orch.open();
  await new Promise((r) => setTimeout(r, 10));
  orch.search('不存在的书');
  await new Promise((r) => setTimeout(r, 60));

  assert.equal(pagesRequested.length <= 4, true, `expected bounded empty continuation, got pages ${pagesRequested.join(',')}`);
  assert.equal(latestPresentation['kind'], 'empty');
  assert.equal(orch.observeWriteLease().active, false);
  orch.close();
});

test('retry() after empty continuation cap resumes from preserved source cursors instead of restarting page 1', async () => {
  const pagesRequested: number[] = [];
  const gateway = {
    resetBookProjection() {},
    generateSearchRequestId: (kw: string) => `req-${kw}`,
    async loadSources() {
      return [{
        sourceId: 'https://cursor.example/s1',
        sourceVersion: 'v1',
        name: 'CursorSource',
        baseUrl: 'https://cursor.example',
        enabled: true,
        category: 'novel',
      }];
    },
    async loadHistory() { return { keywords: [], count: 0 }; },
    async addHistory() {},
    async searchLocalBooks() { return []; },
    async searchBySource(source: { sourceId: string }, _kw: string, _guard: unknown, reqId: string, _disp: unknown, page: number) {
      pagesRequested.push(page);
      const hex = page.toString(16).padStart(64, '0');
      if (page >= 4) {
        return {
          ok: true,
          results: [{
            searchRequestId: reqId,
            sourceId: source.sourceId,
            bookId: 'found-p4',
            name: '第4页命中',
            author: '作者',
            sourceName: 'CursorSource',
            kind: 'text',
            tocUrl: 'https://cursor.example/toc/4',
          }],
          pageReceipt: {
            state: 'end',
            requestedPage: page,
            sourceId: source.sourceId,
            sourceVersion: 'v1',
            responseFingerprint: hex,
            candidateFingerprint: hex,
          },
        };
      }
      return {
        ok: true,
        results: [],
        pageReceipt: {
          state: 'next',
          requestedPage: page,
          nextPage: page + 1,
          sourceId: source.sourceId,
          sourceVersion: 'v1',
          responseFingerprint: hex,
          candidateFingerprint: hex,
        },
      };
    },
  };

  const { SearchOrchestrator } = loadSearchOrchestrator(gateway);
  let latestPresentation: Record<string, unknown> = {};
  const orch = new SearchOrchestrator((p) => { latestPresentation = p; }, () => {}, () => true);
  orch.open();
  await new Promise((r) => setTimeout(r, 10));
  orch.search('深页结果');
  await new Promise((r) => setTimeout(r, 60));

  assert.deepEqual(pagesRequested, [1, 2, 3]);
  assert.equal(latestPresentation['kind'], 'empty');

  orch.retry();
  await new Promise((r) => setTimeout(r, 40));

  assert.deepEqual(pagesRequested, [1, 2, 3, 4]);
  assert.equal(latestPresentation['kind'], 'results');
  orch.close();
});

test('continuation failures update failedSourceCooldown and trip/respect hostTransportFailures circuit breaker', async () => {
  const calls: Array<{ sourceId: string; page: number }> = [];
  const sources = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((idx) => ({
    sourceId: `https://flaky.example/s${idx}`,
    sourceVersion: 'v1',
    name: `Flaky${idx}`,
    baseUrl: 'https://flaky.example',
    enabled: true,
    category: 'novel',
  }));
  let searchNumber = 0;

  const gateway = {
    resetBookProjection() {},
    generateSearchRequestId: (kw: string) => `req-${++searchNumber}-${kw}`,
    async loadSources() { return sources; },
    async loadHistory() { return { keywords: [], count: 0 }; },
    async addHistory() {},
    async searchLocalBooks() { return []; },
    async searchBySource(source: { sourceId: string }, _kw: string, _guard: unknown, _reqId: string, _disp: unknown, page: number) {
      calls.push({ sourceId: source.sourceId, page });
      if (page === 1) {
        const hex = `${source.sourceId.slice(-1)}`.repeat(64).replace(/[^0-9a-f]/g, 'a');
        return {
          ok: true,
          results: [],
          pageReceipt: {
            state: 'next',
            requestedPage: 1,
            nextPage: 2,
            sourceId: source.sourceId,
            sourceVersion: 'v1',
            responseFingerprint: hex,
            candidateFingerprint: hex,
          },
        };
      }
      // On continuation page 2, fail with transport diagnostic!
      return {
        ok: false,
        error: 'transport failed',
        diagnostic: { category: 'SOURCE_HTTP_FAILED', phase: 'transport', stage: 'request.dispatch', platformCode: 2300028 },
      };
    },
  };

  const { SearchOrchestrator } = loadSearchOrchestrator(gateway);
  let latestPresentation: Record<string, unknown> = {};
  const orch = new SearchOrchestrator((p) => { latestPresentation = p; }, () => {}, () => true);
  orch.open();
  await new Promise((r) => setTimeout(r, 10));

  // Search 1: page 1 returns empty+next for all 9, then continuation page 2 runs (concurrency 8).
  // After first 2 fail on flaky.example, the 9th source must be circuit-skipped in continuation!
  orch.search('测试书');
  await new Promise((r) => setTimeout(r, 60));
  const contPage2Calls = calls.filter((c) => c.page === 2);
  assert.equal(contPage2Calls.length < 9, true, `expected circuit breaker to skip queued source(s) in continuation, got ${contPage2Calls.length}`);
  assert.equal((latestPresentation['skippedSourceCount'] as number) >= 1, true);

  calls.length = 0;
  orch.search('第二本');
  await new Promise((r) => setTimeout(r, 60));

  // Only s9 (which was circuit-skipped in search 1 and never failed) may be dispatched;
  // all 8 sources that failed in continuation must be in cooldown!
  assert.equal(calls.every((c) => c.sourceId === 'https://flaky.example/s9'), true,
    `sources that failed in continuation must enter cooldown, but saw calls: ${JSON.stringify(calls)}`);
  assert.equal(latestPresentation['skippedSourceCount'], contPage2Calls.length);
  orch.close();
});

test('retry() ignores duplicate taps while retrying and keeps retrying=true until all branches settle', async () => {
  const localGate2 = Promise.withResolvers<Array<Record<string, unknown>>>();
  const onlineGate = Promise.withResolvers<Record<string, unknown>>();
  let localCalls = 0;

  const gateway = {
    resetBookProjection() {},
    generateSearchRequestId: (kw: string) => `req-${kw}`,
    async loadSources() {
      return [{
        sourceId: 'https://slow.example/s1',
        sourceVersion: 'v1',
        name: 'SlowSource',
        baseUrl: 'https://slow.example',
        enabled: true,
        category: 'novel',
      }];
    },
    async loadHistory() { return { keywords: [], count: 0 }; },
    async addHistory() {},
    async searchLocalBooks() {
      localCalls += 1;
      if (localCalls === 1) throw new Error('local read failed');
      return await localGate2.promise;
    },
    async searchBySource() {
      return await onlineGate.promise;
    },
  };

  const { SearchOrchestrator } = loadSearchOrchestrator(gateway);
  let latestPresentation: Record<string, unknown> = {};
  const orch = new SearchOrchestrator((p) => { latestPresentation = p; }, () => {}, () => true);
  orch.open();
  await new Promise((r) => setTimeout(r, 10));

  // Start initial search: local fails quickly while online is still running.
  orch.search('斗破');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(localCalls, 1);

  // Retry failed local branch while online is still running; second rapid retry must be ignored!
  orch.retry();
  orch.retry();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(localCalls, 2, 'duplicate retry() while retrying must not dispatch a second local search');

  // Local retry settles while online is STILL running: fact must remain refreshing (not drop retrying prematurely).
  localGate2.resolve([]);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((latestPresentation['operation'] as Record<string, unknown>)?.['fact'], 'refreshing');

  onlineGate.resolve({ ok: true, results: [] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(orch.observeWriteLease().active, false);

  // Also prove retry() -> stop() -> retry() clears run.retrying instead of wedging subsequent retries!
  orch.close();
});

test('stop() during an active retry() clears run.retrying so a subsequent retry() is admitted', async () => {
  const retry2Gate = Promise.withResolvers<Record<string, unknown>>();
  let sourceCalls = 0;

  const gateway = {
    resetBookProjection() {},
    generateSearchRequestId: (kw: string) => `req-${kw}`,
    async loadSources() {
      return [{
        sourceId: 'https://stop-retry.example/s1',
        sourceVersion: 'v1',
        name: 'StopRetrySource',
        baseUrl: 'https://stop-retry.example',
        enabled: true,
        category: 'novel',
      }];
    },
    async loadHistory() { return { keywords: [], count: 0 }; },
    async addHistory() {},
    async searchLocalBooks() { return []; },
    async searchBySource() {
      sourceCalls += 1;
      if (sourceCalls === 1) {
        return {
          ok: false,
          error: 'initial transport error',
          diagnostic: { category: 'SOURCE_HTTP_FAILED', phase: 'transport', stage: 'request.dispatch', platformCode: 2300028 },
        };
      }
      if (sourceCalls === 2) {
        return await retry2Gate.promise;
      }
      return { ok: true, results: [] };
    },
  };

  const { SearchOrchestrator } = loadSearchOrchestrator(gateway);
  const orch = new SearchOrchestrator(() => {}, () => {}, () => true) as unknown as {
    open(): void;
    search(kw: string): void;
    retry(): void;
    stop(): void;
    close(): void;
  };
  orch.open();
  await new Promise((r) => setTimeout(r, 10));

  orch.search('遮天');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sourceCalls, 1);

  // Start retry (blocks on retry2Gate); stop() cancels it and must clear run.retrying.
  orch.retry();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sourceCalls, 2);
  orch.stop();

  // Subsequent retry() after stop() must NOT be silently ignored by stale run.retrying=true.
  orch.retry();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sourceCalls, 3);

  retry2Gate.resolve({ ok: false, error: 'superseded' });
  await new Promise((r) => setTimeout(r, 20));
  orch.close();
});

test('unified online worker pass records per-source failure on continuation page 2 while healthy sources publish results', async () => {
  const calls: Array<{ sourceId: string; page: number }> = [];
  const gateway = {
    resetBookProjection() {},
    generateSearchRequestId: (kw: string) => `req-${kw}`,
    async loadSources() {
      return [
        {
          sourceId: 'https://fail-p2.example/s1',
          sourceVersion: 'v1',
          name: 'FailPage2',
          baseUrl: 'https://fail-p2.example',
          enabled: true,
          category: 'novel',
        },
        {
          sourceId: 'https://ok-p2.example/s2',
          sourceVersion: 'v1',
          name: 'OkPage2',
          baseUrl: 'https://ok-p2.example',
          enabled: true,
          category: 'novel',
        },
      ];
    },
    async loadHistory() { return { keywords: [], count: 0 }; },
    async addHistory() {},
    async searchLocalBooks() { return []; },
    async searchBySource(source: { sourceId: string }, _kw: string, _guard: unknown, reqId: string, _disp: unknown, page: number) {
      calls.push({ sourceId: source.sourceId, page });
      const hex = page.toString(16).padStart(64, '0');
      if (page === 1) {
        return {
          ok: true,
          results: [],
          pageReceipt: {
            state: 'next',
            requestedPage: 1,
            nextPage: 2,
            sourceId: source.sourceId,
            sourceVersion: 'v1',
            responseFingerprint: hex,
            candidateFingerprint: hex,
          },
        };
      }
      if (source.sourceId.includes('fail-p2')) {
        return {
          ok: false,
          error: 'page 2 failed',
          diagnostic: { category: 'SOURCE_HTTP_FAILED', phase: 'transport', stage: 'request.dispatch', platformCode: 502 },
        };
      }
      return {
        ok: true,
        results: [{
          searchRequestId: reqId,
          sourceId: source.sourceId,
          bookId: 'book-page-2',
          name: '第二页书目',
          author: '作者',
          sourceName: 'OkPage2',
          kind: 'text',
          tocUrl: 'https://ok-p2.example/toc/2',
        }],
        pageReceipt: {
          state: 'end',
          requestedPage: 2,
          sourceId: source.sourceId,
          sourceVersion: 'v1',
          responseFingerprint: hex,
          candidateFingerprint: hex,
        },
      };
    },
  };

  const { SearchOrchestrator } = loadSearchOrchestrator(gateway);
  let latestPresentation: Record<string, unknown> = {};
  const orch = new SearchOrchestrator((p) => { latestPresentation = p; }, () => {}, () => true);
  orch.open();
  await new Promise((r) => setTimeout(r, 10));

  orch.search('分页测试');
  await new Promise((r) => setTimeout(r, 60));

  assert.equal(calls.filter((c) => c.page === 2).length, 2);
  assert.equal(latestPresentation['kind'], 'results');
  assert.equal(latestPresentation['failedSourceCount'], 1);
  assert.equal((latestPresentation['results'] as Array<Record<string, unknown>>).length, 1);
  orch.close();
});
