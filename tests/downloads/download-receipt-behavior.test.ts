import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { ReaderCoreRequestError, type ReaderCoreUpdateEvent } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { cacheDownloadChapter, downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime, type RealCoreCliRuntimeOptions } from '../helpers/real-core-cli-runtime.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  createStrictOhosUtilStub,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.util': createStrictOhosUtilStub({
      fixedUuid: '12345678-1234-4234-8123-123456789abc',
      emptyEncodeReturnsUndefined: true,
    }),
    '@ohos.file.fs': createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
});
const { DownloadBookView, DownloadChapter, DownloadCore } = await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const { ReaderCoreGateway } = await import('../../entry/src/main/ets/app/ReaderCoreGateway.ts');
const { ReaderRuntimeDirectExecutor } = await import('../../entry/src/main/ets/app/ReaderRuntimeDirectRequest.ts');
const { BookRequestNotDispatchedError, BookRequestScheduler } = await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
const { BookRequestNotDispatchedError: CommonNotDispatchedError } = await import('../../entry/src/main/ets/common/BookRequestTypes.ts');
const { ReadingOfflineGateway } = await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { SharedDownloadAdmissionError, SharedDownloadCoordinator } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { SharedDownloadStorageGateway } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const {
  resolveSharedDownloadActionCapabilities, sortDownloadBookViews,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

type Payload = Record<string, unknown>;
const book = { sourceId: 'source', bookId: 'book', title: 'Book', author: 'Author', addedAt: 1, contentKind: 'text' as const };
const fingerprint = 'abcdef1234567890'.repeat(4);
const query = 'cache.download.operation.query';
const settle = 'cache.download.operation.settle';

test('the scheduler re-exports the common request cancellation error', () => {
  assert.equal(BookRequestNotDispatchedError, CommonNotDispatchedError);
});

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

// Production supplies the live registry version independently of the cached TOC.
// Keep those two pieces of evidence independent in the real-CLI scenarios too.
function registryFor(getCli: () => Awaited<ReturnType<typeof createRealCoreCliRuntime>>, allowDisabled = false) {
  return { async currentSourceVersion(sourceId: string): Promise<string | undefined> {
    const { data } = await getCli().request('source.list', { sourceId });
    const rows = data.sources as Array<{ sourceId: string; enabled: boolean; sourceVersion: string }>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].sourceId, sourceId);
    if (allowDisabled && !rows[0].enabled) return undefined;
    assert.equal(rows[0].enabled, true);
    assert.ok(rows[0].sourceVersion);
    return rows[0].sourceVersion;
  } };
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

test('real Core settles the newly fetched body and its own token after logical library restore', async t => {
  const exactReads: Payload[] = [];
  const cli = await openDownloadCore(t, {
    freshStorageFormat: 'library50',
    onResult(method, params, event) {
      if (method === query && params.expected !== undefined) {
        assert.equal((event.data.receipt as Payload).phase, 'committed');
        exactReads.push(params);
      }
    },
  });
  const { sourceId, bookId, title, author } = book;
  const identity = { sourceId, bookId };
  const bookUrl = `https://example.test/${bookId}`;
  const oldBody = 'Public old chapter body';
  const newBody = 'Different public body fetched after restore.';
  // Keep the same URL across restore. Core decodes its inline body during
  // prefetch, without an HTTP callback or a second chapter.content write.
  const chapterUrl = `data:text/html,${encodeURIComponent(`<article>${newBody}</article>`)}`;
  const chapter = { ...identity, chapterIndex: 0, chapterTitle: 'Chapter', chapterUrl };
  const refreshCatalog = async () => {
    await cli.request('book.detail', {
      sourceId, book: { bookId, title, author }, bookUrl, detailResponse: '<main>Book detail</main>',
    });
    const { data } = await cli.request('book.toc', {
      ...identity, tocUrl: bookUrl, tocResponse: `<ol><li><a href="${chapterUrl}">Chapter</a></li></ol>`,
    });
    assert.equal(data.catalogInstalled, true);
  };
  const checkChapter = async (runtime: typeof cli, state: string, body: string) => {
    const { data } = await runtime.request('cache.book.status', { ...identity, includeChapterStates: true });
    const [row] = data.chapters as Payload[];
    assert.equal(row.chapterIndex, 0);
    assert.equal(row.state, state);
    assert.equal(row.cachedBytes, Buffer.byteLength(body));
  };
  await refreshCatalog();
  await cli.request('bookshelf.add', { ...identity, title, author });
  await cli.request('chapter.content', { ...chapter, chapterResponse: `<article>${oldBody}</article>` });
  await checkChapter(cli, 'cached', oldBody);

  const password = 'public restore download fixture';
  const { data: archive } = await cli.request('library.package.export', { password });
  const { data: restored } = await cli.request('library.package.restore.apply', {
    operationId: 'quarantined-v1-restore-download', password, quarantineRestoredRules: true,
    content: archive.content, packageSha256: archive.packageSha256,
  });
  assert.equal(restored.status, 'committedCurrent');
  await refreshCatalog();
  await checkChapter(cli, 'missing', '');
  await assert.rejects(cli.request('chapter.content', { ...chapter, cacheOnly: true }),
    (error: unknown) => error instanceof ReaderCoreRequestError && error.event.error.details?.category === 'CACHE_MISSING');

  const gateway = new DownloadCore(createDownloadRuntimePortFixture(cli));
  t.after(() => gateway.dispose());
  const { data: prefetch } = await gateway.requestExact('cache.book.prefetch', {
    ...identity, chapterRange: [0, 1], priority: 0, requestedAt: Date.now(), progressEvents: true,
  });
  const leases = prefetch.materializations as Payload[];
  assert.equal(leases.length, 1);
  const [{ chapterIndex, token, hasImages }] = leases;
  assert.equal(chapterIndex, 0);
  assert.equal(hasImages, false);
  assert.ok(typeof token === 'string' && token.length > 0);
  await checkChapter(cli, 'inProgress', newBody);
  const { data: report } = await gateway.requestExact('cache.chapter.materialization.report', {
    ...identity, chapterIndex, token, outcome: 'completed', reportedAt: Date.now(),
  });
  assert.equal(report.state, 'completed');
  assert.equal(report.retainedCachedBody, true);
  await gateway.finishTextPrefetch(identity);
  assert.deepEqual(exactReads.map(params => params.action), ['prefetch', 'report']);

  await cli.close();
  const cold = await createRealCoreCliRuntime({ dataDirectory: cli.getUIAbilityContext().filesDir });
  try {
    for (const params of exactReads) {
      const { data } = await cold.request(query, params);
      assert.equal((data.receipt as Payload).phase, 'settled');
    }
    await checkChapter(cold, 'completed', newBody);
    const { data } = await cold.request('chapter.content', { ...chapter, cacheOnly: true });
    assert.equal(data.content, newBody);
  } finally { await cold.close(); }
});

