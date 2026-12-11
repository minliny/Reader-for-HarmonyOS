import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { ReaderCoreUpdateEvent } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { cacheDownloadChapter, downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime, type RealCoreCliRuntimeOptions } from '../helpers/real-core-cli-runtime.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.util': createStrictOhosUtilStub({
      fixedUuid: '12345678-1234-4234-8123-123456789abc',
      emptyEncodeReturnsUndefined: true,
    }),
    '@ohos.file.fs': createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});
const { DownloadBookView, DownloadChapter, DownloadCore } = await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const { BookRequestScheduler } = await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
const { ReadingOfflineGateway } = await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { SharedDownloadAdmissionError, SharedDownloadCoordinator } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { SharedDownloadStorageGateway } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const {
  resolveSharedDownloadActionCapabilities, sortDownloadBookViews,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
hooks.deregister();

type Payload = Record<string, unknown>;
const book = { sourceId: 'source', bookId: 'book', title: 'Book', author: 'Author', addedAt: 1, contentKind: 'text' as const };
const fingerprint = 'abcdef1234567890'.repeat(4);
const query = 'cache.download.operation.query';
const settle = 'cache.download.operation.settle';

async function openDownloadCore(t: TestContext, options: Omit<RealCoreCliRuntimeOptions, 'dataDirectory'> = {}) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-download-receipt-'));
  const cli = await createRealCoreCliRuntime({ ...options, dataDirectory }).catch(async (error: unknown) => {
    await rm(dataDirectory, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });
  await importDownloadSource(cli, book.sourceId);
  return cli;
}

function textSession(seed: typeof book, count: number) {
  const entries = Array.from({ length: count }, (_, index) => ({
    index, title: `Chapter ${index}`, url: downloadChapterUrl(seed.bookId, index), navigable: true, variables: [],
  }));
  return {
    identity: { sourceId: seed.sourceId, bookId: seed.bookId }, contentKind: 'text', acquisitionMode: 'offline',
    detailUrl: `https://example.test/${seed.bookId}`, tocUrl: '', hostRequirements: [], continuationVariables: [], book: seed, entries,
  };
}

test('an unavailable source version preserves the error on a download request', async () => {
  const failure = new Error('source list transport unavailable');
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture({
    bookAcquisitions: () => ({ currentSourceVersion: async (sourceId: string) => {
      assert.equal(sourceId, book.sourceId);
      throw failure;
    } }),
    request: async () => assert.fail('a download must not proceed to the cached or online catalog'),
  }), () => true);
  try {
    await assert.rejects(coordinator.submitBook(book), (error: unknown) => error === failure);
  } finally { await coordinator.close(); }
});

test('storage protection queries the original receipt outside the background lane', async () => {
  const calls: string[] = [];
  const core = new DownloadCore(createDownloadRuntimePortFixture({
    request: async (method: string) => {
      calls.push(method);
      return { data: { head: null, receipt: null, canResumeOriginal: false } };
    },
    requestBook: async () => assert.fail('cleanup cannot wait for background chapter requests blocked by cleanup'),
  }));
  assert.deepEqual(await core.pendingTextPrefetchChapters(book, () => true), []);
  assert.deepEqual(calls, [query]);
});

test('a lost control reply is settled and read back from the exact Core-generated pause receipt', async (t) => {
  const wire = JSON.parse(readFileSync(new URL('./downloads-core-wire.json', import.meta.url), 'utf8'));
  const requests: Array<{ method: string; params: Payload }> = [];
  const pauseResults: Payload[] = [];
  const expected = wire.commands[2].params;
  const cli = await openDownloadCore(t, {
    beforeDispatch(method, params) {
      requests.push({ method, params });
    },
    onResult(method, _params, event) {
      if (method === 'cache.download.pause') {
        pauseResults.push(event.data);
        throw new Error('response lost after Core dispatched the mutation');
      }
    },
  });
  await installDownloadCatalog(cli, book, 3);
  await cacheDownloadChapter(cli, book, 2, 'Cached chapter');
  await cli.request('cache.book.prefetch', {
    sourceId: book.sourceId, bookId: book.bookId, chapterRange: [2, 3], requestedAt: 10,
    operationId: 'abcd5678-1234-4234-8123-123456789abc/1', sequence: 1,
  });
  requests.length = 0;
  const gateway = new DownloadCore(createDownloadRuntimePortFixture(cli));
  assert.deepEqual((await gateway.requestExact('cache.download.pause', {
    sourceId: 'source', bookId: 'book', chapterIndex: 2, now: 20,
  })).data, wire.events[1].data);
  assert.deepEqual([...new Set(requests.map(call => call.method))].sort(), [query, settle, 'cache.download.pause'].sort());
  assert.deepEqual(pauseResults, [wire.events[1].data]);
  assert.deepEqual(requests.filter(call => call.method === 'cache.download.pause').map(call => call.params), [wire.commands[1].params]);
  const exactQueries = requests.filter(call => call.method === query && call.params.operationId !== undefined);
  assert.ok(exactQueries.length > 0);
  for (const call of exactQueries) assert.deepEqual(call.params, expected);
  const settlements = requests.filter(call => call.method === settle);
  assert.equal(settlements.length, 1);
  assert.equal(settlements[0].params.payloadFingerprint, wire.events[2].data.receipt.binding.payloadFingerprint);
  assert.equal(settlements[0].params.operationId, expected.operationId);
  const { data } = await cli.request(query, expected);
  assert.equal((data.receipt as Payload).phase, 'settled');
});

