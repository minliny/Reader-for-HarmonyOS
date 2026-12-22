import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_ARKDATA_STUB,
  STRICT_HILOG_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.ArkData': STRICT_ARKDATA_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
  },
});

const { LocalBookImportGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalBookImportGateway.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

const novel = Buffer.from('第一章 开始\n星光慢慢落在安静的河面，船只沿着旧水道前进。', 'utf8');
// Reader-Core e3edcc208851c4139fc76fbeff5dd094879e377b, crates/reader-local-book/tests/fixtures/epub/sample.epub.
// SHA-256: 9a08bcfcabc2855fadeff554e427e439ba60f6b6612ec3fea6b18766c2b91a8e.
const epubFixture = new URL('./fixtures/local-import.epub', import.meta.url);
const importSteps = ['import.parse', 'import.persist', 'bookshelf.add', 'import.finalize'];
const rematerializeSteps = ['bookshelf.get', 'import.parse', 'bookshelf.get', 'import.persist', 'import.finalize'];

type BookInput = { bookId: string; fileName: string; stagedPath: string; assetKind: 'source' };
type Core = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;

function bookIdFor(bytes: Uint8Array): string {
  return 'local:' + createHash('sha256').update(bytes).digest('hex');
}

async function createRig(t: TestContext, options: {
  beforeParse?: () => Promise<void>;
  loseShelfAck?: boolean;
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'reader-rematerialization-'));
  const dataDirectory = join(root, 'core');
  const assetDir = join(root, 'reader-import', 'books');
  const stageDir = join(root, 'reader-import', 'staging');
  let cli: Core | undefined;
  t.after(async () => {
    await cli?.close();
    await rm(root, { recursive: true, force: true });
  });
  await Promise.all([mkdir(assetDir, { recursive: true }), mkdir(stageDir, { recursive: true })]);
  cli = await createRealCoreCliRuntime({ dataDirectory, ErrorClass: ReaderCoreRequestError });
  const calls: Array<{ method: string; params: JsonObject }> = [];
  const commits: string[] = [];
  const shelfAdds: JsonObject[] = [];
  const parseErrors: unknown[] = [];
  const finalizes: Array<{ shelfAckDelivered: boolean; finalized: unknown }> = [];
  let shelfAckDelivered = false;
  let stagedCount = 0;
  const sourcePath = (bookId: string) => join(assetDir, bookId.replace(/^local:/, '') + '.source');
  const runtime = {
    currentLibraryActivationChecker: () => () => true,
    admitsDirectoryState: () => true,
    trackLibraryOperation<T>(task: Promise<T>) { return task; },
    localBooks: {
      async retainedLocalBookSourcePath(bookId: string) {
        const path = sourcePath(bookId);
        try {
          return (await stat(path)).isFile() ? path : undefined;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw error;
        }
      },
      async commitLocalBookInput(input: BookInput) {
        const path = sourcePath(input.bookId);
        await rename(input.stagedPath, path);
        commits.push(path);
        return { bookId: input.bookId, assetKind: input.assetKind, path, created: true };
      },
      async discardLocalBookInput(input: BookInput) {
        await rm(input.stagedPath, { force: true });
      },
      async rollbackLocalBookAsset(input: { path: string }) {
        await rm(input.path, { force: true });
      },
    },
    async request(method: string, params: JsonObject) {
      calls.push({ method, params });
      const shelfAckBeforeRequest = shelfAckDelivered;
      if (method === 'import.parse') await options.beforeParse?.();
      try {
        assert.ok(cli);
        const response = await cli.request(method, params);
        if (method === 'bookshelf.add') {
          shelfAdds.push(response.data);
          if (options.loseShelfAck === true) throw new Error('simulated shelf-add transport timeout');
          shelfAckDelivered = true;
        } else if (method === 'import.finalize') {
          finalizes.push({ shelfAckDelivered: shelfAckBeforeRequest, finalized: (response.data.data as JsonObject).finalized });
        }
        return response;
      } catch (error) {
        if (method === 'import.parse') parseErrors.push(error);
        throw error;
      }
    },
  };
  return {
    cli, calls, commits, shelfAdds, parseErrors, finalizes, sourcePath,
    methods: () => calls.map(call => call.method),
    gateway: new LocalBookImportGateway(runtime as never),
    async stage(bytes: Uint8Array, fileName: string, bookId = bookIdFor(bytes)) {
      const stagedPath = join(stageDir, String(++stagedCount) + '.source');
      await writeFile(stagedPath, bytes);
      return { state: 'ready', input: { bookId, fileName, stagedPath, assetKind: 'source' } } as const;
    },
    async reopen() {
      assert.ok(cli);
      const previousPid = cli.sessionPid;
      await cli.close();
      cli = await createRealCoreCliRuntime({ dataDirectory, ErrorClass: ReaderCoreRequestError });
      assert.notEqual(cli.sessionPid, previousPid);
      return cli;
    },
  };
}

