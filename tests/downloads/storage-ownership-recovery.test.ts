import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const files = new Map<string, { size: number; mtimeNs: bigint; inode: bigint }>();
const textFiles = new Map<string, string>();
const directories = new Map<string, string[]>();
const unlinked: string[] = [];

const fsStub = `
  const state = globalThis.__READER_STORAGE_TEST_FS__;
  export default {
    OpenMode: { READ_ONLY: 0, CREATE: 1, READ_WRITE: 2, TRUNC: 4 },
    AtomicFile: class {
      constructor(path) { this.path = path; this.buf = ''; }
      startWrite() {
        const self = this;
        return {
          bytesWritten: 0,
          on() {},
          end(raw, _enc, cb) {
            if (raw === '') throw new Error('EMPTY_CHUNK_FORBIDDEN');
            self.buf = raw === undefined ? '' : String(raw);
            this.bytesWritten = new globalThis.TextEncoder().encode(self.buf).byteLength;
            cb();
          },
        };
      }
      finishWrite() { state.textFiles.set(this.path, this.buf); }
      failWrite() {}
    },
    async access(path) { return state.files.has(path) || state.textFiles.has(path) || state.directories.has(path); },
    async mkdir(path) { state.directories.set(path, []); },
    async stat(path) {
      const f = state.files.get(path);
      if (f) return { size: f.size, mtimeNs: f.mtimeNs, ctimeNs: f.mtimeNs, ino: f.inode, isFile: () => true, isDirectory: () => false };
      const t = state.textFiles.get(path);
      if (t !== undefined) return { size: t.length, mtimeNs: 1n, ctimeNs: 1n, ino: 2n, isFile: () => true, isDirectory: () => false };
      if (state.directories.has(path)) return { size: 0, mtimeNs: 0n, ctimeNs: 0n, ino: 1n, isFile: () => false, isDirectory: () => true };
      const err = new Error('ENOENT'); err.code = 13900002; throw err;
    },
    async readText(path) {
      const t = state.textFiles.get(path);
      if (t !== undefined) return t;
      const err = new Error('ENOENT'); err.code = 13900002; throw err;
    },
    async open(path) { return { fd: 1, path }; },
    async write(file, text) { state.textFiles.set(file.path, String(text)); },
    async fsync() {},
    async close() {},
    async rename(from, to) {
      const t = state.textFiles.get(from);
      if (t !== undefined) { state.textFiles.set(to, t); state.textFiles.delete(from); }
    },
    async listFile(dir, options) {
      return options?.recursion ? [...state.files.keys()].filter(path => path.startsWith(dir + '/')).map(path => path.slice(dir.length)) :
        state.directories.get(dir) ?? [];
    },
    async unlink(path) { state.unlinked.push(path); state.files.delete(path); state.textFiles.delete(path); },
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

(globalThis as Record<string, unknown>).__READER_STORAGE_TEST_FS__ = { files, textFiles, directories, unlinked };

const { ReadingImageDiskCache } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { ReaderWriteEvidence } =
  await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
hooks.deregister();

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

test('paginated cleanupSettingsText preserves page 1 host failure and continuePending settles pending v2 journal', async () => {
  files.clear();
  textFiles.clear();
  directories.clear();
  unlinked.length = 0;

  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  const f1 = { owners: [], live: false, external: false, path: '/files/ch1.webp', physicalKey: '1:1', mtime: '1', size: 10, textOwner: ch1 };
  const f2 = { owners: [], live: false, external: false, path: '/files/ch2.webp', physicalKey: '1:2', mtime: '1', size: 10, textOwner: ch2 };
  let page = 0;
  let ch1Protected = true;
  const base = { totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false };

  const gateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir: '/files' }),
    protectsDownloadStorageChapter: (chapter: { chapterIndex: number }) => chapter.chapterIndex === 1 && ch1Protected,
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request(method: string) {
      if (method === 'cache.storage.summary') return { data: base };
      if (method === 'cache.storage.cleanup') {
        page += 1;
        if (page === 1) return { data: { ...base, hasMore: true, removedChapters: [ch1], removedContentBytes: 10 } };
        return { data: { ...base, hasMore: false, removedChapters: [ch2], removedContentBytes: 10 } };
      }
      throw new Error(`unexpected ${method}`);
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: [f1, f2], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [[f1], [f2]], availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 1, deletedBytes: 10 }),
  } as never);

  const result = await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.equal(result.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  assert.equal(result.removedContentBytes, 20);

  // Now simulate a pending v2 journal and verify reconcile(false) rejects while reconcile(true) completes and settles.
  ch1Protected = false;
  page = 1; // single page on continuation
  const journalPath = '/files/reader-settings-text-cleanup-v2.json';
  textFiles.set(journalPath, JSON.stringify({ version: 2, scope: 'text', phase: 'pending' }));
  await assert.rejects(gateway.reconcileSettingsTextCleanup(() => true, false), /TEXT_CACHE_CLEANUP_UNCONFIRMED/);
  const continued = await gateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(continued?.cleanupError, undefined);
  assert.equal(continued?.removedContentBytes, 10);
  const settled = JSON.parse(textFiles.get(journalPath) ?? '{}') as { phase?: string };
  assert.equal(settled.phase, 'confirmed');
});
