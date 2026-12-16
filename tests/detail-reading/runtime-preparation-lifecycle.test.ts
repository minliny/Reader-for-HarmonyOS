import assert from 'node:assert/strict';
import { test } from 'node:test';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type {
  ReadingPreparationContext,
  ReadingSharedShelfSeeds,
} from '../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {};',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/IncrementalBundledSourceSupply':
      'export async function supplyBundledSources() { const s = globalThis.__backgroundCoordinatorSpy; s.order.push("source"); s.source += 1; return {}; }',
    '/BundledBookSourceSupply': 'export class BundledSourceLedger {}',
    '/ReaderRuntimeStartup':
      'export async function recoverPendingLocalImportFinalizes() {' +
      ' const s = globalThis.__backgroundCoordinatorSpy; s.order.push("import"); s.importFinalize += 1; }',
    '/ReadingRecordGateway':
      'export class ReadingRecordGateway {' +
      ' async recover() { const s = globalThis.__backgroundCoordinatorSpy; s.order.push("record"); s.record += 1; }' +
      ' currentDeviceId() { return Promise.resolve("device"); }' +
      ' stopBackground() { globalThis.__backgroundCoordinatorSpy.stop += 1; } }',
    '/ReadingLegacyProgressDrain':
      'export class ReadingLegacyProgressDrain {' +
      ' completion = Promise.resolve();' +
      ' constructor() { const s = globalThis.__backgroundCoordinatorSpy; s.order.push("legacy"); s.legacy += 1; }' +
      ' async forBook() {} }\n' +
      'export class ReadingLegacyProgressRecovery {' +
      ' recover() { const s = globalThis.__backgroundCoordinatorSpy; s.order.push("legacy"); s.legacy += 1; return Promise.resolve(undefined); } }\n' +
      'export function readingLegacyProgressStorage() { return {}; }',
    '/ReaderTransientFeedback': 'export function registerReaderSourceActionHandler() { return () => {}; }',
  },
});

const { ReadingEntryHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
const { ReaderBackgroundTaskCoordinator } = await import('../../entry/src/main/ets/app/ReaderBackgroundTaskCoordinator.ts');
const { ReaderBackgroundTasks } = await import('../../entry/src/main/ets/app/ReaderBackgroundTasks.ts');
const { ReaderRuntimeOwner: Owner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner');
hooks.deregister();

function makeContext(overrides: Partial<ReadingPreparationContext> = {}): ReadingPreparationContext {
  return {
    isCurrent: () => true,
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

test('R34: background owner starts once, preserves order, and stops safely', async () => {
  const spy = {
    order: [] as string[],
    record: 0,
    legacy: 0,
    importFinalize: 0,
    source: 0,
    stop: 0,
    downloadRecover: 0,
    downloadRecoverArgs: [] as unknown[],
  };
  (globalThis as Record<string, unknown>)['__backgroundCoordinatorSpy'] = spy;
  const scheduler = new ReaderBackgroundTaskCoordinator();
  const background = new ReaderBackgroundTasks({
    scheduler,
    runtime: {
      request: async () => ({ data: {} }),
      supportsCoreCapability: () => true,
      getUIAbilityContext: () => ({ filesDir: '/tmp/reader' }),
    },
    host: { localBooks: { setCoreStageReconciler(_reconciler: () => Promise<void>) {} } },
    requestBundledSource: async () => ({ data: {} }),
    onBundledSourcesChanged: () => {},
    fixtures: { allowsBundledSources: () => true, hasPublicFixture: () => false },
    downloads: {
      async recoverAfterStartup(...args: unknown[]) {
        spy.order.push('download');
        spy.downloadRecover += 1;
        spy.downloadRecoverArgs = args;
      },
    },
    activation: { isCurrent: () => true, generation: () => 7 },
    ready: () => true,
    current: () => true,
    trackLibraryTask: async (task: Promise<void>) => task,
    bundledSourceSha256: 'source-sha',
  } as never);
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

  background.foregroundEntered();
  await scheduler.drain();
  assert.equal(spy.record, 2);

  background.stop();
  background.foregroundEntered();
  background.start({} as never);
  await scheduler.drain();
  assert.equal(spy.record, 2);
  assert.equal(spy.stop, 1);
  delete (globalThis as Record<string, unknown>)['__backgroundCoordinatorSpy'];
});
