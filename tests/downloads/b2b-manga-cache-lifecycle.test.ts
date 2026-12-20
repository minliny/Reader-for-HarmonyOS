import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { applyMangaSnapshot, mangaManifest, mangaSourceVersion } from '../helpers/manga-core-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

const probeState = globalThis as typeof globalThis & {
  __b2bFreeBytes?: number;
  __b2bTotalBytes?: number;
};

const imageStub = `
  export const image = {
    PixelMapFormat: { RGBA_8888: 3 },
    DecodingDynamicRange: { SDR: 1 },
    CropAndScaleStrategy: { CROP_FIRST: 0 },
    createImagePacker() { return { async packToFile() {}, async release() {} }; },
    createImageSource() { return undefined; },
  };
`;

const hooks = registerStrictHarmonyHooks({
  specifiers: new Map<string, string>([
    ['@kit.ImageKit', imageStub],
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB.replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },')],
    ['@ohos.file.fs', createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true })],
    ['@ohos.file.statvfs', `export default {
      async getFreeSize() { return globalThis.__b2bFreeBytes ?? ${4 * GIB}; },
      async getTotalSize() { return globalThis.__b2bTotalBytes ?? ${8 * GIB}; },
    };`],
    ['@ohos.security.cryptoFramework', `
      import { createHash } from 'node:crypto';
      export default { createMd: () => {
        const hash = createHash('sha256');
        return { update: ({ data }) => hash.update(data), digest: () => ({ data: hash.digest() }) };
      } };
    `],
    ['@kit.RemoteCommunicationKit', STRICT_EMPTY_RCP_STUB],
    ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
    ['../platform/reading-resources/MangaImagePlatform', `export class MangaImageTransferHost {
      static instance = { async prepare() { throw new Error('UNEXPECTED_NETWORK'); } };
    }`],
  ]),
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { ReadingImageDiskCache, bindMangaAtomicPayloadReader } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
const { ReaderRuntimeImageResources } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeImageResources.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { ReadingBodyImageHost } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingBodyImageHost.ts');
hooks.deregister();

bindMangaAtomicPayloadReader(async (path) => new Uint8Array(await readFile(path)));

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function resourceIdentity(
  sourceId: string,
  bookId: string,
  chapterId: string,
  chapterIndex: number,
  contentVersion: string,
  resourceRef: string,
) {
  return {
    sourceId,
    bookId,
    chapterId,
    baseUrl: chapterId,
    chapterIndex,
    contentVersion,
    mangaDecodeRevision: 'identity-v1',
    imageUrl: `https://fixture.invalid/${chapterIndex}.png`,
    resourceRef,
  };
}

function mangaVersionDir(filesDir: string, sourceId: string, bookId: string, chapterId: string, contentVersion: string): string {
  return join(
    filesDir,
    'reader-offline',
    'images-v2',
    sha256(JSON.stringify([sourceId, bookId])),
    '.manga',
    sha256(chapterId),
    sha256(contentVersion),
  );
}

async function dirSizeBytes(dir: string): Promise<number> {
  let total = 0;
  for (const name of await readdir(dir)) {
    const st = await stat(join(dir, name));
    if (st.isFile()) total += st.size;
  }
  return total;
}

