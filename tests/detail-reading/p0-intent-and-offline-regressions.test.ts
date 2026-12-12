import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import type { MangaSwitchCommitParams, MangaSwitchProposal } from '../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts';
import type { MangaFirstImageReceipt, MangaProgressToken } from '../../entry/src/main/ets/common/MangaContracts.ts';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { applyMangaSnapshot, mangaManifest, mangaSourceVersion } from '../helpers/manga-core-fixture.ts';
import { createRealCoreCliRuntime, type RealCoreCliRuntimeOptions } from '../helpers/real-core-cli-runtime.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type MockFsState = {
  atomicFailCount: number;
};

const fsMock: MockFsState = {
  atomicFailCount: 0,
};

(globalThis as Record<string, unknown>)['__p0RegressionsFsHooks'] = {
  beforeAtomicWrite() {
    if (fsMock.atomicFailCount > 0) {
      fsMock.atomicFailCount -= 1;
      throw new Error('DISK_WRITE_FAILED');
    }
  },
};

const portModules = new Map<string, string>([
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['@ohos.hilog', STRICT_HILOG_STUB],
  ['@ohos.url', STRICT_OHOS_URL_STUB],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'sequence', emptyEncodeReturnsUndefined: true })],
  ['@ohos.security.cryptoFramework', STRICT_SHA256_CRYPTO_STUB],
  ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__p0RegressionsFsHooks', rejectEmptyAtomicWrite: true })],
]);

const hooks = registerStrictHarmonyHooks({
  specifiers: portModules,
  suffixes: {
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
  },
});

const { drainLegacyReadingProgress } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyProgressDrain.ts');
const { MangaSwitchOperations: MangaSourceSwitchIntents, MangaSwitchRecoveryError } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
const { registerRuntimeRequestPort } = await import('../../entry/src/main/ets/app/ReaderRuntimePort.ts');
const { ReadingOfflineGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { ReadingEntryPreparation } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
const { ReadingPositionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts');
const { ReadingSessionProgressOwner } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
const { ReaderRuntimeDirectExecutor } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeDirectRequest.ts');
hooks.deregister();

function makeCheckpoint(sequence: number, chapterIndex: number) {
  return {
    sourceId: 'src-a',
    bookId: 'book-a',
    sequence,
    active: {
      sequence,
      title: `Chapter ${chapterIndex + 1}`,
      anchor: { chapterIndex, chapterOffset: 10, chapterProgress: 0.25 },
      layout: { viewportWidth: 360, viewportHeight: 780, fontScale: 1 },
      writeDispatched: false,
    },
  };
}

async function openCore(t: TestContext, options: Omit<RealCoreCliRuntimeOptions, 'dataDirectory' | 'filesDir'> = {}) {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-p0-durability-'));
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    await cli?.close();
    await rm(filesDir, { recursive: true, force: true });
  });
  cli = await createRealCoreCliRuntime({ ...options, dataDirectory: join(filesDir, 'core'), filesDir });
  return cli;
}

type Core = Awaited<ReturnType<typeof openCore>>;

async function createLegacyRuntime(t: TestContext, chapterCount: number) {
  const updates: JsonObject[] = [];
  const cli = await openCore(t);
  const runtime = {
    ...cli,
    request(method: string, params: JsonObject = {}, options?: Parameters<Core['request']>[2]) {
      if (method !== 'reading.progress.get' && method !== 'reading.progress.operation.query') {
        assert.equal(method, 'reading.progress.update');
        assert.ok(typeof params.operationId === 'string' && params.operationId.startsWith('legacy-journal:'));
        updates.push(params);
      }
      return cli.request(method, params, options);
    },
  };
  const book = { sourceId: 'src-a', bookId: 'book-a', title: 'Novel', author: '' };
  await importDownloadSource(cli, book.sourceId);
  await installDownloadCatalog(cli, book, chapterCount);
  return { cli, runtime, updates, book };
}

