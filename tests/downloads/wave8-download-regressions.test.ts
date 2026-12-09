import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': createStrictOhosUtilStub({
      fixedUuid: '11111111-2222-4234-8123-123456789abc',
    }),
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
  },
});

async function makeOfflineFilesDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'wave8-download-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'reader-offline'), { recursive: true });
  return dir;
}

const { SharedDownloadStorageGateway } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { SharedDownloadCoordinator } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { ReaderWriteEvidence } = await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

test('H-4163-11: cleanupSettingsText keeps phase=core_confirmed on host delete failure and confirmSettings runs only after retry succeeds', async (t) => {
  const filesDir = await makeOfflineFilesDir(t);

  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  const f1 = { owners: [], live: false, external: false, path: join(filesDir, 'ch1.webp'), physicalKey: '1:1', mtime: '1', size: 10, textOwner: ch1 };
  const f2 = { owners: [], live: false, external: false, path: join(filesDir, 'ch2.webp'), physicalKey: '1:2', mtime: '1', size: 10, textOwner: ch2 };
  let ch1Protected = true;
  let page = 0;
  const base = {
    totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
  };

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
    clearChapter: async (_s: string, _b: string, idx: number) => {
      if (idx === 1 && ch1Protected) throw new Error('HOST_PROTECTED');
    },
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 1, deletedBytes: 10 }),
  } as never);

  const initial = await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.equal(initial.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  assert.equal(initial.removedContentBytes, 20);

  const journalPath = join(filesDir, 'reader-offline', 'storage-cleanup-journal-v1.json');
  const savedAfterFailure = JSON.parse(await readFile(journalPath, 'utf8')) as {
    settings?: { phase?: string; pendingHostChapters?: Array<{ chapterIndex: number }> };
  };
  assert.equal(savedAfterFailure.settings?.phase, 'core_confirmed');
  assert.deepEqual(savedAfterFailure.settings?.pendingHostChapters?.map((c) => c.chapterIndex), [1]);

  // Now unprotect ch1 and reconcile: should retry ch1 and confirm.
  ch1Protected = false;
  const reconciled = await gateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(reconciled?.cleanupError, undefined);
  assert.equal(reconciled?.removedContentBytes, 20);
  const settled = JSON.parse(await readFile(journalPath, 'utf8')) as { settings?: { phase?: string } };
  assert.equal(settled.settings?.phase, 'confirmed');
});

test('H-4126-3: projectImages preserves complete per-chapter fileTokens and cleanupParams caps wire batches at <=4096 tokens cleanly', async () => {
  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  const files: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 3000; i += 1) {
    files.push({ owners: [], live: false, external: false, path: `/files/1/${i}.webp`, physicalKey: `1:${i}`, mtime: '1', size: 4, textOwner: ch1 });
  }
  for (let i = 0; i < 3000; i += 1) {
    files.push({ owners: [], live: false, external: false, path: `/files/2/${i}.webp`, physicalKey: `2:${i}`, mtime: '1', size: 4, textOwner: ch2 });
  }

  const base = {
    totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
  };
  const gateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir: '/files' }),
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request(method: string) {
      if (method === 'cache.storage.summary') return { data: base };
      throw new Error(`unexpected ${method}`);
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files, writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: files.map((f) => [f]), availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 0, deletedBytes: 0 }),
  } as never);

  const internal = gateway as unknown as {
    storageView: () => Promise<{ images: { chapters: Array<{ chapterIndex: number; fileTokens?: string[] }> } }>;
    cleanupParams: (view: unknown, forCleanup: boolean) => {
      params: { hostImageChapters: Array<{ chapterIndex: number; fileTokens?: string[] }>; protectedChapters: Array<{ chapterIndex: number }> };
      tokenOverflowDeferred: boolean;
    };
  };
  const view = await internal.storageView();
  // Neither chapter lost tokens to mid-chapter truncation.
  assert.equal(view.images.chapters.find((c) => c.chapterIndex === 1)?.fileTokens?.length, 3000);
  assert.equal(view.images.chapters.find((c) => c.chapterIndex === 2)?.fileTokens?.length, 3000);

  const packed = internal.cleanupParams(view, true);
  assert.equal(packed.tokenOverflowDeferred, true);
  const wireTokens = packed.params.hostImageChapters.reduce((sum, c) => sum + (c.fileTokens?.length ?? 0), 0);
  assert.equal(wireTokens, 3000);
  assert.ok(packed.params.protectedChapters.some((c) => c.chapterIndex === 2));
});

