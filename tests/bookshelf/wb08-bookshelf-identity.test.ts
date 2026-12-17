import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/LocalBookImportGateway': 'export class LocalBookImportGateway {}',
    '/SourceGateway': 'export class SourceGateway {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/BundledBookSourceSupply': 'export async function sha256Hex() { return "0".repeat(64); }',
  },
});

const { BookshelfOperationOwner, BookshelfCatalogOwner } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts'
);
const { markPreDispatchReadableAddFailure } = await import(
  '../../entry/src/main/ets/common/BookRequestTypes.ts'
);
hooks.deregister();

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res): void => { resolve = res; });
  return { promise, resolve };
}

async function flush(rounds: number = 12): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
  await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
}

async function waitFor(predicate: () => boolean, rounds: number = 300): Promise<void> {
  for (let attempt = 0; attempt < rounds; attempt += 1) {
    if (predicate()) return;
    await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
  }
  assert.fail('condition was not reached');
}

interface AdmissionRow {
  key: string;
  adding: boolean;
  cancelling: boolean;
  canRetryCancellation?: boolean;
  confirmation: string;
  membership?: boolean;
  message: string;
}

function createOperationOwner(options: {
  add?: (params: Record<string, unknown>) => Promise<{ data: Record<string, unknown> }>;
  cancel?: (sourceId: string, bookId: string) => Promise<void>;
  shelfBook?: () => Promise<{ data: Record<string, unknown> }>;
} = {}) {
  const cancelCalls: string[] = [];
  const acquisitions = {
    addReadableBook: (params: Record<string, unknown>): Promise<{ data: Record<string, unknown> }> => {
      if (options.add !== undefined) return options.add(params);
      return Promise.resolve({
        data: { sourceId: params['sourceId'], bookId: params['bookId'], created: true, addedAt: 100 },
      });
    },
    cancelReadableBook: async (sourceId: string, bookId: string): Promise<void> => {
      cancelCalls.push(bookId);
      if (options.cancel !== undefined) await options.cancel(sourceId, bookId);
    },
  };
  const fakeRuntime = {
    supportsCoreCapability: () => false,
    currentLibraryActivationChecker: () => () => true,
    request: async (method: string): Promise<{ data: Record<string, unknown> }> => {
      if (method === 'bookshelf.get') {
        return options.shelfBook !== undefined ? options.shelfBook() : { data: { book: null } };
      }
      return { data: {} };
    },
    bookAcquisitions: () => acquisitions,
  };
  const owner = new BookshelfOperationOwner(fakeRuntime as never);
  let latest: AdmissionRow[] = [];
  owner.observe(1, (_operation, readable) => {
    if (readable !== undefined) {
      latest = readable.map((item): AdmissionRow => ({
        key: item.key, adding: item.adding, cancelling: item.cancelling,
        canRetryCancellation: item.canRetryCancellation, confirmation: item.confirmation,
        membership: item.membership, message: item.message,
      }));
    }
  });
  return { owner, cancelCalls, latest: (): AdmissionRow[] => latest };
}

