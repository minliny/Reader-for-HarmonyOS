import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

let atomicReadBytes = 0;
let atomicReadCalls = 0;

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: new Map<string, string>([
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@kit.ArkTS', STRICT_ARKTS_UTIL_STUB],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB.replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },')],
    ['@ohos.file.fs', createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true })],
    ['@ohos.file.statvfs', `export default { async getFreeSize() { return 4 * 1024 ** 3; }, async getTotalSize() { return 8 * 1024 ** 3; } };`],
    ['@ohos.security.cryptoFramework', `
      import { createHash } from 'node:crypto';
      export default { createMd: () => {
        const hash = createHash('sha256');
        return { update: ({ data }) => hash.update(data), digest: () => ({ data: hash.digest() }) };
      } };
    `],
    ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
  ]),
  suffixes: {
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static currentOwner = undefined;
        static current() { return ReaderRuntimeOwner.currentOwner; }
        static isCurrent(owner) { return owner !== undefined && owner === ReaderRuntimeOwner.currentOwner; }
      }
    `,
  },
});

const { ReadingImageDiskCache, bindMangaAtomicPayloadReader } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { ReadingEntryPreparation } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
const { readingSessionProgressOwner, flushReadingSessionProgress } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
const { SearchHost } =
  await import('../../entry/src/main/ets/features/search/application/SearchHost.ts');
const { BookRequestScheduler, BookRequestNotDispatchedError } =
  await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
const { SourceOrchestrator } =
  await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
const { ReaderRuntimeOwner } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

bindMangaAtomicPayloadReader(async (path: string) => {
  const buf = await readFile(path);
  atomicReadCalls += 1;
  atomicReadBytes += buf.byteLength;
  return new Uint8Array(buf);
});

test('M09: complete manga re-entry avoids redundant full-file reads and still detects single-page corruption on load', async () => {
  const pageBytes = Buffer.alloc(16 * 1024, 0x55);
  const n = 20;
  const dir = await mkdtemp(join(tmpdir(), 'b5a-reg-m09-'));
  const cache = new ReadingImageDiskCache({ filesDir: dir } as never, { getFreeBytes: async () => 4 * 1024 ** 3 });
  try {
    const chapter = {
      sourceId: 'src-m', bookId: 'b1', chapterId: 'c1', chapterIndex: 0,
      contentVersion: 'v1', mangaDecodeRevision: 'identity-v1',
    };
    const resources = Array.from({ length: n }, (_, i) => ({
      ...chapter,
      resourceRef: `manga:mp1:${String(i).padStart(64, '0')}`,
      imageUrl: `https://fixture.invalid/${i}.png`,
    }));
    for (const r of resources) await cache.storeOwnedResource(r, pageBytes.subarray(), () => true, false);

    atomicReadCalls = 0; atomicReadBytes = 0;
    await cache.markChapterComplete(chapter, resources);
    assert.ok(atomicReadBytes < n * 128, `markChapterComplete read ${atomicReadBytes} bytes (expected tiny .sha256 sidecars)`);

    atomicReadCalls = 0; atomicReadBytes = 0;
    assert.equal(await cache.isChapterComplete(chapter), true);
    assert.equal(atomicReadCalls, 1, 'isChapterComplete should read only manifest.json and stat payloads');

    atomicReadCalls = 0; atomicReadBytes = 0;
    for (const r of resources) {
      const bytes = await cache.loadResource(r);
      assert.equal(bytes?.byteLength, pageBytes.byteLength);
    }
    assert.equal(atomicReadCalls, n + 1, 'loadResource should read manifest once across all pages plus n payloads');

    // Single-page corruption must still fail closed on loadResource.
    const { createHash } = await import('node:crypto');
    const sha = (s: string) => createHash('sha256').update(s).digest('hex');
    const targetRef = resources[7].resourceRef;
    const payloadPath = join(
      dir, 'reader-offline', 'images-v2',
      sha(JSON.stringify([chapter.sourceId, chapter.bookId])), '.manga',
      sha(chapter.chapterId), sha(chapter.contentVersion),
      `${sha(JSON.stringify(['manga-resource-v1', chapter.contentVersion, targetRef]))}.bin`,
    );
    const corrupted = Buffer.from(pageBytes);
    corrupted[0] ^= 0xff;
    await writeFile(payloadPath, corrupted);
    await assert.rejects(() => cache.loadResource(resources[7]), /MANGA_CACHE_RESOURCE_CORRUPT/);
  } finally {
    cache.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('M08: 20 foreground switches in 1h deduplicate manga expiry without suppressing text/capacity cleanup and never block waitForActiveMutation', async () => {
  const realNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  const dir = await mkdtemp(join(tmpdir(), 'b5a-reg-m08-'));
  let expiryCount = 0;
  let mangaCleanExpiryCalls = 0;
  let mangaCleanCapacityCalls = 0;
  let textCleanupRpcCalls = 0;
  const bgStarted = Promise.withResolvers<void>();
  const bgRelease = Promise.withResolvers<void>();
  let holdNext = false;
  try {
    const fakeDisk = {
      setStorageLimits() {},
      mangaStorageCapacity: async () => ({ freeBytes: 4 * 1024 ** 3, systemReserveBytes: 256 * 1024 ** 2, cacheBudgetBytes: 512 * 1024 ** 2 }),
      captureReadingStorageInventory: async () => ({ files: [], revision: 1 }),
      isReadingStorageInventoryCurrent: () => true,
      readingStorageFacts: async () => ({ physicalFiles: [], classes: new Map(), availableBytes: 4 * 1024 ** 3 }),
      readingStorageCleanupReceipt: async () => ({ deletedBytes: 0, deletedFiles: 0 }),
      maintainMangaStorage: async (reason: string) => {
        if (reason === 'expiry') mangaCleanExpiryCalls += 1;
        if (reason === 'capacity') mangaCleanCapacityCalls += 1;
        if (holdNext) { bgStarted.resolve(); await bgRelease.promise; }
      },
      clearMangaRebuildableCache: async () => { bgStarted.resolve(); await bgRelease.promise; },
    };
    const fakeRuntime = {
      getUIAbilityContext: () => ({ filesDir: dir }),
      supportsCoreCapability: () => false,
      request: async (method: string) => {
        if (method === 'cache.storage.cleanup') {
          textCleanupRpcCalls += 1;
          return { data: { totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0, hasMore: false, protectedChapters: [], removedContentBytes: 0, removedChapters: [] } };
        }
        return { data: { completedQueueChapters: [], completedQueueHasMore: false } };
      },
    };
    const gw = new SharedDownloadStorageGateway(fakeRuntime as never, fakeDisk as never, {
      captureDownloadStorageValidity: () => () => true,
      readDownloadStorageBindings: async () => ({ retainedChapters: [], protectedChapters: [] }),
    } as never);
    const prep = new ReadingEntryPreparation(fakeRuntime as never, false, {
      retired: () => false,
      maintainMangaExpiry: () => { void gw.maintainRoutineMangaExpiry(async () => { expiryCount += 1; }); },
      downloadStorage: () => gw,
    });
    for (let i = 0; i < 20; i++) {
      prep.setForeground(false);
      fakeNow += 3 * 60 * 1000;
      prep.setForeground(true);
      await gw.maintainAutomaticStorage();
    }
    assert.equal(expiryCount, 1, 'routine foreground manga expiry must run once per 24h');
    assert.equal(mangaCleanExpiryCalls, 0, 'maintainAutomaticStorage must skip duplicate manga expiry when already fresh');
    assert.equal(mangaCleanCapacityCalls, 1, 'routine manga expiry must not suppress capacity cleanup');
    assert.equal(textCleanupRpcCalls, 2, 'maintainAutomaticStorage must still execute text expiry + capacity cleanup once per 24h');

    // Advance past 24h and verify background maintenance does NOT stall waitForActiveMutation().
    fakeNow += 24 * 60 * 60 * 1000 + 1;
    holdNext = true;
    const bgWork = gw.maintainAutomaticStorage();
    await bgStarted.promise;
    let idleResolved = false;
    await gw.waitForActiveMutation().then(() => { idleResolved = true; });
    assert.equal(idleResolved, true, 'background maintenance must not block foreground waitForActiveMutation');
    bgRelease.resolve();
    await bgWork;

    // Explicit cleanup() MUST still block waitForActiveMutation().
    const explicitStarted = Promise.withResolvers<void>();
    const explicitRelease = Promise.withResolvers<void>();
    try {
      fakeDisk.clearMangaRebuildableCache = async () => { explicitStarted.resolve(); await explicitRelease.promise; };
      const explicitWork = gw.cleanup();
      await explicitStarted.promise;
      let explicitIdle = false;
      const waitPromise = gw.waitForActiveMutation().then(() => { explicitIdle = true; });
      await setImmediate();
      assert.equal(explicitIdle, false, 'explicit cleanup must block waitForActiveMutation');
      explicitRelease.resolve();
      await Promise.all([explicitWork, waitPromise]);
      assert.equal(explicitIdle, true);
    } finally {
      explicitRelease.resolve();
    }
    prep.close();
  } finally {
    Date.now = realNow;
    bgRelease.resolve();
    await rm(dir, { recursive: true, force: true });
  }
});

test('S12: idle ReadingSessionProgressOwner entries are released while uncertain owners stay retained', async () => {
  let progressGetCalls = 0;
  let opQueryCalls = 0;
  let uncertainNext = false;
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.progress.compareAndSet.v1',
    request: async (method: string, params: Record<string, unknown> = {}) => {
      if (method === 'reading.progress.get') {
        progressGetCalls += 1;
        return { data: { found: false, progress: null, progressRevision: 'r1' } };
      }
      if (method === 'reading.progress.operation.query') {
        opQueryCalls += 1;
        throw new Error('query unavailable');
      }
      if (method === 'reading.progress.update') {
        if (uncertainNext) throw new Error('transport timeout');
        return { data: {
          stored: true, sourceId: 'local', bookId: String(params['bookId'] ?? 'b'),
          chapterIndex: 0, chapterOffset: 0, chapterProgress: 0.1, updatedAt: 1,
          progressRevision: 'r2', locationRevision: 'loc1',
          operationId: params['operationId'], operationStatus: 'committedCurrent', operationSequence: 1,
        } };
      }
      return { data: {} };
    },
  };
  const layout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1, lineHeight: 24 };
  const settledOwners = [];
  for (let i = 0; i < 50; i++) {
    const owner = readingSessionProgressOwner(runtime as never, 'local', `book-${i}`);
    settledOwners.push(owner);
    await owner.persistPresented('Ch 1', { chapterIndex: 0, chapterOffset: 0, chapterProgress: 0.1 }, layout);
  }
  // Keep one uncertain owner alive.
  uncertainNext = true;
  const uncertain = readingSessionProgressOwner(runtime as never, 'local', 'book-uncertain');
  await assert.rejects(() => uncertain.persistPresented('Ch 1', { chapterIndex: 0, chapterOffset: 0, chapterProgress: 0.1 }, layout));
  await setImmediate();
  progressGetCalls = 0;
  opQueryCalls = 0;
  await assert.rejects(() => flushReadingSessionProgress(runtime as never, false));
  assert.equal(progressGetCalls, 0, 'settled owners must be released and not re-queried');
  assert.equal(opQueryCalls, 1, 'only the uncertain owner should remain registered and reconcile via RPC');
  // Discriminative identity check: fails if releaseIfIdle() is removed.
  assert.equal(readingSessionProgressOwner(runtime as never, 'local', 'book-uncertain'), uncertain,
    'uncertain owner must remain registered in the runtime owner map');
  for (let i = 0; i < settledOwners.length; i++) {
    assert.notEqual(readingSessionProgressOwner(runtime as never, 'local', `book-${i}`), settledOwners[i],
      `settled owner book-${i} must have been released after commit`);
  }
  await flushReadingSessionProgress(runtime as never, true).catch(() => {});
});