async function putOnShelf(cli: Core, bookId: string, title: string) {
  await cli.request('bookshelf.add', { sourceId: 'local', bookId, title, author: 'Author' });
}

async function materialize(cli: Core, input: BookInput) {
  const { data: parsed } = await cli.request('import.parse', {
    kind: 'localBook', input: { bookId: input.bookId, fileName: input.fileName, filePath: input.stagedPath },
  });
  const { data: stored } = await cli.request('import.persist', { transactionId: 'seed-' + input.bookId, parsed });
  const { data: finished } = await cli.request('import.finalize', { rollbackToken: stored.rollbackToken });
  assert.equal((finished.data as JsonObject).finalized, true);
}

async function assertReadable(cli: Core, bookId: string) {
  const { data } = await cli.request('local_book.toc', { bookId });
  assert.equal(data.bookId, bookId);
  assert.ok(Array.isArray(data.toc) && data.toc.length > 0);
}

test('rematerializeRetainedLocalBook deduplicates concurrent calls, runs parse/persist/finalize without upsertBook, and preserves .source', async (t) => {
  const enteredParse = Promise.withResolvers<void>();
  const allowParse = Promise.withResolvers<void>();
  let recovery: Promise<boolean> | undefined;
  t.after(async () => { allowParse.resolve(); await recovery; });
  const rig = await createRig(t, { beforeParse: () => { enteredParse.resolve(); return allowParse.promise; } });
  const bookId = bookIdFor(novel);
  await putOnShelf(rig.cli, bookId, 'ReaderFramework');
  await assert.rejects(rig.cli.request('local_book.toc', { bookId }), /local book is not materialized/);
  await writeFile(rig.sourcePath(bookId), novel);

  const p1 = rig.gateway.rematerializeRetainedLocalBook(bookId, 'ReaderFramework');
  recovery = p1;
  await Promise.race([enteredParse.promise, p1.then(() => assert.fail('recovery finished before reaching import.parse'))]);
  const p2 = rig.gateway.rematerializeRetainedLocalBook(bookId, 'ReaderFramework');
  assert.strictEqual(p2, p1);
  allowParse.resolve();
  assert.deepEqual(await Promise.all([p1, p2]), [true, true]);

  assert.deepEqual(rig.methods(), rematerializeSteps);
  assert.deepEqual(rig.finalizes, [{ shelfAckDelivered: false, finalized: true }]);
  const parseCall = rig.calls.find(call => call.method === 'import.parse');
  assert.ok(parseCall);
  assert.equal((parseCall.params.input as JsonObject).fileName, 'ReaderFramework.txt');
  assert.deepEqual(await readFile(rig.sourcePath(bookId)), novel);
  await assertReadable(rig.cli, bookId);
});

