import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { SharedDownloadJob } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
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

const { DownloadBookView, DownloadChapter, DownloadCore, downloadBookWithoutShelfEntry, downloadKey } =
  await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const { filterDownloadBookViews, pruneSelectedBookKeysByInstance } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
const { SharedDownloadCoordinator, SharedDownloadAdmissionError } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { SharedDownloadPresentation } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
hooks.deregister();

function okResult(data: JsonObject): ReaderCoreResultEvent {
  return { type: 'result', protocolVersion: 1, requestId: 1, data };
}

test('filterDownloadBookViews matches readable sourceName and ignores sentinel placeholders', () => {
  const shelved = new DownloadBookView({
    sourceId: 'src-1',
    bookId: 'book-1',
    title: 'Alpha',
    author: 'Writer',
    sourceName: 'Plain Text Source',
    addedAt: 100,
    contentKind: 'text',
  });
  const sentinelRemoved = new DownloadBookView({
    sourceId: 'src-2',
    bookId: 'book-2',
    title: 'Beta',
    author: 'Writer',
    sourceName: '书源已移除',
    addedAt: 100,
    contentKind: 'text',
  });
  const sentinelUnavailable = new DownloadBookView({
    sourceId: 'src-3',
    bookId: 'book-3',
    title: 'Gamma',
    author: 'Writer',
    sourceName: '书源名称暂不可用',
    addedAt: 100,
    contentKind: 'text',
  });
  const rows = [shelved, sentinelRemoved, sentinelUnavailable];
  const jobs: SharedDownloadJob[] = [];

  assert.deepEqual(
    filterDownloadBookViews(rows, jobs, { query: 'plain text', type: 'all', state: 'all' }).map(r => r.book.bookId),
    ['book-1'],
  );
  assert.deepEqual(
    filterDownloadBookViews(rows, jobs, { query: '书源', type: 'all', state: 'all' }).map(r => r.book.bookId),
    [],
  );
  assert.deepEqual(
    filterDownloadBookViews(rows, jobs, { query: '移除', type: 'all', state: 'all' }).map(r => r.book.bookId),
    [],
  );
});