test('SearchHost cancels in-flight slow requests when entering detail and retries them on return', async () => {
  let visible = true;
  let inDetail = false;
  let cancelMode = true;
  const cancelled: string[] = [];
  const started: string[] = [];
  const retried = new Set<string>();
  const scheduler = new BookRequestScheduler(async (method, params, options) => {
    if (method === 'book.search') {
      const sid = String(params['sourceId']);
      started.push(sid);
      if (!cancelMode) {
        retried.add(sid);
        return { data: { sourceId: sid, sourceVersion: 'v1', contentKind: 'text', books: [] } };
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setInterval(() => {
          if (options.shouldCancel?.()) {
            clearInterval(timer);
            cancelled.push(sid);
            reject(new BookRequestNotDispatchedError('cancelled'));
          }
        }, 5);
        setTimeout(() => { clearInterval(timer); resolve(); }, 5000).unref();
      });
      return { data: { sourceId: sid, books: [] } };
    }
    return { data: {} };
  });
  const runtime = {
    supportsCoreCapability: () => false,
    visibilityChanged: () => scheduler.visibilityChanged(),
    request: async (method: string, params: Record<string, unknown>, options: Record<string, unknown> = {}) => {
      if (method === 'source.list') {
        return { data: { sources: Array.from({ length: 10 }, (_, i) => ({ sourceId: `s${i}`, sourceVersion: 'v1', name: `S${i}`, enabled: true, bookSourceType: 0 })) } };
      }
      if (method === 'bookshelf.list') return { data: { books: [] } };
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
      if (method === 'search.history.add') return { data: {} };
      if (method === 'book.search') return scheduler.request(method, params, options, 'v1', 'search');
      return { data: {} };
    },
  };
  const host = new SearchHost(() => runtime as never, () => visible, () => {}, undefined, () => false, () => inDetail);
  host.open();
  await setImmediate();
  host.search('abc');
  for (let i = 0; i < 20 && started.length < 8; i++) await setImmediate();
  assert.equal(started.length, 8);
  visible = false;
  inDetail = true;
  host.visibilityChanged();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(cancelled.length, 8);
  const snap = host.presentation();
  assert.equal(snap.failedSourceCount, 0, 'detail cancellation must not fail cursors');
  assert.equal(snap.skippedSourceCount, 0, 'detail cancellation must not cool down cursors');

  // Returning from detail must rewind nextScanIndex and retry all 8 cancelled sources plus s8..s9.
  cancelMode = false;
  visible = true;
  inDetail = false;
  host.visibilityChanged();
  for (let i = 0; i < 40 && retried.size < 10; i++) await setImmediate();
  assert.equal(retried.size, 10, `expected all 10 sources (8 cancelled + 2 pending) to run on return, got ${retried.size}`);
  for (const sid of cancelled) {
    assert.ok(retried.has(sid), `cancelled source ${sid} must be retried on return from detail`);
  }
  host.close();
  scheduler.close();
});

