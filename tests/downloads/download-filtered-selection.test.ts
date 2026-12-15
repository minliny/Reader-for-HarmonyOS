import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { SharedDownloadAction, SharedDownloadJob } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
import type { SharedDownloadViewState } from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts';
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

const { DownloadBookView, DownloadChapter, downloadKey } =
  await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const actionPolicy = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
const chapterSelection = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadChapterSelection.ts');
const { SharedDownloadPresentation, downloadInitialView } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
hooks.deregister();

const {
  filterDownloadBookViews,
  resolveVisibleSelectableBookKeys,
  resolveVisibleSelectedBookKeys,
  resolveVisibleSelectedDownloadBooks,
  toggleVisibleSelectAllBookKeys,
} = actionPolicy as typeof actionPolicy & {
  filterDownloadBookViews: (
    rows: readonly InstanceType<typeof DownloadBookView>[],
    jobs: readonly SharedDownloadJob[],
    view: Pick<SharedDownloadViewState, 'query' | 'type' | 'state'>,
  ) => InstanceType<typeof DownloadBookView>[];
  resolveVisibleSelectableBookKeys: (
    rows: readonly InstanceType<typeof DownloadBookView>[],
    jobs: readonly SharedDownloadJob[],
    view: Pick<SharedDownloadViewState, 'query' | 'type' | 'state'>,
    sortTitle?: boolean,
  ) => string[];
  resolveVisibleSelectedBookKeys: (
    rows: readonly InstanceType<typeof DownloadBookView>[],
    jobs: readonly SharedDownloadJob[],
    view: Pick<SharedDownloadViewState, 'query' | 'type' | 'state'>,
    selectedBooks: readonly string[],
  ) => string[];
  resolveVisibleSelectedDownloadBooks: (
    rows: readonly InstanceType<typeof DownloadBookView>[],
    jobs: readonly SharedDownloadJob[],
    view: Pick<SharedDownloadViewState, 'query' | 'type' | 'state'>,
    selectedBooks: readonly string[],
    sortTitle?: boolean,
  ) => InstanceType<typeof DownloadBookView>[];
  toggleVisibleSelectAllBookKeys: (
    visibleSelectableKeys: readonly string[],
    selectedBooks: readonly string[],
  ) => string[];
};

const {
  clearFrozenChapterMenu,
  confirmFrozenChapterDelete,
  dispatchFrozenChapterAction,
  openFrozenBookMenu,
  openFrozenChapterMenu,
  reconcileFrozenChapterMenu,
  requestFrozenChapterDelete,
  resolveFrozenChapterCapabilities,
} = chapterSelection as typeof chapterSelection & {
  openFrozenBookMenu: (
    openingIdentity: string,
    books: readonly InstanceType<typeof DownloadBookView>[],
    jobs: readonly SharedDownloadJob[],
    view?: Pick<SharedDownloadViewState, 'query' | 'type' | 'state'>,
    targetBook?: string,
  ) => ReturnType<typeof chapterSelection.clearFrozenChapterMenu> | undefined;
};

