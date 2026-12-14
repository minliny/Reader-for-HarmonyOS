import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { SharedDownloadCoordinatorSnapshot, SharedDownloadJob } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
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
  },
  suffixes: {
    '/ReaderRuntimeOwner': READING_COMMON_SUFFIXES['/ReaderRuntimeOwner'],
  },
});

const { KeyedListRows } = await import('../../entry/src/main/ets/ui/foundation/ReaderKeyedListDiff.ts');
const {
  ReaderLibraryActivationScope,
  flushRegisteredLibraryCaches,
} = await import('../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts');
const {
  DownloadBookView,
  DownloadChapter,
  downloadKey,
} = await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const {
  canSelectDownloadBook,
  downloadChapterRowKey,
  sortDownloadBookViews,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
const {
  DownloadBookRowModel,
  DownloadChapterRowModel,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadRowModels.ets');
const {
  DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP,
  downloadBookRowHasTrack,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts');
const {
  SharedDownloadPresentation,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
hooks.deregister();

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeShelfBook(index: number, overrides: Partial<ShelfBook> = {}): ShelfBook {
  return {
    sourceId: 's1',
    bookId: `b${index}`,
    title: `Book ${String(index).padStart(2, '0')}`,
    author: `Author ${index}`,
    coverUrl: `https://example.test/cover/${index}.jpg`,
    contentKind: 'text',
    addedAt: 1000 - index,
    lastReadAt: 2000 - index,
    sortIndex: index,
    ...overrides,
  };
}

function makeCacheStatusData(sourceId: string, bookId: string, options: {
  tocAvailable?: boolean;
  chapters?: Array<{ index?: number; chapterIndex?: number; title?: string; url?: string; state?: string; cachedBytes?: number; mangaManifestVersion?: string }>;
} = {}): JsonObject {
  const tocAvailable = options.tocAvailable ?? true;
  const chapters = (options.chapters ?? [
    { chapterIndex: 0, title: 'Ch 1', url: `https://example.test/${bookId}/0`, state: 'completed', cachedBytes: 120 },
    { chapterIndex: 1, title: 'Ch 2', url: `https://example.test/${bookId}/1`, state: 'missing', cachedBytes: 0 },
  ]).map((chapter) => ({
    ...chapter,
    chapterIndex: chapter.chapterIndex ?? chapter.index ?? 0,
  }));
  return {
    sourceId,
    bookId,
    tocAvailable,
    chapters: chapters as unknown as JsonObject[],
  };
}

interface MockOwnerOptions {
  shelfBooks?: () => ShelfBook[];
  coordinatorBooks?: () => ShelfBook[];
  completedBooks?: () => Promise<Array<{ sourceId: string; bookId: string }>>;
  onStatus?: (sourceId: string, bookId: string) => Promise<JsonObject> | JsonObject;
  onRequest?: (method: string, params: JsonObject) => Promise<ReaderCoreResultEvent>;
  activationScope?: InstanceType<typeof ReaderLibraryActivationScope>;
}

function createMockOwner(options: MockOwnerOptions = {}) {
  let jobs: SharedDownloadJob[] = [];
  let listener: ((snapshot: SharedDownloadCoordinatorSnapshot) => void) | undefined;
  const statusCalls: string[] = [];

  const handleRequest = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    if (options.onRequest) return options.onRequest(method, params);
    if (method === 'bookshelf.list') {
      const books = options.shelfBooks ? options.shelfBooks() : [];
      const offset = Number(params['offset'] ?? 0);
      const limit = Number(params['limit'] ?? 48);
      const page = books.slice(offset, offset + limit);
      const onlineTotal = books.filter((book) => book.sourceId !== 'local').length;
      return {
        type: 'result',
        protocolVersion: 1,
        requestId: 1,
        data: {
          books: page as unknown as JsonObject[],
          total: books.length,
          unfilteredTotal: books.length,
          unfilteredOnlineTotal: onlineTotal,
          offset,
          changed: false,
          projectionRevision: 'rev-1',
        },
      };
    }
    if (method === 'cache.book.status') {
      const sourceId = String(params['sourceId'] ?? '');
      const bookId = String(params['bookId'] ?? '');
      statusCalls.push(downloadKey(sourceId, bookId));
      const data = options.onStatus ? await options.onStatus(sourceId, bookId) : makeCacheStatusData(sourceId, bookId);
      return { type: 'result', protocolVersion: 1, requestId: 2, data };
    }
    throw new Error(`Unexpected request: ${method}`);
  };

  const owner = {
    supportsCoreCapability: (): boolean => true,
    currentLibraryActivationChecker: (): (() => boolean) =>
      options.activationScope ? options.activationScope.current() : (): boolean => true,
    bookAcquisitions: () => ({
      request: (method: string, params: JsonObject = {}) => handleRequest(method, params),
    }),
    request: (method: string, params: JsonObject = {}) => handleRequest(method, params),
    requestBook: (method: string, params: JsonObject = {}) => handleRequest(method, params),
    imageResources: createReadingImageResourcesFixture({
      isOfflineImageChapterComplete: async () => false,
    }),
    downloads: {
      getDownloadCoordinator: () => ({
        jobs: () => jobs.slice(),
        books: () => (options.coordinatorBooks ? options.coordinatorBooks() : []),
        snapshot: () => ({
          books: options.coordinatorBooks ? options.coordinatorBooks() : [],
          jobs: jobs.slice(),
          restoring: false,
          error: '',
        }),
        subscribe: (cb: (snapshot: SharedDownloadCoordinatorSnapshot) => void) => {
          listener = cb;
          return () => {
            if (listener === cb) listener = undefined;
          };
        },
        operate: async () => {},
        reconcileReceipts: async () => {},
      }),
      getDownloadStorageGateway: () => ({
        completedBooks: async () => (options.completedBooks ? options.completedBooks() : []),
        summary: async () => ({}),
        readPolicy: async () => undefined,
        cleanup: async () => ({}),
        configurePolicy: async () => ({}),
      }),
    },
  };

  return {
    owner,
    statusCalls,
    emitJobs(nextJobs: SharedDownloadJob[], changedBook?: ShelfBook) {
      jobs = nextJobs.slice();
      listener?.({
        books: options.coordinatorBooks ? options.coordinatorBooks() : [],
        jobs: jobs.slice(),
        restoring: false,
        error: '',
        changedBook,
      });
    },
  };
}

function capturePaintSnapshots(presentation: InstanceType<typeof SharedDownloadPresentation>) {
  const snapshots: Array<ReturnType<() => typeof presentation.paint>> = [];
  let current = presentation.paint;
  snapshots.push(current);
  Object.defineProperty(presentation, 'paint', {
    configurable: true,
    enumerable: true,
    get() {
      return current;
    },
    set(next) {
      current = next;
      snapshots.push(next);
    },
  });
  return snapshots;
}

async function flushMicrotasks(rounds: number = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

test('replaying all hydration waves, progress ticks, title sorting, and chapter updates preserves 0 renderKey rotations', async () => {
  const books = Array.from({ length: 12 }, (_, index) =>
    makeShelfBook(index, {
      title: `Title ${String(11 - index).padStart(2, '0')}`,
      lastReadAt: 5000 - index * 10,
    }),
  );
  const gates = new Map<string, Deferred<JsonObject>>();
  for (const book of books) {
    gates.set(downloadKey(book.sourceId, book.bookId), deferred<JsonObject>());
  }
  const { owner, emitJobs } = createMockOwner({
    shelfBooks: () => books,
    onStatus: (sourceId, bookId) => gates.get(downloadKey(sourceId, bookId))!.promise,
  });

  const presentation = new SharedDownloadPresentation();
  const snapshots = capturePaintSnapshots(presentation);
  const identity = 'downloads-1';
  presentation.open(owner as never, identity, () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks();

  // Wave 1 (books 0..3), Wave 2 (books 4..7), Wave 3 (books 8..11)
  for (const batchStart of [0, 4, 8]) {
    for (let i = batchStart; i < batchStart + 4; i += 1) {
      const book = books[i];
      gates.get(downloadKey(book.sourceId, book.bookId))!.resolve(makeCacheStatusData(book.sourceId, book.bookId, {
        chapters: [
          { index: 0, title: `Ch 1 of ${book.bookId}`, url: `https://example.test/${book.bookId}/0`, state: 'completed', cachedBytes: 100 },
          { index: 1, title: `Ch 2 of ${book.bookId}`, url: `https://example.test/${book.bookId}/1`, state: 'missing', cachedBytes: 0 },
        ],
      }));
    }
    await flushMicrotasks();
  }

  // Active download progress ticks on row 0 and row 9
  const book0 = books[0];
  const book9 = books[9];
  const makeJob = (book: ShelfBook, processed: number, revision: number, status: SharedDownloadJob['status'] = 'downloading'): SharedDownloadJob => ({
    key: downloadKey(book.sourceId, book.bookId),
    sourceId: book.sourceId,
    bookId: book.bookId,
    book,
    status,
    requestedIndexes: [0, 1],
    retainedIndexes: [],
    pausedIndexes: [],
    completedChapters: processed,
    processedChapters: processed,
    totalChapters: 2,
    error: '',
    revision,
  });
  emitJobs([makeJob(book0, 0, 1), makeJob(book9, 0, 1)]);
  await flushMicrotasks();
  emitJobs([makeJob(book0, 1, 2), makeJob(book9, 1, 2)]);
  await flushMicrotasks();
  emitJobs([makeJob(book0, 2, 3, 'completed'), makeJob(book9, 2, 3, 'completed')]);
  await flushMicrotasks();

  // Replay EVERY captured paint snapshot + title sort toggle + detail chapter updates through real models & KeyedListRows
  const booksKeyed = new KeyedListRows<InstanceType<typeof DownloadBookRowModel>>();
  const bookModels = new Map<string, InstanceType<typeof DownloadBookRowModel>>();
  const chaptersKeyed = new KeyedListRows<InstanceType<typeof DownloadChapterRowModel>>();
  const chapterModels = new Map<string, InstanceType<typeof DownloadChapterRowModel>>();

  const initialRenderKeys = new Map<string, string>();
  const bookDiffOps: Array<{ type: string }> = [];
  let sawMultipleBookWaves = false;

  const syncBookSnapshot = (paint: (typeof snapshots)[number], sortTitle: boolean, detailKey: string) => {
    const jobMap = new Map(paint.jobs.map((job) => [job.key, job]));
    const sorted = sortDownloadBookViews(paint.rows.slice(), sortTitle);
    const activeKeys = new Set<string>();
    const models = sorted.map((row) => {
      activeKeys.add(row.key);
      const job = jobMap.get(row.key);
      const existing = bookModels.get(row.key);
      if (existing !== undefined) {
        existing.syncFrom(row, job);
        return existing;
      }
      const created = new DownloadBookRowModel(row, job);
      bookModels.set(row.key, created);
      return created;
    });
    for (const key of Array.from(bookModels.keys())) {
      if (!activeKeys.has(key)) bookModels.delete(key);
    }
    booksKeyed.sync(models, (row) => row.key, () => false, (_snap, ops) => {
      bookDiffOps.push(...ops);
    });
    for (const model of models) {
      const renderKey = booksKeyed.renderKey(model);
      const seen = initialRenderKeys.get(model.key);
      if (seen === undefined) {
        initialRenderKeys.set(model.key, renderKey);
      } else {
        assert.equal(renderKey, seen, `renderKey must never rotate for ${model.key}`);
      }
    }

    const detail = paint.rows.find((row) => row.key === detailKey);
    const chapters = detail?.chapters ?? [];
    const chapModels = chapters.map((chapter) => {
      const key = downloadChapterRowKey(identity, detailKey, chapter);
      const existing = chapterModels.get(key);
      if (existing !== undefined) {
        existing.syncFrom(chapter);
        return existing;
      }
      const created = new DownloadChapterRowModel(key, chapter);
      chapterModels.set(key, created);
      return created;
    });
    if (chapModels.length > 0) {
      chaptersKeyed.sync(chapModels, (row) => row.key, () => false, (_snap, ops) => {
        for (const op of ops) {
          assert.notEqual(op.type, 'change', 'chapter KeyedListRows must not emit CHANGE');
        }
      });
    }
  };

  const detailKey = downloadKey(book0.sourceId, book0.bookId);
  let readyWaveCounts = new Set<number>();
  for (const snap of snapshots) {
    if (snap.rows.length > 0) {
      readyWaveCounts.add(snap.rows.filter((row) => row.ready).length);
      syncBookSnapshot(snap, false, detailKey);
    }
  }
  if (readyWaveCounts.size >= 3) sawMultipleBookWaves = true;
  assert.equal(sawMultipleBookWaves, true, 'test must observe multiple hydration waves across 12 books');

  const row0Model = bookModels.get(downloadKey(book0.sourceId, book0.bookId))!;
  const row9Model = bookModels.get(downloadKey(book9.sourceId, book9.bookId))!;
  assert.equal(row0Model.ready, true);
  assert.equal(row0Model.savedCount, 1);
  assert.equal(row0Model.totalCount, 2);
  assert.equal(row0Model.jobStatus, 'completed');
  assert.equal(row0Model.jobProcessedChapters, 2);
  assert.equal(row9Model.ready, true);
  assert.equal(row9Model.jobStatus, 'completed');
  assert.equal(row9Model.jobProcessedChapters, 2);

  // Title sort replay & chapter in-place update
  const finalSnap = snapshots[snapshots.length - 1];
  syncBookSnapshot(finalSnap, true, detailKey);
  syncBookSnapshot(finalSnap, false, detailKey);

  // Simulate chapter 1 state updating in-place on detail view
  const detailBook = finalSnap.rows.find((row) => row.key === detailKey)!;
  const ch1Key = downloadChapterRowKey(identity, detailKey, detailBook.chapters[1]);
  const ch1Model = chapterModels.get(ch1Key)!;
  const ch1RenderKeyBefore = chaptersKeyed.renderKey(ch1Model);
  assert.equal(ch1Model.statusLabel, '未下载');
  assert.equal(ch1Model.readable, false);
  detailBook.chapters[1] = new DownloadChapter(1, 'Ch 2 of b0', detailBook.chapters[1].chapterId, true, 'completed', true);
  syncBookSnapshot(finalSnap, false, detailKey);
  assert.equal(chaptersKeyed.renderKey(ch1Model), ch1RenderKeyBefore);
  assert.equal(ch1Model.statusLabel, '已下载');
  assert.equal(ch1Model.readable, true);

  assert.equal(
    bookDiffOps.some((op) => op.type === 'change'),
    false,
    'Book KeyedListRows must emit zero CHANGE ops across hydration, progress ticks, and sorting',
  );
  assert.equal(initialRenderKeys.size, 12);

  presentation.dispose();
});

test('slow manga at queue head does not block subsequent fast books from hydrating and publishing', async () => {
  const books = [
    makeShelfBook(0, { contentKind: 'manga' }),
    makeShelfBook(1),
    makeShelfBook(2),
    makeShelfBook(3),
    makeShelfBook(4),
  ];
  const mangaGate = deferred<JsonObject>();
  const { owner } = createMockOwner({
    shelfBooks: () => books,
    onStatus: (sourceId, bookId) => {
      if (bookId === 'b0') return mangaGate.promise;
      return makeCacheStatusData(sourceId, bookId);
    },
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'downloads-slow-head', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);

  // Books 1..4 must already be hydrated & published while slow manga b0 is still pending
  assert.equal(presentation.paint.loading, true);
  assert.deepEqual(presentation.paint.hydratingKeys, [downloadKey('s1', 'b0')]);
  for (let i = 1; i <= 4; i += 1) {
    const row = presentation.paint.rows.find((item) => item.key === downloadKey('s1', `b${i}`));
    assert.equal(row?.ready, true, `b${i} must hydrate without waiting for slow b0`);
  }
  assert.equal(presentation.paint.rows.find((item) => item.key === downloadKey('s1', 'b0'))?.ready, false);

  mangaGate.resolve(makeCacheStatusData('s1', 'b0', {
    chapters: [{ index: 0, title: 'Ep 1', url: 'https://example.test/b0/0', state: 'missing', mangaManifestVersion: 'v1' }],
  }));
  await flushMicrotasks(20);

  assert.equal(presentation.paint.loading, false);
  assert.deepEqual(presentation.paint.hydratingKeys, []);
  assert.equal(presentation.paint.rows.find((item) => item.key === downloadKey('s1', 'b0'))?.ready, true);
  presentation.dispose();
});

test('empty library clears prior paint.rows and sets loading=false', async () => {
  let shelf = [makeShelfBook(0), makeShelfBook(1)];
  const { owner } = createMockOwner({
    shelfBooks: () => shelf,
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'downloads-empty', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  assert.equal(presentation.paint.rows.length, 2);

  shelf = [];
  await presentation.reload('downloads-empty');
  assert.deepEqual(presentation.paint.rows, []);
  assert.equal(presentation.paint.loading, false);
  assert.deepEqual(presentation.paint.hydratingKeys, []);
  assert.deepEqual(presentation.captureReturn(owner as never).rows, []);
  presentation.dispose();
});

test('latest ShelfBook metadata overwrites warm cache while preserving ready/chapters/kind until re-hydration finishes', async () => {
  let shelf = [
    makeShelfBook(0, {
      title: 'Old Title',
      author: 'Old Author',
      coverUrl: 'https://example.test/old.jpg',
      contentKind: undefined,
    }),
  ];
  let holdStatus: Deferred<JsonObject> | undefined;
  const { owner } = createMockOwner({
    shelfBooks: () => shelf,
    onStatus: (sourceId, bookId) => {
      if (holdStatus !== undefined) return holdStatus.promise;
      return makeCacheStatusData(sourceId, bookId, {
        chapters: [{ index: 0, title: 'Ep 1', url: 'https://example.test/b0/0', state: 'missing', mangaManifestVersion: 'm1' }],
      });
    },
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'downloads-warm-meta', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  assert.equal(presentation.paint.rows[0].ready, true);
  assert.equal(presentation.paint.rows[0].kind, 'manga');
  assert.equal(presentation.paint.rows[0].chapters.length, 1);

  shelf = [
    makeShelfBook(0, {
      title: 'Fresh Title',
      author: 'Fresh Author',
      coverUrl: 'https://example.test/fresh.jpg',
      contentKind: undefined,
    }),
  ];
  holdStatus = deferred<JsonObject>();
  const reloadPromise = presentation.reload('downloads-warm-meta');
  await flushMicrotasks(10);

  // Immediately after loadAll() publishes initial rows, metadata is fresh AND warm ready/chapters/kind are preserved
  assert.equal(presentation.paint.rows.length, 1);
  assert.equal(presentation.paint.rows[0].book.title, 'Fresh Title');
  assert.equal(presentation.paint.rows[0].book.author, 'Fresh Author');
  assert.equal(presentation.paint.rows[0].book.coverUrl, 'https://example.test/fresh.jpg');
  assert.equal(presentation.paint.rows[0].ready, true);
  assert.equal(presentation.paint.rows[0].kind, 'manga');
  assert.equal(presentation.paint.rows[0].chapters.length, 1);

  holdStatus.resolve(makeCacheStatusData('s1', 'b0', {
    chapters: [
      { index: 0, title: 'Ep 1', url: 'https://example.test/b0/0', state: 'missing', mangaManifestVersion: 'm1' },
      { index: 1, title: 'Ep 2', url: 'https://example.test/b0/1', state: 'missing', mangaManifestVersion: 'm2' },
    ],
  }));
  await reloadPromise;
  assert.equal(presentation.paint.rows[0].chapters.length, 2);
  presentation.dispose();
});

test('concurrent refreshBook and subscribe-added book are preserved and protected by qualificationSeq', async () => {
  const b0 = makeShelfBook(0);
  const b1 = makeShelfBook(1);
  const b2 = makeShelfBook(2);
  const b0Gate = deferred<JsonObject>();
  const b1Gate = deferred<JsonObject>();
  const b0RefreshGate = deferred<JsonObject>();
  let b0Calls = 0;

  const { owner, emitJobs } = createMockOwner({
    shelfBooks: () => [b0, b1],
    onStatus: (sourceId, bookId) => {
      if (bookId === 'b0') {
        b0Calls += 1;
        return b0Calls === 1 ? b0Gate.promise : b0RefreshGate.promise;
      }
      if (bookId === 'b1') return b1Gate.promise;
      return makeCacheStatusData(sourceId, bookId);
    },
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'downloads-concurrency', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(10);

  // Subscribe adds brand new b2 while reload() is in-flight for b0 & b1
  emitJobs([{
    key: downloadKey(b2.sourceId, b2.bookId),
    sourceId: b2.sourceId,
    bookId: b2.bookId,
    book: b2,
    status: 'downloading',
    requestedIndexes: [0],
    retainedIndexes: [],
    pausedIndexes: [],
    completedChapters: 0,
    processedChapters: 0,
    totalChapters: 2,
    error: '',
    revision: 1,
  }]);
  await flushMicrotasks(10);
  assert.ok(presentation.paint.rows.some((row) => row.key === downloadKey('s1', 'b2')), 'b2 added by subscribe');

  // Start newer refreshBook for b0 (gets higher qualificationSeq) and finish it BEFORE slow reload b0
  const refreshPromise = presentation.refreshBook('downloads-concurrency', b0);
  b0RefreshGate.resolve(makeCacheStatusData('s1', 'b0', {
    chapters: [
      { index: 0, title: 'New 0', url: 'https://example.test/b0/0', state: 'completed', cachedBytes: 10 },
      { index: 1, title: 'New 1', url: 'https://example.test/b0/1', state: 'completed', cachedBytes: 10 },
      { index: 2, title: 'New 2', url: 'https://example.test/b0/2', state: 'completed', cachedBytes: 10 },
    ],
  }));
  await refreshPromise;
  assert.equal(presentation.paint.rows.find((row) => row.key === downloadKey('s1', 'b0'))?.chapters.length, 3);

  // Now stale reload b0 resolves with only 1 chapter -> must be ignored by qualificationSeq guard, and b2 must remain!
  b0Gate.resolve(makeCacheStatusData('s1', 'b0', {
    chapters: [{ index: 0, title: 'Stale 0', url: 'https://example.test/b0/0', state: 'missing', cachedBytes: 0 }],
  }));
  b1Gate.resolve(makeCacheStatusData('s1', 'b1'));
  await flushMicrotasks(20);

  const b0Final = presentation.paint.rows.find((row) => row.key === downloadKey('s1', 'b0'));
  assert.equal(b0Final?.chapters.length, 3, 'stale reload result must not overwrite newer refreshBook result');
  assert.ok(presentation.paint.rows.some((row) => row.key === downloadKey('s1', 'b2')), 'subscribe-added b2 must survive reload');
  presentation.dispose();
});

test('flushRegisteredLibraryCaches clears savedRows and savedOwner to prevent cross-library warm cache leaks', async () => {
  const scope = new ReaderLibraryActivationScope();
  const { owner } = createMockOwner({
    shelfBooks: () => [makeShelfBook(0)],
    activationScope: scope,
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'downloads-lib-a', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  assert.equal(presentation.captureReturn(owner as never).rows.length, 1);

  const capturedBeforeSwitch = presentation.captureReturn(owner as never);
  scope.rotate();
  flushRegisteredLibraryCaches(undefined, owner);

  assert.deepEqual(presentation.captureReturn(owner as never).rows, []);
  presentation.restoreReturn(owner as never, capturedBeforeSwitch);
  assert.deepEqual(presentation.captureReturn(owner as never).rows, [], 'stale return snapshot must be rejected after membershipRevision bump');

  presentation.open(owner as never, 'downloads-lib-b', () => true, { kind: 'resume', detailKey: '' }, undefined, () => {});
  assert.deepEqual(presentation.paint.rows, [], 'resuming after library flush must not leak prior library rows');
  assert.equal(presentation.paint.loading, true);
  await flushMicrotasks(20);

  presentation.dispose();
  flushRegisteredLibraryCaches(undefined, owner);
});

test('detailKey hydrates first and tocAvailable=false clears hydratingKeys without spinning forever', async () => {
  const books = Array.from({ length: 6 }, (_, index) => makeShelfBook(index));
  const detailBook = books[5];
  const detailKey = downloadKey(detailBook.sourceId, detailBook.bookId);
  const gates = new Map<string, Deferred<JsonObject>>();
  for (const book of books) {
    gates.set(downloadKey(book.sourceId, book.bookId), deferred<JsonObject>());
  }
  const { owner, statusCalls } = createMockOwner({
    shelfBooks: () => books,
    onStatus: (sourceId, bookId) => gates.get(downloadKey(sourceId, bookId))!.promise,
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'downloads-detail-first', () => true, { kind: 'fresh', detailKey }, undefined, () => {});
  await flushMicrotasks(10);

  assert.equal(statusCalls[0], detailKey, 'detailKey must be dispatched first in hydration queue');
  assert.equal(presentation.paint.hydratingKeys.includes(detailKey), true);

  // Settle detailKey with tocAvailable=false (ready=false, chapters=[])
  gates.get(detailKey)!.resolve(makeCacheStatusData(detailBook.sourceId, detailBook.bookId, {
    tocAvailable: false,
    chapters: [],
  }));
  await flushMicrotasks(10);

  const settledDetail = presentation.paint.rows.find((row) => row.key === detailKey)!;
  assert.equal(settledDetail.ready, false);
  assert.equal(settledDetail.chapters.length, 0);
  assert.equal(presentation.paint.hydratingKeys.includes(detailKey), false,
    'hydratingKeys must clear immediately when detailKey settles even if ready=false');

  for (let i = 0; i < 5; i += 1) {
    gates.get(downloadKey('s1', `b${i}`))!.resolve(makeCacheStatusData('s1', `b${i}`));
  }
  await flushMicrotasks(20);
  assert.deepEqual(presentation.paint.hydratingKeys, []);
  presentation.dispose();
});

test('downloadBookRowHasTrack and canSelectDownloadBook enforce track/selection rules for online vs local/audio', () => {
  assert.equal(DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP, 3.5);
  assert.equal(downloadBookRowHasTrack('s1', 'text'), true);
  assert.equal(downloadBookRowHasTrack('s1', 'manga'), true);
  assert.equal(downloadBookRowHasTrack('local', 'text'), false);
  assert.equal(downloadBookRowHasTrack('s1', 'audio'), false);

  assert.equal(canSelectDownloadBook(new DownloadBookView(makeShelfBook(0, { sourceId: 's1', contentKind: 'text' }))), true);
  assert.equal(canSelectDownloadBook(new DownloadBookView(makeShelfBook(1, { sourceId: 's1', contentKind: 'manga' }))), true);
  assert.equal(canSelectDownloadBook(new DownloadBookView(makeShelfBook(2, { sourceId: 'local', contentKind: 'text' }))), false);
  assert.equal(canSelectDownloadBook(new DownloadBookView(makeShelfBook(3, { sourceId: 's1', contentKind: 'audio' }))), false);
});