test('preserveExisting fast-paths readable books but repairs unmaterialized books', async (t) => {
  const healthy = await createRig(t);
  const readableInput = await healthy.stage(novel, 'Novel.txt');
  const bookId = readableInput.input.bookId;
  await materialize(healthy.cli, readableInput.input);
  await putOnShelf(healthy.cli, bookId, 'Novel');
  await assertReadable(healthy.cli, bookId);
  const healthyResult = await healthy.gateway.importPreparedSelections([readableInput], undefined, true);
  assert.equal(healthyResult.imported, 1, JSON.stringify(healthyResult.items));
  assert.equal(healthyResult.items[0].disposition, 'existing');
  assert.equal(healthy.commits.length, 1);
  assert.equal(healthy.methods().some(method => method === 'import.parse' || method === 'import.persist'), false);

  const unadopted = await createRig(t);
  const staged = await unadopted.stage(novel, 'Novel.txt');
  await putOnShelf(unadopted.cli, bookId, 'Novel');
  await assert.rejects(unadopted.cli.request('local_book.toc', { bookId }), /local book is not materialized/);
  const repairedResult = await unadopted.gateway.importPreparedSelections([staged], undefined, true);
  assert.equal(repairedResult.imported, 1, JSON.stringify(repairedResult.items));
  assert.equal(unadopted.commits.length, 1);
  assert.deepEqual(unadopted.methods(), ['bookshelf.get', 'local_book.toc', ...importSteps]);
  assert.deepEqual(unadopted.finalizes, [{ shelfAckDelivered: true, finalized: true }]);
  await assertReadable(unadopted.cli, bookId);
});

test('rematerializeRetainedLocalBook records migration failure copy separately and clears it on next retry', async (t) => {
  const rig = await createRig(t);
  // Legacy IDs predate content addresses, so a changed original reaches Core's position migration gate.
  const bookId = 'book-migr-1';
  const oldInput = await rig.stage(novel, 'Novel.txt', bookId);
  await materialize(rig.cli, oldInput.input);
  await putOnShelf(rig.cli, bookId, 'Novel');
  const position = { sourceId: 'local', bookId, chapterIndex: 0, chapterOffset: 3, chapterProgress: 0.15 };
  const { data: chapter } = await rig.cli.request('local_book.chapter.content', { bookId, chapterIndex: 0 });
  await rig.cli.request('reading.progress.update', {
    ...position, expectedBodyVersion: chapter.bodyVersion, expectedProcessingVersion: chapter.processingVersion,
  });
  const bookmark = { bookName: 'Novel', bookAuthor: 'Author', chapterIndex: 0, chapterPos: 3,
    chapterName: '开始', bookText: '星光慢慢落在安静的河面', content: '保存的书签' };
  await rig.cli.request('bookmark.create', {
    ...bookmark,
    positionScope: { sourceId: 'local', bookId, chapterIndex: 0,
      bodyVersion: chapter.bodyVersion, processingVersion: chapter.processingVersion },
  });
  const { data: previousProgress } = await rig.cli.request('reading.progress.get', { sourceId: 'local', bookId });
  const { data: previousMarks } = await rig.cli.request('bookmark.list', {});
  assert.equal(previousProgress.found, true);
  assert.equal((previousProgress.progress as JsonObject).chapterOffset, position.chapterOffset);
  assert.deepEqual((previousMarks.bookmarks as JsonObject[]).map(mark => mark.content), [bookmark.content]);
  const changedOriginal = '第一章 新的旅程\n古城门外铺满秋叶，商贩开始整理一日的行囊。';
  await writeFile(rig.sourcePath(bookId), changedOriginal, 'utf8');

  assert.equal(await rig.gateway.rematerializeRetainedLocalBook(bookId, 'Novel'), false);
  assert.deepEqual(rig.methods(), ['bookshelf.get', 'import.parse']);
  assert.equal(rig.parseErrors.length, 1);
  const [error] = rig.parseErrors;
  assert.ok(error instanceof ReaderCoreRequestError, String(error));
  assert.equal(error.event.error.details?.requiresPositionMigration, true);
  assert.match(LocalBookImportGateway.rematerializeFailureMessage(bookId), /已保留原有阅读进度与书签/);
  assert.match(LocalBookImportGateway.rematerializeFailureMessage('book-missing-other'), /原文件缺失/);
  assert.deepEqual((await rig.cli.request('reading.progress.get', { sourceId: 'local', bookId })).data, previousProgress);
  assert.deepEqual((await rig.cli.request('bookmark.list', {})).data, previousMarks);

  const missing = await createRig(t);
  assert.equal(await missing.gateway.rematerializeRetainedLocalBook(bookId, 'Novel'), false);
  assert.match(LocalBookImportGateway.rematerializeFailureMessage(bookId), /原文件缺失/);
  assert.deepEqual(missing.methods(), []);
  assert.equal(await readFile(rig.sourcePath(bookId), 'utf8'), changedOriginal);
});

