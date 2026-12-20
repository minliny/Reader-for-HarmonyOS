import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { MANGA_ACTIVE_TILE_BYTES, MANGA_MAX_TILE_BYTES } from '../../entry/src/main/ets/common/reading/MangaTileGeometry.ts';
import type { MangaPreparedEntry } from '../../entry/src/main/ets/common/MangaContracts.ts';
import { resolveMangaVisibleTileWindow } from '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts';
import type { ReaderCoreAssetBridge, ReaderCoreHostRequestEvent } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type SourceFixture = { width: number; height: number; frames: number; sizeReady: Promise<void>;
  mimeType?: string; scaleDelta?: number; nativeSizeDelta?: number; rowPaddingAfterScale?: number };
const platform = globalThis as typeof globalThis & {
  readerBodyFixture: SourceFixture;
  readerBodySources: number;
  readerBodyOnSource?: () => void;
  readerBodyPixelMaps: number;
  readerBodyDecodeRequests?: Array<{ desiredSize: { width: number; height: number }; desiredRegion: { y: number; size: { width: number; height: number } } }>;
  readerBodyDigestGate?: (digest: string) => Promise<void>;
  readerMangaBytes?: (params: { chapter: { chapterId: string } }) => Uint8Array | Promise<Uint8Array>;
  readerFreeImageBytes?: number;
};
const imageModule = `
  export const image = {
    PixelMapFormat: { RGBA_8888: 3 }, DecodingDynamicRange: { SDR: 1 }, CropAndScaleStrategy: { CROP_FIRST: 0 },
    createImagePacker() {
      return { async packToFile(_pixel, fd) { await fd.write(Uint8Array.of(137, 80, 78, 71, 99)); }, async release() {} };
    },
    createImageSource() {
      globalThis.readerBodySources++;
      globalThis.readerBodyOnSource?.();
      const { width, height, frames, sizeReady, mimeType = 'image/png', scaleDelta = 0, nativeSizeDelta = 0,
        rowPaddingAfterScale = 0 } = globalThis.readerBodyFixture;
      const info = { size: { width, height }, mimeType };
      return {
        async getImageInfo() { await sizeReady; return info; },
        async getFrameCount() { return frames; },
        async createPixelMap(options) {
          globalThis.readerBodyPixelMaps++;
          globalThis.readerBodyDecodeRequests?.push(options);
          const target = options?.desiredSize ?? options?.desiredRegion?.size ?? info.size;
          let size = { width: target.width + nativeSizeDelta, height: target.height };
          let rowPadding = 0;
          return { async getImageInfo() { return { ...info, size, pixelFormat: 3 }; },
            async scale(x, y) {
              size = { width: Math.round(size.width * x) + scaleDelta, height: Math.round(size.height * y) + scaleDelta };
              rowPadding = rowPaddingAfterScale;
            },
            getBytesNumberPerRow() { return size.width * 4 + rowPadding; },
            getPixelBytesNumber() { return (size.width * 4 + rowPadding) * size.height; }, async release() {} };
        },
        async release() {},
      };
    },
  };
`;
const portModules = new Map<string, string>([
  ['@kit.ImageKit', imageModule],
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['@ohos.util', STRICT_OHOS_UTIL_STUB.replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },')],
  ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__readerBodyFsHooks' })],
  ['@ohos.security.cryptoFramework', `import { createHash } from 'node:crypto';
    export default { createMd: () => { const hash = createHash('sha256'); return { update: ({ data }) => hash.update(data),
      async digest() {
      const data = hash.digest();
      await globalThis.readerBodyDigestGate?.(data.toString('hex'));
      return { data };
    } }; } };`],
  ['@kit.RemoteCommunicationKit', STRICT_EMPTY_RCP_STUB],
  ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB.replace('export default {', `export default {
    async readEpubEntryAsync(_archive, entry) { return new globalThis.TextEncoder().encode(entry); },`)],
  ['@ohos.file.statvfs', 'export default { getFreeSize: async () => globalThis.readerFreeImageBytes ?? 2 * 1024 ** 3 };'],
  ['../platform/reading-resources/MangaImagePlatform', `export class MangaImageTransferHost {
    static instance = { async prepare(params) { return globalThis.readerMangaBytes(params); } };
  }`],
]);
const hooks = registerStrictHarmonyHooks({
  specifiers: portModules,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});
const { ReadingBodyImageHost, ReadingImagePresentationPolicyError } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingBodyImageHost.ts');
const { ReadingImageDiskCache, bindMangaAtomicPayloadReader } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
const { ReaderRuntimeImageResources } = await import('../../entry/src/main/ets/app/ReaderRuntimeImageResources.ts');
const { MangaSessionController } = await import('../../entry/src/main/ets/features/manga/application/MangaSession.ts');
// The deferred-buffer tests use a fixture that preserves the exact input buffer.
// Load the real transfer host for the admission test's Core asset round trip.
portModules.delete('../platform/reading-resources/MangaImagePlatform');
const { MangaImageTransferHost } = await import('../../entry/src/main/ets/platform/reading-resources/MangaImagePlatform.ts');
const { ReaderRuntimeImageResources: RuntimeWithTransfer }: {
  ReaderRuntimeImageResources: typeof ReaderRuntimeImageResources;
} = await import(new URL('../../entry/src/main/ets/app/ReaderRuntimeImageResources.ts?real-transfer', import.meta.url).href);
hooks.deregister();
let readAtomic: Parameters<typeof bindMangaAtomicPayloadReader>[0] = async path => readFile(path);
bindMangaAtomicPayloadReader((...args) => readAtomic(...args));

test('body illustration validation holds no more than two native decode sources at once', async () => {
  let release = (): void => {};
  platform.readerBodyFixture = { width: 64, height: 64, frames: 1,
    sizeReady: new Promise<void>(resolve => { release = resolve; }) };
  platform.readerBodySources = 0;
  platform.readerBodyPixelMaps = 0;
  const host = new ReadingBodyImageHost();
  const requests = [1, 2, 3].map(value => host.validateBytes(Uint8Array.of(value)));
  try {
    await setImmediate();
    assert.equal(platform.readerBodySources, 2);
    assert.equal(platform.readerBodyPixelMaps, 0);
  } finally {
    release();
    await Promise.all(requests);
  }
  assert.equal(platform.readerBodySources, 3);
  assert.equal(platform.readerBodyPixelMaps, 3);
});

test('body illustration validation rejects oversized working surfaces and animated frames before pixel decode', async () => {
  const host = new ReadingBodyImageHost();
  const bytes = Uint8Array.of(1);
  platform.readerBodyPixelMaps = 0;
  platform.readerBodyFixture = { width: 4096, height: 4096, frames: 1, sizeReady: Promise.resolve() };
  await assert.rejects(host.validateBytes(bytes), error =>
    error instanceof ReadingImagePresentationPolicyError && error.message === 'READING_IMAGE_DECODE_WORKING_BUDGET');
  platform.readerBodyFixture = { width: 64, height: 64, frames: 2, sizeReady: Promise.resolve() };
  await assert.rejects(host.validateBytes(bytes), error =>
    error instanceof ReadingImagePresentationPolicyError && error.message === 'READING_IMAGE_FRAME_COUNT_INVALID');
  assert.equal(platform.readerBodyPixelMaps, 0);
});

test('a full-frame manga decode over the working-set limit is rejected before PixelMap allocation', async () => {
  const host = new ReadingBodyImageHost();
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'png', encodedWidth: 4096, encodedHeight: 16384, allocationClass: 'fullFrame' },
  }));
  platform.readerBodyPixelMaps = 0;
  platform.readerBodyFixture = { width: 4096, height: 16384, frames: 1, sizeReady: Promise.resolve() };
  await assert.rejects(host.validateBytes(Uint8Array.of(1, 2, 3), undefined, 0.67), /MANGA_REGION_MEMORY_BUDGET/);
  assert.equal(platform.readerBodyPixelMaps, 0);
});

test('foreground manga resolution changes preserve the exact source crop and use distinct cached display leases', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'reader-adaptive-manga-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const host = new ReadingBodyImageHost();
  host.configureDisplayCache(join(parent, 'cache'));
  host.configureMangaDisplayCache(parent, { reserveExternalWrite: async () => ({ release() {} }),
    recordMangaDisplayPublication: () => {} } as never);
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'png', encodedWidth: 1024, encodedHeight: 64000, allocationClass: 'scanline' },
  }));
  platform.readerBodyFixture = { width: 1024, height: 64000, frames: 1, sizeReady: Promise.resolve() };
  const native = platform.readerBodyDecodeRequests = [];
  t.after(() => { platform.readerBodyDecodeRequests = undefined; });
  const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);
  const owner = { sourceId: 'sample', bookId: 'book', chapterId: 'chapter', contentVersion: 'v1' };
  const low = await host.loadMangaBytes(bytes, owner, undefined, 0.9, false, 'foreground', undefined, { width: 48 });
  const high = await host.loadMangaBytes(bytes, owner, undefined, 0.9, false, 'foreground', undefined, { width: 96 });
  assert.deepEqual(native.map(request => request.desiredRegion), [
    { x: 0, y: 57344, size: { width: 1024, height: 1024 } },
    { x: 0, y: 57344, size: { width: 1024, height: 1024 } },
  ]);
  assert.deepEqual(native.map(request => request.desiredSize), [{ width: 48, height: 48 }, { width: 96, height: 96 }]);
  assert.equal(low.regionY, high.regionY);
  assert.notEqual(low.fileUri, high.fileUri);
  assert.equal((await host.loadMangaBytes(bytes, owner, undefined, 0.9, false, 'foreground', undefined, { width: 48 })).fileUri, low.fileUri);
  assert.equal(native.length, 2);
  for (const image of [low, high, low]) host.release(image.fileUri);
});

