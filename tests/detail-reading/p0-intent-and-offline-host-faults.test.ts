import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type MockFsState = {
  renameFailure?: boolean;
  syncFailure?: boolean;
};

const fsMock: MockFsState = {};

(globalThis as Record<string, unknown>)['__p0RegressionsFsHooks'] = {
  beforeRename() {
    if (fsMock.renameFailure) throw Object.assign(new Error('EACCES'), { code: 13900013 });
  },
  beforeFsync() {
    if (fsMock.syncFailure) throw new Error('fsync failed');
  },
};

const portModules = new Map<string, string>([
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['@ohos.hilog', STRICT_HILOG_STUB],
  ['@ohos.url', STRICT_OHOS_URL_STUB],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'sequence', emptyEncodeReturnsUndefined: true })],
  ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__p0RegressionsFsHooks', rejectEmptyAtomicWrite: true })],
]);

const hooks = registerStrictHarmonyHooks({
  specifiers: portModules,
  suffixes: {
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
  },
});

const { ReadingOfflineMaterializationError } =
  await import('../../entry/src/main/ets/platform/contracts/ReadingOfflineContract.ts');
const { ReadingOfflineGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { ReadingPrefetchHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPrefetchHost.ts');
const { registerRuntimeOwnerAccessors } = await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
const { ReaderDirectoryOperations } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts');
const { replaceReaderAtomicSnapshot, quarantineCorruptSnapshotFile } =
  await import('../../entry/src/main/ets/app/ReaderAtomicSnapshotFile.ts');
const { ReadingEntryPreparation } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
hooks.deregister();

test('directory downloads open progress only after shared queue acceptance', async () => {
  const identity = { sourceId: 'source', bookId: 'book' };
  const session = { identity, contentKind: 'text',
    entries: [{ index: 0, title: '正文', url: 'https://example.test/0', navigable: true }] };
  const admission = Promise.withResolvers<{ accepted: boolean; key: string }>();
  const opened: string[] = [];
  let submits = 0;
  const owner = {
    downloads: {
      getDownloadCoordinator: () => ({
        submit: async (selected: unknown, indexes?: number[]) => {
          assert.equal(selected, session);
          assert.equal(indexes, undefined);
          submits++;
          return admission.promise;
        },
      }),
    },
    request: async () => assert.fail('the reader cannot dispatch a second queue mutation'),
  };
  const scene = { owner, session, book: identity, directoryVisible: true, retired: false,
    mount: 1, navigation: 1, sessionGeneration: 1, presentation: 1, foreground: true, acceptsProjection: true };
  const operations = new ReaderDirectoryOperations({ scene: () => scene, ownsRuntime: () => true,
    feedback: assert.fail, openDownloadProgress: (key: string) => opened.push(key),
    diagnostic: assert.fail } as never);
  operations.downloadBook();
  assert.equal(submits, 1);
  assert.deepEqual(opened, []);
  admission.resolve({ accepted: true, key: 'accepted-download' });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(opened, ['accepted-download']);
});

test('directory download failures expose fixed copy while diagnostics retain the original error', async () => {
  const identity = { sourceId: 'source', bookId: 'book' };
  const session = { identity, contentKind: 'text', entries: [{ index: 0, title: '正文', url: 'https://example.test/0', navigable: true }] };
  const failures: [Error, string][] = [
    [new ReadingOfflineMaterializationError('storage_full', 'private path'), '存储空间不足，请释放空间后重试。'],
    [new ReadingOfflineMaterializationError('cancelled', 'http failure'), '请重试。'],
    [new Error('reading offline request was superseded'), '请重试。'],
    [new Error('MANGA_CHAPTER_CACHE_CAPACITY'), '存储空间不足，请释放空间后重试。'],
    [new Error('MANGA_DOWNLOAD_PAUSED_RESUME_REQUIRED'), '本话下载已暂停，请在下载管理中选择继续下载'],
    [new Error('timeout', { cause: { category: 'NETWORK_ENVIRONMENT', phase: 'dns' } }),
      '当前网络无法解析书源域名，请检查代理或网络连接后重试。'],
    [new Error('connection failed'), '当前网络无法完成下载，请检查代理或网络连接后重试。'],
    [new Error('deadline'), '下载请求超时，请稍后重试。'],
    [new Error('private book title'), '请稍后重试。'],
  ];
  for (const [failure, hint] of failures) {
    const owner = { downloads: { getDownloadCoordinator: () => ({ submit: async () => { throw failure; } }) } };
    const scene = { owner, session, book: identity, directoryVisible: true, retired: false,
      mount: 1, navigation: 1, sessionGeneration: 1, presentation: 1, foreground: true, acceptsProjection: true };
    const received: string[] = [];
    const diagnostics: Error[] = [];
    const operations = new ReaderDirectoryOperations({ scene: () => scene, ownsRuntime: () => true,
      feedback: (message: string) => received.push(message), openDownloadProgress: assert.fail,
      diagnostic: (_action: string, error: Error) => diagnostics.push(error) } as never);
    operations.downloadBook();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(received, ['下载失败：' + hint]);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0], failure);
  }
});

