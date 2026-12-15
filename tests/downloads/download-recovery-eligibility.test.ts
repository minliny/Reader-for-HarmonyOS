import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { SharedDownloadAction, SharedDownloadJob } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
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

const { DownloadBookView, DownloadChapter, downloadKey } =
  await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const {
  clearFrozenChapterMenu,
  confirmFrozenChapterDelete,
  dispatchFrozenChapterAction,
  freezeDownloadRangeDialog,
  openFrozenChapterMenu,
  requestFrozenChapterDelete,
  resolveFrozenChapterCapabilities,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadChapterSelection.ts');
const { SharedDownloadPresentation } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
hooks.deregister();

function makeBook(index: number): ShelfBook {
  return {
    sourceId: 's1',
    bookId: `b${index}`,
    title: `Book ${index}`,
    author: `Author ${index}`,
    contentKind: 'text',
    addedAt: 1000 - index,
    lastReadAt: 2000 - index,
    sortIndex: index,
  };
}

function makeStatus(sourceId: string, bookId: string, chapters?: Array<{
  chapterIndex: number;
  title: string;
  url: string;
  state: string;
  cachedBytes: number;
}>): JsonObject {
  return {
    sourceId,
    bookId,
    tocAvailable: true,
    catalogVersion: `cat-${bookId}`,
    chapters: (chapters ?? [
      { chapterIndex: 0, title: '第1章', url: `https://example.test/${bookId}/0`, state: 'completed', cachedBytes: 128 },
      { chapterIndex: 1, title: '第2章', url: `https://example.test/${bookId}/1`, state: 'missing', cachedBytes: 0 },
    ]) as unknown as JsonObject[],
  };
}

function createOwner(options: {
  books: ShelfBook[];
  shouldFailShelfList?: () => boolean;
  onStatus?: (sourceId: string, bookId: string) => Promise<JsonObject> | JsonObject;
  onOperate?: (action: SharedDownloadAction, bookId: string) => void;
}) {
  const handleRequest = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    if (method === 'bookshelf.list') {
      if (options.shouldFailShelfList?.()) {
        throw new Error('SHELF_LIST_UNAVAILABLE');
      }
      const offset = Number(params['offset'] ?? 0);
      const limit = Number(params['limit'] ?? 48);
      const page = options.books.slice(offset, offset + limit);
      return {
        type: 'result',
        protocolVersion: 1,
        requestId: 1,
        data: {
          books: page as unknown as JsonObject[],
          total: options.books.length,
          unfilteredTotal: options.books.length,
          unfilteredOnlineTotal: options.books.length,
          offset,
          changed: false,
          projectionRevision: 'rev-1',
        },
      };
    }
    if (method === 'bookshelf.get') {
      const book = options.books.find(item => item.sourceId === params.sourceId && item.bookId === params.bookId);
      return { type: 'result', protocolVersion: 1, requestId: 3, data: { book: (book as JsonObject | undefined) ?? null } };
    }
    if (method === 'cache.book.status') {
      const sourceId = String(params['sourceId'] ?? '');
      const bookId = String(params['bookId'] ?? '');
      const data = options.onStatus ? await options.onStatus(sourceId, bookId) : makeStatus(sourceId, bookId);
      return { type: 'result', protocolVersion: 1, requestId: 2, data };
    }
    throw new Error(`Unexpected request: ${method}`);
  };

  return {
    supportsCoreCapability: (): boolean => true,
    currentLibraryActivationChecker: (): (() => boolean) => (): boolean => true,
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
        jobs: (): SharedDownloadJob[] => [],
        books: () => [],
        snapshot: () => ({ books: [], jobs: [], restoring: false, error: '' }),
        subscribe: () => () => {},
        operate: async (action: SharedDownloadAction, req: { book: ShelfBook }) => {
          options.onOperate?.(action, req.book.bookId);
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
  };
}

async function flush(rounds: number = 15): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

test('R1-E #1a: warm reopen with bookshelf.list failure preserves cached books/chapters, surfaces refreshRecovery, gates chapter actions, and recovers on retry', async () => {
  const books = [makeBook(0), makeBook(1)];
  let failShelfList = false;
  const owner = createOwner({
    books,
    shouldFailShelfList: () => failShelfList,
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'open-1', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flush();

  assert.equal(presentation.paint.rows.length, 2);
  assert.equal(presentation.paint.rows.every((r) => r.confirmed && r.ready && r.chapters.length === 2), true);
  assert.equal(presentation.paint.error, '');
  assert.equal(presentation.refreshRecovery.visible, false);

  // Exit and reopen same library while bookshelf.list fails
  presentation.retire();
  failShelfList = true;
  presentation.open(owner as never, 'reopen-1', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  assert.equal(presentation.paint.loading, false, 'warm reopen must not flash empty loading state');
  assert.equal(presentation.paint.rows.length, 2);
  await flush();

  assert.equal(presentation.paint.loading, false);
  assert.equal(presentation.paint.rows.length, 2, 'cached books must remain displayed on refresh failure');
  assert.equal(presentation.paint.rows[0].chapters.length, 2, 'cached chapters must remain displayed');
  assert.equal(presentation.paint.rows[1].chapters.length, 2);
  assert.equal(presentation.paint.rows.every((r) => !r.confirmed), true, 'cached rows must stay confirmed=false');
  assert.ok(presentation.paint.error.length > 0, 'paint.error must be non-empty when bookshelf.list fails');
  assert.equal(presentation.refreshRecovery.visible, true, 'refreshRecovery must be visible when cached list refresh fails');
  assert.equal(presentation.refreshRecovery.canRetry, true);
  assert.equal(presentation.refreshRecovery.message, presentation.paint.error);
  assert.equal(openFrozenChapterMenu('reopen-1', presentation.paint.rows[0], presentation.paint.rows[0].chapters[0]), undefined);
  assert.equal(freezeDownloadRangeDialog('reopen-1', presentation.paint.rows[0]), undefined);

  // Stale generation retry must be ignored
  const gen = presentation.refreshRecovery.generation;
  await presentation.retryRefresh('reopen-1', gen - 1);
  assert.equal(presentation.refreshRecovery.visible, true);

  // Valid generation retry retains the notice with busy=true while bookshelf.list is pending, then clears on success
  failShelfList = false;
  let releaseRetryShelf!: () => void;
  const retryGate = new Promise<void>((resolve) => {
    releaseRetryShelf = resolve;
  });
  const baseRequest = owner.request;
  let gatedOnce = false;
  owner.request = async (method: string, params: JsonObject = {}) => {
    if (method === 'bookshelf.list' && !gatedOnce) {
      gatedOnce = true;
      await retryGate;
    }
    return baseRequest(method, params);
  };
  const retryPromise = presentation.retryRefresh('reopen-1', gen);
  await flush(4);
  assert.equal(presentation.refreshRecovery.visible, true, 'recovery notice must remain visible during explicit re-read');
  assert.equal(presentation.refreshRecovery.generation, gen);
  assert.equal(presentation.refreshRecoveryBusy, true);
  releaseRetryShelf();
  await retryPromise;
  assert.equal(presentation.paint.error, '');
  assert.equal(presentation.refreshRecovery.visible, false);
  assert.equal(presentation.refreshRecoveryBusy, false);
  assert.equal(presentation.paint.rows.every((r) => r.confirmed), true);
  assert.notEqual(openFrozenChapterMenu('reopen-1', presentation.paint.rows[0], presentation.paint.rows[0].chapters[0]), undefined);

  presentation.dispose();
});

test('R1-E #1c: detailRecoveries snapshots per-book status error, rejects stale retryDetailRefresh generation, retains busy during retry, and clears on recovery', async () => {
  const books = [makeBook(0)];
  const key0 = downloadKey('s1', 'b0');
  let failStatus = false;
  let statusGate: Promise<void> | undefined;
  let releaseStatus: (() => void) | undefined;
  const owner = createOwner({
    books,
    onStatus: async (sourceId, bookId) => {
      if (statusGate !== undefined) await statusGate;
      if (failStatus) throw new Error('STATUS_FAIL');
      return makeStatus(sourceId, bookId);
    },
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'detail-rec-1', () => true, { kind: 'fresh', detailKey: key0 }, undefined, () => {});
  await flush();
  assert.equal(presentation.detailRecoveries.get(key0), undefined);

  // Per-book status fails on reload while cached chapters are retained
  failStatus = true;
  await presentation.reload('detail-rec-1');
  const failedEntry = presentation.detailRecoveries.get(key0);
  assert.ok(failedEntry !== undefined, 'detailRecoveries must expose per-book status failure');
  assert.equal(failedEntry.view.visible, true);
  assert.equal(failedEntry.view.canRetry, true);
  assert.equal(failedEntry.busy, false);

  // Stale generation retry must be ignored
  const gen = failedEntry.view.generation;
  await presentation.retryDetailRefresh('detail-rec-1', key0, gen - 1);
  assert.equal(presentation.detailRecoveries.get(key0)?.view.generation, gen);

  // Valid retry retains notice with busy=true while in-flight, then clears on success
  failStatus = false;
  statusGate = new Promise<void>((resolve) => { releaseStatus = resolve; });
  const retryPromise = presentation.retryDetailRefresh('detail-rec-1', key0, gen);
  await flush(4);
  const inFlight = presentation.detailRecoveries.get(key0);
  assert.ok(inFlight !== undefined && inFlight.view.visible && inFlight.busy);
  assert.equal(inFlight.view.canRetry, false);
  releaseStatus?.();
  await retryPromise;
  assert.equal(presentation.detailRecoveries.get(key0), undefined);
  assert.equal(presentation.paint.rows[0].confirmed, true);

  presentation.dispose();
});

test('R1-E #2: mixed confirmation select-all keeps canDownload/canDelete 100% consistent with execution acceptance and strictly excludes unconfirmed books', async () => {
  const books = [makeBook(0), makeBook(1)];
  let failBook1Status = false;
  const operated: Array<{ action: SharedDownloadAction; bookId: string }> = [];
  const owner = createOwner({
    books,
    onStatus: (sourceId, bookId) => {
      if (bookId === 'b1' && failBook1Status) {
        return Promise.reject(new Error('BOOK_1_STATUS_FAILED'));
      }
      return makeStatus(sourceId, bookId);
    },
    onOperate: (action, bookId) => {
      operated.push({ action, bookId });
    },
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'mixed-open', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flush();
  assert.equal(presentation.paint.rows.every((r) => r.confirmed), true);

  // Reload where b0 succeeds (confirmed=true) and b1 fails (confirmed=false, keeps cached chapters)
  failBook1Status = true;
  await presentation.reload('mixed-open');
  const rows = presentation.paint.rows;
  const b0 = rows.find((r) => r.book.bookId === 'b0')!;
  const b1 = rows.find((r) => r.book.bookId === 'b1')!;
  assert.equal(b0.confirmed, true);
  assert.equal(b1.confirmed, false);
  assert.equal(b1.saved(), 1, 'cached saved progress preserved on failed status');

  // Simulate select-all across both books ([b0, b1])
  const selectedAll = [b0, b1];
  const menuState = clearFrozenChapterMenu();
  const caps = resolveFrozenChapterCapabilities(menuState, 'mixed-open', rows, [], selectedAll);
  assert.equal(caps.canDownload, true);
  assert.equal(caps.canDelete, true);

  // 1. Download action must be accepted (no false stale rejection) and must ONLY target confirmed b0
  const downloadDispatch = dispatchFrozenChapterAction(menuState, 'mixed-open', rows, [], 'download', selectedAll);
  assert.equal(downloadDispatch.stale, false, 'mixed select-all must never fail with stale "目录已更新，请重新选择"');
  assert.equal(downloadDispatch.accepted, caps.canDownload, 'dispatch accepted must match caps.canDownload');
  assert.deepEqual(downloadDispatch.books.map((b) => b.book.bookId), ['b0'], 'unconfirmed b1 must not be authorized for download');

  const feedbacks: string[] = [];
  await presentation.operate('mixed-open', 'download', downloadDispatch.books, downloadDispatch.chapters, (m) => feedbacks.push(m));
  assert.deepEqual(feedbacks, []);
  assert.deepEqual(operated, [{ action: 'download', bookId: 'b0' }]);

  // 2. Delete flow (request + confirm) must be accepted and must ONLY delete confirmed b0
  const deleteReq = requestFrozenChapterDelete(menuState, 'mixed-open', rows, [], selectedAll);
  assert.equal(deleteReq.stale, false);
  assert.equal(deleteReq.accepted, caps.canDelete, 'requestDelete accepted must match caps.canDelete');

  const deleteConfirm = confirmFrozenChapterDelete(deleteReq.nextState, 'mixed-open', rows, [], selectedAll);
  assert.equal(deleteConfirm.stale, false);
  assert.equal(deleteConfirm.accepted, true);
  assert.deepEqual(deleteConfirm.books.map((b) => b.book.bookId), ['b0'], 'unconfirmed b1 must not be authorized for delete');

  operated.length = 0;
  await presentation.operate('mixed-open', 'delete', deleteConfirm.books, deleteConfirm.chapters, (m) => feedbacks.push(m));
  assert.deepEqual(feedbacks, []);
  assert.deepEqual(operated, [{ action: 'delete', bookId: 'b0' }]);

  // 3. If confirmed b0 has NO deletable chapters, unconfirmed b1 (even with cached saved=1) must NOT enable canDelete
  const b0NoSaved = new DownloadBookView(makeBook(0));
  b0NoSaved.ready = true;
  b0NoSaved.confirmed = true;
  b0NoSaved.chapters = [
    new DownloadChapter(0, '第1章', 'https://example.test/b0/0', true, 'missing', false),
  ];
  const mixedNoDeleteCaps = resolveFrozenChapterCapabilities(menuState, 'mixed-open', [b0NoSaved, b1], [], [b0NoSaved, b1]);
  assert.equal(mixedNoDeleteCaps.canDelete, false, 'unconfirmed b1 must not grant canDelete');
  assert.equal(mixedNoDeleteCaps.canDownload, true);
  const rejectedDeleteReq = requestFrozenChapterDelete(menuState, 'mixed-open', [b0NoSaved, b1], [], [b0NoSaved, b1]);
  assert.equal(rejectedDeleteReq.accepted, false);
  assert.equal(rejectedDeleteReq.stale, false);

  // 4. If b1 later becomes confirmed BEFORE confirmFrozenChapterDelete, confirmation must reject as stale rather than silently deleting b1
  const b1NowConfirmed = new DownloadBookView(b1.book);
  b1NowConfirmed.ready = true;
  b1NowConfirmed.confirmed = true;
  b1NowConfirmed.chapters = b1.chapters;
  const driftedConfirm = confirmFrozenChapterDelete(deleteReq.nextState, 'mixed-open', [b0, b1NowConfirmed], [], [b0, b1NowConfirmed]);
  assert.equal(driftedConfirm.accepted, false);
  assert.equal(driftedConfirm.stale, true);

  presentation.dispose();
});

test('R2-E #1: 3-book mixed selection computes per-book × per-action targets identically across capabilities, delete confirmation, and coordinator dispatch for all 5 actions', async () => {
  const bookA = makeBook(0); // confirmed, completed -> delete only
  const bookB = makeBook(1); // confirmed, active downloading without local content -> pause/cancel only
  const bookC = makeBook(2); // unconfirmed without live job -> none of the 5 actions
  const bookD = makeBook(3); // confirmed, missing chapter -> download only
  const bookE = makeBook(4); // confirmed, paused job -> resume/cancel (and pause=false if no active chapter)

  const keyB = downloadKey('s1', 'b1');
  const keyE = downloadKey('s1', 'b4');

  const operated: Array<{ action: SharedDownloadAction; bookId: string }> = [];
  const owner = createOwner({
    books: [bookA, bookB, bookC, bookD, bookE],
    onOperate: (action, bookId) => {
      operated.push({ action, bookId });
    },
  });

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'r2e-open', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flush();

  const viewA = new DownloadBookView(bookA);
  viewA.ready = true;
  viewA.confirmed = true;
  viewA.catalogVersion = 'cat-a';
  viewA.chapters = [
    new DownloadChapter(0, '第1章', 'https://example.test/b0/0', true, 'completed', true),
  ];

  const viewB = new DownloadBookView(bookB);
  viewB.ready = true;
  viewB.confirmed = true;
  viewB.catalogVersion = 'cat-b';
  viewB.chapters = [
    new DownloadChapter(0, '第1章', 'https://example.test/b1/0', true, 'inProgress', false, false),
  ];
  const jobB: SharedDownloadJob = {
    key: keyB,
    sourceId: 's1',
    bookId: 'b1',
    book: bookB,
    status: 'downloading',
    requestedIndexes: [0],
    retainedIndexes: [],
    pausedIndexes: [],
    completedChapters: 0,
    processedChapters: 0,
    totalChapters: 1,
    error: '',
    revision: 1,
  };

  // Unconfirmed book C with stale cached completed/queued/paused chapters and NO live job
  const viewC = new DownloadBookView(bookC);
  viewC.ready = true;
  viewC.confirmed = false;
  viewC.catalogVersion = 'cat-c';
  viewC.chapters = [
    new DownloadChapter(0, '第1章', 'https://example.test/b2/0', true, 'completed', true),
    new DownloadChapter(1, '第2章', 'https://example.test/b2/1', true, 'queued', false),
    new DownloadChapter(2, '第3章', 'https://example.test/b2/2', true, 'paused', false),
  ];

  const viewD = new DownloadBookView(bookD);
  viewD.ready = true;
  viewD.confirmed = true;
  viewD.catalogVersion = 'cat-d';
  viewD.chapters = [
    new DownloadChapter(0, '第1章', 'https://example.test/b3/0', true, 'missing', false),
  ];

  const viewE = new DownloadBookView(bookE);
  viewE.ready = true;
  viewE.confirmed = true;
  viewE.catalogVersion = 'cat-e';
  viewE.chapters = [
    new DownloadChapter(0, '第1章', 'https://example.test/b4/0', true, 'paused', false),
  ];
  const jobE: SharedDownloadJob = {
    key: keyE,
    sourceId: 's1',
    bookId: 'b4',
    book: bookE,
    status: 'paused',
    requestedIndexes: [0],
    retainedIndexes: [],
    pausedIndexes: [0],
    completedChapters: 0,
    processedChapters: 0,
    totalChapters: 1,
    error: '',
    revision: 1,
  };

  const menuState = clearFrozenChapterMenu();

  // Part 1: Exact 3-book mixed selection [A, B, C]
  const rowsABC = [viewA, viewB, viewC];
  const jobsABC = [jobB];
  const capsABC = resolveFrozenChapterCapabilities(menuState, 'r2e-open', rowsABC, jobsABC, rowsABC);
  assert.deepEqual(capsABC, {
    canDownload: false,
    canPause: true,
    canResume: false,
    canCancel: true,
    canDelete: true,
  });

  // Delete on [A, B, C] must ONLY target A (never pass downloading B to coordinator, which maps delete->cancel!)
  const delReqABC = requestFrozenChapterDelete(menuState, 'r2e-open', rowsABC, jobsABC, rowsABC);
  assert.equal(delReqABC.accepted, true);
  assert.equal(delReqABC.stale, false);
  assert.equal(delReqABC.nextState.deleteBookCount, 1);

  const delConfirmABC = confirmFrozenChapterDelete(delReqABC.nextState, 'r2e-open', rowsABC, jobsABC, rowsABC);
  assert.equal(delConfirmABC.accepted, true);
  assert.equal(delConfirmABC.stale, false);
  assert.deepEqual(delConfirmABC.books.map((b) => b.book.bookId), ['b0']);
  operated.length = 0;
  await presentation.operate('r2e-open', 'delete', delConfirmABC.books, delConfirmABC.chapters, () => {});
  assert.deepEqual(operated, [{ action: 'delete', bookId: 'b0' }]);

  // Pause & Cancel on [A, B, C] must ONLY target B
  for (const action of ['pause', 'cancel'] as const) {
    const dispatched = dispatchFrozenChapterAction(menuState, 'r2e-open', rowsABC, jobsABC, action, rowsABC);
    assert.equal(dispatched.accepted, true, `${action} must be accepted`);
    assert.deepEqual(dispatched.books.map((b) => b.book.bookId), ['b1'], `${action} must target only B`);
    operated.length = 0;
    await presentation.operate('r2e-open', action, dispatched.books, dispatched.chapters, () => {});
    assert.deepEqual(operated, [{ action, bookId: 'b1' }]);
  }

  // Download & Resume on [A, B, C] must be rejected (unconfirmed C must not grant download or resume)
  for (const action of ['download', 'resume'] as const) {
    const dispatched = dispatchFrozenChapterAction(menuState, 'r2e-open', rowsABC, jobsABC, action, rowsABC);
    assert.equal(dispatched.accepted, false, `${action} must be rejected when only C has stale cached status`);
    assert.deepEqual(dispatched.books, []);
  }

  // Part 2: Full 5-action per-book scoping across [A, B, C, D, E]
  const rowsAll = [viewA, viewB, viewC, viewD, viewE];
  const jobsAll = [jobB, jobE];
  const capsAll = resolveFrozenChapterCapabilities(menuState, 'r2e-open', rowsAll, jobsAll, rowsAll);
  assert.deepEqual(capsAll, {
    canDownload: true,
    canPause: true,
    canResume: true,
    canCancel: true,
    canDelete: true,
  });
  const expectedByAction: Record<SharedDownloadAction, string[]> = {
    download: ['b3', 'b4'],
    pause: ['b1'],
    resume: ['b4'],
    cancel: ['b1', 'b4'],
    delete: ['b0'],
  };
  for (const action of ['download', 'pause', 'resume', 'cancel'] as const) {
    const dispatched = dispatchFrozenChapterAction(menuState, 'r2e-open', rowsAll, jobsAll, action, rowsAll);
    assert.equal(dispatched.accepted, true, `${action} must be accepted on [A,B,C,D,E]`);
    assert.deepEqual(dispatched.books.map((b) => b.book.bookId), expectedByAction[action]);
    operated.length = 0;
    await presentation.operate('r2e-open', action, dispatched.books, dispatched.chapters, () => {});
    assert.deepEqual(operated, expectedByAction[action].map((bookId) => ({ action, bookId })));
  }

  // Part 3: Unconfirmed C alone (without live job) must be rejected for all 5 actions
  const capsC = resolveFrozenChapterCapabilities(menuState, 'r2e-open', [viewC], [], [viewC]);
  assert.deepEqual(capsC, {
    canDownload: false,
    canPause: false,
    canResume: false,
    canCancel: false,
    canDelete: false,
  });
  for (const action of ['download', 'pause', 'resume', 'cancel', 'delete'] as const) {
    const dispatched = dispatchFrozenChapterAction(menuState, 'r2e-open', [viewC], [], action, [viewC]);
    assert.equal(dispatched.accepted, false, `unconfirmed C without live job must reject ${action}`);
    assert.deepEqual(dispatched.books, []);
  }

  // Part 4: Confirm-time eligibility drift (B finishes downloading and gains saved chapter before confirm) must reject as stale
  const viewBCompleted = new DownloadBookView(bookB);
  viewBCompleted.ready = true;
  viewBCompleted.confirmed = true;
  viewBCompleted.catalogVersion = 'cat-b';
  viewBCompleted.chapters = [
    new DownloadChapter(0, '第1章', 'https://example.test/b1/0', true, 'completed', true),
  ];
  const driftedDelete = confirmFrozenChapterDelete(
    delReqABC.nextState,
    'r2e-open',
    [viewA, viewBCompleted, viewC],
    [],
    [viewA, viewBCompleted, viewC],
  );
  assert.equal(driftedDelete.accepted, false);
  assert.equal(driftedDelete.stale, true);
  assert.deepEqual(driftedDelete.books, []);

  // Part 5: Unconfirmed book with a live job must derive pause/resume/cancel from the live job ONLY,
  // never from stale cached book.chapters (neither falsely granting nor suppressing canResume).
  const stalePausedCache = new DownloadBookView(bookC);
  stalePausedCache.ready = true;
  stalePausedCache.confirmed = false;
  stalePausedCache.chapters = [
    new DownloadChapter(0, '第1章', 'https://example.test/b2/0', true, 'paused', false),
  ];
  const emptyPausedJob: SharedDownloadJob = {
    key: downloadKey('s1', 'b2'),
    sourceId: 's1',
    bookId: 'b2',
    book: bookC,
    status: 'paused',
    requestedIndexes: [],
    retainedIndexes: [],
    pausedIndexes: [],
    completedChapters: 0,
    processedChapters: 0,
    totalChapters: 0,
    error: '',
    revision: 2,
  };
  const capsEmptyPausedJob = resolveFrozenChapterCapabilities(
    menuState,
    'r2e-open',
    [stalePausedCache],
    [emptyPausedJob],
    [stalePausedCache],
  );
  assert.equal(capsEmptyPausedJob.canResume, false, 'stale cached paused chapter must not grant canResume when live paused job has empty pausedIndexes');
  assert.equal(
    dispatchFrozenChapterAction(menuState, 'r2e-open', [stalePausedCache], [emptyPausedJob], 'resume', [stalePausedCache]).accepted,
    false,
  );

  const staleSavedCache = new DownloadBookView(bookC);
  staleSavedCache.ready = true;
  staleSavedCache.confirmed = false;
  staleSavedCache.chapters = [
    new DownloadChapter(0, '第1章', 'https://example.test/b2/0', true, 'completed', true),
  ];
  const failedLiveJob: SharedDownloadJob = {
    ...emptyPausedJob,
    status: 'failed',
    requestedIndexes: [0],
    totalChapters: 1,
  };
  const capsFailedJob = resolveFrozenChapterCapabilities(
    menuState,
    'r2e-open',
    [staleSavedCache],
    [failedLiveJob],
    [staleSavedCache],
  );
  assert.equal(capsFailedJob.canResume, true, 'stale cached saved=true must not suppress canResume for live failed job');
  assert.equal(
    dispatchFrozenChapterAction(menuState, 'r2e-open', [staleSavedCache], [failedLiveJob], 'resume', [staleSavedCache]).accepted,
    true,
  );

  presentation.dispose();
});
