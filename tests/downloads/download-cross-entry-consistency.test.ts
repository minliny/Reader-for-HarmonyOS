import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { JsonObject } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import { cacheDownloadChapter, downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.file.statvfs': 'export default {};',
    '@ohos.file.picker': 'export default {};',
    '@ohos.file.fileuri': 'export default {};',
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
  },
  suffixes: {
    '/ReaderRuntimeOwner': READING_COMMON_SUFFIXES['/ReaderRuntimeOwner'],
  },
});

const { ReaderRuntimeDownloadsBridge } = await import('../../entry/src/main/ets/app/ReaderRuntimeDownloadsBridge.ts');
const { ReaderDirectoryOperations } = await import('../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts');
const { SharedDownloadPresentation } = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
const { SharedDownloadCoordinator } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

type Cli = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
type WireCall = { method: string; params: JsonObject };

interface Fixture {
  cli: Cli;
  dataDirectory: string;
  book: ShelfBook;
  wire: WireCall[];
  runtime: ReturnType<typeof createDownloadRuntimePortFixture>;
  bridge: InstanceType<typeof ReaderRuntimeDownloadsBridge>;
  sourceVersion: string;
  coordinator: InstanceType<typeof SharedDownloadCoordinator>;
  close(): Promise<void>;
}

function storageDiskStub() {
  return {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({
      totalBytes: 8 * 1024 * 1024 * 1024,
      freeBytes: 2 * 1024 * 1024 * 1024,
      cacheBudgetBytes: 512 * 1024 * 1024,
      systemReserveBytes: 256 * 1024 * 1024,
    }),
    captureReadingStorageInventory: async () => ({ files: [], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [], availableBytes: 2 * 1024 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    clearMangaRebuildableCache: async () => {},
    maintainMangaStorage: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 0, deletedBytes: 0 }),
  };
}

function textSession(book: ShelfBook, count: number, sourceVersion?: string) {
  return {
    identity: { sourceId: book.sourceId, bookId: book.bookId },
    contentKind: 'text' as const,
    acquisitionMode: 'offline' as const,
    ...(sourceVersion === undefined ? {} : { sourceVersion }),
    detailUrl: `https://example.test/${book.bookId}`,
    tocUrl: '',
    hostRequirements: [],
    continuationVariables: [],
    book,
    entries: Array.from({ length: count }, (_, index) => ({
      index,
      title: `Chapter ${index}`,
      url: downloadChapterUrl(book.bookId, index),
      navigable: true,
      variables: [],
    })),
  };
}

async function openFixture(t: TestContext, options: {
  bookId?: string;
  chapterCount?: number;
  directory?: string;
  seed?: boolean;
  removeOnClose?: boolean;
  beforeDispatch?: (method: string, params: JsonObject) => void | Promise<void>;
  onResult?: (method: string, params: JsonObject, event: unknown) => void | Promise<void>;
  requestOverride?: (method: string, params: JsonObject, options: unknown, next: () => Promise<unknown>) => Promise<unknown>;
} = {}): Promise<Fixture> {
  const chapterCount = options.chapterCount ?? 3;
  const sourceId = 'cross-source';
  const bookId = options.bookId ?? 'cross-book';
  const dataDirectory = options.directory ?? await mkdtemp(join(tmpdir(), 'reader-cross-entry-'));
  const wire: WireCall[] = [];
  const cli = await createRealCoreCliRuntime({
    dataDirectory,
    beforeDispatch(method, params) {
      wire.push({ method, params: structuredClone(params) });
      return options.beforeDispatch?.(method, params);
    },
    onResult: options.onResult as never,
  });
  const shelf: ShelfBook[] = [];
  const runtimeRef: { value?: ReturnType<typeof createDownloadRuntimePortFixture> } = {};
  let bridge: InstanceType<typeof ReaderRuntimeDownloadsBridge> | undefined;
  const sourceVersionOf = async (sourceId: string): Promise<string> => {
    const { data } = await cli.request('source.list', { sourceId });
    const rows = data['sources'] as Array<{ sourceId: string; enabled: boolean; sourceVersion: string }>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].sourceId, sourceId);
    assert.equal(rows[0].enabled, true);
    return rows[0].sourceVersion;
  };
  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    bookAcquisitions: () => ({
      currentSourceVersion: sourceVersionOf,
      request: (method: string, params: JsonObject = {}, requestOptions?: unknown) =>
        runtimeRef.value!.request(method, params, requestOptions),
    }),
    async request(method: string, params: JsonObject = {}, requestOptions?: unknown) {
      const next = () => cli.request(method, params, requestOptions as never);
      if (options.requestOverride !== undefined) {
        return options.requestOverride(method, params, requestOptions, next) as never;
      }
      return next();
    },
  });
  bridge = new ReaderRuntimeDownloadsBridge({
    runtime: runtime as never,
    shelf: async () => shelf,
    storage: () => storageDiskStub() as never,
    isCurrentReady: () => true,
    request: (method, params, requestOptions) => runtime.request(method, params, requestOptions),
  });
  runtime.downloads.getDownloadCoordinator = () => bridge!.getDownloadCoordinator();
  runtime.downloads.getDownloadStorageGateway = () => bridge!.getDownloadStorageGateway();
  runtime.downloads.waitForDownloadStorageIdle = () => bridge!.waitForDownloadStorageIdle();
  runtime.downloads.releaseLegacyDownloadProtection = (s, b, indexes) => bridge!.releaseLegacyDownloadProtection(s, b, indexes);
  runtimeRef.value = runtime;
  if (options.seed !== false) {
    await importDownloadSource(cli, sourceId);
    const bookSeed = { sourceId, bookId, title: 'Cross Entry Book', author: 'Author' };
    await cli.request('bookshelf.add', { ...bookSeed });
    await installDownloadCatalog(cli, bookSeed, chapterCount);
    for (let index = 0; index < chapterCount; index += 1) {
      await cacheDownloadChapter(cli, bookSeed, index, `Body ${index}`);
    }
  }
  const sourceVersion = await sourceVersionOf(sourceId);
  const { data: shelfData } = await cli.request('bookshelf.list', { pageProjection: true, limit: 48, contentKind: 'all' });
  const listed = (shelfData['books'] as ShelfBook[]).find(row => row.sourceId === sourceId && row.bookId === bookId);
  assert.ok(listed !== undefined, 'fixture book must be on the shelf');
  shelf.push(listed);
  wire.length = 0;
  const coordinator = bridge.getDownloadCoordinator();
  let closed = false;
  const fixture: Fixture = {
    cli,
    dataDirectory,
    book: listed,
    wire,
    runtime,
    bridge,
    coordinator,
    sourceVersion,
    async close() {
      if (closed) return;
      closed = true;
      await bridge!.closeCoordinator();
      await cli.close();
      if (options.removeOnClose !== false) await rm(dataDirectory, { recursive: true, force: true });
    },
  };
  t.after(() => fixture.close());
  return fixture;
}

async function waitFor(predicate: () => boolean | Promise<boolean>, message: string, timeoutMs: number = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise<void>(resolve => setTimeout(resolve, 5));
  }
  assert.fail(message);
}

async function waitForSignal<T>(signal: Promise<T>, message: string, timeoutMs: number = 5000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      signal,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`等待信号超时：${message}`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function makeDirectory(fixture: Fixture, session: ReturnType<typeof textSession>) {
  const feedback: string[] = [];
  const opened: string[] = [];
  const diagnostics: Error[] = [];
  const scene = {
    owner: fixture.runtime,
    session,
    book: { ...session.identity, ...session.book },
    directoryVisible: true,
    retired: false,
    mount: 1,
    navigation: 2,
    presentation: 3,
    sessionGeneration: 4,
    foreground: true,
    acceptsProjection: true,
    reading: false,
    offlineBusy: false,
  };
  const operations = new ReaderDirectoryOperations({
    scene: () => scene as never,
    ownsRuntime: (owner: unknown) => owner === fixture.runtime,
    currentEntries: () => [],
    replaceEntries() {},
    publishBookmarks() {},
    publishOffline() {},
    refreshMangaDirectory() {},
    feedback: (message: string) => feedback.push(message),
    openDownloadProgress: (key: string) => opened.push(key),
    canExitReader: () => true,
    afterReaderExitInDetail: (action: () => void) => action(),
    confirmOfflineClear: () => assert.fail('clear is not used by download tests'),
    diagnostic: (_kind: string, error: Error) => diagnostics.push(error),
  } as never);
  return { operations, feedback, opened, diagnostics };
}

async function openPresentation(fixture: Fixture) {
  const presentation = new SharedDownloadPresentation();
  const identity = 'cross-entry-management';
  presentation.open(fixture.runtime as never, identity, () => true, { kind: 'fresh', detailKey: '' },
    undefined, () => {}, [fixture.book]);
  await waitFor(() => {
    const row = presentation.paint.rows.find(candidate => candidate.key === JSON.stringify([fixture.book.sourceId, fixture.book.bookId]));
    return row !== undefined && row.confirmed && row.ready;
  }, 'management page rows must hydrate and confirm');
  const row = presentation.paint.rows.find(candidate => candidate.key === JSON.stringify([fixture.book.sourceId, fixture.book.bookId]))!;
  return { presentation, identity, row };
}

function prefetchCalls(fixture: Fixture): WireCall[] {
  return fixture.wire.filter(call => call.method === 'cache.book.prefetch');
}

async function coreStatus(cli: Cli, book: ShelfBook) {
  const { data } = await cli.request('cache.book.status', {
    sourceId: book.sourceId, bookId: book.bookId, includeGlobalStats: false, includeChapterStates: true,
  });
  return data;
}

function normalizedPrefetch(params: JsonObject): JsonObject {
  const copy = structuredClone(params) as Record<string, unknown>;
  delete copy['operationId'];
  delete copy['requestedAt'];
  delete copy['sequence'];
  delete copy['sourceId'];
  delete copy['bookId'];
  return copy as JsonObject;
}

test('reading directory and management page trigger the same single-chapter prefetch target with one settled receipt', async (t) => {
  const fixture = await openFixture(t, { chapterCount: 3 });
  const session = textSession(fixture.book, 3, fixture.sourceVersion);
  const directory = makeDirectory(fixture, session);
  const jobDone = Promise.withResolvers<void>();
  const unsubscribe = fixture.coordinator.subscribe(snapshot => {
    const job = snapshot.jobs.find(candidate => candidate.bookId === fixture.book.bookId);
    if (job?.status === 'completed' || job?.status === 'failed') jobDone.resolve();
  });
  try {
    directory.operations.downloadChapter(1);
    await waitForSignal(jobDone.promise, 'directory single-chapter job must settle');
  } finally {
    unsubscribe();
  }
  assert.deepEqual(directory.feedback, ['已加入下载，可在下载管理查看进度']);
  assert.equal(directory.diagnostics.length, 0);
  const directoryPrefetches = prefetchCalls(fixture);
  assert.equal(directoryPrefetches.length, 1);
  const directoryParams = directoryPrefetches[0].params;
  assert.deepEqual(directoryParams['chapterRange'], [1, 2]);
  assert.equal(directoryParams['sequence'], 1);
  assert.match(String(directoryParams['operationId']), /^[0-9a-f-]{36}\/1$/);
  assert.equal(directoryParams['progressEvents'], true);
  const directoryOperationId = String(directoryParams['operationId']);

  const statusAfterDirectory = await coreStatus(fixture.cli, fixture.book);
  assert.deepEqual((statusAfterDirectory['chapters'] as Array<{ state: string }>).map(row => row.state),
    ['cached', 'completed', 'cached']);

  // Management page: same book, same chapter index, now completed. A fresh
  // download retry must not write a second prefetch and must keep the receipt.
  const management = await openPresentation(fixture);
  try {
    const target = management.row.chapters.find(chapter => chapter.index === 1)!;
    assert.equal(target.state, 'completed');
    const before = prefetchCalls(fixture).length;
    const feedback: string[] = [];
    await management.presentation.operate(management.identity, 'download', [management.row], [target],
      (message: string) => feedback.push(message));
    await nextTurn();
    assert.equal(prefetchCalls(fixture).length, before, 'retrying a completed chapter must not dispatch another prefetch');
    assert.deepEqual(feedback, []);
  } finally {
    management.presentation.dispose();
  }

  // Fresh Core process on the same data directory proves the terminal state and
  // settled receipt survive a cold restart.
  await fixture.bridge.closeCoordinator();
  await fixture.cli.close();
  const reopened = await createRealCoreCliRuntime({ dataDirectory: fixture.dataDirectory });
  try {
    const status = await coreStatus(reopened, fixture.book);
    assert.deepEqual((status['chapters'] as Array<{ state: string }>).map(row => row.state),
      ['cached', 'completed', 'cached']);
    const { data } = await reopened.request('cache.download.operation.query', {
      sourceId: fixture.book.sourceId, bookId: fixture.book.bookId, action: 'prefetch',
      operationId: directoryOperationId,
    });
    const receipt = data['receipt'] as { phase: string; action: string; data: JsonObject };
    assert.equal(receipt.phase, 'settled');
    assert.equal(receipt.action, 'prefetch');
    assert.deepEqual(receipt.data['chapterRange'], [1, 2]);
  } finally {
    await reopened.close();
  }
});

test('management page and directory dispatch the same normalized prefetch shape for single and whole-book targets', async (t) => {
  const fixture = await openFixture(t, { chapterCount: 3 });
  const management = await openPresentation(fixture);
  try {
    const single = management.row.chapters.find(chapter => chapter.index === 1)!;
    const jobDone = Promise.withResolvers<void>();
    const unsubscribe = fixture.coordinator.subscribe(snapshot => {
      const job = snapshot.jobs.find(candidate => candidate.bookId === fixture.book.bookId);
      if (job?.status === 'completed') jobDone.resolve();
    });
    try {
      await management.presentation.operate(management.identity, 'download', [management.row], [single], () => {});
      await waitForSignal(jobDone.promise, 'management single-chapter job must complete');
    } finally {
      unsubscribe();
    }
    const [singlePrefetch] = prefetchCalls(fixture);
    assert.equal(prefetchCalls(fixture).length, 1);
    assert.deepEqual(singlePrefetch.params['chapterRange'], [1, 2]);
    const singleNormalized = normalizedPrefetch(singlePrefetch.params);
    assert.deepEqual(singleNormalized, { chapterRange: [1, 2], priority: 0, progressEvents: true });

    // Whole book via the directory entry: the already completed chapter stays
    // untouched and only the remaining chapters are requested.
    const session = textSession(fixture.book, 3, fixture.sourceVersion);
    const directory = makeDirectory(fixture, session);
    const wholeDone = Promise.withResolvers<void>();
    const stop = fixture.coordinator.subscribe(snapshot => {
      const job = snapshot.jobs.find(candidate => candidate.bookId === fixture.book.bookId);
      if (job?.status === 'completed' && job.completedChapters === 3) wholeDone.resolve();
    });
    try {
      directory.operations.downloadBook();
      await waitForSignal(wholeDone.promise, 'whole-book download job must complete all chapters');
    } finally {
      stop();
    }
    assert.deepEqual(directory.opened.length, 1);
    const wholeRanges = prefetchCalls(fixture).slice(1).map(call => call.params['chapterRange']);
    assert.deepEqual(wholeRanges, [[0, 1], [2, 3]]);
    for (const call of prefetchCalls(fixture)) {
      assert.deepEqual(normalizedPrefetch(call.params), { chapterRange: call.params['chapterRange'], priority: 0, progressEvents: true });
      assert.match(String(call.params['operationId']), /^[0-9a-f-]{36}\/\d+$/);
    }
    const status = await coreStatus(fixture.cli, fixture.book);
    assert.deepEqual((status['chapters'] as Array<{ state: string }>).map(row => row.state),
      ['completed', 'completed', 'completed']);
  } finally {
    management.presentation.dispose();
  }
});

test('a committed download whose reply is lost settles from its exact receipt without a second prefetch', async (t) => {
  let lost = false;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    onResult(method) {
      if (method === 'cache.book.prefetch' && !lost) {
        lost = true;
        throw new Error('response lost after Core committed prefetch');
      }
    },
  });
  assert.equal(lost, false);
  const session = textSession(fixture.book, 3, fixture.sourceVersion);
  const directory = makeDirectory(fixture, session);
  const done = Promise.withResolvers<void>();
  const stop = fixture.coordinator.subscribe(snapshot => {
    const job = snapshot.jobs.find(candidate => candidate.bookId === fixture.book.bookId);
    if (job?.status === 'completed' || job?.status === 'failed') done.resolve();
  });
  try {
    directory.operations.downloadChapter(1);
    await waitForSignal(done.promise, 'lost-reply job must settle');
  } finally {
    stop();
  }
  assert.equal(lost, true);
  const prefetches = prefetchCalls(fixture);
  assert.equal(prefetches.length, 1, 'the lost reply must not trigger a second prefetch');
  assert.deepEqual(prefetches[0].params['chapterRange'], [1, 2]);
  assert.equal(fixture.coordinator.job(fixture.book.sourceId, fixture.book.bookId)?.status, 'completed');
  const status = await coreStatus(fixture.cli, fixture.book);
  assert.deepEqual((status['chapters'] as Array<{ state: string }>).map(row => row.state),
    ['cached', 'completed', 'cached']);
  const { data } = await fixture.cli.request('cache.download.operation.query', {
    sourceId: fixture.book.sourceId, bookId: fixture.book.bookId, action: 'prefetch',
    operationId: String(prefetches[0].params['operationId']),
  });
  assert.equal((data['receipt'] as { phase: string }).phase, 'settled');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.download.operation.settle' &&
    call.params['action'] === 'prefetch').length, 1);
});

