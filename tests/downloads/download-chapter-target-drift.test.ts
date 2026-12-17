import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { SharedDownloadAction } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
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

const { DownloadBookView, DownloadChapter } =
  await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const {
  downloadDeleteIdentity,
  isSharedDownloadActionAllowed,
  resolveSharedDownloadActionCapabilities,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
const {
  clearFrozenChapterMenu,
  confirmFrozenChapterDelete,
  dispatchFrozenChapterAction,
  freezeDownloadRangeDialog,
  openFrozenChapterMenu,
  reconcileFrozenChapterMenu,
  requestFrozenChapterDelete,
  resolveFrozenChapterCapabilities,
  resolveFrozenChapterRead,
  resolveFrozenDownloadRange,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadChapterSelection.ts');
const { SharedDownloadCoordinator } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { SharedDownloadPresentation } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

const SHELF_BOOK: ShelfBook = {
  sourceId: 'source-1',
  bookId: 'book-1',
  title: 'Target Drift Book',
  author: 'Author',
  contentKind: 'text',
  addedAt: 100,
};

function makeChapters(count: number, suffix: string, savedIndexes: ReadonlySet<number> = new Set()): InstanceType<typeof DownloadChapter>[] {
  return Array.from({ length: count }, (_v, index) => {
    const saved = savedIndexes.has(index);
    return new DownloadChapter(
      index,
      `第${index + 1}章 (${suffix})`,
      `https://example.test/ch/${suffix}/${index}`,
      true,
      saved ? 'completed' : 'queued',
      saved,
      false,
      `m-${suffix}-${index}`,
    );
  });
}

test('opening menu on chapter 10 (A), refreshing catalog so chapter 10 becomes B, rejects download/pause/resume/cancel/delete/read without operating on B', async () => {
  const operated: Array<{ action: SharedDownloadAction; chapterIds: string[]; expectedCatalogVersion?: string }> = [];
  const coordinatorStub = {
    jobs: () => [],
    books: () => [],
    snapshot: () => ({ jobs: [], error: '' }),
    subscribe: () => () => {},
    operate: async (
      action: SharedDownloadAction,
      request: { expectedChapters?: Array<{ chapterId: string }>; expectedCatalogVersion?: string },
    ) => {
      operated.push({
        action,
        chapterIds: (request.expectedChapters ?? []).map(c => c.chapterId),
        expectedCatalogVersion: request.expectedCatalogVersion,
      });
    },
  };
  const storageStub = {
    completedBooks: async () => [],
    summary: async () => ({}),
    readPolicy: async () => ({ capacityBytes: 256 * 1024 * 1024, expiryDays: 30 }),
  };
  const ownerStub = {
    downloads: {
      getDownloadCoordinator: () => coordinatorStub,
      getDownloadStorageGateway: () => storageStub,
    },
    imageResources: createReadingImageResourcesFixture(),
    request: async (_method: string, _params?: JsonObject): Promise<ReaderCoreResultEvent> => ({
      protocolVersion: 1,
      requestId: 1,
      type: 'result',
      data: { books: [] },
    }),
  };

  const presentation = new SharedDownloadPresentation();
  presentation.open(
    ownerStub as never,
    'open-1',
    () => true,
    { kind: 'push', detailKey: '' },
    undefined,
    () => {},
  );

  // Initial catalog: chapter 10 is A (saved & navigable).
  const bookA = new DownloadBookView(SHELF_BOOK);
  bookA.ready = true;
  bookA.confirmed = true;
  bookA.catalogVersion = 'cat-v1';
  bookA.chapters = makeChapters(15, 'A', new Set([10]));

  // User opens action menu on chapter 10 (A) -> freezes full identity.
  const opened = openFrozenChapterMenu('open-1', bookA, bookA.chapters[10]);
  assert.ok(opened !== undefined);
  assert.equal(opened.sheet, 'actions');
  assert.equal(opened.frozenChapters?.chapters[0]?.chapterId, 'https://example.test/ch/A/10');
  assert.equal(opened.frozenChapters?.catalogVersion, 'cat-v1');

  const capsBefore = resolveFrozenChapterCapabilities(opened, 'open-1', [bookA], [], [bookA]);
  assert.equal(capsBefore.canDelete, true);

  // Catalog refreshes so chapter 10 becomes B (`https://example.test/ch/B/10`).
  const bookB = new DownloadBookView(SHELF_BOOK);
  bookB.ready = true;
  bookB.confirmed = true;
  bookB.catalogVersion = 'cat-v2';
  bookB.chapters = makeChapters(15, 'B', new Set([10]));
  bookB.chapters[10] = new DownloadChapter(10, '第11章 (B)', 'https://example.test/ch/B/10', true, 'queued', false, false, 'm-B-10');

  // Capabilities must not leak B's actions, and reconcile closes the stale menu.
  assert.deepEqual(resolveFrozenChapterCapabilities(opened, 'open-1', [bookB], [], [bookB]), {
    canDownload: false,
    canPause: false,
    canResume: false,
    canCancel: false,
    canDelete: false,
  });
  const reconciled = reconcileFrozenChapterMenu(opened, 'open-1', [bookB]);
  assert.equal(reconciled.stale, true);
  assert.equal(reconciled.state.sheet, '');
  assert.equal(reconciled.state.frozenChapters, undefined);

  // Also test when catalogVersion is omitted on both and only chapter identity changes.
  const bookANoVer = new DownloadBookView(SHELF_BOOK);
  bookANoVer.ready = true;
  bookANoVer.confirmed = true;
  bookANoVer.chapters = makeChapters(15, 'A', new Set([10]));
  const bookBNoVer = new DownloadBookView(SHELF_BOOK);
  bookBNoVer.ready = true;
  bookBNoVer.confirmed = true;
  bookBNoVer.chapters = makeChapters(15, 'B', new Set([10]));
  bookBNoVer.chapters[10] = new DownloadChapter(10, '第11章 (B)', 'https://example.test/ch/B/10', true, 'queued', false, false, 'm-B-10');
  const openedNoVer = openFrozenChapterMenu('open-1', bookANoVer, bookANoVer.chapters[10])!;

  for (const action of ['download', 'pause', 'resume', 'cancel'] as const) {
    const res = dispatchFrozenChapterAction(opened, 'open-1', [bookB], [], action, [bookB]);
    assert.equal(res.accepted, false, `expected drift rejection for ${action}`);
    assert.equal(res.stale, true, `expected stale for ${action}`);
    assert.deepEqual(res.books, []);
    assert.equal(res.chapters, undefined);

    const resNoVer = dispatchFrozenChapterAction(openedNoVer, 'open-1', [bookBNoVer], [], action, [bookBNoVer]);
    assert.equal(resNoVer.accepted, false, `expected no-version drift rejection for ${action}`);
    assert.equal(resNoVer.stale, true, `expected no-version stale for ${action}`);
  }

  // Delete opened on A, then refreshed to B before confirmation -> rejects and never falls back to whole book.
  const delReq = requestFrozenChapterDelete(opened, 'open-1', [bookA], [], [bookA]);
  assert.equal(delReq.accepted, true);
  assert.equal(delReq.nextState.sheet, 'delete');
  const delConfirm = confirmFrozenChapterDelete(delReq.nextState, 'open-1', [bookB], [], [bookB]);
  assert.equal(delConfirm.accepted, false);
  assert.equal(delConfirm.stale, true);
  assert.deepEqual(delConfirm.books, []);
  assert.equal(delConfirm.chapters, undefined);

  // Read on frozen menu after drift also rejects.
  const readAfter = resolveFrozenChapterRead(opened, 'open-1', [bookB]);
  assert.equal(readAfter.accepted, false);
  assert.equal(readAfter.stale, true);

  // Unconfirmed cached/visual-only row must not open chapter menu or permit delete.
  const unconfirmedBook = new DownloadBookView(SHELF_BOOK);
  unconfirmedBook.ready = true;
  unconfirmedBook.confirmed = false;
  unconfirmedBook.chapters = makeChapters(15, 'A', new Set([10]));
  assert.equal(openFrozenChapterMenu('open-1', unconfirmedBook, unconfirmedBook.chapters[10]), undefined);
  assert.equal(
    dispatchFrozenChapterAction(opened, 'open-1', [unconfirmedBook], [], 'delete', [unconfirmedBook]).stale,
    true,
  );
  assert.deepEqual(operated, [], 'drifted target must never dispatch operate() on chapter B');

  // When chapter 10 stays A (even with progress updates only), confirm resolves only A and passes expectedCatalogVersion.
  const validReq = requestFrozenChapterDelete(opened, 'open-1', [bookA], [], [bookA]);
  assert.equal(validReq.accepted, true);
  const validConfirm = confirmFrozenChapterDelete(validReq.nextState, 'open-1', [bookA], [], [bookA]);
  assert.equal(validConfirm.accepted, true);
  assert.equal(validConfirm.chapters?.length, 1);
  assert.equal(validConfirm.chapters?.[0].chapterId, 'https://example.test/ch/A/10');
  const caps = resolveSharedDownloadActionCapabilities(validConfirm.books, [], validConfirm.chapters);
  assert.equal(isSharedDownloadActionAllowed('delete', caps), true);
  await presentation.operate('open-1', 'delete', validConfirm.books, validConfirm.chapters, () => {});
  assert.deepEqual(operated, [{
    action: 'delete',
    chapterIds: ['https://example.test/ch/A/10'],
    expectedCatalogVersion: 'cat-v1',
  }]);

  // Whole-book delete on confirmed text book also attaches all expectedChapters + expectedCatalogVersion.
  await presentation.operate('open-1', 'delete', [bookA], undefined, () => {});
  assert.equal(operated[1].chapterIds.length, 15);
  assert.equal(operated[1].expectedCatalogVersion, 'cat-v1');

  presentation.dispose();
});

test('allows chapter operations when only progress changes, rejects manifest/opening drift, and freezes range dialog at open time', () => {
  const bookInitial = new DownloadBookView(SHELF_BOOK);
  bookInitial.ready = true;
  bookInitial.confirmed = true;
  bookInitial.catalogVersion = 'cat-v1';
  bookInitial.chapters = makeChapters(12, 'A');
  bookInitial.chapters[10] = new DownloadChapter(10, '第11章 (A)', 'https://example.test/ch/A/10', true, 'queued', false, false, 'm-1');

  const opened = openFrozenChapterMenu('opening-1', bookInitial, bookInitial.chapters[10])!;
  assert.ok(opened !== undefined);

  // Download progress update with matching catalog identity stays valid.
  const bookProgressed = new DownloadBookView(SHELF_BOOK);
  bookProgressed.ready = true;
  bookProgressed.confirmed = true;
  bookProgressed.catalogVersion = 'cat-v1';
  bookProgressed.chapters = makeChapters(12, 'A');
  bookProgressed.chapters[10] = new DownloadChapter(10, '第11章 (A)', 'https://example.test/ch/A/10', true, 'completed', true, true, 'm-1');

  assert.equal(reconcileFrozenChapterMenu(opened, 'opening-1', [bookProgressed]).stale, false);
  assert.equal(resolveFrozenChapterCapabilities(opened, 'opening-1', [bookProgressed], [], [bookProgressed]).canDelete, true);
  assert.equal(resolveFrozenChapterRead(opened, 'opening-1', [bookProgressed]).accepted, true);

  // Drift in manga manifestVersion rejects.
  const bookManifestBumped = new DownloadBookView(SHELF_BOOK);
  bookManifestBumped.ready = true;
  bookManifestBumped.confirmed = true;
  bookManifestBumped.catalogVersion = 'cat-v1';
  bookManifestBumped.chapters = makeChapters(12, 'A');
  bookManifestBumped.chapters[10] = new DownloadChapter(10, '第11章 (A)', 'https://example.test/ch/A/10', true, 'completed', true, true, 'm-2');
  assert.equal(reconcileFrozenChapterMenu(opened, 'opening-1', [bookManifestBumped]).stale, true);

  // Drift in opening identity rejects.
  assert.equal(reconcileFrozenChapterMenu(opened, 'opening-2', [bookProgressed]).stale, true);

  // Clear leaves zero residue.
  const cleared = clearFrozenChapterMenu('other');
  assert.equal(cleared.sheet, '');
  assert.equal(cleared.frozenChapters, undefined);
  assert.equal(cleared.rangeFrozenBook, undefined);

  // Range dialog freeze at open time detects chapter drift before confirmation.
  const rangeSnap = freezeDownloadRangeDialog('opening-1', bookInitial);
  assert.ok(rangeSnap !== undefined);

  const bookDrifted = new DownloadBookView(SHELF_BOOK);
  bookDrifted.ready = true;
  bookDrifted.confirmed = true;
  bookDrifted.catalogVersion = 'cat-v1';
  bookDrifted.chapters = makeChapters(12, 'A');
  bookDrifted.chapters[10] = new DownloadChapter(10, '第11章 (B)', 'https://example.test/ch/B/10', true, 'queued', false, false, 'm-1');

  const rangeState = { ...clearFrozenChapterMenu(bookInitial.key), sheet: 'range' as const, rangeFrozenBook: rangeSnap };
  assert.equal(reconcileFrozenChapterMenu(rangeState, 'opening-1', [bookDrifted]).stale, true);
  assert.equal(resolveFrozenDownloadRange('opening-1', [bookDrifted], rangeSnap, 9, 12).stale, true);

  const validRange = resolveFrozenDownloadRange('opening-1', [bookProgressed], rangeSnap, 9, 12);
  assert.equal(validRange.stale, false);
  assert.equal(validRange.invalidRange, false);
  assert.equal(validRange.empty, false);
  assert.equal(validRange.frozenChapters?.chapters.length, 4);
  assert.equal(validRange.frozenChapters?.chapters[2].chapterId, 'https://example.test/ch/A/10');
});

test('SharedDownloadCoordinator re-verifies text and manga expectedChapters after async wait before clearing', async () => {
  for (const kind of ['text', 'manga'] as const) {
    let catalogVersion = 'cat-v1';
    let chapter0Url = 'https://example.test/ch/A/0';
    let clearCalled = false;
    let statusReadCount = 0;
    const runtime = {
      supportsCoreCapability: () => true,
      request: async (method: string, params?: JsonObject): Promise<ReaderCoreResultEvent> => {
        if (method === 'source.list') {
          return {
            protocolVersion: 1,
            requestId: 1,
            type: 'result',
            data: { sources: [{ sourceId: SHELF_BOOK.sourceId, bookSource: { bookSourceType: kind === 'manga' ? 2 : 0 } }] },
          };
        }
        if (method === 'cache.book.status') {
          statusReadCount += 1;
          if (statusReadCount >= 2) {
            // Simulate background catalog drift after initial admission / async wait
            catalogVersion = 'cat-v2';
            chapter0Url = 'https://example.test/ch/B/0';
          }
          return {
            protocolVersion: 1,
            requestId: 2,
            type: 'result',
            data: {
              sourceId: SHELF_BOOK.sourceId,
              bookId: SHELF_BOOK.bookId,
              tocAvailable: true,
              catalogVersion,
              book: { title: SHELF_BOOK.title, author: SHELF_BOOK.author, contentKind: kind },
              chapters: [{
                chapterIndex: 0,
                title: '第1章',
                url: chapter0Url,
                state: 'completed',
                navigable: true,
                cachedBytes: 120,
                mangaManifestVersion: kind === 'manga' ? 'm-1' : undefined,
              }],
            },
          };
        }
        if (method === 'cache.chapter.open') {
          return {
            protocolVersion: 1,
            requestId: 3,
            type: 'result',
            data: {
              sourceId: SHELF_BOOK.sourceId,
              bookId: SHELF_BOOK.bookId,
              contentKind: kind,
              catalogVersion,
              book: { title: SHELF_BOOK.title, author: SHELF_BOOK.author, contentKind: kind },
              toc: [{ chapterIndex: 0, title: '第1章', url: chapter0Url, navigable: true }],
              variables: [],
            },
          };
        }
        if (method === 'cache.book.prefetch.operation.query' || method === 'cache.clear.operation.query') {
          return { protocolVersion: 1, requestId: 4, type: 'result', data: { head: null, receipt: null, canResumeOriginal: false } };
        }
        if (method === 'cache.clear' || method === 'manga.retention.set') {
          clearCalled = true;
          throw new Error('must not clear after drift');
        }
        return { protocolVersion: 1, requestId: 5, type: 'result', data: {} };
      },
    };
    const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(runtime, {
      imageResources: {
        listMangaDownloadChapters: async () => [{ sourceId: SHELF_BOOK.sourceId, bookId: SHELF_BOOK.bookId, chapterId: chapter0Url }],
        listMangaDownloadVersions: async () => ['m-1'],
        deleteMangaDownload: async () => { clearCalled = true; },
      },
      downloads: {
        waitForDownloadStorageIdle: async () => {},
        releaseLegacyDownloadProtection: async () => {},
      },
    }), () => true);

    try {
      await assert.rejects(
        coordinator.operate('delete', {
          book: { ...SHELF_BOOK, contentKind: kind },
          chapterIndexes: [0],
          expectedCatalogVersion: 'cat-v1',
          expectedChapters: [{
            chapterIndex: 0,
            chapterId: 'https://example.test/ch/A/0',
            manifestVersion: kind === 'manga' ? 'm-1' : undefined,
          }],
        }),
        /目录.*已变化/,
      );
      assert.equal(clearCalled, false, `${kind} delete must abort before clearing when catalog drifts`);
    } finally {
      await coordinator.close();
    }
  }
});

test('DownloadBookView defaults confirmed=false and resume presentation clears confirmed on reused rows until reload finishes', async () => {
  const { SharedDownloadPresentation } = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
  const freshView = new DownloadBookView(SHELF_BOOK);
  assert.equal(freshView.confirmed, false);

  let clearCalled = false;
  let blockReload = Promise.withResolvers<void>();
  let failReload = false;
  const fakeOwner = createDownloadRuntimePortFixture({
    supportsCoreCapability: () => true,
    request: async (method: string): Promise<ReaderCoreResultEvent> => {
      if (method === 'bookshelf.list') {
        await blockReload.promise;
        if (failReload) throw new Error('network unavailable');
        return { protocolVersion: 1, requestId: 1, type: 'result', data: { books: [SHELF_BOOK], total: 1 } };
      }
      if (method === 'cache.book.status') {
        return {
          protocolVersion: 1,
          requestId: 2,
          type: 'result',
          data: {
            sourceId: SHELF_BOOK.sourceId,
            bookId: SHELF_BOOK.bookId,
            tocAvailable: true,
            catalogVersion: 'cat-v2',
            chapters: makeChapters(2, 'A').map(ch => ({
              chapterIndex: ch.index,
              title: ch.title,
              url: ch.chapterId,
              state: ch.state,
              navigable: ch.navigable,
              cachedBytes: 100,
            })),
          },
        };
      }
      return { protocolVersion: 1, requestId: 3, type: 'result', data: {} };
    },
  }, {
    downloads: {
      getDownloadCoordinator: () => ({
        jobs: () => [],
        snapshot: () => ({ error: '', jobs: [] }),
        subscribe: () => () => {},
        operate: async () => { clearCalled = true; },
      }),
      getDownloadStorageGateway: () => ({
        completedBooks: async () => [],
        summary: async () => ({}),
        readPolicy: async () => undefined,
      }),
    },
  });

  const presentation = new SharedDownloadPresentation();
  try {
    const confirmedRow = new DownloadBookView(SHELF_BOOK);
    confirmedRow.ready = true;
    confirmedRow.confirmed = true;
    confirmedRow.catalogVersion = 'cat-v1';
    confirmedRow.chapters = makeChapters(2, 'A');
    presentation.restoreReturn(fakeOwner as never, {
      view: { query: '', type: 'all', state: 'all', detailKey: '', listScroll: 0, chapterScroll: 0 },
      rows: [confirmedRow],
      membershipRevision: 0,
    });

    // Opening with kind='resume' reuses cached rows visually, but strips confirmed=true before reload finishes.
    presentation.open(fakeOwner as never, 'open-2', () => true, { kind: 'resume' }, undefined, () => {});
    const resumedRow = presentation.paint.rows[0];
    assert.ok(resumedRow !== undefined);
    assert.equal(resumedRow.ready, true);
    assert.equal(resumedRow.confirmed, false);
    assert.equal(openFrozenChapterMenu('open-2', resumedRow, resumedRow.chapters[0]), undefined);
    assert.equal(freezeDownloadRangeDialog('open-2', resumedRow), undefined);

    const feedbackMessages: string[] = [];
    await presentation.operate('open-2', 'delete', [resumedRow], undefined, msg => { feedbackMessages.push(msg); });
    assert.equal(clearCalled, false);
    assert.equal(feedbackMessages.length, 1);

    // If reload fails while cached visual rows are shown, rows must stay confirmed=false.
    failReload = true;
    blockReload.resolve();
    await new Promise<void>(resolve => setImmediate(resolve));
    const afterFailureRow = presentation.paint.rows[0];
    assert.equal(afterFailureRow.confirmed, false);
    await presentation.operate('open-2', 'delete', [afterFailureRow], undefined, () => {});
    assert.equal(clearCalled, false);
  } finally {
    blockReload.resolve();
    presentation.dispose();
  }
});
