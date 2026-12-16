import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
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
    bookAcquisitions: () => ({ currentSourceVersion: sourceVersionOf }),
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

    const resumed = Promise.withResolvers<void>();
    const unsubscribe = fixture.coordinator.subscribe(snapshot => {
      const job = snapshot.jobs.find(candidate => candidate.bookId === fixture.book.bookId);
      if (job?.status === 'completed') resumed.resolve();
    });
    const directory = makeDirectory(fixture, textSession(fixture.book, 3, fixture.sourceVersion));
    try {
      directory.operations.downloadChapter(0);
      await waitForSignal(resumed.promise, 'directory retry job must complete after resume');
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
