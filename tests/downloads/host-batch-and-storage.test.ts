import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { readCacheBookStatus } from '../../entry/src/main/ets/common/reading/RemoteReadingContract.ts';
import * as projection from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadProjection.ts';

class ReaderCoreRequestError extends Error {
  event = { error: { details: {} as Record<string, unknown> } };
}
function isReaderCoreTransactionPendingError() { return false; }
class SharedDownloadIntentPreferences {}
class SharedDownloadAdmissionError extends Error {}
class SharedDownloadProjectionRefreshError extends Error {}

const sourceRoot = new URL('../../entry/src/main/ets/', import.meta.url);
const stripped = (relPath: string): string => {
  const raw = readFileSync(new URL(relPath, sourceRoot), 'utf8');
  return stripTypeScriptTypes(raw.replace(/^import[^;]*;\s*/gm, '')).replace(/^export /gm, '');
};

const { SharedDownloadStorageGateway } = new Function(
  'ReaderCoreRequestError',
  'isReaderCoreTransactionPendingError',
  'SharedDownloadIntentPreferences',
  stripped('features/downloads/application/SharedDownloadStorageGateway.ts') + '; return { SharedDownloadStorageGateway };',
)(ReaderCoreRequestError, isReaderCoreTransactionPendingError, SharedDownloadIntentPreferences) as {
  SharedDownloadStorageGateway: new (
    runtime: Record<string, unknown>,
    disk: Record<string, unknown>,
    persistence: Record<string, unknown>,
  ) => {
    summary(current?: () => boolean): Promise<projection.DownloadStorageSummary>;
    bookImageBytes(sourceId: string, bookId: string): number | undefined;
  };
};

async function loadReadingImageDiskCacheClass() {
  const harmonyPorts = new Map<string, string>([
    ['@ohos.app.ability.common', 'export default {};'],
    ['@ohos.file.fs', 'export default {};'],
    ['@ohos.file.statvfs', 'export default {};'],
    ['@ohos.security.cryptoFramework', `
      import { createHash } from 'node:crypto';
      export default { createMd: () => {
        const hash = createHash('sha256');
        return { update: ({ data }) => hash.update(data), digest: () => ({ data: hash.digest() }) };
      } };
    `],
    ['@ohos.util', `
      export default { LRUCache: class extends Map { constructor() { super(); } remove(key) { this.delete(key); } put(key, value) { this.set(key, value); } },
        TextEncoder: class { encodeInto(text) { return new TextEncoder().encode(text); } },
        TextDecoder: { create: (encoding, options) => {
          const decoder = new TextDecoder(encoding, options);
          return { decodeToString: bytes => decoder.decode(bytes) };
        } } };
    `],
  ]);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const port = harmonyPorts.get(specifier);
      return port === undefined ? nextResolve(specifier, context) :
        { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
    },
  });
  try {
    const mod = await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
    return mod.ReadingImageDiskCache as new (context: { filesDir: string }) => {
      rootDirectory(): string;
      legacyRootDirectory(): string;
      hasUnattributedReadingStorageFiles(snapshot: Record<string, unknown>): boolean;
    };
  } finally {
    hooks.deregister();
  }
}

const { MangaSessionGateway } = new Function(
  stripped('features/manga/application/MangaSessionGateway.ts') + '; return { MangaSessionGateway };',
)() as { MangaSessionGateway: new (runtime: unknown) => unknown };

class UnusedLocalReadingFlowGateway {
  loadToc(): never {
    throw new Error('unexpected local TOC read in test fixture');
  }
}

const { SharedDownloadGateway } = new Function(
  'LocalReadingFlowGateway',
  'MangaSessionGateway',
  'readCacheBookStatus',
  ...Object.keys(projection),
  stripped('features/downloads/application/SharedDownloadGateway.ts') + '; return { SharedDownloadGateway };',
)(UnusedLocalReadingFlowGateway, MangaSessionGateway, readCacheBookStatus, ...Object.values(projection)) as {
  SharedDownloadGateway: new (runtime: unknown) => unknown;
};

