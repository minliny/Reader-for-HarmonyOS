import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { applyMangaSnapshot, mangaManifest, mangaSourceVersion } from '../helpers/manga-core-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import type { MangaChapterIdentity } from '../../entry/src/main/ets/common/MangaContracts.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReadingOfflineOperation } from '../../entry/src/main/ets/features/reading/application/ReadingOfflineHost.ts';
import type { ReaderDirectoryScene } from '../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.util': createStrictOhosUtilStub(),
    '@ohos.file.fs': createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});
const { ReaderDirectoryOperations } = await import('../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts');
const { projectDirectoryRecoverySurface, projectReaderOfflineRecovery } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingDirectoryRecovery.ts');
const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
const { SharedDownloadCoordinator } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

async function fixture(t: TestContext, reading = false, twoBooks = false) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-offline-manga-menu-'));
  let coordinator: InstanceType<typeof SharedDownloadCoordinator> | undefined;
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    await coordinator?.close();
    await cli?.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });
  const core = cli = await createRealCoreCliRuntime({ dataDirectory });
  const identity = { sourceId: 'fixture-source', bookId: 'fixture-book' };
  const book = { ...identity, title: 'Comic', author: 'Author' };
  await importDownloadSource(core, identity.sourceId, 2);
  const sourceVersion = await mangaSourceVersion(core, identity.sourceId);
  await installDownloadCatalog(core, book, 2);
  const session: RemoteReadingSession = {
    identity, contentKind: 'manga', acquisitionMode: 'offline', sourceVersion,
    catalogVersion: 'directory', detailUrl: 'https://example.test/book', tocUrl: 'https://example.test/toc',
    book, continuationVariables: [], hostRequirements: [],
    entries: [0, 1].map(index => ({ index, title: `Chapter ${index}`,
      url: downloadChapterUrl(identity.bookId, index), variables: [] })),
  };
  const owners = session.entries.map(entry => ({ ...identity, chapterId: entry.url }));
  const versions = ['chapter-0-v1', 'chapter-1-v1'];
  const manifests = owners.map((owner, index) => mangaManifest(owner, versions[index], sourceVersion));
  const second = { ...identity, bookId: 'other-book' };
  const otherBook = { ...book, ...second, title: 'Other Comic' };
  if (twoBooks) {
    await installDownloadCatalog(core, otherBook, 2);
    manifests.push(mangaManifest({ ...second, chapterId: downloadChapterUrl(second.bookId, 0) }, 'other-v1', sourceVersion));
  }
  const heads = manifests.map(({ chapter, manifestVersion }) => ({ chapter, manifestVersion }));
  await applyMangaSnapshot(core, manifests, heads);
  for (const chapter of owners) await core.request('manga.retention.set', { chapter, retain: true, retainedAt: 1 });

  // The HarmonyOS runtime owns image files and decides whether an in-use
  // version can be deleted. Core owns retention and the exact directory version.
  const disk = new Set(versions);
  const releases: string[] = [], removals: string[] = [], feedback: string[] = [];
  let protectedVersion: string | undefined;
  let failDirectoryStatus = false;
  let expectClearQuery = false;
  let clearing = false;
  let onDirectoryRead: (() => void | Promise<void>) | undefined;
  let offline: ReadingOfflineOperation | undefined;
  const reads: string[] = [];
  const controls: string[] = [];
  const runtime = createDownloadRuntimePortFixture({
    ...core,
    async request(method: string, params: JsonObject = {}) {
      reads.push(method);
      if (method === 'cache.book.status') {
        const onRead = onDirectoryRead;
        onDirectoryRead = undefined;
        if (onRead) await onRead();
        if (failDirectoryStatus) throw new Error('directory unavailable');
      }
      if (method === 'manga.retention.set') {
        const chapter = params.chapter as MangaChapterIdentity;
        assert.deepEqual(chapter, owners.find(owner => owner.chapterId === chapter.chapterId));
        assert.equal(typeof params.retain, 'boolean');
        if (!params.retain) releases.push(chapter.chapterId);
      } else if (clearing && method.startsWith('cache.clear')) {
        assert.ok(['cache.clear', 'cache.clear.operation.query', 'cache.clear.operation.settle'].includes(method));
      } else if (!expectClearQuery || method !== 'cache.clear.operation.query') {
        assert.ok(method === 'cache.book.status' || method === 'manga.retention.list', `unexpected request ${method}`);
      }
      return core.request(method, params);
    },
  }, {
    imageResources: {
      listMangaDownloadChapters: async (_source: string, bookId: string) => bookId === identity.bookId ? owners : [],
      listMangaDownloadVersions: async (chapter: MangaChapterIdentity) =>
        [...disk].filter(version =>
          version.startsWith(`chapter-${owners.findIndex(owner => owner.chapterId === chapter.chapterId)}-`)),
      deleteMangaDownload: async (chapter: MangaChapterIdentity, version: string) => {
        assert.ok(owners.some(owner => owner.chapterId === chapter.chapterId));
        removals.push(version);
        return version === protectedVersion ? false : disk.delete(version);
      },
    },
  });
  let scene: ReaderDirectoryScene = {
    owner: runtime as never, session, book: { ...identity, ...session.book } as never, retired: false,
    mount: 1, navigation: 2, presentation: 3, sessionGeneration: 4,
    directoryVisible: true, acceptsProjection: true, foreground: true, reading, offlineBusy: false,
  };
  const reopen = () => { scene = { ...scene, presentation: scene.presentation + 1 }; };
  let entries: LocalReadingTocEntry[] = session.entries;
  let afterExit: (() => void) | undefined;
  const diagnostics: string[] = [];
  let nextFeedback: (() => void) | undefined;
  let retrySettled: (() => void) | undefined;
  const operations = new ReaderDirectoryOperations({
    scene: () => scene, ownsRuntime: owner => owner === scene.owner,
    currentEntries: () => entries, replaceEntries: next => { entries = next; },
    publishBookmarks() {}, refreshMangaDirectory() {}, openDownloadProgress() {},
    publishOffline(operation) {
      const wasRetrying = offline?.recoveryAction === 'reconcile';
      offline = operation;
      if (wasRetrying && !operation?.recoveryAction) retrySettled?.();
    },
    feedback: message => { feedback.push(message); nextFeedback?.(); },
    canExitReader: () => true, afterReaderExitInDetail: action => { afterExit = action; },
    confirmOfflineClear: () => assert.fail('ordinary cache clear must remain independent'),
    diagnostic(_kind, error) { diagnostics.push(error.message); },
  });
  return {
    operations, disk, releases, removals, feedback, diagnostics, owners, controls,
    async queueChapter() {
      await core.request('cache.book.prefetch', { ...identity, chapterRange: [0, 1], contentKind: 'manga', requestedAt: Date.now() });
      const queue = createDownloadRuntimePortFixture({
        ...core,
        bookAcquisitions: () => ({ currentSourceVersion: (sourceId: string) => mangaSourceVersion(core, sourceId) }),
        async request(method: string, params: JsonObject = {}) {
          if (method === 'book.detail' || method === 'book.toc' || method === 'manga.chapter.get') throw new Error('unexpected online request ' + method);
          if (['cache.download.pause', 'cache.download.cancel', 'cache.download.resume'].includes(method)) controls.push(method);
          return core.request(method, params);
        },
      });
      // Leave resumed work queued so the directory observes the control, not a later materialization.
      coordinator = new SharedDownloadCoordinator(queue, () => scene.owner === runtime);
      coordinator.subscribe(({ jobs }) => {
        if (jobs.some(job => job.status === 'queued')) readerForegroundWork(queue).setForeground(false);
      });
      runtime.downloads.getDownloadCoordinator = () => coordinator!;
    },
    async openSecondBook() {
      assert.ok(twoBooks);
      await core.request('cache.book.prefetch', { ...second, chapterRange: [0, 1], contentKind: 'manga', requestedAt: Date.now() });
      const chapters = session.entries.map(entry => ({ ...entry, url: downloadChapterUrl(second.bookId, entry.index) }));
      scene = { ...scene, book: otherBook as never, session: { ...session, book: otherBook, identity: second, entries: chapters },
        presentation: scene.presentation + 1, navigation: scene.navigation + 1, sessionGeneration: scene.sessionGeneration + 1 };
      entries = chapters;
    },
    returnToFirstBook() {
      scene = { ...scene, session, book: book as never, navigation: scene.navigation + 1,
        presentation: scene.presentation + 1, sessionGeneration: scene.sessionGeneration + 1 };
      entries = session.entries;
    },
    showReader() { scene = { ...scene, directoryVisible: false, reading: true }; },
    async clearAndRequeue() {
      const status = await core.request('cache.book.status', { ...identity, includeGlobalStats: false, includeChapterStates: true });
      assert.ok(typeof status.data.catalogVersion === 'string' && status.data.catalogVersion);
      session.catalogVersion = status.data.catalogVersion;
      const host = operations.offlineHost(scene.owner!);
      assert.ok(host);
      clearing = true;
      await host.clearBook(operations.offlineBinding(scene.owner!, session));
      clearing = false;
      assert.equal(reads.filter(method => method === 'cache.clear').length, 1, diagnostics.join(', '));
      assert.equal(offline?.action, 'clear');
      assert.equal(offline.projection.receipt.confirmation, 'confirmed', diagnostics.join(', '));
      assert.equal(offline.materialization, 'failed');
      await core.request('cache.book.prefetch', { ...identity, chapterRange: [0, 1], contentKind: 'manga', requestedAt: Date.now() });
    },
    async pendingClear() {
      const file = join(dataDirectory, 'reader-cache-clear-intent-v1.json');
      const { data } = await core.request('cache.clear.operation.query');
      const sequence = ((data.head as { sequence: number } | null)?.sequence ?? 0) + 1;
      const params = { ...identity, scope: 'book', operationId: '12345678-1234-4234-8123-000000000999/' + sequence, sequence };
      const original = JSON.stringify({ version: 1, method: 'cache.clear', phase: 'pending', context: identity, params,
        ...await core.readLibraryBackupIdentity() });
      await writeFile(file, original);
      expectClearQuery = true;
      return async () => {
        assert.equal(await readFile(file, 'utf8'), original);
        assert.deepEqual(reads.filter(method => method.startsWith('cache.clear')), ['cache.clear.operation.query']);
      };
    },
    async chapterState() {
      const status = await core.request('cache.book.status', { ...scene.session!.identity, includeGlobalStats: false });
      return (status.data.chapters as JsonObject[])[0].state;
    },
    failStatus: (fail: boolean) => { failDirectoryStatus = fail; },
    recovery: () => operations.recovery(undefined, offline),
    surface: () => projectDirectoryRecoverySurface(operations.recovery(undefined, offline)),
    changeTarget: () => { session.entries[0] = { ...session.entries[0], url: 'https://example.test/changed' }; },
    entries: () => entries,
    reopen,
    foreground(value: boolean) { scene = { ...scene, foreground: value }; },
    backgroundDuringRead: () => { onDirectoryRead = () => { scene = { ...scene, foreground: false }; }; },
    reopenDuringRead: () => { onDirectoryRead = reopen; },
    async reloadOffline() {
      const host = operations.offlineHost(scene.owner!);
      assert.ok(host);
      await host.load(operations.offlineBinding(scene.owner!, scene.session!));
    },
    nextRetryPublication() {
      return new Promise<void>(resolve => { retrySettled = resolve; });
    },
    async startDelayedRetry() {
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      onDirectoryRead = () => { started.resolve(); return release.promise; };
      const recovery = operations.recovery(undefined, offline);
      operations.reconcileOffline(recovery.offline.generation, recovery.presentationId, false);
      await started.promise;
      assert.equal(operations.recovery(undefined, offline).offlineBusy, true);
      return async () => {
        release.resolve();
        await new Promise<void>(resolve => setImmediate(resolve));
      };
    },
    async retryUnavailableRead() {
      const recovery = operations.recovery(undefined, offline);
      const start = reads.length;
      await new Promise<void>(resolve => {
        retrySettled = resolve;
        operations.reconcileOffline(recovery.offline.generation, recovery.presentationId, false);
      });
      assert.deepEqual(reads.slice(start), ['cache.book.status']);
    },
    async retryRead() {
      const recovery = operations.recovery(undefined, offline);
      assert.equal(recovery.offlineKind, 'readback');
      assert.equal(recovery.offline.canRetry, true);
      const start = reads.length;
      await new Promise<void>(resolve => {
        nextFeedback = resolve;
        operations.reconcileOffline(recovery.offline.generation, recovery.presentationId, false);
      });
      assert.deepEqual(reads.slice(start), ['cache.book.status', 'manga.retention.list']);
      assert.equal(operations.recovery(undefined, offline).offline.visible, false);
    },
    async retryClearRead() {
      const recovery = operations.recovery(undefined, offline);
      assert.equal(recovery.offlineKind, 'result');
      const start = reads.length;
      await new Promise<void>(resolve => {
        retrySettled = resolve;
        operations.reconcileOffline(recovery.offline.generation, recovery.presentationId, false);
      });
      assert.deepEqual(reads.slice(start), ['cache.book.status', 'manga.retention.list']);
      assert.equal(operations.recovery(undefined, offline).offlineKind, 'result');
    },
    async changeVersion(index: number) {
      const chapter = owners[index];
      const manifestVersion = `chapter-${index}-v2`;
      manifests.push(mangaManifest(chapter, manifestVersion, sourceVersion));
      heads[index] = { chapter, manifestVersion };
      await applyMangaSnapshot(core, manifests, heads);
      const { data } = await core.request('cache.book.status', { ...identity, includeGlobalStats: false });
      assert.equal((data.chapters as JsonObject[])[index].mangaManifestVersion, manifestVersion);
    },
    retentionVersion: async (index: number) => {
      const { data } = await core.request('manga.retention.get', { chapter: owners[index] });
      return (data.retention as JsonObject | null)?.manifestVersion;
    },
    protect: (version: string): void => { protectedVersion = version; },
    exit: (): Promise<void> => {
      assert.ok(afterExit);
      scene = { ...scene, reading: false, navigation: 9, session: { ...session, entries: session.entries.slice() } };
      return new Promise(resolve => { nextFeedback = resolve; afterExit!(); });
    },
  };
}

