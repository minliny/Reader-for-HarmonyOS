import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const testFiles = new Map<string, string>();
(globalThis as Record<string, unknown>).__READER_DOWNLOAD_TEST_FS__ = testFiles;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = specifier === '@ohos.util' ?
      `export default {
        generateRandomUUID: () => "12345678-1234-4234-8123-123456789abc",
        TextEncoder: class { encodeInto(v) { return v === '' ? undefined : new globalThis.TextEncoder().encode(v); } },
      };` :
      specifier === '@ohos.file.fs' ?
      `const files = globalThis.__READER_DOWNLOAD_TEST_FS__;
      export default {
        OpenMode: { READ_ONLY: 0, READ_WRITE: 2 },
        async readText(p) {
          if (files.has(p)) return files.get(p);
          const e = new Error('ENOENT'); e.code = 13900002; throw e;
        },
        async open() { return { fd: 1 }; },
        async fsync() {},
        async close() {},
        AtomicFile: class {
          constructor(p) { this.p = p; this.b = ''; }
          startWrite() {
            const self = this;
            return { bytesWritten: 0, on() {}, end(raw, _enc, cb) {
              if (raw === '') throw new Error('EMPTY_CHUNK_FORBIDDEN');
              self.b = raw === undefined ? '' : String(raw);
              this.bytesWritten = new globalThis.TextEncoder().encode(self.b).byteLength;
              cb();
            } };
          }
          finishWrite() { files.set(this.p, this.b); }
          failWrite() {}
        },
      };` :
      specifier === '@kit.PerformanceAnalysisKit' ? 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };' :
      specifier.startsWith('@ohos.') || specifier.startsWith('@kit.') ? 'export default {};' : undefined;
    return module === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(module)}`, shortCircuit: true };
  },
});
const { DownloadBookView, DownloadChapter, DownloadCore } = await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const { SharedDownloadAdmissionError, SharedDownloadCoordinator } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { SharedDownloadStorageGateway } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const {
  resolveSharedDownloadActionCapabilities, sortDownloadBookViews, downloadDeleteIdentity,
} = await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
hooks.deregister();

type Payload = Record<string, unknown>;
const book = { sourceId: 'source', bookId: 'book', title: 'Book', author: 'Author', addedAt: 1, contentKind: 'text' as const };
const fingerprint = 'abcdef1234567890'.repeat(4);
const query = 'cache.download.operation.query';
const settle = 'cache.download.operation.settle';

test('a lost control reply is settled and read back from the exact Core-generated pause receipt', async () => {
  // Wire captured from actual Core RPC dispatch against a synthetic isolated
  // library. The exact fixture determines the expected binding and outcome.
  const wire = JSON.parse(readFileSync(new URL('./downloads-core-wire.json', import.meta.url), 'utf8'));
  const requests: string[] = [];
  const expected = wire.commands[2].params;
  const gateway = new DownloadCore({
    async request(method: string, params: Payload) {
      requests.push(method);
      if (method === query && params.operationId === undefined) return wire.events[0];
      if (method === query) {
        assert.deepEqual(params, expected);
        return requests.includes('cache.download.pause') ? wire.events[2] : wire.events[0];
      }
      if (method === 'cache.download.pause') {
        assert.deepEqual(params, wire.commands[1].params);
        throw new Error('response lost after Core dispatched the mutation');
      }
      if (method === settle) {
        assert.equal(params.payloadFingerprint, wire.events[2].data.receipt.binding.payloadFingerprint);
        assert.equal(params.operationId, expected.operationId);
        return wire.events[3];
      }
      throw new Error(`unexpected request ${method}`);
    },
  } as never);
  assert.deepEqual((await gateway.requestExact('cache.download.pause', {
    sourceId: 'source', bookId: 'book', chapterIndex: 2, now: 20,
  })).data, wire.events[1].data);
  assert.equal(requests.filter(method => method === 'cache.download.pause').length, 1);
  assert.equal(requests.filter(method => method === settle).length, 1);
});

test('cold recovery reconstructs a single pending original and settles after the Host handoff', async () => {
  const binding = { operationId: '00000000-0014-7d1a-8123-123456789abc/1', sequence: 1, payloadFingerprint: fingerprint };
  const data = { sourceId: 'source', bookId: 'book', chapterRange: [2, 3],
    materializations: [{ chapterIndex: 2, token: 'original-token', hasImages: false }] };
  let phase = 'pending';
  let handedOff = false;
  let dispatched = 0;
  const gateway = new DownloadCore({
    async request(method: string, params: Payload) {
      if (method === query) {
        if (params.operationId === undefined) return { data: { head: binding, receipt: null, canResumeOriginal: false } };
        return { data: { head: binding, receipt: { action: 'prefetch', binding, phase, data },
          canResumeOriginal: phase === 'pending' && params.expected !== undefined } };
      }
      if (method === 'cache.book.prefetch') {
        dispatched += 1;
        assert.deepEqual(params, { sourceId: 'source', bookId: 'book', chapterRange: [2, 3], priority: 0,
          requestedAt: 20, operationId: binding.operationId, sequence: 1 });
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
  } as never);
  await gateway.recoverTextPrefetch(book, async original => {
    assert.deepEqual(original, data);
    handedOff = true;
  });
  assert.equal(dispatched, 1);
  assert.equal(handedOff, true);
});

test('a 48 chapter batch reports every exact materialization before settlement with one whole-book status read', { timeout: 4000 }, async () => {
  const entries = Array.from({ length: 48 }, (_, index) => ({
    index, title: `Chapter ${index}`, url: `https://example.test/chapter/${index}`, navigable: true, variables: [],
  }));
  const session = { identity: { sourceId: book.sourceId, bookId: book.bookId }, contentKind: 'text', acquisitionMode: 'offline',
    detailUrl: 'https://example.test/book', tocUrl: '', hostRequirements: [], continuationVariables: [], book, entries };
  const reports = new Set<number>();
  const events = new Map<string, { action: string; original: Payload; binding: Payload; data: Payload; phase: string }>();
  let wholeBookReads = 0;
  const runtime = {
    async request(method: string, params: Payload) {
      const key = String(params.chapterIndex ?? 'book');
      const prior = events.get(key);
      if (method === query) {
        if (params.expected !== undefined && prior?.binding.operationId === params.operationId)
          assert.deepEqual((params.expected as Payload).params, prior?.original);
        return { data: { head: prior?.binding ?? null, canResumeOriginal: false,
          receipt: prior?.binding.operationId === params.operationId ? prior ?? null : null } };
      }
      if (method === settle) {
        assert.ok(prior);
        assert.equal(params.operationId, prior.binding.operationId);
        if (params.action === 'prefetch') assert.ok(reports.has((prior.data.chapterRange as number[])[0]));
        prior.phase = 'settled';
        return { data: prior };
      }
      if (method === 'cache.book.status') {
        wholeBookReads += 1;
        assert.equal(params.includeGlobalStats, false);
        return { data: { sourceId: 'source', bookId: 'book', tocAvailable: true, chapters: entries.map(entry => ({
          chapterIndex: entry.index, title: entry.title, url: entry.url, navigable: true, state: 'missing', cachedBytes: 0,
        })) } };
      }
      let data: Payload;
      let action: string;
      if (method === 'cache.book.prefetch') {
        const range = params.chapterRange as number[];
        action = 'prefetch';
        data = { sourceId: 'source', bookId: 'book', chapterRange: range,
          materializations: [{ chapterIndex: range[0], token: `lease-${range[0]}`, hasImages: false }] };
      } else if (method === 'cache.chapter.materialization.report') {
        action = 'report';
        const chapterIndex = Number(params.chapterIndex);
        assert.equal(params.token, `lease-${chapterIndex}`);
        assert.equal(params.outcome, 'completed');
        reports.add(chapterIndex);
        data = { sourceId: 'source', bookId: 'book', chapterIndex, state: 'completed', retainedCachedBody: true };
      } else throw new Error(`unexpected request ${method}`);
      assert.equal(params.sequence, Number(prior?.binding.sequence ?? 0) + 1);
      events.set(key, { action, original: params, binding: { operationId: params.operationId, sequence: params.sequence,
        payloadFingerprint: fingerprint }, data, phase: 'committed' });
      return { data };
    },
  };
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true);
  try {
    const terminal = new Promise((resolve) => {
      const unbind = coordinator.subscribe(snapshot => {
        const job = snapshot.jobs[0];
        if (job?.status === 'completed' || job?.status === 'failed') { unbind(); resolve(job); }
      });
    });
    assert.equal((await coordinator.submit(session as never)).requestedChapters, 48);
    const job = await terminal as { status: string; completedChapters: number; error: string };
    assert.deepEqual([job.status, job.completedChapters, job.error], ['completed', 48, '']);
    assert.equal(reports.size, 48);
    assert.equal(wholeBookReads, 1);
  } finally {
    await coordinator.close();
  }
});

