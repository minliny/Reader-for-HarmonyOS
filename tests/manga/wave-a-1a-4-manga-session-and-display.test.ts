import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { MangaChapterResult } from '../../entry/src/main/ets/common/MangaContracts.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type FsHookState = {
  beforeRename?: (from: string, to: string) => void | Promise<void>;
  beforeFsync?: (fd: unknown) => void | Promise<void>;
};
const state = globalThis as typeof globalThis & {
  __readerFsHooks?: FsHookState;
  __waveA1a4Orientation?: 'present' | 'absent';
  __waveA1a4ScaleChanged?: boolean;
};

const imageStub = `
  export const image = {
    PixelMapFormat: { RGBA_8888: 3 },
    DecodingDynamicRange: { SDR: 1 },
    CropAndScaleStrategy: { CROP_FIRST: 0 },
    createImagePacker() {
      return {
        async packToFile(_pixel, fd) {
          await fd.write(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
        },
        async release() {},
      };
    },
    createImageSource() {
      return {
        async getImageInfo() { return { size: { width: 100, height: 100 }, mimeType: 'image/png' }; },
        async getFrameCount() { return 1; },
        async createPixelMap() {
          const w = globalThis.__waveA1a4ScaleChanged ? 50 : 100;
          const h = globalThis.__waveA1a4ScaleChanged ? 50 : 100;
          return {
            async getImageInfo() { return { size: { width: w, height: h }, pixelFormat: 3 }; },
            async scale() {},
            async flip() {},
            async rotate() {},
            getBytesNumberPerRow() { return w * 4; },
            getPixelBytesNumber() { return w * h * 4; },
            async release() {},
          };
        },
        async release() {},
      };
    },
  };
`;