test('management page status readback failure after a confirmed download keeps one prefetch and retry only rereads status', async (t) => {
  let failNextStatus = false;
  let statusFailures = 0;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    onResult(method) {
      if (method === 'cache.book.prefetch') failNextStatus = true;
    },
    requestOverride(method, _params, _options, next) {
      if (method === 'cache.book.status' && failNextStatus) {
        failNextStatus = false;
        statusFailures += 1;
        return Promise.reject(new Error('status readback unavailable'));
      }
      return next();
    },
  });
  const management = await openPresentation(fixture);
  try {
    const single = management.row.chapters.find(chapter => chapter.index === 1)!;
    const feedback: string[] = [];
    await management.presentation.operate(management.identity, 'download', [management.row], [single],
      (message: string) => feedback.push(message));
    const key = management.row.key;
    await waitFor(() => {
      const entry = management.presentation.detailRecoveries.get(key);
      return entry !== undefined && entry.view.visible && entry.view.canRetry && !entry.busy;
    }, 'status readback failure must surface a retryable detail recovery');
    assert.equal(statusFailures, 1);
    assert.equal(prefetchCalls(fixture).length, 1);
    assert.equal(feedback.length, 0);
    const failedRow = management.presentation.paint.rows.find(row => row.key === key)!;
    assert.ok(failedRow.error.length > 0);
    const recovery = management.presentation.detailRecoveries.get(key)!;
    await management.presentation.retryDetailRefresh(management.identity, key, recovery.view.generation);
    const recovered = management.presentation.paint.rows.find(row => row.key === key)!;
    assert.equal(recovered.error, '');
    assert.equal(recovered.confirmed, true);
    assert.equal(recovered.ready, true);
    assert.equal(recovered.chapters.find(chapter => chapter.index === 1)?.state, 'completed');
    assert.equal(prefetchCalls(fixture).length, 1, 'readback retry must not dispatch another prefetch');
    const status = await coreStatus(fixture.cli, fixture.book);
    assert.deepEqual((status['chapters'] as Array<{ state: string }>).map(row => row.state),
      ['cached', 'completed', 'cached']);
  } finally {
    management.presentation.dispose();
  }
});

test('a stale committed receipt from an earlier operation is settled before a new download advances sequence and target', async (t) => {
  const fixture = await openFixture(t, { chapterCount: 3 });
  const staleOperationId = '12345678-1234-4234-8123-123456789abc/1';
  const seeded = await fixture.cli.request('cache.book.prefetch', {
    sourceId: fixture.book.sourceId, bookId: fixture.book.bookId, chapterRange: [0, 1],
    requestedAt: 10, operationId: staleOperationId, sequence: 1,
  });
  assert.deepEqual(seeded.data['chapterRange'], [0, 1]);
  const staleBefore = await fixture.cli.request('cache.download.operation.query', {
    sourceId: fixture.book.sourceId, bookId: fixture.book.bookId, action: 'prefetch', operationId: staleOperationId,
  });
  assert.equal((staleBefore.data['receipt'] as { phase: string }).phase, 'committed');
  fixture.wire.length = 0;

  const session = textSession(fixture.book, 3, fixture.sourceVersion);
  const directory = makeDirectory(fixture, session);
  const done = Promise.withResolvers<void>();
  const stop = fixture.coordinator.subscribe(snapshot => {
    const job = snapshot.jobs.find(candidate => candidate.bookId === fixture.book.bookId);
    if (job?.status === 'completed' || job?.status === 'failed') done.resolve();
  });
  try {
    directory.operations.downloadChapter(1);
    await waitForSignal(done.promise, 'download after stale receipt must settle');
  } finally {
    stop();
  }
  const prefetches = prefetchCalls(fixture);
  assert.equal(prefetches.length, 1, 'the stale range must be recovered from its receipt, not replayed');
  const fresh = prefetches[0].params;
  assert.deepEqual(fresh['chapterRange'], [1, 2]);
  assert.equal(fresh['sequence'], 2);
  assert.notEqual(fresh['operationId'], staleOperationId);
  assert.match(String(fresh['operationId']), /^[0-9a-f-]{36}\/2$/);
  assert.ok(fixture.wire.some(call => call.method === 'cache.chapter.materialization.report' &&
    call.params['chapterIndex'] === 0 && call.params['outcome'] === 'completed'));

  const staleAfter = await fixture.cli.request('cache.download.operation.query', {
    sourceId: fixture.book.sourceId, bookId: fixture.book.bookId, action: 'prefetch', operationId: staleOperationId,
  });
  assert.equal((staleAfter.data['receipt'] as { phase: string }).phase, 'settled');
  const freshReceipt = await fixture.cli.request('cache.download.operation.query', {
    sourceId: fixture.book.sourceId, bookId: fixture.book.bookId, action: 'prefetch',
    operationId: String(fresh['operationId']),
  });
  const freshData = freshReceipt.data['receipt'] as { phase: string; action: string; binding: { sequence: number }; data: JsonObject };
  assert.equal(freshData.phase, 'settled');
  assert.equal(freshData.action, 'prefetch');
  assert.equal(freshData.binding.sequence, 2);
  assert.deepEqual(freshData.data['chapterRange'], [1, 2]);
  const status = await coreStatus(fixture.cli, fixture.book);
  assert.deepEqual((status['chapters'] as Array<{ state: string }>).map(row => row.state),
    ['completed', 'completed', 'cached']);

  // Repeating the completed chapter is idempotent: no new prefetch is sent.
  const retried = Promise.withResolvers<void>();
  const unsubscribe = fixture.coordinator.subscribe(snapshot => {
    const job = snapshot.jobs.find(candidate => candidate.bookId === fixture.book.bookId);
    if (job?.status === 'completed') retried.resolve();
  });
  try {
    directory.operations.downloadChapter(1);
    await waitForSignal(retried.promise, 'completed chapter retry must settle');
  } finally {
    unsubscribe();
  }
  assert.equal(prefetchCalls(fixture).length, 1);
});

test('cancelling an in-flight management-page download keeps one prefetch, persists cancelled state, and reopening sends no duplicate writes', async (t) => {
  const prefetchEntered = Promise.withResolvers<void>();
  const releasePrefetch = Promise.withResolvers<void>();
  const cancelDispatched = Promise.withResolvers<void>();
  const cancelQueryHeads = new Map<number, Array<{ operationId: string; sequence: number } | undefined>>();
  let heldPrefetch = false;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    beforeDispatch(method) {
      if (method === 'cache.download.cancel') cancelDispatched.resolve();
    },
    onResult(method, params, event) {
      if (method === 'cache.download.operation.query' && params['action'] === 'cancel' &&
        typeof params['chapterIndex'] === 'number' && params['operationId'] === undefined) {
        const head = ((event as { data?: { head?: { operationId: string; sequence: number } | null } }).data?.head) ?? undefined;
        const chapterIndex = params['chapterIndex'];
        cancelQueryHeads.set(chapterIndex, [...(cancelQueryHeads.get(chapterIndex) ?? []), head]);
      }
      if (method === 'cache.book.prefetch' && !heldPrefetch) {
        heldPrefetch = true;
        prefetchEntered.resolve();
        return releasePrefetch.promise;
      }
    },
  });
  const management = await openPresentation(fixture);
  let reopened: InstanceType<typeof SharedDownloadPresentation> | undefined;
  try {
    await management.presentation.operate(management.identity, 'download', [management.row], undefined, () => {});
    await waitForSignal(prefetchEntered.promise, 'management download must dispatch prefetch before cancellation');
    assert.equal(prefetchCalls(fixture).length, 1);
    assert.deepEqual(prefetchCalls(fixture)[0].params['chapterRange'], [0, 3]);
    await waitFor(() => management.presentation.paint.jobs.some(job =>
      job.bookId === fixture.book.bookId && job.status === 'downloading'), 'job must be active before cancellation');

    const cancelFeedback: string[] = [];
    const cancelPromise = management.presentation.operate(management.identity, 'cancel', [management.row], undefined,
      (message: string) => cancelFeedback.push(message));
    await waitForSignal(cancelDispatched.promise, 'cancel control must be dispatched');
    releasePrefetch.resolve();
    await cancelPromise;
    await waitFor(() => fixture.coordinator.job(fixture.book.sourceId, fixture.book.bookId)?.status === 'cancelled',
      'cancelled job must reach its terminal state');
    assert.deepEqual(cancelFeedback, []);
    assert.equal(prefetchCalls(fixture).length, 1, 'cancel must not replay the prefetch');
    const cancelCalls = fixture.wire.filter(call => call.method === 'cache.download.cancel');
    assert.deepEqual(cancelCalls.map(call => call.params['chapterIndex']).sort(), [0, 1, 2]);
    assert.equal(new Set(cancelCalls.map(call => String(call.params['operationId']))).size, 3,
      'each chapter cancel must own a distinct operationId');
    for (const call of cancelCalls) {
      const chapterIndex = Number(call.params['chapterIndex']);
      assert.equal(call.params['sourceId'], fixture.book.sourceId);
      assert.equal(call.params['bookId'], fixture.book.bookId);
      const heads = cancelQueryHeads.get(chapterIndex) ?? [];
      assert.equal(heads.length, 1, 'each chapter cancel must read its own (source, book, chapterIndex) head');
      const head = heads[0];
      const expectedSequence = (head?.sequence ?? 0) + 1;
      assert.equal(call.params['sequence'], expectedSequence,
        'cancel sequence must advance the independent per-chapter head');
      assert.equal(typeof call.params['operationId'], 'string');
      assert.ok(String(call.params['operationId']).endsWith(`/${expectedSequence}`));
      const { data } = await fixture.cli.request('cache.download.operation.query', {
        sourceId: fixture.book.sourceId, bookId: fixture.book.bookId, action: 'cancel',
        chapterIndex, operationId: String(call.params['operationId']),
      });
      const receipt = data['receipt'] as {
        phase: string; action: string; binding: { operationId: string; sequence: number }; data: JsonObject;
      };
      assert.equal(receipt.phase, 'settled');
      assert.equal(receipt.action, 'cancel');
      assert.equal(receipt.binding.operationId, call.params['operationId']);
      assert.equal(receipt.binding.sequence, expectedSequence);
      assert.equal(receipt.data['chapterIndex'], chapterIndex);
    }
    const statusAfterCancel = await coreStatus(fixture.cli, fixture.book);
    const cancelledRows = statusAfterCancel['chapters'] as Array<{ chapterIndex: number; state: string }>;
    assert.deepEqual(cancelledRows.map(row => row.chapterIndex), [0, 1, 2],
      'cancelled status must report every chapter before state classification');
    const cancelledStates = cancelledRows.map(row => row.state);
    assert.ok(cancelledStates.every(state => state === 'cancelled' || state === 'cached'),
      `cancelled download must not leave completed chapters: ${JSON.stringify(cancelledStates)}`);

    const prefetchCount = prefetchCalls(fixture).length;
    const cancelCount = cancelCalls.length;
    management.presentation.dispose();
    reopened = new SharedDownloadPresentation();
    reopened.open(fixture.runtime as never, 'cross-entry-reopen', () => true, { kind: 'fresh', detailKey: '' },
      undefined, () => {}, [fixture.book]);
    const key = management.row.key;
    await waitFor(() => {
      const row = reopened!.paint.rows.find(candidate => candidate.key === key);
      return row !== undefined && row.confirmed && row.ready;
    }, 'reopened management page must hydrate the cancelled book');
    await fixture.coordinator.reconcileReceipts();
    const reopenedRow = reopened.paint.rows.find(row => row.key === key)!;
    assert.equal(reopenedRow.chapters.some(chapter => chapter.saved), false);
    assert.equal(prefetchCalls(fixture).length, prefetchCount, 'reopening must not dispatch a duplicate prefetch');
    assert.equal(fixture.wire.filter(call => call.method === 'cache.download.cancel').length, cancelCount,
      'reopening must not dispatch duplicate cancel controls');
    assert.equal(fixture.coordinator.job(fixture.book.sourceId, fixture.book.bookId)?.status, 'cancelled');
  } finally {
    releasePrefetch.resolve();
    reopened?.dispose();
    management.presentation.dispose();
  }
});