test('WB08: a confirmed readable add keeps its identity when cancellation readback fails and settles on retry', async () => {
  const book = { sourceId: 'src', bookId: 'b1', title: 'Book', author: 'Author' };
  const key = book.sourceId + '\u0000' + book.bookId;
  const addReply = deferred<{ data: Record<string, unknown> }>();
  const cancelReply = deferred<void>();
  let failReadback = false;
  const harness = createOperationOwner({
    add: () => addReply.promise,
    cancel: async (): Promise<void> => { await cancelReply.promise; },
    shelfBook: async (): Promise<{ data: Record<string, unknown> }> => {
      if (failReadback) throw new Error('READBACK_UNAVAILABLE');
      return { data: { book: null } };
    },
  });
  const effects: Array<{ membership?: boolean; duplicate: boolean }> = [];
  try {
    const adding = harness.owner.addReadable(book, () => true, (effect) => { effects.push(effect); });
    await flush();
    const cancelling = harness.owner.cancelReadable(
      book.sourceId, book.bookId, () => true, (effect) => { effects.push(effect); },
    );
    await flush();
    const active = harness.latest().find(row => row.key === key);
    assert.equal(active?.confirmation, 'none');
    assert.equal(active?.cancelling, true);

    addReply.resolve({ data: { sourceId: book.sourceId, bookId: book.bookId, created: true, addedAt: 100 } });
    await adding;
    const confirmed = harness.latest().find(row => row.key === key);
    assert.equal(confirmed?.confirmation, 'confirmed');
    assert.equal(confirmed?.membership, true);
    assert.equal(confirmed?.cancelling, true, 'the confirmed add stays visible while its cancellation is in flight');

    failReadback = true;
    cancelReply.resolve();
    await cancelling;
    const uncertain = harness.latest().find(row => row.key === key);
    assert.equal(uncertain?.confirmation, 'confirmed', 'a failed readback must not erase the confirmed add identity');
    assert.equal(uncertain?.membership, true, 'membership stays confirmed until a readback proves removal');
    assert.equal(uncertain?.canRetryCancellation, true);
    assert.equal(uncertain?.cancelling, false);
    assert.match(uncertain?.message ?? '', /^取消状态未确认，请重试：READBACK_UNAVAILABLE$/);
    assert.deepEqual(effects, [
      { membership: true, duplicate: false },
      { membership: true, duplicate: false },
    ]);

    failReadback = false;
    await harness.owner.cancelReadable(
      book.sourceId, book.bookId, () => true, (effect) => { effects.push(effect); },
    );
    const settled = harness.latest().find(row => row.key === key);
    assert.equal(settled?.membership, false);
    assert.equal(settled?.canRetryCancellation, false);
    assert.equal(settled?.confirmation, 'confirmed');
    assert.equal(settled?.message, '已取消加入书架');
    assert.deepEqual(effects[2], { membership: false, duplicate: false });
    assert.deepEqual(harness.cancelCalls, ['b1', 'b1']);
  } finally {
    await flush();
  }
});

test('WB08: a pre-dispatch readable add rejection stays rejected while an unclassified failure keeps its unknown identity', async () => {
  const rejectedBook = { sourceId: 'src', bookId: 'disabled', title: 'Disabled', author: 'Author' };
  const unknownBook = { sourceId: 'src', bookId: 'unknown', title: 'Unknown', author: 'Author' };
  const harness = createOperationOwner({
    add: (params): Promise<{ data: Record<string, unknown> }> => {
      if (params['bookId'] === rejectedBook.bookId) {
        const error = new Error('书源已停用或删除');
        markPreDispatchReadableAddFailure(error);
        return Promise.reject(error);
      }
      if (params['bookId'] === unknownBook.bookId) return Promise.reject(new Error('UPSERT_REPLY_LOST'));
      return Promise.resolve({
        data: { sourceId: params['sourceId'], bookId: params['bookId'], created: true, addedAt: 100 },
      });
    },
  });
  const effects: Array<{ membership?: boolean; duplicate: boolean }> = [];
  const rejectedKey = rejectedBook.sourceId + '\u0000' + rejectedBook.bookId;
  const unknownKey = unknownBook.sourceId + '\u0000' + unknownBook.bookId;
  try {
    await harness.owner.addReadable(rejectedBook, () => true, (effect) => { effects.push(effect); });
    const rejected = harness.latest().find(row => row.key === rejectedKey);
    assert.equal(rejected?.confirmation, 'rejected');
    assert.equal(rejected?.membership, undefined);
    assert.equal(rejected?.canRetryCancellation, false);
    assert.equal(rejected?.message, '加入书架未完成：书源已停用或删除');
    assert.deepEqual(effects[0], { membership: undefined, duplicate: false });

    await harness.owner.addReadable(unknownBook, () => true, (effect) => { effects.push(effect); });
    const unknown = harness.latest().find(row => row.key === unknownKey);
    assert.equal(unknown?.confirmation, 'unknown');
    assert.equal(unknown?.membership, undefined);
    assert.equal(unknown?.message, '加入书架未完成：UPSERT_REPLY_LOST');
    for (let index = 0; index < 40; index += 1) {
      await harness.owner.addReadable(
        { sourceId: 'src', bookId: `other-${index}`, title: `Other ${index}`, author: 'Author' },
        () => true,
        () => {},
      );
    }
    const retained = harness.latest().find(row => row.key === unknownKey);
    assert.equal(retained?.confirmation, 'unknown', 'an unknown write keeps its original retry identity after settled adds');
    assert.equal(retained?.message, '加入书架未完成：UPSERT_REPLY_LOST');
  } finally {
    await flush();
  }
});

