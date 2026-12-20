import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ReaderLibraryActivationScope } from '../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { applyMangaSnapshot, mangaManifest, mangaSourceVersion } from '../helpers/manga-core-fixture.ts';
import {
  STRICT_ARKDATA_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.ArkData': STRICT_ARKDATA_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'random' }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': `export class ReaderRuntimeOwner {
      static isCurrent(owner) {
        const checker = owner?.currentLibraryActivationChecker;
        if (typeof checker !== 'function') return false;
        try { return checker.call(owner)() === true; } catch (_) { return false; }
      }
    }`,
    '/ReaderRuntimePort': 'export function isCurrentRuntimeRequestPort() { return true; } export function currentRuntimeRequestPort() { throw new Error("ReaderRuntimeOwner not installed in wave8 test"); }',
    '/ReaderUIVerificationProbe': 'export const ReaderUIVerificationProbe = { enabled() { return false; }, emit() {} };',
    '/BookRequestScheduler': 'export class BookRequestNotDispatchedError extends Error {} export function runBookSourceWorkers() { throw new Error("runBookSourceWorkers unused in wave8"); }',
    '/BundledBookSourceSupply': `import { createHash } from 'node:crypto';
      export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }`,
    '/MangaSession': 'export class MangaSessionGateway {} export class MangaResourceGateway {}',
  },
});

const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
const { BookshelfManagementOrchestrator } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts'
);
const { MangaSwitchOperations } = await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
hooks.deregister();

async function openCore(t: TestContext, prefix: string) {
  const filesDir = await mkdtemp(join(tmpdir(), prefix));
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    await cli?.close();
    await rm(filesDir, { recursive: true, force: true });
  });
  cli = await createRealCoreCliRuntime({ dataDirectory: join(filesDir, 'core'), filesDir });
  return cli;
}

test('H-4163-17: BookshelfManagementOrchestrator preserves partial-failure receipt after reload when a later change succeeds', async t => {
  const cli = await openCore(t, 'reader-wave8-group-');
  const first: ShelfBook = { sourceId: 's1', bookId: 'b1', title: 'Book 1', author: '', addedAt: 1 };
  const second: ShelfBook = { sourceId: 's2', bookId: 'b2', title: 'Book 2', author: '', addedAt: 2 };
  for (const { sourceId, bookId, title, author } of [first, second]) {
    await cli.request('bookshelf.add', { sourceId, bookId, title, author });
  }
  await cli.request('book-group.create', { groupName: 'Favorites' });

  const activation = new ReaderLibraryActivationScope();
  let mutationApplyCalls = 0;
  const runtime: typeof cli & {
    currentLibraryActivationChecker: () => () => boolean;
    isLibraryReplacementInProgress: () => boolean;
  } = {
    ...cli,
    currentLibraryActivationChecker: () => activation.current(),
    isLibraryReplacementInProgress: () => !activation.isCurrent(),
    async request(method, params, options) {
      const mutation = params?.['mutation'] as { params: { bookId: string } } | undefined;
      if (method === 'bookshelf.management.mutation.apply') mutationApplyCalls += 1;
      if (method === 'bookshelf.management.mutation.apply' && mutation?.params.bookId === first.bookId) {
        throw new BookRequestNotDispatchedError('DETERMINISTIC_FIRST_ITEM_FAILURE');
      }
      return cli.request(method, params, options);
    },
  };
  const owner = new BookshelfManagementOrchestrator(() => {}, () => true, runtime as never);
  owner.attachPresentation('batch', () => {}, () => true);
  const result = await owner.assignBooksGroup([first, second], 'Favorites', 'batch');
  assert.equal(result.receipt?.receipt.confirmation, 'undispatched');
  assert.match(result.statusMessage, /DETERMINISTIC_FIRST_ITEM_FAILURE/);
  assert.equal(result.batchGroupResults.length, 2);
  assert.equal(result.batchGroupResults[1].confirmation, 'confirmed');
  assert.equal(result.batchGroupResults[1].readback, 'succeeded');
  assert.equal(result.data.books.find(book => book.bookId === second.bookId)?.group, 'Favorites');
  assert.equal(mutationApplyCalls, 2);

  // A held library restore alone retires the owner checker used by both the orchestrator and ReaderRuntimeOwner.isCurrent.
  const releaseRestore = activation.holdForRestore();
  assert.ok(releaseRestore);
  try {
    await owner.assignBooksGroup([second], 'Favorites', 'batch');
    assert.equal(mutationApplyCalls, 2, 'a held library restore alone cannot dispatch another group write');
  } finally {
    releaseRestore(false);
  }
});