test('pausing a management-page download persists paused state and a directory retry resumes only the selected chapter', async (t) => {
  const prefetchEntered = Promise.withResolvers<void>();
  const releasePrefetch = Promise.withResolvers<void>();
  const pauseDispatched = Promise.withResolvers<void>();
  const pauseQueryHeads = new Map<number, Array<{ operationId: string; sequence: number } | undefined>>();
  const resumeQueryHeads = new Map<number, Array<{ operationId: string; sequence: number } | undefined>>();
  let heldPrefetch = false;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    beforeDispatch(method) {
      if (method === 'cache.download.pause') pauseDispatched.resolve();
    },
    onResult(method, params, event) {
      if (method === 'cache.download.operation.query' && params['action'] === 'pause' &&
        typeof params['chapterIndex'] === 'number' && params['operationId'] === undefined) {
        const head = ((event as { data?: { head?: { operationId: string; sequence: number } | null } }).data?.head) ?? undefined;
        const chapterIndex = params['chapterIndex'];
        pauseQueryHeads.set(chapterIndex, [...(pauseQueryHeads.get(chapterIndex) ?? []), head]);
      }
      if (method === 'cache.download.operation.query' && params['action'] === 'resume' &&
        typeof params['chapterIndex'] === 'number' && params['operationId'] === undefined) {
        const head = ((event as { data?: { head?: { operationId: string; sequence: number } | null } }).data?.head) ?? undefined;
        const chapterIndex = params['chapterIndex'];
        resumeQueryHeads.set(chapterIndex, [...(resumeQueryHeads.get(chapterIndex) ?? []), head]);
      }
      if (method === 'cache.book.prefetch' && !heldPrefetch) {
        heldPrefetch = true;
        prefetchEntered.resolve();
        return releasePrefetch.promise;
      }
    },
  });
  const management = await openPresentation(fixture);
  let reopened: InstanceType<typeof SharedDownloadPresentation> | undefined;
  try {
    await management.presentation.operate(management.identity, 'download', [management.row], undefined, () => {});
    await waitForSignal(prefetchEntered.promise, 'management download must dispatch prefetch before pause');
    assert.equal(prefetchCalls(fixture).length, 1);
    await waitFor(() => management.presentation.paint.jobs.some(job =>
      job.bookId === fixture.book.bookId && job.status === 'downloading'), 'job must be active before pause');

    const pauseFeedback: string[] = [];
    const pausePromise = management.presentation.operate(management.identity, 'pause', [management.row], undefined,
      (message: string) => pauseFeedback.push(message));
    await waitForSignal(pauseDispatched.promise, 'pause control must be dispatched');
    releasePrefetch.resolve();
    await pausePromise;
    await waitFor(() => fixture.coordinator.job(fixture.book.sourceId, fixture.book.bookId)?.status === 'paused',
      'paused job must reach its terminal state');
    assert.deepEqual(pauseFeedback, []);
    assert.equal(prefetchCalls(fixture).length, 1, 'pause must not replay the prefetch');
    const pauseCalls = fixture.wire.filter(call => call.method === 'cache.download.pause');
    assert.ok(pauseCalls.length >= 1 && pauseCalls.length <= 3);
    assert.equal(new Set(pauseCalls.map(call => String(call.params['operationId']))).size, pauseCalls.length);
    for (const call of pauseCalls) {
      const chapterIndex = Number(call.params['chapterIndex']);
      assert.equal(call.params['sourceId'], fixture.book.sourceId);
      assert.equal(call.params['bookId'], fixture.book.bookId);
      const heads = pauseQueryHeads.get(chapterIndex) ?? [];
      assert.equal(heads.length, 1, 'each chapter pause must read its own (source, book, chapterIndex) head');
      const head = heads[0];
      const expectedSequence = (head?.sequence ?? 0) + 1;
      assert.equal(call.params['sequence'], expectedSequence,
        'pause sequence must advance the independent per-chapter head');
      assert.equal(typeof call.params['operationId'], 'string');
      assert.ok(String(call.params['operationId']).endsWith(`/${expectedSequence}`));
      const { data } = await fixture.cli.request('cache.download.operation.query', {
        sourceId: fixture.book.sourceId, bookId: fixture.book.bookId, action: 'pause',
        chapterIndex, operationId: String(call.params['operationId']),
      });
      const receipt = data['receipt'] as {
        phase: string; action: string; binding: { operationId: string; sequence: number }; data: JsonObject;
      };
      assert.equal(receipt.phase, 'settled');
      assert.equal(receipt.action, 'pause');
      assert.equal(receipt.binding.operationId, call.params['operationId']);
      assert.equal(receipt.binding.sequence, expectedSequence);
      assert.equal(receipt.data['chapterIndex'], chapterIndex);
    }
    const statusAfterPause = await coreStatus(fixture.cli, fixture.book);
    const pausedRows = statusAfterPause['chapters'] as Array<{ chapterIndex: number; state: string }>;
    assert.deepEqual(pausedRows.map(row => row.chapterIndex), [0, 1, 2],
      'paused status must report every chapter before state classification');
    const pausedStates = pausedRows.map(row => row.state);
    assert.ok(pausedStates.every(state => state === 'paused' || state === 'cached'),
      `paused download must not leave completed chapters: ${JSON.stringify(pausedStates)}`);
    assert.equal(pausedRows.find(row => row.chapterIndex === 0)?.state, 'paused',
      'the selected chapter must be genuinely paused before the directory retry');
    const unselectedPausedBefore = pausedRows.filter(row => row.chapterIndex !== 0 && row.state === 'paused');
    assert.ok(unselectedPausedBefore.length >= 1,
      'at least one unselected chapter must stay paused as the resume control');
    const statesBeforeRetry = new Map(pausedRows.map(row => [row.chapterIndex, row.state]));

    const prefetchCount = prefetchCalls(fixture).length;
    const pauseCount = pauseCalls.length;
    management.presentation.dispose();
    reopened = new SharedDownloadPresentation();
    reopened.open(fixture.runtime as never, 'cross-entry-pause-reopen', () => true, { kind: 'fresh', detailKey: '' },
      undefined, () => {}, [fixture.book]);
    const key = management.row.key;
    await waitFor(() => {
      const row = reopened!.paint.rows.find(candidate => candidate.key === key);
      return row !== undefined && row.confirmed && row.ready;
    }, 'reopened management page must hydrate the paused book');
    await fixture.coordinator.reconcileReceipts();
    assert.equal(prefetchCalls(fixture).length, prefetchCount, 'reopening must not dispatch a duplicate prefetch');
    assert.equal(fixture.wire.filter(call => call.method === 'cache.download.pause').length, pauseCount,
      'reopening must not dispatch duplicate pause controls');

    const resumed = Promise.withResolvers<number[]>();
    const unsubscribe = fixture.coordinator.subscribe(snapshot => {
      const job = snapshot.jobs.find(candidate => candidate.bookId === fixture.book.bookId);
      if (job?.status === 'paused' && job.completedChapters === 1 && !job.pausedIndexes.includes(0)) {
        resumed.resolve(job.pausedIndexes);
      }
    });
    const directory = makeDirectory(fixture, textSession(fixture.book, 3, fixture.sourceVersion));
    try {
      directory.operations.downloadChapter(0);
      const stillPaused = await waitForSignal(resumed.promise, 'the selected chapter must complete, leaving the other chapters paused');
      assert.deepEqual(stillPaused, unselectedPausedBefore.map(row => row.chapterIndex));
    } finally {
      unsubscribe();
    }
    const prefetches = prefetchCalls(fixture);
    assert.equal(prefetches.length, 2, 'directory retry must send exactly one new prefetch operation');
    assert.notEqual(prefetches[1].params['operationId'], prefetches[0].params['operationId']);
    assert.deepEqual(prefetches[1].params['chapterRange'], [0, 1]);
    const resumeCalls = fixture.wire.filter(candidate => candidate.method === 'cache.download.resume');
    assert.deepEqual(resumeCalls.map(call => call.params['chapterIndex']), [0],
      'directory retry must resume only the selected chapter; unselected paused chapters must stay untouched');
    const resumeCall = resumeCalls[0];
    assert.equal(resumeCall.params['sourceId'], fixture.book.sourceId);
    assert.equal(resumeCall.params['bookId'], fixture.book.bookId);
    const resumeHeads = resumeQueryHeads.get(0) ?? [];
    assert.equal(resumeHeads.length, 1, 'selected chapter resume must read its own (source, book, chapterIndex) head');
    const resumeHead = resumeHeads[0];
    const expectedResumeSequence = (resumeHead?.sequence ?? 0) + 1;
    assert.equal(resumeCall.params['sequence'], expectedResumeSequence,
      'resume sequence must advance the selected chapter independent head');
    assert.equal(typeof resumeCall.params['operationId'], 'string');
    assert.ok(String(resumeCall.params['operationId']).endsWith(`/${expectedResumeSequence}`));
    assert.deepEqual(Array.from(resumeQueryHeads.keys()), [0],
      'unselected chapters must not issue a resume head query');
    const { data: resumeReceiptData } = await fixture.cli.request('cache.download.operation.query', {
      sourceId: fixture.book.sourceId, bookId: fixture.book.bookId, action: 'resume',
      chapterIndex: 0, operationId: String(resumeCall.params['operationId']),
    });
    const resumeReceipt = resumeReceiptData['receipt'] as {
      phase: string; action: string; binding: { operationId: string; sequence: number }; data: JsonObject;
    };
    assert.equal(resumeReceipt.phase, 'settled');
    assert.equal(resumeReceipt.action, 'resume');
    assert.equal(resumeReceipt.binding.operationId, resumeCall.params['operationId']);
    assert.equal(resumeReceipt.binding.sequence, expectedResumeSequence);
    assert.equal(resumeReceipt.data['chapterIndex'], 0);
    const finalStatus = await coreStatus(fixture.cli, fixture.book);
    const finalRows = finalStatus['chapters'] as Array<{ chapterIndex: number; state: string }>;
    assert.deepEqual(finalRows.map(row => row.chapterIndex), [0, 1, 2],
      'final status must report every chapter before state classification');
    const finalStates = new Map(finalRows.map(row => [row.chapterIndex, row.state]));
    assert.equal(finalStates.get(0), 'completed');
    for (const row of pausedRows) {
      if (row.chapterIndex === 0) continue;
      assert.equal(finalStates.get(row.chapterIndex), statesBeforeRetry.get(row.chapterIndex),
        `unselected chapter ${row.chapterIndex} state must stay unchanged after selected-chapter retry`);
    }
    for (const control of unselectedPausedBefore) {
      assert.equal(finalStates.get(control.chapterIndex), 'paused',
        `unselected paused chapter ${control.chapterIndex} must remain paused`);
    }
  } finally {
    releasePrefetch.resolve();
    reopened?.dispose();
    management.presentation.dispose();
  }
});

test('a changed source version rejects both directory and management-page downloads with no new writes', async (t) => {
  const fixture = await openFixture(t, { chapterCount: 3 });
  const management = await openPresentation(fixture);
  try {
    await fixture.cli.request('source.update', {
      sourceId: fixture.book.sourceId,
      enabled: true,
      expectedSourceVersion: fixture.sourceVersion,
    });
    const { data: sourceData } = await fixture.cli.request('source.list', { sourceId: fixture.book.sourceId });
    const changedVersion = (sourceData['sources'] as Array<{ sourceVersion: string }>)[0].sourceVersion;
    assert.notEqual(changedVersion, fixture.sourceVersion, 'source.update must advance the source version');
    fixture.wire.length = 0;

    const directory = makeDirectory(fixture, textSession(fixture.book, 3, fixture.sourceVersion));
    directory.operations.downloadChapter(1);
    await waitFor(() => directory.diagnostics.length === 1, 'directory must surface the source change');
    assert.match(directory.diagnostics[0].message, /书源上下文已变化/);
    assert.deepEqual(directory.feedback, ['下载失败：请稍后重试。']);
    assert.equal(directory.opened.length, 0);

    const pageFeedback: string[] = [];
    await management.presentation.operate(management.identity, 'download', [management.row], undefined,
      (message: string) => pageFeedback.push(message));
    assert.deepEqual(pageFeedback, ['请稍后重试。']);
    const writes = fixture.wire.filter(call => call.method === 'cache.book.prefetch' ||
      call.method === 'cache.download.pause' || call.method === 'cache.download.resume' ||
      call.method === 'cache.download.cancel' || call.method === 'cache.chapter.materialization.report' ||
      call.method === 'cache.download.operation.settle');
    assert.deepEqual(writes, [], 'a stale source context must not dispatch download writes');
    assert.equal(prefetchCalls(fixture).length, 0);
    assert.equal(fixture.coordinator.job(fixture.book.sourceId, fixture.book.bookId), undefined);
    assert.equal(fixture.coordinator.snapshot().jobs.some(job => job.bookId === fixture.book.bookId), false);
  } finally {
    management.presentation.dispose();
  }
});

test('cold start recovery after a cancelled management-page download dispatches no duplicate writes', async (t) => {
  const prefetchEntered = Promise.withResolvers<void>();
  const releasePrefetch = Promise.withResolvers<void>();
  const cancelDispatched = Promise.withResolvers<void>();
  let heldPrefetch = false;
  const first = await openFixture(t, {
    chapterCount: 3,
    removeOnClose: false,
    beforeDispatch(method) {
      if (method === 'cache.download.cancel') cancelDispatched.resolve();
    },
    onResult(method) {
      if (method === 'cache.book.prefetch' && !heldPrefetch) {
        heldPrefetch = true;
        prefetchEntered.resolve();
        return releasePrefetch.promise;
      }
    },
  });
  const dataDirectory = first.dataDirectory;
  const bookId = first.book.bookId;
  const management = await openPresentation(first);
  try {
    await management.presentation.operate(management.identity, 'download', [management.row], undefined, () => {});
    await waitForSignal(prefetchEntered.promise, 'management download must dispatch prefetch before cancellation');
    await waitFor(() => management.presentation.paint.jobs.some(job =>
      job.bookId === bookId && job.status === 'downloading'), 'job must be active before cancellation');
    const cancelPromise = management.presentation.operate(management.identity, 'cancel', [management.row], undefined, () => {});
    await waitForSignal(cancelDispatched.promise, 'cancel control must be dispatched');
    releasePrefetch.resolve();
    await cancelPromise;
    await waitFor(() => first.coordinator.job(first.book.sourceId, bookId)?.status === 'cancelled',
      'cancelled job must reach its terminal state');
  } finally {
    releasePrefetch.resolve();
    management.presentation.dispose();
  }
  assert.equal(prefetchCalls(first).length, 1);
  const originalId = prefetchCalls(first)[0].params['operationId'];
  assert.ok(typeof originalId === 'string' && originalId.length > 0);
  assert.ok(first.wire.filter(call => call.method === 'cache.download.cancel').length >= 1);
  await first.close();

  const restarted = await openFixture(t, { directory: dataDirectory, seed: false, chapterCount: 3, bookId });
  const cleanupErrors: Error[] = [];
  await restarted.bridge.recoverAfterStartup(() => true, error => cleanupErrors.push(error));
  assert.deepEqual(cleanupErrors, []);
  assert.equal(restarted.coordinator.snapshot().error, '', 'startup must finish without a receipt recovery error');
  // Observe startup itself, before a manual status query or opening the page can read the book.
  const startupQueries = restarted.wire.filter(call => call.method === 'cache.download.operation.query' &&
    call.params['sourceId'] === first.book.sourceId && call.params['bookId'] === bookId &&
    call.params['action'] === 'prefetch');
  const headIndex = startupQueries.findIndex(call => call.params['operationId'] === undefined);
  assert.ok(headIndex >= 0, 'startup must read the prefetch head of the cancelled book');
  assert.ok(startupQueries.slice(headIndex + 1).some(call => call.params['operationId'] === originalId),
    'startup must resolve the exact prefetch receipt of the cancelled book');
  assert.equal(prefetchCalls(restarted).length, 0, 'cold start must not replay the prefetch');
  assert.equal(restarted.wire.filter(call => call.method === 'cache.download.cancel').length, 0,
    'cold start must not replay cancel controls');
  assert.equal(restarted.wire.filter(call => call.method === 'cache.download.pause' ||
    call.method === 'cache.download.resume').length, 0);
  const status = await coreStatus(restarted.cli, restarted.book);
  const stateRows = status['chapters'] as Array<{ chapterIndex: number; state: string }>;
  assert.deepEqual(stateRows.map(row => row.chapterIndex), [0, 1, 2],
    'cold-start status must report every chapter before state classification');
  const states = stateRows.map(row => row.state);
  assert.ok(states.every(state => state === 'cancelled' || state === 'cached'),
    `cold start must preserve the cancelled terminal state: ${JSON.stringify(states)}`);
  const reopened = await openPresentation(restarted);
  try {
    const key = JSON.stringify([restarted.book.sourceId, bookId]);
    const row = reopened.presentation.paint.rows.find(candidate => candidate.key === key)!;
    assert.equal(row.chapters.some(chapter => chapter.saved), false);
  } finally {
    reopened.presentation.dispose();
  }
});

