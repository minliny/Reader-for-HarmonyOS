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
      unlink: (path) => unlink(toFsPath(path)),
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
const { ReadingImageDiskCache } = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts'
);
hooks.deregister();

try {
  bindMangaAtomicPayloadReader(async (path: string) => new Uint8Array(readFileSync(path)));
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
