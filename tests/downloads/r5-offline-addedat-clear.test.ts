import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { mangaManifest } from '../helpers/manga-core-fixture.ts';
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
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@kit.CryptoArchitectureKit': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.security.asset': 'export default {};',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
  },
});

const { SharedDownloadCoordinator, SharedDownloadAdmissionError } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { ReadingOfflineHost } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingOfflineHost.ts'
);
const { downloadJobForBook } = await import(
  '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts'
);
const { DownloadBookView } = await import(
  '../../entry/src/main/ets/features/downloads/application/DownloadCore.ts'
);
const { readerForegroundWork } = await import(
  '../../entry/src/main/ets/common/ReaderForegroundWork.ts'
);
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import(
  '../helpers/download-runtime-ports-fixture.ts'
);
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

interface PendingQueueEntryRecord {
  sourceId: string;
  bookId: string;
  addedAt: number;
  contentKind?: 'text' | 'manga' | 'audio';
  catalogVersion?: string;
  title: string;
  author: string;
  remainingIndexes: number[];
}

async function createRealShelfFixture(
  t: TestContext,
  sourceId: string,
  bookId: string,
  contentKind: 'text' | 'manga',
  queuedIndexes: number[] = [0],
) {
  const filesDir = await mkdtemp(join(tmpdir(), 'r5-offline-'));
  const dataDirectory = join(filesDir, 'core-data');
  await mkdir(dataDirectory, { recursive: true });
  const cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
  t.after(async () => {
    await cli.close();
    await rm(filesDir, { recursive: true, force: true });
  });
  await importDownloadSource(cli, sourceId, contentKind === 'manga' ? 2 : 0);
  await installDownloadCatalog(cli, { sourceId, bookId, title: 'R5 Book', author: 'Author' }, 2);
  const sourceVersion = String(((await cli.request('source.list', { sourceId })).data['sources'] as Array<JsonObject>)[0]['sourceVersion']);
  const ch0Url = downloadChapterUrl(bookId, 0);
  if (contentKind === 'manga') {
    const ch0 = { sourceId, bookId, chapterId: ch0Url };
    const manifestDoc = mangaManifest(ch0, 'v1', sourceVersion);
    const { data: exported } = await cli.request('runtime.storage.export');
    const snapshot = JSON.parse(String(exported['payload']));
    snapshot.manga = {
      ...snapshot.manga,
      policyVersion: 1,
      manifests: [manifestDoc],
      heads: [{ chapter: ch0, manifestVersion: 'v1' }],
      admissions: [{
        chapter: ch0,
        chapterIndex: 0,
        manifestVersion: manifestDoc.manifestVersion,
        sourceRuleVersion: manifestDoc.sourceRuleVersion,
        decodeRevision: manifestDoc.decodeRevision,
        pageId: manifestDoc.pages[0].pageId,
        resourceRef: manifestDoc.pages[0].resourceRef,
        imageRevision: 'verified-fixture',
        width: 100,
        height: 100,
      }],
    };
    snapshot.bookshelf = [{ sourceId, bookId, title: 'R5 Book', author: 'Author', addedAt: 100 }];
    snapshot.chapterDownloadQueue = queuedIndexes.map((chapterIndex) => ({
      sourceId,
      bookId,
      chapterIndex,
      title: `Ch ${chapterIndex}`,
      url: downloadChapterUrl(bookId, chapterIndex),
      priority: 0,
      status: 'pending',
      createdAt: 100,
      updatedAt: 100,
      attempts: 0,
      maxAttempts: 3,
    }));
    const payload = JSON.stringify(snapshot);
    const manifest = {
      ...(exported['manifest'] as JsonObject),
      bytes: Buffer.byteLength(payload),
      checksum: createHash('sha256').update(payload).digest('hex'),
    };
    await cli.request('runtime.storage.apply', { payload, manifest });
  } else {
    await cli.request('bookshelf.add', { sourceId, bookId, title: 'R5 Book', author: 'Author' });
  }
  const stored = (await cli.request('bookshelf.get', { sourceId, bookId })).data['book'] as ShelfBook;
  const catalogVersion = String((await cli.request('cache.book.status', { sourceId, bookId })).data['catalogVersion'] ?? '');
  return { filesDir, cli, stored, catalogVersion, sourceVersion };
}

