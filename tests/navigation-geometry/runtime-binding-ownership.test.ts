import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject, ReaderCoreUpdateEvent, RequestOptions } from '@reader/core-harmony';
import { LOCAL_SOURCE_ID } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  BookRequestNotDispatchedError as RealBookRequestNotDispatchedError,
  BookRequestScheduler as RealBookRequestScheduler,
  usesBackgroundSourceCheckLane as realUsesBackgroundSourceCheckLane,
} from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import {
  registerStrictHarmonyHooks,
  READING_COMMON_SPECIFIERS,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub,
  STRICT_ABILITY_KIT_STUB,
  STRICT_SHA256_CRYPTO_STUB,
} from '../helpers/strict-harmony-hooks.ts';

interface RuntimeOwnershipSpy {
  entryPrepConstructions: number;
  entryPrepPauses: boolean[];
  schedulerVisibilityChanged: number;
  releasedUnusedCount: number;
  committedInputs: string[];
  prepareSystemLocalBookInput: (uri: string) => Promise<{ state: 'ready'; input: { bookId: string } }>;
  loadShelfBook: (sourceId: string, bookId: string) => Promise<unknown>;
  readPrepared?: (params: JsonObject) => Promise<JsonObject>;
  coreRequest?: (method: string, params: JsonObject, options: RequestOptions) => Promise<{ data: JsonObject }>;
  trimCoreMemory?: (targetBytes?: number) => void;
  startupCapabilities?: string[];
  beforeCoreStartupResult?: () => Promise<void>;
  pendingMangaGrants?: () => Promise<[]>;
  waitForImagesIdle?: () => Promise<void>;
  waitForDownloadStorageIdle?: () => Promise<void>;
  startBundledSources?: () => Promise<void>;
  ownershipEvents?: string[];
  entryPrepForegroundes: number;
  mangaExpiryStarts: number;
  contentCurrent: boolean;
  mangaCaptureCalls: number;
}

const spy: RuntimeOwnershipSpy = {
  entryPrepConstructions: 0,
  entryPrepPauses: [],
  schedulerVisibilityChanged: 0,
  releasedUnusedCount: 0,
  committedInputs: [],
  entryPrepForegroundes: 0,
  mangaExpiryStarts: 0,
  contentCurrent: true,
  mangaCaptureCalls: 0,
  prepareSystemLocalBookInput: async (uri: string) => ({ state: 'ready', input: { bookId: uri } }),
  loadShelfBook: async (sourceId: string, bookId: string) => ({
    sourceId,
    bookId,
    name: bookId,
    author: 'Author',
    kind: 'txt',
    chapterCount: 1,
  }),
};

(globalThis as Record<string, unknown>).__rtOwnershipDeps = {
  RealBookRequestScheduler,
  RealBookRequestNotDispatchedError,
  realUsesBackgroundSourceCheckLane,
  spy,
};

const resolveCoreHarmony = createRealCoreHarmonyIndexResolver(import.meta.url);
const hooks = registerStrictHarmonyHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/LocalBookImportGateway.ts')) return nextResolve(specifier, context) as {
      url: string; shortCircuit: true;
    };
    if (specifier === '../../../app/ReaderCoreGateway' &&
      (context as { parentURL?: string }).parentURL?.endsWith('/BookshelfManagementGateway.ts')) {
      return nextResolve(new URL('../../entry/src/main/ets/app/ReaderCoreGateway.ts', import.meta.url).href, context) as {
        url: string; shortCircuit: true;
      };
    }
    return resolveCoreHarmony(specifier, context, nextResolve);
  },
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {}',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__rtOwnershipFsHooks' }),
    '@ohos.file.statvfs': 'export default {};',
    '@ohos.file.picker': 'export default {};',
    '@ohos.file.fileuri': 'export default {};',
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    'libreader_core_napi.so': `export default {
      async readLibraryBackupIdentityAsync() {
        return JSON.stringify({ schemaVersion: 1, libraryId: 'a'.repeat(32), writerInstanceId: 'b'.repeat(64) });
      },
    }`,
  },
  suffixes: {
    '/BundledBookSourceSupply': `import { createHash } from 'node:crypto';
      export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }
      export class BundledSourceLedger {}`,
    '/BookRequestScheduler': `
      const deps = globalThis.__rtOwnershipDeps;
      export const BookRequestNotDispatchedError = deps.RealBookRequestNotDispatchedError;
      export const usesBackgroundSourceCheckLane = deps.realUsesBackgroundSourceCheckLane;
      export class BookRequestScheduler extends deps.RealBookRequestScheduler {
        visibilityChanged() {
          deps.spy.schedulerVisibilityChanged += 1;
          return super.visibilityChanged();
        }
      }
    `,
    '/ReadingEntryPreparation': `
      const deps = globalThis.__rtOwnershipDeps;
      export class ReadingEntryPreparation {
        constructor(_runtime, _memory, lifecycle) {
          deps.spy.entryPrepConstructions += 1;
          this.lifecycle = lifecycle;
          this.foreground = false;
          this.closed = false;
        }
        setForeground(foreground) {
          this.foreground = foreground;
          if (this.lifecycle.retired?.() !== true) {
            deps.spy.entryPrepForegroundes += 1;
            this.lifecycle.maintainMangaExpiry?.();
          }
        }
        setPaused(paused) { deps.spy.entryPrepPauses.push(paused); }
        releaseOptionalMemory() {}
        captureContentValidity(_sourceId, _bookId, allowTeardownDrain = false) {
          const capturedCurrent = deps.spy.contentCurrent;
          return () => !this.closed && (allowTeardownDrain || this.lifecycle.retired?.() !== true) && capturedCurrent;
        }
        captureMangaImageContentValidity() {
          deps.spy.mangaCaptureCalls += 1;
          const capturedCurrent = deps.spy.contentCurrent;
          return () => capturedCurrent;
        }
        waitForContentIdle() { return Promise.resolve(); }
        observeCoreChange() { return false; }
        invalidateCachedChapters() {}
        advanceIntentEpoch() {}
        wakeReadingPreparations() {}
        isMangaPreparationForeground() { return this.foreground && this.lifecycle.retired?.() !== true; }
        maintainMangaExpiry() { this.lifecycle.maintainMangaExpiry?.(); }
        close() { this.closed = true; }
      }
    `,
    '/ReaderHostRegistry': `
      const deps = globalThis.__rtOwnershipDeps;
      export class ReaderHostRegistry {
        constructor(ctx, _network, _fixture, _searchReady, acceptsWork) {
          this.ctx = ctx;
          this.acceptsWork = acceptsWork;
          const assets = new deps.ReaderHostLocalBookAssets(ctx);
          this.localBooks = {
            prepareSystemLocalBookInput: (uri) => acceptsWork()
              ? deps.spy.prepareSystemLocalBookInput(uri)
              : Promise.reject(new Error('Reader Host is no longer available after teardown')),
            commitLocalBookInput: async (input) => {
              if (!acceptsWork()) throw new Error('Reader Host is no longer available after teardown');
              deps.spy.committedInputs.push(input.bookId);
              return { bookId: input.bookId };
            },
            retainedLocalBookSourcePath: (bookId, current) => assets.retainedLocalBookSourcePath(bookId, current),
            releaseLocalBookAsset: (bookId, beforeUnlink) => assets.releaseLocalBookAsset(bookId, beforeUnlink),
            setCoreStageReconciler: (reconcile) => assets.setCoreStageReconciler(reconcile),
          };
        }
        getContext() { return this.ctx; }
        attachAbilityContext(ctx) { this.ctx = ctx; }
        canAcceptRead() { return this.acceptsWork(); }
        setResponseAssetBridge() {}
      }
    `,
    '/ReaderCoreGateway': `
      const deps = globalThis.__rtOwnershipDeps;
      export class ReaderCoreGateway {
        async loadBookshelf() { return { books: [], total: 0 }; }
        async loadDownloadShelf() { return []; }
        async loadShelfBook(sourceId, bookId) { return deps.spy.loadShelfBook(sourceId, bookId); }
      }
    `,
    '/LocalBookImportGateway': `
      const deps = globalThis.__rtOwnershipDeps;
      export class LocalBookImportGateway {
        async releaseUnusedSelections() { deps.spy.releasedUnusedCount += 1; }
      }
    `,
    '/ReaderThemeHost': `
      export class ReaderThemeHost {
        static prepareUserChange() { return Promise.resolve(); }
      }
    `,
    '/MangaAdmissionGateway': 'export class MangaAdmissionGateway {}',
    '/ReadingSessionGateway': 'export class ReadingSessionGateway { static async recoverReadingProgress() {} } export async function recoverReadingProgress() {}',
    '/ReadingPreparationRunner': 'export class ReadingPreparationRunner { suspend() {} block() { return Promise.resolve(); } resume() { return Promise.resolve(); } close() {} } export function decodeReadingPreparationIntents() { return []; }',
    '/BookAuthorMetadata': 'export function readBookAuthorIdentity() {} export function bookAuthorIdentity() {} export function bookIdentityText() { return ""; }',
    '/BookAcquisitionPresentation': 'export function acquisitionFailureCategoryConfirmed() { return false; }',
    '/ReaderRuntimeImageResources': `
      const deps = globalThis.__rtOwnershipDeps;
      export class ReaderRuntimeImageResources {
        constructor(ctx, lifecycle) {
          this.lifecycle = lifecycle;
          this.storage = new deps.ReadingImageDiskCache(ctx, { getFreeBytes: async () => 2 * 1024 ** 3 });
          this.storage.setMangaStorageAuthority({
            classify: async () => 'cache',
            candidates: async () => [],
            claim: async () => undefined,
            complete: async (_grant, removed) => removed,
            pending: async () => await deps.spy.pendingMangaGrants?.() ?? [],
          });
          this.storage.maintainMangaStorage = async () => { deps.spy.mangaExpiryStarts += 1; };
          this.storage.close = () => deps.spy.ownershipEvents?.push('storage-close');
          this.captureMangaValidity = () => lifecycle.captureMangaContentValidity('source', 'book');
        }
        attachAbilityContext() {}
        waitForIdle() { return deps.spy.waitForImagesIdle?.() ?? Promise.resolve(); }
        retireAllDisplaySessions() {}
        retireInvalidDisplaySessions() {}
        trimVerifiedImageFacts() {}
        releaseReadingImage() {}
        invalidateMangaClassifications() {}
      }
    `,
    '/IncrementalBundledSourceSupply': `
      export async function supplyBundledSources() { await globalThis.__rtOwnershipDeps.spy.startBundledSources?.(); return {}; }
    `,
    '/HarmonySystemTtsHost': 'export class HarmonySystemTtsHost {}',
    '/HarmonyHttpTtsHost': 'export class HarmonyHttpTtsHost {}',
    '/HarmonyTtsHostRouter': `export class HarmonyTtsHostRouter {
      attachAbilityContext() {}
      stop() {
        globalThis.__rtOwnershipDeps.spy.ownershipEvents?.push('tts-stop');
        return Promise.resolve();
      }
      deactivateAudioSession() {
        globalThis.__rtOwnershipDeps.spy.ownershipEvents?.push('tts-deactivate');
        return Promise.resolve();
      }
      close() {
        globalThis.__rtOwnershipDeps.spy.ownershipEvents?.push('tts-close');
        return Promise.resolve();
      }
    }`,
    '/HarmonyTtsMediaSession': 'export class HarmonyTtsMediaSession {}',
    '/HarmonyTtsBackgroundSession': 'export class HarmonyTtsBackgroundSession {}',
    '/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {}, releaseAllDisplayFiles() {} }; }',
    '/ArkWebExecutor': 'export class ArkWebExecutor { static instance = { openInteractive() { return Promise.resolve(); } }; }',
    '/CookieSessionStore': 'export class CookieSessionStore { static instance = { flushPendingPersist() { return Promise.resolve(); } }; }',
    '/SourceLoginPageProjection': 'export function sourceLoginPageUrl() { return ""; }',
    '/HttpExecuteHost': 'export class HttpExecuteHost { static instance = { clearRuntimeState() {} }; }',
    '/ReaderAppearanceStore': 'export class ReaderAppearanceStore { flush() { return Promise.resolve(); } }',
    '/ReaderAppearancePreferences': 'export class ReaderAppearancePreferences { static clearForContext() {} }',
    '/NetworkRoutePolicy': `
      export function registerNetworkMetadataInvalidatedListener() { return () => {}; }
      export async function readPreparationNetworkAdmission() { return { allowed: false, deep: false }; }
    `,
    '/MangaSession': 'export class MangaChapterPreparationCoordinator { static forRuntime() { return { close() { return Promise.resolve(); }, networkChanged() {}, trimOptionalAdjacentPreparation() {} }; } } export class MangaRetainedTileCache { static setMemoryBudget() {} static trimUnprotectedAll() {} }',
    '/ReaderMemoryTrim': 'export class MangaNeighborMemoryAdmission { allows() { return false; } capture(fn) { return fn; } update() {} } export function notifyReaderMemoryTrim() {}',
    '/ReadingGatewayRuntime': `
      export function readingImageResourcesOf(runtime) { return runtime.imageResources; }
      export function readingDownloadsOf(runtime) { return runtime.downloads; }
      export function readingEntryPreparationsOf(runtime) { return runtime.readingEntryPreparations(); }
    `,
    '/SharedDownloadCoordinator': 'export {}',
    '/ReadingDownloadServices': 'export function createReadingDownloadServices() { return {}; }',
    '/ReaderWriteEvidence': 'export {}',
    '/SharedDownloadStorageGateway': 'export {}',
    '/ReadingRecordGateway': 'export class ReadingRecordSuccessorHandoff {} export class ReadingRecordGateway { stopBackground() {} recover() { return Promise.resolve(); } }',
    '/ReaderMangaProbeRegistry': 'export class ReaderMangaProbeRegistry { network = undefined; bindReadingBody() {} beginRequest() { return undefined; } }',
    '/ReaderRuntimeDownloadsBridge': `export class ReaderRuntimeDownloadsBridge {
      getDownloadStorageGateway() { return { maintainRoutineMangaExpiry: (run) => run() }; }
      currentStorageGateway() { return undefined; }
      closeCoordinator() {
        globalThis.__rtOwnershipDeps.spy.ownershipEvents?.push('download-close');
        return Promise.resolve();
      }
      waitForDownloadStorageIdle() {
        globalThis.__rtOwnershipDeps.spy.ownershipEvents?.push('download-idle');
        return globalThis.__rtOwnershipDeps.spy.waitForDownloadStorageIdle?.() ?? Promise.resolve();
      }
      recoverAfterStartup() { return Promise.resolve(); }
      stopScheduledMaintenance() {}
    }`,
    '/ReaderRuntimeStartup': `
      export function recoverPendingLocalImportFinalizes() { return Promise.resolve(); }
      export async function startReaderCoreRuntime() {
        const deps = globalThis.__rtOwnershipDeps;
        if (deps.spy.beforeCoreStartupResult !== undefined) await deps.spy.beforeCoreStartupResult();
        const capabilities = deps.spy.startupCapabilities ?? (deps.spy.readPrepared ? ['reading.entry.firstFrame.v1'] : []);
        return { capabilities, legacySnapshotRecovery: 'none', runtime: {
          async request(method, params, options) { return await deps.spy.coreRequest?.(method, params, options) ?? { data: {} }; },
          readPreparedEntryAsync(params) { return deps.spy.readPrepared(params); },
          trimMemory(targetBytes) { deps.spy.trimCoreMemory?.(targetBytes); },
          close() { deps.spy.ownershipEvents?.push('runtime-close'); },
        } };
      }
    `,
  },
});

