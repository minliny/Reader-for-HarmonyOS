import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
});

const { SearchHost } =
  await import('../../entry/src/main/ets/features/search/application/SearchHost.ts');
const { groupedSearchResults, searchWorkKey } =
  await import('../../entry/src/main/ets/features/search/presentation/SearchResults.ts');
hooks.deregister();

async function settle(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 60 && !ready(); i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}

test('SearchHost reports error when a source is skipped by cooldown after transport outage, and retry clears transport cooldown', async () => {
  let networkUp = false;
  let srcACalls = 0;
  const host = new SearchHost(
    () => ({
      supportsCoreCapability: () => false,
      request: async (method: string, params: Record<string, unknown>) => {
        if (method === 'source.list') {
          return {
            data: {
              sources: [
                { sourceId: 'src-a', sourceVersion: 'v1', name: 'SourceA', enabled: true, bookSourceType: 0 },
                { sourceId: 'src-b', sourceVersion: 'v1', name: 'SourceB', enabled: true, bookSourceType: 0 },
              ],
            },
          };
        }
        if (method === 'bookshelf.list') return { data: { books: [] } };
        if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
        if (method === 'search.history.add') return { data: {} };
        if (method === 'book.search') {
          const sourceId = params['sourceId'];
          if (sourceId === 'src-a') {
            srcACalls += 1;
            if (!networkUp) {
              const err = new Error('network down') as Error & { details?: unknown };
              err.details = { category: 'NETWORK_ENVIRONMENT' };
              throw err;
            }
            return {
              data: {
                sourceId: 'src-a',
                sourceVersion: 'v1',
                contentKind: 'text',
                books: [{ bookId: 'b1', title: 'Target Book', author: 'Author' }],
              },
            };
          }
          return { data: { sourceId: 'src-b', sourceVersion: 'v1', contentKind: 'text', books: [] } };
        }
        return { data: {} };
      },
    }),
    () => true,
    () => {},
  );

  host.open();
  await settle(() => host.sourceState === 'ready');

  host.search('first');
  await settle(() => !host.presentation().running);
  assert.equal(host.presentation().kind, 'error');

  networkUp = true;
  host.search('second');
  await settle(() => !host.presentation().running);
  const second = host.presentation();
  assert.equal(second.skippedSourceCount, 1);
  assert.equal(second.scanned, 1);
  assert.equal(second.kind, 'error');

  host.retry();
  await settle(() => !host.presentation().running);
  const retried = host.presentation();
  assert.equal(retried.kind, 'results');
  assert.equal(retried.results.length, 1);
  assert.ok(srcACalls >= 2);
});

test('groupSearchResults keeps distinct blank-author same-title books separate across sources', () => {
  const bookA = { sourceId: 'src-a', sourceName: 'A', bookId: 'id-a', title: 'Unnamed Legend', author: '' };
  const bookB = { sourceId: 'src-b', sourceName: 'B', bookId: 'id-b', title: 'Unnamed Legend', author: '' };
  assert.notEqual(searchWorkKey(bookA as never), searchWorkKey(bookB as never));

  const rows = groupedSearchResults(
    [bookA, bookB] as never,
    [{ sourceId: 'src-b', bookId: 'id-b', title: 'Unnamed Legend', author: '' } as never],
    'Unnamed Legend',
  );
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.book.sourceId === 'src-a')?.inBookshelf, false);
  assert.equal(rows.find((r) => r.book.sourceId === 'src-b')?.inBookshelf, true);
});
