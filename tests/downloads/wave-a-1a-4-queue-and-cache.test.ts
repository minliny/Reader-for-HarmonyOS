import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const GIB = 1024 * 1024 * 1024;
const MIB = 1024 * 1024;

type FsHookState = {
  beforeRename?: (from: string, to: string) => void | Promise<void>;
  beforeOpen?: (path: string, mode: number) => void | Promise<void>;
  beforeUnlink?: (path: string) => void | Promise<void>;
};
const state = globalThis as typeof globalThis & {
  __readerFsHooks?: FsHookState;
  __waveA1a4FreeBytes?: number;
  __waveA1a4TotalBytes?: number;
};

const imageStub = `
  export const image = {
    PixelMapFormat: { RGBA_8888: 3 },
    DecodingDynamicRange: { SDR: 1 },
    CropAndScaleStrategy: { CROP_FIRST: 0 },
    createImagePacker() { return { async packToFile() {}, async release() {} }; },
    createImageSource() { return undefined; },
  };
`;

const hooks = registerStrictHarmonyHooks({
  specifiers: new Map<string, string>([
    ['@kit.ImageKit', imageStub],
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB.replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },')],
    ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__readerFsHooks', rejectEmptyAtomicWrite: true })],
    ['@ohos.file.statvfs', `export default {
      async getFreeSize() { return globalThis.__waveA1a4FreeBytes ?? ${4 * GIB}; },
      async getTotalSize() { return globalThis.__waveA1a4TotalBytes ?? ${8 * GIB}; },
    };`],
    ['@ohos.security.cryptoFramework', `
      import { createHash } from 'node:crypto';
      export default { createMd: () => {
        const hash = createHash('sha256');
        return { update: ({ data }) => hash.update(data), digest: () => ({ data: hash.digest() }) };
      } };
    `],
    ['@kit.RemoteCommunicationKit', STRICT_EMPTY_RCP_STUB],
    ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
    ['../platform/reading-resources/MangaImagePlatform', `export class MangaImageTransferHost {
      static instance = { async prepare() { throw new Error('UNEXPECTED_NETWORK'); } };
    }`],
  ]),
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
const { SharedDownloadCoordinator } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { ReadingOfflineHost } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingOfflineHost.ts'
);
const { MangaDownloadActionsGateway } = await import(
  '../../entry/src/main/ets/features/manga/application/MangaDownloadActionsGateway.ts'
);
const { ReadingImageDiskCache, bindMangaAtomicPayloadReader } = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts'
);
const { ReaderRuntimeImageResources } = await import(
  '../../entry/src/main/ets/app/ReaderRuntimeImageResources.ts'
);
const { ReaderWriteEvidence } = await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
hooks.deregister();

bindMangaAtomicPayloadReader(async (path) => new Uint8Array(await readFile(path)));

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function makeResult(requestId: number, data: JsonObject): ReaderCoreResultEvent {
  return { kind: 'result', requestId, data };
}

function mangaVersionDir(filesDir: string, sourceId: string, bookId: string, chapterId: string, contentVersion: string): string {
  return join(
    filesDir,
    'reader-offline',
    'images-v2',
    sha256(JSON.stringify([sourceId, bookId])),
    '.manga',
    sha256(chapterId),
    sha256(contentVersion),
  );
}

function resourceIdentity(sourceId: string, bookId: string, chapterId: string, chapterIndex: number, contentVersion: string, resourceRef: string) {
  return {
    sourceId,
    bookId,
    chapterId,
    baseUrl: chapterId,
    chapterIndex,
    contentVersion,
    mangaDecodeRevision: 'identity-v1' as const,
    imageUrl: `https://fixture.invalid/${chapterIndex}.png`,
    resourceRef,
  };
}

function makeDownloadServices(
  prefetchSelectedChapter: (session: RemoteReadingSession, index: number, isCurrent?: () => boolean) => Promise<{ completedChapters: number; failedChapters: number }> =
    async () => ({ completedChapters: 0, failedChapters: 1 }),
  chapters: Array<{ index: number; url: string }> = [0, 1, 2, 3, 4, 5].map((index) => ({ index, url: `https://example.test/ch${index}` })),
) {
  const real = createReadingDownloadServices();
  return {
    ...real,
    openCachedCatalogSession: async (_runtime: unknown, seed: { sourceId: string; bookId: string; title: string; author: string; contentKind?: 'text' | 'manga' }) => ({
      identity: { sourceId: seed.sourceId, bookId: seed.bookId },
      contentKind: seed.contentKind ?? 'manga',
      acquisitionMode: 'offline' as const,
      catalogVersion: 'cat-v1',
      sourceVersion: 'src-v1',
      continuationSourceVersion: 'src-v1',
      detailUrl: seed.bookId,
      tocUrl: seed.bookId,
      hostRequirements: [],
      continuationVariables: [],
      book: { title: seed.title, author: seed.author },
      entries: chapters.map((row) => ({ index: row.index, title: `Ch ${row.index}`, url: row.url, navigable: true, variables: [] })),
    }),
    acquireRemoteSession: async (_runtime: unknown, seed: { sourceId: string; bookId: string; title: string; author: string; contentKind?: 'text' | 'manga' }) => ({
      identity: { sourceId: seed.sourceId, bookId: seed.bookId },
      contentKind: seed.contentKind ?? 'manga',
      acquisitionMode: 'online' as const,
      catalogVersion: 'cat-v1',
      sourceVersion: 'src-v1',
      continuationSourceVersion: 'src-v1',
      detailUrl: seed.bookId,
      tocUrl: seed.bookId,
      hostRequirements: [],
      continuationVariables: [],
      book: { title: seed.title, author: seed.author },
      entries: chapters.map((row) => ({ index: row.index, title: `Ch ${row.index}`, url: row.url, navigable: true, variables: [] })),
    }),
    createDownloadOfflineGateway: () => ({
      retireLiveClears: () => {},
      clearBook: async () => {},
      clearChapter: async () => {},
      prefetchSelectedChapter,
      prefetchTextRange: async () => ({ completed: new Set<number>(), failures: new Map<number, string>() }),
      recoverTextRange: async () => {},
    }),
  };
}

function makeBook(sourceId: string, bookId: string, contentKind: 'manga' | 'text' = 'manga', addedAt = 100): ShelfBook {
  return { sourceId, bookId, title: 'Book', author: 'Author', contentKind, addedAt, sortIndex: 0, unreadCount: 0, chapterCount: 6 };
}