test('WB08: a catalog check keeps per-book identity for batch partial success and readback failure', async () => {
  const books = [
    { sourceId: 'src-a', bookId: 'b0', title: 'Book 0', author: 'Author', contentKind: 'text' as const, lastCheckAt: 0 },
    { sourceId: 'src-b', bookId: 'b1', title: 'Book 1', author: 'Author', contentKind: 'text' as const, lastCheckAt: 0 },
  ];
  const acquired: Array<{ bookId: string; forceRefresh: boolean; priority: string }> = [];
  const prefetched: string[] = [];
  const projected: unknown[] = [];
  let failReadback = true;
  const snapshots: Array<{ manualRunning: boolean; facts?: { fact: string; value?: unknown; canRetry?: boolean; message?: string } }> = [];
  const fakeRuntime = {
    mangaProbes: {},
    bookAcquisitions: () => ({
      sourceRegistryRevision: () => 1,
      visibilityChanged: () => {},
      acquireBook: async (seed: { bookId: string }, options: { forceRefresh: boolean }, priority: string) => {
        acquired.push({ bookId: seed.bookId, forceRefresh: options.forceRefresh, priority });
        if (seed.bookId === 'b1') throw new Error('SOURCE_DISABLED');
        return { bookId: seed.bookId, contentKind: 'text' };
      },
    }),
  };
  const catalog = new BookshelfCatalogOwner(
    fakeRuntime as never,
    () => true,
    () => ({
      loadAll: async () => ({ books, total: books.length, unfilteredTotal: books.length,
        unfilteredOnlineTotal: books.length, projectionRevision: 'filtered/1' }),
      load: async () => {
        if (failReadback) throw new Error('READBACK_FAILED');
        return { books, total: books.length, unfilteredTotal: books.length,
          unfilteredOnlineTotal: books.length, projectionRevision: 'filtered/1' };
      },
    }) as never,
    () => 1_000,
  );
  const binding = {
    identity: 'shelf-1',
    current: () => true,
    automaticAllowed: () => true,
    revision: () => 'filtered/1',
    readGeneration: () => 1,
    filter: () => ({ readingState: 'all', sourceKind: 'online', contentKind: 'text' }),
    emit: (snapshot: typeof snapshots[number]): void => { snapshots.push(snapshot); },
    project: (state: unknown): void => { projected.push(state); },
    prefetch: async (session: { bookId: string }): Promise<void> => { prefetched.push(session.bookId); },
    diagnostic: () => {},
  };
  try {
    assert.equal(catalog.attach(binding as never), true);
    catalog.manual(books as never, binding as never, 60_000);
    await waitFor(() => catalog.snapshot().facts !== undefined && !catalog.snapshot().manualRunning);
    const failed = catalog.snapshot();
    assert.deepEqual(acquired.map(item => item.bookId).sort(), ['b0', 'b1']);
    assert.equal(acquired.every(item => item.forceRefresh && item.priority === 'foreground'), true);
    assert.deepEqual(prefetched, ['b0']);
    assert.equal(failed.readbackFailed, true);
    assert.equal(failed.facts?.fact, 'refreshFailed');
    assert.equal(failed.facts?.canRetry, true);
    assert.deepEqual(failed.facts?.value, { total: 2, attempted: 2, succeeded: 1, failed: 1,
      preparationFailed: 0, cancelled: false });
    assert.match(failed.facts?.message ?? '', /检查完成：成功 1\/2，失败 1；刷新失败，保留原书架，可只读刷新/);
    assert.deepEqual(projected, [], 'a failed readback must not overwrite the previous shelf projection');

    failReadback = false;
    await catalog.reconcile(failed.facts?.generation ?? 0, binding as never);
    const reconciled = catalog.snapshot();
    assert.equal(reconciled.readbackFailed, false);
    assert.equal(reconciled.facts?.fact, 'partial');
    assert.equal(reconciled.facts?.canRetry, false);
    assert.equal(projected.length, 1);
    assert.match(reconciled.facts?.message ?? '', /检查完成：成功 1\/2，失败 1/);
  } finally {
    await flush();
  }
});