test('WebP region scaling accepts one-pixel rounding and still enforces codec and byte limits', async t => {
  const parent = await mkdtemp(join(tmpdir(), 'reader-webp-manga-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const host = new ReadingBodyImageHost();
  host.configureDisplayCache(join(parent, 'cache'));
  host.configureMangaDisplayCache(parent, { reserveExternalWrite: async () => ({ release() {} }),
    recordMangaDisplayPublication: () => {} } as never);
  const fixture: SourceFixture = { width: 1024, height: 2048, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp' };
  platform.readerBodyFixture = fixture;
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: fixture.mimeType === 'image/webp' ? 'webp' : 'png',
      encodedWidth: fixture.width, encodedHeight: fixture.height, allocationClass: 'fullFrame' },
  }));
  const owner = { sourceId: 'sample', bookId: 'webp', chapterId: 'chapter', contentVersion: 'v1' };
  const load = (suffix: number, width: number) => host.loadMangaBytes(Uint8Array.of(0x52, suffix),
    owner, undefined, 0, false, 'foreground', undefined, { width });
  for (const delta of [-1, 1]) {
    fixture.scaleDelta = delta;
    const payload = await load(1 + delta, 603);
    assert.deepEqual([payload.width, payload.height], [603 + delta, 603 + delta]);
    host.release(payload.fileUri);
  }
  fixture.scaleDelta = 2;
  await assert.rejects(load(3, 603), /MANGA_REGION_TRANSFORM_MISMATCH/);
  fixture.scaleDelta = 1;
  fixture.rowPaddingAfterScale = 8;
  await assert.rejects(load(4, 1023), /MANGA_REGION_(?:MEMORY|PIXEL)_BUDGET/);
  fixture.mimeType = 'image/png';
  fixture.nativeSizeDelta = 1;
  await assert.rejects(load(5, 603), /MANGA_REGION_DECODE_MISMATCH/);
});

test('height-limited narrow strips decode at both source edges with distinct display keys', async t => {
  const { runtime, body } = await runtimeImages(t);
  const identity = mangaIdentity('narrow-strip');
  const bytes = Uint8Array.of(137, 80, 78, 71);
  await runtime.storage.storeResource(identity, bytes);
  const height = 1048577;
  platform.readerBodyFixture = { width: 1, height, frames: 1, sizeReady: Promise.resolve() };
  body.setMangaMetadataInspector(async (encoded, sha256) => ({
    bytes: encoded.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'png', encodedWidth: 1, encodedHeight: height, allocationClass: 'scanline' },
  }));
  const requested = platform.readerBodyDecodeRequests = [];
  t.after(() => { platform.readerBodyDecodeRequests = undefined; });
  const load = (position: number, heightLimit: number) =>
    runtime.loadReadingImage(identity.sourceId, identity.bookId, identity.chapterIndex, identity.contentVersion,
      identity.imageUrl, identity.baseUrl, false, () => true, identity.resourceRef, position, 'source-v1', false,
      identity.mangaDecodeRevision, undefined, { heightLimit });
  const top = await load(0, 2044), smaller = await load(0, 1024), bottom = await load(1, 2044);
  try {
    assert.deepEqual([top.height, smaller.height, bottom.height], [2044, 1024, 1]);
    assert.equal(top.intrinsicHeight, height);
    assert.notEqual(top.fileUri, smaller.fileUri);
    assert.deepEqual(requested.map(item => item.desiredRegion), [
      { x: 0, y: 0, size: { width: 1, height: 2048 } },
      { x: 0, y: 0, size: { width: 1, height: 2048 } },
      { x: 0, y: 1048576, size: { width: 1, height: 1 } },
    ]);
  } finally {
    for (const tile of [top, smaller, bottom]) body.release(tile.fileUri);
  }
});

test('persistent manga tiles survive lease release, hit on normalized regionY, and evict via removeMangaDerived', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'reader-manga-display-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const cache = join(parent, 'cache'), legacy = join(parent, 'reader-manga-display-v1');
  const host = new ReadingBodyImageHost();
  const owner = { sourceId: 'sample', bookId: 'book', chapterId: 'chapter', contentVersion: 'v1' };
  const storage = { reserveExternalWrite: async () => ({ release() {} }), recordMangaDisplayPublication: () => {} };
  host.configureDisplayCache(cache);
  host.configureMangaDisplayCache(parent, storage as never);
  host.setMangaMetadataInspector(async (bytes, sha256) => ({ bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'png', encodedWidth: 16, encodedHeight: 16, allocationClass: 'fullFrame' } }));
  platform.readerBodyFixture = { width: 16, height: 16, frames: 1, sizeReady: Promise.resolve() };
  platform.readerBodyPixelMaps = 0;
  const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);
  const fileHash = createHash('sha256').update(bytes).digest('hex');
  const key = createHash('sha256').update(JSON.stringify(['manga-display-v1', owner.sourceId, owner.bookId, owner.chapterId,
    owner.contentVersion, fileHash, 0, false])).digest('hex');
  const expectedTilePath = join(legacy, `reading-body-manga-${key}-16x16.png`);
  const expectedSidecarPath = join(legacy, `manga-display-${key}.json`);

  const tile = await host.loadMangaBytes(bytes, owner);
  assert.equal(tile.fileUri, `file://${expectedTilePath}`);
  const active = await host.mangaDisplayInventory();
  assert.deepEqual(
    active.slice().sort((a, b) => a.path.localeCompare(b.path)),
    [
      { path: expectedSidecarPath, owners: [owner], live: true },
      { path: expectedTilePath, owners: [owner], live: true },
    ].sort((a, b) => a.path.localeCompare(b.path)),
  );
  assert.equal(await host.removeMangaDerived(owner, active), false);
  assert.equal(host.retainMangaDisplay(tile), tile);
  host.release(tile.fileUri);
  assert.equal((await host.mangaDisplayInventory()).every(item => item.live), true);
  host.release(tile.fileUri);

  // Persistent tile and sidecar remain on disk after lease release; float-drifted position hits cache.
  const persistent = await host.mangaDisplayInventory();
  assert.equal(persistent.length, 2);
  assert.equal(persistent.every(item => !item.live), true);
  const hit = await host.loadMangaBytes(bytes, owner, undefined, 0.0001);
  assert.equal(hit.fileUri, tile.fileUri);
  assert.equal(platform.readerBodyPixelMaps, 1);
  host.release(hit.fileUri);

  assert.equal(await host.removeMangaDerived(owner, await host.mangaDisplayInventory()), true);
  assert.deepEqual(await host.mangaDisplayInventory(), []);
  await assert.rejects(readFile(expectedTilePath), { code: 'ENOENT' });
  await assert.rejects(readFile(expectedSidecarPath), { code: 'ENOENT' });

  // Orphan non-live manga tiles without valid sidecars and corrupt sidecars are cleaned up.
  await mkdir(legacy, { recursive: true });
  const orphanTile = join(legacy, `reading-body-manga-${'a'.repeat(64)}-16x16.png`);
  const corruptSidecar = join(legacy, `manga-display-${'b'.repeat(64)}.json`);
  await writeFile(orphanTile, bytes);
  await writeFile(corruptSidecar, '{corrupt');
  assert.equal(await host.clearOrphanMangaDisplay(), 2);
  assert.deepEqual(await host.mangaDisplayInventory(), []);

  // A qualified legacy sidecar remains readable without re-decoding.
  const payload = { fileUri: `file://${expectedTilePath}`, width: 16, height: 16, intrinsicWidth: 16, intrinsicHeight: 16, revision: 'legacy' };
  await writeFile(expectedTilePath, bytes);
  await writeFile(expectedSidecarPath, JSON.stringify({ format: 1, key, owner, payload, fileHash, fileBytes: bytes.length }));
  const reopened = await host.loadMangaBytes(bytes, owner);
  assert.equal(reopened.fileUri, payload.fileUri);
  assert.equal(platform.readerBodyPixelMaps, 1);
  host.release(reopened.fileUri);
  assert.deepEqual(new Uint8Array(await readFile(expectedTilePath)), bytes);
});

async function runtimeImages(t: import('node:test').TestContext, storageTail: Promise<void> | (() => Promise<void>) = Promise.resolve(),
  requestFixture?: (method: string, params?: Record<string, unknown>) => Record<string, unknown> | Promise<Record<string, unknown>>,
  ImageResources: typeof ReaderRuntimeImageResources = ReaderRuntimeImageResources) {
  const root = await mkdtemp(join(tmpdir(), 'reader-runtime-images-'));
  const body = ReadingBodyImageHost.instance;
  t.after(async () => {
    body.releaseAllDisplayFiles();
    body.setMangaMetadataInspector(undefined);
    await rm(root, { recursive: true, force: true });
  });
  platform.readerBodyFixture = { width: 16, height: 16, frames: 1, sizeReady: Promise.resolve() };
  body.setMangaMetadataInspector(async (bytes, sha256) => ({ bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'png', encodedWidth: 16, encodedHeight: 16, allocationClass: 'fullFrame' } }));
  const runtime = new ImageResources({ filesDir: root, cacheDir: root } as never, {
    request: async (method: string, params?: Record<string, unknown>) => {
      if (method === 'manga.cache.eviction.pending') return { data: { grants: [] } };
      if (method === 'manga.cache.classify') return { data: { status: 'cache' } };
      if (method === 'manga.cache.classifyBatch') return { data: { results: (params?.versions as unknown[]).map(() => ({ status: 'cache' })) } };
      if (method === 'source.imageRequest') return { data: { request: params } };
      if (requestFixture !== undefined) return { requestId: 1, data: await requestFixture(method, params) };
      throw new Error(`unexpected method ${method}`);
    },
    fetchImageBytes: async () => Uint8Array.of(137, 80, 78, 71),
    captureMangaContentValidity: () => () => true,
    retired: () => false,
    downloadStorage: () => ({ waitForActiveMutation: typeof storageTail === 'function' ? storageTail : () => storageTail }),
  } as never, { readingSamplingEnabled: () => false } as never);
  readAtomic = async path => readFile(path);
  return { root, runtime, body };
}