const hooks = registerStrictHarmonyHooks({
  specifiers: new Map<string, string>([
    ['@kit.ImageKit', imageStub],
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB.replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },')],
    ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__readerFsHooks', rejectEmptyAtomicWrite: true })],
    ['@ohos.file.statvfs', `export default { async getFreeSize() { return 10 * 1024 * 1024 * 1024; } };`],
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

const { ReadingBodyImageHost } = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingBodyImageHost.ts'
);
const { bindMangaAtomicPayloadReader } = await import(
  '../../entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts'
);
const { MangaChapterPreparationCoordinator } = await import(
  '../../entry/src/main/ets/features/manga/application/MangaSession.ts'
);
hooks.deregister();

bindMangaAtomicPayloadReader(async (path) => new Uint8Array(await readFile(path)));

function makeChapter(chapterId: string, chapterIndex: number, manifestVersion: string, total = 2): MangaChapterResult {
  const pages = Array.from({ length: total }, (_v, ordinal) => {
    const pageId = `mp1:${createHash('sha256').update(`${chapterId}:${manifestVersion}:${ordinal}`).digest('hex')}`;
    return {
      ordinal,
      pageId,
      resourceRef: `manga:${pageId}`,
    };
  });
  return {
    chapterIndex,
    chapterTitle: `Ch ${chapterIndex}`,
    cached: true,
    resources: pages.map((page) => ({
      resourceRef: page.resourceRef,
      request: { url: `https://fixture.invalid/${chapterId}/${page.ordinal}.png`, method: 'GET', headers: {} },
    })),
    manifest: {
      chapter: { sourceId: 'ms-sess', bookId: 'mb-sess', chapterId },
      sourceRuleVersion: 'rule-v1',
      manifestVersion,
      decodeRevision: 'identity-v1',
      displayHints: { sourceImageStyle: '' },
      pages,
    },
  } as unknown as MangaChapterResult;
}

test('D2-6.5: writeDisplay fsyncs packed files and cleans up published display file + sidecar when cancelled before retain', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-d2-65-'));
  t.after(() => {
    delete state.__readerFsHooks;
    delete state.__waveA1a4ScaleChanged;
    ReadingBodyImageHost.instance.releaseAllDisplayFiles();
    return rm(dir, { recursive: true, force: true });
  });
  const displayDir = join(dir, 'reader-body-display-v1');
  ReadingBodyImageHost.instance.configureDisplayCache(dir);

  let fsyncCount = 0;
  let cancelNow = false;
  state.__waveA1a4ScaleChanged = true; // trigger pack === true via pixel dimension change
  state.__readerFsHooks = {
    beforeFsync: () => { fsyncCount += 1; },
    beforeRename: (_from, to) => {
      if (to.startsWith(displayDir) && to.endsWith('.png')) cancelNow = true;
    },
  };
  await assert.rejects(
    () => ReadingBodyImageHost.instance.loadBytes(
      Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1),
      () => !cancelNow,
    ),
    /MANGA_RESOURCE_CANCELLED/,
  );
  assert.ok(fsyncCount >= 1, 'packed display file must call fs.fsync before rename');
  const leakedFiles = existsSync(displayDir) ? await readdir(displayDir) : [];
  assert.deepEqual(leakedFiles, [], 'published display file must be unlinked when cancelled before retain');

  // Non-packed manga display with sidecar cancelled right after sidecar publish (before retain).
  const mangaFilesDir = join(dir, 'files');
  const mangaDisplayDir = join(mangaFilesDir, 'reader-manga-display-v1');
  state.__waveA1a4ScaleChanged = false;
  cancelNow = false;
  const bytes = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 2);
  const hash = createHash('sha256').update(bytes).digest('hex');
  ReadingBodyImageHost.instance.setMangaMetadataInspector(async (input, sha) => ({
    status: 'absent', orientation: null, bytes: input.byteLength, sha256: sha,
  }));
  ReadingBodyImageHost.instance.configureMangaDisplayCache(mangaFilesDir, {
    reserveExternalWrite: async () => ({ release: () => {} }),
    recordMangaDisplayPublication: () => {},
  } as never);
  state.__readerFsHooks = {
    beforeRename: (_from, to) => {
      if (to.includes('manga-display-') && to.endsWith('.json')) cancelNow = true;
    },
  };
  await assert.rejects(
    () => ReadingBodyImageHost.instance.loadMangaBytes(
      bytes,
      { sourceId: 'ms65', bookId: 'mb65', chapterId: 'ch65', contentVersion: 'v1' },
      () => !cancelNow,
      0,
      false,
      'foreground',
      hash,
    ),
    /MANGA_RESOURCE_CANCELLED/,
  );
  const leakedManga = existsSync(mangaDisplayDir) ? await readdir(mangaDisplayDir) : [];
  assert.deepEqual(leakedManga, [], 'both manga display tile and sidecar must be unlinked when cancelled before retain');

  // Combined pack === true AND mangaSidecar !== undefined: trigger pack via orientation=3 (rotate).
  state.__waveA1a4ScaleChanged = false;
  ReadingBodyImageHost.instance.setMangaMetadataInspector(async (input, sha) => ({
    status: 'present', orientation: 3, bytes: input.byteLength, sha256: sha,
  }));
  cancelNow = false;
  fsyncCount = 0;
  state.__readerFsHooks = {
    beforeFsync: () => { fsyncCount += 1; },
    beforeRename: (_from, to) => {
      if (to.includes('manga-display-') && to.endsWith('.json')) cancelNow = true;
    },
  };
  await assert.rejects(
    () => ReadingBodyImageHost.instance.loadMangaBytes(
      bytes,
      { sourceId: 'ms65', bookId: 'mb65', chapterId: 'ch65-pack', contentVersion: 'v1' },
      () => !cancelNow,
      0,
      false,
      'foreground',
      hash,
    ),
    /MANGA_RESOURCE_CANCELLED/,
  );
  assert.ok(fsyncCount >= 1, 'packed manga display file must call fs.fsync before rename');
  const leakedPackedManga = existsSync(mangaDisplayDir) ? await readdir(mangaDisplayDir) : [];
  assert.deepEqual(leakedPackedManga, [], 'packed manga display tile and sidecar must both be unlinked when cancelled before retain');
});