async function createHarness(t: TestContext) {
  const filesDir = await mkdtemp(join(tmpdir(), 'b2b-manga-cache-'));
  const dataDirectory = join(filesDir, 'core-data');
  await mkdir(dataDirectory, { recursive: true });
  const rpcLog: Array<{ method: string; params?: JsonObject }> = [];
  const cli = await createRealCoreCliRuntime({
    dataDirectory,
    filesDir,
    beforeDispatch(method, params) {
      rpcLog.push({ method, params: params as JsonObject | undefined });
    },
  });
  const resources = new ReaderRuntimeImageResources(
    { filesDir, cacheDir: filesDir } as never,
    {
      request: (method: string, params?: JsonObject) => cli.request(method, params),
      fetchImageBytes: async () => { throw new Error('UNEXPECTED_NETWORK'); },
      captureMangaContentValidity: () => () => true,
      downloadStorage: () => undefined,
      retired: () => false,
    } as never,
    { readingSamplingEnabled: () => false } as never,
  );
  const gateway = new SharedDownloadStorageGateway(
    {
      ...cli,
      getUIAbilityContext: () => ({ filesDir }),
    } as never,
    resources.storage,
    {
      readDownloadStorageBindings: async () => ({ retainedChapters: [], protectedChapters: [] }),
      captureDownloadStorageValidity: () => () => true,
    },
  );
  t.after(async () => {
    resources.storage.close();
    ReadingBodyImageHost.instance.releaseAllDisplayFiles();
    await cli.close();
    probeState.__b2bFreeBytes = undefined;
    probeState.__b2bTotalBytes = undefined;
    await rm(filesDir, { recursive: true, force: true });
  });
  return { filesDir, cli, resources, storage: resources.storage, gateway, rpcLog };
}

test('B2-B M01: maintainAutomaticStorage preserves fresh under-budget cache, evicts expired with ttl, and stops once within capacity', async (t) => {
  probeState.__b2bFreeBytes = 4 * GIB;
  probeState.__b2bTotalBytes = 8 * GIB;
  const { filesDir, cli, storage, gateway, rpcLog } = await createHarness(t);

  const sourceId = 'src-m01';
  const bookId = 'book-m01';
  const book = { sourceId, bookId, title: 'M01', author: 'A' };
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, book, 4);
  const rule = await mangaSourceVersion(cli, sourceId);

  const chFreshA = { sourceId, bookId, chapterId: downloadChapterUrl(bookId, 0) };
  const chFreshB = { sourceId, bookId, chapterId: downloadChapterUrl(bookId, 1) };
  const chExpired = { sourceId, bookId, chapterId: downloadChapterUrl(bookId, 2) };
  const mA = mangaManifest(chFreshA, 'v1', rule);
  const mB = mangaManifest(chFreshB, 'v1', rule);
  const mExp = mangaManifest(chExpired, 'v1', rule);
  await applyMangaSnapshot(cli, [mA, mB, mExp], [
    { chapter: chFreshA, manifestVersion: 'v1' },
    { chapter: chFreshB, manifestVersion: 'v1' },
    { chapter: chExpired, manifestVersion: 'v1' },
  ]);

  const now = Math.floor(Date.now() / 1000);
  await cli.request('manga.cache.recordRead', { chapter: chFreshA, manifestVersion: 'v1', readAt: now - 3600 });
  await cli.request('manga.cache.recordRead', { chapter: chFreshB, manifestVersion: 'v1', readAt: now - 60 });
  await cli.request('manga.cache.recordRead', { chapter: chExpired, manifestVersion: 'v1', readAt: now - 8 * 86400 });

  const idA = resourceIdentity(sourceId, bookId, chFreshA.chapterId, 0, 'v1', mA.pages[0].resourceRef);
  const idB = resourceIdentity(sourceId, bookId, chFreshB.chapterId, 1, 'v1', mB.pages[0].resourceRef);
  const idExp = resourceIdentity(sourceId, bookId, chExpired.chapterId, 2, 'v1', mExp.pages[0].resourceRef);
  const bytesA = new Uint8Array(256).fill(1);
  const bytesB = new Uint8Array(256).fill(2);
  const bytesExp = new Uint8Array(256).fill(3);
  await storage.storeResource(idA, bytesA);
  await storage.markChapterComplete(idA, [idA]);
  await storage.storeResource(idB, bytesB);
  await storage.markChapterComplete(idB, [idB]);
  await storage.storeResource(idExp, bytesExp);
  await storage.markChapterComplete(idExp, [idExp]);

  // 1a + 1b: Plenty of space -> expired is evicted with positive ttlSeconds, freshA and freshB stay intact.
  await gateway.maintainAutomaticStorage();
  const evictCalls = rpcLog.filter(entry => entry.method === 'manga.cache.evict');
  assert.ok(evictCalls.some(entry => entry.params?.['ttlSeconds'] === 7 * 86400),
    'expiry sweep must send positive 7-day ttlSeconds');
  assert.equal(evictCalls.some(entry => entry.params?.['ttlSeconds'] === 0), false,
    'capacity sweep must not invoke ttlSeconds=0 eviction when space and budget are sufficient');
  assert.deepEqual((await cli.request('manga.cache.classify', { chapter: chExpired, manifestVersion: 'v1' })).data['status'], 'missing');
  assert.deepEqual((await cli.request('manga.cache.classify', { chapter: chFreshA, manifestVersion: 'v1' })).data['status'], 'cache');
  assert.deepEqual((await cli.request('manga.cache.classify', { chapter: chFreshB, manifestVersion: 'v1' })).data['status'], 'cache');
  assert.deepEqual(await storage.loadResource(idA), bytesA);
  assert.deepEqual(await storage.loadResource(idB), bytesB);

  // 1c: Under tight capacity allowing only 1 chapter (freshB), capacity eviction must remove older freshA and stop.
  const dirB = mangaVersionDir(filesDir, sourceId, bookId, chFreshB.chapterId, 'v1');
  const budgetForOne = await dirSizeBytes(dirB);
  probeState.__b2bTotalBytes = 512 * MIB + budgetForOne;
  probeState.__b2bFreeBytes = 2 * GIB;

  await storage.maintainMangaStorage('capacity');
  assert.deepEqual((await cli.request('manga.cache.classify', { chapter: chFreshA, manifestVersion: 'v1' })).data['status'], 'missing',
    'older chapter must be evicted to satisfy budget');
  assert.deepEqual((await cli.request('manga.cache.classify', { chapter: chFreshB, manifestVersion: 'v1' })).data['status'], 'cache',
    'capacity eviction must stop once budget is met and keep the newer fresh chapter');
  assert.deepEqual(await storage.loadResource(idB), bytesB);
});

