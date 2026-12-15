import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { downloadChapterUrl, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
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

const { ReaderRuntimeDownloadsBridge } = await import('../../entry/src/main/ets/app/ReaderRuntimeDownloadsBridge.ts');
const { SharedDownloadStorageGateway } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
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

async function makeRealRuntimeBridge(t: TestContext, options: {
  onChapterContent?: () => Promise<void>;
  releaseChapterGate?: () => void;
} = {}) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-download-interleaving-'));
  const rpcCalls: string[] = [];
  let raceArmed = false;
  let closeCore: (() => Promise<void>) | undefined;
  let closeBridge: (() => Promise<void>) | undefined;
  t.after(async () => {
    options.releaseChapterGate?.();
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
    async beforeDispatch(method) {
      rpcCalls.push(method);
      if (raceArmed && method === 'chapter.content') await options.onChapterContent?.();
    },
  });
  closeCore = () => cli.close();
  const { sourceId, bookId } = shelfBook;
  const baseUrl = `https://example.test/${sourceId}`;
  await cli.request('source.import', { sourceId, baseUrl, bookSource: {
    bookSourceName: 'Restore race source', bookSourceUrl: baseUrl, bookSourceType: 0,
    ruleToc: { chapterList: 'ol li', chapterName: 'a@text', chapterUrl: 'a@href' },
    ruleContent: { content: 'article@html' },
  } });
  await installDownloadCatalog(cli, shelfBook, 4);
  // Seed the body before the race is armed. The cached Core body lets the
  // prefetch issue a real materialization lease without a Host callback.
  const chapterUrl = downloadChapterUrl(bookId, 3);
  await cli.request('chapter.content', {
    sourceId, bookId, chapterIndex: 3, chapterUrl, chapterTitle: 'Chapter 3',
    chapterResponse: '<article>A complete, readable chapter body for the restore race.<img src="https://example.test/restore.png"></article>',
  });
  const operationId = '12345678-1234-4234-8123-123456789abc/1';
  await cli.request('cache.book.prefetch', {
    sourceId, bookId, chapterRange: [3, 4], requestedAt: 20, operationId, sequence: 1,
  });
  const getPhase = async () => {
    const { data } = await cli.request('cache.download.operation.query', { sourceId, bookId, action: 'prefetch', operationId });
    return (data.receipt as { phase: string }).phase;
  };
  assert.equal(await getPhase(), 'committed');
  rpcCalls.length = 0;
  raceArmed = true;

  const bridge = makeBridge(cli, {
    imageResources: {
      prefetchReadingImage: async () => {},
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => true,
    },
  });
  closeBridge = () => bridge.closeCoordinator();
  return { bridge, rpcCalls, getPhase };
}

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

function makeBridge(
  runtimePort: { request: (...args: never[]) => Promise<unknown> },
  overrides?: Parameters<typeof createDownloadRuntimePortFixture>[1],
  diskOverrides?: Record<string, unknown>,
) {
  return new ReaderRuntimeDownloadsBridge({
    runtime: createDownloadRuntimePortFixture(runtimePort, overrides) as never,
    shelf: async () => [shelfBook as never],
    storage: () => makeStorageDiskStub(diskOverrides) as never,
    isCurrentReady: () => true,
    request: runtimePort.request as never,
  });
}

test('R22: readDownloadStorageBindings inspects pending prefetch facts without calling restore() or chapter.content', async (t) => {
  const { bridge, rpcCalls } = await makeRealRuntimeBridge(t);
  const bindings = await bridge.readDownloadStorageBindings();

  assert.deepEqual(bindings.protectedChapters, [{ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 }]);
  assert.equal(rpcCalls.includes('chapter.content'), false);
  assert.equal(rpcCalls.includes('cache.book.status'), false);
});