test('D2-6.6a: lease renewal failure while aborting previous token retries previous token AND aborts new token', async (t) => {
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  t.after(() => { Date.now = realNow; });

  let nextToken = 0;
  const abortCalls: string[] = [];
  let failOldOnce = true;
  const chapter = makeChapter('ch-a', 0, 'mv-1', 2);

  const runtime = {
    imageResources: createReadingImageResourcesFixture({
      prefetchReadingImage: async () => {
        // Jump > 240s so next page triggers lease renewal inside ensureLease().
        fakeNow += 250_000;
      },
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => true,
    }),
    readingEntryPreparations: () => ({
      setForeground: () => {}, setPaused: () => {}, setVisibleBooks: () => {},
      noteReadingPreparationIntent: () => {}, preparePersistedShelf: async () => {},
      observeDeepReadingPrefetchNetwork: () => () => {}, deepReadingPrefetchNetworkAllowed: () => false,
      canDeepReadingPrefetchWrite: async () => false, isMangaPreparationForeground: () => true,
      captureContentValidity: () => () => true, captureMangaImageContentValidity: () => () => true,
      waitForContentIdle: async () => {},
    }),
    supportsCoreCapability: () => true,
    request: async (method: string, params: JsonObject = {}) => {
      if (method === 'manga.cache.materialization.prepare') {
        nextToken += 1;
        return {
          kind: 'result' as const,
          requestId: nextToken,
          data: {
            token: `tok-${nextToken}`,
            chapter: params['chapter'] as JsonObject,
            manifestVersion: params['manifestVersion'] as string,
            intent: params['intent'] as string,
          },
        };
      }
      if (method === 'manga.cache.materialization.abort') {
        const tok = String(params['token']);
        abortCalls.push(tok);
        if (tok === 'tok-1' && failOldOnce) {
          failOldOnce = false;
          throw new Error('ABORT_OLD_TRANSIENT_FAILURE');
        }
        return { kind: 'result' as const, requestId: 99, data: { aborted: true } };
      }
      if (method === 'manga.pages.window') {
        return { kind: 'result' as const, requestId: 100, data: { ...chapter, totalPages: 2, pageStart: 0 } as unknown as JsonObject };
      }
      throw new Error(`unexpected ${method}`);
    },
  };

  const coordinator = MangaChapterPreparationCoordinator.forRuntime(runtime as never);
  await assert.rejects(
    () => coordinator.prepareDownload(chapter, 2, () => true),
    /ABORT_OLD_TRANSIENT_FAILURE/,
  );
  assert.ok(abortCalls.includes('tok-2'), `new token tok-2 must be aborted in finally, saw ${JSON.stringify(abortCalls)}`);
  assert.equal(
    abortCalls.filter((tok) => tok === 'tok-1').length,
    2,
    `previous token tok-1 must be retried in finally rather than dropped, saw ${JSON.stringify(abortCalls)}`,
  );

  // Cached chapter with empty resources (request === undefined): abortMaterialization(previous) failure
  // must NOT be misinterpreted as expired descriptors triggering manga.chapter.get refresh.
  const cachedChapter = { ...makeChapter('ch-cached', 1, 'mv-c', 2), resources: [], cached: true } as unknown as MangaChapterResult;
  nextToken = 0;
  abortCalls.length = 0;
  failOldOnce = true;
  let refreshCalls = 0;
  const cachedRuntime = {
    imageResources: createReadingImageResourcesFixture({
      prefetchReadingImage: async () => {
        fakeNow += 250_000;
      },
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => true,
    }),
    readingEntryPreparations: () => ({
      setForeground: () => {}, setPaused: () => {}, setVisibleBooks: () => {},
      noteReadingPreparationIntent: () => {}, preparePersistedShelf: async () => {},
      observeDeepReadingPrefetchNetwork: () => () => {}, deepReadingPrefetchNetworkAllowed: () => false,
      canDeepReadingPrefetchWrite: async () => false, isMangaPreparationForeground: () => true,
      captureContentValidity: () => () => true, captureMangaImageContentValidity: () => () => true,
      waitForContentIdle: async () => {},
    }),
    supportsCoreCapability: () => true,
    request: async (method: string, params: JsonObject = {}) => {
      if (method === 'manga.chapter.get') {
        refreshCalls += 1;
        throw new Error('UNEXPECTED_DESCRIPTOR_REFRESH');
      }
      if (method === 'manga.cache.materialization.prepare') {
        nextToken += 1;
        return {
          kind: 'result' as const,
          requestId: nextToken,
          data: {
            token: `ctok-${nextToken}`,
            chapter: params['chapter'] as JsonObject,
            manifestVersion: params['manifestVersion'] as string,
            intent: params['intent'] as string,
          },
        };
      }
      if (method === 'manga.cache.materialization.abort') {
        const tok = String(params['token']);
        abortCalls.push(tok);
        if (tok === 'ctok-1' && failOldOnce) {
          failOldOnce = false;
          throw new Error('ABORT_CACHED_OLD_FAILED');
        }
        return { kind: 'result' as const, requestId: 99, data: { aborted: true } };
      }
      if (method === 'manga.pages.window') {
        return { kind: 'result' as const, requestId: 100, data: { ...cachedChapter, totalPages: 2, pageStart: 0 } as unknown as JsonObject };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  await assert.rejects(
    () => MangaChapterPreparationCoordinator.forRuntime(cachedRuntime as never).prepareDownload(cachedChapter, 2, () => true),
    /ABORT_CACHED_OLD_FAILED/,
  );
  assert.equal(refreshCalls, 0, 'abortMaterialization(previous) error must never trigger descriptor refresh');
  assert.ok(abortCalls.includes('ctok-2'), `new token ctok-2 must be aborted, saw ${JSON.stringify(abortCalls)}`);
  assert.equal(abortCalls.filter((tok) => tok === 'ctok-1').length, 2, `previous token ctok-1 must be retried, saw ${JSON.stringify(abortCalls)}`);
});

test('D2-6.6b: activate rolls back Core protection when window() fails (both empty and non-empty prior history)', async () => {
  const chA = makeChapter('ch-a', 0, 'mv-a', 2);
  const chB = makeChapter('ch-b', 1, 'mv-b', 2);
  const protectionHistory: Array<{ op: 'replace' | 'release'; chapterIds: string[] }> = [];
  let failWindow = true;
  let wrongTotal = false;

  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      setForeground: () => {}, setPaused: () => {}, setVisibleBooks: () => {},
      noteReadingPreparationIntent: () => {}, preparePersistedShelf: async () => {},
      observeDeepReadingPrefetchNetwork: () => () => {}, deepReadingPrefetchNetworkAllowed: () => false,
      canDeepReadingPrefetchWrite: async () => false, isMangaPreparationForeground: () => true,
      captureContentValidity: () => () => true, captureMangaImageContentValidity: () => () => true,
      waitForContentIdle: async () => {},
    }),
    supportsCoreCapability: () => true,
    request: async (method: string, params: JsonObject = {}) => {
      if (method === 'manga.session.runtime') {
        return { kind: 'result' as const, requestId: 1, data: { runtimeEpoch: 7 } };
      }
      if (method === 'manga.session.replace') {
        const chapters = params['chapters'] as Array<{ chapterId: string }>;
        protectionHistory.push({ op: 'replace', chapterIds: chapters.map((ch) => ch.chapterId) });
        return { kind: 'result' as const, requestId: 2, data: { protected: chapters.length, runtimeEpoch: 7 } };
      }
      if (method === 'manga.session.release') {
        protectionHistory.push({ op: 'release', chapterIds: [] });
        return { kind: 'result' as const, requestId: 3, data: { released: true } };
      }
      if (method === 'manga.pages.window') {
        if (failWindow) throw new Error('WINDOW_FETCH_FAILED');
        const target = params['chapterId'] === 'ch-a' ? chA : chB;
        return {
          kind: 'result' as const,
          requestId: 4,
          data: { ...target, totalPages: wrongTotal ? 99 : 2, pageStart: 0 } as unknown as JsonObject,
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  };

  const coordinator = MangaChapterPreparationCoordinator.forRuntime(runtime as never);

  // Case 1: empty prior history -> replace([ch-a]) succeeds, window() throws -> releaseProtection rollback.
  await assert.rejects(
    () => coordinator.activate(chA, 2, () => true, false, () => true),
    /WINDOW_FETCH_FAILED/,
  );
  assert.deepEqual(protectionHistory, [
    { op: 'replace', chapterIds: ['ch-a'] },
    { op: 'release', chapterIds: [] },
  ]);

  // Activate ch-a cleanly.
  failWindow = false;
  await coordinator.activate(chA, 2, () => true, false, () => true);

  // Case 2: non-empty prior history [ch-a] -> replace([ch-b, ch-a]) succeeds, window returns wrong totalPages -> replace([ch-a]) rollback.
  protectionHistory.length = 0;
  wrongTotal = true;
  await assert.rejects(
    () => coordinator.activate(chB, 2, () => true, false, () => true),
    /MANGA_SESSION_CONTENT_CHANGED/,
  );
  assert.deepEqual(protectionHistory, [
    { op: 'replace', chapterIds: ['ch-b', 'ch-a'] },
    { op: 'replace', chapterIds: ['ch-a'] },
  ]);

  // Case 3: concurrent close() while window() fails must NOT issue stale rollback replaceProtection/releaseProtection.
  protectionHistory.length = 0;
  failWindow = true;
  wrongTotal = false;
  const chC = makeChapter('ch-c', 2, 'mv-c', 2);
  let closeDuringWindow!: () => void;
  const closeRuntime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      setForeground: () => {}, setPaused: () => {}, setVisibleBooks: () => {},
      noteReadingPreparationIntent: () => {}, preparePersistedShelf: async () => {},
      observeDeepReadingPrefetchNetwork: () => () => {}, deepReadingPrefetchNetworkAllowed: () => false,
      canDeepReadingPrefetchWrite: async () => false, isMangaPreparationForeground: () => true,
      captureContentValidity: () => () => true, captureMangaImageContentValidity: () => () => true,
      waitForContentIdle: async () => {},
    }),
    supportsCoreCapability: () => true,
    request: async (method: string, params: JsonObject = {}) => {
      if (method === 'manga.session.runtime') return { kind: 'result' as const, requestId: 1, data: { runtimeEpoch: 9 } };
      if (method === 'manga.session.replace') {
        const chapters = params['chapters'] as Array<{ chapterId: string }>;
        protectionHistory.push({ op: 'replace', chapterIds: chapters.map((ch) => ch.chapterId) });
        return { kind: 'result' as const, requestId: 2, data: { protected: chapters.length, runtimeEpoch: 9 } };
      }
      if (method === 'manga.session.release') {
        protectionHistory.push({ op: 'release', chapterIds: [] });
        return { kind: 'result' as const, requestId: 3, data: { released: true } };
      }
      if (method === 'manga.pages.window') {
        closeDuringWindow();
        throw new Error('WINDOW_AFTER_CLOSE');
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const closeCoordinator = MangaChapterPreparationCoordinator.forRuntime(closeRuntime as never);
  closeDuringWindow = () => { void closeCoordinator.close(); };
  await assert.rejects(
    () => closeCoordinator.activate(chC, 2, () => true, false, () => true),
    /WINDOW_AFTER_CLOSE/,
  );
  assert.deepEqual(
    protectionHistory.filter((entry) => entry.op === 'release').length <= 1 &&
      protectionHistory.filter((entry) => entry.op === 'replace').length === 1,
    true,
    `concurrent close() must prevent stale rollback replaceProtection, saw ${JSON.stringify(protectionHistory)}`,
  );
});