test('X-P1-10: ReadingOfflineHost.clearBook fences active coordinator work before gateway.clearBook runs and removes persisted queue after confirm', async (t) => {
  const order: string[] = [];
  const book = makeBook('ms-order', 'mb-order', 'manga', 501);
  const persisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }>();
  const queueStore = {
    loadPendingQueueEntry: async (b: ShelfBook) => {
      const entry = persisted.get(`${b.sourceId}:${b.bookId}`);
      return entry && entry.addedAt === b.addedAt ? entry : undefined;
    },
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }) => {
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: entry.remainingIndexes.slice() });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      order.push('queue:remove');
      persisted.delete(`${sid}:${bid}`);
    },
  };
  const prefetchStarted = Promise.withResolvers<void>();
  const releasePrefetch = Promise.withResolvers<void>();
  let ownsChapter: (() => boolean) | undefined;
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return makeResult(1, {
          sourceId: book.sourceId,
          bookId: book.bookId,
          tocAvailable: true,
          catalogVersion: 'cat-v1',
          sourceVersion: 'src-v1',
          chapters: [0, 1].map((index) => ({
            chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing',
          })) as unknown as JsonObject[],
        });
      }
      if (method === 'source.list') {
        return makeResult(3, { sources: [{ sourceId: book.sourceId, enabled: true, sourceVersion: 'src-v1' }] } as unknown as JsonObject);
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async (_session, _index, current) => {
        ownsChapter = current;
        prefetchStarted.resolve();
        await releasePrefetch.promise;
        order.push(`prefetch:exited:owns=${String(current())}`);
        return { completedChapters: 1, failedChapters: 0 };
      },
      [0, 1].map((index) => ({ index, url: `https://example.test/ch${index}` })),
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(true);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(async () => {
    releasePrefetch.resolve();
    await coordinator.close();
  });

  await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
  await prefetchStarted.promise;

  const session: RemoteReadingSession = {
    identity: { sourceId: book.sourceId, bookId: book.bookId },
    contentKind: 'manga',
    acquisitionMode: 'offline',
    catalogVersion: 'cat-v1',
    sourceVersion: 'src-v1',
    continuationSourceVersion: 'src-v1',
    detailUrl: book.bookId,
    tocUrl: book.bookId,
    hostRequirements: [],
    continuationVariables: [],
    book: { title: book.title, author: book.author },
    entries: [0, 1].map((index) => ({ index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, navigable: true, variables: [] })),
  };
  const host = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      clearBook: async () => {
        order.push(`gateway:clearBook:owns=${String(ownsChapter?.())}:job=${String(coordinator.job(book.sourceId, book.bookId) !== undefined)}`);
      },
      loadProjection: async () => session.entries as LocalReadingTocEntry[],
      loadDirectoryProjection: async () => session.entries as LocalReadingTocEntry[],
    } as never,
    coordinator,
  });

  const clearPromise = host.clearBook({
    session,
    current: () => true,
    currentEntries: () => session.entries as LocalReadingTocEntry[],
    emitEntries: () => {},
  });
  // Allow microtasks for fence to engage and wait on item.busy before releasing prefetch.
  await Promise.resolve();
  assert.equal(ownsChapter?.(), false, 'clearBook must fence active downloader (owns=false) immediately');
  assert.deepEqual(order, [], 'gateway.clearBook must wait for in-flight item.busy to exit');
  releasePrefetch.resolve();
  await clearPromise;

  assert.deepEqual(
    order,
    ['prefetch:exited:owns=false', 'gateway:clearBook:owns=false:job=true', 'queue:remove'],
    'clearBook must wait for fenced downloader exit before gateway.clearBook runs and remove persisted queue only after confirm',
  );
  assert.equal(coordinator.job(book.sourceId, book.bookId), undefined, 'job must be retired after confirmed clearBook');
  assert.equal(persisted.has(`${book.sourceId}:${book.bookId}`), false, 'persisted queue must be removed after confirmed clearBook');
});

test('X-P1-10: SharedDownloadCoordinator.close waits for real queue write/delete, preserves failure, and re-checks disk', async () => {
  const book = makeBook('ms-close', 'mb-close', 'manga', 601);
  const saveEntered = Promise.withResolvers<void>();
  const releaseSave = Promise.withResolvers<void>();
  let diskRechecksAfterFailure = 0;
  let failSave = false;
  let saveFailed = false;
  const queueStore = {
    loadPendingQueueEntry: async () => {
      if (saveFailed) diskRechecksAfterFailure += 1;
      return undefined;
    },
    savePendingQueueEntry: async () => {
      if (failSave) {
        saveEntered.resolve();
        await releaseSave.promise;
        saveFailed = true;
        throw new Error('QUEUE_DISK_WRITE_FAILED');
      }
    },
    removePendingQueueEntry: async () => {},
  };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return makeResult(1, {
          sourceId: book.sourceId,
          bookId: book.bookId,
          tocAvailable: true,
          catalogVersion: 'cat-v1',
          sourceVersion: 'src-v1',
          chapters: [0, 1].map((index) => ({
            chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing',
          })) as unknown as JsonObject[],
        });
      }
      if (method === 'source.list') {
        return makeResult(3, { sources: [{ sourceId: book.sourceId, enabled: true, sourceVersion: 'src-v1' }] } as unknown as JsonObject);
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async () => ({ completedChapters: 1, failedChapters: 0 }),
      [0, 1].map((index) => ({ index, url: `https://example.test/ch${index}` })),
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(true);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);

  failSave = true;
  const submitPromise = coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
  await saveEntered.promise;

  let closeResolved = false;
  const closePromise = coordinator.close().then(
    () => { closeResolved = true; },
    (err: unknown) => { closeResolved = true; return err; },
  );
  // Flush pending microtasks to assert close() has not resolved while the queue write is blocked.
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(closeResolved, false, 'close() must wait for in-flight queue write to settle');

  releaseSave.resolve();
  await submitPromise.catch(() => {});
  const closeError = await closePromise;
  assert.ok(closeError instanceof Error, `close() must preserve queue write failure, got ${String(closeError)}`);
  assert.match(closeError.message, /QUEUE_DISK_WRITE_FAILED/);
  assert.equal(diskRechecksAfterFailure, 0, 'must not perform dead no-op loadPendingQueueEntry recheck after write failure');
});

