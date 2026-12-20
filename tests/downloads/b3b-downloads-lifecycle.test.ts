import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { SharedDownloadJob } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
import { applyMangaSnapshot, mangaManifest, mangaSourceVersion } from '../helpers/manga-core-fixture.ts';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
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
    '@ohos.file.fs': createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true }),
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

const { DownloadBookView, DownloadChapter, DownloadCore, downloadKey } =
  await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const { SharedDownloadCoordinator } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { canReleaseDownloadRetention, filterDownloadBookViews, resolveDownloadBookRowTrailingAction, resolveEligibleBookCapabilities } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
const { resolveDownloadBookRowStatusLine, resolveDownloadBookRowTrackState } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts');
const { SharedDownloadPresentation } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
const { readerForegroundWork } =
  await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
const { createReadingDownloadServices } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts');
const { setDefaultDownloadReadingServices } =
  await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

function makeJob(book: ShelfBook, overrides: Partial<SharedDownloadJob> = {}): SharedDownloadJob {
  return {
    key: downloadKey(book.sourceId, book.bookId),
    sourceId: book.sourceId,
    bookId: book.bookId,
    book,
    status: 'queued',
    requestedIndexes: [0, 1],
    retainedIndexes: [0, 1],
    pausedIndexes: [],
    completedChapters: 0,
    processedChapters: 0,
    totalChapters: 2,
    error: '',
    revision: 1,
    ...overrides,
  };
}

function makeBook(sourceId: string, bookId: string, contentKind: 'text' | 'manga', addedAt: number = 100): ShelfBook {
  return { sourceId, bookId, title: `Book ${bookId}`, author: 'Author', contentKind, addedAt };
}

function makeDiskStub() {
  return {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({
      totalBytes: 8 * 1024 ** 3,
      freeBytes: 2 * 1024 ** 3,
      cacheBudgetBytes: 2 * 1024 ** 3,
      systemReserveBytes: 512 * 1024 ** 2,
    }),
    captureReadingStorageInventory: async () => ({ files: [], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [], availableBytes: 2 * 1024 ** 3, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    clearMangaRebuildableCache: async () => {},
    maintainMangaStorage: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 0, deletedBytes: 0 }),
  };
}

async function waitFor(predicate: () => boolean | Promise<boolean>, message: string, timeoutMs: number = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise<void>(resolve => setTimeout(resolve, 10));
  }
  assert.fail(message);
}

test('U12: DownloadChapter.label and row status helper strictly distinguish queued from inProgress', () => {
  const queued = new DownloadChapter(0, 'Ch 1', 'https://example.test/0', true, 'queued', false);
  const inProgress = new DownloadChapter(1, 'Ch 2', 'https://example.test/1', true, 'inProgress', false);
  assert.equal(queued.label(), '等待中', 'queued chapter must never be disguised as 下载中');
  assert.equal(inProgress.label(), '下载中', 'inProgress chapter must display 下载中');

  assert.equal(typeof resolveDownloadBookRowStatusLine, 'function', 'resolveDownloadBookRowStatusLine must be exported');

  const queuedJobLine = resolveDownloadBookRowStatusLine({
    jobStatus: 'queued', jobProcessedChapters: 1, jobTotalChapters: 5, jobError: '',
    hasQueued: true, hasInProgress: false, hasPaused: false, hasFailed: false,
  });
  assert.ok(queuedJobLine?.text.startsWith('等待中'), `expected 等待中, got ${JSON.stringify(queuedJobLine)}`);
  assert.equal(queuedJobLine?.tone, 'muted');

  const downloadingJobLine = resolveDownloadBookRowStatusLine({
    jobStatus: 'downloading', jobProcessedChapters: 1, jobTotalChapters: 5, jobError: '',
    hasQueued: false, hasInProgress: true, hasPaused: false, hasFailed: false,
  });
  assert.ok(downloadingJobLine?.text.startsWith('下载中'), `expected 下载中, got ${JSON.stringify(downloadingJobLine)}`);
  assert.equal(downloadingJobLine?.tone, 'good');

  const coldQueuedLine = resolveDownloadBookRowStatusLine({
    jobStatus: undefined, jobProcessedChapters: 0, jobTotalChapters: 0, jobError: '',
    hasQueued: true, hasInProgress: false, hasPaused: false, hasFailed: false,
  });
  assert.deepEqual(coldQueuedLine, { text: '等待中', tone: 'muted' });

  const coldPausedLine = resolveDownloadBookRowStatusLine({
    jobStatus: undefined, jobProcessedChapters: 0, jobTotalChapters: 0, jobError: '',
    hasQueued: false, hasInProgress: false, hasPaused: true, hasFailed: false,
  });
  assert.deepEqual(coldPausedLine, { text: '已暂停', tone: 'muted' });
});

