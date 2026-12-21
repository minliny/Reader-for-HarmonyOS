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
  prefetchSelectedChapter?: (session: unknown, index: number, isCurrent?: () => boolean) => Promise<unknown>;
  prefetchTextRange?: (session: unknown, start: number, end: number, options?: unknown) => Promise<unknown>;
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
        prefetchSelectedChapter(session, index, isCurrent) {
          const hooks = globalThis.__wb01OfflineHooks;
          return hooks && hooks.prefetchSelectedChapter
            ? hooks.prefetchSelectedChapter(session, index, isCurrent)
            : Promise.resolve({ completedChapters: 1, failedChapters: 0 });
        }
        prefetchTextRange(session, start, end, options) {
          const hooks = globalThis.__wb01OfflineHooks;
          return hooks && hooks.prefetchTextRange
            ? hooks.prefetchTextRange(session, start, end, options)
            : Promise.resolve({ completed: new Set([start]), failures: new Map() });
        }
        loadProjection(session) {
          return Promise.resolve(session.entries ?? []);
        }
        loadDirectoryProjection(session) {
          return Promise.resolve(session.entries ?? []);
        }
      }`,
    '/ReadingLegacyOperationDrain': 'export class CacheClearOperationIntentStore {}',
  },
});

const { SharedDownloadCoordinator } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { ReadingOfflineHost } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingOfflineHost.ts'
);
const { readerForegroundWork } = await import(
  '../../entry/src/main/ets/common/ReaderForegroundWork.ts'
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

test('X-P1-10-F3: notifyMangaBookChanged aborts in-flight manga/text work and ReadingOfflineHost preserves protectedVersions', async () => {
  const savedAfterClear: unknown[] = [];
  let clearMarked = false;
  const persisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }>();
  const queueStore = {
    loadPendingQueueEntry: async (book: { sourceId: string; bookId: string; addedAt: number }) => {
      const entry = persisted.get(`${book.sourceId}:${book.bookId}`);
      return entry && entry.addedAt === book.addedAt ? entry : undefined;
    },
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }) => {
      if (clearMarked) savedAfterClear.push(entry);
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: [...entry.remainingIndexes] });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      persisted.delete(`${sid}:${bid}`);
    },
  };

  // --- Scenario 1: In-flight MANGA chapter + protectedVersions > 0 ---
  const mangaBook: ShelfBook = { sourceId: 'ms1', bookId: 'mb1', title: 'Manga', author: 'A', contentKind: 'manga', addedAt: 101 };
  const mangaEntered = Promise.withResolvers<void>();
  const mangaRelease = Promise.withResolvers<void>();
  let mangaOwnsChapter: (() => boolean) | undefined;
  offlineHooks.prefetchSelectedChapter = async (_session, _index, isCurrent) => {
    mangaOwnsChapter = isCurrent;
    mangaEntered.resolve();
    await mangaRelease.promise;
    return { completedChapters: 1, failedChapters: 0 };
  };
  const mangaRuntime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return result(1, {
          sourceId: mangaBook.sourceId, bookId: mangaBook.bookId, tocAvailable: true, catalogVersion: 'cat-v1',
          chapters: [0, 1].map(index => ({ chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing' })) as unknown as JsonObject[],
        });
      }
      if (method === 'cache.download.operation.query') return result(2, { head: null, receipt: null, canResumeOriginal: false });
      return result(3, {});
    },
  }, {
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
  });
  readerForegroundWork(mangaRuntime).setForeground(true);
  const mangaCoordinator = new SharedDownloadCoordinator(mangaRuntime as never, () => true, async () => [mangaBook]);
  try {
    await mangaCoordinator.submitBook(mangaBook, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    await mangaEntered.promise;
    // Observe active in-flight work strictly via public API (TEST-0B-4: no private work Map access).
    assert.ok(mangaCoordinator.job(mangaBook.sourceId, mangaBook.bookId) !== undefined, 'expected active job before clearBook');
    assert.equal(mangaOwnsChapter?.(), true, 'manga ownsChapter must be true while active before clearBook');
    const session = {
      identity: { sourceId: mangaBook.sourceId, bookId: mangaBook.bookId },
      contentKind: 'manga' as const,
      book: { title: 'Manga', author: 'A' },
      entries: [0, 1].map(index => ({ index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, navigable: true, variables: [] })),
    };

    // Protected outcome MUST flow through real operateManga('deleteDownloads') -> mangaActions.deleteSelectedDownloads.
    const protectedHost = new ReadingOfflineHost({
      ownsRuntime: () => true,
      gateway: {
        clearBook: async () => {},
        loadProjection: async () => session.entries,
        loadDirectoryProjection: async () => session.entries,
      } as never,
      mangaActions: {
        deleteSelectedDownloads: async () => ({ removedVersions: 1, protectedVersions: 1 }),
      } as never,
      coordinator: mangaCoordinator,
    });
    await protectedHost.operateManga(
      'deleteDownloads',
      0,
      { session: session as never, current: () => true, currentEntries: () => session.entries as never, emitEntries: () => {} },
      [{ chapterIndex: 0, chapterId: 'https://example.test/ch0', manifestVersion: 'v1' }],
    );
    assert.ok(mangaCoordinator.job(mangaBook.sourceId, mangaBook.bookId) !== undefined,
      'protectedVersions > 0 from deleteSelectedDownloads must preserve coordinator download job');
    assert.equal(mangaOwnsChapter?.(), true, 'protectedVersions > 0 must keep manga ownsChapter true');
    assert.equal(persisted.has('ms1:mb1'), true, 'protectedVersions > 0 must preserve persisted queue');

    // Unprotected clearBook (void return matching ReadingOfflineGateway.clearBook) MUST abort active coroutine immediately.
    const unprotectedHost = new ReadingOfflineHost({
      ownsRuntime: () => true,
      gateway: {
        clearBook: async () => {},
        loadProjection: async () => session.entries,
        loadDirectoryProjection: async () => session.entries,
      } as never,
      coordinator: mangaCoordinator,
    });
    clearMarked = true;
    const clearPromise = unprotectedHost.clearBook({
      session: session as never, current: () => true, currentEntries: () => session.entries as never, emitEntries: () => {},
    });
    await Promise.resolve();
    assert.equal(mangaOwnsChapter?.(), false, 'manga ownsChapter must return false immediately');
    mangaRelease.resolve();
    await clearPromise;
    assert.equal(mangaCoordinator.job(mangaBook.sourceId, mangaBook.bookId), undefined);
    assert.deepEqual(savedAfterClear, [], 'evicted manga coroutine must not persist queue after clearBook');
    assert.equal(persisted.has('ms1:mb1'), false);

    // Cold restart check: reconciling a fresh coordinator must not replay withdrawn manga work.
    const coldMangaCoordinator = new SharedDownloadCoordinator(mangaRuntime as never, () => true, async () => [mangaBook]);
    try {
      await coldMangaCoordinator.reconcileReceipts();
      assert.equal(coldMangaCoordinator.job(mangaBook.sourceId, mangaBook.bookId), undefined,
        'cold restart must not resurrect withdrawn manga work');
    } finally {
      await coldMangaCoordinator.close();
    }
  } finally {
    mangaRelease.resolve();
    delete offlineHooks.prefetchSelectedChapter;
    await mangaCoordinator.close();
  }

  // --- Scenario 1b: In-flight queue save must finish strictly BEFORE notifyMangaBookChanged deletes persisted queue ---
  const raceOrder: string[] = [];
  const saveEntered = Promise.withResolvers<void>();
  const releaseSave = Promise.withResolvers<void>();
  const racePersisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }>();
  let blockNextSave = false;
  const raceStore = {
    loadPendingQueueEntry: async () => undefined,
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }) => {
      if (blockNextSave) {
        blockNextSave = false;
        raceOrder.push('save:start');
        saveEntered.resolve();
        await releaseSave.promise;
        racePersisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: [...entry.remainingIndexes] });
        raceOrder.push('save:end');
        return;
      }
      racePersisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: [...entry.remainingIndexes] });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      raceOrder.push('remove');
      racePersisted.delete(`${sid}:${bid}`);
    },
  };
  const raceBook: ShelfBook = { sourceId: 'rs1', bookId: 'rb1', title: 'Race', author: 'A', contentKind: 'manga', addedAt: 102 };
  const raceRuntime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return result(1, {
          sourceId: raceBook.sourceId, bookId: raceBook.bookId, tocAvailable: true, catalogVersion: 'cat-v1',
          chapters: [0, 1].map(index => ({ chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing' })) as unknown as JsonObject[],
        });
      }
      if (method === 'cache.download.operation.query') return result(2, { head: null, receipt: null, canResumeOriginal: false });
      return result(3, {});
    },
  }, {
    downloads: { getDownloadStorageGateway: () => raceStore, waitForDownloadStorageIdle: async () => {} },
  });
  const ch0Done = Promise.withResolvers<void>();
  offlineHooks.prefetchSelectedChapter = async () => {
    await ch0Done.promise;
    return { completedChapters: 1, failedChapters: 0 };
  };
  readerForegroundWork(raceRuntime).setForeground(true);
  const raceCoordinator = new SharedDownloadCoordinator(raceRuntime as never, () => true, async () => [raceBook]);
  try {
    await raceCoordinator.submitBook(raceBook, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    blockNextSave = true;
    ch0Done.resolve();
    await saveEntered.promise;
    let notifyResolved = false;
    const notifyPromise = raceCoordinator
      .notifyMangaBookChanged(raceBook, 'deleteDownloads', undefined, { removedVersions: 1, protectedVersions: 0 })
      .then(() => { notifyResolved = true; });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(notifyResolved, false, 'notifyMangaBookChanged must wait for in-flight queue save to drain');
    releaseSave.resolve();
    await notifyPromise;
    assert.deepEqual(raceOrder, ['save:start', 'save:end', 'remove'], 'remove must run strictly after in-flight save settles');
    assert.equal(racePersisted.has('rs1:rb1'), false, 'in-flight save must never resurrect deleted queue entry');
  } finally {
    ch0Done.resolve();
    releaseSave.resolve();
    delete offlineHooks.prefetchSelectedChapter;
    await raceCoordinator.close();
  }

  // --- Scenario 2: In-flight TEXT range ---
  clearMarked = false;
  savedAfterClear.length = 0;
  const textBook = makeBook();
  const textEntered = Promise.withResolvers<void>();
  const textRelease = Promise.withResolvers<void>();
  let textKeepRange: (() => boolean) | undefined;
  let textWantsCh0: (() => boolean) | undefined;
  let textIsCurrent: (() => boolean) | undefined;
  let finishTextPrefetchCalls = 0;
  offlineHooks.prefetchTextRange = async (_session, _start, _end, options) => {
    const opts = options as { keepRange: () => boolean; wantsChapter: (i: number) => boolean; isCurrent: () => boolean };
    textKeepRange = opts.keepRange;
    textWantsCh0 = () => opts.wantsChapter(0);
    textIsCurrent = opts.isCurrent;
    textEntered.resolve();
    await textRelease.promise;
    return { completed: new Set([0, 1]), failures: new Map() };
  };
  const textRuntime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return result(1, {
          sourceId: textBook.sourceId, bookId: textBook.bookId, tocAvailable: true, catalogVersion: 'cat-v1',
          chapters: [0, 1].map(index => ({ chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing' })) as unknown as JsonObject[],
        });
      }
      if (method === 'cache.download.operation.query') return result(2, { head: null, receipt: null, canResumeOriginal: false });
      if (method === 'cache.book.finish') finishTextPrefetchCalls += 1;
      return result(3, {});
    },
  }, {
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
  });
  readerForegroundWork(textRuntime).setForeground(true);
  const textCoordinator = new SharedDownloadCoordinator(textRuntime as never, () => true, async () => [textBook]);
  try {
    await textCoordinator.submitBook(textBook, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    await textEntered.promise;
    clearMarked = true;
    await textCoordinator.notifyMangaBookChanged(textBook, 'deleteDownloads', undefined, { removedVersions: 1, protectedVersions: 0 });
    assert.equal(textKeepRange?.(), false, 'text keepRange must immediately return false after clearBook');
    assert.equal(textWantsCh0?.(), false, 'text wantsChapter(0) must immediately return false after clearBook');
    assert.equal(textIsCurrent?.(), false, 'text isCurrent must immediately return false after clearBook');
    textRelease.resolve();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(textCoordinator.job(textBook.sourceId, textBook.bookId), undefined);
    assert.equal(finishTextPrefetchCalls, 0);
    assert.deepEqual(savedAfterClear, []);
  } finally {
    textRelease.resolve();
    delete offlineHooks.prefetchTextRange;
    await textCoordinator.close();
  }
});

test('delete inner catch preserves original error and retires job even when clearPersistedQueue throws', async () => {
  const book = makeBook();
  const core = createCoreHandler(book);
  offlineHooks.clearBook = async (): Promise<void> => {};
  let failRemove = false;
  const queueStore = {
    loadPendingQueueEntry: async () => undefined,
    savePendingQueueEntry: async () => {},
    removePendingQueueEntry: async () => {
      if (failRemove) throw new Error('QUEUE_REMOVE_IO_FAILED');
    },
  };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  }, {
    downloads: {
      getDownloadStorageGateway: () => queueStore,
      releaseLegacyDownloadProtection: async (): Promise<void> => {
        throw new Error('ORIGINAL_DELETE_PROTECT_ERROR');
      },
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    assert.equal(coordinator.jobs().length, 1);
    failRemove = true;
    await assert.rejects(() => coordinator.operate('delete', { book }), /ORIGINAL_DELETE_PROTECT_ERROR/);
    assert.deepEqual(coordinator.jobs(), [], 'committed clearBook must still retire the in-memory job when queue persistence fails');
    await assert.rejects(() => coordinator.close(), /QUEUE_REMOVE_IO_FAILED/);
  } finally {
    delete offlineHooks.clearBook;
  }
});

test('restoreQueuedChapters defers cleanly when book clear fence is active without setting snapshot error', async () => {
  const { downloadKey } = await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
  const book = makeBook();
  let statusCalls = 0;
  const core = createCoreHandler(book);
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: async (method: string, params: JsonObject = {}) => {
      if (method === 'cache.book.status') statusCalls += 1;
      return core.handler(method, params);
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const internal = coordinator as unknown as {
      activeClearFences: Map<string, number>;
      restoreQueuedChapters: (b: ShelfBook, current: () => boolean) => Promise<void>;
    };
    const key = downloadKey(book.sourceId, book.bookId);
    internal.activeClearFences.set(key, 1);
    await internal.restoreQueuedChapters(book, () => true);
    assert.equal(statusCalls, 0, 'fenced restoreQueuedChapters must return early before querying core.status');
    assert.equal(coordinator.snapshot().error, '', 'fenced restoreQueuedChapters must not pollute snapshot.error');
    internal.activeClearFences.delete(key);
  } finally {
    await coordinator.close();
  }
});