test('X-P1-10: failed queue delete in notifyMangaBookChanged preserves error and re-checks disk; cold restore does not replay withdrawn or drop retained', async (t) => {
  const book = makeBook('ms-del', 'mb-del', 'manga', 701);
  const persisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; contentKind: 'manga'; catalogVersion: string; title: string; remainingIndexes: number[] }>();
  persisted.set(`${book.sourceId}:${book.bookId}`, {
    sourceId: book.sourceId,
    bookId: book.bookId,
    addedAt: book.addedAt,
    contentKind: 'manga',
    catalogVersion: 'cat-v1',
    title: book.title,
    remainingIndexes: [0, 1, 2],
  });
  let loadRechecks = 0;
  let failRemove = true;
  let failLoad = false;
  const chapterStates = new Map<number, string>([
    [0, 'cancelled'],
    [1, 'paused'],
    [2, 'missing'],
  ]);
  const queueStore = {
    loadPendingQueueEntry: async (b: ShelfBook) => {
      if (failLoad) throw new Error('QUEUE_DISK_READ_FAILED');
      loadRechecks += 1;
      const row = persisted.get(`${b.sourceId}:${b.bookId}`);
      return row && row.addedAt === b.addedAt ? row : undefined;
    },
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; contentKind?: 'manga'; catalogVersion?: string; title: string; remainingIndexes: number[] }) => {
      persisted.set(`${entry.sourceId}:${entry.bookId}`, {
        sourceId: entry.sourceId,
        bookId: entry.bookId,
        addedAt: entry.addedAt,
        contentKind: 'manga',
        catalogVersion: entry.catalogVersion ?? 'cat-v1',
        title: entry.title,
        remainingIndexes: entry.remainingIndexes.slice(),
      });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      if (failRemove) throw new Error('QUEUE_DISK_REMOVE_FAILED');
      persisted.delete(`${sid}:${bid}`);
    },
  };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return makeResult(1, {
          sourceId: book.sourceId,
          bookId: book.bookId,
          tocAvailable: true,
          catalogVersion: 'cat-v1',
          sourceVersion: 'src-v1',
          chapters: [0, 1, 2].map((index) => ({
            chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: chapterStates.get(index) ?? 'missing',
          })) as unknown as JsonObject[],
        });
      }
      if (method === 'source.list') {
        return makeResult(3, { sources: [{ sourceId: book.sourceId, enabled: true, sourceVersion: 'src-v1' }] } as unknown as JsonObject);
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async () => ({ completedChapters: 0, failedChapters: 0 }),
      [0, 1, 2].map((index) => ({ index, url: `https://example.test/ch${index}` })),
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(false);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(() => coordinator.close().catch(() => {}));

  loadRechecks = 0;
  await assert.rejects(
    () => coordinator.notifyMangaBookChanged(book, 'deleteDownloads', undefined, { removedVersions: 1, protectedVersions: 0 }),
    /QUEUE_DISK_REMOVE_FAILED/,
  );
  assert.equal(loadRechecks, 0, 'must not perform dead no-op loadPendingQueueEntry recheck after failed remove');
  assert.equal(persisted.has(`${book.sourceId}:${book.bookId}`), true, 'failed remove leaves entry visible on disk');

  // Cold restart with read error must NOT wipe persisted queue or pretend empty.
  failRemove = false;
  failLoad = true;
  const coldReadFail = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(() => coldReadFail.close().catch(() => {}));
  await coldReadFail.restore();
  assert.equal(persisted.has(`${book.sourceId}:${book.bookId}`), true, 'read error must keep persisted queue intact');
  assert.ok(coldReadFail.snapshot().error.length > 0, 'read error must surface in snapshot().error');

  // Cold restart when readable: withdrawn (cancelled=0, paused=1) are NOT replayed, retained (missing=2) IS restored.
  failLoad = false;
  const coldCoordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(() => coldCoordinator.close());
  await coldCoordinator.restore();
  const restored = coldCoordinator.job(book.sourceId, book.bookId);
  assert.ok(restored !== undefined, 'retained chapter 2 must be restored on cold start');
  assert.deepEqual(restored.pausedIndexes, [1], 'paused chapter stays paused and is not replayed');
  assert.deepEqual(restored.requestedIndexes, [1, 2], 'cancelled chapter 0 must not be replayed');
  assert.deepEqual(persisted.get(`${book.sourceId}:${book.bookId}`)?.remainingIndexes, [2]);
});

