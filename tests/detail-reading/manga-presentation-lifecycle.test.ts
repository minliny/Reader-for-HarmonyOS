import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
  },
  suffixes: {
    '/ReaderHostRegistry': `
      export class ReaderHostRegistry {
        constructor(ctx) { this.ctx = ctx; }
        attachAbilityContext(ctx) { this.ctx = ctx; }
        getContext() { return this.ctx; }
        setResponseAssetBridge() {}
        localBooks = {};
      }
    `,
    '/ReaderCoreGateway': 'export class ReaderCoreGateway { async loadDownloadShelf() { return []; } }',
    '/BookAcquisitionCoordinator': 'export class BookAcquisitionCoordinator { close() {} visibilityChanged() {} }',
    '/ReadingEntryPreparation': 'export class ReadingEntryPreparation { close() {} setForeground() {} releaseOptionalMemory() {} captureMangaImageContentValidity() { return () => true; } }',
    '/ReadingEntryHandoff': 'export function releaseReadingEntryMemory() {}',
    '/ReaderRuntimeImageResources': `
      export class ReaderRuntimeImageResources {
        storage = { close() {}, maintainMangaStorage: async () => {} };
        attachAbilityContext() {}
        waitForIdle() { return Promise.resolve(); }
        retireAllDisplaySessions() {}
        retireInvalidDisplaySessions() {}
        trimVerifiedImageFacts() {}
      }
    `,
    '/HarmonySystemTtsHost': 'export class HarmonySystemTtsHost {}',
    '/HarmonyHttpTtsHost': 'export class HarmonyHttpTtsHost {}',
    '/HarmonyTtsHostRouter': 'export class HarmonyTtsHostRouter { attachAbilityContext() {} close() { return Promise.resolve(); } }',
    '/HarmonyTtsMediaSession': 'export class HarmonyTtsMediaSession {}',
    '/HarmonyTtsBackgroundSession': 'export class HarmonyTtsBackgroundSession {}',
    '/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {}, releaseAllDisplayFiles() {} }; }',
    '/CookieSessionStore': 'export class CookieSessionStore { static instance = { flushPendingPersist: async () => {} }; }',
    '/ReaderAppearanceStore': 'export class ReaderAppearanceStore { flush() { return Promise.resolve(); } }',
    '/ReaderAppearancePreferences': 'export class ReaderAppearancePreferences { static clearForContext() {} }',
    '/SharedDownloadStorageGateway': 'export {}',
    '/ReadingDownloadServices': 'export function createReadingDownloadServices() { return {}; }',
    '/ReadingSessionProgressOwner': 'export function flushReadingSessionProgress() { return Promise.resolve(); } export function freezeReadingSessionProgress() {}',
    '/ReaderMangaProbeRegistry': 'export class ReaderMangaProbeRegistry { network = undefined; bindReadingBody() {} }',
    '/ReaderRuntimeDownloadsBridge': 'export class ReaderRuntimeDownloadsBridge { getDownloadStorageGateway() { return {}; } currentStorageGateway() { return undefined; } closeCoordinator() { return Promise.resolve(); } waitForDownloadStorageIdle() { return Promise.resolve(); } }',
    '/ReaderRuntimeDirectRequest': 'export class ReaderRuntimeDirectExecutor {}',
    '/ReaderRuntimeStartup': 'export async function startReaderCoreRuntime() { return { capabilities: [], legacySnapshotRecovery: "none", runtime: { request: async () => ({ data: {} }), close() {} } }; }',
    '/ReaderBackgroundTaskCoordinator': 'export class ReaderBackgroundTaskCoordinator { drain() { return Promise.resolve([]); } }',
    '/ReaderBackgroundTasks': 'export class ReaderBackgroundTasks { stop() { return Promise.resolve(); } start() {} }',
    '/ReadingRecordGateway': 'export class ReadingRecordSuccessorHandoff {}',
    '/MangaSession': `
      export class MangaChapterPreparationCoordinator {
        static forRuntime() { return { close: async () => {}, networkChanged() {}, trimOptionalAdjacentPreparation() {} }; }
      }
      export class MangaRetainedTileCache {
        static setMemoryBudget() {}
        static trimUnprotectedAll() {}
      }
    `,
    '/HttpExecuteHost': 'export class HttpExecuteHost { static instance = { clearRuntimeState() {} }; }',
  },
});

