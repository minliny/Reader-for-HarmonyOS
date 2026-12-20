import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, truncate, writeFile, readdir, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { AsyncSerialLane } from '../../entry/src/main/ets/common/AsyncSerialLane.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { STRICT_OHOS_UTIL_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const counters = globalThis as typeof globalThis & { readerAtomicStatCount: number; readerAtomicListCount: number;
  readerBeforeAtomicStat?: (path: string) => Promise<void>; readerAtomicBeforeRename?: (path: string) => Promise<void> };
counters.readerAtomicStatCount = 0;
counters.readerAtomicListCount = 0;
(globalThis as Record<string, unknown>).__atomicPayloadFsHooks = {
  async beforeStat(path: string) {
    counters.readerAtomicStatCount++;
    await counters.readerBeforeAtomicStat?.(path);
  },
  beforeListFile() {
    counters.readerAtomicListCount++;
  },
  async beforeRename(_from: string, to: string) {
    await counters.readerAtomicBeforeRename?.(to);
  },
};

const harmonyPorts = new Map<string, string>([
  ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__atomicPayloadFsHooks', forbidAtomicReadFully: true })],
  ['@ohos.security.cryptoFramework', `
    import { createHash } from 'node:crypto';
    export default { createMd: () => {
      const hash = createHash('sha256');
      return { update: ({ data }) => hash.update(data), digest: () => ({ data: hash.digest() }) };
    } };
  `],
  ['@ohos.util', STRICT_OHOS_UTIL_STUB],
]);
const hooks = registerStrictHarmonyHooks({ specifiers: harmonyPorts });
const { ReadingImageDiskCache, MangaCacheCorruptResource, bindMangaAtomicPayloadReader, createAtomicPayloadReaderAdapter } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
hooks.deregister();

const workerPaths: string[] = [];
const workerLanes: string[] = [];
const largeManifestBytes = 32 * 1024 * 1024 + 1;
const runners = { pixels: new AsyncSerialLane(), metadata: new AsyncSerialLane(), maintenance: new AsyncSerialLane() };
let beforeWorkerRead: ((path: string, lane: string) => Promise<void>) | undefined;
const reader = createAtomicPayloadReaderAdapter((lane, path, expectedBytes, maximumBytes) => runners[lane].enqueue(async () => {
  workerPaths.push(path);
  workerLanes.push(lane);
  if (expectedBytes === largeManifestBytes) {
    assert.equal(maximumBytes, expectedBytes);
    throw new Error('LARGE_MANIFEST_REACHED_WORKER');
  }
  await beforeWorkerRead?.(path, lane);
  const bytes = await readFile(path);
  assert.equal(bytes.length, expectedBytes);
  assert.ok(bytes.length <= maximumBytes);
  return Uint8Array.from(bytes).buffer;
}));
bindMangaAtomicPayloadReader(reader);