test('reader prefetch settles retired window work before publishing the latest exact window', async () => {
  type Progress = Awaited<ReturnType<typeof ReadingOfflineGateway.prototype.prefetchWindow>>;
  type Session = Parameters<typeof ReadingPrefetchHost.prototype.prefetch>[0];
  const held = Promise.withResolvers<void>();
  const firstDispatched = Promise.withResolvers<void>();
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
  };
  registerRuntimeOwnerAccessors(() => runtime, (candidate) => candidate === runtime);
  const session: Session = {
    identity: { sourceId: 'source', bookId: 'book' }, book: { title: 'Novel', author: '' },
    sourceVersion: 'v1', acquisitionMode: 'online', contentKind: 'text',
    detailUrl: 'https://example.test/book', tocUrl: 'https://example.test/toc',
    hostRequirements: [], continuationVariables: [],
    entries: Array.from({ length: 12 }, (_, index) =>
      ({ index, title: `Chapter ${index}`, url: `https://example.test/${index}`, variables: [] })),
  };
  const ranges: Array<[number, number]> = [];
  const currentWindows: Array<boolean | undefined> = [];
  const publication: Progress['entries'][] = [];
  const host = new ReadingPrefetchHost(runtime as never, async (_session, start, end, current) => {
    ranges.push([start, end]);
    if (ranges.length === 1) {
      firstDispatched.resolve();
      await held.promise;
    }
    currentWindows.push(current?.());
    const entries = [{ index: start, title: `Chapter ${start}`, downloadState: 'completed' as const }];
    return { processedChapters: 1, completedChapters: 1, cachedChapters: 0,
      failedChapters: 0, totalChapters: 1, entries };
  });
  let leaseCurrent = true;
  const lease = {
    isCurrent: () => leaseCurrent, displayedSession: () => session,
    directory: () => session.entries.map(({ index, title }) => ({ index, title })),
    projected: (entries: Progress['entries']) => publication.push(entries),
    refreshed: () => assert.fail('window fill should not refresh the catalog'),
    diagnostic: (_stage: string, message: string) => assert.fail(message),
  };
  const first = host.prefetch(session, 0, lease, 'reader');
  await firstDispatched.promise;
  const latest = host.prefetch(session, 9, lease, 'reader');
  const joined = host.prefetch(session, 9, lease, 'reader');
  assert.deepEqual(ranges, [[0, 3]]);
  held.resolve();
  await Promise.all([first, latest, joined]);
  await host.prefetch(session, 9, lease, 'reader');
  assert.deepEqual(ranges, [[0, 3], [7, 12]]);
  assert.deepEqual(currentWindows, [false, true]);
  assert.equal(publication.length, 1);
  assert.equal(publication[0][0].downloadState, undefined);
  assert.equal(publication[0][7].downloadState, 'completed');
  leaseCurrent = false;
  const rangesBeforeStale = ranges.length;
  await host.prefetch(session, 9, lease, 'reader');
  assert.equal(ranges.length, rangesBeforeStale, 'a stale lease alone cannot dispatch another window');
  assert.equal(publication.length, 1, 'a stale lease alone cannot publish a window');
});

test('an unarchivable corrupt snapshot remains byte-for-byte available', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'p0-corrupt-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'corrupt');
  await writeFile(path, '{invalid', 'utf8');
  fsMock.renameFailure = true;
  try {
    await assert.rejects(() => quarantineCorruptSnapshotFile(path, dir, ''), /EACCES/);
    assert.equal(await readFile(path, 'utf8'), '{invalid');
  } finally { fsMock.renameFailure = false; }
});

