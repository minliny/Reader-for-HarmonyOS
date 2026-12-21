import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

interface OfflineHooks {
  thirdChapter?: boolean;
  clearBook?: () => Promise<void>;
  clearChapter?: (index: number, options?: Record<string, unknown>) => Promise<void>;
  recoverTextRange?: (recovery: { withdrawn?: Set<number> }) => void;
  prefetchTextRange?: (start: number, end: number) => Promise<unknown>;
  prefetchSelectedChapter?: (index: number) => Promise<{ completedChapters: number; failedChapters: number }>;
  suspendTextRange?: () => boolean;
}
const offlineHooks: OfflineHooks = {};
(globalThis as Record<string, unknown>)['__wb08OfflineHooks'] = offlineHooks;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
    '/ReadingSessionGateway': `export class ReadingSessionGateway {
      static async openCachedCatalogSession(_runtime, seed) {
        return {
          identity: { sourceId: seed.sourceId, bookId: seed.bookId }, contentKind: seed.contentKind ?? 'text',
          acquisitionMode: 'online', detailUrl: seed.bookId, tocUrl: '', hostRequirements: [], continuationVariables: [],
          book: { bookId: seed.bookId, title: seed.title, author: seed.author, coverUrl: seed.coverUrl },
          entries: [
            { index: 0, title: 'Chapter 1', url: 'https://example.test/ch0', navigable: true, variables: [] },
            { index: 1, title: 'Chapter 2', url: 'https://example.test/ch1', navigable: true, variables: [] },
            ...(globalThis.__wb08OfflineHooks.thirdChapter ?
              [{ index: 2, title: 'Chapter 3', url: 'https://example.test/ch2', navigable: true, variables: [] }] : []),
          ],
          catalogVersion: 'cat-v1',
        };
      }
      static async acquireRemoteSession(runtime, seed) { return this.openCachedCatalogSession(runtime, seed); }
    }`,
    '/MangaDownloadActionsGateway': 'export class MangaDownloadActionsGateway {}',
    '/ReadingOfflineGateway': `export class TextPrefetchSuspended extends Error {}
      export class ReadingOfflineGateway {
        constructor(runtime, storage, book, request) { this.request = request; }
        retireLiveClears() {}
        recoverTextRange(_session, _data, _start, _end, recovery) {
          const hooks = globalThis.__wb08OfflineHooks;
          if (hooks && hooks.recoverTextRange) hooks.recoverTextRange(recovery);
          return Promise.resolve();
        }
        async prefetchTextRange(session, start, end) {
          const hooks = globalThis.__wb08OfflineHooks;
          if (hooks && hooks.suspendTextRange && hooks.suspendTextRange()) return Promise.reject(new TextPrefetchSuspended());
          if (hooks && hooks.prefetchTextRange) {
            if (hooks.thirdChapter) await this.request('cache.book.prefetch', {
              ...session.identity, chapterRange: [start, end], requestedAt: Date.now(), progressEvents: true
            });
            return hooks.prefetchTextRange(start, end);
          }
          return Promise.resolve({ completed: new Set(), failures: new Map() });
        }
        prefetchSelectedChapter(_session, index) {
          const hooks = globalThis.__wb08OfflineHooks;
          return hooks && hooks.prefetchSelectedChapter ? hooks.prefetchSelectedChapter(index) :
            Promise.resolve({ completedChapters: 1, failedChapters: 0 });
        }
        clearBook() {
          const hooks = globalThis.__wb08OfflineHooks;
          return hooks && hooks.clearBook ? hooks.clearBook() : Promise.resolve();
        }
        clearChapter(_session, index, _current, _evidence, options) {
          const hooks = globalThis.__wb08OfflineHooks;
          return hooks && hooks.clearChapter ? hooks.clearChapter(index, options) : Promise.resolve();
        }
      }`,
    '/ReadingLegacyOperationDrain': 'export class CacheClearOperationIntentStore {}',
  },
});

const { SharedDownloadCoordinator } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { flushRegisteredLibraryCaches } = await import(
  '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts'
);
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();
const { readerForegroundWork } = await import(
  '../../entry/src/main/ets/common/ReaderForegroundWork.ts'
);

const fingerprint = 'b'.repeat(64);

function makeBook(overrides: Partial<ShelfBook> = {}): ShelfBook {
  return { sourceId: 's1', bookId: 'b1', title: 'Book', author: 'Author', contentKind: 'text', addedAt: 100, ...overrides };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res): void => { resolve = res; });
  return { promise, resolve };
}

function result(requestId: number, data: JsonObject): ReaderCoreResultEvent {
  return { type: 'result', protocolVersion: 1, requestId, data };
}

async function waitFor(predicate: () => boolean, rounds: number = 300): Promise<void> {
  for (let attempt = 0; attempt < rounds; attempt += 1) {
    if (predicate()) return;
    await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
  }
  assert.fail('condition was not reached');
}

async function flush(rounds: number = 12): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
  await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
}

