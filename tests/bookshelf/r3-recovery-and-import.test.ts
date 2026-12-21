import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKDATA_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const fsHooksState: {
  beforeStat?: (target: string) => Promise<void> | void;
  beforeUnlink?: (target: string) => Promise<void> | void;
  beforeRead?: (fd: number) => Promise<void> | void;
  onMoveFile?: (from: string, to: string) => Promise<void> | void;
} = {};
(globalThis as Record<string, unknown>).__r3FsHooks = fsHooksState;
const fsFaultState: {
  lstatError?: (target: string) => Error | undefined;
} = {};
(globalThis as Record<string, unknown>).__r3FsFault = (target: string) => fsFaultState.lstatError?.(target);

const pickerState: {
  uris: string[];
  selectCalls: number;
} = { uris: [], selectCalls: 0 };
(globalThis as Record<string, unknown>).__r3PickerState = pickerState;

const hashPauseState: {
  onUpdate?: (data: Uint8Array) => Promise<void> | void;
} = {};
(globalThis as Record<string, unknown>).__r3HashHooks = hashPauseState;

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__r3FsHooks' }).replace(
      'return makeStatResult(await fs.lstat(target, { bigint: true }));',
      `const injectedFault = globalThis.__r3FsFault?.(target);
        if (injectedFault !== undefined) throw injectedFault;
        return makeStatResult(await fs.lstat(target, { bigint: true }));`,
    ),
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 2 * 1024 * 1024 * 1024; } };',
    '@ohos.file.fileuri': `
      export default {
        getUriFromPath: (p) => 'file://' + p,
        FileUri: class { constructor(uri) { this.name = decodeURIComponent(uri.split('/').pop() || ''); } },
      };
    `,
    '@ohos.file.picker': `
      export default {
        DocumentSelectOptions: class {},
        DocumentSaveOptions: class {},
        DocumentViewPicker: class {
          async select() {
            globalThis.__r3PickerState.selectCalls += 1;
            return globalThis.__r3PickerState.uris.slice();
          }
          async save() { return []; }
        },
      };
    `,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.zlib': 'export default { async compressFile() {}, async decompressFile() {}, async getOriginalSize() { return 0; } };',
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '../platform/reading-resources/MangaImagePlatform': 'export class MangaImageTransferHost { static instance = { inspect: async () => ({}) }; }',
    '../platform/reading-resources/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {} }; }',
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.ArkData': STRICT_ARKDATA_STUB,
    '@ohos.security.cryptoFramework': `
      import { createHash } from 'node:crypto';
      export default {
        CryptoMode: { ENCRYPT_MODE: 0, DECRYPT_MODE: 1 },
        createMd: () => {
          const h = createHash('sha256');
          return {
            async update({ data }) {
              await globalThis.__r3HashHooks?.onUpdate?.(data);
              h.update(data);
            },
            async digest() { return { data: new Uint8Array(h.digest()) }; },
          };
        },
      };
    `,
  },
  suffixes: {
    '/ReaderDocumentPickerActivity': `
      export class ReaderDocumentPickerActivity {
        static windowEpoch() { return 1; }
        static isPending() { return false; }
        static subscribe() { return () => {}; }
        static begin() { return { finish() {} }; }
      }
    `,
    '/ReaderVmJourneyDocuments': 'export function readerVmJourneyDocumentsEnabled() { return false; } export function readerVmJourneyRecoveryDocument() {}',
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static currentOwner = undefined;
        static current() { return ReaderRuntimeOwner.currentOwner; }
        static isCurrent(owner) { return owner !== undefined && owner.__retired !== true; }
      }
    `,
    '/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator { static metrics() { return {}; } }',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/SourceGateway': 'export class SourceGateway {}',
    '/ReadingSessionGateway': 'export class ReadingSessionGateway { static async loadLocalToc() { return { entries: [{ title: "ch1" }] }; } }',
  },
});

const { LocalRecoveryGateway } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts'
);
const { ReaderHostLocalBookAssets } = await import(
  '../../entry/src/main/ets/app/ReaderHostLocalBookAssets.ts'
);
const { recoverPendingLocalImportFinalizes } = await import(
  '../../entry/src/main/ets/app/ReaderRuntimeStartup.ts'
);
const { BookshelfOperationOwner } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts'
);
const { ReaderLibraryActivationScope } = await import(
  '../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts'
);
hooks.deregister();

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

test('S02: beginPreview blocks overwriting pending.readerbackup while journal is quarantined, and discard respects state.busy', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r3-s02-'));
  t.after(async () => {
    delete fsHooksState.beforeStat;
    delete fsHooksState.beforeUnlink;
    await rm(filesDir, { recursive: true, force: true });
  });
  const recoveryDir = join(filesDir, 'reader-local-recovery');
  await mkdir(recoveryDir, { recursive: true });
  const originalPending = Buffer.from('original-pending-backup-bytes');
  const pendingPath = join(recoveryDir, 'pending.readerbackup');
  const corruptPath = join(recoveryDir, 'restore.json.corrupt-123');
  await writeFile(pendingPath, originalPending);
  await writeFile(corruptPath, '{corrupt');

  const pkgSha = sha256Hex('webdav-pkg');
  const runtime = {
    getUIAbilityContext: () => ({ filesDir }),
    request: async (method: string) => {
      if (method === 'library.package.inspect') {
        return { data: { packageSha256: pkgSha, scope: 'coreLibraryMetadata', localOriginals: [] } };
      }
      throw new Error(`Unexpected RPC: ${method}`);
    },
  };
  const gateway = new LocalRecoveryGateway(runtime as never);

  // 1. stageWebDavBackup calls beginPreview; must refuse to overwrite pending.readerbackup when corrupt journal exists.
  const staged = await gateway.stageWebDavBackup('secret-passphrase', 'webdav-content', pkgSha, new Map(), () => true);
  assert.equal(staged.state, 'interrupted', 'stageWebDavBackup must fail with interrupted while journal is quarantined');
  assert.deepEqual(await readFile(pendingPath), originalPending, 'pending.readerbackup must remain untouched');
  assert.equal(existsSync(corruptPath), true, 'corrupt journal marker must remain untouched');

  // 2. discardQuarantinedRecoveryJournal must not mutate directory while another operation owns state.busy.
  await rm(corruptPath, { force: true });
  const exportStarted = Promise.withResolvers<void>();
  const releaseExport = Promise.withResolvers<void>();
  const busyGateway = new LocalRecoveryGateway(undefined, {
    filesDir,
    capture: async () => {
      exportStarted.resolve();
      await releaseExport.promise;
      return { content: 'meta', packageSha256: sha256Hex('meta'), localOriginals: [] };
    },
    retainedLocalBookSourcePath: async () => undefined,
  });
  const inFlightExport = busyGateway.exportStagedPackage('', false, async () => true, () => true, true);
  await exportStarted.promise;
  // Simulate a quarantined journal marker appearing while state.busy is held by the in-flight export.
  await writeFile(corruptPath, '{corrupt');
  await gateway.discardQuarantinedRecoveryJournal();
  assert.equal(existsSync(corruptPath), true, 'discardQuarantinedRecoveryJournal must not delete corrupt marker while busy');
  assert.equal(existsSync(pendingPath), true, 'discardQuarantinedRecoveryJournal must not delete pending.readerbackup while busy');
  releaseExport.resolve();
  await inFlightExport;

  // Once idle, discard succeeds cleanly.
  await gateway.discardQuarantinedRecoveryJournal();
  assert.equal(existsSync(corruptPath), false);
  assert.equal(existsSync(pendingPath), false);
});

test('S08: HarmonyOS EACCES/EPERM/ENOTDIR/EIO degrade to skipped originals while EFAULT/EINVAL fail closed', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r3-s08-'));
  const okBytes = Buffer.from('readable-original-book');
  const badBytes = Buffer.from('unreadable-original-book');
  const okPath = join(filesDir, 'ok.epub');
  const badPath = join(filesDir, 'bad.txt');
  await writeFile(okPath, okBytes);
  await writeFile(badPath, badBytes);
  t.after(async () => {
    delete fsHooksState.beforeStat;
    delete fsFaultState.lstatError;
    await rm(filesDir, { recursive: true, force: true });
  });
  const okSha = sha256Hex(okBytes);
  const badSha = sha256Hex(badBytes);

  const pkgSha = sha256Hex('pkg-s08-gw');
  const exportPort = {
    filesDir,
    capture: async () => ({
      content: 'meta-s08-gw',
      packageSha256: pkgSha,
      businessSha256: sha256Hex('biz-s08-gw'),
      localOriginals: [
        { bookId: `local:${okSha}`, original: { sha256: okSha, byteLength: okBytes.length, sourceFormat: 'epub' } },
        { bookId: `local:${badSha}`, original: { sha256: badSha, byteLength: badBytes.length, sourceFormat: 'txt' } },
      ],
    }),
    retainedLocalBookSourcePath: async (bookId: string) => {
      if (bookId === `local:${okSha}`) return okPath;
      if (bookId === `local:${badSha}`) return badPath;
      return undefined;
    },
  };
  const gateway = new LocalRecoveryGateway(undefined, exportPort);

  for (const [label, code] of [
    ['EACCES (13900012)', 13900012],
    ['EPERM (13900001)', 13900001],
    ['ENOTDIR (13900018)', 13900018],
    ['EIO (13900005)', 13900005],
    ['EIO string', 'EIO'],
  ] as const) {
    fsFaultState.lstatError = (target) =>
      target === badPath ? Object.assign(new Error(`fault ${label}`), { code }) : undefined;
    const captured = await gateway.captureForWebDav('secret-passphrase', true, () => true);
    assert.ok('kind' in captured && captured.kind === 'captured', `${label}: expected captured metadata, got ${JSON.stringify(captured)}`);
    assert.deepEqual(captured.books.map((b) => b.sha256), [okSha], `${label}: readable book must remain included`);
    const skipped = (captured as { skippedOriginals?: Array<{ sha256: string; reason: string }> }).skippedOriginals ?? [];
    assert.equal(skipped.length, 1, `${label}: unreadable original must be recorded in skippedOriginals`);
    assert.equal(skipped[0].sha256, badSha);
    assert.ok(skipped[0].reason.length > 0);
  }

  // exportStagedPackage must also complete partially on HarmonyOS EACCES (13900012) rather than aborting.
  fsFaultState.lstatError = (target) =>
    target === badPath ? Object.assign(new Error('EACCES'), { code: 13900012 }) : undefined;
  const exported = await gateway.exportStagedPackage('', true, async () => true, () => true, true);
  assert.equal(exported.state, 'exported');
  assert.equal(exported.included, 1);
  assert.equal(exported.missing, 1);

  // Non-degradable HarmonyOS codes: 13900013 (EFAULT) and 13900020 (EINVAL) must NOT be swallowed as skipped originals.
  for (const [label, code] of [['EFAULT (13900013)', 13900013], ['EINVAL (13900020)', 13900020]] as const) {
    fsFaultState.lstatError = (target) =>
      target === badPath ? Object.assign(new Error(`fault ${label}`), { code }) : undefined;
    const failed = await gateway.captureForWebDav('secret-passphrase', true, () => true);
    assert.deepEqual(failed, { state: 'failed' }, `${label}: must fail closed rather than swallowing as skipped original`);
  }
});

test('S-P0-2: startup reconciliation scans books/<hash>.source and unlinks only reclaim-verified orphans', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r3-sp02-'));
  t.after(async () => {
    await rm(filesDir, { recursive: true, force: true });
  });
  const booksDir = join(filesDir, 'reader-import', 'books');
  const stagingDir = join(filesDir, 'reader-import', 'staging');
  await mkdir(booksDir, { recursive: true });
  await mkdir(stagingDir, { recursive: true });

  const shelfSha = sha256Hex('on-shelf-book');
  const tocSha = sha256Hex('materialized-toc-only-book');
  const blockedSha = sha256Hex('blocked-orphan-book');
  const reclaimErrorSha = sha256Hex('rpc-error-orphan-book');
  const pendingIntentSha = sha256Hex('pending-intent-book');
  const racingSha = sha256Hex('racing-import-book');
  const orphanSha = sha256Hex('verified-reclaimable-orphan-book');

  for (const [sha, data] of [
    [shelfSha, 'on-shelf-book'],
    [tocSha, 'materialized-toc-only-book'],
    [blockedSha, 'blocked-orphan-book'],
    [reclaimErrorSha, 'rpc-error-orphan-book'],
    [pendingIntentSha, 'pending-intent-book'],
    [racingSha, 'racing-import-book'],
    [orphanSha, 'verified-reclaimable-orphan-book'],
  ] as const) {
    await writeFile(join(booksDir, `${sha}.source`), data);
  }
  await writeFile(
    join(filesDir, 'reader-bookshelf-local-import-intent-v1.json'),
    JSON.stringify({ version: 1, targets: [{ bookId: `local:${pendingIntentSha}`, existedBeforeImport: false }] }),
  );

  const assets = new ReaderHostLocalBookAssets({ filesDir } as never);
  const host = {
    getContext: () => ({ filesDir }),
    localBooks: assets,
  };
  const verifiedCalls: string[] = [];
  let lateIntentWritten = false;
  const runtime = {
    request: async (method: string, params: JsonObject) => {
      if (method === 'bookshelf.list') {
        return { data: { books: [{ bookId: `local:${shelfSha}` }], total: 1 } };
      }
      if (method === 'local_book.toc') {
        const bookId = String(params['bookId']);
        if (bookId === `local:${tocSha}`) {
          return { data: { sourceId: 'local', bookId, toc: [] } };
        }
        throw Object.assign(new Error('not materialized'), {
          event: { error: { code: 'INVALID_PARAMS', message: 'missing', details: { sourceId: 'local', bookId } } },
        });
      }
      if (method === 'local_book.original.reclaim.verify') {
        const bookId = String(params['bookId']);
        verifiedCalls.push(bookId);
        if (bookId === `local:${reclaimErrorSha}`) {
          throw new Error('RECLAIM_VERIFY_FAILED');
        }
        if (bookId === `local:${blockedSha}`) {
          return {
            data: {
              bookId,
              sha256: blockedSha,
              reclaimable: false,
              checkedRevision: 'rev-1',
              blockers: [{ category: 'archive', source: 'positions', reason: 'retained' }],
            },
          };
        }
        if (bookId === `local:${racingSha}`) {
          // Simulate an import persisting its intent while reclaim.verify is in flight (TOCTOU window).
          lateIntentWritten = true;
          await writeFile(
            join(filesDir, 'reader-bookshelf-local-import-intent-v1.json'),
            JSON.stringify({
              version: 1,
              targets: [
                { bookId: `local:${pendingIntentSha}`, existedBeforeImport: false },
                { bookId: `local:${racingSha}`, existedBeforeImport: false },
              ],
            }),
          );
          return {
            data: {
              bookId,
              sha256: racingSha,
              reclaimable: true,
              checkedRevision: 'rev-race',
              blockers: [],
            },
          };
        }
        if (bookId === `local:${orphanSha}`) {
          return {
            data: {
              bookId,
              sha256: orphanSha,
              reclaimable: true,
              checkedRevision: 'rev-2',
              blockers: [],
            },
          };
        }
      }
      throw new Error(`Unexpected RPC: ${method}`);
    },
  };

  await recoverPendingLocalImportFinalizes(host as never, runtime as never, () => true);

  assert.equal(existsSync(join(booksDir, `${shelfSha}.source`)), true, 'on-shelf .source must be kept');
  assert.equal(existsSync(join(booksDir, `${tocSha}.source`)), true, 'Core-materialized .source must be kept');
  assert.equal(existsSync(join(booksDir, `${blockedSha}.source`)), true, 'blocked orphan .source must be kept');
  assert.equal(existsSync(join(booksDir, `${reclaimErrorSha}.source`)), true, 'verify-error orphan .source must be kept');
  assert.equal(existsSync(join(booksDir, `${pendingIntentSha}.source`)), true, 'pending-intent .source must be kept');
  assert.equal(lateIntentWritten, true);
  assert.equal(existsSync(join(booksDir, `${racingSha}.source`)), true, 'TOCTOU racing .source must be kept');
  assert.equal(existsSync(join(booksDir, `${orphanSha}.source`)), false, 'reclaim-verified orphan .source must be deleted');
  assert.equal(verifiedCalls.includes(`local:${pendingIntentSha}`), false, 'pending-intent file must skip reclaim RPC');
  assert.ok(verifiedCalls.includes(`local:${orphanSha}`));
  assert.ok(verifiedCalls.includes(`local:${blockedSha}`));
  assert.ok(verifiedCalls.includes(`local:${reclaimErrorSha}`));
});

test('U06: multi-file import pipelines <= 2 staged files at a time and reports preparing/importing completed/total progress', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r3-u06-'));
  t.after(async () => {
    delete hashPauseState.onUpdate;
    await rm(filesDir, { recursive: true, force: true });
  });
  const stageDir = join(filesDir, 'reader-import', 'staging');
  const sourceDir = join(filesDir, 'picked');
  await mkdir(sourceDir, { recursive: true });
  const uris: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const filePath = join(sourceDir, `book-${i}.txt`);
    await writeFile(filePath, `第${i}本 第一章\n正文内容足够长以模拟导入 ${i}`.repeat(4));
    uris.push(`file://${filePath}`);
  }
  pickerState.uris = uris;
  pickerState.selectCalls = 0;

  let peakStagedFiles = 0;
  const recordStagePeak = async () => {
    if (!existsSync(stageDir)) return;
    const entries = await readdir(stageDir);
    const activeFiles = entries.filter((name) => name.endsWith('.source') || name.endsWith('.book'));
    peakStagedFiles = Math.max(peakStagedFiles, activeFiles.length);
  };
  hashPauseState.onUpdate = async () => { await recordStagePeak(); };

  const assets = new ReaderHostLocalBookAssets({ filesDir } as never);
  const activation = new ReaderLibraryActivationScope();
  const owner = {
    __retired: false,
    localBooks: assets,
    getUIAbilityContext: () => ({ filesDir }),
    currentLibraryActivationChecker: () => activation.current(),
    isLibraryReplacementInProgress: () => false,
    supportsCoreCapability: () => true,
    request: async (method: string, params: JsonObject) => {
      await recordStagePeak();
      if (method === 'import.parse') {
        const input = params['input'] as JsonObject;
        return {
          data: {
            preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } },
            bookId: input['bookId'],
            title: input['fileName'],
          },
        };
      }
      if (method === 'import.persist') {
        const parsed = params['parsed'] as JsonObject;
        return {
          data: {
            rollbackToken: { kind: 'localBook', token: { transactionId: String(params['transactionId']), journal: {} } },
            persisted: {
              kind: 'localBook',
              data: { book: { bookId: parsed['bookId'], title: parsed['title'], author: 'A' } },
            },
          },
        };
      }
      if (method === 'import.finalize') {
        return { data: { kind: 'localBook', data: { finalized: true } } };
      }
      if (method === 'bookshelf.get') return { data: { book: null } };
      if (method === 'bookshelf.add') {
        return { data: { sourceId: 'local', bookId: params['bookId'], created: true, addedAt: Date.now() } };
      }
      if (method === 'bookshelf.list') {
        return { data: { books: [], total: 0, offset: 0, unfilteredTotal: 0, unfilteredOnlineTotal: 0, projectionRevision: 'rev-1', changed: false } };
      }
      if (method === 'bookshelf.continueReading') return { data: { book: null } };
      throw new Error(`Unexpected RPC: ${method}`);
    },
  };

  const progressEvents: Array<{ stage: string; completed: number; total: number }> = [];
  const ops = new BookshelfOperationOwner(owner as never);
  ops.observe(1, (snapshot) => {
    const p = snapshot?.importPresentation?.progress;
    if (p !== undefined) {
      progressEvents.push({ stage: p.stage, completed: p.completed, total: p.total });
    }
  });
  ops.presentImport(1, () => true, () => true);
  const outcome = await ops.importFiles({ readingState: 'all', sourceKind: 'all' }, () => true);
  assert.ok(outcome !== undefined);
  assert.equal(outcome.batch.imported, 6);
  assert.equal(outcome.batch.failed, 0);
  assert.equal(pickerState.selectCalls, 1);
  assert.ok(peakStagedFiles <= 2, `peak staged files must be <= 2, got ${peakStagedFiles}`);

  const preparingUpdates = progressEvents.filter((e) => e.stage === 'preparing' && e.total === 6 && e.completed > 0);
  assert.ok(preparingUpdates.length >= 2, `expected incremental preparing completed/total updates, got ${JSON.stringify(progressEvents)}`);
  assert.ok(progressEvents.some((e) => e.stage === 'importing' && e.completed === 6 && e.total === 6));

  // Verify dropped URI batching also stays <= 2 staged files at a time across 5 files (odd count).
  peakStagedFiles = 0;
  progressEvents.length = 0;
  ops.presentImport(1, () => true, () => true);
  const droppedOutcome = await ops.importFiles({ readingState: 'all', sourceKind: 'all' }, () => true, uris.slice(0, 5));
  assert.ok(droppedOutcome !== undefined);
  assert.equal(droppedOutcome.batch.imported, 5);
  assert.ok(peakStagedFiles <= 2, `dropped peak staged files must be <= 2, got ${peakStagedFiles}`);

  // Verify mid-batch cancel while chunk 2 is staged releases chunk 2 staged files AND marks receipt unknown if chunk 1 left recoveryPending.
  let importActive = true;
  let persistCount = 0;
  let hashCount = 0;
  let latestReceiptConfirmation: string | undefined;
  let latestCanMutate = true;
  const cancelOwner = {
    ...owner,
    request: async (method: string, params: JsonObject) => {
      if (method === 'import.persist') {
        persistCount += 1;
      }
      if (method === 'bookshelf.add' && persistCount === 1) {
        throw new Error('shelf add reply dropped');
      }
      return owner.request(method, params);
    },
  };
  hashPauseState.onUpdate = async () => {
    hashCount += 1;
    // After chunk 1 (2 files) finishes persisting, flip inactive during chunk 2 staging.
    if (persistCount === 2 && hashCount >= 3) {
      importActive = false;
    }
  };
  const cancelOps = new BookshelfOperationOwner(cancelOwner as never);
  cancelOps.observe(1, (snapshot) => {
    latestReceiptConfirmation = snapshot?.receipt?.receipt.confirmation;
    latestCanMutate = cancelOps.canMutate();
  });
  cancelOps.presentImport(1, () => importActive, () => true);
  const cancelledOutcome = await cancelOps.importFiles({ readingState: 'all', sourceKind: 'all' }, () => importActive, uris.slice(0, 4));
  assert.equal(cancelledOutcome, undefined, 'mid-batch cancelled import returns undefined');
  assert.equal(persistCount, 2, 'must stop before importing chunk 2 after cancel during chunk 2 staging');
  const remainingStages = existsSync(stageDir) ? (await readdir(stageDir)).filter((name) => name.endsWith('.source') || name.endsWith('.book')) : [];
  assert.deepEqual(remainingStages, [], 'cancelled import must release all chunk 2 staged files');
  assert.equal(latestReceiptConfirmation, 'unknown', 'mid-batch cancel after recoveryPending must keep receipt confirmation unknown');
  assert.equal(latestCanMutate, false, 'mid-batch cancel after recoveryPending must block subsequent mutations');

  // Verify savePendingImportTargets() returning false releases staged files and aborts before import.persist.
  hashPauseState.onUpdate = undefined;
  let persistAfterIntentFailure = 0;
  const intentFailOwner = {
    ...owner,
    readLibraryBackupIdentity: async () => undefined,
    request: async (method: string, params: JsonObject) => {
      if (method === 'import.persist') persistAfterIntentFailure += 1;
      return owner.request(method, params);
    },
  };
  const intentFailOps = new BookshelfOperationOwner(intentFailOwner as never);
  intentFailOps.observe(1, () => {});
  intentFailOps.presentImport(1, () => true, () => true);
  const intentFailOutcome = await intentFailOps.importFiles({ readingState: 'all', sourceKind: 'all' }, () => true, uris.slice(0, 2));
  assert.equal(intentFailOutcome, undefined, 'failed pending-intent save must abort batch before import dispatch');
  assert.equal(persistAfterIntentFailure, 0, 'import.persist must not be dispatched when pending-intent save returns false');
  const stagesAfterIntentFail = existsSync(stageDir) ? (await readdir(stageDir)).filter((name) => name.endsWith('.source') || name.endsWith('.book')) : [];
  assert.deepEqual(stagesAfterIntentFail, [], 'failed pending-intent save must release staged chunk selections');
});