interface ClearDirectoryEntry {
  index: number;
  title: string;
  url?: string;
  navigable?: boolean;
  downloadState?: string;
  bookmarks?: unknown[];
  [key: string]: unknown;
}

interface ClearOfflinePublish {
  operation?: {
    action?: string;
    sourceId?: string;
    bookId?: string;
    chapterIndex?: number;
    generation?: number;
    materialization?: string;
    operationFailure?: string;
    canContinueOriginal?: boolean;
    canDiscardOriginal?: boolean;
    projection?: {
      receipt?: { confirmation?: string; readback?: string; fact?: string; message?: string };
      facts?: { fact?: string; canRetry?: boolean; blocked?: boolean; blockedReason?: string };
    };
  };
  busy: boolean;
}

function clearTextSession(book: ShelfBook, count: number, sourceVersion: string, catalogVersion: string) {
  return { ...textSession(book, count, sourceVersion), catalogVersion };
}

function makeClearDirectory(
  fixture: Fixture,
  session: ReturnType<typeof textSession> & { catalogVersion?: string },
  chapterCount: number = 3,
  initialDownloadState: string = 'cached',
) {
  const feedback: string[] = [];
  const opened: string[] = [];
  const diagnostics: Error[] = [];
  const confirmations: Array<{ title: string; message: string }> = [];
  const replaced: ClearDirectoryEntry[][] = [];
  const offlinePublishes: ClearOfflinePublish[] = [];
  let entries: ClearDirectoryEntry[] = session.entries.slice(0, chapterCount).map(entry => ({
    ...entry,
    downloadState: initialDownloadState,
    bookmarks: [],
  }));
  const scene = {
    owner: fixture.runtime,
    session,
    book: { ...session.identity, ...session.book },
    directoryVisible: true,
    retired: false,
    mount: 1,
    navigation: 2,
    presentation: 3,
    sessionGeneration: 4,
    foreground: true,
    acceptsProjection: true,
    reading: false,
    offlineBusy: false,
  };
  const operations = new ReaderDirectoryOperations({
    scene: () => scene as never,
    ownsRuntime: (owner: unknown) => owner === fixture.runtime,
    currentEntries: () => entries,
    replaceEntries: (next: ClearDirectoryEntry[]) => {
      entries = next.map(entry => ({ ...entry }));
      replaced.push(entries.map(entry => ({ ...entry })));
    },
    publishBookmarks() {},
    publishBookmarkAdmission() {},
    publishOffline: (operation: unknown, busy: boolean) => {
      offlinePublishes.push({ operation: operation as ClearOfflinePublish['operation'], busy });
    },
    refreshMangaDirectory() {},
    feedback: (message: string) => feedback.push(message),
    openDownloadProgress: (key: string) => opened.push(key),
    canExitReader: () => true,
    afterReaderExitInDetail: (action: () => void) => action(),
    confirmOfflineClear: (title: string, message: string, accept: () => void, current: () => boolean) => {
      confirmations.push({ title, message });
      if (current()) accept();
    },
    diagnostic: (_kind: string, error: Error) => diagnostics.push(error),
  } as never);
  return {
    operations,
    feedback,
    opened,
    diagnostics,
    confirmations,
    replaced,
    offlinePublishes,
    currentEntries: () => entries,
    presentationId: (): string => operations.presentationId(scene as never),
  };
}

function installBackgroundAcquisition(fixture: Fixture): void {
  const request = (method: string, params: JsonObject, options?: unknown): Promise<unknown> =>
    fixture.runtime.request(method, params, options as never);
  Object.assign(fixture.runtime, {
    bookAcquisitions: () => ({
      currentSourceVersion: async () => fixture.sourceVersion,
      request,
    }),
  });
}

async function openColdPresentation(fixture: Fixture) {
  const presentation = new SharedDownloadPresentation();
  const identity = 'cross-entry-cold-management';
  const key = JSON.stringify([fixture.book.sourceId, fixture.book.bookId]);
  presentation.open(fixture.runtime as never, identity, () => true, { kind: 'fresh', detailKey: '' },
    undefined, () => {}, [fixture.book]);
  await waitFor(() => {
    const row = presentation.paint.rows.find(candidate => candidate.key === key);
    return row !== undefined && row.confirmed && !presentation.paint.loading;
  }, 'cold management page must confirm the book row');
  const row = presentation.paint.rows.find(candidate => candidate.key === key)!;
  return { presentation, identity, row, key };
}

async function assertCommittedWholeBookClear(
  fixture: Fixture,
  catalogVersion: string,
  committed: JsonObject | undefined,
): Promise<{ clearParams: JsonObject; settleParams: JsonObject }> {
  const clears = fixture.wire.filter(call => call.method === 'cache.clear');
  assert.equal(clears.length, 1, 'whole-book clear must submit exactly once');
  const clearParams = clears[0].params;
  assert.equal(clearParams['scope'], 'book');
  assert.equal(clearParams['sourceId'], fixture.book.sourceId);
  assert.equal(clearParams['bookId'], fixture.book.bookId);
  assert.equal(clearParams['expectedCatalogVersion'], catalogVersion,
    'clear must target the book and catalog version seeded for the directory');
  assert.equal(clearParams['sequence'], 1);
  assert.equal(typeof clearParams['operationId'], 'string');
  assert.match(String(clearParams['operationId']), /^[0-9a-f-]{36}\/1$/);
  assert.equal(committed?.['scope'], 'book');
  assert.equal(committed?.['chapterEntriesRemoved'], 3);
  assert.equal(committed?.['queueEntriesRemoved'], 0);
  assert.ok(Number(committed?.['removedContentBytes'] ?? 0) > 0);
  assert.ok(Number(committed?.['cacheEntriesRemoved'] ?? 0) >= 1);
  const queries = fixture.wire.filter(call => call.method === 'cache.clear.operation.query' &&
    call.params['operationId'] !== undefined);
  assert.equal(queries.length, 1, 'lost reply must query the original clear operation exactly once');
  assert.equal(queries[0].params['operationId'], clearParams['operationId']);
  assert.deepEqual(queries[0].params['expected'], clearParams);
  const settles = fixture.wire.filter(call => call.method === 'cache.clear.operation.settle');
  assert.equal(settles.length, 1, 'lost reply must settle the original clear operation exactly once');
  const settleParams = settles[0].params;
  assert.equal(settleParams['operationId'], clearParams['operationId']);
  assert.equal(settleParams['sequence'], clearParams['sequence']);
  assert.match(String(settleParams['payloadFingerprint']), /^[0-9a-f]{64}$/);
  const { data } = await fixture.cli.request('cache.clear.operation.query', {
    operationId: String(clearParams['operationId']),
  });
  const receipt = data['receipt'] as {
    phase?: string;
    binding?: { operationId?: string; sequence?: number; payloadFingerprint?: string };
  };
  assert.equal(receipt.phase, 'settled');
  assert.equal(receipt.binding?.operationId, clearParams['operationId']);
  assert.equal(receipt.binding?.sequence, clearParams['sequence']);
  assert.equal(receipt.binding?.payloadFingerprint, settleParams['payloadFingerprint']);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 1);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.settle').length, 1);
  return { clearParams, settleParams };
}

async function assertColdOpenAfterRecache(
  t: TestContext,
  dataDirectory: string,
  bookId: string,
  catalogVersion: string,
): Promise<Fixture> {
  const restarted = await openFixture(t, { directory: dataDirectory, seed: false, chapterCount: 3, bookId });
  installBackgroundAcquisition(restarted);
  const cleanupErrors: Error[] = [];
  await restarted.bridge.recoverAfterStartup(() => true, error => cleanupErrors.push(error));
  assert.deepEqual(cleanupErrors, []);
  const coldSession = clearTextSession(restarted.book, 3, restarted.sourceVersion, catalogVersion);
  const coldDirectory = makeClearDirectory(restarted, coldSession, 3, 'missing');
  coldDirectory.operations.loadDirectory();
  await waitFor(() => coldDirectory.replaced.some(entries => entries.length === 3 &&
    entries.every(entry => entry.downloadState === 'completed' || entry.downloadState === 'cached')),
  'cold directory must load the re-cached projection');
  const cold = await openPresentation(restarted);
  try {
    assert.equal(cold.row.ready, true);
    assert.equal(cold.row.error, '');
    assert.equal(cold.row.chapters.length, 3);
    assert.ok(cold.row.chapters.every(chapter => chapter.state === 'completed' || chapter.state === 'cached'));
  } finally {
    cold.presentation.dispose();
  }
  const status = await coreStatus(restarted.cli, restarted.book);
  assert.equal(status['tocAvailable'], true);
  const chapters = status['chapters'] as Array<{ chapterIndex: number; state: string }>;
  assert.deepEqual(chapters.map(row => row.chapterIndex), [0, 1, 2]);
  assert.ok(chapters.every(row => row.state === 'completed' || row.state === 'cached'));
  assert.equal(restarted.wire.filter(call => call.method.startsWith('cache.clear')).length, 0,
    'cold open must not delete or reconcile the re-cached book again');
  return restarted;
}

test('directory and management clear commit the whole-book text cache once from the reading directory when the reply is lost', async (t) => {
  let clearDispatches = 0;
  let committed: JsonObject | undefined;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    removeOnClose: false,
    onResult(method, _params, event) {
      if (method === 'cache.clear') {
        clearDispatches += 1;
        committed = structuredClone((event as { data?: JsonObject }).data ?? {});
        throw new Error('response lost after Core committed cache.clear');
      }
    },
  });
  const dataDirectory = fixture.dataDirectory;
  const bookId = fixture.book.bookId;
  const bookSeed = { sourceId: fixture.book.sourceId, bookId, title: fixture.book.title, author: fixture.book.author };
  try {
    const statusBefore = await coreStatus(fixture.cli, fixture.book);
    assert.equal(statusBefore['tocAvailable'], true);
    const catalogVersion = String(statusBefore['catalogVersion'] ?? '');
    assert.ok(catalogVersion.length > 0, 'seeded book must expose a catalog version');
    const session = clearTextSession(fixture.book, 3, fixture.sourceVersion, catalogVersion);
    const directory = makeClearDirectory(fixture, session, 3);
    fixture.wire.length = 0;

    directory.operations.requestClearOffline();
    assert.equal(directory.confirmations.length, 1);
    assert.equal(directory.confirmations[0].title, '清除本书离线内容');
    assert.equal(directory.confirmations[0].message, '将删除本书已下载的正文和图片，书架、阅读进度与书签不会受影响。');
    await waitFor(() => directory.offlinePublishes.some(entry =>
      entry.operation?.action === 'clear' && entry.operation?.materialization === 'succeeded' && !entry.busy),
    'directory whole-book clear must finish through the lost reply');

    assert.equal(clearDispatches, 1);
    await assertCommittedWholeBookClear(fixture, catalogVersion, committed);
    assert.deepEqual(directory.feedback, []);
    assert.deepEqual(directory.diagnostics, []);
    const projected = directory.currentEntries();
    assert.equal(projected.length, 3);
    assert.ok(projected.every(entry => entry.downloadState === 'missing'),
      `directory projection must mark cleared chapters missing: ${JSON.stringify(projected.map(entry => entry.downloadState))}`);
    const lastPublish = directory.offlinePublishes.filter(entry => entry.operation?.action === 'clear').at(-1);
    assert.equal(lastPublish?.operation?.projection?.receipt?.confirmation, 'confirmed');
    assert.equal(lastPublish?.operation?.projection?.receipt?.readback, 'succeeded');
    assert.equal(lastPublish?.busy, false);
    const statusAfter = await coreStatus(fixture.cli, fixture.book);
    assert.equal(statusAfter['tocAvailable'], false);
    assert.equal(statusAfter['cachedCount'], 0);
    assert.deepEqual(statusAfter['chapters'], []);
    assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 1);

    await installDownloadCatalog(fixture.cli, bookSeed, 3);
    for (let index = 0; index < 3; index += 1) {
      await cacheDownloadChapter(fixture.cli, bookSeed, index, `Recached body ${index}`);
    }
    const reinstalled = await coreStatus(fixture.cli, fixture.book);
    assert.equal(reinstalled['tocAvailable'], true);
    const recacheCatalogVersion = String(reinstalled['catalogVersion'] ?? '');
    assert.ok(recacheCatalogVersion.length > 0);
    const recacheDirectory = makeClearDirectory(fixture,
      clearTextSession(fixture.book, 3, fixture.sourceVersion, recacheCatalogVersion), 3, 'missing');
    fixture.wire.length = 0;
    const recacheDone = Promise.withResolvers<void>();
    const stopRecache = fixture.coordinator.subscribe(snapshot => {
      const job = snapshot.jobs.find(candidate => candidate.bookId === bookId);
      if (job?.status === 'completed' || job?.status === 'failed') recacheDone.resolve();
    });
    try {
      recacheDirectory.operations.downloadBook();
      await waitForSignal(recacheDone.promise, 'directory re-cache after clear must settle');
    } finally {
      stopRecache();
    }
    assert.equal(fixture.coordinator.job(fixture.book.sourceId, bookId)?.status, 'completed');
    assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 0,
      're-caching the cleared book must not delete it again');
    const recached = await coreStatus(fixture.cli, fixture.book);
    assert.equal(recached['tocAvailable'], true);
    const recachedChapters = recached['chapters'] as Array<{ chapterIndex: number; state: string }>;
    assert.deepEqual(recachedChapters.map(row => row.chapterIndex), [0, 1, 2]);
    assert.ok(recachedChapters.every(row => row.state === 'completed' || row.state === 'cached'));

    await fixture.close();
    await assertColdOpenAfterRecache(t, dataDirectory, bookId, String(recached['catalogVersion'] ?? recacheCatalogVersion));
    assert.equal(clearDispatches, 1);
  } finally {
    await fixture.close();
  }
});

