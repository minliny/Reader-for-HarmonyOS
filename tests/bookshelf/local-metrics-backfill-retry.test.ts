import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@reader/core-harmony': 'export class ReaderCoreRequestError extends Error { constructor(event) { super("core request failed"); this.event = event; } }',
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/ReaderCoreGateway': 'export class ReaderCoreGateway { constructor(_owner) {} }',
    '/LocalBookImportGateway': 'export class LocalBookImportGateway { constructor(_owner) {} }',
    '/SourceGateway': 'export class SourceGateway {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
  },
});

const { BookshelfFlowGateway } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts'
);
const { flushRegisteredLibraryCaches, clearLibraryActivationCacheResets } = await import(
  '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts'
);
hooks.deregister();

function localBook(bookId: string) {
  return {
    sourceId: 'local',
    bookId,
    title: `Local ${bookId}`,
    author: 'Author',
    contentKind: 'text' as const,
    readProgress: -1,
    readingPosition: undefined,
    currentChapterTitle: 'Chapter 1',
  };
}

type RequestOptionsLike = { shouldCancel?: () => boolean };

function createHarness(
  requestBook: (
    method: string,
    params: Record<string, unknown>,
    options: RequestOptionsLike,
    priority: string,
  ) => Promise<unknown>,
) {
  const calls: Array<{ method: string; params: Record<string, unknown>; priority: string }> = [];
  const owner = {
    async requestBook(
      method: string,
      params: Record<string, unknown>,
      options: RequestOptionsLike,
      priority: string,
    ) {
      calls.push({ method, params, priority });
      return await requestBook(method, params, options, priority);
    },
  };
  const gateway = new BookshelfFlowGateway(owner as never);
  return { owner, gateway, calls };
}

test('temporary requestBook failure does not poison the revision dedupe cache', async () => {
  let attempts = 0;
  const h = createHarness(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('RUNTIME_BUSY');
    return { data: {} };
  });
  const books = [localBook('book-temp-fail')];

  assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => true), false);
  assert.equal(h.calls.length, 1);

  assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => true), true);
  assert.equal(h.calls.length, 2, 'a transient failure must allow retrying the same revision');
  assert.equal(h.calls[1].method, 'local_book.content.metrics');
  assert.deepEqual(h.calls[1].params, { bookId: 'book-temp-fail' });
  assert.equal(h.calls[1].priority, 'background');
});

test('mid-flight cancellation does not poison the revision dedupe cache', async () => {
  let current = true;
  let attempts = 0;
  const h = createHarness(async (_method, _params, options) => {
    attempts += 1;
    if (attempts === 1) {
      current = false;
      assert.equal(options.shouldCancel?.(), true);
      return { data: {} };
    }
    return { data: {} };
  });
  const books = [localBook('book-cancelled')];

  assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => current), false);
  assert.equal(attempts, 1);

  current = true;
  assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => current), true);
  assert.equal(attempts, 2, 'a cancelled attempt must be retried under the same revision');
});

test('successful backfill keeps same-revision dedupe and re-runs when revision changes', async () => {
  let attempts = 0;
  const h = createHarness(async () => {
    attempts += 1;
    return { data: {} };
  });
  const books = [localBook('book-ok')];

  assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => true), true);
  assert.equal(attempts, 1);

  assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => true), false);
  assert.equal(attempts, 1, 'a completed book stays deduped under the same revision');

  assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-2', () => true), true);
  assert.equal(attempts, 2, 'a new revision re-runs backfill for the same book');
});

test('concurrent reentry does not dispatch the same book twice while in flight', async () => {
  const gate = Promise.withResolvers<void>();
  let attempts = 0;
  const h = createHarness(async () => {
    attempts += 1;
    await gate.promise;
    return { data: {} };
  });
  const books = [localBook('book-concurrent')];

  const first = h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => true);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);

  const second = h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => true);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(attempts, 1, 'an in-flight book must not be dispatched again concurrently');

  gate.resolve();
  assert.equal(await first, true);
  assert.equal(await second, false);
  assert.equal(attempts, 1);
  assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => true), false);
  assert.equal(attempts, 1);
});

test('library activation cache reset clears backfill dedupe state', async () => {
  let attempts = 0;
  const h = createHarness(async () => {
    attempts += 1;
    return { data: {} };
  });
  const books = [localBook('book-reset')];
  try {
    assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => true), true);
    assert.equal(attempts, 1);
    flushRegisteredLibraryCaches(undefined, h.owner);
    assert.equal(await h.gateway.backfillLocalMetrics(books as never, 'rev-1', () => true), true);
    assert.equal(attempts, 2);
  } finally {
    clearLibraryActivationCacheResets(h.owner);
  }
});