const mangaIdentity = (name: string) => ({
  sourceId: 'source', bookId: 'book', chapterId: name, baseUrl: name, chapterIndex: 0,
  contentVersion: 'v1', imageUrl: 'https://fixture.invalid/tile.png', mangaDecodeRevision: 'identity-v1',
  resourceRef: 'manga:mp1:' + '1'.repeat(64),
});

function visibleManga(runtime: InstanceType<typeof ReaderRuntimeImageResources>, name: string, network: boolean) {
  const row = mangaIdentity(name);
  return runtime.loadReadingImage(row.sourceId, row.bookId, row.chapterIndex, row.contentVersion, row.imageUrl, row.baseUrl,
    network, () => true, row.resourceRef, 0, 'source-v1', false, row.mangaDecodeRevision);
}

test('rounded WebP output passes the session window while native-resolution demand still hits the budget limit', async t => {
  const { runtime, body } = await runtimeImages(t);
  const page = mangaIdentity('webp-window');
  await runtime.storage.storeResource(page, Uint8Array.of(0x52, 0x49, 0x46, 0x46));
  platform.readerBodyFixture = { width: 1024, height: 4096, frames: 1, sizeReady: Promise.resolve(),
    mimeType: 'image/webp', scaleDelta: 1 };
  body.setMangaMetadataInspector(async (encoded, sha256) => ({
    bytes: encoded.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'webp', encodedWidth: 1024, encodedHeight: 4096, allocationClass: 'fullFrame' },
  }));
  const entry: MangaPreparedEntry = {
    chapter: {
      chapterIndex: page.chapterIndex, chapterTitle: 'WebP viewport', cached: true, pageStart: 0, totalPages: 1,
      manifest: { chapter: { sourceId: page.sourceId, bookId: page.bookId, chapterId: page.chapterId },
        sourceRuleVersion: 'source-v1', manifestVersion: page.contentVersion, decodeRevision: 'identity-v1',
        pages: [{ pageId: 'page', ordinal: 0, resourceRef: page.resourceRef }] },
      resources: [{ resourceRef: page.resourceRef, request: { url: page.imageUrl } }],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false,
  };
  const controller = new MangaSessionController({
    request: async () => assert.fail('fixture uses a prepared chapter and stored original bytes'),
    imageResources: runtime,
  });
  try {
    await controller.openPrepared(entry, true);
    const window = resolveMangaVisibleTileWindow({
      geometryWidth: 1024, geometryHeight: 4096, tileHeight: 1024, viewportWidth: 390, viewportHeight: 800,
      fit: false, zoom: 3, firstVisibleRegion: 0, lastVisibleRegion: 3, budgetBytes: controller.viewportTileBudget(),
    });
    assert.ok(window.decodeWidth);
    const native = window.tileIndexes.map(tileIndex => ({ ordinal: 0, tileIndex }));
    await assert.rejects(() => controller.setTileWindow(native), /MANGA_TILE_WINDOW_BUDGET/);
    const scaled = native.map(item => ({ ...item, decodeWidth: window.decodeWidth, decodeHeightLimit: window.decodeHeightLimit }));
    controller.setNativeViewportTiles(scaled);
    await controller.setTileWindow(scaled);
    let decodedBytes = 0;
    for (const { tileIndex } of scaled) {
      const tile = controller.tile(0, tileIndex);
      assert.ok(tile?.image, `tile ${tileIndex} not displayed: ${tile?.error}`);
      assert.equal(tile.image.width, window.decodeWidth + 1);
      assert.equal(tile.image.regionY, tileIndex * 1024);
      const bytes = tile.image.width * tile.image.height * 4;
      assert.ok(bytes <= MANGA_MAX_TILE_BYTES);
      decodedBytes += bytes;
    }
    assert.ok(decodedBytes <= controller.viewportTileBudget());
    assert.ok(decodedBytes + MANGA_MAX_TILE_BYTES <= MANGA_ACTIVE_TILE_BYTES);
  } finally {
    await controller.close();
  }
});

test('all 40 visible strips reach the decoder through the real bounded Runtime lane', async t => {
  const { runtime, body } = await runtimeImages(t);
  const page = mangaIdentity('forty-tile-view');
  const bytes = Uint8Array.of(137, 80, 78, 71);
  await runtime.storage.storeResource(page, bytes);
  platform.readerBodyFixture = { width: 1024, height: 40960, frames: 1, sizeReady: Promise.resolve() };
  body.setMangaMetadataInspector(async (encoded, sha256) => ({
    bytes: encoded.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'png', encodedWidth: 1024, encodedHeight: 40960, allocationClass: 'scanline' },
  }));
  const entry: MangaPreparedEntry = {
    chapter: {
      chapterIndex: page.chapterIndex, chapterTitle: '测试长图', cached: true, pageStart: 0, totalPages: 1,
      manifest: { chapter: { sourceId: page.sourceId, bookId: page.bookId, chapterId: page.chapterId },
        sourceRuleVersion: 'source-v1', manifestVersion: page.contentVersion, decodeRevision: 'identity-v1',
        pages: [{ pageId: 'page', ordinal: 0, resourceRef: page.resourceRef }] },
      resources: [{ resourceRef: page.resourceRef, request: { url: page.imageUrl } }],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false,
  };
  const controller = new MangaSessionController({
    request: async () => assert.fail('fixture uses a prepared chapter and stored original bytes'),
    imageResources: runtime,
  });
  try {
    await controller.openPrepared(entry, true);
    assert.deepEqual(controller.pageGeometry(0), { width: 1024, height: 40960, tileHeight: 1024 });
    const window = resolveMangaVisibleTileWindow({
      geometryWidth: 1024, geometryHeight: 40960, tileHeight: 1024, viewportWidth: 390, viewportHeight: 800,
      fit: true, zoom: 1, firstVisibleRegion: 0, lastVisibleRegion: 39, budgetBytes: controller.viewportTileBudget(),
    });
    const wanted = window.tileIndexes.map(tileIndex => ({ ordinal: 0, tileIndex, decodeWidth: window.decodeWidth }));
    controller.setNativeViewportTiles(wanted);
    await controller.setTileWindow(wanted);
    assert.equal(wanted.length, 40);
    let bytesDisplayed = 0;
    for (const { tileIndex } of wanted) {
      const tile = controller.tile(0, tileIndex);
      assert.ok(tile?.image, `tile ${tileIndex} not displayed: ${tile?.error}`);
      assert.equal(tile.image.regionY, tileIndex * 1024);
      assert.equal(tile.image.width, window.decodeWidth);
      bytesDisplayed += tile.image.width * tile.image.height * 4;
    }
    assert.ok(bytesDisplayed <= controller.viewportTileBudget());

    const decodeGate = Promise.withResolvers<void>();
    platform.readerBodyFixture.sizeReady = decodeGate.promise;
    const resized = wanted.map(item => ({ ...item, decodeWidth: 64 }));
    const oldDecodeStarted = Promise.withResolvers<void>();
    platform.readerBodyOnSource = oldDecodeStarted.resolve;
    controller.setNativeViewportTiles(resized);
    const oldWindow = controller.setTileWindow(resized);
    let latestWindow: Promise<void> | undefined;
    try {
      const entered = await Promise.race([oldDecodeStarted.promise.then(() => true), oldWindow.then(() => false)]);
      assert.ok(entered, 'the old viewport must have entered decode');
      for (const { tileIndex } of resized) {
        assert.equal(controller.tile(0, tileIndex)?.image?.width, window.decodeWidth,
          `tile ${tileIndex} must keep displaying old resolution while replacement decode is pending`);
      }
      const latest = resized.slice(-2).map(item => ({ ...item, decodeWidth: 96 }));
      controller.setNativeViewportTiles(latest);
      latestWindow = controller.setTileWindow(latest);
      for (const { tileIndex } of latest) {
        assert.equal(controller.tile(0, tileIndex)?.image?.width, window.decodeWidth,
          `tile ${tileIndex} must keep old resolution until the newest decode completes`);
      }
    } finally {
      platform.readerBodyOnSource = undefined;
      decodeGate.resolve();
      await Promise.all([oldWindow, latestWindow]);
    }
    for (const { tileIndex } of resized.slice(0, -2)) assert.equal(controller.tile(0, tileIndex), undefined);
    for (const { tileIndex } of resized.slice(-2)) assert.equal(controller.tile(0, tileIndex)?.image?.width, 96);

    // 1. All tiles hitting `retained` synchronously in setTileWindow must still emit onChange.
    let changeCount = 0;
    controller.onChange = () => { changeCount += 1; };
    const restored = resized.slice(-2).map(item => ({ ...item, decodeWidth: window.decodeWidth }));
    controller.setNativeViewportTiles(restored);
    await controller.setTileWindow(restored);
    assert.ok(changeCount > 0, 'retained-only synchronous swap must notify UI via onChange');
    for (const { tileIndex } of restored) assert.equal(controller.tile(0, tileIndex)?.image?.width, window.decodeWidth);

    // 2. Failed replacement decode keeps the old painted tile intact and clears inflight so retry works.
    const failed = restored.map(item => ({ ...item, decodeWidth: 128 }));
    const failGate = Promise.withResolvers<void>();
    const failStarted = Promise.withResolvers<void>();
    platform.readerBodyFixture.sizeReady = failGate.promise;
    platform.readerBodyOnSource = failStarted.resolve;
    controller.setNativeViewportTiles(failed);
    const failWindow = controller.setTileWindow(failed);
    await failStarted.promise;
    platform.readerBodyOnSource = undefined;
    failGate.reject(new Error('DECODE_FAIL'));
    await failWindow;
    for (const { tileIndex } of failed) {
      assert.equal(controller.tile(0, tileIndex)?.image?.width, window.decodeWidth);
      assert.equal(controller.tile(0, tileIndex)?.error, undefined);
    }
    platform.readerBodyFixture.sizeReady = Promise.resolve();
    await controller.setTileWindow(failed);
    for (const { tileIndex } of failed) assert.equal(controller.tile(0, tileIndex)?.image?.width, 128);

    // 3. Forced retryTile cancels an in-flight replacement decode so it cannot overwrite the retry result.
    const retryTarget = [{ ordinal: 0, tileIndex: 39, decodeWidth: 144 }];
    const staleGate = Promise.withResolvers<void>();
    const staleStarted = Promise.withResolvers<void>();
    platform.readerBodyFixture.sizeReady = staleGate.promise;
    platform.readerBodyOnSource = staleStarted.resolve;
    controller.setNativeViewportTiles(retryTarget);
    const staleWindow = controller.setTileWindow(retryTarget);
    let retryPromise: Promise<void> | undefined;
    try {
      await staleStarted.promise;
      platform.readerBodyOnSource = undefined;
      platform.readerBodyFixture.sizeReady = Promise.resolve();
      // Start retryTile without awaiting before releasing staleGate so the bounded decode lane cannot deadlock.
      retryPromise = controller.retryTile(0, 39, true);
    } finally {
      platform.readerBodyOnSource = undefined;
      staleGate.resolve();
      await Promise.all([retryPromise, staleWindow]);
    }
    assert.equal(controller.tile(0, 39)?.image?.width, 128, 'stale inflight decode must not overwrite forced retryTile');

  } finally { await controller.close(); }
});