test('X-P1-10: whole-book delete with 1 protected chapter aborts remaining 5 queued chapters, and notification failure preserves confirmed outcome', async (t) => {
  const book = makeBook('ms-partial', 'mb-partial', 'manga', 801);
  const chapters = [0, 1, 2, 3, 4, 5].map((index) => ({ index, url: `https://example.test/ch${index}` }));
  const persisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }>();
  const queueStore = {
    loadPendingQueueEntry: async (b: ShelfBook) => {
      const row = persisted.get(`${b.sourceId}:${b.bookId}`);
      return row && row.addedAt === b.addedAt ? row : undefined;
    },
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }) => {
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: entry.remainingIndexes.slice() });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      persisted.delete(`${sid}:${bid}`);
    },
  };
  const prefetchStarted = Promise.withResolvers<void>();
  const releasePrefetch = Promise.withResolvers<void>();
  let chapter1Owns: (() => boolean) | undefined;
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    supportsCoreCapability: (cap: string) => cap === 'manga.offline.v1' || cap === 'bookshelf.v1',
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'bookshelf.get') return makeResult(1, { book: book as unknown as JsonObject });
      if (method === 'cache.book.status') {
        return makeResult(2, {
          sourceId: book.sourceId,
          bookId: book.bookId,
          tocAvailable: true,
          catalogVersion: 'cat-v1',
          sourceVersion: 'src-v1',
          chapters: chapters.map((ch) => ({
            chapterIndex: ch.index,
            title: `Ch ${ch.index}`,
            url: ch.url,
            state: ch.index === 0 ? 'completed' : 'missing',
            mangaManifestVersion: ch.index === 0 ? 'mv-0' : ch.index === 1 ? 'mv-1' : undefined,
          })) as unknown as JsonObject[],
        });
      }
      if (method === 'manga.retention.list') return makeResult(3, { retentions: [] });
      if (method === 'manga.retention.set') return makeResult(4, { retention: null });
      return makeResult(5, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    imageResources: {
      listMangaDownloadChapters: async () => [
        { sourceId: book.sourceId, bookId: book.bookId, chapterId: chapters[0].url },
        { sourceId: book.sourceId, bookId: book.bookId, chapterId: chapters[1].url },
      ],
      listMangaDownloadVersions: async (ch) => [ch.chapterId === chapters[0].url ? 'mv-0' : 'mv-1'],
      deleteMangaDownload: async (ch) => ch.chapterId !== chapters[0].url,
      invalidateMangaClassifications: () => {},
    },
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async (_session, index, current) => {
        if (index === 0) return { completedChapters: 1, failedChapters: 0 };
        if (index === 1) {
          chapter1Owns = current;
          prefetchStarted.resolve();
          await releasePrefetch.promise;
        }
        return { completedChapters: 0, failedChapters: 1 };
      },
      chapters,
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(true);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(async () => {
    releasePrefetch.resolve();
    await coordinator.close();
  });

  await coordinator.submitBook(book, [0, 1, 2, 3, 4, 5], undefined, { expectedCatalogVersion: 'cat-v1' });
  await prefetchStarted.promise;

  const session: RemoteReadingSession = {
    identity: { sourceId: book.sourceId, bookId: book.bookId },
    contentKind: 'manga',
    acquisitionMode: 'offline',
    catalogVersion: 'cat-v1',
    sourceVersion: 'src-v1',
    continuationSourceVersion: 'src-v1',
    detailUrl: book.bookId,
    tocUrl: book.bookId,
    hostRequirements: [],
    continuationVariables: [],
    book: { title: book.title, author: book.author },
    entries: chapters.map((ch) => ({ index: ch.index, title: `Ch ${ch.index}`, url: ch.url, navigable: true, variables: [] })),
  };
  const realMangaActions = new MangaDownloadActionsGateway(runtime as never);
  const host = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: { loadProjection: async () => session.entries as LocalReadingTocEntry[] } as never,
    mangaActions: realMangaActions,
    coordinator,
  });
  const expected = chapters.map((ch) => ({
    chapterIndex: ch.index,
    chapterId: ch.url,
    manifestVersion: ch.index === 0 ? 'mv-0' : ch.index === 1 ? 'mv-1' : null,
  }));
  const outcome = await host.operateManga(
    'deleteDownloads',
    undefined,
    { session, current: () => true, currentEntries: () => session.entries as LocalReadingTocEntry[], emitEntries: () => {} },
    expected,
  );
  assert.deepEqual(outcome, { removedVersions: 1, protectedVersions: 1 });
  assert.equal(chapter1Owns?.(), false, 'unprotected chapter 1 must be aborted even though chapter 0 is protected');
  const job = coordinator.job(book.sourceId, book.bookId);
  assert.ok(job !== undefined, 'protected chapter 0 must remain represented');
  assert.deepEqual(job.retainedIndexes, [0], 'only protected chapter 0 may remain retained');
  assert.deepEqual(job.requestedIndexes, [0], 'unprotected queued chapters 1..5 must be withdrawn while protected chapter 0 remains');
  assert.equal(persisted.has(`${book.sourceId}:${book.bookId}`), false, 'unprotected queued chapters 1..5 must be pruned from persisted queue');
  releasePrefetch.resolve();

  // Separate check: notification failure after confirmed delete preserves outcome and surfaces confirmedRefreshFailed.
  const emittedOps: Array<{ projection?: { receipt?: { confirmation?: string; readback?: string; fact?: string }; facts?: { canRetry?: boolean } } }> = [];
  const failedCb: Error[] = [];
  const notifyFailHost = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: { loadProjection: async () => session.entries as LocalReadingTocEntry[] } as never,
    mangaActions: { deleteSelectedDownloads: async () => ({ removedVersions: 1, protectedVersions: 0 }) } as never,
    coordinator: {
      submit: async () => ({ key: 'k', accepted: true, alreadyRunning: false, requestedChapters: 1 }),
      operate: async () => undefined,
      notifyMangaBookChanged: async () => { throw new Error('NOTIFY_FAILED'); },
    },
  });
  const notifyOutcome = await notifyFailHost.operateManga(
    'deleteDownloads',
    1,
    {
      session,
      current: () => true,
      currentEntries: () => session.entries as LocalReadingTocEntry[],
      emitEntries: () => {},
      emitOperation: (op) => { emittedOps.push(op as never); },
      failed: (err) => { failedCb.push(err); },
    },
    [{ chapterIndex: 1, chapterId: chapters[1].url, manifestVersion: 'mv-1' }],
  );
  assert.deepEqual(notifyOutcome, { removedVersions: 1, protectedVersions: 0 });
  assert.equal(failedCb.length, 0, 'notification failure after confirmed delete must not fire failed callback');
  assert.equal(emittedOps.at(-1)?.projection?.receipt?.confirmation, 'confirmed');
  assert.equal(emittedOps.at(-1)?.projection?.receipt?.readback, 'failed');
  assert.equal(emittedOps.at(-1)?.projection?.receipt?.fact, 'confirmedRefreshFailed');
  assert.equal(emittedOps.at(-1)?.projection?.facts?.canRetry, true);
});

test('D2-6.2: clearCapturedFiles throws READING_IMAGE_CLEAR_ASSETS_DEFERRED when a new file appears in same manga chapter after capture', async (t: TestContext) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-d2-62-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  const cache = new ReadingImageDiskCache({ filesDir } as never);
  const chId = 'ch-62';
  const r1 = resourceIdentity('s62', 'b62', chId, 0, 'v1', 'page-1');
  const r2 = resourceIdentity('s62', 'b62', chId, 0, 'v1', 'page-2');
  cache.setMangaStorageAuthority({
    async classify() { return 'cache'; },
    async candidates() { return [{ sourceId: 's62', bookId: 'b62', chapterId: chId, contentVersion: 'v1' }]; },
    async claim(ch) { return { ...ch, grantToken: 'tok-62' }; },
    async complete() { return true; },
    async pending() { return []; },
  });
  await cache.storeResource(r1, Uint8Array.of(137, 80, 78, 71, 1, 2));
  const captured = await cache.captureClearFiles({ sourceId: 's62', bookId: 'b62', manga: true });
  assert.ok(captured.length > 0);
  // Write a second file into the SAME chapter after capture.
  await cache.storeResource(r2, Uint8Array.of(137, 80, 78, 71, 3, 4));
  await assert.rejects(
    () => cache.clearCapturedFiles({ sourceId: 's62', bookId: 'b62', manga: true }, captured, () => true),
    /READING_IMAGE_CLEAR_ASSETS_DEFERRED/,
  );
  // Green control: empty/already-gone owner does not falsely throw.
  await cache.clearCapturedFiles({ sourceId: 's62-empty', bookId: 'b62-empty', manga: true }, ['missing-proof'], () => true);
});

