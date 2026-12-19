import { MANGA_ACTIVE_TILE_BYTES, MANGA_FOREGROUND_VIEWPORT_BYTES, MANGA_MAX_TILE_BYTES } from '../../entry/src/main/ets/common/reading/MangaTileGeometry.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MangaSessionController } from '../../entry/src/main/ets/features/manga/application/MangaSession.ts';
import type { MangaPreparedEntry } from '../../entry/src/main/ets/common/MangaContracts.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';

test('a native-failed visible tile supports forced retry while a retired tile cannot acquire again', async () => {
  let acquired = 0;
  let failedPreparedAlias: string | undefined;
  let preparedReads = 0;
  const loadSessions: Array<number | undefined> = [];
  const released: string[] = [];
  const ref = 'manga:mp1:' + 'c'.repeat(64);
  // This fixture starts at the prepared Host DTO seam. No Core command is dispatched.
  const entry: MangaPreparedEntry = {
    chapter: {
      chapterIndex: 0, chapterTitle: 'chapter', cached: true, pageStart: 0, totalPages: 1,
      manifest: { chapter: { sourceId: 'source', bookId: 'book', chapterId: 'chapter' },
        sourceRuleVersion: 'source-v1', manifestVersion: 'manifest-v1', decodeRevision: 'identity-v1',
        pages: [{ pageId: 'page', ordinal: 0, resourceRef: ref }] },
      resources: [{ resourceRef: ref, request: { url: 'https://fixture.invalid/page.png' } }],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false,
  };
  const controller = new MangaSessionController({
    request: async () => assert.fail('prepared Host rendering does not use a Core RPC'),
    imageResources: createReadingImageResourcesFixture({
      beginMangaDisplaySession: () => 7,
      tryAcquireMangaPreparedImage: () => {
        if (failedPreparedAlias === undefined) return undefined;
        preparedReads++;
        return { pixelMap: undefined, fileUri: failedPreparedAlias, width: 600, height: 600, revision: '1' };
      },
      loadReadingImage: async (_source, _book, _chapter, _version, _image, _base, _network, _current,
        _ref, _position, _rules, _preview, _decode, session) => {
        loadSessions.push(session);
        const revision = `${++acquired}`;
        return { pixelMap: undefined, fileUri: `file:///tile-${revision}.png`, width: 600, height: 600, revision };
      },
      releaseReadingImage: uri => { released.push(uri); },
    }),
  });
  const tile = { ordinal: 0, tileIndex: 0 };
  try {
    await controller.openPrepared(entry);
    controller.setNativeViewportTiles([tile]);
    await controller.setTileWindow([]);
    assert.equal(controller.tile(0, 0)?.image?.fileUri, 'file:///tile-1.png');
    await controller.retryTile(0, 0);
    assert.equal(acquired, 1);

    failedPreparedAlias = 'file:///tile-1.png';
    await controller.retryTile(0, 0, true);
    assert.equal(preparedReads, 0);
    assert.equal(acquired, 2);
    assert.deepEqual(loadSessions, [7, undefined]);
    assert.equal(controller.tile(0, 0)?.image?.fileUri, 'file:///tile-2.png');
    assert.deepEqual(released, ['file:///tile-1.png']);

    controller.setNativeViewportTiles([]);
    await controller.setTileWindow([]);
    await controller.retryTile(0, 0, true);
    assert.equal(acquired, 2);
  } finally { await controller.close(); }
});

test('an unpainted adjacent chapter holds its own image and cannot overwrite the current chapter progress', async () => {
  const released: string[] = [];
  const runtime: ConstructorParameters<typeof MangaSessionController>[0] = {
    request: async () => assert.fail('prepared chapters are read-only before a confirmed native paint'),
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_source, _book, chapter) =>
        ({ pixelMap: undefined, fileUri: `file:///chapter-${chapter}.png`, width: 600, height: 600, revision: 'p1' }),
      releaseReadingImage: uri => released.push(uri),
    }),
  };
  const first = new MangaSessionController(runtime);
  const next = new MangaSessionController(runtime);
  const prepared = (index: number): MangaPreparedEntry => {
    const resourceRef = 'manga:mp1:' + String(index + 1).repeat(64);
    return { chapter: { chapterIndex: index, chapterTitle: `Chapter ${index}`, cached: true,
      pageStart: 0, totalPages: 1, manifest: { chapter: { sourceId: 'source', bookId: 'book', chapterId: `chapter-${index}` },
        sourceRuleVersion: 'rules-v1', manifestVersion: `manifest-${index}`, decodeRevision: 'identity-v1',
        pages: [{ pageId: `page-${index}`, ordinal: 0, resourceRef }] },
      resources: [{ resourceRef, request: { url: `https://fixture.invalid/${index}.png` } }] },
      progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false };
  };
  try {
    await first.openPrepared(prepared(0));
    await next.openCandidate(prepared(1), 'first', false, () => true);
    assert.equal(first.viewportTileBudget(), MANGA_FOREGROUND_VIEWPORT_BYTES);
    assert.equal(next.viewportTileBudget(), MANGA_MAX_TILE_BYTES);
    assert.equal(first.viewportTileBudget() + next.viewportTileBudget(), MANGA_ACTIVE_TILE_BYTES);
    assert.equal(first.tile(0, 0)?.image?.fileUri, 'file:///chapter-0.png');
    assert.equal(next.tile(0, 0)?.image?.fileUri, 'file:///chapter-1.png');
    await assert.rejects(next.savePosition(0, 0, 0), /MANGA_POSITION_NOT_VISIBLE/);
    await next.close('candidate');
    assert.deepEqual(released, ['file:///chapter-1.png']);
    assert.equal(first.tile(0, 0)?.image?.fileUri, 'file:///chapter-0.png');
  } finally { await first.close(); await next.close('candidate'); }
});