interface ChapterInput {
  index: number;
  state?: string;
  url?: string;
  cachedBytes?: number;
  mangaManifestVersion?: string;
}

interface StatusOverride {
  catalogVersion?: string;
  chapters?: ChapterInput[];
}

interface PendingReceipt {
  binding: { operationId: string; sequence: number; payloadFingerprint: string };
  range: [number, number];
  materializations?: JsonObject[];
  canResume?: boolean;
}

interface CoreOptions {
  book: ShelfBook;
  onStatus?: (call: number) => Promise<StatusOverride | undefined> | StatusOverride | undefined;
  onQueryHead?: (call: number, params: JsonObject) => Promise<void> | void;
  onControl?: (action: string, params: JsonObject) => Promise<void> | void;
  onReceiptRead?: (params: JsonObject) => Promise<void> | void;
  pendingReceipt?: PendingReceipt | (() => PendingReceipt | undefined);
}

interface CoreHandler {
  requests: Array<{ method: string; params: JsonObject }>;
  handler: (method: string, params?: JsonObject) => Promise<ReaderCoreResultEvent>;
}

function createCoreHandler(options: CoreOptions): CoreHandler {
  const requests: Array<{ method: string; params: JsonObject }> = [];
  const book = options.book;
  let statusCalls = 0;
  let headCalls = 0;
  const chapterRows = (list: ChapterInput[] | undefined, fallbackState: string): JsonObject[] => {
    const rows = list ?? [{ index: 0, state: fallbackState }];
    return rows.map((chapter): JsonObject => {
      const state = chapter.state ?? fallbackState;
      return {
        chapterIndex: chapter.index,
        title: `Chapter ${chapter.index + 1}`,
        url: chapter.url ?? `https://example.test/ch${chapter.index}`,
        state,
        cachedBytes: chapter.cachedBytes ?? (state === 'completed' ? 32 : 0),
        ...(chapter.mangaManifestVersion === undefined ? {} : { mangaManifestVersion: chapter.mangaManifestVersion }),
      } as unknown as JsonObject;
    });
  };
  const handler = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    requests.push({ method, params });
    if (method === 'cache.book.status') {
      statusCalls += 1;
      const override = options.onStatus ? await options.onStatus(statusCalls) : undefined;
      return result(1, {
        sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true,
        catalogVersion: override?.catalogVersion ?? 'cat-v1',
        chapters: chapterRows(override?.chapters, 'inProgress'),
      });
    }
    if (method === 'cache.download.operation.query') {
      const operationId = params['operationId'];
      const pending = typeof options.pendingReceipt === 'function' ? options.pendingReceipt() : options.pendingReceipt;
      if (pending !== undefined) {
        const binding = pending.binding;
        const data: JsonObject = {
          sourceId: book.sourceId, bookId: book.bookId,
          chapterRange: pending.range, materializations: pending.materializations ?? [],
        };
        if (typeof operationId !== 'string') {
          return result(2, { head: binding, receipt: null, canResumeOriginal: false });
        }
        if (params['expected'] !== undefined && options.onReceiptRead !== undefined) {
          await options.onReceiptRead(params);
        }
        const canResume = pending.canResume ?? true;
        return result(2, { head: binding, canResumeOriginal: params['expected'] !== undefined ? canResume : false,
          receipt: { action: 'prefetch', phase: 'pending', binding, data } });
      }
      if (typeof operationId === 'string') {
        const action = typeof params['action'] === 'string' ? params['action'] : 'pause';
        const sequence = Number(operationId.split('/')[1] ?? 1);
        const binding = { operationId, sequence, payloadFingerprint: fingerprint };
        const state = action === 'resume' ? 'inProgress' : action === 'cancel' ? 'cancelled' : 'paused';
        return result(2, {
          head: binding, canResumeOriginal: false,
          receipt: { action, phase: 'committed', binding,
            data: { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: params['chapterIndex'], state } },
        });
      }
      headCalls += 1;
      if (options.onQueryHead !== undefined) await options.onQueryHead(headCalls, params);
      return result(2, { head: null, receipt: null, canResumeOriginal: false });
    }
    if (method === 'cache.download.operation.settle') {
      const action = typeof params['action'] === 'string' ? params['action'] : 'pause';
      const binding = {
        operationId: params['operationId'], sequence: params['sequence'],
        payloadFingerprint: params['payloadFingerprint'],
      };
      const state = action === 'resume' ? 'inProgress' : action === 'cancel' ? 'cancelled' : 'paused';
      return result(3, { action, phase: 'settled', binding,
        data: { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: params['chapterIndex'], state } });
    }
    if (method === 'cache.download.pause' || method === 'cache.download.resume' || method === 'cache.download.cancel') {
      const action = method.slice('cache.download.'.length);
      if (options.onControl !== undefined) await options.onControl(action, params);
      const state = action === 'resume' ? 'inProgress' : action === 'cancel' ? 'cancelled' : 'paused';
      return result(4, { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: params['chapterIndex'], state });
    }
    if (method === 'cache.book.prefetch') return result(5, { state: 'completed' });
    if (method === 'source.list') {
      return result(6, { sources: [{ sourceId: book.sourceId, enabled: true, sourceVersion: 'sv-1' }] });
    }
    throw new Error('unexpected request ' + method);
  };
  return { requests, handler };
}