const { ReaderHostLocalBookAssets } = await import('../../entry/src/main/ets/app/ReaderHostLocalBookAssets.ts');
const { ReadingImageDiskCache } = await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
(globalThis as { __rtOwnershipDeps?: object }).__rtOwnershipDeps = {
  ...(globalThis as { __rtOwnershipDeps?: object }).__rtOwnershipDeps,
  ReaderHostLocalBookAssets,
  ReadingImageDiskCache,
};
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
const { LocalBookImportGateway } = await import('../../entry/src/main/ets/features/bookshelf/application/LocalBookImportGateway.ts');
const { readingSessionProgressOwner } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts'
);
const { BookshelfManagementGateway } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementGateway.ts'
);
const { registerLibraryActivationCacheReset } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
const { ReaderLibraryAcquisitionBinding } = await import(
  '../../entry/src/main/ets/app/composition/ReaderLibraryAcquisitionBinding.ts'
);
const { ReaderSystemFileOpenHost } = await import(
  '../../entry/src/main/ets/app/composition/system-open/ReaderSystemFileOpenHost.ts'
);
const { ReaderSystemFileOpenNavigationHost } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderSystemFileOpenNavigationHost.ts'
);
hooks.deregister();

function resetSpy(): void {
  spy.entryPrepConstructions = 0;
  spy.entryPrepPauses = [];
  spy.schedulerVisibilityChanged = 0;
  spy.releasedUnusedCount = 0;
  spy.committedInputs = [];
  spy.entryPrepForegroundes = 0;
  spy.mangaExpiryStarts = 0;
  spy.contentCurrent = true;
  spy.mangaCaptureCalls = 0;
  spy.startupCapabilities = undefined;
  spy.prepareSystemLocalBookInput = async (uri: string) => ({ state: 'ready', input: { bookId: uri } });
  spy.waitForDownloadStorageIdle = undefined;
  spy.loadShelfBook = async (sourceId: string, bookId: string) => ({
    sourceId,
    bookId,
    name: bookId,
    author: 'Author',
    kind: 'txt',
    chapterCount: 1,
  });
}

function fakeContext(tag: string) {
  return { filesDir: `/tmp/reader-ownership-${tag}`, cacheDir: `/tmp/reader-ownership-${tag}/cache` } as never;
}

async function installFreshOwner(tag: string) {
  const owner = ReaderRuntimeOwner.install(fakeContext(tag));
  return owner;
}

test('Runtime memory pressure bounds the Core projection cache until the app returns to foreground', async () => {
  const owner = await installFreshOwner('memory-pressure');
  const budgets: Array<number | undefined> = [];
  spy.trimCoreMemory = budget => budgets.push(budget);
  try {
    owner.trimMemory('moderate');
    assert.deepEqual(budgets, [], 'pressure can arrive before Core publishes a runtime');
    await owner.start();
    owner.trimMemory('background');
    owner.trimMemory('low');
    owner.trimMemory('critical');
    owner.trimMemory('moderate');
    assert.deepEqual(budgets, [12_582_912, 4_194_304, 0]);

    owner.restoreCoreMemoryBudget();
    owner.restoreCoreMemoryBudget();
    assert.deepEqual(budgets, [12_582_912, 4_194_304, 0, undefined]);
    owner.trimMemory('moderate');
    assert.equal(budgets.at(-1), 12_582_912);
  } finally {
    await owner.close();
    spy.trimCoreMemory = undefined;
  }
});

test('the real Runtime owner passes the timeout for each RPC family to Core', { timeout: 5000 }, async () => {
  const owner = await installFreshOwner('command-timeouts');
  const observed: Array<[string, number | undefined]> = [];
  const retiring = Promise.withResolvers<void>();
  const retired = Promise.withResolvers<void>();
  try {
    await owner.start();
    spy.coreRequest = async (method, params, options) => {
      observed.push([method, options.timeoutMs]);
      return { data: { scope: params.scope, removedChapters: [] } };
    };
    const cases: Array<[string, number, JsonObject?]> = [
      ['book.toc', 60_000],
      ['chapter.content', 60_000],
      ['manga.chapter.get', 60_000],
      ['source.explore', 60_000],
      ['import.parse', 180_000],
      ['local_book.toc', 120_000],
      ['search.content', 120_000],
      ['source.import', 120_000],
      ['source.import.grouped', 120_000],
      ['rule-sub.update.preview.v1', 120_000],
      ['rules.mutation.apply', 120_000],
      ['cache.clear', 120_000, { scope: 'chapter' }],
      ['cache.storage.cleanup', 120_000],
      ['cache.storage.cleanup.operation.query', 120_000],
      ['sync.webdav.transaction.advance', 120_000],
      ['runtime.storage.backup.create', 120_000],
      ['source.exploreKinds', 30_000],
    ];
    for (const [method, expected, params] of cases) {
      await owner.request(method, params);
      assert.deepEqual(observed.at(-1), [method, expected]);
    }
    await owner.flush();
    assert.deepEqual(observed.at(-1), ['runtime.storage.flush', 60_000]);

    spy.waitForImagesIdle = async () => {
      retiring.resolve();
      await retired.promise;
    };
    const closing = owner.close();
    await retiring.promise;
    await owner.request('manga.cache.materialization.abort');
    await owner.requestBook('manga.session.release', {}, { timeoutMs: 3_000 });
    assert.deepEqual(observed.slice(-2), [
      ['manga.cache.materialization.abort', 10_000],
      ['manga.session.release', 3_000],
    ]);
    retired.resolve();
    await closing;
    assert.deepEqual(observed.at(-1), ['runtime.storage.flush', 60_000]);
  } finally {
    retired.resolve();
    try {
      await owner.close();
    } finally {
      delete spy.coreRequest;
      delete spy.waitForImagesIdle;
    }
  }
});

test('ReaderRuntimeOwner closes a startup candidate that finishes during teardown', { timeout: 5000 }, async () => {
  resetSpy();
  const owner = await installFreshOwner('startup-during-close');
  const opening = Promise.withResolvers<void>();
  const finishOpen = Promise.withResolvers<void>();
  const finishTrackedWork = Promise.withResolvers<void>();
  const events: string[] = [];
  const capability = 'reader.test.startup.v1';
  spy.ownershipEvents = events;
  spy.startupCapabilities = [capability];
  spy.beforeCoreStartupResult = async () => {
    opening.resolve();
    await finishOpen.promise;
  };
  const starting = owner.start();
  let closing: Promise<void> | undefined;
  try {
    await opening.promise;
    void owner.trackLibraryOperation(finishTrackedWork.promise);
    closing = owner.close();
    finishOpen.resolve();
    await assert.rejects(starting, /closed before startup completed/);
    assert.equal(owner.supportsCoreCapability(capability), false);
    assert.deepEqual(events, ['runtime-close']);
    await assert.rejects(owner.start(), /no longer available after teardown/);
    finishTrackedWork.resolve();
    await closing;
    assert.equal(events.filter(event => event === 'runtime-close').length, 1);
  } finally {
    finishOpen.resolve();
    finishTrackedWork.resolve();
    await Promise.allSettled([starting, closing ?? owner.close()]);
    delete spy.beforeCoreStartupResult;
    delete spy.startupCapabilities;
    delete spy.ownershipEvents;
  }
});

test('ReaderRuntimeOwner drains post-recovery work before closing downloads and Core exactly once', async () => {
  const sourceEntered = Promise.withResolvers<void>();
  const releaseSource = Promise.withResolvers<void>();
  const events: string[] = [];
  spy.ownershipEvents = events;
  spy.startupCapabilities = ['source.supply.v1'];
  spy.startBundledSources = async (): Promise<void> => {
    events.push('source-start');
    sourceEntered.resolve();
    await releaseSource.promise;
    events.push('source-done');
  };
  const owner = await installFreshOwner('post-recovery-close');
  try {
    await owner.start();
    owner.startPostRecoveryBackgroundTasks();
    await sourceEntered.promise;
    const closing = owner.close();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(events.includes('download-close'), false);
    assert.equal(events.includes('runtime-close'), false);
    releaseSource.resolve();
    await closing;
    assert.equal(events.filter(event => event === 'download-close').length, 1);
    assert.equal(events.filter(event => event === 'runtime-close').length, 1);
    assert.ok(events.indexOf('source-done') < events.indexOf('download-close'));
    assert.ok(events.indexOf('download-close') < events.indexOf('runtime-close'));
    assert.throws(() => owner.ttsHost, /no longer available after teardown/);
    await owner.close();
    assert.equal(events.filter(event => event === 'download-close').length, 1);
  } finally {
    releaseSource.resolve();
    await owner.close();
    delete spy.startupCapabilities;
    delete spy.startBundledSources;
    delete spy.ownershipEvents;
  }
});