test('cleanup sends protection to Core and removes only the captured Host file of the returned chapter', async () => {
  const keep = { sourceId: 'source', bookId: 'book', chapterIndex: 0 };
  const remove = { sourceId: 'source', bookId: 'book', chapterIndex: 1 };
  const captured = { owners: [], live: false, external: false, path: '/files/cached.webp', physicalKey: '1:200', mtime: '1', size: 12, textOwner: remove };
  const unrelated = { owners: [], live: false, external: false, path: '/files/keep.webp', physicalKey: '1:201', mtime: '1', size: 12, textOwner: keep };
  const files = [captured, unrelated];
  const base = { totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0, hasMore: false,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [keep], completedQueueHasMore: false };
  const unlinked: string[] = [];
  const gateway = new SharedDownloadStorageGateway({
    async request(method: string, params: Payload) {
      if (method === 'cache.storage.summary') return { data: base };
      assert.equal(method, 'cache.storage.cleanup');
      assert.deepEqual(params.protectedChapters, [keep]);
      return { data: { ...base, removedChapters: [remove], removedContentBytes: 7 } };
    },
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [keep] }; },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 16 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files, writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: files.map(file => [file]), availableBytes: 16 * 1024 * 1024,
      mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearMangaRebuildableCache: async () => {},
    clearChapter: async (_source: string, _book: string, index: number, candidates: typeof files) => {
      assert.equal(index, 1);
      assert.deepEqual(candidates, [captured]);
      unlinked.push(...candidates.map(file => file.path));
    },
    readingStorageCleanupReceipt: async () => ({ deletedFiles: unlinked.length, deletedBytes: 12 }),
  } as never);
  const result = await gateway.cleanup();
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