// The existing CLI waits for the terminal result and cannot answer the Host
// request needed to leave and resume an interrupted prefetch in this test.
for (const shape of [{ tag: '7d1a', range: [2, 3], flags: {} }, { tag: '7d1b', range: [2, 6], flags: { progressEvents: true } }]) {
  test(`cold recovery reconstructs a pending ${shape.range[1] - shape.range[0]}-chapter original and settles after the Host handoff`, async () => {
    const binding = { operationId: `00000000-0014-${shape.tag}-8123-123456789abc/1`, sequence: 1, payloadFingerprint: fingerprint };
    const data = { sourceId: 'source', bookId: 'book', chapterRange: shape.range,
      materializations: [{ chapterIndex: 2, token: 'original-token', hasImages: false }] };
    let phase = 'pending';
    let handedOff = false;
    let dispatched = 0;
    const gateway = new DownloadCore(createDownloadRuntimePortFixture({
      async request(method: string, params: Payload) {
        if (method === query) {
          if (params.operationId === undefined) return { data: { head: binding, receipt: null, canResumeOriginal: false } };
          return { data: { head: binding, receipt: { action: 'prefetch', binding, phase, data },
            canResumeOriginal: phase === 'pending' && params.expected !== undefined } };
        }
        if (method === 'cache.book.prefetch') {
          dispatched += 1;
          assert.deepEqual(params, { sourceId: 'source', bookId: 'book', chapterRange: shape.range, priority: 0,
            requestedAt: 20, operationId: binding.operationId, sequence: 1, ...shape.flags });
          phase = 'committed';
          return { data };
        }
        if (method === settle) {
          assert.equal(handedOff, true);
          assert.equal(params.payloadFingerprint, fingerprint);
          return { data: { action: 'prefetch', binding, phase: 'settled', data } };
        }
        throw new Error(`unexpected request ${method}`);
      },
    }));
    await gateway.recoverTextPrefetch(book, async (original, legacySingle) => {
      assert.deepEqual(original, data);
      assert.equal(legacySingle, shape.tag === '7d1a');
      handedOff = true;
    });
    assert.equal(dispatched, 1);
    assert.equal(handedOff, true);
  });
}

for (const scenario of [
  { name: 'legacy plain text', legacySingle: true, image: false, hasImages: undefined, expected: ['chapter.content', 'completed'] },
  { name: 'legacy image chapter', legacySingle: true, image: true, hasImages: undefined,
    expected: ['chapter.content', 'image', 'manifest', 'verify', 'completed'] },
  { name: 'new lease with absent flag', legacySingle: false, image: true, hasImages: undefined, expected: ['failed'] },
  { name: 'explicitly image-free lease', legacySingle: false, image: true, hasImages: false, expected: ['completed'] },
]) {
  test(`cold recovery uses exact token and image evidence for ${scenario.name}`, async () => {
    const session = { ...textSession(book, 1), acquisitionMode: 'online', hostRequirements: ['httpExecute'], requiresContextRefresh: true };
    const entry = session.entries[0];
    const body = '这是一段有正常阅读内容的小说章节，用来验证离线恢复。'.repeat(8);
    const image = 'https://example.test/recovery.png';
    const token = 'original-exact-lease';
    const calls: string[] = [];
    const runtime = {
      bookAcquisitions: () => assert.fail('offline evidence must bypass source reacquisition'),
      async request(method: string, params: Payload) {
        assert.equal(method, 'chapter.content');
        calls.push(method);
        assert.equal(params.cacheOnly, true);
        assert.equal(params.forceRefresh, undefined);
        assert.equal(params.chapterUrl, entry.url);
        assert.deepEqual([params.sourceId, params.bookId, params.chapterIndex], [book.sourceId, book.bookId, 0]);
        const blocks = [{ kind: 'text', text: body, startScalar: 0, endScalar: body.length }];
        return { data: { ...session.identity, chapterTitle: entry.title, via: 'cache',
          content: scenario.image ? `${body}\uFFFC` : body, blocks: scenario.image
            ? [...blocks, { kind: 'image', source: image, startScalar: body.length, endScalar: body.length + 1 }] : blocks } };
      },
    };
    const imageResources = {
      prefetchReadingImage: async (resource: { imageUrl: string }) => { assert.equal(resource.imageUrl, image); calls.push('image'); },
      markOfflineImageChapterComplete: async (_chapter: unknown, resources: unknown[]) => {
        assert.equal(resources.length, 1); calls.push('manifest');
      },
      isOfflineImageChapterComplete: async () => { calls.push('verify'); return true; },
    };
    const offline = new ReadingOfflineGateway(createDownloadRuntimePortFixture(runtime, { imageResources }), undefined, true, async (method, params) => {
      assert.equal(method, 'cache.chapter.materialization.report');
      assert.equal(params?.['token'], token);
      const outcome = params?.['outcome'];
      assert.ok(outcome === 'completed' || outcome === 'failed');
      calls.push(outcome);
      return { type: 'result', requestId: 1, protocolVersion: 1,
        data: { ...session.identity, chapterIndex: 0, state: outcome, retainedCachedBody: true } };
    });
    const hasImages = scenario.hasImages === undefined ? {} : { hasImages: scenario.hasImages };
    await offline.recoverTextRange(session as never,
      { ...session.identity, chapterRange: [0, 1], materializations: [{ chapterIndex: 0, token, ...hasImages }] },
      0, 1, { current: () => true, previous: new Map(), legacySingle: scenario.legacySingle });
    assert.deepEqual(calls, scenario.expected);
  });
}

