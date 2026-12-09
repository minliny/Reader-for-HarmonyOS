import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const unlinked: string[] = [];
(globalThis as Record<string, unknown>).__READER_STORAGE_TEST_FS_HOOKS__ = {
  beforeUnlink(target: string) {
    unlinked.push(target);
  },
};

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({
      hooksGlobal: '__READER_STORAGE_TEST_FS_HOOKS__',
      rejectEmptyAtomicWrite: true,
    }),
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});

const { ReadingImageDiskCache } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { ReaderWriteEvidence } =
  await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
hooks.deregister();

test('manga maintenance clears external orphans and unowned .manga files while keeping unknown files', async (t) => {
  unlinked.length = 0;

  const filesDir = await mkdtemp(join(tmpdir(), 'storage-ownership-manga-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  const root = join(filesDir, 'reader-offline', 'images-v2');
  const orphanMangaDir = join(root, 'bookhash1', '.manga', 'ch1', 'v1');
  const orphanFile = join(orphanMangaDir, 'page0.webp');
  const unknownTopFile = join(root, 'unknown-top.bin');

  await mkdir(orphanMangaDir, { recursive: true });
  await writeFile(orphanFile, new Uint8Array(100));
  await writeFile(unknownTopFile, new Uint8Array(50));

  const externalOrphan = join(filesDir, 'reader-manga-display-v1', 'dead.webp');
  const externalMissing = join(filesDir, 'reader-manga-display-v1', 'missing.webp');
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

  const cache = new ReadingImageDiskCache({ filesDir } as never, {
    getFreeBytes: async () => 1024 * 1024 * 1024,
  });
  cache.setMangaStorageAuthority(authority as Parameters<ReadingImageDiskCache['setMangaStorageAuthority']>[0]);
  cache.setMangaExternalStorage(external);
  await cache.maintainMangaStorage('capacity');

  assert.equal(clearOrphansCalls, 1);
  assert.deepEqual(unlinked, [orphanFile]);
  assert.equal(existsSync(unknownTopFile), true, 'unknown non-.manga files must not be deleted as manga orphans');
});

test('paginated cleanupSettingsText preserves page 1 host failure and continuePending settles pending v2 journal', async (t) => {
  unlinked.length = 0;

  const filesDir = await mkdtemp(join(tmpdir(), 'storage-ownership-text-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  await mkdir(join(filesDir, 'reader-offline'), { recursive: true });

  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  const f1 = { owners: [], live: false, external: false, path: join(filesDir, 'ch1.webp'), physicalKey: '1:1', mtime: '1', size: 10, textOwner: ch1 };
  const f2 = { owners: [], live: false, external: false, path: join(filesDir, 'ch2.webp'), physicalKey: '1:2', mtime: '1', size: 10, textOwner: ch2 };
  let page = 0;
  let ch1Protected = true;
  const base = { totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false };

  const gateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir }),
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
  const journalPath = join(filesDir, 'reader-offline', 'storage-cleanup-journal-v1.json');
  await writeFile(journalPath, JSON.stringify({ version: 1, lastSequence: 0, settings: { version: 2, scope: 'text', phase: 'pending' } }), 'utf8');
  await assert.rejects(gateway.reconcileSettingsTextCleanup(() => true, false), /TEXT_CACHE_CLEANUP_UNCONFIRMED/);
  const continued = await gateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(continued?.cleanupError, undefined);
  assert.equal(continued?.removedContentBytes, 10);
  const settled = JSON.parse(await readFile(journalPath, 'utf8')) as { settings?: { phase?: string } };
  assert.equal(settled.settings?.phase, 'confirmed');
});