test('U-P0-8: cold-start queued manga task is recovered by SharedDownloadCoordinator.restore() and paused chapters stay paused', async (t: TestContext) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'b3b-manga-restore-'));
  const dataDirectory = join(filesDir, 'core-data');
  await mkdir(dataDirectory, { recursive: true });
  const cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
  t.after(async () => {
    await cli.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  const sourceId = 'manga-src';
  const bookId = 'manga-book';
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, { sourceId, bookId, title: 'Manga Restore', author: 'Author' }, 2);
  const book: ShelfBook = {
    sourceId, bookId, title: 'Manga Restore', author: 'Author', contentKind: 'manga', addedAt: 100,
  };

  // Seed chapter 0 as queued (pending) and chapter 1 as paused directly via real Core snapshot export/apply
  // so Core SQLite holds the exact cold-start rows without waiting on external HTTP.
  const { data: exported } = await cli.request('runtime.storage.export');
  const snapshot = JSON.parse(String(exported['payload']));
  snapshot.chapterDownloadQueue = [
    { sourceId, bookId, chapterIndex: 0, title: 'Chapter 0', url: downloadChapterUrl(bookId, 0), priority: 0, status: 'pending', createdAt: 100, updatedAt: 100, attempts: 0, maxAttempts: 3 },
    { sourceId, bookId, chapterIndex: 1, title: 'Chapter 1', url: downloadChapterUrl(bookId, 1), priority: 0, status: 'paused', createdAt: 100, updatedAt: 100, attempts: 0, maxAttempts: 3 },
  ];
  const payload = JSON.stringify(snapshot);
  const { createHash } = await import('node:crypto');
  const manifest = {
    ...(exported['manifest'] as JsonObject),
    bytes: Buffer.byteLength(payload),
    checksum: createHash('sha256').update(payload).digest('hex'),
  };
  await cli.request('runtime.storage.apply', { payload, manifest });

  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
  });
  const foreground = readerForegroundWork(runtime);
  foreground.setForeground(false); // keep queued visible without firing live HTTP during restore

  const coordinator = new SharedDownloadCoordinator(runtime, () => true, async () => [book]);
  t.after(() => coordinator.close());
  await coordinator.restore();

  const restoredJob = coordinator.job(sourceId, bookId);
  assert.ok(restoredJob !== undefined, 'restore() must recover queued manga task into coordinator job');
  assert.equal(restoredJob.status, 'queued');
  assert.deepEqual(restoredJob.requestedIndexes, [0, 1]);
  assert.deepEqual(restoredJob.pausedIndexes, [1], 'paused manga chapter must never be auto-resumed');

  // Entering foreground triggers drain on queued chapter 0 while paused chapter 1 must remain paused.
  const drainObserved = { value: false };
  const unbind = coordinator.subscribe(snap => {
    const job = snap.jobs.find(row => row.bookId === bookId);
    if (job !== undefined && (job.status === 'downloading' || job.status === 'failed' || job.processedChapters > 0)) {
      drainObserved.value = true;
    }
  });
  foreground.setForeground(true);
  await waitFor(() => drainObserved.value, 'foreground drain must attempt queued manga chapter 0');
  unbind();
  const afterForeground = coordinator.job(sourceId, bookId);
  assert.deepEqual(afterForeground?.pausedIndexes, [1], 'foreground drain must not resume paused manga chapter 1');
});