interface SyntheticHarness {
  presentation: InstanceType<typeof SharedDownloadPresentation>;
  dispatches: Array<{ action: SharedDownloadAction; bookId: string; sourceId: string; chapterIndexes?: number[] }>;
  setBooks: (nextBooks: ShelfBook[], statusByBookId?: Record<string, JsonObject>) => void;
  dispose: () => void;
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

function makeBookA(options: {
  addedAt?: number;
  catalogVersion?: string;
  pausedSecondChapter?: boolean;
  activeJob?: boolean;
} = {}): { view: InstanceType<typeof DownloadBookView>; job?: SharedDownloadJob } {
  const shelf = makeShelfBook({
    bookId: 'book-a',
    title: 'Alpha Chronicles',
    author: 'Author One',
    addedAt: options.addedAt ?? 100,
    lastReadAt: 300,
  });
  const view = new DownloadBookView(shelf);
  view.ready = true;
  view.confirmed = true;
  view.catalogVersion = options.catalogVersion ?? 'cat-a-v1';
  view.chapters = [
    new DownloadChapter(0, 'Chapter 1', 'https://synthetic.test/a/0', true, 'completed', true),
    new DownloadChapter(
      1,
      'Chapter 2',
      'https://synthetic.test/a/1',
      true,
      options.activeJob ? 'inProgress' : options.pausedSecondChapter ? 'paused' : 'missing',
      false,
    ),
  ];
  const job: SharedDownloadJob | undefined = options.activeJob
    ? {
        key: view.key,
        sourceId: shelf.sourceId,
        bookId: shelf.bookId,
        book: shelf,
        status: 'downloading',
        requestedIndexes: [1],
        retainedIndexes: [0],
        pausedIndexes: [],
        completedChapters: 1,
        processedChapters: 1,
        totalChapters: 2,
        error: '',
        revision: 1,
      }
    : options.pausedSecondChapter
      ? {
          key: view.key,
          sourceId: shelf.sourceId,
          bookId: shelf.bookId,
          book: shelf,
          status: 'paused',
          requestedIndexes: [1],
          retainedIndexes: [0],
          pausedIndexes: [1],
          completedChapters: 1,
          processedChapters: 1,
          totalChapters: 2,
          error: '',
          revision: 1,
        }
      : undefined;
  return { view, job };
}

function makeBookB(options: {
  addedAt?: number;
  kind?: 'text' | 'manga';
  jobStatus?: 'downloading' | 'paused' | 'completed';
} = {}): { view: InstanceType<typeof DownloadBookView>; job?: SharedDownloadJob } {
  const kind = options.kind ?? 'manga';
  const shelf = makeShelfBook({
    bookId: 'book-b',
    title: 'Beta Odyssey',
    author: 'Author Two',
    contentKind: kind,
    addedAt: options.addedAt ?? 200,
    lastReadAt: 250,
  });
  const view = new DownloadBookView(shelf);
  view.kind = kind;
  view.ready = true;
  view.confirmed = true;
  view.catalogVersion = 'cat-b-v1';
  const status = options.jobStatus ?? 'downloading';
  view.chapters = [
    new DownloadChapter(
      0,
      'Episode 1',
      'https://synthetic.test/b/0',
      true,
      status === 'completed' ? 'completed' : status === 'paused' ? 'paused' : 'inProgress',
      status === 'completed',
      false,
      kind === 'manga' ? 'm-b-0' : undefined,
    ),
  ];
  const job: SharedDownloadJob | undefined = status === 'completed'
    ? undefined
    : {
        key: view.key,
        sourceId: shelf.sourceId,
        bookId: shelf.bookId,
        book: shelf,
        status,
        requestedIndexes: [0],
        retainedIndexes: [],
        pausedIndexes: status === 'paused' ? [0] : [],
        completedChapters: 0,
        processedChapters: 0,
        totalChapters: 1,
        error: '',
        revision: 2,
      };
  return { view, job };
}

function makeBookC(options: { confirmed?: boolean; liveJob?: boolean } = {}): {
  view: InstanceType<typeof DownloadBookView>;
  job?: SharedDownloadJob;
} {
  const shelf = makeShelfBook({
    bookId: 'book-c',
    title: 'Gamma Unconfirmed',
    author: 'Author Three',
    addedAt: 300,
    lastReadAt: 150,
  });
  const view = new DownloadBookView(shelf);
  view.ready = true;
  view.confirmed = options.confirmed ?? false;
  view.catalogVersion = 'cat-c-v1';
  view.chapters = [
    new DownloadChapter(0, 'Chapter 1', 'https://synthetic.test/c/0', true, 'completed', true),
  ];
  const job: SharedDownloadJob | undefined = options.liveJob
    ? {
        key: view.key,
        sourceId: shelf.sourceId,
        bookId: shelf.bookId,
        book: shelf,
        status: 'downloading',
        requestedIndexes: [0],
        retainedIndexes: [],
        pausedIndexes: [],
        completedChapters: 0,
        processedChapters: 0,
        totalChapters: 1,
        error: '',
        revision: 3,
      }
    : undefined;
  return { view, job };
}

function createHarness(initialBooks: ShelfBook[], statusByBookId: Record<string, JsonObject> = {}): SyntheticHarness {
  let currentBooks = initialBooks.slice();
  let currentStatus = { ...statusByBookId };
  const dispatches: SyntheticHarness['dispatches'] = [];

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
          projectionRevision: 'syn-rev-1',
        },
      };
    }
    if (method === 'cache.book.status') {
      const sourceId = String(params['sourceId'] ?? '');
      const bookId = String(params['bookId'] ?? '');
      const custom = currentStatus[bookId];
      return {
        type: 'result',
        protocolVersion: 1,
        requestId: 2,
        data: custom ?? {
          sourceId,
          bookId,
          tocAvailable: true,
          catalogVersion: `cat-${bookId}-v1`,
          chapters: [
            { chapterIndex: 0, title: 'Ch 1', url: `https://synthetic.test/${bookId}/0`, state: 'completed', cachedBytes: 64 },
            { chapterIndex: 1, title: 'Ch 2', url: `https://synthetic.test/${bookId}/1`, state: 'missing', cachedBytes: 0 },
          ],
        },
      };
    }
    throw new Error(`Unexpected core request: ${method}`);
  };

  const owner = createDownloadRuntimePortFixture({
    supportsCoreCapability: () => true,
    request: handleRequest,
  }, {
    imageResources: createReadingImageResourcesFixture({
      isOfflineImageChapterComplete: async () => false,
    }),
    downloads: {
      getDownloadCoordinator: () => ({
        jobs: (): SharedDownloadJob[] => [],
        books: () => [],
        snapshot: () => ({ books: [], jobs: [], restoring: false, error: '' }),
        subscribe: () => () => {},
        operate: async (
          action: SharedDownloadAction,
          req: { book: ShelfBook; chapterIndexes?: number[] },
        ) => {
          dispatches.push({
            action,
            bookId: req.book.bookId,
            sourceId: req.book.sourceId,
            chapterIndexes: req.chapterIndexes,
          });
        },
        reconcileReceipts: async () => {},
      }),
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
  presentation.open(owner as never, 'open-syn-1', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  return {
    presentation,
    dispatches,
    setBooks(nextBooks, nextStatus = {}) {
      currentBooks = nextBooks.slice();
      currentStatus = { ...nextStatus };
    },
    dispose() {
      presentation.dispose();
    },
  };
}

async function flush(rounds: number = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

test('H1-1: selecting A (1/2 downloaded) then filtering to only B or zero hits yields 0 visible selected, all 5 capabilities false, and 0 coordinator dispatches for A across all 5 actions', async () => {
  const { view: bookA, job: jobA } = makeBookA({ pausedSecondChapter: true, activeJob: false });
  const { view: bookB, job: jobB } = makeBookB({ jobStatus: 'downloading' });
  const { view: bookC } = makeBookC({ confirmed: false });
  const rows = [bookA, bookB, bookC];
  const jobs = [jobA!, jobB!];

  const harness = createHarness([bookA.book, bookB.book, bookC.book]);
  await flush();

  try {
    // Remembered selection contains Book A (confirmed, 1/2 chapters downloaded, plus paused ch2)
    const selectedBooks = [bookA.key];

    for (const view of [
      { query: 'Beta', type: 'all', state: 'all' } as const,
      { query: 'NoSuchBook', type: 'all', state: 'all' } as const,
      { query: '', type: 'manga', state: 'all' } as const,
    ]) {
      const visibleKeys = resolveVisibleSelectedBookKeys(rows, jobs, view, selectedBooks);
      const visibleTargets = resolveVisibleSelectedDownloadBooks(rows, jobs, view, selectedBooks);
      assert.deepEqual(visibleKeys, []);
      assert.deepEqual(visibleTargets, []);

      const menuState = clearFrozenChapterMenu();
      const caps = resolveFrozenChapterCapabilities(menuState, 'open-syn-1', rows, jobs, visibleTargets, view);
      assert.deepEqual(caps, {
        canDownload: false,
        canPause: false,
        canResume: false,
        canCancel: false,
        canDelete: false,
      });

      // Cannot even open batch actions sheet when 0 visible books are selected
      assert.equal(openFrozenBookMenu('open-syn-1', visibleTargets, jobs, view), undefined);

      // Even if dispatch/delete is invoked directly with visibleTargets, A is NEVER acted on across all 5 actions
      for (const action of ['download', 'resume', 'pause', 'cancel'] as const) {
        const res = dispatchFrozenChapterAction(menuState, 'open-syn-1', rows, jobs, action, visibleTargets, view);
        assert.equal(res.accepted, false);
        assert.deepEqual(res.books, []);
        if (res.books.length > 0) {
          await harness.presentation.operate('open-syn-1', action, res.books, res.chapters, () => {});
        }
      }
      const delReq = requestFrozenChapterDelete(menuState, 'open-syn-1', rows, jobs, visibleTargets, view);
      assert.equal(delReq.accepted, false);
      const delConfirm = confirmFrozenChapterDelete(delReq.nextState, 'open-syn-1', rows, jobs, visibleTargets, view);
      assert.equal(delConfirm.accepted, false);
      assert.deepEqual(delConfirm.books, []);
      if (delConfirm.books.length > 0) {
        await harness.presentation.operate('open-syn-1', 'delete', delConfirm.books, delConfirm.chapters, () => {});
      }
    }

    assert.deepEqual(harness.dispatches, []);
  } finally {
    harness.dispose();
  }
});

test('H1-2: hidden A selection survives checking B, selectAll, deselectAll, tab/state switches, and restores intact when filter clears', () => {
  const { view: bookA, job: jobA } = makeBookA({ activeJob: true });
  const { view: bookB, job: jobB } = makeBookB({ jobStatus: 'downloading' });
  const { view: bookC } = makeBookC({ confirmed: false });
  const localBook = new DownloadBookView(makeShelfBook({ sourceId: 'local', bookId: 'local-1', title: 'Local Text' }));
  localBook.ready = true;
  localBook.confirmed = true;
  const rows = [bookA, bookB, bookC, localBook];
  const jobs = [jobA!, jobB!];

  const allView = downloadInitialView();
  const hitBView = { ...allView, query: 'Beta' };
  const mangaView = { ...allView, type: 'manga' as const };
  const savedStateView = { ...allView, state: 'saved' as const };
  const activeStateView = { ...allView, state: 'active' as const };

  // Filter helper respects type, query (title+author), and state ('all'|'active'|'saved'|'missing')
  assert.deepEqual(filterDownloadBookViews(rows, jobs, savedStateView).map(r => r.book.bookId), ['book-a', 'book-c']);
  assert.deepEqual(filterDownloadBookViews(rows, jobs, activeStateView).map(r => r.book.bookId), ['book-a', 'book-b']);
  assert.deepEqual(filterDownloadBookViews(rows, jobs, { ...allView, query: 'Author Two' }).map(r => r.book.bookId), ['book-b']);
  assert.deepEqual(resolveVisibleSelectableBookKeys(rows, jobs, allView), [bookA.key, bookB.key, bookC.key]);

  // 1. User selects A in full view
  let selectedBooks = [bookA.key];

  // 2. Filter to B only -> A is hidden, visible selected count is 0
  const visibleSelectableB = resolveVisibleSelectableBookKeys(rows, jobs, hitBView);
  assert.deepEqual(visibleSelectableB, [bookB.key]);
  assert.deepEqual(resolveVisibleSelectedBookKeys(rows, jobs, hitBView, selectedBooks), []);

  // 3. Check B, then selectAll / deselectAll ONLY mutates visible B, preserving hidden A
  selectedBooks = selectedBooks.concat(bookB.key);
  assert.deepEqual(resolveVisibleSelectedBookKeys(rows, jobs, hitBView, selectedBooks), [bookB.key]);

  // Deselect all visible (B is selected -> removes B, keeps A!)
  selectedBooks = toggleVisibleSelectAllBookKeys(visibleSelectableB, selectedBooks);
  assert.deepEqual(selectedBooks, [bookA.key]);
  assert.deepEqual(resolveVisibleSelectedBookKeys(rows, jobs, hitBView, selectedBooks), []);

  // Select all visible (adds B, keeps A!)
  selectedBooks = toggleVisibleSelectAllBookKeys(visibleSelectableB, selectedBooks);
  assert.deepEqual(selectedBooks, [bookA.key, bookB.key]);
  assert.deepEqual(resolveVisibleSelectedBookKeys(rows, jobs, hitBView, selectedBooks), [bookB.key]);

  // Deselect all visible again (removes B, keeps A!)
  selectedBooks = toggleVisibleSelectAllBookKeys(visibleSelectableB, selectedBooks);
  assert.deepEqual(selectedBooks, [bookA.key]);

  // 4. Switch type/state tabs (e.g. manga, saved) then clear filter -> A restores intact!
  assert.deepEqual(resolveVisibleSelectedBookKeys(rows, jobs, mangaView, selectedBooks), []);
  assert.deepEqual(resolveVisibleSelectedBookKeys(rows, jobs, savedStateView, selectedBooks), [bookA.key]);
  assert.deepEqual(resolveVisibleSelectedBookKeys(rows, jobs, allView, selectedBooks), [bookA.key]);

  // 5. Partial selection across two visible books (B and D) with hidden A: selectAll adds D while keeping A, deselectAll removes only {B, D} while keeping A
  const bookD = new DownloadBookView(makeShelfBook({
    bookId: 'book-d',
    title: 'Beta Sequel',
    contentKind: 'manga',
    addedAt: 400,
  }));
  bookD.kind = 'manga';
  bookD.ready = true;
  bookD.confirmed = true;
  const rowsWithD = [bookA, bookB, bookC, bookD];
  const visibleBetaKeys = resolveVisibleSelectableBookKeys(rowsWithD, jobs, hitBView);
  assert.deepEqual(visibleBetaKeys, [bookB.key, bookD.key]);
  selectedBooks = [bookA.key, bookB.key];
  selectedBooks = toggleVisibleSelectAllBookKeys(visibleBetaKeys, selectedBooks);
  assert.deepEqual(selectedBooks, [bookA.key, bookB.key, bookD.key]);
  selectedBooks = toggleVisibleSelectAllBookKeys(visibleBetaKeys, selectedBooks);
  assert.deepEqual(selectedBooks, [bookA.key]);
  assert.deepEqual(resolveVisibleSelectedBookKeys(rowsWithD, jobs, allView, selectedBooks), [bookA.key]);
});

test('H1-3 (a-e): frozen batch actions & delete confirmation reject filter drift, addedAt rebuild, eligibility drift, late paint refresh, and stay deterministic on sort flip', async () => {
  const { view: bookA } = makeBookA();
  const { view: bookB, job: jobB } = makeBookB({ jobStatus: 'downloading' });
  const { view: bookC } = makeBookC({ confirmed: false });
  const rows = [bookA, bookB, bookC];
  const jobs = [jobB!];
  const allView = { query: '', type: 'all' as const, state: 'all' as const };

  const harness = createHarness([bookA.book, bookB.book, bookC.book]);
  await flush();

  try {
    const visibleSelected = resolveVisibleSelectedDownloadBooks(rows, jobs, allView, [bookA.key, bookB.key, bookC.key]);
    const openedActions = openFrozenBookMenu('open-syn-1', visibleSelected, jobs, allView)!;
    assert.ok(openedActions !== undefined);
    assert.equal(openedActions.sheet, 'actions');

    // (a) Filter/tab/search change while 'actions' sheet is open -> stale reject, 0 dispatch
    for (const driftedView of [
      { query: 'Beta', type: 'all' as const, state: 'all' as const },
      { query: '', type: 'text' as const, state: 'all' as const },
      { query: '', type: 'all' as const, state: 'saved' as const },
    ]) {
      assert.equal(reconcileFrozenChapterMenu(openedActions, 'open-syn-1', rows, jobs, driftedView).stale, true);
      for (const action of ['download', 'pause', 'resume', 'cancel'] as const) {
        const res = dispatchFrozenChapterAction(openedActions, 'open-syn-1', rows, jobs, action, visibleSelected, driftedView);
        assert.equal(res.accepted, false);
        assert.equal(res.stale, true);
        assert.deepEqual(res.books, []);
      }
      const delReq = requestFrozenChapterDelete(openedActions, 'open-syn-1', rows, jobs, visibleSelected, driftedView);
      assert.equal(delReq.accepted, false);
      assert.equal(delReq.stale, true);
    }

    // (b) Same-ID book rebuild with changed addedAt -> stale reject, 0 dispatch
    const { view: rebuiltA } = makeBookA({ addedAt: 999 });
    const rowsRebuilt = [rebuiltA, bookB, bookC];
    assert.equal(reconcileFrozenChapterMenu(openedActions, 'open-syn-1', rowsRebuilt, jobs, allView).stale, true);
    for (const action of ['download', 'pause', 'resume', 'cancel'] as const) {
      const res = dispatchFrozenChapterAction(openedActions, 'open-syn-1', rowsRebuilt, jobs, action, [rebuiltA, bookB, bookC], allView);
      assert.equal(res.accepted, false);
      assert.equal(res.stale, true);
    }
    const delReqRebuilt = requestFrozenChapterDelete(openedActions, 'open-syn-1', rowsRebuilt, jobs, [rebuiltA, bookB, bookC], allView);
    assert.equal(delReqRebuilt.accepted, false);
    assert.equal(delReqRebuilt.stale, true);

    // Also verify chapter-level menu rejects addedAt rebuild
    const chapterMenu = openFrozenChapterMenu('open-syn-1', bookA, bookA.chapters[0])!;
    assert.equal(reconcileFrozenChapterMenu(chapterMenu, 'open-syn-1', rowsRebuilt).stale, true);

    // (c) Eligibility change while 'actions' or 'delete' is open:
    // c1: B finishes downloading while 'actions' is open -> capabilities changed -> stale reject, 0 dispatch
    const { view: bookBCompleted } = makeBookB({ jobStatus: 'completed' });
    assert.equal(reconcileFrozenChapterMenu(openedActions, 'open-syn-1', [bookA, bookBCompleted, bookC], [], allView).stale, true);
    assert.equal(
      dispatchFrozenChapterAction(openedActions, 'open-syn-1', [bookA, bookBCompleted, bookC], [], 'pause', [bookA, bookBCompleted, bookC], allView).stale,
      true,
    );
    // c2: B pauses while 'actions' is open -> stale reject
    const { view: bookBPaused, job: jobBPaused } = makeBookB({ jobStatus: 'paused' });
    assert.equal(
      dispatchFrozenChapterAction(openedActions, 'open-syn-1', [bookA, bookBPaused, bookC], [jobBPaused!], 'resume', [bookA, bookBPaused, bookC], allView).stale,
      true,
    );
    // c3: Unconfirmed C flips to confirmed=true while 'actions' is open -> stale reject (no silent expansion)
    const { view: bookCConfirmed } = makeBookC({ confirmed: true });
    assert.equal(reconcileFrozenChapterMenu(openedActions, 'open-syn-1', [bookA, bookB, bookCConfirmed], jobs, allView).stale, true);

    // c4: Open delete confirmation on [A, B, C] (only A is eligible for delete), then B completes -> delete confirmation rejects as stale!
    const validDelReq = requestFrozenChapterDelete(openedActions, 'open-syn-1', rows, jobs, visibleSelected, allView);
    assert.equal(validDelReq.accepted, true);
    assert.equal(validDelReq.nextState.sheet, 'delete');
    assert.equal(validDelReq.nextState.deleteBookCount, 1);
    assert.equal(
      reconcileFrozenChapterMenu(validDelReq.nextState, 'open-syn-1', [bookA, bookBCompleted, bookC], [], allView).stale,
      true,
    );
    const driftedDelConfirm = confirmFrozenChapterDelete(
      validDelReq.nextState,
      'open-syn-1',
      [bookA, bookBCompleted, bookC],
      [],
      [bookA, bookBCompleted, bookC],
      allView,
    );
    assert.equal(driftedDelConfirm.accepted, false);
    assert.equal(driftedDelConfirm.stale, true);

    // (d) Sort order flip (rows reversed / sortTitle toggled, same visible set & identities) -> deterministic verified targets without expanding or swapping
    const reversedRows = [bookC, bookB, bookA];
    const sortedForTitle = resolveVisibleSelectedDownloadBooks(reversedRows, jobs, allView, [bookA.key, bookB.key, bookC.key], true);
    assert.deepEqual(sortedForTitle.map(b => b.book.bookId), ['book-a', 'book-b', 'book-c']);
    assert.equal(reconcileFrozenChapterMenu(openedActions, 'open-syn-1', reversedRows, jobs, allView).stale, false);
    assert.equal(reconcileFrozenChapterMenu(validDelReq.nextState, 'open-syn-1', reversedRows, jobs, allView).stale, false);

    // Valid delete confirm after sort flip executes ONLY on book-a (never book-b or unconfirmed book-c)
    const validConfirmAfterSort = confirmFrozenChapterDelete(
      validDelReq.nextState,
      'open-syn-1',
      reversedRows,
      jobs,
      sortedForTitle,
      allView,
    );
    assert.equal(validConfirmAfterSort.accepted, true);
    assert.deepEqual(validConfirmAfterSort.books.map(b => b.book.bookId), ['book-a']);
    await harness.presentation.operate('open-syn-1', 'delete', validConfirmAfterSort.books, validConfirmAfterSort.chapters, () => {});
    assert.deepEqual(harness.dispatches.map(d => ({ action: d.action, bookId: d.bookId })), [
      { action: 'delete', bookId: 'book-a' },
    ]);

    // (e) Late async paint.rows refresh via SharedDownloadPresentation:
    // Freeze actions on current paint.rows, then background reload changes book-a's catalogVersion & addedAt
    harness.dispatches.length = 0;
    const beforeRefreshRows = harness.presentation.paint.rows;
    const frozenBeforeRefresh = openFrozenBookMenu(
      'open-syn-1',
      resolveVisibleSelectedDownloadBooks(beforeRefreshRows, harness.presentation.paint.jobs, allView, [downloadKey('synthetic-src', 'book-a')]),
      harness.presentation.paint.jobs,
      allView,
    )!;
    assert.ok(frozenBeforeRefresh !== undefined);

    harness.setBooks(
      [
        makeShelfBook({ bookId: 'book-a', title: 'Alpha Chronicles', addedAt: 555 }),
        bookB.book,
      ],
      {
        'book-a': {
          sourceId: 'synthetic-src',
          bookId: 'book-a',
          tocAvailable: true,
          catalogVersion: 'cat-book-a-v2',
          chapters: [
            { chapterIndex: 0, title: 'Ch 1', url: 'https://synthetic.test/book-a/0', state: 'completed', cachedBytes: 64 },
          ],
        },
      },
    );
    await harness.presentation.reload('open-syn-1');
    const afterRefreshRows = harness.presentation.paint.rows;
    assert.equal(reconcileFrozenChapterMenu(frozenBeforeRefresh, 'open-syn-1', afterRefreshRows, harness.presentation.paint.jobs, allView).stale, true);
    const lateDispatch = dispatchFrozenChapterAction(
      frozenBeforeRefresh,
      'open-syn-1',
      afterRefreshRows,
      harness.presentation.paint.jobs,
      'download',
      afterRefreshRows,
      allView,
    );
    assert.equal(lateDispatch.accepted, false);
    assert.equal(lateDispatch.stale, true);
    assert.deepEqual(harness.dispatches, []);

    // (f) Dock quick action & single-book menu under filter: hidden A never dispatched even if passed in fallbackBooks;
    // single-book menu opened under state='active' rejects when bookB drops out of 'active'
    const { view: activeA, job: activeJobA } = makeBookA({ activeJob: true });
    const { view: activeB, job: activeJobB } = makeBookB({ jobStatus: 'downloading' });
    const activeOnlyMangaView = { query: '', type: 'manga' as const, state: 'active' as const };
    const quickPause = dispatchFrozenChapterAction(
      clearFrozenChapterMenu(),
      'open-syn-1',
      [activeA, activeB],
      [activeJobA!, activeJobB!],
      'pause',
      [activeA, activeB],
      activeOnlyMangaView,
    );
    assert.equal(quickPause.accepted, true);
    assert.deepEqual(quickPause.books.map(b => b.book.bookId), ['book-b']);
    harness.dispatches.length = 0;
    await harness.presentation.operate('open-syn-1', 'pause', quickPause.books, quickPause.chapters, () => {});
    assert.deepEqual(harness.dispatches.map(d => ({ action: d.action, bookId: d.bookId })), [
      { action: 'pause', bookId: 'book-b' },
    ]);

    const singleBookMenu = openFrozenBookMenu('open-syn-1', [activeB], [activeJobB!], activeOnlyMangaView, activeB.key)!;
    assert.ok(singleBookMenu !== undefined);
    const { view: finishedB } = makeBookB({ jobStatus: 'completed' });
    assert.equal(
      reconcileFrozenChapterMenu(singleBookMenu, 'open-syn-1', [activeA, finishedB], [activeJobA!], activeOnlyMangaView).stale,
      true,
    );
    harness.dispatches.length = 0;
    const singleBookPostFinish = dispatchFrozenChapterAction(
      singleBookMenu,
      'open-syn-1',
      [activeA, finishedB],
      [activeJobA!],
      'delete',
      [finishedB],
      activeOnlyMangaView,
    );
    assert.equal(singleBookPostFinish.accepted, false);
    assert.equal(singleBookPostFinish.stale, true);
    assert.deepEqual(harness.dispatches, []);
  } finally {
    harness.dispose();
  }
});