test('manga reading menus release selected and whole-book retention while keeping the image files', async (t) => {
  const run = await fixture(t);
  assert.ok((await run.operations.loadMangaActions(0)).some(action => action.id === 'releaseRetention'));
  await run.operations.performMangaAction('releaseRetention', 0);
  assert.deepEqual(run.releases, [run.owners[0].chapterId]);
  assert.equal(await run.retentionVersion(0), undefined);
  assert.equal(await run.retentionVersion(1), 'chapter-1-v1');
  assert.deepEqual([...run.disk], ['chapter-0-v1', 'chapter-1-v1']);
  const whole = await fixture(t);
  await whole.operations.loadMangaActions();
  await whole.operations.performMangaAction('releaseRetention');
  assert.deepEqual(whole.releases, whole.owners.map(owner => owner.chapterId));
  assert.deepEqual(whole.removals, []);
  assert.equal(await whole.retentionVersion(0), undefined);
  assert.equal(await whole.retentionVersion(1), undefined);
});

test('manga reading menus delete selected and whole-book editions while preserving a protected version', async (t) => {
  const single = await fixture(t);
  await single.operations.loadMangaActions(0);
  await single.operations.performMangaAction('deleteDownloads', 0);
  assert.deepEqual(single.removals, ['chapter-0-v1']);
  assert.deepEqual([...single.disk], ['chapter-1-v1']);
  assert.equal(await single.retentionVersion(0), undefined);
  assert.equal(await single.retentionVersion(1), 'chapter-1-v1');

  const whole = await fixture(t);
  whole.protect('chapter-1-v1');
  await whole.operations.loadMangaActions();
  await whole.operations.performMangaAction('deleteDownloads');
  assert.deepEqual(whole.removals, ['chapter-0-v1', 'chapter-1-v1']);
  assert.deepEqual([...whole.disk], ['chapter-1-v1']);
  assert.match(whole.feedback.at(-1) ?? '', /仍在使用/);
  assert.equal(await whole.retentionVersion(0), undefined);
  assert.equal(await whole.retentionVersion(1), 'chapter-1-v1');
});

