import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReaderCoreRequestError } from '@reader/core-harmony';
import { registerStrictHarmonyHooks, STRICT_PERFORMANCE_KIT_STUB, STRICT_OHOS_UTIL_STUB } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '../../../app/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static current() { return new ReaderRuntimeOwner(); }
      }
    `,
    '../../../app/BookRequestScheduler': `
      export async function runBookSourceWorkers() {}
    `,
    '../../reading/application/BookAcquisitionCoordinator': `
      export {};
    `,
  },
});

const { SourceSwitchGateway } = await import('../../entry/src/main/ets/features/source/application/SourceSwitchGateway.ts');
hooks.deregister();

test('SourceSwitchGateway retries once when search-book.related fails with ReaderCoreRequestError CURSOR_STALE', async () => {
  let relatedCalls = 0;
  const fakeRuntime = {
    bookAcquisitions: () => ({ sourceRegistryRevision: () => 3 }),
    async request(method: string) {
      if (method === 'source.list') {
        return {
          data: {
            sources: [
              { sourceId: 'src-a', name: 'Source A', baseUrl: 'https://a.test', enabled: true, bookSource: { bookSourceType: 0 }, sourceVersion: 'v1' },
              { sourceId: 'src-b', name: 'Source B', baseUrl: 'https://b.test', enabled: true, bookSource: { bookSourceType: 0 }, sourceVersion: 'v1' },
            ],
          },
        };
      }
      if (method === 'search-book.related') {
        relatedCalls += 1;
        if (relatedCalls === 1) {
          throw new ReaderCoreRequestError({
            protocolVersion: 1,
            requestId: 12,
            type: 'error',
            error: {
              code: 'INVALID_PARAMS',
              message: 'cursor expired',
              retryable: false,
              details: { reason: 'CURSOR_STALE', restartScope: true },
            },
          });
        }
        return {
          data: {
            snapshotRevision: 'snap-2',
            complete: true,
            sourceVersions: [{ sourceId: 'src-b', sourceVersion: 'v1', enabled: true }],
            books: [
              {
                origin: 'src-b',
                bookUrl: 'https://b.test/book/1',
                name: 'Test Novel',
                author: 'Alice',
                relationKey: 'rel-1',
                relationRevision: 'rev-1',
              },
            ],
          },
        };
      }
      throw new Error(`unexpected request: ${method}`);
    },
  };

  const gateway = new SourceSwitchGateway(fakeRuntime as never);
  const candidates = await gateway.loadCachedCandidates({
    sourceId: 'src-a',
    bookId: 'https://a.test/book/1',
    bookName: 'Test Novel',
    author: 'Alice',
    contentKind: 'text',
    currentChapterIndex: 0,
    currentChapterTitle: 'Ch 1',
  });

  assert.equal(relatedCalls, 2);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].sourceId, 'src-b');
});
