import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const noopProxy = 'const fn = () => noop; const noop = new Proxy(fn, { get: (_t, k) => k === "then" ? undefined : noop, construct: () => noop });';
const portModules = new Map<string, string>([
  ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@ohos.hilog', 'export default { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@ohos.util', `
    export default {
      TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
      TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
      generateRandomUUID: () => '00000000-0000-4000-8000-000000000001',
    };
  `],
]);

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const port = portModules.get(specifier);
    if (port !== undefined) {
      return { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
    }
    if (specifier.startsWith('@ohos.') || specifier.startsWith('@kit.')) {
      return {
        url: `data:text/javascript,${encodeURIComponent(`${noopProxy} export default noop;`)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { mangaUserError } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSession.ts');
const { MangaSourceSwitchGateway, MangaSwitchChapterSelectionRequired } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { ReadingProgressJournal, ReadingProgressJournalCorruptError } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingProgressJournal.ts');
const { ReaderDirectoryHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryHost.ts');
const { RemoteReadingGatewayError } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const {
  isLocalBookPositionMigrationRequiredError,
  isSourceUnavailableError,
  remoteReadingFailureKindOf,
} =
  await import('../../entry/src/main/ets/features/reading/application/RemoteContentAdmission.ts');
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
    async loadReadingImage() {
      return { fileUri: 'file:///tmp/page0.webp', revision: 'img-rev-1', width: 800, height: 1200 };
    },
    releaseReadingImage() {},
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

test('ReadingProgressJournal quarantines corrupt JSON and surfaces blocked recovery while preserving genuine read IO failures', async () => {
  let diskRaw = '{corrupt-json';
  const writes: string[] = [];
  const journal = new ReadingProgressJournal({
    async read() { return diskRaw; },
    async write(raw: string) { diskRaw = raw; writes.push(raw); },
    async quarantine() { writes.push(diskRaw); diskRaw = ''; },
  });
  await assert.rejects(() => journal.all(), (err: unknown) => err instanceof ReadingProgressJournalCorruptError);
  await assert.rejects(() => journal.all(), (err: unknown) => err instanceof ReadingProgressJournalCorruptError);
  assert.deepEqual(writes, ['{corrupt-json']);
  assert.equal(diskRaw, '');

  const brokenIo = new ReadingProgressJournal({
    async read() { throw new Error('EACCES'); },
    async write() {},
  });
  await assert.rejects(() => brokenIo.all(), /EACCES/);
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