test('manga reading menus reject new manifest revisions before release, including deletion deferred until exit', async (t) => {
  const single = await fixture(t);
  await single.operations.loadMangaActions(0);
  await single.changeVersion(0);
  await single.operations.performMangaAction('releaseRetention', 0);
  assert.deepEqual(single.releases, []);
  assert.match(single.diagnostics.at(-1) ?? '', /下载版本已变化/);
  assert.equal(await single.retentionVersion(0), 'chapter-0-v1');

  const afterReader = await fixture(t, true);
  await afterReader.operations.loadMangaActions();
  await afterReader.operations.performMangaAction('deleteDownloads');
  await afterReader.changeVersion(1);
  await afterReader.exit();
  assert.deepEqual(afterReader.releases, []);
  assert.deepEqual(afterReader.removals, []);
  assert.match(afterReader.diagnostics.at(-1) ?? '', /下载版本已变化/);
  assert.equal(await afterReader.retentionVersion(1), 'chapter-1-v1');
});

for (const action of ['pause', 'cancel', 'resume'] as const) {
  test(`directory control reports confirmed ${action} once and retries only the failed read`, { timeout: 10000 }, async t => {
    const run = await fixture(t);
    await run.queueChapter();
    const expected: string[] = [];
    if (action === 'resume') {
      await run.operations.performMangaAction('pause', 0);
      assert.deepEqual(run.feedback.splice(0), ['下载已暂停，已获取的内容保留']);
      expected.push('cache.download.pause');
    }
    assert.ok((await run.operations.loadMangaActions(0)).some(item => item.id === action));
    const original = run.entries();
    run.failStatus(true);
    await run.operations.performMangaAction(action, 0);
    expected.push('cache.download.' + action);
    assert.deepEqual(run.controls, expected, run.diagnostics.join(', '));
    assert.equal(await run.chapterState(), action === 'resume' ? 'queued' : action === 'pause' ? 'paused' : 'cancelled');
    const surface = run.surface();
    assert.equal(surface.resultItems[0]?.showReadbackRetry, true);
    assert.equal(surface.resultItems[0]?.canRetryReadback, true);
    assert.equal(surface.resultItems[0]?.readbackFailed, true);
    assert.equal(run.feedback.length + surface.readbackFailedIdentities.length, 1);
    assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败']);
    assert.deepEqual(run.diagnostics, ['directory unavailable']);
    assert.equal(run.entries(), original);
    run.failStatus(false);
    await run.retryRead();
    assert.deepEqual(run.controls, expected);
    assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败', '离线操作已确认']);
  });
}

