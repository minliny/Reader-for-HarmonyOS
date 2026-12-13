import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true }),
    '@ohos.file.statvfs': `export default {
      async getFreeSize() { return 512 * 1024 * 1024; },
      async getTotalSize() { return 1024 * 1024 * 1024; },
    };`,
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});

const { ReadingImageDiskCache, projectTextOwner, bindMangaAtomicPayloadReader } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { ReaderWriteEvidence } =
  await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
const { ReaderRuntimeDownloadsBridge } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeDownloadsBridge.ts');
hooks.deregister();

test('ReadingImageDiskCache scan and SharedDownloadStorageGateway strictly project 3-field textOwner for cache.storage.cleanup', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'text-owner-cleanup-'));
  const dataDirectory = join(filesDir, 'core-data');
  await mkdir(dataDirectory, { recursive: true });
  const cleanupPayloads: Array<Record<string, unknown>> = [];
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    cli?.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  cli = await createRealCoreCliRuntime({
    dataDirectory,
    filesDir,
    beforeDispatch(method, params) {
      if (method === 'cache.storage.cleanup') {
        cleanupPayloads.push(params as Record<string, unknown>);
      }
    },
  });

  bindMangaAtomicPayloadReader(async (path) => new Uint8Array(await readFile(path)));
  const disk = new ReadingImageDiskCache({ filesDir } as never, {
    getFreeBytes: async () => 512 * 1024 * 1024,
    getTotalBytes: async () => 1024 * 1024 * 1024,
  });

  const identity = {
    sourceId: 'https://src.example',
    bookId: 'book-1',
    chapterIndex: 0,
    contentVersion: 'cv-1',
    imageUrl: 'https://img.example/a.png',
    baseUrl: 'https://src.example',
  };
  await disk.publishResource(identity, new Uint8Array([1, 2, 3, 4]), () => true);

  const inventory = await disk.captureReadingStorageInventory();
  assert.ok(inventory.files.length >= 2);
  for (const file of inventory.files) {
    if (file.textOwner !== undefined) {
      assert.deepEqual(Object.keys(file.textOwner).sort(), ['bookId', 'chapterIndex', 'sourceId']);
    }
  }
  assert.deepEqual(
    Object.keys(projectTextOwner({ ...identity, extra: 'ignored' } as never)).sort(),
    ['bookId', 'chapterIndex', 'sourceId'],
  );

  const gateway = new SharedDownloadStorageGateway({
    ...cli,
    protectsDownloadStorageChapter: () => true,
    async readDownloadStorageBindings() {
      return {
        retainedChapters: [],
        protectedChapters: [{ sourceId: 'https://src.example', bookId: 'book-1', chapterIndex: 0, extra: 'drop' } as never],
      };
    },
  } as never, disk);

  await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.ok(cleanupPayloads.length >= 1);
  for (const payload of cleanupPayloads) {
    const protectedChapters = payload['protectedChapters'] as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(protectedChapters) && protectedChapters.length > 0);
    for (const row of protectedChapters) {
      assert.deepEqual(Object.keys(row).sort(), ['bookId', 'chapterIndex', 'sourceId']);
    }
  }
});

test('ReaderRuntimeDownloadsBridge trims and rejects blank download protection IDs', () => {
  const bridge = new ReaderRuntimeDownloadsBridge({
    runtime: {} as never,
    shelf: async () => [],
    storage: () => ({} as never),
    isCurrentReady: () => true,
    request: async () => ({} as never),
  });

  assert.throws(() => bridge.setDownloadReadingProtection('   ', 'book-1', 0), /DOWNLOAD_READING_PROTECTION_INVALID/);
  assert.throws(() => bridge.setDownloadReadingProtection('src-1', '  ', 0), /DOWNLOAD_READING_PROTECTION_INVALID/);
  bridge.setDownloadReadingProtection(' src-1 ', ' book-1 ', 2);
});