test('SearchHost preserves already-returned ok results even when entering detail right as response arrives', async () => {
  let visible = true;
  let inDetail = false;
  let responseReturned = false;
  let sawInDetailAfterResponse = false;
  const searchStarted = Promise.withResolvers<void>();
  const resolveSearch = Promise.withResolvers<void>();
  const runtime = {
    supportsCoreCapability: () => false,
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'source.list') {
        return { data: { sources: [{ sourceId: 's0', sourceVersion: 'v1', name: 'S0', enabled: true, bookSourceType: 0 }] } };
      }
      if (method === 'bookshelf.list') return { data: { books: [] } };
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
      if (method === 'search.history.add') return { data: {} };
      if (method === 'book.search') {
        searchStarted.resolve();
        await resolveSearch.promise;
        responseReturned = true;
        return { data: { sourceId: String(params['sourceId']), sourceVersion: 'v1', contentKind: 'text', books: [{ bookId: 'b1', title: 'Kept Book', author: 'A' }] } };
      }
      return { data: {} };
    },
  };
  const host = new SearchHost(() => runtime as never, () => visible, () => {}, undefined, () => false, () => {
    if (responseReturned && inDetail) sawInDetailAfterResponse = true;
    return inDetail;
  });
  host.open();
  await setImmediate();
  host.search('kept');
  await searchStarted.promise;
  resolveSearch.resolve();
  // Flip inDetail on the microtask between SearchGateway resolving ok:true and SearchHost line 779 resuming.
  await Promise.resolve();
  await Promise.resolve();
  visible = false;
  inDetail = true;
  for (let i = 0; i < 20 && host.presentation().results.length === 0; i++) await setImmediate();
  assert.equal(sawInDetailAfterResponse, true, 'test must hit the inDetail() === true check after ok response returned');
  assert.equal(host.presentation().results.length, 1, 'valid ok result returned during detail transition must not be dropped');
  assert.equal(host.presentation().results[0].title, 'Kept Book');
  host.close();
});