test('ReaderRuntimeOwner closes new-work admission synchronously and exposes a read-only startup projection', async () => {
  resetSpy();
  const owner = await installFreshOwner('close-admission');
  let bundledStarts = 0;
  spy.startBundledSources = async (): Promise<void> => { bundledStarts += 1; };
  try {
    await owner.start();
    assert.equal(owner.legacySnapshotRecovery, 'none');
    owner.readingEntryPreparations().setForeground(true, true);
    assert.equal(spy.entryPrepForegroundes, 1);
    const host = (owner as unknown as { hostRegistry: { canAcceptRead(): boolean } }).hostRegistry;
    const closing = owner.close();

    // close() has begun while the runtime remains available only for the
    // already admitted progress flush. Every new-work entry is already closed.
    assert.equal(host.canAcceptRead(), false);
    assert.throws(() => owner.ttsHost, /no longer available after teardown/);
    owner.readingEntryPreparations().setForeground(true, true);
    assert.equal(spy.entryPrepForegroundes, 1);
    await assert.rejects(owner.localBooks.prepareSystemLocalBookInput('file:///late.txt'),
      /no longer available after teardown/);
    await assert.rejects(owner.localBooks.commitLocalBookInput({
      fileName: 'late.txt',
      bookId: `local:${'a'.repeat(64)}`,
      stagedPath: '/tmp/late.source',
      assetKind: 'source',
    }), /no longer available after teardown/);
    owner.startPostRecoveryBackgroundTasks();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(bundledStarts, 0);
    await closing;
  } finally {
    await owner.close();
    delete spy.startBundledSources;
  }
});

test('ReaderRuntimeOwner reconciles and stores admitted progress before flushing and closing Core', { timeout: 5000 }, async () => {
  resetSpy();
  const owner = await installFreshOwner('progress-close');
  const firstCommitted = Promise.withResolvers<void>();
  const loseFirstReply = Promise.withResolvers<void>();
  const finishingShelfRemoval = Promise.withResolvers<void>();
  const finishShelfRemoval = Promise.withResolvers<void>();
  const identity = { sourceId: LOCAL_SOURCE_ID, bookId: 'progress-close-book' };
  const events: string[] = [];
  const commits: JsonObject[] = [];
  let closing: Promise<void> | undefined;
  try {
    await owner.start();
    await owner.trackLibraryOperation(Promise.resolve(), () => {
      finishingShelfRemoval.resolve();
      return finishShelfRemoval.promise;
    });
    spy.ownershipEvents = events;
    spy.coreRequest = async (method, params) => {
      switch (method) {
        case 'reading.progress.get': {
          const current = commits.at(-1);
          events.push('progress-get');
          return { data: { found: current !== undefined, progress: current ?? null,
            progressRevision: current?.progressRevision ?? 'initial' } };
        }
        case 'reading.progress.update': {
          const sequence = commits.length + 1;
          assert.deepEqual([params.sourceId, params.bookId], [identity.sourceId, identity.bookId]);
          assert.equal(params.expectedProgressRevision, commits.at(-1)?.progressRevision ?? 'initial');
          assert.equal(typeof params.operationId, 'string');
          const committed = {
            ...identity, operationId: params.operationId, operationReplayed: false,
            chapterIndex: params.chapterIndex, chapterOffset: params.chapterOffset, chapterProgress: params.chapterProgress,
            updatedAt: sequence, progressRevision: `progress-${sequence}`, locationRevision: `location-${sequence}`,
          };
          commits.push(committed);
          events.push(`progress-update-${sequence}`);
          if (sequence === 1) {
            firstCommitted.resolve();
            await loseFirstReply.promise;
            throw new Error('Reader-Core request timed out after commit');
          }
          return { data: { stored: true, ...committed } };
        }
        case 'reading.progress.operation.query': {
          const committed = commits[0];
          assert.deepEqual(params, { ...identity, operationId: committed.operationId });
          events.push('progress-query');
          return { data: { status: 'committed', receipt: {
            ...identity, operationId: committed.operationId, sequence: 1,
            committedRevision: committed.progressRevision, committedAt: committed.updatedAt, result: committed,
          } } };
        }
        case 'runtime.storage.flush':
          events.push(method);
          return { data: {} };
        default:
          assert.fail(`Unexpected Core request during close: ${method}`);
      }
    };
    const progress = readingSessionProgressOwner(owner, identity.sourceId, identity.bookId);
    const preparations = owner.readingEntryPreparations();
    const ordinaryContent = preparations.captureContentValidity(identity.sourceId, identity.bookId);
    const drainingContent = preparations.captureContentValidity(identity.sourceId, identity.bookId, true);
    assert.equal(ordinaryContent(), true);
    assert.equal(drainingContent(), true);
    const layout = { viewportWidth: 360, viewportHeight: 780, fontScale: 1 };
    const firstAnchor = { chapterIndex: 0, chapterOffset: 2, chapterProgress: 0.2 };
    const tailAnchor = { chapterIndex: 0, chapterOffset: 4, chapterProgress: 0.4 };
    const active = progress.persistPresented('Opening', firstAnchor, layout);
    await Promise.race([firstCommitted.promise, active]);
    const tail = progress.persistPresented('Opening', tailAnchor, layout);
    closing = owner.close();
    assert.equal(ordinaryContent(), false);
    assert.equal(drainingContent(), true);

    const late = progress.persistPresented('Opening', tailAnchor, layout, undefined,
      () => assert.fail('Closed admission must reject before evaluating a new presentation'));
    await assert.rejects(late, { message: 'READING_PRESENTED_PROGRESS_INVALIDATED' });
    const newBook = readingSessionProgressOwner(owner, identity.sourceId, 'new-book');
    await assert.rejects(newBook.persistPresented('Opening', firstAnchor, layout), {
      message: 'READING_PRESENTED_PROGRESS_INVALIDATED',
    });
    await assert.rejects(owner.request('bookshelf.get', {}), RealBookRequestNotDispatchedError);
    for (const method of ['reading.progress.get', 'reading.progress.update']) {
      await assert.rejects(owner.request(method, { kind: 'manga', ...identity }), RealBookRequestNotDispatchedError);
    }
    assert.deepEqual(events, ['progress-get', 'progress-update-1']);

    loseFirstReply.resolve();
    const [firstStored, tailStored] = await Promise.all([active, tail]);
    assert.deepEqual([firstStored.chapterOffset, tailStored.chapterOffset], [2, 4]);
    assert.deepEqual([firstStored.progressRevision, tailStored.progressRevision], ['progress-1', 'progress-2']);
    assert.equal(firstStored.operationId, commits[0].operationId);
    assert.notEqual(firstStored.operationId, tailStored.operationId);
    await Promise.race([finishingShelfRemoval.promise, closing]);
    await owner.start(); // The runtime is still ready while shelf cleanup holds teardown.
    for (const method of ['reading.progress.get', 'reading.progress.update', 'reading.progress.operation.query']) {
      await assert.rejects(owner.request(method, identity), RealBookRequestNotDispatchedError);
    }

    finishShelfRemoval.resolve();
    await closing;
    assert.equal(drainingContent(), false);
    assert.deepEqual(events.filter(event => event.startsWith('progress-') || event.startsWith('runtime')), [
      'progress-get', 'progress-update-1', 'progress-query', 'progress-get', 'progress-update-2',
      'runtime.storage.flush', 'runtime-close',
    ]);
  } finally {
    loseFirstReply.resolve();
    finishShelfRemoval.resolve();
    try {
      await (closing ?? owner.close());
    } finally {
      delete spy.coreRequest;
      delete spy.ownershipEvents;
    }
  }
});

test('identical scheduled RPCs with different overrides retain their own budgets', async () => {
  const owner = await installFreshOwner('explicit-command-timeouts');
  const complete = Promise.withResolvers<void>();
  const observed: Array<number | undefined> = [];
  try {
    await owner.start();
    spy.coreRequest = async (_method, _params, options) => {
      observed.push(options.timeoutMs);
      await complete.promise;
      return { data: {} };
    };
    const pending = [
      owner.requestBook('chapter.content', { sourceId: 'source', bookId: 'book' }, { timeoutMs: 5_000 }),
      owner.requestBook('chapter.content', { sourceId: 'source', bookId: 'book' }, { timeoutMs: 150_000 }),
    ];
    complete.resolve();
    await Promise.all(pending);
    assert.deepEqual(observed, [5_000, 150_000]);
  } finally {
    complete.resolve();
    delete spy.coreRequest;
    await owner.close();
  }
});

test('runtime teardown reconciles the exact lost shelf removal receipt before unlinking the original', { timeout: 5000 }, async () => {
  resetSpy();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-shelf-removal-teardown-'));
  const owner = ReaderRuntimeOwner.install({ filesDir, cacheDir: filesDir } as never);
  const hash = 'a'.repeat(64);
  const identity = { sourceId: 'local', bookId: 'local:' + hash };
  const assetDir = join(filesDir, 'reader-import', 'books');
  const source = join(assetDir, hash + '.source');
  const epub = join(assetDir, hash + '.epub');
  const queryMethod = 'bookshelf.management.mutation.query';
  const removalMethod = 'bookshelf.remove';
  const exactQueryEntered = Promise.withResolvers<void>();
  const releaseReceipt = Promise.withResolvers<void>();
  const flushEntered = Promise.withResolvers<void>();
  const releaseFlush = Promise.withResolvers<void>();
  let original: JsonObject | undefined;
  let receipt: JsonObject | undefined;
  let exactQueries = 0;
  let reclaimVerifyCalls = 0;
  let applyCount = 0;
  let closing: Promise<void> | undefined;
  try {
    await mkdir(assetDir, { recursive: true });
    await Promise.all([writeFile(source, 'new-format original'), writeFile(epub, 'legacy original')]);
    spy.startupCapabilities = ['bookshelf.removalMutation.v1'];
    await owner.start();
    spy.coreRequest = async (method, params) => {
      switch (method) {
        case 'bookshelf.management.mutation.apply': {
          applyCount += 1;
          assert.deepEqual(params['mutation'], { method: removalMethod, params: identity });
          original = params;
          const binding = { operationId: params['operationId'], sequence: params['sequence'], payloadFingerprint: 'b'.repeat(64) };
          const data = { removed: true };
          const ackFingerprint = createHash('sha256').update(JSON.stringify([removalMethod, 'applied', data])).digest('hex');
          receipt = { binding, method: removalMethod, outcome: 'applied', data, ackFingerprint };
          throw new Error('DELETE_ACK_LOST');
        }
        case queryMethod:
          if (params['operationId'] === undefined) return { data: { head: null, receipt: null, canApplySameOriginal: false } };
          assert.ok(original && receipt);
          assert.deepEqual(params, { operationId: original['operationId'], expected: original });
          exactQueries += 1;
          if (exactQueries === 1) throw new Error('DELETE_QUERY_REPLY_LOST');
          exactQueryEntered.resolve();
          await releaseReceipt.promise;
          return { data: { head: receipt['binding'], receipt, canApplySameOriginal: false } };
        case 'local_book.original.reclaim.verify':
          assert.deepEqual(params, { bookId: identity.bookId, sha256: hash });
          reclaimVerifyCalls += 1;
          return { data: { bookId: identity.bookId, sha256: hash, reclaimable: true, checkedRevision: 'rev-1', blockers: [] } };
        case 'runtime.storage.flush':
          flushEntered.resolve();
          await releaseFlush.promise;
          return { data: {} };
        default:
          assert.fail(`Unexpected Core dispatch while closing shelf: ${method}`);
      }
    };
    const gateway = BookshelfManagementGateway.forRuntime(owner);
    const evidence = new ReaderWriteEvidence();
    await assert.rejects(gateway.write(removalMethod, identity, evidence, () => true), /DELETE_ACK_LOST/);
    assert.equal(gateway.mutationSnapshot('removal').confirmation, 'unknown');
    assert.equal(exactQueries, 1);
    assert.equal(await readFile(source, 'utf8'), 'new-format original');

    closing = owner.close();
    const entered = await Promise.race([exactQueryEntered.promise.then(() => 'query'), flushEntered.promise.then(() => 'flush')]);
    assert.equal(entered, 'query', 'teardown must reconcile the original before flushing Core storage');
    for (const method of ['bookshelf.get', 'bookshelf.remove']) {
      await assert.rejects(owner.request(method, identity), RealBookRequestNotDispatchedError);
    }
    assert.equal(await readFile(source, 'utf8'), 'new-format original');
    releaseReceipt.resolve();
    await flushEntered.promise;
    await Promise.all([assert.rejects(readFile(source), { code: 'ENOENT' }), assert.rejects(readFile(epub), { code: 'ENOENT' })]);
    assert.ok(original);
    await assert.rejects(owner.request(queryMethod, { operationId: original['operationId'], expected: original }),
      /no longer available after teardown/);
    assert.equal(exactQueries, 2);
    assert.equal(reclaimVerifyCalls, 1);
    assert.equal(applyCount, 1);
    releaseFlush.resolve();
    await closing;
  } finally {
    releaseReceipt.resolve();
    releaseFlush.resolve();
    try {
      await (closing ?? owner.close());
    } finally {
      delete spy.coreRequest;
      delete spy.startupCapabilities;
      await rm(filesDir, { recursive: true, force: true });
    }
  }
});

