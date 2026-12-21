import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReaderLibraryActivationScope } from '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type {
  ReadingPreparationContext,
  ReadingSharedShelfSeeds,
} from '../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__wb03BackgroundFsHooks' }),
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderCoreGateway': 'export class ReaderCoreGateway {}',
    '/MangaDownloadActionsGateway': 'export class MangaDownloadActionsGateway {}',
    '/ReaderTransientFeedback': 'export function registerReaderSourceActionHandler() { return () => {}; }',
  },
});

const { ReadingEntryHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
const { ReaderBackgroundTaskCoordinator } = await import('../../entry/src/main/ets/app/ReaderBackgroundTaskCoordinator.ts');
const { ReaderBackgroundTasks } = await import('../../entry/src/main/ets/app/ReaderBackgroundTasks.ts');
const { ReaderRuntimeDownloadsBridge } = await import('../../entry/src/main/ets/app/ReaderRuntimeDownloadsBridge.ts');
const { ReadingRecordGateway } = await import('../../entry/src/main/ets/features/reading/application/ReadingRecordGateway.ts');
const { ReadingLegacyProgressRecovery } = await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyProgressDrain.ts');
const { ReaderRuntimeOwner: Owner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

let preparationContextCurrent = true;

function makeContext(overrides: Partial<ReadingPreparationContext> = {}): ReadingPreparationContext {
  return {
    isCurrent: () => preparationContextCurrent,
    foreground: () => true,
    shelfVisible: () => true,
    readingActive: () => false,
    settingsAvailable: () => true,
    revision: () => 'rev-1',
    diagnostic: () => {},
    ...overrides,
  };
}

test('R34: preparationVisibilityChanged calls setReadingPreparationContext once and preparePersisted retains default sync', async (t) => {
  const calls: Array<{ foreground: boolean; catalogAllowed: boolean }> = [];
  const paused: boolean[] = [];
  const owner = Owner.install({} as never);
  t.after(() => owner.close());
  const fakeRuntime = Object.assign(owner, {
    readingEntryPreparations() {
      return {
        setForeground(foreground: boolean, catalogAllowed: boolean) {
          calls.push({ foreground, catalogAllowed });
        },
        setPaused(value: boolean) { paused.push(value); },
        async preparePersistedShelf() {},
        prepareVisible() {},
      };
    },
    bookAcquisitions() {
      return {
        currentRevision() { return 'rev-0'; },
      };
    },
  });

  const host = new ReadingEntryHost(fakeRuntime);
  const shared = {
    runtime: fakeRuntime,
    revision: 'rev-1',
    seeds: Promise.resolve([]),
  } as unknown as ReadingSharedShelfSeeds;

  host.preparationVisibilityChanged(makeContext({ foreground: () => true, shelfVisible: () => true, readingActive: () => false }), shared);
  assert.deepEqual(calls, [{ foreground: true, catalogAllowed: true }]);
  assert.deepEqual(paused, [false]);

  host.preparePersisted(makeContext({ foreground: () => true, shelfVisible: () => false, readingActive: () => true }), shared);
  assert.deepEqual(calls, [
    { foreground: true, catalogAllowed: true },
    { foreground: true, catalogAllowed: false },
  ]);
  preparationContextCurrent = false;
  try {
    host.preparationVisibilityChanged(makeContext({ foreground: () => false }), shared);
    assert.equal(calls.length, 2, 'stale preparation context cannot publish a visibility transition');
  } finally {
    preparationContextCurrent = true;
  }
  await owner.close();
  host.preparationVisibilityChanged(makeContext({ foreground: () => true }), shared);
  assert.equal(calls.length, 2, 'retired owner cannot publish a third visibility transition');
});

test('R34: ReaderBackgroundTaskCoordinator deduplicates single-flight slots, prunes settled tasks, and drains in-flight work', async () => {
  const coordinator = new ReaderBackgroundTaskCoordinator();
  const recordDeferred = Promise.withResolvers<void>();
  const progressDeferred = Promise.withResolvers<void>();
  const mangaDeferred = Promise.withResolvers<void>();

  let recordStarts = 0;
  let progressStarts = 0;
  let mangaStarts = 0;
  const loggedErrors: string[] = [];

  assert.equal(
    coordinator.runSingleFlight('readingRecord', () => {
      recordStarts += 1;
      return recordDeferred.promise;
    }),
    true,
  );
  assert.equal(
    coordinator.runSingleFlight('readingRecord', () => {
      recordStarts += 1;
      return Promise.resolve();
    }),
    false,
  );

  assert.equal(
    coordinator.runSingleFlight('readingProgress', () => {
      progressStarts += 1;
      return progressDeferred.promise;
    }),
    true,
  );
  assert.equal(
    coordinator.runSingleFlight('readingProgress', () => {
      progressStarts += 1;
      return Promise.resolve();
    }),
    false,
  );

  assert.equal(
    coordinator.runSingleFlight('mangaExpiry', () => {
      mangaStarts += 1;
      return mangaDeferred.promise;
    }),
    true,
  );
  assert.equal(
    coordinator.runSingleFlight('mangaExpiry', () => {
      mangaStarts += 1;
      return Promise.resolve();
    }),
    false,
  );

  assert.equal(recordStarts, 1);
  assert.equal(progressStarts, 1);
  assert.equal(mangaStarts, 1);
  assert.equal(coordinator.activeCount(), 3);

  // Resolve readingRecord; activeCount must prune cleanly without waiting for drain().
  recordDeferred.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(coordinator.activeCount(), 2);
  assert.equal(coordinator.isRunning('readingRecord'), false);

  // Re-running readingRecord after settlement starts cleanly; reject gets caught by onError.
  assert.equal(
    coordinator.runSingleFlight(
      'readingRecord',
      () => Promise.reject(new Error('transient record error')),
      (error: Error) => loggedErrors.push(error.message),
    ),
    true,
  );
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(loggedErrors, ['transient record error']);
  assert.equal(coordinator.activeCount(), 2);

  // drain() waits for all still-in-flight tasks and clears slots.
  let drained = false;
  const draining = coordinator.drain().then(() => { drained = true; });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(drained, false);

  progressDeferred.resolve();
  mangaDeferred.resolve();
  await draining;
  assert.equal(drained, true);
  assert.equal(coordinator.activeCount(), 0);
  assert.equal(coordinator.isRunning('readingProgress'), false);
  assert.equal(coordinator.isRunning('mangaExpiry'), false);
});

test('R34: ReaderBackgroundTaskCoordinator drains work appended during an active drain', async () => {
  const coordinator = new ReaderBackgroundTaskCoordinator();
  const initial = Promise.withResolvers<void>();
  const appended = Promise.withResolvers<void>();
  let secondStarted = false;

  coordinator.track(initial.promise);
  const draining = coordinator.drain();
  await new Promise(resolve => setTimeout(resolve, 0));
  coordinator.track(appended.promise.then(() => { secondStarted = true; }));

  initial.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(secondStarted, false);
  assert.equal(coordinator.activeCount(), 1);

  appended.resolve();
  const results = await draining;
  assert.equal(secondStarted, true);
  assert.equal(results.length, 2);
  assert.ok(results.every(result => result.status === 'fulfilled'));
  assert.equal(coordinator.activeCount(), 0);
});

interface BackgroundSpy {
  order: string[];
  record: number;
  legacy: number;
  importFinalize: number;
  source: number;
  stop: number;
  downloadRecover: number;
  downloadRecoverArgs: unknown[];
  storageSummary: number;
  shelfRestore: number;
  legacyProgressReads: number;
  recordPreferencesOpened: number;
}

function createBackgroundSpy(): BackgroundSpy {
  return {
    order: [],
    record: 0,
    legacy: 0,
    importFinalize: 0,
    source: 0,
    stop: 0,
    downloadRecover: 0,
    downloadRecoverArgs: [],
    storageSummary: 0,
    shelfRestore: 0,
    legacyProgressReads: 0,
    recordPreferencesOpened: 0,
  };
}

function instrumentBackgroundOwner(spy: BackgroundSpy): () => void {
  const backgroundProto = ReaderBackgroundTasks.prototype as unknown as {
    recoverReadingRecord(this: unknown): void;
  };
  const recordProto = ReadingRecordGateway.prototype as unknown as {
    stopBackground(this: unknown): Promise<void>;
  };
  const legacyProto = ReadingLegacyProgressRecovery.prototype as unknown as {
    recover(this: unknown, ...args: unknown[]): Promise<unknown>;
  };
  const originalRecoverReadingRecord = backgroundProto.recoverReadingRecord;
  const originalStopBackground = recordProto.stopBackground;
  const originalLegacyRecover = legacyProto.recover;
  backgroundProto.recoverReadingRecord = function (this: unknown): void {
    spy.order.push('record');
    spy.record += 1;
    return originalRecoverReadingRecord.call(this);
  };
  recordProto.stopBackground = function (this: unknown): Promise<void> {
    spy.stop += 1;
    return originalStopBackground.call(this);
  };
  legacyProto.recover = function (this: unknown, ...args: unknown[]): Promise<unknown> {
    spy.order.push('legacy');
    spy.legacy += 1;
    return originalLegacyRecover.apply(this, args as never);
  };
  let restored = false;
  return (): void => {
    if (restored) return;
    restored = true;
    backgroundProto.recoverReadingRecord = originalRecoverReadingRecord;
    recordProto.stopBackground = originalStopBackground;
    legacyProto.recover = originalLegacyRecover;
  };
}

function makeStorageDiskStub() {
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
  };
}

function makeCoreRuntime(spy: BackgroundSpy) {
  return {
    async request(method: string, _params: Record<string, unknown> = {}) {
      if (method === 'cache.storage.summary') {
        spy.storageSummary += 1;
        return {
          data: {
            totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
            protectedChapters: [], removedChapters: [],
            completedQueueChapters: [], completedQueueHasMore: false,
          },
        };
      }
      if (method === 'bookshelf.list') return { data: { books: [], total: 0 } };
      if (method === 'local_book.toc') return { data: { sourceId: 'local', bookId: '', toc: [] } };
      return { data: {} };
    },
    supportsCoreCapability: (capability: string) => capability === 'source.supply.v1',
    getUIAbilityContext: () => ({ filesDir: '/tmp/reader' }),
  };
}

function makeDownloadsBridge(coreRuntime: ReturnType<typeof makeCoreRuntime>, spy: BackgroundSpy) {
  const runtime = createDownloadRuntimePortFixture(coreRuntime as never, {
    imageResources: {
      prefetchReadingImage: async () => {},
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => true,
    },
  });
  const bridge = new ReaderRuntimeDownloadsBridge({
    runtime: runtime as never,
    shelf: async () => {
      spy.shelfRestore += 1;
      return [];
    },
    storage: () => makeStorageDiskStub() as never,
    isCurrentReady: () => true,
    request: coreRuntime.request as never,
  });
  const originalRecoverAfterStartup = bridge.recoverAfterStartup.bind(bridge);
  bridge.recoverAfterStartup = async (current, onCleanupError) => {
    spy.order.push('download');
    spy.downloadRecover += 1;
    spy.downloadRecoverArgs = [current, onCleanupError];
    return originalRecoverAfterStartup(current, onCleanupError);
  };
  return bridge;
}

function makeBackgroundPorts(
  scheduler: InstanceType<typeof ReaderBackgroundTaskCoordinator>,
  coreRuntime: ReturnType<typeof makeCoreRuntime>,
  spy: BackgroundSpy,
  downloads: unknown,
  options: { hasPublicFixture?: boolean; activationCurrent?: () => boolean } = {},
) {
  const activationCurrent = options.activationCurrent ?? (() => true);
  const generation = 7;
  return {
    scheduler,
    runtime: coreRuntime as never,
    host: {
      localBooks: {
        async readPendingLocalImportFinalizes() {
          spy.order.push('import');
          spy.importFinalize += 1;
          return [];
        },
        async removePendingLocalImportFinalize() {},
        async reconcileAbandonedStagesWithCore() {},
        async reconcileOrphanLocalBookAssetsWithCore() { return true; },
        setCoreStageReconciler(_reconciler: () => Promise<void>) {},
      },
    },
    requestBundledSource: async (params: Record<string, unknown>) => {
      if (params?.['operation'] === 'status') {
        spy.order.push('source');
        spy.source += 1;
        return { data: { complete: true } };
      }
      throw new Error('unexpected bundled source operation');
    },
    onBundledSourcesChanged: () => {},
    fixtures: { allowsBundledSources: () => true, hasPublicFixture: () => options.hasPublicFixture === true },
    downloads: downloads as never,
    activation: {
      isCurrent: (candidate?: number) => activationCurrent() && (candidate === undefined || candidate === generation),
      generation: () => generation,
    },
    ready: () => true,
    current: () => true,
    readingRecordCurrent: () => true,
    trackLibraryTask: (task: Promise<void>) => {
      scheduler.track(task.catch(() => {}));
      return task;
    },
    bundledSourceSha256: 'source-sha',
  };
}

for (const trigger of ['startup', 'staging']) {
  test(`local finalize ${trigger} retires a previously read token and reopens only in the active library`, { timeout: 5000 }, async t => {
    const spy = createBackgroundSpy(), core = makeCoreRuntime(spy);
    const scheduler = new ReaderBackgroundTaskCoordinator();
    const activation = new ReaderLibraryActivationScope();
    const ports = makeBackgroundPorts(scheduler, core, spy, undefined, { hasPublicFixture: true });
    const read = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
    const dispatches: string[] = [], removed: string[] = [];
    let stage!: () => Promise<void>;
    let reads = 0, tracked = 0;
    const localBooks = {
      ...ports.host.localBooks,
      setCoreStageReconciler(reconcile: () => Promise<void>) { stage = reconcile; },
      async readPendingLocalImportFinalizes() {
        if (trigger === 'staging' && reads++ === 0) return [];
        const generation = activation.generation();
        if (generation === 0) { read.resolve(); await resume.promise; }
        return [{ transactionId: String(generation), rollbackToken: { id: String(generation) } }];
      },
      async removePendingLocalImportFinalize(id: string) { removed.push(id); },
    };
    const background = new ReaderBackgroundTasks({
      ...ports, activation, host: { localBooks },
      trackLibraryTask: (task: Promise<void>) => { tracked++; return ports.trackLibraryTask(task); },
    } as never);
    t.after(async () => { resume.resolve(); await background.stop(); await scheduler.drain(); });
    background.start({
      async request(method: string, params: { rollbackToken?: { id: string } }) {
        if (method !== 'import.finalize') return { data: {} };
        dispatches.push(params.rollbackToken!.id);
        return { data: { kind: 'localBook', data: { finalized: true } } };
      },
    } as never);
    if (trigger === 'staging') await scheduler.drain();
    const stale = trigger === 'staging' ? stage() : scheduler.drain();
    await read.promise;
    const release = activation.holdForRestore()!;
    resume.resolve();
    await stale;
    await stage();
    assert.deepEqual(dispatches, []);
    assert.deepEqual(removed, []);
    release(true);
    const prior = tracked;
    await stage();
    assert.equal(tracked, prior + 1);
    assert.deepEqual(dispatches, ['1']);
    assert.deepEqual(removed, ['1']);
  });
}

test('R34: background owner starts once, preserves order, and stops safely', async (t) => {
  const spy = createBackgroundSpy();
  const restoreInstrumentation = instrumentBackgroundOwner(spy);
  const previousPrefsTest = (globalThis as Record<string, unknown>)['__strictPrefsTest'];
  (globalThis as Record<string, unknown>)['__strictPrefsTest'] = {
    storeOverride(_context: unknown, name: string) {
      if (String(name).endsWith('reader_read_record_host_v1')) spy.recordPreferencesOpened += 1;
      return undefined;
    },
  };
  (globalThis as Record<string, unknown>)['__wb03BackgroundFsHooks'] = {
    beforeReadText(target: string) {
      if (String(target).endsWith('reader-progress-pending-v1.json')) spy.legacyProgressReads += 1;
    },
  };
  const coreRuntime = makeCoreRuntime(spy);
  const bridge = makeDownloadsBridge(coreRuntime, spy);
  const scheduler = new ReaderBackgroundTaskCoordinator();
  t.after(async () => {
    restoreInstrumentation();
    if (previousPrefsTest === undefined) delete (globalThis as Record<string, unknown>)['__strictPrefsTest'];
    else (globalThis as Record<string, unknown>)['__strictPrefsTest'] = previousPrefsTest;
    delete (globalThis as Record<string, unknown>)['__wb03BackgroundFsHooks'];
    await bridge.closeCoordinator();
  });
  const background = new ReaderBackgroundTasks(
    makeBackgroundPorts(scheduler, coreRuntime, spy, bridge) as never,
  );
  background.start({} as never);
  background.start({} as never);
  await scheduler.drain();
  assert.deepEqual(spy.order.slice(0, 5), [
    'record', 'legacy', 'source', 'import', 'download',
  ]);
  assert.deepEqual([spy.record, spy.legacy, spy.importFinalize, spy.source, spy.downloadRecover],
    [1, 1, 1, 1, 1]);
  assert.equal(spy.downloadRecoverArgs.length, 2);
  assert.equal(typeof spy.downloadRecoverArgs[0], 'function');
  assert.equal(typeof spy.downloadRecoverArgs[1], 'function');
  assert.equal(spy.recordPreferencesOpened, 1,
    'real ReadingRecordGateway.recover must reopen legacy reading-record preferences');
  assert.equal(spy.legacyProgressReads, 1,
    'real ReadingLegacyProgressDrain must read the legacy progress file');
  assert.equal(spy.storageSummary, 1,
    'real restoreLegacyProtection must query the Core completed queue');
  assert.equal(spy.shelfRestore, 1,
    'real SharedDownloadCoordinator.restore must reconcile the shelf');
  assert.notEqual((bridge as unknown as { automaticMaintenanceTimer: number }).automaticMaintenanceTimer, -1,
    'real recoverAfterStartup must arm delayed automatic maintenance');

  background.foregroundEntered();
  await scheduler.drain();
  assert.equal(spy.record, 2);

  await background.stop();
  background.foregroundEntered();
  background.start({} as never);
  await scheduler.drain();
  assert.equal(spy.record, 2);
  assert.equal(spy.stop, 1);
});

test('T12: a retired activation generation alone stops legacy progress recovery before reading storage', async (t) => {
  const spy = createBackgroundSpy();
  const restoreInstrumentation = instrumentBackgroundOwner(spy);
  const previousPrefsTest = (globalThis as Record<string, unknown>)['__strictPrefsTest'];
  (globalThis as Record<string, unknown>)['__strictPrefsTest'] = {
    storeOverride(_context: unknown, name: string) {
      if (String(name).endsWith('reader_read_record_host_v1')) spy.recordPreferencesOpened += 1;
      return undefined;
    },
  };
  (globalThis as Record<string, unknown>)['__wb03BackgroundFsHooks'] = {
    beforeReadText(target: string) {
      if (String(target).endsWith('reader-progress-pending-v1.json')) spy.legacyProgressReads += 1;
    },
  };
  const coreRuntime = makeCoreRuntime(spy);
  const bridge = makeDownloadsBridge(coreRuntime, spy);
  const scheduler = new ReaderBackgroundTaskCoordinator();
  t.after(async () => {
    restoreInstrumentation();
    if (previousPrefsTest === undefined) delete (globalThis as Record<string, unknown>)['__strictPrefsTest'];
    else (globalThis as Record<string, unknown>)['__strictPrefsTest'] = previousPrefsTest;
    delete (globalThis as Record<string, unknown>)['__wb03BackgroundFsHooks'];
    await bridge.closeCoordinator();
  });
  const background = new ReaderBackgroundTasks(
    makeBackgroundPorts(scheduler, coreRuntime, spy, bridge, { activationCurrent: () => false }) as never,
  );
  background.start({} as never);
  await scheduler.drain();
  assert.equal(spy.legacy, 0, 'a retired activation generation alone cannot start legacy progress recovery');
  assert.equal(spy.legacyProgressReads, 0, 'a retired activation generation alone cannot read legacy progress storage');
  await background.stop();
});

test('T12: bypassing real ReaderRuntimeDownloadsBridge recovery fails real recovery assertions', async (t) => {
  const bypassSpy = createBackgroundSpy();
  const restoreBypass = instrumentBackgroundOwner(bypassSpy);
  const bypassRuntime = makeCoreRuntime(bypassSpy);
  const bypassBridge = makeDownloadsBridge(bypassRuntime, bypassSpy);
  const bypassScheduler = new ReaderBackgroundTaskCoordinator();
  t.after(async () => {
    restoreBypass();
    await bypassBridge.closeCoordinator();
  });
  const bypassBackground = new ReaderBackgroundTasks(
    makeBackgroundPorts(bypassScheduler, bypassRuntime, bypassSpy, bypassBridge, { hasPublicFixture: true }) as never,
  );
  bypassBackground.start({} as never);
  await bypassScheduler.drain();
  assert.deepEqual(bypassSpy.order.slice(0, 4), ['record', 'legacy', 'source', 'import']);
  assert.equal(bypassSpy.downloadRecover, 0);
  assert.equal(bypassSpy.storageSummary, 0);
  assert.equal(bypassSpy.shelfRestore, 0);
  assert.equal((bypassBridge as unknown as { automaticMaintenanceTimer: number }).automaticMaintenanceTimer, -1);
  assert.throws(() => {
    assert.equal(bypassSpy.storageSummary, 1, 'real downloads recovery must query the Core completed queue');
  }, /real downloads recovery/);
  await bypassBackground.stop();
  restoreBypass();

  const fakeSpy = createBackgroundSpy();
  const restoreFake = instrumentBackgroundOwner(fakeSpy);
  const fakeRuntime = makeCoreRuntime(fakeSpy);
  const fakeScheduler = new ReaderBackgroundTaskCoordinator();
  t.after(() => { restoreFake(); });
  const fakeDownloads = {
    async recoverAfterStartup(...args: unknown[]) {
      fakeSpy.order.push('download');
      fakeSpy.downloadRecover += 1;
      fakeSpy.downloadRecoverArgs = args;
    },
  };
  const fakeBackground = new ReaderBackgroundTasks(
    makeBackgroundPorts(fakeScheduler, fakeRuntime, fakeSpy, fakeDownloads) as never,
  );
  fakeBackground.start({} as never);
  await fakeScheduler.drain();
  assert.deepEqual(fakeSpy.order.slice(0, 5), ['record', 'legacy', 'source', 'import', 'download']);
  assert.equal(fakeSpy.downloadRecover, 1);
  assert.equal(fakeSpy.downloadRecoverArgs.length, 2);
  assert.equal(fakeSpy.storageSummary, 0);
  assert.equal(fakeSpy.shelfRestore, 0);
  assert.throws(() => {
    assert.equal(fakeSpy.storageSummary, 1, 'real downloads recovery must query the Core completed queue');
  }, /real downloads recovery/);
  await fakeBackground.stop();
  restoreFake();
});