test('a 48 chapter batch reports every exact materialization before settlement with one whole-book status read', { timeout: 20000 }, async (t) => {
  const originals = new Map<string, Payload>();
  const prefetchRanges = new Map<string, number[]>();
  const tokens = new Map<number, string>();
  const reports = new Set<number>();
  const lastSequence = new Map<string, number>();
  let wholeBookReads = 0;
  const cli = await openDownloadCore(t, {
    beforeDispatch(method, params) {
      const key = String(params.chapterIndex ?? 'book');
      const operationKey = `${key}:${String(params.operationId)}`;
      if (method === 'cache.book.status') {
        wholeBookReads += 1;
        assert.equal(params.includeGlobalStats, false);
      }
      if (method === query && params.expected !== undefined) {
        const original = originals.get(operationKey);
        if (original !== undefined) assert.deepEqual((params.expected as Payload).params, original);
      }
      if (method === 'cache.book.prefetch' || method === 'cache.chapter.materialization.report') {
        assert.equal(params.sequence, (lastSequence.get(key) ?? 0) + 1);
        lastSequence.set(key, Number(params.sequence));
        originals.set(operationKey, params);
      }
      if (method === 'cache.chapter.materialization.report') {
        assert.equal(params.token, tokens.get(Number(params.chapterIndex)));
        assert.equal(params.outcome, 'completed');
      }
      if (method === settle) {
        const original = originals.get(operationKey);
        assert.ok(original);
        assert.equal(params.sequence, original.sequence);
        if (params.action === 'prefetch') {
          const range = prefetchRanges.get(String(params.operationId));
          assert.ok(range);
          for (let index = range[0]; index < range[1]; index += 1) assert.ok(reports.has(index));
        }
      }
    },
    onResult(method, params, event) {
      if (method === 'cache.book.prefetch') {
        prefetchRanges.set(String(params.operationId), event.data.chapterRange as number[]);
        for (const lease of event.data.materializations as Array<{ chapterIndex: number; token: string }>) {
          tokens.set(lease.chapterIndex, lease.token);
        }
      }
      if (method === 'cache.chapter.materialization.report') {
        assert.equal(event.data.state, 'completed');
        reports.add(Number(params.chapterIndex));
      }
    },
  });
  const session = textSession(book, 48);
  await installDownloadCatalog(cli, book, session.entries.length);
  for (const chapter of session.entries) await cacheDownloadChapter(cli, book, chapter.index, 'Body for materialization');

  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(cli), () => true);
  const refreshes: Array<[string, string]> = [];
  try {
    const terminal = new Promise((resolve) => {
      const unbind = coordinator.subscribe(snapshot => {
        if (snapshot.changedBook !== undefined) refreshes.push([snapshot.changedBook.sourceId, snapshot.changedBook.bookId]);
        const job = snapshot.jobs[0];
        if (job?.status === 'completed' || job?.status === 'failed') { unbind(); resolve(job); }
      });
    });
    assert.equal((await coordinator.submit(session as never)).requestedChapters, 48);
    const job = await terminal as { status: string; completedChapters: number; error: string };
    assert.deepEqual([job.status, job.completedChapters, job.error], ['completed', 48, '']);
    assert.equal(reports.size, 48);
    assert.deepEqual(Array.from(prefetchRanges.values()), [[0, 48]]);
    assert.equal(wholeBookReads, 1);
    assert.deepEqual(refreshes, [[book.sourceId, book.bookId]], 'cached-only downloads refresh through their materialization receipts');
  } finally {
    await coordinator.close();
  }
});

test('settled text ranges refresh the exact book while the next range remains pending', { timeout: 10000 }, async t => {
  const cli = await openDownloadCore(t);
  const session = textSession(book, 3);
  await installDownloadCatalog(cli, book, session.entries.length);
  for (const chapter of session.entries) await cacheDownloadChapter(cli, book, chapter.index, 'Cached body');
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(cli), () => true);
  try {
    const refreshes: Array<[string, string, string | undefined, number | undefined]> = [];
    const terminal = Promise.withResolvers<void>();
    const unsubscribe = coordinator.subscribe(snapshot => {
      const job = snapshot.jobs[0];
      const changed = snapshot.changedBook;
      if (changed !== undefined) refreshes.push([changed.sourceId, changed.bookId, job?.status, job?.completedChapters]);
      if (job?.status === 'completed' || job?.status === 'failed') terminal.resolve();
    });
    try {
      await coordinator.submit(session as never, [0, 2]);
      await terminal.promise;
      assert.deepEqual(refreshes, [[book.sourceId, book.bookId, 'downloading', 1], [book.sourceId, book.bookId, 'completed', 2]]);
    } finally { unsubscribe(); }
  } finally { await coordinator.close(); }
});

