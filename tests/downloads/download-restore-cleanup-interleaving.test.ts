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
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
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

const { ReaderRuntimeDirectExecutor } = await import('../../entry/src/main/ets/app/ReaderRuntimeDirectRequest.ts');
const { ReaderRuntimeDownloadsBridge } = await import('../../entry/src/main/ets/app/ReaderRuntimeDownloadsBridge.ts');
const { SharedDownloadStorageGateway } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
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

function createRecoverAfterStartupBridge(t: TestContext, handlers: {
  protection?: () => Promise<void>;
  cleanup?: (current: () => boolean) => Promise<boolean>;
  restore?: () => Promise<void>;
} = {}) {
  const events: string[] = [];
  const calls = { protection: 0, cleanup: 0, restore: 0 };
  const bridge = makeBridge({
    async request(method: string): Promise<never> {
      throw new Error(`unexpected Core RPC during startup recovery: ${method}`);
    },
  });
  t.after(() => bridge.closeCoordinator());
  const gateway = bridge.getDownloadStorageGateway();
  const coordinator = bridge.getDownloadCoordinator();
  gateway.restoreLegacyProtection = async (): Promise<void> => {
    calls.protection += 1;
    events.push('protection');
    await handlers.protection?.();
  };
  gateway.reconcilePendingCleanup = async (current: () => boolean): Promise<boolean> => {
    calls.cleanup += 1;
    events.push('cleanup');
    const settled = await handlers.cleanup?.(current);
    return settled ?? false;
  };
  coordinator.restore = async (): Promise<void> => {
    calls.restore += 1;
    events.push('restore');
    await handlers.restore?.();
  };
  let maintenanceCalls = 0;
  gateway.maintainAutomaticStorage = async () => { maintenanceCalls += 1; };
  const delayMs = 15_000;
  function assertNoMaintenance(reason: string) {
    t.mock.timers.tick(delayMs);
    assert.equal(maintenanceCalls, 0, reason);
  }
  function assertSingleDelayedMaintenance() {
    t.mock.timers.tick(delayMs - 1);
    assert.equal(maintenanceCalls, 0, 'maintenance must wait 15 seconds after recovery');
    t.mock.timers.tick(1);
    assert.equal(maintenanceCalls, 1, 'maintenance must run at the deadline');
    t.mock.timers.tick(delayMs);
    assert.equal(maintenanceCalls, 1, 'startup maintenance must run only once');
  }
  return { bridge, events, calls, assertNoMaintenance, assertSingleDelayedMaintenance };
}

test('Audit B P2: ReaderRuntimeDownloadsBridge recoverAfterStartup awaits protection restore, cleanup reconciliation, and coordinator restore in order', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gates = {
    protection: Promise.withResolvers<void>(),
    cleanup: Promise.withResolvers<void>(),
    restore: Promise.withResolvers<void>(),
  };
  const h = createRecoverAfterStartupBridge(t, {
    protection: () => gates.protection.promise,
    cleanup: async () => {
      await gates.cleanup.promise;
      return false;
    },
    restore: () => gates.restore.promise,
  });
  const cleanupErrors: Error[] = [];
  let settled = false;
  const recovery = h.bridge.recoverAfterStartup(() => true, (error: Error) => { cleanupErrors.push(error); }).then(
    () => { settled = true; },
    (error) => { settled = true; throw error; },
  );

  await nextTurn();
  assert.deepEqual(h.events, ['protection']);
  assert.deepEqual(h.calls, { protection: 1, cleanup: 0, restore: 0 });
  assert.equal(settled, false);
  h.assertNoMaintenance('maintenance must wait for protection restore');

  gates.protection.resolve();
  await nextTurn();
  assert.deepEqual(h.events, ['protection', 'cleanup']);
  assert.deepEqual(h.calls, { protection: 1, cleanup: 1, restore: 0 });
  assert.equal(settled, false);
  h.assertNoMaintenance('maintenance must wait for cleanup reconciliation');

  gates.cleanup.resolve();
  await nextTurn();
  assert.deepEqual(h.events, ['protection', 'cleanup', 'restore']);
  assert.deepEqual(h.calls, { protection: 1, cleanup: 1, restore: 1 });
  assert.equal(settled, false);
  h.assertNoMaintenance('maintenance must wait for coordinator restore');

  gates.restore.resolve();
  await recovery;
  assert.equal(settled, true);
  assert.deepEqual(cleanupErrors, []);
  assert.deepEqual(h.calls, { protection: 1, cleanup: 1, restore: 1 });
  h.assertSingleDelayedMaintenance();
});