test('a deferred visible manga write preserves the original committed and sealed by a concurrent download', async t => {
  const deferred = Promise.withResolvers<void>();
  const writing = Promise.withResolvers<void>();
  let waits = 0;
  const { runtime, body } = await runtimeImages(t, () => {
    if (++waits !== 1) return Promise.resolve();
    writing.resolve();
    return deferred.promise;
  });
  const name = 'sealed-race';
  const identity = mangaIdentity(name);
  const downloaded = Uint8Array.of(137, 80, 78, 71, 1);
  const visible = Uint8Array.of(137, 80, 78, 71, 2);
  let fetches = 0;
  platform.readerMangaBytes = () => (fetches++ === 0 ? visible : downloaded);
  try {
    const display = await visibleManga(runtime, name, true);
    body.release(display.fileUri);
    await writing.promise;
    assert.equal(await runtime.storage.loadResource(identity), undefined);
    await runtime.prefetchReadingImage(identity, undefined, 'source-v1');
    assert.equal(fetches, 2, 'both requests fetched after missing the same original');
    await runtime.markOfflineImageChapterComplete(identity, [identity]);
    assert.equal(await runtime.isOfflineImageChapterComplete(identity, true), true);
    deferred.resolve();
    await runtime.waitForIdle();
    assert.deepEqual(await runtime.storage.loadResource(identity), Buffer.from(downloaded));
    assert.equal(await runtime.isOfflineImageChapterComplete(identity, true), true);
  } finally {
    deferred.resolve();
    await runtime.waitForIdle();
    platform.readerMangaBytes = undefined;
  }
});

test('an accepted manga download starts after at most four chapter fills', { timeout: 5000 }, async t => {
  const { runtime } = await runtimeImages(t);
  const firstStarted = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const entered: string[] = [];
  platform.readerMangaBytes = async ({ chapter: { chapterId } }) => {
    entered.push(chapterId);
    if (chapterId === 'blocker') { firstStarted.resolve(); await releaseFirst.promise; }
    return Uint8Array.of(137, 80, 78, 71);
  };
  const prefetch = (name: string, priority: 'chapter' | 'download') =>
    runtime.prefetchReadingImage(mangaIdentity(name), undefined, 'source-v1', true, priority);
  const work = [prefetch('blocker', 'chapter')];
  try {
    await firstStarted.promise;
    const chapters = Array.from({ length: 7 }, (_, index) => `chapter-${index}`);
    work.push(prefetch('explicit-download', 'download'), ...chapters.map(name => prefetch(name, 'chapter')));
    releaseFirst.resolve();
    await Promise.all(work);
    assert.deepEqual(entered, ['blocker', ...chapters.slice(0, 4), 'explicit-download', ...chapters.slice(4)]);
  } finally {
    releaseFirst.resolve();
    await Promise.allSettled(work);
    platform.readerMangaBytes = undefined;
  }
});

test('visible manga skips original writes beyond the deferred byte budget and admits again after drain', async t => {
  const maintenance = Promise.withResolvers<void>();
  const { runtime, body } = await runtimeImages(t, maintenance.promise);
  let sourceByte = 0;
  let wholeBufferCopies = 0;
  platform.readerMangaBytes = () => {
    const bytes = new Uint8Array(12 * 1024 * 1024);
    bytes.set([137, 80, 78, 71, ++sourceByte]);
    bytes.slice = (start?: number, end?: number) => {
      if (start === undefined) wholeBufferCopies++;
      return Uint8Array.prototype.slice.call(bytes, start, end);
    };
    return bytes;
  };
  try {
    for (const name of ['accepted-1', 'accepted-2', 'over-limit']) {
      const display = await visibleManga(runtime, name, true);
      assert.ok((await readFile(display.fileUri.slice(7))).length > 0);
      body.release(display.fileUri);
    }
    maintenance.resolve();
    await runtime.waitForIdle();
    assert.ok(await runtime.storage.loadResource(mangaIdentity('accepted-1')));
    assert.ok(await runtime.storage.loadResource(mangaIdentity('accepted-2')));
    assert.equal(await runtime.storage.loadResource(mangaIdentity('over-limit')), undefined);
    const display = await visibleManga(runtime, 'after-drain', true);
    body.release(display.fileUri);
    await runtime.waitForIdle();
    assert.ok(await runtime.storage.loadResource(mangaIdentity('after-drain')));
    assert.equal(wholeBufferCopies, 0, 'the writer uses each already-budgeted buffer');
  } finally {
    maintenance.resolve();
    await runtime.waitForIdle();
    platform.readerMangaBytes = undefined;
  }
});

test('offline manga seal and verification share the background slot while a visible page decodes', async t => {
  const { runtime, body } = await runtimeImages(t);
  const offline = mangaIdentity('offline'), visible = mangaIdentity('visible');
  const bytes = Uint8Array.of(137, 80, 78, 71);
  await runtime.storage.storeResource(offline, bytes);
  await runtime.storage.storeResource(visible, bytes);
  const sealing = Promise.withResolvers<void>();
  const sealRelease = Promise.withResolvers<void>();
  const verifying = Promise.withResolvers<void>();
  const verifyRelease = Promise.withResolvers<void>();
  let readCount = 0;
  readAtomic = async (path, _, __, current, metadata, background) => {
    if (background && !metadata && path.endsWith('.bin')) {
      assert.fail(`M09: offline seal/verification must not read full payload ${path}`);
    }
    if (background && metadata && (path.endsWith('.bin.sha256') || path.endsWith('manifest.json'))) {
      if (readCount === 0 && path.endsWith('.bin.sha256')) {
        readCount = 1;
        sealing.resolve();
        await sealRelease.promise;
      } else if (readCount === 1 && path.endsWith('manifest.json')) {
        readCount = 2;
        verifying.resolve();
        await verifyRelease.promise;
      }
    }
    assert.equal(current(), true);
    return readFile(path);
  };
  const seal = runtime.markOfflineImageChapterComplete(offline, [offline]);
  try {
    await sealing.promise;
    const first = await visibleManga(runtime, 'visible', false);
    body.release(first.fileUri);
    sealRelease.resolve();
    await seal;
    const verify = runtime.isOfflineImageChapterComplete(offline, true);
    await verifying.promise;
    const second = await visibleManga(runtime, 'visible', false);
    body.release(second.fileUri);
    verifyRelease.resolve();
    assert.equal(await verify, true);
  } finally { sealRelease.resolve(); verifyRelease.resolve(); await seal; await runtime.waitForIdle(); }
});

test('embedded, EPUB and MOBI illustrations do not enter the download storage wait', async t => {
  const stalled = Promise.withResolvers<void>();
  const { runtime, body, root } = await runtimeImages(t, stalled.promise);
  const hash = 'c'.repeat(64), token = Buffer.from('local:' + hash).toString('base64url');
  const assetDir = join(root, 'reader-import', 'books');
  await mkdir(assetDir, { recursive: true });
  await writeFile(join(assetDir, hash + '.source'), 'container');
  const entry = Buffer.from('cover.png').toString('base64url');
  try {
    for (const locator of ['data:image/png;base64,iVBORw==', `reader-local-epub://${token}/${entry}`,
      `reader-local-mobi://${token}/${entry}`]) {
      const result = await Promise.race([
        runtime.loadReadingImage('local', 'local:' + hash, 0, 'v1', locator, undefined, false),
        new Promise<undefined>(resolve => setTimeout(resolve, 300, undefined)),
      ]);
      assert.ok(result);
      assert.ok((await readFile(result.fileUri.slice(7))).length > 0);
      body.release(result.fileUri);
    }
  } finally { stalled.resolve(); }
});