test('real Core download deltas advance an active range and a failed chapter does not block later chapters', { timeout: 10000 }, async (t) => {
  const requests: string[] = [];
  const ranges: unknown[] = [];
  let downloadResultSeen = false;
  const cli = await openDownloadCore(t, {
    beforeDispatch(method, params) {
      requests.push(method);
      if (method === 'cache.book.prefetch') ranges.push(params.chapterRange);
    },
    onResult(method) { if (method === 'cache.book.prefetch') downloadResultSeen = true; },
  });
  const session = textSession(book, 4);
  const inline = (body: string): string => `data:text/html,${encodeURIComponent(`<article>${body}</article>`)}`;
  const urls = [inline('First body'), 'data:;base64,%%%%', inline('Last body'), 'data:;base64,/w=='];
  const tocResponse = '<ol>' + urls.map((url, index) =>
    `<li><a href="${url}">Chapter ${index}</a></li>`).join('') + '</ol>';
  await cli.request('book.detail', { sourceId: book.sourceId, bookUrl: session.detailUrl, detailResponse: '<main>Details</main>',
    book: { bookId: book.bookId, title: book.title, author: book.author } });
  const { data } = await cli.request('book.toc', { sourceId: book.sourceId, bookId: book.bookId, tocUrl: session.detailUrl, tocResponse });
  assert.equal(data.catalogInstalled, true);
  assert.deepEqual((data.toc as Array<{ url: string }>).map(chapter => chapter.url), urls);
  session.entries.forEach((entry, index) => { entry.url = urls[index]; });
  requests.length = 0;

  const bookChanges: Payload[] = [];
  const runtime = { ...cli, request(method: string, params?: Parameters<typeof cli.request>[1], options?: Parameters<typeof cli.request>[2]) {
    return cli.request(method, params, { ...options, onUpdate: (event: ReaderCoreUpdateEvent): void => {
      if (event.kind === 'bookChanged') {
        assert.equal(downloadResultSeen, false);
        bookChanges.push(event.data);
      }
      options?.onUpdate?.(event);
    } });
  } };
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(runtime), () => true);
  try {
    const updates: number[] = [];
    const refreshes: Array<{ sourceId: string; bookId: string }> = [];
    const terminal = new Promise<{ status: string; completedChapters: number; processedChapters: number }>((resolve) => {
      const unbind = coordinator.subscribe(snapshot => {
        const job = snapshot.jobs[0];
        if (snapshot.changedBook !== undefined) {
          assert.equal(downloadResultSeen, true);
          refreshes.push({ sourceId: snapshot.changedBook.sourceId, bookId: snapshot.changedBook.bookId });
        }
        if (job?.status === 'downloading' && !downloadResultSeen && job.processedChapters > 0) updates.push(job.processedChapters);
        if (job?.status === 'completed' || job?.status === 'failed') { unbind(); resolve(job); }
      });
    });
    await coordinator.submit(session as never);
    const job = await terminal;
    assert.equal(updates.at(-1), 4);
    assert.ok(updates.every((count, index) => index === 0 || count > updates[index - 1]));
    assert.deepEqual(bookChanges, [{ sourceId: book.sourceId, bookId: book.bookId }]);
    assert.deepEqual(refreshes, bookChanges);
    assert.deepEqual([job.status, job.completedChapters, job.processedChapters], ['failed', 2, 4]);
    assert.equal(requests.filter(method => method === 'cache.book.prefetch').length, 1);
    assert.equal(requests.filter(method => method === 'cache.book.status').length, 1);
    assert.equal(requests.includes('chapter.content'), false);
    const status = await cli.request('cache.book.status', { sourceId: book.sourceId, bookId: book.bookId });
    assert.deepEqual((status.data.chapters as Array<{ state: string }>).map(row => row.state), ['completed', 'failed', 'completed', 'failed']);

    await coordinator.operate('cancel', { book, chapterIndexes: [1] });
    assert.equal(coordinator.job(book.sourceId, book.bookId)?.status, 'failed');
    const retryFinished = Promise.withResolvers<void>();
    const unbind = coordinator.subscribe(snapshot => {
      if (ranges.length === 2 && snapshot.jobs[0]?.status === 'failed') retryFinished.resolve();
    });
    try {
      assert.equal((await coordinator.operate('resume', { book }))?.requestedChapters, 1);
      await retryFinished.promise;
      assert.deepEqual(ranges, [[0, 4], [3, 4]]);
    } finally { unbind(); }
  } finally {
    await coordinator.close();
  }
});

test('cleanup sends protection to Core and removes only the captured Host file of the returned chapter', async (t) => {
  const keep = { sourceId: 'source', bookId: 'book', chapterIndex: 0 };
  const remove = { sourceId: 'source', bookId: 'book', chapterIndex: 1 };
  const captured = { owners: [], live: false, external: false, path: '/files/cached.webp', physicalKey: '1:200', mtime: '1', size: 12, textOwner: remove };
  const unrelated = { owners: [], live: false, external: false, path: '/files/keep.webp', physicalKey: '1:201', mtime: '1', size: 12, textOwner: keep };
  const files = [captured, unrelated];
  const unlinked: string[] = [];
  const requests: Array<{ method: string; params: Payload }> = [];
  const cli = await openDownloadCore(t, {
    beforeDispatch(method, params) {
      requests.push({ method, params });
    },
  });
  await installDownloadCatalog(cli, book, 2);
  await cacheDownloadChapter(cli, book, keep.chapterIndex, 'keep me');
  await cacheDownloadChapter(cli, book, remove.chapterIndex, 'discard');
  requests.length = 0;
  const gateway = new SharedDownloadStorageGateway({
    ...cli,
    supportsCoreCapability: (cap: string) => cap !== 'cache.storage.cleanup.operation.v1' && cli.supportsCoreCapability(cap),
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [keep] }; },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 16 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: files.filter(file => !unlinked.includes(file.path)), writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: files.filter(file => !unlinked.includes(file.path)).map(file => [file]), availableBytes: 16 * 1024 * 1024,
      mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearMangaRebuildableCache: async () => {},
    maintainMangaStorage: async () => {},
    clearChapter: async (_source: string, _book: string, index: number, candidates: typeof files) => {
      assert.equal(index, 1);
      assert.deepEqual(candidates, [captured]);
      unlinked.push(...candidates.map(file => file.path));
    },
    readingStorageCleanupReceipt: async () => ({ deletedFiles: unlinked.length, deletedBytes: 12 }),
  } as never);
  const result = await gateway.cleanup();
  assert.deepEqual([...new Set(requests.map(call => call.method))].sort(), ['cache.storage.cleanup', 'cache.storage.summary']);
  for (const { params } of requests.filter(call => call.method === 'cache.storage.cleanup')) {
    assert.deepEqual(params.protectedChapters, [keep]);
    assert.equal(params.operationId, undefined);
  }
  assert.deepEqual(unlinked, ['/files/cached.webp']);
  assert.deepEqual([result.removedContentBytes, result.deletedFiles, result.deletedBytes], [7, 1, 12]);
});

