import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { MangaChapterResult, MangaManifestPage, MangaPreparedEntry } from '../../entry/src/main/ets/common/MangaContracts.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type SourceFixture = {
  width: number;
  height: number;
  frames: number;
  sizeReady: Promise<void>;
  mimeType?: string;
  scaleDelta?: number;
  rawRowPadding?: number;
  onCreatePixelMap?: () => Promise<void>;
};

const platform = globalThis as typeof globalThis & {
  b2cBodyFixture: SourceFixture;
  b2cResolveFixture?: (bytes: Uint8Array) => SourceFixture;
  b2cBodyPixelMaps: number;
  b2cActivePixelMaps: number;
  b2cMaxActivePixelMaps: number;
  b2cDecodeRequests: Array<{
    desiredSize?: { width: number; height: number };
    desiredRegion?: { x: number; y: number; size: { width: number; height: number } };
  }>;
};

const imageModule = `
  export const image = {
    PixelMapFormat: { RGBA_8888: 3 }, DecodingDynamicRange: { SDR: 1 }, CropAndScaleStrategy: { CROP_FIRST: 0 },
    createImagePacker() {
      return { async packToFile(_pixel, fd) { await fd.write(Uint8Array.of(137, 80, 78, 71, 99)); }, async release() {} };
    },
    createImageSource(buffer) {
      const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(0);
      const fixture = globalThis.b2cResolveFixture ? globalThis.b2cResolveFixture(bytes) : globalThis.b2cBodyFixture;
      const info = { size: { width: fixture.width, height: fixture.height }, mimeType: fixture.mimeType ?? 'image/png' };
      return {
        async getImageInfo() { await fixture.sizeReady; return info; },
        async getFrameCount() { return fixture.frames; },
        async createPixelMap(options) {
          globalThis.b2cBodyPixelMaps++;
          globalThis.b2cActivePixelMaps++;
          globalThis.b2cMaxActivePixelMaps = Math.max(globalThis.b2cMaxActivePixelMaps, globalThis.b2cActivePixelMaps);
          globalThis.b2cDecodeRequests.push(options);
          try {
            if (fixture.onCreatePixelMap !== undefined) await fixture.onCreatePixelMap();
            const target = options?.desiredSize ?? options?.desiredRegion?.size ?? info.size;
            let size = { width: target.width, height: target.height };
            return {
              async getImageInfo() { return { ...info, size, pixelFormat: 3 }; },
              getBytesNumberPerRow() { return size.width * 4 + (fixture.rawRowPadding ?? 0); },
              getPixelBytesNumber() { return (size.width * 4 + (fixture.rawRowPadding ?? 0)) * size.height; },
              async scale(x, y) {
                const delta = fixture.scaleDelta ?? 0;
                size = { width: Math.round(size.width * x) + delta, height: Math.round(size.height * y) + delta };
                fixture.rawRowPadding = 0;
              },
              async release() { globalThis.b2cActivePixelMaps--; },
            };
          } catch (error) {
            globalThis.b2cActivePixelMaps--;
            throw error;
          }
        },
        async release() {},
      };
    },
  };
`;

const hooks = registerStrictHarmonyHooks({
  specifiers: new Map<string, string>([
    ['@kit.ImageKit', imageModule],
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB.replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },')],
    ['@ohos.file.fs', createStrictHarmonyFsStub()],
    ['@ohos.security.cryptoFramework', `import { createHash } from 'node:crypto';
      export default { createMd: () => { const hash = createHash('sha256'); return { update: ({ data }) => hash.update(data),
        async digest() { return { data: hash.digest() }; } }; } };`],
    ['@kit.RemoteCommunicationKit', STRICT_EMPTY_RCP_STUB],
    ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
    ['@ohos.file.statvfs', 'export default { getFreeSize: async () => 2 * 1024 ** 3 };'],
  ]),
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});
const { ReadingBodyImageHost } = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingBodyImageHost.ts'
);
const { bindMangaAtomicPayloadReader } = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts'
);
const { MangaChapterPreparationCoordinator, MangaSessionController } = await import(
  '../../entry/src/main/ets/features/manga/application/MangaSession.ts'
);
hooks.deregister();
bindMangaAtomicPayloadReader(async path => readFile(path));

const coreRpcSamples = JSON.parse(
  await readFile(new URL('./fixtures/b2c-core-rpc-samples.json', import.meta.url), 'utf8'),
) as {
  inspect: {
    webp800x15000: { decodeProfile: { format: 'webp'; encodedWidth: number; encodedHeight: number; allocationClass: 'fullFrame' } };
    jpegProgressive800x15000: { decodeProfile: { format: 'jpeg'; encodedWidth: number; encodedHeight: number; allocationClass: 'fullFrame' } };
    pngSpread4097x2896: { decodeProfile: { format: 'png'; encodedWidth: number; encodedHeight: number; allocationClass: 'scanline' } };
  };
  m03: {
    initial: MangaChapterResult;
    afterReimport: MangaChapterResult;
    renewed: MangaChapterResult;
    changedInserted: MangaChapterResult;
  };
};

function pageIdFor(chapterId: string, version: string, ordinal: number): string {
  const hash = createHash('sha256').update(`b2c:${chapterId}:${version}:${ordinal}`).digest('hex');
  return `mp1:${hash}`;
}

function makeIdentity(seed: string): { kind: 'request'; value: string } {
  return { kind: 'request', value: createHash('sha256').update(seed).digest('hex') };
}

function makeChapter(
  chapterId: string,
  chapterIndex: number,
  version: string,
  pageIdentities: string[],
  withResources: boolean,
  sourceRuleVersion: string = 'rule-v1',
  decodeRevision: string = 'identity-v1',
): MangaChapterResult {
  const pages: MangaManifestPage[] = pageIdentities.map((seed, ordinal) => {
    const pageId = pageIdFor(chapterId, version, ordinal);
    return {
      pageId,
      ordinal,
      resourceRef: `manga:${pageId}`,
      identity: makeIdentity(seed),
    };
  });
  return {
    chapterIndex,
    chapterTitle: `Chapter ${chapterIndex}`,
    cached: true,
    manifest: {
      chapter: { sourceId: 'src', bookId: 'book', chapterId },
      sourceRuleVersion,
      manifestVersion: version,
      decodeRevision,
      pages,
    },
    resources: withResources
      ? pages.map(page => ({ resourceRef: page.resourceRef, request: { url: `https://fixture.invalid/${chapterId}/${version}/${page.ordinal}.png` } }))
      : [],
  };
}

function sliceWindow(chapter: MangaChapterResult, start: number, limit: number) {
  const pages = chapter.manifest.pages.slice(start, start + limit);
  const refs = new Set(pages.map(p => p.resourceRef));
  return {
    ...chapter,
    pageStart: start,
    totalPages: chapter.manifest.pages.length,
    manifest: { ...chapter.manifest, pages },
    resources: chapter.resources.filter(r => refs.has(r.resourceRef)),
  };
}