test('P0-2a: a legacy file retirement failure preserves the checkpoint and rechecks Core on retry', async (t) => {
  const { cli, runtime, updates, book } = await createLegacyRuntime(t, 1);
  const original = JSON.stringify({ version: 1, records: [makeCheckpoint(1, 0)] });
  let raw: string | undefined = original;
  let removalAttempts = 0;
  const storage = {
    async read() { return raw; },
    async remove() {
      removalAttempts += 1;
      if (removalAttempts === 1) throw new Error('ENOSPC');
      raw = undefined;
    },
    async quarantine() { assert.fail('valid checkpoint'); },
  };
  await assert.rejects(drainLegacyReadingProgress(runtime as never, storage, () => true), /ENOSPC/);
  assert.equal(raw, original);
  assert.equal(updates.length, 1);
  const { data } = await cli.request('reading.progress.operation.query', {
    sourceId: book.sourceId, bookId: book.bookId, operationId: updates[0].operationId,
  });
  assert.equal(data.status, 'committed');
  assert.equal((data.receipt as JsonObject).operationId, updates[0].operationId);
  await drainLegacyReadingProgress(runtime as never, storage, () => true);
  assert.equal(raw, undefined);
  assert.equal(updates.length, 1, 'the Core receipt satisfies the retried checkpoint');
  assert.equal(removalAttempts, 2);
});

function firstImage(manifest: ReturnType<typeof mangaManifest>): MangaFirstImageReceipt {
  const { chapter, manifestVersion, sourceRuleVersion, decodeRevision, pages: [page] } = manifest;
  return {
    chapter, chapterIndex: 0, manifestVersion, sourceRuleVersion, decodeRevision,
    pageId: page.pageId, resourceRef: page.resourceRef, imageRevision: 'img-1', width: 800, height: 1200,
  };
}

async function seedMangaSwitches(cli: Core, bookPairs: Array<[string, string]>) {
  await importDownloadSource(cli, 'src-from', 2);
  await importDownloadSource(cli, 'src-to', 2);
  const fromVersion = await mangaSourceVersion(cli, 'src-from');
  const toVersion = await mangaSourceVersion(cli, 'src-to');
  const pairs = [];
  for (const [fromBookId, targetBookId] of bookPairs) {
    const from = { sourceId: 'src-from', bookId: fromBookId, title: `Comic ${fromBookId}`, author: 'Author' };
    const to = { ...from, sourceId: 'src-to', bookId: targetBookId };
    await installDownloadCatalog(cli, from, 1);
    await installDownloadCatalog(cli, to, 1);
    pairs.push({
      from, to,
      fromManifest: mangaManifest({ sourceId: from.sourceId, bookId: from.bookId, chapterId: downloadChapterUrl(fromBookId, 0) }, 'from-v1', fromVersion),
      toManifest: mangaManifest({ sourceId: to.sourceId, bookId: to.bookId, chapterId: downloadChapterUrl(targetBookId, 0) }, 'to-v1', toVersion),
    });
  }
  const manifests = pairs.flatMap(({ fromManifest, toManifest }) => [fromManifest, toManifest]);
  await applyMangaSnapshot(cli, manifests, manifests.map(({ chapter, manifestVersion }) => ({ chapter, manifestVersion })),
    pairs.map(({ from, fromManifest }, index) => ({
      book: { ...from, addedAt: index + 1 }, firstImage: firstImage(fromManifest) as unknown as JsonObject,
    })));

  const progress = async ({ sourceId, bookId }: { sourceId: string; bookId: string }) => {
    const { data } = await cli.request('reading.progress.get', { sourceId, bookId, kind: 'manga' });
    return data.token as unknown as MangaProgressToken;
  };
  const proposals: MangaSwitchProposal[] = [];
  for (const { from, to, toManifest } of pairs) {
    proposals.push({
      fromSourceId: from.sourceId, fromBookId: from.bookId,
      expectedFrom: await progress(from), expectedTarget: await progress(to),
      firstImage: firstImage(toManifest), targetPageOrdinal: 0, chapterTitle: '第1话', mapping: 'approximate',
    });
  }
  return proposals;
}

