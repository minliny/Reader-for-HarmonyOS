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
});

const { ReadingImageDiskCache, bindMangaAtomicPayloadReader } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { ReadingEntryPreparation } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
const { readingSessionProgressOwner, flushReadingSessionProgress } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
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