test('WB08: a successful pause still qualifies the catalog, issues one control, and settles it', async () => {
  const book = makeBook();
  const core = createCoreHandler({ book });
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const acceptance = await coordinator.operate('pause', {
      book, chapterIndexes: [0], expectedCatalogVersion: 'cat-v1',
    });
    assert.equal(acceptance, undefined);
    assert.equal(core.requests.filter(request => request.method === 'cache.download.pause').length, 1);
    assert.equal(core.requests.filter(request => request.method === 'cache.download.operation.settle').length, 1);
    assert.deepEqual(coordinator.jobs(), []);
    assert.equal(coordinator.snapshot().error, '');
  } finally {
    await coordinator.close();
  }
});

test('WB08: operate captures its restore epoch before waiting for download storage idle', async () => {
  const book = makeBook();
  const core = createCoreHandler({ book });
  let releaseIdle: (() => void) | undefined;
  let idleRequested = false;
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  }, {
    downloads: {
      waitForDownloadStorageIdle: (): Promise<void> => {
        idleRequested = true;
        return new Promise<void>((resolve): void => { releaseIdle = resolve; });
      },
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const snapshots: number[] = [];
    coordinator.subscribe((): void => { snapshots.push(1); });
    const operation = coordinator.operate('pause', { book, chapterIndexes: [0], expectedCatalogVersion: 'cat-v1' });
    await waitFor(() => idleRequested);
    flushRegisteredLibraryCaches(undefined, runtime);
    const afterReset = snapshots.length;
    const requestsAfterReset = core.requests.length;
    assert.notEqual(releaseIdle, undefined);
    releaseIdle!();
    await assert.rejects(operation, /下载运行环境已关闭/);
    assert.equal(core.requests.length, requestsAfterReset, 'a retired wait must not query or control the next library');
    assert.equal(snapshots.length, afterReset, 'the retired operation must not publish into the new activation');
    assert.deepEqual(coordinator.jobs(), []);
  } finally {
    await coordinator.close();
  }
});

test('WB08: an operation queued behind serial also keeps the epoch captured at entry', async () => {
  const book = makeBook();
  const statusRequested = deferred<void>();
  const releaseStatus = deferred<void>();
  const core = createCoreHandler({
    book,
    onStatus: async (call): Promise<undefined> => {
      if (call === 1) {
        statusRequested.resolve();
        await releaseStatus.promise;
      }
      return undefined;
    },
  });
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const snapshots: number[] = [];
    coordinator.subscribe((): void => { snapshots.push(1); });
    const first = coordinator.operate('pause', { book, chapterIndexes: [0], expectedCatalogVersion: 'cat-v1' });
    await statusRequested.promise;
    const second = coordinator.operate('cancel', { book, chapterIndexes: [0], expectedCatalogVersion: 'cat-v1' });
    await flush();
    flushRegisteredLibraryCaches(undefined, runtime);
    const afterReset = snapshots.length;
    const requestsAfterReset = core.requests.length;
    releaseStatus.resolve();
    await assert.rejects(first, /下载运行环境已关闭/);
    await assert.rejects(second, /下载运行环境已关闭/);
    assert.equal(core.requests.length, requestsAfterReset,
      'neither the in-flight control nor the serial waiter may reach the next library');
    assert.equal(snapshots.length, afterReset);
    assert.deepEqual(coordinator.jobs(), []);
  } finally {
    await coordinator.close();
  }
});

test('WB08: admit stops before core.status when recoverForAdmission returns after a library reset', async () => {
  const book = makeBook();
  const queryRequested = deferred<void>();
  const releaseQuery = deferred<void>();
  const core = createCoreHandler({
    book,
    onQueryHead: async (): Promise<void> => {
      queryRequested.resolve();
      await releaseQuery.promise;
    },
  });
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const snapshots: number[] = [];
    coordinator.subscribe((): void => { snapshots.push(1); });
    const operation = coordinator.submitBook(book, [0], undefined, { expectedCatalogVersion: 'cat-v1' });
    await queryRequested.promise;
    flushRegisteredLibraryCaches(undefined, runtime);
    const afterReset = snapshots.length;
    const requestsAfterReset = core.requests.length;
    releaseQuery.resolve();
    await assert.rejects(operation, /下载运行环境已关闭/);
    assert.equal(core.requests.length, requestsAfterReset, 'a retired admission must not read or resume the next library');
    assert.equal(snapshots.length, afterReset);
    assert.deepEqual(coordinator.jobs(), []);
  } finally {
    await coordinator.close();
  }
});

