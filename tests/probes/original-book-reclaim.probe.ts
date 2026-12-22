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
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const baseFsStub = createStrictHarmonyFsStub({ hooksGlobal: '__probeStageFsHooks' });
// Wrap only the test-harness fs stub to inject moveFile failure + concurrent truncated destination
// so ReaderHostLocalBookAssets.commitLocalBookInput's catch branch (L354-361) can be exercised directly.
const fsStubWithMoveHook = `
  import fsNode from 'node:fs/promises';
  ${baseFsStub.replace('export default {', 'const __baseFs = {')}
  const __origMoveFile = __baseFs.moveFile.bind(__baseFs);
  __baseFs.moveFile = async (from, to) => {
    const hook = globalThis.__probeStageFsHooks?.beforeMoveFile;
    if (typeof hook === 'function') await hook(from, to, fsNode);
    return __origMoveFile(from, to);
  };
  export default __baseFs;
`;

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.file.fs': fsStubWithMoveHook,
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.security.cryptoFramework': `
      import { createHash } from 'node:crypto';
      export default {
        createMd() {
          const h = createHash('sha256');
          return {
            async update({ data }) { h.update(data); },
            async digest() { return { data: new Uint8Array(h.digest()) }; },
          };
        },
      };
    `,
    '@ohos.file.fileuri': `
      import { pathToFileURL } from 'node:url';
      export default {
        FileUri: class { constructor(uri) { this.name = uri.split("/").pop() || ""; this.path = uri.replace(/^file:\\/\\//, ""); } },
        getUriFromPath(p) { return pathToFileURL(p).href; },
      };
    `,
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.ArkData': 'export const uniformTypeDescriptor = {};',
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '../platform/reading-resources/MangaImagePlatform': 'export class MangaImageTransferHost { static instance = { inspect: async () => ({}) }; }',
    '../platform/reading-resources/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {} }; }',
    '../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static bind() {} static destroy() {} static isPresented() { return false; } }',
    '../platform/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static bind() {} static setForeground() {} static destroy() {} }',
    './ReaderBrightnessWriter': 'export class ReaderBrightnessWriter { reset() {} }',
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReadingSessionGateway': 'export class ReadingSessionGateway {}',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner?.__retired !== true; } static current() { return undefined; } }',
  },
});

const { ReaderThemeHost } =
  await import('../../entry/src/main/ets/app/ReaderThemeHost.ts');

const { ReaderHostLocalBookAssets } =
  await import('../../entry/src/main/ets/app/ReaderHostLocalBookAssets.ts');
const { recoverPendingLocalImportFinalizes } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeStartup.ts');
const { ReaderCoreGateway } =
  await import('../../entry/src/main/ets/app/ReaderCoreGateway.ts');
const { LocalBookImportGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalBookImportGateway.ts');
const { ReaderSystemFileOpenHost } =
  await import('../../entry/src/main/ets/app/composition/system-open/ReaderSystemFileOpenHost.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

function sha256Hex(payload: Buffer | string): string {
  return createHash('sha256').update(payload).digest('hex');
}

function makeBookBytes(tag: string): Buffer {
  return Buffer.from(`第一章 ${tag}\n${'完整原书正文内容。'.repeat(20)}\n第二章 结尾\n收束。`, 'utf8');
}

async function withCoreAssets(fn: (ctx: {
  root: string;
  filesDir: string;
  stageDir: string;
  assetDir: string;
  cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
  assets: InstanceType<typeof ReaderHostLocalBookAssets>;
  makeOwner: (overrides?: {
    request?: (method: string, params: JsonObject, options?: RequestOptions) => ReturnType<typeof cli.request>;
  }) => Record<string, unknown>;
}) => Promise<void>) {
  const root = await mkdtemp(join(os.tmpdir(), 'reader-probe-reclaim-'));
  const filesDir = path.join(root, 'files');
  const dataDir = path.join(root, 'core');
  const stageDir = path.join(filesDir, 'reader-import', 'staging');
  const assetDir = path.join(filesDir, 'reader-import', 'books');
  await Promise.all([
    mkdir(stageDir, { recursive: true }),
    mkdir(assetDir, { recursive: true }),
    mkdir(dataDir, { recursive: true }),
  ]);
  const cli = await createRealCoreCliRuntime({ dataDirectory: dataDir, filesDir, ErrorClass: ReaderCoreRequestError as never });
  const assets = new ReaderHostLocalBookAssets({ filesDir } as never, undefined, undefined, undefined);
  const makeOwner = (overrides: {
    request?: (method: string, params: JsonObject, options?: RequestOptions) => ReturnType<typeof cli.request>;
  } = {}) => ({
    __retired: false,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: () => true,
    localBooks: assets,
    request: overrides.request ?? cli.request,
    async releaseLocalBookAsset(bookId: string, originalLibrary?: () => boolean, beforeUnlink?: () => Promise<boolean>) {
      if (originalLibrary !== undefined && !originalLibrary()) throw new Error('BOOKSHELF_REMOVAL_CLEANUP_RETIRED');
      await assets.releaseLocalBookAsset(bookId, beforeUnlink);
    },
  });
  try {
    await fn({ root, filesDir, stageDir, assetDir, cli, assets, makeOwner });
  } finally {
    delete (globalThis as Record<string, unknown>)['__probeStageFsHooks'];
    await cli.close();
    await rm(root, { recursive: true, force: true });
  }
}

function join(...parts: string[]): string {
  return path.join(...parts);
}

let probeStageSeq = 0;
async function stageOriginal(stageDir: string, bytes: Buffer, ext = 'source') {
  const hash = sha256Hex(bytes);
  const bookId = `local:${hash}`;
  const stagedPath = path.join(stageDir, `${Date.now()}-${++probeStageSeq}-${hash}.${ext}`);
  const tempPath = `${stagedPath}.tmp`;
  await writeFile(tempPath, bytes);
  await (await import('node:fs/promises')).rename(tempPath, stagedPath);
  return { hash, bookId, stagedPath, input: { bookId, fileName: `book.${ext === 'source' ? 'txt' : ext}`, stagedPath } };
}

async function hasIntactCopy(expectedBytes: Buffer, paths: string[]): Promise<boolean> {
  for (const p of paths) {
    if (!existsSync(p)) continue;
    const actual = await readFile(p);
    if (actual.equals(expectedBytes)) return true;
  }
  return false;
}

test('[GREEN-CONTROL] original book: normal catalog retains copy, ordinary exception retains stage, same-content dedups, true orphan deletes', async () => {
  await withCoreAssets(async ({ stageDir, assetDir, cli, assets, makeOwner }) => {
    // 1. Normal catalog promotes stage safely.
    const b1 = makeBookBytes('normal');
    const s1 = await stageOriginal(stageDir, b1);
    const d1 = path.join(assetDir, `${s1.hash}.source`);
    await writeFile(d1, b1);
    await cli.request('local_book.import', { bookId: s1.bookId, bytesBase64: b1.toString('base64'), fileName: 'b1.txt' });
    await assets.reconcileAbandonedStagesWithCore(async () => true);
    assert.equal(await hasIntactCopy(b1, [d1]), true);

    // 2. Ordinary exception from inspectExpectedLocalBook preserves staged file.
    const b2 = makeBookBytes('exception');
    const s2 = await stageOriginal(stageDir, b2);
    await recoverPendingLocalImportFinalizes(
      { localBooks: assets } as never,
      makeOwner({
        request: async (method, params, options) => {
          if (method === 'local_book.toc' && params['bookId'] === s2.bookId) {
            throw new Error('TRANSIENT_IPC_ERROR');
          }
          return cli.request(method, params, options);
        },
      }) as never,
      () => true,
    );
    assert.equal(await hasIntactCopy(b2, [s2.stagedPath, path.join(assetDir, `${s2.hash}.source`)]), true);

    // 3. Identical complete destination safely deduplicates in commitLocalBookInput.
    const b3 = makeBookBytes('dedup');
    const s3 = await stageOriginal(stageDir, b3);
    const dest3 = path.join(assetDir, `${s3.hash}.source`);
    await writeFile(dest3, b3);
    const commitRes = await assets.commitLocalBookInput(s3.input as never);
    assert.equal(commitRes.created, false);
    assert.equal(existsSync(s3.stagedPath), false, 'identical complete destination should dedup duplicate stage');
    assert.equal((await readFile(dest3)).equals(b3), true);

    // 4. True unreferenced orphan deleted once Core reclaim.verify === true.
    const b4 = makeBookBytes('orphan');
    const orphanHash = sha256Hex(b4);
    const orphanPath = path.join(assetDir, `${orphanHash}.source`);
    await writeFile(orphanPath, b4);
    await recoverPendingLocalImportFinalizes({ localBooks: assets } as never, makeOwner() as never, () => true);
    assert.equal(existsSync(orphanPath), false, 'true unreferenced orphan should be deleted when reclaim.verify === true');
  });
});

test('[RED-PROBE][NEW-RECLAIM-1a] malformed local_book.toc (toc: null) must NOT delete stage or archive without reclaim.verify', async () => {
  await withCoreAssets(async ({ stageDir, assetDir, assets, makeOwner }) => {
    const bytes = makeBookBytes('malformed-toc-null');
    const s = await stageOriginal(stageDir, bytes);
    const archivePath = path.join(assetDir, `${s.hash}.source`);
    await writeFile(archivePath, bytes);
    let verifyCalled = false;
    await recoverPendingLocalImportFinalizes(
      { localBooks: assets } as never,
      makeOwner({
        request: async (method) => {
          if (method === 'bookshelf.list') return { data: { books: [], total: 0 } } as never;
          if (method === 'local_book.toc') return { data: { sourceId: 'local', bookId: s.bookId, toc: null } } as never;
          if (method === 'local_book.original.reclaim.verify') {
            verifyCalled = true;
            return { data: { reclaimable: false, reason: 'blocked', blockers: ['pending'] } } as never;
          }
          return { data: {} } as never;
        },
      }) as never,
      () => true,
    );
    assert.equal(
      existsSync(s.stagedPath) && existsSync(archivePath),
      true,
      `malformed TOC (toc-null) deleted stage or archive without reclaim.verify (stage=${existsSync(s.stagedPath)}, archive=${existsSync(archivePath)}, verifyCalled=${verifyCalled})`,
    );
  });
});

test('[RED-PROBE][NEW-RECLAIM-1b] mismatched bookId in local_book.toc must NOT delete stage or archive without reclaim.verify', async () => {
  await withCoreAssets(async ({ stageDir, assetDir, assets, makeOwner }) => {
    const bytes = makeBookBytes('malformed-wrong-bookId');
    const s = await stageOriginal(stageDir, bytes);
    const archivePath = path.join(assetDir, `${s.hash}.source`);
    await writeFile(archivePath, bytes);
    let verifyCalled = false;
    await recoverPendingLocalImportFinalizes(
      { localBooks: assets } as never,
      makeOwner({
        request: async (method) => {
          if (method === 'bookshelf.list') return { data: { books: [], total: 0 } } as never;
          if (method === 'local_book.toc') return { data: { sourceId: 'local', bookId: 'local:' + '0'.repeat(64), toc: [] } } as never;
          if (method === 'local_book.original.reclaim.verify') {
            verifyCalled = true;
            return { data: { reclaimable: false, reason: 'blocked', blockers: ['pending'] } } as never;
          }
          return { data: {} } as never;
        },
      }) as never,
      () => true,
    );
    assert.equal(
      existsSync(s.stagedPath) && existsSync(archivePath),
      true,
      `mismatched bookId deleted stage or archive without reclaim.verify (stage=${existsSync(s.stagedPath)}, archive=${existsSync(archivePath)}, verifyCalled=${verifyCalled})`,
    );
  });
});

test('[RED-PROBE][NEW-RECLAIM-2a] startup recovery with truncated same-name destination must keep intact stage', async () => {
  await withCoreAssets(async ({ stageDir, assetDir, cli, assets, makeOwner }) => {
    const bytes = makeBookBytes('trunc-startup');
    const s = await stageOriginal(stageDir, bytes);
    const dest = path.join(assetDir, `${s.hash}.source`);
    await cli.request('local_book.import', { bookId: s.bookId, bytesBase64: bytes.toString('base64'), fileName: 't.txt' });
    await writeFile(dest, bytes.subarray(0, 8)); // truncated destination
    await recoverPendingLocalImportFinalizes({ localBooks: assets } as never, makeOwner() as never, () => true);
    assert.equal(
      await hasIntactCopy(bytes, [s.stagedPath, dest]),
      true,
      'startup recovery discarded intact stage even though destination file is truncated',
    );
  });
});

test('[RED-PROBE][NEW-RECLAIM-2b] commitLocalBookInput with truncated same-name destination must keep intact stage', async () => {
  await withCoreAssets(async ({ stageDir, assetDir, assets }) => {
    const bytes = makeBookBytes('trunc-commit');
    const s = await stageOriginal(stageDir, bytes);
    const dest = path.join(assetDir, `${s.hash}.source`);
    await writeFile(dest, bytes.subarray(0, 8));
    try {
      await assets.commitLocalBookInput(s.input as never);
    } catch (_) {
      // Rejecting commit when destination is corrupt is acceptable if intact stage survives.
    }
    assert.equal(
      await hasIntactCopy(bytes, [s.stagedPath, dest]),
      true,
      'commitLocalBookInput discarded intact stage even though destination file is truncated',
    );
  });
});

test('[RED-PROBE][NEW-RECLAIM-2c] independent injected moveFile failure catch branch must keep intact stage when destination is truncated', async () => {
  await withCoreAssets(async ({ stageDir, assetDir, assets }) => {
    const bytes = makeBookBytes('trunc-movefile-catch');
    const s = await stageOriginal(stageDir, bytes);
    const dest = path.join(assetDir, `${s.hash}.source`);
    (globalThis as Record<string, unknown>)['__probeStageFsHooks'] = {
      beforeMoveFile: async (_from: string, to: string, fsNode: { writeFile: typeof writeFile }) => {
        // Plant truncated destination concurrently between access() and moveFile(), then fail moveFile.
        await fsNode.writeFile(to, bytes.subarray(0, 8));
        throw Object.assign(new Error('EEXIST: concurrent destination'), { code: 'EEXIST' });
      },
    };
    try {
      await assets.commitLocalBookInput(s.input as never);
    } catch (_) {
      // Throwing is valid as long as intact stage is preserved.
    }
    assert.equal(
      await hasIntactCopy(bytes, [s.stagedPath, dest]),
      true,
      'moveFile catch branch discarded intact stage even though concurrent destination is truncated',
    );
  });
});

test('[RED-PROBE][NEW-RECLAIM-3] controlled gateway interleaving: stale applied removal receipt must not delete re-imported in-shelf original', async () => {
  // Evidence note: controlled gateway interleaving only; ordinary UI reachability & real user loss remain UNVERIFIED.
  await withCoreAssets(async ({ assetDir, cli, makeOwner }) => {
    // Green control: un-interleaved removal has verify=true and deletes properly.
    const ctrlBytes = makeBookBytes('reclaim3-ctrl');
    const ctrlHash = sha256Hex(ctrlBytes);
    const ctrlBookId = `local:${ctrlHash}`;
    const ctrlPath = path.join(assetDir, `${ctrlHash}.source`);
    await writeFile(ctrlPath, ctrlBytes);
    await cli.request('local_book.import', { bookId: ctrlBookId, bytesBase64: ctrlBytes.toString('base64'), fileName: 'c.txt' });
    await cli.request('bookshelf.add', { sourceId: 'local', bookId: ctrlBookId, title: 'C', author: 'A' });
    await cli.request('bookshelf.remove', { sourceId: 'local', bookId: ctrlBookId });
    const ctrlVerify = await cli.request('local_book.original.reclaim.verify', { bookId: ctrlBookId });
    assert.equal(ctrlVerify.data['reclaimable'], true);
    await new ReaderCoreGateway(makeOwner() as never).finishBookRemoval(
      [{ sourceId: 'local', bookId: ctrlBookId }],
      () => true,
    );
    assert.equal(existsSync(ctrlPath), false, 'green control: removed un-reimported book deletes properly');

    // Interleaved case: re-import and re-add same book before old applied removal receipt executes finishBookRemoval.
    const bytes = makeBookBytes('reclaim3-interleaved');
    const hash = sha256Hex(bytes);
    const bookId = `local:${hash}`;
    const dest = path.join(assetDir, `${hash}.source`);
    await writeFile(dest, bytes);
    await cli.request('local_book.import', { bookId, bytesBase64: bytes.toString('base64'), fileName: 'i.txt' });
    await cli.request('bookshelf.add', { sourceId: 'local', bookId, title: 'I', author: 'A' });
    await cli.request('bookshelf.remove', { sourceId: 'local', bookId });
    // Now re-import and re-add BEFORE delayed finishBookRemoval runs.
    await cli.request('local_book.import', { bookId, bytesBase64: bytes.toString('base64'), fileName: 'i.txt' });
    await cli.request('bookshelf.add', { sourceId: 'local', bookId, title: 'I', author: 'A' });
    const liveVerify = await cli.request('local_book.original.reclaim.verify', { bookId });
    assert.equal(liveVerify.data['reclaimable'], false, 'precondition: live Core verify=false after re-add');
    try {
      await new ReaderCoreGateway(makeOwner() as never).finishBookRemoval(
        [{ sourceId: 'local', bookId }],
        () => true,
      );
    } catch (_) {
      // Refusing cleanup when live verify is false is safe.
    }
    assert.equal(
      await hasIntactCopy(bytes, [dest]),
      true,
      'stale removal receipt deleted re-imported in-shelf book despite live reclaim.verify === false',
    );
  });
});

test('[RESERVED-1A-1a] outer cleanup: LocalBookImportGateway preserveExisting + startup recovery keeps intact copy', async () => {
  await withCoreAssets(async ({ stageDir, assetDir, cli, assets, makeOwner }) => {
    const b1 = makeBookBytes('outer-import-preserve');
    const s1 = await stageOriginal(stageDir, b1);
    const d1 = path.join(assetDir, `${s1.hash}.source`);
    await cli.request('local_book.import', { bookId: s1.bookId, bytesBase64: b1.toString('base64'), fileName: 'o1.txt' });
    await cli.request('bookshelf.add', { sourceId: 'local', bookId: s1.bookId, title: 'O1', author: 'A' });
    await writeFile(d1, b1.subarray(0, 8)); // truncated target on disk
    const owner1 = makeOwner();
    const importGw = new LocalBookImportGateway(owner1 as never);
    await importGw.importPreparedSelections([{ state: 'ready', fileName: 'o1.txt', input: s1.input } as never], undefined, true);
    await recoverPendingLocalImportFinalizes({ localBooks: assets } as never, owner1 as never, () => true);
    assert.equal(
      await hasIntactCopy(b1, [s1.stagedPath, d1]),
      true,
      'outer LocalBookImportGateway preserveExisting + startup recovery lost intact original copy',
    );
  });
});

test('[RESERVED-1A-1a] outer cleanup: LocalBookImportGateway L165 partial-failure rollback + startup recovery keeps intact copy', async () => {
  await withCoreAssets(async ({ stageDir, assetDir, cli, assets, makeOwner }) => {
    const bytes = makeBookBytes('outer-import-l165-rollback');
    const s = await stageOriginal(stageDir, bytes);
    const dest = path.join(assetDir, `${s.hash}.source`);
    await writeFile(dest, bytes.subarray(0, 8)); // truncated existing destination
    const owner = makeOwner({
      request: async (method, params, options) => {
        if (method === 'bookshelf.add') {
          throw new Error('INJECTED_SHELF_ADD_REJECTION');
        }
        return cli.request(method, params, options);
      },
    });
    const importGw = new LocalBookImportGateway(owner as never);
    // preserveExisting=false enters parse -> persist -> commitLocalBookInput (L165) -> bookshelf.add failure -> rollback (L175-183).
    await importGw.importPreparedSelections([{ state: 'ready', fileName: 'o165.txt', input: s.input } as never], undefined, false);
    await recoverPendingLocalImportFinalizes({ localBooks: assets } as never, owner as never, () => true);
    assert.equal(
      await hasIntactCopy(bytes, [s.stagedPath, dest]),
      true,
      'outer LocalBookImportGateway L165/L175-183 rollback + startup recovery lost intact original copy',
    );
  });
});

test('[RESERVED-1A-1a] outer cleanup: ReaderSystemFileOpenHost L43 (real ReaderThemeHost recovery barrier) -> releaseUnusedSelections + startup recovery keeps intact copy', async () => {
  await withCoreAssets(async ({ stageDir, assetDir, cli, assets, makeOwner }) => {
    const b2 = makeBookBytes('outer-sys-open');
    const h2 = sha256Hex(b2);
    const id2 = `local:${h2}`;
    const d2 = path.join(assetDir, `${h2}.source`);
    const ext2 = path.join(stageDir, '..', 'external-input.txt');
    await writeFile(ext2, b2);
    await cli.request('local_book.import', { bookId: id2, bytesBase64: b2.toString('base64'), fileName: 'o2.txt' });
    await cli.request('bookshelf.add', { sourceId: 'local', bookId: id2, title: 'O2', author: 'A' });
    await writeFile(d2, b2.subarray(0, 8));

    let commitCalls = 0;
    const origCommit = assets.commitLocalBookInput.bind(assets);
    const trackedAssets = Object.create(assets);
    trackedAssets.commitLocalBookInput = (input: unknown) => {
      commitCalls += 1;
      return origCommit(input as never);
    };
    const owner2 = makeOwner();
    owner2['localBooks'] = trackedAssets;

    const barrierGate = Promise.withResolvers<void>();
    const barrierEntered = Promise.withResolvers<void>();
    ReaderThemeHost.detach();
    ReaderThemeHost.setRecoveryBarrier(async () => {
      barrierEntered.resolve();
      await barrierGate.promise;
    });
    const sysHost = new ReaderSystemFileOpenHost(owner2 as never, Promise.resolve());
    try {
      const done = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for ReaderSystemFileOpenHost result')), 5000);
        const check = () => {
          if (sysHost.peek() !== undefined) {
            clearTimeout(timer);
            unsub();
            resolve();
          }
        };
        const unsub = sysHost.subscribe(check);
        check();
      });
      sysHost.receive({ action: 'ohos.want.action.viewData', uri: `file://${ext2}` } as never);
      await barrierEntered.promise;
      // Verify the real ReaderThemeHost recovery barrier prevents commitLocalBookInput until released.
      assert.equal(commitCalls, 0, 'commitLocalBookInput must NOT run while ReaderThemeHost recovery barrier is held');
      barrierGate.resolve();
      await done;
      assert.equal(commitCalls, 1, 'commitLocalBookInput must run once after recovery barrier releases');

      await recoverPendingLocalImportFinalizes({ localBooks: assets } as never, owner2 as never, () => true);
      assert.equal(
        await hasIntactCopy(b2, [
          ...(await (await import('node:fs/promises')).readdir(stageDir)).filter((n) => n.includes(h2)).map((n) => path.join(stageDir, n)),
          d2,
        ]),
        true,
        'outer ReaderSystemFileOpenHost L43 -> releaseUnusedSelections + startup recovery lost intact in-app original copy',
      );
    } finally {
      barrierGate.resolve();
      ReaderThemeHost.detach();
      sysHost.dispose();
    }
  });
});

// NOT_RUN in 0B-A: LocalRecoveryGateway.ts:1052-1088 (L1054 verify failure -> L1088 finally unconditional discard
// + independent backup archive retryability) requires a sealed recovery archive fixture and is tracked under 1A-1a.
