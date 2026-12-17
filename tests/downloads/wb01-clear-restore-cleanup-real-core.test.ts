import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { downloadChapterUrl, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': createStrictOhosUtilStub({
      fixedUuid: '12345678-1234-4234-8123-123456789abc',
    }),
  },
  suffixes: {
    '/ReaderCoreGateway': `
      export class ReaderCoreGateway {}
    `,
    '/MangaDownloadActionsGateway': `
      export class MangaDownloadActionsGateway {}
    `,
  },
});

const { ReaderRuntimeDirectExecutor } = await import('../../entry/src/main/ets/app/ReaderRuntimeDirectRequest.ts');
const { ReaderRuntimeDownloadsBridge } = await import('../../entry/src/main/ets/app/ReaderRuntimeDownloadsBridge.ts');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

const shelfBook = {
  sourceId: 'src-1',
  bookId: 'book-1',
  title: 'Test Novel',
  author: 'Author',
  coverUrl: '',
  kind: '玄幻',
  contentKind: 'text',
  addedAt: 1,
};

function makeStorageDiskStub(overrides: Record<string, unknown> = {}) {
  return {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({
      totalBytes: 8 * 1024 * 1024 * 1024,
      freeBytes: 2 * 1024 * 1024 * 1024,
      cacheBudgetBytes: 512 * 1024 * 1024,
      systemReserveBytes: 256 * 1024 * 1024,
    }),
    captureReadingStorageInventory: async () => ({ files: [], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [], availableBytes: 2 * 1024 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    clearMangaRebuildableCache: async () => {},
    maintainMangaStorage: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 0, deletedBytes: 0 }),
    ...overrides,
  };
}