test('directory and management clear commit the whole-book text cache once from the management page when the reply is lost', async (t) => {
  let clearDispatches = 0;
  let committed: JsonObject | undefined;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    removeOnClose: false,
    onResult(method, _params, event) {
      if (method === 'cache.clear') {
        clearDispatches += 1;
        committed = structuredClone((event as { data?: JsonObject }).data ?? {});
        throw new Error('response lost after Core committed cache.clear');
      }
    },
  });
  const dataDirectory = fixture.dataDirectory;
  const bookId = fixture.book.bookId;
  const bookSeed = { sourceId: fixture.book.sourceId, bookId, title: fixture.book.title, author: fixture.book.author };
  const management = await openPresentation(fixture);
  try {
    const statusBefore = await coreStatus(fixture.cli, fixture.book);
    assert.equal(statusBefore['tocAvailable'], true);
    const catalogVersion = String(statusBefore['catalogVersion'] ?? '');
    assert.ok(catalogVersion.length > 0, 'seeded book must expose a catalog version');
    assert.equal(management.row.catalogVersion, catalogVersion,
      'management row must carry the seeded catalog version');
    fixture.wire.length = 0;

    const feedback: string[] = [];
    await management.presentation.operate(management.identity, 'delete', [management.row], undefined,
      (message: string) => feedback.push(message));

    assert.equal(clearDispatches, 1);
    await assertCommittedWholeBookClear(fixture, catalogVersion, committed);
    assert.deepEqual(feedback, []);
    const clearedRow = management.presentation.paint.rows.find(row => row.key === management.row.key)!;
    assert.equal(clearedRow.error, '');
    assert.equal(clearedRow.confirmed, true);
    assert.equal(clearedRow.ready, false);
    assert.equal(clearedRow.chapters.length, 0);
    const statusAfter = await coreStatus(fixture.cli, fixture.book);
    assert.equal(statusAfter['tocAvailable'], false);
    assert.equal(statusAfter['cachedCount'], 0);
    assert.deepEqual(statusAfter['chapters'], []);
    assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 1);
    management.presentation.dispose();

    await installDownloadCatalog(fixture.cli, bookSeed, 3);
    for (let index = 0; index < 3; index += 1) {
      await cacheDownloadChapter(fixture.cli, bookSeed, index, `Recached body ${index}`);
    }
    const refreshed = await openPresentation(fixture);
    try {
      fixture.wire.length = 0;
      const recacheDone = Promise.withResolvers<void>();
      const stopRecache = fixture.coordinator.subscribe(snapshot => {
        const job = snapshot.jobs.find(candidate => candidate.bookId === bookId);
        if (job?.status === 'completed' || job?.status === 'failed') recacheDone.resolve();
      });
      try {
        await refreshed.presentation.operate(refreshed.identity, 'download', [refreshed.row], undefined, () => {});
        await waitForSignal(recacheDone.promise, 'management re-cache after clear must settle');
      } finally {
        stopRecache();
      }
      assert.equal(fixture.coordinator.job(fixture.book.sourceId, bookId)?.status, 'completed');
      assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 0,
        're-caching the cleared book must not delete it again');
      const recached = await coreStatus(fixture.cli, fixture.book);
      assert.equal(recached['tocAvailable'], true);
      const recachedChapters = recached['chapters'] as Array<{ chapterIndex: number; state: string }>;
      assert.deepEqual(recachedChapters.map(row => row.chapterIndex), [0, 1, 2]);
      assert.ok(recachedChapters.every(row => row.state === 'completed' || row.state === 'cached'));
      refreshed.presentation.dispose();
      await fixture.close();
      await assertColdOpenAfterRecache(t, dataDirectory, bookId, String(recached['catalogVersion'] ?? catalogVersion));
      assert.equal(clearDispatches, 1);
    } finally {
      refreshed.presentation.dispose();
    }
  } finally {
    management.presentation.dispose();
    await fixture.close();
  }
});

test('whole-book clear then re-download from an empty cache requests one contiguous prefetch range and fails closed without HttpExecute', async (t) => {
  let clearDispatches = 0;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    onResult(method) {
      if (method === 'cache.clear') {
        clearDispatches += 1;
        throw new Error('response lost after Core committed cache.clear');
      }
    },
  });
  const bookId = fixture.book.bookId;
  const bookSeed = { sourceId: fixture.book.sourceId, bookId, title: fixture.book.title, author: fixture.book.author };
  const statusBefore = await coreStatus(fixture.cli, fixture.book);
  const catalogVersion = String(statusBefore['catalogVersion'] ?? '');
  assert.ok(catalogVersion.length > 0, 'seeded book must expose a catalog version');
  const directory = makeClearDirectory(fixture,
    clearTextSession(fixture.book, 3, fixture.sourceVersion, catalogVersion), 3);
  fixture.wire.length = 0;
  directory.operations.requestClearOffline();
  await waitFor(() => directory.offlinePublishes.some(entry =>
    entry.operation?.action === 'clear' && entry.operation?.materialization === 'succeeded' && !entry.busy),
  'directory whole-book clear must settle through the lost reply');
  assert.equal(clearDispatches, 1);
  const cleared = await coreStatus(fixture.cli, fixture.book);
  assert.equal(cleared['tocAvailable'], false);
  assert.equal(cleared['cachedCount'], 0);
  assert.deepEqual(cleared['chapters'], []);

  await installDownloadCatalog(fixture.cli, bookSeed, 3);
  const reinstalled = await coreStatus(fixture.cli, fixture.book);
  assert.equal(reinstalled['tocAvailable'], true);
  assert.equal(reinstalled['cachedCount'], 0);
  const reinstalledChapters = reinstalled['chapters'] as Array<{ chapterIndex: number; state: string; cachedBytes?: number }>;
  assert.deepEqual(reinstalledChapters.map(row => row.chapterIndex), [0, 1, 2]);
  assert.ok(reinstalledChapters.every(row => row.state === 'missing' && (row.cachedBytes ?? 0) === 0),
    `catalog reinstall must leave an empty cache: ${JSON.stringify(reinstalledChapters)}`);

  // reader-cli never registers HostCapability::HttpExecute. Advertise every
  // other host capability so Core fails the HTTP chapter fetch closed instead
  // of waiting for a Host callback the CLI cannot answer.
  const registration = await fixture.cli.request('runtime.setHostCapabilities', {
    capabilities: [
      'manga.resource.transfer', 'host.smoke.echo', 'cookie.get', 'cookie.set',
      'webview.evaluateJavaScript', 'file.read', 'file.write', 'cache.get', 'cache.put',
      'log.emit', 'time.now', 'system.info', 'persistence.get', 'persistence.put',
      'media.download', 'browser.interactive', 'captcha.verify', 'source.action',
    ],
    platform: 'host-test',
  });
  assert.equal(registration.data['applied'], true);

  const recacheCatalogVersion = String(reinstalled['catalogVersion'] ?? '');
  assert.ok(recacheCatalogVersion.length > 0);
  const recacheDirectory = makeClearDirectory(fixture,
    clearTextSession(fixture.book, 3, fixture.sourceVersion, recacheCatalogVersion), 3, 'missing');
  fixture.wire.length = 0;
  const done = Promise.withResolvers<void>();
  const stop = fixture.coordinator.subscribe(snapshot => {
    const job = snapshot.jobs.find(candidate => candidate.bookId === bookId);
    if (job?.status === 'completed' || job?.status === 'failed') done.resolve();
  });
  try {
    recacheDirectory.operations.downloadBook();
    await waitForSignal(done.promise, 're-download without HttpExecute must settle honestly');
  } finally {
    stop();
  }
  const job = fixture.coordinator.job(fixture.book.sourceId, bookId);
  assert.equal(job?.status, 'failed',
    'reader-cli without http.execute must not fabricate a completed re-download');
  assert.ok((job?.error ?? '').length > 0, 'failed re-download must keep an error for retry');
  assert.deepEqual(prefetchCalls(fixture).map(call => call.params['chapterRange']), [[0, 3]],
    'three contiguous missing chapters must be requested as one prefetch range');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 0,
    'real re-download must not clear the book again');
  const unmaterialized = await coreStatus(fixture.cli, fixture.book);
  assert.equal(unmaterialized['tocAvailable'], true);
  assert.equal(unmaterialized['cachedCount'], 0);
  const unmaterializedChapters = unmaterialized['chapters'] as Array<{ chapterIndex: number; state: string; cachedBytes?: number }>;
  assert.deepEqual(unmaterializedChapters.map(row => row.chapterIndex), [0, 1, 2]);
  assert.ok(unmaterializedChapters.every(row =>
    row.state !== 'completed' && row.state !== 'cached' && (row.cachedBytes ?? 0) === 0),
  `failed re-download must not report completed chapters: ${JSON.stringify(unmaterializedChapters)}`);
});

test('whole-book clear then real re-download from an empty cache materializes every chapter from Core inline input', async (t) => {
  let clearDispatches = 0;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    onResult(method) {
      if (method === 'cache.clear') {
        clearDispatches += 1;
        throw new Error('response lost after Core committed cache.clear');
      }
    },
  });
  const bookId = fixture.book.bookId;
  const bookUrl = `https://example.test/${bookId}`;
  const statusBefore = await coreStatus(fixture.cli, fixture.book);
  const catalogVersion = String(statusBefore['catalogVersion'] ?? '');
  assert.ok(catalogVersion.length > 0, 'seeded book must expose a catalog version');
  const directory = makeClearDirectory(fixture,
    clearTextSession(fixture.book, 3, fixture.sourceVersion, catalogVersion), 3);
  fixture.wire.length = 0;
  directory.operations.requestClearOffline();
  await waitFor(() => directory.offlinePublishes.some(entry =>
    entry.operation?.action === 'clear' && entry.operation?.materialization === 'succeeded' && !entry.busy),
  'directory whole-book clear must settle through the lost reply');
  assert.equal(clearDispatches, 1);
  const cleared = await coreStatus(fixture.cli, fixture.book);
  assert.equal(cleared['tocAvailable'], false);
  assert.equal(cleared['cachedCount'], 0);
  assert.deepEqual(cleared['chapters'], []);

  // Reinstall only the catalog with inline `data:` bodies so Core can decode
  // the cleared chapters without a Host HttpExecute callback. Do not pre-cache
  // any chapter; the re-download itself must materialize every body.
  const inlineUrls = Array.from({ length: 3 }, (_, index) =>
    `data:text/html,${encodeURIComponent(`<article>Recached body ${index}</article>`)}`);
  await fixture.cli.request('book.detail', {
    sourceId: fixture.book.sourceId, book: { bookId, title: fixture.book.title, author: fixture.book.author },
    bookUrl, detailResponse: '<main>Book detail</main>',
  });
  const tocResponse = `<ol>${inlineUrls.map((url, index) =>
    `<li><a href="${url}">Chapter ${index}</a></li>`).join('')}</ol>`;
  const { data: tocData } = await fixture.cli.request('book.toc', {
    sourceId: fixture.book.sourceId, bookId, tocUrl: bookUrl, tocResponse,
  });
  assert.equal(tocData['catalogInstalled'], true);
  assert.equal((tocData['toc'] as unknown[]).length, 3);
  const reinstalled = await coreStatus(fixture.cli, fixture.book);
  assert.equal(reinstalled['tocAvailable'], true);
  assert.equal(reinstalled['cachedCount'], 0);
  const reinstalledChapters = reinstalled['chapters'] as Array<{ chapterIndex: number; state: string; cachedBytes?: number }>;
  assert.deepEqual(reinstalledChapters.map(row => row.chapterIndex), [0, 1, 2]);
  assert.ok(reinstalledChapters.every(row => row.state === 'missing' && (row.cachedBytes ?? 0) === 0),
    `catalog reinstall must leave an empty cache: ${JSON.stringify(reinstalledChapters)}`);

  const recacheCatalogVersion = String(reinstalled['catalogVersion'] ?? '');
  assert.ok(recacheCatalogVersion.length > 0);
  const recacheSession = clearTextSession(fixture.book, 3, fixture.sourceVersion, recacheCatalogVersion);
  recacheSession.entries.forEach((entry, index) => { entry.url = inlineUrls[index]; });
  const recacheDirectory = makeClearDirectory(fixture, recacheSession, 3, 'missing');
  fixture.wire.length = 0;
  const done = Promise.withResolvers<void>();
  const stop = fixture.coordinator.subscribe(snapshot => {
    const job = snapshot.jobs.find(candidate => candidate.bookId === bookId);
    if (job?.status === 'completed' || job?.status === 'failed') done.resolve();
  });
  try {
    recacheDirectory.operations.downloadBook();
    await waitForSignal(done.promise, 'real re-download from the empty cache must settle');
  } finally {
    stop();
  }
  assert.equal(fixture.coordinator.job(fixture.book.sourceId, bookId)?.status, 'completed');
  assert.deepEqual(prefetchCalls(fixture).map(call => call.params['chapterRange']), [[0, 3]],
    'real re-download must prefetch every cleared chapter range as one contiguous range');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 0,
    'real re-download must not clear the book again');
  const recached = await coreStatus(fixture.cli, fixture.book);
  assert.equal(recached['tocAvailable'], true);
  const recachedChapters = recached['chapters'] as Array<{ chapterIndex: number; state: string; cachedBytes?: number }>;
  assert.deepEqual(recachedChapters.map(row => row.chapterIndex), [0, 1, 2]);
  assert.ok(recachedChapters.every(row => (row.state === 'completed' || row.state === 'cached') && (row.cachedBytes ?? 0) > 0),
    `re-downloaded chapters must contain materialized bytes: ${JSON.stringify(recachedChapters)}`);
  for (let index = 0; index < 3; index += 1) {
    const { data } = await fixture.cli.request('chapter.content', {
      sourceId: fixture.book.sourceId, bookId, chapterIndex: index,
      chapterTitle: `Chapter ${index}`, chapterUrl: inlineUrls[index], cacheOnly: true,
    });
    assert.equal(typeof data['content'], 'string');
    assert.ok(String(data['content']).includes(`Recached body ${index}`),
      `chapter ${index} must be readable from the re-downloaded cache`);
  }
});