test('runtime teardown retains originals and pending cleanup when reclaim.verify fails, and settles without deleting when blocked', { timeout: 5000 }, async () => {
  for (const mode of ['rpc_error', 'blocked'] as const) {
    resetSpy();
    const filesDir = await mkdtemp(join(tmpdir(), `reader-shelf-removal-teardown-${mode}-`));
    const owner = ReaderRuntimeOwner.install({ filesDir, cacheDir: filesDir } as never);
    const hash = 'c'.repeat(64);
    const identity = { sourceId: 'local', bookId: 'local:' + hash };
    const assetDir = join(filesDir, 'reader-import', 'books');
    const source = join(assetDir, hash + '.source');
    const epub = join(assetDir, hash + '.epub');
    const queryMethod = 'bookshelf.management.mutation.query';
    const removalMethod = 'bookshelf.remove';
    const exactQueryEntered = Promise.withResolvers<void>();
    const releaseReceipt = Promise.withResolvers<void>();
    let original: JsonObject | undefined;
    let receipt: JsonObject | undefined;
    let exactQueries = 0;
    let reclaimVerifyCalls = 0;
    let closing: Promise<void> | undefined;
    try {
      await mkdir(assetDir, { recursive: true });
      await Promise.all([writeFile(source, 'retained source'), writeFile(epub, 'retained epub')]);
      spy.startupCapabilities = ['bookshelf.removalMutation.v1'];
      await owner.start();
      spy.coreRequest = async (method, params) => {
        switch (method) {
          case 'bookshelf.management.mutation.apply': {
            original = params;
            const binding = { operationId: params['operationId'], sequence: params['sequence'], payloadFingerprint: 'd'.repeat(64) };
            const data = { removed: true };
            const ackFingerprint = createHash('sha256').update(JSON.stringify([removalMethod, 'applied', data])).digest('hex');
            receipt = { binding, method: removalMethod, outcome: 'applied', data, ackFingerprint };
            throw new Error('DELETE_ACK_LOST');
          }
          case queryMethod:
            if (params['operationId'] === undefined) return { data: { head: null, receipt: null, canApplySameOriginal: false } };
            assert.ok(original && receipt);
            exactQueries += 1;
            if (exactQueries === 1) throw new Error('DELETE_QUERY_REPLY_LOST');
            if (mode === 'rpc_error' && exactQueries === 2) {
              return { data: { head: receipt['binding'], receipt, canApplySameOriginal: false } };
            }
            exactQueryEntered.resolve();
            await releaseReceipt.promise;
            return { data: { head: receipt['binding'], receipt, canApplySameOriginal: false } };
          case 'local_book.original.reclaim.verify':
            assert.deepEqual(params, { bookId: identity.bookId, sha256: hash });
            reclaimVerifyCalls += 1;
            if (mode === 'rpc_error') throw new Error('RECLAIM_VERIFY_DOWN');
            return {
              data: {
                bookId: identity.bookId,
                sha256: hash,
                reclaimable: false,
                checkedRevision: 'rev-2',
                blockers: [{ category: 'bookshelf_rows', source: 'bookshelf_rows', reason: 're-imported' }],
              },
            };
          case 'runtime.storage.flush':
            return { data: {} };
          default:
            assert.fail(`Unexpected Core dispatch while closing shelf (${mode}): ${method}`);
        }
      };
      const gateway = BookshelfManagementGateway.forRuntime(owner);
      await assert.rejects(gateway.write(removalMethod, identity, new ReaderWriteEvidence(), () => true), /DELETE_ACK_LOST/);
      if (mode === 'rpc_error') {
        const operationId = gateway.mutationSnapshot('removal').operationId;
        assert.ok(operationId);
        await assert.rejects(
          gateway.recoverWrites(() => true, { operationId, method: removalMethod }, 'removal'),
          /LOCAL_BOOK_RECLAIM_VERIFY_UNAVAILABLE:rpc_error/,
        );
        const pendingAfterFailure = gateway.mutationSnapshot('removal');
        assert.equal(pendingAfterFailure.blocked, true,
          'uncompleted reclaim.verify must keep pending removal cleanup unresolved');
        assert.equal(pendingAfterFailure.canContinueOriginal, true);
        assert.equal(await readFile(source, 'utf8'), 'retained source');
        assert.equal(await readFile(epub, 'utf8'), 'retained epub');
        closing = owner.close();
        await closing;
        assert.equal(reclaimVerifyCalls, 2, 'teardown must re-run read-only reclaim.verify while drainingShelfRemoval');
      } else {
        closing = owner.close();
        await exactQueryEntered.promise;
        releaseReceipt.resolve();
        await closing;
        assert.equal(reclaimVerifyCalls, 1, 'blocked: teardown must invoke read-only reclaim.verify while drainingShelfRemoval');
      }
      assert.equal(await readFile(source, 'utf8'), 'retained source', `${mode}: source must be retained`);
      assert.equal(await readFile(epub, 'utf8'), 'retained epub', `${mode}: epub must be retained`);
      if (mode === 'blocked') {
        // Confirm definite blocked_by_references settles cleanly on a live gateway too.
        const liveFiles = await mkdtemp(join(tmpdir(), 'reader-shelf-removal-blocked-live-'));
        const liveOwner = ReaderRuntimeOwner.install({ filesDir: liveFiles, cacheDir: liveFiles } as never);
        const liveAssetDir = join(liveFiles, 'reader-import', 'books');
        const liveSource = join(liveAssetDir, hash + '.source');
        try {
          await mkdir(liveAssetDir, { recursive: true });
          await writeFile(liveSource, 'retained live source');
          spy.startupCapabilities = ['bookshelf.removalMutation.v1'];
          await liveOwner.start();
          spy.coreRequest = async (method, params) => {
            if (method === queryMethod && params['operationId'] === undefined) {
              return { data: { head: null, receipt: null, canApplySameOriginal: false } };
            }
            if (method === 'bookshelf.management.mutation.apply') {
              const binding = { operationId: params['operationId'], sequence: params['sequence'], payloadFingerprint: 'e'.repeat(64) };
              const data = { removed: true };
              const ackFingerprint = createHash('sha256').update(JSON.stringify([removalMethod, 'applied', data])).digest('hex');
              return { data: { binding, method: removalMethod, outcome: 'applied', data, ackFingerprint } };
            }
            if (method === 'local_book.original.reclaim.verify') {
              return {
                data: {
                  bookId: identity.bookId,
                  sha256: hash,
                  reclaimable: false,
                  checkedRevision: 'rev-3',
                  blockers: [{ category: 'bookshelf_rows', source: 'bookshelf_rows', reason: 're-imported' }],
                },
              };
            }
            return { data: {} };
          };
          const liveGateway = BookshelfManagementGateway.forRuntime(liveOwner);
          await liveGateway.write(removalMethod, identity, new ReaderWriteEvidence(), () => true);
          assert.equal(liveGateway.mutationSnapshot('removal').blocked, false,
            'definite blocked_by_references verdict must settle historical removal without deleting');
          assert.equal(await readFile(liveSource, 'utf8'), 'retained live source');
        } finally {
          await liveOwner.close();
          await rm(liveFiles, { recursive: true, force: true });
        }
      }
    } finally {
      releaseReceipt.resolve();
      try {
        await (closing ?? owner.close());
      } finally {
        delete spy.coreRequest;
        delete spy.startupCapabilities;
        await rm(filesDir, { recursive: true, force: true });
      }
    }
  }
});

test('ReaderRuntimeOwner starts manga expiry only after post-recovery admission', async () => {
  resetSpy();
  const owner = await installFreshOwner('manga-expiry-post-recovery');
  try {
    await owner.start();
    owner.readingEntryPreparations().setForeground(true, true);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(spy.mangaExpiryStarts, 0);

    owner.startPostRecoveryBackgroundTasks();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(spy.mangaExpiryStarts, 1);

    owner.startPostRecoveryBackgroundTasks();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(spy.mangaExpiryStarts, 1);
  } finally {
    await owner.close();
  }
});

test('a scheduled prefetch forwards the Core delta to its request subscriber', async () => {
  const owner = await installFreshOwner('scheduled-download-update');
  const delta: ReaderCoreUpdateEvent = {
    type: 'update', protocolVersion: 1, requestId: 7, kind: 'downloadProgress',
    data: { sourceId: 'source', bookId: 'book', chapterRange: [0, 1],
      prefetchedCount: 1, completedIndexes: [0], failed: [] },
  };
  const updates: ReaderCoreUpdateEvent[] = [];
  try {
    await owner.start();
    spy.coreRequest = async (_method, _params, options) => {
      assert.deepEqual(updates, []);
      options.onUpdate?.(delta);
      assert.deepEqual(updates, [delta]);
      return { data: {} };
    };
    await owner.requestBook('cache.book.prefetch', {
      sourceId: 'source', bookId: 'book', chapterRange: [0, 1], progressEvents: true,
    }, { onUpdate: event => updates.push(event) }, 'background');
  } finally {
    delete spy.coreRequest;
    await owner.close();
  }
});

test('ReaderRuntimeOwner captures one manga generation while retirement still revokes its validity', async () => {
  resetSpy();
  const owner = await installFreshOwner('manga-generation-capture');
  try {
    await owner.start();
    const images = owner.imageResources as unknown as { captureMangaValidity(): () => boolean };
    const captured = images.captureMangaValidity();
    assert.equal(spy.mangaCaptureCalls, 1);
    assert.equal(captured(), true);
    assert.equal(spy.mangaCaptureCalls, 1);

    spy.contentCurrent = false;
    assert.equal(captured(), true);
    const later = images.captureMangaValidity();
    assert.equal(spy.mangaCaptureCalls, 2);
    assert.equal(later(), false);

    const closing = owner.close();
    assert.equal(captured(), false);
    await closing;
  } finally {
    await owner.close();
  }
});

test('ReaderRuntimeOwner always retires storage and Core when the download idle fence rejects', async () => {
  resetSpy();
  const events: string[] = [];
  const refusal = new Error('download storage idle refused');
  spy.ownershipEvents = events;
  spy.waitForDownloadStorageIdle = async (): Promise<void> => { throw refusal; };
  const owner = await installFreshOwner('close-storage-refusal');
  await owner.start();
  try {
    await assert.rejects(owner.close(), error => error === refusal);
    assert.deepEqual(events, ['download-close', 'download-idle', 'storage-close', 'tts-close', 'runtime-close']);
    await assert.rejects(owner.close(), error => error === refusal);
    assert.deepEqual(events, ['download-close', 'download-idle', 'storage-close', 'tts-close', 'runtime-close']);
  } finally {
    try { await owner.close(); } catch (_) { /* The original teardown refusal remains asserted above. */ }
    delete spy.waitForDownloadStorageIdle;
    delete spy.ownershipEvents;
  }
});