test('X-P1-10: ReadingOfflineHost.operateManga does not fabricate addedAt: Date.now() and cold resume matches downloadJobForBook & loadPendingQueueEntry', async (t) => {
  const sourceId = 'r5-manga-src';
  const bookId = 'r5-manga-book';
  const { filesDir, cli, stored, catalogVersion, sourceVersion } = await createRealShelfFixture(t, sourceId, bookId, 'manga');
  const ch0Url = downloadChapterUrl(bookId, 0);
  const ch1Url = downloadChapterUrl(bookId, 1);

  const persisted = new Map<string, PendingQueueEntryRecord>();
  const queueStore = {
    loadPendingQueueEntry: async (book: { sourceId: string; bookId: string; addedAt: number; contentKind?: string }) => {
      const entry = persisted.get(`${book.sourceId}:${book.bookId}`);
      if (!entry) return undefined;
      if (entry.addedAt !== book.addedAt) return undefined;
      if (entry.contentKind !== undefined && book.contentKind !== undefined && entry.contentKind !== book.contentKind) return undefined;
      return entry;
    },
    savePendingQueueEntry: async (entry: PendingQueueEntryRecord) => {
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: [...entry.remainingIndexes] });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      persisted.delete(`${sid}:${bid}`);
    },
  };

  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
    bookAcquisitions: () => ({
      currentSourceVersion: async () => sourceVersion,
      request: (m: string, p: JsonObject = {}, o?: unknown) => runtime.request(m, p, o),
    }),
  }, {
    downloads: {
      getDownloadStorageGateway: () => queueStore,
      waitForDownloadStorageIdle: async () => {},
      releaseLegacyDownloadProtection: async () => {},
    },
  });
  // Keep in queued state so we inspect the job & persisted queue deterministically.
  readerForegroundWork(runtime).setForeground(false);

  const coordinator = new SharedDownloadCoordinator(runtime, () => true, async () => [stored]);
  t.after(() => coordinator.close());

  const capturedTargets: Array<{ addedAt: number }> = [];
  const origOperate = coordinator.operate.bind(coordinator);
  const spyCoordinator = {
    submit: coordinator.submit.bind(coordinator),
    notifyMangaBookChanged: coordinator.notifyMangaBookChanged.bind(coordinator),
    operate: async (action: Parameters<typeof coordinator.operate>[0], target: Parameters<typeof coordinator.operate>[1]) => {
      capturedTargets.push({ addedAt: target.book.addedAt });
      return origOperate(action, target);
    },
  };

  const session: RemoteReadingSession = {
    identity: { sourceId, bookId },
    contentKind: 'manga',
    acquisitionMode: 'offline',
    sourceVersion,
    catalogVersion,
    detailUrl: `https://example.test/${bookId}`,
    tocUrl: `https://example.test/${bookId}`,
    book: { title: 'R5 Book', author: 'Author' },
    continuationVariables: [],
    continuationSourceVersion: sourceVersion,
    hostRequirements: [],
    entries: [
      { index: 0, title: 'Ch 0', url: ch0Url, variables: [], navigable: true },
      { index: 1, title: 'Ch 1', url: ch1Url, variables: [], navigable: true },
    ],
  };

  const host = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      loadProjection: async () => session.entries as LocalReadingTocEntry[],
      loadDirectoryProjection: async () => session.entries as LocalReadingTocEntry[],
    } as never,
    coordinator: spyCoordinator,
  });

  const binding = {
    session,
    current: () => true,
    currentEntries: () => session.entries as LocalReadingTocEntry[],
    emitEntries: () => {},
  };

  await host.operateManga('resume', 0, binding);

  assert.equal(capturedTargets.length, 1);
  assert.equal(capturedTargets[0].addedAt, 0, 'ReadingOfflineHost must never fabricate addedAt: Date.now()');

  const job = coordinator.job(sourceId, bookId);
  assert.ok(job !== undefined, 'cold resume from directory must publish a download job');
  assert.equal(job.book.addedAt, stored.addedAt, 'resolved job must carry exact shelf addedAt');

  const view = new DownloadBookView(stored);
  assert.equal(downloadJobForBook(view, job), job, 'Downloads page downloadJobForBook must match the resumed job');

  const loaded = await queueStore.loadPendingQueueEntry(stored);
  assert.ok(loaded !== undefined, 'persisted queue entry must match real shelfBook.addedAt on next cold start');
  assert.equal(loaded.addedAt, stored.addedAt);
});