test('P0-2b: a cancelled switch leaves Core untouched and live switching bypasses the retired journal', async (t) => {
  const commitCalls: JsonObject[] = [];
  let receipt: JsonObject | undefined;
  const cli = await openCore(t, {
    beforeDispatch(method, params) {
      if (method === 'manga.sourceSwitch.commit.v2') commitCalls.push(structuredClone(params));
    },
    onResult(method, _params, event) {
      if (method === 'manga.sourceSwitch.commit.v2') receipt = event.data;
    },
  });
  const runtime = {
    ...cli,
    async start() { return true; },
    request(method: string, params: JsonObject = {}, options?: Parameters<Core['request']>[2]) {
      assert.ok(method === 'manga.sourceSwitch.operation.query.v1' || method === 'manga.sourceSwitch.commit.v2',
        `unexpected request ${method}`);
      return cli.request(method, params, options);
    },
  };
  registerRuntimeRequestPort(() => runtime as never, candidate => candidate === runtime);
  t.after(() => { fsMock.atomicFailCount = 0; });
  const [first, second, prepared, unrelated] = await seedMangaSwitches(cli, [
    ['book-1', 'target-1'], ['book-2', 'target-2'], ['recover', 'target-3'], ['unrelated', 'other'],
  ]);
  const intents = new MangaSourceSwitchIntents(runtime as never);

  fsMock.atomicFailCount = 1;
  await assert.rejects(
    () => intents.commit(first, () => false),
    (err: unknown) => err instanceof BookRequestNotDispatchedError && err.message === 'MANGA_SWITCH_CANCELLED',
  );
  assert.equal(commitCalls.length, 0);
  assert.equal((await cli.request('manga.sourceSwitch.operation.query.v1')).data.head, null);

  await intents.commit(first, () => true);
  await intents.commit(second, () => true);
  assert.equal(commitCalls.length, 2);
  assert.equal(fsMock.atomicFailCount, 1, 'live commits never attempt a Host intent write');
  fsMock.atomicFailCount = 0;
  const file = join(cli.getUIAbilityContext().filesDir, 'reader-manga-source-switch-intent-v1.json');
  const activation = await cli.readLibraryBackupIdentity();
  assert.ok(activation);
  const { chapterTitle: _chapterTitle, mapping: _mapping, ...proposal } = prepared;
  const payload: MangaSwitchCommitParams = { ...proposal, acceptApproximate: true };
  const operationId = '11111111-2222-4333-8444-000000000003/3';
  const original = { version: 1, ...activation, operationId, sequence: 3, phase: 'prepared', params: payload };
  await writeFile(file, JSON.stringify([original]), 'utf8');
  const restarted = new MangaSourceSwitchIntents(runtime as never);
  assert.equal((await restarted.inspectMangaRecovery())[0].fact, 'unknown');
  assert.equal(commitCalls.length, 2);
  assert.equal((await restarted.retryMangaRecovery(operationId))?.fact, 'confirmed');
  const expected = { ...payload, operationId, sequence: 3 };
  assert.deepEqual(commitCalls.at(-1), expected);
  assert.equal(commitCalls.length, 3);
  const { data } = await cli.request('manga.sourceSwitch.operation.query.v1', {
    operationId, expected: expected as unknown as JsonObject,
  });
  assert.deepEqual(data.receipt, receipt);
  assert.equal(await restarted.retryMangaRecovery(operationId), undefined);
  await restarted.commit(unrelated, () => true);
  assert.equal(commitCalls.length, 4);
});

test('a null exact manga receipt leaves a dispatched switch unresolved until Core confirms it', async t => {
  const cli = await openCore(t);
  const [proposal] = await seedMangaSwitches(cli, [['book', 'target']]);
  let sent: JsonObject | undefined;
  const runtime = {
    ...cli,
    async request(method: string, params: JsonObject, options?: { onDispatch?: () => void }) {
      if (method === 'manga.sourceSwitch.commit.v2') {
        options?.onDispatch?.();
        sent = params;
        throw new Error('switch reply interrupted');
      }
      return cli.request(method, params);
    },
  };
  registerRuntimeRequestPort(() => runtime as never, candidate => candidate === runtime);
  const operations = new MangaSourceSwitchIntents(runtime as never);
  const error = await operations.commit(proposal, () => true).catch((error: unknown) => error);
  assert.ok(error instanceof MangaSwitchRecoveryError && error.reconcile !== undefined);
  assert.ok(sent);
  const retry = error.reconcile;
  await assert.rejects(retry, /尚未取得 Core 回执/);
  await cli.request('manga.sourceSwitch.commit.v2', sent);
  assert.equal(await retry(), true);
});