test('U-P0-8: text download >64 chapters persists remaining tail across cold start and clears on cancel', async (t: TestContext) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'b3b-text-tail-'));
  const dataDirectory = join(filesDir, 'core-data');
  await mkdir(dataDirectory, { recursive: true });
  const cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
  t.after(async () => {
    await cli.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  const sourceId = 'tail-src';
  const bookId = 'tail-book';
  const totalChapters = 70;
  await importDownloadSource(cli, sourceId);
  await cli.request('bookshelf.add', { sourceId, bookId, title: 'Long Novel', author: 'Author' });
  await installDownloadCatalog(cli, { sourceId, bookId, title: 'Long Novel', author: 'Author' }, totalChapters);
  const { data: listedData } = await cli.request('bookshelf.list', { pageProjection: true, limit: 20, contentKind: 'all' });
  const book = (listedData['books'] as ShelfBook[]).find(row => row.sourceId === sourceId && row.bookId === bookId)!;
  const { data: statusInit } = await cli.request('cache.book.status', {
    sourceId, bookId, includeGlobalStats: false, includeChapterStates: true,
  });
  const catalogVersion = String(statusInit['catalogVersion'] ?? '');
  const { data: srcData } = await cli.request('source.list', { sourceId });
  const sourceVersion = String((srcData['sources'] as Array<{ sourceVersion: string }>)[0].sourceVersion);

  const storageRef: { gateway?: InstanceType<typeof SharedDownloadStorageGateway> } = {};
  const heldResolvers: Array<(value: ReaderCoreResultEvent) => void> = [];
  const createRuntime = (mode: 'hold' | 'fail') => {
    const rt = createDownloadRuntimePortFixture({
      ...cli,
      getUIAbilityContext: () => ({ filesDir }),
      supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
      bookAcquisitions: () => ({
        currentSourceVersion: async () => sourceVersion,
        request: (m: string, p: JsonObject = {}, o?: unknown) => rt.request(m, p, o),
      }),
      async request(method: string, params: JsonObject = {}, options?: unknown): Promise<ReaderCoreResultEvent> {
        if (method === 'cache.book.prefetch') {
          if (mode === 'fail') throw new Error('simulated prefetch failure');
          return new Promise<ReaderCoreResultEvent>((resolve) => {
            heldResolvers.push(resolve);
          });
        }
        return cli.request(method, params, options as never);
      },
    });
    const gateway = new SharedDownloadStorageGateway(rt as never, makeDiskStub() as never, {
      readDownloadStorageBindings: async () => ({ retainedChapters: [], protectedChapters: [] }),
    });
    storageRef.gateway = gateway;
    rt.downloads.getDownloadStorageGateway = () => gateway;
    return rt;
  };
  t.after(() => {
    for (const resolve of heldResolvers) {
      resolve({ type: 'result', protocolVersion: 1, requestId: 0, data: {} });
    }
  });

  const session = {
    identity: { sourceId, bookId },
    contentKind: 'text' as const,
    acquisitionMode: 'online' as const,
    sourceVersion,
    continuationSourceVersion: sourceVersion,
    catalogVersion,
    detailUrl: `https://example.test/${bookId}`,
    tocUrl: '',
    hostRequirements: [],
    continuationVariables: [],
    book,
    entries: Array.from({ length: totalChapters }, (_, index) => ({
      index,
      title: `Chapter ${index}`,
      url: downloadChapterUrl(bookId, index),
      navigable: true,
      variables: [],
    })),
  };

  const rt1 = createRuntime('hold');
  const coord1 = new SharedDownloadCoordinator(rt1, () => true, async () => [book]);
  await coord1.submit(session);
  await waitFor(() => heldResolvers.length > 0, 'coord1 must hold initial prefetch range');
  assert.equal(coord1.job(sourceId, bookId)?.totalChapters, totalChapters);

  // Cold restart: simulate new coordinator without in-memory Work.
  const rt2 = createRuntime('hold');
  readerForegroundWork(rt2).setForeground(false);
  const coord2 = new SharedDownloadCoordinator(rt2, () => true, async () => [book]);
  t.after(() => coord2.close());
  await coord2.restore();

  const restored = coord2.job(sourceId, bookId);
  assert.ok(restored !== undefined, 'restore() must recover >64 chapter text tail after cold start');
  assert.ok(restored.requestedIndexes.includes(69), 'chapter 69 beyond 64-chapter limit must survive cold start');
  assert.equal(restored.status, 'queued');

  // Cold single-chapter pause must prune only chapter 69 and keep chapter 68 persisted.
  const rtCold = createRuntime('hold');
  readerForegroundWork(rtCold).setForeground(false);
  const coordCold = new SharedDownloadCoordinator(rtCold, () => true, async () => [book]);
  t.after(() => coordCold.close());
  await coordCold.operate('pause', { book, chapterIndexes: [69] });
  const rtAfterPartialPause = createRuntime('hold');
  readerForegroundWork(rtAfterPartialPause).setForeground(false);
  const coordAfterPartialPause = new SharedDownloadCoordinator(rtAfterPartialPause, () => true, async () => [book]);
  t.after(() => coordAfterPartialPause.close());
  await coordAfterPartialPause.restore();
  const afterPartial = coordAfterPartialPause.job(sourceId, bookId);
  assert.ok(afterPartial !== undefined, 'single-chapter cold pause must not wipe the rest of the persisted tail');
  assert.ok(afterPartial.requestedIndexes.includes(68), 'unpaused tail chapter 68 must stay recoverable');
  assert.equal(afterPartial.requestedIndexes.includes(69), false, 'paused tail chapter 69 must be pruned and not resurrected as queued');

  // Cancel on coordAfterPartialPause and verify a third cold start does NOT resurrect the cancelled tail.
  await coordAfterPartialPause.operate('cancel', { book });
  const rt3 = createRuntime('hold');
  readerForegroundWork(rt3).setForeground(false);
  const coord3 = new SharedDownloadCoordinator(rt3, () => true, async () => [book]);
  t.after(() => coord3.close());
  await coord3.restore();
  assert.equal(coord3.job(sourceId, bookId), undefined, 'cancelled >64 chapter tail must not resurrect after cold start');

  // Failed chapter inside persisted >64 tail must NOT resurrect as queued on cold start.
  const { data: failedExport } = await cli.request('runtime.storage.export');
  const failedSnapshot = JSON.parse(String(failedExport['payload']));
  failedSnapshot.chapterDownloadQueue = [
    { sourceId, bookId, chapterIndex: 68, title: 'Chapter 68', url: downloadChapterUrl(bookId, 68), priority: 0, status: 'failed', createdAt: 100, updatedAt: 100, attempts: 3, maxAttempts: 3 },
  ];
  const failedPayload = JSON.stringify(failedSnapshot);
  const { createHash } = await import('node:crypto');
  await cli.request('runtime.storage.apply', {
    payload: failedPayload,
    manifest: {
      ...(failedExport['manifest'] as JsonObject),
      bytes: Buffer.byteLength(failedPayload),
      checksum: createHash('sha256').update(failedPayload).digest('hex'),
    },
  });
  await storageRef.gateway?.savePendingQueueEntry({
    sourceId, bookId, addedAt: book.addedAt, contentKind: 'text', catalogVersion,
    title: book.title, author: book.author, remainingIndexes: [68],
  });
  const rtFailed = createRuntime('hold');
  readerForegroundWork(rtFailed).setForeground(false);
  const coordFailed = new SharedDownloadCoordinator(rtFailed, () => true, async () => [book]);
  t.after(() => coordFailed.close());
  await coordFailed.restore();
  assert.equal(coordFailed.job(sourceId, bookId), undefined, 'failed chapter in persisted tail must not resurrect as queued');

  // A run() failure (item.stopped = true) must clear the persisted tail so cold restart does not auto-resume unstarted chapters.
  const rtRunFail = createRuntime('fail');
  readerForegroundWork(rtRunFail).setForeground(true);
  const coordRunFail = new SharedDownloadCoordinator(rtRunFail, () => true, async () => [book]);
  t.after(() => coordRunFail.close());
  await coordRunFail.submit(session);
  await waitFor(() => coordRunFail.job(sourceId, bookId)?.status === 'failed', 'run() failure must transition job to failed');
  await waitFor(async () => (await storageRef.gateway?.loadPendingQueueEntry(book)) === undefined,
    'run() failure (item.stopped) must clear persisted tail queue');

  for (const resolve of heldResolvers.splice(0)) {
    resolve({ type: 'result', protocolVersion: 1, requestId: 0, data: {} });
  }
  await coord1.close();
});