test('management clear readback failure after a committed clear keeps one clear and retry only rereads status', async (t) => {
  let failNextStatus = false;
  let statusFailures = 0;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    removeOnClose: false,
    onResult(method) {
      if (method === 'cache.clear') failNextStatus = true;
    },
    requestOverride(method, _params, _options, next) {
      if (method === 'cache.book.status' && failNextStatus) {
        failNextStatus = false;
        statusFailures += 1;
        return Promise.reject(new Error('status readback unavailable'));
      }
      return next();
    },
  });
  const dataDirectory = fixture.dataDirectory;
  const bookId = fixture.book.bookId;
  const management = await openPresentation(fixture);
  try {
    const statusBefore = await coreStatus(fixture.cli, fixture.book);
    assert.equal(statusBefore['tocAvailable'], true);
    const catalogVersion = String(statusBefore['catalogVersion'] ?? '');
    assert.equal(management.row.catalogVersion, catalogVersion);
    fixture.wire.length = 0;

    const feedback: string[] = [];
    await management.presentation.operate(management.identity, 'delete', [management.row], undefined,
      (message: string) => feedback.push(message));
    const key = management.row.key;
    await waitFor(() => {
      const entry = management.presentation.detailRecoveries.get(key);
      return entry !== undefined && entry.view.visible && entry.view.canRetry && !entry.busy;
    }, 'committed clear status readback failure must surface a retryable detail recovery');

    assert.equal(statusFailures, 1);
    const clearCalls = fixture.wire.filter(call => call.method === 'cache.clear');
    assert.equal(clearCalls.length, 1, 'management clear must submit exactly once');
    assert.equal(clearCalls[0].params['scope'], 'book');
    assert.equal(clearCalls[0].params['sourceId'], fixture.book.sourceId);
    assert.equal(clearCalls[0].params['bookId'], fixture.book.bookId);
    assert.equal(clearCalls[0].params['expectedCatalogVersion'], catalogVersion);
    assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.settle').length, 1);
    const { data: receiptData } = await fixture.cli.request('cache.clear.operation.query', {
      operationId: String(clearCalls[0].params['operationId']),
    });
    const receipt = receiptData['receipt'] as { phase?: string; binding?: { operationId?: string; sequence?: number } };
    assert.equal(receipt.phase, 'settled');
    assert.equal(receipt.binding?.operationId, clearCalls[0].params['operationId']);
    assert.equal(receipt.binding?.sequence, clearCalls[0].params['sequence']);
    const statusAfter = await coreStatus(fixture.cli, fixture.book);
    assert.equal(statusAfter['tocAvailable'], false);
    assert.equal(statusAfter['cachedCount'], 0);
    assert.deepEqual(statusAfter['chapters'], []);

    assert.deepEqual(feedback, []);
    const failedRow = management.presentation.paint.rows.find(row => row.key === key)!;
    assert.equal(failedRow.error, '请稍后重试。', 'failed readback must expose the retry hint');
    assert.equal(failedRow.confirmed, false);
    assert.equal(failedRow.ready, true);
    assert.equal(failedRow.chapters.length, 3);
    const recovery = management.presentation.detailRecoveries.get(key)!;
    assert.equal(recovery.view.message, failedRow.error);

    const writeMethods = new Set([
      'cache.clear', 'cache.clear.operation.settle', 'cache.book.prefetch',
      'cache.download.pause', 'cache.download.resume', 'cache.download.cancel',
      'cache.chapter.materialization.report',
    ]);
    const writesBeforeRetry = fixture.wire.filter(call => writeMethods.has(call.method)).length;
    const statusReadsBeforeRetry = fixture.wire.filter(call => call.method === 'cache.book.status').length;
    const clearQueriesBeforeRetry = fixture.wire.filter(call => call.method === 'cache.clear.operation.query').length;
    await management.presentation.retryDetailRefresh(management.identity, key, recovery.view.generation);
    const recovered = management.presentation.paint.rows.find(row => row.key === key)!;
    assert.equal(recovered.error, '');
    assert.equal(recovered.confirmed, true);
    assert.equal(recovered.ready, false);
    assert.equal(recovered.chapters.length, 0);
    assert.equal(management.presentation.detailRecoveries.get(key), undefined);
    assert.equal(fixture.wire.filter(call => writeMethods.has(call.method)).length, writesBeforeRetry,
      'readback retry must not dispatch any new write');
    assert.ok(fixture.wire.filter(call => call.method === 'cache.book.status').length > statusReadsBeforeRetry,
      'readback retry must reread status');
    assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.query').length, clearQueriesBeforeRetry,
      'readback retry must not reconcile the clear again');
    assert.deepEqual(feedback, []);
    management.presentation.dispose();
    await fixture.close();

    const restarted = await openFixture(t, { directory: dataDirectory, seed: false, chapterCount: 3, bookId });
    const cleanupErrors: Error[] = [];
    await restarted.bridge.recoverAfterStartup(() => true, error => cleanupErrors.push(error));
    assert.deepEqual(cleanupErrors, []);
    assert.equal(restarted.coordinator.snapshot().error, '');
    await restarted.coordinator.reconcileReceipts();
    const cold = await openColdPresentation(restarted);
    try {
      assert.equal(cold.row.error, '');
      assert.equal(cold.row.confirmed, true);
      assert.equal(cold.row.ready, false);
      assert.equal(cold.row.chapters.length, 0);
      assert.equal(restarted.wire.filter(call => call.method.startsWith('cache.clear')).length, 0,
        'cold open must not replay or delete the already-cleared book');
      const coldStatus = await coreStatus(restarted.cli, restarted.book);
      assert.equal(coldStatus['tocAvailable'], false);
      assert.equal(coldStatus['cachedCount'], 0);
      assert.deepEqual(coldStatus['chapters'], []);
    } finally {
      cold.presentation.dispose();
    }
  } finally {
    management.presentation.dispose();
    await fixture.close();
  }
});

test('management single-chapter clear with a lost reply clears only the selected chapter and cold start keeps other queued work', async (t) => {
  let clearDispatches = 0;
  let committed: JsonObject | undefined;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    removeOnClose: false,
    onResult(method, _params, event) {
      if (method === 'cache.clear') {
        clearDispatches += 1;
        committed = structuredClone((event as { data?: JsonObject }).data ?? {});
        throw new Error('response lost after Core committed chapter clear');
      }
    },
  });
  const dataDirectory = fixture.dataDirectory;
  const bookId = fixture.book.bookId;
  let management: Awaited<ReturnType<typeof openPresentation>> | undefined;
  try {
    const statusBefore = await coreStatus(fixture.cli, fixture.book);
    assert.equal(statusBefore['tocAvailable'], true);
    const catalogVersion = String(statusBefore['catalogVersion'] ?? '');
    assert.ok(catalogVersion.length > 0, 'seeded book must expose a catalog version');
    const directory = makeClearDirectory(fixture,
      clearTextSession(fixture.book, 3, fixture.sourceVersion, catalogVersion), 3);
    const jobDone = Promise.withResolvers<void>();
    const stop = fixture.coordinator.subscribe(snapshot => {
      const job = snapshot.jobs.find(candidate => candidate.bookId === bookId);
      if (job?.status === 'completed' || job?.status === 'failed') jobDone.resolve();
    });
    try {
      directory.operations.downloadChapter(1);
      await waitForSignal(jobDone.promise, 'single-chapter prefetch must settle before the clear');
    } finally {
      stop();
    }
    const afterDownload = await coreStatus(fixture.cli, fixture.book);
    assert.deepEqual((afterDownload['chapters'] as Array<{ state: string }>).map(row => row.state),
      ['cached', 'completed', 'cached']);

    management = await openPresentation(fixture);
    const selected = management.row.chapters.find(chapter => chapter.index === 0)!;
    assert.equal(selected.state, 'cached');
    fixture.wire.length = 0;
    const feedback: string[] = [];
    await management.presentation.operate(management.identity, 'delete', [management.row], [selected],
      (message: string) => feedback.push(message));
    assert.equal(clearDispatches, 1);
    assert.deepEqual(feedback, []);

    const clears = fixture.wire.filter(call => call.method === 'cache.clear');
    assert.equal(clears.length, 1, 'single-chapter clear must submit exactly once');
    const clearParams = clears[0].params;
    assert.equal(clearParams['scope'], 'chapter');
    assert.equal(clearParams['sourceId'], fixture.book.sourceId);
    assert.equal(clearParams['bookId'], bookId);
    assert.equal(clearParams['chapterIndex'], 0);
    assert.equal(clearParams['expectedCatalogVersion'], catalogVersion);
    assert.equal(clearParams['expectedChapterId'], downloadChapterUrl(bookId, 0));
    assert.equal(clearParams['sequence'], 1);
    assert.match(String(clearParams['operationId']), /^[0-9a-f-]{36}\/1$/);
    assert.equal(committed?.['scope'], 'chapter');
    assert.equal(committed?.['chapterEntriesRemoved'], 1);
    assert.equal(committed?.['queueEntriesRemoved'], 0);
    assert.ok(Number(committed?.['removedContentBytes'] ?? 0) > 0);
    const queries = fixture.wire.filter(call => call.method === 'cache.clear.operation.query' &&
      call.params['operationId'] !== undefined);
    assert.equal(queries.length, 1, 'lost reply must query the original chapter clear exactly once');
    assert.deepEqual(queries[0].params, { operationId: clearParams['operationId'], expected: clearParams });
    const settles = fixture.wire.filter(call => call.method === 'cache.clear.operation.settle');
    assert.equal(settles.length, 1, 'lost reply must settle the original chapter clear exactly once');
    assert.equal(settles[0].params['operationId'], clearParams['operationId']);
    assert.equal(settles[0].params['sequence'], 1);
    assert.match(String(settles[0].params['payloadFingerprint']), /^[0-9a-f]{64}$/);
    assert.equal(fixture.wire.filter(call => call.method === 'cache.download.cancel').length, 0,
      'clearing a cached chapter must not cancel other queue rows');
    const statusAfter = await coreStatus(fixture.cli, fixture.book);
    assert.deepEqual((statusAfter['chapters'] as Array<{ state: string }>).map(row => row.state),
      ['missing', 'completed', 'cached'], 'other download work must survive the single-chapter clear');
    const { data: receiptData } = await fixture.cli.request('cache.clear.operation.query', {
      operationId: String(clearParams['operationId']),
    });
    const receipt = receiptData['receipt'] as { phase?: string; binding?: { operationId?: string; sequence?: number } };
    assert.equal(receipt.phase, 'settled');
    assert.equal(receipt.binding?.operationId, clearParams['operationId']);
    assert.equal(receipt.binding?.sequence, 1);
    management.presentation.dispose();
    management = undefined;
    await fixture.close();

    const restarted = await openFixture(t, { directory: dataDirectory, seed: false, chapterCount: 3, bookId });
    installBackgroundAcquisition(restarted);
    const cleanupErrors: Error[] = [];
    await restarted.bridge.recoverAfterStartup(() => true, error => cleanupErrors.push(error));
    assert.deepEqual(cleanupErrors, []);
    assert.equal(restarted.coordinator.snapshot().error, '');
    await restarted.coordinator.reconcileReceipts();
    const coldStatus = await coreStatus(restarted.cli, restarted.book);
    assert.deepEqual((coldStatus['chapters'] as Array<{ state: string }>).map(row => row.state),
      ['missing', 'completed', 'cached']);
    assert.equal(restarted.wire.filter(call => call.method.startsWith('cache.clear')).length, 0,
      'cold open must not replay the settled chapter clear');
    assert.equal(restarted.wire.filter(call => call.method === 'cache.book.prefetch' ||
      call.method === 'cache.download.pause' || call.method === 'cache.download.resume' ||
      call.method === 'cache.download.cancel').length, 0,
      'cold open must not re-download or cancel the untouched chapters');
    const cold = await openColdPresentation(restarted);
    try {
      assert.equal(cold.row.error, '');
      assert.equal(cold.row.confirmed, true);
      assert.equal(cold.row.ready, true);
      assert.deepEqual(cold.row.chapters.slice().sort((left, right) => left.index - right.index)
        .map(chapter => [chapter.index, chapter.state]),
      [[0, 'missing'], [1, 'completed'], [2, 'cached']]);
    } finally {
      cold.presentation.dispose();
    }
    assert.equal(clearDispatches, 1);
  } finally {
    management?.presentation.dispose();
    await fixture.close();
  }
});

test('directory whole-book clear that is never dispatched keeps the cache intact and reports not dispatched before a clean retry', async (t) => {
  let clearAttempts = 0;
  let rejectNextClear = true;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    requestOverride(method, _params, _options, next) {
      if (method === 'cache.clear') {
        clearAttempts += 1;
        if (rejectNextClear) {
          rejectNextClear = false;
          return Promise.reject(new Error('IPC send failed before Core received cache.clear'));
        }
      }
      return next();
    },
  });
  const statusBefore = await coreStatus(fixture.cli, fixture.book);
  const catalogVersion = String(statusBefore['catalogVersion'] ?? '');
  assert.ok(catalogVersion.length > 0, 'seeded book must expose a catalog version');
  const directory = makeClearDirectory(fixture,
    clearTextSession(fixture.book, 3, fixture.sourceVersion, catalogVersion), 3);
  fixture.wire.length = 0;

  directory.operations.requestClearOffline();
  await waitFor(() => directory.offlinePublishes.some(entry =>
    entry.operation?.action === 'clear' && entry.operation?.materialization === 'failed' &&
    entry.operation?.projection?.receipt?.confirmation === 'undispatched' &&
    entry.operation?.projection?.receipt?.readback === 'succeeded' && !entry.busy),
  'undispatched clear must publish a not-dispatched receipt after canonical readback');
  assert.equal(clearAttempts, 1);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 0,
    'a rejected request before dispatch must not reach Core');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.query' &&
    call.params['operationId'] !== undefined).length, 0, 'an undispatched clear must not query an exact receipt');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.settle').length, 0);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.query' &&
    call.params['operationId'] === undefined).length, 1, 'the sequence head read precedes the rejected dispatch');
  const failed = directory.offlinePublishes.filter(entry => entry.operation?.action === 'clear').at(-1)!;
  assert.equal(failed.operation?.materialization, 'failed');
  assert.equal(failed.operation?.operationFailure, 'IPC send failed before Core received cache.clear');
  assert.equal(failed.operation?.projection?.receipt?.confirmation, 'undispatched');
  assert.equal(failed.operation?.projection?.receipt?.readback, 'succeeded');
  assert.equal(failed.operation?.projection?.receipt?.fact, 'notDispatched');
  assert.equal(failed.operation?.projection?.facts?.fact, 'notDispatched');
  assert.equal(failed.operation?.projection?.facts?.canRetry, true);
  assert.equal(failed.busy, false);
  assert.deepEqual(directory.feedback, ['缓存清理未完成：请稍后重试。']);
  assert.equal(directory.diagnostics.length, 1);
  assert.ok(directory.currentEntries().every(entry => entry.downloadState === 'cached'),
    'an undispatched clear must keep the canonical cached projection');
  const statusAfterFailure = await coreStatus(fixture.cli, fixture.book);
  assert.equal(statusAfterFailure['tocAvailable'], true);
  assert.deepEqual((statusAfterFailure['chapters'] as Array<{ state: string }>).map(row => row.state),
    ['cached', 'cached', 'cached']);
  const { data: headAfterFailure } = await fixture.cli.request('cache.clear.operation.query', {});
  assert.equal(headAfterFailure['head'], null, 'an undispatched clear must not advance the Core ledger');

  fixture.wire.length = 0;
  directory.operations.requestClearOffline();
  await waitFor(() => directory.offlinePublishes.some(entry =>
    entry.operation?.action === 'clear' && entry.operation?.materialization === 'succeeded' && !entry.busy),
  'a retry after an undispatched clear must succeed');
  assert.equal(clearAttempts, 2);
  const retriedClears = fixture.wire.filter(call => call.method === 'cache.clear');
  assert.equal(retriedClears.length, 1, 'the retry must submit the clear once');
  assert.equal(retriedClears[0].params['scope'], 'book');
  assert.equal(retriedClears[0].params['expectedCatalogVersion'], catalogVersion);
  assert.equal(retriedClears[0].params['sequence'], 1, 'the undispatched attempt must not consume a sequence');
  assert.match(String(retriedClears[0].params['operationId']), /^[0-9a-f-]{36}\/1$/);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.query' &&
    call.params['operationId'] !== undefined).length, 1);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.settle').length, 1);
  assert.deepEqual(directory.feedback, ['缓存清理未完成：请稍后重试。']);
  assert.equal(directory.diagnostics.length, 1);
  const statusAfterRetry = await coreStatus(fixture.cli, fixture.book);
  assert.equal(statusAfterRetry['tocAvailable'], false);
  assert.equal(statusAfterRetry['cachedCount'], 0);
  assert.deepEqual(statusAfterRetry['chapters'], []);
  assert.ok(directory.currentEntries().every(entry => entry.downloadState === 'missing'));
});

