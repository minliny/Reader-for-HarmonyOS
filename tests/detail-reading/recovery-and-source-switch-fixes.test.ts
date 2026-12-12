import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_HILOG_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
  },
});

const { mangaUserError } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSession.ts');
const { MangaSourceSwitchGateway, MangaSwitchChapterSelectionRequired } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { drainLegacyReadingProgress } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyProgressDrain.ts');
const { ReaderDirectoryHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryHost.ts');
const { RemoteReadingGatewayError } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const {
  isLocalBookPositionMigrationRequiredError,
  isSourceUnavailableError,
  remoteReadingFailureKindOf,
} =
  await import('../../entry/src/main/ets/common/reading/RemoteContentAdmission.ts');
hooks.deregister();

test('mangaUserError and remoteReadingFailureKindOf classify disabled/deleted source failures distinctly', () => {
  for (const input of [
    'SOURCE_UNAVAILABLE',
    'SOURCE_NOT_FOUND',
    'cachedSessionUnavailable',
    '书源已停用或删除，且本机没有可读目录',
    'source_not_found',
  ]) {
    assert.match(mangaUserError(input), /书源已停用或删除/);
  }
  assert.equal(mangaUserError('MANGA_SESSION_CONTENT_CHANGED'), '章节内容或书源已更新，请重新打开本章。');

  const sourceDeleted = new RemoteReadingGatewayError(
    'cachedSessionUnavailable',
    '书源已停用或删除，且本机没有可读目录',
    'cache.book.status',
  );
  assert.equal(remoteReadingFailureKindOf(sourceDeleted), 'SOURCE_UNAVAILABLE');

  const genericCacheMiss = new RemoteReadingGatewayError(
    'cachedSessionUnavailable',
    'cached artifact evicted',
    'cache.book.status',
  );
  assert.equal(remoteReadingFailureKindOf(genericCacheMiss), 'STORAGE_FAILED');
  assert.equal(remoteReadingFailureKindOf(new Error('local_book_not_materialized')), 'LOCAL_BOOK_UNMATERIALIZED');
  assert.equal(remoteReadingFailureKindOf(new Error('local book is not materialized; call local_book.import first')), 'LOCAL_BOOK_UNMATERIALIZED');
});

test('MangaSourceSwitchGateway allows unread manga (previous.location === null) to switch sources', async () => {
  const gateway = new MangaSourceSwitchGateway({
    supportsCoreCapability: () => true,
    async request(method: string) {
      if (method === 'reading.progress.get') {
        return {
          data: {
            location: null,
            token: { epoch: 1, revision: 0 },
          },
        };
      }
      if (method === 'cache.book.status') return { data: { sourceId: 'new-src', bookId: 'new-book',
        chapters: [{ chapterIndex: 0, title: 'Chapter 1', url: 'https://new.example/ch/1' }] } } as never;
      if (method === 'manga.chapter.get') {
        const pageId = `mp1:${'0'.repeat(64)}`;
        return {
          data: {
            chapterIndex: 0,
            cached: true,
            manifest: {
              sourceRuleVersion: 'v2',
              decodeRevision: 'identity-v1',
              manifestVersion: 'm1',
              totalPages: 1,
              chapter: { sourceId: 'new-src', bookId: 'new-book', chapterId: 'https://new.example/ch/1' },
              pages: [{ pageId, ordinal: 0, resourceRef: `manga:${pageId}` }],
            },
            resources: [],
          },
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      async loadReadingImage() {
        return { fileUri: 'file:///tmp/page0.webp', revision: 'img-rev-1', width: 800, height: 1200 };
      },
    }),
  } as never);

  const target = {
    identity: { sourceId: 'new-src', bookId: 'new-book' },
    contentKind: 'manga',
    sourceVersion: 'v2',
    entries: [{ index: 0, title: '第1话', url: 'https://new.example/ch/1', navigable: true }],
  } as const;

  await assert.rejects(
    () => gateway.prepare('old-src', 'old-book', target as never, '缺失标题', 0, () => true),
    (err: unknown) => err instanceof MangaSwitchChapterSelectionRequired,
  );

  const proposal = await gateway.prepareSelected('old-src', 'old-book', target as never, 0, () => true);
  assert.equal(proposal.chapterTitle, '第1话');
  assert.equal(proposal.expectedFrom.epoch, 1);
  assert.equal(proposal.expectedFrom.revision, 0);
});

test('legacy progress quarantine runs once and genuine read I/O failures leave the file untouched', async () => {
  let diskRaw: string | undefined = '{corrupt-json';
  const preserved: string[] = [];
  const runtime = {
    request: () => assert.fail('unreadable or corrupt input must not dispatch progress writes'),
  } as never;
  const storage = {
    async read() { return diskRaw; },
    async remove() { assert.fail('corrupt JSON must use quarantine'); },
    async quarantine() {
      assert.ok(diskRaw !== undefined);
      preserved.push(diskRaw);
      diskRaw = undefined;
    },
  };
  await drainLegacyReadingProgress(runtime, storage, () => true);
  await drainLegacyReadingProgress(runtime, storage, () => true);
  assert.deepEqual(preserved, ['{corrupt-json']);
  assert.equal(diskRaw, undefined);

  const ioFailure = Object.assign(new Error('EACCES'), { code: 13900013 });
  const brokenIo = { ...storage, async read() { throw ioFailure; } };
  await assert.rejects(drainLegacyReadingProgress(runtime, brokenIo, () => true), ioFailure);
  assert.deepEqual(preserved, ['{corrupt-json']);
});

test('ReaderDirectoryHost scopes pending bookmark blocking to matching book rather than blocking unrelated books', async () => {
  const host = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() {
        return {
          version: 1,
          method: 'bookmark.create',
          params: { operationId: 'op-1', sequence: 1 },
          context: { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A' },
          phase: 'pending',
        };
      },
      async reconcileBookmarkOperation() { return undefined; },
      async listBookmarks() { return { items: [], stale: false }; },
      async loadBookmarkProjection() { return []; },
    } as never,
  });

  await host.load({
    book: { sourceId: 'src-b', bookId: 'book-b', title: 'Book B', author: 'Author B', kind: 'novel' } as never,
    current: () => true,
    currentEntries: () => [],
  });
  assert.equal(host.bookmarkWriteEnabled(), true);

  await host.load({
    book: { sourceId: 'src-a', bookId: 'book-a', title: 'Book A', author: 'Author A', kind: 'novel' } as never,
    current: () => true,
    currentEntries: () => [],
  });
  assert.equal(host.bookmarkWriteEnabled(), false);
});