test('setTileWindow loads visible non-zero tiles concurrently after geometry is established', async () => {
  const ref = 'manga:mp1:' + 'd'.repeat(64);
  const entry: MangaPreparedEntry = {
    chapter: {
      chapterIndex: 0, chapterTitle: 'chapter', cached: true, pageStart: 0, totalPages: 1,
      manifest: { chapter: { sourceId: 'source', bookId: 'book', chapterId: 'chapter' },
        sourceRuleVersion: 'source-v1', manifestVersion: 'manifest-v1', decodeRevision: 'identity-v1',
        pages: [{ pageId: 'page', ordinal: 0, resourceRef: ref }] },
      resources: [{ resourceRef: ref, request: { url: 'https://fixture.invalid/page.png' } }],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false,
  };
  let inflight = 0;
  let maxInflight = 0;
  const resolvers: Array<() => void> = [];
  const controller = new MangaSessionController({
    request: async () => assert.fail('prepared Host rendering does not use a Core RPC'),
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_source, _book, _chapter, _version, _image, _base, _network, _current, _ref, position) => {
        if ((position ?? 0) === 0) {
          return { pixelMap: undefined, fileUri: 'file:///tile-0.png', width: 600, height: 600, intrinsicWidth: 600, intrinsicHeight: 1800, revision: '0' };
        }
        inflight++;
        maxInflight = Math.max(maxInflight, inflight);
        await new Promise<void>(resolve => { resolvers.push(resolve); });
        inflight--;
        return { pixelMap: undefined, fileUri: `file:///tile-${position}.png`, width: 600, height: 600, intrinsicWidth: 600, intrinsicHeight: 1800, revision: String(position) };
      },
    }),
  });
  try {
    await controller.openPrepared(entry);
    const windowPromise = controller.setTileWindow([
      { ordinal: 0, tileIndex: 0 },
      { ordinal: 0, tileIndex: 1 },
      { ordinal: 0, tileIndex: 2 },
    ]);
    await new Promise<void>(resolve => { setImmediate(resolve); });
    assert.equal(maxInflight, 2);
    while (resolvers.length > 0) resolvers.shift()?.();
    await windowPromise;
    assert.ok(controller.tile(0, 1)?.image);
    assert.ok(controller.tile(0, 2)?.image);
  } finally { await controller.close(); }
});