function loadHostClass(shelfBooks: Array<Record<string, unknown>>) {
  class StubBookshelfFlowGateway {
    async loadAll() {
      return { books: shelfBooks.map(book => ({ ...book })) };
    }
  }
  class StubReaderCoreGateway {
    loadShelfBook(): never {
      throw new Error('unused loadShelfBook');
    }
  }
  return new Function(
    'BookshelfFlowGateway',
    'SharedDownloadGateway',
    'ReaderCoreGateway',
    'SharedDownloadAdmissionError',
    'SharedDownloadProjectionRefreshError',
    ...Object.keys(projection),
    stripped('features/downloads/application/SharedDownloadHost.ts') + '; return SharedDownloadHost;',
  )(
    StubBookshelfFlowGateway,
    SharedDownloadGateway,
    StubReaderCoreGateway,
    SharedDownloadAdmissionError,
    SharedDownloadProjectionRefreshError,
    ...Object.values(projection),
  ) as new (owner: Record<string, unknown>, publish: (snapshot: {
    books: projection.DownloadBookView[];
    loading: boolean;
    error: string;
    storageSummary: projection.DownloadStorageSummary;
  }) => void) => {
    reload(current: () => boolean): Promise<void>;
    retire(): void;
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}

test('reload publishes first batch atomically, keeps background priority, and retains measured manga bytes after summary race', async () => {
  const shelfBooks = [
    { sourceId: 'src-a', bookId: 'novel-1', contentKind: 'text', title: '小说一', author: '甲', addedAt: 1 },
    { sourceId: 'src-a', bookId: 'manga-1', contentKind: 'manga', title: '漫画一', author: '乙', addedAt: 2 },
    { sourceId: 'src-a', bookId: 'novel-2', contentKind: 'text', title: '小说二', author: '丙', addedAt: 3 },
    { sourceId: 'src-a', bookId: 'novel-3', contentKind: 'text', title: '小说三', author: '丁', addedAt: 4 },
  ];
  const Host = loadHostClass(shelfBooks);
  const mangaGate = deferred();
  const priorities: string[] = [];
  let revision = 1;
  const imageBytesByBook = new Map<string, number>([
    [JSON.stringify(['src-a', 'novel-1']), 0],
    [JSON.stringify(['src-a', 'manga-1']), 4096],
    [JSON.stringify(['src-a', 'novel-2']), 0],
    [JSON.stringify(['src-a', 'novel-3']), 0],
  ]);

  const owner = {
    supportsCoreCapability: (cap: string) => cap === 'manga.entry.v1',
    captureReadingContentValidity: () => () => true,
    bookAcquisitions: () => ({
      downloadStatusRevision: () => revision,
      subscribeDownloadStatus: () => () => {},
    }),
    getDownloadStorageGateway: () => ({
      bookImageBytes: (sourceId: string, bookId: string) => imageBytesByBook.get(JSON.stringify([sourceId, bookId])),
    }),
    async mangaStorageSummary() {
      // Finish immediately before the slow manga row completes hydration.
      return { totalBytes: 8192, retainedBytes: 4096, automaticBytes: 4096, cleanableBytes: 1024 };
    },
    async requestBook(method: string, params: Record<string, unknown>, _options: unknown, priority: string) {
      priorities.push(priority);
      if (method === 'cache.book.status') {
        const bookId = String(params['bookId']);
        if (bookId === 'manga-1') {
          await mangaGate.promise;
          return {
            data: {
              sourceId: 'src-a',
              bookId,
              tocAvailable: true,
              chapters: [
                { chapterIndex: 0, title: '第1话', url: 'ch:0', navigable: true, state: 'completed', cachedBytes: 0, mangaManifestVersion: 'v1' },
              ],
            },
          };
        }
        return {
          data: {
            sourceId: 'src-a',
            bookId,
            tocAvailable: true,
            chapters: [
              { chapterIndex: 0, title: '第一章', url: 'ch:0', navigable: true, state: 'cached', cachedBytes: 512 },
            ],
          },
        };
      }
      assert.equal(method, 'manga.entry.get');
      const pageId = 'mp1:' + '0'.repeat(64);
      return {
        data: {
          entry: {
            chapter: {
              chapterIndex: 0,
              totalPages: 5,
              pageStart: 0,
              cached: true,
              resources: [],
              manifest: {
                chapter: { sourceId: 'src-a', bookId: 'manga-1', chapterId: 'ch:0' },
                manifestVersion: 'v1',
                sourceRuleVersion: 'rule-v1',
                decodeRevision: 'identity-v1',
                pages: [{ pageId, ordinal: 0, resourceRef: 'manga:' + pageId }],
              },
            },
            targetOrdinal: 0,
            recoveryRequired: false,
            progress: { token: { epoch: 1, revision: 0 }, location: null },
          },
        },
      };
    },
    async isOfflineImageChapterComplete() {
      return true;
    },
  };

  const snapshots: Array<{ books: projection.DownloadBookView[]; loading: boolean }> = [];
  const host = new Host(owner, snapshot => snapshots.push({ books: snapshot.books, loading: snapshot.loading }));
  const reloadPromise = host.reload(() => true);

  // Let fast novels and mangaStorageSummary settle while manga-1 is still held.
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(snapshots.every(snap => snap.books.length === 0), 'must not publish partial unloaded/ready mix before first batch finishes');

  mangaGate.resolve();
  await reloadPromise;

  const final = snapshots.at(-1)!;
  assert.equal(final.loading, false);
  assert.equal(final.books.length, 4);
  assert.ok(final.books.every(book => book.projectionStatus === 'ready'), 'all first-batch books must be ready together');
  const manga = final.books.find(book => book.bookId === 'manga-1')!;
  assert.equal(manga.bytes, 4096, 'manga bytes must be merged even when summary finished before manga hydration');
  assert.ok(priorities.every(p => p === 'background'), 'download page reads should keep background request priority');

  // Remount with matching revision: all rows hit index and publish ready immediately.
  host.retire();
  const remountSnapshots: Array<{ books: projection.DownloadBookView[]; loading: boolean }> = [];
  const host2 = new Host(owner, snapshot => remountSnapshots.push({ books: snapshot.books, loading: snapshot.loading }));
  await host2.reload(() => true);
  const readySnap = remountSnapshots.find(snap => snap.books.length === 4)!;
  assert.equal(readySnap.loading, false);
  assert.ok(readySnap.books.every(book => book.projectionStatus === 'ready'));
  host2.retire();
});

test('reload exceeding initial batch publishes first 12 ready books before tail completes', async () => {
  const shelfBooks = Array.from({ length: 15 }, (_, index) => ({
    sourceId: 'src-b',
    bookId: `book-${index}`,
    contentKind: 'text',
    title: `书 ${index}`,
    author: '作者',
    addedAt: index,
  }));
  const Host = loadHostClass(shelfBooks);
  const tailGate = deferred();
  const owner = {
    supportsCoreCapability: () => true,
    captureReadingContentValidity: () => () => true,
    bookAcquisitions: () => ({ downloadStatusRevision: () => 1, subscribeDownloadStatus: () => () => {} }),
    async mangaStorageSummary() { return {}; },
    async requestBook(_method: string, params: Record<string, unknown>) {
      const bookId = String(params['bookId']);
      const ordinal = Number(bookId.replace('book-', ''));
      if (ordinal >= 12) await tailGate.promise;
      return {
        data: {
          sourceId: 'src-b',
          bookId,
          tocAvailable: true,
          chapters: [
            { chapterIndex: 0, title: '第一章', url: 'ch:0', navigable: true, state: 'cached', cachedBytes: 100 },
          ],
        },
      };
    },
  };

  const snapshots: Array<{ books: projection.DownloadBookView[]; loading: boolean }> = [];
  const host = new Host(owner, snapshot => snapshots.push({ books: snapshot.books, loading: snapshot.loading }));
  const reloadPromise = host.reload(() => true);
  await new Promise(resolve => setTimeout(resolve, 25));

  const firstViewport = snapshots.find(snap => snap.books.length === 15);
  assert.ok(firstViewport !== undefined, 'first viewport batch should publish once initial 12 are ready');
  assert.equal(firstViewport.loading, true);
  assert.ok(firstViewport.books.slice(0, 12).every(book => book.projectionStatus === 'ready'));
  assert.ok(firstViewport.books.slice(12).every(book => book.projectionStatus === 'unloaded'));

  tailGate.resolve();
  await reloadPromise;
  const final = snapshots.at(-1)!;
  assert.equal(final.loading, false);
  assert.ok(final.books.every(book => book.projectionStatus === 'ready'));
  host.retire();
});

test('online novel without cached images keeps text cachedBytes when attributed-only, and becomes undefined when unattributed files exist', async () => {
  const shelfBooks = [
    { sourceId: 'src-a', bookId: 'novel-clean', contentKind: 'text', title: '纯净小说', author: '甲', addedAt: 1 },
    { sourceId: 'src-a', bookId: 'novel-unknown', contentKind: 'text', title: '未归属小说', author: '乙', addedAt: 2 },
  ];
  const Host = loadHostClass(shelfBooks);
  const imageBytesByBook = new Map<string, number | undefined>([
    [JSON.stringify(['src-a', 'novel-clean']), 0],
    [JSON.stringify(['src-a', 'novel-unknown']), undefined],
  ]);

  const owner = {
    supportsCoreCapability: () => true,
    captureReadingContentValidity: () => () => true,
    bookAcquisitions: () => ({ downloadStatusRevision: () => 1, subscribeDownloadStatus: () => () => {} }),
    getDownloadStorageGateway: () => ({
      bookImageBytes: (sourceId: string, bookId: string) => imageBytesByBook.get(JSON.stringify([sourceId, bookId])),
    }),
    async mangaStorageSummary() {
      return { totalBytes: 512, retainedBytes: 512, automaticBytes: 0, cleanableBytes: 0 };
    },
    async requestBook(_method: string, params: Record<string, unknown>) {
      return {
        data: {
          sourceId: 'src-a',
          bookId: String(params['bookId']),
          tocAvailable: true,
          chapters: [
            { chapterIndex: 0, title: '第一章', url: 'ch:0', navigable: true, state: 'cached', cachedBytes: 512 },
          ],
        },
      };
    },
  };

  const snapshots: Array<{ books: projection.DownloadBookView[]; loading: boolean }> = [];
  const host = new Host(owner, snapshot => snapshots.push({ books: snapshot.books, loading: snapshot.loading }));
  await host.reload(() => true);

  const final = snapshots.at(-1)!;
  assert.equal(final.loading, false);
  const cleanNovel = final.books.find(book => book.bookId === 'novel-clean')!;
  const unknownNovel = final.books.find(book => book.bookId === 'novel-unknown')!;
  assert.equal(cleanNovel.bytes, 512, 'clean novel should retain正文 cachedBytes when image bytes are 0');
  assert.equal(unknownNovel.bytes, undefined, 'novel should become undefined when unattributed image bytes exist');
  host.retire();
});

test('SharedDownloadStorageGateway.bookImageBytes and ReadingImageDiskCache.hasUnattributedReadingStorageFiles distinguish attributed-only vs unattributed disks', async () => {
  const ReadingImageDiskCache = await loadReadingImageDiskCacheClass();
  const cache = new ReadingImageDiskCache({ filesDir: '/tmp/reader-download-storage-test' });
  const hashDir = 'a'.repeat(64);
  const attributedFile = {
    path: `${cache.rootDirectory()}/${hashDir}/img1.jpg`,
    bytes: 256,
    owners: [{ sourceId: 'src-a', bookId: 'manga-1', chapterIndex: 0 }],
    textOwner: undefined,
  };
  const unattributedFile = {
    path: `${cache.rootDirectory()}/${hashDir}/orphan.jpg`,
    bytes: 128,
    owners: [],
    textOwner: undefined,
  };
  assert.equal(cache.hasUnattributedReadingStorageFiles({ files: [attributedFile], hostImageChapters: [], protectedChapters: [] }), false);
  assert.equal(cache.hasUnattributedReadingStorageFiles({ files: [attributedFile, unattributedFile], hostImageChapters: [], protectedChapters: [] }), true);

  let currentFiles = [attributedFile];
  const makeSnapshot = () => ({
    files: currentFiles,
    hostImageChapters: [],
    protectedChapters: [],
  });
  const gateway = new SharedDownloadStorageGateway(
    {
      readDownloadStorageBindings: async () => ({ retainedChapters: [], protectedChapters: [] }),
      request: async () => ({
        data: {
          totalBytes: 0,
          retainedBytes: 0,
          automaticBytes: 0,
          cleanableBytes: 0,
          hasMore: false,
          protectedChapters: [],
          removedChapters: [],
        },
      }),
    },
    {
      captureReadingStorageInventory: async () => makeSnapshot(),
      isReadingStorageInventoryCurrent: () => true,
      readingStorageSummary: async () => ({ totalBytes: 256, retainedBytes: 256, automaticBytes: 0, cleanableBytes: 0 }),
      readingStorageBookIndex: async () => new Map([[JSON.stringify(['src-a', 'manga-1']), 256]]),
      hasUnattributedReadingStorageFiles: (snap: Record<string, unknown>) => cache.hasUnattributedReadingStorageFiles(snap),
    },
    {
      loadLegacyProtection: async () => [],
      saveLegacyProtection: async () => {},
    },
  );

  await gateway.summary(() => true);
  assert.equal(gateway.bookImageBytes('src-a', 'manga-1'), 256);
  assert.equal(gateway.bookImageBytes('src-a', 'novel-1'), 0);

  currentFiles = [attributedFile, unattributedFile];
  await gateway.summary(() => true);
  assert.equal(gateway.bookImageBytes('src-a', 'novel-1'), undefined);
});

test('completed download books construct routed reading targets from the admitted resume chapter', () => {
  const book = {
    key: JSON.stringify(['src-a', 'book-1']),
    shelfBook: {
      sourceId: 'src-a', bookId: 'book-1', title: '示例小说', author: '作者',
      readingPosition: { chapterIndex: 3 }, lastReadAt: 10,
    },
    sourceId: 'src-a', bookId: 'book-1', title: '示例小说', author: '作者', sourceLabel: '书源',
    contentKind: 'novel', statusAction: 'completed', stateLabel: '已下载', chapters: [
      { key: JSON.stringify(['src-a', 'book-1', 3]), sourceId: 'src-a', bookId: 'book-1', index: 3,
        title: '第四章', chapterId: 'chapter-3', navigable: true, localComplete: true,
        stateLabel: '已下载', queueState: 'completed' },
    ], projectionStatus: 'ready',
  } as projection.DownloadBookView;

  const target = projection.describeDownloadReadingTarget(book);
  assert.equal(target.route, 'novelReader');
  assert.equal(target.contentKind, 'novel');
  assert.equal(target.chapterIndex, 3);
  assert.equal(target.chapterId, 'chapter-3');
  assert.equal(target.wired, true);
});