async function setupHost(t: import('node:test').TestContext) {
  const parent = await mkdtemp(join(tmpdir(), 'reader-b2c-host-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const host = new ReadingBodyImageHost();
  host.configureDisplayCache(join(parent, 'cache'));
  host.configureMangaDisplayCache(parent, {
    reserveExternalWrite: async () => ({ release() {} }),
    recordMangaDisplayPublication: () => {},
  } as never);
  platform.b2cResolveFixture = undefined;
  platform.b2cBodyPixelMaps = 0;
  platform.b2cActivePixelMaps = 0;
  platform.b2cMaxActivePixelMaps = 0;
  platform.b2cDecodeRequests = [];
  return host;
}

// Authoritative decodeProfile & M03 chapter samples come from ./fixtures/b2c-core-rpc-samples.json
// generated by Reader-Core dispatch_remote (manga_b2c_tests.rs). Real ImageKit pixel decoding remains UNVERIFIED.
test('U-P0-6: 800x15000 full-frame WebP and progressive JPEG are safely admitted while oversized inputs stay rejected', async t => {
  const host = await setupHost(t);
  const owner = { sourceId: 's', bookId: 'b', chapterId: 'c', contentVersion: 'v1' };

  // 800x15000 full-frame WebP (12 MP RGBA = 48 MB + 4 MB tile <= 64 MiB serialized cap)
  platform.b2cBodyFixture = { width: 800, height: 15000, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp' };
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: coreRpcSamples.inspect.webp800x15000.decodeProfile,
  }));
  const webp = await host.loadMangaBytes(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 1), owner, undefined, 0);
  assert.equal(webp.intrinsicWidth, 800);
  assert.equal(webp.intrinsicHeight, 15000);
  assert.ok(webp.width * webp.height * 4 <= 4 * 1024 * 1024);
  host.release(webp.fileUri);

  // Oversized 2000x15000 WebP must still fail before PixelMap allocation
  const beforeOversizedWebp = platform.b2cBodyPixelMaps;
  platform.b2cBodyFixture = { width: 2000, height: 15000, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp' };
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { ...coreRpcSamples.inspect.webp800x15000.decodeProfile, encodedWidth: 2000 },
  }));
  await assert.rejects(host.loadMangaBytes(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 2), owner, undefined, 0), /MANGA_REGION_MEMORY_BUDGET/);
  assert.equal(platform.b2cBodyPixelMaps, beforeOversizedWebp);

  // 800x15000 progressive JPEG (fullFrame DCT 4:4:4 coeff + 4 MiB tile <= 80 MiB serialized cap)
  platform.b2cBodyFixture = { width: 800, height: 15000, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/jpeg' };
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: coreRpcSamples.inspect.jpegProgressive800x15000.decodeProfile,
  }));
  const jpeg = await host.loadMangaBytes(Uint8Array.of(0xff, 0xd8, 0xff, 0xc2, 1), owner, undefined, 0);
  assert.equal(jpeg.intrinsicWidth, 800);
  assert.equal(jpeg.intrinsicHeight, 15000);
  assert.ok(jpeg.width * jpeg.height * 4 <= 4 * 1024 * 1024);
  host.release(jpeg.fileUri);

  // Oversized 1200x15000 progressive JPEG must still fail before PixelMap allocation
  const beforeOversizedJpeg = platform.b2cBodyPixelMaps;
  platform.b2cBodyFixture = { width: 1200, height: 15000, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/jpeg' };
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { ...coreRpcSamples.inspect.jpegProgressive800x15000.decodeProfile, encodedWidth: 1200 },
  }));
  await assert.rejects(host.loadMangaBytes(Uint8Array.of(0xff, 0xd8, 0xff, 0xc2, 2), owner, undefined, 0), /MANGA_REGION_MEMORY_BUDGET/);
  assert.equal(platform.b2cBodyPixelMaps, beforeOversizedJpeg);

  // Oversized full-frame decodes must serialize so at most 1 allocates pixels at once.
  let callCount = 0;
  let releaseFirst!: () => void;
  const firstStarted = new Promise<void>(resolve => {
    platform.b2cBodyFixture = {
      width: 800, height: 15000, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp',
      onCreatePixelMap: async () => {
        if (++callCount === 1) {
          resolve();
          await new Promise<void>(done => { releaseFirst = done; });
        }
      },
    };
  });
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'webp', encodedWidth: 800, encodedHeight: 15000, allocationClass: 'fullFrame' },
  }));
  platform.b2cActivePixelMaps = 0;
  platform.b2cMaxActivePixelMaps = 0;
  const p1 = host.loadMangaBytes(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 3), owner, undefined, 0);
  const p2 = host.loadMangaBytes(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 4), owner, undefined, 0.5);
  await firstStarted;
  await setImmediate();
  assert.equal(callCount, 1);
  assert.equal(platform.b2cMaxActivePixelMaps, 1);
  releaseFirst();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(callCount, 2);
  assert.equal(platform.b2cMaxActivePixelMaps, 1);
  host.release(r1.fileUri);
  host.release(r2.fileUri);

  // Mutual exclusion between large (>32 MiB) full-frame decode and normal (<=32 MiB) manga decode in both directions.
  const largeBytes = Uint8Array.of(0x52, 0x49, 0x46, 0x46, 5);
  const normalBytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 5);
  let releaseLarge!: () => void;
  let normalEnteredDuringLarge = false;
  let largeActive = false;
  const largeStarted = new Promise<void>(resolve => {
    const largeFixture: SourceFixture = {
      width: 800, height: 15000, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp',
      onCreatePixelMap: async () => {
        largeActive = true;
        resolve();
        await new Promise<void>(done => { releaseLarge = done; });
        largeActive = false;
      },
    };
    const normalFixture: SourceFixture = {
      width: 800, height: 1200, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/png',
      onCreatePixelMap: async () => {
        if (largeActive) normalEnteredDuringLarge = true;
      },
    };
    platform.b2cResolveFixture = bytes => bytes[0] === 0x52 ? largeFixture : normalFixture;
  });
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: bytes[0] === 0x52
      ? { format: 'webp', encodedWidth: 800, encodedHeight: 15000, allocationClass: 'fullFrame' }
      : { format: 'png', encodedWidth: 800, encodedHeight: 1200, allocationClass: 'scanline' },
  }));
  platform.b2cActivePixelMaps = 0;
  platform.b2cMaxActivePixelMaps = 0;
  const largeP = host.loadMangaBytes(largeBytes, owner, undefined, 0);
  await largeStarted;
  const normalP = host.loadMangaBytes(normalBytes, owner, undefined, 0);
  await setImmediate();
  await setImmediate();
  assert.equal(normalEnteredDuringLarge, false, 'normal manga decode must wait while large full-frame decode is active');
  assert.equal(platform.b2cMaxActivePixelMaps, 1);
  releaseLarge();
  const [largeRes, normalRes] = await Promise.all([largeP, normalP]);
  assert.equal(normalEnteredDuringLarge, false);
  assert.equal(platform.b2cMaxActivePixelMaps, 1);
  host.release(largeRes.fileUri);
  host.release(normalRes.fileUri);

  // Reverse direction: large (>32 MiB) waits until an active normal (<=32 MiB) decode finishes.
  const normalBytes2 = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 6);
  const largeBytes2 = Uint8Array.of(0x52, 0x49, 0x46, 0x46, 6);
  let releaseNormal!: () => void;
  let largeEnteredDuringNormal = false;
  let normalActive = false;
  const normalStarted = new Promise<void>(resolve => {
    const normalFixture2: SourceFixture = {
      width: 800, height: 1200, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/png',
      onCreatePixelMap: async () => {
        normalActive = true;
        resolve();
        await new Promise<void>(done => { releaseNormal = done; });
        normalActive = false;
      },
    };
    const largeFixture2: SourceFixture = {
      width: 800, height: 15000, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp',
      onCreatePixelMap: async () => {
        if (normalActive) largeEnteredDuringNormal = true;
      },
    };
    platform.b2cResolveFixture = bytes => bytes[0] === 0x52 ? largeFixture2 : normalFixture2;
  });
  platform.b2cActivePixelMaps = 0;
  platform.b2cMaxActivePixelMaps = 0;
  const normalP2 = host.loadMangaBytes(normalBytes2, owner, undefined, 0);
  await normalStarted;
  const largeP2 = host.loadMangaBytes(largeBytes2, owner, undefined, 0);
  await setImmediate();
  await setImmediate();
  assert.equal(largeEnteredDuringNormal, false, 'large full-frame decode must wait while normal manga decode is active');
  assert.equal(platform.b2cMaxActivePixelMaps, 1);
  releaseNormal();
  const [normalRes2, largeRes2] = await Promise.all([normalP2, largeP2]);
  assert.equal(largeEnteredDuringNormal, false);
  assert.equal(platform.b2cMaxActivePixelMaps, 1);
  host.release(normalRes2.fileUri);
  host.release(largeRes2.fileUri);

  // Non-manga novel image decode must not be blocked behind an active large manga decode.
  let releaseLargeNovel!: () => void;
  let novelFinishedWhileLargeActive = false;
  const largeNovelStarted = new Promise<void>(resolve => {
    const largeFixture3: SourceFixture = {
      width: 800, height: 15000, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp',
      onCreatePixelMap: async () => {
        resolve();
        await new Promise<void>(done => { releaseLargeNovel = done; });
      },
    };
    const novelFixture: SourceFixture = {
      width: 600, height: 400, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/png',
    };
    platform.b2cResolveFixture = bytes => bytes[0] === 0x52 ? largeFixture3 : novelFixture;
  });
  const largeP3 = host.loadMangaBytes(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 7), owner, undefined, 0);
  await largeNovelStarted;
  const novelRes = await host.loadBytes(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 7));
  novelFinishedWhileLargeActive = true;
  assert.equal(novelFinishedWhileLargeActive, true, 'novel decode must bypass the manga mutual-exclusion gate');
  releaseLargeNovel();
  const largeRes3 = await largeP3;
  host.release(novelRes.fileUri);
  host.release(largeRes3.fileUri);
  platform.b2cResolveFixture = undefined;
});