test('P0-4: selected download keeps its confirmed text body when inline images fail and reads no whole-book projection', async (t) => {
  const identity = { sourceId: 'src-text', bookId: 'book-text' };
  const book = { ...identity, title: '测试书籍', author: '作者' };
  const entry = { index: 0, title: 'Chapter 0', url: downloadChapterUrl(identity.bookId, 0), navigable: true, variables: [] };
  const reportedOutcomes: Array<{ outcome: unknown; errorCode: unknown }> = [];
  const receipts: JsonObject[] = [];
  const images: string[] = [];
  let bookStatusCalls = 0;
  let imagePrefetchShouldFail = true;
  const cli = await openCore(t, {
    beforeDispatch(method, params) {
      if (method === 'cache.book.status') bookStatusCalls += 1;
      if (method === 'cache.chapter.materialization.report') {
        reportedOutcomes.push({ outcome: params.outcome, errorCode: params.errorCode });
      }
    },
    onResult(method, _params, event) {
      if (method === 'cache.chapter.materialization.report') receipts.push(event.data);
    },
  });
  const baseUrl = 'https://example.test/src-text';
  await cli.request('source.import', {
    sourceId: identity.sourceId, baseUrl,
    bookSource: {
      bookSourceName: 'Text with inline images', bookSourceUrl: baseUrl, bookSourceType: 0,
      ruleToc: { chapterList: 'ol li', chapterName: 'a@text', chapterUrl: 'a@href' },
      ruleContent: { content: 'article@html' },
    },
  });
  await installDownloadCatalog(cli, book, 1);
  const imageUrl = 'https://example.test/img/0.png';
  const body = '这是一段足够长的正常小说正文内容用于通过正文准入分类检查。'.repeat(6);
  const request = { ...identity, chapterIndex: 0, chapterTitle: entry.title, chapterUrl: entry.url };
  const { data: seeded } = await cli.request('chapter.content', {
    ...request, chapterResponse: `<article>${body}<img src="${imageUrl}"></article>`,
  });
  assert.equal(seeded.content, `${body}\n\n\uFFFC`);
  assert.equal((seeded.blocks as JsonObject[]).find(block => block.kind === 'image')?.source, imageUrl);
  const session = {
    identity, book, contentKind: 'text', acquisitionMode: 'online',
    sourceVersion: await mangaSourceVersion(cli, identity.sourceId), detailUrl: 'https://example.test/book-text',
    hostRequirements: [], continuationVariables: [], entries: [entry],
  };
  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    request(method: string, params: JsonObject = {}, options?: Parameters<Core['request']>[2]) {
      assert.ok(['cache.book.prefetch', 'chapter.content', 'cache.chapter.materialization.report', 'cache.book.status'].includes(method),
        `unexpected request ${method}`);
      return cli.request(method, params, options);
    },
  }, {
    imageResources: {
      prefetchReadingImage: async (resource: { imageUrl: string }) => {
        images.push(resource.imageUrl);
        if (imagePrefetchShouldFail) throw new Error('HTTP status 504 network timeout');
      },
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => !imagePrefetchShouldFail,
    },
  });
  const gateway = new ReadingOfflineGateway(runtime as never);

  const failedResult = await gateway.prefetchSelectedChapter(session as never, 0, () => true);
  assert.deepEqual(reportedOutcomes, [{ outcome: 'failed', errorCode: 'host_materialization_failed' }]);
  assert.equal(failedResult.failedChapters, 1);
  assert.equal(failedResult.completedChapters, 0);
  assert.equal(failedResult.entries[0].downloadState, 'cached');
  assert.equal(failedResult.firstFailure?.chapterIndex, 0);
  assert.equal(bookStatusCalls, 0);
  assert.equal(receipts[0].state, 'failed');
  assert.equal(receipts[0].retainedCachedBody, true);
  assert.equal((await cli.request('chapter.content', request)).data.content, seeded.content);

  imagePrefetchShouldFail = false;
  reportedOutcomes.length = 0;
  bookStatusCalls = 0;
  const okResult = await gateway.prefetchSelectedChapter(session as never, 0, () => true);
  assert.deepEqual(reportedOutcomes, [{ outcome: 'completed', errorCode: undefined }]);
  assert.equal(okResult.failedChapters, 0);
  assert.equal(okResult.completedChapters, 1);
  assert.equal(okResult.entries[0].downloadState, 'completed');
  assert.equal(bookStatusCalls, 0);
  assert.equal(receipts[1].state, 'completed');
  assert.equal(receipts[1].retainedCachedBody, true);
  assert.deepEqual(images, [imageUrl, imageUrl]);
});