test('post-rename sync failure reports a visible write with unconfirmed durability', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'p0-sync-fail-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const writtenPath = join(dir, 'written');
  fsMock.syncFailure = true;
  try {
    await assert.rejects(() => replaceReaderAtomicSnapshot(writtenPath, dir, 'new'),
      (error: Error) => error.name === 'ReaderSnapshotDurabilityError');
    assert.equal(await readFile(writtenPath, 'utf8'), 'new');
  } finally { fsMock.syncFailure = false; }
});

test('confirmed ordinary and source-switch progress retire an entry snapshot without expiring content or images', async () => {
  const preparations = new ReadingEntryPreparation({ request: async () => { throw new Error('unexpected Core read'); } }, false);
  const contentValid = preparations.captureContentValidity('one', 'book');
  const mangaValid = preparations.captureMangaImageContentValidity('one', 'book');
  for (const extra of [{}, { transactionId: 'switch-1' }]) {
    const params = { sourceId: 'one', bookId: 'book', ...extra };
    const entryValid = preparations.captureValidity('one', 'book');
    assert.equal(entryValid(), true);
    assert.equal(preparations.observeCoreChange('reading.progress.update', params, {}), true);
    assert.equal(entryValid(), false);
    assert.equal(contentValid(), true);
    assert.equal(mangaValid(), true);
  }
});

test('replaceReaderAtomicSnapshot clears to empty file under real HarmonyOS SDK empty-chunk contract', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'p0-clearable-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const clearablePath = join(dir, 'clearable');
  await replaceReaderAtomicSnapshot(clearablePath, dir, '{"pending":1}');
  assert.equal(await readFile(clearablePath, 'utf8'), '{"pending":1}');
  await replaceReaderAtomicSnapshot(clearablePath, dir, '');
  assert.equal(await readFile(clearablePath, 'utf8'), '');
});

test('shelf prefetch waits after its reading-position await without retiring accepted window work', { timeout: 3000 }, async () => {
  const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const readingPosition = Promise.withResolvers<void>();
  const positionReply = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<void>();
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
    async request(method: string) {
      assert.equal(method, 'reading.progress.get');
      readingPosition.resolve();
      await positionReply.promise;
      return { data: { found: false, progress: null } };
    },
  };
  registerRuntimeOwnerAccessors(() => runtime, candidate => candidate === runtime);
  const work = readerForegroundWork(runtime);
  const session: Parameters<typeof ReadingPrefetchHost.prototype.prefetch>[0] = {
    identity: { sourceId: 'source', bookId: 'shelf' }, book: { title: 'Novel', author: '' },
    sourceVersion: 'v1', acquisitionMode: 'online', contentKind: 'text',
    detailUrl: 'https://example.test/book', tocUrl: 'https://example.test/toc', hostRequirements: [], continuationVariables: [],
    entries: [{ index: 0, title: 'Chapter', url: 'https://example.test/0', variables: [] }],
  };
  let dispatched = false;
  let dispatchCount = 0;
  const host = new ReadingPrefetchHost(runtime as never, async (_, start, end, current, canDispatch) => {
    dispatched = true;
    dispatchCount += 1;
    assert.deepEqual([start, end], [0, 1]);
    assert.equal(canDispatch?.(), true);
    entered.resolve();
    await complete.promise;
    assert.equal(canDispatch?.(), false);
    assert.equal(current?.(), true);
    return { processedChapters: 1, completedChapters: 1, cachedChapters: 0, failedChapters: 0, totalChapters: 1, entries: [] };
  });
  let leaseCurrent = true;
  const result = host.prefetch(session, undefined, {
    isCurrent: () => leaseCurrent, displayedSession: () => session, directory: () => [], projected: () => {},
    refreshed: () => assert.fail('unexpected refresh'), diagnostic: (_, message) => assert.fail(message),
  }, 'shelf', () => work.isForeground());
  try {
    await readingPosition.promise;
    work.setForeground(false);
    positionReply.resolve();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(dispatched, false);
    work.setForeground(true);
    await entered.promise;
    work.setForeground(false);
    complete.resolve();
    await result;
    leaseCurrent = false;
    await host.prefetch(session, undefined, {
      isCurrent: () => leaseCurrent, displayedSession: () => session, directory: () => [], projected: () => {},
      refreshed: () => assert.fail('unexpected refresh'), diagnostic: (_, message) => assert.fail(message),
    }, 'shelf', () => work.isForeground());
    assert.equal(dispatchCount, 1, 'a stale lease alone cannot dispatch shelf prefetch work');
  } finally {
    positionReply.resolve();
    complete.resolve();
    work.setForeground(true);
    await result;
    host.retire();
  }
});

