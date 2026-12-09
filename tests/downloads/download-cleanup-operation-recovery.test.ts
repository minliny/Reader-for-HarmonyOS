import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
const { ReaderWriteEvidence } =
  await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
const { ReaderCoreRequestError } =
  await import('@reader/core-harmony');
hooks.deregister();

test('R69 (real Core): unified activation-bound cleanup journal advances sequence across settings & downloads and resyncs sequence_conflict', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-r69-real-cli-'));
  const dataDir = path.join(dir, 'core-data');
  const filesDir = path.join(dir, 'host-files');
  await import('node:fs/promises').then((fs) => Promise.all([
    fs.mkdir(dataDir, { recursive: true }),
    fs.mkdir(filesDir, { recursive: true }),
  ]));
  try {
    const requests: string[] = [];
    const settleLog: Array<{ operationId: string; sequence: number; phase: unknown; acknowledgedHostFiles: unknown }> = [];
    const cli = await createRealCoreCliRuntime({
      dataDirectory: dataDir,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
      onResult: (method, params, event) => {
        requests.push(method);
        if (method === 'cache.storage.cleanup.operation.settle') {
          settleLog.push({
            operationId: String(params['operationId']),
            sequence: Number(params['sequence']),
            phase: event.data['phase'],
            acknowledgedHostFiles: params['acknowledgedHostFiles'],
          });
        }
      },
    });
    try {
    const identity = await cli.readLibraryBackupIdentity();
    assert.ok(identity !== undefined && identity.libraryId.length > 0 && identity.writerInstanceId.length > 0);
    await cli.request('source.import', {
      sourceId: 's',
      baseUrl: 'https://example.test/r69',
      bookSource: {
        bookSourceUrl: 'https://example.test/r69',
        bookSourceName: 'R69 Text Source',
        bookSourceType: 0,
        ruleContent: { content: 'article@text' },
      },
    });
    const sourceId = 's';
    const ch1 = { sourceId, bookId: 'b', chapterIndex: 1 };
    const ch2 = { sourceId, bookId: 'b', chapterIndex: 2 };
    const ch3 = { sourceId, bookId: 'b', chapterIndex: 3 };
    let activeFiles = [
      {
        owners: [], live: false, external: false,
        path: path.join(filesDir, 'ch1.webp'), physicalKey: '1:101', mtime: '1000000000', size: 20, textOwner: ch1,
      },
    ];

    const runtime = {
      ...cli,
      async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    };
    const disk = {
      setStorageLimits() {},
      clearMangaRebuildableCache: async () => {},
      maintainMangaStorage: async () => {},
      mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
      captureReadingStorageInventory: async () => ({ files: activeFiles.slice(), writeRevision: 0 }),
      readingStorageFacts: async () => ({
        physicalFiles: activeFiles.map((f) => [f]),
        availableBytes: 64 * 1024 * 1024,
        mangaClass: () => undefined,
      }),
      isReadingStorageInventoryCurrent: () => true,
      clearChapter: async (_s: string, _b: string, index: number) => {
        activeFiles = activeFiles.filter((f) => f.textOwner.chapterIndex !== index);
      },
      readingStorageCleanupReceipt: async () => ({ deletedFiles: 1, deletedBytes: 20 }),
    };

    const gateway = new SharedDownloadStorageGateway(runtime as never, disk as never);

    // 1. Settings cleanup commits sequence=1 on real reader-cli (plus batch-2 drain when host image was present in batch-1)
    // and records unified journal with Core activation identity.
    await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
    assert.equal(settleLog.length, 2);
    assert.equal(settleLog[0].sequence, 1);
    assert.equal(settleLog[0].phase, 'settled');
    assert.deepEqual(settleLog[0].acknowledgedHostFiles, [{ chapter: ch1, fileTokens: ['1:101'] }]);
    assert.equal(settleLog[1].sequence, 2);
    assert.deepEqual(settleLog[1].acknowledgedHostFiles, []);

    const journalPath = path.join(filesDir, 'reader-offline', 'storage-cleanup-journal-v1.json');
    const saved1 = JSON.parse(await readFile(journalPath, 'utf8')) as {
      libraryId?: string; writerInstanceId?: string; lastSequence: number; activeOperationId?: string;
    };
    assert.equal(saved1.libraryId, identity.libraryId);
    assert.equal(saved1.writerInstanceId, identity.writerInstanceId);
    assert.equal(saved1.lastSequence, 2);
    assert.equal(saved1.activeOperationId, undefined);
    // Split legacy paths must NOT be created.
    assert.equal(existsSync(path.join(filesDir, 'reader-offline', 'storage-cleanup-cursor-v1.json')), false);
    assert.equal(existsSync(path.join(filesDir, 'reader-settings-text-cleanup-v2.json')), false);

    // 2. Download-domain cleanup() shares the SAME unified journal -> seamlessly picks sequence=3 (no conflict!).
    activeFiles = [{
      owners: [], live: false, external: false,
      path: path.join(filesDir, 'ch2.webp'), physicalKey: '1:102', mtime: '1000000000', size: 30, textOwner: ch2,
    }];
    await gateway.cleanup();
    assert.equal(settleLog.length, 4);
    assert.equal(settleLog[2].sequence, 3);
    assert.equal(settleLog[2].phase, 'settled');
    assert.deepEqual(settleLog[2].acknowledgedHostFiles, [{ chapter: ch2, fileTokens: ['1:102'] }]);

    // 3. Advance Core sequence externally to 5 -> Host hits real sequence_conflict + headSequence=5 -> resyncs & settles at sequence=6!
    const externalOpId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/5';
    await cli.request('cache.storage.cleanup', {
      operationId: externalOpId,
      sequence: 5,
      reason: 'clear',
      hostImageChapters: [],
    });
    await cli.request('cache.storage.cleanup.operation.settle', {
      operationId: externalOpId,
      sequence: 5,
      acknowledgedHostFiles: [],
    });

    activeFiles = [{
      owners: [], live: false, external: false,
      path: path.join(filesDir, 'ch3.webp'), physicalKey: '1:103', mtime: '1000000000', size: 40, textOwner: ch3,
    }];
    await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
    assert.equal(settleLog.length, 7);
    assert.equal(settleLog[5].sequence, 6);
    assert.equal(settleLog[5].phase, 'settled');
    assert.deepEqual(settleLog[5].acknowledgedHostFiles, [{ chapter: ch3, fileTokens: ['1:103'] }]);

    // 4. summary() single-flight coalesces concurrent calls to a single cache.storage.summary RPC.
    requests.length = 0;
    const [s1, s2] = await Promise.all([gateway.summary(), gateway.summary()]);
    assert.deepEqual(s1, s2);
    assert.equal(requests.filter((m) => m === 'cache.storage.summary').length, 1);

    // 5. Foreign library/writerInstanceId journal is quarantined cleanly instead of replaying stale sequences or ops.
    await writeFile(journalPath, JSON.stringify({
      version: 1,
      libraryId: identity.libraryId,
      writerInstanceId: 'foreign-writer-id',
      lastSequence: 99,
      activeOperationId: 'ffffffff-1111-4222-8333-444444444444/99',
    }));
    const readForeign = await gateway.readSettingsTextCleanup();
    assert.equal(readForeign, undefined);
    // 6. Fail-closed when activation identity becomes unavailable while runtime exposes readLibraryBackupIdentity.
    const unavailableGateway = new SharedDownloadStorageGateway({
      ...runtime,
      readLibraryBackupIdentity: async () => undefined,
    } as never, disk as never);
    await assert.rejects(unavailableGateway.readSettingsTextCleanup(), /DOWNLOAD_STORAGE_ACTIVATION_UNAVAILABLE/);
    } finally {
      await cli.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R69 (real Core): busy recovery filters host deletes strictly by fileTokens & retainedChapters and refuses settling if protected', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-r69-real-tokens-'));
  const dataDir = path.join(dir, 'core-data');
  const filesDir = path.join(dir, 'host-files');
  await import('node:fs/promises').then((fs) => Promise.all([
    fs.mkdir(dataDir, { recursive: true }),
    fs.mkdir(filesDir, { recursive: true }),
  ]));
  try {
    const cli = await createRealCoreCliRuntime({
      dataDirectory: dataDir,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    try {
    const identity = await cli.readLibraryBackupIdentity();
    assert.ok(identity !== undefined);
    await cli.request('source.import', {
      sourceId: 's',
      baseUrl: 'https://example.test/r69-tokens',
      bookSource: {
        bookSourceUrl: 'https://example.test/r69-tokens',
        bookSourceName: 'R69 Token Source',
        bookSourceType: 0,
        ruleContent: { content: 'article@text' },
      },
    });
    const sourceId = 's';
    const ch1 = { sourceId, bookId: 'b', chapterIndex: 1 };
    const ch2 = { sourceId, bookId: 'b', chapterIndex: 2 };
    const token1File = {
      owners: [], live: false, external: false,
      path: path.join(filesDir, 'ch1-old.webp'), physicalKey: '1:201', mtime: '1000000000', size: 25, textOwner: ch1,
    };
    const newerFileWithSameChapter = {
      owners: [], live: false, external: false,
      path: path.join(filesDir, 'ch1-new.webp'), physicalKey: '1:999', mtime: '2000000000', size: 25, textOwner: ch1,
    };
    const ch2File = {
      owners: [], live: false, external: false,
      path: path.join(filesDir, 'ch2.webp'), physicalKey: '1:202', mtime: '1000000000', size: 30, textOwner: ch2,
    };

    // Dispatch an unsettled op1 covering only physicalKey '1:201' on Core directly.
    const unsettledOpId = '12345678-1234-4234-8123-123456789abc/1';
    await cli.request('cache.storage.cleanup', {
      operationId: unsettledOpId,
      sequence: 1,
      reason: 'clear',
      hostImageChapters: [{ sourceId, bookId: 'b', chapterIndex: 1, contentBytes: 25, fileTokens: ['1:201'] }],
    });

    // Write unified journal with stale lastSequence=0 and activeOperationId pointing to op1.
    const journalPath = path.join(filesDir, 'reader-offline', 'storage-cleanup-journal-v1.json');
    await import('node:fs/promises').then((fs) => fs.mkdir(path.dirname(journalPath), { recursive: true }));
    await writeFile(journalPath, JSON.stringify({
      version: 1,
      libraryId: identity.libraryId,
      writerInstanceId: identity.writerInstanceId,
      lastSequence: 0,
      activeOperationId: unsettledOpId,
    }));

    const clearedFiles: string[] = [];
    let retainedList = [ch1];
    let inventoryFiles = [token1File, newerFileWithSameChapter, ch2File];

    const runtime = {
      ...cli,
      async readDownloadStorageBindings() { return { retainedChapters: retainedList, protectedChapters: [] }; },
    };
    const disk = {
      setStorageLimits() {},
      clearMangaRebuildableCache: async () => {},
      maintainMangaStorage: async () => {},
      mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
      captureReadingStorageInventory: async () => ({ files: inventoryFiles, writeRevision: 0 }),
      readingStorageFacts: async () => ({
        physicalFiles: inventoryFiles.map((f) => [f]),
        availableBytes: 64 * 1024 * 1024,
        mangaClass: () => undefined,
      }),
      isReadingStorageInventoryCurrent: () => true,
      clearChapter: async (_s: string, _b: string, _idx: number, files: Array<{ path: string }>) => {
        clearedFiles.push(...files.map((f) => f.path));
      },
      readingStorageCleanupReceipt: async () => ({ deletedFiles: clearedFiles.length, deletedBytes: 25 }),
    };

    const gateway = new SharedDownloadStorageGateway(runtime as never, disk as never);

    // 1. While ch1 is in retainedChapters, reconcilePendingCleanup refuses to delete files AND refuses to settle Core!
    const settledWhileRetained = await gateway.reconcilePendingCleanup(() => true);
    assert.equal(settledWhileRetained, false);
    assert.deepEqual(clearedFiles, []);
    const receiptBefore = (await cli.request('cache.storage.cleanup.operation.query', { operationId: unsettledOpId })).data;
    assert.equal(receiptBefore['phase'], 'completed');

    // 2. Un-retain ch1 -> reconcilePendingCleanup deletes ONLY '1:201' ('ch1-old.webp') and preserves 'ch1-new.webp' ('1:999')!
    retainedList = [];
    const settledNow = await gateway.reconcilePendingCleanup(() => true);
    assert.equal(settledNow, true);
    assert.deepEqual(clearedFiles, [token1File.path]);
    const receiptAfter = (await cli.request('cache.storage.cleanup.operation.query', { operationId: unsettledOpId })).data;
    assert.equal(receiptAfter['phase'], 'settled');
    } finally {
      await cli.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