test('one physical image is counted once while both hardlink owners are protected', async () => {
  const first = { sourceId: 'source', bookId: 'book', chapterIndex: 0 };
  const second = { sourceId: 'source', bookId: 'other', chapterIndex: 2 };
  const files = [first, second].map((chapter, index) => ({ path: `/files/alias-${index}.png`, physicalKey: '/files:20',
    mtime: '1000000000', size: 12, textOwner: chapter, owners: [], live: false, external: false }));
  const totals = { totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0, hasMore: false,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false };
  const gateway = new SharedDownloadStorageGateway({
    async request(method: string, params: Payload) {
      assert.equal(method, 'cache.storage.summary');
      if (params.hostImageChapters !== undefined) {
        assert.deepEqual(params.protectedChapters, [first, second]);
        assert.equal((params.hostImageChapters as unknown[]).length, 2);
      }
      return { data: totals };
    },
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
  } as never, {
    setStorageLimits() {},
    captureReadingStorageInventory: async () => ({ files, writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [files], availableBytes: 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
  } as never);
  assert.deepEqual(await gateway.summary(), { totalBytes: 12, retainedBytes: 0, automaticBytes: 12, cleanableBytes: 0, availableBytes: 1024 });
  assert.equal(gateway.bookImageBytes('source', 'book'), 12);
  assert.equal(gateway.bookImageBytes('source', 'other'), 12);
});

test('an unconfirmed resume leaves no runnable job for an unrelated download to drain', async (t) => {
  const methods: string[] = [];
  const paused = { ...book, bookId: 'paused' };
  const other = { ...book, bookId: 'other' };
  const cli = await openDownloadCore(t, {
    beforeDispatch(method, params) {
      methods.push(`${String(params.bookId)}:${method}`);
      if (method === 'cache.download.resume') throw new Error('Core rejected resume');
    },
  });
  await installDownloadCatalog(cli, paused, 1);
  await installDownloadCatalog(cli, other, 1);
  await cacheDownloadChapter(cli, paused, 0, 'Paused chapter');
  await cli.request('cache.book.prefetch', {
    sourceId: paused.sourceId, bookId: paused.bookId, chapterRange: [0, 1], requestedAt: 10,
    operationId: 'abcd5678-1234-4234-8123-123456789abc/1', sequence: 1,
  });
  methods.length = 0;
  await cacheDownloadChapter(cli, other, 0, 'Other chapter');
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(cli), () => true);
  await new DownloadCore(createDownloadRuntimePortFixture(cli)).requestExact('cache.download.pause', {
    sourceId: paused.sourceId, bookId: paused.bookId, chapterIndex: 0, now: 20,
  });
  try {
    await assert.rejects(coordinator.submit(textSession(paused, 1) as never), /Core rejected resume/);
    assert.equal(coordinator.job(book.sourceId, paused.bookId), undefined);
    assert.equal((await coordinator.submit(textSession(other, 1) as never)).accepted, true);
    await coordinator.close();
    assert.deepEqual(methods.filter(method => method === 'paused:cache.book.prefetch'), []);
  } finally {
    await coordinator.close();
  }
});

test('pause fences the active chapter through Core before draining, then settles its retired lease', { timeout: 3000 }, async () => {
  const chapterUrl = 'https://example.test/chapter/1';
  let state = 'missing';
  let prefetchPending = false;
  let cancelled: (() => boolean) | undefined;
  let begin = (): void => {};
  const started = new Promise<void>(resolve => { begin = resolve; });
  let release = (): void => {};
  const prefetch = new Promise<void>(resolve => { release = resolve; });
  const received: string[] = [];
  const receipts = new Map<string, { action: string; binding: Payload; data: Payload; phase: string }>();
  const runtime = {
    async request(method: string, params: Payload, options?: { shouldCancel?: () => boolean; onUpdate?: (event: ReaderCoreUpdateEvent) => void }) {
      const key = String(params.chapterIndex ?? 'book');
      const prior = receipts.get(key);
      if (method === query) return { data: { head: prior?.binding ?? null, canResumeOriginal: false,
        receipt: prior?.binding.operationId === params.operationId ? prior ?? null : null } };
      if (method === settle) {
        assert.ok(prior);
        assert.equal(params.operationId, prior.binding.operationId);
        prior.phase = 'settled';
        received.push(`settled:${prior.action}`);
        return { data: prior };
      }
      if (method === 'cache.book.status') return { data: { sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true,
        chapters: [{ chapterIndex: 0, title: 'Chapter', url: chapterUrl, cachedBytes: 0, navigable: true, state }] } };
      let action = '';
      let data: Payload = {};
      if (method === 'cache.book.prefetch') {
        prefetchPending = true;
        state = 'inProgress';
        cancelled = options?.shouldCancel;
        const progress = { protocolVersion: 1, requestId: 1, type: 'update', kind: 'downloadProgress' } as const;
        options?.onUpdate?.({ ...progress, data: { sourceId: 'other-source', bookId: book.bookId, chapterRange: [0, 1],
          completedIndexes: [0], failed: [] } });
        options?.onUpdate?.({ ...progress, data: { sourceId: book.sourceId, bookId: book.bookId, chapterRange: [0, 1],
          completedIndexes: [0], failed: [] } });
        begin();
        await prefetch;
        prefetchPending = false;
        action = 'prefetch';
        data = { sourceId: book.sourceId, bookId: book.bookId, chapterRange: [0, 1],
          materializations: [{ chapterIndex: 0, token: 'pause-test-lease', hasImages: false }] };
      } else if (method === 'cache.download.pause') {
        assert.equal(prefetchPending, true);
        assert.equal(cancelled?.(), true);
        state = 'paused';
        action = 'pause';
        data = { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: 0, status: state };
      } else if (method === 'cache.chapter.materialization.report') {
        assert.equal(params.token, 'pause-test-lease');
        assert.equal(state, 'paused');
        action = 'report';
        data = { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: 0, state, retainedCachedBody: true };
      } else throw new Error(`unexpected request ${method}`);
      receipts.set(key, { action, binding: { operationId: params.operationId, sequence: params.sequence,
        payloadFingerprint: fingerprint }, data, phase: 'committed' });
      if (action === 'pause') release();
      return { data };
    },
  };
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(runtime), () => true);
  const progress: number[] = [];
  const unsubscribe = coordinator.subscribe(snapshot => {
    if (snapshot.jobs[0]?.status === 'downloading') progress.push(snapshot.jobs[0].processedChapters);
  });
  try {
    await coordinator.submit({ identity: { sourceId: book.sourceId, bookId: book.bookId },
      acquisitionMode: 'offline', contentKind: 'text', detailUrl: book.bookId, tocUrl: '', book,
      continuationVariables: [], hostRequirements: [], entries: [{ index: 0, title: 'Chapter', url: chapterUrl, navigable: true }],
    });
    await started;
    assert.deepEqual(progress, [0, 1]);
    assert.equal(coordinator.job(book.sourceId, book.bookId)?.completedChapters, 0);
    await coordinator.operate('pause', { book, chapterIndexes: [0], expectedChapters: [{ chapterIndex: 0, chapterId: chapterUrl }] });
    assert.deepEqual(received, ['settled:pause', 'settled:report', 'settled:prefetch']);
    assert.equal(coordinator.job(book.sourceId, book.bookId)?.status, 'paused');
    assert.equal(coordinator.job(book.sourceId, book.bookId)?.completedChapters, 0);
  } finally {
    unsubscribe();
    release();
    await coordinator.close();
  }
});