test('B2-B L-P0-4: failed eviction (removed=false, completed=false) retains pending in memory and retries to settlement on same instance', async (t) => {
  probeState.__b2bFreeBytes = 4 * GIB;
  probeState.__b2bTotalBytes = 8 * GIB;
  const { filesDir, cli, storage, rpcLog } = await createHarness(t);

  const sourceId = 'src-lp04';
  const bookId = 'book-lp04';
  const book = { sourceId, bookId, title: 'LP04', author: 'A' };
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, book, 2);
  const rule = await mangaSourceVersion(cli, sourceId);

  const ch = { sourceId, bookId, chapterId: downloadChapterUrl(bookId, 0) };
  const owner = { ...ch, contentVersion: 'v1' };
  const m = mangaManifest(ch, 'v1', rule);
  await applyMangaSnapshot(cli, [m], [{ chapter: ch, manifestVersion: 'v1' }]);
  const now = Math.floor(Date.now() / 1000);
  await cli.request('manga.cache.recordRead', { chapter: ch, manifestVersion: 'v1', readAt: now - 10 * 86400 });

  const id = resourceIdentity(sourceId, bookId, ch.chapterId, 0, 'v1', m.pages[0].resourceRef);
  await storage.storeResource(id, new Uint8Array([9, 8, 7]));
  await storage.markChapterComplete(id, [id]);

  const extDir = join(filesDir, 'reader-manga-display-v1');
  await mkdir(extDir, { recursive: true });
  const extPath = join(extDir, `reading-body-manga-${'a'.repeat(64)}-16x16.png`);
  await writeFile(extPath, new Uint8Array(64).fill(5));

  let allowRemove = false;
  let removeAttempts = 0;
  let extAlive = true;
  storage.setMangaExternalStorage({
    async inventory() { return extAlive ? [{ path: extPath, owners: [owner], live: false }] : []; },
    isLive() { return false; },
    async remove(_grant, files, guard) {
      removeAttempts += 1;
      if (!allowRemove) return false;
      for (const file of files) {
        if (existsSync(file.path)) await rm(file.path);
        guard.onUnlinked?.(file.path);
      }
      extAlive = false;
      return true;
    },
    async clearOrphans() { return 0; },
  });

  // Sweep #1: external removal fails -> removed=false -> Core returns completed=false and keeps pending grant.
  await storage.maintainMangaStorage('expiry');
  assert.equal(removeAttempts, 1);
  assert.equal(existsSync(extPath), true);
  assert.equal(((await cli.request('manga.cache.eviction.pending')).data['grants'] as JsonObject[]).length, 1);
  await assert.rejects(
    storage.storeResource(id, new Uint8Array([1, 2, 3])),
    /MANGA_CACHE_EVICTING/,
    'pending eviction grant must remain fenced in memory after completed=false',
  );

  // Recover external removal and run Sweep #2 on the SAME instance with plentiful space (no cold restart).
  const pendingCallsBefore = rpcLog.filter(entry => entry.method === 'manga.cache.eviction.pending').length;
  allowRemove = true;
  await storage.maintainMangaStorage('capacity');
  const pendingCallsAfterSweep2 = rpcLog.filter(entry => entry.method === 'manga.cache.eviction.pending').length;
  assert.equal(removeAttempts, 2, 'subsequent sweep in the same process must retry the pending grant');
  assert.equal(existsSync(extPath), false);
  assert.equal(
    pendingCallsAfterSweep2,
    pendingCallsBefore,
    'retry must happen from retained in-memory pending grant without cold restart',
  );
  assert.equal(((await cli.request('manga.cache.eviction.pending')).data['grants'] as JsonObject[]).length, 0);

  // Sweep #3: settled grant must not be retried again.
  await storage.maintainMangaStorage('capacity');
  assert.equal(removeAttempts, 2);
});

