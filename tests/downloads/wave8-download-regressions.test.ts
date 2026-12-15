import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { cacheDownloadChapter, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime, type RealCoreCliRuntimeOptions } from '../helpers/real-core-cli-runtime.ts';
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

const { SharedDownloadStorageGateway } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { SharedDownloadCoordinator } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { ReaderWriteEvidence } = await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

async function makeCleanupFixture(t: TestContext) {
  const filesDir = await mkdtemp(join(tmpdir(), 'wave8-download-'));
  let closeCore: (() => Promise<void>) | undefined;
  t.after(async () => {
    try {
      await closeCore?.();
    } finally {
      await rm(filesDir, { recursive: true, force: true });
    }
  });
  await mkdir(join(filesDir, 'reader-offline'));
  return {
    filesDir,
    async openCore(options: Pick<RealCoreCliRuntimeOptions, 'beforeDispatch' | 'onResult'> = {}) {
      const dataDirectory = join(filesDir, 'core-data');
      await mkdir(dataDirectory);
      const cli = await createRealCoreCliRuntime({ ...options, dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError as never });
      closeCore = () => cli.close();
      return cli;
    },
  };
}

const textBook = { sourceId: 's', bookId: 'b', title: 'Book', author: 'Author' };
const noBindings = async () => ({ retainedChapters: [], protectedChapters: [] });
const storageCapacity = 64 * 1024 * 1024;

async function seedCleanupBodies(cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>, bodies: string[]) {
  await importDownloadSource(cli, textBook.sourceId);
  await installDownloadCatalog(cli, textBook, bodies.length + 1);
  for (const [offset, body] of bodies.entries()) await cacheDownloadChapter(cli, textBook, offset + 1, body);
}

function cleanupImageFiles(filesDir: string, chapterIndex: number, count = 1) {
  return Array.from({ length: count }, (_, index) => ({
    owners: [], live: false, external: false,
    path: join(filesDir, `chapter-${chapterIndex}-${index}.webp`),
    physicalKey: `${chapterIndex}:${index + 1}`, mtime: '1', size: 10,
    textOwner: { sourceId: textBook.sourceId, bookId: textBook.bookId, chapterIndex },
  }));
}

function cleanupDisk(
  files: () => ReturnType<typeof cleanupImageFiles>,
  clearChapter: (_sourceId: string, _bookId: string, chapterIndex: number) => Promise<void>,
  deleted: () => number,
) {
  return {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: storageCapacity, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: files(), writeRevision: 0 }),
    readingStorageFacts: async () => ({
      physicalFiles: files().map(file => [file]), availableBytes: storageCapacity, mangaClass: () => undefined,
    }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter,
    readingStorageCleanupReceipt: async () => ({ deletedFiles: deleted(), deletedBytes: deleted() * 10 }),
  };
}