const { MangaBookPresentation } = await import('../../entry/src/main/ets/common/MangaBookPresentation.ts');
const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

function makeTileImage(width: number, height: number) {
  return {
    fileUri: `file:///tile-${Math.random()}.png`,
    width,
    height,
    intrinsicWidth: width,
    intrinsicHeight: height,
    regionY: 0,
    pixelMap: undefined,
    revision: 'r1',
  };
}

test('MangaBookPresentation.resetForOwner clears matching owner state, bumps revision, and ignores unrelated owners', () => {
  const owner1 = {};
  const owner2 = {};

  MangaBookPresentation.useOwner(owner1);
  const admitted = MangaBookPresentation.admitProgress('src1', 'book1', {
    location: {
      kind: 'manga',
      chapter: { sourceId: 'src1', bookId: 'book1', chapterId: 'ch1', chapterUrl: 'https://example/1' },
      manifestVersion: 'v1',
      pageId: 'p1',
      pageOrdinalFallback: 3,
      x: 0,
      y: 0,
      progressRevision: 7,
    },
    token: { epoch: 2, revision: 7 },
  });
  assert.equal(admitted, true);
  assert.equal(MangaBookPresentation.outcome('src1', 'book1'), 'confirmed-position');
  assert.equal(MangaBookPresentation.get('src1', 'book1')?.pageOrdinal, 3);

  const revBeforeWrongOwner = MangaBookPresentation.revision;
  MangaBookPresentation.resetForOwner(owner2);
  assert.equal(MangaBookPresentation.revision, revBeforeWrongOwner);
  assert.equal(MangaBookPresentation.outcome('src1', 'book1'), 'confirmed-position');
  assert.equal(MangaBookPresentation.get('src1', 'book1')?.pageOrdinal, 3);

  MangaBookPresentation.resetForOwner(owner1);
  assert.equal(MangaBookPresentation.revision, revBeforeWrongOwner + 1);
  assert.equal(MangaBookPresentation.outcome('src1', 'book1'), 'unknown');
  assert.equal(MangaBookPresentation.get('src1', 'book1'), undefined);

  // Re-attaching the same owner reference after resetForOwner must succeed because owner was cleared.
  const revAfterReset = MangaBookPresentation.revision;
  MangaBookPresentation.useOwner(owner1);
  assert.equal(MangaBookPresentation.revision, revAfterReset + 1);
  MangaBookPresentation.resetForOwner(owner1);
});

test('ReaderRuntimeOwner resets MangaBookPresentation on library activation cache reset and on closeRuntime', async () => {
  const owner = ReaderRuntimeOwner.install({ filesDir: '/tmp/manga-pres-test' } as never);
  try {
    assert.equal(ReaderRuntimeOwner.install({ filesDir: '/tmp/manga-pres-test' } as never), owner);
    assert.equal(ReaderRuntimeOwner.install({ filesDir: '/tmp/manga-pres-test', cacheDir: '   ' } as never), owner);
    MangaBookPresentation.useOwner(owner);
    assert.equal(MangaBookPresentation.admitProgress('s', 'b', {
      location: {
        kind: 'manga',
        chapter: { sourceId: 's', bookId: 'b', chapterId: 'c1', chapterUrl: 'https://example/c1' },
        manifestVersion: 'm1',
        pageId: 'p0',
        pageOrdinalFallback: 1,
        x: 0,
        y: 0,
        progressRevision: 2,
      },
      token: { epoch: 1, revision: 2 },
    }), true);
    assert.equal(MangaBookPresentation.outcome('s', 'b'), 'confirmed-position');

    const revBeforeActivationReset = MangaBookPresentation.revision;
    flushRegisteredLibraryCaches(undefined, owner);
    assert.ok(MangaBookPresentation.revision > revBeforeActivationReset);
    assert.equal(MangaBookPresentation.outcome('s', 'b'), 'unknown');
    assert.equal(MangaBookPresentation.get('s', 'b'), undefined);

    // Re-bind owner and verify closeRuntime() also resets MangaBookPresentation.
    MangaBookPresentation.useOwner(owner);
    MangaBookPresentation.beginHydration('s', 'b2');
    assert.equal(MangaBookPresentation.outcome('s', 'b2'), 'loading');
    const revBeforeClose = MangaBookPresentation.revision;
    await owner.close();
    assert.ok(MangaBookPresentation.revision > revBeforeClose);
    assert.equal(MangaBookPresentation.outcome('s', 'b2'), 'unknown');
  } finally {
    if (ReaderRuntimeOwner.isCurrent(owner)) {
      await owner.close();
    }
  }
});