test('U-P0-8: cold-started queued book with no live job never double-disables resume+download and filter active includes queued', async (t: TestContext) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'b3b-queued-cold-'));
  const dataDirectory = join(filesDir, 'core-data');
  await mkdir(dataDirectory, { recursive: true });
  const cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
  t.after(async () => {
    await cli.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  const sourceId = 's1';
  const bookId = 'queued-cold';
  await importDownloadSource(cli, sourceId);
  await cli.request('bookshelf.add', { sourceId, bookId, title: 'Queued Cold', author: 'Author' });
  await installDownloadCatalog(cli, { sourceId, bookId, title: 'Queued Cold', author: 'Author' }, 1);
  const { data: listedData } = await cli.request('bookshelf.list', { pageProjection: true, limit: 10, contentKind: 'all' });
  const book = (listedData['books'] as ShelfBook[]).find(row => row.sourceId === sourceId && row.bookId === bookId)!;
  const { data: srcData } = await cli.request('source.list', { sourceId });
  const sourceVersion = String((srcData['sources'] as Array<{ sourceVersion: string }>)[0].sourceVersion);

  const { data: exported } = await cli.request('runtime.storage.export');
  const snapshot = JSON.parse(String(exported['payload']));
  snapshot.chapterDownloadQueue = [
    { sourceId, bookId, chapterIndex: 0, title: 'Chapter 0', url: downloadChapterUrl(bookId, 0), priority: 0, status: 'pending', createdAt: 100, updatedAt: 100, attempts: 0, maxAttempts: 3 },
  ];
  const payload = JSON.stringify(snapshot);
  const { createHash } = await import('node:crypto');
  await cli.request('runtime.storage.apply', {
    payload,
    manifest: {
      ...(exported['manifest'] as JsonObject),
      bytes: Buffer.byteLength(payload),
      checksum: createHash('sha256').update(payload).digest('hex'),
    },
  });

  const view = new DownloadBookView(book);
  view.ready = true;
  view.confirmed = true;
  view.chapters = [
    new DownloadChapter(0, 'Chapter 0', downloadChapterUrl(bookId, 0), true, 'queued', false),
  ];

  const caps = resolveEligibleBookCapabilities(view, undefined);
  assert.equal(caps.canPause, true);
  assert.equal(caps.canCancel, true);
  assert.equal(caps.canResume, true, 'residual queued chapter without live job must stay resumable, never double-disabled');

  const activeFiltered = filterDownloadBookViews(
    [new DownloadBookView(book)],
    [makeJob(book, { status: 'queued' })],
    { query: '', type: 'all', state: 'active' },
  );
  assert.equal(activeFiltered.length, 1, 'active filter must include queued jobs even before chapter hydration');

  // Verify SharedDownloadCoordinator.operate("resume") on a real Core queued-only cold book admits instead of throwing.
  let releaseTest4Prefetch: ((value: ReaderCoreResultEvent) => void) | undefined;
  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
    bookAcquisitions: () => ({
      currentSourceVersion: async () => sourceVersion,
      request: (m: string, p: JsonObject = {}, o?: unknown) => runtime.request(m, p, o),
    }),
    async request(method: string, params: JsonObject = {}, options?: unknown): Promise<ReaderCoreResultEvent> {
      if (method === 'cache.book.prefetch') {
        return new Promise<ReaderCoreResultEvent>((resolve) => { releaseTest4Prefetch = resolve; });
      }
      return cli.request(method, params, options as never);
    },
  });
  readerForegroundWork(runtime).setForeground(true);
  const coord = new SharedDownloadCoordinator(runtime, () => true, async () => [book]);
  try {
    const acceptance = await coord.operate('resume', { book });
    assert.equal(acceptance?.accepted, true);
    assert.equal(coord.job(sourceId, bookId) !== undefined, true);
  } finally {
    releaseTest4Prefetch?.({ type: 'result', protocolVersion: 1, requestId: 0, data: {} });
    await coord.close();
  }
});