test('an unconfirmed resume leaves no runnable job for an unrelated download to drain', async () => {
  const methods: string[] = [];
  const runtime = {
    async request(method: string, params: Payload) {
      const bookId = String(params.bookId);
      methods.push(`${bookId}:${method}`);
      if (method === query) return { data: { head: null, receipt: null, canResumeOriginal: false } };
      if (method === 'cache.download.resume') throw new Error('Core rejected resume');
      if (method === 'cache.book.status') return { data: {
        sourceId: 'source', bookId, tocAvailable: true, chapters: [{
          chapterIndex: 0, title: 'Chapter', url: 'https://example.test/chapter',
          navigable: true, state: bookId === 'paused' ? 'paused' : 'completed', cachedBytes: 4,
        }],
      } };
      throw new Error(`unexpected request ${method}`);
    },
  };
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true);
  const session = (bookId: string) => ({
    identity: { sourceId: book.sourceId, bookId }, contentKind: 'text', acquisitionMode: 'offline',
    detailUrl: 'https://example.test/book', tocUrl: '', hostRequirements: [], continuationVariables: [],
    book, entries: [{ index: 0, title: 'Chapter', url: 'https://example.test/chapter', navigable: true }],
  });
  try {
    await assert.rejects(coordinator.submit(session('paused') as never), /Core rejected resume/);
    assert.equal(coordinator.job(book.sourceId, 'paused'), undefined);
    assert.equal((await coordinator.submit(session('other') as never)).accepted, true);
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
    async request(method: string, params: Payload, options?: { shouldCancel?: () => boolean }) {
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
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true);
  try {
    await coordinator.submit({ identity: { sourceId: book.sourceId, bookId: book.bookId },
      acquisitionMode: 'offline', contentKind: 'text', detailUrl: book.bookId, tocUrl: '', book,
      continuationVariables: [], hostRequirements: [], entries: [{ index: 0, title: 'Chapter', url: chapterUrl, navigable: true }],
    });
    await started;
    await coordinator.operate('pause', { book, chapterIndexes: [0], expectedChapters: [{ chapterIndex: 0, chapterId: chapterUrl }] });
    assert.deepEqual(received, ['settled:pause', 'settled:report', 'settled:prefetch']);
    assert.equal(coordinator.job(book.sourceId, book.bookId)?.status, 'paused');
    assert.equal(coordinator.job(book.sourceId, book.bookId)?.completedChapters, 0);
  } finally {
    release();
    await coordinator.close();
  }
});