test('mangaUserError and RemoteContentAdmission classify sourceDisabled, unknown sourceId, migration-required, and wrapped errors', () => {
  for (const input of ['sourceDisabled', 'unknown sourceId: comic-src', 'disabled source', 'frozen source missing']) {
    assert.match(mangaUserError(input), /书源已停用或删除/);
  }
  assert.equal(isSourceUnavailableError(new Error('unknown sourceId: comic-src')), true);
  assert.equal(isSourceUnavailableError(new Error('disabled source')), true);
  assert.equal(
    isLocalBookPositionMigrationRequiredError(new Error('local_book_position_migration_required: existing progress and bookmarks were preserved')),
    true,
  );

  assert.equal(
    remoteReadingFailureKindOf({ message: 'wrapped', details: { category: 'SOURCE_DISABLED' } }),
    'SOURCE_UNAVAILABLE',
  );
  assert.equal(
    remoteReadingFailureKindOf({ message: 'wrapped', details: { category: 'SOURCE_UNAVAILABLE' } }),
    'SOURCE_UNAVAILABLE',
  );
  assert.equal(
    remoteReadingFailureKindOf(
      new RemoteReadingGatewayError('commandFailed', 'wrapped', 'chapter.content', undefined, undefined, undefined, 'SOURCE_AUTH_REQUIRED'),
    ),
    'SOURCE_AUTH_REQUIRED',
  );
  assert.equal(
    remoteReadingFailureKindOf(
      new RemoteReadingGatewayError('commandFailed', 'wrapped', 'chapter.content', undefined, undefined, undefined, 'SOURCE_PAYWALL'),
    ),
    'SOURCE_PAYWALL',
  );
  assert.equal(
    remoteReadingFailureKindOf(
      new RemoteReadingGatewayError('invalidResponse', 'wrapped', 'chapter.content', undefined, undefined, undefined, 'SOURCE_CONTENT_EMPTY'),
    ),
    'SOURCE_CONTENT_EMPTY',
  );
});

test('ReaderDirectoryHost marks unconfirmed pending bookmark reconcile failure with canDiscardOriginal: true', async () => {
  const emitted: Array<{ canDiscardOriginal?: boolean }> = [];
  const host = new ReaderDirectoryHost({
    ownsRuntime: () => true,
    gateway: {
      bookmarkAuthorityAvailable: () => true,
      async pendingBookmarkOperation() {
        return {
          version: 1,
          method: 'bookmark.create',
          params: { operationId: 'op-stale', sequence: 1 },
          context: { sourceId: 'local', bookId: 'book-1', title: 'Sample', author: 'Author' },
          phase: 'pending',
        };
      },
      async reconcileBookmarkOperation() {
        throw Object.assign(new Error('原操作结果尚未确认，已暂缓后续写入'), { confirmed: false, blocked: true });
      },
      async listBookmarks() { return { items: [], stale: false }; },
      async loadBookmarkProjection() { return []; },
    } as never,
  });

  await host.load({
    book: { sourceId: 'local', bookId: 'book-1', title: 'Sample', author: 'Author', kind: 'novel' } as never,
    current: () => true,
    currentEntries: () => [],
    emitOperation: (op) => emitted.push(op),
    failed: () => {},
  });
  assert.equal(emitted.at(-1)?.canDiscardOriginal, true);
});