test('H-4163-12 & H-4163-13: SharedDownloadCoordinator admits null bookSourceType and releases cleared-prefix legacy protection on mid-loop failure', async (t) => {
  const filesDir = await makeOfflineFilesDir(t);
  const releasedLegacy: Array<{ sourceId: string; bookId: string; indexes: number[] | undefined }> = [];
  const clearedCoreChapters: number[] = [];
  let clearHead: Record<string, unknown> | null = null;
  const clearReceipts = new Map<string, Record<string, unknown>>();
  const runtime = {
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: () => false,
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'source.list') {
        return {
          data: {
            sources: [{
              sourceId: 'src-null-type',
              name: 'Plain Text Source',
              baseUrl: 'https://example.test',
              bookSource: { bookSourceType: null },
            }],
          },
        };
      }
      if (method === 'cache.download.queue') {
        return { data: { queue: [], chapters: [], hasMore: false } };
      }
      if (method === 'cache.book.status') {
        return {
          data: {
            sourceId: 'src-null-type',
            bookId: 'b1',
            tocAvailable: true,
            chapters: [
              { chapterIndex: 0, title: 'C1', url: 'https://example.test/1', navigable: true, state: 'completed' },
              { chapterIndex: 1, title: 'C2', url: 'https://example.test/2', navigable: true, state: 'completed' },
            ],
          },
        };
      }
      if (method === 'cache.clear.operation.query') {
        const opId = params['operationId'] as string | undefined;
        return { data: { head: clearHead, receipt: opId === undefined ? null : (clearReceipts.get(opId) ?? null) } };
      }
      if (method === 'cache.clear') {
        clearedCoreChapters.push(Number(params['chapterIndex']));
        const receiptResult = {
          scope: 'chapter',
          cacheEntriesRemoved: 1,
          chapterEntriesRemoved: 1,
          queueEntriesRemoved: 0,
          removedContentBytes: 10,
        };
        const binding = {
          operationId: String(params['operationId']),
          sequence: Number(params['sequence']),
          payloadFingerprint: 'a'.repeat(64),
        };
        clearHead = binding;
        clearReceipts.set(binding.operationId, { binding, phase: 'committed', result: receiptResult });
        return { data: receiptResult };
      }
      if (method === 'cache.clear.operation.settle') {
        const opId = String(params['operationId'] ?? '');
        const existing = clearReceipts.get(opId);
        return { data: { binding: existing?.['binding'] ?? null, phase: 'settled' } };
      }
      throw new Error(`unexpected ${method}`);
    },
    async waitForDownloadStorageIdle() {},
    async clearOfflineChapterImages(_sourceId: string, _bookId: string, chapterIndex: number) {
      if (chapterIndex === 1) throw new Error('DISK_ERROR_AT_CH1');
    },
    async releaseLegacyDownloadProtection(sourceId: string, bookId: string, indexes?: number[]) {
      releasedLegacy.push({ sourceId, bookId, indexes });
    },
  };

  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true);
  // H-4163-12 & H-4163-13: invoke real coordinator.operate('delete', ...) end-to-end through runtime ports
  // so both sourceKind (null bookSourceType -> text) and mid-loop clearChapter failure legacy-protection release execute for real.
  const book = { sourceId: 'src-null-type', bookId: 'b1', title: 'Book', author: 'A', addedAt: 1 };
  await assert.rejects(() => coordinator.operate('delete', { book, chapterIndexes: [0, 1] }), /DISK_ERROR_AT_CH1/);
  assert.deepEqual(clearedCoreChapters, [0, 1]);
  assert.deepEqual(releasedLegacy, [{ sourceId: 'src-null-type', bookId: 'b1', indexes: [0] }]);
});