test('X-P1-10: row trailing action is WYSIWYG with non-danger retry and explicit more button', () => {
  const resolveTrailing = resolveDownloadBookRowTrailingAction;
  assert.equal(typeof resolveTrailing, 'function', 'resolveDownloadBookRowTrailingAction must be exported');

  assert.deepEqual(resolveTrailing!({
    selectable: true, manageable: true, jobStatus: 'downloading',
    hasQueued: false, hasInProgress: true, hasPaused: false, hasFailed: false,
    canPause: true, canResume: false, canDownload: false,
  }), { kind: 'pause', label: '暂停', variant: 'primary', enabled: true, showMore: true });

  assert.deepEqual(resolveTrailing!({
    selectable: true, manageable: true, jobStatus: 'queued',
    hasQueued: true, hasInProgress: false, hasPaused: false, hasFailed: false,
    canPause: true, canResume: false, canDownload: false,
  }), { kind: 'pause', label: '暂停', variant: 'primary', enabled: true, showMore: true });

  assert.deepEqual(resolveTrailing!({
    selectable: true, manageable: true, jobStatus: 'paused',
    hasQueued: false, hasInProgress: false, hasPaused: true, hasFailed: false,
    canPause: false, canResume: true, canDownload: false,
  }), { kind: 'resume', label: '继续', variant: 'tonal', enabled: true, showMore: true });

  const failedAction = resolveTrailing!({
    selectable: true, manageable: true, jobStatus: 'failed',
    hasQueued: false, hasInProgress: false, hasPaused: false, hasFailed: true,
    canPause: false, canResume: true, canDownload: true,
  });
  assert.equal(failedAction.kind, 'retry');
  assert.equal(failedAction.label, '重试');
  assert.notEqual(failedAction.variant, 'danger', 'retry button must not use destructive danger red');
  assert.equal(failedAction.showMore, true);

  assert.deepEqual(resolveTrailing!({
    selectable: true, manageable: true, jobStatus: undefined,
    hasQueued: false, hasInProgress: false, hasPaused: false, hasFailed: false,
    canPause: false, canResume: false, canDownload: true,
  }), { kind: 'manage', label: '管理', variant: 'tonal', enabled: true, showMore: false });
});

