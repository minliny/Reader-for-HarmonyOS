import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const harmonyPorts = new Map<string, string>([
  ['@ohos.app.ability.common', 'export default {};'],
  ['@ohos.file.fs', `
    import { access, mkdir, open, readdir, rename, rmdir, stat, unlink } from 'node:fs/promises';
    const filesByFd = new Map();
    const toFsPath = (p) => p;
    export default {
      access: (path) => access(toFsPath(path)).then(() => true, () => false),
      async stat(path) {
        const info = await stat(toFsPath(path), { bigint: true });
        return {
          ino: info.ino,
          size: Number(info.size),
          mtimeNs: info.mtimeNs,
          ctimeNs: info.ctimeNs,
          isFile: () => info.isFile(),
          isDirectory: () => info.isDirectory(),
        };
      },
      listFile: (path) => readdir(toFsPath(path)),
      OpenMode: { CREATE: 1, READ_WRITE: 2, TRUNC: 4 },
      mkdir: (path, recursive) => mkdir(toFsPath(path), { recursive }),
      rename: (src, dst) => rename(toFsPath(src), toFsPath(dst)),
      async unlink(path) {
        if (globalThis.__testFailUnlinkPaths instanceof Set && globalThis.__testFailUnlinkPaths.has(path)) {
          throw Object.assign(new Error('EBUSY: file locked'), { code: 'EBUSY' });
        }
        return unlink(toFsPath(path));
      },
      rmdir: (path) => rmdir(toFsPath(path)),
      async open(path) {
        const handle = await open(toFsPath(path), 'w+');
        filesByFd.set(handle.fd, handle);
        return handle;
      },
      async write(fd, bytes) {
        return (await filesByFd.get(fd).write(Buffer.from(bytes))).bytesWritten;
      },
      async fsync(fd) {
        await filesByFd.get(fd).sync();
      },
      async close(handle) {
        filesByFd.delete(handle.fd);
        await handle.close();
      },
    };
  `],
  ['@ohos.file.statvfs', `
    export default {
      async getFreeSize() { return 1024 * 1024 * 1024; },
      async getTotalSize() { return 4 * 1024 * 1024 * 1024; },
    };
  `],
  ['@ohos.security.cryptoFramework', `
    import { createHash } from 'node:crypto';
    export default {
      createMd: () => {
        const hash = createHash('sha256');
        return { update: ({ data }) => hash.update(data), digest: () => ({ data: hash.digest() }) };
      },
    };
  `],
  ['@ohos.util', `
    export default {
      LRUCache: class extends Map {
        constructor() { super(); }
        remove(key) { this.delete(key); }
        put(key, value) { this.set(key, value); }
      },
      TextEncoder: class {
        encodeInto(text) { return new globalThis.TextEncoder().encode(text); }
      },
      TextDecoder: {
        create: (encoding, options) => {
          const decoder = new globalThis.TextDecoder(encoding, options);
          return { decodeToString: (bytes) => decoder.decode(bytes) };
        },
      },
    };
  `],
]);

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const port = harmonyPorts.get(specifier);
    return port === undefined
      ? nextResolve(specifier, context)
      : { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
  },
});

const { bindMangaAtomicPayloadReader } = await import(
  '../../entry/src/main/ets/platform/reading-resources/MangaAtomicPayloadPort.ts'
);
const { ReadingImageAuxStorage } = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingImageAuxStorage.ts'
);
const { ReadingImageDiskCache } = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts'
);
const {
  clearMangaRebuildableCacheOps,
  loadStoragePolicyOps,
  maintainMangaStorageOps,
  persistStoragePolicyOps,
} = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingImageStoragePolicyOps.ts'
);
const { removeMangaGrantOps } = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingImageMangaEvictionOps.ts'
);
hooks.deregister();

try {
  bindMangaAtomicPayloadReader(async (path: string) => {
    const failSet = (globalThis as Record<string, unknown>)['__testFailReadPaths'];
    if (failSet instanceof Set && failSet.has(path)) {
      throw Object.assign(new Error('EIO: transient read error'), { code: 'EIO' });
    }
    return new Uint8Array(readFileSync(path));
  });
} catch (error) {
  if (!(error instanceof Error) || error.message !== 'MANGA_ATOMIC_READER_ALREADY_INSTALLED') {
    throw error;
  }
}