test('directory control cannot send a late result into a reopened directory', async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.reopenDuringRead();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  assert.deepEqual(run.feedback, []);
  assert.equal(run.recovery().offline.visible, false);
});

test('directory control rejects a mismatched chapter before dispatch and cannot claim a saved result', async t => {
  const run = await fixture(t);
  await run.queueChapter();
  const state = await run.chapterState();
  assert.ok((await run.operations.loadMangaActions(0)).some(action => action.id === 'pause'));
  run.changeTarget();
  await run.operations.performMangaAction('pause', 0);
  assert.deepEqual(run.controls, []);
  assert.equal(await run.chapterState(), state);
  assert.equal(run.recovery().offline.visible, false);
  assert.deepEqual(run.feedback, ['下载操作未完成，请重新读取状态后重试']);
});

test('a later cancel readback has its own retry after the previous pause readback was resolved', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  const pause = run.recovery();
  run.failStatus(false);
  await run.retryRead();
  run.failStatus(true);
  await run.operations.performMangaAction('cancel', 0);
  assert.equal(await run.chapterState(), 'cancelled');
  assert.equal(run.recovery().offlineKind, 'readback');
  assert.notEqual(run.recovery().offline.generation, pause.offline.generation);
  run.failStatus(false);
  run.operations.reconcileOffline(pause.offline.generation, pause.presentationId, false);
  await run.retryRead();
  assert.deepEqual(run.feedback, [
    '下载状态已保存，列表刷新失败', '离线操作已确认', '下载状态已保存，列表刷新失败', '离线操作已确认',
  ]);
  assert.deepEqual(run.controls, ['cache.download.pause', 'cache.download.cancel']);
});