test('TXT and EPUB imports publish the acknowledged shelf add before finalizing retained content', async (t) => {
  const epub = await readFile(epubFixture);
  for (const [fileName, bytes] of [['Novel.txt', novel], ['Novel.epub', epub]] as const) {
    const rig = await createRig(t);
    const selection = await rig.stage(bytes, fileName);
    const { bookId } = selection.input;
    const result = await rig.gateway.importPreparedSelections([selection]);
    assert.equal(result.imported, 1, JSON.stringify(result.items));
    assert.equal(result.items[0].disposition, 'created');
    assert.equal(rig.commits.length, 1);
    assert.deepEqual(rig.methods(), importSteps);
    assert.deepEqual(rig.finalizes, [{ shelfAckDelivered: true, finalized: true }]);
    assert.equal((rig.calls[0].params.input as JsonObject).fileName, fileName);
    assert.deepEqual(await readFile(rig.sourcePath(bookId)), bytes);
    assert.equal(await rig.gateway.hasBookOnShelf(bookId), true);
    await assertReadable(rig.cli, bookId);
  }
});

test('lost shelf-add transport leaves the staged EPUB for exact recovery and never rolls it back', async (t) => {
  const epub = await readFile(epubFixture);
  const rig = await createRig(t, { loseShelfAck: true });
  const selection = await rig.stage(epub, 'Novel.epub');
  const { bookId } = selection.input;
  const result = await rig.gateway.importPreparedSelections([selection]);
  assert.equal(result.failed, 1);
  assert.equal(result.items[0].failure?.code, 'recoveryPending');
  assert.equal(rig.commits.length, 1);
  assert.deepEqual(rig.methods(), ['import.parse', 'import.persist', 'bookshelf.add']);
  assert.equal(rig.shelfAdds.length, 1);
  assert.equal(rig.shelfAdds[0].bookId, bookId);
  assert.equal(rig.shelfAdds[0].created, true);
  assert.deepEqual(await readFile(rig.sourcePath(bookId)), epub);

  const coldCli = await rig.reopen();
  assert.equal(await rig.gateway.reconcilePendingImport([{ bookId, existedBeforeImport: false }]), 'confirmed');
  await assertReadable(coldCli, bookId);
  assert.deepEqual(await readFile(rig.sourcePath(bookId)), epub);
});

test('rematerializeRetainedLocalBook isolates in-flight promises by runtimeOwner', async (t) => {
  const enteredParse = Promise.withResolvers<void>();
  const allowParse = Promise.withResolvers<void>();
  let recovery: Promise<boolean> | undefined;
  t.after(async () => { allowParse.resolve(); await recovery; });
  const first = await createRig(t, { beforeParse: () => { enteredParse.resolve(); return allowParse.promise; } });
  const second = await createRig(t);
  const bookId = bookIdFor(novel);
  await Promise.all([
    putOnShelf(first.cli, bookId, 'BookA'),
    putOnShelf(second.cli, bookId, 'BookB'),
    writeFile(first.sourcePath(bookId), novel),
    writeFile(second.sourcePath(bookId), novel),
  ]);
  const firstPromise = first.gateway.rematerializeRetainedLocalBook(bookId, 'BookA');
  recovery = firstPromise;
  await Promise.race([enteredParse.promise, firstPromise.then(() => assert.fail('first owner did not reach import.parse'))]);
  const secondPromise = second.gateway.rematerializeRetainedLocalBook(bookId, 'BookB');
  assert.notStrictEqual(secondPromise, firstPromise);
  assert.equal(await secondPromise, true);
  assert.deepEqual(second.methods(), rematerializeSteps);
  assert.deepEqual(second.finalizes, [{ shelfAckDelivered: false, finalized: true }]);
  await assertReadable(second.cli, bookId);
  allowParse.resolve();
  assert.equal(await firstPromise, true);
  assert.deepEqual(first.methods(), rematerializeSteps);
  assert.deepEqual(first.finalizes, [{ shelfAckDelivered: false, finalized: true }]);
  await assertReadable(first.cli, bookId);
});