test('directory whole-book clear confirmed before a status readback failure keeps one clear and retry only rereads status', async (t) => {
  let failNextStatus = false;
  let statusFailures = 0;
  let statusRequests = 0;
  const rejectedStatusParams: JsonObject[] = [];
  const statusReadbacks: Array<{ params: JsonObject; data: JsonObject }> = [];
  const fixture = await openFixture(t, {
    chapterCount: 3,
    onResult(method) {
      if (method === 'cache.clear') failNextStatus = true;
    },
    requestOverride(method, params, _options, next) {
      if (method === 'cache.book.status') {
        statusRequests += 1;
        const requestParams = structuredClone(params);
        if (failNextStatus) {
          failNextStatus = false;
          statusFailures += 1;
          rejectedStatusParams.push(requestParams);
          return Promise.reject(new Error('status readback unavailable'));
        }
        return next().then(event => {
          const data = structuredClone(((event as { data?: JsonObject }).data) ?? {});
          statusReadbacks.push({ params: requestParams, data });
          return event;
        });
      }
      return next();
    },
  });
  const statusBefore = await coreStatus(fixture.cli, fixture.book);
  const catalogVersion = String(statusBefore['catalogVersion'] ?? '');
  assert.ok(catalogVersion.length > 0, 'seeded book must expose a catalog version');
  const directory = makeClearDirectory(fixture,
    clearTextSession(fixture.book, 3, fixture.sourceVersion, catalogVersion), 3);
  fixture.wire.length = 0;

  directory.operations.requestClearOffline();
  await waitFor(() => directory.offlinePublishes.some(entry =>
    entry.operation?.action === 'clear' && entry.operation?.materialization === 'succeeded' &&
    entry.operation?.projection?.receipt?.confirmation === 'confirmed' &&
    entry.operation?.projection?.receipt?.readback === 'succeeded' && !entry.busy),
  'directory whole-book clear must confirm and settle before the readback failure');
  assert.equal(statusFailures, 0);
  const clearCalls = fixture.wire.filter(call => call.method === 'cache.clear');
  assert.equal(clearCalls.length, 1, 'directory clear must submit exactly once');
  const clearParams = clearCalls[0].params;
  assert.equal(clearParams['scope'], 'book');
  assert.equal(clearParams['expectedCatalogVersion'], catalogVersion);
  assert.equal(clearParams['sequence'], 1);
  assert.match(String(clearParams['operationId']), /^[0-9a-f-]{36}\/1$/);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.query' &&
    call.params['operationId'] !== undefined).length, 1);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.settle').length, 1);
  assert.deepEqual(directory.feedback, []);
  assert.equal(directory.diagnostics.length, 0);
  const statusAfter = await coreStatus(fixture.cli, fixture.book);
  assert.equal(statusAfter['tocAvailable'], false);
  assert.equal(statusAfter['cachedCount'], 0);
  assert.deepEqual(statusAfter['chapters'], []);

  const writeMethods = new Set(['cache.clear', 'cache.clear.operation.settle', 'cache.book.prefetch',
    'cache.download.pause', 'cache.download.resume', 'cache.download.cancel']);
  const writesBeforeReadback = fixture.wire.filter(call => writeMethods.has(call.method)).length;
  const queriesBeforeReadback = fixture.wire.filter(call => call.method === 'cache.clear.operation.query').length;
  const statusReadsBeforeReadback = statusRequests;
  directory.operations.loadDirectory();
  await waitFor(() => directory.offlinePublishes.some(entry =>
    entry.operation?.action === 'clear' && entry.operation?.materialization === 'succeeded' &&
    entry.operation?.projection?.receipt?.confirmation === 'confirmed' &&
    entry.operation?.projection?.receipt?.readback === 'failed' && !entry.busy),
  'a confirmed clear must surface a failed status readback without losing confirmation');
  assert.equal(statusFailures, 1, 'the directory reload must hit the injected status failure exactly once');
  assert.equal(rejectedStatusParams.length, 1, 'the failed readback must target the book status once');
  assert.equal(rejectedStatusParams[0]['sourceId'], fixture.book.sourceId);
  assert.equal(rejectedStatusParams[0]['bookId'], fixture.book.bookId);
  assert.equal(rejectedStatusParams[0]['includeGlobalStats'], false);
  assert.equal(rejectedStatusParams[0]['includeChapterStates'], true);
  assert.equal(fixture.wire.filter(call => writeMethods.has(call.method)).length, writesBeforeReadback,
    'a failed status readback must not dispatch a new write');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.query').length, queriesBeforeReadback,
    'a failed status readback must not query the clear receipt again');
  assert.ok(statusRequests > statusReadsBeforeReadback,
    'the directory reload must reread the canonical status');
  assert.deepEqual(directory.feedback, ['缓存清理未完成：请稍后重试。']);
  assert.equal(directory.diagnostics.length, 1);
  const failedReadbackPublish = directory.offlinePublishes.filter(entry => entry.operation?.action === 'clear').at(-1)!;
  assert.equal(failedReadbackPublish.operation?.projection?.receipt?.confirmation, 'confirmed');
  assert.equal(failedReadbackPublish.operation?.projection?.receipt?.readback, 'failed');
  assert.equal(failedReadbackPublish.operation?.projection?.receipt?.fact, 'confirmedRefreshFailed');
  assert.equal(failedReadbackPublish.operation?.projection?.facts?.fact, 'refreshFailed');
  assert.equal(failedReadbackPublish.operation?.projection?.facts?.canRetry, true);
  assert.equal(failedReadbackPublish.busy, false);
  const generation = failedReadbackPublish.operation?.generation;
  assert.equal(typeof generation, 'number');

  directory.operations.reconcileOffline(generation!, directory.presentationId(), false);
  await waitFor(() => directory.feedback.includes('离线操作已确认'), 'directory recovery must confirm the readback');
  assert.equal(statusFailures, 1, 'the retry must only reread status');
  assert.equal(fixture.wire.filter(call => writeMethods.has(call.method)).length, writesBeforeReadback,
    'reconcile after a confirmed clear must not dispatch a new write');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.query').length, queriesBeforeReadback,
    'reconcile after a confirmed clear must not query the clear receipt again');
  assert.ok(fixture.wire.filter(call => call.method === 'cache.book.status').length > statusReadsBeforeReadback,
    'reconcile must reread the canonical status');
  assert.ok(statusReadbacks.length >= 1, 'reconcile must complete a canonical status readback');
  const recoveredReadback = statusReadbacks.at(-1)!;
  assert.equal(recoveredReadback.params['sourceId'], fixture.book.sourceId);
  assert.equal(recoveredReadback.params['bookId'], fixture.book.bookId);
  assert.equal(recoveredReadback.params['includeGlobalStats'], false);
  assert.equal(recoveredReadback.params['includeChapterStates'], true);
  assert.equal(recoveredReadback.data['sourceId'], fixture.book.sourceId);
  assert.equal(recoveredReadback.data['bookId'], fixture.book.bookId);
  assert.equal(recoveredReadback.data['tocAvailable'], false);
  assert.equal(recoveredReadback.data['cachedCount'], 0);
  assert.deepEqual(recoveredReadback.data['chapters'], []);
  assert.deepEqual(directory.feedback, ['缓存清理未完成：请稍后重试。', '离线操作已确认']);
  const recoveredPublish = directory.offlinePublishes.filter(entry => entry.operation?.action === 'clear').at(-1)!;
  assert.equal(recoveredPublish.operation?.projection?.receipt?.confirmation, 'confirmed');
  assert.equal(recoveredPublish.operation?.projection?.receipt?.readback, 'succeeded');
  assert.equal(recoveredPublish.operation?.projection?.receipt?.fact, 'confirmedCurrent');
  assert.equal(recoveredPublish.operation?.projection?.facts?.fact, 'current');
  assert.ok(directory.currentEntries().every(entry => entry.downloadState === 'missing'));
});

test('whole-book clear removes a completed download task and cold start does not revive it', async (t) => {
  let committed: JsonObject | undefined;
  const fixture = await openFixture(t, {
    chapterCount: 3,
    removeOnClose: false,
    onResult(method, _params, event) {
      if (method === 'cache.clear') committed = structuredClone((event as { data?: JsonObject }).data ?? {});
    },
  });
  const dataDirectory = fixture.dataDirectory;
  const bookId = fixture.book.bookId;
  try {
    const statusBefore = await coreStatus(fixture.cli, fixture.book);
    const catalogVersion = String(statusBefore['catalogVersion'] ?? '');
    assert.ok(catalogVersion.length > 0, 'seeded book must expose a catalog version');
    const downloadDirectory = makeClearDirectory(fixture,
      clearTextSession(fixture.book, 3, fixture.sourceVersion, catalogVersion), 3);
    const jobDone = Promise.withResolvers<void>();
    const stop = fixture.coordinator.subscribe(snapshot => {
      const job = snapshot.jobs.find(candidate => candidate.bookId === bookId);
      if (job?.status === 'completed' || job?.status === 'failed') jobDone.resolve();
    });
    try {
      downloadDirectory.operations.downloadChapter(1);
      await waitForSignal(jobDone.promise, 'download job must settle before the whole-book clear');
    } finally {
      stop();
    }
    const downloaded = await coreStatus(fixture.cli, fixture.book);
    assert.deepEqual((downloaded['chapters'] as Array<{ state: string }>).map(row => row.state),
      ['cached', 'completed', 'cached']);

    const clearDirectory = makeClearDirectory(fixture,
      clearTextSession(fixture.book, 3, fixture.sourceVersion, catalogVersion), 3);
    fixture.wire.length = 0;
    clearDirectory.operations.requestClearOffline();
    await waitFor(() => clearDirectory.offlinePublishes.some(entry =>
      entry.operation?.action === 'clear' && entry.operation?.materialization === 'succeeded' && !entry.busy),
    'whole-book clear must finish with a confirmed settled receipt');
    assert.deepEqual(clearDirectory.feedback, []);
    assert.deepEqual(clearDirectory.diagnostics, []);
    const clears = fixture.wire.filter(call => call.method === 'cache.clear');
    assert.equal(clears.length, 1, 'whole-book clear must submit exactly once');
    const clearParams = clears[0].params;
    assert.equal(clearParams['scope'], 'book');
    assert.equal(clearParams['sourceId'], fixture.book.sourceId);
    assert.equal(clearParams['bookId'], bookId);
    assert.equal(clearParams['expectedCatalogVersion'], catalogVersion);
    assert.equal(clearParams['sequence'], 1);
    assert.match(String(clearParams['operationId']), /^[0-9a-f-]{36}\/1$/);
    assert.equal(committed?.['scope'], 'book');
    assert.equal(committed?.['chapterEntriesRemoved'], 3);
    assert.equal(committed?.['queueEntriesRemoved'], 1,
      'the completed queue row must be removed by the whole-book clear');
    assert.ok(Number(committed?.['removedContentBytes'] ?? 0) > 0);
    assert.ok(Number(committed?.['cacheEntriesRemoved'] ?? 0) >= 1);
    assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.query' &&
      call.params['operationId'] !== undefined).length, 1);
    assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.settle').length, 1);
    const statusAfter = await coreStatus(fixture.cli, fixture.book);
    assert.equal(statusAfter['tocAvailable'], false);
    assert.equal(statusAfter['cachedCount'], 0);
    assert.deepEqual(statusAfter['chapters'], []);
    await fixture.close();

    const restarted = await openFixture(t, { directory: dataDirectory, seed: false, chapterCount: 3, bookId });
    installBackgroundAcquisition(restarted);
    const cleanupErrors: Error[] = [];
    await restarted.bridge.recoverAfterStartup(() => true, error => cleanupErrors.push(error));
    assert.deepEqual(cleanupErrors, []);
    assert.equal(restarted.coordinator.snapshot().error, '');
    await restarted.coordinator.reconcileReceipts();
    assert.equal(restarted.wire.filter(call => call.method.startsWith('cache.clear')).length, 0,
      'cold open must not replay the settled whole-book clear');
    assert.equal(restarted.wire.filter(call => call.method === 'cache.book.prefetch' ||
      call.method === 'cache.download.pause' || call.method === 'cache.download.resume' ||
      call.method === 'cache.download.cancel' ||
      (call.method === 'cache.download.operation.settle' && call.params['action'] === 'prefetch')).length, 0,
      'cold open must not revive the settled download after the whole-book clear');
    const coldStatus = await coreStatus(restarted.cli, restarted.book);
    assert.equal(coldStatus['tocAvailable'], false);
    assert.equal(coldStatus['cachedCount'], 0);
    assert.deepEqual(coldStatus['chapters'], []);
    const cold = await openColdPresentation(restarted);
    try {
      assert.equal(cold.row.error, '');
      assert.equal(cold.row.confirmed, true);
      assert.equal(cold.row.ready, false);
      assert.equal(cold.row.chapters.length, 0);
    } finally {
      cold.presentation.dispose();
    }
  } finally {
    await fixture.close();
  }
});