test('X-P1-10 + MANGA-02: real Core manga retention release keeps offline cache while disabling releaseRetention, distinct from deleteLocal', async (t: TestContext) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'b3b-manga-retention-'));
  const dataDirectory = join(filesDir, 'core-data');
  await mkdir(dataDirectory, { recursive: true });
  const cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
  t.after(async () => {
    await cli.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  const sourceId = 'manga-ret-src';
  const bookId = 'manga-ret-book';
  const chapterId = downloadChapterUrl(bookId, 0);
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, { sourceId, bookId, title: 'Manga Ret', author: 'Author' }, 1);
  const srcVer = await mangaSourceVersion(cli, sourceId);
  const ch = { sourceId, bookId, chapterId };
  const manifest = mangaManifest(ch, 'v1', srcVer);
  await applyMangaSnapshot(cli, [manifest], [{ chapter: ch, manifestVersion: 'v1' }]);
  await cli.request('manga.retention.set', { chapter: ch, retain: true });

  const book: ShelfBook = {
    sourceId, bookId, title: 'Manga Ret', author: 'Author', contentKind: 'manga', addedAt: 100,
  };
  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
  }, {
    imageResources: {
      isOfflineImageChapterComplete: async () => true,
      listMangaDownloadChapters: async () => [{ sourceId, bookId, chapterId }],
      listMangaDownloadVersions: async () => ['v1'],
      deleteMangaDownload: async () => true,
      invalidateMangaClassifications: () => {},
    },
  });

  const core = new DownloadCore(runtime);
  t.after(() => core.dispose());
  const before = await core.rows(book, () => true);
  assert.equal(before.chapters[0].saved, true);
  assert.equal(before.chapters[0].retained, true, 'retained manga chapter must expose retained=true');

  const canRelease = canReleaseDownloadRetention;
  assert.equal(typeof canRelease, 'function', 'canReleaseDownloadRetention must be exported');
  assert.equal(canRelease([before]), true);

  const textBook = makeBook('s-text', 'b-text', 'text');
  const textView = new DownloadBookView(textBook);
  textView.ready = true;
  textView.confirmed = true;
  textView.chapters = [new DownloadChapter(0, 'T1', 'https://example.test/t0', true, 'completed', true)];
  assert.equal(canRelease([textView]), false, 'MANGA-02: text books must not offer manga releaseRetention');

  const coord = new SharedDownloadCoordinator(runtime, () => true, async () => [book]);
  t.after(() => coord.close());
  assert.equal(typeof coord.releaseRetention, 'function');
  const changed: Array<ShelfBook | undefined> = [];
  coord.subscribe(snap => changed.push(snap.changedBook));
  await coord.releaseRetention({ book });

  const after = await core.rows(book, () => true);
  assert.equal(after.chapters[0].retained, false);
  assert.equal(after.chapters[0].readable(), true, 'releasing retention must keep ordinary cache readable');
  assert.equal(canRelease([after]), false);
  assert.equal(resolveEligibleBookCapabilities(after, undefined).canDelete, true);
  assert.ok(changed.some(item => item?.bookId === bookId), 'releaseRetention must notify cross-entry subscribers via changedBook');
});

