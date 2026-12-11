import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, truncate, writeFile, readdir, link } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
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
const { ReadingImageDiskCache, bindMangaAtomicPayloadReader } =
  await import('../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts');
hooks.deregister();

const workerPaths: string[] = [];
const largeManifestBytes = 32 * 1024 * 1024 + 1;
bindMangaAtomicPayloadReader(async (path, expectedBytes, maximumBytes, current) => {
  assert.equal(current(), true);
  workerPaths.push(path);
  if (expectedBytes === largeManifestBytes) {
    assert.equal(maximumBytes, expectedBytes);
    throw new Error('LARGE_MANIFEST_REACHED_WORKER');
  }
  const bytes = await readFile(path);
  assert.equal(bytes.length, expectedBytes);
  assert.ok(bytes.length <= maximumBytes);
  return bytes;
});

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
    assert.deepEqual(Uint8Array.from(await first.loadResource(identity) ?? []), bytes);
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
      async complete(_grant, removed) { assert.equal(removed, true); },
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
      async complete() {},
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
      async complete() {},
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

test('orphan eviction cleans unowned .bin/.bin.sha256/.tmp-* outside .manga while preserving .clear and novel files, and clears pending on removed=false', async () => {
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
      async complete(_grant, removed) { completedWithRemoved = removed; },
      async pending() { return []; },
    });
    // Force removed === false via rejecting external remove on display storage.
    const extFile = join(filesDir, 'reader-manga-display-v1', 'ext.png');
    await mkdir(join(filesDir, 'reader-manga-display-v1'), { recursive: true });
    await writeFile(extFile, Uint8Array.of(9));
    cache.setMangaExternalStorage({
      async inventory() { return [{ path: extFile, owners: [mangaChapter], live: false }]; },
      async remove() { return false; },
    });
    assert.equal(await cache.deleteMangaVersion(mangaChapter), false);
    assert.equal(completedWithRemoved, false);
    // Pending grant must be cleared even when removed === false, so subsequent writes are not blocked.
    cache.setMangaExternalStorage({ async inventory() { return []; }, async remove() { return true; } });
    await cache.storeResource({ ...mangaChapter, resourceRef: 'manga:mp1:' + '8'.repeat(64) }, Uint8Array.of(7, 8, 9));

    await cache.maintainMangaStorage('clear');
    await assert.rejects(readFile(orphanBin), { code: 'ENOENT' });
    await assert.rejects(readFile(orphanSha), { code: 'ENOENT' });
    await assert.rejects(readFile(orphanTmp), { code: 'ENOENT' });
    assert.deepEqual(Uint8Array.from(await readFile(pendingClear)), Uint8Array.of(1));
    assert.deepEqual(Uint8Array.from(await cache.loadResource({ ...chapter, imageUrl }) ?? []), expected);
  });
});