test('R22: concurrent restore() paused before chapter.content never deadlocks readDownloadStorageBindings()', { timeout: 5000 }, async (t) => {
  const storageIdleGate = Promise.withResolvers<void>();
  const chapterGateEntered = Promise.withResolvers<void>();

  const { bridge, rpcCalls, getPhase } = await makeRealRuntimeBridge(t, {
    releaseChapterGate: () => storageIdleGate.resolve(),
    onChapterContent: async () => {
      chapterGateEntered.resolve();
      await storageIdleGate.promise;
    },
  });

  const coordinator = bridge.getDownloadCoordinator();
  const restorePromise = coordinator.restore();
  const phase = await Promise.race([
    chapterGateEntered.promise.then(() => 'chapter.content'),
    restorePromise.then(() => 'restore completed'),
  ]);
  assert.equal(phase, 'chapter.content', `rpcCalls=${rpcCalls.join(',')} error=${coordinator.snapshot().error}`);

  let restoreSettled = false;
  void restorePromise.then(() => { restoreSettled = true; }, () => { restoreSettled = true; });

  // readDownloadStorageBindings must resolve immediately without waiting for restorePromise or chapter.content.
  try {
    const bindings = await bridge.readDownloadStorageBindings();
    assert.equal(restoreSettled, false);
    assert.deepEqual(bindings.protectedChapters, [{ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 }]);
  } finally {
    storageIdleGate.resolve();
  }

  await restorePromise;
  assert.equal(coordinator.snapshot().error, '', `rpcCalls=${rpcCalls.join(',')}`);
  assert.equal(await getPhase(), 'settled');
});

test('R34: readDownloadStorageBindings fails closed with DownloadReceiptPending when prefetch head exists without readable receipt', async () => {
  const runtimePort = {
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'cache.download.operation.query' && params['action'] === 'prefetch') {
        const binding = { operationId: 'op-prefetch-unknown', sequence: 1, payloadFingerprint: 'fp-1' };
        if (params['operationId'] === undefined) {
          return { data: { head: binding, receipt: null, canResumeOriginal: false } };
        }
        return { data: { head: binding, receipt: null, canResumeOriginal: false } };
      }
      return { data: { head: null, receipt: null, canResumeOriginal: false } };
    },
  };
  const bridge = new ReaderRuntimeDownloadsBridge({
    runtime: createDownloadRuntimePortFixture(runtimePort) as never,
    shelf: async () => [shelfBook as never],
    storage: () => ({}) as never,
    isCurrentReady: () => true,
    request: runtimePort.request as never,
  });
  await assert.rejects(() => bridge.readDownloadStorageBindings(), /上次下载尚未取得 Core 完成回执/);
  await bridge.closeCoordinator();
});

test('M11: closeCoordinator unregisters activation cache reset callback on retired downloads bridge', async () => {
  const runtime = { async request(): Promise<never> { throw new Error('unexpected Core RPC'); } };
  const scope = createDownloadRuntimePortFixture(runtime);
  const create = () => new ReaderRuntimeDownloadsBridge({
    runtime: scope as never,
    shelf: async () => [],
    storage: () => ({}) as never,
    isCurrentReady: () => true,
    request: runtime.request,
  });
  const closed = create();
  const live = create();
  closed.setDownloadReadingProtection('src-1', 'book-1', 3);
  live.setDownloadReadingProtection('src-1', 'book-1', 3);
  const liveValidity = live.captureDownloadStorageValidity();

  await closed.closeCoordinator();
  flushRegisteredLibraryCaches(undefined, scope);

  // Closed bridge did not advance or clear its protection on cache reset, while live bridge did.
  assert.equal(closed.protectsDownloadStorageChapter({ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 } as never), true);
  assert.equal(liveValidity(), false);
  assert.equal(live.protectsDownloadStorageChapter({ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 } as never), false);
  await live.closeCoordinator();
});