test('WB08: admit reports the closed runtime rather than a catalog mismatch after core.status returns post-reset', async () => {
  const book = makeBook();
  const statusRequested = deferred<void>();
  const releaseStatus = deferred<void>();
  const core = createCoreHandler({
    book,
    onStatus: async (call): Promise<StatusOverride | undefined> => {
      if (call === 1) {
        statusRequested.resolve();
        await releaseStatus.promise;
        return { catalogVersion: 'cat-v2', chapters: [{ index: 0, state: 'paused' }] };
      }
      return undefined;
    },
  });
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const operation = coordinator.submitBook(book, [0], undefined, { expectedCatalogVersion: 'cat-v1' });
    await statusRequested.promise;
    flushRegisteredLibraryCaches(undefined, runtime);
    const requestsAfterReset = core.requests.length;
    releaseStatus.resolve();
    await assert.rejects(operation, /下载运行环境已关闭/);
    assert.equal(core.requests.filter(request => request.method === 'cache.download.resume').length, 0,
      'a retired admission must not resume chapters in the next library');
    assert.equal(core.requests.length, requestsAfterReset);
    assert.deepEqual(coordinator.jobs(), []);
  } finally {
    await coordinator.close();
  }
});

test('WB08: admit stops after manga rows return post-reset before touching the next library', async () => {
  const book = makeBook({ contentKind: 'manga' });
  const rowsStatusRequested = deferred<void>();
  const releaseRowsStatus = deferred<void>();
  const core = createCoreHandler({
    book,
    onStatus: async (call): Promise<StatusOverride | undefined> => {
      if (call === 1) return { catalogVersion: 'cat-v1', chapters: [{ index: 0, state: 'missing' }] };
      rowsStatusRequested.resolve();
      await releaseRowsStatus.promise;
      return { catalogVersion: 'cat-v2', chapters: [{ index: 0, state: 'missing' }] };
    },
  });
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const operation = coordinator.submitBook(book, [0], undefined, { expectedCatalogVersion: 'cat-v1' });
    await rowsStatusRequested.promise;
    flushRegisteredLibraryCaches(undefined, runtime);
    const requestsAfterReset = core.requests.length;
    releaseRowsStatus.resolve();
    await assert.rejects(operation, /下载运行环境已关闭/);
    assert.equal(core.requests.length, requestsAfterReset, 'a retired manga admission must not issue another status read');
    assert.deepEqual(coordinator.jobs(), []);
  } finally {
    await coordinator.close();
  }
});

test('WB08: operate stops after recover returns post-reset instead of querying the next library', async () => {
  const book = makeBook();
  const queryRequested = deferred<void>();
  const releaseQuery = deferred<void>();
  const core = createCoreHandler({
    book,
    onQueryHead: async (): Promise<void> => {
      queryRequested.resolve();
      await releaseQuery.promise;
    },
  });
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const operation = coordinator.operate('pause', { book, chapterIndexes: [0], expectedCatalogVersion: 'cat-v1' });
    await queryRequested.promise;
    flushRegisteredLibraryCaches(undefined, runtime);
    const requestsAfterReset = core.requests.length;
    releaseQuery.resolve();
    await assert.rejects(operation, /下载运行环境已关闭/);
    assert.equal(core.requests.length, requestsAfterReset, 'a retired control must not read status from the next library');
    assert.deepEqual(coordinator.jobs(), []);
  } finally {
    await coordinator.close();
  }
});

test('WB08: a full-book delete retired during clearBook never releases next-library protection or publishes', async () => {
  const book = makeBook();
  const core = createCoreHandler({
    book,
    onStatus: () => ({ catalogVersion: 'cat-v1', chapters: [
      { index: 0, state: 'completed' }, { index: 1, state: 'completed' },
    ] }),
  });
  const clearStarted = deferred<void>();
  const releaseClear = deferred<void>();
  let releaseCalls = 0;
  offlineHooks.clearBook = async (): Promise<void> => {
    clearStarted.resolve();
    await releaseClear.promise;
  };
  offlineHooks.clearChapter = async (): Promise<void> => { assert.fail('full-book delete must not clear single chapters'); };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  }, {
    downloads: {
      releaseLegacyDownloadProtection: async (): Promise<void> => { releaseCalls += 1; },
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    const snapshots: number[] = [];
    coordinator.subscribe((): void => { snapshots.push(1); });
    const deletion = coordinator.operate('delete', { book });
    await clearStarted.promise;
    flushRegisteredLibraryCaches(undefined, runtime);
    const afterReset = snapshots.length;
    const requestsAfterReset = core.requests.length;
    releaseClear.resolve();
    await assert.rejects(deletion, /下载运行环境已关闭/);
    assert.equal(releaseCalls, 0, 'a retired deletion must not release protection in the next library');
    assert.equal(core.requests.length, requestsAfterReset);
    assert.equal(snapshots.length, afterReset);
    assert.deepEqual(coordinator.jobs(), []);
  } finally {
    delete offlineHooks.clearBook;
    delete offlineHooks.clearChapter;
    await coordinator.close();
  }
});