test('text image read retries boundedly when a concurrent replacement changes the atomic size', async t => {
  const { runtime, body, root } = await runtimeImages(t);
  const imageUrl = 'https://fixture.invalid/replace.png';
  const old = Uint8Array.of(137, 80, 78, 71);
  const replacement = Uint8Array.of(137, 80, 78, 71, 3);
  const row = { sourceId: 'source', bookId: 'book', chapterIndex: 0, contentVersion: 'v1', imageUrl };
  await runtime.storage.storeResource(row, old);
  let attempts = 0;
  readAtomic = async (path, expected) => {
    if (path.startsWith(root) && path.endsWith('.bin') && ++attempts === 1) await runtime.storage.storeResource(row, replacement);
    const bytes = await readFile(path);
    if (bytes.length !== expected) throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
    return bytes;
  };
  const view = await runtime.loadReadingImage(row.sourceId, row.bookId, 0, 'v1', imageUrl, undefined, false);
  assert.deepEqual(Uint8Array.from(await readFile(view.fileUri.slice(7))), replacement);
  assert.equal(attempts, 2);
  body.release(view.fileUri);
  readAtomic = async () => { attempts++; throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED'); };
  attempts = 0;
  await assert.rejects(runtime.loadReadingImage(row.sourceId, row.bookId, 0, 'v1', imageUrl, undefined, false),
    /MANGA_ATOMIC_PAYLOAD_CHANGED/);
  assert.equal(attempts, 3);
});

test('a verified manga file removed before retain is regenerated instead of returning a dead URI', async t => {
  const { runtime, body } = await runtimeImages(t);
  const owner = mangaIdentity('evicted');
  const bytes = Uint8Array.of(137, 80, 78, 71);
  const first = await body.loadMangaBytes(bytes, owner);
  body.release(first.fileUri);
  const hashing = Promise.withResolvers<void>();
  const finishHash = Promise.withResolvers<void>();
  const digest = createHash('sha256').update(bytes).digest('hex');
  platform.readerBodyDigestGate = async hash => {
    if (hash !== digest) return;
    platform.readerBodyDigestGate = undefined;
    hashing.resolve();
    await finishHash.promise;
  };
  const reader = body.loadMangaBytes(bytes, owner, () => true, 0, false, 'foreground', digest);
  try {
    await hashing.promise;
    const path = first.fileUri.slice(7);
    const files = (await body.mangaDisplayInventory()).filter(file => file.owners.some(x => x.chapterId === owner.chapterId));
    assert.equal(await body.removeMangaDerived(owner, files), true);
    await assert.rejects(readFile(path), { code: 'ENOENT' });
    finishHash.resolve();
    const reopened = await reader;
    assert.deepEqual(Uint8Array.from(await readFile(reopened.fileUri.slice(7))), bytes);
    body.release(reopened.fileUri);
  } finally {
    finishHash.resolve();
    platform.readerBodyDigestGate = undefined;
    await reader.catch(() => {});
    await runtime.waitForIdle();
  }
});

test('offline packed tiles verify on the maintenance reader and rebuild on a vanished sidecar', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-offline-packed-tile-'));
  const host = new ReadingBodyImageHost();
  const initialReader = readAtomic;
  t.after(async () => { readAtomic = initialReader; await rm(root, { recursive: true, force: true }); });
  host.configureDisplayCache(root);
  const storage = new ReadingImageDiskCache({ filesDir: root } as never);
  host.configureMangaDisplayCache(root, storage);
  t.after(() => storage.close());
  const owner = { sourceId: 'sample', bookId: 'book', chapterId: 'packed', contentVersion: 'v1' };
  const bytes = Uint8Array.of(137, 80, 78, 71);
  const width = 16, height = 3072;
  platform.readerBodyFixture = { width, height, frames: 1, sizeReady: Promise.resolve() };
  host.setMangaMetadataInspector(async (raw, sha256) => ({ bytes: raw.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'png', encodedWidth: width, encodedHeight: height, allocationClass: 'fullFrame' } }));
  const packedReads: Array<boolean | undefined> = [];
  let sidecarFailure: 'permission' | 'missing' | undefined;
  readAtomic = async (path, _size, _maximum, _current, _metadata, background) => {
    if (path.endsWith('.png')) packedReads.push(background);
    if (path.endsWith('.json')) {
      if (sidecarFailure === 'permission') throw Object.assign(new Error('sidecar permission denied'), { code: 13900013 });
      if (sidecarFailure === 'missing') { sidecarFailure = undefined; await unlink(path); }
    }
    return readFile(path);
  };
  const tile = await host.loadMangaBytes(bytes, owner, undefined, 0, false, 'download');
  assert.equal(tile.height, 2048);
  assert.deepEqual(packedReads, [true]);
  host.release(tile.fileUri);
  sidecarFailure = 'permission';
  await assert.rejects(host.loadMangaBytes(bytes, owner), { code: 13900013 });
  sidecarFailure = 'missing';
  const rebuilt = await host.loadMangaBytes(bytes, owner, undefined, 0, false, 'adjacent');
  host.release(rebuilt.fileUri);
  assert.deepEqual(packedReads, [true, true]);
  assert.deepEqual(new Uint8Array(await readFile(rebuilt.fileUri.slice(7))), Uint8Array.of(137, 80, 78, 71, 99));
});

test('offline text completion reads its manifest on the maintenance reader', async t => {
  const { runtime } = await runtimeImages(t);
  const identity = { sourceId: 's', bookId: 'b', chapterIndex: 0, contentVersion: 'v1', imageUrl: 'https://fixture.invalid/text.png' };
  await runtime.storage.storeResource(identity, Uint8Array.of(137, 80, 78, 71));
  await runtime.markOfflineImageChapterComplete(identity, [identity]);
  const seen: Array<boolean | undefined> = [];
  readAtomic = async (path, _size, _maximum, _current, _metadata, background) => {
    if (path.endsWith('/manifest.json')) seen.push(background);
    return readFile(path);
  };
  assert.equal(await runtime.isOfflineImageChapterComplete(identity), true);
  assert.deepEqual(seen, [true]);
});

test('a changed canonical manga cache read retries the new original before considering an older ordinal copy', async t => {
  const { runtime, body, root } = await runtimeImages(t);
  const identity = mangaIdentity('canonical');
  const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
  const book = join(root, 'reader-offline', 'images-v2', sha('["source","book"]'));
  const ordinal = join(book, '0', sha('v1'));
  const key = sha(JSON.stringify(['manga-resource-v1', 'v1', identity.resourceRef]));
  const old = Uint8Array.of(137, 80, 78, 71, 11);
  const replacement = Uint8Array.of(137, 80, 78, 71, 22, 33);
  await runtime.storage.storeResource(identity, old);
  await mkdir(ordinal, { recursive: true });
  await writeFile(join(ordinal, `${key}.bin`), old);
  await writeFile(join(ordinal, 'manifest.json'), JSON.stringify({ ...identity, formatVersion: 2, manga: true,
    resourceHashes: [key], resourceDigests: { [key]: sha(old) } }));
  let swapped = false;
  let ordinalReads = 0;
  readAtomic = async (path, expected) => {
    if (path.startsWith(ordinal + '/')) ordinalReads++;
    if (!swapped && path.includes('/.manga/') && path.endsWith('.bin')) {
      swapped = true;
      await runtime.storage.storeResource(identity, replacement);
    }
    const raw = await readFile(path);
    if (raw.length !== expected) throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
    return raw;
  };
  const tile = await visibleManga(runtime, 'canonical', false);
  body.release(tile.fileUri);
  assert.equal(swapped, true);
  assert.equal(ordinalReads, 0);
  assert.deepEqual(new Uint8Array(await readFile(tile.fileUri.slice(7))), replacement);
});

test('two 16 MiB pages do not admit two deferred writes when each needs a write scratch buffer', async t => {
  const maintenance = Promise.withResolvers<void>();
  const { runtime, body } = await runtimeImages(t, maintenance.promise);
  let nextByte = 0;
  platform.readerMangaBytes = () => {
    const bytes = new Uint8Array(16 * 1024 ** 2);
    bytes.set([137, 80, 78, 71, ++nextByte]);
    return bytes;
  };
  try {
    for (const name of ['first-max', 'second-max']) {
      const display = await visibleManga(runtime, name, true);
      assert.equal((await readFile(display.fileUri.slice(7))).length, 16 * 1024 ** 2);
      body.release(display.fileUri);
    }
    maintenance.resolve();
    await runtime.waitForIdle();
    assert.equal((await runtime.storage.loadResource(mangaIdentity('first-max')))?.byteLength, 16 * 1024 ** 2);
    assert.equal(await runtime.storage.loadResource(mangaIdentity('second-max')), undefined);
    const retried = await visibleManga(runtime, 'second-max', true);
    body.release(retried.fileUri);
    await runtime.waitForIdle();
    assert.equal((await runtime.storage.loadResource(mangaIdentity('second-max')))?.byteLength, 16 * 1024 ** 2);
  } finally {
    maintenance.resolve();
    await runtime.waitForIdle();
    platform.readerMangaBytes = undefined;
  }
});

test('download cache admission retries a same-size canonical digest race before legacy fallback or network', async t => {
  const { runtime, root } = await runtimeImages(t);
  const identity = mangaIdentity('download-canonical');
  const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
  const ordinal = join(root, 'reader-offline', 'images-v2', sha('["source","book"]'), '0', sha('v1'));
  const key = sha(JSON.stringify(['manga-resource-v1', 'v1', identity.resourceRef]));
  const old = Uint8Array.of(137, 80, 78, 71, 11);
  const replacement = Uint8Array.of(137, 80, 78, 71, 22);
  await runtime.storage.storeResource(identity, old);
  await mkdir(ordinal, { recursive: true });
  await writeFile(join(ordinal, `${key}.bin`), old);
  await writeFile(join(ordinal, 'manifest.json'), JSON.stringify({ ...identity, formatVersion: 2, manga: true,
    resourceHashes: [key], resourceDigests: { [key]: sha(old) } }));
  let canonicalReads = 0;
  let ordinalReads = 0;
  let remote = 0;
  platform.readerMangaBytes = () => { remote++; return old; };
  readAtomic = async path => {
    if (path.startsWith(ordinal + '/')) ordinalReads++;
    if (path.includes('/.manga/') && path.endsWith('.bin') && ++canonicalReads === 1)
      await runtime.storage.storeResource(identity, replacement);
    return readFile(path);
  };
  try {
    await runtime.prefetchReadingImage(identity);
    assert.equal(canonicalReads, 2);
    assert.equal(ordinalReads, 0);
    assert.equal(remote, 0);
    assert.deepEqual(new Uint8Array(await runtime.storage.loadResource(identity) ?? []), replacement);
  } finally { platform.readerMangaBytes = undefined; }
});