test('two failed directory control reads keep only the latest control retryable', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  const pause = run.recovery();
  assert.equal(pause.offlineKind, 'readback');
  run.failStatus(false);
  assert.ok((await run.operations.loadMangaActions(0)).some(action => action.id === 'cancel'));
  run.failStatus(true);
  await run.operations.performMangaAction('cancel', 0);
  assert.equal(await run.chapterState(), 'cancelled');
  const cancel = run.recovery();
  assert.equal(cancel.offlineKind, 'readback');
  assert.notEqual(cancel.offline.generation, pause.offline.generation);
  run.failStatus(false);
  run.operations.reconcileOffline(pause.offline.generation, pause.presentationId, false);
  assert.equal(run.recovery().offlineBusy, false);
  await run.retryRead();
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败', '下载状态已保存，列表刷新失败', '离线操作已确认']);
  assert.deepEqual(run.controls, ['cache.download.pause', 'cache.download.cancel']);
});

test('a successful directory cancel keeps its original confirmation and offers no retry', async t => {
  const run = await fixture(t);
  await run.queueChapter();
  await run.operations.performMangaAction('cancel', 0);
  assert.equal(await run.chapterState(), 'cancelled');
  assert.equal(run.recovery().offline.visible, false);
  assert.deepEqual(run.controls, ['cache.download.cancel']);
  assert.deepEqual(run.feedback, ['下载任务已取消，已获取的下载内容保留']);
});

test('a new successful cancel retires the previous failed pause read without another write', async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  assert.equal(run.recovery().offlineKind, 'readback');
  run.failStatus(false);
  await run.operations.performMangaAction('cancel', 0);
  assert.equal(await run.chapterState(), 'cancelled');
  assert.equal(run.recovery().offline.visible, false);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败', '下载任务已取消，已获取的下载内容保留']);
  assert.deepEqual(run.controls, ['cache.download.pause', 'cache.download.cancel']);
});

test('directory control cannot replace an unresolved cache clear with a confirmed download receipt', async t => {
  const run = await fixture(t);
  await run.queueChapter();
  const verifyPending = await run.pendingClear();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  assert.equal(run.recovery().offlineKind, 'pending');
  assert.equal(run.recovery().canContinueOffline, true);
  assert.deepEqual(run.surface().readbackFailedIdentities, []);
  await verifyPending();
  assert.deepEqual(run.controls, ['cache.download.pause']);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败']);
});

test('a successful late cancellation leaves a reopened directory untouched', async t => {
  const run = await fixture(t);
  await run.queueChapter();
  const original = run.entries();
  run.reopenDuringRead();
  await run.operations.performMangaAction('cancel', 0);
  assert.equal(await run.chapterState(), 'cancelled');
  assert.deepEqual(run.controls, ['cache.download.cancel']);
  assert.deepEqual(run.feedback, []);
  assert.equal(run.entries(), original);
  assert.equal(run.recovery().offline.visible, false);
});