test('D2-6.3: clearMangaRebuildableCache and clearBook(manga) bump validity epochs without affecting unrelated books', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-d2-63-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  const cache = new ReadingImageDiskCache({ filesDir } as never);
  cache.setMangaStorageAuthority({
    async classify() { return 'cache'; },
    async candidates() { return []; },
    async claim(ch) { return { ...ch, grantToken: 'tok-63' }; },
    async complete() { return true; },
    async pending() { return []; },
  });
  const validA = cache.captureValidity('s63', 'bookA');
  const validB = cache.captureValidity('s63', 'bookB');
  await cache.clearMangaRebuildableCache({ sourceId: 's63', bookId: 'bookA' });
  assert.equal(validA(), false, 'scoped clear must invalidate bookA deferred writes');
  assert.equal(validB(), true, 'scoped clear of bookA must not invalidate bookB');

  await cache.clearMangaRebuildableCache();
  assert.equal(validB(), false, 'global clearMangaRebuildableCache must invalidate bookB deferred writes');

  const validC = cache.captureValidity('s63', 'bookC');
  await cache.clearBook('s63', 'bookC', true);
  assert.equal(validC(), false, 'manga clearBook must invalidate bookC deferred writes');

  // When authority is absent, clearMangaRebuildableCache deletes nothing and must not bump epoch.
  const noAuthCache = new ReadingImageDiskCache({ filesDir } as never);
  const validNoAuth = noAuthCache.captureValidity('s63', 'bookNoAuth');
  await noAuthCache.clearMangaRebuildableCache();
  assert.equal(validNoAuth(), true, 'clearMangaRebuildableCache without authority must not bump epoch');
});

test('D2-6.4: storeResource rolls back .bin when .sha256 write fails and offline read cleans corrupt unsealed .bin', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-d2-64-'));
  t.after(() => {
    delete state.__readerFsHooks;
    return rm(filesDir, { recursive: true, force: true });
  });
  const cache = new ReadingImageDiskCache({ filesDir } as never);
  const id = resourceIdentity('s64', 'b64', 'ch-64', 0, 'v1', 'page-1');
  state.__readerFsHooks = {
    beforeRename: (from) => {
      if (from.includes('.sha256.tmp-')) throw new Error('SIDECAR_WRITE_FAILED');
    },
  };
  await assert.rejects(
    () => cache.storeResource(id, Uint8Array.of(137, 80, 78, 71, 9, 8, 7)),
    /SIDECAR_WRITE_FAILED/,
  );
  delete state.__readerFsHooks;
  const dir = mangaVersionDir(filesDir, id.sourceId, id.bookId, id.chapterId, id.contentVersion);
  const remainingBins = (await readdir(dir)).filter((name) => name.endsWith('.bin'));
  assert.deepEqual(remainingBins, [], 'orphan .bin must be rolled back when .sha256 sidecar write fails');

  // Cancellation between .bin publish and .sha256 write must also roll back .bin.
  let cancelSidecar = false;
  state.__readerFsHooks = {
    beforeRename: (from) => {
      if (from.includes('.bin.tmp-')) cancelSidecar = true;
    },
  };
  await assert.rejects(
    () => cache.storeResource(id, Uint8Array.of(137, 80, 78, 71, 9, 8, 7), () => !cancelSidecar),
    /MANGA_RESOURCE_CANCELLED/,
  );
  delete state.__readerFsHooks;
  const remainingAfterCancel = (await readdir(dir)).filter((name) => name.endsWith('.bin'));
  assert.deepEqual(remainingAfterCancel, [], 'orphan .bin must be rolled back when cancelled before .sha256 write');

  // Now simulate a pre-existing unsealed .bin (missing .sha256) read via ReaderRuntimeImageResources with allowNetwork=false.
  await cache.storeResource(id, Uint8Array.of(137, 80, 78, 71, 9, 8, 7));
  const filesAfterGood = await readdir(dir);
  const sidecarName = filesAfterGood.find((name) => name.endsWith('.bin.sha256'));
  const binName = filesAfterGood.find((name) => name.endsWith('.bin'));
  assert.ok(sidecarName && binName);
  await rm(join(dir, sidecarName));

  const resources = new ReaderRuntimeImageResources(
    { filesDir, cacheDir: join(filesDir, 'cache') } as never,
    {
      request: async (method: string) => {
        if (method === 'manga.cache.eviction.pending') return makeResult(1, { grants: [] });
        return makeResult(1, {});
      },
      fetchImageBytes: async () => { throw new Error('UNEXPECTED_NETWORK'); },
      captureMangaContentValidity: () => () => true,
      downloadStorage: () => undefined,
      retired: () => false,
    },
    { readingSamplingEnabled: () => false, observeReadingImageWork: async (_s: string, _b: string, _m: boolean, fn: () => Promise<unknown>) => fn() } as never,
  );
  await assert.rejects(
    () => resources.loadReadingImage(id.sourceId, id.bookId, 0, id.contentVersion, id.imageUrl, id.baseUrl, false, () => true, id.resourceRef, 0, 'src-v1', false, 'identity-v1'),
    /MANGA_CACHE_RESOURCE_CORRUPT/,
  );
  assert.equal(existsSync(join(dir, binName)), false, 'offline read encountering missing sidecar corruption must remove orphan .bin');
});