test('Audit B P2: ReaderRuntimeDownloadsBridge recoverAfterStartup stops before cleanup and coordinator when protection restore fails', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failure = new Error('protection restore failed');
  const cleanupErrors: Error[] = [];
  const h = createRecoverAfterStartupBridge(t, { protection: () => Promise.reject(failure) });

  await assert.rejects(
    () => h.bridge.recoverAfterStartup(() => true, (error: Error) => { cleanupErrors.push(error); }),
    (error: unknown) => error === failure,
  );
  assert.deepEqual(h.events, ['protection']);
  assert.deepEqual(h.calls, { protection: 1, cleanup: 0, restore: 0 });
  assert.deepEqual(cleanupErrors, []);
  h.assertNoMaintenance('failed protection restore must prevent maintenance');
});

test('Audit B P2: ReaderRuntimeDownloadsBridge recoverAfterStartup reports cleanup failure and still restores coordinator', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failure = new Error('cleanup reconciliation failed');
  const cleanupErrors: Error[] = [];
  const h = createRecoverAfterStartupBridge(t, { cleanup: () => Promise.reject(failure) });

  await h.bridge.recoverAfterStartup(() => true, (error: Error) => { cleanupErrors.push(error); });
  assert.deepEqual(h.events, ['protection', 'cleanup', 'restore']);
  assert.deepEqual(h.calls, { protection: 1, cleanup: 1, restore: 1 });
  assert.deepEqual(cleanupErrors, [failure]);
  h.assertSingleDelayedMaintenance();
});

test('Audit B P2: ReaderRuntimeDownloadsBridge recoverAfterStartup propagates coordinator restore failure without reporting cleanup error', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failure = new Error('coordinator restore failed');
  const cleanupErrors: Error[] = [];
  const h = createRecoverAfterStartupBridge(t, { restore: () => Promise.reject(failure) });

  await assert.rejects(
    () => h.bridge.recoverAfterStartup(() => true, (error: Error) => { cleanupErrors.push(error); }),
    (error: unknown) => error === failure,
  );
  assert.deepEqual(h.events, ['protection', 'cleanup', 'restore']);
  assert.deepEqual(h.calls, { protection: 1, cleanup: 1, restore: 1 });
  assert.deepEqual(cleanupErrors, []);
  h.assertNoMaintenance('failed coordinator restore must prevent maintenance');
});

test('Audit B P2: ReaderRuntimeDownloadsBridge recoverAfterStartup skips maintenance timer when not current or stopped during recovery', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const notCurrent = createRecoverAfterStartupBridge(t);
  let current = false;
  await notCurrent.bridge.recoverAfterStartup(() => current, () => {});
  current = true;
  assert.deepEqual(notCurrent.events, ['protection', 'cleanup', 'restore']);
  assert.deepEqual(notCurrent.calls, { protection: 1, cleanup: 1, restore: 1 });
  notCurrent.assertNoMaintenance('stale recovery must not schedule maintenance even if current again');

  const gates = {
    protection: Promise.withResolvers<void>(),
    cleanup: Promise.withResolvers<void>(),
    restore: Promise.withResolvers<void>(),
  };
  const stopped = createRecoverAfterStartupBridge(t, {
    protection: () => gates.protection.promise,
    cleanup: async () => {
      await gates.cleanup.promise;
      return false;
    },
    restore: () => gates.restore.promise,
  });
  const recovery = stopped.bridge.recoverAfterStartup(() => true, () => {});
  await nextTurn();
  assert.deepEqual(stopped.events, ['protection']);
  stopped.bridge.stopScheduledMaintenance();
  gates.protection.resolve();
  gates.cleanup.resolve();
  gates.restore.resolve();
  await recovery;
  assert.deepEqual(stopped.events, ['protection', 'cleanup', 'restore']);
  assert.deepEqual(stopped.calls, { protection: 1, cleanup: 1, restore: 1 });
  stopped.assertNoMaintenance('stop during recovery must prevent maintenance');
});