test('B2-B L-P0-4: cold-start readPending reloads unsettled grant and removed=true/completed=false reconciles from Core', async (t) => {
  probeState.__b2bFreeBytes = 4 * GIB;
  probeState.__b2bTotalBytes = 8 * GIB;
  const { filesDir, cli, storage } = await createHarness(t);

  const sourceId = 'src-lp04-cold';
  const bookId = 'book-lp04-cold';
  const book = { sourceId, bookId, title: 'LP04-Cold', author: 'A' };
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, book, 3);
  const rule = await mangaSourceVersion(cli, sourceId);

  const chCold = { sourceId, bookId, chapterId: downloadChapterUrl(bookId, 0) };
  const ownerCold = { ...chCold, contentVersion: 'v1' };
  const chStale = { sourceId, bookId, chapterId: downloadChapterUrl(bookId, 1) };
  const ownerStale = { ...chStale, contentVersion: 'v1' };
  const mCold = mangaManifest(chCold, 'v1', rule);
  const mStale = mangaManifest(chStale, 'v1', rule);
  await applyMangaSnapshot(cli, [mCold, mStale], [
    { chapter: chCold, manifestVersion: 'v1' },
    { chapter: chStale, manifestVersion: 'v1' },
  ]);
  const now = Math.floor(Date.now() / 1000);
  await cli.request('manga.cache.recordRead', { chapter: chCold, manifestVersion: 'v1', readAt: now - 10 * 86400 });
  await cli.request('manga.cache.recordRead', { chapter: chStale, manifestVersion: 'v1', readAt: now - 60 });

  const idCold = resourceIdentity(sourceId, bookId, chCold.chapterId, 0, 'v1', mCold.pages[0].resourceRef);
  await storage.storeResource(idCold, new Uint8Array([4, 5, 6]));
  await storage.markChapterComplete(idCold, [idCold]);

  const extDir = join(filesDir, 'reader-manga-display-v1');
  await mkdir(extDir, { recursive: true });
  const coldExtPath = join(extDir, `reading-body-manga-${'b'.repeat(64)}-16x16.png`);
  await writeFile(coldExtPath, new Uint8Array(32).fill(6));
  let coldExtAlive = true;
  let coldAllowRemove = false;
  let coldRemoves = 0;
  storage.setMangaExternalStorage({
    async inventory() { return coldExtAlive ? [{ path: coldExtPath, owners: [ownerCold], live: false }] : []; },
    isLive() { return false; },
    async remove(_grant, files, guard) {
      coldRemoves += 1;
      if (!coldAllowRemove) return false;
      for (const file of files) {
        if (existsSync(file.path)) await rm(file.path);
        guard.onUnlinked?.(file.path);
      }
      coldExtAlive = false;
      return true;
    },
    async clearOrphans() { return 0; },
  });
  await storage.maintainMangaStorage('expiry');
  assert.equal(coldRemoves, 1);
  assert.equal(((await cli.request('manga.cache.eviction.pending')).data['grants'] as JsonObject[]).length, 1);

  coldAllowRemove = true;
  const coldResources = new ReaderRuntimeImageResources(
    { filesDir, cacheDir: filesDir } as never,
    {
      request: (method: string, params?: JsonObject) => cli.request(method, params),
      fetchImageBytes: async () => { throw new Error('UNEXPECTED_NETWORK'); },
      captureMangaContentValidity: () => () => true,
      downloadStorage: () => undefined,
      retired: () => false,
    } as never,
    { readingSamplingEnabled: () => false } as never,
  );
  t.after(() => coldResources.storage.close());
  coldResources.storage.setMangaExternalStorage({
    async inventory() { return coldExtAlive ? [{ path: coldExtPath, owners: [ownerCold], live: false }] : []; },
    isLive() { return false; },
    async remove(_grant, files, guard) {
      coldRemoves += 1;
      for (const file of files) {
        if (existsSync(file.path)) await rm(file.path);
        guard.onUnlinked?.(file.path);
      }
      coldExtAlive = false;
      return true;
    },
    async clearOrphans() { return 0; },
  });
  await assert.rejects(
    coldResources.storage.storeResource(idCold, new Uint8Array([1, 2, 3])),
    /MANGA_CACHE_EVICTING/,
    'cold-start instance must reload pending grant from Core before admitting writes',
  );
  await coldResources.storage.maintainMangaStorage('capacity');
  assert.equal(coldRemoves, 2, 'cold-start instance must retry and finish the pending grant');
  assert.equal(existsSync(coldExtPath), false);
  assert.equal(((await cli.request('manga.cache.eviction.pending')).data['grants'] as JsonObject[]).length, 0);

  // removed=true with completed=false (stale/already-settled token) keeps pending briefly and self-heals on next readPending().
  const idStale = resourceIdentity(sourceId, bookId, chStale.chapterId, 1, 'v1', mStale.pages[0].resourceRef);
  let forceStaleComplete = true;
  let stalePendingReads = 0;
  const staleResources = new ReaderRuntimeImageResources(
    { filesDir, cacheDir: filesDir } as never,
    {
      request: async (method: string, params?: JsonObject) => {
        if (method === 'manga.cache.eviction.pending') stalePendingReads += 1;
        const response = await cli.request(method, params);
        if (method === 'manga.cache.eviction.complete' && params?.['removed'] === true && forceStaleComplete) {
          forceStaleComplete = false;
          return { ...response, data: { completed: false } };
        }
        return response;
      },
      fetchImageBytes: async () => { throw new Error('UNEXPECTED_NETWORK'); },
      captureMangaContentValidity: () => () => true,
      downloadStorage: () => undefined,
      retired: () => false,
    } as never,
    { readingSamplingEnabled: () => false } as never,
  );
  t.after(() => staleResources.storage.close());
  await staleResources.storage.storeResource(idStale, new Uint8Array([3, 2, 1]));
  await staleResources.storage.markChapterComplete(idStale, [idStale]);
  assert.equal(await staleResources.storage.deleteMangaVersion(ownerStale), true);
  assert.equal(stalePendingReads, 1);
  // Core already settled the token, so next readPending() reconciles from Core and clears the stale local pending entry.
  await staleResources.storage.maintainMangaStorage('capacity');
  assert.equal(stalePendingReads, 2, 'removed=true with completed=false must invalidate authorityReady for Core reconciliation');
  assert.equal(((await cli.request('manga.cache.eviction.pending')).data['grants'] as JsonObject[]).length, 0);
});