for (const blockedAt of ['head lookup', 'prefetch command', 'Native enqueue']) {
  test(`a selective pause fences a range queued at its ${blockedAt} and downloads its remaining chapters`, { timeout: 3000 }, async () => {
    const session = textSession(book, 3);
    const prefetchQueued = Promise.withResolvers<void>();
    const admissionRead = Promise.withResolvers<void>();
    const releaseAdmission = Promise.withResolvers<void>();
    const releaseBlockers = Promise.withResolvers<void>();
    const nativeStatusRead = Promise.withResolvers<void>();
    const releaseNative = Promise.withResolvers<void>();
    const ranges: number[][] = [];
    const receipts = new Map<string, { action: string; binding: Payload; data: Payload; phase: string }>();
    let statusReads = 0;
    let headQueries = 0;
    let lastChapterSaved = false;
    let nativeEnqueued = false;
    const view = () => session.entries.map(entry => ({
      chapterIndex: entry.index, title: entry.title, url: entry.url, navigable: true,
      cachedBytes: entry.index === 2 && lastChapterSaved ? 24 : 0,
      state: entry.index === 2 && lastChapterSaved ? 'completed' : 'missing',
    }));
    const wire = async (method: string, params: Payload, options?: { onCoreAccepted?: (id: number) => void; shouldCancel?: () => boolean }) => {
      if (method === 'source.check.run') { await releaseBlockers.promise; return { data: {} }; }
      if (method === 'cache.book.status') {
        statusReads += 1;
        if (statusReads === 1 && blockedAt === 'head lookup') { admissionRead.resolve(); await releaseAdmission.promise; }
        if (nativeEnqueued) nativeStatusRead.resolve();
        return { data: { sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, chapters: view() } };
      }
      const key = String(params.chapterIndex ?? 'book');
      const prior = receipts.get(key);
      if (method === query) {
        if (key === 'book' && params.operationId === undefined) {
          headQueries += 1;
          if (headQueries === 2 && blockedAt === 'prefetch command') { admissionRead.resolve(); await releaseAdmission.promise; }
        }
        return { data: { head: prior?.binding ?? null, canResumeOriginal: false,
          receipt: prior?.binding.operationId === params.operationId ? prior ?? null : null } };
      }
      if (method === settle) {
        assert.ok(prior);
        prior.phase = 'settled';
        return { data: prior };
      }
      const identity = { sourceId: book.sourceId, bookId: book.bookId };
      let action: string, data: Payload;
      if (method === 'cache.book.prefetch') {
        const range = params.chapterRange as number[];
        if (blockedAt === 'Native enqueue' && range[0] === 0 && range[1] === 3) {
          nativeEnqueued = true;
          options?.onCoreAccepted?.(42);
          assert.equal(options?.shouldCancel?.(), false);
          prefetchQueued.resolve();
          await releaseNative.promise;
          assert.equal(options?.shouldCancel?.(), true, 'withdrawal must also stop the uncommitted Native submission');
          nativeEnqueued = false;
          throw new Error('Reader-Core request cancelled by caller: 42');
        }
        assert.notDeepEqual(range, [0, 3], 'the withdrawn middle chapter must not enter Core');
        ranges.push(range);
        action = 'prefetch';
        lastChapterSaved = range[0] === 2;
        data = { ...identity, chapterRange: range, alreadyQueuedIndexes: lastChapterSaved ? [2] : [],
          materializations: lastChapterSaved ? [] : [{ chapterIndex: range[0], token: `lease-${range[0]}`, hasImages: false }] };
      } else if (method === 'cache.chapter.materialization.report') {
        action = 'report';
        data = { ...identity, chapterIndex: params.chapterIndex, state: 'completed', retainedCachedBody: true };
      } else throw new Error(`unexpected request ${method}`);
      receipts.set(key, { action, data, binding: { operationId: params.operationId, sequence: params.sequence, payloadFingerprint: fingerprint },
        phase: 'committed' });
      return { data };
    };
    const scheduler = new BookRequestScheduler(wire as never);
    const runtime = {
      request: wire,
      requestBook(method: string, params: Payload, options: Parameters<typeof scheduler.request>[2] = {}, priority: 'background' | 'foreground' = 'foreground') {
        if ((blockedAt === 'head lookup' && method === query && headQueries === 1) ||
          (blockedAt === 'prefetch command' && method === 'cache.book.prefetch')) prefetchQueued.resolve();
        return scheduler.request(method, params as never, options, '', priority);
      },
    };
    const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(runtime), () => true);
    try {
      const submit = coordinator.submit(session as never);
      if (blockedAt !== 'Native enqueue') await admissionRead.promise;
      else await prefetchQueued.promise;
      const blockers = [1, 2].map(id => scheduler.request('source.check.run', { id }, {}, '', 'background'));
      releaseAdmission.resolve();
      await submit;
      await prefetchQueued.promise;
      const paused = coordinator.operate('pause', { book, chapterIndexes: [1] });
      if (blockedAt === 'Native enqueue') {
        await nativeStatusRead.promise;
        await setImmediate();
        releaseNative.resolve();
      }
      await paused;
      assert.deepEqual(ranges, []);
      assert.deepEqual(coordinator.job(book.sourceId, book.bookId)?.pausedIndexes, [1]);
      const statusReadsBeforeRanges = statusReads;
      const finished = Promise.withResolvers<void>();
      const unbind = coordinator.subscribe(snapshot => {
        if (snapshot.jobs[0]?.status === 'paused' && snapshot.jobs[0].completedChapters === 2) finished.resolve();
      });
      releaseBlockers.resolve();
      await Promise.all([...blockers, finished.promise]);
      unbind();
      assert.deepEqual(ranges, [[0, 1], [2, 3]]);
      assert.equal(statusReads, statusReadsBeforeRanges + 1, 'one saved projection resolves the lease-free chapter');
    } finally {
      releaseBlockers.resolve();
      releaseAdmission.resolve();
      releaseNative.resolve();
      await coordinator.close();
      scheduler.close();
    }
  });
}