function firstImage(manifest: ReturnType<typeof mangaManifest>): JsonObject {
  const { chapter, manifestVersion, sourceRuleVersion, decodeRevision, pages } = manifest;
  return {
    chapter, chapterIndex: 0, manifestVersion, sourceRuleVersion, decodeRevision,
    pageId: pages[0].pageId, resourceRef: pages[0].resourceRef,
    imageRevision: 'verified-fixture', width: 100, height: 100,
  };
}

test('R16: MangaSwitchOperations preserves legacy unscoped v1 record, settles via exact receipt, and blocks replay without activation identity', async t => {
  const initial = await openCore(t, 'manga-r16-legacy-');
  const from = { sourceId: 's1', bookId: 'b1', title: 'Title', author: 'Author' };
  const target = { ...from, sourceId: 's2' };
  const manifests = [];
  for (const book of [from, target]) {
    await importDownloadSource(initial, book.sourceId, 2);
    await installDownloadCatalog(initial, book, 1);
    const chapter = { sourceId: book.sourceId, bookId: book.bookId, chapterId: downloadChapterUrl(book.bookId, 0) };
    manifests.push(mangaManifest(chapter, book.sourceId, await mangaSourceVersion(initial, book.sourceId)));
  }
  const [original, destination] = manifests;
  const heads = manifests.map(({ chapter, manifestVersion }) => ({ chapter, manifestVersion }));
  await applyMangaSnapshot(initial, manifests, heads, { book: { ...from, addedAt: 1 }, firstImage: firstImage(original) });

  const operationId = '11111111-2222-4333-8444-000000000016/1';
  const originalProgress = await initial.request('reading.progress.get', { sourceId: from.sourceId, bookId: from.bookId, kind: 'manga' });
  const targetProgress = await initial.request('reading.progress.get', { sourceId: target.sourceId, bookId: target.bookId, kind: 'manga' });
  const params = {
    fromSourceId: from.sourceId, fromBookId: from.bookId, acceptApproximate: true, targetPageOrdinal: 0,
    expectedFrom: originalProgress.data['token'], expectedTarget: targetProgress.data['token'],
    firstImage: firstImage(destination),
  };
  const contents = JSON.stringify([{ version: 1, operationId, sequence: 1, params }]);
  const committed = await initial.request('manga.sourceSwitch.commit.v2', { operationId, sequence: 1, ...params });
  const { filesDir } = initial.getUIAbilityContext();
  await initial.close();

  let commitCalls = 0;
  let queryCalls = 0;
  function recoverWith(cli: typeof initial, receipt: unknown) {
    return new MangaSwitchOperations({
      ...cli,
      start: async () => {},
      async request(method: string, params: JsonObject) {
        if (method === 'manga.sourceSwitch.commit.v2') {
          commitCalls += 1;
          assert.fail('unscoped legacy intent must not replay');
        }
        const result = await cli.request(method, params);
        if (method === 'manga.sourceSwitch.operation.query.v1') {
          queryCalls += 1;
          assert.deepEqual(result.data['receipt'], receipt);
        }
        return result;
      },
    } as never);
  }

  // A new Core process and a new host owner recover the legacy intent from disk.
  await writeFile(join(filesDir, 'reader-manga-source-switch-intent-v1.json'), contents, 'utf8');
  const reopened = await createRealCoreCliRuntime({ dataDirectory: join(filesDir, 'core'), filesDir });
  try {
    const settled = await recoverWith(reopened, committed.data).inspectMangaRecovery();
    assert.equal(settled.length, 1, 'legacy unscoped record must survive load() and be inspected cleanly');
    assert.equal(settled[0]?.fact, 'confirmed');
    assert.equal(commitCalls, 0);
    assert.equal(queryCalls, 1);
  } finally {
    await reopened.close();
  }

  // The same legacy intent without its receipt must never authorize a replay.
  const missing = await openCore(t, 'manga-r16-missing-');
  await writeFile(join(missing.getUIAbilityContext().filesDir, 'reader-manga-source-switch-intent-v1.json'), contents, 'utf8');
  const retried = await recoverWith(missing, null).retryMangaRecovery(operationId);
  assert.equal(retried?.fact, 'unknown', 'unscoped legacy intent without Core receipt must stay unknown and refuse replay');
  assert.equal(commitCalls, 0);
  assert.equal(queryCalls, 2);
});