test('U06-F3: multi-batch streaming import never re-persists committed batch 1 on batch 2 failure and always refreshes bookshelf', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r3-u06-f3-'));
  t.after(async () => {
    delete hashPauseState.onUpdate;
    await rm(filesDir, { recursive: true, force: true });
  });
  const sourceDir = join(filesDir, 'picked');
  const stageDir = join(filesDir, 'reader-import', 'staging');
  await mkdir(sourceDir, { recursive: true });
  const uris: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const filePath = join(sourceDir, `batch-book-${i}.txt`);
    await writeFile(filePath, `第${i}本 第一章\n正文足够长以验证多批导入 ${i}`.repeat(4));
    uris.push(`file://${filePath}`);
  }
  const intentPath = join(filesDir, 'reader-bookshelf-local-import-intent-v1.json');
  const assets = new ReaderHostLocalBookAssets({ filesDir } as never);
  const activation = new ReaderLibraryActivationScope();

  // Case 1: Batch 1 [A, B] commits cleanly; Batch 2 staging throws.
  // Pending intent file MUST NOT contain batch 1, and bookshelf.list MUST run via finalizeImportReadback.
  let persistCount = 0;
  let shelfListCount = 0;
  const stagingFailAssets = Object.create(assets) as ReaderHostLocalBookAssets;
  stagingFailAssets.prepareSystemLocalBookInput = async (uri: string, admitFileName?: (fileName: string) => boolean) => {
    if (persistCount >= 2) {
      throw new Error('simulated chunk 2 staging failure');
    }
    return assets.prepareSystemLocalBookInput(uri, admitFileName);
  };
  const stagingFailOwner = {
    __retired: false,
    localBooks: stagingFailAssets,
    getUIAbilityContext: () => ({ filesDir }),
    currentLibraryActivationChecker: () => activation.current(),
    isLibraryReplacementInProgress: () => false,
    supportsCoreCapability: () => true,
    request: async (method: string, params: JsonObject) => {
      if (method === 'import.parse') {
        const input = params['input'] as JsonObject;
        return {
          data: {
            preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } },
            bookId: input['bookId'],
            title: input['fileName'],
          },
        };
      }
      if (method === 'import.persist') {
        persistCount += 1;
        const parsed = params['parsed'] as JsonObject;
        return {
          data: {
            rollbackToken: { kind: 'localBook', token: { transactionId: String(params['transactionId']), journal: {} } },
            persisted: {
              kind: 'localBook',
              data: { book: { bookId: parsed['bookId'], title: parsed['title'], author: 'A' } },
            },
          },
        };
      }
      if (method === 'import.finalize') return { data: { kind: 'localBook', data: { finalized: true } } };
      if (method === 'bookshelf.get') return { data: { book: null } };
      if (method === 'bookshelf.add') {
        return { data: { sourceId: 'local', bookId: params['bookId'], created: true, addedAt: Date.now() } };
      }
      if (method === 'bookshelf.list') {
        shelfListCount += 1;
        return { data: { books: [], total: 0, offset: 0, unfilteredTotal: 0, unfilteredOnlineTotal: 0, projectionRevision: 'rev-1', changed: false } };
      }
      if (method === 'bookshelf.continueReading') return { data: { book: null } };
      throw new Error(`Unexpected RPC: ${method}`);
    },
  };
  let ops1Message: string | undefined;
  const ops1 = new BookshelfOperationOwner(stagingFailOwner as never);
  ops1.observe(1, (snapshot) => { ops1Message = snapshot?.importFailureMessage; });
  ops1.presentImport(1, () => true, () => true);
  await ops1.importFiles({ readingState: 'all', sourceKind: 'all' }, () => true, uris);
  assert.equal(persistCount, 2, 'batch 1 should have committed 2 files before batch 2 staging failed');
  assert.equal(existsSync(intentPath), false, 'committed batch 1 targets must NOT be rewritten into pending intent file');
  assert.ok(shelfListCount >= 1, `expected finalizeImportReadback (bookshelf.list) after batch 1 committed, got ${shelfListCount}`);
  assert.equal(ops1.canMutate(), true, 'clean batch 1 with pre-dispatch batch 2 failure must not lock shelf in unknown state');
  assert.match(ops1Message ?? '', /已导入 2 本/);
  assert.doesNotMatch(ops1Message ?? '', /待核对/);

  // Case 2: Batch 1 [A, B] commits cleanly; Batch 2 savePendingImportTargets returns false.
  // Must refresh bookshelf (finalizeImportReadback), not persist batch 1, and release chunk 2 staged files.
  hashPauseState.onUpdate = undefined;
  let persistCount2 = 0;
  let shelfListCount2 = 0;
  let identityCalls = 0;
  const intentFailBatch2Owner = {
    ...stagingFailOwner,
    localBooks: assets,
    readLibraryBackupIdentity: async () => {
      identityCalls += 1;
      // Allow batch 1 save/clear (call 1) and fail batch 2 save.
      if (persistCount2 >= 2) return undefined;
      return { libraryId: 'lib-u06-f3', writerInstanceId: 'writer-u06-f3' };
    },
    request: async (method: string, params: JsonObject) => {
      if (method === 'import.persist') persistCount2 += 1;
      if (method === 'bookshelf.list') shelfListCount2 += 1;
      return stagingFailOwner.request(method, params);
    },
  };
  let ops2Message: string | undefined;
  const ops2 = new BookshelfOperationOwner(intentFailBatch2Owner as never);
  ops2.observe(1, (snapshot) => { ops2Message = snapshot?.importFailureMessage; });
  ops2.presentImport(1, () => true, () => true);
  const outcome2 = await ops2.importFiles({ readingState: 'all', sourceKind: 'all' }, () => true, uris);
  assert.equal(outcome2, undefined);
  assert.equal(persistCount2, 2, 'batch 2 must abort before import.persist when savePendingImportTargets fails');
  assert.ok(identityCalls >= 2);
  assert.ok(shelfListCount2 >= 1, `expected finalizeImportReadback (bookshelf.list) when batch 2 intent save fails after batch 1, got ${shelfListCount2}`);
  assert.equal(existsSync(intentPath), false, 'committed batch 1 targets must NOT remain in pending intent file');
  assert.match(ops2Message ?? '', /已导入 2 本/);
  assert.doesNotMatch(ops2Message ?? '', /待核对/);
  const remainingStages = existsSync(stageDir) ? (await readdir(stageDir)).filter((name) => name.endsWith('.source') || name.endsWith('.book')) : [];
  assert.deepEqual(remainingStages, [], 'batch 2 staged files must be released');

  // Case 3: Batch 2 savePendingImportTargets returns false AND bookshelf.list throws inside finalizeImportReadback.
  // Un-dispatched batch 2 targets must NEVER be written into pending intent file by catch().
  let persistCount3 = 0;
  let readbackThrew = false;
  const readbackThrowOwner = {
    ...stagingFailOwner,
    localBooks: assets,
    readLibraryBackupIdentity: async () => {
      if (persistCount3 >= 2) return undefined;
      return { libraryId: 'lib-u06-f3', writerInstanceId: 'writer-u06-f3' };
    },
    request: async (method: string, params: JsonObject) => {
      if (method === 'import.persist') persistCount3 += 1;
      if (method === 'bookshelf.list') {
        readbackThrew = true;
        throw new Error('simulated readback throw');
      }
      return stagingFailOwner.request(method, params);
    },
  };
  const ops3 = new BookshelfOperationOwner(readbackThrowOwner as never);
  ops3.observe(1, () => {});
  ops3.presentImport(1, () => true, () => true);
  await ops3.importFiles({ readingState: 'all', sourceKind: 'all' }, () => true, uris);
  assert.equal(persistCount3, 2);
  assert.equal(readbackThrew, true);
  assert.equal(existsSync(intentPath), false, 'un-dispatched batch 2 targets must NOT be written when readback throws');
});
