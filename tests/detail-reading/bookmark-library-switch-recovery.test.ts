import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

let failedLegacyRead: string | undefined;
Object.assign(globalThis, { __readerLegacyReceiptFsFault: {
  beforeReadText(file: string): void {
    if (file === failedLegacyRead) throw new Error('temporary legacy receipt read failure');
  },
} });

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__readerLegacyReceiptFsFault' }),
    '@ohos.util': createStrictOhosUtilStub({
      uuidMode: 'sequence',
      uuidPrefix: '12345678-1234-4234-8123-',
    }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});

const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const {
  BookmarkOperationIntentStore,
  CacheClearOperationIntentStore,
  ReadingOperationPendingError,
  drainLegacyReadingOperations,
} = await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyOperationDrain.ts');
const { recoverReadingImageClears } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingImageClearAnchor.ts');
const { ReaderDirectoryHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryHost.ts');
const { ReadingOfflineHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineHost.ts');
const { ReadingOfflineGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { ReadingBookmarkGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingBookmarkGateway.ts');
const {
  readingDirectoryRecovery,
  projectDirectoryRecoverySurface,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReadingDirectoryRecovery.ts');
const { reconcileLibraryScopedIntents } =
  await import('../../entry/src/main/ets/app/ReaderLibraryActivationFence.ts');
const {
  clearLibraryActivationCacheResets,
  flushRegisteredLibraryCaches,
} = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

type Cli = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
type IntentMethod = 'bookmark.create' | 'bookmark.delete' | 'cache.clear';
type FixtureParams = Parameters<Cli['request']>[1];
type IntentStore = InstanceType<typeof BookmarkOperationIntentStore> | InstanceType<typeof CacheClearOperationIntentStore>;
type IntentContext = Parameters<IntentStore['reconcileResult']>[0];

async function seedLegacyIntent(cli: Cli, method: IntentMethod, dto: FixtureParams, context: IntentContext,
  phase: 'pending' | 'confirmed' | 'notDispatched'): Promise<FixtureParams> {
  const cache = method === 'cache.clear';
  const query = cache ? 'cache.clear.operation.query' : 'bookmark.operation.query';
  const head = (await cli.request(query)).data['head'] as { sequence: number } | null;
  const sequence = (head?.sequence ?? 0) + 1;
  const operationId = `12345678-1234-4234-8123-000000000999/${sequence}`;
  const params = { ...dto, operationId, sequence };
  const { libraryId, writerInstanceId } = await cli.readLibraryBackupIdentity();
  let confirmed = {};
  if (phase === 'confirmed') {
    const result = (await cli.request(method, params)).data;
    const receipt = (await cli.request(query, { operationId })).data['receipt'] as { binding: unknown };
    confirmed = { binding: receipt.binding, result };
  }
  const file = cache ? 'reader-cache-clear-intent-v1.json' : 'reader-bookmark-intent-v1.json';
  await writeFile(path.join(cli.getUIAbilityContext().filesDir, file), JSON.stringify({
    version: 1, method, params, context, phase, libraryId, writerInstanceId, ...confirmed,
  }));
  return params;
}

test('R23 (real Core): cross-library & restore recovery preserves confirmed message, exposes discard UI, and retires quarantined legacy records', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-r23-real-'));
  const oldDataDir = path.join(dir, 'core-old');
  const newDataDir = path.join(dir, 'core-new');
  const filesDir = path.join(dir, 'host-files');
  await Promise.all([
    mkdir(oldDataDir, { recursive: true }),
    mkdir(newDataDir, { recursive: true }),
    mkdir(filesDir, { recursive: true }),
  ]);

  const managedClis: Array<{ close(): Promise<void> }> = [];
  try {
    let failSettle = true;
    const cliOld = await createRealCoreCliRuntime({
      dataDirectory: oldDataDir,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
      beforeDispatch(method) {
        if (failSettle && (method === 'bookmark.operation.settle' || method === 'cache.clear.operation.settle')) {
          throw new Error('process interrupted before settle ACK');
        }
      },
    });
    managedClis.push(cliOld);
    const cliNew = await createRealCoreCliRuntime({
      dataDirectory: newDataDir,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    managedClis.push(cliNew);

    const oldIdentity = await cliOld.readLibraryBackupIdentity();
    const newIdentity = await cliNew.readLibraryBackupIdentity();
    assert.notEqual(oldIdentity.libraryId, newIdentity.libraryId);

    let activeCli = cliOld;
    let overrideWriterId: string | undefined;
    const runtime = createDownloadRuntimePortFixture({
      getUIAbilityContext: () => ({ filesDir }),
      readLibraryBackupIdentity: async () => {
        const id = await activeCli.readLibraryBackupIdentity();
        return overrideWriterId === undefined
          ? { libraryId: id.libraryId, writerInstanceId: id.writerInstanceId }
          : { libraryId: id.libraryId, writerInstanceId: overrideWriterId };
      },
      request: (method: string, params: Record<string, unknown>, options?: unknown) =>
        activeCli.request(method, params, options as never),
    });

    const bookOne = { sourceId: 'local', bookId: 'book-1', title: 'Book One', author: 'Author One' };
    const createContext = {
      ...bookOne,
      requestedCount: 1,
      confirmedBefore: 0,
      ownerAction: 'createPosition' as const,
    };

    // 1. Real Core bookmark.create commits, then settle is interrupted -> persisted confirmed intent bound to cliOld.
    const firstStore = new BookmarkOperationIntentStore(runtime as never, () => true);
    await seedLegacyIntent(cliOld, 'bookmark.create', {
      bookName: 'Book One',
      bookAuthor: 'Author One',
      chapterIndex: 0,
      chapterPos: 10,
      chapterName: 'Ch 1',
      bookText: 'Excerpt',
      content: '',
    }, createContext, 'confirmed');
    await assert.rejects(() => firstStore.reconcileResult(createContext, data => data, () => true),
      /操作已确认，记录收尾尚未完成/);

    const intentPath = path.join(filesDir, 'reader-bookmark-intent-v1.json');
    const saved = JSON.parse(await readFile(intentPath, 'utf8')) as {
      phase: string;
      libraryId?: string;
      writerInstanceId?: string;
    };
    assert.equal(saved.phase, 'confirmed');
    assert.equal(saved.libraryId, oldIdentity.libraryId);
    assert.equal(saved.writerInstanceId, oldIdentity.writerInstanceId);

    // 2. Same-library restore (same libraryId from cliOld, changed writerInstanceId) + missing receipt in cliNew.
    // Use cliNew for RPC (empty receipt DB) while spoofing old libraryId + restored writerInstanceId to prove writerInstanceId drift fails closed.
    const restoredRuntime = {
      getUIAbilityContext: () => ({ filesDir }),
      readLibraryBackupIdentity: async () => ({
        libraryId: oldIdentity.libraryId,
        writerInstanceId: `${oldIdentity.writerInstanceId}-restored`,
      }),
      request: (method: string, params: Record<string, unknown>, options?: unknown) =>
        cliNew.request(method, params, options as never),
    };
    const restoredStore = new BookmarkOperationIntentStore(restoredRuntime as never, () => true);
    await assert.rejects(
      restoredStore.reconcileResult(createContext, (d) => d, () => true),
      (err: unknown) => err instanceof ReadingOperationPendingError &&
        err.confirmed === true &&
        err.blocked === true &&
        /另一书库/.test(err.message),
    );

    // 3. Cross-library switch to REAL cliNew: ReaderDirectoryHost & ReadingDirectoryRecovery UI projection expose '清除旧记录'.
    activeCli = cliNew;
    overrideWriterId = undefined;

    const makeHost = () => new ReaderDirectoryHost({
      gateway: new ReadingBookmarkGateway(runtime as never, firstStore),
      ownsRuntime: () => true,
    });
    const makeOfflineHost = (clearStore: InstanceType<typeof CacheClearOperationIntentStore>) => new ReadingOfflineHost({
      gateway: new ReadingOfflineGateway(runtime as never, clearStore),
      ownsRuntime: () => true,
    });

    let latestOp: {
      action: string;
      book: { sourceId: string; bookId: string; title: string; author: string };
      generation: number;
      requestedCount: number;
      confirmedCount: number;
      completion: string;
      canContinueOriginal?: boolean;
      canDiscardOriginal?: boolean;
      recoveryAction?: string;
      projection: {
        receipt: { confirmation: string; readback: string };
        facts: { blockedReason?: string; message?: string; canRetry: boolean };
      };
    } | undefined;

    const host = makeHost();
    await host.load({
      book: bookOne,
      current: () => true,
      currentEntries: () => [],
      emitEntries() {},
      emitOperation(op: typeof latestOp) { latestOp = op; },
      failed() {},
    } as never);

    assert.ok(latestOp !== undefined);
    assert.equal(latestOp.projection.receipt.confirmation, 'confirmed');
    assert.equal(latestOp.canContinueOriginal, false);
    assert.equal(latestOp.canDiscardOriginal, true);
    assert.match(latestOp.projection.facts.blockedReason ?? '', /另一书库确认/);

    // Verify pure-TS surface projection renders pending notice with '清除旧记录' (NOT locked into 'readback').
    const recovery = readingDirectoryRecovery('pres-1', bookOne as never, latestOp as never, undefined, false);
    assert.equal(recovery.bookmarksKind, 'pending');
    assert.equal(recovery.canDiscardBookmarks, true);
    assert.equal(recovery.canContinueBookmarks, false);
    assert.equal(recovery.bookmarksReadbackFailed, false);
    const surface = projectDirectoryRecoverySurface(recovery);
    assert.equal(surface.readbackFailedIdentities.length, 0);
    assert.equal(surface.pendingItems.length, 1);
    assert.equal(surface.pendingItems[0].kind, 'bookmark');
    assert.equal(surface.pendingItems[0].secondaryActionLabel, '清除旧记录');
    assert.equal(surface.pendingItems[0].canDiscard, true);
    assert.equal(surface.pendingItems[0].canContinue, false);

    // Foreign-book non-brick: opening Book Two while host previously held Book One's blocked/confirmed state does not brick Book Two writes once discard cleared or on another book.
    const bookTwo = { sourceId: 'local', bookId: 'book-2', title: 'Book Two', author: 'Author Two' };
    await host.load({
      book: bookTwo,
      current: () => true,
      currentEntries: () => [],
      emitEntries() {},
      emitOperation() {},
      failed() {},
    } as never);
    assert.equal(host.bookmarkWriteEnabled(), true);

    // Switch back to Book One and discard via ReaderDirectoryHost.
    await host.load({
      book: bookOne,
      current: () => true,
      currentEntries: () => [],
      emitEntries() {},
      emitOperation(op: typeof latestOp) { latestOp = op; },
      failed() {},
    } as never);
    assert.ok(latestOp !== undefined);
    const discardedHost = await host.discardBlockedBookmark(latestOp.generation, {
      book: bookOne,
      current: () => true,
      currentEntries: () => [],
      emitEntries() {},
      emitOperation() {},
      failed() {},
    } as never);
    assert.equal(discardedHost, true);
    assert.equal(host.snapshot(), undefined);
    assert.equal(await firstStore.pending(), undefined);

    // 4. Legacy confirmed bookmark.delete without title/author reconciled via ReaderDirectoryHost.reconcileOriginalBookmark.
    const legacyOldDir = path.join(dir, 'core-old-legacy');
    await mkdir(legacyOldDir, { recursive: true });
    activeCli = await createRealCoreCliRuntime({
      dataDirectory: legacyOldDir,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
      beforeDispatch(method) {
        if (failSettle && (method === 'bookmark.operation.settle' || method === 'cache.clear.operation.settle')) {
          throw new Error('process interrupted before settle ACK');
        }
      },
    });
    managedClis.push(activeCli);
    const legacyCtx = { sourceId: 'local', bookId: 'book-1', requestedCount: 1, confirmedBefore: 0, ownerAction: 'delete' as const };
    await seedLegacyIntent(activeCli, 'bookmark.delete', { time: 100 }, legacyCtx, 'confirmed');
    await assert.rejects(() => firstStore.reconcileResult(legacyCtx, data => data, () => true),
      /操作已确认，记录收尾尚未完成/);
    activeCli = cliNew;
    const legacyHost = makeHost();
    const otherBinding = {
      book: bookTwo,
      current: () => true,
      currentEntries: () => [],
      emitEntries() {},
      emitOperation() {},
      failed() {},
    };
    await legacyHost.load(otherBinding as never);
    const originalRecovery = legacyHost.originalBookmarkRecovery();
    assert.ok(originalRecovery !== undefined);
    const verdict = await legacyHost.reconcileOriginalBookmark(originalRecovery.generation, originalRecovery.identity, otherBinding as never);
    assert.equal(verdict, 'pending');
    const afterReconcile = legacyHost.originalBookmarkRecovery();
    assert.ok(afterReconcile !== undefined);
    assert.match(afterReconcile.message, /另一书库确认/);
    assert.doesNotMatch(afterReconcile.message, /尚未取得合格回执/);

    const legacyRecovery = readingDirectoryRecovery('pres-2', bookTwo as never, undefined, undefined, false, undefined, afterReconcile);
    const legacySurface = projectDirectoryRecoverySurface(legacyRecovery);
    assert.equal(legacySurface.pendingItems[0].kind, 'originalBookmark');
    assert.equal(legacySurface.pendingItems[0].tag, '原书签记录');
    assert.equal(legacySurface.pendingItems[0].secondaryActionLabel, '清除旧记录');

    const legacyPending = await firstStore.pending();
    assert.ok(legacyPending !== undefined);
    assert.equal(await firstStore.discardBlocked(legacyPending), true);
    assert.equal(await firstStore.pending(), undefined);

    // 5. CacheClearOperationIntentStore + ReadingOfflineHost cross-library discard path & UI projection.
    activeCli = cliOld;
    const clearStore = new CacheClearOperationIntentStore(runtime as never, () => true);
    const clearCtx = { sourceId: 'local', bookId: 'book-1' };
    await seedLegacyIntent(cliOld, 'cache.clear', { scope: 'book', ...clearCtx }, clearCtx, 'confirmed');
    const inspectedClear = await clearStore.reconcileResult(clearCtx, data => data, () => true);
    assert.equal(inspectedClear.kind === 'confirmed' && inspectedClear.recovered.needsImageConfirmation, true);
    await assert.rejects(() => clearStore.continueOriginal(clearCtx, data => data, undefined, () => true, async () => {}),
      /操作已确认，记录收尾尚未完成/);
    activeCli = cliNew;

    const offlineHost = makeOfflineHost(clearStore);
    let latestOfflineOp: {
      action: string;
      sourceId: string;
      bookId: string;
      generation: number;
      canContinueOriginal?: boolean;
      canDiscardOriginal?: boolean;
      projection: { receipt: { confirmation: string; readback: string }; facts: { blockedReason?: string } };
    } | undefined;
    const offlineBinding = {
      session: {
        identity: { sourceId: 'local', bookId: 'book-1' },
        book: { ...bookOne, kind: 'novel', tocUrl: '', chapters: [] },
        entries: [],
        contentKind: 'novel',
      },
      current: () => true,
      currentEntries: () => [],
      emitEntries() {},
      emitOperation(op: typeof latestOfflineOp) { latestOfflineOp = op; },
      failed() {},
    };
    await offlineHost.load(offlineBinding as never);
    assert.ok(latestOfflineOp !== undefined);
    assert.equal(latestOfflineOp.action, 'clear');
    assert.equal(latestOfflineOp.projection.receipt.confirmation, 'confirmed');
    assert.equal(latestOfflineOp.canContinueOriginal, false);
    assert.equal(latestOfflineOp.canDiscardOriginal, true);

    const offlineRecovery = readingDirectoryRecovery('pres-3', bookOne as never, undefined, latestOfflineOp as never, true);
    assert.equal(offlineRecovery.offlineKind, 'pending');
    assert.equal(offlineRecovery.canDiscardOffline, true);
    assert.equal(offlineRecovery.offlineReadbackFailed, false);
    const offlineSurface = projectDirectoryRecoverySurface(offlineRecovery);
    assert.equal(offlineSurface.readbackFailedIdentities.length, 0);
    assert.equal(offlineSurface.pendingItems.length, 1);
    assert.equal(offlineSurface.pendingItems[0].kind, 'offline');
    assert.equal(offlineSurface.pendingItems[0].secondaryActionLabel, '清除旧记录');
    assert.equal(offlineSurface.pendingItems[0].canDiscard, true);

    assert.equal(await offlineHost.discardBlockedClear(latestOfflineOp.generation, offlineBinding as never), true);
    assert.equal(offlineHost.snapshot(), undefined);
    assert.equal(await clearStore.pending(), undefined);

    // 6. reconcileLibraryScopedIntents quarantines stale intent on library switch.
    const filesDir2 = path.join(dir, 'host-files-2');
    await mkdir(filesDir2, { recursive: true });
    const cliOldFail = await createRealCoreCliRuntime({
      dataDirectory: oldDataDir,
      filesDir: filesDir2,
      ErrorClass: ReaderCoreRequestError as never,
      beforeDispatch(method) {
        if (method === 'bookmark.create') {
          throw new Error('connection lost before dispatch');
        }
      },
    });
    managedClis.push(cliOldFail);
    let fenceCli = cliOldFail;
    const fenceRuntime = {
      getUIAbilityContext: () => ({ filesDir: filesDir2 }),
      readLibraryBackupIdentity: async () => {
        const id = await fenceCli.readLibraryBackupIdentity();
        return { libraryId: id.libraryId, writerInstanceId: id.writerInstanceId };
      },
      request: (method: string, params: Record<string, unknown>, options?: unknown) =>
        fenceCli.request(method, params, options as never),
    };
    const fenceStore = new BookmarkOperationIntentStore(fenceRuntime as never, () => true);
    await seedLegacyIntent(cliOldFail, 'bookmark.create', {
      bookName: 'Book One', bookAuthor: 'Author One', chapterIndex: 0, chapterPos: 20, chapterName: 'Ch 1',
      bookText: 'Excerpt 2', content: '',
    }, createContext, 'pending');
    await assert.rejects(() => fenceStore.continueOriginal(createContext, data => data, undefined, () => true),
      /connection lost before dispatch/);
    assert.ok(await fenceStore.pending() !== undefined);
    // Switch to cliNew -> reconcileLibraryScopedIntents quarantines file so pending() is undefined.
    fenceCli = cliNew;
    const switchedIdentity = await cliNew.readLibraryBackupIdentity();
    const quarantined = await reconcileLibraryScopedIntents(
      filesDir2,
      { libraryId: switchedIdentity.libraryId, writerInstanceId: switchedIdentity.writerInstanceId },
      true,
    );
    assert.ok(quarantined.some(item => item.endsWith('reader-bookmark-intent-v1.json')));
    assert.equal(await fenceStore.pending(), undefined);

    // H-4122-3: direct load() (even without calling reconcileLibraryScopedIntents first) quarantines foreign-library intent.
    const filesDir3 = path.join(dir, 'host-files-3');
    await mkdir(filesDir3, { recursive: true });
    let directCli = cliOldFail;
    const directRuntime = {
      getUIAbilityContext: () => ({ filesDir: filesDir3 }),
      readLibraryBackupIdentity: async () => {
        const id = await directCli.readLibraryBackupIdentity();
        return { libraryId: id.libraryId, writerInstanceId: id.writerInstanceId };
      },
      request: (method: string, params: Record<string, unknown>, options?: unknown) =>
        directCli.request(method, params, options as never),
    };
    const directStoreOld = new BookmarkOperationIntentStore(directRuntime as never, () => true);
    const directParams = await seedLegacyIntent(cliOldFail, 'bookmark.create', {
      bookName: 'Book Old', bookAuthor: 'Author Old', chapterIndex: 0, chapterPos: 5, chapterName: 'Ch 1',
      bookText: 'Old excerpt', content: '',
    }, createContext, 'pending');
    // The same v1 bytes are presented to the new activation in a separate files directory.
    const seeded = await readFile(path.join(filesDir2, 'reader-bookmark-intent-v1.json'));
    await writeFile(path.join(filesDir3, 'reader-bookmark-intent-v1.json'), seeded);
    assert.deepEqual((await directStoreOld.pending())?.params, directParams);
    await assert.rejects(() => directStoreOld.continueOriginal(createContext, data => data, undefined, () => true),
      /connection lost before dispatch/);
    directCli = cliNew;
    const directStoreNew = new BookmarkOperationIntentStore(directRuntime as never, () => true);
    assert.equal(await directStoreNew.pending(), undefined);
  } finally {
    await Promise.all(managedClis.map((cli) => cli.close()));
    await rm(dir, { recursive: true, force: true });
  }
});

test('R17 (real Core): legacy unscoped bookmark intent survives load(), reconciles when receipt exists, and fails closed when missing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-r17-real-'));
  const oldDataDir = path.join(dir, 'core-old');
  const newDataDir = path.join(dir, 'core-new');
  const filesDirLegacy = path.join(dir, 'host-files-legacy');
  const filesDirMissing = path.join(dir, 'host-files-missing');
  await Promise.all([
    mkdir(oldDataDir, { recursive: true }),
    mkdir(newDataDir, { recursive: true }),
    mkdir(filesDirLegacy, { recursive: true }),
    mkdir(filesDirMissing, { recursive: true }),
  ]);
  const managedClis: Array<{ close(): Promise<void> }> = [];
  try {
    const cliOld = await createRealCoreCliRuntime({
      dataDirectory: oldDataDir,
      filesDir: filesDirLegacy,
      ErrorClass: ReaderCoreRequestError as never,
    });
    const cliNew = await createRealCoreCliRuntime({
      dataDirectory: newDataDir,
      filesDir: filesDirMissing,
      ErrorClass: ReaderCoreRequestError as never,
    });
    managedClis.push(cliOld, cliNew);

    const legacyOpId = '12345678-1234-4234-8123-000000000001/1';
    const legacyParams = {
      operationId: legacyOpId,
      sequence: 1,
      bookName: 'Book One',
      bookAuthor: 'Author One',
      chapterIndex: 0,
      chapterPos: 55,
      chapterName: 'Ch Legacy',
      bookText: 'Legacy Quote',
      content: '',
    };
    await cliOld.request('bookmark.create', legacyParams);
    const bookOne = { sourceId: 'local', bookId: 'book-1', title: 'Book One', author: 'Author One' };
    const { writeFile: writeFsFile } = await import('node:fs/promises');
    const legacyRecord = {
      version: 1,
      method: 'bookmark.create',
      params: legacyParams,
      context: { ...bookOne, requestedCount: 1 },
      phase: 'pending',
    };
    await writeFsFile(path.join(filesDirLegacy, 'reader-bookmark-intent-v1.json'), JSON.stringify(legacyRecord), 'utf8');

    const legacyRuntime = {
      getUIAbilityContext: () => ({ filesDir: filesDirLegacy }),
      readLibraryBackupIdentity: async () => await cliOld.readLibraryBackupIdentity(),
      request: (method: string, params: Record<string, unknown>, options?: unknown) =>
        cliOld.request(method, params, options as never),
    };
    const createContext = { ...bookOne, requestedCount: 1, confirmedBefore: 0, ownerAction: 'createPosition' as const };
    const legacyStore = new BookmarkOperationIntentStore(legacyRuntime as never, () => true);
    assert.ok((await legacyStore.pending()) !== undefined, 'legacy unscoped bookmark intent must survive load()');
    await legacyStore.reconcileResult(createContext, (d) => d, () => true);
    assert.equal(await legacyStore.pending(), undefined, 'legacy unscoped intent settles via Core receipt');

    await writeFsFile(path.join(filesDirMissing, 'reader-bookmark-intent-v1.json'), JSON.stringify(legacyRecord), 'utf8');
    const legacyMissingRuntime = {
      getUIAbilityContext: () => ({ filesDir: filesDirMissing }),
      readLibraryBackupIdentity: async () => await cliNew.readLibraryBackupIdentity(),
      request: (method: string, params: Record<string, unknown>, options?: unknown) =>
        cliNew.request(method, params, options as never),
    };
    const legacyMissingStore = new BookmarkOperationIntentStore(legacyMissingRuntime as never, () => true);
    assert.ok((await legacyMissingStore.pending()) !== undefined);
    await assert.rejects(() => legacyMissingStore.reconcileResult(createContext, (d) => d, () => true), /找不到原回执|无法确认/);
  } finally {
    await Promise.all(managedClis.map((cli) => cli.close()));
    await rm(dir, { recursive: true, force: true });
  }
});

test('direct bookmark and retired-source writes settle Core’s old heads independently of the Host journal', async () => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), 'reader-w3a2-reading-'));
  const cli = await createRealCoreCliRuntime({
    dataDirectory: path.join(filesDir, 'core'), filesDir, ErrorClass: ReaderCoreRequestError as never,
  });
  try {
    const oldBook = { sourceId: 'source', bookId: 'old', title: 'Old', author: 'Author' };
    const oldMark = {
      bookName: oldBook.title, bookAuthor: oldBook.author, chapterIndex: 0, chapterPos: 4, chapterName: 'Old Chapter',
    };
    const oldBookmark = await seedLegacyIntent(cli, 'bookmark.create', oldMark, oldBook, 'confirmed');
    const oldClear = { sourceId: oldBook.sourceId, bookId: oldBook.bookId };
    const oldCache = await seedLegacyIntent(cli, 'cache.clear', { scope: 'book', ...oldClear }, oldClear, 'confirmed');
    const clearedImages: Array<[string, string]> = [];
    const runtime = createDownloadRuntimePortFixture(cli, {
      imageResources: { clearOfflineBookImages: async (sourceId, bookId) => { clearedImages.push([sourceId, bookId]); } },
    });
    const bookmarks = new BookmarkOperationIntentStore(runtime as never, () => true);
    const cache = new CacheClearOperationIntentStore(runtime as never, () => true);
    const gateway = new ReadingBookmarkGateway(runtime as never, bookmarks);
    const offlineGateway = new ReadingOfflineGateway(runtime as never, cache);
    const offline = new ReadingOfflineHost({ gateway: offlineGateway, ownsRuntime: () => true });

    const saved = await gateway.createPositionBookmark({
      bookName: 'Current', bookAuthor: 'Author', chapterIndex: 0, chapterOffset: 8, chapterTitle: 'Chapter One',
    }, () => true);
    assert.equal(saved.chapterOffset, 8);
    assert.equal((await gateway.listBookmarks('Current', 'Author')).length, 1);
    assert.equal((await gateway.listBookmarks('Old', 'Author')).length, 1);
    await offline.cleanupRetiredSource({ sourceId: 'source', bookId: 'retired' });
    assert.deepEqual(clearedImages, [['source', 'retired']]);

    assert.equal((await bookmarks.pending())?.params['operationId'], oldBookmark?.['operationId']);
    assert.equal((await cache.pending())?.params['operationId'], oldCache?.['operationId']);
    const oldBookmarkReceipt = (await cli.request('bookmark.operation.query', { operationId: oldBookmark?.['operationId'] })).data['receipt'];
    const oldCacheReceipt = (await cli.request('cache.clear.operation.query', { operationId: oldCache?.['operationId'] })).data['receipt'];
    assert.equal((oldBookmarkReceipt as { phase: string }).phase, 'settled');
    assert.equal((oldCacheReceipt as { phase: string }).phase, 'settled');

    await drainLegacyReadingOperations(runtime as never, () => true);
    assert.equal(await bookmarks.pending(), undefined);
    assert.ok(await cache.pending(), 'startup must preserve the old image intent');
    assert.equal((await offlineGateway.reconcileClearOperation(oldClear, () => true))?.needsImageConfirmation, true);
    assert.deepEqual(clearedImages, [['source', 'retired']]);
    assert.equal((await offlineGateway.reconcileClearOperation(oldClear, () => true, undefined, true))?.imagesCompleted, true);
    assert.deepEqual(clearedImages, [['source', 'retired'], ['source', 'old']]);
    assert.equal(await cache.pending(), undefined);

    await seedLegacyIntent(cli, 'bookmark.create', oldMark, oldBook, 'notDispatched');
    await drainLegacyReadingOperations(runtime as never, () => true);
    assert.equal(await bookmarks.pending(), undefined);
    assert.equal((await gateway.listBookmarks('Old', 'Author')).length, 1);

    const pending = await seedLegacyIntent(cli, 'bookmark.create', { ...oldMark, chapterPos: 9 }, oldBook, 'pending');
    await drainLegacyReadingOperations(runtime as never, () => true);
    assert.equal((await bookmarks.pending())?.params['operationId'], pending?.['operationId']);
    assert.equal((await gateway.listBookmarks('Old', 'Author')).length, 1);
    assert.ok(await bookmarks.continueOriginal(oldBook, data => data, undefined, () => true));
    assert.equal(await bookmarks.pending(), undefined);
    assert.equal((await gateway.listBookmarks('Old', 'Author')).length, 2);
  } finally {
    await cli.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('legacy continuation keeps an acknowledged mutation confirmed when receipt readback fails', async () => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), 'reader-bookmark-confirmed-'));
  let interruption = false;
  const cli = await createRealCoreCliRuntime({
    dataDirectory: path.join(filesDir, 'core'), filesDir, ErrorClass: ReaderCoreRequestError as never,
    onResult(method) { if (method === 'bookmark.create') interruption = true; },
    beforeDispatch(method) {
      if (interruption && method === 'bookmark.operation.query') {
        interruption = false;
        throw new Error('receipt transport unavailable after mutation ACK');
      }
    },
  });
  try {
    const book = { sourceId: 'source', bookId: 'book', title: 'Book', author: 'Author' };
    await seedLegacyIntent(cli, 'bookmark.create', { bookName: book.title, bookAuthor: book.author, chapterName: 'Chapter' },
      book, 'pending');
    const store = new BookmarkOperationIntentStore(cli as never, () => true);
    await assert.rejects(() => store.continueOriginal(book, data => data, undefined, () => true),
      (error: unknown) => error instanceof ReadingOperationPendingError && error.confirmed &&
        /receipt transport unavailable after mutation ACK/.test(error.message));
    assert.ok(await store.pending(), 'the migration file stays available for exact receipt cleanup');
    assert.equal((await store.reconcileResult(book, data => data, () => true)).kind, 'confirmed');
    assert.equal(await store.pending(), undefined);
    const { data } = await cli.request('bookmark.list', { bookName: book.title, bookAuthor: book.author });
    assert.equal((data['bookmarks'] as unknown[]).length, 1);
  } finally {
    await cli.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('live bookmark and image clear recover an interrupted ACK through the exact Core request with no Host journal', async () => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), 'reader-w3a2-live-receipts-'));
  const cli = await createRealCoreCliRuntime({
    dataDirectory: path.join(filesDir, 'core'), filesDir, ErrorClass: ReaderCoreRequestError as never,
  });
  try {
    const book = { sourceId: 'source', bookId: 'book', title: 'Book', author: 'Author' };
    const other = { ...book, bookId: 'other', title: 'Other' };
    const confirmedImages: Array<[string, string]> = [];
    const interrupted = new Map<string, NonNullable<FixtureParams>>();
    const hidden = new Set<string>();
    const calls: string[] = [];
    const runtime = createDownloadRuntimePortFixture({
      ...cli,
      async request(method: string, params: NonNullable<FixtureParams> = {},
        options?: { onDispatch?: () => void }) {
        if (params['expected'] !== undefined && hidden.has(params['operationId'] as string))
          throw new Error('exact receipt transport interrupted');
        options?.onDispatch?.();
        const response = await cli.request(method, params);
        if (method !== 'bookmark.create' && method !== 'cache.clear') return response;
        calls.push(method);
        if (interrupted.has(method)) return response;
        assert.equal(typeof params['operationId'], 'string');
        assert.equal(typeof params['sequence'], 'number');
        interrupted.set(method, params);
        hidden.add(params['operationId'] as string);
        throw new Error('Core commit ACK lost');
      },
    }, {
      imageResources: { clearOfflineBookImages: async (sourceId, bookId) => { confirmedImages.push([sourceId, bookId]); } },
    });
    const bookmarkOwner = new BookmarkOperationIntentStore(runtime as never, () => true);
    const cacheOwner = new CacheClearOperationIntentStore(runtime as never, () => true);
    const bookmarks = new ReadingBookmarkGateway(runtime as never, bookmarkOwner);
    const offline = new ReadingOfflineGateway(runtime as never, cacheOwner);
    const mark = {
      bookName: book.title, bookAuthor: book.author, chapterIndex: 0, chapterOffset: 3, chapterTitle: 'Chapter',
    };
    const pending = (error: unknown): boolean => error instanceof ReadingOperationPendingError && !error.confirmed;
    await assert.rejects(() => bookmarks.createPositionBookmark(mark, () => true, undefined, book), pending);
    await assert.rejects(() => offline.clearBookIdentity(book.sourceId, book.bookId, () => true), pending);
    assert.equal((await bookmarks.pendingBookmarkOperation(book))?.params['operationId'],
      interrupted.get('bookmark.create')?.['operationId']);
    assert.equal((await offline.pendingClearOperation(book))?.params['operationId'],
      interrupted.get('cache.clear')?.['operationId']);
    assert.deepEqual(confirmedImages, []);
    assert.equal((await bookmarks.createPositionBookmark({ ...mark, bookName: other.title }, () => true, undefined, other)).chapterOffset, 3);
    assert.deepEqual(calls, ['bookmark.create', 'cache.clear', 'bookmark.create']);
    hidden.clear();

    const markReceipt = await bookmarks.reconcileBookmarkOperation(book, () => true, undefined, true);
    assert.equal(markReceipt?.intent.params['operationId'], interrupted.get('bookmark.create')?.['operationId']);
    const clearReceipt = await offline.reconcileClearOperation({ sourceId: book.sourceId, bookId: book.bookId }, () => true, undefined, true);
    assert.equal(clearReceipt?.intent.params['operationId'], interrupted.get('cache.clear')?.['operationId']);
    assert.equal(clearReceipt?.imagesCompleted, true);
    assert.equal((await bookmarks.listBookmarks(book.title, book.author)).length, 1);
    assert.deepEqual(confirmedImages, [[book.sourceId, book.bookId]]);
    assert.deepEqual(calls, ['bookmark.create', 'cache.clear', 'bookmark.create']);
    for (const file of ['reader-bookmark-intent-v1.json', 'reader-cache-clear-intent-v1.json'])
      await assert.rejects(readFile(path.join(filesDir, file)), { code: 'ENOENT' });
  } finally {
    await cli.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

for (const initialFailure of ['image files', 'first Core query'] as const) {
  test(`a clear interrupted at ${initialFailure} finishes in the same runtime after its Core receipt is evicted`, async () => {
    const filesDir = await mkdtemp(path.join(os.tmpdir(), 'reader-w3a2-live-image-ring-'));
    const cli = await createRealCoreCliRuntime({
      dataDirectory: path.join(filesDir, 'core'), filesDir, ErrorClass: ReaderCoreRequestError as never,
    });
    try {
      const book = { sourceId: 'source', bookId: 'pinned-book' };
      const completed: string[] = [];
      let pinned = initialFailure === 'image files', missingReadback = initialFailure === 'first Core query';
      const runtime = createDownloadRuntimePortFixture({
        ...cli,
        async request(method: string, params: NonNullable<FixtureParams> = {}) {
          const expected = params['expected'] as NonNullable<FixtureParams> | undefined;
          if (missingReadback && method === 'cache.clear.operation.query' && expected?.['bookId'] === book.bookId) {
            missingReadback = false;
            throw new Error('first exact cache clear readback interrupted');
          }
          return cli.request(method, params);
        },
      }, {
        imageResources: {
          storage: {
            clearChapter: async () => assert.fail('the live image clear requires original file proofs'),
            captureClearFiles: async scope => scope.bookId === book.bookId ? ['pinned-image-proof'] : [],
          },
          clearCapturedFiles: async (scope, files) => {
            if (files.length === 0) return;
            assert.equal(scope.bookId, book.bookId);
            assert.deepEqual(files, ['pinned-image-proof']);
            if (pinned) throw new Error('READING_IMAGE_CLEAR_ASSETS_DEFERRED');
            completed.push(scope.bookId);
          },
        },
      });
      const offline = new ReadingOfflineGateway(runtime as never, new CacheClearOperationIntentStore(runtime as never, () => true));
      await assert.rejects(() => offline.clearBookIdentity(book.sourceId, book.bookId, () => true),
        (error: unknown) => error instanceof ReadingOperationPendingError && error.confirmed &&
          (initialFailure === 'image files' ? error.message === 'READING_IMAGE_CLEAR_ASSETS_DEFERRED' :
            error.message.includes('first exact cache clear readback interrupted')));
      const operationId = (await offline.pendingClearOperation(book))?.params['operationId'];
      assert.equal(typeof operationId, 'string');
      const otherOwner = new ReadingOfflineGateway(runtime as never, new CacheClearOperationIntentStore(runtime as never, () => true));
      for (let i = 0; i < 9; i += 1)
        await otherOwner.clearBookIdentity('source', `other-${i}`, () => true);
      const { data } = await cli.request('cache.clear.operation.query', { operationId });
      assert.equal(data['receipt'], null);

      pinned = false;
      assert.equal((await offline.reconcileClearOperation(book, () => true))?.imagesCompleted, true);
      assert.equal(await offline.pendingClearOperation(book), undefined);
      assert.deepEqual(completed, [book.bookId]);
    } finally {
      await cli.close();
      await rm(filesDir, { recursive: true, force: true });
    }
  });
}

test('cold restart finishes a matching committed image clear after the Core receipt ring advances', async () => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), 'reader-w3a2-cold-image-clear-'));
  const dataDirectory = path.join(filesDir, 'core');
  const directory = path.join(filesDir, 'reader-offline', 'images-v2', '.clear');
  const book = { sourceId: 'source', bookId: 'book' };
  const cleared: Array<[string, string]> = [];
  const leases: Array<Awaited<ReturnType<typeof createRealCoreCliRuntime>>> = [];
  try {
    const first = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError as never });
    leases.push(first);
    let sent: NonNullable<FixtureParams> | undefined;
    const runtime = createDownloadRuntimePortFixture({
      ...first,
      async request(method: string, params: NonNullable<FixtureParams> = {}, options?: { onDispatch?: () => void }) {
        if (params['expected'] !== undefined && sent !== undefined) throw new Error('process stopped after commit');
        if (method !== 'cache.clear') return first.request(method, params);
        assert.equal((await readdir(directory)).length, 1, 'the image anchor is durable before Core sees the clear');
        options?.onDispatch?.();
        await first.request(method, params);
        sent = params;
        throw new Error('lost ACK before physical image deletion');
      },
    }, {
      imageResources: {
        storage: {
          clearChapter: async () => assert.fail('cold recovery needs the original physical file proof'),
          captureClearFiles: async scope => scope.bookId === book.bookId ? ['original-file-proof'] : [],
        },
        clearCapturedFiles: async ({ sourceId, bookId }, files) => {
          if (files.length === 0) return;
          assert.deepEqual(files, ['original-file-proof']);
          cleared.push([sourceId, bookId]);
        },
      },
    });
    const cache = new ReadingOfflineGateway(runtime as never, new CacheClearOperationIntentStore(runtime as never, () => true));
    await assert.rejects(() => cache.clearBookIdentity(book.sourceId, book.bookId, () => true), /process stopped after commit/);
    assert.deepEqual(cleared, []);
    assert.ok(sent);
    const [file] = await readdir(directory);
    assert.ok(file?.endsWith('.core-image-clear-v1.json'));
    assert.equal(JSON.parse(await readFile(path.join(directory, file), 'utf8')).operationId, sent['operationId']);
    await first.close();

    const other = await createRealCoreCliRuntime({
      dataDirectory: path.join(filesDir, 'other-core'), filesDir, ErrorClass: ReaderCoreRequestError as never,
    });
    leases.push(other);
    await recoverReadingImageClears(other as never, runtime.imageResources, () => true);
    assert.deepEqual(cleared, []);
    assert.deepEqual(await readdir(directory), [file]);

    const reopened = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError as never });
    leases.push(reopened);
    let preservationWindow = false;
    const newerRuntime = {
      ...reopened, readingEntryPreparations: runtime.readingEntryPreparations,
      async request(method: string, params: NonNullable<FixtureParams> = {}) {
        if (method === 'cache.clear.operation.settle' || method === 'cache.clear') preservationWindow = false;
        if (method === 'cache.clear.operation.query' && params['operationId'] === sent?.['operationId']) preservationWindow = true;
        return reopened.request(method, params);
      },
      async readLibraryBackupIdentity() {
        if (preservationWindow) throw new Error('identity reader temporarily unavailable during preservation');
        return reopened.readLibraryBackupIdentity();
      },
      imageResources: {
        ...runtime.imageResources,
        clearOfflineBookImages: async (sourceId: string, bookId: string) => { cleared.push([sourceId, bookId]); },
      },
    };
    const newer = new ReadingOfflineGateway(newerRuntime as never, new CacheClearOperationIntentStore(newerRuntime as never, () => true));
    await newer.clearBookIdentity('source', 'other-book-first', () => true);
    assert.match(JSON.parse(await readFile(path.join(directory, file), 'utf8')).committedFingerprint, /^[0-9a-f]{64}$/);
    const legacy = { sourceId: 'source', bookId: 'old-v1-book' };
    const legacyParams = await seedLegacyIntent(reopened, 'cache.clear', { ...legacy, scope: 'book' }, legacy, 'pending');
    await reopened.request('cache.clear', legacyParams);
    failedLegacyRead = path.join(filesDir, 'reader-cache-clear-intent-v1.json');
    try {
      await assert.rejects(() => newer.clearBookIdentity('source', 'other-book-with-io-error', () => true), /旧操作记录暂不可读/);
    } finally { failedLegacyRead = undefined; }
    const retainedHead = (await reopened.request('cache.clear.operation.query', { operationId: legacyParams?.['operationId'] })).data;
    assert.equal((retainedHead['receipt'] as { phase: string }).phase, 'committed');
    assert.equal((retainedHead['head'] as { operationId: string }).operationId, legacyParams?.['operationId']);
    for (let i = 0; i < 9; i += 1)
      await newer.clearBookIdentity('source', `other-book-${i}`, () => true);
    assert.deepEqual(cleared, []);
    const { data } = await reopened.request('cache.clear.operation.query', { operationId: sent['operationId'] });
    assert.equal(data['receipt'], null);
    assert.match(JSON.parse(await readFile(path.join(directory, file), 'utf8')).committedFingerprint, /^[0-9a-f]{64}$/);
    const afterColdRestart = {
      ...reopened,
      async request(method: string, params: NonNullable<FixtureParams>) {
        assert.notEqual(method, 'cache.clear', 'cold image recovery cannot issue a new Core clear');
        return reopened.request(method, params);
      },
    };
    await recoverReadingImageClears(afterColdRestart as never, runtime.imageResources, () => true);
    await recoverReadingImageClears(afterColdRestart as never, runtime.imageResources, () => true);
    assert.deepEqual(cleared, [[book.sourceId, book.bookId]]);
    assert.deepEqual(await readdir(directory), []);

    const evicted = await reopened.request('cache.clear.operation.query', { operationId: legacyParams?.['operationId'] });
    assert.equal(evicted.data['receipt'], null);
    const v1 = path.join(filesDir, 'reader-cache-clear-intent-v1.json');
    assert.equal(JSON.parse(await readFile(v1, 'utf8')).phase, 'confirmed');
    assert.equal((await newer.reconcileClearOperation(legacy, () => true))?.needsImageConfirmation, true);
    assert.deepEqual(cleared, [[book.sourceId, book.bookId]], 'v1 proof is not consent to clear current pictures');
    const recovered = await newer.reconcileClearOperation(legacy, () => true, undefined, true);
    assert.equal(recovered?.imagesCompleted, true);
    assert.deepEqual(cleared, [[book.sourceId, book.bookId], [legacy.sourceId, legacy.bookId]]);
    assert.equal(await readFile(v1, 'utf8'), '');
  } finally {
    await Promise.all(leases.map(runtime => runtime.close()));
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('M26 & M27: ReaderDirectoryHost and ReadingOfflineHost settle queued load() and unregister scope on close', async () => {
  const runtimeOwner = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: path.join(os.tmpdir(), 'unused-m26') }),
    request: async () => ({ data: {} }),
  });
  const dirHost = ReaderDirectoryHost.forRuntime(runtimeOwner as never, () => true)!;
  const offlineHost = ReadingOfflineHost.forRuntime(runtimeOwner as never, () => true)!;

  const scopedRuntime = { ...runtimeOwner };
  let dirProjectionReads = 0;
  let dirPendingCalls = 0;
  let dirPendingStarted!: () => void;
  const dirPendingStartedPromise = new Promise<void>((resolve) => { dirPendingStarted = resolve; });
  let releaseDirPending!: () => void;
  const scopedDir = new ReaderDirectoryHost({
    gateway: {
      loadBookmarkProjection: async () => {
        dirProjectionReads += 1;
        return [];
      },
      pendingBookmarkOperation: async () => {
        dirPendingCalls += 1;
        if (dirPendingCalls === 1) {
          dirPendingStarted();
          await new Promise<void>((resolve) => { releaseDirPending = resolve; });
        }
        return undefined;
      },
      bookmarkAuthorityAvailable: () => false,
    } as never,
    ownsRuntime: () => true,
    activationScope: scopedRuntime,
  });
  let offProjectionReads = 0;
  let offPendingCalls = 0;
  let offPendingStarted!: () => void;
  const offPendingStartedPromise = new Promise<void>((resolve) => { offPendingStarted = resolve; });
  let releaseOffPending!: () => void;
  const scopedOffline = new ReadingOfflineHost({
    gateway: {
      loadDirectoryProjection: async () => {
        offProjectionReads += 1;
        return [];
      },
      pendingClearOperation: async () => {
        offPendingCalls += 1;
        if (offPendingCalls === 1) {
          offPendingStarted();
          await new Promise<void>((resolve) => { releaseOffPending = resolve; });
        }
        return undefined;
      },
      clearAuthorityAvailable: () => false,
    } as never,
    ownsRuntime: () => true,
    activationScope: scopedRuntime,
  });

  const book = { sourceId: 's', bookId: 'b', title: 'T', author: 'A' };
  const pActiveDir = scopedDir.load({ book, current: () => true, currentEntries: () => [], emitEntries: () => {} });
  await dirPendingStartedPromise;
  const pQueuedDir = scopedDir.load({ book, current: () => true, currentEntries: () => [], emitEntries: () => {} });

  const session = { identity: { sourceId: 's', bookId: 'b' }, book, entries: [], contentKind: 'text' };
  const pActiveOff = scopedOffline.load({ session: session as never, current: () => true, currentEntries: () => [], emitEntries: () => {} });
  await offPendingStartedPromise;
  const pQueuedOff = scopedOffline.load({ session: session as never, current: () => true, currentEntries: () => [], emitEntries: () => {} });

  // M26: flushRegisteredLibraryCaches() must resolve queued load() callers immediately BEFORE active operation finishes, without replaying queued load!
  let queuedResolvedBeforeRelease = false;
  void Promise.all([pQueuedDir, pQueuedOff]).then(() => { queuedResolvedBeforeRelease = true; });
  flushRegisteredLibraryCaches(undefined, scopedRuntime);
  await Promise.all([pQueuedDir, pQueuedOff]);
  assert.equal(queuedResolvedBeforeRelease, true);
  releaseDirPending();
  releaseOffPending();
  await Promise.all([pActiveDir, pActiveOff]);
  assert.equal(dirProjectionReads, 0, 'library activation reset retires the pre-reset active load and settles the queued load without replaying');
  assert.equal(offProjectionReads, 1);

  // M27: clearing activationScope unregisters both hosts (and forRuntime-registered hosts cleanly release too).
  clearLibraryActivationCacheResets(scopedRuntime);
  clearLibraryActivationCacheResets(runtimeOwner);
  assert.equal(dirHost.busy(), false);
  assert.equal(offlineHost.busy(), false);
});