test('U-P0-6: 4097px wide spread is downsampled cleanly to <=4096px while >16384px stays rejected', async t => {
  const host = await setupHost(t);
  const owner = { sourceId: 's', bookId: 'b', chapterId: 'spread', contentVersion: 'v1' };

  platform.b2cBodyFixture = { width: 4097, height: 2896, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/png' };
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: coreRpcSamples.inspect.pngSpread4097x2896.decodeProfile,
  }));
  const tile0 = await host.loadMangaBytes(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1), owner, undefined, 0);
  assert.equal(tile0.intrinsicWidth, 4097);
  assert.equal(tile0.intrinsicHeight, 2896);
  assert.equal(tile0.width, 4096);
  assert.equal(tile0.height, 254);
  assert.equal(tile0.regionY, 0);
  host.release(tile0.fileUri);

  // Tile 1 at source grid y=255 must advance to regionY=255 (not get stuck at 0 from scaled height 254)
  const tile1 = await host.loadMangaBytes(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1), owner, undefined, 255 / 2896);
  assert.equal(tile1.regionY, 255);
  host.release(tile1.fileUri);

  // WebP 4097px spread with +1 post-scale rounding must still stay <= 4096px output width
  platform.b2cBodyFixture = { width: 4097, height: 2896, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp', scaleDelta: 1 };
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'webp', encodedWidth: 4097, encodedHeight: 2896, allocationClass: 'fullFrame' },
  }));
  const webpSpread = await host.loadMangaBytes(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 9), owner, undefined, 0);
  assert.ok(webpSpread.width <= 4096);
  assert.equal(webpSpread.intrinsicWidth, 4097);
  host.release(webpSpread.fileUri);

  // >16384px wide stays rejected before pixel decode
  const before = platform.b2cBodyPixelMaps;
  platform.b2cBodyFixture = { width: 16385, height: 1000, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/png' };
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'png', encodedWidth: 16385, encodedHeight: 1000, allocationClass: 'scanline' },
  }));
  await assert.rejects(host.loadMangaBytes(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 2), owner, undefined, 0), /MANGA_REGION_OUT_OF_RANGE/);
  assert.equal(platform.b2cBodyPixelMaps, before);

  // MangaSessionController budget check must accept 4097px WebP spread at decodeWidth=4096 with -1 rounding (4094px),
  // while continuing to reject 4093px and 4097px.
  const spreadChapter = makeChapter('ch-spread', 0, 'v-spread', ['s0'], true);
  const checkSpreadWidth = async (candidateWidth: number): Promise<'ok' | 'budget'> => {
    let call = 0;
    const ctrl = new MangaSessionController({
      request: async () => assert.fail('unexpected RPC'),
      imageResources: createReadingImageResourcesFixture({
        loadReadingImage: async () => {
          const width = call++ === 0 ? 4095 : candidateWidth;
          return {
            pixelMap: undefined, fileUri: `file:///spread-${call}-${width}.webp`, width, height: 254,
            intrinsicWidth: 4097, intrinsicHeight: 2896, revision: `r${call}`,
          };
        },
      }),
    });
    try {
      await ctrl.openPrepared({
        chapter: sliceWindow(spreadChapter, 0, 1),
        progress: { token: { epoch: 1, revision: 0 }, location: null },
        targetOrdinal: 0,
        recoveryRequired: false,
      }, false);
      await ctrl.setTileWindow([{ ordinal: 0, tileIndex: 0, decodeWidth: 4096 }]);
      return ctrl.tile(0, 0)?.image?.fileUri === `file:///spread-2-${candidateWidth}.webp` ? 'ok' : 'budget';
    } finally {
      await ctrl.close();
    }
  };
  assert.equal(await checkSpreadWidth(4094), 'ok');
  assert.equal(await checkSpreadWidth(4095), 'ok');
  assert.equal(await checkSpreadWidth(4096), 'ok');
  assert.equal(await checkSpreadWidth(4093), 'budget');
  assert.equal(await checkSpreadWidth(4097), 'budget');

  // Wide 4097x1024 WebP raw strip (4097x255) with 256-byte DMA row stride alignment (16640 B/row = 4,243,200 B > 4 MiB)
  // must be admitted before downscaling, while >256B margin and logical overflow stay rejected.
  platform.b2cBodyFixture = {
    width: 4097, height: 1024, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp',
    rawRowPadding: 252, // 4097*4 = 16388 -> 16640 (256-byte aligned)
  };
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'webp', encodedWidth: 4097, encodedHeight: 1024, allocationClass: 'fullFrame' },
  }));
  const wideDmaAligned = await host.loadMangaBytes(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 12), owner, undefined, 0);
  assert.ok(wideDmaAligned.width <= 4096);
  assert.equal(wideDmaAligned.intrinsicWidth, 4097);
  assert.equal(wideDmaAligned.intrinsicHeight, 1024);
  host.release(wideDmaAligned.fileUri);

  // Excessive row stride (>256B padding per row) stays rejected.
  platform.b2cBodyFixture = {
    width: 4097, height: 1024, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp',
    rawRowPadding: 257,
  };
  await assert.rejects(host.loadMangaBytes(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 13), owner, undefined, 0), /MANGA_REGION_MEMORY_BUDGET/);

  // Non-wide 4096x256 WebP with even +8B padding stays rejected (no DMA margin outside wide pre-scale strips).
  platform.b2cBodyFixture = {
    width: 4096, height: 256, frames: 1, sizeReady: Promise.resolve(), mimeType: 'image/webp',
    rawRowPadding: 8,
  };
  host.setMangaMetadataInspector(async (bytes, sha256) => ({
    bytes: bytes.length, sha256, status: 'absent', orientation: null,
    decodeProfile: { format: 'webp', encodedWidth: 4096, encodedHeight: 256, allocationClass: 'fullFrame' },
  }));
  await assert.rejects(host.loadMangaBytes(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 14), owner, undefined, 0), /MANGA_REGION_MEMORY_BUDGET/);
});

