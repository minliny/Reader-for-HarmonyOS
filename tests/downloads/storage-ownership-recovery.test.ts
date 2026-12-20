import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cacheDownloadChapter, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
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
    async complete(_grant: unknown, removed: boolean) { return removed; },
  };
  const external = {
    tracksPublishedFiles: true,
    isLive() { return false; },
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
  let closeCore: (() => Promise<void>) | undefined;
  t.after(async () => {
    try {
      await closeCore?.();
    } finally {
      await rm(filesDir, { recursive: true, force: true });
    }
  });
  await mkdir(join(filesDir, 'reader-offline'), { recursive: true });

  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  // Two chapters exceed the real 4096-token request budget together. Core
  // clears the first while the Host defers the second, without fake pages.
  const f1 = { owners: [], live: false, external: false, path: join(filesDir, 'ch1.webp'), physicalKey: '1:1', mtime: '1', size: 10, textOwner: ch1 };
  const f2 = Array.from({ length: 4096 }, (_, index) => ({
    ...f1, path: join(filesDir, `ch2-${index}.webp`), physicalKey: `2:${index}`, textOwner: ch2,
  }));
  let files = [f1, ...f2];
  let ch1Protected = false;
  const pages: unknown[] = [];
  const dataDirectory = join(filesDir, 'core-data');
  await mkdir(dataDirectory);
  const cli = await createRealCoreCliRuntime({
    dataDirectory, filesDir,
    onResult(method, _params, event) {
      if (method !== 'cache.storage.cleanup') return;
      const removed = event.data.removedChapters;
      pages.push(removed);
      if (pages.length === 1) ch1Protected = true;
    },
  });
  closeCore = () => cli.close();
  const book = { sourceId: 's', bookId: 'b', title: 'Two chapters', author: 'Author' };
  await importDownloadSource(cli, book.sourceId);
  await installDownloadCatalog(cli, book, 3);
  await cacheDownloadChapter(cli, book, 1, '0123456789');
  await cacheDownloadChapter(cli, book, 2, 'abcdefghij');
  const gateway = new SharedDownloadStorageGateway({
    ...cli,
    supportsCoreCapability: (cap: string) => cap !== 'cache.storage.cleanup.operation.v1' && cli.supportsCoreCapability(cap),
    protectsDownloadStorageChapter: (chapter: { chapterIndex: number }) => chapter.chapterIndex === 1 && ch1Protected,
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files, writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: files.map(file => [file]), availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async (_source: string, _book: string, index: number) => {
      files = files.filter(file => file.textOwner.chapterIndex !== index);
    },
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 1, deletedBytes: 10 }),
  } as never);

  const result = await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.equal(result.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  assert.equal(result.removedContentBytes, 20);
  assert.deepEqual(pages, [[ch1], [ch2], []]);
  assert.deepEqual(files, [f1], 'the first-page Host file stays protected');

  // Now simulate a pending v2 journal and verify reconcile(false) rejects while reconcile(true) completes and settles.
  ch1Protected = false;
  await cacheDownloadChapter(cli, book, 2, 'abcdefghij');
  files = [f2[0]];
  const journalPath = join(filesDir, 'reader-offline', 'storage-cleanup-journal-v1.json');
  const identity = await cli.readLibraryBackupIdentity();
  assert.ok(identity);
  await writeFile(journalPath, JSON.stringify({
    version: 1, ...identity, lastSequence: 0, settings: { version: 2, scope: 'text', phase: 'pending' },
  }), 'utf8');
  await assert.rejects(gateway.reconcileSettingsTextCleanup(() => true, false), /TEXT_CACHE_CLEANUP_UNCONFIRMED/);
  assert.deepEqual(pages, [[ch1], [ch2], []]);
  const continued = await gateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(continued?.cleanupError, undefined);
  assert.equal(continued?.removedContentBytes, 10);
  assert.deepEqual(pages, [[ch1], [ch2], [], [ch2], []]);
  const settled = JSON.parse(await readFile(journalPath, 'utf8')) as { settings?: { phase?: string } };
  assert.equal(settled.settings?.phase, 'confirmed');
});