function createProductionWiredDs11Harness(options: {
  onCaptureInventory?: () => Promise<void>;
  onChapterContentCoreRpc?: () => Promise<void>;
  onExecuteRequest?: (method: string) => void;
  waitForDownloadStorageIdle?: (bridge: InstanceType<typeof ReaderRuntimeDownloadsBridge>) => Promise<void>;
} = {}) {
  const coreRpcCalls: string[] = [];
  let prefetchSettled = false;
  let reportBinding: { operationId: string; sequence: number; payloadFingerprint: string } | undefined;
  let reportSettled = false;

  const fakeCoreRuntime = {
    recentTerminalMetadata: [],
    send(): number {
      throw new Error('Unexpected raw send in DS-11 test');
    },
    waitForResult(): Promise<never> {
      throw new Error('Unexpected waitForResult in DS-11 test');
    },
    async request(method: string, params: Record<string, unknown> = {}) {
      coreRpcCalls.push(method);
      if (method === 'cache.storage.summary') {
        return {
          type: 'result' as const,
          protocolVersion: 1,
          requestId: 1,
          data: {
            totalBytes: 0,
            retainedBytes: 0,
            automaticBytes: 0,
            cleanableBytes: 0,
            protectedChapters: [],
            removedChapters: [],
            completedQueueChapters: [],
            completedQueueHasMore: false,
          },
        };
      }
      if (method === 'cache.storage.cleanup') {
        return {
          type: 'result' as const,
          protocolVersion: 1,
          requestId: 2,
          data: { removedContentBytes: 0, removedChapters: [], hasMore: false },
        };
      }
      if (method === 'cache.download.operation.query') {
        if (params['action'] === 'prefetch') {
          const binding = { operationId: 'op-ds11-1', sequence: 1, payloadFingerprint: 'fp-ds11' };
          if (params['operationId'] === undefined) {
            return {
              type: 'result' as const,
              protocolVersion: 1,
              requestId: 3,
              data: prefetchSettled
                ? { head: null, receipt: null, canResumeOriginal: false }
                : { head: binding, receipt: null, canResumeOriginal: false },
            };
          }
          return {
            type: 'result' as const,
            protocolVersion: 1,
            requestId: 4,
            data: {
              head: binding,
              receipt: {
                binding,
                action: 'prefetch',
                phase: prefetchSettled ? 'settled' : 'committed',
                data: {
                  sourceId: shelfBook.sourceId,
                  bookId: shelfBook.bookId,
                  chapterRange: [0, 1],
                  materializations: [
                    {
                      chapterIndex: 0,
                      token: 'mat-tok-0',
                      hasImages: true,
                      materializationCompleted: false,
                    },
                  ],
                },
              },
              canResumeOriginal: false,
            },
          };
        }
        if (params['action'] === 'report' && reportBinding !== undefined && params['operationId'] === reportBinding.operationId) {
          return {
            type: 'result' as const,
            protocolVersion: 1,
            requestId: 5,
            data: {
              head: reportBinding,
              receipt: {
                binding: reportBinding,
                action: 'report',
                phase: reportSettled ? 'settled' : 'committed',
                data: {
                  sourceId: shelfBook.sourceId,
                  bookId: shelfBook.bookId,
                  chapterIndex: 0,
                  state: 'completed',
                  retainedCachedBody: true,
                },
              },
              canResumeOriginal: false,
            },
          };
        }
        return {
          type: 'result' as const,
          protocolVersion: 1,
          requestId: 5,
          data: { head: null, receipt: null, canResumeOriginal: false },
        };
      }
      if (method === 'cache.download.operation.settle') {
        const action = params['action'];
        if (action === 'prefetch') {
          prefetchSettled = true;
          return {
            type: 'result' as const,
            protocolVersion: 1,
            requestId: 9,
            data: {
              binding: {
                operationId: params['operationId'],
                sequence: params['sequence'],
                payloadFingerprint: params['payloadFingerprint'],
              },
              action: 'prefetch',
              phase: 'settled',
              data: {},
            },
          };
        }
        if (action === 'report') {
          reportSettled = true;
          return {
            type: 'result' as const,
            protocolVersion: 1,
            requestId: 9,
            data: {
              binding: {
                operationId: params['operationId'],
                sequence: params['sequence'],
                payloadFingerprint: params['payloadFingerprint'],
              },
              action: 'report',
              phase: 'settled',
              data: {
                sourceId: shelfBook.sourceId,
                bookId: shelfBook.bookId,
                chapterIndex: 0,
                state: 'completed',
                retainedCachedBody: true,
              },
            },
          };
        }
      }
      if (method === 'cache.book.status') {
        return {
          type: 'result' as const,
          protocolVersion: 1,
          requestId: 6,
          data: {
            sourceId: shelfBook.sourceId,
            bookId: shelfBook.bookId,
            tocAvailable: true,
            catalogVersion: 'cat-ds11-1',
            chapters: [
              {
                chapterIndex: 0,
                title: 'Chapter 0',
                url: 'https://example.test/src-1/book-1/0',
                state: 'inProgress',
                cachedBytes: 0,
              },
            ],
          },
        };
      }
      if (method === 'chapter.content') {
        await options.onChapterContentCoreRpc?.();
        return {
          type: 'result' as const,
          protocolVersion: 1,
          requestId: 7,
          data: {
            sourceId: shelfBook.sourceId,
            bookId: shelfBook.bookId,
            chapterIndex: 0,
            chapterTitle: 'Chapter 0',
            content: '<article>A complete, readable chapter body for the DS-11 restore vs cleanup wait wiring test.<img src="https://example.test/ds11.png"></article>',
            via: 'cache',
          },
        };
      }
      if (method === 'cache.chapter.materialization.report') {
        reportBinding = {
          operationId: String(params['operationId']),
          sequence: Number(params['sequence']),
          payloadFingerprint: 'fp-report-0',
        };
        reportSettled = false;
        return {
          type: 'result' as const,
          protocolVersion: 1,
          requestId: 8,
          data: {
            sourceId: shelfBook.sourceId,
            bookId: shelfBook.bookId,
            chapterIndex: 0,
            state: 'completed',
            retainedCachedBody: true,
          },
        };
      }
      throw new Error(`Unexpected Core RPC in DS-11 harness: ${method}`);
    },
  };

  let bridge!: InstanceType<typeof ReaderRuntimeDownloadsBridge>;
  const waitIdle = (): Promise<void> =>
    options.waitForDownloadStorageIdle !== undefined
      ? options.waitForDownloadStorageIdle(bridge)
      : bridge.waitForDownloadStorageIdle();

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
    currentRuntime: () => fakeCoreRuntime as never,
    isReady: () => true,
    readingEntryPreparations: () => ({
      observeCoreChange: () => false,
      invalidateCachedChapters: () => {},
    }) as never,
    waitForDownloadStorageIdle: waitIdle,
    closeMangaPreparation: async () => {},
    advancePreparationIntentEpoch: () => {},
    wakeReadingPreparations: () => {},
    notifySourceManagementChanged: () => {},
    withLibraryReplacement: async (work) => work(async () => {}, () => true),
  });

  const executeRequest = (method: string, params: Record<string, unknown> = {}, requestOptions?: Record<string, unknown>) => {
    options.onExecuteRequest?.(method);
    return executor.execute(method, params as never, requestOptions as never);
  };

  bridge = new ReaderRuntimeDownloadsBridge({
    runtime: createDownloadRuntimePortFixture({
      request: executeRequest,
      readDownloadStorageBindings: () => bridge.readDownloadStorageBindings(),
    }, {
      downloads: {
        waitForDownloadStorageIdle: waitIdle,
      },
      imageResources: {
        prefetchReadingImage: async () => {},
        markOfflineImageChapterComplete: async () => {},
        isOfflineImageChapterComplete: async () => true,
      },
    }) as never,
    shelf: async () => [shelfBook as never],
    storage: () => makeStorageDiskStub({
      captureReadingStorageInventory: async () => {
        await options.onCaptureInventory?.();
        return { files: [], writeRevision: 0 };
      },
    }) as never,
    isCurrentReady: () => true,
    request: executeRequest as never,
  });

  return {
    bridge,
    executor,
    gateway: bridge.getDownloadStorageGateway(),
    coordinator: bridge.getDownloadCoordinator(),
    coreRpcCalls,
    isPrefetchSettled: () => prefetchSettled,
  };
}