test('ReadingImageDiskCache backfills existing images-v2 blobs into aux.imageCache.put without deleting valid user images and unlinks evicted blobs', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-img-aux-test-'));
  const posixFilesDir = tempDir.replaceAll('\\', '/');
  const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');

  try {
    // Prepare pre-existing images-v2 text chapter + blob on disk.
    const chapter = { sourceId: 'src-img', bookId: 'book-img', chapterIndex: 2, contentVersion: 'cv-1' };
    const imageUrl = 'https://cdn.example.com/pic/1.webp';
    const bHash = sha256(JSON.stringify([chapter.sourceId, chapter.bookId]));
    const vHash = sha256(chapter.contentVersion);
    const rHash = sha256(JSON.stringify([chapter.contentVersion, imageUrl, '']));
    const imagesV2Root = `${posixFilesDir}/reader-offline/images-v2`;
    const chapterDir = `${imagesV2Root}/${bHash}/${chapter.chapterIndex}/${vHash}`;
    mkdirSync(chapterDir, { recursive: true });
    const existingBytes = Uint8Array.from([1, 2, 3, 4, 5, 6]);
    const existingRelPath = `${bHash}/${chapter.chapterIndex}/${vHash}/${rHash}.bin`;
    const existingAbsPath = `${imagesV2Root}/${existingRelPath}`;
    writeFileSync(existingAbsPath, existingBytes);
    writeFileSync(
      `${chapterDir}/manifest.json`,
      JSON.stringify({
        formatVersion: 2,
        sourceId: chapter.sourceId,
        bookId: chapter.bookId,
        chapterIndex: chapter.chapterIndex,
        contentVersion: chapter.contentVersion,
        resourceHashes: [rHash],
        completedAt: 1000,
      }),
    );

    const cache = new ReadingImageDiskCache({ filesDir: posixFilesDir } as never);
    const auxCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const entries = new Map<string, Record<string, unknown>>();
    let policy: Record<string, unknown> = { maxBytes: 512 * 1024 * 1024, updatedAtMs: 0 };

    const markerPath = `${posixFilesDir}/reader-core/.aux-image-cache-backfilled.v1`;
    cache.attachAuxBackend({
      migrationMarkerPath: markerPath,
      async request(method: string, params: Record<string, unknown>) {
        auxCalls.push({ method, params });
        if (method === 'aux.imageCache.policy.get') {
          return { data: policy };
        }
        if (method === 'aux.imageCache.policy.set') {
          policy = { ...params, updatedAtMs: Date.now() };
          return { data: policy };
        }
        if (method === 'aux.imageCache.put') {
          const key = String(params['cacheKey']);
          const existing = entries.get(key);
          const next = {
            ...params,
            createdAtMs: existing?.['createdAtMs'] ?? params['nowMs'] ?? Date.now(),
            lastAccessedAtMs: params['nowMs'] ?? Date.now(),
            accessCount: Number(existing?.['accessCount'] ?? 0) + 1,
          };
          entries.set(key, next);
          return { data: { entry: next } };
        }
        if (method === 'aux.imageCache.get') {
          const key = String(params['cacheKey']);
          const found = entries.get(key) ?? null;
          if (found !== null && params['touch'] !== false) {
            found['lastAccessedAtMs'] = params['nowMs'] ?? Date.now();
            found['accessCount'] = Number(found['accessCount'] ?? 0) + 1;
          }
          return { data: { entry: found } };
        }
        if (method === 'aux.imageCache.delete') {
          const evictedPaths: string[] = [];
          for (const [k, entry] of Array.from(entries.entries())) {
            const matchKey = params['cacheKey'] === undefined || k === params['cacheKey'];
            const matchSource = params['sourceId'] === undefined || entry['sourceId'] === params['sourceId'];
            const matchBook = params['bookId'] === undefined || entry['bookId'] === params['bookId'];
            const matchChapter = params['chapterIndex'] === undefined || entry['chapterIndex'] === params['chapterIndex'];
            if ((params['clearAll'] === true || (matchKey && matchSource && matchBook && matchChapter)) &&
              (params['includePinned'] === true || entry['pinned'] !== true)) {
              entries.delete(k);
              evictedPaths.push(String(entry['relativeBlobPath']));
            }
          }
          return { data: { removedCount: evictedPaths.length, freedBytes: 0, evictedEntries: [], evictedBlobPaths: evictedPaths, remainingBytes: 0, remainingEntries: entries.size } };
        }
        if (method === 'aux.imageCache.evict') {
          const evictedPaths: string[] = [];
          for (const [k, entry] of Array.from(entries.entries())) {
            if (entry['pinned'] !== true) {
              entries.delete(k);
              evictedPaths.push(String(entry['relativeBlobPath']));
              break;
            }
          }
          return { data: { removedCount: evictedPaths.length, freedBytes: 6, evictedEntries: [], evictedBlobPaths: evictedPaths, remainingBytes: 0, remainingEntries: entries.size } };
        }
        if (method === 'aux.imageCache.stats') {
          return { data: { totalEntries: entries.size, pinnedEntries: 0, totalBytes: 0, pinnedBytes: 0, policy } };
        }
        throw new Error(`Unexpected aux method: ${method}`);
      },
    });

    // 1. Backfill registers existing disk blob without deleting it.
    await cache.ensureAuxBackfilled();
    assert.ok(entries.has(existingRelPath), 'existing images-v2 blob must be backfilled into aux.imageCache.put');
    assert.equal(existsSync(existingAbsPath), true, 'backfill must never delete valid offline image');
    assert.equal(existsSync(markerPath), true, 'backfill sentinel must be written');

    // 2. loadResource reads bytes and routes aux.imageCache.get.
    const loaded = await cache.loadResource({ ...chapter, imageUrl });
    assert.deepEqual(Uint8Array.from(loaded ?? []), existingBytes);
    assert.ok(auxCalls.some((c) => c.method === 'aux.imageCache.get' && c.params['cacheKey'] === existingRelPath));

    // 3. storeResource writes new blob via BlobFileStore and calls aux.imageCache.put.
    const newUrl = 'https://cdn.example.com/pic/2.webp';
    const newBytes = Uint8Array.from([10, 20, 30, 40]);
    await cache.storeResource({ ...chapter, imageUrl: newUrl }, newBytes);
    const newRHash = sha256(JSON.stringify([chapter.contentVersion, newUrl, '']));
    const newRelPath = `${bHash}/${chapter.chapterIndex}/${vHash}/${newRHash}.bin`;
    assert.ok(entries.has(newRelPath));
    assert.equal(existsSync(`${imagesV2Root}/${newRelPath}`), true);

    // 4. aux.imageCache.evict unlinks returned evictedBlobPaths on disk.
    const evicted = await cache.evictAuxImageCache({ maxBytes: 1 });
    assert.equal(evicted.removedCount, 1);
    assert.equal(existsSync(existingAbsPath), false, 'evicted blob must be unlinked from disk');
    assert.equal(existsSync(`${imagesV2Root}/${newRelPath}`), true, 'non-evicted blob must remain');

    cache.close();
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('ReaderRuntimeStartup wires auxDbPath and cookieMasterKeyHex into Core RuntimeConfig', () => {
  const startupSource = readFileSync(
    new URL('../../entry/src/main/ets/app/ReaderRuntimeStartup.ts', import.meta.url),
    'utf8',
  );
  assert.match(startupSource, /auxDbPath/);
  assert.match(startupSource, /device_aux\.db/);
  assert.match(startupSource, /cookieMasterKeyHex/);
});

test('ReadingImageAuxStorage persists pending unlinks across skipped/failed unlinks, validates backfill ownership, and retries on transient metadata read errors', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-img-aux-integrity-'));
  const posixFilesDir = tempDir.replaceAll('\\', '/');
  const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
  const failReadPaths = new Set<string>();
  const failUnlinkPaths = new Set<string>();
  (globalThis as Record<string, unknown>)['__testFailReadPaths'] = failReadPaths;
  (globalThis as Record<string, unknown>)['__testFailUnlinkPaths'] = failUnlinkPaths;

  try {
    const imagesV2Root = `${posixFilesDir}/reader-offline/images-v2`;
    const chapter = { sourceId: 'src-a', bookId: 'book-a', chapterIndex: 1, contentVersion: 'v1' };
    const bHash = sha256(JSON.stringify([chapter.sourceId, chapter.bookId]));
    const vHash = sha256(chapter.contentVersion);
    const validUrl = 'https://cdn.example.com/valid.webp';
    const validHash = sha256(JSON.stringify([chapter.contentVersion, validUrl, '']));
    const unlistedHash = sha256('unlisted-file');
    const chapterDir = `${imagesV2Root}/${bHash}/${chapter.chapterIndex}/${vHash}`;
    mkdirSync(chapterDir, { recursive: true });
    writeFileSync(`${chapterDir}/${validHash}.bin`, Uint8Array.from([1, 2, 3, 4]));
    writeFileSync(`${chapterDir}/${unlistedHash}.bin`, Uint8Array.from([9, 9, 9]));
    writeFileSync(
      `${chapterDir}/text-identity.json`,
      JSON.stringify({
        formatVersion: 2,
        cacheOwner: 'reader-text-images-v2',
        sourceId: chapter.sourceId,
        bookId: chapter.bookId,
        chapterIndex: chapter.chapterIndex,
        contentVersion: chapter.contentVersion,
        resourceHashes: [validHash],
        completedAt: 0,
      }),
    );

    // Corrupt text-identity.json in another directory should be skipped without blocking backfill.
    const corruptDir = `${imagesV2Root}/${sha256('corrupt')}/0/${sha256('cv')}`;
    mkdirSync(corruptDir, { recursive: true });
    writeFileSync(`${corruptDir}/text-identity.json`, '{not-valid-json');

    // Unattributed directory with .bin but no manifest -> must be left untouched & NOT indexed.
    const orphanDir = `${imagesV2Root}/${sha256('orphan')}/0/${sha256('cv')}`;
    const orphanHash = sha256('orphan-bin');
    mkdirSync(orphanDir, { recursive: true });
    writeFileSync(`${orphanDir}/${orphanHash}.bin`, Uint8Array.from([7, 8]));

    const markerPath = `${posixFilesDir}/reader-core/.aux-image-cache-backfilled.v1`;
    const pendingUnlinksPath = `${posixFilesDir}/reader-core/.aux-image-pending-unlinks.json`;
    const indexed = new Map<string, Record<string, unknown>>();
    const aux = new ReadingImageAuxStorage();
    aux.attach({
      migrationMarkerPath: markerPath,
      pendingUnlinksPath,
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'aux.imageCache.policy.get') {
          return { data: { maxBytes: 512 * 1024 * 1024, updatedAtMs: 0 } };
        }
        if (method === 'aux.imageCache.policy.set') {
          return { data: { ...params, updatedAtMs: 1 } };
        }
        if (method === 'aux.imageCache.get') {
          return { data: { entry: indexed.get(String(params['cacheKey'])) ?? null } };
        }
        if (method === 'aux.imageCache.put') {
          indexed.set(String(params['cacheKey']), params);
          return { data: { entry: params } };
        }
        if (method === 'aux.imageCache.evict') {
          const evictedPaths = Array.from(indexed.keys());
          indexed.clear();
          return {
            data: {
              removedCount: evictedPaths.length,
              freedBytes: 4,
              evictedBlobPaths: evictedPaths,
              remainingBytes: 0,
              remainingEntries: 0,
            },
          };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    });

    // Finding #7: Transient EIO on text-identity.json aborts backfill WITHOUT marking marker.
    const textIdentityPath = `${chapterDir}/text-identity.json`;
    failReadPaths.add(textIdentityPath);
    await assert.rejects(
      () => aux.ensureBackfilled(imagesV2Root, () => true, async () => undefined, 512 * 1024 * 1024),
      /EIO/,
    );
    assert.equal(existsSync(markerPath), false, 'backfill marker must NOT be written on transient I/O failure');

    // Recover read error -> valid owned blob is indexed; unlisted & orphan .bin are NOT indexed or deleted.
    failReadPaths.delete(textIdentityPath);
    await aux.ensureBackfilled(imagesV2Root, () => true, async () => undefined, 512 * 1024 * 1024);
    assert.equal(existsSync(markerPath), true);
    const validRel = `${bHash}/${chapter.chapterIndex}/${vHash}/${validHash}.bin`;
    const unlistedRel = `${bHash}/${chapter.chapterIndex}/${vHash}/${unlistedHash}.bin`;
    const orphanRel = `${sha256('orphan')}/0/${sha256('cv')}/${orphanHash}.bin`;
    assert.equal(indexed.has(validRel), true);
    assert.equal(indexed.has(unlistedRel), false, 'unlisted .bin must not enter evictable index');
    assert.equal(indexed.has(orphanRel), false, 'unattributed .bin must not enter evictable index');
    assert.equal(existsSync(`${chapterDir}/${unlistedHash}.bin`), true);
    assert.equal(existsSync(`${orphanDir}/${orphanHash}.bin`), true);

    // Finding #6: Skipped (canUnlink=false) or failed unlink persists pending journal & retries on restart.
    const validAbs = `${imagesV2Root}/${validRel}`;
    failUnlinkPaths.add(validAbs);
    await aux.evictEntries(
      { maxBytes: 1 },
      imagesV2Root,
      async (absPath: string) => {
        if (failUnlinkPaths.has(absPath)) {
          throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
        }
        rmSync(absPath, { force: true });
      },
    );
    assert.equal(existsSync(validAbs), true, 'blob remains when unlink failed');
    assert.equal(existsSync(pendingUnlinksPath), true, 'pending unlink journal must be persisted outside images-v2');

    // Simulate restart with fresh ReadingImageAuxStorage instance and unlocked file -> drains pending unlink!
    failUnlinkPaths.delete(validAbs);
    const auxRestarted = new ReadingImageAuxStorage();
    auxRestarted.attach({
      migrationMarkerPath: markerPath,
      pendingUnlinksPath,
      async request() {
        return { data: {} };
      },
    });
    await auxRestarted.ensureBackfilled(
      imagesV2Root,
      () => true,
      async () => undefined,
      512 * 1024 * 1024,
      async (absPath: string) => { rmSync(absPath, { force: true }); },
    );
    assert.equal(existsSync(validAbs), false, 'pending unlink must drain after restart');
    assert.equal(existsSync(pendingUnlinksPath), false, 'pending unlink journal cleared after drain');
  } finally {
    delete (globalThis as Record<string, unknown>)['__testFailReadPaths'];
    delete (globalThis as Record<string, unknown>)['__testFailUnlinkPaths'];
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('ReadingImageDiskCache decouples file IO from aux sync, removes v1 before aux delete, and protects pinned manga on text clear', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-img-disk-aux-'));
  const posixFilesDir = tempDir.replaceAll('\\', '/');
  const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');

  try {
    const cache = new ReadingImageDiskCache({ filesDir: posixFilesDir } as never);
    const imagesV2Root = `${posixFilesDir}/reader-offline/images-v2`;
    const imagesV1Root = `${posixFilesDir}/reader-offline/images-v1`;
    const auxEntries = new Map<string, Record<string, unknown>>();
    const deleteCalls: Array<Record<string, unknown>> = [];
    let failAuxDataOps = true;

    cache.attachAuxBackend({
      migrationMarkerPath: `${posixFilesDir}/reader-core/.aux-image-cache-backfilled.v1`,
      pendingUnlinksPath: `${posixFilesDir}/reader-core/.aux-image-pending-unlinks.json`,
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'aux.imageCache.policy.get') {
          return { data: { maxBytes: 512 * 1024 * 1024, updatedAtMs: 0 } };
        }
        if (method === 'aux.imageCache.policy.set') {
          return { data: { ...params, updatedAtMs: 1 } };
        }
        if (failAuxDataOps && (method === 'aux.imageCache.put' || method === 'aux.imageCache.get' || method === 'aux.imageCache.delete')) {
          throw new Error('aux index busy');
        }
        if (method === 'aux.imageCache.put') {
          auxEntries.set(String(params['cacheKey']), params);
          return { data: { entry: params } };
        }
        if (method === 'aux.imageCache.get') {
          const found = auxEntries.get(String(params['cacheKey'])) ?? null;
          return { data: { entry: found } };
        }
        if (method === 'aux.imageCache.delete') {
          deleteCalls.push(params);
          const key = params['cacheKey'];
          if (typeof key === 'string') {
            auxEntries.delete(key);
            return { data: { removedCount: 1, freedBytes: 0, evictedBlobPaths: [key], remainingBytes: 0, remainingEntries: auxEntries.size } };
          }
          return { data: { removedCount: 0, freedBytes: 0, evictedBlobPaths: [], remainingBytes: 0, remainingEntries: auxEntries.size } };
        }
        throw new Error(`Unexpected aux method ${method}`);
      },
    });

    // Finding #9: storeResource & loadResource succeed even when aux.imageCache.* fails, and flush pending sync on recovery.
    const textCh = { sourceId: 'src-m', bookId: 'book-m', chapterIndex: 0, contentVersion: 'v1' };
    const textUrl = 'https://cdn.example.com/text-page.webp';
    const textBytes = Uint8Array.from([11, 22, 33, 44]);
    await cache.storeResource({ ...textCh, imageUrl: textUrl }, textBytes);
    const loadedBytes = await cache.loadResource({ ...textCh, imageUrl: textUrl });
    assert.deepEqual(Uint8Array.from(loadedBytes ?? []), textBytes);

    // Pre-existing v1 copy for removeResource check (Finding #10).
    const revCh = { sourceId: 'src-rev', bookId: 'book-rev', chapterIndex: 0, contentVersion: 'cv-rev' };
    const revUrl = 'https://cdn.example.com/revoke.webp';
    const revBytes = Uint8Array.from([5, 6, 7]);
    await cache.storeResource({ ...revCh, imageUrl: revUrl }, revBytes);
    const v1BookDir = `${imagesV1Root}/${sha256(`${revCh.sourceId}\u0000${revCh.bookId}`)}/${revCh.chapterIndex}`;
    const v1Hash = sha256(`${revCh.contentVersion}\u0000${revUrl}\u0000`);
    mkdirSync(v1BookDir, { recursive: true });
    writeFileSync(`${v1BookDir}/${v1Hash}.bin`, revBytes);
    writeFileSync(
      `${v1BookDir}/manifest.json`,
      JSON.stringify({
        formatVersion: 1,
        sourceId: revCh.sourceId,
        bookId: revCh.bookId,
        chapterIndex: revCh.chapterIndex,
        contentVersion: revCh.contentVersion,
        resourceHashes: [v1Hash],
        completedAt: 1,
      }),
    );

    // Finding #10: removeResource succeeds and deletes BOTH v2 and v1 even while aux.imageCache.delete fails!
    await cache.removeResource({ ...revCh, imageUrl: revUrl });
    assert.equal(existsSync(`${v1BookDir}/${v1Hash}.bin`), false, 'v1 blob must be deleted before/independently of aux delete');
    assert.equal(await cache.loadResource({ ...revCh, imageUrl: revUrl }), undefined, 'removed resource must not resurrect from v1');

    // Recover aux index & flush pending operations by storing a pinned manga entry for the same (src-m, book-m).
    failAuxDataOps = false;
    const pinnedMangaRel = `${sha256(JSON.stringify(['src-m', 'book-m']))}/.manga/hash/pinned.bin`;
    auxEntries.set(pinnedMangaRel, { cacheKey: pinnedMangaRel, sourceId: 'src-m', bookId: 'book-m', chapterIndex: 0, pinned: true });
    const anotherTextUrl = 'https://cdn.example.com/text-page-2.webp';
    await cache.storeResource({ ...textCh, imageUrl: anotherTextUrl }, Uint8Array.from([55, 66]));

    const bHashM = sha256(JSON.stringify(['src-m', 'book-m']));
    const vHashM = sha256('v1');
    const textRel1 = `${bHashM}/0/${vHashM}/${sha256(JSON.stringify(['v1', textUrl, '']))}.bin`;
    const textRel2 = `${bHashM}/0/${vHashM}/${sha256(JSON.stringify(['v1', anotherTextUrl, '']))}.bin`;
    assert.equal(auxEntries.has(textRel1), true, 'deferred aux put from earlier failure must flush on recovery');

    // Findings #11 & #12: clearChapter and clearBook(manga=false) must ONLY delete exact text keys, never pinned manga!
    deleteCalls.length = 0;
    await cache.clearChapter('src-m', 'book-m', 0);
    await cache.clearBook('src-m', 'book-m', false);
    assert.equal(auxEntries.has(pinnedMangaRel), true, 'pinned manga entry must remain intact after text clear');
    assert.equal(auxEntries.has(textRel1), false);
    assert.equal(auxEntries.has(textRel2), false);
    assert.equal(
      deleteCalls.some((p) => p['cacheKey'] === undefined && p['includePinned'] === true),
      false,
      'text clear must NEVER issue broad includePinned:true aux delete by sourceId/bookId/chapterIndex',
    );
    cache.close();
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('removeMangaGrantOps reports removed=true when physical files delete cleanly despite aux failure, and StoragePolicyOps falls back and avoids divergence', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-img-policy-manga-'));
  const posixFilesDir = tempDir.replaceAll('\\', '/');
  const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');

  try {
    // Finding #13: removeMangaGrantOps reports removed=true even if aux delete throws after physical removal.
    const imagesV2Root = `${posixFilesDir}/reader-offline/images-v2`;
    const bHash = sha256(JSON.stringify(['src-mg', 'book-mg']));
    const mangaDir = `${imagesV2Root}/${bHash}/.manga/${sha256('ch-1')}/${sha256('mv1')}`;
    mkdirSync(mangaDir, { recursive: true });
    const blobPath = `${mangaDir}/${sha256('p0')}.bin`;
    const identityPath = `${mangaDir}/manga-identity.json`;
    writeFileSync(blobPath, Uint8Array.from([1, 2, 3]));
    writeFileSync(
      identityPath,
      JSON.stringify({
        formatVersion: 2,
        cacheOwner: 'reading-manga-image',
        sourceId: 'src-mg',
        bookId: 'book-mg',
        chapterId: 'ch-1',
        contentVersion: 'mv1',
        storageClass: 'original',
        pages: [{ pageIndex: 0, fileHash: sha256('p0'), byteSize: 3 }],
        updatedAt: 1,
      }),
    );

    const grant = { sourceId: 'src-mg', bookId: 'book-mg', chapterId: 'ch-1', contentVersion: 'mv1', grantToken: 'g-1' };
    let completedRemoved: boolean | undefined;
    const removed = await removeMangaGrantOps(
      {
        filesDir: () => posixFilesDir,
        rootDirectory: () => imagesV2Root,
        legacyRootDirectory: () => `${posixFilesDir}/reader-offline/images-v1`,
        state: {
          closed: false,
          configuredCacheLimitBytes: undefined,
          configuredCleanupTtlSeconds: undefined,
          storagePolicyReady: undefined,
          mangaExpiryTask: undefined,
          mangaExpiryTaskTtlSeconds: undefined,
          mangaExpiryTaskScope: '',
          mangaLastForegroundCheck: 0,
          mangaStorageEpoch: 0,
          mangaInventoryRevision: 0,
          mangaRestoreRequests: 0,
          mangaRestoreBlocked: false,
          mangaReservedBytes: 0,
          mangaOrdinaryReservedBytes: 0,
          mangaOriginalReservedBytes: 0,
          mangaDerivedReservedBytes: 0,
        },
        mangaAuthority: () => ({
          async complete(_g: unknown, ok: boolean) { completedRemoved = ok; },
          async pending() { return []; },
        } as never),
        mangaExternal: () => undefined,
        mangaPhysicalKey: (s) => `${String(s.ino)}`,
        mangaStorageCapacity: async () => ({ freeBytes: 1e9, totalBytes: 4e9, systemReserveBytes: 1e8, cacheBudgetBytes: 5e8 }),
        enqueueMangaPolicy: async (op) => op(),
        enqueueBookMutation: async (_k, work) => work(),
        hasInFlightWrite: () => false,
        hasBookMutationTail: () => false,
        hasMangaBusy: () => false,
        hasMangaEvicting: () => true,
        getMangaEvicting: () => grant as never,
        setMangaEvicting: () => {},
        deleteMangaEvicting: () => {},
        snapshotMangaEvicting: () => [],
        hasMangaClaiming: () => false,
        addMangaClaiming: () => {},
        deleteMangaClaiming: () => {},
        removeVerifiedDigest: () => {},
        unlinkIfPresent: async (p) => { rmSync(p, { force: true }); },
        deleteAuxCachePaths: async () => { throw new Error('aux delete failed'); },
      },
      grant as never,
    );
    assert.equal(removed, true);
    assert.equal(completedRemoved, true, 'authority.complete must receive true after physical manga removal');
    assert.equal(existsSync(blobPath), false);
    assert.equal(existsSync(identityPath), false);

    // Findings #14 & #15: StoragePolicyOps falls back on aux.getPolicy failure, retries later, and keeps policy consistent on setPolicy failure.
    const offlineDir = `${posixFilesDir}/reader-offline`;
    mkdirSync(offlineDir, { recursive: true });
    const policyJsonPath = `${offlineDir}/storage-policy.json`;
    writeFileSync(policyJsonPath, JSON.stringify({ version: 1, limitMb: 512, cleanupAfterDays: 7 }));

    const state = {
      closed: false,
      configuredCacheLimitBytes: undefined,
      configuredCleanupTtlSeconds: undefined,
      storagePolicyReady: undefined,
      mangaExpiryTask: undefined,
      mangaExpiryTaskTtlSeconds: undefined,
      mangaExpiryTaskScope: '',
      mangaLastForegroundCheck: 0,
      mangaStorageEpoch: 0,
      mangaInventoryRevision: 0,
      mangaRestoreRequests: 0,
      mangaRestoreBlocked: false,
      mangaReservedBytes: 0,
      mangaOrdinaryReservedBytes: 0,
      mangaOriginalReservedBytes: 0,
      mangaDerivedReservedBytes: 0,
    };
    const aux = new ReadingImageAuxStorage();
    let failGet = true;
    let failSet = true;
    let coreMaxBytes = 256 * 1024 * 1024;
    let coreMaxAgeMs = 14 * 24 * 60 * 60 * 1000;
    aux.attach({
      async request(method: string) {
        if (method === 'aux.imageCache.policy.get') {
          if (failGet) throw new Error('policy get transient failure');
          return { data: { maxBytes: coreMaxBytes, maxAgeMs: coreMaxAgeMs, updatedAtMs: 100 } };
        }
        if (method === 'aux.imageCache.policy.set') {
          if (failSet) throw new Error('policy set failure');
          return { data: { maxBytes: coreMaxBytes, maxAgeMs: coreMaxAgeMs, updatedAtMs: 200 } };
        }
        throw new Error(`Unexpected ${method}`);
      },
    });
    const policyCtx = {
      filesDir: () => posixFilesDir,
      state,
      auxStorage: () => aux,
      enqueueMangaPolicy: async (op: () => Promise<void>) => op(),
      writeAtomicBytes: async (p: string, bytes: Uint8Array) => { writeFileSync(p, bytes); },
    } as never;

    // Finding #14: First load falls back to storage-policy.json (512MB, 7d) and clears storagePolicyReady so next call retries Core.
    await loadStoragePolicyOps(policyCtx);
    assert.equal(state.configuredCacheLimitBytes, 512 * 1024 * 1024);
    assert.equal(state.configuredCleanupTtlSeconds, 7 * 24 * 60 * 60);
    assert.equal(state.storagePolicyReady, undefined, 'failed aux load must not cache storagePolicyReady forever');

    // Recover Core policy get -> subsequent load fetches Core policy (256MB, 14d).
    failGet = false;
    await loadStoragePolicyOps(policyCtx);
    assert.equal(state.configuredCacheLimitBytes, 256 * 1024 * 1024);
    assert.equal(state.configuredCleanupTtlSeconds, 14 * 24 * 60 * 60);

    // Finding #15: Failing aux.setPolicy must NOT overwrite storage-policy.json!
    await assert.rejects(
      () => persistStoragePolicyOps(policyCtx, 1024, 30),
      /policy set failure/,
    );
    const afterFailedPersist = JSON.parse(readFileSync(policyJsonPath, 'utf8')) as { limitMb: number; cleanupAfterDays: number };
    assert.equal(afterFailedPersist.limitMb, 512, 'storage-policy.json must stay unchanged when aux.setPolicy fails');
    assert.equal(afterFailedPersist.cleanupAfterDays, 7);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Chunked pending unlinks survive >64 KiB, version mismatch protects newer blobs, sequential manga pins on backfill, and partial evictions clean aux', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-img-aux-deep-'));
  const posixFilesDir = tempDir.replaceAll('\\', '/');
  const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
  const failReadPaths = new Set<string>();
  (globalThis as Record<string, unknown>)['__testFailReadPaths'] = failReadPaths;

  try {
    const imagesV2Root = `${posixFilesDir}/reader-offline/images-v2`;
    const aux = new ReadingImageAuxStorage();
    const indexed = new Map<string, Record<string, unknown>>();
    const markerPath = `${posixFilesDir}/reader-core/.aux-image-cache-backfilled.v1`;
    const pendingUnlinksPath = `${posixFilesDir}/reader-core/.aux-image-pending-unlinks.json`;

    // Finding #7 + #9: Sequential-layout manga directory + corrupt resourceHashes:null manifest + transient EIO manifest.
    const seqChapter = { sourceId: 'src-seq', bookId: 'book-seq', chapterIndex: 3, contentVersion: 'sv1' };
    const seqBookHash = sha256(JSON.stringify([seqChapter.sourceId, seqChapter.bookId]));
    const seqVerHash = sha256(seqChapter.contentVersion);
    const seqDir = `${imagesV2Root}/${seqBookHash}/${seqChapter.chapterIndex}/${seqVerHash}`;
    const seqPageHash = sha256('seq-page-0');
    mkdirSync(seqDir, { recursive: true });
    writeFileSync(`${seqDir}/${seqPageHash}.bin`, Uint8Array.from([1, 2, 3, 4, 5]));
    const seqManifestPath = `${seqDir}/manifest.json`;
    writeFileSync(
      seqManifestPath,
      JSON.stringify({
        formatVersion: 2,
        manga: true,
        sourceId: seqChapter.sourceId,
        bookId: seqChapter.bookId,
        chapterIndex: seqChapter.chapterIndex,
        contentVersion: seqChapter.contentVersion,
        resourceHashes: [seqPageHash],
        completedAt: 100,
      }),
    );

    const nullHashesDir = `${imagesV2Root}/${sha256(JSON.stringify(['src-bad', 'book-bad']))}/.manga/${sha256('c0')}/${sha256('v0')}`;
    mkdirSync(nullHashesDir, { recursive: true });
    writeFileSync(
      `${nullHashesDir}/manifest.json`,
      JSON.stringify({
        formatVersion: 2,
        manga: true,
        sourceId: 'src-bad',
        bookId: 'book-bad',
        chapterId: 'c0',
        chapterIndex: 0,
        contentVersion: 'v0',
        resourceHashes: null,
        completedAt: 100,
      }),
    );

    // Findings #5 & #6: Create >420 pending-unlink blobs (>80 KiB serialized paths) + 1 version-replaced blob.
    const bulkRelPaths: string[] = [];
    const bulkDir = `${imagesV2Root}/bulk-evict`;
    mkdirSync(bulkDir, { recursive: true });
    for (let i = 0; i < 420; i += 1) {
      const name = `blob-${String(i).padStart(4, '0')}-${'a'.repeat(120)}.bin`;
      const rel = `bulk-evict/${name}`;
      writeFileSync(`${imagesV2Root}/${rel}`, Uint8Array.from([i & 0xff, 1, 2]));
      bulkRelPaths.push(rel);
    }
    const replacedRel = bulkRelPaths[0];
    const replacedAbs = `${imagesV2Root}/${replacedRel}`;

    let failAllUnlinks = true;
    aux.attach({
      migrationMarkerPath: markerPath,
      pendingUnlinksPath,
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'aux.imageCache.policy.get') {
          return { data: { maxBytes: 512 * 1024 * 1024, updatedAtMs: 0 } };
        }
        if (method === 'aux.imageCache.get') {
          return { data: { entry: indexed.get(String(params['cacheKey'])) ?? null } };
        }
        if (method === 'aux.imageCache.put') {
          indexed.set(String(params['cacheKey']), params);
          return { data: { entry: params } };
        }
        if (method === 'aux.imageCache.evict') {
          return {
            data: {
              removedCount: bulkRelPaths.length,
              freedBytes: bulkRelPaths.length * 3,
              evictedEntries: bulkRelPaths.map((rel) => ({ cacheKey: rel, relativeBlobPath: rel, byteSize: 3 })),
              evictedBlobPaths: bulkRelPaths,
              remainingBytes: 0,
              remainingEntries: 0,
            },
          };
        }
        throw new Error(`Unexpected ${method}`);
      },
    });

    // Finding #8: Transient EIO on sequential-layout manifest.json aborts backfill WITHOUT marking marker.
    failReadPaths.add(seqManifestPath);
    await assert.rejects(
      () => aux.ensureBackfilled(imagesV2Root, () => true, async () => undefined, 512 * 1024 * 1024),
      /EIO/,
    );
    assert.equal(existsSync(markerPath), false, 'EIO on manifest.json must abort backfill without writing marker');
    failReadPaths.delete(seqManifestPath);

    // Retry backfill: sequential manga is indexed as pinned:true; resourceHashes:null is skipped cleanly!
    await aux.ensureBackfilled(imagesV2Root, () => true, async () => undefined, 512 * 1024 * 1024);
    const seqRel = `${seqBookHash}/${seqChapter.chapterIndex}/${seqVerHash}/${seqPageHash}.bin`;
    assert.equal(indexed.get(seqRel)?.['pinned'], true, 'sequential-layout manga must backfill as pinned: true');

    // Finding #6: Fail unlinks for >420 paths (>64 KiB total) -> chunked journal survives restart.
    await aux.evictEntries(
      { maxBytes: 1 },
      imagesV2Root,
      async (absPath: string) => {
        if (failAllUnlinks) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
        rmSync(absPath, { force: true });
      },
    );
    assert.equal(existsSync(pendingUnlinksPath), true);

    // Finding #5: Replace bulkRelPaths[0] with a newer version (different size/mtime) before restart drain!
    writeFileSync(replacedAbs, Uint8Array.from([9, 9, 9, 9, 9, 9, 9, 9]));
    failAllUnlinks = false;
    const auxRestarted = new ReadingImageAuxStorage();
    auxRestarted.attach({
      migrationMarkerPath: markerPath,
      pendingUnlinksPath,
      async request() { return { data: {} }; },
    });
    await auxRestarted.drainPendingUnlinks(
      imagesV2Root,
      async (absPath: string) => { rmSync(absPath, { force: true }); },
    );
    assert.equal(existsSync(replacedAbs), true, 'newer file version at same path must NOT be deleted by stale pending unlink');
    assert.equal(existsSync(`${imagesV2Root}/${bulkRelPaths[419]}`), false, 'all >420 unchanged pending unlinks must drain across restart chunks');
    assert.equal(existsSync(pendingUnlinksPath), false);

    // Finding #13: Partial removeMangaGrantOps failure (2nd blob EBUSY) STILL syncs 1st unlinked blob to aux!
    const mgHash = sha256(JSON.stringify(['src-pmg', 'book-pmg']));
    const pmgDir = `${imagesV2Root}/${mgHash}/.manga/${sha256('ch-p')}/${sha256('mv1')}`;
    mkdirSync(pmgDir, { recursive: true });
    const f1 = `${pmgDir}/${sha256('p1')}.bin`;
    const f2 = `${pmgDir}/${sha256('p2')}.bin`;
    writeFileSync(f1, Uint8Array.from([1]));
    writeFileSync(f2, Uint8Array.from([2]));
    writeFileSync(
      `${pmgDir}/manga-identity.json`,
      JSON.stringify({
        formatVersion: 2,
        cacheOwner: 'reading-manga-image',
        sourceId: 'src-pmg',
        bookId: 'book-pmg',
        chapterId: 'ch-p',
        contentVersion: 'mv1',
        storageClass: 'original',
        pages: [
          { pageIndex: 0, fileHash: sha256('p1'), byteSize: 1 },
          { pageIndex: 1, fileHash: sha256('p2'), byteSize: 1 },
        ],
        updatedAt: 1,
      }),
    );
    const auxDeletedPaths: string[] = [];
    const physicallyUnlinked: string[] = [];
    let pmgCompleted: boolean | undefined;
    const pmgRemoved = await removeMangaGrantOps(
      {
        filesDir: () => posixFilesDir,
        rootDirectory: () => imagesV2Root,
        legacyRootDirectory: () => `${posixFilesDir}/reader-offline/images-v1`,
        state: {
          closed: false, configuredCacheLimitBytes: undefined, configuredCleanupTtlSeconds: undefined,
          storagePolicyReady: undefined, mangaExpiryTask: undefined, mangaExpiryTaskTtlSeconds: undefined,
          mangaExpiryTaskScope: '', mangaLastForegroundCheck: 0, mangaStorageEpoch: 0,
          mangaInventoryRevision: 0, mangaRestoreRequests: 0, mangaRestoreBlocked: false,
          mangaReservedBytes: 0, mangaOrdinaryReservedBytes: 0, mangaOriginalReservedBytes: 0, mangaDerivedReservedBytes: 0,
        },
        mangaAuthority: () => ({
          async complete(_g: unknown, ok: boolean) { pmgCompleted = ok; },
          async pending() { return []; },
        } as never),
        mangaExternal: () => undefined,
        mangaPhysicalKey: (s) => `${String(s.ino)}`,
        mangaStorageCapacity: async () => ({ freeBytes: 1e9, totalBytes: 4e9, systemReserveBytes: 1e8, cacheBudgetBytes: 5e8 }),
        enqueueMangaPolicy: async (op) => op(),
        enqueueBookMutation: async (_k, work) => work(),
        hasInFlightWrite: () => false,
        hasBookMutationTail: () => false,
        hasMangaBusy: () => false,
        hasMangaEvicting: () => true,
        getMangaEvicting: () => ({ sourceId: 'src-pmg', bookId: 'book-pmg', chapterId: 'ch-p', contentVersion: 'mv1', grantToken: 'g-p' } as never),
        setMangaEvicting: () => {},
        deleteMangaEvicting: () => {},
        snapshotMangaEvicting: () => [],
        hasMangaClaiming: () => false,
        addMangaClaiming: () => {},
        deleteMangaClaiming: () => {},
        removeVerifiedDigest: () => {},
        unlinkIfPresent: async (p) => {
          if (physicallyUnlinked.length === 1) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
          rmSync(p, { force: true });
          physicallyUnlinked.push(p);
        },
        deleteAuxCachePaths: async (paths) => { auxDeletedPaths.push(...paths); },
      },
      { sourceId: 'src-pmg', bookId: 'book-pmg', chapterId: 'ch-p', contentVersion: 'mv1', grantToken: 'g-p' } as never,
    );
    assert.equal(pmgRemoved, false);
    assert.equal(pmgCompleted, false);
    assert.equal(physicallyUnlinked.length, 1);
    assert.equal(auxDeletedPaths.includes(physicallyUnlinked[0]), true, 'already-unlinked blob must still be cleaned from aux on partial failure');

    // Findings #14 & #15: Scoped maintenance does NOT call global aux evict; clearMangaRebuildableCacheOps preserves skipped active-write paths!
    const policyCalls: string[] = [];
    const activeRel = 'active-book/0/v/active.bin';
    mkdirSync(`${imagesV2Root}/active-book/0/v`, { recursive: true });
    writeFileSync(`${imagesV2Root}/${activeRel}`, Uint8Array.from([42]));
    const policyAux = new ReadingImageAuxStorage();
    policyAux.attach({
      migrationMarkerPath: markerPath,
      pendingUnlinksPath: `${posixFilesDir}/reader-core/.aux-image-pending-unlinks-2.json`,
      async request(method: string) {
        policyCalls.push(method);
        if (method === 'aux.imageCache.delete') {
          return {
            data: {
              removedCount: 1,
              freedBytes: 1,
              evictedEntries: [{ cacheKey: activeRel, relativeBlobPath: activeRel, byteSize: 1 }],
              evictedBlobPaths: [activeRel],
              remainingBytes: 0,
              remainingEntries: 0,
            },
          };
        }
        return { data: {} };
      },
    });
    const scopedCtx = {
      filesDir: () => posixFilesDir,
      rootDirectory: () => imagesV2Root,
      state: {
        closed: false, configuredCacheLimitBytes: undefined, configuredCleanupTtlSeconds: undefined,
        storagePolicyReady: Promise.resolve(), mangaExpiryTask: undefined, mangaExpiryTaskTtlSeconds: undefined,
        mangaExpiryTaskScope: '', mangaLastForegroundCheck: 0, mangaStorageEpoch: 0,
        mangaInventoryRevision: 0, mangaRestoreRequests: 0, mangaRestoreBlocked: false,
        mangaReservedBytes: 0, mangaOrdinaryReservedBytes: 0, mangaOriginalReservedBytes: 0, mangaDerivedReservedBytes: 0,
      },
      mangaAuthority: () => undefined,
      loadMangaStorageAuthority: async () => {},
      enqueueMangaPolicy: async <T>(op: () => Promise<T>) => op(),
      evictMangaCandidates: async () => {},
      mangaInventory: async () => [],
      mangaStorageCapacity: async () => ({ freeBytes: 1e9, totalBytes: 4e9, systemReserveBytes: 1e8, cacheBudgetBytes: 5e8 }),
      auxStorage: () => policyAux,
      unlinkIfPresent: async (p: string) => { rmSync(p, { force: true }); },
      hasInFlightWrite: (p: string) => p === `${imagesV2Root}/${activeRel}`,
    } as never;

    await maintainMangaStorageOps(scopedCtx, 'clear', { sourceId: 'src-a', bookId: 'book-a' });
    assert.equal(
      policyCalls.includes('aux.imageCache.evict'),
      false,
      'scoped maintainMangaStorageOps must NEVER trigger unscoped global aux.imageCache.evict',
    );

    await clearMangaRebuildableCacheOps(scopedCtx, { sourceId: 'src-a', bookId: 'book-a' });
    assert.equal(existsSync(`${imagesV2Root}/${activeRel}`), true, 'in-flight file must not be unlinked');
    assert.equal(
      existsSync(`${posixFilesDir}/reader-core/.aux-image-pending-unlinks-2.json`),
      true,
      'skipped in-flight write file must remain tracked in pending-unlinks journal rather than being dropped',
    );
  } finally {
    delete (globalThis as Record<string, unknown>)['__testFailReadPaths'];
    rmSync(tempDir, { recursive: true, force: true });
  }
});