test('committed restore retires prior activation even if a retained sidecar cannot be read', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-activation-restore-'));
  const owner = ReaderRuntimeOwner.install({ filesDir, cacheDir: filesDir } as never);
  try {
    await owner.start();
    const previous = owner.currentLibraryActivationChecker();
    assert.equal(previous(), true);
    await mkdir(join(filesDir, 'reader-manga-source-switch-intent-v1.json'));
    const reconciliation = owner.reconcileLibraryActivationFence(true);
    assert.equal(previous(), false, 'the prior library lease expires before asynchronous sidecar work');
    await assert.rejects(reconciliation, /EISDIR|directory/);
    assert.equal(previous(), false);
    assert.equal(owner.currentLibraryActivationChecker()(), true);
  } finally {
    await owner.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('prepared storage reads lose admission on library activation change and runtime close', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-prepared-entry-'));
  const params = { sourceId: 'source', bookId: 'book' };
  const unavailable = { kind: 'unavailable', ...params, reason: 'runtimeClosed' };
  const firstRead = Promise.withResolvers<JsonObject>();
  const secondRead = Promise.withResolvers<JsonObject>();
  let dispatched = 0;
  spy.readPrepared = input => {
    assert.deepEqual(input, params);
    return ++dispatched === 1 ? firstRead.promise : secondRead.promise;
  };
  const owner = ReaderRuntimeOwner.install({ filesDir, cacheDir: filesDir } as never);
  try {
    assert.deepEqual(await owner.readPreparedEntryAsync(params), unavailable);
    assert.equal(dispatched, 0);
    await owner.start();

    const obsolete = owner.readPreparedEntryAsync(params);
    assert.equal(dispatched, 1);
    await owner.reconcileLibraryActivationFence(true);
    firstRead.resolve({});
    assert.deepEqual(await obsolete, unavailable);

    const closing = owner.readPreparedEntryAsync(params);
    assert.equal(dispatched, 2);
    const close = owner.close();
    secondRead.reject(new Error('obsolete native read'));
    assert.deepEqual(await closing, unavailable);
    await close;
  } finally {
    await owner.close();
    spy.readPrepared = undefined;
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('library replacement drains local detail recovery from parse through finalize', { timeout: 5000 }, async t => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-local-recovery-replace-'));
  const owner = ReaderRuntimeOwner.install({ filesDir, cacheDir: filesDir } as never);
  const parsed = Promise.withResolvers<void>(), allowParse = Promise.withResolvers<void>();
  const cleanup = Promise.withResolvers<void>(), allowCleanup = Promise.withResolvers<void>();
  t.after(async () => {
    allowParse.resolve();
    allowCleanup.resolve();
    await owner.close();
    resetSpy();
    await rm(filesDir, { recursive: true, force: true });
  });
  const bytes = '第一章 旧书库';
  const hash = createHash('sha256').update(bytes).digest('hex');
  const dir = join(filesDir, 'reader-import', 'books');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, hash + '.source'), bytes);
  await owner.start();
  const calls: string[] = [];
  spy.coreRequest = async method => {
    calls.push(method);
    if (method === 'import.parse') {
      parsed.resolve();
      await allowParse.promise;
      return { data: { preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } } } };
    }
    if (method === 'import.persist') return { data: { rollbackToken: { transactionId: 'old' } } };
    if (method === 'import.finalize') {
      cleanup.resolve();
      await allowCleanup.promise;
      return { data: { kind: 'localBook', data: { finalized: true } } };
    }
    return { data: {} };
  };
  const current = owner.currentLibraryActivationChecker();
  const task = new LocalBookImportGateway(owner).rematerializeRetainedLocalBook('local:' + hash, 'Novel');
  await Promise.race([parsed.promise, task]);
  const restore = owner.request('runtime.storage.backup.restore');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['import.parse']);
  allowParse.resolve();
  await Promise.race([cleanup.promise, task]);
  assert.deepEqual(calls, ['import.parse', 'import.persist', 'import.finalize']);
  assert.equal(current(), true);
  allowCleanup.resolve();
  assert.equal(await task, true);
  await restore;
  assert.deepEqual(calls, ['import.parse', 'import.persist', 'import.finalize', 'runtime.storage.backup.restore']);
  assert.equal(current(), false);
});

test('library replacement drains the whole active removal before suspending leases through native completion', { timeout: 5000 }, async t => {
  for (const terminal of ['INVALID_PARAMS', 'BUSY', 'native BUSY', 'native RESOURCE_EXHAUSTED', 'TRANSACTION_PENDING', 'not dispatched',
    'apply checksum mismatch', 'post-ACK refresh failure', 'post-rejection refresh failure'] as const) {
    await t.test(terminal, async () => {
      const filesDir = await mkdtemp(join(tmpdir(), 'reader-restore-boundaries-'));
      const owner = ReaderRuntimeOwner.install({ filesDir, cacheDir: filesDir } as never);
      const hash = 'a'.repeat(64);
      const bookId = 'local:' + hash;
      const nextHash = 'b'.repeat(64);
      const nextBookId = 'local:' + nextHash;
      const assetDir = join(filesDir, 'reader-import', 'books');
      const source = join(assetDir, hash + '.source');
      const epub = join(assetDir, hash + '.epub');
      const nextSource = join(assetDir, nextHash + '.source');
      const acknowledgeRemoval = Promise.withResolvers<void>();
      const unlinkEntered = Promise.withResolvers<void>(), finishUnlink = Promise.withResolvers<void>();
      const nativeEntered = Promise.withResolvers<void>(), acknowledge = Promise.withResolvers<void>();
      const refreshEntered = Promise.withResolvers<void>(), finishRefresh = Promise.withResolvers<void>();
      const globals = globalThis as Record<string, unknown>;
      const nativeCalls: string[] = [];
      let nativeTimeoutMs: number | undefined;
      const nativeRejects = terminal !== 'post-ACK refresh failure';
      const checksumMismatch = terminal === 'apply checksum mismatch';
      const method = checksumMismatch ? 'runtime.storage.apply' : 'runtime.storage.backup.restore';
      const refreshRejects = terminal === 'post-ACK refresh failure' || terminal === 'post-rejection refresh failure';
      const nativeError = terminal === 'not dispatched' ? new RealBookRequestNotDispatchedError('backup restore not dispatched')
        : terminal === 'native BUSY' ? Object.assign(new Error('Reader-Core command was not admitted: persistence queue busy'), { code: 'BUSY' })
        : terminal === 'native RESOURCE_EXHAUSTED' ? Object.assign(new Error('Reader-Core command was not admitted'), { code: 'RESOURCE_EXHAUSTED' })
        : new ReaderCoreRequestError({ type: 'error', protocolVersion: 1, requestId: 1, error: {
          code: terminal === 'BUSY' || terminal === 'TRANSACTION_PENDING' ? terminal : 'INVALID_PARAMS',
          message: checksumMismatch ? 'runtime.storage.apply payload checksum does not match manifest' : 'backup restore rejected',
          retryable: false,
          details: terminal === 'TRANSACTION_PENDING'
            ? { transactionKind: 'storageApply', pendingHostOperationCount: 1, retryAfterMillis: 1 } : undefined,
        } });
      const refreshError = new Error('CORE_PENDING_FAILED');
      const expectedError = refreshRejects ? refreshError : nativeError;
      let cacheResets = 0;
      const unregister = registerLibraryActivationCacheReset(() => { cacheResets++; }, owner);
      try {
        await mkdir(assetDir, { recursive: true });
        await Promise.all([writeFile(source, 'current source'), writeFile(epub, 'legacy source'), writeFile(nextSource, 'next source')]);
        globals.__rtOwnershipFsHooks = {
          async beforeUnlink(path: string) {
            if (path !== epub) return;
            unlinkEntered.resolve();
            await finishUnlink.promise;
          },
        };
        await owner.start();
        const old = owner.currentLibraryActivationChecker();
        assert.equal(old(), true);
        spy.coreRequest = async (actualMethod, _params, options) => {
          nativeCalls.push(actualMethod);
          if (actualMethod === method) {
            nativeTimeoutMs = options.timeoutMs;
            nativeEntered.resolve();
            await acknowledge.promise;
            if (nativeRejects) throw nativeError;
          }
          return { data: {} };
        };
        spy.pendingMangaGrants = async () => {
          refreshEntered.resolve();
          await finishRefresh.promise;
          if (refreshRejects) throw refreshError;
          return [];
        };
        const removal = acknowledgeRemoval.promise.then(async () => {
          assert.equal(old(), true);
          await owner.releaseLocalBookAsset(bookId);
          assert.equal(old(), true);
          await owner.releaseLocalBookAsset(nextBookId);
        });
        owner.trackLibraryOperation(removal);
        const restore = owner.request(method);
        const restoreRejected = assert.rejects(restore, error => error === expectedError);
        try {
          await new Promise<void>(resolve => setImmediate(resolve));
          assert.equal(old(), true);
          assert.deepEqual(nativeCalls, []);
          acknowledgeRemoval.resolve();
          await Promise.race([unlinkEntered.promise, removal]);
          assert.equal(await readFile(epub, 'utf8'), 'legacy source');
          assert.equal(await readFile(nextSource, 'utf8'), 'next source');
          assert.deepEqual(nativeCalls, []);
          finishUnlink.resolve();
          await Promise.all([removal, nativeEntered.promise]);
          assert.equal(nativeTimeoutMs, 120_000);
          assert.equal(old(), false);
          assert.equal(owner.isLibraryReplacementInProgress(), true);
          const during = owner.currentLibraryActivationChecker();
          assert.equal(during(), false);
          await assert.rejects(owner.releaseLocalBookAsset(bookId), /BOOKSHELF_REMOVAL_CLEANUP_RETIRED/);
          await assert.rejects(owner.request(method), RealBookRequestNotDispatchedError);
          await assert.rejects(readFile(source), { code: 'ENOENT' });
          await assert.rejects(readFile(epub), { code: 'ENOENT' });
          await assert.rejects(readFile(nextSource), { code: 'ENOENT' });
          await assert.rejects(owner.request('source.switch.commit', {}, { canDispatch: old }), RealBookRequestNotDispatchedError);
          await assert.rejects(owner.request('bookshelf.management.mutation.apply', {}, { canDispatch: during }), RealBookRequestNotDispatchedError);
          acknowledge.resolve();
          await refreshEntered.promise;
          assert.equal(owner.currentLibraryActivationChecker()(), false);
          assert.deepEqual(nativeCalls, [method]);
          finishRefresh.resolve();
          await restoreRejected;
          assert.equal(owner.isLibraryReplacementInProgress(), false);
          assert.equal(old(), nativeRejects);
          assert.equal(cacheResets, nativeRejects ? 0 : 1);
          assert.equal(during(), false);
          assert.equal(owner.currentLibraryActivationChecker()(), true);
          if (nativeRejects) {
            await owner.request('source.switch.transaction.query', {}, { canDispatch: old });
            assert.deepEqual(nativeCalls, [method, 'source.switch.transaction.query']);
          }
        } finally {
          acknowledgeRemoval.resolve();
          finishUnlink.resolve();
          acknowledge.resolve();
          finishRefresh.resolve();
          await Promise.allSettled([removal, restore, restoreRejected]);
        }
      } finally {
        unregister();
        delete globals.__rtOwnershipFsHooks;
        delete spy.coreRequest;
        delete spy.pendingMangaGrants;
        await owner.close();
        await rm(filesDir, { recursive: true, force: true });
      }
    });
  }
});