test('independent manga switches use Core admission when a legacy receipt and a concurrent sequence contend', { timeout: 5000 }, async t => {
  const cli = await openCore(t, 'manga-independent-switches-');
  const books = ['a1', 'a2', 'b1', 'b2'].map(sourceId => ({
    sourceId, bookId: 'book', title: 'Title', author: 'Author',
  }));
  const manifests = [];
  for (const book of books) {
    await importDownloadSource(cli, book.sourceId, 2);
    await installDownloadCatalog(cli, book, 1);
    const chapter = { sourceId: book.sourceId, bookId: book.bookId, chapterId: downloadChapterUrl(book.bookId, 0) };
    manifests.push(mangaManifest(chapter, book.sourceId, await mangaSourceVersion(cli, book.sourceId)));
  }
  await applyMangaSnapshot(cli, manifests, manifests.map(({ chapter, manifestVersion }) => ({ chapter, manifestVersion })),
    [0, 2].map(index => ({ book: { ...books[index], addedAt: index + 1 }, firstImage: firstImage(manifests[index]) })));
  const proposals = [];
  for (const index of [0, 2]) {
    const from = books[index], target = books[index + 1];
    const readProgress = (sourceId: string) =>
      cli.request('reading.progress.get', { sourceId, bookId: from.bookId, kind: 'manga' });
    proposals.push({
      fromSourceId: from.sourceId, fromBookId: from.bookId,
      expectedFrom: (await readProgress(from.sourceId)).data['token'],
      expectedTarget: (await readProgress(target.sourceId)).data['token'],
      firstImage: firstImage(manifests[index + 1]), targetPageOrdinal: 0, acceptApproximate: true,
      chapterTitle: 'Chapter 1', mapping: 'approximate' as const,
    });
  }
  const original = {
    version: 1, operationId: '11111111-2222-4333-8444-000000000016/1', sequence: 1,
    phase: 'dispatching',
    params: { ...proposals[0], fromSourceId: 'orphan', fromBookId: 'orphan-book' },
  };
  const file = join(cli.getUIAbilityContext().filesDir, 'reader-manga-source-switch-intent-v1.json');
  const originalBytes = JSON.stringify([original]);
  await writeFile(file, originalBytes, 'utf8');
  let initialQueries = 0, release = (): void => {};
  const bothReadHead = new Promise<void>(resolve => { release = resolve; });
  const operations = new MangaSwitchOperations({
    ...cli,
    start: async () => {},
    async request(method: string, params: JsonObject, options: Parameters<typeof cli.request>[2]) {
      const result = await cli.request(method, params, options);
      if (method === 'manga.sourceSwitch.operation.query.v1' && params['operationId'] === undefined && initialQueries < 2) {
        initialQueries += 1;
        if (initialQueries === 2) release();
        await bothReadHead;
      }
      return result;
    },
  } as never);
  await Promise.all(proposals.map(proposal => operations.commit(proposal as never, () => true)));
  assert.equal(initialQueries, 2);
  assert.equal(await readFile(file, 'utf8'), originalBytes, 'unresolved old request remains available for explicit recovery');
  for (const { sourceId, bookId } of [books[1], books[3]]) {
    const { data } = await cli.request('reading.progress.get', { sourceId, bookId, kind: 'manga' });
    assert.equal((data['location'] as JsonObject)['kind'], 'manga');
  }
});
