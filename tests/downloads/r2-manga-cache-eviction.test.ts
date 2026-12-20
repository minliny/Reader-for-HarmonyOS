import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

const probeState = globalThis as typeof globalThis & {
  __r2FreeBytes?: number;
  __r2TotalBytes?: number;
};

const hooks = registerStrictHarmonyHooks({
  specifiers: new Map<string, string>([
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB.replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },')],
    ['@ohos.file.fs', createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true })],
    ['@ohos.file.statvfs', `export default {
      async getFreeSize() { return globalThis.__r2FreeBytes ?? ${10 * GIB}; },
      async getTotalSize() { return globalThis.__r2TotalBytes ?? ${20 * GIB}; },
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
  ]),
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { ReadingImageDiskCache, bindMangaAtomicPayloadReader } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
hooks.deregister();

bindMangaAtomicPayloadReader(async (path) => new Uint8Array(await readFile(path)));

test('L-P0-2: single 100-page downloaded chapter under 256 MiB budget evicts its own unleased derived PNGs while pinned', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r2-lp02-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  const extDir = join(filesDir, 'reader-manga-display-v1');
  await mkdir(extDir, { recursive: true });

  probeState.__r2TotalBytes = 20 * GIB;
  probeState.__r2FreeBytes = 10 * GIB;

  const owner = { sourceId: 'src-lp02', bookId: 'book-lp02', chapterId: 'ch-100', contentVersion: 'v1' };
  const storage = new ReadingImageDiskCache({ filesDir } as never);
  storage.setStorageLimits(async () => ({ capacityBytes: 256 * MIB, expiryDays: 7 }));

  let claimCount = 0;
  storage.setMangaStorageAuthority({
    async classify() { return 'download'; },
    async classifyBatch(chapters) { return chapters.map(() => 'download'); },
    async candidates() { return []; },
    async claim() { claimCount += 1; return undefined; },
    async complete() { return false; },
    async pending() { return []; },
  });

  // 100-page chapter where pages 0..64 already materialized 4 MiB derived PNGs (260 MiB > 256 MiB budget).
  // Match ReadingBodyImageHost contract: `isLive(path)` tracks only the leased tile PNG path (not sidecar path).
  const baseSec = Math.floor(Date.now() / 1000) - 1000;
  const pairs: Array<{ page: number; tile: string; sidecar: string }> = [];
  for (let page = 0; page < 65; page += 1) {
    const key = page.toString(16).padStart(64, '0');
    const tile = join(extDir, `reading-body-manga-${key}-1024x1024.png`);
    const sidecar = join(extDir, `manga-display-${key}.json`);
    await writeFile(tile, Uint8Array.of());
    await truncate(tile, 4 * MIB);
    await writeFile(sidecar, JSON.stringify({ format: 1, key, owner }));
    const mtime = new Date((baseSec + page * 10) * 1000);
    await utimes(tile, mtime, mtime);
    await utimes(sidecar, mtime, mtime);
    pairs.push({ page, tile, sidecar });
  }
  const tracked = pairs.flatMap((pair) => [pair.tile, pair.sidecar]);
  const liveTilePaths = new Set<string>([pairs[64].tile]);
  const sidecarToTile = new Map<string, string>(pairs.map((pair) => [pair.sidecar, pair.tile]));
  const removedPaths: string[] = [];
  const removeCalls: string[][] = [];

  storage.setMangaExternalStorage({
    async inventory() {
      return tracked.filter((p) => existsSync(p)).map((p) => ({
        path: p,
        owners: [owner],
        live: liveTilePaths.has(sidecarToTile.get(p) ?? p),
      }));
    },
    isLive(path) { return liveTilePaths.has(path); },
    async remove(_grant, files, guard) {
      removeCalls.push(files.map((file) => file.path));
      if (files.some((file) => liveTilePaths.has(sidecarToTile.get(file.path) ?? file.path))) return false;
      for (const file of files) {
        if (guard.capacity !== undefined) {
          const permit = await guard.capacity();
          if (permit === undefined || !permit()) return false;
        }
        if (existsSync(file.path)) {
          await rm(file.path);
          removedPaths.push(file.path);
        }
        guard.onUnlinked?.(file.path);
      }
      return true;
    },
    async clearOrphans() { return 0; },
  });

  // ReadingBodyImageHost.loadMangaBytes() calls reserveExternalWrite(owner, ..., 'derived'),
  // which pins `owner` during capacity check & eviction.
  const reservation = await storage.reserveExternalWrite(owner, 4 * MIB + 65536, 'foreground', 'derived');
  reservation.release();

  assert.equal(existsSync(pairs[0].tile), false, 'oldest unleased derived PNG (page 0) must be evicted');
  assert.equal(existsSync(pairs[0].sidecar), false, 'oldest unleased derived sidecar (page 0) must be evicted');
  assert.equal(existsSync(pairs[1].tile), false, 'second oldest unleased derived PNG (page 1) must be evicted');
  assert.equal(existsSync(pairs[63].tile), true, 'newer unleased derived PNG (page 63) must remain once budget fits');
  assert.equal(existsSync(pairs[64].tile), true, 'currently leased live derived PNG (page 64) must remain');
  assert.equal(existsSync(pairs[64].sidecar), true, 'live tile sidecar (page 64) must remain');
  assert.equal(
    removeCalls.some((paths) => paths.includes(pairs[64].sidecar)),
    false,
    'evictDownloadDerived must not even attempt removing the sidecar of a live tile',
  );
  assert.equal(claimCount, 0, 'derived PNG eviction must never claim eviction on downloaded originals');
  assert.ok(removedPaths.length >= 4, 'expected at least 2 page tile+sidecar pairs reclaimed');

  // Counterexample: if every remaining tile is actively leased (live), eviction must not delete any and must reject full.
  liveTilePaths.clear();
  for (const pair of pairs) {
    if (existsSync(pair.tile)) liveTilePaths.add(pair.tile);
  }
  const remainingLiveFiles = pairs.filter((pair) => existsSync(pair.tile)).length * 2;
  await assert.rejects(
    storage.reserveExternalWrite(owner, 16 * MIB, 'foreground', 'derived'),
    /MANGA_CACHE_STORAGE_FULL/,
  );
  assert.equal(
    pairs.filter((pair) => existsSync(pair.tile) && existsSync(pair.sidecar)).length * 2,
    remainingLiveFiles,
    'all live tile+sidecar pairs must stay protected',
  );
  assert.ok((await stat(pairs[64].tile)).size === 4 * MIB);
});

test('M08: throttled maintainRoutineMangaExpiry preserves concurrent canPrefetchTextChapter validity without entering serial()', async () => {
  let runs = 0;
  let summaryCalls = 0;
  let gatewayRef!: InstanceType<typeof SharedDownloadStorageGateway>;
  const fakeRuntime = {
    supportsCoreCapability: () => false,
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'cache.storage.summary') {
        if (Object.keys(params).length > 0) {
          summaryCalls += 1;
          // Trigger a throttled routine expiry call mid-flight during canPrefetchTextChapter().
          // If it entered serial(), revision would bump and canPrefetchTextChapter() would falsely return false.
          await gatewayRef.maintainRoutineMangaExpiry(async () => { runs += 1; });
        }
        return {
          data: {
            totalBytes: 0,
            retainedBytes: 0,
            automaticBytes: 0,
            cleanableBytes: 0,
            hasMore: false,
            protectedChapters: [],
            removedChapters: [],
            completedQueueChapters: [],
            completedQueueHasMore: false,
          },
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const fakeProtection = {
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
  };
  const fakeDisk = {
    setStorageLimits() {},
    async mangaStorageCapacity() {
      return { freeBytes: 4 * GIB, totalBytes: 8 * GIB, systemReserveBytes: 512 * MIB, cacheBudgetBytes: 2 * GIB };
    },
    async captureReadingStorageInventory() { return { files: [], writeRevision: 1 }; },
    isReadingStorageInventoryCurrent() { return true; },
    async readingStorageFacts() { return { physicalFiles: [], availableBytes: 4 * GIB, mangaClass: () => undefined }; },
  };
  const gateway = new SharedDownloadStorageGateway(fakeRuntime as never, fakeDisk as never, fakeProtection as never);
  gatewayRef = gateway;

  // Warm the 24h throttle timestamp.
  await gateway.maintainRoutineMangaExpiry(async () => { runs += 1; });
  assert.equal(runs, 1);

  const canPrefetch = await gateway.canPrefetchTextChapter(() => true);
  assert.equal(summaryCalls, 1, 'canPrefetchTextChapter must reach cache.storage.summary and invoke throttled maintainRoutineMangaExpiry');
  assert.equal(runs, 1, 'second call within 24h must not invoke run()');
  assert.equal(canPrefetch, true, 'throttled maintainRoutineMangaExpiry must not enter serial() and invalidate canPrefetchTextChapter()');
});