test('another book can retry its own failed pause read in the same runtime', { timeout: 10000 }, async t => {
  const run = await fixture(t, false, true);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  const first = run.recovery();
  assert.equal(first.offlineKind, 'readback');
  run.failStatus(false);
  await run.openSecondBook();
  assert.ok((await run.operations.loadMangaActions(0)).some(item => item.id === 'pause'));
  assert.equal(run.recovery().offline.visible, false);
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  const second = run.recovery();
  assert.equal(second.offlineKind, 'readback');
  assert.deepEqual(run.surface().readbackFailedIdentities, []);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败', '下载状态已保存，列表刷新失败']);
  assert.notEqual(second.offline.generation, first.offline.generation);
  run.failStatus(false);
  run.operations.reconcileOffline(first.offline.generation, first.presentationId, false);
  assert.equal(run.recovery().offlineBusy, false);
  await run.retryRead();
  assert.deepEqual(run.controls, ['cache.download.pause', 'cache.download.pause']);
});

test('a closed reader popup retains its retry without repeating the control feedback on reopening', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.showReader();
  assert.ok((await run.operations.loadMangaActions(0)).some(item => item.id === 'pause'));
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败']);
  run.failStatus(false);
  assert.ok((await run.operations.loadMangaActions(0)).some(item => item.id === 'resume'));
  const initial = run.surface();
  assert.deepEqual(initial.readbackFailedIdentities, []);
  assert.equal(initial.resultItems[0]?.showReadbackRetry, true);
  run.failStatus(true);
  await run.retryUnavailableRead();
  const retry = run.surface();
  assert.deepEqual(retry.readbackFailedIdentities, [initial.resultItems[0].identity]);
  assert.equal(retry.resultItems[0].canRetryReadback, true);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败']);
  run.failStatus(false);
  await run.retryRead();
  assert.deepEqual(run.controls, ['cache.download.pause']);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败', '离线操作已确认']);
});

test('a failed pause read in another book leaves a pending clear and its actions intact', { timeout: 10000 }, async t => {
  const run = await fixture(t, false, true);
  await run.queueChapter();
  const verifyPending = await run.pendingClear();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  const pending = run.recovery();
  assert.equal(pending.offlineKind, 'pending');
  await run.openSecondBook();
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  assert.equal(run.recovery().offline.visible, false);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败', '下载状态已保存，列表刷新失败']);
  run.returnToFirstBook();
  assert.equal(run.recovery().offline.generation, pending.offline.generation);
  assert.equal(run.recovery().canContinueOffline, true);
  assert.equal(run.surface().pendingItems[0]?.canReconcile, true);
  await verifyPending();
  assert.deepEqual(run.controls, ['cache.download.pause', 'cache.download.pause']);
});

test('a retired cancel read cannot block the next book from retrying a failed pause read', { timeout: 10000 }, async t => {
  const run = await fixture(t, false, true);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  const first = run.recovery();
  assert.equal(first.offlineKind, 'readback');
  assert.equal(await run.chapterState(), 'paused');
  run.reopenDuringRead();
  await run.operations.performMangaAction('cancel', 0);
  assert.equal(await run.chapterState(), 'cancelled');
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败']);
  await run.openSecondBook();
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  const second = run.recovery();
  assert.equal(second.offlineKind, 'readback');
  assert.notEqual(second.offline.generation, first.offline.generation);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败', '下载状态已保存，列表刷新失败']);
  run.failStatus(false);
  await run.retryRead();
  assert.deepEqual(run.controls, ['cache.download.pause', 'cache.download.cancel', 'cache.download.pause']);
});

test('a pause read failure keeps a confirmed clear result and reports only the control feedback', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.clearAndRequeue();
  const clear = run.recovery();
  assert.equal(clear.offlineKind, 'result');
  assert.equal(clear.canContinueOffline, false);
  assert.equal(clear.canDiscardOffline, false);
  const previous = run.feedback.length;
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  const result = run.recovery();
  assert.equal(result.offline.generation, clear.offline.generation);
  assert.equal(result.offlineKind, 'result');
  assert.equal(result.offline.message, clear.offline.message);
  const surface = run.surface();
  assert.equal(surface.resultItems[0].canRetryReadback, true);
  assert.deepEqual(run.feedback.slice(previous), ['下载状态已保存，列表刷新失败']);
  assert.equal(run.feedback.length - previous + surface.readbackFailedIdentities.length, 1);
  await run.retryUnavailableRead();
  assert.deepEqual(run.surface().readbackFailedIdentities, [surface.resultItems[0].identity]);
  assert.deepEqual(run.controls, ['cache.download.pause']);
});