test('B2-B L-P0-2: download derived PNGs are cleanable and evicted by LRU on capacity/clear while original stays offline-readable', async (t) => {
  probeState.__b2bFreeBytes = 4 * GIB;
  probeState.__b2bTotalBytes = 8 * GIB;
  const { filesDir, cli, storage, gateway, rpcLog } = await createHarness(t);

  const sourceId = 'src-lp02';
  const bookId = 'book-lp02';
  const book = { sourceId, bookId, title: 'LP02', author: 'A' };
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, book, 2);
  const rule = await mangaSourceVersion(cli, sourceId);

  const ch = { sourceId, bookId, chapterId: downloadChapterUrl(bookId, 0) };
  const owner = { ...ch, contentVersion: 'v1' };
  const m = mangaManifest(ch, 'v1', rule);
  await applyMangaSnapshot(cli, [m], [{ chapter: ch, manifestVersion: 'v1' }]);
  await cli.request('manga.retention.set', { chapter: ch, retain: true, retainedAt: 100 });

  const id = resourceIdentity(sourceId, bookId, ch.chapterId, 0, 'v1', m.pages[0].resourceRef);
  const originalBytes = new Uint8Array(300).fill(42);
  await storage.storeResource(id, originalBytes);
  await storage.markChapterComplete(id, [id]);
  const originalDirBytes = await dirSizeBytes(mangaVersionDir(filesDir, sourceId, bookId, ch.chapterId, 'v1'));

  const extDir = join(filesDir, 'reader-manga-display-v1');
  await mkdir(extDir, { recursive: true });
  const keyOld = '1'.repeat(64);
  const keyNew = '2'.repeat(64);
  const keyLive = '3'.repeat(64);
  const writePair = async (key: string, tileSize: number, mtimeSec: number) => {
    const tile = join(extDir, `reading-body-manga-${key}-16x16.png`);
    const sidecar = join(extDir, `manga-display-${key}.json`);
    await writeFile(tile, new Uint8Array(tileSize).fill(7));
    await writeFile(sidecar, JSON.stringify({ format: 1, key, owner }));
    const date = new Date(mtimeSec * 1000);
    await utimes(tile, date, date);
    await utimes(sidecar, date, date);
    return { tile, sidecar, bytes: tileSize + (await stat(sidecar)).size };
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const pairOld = await writePair(keyOld, 400, nowSec - 1000);
  const pairNew = await writePair(keyNew, 400, nowSec - 10);
  const pairLive = await writePair(keyLive, 200, nowSec - 5000);

  const livePaths = new Set([pairLive.tile, pairLive.sidecar]);
  const tracked = [pairOld.tile, pairOld.sidecar, pairNew.tile, pairNew.sidecar, pairLive.tile, pairLive.sidecar];
  storage.setMangaExternalStorage({
    async inventory() {
      return tracked.filter(p => existsSync(p)).map(p => ({ path: p, owners: [owner], live: livePaths.has(p) }));
    },
    isLive(path) { return livePaths.has(path); },
    async remove(_grant, files, guard) {
      if (files.some(file => livePaths.has(file.path))) return false;
      for (const file of files) {
        if (guard.capacity !== undefined) {
          const permit = await guard.capacity();
          if (permit === undefined || !permit()) return false;
        }
        if (existsSync(file.path)) await rm(file.path);
        guard.onUnlinked?.(file.path);
      }
      return true;
    },
    async clearOrphans() { return 0; },
  });

  // 3a: summary projects original as retainedBytes and unleased derived pairs as cleanableBytes.
  const summary = await gateway.summary();
  assert.equal(summary.retainedBytes, originalDirBytes);
  assert.equal(summary.cleanableBytes, pairOld.bytes + pairNew.bytes);

  // 3b: capacity pressure releases oldest unleased derived pair first, preserves newer + live + original.
  probeState.__b2bTotalBytes = 512 * MIB + pairNew.bytes + pairLive.bytes;
  probeState.__b2bFreeBytes = 2 * GIB;
  await storage.maintainMangaStorage('capacity');
  assert.equal(existsSync(pairOld.tile), false, 'oldest derived PNG must be evicted under capacity pressure');
  assert.equal(existsSync(pairOld.sidecar), false, 'oldest derived sidecar must be evicted with its tile');
  assert.equal(existsSync(pairNew.tile), true, 'newer derived PNG must remain once budget is met');
  assert.equal(existsSync(pairLive.tile), true, 'live derived PNG must not be evicted');
  assert.equal((await cli.request('manga.cache.classify', { chapter: ch, manifestVersion: 'v1' })).data['status'], 'download');
  assert.equal(rpcLog.some(entry => entry.method === 'manga.cache.eviction.claim'), false,
    'derived PNG eviction must never claim eviction on a downloaded original');
  assert.deepEqual(await storage.loadResource(id), originalBytes, 'downloaded original must remain offline-readable');

  // 3c: explicit clear releases remaining unleased derived pair while preserving live + downloaded original.
  const receipt = await storage.clearMangaRebuildableCache();
  assert.ok(receipt.deletedFiles >= 2 && receipt.deletedBytes >= pairNew.bytes);
  assert.equal(existsSync(pairNew.tile), false);
  assert.equal(existsSync(pairLive.tile), true);
  assert.equal((await cli.request('manga.cache.classify', { chapter: ch, manifestVersion: 'v1' })).data['status'], 'download');
  assert.deepEqual(await storage.loadResource(id), originalBytes);
});