test('Audit B P2: ReadingPrefetchHost.retire() clears catalogRefresh map and fences in-flight refresh completions', async () => {
  const refreshDeferred = Promise.withResolvers<unknown>();
  const acquireEntered = Promise.withResolvers<void>();
  let refreshedCalls = 0;
  let diagnosticCalls = 0;
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
    supportsCoreCapability: () => true,
    bookAcquisitions: () => ({
      acquireBook: async () => {
        acquireEntered.resolve();
        return await refreshDeferred.promise;
      },
    }),
    request: async () => ({ data: {} }),
  };
  registerRuntimeOwnerAccessors(() => runtime, candidate => candidate === runtime);
  const host = new ReadingPrefetchHost(runtime as never);
  const identity = { sourceId: 'source', bookId: 'book-catalog' };

  // Record a recent catalog refresh timestamp; normally this suppresses refreshNearEnd for 10 minutes.
  host.noteCatalogRefresh(identity, Math.floor(Date.now() / 1000));
  const internal = host as unknown as { catalogRefresh: Map<string, { confirmedAt?: number; current?: unknown }> };
  assert.equal(internal.catalogRefresh.size, 1);

  host.retire();
  assert.equal(internal.catalogRefresh.size, 0, 'retire() must clear catalogRefresh map immediately');

  const session: Parameters<typeof ReadingPrefetchHost.prototype.refreshNearEnd>[0] = {
    identity,
    book: { title: 'Novel', author: '' },
    sourceVersion: 'v1',
    acquisitionMode: 'online',
    contentKind: 'text',
    detailUrl: 'https://example.test/book',
    tocUrl: 'https://example.test/toc',
    hostRequirements: [],
    continuationVariables: [],
    entries: [{ index: 0, title: 'Chapter 1', url: 'https://example.test/0', variables: [] }],
  };
  const updatedSession: Parameters<typeof ReadingPrefetchHost.prototype.refreshNearEnd>[0] = {
    ...session,
    entries: [
      { index: 0, title: 'Chapter 1', url: 'https://example.test/0', variables: [] },
      { index: 1, title: 'Chapter 2', url: 'https://example.test/1', variables: [] },
    ],
  };

  let leaseCurrent = true;
  const inFlight = host.refreshNearEnd(session, {
    isCurrent: () => leaseCurrent,
    displayedSession: () => session,
    directory: () => [],
    projected: () => {},
    refreshed: () => { refreshedCalls += 1; },
    diagnostic: () => { diagnosticCalls += 1; },
  });
  await acquireEntered.promise;
  assert.equal(internal.catalogRefresh.size, 1, 'in-flight refreshNearEnd tracks active catalog refresh entry');

  host.retire();
  leaseCurrent = false;
  assert.equal(internal.catalogRefresh.size, 0, 'retire() clears active catalogRefresh entry while request is in flight');

  refreshDeferred.resolve(updatedSession);
  await inFlight;

  assert.equal(refreshedCalls, 0, 'in-flight refresh completing after retire() must not deliver refreshed session');
  assert.equal(diagnosticCalls, 0, 'in-flight refresh completing after retire() must not emit diagnostics');
  assert.equal(internal.catalogRefresh.size, 0, 'catalogRefresh map must remain empty after late completion');

  const staleHost = new ReadingPrefetchHost(runtime as never);
  let staleRefreshed = 0;
  let staleDiagnostic = 0;
  await staleHost.refreshNearEnd(session, {
    isCurrent: () => false,
    displayedSession: () => session,
    directory: () => [],
    projected: () => {},
    refreshed: () => { staleRefreshed += 1; },
    diagnostic: () => { staleDiagnostic += 1; },
  });
  assert.equal(staleRefreshed, 0, 'a stale lease alone cannot refresh the catalog');
  assert.equal(staleDiagnostic, 0, 'a stale lease alone cannot emit refresh diagnostics');
  staleHost.retire();
});
