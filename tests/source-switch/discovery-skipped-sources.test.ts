import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { ReaderCoreRequestError } from '@reader/core-harmony';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '../../../app/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static current() { return new ReaderRuntimeOwner(); }
        static isCurrent() { return true; }
      }
    `,
    '../../reading/application/BookAcquisitionCoordinator': 'export {};',
  },
});

const { SourceSwitchGateway } = await import('../../entry/src/main/ets/features/source/application/SourceSwitchGateway.ts');
const {
  decodeDiscoverySkippedSources,
  discoverySkippedEmptyTitle,
  discoverySkippedKindLabel,
  discoverySkippedSummary,
} = await import('../../entry/src/main/ets/common/DiscoverySkippedSources.ts');
const { sourceSwitchDiscoveryState } =
  await import('../../entry/src/main/ets/common/SourceSwitchPresentationState.ts');
hooks.deregister();

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function makePageReceipt(sourceId: string, query: string, page: number, state: 'next' | 'end' | 'unknown',
  books: unknown[], sourceVersion?: string, reason?: string) {
  return {
    sourceId,
    ...(sourceVersion !== undefined ? { sourceVersion } : {}),
    query,
    requestedPage: page,
    state,
    ...(state === 'next' ? { nextPage: page + 1 } : {}),
    ...(reason !== undefined ? { reason } : {}),
    requestFingerprint: sha256(`req:${sourceId}:${query}:${page}`),
    responseFingerprint: sha256(`resp:${sourceId}:${query}:${page}:${JSON.stringify(books)}`),
    candidateFingerprint: sha256(`cand:${sourceId}:${query}:${page}:${JSON.stringify(books)}`),
  };
}

const query = {
  sourceId: 'origin',
  bookId: '/1',
  bookName: 'Target Book',
  author: 'Alice',
  contentKind: 'text' as const,
  currentChapterIndex: 0,
  currentChapterTitle: 'Ch 1',
};

type SourceBehavior = 'match' | 'httpFail' | 'unknownPage' | 'ruleFail';

function createGateway(behaviors: Array<[string, SourceBehavior]>, searchCalls: string[] = []) {
  return new SourceSwitchGateway({
    supportsCoreCapability: (cap: string) => cap === 'book.search.page-receipt.v1',
    bookAcquisitions: () => ({ sourceRegistryRevision: () => 1 }),
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'source.list') {
        return {
          data: {
            sources: behaviors.map(([sourceId]) => ({
              sourceId, name: sourceId, baseUrl: `https://${sourceId}.test`, enabled: true,
              bookSourceType: 0, sourceVersion: 'v1',
            })),
          },
        };
      }
      if (method === 'search-book.put') return { data: {} };
      if (method !== 'book.search') throw new Error(`unexpected ${method}`);
      const sourceId = String(params['sourceId']);
      searchCalls.push(sourceId);
      const behavior = behaviors.find(([id]) => id === sourceId)?.[1];
      const page = Number(params['page']);
      if (behavior === 'httpFail') {
        throw new ReaderCoreRequestError({
          protocolVersion: 1, requestId: 1, type: 'error',
          error: { code: 'INVALID_PARAMS', message: 'source http failed', retryable: false,
            details: { reason: 'httpStatus', category: 'SOURCE_HTTP_FAILED' } },
        });
      }
      if (behavior === 'ruleFail') {
        throw new ReaderCoreRequestError({
          protocolVersion: 1, requestId: 1, type: 'error',
          error: { code: 'INVALID_PARAMS', message: 'source rule failed', retryable: false,
            details: { reason: 'ruleError', category: 'SOURCE_RULE_FAILED' } },
        });
      }
      if (behavior === 'unknownPage') {
        return {
          data: {
            sourceId, sourceVersion: 'v1', books: [],
            pageReceipt: makePageReceipt(sourceId, 'Target Book', page, 'unknown', [], 'v1', 'unverifiedResponse'),
          },
        };
      }
      const books = [{ bookId: `https://${sourceId}.test/target`, title: 'Target Book', author: 'Alice' }];
      return {
        data: {
          sourceId, sourceVersion: 'v1', books,
          pageReceipt: makePageReceipt(sourceId, 'Target Book', page, 'end', books, 'v1'),
        },
      };
    },
  } as never);
}