test('WB08: deleting one chapter keeps the untouched chapter retained with its exact identity', async () => {
  const book = makeBook();
  const core = createCoreHandler({
    book,
    onStatus: () => ({ catalogVersion: 'cat-v1', chapters: [
      { index: 0, state: 'completed' }, { index: 1, state: 'completed' },
    ] }),
  });
  const clearCalls: Array<{ index: number; expectedCatalogVersion?: unknown; expectedChapterId?: unknown }> = [];
  const releaseCalls: Array<[string, string, number[] | undefined]> = [];
  offlineHooks.clearBook = async (): Promise<void> => { assert.fail('chapter delete must not clear the whole book'); };
  offlineHooks.clearChapter = async (index: number, options?: Record<string, unknown>): Promise<void> => {
    clearCalls.push({
      index, expectedCatalogVersion: options?.['expectedCatalogVersion'], expectedChapterId: options?.['expectedChapterId'],
    });
  };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  }, {
    downloads: {
      releaseLegacyDownloadProtection: async (sourceId: string, bookId: string, indexes?: number[]): Promise<void> => {
        releaseCalls.push([sourceId, bookId, indexes]);
      },
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    await coordinator.operate('delete', {
      book, chapterIndexes: [0], expectedCatalogVersion: 'cat-v1',
      expectedChapters: [{ chapterIndex: 0, chapterId: 'https://example.test/ch0' }],
    });
    assert.deepEqual(clearCalls, [{ index: 0, expectedCatalogVersion: 'cat-v1', expectedChapterId: 'https://example.test/ch0' }]);
    assert.deepEqual(releaseCalls, [[book.sourceId, book.bookId, [0]]]);
    const jobs = coordinator.jobs();
    assert.equal(jobs.length, 1);
    assert.deepEqual(jobs[0].requestedIndexes, [1]);
    assert.deepEqual(jobs[0].retainedIndexes, [1]);
    assert.equal(jobs[0].completedChapters, 1);
  } finally {
    delete offlineHooks.clearBook;
    delete offlineHooks.clearChapter;
    await coordinator.close();
  }
});

test('WB08: a foreground-deferred admission retired by a library reset never resumes after foreground returns', async () => {
  const book = makeBook();
  const checkedRead = deferred<void>();
  const binding = { operationId: '00000000-0014-7d1a-8123-123456789abc/1', sequence: 1, payloadFingerprint: fingerprint };
  const core = createCoreHandler({
    book,
    pendingReceipt: { binding, range: [0, 1] },
    onReceiptRead: async (): Promise<void> => { checkedRead.resolve(); },
  });
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  const foreground = readerForegroundWork(runtime);
  try {
    foreground.setForeground(false);
    const snapshots: number[] = [];
    coordinator.subscribe((): void => { snapshots.push(1); });
    const operation = coordinator.submitBook(book, [0], undefined, { expectedCatalogVersion: 'cat-v1' });
    await checkedRead.promise;
    await flush();
    flushRegisteredLibraryCaches(undefined, runtime);
    const afterReset = snapshots.length;
    const requestsAfterReset = core.requests.length;
    await assert.rejects(operation, /下载运行环境已关闭/);
    foreground.setForeground(true);
    await flush();
    assert.equal(core.requests.length, requestsAfterReset,
      'returning to foreground must not revive an admission retired by the reset');
    assert.equal(snapshots.length, afterReset);
    assert.deepEqual(coordinator.jobs(), []);
  } finally {
    delete offlineHooks.clearBook;
    delete offlineHooks.clearChapter;
    foreground.setForeground(true);
    await coordinator.close();
  }
});

test('WB08: a chapter delete retired during clearChapter never releases next-library protection or publishes', async () => {
  const book = makeBook();
  const core = createCoreHandler({
    book,
    onStatus: () => ({ catalogVersion: 'cat-v1', chapters: [
      { index: 0, state: 'completed' }, { index: 1, state: 'completed' },
    ] }),
  });
  const clearStarted = deferred<void>();
  const releaseClear = deferred<void>();
  const clearCalls: number[] = [];
  const releaseCalls: Array<[string, string, number[] | undefined]> = [];
  offlineHooks.clearBook = async (): Promise<void> => { assert.fail('chapter delete must not clear the whole book'); };
  offlineHooks.clearChapter = async (index: number): Promise<void> => {
    clearCalls.push(index);
    clearStarted.resolve();
    await releaseClear.promise;
  };
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  }, {
    downloads: {
      releaseLegacyDownloadProtection: async (sourceId: string, bookId: string, indexes?: number[]): Promise<void> => {
        releaseCalls.push([sourceId, bookId, indexes]);
      },
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    const snapshots: number[] = [];
    coordinator.subscribe((): void => { snapshots.push(1); });
    const deletion = coordinator.operate('delete', {
      book, chapterIndexes: [0], expectedCatalogVersion: 'cat-v1',
      expectedChapters: [{ chapterIndex: 0, chapterId: 'https://example.test/ch0' }],
    });
    await clearStarted.promise;
    flushRegisteredLibraryCaches(undefined, runtime);
    const afterReset = snapshots.length;
    const requestsAfterReset = core.requests.length;
    releaseClear.resolve();
    await assert.rejects(deletion, /下载运行环境已关闭/);
    assert.deepEqual(clearCalls, [0], 'the clear already dispatched keeps its exact target chapter');
    assert.equal(releaseCalls.length, 0, 'a retired chapter deletion must not release protection in the next library');
    assert.equal(core.requests.length, requestsAfterReset);
    assert.equal(snapshots.length, afterReset);
    assert.deepEqual(coordinator.jobs(), []);
  } finally {
    delete offlineHooks.clearBook;
    delete offlineHooks.clearChapter;
    await coordinator.close();
  }
});