test('a delayed retry in the previous book cannot claim a newer control read', { timeout: 10000 }, async t => {
  const run = await fixture(t, false, true);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  const first = run.recovery();
  const finishFirst = await run.startDelayedRetry();
  await run.openSecondBook();
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  const second = run.recovery();
  await finishFirst();
  assert.equal(second.offlineKind, 'readback');
  assert.notEqual(second.offline.generation, first.offline.generation);
  assert.equal(run.recovery().offline.generation, second.offline.generation);
  assert.deepEqual(run.surface().readbackFailedIdentities, []);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败', '下载状态已保存，列表刷新失败']);
  run.failStatus(false);
  await run.retryRead();
  assert.deepEqual(run.controls, ['cache.download.pause', 'cache.download.pause']);
});

test('a delayed retry cannot report the success of a later cancel read', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  const finishFirst = await run.startDelayedRetry();
  run.failStatus(false);
  await run.operations.performMangaAction('cancel', 0);
  assert.equal(await run.chapterState(), 'cancelled');
  run.failStatus(true);
  await finishFirst();
  assert.equal(run.recovery().offline.visible, false);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败', '下载任务已取消，已获取的下载内容保留']);
  assert.deepEqual(run.controls, ['cache.download.pause', 'cache.download.cancel']);
});

test('a retired independent retry cannot publish a failure in a reopened directory', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  const original = run.recovery();
  const finishFirst = await run.startDelayedRetry();
  run.reopen();
  await finishFirst();
  run.failStatus(false);
  assert.ok((await run.operations.loadMangaActions(0)).some(item => item.id === 'resume'));
  assert.notEqual(run.recovery().presentationId, original.presentationId);
  assert.equal(run.recovery().offline.generation, original.offline.generation);
  assert.equal(run.recovery().offlineBusy, false);
  assert.deepEqual(run.surface().readbackFailedIdentities, []);
  await run.retryRead();
  assert.deepEqual(run.controls, ['cache.download.pause']);
});

test('a reopened directory owns its fresh read while the retired retry is still delayed', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  const original = run.recovery();
  const finishFirst = await run.startDelayedRetry();
  run.reopen();
  await run.reloadOffline();
  await finishFirst();
  const current = run.recovery();
  assert.equal(current.offline.generation, original.offline.generation);
  assert.equal(current.offlineKind, 'readback');
  assert.equal(current.offlineBusy, false);
  assert.equal(current.offline.canRetry, true);
  assert.deepEqual(run.surface().readbackFailedIdentities, [run.surface().resultItems[0].identity]);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败']);
  run.failStatus(false);
  await run.retryRead();
  assert.deepEqual(run.controls, ['cache.download.pause']);
});

test('a fresh read after an incomplete clear reports only one failure when a retired retry returns', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.clearAndRequeue();
  const clear = run.recovery();
  const priorFeedback = run.feedback.length;
  assert.match(run.feedback[0], /缓存清理未完成/);
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  assert.deepEqual(run.feedback.slice(priorFeedback), ['下载状态已保存，列表刷新失败']);
  const finishFirst = await run.startDelayedRetry();
  run.reopen();
  await run.reloadOffline();
  await finishFirst();
  const current = run.recovery();
  assert.equal(current.offlineKind, 'result');
  assert.equal(current.offline.generation, clear.offline.generation);
  assert.equal(current.offline.message, clear.offline.message);
  assert.equal(current.offlineBusy, false);
  const surface = run.surface();
  assert.equal(surface.resultItems[0].showReadbackRetry, true);
  assert.deepEqual(surface.readbackFailedIdentities, [surface.resultItems[0].identity]);
  assert.deepEqual(run.feedback.slice(priorFeedback), ['下载状态已保存，列表刷新失败']);
  assert.deepEqual(run.controls, ['cache.download.pause']);
});

test('a reopened manga menu keeps a retryable clear result until an independent read succeeds', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.clearAndRequeue();
  const clear = run.recovery();
  run.showReader();
  run.failStatus(false);
  assert.ok((await run.operations.loadMangaActions(0)).some(item => item.id === 'pause'));
  const previous = run.feedback.length;
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  assert.equal(await run.chapterState(), 'paused');
  run.failStatus(false);
  assert.ok((await run.operations.loadMangaActions(0)).some(item => item.id === 'resume'));
  const popup = projectReaderOfflineRecovery(run.recovery());
  assert.equal(popup.offline.visible, true);
  assert.equal(popup.offlineKind, 'result');
  assert.equal(popup.offline.generation, clear.offline.generation);
  assert.equal(popup.offline.message, clear.offline.message);
  const surface = projectDirectoryRecoverySurface(popup);
  assert.equal(surface.resultItems[0].showReadbackRetry, true);
  assert.equal(surface.resultItems[0].canRetryReadback, true);
  assert.deepEqual(surface.readbackFailedIdentities, []);
  assert.deepEqual(run.feedback.slice(previous), ['下载状态已保存，列表刷新失败']);
  run.failStatus(true);
  const finish = await run.startDelayedRetry();
  const busy = projectDirectoryRecoverySurface(projectReaderOfflineRecovery(run.recovery()));
  assert.equal(busy.resultItems[0].identity, surface.resultItems[0].identity);
  assert.equal(busy.resultItems[0].renderKey, surface.resultItems[0].renderKey);
  assert.equal(busy.resultItems[0].showReadbackRetry, true);
  assert.equal(busy.resultItems[0].busy, true);
  await finish();
  const failed = projectDirectoryRecoverySurface(projectReaderOfflineRecovery(run.recovery()));
  assert.equal(failed.resultItems[0].renderKey, surface.resultItems[0].renderKey);
  assert.deepEqual(failed.readbackFailedIdentities, [surface.resultItems[0].identity]);
  run.failStatus(false);
  await run.retryClearRead();
  assert.equal(run.recovery().offline.generation, clear.offline.generation);
  assert.equal(projectReaderOfflineRecovery(run.recovery()).offline.visible, false);
  assert.deepEqual(run.controls, ['cache.download.pause']);
});