test('P1-1: read-only load and no-op prune must not clear write/delete failures, and close merges multiple failures into standard Error', async () => {
  const bookA = makeBook('ms-f1', 'mb-f1', 'manga', 901);
  const bookB = makeBook('ms-f2', 'mb-f2', 'manga', 902);
  const persisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; contentKind: 'manga'; catalogVersion: string; title: string; remainingIndexes: number[] }>([
    [`${bookB.sourceId}:${bookB.bookId}`, { sourceId: bookB.sourceId, bookId: bookB.bookId, addedAt: bookB.addedAt, contentKind: 'manga', catalogVersion: 'cat-v1', title: bookB.title, remainingIndexes: [0, 1] }],
  ]);
  let failSaveA = true;
  let failRemoveB = true;
  let failLoadB = false;
  const queueStore = {
    loadPendingQueueEntry: async (b: ShelfBook) => {
      if (failLoadB && b.bookId === bookB.bookId) throw new Error('READ_ERR_B');
      const row = persisted.get(`${b.sourceId}:${b.bookId}`);
      return row && row.addedAt === b.addedAt ? row : undefined;
    },
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; contentKind?: 'manga'; catalogVersion?: string; title: string; remainingIndexes: number[] }) => {
      if (failSaveA && entry.bookId === bookA.bookId) throw new Error('WRITE_ERR_A');
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { sourceId: entry.sourceId, bookId: entry.bookId, addedAt: entry.addedAt, contentKind: 'manga', catalogVersion: 'cat-v1', title: entry.title, remainingIndexes: entry.remainingIndexes.slice() });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      if (failRemoveB && bid === bookB.bookId) throw new Error('REMOVE_ERR_B');
      persisted.delete(`${sid}:${bid}`);
    },
  };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string, params: JsonObject = {}) => {
      if (method === 'source.list') {
        const sid = typeof params['sourceId'] === 'string' ? params['sourceId'] : bookB.sourceId;
        return makeResult(3, { sources: [{ sourceId: sid, enabled: true, sourceVersion: 'src-v1' }] } as unknown as JsonObject);
      }
      if (method === 'cache.book.status') {
        const sid = typeof params['sourceId'] === 'string' ? params['sourceId'] : bookA.sourceId;
        const bid = typeof params['bookId'] === 'string' ? params['bookId'] : bookA.bookId;
        return makeResult(1, {
          sourceId: sid, bookId: bid, tocAvailable: true, catalogVersion: 'cat-v1', sourceVersion: 'src-v1',
          chapters: [0, 1].map((index) => ({ chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing' })) as unknown as JsonObject[],
        });
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async () => ({ completedChapters: 0, failedChapters: 0 }),
      [0, 1].map((index) => ({ index, url: `https://example.test/ch${index}` })),
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(false);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [bookA, bookB]);

  // 1) Record a real write failure on bookA.
  await assert.rejects(() => coordinator.submitBook(bookA, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' }), /WRITE_ERR_A/);
  // 2) Record a real remove failure on bookB (not in this.work).
  await assert.rejects(() => coordinator.notifyMangaBookChanged(bookB, 'deleteDownloads', undefined, { removedVersions: 1, protectedVersions: 0 }), /REMOVE_ERR_B/);
  // 3) A no-op prune on bookB (chapter 9 not in remainingIndexes [0, 1]) MUST NOT erase REMOVE_ERR_B.
  await coordinator.notifyMangaBookChanged(bookB, 'deleteDownloads', [9], { removedVersions: 1, protectedVersions: 0 });
  // 4) A read-only load failure on bookB during restore MUST NOT overwrite REMOVE_ERR_B either.
  failLoadB = true;
  await coordinator.restore();
  failLoadB = false;
  // 5) Even a succeeding read-only load on bookB MUST NOT erase REMOVE_ERR_B.
  await coordinator.restore();

  const err = await coordinator.close().then(() => undefined, (e: unknown) => e);
  assert.ok(err instanceof Error, 'close() must reject with standard Error');
  assert.equal(err.name, 'Error', `close() must not throw AggregateError, got ${err.name}`);
  assert.match(err.message, /WRITE_ERR_A/, 'write failure must be preserved in merged Error message');
  assert.match(err.message, /REMOVE_ERR_B/, 'delete failure must not be erased by no-op prune or read-only load');
});

test('P1-2: clearBook keeps persisted queue & download job on pre-confirm failure/cancel, and clears after confirmed clearBook', async (t) => {
  const book = makeBook('ms-clr', 'mb-clr', 'manga', 950);
  const persisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }>();
  const queueStore = {
    loadPendingQueueEntry: async (b: ShelfBook) => {
      const row = persisted.get(`${b.sourceId}:${b.bookId}`);
      return row && row.addedAt === b.addedAt ? row : undefined;
    },
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }) => {
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: entry.remainingIndexes.slice() });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      persisted.delete(`${sid}:${bid}`);
    },
  };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return makeResult(1, {
          sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, catalogVersion: 'cat-v1', sourceVersion: 'src-v1',
          chapters: [0, 1].map((index) => ({ chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing' })) as unknown as JsonObject[],
        });
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async () => ({ completedChapters: 0, failedChapters: 0 }),
      [0, 1].map((index) => ({ index, url: `https://example.test/ch${index}` })),
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(false);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(() => coordinator.close());
  await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
  const session: RemoteReadingSession = {
    identity: { sourceId: book.sourceId, bookId: book.bookId },
    contentKind: 'manga',
    acquisitionMode: 'offline',
    catalogVersion: 'cat-v1',
    sourceVersion: 'src-v1',
    continuationSourceVersion: 'src-v1',
    detailUrl: book.bookId,
    tocUrl: book.bookId,
    hostRequirements: [],
    continuationVariables: [],
    book: { title: book.title, author: book.author },
    entries: [0, 1].map((index) => ({ index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, navigable: true, variables: [] })),
  };

  // Pre-confirm failure: persisted queue & job MUST remain intact.
  const failHost = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      clearBook: async () => { throw new Error('CLEAR_REJECTED_BEFORE_EXEC'); },
      loadProjection: async () => session.entries as LocalReadingTocEntry[],
      loadDirectoryProjection: async () => session.entries as LocalReadingTocEntry[],
    } as never,
    coordinator,
  });
  await failHost.clearBook({
    session,
    current: () => true,
    currentEntries: () => session.entries as LocalReadingTocEntry[],
    emitEntries: () => {},
  });
  assert.ok(coordinator.job(book.sourceId, book.bookId) !== undefined, 'pre-confirm clear failure must keep download job');
  assert.equal(persisted.has(`${book.sourceId}:${book.bookId}`), true, 'pre-confirm clear failure must keep persisted queue');

  // Post-confirm host failure: persisted queue & job MUST be cleared.
  const postConfirmHost = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      clearBook: async (_session: unknown, _current: unknown, evidence: InstanceType<typeof ReaderWriteEvidence>) => {
        evidence.dispatched();
        evidence.confirmed();
        throw new Error('HOST_CLEANUP_FAILED_AFTER_CONFIRM');
      },
      loadProjection: async () => session.entries as LocalReadingTocEntry[],
      loadDirectoryProjection: async () => session.entries as LocalReadingTocEntry[],
    } as never,
    coordinator,
  });
  await postConfirmHost.clearBook({
    session,
    current: () => true,
    currentEntries: () => session.entries as LocalReadingTocEntry[],
    emitEntries: () => {},
  });
  assert.equal(coordinator.job(book.sourceId, book.bookId), undefined, 'confirmed clear must retire download job');
  assert.equal(persisted.has(`${book.sourceId}:${book.bookId}`), false, 'confirmed clear must delete persisted queue');

  // Legacy coordinator fallback without fenceBookClear must disclose queue withdrawal on pre-confirm failure.
  const legacyFailures: Error[] = [];
  const legacyHost = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      clearBook: async () => { throw new Error('LEGACY_CLEAR_FAILED'); },
      loadProjection: async () => session.entries as LocalReadingTocEntry[],
      loadDirectoryProjection: async () => session.entries as LocalReadingTocEntry[],
    } as never,
    coordinator: {
      submit: async () => ({ key: 'k', accepted: true, alreadyRunning: false, requestedChapters: 1 }),
      operate: async () => undefined,
      notifyMangaBookChanged: async () => {},
    },
  });
  await legacyHost.clearBook({
    session,
    current: () => true,
    currentEntries: () => session.entries as LocalReadingTocEntry[],
    emitEntries: () => {},
    failed: (err) => { legacyFailures.push(err); },
  });
  assert.match(legacyFailures.at(-1)?.message ?? '', /下载队列已撤销/);

  // Unknown confirmation keeps active work fenced and persisted queue intact until reconciled.
  await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
  const unknownHost = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      clearBook: async (_session: unknown, _current: unknown, evidence: InstanceType<typeof ReaderWriteEvidence>) => {
        evidence.dispatched();
        throw new Error('CLEAR_REPLY_LOST');
      },
      loadProjection: async () => session.entries as LocalReadingTocEntry[],
      loadDirectoryProjection: async () => session.entries as LocalReadingTocEntry[],
    } as never,
    coordinator,
  });
  await unknownHost.clearBook({
    session,
    current: () => true,
    currentEntries: () => session.entries as LocalReadingTocEntry[],
    emitEntries: () => {},
  });
  assert.ok(coordinator.job(book.sourceId, book.bookId) !== undefined, 'unknown clear outcome must keep job until reconciled');
  assert.equal(persisted.has(`${book.sourceId}:${book.bookId}`), true, 'unknown clear outcome must keep persisted queue');
});

