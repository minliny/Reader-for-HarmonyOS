import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { JsonObject, RequestOptions } from '@reader/core-harmony';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__readerStageFsHooks' }),
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.security.cryptoFramework': `
      import { createHash } from 'node:crypto';
      export default {
        createMd() {
          const h = createHash('sha256');
          return {
            async update({ data }) {
              if (globalThis.__readerPauseHashUpdate) {
                await globalThis.__readerPauseHashUpdate();
              }
              h.update(data);
            },
            async digest() { return { data: new Uint8Array(h.digest()) }; },
          };
        },
      };
    `,
    '@ohos.file.fileuri': 'export default { FileUri: class { constructor(uri) { this.name = uri.split("/").pop() || ""; } } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '../platform/reading-resources/MangaImagePlatform': 'export class MangaImageTransferHost { static instance = { inspect: async () => ({}) }; }',
    '../platform/reading-resources/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {} }; }',
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
});

const { ReaderHostLocalBookAssets } =
  await import('../../entry/src/main/ets/app/ReaderHostLocalBookAssets.ts');
const { recoverPendingLocalImportFinalizes } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeStartup.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

function sha256Hex(payload: string): string {
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

test('closing the owner cancels each deferred import RPC and preserves unresolved local files', async () => {
  for (const retiringAt of ['import.finalize', 'bookshelf.list', 'local_book.toc']) {
    let ready = true;
    let removed = false;
    let reconciled = false;
    const calls: string[] = [];
    let cancellation: Array<boolean | undefined> = [];
    const bookId = 'local:deferred';
    const host = { localBooks: {
      readPendingLocalImportFinalizes: async () => retiringAt === 'import.finalize'
        ? [{ transactionId: 'deferred-operation', rollbackToken: {} }] : [],
      removePendingLocalImportFinalize: async () => { removed = true; },
      reconcileAbandonedStagesWithCore: async (inspect: (bookId: string) => Promise<boolean | undefined>) => {
        reconciled = true;
        assert.equal(await inspect(bookId), undefined);
      },
      reconcileOrphanLocalBookAssetsWithCore: async () => true,
    } };
    const runtime = {
      request: async (method: string, _params: JsonObject, options: RequestOptions) => {
        calls.push(method);
        // Return a late success even when cancellation became visible, as a
        // transport can have already collected the terminal receipt.
        if (method === retiringAt) {
          const before = options.shouldCancel?.();
          ready = false;
          cancellation = [before, options.shouldCancel?.()];
        }
        if (method === 'import.finalize') return { data: { kind: 'localBook', data: { finalized: true } } };
        if (method === 'bookshelf.list') return { data: { books: [], total: 0 } };
        assert.equal(method, 'local_book.toc');
        return { data: { sourceId: 'local', bookId, toc: [] } };
      },
    };
    await recoverPendingLocalImportFinalizes(host as never, runtime as never, () => ready);
    assert.deepEqual(calls, retiringAt === 'local_book.toc' ? ['bookshelf.list', retiringAt] : [retiringAt]);
    assert.deepEqual(cancellation, [false, true]);
    assert.equal(ready, false);
    assert.equal(removed, false);
    assert.equal(reconciled, retiringAt === 'local_book.toc');
  }
});

test('ReaderHostLocalBookAssets rejects new local-book work after runtime retirement', async () => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), 'reader-local-book-admission-'));
  try {
    const assets = new ReaderHostLocalBookAssets(
      { filesDir } as never,
      undefined,
      undefined,
      undefined,
      (): boolean => false,
    );
    await assert.rejects(assets.selectLocalBookInputs((): boolean => true),
      /no longer available after teardown/);
    await assert.rejects(assets.prepareSystemLocalBookInput('file:///late.txt'),
      /no longer available after teardown/);
    await assert.rejects(assets.commitLocalBookInput({
      fileName: 'late.txt',
      bookId: `local:${'a'.repeat(64)}`,
      stagedPath: '/tmp/late.source',
      assetKind: 'source',
    }), /no longer available after teardown/);
    await assert.rejects(assets.retainedLocalBookSourcePath(`local:${'a'.repeat(64)}`, (): boolean => true),
      /no longer available after teardown/);
  } finally {
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('R33: active .book stage survives concurrent Core reconciliation while orphans unlink and accepted books promote', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-r33-stage-'));
  try {
    const stageDir = path.join(dir, 'reader-import', 'staging');
    const assetDir = path.join(dir, 'reader-import', 'books');
    await mkdir(stageDir, { recursive: true });

    const orphanContent = 'orphan unimported book bytes';
    const orphanHash = sha256Hex(orphanContent);
    const orphanStage = path.join(stageDir, `100-1-${orphanHash}.source`);
    await writeFile(orphanStage, orphanContent, 'utf8');

    const acceptedContent = 'core accepted book bytes';
    const acceptedHash = sha256Hex(acceptedContent);
    const acceptedStage = path.join(stageDir, `100-2-${acceptedHash}.source`);
    await writeFile(acceptedStage, acceptedContent, 'utf8');

    // Abandoned scratch .book must be cleaned up, while an ACTIVE concurrent .book must survive!
    const scratchStage = path.join(stageDir, '100-3.book');
    await writeFile(scratchStage, 'partial', 'utf8');

    const activeSrc = path.join(dir, 'concurrent-pick.txt');
    const activeContent = 'concurrent active local book bytes';
    const activeHash = sha256Hex(activeContent);
    await writeFile(activeSrc, activeContent, 'utf8');

    const assets = new ReaderHostLocalBookAssets({ filesDir: dir } as never);
    // Complete initial startup sweep first so prepareSystemLocalBookInput starts hashing.
    await assets.reconcileAbandonedStagesWithCore(async () => undefined);
    assert.equal(existsSync(scratchStage), false);

    let enteredCopy!: () => void;
    let releaseCopy!: () => void;
    const copyEntered = new Promise<void>(r => { enteredCopy = r; });
    const copyGate = new Promise<void>(r => { releaseCopy = r; });
    (globalThis as Record<string, unknown>).__readerPauseHashUpdate = async () => {
      enteredCopy();
      (globalThis as Record<string, unknown>).__readerPauseHashUpdate = undefined;
      await copyGate;
    };

    const stagingPromise = assets.prepareSystemLocalBookInput(`file://${activeSrc}`);
    await Promise.race([
      copyEntered,
      stagingPromise.then(() => { throw new Error('staging finished before pause hook'); }),
    ]);
    // Run concurrent reconciliation while the active `.book` file is mid-copy!
    await assets.reconcileAbandonedStagesWithCore(async (bookId: string) => bookId === `local:${acceptedHash}`);
    releaseCopy();
    const prep = await stagingPromise;
    assert.equal(prep.state, 'ready');
    if (prep.state === 'ready') {
      assert.equal(prep.input.bookId, `local:${activeHash}`);
      assert.equal(existsSync(prep.input.stagedPath), true, 'active .book must survive concurrent sweep');
      await assets.discardLocalBookInput(prep.input);
    }

    assert.equal(existsSync(orphanStage), false);
    assert.equal(existsSync(path.join(assetDir, `${orphanHash}.source`)), false);
    assert.equal(existsSync(acceptedStage), false);
    assert.equal(await readFile(path.join(assetDir, `${acceptedHash}.source`), 'utf8'), acceptedContent);
  } finally {
    (globalThis as Record<string, unknown>).__readerPauseHashUpdate = undefined;
    await rm(dir, { recursive: true, force: true });
  }
});