test('legacy drain isolates duplicate and malformed books and preserves their original evidence', async (t) => {
  const { cli, runtime, updates, book } = await createLegacyRuntime(t, 3);
  const good = makeCheckpoint(4, 2);
  const duplicate = { ...makeCheckpoint(3, 3), bookId: 'duplicate' };
  const malformed = { ...makeCheckpoint(0, 4), bookId: 'invalid' };
  const activeDocument = JSON.stringify({ version: 1, records: [duplicate, good, malformed, duplicate] });
  let raw: string | undefined = activeDocument;
  const archived: string[] = [];
  const storage = {
    async read() { return raw; },
    async remove() { assert.fail('malformed records must be preserved'); },
    async quarantine() {
      assert.equal(updates.length, 1, 'settle valid checkpoints before retiring the source file');
      assert.ok(raw !== undefined);
      archived.push(raw);
      raw = undefined;
    },
  };
  await drainLegacyReadingProgress(runtime as never, storage, () => true);
  assert.deepEqual(updates.map((params) => [params.sourceId, params.bookId, params.chapterIndex]), [['src-a', 'book-a', 2]]);
  assert.deepEqual(archived, [activeDocument]);
  const { data } = await cli.request('reading.progress.get', { sourceId: book.sourceId, bookId: book.bookId });
  assert.equal((data.progress as JsonObject).chapterIndex, 2);
  await drainLegacyReadingProgress(runtime as never, storage, () => true);
  assert.equal(raw, undefined);
  assert.equal(updates.length, 1);
});