test('MangaRetainedTileCache isolates memory budget limit per runtime scope', async () => {
  const realHooks = registerStrictHarmonyHooks({
    loadEts: true,
    resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
    specifiers: {
      ...READING_COMMON_SPECIFIERS,
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      '@ohos.util': STRICT_OHOS_UTIL_STUB,
      '@ohos.app.ability.common': 'export default {};',
    },
    suffixes: {
      '/ReaderRuntimePort': 'export function isCurrentRuntimeRequestPort() { return true; }',
      '/ReaderLibraryActivationRegistry': 'export function registerLibraryActivationCacheReset() { return () => {}; }',
      '/ReadingEntryHandoff': 'export function readingEntryPreparationsOf() { return undefined; }',
      '/ReadingGatewayRuntime': 'export function readingImageResourcesOf() { return {}; }',
    },
  });
  const { MangaRetainedTileCache } = await import('../../entry/src/main/ets/features/manga/application/MangaSession.ts?real=1');
  realHooks.deregister();

  const rtA = {};
  const rtB = {};
  const rtPre = {};
  const releasedA: string[] = [];
  const releasedB: string[] = [];
  const releasedPre: string[] = [];

  const cacheA = new MangaRetainedTileCache(tile => { releasedA.push(`${tile.ordinal}:${tile.tileIndex}`); }, rtA);
  const cacheB = new MangaRetainedTileCache(tile => { releasedB.push(`${tile.ordinal}:${tile.tileIndex}`); }, rtB);

  for (let i = 0; i < 24; i += 1) {
    cacheA.keep(`a:${i}`, { ordinal: i, tileIndex: 0, image: makeTileImage(10, 10) });
    cacheB.keep(`b:${i}`, { ordinal: i, tileIndex: 0, image: makeTileImage(10, 10) });
  }
  assert.equal(releasedA.length, 0);
  assert.equal(releasedB.length, 0);

  // Critical budget on rtA trims rtA to 64 / 4 = 16 tiles, leaving rtB untouched at limit = 1 (64 tiles).
  MangaRetainedTileCache.setMemoryBudget('critical', rtA);
  assert.equal(releasedA.length, 8);
  assert.equal(releasedB.length, 0);

  // Subsequent keep() on rtB must still retain > 16 tiles without inheriting rtA's critical limit.
  for (let i = 24; i < 30; i += 1) {
    cacheB.keep(`b:${i}`, { ordinal: i, tileIndex: 0, image: makeTileImage(10, 10) });
  }
  assert.equal(releasedB.length, 0);

  // Budget set before cache construction on rtPre must be preserved when cachePre is created.
  MangaRetainedTileCache.setMemoryBudget('critical', rtPre);
  const cachePre = new MangaRetainedTileCache(tile => { releasedPre.push(`${tile.ordinal}:${tile.tileIndex}`); }, rtPre);
  for (let i = 0; i < 20; i += 1) {
    cachePre.keep(`p:${i}`, { ordinal: i, tileIndex: 0, image: makeTileImage(10, 10) });
  }
  assert.equal(releasedPre.length, 4);
});
