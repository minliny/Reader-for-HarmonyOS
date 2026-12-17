import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type {
  SharedDownloadAction,
  SharedDownloadJob,
  SharedDownloadTarget,
} from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
import type { SharedDownloadOperateOptions } from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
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

const { downloadKey } =
  await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const {
  resolveVisibleSelectedBookKeys,
  resolveVisibleSelectedDownloadBooks,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
const {
  dispatchFrozenChapterAction,
  openFrozenBookMenu,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadChapterSelection.ts');
const { SharedDownloadCoordinator, SharedDownloadAdmissionError } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { ReadingSessionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { SharedDownloadPresentation, downloadInitialView } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

async function flush(rounds: number = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function makeShelfBook(overrides: Partial<ShelfBook> & { bookId: string; title: string }): ShelfBook {
  return {
    sourceId: overrides.sourceId ?? 'synthetic-src',
    bookId: overrides.bookId,
    title: overrides.title,
    author: overrides.author ?? 'Synthetic Author',
    contentKind: overrides.contentKind ?? 'text',
    addedAt: overrides.addedAt ?? 100,
    lastReadAt: overrides.lastReadAt ?? 200,
    sortIndex: overrides.sortIndex ?? 0,
  };
}

function makeBookA(addedAt: number = 100): ShelfBook {
  return makeShelfBook({
    bookId: 'book-a',
    title: 'Alpha Chronicles',
    author: 'Author One',
    contentKind: 'text',
    addedAt,
    lastReadAt: 300,
  });
}

function makeBookB(addedAt: number = 200): ShelfBook {
  return makeShelfBook({
    bookId: 'book-b',
    title: 'Beta Odyssey',
    author: 'Author Two',
    contentKind: 'manga',
    addedAt,
    lastReadAt: 250,
  });
}

function makeStatusData(book: ShelfBook, options: {
  catalogVersion?: string;
  chapterUrlSuffix?: string;
  state?: 'completed' | 'missing' | 'paused' | 'inProgress';
} = {}): JsonObject {
  const suffix = options.chapterUrlSuffix ?? 'v1';
  const state = options.state ?? 'missing';
  return {
    sourceId: book.sourceId,
    bookId: book.bookId,
    tocAvailable: true,
    catalogVersion: options.catalogVersion ?? `cat-${book.bookId}-v1`,
    chapters: [
      {
        chapterIndex: 0,
        title: `${book.title} Ch 1`,
        url: `https://synthetic.test/${book.bookId}/${suffix}/0`,
        state,
        cachedBytes: state === 'completed' ? 64 : 0,
        mangaManifestVersion: book.contentKind === 'manga' ? `m-${book.bookId}-${suffix}` : undefined,
      },
    ] as unknown as JsonObject[],
  };
}

function createPresentationHarness(initialBooks: ShelfBook[]) {
  let currentBooks = initialBooks.slice();
  let statusByBookId: Record<string, JsonObject> = {
    'book-a': makeStatusData(initialBooks[0]),
    'book-b': makeStatusData(initialBooks[1]),
  };
  let activeJobs: SharedDownloadJob[] = [];
  const coordinatorDispatches: Array<{ action: SharedDownloadAction; bookId: string; addedAt?: number; catalog?: string }> = [];
  let onOperateA: (() => Promise<void>) | undefined;
  let subscribeListener: ((state: { books: ShelfBook[]; jobs: SharedDownloadJob[]; restoring: boolean; error: string }) => void) | undefined;

  const handleRequest = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    if (method === 'bookshelf.list') {
      return {
        type: 'result',
        protocolVersion: 1,
        requestId: 1,
        data: {
          books: currentBooks as unknown as JsonObject[],
          total: currentBooks.length,
          unfilteredTotal: currentBooks.length,
          unfilteredOnlineTotal: currentBooks.length,
          offset: 0,
          changed: false,
          projectionRevision: 'rev-1',
        },
      };
    }
    if (method === 'cache.book.status') {
      const bookId = String(params['bookId'] ?? '');
      return {
        type: 'result',
        protocolVersion: 1,
        requestId: 2,
        data: statusByBookId[bookId] ?? makeStatusData(makeBookA()),
      };
    }
    throw new Error(`Unexpected request: ${method}`);
  };

  const coordinator = {
    jobs: (): SharedDownloadJob[] => activeJobs,
    books: (): ShelfBook[] => activeJobs.map(j => j.book),
    snapshot: () => ({ books: activeJobs.map(j => j.book), jobs: activeJobs, restoring: false, error: '' }),
    subscribe: (listener: typeof subscribeListener) => {
      subscribeListener = listener;
      return () => {
        if (subscribeListener === listener) subscribeListener = undefined;
      };
    },
    operate: async (action: SharedDownloadAction, target: SharedDownloadTarget) => {
      coordinatorDispatches.push({ action, bookId: target.book.bookId, addedAt: target.book.addedAt, catalog: target.expectedCatalogVersion });
      if (target.book.bookId === 'book-a' && onOperateA !== undefined) {
        await onOperateA();
      }
      return { key: downloadKey(target.book.sourceId, target.book.bookId), accepted: true, alreadyRunning: false, requestedChapters: 1 };
    },
    reconcileReceipts: async () => {},
  };

  const owner = createDownloadRuntimePortFixture({
    supportsCoreCapability: () => true,
    request: handleRequest,
  }, {
    imageResources: createReadingImageResourcesFixture({
      isOfflineImageChapterComplete: async () => false,
    }),
    downloads: {
      getDownloadCoordinator: () => coordinator,
      getDownloadStorageGateway: () => ({
        completedBooks: async () => [],
        summary: async () => ({}),
        readPolicy: async () => undefined,
        cleanup: async () => ({}),
        configurePolicy: async () => ({}),
      }),
    },
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'open-recheck', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});

  return {
    presentation,
    coordinatorDispatches,
    setOnOperateA(handler: (() => Promise<void>) | undefined) {
      onOperateA = handler;
    },
    setLiveState(nextBooks: ShelfBook[], nextStatus: Record<string, JsonObject>, nextJobs: SharedDownloadJob[] = []) {
      currentBooks = nextBooks.slice();
      statusByBookId = { ...nextStatus };
      activeJobs = nextJobs;
      subscribeListener?.({ books: nextJobs.map(j => j.book), jobs: nextJobs, restoring: false, error: '' });
    },
    dispose() {
      presentation.dispose();
    },
  };
}

function makeActiveJob(book: ShelfBook, status: 'downloading' | 'paused' = 'downloading'): SharedDownloadJob {
  return {
    key: downloadKey(book.sourceId, book.bookId),
    sourceId: book.sourceId,
    bookId: book.bookId,
    book,
    status,
    requestedIndexes: [0],
    retainedIndexes: [],
    pausedIndexes: status === 'paused' ? [0] : [],
    completedChapters: 0,
    processedChapters: 0,
    totalChapters: 1,
    error: '',
    revision: 1,
  };
}

test('Task 1.2: per-book dispatch re-check skips B (0 coordinator dispatches) across all 6 mutations while A is in-flight, and dispatches B 1x when unchanged', async () => {
  type MutationCase = {
    name: string;
    action: SharedDownloadAction;
    setupJobs?: (a: ShelfBook, b: ShelfBook) => SharedDownloadJob[];
    mutateWhileAInFlight: (
      harness: ReturnType<typeof createPresentationHarness>,
      bookA: ShelfBook,
      bookB: ShelfBook,
    ) => Promise<void> | void;
  };

  const cases: MutationCase[] = [
    {
      name: '(1) B hidden by search/filter',
      action: 'download',
      mutateWhileAInFlight: (harness) => {
        harness.presentation.updateView('open-recheck', {
          ...downloadInitialView(),
          query: 'Alpha',
        });
      },
    },
    {
      name: '(2) Tab switch hiding B',
      action: 'download',
      mutateWhileAInFlight: (harness) => {
        harness.presentation.updateView('open-recheck', {
          ...downloadInitialView(),
          type: 'text',
        });
      },
    },
    {
      name: '(3) B.addedAt changed',
      action: 'download',
      mutateWhileAInFlight: async (harness, bookA) => {
        const rebuiltB = makeBookB(999);
        harness.setLiveState([bookA, rebuiltB], {
          'book-a': makeStatusData(bookA),
          'book-b': makeStatusData(rebuiltB),
        });
        await harness.presentation.reload('open-recheck');
      },
    },
    {
      name: '(4a) B confirmed permission changed to unconfirmed',
      action: 'download',
      mutateWhileAInFlight: (harness) => {
        // Simulate paint row B becoming unconfirmed (e.g., warm/unconfirmed refresh)
        harness.presentation.paint.rows[1].confirmed = false;
      },
    },
    {
      name: '(4b) B job eligibility changed (completed before pause)',
      action: 'pause',
      setupJobs: (a, b) => [makeActiveJob(a, 'downloading'), makeActiveJob(b, 'downloading')],
      mutateWhileAInFlight: async (harness, bookA, bookB) => {
        harness.setLiveState(
          [bookA, bookB],
          {
            'book-a': makeStatusData(bookA, { state: 'inProgress' }),
            'book-b': makeStatusData(bookB, { state: 'completed' }),
          },
          [makeActiveJob(bookA, 'downloading')],
        );
        await harness.presentation.refreshBook('open-recheck', bookB);
      },
    },
    {
      name: '(5) B rebuilt with same ID (catalogRevision / chapter URL replaced)',
      action: 'download',
      mutateWhileAInFlight: async (harness, bookA, bookB) => {
        harness.setLiveState([bookA, bookB], {
          'book-a': makeStatusData(bookA),
          'book-b': makeStatusData(bookB, { chapterUrlSuffix: 'rebuilt-v2' }),
        });
        await harness.presentation.refreshBook('open-recheck', bookB);
      },
    },
    {
      name: '(6) B catalogVersion changed',
      action: 'download',
      mutateWhileAInFlight: async (harness, bookA, bookB) => {
        harness.setLiveState([bookA, bookB], {
          'book-a': makeStatusData(bookA),
          'book-b': makeStatusData(bookB, { catalogVersion: 'cat-book-b-v2' }),
        });
        await harness.presentation.refreshBook('open-recheck', bookB);
      },
    },
  ];

  for (const tc of cases) {
    const bookA = makeBookA(100);
    const bookB = makeBookB(200);
    const harness = createPresentationHarness([bookA, bookB]);
    try {
      const initialJobs = tc.setupJobs ? tc.setupJobs(bookA, bookB) : [];
      if (initialJobs.length > 0) {
        harness.setLiveState([bookA, bookB], {
          'book-a': makeStatusData(bookA, { state: 'inProgress' }),
          'book-b': makeStatusData(bookB, { state: 'inProgress' }),
        }, initialJobs);
      }
      await flush();

      const allView = downloadInitialView();
      const rows = harness.presentation.paint.rows;
      const jobs = harness.presentation.paint.jobs;
      assert.equal(rows.length, 2, tc.name);
      assert.equal(rows.every(r => r.confirmed), true, tc.name);

      const menu = openFrozenBookMenu('open-recheck', rows, jobs, allView)!;
      assert.ok(menu !== undefined, tc.name);
      const dispatched = dispatchFrozenChapterAction(menu, 'open-recheck', rows, jobs, tc.action, rows, allView);
      assert.equal(dispatched.accepted, true, tc.name);
      assert.deepEqual(dispatched.books.map(b => b.book.bookId), ['book-a', 'book-b'], tc.name);

      const aEntered = Promise.withResolvers<void>();
      const aRelease = Promise.withResolvers<void>();
      harness.setOnOperateA(async () => {
        aEntered.resolve();
        await aRelease.promise;
      });

      const feedbacks: string[] = [];
      const operateOptions: SharedDownloadOperateOptions = {
        checkLiveView: true,
        targets: dispatched.targets,
      };
      const operatePromise = harness.presentation.operate(
        'open-recheck',
        tc.action,
        dispatched.books,
        dispatched.chapters,
        (msg) => feedbacks.push(msg),
        operateOptions,
      );

      await aEntered.promise;
      await tc.mutateWhileAInFlight(harness, bookA, bookB);
      aRelease.resolve();
      await operatePromise;

      const bDispatches = harness.coordinatorDispatches.filter(d => d.bookId === 'book-b');
      assert.equal(bDispatches.length, 0, `${tc.name}: expected 0 dispatches for B, got ${JSON.stringify(bDispatches)}`);
      assert.equal(harness.coordinatorDispatches.filter(d => d.bookId === 'book-a').length, 1, tc.name);
      assert.ok(feedbacks.length > 0, `${tc.name}: expected user feedback when B is skipped`);
    } finally {
      harness.dispose();
    }
  }

  // Unchanged control: B remains visible and unchanged -> dispatched exactly 1 time.
  {
    const bookA = makeBookA(100);
    const bookB = makeBookB(200);
    const harness = createPresentationHarness([bookA, bookB]);
    try {
      await flush();
      const rows = harness.presentation.paint.rows;
      const allView = downloadInitialView();
      const menu = openFrozenBookMenu('open-recheck', rows, [], allView)!;
      const dispatched = dispatchFrozenChapterAction(menu, 'open-recheck', rows, [], 'download', rows, allView);
      assert.equal(dispatched.accepted, true);

      const feedbacks: string[] = [];
      const operateOptions: SharedDownloadOperateOptions = {
        checkLiveView: true,
        targets: dispatched.targets,
      };
      await harness.presentation.operate(
        'open-recheck',
        'download',
        dispatched.books,
        dispatched.chapters,
        (msg) => feedbacks.push(msg),
        operateOptions,
      );

      assert.deepEqual(
        harness.coordinatorDispatches.map(d => d.bookId),
        ['book-a', 'book-b'],
      );
      assert.deepEqual(harness.coordinatorDispatches.map(d => d.catalog), ['cat-book-a-v1', 'cat-book-b-v1']);
      assert.deepEqual(feedbacks, []);

      // Remembered selection survives filtering/tab-switching and restores B in UI projection when cleared.
      const remembered = rows.map(r => r.key);
      const hiddenBySearch = { query: 'Alpha', type: 'all' as const, state: 'all' as const };
      const hiddenByTab = { query: '', type: 'text' as const, state: 'all' as const };
      assert.deepEqual(resolveVisibleSelectedBookKeys(rows, [], hiddenBySearch, remembered), [rows[0].key]);
      assert.deepEqual(resolveVisibleSelectedBookKeys(rows, [], hiddenByTab, remembered), [rows[0].key]);
      assert.deepEqual(resolveVisibleSelectedDownloadBooks(rows, [], allView, remembered).map(b => b.book.bookId), ['book-a', 'book-b']);
    } finally {
      harness.dispose();
    }
  }
});

test('an outdated cache must not authorize a fresh download or resume, even with unchanged chapter URLs', async () => {
  const book = makeBookA();
  const refreshed: string[] = [];
  const writes: string[] = [];
  const runtime = createDownloadRuntimePortFixture({
    bookAcquisitions: () => ({
      currentSourceVersion: async () => 'v2',
      async acquireBook(seed: { sourceVersion: string }, options: { forceRefresh: boolean }) {
        refreshed.push(seed.sourceVersion + '/' + options.forceRefresh);
        throw new Error('catalog refresh offline');
      },
    }),
    async request(method: string) {
      if (method === 'cache.book.status') return { data: { ...makeStatusData(book), sourceVersion: 'v1' } };
      if (method === 'cache.download.operation.query') {
        return { data: { head: null, receipt: null, canResumeOriginal: false } };
      }
      writes.push(method);
      throw new Error('unexpected write ' + method);
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    for (const action of ['download', 'resume'] as const) {
      await assert.rejects(coordinator.operate(action, { book, expectedCatalogVersion: 'cat-book-a-v1' }),
        /catalog refresh offline/);
    }
    const cached = await ReadingSessionGateway.openCachedCatalogSession(runtime as never, {
      ...book, detailUrl: book.bookId, sourceVersion: 'v2',
    }, () => true, true);
    assert.equal(cached.requiresContextRefresh, true);
    await assert.rejects(coordinator.submit(cached, [0]), SharedDownloadAdmissionError);
    assert.deepEqual(refreshed, ['v2/true', 'v2/true']);
    assert.deepEqual(writes, []);
  } finally {
    await coordinator.close();
  }
});

for (const variant of ['missing', 'drift', 'direct', 'driftResume'] as const) {
  test('new work needs current source evidence, including a cached reader session: ' + variant, async () => {
    const book = makeBookA();
    const writes: string[] = [];
    let reads = 0;
    const runtime = createDownloadRuntimePortFixture({
      bookAcquisitions: () => ({
        currentSourceVersion: async () => 'v2',
        acquireBook: async () => { throw new Error('catalog refresh offline'); },
      }),
      async request(method: string) {
        if (method === 'cache.book.status') {
          reads++;
          const sourceVersion = variant === 'missing' || variant === 'direct' ? undefined : reads === 1 ? 'v2' : 'v3';
          const data = makeStatusData(book, { state: variant === 'driftResume' ? 'paused' : 'missing' });
          return { data: { ...data, sourceVersion } };
        }
        if (method === 'cache.download.operation.query') {
          return { data: { head: null, receipt: null, canResumeOriginal: false } };
        }
        writes.push(method);
        throw new Error('unexpected mutation ' + method);
      },
    });
    const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
    try {
      if (variant === 'direct') {
        const cached = await ReadingSessionGateway.openCachedCatalogSession(runtime as never,
          { ...book, detailUrl: book.bookId, sourceVersion: 'v2' }, () => true, true);
        assert.equal(cached.continuationSourceVersion, null);
        await assert.rejects(coordinator.submit(cached, [0]), SharedDownloadAdmissionError);
      } else {
        await assert.rejects(coordinator.operate(variant === 'driftResume' ? 'resume' : 'download',
          { book, expectedCatalogVersion: 'cat-book-a-v1' }), variant === 'missing' ? /catalog refresh offline/ : /书源上下文已变化/);
      }
      assert.deepEqual(writes, []);
    } finally {
      await coordinator.close();
    }
  });
}

for (const [action, state, driftAt] of [
  ['download', 'missing', 2], ['pause', 'inProgress', 2], ['resume', 'paused', 2],
  ['resume', 'paused', 3], ['cancel', 'inProgress', 2], ['delete', 'inProgress', 3],
] as const) {
  test(action + ' checks the frozen catalog again on status read ' + driftAt + ' even when chapter URLs match', async () => {
    const book = makeBookA();
    const writes: string[] = [];
    let reads = 0;
    const runtime = createDownloadRuntimePortFixture({
      bookAcquisitions: () => ({ currentSourceVersion: async () => 'v2' }),
      async request(method: string) {
        if (method === 'cache.book.status') {
          const catalogVersion = ++reads >= driftAt ? 'cat-book-a-v2' : 'cat-book-a-v1';
          return { data: { ...makeStatusData(book, { state, catalogVersion }), sourceVersion: 'v2' } };
        }
        if (method === 'cache.download.operation.query') {
          return { data: { head: null, receipt: null, canResumeOriginal: false } };
        }
        writes.push(method);
        throw new Error('unexpected mutation ' + method);
      },
    });
    const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
    try {
      await assert.rejects(coordinator.operate(action, { book, expectedCatalogVersion: 'cat-book-a-v1' }),
        /目录已变化/);
      assert.equal(reads, driftAt);
      assert.deepEqual(writes, []);
    } finally {
      await coordinator.close();
    }
  });
}

test('Task 1.2: SharedDownloadCoordinator.operate enforces admitBeforeDispatch & expectedAddedAt across all 5 actions before Core mutation', async () => {
  const book = makeBookA(100);
  let liveShelfBook = book;
  const mutatedRpcCalls: string[] = [];
  let waitGate = Promise.withResolvers<void>();
  let blockIdle = false;

  const runtime = createDownloadRuntimePortFixture({
    async request(method: string) {
      if (method === 'cache.book.open') {
        return {
          data: {
            sourceId: book.sourceId,
            bookId: book.bookId,
            title: book.title,
            author: book.author,
            catalogVersion: 'cat-v1',
            chapters: [
              { chapterIndex: 0, title: 'Ch 1', url: 'https://synthetic.test/a/0', navigable: true },
            ],
          },
        };
      }
      if (method === 'cache.book.status') {
        return {
          data: {
            sourceId: book.sourceId,
            bookId: book.bookId,
            tocAvailable: true,
            catalogVersion: 'cat-v1',
            chapters: [
              { chapterIndex: 0, title: 'Ch 1', url: 'https://synthetic.test/a/0', state: 'completed', cachedBytes: 64 },
            ],
          },
        };
      }
      if (method === 'cache.download.operation.query') {
        return { data: { head: null, receipt: null, canResumeOriginal: false } };
      }
      if (method === 'cache.book.prefetch' || method === 'cache.download.control' || method === 'cache.clear') {
        mutatedRpcCalls.push(method);
        return { data: {} };
      }
      throw new Error(`Unexpected Core RPC: ${method}`);
    },
  }, {
    downloads: {
      waitForDownloadStorageIdle: async () => {
        if (blockIdle) await waitGate.promise;
      },
    },
  });

  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [liveShelfBook]);
  try {
    // 1. expectedAddedAt mismatch against live shelf book rejects all 5 actions before any Core mutation RPC.
    liveShelfBook = makeBookA(999);
    for (const action of ['download', 'pause', 'resume', 'cancel', 'delete'] as const) {
      await assert.rejects(
        () => coordinator.operate(action, {
          book,
          expectedAddedAt: 100,
        }),
        (err: unknown) => err instanceof SharedDownloadAdmissionError,
        `expectedAddedAt mismatch must reject ${action}`,
      );
    }
    assert.deepEqual(mutatedRpcCalls, []);

    // 2. admitBeforeDispatch flipping false while waiting on waitForDownloadStorageIdle rejects all 5 actions before Core mutation RPC.
    liveShelfBook = book;
    for (const action of ['download', 'pause', 'resume', 'cancel', 'delete'] as const) {
      let admitted = true;
      blockIdle = true;
      waitGate = Promise.withResolvers<void>();
      const op = coordinator.operate(action, {
        book,
        expectedAddedAt: 100,
        admitBeforeDispatch: () => admitted,
      });
      admitted = false;
      waitGate.resolve();
      await assert.rejects(
        () => op,
        (err: unknown) => err instanceof SharedDownloadAdmissionError,
        `admitBeforeDispatch=false must reject ${action}`,
      );
    }
    assert.deepEqual(mutatedRpcCalls, []);

    // 3. admitBeforeDispatch flipping false right after resolve() (during cache.book.status) rejects all 5 actions before Core mutation RPC.
    blockIdle = false;
    for (const action of ['download', 'pause', 'resume', 'cancel', 'delete'] as const) {
      let admitted = true;
      const runtimeResolveFlip = createDownloadRuntimePortFixture({
        async request(method: string) {
          if (method === 'cache.book.open') {
            return {
              data: {
                sourceId: book.sourceId,
                bookId: book.bookId,
                title: book.title,
                author: book.author,
                catalogVersion: 'cat-v1',
                chapters: [
                  { chapterIndex: 0, title: 'Ch 1', url: 'https://synthetic.test/a/0', navigable: true },
                ],
              },
            };
          }
          if (method === 'cache.book.status') {
            // During resolve() (after passing initial admission), live filter/state flips!
            admitted = false;
            return {
              data: {
                sourceId: book.sourceId,
                bookId: book.bookId,
                tocAvailable: true,
                catalogVersion: 'cat-v1',
                chapters: [
                  { chapterIndex: 0, title: 'Ch 1', url: 'https://synthetic.test/a/0', state: 'completed', cachedBytes: 64 },
                ],
              },
            };
          }
          if (method === 'cache.download.operation.query') {
            return { data: { head: null, receipt: null, canResumeOriginal: false } };
          }
          if (method === 'cache.book.prefetch' || method === 'cache.download.control' || method === 'cache.clear') {
            mutatedRpcCalls.push(method);
            return { data: {} };
          }
          throw new Error(`Unexpected Core RPC: ${method}`);
        },
      });
      const coord2 = new SharedDownloadCoordinator(runtimeResolveFlip as never, () => true, async () => [liveShelfBook]);
      try {
        await assert.rejects(
          () => coord2.operate(action, {
            book,
            expectedAddedAt: 100,
            admitBeforeDispatch: () => admitted,
          }),
          (err: unknown) => err instanceof SharedDownloadAdmissionError,
          `post-resolve admitBeforeDispatch=false must reject ${action}`,
        );
      } finally {
        await coord2.close();
      }
    }
    assert.deepEqual(mutatedRpcCalls, []);

    // 4. admitBeforeDispatch flipping false inside controlSelected (right after its core.status read) rejects before core.control.
    for (const action of ['pause', 'resume', 'cancel'] as const) {
      let admitted = true;
      let statusCallCount = 0;
      const chapterState = action === 'resume' ? 'paused' : 'inProgress';
      const runtimeControlFlip = createDownloadRuntimePortFixture({
        async request(method: string) {
          if (method === 'cache.book.status') {
            statusCallCount += 1;
            // Call 1 = resolve(book); Call 2 (for resume) = operate pre-filter; final call = controlSelected status read.
            const flipOnCall = action === 'resume' ? 3 : 2;
            if (statusCallCount >= flipOnCall) {
              admitted = false;
            }
            return {
              data: {
                sourceId: book.sourceId,
                bookId: book.bookId,
                tocAvailable: true,
                catalogVersion: 'cat-v1',
                chapters: [
                  { chapterIndex: 0, title: 'Ch 1', url: 'https://synthetic.test/a/0', state: chapterState, cachedBytes: 0 },
                ],
              },
            };
          }
          if (method === 'cache.download.operation.query') {
            return { data: { head: null, receipt: null, canResumeOriginal: false } };
          }
          if (method === 'cache.download.pause' || method === 'cache.download.resume' || method === 'cache.download.cancel' || method === 'cache.download.control') {
            mutatedRpcCalls.push(method);
            return { data: {} };
          }
          throw new Error(`Unexpected Core RPC: ${method}`);
        },
      });
      const coord3 = new SharedDownloadCoordinator(runtimeControlFlip as never, () => true, async () => [liveShelfBook]);
      try {
        await assert.rejects(
          () => coord3.operate(action, {
            book,
            expectedAddedAt: 100,
            admitBeforeDispatch: () => admitted,
          }),
          (err: unknown) => err instanceof SharedDownloadAdmissionError,
          `controlSelected post-status admitBeforeDispatch=false must reject ${action}`,
        );
      } finally {
        await coord3.close();
      }
    }
    assert.deepEqual(mutatedRpcCalls, []);
  } finally {
    await coordinator.close();
  }
});