test('M02: 3-page chapter with failed first page lets user turn to page 2 and locally retry page 1 without faking completion', async () => {
  const chapter = makeChapter('ch-m02', 0, 'v1', ['p0', 'p1', 'p2'], true);
  const entry: MangaPreparedEntry = {
    chapter: sliceWindow(chapter, 0, 3),
    progress: { token: { epoch: 1, revision: 0 }, location: null },
    targetOrdinal: 0,
    recoveryRequired: false,
  };
  let page0Calls = 0;
  let page1Calls = 0;
  const controller = new MangaSessionController({
    request: async () => assert.fail('unexpected RPC'),
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, _cv, url) => {
        if (url.endsWith('/0.png')) {
          page0Calls++;
          throw new Error('MANGA_REGION_MEMORY_BUDGET');
        }
        if (url.endsWith('/1.png')) page1Calls++;
        return { pixelMap: undefined, fileUri: `file:///${url.split('/').pop()}`, width: 800, height: 1200, intrinsicWidth: 800, intrinsicHeight: 1200, revision: 'r' };
      },
    }),
  });
  try {
    await controller.openPrepared(entry, false);
    assert.equal(controller.totalPages, 3);
    assert.equal(controller.displayedOrdinal, 0);
    assert.equal(controller.pageGeometry(0), undefined);
    assert.equal(controller.visiblePages()[0]?.status, 'failed');

    await controller.selectPage(1);
    assert.equal(controller.displayedOrdinal, 1);
    assert.ok(controller.pageGeometry(1));
    assert.equal(controller.visiblePages()[0]?.status, 'ready');
    assert.equal(page1Calls, 1);

    // Turning back to page 0 retries only page 0 and preserves failed state without faking ready
    await controller.selectPage(0);
    assert.equal(controller.visiblePages()[0]?.status, 'failed');
    assert.equal(page0Calls, 2);
    assert.equal(page1Calls, 1);
  } finally {
    await controller.close();
  }

  // Static shell pre-check only: native ArkUI rendering, touch gestures, and sheet interaction remain UNVERIFIED.
  const surface = await readFile(new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url), 'utf8');
  const buildStart = surface.indexOf('  build() {');
  assert.ok(buildStart >= 0, 'build() must exist');
  const elseStart = surface.indexOf('if (this.hasViewportGeometry(this.revision)) {', buildStart);
  const elseEnd = surface.indexOf('if (this.controls && !this.directory && !this.isFatalOpenError()) {', elseStart);
  assert.ok(elseStart >= 0 && elseEnd > elseStart);
  const noGeometryBranch = surface.slice(elseStart, elseEnd);
  assert.match(noGeometryBranch, /\.onClick\(\(\):\s*void\s*=>\s*\{\s*this\.toggleControls\(\);\s*\}\)/,
    'no-geometry failure view must wire tap-to-toggle controls');
  assert.match(noGeometryBranch, /\.parallelGesture\([\s\S]*this\.handlePagePanStart\(true\)[\s\S]*this\.handlePagePanEnd\(true\)/,
    'no-geometry failure view must wire swipe gesture to turn past failed page');
  const exitStart = surface.indexOf('private async exit(');
  const exitEnd = surface.indexOf('private fail(', exitStart);
  assert.ok(exitStart >= 0 && exitEnd > exitStart);
  const exitBody = surface.slice(exitStart, exitEnd);
  const exitGuardMatch = /if\s*\(([^)]+)\)\s*return;/.exec(exitBody);
  assert.ok(exitGuardMatch, 'exit() guard clause must exist');
  assert.doesNotMatch(exitGuardMatch[1], /\bthis\.busy\b/, 'exit() guard must not swallow user exit while this.busy is true');
  // TEST-0B-1: The legacy assertion requiring immediate onBack() whenever wasBusy is true conflicts with M4-1
  // (non-write busy states are cancellable, while critical save/release must finish before onBack()).
  // Full behavioral M4-1 red/green probes live in tests/probes/manga-exit-busy.probe.ts.
});