test('range withdrawal releases a retained chapter receipt from saturated background slots', { timeout: 3000 }, async () => {
  const blocked = Promise.withResolvers<void>();
  const queued = Promise.withResolvers<void>();
  const methods: string[] = [];
  let receipt: Payload | undefined;
  const wire = async (method: string, params: Payload) => {
    methods.push(method);
    if (method === 'source.check.run') { await blocked.promise; return { data: {} }; }
    if (method === query) return { data: { head: receipt?.binding ?? null, receipt: params.operationId === undefined ? null : receipt } };
    if (method === settle) return { data: { ...receipt, phase: 'settled' } };
    assert.equal(method, 'cache.chapter.materialization.report');
    assert.equal(params.chapterIndex, 2);
    const data = { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: 2, state: 'completed', retainedCachedBody: true };
    receipt = { action: 'report', data, phase: 'committed',
      binding: { operationId: params.operationId, sequence: params.sequence, payloadFingerprint: fingerprint } };
    return { data };
  };
  const scheduler = new BookRequestScheduler(wire as never);
  const core = new DownloadCore(createDownloadRuntimePortFixture({
    request: wire,
    requestBook(method, params, options, priority) {
      if (method === query) queued.resolve();
      return scheduler.request(method, params ?? {}, options ?? {}, '', priority ?? 'foreground');
    },
  }));
  const blockers = [1, 2].map(id => scheduler.request('source.check.run', { id }, {}, '', 'background'));
  try {
    const handoff = core.requestExact('cache.chapter.materialization.report', {
      sourceId: book.sourceId, bookId: book.bookId, chapterIndex: 2, token: 'retained-lease', outcome: 'completed',
    });
    await queued.promise;
    assert.deepEqual(methods, ['source.check.run', 'source.check.run']);
    core.prioritizeRange(book, [0, 3]);
    assert.equal((await handoff).data.state, 'completed');
    assert.deepEqual(methods.slice(2), [query, 'cache.chapter.materialization.report', query, settle]);
  } finally {
    blocked.resolve();
    await Promise.all(blockers);
    scheduler.close();
  }
});

test('cold-start resume rejects undownloaded books and action policy gates controls and sorting', async (t) => {
  const coldBook = new DownloadBookView({ ...book, title: 'Alpha', lastReadAt: 100, addedAt: 10 });
  coldBook.ready = true;
  coldBook.chapters = [new DownloadChapter(0, 'Ch 0', 'https://example.test/0', true, 'missing', false)];
  const capsCold = resolveSharedDownloadActionCapabilities([coldBook], []);
  assert.deepEqual(capsCold, { canDownload: true, canPause: false, canResume: false, canCancel: false, canDelete: false });

  const pausedBook = new DownloadBookView({ ...book, bookId: 'paused-book', title: 'Beta', lastReadAt: 300, addedAt: 5 });
  pausedBook.ready = true;
  pausedBook.chapters = [new DownloadChapter(0, 'Ch 0', 'https://example.test/0', true, 'paused', false)];
  const capsPaused = resolveSharedDownloadActionCapabilities([pausedBook], []);
  assert.equal(capsPaused.canResume, true);
  assert.equal(capsPaused.canCancel, true);
  assert.equal(capsPaused.canPause, false);

  const sorted = sortDownloadBookViews([coldBook, pausedBook], false);
  assert.deepEqual(sorted.map(row => row.book.title), ['Beta', 'Alpha']);
  assert.deepEqual(sortDownloadBookViews(sorted, true).map(row => row.book.title), ['Alpha', 'Beta']);

  const cli = await openDownloadCore(t);
  await installDownloadCatalog(cli, book, 1);
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(cli), () => true);
  try {
    await assert.rejects(coordinator.operate('resume', { book }), (err: unknown) =>
      err instanceof SharedDownloadAdmissionError && err.message === '没有可继续的下载任务');
  } finally {
    await coordinator.close();
  }
});

test('delete removes completed job from work and text jobs use text content-validity fence', async (t) => {
  const validityCalls: string[] = [];
  const cli = await openDownloadCore(t);
  await installDownloadCatalog(cli, book, 1);
  await cacheDownloadChapter(cli, book, 0, 'A text body!');
  const runtime = {
    ...cli,
  };
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(runtime, {
    preparations: {
      captureContentValidity: (): (() => boolean) => {
        validityCalls.push('text');
        return () => true;
      },
      captureMangaImageContentValidity: (): (() => boolean) => {
        validityCalls.push('manga');
        return () => true;
      },
    },
  }), () => true);
  try {
    const done = new Promise((resolve) => {
      const unbind = coordinator.subscribe(snapshot => {
        const job = snapshot.jobs[0];
        if (job?.status === 'completed' || job?.status === 'failed') { unbind(); resolve(job.status); }
      });
    });
    await coordinator.submit(textSession(book, 1) as never);
    assert.equal(await done, 'completed');
    assert.equal(validityCalls[0], 'text');
    await coordinator.operate('delete', { book });
    assert.equal(coordinator.job(book.sourceId, book.bookId), undefined);
  } finally {
    await coordinator.close();
  }
});