test('SharedDownloadStorageGateway tracked cleanup preserves full pendingHostFiles for settle equality and resumes multi-page/recovered batches', async (t) => {
  const filesDir1 = await makeOfflineFilesDir(t);
  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  const f1 = { owners: [], live: false, external: false, path: join(filesDir1, 'ch1.webp'), physicalKey: '1:1', mtime: '1', size: 10, textOwner: ch1 };
  const f2 = { owners: [], live: false, external: false, path: join(filesDir1, 'ch2.webp'), physicalKey: '1:2', mtime: '1', size: 10, textOwner: ch2 };
  const base = {
    totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
  };

  // Scenario 1 & 2: single batch [ch1, ch2] with ch1 failing host delete & hasMore=true -> reconcile settles page 1 with FULL [ch1, ch2] hostFiles and continues page 2 [ch3].
  const ch3 = { sourceId: 's', bookId: 'b', chapterIndex: 3 };
  const f3 = { owners: [], live: false, external: false, path: join(filesDir1, 'ch3.webp'), physicalKey: '1:3', mtime: '1', size: 10, textOwner: ch3 };
  let ch1Protected = false;
  let coreSeq = 0;
  const operations = new Map<string, { sequence: number; removedChapters: Array<Record<string, unknown>>; hostFiles: unknown[]; settled: boolean; removedBytes: number }>();
  const diskCleared: number[] = [];

  const trackedGateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir: filesDir1 }),
    supportsCoreCapability: (cap: string) => cap === 'cache.storage.cleanup.operation.v1',
    protectsDownloadStorageChapter: (chapter: { chapterIndex: number }) => chapter.chapterIndex === 1 && ch1Protected,
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'cache.storage.summary') return { data: base };
      if (method === 'cache.storage.cleanup') {
        coreSeq += 1;
        const opId = String(params['operationId']);
        const inputChapters = (params['hostImageChapters'] as Array<{ chapterIndex: number; fileTokens?: string[] }>) ?? [];
        if (coreSeq === 1) {
          ch1Protected = true;
          const opHostFiles = [
            { chapter: ch1, fileTokens: inputChapters.find((c) => c.chapterIndex === 1)?.fileTokens ?? [] },
            { chapter: ch2, fileTokens: inputChapters.find((c) => c.chapterIndex === 2)?.fileTokens ?? [] },
          ];
          operations.set(opId, { sequence: 1, removedChapters: [ch1, ch2], hostFiles: opHostFiles, settled: false, removedBytes: 20 });
          return { data: { ...base, hasMore: true, removedChapters: [ch1, ch2], removedContentBytes: 20 } };
        }
        const opHostFiles = [
          { chapter: ch3, fileTokens: inputChapters.find((c) => c.chapterIndex === 3)?.fileTokens ?? [] },
        ];
        operations.set(opId, { sequence: coreSeq, removedChapters: [ch3], hostFiles: opHostFiles, settled: false, removedBytes: 10 });
        return { data: { ...base, hasMore: false, removedChapters: [ch3], removedContentBytes: 10 } };
      }
      if (method === 'cache.storage.cleanup.operation.settle') {
        const op = operations.get(String(params['operationId']));
        assert.ok(op !== undefined);
        assert.equal(params['sequence'], op.sequence);
        assert.deepEqual(params['acknowledgedHostFiles'], op.hostFiles, 'settle must receive full exact operation hostFiles');
        op.settled = true;
        return { data: { settled: true } };
      }
      throw new Error(`unexpected ${method}`);
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: [f1, f2, f3], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [[f1], [f2], [f3]], availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async (_s: string, _b: string, idx: number) => {
      diskCleared.push(idx);
    },
    readingStorageCleanupReceipt: async () => ({ deletedFiles: diskCleared.length, deletedBytes: diskCleared.length * 10 }),
  } as never);

  const first = await trackedGateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.equal(first.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  assert.deepEqual(diskCleared, [2], 'ch1 stays protected while ch2 is deleted');

  ch1Protected = false;
  const resumed = await trackedGateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(resumed?.cleanupError, undefined);
  assert.equal(resumed?.removedContentBytes, 30);
  assert.deepEqual(diskCleared, [2, 1, 3], 'reconcile retries ch1 then runs page 2 (ch3)');
  assert.ok(Array.from(operations.values()).every((op) => op.settled), 'every tracked Core op settled cleanly');

  // Scenario 3 (P1-1): unsettled cursor.activeOperationId recovered with host failure preserves non-empty beforeTextFiles.
  const filesDir2 = await makeOfflineFilesDir(t);
  const journalPath2 = join(filesDir2, 'reader-offline', 'storage-cleanup-journal-v1.json');
  const f1_2 = { ...f1, path: join(filesDir2, 'ch1.webp') };
  diskCleared.length = 0;
  ch1Protected = true;
  const unsettledOpId = 'recovered-op-1/1';
  const expectedOpFiles = [{ chapter: ch1, fileTokens: ['1:1'] }];
  let recoveredSettled = false;
  await writeFile(journalPath2, JSON.stringify({
    version: 1,
    lastSequence: 1,
    activeOperationId: unsettledOpId,
  }), 'utf8');

  const recoveredGateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir: filesDir2 }),
    supportsCoreCapability: (cap: string) => cap === 'cache.storage.cleanup.operation.v1',
    protectsDownloadStorageChapter: (chapter: { chapterIndex: number }) => chapter.chapterIndex === 1 && ch1Protected,
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'cache.storage.summary') return { data: base };
      if (method === 'cache.storage.cleanup.operation.query' && params['operationId'] === unsettledOpId) {
        return {
          data: {
            sequence: 1,
            phase: 'committed',
            removedContentBytes: 10,
            removedChapters: [ch1],
            pendingHostFiles: expectedOpFiles,
          },
        };
      }
      if (method === 'cache.storage.cleanup.operation.settle' && params['operationId'] === unsettledOpId) {
        assert.deepEqual(params['acknowledgedHostFiles'], expectedOpFiles);
        recoveredSettled = true;
        return { data: { settled: true } };
      }
      throw new Error(`unexpected ${method}`);
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: [f1_2], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [[f1_2]], availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async (_s: string, _b: string, idx: number) => {
      diskCleared.push(idx);
    },
    readingStorageCleanupReceipt: async () => ({ deletedFiles: diskCleared.length, deletedBytes: diskCleared.length * 10 }),
  } as never);

  const partialRecovery = await recoveredGateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.equal(partialRecovery.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  const persistedJournal = JSON.parse(await readFile(journalPath2, 'utf8')) as {
    settings?: { beforeTextFiles?: unknown[]; operationId?: string };
  };
  assert.equal(persistedJournal.settings?.operationId, unsettledOpId);
  assert.equal(persistedJournal.settings?.beforeTextFiles?.length, 1, 'beforeTextFiles must be populated from recovered inventory');

  ch1Protected = false;
  const settledRecovery = await recoveredGateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(settledRecovery?.cleanupError, undefined);
  assert.deepEqual(diskCleared, [1], 'retry must delete ch1 host files rather than returning early on empty beforeTextFiles');
  assert.equal(recoveredSettled, true);
});