test('DS-11: ReaderRuntimeDirectExecutor blocks coordinator.restore() chapter.content at waitForDownloadStorageIdle until gateway.cleanup() settles', { timeout: 5000 }, async () => {
  const inventoryStarted = Promise.withResolvers<void>();
  const inventoryGate = Promise.withResolvers<void>();
  const chapterExecuteEntered = Promise.withResolvers<void>();

  const harness = createProductionWiredDs11Harness({
    onCaptureInventory: async () => {
      inventoryStarted.resolve();
      await inventoryGate.promise;
    },
    onExecuteRequest: (method) => {
      if (method === 'chapter.content') {
        chapterExecuteEntered.resolve();
      }
    },
  });

  try {
    const activeCleanup = harness.gateway.cleanup();
    await inventoryStarted.promise;
    assert.equal(harness.gateway.hasActiveMutation(), true);

    let restoreSettled = false;
    const restorePromise = harness.coordinator.restore().then(
      () => { restoreSettled = true; },
      (err) => { restoreSettled = true; throw err; },
    );

    // Wait until coordinator.restore() enters ReaderRuntimeDirectExecutor.execute('chapter.content', ...).
    await chapterExecuteEntered.promise;
    for (let i = 0; i < 8; i += 1) await nextTurn();

    assert.equal(
      harness.coreRpcCalls.filter(m => m === 'chapter.content').length,
      0,
      'chapter.content Core RPC must stay at 0 while gateway.cleanup() is active',
    );
    assert.equal(restoreSettled, false);

    // Release cleanup inventory -> cleanup finishes -> waitForDownloadStorageIdle resolves -> chapter.content dispatches & restore settles!
    inventoryGate.resolve();
    await Promise.all([activeCleanup, restorePromise]);

    assert.equal(harness.gateway.hasActiveMutation(), false);
    assert.equal(harness.coreRpcCalls.filter(m => m === 'chapter.content').length, 1);
    assert.equal(harness.coordinator.snapshot().error, '', `rpcCalls=${harness.coreRpcCalls.join(',')}`);
    assert.equal(harness.isPrefetchSettled(), true);
  } finally {
    inventoryGate.resolve();
    await harness.bridge.closeCoordinator();
  }
});