test('N13 skippedSources decoder defaults old responses to [] and preserves Core values verbatim', () => {
  assert.deepEqual(decodeDiscoverySkippedSources(undefined), []);
  assert.deepEqual(decodeDiscoverySkippedSources(null), []);
  assert.deepEqual(decodeDiscoverySkippedSources([]), []);
  const raw = [
    { sourceId: 's2', reason: 'httpStatus', category: 'SOURCE_HTTP_FAILED' },
    { sourceId: 's3', reason: 'unknownCoreReason', category: 'UNKNOWN_CATEGORY' },
    { sourceId: 's4' },
    { sourceId: ' s5 ', reason: '', category: ' UNKNOWN_CATEGORY ' },
  ];
  const decoded = decodeDiscoverySkippedSources(raw);
  assert.deepEqual(decoded, raw);
  assert.equal(decoded[0].reason, 'httpStatus');
  assert.equal(decoded[0].category, 'SOURCE_HTTP_FAILED');
  assert.equal('reason' in decoded[2], false);
  assert.equal('category' in decoded[2], false);
  assert.throws(() => decodeDiscoverySkippedSources({}), /skippedSources must be an array/);
  assert.throws(() => decodeDiscoverySkippedSources([{ reason: 'x' }]), /sourceId is invalid/);
  assert.throws(() => decodeDiscoverySkippedSources([{ sourceId: 's1', reason: 4 }]), /metadata is invalid/);
});

test('N13 skipped display copy maps known values and never leaks unknown raw Core text', () => {
  assert.equal(discoverySkippedKindLabel({ sourceId: 'a', category: 'SOURCE_HTTP_FAILED' }), '网络或服务异常');
  assert.equal(discoverySkippedKindLabel({ sourceId: 'a', reason: 'ruleError' }), '书源规则异常');
  assert.equal(discoverySkippedKindLabel({ sourceId: 'a', reason: '<raw-script>', category: '<raw-cat>' }), '其他原因');
  const summary = discoverySkippedSummary([
    { sourceId: 'a', category: 'SOURCE_HTTP_FAILED' },
    { sourceId: 'b', reason: 'ruleError' },
    { sourceId: 'c', reason: '<raw-script>' },
  ]);
  assert.equal(summary, '已跳过 3 个书源（网络或服务异常 1、书源规则异常 1、其他原因 1）');
  assert.equal(summary.includes('<raw-script>'), false);
  assert.equal(discoverySkippedSummary([]), '');
  assert.equal(discoverySkippedEmptyTitle([]), '暂无可用书源');
  assert.equal(discoverySkippedEmptyTitle([{ sourceId: 'a' }]), '无匹配候选，但有 1 个书源被跳过');
});

test('N13 partial skip preserves candidate list and reports exact skipped source diagnostics', async () => {
  const gateway = createGateway([
    ['ok-src', 'match'],
    ['http-fail', 'httpFail'],
    ['unknown-src', 'unknownPage'],
    ['rule-fail', 'ruleFail'],
  ]);
  const outcome = await gateway.refreshCandidates(query);
  assert.equal(outcome.kind, 'sources');
  if (outcome.kind !== 'sources') return;
  assert.deepEqual(outcome.candidates.map(candidate => candidate.sourceId), ['ok-src']);
  assert.equal(outcome.incompleteSourceCount, 3);
  assert.deepEqual(outcome.skippedSources, [
    { sourceId: 'http-fail', reason: 'httpStatus', category: 'SOURCE_HTTP_FAILED' },
    { sourceId: 'unknown-src', reason: 'unverifiedResponse' },
    { sourceId: 'rule-fail', reason: 'ruleError', category: 'SOURCE_RULE_FAILED' },
  ]);
  const state = sourceSwitchDiscoveryState({
    candidates: outcome.candidates, skippedSources: outcome.skippedSources, refreshing: false, allowCachedLatency: false,
  });
  assert.equal(state.kind, 'candidates');
  if (state.kind !== 'candidates') return;
  assert.equal(state.candidates.length, 1);
  assert.equal(state.refreshError, undefined);
  assert.deepEqual(state.skippedSources, outcome.skippedSources);
  assert.equal(discoverySkippedSummary(state.skippedSources ?? []).startsWith('已跳过 3 个书源'), true);
});