test('R15 & M21: persisted hasMore survives finishSettingsFiles without host error, and held chapter tokens do not starve 4096-token budget', async (t) => {
  const filesDir = await makeOfflineFilesDir(t);
  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  const ch3 = { sourceId: 's', bookId: 'b', chapterIndex: 3 };
  const f1Files = Array.from({ length: 3000 }, (_, i) => ({
    owners: [], live: false, external: false, path: join(filesDir, `1-${i}.webp`),
    physicalKey: `1:${i}`, mtime: '1', size: 1, textOwner: ch1,
  }));
  const f2Files = Array.from({ length: 3000 }, (_, i) => ({
    owners: [], live: false, external: false, path: join(filesDir, `2-${i}.webp`),
    physicalKey: `2:${i}`, mtime: '1', size: 1, textOwner: ch2,
  }));
  const f3 = { owners: [], live: false, external: false, path: join(filesDir, '3.webp'), physicalKey: '3:0', mtime: '1', size: 5, textOwner: ch3 };
  const diskCleared: number[] = [];
  let cleanupCall = 0;
  let sentCh1Tokens = -1;
  let sentCh2Tokens = -1;
  let protectedSentCount = -1;
  const base = {
    totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
  };

  const gateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cap === 'cache.storage.cleanup.operation.v1',
    protectsDownloadStorageChapter: () => false,
    async readDownloadStorageBindings() { return { retainedChapters: [ch1], protectedChapters: [] }; },
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'cache.storage.summary') return { data: base };
      if (method === 'cache.storage.cleanup') {
        cleanupCall += 1;
        const chapters = params['hostImageChapters'] as Array<{ chapterIndex: number; fileTokens?: string[] }>;
        if (cleanupCall === 1) {
          sentCh1Tokens = chapters.find((c) => c.chapterIndex === 1)?.fileTokens?.length ?? 0;
          sentCh2Tokens = chapters.find((c) => c.chapterIndex === 2)?.fileTokens?.length ?? 0;
          protectedSentCount = (params['protectedChapters'] as unknown[]).length;
          return { data: { ...base, hasMore: true, removedChapters: [ch2], removedContentBytes: 12 } };
        }
        return { data: { ...base, hasMore: false, removedChapters: [ch3], removedContentBytes: 5 } };
      }
      if (method === 'cache.storage.cleanup.operation.settle') return { data: { settled: true } };
      throw new Error(`unexpected ${method}`);
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: [...f1Files, ...f2Files, f3], writeRevision: 0 }),
    readingStorageFacts: async () => ({
      physicalFiles: [...f1Files.map((f) => [f]), ...f2Files.map((f) => [f]), [f3]],
      availableBytes: 64 * 1024 * 1024,
      mangaClass: () => undefined,
    }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async (_s: string, _b: string, idx: number) => { diskCleared.push(idx); },
    readingStorageCleanupReceipt: async () => ({ deletedFiles: diskCleared.length, deletedBytes: 10 }),
  } as never);

  let reads = 0;
  await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => {
    reads += 1;
    return diskCleared.length === 0 || reads < 4;
  });
  // Wait: capture valid=false via second run if batch 1+2 finished; verify M21 first, then test R15 on interrupted journal explicitly.
  assert.equal(sentCh1Tokens, 0, 'retained chapter must be sent as summaryRow without fileTokens');
  assert.equal(sentCh2Tokens, 3000, 'cleanable chapter must retain full 3000 tokens without hitting 4096 cap');
  assert.equal(protectedSentCount, 0, 'M21 must not defer cleanable ch2 into protectedChapters');
  assert.deepEqual(diskCleared, [2, 3]);

  // Explicit R15 test: simulate crash after batch 1 host completion when hasMore=true -> phase=host_completed, hasMore=true.
  const dir2 = await makeOfflineFilesDir(t);
  const journal2Path = join(dir2, 'reader-offline', 'storage-cleanup-journal-v1.json');
  const f3_2 = { ...f3, path: join(dir2, '3.webp') };
  let batch2Ran = false;
  const r15Gateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir: dir2 }),
    supportsCoreCapability: (cap: string) => cap === 'cache.storage.cleanup.operation.v1',
    protectsDownloadStorageChapter: () => false,
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'cache.storage.summary') return { data: base };
      if (method === 'cache.storage.cleanup.operation.query') {
        return {
          data: {
            sequence: 1,
            phase: 'interrupted',
            removedContentBytes: 12,
            removedChapters: [ch2],
            pendingHostFiles: [],
          },
        };
      }
      if (method === 'cache.storage.cleanup.operation.settle') return { data: { settled: true } };
      if (method === 'cache.storage.cleanup') {
        batch2Ran = true;
        return { data: { ...base, hasMore: false, removedChapters: [ch3], removedContentBytes: 5 } };
      }
      throw new Error(`unexpected ${method} ${JSON.stringify(params)}`);
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: [f3_2], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [[f3_2]], availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 1, deletedBytes: 5 }),
  } as never);
  await writeFile(journal2Path, JSON.stringify({
    version: 1,
    lastSequence: 1,
    activeOperationId: 'op-r15/1',
    settings: {
      version: 2,
      scope: 'text',
      phase: 'pending',
      operationId: 'op-r15/1',
      sequence: 1,
    },
  }), 'utf8');
  const firstCheck = await r15Gateway.reconcileSettingsTextCleanup(() => true, false);
  assert.equal(firstCheck?.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  const midJournal = JSON.parse(await readFile(journal2Path, 'utf8')) as {
    settings?: { phase?: string; hasMore?: boolean; cleanupError?: string };
  };
  assert.equal(midJournal.settings?.phase, 'host_completed');
  assert.equal(midJournal.settings?.hasMore, true);
  assert.equal(batch2Ran, false);

  // Passive reconcile (continuePending=false) must NOT falsely confirm the partial host_completed+hasMore=true journal.
  const passiveCheck = await r15Gateway.reconcileSettingsTextCleanup(() => true, false);
  assert.equal(passiveCheck?.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  assert.equal(batch2Ran, false);

  // Continuing (continuePending=true) runs batch 2 and confirms.
  const continued = await r15Gateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(batch2Ran, true);
  assert.equal(continued?.cleanupError, undefined);
  assert.equal(continued?.removedContentBytes, 17);
  // Scenario 2: post-finishSettingsFiles crash at core_confirmed+hasMore=true also stays host_completed on passive reconcile.
  const dir3 = await makeOfflineFilesDir(t);
  const journal3Path = join(dir3, 'reader-offline', 'storage-cleanup-journal-v1.json');
  const f3_3 = { ...f3, path: join(dir3, '3.webp') };
  const r15CoreConfirmedGateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir: dir3 }),
    supportsCoreCapability: () => false,
    protectsDownloadStorageChapter: () => false,
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request(method: string) {
      if (method === 'cache.storage.summary') return { data: base };
      throw new Error(`unexpected ${method}`);
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: [f3_3], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [[f3_3]], availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 0, deletedBytes: 0 }),
  } as never);
  await writeFile(journal3Path, JSON.stringify({
    version: 1,
    lastSequence: 1,
    settings: {
      version: 2,
      scope: 'text',
      phase: 'core_confirmed',
      removedContentBytes: 12,
      beforeTextFiles: [],
      pendingHostChapters: [],
      hasMore: true,
      heldChapters: [ch2],
      cleanupError: 'TEXT_CACHE_CLEANUP_PARTIAL',
    },
  }), 'utf8');
  const afterCoreConfirmed = await r15CoreConfirmedGateway.reconcileSettingsTextCleanup(() => true, false);
  assert.equal(afterCoreConfirmed?.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  const midJournal3 = JSON.parse(await readFile(journal3Path, 'utf8')) as {
    settings?: { phase?: string; hasMore?: boolean };
  };
  assert.equal(midJournal3.settings?.phase, 'host_completed');
  assert.equal(midJournal3.settings?.hasMore, true);
});