test('R33 (real Core): startup recovery promotes Core-materialized pre-shelf books, defers during migration, unlinks orphans, and unblocks re-import', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-r33-real-cli-'));
  const dataDir = path.join(dir, 'core-data');
  const filesDir = path.join(dir, 'host-files');
  try {
    const stageDir = path.join(filesDir, 'reader-import', 'staging');
    const assetDir = path.join(filesDir, 'reader-import', 'books');
    await Promise.all([
      mkdir(dataDir, { recursive: true }),
      mkdir(stageDir, { recursive: true }),
    ]);

    const cli = await createRealCoreCliRuntime({
      dataDirectory: dataDir,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    try {

    const persistedContent = '第一章 开始\n正文内容非常完整，足以确保本地书籍解析成功。';
    const persistedHash = sha256Hex(persistedContent);
    const persistedBookId = `local:${persistedHash}`;
    const persistedStage = path.join(stageDir, `200-1-${persistedHash}.source`);
    await writeFile(persistedStage, persistedContent, 'utf8');

    // Persist persistedBookId into REAL Core SQLite WITHOUT calling bookshelf.upsert
    // (simulates a crash right between import.persist and bookshelf.upsertBook).
    const parsed = await cli.request('import.parse', {
      kind: 'localBook',
      input: { bookId: persistedBookId, fileName: 'persisted.txt', filePath: persistedStage },
    });
    const transactionId = `r33-real-${Date.now()}`;
    const persisted = await cli.request('import.persist', {
      transactionId,
      parsed: parsed.data,
    });
    const pendingFinalize = { transactionId, rollbackToken: persisted.data['rollbackToken'] };
    let pending: typeof pendingFinalize[] = [];

    const realOrphanContent = 'true core orphan bytes not imported anywhere';
    const realOrphanHash = sha256Hex(realOrphanContent);
    const realOrphanStage = path.join(stageDir, `200-2-${realOrphanHash}.source`);
    await writeFile(realOrphanStage, realOrphanContent, 'utf8');

    const assets = new ReaderHostLocalBookAssets({ filesDir } as never);
    const host = {
      getContext: () => ({ filesDir }),
      localBooks: {
        readPendingLocalImportFinalizes: async () => pending,
        removePendingLocalImportFinalize: async (id: string) => {
          assert.equal(id, transactionId);
          pending = [];
        },
        reconcileAbandonedStagesWithCore: (fn: (bookId: string) => Promise<boolean | undefined>) =>
          assets.reconcileAbandonedStagesWithCore(fn),
        reconcileOrphanLocalBookAssetsWithCore: (fn: (bookId: string) => Promise<boolean | undefined>) =>
          assets.reconcileOrphanLocalBookAssetsWithCore(fn),
      },
    };

    // 1. Active system migration manifest defers ALL staged files without querying Core.
    const migDir = path.join(filesDir, 'reader-system-migration-pending-v1');
    await mkdir(migDir, { recursive: true });
    await writeFile(path.join(migDir, 'manifest.json'), '{}');
    await recoverPendingLocalImportFinalizes(host as never, {
      request: async () => { throw new Error('must not reconcile while migration pending'); },
    } as never, () => true);
    assert.equal(existsSync(persistedStage), true);
    assert.equal(existsSync(realOrphanStage), true);
    await rm(migDir, { recursive: true, force: true });

    // 2. Against REAL reader-cli: empty bookshelf.list, Core local_book.toc proves persistedBookId is materialized (-> PROMOTE!)
    // while realOrphan returns real Core INVALID_PARAMS + { sourceId: 'local', bookId } (-> UNLINK!).
    pending = [pendingFinalize];
    const recoveryTimeouts: Array<[string, number | undefined]> = [];
    const transport = {
      request(method: string, params: JsonObject, options: RequestOptions) {
        recoveryTimeouts.push([method, options.timeoutMs]);
        return cli.request(method, params);
      },
    };
    await recoverPendingLocalImportFinalizes(host as never, transport as never, () => true);
    assert.deepEqual(pending, []);
    assert.deepEqual(recoveryTimeouts.filter(([method]) =>
      method === 'import.finalize' || method === 'local_book.toc' || method === 'local_book.original.reclaim.verify'),
      [['import.finalize', 180_000], ['local_book.toc', 120_000], ['local_book.toc', 120_000],
        ['local_book.original.reclaim.verify', 120_000], ['local_book.toc', 120_000]]);

    assert.equal(existsSync(persistedStage), false);
    assert.equal(await readFile(path.join(assetDir, `${persistedHash}.source`), 'utf8'), persistedContent);
    assert.equal(existsSync(realOrphanStage), false);
    assert.equal(existsSync(path.join(assetDir, `${realOrphanHash}.source`)), false);

    // 2b. S-P0-2 fail-closed: when local_book.original.reclaim.verify throws or reports blockers,
    // startup reconciliation must retain the staged .source file.
    const blockedOrphanContent = 'orphan guarded by reclaim verify fail-closed';
    const blockedOrphanHash = sha256Hex(blockedOrphanContent);
    const blockedOrphanStage = path.join(stageDir, `200-3-${blockedOrphanHash}.source`);
    await writeFile(blockedOrphanStage, blockedOrphanContent, 'utf8');
    let reclaimMode: 'throw' | 'blocker' = 'throw';
    const failClosedTransport = {
      request(method: string, params: JsonObject) {
        if (method === 'local_book.original.reclaim.verify') {
          if (reclaimMode === 'throw') throw new Error('RECLAIM_VERIFY_RPC_FAILED');
          return Promise.resolve({
            data: {
              bookId: `local:${blockedOrphanHash}`,
              sha256: blockedOrphanHash,
              reclaimable: true,
              checkedRevision: 'rev-1',
              blockers: [{ category: 'restored_local_position_archives', source: 'restored_local_position_archives', reason: 'retained' }],
            },
          });
        }
        return cli.request(method, params);
      },
    };
    await recoverPendingLocalImportFinalizes(host as never, failClosedTransport as never, () => true);
    assert.equal(existsSync(blockedOrphanStage), true, 'RPC error must retain orphan .source');
    reclaimMode = 'blocker';
    await recoverPendingLocalImportFinalizes(host as never, failClosedTransport as never, () => true);
    assert.equal(existsSync(blockedOrphanStage), true, 'non-empty blockers must retain orphan .source even if reclaimable=true');
    // Clean up test file before step 3 so subsequent scan sees expected clean state.
    await rm(blockedOrphanStage, { force: true });

    // 3. Verify deferred-stage re-import deadlock fix: if a pre-Core deferred stage exists for reImportContent,
    // registering coreStageReconciler resolves it cleanly instead of failing with 'awaiting stage recovery'.
    const reImportContent = 're-imported after pre-Core deferral bytes';
    const reImportHash = sha256Hex(reImportContent);
    const deferredStage = path.join(stageDir, `300-1-${reImportHash}.source`);
    await writeFile(deferredStage, reImportContent, 'utf8');
    const reImportSourceFile = path.join(dir, 'reimport.txt');
    await writeFile(reImportSourceFile, reImportContent, 'utf8');

    const freshAssets = new ReaderHostLocalBookAssets({ filesDir } as never);
    freshAssets.setCoreStageReconciler(() => recoverPendingLocalImportFinalizes({
      ...host,
      localBooks: {
        ...host.localBooks,
        reconcileAbandonedStagesWithCore: (
          fn: (bookId: string) => Promise<boolean | undefined>,
        ) => freshAssets.reconcileAbandonedStagesWithCore(fn),
        reconcileOrphanLocalBookAssetsWithCore: (
          fn: (bookId: string) => Promise<boolean | undefined>,
        ) => freshAssets.reconcileOrphanLocalBookAssetsWithCore(fn),
      },
    } as never, cli as never, () => true));
    const rePrep = await freshAssets.prepareSystemLocalBookInput(`file://${reImportSourceFile}`);
    assert.equal(rePrep.state, 'ready');
    if (rePrep.state === 'ready') {
      assert.equal(rePrep.input.bookId, `local:${reImportHash}`);
      await freshAssets.discardLocalBookInput(rePrep.input);
    }

    // 4. R04: releaseActiveLocalBookStage frees active lock on recoveryPending without deleting staged bytes,
    // allowing reconcileAbandonedStagesWithCore and subsequent re-import of the same content to succeed.
    const r04Content = 'R04 recoveryPending staged original bytes';
    const r04Hash = sha256Hex(r04Content);
    const r04SourceFile = path.join(dir, 'r04-recovery-pending.txt');
    await writeFile(r04SourceFile, r04Content, 'utf8');
    const r04Assets = new ReaderHostLocalBookAssets({ filesDir } as never);
    const r04Prep = await r04Assets.prepareSystemLocalBookInput(`file://${r04SourceFile}`);
    assert.equal(r04Prep.state, 'ready');
    if (r04Prep.state === 'ready') {
      assert.equal(existsSync(r04Prep.input.stagedPath), true);
      r04Assets.releaseActiveLocalBookStage(r04Prep.input);
      assert.equal(existsSync(r04Prep.input.stagedPath), true);

      // Re-import now succeeds without tripping 'Local book original is awaiting stage recovery',
      // and reconciliation unlinks the abandoned orphan cleanly.
      await r04Assets.reconcileAbandonedStagesWithCore(async () => false);
      assert.equal(existsSync(r04Prep.input.stagedPath), false);
      const r04Reimport = await r04Assets.prepareSystemLocalBookInput(`file://${r04SourceFile}`);
      assert.equal(r04Reimport.state, 'ready');
      if (r04Reimport.state === 'ready') {
        assert.equal(r04Reimport.input.bookId, `local:${r04Hash}`);
        await r04Assets.discardLocalBookInput(r04Reimport.input);
      }
    }
    } finally {
      await cli.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('same-content import copies while the startup scan is blocked, then fails closed on unresolved ownership after a scan retry', async t => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), 'reader-import-cold-fence-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__readerStageFsHooks;
    delete (globalThis as Record<string, unknown>).__readerPauseHashUpdate;
    await rm(filesDir, { recursive: true, force: true });
  });
  const stage = path.join(filesDir, 'reader-import', 'staging');
  const original = 'same original with an unresolved Core import';
  const stale = path.join(stage, `100-1-${sha256Hex(original)}.source`);
  const source = path.join(filesDir, 'source.txt');
  await mkdir(stage, { recursive: true });
  await writeFile(stale, original);
  await writeFile(source, original);
  const observed = Promise.withResolvers<void>();
  const copied = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let listings = 0;
  const global = globalThis as Record<string, unknown>;
  global.__readerStageFsHooks = { async beforeListFile(target: string) {
    if (target !== stage || ++listings !== 1) return;
    observed.resolve();
    await release.promise;
    throw Object.assign(new Error('initial directory inventory unavailable'), { code: 'EACCES' });
  } };
  global.__readerPauseHashUpdate = () => { copied.resolve(); };
  const host = new ReaderHostLocalBookAssets({ filesDir } as never, undefined, undefined, undefined);
  const picked = host.prepareSystemLocalBookInput(`file://${source}`);
  try {
    await Promise.all([observed.promise, copied.promise]);
    const result = await Promise.race([picked.then(() => 'settled'), new Promise(resolve => setTimeout(resolve, 30, 'waiting'))]);
    assert.equal(result, 'waiting');
  } finally { release.resolve(); }
  assert.equal((await picked).state, 'failed');
  assert.equal(listings, 2);
  assert.equal(await readFile(stale, 'utf8'), original);
  const permanent = path.join(filesDir, 'reader-import', 'books', `${sha256Hex(original)}.source`);
  assert.equal(existsSync(permanent), false);
  await host.reconcileAbandonedStagesWithCore(async () => false);
  const ready = await host.prepareSystemLocalBookInput(`file://${source}`);
  assert.equal(ready.state, 'ready');
  if (ready.state !== 'ready') throw new Error('fresh import did not stage');
  await writeFile(stale, original);
  await host.reconcileAbandonedStagesWithCore(async () => undefined);
  await assert.rejects(host.assertLocalBookImportReady(ready.input), /awaiting stage recovery/);
  await assert.rejects(host.commitLocalBookInput(ready.input), /awaiting stage recovery/);
  assert.equal(await readFile(stale, 'utf8'), original);
  assert.equal(existsSync(permanent), false);
  await host.discardLocalBookInput(ready.input);
});

test('a Core reconciliation preserves a stage released after directory enumeration', { timeout: 3000 }, async t => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), 'reader-import-late-release-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  const host = new ReaderHostLocalBookAssets({ filesDir } as never);
  const original = 'original with an uncertain Core import';
  const source = path.join(filesDir, 'book.txt');
  await writeFile(source, original);
  const first = await host.prepareSystemLocalBookInput(`file://${source}`);
  assert.equal(first.state, 'ready');
  const stage = path.dirname(first.input.stagedPath);
  const other = 'other original already being reconciled';
  await writeFile(path.join(stage, `100-1-${sha256Hex(other)}.source`), other);

  const enumerated = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const scan = host.reconcileAbandonedStagesWithCore(async bookId => {
    assert.equal(bookId, `local:${sha256Hex(other)}`);
    enumerated.resolve();
    await finish.promise;
    return false;
  });
  try {
    await enumerated.promise;
    // This path did not exist when the directory was listed.
    const later = await host.prepareSystemLocalBookInput(`file://${source}`);
    assert.equal(later.state, 'ready');
    host.releaseActiveLocalBookStage(later.input);
    finish.resolve();
    assert.equal(await scan, false);
    await assert.rejects(host.assertLocalBookImportReady(first.input), /awaiting stage recovery/);
    await assert.rejects(host.commitLocalBookInput(first.input), /awaiting stage recovery/);
    assert.equal(await readFile(later.input.stagedPath, 'utf8'), original);
  } finally { finish.resolve(); await scan; }
});

