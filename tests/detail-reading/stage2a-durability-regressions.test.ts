import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { cacheDownloadChapter, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_HILOG_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const fsControl = {
  durabilityErrorOnWrite: false,
  durabilityErrorOnClear: false,
};
(globalThis as Record<string, unknown>).__stage2aFsHooks = {
  beforeFsync() {
    if (fsControl.durabilityErrorOnWrite || fsControl.durabilityErrorOnClear) {
      throw new Error('EIO');
    }
  },
};

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__stage2aFsHooks' }),
  },
  suffixes: {
    '/ReaderRuntimeIdentity': 'export function isCurrentRuntimeOwner(r) { return r?._alive !== false; }',
    '/ReaderRuntimePort': `
      export function isCurrentRuntimeRequestPort(r) { return r?._alive !== false; }
      export function currentRuntimeRequestPort() { return {}; }
    `,
    '/BookRequestScheduler': 'export class BookRequestNotDispatchedError extends Error {}',
  },
});

const { classifyRemoteReadingCommandFailure, isRemoteReadingCacheRecoveryEligible } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const { BookmarkOperationIntentStore, ReadingOperationPendingError } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyOperationDrain.ts');
const { RulesMutationOwner } =
  await import('../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { ReaderWriteEvidence } = await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
const { MangaSwitchOperations: MangaSourceSwitchIntents } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { BookRequestNotDispatchedError } = await import('@ohos.util').then(async () =>
  await import('../../entry/src/main/ets/app/BookRequestScheduler.ts'));
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function resetFsControl() {
  fsControl.durabilityErrorOnWrite = false;
  fsControl.durabilityErrorOnClear = false;
}

after(() => {
  resetFsControl();
  delete (globalThis as Record<string, unknown>).__stage2aFsHooks;
});

test('RemoteReadingContract preserves non-fallback failure categories so cache fallback is rejected', () => {
  for (const category of [
    'LOCAL_BOOK_UNMATERIALIZED',
    'SOURCE_UNAVAILABLE',
    'SOURCE_AUTH_REQUIRED',
    'SOURCE_PAYWALL',
    'SOURCE_SWITCH_PENDING',
  ]) {
    const err = classifyRemoteReadingCommandFailure(
      'chapter.content',
      new ReaderCoreRequestError({
        protocolVersion: 1,
        requestId: 1,
        type: 'error',
        error: { code: 'INTERNAL', message: 'blocked', retryable: false, details: { category } },
      }),
    );
    assert.equal(err.category, category);
    assert.equal(isRemoteReadingCacheRecoveryEligible(err), false, `${category} must never trigger cache recovery or fallback`);
  }
});

test('ReadingLegacyOperationDrain handles durability errors, corrupt quarantine, and confirmed orphans safely', async () => {
  resetFsControl();
  const root = makeTempDir('reader-stage2a-intents-');
  const dir = join(root, 'host-files');
  const dataDir = join(root, 'core-data');
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    mkdirSync(dir, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    cli = await createRealCoreCliRuntime({
      dataDirectory: dataDir,
      filesDir: dir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    const runtime = {
      _alive: true,
      getUIAbilityContext: () => ({ filesDir: dir }),
      request: (method: string, params: Record<string, unknown>, opts?: unknown) =>
        cli.request(method, params, opts as never),
    };
    const store = new BookmarkOperationIntentStore(runtime as never, () => true);

    // 1. Corrupt intent quarantines and throws blocked ReadingOperationPendingError instead of returning absent.
    const path = join(dir, 'reader-bookmark-intent-v1.json');
    writeFileSync(path, '{corrupt', 'utf8');
    await assert.rejects(() => store.pending(), (err: unknown) => err instanceof ReadingOperationPendingError && err.blocked);
    assert.ok(readdirSync(dir).some((name) => name.startsWith('reader-bookmark-intent-v1.json.corrupt-')));

    // 2. Confirmed orphan with missing Core receipt throws blocked confirmed error instead of returning notDispatched.
    writeFileSync(path, JSON.stringify({
      version: 1,
      method: 'bookmark.create',
      params: { operationId: '11111111-2222-4333-8444-000000000001/1', sequence: 1 },
      context: { sourceId: 's1', bookId: 'b1' },
      phase: 'confirmed',
      binding: { operationId: '11111111-2222-4333-8444-000000000001/1', sequence: 1, payloadFingerprint: 'a'.repeat(64) },
      result: {},
    }), 'utf8');
    await assert.rejects(
      () => store.reconcileResult({ sourceId: 's1', bookId: 'b1' }, (d) => d, () => true),
      (err: unknown) => err instanceof ReadingOperationPendingError && err.blocked && err.confirmed,
    );
    // Explicit discardBlocked clears the disk and warm state even if fsync throws ReaderSnapshotDurabilityError.
    fsControl.durabilityErrorOnClear = true;
    const loaded = await store.pending();
    assert.ok(loaded);
    await assert.rejects(() => store.discardBlocked(loaded), /ReaderSnapshotDurabilityError|sync failed/);
    fsControl.durabilityErrorOnClear = false;
    assert.equal(await store.pending(), undefined);
  } finally {
    await cli?.close();
    resetFsControl();
    rmSync(root, { recursive: true, force: true });
  }
});

test('RulesManagementGateway preserves cookies on disabled-source update and persists source.delete cookie cleanup', async () => {
  resetFsControl();
  const root = makeTempDir('reader-stage2a-rules-');
  const dir = join(root, 'host-files');
  const dataDir = join(root, 'core-data');
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    mkdirSync(dir, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    cli = await createRealCoreCliRuntime({
      dataDirectory: dataDir,
      filesDir: dir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    const activeCli = cli;
    await activeCli.request('source.import', {
      sourceId: 'https://reader.example',
      bookSource: {
        bookSourceName: 'Stage 2a Source',
        bookSourceUrl: 'https://reader.example',
        enabled: true,
      },
    });
    let failBeforeDispatch = true;
    const runtime = {
      _alive: true,
      getUIAbilityContext: () => ({ filesDir: dir }),
      supportsCoreCapability: (cap: string) => cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.source-management.v1',
      request: async (method: string, params: Record<string, unknown>, opts?: unknown) => {
        if (method === 'rules.mutation.query') return activeCli.request(method, params, opts as never);
        if (method === 'rules.mutation.apply') {
          if (failBeforeDispatch) throw new BookRequestNotDispatchedError('cancelled before dispatch');
          return activeCli.request(method, params, opts as never);
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const owner = RulesMutationOwner.forRuntime(runtime as never);
    const cookiePath = join(dir, 'reader-source-cookie-cleanup-v1.json');

    // 1. Pre-dispatch failure cleans up the pre-written cookie file for source.delete.
    await assert.rejects(() => owner.run('删除书源', () => true, async (req, confirmed) => {
      await req('source.delete', { sourceIds: ['https://reader.example'] });
      confirmed();
    }, undefined, async () => true), /cancelled before dispatch/);
    assert.equal(readFileSync(cookiePath, 'utf8'), '');
    assert.equal(await owner.hasPendingPersistedRecovery(), false);

    // 2. Confirmed source.update({ enabled: false }) preserves cookies and does NOT write cleanup intent.
    failBeforeDispatch = false;
    await owner.run('书源开关', () => true, async (req, confirmed) => {
      await req('source.update', { sourceId: 'https://reader.example', enabled: false });
      confirmed();
    }, undefined, undefined);
    assert.equal(readFileSync(cookiePath, 'utf8'), '');
    assert.equal(await owner.hasPendingPersistedRecovery(), false);

    // 3. Confirmed source.delete whose cleanup initially fails persists cleanup intent and recovers.
    await owner.run('删除书源', () => true, async (req, confirmed) => {
      await req('source.delete', { sourceIds: ['https://reader.example'] });
      confirmed();
    }, undefined, async () => false);
    const saved = JSON.parse(readFileSync(cookiePath, 'utf8')) as { method?: string; sourceIds?: string[] };
    assert.equal(saved.method, 'source.delete');
    assert.deepEqual(saved.sourceIds, ['https://reader.example']);
    assert.equal(await owner.hasPendingPersistedRecovery(), true);
  } finally {
    await cli?.close();
    resetFsControl();
    rmSync(root, { recursive: true, force: true });
  }
});

test('SharedDownloadStorageGateway preserves batch-1 progress across batch-2 crash and settles via operation.query', async () => {
  resetFsControl();
  const dir = makeTempDir('reader-stage2a-storage-');
  const filesDir = join(dir, 'host-files');
  const dataDirectory = join(dir, 'core-data');
  mkdirSync(filesDir, { recursive: true });
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    const batchLimit = 128;
    const book = { sourceId: 'stage2a-cleanup', bookId: 'paged-cleanup', title: 'Paged cleanup', author: '' };
    const content = 'exact cleanup bytes';
    const contentBytes = Buffer.byteLength(content);
    const batches: Array<{ operationId: unknown; sequence: unknown; data: JsonObject }> = [];
    cli = await createRealCoreCliRuntime({
      dataDirectory, filesDir,
      onResult(method, params, event) {
        if (method !== 'cache.storage.cleanup') return;
        batches.push({ operationId: params['operationId'], sequence: params['sequence'], data: event.data });
        // Drop the second result after Core has written the receipt for that exact batch.
        if (params['sequence'] === 2) throw new Error('transport interrupted after batch 2 commit');
      },
    });
    await importDownloadSource(cli, book.sourceId);
    await installDownloadCatalog(cli, book, batchLimit + 1);
    for (let index = 0; index <= batchLimit; index += 1) {
      await cacheDownloadChapter(cli, book, index, content);
    }

    const ch1 = { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: 1 };
    const hostFile = { owners: [], live: false, external: false, path: join(filesDir, 'ch1.bin'),
      physicalKey: '1:1', mtime: '1', size: 10, textOwner: ch1 };
    let files = [hostFile];
    const disk = {
      setStorageLimits() {},
      mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
      captureReadingStorageInventory: async () => ({ files, writeRevision: 0 }),
      readingStorageFacts: async () => ({ physicalFiles: files.map(file => [file]), availableBytes: 64 * 1024 * 1024,
        mangaClass: () => undefined }),
      isReadingStorageInventoryCurrent: () => true,
      clearChapter: async () => { files = []; },
      readingStorageCleanupReceipt: async () => ({ deletedFiles: 1, deletedBytes: 10 }),
    };
    const gateway = (runtime: NonNullable<typeof cli>) => new SharedDownloadStorageGateway({
      ...runtime,
      async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    } as never, disk as never);

    const initialGateway = gateway(cli);
    await assert.rejects(() => initialGateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true), /TEXT_CACHE_CLEANUP_UNCONFIRMED/);
    assert.deepEqual(batches.map(({ sequence, data }) => ({ sequence, hasMore: data['hasMore'] })), [
      { sequence: 1, hasMore: true }, { sequence: 2, hasMore: false },
    ]);
    const [first, second] = batches;
    assert.equal(first.data['removedContentBytes'], batchLimit * contentBytes);
    assert.equal(second.data['removedContentBytes'], contentBytes);
    assert.ok(typeof second.operationId === 'string' && second.operationId !== first.operationId);
    const pendingEnvelope = JSON.parse(readFileSync(join(filesDir, 'reader-offline', 'storage-cleanup-journal-v1.json'), 'utf8')) as {
      settings?: { priorRemovedContentBytes?: number; operationId?: string };
    };
    assert.equal(pendingEnvelope.settings?.priorRemovedContentBytes, batchLimit * contentBytes);
    assert.equal(pendingEnvelope.settings?.operationId, second.operationId);

    const firstPid = cli.sessionPid;
    await cli.close();
    const recovery: Array<{ method: string; operationId: unknown; sequence: unknown; phase: unknown }> = [];
    cli = await createRealCoreCliRuntime({
      dataDirectory, filesDir,
      onResult(method, params, event) {
        if (!method.startsWith('cache.storage.cleanup.operation.') || params['operationId'] !== second.operationId) return;
        recovery.push({ method, operationId: params['operationId'], sequence: event.data['sequence'], phase: event.data['phase'] });
      },
    });
    assert.notEqual(cli.sessionPid, firstPid);
    const recovered = await gateway(cli).reconcileSettingsTextCleanup(() => true, true);
    assert.equal(recovered?.removedContentBytes, (batchLimit + 1) * contentBytes);
    assert.deepEqual(recovery, [
      { method: 'cache.storage.cleanup.operation.query', operationId: second.operationId, sequence: 2, phase: 'completed' },
      { method: 'cache.storage.cleanup.operation.settle', operationId: second.operationId, sequence: 2, phase: 'settled' },
    ]);
  } finally {
    await cli?.close();
    resetFsControl();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('MangaSourceSwitchIntents clears deterministic non-execution rejection on replay only', async () => {
  resetFsControl();
  const root = makeTempDir('reader-stage2a-manga-');
  const dir = join(root, 'host-files');
  const dataDir = join(root, 'core-data');
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    mkdirSync(dir, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    cli = await createRealCoreCliRuntime({
      dataDirectory: dataDir,
      filesDir: dir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    const activeCli = cli;
    const intentPath = join(dir, 'reader-manga-source-switch-intent-v1.json');
    const opId = '11111111-2222-4333-8444-000000000099/1';
    const makeRecord = () => ([{
      version: 1,
      operationId: opId,
      sequence: 1,
      phase: 'dispatching',
      params: {
        fromSourceId: 's1',
        fromBookId: 'b1',
        expectedFrom: { epoch: 1, revision: 1 },
        expectedTarget: { epoch: 1, revision: 1 },
        firstImage: {
          chapter: { sourceId: 's2', bookId: 'b2', chapterId: 'c0' },
          chapterIndex: 0,
          manifestVersion: 'v1',
          sourceRuleVersion: 'r1',
          decodeRevision: 'identity-v1',
          pageId: 'p0',
          resourceRef: 'img-0',
          imageRevision: 'iv1',
          width: 100,
          height: 200,
        },
        targetPageOrdinal: 0,
        acceptApproximate: true,
        chapterTitle: 'Ch 1',
        mapping: 'approximate',
      },
    }]);
    let commitError: unknown;
    const runtime = {
      _alive: true,
      getUIAbilityContext: () => ({ filesDir: dir }),
      start: async () => {},
      supportsCoreCapability: () => true,
      request: async (method: string, params: Record<string, unknown>, opts?: unknown) => {
        if (method === 'manga.sourceSwitch.operation.query.v1') {
          return activeCli.request(method, params, opts as never);
        }
        // The pinned Core reports missing switch state as INTERNAL. Inject the distinct deterministic
        // wire rejection to exercise the Host's replay classification after a real receipt lookup.
        if (method === 'manga.sourceSwitch.commit.v2') throw commitError;
        throw new Error(`unexpected ${method}`);
      },
    };
    const intents = new MangaSourceSwitchIntents(runtime as never);

    // 1. Transient / pending / cold non-replay keeps record.
    writeFileSync(intentPath, JSON.stringify(makeRecord()), 'utf8');
    const inspected = await intents.inspectMangaRecovery();
    assert.equal(inspected[0].fact, 'unknown');
    assert.equal(JSON.parse(readFileSync(intentPath, 'utf8')).length, 1);

    commitError = new BookRequestNotDispatchedError('cancelled');
    assert.equal((await intents.retryMangaRecovery(opId))?.fact, 'unknown');
    assert.equal(JSON.parse(readFileSync(intentPath, 'utf8')).length, 1);

    // 2. Deterministic INVALID_PARAMS non-execution rejection on replay clears the deadlocked intent cleanly.
    commitError = new ReaderCoreRequestError({
      protocolVersion: 1,
      requestId: 2,
      type: 'error',
      error: { code: 'INVALID_PARAMS', message: 'target missing', retryable: false },
    });
    assert.equal((await intents.retryMangaRecovery(opId))?.fact, 'rejected');
    assert.equal(JSON.parse(readFileSync(intentPath, 'utf8')).length, 0);
  } finally {
    await cli?.close();
    resetFsControl();
    rmSync(root, { recursive: true, force: true });
  }
});
