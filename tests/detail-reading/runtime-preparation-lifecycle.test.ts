import assert from 'node:assert/strict';
import { test } from 'node:test';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner as ReaderRuntimeOwnerType } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type {
  ReadingPreparationContext,
  ReadingSharedShelfSeeds,
} from '../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts';

let recoverProgressImpl: () => Promise<void> = async () => {};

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

const runtimeHooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@reader/core-harmony': `${READING_COMMON_SPECIFIERS['@reader/core-harmony']}\nexport async function observeLiveDatabaseProofAsync() {}\nexport async function readLibraryBackupIdentityAsync() {}`,
    '@ohos.app.ability.common': 'export default {};',
  },
  suffixes: {
    '/ReaderBundledBookSourceInstaller': 'export class ReaderBundledBookSourceInstaller {}',
    '/HarmonyTtsSystem': 'export class HarmonySystemTtsHost {}',
    '/HarmonySystemTtsHost': 'export class HarmonySystemTtsHost {}',
    '/HarmonyHttpTtsHost': 'export class HarmonyHttpTtsHost {}',
    '/HarmonyTtsHostRouter': 'export class HarmonyTtsHostRouter {}',
    '/HarmonyTtsMediaSession': 'export class HarmonyTtsMediaSession {}',
    '/HarmonyTtsBackgroundSession': 'export class HarmonyTtsBackgroundSession {}',
    '/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {}, releaseAllDisplayFiles() {} }; }',
    '/ArkWebExecutor': 'export class ArkWebExecutor {}',
    '/ReaderRuntimeImageResources': 'export class ReaderRuntimeImageResources {}',
    '/ReaderHostRegistry': 'export class ReaderHostRegistry {}',
    '/ReaderRuntimeDownloadsBridge': 'export class ReaderRuntimeDownloadsBridge { async closeCoordinator() {} async waitForDownloadStorageIdle() {} }',
    '/ReaderRuntimeDirectRequest': 'export class ReaderRuntimeDirectExecutor {}',
    '/ReaderRuntimeStartup': 'export async function recoverPendingLocalImportFinalizes() {} export async function startReaderCoreRuntime() {}',
    '/ReaderPreparationNetworkHost': `
      export class ReaderPreparationNetworkHost {
        foreground = false;
        setForeground(v) { this.foreground = v; }
        close() {}
      }
    `,
    '/MangaSession': `
      export class MangaChapterPreparationCoordinator {
        static forRuntime() { return { networkChanged() {}, async close() {} }; }
      }
      export class MangaRetainedTileCache {}
    `,
    '/BookAcquisitionCoordinator': 'export class BookAcquisitionCoordinator {}',
    '/ReadingSessionGateway': `
      export class ReadingSessionGateway {}
      export function recoverReadingProgress() {
        return globalThis.__READER_R34_RECOVER_PROGRESS__();
      }
    `,
  },
});

const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
runtimeHooks.deregister();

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
  } as unknown as ReaderRuntimeOwnerType;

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

test('R34: ReaderRuntimeOwner skips repeated foreground triggers, deduplicates in-flight tasks, and drains activeBackgroundTasks on close', async () => {
  const owner = Object.create(ReaderRuntimeOwner.prototype) as Record<string, unknown> & {
    setReadingPreparationContext: (fg: boolean, catalog: boolean) => void;
    close: () => Promise<void>;
  };

  let recordCalls = 0;
  let progressCalls = 0;
  let mangaCalls = 0;
  const progressDeferred = Promise.withResolvers<void>();
  const mangaDeferred = Promise.withResolvers<void>();
  const closeHooks: string[] = [];

  (globalThis as Record<string, unknown>).__READER_R34_RECOVER_PROGRESS__ = () => {
    progressCalls += 1;
    if (progressCalls === 1) return progressDeferred.promise;
    return recoverProgressImpl();
  };

  owner['state'] = 'ready';
  owner['preparationForeground'] = false;
  owner['preparationCatalogAllowed'] = false;
  owner['preparationWakeTimer'] = -1;
  owner['automaticStorageMaintenanceTimer'] = -1;
  owner['activeBackgroundTasks'] = new Set<Promise<void>>();
  owner['sourceManagementObservers'] = new Set<() => void>();
  owner['flushTail'] = Promise.resolve();
  owner['predecessorClose'] = Promise.resolve();
  owner['sourceSupplyTask'] = Promise.resolve();
  owner['importFinalizeTask'] = Promise.resolve();
  owner['coreCapabilities'] = new Set<string>();
  owner['mangaProbes'] = { network: undefined };
  owner['wakeReadingPreparations'] = () => {};
  owner['getReadingRecordGateway'] = () => ({
    recover: async () => { recordCalls += 1; },
    stopBackground: () => {},
  });
  owner['images'] = {
    waitForIdle: async () => { closeHooks.push('images'); },
    retireAllDisplaySessions: () => { closeHooks.push('retire-display'); },
    storage: {
      close: () => { closeHooks.push('storage-close'); },
      maintainMangaStorage: async (mode: string) => {
        assert.equal(mode, 'expiry');
        mangaCalls += 1;
        if (mangaCalls === 1) return mangaDeferred.promise;
      },
    },
  };
  owner['downloads'] = {
    closeCoordinator: async () => { closeHooks.push('downloads-close'); },
    waitForDownloadStorageIdle: async () => { closeHooks.push('downloads-idle'); },
  };
  owner['ttsHost'] = { async close() {} };
  owner['host'] = { close() {} };

  // First false -> true transition fires once.
  owner.setReadingPreparationContext(true, true);
  assert.equal(recordCalls, 1);
  assert.equal(progressCalls, 1);
  assert.equal(mangaCalls, 1);

  // Repeated foreground toggles (only catalogAllowed changes) must NOT re-trigger.
  owner.setReadingPreparationContext(true, false);
  owner.setReadingPreparationContext(true, true);
  assert.equal(recordCalls, 1);
  assert.equal(progressCalls, 1);
  assert.equal(mangaCalls, 1);

  // Toggling false -> true while first progress/manga tasks are still in-flight deduplicates them.
  owner.setReadingPreparationContext(false, false);
  owner.setReadingPreparationContext(true, true);
  assert.equal(recordCalls, 2);
  assert.equal(progressCalls, 1);
  assert.equal(mangaCalls, 1);

  // Completed tasks must remove themselves from activeBackgroundTasks automatically on settle.
  await new Promise(resolve => setTimeout(resolve, 0));
  const activeSet = owner['activeBackgroundTasks'] as Set<Promise<void>>;
  assert.equal(activeSet.size, 2);

  // close() must wait for remaining in-flight background tasks before finishing.
  let closed = false;
  const closing = owner.close().then(() => { closed = true; });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(closed, false);

  progressDeferred.resolve();
  mangaDeferred.resolve();
  await closing;
  assert.equal(closed, true);
  assert.equal(activeSet.size, 0);
  assert.equal(owner['readingProgressRecoveryTask'], undefined);
  assert.equal(owner['mangaExpiryMaintenanceTask'], undefined);
  assert.ok(closeHooks.includes('downloads-idle'));
});
