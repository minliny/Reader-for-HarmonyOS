import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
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
} = await import('../../entry/src/main/ets/features/reading/application/ReadingOperationIntents.ts');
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

test('R23 (real Core): cross-library & restore recovery preserves confirmed message, exposes discard UI, and resets warm cache', async () => {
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
    await assert.rejects(
      firstStore.execute('bookmark.create', {
        bookName: 'Book One',
        bookAuthor: 'Author One',
        chapterIndex: 0,
        chapterPos: 10,
        chapterName: 'Ch 1',
        bookText: 'Excerpt',
        content: '',
      }, createContext, (d) => d, undefined, () => true),
      /操作已确认，记录收尾尚未完成/,
    );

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
    await assert.rejects(
      firstStore.execute('bookmark.delete', { time: 100 }, legacyCtx, (d) => d, undefined, () => true),
      /操作已确认，记录收尾尚未完成/,
    );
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
    await assert.rejects(
      clearStore.execute('cache.clear', { scope: 'book', sourceId: 'local', bookId: 'book-1' }, clearCtx, (d) => d, undefined, () => true),
      /操作已确认，记录收尾尚未完成/,
    );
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

    // 6. reconcileLibraryScopedIntents quarantines stale intent on library switch AND clears warmByPath cache.
    const filesDir2 = path.join(dir, 'host-files-2');
    await mkdir(filesDir2, { recursive: true });
    let failCreateDispatch = true;
    const cliOldFail = await createRealCoreCliRuntime({
      dataDirectory: oldDataDir,
      filesDir: filesDir2,
      ErrorClass: ReaderCoreRequestError as never,
      beforeDispatch(method) {
        if (failCreateDispatch && method === 'bookmark.create') {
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
    await assert.rejects(
      fenceStore.execute('bookmark.create', {
        bookName: 'Book One',
        bookAuthor: 'Author One',
        chapterIndex: 0,
        chapterPos: 20,
        chapterName: 'Ch 1',
        bookText: 'Excerpt 2',
        content: '',
      }, createContext, (d) => d, undefined, () => true),
      /connection lost before dispatch/,
    );
    assert.ok(await fenceStore.pending() !== undefined);
    // Switch to cliNew -> reconcileLibraryScopedIntents quarantines file AND clears warmByPath so pending() is undefined.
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
    await assert.rejects(
      directStoreOld.execute('bookmark.create', {
        bookName: 'Book Old',
        bookAuthor: 'Author Old',
        chapterIndex: 0,
        chapterPos: 5,
        chapterName: 'Ch 1',
        bookText: 'Old excerpt',
        content: '',
      }, createContext, (d) => d, undefined, () => true),
      /connection lost before dispatch/,
    );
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
  flushRegisteredLibraryCaches();
  await Promise.all([pQueuedDir, pQueuedOff]);
  assert.equal(queuedResolvedBeforeRelease, true);
  releaseDirPending();
  releaseOffPending();
  await Promise.all([pActiveDir, pActiveOff]);
  assert.equal(dirProjectionReads, 1, 'only the original active load ran; queued load was settled without replaying');
  assert.equal(offProjectionReads, 1);

  // M27: clearing activationScope unregisters both hosts (and forRuntime-registered hosts cleanly release too).
  clearLibraryActivationCacheResets(scopedRuntime);
  clearLibraryActivationCacheResets(runtimeOwner);
  assert.equal(dirHost.busy(), false);
  assert.equal(offlineHost.busy(), false);
});