async function withNovelChapter(work: (cache: InstanceType<typeof ReadingImageDiskCache>,
  chapter: { sourceId: string; bookId: string; chapterIndex: number; contentVersion: string },
  imageUrl: string, manifestPath: string, payloadPath: string, expected: Uint8Array) => Promise<void>): Promise<void> {
  workerPaths.length = 0;
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-atomic-test-'));
    const cache = new ReadingImageDiskCache({ filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
      { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 });
  try {
    const chapter = { sourceId: 'source', bookId: 'book', chapterIndex: 1, contentVersion: 'v1' };
    const imageUrl = 'https://fixture.invalid/example.png';
    const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
    const bookHash = sha256(JSON.stringify([chapter.sourceId, chapter.bookId]));
    const resourceHash = sha256(JSON.stringify([chapter.contentVersion, imageUrl, '']));
    const root = join(filesDir, 'reader-offline', 'images-v2');
    const directory = join(root, bookHash, String(chapter.chapterIndex), sha256(chapter.contentVersion));
    const manifestPath = join(directory, 'manifest.json');
    const payloadPath = join(directory, `${resourceHash}.bin`);
    const expected = Uint8Array.of(29, 7, 85);
    await mkdir(directory, { recursive: true });
    await mkdir(join(root, '.clear'));
    await writeFile(join(root, '.clear', `${bookHash}.pending.legacy-revoked`), 'cleared');
    await writeFile(manifestPath, JSON.stringify({ ...chapter, formatVersion: 2, resourceHashes: [resourceHash] }));
    await writeFile(payloadPath, expected);

    await work(cache, chapter, imageUrl, manifestPath, payloadPath, expected);
  } finally {
    cache.close();
    await rm(filesDir, { recursive: true, force: true });
  }
}

test('novel chapter images and their ownership manifests use the asynchronous AtomicFile port', async () => {
  await withNovelChapter(async (cache, chapter, imageUrl, manifestPath, payloadPath, expected) => {
    assert.equal(await cache.isChapterComplete(chapter), true);
    const loaded = await cache.loadResource({ ...chapter, imageUrl });
    assert.deepEqual(Uint8Array.from(loaded ?? []), expected);
    assert.deepEqual(workerPaths, [manifestPath, manifestPath, payloadPath]);
    assert.deepEqual(workerLanes.slice(-3), ['metadata', 'metadata', 'pixels']);
    const before = workerLanes.length;
    assert.deepEqual(Uint8Array.from(await cache.loadResource({ ...chapter, imageUrl, priority: 'background' }) ?? []), expected);
    assert.deepEqual(workerLanes.slice(before), ['maintenance', 'maintenance']);
  });
});

test('existing novel manifests above the image worker budget still reach the worker', async () => {
  await withNovelChapter(async (cache, chapter, imageUrl, manifestPath) => {
    // The stat and admission use the real size. The port stops before reading
    // the sparse fixture so the test allocates no large buffer.
    await truncate(manifestPath, largeManifestBytes);
    await assert.rejects(cache.loadResource({ ...chapter, imageUrl }), /LARGE_MANIFEST_REACHED_WORKER/);
  });
});

test('verified manga payload bytes are read once and returned to the decoder', async () => {
  workerPaths.length = 0;
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-manga-atomic-test-'));
    const cache = new ReadingImageDiskCache({ filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
      { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 });
  try {
    const chapter = { sourceId: 'source', bookId: 'book', chapterId: 'chapter', chapterIndex: 0,
      contentVersion: 'v1', mangaDecodeRevision: 'identity-v1' };
    const resourceRef = 'manga:mp1:' + '1'.repeat(64);
    const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
    const bookHash = sha256(JSON.stringify([chapter.sourceId, chapter.bookId]));
    const resourceHash = sha256(JSON.stringify(['manga-resource-v1', chapter.contentVersion, resourceRef]));
    const directory = join(filesDir, 'reader-offline', 'images-v2', bookHash, '.manga',
      sha256(chapter.chapterId), sha256(chapter.contentVersion));
    const payloadPath = join(directory, `${resourceHash}.bin`);
    const expected = Uint8Array.of(29, 7, 85);
    await mkdir(directory, { recursive: true });
    await writeFile(payloadPath, expected);
    await writeFile(`${payloadPath}.sha256`, sha256(expected));

    const load = () => cache.loadResource({ ...chapter, resourceRef, imageUrl: 'https://fixture.invalid/example.png' });
    assert.deepEqual(Uint8Array.from(await load() ?? []), expected);
    assert.deepEqual(workerPaths.slice().sort(), [payloadPath, `${payloadPath}.sha256`].sort());
    await writeFile(payloadPath, Uint8Array.of(37, 7, 85));
    await assert.rejects(load(), /MANGA_CACHE_RESOURCE_CORRUPT/);
  } finally {
    cache.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});


test('opening a v1 chapter migrates exact image bytes once, then cold reads resolve the v2 path', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-cache-migration-'));
  const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
  const chapter = { sourceId: 'source', bookId: 'a/book', chapterIndex: 2, contentVersion: 'chapter-v1' };
  const identity = { ...chapter, imageUrl: 'https://fixture.invalid/original.png' };
  const legacy = join(filesDir, 'reader-offline', 'images-v1', sha('source\u0000a/book'), '2');
  const v2 = join(filesDir, 'reader-offline', 'images-v2', sha('["source","a/book"]'), '2', sha('chapter-v1'));
  const oldKey = sha('chapter-v1\u0000https://fixture.invalid/original.png\u0000');
  const currentKey = sha('["chapter-v1","https://fixture.invalid/original.png",""]');
  const bytes = Uint8Array.of(55, 91, 9);
  const context = { filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0];
  const probe = { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 };
  const first = new ReadingImageDiskCache(context, probe);
  const reopened = new ReadingImageDiskCache(context, probe);
  try {
    await mkdir(legacy, { recursive: true });
    await writeFile(join(legacy, 'manifest.json'), JSON.stringify({ ...chapter, formatVersion: 1, resourceHashes: [oldKey] }));
    await writeFile(join(legacy, `${oldKey}.bin`), bytes);
    assert.equal(await first.loadResource({ ...identity, contentVersion: 'other' }), undefined);
    const prior = workerLanes.length;
    assert.deepEqual(Uint8Array.from(await first.loadResource(identity, undefined, true) ?? []), bytes);
    assert.deepEqual(workerLanes.slice(prior), ['maintenance', 'maintenance']);
    for (let attempt = 0; attempt < 100 && !await readFile(join(v2, `${currentKey}.bin`)).then(() => true, () => false); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    first.close();
    await rm(legacy, { recursive: true, force: true });
    assert.deepEqual(Uint8Array.from(await reopened.loadResource(identity) ?? []), bytes);
    assert.deepEqual(await readdir(v2).then(entries => entries.sort()), [`${currentKey}.bin`, 'text-identity.json'].sort());

    const oldGeneration = reopened.captureValidity(chapter.sourceId, chapter.bookId);
    await reopened.clearChapter(chapter.sourceId, chapter.bookId, chapter.chapterIndex);
    assert.equal(oldGeneration(), false);
    assert.equal(await reopened.loadResource(identity), undefined);
    assert.equal((await readdir(v2)).some(entry => entry.includes('.tmp-')), false);
  } finally {
    first.close(); reopened.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('a rejected atomic rename leaves the admitted text and manga bytes readable for retry', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-image-publish-'));
  const cache = new ReadingImageDiskCache({ filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 });
  const text = { sourceId: 'source', bookId: 'book', chapterIndex: 0, contentVersion: 'v2',
    imageUrl: 'https://fixture.invalid/image.png' };
  const manga = { ...text, chapterId: 'manga', mangaDecodeRevision: 'identity-v1', resourceRef: 'manga:mp1:' + '9'.repeat(64) };
  const initial = Uint8Array.of(1, 2, 3), update = Uint8Array.of(4, 5, 6);
  try {
    for (const identity of [text, manga]) {
      await cache.storeResource(identity, initial);
      counters.readerAtomicBeforeRename = async path => { if (path.endsWith('.bin')) throw new Error('publication denied'); };
      await assert.rejects(cache.storeResource(identity, update), /publication denied/);
      assert.deepEqual(Uint8Array.from(await cache.loadResource(identity) ?? []), initial);
      counters.readerAtomicBeforeRename = undefined;
      await cache.storeResource(identity, update);
      assert.deepEqual(Uint8Array.from(await cache.loadResource(identity) ?? []), update);
    }
  } finally {
    counters.readerAtomicBeforeRename = undefined;
    cache.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('cold cleanup accepts a deployed physical key and keeps the shared inode until its last alias is gone', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-image-ownership-'));
  const cache = new ReadingImageDiskCache({ filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 });
  const chapter = { sourceId: 'source', bookId: 'book', chapterIndex: 0, contentVersion: 'edition' };
  const identity = { ...chapter, imageUrl: 'https://fixture.invalid/image.png' };
  try {
    await cache.storeResource(identity, Uint8Array.of(11, 24, 37));
    const before = await cache.captureReadingStorageInventory();
    const file = before.files.find(entry => entry.path.endsWith('.bin'));
    assert.ok(file);
    assert.match(file.physicalKey, /:\d+$/);
    assert.ok(file.physicalKey.startsWith(filesDir + ':'));
    const shared = join(filesDir, 'reader-offline', 'images-v2', 'unattributed.bin');
    await link(file.path, shared);
    await cache.clearChapter(chapter.sourceId, chapter.bookId, chapter.chapterIndex, [file]);
    assert.equal(await cache.loadResource(identity), undefined);
    assert.deepEqual(await cache.readingStorageCleanupReceipt({ files: [file] }), { deletedFiles: 1, deletedBytes: 0 });
    assert.deepEqual(Uint8Array.from(await readFile(shared)), Uint8Array.of(11, 24, 37));
  } finally { cache.close(); await rm(filesDir, { recursive: true, force: true }); }
});

test('captured image clear keeps newer and replaced physical files in the same book', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-image-captured-clear-'));
  const cache = new ReadingImageDiskCache({ filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 });
  const chapter = { sourceId: 'source', bookId: 'book', chapterIndex: 0, contentVersion: 'edition' };
  const old = { ...chapter, imageUrl: 'https://fixture.invalid/old.png' };
  const replaced = { ...chapter, imageUrl: 'https://fixture.invalid/replaced.png' };
  const added = { ...chapter, imageUrl: 'https://fixture.invalid/new.png' };
  const scope = { sourceId: chapter.sourceId, bookId: chapter.bookId, manga: false };
  try {
    await cache.storeResource(old, Uint8Array.of(1, 2, 3));
    await cache.storeResource(replaced, Uint8Array.of(1, 2, 3));
    const captured = await cache.captureClearFiles(scope);
    await cache.storeResource(replaced, Uint8Array.of(4, 5, 6));
    await cache.storeResource(added, Uint8Array.of(7, 8, 9));
    await cache.clearCapturedFiles(scope, captured, () => true);
    assert.equal(await cache.loadResource(old), undefined);
    assert.deepEqual(Uint8Array.from(await cache.loadResource(replaced) ?? []), Uint8Array.of(4, 5, 6));
    assert.deepEqual(Uint8Array.from(await cache.loadResource(added) ?? []), Uint8Array.of(7, 8, 9));
  } finally { cache.close(); await rm(filesDir, { recursive: true, force: true }); }
});

test('manga cache clear reports physical deletions for the authorized book', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-manga-clear-'));
  const cache = new ReadingImageDiskCache({ filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 });
  const target = { sourceId: 'source', bookId: 'target', chapterId: 'manga', chapterIndex: 0,
    contentVersion: 'v1', mangaDecodeRevision: 'identity-v1', imageUrl: 'https://fixture.invalid/image.png',
    resourceRef: 'manga:mp1:' + '9'.repeat(64) };
  const other = { ...target, bookId: 'other' };
  const image = Uint8Array.of(1, 2, 3);
  try {
    await cache.storeResource(target, image);
    await cache.storeResource(other, image);
    const before = await cache.captureReadingStorageInventory();
    const owned = before.files.filter(file => file.owners.some(owner => owner.bookId === target.bookId));
    assert.ok(owned.length > 0);
    cache.setMangaStorageAuthority({
      async classify() { return 'cache'; },
      async candidates() { return [target, other]; },
      async claim(chapter) { return { ...chapter, grantToken: chapter.chapterId }; },
      async complete(_grant, removed) { assert.equal(removed, true); return removed; },
      async pending() { return []; },
    });
    const scope = { sourceId: target.sourceId, bookId: target.bookId, manga: true };
    const captured = await cache.captureClearFiles(scope);
    const pin = await cache.reserveExternalWrite(target, 100);
    try {
      await assert.rejects(cache.clearCapturedFiles(scope, captured, () => true), /READING_IMAGE_CLEAR_ASSETS_DEFERRED/);
      assert.deepEqual(Uint8Array.from(await cache.loadResource(target) ?? []), image);
    } finally { pin.release(); }
    assert.deepEqual(await cache.clearMangaRebuildableCache(target), {
      deletedFiles: owned.length, deletedBytes: owned.reduce((bytes, file) => bytes + file.size, 0),
    });
    assert.equal(await cache.loadResource(target), undefined);
    assert.deepEqual(Uint8Array.from(await cache.loadResource(other) ?? []), image);
  } finally { cache.close(); await rm(filesDir, { recursive: true, force: true }); }
});

test('a verified v2 ordinal image renders in place and joins an explicitly downloaded chapter', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-manga-ordinal-'));
  const cache = new ReadingImageDiskCache({ filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 });
  const digest = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex');
  const bytes = Uint8Array.of(1, 3, 5), resourceRef = 'manga:mp1:' + '4'.repeat(64);
  const chapter = { sourceId: 'source', bookId: 'book', chapterId: 'stable-chapter', chapterIndex: 2,
    contentVersion: 'old-manga', mangaDecodeRevision: 'identity-v1' };
  const key = digest(JSON.stringify(['manga-resource-v1', chapter.contentVersion, resourceRef]));
  const bookDir = join(filesDir, 'reader-offline', 'images-v2', digest('["source","book"]'));
  const ordinal = join(bookDir, String(chapter.chapterIndex), digest(chapter.contentVersion));
  try {
    await mkdir(ordinal, { recursive: true });
    await writeFile(join(ordinal, 'manifest.json'), JSON.stringify({ ...chapter, formatVersion: 2, manga: true,
      resourceHashes: [key], resourceDigests: { [key]: digest(bytes) } }));
    await writeFile(join(ordinal, `${key}.bin`), bytes);
    const original = { ...chapter, imageUrl: 'https://fixture.invalid/manga.png', resourceRef };
    assert.deepEqual(Uint8Array.from(await cache.loadResource(original) ?? []), bytes);
    assert.equal(await cache.isChapterComplete(chapter), true);
    assert.deepEqual(await readdir(bookDir), ['2']);
    const newImage = { ...original, resourceRef: 'manga:mp1:' + '5'.repeat(64) };
    await cache.storeResource(newImage, Uint8Array.of(2, 4, 6));
    assert.deepEqual(Uint8Array.from(await cache.loadResource(original, () => true, true) ?? []), bytes);
    await cache.markChapterComplete(chapter, [original, newImage]);
    await rm(ordinal, { recursive: true });
    assert.equal(await cache.isChapterComplete(chapter), true);
    assert.deepEqual(Uint8Array.from(await cache.loadResource(original) ?? []), bytes);
  } finally { cache.close(); await rm(filesDir, { recursive: true, force: true }); }
});

test('manga incremental ledger avoids O(N^2) scans and repeated classify RPCs across writes', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-manga-ledger-'));
  const cache = new ReadingImageDiskCache({ filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 2 * 1024 ** 3 });
  let classifyCalls = 0;
  let batchCalls = 0;
  try {
    cache.setMangaStorageAuthority({
      async classify() { classifyCalls++; return 'cache'; },
      async classifyBatch(chapters) { batchCalls++; return chapters.map(() => 'cache' as const); },
      async candidates() { return []; },
      async claim(chapter) { return { ...chapter, grantToken: chapter.chapterId }; },
      async complete(_grant, removed) { return removed; },
      async pending() { return []; },
    });
    const chapter = { sourceId: 'source', bookId: 'book', chapterId: 'c1', chapterIndex: 0,
      contentVersion: 'v1', mangaDecodeRevision: 'identity-v1', imageUrl: 'https://fixture.invalid/p.png' };
    counters.readerAtomicListCount = 0;
    for (let i = 0; i < 6; i++) {
      await cache.storeResource({ ...chapter, resourceRef: `manga:mp1:${String(i).repeat(64)}` }, Uint8Array.of(i + 1, 2, 3));
    }
    assert.equal(classifyCalls, 1);
    assert.equal(batchCalls, 0);
    assert.ok(counters.readerAtomicListCount <= 3, `expected <= 3 listFile calls, got ${counters.readerAtomicListCount}`);
  } finally {
    cache.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('novel cache remains usable when manga restore pending() fails and retries cleanly', async () => {
  await withNovelChapter(async (cache, chapter, imageUrl, _manifestPath, _payloadPath, expected) => {
    let failPending = true;
    cache.setMangaStorageAuthority({
      async classify() { return 'cache'; },
      async candidates() { return []; },
      async claim(item) { return { ...item, grantToken: 'g1' }; },
      async complete(_grant, removed) { return removed; },
      async pending() {
        if (failPending) throw new Error('CORE_PENDING_FAILED');
        return [];
      },
    });
    await assert.rejects(cache.withMangaStorageRestore(async () => 'ok'), /CORE_PENDING_FAILED/);
    // Novel/text read remains usable despite restoreBlocked=true for manga.
    assert.deepEqual(Uint8Array.from(await cache.loadResource({ ...chapter, imageUrl }) ?? []), expected);
    const mangaIdentity = {
      sourceId: 'source', bookId: 'book', chapterId: 'c1', chapterIndex: 0,
      contentVersion: 'v1', mangaDecodeRevision: 'identity-v1',
      imageUrl: 'https://fixture.invalid/m.png', resourceRef: 'manga:mp1:' + 'a'.repeat(64),
    };
    await assert.rejects(cache.storeResource(mangaIdentity, Uint8Array.of(1, 2, 3)), /CORE_PENDING_FAILED/);
    failPending = false;
    await cache.storeResource(mangaIdentity, Uint8Array.of(1, 2, 3));
    assert.deepEqual(Uint8Array.from(await cache.loadResource(mangaIdentity) ?? []), Uint8Array.of(1, 2, 3));
  });
});

test('v1-to-v2 migration returns migrated bytes even when v2 store hits storage_full', async () => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-v1-full-'));
  const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
  const chapter = { sourceId: 'source', bookId: 'book', chapterIndex: 1, contentVersion: 'v1' };
  const identity = { ...chapter, imageUrl: 'https://fixture.invalid/page.png' };
  const legacy = join(filesDir, 'reader-offline', 'images-v1', sha('source\u0000book'), '1');
  const oldKey = sha('v1\u0000https://fixture.invalid/page.png\u0000');
  const bytes = Uint8Array.of(9, 8, 7);
  const cache = new ReadingImageDiskCache({ filesDir } as ConstructorParameters<typeof ReadingImageDiskCache>[0],
    { getFreeBytes: async (): Promise<number> => 1024 });
  try {
    await mkdir(legacy, { recursive: true });
    await writeFile(join(legacy, 'manifest.json'), JSON.stringify({ ...chapter, formatVersion: 1, resourceHashes: [oldKey] }));
    await writeFile(join(legacy, `${oldKey}.bin`), bytes);
    assert.deepEqual(Uint8Array.from(await cache.loadResource(identity) ?? []), bytes);
  } finally {
    cache.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test('orphan eviction cleans unowned .bin/.bin.sha256/.tmp-* outside .manga while preserving .clear and novel files, and keeps pending on removed=false', async () => {
  await withNovelChapter(async (cache, chapter, imageUrl, _manifestPath, payloadPath, expected) => {
    const filesDir = payloadPath.slice(0, payloadPath.indexOf('/reader-offline'));
    const rootV2 = join(filesDir, 'reader-offline', 'images-v2');
    const orphanBin = join(rootV2, `${'a'.repeat(64)}.bin`);
    const orphanSha = join(rootV2, `${'a'.repeat(64)}.bin.sha256`);
    const orphanTmp = join(rootV2, 'leftover.tmp-99');
    const pendingClear = join(rootV2, '.clear', 'keep.pending');
    await writeFile(orphanBin, Uint8Array.of(1));
    await writeFile(orphanSha, '0'.repeat(64));
    await writeFile(orphanTmp, Uint8Array.of(2));
    await writeFile(pendingClear, Uint8Array.of(1));

    const mangaChapter = { sourceId: 'source', bookId: 'mbook', chapterId: 'c1', chapterIndex: 0,
      contentVersion: 'v1', mangaDecodeRevision: 'identity-v1', imageUrl: 'https://fixture.invalid/m.png',
      resourceRef: 'manga:mp1:' + '7'.repeat(64) };
    await cache.storeResource(mangaChapter, Uint8Array.of(4, 5, 6));
    let completedWithRemoved: boolean | undefined;
    cache.setMangaStorageAuthority({
      async classify() { return 'cache'; },
      async candidates() { return []; },
      async claim(item) { return { ...item, grantToken: 'grant-1' }; },
      async complete(_grant, removed) { completedWithRemoved = removed; return removed; },
      async pending() { return []; },
    });
    // Force removed === false via rejecting external remove on display storage.
    const extFile = join(filesDir, 'reader-manga-display-v1', 'ext.png');
    await mkdir(join(filesDir, 'reader-manga-display-v1'), { recursive: true });
    await writeFile(extFile, Uint8Array.of(9));
    cache.setMangaExternalStorage({
      isLive() { return false; },
      async inventory() { return [{ path: extFile, owners: [mangaChapter], live: false }]; },
      async remove() { return false; },
    });
    assert.equal(await cache.deleteMangaVersion(mangaChapter), false);
    assert.equal(completedWithRemoved, false);
    // L-P0-4: pending grant must remain fenced when removed === false / completed === false,
    // until a subsequent sweep finishes deletion and Core settles the grant.
    await assert.rejects(
      cache.storeResource({ ...mangaChapter, resourceRef: 'manga:mp1:' + '8'.repeat(64) }, Uint8Array.of(7, 8, 9)),
      /MANGA_CACHE_EVICTING/,
    );
    cache.setMangaExternalStorage({ isLive() { return false; }, async inventory() { return []; }, async remove() { return true; } });

    await cache.maintainMangaStorage('clear');
    assert.equal(completedWithRemoved, true);
    await cache.storeResource({ ...mangaChapter, resourceRef: 'manga:mp1:' + '8'.repeat(64) }, Uint8Array.of(7, 8, 9));
    await assert.rejects(readFile(orphanBin), { code: 'ENOENT' });
    await assert.rejects(readFile(orphanSha), { code: 'ENOENT' });
    await assert.rejects(readFile(orphanTmp), { code: 'ENOENT' });
    assert.deepEqual(Uint8Array.from(await readFile(pendingClear)), Uint8Array.of(1));
    assert.deepEqual(Uint8Array.from(await cache.loadResource({ ...chapter, imageUrl }) ?? []), expected);
  });
});

test('a slow publication for the same book does not queue a cached foreground read', async () => {
  await withNovelChapter(async (cache, chapter, imageUrl, _manifestPath, _payloadPath, expected) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    counters.readerAtomicBeforeRename = async path => {
      if (!path.endsWith('.bin')) return;
      entered.resolve();
      await release.promise;
    };
    const write = cache.storeResource({ ...chapter, imageUrl: 'https://fixture.invalid/other.png' }, Uint8Array.of(4));
    try {
      await entered.promise;
      const read = cache.loadResource({ ...chapter, imageUrl });
      const result = await Promise.race([read, new Promise(resolve => setTimeout(resolve, 250, 'blocked'))]);
      assert.ok(result instanceof Uint8Array, 'foreground read should settle before the background rename');
      assert.deepEqual(Uint8Array.from(result), expected);
    } finally {
      release.resolve();
      await write;
      counters.readerAtomicBeforeRename = undefined;
    }
  });
});

test('an expiry sweep waiting for candidates leaves reads and normal foreground reservations available', async () => {
  await withNovelChapter(async (cache, chapter, imageUrl, _manifestPath, _payloadPath, expected) => {
    const manga = { ...chapter, chapterId: 'm1', mangaDecodeRevision: 'identity-v1',
      resourceRef: 'manga:mp1:' + '5'.repeat(64), imageUrl: 'https://fixture.invalid/manga.png' };
    await cache.storeResource(manga, expected);
    const enumerating = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    cache.setMangaStorageAuthority({
      async classify() { return 'cache'; },
      async candidates() { enumerating.resolve(); await release.promise; return []; },
      async claim() { return undefined; },
      async complete(_grant, removed) { return removed; },
      async pending() { return []; },
    });
    const sweep = cache.maintainMangaStorage('expiry');
    const foreground = async (): Promise<void> => {
      const reservation = await cache.reserveExternalWrite(manga, 100);
      try {
        assert.deepEqual(Uint8Array.from(await cache.loadResource(manga) ?? []), expected);
        assert.deepEqual(Uint8Array.from(await cache.loadResource({ ...chapter, imageUrl }) ?? []), expected);
      } finally { reservation.release(); }
    };
    try {
      await enumerating.promise;
      assert.equal(await Promise.race([foreground().then(() => true), new Promise(resolve => setTimeout(resolve, 250, false))]),
        true, 'foreground cache admission is independent of expiry enumeration');
    } finally { release.resolve(); await sweep; }
  });
});

test('reading during publication does not misclassify a manga payload with an in-flight digest as corrupt', async () => {
  await withNovelChapter(async (cache, chapter) => {
    const manga = { ...chapter, chapterId: 'm1', mangaDecodeRevision: 'identity-v1',
      resourceRef: 'manga:mp1:' + '2'.repeat(64), imageUrl: 'https://fixture.invalid/manga.png' };
    const previous = Uint8Array.of(1, 2, 3);
    const replacement = Uint8Array.of(4, 5, 6);
    await cache.storeResource(manga, previous);
    const pendingDigest = Promise.withResolvers<void>();
    const finishDigest = Promise.withResolvers<void>();
    counters.readerAtomicBeforeRename = async path => {
      if (!path.endsWith('.sha256')) return;
      pendingDigest.resolve();
      await finishDigest.promise;
    };
    const writing = cache.storeResource(manga, replacement);
    try {
      await pendingDigest.promise;
      assert.equal(await cache.loadResource(manga), undefined);
    } finally {
      finishDigest.resolve();
      await writing;
      counters.readerAtomicBeforeRename = undefined;
    }
    assert.deepEqual(Uint8Array.from(await cache.loadResource(manga) ?? []), replacement);
  });
});

test('a reservation that spans another commit resamples the free-space floor after release', async t => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-reservation-epoch-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let free = 512 * 1024 ** 2 + 200;
  let samples = 0;
  let totalReads = 0;
  const cache = new ReadingImageDiskCache({ filesDir } as never, {
    getFreeBytes: async () => { samples++; return free; },
    async getTotalBytes() {
      if (++totalReads === 1) { entered.resolve(); await resume.promise; }
      return undefined;
    },
  });
  cache.setMangaStorageAuthority({
    async pending() { return []; }, async classify() { return 'download'; }, async candidates() { return []; },
    async claim() { return undefined; }, async complete(_grant, removed) { return removed; },
  });
  const owner = { sourceId: 's', bookId: 'b', chapterId: 'c1', contentVersion: 'v' };
  const pending = cache.reserveExternalWrite(owner, 150);
  try {
    await entered.promise;
    const other = await cache.reserveExternalWrite({ ...owner, chapterId: 'c2' }, 100);
    free -= 100;
    other.release();
    resume.resolve();
    await assert.rejects(pending, /MANGA_CACHE_STORAGE_FULL/);
    assert.ok(samples > 2);
  } finally { resume.resolve(); cache.close(); }
});

test('the stable adapter can be bound again while three independent lanes service actual cache reads', { timeout: 5000 }, async () => {
  bindMangaAtomicPayloadReader(reader);
  assert.throws(() => bindMangaAtomicPayloadReader(createAtomicPayloadReaderAdapter(async () => new ArrayBuffer(0))),
    /MANGA_ATOMIC_READER_ALREADY_INSTALLED/);
  await withNovelChapter(async (cache, chapter, imageUrl, manifestPath, payloadPath, expected) => {
    const maintenanceEntered = Promise.withResolvers<void>();
    const resumeMaintenance = Promise.withResolvers<void>();
    const metadataEntered = Promise.withResolvers<void>();
    const resumeMetadata = Promise.withResolvers<void>();
    const largeUrl = 'https://fixture.invalid/large.png';
    const large = new Uint8Array(8 * 1024 * 1024).fill(71);
    await cache.storeResource({ ...chapter, imageUrl: largeUrl }, large);
    const hash = createHash('sha256').update(JSON.stringify([chapter.contentVersion, largeUrl, ''])).digest('hex');
    const largePath = join(payloadPath.slice(0, payloadPath.lastIndexOf('/')), `${hash}.bin`);
    beforeWorkerRead = async (path, lane) => {
      if (path === largePath && lane === 'maintenance') {
        maintenanceEntered.resolve();
        await resumeMaintenance.promise;
      } else if (path === manifestPath && lane === 'metadata') {
        metadataEntered.resolve();
        await resumeMetadata.promise;
      }
    };
    const offline = cache.loadResource({ ...chapter, imageUrl: largeUrl, priority: 'background' });
    let metadata: Promise<boolean> | undefined;
    try {
      await maintenanceEntered.promise;
      // A book with no revocation marker needs no foreground ownership manifest.
      const standalone = { ...chapter, bookId: 'visible', imageUrl };
      await cache.storeResource(standalone, expected);
      metadata = cache.isChapterComplete(chapter);
      await metadataEntered.promise;
      const visible = await Promise.race([cache.loadResource(standalone), delay(500, 'blocked')]);
      assert.deepEqual(visible, expected);
      resumeMetadata.resolve();
      assert.equal(await metadata, true);
    } finally {
      resumeMetadata.resolve();
      resumeMaintenance.resolve();
      await Promise.allSettled([offline, metadata]);
      beforeWorkerRead = undefined;
    }
    assert.deepEqual(await offline, large);
  });
});

test('an atomic text payload or manifest that vanishes after stat is a miss; permission errors propagate', async () => {
  await withNovelChapter(async (cache, chapter, imageUrl, manifestPath, payloadPath, expected) => {
    try {
      beforeWorkerRead = async path => {
        if (path === payloadPath) throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      };
      await assert.rejects(cache.loadResource({ ...chapter, imageUrl }), { code: 'EACCES' });
      beforeWorkerRead = async path => { if (path === payloadPath) await unlink(path); };
      assert.equal(await cache.loadResource({ ...chapter, imageUrl }), undefined);

      await writeFile(payloadPath, expected);
      beforeWorkerRead = async path => { if (path === manifestPath) await unlink(path); };
      assert.equal(await cache.loadResource({ ...chapter, imageUrl }), undefined);
    } finally { beforeWorkerRead = undefined; }
  });
});

test('corruption cleanup waits for and requalifies a valid canonical repair before unlinking', { timeout: 5000 }, async () => {
  await withNovelChapter(async (cache, chapter, _url, _manifest, payloadPath) => {
    const identity = { ...chapter, chapterId: 'repair', mangaDecodeRevision: 'identity-v1',
      resourceRef: 'manga:mp1:' + '6'.repeat(64), imageUrl: 'https://fixture.invalid/manga.png' };
    const right = Uint8Array.of(1, 2, 3);
    await cache.storeResource(identity, right);
    const bookDir = payloadPath.split('/').slice(0, -3).join('/');
    const originals = (await readdir(join(bookDir, '.manga'), { recursive: true })).filter(name => name.endsWith('.bin'));
    assert.equal(originals.length, 1);
    const canonical = join(bookDir, '.manga', originals[0]);
    await writeFile(canonical, Uint8Array.of(9, 9, 9));
    let corruption: InstanceType<typeof MangaCacheCorruptResource> | undefined;
    await assert.rejects(cache.loadResource(identity), error => {
      assert.ok(error instanceof MangaCacheCorruptResource);
      corruption = error;
      return true;
    });

    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    counters.readerAtomicBeforeRename = async path => {
      if (path === canonical) { entered.resolve(); await resume.promise; }
    };
    const repaired = cache.storeResource(identity, right);
    try {
      await entered.promise;
      assert.ok(corruption);
      const cleanup = cache.removeCorruptResource(identity, corruption, cache.captureValidity(identity.sourceId, identity.bookId), false);
      resume.resolve();
      await Promise.all([repaired, cleanup]);
      assert.deepEqual(await cache.loadResource(identity), right);
    } finally { resume.resolve(); await repaired; counters.readerAtomicBeforeRename = undefined; }
    await writeFile(canonical, Uint8Array.of(8, 8, 8));
    try { await cache.loadResource(identity); assert.fail('expected a corrupt cache entry'); }
    catch (error) {
      assert.ok(error instanceof MangaCacheCorruptResource);
      await cache.removeCorruptResource(identity, error, () => true, false);
    }
    await assert.rejects(readFile(canonical), { code: 'ENOENT' });
  });
});

test('capacity eviction resamples when an admitted reservation is released during its snapshot', { timeout: 5000 }, async t => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-eviction-stale-sample-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  const candidate = { sourceId: 's', bookId: 'candidate', chapterId: '1', contentVersion: 'v1' };
  const identity = { ...candidate, chapterIndex: 0, mangaDecodeRevision: 'identity-v1',
    imageUrl: 'https://fixture.invalid/p.png', resourceRef: 'manga:mp1:' + '5'.repeat(64) };
  const defaultBytes = 2 * 1024 ** 3;
  let free = defaultBytes;
  let pauseSample = false;
  let claims = 0;
  const sampleStarted = Promise.withResolvers<void>();
  const resumeSample = Promise.withResolvers<void>();
  const cache = new ReadingImageDiskCache({ filesDir } as never, {
    async getFreeBytes() {
      if (pauseSample) {
        pauseSample = false;
        sampleStarted.resolve();
        await resumeSample.promise;
      }
      return free;
    },
  });
  cache.setMangaStorageAuthority({
    async classify() { return 'cache'; }, async pending() { return []; },
    async candidates() { pauseSample = true; return [candidate]; },
    async claim(owner) { claims++; return { ...owner, grantToken: 'eviction' }; }, async complete(_grant, removed) { return removed; },
  });
  const bytes = Uint8Array.of(1, 2, 3);
  await cache.storeResource(identity, bytes);
  const first = await cache.reserveExternalWrite({ ...candidate, bookId: 'first' }, 150);
  free = 512 * 1024 ** 2 + 200;
  const next = cache.reserveExternalWrite({ ...candidate, bookId: 'next' }, 100);
  try {
    await sampleStarted.promise;
    first.release();
    resumeSample.resolve();
    (await next).release();
    assert.equal(claims, 0);
    assert.deepEqual(await cache.loadResource(identity), bytes);
  } finally { first.release(); resumeSample.resolve(); await next; cache.close(); }
});

test('detached legacy migrations coalesce, respect the shared byte cap, and release capacity when settled', { timeout: 8000 }, async t => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-v1-migration-budget-'));
  const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  const cache = new ReadingImageDiskCache({ filesDir } as never, { getFreeBytes: async () => 2 * 1024 ** 3 });
  t.after(async () => { cache.close(); await rm(filesDir, { recursive: true, force: true }); });
  const chapter = { sourceId: 's', bookId: 'b', chapterIndex: 0, contentVersion: 'v1' };
  const identities = [1, 2, 3].map(index => ({ ...chapter, imageUrl: `https://fixture.invalid/${index}.png` }));
  const v1Keys = identities.map(row => sha(`v1\u0000${row.imageUrl}\u0000`));
  const v2Keys = identities.map(row => sha(JSON.stringify(['v1', row.imageUrl, ''])));
  const legacy = join(filesDir, 'reader-offline', 'images-v1', sha('s\u0000b'), '0');
  const canonical = join(filesDir, 'reader-offline', 'images-v2', sha('["s","b"]'), '0', sha('v1'));
  const v2 = (n: number) => join(canonical, `${v2Keys[n]}.bin`);
  await mkdir(legacy, { recursive: true });
  await writeFile(join(legacy, 'manifest.json'), JSON.stringify({ ...chapter, formatVersion: 1, resourceHashes: v1Keys }));
  for (const [index, key] of v1Keys.entries()) await writeFile(join(legacy, `${key}.bin`), new Uint8Array(14 * 1024 ** 2).fill(index + 1));

  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let firstWrites = 0;
  counters.readerAtomicBeforeRename = async path => {
    if (path !== v2(0)) return;
    if (++firstWrites !== 1) return;
    entered.resolve();
    await release.promise;
    throw new Error('first detached write failed');
  };
  const waitForPublication = async (index: number): Promise<Buffer> => {
    for (let attempt = 0; attempt < 100; attempt++) {
      try { return await readFile(v2(index)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        await delay(20);
      }
    }
    throw new Error('detached write did not publish');
  };
  try {
    assert.equal((await cache.loadResource(identities[0]))?.[0], 1);
    await entered.promise;
    assert.equal((await cache.loadResource(identities[0]))?.[0], 1);
    const second = await cache.loadResource(identities[1]);
    assert.equal(second?.[0], 2);
    second?.fill(9);
    assert.equal((await cache.loadResource(identities[2]))?.[0], 3);
    release.resolve();
    assert.equal((await waitForPublication(1))[0], 2, 'detached snapshot must be independent of the returned bytes');
    assert.equal(firstWrites, 1, 'the duplicate call must not enqueue a second write even if the first fails');
    await assert.rejects(readFile(v2(0)), { code: 'ENOENT' });
    await assert.rejects(readFile(v2(2)), { code: 'ENOENT' });
    assert.equal((await cache.loadResource(identities[2]))?.[0], 3);
    assert.equal((await waitForPublication(2))[0], 3);
  } finally { release.resolve(); counters.readerAtomicBeforeRename = undefined; }
});

test('the background text writer reads its ownership manifest on the maintenance lane', async () => {
  await withNovelChapter(async (cache, chapter, imageUrl, _manifestPath, _payloadPath, expected) => {
    await cache.storeResource({ ...chapter, imageUrl }, expected);
    const before = workerPaths.length;
    await cache.storeResource({ ...chapter, imageUrl: 'https://fixture.invalid/offline-text.png', priority: 'background' }, expected);
    assert.equal(workerPaths.length, before + 1);
    assert.ok(workerPaths.at(-1)?.endsWith('/text-identity.json'));
    assert.equal(workerLanes.at(-1), 'maintenance');
  });
});

test('eviction rechecks the reservation revision after removing derived files and statting the original', { timeout: 5000 }, async t => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-eviction-unlink-revision-'));
  const candidate = { sourceId: 's', bookId: 'candidate', chapterId: '1', contentVersion: 'v1' };
  const identity = { ...candidate, chapterIndex: 0, mangaDecodeRevision: 'identity-v1',
    imageUrl: 'https://fixture.invalid/p.png', resourceRef: 'manga:mp1:' + '5'.repeat(64) };
  const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  const canonical = join(filesDir, 'reader-offline', 'images-v2', sha('["s","candidate"]'), '.manga', sha('1'), sha('v1'),
    sha(JSON.stringify(['manga-resource-v1', 'v1', identity.resourceRef])) + '.bin');
  const derived = join(filesDir, 'derived.png');
  let free = 2 * 1024 ** 3;
  const cache = new ReadingImageDiskCache({ filesDir } as never, { async getFreeBytes() { return free; } });
  t.after(async () => { cache.close(); await rm(filesDir, { recursive: true, force: true }); });

  const completions: boolean[] = [];
  let derivedRemoved = false;
  cache.setMangaStorageAuthority({
    async classify() { return 'cache'; }, async pending() { return []; },
    async candidates() { return [candidate]; },
    async claim(owner) { return { ...owner, grantToken: 'eviction' }; },
    async complete(_grant, removed) { completions.push(removed); return removed; },
  });
  const bytes = Uint8Array.of(1, 2, 3);
  await cache.storeResource(identity, bytes);
  await writeFile(derived, Uint8Array.of(1));
  cache.setMangaExternalStorage({
    isLive() { return false; },
    async inventory() { return derivedRemoved ? [] : [{ path: derived, owners: [candidate], live: false }]; },
    async remove() {
      await unlink(derived);
      derivedRemoved = true;
      return true;
    },
  });
  const first = await cache.reserveExternalWrite({ ...candidate, bookId: 'first' }, 150);
  free = 512 * 1024 ** 2 + 200;
  const atUnlink = Promise.withResolvers<void>();
  const allowStat = Promise.withResolvers<void>();
  let paused = false;
  counters.readerBeforeAtomicStat = async path => {
    if (path === canonical && derivedRemoved && !paused) {
      paused = true;
      atUnlink.resolve();
      await allowStat.promise;
    }
  };
  const next = cache.reserveExternalWrite({ ...candidate, bookId: 'next' }, 100);
  try {
    await atUnlink.promise;
    first.release();
    allowStat.resolve();
    (await next).release();
    assert.equal(derivedRemoved, true);
    assert.deepEqual(completions, [false]);
    assert.deepEqual(new Uint8Array(await readFile(canonical)), bytes);
  } finally {
    first.release();
    allowStat.resolve();
    await next;
    counters.readerBeforeAtomicStat = undefined;
  }
});

test('offline text migration replaces empty and oversized canonical payloads and only seals usable files', async t => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-v1-unusable-v2-'));
  const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  const cache = new ReadingImageDiskCache({ filesDir } as never, { getFreeBytes: async () => 2 * 1024 ** 3 });
  t.after(async () => { cache.close(); await rm(filesDir, { recursive: true, force: true }); });
  const identity = { sourceId: 's', bookId: 'b', chapterIndex: 0, contentVersion: 'v1', imageUrl: 'https://fixture.invalid/p.png' };
  const v1 = join(filesDir, 'reader-offline', 'images-v1', sha('s\u0000b'), '0');
  const oldKey = sha(`v1\u0000${identity.imageUrl}\u0000`);
  const key = sha(JSON.stringify(['v1', identity.imageUrl, '']));
  const payload = join(filesDir, 'reader-offline', 'images-v2', sha('["s","b"]'), '0', sha('v1'), key + '.bin');
  const bytes = Uint8Array.of(137, 80, 78, 71);
  await mkdir(v1, { recursive: true });
  await writeFile(join(v1, 'manifest.json'), JSON.stringify({ ...identity, formatVersion: 1, resourceHashes: [oldKey] }));
  await writeFile(join(v1, oldKey + '.bin'), bytes);
  await cache.storeResource(identity, bytes);
  await cache.markChapterComplete(identity, [identity]);

  for (const size of [0, 16 * 1024 ** 2 + 1]) {
    await truncate(payload, size);
    assert.equal(await cache.isChapterComplete(identity), false);
    await assert.rejects(cache.markChapterComplete(identity, [identity]), /READING_IMAGE_MISSING/);
    assert.deepEqual(await cache.loadResource(identity, undefined, true), bytes);
    assert.deepEqual(new Uint8Array(await readFile(payload)), bytes);
    await cache.markChapterComplete(identity, [identity]);
    assert.equal(await cache.isChapterComplete(identity), true);
  }
});

test('an invalidated queued read is discarded at its own lane dispatch boundary', { timeout: 3000 }, async () => {
  const modes = [
    { name: 'pixels', metadata: false, background: false },
    { name: 'metadata', metadata: true, background: false },
    { name: 'maintenance', metadata: false, background: true },
  ] as const;
  for (const held of modes) {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const nativeCalls: Array<[string, string]> = [];
    const adapter = createAtomicPayloadReaderAdapter(async (lane, path) => {
      nativeCalls.push([lane, path]);
      if (path === 'held') { entered.resolve(); await release.promise; }
      return Uint8Array.of(7).buffer;
    });
    const active = adapter('held', 1, 1, () => true, held.metadata, held.background);
    let current = true;
    const stale = adapter('superseded', 1, 1, () => current, held.metadata, held.background);
    const rejected = assert.rejects(stale, /MANGA_RESOURCE_CANCELLED/);
    try {
      await entered.promise;
      current = false;
      for (const mode of modes.filter(mode => mode !== held))
        assert.deepEqual(await adapter(mode.name, 1, 1, () => true, mode.metadata, mode.background), Uint8Array.of(7));
    } finally { release.resolve(); }
    await Promise.all([active, rejected]);
    assert.deepEqual(nativeCalls.map(([lane, path]) => path === 'held' ? lane : path),
      [held.name, ...modes.filter(mode => mode !== held).map(mode => mode.name)]);
    assert.ok(nativeCalls.every(([, path]) => path !== 'superseded'));
  }
});

test('a fenced cache read deduplicates recovery of an interrupted text-image clear', { timeout: 4000 }, async () => {
  await withNovelChapter(async (cache, chapter, imageUrl, manifestPath, payloadPath) => {
    const root = payloadPath.slice(0, payloadPath.indexOf('/reader-offline/'));
    const hash = createHash('sha256').update(JSON.stringify([chapter.sourceId, chapter.bookId])).digest('hex');
    const marker = join(root, 'reader-offline', 'images-v2', '.clear', `${hash}.pending`);
    await writeFile(marker, Uint8Array.of(1));
    const finishing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let recoveries = 0;
    counters.readerAtomicBeforeRename = async path => {
      if (path !== marker + '.legacy-revoked') return;
      recoveries++;
      finishing.resolve();
      await resume.promise;
    };
    try {
      const identity = { ...chapter, imageUrl };
      assert.equal(await cache.loadResource(identity), undefined);
      await finishing.promise;
      assert.deepEqual(await Promise.all([cache.loadResource(identity), cache.loadResource(identity)]), [undefined, undefined]);
      resume.resolve();
      for (let attempt = 0; attempt < 100; attempt++) {
        if (!await readFile(marker).then(() => true, () => false)) break;
        await delay(5);
      }
      for (const path of [marker, payloadPath, manifestPath]) await assert.rejects(readFile(path), { code: 'ENOENT' });
      assert.equal(recoveries, 1);
    } finally { resume.resolve(); counters.readerAtomicBeforeRename = undefined; }
  });
});

test('a stale display inventory cannot confirm deletion of a newly published original', { timeout: 5000 }, async t => {
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-manga-delete-during-inventory-'));
  const cache = new ReadingImageDiskCache({ filesDir } as never, { async getFreeBytes() { return 2 * 1024 ** 3; } });
  const owner = { sourceId: 's', bookId: 'b', chapterId: 'one', contentVersion: 'v1' };
  const identity = { ...owner, chapterIndex: 0, mangaDecodeRevision: 'identity-v1',
    imageUrl: 'https://fixture.invalid/p.png', resourceRef: 'manga:mp1:' + '1'.repeat(64) };
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const results: boolean[] = [];
  let first = true;
  cache.setMangaStorageAuthority({
    async classify() { return 'cache'; }, async pending() { return []; }, async candidates() { return []; },
    async claim(chapter) { return { ...chapter, grantToken: 'delete' }; },
    async complete(_grant, removed) { results.push(removed); return removed; },
  });
  cache.setMangaExternalStorage({
    isLive() { return false; }, async remove() { return true; },
    async inventory() {
      if (first) { first = false; started.resolve(); await release.promise; }
      return [];
    },
  });
  t.after(async () => { cache.close(); await rm(filesDir, { recursive: true, force: true }); });
  const deletion = cache.deleteMangaVersion(owner);
  try {
    await started.promise;
    await cache.storeResource(identity, Uint8Array.of(1, 2, 3));
    assert.deepEqual(Array.from(await cache.loadResource(identity) ?? []), [1, 2, 3]);
  } finally { release.resolve(); }
  if (!await deletion) {
    assert.equal(results.includes(true), false);
    assert.equal(await cache.deleteMangaVersion(owner), true);
  }
  assert.deepEqual(results, [true]);
  assert.equal(await cache.loadResource(identity), undefined);
});
