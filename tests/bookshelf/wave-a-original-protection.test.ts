import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { JsonObject, RequestOptions } from '@reader/core-harmony';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE } from '../../entry/src/main/ets/common/LocalBookImportContracts.ts';
import { resolveCoreRecoveryPassphrase } from '../../entry/src/main/ets/common/LocalRecoveryFormat.ts';

const baseFsStub = createStrictHarmonyFsStub({ hooksGlobal: '__waveAFsHooks' });
const fsStubWithMoveHook = baseFsStub
  .replace(
    'await fs.rename(from, to);',
    'await getFsHooks()?.beforeMoveFile?.(from, to);\n        await fs.rename(from, to);',
  )
  .replace(
    'await fs.unlink(target);',
    'await fs.unlink(target);\n        await getFsHooks()?.afterUnlink?.(target);',
  );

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
    '@ohos.file.fileuri': `export default {
      FileUri: class { constructor(uri) { this.name = uri.split('/').pop() || ''; } },
      getUriFromPath(p) { return p.startsWith('file://') ? p : 'file://' + p; },
    };`,
    '@ohos.file.picker': `export default {
      DocumentSelectOptions: class {},
      DocumentSaveOptions: class {},
      DocumentViewPicker: class {
        async select() { return globalThis.__waveAPickerUris ?? []; }
        async save() { return []; }
      },
    };`,
    '@ohos.zlib': 'export default { CompressLevel: { COMPRESS_LEVEL_BEST_COMPRESSION: 9 } };',
    '@kit.ArkData': `export const uniformTypeDescriptor = { UniformDataType: { FILE_URI: 'file-uri', FILE: 'file', DIRECTORY: 'directory' } };`,
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'random' }),
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '../platform/reading-resources/MangaImagePlatform': 'export class MangaImageTransferHost { static instance = { inspect: async () => ({}) }; }',
    '../platform/reading-resources/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {} }; }',
    '../../../app/ReaderThemeHost': 'export class ReaderThemeHost { static async prepareUserChange() {} }',
    '../../ReaderThemeHost': 'export class ReaderThemeHost { static async prepareUserChange() {} }',
    '../../reading/application/ReadingSessionGateway': `
      export class ReadingSessionGateway {
        static async loadLocalToc(owner, bookId) {
          const result = await owner.request('local_book.toc', { bookId });
          const toc = result.data?.toc;
          return { entries: Array.isArray(toc) ? toc : [] };
        }
      }
    `,
  },
  suffixes: {
    '/ReaderRuntimeOwner': `export class ReaderRuntimeOwner {
      static isCurrent(owner) { return owner?.__retired !== true; }
    }`,
  },
});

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
const { LocalRecoveryGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts');
const { ReaderDocumentPickerActivity } =
  await import('../../entry/src/main/ets/platform/ReaderDocumentPickerActivity.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

type FsHooks = {
  beforeMoveFile?: (from: string, to: string) => void | Promise<void>;
  beforeUnlink?: (target: string) => void | Promise<void>;
  afterUnlink?: (target: string) => void | Promise<void>;
};

const globalHooks = globalThis as { __waveAFsHooks?: FsHooks; __waveAPickerUris?: string[] };

function sha256Hex(payload: string | Buffer): string {
  return createHash('sha256').update(payload).digest('hex');
}

function truncatedBytes(content: string): string {
  return content.slice(0, Math.max(1, Math.floor(content.length / 3)));
}

async function listMatchingStageFiles(stageDir: string, hash: string): Promise<string[]> {
  if (!existsSync(stageDir)) return [];
  const entries = await readdir(stageDir);
  return entries.filter((name) => name.endsWith(`-${hash}.source`)).map((name) => path.join(stageDir, name));
}

async function assertCompleteCopyExists(filesDir: string, hash: string, expectedContent: string, label: string): Promise<void> {
  const assetPath = path.join(filesDir, 'reader-import', 'books', `${hash}.source`);
  const stageDir = path.join(filesDir, 'reader-import', 'staging');
  const candidates: string[] = [];
  if (existsSync(assetPath)) candidates.push(assetPath);
  candidates.push(...await listMatchingStageFiles(stageDir, hash));
  for (const candidate of candidates) {
    const content = await readFile(candidate, 'utf8');
    if (content === expectedContent && sha256Hex(content) === hash) {
      return;
    }
  }
  assert.fail(`${label}: expected at least one complete verified in-app copy for ${hash}, checked=${JSON.stringify(candidates)}`);
}

async function createEnv(prefix: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  const dataDir = path.join(root, 'core-data');
  const filesDir = path.join(root, 'host-files');
  const stageDir = path.join(filesDir, 'reader-import', 'staging');
  const assetDir = path.join(filesDir, 'reader-import', 'books');
  await Promise.all([
    mkdir(dataDir, { recursive: true }),
    mkdir(stageDir, { recursive: true }),
    mkdir(assetDir, { recursive: true }),
  ]);
  const cli = await createRealCoreCliRuntime({
    dataDirectory: dataDir,
    filesDir,
    freshStorageFormat: 'library51',
    ErrorClass: ReaderCoreRequestError as never,
  });
  return { root, dataDir, filesDir, stageDir, assetDir, cli };
}

function makeHostFor(filesDir: string, assets: InstanceType<typeof ReaderHostLocalBookAssets>) {
  return {
    getContext: () => ({ filesDir }),
    localBooks: assets,
  };
}

function makeOwner(
  filesDir: string,
  assets: InstanceType<typeof ReaderHostLocalBookAssets>,
  requestFn: (method: string, params?: JsonObject, options?: RequestOptions) => Promise<{ data: JsonObject }>,
  options: {
    releaseLocalBookAsset?: (
      bookId: string,
      originalLibrary?: () => boolean,
      beforeUnlink?: () => Promise<boolean>,
    ) => Promise<void>;
    enqueuePendingLocalImportFinalize?: (token: JsonObject) => Promise<void>;
  } = {},
) {
  const owner = {
    __retired: false,
    localBooks: assets,
    supportsCoreCapability: () => true,
    getUIAbilityContext: () => ({ filesDir }),
    request: (method: string, params: JsonObject = {}, reqOptions?: RequestOptions) =>
      requestFn(method, params, reqOptions),
    bookAcquisitions: () => ({
      request: (method: string, params: JsonObject = {}, reqOptions?: RequestOptions) =>
        requestFn(method, params, reqOptions),
    }),
    releaseLocalBookAsset: options.releaseLocalBookAsset ?? ((
      bookId: string,
      _originalLibrary?: () => boolean,
      beforeUnlink?: () => Promise<boolean>,
    ) => assets.releaseLocalBookAsset(bookId, beforeUnlink)),
    enqueuePendingLocalImportFinalize: options.enqueuePendingLocalImportFinalize ??
      ((token: JsonObject) => assets.enqueuePendingLocalImportFinalize(token)),
    observeLiveDatabaseProof: async () => undefined,
    reconcileLibraryActivationFence: async () => [],
  };
  return owner;
}

async function seedPersistedAndShelvedBook(
  cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>,
  filesDir: string,
  content: string,
  title: string,
) {
  const hash = sha256Hex(content);
  const bookId = `local:${hash}`;
  const seedFile = path.join(filesDir, `seed-${hash.slice(0, 8)}.txt`);
  await writeFile(seedFile, content, 'utf8');
  const parsed = await cli.request('import.parse', {
    kind: 'localBook',
    input: { bookId, fileName: `${title}.txt`, filePath: seedFile },
  });
  const persisted = await cli.request('import.persist', {
    transactionId: `seed-${hash.slice(0, 8)}-${Date.now()}`,
    parsed: parsed.data,
  });
  await cli.request('import.finalize', { rollbackToken: persisted.data['rollbackToken'] as JsonObject });
  await cli.request('bookshelf.add', {
    sourceId: 'local',
    bookId,
    title,
    author: 'Test Author',
  });
  await rm(seedFile, { force: true });
  return { hash, bookId };
}

test('NEW-RECLAIM-1: malformed local_book.toc success response retains staged and durable originals without calling reclaim delete', async (t) => {
  const env = await createEnv('reader-wave-a-reclaim1-');
  t.after(async () => {
    delete globalHooks.__waveAFsHooks;
    await env.cli.close();
    await rm(env.root, { recursive: true, force: true });
  });

  const malformedContent = '第一章 畸形响应保护\n正文内容足够完整以供真实核心解析。';
  const malformedHash = sha256Hex(malformedContent);
  const malformedBookId = `local:${malformedHash}`;
  const stagedPath = path.join(env.stageDir, `100-1-${malformedHash}.source`);
  const assetPath = path.join(env.assetDir, `${malformedHash}.source`);
  await writeFile(stagedPath, malformedContent, 'utf8');
  await writeFile(assetPath, malformedContent, 'utf8');

  const normalContent = '第一章 正常异常与绿对照\n正文内容足够完整以供真实核心解析。';
  const normalHash = sha256Hex(normalContent);
  const normalBookId = `local:${normalHash}`;
  const normalStage = path.join(env.stageDir, `100-2-${normalHash}.source`);
  await writeFile(normalStage, normalContent, 'utf8');

  const orphanContent = '第一章 真无引用孤儿\n正文内容足够完整用于验证正常回收。';
  const orphanHash = sha256Hex(orphanContent);
  const orphanStage = path.join(env.stageDir, `100-3-${orphanHash}.source`);
  await writeFile(orphanStage, orphanContent, 'utf8');

  const assets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  const host = makeHostFor(env.filesDir, assets);

  for (const variant of ['toc_null', 'wrong_book_id', 'wrong_source_id', 'data_null', 'data_primitive', 'data_array'] as const) {
    let verifyCalls = 0;
    const runtime = {
      request: async (method: string, params: JsonObject, options?: RequestOptions) => {
        if (method === 'local_book.original.reclaim.verify' && params['bookId'] === malformedBookId) {
          verifyCalls += 1;
        }
        if (method === 'local_book.toc' && params['bookId'] === malformedBookId) {
          if (variant === 'toc_null') return { data: { sourceId: 'local', bookId: malformedBookId, toc: null } };
          if (variant === 'wrong_book_id') return { data: { sourceId: 'local', bookId: `local:${'f'.repeat(64)}`, toc: [] } };
          if (variant === 'wrong_source_id') return { data: { sourceId: 'remote', bookId: malformedBookId, toc: [] } };
          if (variant === 'data_null') return { data: null as unknown as JsonObject };
          if (variant === 'data_primitive') return { data: 'invalid' as unknown as JsonObject };
          return { data: [] as unknown as JsonObject };
        }
        if (method === 'local_book.toc' && params['bookId'] === normalBookId) {
          throw new Error('TRANSIENT_TOC_ERROR');
        }
        return env.cli.request(method, params, options);
      },
    };
    await recoverPendingLocalImportFinalizes(host as never, runtime as never, () => true);
    assert.equal(verifyCalls, 0, `${variant}: malformed success must not masquerade as not-materialized`);
    assert.equal(existsSync(stagedPath), true, `${variant}: staged .source must be retained on malformed local_book.toc`);
    assert.equal(await readFile(stagedPath, 'utf8'), malformedContent);
    assert.equal(existsSync(assetPath), true, `${variant}: durable books/<hash>.source must be retained on malformed local_book.toc`);
    assert.equal(await readFile(assetPath, 'utf8'), malformedContent);
    assert.equal(existsSync(normalStage), true, `${variant}: ordinary thrown error must retain staged .source`);
    assert.equal(existsSync(orphanStage), false, `${variant}: true unreferenced orphan must still be reclaimed`);
  }

  for (const shelfVariant of [
    { name: 'negative_total', data: { books: [], total: -1 } },
    { name: 'float_total', data: { books: [], total: 1.5 } },
    { name: 'length_mismatch', data: { books: [{ bookId: malformedBookId }], total: 2 } },
    { name: 'empty_book_id', data: { books: [{ bookId: '' }], total: 1 } },
    { name: 'array_row', data: { books: [[]], total: 1 } },
  ]) {
    let tocCalls = 0;
    let verifyCalls = 0;
    const runtime = {
      request: async (method: string) => {
        if (method === 'bookshelf.list') return { data: shelfVariant.data };
        if (method === 'local_book.toc') tocCalls += 1;
        if (method === 'local_book.original.reclaim.verify') verifyCalls += 1;
        return { data: {} };
      },
    };
    await recoverPendingLocalImportFinalizes(host as never, runtime as never, () => true);
    assert.equal(tocCalls, 0, `${shelfVariant.name}: malformed bookshelf.list must defer stage reconciliation`);
    assert.equal(verifyCalls, 0, `${shelfVariant.name}: malformed bookshelf.list must not invoke reclaim.verify`);
    assert.equal(existsSync(stagedPath), true, `${shelfVariant.name}: staged .source must be retained`);
    assert.equal(existsSync(assetPath), true, `${shelfVariant.name}: durable .source must be retained`);
    assert.equal(existsSync(normalStage), true, `${shelfVariant.name}: normal stage must be retained`);
  }
});

test('NEW-RECLAIM-2a: startup reconciliation retains complete stage when durable target is truncated/corrupt/symlink and deduplicates intact target', async (t) => {
  const env = await createEnv('reader-wave-a-reclaim2a-');
  t.after(async () => {
    delete globalHooks.__waveAFsHooks;
    await env.cli.close();
    await rm(env.root, { recursive: true, force: true });
  });

  const truncContent = '第一章 截短目标保护\n这是完整的原书内容，用于验证启动恢复不会删除唯一完整暂存副本。';
  const truncBook = await seedPersistedAndShelvedBook(env.cli, env.filesDir, truncContent, 'TruncBook');
  const truncStage = path.join(env.stageDir, `100-1-${truncBook.hash}.source`);
  const truncDest = path.join(env.assetDir, `${truncBook.hash}.source`);
  await writeFile(truncStage, truncContent, 'utf8');
  await writeFile(truncDest, truncatedBytes(truncContent), 'utf8');

  const symContent = '第一章 符号链接目标保护\n完整原书内容用于确认符号链接不会被当作完整持久副本。';
  const symBook = await seedPersistedAndShelvedBook(env.cli, env.filesDir, symContent, 'SymBook');
  const symStage = path.join(env.stageDir, `100-2-${symBook.hash}.source`);
  const symTarget = path.join(env.root, 'external-copy.source');
  const symDest = path.join(env.assetDir, `${symBook.hash}.source`);
  await writeFile(symStage, symContent, 'utf8');
  await writeFile(symTarget, symContent, 'utf8');
  await symlink(symTarget, symDest);

  const dupContent = '第一章 合法同内容去重\n完整原书内容用于确认字节校验通过后的重复暂存可以安全清理。';
  const dupBook = await seedPersistedAndShelvedBook(env.cli, env.filesDir, dupContent, 'DupBook');
  const dupStage = path.join(env.stageDir, `100-3-${dupBook.hash}.source`);
  const dupDest = path.join(env.assetDir, `${dupBook.hash}.source`);
  await writeFile(dupStage, dupContent, 'utf8');
  await writeFile(dupDest, dupContent, 'utf8');

  const assets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  await recoverPendingLocalImportFinalizes(makeHostFor(env.filesDir, assets) as never, env.cli as never, () => true);

  assert.equal(existsSync(truncStage), true, 'truncated durable target must retain complete staged copy');
  assert.equal(await readFile(truncStage, 'utf8'), truncContent);
  assert.equal(existsSync(symStage), true, 'symlink durable target must retain complete staged copy');
  assert.equal(await readFile(symStage, 'utf8'), symContent);
  assert.equal(existsSync(dupStage), false, 'intact hash-matching durable target must safely deduplicate duplicate stage');
  assert.equal(await readFile(dupDest, 'utf8'), dupContent);
});

test('NEW-RECLAIM-2b: commitLocalBookInput and injected moveFile catch verify byte integrity before discarding stage', async (t) => {
  const env = await createEnv('reader-wave-a-reclaim2b-');
  t.after(async () => {
    delete globalHooks.__waveAFsHooks;
    await env.cli.close();
    await rm(env.root, { recursive: true, force: true });
  });

  const assets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  await assets.reconcileAbandonedStagesWithCore(async () => undefined);

  // 1. Pre-existing truncated target must reject commit, keep stage, and refuse discardLocalBookInput.
  const truncContent = '第一章 直接提交截短目标\n完整内容必须保留在暂存目录中。';
  const truncHash = sha256Hex(truncContent);
  const truncSrc = path.join(env.root, 'trunc.txt');
  await writeFile(truncSrc, truncContent, 'utf8');
  const truncPrep = await assets.prepareSystemLocalBookInput(`file://${truncSrc}`);
  assert.equal(truncPrep.state, 'ready');
  await writeFile(path.join(env.assetDir, `${truncHash}.source`), truncatedBytes(truncContent), 'utf8');

  await assert.rejects(assets.commitLocalBookInput(truncPrep.input));
  assert.equal(existsSync(truncPrep.input.stagedPath), true, 'truncated finalPath must retain complete stage');
  assert.equal(await readFile(truncPrep.input.stagedPath, 'utf8'), truncContent);
  await assets.discardLocalBookInput(truncPrep.input);
  assert.equal(existsSync(truncPrep.input.stagedPath), true, 'deferred stage must not be deleted by discardLocalBookInput');

  // 2. Independent injected moveFile failure when target appears truncated.
  const raceTruncContent = '第一章 移动失败并发截短\n独立注入 moveFile 异常并留下截短同名目标。';
  const raceTruncHash = sha256Hex(raceTruncContent);
  const raceTruncSrc = path.join(env.root, 'race-trunc.txt');
  await writeFile(raceTruncSrc, raceTruncContent, 'utf8');
  const raceTruncPrep = await assets.prepareSystemLocalBookInput(`file://${raceTruncSrc}`);
  assert.equal(raceTruncPrep.state, 'ready');
  const raceTruncDest = path.join(env.assetDir, `${raceTruncHash}.source`);
  globalHooks.__waveAFsHooks = {
    async beforeMoveFile(_from, to) {
      if (to === raceTruncDest) {
        await writeFile(to, truncatedBytes(raceTruncContent), 'utf8');
        throw Object.assign(new Error('INJECTED_MOVE_FAILURE_TRUNCATED'), { code: 'EEXIST' });
      }
    },
  };
  await assert.rejects(assets.commitLocalBookInput(raceTruncPrep.input), /INJECTED_MOVE_FAILURE_TRUNCATED/);
  delete globalHooks.__waveAFsHooks;
  assert.equal(existsSync(raceTruncPrep.input.stagedPath), true, 'moveFile catch with truncated target must retain complete stage');
  assert.equal(await readFile(raceTruncPrep.input.stagedPath, 'utf8'), raceTruncContent);
  await assets.discardLocalBookInput(raceTruncPrep.input);
  assert.equal(existsSync(raceTruncPrep.input.stagedPath), true, 'moveFile truncated catch stage must resist discardLocalBookInput');
  assert.equal(await readFile(raceTruncPrep.input.stagedPath, 'utf8'), raceTruncContent);

  // 2b. Independent injected moveFile failure when target remains missing.
  const moveMissContent = '第一章 移动失败目标缺失\n独立注入 moveFile 异常且目标仍不存在时必须保留完整暂存。';
  const moveMissHash = sha256Hex(moveMissContent);
  const moveMissSrc = path.join(env.root, 'move-miss.txt');
  await writeFile(moveMissSrc, moveMissContent, 'utf8');
  const moveMissPrep = await assets.prepareSystemLocalBookInput(`file://${moveMissSrc}`);
  assert.equal(moveMissPrep.state, 'ready');
  const moveMissDest = path.join(env.assetDir, `${moveMissHash}.source`);
  globalHooks.__waveAFsHooks = {
    async beforeMoveFile(_from, to) {
      if (to === moveMissDest) {
        throw Object.assign(new Error('INJECTED_MOVE_FAILURE_MISSING'), { code: 'EIO' });
      }
    },
  };
  await assert.rejects(assets.commitLocalBookInput(moveMissPrep.input), /INJECTED_MOVE_FAILURE_MISSING/);
  delete globalHooks.__waveAFsHooks;
  assert.equal(existsSync(moveMissDest), false);
  assert.equal(existsSync(moveMissPrep.input.stagedPath), true, 'moveFile catch with missing target must retain complete stage');
  assert.equal(await readFile(moveMissPrep.input.stagedPath, 'utf8'), moveMissContent);
  await assets.discardLocalBookInput(moveMissPrep.input);
  assert.equal(existsSync(moveMissPrep.input.stagedPath), true, 'moveFile missing catch stage must resist discardLocalBookInput');
  assert.equal(await readFile(moveMissPrep.input.stagedPath, 'utf8'), moveMissContent);

  // 3. Independent injected moveFile failure when target is intact & hash-matching (legitimate race dedup).
  const raceOkContent = '第一章 移动失败并发完整副本\n独立注入 moveFile 异常但并发目标完整且哈希一致。';
  const raceOkHash = sha256Hex(raceOkContent);
  const raceOkSrc = path.join(env.root, 'race-ok.txt');
  await writeFile(raceOkSrc, raceOkContent, 'utf8');
  const raceOkPrep = await assets.prepareSystemLocalBookInput(`file://${raceOkSrc}`);
  assert.equal(raceOkPrep.state, 'ready');
  const raceOkDest = path.join(env.assetDir, `${raceOkHash}.source`);
  globalHooks.__waveAFsHooks = {
    async beforeMoveFile(_from, to) {
      if (to === raceOkDest) {
        await writeFile(to, raceOkContent, 'utf8');
        throw Object.assign(new Error('INJECTED_MOVE_FAILURE_COMPLETE'), { code: 'EEXIST' });
      }
    },
  };
  const raceOkCommit = await assets.commitLocalBookInput(raceOkPrep.input);
  delete globalHooks.__waveAFsHooks;
  assert.equal(raceOkCommit.created, false);
  assert.equal(existsSync(raceOkPrep.input.stagedPath), false, 'intact concurrent target must safely deduplicate duplicate stage');
  assert.equal(await readFile(raceOkDest, 'utf8'), raceOkContent);

  // 4. Legitimate green control: pre-existing intact target deduplicates duplicate stage.
  const okContent = '第一章 正常同内容去重\n目标完整且哈希一致时可安全丢弃重复暂存。';
  const okHash = sha256Hex(okContent);
  const okSrc = path.join(env.root, 'ok.txt');
  await writeFile(okSrc, okContent, 'utf8');
  const okPrep = await assets.prepareSystemLocalBookInput(`file://${okSrc}`);
  assert.equal(okPrep.state, 'ready');
  const okDest = path.join(env.assetDir, `${okHash}.source`);
  await writeFile(okDest, okContent, 'utf8');
  const okCommit = await assets.commitLocalBookInput(okPrep.input);
  assert.equal(okCommit.created, false);
  assert.equal(existsSync(okPrep.input.stagedPath), false);
  assert.equal(await readFile(okDest, 'utf8'), okContent);
});

test('NEW-RECLAIM-2c (outer entry 1): LocalBookImportGateway L155/L165 retain complete copy through catch, rollback, and cold startup', async (t) => {
  const env = await createEnv('reader-wave-a-entry1-');
  let activeCli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined = env.cli;
  t.after(async () => {
    delete globalHooks.__waveAFsHooks;
    delete globalHooks.__waveAPickerUris;
    await activeCli?.close();
    await rm(env.root, { recursive: true, force: true });
  });

  // L155 call site: preserveExisting=true with already-shelved book and truncated durable target.
  const existingContent = '第一章 常规重导截短目标\n外层入口 L155 失败后仍必须保留至少一份完整应用内原书副本。';
  const existingBook = await seedPersistedAndShelvedBook(activeCli, env.filesDir, existingContent, 'ExistingReimport');
  await writeFile(path.join(env.assetDir, `${existingBook.hash}.source`), truncatedBytes(existingContent), 'utf8');
  const existingSrc = path.join(env.root, 'existing.txt');
  await writeFile(existingSrc, existingContent, 'utf8');

  const assets1 = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  await assets1.reconcileAbandonedStagesWithCore(async () => undefined);
  const existingPrep = await assets1.prepareSystemLocalBookInput(`file://${existingSrc}`);
  assert.equal(existingPrep.state, 'ready');

  const owner1 = makeOwner(env.filesDir, assets1, (m, p, o) => activeCli!.request(m, p, o));
  const importer1 = new LocalBookImportGateway(owner1 as never);
  const batch1 = await importer1.importPreparedSelections([existingPrep], undefined, true);
  assert.equal(batch1.failed, 1);
  assert.equal(batch1.items[0]?.failure?.code, 'recoveryPending');

  // L165 call site: fresh import where import.persist succeeds, commitLocalBookInput fails on truncated leftover.
  const freshContent = '第一章 新导入提交失败\n外层入口 L165 失败后不得回滚并删光唯一完整暂存副本。';
  const freshHash = sha256Hex(freshContent);
  await writeFile(path.join(env.assetDir, `${freshHash}.source`), truncatedBytes(freshContent), 'utf8');
  const freshSrc = path.join(env.root, 'fresh.txt');
  await writeFile(freshSrc, freshContent, 'utf8');
  const freshPrep = await assets1.prepareSystemLocalBookInput(`file://${freshSrc}`);
  assert.equal(freshPrep.state, 'ready');

  let rollbackCalls = 0;
  const owner2 = makeOwner(env.filesDir, assets1, (m, p, o) => {
    if (m === 'import.rollback') rollbackCalls += 1;
    return activeCli!.request(m, p, o);
  });
  const importer2 = new LocalBookImportGateway(owner2 as never);
  const batch2 = await importer2.importPreparedSelections([freshPrep]);
  assert.equal(batch2.failed, 1);
  assert.equal(batch2.items[0]?.failure?.code, 'recoveryPending');
  assert.equal(rollbackCalls, 0, 'L165 commit failure must not roll back and orphan-delete the only complete copy');

  // Cold restart & startup reconciliation must still retain complete copies for both books!
  await activeCli.close();
  activeCli = await createRealCoreCliRuntime({
    dataDirectory: env.dataDir,
    filesDir: env.filesDir,
    freshStorageFormat: 'library51',
    ErrorClass: ReaderCoreRequestError as never,
  });
  const coldAssets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  await recoverPendingLocalImportFinalizes(makeHostFor(env.filesDir, coldAssets) as never, activeCli as never, () => true);

  await assertCompleteCopyExists(env.filesDir, existingBook.hash, existingContent, 'L155 after cold startup');
  await assertCompleteCopyExists(env.filesDir, freshHash, freshContent, 'L165 after cold startup');

  // Green control: intact duplicate with preserveExisting=true succeeds & cleans duplicate stage.
  const greenContent = '第一章 重导完整副本绿对照\n目标完整时允许安全去重并返回 existing。';
  const greenBook = await seedPersistedAndShelvedBook(activeCli, env.filesDir, greenContent, 'GreenReimport');
  await writeFile(path.join(env.assetDir, `${greenBook.hash}.source`), greenContent, 'utf8');
  const greenSrc = path.join(env.root, 'green.txt');
  await writeFile(greenSrc, greenContent, 'utf8');
  const greenPrep = await coldAssets.prepareSystemLocalBookInput(`file://${greenSrc}`);
  assert.equal(greenPrep.state, 'ready');
  const ownerGreen = makeOwner(env.filesDir, coldAssets, (m, p, o) => activeCli!.request(m, p, o));
  const greenBatch = await new LocalBookImportGateway(ownerGreen as never).importPreparedSelections([greenPrep], undefined, true);
  assert.equal(greenBatch.imported, 1);
  assert.equal(greenBatch.items[0]?.disposition, 'existing');
  assert.equal(existsSync(greenPrep.input.stagedPath), false);
  assert.equal(await readFile(path.join(env.assetDir, `${greenBook.hash}.source`), 'utf8'), greenContent);

  // Green control: deterministic parse failure before commit still discards unused temp stage.
  const badSrc = path.join(env.root, 'bad-parse.txt');
  const badContent = '第一章 确定性解析失败\n模拟未进入提交阶段的失败应正常清理无用临时暂存。';
  await writeFile(badSrc, badContent, 'utf8');
  const badPrep = await coldAssets.prepareSystemLocalBookInput(`file://${badSrc}`);
  assert.equal(badPrep.state, 'ready');
  const ownerBad = makeOwner(env.filesDir, coldAssets, async (m, p, o) => {
    if (m === 'import.parse') {
      throw new ReaderCoreRequestError({
        type: 'error',
        requestId: 1,
        error: { code: 'INVALID_PARAMS', message: 'parse rejected' },
      } as never);
    }
    return activeCli!.request(m, p, o);
  });
  const badBatch = await new LocalBookImportGateway(ownerBad as never).importPreparedSelections([badPrep]);
  assert.equal(badBatch.failed, 1);
  assert.equal(existsSync(badPrep.input.stagedPath), false, 'pre-commit parse rejection must clean unused stage');
});

test('NEW-RECLAIM-2d (outer entry 2): ReaderSystemFileOpenHost retains complete stage on commit failure instead of releaseUnusedSelections wipe', async (t) => {
  const env = await createEnv('reader-wave-a-entry2-');
  let activeCli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined = env.cli;
  t.after(async () => {
    delete globalHooks.__waveAFsHooks;
    delete globalHooks.__waveAPickerUris;
    await activeCli?.close();
    await rm(env.root, { recursive: true, force: true });
  });

  const content = '第一章 系统文件打开截短目标\n外层入口 ReaderSystemFileOpenHost 失败后不得经 releaseUnusedSelections 删光完整暂存。';
  const book = await seedPersistedAndShelvedBook(activeCli, env.filesDir, content, 'SystemOpenBook');
  await writeFile(path.join(env.assetDir, `${book.hash}.source`), truncatedBytes(content), 'utf8');
  const sourceFile = path.join(env.root, 'open-existing.txt');
  await writeFile(sourceFile, content, 'utf8');

  const assets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  await assets.reconcileAbandonedStagesWithCore(async () => undefined);
  const owner = makeOwner(env.filesDir, assets, (m, p, o) => activeCli!.request(m, p, o));
  const systemHost = new ReaderSystemFileOpenHost(owner as never, Promise.resolve());
  t.after(() => systemHost.dispose());

  const done = Promise.withResolvers<void>();
  const unsub = systemHost.subscribe(() => {
    if (systemHost.peek() !== undefined) done.resolve();
  });
  systemHost.receive({ action: 'ohos.want.action.viewData', uri: `file://${sourceFile}` } as never);
  await done.promise;
  unsub();

  const result = systemHost.peek();
  assert.equal(result?.book, undefined);
  assert.equal(result?.failure?.code, 'recoveryPending');

  // Next cold startup recovery must preserve at least one complete copy.
  await activeCli.close();
  activeCli = await createRealCoreCliRuntime({
    dataDirectory: env.dataDir,
    filesDir: env.filesDir,
    freshStorageFormat: 'library51',
    ErrorClass: ReaderCoreRequestError as never,
  });
  const coldAssets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  await recoverPendingLocalImportFinalizes(makeHostFor(env.filesDir, coldAssets) as never, activeCli as never, () => true);
  await assertCompleteCopyExists(env.filesDir, book.hash, content, 'ReaderSystemFileOpenHost after cold startup');

  // Green control: intact matching target opens book & safely cleans duplicate stage.
  await writeFile(path.join(env.assetDir, `${book.hash}.source`), content, 'utf8');
  await recoverPendingLocalImportFinalizes(makeHostFor(env.filesDir, coldAssets) as never, activeCli as never, () => true);
  assert.deepEqual(await listMatchingStageFiles(env.stageDir, book.hash), [], 'cold startup should deduplicate once target is complete');

  const okOwner = makeOwner(env.filesDir, coldAssets, (m, p, o) => activeCli!.request(m, p, o));
  const okHost = new ReaderSystemFileOpenHost(okOwner as never, Promise.resolve());
  t.after(() => okHost.dispose());
  const okDone = Promise.withResolvers<void>();
  const unsubOk = okHost.subscribe(() => {
    if (okHost.peek() !== undefined) okDone.resolve();
  });
  okHost.receive({ action: 'ohos.want.action.viewData', uri: `file://${sourceFile}` } as never);
  await okDone.promise;
  unsubOk();
  assert.equal(okHost.peek()?.book?.bookId, book.bookId);
  assert.deepEqual(await listMatchingStageFiles(env.stageDir, book.hash), []);

  // Green control: open cancelled before commitLocalBookInput deterministically cleans unused stage.
  const stagedReady = Promise.withResolvers<void>();
  const cancelGate = Promise.withResolvers<void>();
  const unlinked = Promise.withResolvers<void>();
  globalHooks.__waveAFsHooks = {
    afterUnlink(target) {
      if (target.startsWith(env.stageDir) && target.endsWith(`-${book.hash}.source`)) {
        unlinked.resolve();
      }
    },
  };
  const cancelOwner = makeOwner(env.filesDir, coldAssets, (m, p, o) => activeCli!.request(m, p, o));
  const cancelHost = new ReaderSystemFileOpenHost(cancelOwner as never, async () => {
    stagedReady.resolve();
    await cancelGate.promise;
  });
  cancelHost.receive({ action: 'ohos.want.action.viewData', uri: `file://${sourceFile}` } as never);
  await stagedReady.promise;
  assert.equal((await listMatchingStageFiles(env.stageDir, book.hash)).length, 1, 'stage must exist before cancel');
  cancelHost.dispose();
  cancelGate.resolve();
  await unlinked.promise;
  delete globalHooks.__waveAFsHooks;
  assert.deepEqual(await listMatchingStageFiles(env.stageDir, book.hash), [], 'pre-commit cancelled open must clean unused stage');
});

test('NEW-RECLAIM-2e (outer entry 3): LocalRecoveryGateway restoreOriginal retains complete stage and retryable package on commit failure', async (t) => {
  const env = await createEnv('reader-wave-a-entry3-');
  let activeCli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined = env.cli;
  t.after(async () => {
    delete globalHooks.__waveAFsHooks;
    delete globalHooks.__waveAPickerUris;
    await activeCli?.close();
    await rm(env.root, { recursive: true, force: true });
  });

  const content = '第一章 恢复包原书保护\n外层入口 LocalRecoveryGateway finally 不得在提交失败时删除唯一完整暂存。';
  const book = await seedPersistedAndShelvedBook(activeCli, env.filesDir, content, 'RecoveryBook');
  const assetPath = path.join(env.assetDir, `${book.hash}.source`);
  await writeFile(assetPath, content, 'utf8');

  let lastLiveProof: JsonObject | undefined = undefined;
  const owner = makeOwner(
    env.filesDir,
    new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never),
    async (m, p, o) => {
      const res = await activeCli!.request(m, p, o);
      if (m === 'runtime.storage.backup.create' && res.data['liveProof']) {
        lastLiveProof = res.data['liveProof'] as JsonObject;
      }
      return res;
    },
  );
  const gateway = new LocalRecoveryGateway(owner as never, undefined, async () => lastLiveProof as never);

  // Export a real unprotected recovery package containing the complete original.
  const backupPath = path.join(env.root, 'backup.readerbackup');
  let exportedSha = '';
  const exported = await gateway.exportStagedPackage('', true, async (stagedPath, sha256) => {
    const bytes = await readFile(stagedPath);
    await writeFile(backupPath, bytes);
    exportedSha = sha256;
    return true;
  }, () => true, true);
  assert.equal(exported.state, 'exported');
  assert.equal(exportedSha, sha256Hex(await readFile(backupPath)));

  // Preview the exported plain recovery package (publishes pending.readerbackup).
  ReaderDocumentPickerActivity.bind(1);
  ReaderDocumentPickerActivity.setForeground(true);
  t.after(() => ReaderDocumentPickerActivity.destroy());
  globalHooks.__waveAPickerUris = [`file://${backupPath}`];
  const preview = await gateway.inspectLocalFile(() => true);
  assert.equal(preview.state, 'preview');

  const recoveryDir = path.join(env.filesDir, 'reader-local-recovery');
  const pendingBackupPath = path.join(recoveryDir, 'pending.readerbackup');
  assert.equal(existsSync(pendingBackupPath), true, 'pending.readerbackup must exist after preview');
  assert.equal(sha256Hex(await readFile(pendingBackupPath)), exportedSha, 'pending.readerbackup bytes must match export');

  // Corrupt the durable original right before applying recovery!
  await writeFile(assetPath, truncatedBytes(content), 'utf8');
  const applied = await gateway.applyPackage('');
  assert.equal(applied.state, 'interrupted', 'commit failure during restoreOriginal must leave recovery interrupted/retryable');
  assert.equal(existsSync(pendingBackupPath), true, 'pending.readerbackup must remain intact for retry');
  assert.equal(sha256Hex(await readFile(pendingBackupPath)), exportedSha, 'pending.readerbackup bytes must remain unmodified');

  // Next cold startup must preserve at least one complete copy in staging/ or books/.
  await activeCli.close();
  activeCli = await createRealCoreCliRuntime({
    dataDirectory: env.dataDir,
    filesDir: env.filesDir,
    freshStorageFormat: 'library51',
    ErrorClass: ReaderCoreRequestError as never,
  });
  const coldAssets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  await recoverPendingLocalImportFinalizes(makeHostFor(env.filesDir, coldAssets) as never, activeCli as never, () => true);
  await assertCompleteCopyExists(env.filesDir, book.hash, content, 'LocalRecoveryGateway after cold startup');

  // Retry while target is still truncated stays fail-closed without deleting pending package or stage.
  const retryOwner = makeOwner(env.filesDir, coldAssets, (m, p, o) => activeCli!.request(m, p, o));
  const retryGateway = new LocalRecoveryGateway(retryOwner as never, undefined, async () => lastLiveProof as never);
  const retried = await retryGateway.resumePackage('');
  assert.equal(retried.state, 'interrupted');
  assert.equal(existsSync(pendingBackupPath), true);
  assert.equal(sha256Hex(await readFile(pendingBackupPath)), exportedSha);
  await assertCompleteCopyExists(env.filesDir, book.hash, content, 'LocalRecoveryGateway after retry');

  // Green control: once durable original is missing/repaired, cold-start promotes deferred stage and resumePackage succeeds cleanly.
  await rm(assetPath, { force: true });
  await recoverPendingLocalImportFinalizes(makeHostFor(env.filesDir, coldAssets) as never, activeCli as never, () => true);
  assert.deepEqual(await listMatchingStageFiles(env.stageDir, book.hash), [], 'cold-start should promote deferred stage once target is missing');
  assert.equal(await readFile(assetPath, 'utf8'), content);
  const recovered = await retryGateway.resumePackage('');
  assert.equal(recovered.state, 'restored');
  assert.deepEqual(await listMatchingStageFiles(env.stageDir, book.hash), [], 'successful recovery must leave zero leftover stage files');
  assert.equal(await readFile(assetPath, 'utf8'), content);
});

test('ghost deferredStages entry for an already-missing stagedPath never permanently blocks orphan reclamation', async (t) => {
  const env = await createEnv('reader-wave-a-ghost-deferred-');
  t.after(async () => {
    delete globalHooks.__waveAFsHooks;
    await env.cli.close();
    await rm(env.root, { recursive: true, force: true });
  });

  const content = '第一章 幽灵暂存记录防永久阻断\n提交成功后阶段文件已消失，不得因残留 deferredStages 永久拦截合法回收。';
  const book = await seedPersistedAndShelvedBook(env.cli, env.filesDir, content, 'GhostStageBook');
  const srcFile = path.join(env.root, 'ghost.txt');
  await writeFile(srcFile, content, 'utf8');
  const assets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  await assets.reconcileAbandonedStagesWithCore(async () => undefined);
  const prep = await assets.prepareSystemLocalBookInput(`file://${srcFile}`);
  assert.equal(prep.state, 'ready');
  const commit = await assets.commitLocalBookInput(prep.input);
  assert.equal(commit.created, true);
  assert.equal(existsSync(prep.input.stagedPath), false);

  // Simulate a stale releaseActiveLocalBookStage after commitLocalBookInput already moved stagedPath.
  assets.releaseActiveLocalBookStage(prep.input);
  await env.cli.request('bookshelf.remove', { sourceId: 'local', bookId: book.bookId });
  const owner = makeOwner(env.filesDir, assets, (m, p, o) => env.cli.request(m, p, o));
  await new ReaderCoreGateway(owner as never).finishBookRemoval(
    [{ sourceId: 'local', bookId: book.bookId }],
    () => true,
  );
  assert.equal(existsSync(commit.path), false, 'ghost deferredStages entry must not block verified orphan reclamation');
});

test('NEW-RECLAIM-3: finishBookRemoval verifies live reclaimability before deleting re-imported original, with non-reimported green control', async (t) => {
  const env = await createEnv('reader-wave-a-reclaim3-');
  t.after(async () => {
    delete globalHooks.__waveAFsHooks;
    await env.cli.close();
    await rm(env.root, { recursive: true, force: true });
  });

  const assets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  const contentInterleaved = '第一章 交错重导保护\n旧退架回执在同书重导上架后不得删除应用内原书。';
  const interleaved = await seedPersistedAndShelvedBook(env.cli, env.filesDir, contentInterleaved, 'InterleavedBook');
  const interleavedAsset = path.join(env.assetDir, `${interleaved.hash}.source`);
  await writeFile(interleavedAsset, contentInterleaved, 'utf8');

  // Remove -> record applied receipt -> re-import and re-add same book before finishBookRemoval executes.
  await env.cli.request('bookshelf.remove', { sourceId: 'local', bookId: interleaved.bookId });
  await seedPersistedAndShelvedBook(env.cli, env.filesDir, contentInterleaved, 'InterleavedBook');

  const owner = makeOwner(env.filesDir, assets, (m, p, o) => env.cli.request(m, p, o));
  const coreGateway = new ReaderCoreGateway(owner as never);
  await coreGateway.finishBookRemoval([{ sourceId: 'local', bookId: interleaved.bookId }], () => true);
  assert.equal(existsSync(interleavedAsset), true, 're-imported book must not be deleted by stale removal target');
  assert.equal(await readFile(interleavedAsset, 'utf8'), contentInterleaved);

  // Uncompleted verification (RPC error) must reject (preventing premature receipt settlement) AND retain file.
  const failingOwner = makeOwner(env.filesDir, assets, async (m, p, o) => {
    if (m === 'local_book.original.reclaim.verify') throw new Error('RECLAIM_VERIFY_FAILED');
    return env.cli.request(m, p, o);
  });
  await assert.rejects(
    new ReaderCoreGateway(failingOwner as never).finishBookRemoval(
      [{ sourceId: 'local', bookId: interleaved.bookId }],
      () => true,
    ),
    /LOCAL_BOOK_RECLAIM_VERIFY_UNAVAILABLE:rpc_error/,
  );
  assert.equal(existsSync(interleavedAsset), true, 'reclaim verify failure must retain local original');

  // Pending import intent file also prevents releaseLocalBookAsset from deleting the asset.
  const orphanContent = '第一章 未重导真退架绿对照\n无任何引用且即时 reclaim.verify 为真时应正常删除。';
  const orphan = await seedPersistedAndShelvedBook(env.cli, env.filesDir, orphanContent, 'TrueRemovedBook');
  const orphanAsset = path.join(env.assetDir, `${orphan.hash}.source`);
  await writeFile(orphanAsset, orphanContent, 'utf8');
  await env.cli.request('bookshelf.remove', { sourceId: 'local', bookId: orphan.bookId });

  const intentPath = path.join(env.filesDir, READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE);
  await writeFile(intentPath, JSON.stringify({
    version: 1,
    targets: [{ bookId: orphan.bookId, existedBeforeImport: false }],
  }), 'utf8');
  await coreGateway.finishBookRemoval([{ sourceId: 'local', bookId: orphan.bookId }], () => true);
  assert.equal(existsSync(orphanAsset), true, 'pending local import intent must prevent releaseLocalBookAsset unlink');
  await rm(intentPath, { force: true });

  // Green control: genuine removal without re-import or pending intent deletes orphan cleanly.
  await coreGateway.finishBookRemoval([{ sourceId: 'local', bookId: orphan.bookId }], () => true);
  assert.equal(existsSync(orphanAsset), false, 'unreferenced removed book with live reclaim.verify=true must be deleted');
});

test('D2-3.2: cold-start convergence promotes missing target, deduplicates intact target, retains truncated target, and removes true orphan', async (t) => {
  const env = await createEnv('reader-wave-a-d2-3-2-');
  let activeCli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined = env.cli;
  t.after(async () => {
    delete globalHooks.__waveAFsHooks;
    delete globalHooks.__waveAPickerUris;
    await activeCli?.close();
    await rm(env.root, { recursive: true, force: true });
  });

  // Case A: truncated durable target -> retain complete staged copy.
  const truncContent = '第一章 冷启截短保留\n冷启后完整暂存副本必须完好保留。';
  const truncBook = await seedPersistedAndShelvedBook(activeCli, env.filesDir, truncContent, 'ColdTrunc');
  const truncStage = path.join(env.stageDir, `200-1-${truncBook.hash}.source`);
  const truncDest = path.join(env.assetDir, `${truncBook.hash}.source`);
  await writeFile(truncStage, truncContent, 'utf8');
  await writeFile(truncDest, truncatedBytes(truncContent), 'utf8');

  // Case B: missing durable target -> promote complete staged copy.
  const promoteContent = '第一章 冷启缺失提升\n瞬时移动失败留下的完整暂存副本应在冷启时提升至 books。';
  const promoteBook = await seedPersistedAndShelvedBook(activeCli, env.filesDir, promoteContent, 'ColdPromote');
  const promoteStage = path.join(env.stageDir, `200-2-${promoteBook.hash}.source`);
  const promoteDest = path.join(env.assetDir, `${promoteBook.hash}.source`);
  await writeFile(promoteStage, promoteContent, 'utf8');

  // Case C: intact matching target -> deduplicate duplicate staged copy.
  const dedupContent = '第一章 冷启完整去重\n持久目标校验完整时重复暂存应在冷启时被安全清理。';
  const dedupBook = await seedPersistedAndShelvedBook(activeCli, env.filesDir, dedupContent, 'ColdDedup');
  const dedupStage = path.join(env.stageDir, `200-3-${dedupBook.hash}.source`);
  const dedupDest = path.join(env.assetDir, `${dedupBook.hash}.source`);
  await writeFile(dedupStage, dedupContent, 'utf8');
  await writeFile(dedupDest, dedupContent, 'utf8');

  // Case D: true unreferenced orphan -> remove on cold start.
  const orphanContent = '第一章 冷启真孤儿清理\n无引用且 reclaim.verify=true 的孤儿暂存应被清理。';
  const orphanHash = sha256Hex(orphanContent);
  const orphanStage = path.join(env.stageDir, `200-4-${orphanHash}.source`);
  await writeFile(orphanStage, orphanContent, 'utf8');

  await activeCli.close();
  activeCli = await createRealCoreCliRuntime({
    dataDirectory: env.dataDir,
    filesDir: env.filesDir,
    freshStorageFormat: 'library51',
    ErrorClass: ReaderCoreRequestError as never,
  });

  const coldAssets = new ReaderHostLocalBookAssets({ filesDir: env.filesDir } as never);
  await recoverPendingLocalImportFinalizes(makeHostFor(env.filesDir, coldAssets) as never, activeCli as never, () => true);

  assert.equal(existsSync(truncStage), true);
  assert.equal(await readFile(truncStage, 'utf8'), truncContent);
  assert.equal(existsSync(promoteStage), false);
  assert.equal(await readFile(promoteDest, 'utf8'), promoteContent);
  assert.equal(existsSync(dedupStage), false);
  assert.equal(await readFile(dedupDest, 'utf8'), dedupContent);
  assert.equal(existsSync(orphanStage), false);
});
