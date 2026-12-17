import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});

const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { ReaderCoreRequestError } =
  await import('@reader/core-harmony');
hooks.deregister();

test('wb01 real Core: lost cache.storage.cleanup reply settles the exact original once and cold reconcile does not delete or settle again', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-wb01-cleanup-lost-reply-'));
  const dataDir = path.join(dir, 'core-data');
  const filesDir = path.join(dir, 'host-files');
  await Promise.all([
    mkdir(dataDir, { recursive: true }),
    mkdir(filesDir, { recursive: true }),
  ]);
  try {
    const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
    let cleanupParams: Record<string, unknown> | undefined;
    let queryReceipt: Record<string, unknown> | undefined;
    let settleParams: Record<string, unknown> | undefined;
    let dropCleanupReply = true;
    const cli = await createRealCoreCliRuntime({
      dataDirectory: dataDir,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
      beforeDispatch(method, params) {
        requests.push({ method, params: structuredClone(params) as Record<string, unknown> });
      },
      onResult(method, params, event) {
        if (method === 'cache.storage.cleanup' && dropCleanupReply) {
          dropCleanupReply = false;
          cleanupParams = structuredClone(params) as Record<string, unknown>;
          throw new Error('CLEANUP_REPLY_LOST_AFTER_CORE_COMMIT');
        }
        if (method === 'cache.storage.cleanup.operation.query') {
          queryReceipt = structuredClone(event.data) as Record<string, unknown>;
        }
        if (method === 'cache.storage.cleanup.operation.settle') {
          settleParams = structuredClone(params) as Record<string, unknown>;
        }
      },
    });
    try {
      await cli.request('source.import', {
        sourceId: 's',
        baseUrl: 'https://example.test/wb01-cleanup',
        bookSource: {
          bookSourceUrl: 'https://example.test/wb01-cleanup',
          bookSourceName: 'Wb01 Cleanup Source',
          bookSourceType: 0,
          ruleContent: { content: 'article@text' },
        },
      });
      const chapter = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
      const hostFile = {
        owners: [], live: false, external: false,
        path: path.join(filesDir, 'wb01-ch1.webp'), physicalKey: '1:101', mtime: '1000000000', size: 20, textOwner: chapter,
      };
      let inventoryFiles = [hostFile];
      const clearedFiles: string[] = [];
      const disk = {
        setStorageLimits() {},
        clearMangaRebuildableCache: async () => {},
        maintainMangaStorage: async () => {},
        mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
        captureReadingStorageInventory: async () => ({ files: inventoryFiles.slice(), writeRevision: 0 }),
        readingStorageFacts: async () => ({
          physicalFiles: inventoryFiles.map(file => [file]),
          availableBytes: 64 * 1024 * 1024,
          mangaClass: () => undefined,
        }),
        isReadingStorageInventoryCurrent: () => true,
        clearChapter: async (_sourceId: string, _bookId: string, _index: number, files: Array<{ path: string }>) => {
          clearedFiles.push(...files.map(file => file.path));
          const removed = new Set(files.map(file => file.path));
          inventoryFiles = inventoryFiles.filter(file => !removed.has(file.path));
        },
        readingStorageCleanupReceipt: async () => ({ deletedFiles: clearedFiles.length, deletedBytes: 20 }),
      };
      const runtime = {
        ...cli,
        readDownloadStorageBindings: async () => ({ retainedChapters: [], protectedChapters: [] }),
      };
      requests.length = 0;
      const gateway = new SharedDownloadStorageGateway(runtime as never, disk as never);
      const first = await gateway.cleanup();
      assert.equal(first.cleanupError, 'CLEANUP_REPLY_LOST_AFTER_CORE_COMMIT');
      assert.ok(cleanupParams !== undefined);
      const operationId = String(cleanupParams['operationId']);
      assert.match(operationId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}\/1$/);
      assert.equal(cleanupParams['sequence'], 1);
      assert.deepEqual(clearedFiles, [hostFile.path], 'the committed original deletes its exact host file once');

      const cleanupRequests = requests.filter(call => call.method === 'cache.storage.cleanup');
      const exactQueries = requests.filter(call => call.method === 'cache.storage.cleanup.operation.query');
      const settles = requests.filter(call => call.method === 'cache.storage.cleanup.operation.settle');
      assert.equal(cleanupRequests.length, 1, 'a lost cleanup reply must not resend cache.storage.cleanup');
      assert.deepEqual(exactQueries.map(call => call.params), [{ operationId }]);
      assert.equal(settles.length, 1);
      assert.deepEqual(settleParams, {
        operationId,
        sequence: 1,
        acknowledgedHostFiles: Array.isArray(queryReceipt?.['pendingHostFiles'])
          ? queryReceipt?.['pendingHostFiles'] : [],
      });
      assert.equal(queryReceipt?.['phase'], 'completed');

      const settled = await cli.request('cache.storage.cleanup.operation.query', { operationId });
      assert.equal(settled.data['phase'], 'settled');
      const counted = requests.length;
      const clearedBeforeReopen = clearedFiles.slice();

      const reopened = new SharedDownloadStorageGateway(runtime as never, disk as never);
      assert.equal(await reopened.reconcilePendingCleanup(() => true), false);
      assert.equal(requests.length, counted, 'cold reconcile must not query, resend or settle a cleared operation');
      assert.deepEqual(clearedFiles, clearedBeforeReopen, 'cold reconcile must not delete the host file again');
    } finally {
      await cli.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