test('wb01 real Core: active storage cleanup holds coordinator.restore chapter.content at waitForDownloadStorageIdle while bindings stay readable', { timeout: 15000 }, async (t) => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-wb01-restore-cleanup-'));
  const rpcCalls: string[] = [];
  let closeCore: (() => Promise<void>) | undefined;
  let closeBridge: (() => Promise<void>) | undefined;
  t.after(async () => {
    try {
      await closeBridge?.();
    } finally {
      try {
        await closeCore?.();
      } finally {
        await rm(dataDirectory, { recursive: true, force: true });
      }
    }
  });
  const cli = await createRealCoreCliRuntime({
    dataDirectory,
    beforeDispatch(method) { rpcCalls.push(method); },
  });
  closeCore = () => cli.close();

  const { sourceId, bookId } = shelfBook;
  const baseUrl = `https://example.test/${sourceId}`;
  await cli.request('source.import', { sourceId, baseUrl, bookSource: {
    bookSourceName: 'Wb01 restore cleanup source', bookSourceUrl: baseUrl, bookSourceType: 0,
    ruleToc: { chapterList: 'ol li', chapterName: 'a@text', chapterUrl: 'a@href' },
    ruleContent: { content: 'article@html' },
  } });
  await installDownloadCatalog(cli, shelfBook, 4);
  const chapterUrl = downloadChapterUrl(bookId, 3);
  await cli.request('chapter.content', {
    sourceId, bookId, chapterIndex: 3, chapterUrl, chapterTitle: 'Chapter 3',
    chapterResponse: '<article>A complete, readable chapter body for the wb01 restore cleanup race.<img src="https://example.test/wb01.png"></article>',
  });
  const operationId = '12345678-1234-4234-8123-123456789abc/1';
  await cli.request('cache.book.prefetch', {
    sourceId, bookId, chapterRange: [3, 4], requestedAt: 20, operationId, sequence: 1,
  });
  const getPhase = async (): Promise<string> => {
    const { data } = await cli.request('cache.download.operation.query', { sourceId, bookId, action: 'prefetch', operationId });
    return (data.receipt as { phase: string }).phase;
  };
  assert.equal(await getPhase(), 'committed');
  rpcCalls.length = 0;

  const inventoryStarted = Promise.withResolvers<void>();
  const inventoryGate = Promise.withResolvers<void>();
  const idleWaitEntered = Promise.withResolvers<void>();
  let inventoryEntered = false;
  let bridge!: InstanceType<typeof ReaderRuntimeDownloadsBridge>;
  const waitIdle = (): Promise<void> => bridge.waitForDownloadStorageIdle();
  const executor = new ReaderRuntimeDirectExecutor({
    host: { registerSourceCheck: () => () => {} } as never,
    images: {
      retireInvalidDisplaySessions: () => {},
      waitForIdle: async () => {},
      storage: {
        clearMangaRebuildableCache: async () => ({ deletedBytes: 0, deletedFiles: 0 }),
        withMangaStorageRestore: async (fn: () => Promise<unknown>) => fn(),
      },
    } as never,
    mangaProbes: { beginRequest: () => undefined } as never,
    start: async () => {},
    currentRuntime: () => cli as never,
    isReady: () => true,
    readingEntryPreparations: () => ({
      observeCoreChange: () => false,
      invalidateCachedChapters: () => {},
    }) as never,
    waitForDownloadStorageIdle: async () => {
      idleWaitEntered.resolve();
      await waitIdle();
    },
    closeMangaPreparation: async () => {},
    advancePreparationIntentEpoch: () => {},
    wakeReadingPreparations: () => {},
    notifySourceManagementChanged: () => {},
    withLibraryReplacement: async (work) => work(async () => {}, () => true),
  });
  const executeRequest = (method: string, params: Record<string, unknown> = {}, requestOptions?: Record<string, unknown>) =>
    executor.execute(method, params as never, requestOptions as never);
  const runtimeFixture = createDownloadRuntimePortFixture({
    ...cli,
    request: executeRequest,
  }, {
    downloads: { waitForDownloadStorageIdle: waitIdle },
    imageResources: {
      prefetchReadingImage: async () => {},
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => true,
    },
  });
  bridge = new ReaderRuntimeDownloadsBridge({
    runtime: runtimeFixture as never,
    shelf: async () => [shelfBook as never],
    storage: () => makeStorageDiskStub({
      captureReadingStorageInventory: async () => {
        if (!inventoryEntered) {
          inventoryEntered = true;
          inventoryStarted.resolve();
        }
        await inventoryGate.promise;
        return { files: [], writeRevision: 0 };
      },
    }) as never,
    isCurrentReady: () => true,
    request: executeRequest as never,
  });
  closeBridge = () => bridge.closeCoordinator();
  const gateway = bridge.getDownloadStorageGateway();
  const coordinator = bridge.getDownloadCoordinator();

  const cleanupPromise = gateway.cleanup();
  await inventoryStarted.promise;
  assert.equal(gateway.hasActiveMutation(), true);

  let restoreSettled = false;
  const restorePromise = coordinator.restore().then(
    () => { restoreSettled = true; },
    (error) => { restoreSettled = true; throw error; },
  );
  await Promise.race([
    idleWaitEntered.promise,
    restorePromise.then(() => {
      throw new Error('coordinator.restore completed before reaching the storage idle boundary');
    }),
  ]);
  for (let i = 0; i < 8; i += 1) await nextTurn();
  assert.equal(
    rpcCalls.filter(method => method === 'chapter.content').length,
    0,
    `chapter.content Core RPC must wait for the active storage cleanup; rpcCalls=${rpcCalls.join(',')}`,
  );
  assert.equal(restoreSettled, false);

  const bindings = await bridge.readDownloadStorageBindings();
  assert.equal(restoreSettled, false);
  assert.deepEqual(bindings.protectedChapters, [{ sourceId, bookId, chapterIndex: 3 }]);

  inventoryGate.resolve();
  const cleanup = await cleanupPromise;
  await restorePromise;
  assert.equal(cleanup.cleanupError, undefined);
  assert.equal(gateway.hasActiveMutation(), false);
  assert.equal(rpcCalls.filter(method => method === 'chapter.content').length, 1);
  assert.equal(coordinator.snapshot().error, '', `rpcCalls=${rpcCalls.join(',')}`);
  assert.equal(await getPhase(), 'settled');
});