// The existing CLI waits for the terminal result and cannot answer the Host
// request needed to leave and resume an interrupted prefetch in this test.
for (const shape of [{ tag: '7d1a', range: [2, 3], flags: {} }, { tag: '7d1b', range: [2, 6], flags: { progressEvents: true } }]) {
  test(`cold recovery gates a pending ${shape.range[1] - shape.range[0]}-chapter replay and settles it even after backgrounding again`,
    { timeout: 3000 }, async () => {
    const binding = { operationId: `00000000-0014-${shape.tag}-8123-123456789abc/1`, sequence: 1, payloadFingerprint: fingerprint };
    const data = { sourceId: 'source', bookId: 'book', chapterRange: shape.range,
      materializations: [{ chapterIndex: 2, token: 'original-token', hasImages: false }] };
    let phase = 'pending';
    let handedOff = false;
    let dispatched = 0;
    const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
    const receiptRead = Promise.withResolvers<void>();
    const resumeRead = Promise.withResolvers<void>();
    const accepted = Promise.withResolvers<void>();
    const releaseAccepted = Promise.withResolvers<void>();
    const runtime = createDownloadRuntimePortFixture({
      async request(method: string, params: Payload, options?: { canDispatch?: () => boolean; shouldCancel?: () => boolean; onCoreAccepted?: (id: number) => void }) {
        if (method === query) {
          if (params.operationId === undefined) return { data: { head: binding, receipt: null, canResumeOriginal: false } };
          if (phase === 'pending' && params.expected !== undefined) {
            receiptRead.resolve();
            await resumeRead.promise;
          }
          return { data: { head: binding, receipt: { action: 'prefetch', binding, phase, data },
            canResumeOriginal: phase === 'pending' && params.expected !== undefined } };
        }
        if (method === 'cache.book.prefetch') {
          dispatched += 1;
          assert.equal(options?.canDispatch?.(), true);
          options?.onCoreAccepted?.(1);
          accepted.resolve();
          await releaseAccepted.promise;
          assert.equal(options?.shouldCancel?.(), false);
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
    });
    const foreground = readerForegroundWork(runtime);
    const gateway = new DownloadCore(runtime);
    const materialize = async (original: Payload, legacySingle: boolean) => {
      assert.deepEqual(original, data);
      assert.equal(legacySingle, shape.tag === '7d1a');
      handedOff = true;
    };
    const recovery = gateway.recoverTextPrefetch(book, materialize);
    let replay: Promise<boolean> | undefined;
    try {
      await receiptRead.promise;
      foreground.setForeground(false);
      resumeRead.resolve();
      assert.equal(await recovery, false);
      assert.equal(dispatched, 0);
      assert.equal(handedOff, false);
      foreground.setForeground(true);
      replay = gateway.recoverTextPrefetch(book, materialize);
      await accepted.promise;
      foreground.setForeground(false);
      releaseAccepted.resolve();
      assert.equal(await replay, true);
      assert.equal(dispatched, 1);
      assert.equal(handedOff, true);
    } finally {
      resumeRead.resolve();
      releaseAccepted.resolve();
      foreground.setForeground(true);
      await Promise.allSettled([recovery, replay]);
      gateway.dispose();
    }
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

test('65 contiguous chapters split at the 64-chapter receipt limit with one refresh per range', { timeout: 20000 }, async (t) => {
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
  const session = textSession(book, 65);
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
    assert.equal((await coordinator.submit(session as never)).requestedChapters, 65);
    const job = await terminal as { status: string; completedChapters: number; error: string };
    assert.deepEqual([job.status, job.completedChapters, job.error], ['completed', 65, '']);
    assert.equal(reports.size, 65);
    assert.deepEqual(Array.from(prefetchRanges.values()), [[0, 64], [64, 65]]);
    assert.equal(wholeBookReads, 1);
    assert.deepEqual(refreshes, [[book.sourceId, book.bookId], [book.sourceId, book.bookId]]);
  } finally {
    await coordinator.close();
  }
});

test('sparse text ranges publish chapter progress and refresh each exact range', { timeout: 10000 }, async t => {
  const cli = await openDownloadCore(t);
  const session = textSession(book, 3);
  await installDownloadCatalog(cli, book, session.entries.length);
  for (const chapter of session.entries) await cacheDownloadChapter(cli, book, chapter.index, 'Cached body');
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture(cli), () => true);
  try {
    const refreshes: Array<[string, string, string | undefined, number | undefined]> = [];
    const terminal = Promise.withResolvers<void>();
    const progress = new Set<number>();
    const unsubscribe = coordinator.subscribe(snapshot => {
      const job = snapshot.jobs[0];
      if (job?.status === 'downloading') progress.add(job.completedChapters);
      const changed = snapshot.changedBook;
      if (changed !== undefined) refreshes.push([changed.sourceId, changed.bookId, job?.status, job?.completedChapters]);
      if (job?.status === 'completed' || job?.status === 'failed') terminal.resolve();
    });
    try {
      await coordinator.submit(session as never, [0, 2]);
      await terminal.promise;
      assert.ok(progress.has(1));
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
      if (method === 'cache.book.prefetch') { ranges.push(params.chapterRange); downloadResultSeen = false; }
    },
    onResult(method) { if (method === 'cache.book.prefetch') downloadResultSeen = true; },
  });
  const registry = registryFor(() => cli);
  const session = { ...textSession(book, 4), sourceVersion: await registry.currentSourceVersion(book.sourceId) };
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
  await cli.request('bookshelf.add', { sourceId: book.sourceId, bookId: book.bookId, title: book.title, author: book.author });
  const storedBook = (await cli.request('bookshelf.get', { sourceId: book.sourceId, bookId: book.bookId })).data.book as typeof book | null;
  assert.ok(storedBook !== null);
  const shelvedBook = { ...book, addedAt: storedBook.addedAt };
  requests.length = 0;

  const bookChanges: Payload[] = [];
  const runtime = { ...cli, bookAcquisitions: () => registry, request(method: string, params?: Parameters<typeof cli.request>[1], options?: Parameters<typeof cli.request>[2]) {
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
    assert.deepEqual(refreshes, [{ sourceId: book.sourceId, bookId: book.bookId }]);
    assert.deepEqual([job.status, job.completedChapters, job.processedChapters], ['failed', 2, 4]);
    assert.equal(requests.filter(method => method === 'cache.book.prefetch').length, 1);
    assert.equal(requests.filter(method => method === 'cache.book.status').length, 1);
    assert.equal(requests.includes('chapter.content'), false);
    const status = await cli.request('cache.book.status', { sourceId: book.sourceId, bookId: book.bookId });
    assert.deepEqual((status.data.chapters as Array<{ state: string }>).map(row => row.state), ['completed', 'failed', 'completed', 'failed']);

    await coordinator.operate('cancel', { book: shelvedBook, chapterIndexes: [1] });
    assert.equal(coordinator.job(book.sourceId, book.bookId)?.status, 'failed');
    const retryFinished = Promise.withResolvers<void>();
    const unbind = coordinator.subscribe(snapshot => {
      if (ranges.length === 2 && snapshot.jobs[0]?.status === 'failed') retryFinished.resolve();
    });
    try {
      assert.equal((await coordinator.operate('resume', { book: shelvedBook }))?.requestedChapters, 1);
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

const withdrawalBoundaries = ['head lookup', 'prefetch command', 'Native enqueue'];
for (const { blockedAt, middle, receiptIo } of withdrawalBoundaries.flatMap(blockedAt =>
  [{ middle: false, receiptIo: false }, { middle: true, receiptIo: false }, { middle: true, receiptIo: true }]
    .map(scenario => ({ blockedAt, ...scenario })))) {
  const suffix = receiptIo ? ' after withdrawal head EIO' : '';
  test(`pausing the ${middle ? 'middle' : 'first'} chapter at ${blockedAt} downloads the remaining chapters${suffix}`, { timeout: 3000 }, async () => {
    const native = blockedAt === 'Native enqueue';
    const size = middle ? 4 : 3;
    const selected = middle ? 1 : 0;
    const last = size - 1;
    const session = textSession(book, size);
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
    const headIo = new Error('withdrawal head EIO');
    let lastChapterSaved = false;
    let nativeEnqueued = false;
    const view = () => session.entries.map(entry => ({
      chapterIndex: entry.index, title: entry.title, url: entry.url, navigable: true,
      cachedBytes: entry.index === last && lastChapterSaved ? 24 : 0,
      state: entry.index === last && lastChapterSaved ? 'completed' : 'missing',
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
          if (receiptIo && headQueries === 3) throw headIo;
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
        if (native && range[0] === 0 && range[1] === size) {
          nativeEnqueued = true;
          options?.onCoreAccepted?.(42);
          assert.equal(options?.shouldCancel?.(), false);
          prefetchQueued.resolve();
          await releaseNative.promise;
          assert.equal(options?.shouldCancel?.(), true, 'withdrawal must also stop the uncommitted Native submission');
          nativeEnqueued = false;
          throw new Error('Reader-Core request cancelled by caller: 42');
        }
        assert.notDeepEqual(range, [0, size], 'the withdrawn chapter must not enter Core');
        ranges.push(range);
        action = 'prefetch';
        lastChapterSaved = range[1] === size;
        data = { ...identity, chapterRange: range, alreadyQueuedIndexes: lastChapterSaved ? [last] : [],
          materializations: [{ chapterIndex: range[0], token: `lease-${range[0]}`, hasImages: false }] };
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
      if (!native) await admissionRead.promise;
      else await prefetchQueued.promise;
      const blockers = [1, 2].map(id => scheduler.request('source.check.run', { id }, {}, '', 'background'));
      releaseAdmission.resolve();
      await submit;
      await prefetchQueued.promise;
      const paused = coordinator.operate('pause', { book, chapterIndexes: [selected] });
      if (native) {
        await nativeStatusRead.promise;
        await setImmediate();
        releaseNative.resolve();
      }
      if (receiptIo) {
        await assert.rejects(paused, (error: unknown) => error === headIo);
        releaseBlockers.resolve();
        await Promise.all(blockers);
        await setImmediate();
        assert.equal(headQueries, 3, 'a failed receipt read must block a fresh range until reconciliation');
        await coordinator.reconcileReceipts();
      } else await paused;
      assert.deepEqual(ranges, []);
      assert.deepEqual(coordinator.job(book.sourceId, book.bookId)?.pausedIndexes, [selected]);
      const statusReadsBeforeRanges = statusReads;
      const finished = Promise.withResolvers<void>();
      const unbind = coordinator.subscribe(snapshot => {
        if (snapshot.jobs[0]?.status === 'paused' && snapshot.jobs[0].completedChapters === size - 1) finished.resolve();
      });
      releaseBlockers.resolve();
      await Promise.all([...blockers, finished.promise]);
      unbind();
      assert.deepEqual(ranges, middle ? [[0, 1], [2, 4]] : [[1, 3]]);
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
  await cli.request('bookshelf.add', { sourceId: book.sourceId, bookId: book.bookId, title: book.title, author: book.author });
  const stored = (await cli.request('bookshelf.get', { sourceId: book.sourceId, bookId: book.bookId })).data.book as typeof book | null;
  assert.ok(stored !== null);
  const shelvedBook = { ...book, addedAt: stored.addedAt };
  const coordinator = new SharedDownloadCoordinator(createDownloadRuntimePortFixture({
    ...cli, bookAcquisitions: () => registryFor(() => cli),
  }), () => true);
  try {
    await assert.rejects(coordinator.operate('resume', { book: shelvedBook }), (err: unknown) =>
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

test('cold recovery settles an unresumable pending prefetch without replaying cache.book.prefetch', async t => {
  const cli = await openDownloadCore(t);
  const binding = { operationId: '00000000-0014-7d1a-8123-123456789abc/1', sequence: 1, payloadFingerprint: fingerprint };
  const data = { sourceId: 'source', bookId: 'book', chapterRange: [2, 3], materializations: [] };
  const requests: string[] = [];
  const gateway = new DownloadCore(createDownloadRuntimePortFixture({
    async request(method: string, params: Payload) {
      requests.push(method);
      if (method === 'source.list') return cli.request(method, params);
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
      if (method === 'source.list') return cli.request(method, params);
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

for (const scenario of ['replay', 'pause', 'cancel', 'delete', 'invalidated', 'not dispatched'] as const) {
  const control = scenario === 'replay' ? undefined :
    scenario === 'invalidated' || scenario === 'not dispatched' ? 'cancel' : scenario;
  const name = scenario === 'invalidated' ? 'never reopens a settled invalid original' :
    scenario === 'not dispatched' ? 'starts the retained selection after no original was dispatched' :
    control === undefined ? 'replays its exact receipt' : `settles before user ${control}`;
  test(`a backgrounded contiguous range ${name}`,
    { timeout: 5000 }, async t => {
    const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
    const cli = await openDownloadCore(t);
    const session = textSession(book, 6);
    const identity = { sourceId: book.sourceId, bookId: book.bookId };
    const states = Array<string>(6).fill('missing');
    type Receipt = { action: string; binding: Payload; phase: 'pending' | 'committed' | 'settled'; data: Payload };
    const receipts = new Map<string, Receipt>();
    const wireEntered = Promise.withResolvers<void>();
    const cancelWire = Promise.withResolvers<void>();
    const queued = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    const originals: Payload[] = [];
    const reports = new Map<number, number>();
    const settled: string[] = [];
    let cleared = 0;
    let clearReceipt: { binding: Payload; phase: string; result: Payload } | undefined;
    const port = {
      async request(method: string, params: Payload, options?: {
        shouldCancel?: () => boolean; onCoreAccepted?: (id: number) => void; onUpdate?: (event: ReaderCoreUpdateEvent) => void;
      }) {
        if (method === 'source.list') return cli.request(method, params);
        const key = String(params.chapterIndex ?? 'book');
        const latest = receipts.get(key);
        if (method === query) {
          const receipt = latest?.binding.operationId === params.operationId ? latest : undefined;
          const canResumeOriginal = params.expected !== undefined && (receipt === undefined ?
            latest === undefined : receipt.phase === 'pending' && !states.includes('paused') && !states.includes('cancelled'));
          return { data: { head: latest?.binding ?? null, receipt: receipt ?? null, canResumeOriginal } };
        }
        if (method === settle) {
          assert.ok(latest);
          if (latest.phase === 'pending') assert.ok(states.includes('paused') || states.includes('cancelled'));
          latest.phase = 'settled';
          settled.push(latest.action);
          return { data: latest };
        }
        if (method === 'cache.book.status') return { data: { ...identity, tocAvailable: true,
          chapters: session.entries.map(entry => ({ chapterIndex: entry.index, url: entry.url, title: entry.title,
            navigable: true, state: states[entry.index], cachedBytes: states[entry.index] === 'completed' ? 24 : 0 })),
        } };
        if (method === 'cache.clear.operation.query')
          return { data: { head: clearReceipt?.binding ?? null, receipt: clearReceipt ?? null } };
        if (method === 'cache.clear.operation.settle') {
          assert.ok(clearReceipt);
          clearReceipt.phase = 'settled';
          return { data: clearReceipt };
        }
        if (method === 'cache.clear') {
          cleared++;
          const data = { scope: params.scope, cacheEntriesRemoved: 0, chapterEntriesRemoved: 0,
            queueEntriesRemoved: 1, removedContentBytes: 0 };
          clearReceipt = { binding: { operationId: params.operationId, sequence: params.sequence, payloadFingerprint: fingerprint },
            phase: 'committed', result: data };
          return { data };
        }
        const binding = { operationId: params.operationId, sequence: params.sequence, payloadFingerprint: fingerprint };
        if (method === 'cache.book.prefetch') {
          originals.push(structuredClone(params));
          const [start, end] = params.chapterRange as number[];
          if (originals.length === 1) {
            if (scenario === 'not dispatched') {
              wireEntered.resolve();
              await cancelWire.promise;
              assert.equal(options?.shouldCancel?.(), true);
              throw new CommonNotDispatchedError(method);
            }
            states.fill('queued');
            const first = { chapterIndex: start, token: `lease-${start}`, hasImages: false };
            receipts.set(key, { action: 'prefetch', binding, phase: 'pending',
              data: { ...identity, chapterRange: [start, end], materializations: [first] } });
            options?.onCoreAccepted?.(42);
            options?.onUpdate?.({ type: 'update', kind: 'downloadProgress', protocolVersion: 1, requestId: 42,
              data: { ...identity, chapterRange: [start, end], completedIndexes: [start], failed: [] } });
            wireEntered.resolve();
            await cancelWire.promise;
            assert.equal(options?.shouldCancel?.(), true);
            throw new Error('Reader-Core request cancelled by caller: 42');
          }
          if (control === undefined) assert.deepEqual(params, originals[0]);
          const materializations = Array.from({ length: end - start }, (_, offset) => ({
            chapterIndex: start + offset, token: `lease-${start + offset}`, hasImages: false,
          })).filter(row => states[row.chapterIndex] !== 'completed');
          const data = { ...identity, chapterRange: [start, end], materializations };
          receipts.set(key, { action: 'prefetch', binding, phase: 'committed', data });
          return { data };
        }
        const index = Number(params.chapterIndex);
        let action: string, state: string;
        if (method === 'cache.chapter.materialization.report') {
          action = 'report';
          assert.equal(params.outcome, 'completed');
          reports.set(index, (reports.get(index) ?? 0) + 1);
          state = 'completed';
        } else if (method === 'cache.download.pause' || method === 'cache.download.cancel') {
          action = method.endsWith('pause') ? 'pause' : 'cancel';
          state = action === 'pause' ? 'paused' : 'cancelled';
          // Simulate the still-running owner publishing a terminal receipt
          // while the control waits, separately from an invalid pending plan.
          const original = receipts.get('book');
          assert.equal(original?.phase, 'pending');
          if (original && scenario !== 'invalidated') original.phase = 'committed';
        } else throw new Error(`unexpected request ${method}`);
        states[index] = state;
        const data = { ...identity, chapterIndex: index, status: state, state, retainedCachedBody: action === 'report' };
        receipts.set(key, { action, binding, phase: 'committed', data });
        return { data };
      },
    };
    const runtime = createDownloadRuntimePortFixture(port);
    const foreground = readerForegroundWork(runtime);
    const coordinator = new SharedDownloadCoordinator(runtime, () => true);
    const refreshes: string[] = [];
    const unbind = coordinator.subscribe(snapshot => {
      const job = snapshot.jobs[0];
      if (snapshot.changedBook !== undefined) refreshes.push(job?.status ?? '');
      if (!foreground.isForeground() && job?.status === 'queued' &&
        job.processedChapters === (scenario === 'not dispatched' ? 0 : 1)) queued.resolve();
      if (job?.status === 'completed' || job?.status === 'paused' && job.completedChapters === 5 || job?.status === 'failed') finished.resolve();
    });
    try {
      await coordinator.submit(session as never);
      await wireEntered.promise;
      foreground.setForeground(false);
      cancelWire.resolve();
      await queued.promise;
      assert.deepEqual(originals.map(params => params.chapterRange), [[0, 6]]);
      assert.equal(receipts.get('book')?.phase, scenario === 'not dispatched' ? undefined : 'pending');
      assert.equal(reports.size, 0);
      assert.deepEqual(refreshes, []);
      if (control !== undefined) {
        await coordinator.operate(control, { book, chapterIndexes: [5] });
        assert.equal(receipts.get('book')?.phase, scenario === 'not dispatched' ? undefined : 'settled');
        assert.equal(reports.get(0), scenario === 'not dispatched' ? undefined : 1);
        assert.equal(settled.filter(action => action === 'prefetch').length, scenario === 'not dispatched' ? 0 : 1);
        assert.equal(originals.length, 1);
        assert.equal(cleared, control === 'delete' ? 1 : 0);
      }
      foreground.setForeground(true);
      await finished.promise;
      const job = coordinator.job(book.sourceId, book.bookId);
      if (scenario === 'invalidated') {
        assert.equal(job?.status, 'failed');
        assert.equal(job?.completedChapters, 1);
        assert.equal(originals.length, 1);
        assert.equal(reports.get(0), 1);
        return;
      }
      assert.equal(job?.status, control === 'pause' ? 'paused' : 'completed');
      assert.equal(job?.completedChapters, control === undefined ? 6 : 5);
      assert.deepEqual(originals.map(params => params.chapterRange), control === undefined ? [[0, 6], [0, 6]] : [[0, 6], [0, 5]]);
      assert.equal(reports.get(0), 1);
      assert.equal(refreshes.length, 1);
    } finally {
      cancelWire.resolve();
      foreground.setForeground(true);
      unbind();
      await coordinator.close();
    }
  });
}

test('startup skips a resumable replay in background and settles a committed receipt in a later book batch', { timeout: 5000 }, async () => {
  const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const books = Array.from({ length: 5 }, (_, i) => ({ ...book, bookId: `recovery-${i}` }));
  const binding = { operationId: '00000000-0014-7d1b-8123-123456789abc/1', sequence: 1, payloadFingerprint: fingerprint };
  const settled: string[] = [];
  const replayed: string[] = [];
  const resumed = Promise.withResolvers<void>();
  const runtime = createDownloadRuntimePortFixture({
    async request(method: string, params: Payload) {
      const id = String(params.bookId);
      const index = books.findIndex(row => row.bookId === id);
      const data = { sourceId: book.sourceId, bookId: id, chapterRange: [0, 4], materializations: [] };
      const phase = settled.includes(id) ? 'settled' : index === 0 && !replayed.includes(id) ? 'pending' : 'committed';
      const receipt = { binding, phase, action: 'prefetch', data };
      if (method === query) {
        const hasReceipt = index === 0 || index === 4;
        return { data: { head: hasReceipt ? binding : null,
          receipt: hasReceipt && params.operationId !== undefined ? receipt : null,
          canResumeOriginal: phase === 'pending' && params.expected !== undefined } };
      }
      if (method === 'cache.book.prefetch') { replayed.push(id); return { data }; }
      if (method === settle) {
        settled.push(id);
        if (index === 0) resumed.resolve();
        return { data: { ...receipt, phase: 'settled' } };
      }
      throw new Error(`unexpected method ${method}`);
    },
  });
  const work = readerForegroundWork(runtime);
  const coordinator = new SharedDownloadCoordinator(runtime, () => true, async () => books);
  try {
    work.setForeground(false);
    await coordinator.restore();
    assert.deepEqual(settled, [books[4].bookId]);
    assert.deepEqual(replayed, []);
    work.setForeground(true);
    await resumed.promise;
    assert.deepEqual(replayed, [books[0].bookId]);
    assert.deepEqual(settled, [books[4].bookId, books[0].bookId]);
  } finally { work.setForeground(true); await coordinator.close(); }
});

test('original manga wire dispatch waits for foreground after source-version lookup, while accepted reports still dispatch', { timeout: 5000 }, async () => {
  const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const checking = Promise.withResolvers<void>();
  const version = Promise.withResolvers<string>();
  const started = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<void>();
  const dispatches: string[] = [];
  const identity = { sourceId: book.sourceId, bookId: book.bookId };
  const base = createDownloadRuntimePortFixture({
    supportsCoreCapability: (capability: string) => capability === 'manga.offline.v1',
    bookAcquisitions: () => ({
      async currentSourceVersion() { checking.resolve(); return version.promise; },
    }),
  });
  const scheduler = new BookRequestScheduler(async (method) => {
    dispatches.push(method);
    if (method === 'cache.book.prefetch') { started.resolve(); await complete.promise; }
    return { type: 'result', protocolVersion: 1, requestId: 1,
      data: { ...identity, chapterRange: [0, 1], materializations: [] } };
  });
  const runtime = { ...base, request: (method: string, params: Payload, options = {}) =>
    scheduler.request(method, params as never, options, '', 'foreground') };
  const foreground = readerForegroundWork(runtime);
  const unbind = foreground.observe(() => scheduler.visibilityChanged());
  const core = new DownloadCore(runtime);
  const offline = new ReadingOfflineGateway(runtime, undefined, true, (method, params, options) =>
    core.requestExact(method, params ?? {}, options));
  const session = { ...textSession(book, 1), contentKind: 'manga' as const, sourceVersion: 'v1' };
  const prepared = offline.prefetchSelectedChapter(session as never, 0, () => true);
  try {
    await checking.promise;
    foreground.setForeground(false);
    version.resolve('v1');
    await setImmediate();
    assert.deepEqual(dispatches, []);
    foreground.setForeground(true);
    await started.promise;
    foreground.setForeground(false);
    await core.requestExact('cache.chapter.materialization.report', { ...identity, contentKind: 'manga' });
    assert.deepEqual(dispatches, ['cache.book.prefetch', 'cache.chapter.materialization.report']);
    complete.resolve();
    await prepared;
  } finally {
    version.resolve('v1');
    complete.resolve();
    foreground.setForeground(true);
    await Promise.allSettled([prepared]);
    unbind();
    scheduler.close();
    core.dispose();
  }
});

// The CLI's NDJSON loop cannot take a cancellation command while waiting for
// its current host continuation. Stop the fixture process at the actual Core
// host request, then reopen the same SQLite library to exercise its receipt.
async function stopCoreAtPrefetchHostRequest(t: TestContext, cliPath: string, directory: string, params: Payload,
  suspend: (url: string) => void): Promise<void> {
  const child = spawn(cliPath, ['--session-ndjson', '--config-json', JSON.stringify({ dataDirectory: directory })],
    { stdio: ['pipe', 'pipe', 'ignore'] });
  const exited = once(child, 'exit');
  const kill = () => { child.kill('SIGKILL'); };
  t.signal.addEventListener('abort', kill, { once: true });
  const lines = createInterface({ input: child.stdout });
  const feed = lines[Symbol.asyncIterator]();
  const send = (requestId: number, method: string, input: Payload) => {
    child.stdin.write(JSON.stringify({ protocolVersion: 1, requestId, method, params: input }) + '\n');
  };
  try {
    send(1, 'runtime.setHostCapabilities', { capabilities: ['http.execute'], platform: 'host-test' });
    const configured = await feed.next();
    assert.equal(configured.done, false);
    assert.equal(JSON.parse(configured.value).type, 'result');
    send(2, 'cache.book.prefetch', params);
    for (;;) {
      const line = await feed.next();
      assert.equal(line.done, false, 'Core exited before its prefetch reached a host request');
      const event = JSON.parse(line.value);
      if (event.type === 'update') continue;
      assert.equal(event.type, 'host.request', JSON.stringify(event));
      suspend(event.params.url);
      break;
    }
  } finally {
    kill();
    await exited;
    lines.close();
    t.signal.removeEventListener('abort', kill);
  }
}

function sourceControls(getCli: () => Awaited<ReturnType<typeof createRealCoreCliRuntime>>) {
  const { sourceId } = book;
  const sourceVersion = async () => {
    const { data } = await getCli().request('source.list', { sourceId, includeBookSource: false });
    const [source] = data.sources as Array<{ sourceId: string; sourceVersion: string }>;
    assert.equal(source.sourceId, sourceId);
    assert.ok(source.sourceVersion);
    return source.sourceVersion;
  };
  let sequence = 0;
  const setEnabled = async (enabled: boolean) => {
    const expectedSourceVersion = await sourceVersion();
    const { data } = await getCli().request('rules.mutation.apply', {
      operationId: `42345678-1234-4234-8123-123456789abc/${++sequence}`, sequence,
      mutation: { method: 'source.update', params: { sourceId, enabled, expectedSourceVersion } },
    });
    assert.equal(data.outcome, 'applied');
  };
  return { sourceVersion, setEnabled };
}

for (const scenario of ['explicit', 'omitted', 'cancel', 'partial cancel', 'batched', 'cached tail', 'delete tail', 'delete book', 'failed', 'exhausted'] as const) {
  const name = scenario === 'cancel' ? 'honors an explicit cancellation while disabled' :
    scenario === 'exhausted' ? 'settles an exhausted failure after the remaining chapter is cancelled' :
    scenario === 'failed' ? 'defers an unpublished failure until Core can resolve the original plan' :
    scenario === 'batched' ? 'retains the plan after partial pause and settles after the last cancellation while disabled' :
    scenario === 'delete book' ? 'settles a whole book deletion without opening the removed catalog' :
    scenario === 'delete tail' ? 'keeps the remaining chapter after deletion and a second cold start' :
    scenario === 'cached tail' ? 'finishes an already leased chapter after a partial pause while disabled' :
    scenario === 'partial cancel' ? 'preserves the other chapter after partial cancel while disabled' :
    `retains a disabled plan and honors Core replay eligibility with enabled ${scenario}`;
  test(`real Core shelf recovery ${name}`, { timeout: 20000 }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'reader-shelf-prefetch-'));
    const calls: Array<{ method: string; params: Payload }> = [];
    let unavailable = false;
    const open = () => createRealCoreCliRuntime({ dataDirectory: directory, freshStorageFormat: 'library50',
      beforeDispatch(method, params) {
        calls.push({ method, params });
        if (unavailable && method === 'source.list') throw new Error('source list transport unavailable');
        if ((scenario === 'partial cancel' || scenario === 'delete tail') && method === 'cache.book.prefetch' && params.bookId === book.bookId) {
          // Dispatch this exact wire through the HTTP-capable session below.
          throw new CommonNotDispatchedError(method);
        }
      },
    });
    let cli = await open();
    t.after(async () => { await cli.close(); await rm(directory, { recursive: true, force: true }); });
    const { sourceId, bookId, title, author } = book;
    const key = { sourceId, bookId };
    const { sourceVersion, setEnabled } = sourceControls(() => cli);
    await importDownloadSource(cli, sourceId);
    if (scenario !== 'omitted') await setEnabled(true);
    const originalVersion = await sourceVersion();
    const hasFailure = scenario === 'failed' || scenario === 'exhausted';
    if (hasFailure) {
      // An empty inline body fails without HTTP. The CLI stops at chapter 1
      // before the range is committed. Core alone decides if 0 can retry.
      const bookUrl = `https://example.test/${bookId}`;
      const empty = `data:text/html,${encodeURIComponent('<article></article>')}`;
      await cli.request('book.detail', { sourceId, book: { bookId, title, author }, bookUrl, detailResponse: '<main>Book</main>' });
      const { data } = await cli.request('book.toc', { ...key, tocUrl: bookUrl,
        tocResponse: `<ol><li><a href="${empty}">Empty</a></li><li><a href="${downloadChapterUrl(bookId, 1)}">Next</a></li></ol>` });
      assert.equal(data.catalogInstalled, true);
      if (scenario === 'exhausted') {
        const fail = () => cli.request('cache.book.prefetch', { ...key, chapterRange: [0, 1], requestedAt: Date.now() });
        await fail();
        const status = await cli.request('cache.book.status', { ...key, includeChapterStates: true });
        const [{ attempts, maxAttempts }] = status.data.chapters as Array<{ attempts: number; maxAttempts: number }>;
        assert.ok(attempts > 0 && attempts < maxAttempts);
        for (let attempt = attempts + 1; attempt < maxAttempts; attempt++) await fail();
      }
    } else await installDownloadCatalog(cli, book, 2);
    if (scenario === 'explicit' || scenario === 'cached tail' || scenario === 'delete tail' || scenario === 'delete book') await cacheDownloadChapter(cli, book, 1, 'Readable offline');
    await cli.request('bookshelf.add', { ...key, title, author });
    const requestedAt = Date.now();
    const hex = requestedAt.toString(16).padStart(12, '0');
    const operationId = `${hex.slice(0, 8)}-${hex.slice(8)}-7d1b-8123-123456789abc/1`;
    const params = { ...key, chapterRange: [0, 2], priority: 0, requestedAt, progressEvents: true, operationId, sequence: 1 };
    const queryExact = async () => (await cli.request(query, {
      ...key, action: 'prefetch', operationId, expected: { action: 'prefetch', params },
    })).data;
    const states = async () => {
      const { data } = await cli.request('cache.book.status', { ...key, includeChapterStates: true });
      return (data.chapters as Array<{ state: string }>).map(chapter => chapter.state);
    };
    await cli.close();
    await stopCoreAtPrefetchHostRequest(t, cli.cliPath, directory, params, () => {});
    cli = await open();
    const before = await queryExact();
    assert.equal((before.receipt as Payload).phase, 'pending');
    assert.equal(before.canResumeOriginal, true);
    await setEnabled(false);
    await cli.close();
    cli = await open();
    const disabled = await queryExact();
    assert.deepEqual(disabled, { ...before, canResumeOriginal: false });
    const offline = { ...book, bookId: 'other', title: 'Other Book' };
    await installDownloadCatalog(cli, offline, 1);
    await cacheDownloadChapter(cli, offline, 0, 'Other cached chapter');
    await cli.request('bookshelf.add', { sourceId, bookId: offline.bookId, title: offline.title, author });
    const offlineOperation = { ...params, bookId: offline.bookId, chapterRange: [0, 1],
      operationId: '52345678-1234-4234-8123-123456789abc/1' };
    await cli.request('cache.book.prefetch', offlineOperation);
    const offlinePhase = async () => ((await cli.request(query, { sourceId, bookId: offline.bookId, action: 'prefetch',
      operationId: offlineOperation.operationId })).data.receipt as Payload).phase;
    assert.equal(await offlinePhase(), 'committed');
    const ports = createDownloadRuntimePortFixture(cli);
    const gateway = new ReaderCoreGateway({ ...ports, bookAcquisitions: () => ports } as never);
    const coordinator = new SharedDownloadCoordinator(ports, () => true,
      (current, background) => gateway.loadDownloadShelf(current, background));
    try {
      const checkRetained = async (action: 'restore' | 'reconcileReceipts',
        first = hasFailure ? 'failed' : 'inProgress', second = 'inProgress') => {
        calls.length = 0;
        await coordinator[action]();
        assert.ok(calls.some(call => call.method === query && call.params.operationId === operationId));
        const writes = [settle, 'cache.book.prefetch', 'cache.chapter.materialization.report', 'chapter.content'];
        assert.deepEqual(calls.filter(call => call.params.bookId === bookId && writes.includes(call.method)), []);
        assert.notEqual(coordinator.snapshot().error, '');
        assert.notEqual(coordinator.job(sourceId, bookId)?.status, 'completed');
        assert.deepEqual(await queryExact(), disabled);
        assert.deepEqual(await states(), [first, second]);
      };
      await checkRetained('restore');
      assert.equal(await offlinePhase(), 'settled');
      await checkRetained('reconcileReceipts');
      const [target] = (await gateway.loadDownloadShelf(() => true, false)).filter(row => row.bookId === bookId);
      if (hasFailure) {
        const status = await cli.request('cache.book.status', { ...key, includeChapterStates: true });
        const [failed] = status.data.chapters as Array<{ state: string; attempts: number; maxAttempts: number }>;
        assert.equal(failed.state, 'failed');
        if (scenario === 'exhausted') {
          assert.equal(failed.attempts, failed.maxAttempts);
          await coordinator.operate('cancel', { book: target, chapterIndexes: [1] });
          assert.equal(calls.some(call => call.method === 'cache.book.prefetch'), false);
          assert.equal(((await queryExact()).receipt as Payload).phase, 'settled');
          assert.deepEqual(await states(), ['failed', 'cancelled']);
          return;
        }
        assert.ok(failed.attempts > 0 && failed.attempts < failed.maxAttempts);
        await coordinator.operate('pause', { book: target, chapterIndexes: [1] });
        assert.deepEqual(await queryExact(), disabled);
        await checkRetained('reconcileReceipts', 'failed', 'paused');
        await setEnabled(true);
        assert.deepEqual(await queryExact(), before);
        const restored = await cli.request('cache.book.status', { ...key, includeChapterStates: true });
        assert.equal((restored.data.chapters as Payload[])[0].attempts, failed.attempts);
        calls.length = 0;
        await coordinator.reconcileReceipts();
        assert.deepEqual(calls.filter(call => call.method === 'cache.book.prefetch').map(call => call.params), [params]);
        assert.equal(((await queryExact()).receipt as Payload).phase, 'settled');
        assert.deepEqual(await states(), ['failed', 'paused']);
        const final = await cli.request('cache.book.status', { ...key, includeChapterStates: true });
        assert.deepEqual(final.data.chapters, restored.data.chapters);
        assert.equal(coordinator.snapshot().error, '');
        return;
      }
      if (scenario === 'delete book') {
        calls.length = 0;
        await coordinator.operate('delete', { book: target });
        assert.equal(((await queryExact()).receipt as Payload).phase, 'settled');
        assert.deepEqual(await states(), []);
        await setEnabled(true);
        await coordinator.reconcileReceipts();
        assert.equal(calls.some(call => call.method === 'cache.book.prefetch' || call.method === 'chapter.content'), false);
        assert.deepEqual(await states(), []);
        assert.equal(coordinator.snapshot().error, '');
        return;
      }
      if (scenario === 'delete tail') {
        calls.length = 0;
        await coordinator.operate('delete', { book: target, chapterIndexes: [1],
          expectedChapters: [{ chapterIndex: 1, chapterId: downloadChapterUrl(bookId, 1) }] });
        await coordinator.close();
        await cli.close();
        cli = await open();
        assert.deepEqual(await queryExact(), disabled);
        assert.deepEqual(await states(), ['inProgress', 'missing']);
        const coldPorts = createDownloadRuntimePortFixture(cli);
        const coldGateway = new ReaderCoreGateway({ ...coldPorts, bookAcquisitions: () => coldPorts } as never);
        const cold = new SharedDownloadCoordinator(coldPorts, () => true,
          (current, background) => coldGateway.loadDownloadShelf(current, background));
        try {
          await cold.restore();
          await cold.reconcileReceipts();
          assert.equal(calls.some(call => call.method === settle && call.params.action === 'prefetch'), false);
          assert.equal(calls.some(call => call.method === 'cache.book.prefetch' || call.method === 'chapter.content'), false);
          await setEnabled(true);
          assert.deepEqual(await queryExact(), before);
          await cold.reconcileReceipts();
          const replays = calls.filter(call => call.method === 'cache.book.prefetch').map(call => call.params);
          assert.deepEqual(replays, [params]);
          await cli.close();
          await stopCoreAtPrefetchHostRequest(t, cli.cliPath, directory, replays[0],
            url => assert.equal(url, downloadChapterUrl(bookId, 0)));
        } finally { await cold.close(); }
        return;
      }
      if (scenario === 'cached tail') {
        calls.length = 0;
        await coordinator.operate('pause', { book: target, chapterIndexes: [0] });
        assert.equal(calls.some(call => call.method === 'cache.book.prefetch'), false);
        const leases = ((before.receipt as Payload).data as Payload).materializations as Payload[];
        assert.deepEqual(calls.filter(call => call.method === 'cache.chapter.materialization.report').map(call => call.params.token),
          [leases[0].token]);
        assert.equal(((await queryExact()).receipt as Payload).phase, 'settled');
        assert.deepEqual(await states(), ['paused', 'completed']);
        return;
      }
      if (scenario === 'partial cancel' || scenario === 'batched') {
        const first = scenario === 'batched' ? 'paused' : 'cancelled';
        calls.length = 0;
        await coordinator.operate(scenario === 'batched' ? 'pause' : 'cancel', { book: target, chapterIndexes: [0] });
        assert.equal(calls.some(call => call.method === settle && call.params.action === 'prefetch'), false);
        assert.deepEqual(await queryExact(), disabled);
        assert.deepEqual(await states(), [first, 'inProgress']);
        await checkRetained('reconcileReceipts', first);
        if (scenario === 'batched') {
          await coordinator.operate('cancel', { book: target, chapterIndexes: [1] });
          assert.equal(calls.some(call => call.method === 'cache.book.prefetch'), false);
          assert.equal(((await queryExact()).receipt as Payload).phase, 'settled');
          assert.deepEqual(await states(), ['paused', 'cancelled']);
          return;
        }
        await setEnabled(true);
        assert.deepEqual(await queryExact(), before);
        calls.length = 0;
        await coordinator.reconcileReceipts();
        const replays = calls.filter(call => call.method === 'cache.book.prefetch').map(call => call.params);
        assert.deepEqual(replays, [params]);
        await cli.close();
        await stopCoreAtPrefetchHostRequest(t, cli.cliPath, directory, replays[0], url => {
          assert.equal(url, downloadChapterUrl(bookId, 1));
        });
        return;
      }
      if (scenario === 'cancel') {
        await coordinator.operate('cancel', { book: target, chapterIndexes: [0, 1] });
        assert.equal(calls.some(call => call.method === 'cache.book.prefetch'), false);
        assert.equal(((await queryExact()).receipt as Payload).phase, 'settled');
        assert.deepEqual(await states(), ['cancelled', 'cancelled']);
        return;
      }
      await setEnabled(true);
      if (scenario === 'omitted') {
        // Writing true does not restore a source whose enabled key was absent.
        assert.notEqual(await sourceVersion(), originalVersion);
        assert.deepEqual(await queryExact(), disabled);
        unavailable = true;
        await checkRetained('reconcileReceipts');
        unavailable = false;
        calls.length = 0;
        await coordinator.reconcileReceipts();
        assert.equal(calls.some(call => call.method === 'cache.book.prefetch'), false);
        assert.equal(((await queryExact()).receipt as Payload).phase, 'settled');
        assert.deepEqual(await states(), ['queued', 'queued']);
        return;
      }
      assert.equal(await sourceVersion(), originalVersion);
      assert.deepEqual(await queryExact(), before);
      // The CLI has no HTTP responder. Pause the network chapter and finish
      // the cached chapter with the lease from the interrupted operation.
      const control = new DownloadCore(ports);
      try { await control.control(book, 0, 'pause'); } finally { control.dispose(); }
      assert.equal((await queryExact()).canResumeOriginal, true);
      calls.length = 0;
      await coordinator.reconcileReceipts();
      assert.deepEqual(calls.filter(call => call.method === 'cache.book.prefetch').map(call => call.params), [params]);
      const leases = ((before.receipt as Payload).data as Payload).materializations as Payload[];
      assert.deepEqual(calls.filter(call => call.method === 'cache.chapter.materialization.report').map(call => call.params.token),
        [leases[0].token]);
      assert.equal(coordinator.snapshot().error, '');
      assert.equal(((await queryExact()).receipt as Payload).phase, 'settled');
      assert.deepEqual(await states(), ['paused', 'completed']);
    } finally { await coordinator.close(); }
  });
}

const withdrawalScenarios: Array<{
  action: 'pause' | 'cancel' | 'delete';
  full: boolean;
  foregroundWithdrawal?: boolean;
  receiptIo?: boolean;
  hasTail?: boolean;
  cold?: boolean;
  waiting?: 'submit' | 'submitBook' | 'resume';
  sourceAfterDelete?: 'original' | 'changed' | 'before delete' | 'after clear' | 'after query';
  liveOwner?: boolean;
  lostSettlement?: boolean;
  interruptedPause?: boolean;
  clearFailure?: boolean;
}> = [
  { action: 'pause', full: false }, { action: 'cancel', full: false }, { action: 'delete', full: false },
  { action: 'pause', full: true }, { action: 'delete', full: true }, { action: 'cancel', full: true },
  { action: 'delete', full: false, sourceAfterDelete: 'original' },
  { action: 'delete', full: false, sourceAfterDelete: 'changed' },
  { action: 'delete', full: false, sourceAfterDelete: 'before delete' },
  { action: 'delete', full: false, sourceAfterDelete: 'after clear' },
  { action: 'delete', full: false, sourceAfterDelete: 'before delete', lostSettlement: true },
  { action: 'delete', full: false, sourceAfterDelete: 'after query' },
  { action: 'delete', full: false, liveOwner: true },
  { action: 'cancel', full: true, foregroundWithdrawal: true },
  { action: 'cancel', full: true, foregroundWithdrawal: true, receiptIo: true },
  { action: 'cancel', full: true, foregroundWithdrawal: true, receiptIo: true, hasTail: true },
  { action: 'pause', full: true, cold: true },
  { action: 'cancel', full: true, cold: true },
  { action: 'delete', full: false, cold: true },
  { action: 'delete', full: false, cold: true, clearFailure: true },
  { action: 'pause', full: true, cold: true, waiting: 'resume' },
  { action: 'pause', full: true, cold: true, waiting: 'submit' },
  { action: 'pause', full: true, cold: true, waiting: 'submit', interruptedPause: true },
  { action: 'cancel', full: true, cold: true, waiting: 'submitBook' },
  { action: 'delete', full: true, cold: true, waiting: 'submitBook' },
  { action: 'delete', full: true, cold: true, clearFailure: true },
  { action: 'delete', full: true, foregroundWithdrawal: true, hasTail: true, clearFailure: true },
];
for (const scenario of withdrawalScenarios) {
  const suffix = scenario.receiptIo ? ' with a transient receipt read error' : scenario.foregroundWithdrawal ? ' in foreground' : '';
  const name = scenario.liveOwner ? 'suspended delete resumes the original after a simulated live owner releases it' :
    scenario.lostSettlement ? 'real Core suspended delete never resubmits after a lost settlement reply' :
    scenario.sourceAfterDelete ? `real Core suspended delete waits for the ${scenario.sourceAfterDelete} source verdict` :
    scenario.interruptedPause ? 'real Core cold pause preserves its confirmed prefix when a later chapter fails' :
    scenario.waiting ? `real Core cold ${scenario.action} supersedes a waiting ${scenario.waiting} only for selected chapters` :
    scenario.cold && !scenario.full ? `real Core cold partial delete${scenario.clearFailure ? ' failure' : ''} continues the remaining queued chapters` :
    scenario.cold ? `real Core cold ${scenario.action} recovers the untracked prefetch receipt` :
    scenario.hasTail ? `real Core chapter 64 completes after ${scenario.clearFailure ? 'a failed delete' : 'a receipt read EIO'} withdrawing chapters 0–63` :
      `real Core receipt settles after suspension and ${scenario.full ? 'full' : 'partial'} ${scenario.action}${suffix}`;
  test(name,
    { timeout: 15000 }, async t => {
    const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
    const directory = await mkdtemp(join(tmpdir(), 'reader-r6-durable-range-'));
    let cli = await createRealCoreCliRuntime({ dataDirectory: directory,
      freshStorageFormat: scenario.sourceAfterDelete ? 'library50' : undefined });
    t.after(async () => { await cli.close(); await rm(directory, { recursive: true, force: true }); });
    await importDownloadSource(cli, book.sourceId);
    const { setEnabled } = sourceControls(() => cli);
    const restoreDuringRecovery = scenario.sourceAfterDelete === 'after query';
    if (scenario.sourceAfterDelete === 'original' || restoreDuringRecovery) await setEnabled(true);
    const rangeEnd = scenario.hasTail ? 64 : 4;
    const waitingTail = scenario.waiting === 'submitBook';
    const registry = registryFor(() => cli, scenario.sourceAfterDelete !== undefined);
    const session = { ...textSession(book, rangeEnd + Number(scenario.hasTail === true || waitingTail)),
      sourceVersion: await registry.currentSourceVersion(book.sourceId) };
    const waitingRead = Promise.withResolvers<void>();
    const resumed: number[] = [];
    let interruptPause = scenario.interruptedPause;
    const chapterUrls = session.entries.map(({ url, index }) => index === 0 ? url :
      `data:text/html,${encodeURIComponent(`<article>Chapter ${index}</article>`)}`);
    await cli.request('book.detail', { sourceId: book.sourceId, bookUrl: session.detailUrl, detailResponse: '<main>Details</main>',
      book: { bookId: book.bookId, title: book.title, author: book.author } });
    const tocResponse = '<ol>' + chapterUrls.map((url, index) =>
      `<li><a href="${url}">Chapter ${index}</a></li>`).join('') + '</ol>';
    const toc = await cli.request('book.toc', { sourceId: book.sourceId, bookId: book.bookId, tocUrl: session.detailUrl, tocResponse });
    assert.equal(toc.data.catalogInstalled, true);
    let targetBook = book;
    if (scenario.sourceAfterDelete || waitingTail) {
      await cli.request('bookshelf.add', { sourceId: book.sourceId, bookId: book.bookId,
        title: book.title, author: book.author });
      const stored = (await cli.request('bookshelf.get', { sourceId: book.sourceId, bookId: book.bookId })).data.book as typeof book | null;
      assert.ok(stored !== null);
      targetBook = { ...book, addedAt: stored.addedAt };
    }
    session.entries.forEach((entry, index) => { entry.url = chapterUrls[index]; });

    const ranges: Payload[] = [];
    const successfulSettles: string[] = [];
    const replayEntered = Promise.withResolvers<void>();
    const releaseReplay = Promise.withResolvers<void>();
    let heldReplay = false;
    let failReceiptRead = false;
    const receiptIo = Object.assign(new Error('transient receipt read EIO'), { code: 'EIO' });
    const clearIo = Object.assign(new Error('chapter clear EIO'), { code: 'EIO' });
    let clearAttempts = 0;
    let afterClear = false;
    let liveOwner = false;
    const ownerBusy = Object.assign(new Error('original download operation still has a live owner'), { code: 'BUSY' });
    const runtime = createDownloadRuntimePortFixture({
      bookAcquisitions: () => registry,
      getUIAbilityContext: () => ({ filesDir: directory }),
      supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
      async request(method: string, params: Payload = {}, options?: { shouldCancel?: () => boolean; onUpdate?: (e: ReaderCoreUpdateEvent) => void }) {
        if (interruptPause && method === query && params.action === 'pause' && params.chapterIndex === 2) {
          interruptPause = false;
          throw receiptIo;
        }
        if (method === query && params.action === 'prefetch' && params.operationId === undefined && failReceiptRead) {
          failReceiptRead = false;
          throw receiptIo;
        }
        if (method === 'cache.book.prefetch') {
          if (scenario.foregroundWithdrawal && ranges.length === 1 && !heldReplay) {
            heldReplay = true;
            replayEntered.resolve();
            await releaseReplay.promise;
            assert.equal(options?.shouldCancel?.(), true);
            throw new CommonNotDispatchedError(method);
          }
          ranges.push(structuredClone(params));
          if (ranges.length === 1) {
            await cli.close();
            await stopCoreAtPrefetchHostRequest(t, cli.cliPath, directory, params, () => {
              foreground.setForeground(false);
              assert.equal(options?.shouldCancel?.(), true);
            });
            cli = await createRealCoreCliRuntime({ dataDirectory: directory });
            throw new Error('Reader-Core request cancelled by caller: 2');
          }
        }
        if (liveOwner && method === settle && params.action === 'prefetch') {
          liveOwner = false;
          throw ownerBusy;
        }
        const result = await cli.request(method, params, options);
        if (method === 'cache.clear') {
          afterClear = true;
          if (scenario.sourceAfterDelete === 'after clear') await setEnabled(true);
        }
        if (afterClear && method === query && params.action === 'prefetch' && params.expected) {
          afterClear = false;
          if (restoreDuringRecovery) {
            assert.equal(result.data.canResumeOriginal, false);
            await setEnabled(true);
          } else if (scenario.liveOwner) {
            // Model the two process-local owner checks only. The durable
            // query, control, subsequent replay and reports all use Core.
            assert.equal(result.data.canResumeOriginal, true);
            liveOwner = true;
            return { ...result, data: { ...result.data, canResumeOriginal: false } };
          }
        }
        if (method === query && params.action === 'prefetch' && params.expected && result.data.canResumeOriginal)
          waitingRead.resolve();
        if (method === 'cache.download.resume') resumed.push(Number(params.chapterIndex));
        if (method === 'cache.download.cancel' && params.chapterIndex === rangeEnd - 1) {
          if (scenario.receiptIo) failReceiptRead = true;
          releaseReplay.resolve();
        }
        if (method === 'cache.book.prefetch' && scenario.full && (params.chapterRange as number[])[0] === 0) {
          assert.deepEqual(result.data.materializations, []);
          assert.equal(result.data.prefetchedCount, 0);
        }
        if (method === settle && params.action === 'prefetch') {
          successfulSettles.push(String(params.operationId));
          if (scenario.lostSettlement) throw receiptIo;
        }
        return result;
      },
    }, scenario.clearFailure ? { imageResources: { storage: {
      async captureClearFiles() { clearAttempts++; throw clearIo; },
      async clearChapter() { assert.fail('failed capture must stop the clear'); },
    } } } : undefined);
    const foreground = readerForegroundWork(runtime);
    let coordinator = new SharedDownloadCoordinator(runtime, () => true);
    const suspended = Promise.withResolvers<void>();
    const terminal = Promise.withResolvers<void>();
    let sawDownloading = false;
    const detach = coordinator.subscribe(snapshot => {
      const job = snapshot.jobs[0];
      sawDownloading ||= job?.status === 'downloading';
      if (sawDownloading && job?.status === 'queued' && !foreground.isForeground()) suspended.resolve();
      if (foreground.isForeground() && (job?.status === 'completed' || job?.status === 'failed' ||
        job?.status === 'paused' && job.completedChapters === 3)) terminal.resolve();
    });
    try {
      await coordinator.submit(session as never, waitingTail ? [0, 1, 2, 3] : undefined);
      await suspended.promise;
      const first = ranges[0];
      assert.deepEqual(first.chapterRange, [0, rangeEnd]);
      const receipt = async () => (await cli.request(query, { sourceId: book.sourceId, bookId: book.bookId, action: 'prefetch',
        operationId: first.operationId, expected: { action: 'prefetch', params: first } })).data;
      assert.equal((await receipt()).canResumeOriginal, true);
      if (scenario.sourceAfterDelete) await setEnabled(false);
      if (scenario.sourceAfterDelete === 'before delete') await setEnabled(true);
      if (scenario.cold) {
        await coordinator.close();
        coordinator = new SharedDownloadCoordinator(runtime, () => true);
        assert.equal(coordinator.job(book.sourceId, book.bookId), undefined);
      }
      const prior = scenario.waiting === 'submitBook' ? coordinator.submitBook(targetBook, [1, 4]) :
        scenario.waiting === 'submit' ? coordinator.submit(session as never, [1]) :
          scenario.waiting === 'resume' ? coordinator.operate('resume', { book: targetBook, chapterIndexes: [1] }) : undefined;
      const admission = prior === undefined ? undefined : Promise.allSettled([prior]);
      if (admission !== undefined) await waitingRead.promise;
      const indexes = scenario.full ? Array.from({ length: rangeEnd }, (_, index) => index) : [0];
      if (scenario.foregroundWithdrawal) {
        foreground.setForeground(true);
        await replayEntered.promise;
      }
      const wholeBook = scenario.full && scenario.action === 'delete' && !scenario.clearFailure && !waitingTail;
      const control = coordinator.operate(scenario.action, { book: targetBook, chapterIndexes: wholeBook ? undefined : indexes });
      if (scenario.liveOwner || restoreDuringRecovery) {
        await assert.rejects(control, (error: unknown) => scenario.liveOwner ? error === ownerBusy :
          error instanceof ReaderCoreRequestError && error.event.error.code === 'BUSY');
        const stillPending = await receipt();
        assert.equal((stillPending.receipt as Payload).phase, 'pending');
        assert.equal(stillPending.canResumeOriginal, true);
        assert.deepEqual(successfulSettles, []);
        assert.equal(coordinator.job(book.sourceId, book.bookId)?.status, 'queued');
        await coordinator.reconcileReceipts();
      } else if (scenario.lostSettlement) {
        await assert.rejects(control, (error: unknown) => error === receiptIo);
        assert.deepEqual(successfulSettles, [first.operationId]);
      } else if (scenario.interruptedPause) {
        await assert.rejects(control, (error: unknown) => error === receiptIo);
        await coordinator.operate('pause', { book: targetBook, chapterIndexes: [2, 3] });
      } else if (scenario.receiptIo) {
        await assert.rejects(control, (error: unknown) => error === receiptIo);
        assert.equal(coordinator.job(book.sourceId, book.bookId)?.status, scenario.hasTail ? 'queued' : 'cancelled');
        await setImmediate();
        assert.equal((await receipt()).canResumeOriginal, true);
        assert.equal(ranges.length, 1, 'the failed control leaves the exact replay to reconciliation');
        await coordinator.reconcileReceipts();
      } else if (scenario.clearFailure) {
        await assert.rejects(control, (error: unknown) => error === clearIo);
        assert.equal(clearAttempts, 1);
      } else {
        await control;
      }
      if (scenario.sourceAfterDelete === 'original' || scenario.sourceAfterDelete === 'changed') {
        await coordinator.reconcileReceipts();
        const disabled = await receipt();
        assert.equal((disabled.receipt as Payload).phase, 'pending');
        assert.equal(disabled.canResumeOriginal, false);
        assert.deepEqual(ranges, [first]);
        await setEnabled(true);
        assert.equal((await receipt()).canResumeOriginal, scenario.sourceAfterDelete === 'original');
        await coordinator.reconcileReceipts();
      }
      if (scenario.sourceAfterDelete && scenario.sourceAfterDelete !== 'original' && !restoreDuringRecovery) {
        foreground.setForeground(true);
        await coordinator.reconcileReceipts();
        await terminal.promise;
        assert.deepEqual(ranges, [first], 'a stale suspended selection must not be admitted as a new download');
        assert.equal(((await receipt()).receipt as Payload).phase, 'settled');
        assert.equal(coordinator.job(book.sourceId, book.bookId)?.status, 'failed');
        assert.equal(coordinator.job(book.sourceId, book.bookId)?.processedChapters, 3);
        assert.equal(coordinator.job(book.sourceId, book.bookId)?.completedChapters, 0);
        if (scenario.sourceAfterDelete === 'changed') {
          // Republish the same chapter identities for the new source before
          // explicitly asking to retry just one of the failed chapters.
          const updated = await cli.request('book.toc', { sourceId: book.sourceId, bookId: book.bookId,
            tocUrl: session.detailUrl, tocResponse });
          assert.equal(updated.data.catalogInstalled, true);
          const retried = Promise.withResolvers<void>();
          const stop = coordinator.subscribe(({ jobs }) => {
            if (ranges.length > 1 && (jobs[0]?.status === 'failed' || jobs[0]?.status === 'completed')) retried.resolve();
          });
          try {
            await coordinator.operate('resume', { book: targetBook, chapterIndexes: [1] });
            await retried.promise;
          } finally { stop(); }
          assert.deepEqual(ranges.map(params => params.chapterRange), [[0, 4], [1, 2]]);
          assert.equal(coordinator.job(book.sourceId, book.bookId)?.completedChapters, 1);
        }
        return;
      }
      const controlled = await receipt();
      if (scenario.foregroundWithdrawal) {
        assert.equal((controlled.receipt as Payload).phase, 'settled');
      } else {
        assert.equal(ranges.length, 1, 'controls must not replay while in background');
        if (scenario.action === 'delete' && scenario.full && !scenario.clearFailure) assert.equal((controlled.receipt as Payload).phase, 'settled');
        else assert.equal(controlled.canResumeOriginal, true, 'Core control lineage keeps the original resumable');
      }
      if (!scenario.foregroundWithdrawal) foreground.setForeground(true);
      if (admission !== undefined) {
        const [outcome] = await admission;
        assert.deepEqual(resumed, [], 'an earlier admission must not undo the later pause');
        if (waitingTail) {
          assert.equal(outcome.status, 'fulfilled');
          assert.deepEqual(coordinator.job(book.sourceId, book.bookId)?.requestedIndexes, [4]);
        } else {
          assert.equal(outcome.status, 'rejected');
          assert.ok(outcome.reason instanceof SharedDownloadAdmissionError);
          assert.equal(coordinator.job(book.sourceId, book.bookId), undefined);
        }
      }
      if (waitingTail || (scenario.cold && !scenario.full)) {
        const settled = Promise.withResolvers<void>();
        const check = () => {
          const state = coordinator.job(book.sourceId, book.bookId)?.status;
          if (state === 'completed' || state === 'failed') settled.resolve();
        };
        const unsubscribe = coordinator.subscribe(check);
        try { check(); await settled.promise; } finally { unsubscribe(); }
      } else if (!scenario.full || scenario.hasTail) await terminal.promise;
      else if (!wholeBook) {
        for (let attempt = 0; attempt < 100 && !successfulSettles.includes(String(first.operationId)); attempt++)
          await new Promise<void>(resolve => setTimeout(resolve, 10));
      }
      if (wholeBook) assert.deepEqual(successfulSettles, [], 'Core settled the cancelled range inside the book clear');
      else assert.ok(successfulSettles.includes(String(first.operationId)), 'the exact suspended receipt must be settled');
      const settledReceipt = await receipt();
      assert.equal(settledReceipt.canResumeOriginal, false);
      assert.equal((settledReceipt.receipt as Payload).phase, 'settled');
      const status = await cli.request('cache.book.status', { sourceId: book.sourceId, bookId: book.bookId });
      const rows = status.data.chapters as Array<{ state?: string }>;
      if (waitingTail) {
        assert.equal(coordinator.job(book.sourceId, book.bookId)?.status, 'completed');
        assert.deepEqual(rows.map(row => row.state), [...Array(4).fill(scenario.action === 'delete' ? 'missing' : 'cancelled'), 'completed']);
        assert.deepEqual(ranges.map(params => params.chapterRange), scenario.action === 'delete' ?
          [[0, 4], [4, 5]] : [[0, 4], [0, 4], [4, 5]]);
        if (scenario.action === 'cancel') assert.equal(ranges[1].operationId, first.operationId);
        return;
      }
      if (scenario.hasTail) {
        assert.equal(coordinator.job(book.sourceId, book.bookId)?.status, 'completed');
        assert.equal(coordinator.job(book.sourceId, book.bookId)?.completedChapters, 1);
        assert.deepEqual(rows.map(row => row.state), [...Array(rangeEnd).fill('cancelled'), 'completed']);
      } else if (scenario.full) {
        assert.deepEqual(rows.map(row => row.state), scenario.action === 'delete' && !scenario.clearFailure ? [] : Array(4).fill(
          scenario.action === 'pause' ? 'paused' : 'cancelled'));
      } else {
        assert.deepEqual(rows.slice(1).map(row => row.state), ['completed', 'completed', 'completed']);
        assert.equal(coordinator.job(book.sourceId, book.bookId)?.completedChapters, 3);
        assert.equal(rows[0].state, scenario.action === 'pause' ? 'paused' : scenario.action === 'cancel' || scenario.clearFailure ? 'cancelled' : 'missing');
      }
      if (scenario.cold && scenario.clearFailure) assert.equal(ranges[1].operationId, first.operationId);
      if (scenario.action === 'delete' && !scenario.full && !scenario.clearFailure) assert.deepEqual(ranges[1], first);
      assert.deepEqual(ranges.map(params => params.chapterRange), scenario.hasTail ? [[0, 64], [0, 64], [64, 65]] :
        scenario.action === 'delete' && scenario.full && !scenario.clearFailure ? [[0, 4]] : [[0, 4], [0, 4]]);
    } finally {
      releaseReplay.resolve();
      foreground.setForeground(true);
      detach();
      await coordinator.close();
    }
  });
}

test('an admission waiting for foreground releases its book lane for later startup batches', { timeout: 4000 }, async () => {
  const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const books = Array.from({ length: 5 }, (_, i) => ({ ...book, bookId: `book-${i}` }));
  const receiptRead = Promise.withResolvers<void>();
  const binding = { operationId: '00000000-0014-7d1b-8123-123456789abc/1', sequence: 1, payloadFingerprint: fingerprint };
  const settled: unknown[] = [];
  const runtime = createDownloadRuntimePortFixture({
    async request(method: string, params: Payload) {
      const first = params.bookId === books[0].bookId;
      const last = params.bookId === books[4].bookId;
      const phase = first ? 'pending' : 'committed';
      const receipt = { action: 'prefetch', binding, phase, data: { sourceId: book.sourceId, bookId: params.bookId,
        chapterRange: [0, 1], materializations: [] } };
      if (method === query) {
        if (first && params.expected !== undefined) receiptRead.resolve();
        return { data: { head: first || last ? binding : null, receipt: (first || last) && params.operationId ? receipt : null,
          canResumeOriginal: first && params.expected !== undefined } };
      }
      if (method === settle) {
        settled.push(params.bookId);
        return { data: { ...receipt, phase: 'settled' } };
      }
      throw new Error(`unexpected dispatch while backgrounded: ${method}`);
    },
  });
  const foreground = readerForegroundWork(runtime);
  const coordinator = new SharedDownloadCoordinator(runtime, () => true, async () => books);
  foreground.setForeground(false);
  const submitting = coordinator.submit(textSession(books[0], 1) as never);
  const cancelled = assert.rejects(submitting, /下载运行环境已关闭/);
  try {
    await receiptRead.promise;
    await coordinator.reconcileReceipts();
    assert.deepEqual(settled, [books[4].bookId]);
    assert.equal(foreground.isForeground(), false);
  } finally {
    await coordinator.close();
    await cancelled;
  }
});

for (const contentKind of ['text', 'manga'] as const) {
  test(`the real scheduler rechecks foreground after direct startup and before ${contentKind} send`, { timeout: 5000 }, async () => {
    const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
    const startEntered = Promise.withResolvers<void>();
    const startupReady = Promise.withResolvers<void>();
    const accepted = Promise.withResolvers<void>();
    const finishAccepted = Promise.withResolvers<void>();
    const binding = { operationId: '00000000-0014-7d1b-8123-123456789abc/1', sequence: 1, payloadFingerprint: fingerprint };
    const data = { sourceId: book.sourceId, bookId: book.bookId, chapterRange: [0, 1], materializations: [] };
    let phase = 'pending';
    let sends = 0;
    let materialized = 0;
    const corePort = {
      send(method: string) {
        assert.equal(method, 'cache.book.prefetch');
        sends++;
        return 71;
      },
      async waitForResult(_id: number, options: { shouldCancel?: () => boolean }) {
        accepted.resolve();
        await finishAccepted.promise;
        assert.equal(options.shouldCancel?.(), false);
        phase = 'committed';
        return { type: 'result', protocolVersion: 1, requestId: 71, data };
      },
      async request(method: string, params: Payload) {
        const receipt = { binding, phase, data, action: 'prefetch' };
        if (method === query) return { data: { head: binding, receipt: params.operationId ? receipt : null,
          canResumeOriginal: phase === 'pending' && params.expected !== undefined } };
        if (method === settle) { phase = 'settled'; return { data: { ...receipt, phase } }; }
        throw new Error(`unexpected method ${method}`);
      },
    };
    const direct = new ReaderRuntimeDirectExecutor({
      async start() { startEntered.resolve(); await startupReady.promise; },
      currentRuntime: () => corePort,
      isReady: () => true,
      readingEntryPreparations: () => ({ observeCoreChange: () => false }),
      mangaProbes: { beginRequest: () => undefined },
    } as never);
    const scheduler = new BookRequestScheduler((method, params, options) => method === 'cache.book.prefetch' ?
      direct.execute(method, params, options) : corePort.request(method, params) as never);
    const scheduled = (method: string, params: Payload, options = {}) =>
      scheduler.request(method, params as never, options, '', 'foreground');
    const runtime = createDownloadRuntimePortFixture({ request: scheduled, requestBook: scheduled });
    const foreground = readerForegroundWork(runtime);
    const observer = foreground.observe(() => scheduler.visibilityChanged());
    const core = new DownloadCore(runtime);
    const run = () => contentKind === 'text' ? core.recoverTextPrefetch(book, async () => { materialized++; }) :
      core.requestExact('cache.book.prefetch', { ...data, contentKind: 'manga' });
    const blocked = run();
    const rejection = contentKind === 'manga' ? assert.rejects(blocked, /was not dispatched/) : undefined;
    try {
      await startEntered.promise;
      foreground.setForeground(false);
      startupReady.resolve();
      if (rejection !== undefined) await rejection;
      else assert.equal(await blocked, false);
      assert.equal(sends, 0);
      foreground.setForeground(true);
      const next = run();
      await accepted.promise;
      foreground.setForeground(false);
      finishAccepted.resolve();
      assert.ok(await next);
      assert.equal(sends, 1);
      if (contentKind === 'text') {
        assert.equal(materialized, 1);
        assert.equal(phase, 'settled');
      }
    } finally {
      startupReady.resolve();
      finishAccepted.resolve();
      foreground.setForeground(true);
      await Promise.allSettled([blocked]);
      observer();
      core.dispose();
      scheduler.close();
    }
  });
}

test('receipt EIO after a foreground-triggered wire cancellation fails the job and propagates through the gateway', { timeout: 4000 }, async () => {
  const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const session = textSession(book, 4);
  const io = Object.assign(new Error('receipt read EIO'), { code: 'EIO' });
  let cancelled = false;
  const runtime = createDownloadRuntimePortFixture({
    async request(method: string, _params: Payload, options?: { shouldCancel?: () => boolean }) {
      if (method === query) {
        if (cancelled) throw io;
        return { data: { head: null, receipt: null, canResumeOriginal: false } };
      }
      if (method === 'cache.book.prefetch') {
        foreground.setForeground(false);
        cancelled = options?.shouldCancel?.() === true;
        throw new Error('Reader-Core request cancelled by caller: 1');
      }
      if (method === 'cache.book.status') return { data: { sourceId: book.sourceId, bookId: book.bookId,
        tocAvailable: true, chapters: [] } };
      throw new Error(`unexpected method ${method}`);
    },
  });
  const foreground = readerForegroundWork(runtime);
  const core = new DownloadCore(runtime);
  const offline = new ReadingOfflineGateway(runtime, undefined, true, (method, params, options) =>
    core.requestExact(method, params ?? {}, options));
  try {
    await assert.rejects(offline.prefetchTextRange(session as never, 0, 4, {
      isCurrent: () => true, suspendWire: () => !foreground.isForeground(), keepRange: () => true,
      wantsChapter: () => true, onProgress: () => {}, onBookChanged: () => {},
    }), error => error === io);
  } finally { core.dispose(); }
  assert.equal(cancelled, true);
  cancelled = false;
  foreground.setForeground(true);
  const coordinator = new SharedDownloadCoordinator(runtime, () => true);
  const settled = Promise.withResolvers<void>();
  const unsubscribe = coordinator.subscribe(snapshot => {
    if (!foreground.isForeground() && snapshot.jobs[0]?.status !== 'downloading') settled.resolve();
  });
  try {
    await coordinator.submit(session as never);
    await settled.promise;
    const job = coordinator.job(book.sourceId, book.bookId);
    assert.equal(job?.status, 'failed');
    assert.ok(job?.error);
  } finally { unsubscribe(); await coordinator.close(); }
});

for (const action of ['resume', 'cancel'] as const) {
  test(`manga download waits between pages and can ${action} without losing its lease outcome`, { timeout: 10000 }, async t => {
    const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
    const { applyMangaSnapshot, mangaManifest, mangaSourceVersion } = await import('../helpers/manga-core-fixture.ts');
    const reports: unknown[] = [], aborted: unknown[] = [];
    const cli = await openDownloadCore(t, {
      onResult(method, _params, event) {
        if (method === 'cache.chapter.materialization.report') reports.push(event.data.state);
        if (method === 'manga.cache.materialization.abort') aborted.push(event.data.aborted);
      },
    });
    const comic = { ...book, sourceId: 'comic', contentKind: 'manga' as const };
    const identity = { sourceId: comic.sourceId, bookId: comic.bookId };
    await importDownloadSource(cli, comic.sourceId, 2);
    await installDownloadCatalog(cli, comic, 1);
    const sourceVersion = await mangaSourceVersion(cli, comic.sourceId);
    const session = { ...textSession(book, 1), book: comic, identity, sourceVersion, contentKind: comic.contentKind };
    const chapter = { ...identity, chapterId: session.entries[0].url };
    const manifest = mangaManifest(chapter, 'comic-v1', sourceVersion, 2);
    await applyMangaSnapshot(cli, [manifest], [{ chapter, manifestVersion: manifest.manifestVersion }]);
    const [first, second] = manifest.pages.map(page => page.resourceRef);
    const pages: string[] = [];
    const firstSaved = Promise.withResolvers<void>(), finished = Promise.withResolvers<void>();
    let marked = false;
    const runtime = createDownloadRuntimePortFixture(cli, { imageResources: {
      async prefetchReadingImage(resource) {
        pages.push(resource.resourceRef!);
        if (pages.length === 1) {
          foreground.setForeground(false);
          firstSaved.resolve();
        }
      },
      async markOfflineImageChapterComplete(_chapter, resources) {
        assert.deepEqual(resources.map(item => item.resourceRef), [first, second]);
        marked = true;
      },
      isOfflineImageChapterComplete: async () => marked,
    } });
    const foreground = readerForegroundWork(runtime);
    const coordinator = new SharedDownloadCoordinator(runtime, () => true);
    const unsubscribe = coordinator.subscribe(({ jobs }) => {
      if (jobs[0]?.status === 'failed') firstSaved.reject(new Error(jobs[0].error));
      if (jobs[0]?.status === 'completed' || jobs[0]?.status === 'failed') finished.resolve();
    });
    try {
      await coordinator.submit(session as never, [0]);
      await firstSaved.promise;
      await setImmediate();
      assert.deepEqual(pages, [first], 'the second page must wait for foreground');
      assert.deepEqual(reports, []);
      if (action === 'cancel') {
        await coordinator.operate('cancel', { book: comic, chapterIndexes: [0] });
        assert.equal(coordinator.job(comic.sourceId, comic.bookId)?.status, 'cancelled');
        assert.deepEqual(aborted, [true]);
        foreground.setForeground(true);
        await setImmediate();
        assert.deepEqual(pages, [first]);
        assert.equal(marked, false);
        assert.deepEqual(reports, []);
      } else {
        foreground.setForeground(true);
        await finished.promise;
        assert.deepEqual(pages, [first, second]);
        assert.equal(marked, true);
        assert.deepEqual(reports, ['completed']);
        assert.equal(coordinator.job(comic.sourceId, comic.bookId)?.completedChapters, 1);
      }
      const status = await cli.request('cache.book.status', identity);
      assert.deepEqual((status.data.chapters as Payload[]).map(row => row.state),
        [action === 'cancel' ? 'cancelled' : 'completed']);
      if (action === 'resume') {
        const core = new DownloadCore(runtime);
        try {
          const unlisted = coordinator.job(comic.sourceId, comic.bookId)!.book;
          assert.equal(unlisted.addedAt, 0);
          const installed = await core.rows(unlisted, () => true);
          assert.equal(installed.book.contentKind, 'manga');
          assert.equal(installed.chapters[0].readable(), true);
          marked = false;
          assert.equal((await core.rows(unlisted, () => true)).chapters[0].readable(), false);
          marked = true;
          await cli.request('source.delete', { sourceIds: [comic.sourceId] });
          // The retained manifest still exists, but a resume-only entry cannot authorize
          // a fresh directory jump when the real Core retires navigation on deletion.
          const entry = (await cli.request('manga.entry.get', { ...identity, chapterIndex: 0 })).data.entry as Payload;
          assert.equal((entry.chapter as Payload).resumeOnly, true);
          const offline = await core.rows(unlisted, () => true);
          assert.equal(offline.book.contentKind, undefined);
          assert.equal(offline.kind, 'manga');
          assert.equal(offline.chapters[0].manifestVersion, manifest.manifestVersion);
          assert.equal(offline.chapters[0].navigable, false);
          assert.equal(offline.chapters[0].readable(), false);
          const caps = resolveSharedDownloadActionCapabilities([offline], []);
          assert.equal(caps.canDownload || caps.canDelete || caps.canResume, false);
        } finally { core.dispose(); }
      }
    } finally { unsubscribe(); foreground.setForeground(true); await coordinator.close(); }
  });
}

test('foreground replay waits for the completing text prefetch owner and settles its original receipt',
  { timeout: 5000 }, async () => {
    const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
    const session = textSession(book, 2);
    const identity = session.identity;
    const chapterIndex = 1;
    const token = 'pending-owner-lease';
    type Receipt = { action: 'prefetch' | 'report'; binding: Payload;
      phase: 'pending' | 'committed' | 'settled'; data: Payload };
    const receipts = new Map<string, Receipt>();
    const originals: Payload[] = [];
    const reports: Payload[] = [];
    const settled: Receipt['action'][] = [];
    const pendingReadsInForeground: boolean[] = [];
    const accepted = Promise.withResolvers<void>();
    const cancelWire = Promise.withResolvers<void>();
    const suspended = Promise.withResolvers<void>();
    const terminal = Promise.withResolvers<string>();
    let chapterState = 'missing';
    let resumed = false;

    const runtime = createDownloadRuntimePortFixture({
      async request(method: string, params: Payload, options?: {
        shouldCancel?: () => boolean; onCoreAccepted?: (id: number) => void;
      }) {
        const key = String(params.chapterIndex ?? 'book');
        const latest = receipts.get(key);
        if (method === query) {
          const exact = latest !== undefined && latest.binding.operationId === params.operationId
            ? structuredClone(latest) : undefined;
          if (latest !== undefined && exact?.phase === 'pending' && params.expected !== undefined) {
            assert.deepEqual(params.expected, { action: 'prefetch', params: originals[0] });
            pendingReadsInForeground.push(resumed);
            if (resumed) {
              // Return the native observation while the original owns completion.
              // Then release it without a new wire request or a timing assumption.
              queueMicrotask(() => { latest.phase = 'committed'; });
            }
          }
          return { data: { head: latest?.binding ?? null, receipt: exact ?? null, canResumeOriginal: false } };
        }
        if (method === settle) {
          assert.ok(latest);
          assert.equal(latest.phase, 'committed');
          assert.deepEqual(params, { ...identity, action: latest.action, ...latest.binding,
            ...(latest.action === 'report' ? { chapterIndex } : {}) });
          latest.phase = 'settled';
          settled.push(latest.action);
          return { data: structuredClone(latest) };
        }
        if (method === 'cache.book.status') {
          return { data: { ...identity, tocAvailable: true, chapters: session.entries.map(entry => ({
            chapterIndex: entry.index, url: entry.url, title: entry.title, navigable: true,
            state: entry.index === chapterIndex ? chapterState : 'missing',
            cachedBytes: entry.index === chapterIndex && chapterState !== 'missing' ? 24 : 0,
          })) } };
        }
        const binding = { operationId: params.operationId, sequence: params.sequence, payloadFingerprint: fingerprint };
        if (method === 'cache.book.prefetch') {
          originals.push(structuredClone(params));
          assert.equal(originals.length, 1, 'the completing original owns the prefetch');
          assert.deepEqual(params.chapterRange, [chapterIndex, chapterIndex + 1]);
          const data = { ...identity, chapterRange: [chapterIndex, chapterIndex + 1],
            materializations: [{ chapterIndex, token, hasImages: false }] };
          receipts.set(key, { action: 'prefetch', binding, phase: 'pending', data });
          chapterState = 'inProgress';
          options?.onCoreAccepted?.(42);
          accepted.resolve();
          await cancelWire.promise;
          assert.equal(options?.shouldCancel?.(), true);
          throw new Error('Reader-Core request cancelled by caller: 42');
        }
        if (method === 'cache.chapter.materialization.report') {
          reports.push(structuredClone(params));
          assert.equal(params.chapterIndex, chapterIndex);
          assert.equal(params.token, token);
          assert.equal(params.outcome, 'completed');
          const data = { ...identity, chapterIndex, state: 'completed', retainedCachedBody: true };
          receipts.set(key, { action: 'report', binding, phase: 'committed', data });
          chapterState = 'completed';
          return { data };
        }
        throw new Error(`unexpected request ${method}`);
      },
    });
    const foreground = readerForegroundWork(runtime);
    const coordinator = new SharedDownloadCoordinator(runtime, () => true);
    const projection = new DownloadCore(runtime);
    const unsubscribe = coordinator.subscribe(({ jobs }) => {
      const job = jobs[0];
      if (!foreground.isForeground() && job?.status === 'queued') suspended.resolve();
      if (job?.status === 'completed' || job?.status === 'failed') terminal.resolve(job.status);
    });
    try {
      await coordinator.submit(session as never, [chapterIndex]);
      await accepted.promise;
      const before = await projection.rows(book, () => true);
      assert.equal(before.saved(), 0);
      assert.equal(before.chapters[1].label(), '下载中');
      assert.equal(before.chapters[1].readable(), true);
      foreground.setForeground(false);
      cancelWire.resolve();
      await suspended.promise;
      resumed = true;
      foreground.setForeground(true);
      assert.equal(await terminal.promise, 'completed');
      assert.deepEqual(pendingReadsInForeground, [false, true]);
      assert.equal(originals.length, 1);
      assert.equal(reports.length, 1);
      assert.deepEqual(settled, ['report', 'prefetch']);
      const after = await projection.rows(book, () => true);
      assert.equal(after.saved(), 1);
      assert.equal(after.chapters[1].label(), '已下载');
    } finally {
      cancelWire.resolve();
      unsubscribe();
      projection.dispose();
      await coordinator.close();
    }
  });

test('real Core cache.clear rejects stale expectedCatalogVersion/expectedChapterId with 0 deletes and replays committed receipt', async (t) => {
  const cli = await openDownloadCore(t);
  const targetBook = { sourceId: 'src-clear-guard', bookId: 'book-clear-guard', title: 'Clear Guard Book', author: 'Author' };
  await importDownloadSource(cli, targetBook.sourceId);
  await installDownloadCatalog(cli, targetBook, 2);
  await cacheDownloadChapter(cli, targetBook, 0, 'Cached body 0');
  await cacheDownloadChapter(cli, targetBook, 1, 'Cached body 1');

  const openRes = await cli.request('cache.book.status', {
    sourceId: targetBook.sourceId,
    bookId: targetBook.bookId,
    includeGlobalStats: false,
    includeChapterStates: true,
  });
  const catalogVersion = openRes.data['catalogVersion'] as string;
  assert.ok(typeof catalogVersion === 'string' && catalogVersion.length > 0);
  const ch0Url = downloadChapterUrl(targetBook.bookId, 0);

  // Stale catalogVersion & stale chapterId must reject atomically with 0 deleted chapters.
  const offline = new ReadingOfflineGateway(createDownloadRuntimePortFixture(cli));
  const sessionStub = {
    identity: { sourceId: targetBook.sourceId, bookId: targetBook.bookId },
    contentKind: 'text',
    catalogVersion,
    entries: [
      { index: 0, title: 'Chapter 0', url: ch0Url, navigable: true },
      { index: 1, title: 'Chapter 1', url: downloadChapterUrl(targetBook.bookId, 1), navigable: true },
    ],
  };

  const isCatalogStaleError = (err: unknown): boolean => {
    const details = (err as { event?: { error?: { details?: Record<string, unknown> } } }).event?.error?.details;
    return details?.['reason'] === 'catalog_stale' || (err instanceof Error && /catalog_stale/.test(err.message));
  };
  await assert.rejects(
    offline.clearChapter(sessionStub as never, 0, () => true, undefined, {
      expectedCatalogVersion: `${catalogVersion}-stale`,
      expectedChapterId: ch0Url,
    }),
    isCatalogStaleError,
  );
  await assert.rejects(
    offline.clearChapter(sessionStub as never, 0, () => true, undefined, {
      expectedCatalogVersion: catalogVersion,
      expectedChapterId: 'https://example.test/wrong-chapter',
    }),
    isCatalogStaleError,
  );
  const statusAfterDrift = await cli.request('cache.book.status', {
    sourceId: targetBook.sourceId,
    bookId: targetBook.bookId,
    includeGlobalStats: false,
    includeChapterStates: true,
  });
  const chaptersAfterDrift = statusAfterDrift.data['chapters'] as Array<{ chapterIndex: number; cachedBytes?: number }>;
  assert.ok((chaptersAfterDrift.find(c => c.chapterIndex === 0)?.cachedBytes ?? 0) > 0);
  assert.ok((chaptersAfterDrift.find(c => c.chapterIndex === 1)?.cachedBytes ?? 0) > 0);

  // Matching identity clears chapter 0, and retrying with the same M2 binding replays the committed receipt.
  const operationId = '00000000-0014-7d1a-8123-000000000099/1';
  const clearParams = {
    operationId,
    sequence: 1,
    scope: 'chapter',
    sourceId: targetBook.sourceId,
    bookId: targetBook.bookId,
    chapterIndex: 0,
    expectedCatalogVersion: catalogVersion,
    expectedChapterId: ch0Url,
  };
  const cleared = await cli.request('cache.clear', clearParams);
  assert.ok(Number(cleared.data['chapterEntriesRemoved'] ?? 0) >= 1);
  const replayed = await cli.request('cache.clear', clearParams);
  assert.deepEqual(replayed.data, cleared.data);
});