test('Denominator stability and coordinator -> SharedDownloadPresentation sync: saved <= navigable total and text job completion notifies presentation', async (t: TestContext) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'b3b-pres-sync-'));
  const dataDirectory = join(filesDir, 'core-data');
  await mkdir(dataDirectory, { recursive: true });
  const cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
  t.after(async () => {
    await cli.close();
    await rm(filesDir, { recursive: true, force: true });
  });

  const sourceId = 's1';
  const bookId = 'vol-book';
  await importDownloadSource(cli, sourceId);
  await cli.request('bookshelf.add', { sourceId, bookId, title: 'Vol Book', author: 'Author' });
  await installDownloadCatalog(cli, { sourceId, bookId, title: 'Vol Book', author: 'Author' }, 1);
  const { data: listedData } = await cli.request('bookshelf.list', { pageProjection: true, limit: 10, contentKind: 'all' });
  const book = (listedData['books'] as ShelfBook[]).find(row => row.sourceId === sourceId && row.bookId === bookId)!;

  const view = new DownloadBookView(book);
  view.ready = true;
  view.confirmed = true;
  view.chapters = [
    new DownloadChapter(0, 'Volume 1', '', false, 'completed', true),
    new DownloadChapter(1, 'Ch 1', 'https://example.test/1', true, 'completed', true),
    new DownloadChapter(2, 'Ch 2', 'https://example.test/2', true, 'missing', false),
  ];
  assert.equal(view.total(), 2);
  assert.equal(view.saved(), 1, 'non-navigable chapter must never be counted in saved()');

  // When a book already has a known totalCount (>0), re-hydration (ready=false) must keep totalCount stable
  // instead of snapping to jobTotalChapters.
  const stable = resolveDownloadBookRowTrackState({
    sourceId: 's1', contentKind: 'text', ready: false, savedCount: 1, totalCount: 100,
    jobProcessedChapters: 1, jobTotalChapters: 3,
  });
  assert.equal(stable.total, 100, 'progress denominator must not snap to partial job size when totalCount is already known');

  // Coordinator -> SharedDownloadPresentation sync: text job completing must trigger presentation status refresh.
  let listener: ((snap: unknown) => void) | undefined;
  let statusCalls = 0;
  const dispatchReal = (method: string, params: JsonObject = {}, options?: unknown): Promise<ReaderCoreResultEvent> => {
    if (method === 'cache.book.status') statusCalls += 1;
    return cli.request(method, params, options as never);
  };
  const rt = createDownloadRuntimePortFixture({
    ...cli,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
    currentLibraryActivationChecker: () => () => true,
    bookAcquisitions: () => ({ request: dispatchReal }),
    request: dispatchReal,
    requestBook: dispatchReal,
  });
  rt.downloads.getDownloadCoordinator = () => ({
    jobs: () => [],
    books: () => [book],
    snapshot: () => ({ books: [book], jobs: [], restoring: false, error: '' }),
    subscribe: (cb: (snap: unknown) => void) => { listener = cb; return () => {}; },
    operate: async () => {},
    reconcileReceipts: async () => {},
  });
  rt.downloads.getDownloadStorageGateway = () => ({
    completedBooks: async () => [],
    summary: async () => ({}),
    readPolicy: async () => undefined,
    cleanup: async () => ({}),
    configurePolicy: async () => ({}),
  });

  const pres = new SharedDownloadPresentation();
  pres.open(rt as never, 'sync-test', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await waitFor(() => statusCalls >= 1 && pres.paint.rows[0]?.confirmed === true, 'initial hydration must finish');
  const beforeCalls = statusCalls;
  listener?.({ books: [book], jobs: [makeJob(book, { status: 'completed', completedChapters: 1, processedChapters: 1, totalChapters: 1 })], restoring: false, error: '' });
  await waitFor(() => statusCalls > beforeCalls, 'text job completion must trigger status refresh in presentation');
  pres.dispose();
});