test('B2-B M07/S-P1-2: defaults align to 2 GiB cap and 512 MiB reserve, policy switches back to 2 GiB, corrupt identity and empty hash dirs clean safely', async (t) => {
  const { filesDir, cli, storage, gateway } = await createHarness(t);

  // 4a: Fresh unconfigured 10 GiB volume defaults to 2 GiB cap and 512 MiB reserve.
  probeState.__b2bTotalBytes = 10 * GIB;
  probeState.__b2bFreeBytes = 6 * GIB;
  const freshPolicy = await gateway.readPolicy();
  assert.deepEqual(freshPolicy, { capacityBytes: 2048 * MIB, expiryDays: 7 });
  assert.equal((await storage.mangaStorageCapacity()).systemReserveBytes, 512 * MIB);

  // 4c: Switching 512 MB -> 2 GB persists and reads back.
  await gateway.configurePolicy({ capacityBytes: 512 * MIB, expiryDays: 7 });
  assert.equal((await gateway.readPolicy()).capacityBytes, 512 * MIB);
  await gateway.configurePolicy({ capacityBytes: 2048 * MIB, expiryDays: 7 });
  assert.equal((await gateway.readPolicy()).capacityBytes, 2048 * MIB);

  // 4b: Small 1 GiB volume keeps 512 MiB reserve (never drops to 10%) and caps budget to 512 MiB.
  probeState.__b2bTotalBytes = 1024 * MIB;
  probeState.__b2bFreeBytes = 600 * MIB;
  const smallCap = await storage.mangaStorageCapacity();
  assert.equal(smallCap.systemReserveBytes, 512 * MIB);
  assert.equal(smallCap.cacheBudgetBytes, 512 * MIB);
  await assert.rejects(
    gateway.configurePolicy({ capacityBytes: 2048 * MIB, expiryDays: 7 }),
    /MANGA_CACHE_STORAGE_POLICY_INVALID/,
  );

  // Tiny 400 MiB volume keeps 512 MiB reserve and pauses writes without evicting.
  probeState.__b2bTotalBytes = 400 * MIB;
  probeState.__b2bFreeBytes = 350 * MIB;
  const tinyCap = await storage.mangaStorageCapacity();
  assert.equal(tinyCap.systemReserveBytes, 512 * MIB);
  assert.equal(tinyCap.cacheBudgetBytes, 0);
  await assert.rejects(
    storage.reserveExternalWrite({ sourceId: 's', bookId: 'b', chapterId: 'c', contentVersion: 'v1' }, 64),
    /MANGA_CACHE_STORAGE_FULL/,
  );

  // 4d: Corrupt manga-identity.json + empty hash directory cleanup closure.
  probeState.__b2bTotalBytes = 10 * GIB;
  probeState.__b2bFreeBytes = 6 * GIB;
  const sourceId = 'src-m07';
  const bookId = 'book-m07';
  const book = { sourceId, bookId, title: 'M07', author: 'A' };
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, book, 2);
  const rule = await mangaSourceVersion(cli, sourceId);
  const chDl = { sourceId, bookId, chapterId: downloadChapterUrl(bookId, 0) };
  const mDl = mangaManifest(chDl, 'v1', rule);
  await applyMangaSnapshot(cli, [mDl], [{ chapter: chDl, manifestVersion: 'v1' }]);
  await cli.request('manga.retention.set', { chapter: chDl, retain: true, retainedAt: 100 });
  const idDl = resourceIdentity(sourceId, bookId, chDl.chapterId, 0, 'v1', mDl.pages[0].resourceRef);
  const dlBytes = new Uint8Array(128).fill(11);
  await storage.storeResource(idDl, dlBytes);
  await storage.markChapterComplete(idDl, [idDl]);
  // Corrupt manga-identity.json on a real download that still has a valid manifest.json.
  const dlDir = mangaVersionDir(filesDir, sourceId, bookId, chDl.chapterId, 'v1');
  await writeFile(join(dlDir, 'manga-identity.json'), '{corrupt-json');

  // Unrecoverable corrupt manga-identity.json (no manifest) with leftover .bin file.
  const badBookDir = join(filesDir, 'reader-offline', 'images-v2', 'a'.repeat(64));
  const badMangaDir = join(badBookDir, '.manga', 'b'.repeat(64), 'c'.repeat(64));
  await mkdir(badMangaDir, { recursive: true });
  await writeFile(join(badMangaDir, 'manga-identity.json'), JSON.stringify({ chapterId: 'x', contentVersion: 'v1' }));
  await writeFile(join(badMangaDir, `${'d'.repeat(64)}.bin`), new Uint8Array(32).fill(9));

  // Pre-existing empty hash directory tree.
  const emptyBookDir = join(filesDir, 'reader-offline', 'images-v2', 'e'.repeat(64));
  const emptyVerDir = join(emptyBookDir, '.manga', 'f'.repeat(64), '0'.repeat(64));
  await mkdir(emptyVerDir, { recursive: true });

  await storage.clearMangaRebuildableCache();

  // Valid download recovered via manifest.json stays 100% protected.
  assert.equal(existsSync(dlDir), true, 'downloaded chapter with valid manifest must survive corrupt manga-identity.json');
  assert.deepEqual(await storage.loadResource(idDl), dlBytes);

  // Unrecoverable corrupt identity dir and its orphan .bin are cleaned, along with empty hash dirs.
  assert.equal(existsSync(badBookDir), false, 'unrecoverable corrupt manga-identity.json dir and empty hash ancestors must be pruned');
  assert.equal(existsSync(emptyBookDir), false, 'empty hash directory tree must be pruned');
  assert.equal(existsSync(join(filesDir, 'reader-offline', 'images-v2')), true, 'images-v2 root must remain');
});
