import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const noopProxy = 'const fn = () => noop; const noop = new Proxy(fn, { get: (_t, k) => k === "then" ? undefined : noop, construct: () => noop });';

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/SourceService') || specifier.endsWith('/SourceService.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent('export class SourceGateway {}')}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/BookshelfFlowService') || specifier.endsWith('/BookshelfFlowService.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent('export class BookshelfFlowGateway {}')}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/ReaderRuntimeOwner') || specifier.endsWith('/ReaderRuntimeOwner.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent('export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }')}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@reader/core-harmony') {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          export class ReaderCoreRequestError extends Error {}
          export function isReaderCoreTransactionPendingError() { return false; }
        `)}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@kit.ArkTS') {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          export const util = {
            TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
            TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
            generateRandomUUID: () => '00000000-0000-4000-8000-000000000001',
          };
        `)}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@kit.ArkData') {
      return {
        url: `data:text/javascript,${encodeURIComponent('export const uniformTypeDescriptor = { getUniformDataTypeByFilenameExtension: () => "" };')}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@kit.ImageKit') {
      return {
        url: `data:text/javascript,${encodeURIComponent('export const image = {};')}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@kit.PerformanceAnalysisKit') {
      return {
        url: `data:text/javascript,${encodeURIComponent('export const hilog = { info() {}, warn() {}, error() {}, debug() {} };')}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@ohos.hilog') {
      return {
        url: `data:text/javascript,${encodeURIComponent('export default { info() {}, warn() {}, error() {}, debug() {} };')}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@ohos.util') {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          export default {
            TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
            TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
            generateRandomUUID: () => '00000000-0000-4000-8000-000000000001',
          };
        `)}`,
        shortCircuit: true,
      };
    }
    if (specifier === '@ohos.file.fs') {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          export default {
            async readText() {
              const err = new Error('ENOENT');
              err.code = 13900002;
              throw err;
            },
          };
        `)}`,
        shortCircuit: true,
      };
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

const { ReadingEntryHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
const { ReadingEntryPreparation } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
const { SourceSwitchHost } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
const { RemoteReadingSourceError } =
  await import('../../entry/src/main/ets/features/reading/application/RemoteContentAdmission.ts');
hooks.deregister();

test('ReadingEntryHost runs at most one local rematerialize and one deferred directory projection per open', async () => {
  let parseCount = 0;
  let bookmarkQueryCount = 0;
  const snapshots: Array<{ loadingMessage: string; verdict: string }> = [];
  const runtime = {
    async retainedLocalBookSourcePath() {
      return '/files/reader-import/books/migr.source';
    },
    getUIAbilityContext() {
      return { filesDir: '/tmp/entry-host-test' };
    },
    readingEntryPreparations() {
      return {
        setPaused: () => {},
        take: () => undefined,
        releaseOptionalMemory: () => {},
        setVisibleBooks: () => {},
        captureValidity: () => () => true,
        captureContentValidity: () => () => true,
      };
    },
    noteReadingPreparationIntent() {},
    setReadingPreparationContext() {},
    mangaOfflineProbeFor() { return undefined; },
    bookAcquisitions() {
      return {
        readingProjectionRevision: () => 0,
        setPreparationVisible: () => {},
        hasCurrentCatalogProjection: () => false,
        presentationContentKind: () => undefined,
        acquireBook: async () => { throw new Error('unused'); },
      };
    },
    getAppearanceStore() { return { async load() { return {}; } }; },
    getReadingProgressJournal() { return { async reconcileAll() { return []; }, async all() { return []; } }; },
    supportsCoreCapability() { return false; },
    async request(method: string) {
      if (method === 'bookshelf.get') {
        return {
          data: {
            book: { sourceId: 'local', bookId: 'local-migr-book', title: 'TestNovel', author: 'A', addedAt: 1 },
            originalExpectation: { state: 'present' },
          },
        };
      }
      if (method === 'local_book.toc') {
        throw new Error('local_book_not_materialized');
      }
      if (method === 'import.parse') {
        parseCount += 1;
        throw new Error('local_book_position_migration_required: existing progress and bookmarks were preserved');
      }
      if (method === 'bookmark.list' || method === 'bookmark.load' || method === 'bookmarks.list') {
        bookmarkQueryCount += 1;
        return { data: { items: [], stale: false } };
      }
      throw new Error(`unexpected method: ${method}`);
    },
  };

  const entryHost = new ReadingEntryHost(runtime as never);
  const lease = {
    isCurrent: () => true,
    projectionAllowed: () => true,
    currentDirectory: () => [],
    offlineGeneration: () => 0,
    membership: () => ({ generation: 1, blocked: false, value: true }),
    changed: (snapshot: { loadingMessage: string; verdict: string }) => { snapshots.push(snapshot); },
    cacheDecision: async () => false,
    notice: () => {},
    refreshShelf: () => {},
    diagnostic: () => {},
  };

  await entryHost.openLocal(
    { sourceId: 'local', bookId: 'local-migr-book', title: 'TestNovel', author: 'A', addedAt: 1 } as never,
    lease as never,
    false,
  );
  assert.equal(parseCount, 1);
  assert.match(snapshots.at(-1)?.loadingMessage ?? '', /已保留原有阅读进度与书签/);

  const projectFirst = entryHost.deferredDirectoryProjection();
  assert.ok(projectFirst !== undefined);
  projectFirst?.();
  // Once projection starts for the open scope, repeated calls return undefined (no duplicate projection).
  assert.equal(entryHost.deferredDirectoryProjection(), undefined);
  assert.ok(bookmarkQueryCount <= 1);

  await entryHost.retryCatalog();
  assert.equal(parseCount, 2);
  assert.equal(entryHost.snapshot().book?.bookId, 'local-migr-book');
  assert.match(snapshots.at(-1)?.loadingMessage ?? '', /已保留原有阅读进度与书签/);
});

test('SourceSwitchHost.publicFailure maps NETWORK_ENVIRONMENT, SOURCE_UNAVAILABLE, POSITION_CONTEXT_STALE, and STORAGE_FAILED', () => {
  const switchHost = new SourceSwitchHost({} as never);
  const publicFailure = (switchHost as unknown as { publicFailure(err: unknown): string }).publicFailure.bind(switchHost);

  assert.match(
    publicFailure(new RemoteReadingSourceError('NETWORK_ENVIRONMENT', 'offline', 'book.toc')),
    /当前网络不可用/,
  );
  assert.match(
    publicFailure(new RemoteReadingSourceError('SOURCE_UNAVAILABLE', 'disabled', 'book.toc')),
    /目标书源已停用或删除/,
  );
  assert.match(
    publicFailure(new RemoteReadingSourceError('POSITION_CONTEXT_STALE', 'stale', 'chapter.content')),
    /阅读位置校验已变更/,
  );
  assert.match(
    publicFailure(new RemoteReadingSourceError('STORAGE_FAILED', 'sqlite err', 'chapter.content')),
    /本地数据读写异常/,
  );
});

test('optional shelf entry asks for one bounded cache read and retires it with the viewport', async () => {
  const dispatched = Promise.withResolvers<void>();
  const settle = Promise.withResolvers<void>();
  let shouldCancel: (() => boolean) | undefined;
  const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
  const owner = new ReadingEntryPreparation({
    supportsCoreCapability: (capability: string) =>
      capability === 'reading.entry.snapshot.v1' || capability === 'reading.entry.snapshot.window.v1',
    async request(method: string, params: Record<string, unknown>, options: { shouldCancel?: () => boolean }) {
      requests.push({ method, params });
      shouldCancel = options.shouldCancel;
      dispatched.resolve();
      await settle.promise;
      throw new Error('optional cache read retired');
    },
  } as never);

  owner.setVisibleBooks([{ sourceId: 'source', bookId: 'book', contentKind: 'text', remoteBookSeed: {
    sourceId: 'source', bookId: 'book', title: 'Novel', author: '', detailUrl: 'https://example.test/novel',
  } }]);
  await dispatched.promise;
  assert.deepEqual(requests, [{ method: 'reading.entry.snapshot',
    params: { sourceId: 'source', bookId: 'book', windowScalarLimit: 8192 } }]);
  assert.equal(shouldCancel?.(), false);
  owner.setPaused(true);
  assert.equal(shouldCancel?.(), true);
  settle.resolve();
  assert.equal(owner.take('source', 'book'), undefined);
  owner.close();
});