test('the full directory and its open menu share one read failure notice and both keep retry', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  await run.retryUnavailableRead();
  const directory = run.surface();
  const popup = projectDirectoryRecoverySurface(projectReaderOfflineRecovery(run.recovery(), true));
  const item = directory.resultItems[0];
  assert.equal(item.showReadbackRetry, true);
  assert.equal(popup.resultItems[0].identity, item.identity);
  assert.equal(popup.resultItems[0].showReadbackRetry, true);
  assert.equal(popup.resultItems[0].canRetryReadback, true);
  assert.deepEqual(directory.readbackFailedIdentities, [item.identity]);
  assert.deepEqual(popup.readbackFailedIdentities, []);
  assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败']);
  run.failStatus(false);
  await run.retryRead();
  assert.deepEqual(run.controls, ['cache.download.pause']);
});

test('a full directory menu retains a pending clear and both original actions', { timeout: 10000 }, async t => {
  const run = await fixture(t);
  await run.queueChapter();
  const verifyPending = await run.pendingClear();
  run.failStatus(true);
  await run.operations.performMangaAction('pause', 0);
  const popup = projectDirectoryRecoverySurface(projectReaderOfflineRecovery(run.recovery(), true));
  assert.equal(popup.pendingItems[0].identity, run.surface().pendingItems[0].identity);
  assert.equal(popup.pendingItems[0].canContinue, true);
  assert.equal(popup.pendingItems[0].canReconcile, true);
  assert.deepEqual(popup.readbackFailedIdentities, []);
  await verifyPending();
  assert.deepEqual(run.controls, ['cache.download.pause']);
});

for (const failed of [true, false]) {
  test(`a manga read settling in background releases the same directory retry failed=${failed}`, { timeout: 10000 }, async t => {
    const run = await fixture(t);
    await run.queueChapter();
    run.failStatus(true);
    await run.operations.performMangaAction('pause', 0);
    const original = run.recovery();
    const release = await run.startDelayedRetry();
    run.foreground(false);
    run.failStatus(failed);
    const published = run.nextRetryPublication();
    await release();
    await published;
    run.foreground(true);
    const returned = run.recovery();
    assert.equal(returned.presentationId, original.presentationId);
    assert.equal(returned.offlineBusy, false);
    assert.equal(returned.offline.visible, failed);
    assert.deepEqual(run.feedback, ['下载状态已保存，列表刷新失败']);
    if (failed) {
      assert.equal(returned.offline.canRetry, true);
      run.failStatus(false);
      await run.retryRead();
    }
    assert.deepEqual(run.controls, ['cache.download.pause']);
  });
}

for (const pending of [false, true]) {
  for (const failed of [false, true]) {
    test(`initial pause settles in background pending=${pending} failed=${failed}`, { timeout: 10000 }, async t => {
      const run = await fixture(t);
      await run.queueChapter();
      const verifyPending = pending ? await run.pendingClear() : undefined;
      run.failStatus(failed);
      run.backgroundDuringRead();
      await run.operations.performMangaAction('pause', 0);
      assert.deepEqual(run.feedback, []);
      run.foreground(true);
      assert.equal(await run.chapterState(), 'paused');
      const returned = run.recovery();
      assert.equal(returned.offlineBusy, false);
      if (verifyPending !== undefined) {
        assert.equal(returned.offlineKind, 'pending');
        assert.equal(returned.canContinueOffline, true);
        await verifyPending();
      } else if (failed) {
        assert.equal(returned.offlineKind, 'readback');
        assert.equal(returned.offline.canRetry, true);
        run.failStatus(false);
        await run.retryRead();
      } else {
        assert.equal(returned.offline.visible, false);
      }
      assert.deepEqual(run.controls, ['cache.download.pause']);
      assert.deepEqual(run.feedback, !pending && failed ? ['离线操作已确认'] : []);
    });
  }
}