test('H-4163-11: cleanupSettingsText keeps phase=core_confirmed on host delete failure and confirmSettings runs only after retry succeeds', async (t) => {
  const { filesDir, openCore } = await makeCleanupFixture(t);

  let files = [...cleanupImageFiles(filesDir, 1), ...cleanupImageFiles(filesDir, 2, 4096)];
  let ch1Protected = false;
  let deleted = 0;
  const pages: unknown[] = [];
  const cli = await openCore({
    onResult(method, _params, event) {
      if (method !== 'cache.storage.cleanup') return;
      pages.push(event.data.removedChapters);
      if (pages.length === 1) ch1Protected = true;
    },
  });
  await seedCleanupBodies(cli, ['0123456789', 'abcdefghij']);
  const gateway = new SharedDownloadStorageGateway({
    ...cli,
    supportsCoreCapability: (cap: string) => cap !== 'cache.storage.cleanup.operation.v1' && cli.supportsCoreCapability(cap),
    protectsDownloadStorageChapter: (chapter: { chapterIndex: number }) => chapter.chapterIndex === 1 && ch1Protected,
    readDownloadStorageBindings: noBindings,
  } as never, cleanupDisk(() => files, async (_sourceId, _bookId, index) => {
    if (index === 1 && ch1Protected) throw new Error('HOST_PROTECTED');
    deleted += files.filter(file => file.textOwner.chapterIndex === index).length;
    files = files.filter(file => file.textOwner.chapterIndex !== index);
  }, () => deleted) as never);

  const initial = await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.equal(initial.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  assert.equal(initial.removedContentBytes, 20);
  assert.deepEqual(pages.slice(0, 2), [[cleanupImageFiles(filesDir, 1)[0].textOwner], [cleanupImageFiles(filesDir, 2)[0].textOwner]]);
  assert.deepEqual(files.map(file => file.textOwner.chapterIndex), [1]);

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
  const { filesDir, openCore } = await makeCleanupFixture(t);
  const releasedLegacy: Array<{ sourceId: string; bookId: string; indexes: number[] | undefined }> = [];
  const clearedCoreChapters: number[] = [];
  const book = { sourceId: 'src-null-type', bookId: 'b1', title: 'Book', author: 'A', addedAt: 1 };
  const cli = await openCore({
    onResult(method, params, event) {
      if (method === 'cache.clear') {
        assert.equal(event.data.chapterEntriesRemoved, 1);
        clearedCoreChapters.push(Number(params.chapterIndex));
      }
    },
  });
  await importDownloadSource(cli, book.sourceId, null);
  await installDownloadCatalog(cli, book, 2);
  await cacheDownloadChapter(cli, book, 0, 'abcdefghij');
  await cacheDownloadChapter(cli, book, 1, '0123456789');
  const { data } = await cli.request('source.list', { sourceId: book.sourceId });
  const [source] = data.sources as Array<{ bookSource: { bookSourceType: number | null } }>;
  assert.equal(source.bookSource.bookSourceType, null);
  const runtime = {
    ...cli,
    async releaseLegacyDownloadProtection(sourceId: string, bookId: string, indexes?: number[]) {
      releasedLegacy.push({ sourceId, bookId, indexes });
    },
  };

  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(runtime, {
    imageResources: {
      storage: {
        clearChapter: async (_sourceId: string, _bookId: string, chapterIndex: number): Promise<void> => {
          if (chapterIndex === 1) throw new Error('DISK_ERROR_AT_CH1');
        },
      },
    },
    downloads: {
      releaseLegacyDownloadProtection: runtime.releaseLegacyDownloadProtection,
    },
  }), () => true);
  try {
    await assert.rejects(() => coordinator.operate('delete', { book, chapterIndexes: [0, 1] }), /DISK_ERROR_AT_CH1/);
    assert.deepEqual(clearedCoreChapters, [0, 1]);
    assert.deepEqual(releasedLegacy, [{ sourceId: book.sourceId, bookId: book.bookId, indexes: [0] }]);
  } finally {
    await coordinator.close();
  }
});