// These tests exercise Host deletion around two published editions. Creating
// either manifest requires the Host continuation that reader-cli cannot drive.
function mangaDownloadDeletionFixture() {
  const owner = { sourceId: book.sourceId, bookId: book.bookId, chapterId: 'https://example.test/0' };
  const deleted: string[] = [], calls: string[] = [];
  const physical = new Set(['exact-v1', 'retained-v0']);
  let version = 'exact-v1';
  let protectedVersion: string | undefined;
  let afterInventory: (() => void) | undefined;
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'manga.offline.v1',
    listMangaDownloadChapters: async () => [owner],
    listMangaDownloadVersions: async () => {
      const inventory = ['exact-v1'];
      afterInventory?.();
      return inventory;
    },
    deleteMangaDownload: async (actual: typeof owner, requestedVersion: string) => {
      assert.deepEqual(actual, owner);
      deleted.push(requestedVersion);
      return requestedVersion === protectedVersion ? false : physical.delete(requestedVersion);
    },
    async request(method: string, params: Payload) {
      calls.push(method);
      if (method === 'cache.book.detail' || method === 'cache.book.status') return { data: {
        sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true,
        book: { title: book.title, author: book.author, contentKind: 'manga' },
        chapters: [{ chapterIndex: 0, title: 'Ch 0', url: owner.chapterId,
          state: 'completed', navigable: true, cachedBytes: 10, mangaManifestVersion: version }],
      } };
      if (method === 'manga.retention.list') return { data: { retentions: [{ chapter: owner, manifestVersion: 'retained-v0', retainedAt: 1 }] } };
      if (method === 'manga.retention.set') {
        assert.deepEqual(params.chapter, owner);
        assert.equal(typeof params.retain, 'boolean');
        return { data: { retention: params.retain ? { chapter: owner, manifestVersion: 'retained-v0', retainedAt: params.retainedAt ?? 1 } : null } };
      }
      if (method === query) return { data: { head: null, receipt: null, canResumeOriginal: false } };
      throw new Error('unexpected operation ' + method);
    },
  };
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(runtime, {
    imageResources: {
      listMangaDownloadChapters: runtime.listMangaDownloadChapters,
      listMangaDownloadVersions: runtime.listMangaDownloadVersions,
      deleteMangaDownload: runtime.deleteMangaDownload,
    },
  }), () => true);
  const target = {
    book: { ...book, contentKind: 'manga' as const },
    chapterIndexes: [0],
    expectedChapters: [{ chapterIndex: 0, chapterId: owner.chapterId, manifestVersion: 'exact-v1' }],
  };
  return {
    coordinator, target, deleted, calls, physical,
    protect: (edition: string): void => { protectedVersion = edition; },
    replaceManifest: (): void => { version = 'replacement-v2'; },
    changeDuringInventory: (): void => { afterInventory = () => { version = 'replacement-v2'; }; },
  };
}

test('download management releases manga retention and deletes only owned manifest editions', async () => {
  const { coordinator, target, deleted, calls, physical } = mangaDownloadDeletionFixture();
  try {
    await coordinator.operate('delete', target);
    assert.deepEqual(deleted, ['exact-v1', 'retained-v0']);
    assert.deepEqual([...physical], []);
    assert.equal(calls.includes('cache.clear'), false);
  } finally { await coordinator.close(); }
});

test('download management rejects manga revision changes before retention release and deletion', async () => {
  for (const duringInventory of [false, true]) {
    const fixture = mangaDownloadDeletionFixture();
    if (duringInventory) fixture.changeDuringInventory();
    else fixture.replaceManifest();
    try {
      await assert.rejects(fixture.coordinator.operate('delete', fixture.target), /下载版本已变化/);
      assert.deepEqual(fixture.deleted, []);
      assert.equal(fixture.calls.includes('manga.retention.set'), false);
    } finally { await fixture.coordinator.close(); }
  }
});

test('download management leaves a protected manga edition on disk and returns a visible failure', async () => {
  const fixture = mangaDownloadDeletionFixture();
  fixture.protect('exact-v1');
  try {
    await assert.rejects(fixture.coordinator.operate('delete', fixture.target), /受保护的漫画下载已保留/);
    assert.deepEqual([...fixture.physical], ['exact-v1']);
    assert.equal(fixture.calls.includes('cache.clear'), false);
  } finally { await fixture.coordinator.close(); }
});

test('cold recovery settles an unresumable pending prefetch without replaying cache.book.prefetch', async () => {
  const binding = { operationId: '00000000-0014-7d1a-8123-123456789abc/1', sequence: 1, payloadFingerprint: fingerprint };
  const data = { sourceId: 'source', bookId: 'book', chapterRange: [2, 3], materializations: [] };
  const requests: string[] = [];
  const gateway = new DownloadCore(createDownloadRuntimePortFixture({
    async request(method: string, params: Payload) {
      requests.push(method);
      if (method === query) {
        if (params.operationId === undefined) return { data: { head: binding, receipt: null, canResumeOriginal: false } };
        return { data: { head: binding, receipt: { action: 'prefetch', binding, phase: 'pending', data },
          canResumeOriginal: false } };
      }
      if (method === settle) {
        assert.equal(params.operationId, binding.operationId);
        return { data: { action: 'prefetch', binding, phase: 'settled', data } };
      }
      throw new Error(`unexpected request ${method}`);
    },
  }));
  let materialized = false;
  await gateway.recoverTextPrefetch(book, async () => { materialized = true; });
  assert.equal(materialized, false);
  assert.equal(requests.includes('cache.book.prefetch'), false);
  assert.equal(requests.filter(method => method === settle).length, 1);

  const rejectingGateway = new DownloadCore(createDownloadRuntimePortFixture({
    async request(method: string, params: Payload) {
      if (method === query) {
        if (params.operationId === undefined) return { data: { head: binding, receipt: null, canResumeOriginal: false } };
        return { data: { head: binding, receipt: { action: 'prefetch', binding, phase: 'pending', data },
          canResumeOriginal: false } };
      }
      if (method === settle) throw new Error('original download operation still pending');
      throw new Error(`unexpected request ${method}`);
    },
  }));
  await assert.rejects(rejectingGateway.recoverTextPrefetch(book, async () => {}), /still pending/);
});