test('P2-4: close() drains in-flight producers that started before resetLibraryScopedState()', async () => {
  const book = makeBook('ms-rst', 'mb-rst', 'manga', 990);
  const prefetchEntered = Promise.withResolvers<void>();
  const releasePrefetch = Promise.withResolvers<void>();
  let producerSettled = false;
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return makeResult(1, {
          sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, catalogVersion: 'cat-v1', sourceVersion: 'src-v1',
          chapters: [0].map((index) => ({ chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing' })) as unknown as JsonObject[],
        });
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async () => {
        prefetchEntered.resolve();
        await releasePrefetch.promise;
        producerSettled = true;
        return { completedChapters: 1, failedChapters: 0 };
      },
      [{ index: 0, url: 'https://example.test/ch0' }],
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(true);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  await coordinator.submitBook(book, [0], undefined, { expectedCatalogVersion: 'cat-v1' });
  await prefetchEntered.promise;

  // Library switch clears this.work while the old producer is still running.
  flushRegisteredLibraryCaches(undefined, runtime);
  let closeDone = false;
  const closePromise = coordinator.close().then(() => { closeDone = true; });
  // Flush pending microtasks to assert close() has not resolved while the pre-reset producer is blocked.
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(closeDone, false, 'close() must wait for pre-reset in-flight producer');
  releasePrefetch.resolve();
  await closePromise;
  assert.equal(producerSettled, true);
});

test('X-P1-10 fenceBookClear rollback Timing A: run() exits before rollback() must return to queued and resume', async (t) => {
  const book = makeBook('ms-fta', 'mb-fta', 'manga', 1001);
  const persisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }>();
  const clearCalls: Array<{ sourceId: string; bookId: string }> = [];
  const queueStore = {
    loadPendingQueueEntry: async (b: ShelfBook) => {
      const row = persisted.get(`${b.sourceId}:${b.bookId}`);
      return row && row.addedAt === b.addedAt ? row : undefined;
    },
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }) => {
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: entry.remainingIndexes.slice() });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      clearCalls.push({ sourceId: sid, bookId: bid });
      persisted.delete(`${sid}:${bid}`);
    },
  };
  let prefetchCalls = 0;
  const firstEntered = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const retryEntered = Promise.withResolvers<void>();
  const releaseRetry = Promise.withResolvers<void>();
  const secondCompleted = Promise.withResolvers<void>();
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return makeResult(1, {
          sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, catalogVersion: 'cat-v1', sourceVersion: 'src-v1',
          chapters: [0, 1].map((index) => ({ chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing' })) as unknown as JsonObject[],
        });
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async (_session, index, isCurrent) => {
        prefetchCalls += 1;
        if (prefetchCalls === 1) {
          assert.equal(index, 0);
          firstEntered.resolve();
          await releaseFirst.promise;
          assert.equal(isCurrent(), false, 'active chapter ownership must be false once fenced');
          throw new Error('FENCED_INTERRUPTION_A');
        }
        if (prefetchCalls === 2) {
          retryEntered.resolve();
          await releaseRetry.promise;
        }
        if (index === 1) secondCompleted.resolve();
        return { completedChapters: 1, failedChapters: 0 };
      },
      [0, 1].map((index) => ({ index, url: `https://example.test/ch${index}` })),
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(true);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(() => coordinator.close());
  const observedStatuses: string[] = [];
  const unsubscribe = coordinator.subscribe((snap) => {
    const job = snap.jobs.find((j) => j.sourceId === book.sourceId && j.bookId === book.bookId);
    if (job !== undefined) observedStatuses.push(job.status);
  });
  t.after(unsubscribe);

  await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
  await firstEntered.promise;
  const fence = coordinator.fenceBookClear(book);
  const beforeReleaseCalls = prefetchCalls;
  releaseFirst.resolve();
  // Deterministically wait for run() to unwind and clear item.busy BEFORE rollback() executes.
  await fence.ready;
  const statusBeforeRollback = coordinator.job(book.sourceId, book.bookId)?.status;
  assert.equal(beforeReleaseCalls, 1);

  const countBeforeRollback = observedStatuses.length;
  fence.rollback();
  const statusesAfterRollback = observedStatuses.slice(countBeforeRollback);
  assert.equal(
    statusesAfterRollback.includes('queued'),
    true,
    `Timing A rollback must transition from ${statusBeforeRollback} back to queued; saw ${JSON.stringify(statusesAfterRollback)}`,
  );
  await Promise.race([
    retryEntered.promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('TIMING_A_STUCK_DOWNLOADING')), 500)),
  ]);
  assert.equal(clearCalls.length, 0, 'fenced interruption must not clear persisted queue');
  assert.equal(persisted.has(`${book.sourceId}:${book.bookId}`), true, 'persisted queue must stay intact on retry');
  releaseRetry.resolve();
  await secondCompleted.promise;
  assert.ok(prefetchCalls >= 3, 'Timing A rollback must resume draining chapters 0 and 1');
});