test('offline text prefetch awaits publication of a legacy hit before sealing its chapter', { timeout: 5000 }, async t => {
  const { runtime, root } = await runtimeImages(t);
  const identity = { sourceId: 's', bookId: 'b', chapterIndex: 0, contentVersion: 'v1', imageUrl: 'https://fixture.invalid/legacy.png' };
  const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  const legacy = join(root, 'reader-offline', 'images-v1', sha('s\u0000b'), '0');
  const legacyKey = sha(`v1\u0000${identity.imageUrl}\u0000`);
  await mkdir(legacy, { recursive: true });
  await writeFile(join(legacy, 'manifest.json'), JSON.stringify({ ...identity, formatVersion: 1, resourceHashes: [legacyKey] }));
  await writeFile(join(legacy, `${legacyKey}.bin`), Uint8Array.of(137, 80, 78, 71));

  const publishing = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const global = globalThis as Record<string, unknown>;
  global.__readerBodyFsHooks = { async beforeRename(_from: string, to: string) {
    if (to.includes('/images-v2/') && to.endsWith('.bin')) {
      publishing.resolve();
      await resume.promise;
    }
  } };
  let finished = false;
  const materialized = runtime.prefetchReadingImage(identity, undefined, undefined, false).then(() => { finished = true; });
  try {
    await publishing.promise;
    await setImmediate();
    assert.equal(finished, false);
    resume.resolve();
    await materialized;
    await runtime.markOfflineImageChapterComplete(identity, [identity]);
    assert.equal(await runtime.isOfflineImageChapterComplete(identity), true);
  } finally { resume.resolve(); await materialized; delete global.__readerBodyFsHooks; }
});

test('an orphan scan cannot unlink a tile whose sidecar was published after enumeration', { timeout: 5000 }, async t => {
  const { body } = await runtimeImages(t);
  const owner = { sourceId: 'source', bookId: 'book', chapterId: 'display', contentVersion: 'v1' };
  const existing = await body.loadMangaBytes(Uint8Array.of(137, 80, 78, 71, 1), owner);
  body.release(existing.fileUri);
  const payloadRenamed = Promise.withResolvers<void>();
  const writeSidecar = Promise.withResolvers<void>();
  const inventoryRead = Promise.withResolvers<void>();
  const finishInventory = Promise.withResolvers<void>();
  const global = globalThis as Record<string, unknown>;
  global.__readerBodyFsHooks = { async beforeRename(_from: string, to: string) {
    if (to.endsWith('.json')) { payloadRenamed.resolve(); await writeSidecar.promise; }
  } };
  const pending = body.loadMangaBytes(Uint8Array.of(137, 80, 78, 71, 2), owner);
  let cleanup: Promise<number> | undefined;
  try {
    await payloadRenamed.promise;
    let paused = false;
    readAtomic = async path => {
      if (path.endsWith('.json') && !paused) {
        paused = true;
        inventoryRead.resolve();
        await finishInventory.promise;
      }
      return readFile(path);
    };
    cleanup = body.clearOrphanMangaDisplay();
    await inventoryRead.promise;
    writeSidecar.resolve();
    const tile = await pending;
    body.release(tile.fileUri);
    finishInventory.resolve();
    assert.equal(await cleanup, 0);
    assert.deepEqual(new Uint8Array(await readFile(tile.fileUri.slice(7))), Uint8Array.of(137, 80, 78, 71, 2));
  } finally {
    writeSidecar.resolve();
    finishInventory.resolve();
    await Promise.allSettled([pending, cleanup]);
    delete global.__readerBodyFsHooks;
  }
});

test('a retryable canonical read with no ordinal copy does not start the speculative fetch', async t => {
  const { runtime } = await runtimeImages(t);
  const identity = mangaIdentity('no-ordinal');
  const replacement = Uint8Array.of(137, 80, 78, 71, 1);
  await runtime.storage.storeResource(identity, replacement);
  let reads = 0;
  readAtomic = async path => {
    if (path.includes('/.manga/') && path.endsWith('.bin') && ++reads === 1)
      throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
    return readFile(path);
  };
  platform.readerMangaBytes = () => { throw new Error('unexpected speculative fetch'); };
  try {
    await runtime.prefetchReadingImage(identity);
    assert.equal(reads, 2);
  } finally { platform.readerMangaBytes = undefined; }
});

test('the shared 32 MiB deferred-write budget charges identity JSON scratch as well as payload scratch', { timeout: 6000 }, async t => {
  const { runtime, body, root } = await runtimeImages(t);
  // A predecessor may still be publishing while its successor begins reading.
  const predecessor = new ReadingImageDiskCache({ filesDir: root } as never);
  t.after(() => predecessor.close());
  const novel = { sourceId: 's', bookId: 'b', chapterIndex: 0, contentVersion: 'v1', imageUrl: 'https://fixture.invalid/legacy.png' };
  const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  const legacy = join(root, 'reader-offline', 'images-v1', sha('s\u0000b'), '0');
  const legacyKey = sha(`v1\u0000${novel.imageUrl}\u0000`);
  const canonical = join(root, 'reader-offline', 'images-v2', sha('["s","b"]'), '0', sha('v1'),
    sha(JSON.stringify(['v1', novel.imageUrl, ''])) + '.bin');
  await mkdir(legacy, { recursive: true });
  await writeFile(join(legacy, 'manifest.json'), JSON.stringify({ ...novel, formatVersion: 1, resourceHashes: [legacyKey] }));
  await writeFile(join(legacy, legacyKey + '.bin'), new Uint8Array(15 * 1024 ** 2).fill(5));
  const migrating = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const global = globalThis as Record<string, unknown>;
  global.__readerBodyFsHooks = {
    async beforeRename(_from: string, to: string) { if (to === canonical) { migrating.resolve(); await resume.promise; } },
  };
  platform.readerMangaBytes = () => {
    const bytes = new Uint8Array(15 * 1024 ** 2);
    bytes.set([137, 80, 78, 71]);
    return bytes;
  };
  try {
    assert.equal((await predecessor.loadResource(novel))?.byteLength, 15 * 1024 ** 2);
    await migrating.promise;
    const page = await visibleManga(runtime, 'shared-budget', true);
    body.release(page.fileUri);
    // The 30 MiB of payloads plus their two payload chunks fit exactly.
    // Each deferred write also reserves an identity JSON chunk.
    await runtime.waitForIdle();
    assert.equal((await readFile(page.fileUri.slice(7))).length, 15 * 1024 ** 2);
    assert.equal(await runtime.storage.loadResource(mangaIdentity('shared-budget')), undefined);
    resume.resolve();
    // A strict materialization joins the predecessor's per-book writer behind the migration.
    await predecessor.loadResource(novel, undefined, true);
    await predecessor.markChapterComplete(novel, [novel]);
    assert.equal((await readFile(canonical)).length, 15 * 1024 ** 2);
    const retried = await visibleManga(runtime, 'shared-budget', true);
    body.release(retried.fileUri);
    await runtime.waitForIdle();
    assert.equal((await runtime.storage.loadResource(mangaIdentity('shared-budget')))?.byteLength, 15 * 1024 ** 2);
  } finally {
    resume.resolve();
    await runtime.waitForIdle();
    delete global.__readerBodyFsHooks;
    platform.readerMangaBytes = undefined;
  }
});

test('capacity recovered during derived-file inventory preserves the tile and its sidecar', { timeout: 6000 }, async t => {
  const identity = mangaIdentity('derived-eviction');
  const owner = { sourceId: identity.sourceId, bookId: identity.bookId, chapterId: identity.chapterId, contentVersion: identity.contentVersion };
  const selector = { chapter: { sourceId: owner.sourceId, bookId: owner.bookId, chapterId: owner.chapterId },
    manifestVersion: owner.contentVersion };
  let claimed = false;
  const completed: unknown[] = [];
  const { runtime, body } = await runtimeImages(t, Promise.resolve(), (method, params) => {
    if (method === 'manga.cache.evict') return { candidates: [selector] };
    if (method === 'manga.cache.eviction.claim') { claimed = true; return { grant: { ...selector, token: 'grant' } }; }
    if (method === 'manga.cache.eviction.complete') { completed.push(params?.removed); return { completed: params?.removed === true }; }
    throw new Error(`unexpected method ${method}`);
  });
  const tile = await body.loadMangaBytes(Uint8Array.of(137, 80, 78, 71), owner);
  body.release(tile.fileUri);
  const files = await body.mangaDisplayInventory();
  assert.equal(files.length, 2);
  const first = await runtime.storage.reserveExternalWrite({ ...owner, bookId: 'first' }, 150);
  platform.readerFreeImageBytes = 512 * 1024 ** 2 + 200;
  const inventory = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let paused = false;
  readAtomic = async path => {
    if (path.endsWith('.json') && claimed && !paused) {
      paused = true;
      inventory.resolve();
      await resume.promise;
    }
    return readFile(path);
  };
  const next = runtime.storage.reserveExternalWrite({ ...owner, bookId: 'next' }, 100);
  try {
    await inventory.promise;
    first.release();
    resume.resolve();
    (await next).release();
    assert.deepEqual(completed, [false]);
    for (const file of files) assert.ok((await readFile(file.path)).length > 0);
  } finally {
    first.release();
    resume.resolve();
    await next;
    platform.readerFreeImageBytes = undefined;
  }
});

test('orphan sidecar cleanup holds the same guard as rebuilding its tile', { timeout: 5000 }, async t => {
  const { body } = await runtimeImages(t);
  const owner = { sourceId: 's', bookId: 'b', chapterId: 'paired-files', contentVersion: 'v1' };
  const bytes = Uint8Array.of(137, 80, 78, 71, 10);
  const first = await body.loadMangaBytes(bytes, owner);
  body.release(first.fileUri);
  const tile = first.fileUri.slice(7);
  const sidecar = (await body.mangaDisplayInventory()).find(file => file.path.endsWith('.json'))?.path;
  assert.ok(sidecar);
  await unlink(tile);

  const unlinking = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const publishing = Promise.withResolvers<void>();
  const global = globalThis as Record<string, unknown>;
  global.__readerBodyFsHooks = {
    async beforeUnlink(path: string) { if (path === sidecar) { unlinking.resolve(); await resume.promise; } },
    beforeRename(_from: string, to: string) { if (to === tile) publishing.resolve(); },
  };
  const cleanup = body.clearOrphanMangaDisplay();
  let rebuild: ReturnType<typeof body.loadMangaBytes> | undefined;
  try {
    await unlinking.promise;
    rebuild = body.loadMangaBytes(bytes, owner);
    assert.equal(await Promise.race([publishing.promise.then(() => 'published'), delay(100, 'waiting')]), 'waiting');
    resume.resolve();
    assert.equal(await cleanup, 1);
    const rebuilt = await rebuild;
    body.release(rebuilt.fileUri);
    assert.deepEqual(new Uint8Array(await readFile(tile)), bytes);
    const retained = JSON.parse(await readFile(sidecar, 'utf8'));
    assert.equal(retained.payload.fileUri, rebuilt.fileUri);
  } finally {
    resume.resolve();
    await Promise.allSettled([cleanup, rebuild]);
    delete global.__readerBodyFsHooks;
  }
});