test('WB08: a partial withdrawal passes only the deleted chapter to original-order recovery and keeps the rest of the range', async () => {
  const book = makeBook();
  let pending: PendingReceipt | undefined;
  const core = createCoreHandler({
    book,
    pendingReceipt: (): PendingReceipt | undefined => pending,
    onStatus: (call) => call === 1
      ? { catalogVersion: 'cat-v1', chapters: [{ index: 0, state: 'missing' }, { index: 1, state: 'missing' }] }
      : { catalogVersion: 'cat-v1', chapters: [{ index: 0, state: 'completed' }, { index: 1, state: 'completed' }] },
  });
  const releaseCalls: Array<[string, string, number[] | undefined]> = [];
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  }, {
    downloads: {
      releaseLegacyDownloadProtection: async (sourceId: string, bookId: string, indexes?: number[]): Promise<void> => {
        releaseCalls.push([sourceId, bookId, indexes]);
      },
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  const foreground = readerForegroundWork(runtime);
  const withdrawnSnapshots: number[][] = [];
  const clearCalls: Array<{ index: number; expectedChapterId?: unknown }> = [];
  let suspendedOnce = false;
  offlineHooks.recoverTextRange = (recovery): void => {
    withdrawnSnapshots.push(Array.from(recovery.withdrawn ?? []).sort((left, right): number => left - right));
  };
  offlineHooks.suspendTextRange = (): boolean => {
    if (suspendedOnce) return false;
    suspendedOnce = true;
    foreground.setForeground(false);
    return true;
  };
  offlineHooks.clearBook = async (): Promise<void> => { assert.fail('chapter delete must not clear the whole book'); };
  offlineHooks.clearChapter = async (index: number, options?: Record<string, unknown>): Promise<void> => {
    clearCalls.push({ index, expectedChapterId: options?.['expectedChapterId'] });
  };
  try {
    await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-v1' });
    await waitFor(() => suspendedOnce);
    await flush();
    const paused = coordinator.jobs()[0];
    assert.equal(paused.status, 'queued', 'the suspended range stays queued for a later resume');
    assert.equal(paused.error, '');
    assert.deepEqual(paused.requestedIndexes, [0, 1]);
    pending = {
      binding: { operationId: '00000000-0014-7d1b-8123-123456789abc/1', sequence: 1, payloadFingerprint: fingerprint },
      range: [0, 2],
      materializations: [{ chapterIndex: 0, token: 't0' }, { chapterIndex: 1, token: 't1' }],
      canResume: false,
    };
    await coordinator.operate('delete', {
      book, chapterIndexes: [0], expectedCatalogVersion: 'cat-v1',
      expectedChapters: [{ chapterIndex: 0, chapterId: 'https://example.test/ch0' }],
    });
    assert.deepEqual(withdrawnSnapshots, [[0]],
      'original-order recovery must retire only the deleted chapter lease, not the whole paused range');
    assert.deepEqual(clearCalls, [{ index: 0, expectedChapterId: 'https://example.test/ch0' }]);
    assert.deepEqual(releaseCalls, [[book.sourceId, book.bookId, [0]]]);
    const jobs = coordinator.jobs();
    assert.equal(jobs.length, 1);
    assert.deepEqual(jobs[0].requestedIndexes, [1]);
    assert.deepEqual(jobs[0].retainedIndexes, [1]);
    assert.equal(jobs[0].completedChapters, 1);
  } finally {
    delete offlineHooks.recoverTextRange;
    delete offlineHooks.suspendTextRange;
    delete offlineHooks.clearBook;
    delete offlineHooks.clearChapter;
    foreground.setForeground(true);
    await coordinator.close();
  }
});

test('download management can download and resume different chapters of the same book in either order', async (t) => {
  for (const order of [['download', 'resume'], ['resume', 'download']] as const) {
    await t.test(order.join(' then '), async () => {
      const book = makeBook({ contentKind: 'manga' });
      const states = ['missing', 'missing'];
      const controls: string[] = [];
      const fetched: number[] = [];
      const firstChapter = deferred<{ completedChapters: number; failedChapters: number }>();
      const core = createCoreHandler({
        book,
        onStatus: () => ({ chapters: states.map((state, index) => ({ index, state })) }),
        onControl: (action, params) => {
          const index = Number(params['chapterIndex']);
          controls.push(`${action}:${index}`);
          states[index] = action === 'pause' ? 'paused' : 'inProgress';
        },
      });
      const runtime = createDownloadRuntimePortFixture({
        getUIAbilityContext: () => ({ filesDir: '' }),
        request: core.handler,
      });
      const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
      offlineHooks.prefetchSelectedChapter = async (index) => {
        fetched.push(index);
        if (fetched.length === 1) {
          states[index] = 'inProgress';
          return firstChapter.promise;
        }
        states[index] = 'completed';
        return { completedChapters: 1, failedChapters: 0 };
      };
      const releaseFirstChapter = (): void => { firstChapter.resolve({ completedChapters: 0, failedChapters: 0 }); };
      try {
        await coordinator.operate('download', { book, chapterIndexes: [0] });
        await waitFor(() => fetched.length === 1);
        const pausing = coordinator.operate('pause', { book, chapterIndexes: [0] });
        await waitFor(() => controls.includes('pause:0'));
        releaseFirstChapter();
        await pausing;
        assert.deepEqual(coordinator.jobs()[0].pausedIndexes, [0]);

        for (const action of order) {
          if (action === 'download') {
            await coordinator.operate(action, { book, chapterIndexes: [1] });
            if (order[0] === 'download') {
              assert.deepEqual(coordinator.jobs()[0].pausedIndexes, [0]);
              assert.equal(controls.includes('resume:0'), false);
            }
          } else {
            await coordinator.operate(action, { book });
          }
        }
        await waitFor(() => states.every(state => state === 'completed'));
        assert.deepEqual(controls, ['pause:0', 'resume:0']);
        assert.deepEqual(fetched.slice(1), order.map(action => action === 'download' ? 1 : 0));
        assert.deepEqual(coordinator.jobs()[0].pausedIndexes, []);
      } finally {
        releaseFirstChapter();
        await coordinator.close();
        delete offlineHooks.prefetchSelectedChapter;
      }
    });
  }
});

for (const mode of ['manga', 'mangaUnsaved', 'mangaHeld', 'mangaReheld', 'mangaTail', 'mangaWithdrawn', 'partialCancel', 'textRange', 'textChapter'] as const) {
  for (const order of [['resume', 'download'], ['download', 'resume']] as const) {
    test('download edit preserves paused, failed and new chapters: ' + mode + ' ' + order.join(' then '), async () => {
      const { DownloadCore } = await import(
        '../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
      const { clearFrozenChapterMenu, dispatchFrozenChapterAction, recheckLiveDownloadDispatchTarget } = await import(
        '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadChapterSelection.ts');
      const manga = mode.startsWith('manga') || mode === 'partialCancel';
      const book = makeBook({ contentKind: manga ? 'manga' : 'text' });
      const reselected = mode === 'mangaReheld' || mode === 'mangaTail';
      const held = mode === 'mangaWithdrawn' || mode === 'mangaHeld' || mode === 'mangaReheld';
      const range = held || reselected;
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const states: Array<'paused' | 'missing' | 'failed' | 'completed' | 'inProgress' | 'cancelled'> = ['paused', 'missing', 'missing'];
      if (range) states[0] = 'missing';
      if (reselected) states[1] = 'paused';
      if (mode === 'mangaUnsaved') states[1] = 'completed';
      const fetched: number[] = [];
      const core = createCoreHandler({
        book, onStatus: () => ({ chapters: states.map((state, index) => ({ index, state,
          mangaManifestVersion: manga && state === 'completed' ? 'm1' : undefined })) }),
        onControl: (action, params) => {
          states[Number(params.chapterIndex)] = action === 'pause' ? 'paused' : action === 'cancel' ? 'cancelled' : 'inProgress';
        },
      });
      const runtime = createDownloadRuntimePortFixture({
        getUIAbilityContext: () => ({ filesDir: '' }),
        supportsCoreCapability: (capability: string) => ['manga.entry.v1', 'manga.offline.v1'].includes(capability),
        request: async (method: string, params: JsonObject = {}) => {
          if (method === 'manga.retention.list') return result(1, { retentions: [] });
          if (method !== 'manga.entry.get') return core.handler(method, params);
          const chapterIndex = Number(params.chapterIndex), pageId = 'mp1:' + 'f'.repeat(64);
          const chapter = { sourceId: book.sourceId, bookId: book.bookId, chapterId: 'https://example.test/ch' + chapterIndex };
          return result(1, { entry: { targetOrdinal: 0, recoveryRequired: false,
            progress: { token: { epoch: 1, revision: 0 }, location: null },
            chapter: { chapterIndex, chapterTitle: 'Chapter ' + (chapterIndex + 1), totalPages: 1, pageStart: 0,
              cached: true, resources: [], manifest: { chapter, sourceRuleVersion: 's1', manifestVersion: 'm1',
                decodeRevision: 'identity-v1', pages: [{ ordinal: 0, pageId, resourceRef: 'manga:' + pageId }] } } } });
        },
      }, { imageResources: {
        isOfflineImageChapterComplete: async ({ chapterIndex }) => fetched.slice(1).includes(chapterIndex),
      } });
      const projection = new DownloadCore(runtime as never);
      const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
      const settle = async (): Promise<void> => {
        await waitFor(() => ['paused', 'failed', 'completed'].includes(coordinator.jobs()[0]?.status));
        await flush();
      };
      const fetch = (index: number): boolean => {
        fetched.push(index);
        states[index] = fetched.length === 1 ? 'failed' : 'completed';
        return states[index] === 'completed';
      };
      offlineHooks.thirdChapter = true;
      offlineHooks.prefetchSelectedChapter = async index => {
        if (held && fetched.length === 0) {
          entered.resolve();
          await release.promise;
        }
        if (fetch(index)) return { completedChapters: 1, failedChapters: 0 };
        if (mode === 'mangaUnsaved') {
          states[index] = 'completed';
          return { completedChapters: 0, failedChapters: 0 };
        }
        return { completedChapters: 0, failedChapters: 1 };
      };
      offlineHooks.prefetchTextRange = async (start, end) => {
        const completed = new Set<number>(), failures = new Map<number, string>();
        for (let index = start; index < end; index++) {
          if (fetch(index)) completed.add(index);
          else if (mode === 'textRange') throw new Error('整段网络请求失败');
          else failures.set(index, '单章失败');
        }
        return { completed, failures };
      };
      try {
        if (reselected) {
          await coordinator.operate('cancel', { book, chapterIndexes: [1] });
          assert.equal(states[1], 'cancelled');
        }
        await coordinator.operate('download', { book, chapterIndexes: range ? [0, 1] : [1] });
        if (held) {
          await entered.promise;
          await coordinator.operate('pause', { book, chapterIndexes: [1] });
          assert.deepEqual(coordinator.jobs()[0].pausedIndexes, [1]);
          release.resolve();
        }
        await settle();
        assert.deepEqual(states, range ? ['failed', reselected ? 'cancelled' : 'missing', 'missing'] :
          ['paused', mode === 'mangaUnsaved' ? 'completed' : 'failed', 'missing']);
        if (mode === 'partialCancel') {
          await assert.rejects(coordinator.operate('cancel', {
            book, chapterIndexes: [0, 1], admitBeforeDispatch: () => states[0] !== 'cancelled',
          }), /状态或筛选条件已变化/);
          assert.deepEqual(states, ['cancelled', 'failed', 'missing']);
          for (const action of order) {
            await coordinator.operate(action, { book, chapterIndexes: action === 'download' ? [2] : undefined });
            await settle();
          }
          assert.deepEqual(fetched, [1, ...order.map(action => action === 'download' ? 2 : 1)]);
          assert.deepEqual(states, ['cancelled', 'completed', 'completed']);
          return;
        }
        if (mode === 'mangaWithdrawn') {
          await coordinator.operate('cancel', { book, chapterIndexes: [1] });
          for (const action of order) {
            // Only request the third chapter. An explicit second cancel must retire the held target.
            await coordinator.operate(action, { book, chapterIndexes: action === 'download' ? [2] : undefined });
            await settle();
          }
          assert.deepEqual(fetched, [0, ...order.map(action => action === 'download' ? 2 : 0)]);
          return;
        }
        for (const action of order) {
          const view = await projection.rows(book, () => true);
          const decision = dispatchFrozenChapterAction(clearFrozenChapterMenu(), 'download-edit', [view],
            coordinator.jobs(), action, [view], undefined, true);
          assert.ok(decision.accepted, action);
          const target = decision.targets[0];
          const indexes = target.chapters?.map(chapter => chapter.index);
          if (action === 'download') assert.deepEqual(indexes, [2], 'only the new chapter belongs to download');
          await coordinator.operate(action, {
            book, chapterIndexes: indexes, expectedCatalogVersion: target.catalogVersion, expectedAddedAt: target.addedAt,
            expectedChapters: target.chapters?.map(chapter => ({ chapterIndex: chapter.index, chapterId: chapter.chapterId })),
            admitBeforeDispatch: () => recheckLiveDownloadDispatchTarget(
              target, action, [view], coordinator.jobs(), undefined) !== undefined,
          });
          await settle();
          assert.deepEqual(fetched, [range ? 0 : 1, ...order.slice(0, order.indexOf(action) + 1).flatMap(a =>
            a === 'download' ? [2] : [0, 1])]);
        }
        assert.deepEqual(states, ['completed', 'completed', 'completed']);
        const final = await projection.rows(book, () => true);
        assert.deepEqual(final.chapters.map(row => row.saved), [true, true, true]);
      } finally {
        release.resolve();
        projection.dispose();
        await coordinator.close();
        delete offlineHooks.prefetchSelectedChapter;
        delete offlineHooks.prefetchTextRange;
        delete offlineHooks.thirdChapter;
      }
    });
  }
}
