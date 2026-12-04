import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const files = new Map<string, { size: number; mtimeNs: bigint; inode: bigint }>();
const directories = new Map<string, string[]>();
const unlinked: string[] = [];

const fsStub = `
  const state = globalThis.__READER_STORAGE_TEST_FS__;
  export default {
    OpenMode: { CREATE: 1, READ_WRITE: 2, TRUNC: 4 },
    async access(path) { return state.files.has(path) || state.directories.has(path); },
    async stat(path) {
      const f = state.files.get(path);
      if (f) return { size: f.size, mtimeNs: f.mtimeNs, ctimeNs: f.mtimeNs, ino: f.inode, isFile: () => true, isDirectory: () => false };
      if (state.directories.has(path)) return { size: 0, mtimeNs: 0n, ctimeNs: 0n, ino: 1n, isFile: () => false, isDirectory: () => true };
      const err = new Error('ENOENT'); err.code = 13900002; throw err;
    },
    async listFile(dir) { return state.directories.get(dir) ?? []; },
    async unlink(path) { state.unlinked.push(path); state.files.delete(path); },
  };
`;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@ohos.file.fs') {
      return { url: `data:text/javascript,${encodeURIComponent(fsStub)}`, shortCircuit: true };
    }
    if (specifier === '@ohos.util') {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          export default {
            LRUCache: class extends Map { constructor() { super(); } remove(key) { this.delete(key); } },
            TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
            TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
          };
        `)}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@kit.PerformanceAnalysisKit') {
      return { url: `data:text/javascript,${encodeURIComponent('export const hilog = { info() {}, warn() {}, error() {}, debug() {} };')}`, shortCircuit: true };
    }
    if (specifier.startsWith('@ohos.') || specifier.startsWith('@kit.')) {
      return {
        url: `data:text/javascript,${encodeURIComponent('const noop = new Proxy(() => noop, { get: (_t, k) => k === "then" ? undefined : noop, construct: () => noop }); export default noop;')}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

(globalThis as Record<string, unknown>).__READER_STORAGE_TEST_FS__ = { files, directories, unlinked };

const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { ReadingImageDiskCache } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
hooks.deregister();

test('SharedDownloadStorageGateway.maintain triggers maintainMangaStorage once to heal unattributed files and still fails if recovery remains unattributed', async () => {
  let classificationKnown = false;
  let maintainCalls = 0;
  const runtimeStub = {
    readDownloadStorageBindings: async () => ({ retainedChapters: [], protectedChapters: [] }),
    async request(method: string) {
      if (method === 'cache.storage.summary' || method === 'cache.storage.cleanup') {
        return {
          data: {
            totalBytes: 0,
            retainedBytes: 0,
            automaticBytes: 0,
            cleanableBytes: 0,
            hasMore: false,
            protectedChapters: [],
            removedChapters: [],
            removedContentBytes: 0,
          },
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  };
  const gateway = new SharedDownloadStorageGateway(
    runtimeStub as never,
    {
      readPolicy: async () => ({ capacityBytes: 1024 * 1024, expiryDays: 30 }),
      captureReadingStorageInventory: async () => ({ files: [], hostImageChapters: [], protectedChapters: [] }),
      isReadingStorageInventoryCurrent: () => true,
      readingStorageSummary: async () => (
        classificationKnown
          ? { totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0, classificationKnown: true }
          : { totalBytes: 128, retainedBytes: 0, automaticBytes: 128, classificationKnown: false }
      ),
      maintainMangaStorage: async () => {
        maintainCalls += 1;
        classificationKnown = true;
      },
      readingStorageCleanupReceipt: async () => ({ deletedBytes: 0, deletedFiles: 0 }),
    } as never,
    {
      loadLegacyProtection: async () => [],
      saveLegacyProtection: async () => {},
    },
  );

  await gateway.maintain('capacity');
  assert.equal(maintainCalls, 1);

  classificationKnown = false;
  const unhealable = new SharedDownloadStorageGateway(
    {
      readDownloadStorageBindings: async () => ({ retainedChapters: [], protectedChapters: [] }),
      async request() {
        return {
          data: { totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0, hasMore: false, protectedChapters: [], removedChapters: [] },
        };
      },
    } as never,
    {
      readPolicy: async () => ({ capacityBytes: 1024 * 1024, expiryDays: 30 }),
      captureReadingStorageInventory: async () => ({ files: [], hostImageChapters: [], protectedChapters: [] }),
      isReadingStorageInventoryCurrent: () => true,
      readingStorageSummary: async () => ({ totalBytes: 128, retainedBytes: 0, automaticBytes: 128, classificationKnown: false }),
      maintainMangaStorage: async () => {},
    } as never,
    { loadLegacyProtection: async () => [], saveLegacyProtection: async () => {} },
  );

  await assert.rejects(() => unhealable.maintain('capacity'), /DOWNLOAD_STORAGE_OWNERSHIP_UNAVAILABLE/);
});

test('manga maintenance clears external orphans and unowned .manga files while keeping unknown files', async () => {
  files.clear();
  directories.clear();
  unlinked.length = 0;

  const root = '/files/reader-offline/images-v2';
  const orphanMangaDir = `${root}/bookhash1/.manga/ch1/v1`;
  const orphanFile = `${orphanMangaDir}/page0.webp`;
  const unknownTopFile = `${root}/unknown-top.bin`;

  directories.set(root, ['bookhash1', 'unknown-top.bin']);
  directories.set(`${root}/bookhash1`, ['.manga']);
  directories.set(`${root}/bookhash1/.manga`, ['ch1']);
  directories.set(`${root}/bookhash1/.manga/ch1`, ['v1']);
  directories.set(orphanMangaDir, ['page0.webp']);
  files.set(orphanFile, { size: 100, mtimeNs: 1n, inode: 10n });
  files.set(unknownTopFile, { size: 50, mtimeNs: 2n, inode: 11n });

  const externalOrphan = '/files/reader-manga-display-v1/dead.webp';
  const externalMissing = '/files/reader-manga-display-v1/missing.webp';
  let clearOrphansCalls = 0;

  const authority = {
    async pending() { return []; },
    async candidates() { return []; },
    async classify() { return 'missing'; },
    async classifyBatch(chapters: Array<unknown>) { return chapters.map(() => 'missing'); },
    async claim() { return undefined; },
    async complete() {},
  };
  const external = {
    tracksPublishedFiles: true,
    async inventory() {
      return [
        { path: externalOrphan, owners: [], live: false },
        { path: externalMissing, owners: [{ sourceId: 's', bookId: 'b', chapterId: 'c', contentVersion: 'v' }], live: false },
      ];
    },
    async remove() { return true; },
    async clearOrphans() {
      clearOrphansCalls += 1;
      return 1;
    },
  };

  const cache = new ReadingImageDiskCache({ filesDir: '/files' } as never, {
    getFreeBytes: async () => 1024 * 1024 * 1024,
  });
  cache.setMangaStorageAuthority(authority as Parameters<ReadingImageDiskCache['setMangaStorageAuthority']>[0]);
  cache.setMangaExternalStorage(external);
  await cache.maintainMangaStorage('capacity');

  assert.equal(clearOrphansCalls, 1);
  assert.deepEqual(unlinked, [orphanFile]);
  assert.equal(files.has(unknownTopFile), true, 'unknown non-.manga files must not be deleted as manga orphans');
});