test('sidecar replacement retries just that inventory row and defers cleanup if churn continues', async t => {
  const { body } = await runtimeImages(t);
  const owner = { sourceId: 's', bookId: 'b', chapterId: 'changing-sidecar', contentVersion: 'v1' };
  const stableOwner = { ...owner, chapterId: 'stable-sidecar' };
  const bytes = Uint8Array.of(137, 80, 78, 71);
  const changing = await body.loadMangaBytes(bytes, owner);
  body.release(changing.fileUri);
  const stable = await body.loadMangaBytes(bytes, stableOwner);
  body.release(stable.fileUri);
  const sidecar = (await body.mangaDisplayInventory()).find(file =>
    file.path.endsWith('.json') && file.owners[0]?.chapterId === owner.chapterId)?.path;
  assert.ok(sidecar);
  let count = 0;
  let mode = 'once';
  readAtomic = async path => {
    if (path === sidecar) {
      count++;
      if (mode === 'permission') throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      if (mode === 'always' || count === 1) throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
    }
    return readFile(path);
  };
  assert.equal((await body.mangaDisplayInventory()).filter(file => file.owners[0]?.chapterId === owner.chapterId).length, 2);
  assert.equal(count, 2);
  mode = 'always';
  const surviving = await body.mangaDisplayInventory();
  assert.equal(surviving.filter(file => file.owners[0]?.chapterId === stableOwner.chapterId).length, 2);
  assert.equal(surviving.find(file => file.path === changing.fileUri.slice(7))?.live, true);
  assert.equal(await body.clearOrphanMangaDisplay(), 0);
  assert.deepEqual(new Uint8Array(await readFile(changing.fileUri.slice(7))), bytes);
  mode = 'permission';
  await assert.rejects(body.mangaDisplayInventory(), { code: 'EACCES' });
});

test('a slow automatic chapter cache write does not occupy the visible manga tile slot', { timeout: 5000 }, async t => {
  const { runtime, body } = await runtimeImages(t);
  const chapter = mangaIdentity('chapter-cache-fill');
  const visible = mangaIdentity('visible-during-chapter-fill');
  const bytes = Uint8Array.of(137, 80, 78, 71);
  await runtime.storage.storeResource(visible, bytes);
  platform.readerMangaBytes = () => bytes;
  const writing = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const global = globalThis as Record<string, unknown>;
  global.__readerBodyFsHooks = { async beforeRename(_from: string, to: string) {
    if (to.includes('/.manga/') && to.endsWith('.bin')) { writing.resolve(); await finish.promise; }
  } };
  const filling = runtime.prefetchReadingImage(chapter, undefined, 'source-v1', true, 'chapter');
  let serving: ReturnType<typeof visibleManga> | undefined;
  try {
    await writing.promise;
    serving = visibleManga(runtime, 'visible-during-chapter-fill', false);
    const result = await Promise.race([serving, delay(500, undefined)]);
    assert.ok(result, 'the visible tile must settle before the chapter cache write');
    assert.deepEqual(new Uint8Array(await readFile(result.fileUri.slice(7))), bytes);
    finish.resolve();
    await filling;
  } finally {
    finish.resolve();
    if (serving !== undefined) {
      const tile = await serving;
      body.release(tile.fileUri);
    }
    await filling;
    delete global.__readerBodyFsHooks;
    platform.readerMangaBytes = undefined;
  }
});

test('visible transfer has its own slot while chapter and download transfers share one background slot', { timeout: 5000 }, async t => {
  const bytes = Uint8Array.of(137, 80, 78, 71);
  const visibleStarted = Promise.withResolvers<void>();
  const releaseVisible = Promise.withResolvers<void>();
  const firstStarted = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const entered: string[] = [];
  const { runtime, body } = await runtimeImages(t, Promise.resolve(), async (method, params) => {
    assert.equal(method, 'manga.resource.prepare');
    assert.ok(params);
    const { chapterId } = params.chapter as { chapterId: string };
    entered.push(chapterId);
    let asset: Uint8Array;
    let written = 0;
    const bridge: ReaderCoreAssetBridge = {
      async begin(_requestId, _operation, size) { asset = new Uint8Array(size); return 1; },
      async write(_requestId, _operation, _asset, chunk) { asset.set(chunk, written); written += chunk.length; return chunk.length; },
      async commit() { return written; },
      async read(_requestId, _operation, _asset, offset, length) { return asset.subarray(offset, offset + length); },
      async release() {},
    };
    const event: ReaderCoreHostRequestEvent = { type: 'host.request', requestId: 1, operationId: 1, protocolVersion: 1,
      capability: 'manga.decode', params: { transferId: params.transferId as string, resourceRef: params.resourceRef as string } };
    const transfer = MangaImageTransferHost.instance;
    const transport = { async fetch() {
      if (chapterId === 'first-download') { firstStarted.resolve(); await releaseFirst.promise; }
      if (chapterId === 'visible') { visibleStarted.resolve(); await releaseVisible.promise; }
      return bytes;
    } };
    await transfer.handle({ ...event, params: { ...event.params, stage: 'input', request: {}, maxBytes: 16 * 1024 ** 2 } },
      bridge, transport);
    await transfer.handle({ ...event, operationId: 2,
      params: { ...event.params, stage: 'output', assetId: 1, operationId: 2, bytes: written } }, bridge, transport);
    return { prepared: true, ...event.params, bytes: written };
  }, RuntimeWithTransfer);
  const prefetch = (name: string, priority: 'chapter' | 'download' = 'download') =>
    runtime.prefetchReadingImage(mangaIdentity(name), undefined, 'source-v1', true, priority);
  const work: Promise<unknown>[] = [];
  try {
    const first = prefetch('first-download');
    work.push(first);
    void first.catch(() => { /* The result is asserted below. */ });
    await firstStarted.promise;
    const visible = visibleManga(runtime, 'visible', true);
    work.push(visible);
    void visible.catch(() => { /* The result is asserted below. */ });
    await visibleStarted.promise;
    const second = prefetch('second-download');
    const chapter = prefetch('chapter', 'chapter');
    work.push(second, chapter);
    const background = Promise.allSettled([first, second, chapter]);
    releaseVisible.resolve();
    const page = await visible;
    body.release(page.fileUri);
    assert.deepEqual(entered, ['first-download', 'visible']);
    releaseFirst.resolve();
    assert.deepEqual(await background, Array(3).fill({ status: 'fulfilled', value: undefined }));
    assert.deepEqual(entered, ['first-download', 'visible', 'chapter', 'second-download']);
    const expected = Buffer.from(bytes);
    for (const name of ['first-download', 'second-download', 'chapter']) {
      assert.deepEqual(await runtime.storage.loadResource(mangaIdentity(name)), expected);
    }
  } finally {
    releaseVisible.resolve();
    releaseFirst.resolve();
    await Promise.allSettled(work);
    await runtime.waitForIdle();
  }
});

test('releasing the last manga tile lease permits eviction from the same cached inventory', async t => {
  const owner = mangaIdentity('cached-live-tile');
  const selector = { chapter: { sourceId: owner.sourceId, bookId: owner.bookId, chapterId: owner.chapterId },
    manifestVersion: owner.contentVersion };
  const claims: unknown[] = [];
  const settled: unknown[] = [];
  const { runtime, body } = await runtimeImages(t, Promise.resolve(), (method, params) => {
    if (method === 'manga.cache.eviction.claim') { claims.push(params); return { grant: { ...selector, token: 'released' } }; }
    if (method === 'manga.cache.eviction.complete') { settled.push(params?.removed); return { completed: params?.removed === true }; }
    throw new Error(`unexpected method ${method}`);
  });
  const page = await body.loadMangaBytes(Uint8Array.of(137, 80, 78, 71), owner);
  const path = page.fileUri.slice(7);
  let sidecarReads = 0;
  readAtomic = async file => {
    if (file.includes('/manga-display-') && file.endsWith('.json')) sidecarReads++;
    return readFile(file);
  };
  try {
    assert.equal(body.isLive(path), true);
    assert.equal(await runtime.storage.deleteMangaVersion(owner), false);
    assert.equal(sidecarReads, 1);
    assert.deepEqual(claims, []);
  } finally {
    body.release(page.fileUri);
  }
  assert.equal(body.isLive(path), false);
  assert.equal(await runtime.storage.deleteMangaVersion(owner), true);
  assert.equal(claims.length, 1);
  assert.deepEqual(settled, [true]);
  assert.equal(sidecarReads, 2, 'only the display unlink boundary rechecks the sidecar');
  await assert.rejects(readFile(path), { code: 'ENOENT' });
});