test('DS-11: real SharedDownloadStorageGateway waitForDownloadStorageIdle blocks until active storage mutation settles', async () => {
  const inventoryStarted = Promise.withResolvers<void>();
  const inventoryGate = Promise.withResolvers<void>();
  const runtime = {
    async request(method: string) {
      if (method === 'cache.storage.summary') {
        return {
          data: {
            totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
            protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
          },
        };
      }
      if (method === 'cache.storage.cleanup') {
        return {
          data: { removedContentBytes: 0, removedChapters: [], hasMore: false },
        };
      }
      return { data: { head: null, receipt: null, canResumeOriginal: false } };
    },
    readDownloadStorageBindings: async () => ({ retainedChapters: [], protectedChapters: [] }),
  };

  const bridge = makeBridge(runtime, undefined, {
    captureReadingStorageInventory: async () => {
      inventoryStarted.resolve();
      await inventoryGate.promise;
      return { files: [], writeRevision: 0 };
    },
  });
  const gateway = bridge.getDownloadStorageGateway();
  assert.equal(gateway instanceof SharedDownloadStorageGateway, true);

  const activeCleanup = gateway.cleanup();
  await inventoryStarted.promise;
  assert.equal(gateway.hasActiveMutation(), true);

  let idleResolved = false;
  const idleWait = bridge.waitForDownloadStorageIdle().then(() => { idleResolved = true; });
  for (let i = 0; i < 8; i += 1) await nextTurn();
  assert.equal(idleResolved, false, 'waitForDownloadStorageIdle must wait while storage mutation is active');

  inventoryGate.resolve();
  await Promise.all([activeCleanup, idleWait]);
  assert.equal(idleResolved, true);
  assert.equal(gateway.hasActiveMutation(), false);
  await bridge.closeCoordinator();
});

test('Audit B P2: ReaderRuntimeDownloadsBridge clears automaticMaintenanceTimer on library switch, background, and retire/close', async () => {
  const createRecoveryBridge = () => {
    const runtime = createDownloadRuntimePortFixture({
      async request(method: string) {
        if (method === 'cache.storage.summary') {
          return {
            data: {
              totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
              protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
            },
          };
        }
        return { data: { head: null, receipt: null, canResumeOriginal: false } };
      },
      readDownloadStorageBindings: async () => ({ retainedChapters: [], protectedChapters: [] }),
    });
    const bridge = new ReaderRuntimeDownloadsBridge({
      runtime: runtime as never,
      shelf: async () => [],
      storage: () => makeStorageDiskStub() as never,
      isCurrentReady: () => true,
      request: runtime.request,
    });
    return { runtime, bridge };
  };

  // 1. Library switch clears automaticMaintenanceTimer
  const sw = createRecoveryBridge();
  await sw.bridge.recoverAfterStartup(() => true, () => {});
  const swInternal = sw.bridge as unknown as { automaticMaintenanceTimer: number };
  assert.notEqual(swInternal.automaticMaintenanceTimer, -1, 'timer should be armed after recoverAfterStartup');
  flushRegisteredLibraryCaches(undefined, sw.runtime);
  assert.equal(swInternal.automaticMaintenanceTimer, -1, 'library switch must clear automaticMaintenanceTimer');
  await sw.bridge.closeCoordinator();

  // 2. Background transition clears automaticMaintenanceTimer
  const bg = createRecoveryBridge();
  await bg.bridge.recoverAfterStartup(() => true, () => {});
  const bgInternal = bg.bridge as unknown as { automaticMaintenanceTimer: number };
  assert.notEqual(bgInternal.automaticMaintenanceTimer, -1);
  readerForegroundWork(bg.runtime).setForeground(false);
  assert.equal(bgInternal.automaticMaintenanceTimer, -1, 'background transition must clear automaticMaintenanceTimer');
  await bg.bridge.closeCoordinator();

  // 3. Runtime retire/close via readerForegroundWork.close() clears automaticMaintenanceTimer
  const cl = createRecoveryBridge();
  await cl.bridge.recoverAfterStartup(() => true, () => {});
  const clInternal = cl.bridge as unknown as { automaticMaintenanceTimer: number };
  assert.notEqual(clInternal.automaticMaintenanceTimer, -1);
  readerForegroundWork(cl.runtime).close();
  assert.equal(clInternal.automaticMaintenanceTimer, -1, 'runtime close must clear automaticMaintenanceTimer');
  await cl.bridge.closeCoordinator();
});
