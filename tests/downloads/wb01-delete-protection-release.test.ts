import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

interface OfflineHooks {
  clearBook?: () => Promise<void>;
  clearChapter?: (index: number) => Promise<void>;
}
const offlineHooks: OfflineHooks = {};
(globalThis as Record<string, unknown>)['__wb01OfflineHooks'] = offlineHooks;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
    '/ReadingSessionGateway': `const openCached = (seed) => ({
      identity: { sourceId: seed.sourceId, bookId: seed.bookId }, contentKind: seed.contentKind ?? 'text',
      acquisitionMode: 'online', detailUrl: seed.bookId, tocUrl: '', hostRequirements: [], continuationVariables: [],
      book: { bookId: seed.bookId, title: seed.title, author: seed.author, coverUrl: seed.coverUrl },
      entries: [
        { index: 0, title: 'Chapter 1', url: 'https://example.test/ch0', navigable: true, variables: [] },
        { index: 1, title: 'Chapter 2', url: 'https://example.test/ch1', navigable: true, variables: [] },
      ],
      catalogVersion: 'cat-v1',
    });
    export class ReadingSessionGateway {
      static async openCachedCatalogSession(_runtime, seed) { return openCached(seed); }
      static async acquireRemoteSession(_runtime, seed) { return openCached(seed); }
    }`,
    '/MangaDownloadActionsGateway': 'export class MangaDownloadActionsGateway {}',
    '/ReadingOfflineGateway': `export class TextPrefetchSuspended extends Error {}
      export class ReadingOfflineGateway {
        constructor() {}
        retireLiveClears() {}
        clearBook() {
          const hooks = globalThis.__wb01OfflineHooks;
          return hooks && hooks.clearBook ? hooks.clearBook() : Promise.resolve();
        }
        clearChapter(_session, index) {
          const hooks = globalThis.__wb01OfflineHooks;
          return hooks && hooks.clearChapter ? hooks.clearChapter(index) : Promise.resolve();
        }
      }`,
    '/ReadingLegacyOperationDrain': 'export class CacheClearOperationIntentStore {}',
  },
});

const { SharedDownloadCoordinator } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

function makeBook(): ShelfBook {
  return { sourceId: 's1', bookId: 'b1', title: 'Book', author: 'Author', contentKind: 'text', addedAt: 100 };
}

function result(requestId: number, data: JsonObject): ReaderCoreResultEvent {
  return { type: 'result', protocolVersion: 1, requestId, data };
}

function createCoreHandler(book: ShelfBook): {
  requests: Array<{ method: string; params: JsonObject }>;
  handler: (method: string, params?: JsonObject) => Promise<ReaderCoreResultEvent>;
} {
  const requests: Array<{ method: string; params: JsonObject }> = [];
  const chapters = [0, 1].map(index => ({
    chapterIndex: index,
    title: `Chapter ${index + 1}`,
    url: `https://example.test/ch${index}`,
    state: 'completed',
    cachedBytes: 32,
  }));
  const handler = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    requests.push({ method, params });
    if (method === 'cache.book.status') {
      return result(1, {
        sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, catalogVersion: 'cat-v1',
        chapters: chapters as unknown as JsonObject[],
      });
    }
    if (method === 'cache.download.operation.query') {
      return result(2, { head: null, receipt: null, canResumeOriginal: false });
    }
    throw new Error('unexpected request ' + method);
  };
  return { requests, handler };
}

test('WB01: a committed full-book delete still retires the job when legacy protection release fails', async () => {
  const book = makeBook();
  const core = createCoreHandler(book);
  let clearBookCalls = 0;
  const releaseArgs: Array<[string, string, number[] | undefined]> = [];
  offlineHooks.clearBook = async (): Promise<void> => { clearBookCalls += 1; };
  offlineHooks.clearChapter = async (): Promise<void> => { assert.fail('full-book delete must not clear single chapters'); };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  }, {
    downloads: {
      releaseLegacyDownloadProtection: async (sourceId: string, bookId: string, indexes?: number[]): Promise<void> => {
        releaseArgs.push([sourceId, bookId, indexes]);
        throw new Error('LEGACY_RELEASE_FAILED');
      },
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    const before = coordinator.jobs();
    assert.equal(before.length, 1);
    assert.deepEqual(before[0].retainedIndexes, [0, 1]);
    assert.equal(before[0].completedChapters, 2);
    await assert.rejects(() => coordinator.operate('delete', { book }), /LEGACY_RELEASE_FAILED/);
    assert.equal(clearBookCalls, 1);
    assert.deepEqual(releaseArgs, [[book.sourceId, book.bookId, undefined]]);
    assert.deepEqual(coordinator.jobs(), [], 'the committed deletion must retire the in-memory job');
    assert.deepEqual(coordinator.books(), []);
    const facts = await coordinator.captureProtectionFacts();
    assert.deepEqual(facts.retainedChapters, []);
    assert.deepEqual(facts.protectedChapters, []);
  } finally {
    delete offlineHooks.clearBook;
    delete offlineHooks.clearChapter;
    await coordinator.close();
  }
});

test('WB01: a failed clearBook keeps the retained job so its chapters stay protected', async () => {
  const book = makeBook();
  const core = createCoreHandler(book);
  let releaseCalls = 0;
  offlineHooks.clearBook = async (): Promise<void> => { throw new Error('CLEAR_BOOK_FAILED'); };
  offlineHooks.clearChapter = async (): Promise<void> => { assert.fail('full-book delete must not clear single chapters'); };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  }, {
    downloads: {
      releaseLegacyDownloadProtection: async (): Promise<void> => { releaseCalls += 1; },
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    await assert.rejects(() => coordinator.operate('delete', { book }), /CLEAR_BOOK_FAILED/);
    assert.equal(releaseCalls, 0, 'legacy protection is only released after Core commits the deletion');
    const jobs = coordinator.jobs();
    assert.equal(jobs.length, 1);
    assert.deepEqual(jobs[0].retainedIndexes, [0, 1]);
    assert.equal(jobs[0].completedChapters, 2);
    const facts = await coordinator.captureProtectionFacts();
    assert.deepEqual(facts.retainedChapters.map(chapter => chapter.chapterIndex), [0, 1]);
  } finally {
    delete offlineHooks.clearBook;
    delete offlineHooks.clearChapter;
    await coordinator.close();
  }
});
