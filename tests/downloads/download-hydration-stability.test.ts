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
  dispatchFrozenChapterAction,
  freezeDownloadRangeDialog,
  openFrozenChapterMenu,
  resolveFrozenChapterCapabilities,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadChapterSelection.ts');
const {
  SharedDownloadPresentation,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const readingDownloadServices = createReadingDownloadServices();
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
  onShelfList?: () => Promise<ShelfBook[]> | ShelfBook[];
  coordinatorBooks?: () => ShelfBook[];
  sourceSummaries?: (params: JsonObject) => JsonObject[];
  completedBooks?: () => Promise<Array<{ sourceId: string; bookId: string }>>;
  onStatus?: (sourceId: string, bookId: string) => Promise<JsonObject> | JsonObject;
  onRequest?: (method: string, params: JsonObject) => Promise<ReaderCoreResultEvent>;
  activationScope?: InstanceType<typeof ReaderLibraryActivationScope>;
}

function createMockOwner(options: MockOwnerOptions = {}) {
  let jobs: SharedDownloadJob[] = [];
  let listener: ((snapshot: SharedDownloadCoordinatorSnapshot) => void) | undefined;
  const statusCalls: string[] = [];
  const shelfListCalls: number[] = [];

  const handleRequest = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    if (options.onRequest) return options.onRequest(method, params);
    if (method === 'source.list' && options.sourceSummaries) {
      assert.equal(params.includeBookSource, false);
      const sources = options.sourceSummaries(params);
      return { type: 'result', protocolVersion: 1, requestId: 4, data: { sources, total: sources.length } };
    }
    if (method === 'bookshelf.get') {
      const book = options.shelfBooks?.().find(item => item.sourceId === params.sourceId && item.bookId === params.bookId);
      return { type: 'result', protocolVersion: 1, requestId: 3, data: { book: (book as JsonObject | undefined) ?? null } };
    }
    if (method === 'bookshelf.list') {
      shelfListCalls.push(Date.now());
      const books = options.onShelfList ? await options.onShelfList() : (options.shelfBooks ? options.shelfBooks() : []);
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
    readingDownloadServices: () => readingDownloadServices,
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
    shelfListCalls,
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

test('HIGH-1a: retire -> open(fresh/readerRequest) keeps warm ready/chapters/kind with fresh metadata and transient loadAll error keeps savedRows', async () => {
  let shelf = [
    makeShelfBook(0, {
      title: 'Old Title',
      author: 'Old Author',
      coverUrl: 'https://example.test/old.jpg',
      contentKind: undefined,
    }),
  ];
  let shelfGate: Deferred<ShelfBook[]> | undefined;
  let statusGate: Deferred<JsonObject> | undefined;
  let failShelf = false;

  const { owner } = createMockOwner({
    onShelfList: async () => {
      if (failShelf) throw new Error('TRANSIENT_SHELF_FAIL');
      if (shelfGate !== undefined) return shelfGate.promise;
      return shelf;
    },
    onStatus: (sourceId, bookId) => {
      if (statusGate !== undefined) return statusGate.promise;
      return makeCacheStatusData(sourceId, bookId, {
        chapters: [{ index: 0, title: 'Ep 1', url: 'https://example.test/b0/0', state: 'missing', mangaManifestVersion: 'm1' }],
      });
    },
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'open-1', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  assert.equal(presentation.paint.rows[0].ready, true);
  assert.equal(presentation.paint.rows[0].kind, 'manga');

  // retire -> open('fresh') retains warm ready/chapters/kind while updating metadata
  presentation.retire();
  shelf = [
    makeShelfBook(0, {
      title: 'Fresh Title',
      author: 'Fresh Author',
      coverUrl: 'https://example.test/fresh.jpg',
      contentKind: undefined,
    }),
  ];
  statusGate = deferred<JsonObject>();
  presentation.open(owner as never, 'open-2', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(15);

  assert.equal(presentation.paint.rows.length, 1);
  assert.equal(presentation.paint.rows[0].book.title, 'Fresh Title');
  assert.equal(presentation.paint.rows[0].book.author, 'Fresh Author');
  assert.equal(presentation.paint.rows[0].book.coverUrl, 'https://example.test/fresh.jpg');
  assert.equal(presentation.paint.rows[0].ready, true);
  assert.equal(presentation.paint.rows[0].kind, 'manga');
  assert.equal(presentation.paint.rows[0].chapters.length, 1);
  statusGate.resolve(makeCacheStatusData('s1', 'b0', {
    chapters: [{ index: 0, title: 'Ep 1', url: 'https://example.test/b0/0', state: 'missing', mangaManifestVersion: 'm1' }],
  }));
  await flushMicrotasks(15);

  // retire -> open('readerRequest') also retains warm cache with fresh metadata
  presentation.retire();
  shelf = [makeShelfBook(0, { title: 'ReaderRequest Title', contentKind: undefined })];
  statusGate = deferred<JsonObject>();
  presentation.open(owner as never, 'open-3', () => true, { kind: 'readerRequest', detailKey: downloadKey('s1', 'b0') }, undefined, () => {});
  await flushMicrotasks(15);
  assert.equal(presentation.paint.rows[0].book.title, 'ReaderRequest Title');
  assert.equal(presentation.paint.rows[0].ready, true);
  assert.equal(presentation.paint.rows[0].kind, 'manga');
  statusGate.resolve(makeCacheStatusData('s1', 'b0', {
    chapters: [{ index: 0, title: 'Ep 1', url: 'https://example.test/b0/0', state: 'missing', mangaManifestVersion: 'm1' }],
  }));
  await flushMicrotasks(15);

  // Transient loadAll() error on open('fresh') must NOT wipe prior savedRows
  statusGate = undefined;
  failShelf = true;
  presentation.open(owner as never, 'open-4', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  assert.equal(presentation.paint.loading, false);
  assert.ok(presentation.paint.error.length > 0);
  assert.equal(presentation.captureReturn(owner as never).rows.length, 1, 'transient loadAll error must not wipe savedRows');

  // Even during Phase-A while loadAll() is still pending, savedRows stays intact
  failShelf = false;
  shelfGate = deferred<ShelfBook[]>();
  presentation.open(owner as never, 'open-5', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(10);
  assert.equal(presentation.captureReturn(owner as never).rows.length, 1, 'Phase-A publishPaintOnly must not wipe savedRows');
  shelfGate.resolve(shelf);
  await flushMicrotasks(20);
  presentation.dispose();
});

test('HIGH-1b: switching from ownerA to ownerB leaks zero warm rows and dispose -> restoreReturn restores validState', async () => {
  const { owner: ownerA } = createMockOwner({
    shelfBooks: () => [makeShelfBook(0, { title: 'Owner A Book', contentKind: undefined })],
    onStatus: (sourceId, bookId) => makeCacheStatusData(sourceId, bookId, {
      chapters: [{ index: 0, title: 'A Ep 1', url: 'https://example.test/b0/0', state: 'missing', mangaManifestVersion: 'a1' }],
    }),
  });
  const ownerBShelfGate = deferred<ShelfBook[]>();
  const ownerBStatusGate = deferred<JsonObject>();
  const { owner: ownerB } = createMockOwner({
    onShelfList: () => ownerBShelfGate.promise,
    onStatus: () => ownerBStatusGate.promise,
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(ownerA as never, 'open-a', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  const savedFromA = presentation.captureReturn(ownerA as never);
  assert.equal(savedFromA.rows.length, 1);
  assert.equal(savedFromA.rows[0].ready, true);

  // Switch directly to ownerB with open('fresh')
  presentation.open(ownerB as never, 'open-b', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  assert.deepEqual(presentation.captureReturn(ownerB as never).rows, [], 'ownerB must not inherit ownerA savedRows');
  ownerBShelfGate.resolve([makeShelfBook(0, { title: 'Owner B Book', contentKind: 'text' })]);
  await flushMicrotasks(15);

  assert.equal(presentation.paint.rows.length, 1);
  assert.equal(presentation.paint.rows[0].book.title, 'Owner B Book');
  assert.equal(presentation.paint.rows[0].ready, false, 'ownerB same-key row must not warm-backfill from ownerA');
  assert.equal(presentation.paint.rows[0].chapters.length, 0);

  ownerBStatusGate.resolve(makeCacheStatusData('s1', 'b0'));
  await flushMicrotasks(15);

  // dispose() -> restoreReturn(ownerA, validState) must restore ownerA savedRows
  presentation.dispose();
  assert.deepEqual(presentation.captureReturn(ownerA as never).rows, []);
  presentation.restoreReturn(ownerA as never, savedFromA);
  const restored = presentation.captureReturn(ownerA as never);
  assert.equal(restored.rows.length, 1, 'restoreReturn after dispose must restore valid savedRows');
  assert.equal(restored.rows[0].book.title, 'Owner A Book');
  presentation.dispose();
});

test('HIGH-1c: holdForRestore + flushRegisteredLibraryCaches clears mounted state without auto-reload and fences in-flight callbacks', async () => {
  const scope = new ReaderLibraryActivationScope();
  let shelf = [makeShelfBook(0), makeShelfBook(1)];
  let reloadGate: Deferred<JsonObject> | undefined;
  let refreshGate: Deferred<JsonObject> | undefined;
  const { owner, shelfListCalls, emitJobs } = createMockOwner({
    shelfBooks: () => shelf,
    activationScope: scope,
    onStatus: (_sourceId, bookId) => {
      if (bookId === 'b0' && reloadGate !== undefined) return reloadGate.promise;
      if (bookId === 'b1' && refreshGate !== undefined) return refreshGate.promise;
      return makeCacheStatusData('s1', bookId);
    },
  });

  const presentation = new SharedDownloadPresentation();
  reloadGate = deferred<JsonObject>();
  presentation.open(owner as never, 'mounted-id', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(10);
  const shelfCallsBeforeReset = shelfListCalls.length;

  refreshGate = deferred<JsonObject>();
  const staleRefresh = presentation.refreshBook('mounted-id', shelf[1]);
  assert.equal(presentation.paint.hydratingKeys.includes(downloadKey('s1', 'b1')), true);

  // Simulate library replacement holdForRestore + cache flush while mounted with in-flight reload & refreshBook
  const release = scope.holdForRestore()!;
  assert.ok(release);
  flushRegisteredLibraryCaches(undefined, owner);

  assert.deepEqual(presentation.paint.rows, []);
  assert.deepEqual(presentation.paint.jobs, []);
  assert.equal(presentation.paint.loading, false);
  assert.equal(presentation.paint.error, '');
  assert.deepEqual(presentation.paint.hydratingKeys, []);
  assert.equal(shelfListCalls.length, shelfCallsBeforeReset, 'resetActivationCache must not auto-trigger reload()');

  // Coordinator emit during holdForRestore / after resetActivationCache must NOT repopulate paint.jobs
  emitJobs([{
    key: downloadKey('s1', 'b0'),
    sourceId: 's1',
    bookId: 'b0',
    book: shelf[0],
    status: 'downloading',
    requestedIndexes: [0],
    retainedIndexes: [],
    pausedIndexes: [],
    completedChapters: 0,
    processedChapters: 0,
    totalChapters: 1,
    error: '',
    revision: 99,
  }]);
  assert.deepEqual(presentation.paint.jobs, [], 'subscribe emit after activation reset must be ignored');

  // Settle stale in-flight callbacks while retired/reset -> must NOT pollute paint or refreshingCounts
  reloadGate.resolve(makeCacheStatusData('s1', 'b0'));
  refreshGate.resolve(makeCacheStatusData('s1', 'b1'));
  await staleRefresh;
  await flushMicrotasks(15);
  assert.deepEqual(presentation.paint.rows, []);
  assert.deepEqual(presentation.paint.hydratingKeys, []);

  // Complete library replacement and trigger reload on the same opening
  release(true);
  shelf = [makeShelfBook(2)];
  reloadGate = undefined;
  refreshGate = undefined;
  await presentation.reload('mounted-id');
  assert.equal(presentation.paint.rows.length, 1);
  assert.equal(presentation.paint.rows[0].key, downloadKey('s1', 'b2'));

  // Second reset on the same opening must still work (reload re-bound savedOwner reset)
  flushRegisteredLibraryCaches(undefined, owner);
  assert.deepEqual(presentation.paint.rows, []);
  assert.deepEqual(presentation.captureReturn(owner as never).rows, []);
  presentation.dispose();
});

test('HIGH-2: stale Opening 1 scheduleBookRefresh does not clear Opening 2 lock or steal queued refresh', async () => {
  const b0 = makeShelfBook(0);
  const key0 = downloadKey(b0.sourceId, b0.bookId);
  let statusCall = 0;
  const open1RefreshGate = deferred<JsonObject>();
  const open2FirstGate = deferred<JsonObject>();
  const open2QueuedGate = deferred<JsonObject>();

  const { owner, emitJobs } = createMockOwner({
    shelfBooks: () => [b0],
    onStatus: (sourceId, bookId) => {
      statusCall += 1;
      if (statusCall === 2) return open1RefreshGate.promise;
      if (statusCall === 4) return open2FirstGate.promise;
      if (statusCall === 5) return open2QueuedGate.promise;
      return makeCacheStatusData(sourceId, bookId);
    },
  });

  const makeChangedJob = (rev: number): SharedDownloadJob => ({
    key: key0,
    sourceId: b0.sourceId,
    bookId: b0.bookId,
    book: b0,
    status: 'downloading',
    requestedIndexes: [0],
    retainedIndexes: [],
    pausedIndexes: [],
    completedChapters: rev,
    processedChapters: rev,
    totalChapters: 3,
    error: '',
    revision: rev,
  });

  const presentation = new SharedDownloadPresentation();
  let currentId = 'open-1';
  presentation.open(owner as never, 'open-1', () => currentId === 'open-1', { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(15); // statusCall 1 (reload)

  // Opening 1 triggers slow scheduleBookRefresh via subscribe
  emitJobs([makeChangedJob(1)], b0); // statusCall 2 (open1RefreshGate)
  await flushMicrotasks(5);

  // Switch to Opening 2 while Opening 1's scheduleBookRefresh is still pending
  currentId = 'open-2';
  presentation.open(owner as never, 'open-2', () => currentId === 'open-2', { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(15); // statusCall 3 (reload)

  // Opening 2 gets in-flight + queued scheduleBookRefresh on the SAME key
  emitJobs([makeChangedJob(2)], b0); // statusCall 4 (open2FirstGate)
  await flushMicrotasks(5);
  emitJobs([makeChangedJob(3)], b0); // queued in Opening 2's bookRefreshQueued!
  await flushMicrotasks(5);

  // Now settle Opening 1's stale refresh -> must NOT clear Opening 2's lock or drop Opening 2's queued refresh
  open1RefreshGate.resolve(makeCacheStatusData(b0.sourceId, b0.bookId, {
    chapters: [{ index: 0, title: 'Open1 Stale', url: 'https://example.test/b0/0', state: 'missing', cachedBytes: 0 }],
  }));
  await flushMicrotasks(15);

  // Trigger another emit on Opening 2 while open2FirstGate is STILL in-flight: must queue, NOT start parallel call #6
  emitJobs([makeChangedJob(4)], b0);
  await flushMicrotasks(5);
  assert.equal(statusCall, 4, 'Opening 1 finally must not have cleared Opening 2 bookRefreshInFlight lock');

  open2FirstGate.resolve(makeCacheStatusData(b0.sourceId, b0.bookId, {
    chapters: [{ index: 0, title: 'Open2 First', url: 'https://example.test/b0/0', state: 'completed', cachedBytes: 10 }],
  }));
  await flushMicrotasks(15);
  assert.equal(statusCall, 5, 'Opening 2 queued refresh must run after Opening 2 first refresh finishes');

  open2QueuedGate.resolve(makeCacheStatusData(b0.sourceId, b0.bookId, {
    chapters: [
      { index: 0, title: 'Open2 Queued 0', url: 'https://example.test/b0/0', state: 'completed', cachedBytes: 10 },
      { index: 1, title: 'Open2 Queued 1', url: 'https://example.test/b0/1', state: 'completed', cachedBytes: 10 },
    ],
  }));
  await flushMicrotasks(20);
  assert.equal(presentation.paint.rows[0].chapters.length, 2);
  presentation.dispose();
});

test('MEDIUM-1: <=4 books and 6-book tail batch publish all fast books without waiting on slow manga', async () => {
  // Case A: <= 4 books (1 slow manga + 3 fast text books)
  const fourBooks = [
    makeShelfBook(0, { contentKind: 'manga' }),
    makeShelfBook(1),
    makeShelfBook(2),
    makeShelfBook(3),
  ];
  const mangaGateA = deferred<JsonObject>();
  const { owner: ownerA } = createMockOwner({
    shelfBooks: () => fourBooks,
    onStatus: (sourceId, bookId) => (bookId === 'b0' ? mangaGateA.promise : makeCacheStatusData(sourceId, bookId)),
  });
  const presA = new SharedDownloadPresentation();
  presA.open(ownerA as never, 'm1-four', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);

  assert.equal(presA.paint.loading, true);
  assert.deepEqual(presA.paint.hydratingKeys, [downloadKey('s1', 'b0')]);
  for (let i = 1; i <= 3; i += 1) {
    assert.equal(presA.paint.rows.find((r) => r.key === downloadKey('s1', `b${i}`))?.ready, true, `b${i} must publish immediately`);
  }
  mangaGateA.resolve(makeCacheStatusData('s1', 'b0'));
  await flushMicrotasks(20);
  assert.equal(presA.paint.loading, false);
  presA.dispose();

  // Case B: 6 books tail batch (1 slow manga + 5 fast text books -> 5th fast book is tail < 4)
  const sixBooks = Array.from({ length: 6 }, (_, i) => makeShelfBook(i, i === 0 ? { contentKind: 'manga' } : {}));
  const mangaGateB = deferred<JsonObject>();
  const { owner: ownerB } = createMockOwner({
    shelfBooks: () => sixBooks,
    onStatus: (sourceId, bookId) => (bookId === 'b0' ? mangaGateB.promise : makeCacheStatusData(sourceId, bookId)),
  });
  const presB = new SharedDownloadPresentation();
  presB.open(ownerB as never, 'm1-six', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(25);

  assert.equal(presB.paint.loading, true);
  assert.deepEqual(presB.paint.hydratingKeys, [downloadKey('s1', 'b0')]);
  for (let i = 1; i <= 5; i += 1) {
    assert.equal(presB.paint.rows.find((r) => r.key === downloadKey('s1', `b${i}`))?.ready, true, `b${i} tail fast book must publish immediately`);
  }
  mangaGateB.resolve(makeCacheStatusData('s1', 'b0'));
  await flushMicrotasks(20);
  assert.equal(presB.paint.loading, false);
  presB.dispose();
});

test('MEDIUM-2: non-shelf download admitted while awaiting completedBooks keeps real title over fallback', async () => {
  const coordinatorList: ShelfBook[] = [];
  const completedGate = deferred<Array<{ sourceId: string; bookId: string }>>();
  const { owner } = createMockOwner({
    shelfBooks: () => [],
    coordinatorBooks: () => coordinatorList,
    completedBooks: () => completedGate.promise,
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'm2-completed', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(10);

  // Admitted during await completedBooks()
  coordinatorList.push(makeShelfBook(7, { title: 'Live Non-Shelf Title', author: 'Live Author' }));
  completedGate.resolve([{ sourceId: 's1', bookId: 'b7' }]);
  await flushMicrotasks(20);

  assert.equal(presentation.paint.rows.length, 1);
  assert.equal(presentation.paint.rows[0].book.title, 'Live Non-Shelf Title');
  assert.equal(presentation.paint.rows[0].book.author, 'Live Author');
  presentation.dispose();
});

test('MEDIUM-3: detail view Phase-A includes detailKey in hydratingKeys while loadAll is pending', async () => {
  const detailKey = downloadKey('s1', 'b0');
  const shelfGate = deferred<ShelfBook[]>();
  const { owner } = createMockOwner({
    onShelfList: () => shelfGate.promise,
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'm3-phase-a', () => true, { kind: 'fresh', detailKey }, undefined, () => {});
  await flushMicrotasks(5);

  assert.equal(presentation.paint.loading, true);
  assert.equal(presentation.paint.hydratingKeys.includes(detailKey), true,
    'detailKey must be in hydratingKeys during Phase-A before loadAll resolves');

  shelfGate.resolve([makeShelfBook(0)]);
  await flushMicrotasks(20);
  assert.equal(presentation.paint.hydratingKeys.includes(detailKey), false);
  presentation.dispose();
});

test('P1-D #14a: warm fresh reopen reuses savedRows immediately (loading=false, progress preserved) with confirmed=false gating delete and download', async () => {
  const books = [makeShelfBook(0), makeShelfBook(1)];
  let operatedCalls = 0;
  let shelfGate: Deferred<ShelfBook[]> | undefined;
  let statusGate: Deferred<JsonObject> | undefined;
  const { owner } = createMockOwner({
    onShelfList: async () => (shelfGate ? shelfGate.promise : books),
    onStatus: (sourceId, bookId) => {
      if (statusGate !== undefined) return statusGate.promise;
      return makeCacheStatusData(sourceId, bookId, {
        chapters: [
          { index: 0, title: 'Ch 1', url: `https://example.test/${bookId}/0`, state: 'completed', cachedBytes: 120 },
          { index: 1, title: 'Ch 2', url: `https://example.test/${bookId}/1`, state: 'missing', cachedBytes: 0 },
        ],
      });
    },
  });
  const baseCoordinator = owner.downloads.getDownloadCoordinator();
  owner.downloads.getDownloadCoordinator = () => ({
    ...baseCoordinator,
    operate: async () => {
      operatedCalls += 1;
    },
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'warm-1', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  assert.equal(presentation.paint.rows.length, 2);
  assert.equal(presentation.paint.rows[0].saved(), 1);
  assert.equal(presentation.paint.rows[0].confirmed, true);

  // Reopen with kind='fresh' on same owner & same library while loadAll is pending
  shelfGate = deferred<ShelfBook[]>();
  statusGate = deferred<JsonObject>();
  const snapshots = capturePaintSnapshots(presentation);
  presentation.open(owner as never, 'warm-2', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});

  // First paint and subsequent Phase-A paint must NEVER drop to loading=true & rows=[] or 0 saved chapters
  assert.equal(presentation.paint.loading, false, 'warm fresh reopen must not flash loading=true');
  assert.equal(presentation.paint.rows.length, 2, 'warm fresh reopen must reuse savedRows immediately');
  assert.equal(presentation.paint.rows[0].saved(), 1, 'warm fresh reopen must preserve real saved progress');
  assert.equal(presentation.paint.rows[0].confirmed, false, 'reused warm rows must stay confirmed=false until re-verified');
  assert.equal(
    snapshots.some((s) => s.loading && s.rows.length === 0),
    false,
    'warm fresh reopen must never emit an empty loading=true snapshot',
  );

  // Unconfirmed warm rows must block BOTH delete and download authorization
  const cachedRow = presentation.paint.rows[0];
  const feedbacks: string[] = [];
  await presentation.operate('warm-2', 'delete', [cachedRow], undefined, (msg) => feedbacks.push(msg));
  await presentation.operate('warm-2', 'download', [cachedRow], undefined, (msg) => feedbacks.push(msg));
  assert.equal(operatedCalls, 0, 'unconfirmed warm rows must never authorize delete or download');
  assert.equal(feedbacks.length, 2);

  const policyDownload = dispatchFrozenChapterAction(
    { sheet: 'actions', targetBook: cachedRow.key, selected: [], deleteIdentity: '' },
    'warm-2',
    presentation.paint.rows,
    [],
    'download',
    [cachedRow],
  );
  assert.equal(policyDownload.accepted, false, 'dispatchFrozenChapterAction must reject unconfirmed download');
  assert.equal(policyDownload.stale, true);

  // While rows are unconfirmed, live job controls (pause/resume/cancel) remain permitted when a job exists
  const activeJob: SharedDownloadJob = {
    key: cachedRow.key,
    sourceId: cachedRow.book.sourceId,
    bookId: cachedRow.book.bookId,
    book: cachedRow.book,
    status: 'downloading',
    requestedIndexes: [1],
    retainedIndexes: [0],
    pausedIndexes: [],
    completedChapters: 0,
    processedChapters: 0,
    totalChapters: 1,
    error: '',
    revision: 1,
  };
  const pausedJob: SharedDownloadJob = { ...activeJob, status: 'paused', pausedIndexes: [1] };
  const unconfirmedCaps = resolveFrozenChapterCapabilities(
    { sheet: 'actions', targetBook: cachedRow.key, selected: [], deleteIdentity: '' },
    'warm-2',
    presentation.paint.rows,
    [activeJob],
    [cachedRow],
  );
  assert.equal(unconfirmedCaps.canPause, true);
  assert.equal(unconfirmedCaps.canCancel, true);
  assert.equal(unconfirmedCaps.canDownload, false);
  assert.equal(unconfirmedCaps.canDelete, false);
  assert.equal(
    dispatchFrozenChapterAction(
      { sheet: 'actions', targetBook: cachedRow.key, selected: [], deleteIdentity: '' },
      'warm-2',
      presentation.paint.rows,
      [activeJob],
      'pause',
      [cachedRow],
    ).accepted,
    true,
  );
  assert.equal(
    dispatchFrozenChapterAction(
      { sheet: 'actions', targetBook: cachedRow.key, selected: [], deleteIdentity: '' },
      'warm-2',
      presentation.paint.rows,
      [pausedJob],
      'resume',
      [cachedRow],
    ).accepted,
    true,
  );
  assert.equal(
    dispatchFrozenChapterAction(
      { sheet: 'actions', targetBook: cachedRow.key, selected: [], deleteIdentity: '' },
      'warm-2',
      presentation.paint.rows,
      [activeJob],
      'cancel',
      [cachedRow],
    ).accepted,
    true,
  );

  shelfGate.resolve(books);
  statusGate.resolve(makeCacheStatusData('s1', 'b0'));
  await flushMicrotasks(20);
  assert.equal(presentation.paint.rows[0].confirmed, true);
  presentation.dispose();
});

test('P1-D #14b: cold open uses seedBooks immediately, loads shelf and completedBooks in parallel with foreground priority, and preserves prior progress on transient status error', async () => {
  const books = [makeShelfBook(0), makeShelfBook(1)];
  const shelfGate = deferred<ShelfBook[]>();
  const completedGate = deferred<Array<{ sourceId: string; bookId: string }>>();
  let completedStarted = false;
  let shelfPriority: string | undefined;
  let failB0Status = false;

  const { owner } = createMockOwner({
    onShelfList: () => shelfGate.promise,
    completedBooks: () => {
      completedStarted = true;
      return completedGate.promise;
    },
    onStatus: (sourceId, bookId) => {
      if (bookId === 'b0' && failB0Status) {
        return Promise.reject(new Error('TRANSIENT_STATUS_ERR'));
      }
      return makeCacheStatusData(sourceId, bookId, {
        chapters: [
          { index: 0, title: 'Ch 1', url: `https://example.test/${bookId}/0`, state: 'completed', cachedBytes: 100 },
          { index: 1, title: 'Ch 2', url: `https://example.test/${bookId}/1`, state: 'missing', cachedBytes: 0 },
        ],
      });
    },
  });
  const origBookAcq = owner.bookAcquisitions;
  owner.bookAcquisitions = () => ({
    request: (method: string, params: JsonObject = {}, _opts?: unknown, priority?: string) => {
      if (method === 'bookshelf.list') shelfPriority = priority;
      return origBookAcq().request(method, params);
    },
  });
  const origRequest = owner.request;
  owner.request = (method: string, params: JsonObject = {}) => {
    if (method === 'bookshelf.list' && shelfPriority === undefined) shelfPriority = 'foreground';
    return origRequest(method, params);
  };

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'cold-1', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {}, books);

  // Immediately after cold open with seedBooks, rows are visible with loading=false and confirmed=false
  assert.equal(presentation.paint.loading, false, 'cold open with seedBooks must not show empty loading spinner');
  assert.equal(presentation.paint.rows.length, 2);
  assert.equal(presentation.paint.rows[0].confirmed, false);

  await flushMicrotasks(5);
  assert.equal(completedStarted, true, 'completedBooks() must start in parallel without waiting for loadAll()');
  assert.notEqual(shelfPriority, 'background', 'interactive downloads loadAll must not queue as background');

  shelfGate.resolve(books);
  completedGate.resolve([]);
  await flushMicrotasks(20);
  assert.equal(presentation.paint.rows[0].saved(), 1);
  assert.equal(presentation.paint.rows[0].confirmed, true);

  // Transient status error on subsequent reload must not wipe prior progress back to 0%
  failB0Status = true;
  await presentation.reload('cold-1');
  const b0AfterError = presentation.paint.rows.find((r) => r.key === downloadKey('s1', 'b0'))!;
  assert.equal(b0AfterError.saved(), 1, 'transient status error must not reset saved chapters back to 0%');
  assert.equal(b0AfterError.confirmed, false, 'failed re-verification must keep confirmed=false');
  assert.ok(b0AfterError.error.length > 0);
  presentation.dispose();
});

test('P1-D #14c: tail hydration publications coalesce instead of publishing 1-by-1 after cursor reaches queue end', async () => {
  const books = Array.from({ length: 10 }, (_, i) => makeShelfBook(i));
  const gates = new Map<string, Deferred<JsonObject>>();
  for (const b of books) gates.set(downloadKey(b.sourceId, b.bookId), deferred<JsonObject>());

  const { owner } = createMockOwner({
    shelfBooks: () => books,
    onStatus: (sourceId, bookId) => gates.get(downloadKey(sourceId, bookId))!.promise,
  });
  const presentation = new SharedDownloadPresentation();
  const snapshots = capturePaintSnapshots(presentation);
  presentation.open(owner as never, 'tail-coalesce', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(10);

  // Settle first 6 books (leaves 4 books in the tail where cursor >= queue.length)
  for (let i = 0; i < 6; i += 1) {
    gates.get(downloadKey('s1', `b${i}`))!.resolve(makeCacheStatusData('s1', `b${i}`));
  }
  await flushMicrotasks(10);
  const countBeforeTail = snapshots.length;

  // Settle all 4 tail books in the same turn
  for (let i = 6; i < 10; i += 1) {
    gates.get(downloadKey('s1', `b${i}`))!.resolve(makeCacheStatusData('s1', `b${i}`));
  }
  await flushMicrotasks(15);
  const tailSnapshots = snapshots.slice(countBeforeTail).filter((s) => s.rows.length === 10);
  assert.ok(
    tailSnapshots.length <= 2,
    `expected tail publications to coalesce into <= 2 paint updates, observed ${tailSnapshots.length}`,
  );
  assert.equal(presentation.paint.loading, false);
  assert.equal(presentation.paint.rows.every((r) => r.ready), true);
  presentation.dispose();
});

test('Audit A 5.2: SharedDownloadPresentation.storageAction surfaces refreshStorage() errors cleanly while keeping confirmed policy intact', async () => {
  const books = [makeShelfBook(0)];
  let policy: { capacityBytes: number; expiryDays: number } = { capacityBytes: 512 * 1024 * 1024, expiryDays: 7 };
  let failRefresh = false;
  const { owner } = createMockOwner({ shelfBooks: () => books });
  const storageGw = {
    completedBooks: async () => [],
    summary: async () => {
      if (failRefresh) throw new Error('SUMMARY_READ_FAILED');
      return { totalBytes: 1024, retainedBytes: 512, automaticBytes: 512, cleanableBytes: 256, availableBytes: 4096 };
    },
    readPolicy: async () => {
      if (failRefresh) throw new Error('POLICY_READ_FAILED');
      return policy;
    },
    cleanup: async () => ({}),
    configurePolicy: async (next: { capacityBytes: number; expiryDays: number }) => {
      policy = { ...next };
      return { ...policy };
    },
  };
  owner.downloads.getDownloadStorageGateway = () => storageGw as never;

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'storage-5-2', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(15);
  assert.deepEqual(presentation.paint.policy, { capacityBytes: 512 * 1024 * 1024, expiryDays: 7 });

  failRefresh = true;
  const feedback: string[] = [];
  await presentation.storageAction('storage-5-2', { capacityBytes: 256 * 1024 * 1024, expiryDays: 30 }, (msg) => feedback.push(msg));
  assert.deepEqual(presentation.paint.policy, { capacityBytes: 256 * 1024 * 1024, expiryDays: 30 }, 'confirmed policy write must stay intact');
  assert.equal(presentation.paint.storageBusy, false);
  assert.equal(feedback.length, 1, 'refreshStorage failure must be surfaced cleanly via feedback');
  assert.notEqual(feedback[0], '暂时无法更新存储，请稍后重试', 'must not mask confirmed write as write failure');
  presentation.dispose();
});

test('a media change retires warm text actions, keeps only the exact live withdrawal, and never re-reads the entire shelf by key', async (t) => {
  const original = makeShelfBook(0);
  let shelf = [original];
  let statusGate: Deferred<void> | undefined;
  const { owner } = createMockOwner({
    shelfBooks: () => shelf,
    onStatus: async (sourceId, bookId) => { await statusGate?.promise; return makeCacheStatusData(sourceId, bookId); },
  });
  const presentation = new SharedDownloadPresentation();
  t.after(() => presentation.dispose());
  presentation.open(owner as never, 'media', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  const old = presentation.paint.rows[0];
  assert.equal(old.chapters[0].readable(), true);
  const model = new DownloadBookRowModel(old, undefined);
  assert.equal(model.selectable, true);
  const requests: string[] = [];
  const send = owner.request;
  owner.request = owner.requestBook = async (method, params) => {
    requests.push(method);
    return send(method, params);
  };
  shelf = Array.from({ length: 8 }, (_, i) => makeShelfBook(i, { contentKind: undefined }));
  statusGate = deferred<void>();
  const reload = presentation.reload('media');
  await flushMicrotasks();
  const warming = presentation.paint.rows[0];
  assert.equal(warming.confirmed, false);
  assert.equal(warming.kind, undefined);
  assert.equal(warming.chapters.some(chapter => chapter.readable()), false);
  statusGate.resolve();
  await reload;
  assert.equal(requests.filter(method => method === 'bookshelf.get').length, 0);
  const row = presentation.paint.rows[0];
  assert.equal(row.confirmed, true);
  model.syncFrom(row, undefined);
  assert.equal(model.contentKind, undefined);
  assert.equal(model.selectable, false);
  assert.equal(downloadBookRowHasTrack(row.book.sourceId, row.kind), false);
  assert.equal(freezeDownloadRangeDialog('media', row), undefined);
  assert.equal(openFrozenChapterMenu('media', row, row.chapters[0]), undefined);
  const job: SharedDownloadJob = {
    key: row.key, sourceId: original.sourceId, bookId: original.bookId, book: original,
    status: 'downloading', requestedIndexes: [0], retainedIndexes: [0], pausedIndexes: [],
    completedChapters: 0, processedChapters: 0, totalChapters: 1, error: '', revision: 1,
  };
  const menu = { sheet: 'actions' as const, targetBook: row.key, selected: [], deleteIdentity: '' };
  const caps = (live: SharedDownloadJob) =>
    resolveFrozenChapterCapabilities(menu, 'media', [row], [live], [row]);
  assert.deepEqual(caps(job), { canDownload: false, canPause: true, canResume: false, canCancel: true, canDelete: false });
  assert.equal(caps({ ...job, status: 'paused', pausedIndexes: [0] }).canResume, false);
  assert.equal(caps({ ...job, book: { ...original, addedAt: original.addedAt + 1 } }).canCancel, false);
});

for (const kind of [undefined, 'audio'] as const) {
  test('a late failed text job cannot restore text after the shelf changed to ' + (kind ?? 'unknown'), async (t) => {
    const text = makeShelfBook(0);
    let current = text;
    const { owner, emitJobs } = createMockOwner({ shelfBooks: () => [current] });
    const presentation = new SharedDownloadPresentation();
    t.after(() => presentation.dispose());
    const identity = 'media-owner';
    presentation.open(owner as never, identity, () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
    await flushMicrotasks(20);
    assert.equal(presentation.paint.rows[0].chapters[0].readable(), true);
    const key = downloadKey(text.sourceId, text.bookId);
    const failed: SharedDownloadJob = {
      key, sourceId: text.sourceId, bookId: text.bookId, book: text, status: 'failed',
      requestedIndexes: [0], retainedIndexes: [0], pausedIndexes: [], completedChapters: 0,
      processedChapters: 0, totalChapters: 1, error: 'failed', revision: 2,
    };
    const menu = { sheet: 'actions' as const, targetBook: key, selected: [], deleteIdentity: '' };
    current = { ...text, title: 'Current', contentKind: kind };
    await presentation.reload(identity);
    assert.equal(presentation.paint.rows[0].chapters[0].readable(), false);
    emitJobs([failed], text);
    await flushMicrotasks(20);
    const refreshed = presentation.paint.rows[0];
    const opened: string[] = [];
    await presentation.read(identity, refreshed, refreshed.chapters[0], 'title',
      entry => opened.push(String(entry.shelfBook.contentKind)), error => opened.push(error));
    assert.deepEqual(opened, []);
    assert.equal(refreshed.book.title, 'Current');
    assert.equal(refreshed.kind, kind);
    assert.equal(refreshed.confirmed, true);
    assert.equal(refreshed.chapters[0].readable(), false);
    const allowed = (action: 'download' | 'delete' | 'resume' | 'cancel') =>
      dispatchFrozenChapterAction(menu, identity, presentation.paint.rows, presentation.paint.jobs,
        action, presentation.paint.rows).accepted;
    assert.deepEqual([allowed('download'), allowed('delete'), allowed('resume'), allowed('cancel')], [false, false, false, true]);
    current = { ...current, addedAt: text.addedAt + 1, title: 'Rebuilt' };
    await presentation.reload(identity);
    emitJobs([failed], text);
    await flushMicrotasks(20);
    const rebuilt = presentation.paint.rows[0];
    assert.equal(rebuilt.book.addedAt, current.addedAt);
    assert.equal(rebuilt.book.title, 'Rebuilt');
    assert.equal(allowed('cancel'), false);
    assert.equal(new DownloadBookRowModel(rebuilt, failed).jobStatus, undefined);
  });
}

test('removing a listed book cannot restore its retired media from a retained job or reader seed', async (t) => {
  const removed = makeShelfBook(1);
  const unlisted = makeShelfBook(2, { addedAt: 0 });
  const { owner } = createMockOwner({
    shelfBooks: () => [],
    coordinatorBooks: () => [removed, unlisted],
    sourceSummaries: () => [{ sourceId: unlisted.sourceId, sourceVersion: 'v1', enabled: true }],
  });
  const presentation = new SharedDownloadPresentation();
  t.after(() => presentation.dispose());
  presentation.open(owner as never, 'removed', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  for (const reader of [undefined, removed]) {
    await presentation.reload('removed', reader);
    const oldRow = presentation.paint.rows.find(row => row.book.bookId === removed.bookId)!;
    assert.equal(oldRow.book.contentKind, undefined);
    assert.equal(oldRow.chapters[0].readable(), false);
    assert.equal(canSelectDownloadBook(oldRow), false);
    const other = presentation.paint.rows.find(row => row.book.bookId === unlisted.bookId)!;
    assert.equal(other.book.contentKind, 'text');
    assert.equal(other.chapters[0].readable(), true);
  }
});

test('unlisted jobs and reader seeds share a fresh source summary on open and reload, then recheck each changed source', async (t) => {
  const books = ['unknown', 'audio', 'text', 'text', 'missing', 'comic'].map((sourceId, i) =>
    makeShelfBook(i, { sourceId, addedAt: 0 }));
  const calls: Array<string | undefined> = [];
  let type: string | number = 99;
  const { owner, emitJobs } = createMockOwner({
    shelfBooks: () => [],
    coordinatorBooks: () => books.slice(1),
    sourceSummaries: params => {
      const target = params.sourceId as string | undefined;
      calls.push(target);
      return [['unknown', type], ['audio', '01'], ['text', '00'], ['comic', 2]]
        .map(([sourceId, bookSourceType]) => ({ sourceId, bookSourceType, sourceVersion: 'v1', enabled: true }))
        .filter(source => !target || source.sourceId === target);
    },
  });
  const presentation = new SharedDownloadPresentation();
  t.after(() => presentation.dispose());
  const id = 'source-snapshot';
  presentation.open(owner as never, id, () => true, { kind: 'fresh', detailKey: '' }, books[0], () => {});
  await flushMicrotasks(20);
  const row = (index: number) => presentation.paint.rows.find(item => item.book.bookId === books[index].bookId)!;
  assert.equal(presentation.paint.rows.length, 6);
  assert.deepEqual(books.map((_, index) => row(index).chapters[0].readable()), [false, false, true, true, false, false]);
  assert.deepEqual(books.map((_, index) => canSelectDownloadBook(row(index))), [false, false, true, true, false, false]);
  assert.equal(row(1).kind, 'audio');
  assert.deepEqual(calls, [undefined]);
  type = 0;
  await presentation.reload(id);
  assert.equal(row(0).chapters[0].readable(), true);
  assert.deepEqual(calls, [undefined, undefined]);
  type = 'text';
  const old = books[0];
  const key = downloadKey(old.sourceId, old.bookId);
  const job: SharedDownloadJob = {
    key, sourceId: old.sourceId, bookId: old.bookId, book: old, status: 'failed', requestedIndexes: [0],
    retainedIndexes: [0], pausedIndexes: [], completedChapters: 0, processedChapters: 0, totalChapters: 1, error: '', revision: 1,
  };
  emitJobs([job], old);
  await flushMicrotasks(20);
  assert.equal(row(0).confirmed, true);
  assert.equal(row(0).chapters[0].readable(), false);
  const opened: string[] = [];
  await presentation.read(id, row(0), row(0).chapters[0], 'title', entry => opened.push(entry.shelfBook.bookId), msg => opened.push(msg));
  assert.deepEqual(opened, []);
  const menu = { sheet: 'actions' as const, targetBook: key, selected: [], deleteIdentity: '' };
  const allowed = (action: 'download' | 'delete' | 'resume' | 'cancel') =>
    dispatchFrozenChapterAction(menu, id, presentation.paint.rows, presentation.paint.jobs, action, [row(0)]).accepted;
  assert.deepEqual([allowed('download'), allowed('delete'), allowed('resume'), allowed('cancel')], [false, false, false, true]);
  assert.deepEqual(calls, [undefined, undefined, 'unknown']);
});

test('a source summary outage invalidates warm unlisted text without dropping a verified shelf book', async (t) => {
  const listed = makeShelfBook(0);
  const unlisted = makeShelfBook(1, { sourceId: 'uncertain', addedAt: 0 });
  let unavailable = false;
  const { owner } = createMockOwner({
    shelfBooks: () => [listed],
    coordinatorBooks: () => [unlisted],
    sourceSummaries: () => {
      if (unavailable) throw new Error('registry unavailable');
      return [{ sourceId: unlisted.sourceId, enabled: true, sourceVersion: 'v1', bookSourceType: 0 }];
    },
  });
  const presentation = new SharedDownloadPresentation();
  t.after(() => presentation.dispose());
  presentation.open(owner as never, 'outage', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks(20);
  const row = (book: ShelfBook) => presentation.paint.rows.find(item => item.book.bookId === book.bookId)!;
  assert.equal(row(unlisted).chapters[0].readable(), true);
  unavailable = true;
  await presentation.reload('outage');
  assert.equal(row(listed).chapters[0].readable(), true);
  assert.equal(row(unlisted).chapters[0].readable(), false);
  assert.equal(canSelectDownloadBook(row(unlisted)), false);
  unavailable = false;
  await presentation.reload('outage');
  assert.equal(row(unlisted).chapters[0].readable(), true);
});

for (const mode of ['retry', 'read'] as const) {
  test('download detail ' + mode + ' rechecks the shelf after a source changes, including a failed job lookup', async (t) => {
    for (const contentKind of [undefined, 'audio'] as const) {
      const original = makeShelfBook(0);
      const key = downloadKey(original.sourceId, original.bookId);
      let current = original;
      const { owner, emitJobs } = createMockOwner({ shelfBooks: () => [current] });
      const request = owner.request;
      let failOnce = false;
      let reads = 0;
      owner.request = async (method, params) => {
        if (method === 'bookshelf.get') {
          reads++;
          if (failOnce) { failOnce = false; throw new Error('EIO'); }
        }
        return request(method, params);
      };
      const identity = 'detail-' + mode;
      const presentation = new SharedDownloadPresentation();
      t.after(() => presentation.dispose());
      presentation.open(owner as never, identity, () => true, { kind: 'fresh', detailKey: key }, undefined, () => {});
      await flushMicrotasks(20);
      assert.equal(presentation.initialView().detailKey, key);
      const old = presentation.paint.rows[0];
      assert.equal(old.chapters[0].readable(), true);
      const job: SharedDownloadJob = {
        key, sourceId: original.sourceId, bookId: original.bookId, book: original, status: 'failed',
        requestedIndexes: [0], retainedIndexes: [0], pausedIndexes: [], completedChapters: 0,
        processedChapters: 0, totalChapters: 1, error: 'failed', revision: 2,
      };
      current = { ...original, contentKind };
      if (mode === 'retry') {
        failOnce = true;
        emitJobs([job], original);
        await flushMicrotasks(20);
        const recovery = presentation.detailRecoveries.get(key)!;
        assert.equal(recovery.view.canRetry, true);
        assert.equal(presentation.paint.rows[0].confirmed, false);
        assert.equal(reads, 1);
        await presentation.retryDetailRefresh(identity, key, recovery.view.generation);
      }
      const opened: string[] = [];
      const row = presentation.paint.rows[0];
      await presentation.read(identity, row, row.chapters[0], 'title',
        entry => opened.push(String(entry.shelfBook.contentKind)), error => opened.push(error));
      assert.deepEqual(opened, []);
      assert.equal(reads, mode === 'retry' ? 2 : 1);
      const live = presentation.paint.rows[0];
      assert.equal(live.confirmed, true);
      assert.equal(live.kind, contentKind);
      assert.equal(live.chapters[0].readable(), false);
      const menu = { sheet: 'actions' as const, targetBook: key, selected: [], deleteIdentity: '' };
      const allowed = (action: 'download' | 'resume' | 'delete' | 'cancel') =>
        dispatchFrozenChapterAction(menu, identity, [live], [job], action, [live]).accepted;
      assert.deepEqual([allowed('download'), allowed('resume'), allowed('delete'), allowed('cancel')], [false, false, false, true]);
      current = original;
      await presentation.reload(identity);
      const restored = presentation.paint.rows[0];
      await presentation.read(identity, restored, restored.chapters[0], 'title',
        entry => opened.push(String(entry.shelfBook.contentKind)), error => opened.push(error));
      assert.deepEqual(opened, ['text']);
      assert.equal(reads, mode === 'retry' ? 3 : 2);
    }
  });
}