test('cold-start resume rejects undownloaded books and action policy gates controls and sorting', async () => {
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

  const runtime = {
    async request(method: string) {
      if (method === query) return { data: { head: null, receipt: null, canResumeOriginal: false } };
      if (method === 'cache.book.status') {
        return { data: { sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, chapters: [
          { chapterIndex: 0, title: 'Ch 0', url: 'https://example.test/0', navigable: true, state: 'missing', cachedBytes: 0 },
        ] } };
      }
      if (method === 'cache.book.detail') {
        return { data: { sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true,
          book: { title: book.title, author: book.author },
          chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'https://example.test/0', navigable: true }] } };
      }
      throw new Error(`unexpected request ${method}`);
    },
  };
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true);
  try {
    await assert.rejects(coordinator.operate('resume', { book }), (err: unknown) =>
      err instanceof SharedDownloadAdmissionError && err.message === '没有可继续的下载任务');
  } finally {
    await coordinator.close();
  }
});

test('delete removes completed job from work and text jobs use text content-validity fence', async () => {
  testFiles.clear();
  const validityCalls: string[] = [];
  const events = new Map<string, { action: string; binding: Payload; data: Payload; phase: string }>();
  let clearReceipt: { binding: Payload; phase: string; result: Payload } | undefined;
  let chapterState = 'missing';
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: '/tmp/dl-test' }),
    clearOfflineBookImages: async () => {},
    captureReadingContentValidity() {
      validityCalls.push('text');
      return () => true;
    },
    captureMangaImageContentValidity() {
      validityCalls.push('manga');
      return () => true;
    },
    async request(method: string, params: Payload) {
      if (method === 'cache.clear.operation.query') {
        return { data: {
          head: clearReceipt?.binding ?? null,
          receipt: params.operationId !== undefined && clearReceipt?.binding.operationId === params.operationId ? clearReceipt : null,
        } };
      }
      if (method === 'cache.clear.operation.settle') {
        assert.ok(clearReceipt);
        clearReceipt.phase = 'settled';
        return { data: { binding: clearReceipt.binding, phase: 'settled', result: clearReceipt.result } };
      }
      if (method === 'cache.clear') {
        const result = { scope: 'book', cacheEntriesRemoved: 0, chapterEntriesRemoved: 1, queueEntriesRemoved: 0, removedContentBytes: 12 };
        clearReceipt = { binding: { operationId: params.operationId, sequence: params.sequence, payloadFingerprint: fingerprint }, phase: 'committed', result };
        chapterState = 'missing';
        return { data: result };
      }
      const key = String(params.chapterIndex ?? 'book');
      const prior = events.get(key);
      if (method === query) return { data: { head: prior?.binding ?? null, canResumeOriginal: false,
        receipt: prior?.binding.operationId === params.operationId ? prior ?? null : null } };
      if (method === settle) {
        assert.ok(prior);
        prior.phase = 'settled';
        return { data: prior };
      }
      if (method === 'cache.book.status') {
        return { data: { sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, chapters: [
          { chapterIndex: 0, title: 'Ch 0', url: 'https://example.test/0', navigable: true, state: chapterState, cachedBytes: chapterState === 'completed' ? 12 : 0 },
        ] } };
      }
      let data: Payload = {};
      let action = '';
      if (method === 'cache.book.prefetch') {
        action = 'prefetch';
        data = { sourceId: book.sourceId, bookId: book.bookId, chapterRange: [0, 1],
          materializations: [{ chapterIndex: 0, token: 'lease-0', hasImages: false }] };
      } else if (method === 'cache.chapter.materialization.report') {
        action = 'report';
        chapterState = 'completed';
        data = { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: 0, state: 'completed', retainedCachedBody: true };
      } else throw new Error(`unexpected request ${method}`);
      events.set(key, { action, binding: { operationId: params.operationId, sequence: params.sequence,
        payloadFingerprint: fingerprint }, data, phase: 'committed' });
      return { data };
    },
  };
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true);
  try {
    const done = new Promise<void>(resolve => {
      const unbind = coordinator.subscribe(snapshot => {
        if (snapshot.jobs[0]?.status === 'completed') { unbind(); resolve(); }
      });
    });
    await coordinator.submit({
      identity: { sourceId: book.sourceId, bookId: book.bookId }, contentKind: 'text', acquisitionMode: 'offline',
      detailUrl: book.bookId, tocUrl: '', book, continuationVariables: [], hostRequirements: [],
      entries: [{ index: 0, title: 'Ch 0', url: 'https://example.test/0', navigable: true }],
    });
    await done;
    assert.equal(validityCalls[0], 'text');
    await coordinator.operate('delete', { book });
    assert.equal(coordinator.job(book.sourceId, book.bookId), undefined);
  } finally {
    await coordinator.close();
  }
});