test('legacy pending clear keeps a newer recache untouched and is discarded only after the Core ledger blocks it', async (t) => {
  const fixture = await openFixture(t, { chapterCount: 3 });
  const bookSeed = {
    sourceId: fixture.book.sourceId, bookId: fixture.book.bookId,
    title: fixture.book.title, author: fixture.book.author,
  };
  const intentPath = join(fixture.dataDirectory, 'reader-cache-clear-intent-v1.json');
  const statusBefore = await coreStatus(fixture.cli, fixture.book);
  const oldCatalogVersion = String(statusBefore['catalogVersion'] ?? '');
  assert.ok(oldCatalogVersion.length > 0);
  await installDownloadCatalog(fixture.cli, bookSeed, 4);
  for (let index = 0; index < 4; index += 1) {
    await cacheDownloadChapter(fixture.cli, bookSeed, index, `New body ${index}`);
  }
  const recached = await coreStatus(fixture.cli, fixture.book);
  const newCatalogVersion = String(recached['catalogVersion'] ?? '');
  assert.ok(newCatalogVersion.length > 0);
  assert.notEqual(newCatalogVersion, oldCatalogVersion, 'reinstalling a 4-chapter catalog must change the catalog version');
  assert.equal(recached['tocAvailable'], true);
  assert.deepEqual((recached['chapters'] as Array<{ chapterIndex: number; state: string }>)
    .map(row => [row.chapterIndex, row.state]), [[0, 'cached'], [1, 'cached'], [2, 'cached'], [3, 'cached']]);
  const identity = await fixture.cli.readLibraryBackupIdentity();
  assert.ok(identity !== undefined, 'real Core must expose the library backup identity');
  const legacyParams = {
    scope: 'book', sourceId: fixture.book.sourceId, bookId: fixture.book.bookId,
    expectedCatalogVersion: oldCatalogVersion,
    operationId: '12345678-1234-4234-8123-000000000999/1', sequence: 1,
  };
  const originalIntent = JSON.stringify({
    version: 1, method: 'cache.clear', phase: 'pending',
    context: { sourceId: fixture.book.sourceId, bookId: fixture.book.bookId },
    libraryId: identity!.libraryId, writerInstanceId: identity!.writerInstanceId, params: legacyParams,
  });
  await writeFile(intentPath, originalIntent);
  const directory = makeClearDirectory(fixture,
    clearTextSession(fixture.book, 4, fixture.sourceVersion, newCatalogVersion), 4, 'cached');
  fixture.wire.length = 0;

  directory.operations.loadDirectory();
  await waitFor(() => directory.offlinePublishes.some(entry =>
    entry.operation?.action === 'clear' && entry.operation?.projection?.receipt?.confirmation === 'unknown' &&
    entry.operation?.projection?.receipt?.readback === 'succeeded' && !entry.busy),
  'pending legacy clear must reconcile without dispatching a write');
  const pendingPublish = directory.offlinePublishes.filter(entry => entry.operation?.action === 'clear').at(-1)!;
  assert.equal(pendingPublish.operation?.materialization, 'idle');
  assert.equal(pendingPublish.operation?.canContinueOriginal, true);
  assert.equal(pendingPublish.operation?.canDiscardOriginal, false);
  assert.equal(pendingPublish.operation?.operationFailure, '原操作结果尚未确认；可核对，或明确继续同一原操作');
  assert.equal(pendingPublish.operation?.projection?.receipt?.fact, 'pendingReconciliation');
  assert.equal(pendingPublish.operation?.projection?.facts?.fact, 'pendingReconciliation');
  assert.equal(pendingPublish.operation?.projection?.facts?.canRetry, true);
  assert.deepEqual(directory.feedback, ['缓存清理结果尚未确认，请重试核对']);
  assert.equal(directory.diagnostics.length, 1);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 0,
    'recovering a pending legacy clear must not dispatch cache.clear');
  const pendingQueries = fixture.wire.filter(call => call.method === 'cache.clear.operation.query' &&
    call.params['operationId'] === legacyParams.operationId);
  assert.equal(pendingQueries.length, 1);
  assert.deepEqual(pendingQueries[0].params, { operationId: legacyParams.operationId, expected: legacyParams });
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.settle').length, 0);
  assert.equal(await readFile(intentPath, 'utf8'), originalIntent,
    'an unconfirmed legacy clear must keep its exact intent record');
  const recachedAfterLoad = await coreStatus(fixture.cli, fixture.book);
  assert.equal(recachedAfterLoad['tocAvailable'], true);
  assert.equal(String(recachedAfterLoad['catalogVersion'] ?? ''), newCatalogVersion);
  assert.deepEqual((recachedAfterLoad['chapters'] as Array<{ chapterIndex: number; state: string }>)
    .map(row => [row.chapterIndex, row.state]), [[0, 'cached'], [1, 'cached'], [2, 'cached'], [3, 'cached']]);
  assert.equal(directory.currentEntries().length, 4);
  assert.ok(directory.currentEntries().every(entry => entry.downloadState === 'cached'));

  const otherBook = {
    ...fixture.book, bookId: 'cross-other', title: 'Other Book', author: 'Author',
  } as ShelfBook;
  await installDownloadCatalog(fixture.cli, otherBook, 1);
  await cacheDownloadChapter(fixture.cli, otherBook, 0, 'Other body');
  const otherStatus = await coreStatus(fixture.cli, otherBook);
  const otherCatalogVersion = String(otherStatus['catalogVersion'] ?? '');
  assert.ok(otherCatalogVersion.length > 0);
  await fixture.cli.request('cache.clear', {
    scope: 'book', sourceId: otherBook.sourceId, bookId: otherBook.bookId,
    expectedCatalogVersion: otherCatalogVersion,
    operationId: '00000000-0000-4000-8000-00000000aaaa/1', sequence: 1,
  });
  const otherCleared = await coreStatus(fixture.cli, otherBook);
  assert.equal(otherCleared['tocAvailable'], false);
  const mainAfterOtherClear = await coreStatus(fixture.cli, fixture.book);
  assert.deepEqual((mainAfterOtherClear['chapters'] as Array<{ chapterIndex: number; state: string }>)
    .map(row => [row.chapterIndex, row.state]), [[0, 'cached'], [1, 'cached'], [2, 'cached'], [3, 'cached']]);

  fixture.wire.length = 0;
  const replacedBefore = directory.replaced.length;
  directory.operations.loadDirectory();
  await waitFor(() => {
    const latest = directory.offlinePublishes.filter(entry => entry.operation?.action === 'clear').at(-1);
    return directory.replaced.length > replacedBefore &&
      latest?.operation?.canDiscardOriginal === true &&
      latest?.operation?.projection?.receipt?.confirmation === 'unknown' &&
      latest?.operation?.projection?.receipt?.readback === 'failed' &&
      latest?.operation?.projection?.facts?.fact === 'blocked' &&
      !latest.busy;
  }, 'a newer ledger head must block the old intent without touching the newer cache');
  const blockedPublish = directory.offlinePublishes.filter(entry => entry.operation?.action === 'clear').at(-1)!;
  assert.equal(blockedPublish.operation?.canContinueOriginal, false);
  assert.equal(blockedPublish.operation?.canDiscardOriginal, true);
  assert.equal(blockedPublish.operation?.operationFailure, '上次操作记录缺失且已有新操作，请核对列表');
  assert.equal(blockedPublish.operation?.projection?.receipt?.confirmation, 'unknown');
  assert.equal(blockedPublish.operation?.projection?.receipt?.readback, 'failed');
  assert.equal(blockedPublish.operation?.projection?.facts?.fact, 'blocked');
  assert.equal(blockedPublish.operation?.projection?.facts?.canRetry, true);
  assert.deepEqual(directory.feedback, ['缓存清理结果尚未确认，请重试核对', '缓存清理结果尚未确认，请重试核对']);
  assert.equal(directory.diagnostics.length, 2);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 0,
    'blocked legacy reconciliation must not dispatch cache.clear');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.settle').length, 0);
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.query' &&
    call.params['operationId'] === legacyParams.operationId).length, 1);
  assert.equal(await readFile(intentPath, 'utf8'), originalIntent);
  const mainAfterBlocked = await coreStatus(fixture.cli, fixture.book);
  assert.equal(mainAfterBlocked['tocAvailable'], true);
  assert.equal(String(mainAfterBlocked['catalogVersion'] ?? ''), newCatalogVersion);
  assert.deepEqual((mainAfterBlocked['chapters'] as Array<{ chapterIndex: number; state: string }>)
    .map(row => [row.chapterIndex, row.state]), [[0, 'cached'], [1, 'cached'], [2, 'cached'], [3, 'cached']]);

  const generation = blockedPublish.operation?.generation;
  assert.equal(typeof generation, 'number');
  directory.operations.reconcileOffline(generation!, directory.presentationId(), true);
  await waitFor(() => directory.feedback.includes('已清除阻塞的旧离线清理记录'),
    'discarding the blocked legacy clear must publish the cleared notice');
  assert.equal(await readFile(intentPath, 'utf8'), '', 'discarding must clear the legacy intent record');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear').length, 0,
    'discarding a blocked legacy intent must not dispatch cache.clear');
  assert.equal(fixture.wire.filter(call => call.method === 'cache.clear.operation.settle').length, 0);
  const discardedPublish = directory.offlinePublishes.at(-1)!;
  assert.equal(discardedPublish.operation, undefined);
  assert.equal(discardedPublish.busy, false);
  assert.deepEqual(directory.feedback, ['缓存清理结果尚未确认，请重试核对', '缓存清理结果尚未确认，请重试核对', '已清除阻塞的旧离线清理记录']);
  const mainAfterDiscard = await coreStatus(fixture.cli, fixture.book);
  assert.equal(mainAfterDiscard['tocAvailable'], true);
  assert.equal(String(mainAfterDiscard['catalogVersion'] ?? ''), newCatalogVersion);
  assert.deepEqual((mainAfterDiscard['chapters'] as Array<{ chapterIndex: number; state: string }>)
    .map(row => [row.chapterIndex, row.state]), [[0, 'cached'], [1, 'cached'], [2, 'cached'], [3, 'cached']]);
  assert.equal(directory.currentEntries().length, 4);
  assert.ok(directory.currentEntries().every(entry => entry.downloadState === 'cached'));
});

test('directory and management entries commit the same whole-book clear facts for the same target and catalog version without comparing random operation ids', async (t) => {
  const directoryFixture = await openFixture(t, {
    chapterCount: 3,
    onResult(method) {
      if (method === 'cache.clear') throw new Error('response lost after Core committed cache.clear');
    },
  });
  const managementFixture = await openFixture(t, {
    chapterCount: 3,
    onResult(method) {
      if (method === 'cache.clear') throw new Error('response lost after Core committed cache.clear');
    },
  });
  const directoryStatus = await coreStatus(directoryFixture.cli, directoryFixture.book);
  const managementStatus = await coreStatus(managementFixture.cli, managementFixture.book);
  const directoryCatalogVersion = String(directoryStatus['catalogVersion'] ?? '');
  const managementCatalogVersion = String(managementStatus['catalogVersion'] ?? '');
  assert.ok(directoryCatalogVersion.length > 0);
  assert.equal(directoryCatalogVersion, managementCatalogVersion,
    'both independent entries must target the same catalog version for the same book');
  const directory = makeClearDirectory(directoryFixture,
    clearTextSession(directoryFixture.book, 3, directoryFixture.sourceVersion, directoryCatalogVersion), 3);
  directoryFixture.wire.length = 0;
  directory.operations.requestClearOffline();
  await waitFor(() => directory.offlinePublishes.some(entry =>
    entry.operation?.action === 'clear' && entry.operation?.materialization === 'succeeded' && !entry.busy),
  'directory whole-book clear must settle its own original');
  const directoryClear = directoryFixture.wire.filter(call => call.method === 'cache.clear')[0].params;
  const directoryWire = [...directoryFixture.wire];
  const directoryQueryStart = directoryFixture.wire.length;
  const directoryResult = await directoryFixture.cli.request('cache.clear.operation.query', {
    operationId: String(directoryClear['operationId']),
  });
  await nextTurn();
  await nextTurn();
  const directoryTrailing = directoryFixture.wire.slice(directoryQueryStart);
  assert.equal(directoryTrailing.length, 1,
    `directory entry must not dispatch trailing requests after the manual query: ${JSON.stringify(directoryTrailing.map(call => call.method))}`);
  assert.equal(directoryTrailing[0].method, 'cache.clear.operation.query');
  assert.equal(directoryTrailing[0].params['operationId'], directoryClear['operationId']);
  const directoryCommitted = (directoryResult.data['receipt'] as { result?: JsonObject }).result;

  const management = await openPresentation(managementFixture);
  try {
    managementFixture.wire.length = 0;
    const feedback: string[] = [];
    await management.presentation.operate(management.identity, 'delete', [management.row], undefined,
      (message: string) => feedback.push(message));
    assert.deepEqual(feedback, []);
  } finally {
    management.presentation.dispose();
  }
  const managementClear = managementFixture.wire.filter(call => call.method === 'cache.clear')[0].params;
  const managementWire = [...managementFixture.wire];
  const managementQueryStart = managementFixture.wire.length;
  const managementResult = await managementFixture.cli.request('cache.clear.operation.query', {
    operationId: String(managementClear['operationId']),
  });
  await nextTurn();
  await nextTurn();
  const managementTrailing = managementFixture.wire.slice(managementQueryStart);
  assert.equal(managementTrailing.length, 1,
    `management entry must not dispatch trailing requests after the manual query: ${JSON.stringify(managementTrailing.map(call => call.method))}`);
  assert.equal(managementTrailing[0].method, 'cache.clear.operation.query');
  assert.equal(managementTrailing[0].params['operationId'], managementClear['operationId']);
  const managementCommitted = (managementResult.data['receipt'] as { result?: JsonObject }).result;

  for (const [entry, fixture, clearParams, wire] of [
    ['directory', directoryFixture, directoryClear, directoryWire],
    ['management', managementFixture, managementClear, managementWire],
  ] as const) {
    assert.equal(clearParams['scope'], 'book', `${entry} clear scope`);
    assert.equal(clearParams['sourceId'], fixture.book.sourceId, `${entry} clear source`);
    assert.equal(clearParams['bookId'], fixture.book.bookId, `${entry} clear book`);
    assert.equal(clearParams['expectedCatalogVersion'], directoryCatalogVersion, `${entry} clear catalog version`);
    assert.equal(clearParams['sequence'], 1, `${entry} clear sequence`);
    assert.match(String(clearParams['operationId']), /^[0-9a-f-]{36}\/1$/, `${entry} operation id shape`);
    assert.equal(wire.filter(call => call.method === 'cache.clear').length, 1, `${entry} clear writes`);
    assert.equal(wire.filter(call => call.method === 'cache.clear.operation.query' &&
      call.params['operationId'] === clearParams['operationId']).length, 1, `${entry} exact receipt queries`);
    assert.equal(wire.filter(call => call.method === 'cache.clear.operation.settle').length, 1, `${entry} settles`);
    const status = await coreStatus(fixture.cli, fixture.book);
    assert.equal(status['tocAvailable'], false, `${entry} final toc`);
    assert.equal(status['cachedCount'], 0, `${entry} final cached count`);
    assert.deepEqual(status['chapters'], [], `${entry} final chapters`);
  }
  const factOf = (result: JsonObject | undefined) => ({
    scope: result?.['scope'],
    cacheEntriesRemoved: result?.['cacheEntriesRemoved'],
    chapterEntriesRemoved: result?.['chapterEntriesRemoved'],
    queueEntriesRemoved: result?.['queueEntriesRemoved'],
    removedContentBytes: result?.['removedContentBytes'],
  });
  assert.deepEqual(factOf(directoryCommitted), factOf(managementCommitted),
    'both entries must report the same committed clear facts for the same target');
  assert.equal(directoryCommitted?.['chapterEntriesRemoved'], 3);
  assert.equal(directoryCommitted?.['queueEntriesRemoved'], 0);
  assert.ok(Number(directoryCommitted?.['removedContentBytes'] ?? 0) > 0);
});