test('derived eviction updates the ledger after unlinking one tile before it checks the sidecar', { timeout: 5000 }, async t => {
  const identity = mangaIdentity('partially-evicted');
  const owner = { sourceId: identity.sourceId, bookId: identity.bookId, chapterId: identity.chapterId, contentVersion: identity.contentVersion };
  const selector = { chapter: { sourceId: owner.sourceId, bookId: owner.bookId, chapterId: owner.chapterId },
    manifestVersion: owner.contentVersion };
  const settlements: unknown[] = [];
  const { runtime, body } = await runtimeImages(t, Promise.resolve(), (method, params) => {
    if (method === 'manga.cache.evict') return { candidates: [selector] };
    if (method === 'manga.cache.eviction.claim') return { grant: { ...selector, token: 'partial-grant' } };
    if (method === 'manga.cache.eviction.complete') { settlements.push(params?.removed); return { completed: params?.removed === true }; }
    throw new Error(`unexpected method ${method}`);
  });
  const bytes = Uint8Array.of(137, 80, 78, 71);
  const display = await body.loadMangaBytes(bytes, owner);
  body.release(display.fileUri);
  const sidecar = (await body.mangaDisplayInventory()).find(file => file.path.endsWith('.json'))?.path;
  assert.ok(sidecar);
  const sidecarBytes = (await readFile(sidecar)).length;
  runtime.storage.setStorageLimits(async () => ({ capacityBytes: bytes.length + sidecarBytes, expiryDays: 7 }));

  const next = { ...owner, bookId: 'needs-four-bytes' };
  (await runtime.storage.reserveExternalWrite(next, bytes.length)).release();
  assert.deepEqual(settlements, [false]);
  await assert.rejects(readFile(display.fileUri.slice(7)), { code: 'ENOENT' });
  assert.equal((await readFile(sidecar)).length, sidecarBytes);
  (await runtime.storage.reserveExternalWrite(next, bytes.length)).release();
  assert.deepEqual(settlements, [false], 'the partial deletion remains reflected in the cache ledger');
});

test('capacity orphan cleanup stops once space is recovered and explicit clearing removes the remainder', async t => {
  const { runtime, root } = await runtimeImages(t, Promise.resolve(), method => {
    if (method === 'manga.cache.evict') return { candidates: [] };
    throw new Error(`unexpected method ${method}`);
  });
  const directory = join(root, 'reader-manga-display-v1');
  await mkdir(directory, { recursive: true });
  const paths = ['a', 'b'].map(digit => join(directory, `reading-body-manga-${digit.repeat(64)}-16x16.png`));
  for (const path of paths) await writeFile(path, Uint8Array.of(137, 80, 78, 71));
  const global = globalThis as Record<string, unknown>;
  const removed: string[] = [];
  platform.readerFreeImageBytes = 512 * 1024 ** 2 + 2;
  global.__readerBodyFsHooks = {
    beforeUnlink(path: string) {
      if (!paths.includes(path)) return;
      removed.push(path);
      platform.readerFreeImageBytes = 512 * 1024 ** 2 + 6;
    },
  };
  try {
    const reservation = await runtime.storage.reserveExternalWrite(mangaIdentity('needs-capacity'), 4);
    reservation.release();
    assert.equal(removed.length, 1);
    const survivor = paths.find(path => path !== removed[0]);
    assert.ok(survivor);
    assert.equal((await readFile(survivor)).length, 4);
    await runtime.storage.maintainMangaStorage('clear');
    assert.equal(removed.length, 2);
    await assert.rejects(readFile(survivor), { code: 'ENOENT' });
  } finally {
    platform.readerFreeImageBytes = undefined;
    delete global.__readerBodyFsHooks;
  }
});

test('a visible tile reserves capacity through foreground metadata while maintenance inventory is blocked', { timeout: 5000 }, async t => {
  const { runtime, body } = await runtimeImages(t);
  const visible = mangaIdentity('cold-visible');
  const bytes = Uint8Array.of(137, 80, 78, 71);
  await runtime.storage.storeResource(visible, bytes);
  const seed = await body.loadMangaBytes(bytes, mangaIdentity('seed-tile'));
  body.release(seed.fileUri);
  const maintenance = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const sidecarPriorities: Array<boolean | undefined> = [];
  readAtomic = async (path, _size, _limit, _current, _metadata, background) => {
    if (path.endsWith('.json') && path.includes('/manga-display-')) {
      sidecarPriorities.push(background);
      if (background) { maintenance.resolve(); await resume.promise; }
    }
    return readFile(path);
  };
  const scan = body.mangaDisplayInventory(true);
  let reading: ReturnType<typeof visibleManga> | undefined;
  try {
    await maintenance.promise;
    reading = visibleManga(runtime, 'cold-visible', false);
    const page = await Promise.race([reading, delay(600, undefined)]);
    assert.ok(page, 'visible cache reservation must settle before background metadata');
    assert.deepEqual(sidecarPriorities, [true, false]);
  } finally {
    resume.resolve();
    await scan;
    if (reading !== undefined) body.release((await reading).fileUri);
  }
});

test('visible sidecar replacement retries and then rebuilds on continued churn, preserving real I/O errors', async t => {
  const { runtime, body } = await runtimeImages(t);
  const owner = mangaIdentity('visible-changing-sidecar');
  const bytes = Uint8Array.of(137, 80, 78, 71);
  const original = await body.loadMangaBytes(bytes, owner);
  body.release(original.fileUri);
  const originalDecodes = platform.readerBodyPixelMaps;
  (await runtime.storage.reserveExternalWrite({ ...owner, bookId: 'inventory-warmup' }, 1)).release();
  let changeReads = 0;
  let mode = 'once';
  readAtomic = async path => {
    if (path.endsWith('.json')) {
      changeReads++;
      if (mode === 'io') throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      if (mode === 'always' || changeReads === 1) throw new Error('MANGA_ATOMIC_PAYLOAD_CHANGED');
    }
    return readFile(path);
  };
  const hit = await body.loadMangaBytes(bytes, owner);
  body.release(hit.fileUri);
  assert.equal(changeReads, 2);
  assert.equal(platform.readerBodyPixelMaps, originalDecodes);
  mode = 'always';
  const regenerated = await body.loadMangaBytes(bytes, owner);
  body.release(regenerated.fileUri);
  assert.equal(changeReads, 5);
  assert.equal(platform.readerBodyPixelMaps, originalDecodes + 1);
  mode = 'io';
  await assert.rejects(body.loadMangaBytes(bytes, owner), { code: 'EACCES' });
});

test('a cold display cache reclaims old generation-one files and preserves current-process files', { timeout: 4000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-body-cold-sweep-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'reader-body-display-v1');
  await mkdir(directory, { recursive: true });
  const stale = [
    join(directory, `reading-body-g1-${'a'.repeat(64)}-16x16.png`),
    join(directory, `reading-body-p${'e'.repeat(32)}-g1-${'b'.repeat(64)}-16x16.png`),
  ];
  for (const path of stale) await writeFile(path, Uint8Array.of(137, 80, 78, 71));
  const removed = Promise.withResolvers<void>();
  const global = globalThis as Record<string, unknown>;
  let count = 0;
  global.__readerBodyFsHooks = { beforeUnlink(path: string) { if (stale.includes(path) && ++count === 2) removed.resolve(); } };
  const host = new ReadingBodyImageHost();
  platform.readerBodyFixture = { width: 16, height: 16, frames: 1, sizeReady: Promise.resolve() };
  try {
    host.configureDisplayCache(root);
    const page = await host.loadBytes(Uint8Array.of(137, 80, 78, 71));
    await removed.promise;
    for (const path of stale) {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (!await readFile(path).then(() => true, () => false)) break;
        await delay(5);
      }
      await assert.rejects(readFile(path), { code: 'ENOENT' });
    }
    assert.match(page.fileUri, /\/reading-body-p[0-9a-f]{32}-g1-/);
    assert.equal((await readFile(page.fileUri.slice(7))).length, 4);
    host.release(page.fileUri);
  } finally { delete global.__readerBodyFsHooks; }
});

test('a visible tile EIO propagates even if the file disappears before error handling', async t => {
  const { body } = await runtimeImages(t);
  const owner = mangaIdentity('tile-io-and-unlink');
  const bytes = Uint8Array.of(137, 80, 78, 71);
  const tile = await body.loadMangaBytes(bytes, owner);
  body.release(tile.fileUri);
  const path = tile.fileUri.slice(7);
  const io = Object.assign(new Error('tile read EIO'), { code: 'EIO' });
  readAtomic = async candidate => {
    if (candidate === path) {
      await unlink(candidate);
      throw io;
    }
    return readFile(candidate);
  };
  await assert.rejects(body.loadMangaBytes(bytes, owner), error => error === io);
  await assert.rejects(readFile(path), { code: 'ENOENT' });
});

test('only the bound storage can retire the manga display and detach its runtime', async t => {
  const { runtime: first } = await runtimeImages(t);
  const { runtime: second, body } = await runtimeImages(t);
  const bytes = Uint8Array.of(137, 80, 78, 71);
  const owner = mangaIdentity('successor');
  const tile = await body.loadMangaBytes(bytes, owner);
  const path = tile.fileUri.slice(7);
  first.storage.close();
  body.releaseAllDisplayFiles(first.storage);
  assert.equal(body.isLive(path), true, 'the retiring predecessor cannot release a successor lease');
  second.storage.close();
  body.releaseAllDisplayFiles(second.storage);
  assert.equal(body.isLive(path), false);
  await assert.rejects(body.loadMangaBytes(bytes, owner), /MANGA_DISPLAY_UNAVAILABLE/);
});

test('backgrounding a queued manga page releases the slot before its transfer starts', { timeout: 5000 }, async t => {
  const { runtime } = await runtimeImages(t);
  const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/common/BookRequestTypes.ts');
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const entered: string[] = [];
  let foreground = true;
  platform.readerMangaBytes = async ({ chapter: { chapterId } }) => {
    entered.push(chapterId);
    if (chapterId === 'first') { started.resolve(); await release.promise; }
    return Uint8Array.of(137, 80, 78, 71);
  };
  const prefetch = (name: string) => runtime.prefetchReadingImage(mangaIdentity(name), () => true,
    'source-v1', true, 'download', () => foreground);
  const first = prefetch('first');
  try {
    await started.promise;
    const next = prefetch('waiting');
    await setImmediate();
    foreground = false;
    release.resolve();
    await Promise.all([first, assert.rejects(next, BookRequestNotDispatchedError)]);
    await runtime.waitForIdle();
    assert.deepEqual(entered, ['first']);
    foreground = true;
    await prefetch('waiting');
    assert.deepEqual(entered, ['first', 'waiting']);
  } finally { release.resolve(); await first; platform.readerMangaBytes = undefined; }
});