test('SourceOrchestrator.setEnabled dispatches one atomic source.update.batch RPC through real SourceGateway and leaves snapshot untouched on failure', async () => {
  const n = 100;
  const sources = Array.from({ length: n }, (_, i) => ({
    sourceId: `src-${i}`, name: `S${i}`, baseUrl: `https://s${i}.test`, enabled: false, enabledExplore: false, sourceVersion: 'v1',
  }));
  let updateCalls = 0;
  let batchCalls = 0;
  let failBatch = false;
  let emitCount = 0;
  const fakeOwner = {
    observeSourceManagementChanges: () => () => {},
    sourceManagementCatalogRevision: () => 0,
    supportsCoreCapability: () => false,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      if (method === 'source.list') {
        return { data: { sources: sources.map(s => ({ ...s })) } };
      }
      if (method === 'source.update') {
        updateCalls += 1;
        throw new Error('unexpected single-source RPC in batch toggle');
      }
      if (method === 'source.update.batch') {
        batchCalls += 1;
        if (failBatch) throw new Error('boom');
        const updates = params['updates'] as Array<{ sourceId: string; enabled: boolean }>;
        const updatedEntries = updates.map(u => {
          const target = sources.find(s => s.sourceId === u.sourceId);
          if (target !== undefined) {
            target.enabled = u.enabled;
            target.sourceVersion = `v2-${u.sourceId}`;
          }
          return {
            sourceId: u.sourceId,
            name: target?.name ?? u.sourceId,
            baseUrl: target?.baseUrl ?? '',
            enabled: u.enabled,
            enabledExplore: false,
            sourceVersion: `v2-${u.sourceId}`,
          };
        });
        return { data: { updated: updates.length, changed: updates.length, sources: updatedEntries } };
      }
      return { data: { subscriptions: [] } };
    },
  };
  const previousOwner = (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner;
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = fakeOwner;
  const orch = new SourceOrchestrator(fakeOwner as never);
  try {
    let lastSnap: { sources: Array<{ enabled: boolean }>; statusMessage?: string; listReadFailed?: boolean } | undefined;
    const emitEnabledCounts: number[] = [];
    orch.attach('["m",1,1]', () => true, (snap: { sources: Array<{ enabled: boolean }>; statusMessage?: string; listReadFailed?: boolean }) => {
      emitCount += 1;
      lastSnap = snap;
      emitEnabledCounts.push(snap.sources.filter((s) => s.enabled).length);
    });
    for (let i = 0; i < 10 && (lastSnap?.sources.length ?? 0) < n; i++) await setImmediate();
    assert.equal(lastSnap?.sources.length, n, `expected initial reload to populate ${n} sources (status=${lastSnap?.statusMessage}, failed=${lastSnap?.listReadFailed})`);
    const expected: Record<string, string> = {};
    for (const s of sources) expected[s.sourceId] = s.sourceVersion;
    emitCount = 0;
    emitEnabledCounts.length = 0;
    failBatch = true;
    const failed = await orch.setEnabled('["m",1,1]', sources.map(s => s.sourceId), true, false, expected, false);
    assert.equal(updateCalls, 0);
    assert.equal(batchCalls, 1);
    assert.equal(failed.updatedIds.length, 0);
    assert.equal(failed.failedCount, n);
    assert.equal(lastSnap?.sources.filter((s) => s.enabled).length, 0, 'failed batch must roll back with zero enabled rows');

    emitCount = 0;
    emitEnabledCounts.length = 0;
    batchCalls = 0;
    failBatch = false;
    const result = await orch.setEnabled('["m",1,1]', sources.map(s => s.sourceId), true, false, expected, false);
    assert.equal(updateCalls, 0);
    assert.equal(batchCalls, 1);
    assert.equal(result.updatedIds.length, n);
    assert.equal(result.failedCount, 0);
    assert.equal(emitCount, 1, `expected single atomic batch emit, got ${emitCount}`);
    assert.deepEqual(emitEnabledCounts, [n]);
  } finally {
    orch.detach('["m",1,1]');
    (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = previousOwner;
  }
});