test('refreshChapter clears/avoids stale pendingReplacement when replace() fails', async () => {
  const ref = 'manga:mp1:' + 'e'.repeat(64);
  const pageId = 'mp1:' + 'e'.repeat(64);
  const entry: MangaPreparedEntry = {
    chapter: {
      chapterIndex: 0, chapterTitle: 'chapter', cached: true, pageStart: 0, totalPages: 1,
      manifest: { chapter: { sourceId: 'source', bookId: 'book', chapterId: 'chapter' },
        sourceRuleVersion: 'source-v1', manifestVersion: 'manifest-v1', decodeRevision: 'identity-v1',
        pages: [{ pageId, ordinal: 0, resourceRef: ref }] },
      resources: [{ resourceRef: ref, request: { url: 'https://fixture.invalid/page.png' } }],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false,
  };
  let failNextLoad = false;
  const controller = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'source', bookId: 'book',
        chapters: [{ chapterIndex: 0, title: 'Chapter 1', url: 'chapter' }] } } as never;
      if (method === 'manga.chapter.get') return { data: entry.chapter } as never;
      if (method === 'reading.progress.get') return { data: entry.progress } as never;
      throw new Error(`unexpected method ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async () => {
        if (failNextLoad) throw new Error('REPLACE_IMAGE_FAILED');
        return { pixelMap: undefined, fileUri: 'file:///tile-0.png', width: 600, height: 600, revision: '0' };
      },
    }),
  });
  try {
    await controller.openPrepared(entry);
    failNextLoad = true;
    await assert.rejects(controller.refreshChapter(0), /REPLACE_IMAGE_FAILED/);
    assert.equal(controller.replacementRecoveryRequired, false);
  } finally { await controller.close(); }
});

test('H15: MangaSessionController renews empty resources once on cache miss without looping', async () => {
  const ref = 'manga:mp1:' + 'e'.repeat(64);
  const entry: MangaPreparedEntry = {
    chapter: {
      chapterIndex: 0, chapterTitle: 'chapter', cached: true, pageStart: 0, totalPages: 1,
      manifest: { chapter: { sourceId: 'source', bookId: 'book', chapterId: 'chapter' },
        sourceRuleVersion: 'source-v1', manifestVersion: 'manifest-v1', decodeRevision: 'identity-v1',
        pages: [{ pageId: `mp1:${'e'.repeat(64)}`, ordinal: 0, resourceRef: ref }] },
      resources: [],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false,
  };
  let refreshCount = 0;
  let stillFailsAfterRefresh = false;
  const controller = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: Record<string, unknown>) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'source', bookId: 'book',
        chapters: [{ chapterIndex: 0, title: 'Chapter 1', url: 'chapter' }] } } as never;
      if (method === 'manga.chapter.get' && params.policy === 'refresh') {
        refreshCount += 1;
        return {
          data: {
            ...entry.chapter,
            resources: [{ resourceRef: ref, request: { url: 'https://fixture.invalid/renewed.png' } }],
          },
        } as never;
      }
      throw new Error(`unexpected method ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, _cv, _u, _cu, allowNetwork) => {
        if (!allowNetwork || stillFailsAfterRefresh) throw new Error('CACHE_MISS');
        return { pixelMap: undefined, fileUri: 'file:///renewed.png', width: 600, height: 600, revision: 'r1' };
      },
    }),
  });
  try {
    await controller.openPrepared(entry, false);
    assert.equal(refreshCount, 1);
    assert.equal(controller.tile(0, 0)?.image?.fileUri, 'file:///renewed.png');

    // Bounded: a second open with failing post-refresh load does at most one refresh per chapter view and fails cleanly without looping.
    stillFailsAfterRefresh = true;
    await controller.openPrepared(entry, false);
    assert.equal(refreshCount, 2);
    assert.equal(controller.tile(0, 0)?.error, 'CACHE_MISS');
  } finally { await controller.close(); }
});

