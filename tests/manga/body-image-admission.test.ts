import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';

type SourceFixture = { width: number; height: number; frames: number; sizeReady: Promise<void> };
const platform = globalThis as typeof globalThis & {
  readerBodyFixture: SourceFixture;
  readerBodySources: number;
  readerBodyPixelMaps: number;
};
const imageModule = `
  export const image = {
    PixelMapFormat: { RGBA_8888: 3 }, DecodingDynamicRange: { SDR: 1 }, CropAndScaleStrategy: { CROP_FIRST: 0 },
    createImageSource() {
      globalThis.readerBodySources++;
      const { width, height, frames, sizeReady } = globalThis.readerBodyFixture;
      const info = { size: { width, height }, mimeType: 'image/png' };
      return {
        async getImageInfo() { await sizeReady; return info; },
        async getFrameCount() { return frames; },
        async createPixelMap() {
          globalThis.readerBodyPixelMaps++;
          return { async getImageInfo() { return { ...info, pixelFormat: 3 }; }, getBytesNumberPerRow() { return width * 4; },
            getPixelBytesNumber() { return width * height * 4; }, async release() {} };
        },
        async release() {},
      };
    },
  };
`;
const portModules = new Map<string, string>([
  ['@kit.ImageKit', imageModule],
  ['@kit.PerformanceAnalysisKit', 'export const hilog = {};'],
  ['@ohos.hilog', 'export default {};'],
  ['@ohos.util', `export default { LRUCache: class extends Map { constructor() { super(); } put(key, value) { this.set(key, value); } },
    TextEncoder: class { encodeInto(text) { return new globalThis.TextEncoder().encode(text); } },
    TextDecoder: { create: () => ({ decodeToString: value => new globalThis.TextDecoder().decode(value) }) } };`],
  ['@ohos.file.fs', `import * as fs from 'node:fs/promises';
    export default { OpenMode: { CREATE: 1, READ_WRITE: 2, TRUNC: 4 },
      mkdir: (path, recursive) => fs.mkdir(path, { recursive }), listFile: fs.readdir, rename: fs.rename, unlink: fs.unlink,
      stat: async path => { try { return await fs.stat(path); } catch (error) { if (error.code === 'ENOENT') error.message = 'ENOENT'; throw error; } },
      open: async path => { const fd = await fs.open(path, 'w'); return { fd }; }, write: async (fd, bytes) => (await fd.write(new Uint8Array(bytes))).bytesWritten,
      fsync: fd => fd.sync(), close: file => file.fd.close() };`],
  ['@ohos.file.statvfs', 'export default {};'],
  ['@ohos.security.cryptoFramework', `import { createHash } from 'node:crypto';
    export default { createMd: () => { const hash = createHash('sha256'); return { update: ({ data }) => hash.update(data),
      digest: () => ({ data: hash.digest() }) }; } };`],
  ['@ohos.net.http', 'export default {};'],
  ['@kit.RemoteCommunicationKit', 'export const rcp = {};'],
  ['@ohos.net.connection', 'export default {};'],
  ['@ohos.url', 'export default {};'],
  ['@ohos.security.asset', 'export default {};'],
  ['@ohos.xml', 'export default {};'],
  ['@reader/core-harmony', 'export function encodeSharedText() { throw Error("decode validation has no Core or transport call"); }'],
]);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const port = portModules.get(specifier);
    return port === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
  },
});
const { ReadingBodyImageHost, ReadingImagePresentationPolicyError } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingBodyImageHost.ts');
const { bindMangaAtomicPayloadReader } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
hooks.deregister();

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

test('persistent manga tiles survive lease release, hit on normalized regionY, and evict via removeMangaDerived', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'reader-manga-display-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const cache = join(parent, 'cache'), legacy = join(parent, 'reader-manga-display-v1');
  bindMangaAtomicPayloadReader(async (path) => readFile(path));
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
