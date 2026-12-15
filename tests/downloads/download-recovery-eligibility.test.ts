import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { SharedDownloadAction, SharedDownloadJob } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';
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

function collectAstNodes<T>(ts: ReturnType<typeof createHarmonyEtsParser>['ts'], root: unknown, predicate: (node: unknown) => boolean): T[] {
  const hits: T[] = [];
  const visit = (node: unknown): void => {
    if (predicate(node)) hits.push(node as T);
    ts.forEachChild(node as never, visit);
  };
  visit(root);
  return hits;
}

function findStructByName(ts: ReturnType<typeof createHarmonyEtsParser>['ts'], tree: unknown, name: string) {
  return collectAstNodes<{ getText: () => string }>(ts, tree,
    (n: unknown) => (n as { kind?: number; name?: { text?: string } }).kind === ts.SyntaxKind.StructDeclaration &&
      (n as { name?: { text?: string } }).name?.text === name)[0];
}

function findEtsComponents(ts: ReturnType<typeof createHarmonyEtsParser>['ts'], root: unknown, componentName: string) {
  return collectAstNodes<{ arguments?: Array<{ getText: () => string }>; getText: () => string }>(ts, root,
    (n: unknown) => ((n as { kind?: number }).kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(n as never)) &&
      (n as { expression?: { getText: () => string } }).expression?.getText() === componentName);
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

test('R1-E #1b (ETS SDK AST): SharedDownloadScene uses framework ReaderRecoveryNotice/ReaderRecoveryGroup for non-empty refresh recovery and binds SharedDownloadChapterRow menuEnabled to confirmed', () => {
  const { ts, parse } = createHarmonyEtsParser({ cwd: process.cwd() });
  const scenePath = 'entry/src/main/ets/features/downloads/ui/SharedDownloadScene.ets';
  const rowPath = 'entry/src/main/ets/features/downloads/ui/SharedDownloadChapterRow.ets';
  const sceneTree = parse(scenePath, readFileSync(resolve(process.cwd(), scenePath), 'utf8'));
  const rowTree = parse(rowPath, readFileSync(resolve(process.cwd(), rowPath), 'utf8'));

  // 1. SharedDownloadChapterRow declares @Prop menuEnabled and wires ReaderIconButton.actionEnabled to it
  const rowStruct = findStructByName(ts, rowTree, 'SharedDownloadChapterRow');
  assert.ok(rowStruct !== undefined, 'SharedDownloadChapterRow struct must exist');
  const hasMenuEnabledProp = collectAstNodes<{ name?: { getText: () => string } }>(ts, rowStruct,
    (n: unknown) => ts.isPropertyDeclaration(n as never)).some((p) => p.name?.getText() === 'menuEnabled');
  assert.equal(hasMenuEnabledProp, true, 'SharedDownloadChapterRow must declare menuEnabled @Prop');

  const iconButtons = findEtsComponents(ts, rowStruct, 'ReaderIconButton');
  assert.equal(iconButtons.length, 1);
  const iconProps = iconButtons[0].arguments?.[0]?.getText() ?? '';
  assert.equal(iconProps.includes('actionEnabled: this.menuEnabled'), true);
  assert.equal(iconProps.includes('actionEnabled: true'), false);

  // 2. SharedDownloadScene passes menuEnabled: this.detail()?.confirmed === true to SharedDownloadChapterRow
  const sceneChapterRows = findEtsComponents(ts, sceneTree, 'SharedDownloadChapterRow');
  assert.equal(sceneChapterRows.length, 1);
  assert.equal(
    (sceneChapterRows[0].arguments?.[0]?.getText() ?? '').includes('menuEnabled: this.detail()?.confirmed === true'),
    true,
  );

  // 3. SharedDownloadScene renders bounded recovery notices via retained ReaderRecoveryNotice + ReaderRecoveryGroup (not ForEach-recreated or non-empty ReaderPageState)
  const recoveryNotices = findEtsComponents(ts, sceneTree, 'ReaderRecoveryNotice');
  assert.equal(
    recoveryNotices.some((c) => (c.arguments?.[0]?.getText() ?? '').includes('reader-download:refresh-recovery')),
    true,
    'SharedDownloadScene must render a ReaderRecoveryNotice for refresh recovery',
  );
  assert.equal(
    recoveryNotices.some((c) => (c.arguments?.[0]?.getText() ?? '').includes('reader-download:detail-refresh-recovery')),
    true,
    'SharedDownloadScene must render a ReaderRecoveryNotice for detail refresh recovery',
  );
  const refreshBuilder = collectAstNodes<{ name?: { getText: () => string } }>(ts, sceneTree,
    (n: unknown) => ts.isMethodDeclaration(n as never) &&
      ['refreshRecoveryNotice', 'detailRefreshRecoveryNotice'].includes((n as { name?: { getText: () => string } }).name?.getText() ?? ''));
  assert.equal(refreshBuilder.length, 2);
  for (const builder of refreshBuilder) {
    assert.equal(findEtsComponents(ts, builder, 'ForEach').length, 0,
      'ReaderRecoveryNotice must retain its component instance rather than recreating via ForEach');
  }
  assert.equal(findEtsComponents(ts, sceneTree, 'ReaderRecoveryGroup').length >= 1, true,
    'SharedDownloadScene must group simultaneous recovery notices with ReaderRecoveryGroup');
  const standardPages = findEtsComponents(ts, sceneTree, 'ReaderStandardPage');
  assert.equal(standardPages.length, 1);
  assert.equal((standardPages[0].arguments?.[0]?.getText() ?? '').includes('boundedOverlayVisible: this.hasBoundedRecovery()'), true);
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