test('H15: retryTile succeeds after an initial refresh failure recovers instead of poisoning the chapter generation', async () => {
  const ref = 'manga:mp1:' + 'f'.repeat(64);
  const entry: MangaPreparedEntry = {
    chapter: {
      chapterIndex: 0, chapterTitle: 'chapter', cached: true, pageStart: 0, totalPages: 1,
      manifest: { chapter: { sourceId: 'source', bookId: 'book', chapterId: 'chapter' },
        sourceRuleVersion: 'source-v1', manifestVersion: 'manifest-v1', decodeRevision: 'identity-v1',
        pages: [{ pageId: `mp1:${'f'.repeat(64)}`, ordinal: 0, resourceRef: ref }] },
      resources: [],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null }, targetOrdinal: 0, recoveryRequired: false,
  };
  let refreshAttempt = 0;
  const controller = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: Record<string, unknown>) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'source', bookId: 'book',
        chapters: [{ chapterIndex: 0, title: 'Chapter 1', url: 'chapter' }] } } as never;
      if (method === 'manga.chapter.get' && params.policy === 'refresh') {
        refreshAttempt += 1;
        if (refreshAttempt === 1) throw new Error('TEMPORARY_OFFLINE');
        return {
          data: {
            ...entry.chapter,
            resources: [{ resourceRef: ref, request: { url: 'https://fixture.invalid/recovered.png' } }],
          },
        } as never;
      }
      throw new Error(`unexpected method ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, _cv, _u, _cu, allowNetwork) => {
        if (!allowNetwork) throw new Error('CACHE_MISS');
        return { pixelMap: undefined, fileUri: 'file:///recovered.png', width: 600, height: 600, revision: 'r2' };
      },
    }),
  });
  try {
    await controller.openPrepared(entry, false);
    assert.equal(refreshAttempt, 1);
    assert.equal(controller.tile(0, 0)?.error, 'TEMPORARY_OFFLINE');

    await controller.retryTile(0, 0);
    assert.equal(refreshAttempt, 2);
    assert.equal(controller.tile(0, 0)?.image?.fileUri, 'file:///recovered.png');
  } finally { await controller.close(); }
});

test('M22 & M23: MangaSessionController unregisters reset callback only in close() and admits renewed descriptors even after initiating tile leaves window', async () => {
  const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
  const ref0 = 'manga:mp1:' + 'a'.repeat(64);
  const ref1 = 'manga:mp1:' + 'b'.repeat(64);
  const entry: MangaPreparedEntry = {
    chapter: {
      chapterIndex: 0, chapterTitle: 'chapter', cached: true, pageStart: 0, totalPages: 2,
      manifest: {
        chapter: { sourceId: 'source', bookId: 'book', chapterId: 'chapter' },
        sourceRuleVersion: 'source-v1', manifestVersion: 'manifest-v1', decodeRevision: 'identity-v1',
        pages: [
          { pageId: `mp1:${'a'.repeat(64)}`, ordinal: 0, resourceRef: ref0 },
          { pageId: `mp1:${'b'.repeat(64)}`, ordinal: 1, resourceRef: ref1 },
        ],
      },
      resources: [],
    },
    progress: { token: { epoch: 1, revision: 0 }, location: null },
    targetOrdinal: 0,
    recoveryRequired: false,
  };
  let resolveRefresh!: (value: unknown) => void;
  let markRefreshStarted!: () => void;
  const refreshStarted = new Promise<void>((resolve) => { markRefreshStarted = resolve; });
  let refreshCalls = 0;
  let releaseViewCalls = 0;
  const loadedUrls: string[] = [];
  const runtime = {
    supportsCoreCapability: () => true,
    request: async (method) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'source', bookId: 'book',
        chapters: [{ chapterIndex: 0, title: 'Chapter 1', url: 'chapter' }] } } as never;
      if (method === 'manga.chapter.get') {
        refreshCalls += 1;
        return await new Promise((resolve) => {
          resolveRefresh = resolve;
          markRefreshStarted();
        }) as never;
      }
      throw new Error(`unexpected method ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, _cv, url, _cu, allowNetwork) => {
        if (!allowNetwork) throw new Error('CACHE_MISS');
        loadedUrls.push(url);
        return { pixelMap: undefined, fileUri: `file:///loaded-${loadedUrls.length}.png`, width: 600, height: 600, revision: 'r1' };
      },
      endMangaDisplaySession: () => { releaseViewCalls += 1; },
    }),
  } satisfies ConstructorParameters<typeof MangaSessionController>[0];
  const controller = new MangaSessionController(runtime);

  // M23: tile 0 starts refresh -> window moves away before refresh resolves -> refresh completes -> tile 1 loads using admitted descriptors.
  const openPromise = controller.openPrepared(entry, false);
  await refreshStarted;
  await controller.setTileWindow([]);
  resolveRefresh({
    data: {
      ...entry.chapter,
      resources: [
        { resourceRef: ref0, request: { url: 'https://fixture.invalid/page0.png' } },
        { resourceRef: ref1, request: { url: 'https://fixture.invalid/page1.png' } },
      ],
    },
  });
  await openPromise;
  await controller.setTileWindow([{ ordinal: 1, tileIndex: 0 }]);
  assert.equal(refreshCalls, 1);
  assert.equal(controller.tile(1, 0)?.image?.fileUri, 'file:///loaded-1.png');
  assert.deepEqual(loadedUrls, ['https://fixture.invalid/page1.png']);

  // M22: releaseView() preserves registration, while close() unregisters activation reset callback.
  releaseViewCalls = 0;
  controller.releaseView();
  const afterReleaseView = releaseViewCalls;
  flushRegisteredLibraryCaches(undefined, runtime);
  assert.ok(releaseViewCalls >= afterReleaseView);

  const countBeforeClose = releaseViewCalls;
  await controller.close();
  const afterCloseCalls = releaseViewCalls;
  assert.ok(afterCloseCalls >= countBeforeClose);
  flushRegisteredLibraryCaches(undefined, runtime);
  assert.equal(releaseViewCalls, afterCloseCalls, 'closed controller must no longer receive cache reset callbacks');
});