test('X-P1-10 fenceBookClear rollback Timing B: rollback() before run() unwinds must not mark failed or clear persisted queue', async (t) => {
  const book = makeBook('ms-ftb', 'mb-ftb', 'manga', 1002);
  const persisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }>();
  const clearCalls: Array<{ sourceId: string; bookId: string }> = [];
  const queueStore = {
    loadPendingQueueEntry: async (b: ShelfBook) => {
      const row = persisted.get(`${b.sourceId}:${b.bookId}`);
      return row && row.addedAt === b.addedAt ? row : undefined;
    },
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }) => {
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: entry.remainingIndexes.slice() });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      clearCalls.push({ sourceId: sid, bookId: bid });
      persisted.delete(`${sid}:${bid}`);
    },
  };
  let prefetchCalls = 0;
  const firstEntered = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const retryEntered = Promise.withResolvers<void>();
  const releaseRetry = Promise.withResolvers<void>();
  const secondCompleted = Promise.withResolvers<void>();
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return makeResult(1, {
          sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, catalogVersion: 'cat-v1', sourceVersion: 'src-v1',
          chapters: [0, 1].map((index) => ({ chapterIndex: index, title: `Ch ${index}`, url: `https://example.test/ch${index}`, state: 'missing' })) as unknown as JsonObject[],
        });
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { getDownloadStorageGateway: () => queueStore, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async (_session, index) => {
        prefetchCalls += 1;
        if (prefetchCalls === 1) {
          assert.equal(index, 0);
          firstEntered.resolve();
          await releaseFirst.promise;
          throw new Error('FENCED_INTERRUPTION_B');
        }
        if (prefetchCalls === 2) {
          retryEntered.resolve();
          await releaseRetry.promise;
        }
        if (index === 1) secondCompleted.resolve();
        return { completedChapters: 1, failedChapters: 0 };
      },
      [0, 1].map((index) => ({ index, url: `https://example.test/ch${index}` })),
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(true);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(() => coordinator.close());
  const observedStatuses: string[] = [];
  const unsubscribe = coordinator.subscribe((snap) => {
    const job = snap.jobs.find((j) => j.sourceId === book.sourceId && j.bookId === book.bookId);
    if (job !== undefined) observedStatuses.push(job.status);
  });
  t.after(unsubscribe);

  await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
  await firstEntered.promise;
  const fence = coordinator.fenceBookClear(book);
  // Roll back FIRST while the fenced run() is still blocked inside prefetch.
  fence.rollback();
  // Then let the interrupted prefetch throw and deterministically wait for the fenced run() to settle.
  releaseFirst.resolve();
  await fence.ready;

  assert.equal(clearCalls.length, 0, 'Timing B must not call clearPersistedQueue when fenced run() unwinds');
  assert.equal(persisted.has(`${book.sourceId}:${book.bookId}`), true, 'Timing B must preserve persisted queue');
  assert.equal(observedStatuses.includes('failed'), false, `Timing B must not enter failed; saw ${JSON.stringify(observedStatuses)}`);
  await Promise.race([
    retryEntered.promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('TIMING_B_DID_NOT_RESUME')), 500)),
  ]);
  releaseRetry.resolve();
  await secondCompleted.promise;
  assert.ok(prefetchCalls >= 3, 'Timing B must resume draining chapters 0 and 1 after fenced run() exits');
});

test('1A-4 rework: fenceBookClear blocks submitBook when item is undefined until rollback()', async (t) => {
  const book = makeBook('ms-fnull', 'mb-fnull', 'manga', 1003);
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return makeResult(1, {
          sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, catalogVersion: 'cat-v1', sourceVersion: 'src-v1',
          chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'https://example.test/ch0', state: 'missing' }] as unknown as JsonObject[],
        });
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { getDownloadStorageGateway: () => undefined, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async () => ({ completedChapters: 1, failedChapters: 0 }),
      [{ index: 0, url: 'https://example.test/ch0' }],
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(true);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(() => coordinator.close());

  const fence = coordinator.fenceBookClear(book);
  await fence.ready;
  await assert.rejects(
    () => coordinator.submitBook(book, [0], undefined, { expectedCatalogVersion: 'cat-v1' }),
    /清理/,
  );
  fence.rollback();
  const accepted = await coordinator.submitBook(book, [0], undefined, { expectedCatalogVersion: 'cat-v1' });
  assert.equal(accepted.accepted, true);
});

test('1A-4 rework: fenceBookClear.markUnknown settles active downloading job to terminal failed', async (t) => {
  const book = makeBook('ms-funk', 'mb-funk', 'manga', 1004);
  const firstEntered = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    bookAcquisitions: () => ({ currentSourceVersion: async () => 'src-v1', request: async () => makeResult(1, {}) }),
    request: async (method: string) => {
      if (method === 'cache.book.status') {
        return makeResult(1, {
          sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, catalogVersion: 'cat-v1', sourceVersion: 'src-v1',
          chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'https://example.test/ch0', state: 'missing' }] as unknown as JsonObject[],
        });
      }
      return makeResult(2, { head: null, receipt: null, canResumeOriginal: false });
    },
  }, {
    downloads: { getDownloadStorageGateway: () => undefined, waitForDownloadStorageIdle: async () => {} },
    readingDownloadServices: () => makeDownloadServices(
      async () => {
        firstEntered.resolve();
        await releaseFirst.promise;
        throw new Error('INTERRUPTED_BY_CLEAR');
      },
      [{ index: 0, url: 'https://example.test/ch0' }],
    ) as never,
  });
  readerForegroundWork(runtime).setForeground(true);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  t.after(() => coordinator.close());

  await coordinator.submitBook(book, [0], undefined, { expectedCatalogVersion: 'cat-v1' });
  await firstEntered.promise;
  const fence = coordinator.fenceBookClear(book);
  releaseFirst.resolve();
  await fence.markUnknown();
  const job = coordinator.job(book.sourceId, book.bookId);
  assert.equal(job?.status, 'failed', 'unknown clear outcome must not leave job stuck in downloading');
  assert.match(job?.error ?? '', /核对/);
});