test('reconciliation defers destruction of active same-content stages without blocking their import', async t => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), 'reader-import-active-same-content-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  const host = new ReaderHostLocalBookAssets({ filesDir } as never);
  const source = path.join(filesDir, 'book.txt');
  const original = 'a local book currently owned by two import attempts';
  await writeFile(source, original);
  const prepare = () => host.prepareSystemLocalBookInput(`file://${source}`);
  const [first, second] = await Promise.all([prepare(), prepare()]);
  assert.equal(first.state, 'ready');
  assert.equal(second.state, 'ready');
  assert.notEqual(first.input.stagedPath, second.input.stagedPath);
  assert.equal(await host.reconcileAbandonedStagesWithCore(async () => {
    throw new Error('active stages must not be reconciled as abandoned');
  }), false);

  await host.assertLocalBookImportReady(first.input);
  await host.assertLocalBookImportReady(second.input);
  const third = await prepare();
  assert.equal(third.state, 'ready');
  host.releaseActiveLocalBookStage(first.input);
  await assert.rejects(host.assertLocalBookImportReady(second.input), /awaiting stage recovery/);
  assert.equal(await readFile(first.input.stagedPath, 'utf8'), original);
  await host.discardLocalBookInput(second.input);
  await host.discardLocalBookInput(third.input);
});