test('X-P1-10: SharedDownloadCoordinator.operate rejects fabricated non-zero addedAt when shelf differs', async (t) => {
  const sourceId = 'r5-stale-src';
  const bookId = 'r5-stale-book';
  const { filesDir, cli, stored, sourceVersion } = await createRealShelfFixture(t, sourceId, bookId, 'manga');

  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
    bookAcquisitions: () => ({
      currentSourceVersion: async () => sourceVersion,
      request: (m: string, p: JsonObject = {}, o?: unknown) => runtime.request(m, p, o),
    }),
  });
  readerForegroundWork(runtime).setForeground(false);
  const coordinator = new SharedDownloadCoordinator(runtime, () => true, async () => [stored]);
  t.after(() => coordinator.close());

  const fabricated = { ...stored, addedAt: stored.addedAt + 99999 };
  await assert.rejects(
    () => coordinator.operate('resume', { book: fabricated, chapterIndexes: [0] }),
    (error: unknown) => error instanceof SharedDownloadAdmissionError || /重建/.test(String(error)),
  );
  assert.equal(coordinator.job(sourceId, bookId), undefined);
});

test('X-P1-10: ReadingOfflineHost.clearBook synchronously notifies SharedDownloadCoordinator to clear real busy work, persisted queue, and download page state', async (t) => {
  const sourceId = 'r5-clear-src';
  const bookId = 'r5-clear-book';
  const { filesDir, cli, stored, catalogVersion, sourceVersion } = await createRealShelfFixture(t, sourceId, bookId, 'manga');
  const ch0Url = downloadChapterUrl(bookId, 0);
  const ch1Url = downloadChapterUrl(bookId, 1);

  const persisted = new Map<string, PendingQueueEntryRecord>();
  const queueStore = {
    loadPendingQueueEntry: async (book: { sourceId: string; bookId: string; addedAt: number; contentKind?: string }) => {
      const entry = persisted.get(`${book.sourceId}:${book.bookId}`);
      if (!entry || entry.addedAt !== book.addedAt) return undefined;
      return entry;
    },
    savePendingQueueEntry: async (entry: PendingQueueEntryRecord) => {
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: [...entry.remainingIndexes] });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      persisted.delete(`${sid}:${bid}`);
    },
  };

  const prefetchEntered = Promise.withResolvers<void>();
  const releasePrefetch = Promise.withResolvers<void>();
  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
    bookAcquisitions: () => ({
      currentSourceVersion: async () => sourceVersion,
      request: (m: string, p: JsonObject = {}, o?: unknown) => runtime.request(m, p, o),
      visibilityChanged() {
        releasePrefetch.resolve();
      },
    }),
    async request(method: string, params: JsonObject = {}, options?: unknown) {
      if (method === 'cache.book.prefetch' || method === 'cache.chapter.open' || method === 'manga.chapter.prefetch') {
        if (method === 'cache.book.prefetch' || method === 'manga.chapter.prefetch') {
          prefetchEntered.resolve();
          await releasePrefetch.promise;
        }
      }
      return cli.request(method, params, options as never);
    },
  }, {
    downloads: {
      getDownloadStorageGateway: () => queueStore,
      waitForDownloadStorageIdle: async () => {},
      releaseLegacyDownloadProtection: async () => {},
    },
  });
  readerForegroundWork(runtime).setForeground(true);

  const coordinator = new SharedDownloadCoordinator(runtime, () => true, async () => [stored]);
  t.after(async () => {
    releasePrefetch.resolve();
    await coordinator.close();
  });

  const publishedSnapshots: Array<{ jobCount: number; changedBookId?: string }> = [];
  coordinator.subscribe((snap) => {
    publishedSnapshots.push({ jobCount: snap.jobs.length, changedBookId: snap.changedBook?.bookId });
  });

  await coordinator.operate('resume', { book: stored, chapterIndexes: [0] });
  assert.ok(coordinator.job(sourceId, bookId) !== undefined, 'resume must create an active download job');
  assert.ok(persisted.has(`${sourceId}:${bookId}`), 'resume must persist pending queue entry');
  await prefetchEntered.promise;

  let clearCalled = 0;
  const session: RemoteReadingSession = {
    identity: { sourceId, bookId },
    contentKind: 'manga',
    acquisitionMode: 'offline',
    sourceVersion,
    catalogVersion,
    detailUrl: `https://example.test/${bookId}`,
    tocUrl: `https://example.test/${bookId}`,
    book: { title: 'R5 Book', author: 'Author' },
    continuationVariables: [],
    continuationSourceVersion: sourceVersion,
    hostRequirements: [],
    entries: [
      { index: 0, title: 'Ch 0', url: ch0Url, variables: [], navigable: true },
      { index: 1, title: 'Ch 1', url: ch1Url, variables: [], navigable: true },
    ],
  };

  const host = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      clearBook: async () => { clearCalled += 1; },
      loadProjection: async () => session.entries as LocalReadingTocEntry[],
      loadDirectoryProjection: async () => session.entries as LocalReadingTocEntry[],
    } as never,
    coordinator,
  });

  await host.clearBook({
    session,
    current: () => true,
    currentEntries: () => session.entries as LocalReadingTocEntry[],
    emitEntries: () => {},
  });

  assert.equal(clearCalled, 1);
  assert.equal(coordinator.job(sourceId, bookId), undefined, 'clearBook must clear in-memory busy download job');
  assert.equal(persisted.has(`${sourceId}:${bookId}`), false, 'clearBook must clear persisted pending queue');
  assert.ok(
    publishedSnapshots.some((snap) => snap.jobCount === 0 && snap.changedBookId === bookId),
    `clearBook must publish changedBook with 0 jobs, saw ${JSON.stringify(publishedSnapshots)}`,
  );

  // Release the in-flight prefetch and confirm no stale resurrection or re-persist occurs.
  const snapshotsBeforeRelease = publishedSnapshots.length;
  releasePrefetch.resolve();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(coordinator.job(sourceId, bookId), undefined, 'evicted job must not resurrect after in-flight prefetch settles');
  assert.equal(persisted.has(`${sourceId}:${bookId}`), false, 'evicted queue must not be re-persisted after in-flight prefetch settles');
  assert.equal(
    publishedSnapshots.slice(snapshotsBeforeRelease).some((snap) => snap.jobCount > 0),
    false,
    'evicted job must not republish active jobs after clearBook',
  );
});