test('N13 a second sweep on the same gateway retains the persisted unknown page reason', async () => {
  const searchCalls: string[] = [];
  const gateway = createGateway([['unknown-src', 'unknownPage']], searchCalls);
  const first = await gateway.refreshCandidates(query);
  assert.equal(first.kind, 'sources');
  if (first.kind !== 'sources') return;
  assert.deepEqual(first.skippedSources, [{ sourceId: 'unknown-src', reason: 'unverifiedResponse' }]);
  const second = await gateway.refreshCandidates(query);
  assert.equal(second.kind, 'sources');
  if (second.kind !== 'sources') return;
  assert.deepEqual(second.candidates, []);
  assert.equal(second.incompleteSourceCount, 1);
  assert.deepEqual(second.skippedSources, first.skippedSources);
  assert.deepEqual(searchCalls, ['unknown-src']);
});

test('N13 all-skipped sweep distinguishes skipped sources from a truly empty result', async () => {
  const gateway = createGateway([
    ['http-fail', 'httpFail'],
    ['unknown-src', 'unknownPage'],
  ]);
  const outcome = await gateway.refreshCandidates(query);
  assert.equal(outcome.kind, 'sources');
  if (outcome.kind !== 'sources') return;
  assert.deepEqual(outcome.candidates, []);
  assert.equal(outcome.incompleteSourceCount, 2);
  assert.deepEqual(outcome.skippedSources, [
    { sourceId: 'http-fail', reason: 'httpStatus', category: 'SOURCE_HTTP_FAILED' },
    { sourceId: 'unknown-src', reason: 'unverifiedResponse' },
  ]);
  const state = sourceSwitchDiscoveryState({
    candidates: outcome.candidates, skippedSources: outcome.skippedSources, refreshing: false,
  });
  assert.deepEqual(state, {
    kind: 'empty',
    skippedSources: [
      { sourceId: 'http-fail', reason: 'httpStatus', category: 'SOURCE_HTTP_FAILED' },
      { sourceId: 'unknown-src', reason: 'unverifiedResponse' },
    ],
  });
  if (state.kind === 'empty') {
    assert.equal(discoverySkippedEmptyTitle(state.skippedSources ?? []), '无匹配候选，但有 2 个书源被跳过');
  }
});

test('N13 legacy empty and candidate states keep exact pre-change shape when skippedSources is absent', async () => {
  const gateway = createGateway([['ok-src', 'match']]);
  const outcome = await gateway.refreshCandidates(query);
  assert.equal(outcome.kind, 'sources');
  if (outcome.kind !== 'sources') return;
  assert.equal(outcome.incompleteSourceCount, 0);
  assert.deepEqual(outcome.skippedSources, []);
  const candidateState = sourceSwitchDiscoveryState({
    candidates: outcome.candidates, skippedSources: outcome.skippedSources, refreshing: false, allowCachedLatency: false,
  });
  assert.equal(Object.prototype.hasOwnProperty.call(candidateState, 'skippedSources'), false);
  assert.deepEqual(candidateState, {
    kind: 'candidates', candidates: outcome.candidates, refreshing: false,
    sweep: undefined, refreshError: undefined, allowCachedLatency: false,
  });
  const emptyState = sourceSwitchDiscoveryState({ candidates: [], refreshing: false });
  assert.deepEqual(emptyState, { kind: 'empty' });
  assert.equal(Object.prototype.hasOwnProperty.call(emptyState, 'skippedSources'), false);
});