test('DS-11: while coordinator.restore() is paused inside ReaderRuntimeDirectExecutor chapter.content Core RPC, readDownloadStorageBindings() returns promptly without deadlocking', { timeout: 5000 }, async () => {
  const chapterRpcEntered = Promise.withResolvers<void>();
  const chapterRpcGate = Promise.withResolvers<void>();

  const harness = createProductionWiredDs11Harness({
    onChapterContentCoreRpc: async () => {
      chapterRpcEntered.resolve();
      await chapterRpcGate.promise;
    },
  });

  try {
    let restoreSettled = false;
    const restorePromise = harness.coordinator.restore().then(
      () => { restoreSettled = true; },
      (err) => { restoreSettled = true; throw err; },
    );

    await chapterRpcEntered.promise;
    const bindings = await harness.bridge.readDownloadStorageBindings();
    assert.equal(restoreSettled, false);
    assert.deepEqual(bindings.protectedChapters, [{ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 0 }]);

    chapterRpcGate.resolve();
    await restorePromise;
    assert.equal(harness.coordinator.snapshot().error, '', `rpcCalls=${harness.coreRpcCalls.join(',')}`);
    assert.equal(harness.isPrefetchSettled(), true);
  } finally {
    chapterRpcGate.resolve();
    await harness.bridge.closeCoordinator();
  }
});