test('X-P1-10-F3: clearBook withdraws active manga/text download coroutines and preserves protectedVersions > 0', async (t) => {
  const sourceId = 'r5-f3-clear-src';
  const bookId = 'r5-f3-clear-book';
  const { filesDir, cli, stored, catalogVersion, sourceVersion } = await createRealShelfFixture(t, sourceId, bookId, 'manga', [0, 1]);
  const ch0Url = downloadChapterUrl(bookId, 0);
  const ch1Url = downloadChapterUrl(bookId, 1);

  const persisted = new Map<string, PendingQueueEntryRecord>();
  const queueSavesAfterClear: PendingQueueEntryRecord[] = [];
  let clearMarked = false;
  const queueStore = {
    loadPendingQueueEntry: async (book: { sourceId: string; bookId: string; addedAt: number }) => {
      const entry = persisted.get(`${book.sourceId}:${book.bookId}`);
      if (!entry || entry.addedAt !== book.addedAt) return undefined;
      return entry;
    },
    savePendingQueueEntry: async (entry: PendingQueueEntryRecord) => {
      const copy = { ...entry, remainingIndexes: [...entry.remainingIndexes] };
      if (clearMarked) queueSavesAfterClear.push(copy);
      persisted.set(`${entry.sourceId}:${entry.bookId}`, copy);
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      persisted.delete(`${sid}:${bid}`);
    },
  };

  const prefetchEntered = Promise.withResolvers<void>();
  const releasePrefetch = Promise.withResolvers<void>();
  let capturedShouldCancel: (() => boolean) | undefined;
  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
    bookAcquisitions: () => ({
      currentSourceVersion: async () => sourceVersion,
      request: (m: string, p: JsonObject = {}, o?: unknown) => runtime.request(m, p, o),
      visibilityChanged() {
        releasePrefetch.resolve();
      },
    }),
    async request(method: string, params: JsonObject = {}, options?: unknown) {
      if (method === 'cache.book.prefetch') {
        capturedShouldCancel = (options as { shouldCancel?: () => boolean } | undefined)?.shouldCancel;
        prefetchEntered.resolve();
        await releasePrefetch.promise;
      }
      return cli.request(method, params, options as never);
    },
  }, {
    downloads: {
      getDownloadStorageGateway: () => queueStore,
      waitForDownloadStorageIdle: async () => {},
      releaseLegacyDownloadProtection: async () => {},
    },
  });
  readerForegroundWork(runtime).setForeground(true);

  const coordinator = new SharedDownloadCoordinator(runtime, () => true, async () => [stored]);
  t.after(async () => {
    releasePrefetch.resolve();
    await coordinator.close();
  });

  await coordinator.operate('resume', { book: stored, chapterIndexes: [0, 1] });
  await prefetchEntered.promise;

  // Observe active in-flight work strictly via public API (TEST-0B-4: no private work Map access).
  assert.ok(coordinator.job(sourceId, bookId) !== undefined, 'expected active job before clearBook');
  assert.ok(capturedShouldCancel !== undefined, 'cache.book.prefetch must receive shouldCancel ownership guard');
  assert.equal(capturedShouldCancel(), false, 'shouldCancel must be false while job is active before clearBook');

  const session: RemoteReadingSession = {
    identity: { sourceId, bookId },
    contentKind: 'manga',
    acquisitionMode: 'offline',
    sourceVersion,
    catalogVersion,
    detailUrl: `https://example.test/${bookId}`,
    tocUrl: `https://example.test/${bookId}`,
    book: { title: 'R5 F3 Book', author: 'Author' },
    continuationVariables: [],
    continuationSourceVersion: sourceVersion,
    hostRequirements: [],
    entries: [
      { index: 0, title: 'Ch 0', url: ch0Url, variables: [], navigable: true },
      { index: 1, title: 'Ch 1', url: ch1Url, variables: [], navigable: true },
    ],
  };

  // (a) protectedVersions > 0 from real operateManga('deleteDownloads') -> mangaActions.deleteSelectedDownloads
  // MUST preserve coordinator job & queue.
  const protectedHost = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      clearBook: async () => {},
      loadProjection: async () => session.entries as LocalReadingTocEntry[],
      loadDirectoryProjection: async () => session.entries as LocalReadingTocEntry[],
    } as never,
    mangaActions: {
      deleteSelectedDownloads: async () => ({ removedVersions: 1, protectedVersions: 1 }),
    } as never,
    coordinator,
  });
  await protectedHost.operateManga(
    'deleteDownloads',
    0,
    {
      session,
      current: () => true,
      currentEntries: () => session.entries as LocalReadingTocEntry[],
      emitEntries: () => {},
    },
    [{ chapterIndex: 0, chapterId: ch0Url, manifestVersion: 'v1' }],
  );
  assert.ok(coordinator.job(sourceId, bookId) !== undefined, 'protectedVersions > 0 must NOT wipe active download job');
  assert.equal(capturedShouldCancel(), false, 'protectedVersions > 0 must NOT cancel active prefetch');
  assert.equal(persisted.has(`${sourceId}:${bookId}`), true, 'protectedVersions > 0 must NOT delete persisted queue');

  // (b) Unprotected clearBook (void return matching ReadingOfflineGateway.clearBook) MUST cancel via public contract.
  const clearHost = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      clearBook: async () => {
        await cli.request('cache.clear', {
          scope: 'book',
          sourceId,
          bookId,
          expectedCatalogVersion: catalogVersion,
        });
      },
      loadProjection: async () => session.entries as LocalReadingTocEntry[],
      loadDirectoryProjection: async () => session.entries as LocalReadingTocEntry[],
    } as never,
    coordinator,
  });
  clearMarked = true;
  await clearHost.clearBook({
    session,
    current: () => true,
    currentEntries: () => session.entries as LocalReadingTocEntry[],
    emitEntries: () => {},
  });
  assert.equal(capturedShouldCancel(), true, 'shouldCancel must immediately return true after clearBook');
  assert.equal(coordinator.job(sourceId, bookId), undefined, 'clearBook must remove active job from public view');

  // Release the in-flight prefetch and confirm 0 chapters are written back to queue or state.
  releasePrefetch.resolve();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(coordinator.job(sourceId, bookId), undefined);
  assert.deepEqual(queueSavesAfterClear, [], 'no queue persistence may happen after clearBook');
  assert.equal(persisted.has(`${sourceId}:${bookId}`), false);

  // Cold restart check: a fresh coordinator reconciling receipts must not replay withdrawn work.
  const coldCoordinator = new SharedDownloadCoordinator(runtime, () => true, async () => [stored]);
  try {
    await coldCoordinator.reconcileReceipts();
    assert.equal(coldCoordinator.job(sourceId, bookId), undefined, 'cold restart must not resurrect withdrawn work');
  } finally {
    await coldCoordinator.close();
  }
});