test('DownloadCore unlistedForDisplay and qualifyBook preserve readable sourceName and clear stale off-shelf sourceName', async () => {
  const runtime = {
    ...createDownloadRuntimePortFixture(),
    ...createReadingImageResourcesFixture(),
    supportsCoreCapability: (cap: string): boolean => cap === 'bookshelf.v1',
    request: async (method: string, params: JsonObject): Promise<ReaderCoreResultEvent> => {
      if (method === 'source.list') {
        return okResult({
          sources: [{ sourceId: 'src-a', name: 'Source A', sourceVersion: 'v1', bookSourceType: 0 }],
        });
      }
      if (method === 'bookshelf.get') {
        return okResult({
          book: {
            sourceId: params['sourceId'],
            bookId: params['bookId'],
            addedAt: 555,
            contentKind: 'text',
            sourceName: 'Authoritative Name',
          },
        });
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const core = new DownloadCore(runtime as never);
  const unlisted: ShelfBook = { sourceId: 'src-a', bookId: 'cache-1', title: '未加入书架的下载', author: '', addedAt: 0 };
  const displayed = await core.unlistedForDisplay([unlisted], () => true);
  assert.equal(displayed[0]?.sourceName, 'Source A');
  assert.equal(displayed[0]?.contentKind, 'text');

  const qualified = await core.qualifyBook(
    { sourceId: 'src-a', bookId: 'shelf-1', title: 'Shelf', author: '', addedAt: 555, sourceName: 'Stale Name' },
    () => true,
    false,
    true,
  );
  assert.equal(qualified.sourceName, 'Authoritative Name');

  // Authoritative sentinel '书源已移除' must clear stale sourceName instead of resurrecting it.
  const sentinelRuntime = {
    ...runtime,
    request: async (method: string, params: JsonObject): Promise<ReaderCoreResultEvent> => {
      if (method === 'bookshelf.get') {
        return okResult({
          book: { sourceId: params['sourceId'], bookId: params['bookId'], addedAt: 555, contentKind: 'text', sourceName: '书源已移除' },
        });
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const sentinelCore = new DownloadCore(sentinelRuntime as never);
  const clearedByCore = await sentinelCore.qualifyBook(
    { sourceId: 'src-a', bookId: 'shelf-1', title: 'Shelf', author: '', addedAt: 555, sourceName: 'Stale Name' },
    () => true,
    false,
    true,
  );
  assert.equal(clearedByCore.sourceName, undefined);
  sentinelCore.dispose();

  const cleared = downloadBookWithoutShelfEntry({
    sourceId: 'src-a',
    bookId: 'shelf-1',
    title: 'Shelf',
    author: '',
    addedAt: 555,
    contentKind: 'text',
    sourceName: 'Old Source',
  });
  assert.equal(cleared.contentKind, undefined);
  assert.equal(cleared.sourceName, undefined);
  core.dispose();
});

test('pruneSelectedBookKeysByInstance drops missing, non-selectable, and rebuilt books', () => {
  const same = new DownloadBookView({
    sourceId: 'src-a', bookId: 'same', title: 'Same', author: '', addedAt: 10, contentKind: 'text',
  });
  same.confirmed = true;
  same.ready = true;
  same.chapters = [new DownloadChapter(0, 'Ch 1', 'u0', true, 'missing', false)];

  const rebuilt = new DownloadBookView({
    sourceId: 'src-a', bookId: 'rebuilt', title: 'Rebuilt', author: '', addedAt: 20, contentKind: 'text',
  });
  rebuilt.confirmed = true;
  rebuilt.ready = true;
  rebuilt.chapters = [new DownloadChapter(0, 'Ch 1', 'u0', true, 'missing', false)];

  const unselectable = new DownloadBookView({
    sourceId: 'src-a', bookId: 'removed', title: 'Removed', author: '', addedAt: 30, contentKind: undefined,
  });
  unselectable.confirmed = true;
  unselectable.ready = true;

  const addedAt = new Map<string, number>([
    [same.key, 10],
    [rebuilt.key, 11],
    [unselectable.key, 30],
    [downloadKey('src-a', 'gone'), 40],
  ]);

  assert.deepEqual(
    pruneSelectedBookKeysByInstance(
      [same, rebuilt, unselectable],
      [same.key, rebuilt.key, unselectable.key, downloadKey('src-a', 'gone')],
      addedAt,
    ),
    [same.key],
  );
});

test('SharedDownloadCoordinator rejects newDownload for removed shelf book without extra source.list while allowing cancel', async () => {
  let shelfBook: JsonObject | null = null;
  const methods: string[] = [];
  const runtime = {
    ...createDownloadRuntimePortFixture(),
    ...createReadingImageResourcesFixture(),
    supportsCoreCapability: (cap: string): boolean => cap === 'bookshelf.v1',
    request: async (method: string): Promise<ReaderCoreResultEvent> => {
      methods.push(method);
      if (method === 'bookshelf.get') return okResult({ book: shelfBook });
      throw new Error(`unexpected ${method}`);
    },
  };
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true);
  const removedBook: ShelfBook = {
    sourceId: 'src-a',
    bookId: 'shelf-a',
    title: 'Removed Book',
    author: '',
    addedAt: 12345,
    contentKind: 'text',
  };

  await assert.rejects(
    coordinator.submitBook(removedBook, [0], undefined, { expectedAddedAt: 12345 }),
    (error: unknown): boolean => error instanceof SharedDownloadAdmissionError && error.message.includes('书架移除'),
  );
  assert.equal(methods.includes('source.list'), false, 'removal check must query bookshelf.get directly without source.list');

  // Re-adding with a different addedAt must still be rejected as rebuilt.
  shelfBook = { sourceId: 'src-a', bookId: 'shelf-a', addedAt: 99999, contentKind: 'text' };
  await assert.rejects(
    coordinator.submitBook(removedBook, [0], undefined, { expectedAddedAt: 12345 }),
    (error: unknown): boolean => error instanceof SharedDownloadAdmissionError && error.message.includes('重建'),
  );

  // Withdrawal cleanup (cancel) on a removed/rebuilt book must not be blocked by live-shelf mismatch.
  await assert.rejects(
    coordinator.operate('cancel', { book: removedBook, expectedAddedAt: 12345 }),
    (error: unknown): boolean => !(error instanceof SharedDownloadAdmissionError && /书架移除|重建/.test(error.message)),
  );

  coordinator.close();
});

test('SharedDownloadPresentation reload preserves newer refreshBook removal and ignores failed refreshBook poisoning', async () => {
  const initialBook: ShelfBook = {
    sourceId: 'src-a', bookId: 'shelf-a', title: 'Shelf A', author: 'A', sourceName: 'Src A',
    addedAt: 100, contentKind: 'text', sortIndex: 0, lastReadAt: 0, readingPosition: 0, currentChapterIndex: 0, kind: 'remote',
  };
  const newlyAddedBook: ShelfBook = {
    sourceId: 'src-a', bookId: 'new-b', title: 'New B', author: 'B', sourceName: 'Src A',
    addedAt: 200, contentKind: 'text', sortIndex: 1, lastReadAt: 0, readingPosition: 0, currentChapterIndex: 0, kind: 'remote',
  };
  const listDeferred = Promise.withResolvers<ReaderCoreResultEvent>();
  let holdNextList = false;
  let shelfGetBook: JsonObject | null = initialBook as unknown as JsonObject;
  let failShelfGet = false;

  const ownerRequest = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    if (method === 'bookshelf.list') {
      if (holdNextList) {
        holdNextList = false;
        return listDeferred.promise;
      }
      const page = [initialBook] as unknown as JsonObject[];
      return okResult({
        books: page,
        total: 1,
        unfilteredTotal: 1,
        unfilteredOnlineTotal: 1,
        offset: 0,
        changed: false,
        projectionRevision: 'rev-1',
      });
    }
    if (method === 'bookshelf.get') {
      if (failShelfGet) throw new Error('transient');
      if (params['bookId'] === 'new-b') {
        return okResult({ book: newlyAddedBook as unknown as JsonObject });
      }
      return okResult({ book: shelfGetBook });
    }
    if (method === 'source.list') {
      return okResult({ sources: [{ sourceId: 'src-a', name: 'Src A', sourceVersion: 'v1', bookSourceType: 0 }] });
    }
    if (method === 'cache.book.status') {
      return okResult({
        sourceId: params['sourceId'],
        bookId: params['bookId'],
        tocAvailable: true,
        sourceVersion: 'v1',
        catalogVersion: 'cat-1',
        chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'https://example.test/0', navigable: true, state: 'missing', cachedBytes: 0 }],
      });
    }
    throw new Error(`unexpected ${method}`);
  };
  const owner = {
    supportsCoreCapability: (cap: string): boolean => cap === 'bookshelf.v1',
    currentLibraryActivationChecker: () => () => true,
    bookAcquisitions: () => ({ request: ownerRequest }),
    request: ownerRequest,
    requestBook: ownerRequest,
    imageResources: createReadingImageResourcesFixture({ isOfflineImageChapterComplete: async () => false }),
    readingDownloadServices: () => ({}),
    downloads: {
      getDownloadCoordinator: () => ({
        books: () => [],
        jobs: () => [],
        snapshot: () => ({ books: [], jobs: [], restoring: false, error: '' }),
        subscribe: () => () => {},
        operate: async () => {},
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

  const presentation = new SharedDownloadPresentation();
  presentation.open(owner as never, 'open-1', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(presentation.paint.rows.length, 1);
  assert.equal(presentation.paint.rows[0]?.book.contentKind, 'text');

  // Start a stale reload(), hold bookshelf.list, then confirm removal + insert a new book via refreshBook().
  holdNextList = true;
  const staleReload = presentation.reload('open-1');
  shelfGetBook = null;
  await presentation.refreshBook('open-1', initialBook, true);
  await presentation.refreshBook('open-1', newlyAddedBook, true);

  // Release stale bookshelf.list containing only the pre-removal initialBook.
  listDeferred.resolve(okResult({
    books: [initialBook] as unknown as JsonObject[],
    total: 1,
    unfilteredTotal: 1,
    unfilteredOnlineTotal: 1,
    offset: 0,
    changed: false,
    projectionRevision: 'rev-1',
  }));
  await staleReload;
  await new Promise(resolve => setTimeout(resolve, 20));

  const rowA = presentation.paint.rows.find(row => row.book.bookId === 'shelf-a');
  const rowB = presentation.paint.rows.find(row => row.book.bookId === 'new-b');
  assert.ok(rowA !== undefined && rowB !== undefined, 'stale reload must preserve both updated and newly-inserted rows');
  assert.equal(rowA.book.contentKind, undefined, 'stale reload must not resurrect removed book contentKind');

  // Transient refreshBook error must not poison appliedQualificationSeq against a healthy reload.
  failShelfGet = true;
  await presentation.refreshBook('open-1', newlyAddedBook, true);
  failShelfGet = false;
  await presentation.reload('open-1');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(presentation.paint.rows.find(row => row.book.bookId === 'shelf-a')?.confirmed, true);

  presentation.dispose();
});