test('delete confirmation binds an exact source, chapter index, URL and manifest revision', () => {
  const view = new DownloadBookView(book);
  const chapter = (url: string, version: string) => new DownloadChapter(7, 'chapter', url, true, 'completed', true, false, version);
  view.chapters = [chapter('url-a', 'v1')];
  const original = downloadDeleteIdentity([view], view.chapters);
  assert.equal(downloadDeleteIdentity([view], [chapter('url-a', 'v1')]), original);
  assert.notEqual(downloadDeleteIdentity([view], [chapter('url-b', 'v1')]), original);
  assert.notEqual(downloadDeleteIdentity([view], [chapter('url-a', 'v2')]), original);
  assert.notEqual(downloadDeleteIdentity([new DownloadBookView({ ...book, sourceId: 'two' })], view.chapters), original);
  assert.notEqual(downloadDeleteIdentity([view], undefined), original);
});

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
        assert.equal(params.retain, false);
        return { data: { retention: null } };
      }
      if (method === query) return { data: { head: null, receipt: null, canResumeOriginal: false } };
      throw new Error('unexpected operation ' + method);
    },
  };
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true);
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
  const gateway = new DownloadCore({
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
  } as never);
  let materialized = false;
  await gateway.recoverTextPrefetch(book, async () => { materialized = true; });
  assert.equal(materialized, false);
  assert.equal(requests.includes('cache.book.prefetch'), false);
  assert.equal(requests.filter(method => method === settle).length, 1);

  const rejectingGateway = new DownloadCore({
    async request(method: string, params: Payload) {
      if (method === query) {
        if (params.operationId === undefined) return { data: { head: binding, receipt: null, canResumeOriginal: false } };
        return { data: { head: binding, receipt: { action: 'prefetch', binding, phase: 'pending', data },
          canResumeOriginal: false } };
      }
      if (method === settle) throw new Error('original download operation still pending');
      throw new Error(`unexpected request ${method}`);
    },
  } as never);
  await assert.rejects(rejectingGateway.recoverTextPrefetch(book, async () => {}), /still pending/);
});