test('package restore activates only an exact current receipt and leaves an exact historical replay inert', async t => {
  // Core replay and first-apply shapes are exercised in system-migration-topology-receipts.test.ts.
  const method = 'library.package.restore.apply';
  const params = { operationId: 'quarantined-v1-12341234-1234-1234-1234-123412341234',
    packageSha256: 'c'.repeat(64), content: 'sealed package', password: 'fixture', quarantineRestoredRules: true };
  for (const variant of ['current', 'historical', 'wrong id', 'wrong hash', 'unknown']) {
    await t.test(variant, async () => {
      const filesDir = await mkdtemp(join(tmpdir(), 'reader-restore-identity-'));
      const owner = ReaderRuntimeOwner.install({ filesDir, cacheDir: filesDir } as never);
      const sidecar = join(filesDir, 'reader-manga-source-switch-intent-v1.json');
      const bytes = JSON.stringify({ bookId: 'active-unscoped' });
      const data = {
        operationId: variant === 'wrong id' ? 'different' : params.operationId,
        packageSha256: variant === 'wrong hash' ? 'd'.repeat(64) : params.packageSha256,
        status: variant === 'current' ? 'committedCurrent' : variant === 'unknown' ? 'unknown' : 'committedHistorical',
      };
      try {
        await owner.start();
        await writeFile(sidecar, bytes);
        const previous = owner.currentLibraryActivationChecker();
        const revision = owner.sourceManagementCatalogRevision();
        spy.coreRequest = async actualMethod => {
          assert.equal(actualMethod, method);
          return { data };
        };
        const request = owner.request(method, params);
        if (variant === 'current' || variant === 'historical') assert.deepEqual((await request).data, data);
        else await assert.rejects(request, /restore receipt/i);
        assert.equal(previous(), variant === 'historical');
        if (variant === 'historical') assert.equal(owner.sourceManagementCatalogRevision(), revision);
        if (variant === 'current') assert.ok(owner.sourceManagementCatalogRevision() > revision);
        assert.equal(owner.currentLibraryActivationChecker()(), true);
        if (variant === 'current') await assert.rejects(readFile(sidecar), { code: 'ENOENT' });
        else assert.equal(await readFile(sidecar, 'utf8'), bytes);
      } finally {
        delete spy.coreRequest;
        await owner.close();
        await rm(filesDir, { recursive: true, force: true });
      }
    });
  }
});

test('library replacement reconciles typed committed errors and retains sidecars on unknown outcomes', async t => {
  for (const terminal of ['Core reports committed', 'transport outcome unknown', 'legacy invalid params without pre-execution proof']) {
    await t.test(terminal, async () => {
      const committed = terminal === 'Core reports committed';
      const legacy = terminal === 'legacy invalid params without pre-execution proof';
      const method = legacy ? 'runtime.storage.apply' : 'library.package.restore.apply';
      const filesDir = await mkdtemp(join(tmpdir(), 'reader-restore-terminal-'));
      const owner = ReaderRuntimeOwner.install({ filesDir, cacheDir: filesDir } as never);
      const sidecar = join(filesDir, 'reader-manga-source-switch-intent-v1.json');
      const bytes = JSON.stringify({ libraryId: 'previous-library', writerInstanceId: 'previous-writer' });
      const error = committed ? new ReaderCoreRequestError({ type: 'error', protocolVersion: 1, requestId: 1,
        error: { code: 'INTERNAL', message: 'committed with reconciliation required', retryable: false, details: { committed: true } } })
        : legacy ? new ReaderCoreRequestError({ type: 'error', protocolVersion: 1, requestId: 1,
          error: { code: 'INVALID_PARAMS', message: 'invalid persistence result', retryable: false } })
          : new Error('transport failed after dispatch');
      try {
        await writeFile(sidecar, bytes);
        await owner.start();
        const old = owner.currentLibraryActivationChecker();
        spy.coreRequest = async actualMethod => {
          assert.equal(actualMethod, method);
          throw error;
        };
        await assert.rejects(owner.request(method), rejected => rejected === error);
        assert.equal(old(), false);
        assert.equal(owner.currentLibraryActivationChecker()(), true);
        if (committed) await assert.rejects(readFile(sidecar), { code: 'ENOENT' });
        else assert.equal(await readFile(sidecar, 'utf8'), bytes);
      } finally {
        delete spy.coreRequest;
        await owner.close();
        await rm(filesDir, { recursive: true, force: true });
      }
    });
  }
});

test('restore rechecks caller dispatch authority after the last wait', { timeout: 5000 }, async () => {
  const owner = await installFreshOwner('restore-dispatch');
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let admit = true;
  const nativeCalls: string[] = [];
  try {
    await owner.start();
    const original = owner.currentLibraryActivationChecker();
    spy.waitForImagesIdle = () => { entered.resolve(); return release.promise; };
    spy.coreRequest = async method => { nativeCalls.push(method); return { data: {} }; };
    const restore = owner.request('runtime.storage.backup.restore', {}, { canDispatch: () => admit });
    const rejected = assert.rejects(restore, RealBookRequestNotDispatchedError);
    try {
      await entered.promise;
      assert.equal(original(), false);
      admit = false;
      release.resolve();
      await rejected;
      assert.deepEqual(nativeCalls, []);
      assert.equal(original(), true);
    } finally {
      release.resolve();
      await Promise.allSettled([restore, rejected]);
    }
  } finally {
    delete spy.waitForImagesIdle;
    delete spy.coreRequest;
    await owner.close();
  }
});