test('M03: descriptor renewal accepts new manifestVersion only when all pages match identically', async () => {
  // Case 0: Authoritative Core dispatch_remote samples from re-import refresh (afterReimport -> renewed vs changedInserted).
  const coreAfterReimport = coreRpcSamples.m03.afterReimport;
  const coreRenewed = coreRpcSamples.m03.renewed;
  const coreChangedInserted = coreRpcSamples.m03.changedInserted;
  let coreRefreshCalls = 0;
  const coreController = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: JsonObject) => {
      if (method === 'cache.book.status') {
        return { data: { sourceId: coreAfterReimport.manifest.chapter.sourceId, bookId: coreAfterReimport.manifest.chapter.bookId,
          chapters: [{ chapterIndex: 0, title: 'Ch 1', url: coreAfterReimport.manifest.chapter.chapterId }] } } as never;
      }
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') {
        coreRefreshCalls++;
        return { data: coreRenewed } as never;
      }
      throw new Error(`unexpected ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, version, _u, _base, allowNetwork, _cur, ref) => {
        if (!allowNetwork) throw new Error('REMOTE_READING_IMAGE_NOT_DOWNLOADED');
        return { pixelMap: undefined, fileUri: `file:///${version}-${ref?.slice(-6)}.png`, width: 600, height: 800,
          intrinsicWidth: 600, intrinsicHeight: 800, revision: 'r' };
      },
    }),
  });
  try {
    await coreController.openPrepared({
      chapter: sliceWindow(coreAfterReimport, 0, coreAfterReimport.manifest.pages.length),
      progress: { token: { epoch: 1, revision: 0 }, location: null },
      targetOrdinal: 0,
      recoveryRequired: false,
    }, false);
    assert.equal(coreRefreshCalls, 1);
    assert.ok(coreController.tile(0, 0)?.image?.fileUri.startsWith(`file:///${coreRenewed.manifest.manifestVersion}-`));
  } finally {
    await coreController.close();
  }
  const coreRejectController = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: JsonObject) => {
      if (method === 'cache.book.status') {
        return { data: { sourceId: coreAfterReimport.manifest.chapter.sourceId, bookId: coreAfterReimport.manifest.chapter.bookId,
          chapters: [{ chapterIndex: 0, title: 'Ch 1', url: coreAfterReimport.manifest.chapter.chapterId }] } } as never;
      }
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') return { data: coreChangedInserted } as never;
      throw new Error(`unexpected ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, _v, _u, _base, allowNetwork) => {
        if (!allowNetwork) throw new Error('REMOTE_READING_IMAGE_NOT_DOWNLOADED');
        return { pixelMap: undefined, fileUri: 'file:///bad.png', width: 600, height: 800, revision: 'r' };
      },
    }),
  });
  try {
    await coreRejectController.openPrepared({
      chapter: sliceWindow(coreAfterReimport, 0, coreAfterReimport.manifest.pages.length),
      progress: { token: { epoch: 1, revision: 0 }, location: null },
      targetOrdinal: 0,
      recoveryRequired: false,
    }, false);
    assert.equal(coreRejectController.tile(0, 0)?.image, undefined);
    assert.equal(coreRejectController.tile(0, 0)?.error, 'REMOTE_READING_IMAGE_NOT_DOWNLOADED');
  } finally {
    await coreRejectController.close();
  }

  // Case 1: Controller with partial 3-page window out of 5 pages; source re-imported (resources wiped) -> Core returns v2 with matching identities
  const v1 = makeChapter('ch-m03', 0, 'manga-v1-1', ['a', 'b', 'c', 'd', 'e'], false);
  const v2 = makeChapter('ch-m03', 0, 'manga-v1-2', ['a', 'b', 'c', 'd', 'e'], true);
  const entry: MangaPreparedEntry = {
    chapter: sliceWindow(v1, 0, 3),
    progress: { token: { epoch: 1, revision: 0 }, location: null },
    targetOrdinal: 0,
    recoveryRequired: false,
  };
  let refreshPolicyCalls = 0;
  const loadedFrom: Array<{ version: string; ref: string }> = [];
  const controller = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: JsonObject) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'src', bookId: 'book', chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'ch-m03' }] } } as never;
      if (method === 'manga.pages.window') {
        return { data: sliceWindow(v1, Number(params['start']), Number(params['limit'])) } as never;
      }
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') {
        refreshPolicyCalls++;
        return { data: v2 } as never;
      }
      if (method === 'reading.progress.get') return { data: entry.progress } as never;
      throw new Error(`unexpected ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, version, _url, _base, allowNetwork, _cur, ref) => {
        if (!allowNetwork) throw new Error('REMOTE_READING_IMAGE_NOT_DOWNLOADED');
        loadedFrom.push({ version, ref: ref ?? '' });
        return { pixelMap: undefined, fileUri: `file:///${version}.png`, width: 600, height: 800, intrinsicWidth: 600, intrinsicHeight: 800, revision: 'r' };
      },
    }),
  });
  try {
    await controller.openPrepared(entry, false);
    assert.equal(refreshPolicyCalls, 1);
    assert.equal(controller.tile(0, 0)?.image?.fileUri, 'file:///manga-v1-2.png');
    assert.deepEqual(loadedFrom, [{ version: 'manga-v1-2', ref: v2.manifest.pages[0].resourceRef }]);
  } finally {
    await controller.close();
  }

  // Case 2: Hidden page outside the 3-page window actually changed -> must reject renewal!
  const v2ChangedHidden = makeChapter('ch-m03', 0, 'manga-v1-3', ['a', 'b', 'c', 'd', 'CHANGED'], true);
  const controllerChanged = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: JsonObject) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'src', bookId: 'book', chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'ch-m03' }] } } as never;
      if (method === 'manga.pages.window') return { data: sliceWindow(v1, Number(params['start']), Number(params['limit'])) } as never;
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') return { data: v2ChangedHidden } as never;
      throw new Error(`unexpected ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, _v, _u, _base, allowNetwork) => {
        if (!allowNetwork) throw new Error('REMOTE_READING_IMAGE_NOT_DOWNLOADED');
        return { pixelMap: undefined, fileUri: 'file:///bad.png', width: 600, height: 800, revision: 'r' };
      },
    }),
  });
  try {
    await controllerChanged.openPrepared(entry, false);
    assert.equal(controllerChanged.tile(0, 0)?.image, undefined);
    assert.equal(controllerChanged.tile(0, 0)?.error, 'REMOTE_READING_IMAGE_NOT_DOWNLOADED');
  } finally {
    await controllerChanged.close();
  }

  // Case 3: Coordinator materialize accepts equivalent v2 renewal, switches lease to v2, and completes v2.
  const matV1 = makeChapter('ch-m03-mat', 0, 'manga-v1-10', ['x', 'y'], false);
  const matV2 = makeChapter('ch-m03-mat', 0, 'manga-v1-11', ['x', 'y'], true);
  const preparedTokens: string[] = [];
  const abortedTokens: string[] = [];
  const completedTokens: Array<{ token: string; version: string; refs: string[] }> = [];
  let offlineMarkedVersion = '';
  const coordRuntime = {
    supportsCoreCapability: () => true,
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      isMangaPreparationForeground: () => true,
    }) as never,
    requestBook: async (method: string, params: JsonObject) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'src', bookId: 'book', chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'ch-m03-mat' }] } } as never;
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') return { data: matV2 } as never;
      if (method === 'manga.cache.materialization.prepare') {
        const version = String(params['manifestVersion']);
        const token = `tok-${version}`;
        preparedTokens.push(token);
        return { data: { token, chapter: params['chapter'], manifestVersion: version, intent: params['intent'] } } as never;
      }
      if (method === 'manga.cache.materialization.complete') {
        completedTokens.push({ token: String(params['token']), version: String(params['manifestVersion']), refs: params['resourceRefs'] as string[] });
        return { data: { completed: true, manifestVersion: params['manifestVersion'] } } as never;
      }
      throw new Error(`unexpected requestBook ${method}`);
    },
    request: async (method: string, params: JsonObject) => {
      if (method === 'manga.cache.materialization.abort') {
        abortedTokens.push(String(params['token']));
        return { data: { aborted: true } } as never;
      }
      throw new Error(`unexpected request ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      prefetchReadingImage: async (identity, _cur, _rule, allowNetwork) => {
        if (!allowNetwork) throw new Error('REMOTE_READING_IMAGE_NOT_DOWNLOADED');
        assert.equal(identity.contentVersion, 'manga-v1-11');
      },
      markOfflineImageChapterComplete: async (identity) => { offlineMarkedVersion = identity.contentVersion; },
      isOfflineImageChapterComplete: async (identity) => identity.contentVersion === 'manga-v1-11',
    }),
  } satisfies ConstructorParameters<typeof MangaSessionController>[0];
  await MangaChapterPreparationCoordinator.forRuntime(coordRuntime).prepareDownload(matV1, 2, () => true);
  assert.deepEqual(preparedTokens, ['tok-manga-v1-10', 'tok-manga-v1-11']);
  assert.deepEqual(abortedTokens, ['tok-manga-v1-10']);
  assert.equal(offlineMarkedVersion, 'manga-v1-11');
  assert.deepEqual(completedTokens, [{
    token: 'tok-manga-v1-11',
    version: 'manga-v1-11',
    refs: matV2.manifest.pages.map(p => p.resourceRef),
  }]);

  // Case 4: Coordinator materialize rejects true page insertion (2 -> 3 pages)
  const matV2Inserted = makeChapter('ch-m03-mat', 0, 'manga-v1-12', ['x', 'inserted', 'y'], true);
  const rejectRuntime = {
    supportsCoreCapability: () => true,
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      isMangaPreparationForeground: () => true,
    }) as never,
    requestBook: async (method: string, params: JsonObject) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'src', bookId: 'book', chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'ch-m03-mat' }] } } as never;
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') return { data: matV2Inserted } as never;
      if (method === 'manga.cache.materialization.prepare') {
        return { data: { token: 'tok-ins', chapter: params['chapter'], manifestVersion: params['manifestVersion'], intent: params['intent'] } } as never;
      }
      throw new Error(`unexpected requestBook ${method}`);
    },
    request: async (method: string) => {
      if (method === 'manga.cache.materialization.abort') return { data: { aborted: true } } as never;
      throw new Error(`unexpected request ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      prefetchReadingImage: async (_id, _c, _r, allowNetwork) => {
        if (!allowNetwork) throw new Error('REMOTE_READING_IMAGE_NOT_DOWNLOADED');
      },
    }),
  } satisfies ConstructorParameters<typeof MangaSessionController>[0];
  await assert.rejects(
    MangaChapterPreparationCoordinator.forRuntime(rejectRuntime).prepareDownload(matV1, 2, () => true),
    /MANGA_SESSION_CONTENT_CHANGED/,
  );
});

test('M04: unresolved chapter replacement never jumps to pages[0], supports cancel, and honors explicit target page selection', async () => {
  const oldPages = Array.from({ length: 10 }, (_, i) => `old-${i}`);
  const newPages = ['inserted', ...oldPages];
  const oldChapter = makeChapter('ch-m04', 0, 'v1', oldPages, true);
  const newChapter = makeChapter('ch-m04', 0, 'v2', newPages, true);
  const savedLocation = {
    kind: 'manga' as const,
    chapter: oldChapter.manifest.chapter,
    manifestVersion: 'v1',
    pageId: oldChapter.manifest.pages[7].pageId,
    pageOrdinalFallback: 7,
    x: 0.25,
    y: 0.4,
    progressRevision: 3,
  };
  const progress = { token: { epoch: 1, revision: 3 }, location: savedLocation };
  const entry: MangaPreparedEntry = {
    chapter: sliceWindow(oldChapter, 0, 10),
    progress,
    targetOrdinal: 7,
    recoveryRequired: false,
  };
  const loadedUrls: string[] = [];
  const controller = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: JsonObject) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'src', bookId: 'book', chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'ch-m04' }] } } as never;
      if (method === 'reading.progress.get') return { data: progress } as never;
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') {
        return {
          data: {
            ...newChapter,
            anchorMapping: {
              status: 'approximate',
              reason: 'pageRemovedOrResourceChanged',
              fromManifestVersion: 'v1',
              fromPageId: oldChapter.manifest.pages[7].pageId,
            },
          },
        } as never;
      }
      throw new Error(`unexpected ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, _v, url) => {
        loadedUrls.push(url);
        return { pixelMap: undefined, fileUri: `file:///${url.split('/').pop()}`, width: 600, height: 800, intrinsicWidth: 600, intrinsicHeight: 800, revision: 'r' };
      },
    }),
  });
  try {
    await controller.openPrepared(entry, false);
    assert.equal(controller.displayedOrdinal, 7);

    await controller.refreshChapter(7);
    assert.equal(controller.replacementRecoveryRequired, true);
    assert.equal(controller.recoveryRequired, true);
    assert.equal(controller.displayedOrdinal, 7);
    assert.deepEqual(controller.savedLocation, savedLocation);

    // Calling confirmReplacement without explicit target must reject and keep old chapter/position.
    await assert.rejects(controller.confirmReplacement(), /MANGA_REFRESH_TARGET_REQUIRED/);
    assert.equal(controller.replacementRecoveryRequired, true);
    assert.equal(controller.chapter?.manifest.manifestVersion, 'v1');
    assert.equal(controller.displayedOrdinal, 7);
    assert.deepEqual(controller.savedLocation, savedLocation);

    // Cancel keeps old chapter and exact old coordinates.
    controller.cancelReplacement();
    assert.equal(controller.replacementRecoveryRequired, false);
    assert.equal(controller.recoveryRequired, false);
    assert.equal(controller.chapter?.manifest.manifestVersion, 'v1');
    assert.equal(controller.displayedOrdinal, 7);
    assert.deepEqual(controller.savedLocation, savedLocation);

    // Refresh again and explicitly choose page ordinal 8 (new page 9).
    await controller.refreshChapter(7);
    assert.equal(controller.replacementRecoveryRequired, true);
    await controller.confirmReplacement(8);
    assert.equal(controller.replacementRecoveryRequired, false);
    assert.equal(controller.chapter?.manifest.manifestVersion, 'v2');
    assert.equal(controller.displayedOrdinal, 8);
    assert.equal(controller.savedLocation?.pageId, newChapter.manifest.pages[8].pageId);
  } finally {
    await controller.close();
  }

  // Prior unconfirmed recovery must survive cancelReplacement() instead of being wiped to false.
  const priorRecoveryController = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: JsonObject) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'src', bookId: 'book', chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'ch-m04' }] } } as never;
      if (method === 'reading.progress.get') return { data: progress } as never;
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') {
        return {
          data: {
            ...newChapter,
            anchorMapping: {
              status: 'approximate',
              reason: 'pageRemovedOrResourceChanged',
              fromManifestVersion: 'v1',
              fromPageId: oldChapter.manifest.pages[7].pageId,
            },
          },
        } as never;
      }
      throw new Error(`unexpected ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, _v, url) => ({
        pixelMap: undefined, fileUri: `file:///${url.split('/').pop()}`, width: 600, height: 800,
        intrinsicWidth: 600, intrinsicHeight: 800, revision: 'r',
      }),
    }),
  });
  try {
    await priorRecoveryController.openPrepared({ ...entry, recoveryRequired: true }, false);
    assert.equal(priorRecoveryController.recoveryRequired, true);
    await priorRecoveryController.refreshChapter(7);
    assert.equal(priorRecoveryController.replacementRecoveryRequired, true);
    priorRecoveryController.cancelReplacement();
    assert.equal(priorRecoveryController.replacementRecoveryRequired, false);
    assert.equal(priorRecoveryController.recoveryRequired, true, 'cancelReplacement must preserve pre-existing recoveryRequired');
  } finally {
    await priorRecoveryController.close();
  }

  // Static shell pre-check only: native ArkUI sheet presentation/interaction remains UNVERIFIED.
  const surface = await readFile(new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url), 'utf8');
  const sheetBodyStart = surface.indexOf('@Builder private replacementTargetSheetBody()');
  const sheetBodyEnd = surface.indexOf('@Builder private recoveryRequiredBanner()', sheetBodyStart);
  assert.ok(sheetBodyStart >= 0 && sheetBodyEnd > sheetBodyStart);
  const sheetBody = surface.slice(sheetBodyStart, sheetBodyEnd);
  assert.match(sheetBody, /this\.replacementTargetSheet = false;\s*this\.syncWindow\(\);\s*void this\.act\([\s\S]*await this\.controller\?\.confirmReplacement\(page\.ordinal\);/,
    'replacementTargetSheet must close before confirming so confirm errors stay visible on actionErrorBanner');
  assert.match(sheetBody, /Button\('打开目录'[\s\S]*?this\.cancelPendingReplacement\(\);/,
    'opening directory from replacementTargetSheet must cancel pendingReplacement');
  assert.match(sheetBody, /Button\('取消更新'[\s\S]*?this\.cancelPendingReplacement\(\);/,
    'cancelling replacementTargetSheet must call cancelPendingReplacement()');
});

test('M05: chapter refresh failure on healthy tile keeps old tile intact and retry routes to a second chapter refresh', async () => {
  const chapter = makeChapter('ch-m05', 0, 'v1', ['p0'], true);
  const progress = { token: { epoch: 1, revision: 0 }, location: null };
  let refreshCount = 0;
  let imageLoads = 0;
  const controller = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: JsonObject) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'src', bookId: 'book', chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'ch-m05' }] } } as never;
      if (method === 'reading.progress.get') return { data: progress } as never;
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') {
        refreshCount++;
        if (refreshCount === 1) throw new Error('NETWORK_TIMEOUT');
        return { data: chapter } as never;
      }
      throw new Error(`unexpected ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async () => {
        imageLoads++;
        return { pixelMap: undefined, fileUri: 'file:///healthy.png', width: 600, height: 800, intrinsicWidth: 600, intrinsicHeight: 800, revision: 'r' };
      },
    }),
  });
  try {
    await controller.openPrepared({ chapter: sliceWindow(chapter, 0, 1), progress, targetOrdinal: 0, recoveryRequired: false }, false);
    assert.equal(imageLoads, 1);
    await assert.rejects(controller.refreshChapter(0), /NETWORK_TIMEOUT/);
    assert.equal(refreshCount, 1);
    // Old tile stays healthy -> tile retry does nothing (root cause of M05).
    await controller.retryTile(0, 0);
    assert.equal(refreshCount, 1);
    assert.equal(imageLoads, 1);

    // Retrying the chapter refresh issues a second refresh request.
    await controller.refreshChapter(0);
    assert.equal(refreshCount, 2);
  } finally {
    await controller.close();
  }

  // Static shell pre-check only: native ArkUI banner/state interaction remains UNVERIFIED.
  const surface = await readFile(new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url), 'utf8');
  assert.match(surface, /if \(scope === 'chapterRefresh'\) \{\s*await this\.performChapterRefresh\(page\);\s*return;\s*\}/,
    'retry() must dispatch chapterRefresh scope to performChapterRefresh(page)');
  assert.match(surface, /const scope = this\.actionErrorScope;\s*if \(this\.requiresLogin\(this\.error\) \|\| scope === 'chapterRefresh'\) \{\s*this\.retry\(this\.ordinal\(this\.revision\), 0, this\.error, scope\);/,
    'no-geometry ReaderPageState.onAction must forward chapterRefresh scope to retry()');
  const failStart = surface.indexOf('private fail(');
  const failEnd = surface.indexOf('private closeDirectory(', failStart);
  assert.ok(failStart >= 0 && failEnd > failStart);
  const failBody = surface.slice(failStart, failEnd);
  const scopeAssignments = failBody.match(/this\.actionErrorScope = scope;/g) ?? [];
  assert.equal(scopeAssignments.length, 2, 'fail() must preserve scope in both geometry and no-geometry branches');
  assert.match(surface, /else if \(this\.error\.length === 0\) \{\s*this\.error = outcome\.preservedErrorCode;\s*this\.actionErrorScope = scope;\s*\}/,
    'login-cancel recovery in no-geometry branch must preserve actionErrorScope');
  const bannerStart = surface.indexOf('@Builder private actionErrorBanner()');
  const bannerEnd = surface.indexOf("if (this.hasViewportGeometry(this.revision)) {", bannerStart);
  assert.ok(bannerStart >= 0 && bannerEnd > bannerStart);
  const bannerBody = surface.slice(bannerStart, bannerEnd);
  const retryClickMatch = /const scope = this\.actionErrorScope;([\s\S]*?)this\.retry\(/.exec(bannerBody);
  assert.ok(retryClickMatch, 'actionErrorBanner retry button must capture actionErrorScope before calling retry()');
  assert.doesNotMatch(retryClickMatch[1], /this\.actionError\s*=|this\.actionErrorScope\s*=/,
    'actionErrorBanner retry button must keep actionError and actionErrorScope until retry succeeds');
});

test('M10: A->B->C->D keeps active chapter at chapter priority and at most 2 left chapters at background priority', async () => {
  const chapters = ['A', 'B', 'C', 'D'].map((name, index) => makeChapter(name, index, `v-${name}`, [`${name}-0`, `${name}-1`], true));
  const gates = new Map<string, () => void>();
  const started: Array<{ chapterId: string; page: number; priority: string }> = [];
  const aborted: string[] = [];
  const completed: string[] = [];
  let foreground = true;

  const runtime = {
    supportsCoreCapability: () => true,
    requestBook: async (method: string, params: JsonObject) => {
      if (method === 'manga.session.runtime') return { data: { runtimeEpoch: 1 } } as never;
      if (method === 'manga.session.replace') return { data: { protected: (params['chapters'] as unknown[]).length, runtimeEpoch: 1 } } as never;
      if (method === 'manga.pages.window') {
        const ch = chapters.find(c => c.manifest.chapter.chapterId === params['chapterId'])!;
        return { data: sliceWindow(ch, Number(params['start']), Number(params['limit'])) } as never;
      }
      if (method === 'manga.cache.materialization.prepare') {
        const ch = params['chapter'] as { chapterId: string };
        return { data: { token: `tok-${ch.chapterId}`, chapter: ch, manifestVersion: params['manifestVersion'], intent: params['intent'] } } as never;
      }
      if (method === 'manga.cache.materialization.complete') {
        completed.push(String(params['manifestVersion']));
        return { data: { completed: true, manifestVersion: params['manifestVersion'] } } as never;
      }
      throw new Error(`unexpected requestBook ${method}`);
    },
    request: async (method: string, params: JsonObject) => {
      if (method === 'manga.cache.materialization.abort') {
        aborted.push(String(params['token']));
        return { data: { aborted: true } } as never;
      }
      if (method === 'manga.session.release') return { data: { released: true } } as never;
      throw new Error(`unexpected request ${method}`);
    },
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      isMangaPreparationForeground: () => foreground,
    }) as never,
    imageResources: createReadingImageResourcesFixture({
      prefetchReadingImage: async (identity, isCurrent, _rule, _allowNetwork, priority) => {
        const page = Number(identity.imageUrl.split('/').pop()?.split('.')[0] ?? 0);
        const key = `${identity.chapterId}:${page}`;
        started.push({ chapterId: identity.chapterId ?? '', page, priority: priority ?? '' });
        if (isCurrent?.() === false) throw new Error('MANGA_SESSION_CANCELLED');
        await new Promise<void>(resolve => { gates.set(key, resolve); });
        if (isCurrent?.() === false) throw new Error('MANGA_SESSION_CANCELLED');
      },
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => true,
    }),
  } satisfies ConstructorParameters<typeof MangaSessionController>[0];

  const coord = MangaChapterPreparationCoordinator.forRuntime(runtime);
  const openAndStart = async (ch: MangaChapterResult) => {
    await coord.activate(ch, 2, () => true, true, () => true);
    coord.startCurrent(ch);
    await setImmediate();
    await setImmediate();
  };

  await openAndStart(chapters[0]); // A active
  await openAndStart(chapters[1]); // B active, A left #1
  await openAndStart(chapters[2]); // C active, B left #1, A left #2
  assert.equal(started.find(s => s.chapterId === 'A' && s.page === 0)?.priority, 'chapter');
  assert.equal(started.find(s => s.chapterId === 'B' && s.page === 0)?.priority, 'chapter');
  assert.equal(started.find(s => s.chapterId === 'C' && s.page === 0)?.priority, 'chapter');

  // Advance page 0 of A, B, C: A and B MUST keep running at 'background' priority while C stays 'chapter'!
  gates.get('A:0')?.();
  gates.get('B:0')?.();
  gates.get('C:0')?.();
  await setImmediate();
  await setImmediate();
  await setImmediate();
  assert.equal(started.find(s => s.chapterId === 'A' && s.page === 1)?.priority, 'background', 'A must continue at low priority after A->B->C');
  assert.equal(started.find(s => s.chapterId === 'B' && s.page === 1)?.priority, 'background', 'B must continue at low priority after B->C');
  assert.equal(started.find(s => s.chapterId === 'C' && s.page === 1)?.priority, 'chapter', 'C must stay at chapter priority');

  // Open D -> A leaves the 3-chapter window [D, C, B] and must abort its lease while B and C continue!
  await openAndStart(chapters[3]);
  gates.get('A:1')?.();
  await setImmediate();
  await setImmediate();
  assert.ok(aborted.includes('tok-A'), 'A must pause and abort lease once evicted by D');
  assert.ok(!aborted.includes('tok-B') && !aborted.includes('tok-C'), 'B and C must remain in the 3-chapter window');

  const waitFor = async (predicate: () => boolean, label: string): Promise<void> => {
    const deadline = Date.now() + 2000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
      await new Promise<void>(resolve => setTimeout(resolve, 5));
    }
  };

  // OS background pauses automatic backfill and aborts its lease; returning foreground + networkChanged() resumes it.
  foreground = false;
  gates.get('D:0')?.();
  await waitFor(() => aborted.includes('tok-D'), 'D lease abort on OS background');
  assert.equal(started.find(s => s.chapterId === 'D' && s.page === 1), undefined,
    'backgrounded reader must pause before launching D page 1');
  gates.delete('D:0');
  foreground = true;
  coord.networkChanged();
  await waitFor(() => gates.has('D:0'), 'D page 0 relaunch on foreground resume');
  assert.equal(started.filter(s => s.chapterId === 'D' && s.page === 0).at(-1)?.priority, 'chapter');

  // Explicit download remains independent when reading closes
  gates.delete('A:0');
  gates.delete('A:1');
  foreground = false;
  gates.get('B:1')?.();
  gates.get('C:1')?.();
  gates.get('D:0')?.();
  await coord.close();
  assert.ok(aborted.includes('tok-D'), 'closing reader must pause active automatic backfill');
  foreground = true;
  const dlPromise = coord.prepareDownload(chapters[0], 2, () => true);
  await new Promise<void>(resolve => {
    const check = () => {
      if (gates.has('A:0')) resolve();
      else setTimeout(check, 5);
    };
    check();
  });
  assert.ok(!completed.includes('v-D'));
  gates.get('A:0')?.();
  await new Promise<void>(resolve => {
    const check = () => {
      if (gates.has('A:1')) resolve();
      else setTimeout(check, 5);
    };
    check();
  });
  gates.get('A:1')?.();
  await dlPromise;
});
