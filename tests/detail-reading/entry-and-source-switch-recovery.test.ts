import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
  },
  suffixes: READING_COMMON_SUFFIXES,
});

const { ReadingEntryHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts');
const { ReadingEntryPreparation } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
const { SourceSwitchHost } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
const { RemoteReadingSourceError } =
  await import('../../entry/src/main/ets/common/reading/RemoteContentAdmission.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { ReaderRuntimeOwner: Owner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner');
hooks.deregister();

test('ReadingEntryHost runs at most one local rematerialize and one deferred directory projection per open', async (t) => {
  let parseCount = 0;
  let emptyCatalog = false;
  let bookmarkQueryCount = 0;
  const snapshots: Array<{ loadingMessage: string; verdict: string }> = [];
  const owner = Owner.install({} as never);
  t.after(() => owner.close());
  const runtime = Object.assign(owner, {
    currentLibraryActivationChecker: () => () => true,
    trackLibraryOperation<T>(task: Promise<T>) { return task; },
    localBooks: {
      async retainedLocalBookSourcePath() {
        return '/files/reader-import/books/migr.source';
      },
    },
    getUIAbilityContext() {
      return { filesDir: join(tmpdir(), 'entry-host-test') };
    },
    readingEntryPreparations() {
      return {
        noteReadingPreparationIntent: () => {},
        setForeground: () => {},
        setPaused: () => {},
        take: () => undefined,
        releaseOptionalMemory: () => {},
        setVisibleBooks: () => {},
        captureValidity: () => () => true,
        captureContentValidity: () => () => true,
      };
    },
    bookAcquisitions() {
      return {
        readingProjectionRevision: () => 0,
        setPreparationVisible: () => {},
        hasCurrentCatalogProjection: async () => false,
        presentationContentKind: () => undefined,
        acquireBook: async () => { throw new Error('unused'); },
      };
    },
    getAppearanceStore() { return { async load() { return {}; } }; },
    background: {
      drainLegacyReadingProgress: async () => {},
      notifyBackgroundReadingProgressConfirmed: () => {},
      getReadingRecordGateway: () => ({ currentDeviceId: async () => 'device' }),
    },
    supportsCoreCapability() { return false; },
    async request(method: string) {
      if (method === 'bookshelf.get') {
        return {
          data: {
            book: { sourceId: 'local', bookId: 'local-migr-book', title: 'TestNovel', author: 'A', addedAt: 1, sortIndex: 0 },
            originalExpectation: { state: 'present' },
          },
        };
      }
      if (method === 'local_book.toc') {
        if (emptyCatalog) return { data: { sourceId: 'local', bookId: 'local-migr-book', toc: [] } };
        throw new ReaderCoreRequestError({
          protocolVersion: 1,
          requestId: 1,
          type: 'error',
          error: {
            code: 'NOT_FOUND',
            message: 'local_book_not_materialized',
            retryable: false,
            details: { reason: 'local_book_not_materialized' },
          },
        });
      }
      if (method === 'import.parse') {
        parseCount += 1;
        throw new ReaderCoreRequestError({
          protocolVersion: 1,
          requestId: 2,
          type: 'error',
          error: {
            code: 'INVALID_PARAMS',
            message: 'local_book_position_migration_required: existing progress and bookmarks were preserved',
            retryable: false,
            details: { reason: 'local_book_position_migration_required' },
          },
        });
      }
      if (method === 'bookmark.list') {
        bookmarkQueryCount += 1;
        return { data: { items: [], stale: false } };
      }
      throw new Error(`unexpected method: ${method}`);
    },
  });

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
  emptyCatalog = true;
  await entryHost.retryCatalog();
  assert.equal(parseCount, 3);
  assert.equal(entryHost.snapshot().verdict, 'contentUnavailable');
  assert.match(entryHost.snapshot().loadingMessage, /已保留原有阅读进度与书签/);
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
