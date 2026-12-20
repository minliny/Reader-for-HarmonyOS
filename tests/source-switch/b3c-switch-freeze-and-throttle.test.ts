import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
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
    '../../manga/application/MangaAdmissionGateway': 'export class MangaAdmissionGateway {}',
    '../../manga/application/MangaSourceSwitchGateway': 'export class MangaSwitchOperations {}',
    '../../reading/application/ReadingSessionGateway': 'export {};',
  },
});

const { SourceSwitchGateway } = await import('../../entry/src/main/ets/features/source/application/SourceSwitchGateway.ts');
const { stabilizeSourceSwitchOrder } = await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
hooks.deregister();

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function makePageReceipt(sourceId: string, query: string, page: number, books: unknown[]) {
  return {
    sourceId,
    sourceVersion: 'v1',
    query,
    requestedPage: page,
    state: 'end',
    requestFingerprint: sha256(`req:${sourceId}:${query}:${page}`),
    responseFingerprint: sha256(`resp:${sourceId}:${query}:${page}:${JSON.stringify(books)}`),
    candidateFingerprint: sha256(`cand:${sourceId}:${query}:${page}:${JSON.stringify(books)}`),
  };
}

test('B3-C item 2: SourceSwitchGateway.refreshCandidates throttles rapid worker completions while emitting leading hit and final count', async () => {
  const sourceIds = ['s1', 's2', 's3', 's4', 's5', 's6'];
  const gateway = new SourceSwitchGateway({
    supportsCoreCapability: (cap: string) => cap === 'book.search.page-receipt.v1',
    bookAcquisitions: () => ({ sourceRegistryRevision: () => 1 }),
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'source.list') {
        return {
          data: {
            sources: sourceIds.map((sourceId) => ({
              sourceId, name: sourceId, baseUrl: `https://${sourceId}.test`, enabled: true,
              bookSourceType: 0, sourceVersion: 'v1',
            })),
          },
        };
      }
      if (method === 'search-book.put') return { data: {} };
      const sourceId = String(params['sourceId']);
      const books = [{ bookId: `https://${sourceId}.test/b1`, title: 'Target Book', author: 'Alice' }];
      return {
        data: {
          sourceId, sourceVersion: 'v1', books,
          pageReceipt: makePageReceipt(sourceId, 'Target Book', 1, books),
        },
      };
    },
  } as never);

  const emissions: Array<{ count: number; checked: number; total: number }> = [];
  const outcome = await gateway.refreshCandidates(
    {
      sourceId: 'origin',
      bookId: '/1',
      bookName: 'Target Book',
      author: 'Alice',
      contentKind: 'text',
      currentChapterIndex: 0,
      currentChapterTitle: 'Ch 1',
    },
    () => true,
    (rows, sweep) => {
      emissions.push({ count: rows.length, checked: sweep?.checked ?? 0, total: sweep?.total ?? 0 });
    },
  );
  assert.equal(outcome.kind, 'sources');
  assert.deepEqual(emissions[0], { count: 0, checked: 0, total: 6 }, 'initial sweep snapshot must report 0/6');
  const firstCandidateHit = emissions.find((item) => item.count > 0);
  assert.ok(firstCandidateHit !== undefined && firstCandidateHit.checked < 6, 'leading emission must deliver first hit before sweep finishes');
  assert.deepEqual(emissions.at(-1), { count: 6, checked: 6, total: 6 }, 'final emission must report all 6 checked');
  assert.ok(emissions.length <= 3, `expected throttled emissions (<= 3 including initial 0/6) for synchronous burst, got ${JSON.stringify(emissions)}`);
});

test('B3-C item 2: stabilizeSourceSwitchOrder freezes row order during interaction and appends late low-RTT candidates at tail', () => {
  // While frozen, late low-RTT candidate 'fast' must NOT jump above 'slow-a' or 'slow-b'.
  assert.deepEqual(
    stabilizeSourceSwitchOrder(['fast', 'slow-b', 'slow-a'], ['slow-a', 'slow-b'], true),
    ['slow-a', 'slow-b', 'fast'],
  );

  // Deduplicates and drops vanished rows while preserving surviving order.
  assert.deepEqual(
    stabilizeSourceSwitchOrder(['fast', 'slow-b'], ['slow-a', 'slow-b', 'slow-b'], true),
    ['slow-b', 'fast'],
  );

  // Once unfrozen, new latency ordering applies immediately.
  assert.deepEqual(
    stabilizeSourceSwitchOrder(['fast', 'slow-b', 'slow-a'], ['slow-a', 'slow-b'], false),
    ['fast', 'slow-b', 'slow-a'],
  );

  // Initial transition from empty frozen list shows incoming order immediately.
  assert.deepEqual(
    stabilizeSourceSwitchOrder(['first', 'second'], [], true),
    ['first', 'second'],
  );
});