test('SharedDownloadStorageGateway tracked cleanup preserves full pendingHostFiles for settle equality and resumes multi-page/recovered batches', async (t) => {
  const { filesDir: filesDir1, openCore: openTrackedCore } = await makeCleanupFixture(t);
  const [f1] = cleanupImageFiles(filesDir1, 1);
  const [f2] = cleanupImageFiles(filesDir1, 2);
  let inventory = [f1, f2, ...cleanupImageFiles(filesDir1, 3, 4095)];
  const ch1 = f1.textOwner;
  const ch2 = f2.textOwner;
  let ch1Protected = false;
  const diskCleared: number[] = [];
  const operations: string[] = [];
  const cli = await openTrackedCore({
    async beforeDispatch(method, params) {
      if (method !== 'cache.storage.cleanup.operation.settle') return;
      const { data } = await cli.request('cache.storage.cleanup.operation.query', { operationId: params.operationId });
      assert.equal(params.sequence, data.sequence);
      assert.deepEqual(params.acknowledgedHostFiles, data.pendingHostFiles, 'settle must receive full exact operation hostFiles');
    },
    onResult(method, params, event) {
      if (method !== 'cache.storage.cleanup') return;
      operations.push(String(params.operationId));
      if (operations.length === 1) {
        assert.deepEqual(event.data.removedChapters, [ch1, ch2]);
        ch1Protected = true;
      }
    },
  });
  await seedCleanupBodies(cli, ['0123456789', 'abcdefghij', 'ABCDEFGHIJ']);
  const trackedGateway = new SharedDownloadStorageGateway({
    ...cli,
    protectsDownloadStorageChapter: (chapter: { chapterIndex: number }) => chapter.chapterIndex === 1 && ch1Protected,
    readDownloadStorageBindings: noBindings,
  } as never, cleanupDisk(() => inventory, async (_sourceId, _bookId, index) => {
    diskCleared.push(index);
    inventory = inventory.filter(file => file.textOwner.chapterIndex !== index);
  }, () => diskCleared.length) as never);

  const first = await trackedGateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.equal(first.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  assert.deepEqual(diskCleared, [2], 'ch1 stays protected while ch2 is deleted');
  assert.equal(operations.length, 1, 'page 2 must wait for page 1 settlement');

  ch1Protected = false;
  const resumed = await trackedGateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(resumed?.cleanupError, undefined);
  assert.equal(resumed?.removedContentBytes, 30);
  assert.deepEqual(diskCleared, [2, 1, 3], 'reconcile retries ch1 then runs page 2 (ch3)');
  assert.ok(operations.length >= 2);
  for (const operationId of operations) {
    const { data } = await cli.request('cache.storage.cleanup.operation.query', { operationId });
    assert.equal(data.phase, 'settled', 'every tracked Core op settled cleanly');
  }

  // Recover a committed Core operation that the Host cursor references without
  // a matching settings journal. A protected file must survive the first pass.
  const { filesDir: filesDir2, openCore: openRecoveredCore } = await makeCleanupFixture(t);
  const journalPath2 = join(filesDir2, 'reader-offline', 'storage-cleanup-journal-v1.json');
  const [recoveryFile] = cleanupImageFiles(filesDir2, 1);
  let recoveryFiles = [recoveryFile];
  diskCleared.length = 0;
  ch1Protected = true;
  const unsettledOpId = '12345678-1234-4234-8123-123456789abc/1';
  const expectedOpFiles = [{ chapter: ch1, fileTokens: [recoveryFile.physicalKey] }];
  const recoveredCli = await openRecoveredCore({
    beforeDispatch(method, params) {
      if (method === 'cache.storage.cleanup.operation.settle' && params.operationId === unsettledOpId) {
        assert.deepEqual(params.acknowledgedHostFiles, expectedOpFiles);
      }
    },
  });
  await seedCleanupBodies(recoveredCli, ['0123456789']);
  const identity = await recoveredCli.readLibraryBackupIdentity();
  assert.ok(identity);
  await recoveredCli.request('cache.storage.cleanup', {
    operationId: unsettledOpId, sequence: 1, reason: 'clear',
    hostImageChapters: [{ ...ch1, contentBytes: recoveryFile.size, fileTokens: [recoveryFile.physicalKey] }],
  });
  await writeFile(journalPath2, JSON.stringify({
    version: 1, ...identity, lastSequence: 1, activeOperationId: unsettledOpId,
  }), 'utf8');

  const recoveredGateway = new SharedDownloadStorageGateway({
    ...recoveredCli,
    protectsDownloadStorageChapter: (chapter: { chapterIndex: number }) => chapter.chapterIndex === 1 && ch1Protected,
    readDownloadStorageBindings: noBindings,
  } as never, cleanupDisk(() => recoveryFiles, async (_sourceId, _bookId, index) => {
    diskCleared.push(index);
    recoveryFiles = recoveryFiles.filter(file => file.textOwner.chapterIndex !== index);
  }, () => diskCleared.length) as never);

  const partialRecovery = await recoveredGateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.equal(partialRecovery.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  const persistedJournal = JSON.parse(await readFile(journalPath2, 'utf8')) as {
    settings?: { beforeTextFiles?: unknown[]; operationId?: string };
  };
  assert.equal(persistedJournal.settings?.operationId, unsettledOpId);
  assert.equal(persistedJournal.settings?.beforeTextFiles?.length, 1, 'beforeTextFiles must be populated from recovered inventory');
  assert.equal((await recoveredCli.request('cache.storage.cleanup.operation.query', { operationId: unsettledOpId })).data.phase, 'completed');

  ch1Protected = false;
  const settledRecovery = await recoveredGateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(settledRecovery?.cleanupError, undefined);
  assert.deepEqual(diskCleared, [1], 'retry must delete ch1 host files rather than returning early on empty beforeTextFiles');
  assert.equal((await recoveredCli.request('cache.storage.cleanup.operation.query', { operationId: unsettledOpId })).data.phase, 'settled');
});

test('R15 & M21: persisted hasMore survives finishSettingsFiles without host error, and held chapter tokens do not starve 4096-token budget', async (t) => {
  const { filesDir, openCore } = await makeCleanupFixture(t);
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
  let inventory = [...f1Files, ...f2Files, f3];
  let firstCleanupParams: Record<string, unknown> | undefined;
  const cli = await openCore({
    beforeDispatch(method, params) {
      if (method === 'cache.storage.cleanup' && firstCleanupParams === undefined) firstCleanupParams = params;
    },
  });
  await seedCleanupBodies(cli, ['retained body', 'twelve byte!', 'third']);
  const gateway = new SharedDownloadStorageGateway({
    ...cli,
    protectsDownloadStorageChapter: () => false,
    async readDownloadStorageBindings() { return { retainedChapters: [ch1], protectedChapters: [] }; },
  } as never, cleanupDisk(() => inventory, async (_sourceId, _bookId, index) => {
    diskCleared.push(index);
    inventory = inventory.filter(file => file.textOwner.chapterIndex !== index);
  }, () => diskCleared.length) as never);

  await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.ok(firstCleanupParams);
  const chapters = firstCleanupParams.hostImageChapters as Array<{ chapterIndex: number; fileTokens?: string[] }>;
  assert.equal(chapters.find(chapter => chapter.chapterIndex === 1)?.fileTokens?.length ?? 0, 0,
    'retained chapter must be sent as summaryRow without fileTokens');
  assert.equal(chapters.find(chapter => chapter.chapterIndex === 2)?.fileTokens?.length, 3000,
    'cleanable chapter must retain full 3000 tokens without hitting 4096 cap');
  assert.deepEqual(firstCleanupParams.protectedChapters, [], 'M21 must not defer cleanable ch2 into protectedChapters');
  assert.deepEqual(diskCleared, [2, 3]);

  const base = {
    totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0, hasMore: false,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
  };

  // Keep the interrupted-receipt fixture until reader-cli can deterministically
  // stop a cleanup after partial Core commit. The M21 and legacy R15 cases use real Core.
  const { filesDir: dir2 } = await makeCleanupFixture(t);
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
  const { filesDir: dir3, openCore: openLegacyCore } = await makeCleanupFixture(t);
  const journal3Path = join(dir3, 'reader-offline', 'storage-cleanup-journal-v1.json');
  const f3_3 = { ...f3, path: join(dir3, '3.webp') };
  const passiveMethods: string[] = [];
  const legacyCli = await openLegacyCore({
    beforeDispatch(method) {
      passiveMethods.push(method);
    },
  });
  await importDownloadSource(legacyCli, textBook.sourceId);
  const legacyIdentity = await legacyCli.readLibraryBackupIdentity();
  assert.ok(legacyIdentity);
  const r15CoreConfirmedGateway = new SharedDownloadStorageGateway({
    ...legacyCli,
    supportsCoreCapability: (cap: string) => cap !== 'cache.storage.cleanup.operation.v1' && legacyCli.supportsCoreCapability(cap),
    protectsDownloadStorageChapter: () => false,
    readDownloadStorageBindings: noBindings,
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
    ...legacyIdentity,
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
  passiveMethods.length = 0;
  const afterCoreConfirmed = await r15CoreConfirmedGateway.reconcileSettingsTextCleanup(() => true, false);
  for (const method of passiveMethods) assert.equal(method, 'cache.storage.summary');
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
  const scope = createDownloadRuntimePortFixture(runtime);
  const coordinator = new SharedDownloadCoordinator(scope, () => true, async () => {
    shelfCalls += 1;
    if (shelfCalls === 1) {
      return await new Promise((_resolve, reject) => {
        rejectFirst = reject;
        markFirstStarted();
      });
    }
    if (shelfCalls > 2) return [];
    return await new Promise((resolve) => {
      resolveSecond = resolve;
      markSecondStarted();
    });
  });

  const firstRestore = coordinator.restore();
  await firstStarted;
  assert.equal(coordinator.snapshot().restoring, true);

  flushRegisteredLibraryCaches(undefined, scope);
  assert.equal(coordinator.snapshot().restoring, false);
  assert.equal(coordinator.snapshot().error, '');

  const secondRestore = coordinator.restore();
  await secondStarted;
  assert.equal(coordinator.restore(), secondRestore);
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
  await coordinator.restore();
  assert.equal(shelfCalls, 3);
  await coordinator.close();
});

test('Audit A 5.2: SharedDownloadStorageGateway.configurePolicy decouples confirmed policy write from readPolicy() readback failure', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'audit52-policy-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));

  let capacityCalls = 0;
  const gateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir }),
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request() {
      return {
        data: {
          totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
          protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
        },
      };
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => {
      capacityCalls += 1;
      if (capacityCalls >= 2) throw new Error('DISK_STAT_TEMP_UNAVAILABLE');
      return { totalBytes: 8 * 1024 * 1024 * 1024, freeBytes: 2 * 1024 * 1024 * 1024, cacheBudgetBytes: 512 * 1024 * 1024, systemReserveBytes: 256 * 1024 * 1024 };
    },
    captureReadingStorageInventory: async () => ({ files: [], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [], availableBytes: 2 * 1024 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    clearMangaRebuildableCache: async () => {},
    maintainMangaStorage: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 0, deletedBytes: 0 }),
  } as never);

  const result = await gateway.configurePolicy({ capacityBytes: 256 * 1024 * 1024, expiryDays: 14 });
  assert.equal(result.capacityBytes, 256 * 1024 * 1024);
  assert.equal(result.expiryDays, 14);
  assert.ok(result.readbackError !== undefined && result.readbackError.length > 0, 'must report recoverable readbackError cleanly');

  // Verify the policy was actually persisted on disk.
  const persisted = JSON.parse(await readFile(join(filesDir, 'reader-offline', 'storage-policy.json'), 'utf8')) as {
    limitMb: number;
    cleanupAfterDays: number;
  };
  assert.equal(persisted.limitMb, 256);
  assert.equal(persisted.cleanupAfterDays, 14);
});
