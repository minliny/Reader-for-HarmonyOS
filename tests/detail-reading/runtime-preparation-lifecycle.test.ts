import assert from 'node:assert/strict';
import { test } from 'node:test';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type {
  ReadingPreparationContext,
  ReadingSharedShelfSeeds,
} from '../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts';
import { ReaderBackgroundTaskCoordinator } from '../../entry/src/main/ets/app/ReaderBackgroundTaskCoordinator.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {};',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderTransientFeedback': 'export function registerReaderSourceActionHandler() { return () => {}; }',
  },
});

const { ReadingEntryHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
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

test('R34: preparationVisibilityChanged calls setReadingPreparationContext once and preparePersisted retains default sync', () => {
  const calls: Array<{ foreground: boolean; catalogAllowed: boolean }> = [];
  const paused: boolean[] = [];
  const fakeRuntime = {
    setReadingPreparationContext(foreground: boolean, catalogAllowed: boolean) {
      calls.push({ foreground, catalogAllowed });
    },
    readingEntryPreparations() {
      return {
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
  } as unknown as ReaderRuntimeOwner;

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