test('restore waits for the existing legacy progress drain to retire its file before holding the library', { timeout: 5000 }, async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-restore-legacy-progress-'));
  const owner = ReaderRuntimeOwner.install({ filesDir, cacheDir: filesDir } as never, false, undefined, undefined, undefined,
    { kind: 'fixture', id: 'empty-sources' });
  const outbox = join(filesDir, 'reader-progress-pending-v1.json');
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const nativeEntered = Promise.withResolvers<void>(), rejectNative = Promise.withResolvers<void>();
  const globals = globalThis as Record<string, unknown>;
  const rejection = new RealBookRequestNotDispatchedError('restore rejected before execution');
  let restore: Promise<void> | undefined;
  try {
    await writeFile(outbox, JSON.stringify({ version: 1, records: [] }));
    globals.__rtOwnershipFsHooks = { async beforeReadText(path: string) { if (path === outbox) { entered.resolve(); await release.promise; } } };
    await owner.start();
    owner.startPostRecoveryBackgroundTasks();
    await entered.promise;
    const old = owner.currentLibraryActivationChecker();
    spy.coreRequest = async method => {
      if (method === 'runtime.storage.backup.restore') { nativeEntered.resolve(); await rejectNative.promise; throw rejection; }
      return { data: {} };
    };
    restore = assert.rejects(owner.request('runtime.storage.backup.restore'), error => error === rejection);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(old(), true);
    assert.equal(owner.libraryReplacementSettled(), undefined);
    release.resolve();
    await nativeEntered.promise;
    assert.equal(old(), false);
    assert.ok(owner.libraryReplacementSettled());
    await assert.rejects(readFile(outbox), { code: 'ENOENT' });
    rejectNative.resolve();
    await restore;
    assert.equal(old(), true);
  } finally {
    release.resolve();
    rejectNative.resolve();
    await Promise.allSettled([restore]);
    delete globals.__rtOwnershipFsHooks;
    delete spy.coreRequest;
    await owner.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('successor waits for an accepted restore and the retired caller sees reconciliation failure', { timeout: 5000 }, async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-restore-predecessor-'));
  const sandbox = { filesDir, cacheDir: filesDir } as never;
  const owner = ReaderRuntimeOwner.install(sandbox);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const cacheError = new Error('CORE_PENDING_FAILED');
  let successor: ReturnType<typeof ReaderRuntimeOwner.install> | undefined;
  try {
    await owner.start();
    spy.coreRequest = async method => {
      if (method === 'runtime.storage.backup.restore') { entered.resolve(); await release.promise; }
      return { data: {} };
    };
    spy.pendingMangaGrants = async () => { throw cacheError; };
    const restore = owner.request('runtime.storage.backup.restore');
    const reconcileFailed = assert.rejects(restore, /Library activation identity unavailable after restore/);
    try {
      await entered.promise;
      const closing = owner.close();
      successor = ReaderRuntimeOwner.install(sandbox);
      assert.notEqual(successor, owner);
      let ready = false;
      const starting = successor.start().then(() => { ready = true; });
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(ready, false);
      release.resolve();
      await Promise.all([reconcileFailed, closing, starting]);
      assert.equal(ready, true);
    } finally {
      release.resolve();
      await Promise.allSettled([restore, reconcileFailed]);
    }
  } finally {
    delete spy.coreRequest;
    delete spy.pendingMangaGrants;
    await owner.close();
    await successor?.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('successor runtime waits for the predecessor to settle an accepted removal and clean its local asset', { timeout: 5000 }, async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-activation-cleanup-'));
  const sandbox = { filesDir, cacheDir: filesDir } as never;
  const owner = ReaderRuntimeOwner.install(sandbox);
  const bookHash = 'a'.repeat(64);
  const bookId = 'local:' + bookHash;
  const assetDir = join(filesDir, 'reader-import', 'books');
  const assetPath = join(assetDir, bookHash + '.source');
  const acknowledgeRemoval = Promise.withResolvers<void>();
  const enteredUnlink = Promise.withResolvers<void>(), releaseUnlink = Promise.withResolvers<void>();
  const globals = globalThis as Record<string, unknown>;
  let successor: ReturnType<typeof ReaderRuntimeOwner.install> | undefined;
  try {
    await mkdir(assetDir, { recursive: true });
    await writeFile(assetPath, 'old original');
    globals.__rtOwnershipFsHooks = {
      async beforeUnlink(path: string) {
        if (path === assetPath) {
          enteredUnlink.resolve();
          await releaseUnlink.promise;
        }
      },
    };
    await owner.start();
    const activation = owner.currentLibraryActivationChecker();
    const accepted = owner.trackLibraryOperation(acknowledgeRemoval.promise.then(() => owner.releaseLocalBookAsset(bookId, activation)));
    const closing = owner.close();
    successor = ReaderRuntimeOwner.install(sandbox);
    assert.notEqual(successor, owner);
    let ready = false;
    const starting = successor.start().then(() => { ready = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ready, false);
    await assert.rejects(owner.releaseLocalBookAsset(bookId), /BOOKSHELF_REMOVAL_CLEANUP_RETIRED/);
    acknowledgeRemoval.resolve();
    await Promise.race([enteredUnlink.promise, accepted]);
    assert.equal(await readFile(assetPath, 'utf8'), 'old original');
    assert.equal(ready, false);

    releaseUnlink.resolve();
    await Promise.all([accepted, closing, starting]);
    assert.equal(ready, true);
    assert.equal(activation(), false);
    await assert.rejects(owner.releaseLocalBookAsset(bookId, activation), /BOOKSHELF_REMOVAL_CLEANUP_RETIRED/);
    await assert.rejects(readFile(assetPath, 'utf8'), { code: 'ENOENT' });
  } finally {
    acknowledgeRemoval.resolve();
    releaseUnlink.resolve();
    delete globals.__rtOwnershipFsHooks;
    await owner.close();
    await successor?.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('real ReaderRuntimeOwner.close() disconnects mounted ReaderLibraryAcquisitionBinding without constructing ReadingEntryPreparation or triggering BookRequestScheduler', async () => {
  resetSpy();
  const owner = await installFreshOwner('close-order');
  let shelfRefreshes = 0;

  try {
    let shelfResolved!: () => void;
    const shelfNotified = new Promise<void>(resolve => { shelfResolved = resolve; });
    const binding = new ReaderLibraryAcquisitionBinding();
    binding.mount(owner, {
      ownsRuntime: candidate => ReaderRuntimeOwner.isCurrent(candidate),
      detailBook: () => undefined,
      refreshShelf: () => {
        shelfRefreshes += 1;
        shelfResolved();
      },
      refreshMembership: () => {},
      refreshDetail: () => {},
    });
    assert.equal(binding.currentOwner(), owner);

    owner.bookAcquisitions().backgroundReadingProgressConfirmed('src-1', 'book-1');
    await shelfNotified;
    assert.equal(shelfRefreshes, 1);
    assert.equal(spy.entryPrepConstructions, 0);
    assert.equal(spy.schedulerVisibilityChanged, 0);

    await owner.close();

    // Closing must have cleared the slot and unsubscribed BEFORE dispose(),
    // so neither ReadingEntryPreparation nor endSearch()/BookRequestScheduler.drain() runs.
    assert.equal(binding.currentOwner(), undefined);
    assert.equal(owner.activeLibraryAcquisition, undefined);
    assert.equal(spy.entryPrepConstructions, 0);
    assert.deepEqual(spy.entryPrepPauses, []);
    assert.equal(spy.schedulerVisibilityChanged, 0);

    owner.bookAcquisitions().backgroundReadingProgressConfirmed('src-1', 'book-2');
    assert.equal(shelfRefreshes, 1);
  } finally {
    await owner.close();
  }
});

test('remounting the same ReaderLibraryAcquisitionBinding across ownerA -> ownerB cleans ownerA and survives ownerA.close()', async () => {
  resetSpy();
  const ownerA = await installFreshOwner('owner-a');
  let refreshesOnA = 0;
  let refreshesOnB = 0;

  const binding = new ReaderLibraryAcquisitionBinding();
  binding.mount(ownerA, {
    ownsRuntime: candidate => candidate === ownerA && ReaderRuntimeOwner.isCurrent(candidate),
    detailBook: () => undefined,
    refreshShelf: () => { refreshesOnA += 1; },
    refreshMembership: () => {},
    refreshDetail: () => {},
  });
  assert.equal(binding.currentOwner(), ownerA);

  await ownerA.close();
  // Install ownerB as the new process runtime while reusing the same binding instance without calling dispose().
  const ownerB = await installFreshOwner('owner-b');
  try {
    const spyPrepAfterA = spy.entryPrepConstructions;
    const schedulerCallsAfterA = spy.schedulerVisibilityChanged;

    let notifyB!: () => void;
    const bNotified = new Promise<void>(resolve => { notifyB = resolve; });
    binding.mount(ownerB, {
      ownsRuntime: candidate => candidate === ownerB && ReaderRuntimeOwner.isCurrent(candidate),
      detailBook: () => undefined,
      refreshShelf: () => {
        refreshesOnB += 1;
        notifyB();
      },
      refreshMembership: () => {},
      refreshDetail: () => {},
    });

    assert.equal(ownerA.activeLibraryAcquisition, undefined);
    assert.equal(ownerB.activeLibraryAcquisition, binding);
    assert.equal(binding.currentOwner(), ownerB);
    assert.equal(spy.entryPrepConstructions, spyPrepAfterA);
    assert.equal(spy.schedulerVisibilityChanged, schedulerCallsAfterA);

    // Calling ownerA.close() again cannot touch live ownerB's binding or coordinators.
    await ownerA.close();
    assert.equal(binding.currentOwner(), ownerB);
    assert.equal(ownerB.activeLibraryAcquisition, binding);

    ownerA.bookAcquisitions().backgroundReadingProgressConfirmed('src-1', 'book-a');
    assert.equal(refreshesOnA, 0);

    ownerB.bookAcquisitions().backgroundReadingProgressConfirmed('src-1', 'book-b');
    await bNotified;
    assert.equal(refreshesOnB, 1);

    // Explicitly touching ownerB's coordinators works after ownerA.close().
    ownerB.readingEntryPreparations().setPaused(false);
    ownerB.bookAcquisitions().endSearch();
    assert.equal(spy.entryPrepConstructions, spyPrepAfterA + 1);
    assert.equal(spy.schedulerVisibilityChanged, schedulerCallsAfterA + 1);
  } finally {
    await ownerB.close();
  }
});

test('real ReaderRuntimeOwner owns the active system file host and disposes it on close', async () => {
  resetSpy();
  const owner = await installFreshOwner('host-guard');
  try {
    const hostA = new ReaderSystemFileOpenHost(owner, Promise.resolve());
    owner.systemFileOpenHost = hostA;

    let notified!: () => void;
    const delivered = new Promise<void>(resolve => { notified = resolve; });
    const unsub = hostA.subscribe(() => {
      if (hostA.peek() !== undefined) notified();
    });
    hostA.receive({ action: 'ohos.want.action.viewData', uri: 'file:///self-reinstall.txt' });
    await delivered;
    unsub();
    assert.equal(hostA.peek()?.book?.bookId, 'file:///self-reinstall.txt',
      `unexpected delivery: ${JSON.stringify(hostA.peek())}`);

    // close() disposes and clears hostA.
    await owner.close();
    assert.equal(owner.systemFileOpenHost, undefined);
    assert.equal(hostA.peek(), undefined);
  } finally {
    await owner.close();
  }
});

test('cold-start ReaderSystemFileOpenHost.receive() delivers end-to-end when ReaderSystemFileOpenNavigationHost mounts, isolated across owners', async () => {
  resetSpy();
  const owner1 = await installFreshOwner('nav-1');
  const opened1: string[] = [];
  const opened2: string[] = [];

  const viewState = {
    foreground: true,
    reading: false,
    navigationGeneration: 1,
    readerIdentity: '',
    switchBlocked: false,
    openBlocked: false,
  };

  let releaseReady!: () => void;
  const readyGate = new Promise<void>(resolve => { releaseReady = resolve; });
  const host1 = new ReaderSystemFileOpenHost(owner1, readyGate);
  owner1.systemFileOpenHost = host1;

  // Cold-start receive happens BEFORE navigation host mounts.
  host1.receive({ action: 'ohos.want.action.viewData', uri: 'file:///cold-start.txt' });

  let queuedOnHost1!: () => void;
  const host1Done = new Promise<void>(resolve => { queuedOnHost1 = resolve; });
  const stopHost1Sub = host1.subscribe(() => {
    if (host1.peek() !== undefined) queuedOnHost1();
  });
  releaseReady();
  await host1Done;
  stopHost1Sub();

  let ackedOnNav1!: () => void;
  const nav1Delivered = new Promise<void>(resolve => { ackedOnNav1 = resolve; });
  const nav1 = new ReaderSystemFileOpenNavigationHost(owner1, {
    isCurrent: () => ReaderRuntimeOwner.isCurrent(owner1),
    view: () => viewState,
    resolveReaderTransaction: async () => {},
    notice: () => {},
    open: book => {
      opened1.push(book.bookId);
      ackedOnNav1();
      return true;
    },
  });
  nav1.mount();
  await nav1Delivered;
  assert.deepEqual(opened1, ['file:///cold-start.txt']);
  assert.equal(host1.peek(), undefined);
  assert.equal(host1.ownsNavigation(nav1), true);

  const replacement = new ReaderSystemFileOpenNavigationHost(owner1, {
    isCurrent: () => ReaderRuntimeOwner.isCurrent(owner1),
    view: () => viewState,
    resolveReaderTransaction: async () => {},
    notice: () => {},
    open: () => true,
  });
  replacement.mount();
  assert.equal(host1.ownsNavigation(nav1), false);
  assert.equal(host1.ownsNavigation(replacement), true);

  // Close owner1: its queue host disposes the active navigation lease. Install
  // owner2 to verify zero cross-owner state leakage.
  await owner1.close();
  assert.equal(ReaderRuntimeOwner.isCurrent(owner1), false, 'closed owner1 alone fails its navigation current check');
  assert.equal(host1.ownsNavigation(replacement), false);
  const owner2 = await installFreshOwner('nav-2');
  try {
    const host2 = new ReaderSystemFileOpenHost(owner2, Promise.resolve());
    owner2.systemFileOpenHost = host2;
    let ackedOnNav2!: () => void;
    const nav2Delivered = new Promise<void>(resolve => { ackedOnNav2 = resolve; });
    const nav2 = new ReaderSystemFileOpenNavigationHost(owner2, {
      isCurrent: () => ReaderRuntimeOwner.isCurrent(owner2),
      view: () => viewState,
      resolveReaderTransaction: async () => {},
      notice: () => {},
      open: book => {
        opened2.push(book.bookId);
        ackedOnNav2();
        return true;
      },
    });
    nav2.mount();
    host2.receive({ action: 'ohos.want.action.viewData', uri: 'file:///owner-2.txt' });
    await nav2Delivered;

    assert.deepEqual(opened1, ['file:///cold-start.txt']);
    assert.deepEqual(opened2, ['file:///owner-2.txt']);
    assert.equal(host1.ownsNavigation(nav1), false);
    assert.equal(host2.ownsNavigation(nav2), true);

    nav2.dispose();
    assert.equal(host2.ownsNavigation(nav2), false);
  } finally {
    await owner2.close();
    assert.equal(ReaderRuntimeOwner.isCurrent(owner2), false, 'closed owner2 alone fails its navigation current check');
  }
});

test('mounted system-file navigation rebinds when the replacing UIAbility disposes the prior queue', async () => {
  resetSpy();
  const owner = await installFreshOwner('nav-replacement-empty');
  const opened: string[] = [];
  const viewState = {
    foreground: true,
    reading: false,
    navigationGeneration: 1,
    readerIdentity: '',
    switchBlocked: false,
    openBlocked: false,
  };
  try {
    const firstHost = new ReaderSystemFileOpenHost(owner, Promise.resolve());
    owner.systemFileOpenHost = firstHost;
    let delivered!: () => void;
    const deliveredPromise = new Promise<void>(resolve => { delivered = resolve; });
    const navigation = new ReaderSystemFileOpenNavigationHost(owner, {
      isCurrent: () => ReaderRuntimeOwner.isCurrent(owner),
      view: () => viewState,
      resolveReaderTransaction: async () => {},
      notice: () => {},
      open: book => {
        opened.push(book.bookId);
        delivered();
        return true;
      },
    });
    navigation.mount();

    const replacementHost = new ReaderSystemFileOpenHost(owner, Promise.resolve());
    owner.systemFileOpenHost = replacementHost;
    firstHost.dispose();
    replacementHost.receive({ action: 'ohos.want.action.viewData', uri: 'file:///second-ability.txt' });
    await deliveredPromise;

    assert.deepEqual(opened, ['file:///second-ability.txt']);
    assert.equal(firstHost.peek(), undefined);
    assert.equal(replacementHost.peek(), undefined);
    assert.equal(replacementHost.ownsNavigation(navigation), true);
  } finally {
    await owner.close();
    assert.equal(ReaderRuntimeOwner.isCurrent(owner), false, 'closed owner alone fails its navigation current check');
  }
});

test('stale system-file navigation disposal does not replace a newer mounted navigation', async () => {
  resetSpy();
  const owner = await installFreshOwner('nav-replacement-occupied');
  const viewState = {
    foreground: true,
    reading: false,
    navigationGeneration: 1,
    readerIdentity: '',
    switchBlocked: false,
    openBlocked: false,
  };
  try {
    const firstHost = new ReaderSystemFileOpenHost(owner, Promise.resolve());
    owner.systemFileOpenHost = firstHost;
    const oldNavigation = new ReaderSystemFileOpenNavigationHost(owner, {
      isCurrent: () => ReaderRuntimeOwner.isCurrent(owner),
      view: () => viewState,
      resolveReaderTransaction: async () => {},
      notice: () => {},
      open: () => true,
    });
    oldNavigation.mount();

    const replacementHost = new ReaderSystemFileOpenHost(owner, Promise.resolve());
    owner.systemFileOpenHost = replacementHost;
    const newNavigation = new ReaderSystemFileOpenNavigationHost(owner, {
      isCurrent: () => ReaderRuntimeOwner.isCurrent(owner),
      view: () => viewState,
      resolveReaderTransaction: async () => {},
      notice: () => {},
      open: () => true,
    });
    newNavigation.mount();
    assert.equal(replacementHost.ownsNavigation(newNavigation), true);

    firstHost.dispose();

    assert.equal(replacementHost.ownsNavigation(newNavigation), true);
    assert.equal(replacementHost.ownsNavigation(oldNavigation), false);
  } finally {
    await owner.close();
    assert.equal(ReaderRuntimeOwner.isCurrent(owner), false, 'closed owner alone fails its navigation current check');
  }
});

test('system-file UI unmount does not claim a queue installed after mount', { timeout: 5000 }, async () => {
  resetSpy();
  const owner = await installFreshOwner('nav-unmount-missing-host');
  const delivered = Promise.withResolvers<string>();
  const navigation = new ReaderSystemFileOpenNavigationHost(owner, {
    isCurrent: () => ReaderRuntimeOwner.isCurrent(owner),
    view: () => ({ foreground: true, reading: false, navigationGeneration: 1, readerIdentity: '',
      switchBlocked: false, openBlocked: false }),
    resolveReaderTransaction: async () => {},
    notice: () => {},
    open: book => {
      delivered.resolve(book.bookId);
      return true;
    },
  });
  try {
    assert.equal(owner.systemFileOpenHost, undefined);
    navigation.mount();
    const newHost = new ReaderSystemFileOpenHost(owner, Promise.resolve());
    owner.systemFileOpenHost = newHost;

    navigation.dispose();
    assert.equal(newHost.ownsNavigation(navigation), false);

    navigation.mount();
    newHost.receive({ action: 'ohos.want.action.viewData', uri: 'file:///after-unmount.txt' });
    assert.equal(await delivered.promise, 'file:///after-unmount.txt');
    assert.equal(newHost.peek(), undefined);
  } finally {
    await owner.close();
    assert.equal(ReaderRuntimeOwner.isCurrent(owner), false, 'closed owner alone fails its navigation current check');
  }
});

test('disposing a system-file queue does not migrate navigation from a stale Ability', async () => {
  resetSpy();
  const owner = await installFreshOwner('nav-stale-ability');
  let abilityCurrent = true;
  const navigation = new ReaderSystemFileOpenNavigationHost(owner, {
    isCurrent: () => abilityCurrent,
    view: () => ({ foreground: true, reading: false, navigationGeneration: 1, readerIdentity: '',
      switchBlocked: false, openBlocked: false }),
    resolveReaderTransaction: async () => {},
    notice: () => {},
    open: () => true,
  });
  try {
    const oldHost = new ReaderSystemFileOpenHost(owner, Promise.resolve());
    owner.systemFileOpenHost = oldHost;
    navigation.mount();
    assert.equal(oldHost.ownsNavigation(navigation), true);

    const newHost = new ReaderSystemFileOpenHost(owner, Promise.resolve());
    owner.systemFileOpenHost = newHost;
    abilityCurrent = false;
    oldHost.dispose();

    assert.equal(oldHost.ownsNavigation(navigation), false);
    assert.equal(newHost.ownsNavigation(navigation), false);
  } finally {
    await owner.close();
  }
});

test('directory state resets only for the currently installed library runtime and is cleared on retirement', async () => {
  const { readerDirectoryBookState } = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');
  const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
  const owner = await installFreshOwner('directory-library-scope');
  const key = 'scoped-directory-test';
  try {
    readerDirectoryBookState(key, true);
    flushRegisteredLibraryCaches(undefined, {});
    assert.ok(readerDirectoryBookState(key));
    flushRegisteredLibraryCaches(undefined, owner);
    assert.equal(readerDirectoryBookState(key), undefined);
    readerDirectoryBookState(key, true);
  } finally { await owner.close(); }
  assert.equal(readerDirectoryBookState(key), undefined);
});

test('a predecessor cannot read or repopulate the successor directory viewport while draining', async () => {
  const { readerDirectoryBookState, readerDirectorySaveViewportAnchor, readerDirectoryViewportAnchor,
    readerDirectoryToggleCollapsed, openReaderDirectoryNavigation } =
    await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');
  const predecessor = await installFreshOwner('directory-predecessor');
  const key = 'same-directory-in-successor';
  const retiringWork = Promise.withResolvers<void>();
  void predecessor.trackLibraryOperation(retiringWork.promise);
  readerDirectoryBookState(key, true)?.ids.add('old-fold');
  const oldAnchor = { bookId: key, navigationRevision: 'v1', viewId: 'view', nodeId: 'old-row', visibleIndex: 12, rowFraction: 0.5 };
  const oldSurfaceCurrent = () => predecessor.admitsDirectoryState();
  readerDirectorySaveViewportAnchor(oldAnchor, oldSurfaceCurrent);
  assert.deepEqual(readerDirectoryViewportAnchor(key, oldSurfaceCurrent), oldAnchor);
  const retired = predecessor.close();
  const successor = await installFreshOwner('directory-successor');
  try {
    assert.notEqual(successor, predecessor);
    assert.equal(readerDirectoryBookState(key), undefined);
    assert.equal(readerDirectoryViewportAnchor(key), undefined);
    readerDirectoryBookState(key, true)?.ids.add('new-fold');
    const newAnchor = { ...oldAnchor, nodeId: 'new-row', visibleIndex: 7 };
    const newSurfaceCurrent = () => successor.admitsDirectoryState();
    readerDirectorySaveViewportAnchor(newAnchor, newSurfaceCurrent);
    readerDirectorySaveViewportAnchor(oldAnchor, oldSurfaceCurrent);
    assert.deepEqual(readerDirectoryToggleCollapsed(key, 'v0', 'late-fold', oldSurfaceCurrent), []);
    assert.equal(readerDirectoryViewportAnchor(key, oldSurfaceCurrent), undefined);
    assert.equal(await openReaderDirectoryNavigation({ open: async () => { throw new Error('retired read dispatched'); } } as never,
      { bookId: key, locateCurrent: true }, oldSurfaceCurrent), undefined);
    assert.equal(await installFreshOwner('directory-remount'), successor);
    retiringWork.resolve();
    await retired;
    readerDirectorySaveViewportAnchor(oldAnchor, oldSurfaceCurrent);
    assert.deepEqual(Array.from(readerDirectoryBookState(key)?.ids ?? []), ['new-fold']);
    assert.deepEqual(readerDirectoryViewportAnchor(key), newAnchor);
  } finally {
    retiringWork.resolve();
    await retired;
    await successor.close();
  }
});

test('overlapping Ability leases share one visibility gate and one auto-backup owner', { timeout: 5000 }, async () => {
  const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const first = {}, second = {}, unknown = {};
  const install = (tag: string, lease: object) => ReaderRuntimeOwner.install(fakeContext(tag), false,
    undefined, undefined, undefined, undefined, lease);
  const owner = install('foreground-first', first);
  const work = readerForegroundWork(owner);
  const background = Promise.withResolvers<void>();
  const backupDone = Promise.withResolvers<void>();
  const cancelled: number[] = [];
  const triggers: string[] = [];
  let requests = 0;
  owner.configureAutoBackup({
    request() { return ++requests; },
    cancel(id) { cancelled.push(id); },
  }, error => { throw error; }, async trigger => {
    triggers.push(trigger);
    if (trigger === 'foreground') return 'skipped';
    background.resolve();
    await backupDone.promise;
    return 'exported';
  });
  const visibility: boolean[] = [];
  const unsubscribe = work.observe(() => visibility.push(work.isForeground()));
  try {
    assert.equal(work.isForeground(), false);
    assert.equal(owner.setAbilityForeground(first, true), true);
    assert.equal(install('foreground-second', second), owner);
    assert.equal(owner.setAbilityForeground(second, true), false);
    assert.equal(owner.setAbilityForeground(first, false), false);
    await owner.release(first);
    await owner.release(unknown);
    assert.equal(work.isForeground(), true);
    assert.equal(owner.readingEntryPreparations().isMangaPreparationForeground(), true);
    assert.equal(await work.waitForForeground(() => true), true);
    assert.equal(requests, 0);
    assert.deepEqual(visibility, [true]);

    assert.equal(owner.setAbilityForeground(second, false), true);
    await background.promise;
    assert.equal(work.isForeground(), false);
    assert.equal(owner.readingEntryPreparations().isMangaPreparationForeground(), false);
    assert.equal(requests, 1);
    assert.deepEqual(triggers, ['foreground', 'background']);
    let resumed = false;
    const waiting = work.waitForForeground(() => true).then(value => { resumed = value; });
    await Promise.resolve();
    assert.equal(resumed, false);
    assert.equal(owner.setAbilityForeground(second, true), true);
    await waiting;
    assert.equal(resumed, true);
    assert.deepEqual(cancelled, [1]);
    assert.deepEqual(visibility, [true, false, true]);
  } finally {
    backupDone.resolve();
    unsubscribe();
    await owner.release(second);
    await owner.close();
  }
});

test('Audit B P2: ReaderRuntimeOwner.close() awaits autoBackup.waitForIdle() and handles rejection cleanly', { timeout: 5000 }, async () => {
  resetSpy();
  spy.ownershipEvents = [];
  const owner = await installFreshOwner('auto-backup-close-drain');
  const backupStarted = Promise.withResolvers<void>();
  const backupRelease = Promise.withResolvers<void>();
  let backupFinished = false;
  owner.configureAutoBackup({
    request() { return 1; },
    cancel() {},
  }, () => {}, async () => {
    backupStarted.resolve();
    await backupRelease.promise;
    backupFinished = true;
    return 'exported';
  });
  const lease = {};
  const leased = ReaderRuntimeOwner.install(fakeContext('auto-backup-close-drain'), false,
    undefined, undefined, undefined, undefined, lease);
  assert.equal(leased, owner);
  assert.equal(owner.setAbilityForeground(lease, true), true);
  await backupStarted.promise;

  let closeResolved = false;
  const closing = owner.close().then(() => { closeResolved = true; });
  for (let i = 0; i < 30 && !spy.ownershipEvents.includes('tts-close'); i += 1) {
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  for (let i = 0; i < 10; i += 1) await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(closeResolved, false, 'close() must wait for active autoBackup task even after tts/runtime teardown');
  assert.equal(backupFinished, false);

  backupRelease.resolve();
  await closing;
  assert.equal(closeResolved, true);
  assert.equal(backupFinished, true);

  // Also verify a rejecting autoBackup task does not prevent close() from finishing cleanly.
  resetSpy();
  const owner2 = await installFreshOwner('auto-backup-close-reject');
  const started2 = Promise.withResolvers<void>();
  const failGate = Promise.withResolvers<void>();
  owner2.configureAutoBackup({
    request() { return 2; },
    cancel() {},
  }, (err) => { throw err; }, async () => {
    started2.resolve();
    await failGate.promise;
    throw new Error('AUTO_BACKUP_REJECTED');
  });
  const lease2 = {};
  ReaderRuntimeOwner.install(fakeContext('auto-backup-close-reject'), false,
    undefined, undefined, undefined, undefined, lease2);
  owner2.setAbilityForeground(lease2, true);
  await started2.promise;
  const closing2 = owner2.close();
  failGate.resolve();
  await closing2;
});

test('Audit B P2: withLibraryReplacement() stops active ttsRouter before replacing library', { timeout: 5000 }, async () => {
  resetSpy();
  spy.ownershipEvents = [];
  spy.coreRequest = async (method) => {
    spy.ownershipEvents?.push(`core:${method}`);
    return { data: {} };
  };
  const owner = await installFreshOwner('tts-stop-before-replace');
  try {
    await owner.start();
    const internal = owner as unknown as {
      withLibraryReplacement: (
        work: (confirm: () => Promise<void>, current: () => boolean) => Promise<{ data: JsonObject }>,
        originalLibraryIsSafe: () => boolean,
      ) => Promise<{ data: JsonObject }>;
    };
    await internal.withLibraryReplacement(async () => {
      spy.ownershipEvents?.push('replace-work');
      return { data: {} };
    }, () => true);
    const stopIdx = spy.ownershipEvents.indexOf('tts-stop');
    const deactivateIdx = spy.ownershipEvents.indexOf('tts-deactivate');
    const workIdx = spy.ownershipEvents.indexOf('replace-work');
    assert.ok(stopIdx >= 0, `expected tts-stop in ${JSON.stringify(spy.ownershipEvents)}`);
    assert.ok(deactivateIdx > stopIdx, `expected tts-deactivate after tts-stop in ${JSON.stringify(spy.ownershipEvents)}`);
    assert.ok(workIdx > deactivateIdx, `expected replace-work after tts stop/deactivate in ${JSON.stringify(spy.ownershipEvents)}`);
  } finally {
    await owner.close();
  }
});