test('M24: stale SharedDownloadCoordinator.restore() cannot clobber a new library restore after flushRegisteredLibraryCaches', async () => {
  let rejectFirst!: (reason?: unknown) => void;
  let resolveSecond!: (value: unknown[]) => void;
  let markFirstStarted!: () => void;
  let markSecondStarted!: () => void;
  const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve; });
  const secondStarted = new Promise<void>((resolve) => { markSecondStarted = resolve; });
  let shelfCalls = 0;
  const runtime = {
    supportsCoreCapability: () => false,
    request: async () => ({ data: {} }),
  };
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => {
    shelfCalls += 1;
    if (shelfCalls === 1) {
      return await new Promise((_resolve, reject) => {
        rejectFirst = reject;
        markFirstStarted();
      });
    }
    return await new Promise((resolve) => {
      resolveSecond = resolve;
      markSecondStarted();
    });
  });

  const firstRestore = coordinator.restore();
  await firstStarted;
  assert.equal(coordinator.snapshot().restoring, true);

  flushRegisteredLibraryCaches();
  assert.equal(coordinator.snapshot().restoring, false);
  assert.equal(coordinator.snapshot().error, '');

  const secondRestore = coordinator.restore();
  await secondStarted;
  assert.equal(coordinator.snapshot().restoring, true);

  // Reject the stale pre-switch restore AFTER the second restore is active.
  rejectFirst(new Error('OLD_LIBRARY_TIMEOUT'));
  await assert.rejects(firstRestore, /OLD_LIBRARY_TIMEOUT/);

  // New library restore must still be active and error-free!
  assert.equal(coordinator.snapshot().restoring, true);
  assert.equal(coordinator.snapshot().error, '');

  resolveSecond([]);
  await secondRestore;
  assert.equal(coordinator.snapshot().restoring, false);
  assert.equal(coordinator.snapshot().error, '');
  await coordinator.close();
});