test('ReaderRuntimeDirectExecutor + ReadingSessionProgressOwner complete source-switch transactionId writes across foreground, retry, tail, handoff, and external mutation rejection', async (t) => {
  let epochAdvances = 0;
  let retireCalls = 0;
  let wakeCalls = 0;
  let notifications = 0;
  let preparations!: InstanceType<typeof ReadingEntryPreparation>;
  let coreHandler: Core['request'];
  const executor = new ReaderRuntimeDirectExecutor({
    host: { registerSourceCheck: () => () => {} } as never,
    images: {
      retireInvalidDisplaySessions: () => { retireCalls += 1; },
      closeMangaPreparation: async () => {},
      waitForIdle: async () => {},
      storage: { withMangaStorageRestore: async (fn: () => Promise<unknown>) => fn() },
    } as never,
    mangaProbes: { beginRequest: () => undefined } as never,
    start: async () => {},
    currentRuntime: () => ({
      request: (method: string, params: JsonObject) => coreHandler(method, params),
    }) as never,
    isReady: (_method: string, _params: JsonObject) => true,
    readingEntryPreparations: () => preparations,
    waitForDownloadStorageIdle: async () => {},
    closeMangaPreparation: async () => {},
    advancePreparationIntentEpoch: () => { epochAdvances += 1; },
    wakeReadingPreparations: () => { wakeCalls += 1; },
    notifySourceManagementChanged: () => {},
  });

  let lane: Promise<void> = Promise.resolve();
  const serialize = (op: () => Promise<void>): Promise<void> => {
    const run = lane.then(op);
    lane = run.then(() => {}, () => {});
    return run;
  };
  const runtime = {
    request: (method: string, params: Record<string, unknown>, opts: Record<string, unknown>) =>
      executor.execute(method, params as never, opts as never),
    readingEntryPreparations: () => preparations,
    supportsCoreCapability: (cap: string) => cap === 'reading.progress.compareAndSet.v1',
    bookAcquisitions: () => ({
      backgroundReadingProgressConfirmed: () => { notifications += 1; },
    }),
    background: {
      drainLegacyReadingProgress: async () => undefined,
      getReadingRecordGateway: () => ({ currentDeviceId: async () => 'device' }),
    },
  } as never;
  preparations = new ReadingEntryPreparation(runtime, true);

  const positions = new ReadingPositionGateway(runtime);
  const identity = { sourceId: 'switch-target', bookId: 'novel' };
  async function pendingTextSwitch() {
    const cli = await openCore(t);
    const from = { sourceId: 'switch-origin', bookId: 'older-novel', title: 'Novel' };
    await importDownloadSource(cli, identity.sourceId);
    await installDownloadCatalog(cli, { ...identity, title: 'Novel', author: '' }, 1);
    await cli.request('bookshelf.add', { ...from, author: '' });
    const { data } = await cli.request('source.switch.commit', {
      from: { sourceId: from.sourceId, bookId: from.bookId },
      target: { ...identity, title: from.title },
      newToc: [{ chapterId: 'ch-0', chapterTitle: 'Chapter 0', chapterUrl: downloadChapterUrl(identity.bookId, 0), order: 0 }],
      currentChapterIndex: 0, currentChapterTitle: 'Chapter 0', updatedAt: 1,
    });
    assert.equal(typeof data.transactionId, 'string');
    const transactionId = data.transactionId as string;
    await cli.request('chapter.content', {
      ...identity, chapterIndex: 0, chapterTitle: 'Chapter 0', chapterUrl: downloadChapterUrl(identity.bookId, 0),
      chapterResponse: '<article>Chapter body for durable reading progress</article>',
    });
    const observed = await cli.request('reading.progress.get', identity);
    assert.equal(typeof observed.data.progressRevision, 'string');
    return { cli, transactionId, baseline: observed.data.progressRevision };
  }
  const anchor1 = { chapterIndex: 0, chapterOffset: 10, chapterProgress: 0.1, locationRevision: 'loc-1' };
  const anchor2 = { chapterIndex: 0, chapterOffset: 20, chapterProgress: 0.2, locationRevision: 'loc-2' };
  const layout = { viewportWidth: 360, viewportHeight: 780, fontScale: 1 };

  const sourceSwitchAccess = (transactionId: string) => ({
    async receiptIsCurrent(receipt: { progressRevision?: string }) {
      return (await positions.read(identity, () => true)).progressRevision === receipt.progressRevision;
    },
    write: (_title: string, anchor: typeof anchor1, _layout: typeof layout,
      current: () => boolean, expectedProgressRevision: string, dispatch: { canDispatch?: () => boolean }) =>
      positions.write(identity, { ...anchor, expectedProgressRevision }, current, undefined, dispatch, transactionId),
  });

  // 1. Hand off the transaction while Core admission is unresolved. The
  // transport fault proves non-execution; the retry must really finalize.
  const foreground = await pendingTextSwitch();
  const call1Started = Promise.withResolvers<void>();
  const call1Release = Promise.withResolvers<void>();
  let callCount = 0;
  let foregroundRevision: unknown;
  coreHandler = async (method, params = {}) => {
    if (method === 'reading.progress.get') return foreground.cli.request(method, params);
    assert.equal(method, 'reading.progress.update');
    assert.equal(params.transactionId, foreground.transactionId);
    assert.equal(params.operationId, undefined);
    assert.equal(params.expectedProgressRevision, foreground.baseline);
    callCount += 1;
    if (callCount === 1) {
      call1Started.resolve();
      await call1Release.promise;
      throw {
        nonExecution: true,
        event: {
          type: 'error',
          error: {
            code: 'TRANSACTION_PENDING',
            details: { nonExecution: true, transactionKind: 'persistenceMutation', pendingHostOperationCount: 1, retryAfterMillis: 1 },
          },
        },
      };
    }
    const result = await foreground.cli.request(method, params);
    assert.equal(result.data.sourceSwitchFinalized, true);
    foregroundRevision = result.data.progressRevision;
    return result;
  };
  const owner = new ReadingSessionProgressOwner(runtime, identity.sourceId, identity.bookId, serialize);
  t.after(() => owner.retire());
  const firstPromise = owner.persistPresented('Ch1', anchor1, layout, sourceSwitchAccess(foreground.transactionId), () => true);
  await Promise.race([
    call1Started.promise,
    firstPromise.then(() => assert.fail('first progress write settled before dispatch admission was held')),
  ]);
  owner.handoff();
  call1Release.resolve();
  await assert.rejects(firstPromise);
  const settled = await owner.awaitPersistence();
  assert.equal(callCount, 2);
  assert.equal(typeof foregroundRevision, 'string');
  assert.equal(settled?.progressRevision, foregroundRevision);
  assert.equal(notifications, 1);

  // 2. Hold the first acknowledgement while the new position coalesces,
  // then drop it. Exact replay must return the first real receipt before
  // the regular tail can dispatch with that receipt's CAS revision.
  const tail = await pendingTextSwitch();
  const tail1Started = Promise.withResolvers<void>();
  const tail1Release = Promise.withResolvers<void>();
  const tailRequests: JsonObject[] = [];
  const tailReceipts: JsonObject[] = [];
  coreHandler = async (method, params = {}) => {
    if (method === 'reading.progress.get') return tail.cli.request(method, params);
    assert.equal(method, 'reading.progress.update');
    tailRequests.push(structuredClone(params));
    if (tailRequests.length === 1) {
      tail1Started.resolve();
      await tail1Release.promise;
      const result = await tail.cli.request(method, params);
      assert.equal(result.data.sourceSwitchFinalized, true);
      tailReceipts.push(result.data);
      throw new Error('TRANSIENT_TIMEOUT_UNKNOWN_OUTCOME');
    }
    const result = await tail.cli.request(method, params);
    tailReceipts.push(result.data);
    return result;
  };
  const owner2 = new ReadingSessionProgressOwner(runtime, identity.sourceId, identity.bookId, serialize);
  t.after(() => owner2.retire());
  const p1 = owner2.persistPresented('Ch1', anchor1, layout, sourceSwitchAccess(tail.transactionId), () => true);
  await Promise.race([
    tail1Started.promise,
    p1.then(() => assert.fail('first progress write settled before the acknowledgement could be lost')),
  ]);
  const p2 = owner2.persistPresented('Ch1', anchor2, layout, undefined, () => true);
  tail1Release.resolve();
  await assert.rejects(p1, /TRANSIENT_TIMEOUT_UNKNOWN_OUTCOME/);
  const p2Result = await p2;
  assert.equal(tailRequests.length, 3);
  assert.equal(tailRequests[0].transactionId, tail.transactionId);
  assert.deepEqual(tailRequests[1], tailRequests[0]);
  assert.deepEqual(tailReceipts[1], tailReceipts[0]);
  assert.equal(tailRequests[2].transactionId, undefined);
  assert.equal(typeof tailRequests[2].operationId, 'string');
  assert.equal(tailRequests[2].expectedProgressRevision, tailReceipts[0].progressRevision);
  assert.equal(p2Result?.progressRevision, tailReceipts[2].progressRevision);
  const { data: current } = await tail.cli.request('reading.progress.get', identity);
  assert.equal(current.progressRevision, p2Result?.progressRevision);
  assert.equal((current.progress as JsonObject).chapterOffset, anchor2.chapterOffset);

  // 3) Unadmitted direct request must throw BookRequestNotDispatchedError WITHOUT mutating epoch, fences, or display sessions.
  const epochsBefore = epochAdvances;
  const retiresBefore = retireCalls;
  const wakesBefore = wakeCalls;
  const contentValidBefore = preparations.captureContentValidity(identity.sourceId, identity.bookId);
  await assert.rejects(
    () => executor.execute('cache.clear', {}, { canDispatch: () => false }),
    (err: unknown) => err instanceof BookRequestNotDispatchedError,
  );
  assert.equal(epochAdvances, epochsBefore);
  assert.equal(retireCalls, retiresBefore);
  assert.equal(wakeCalls, wakesBefore);
  assert.equal(contentValidBefore(), true);
});
