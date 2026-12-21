import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MangaChapterPreparationCoordinator,
  MangaSessionController,
  MangaSessionGateway,
  type MangaChapterResult,
} from '../../entry/src/main/ets/features/manga/application/MangaSession.ts';
import type { ReadingGatewayResponse } from '../../entry/src/main/ets/features/reading/application/ReadingGateway.ts';

function okResponse(data: Record<string, unknown>): ReadingGatewayResponse {
  return { kind: 'result', requestId: 1, data };
}

function makeChapter(chapterId: string = 'c1', chapterIndex: number = 0): MangaChapterResult {
  return {
    chapterIndex,
    chapterTitle: 'Chapter 1',
    cached: false,
    progressMapping: 'page',
    anchorMapping: 'page',
    manifest: {
      manifestVersion: 'v1',
      chapter: { sourceId: 'src1', bookId: 'book1', chapterId },
      pages: [
        { ordinal: 0, pageId: 'p0', resourceKey: 'r0', width: 800, height: 1200, tileHeight: 1200 },
      ],
      resources: [
        { resourceKey: 'r0', url: 'https://example.com/0.png', headers: {}, cachePolicy: 'default' },
      ],
    },
  } as unknown as MangaChapterResult;
}

test('M4-1 DTO mutation: releaseProtection rejects released: false with MANGA_SESSION_RELEASE_INVALID', async () => {
  const runtime = {
    request: async (method: string) => {
      if (method === 'manga.session.release') return okResponse({ released: false });
      throw new Error(`unexpected ${method}`);
    },
  } as never;
  const gateway = new MangaSessionGateway(runtime);
  await assert.rejects(
    () => gateway.releaseProtection(1, 42),
    /MANGA_SESSION_RELEASE_INVALID/,
  );
});

test('M4-1: MangaChapterPreparationCoordinator.close() failure preserves runtimeEpoch and active state so retry releases cleanly', async () => {
  let releaseCalls = 0;
  let shouldFailRelease = true;
  const runtime = {
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'manga.session.runtime') return okResponse({ runtimeEpoch: 7 });
      if (method === 'manga.session.replace') {
        const chapters = Array.isArray(params['chapters']) ? params['chapters'] : [];
        return okResponse({ protected: chapters.length, runtimeEpoch: 7 });
      }
      if (method === 'manga.session.release') {
        releaseCalls += 1;
        assert.equal(params['expectedRuntimeEpoch'], 7, 'retry must retain original runtimeEpoch');
        if (shouldFailRelease) throw new Error('RELEASE_FAILED');
        return okResponse({ released: true });
      }
      return okResponse({});
    },
  } as never;
  const gateway = new MangaSessionGateway(runtime);
  const lane = {
    queue: Promise.resolve() as Promise<unknown>,
    enqueue<T>(work: () => Promise<T>): Promise<T> {
      const next = this.queue.then(work, work);
      this.queue = next.catch(() => {});
      return next;
    },
  };
  const session = Object.create(MangaChapterPreparationCoordinator.prototype) as MangaChapterPreparationCoordinator;
  const sessionInternal = session as unknown as Record<string, unknown>;
  sessionInternal['gateway'] = gateway;
  sessionInternal['lane'] = lane;
  sessionInternal['cacheJobs'] = new Map();
  sessionInternal['drainingCacheJobs'] = new Set();
  sessionInternal['sessionEpoch'] = 1;
  sessionInternal['runtimeEpoch'] = 7;
  sessionInternal['readingActive'] = true;
  sessionInternal['generation'] = 1;
  sessionInternal['history'] = [makeChapter()];

  await assert.rejects(() => session.close(), /RELEASE_FAILED/);
  assert.equal((session as unknown as { runtimeEpoch?: number }).runtimeEpoch, 7, 'runtimeEpoch must remain set after failed release');
  assert.equal((session as unknown as { readingActive: boolean }).readingActive, true, 'readingActive must remain true after failed release');
  assert.equal((session as unknown as { history: MangaChapterResult[] }).history.length, 1, 'history must remain intact after failed release');

  shouldFailRelease = false;
  await session.close();
  assert.equal(releaseCalls, 2, 'retry must call releaseProtection again with the preserved runtimeEpoch');
  assert.equal((session as unknown as { runtimeEpoch?: number }).runtimeEpoch, undefined, 'runtimeEpoch must clear only after release succeeds');
  assert.equal((session as unknown as { readingActive: boolean }).readingActive, false);
});

test('M4-1: MangaSessionController.close("exit") failure preserves chapter, tiles, and position for continued reading and retry', async () => {
  let closeCalls = 0;
  let shouldFail = true;
  const leftChapters: MangaChapterResult[] = [];
  const preparation = {
    close: async () => {
      closeCalls += 1;
      if (shouldFail) throw new Error('RELEASE_REJECTED');
    },
    leaveCurrent: (chapter: MangaChapterResult) => {
      leftChapters.push(chapter);
    },
  };
  const resources = {
    release: () => {},
    endDisplaySession: () => {},
  };
  const controller = Object.create(MangaSessionController.prototype) as MangaSessionController;
  const internal = controller as unknown as Record<string, unknown>;
  const chapter = makeChapter('c1', 0);
  internal['generation'] = 3;
  internal['pageGeneration'] = 1;
  internal['active'] = new Map([['0:0', { ordinal: 0, tileIndex: 0 }]]);
  internal['inflight'] = new Map();
  internal['retained'] = { clear: () => {} };
  internal['facts'] = new Map([[0, chapter.manifest.pages[0]]]);
  internal['requests'] = new Map();
  internal['geometries'] = new Map([[0, { width: 800, height: 1200, tileHeight: 1200 }]]);
  internal['wanted'] = new Map();
  internal['native'] = new Map();
  internal['renewedBindings'] = new Map();
  internal['chapterData'] = chapter;
  internal['progress'] = { location: { pageIndex: 0 } };
  internal['restored'] = { pageIndex: 0 };
  internal['total'] = 1;
  internal['ordinal'] = 0;
  internal['preparation'] = preparation;
  internal['resources'] = resources;

  await assert.rejects(() => controller.close('exit'), /RELEASE_REJECTED/);
  assert.equal(internal['chapterData'], chapter, 'chapterData must survive failed release');
  assert.equal((internal['active'] as Map<string, unknown>).size, 1, 'active tiles must survive failed release');
  assert.deepEqual(internal['restored'], { pageIndex: 0 }, 'restored position must survive failed release');
  assert.equal(leftChapters.length, 0, 'leaveCurrent must not run on failed exit release');

  shouldFail = false;
  await controller.close('exit');
  assert.equal(closeCalls, 2);
  assert.equal(internal['chapterData'], undefined, 'chapterData must clear after release succeeds');
  assert.equal((internal['active'] as Map<string, unknown>).size, 0, 'active tiles must clear after release succeeds');
  assert.equal(leftChapters.length, 1);
});

test('M4-1: MangaSessionController.close("exit", true) force-tears down on unmount even when releaseProtection fails', async () => {
  let resetDisposed = 0;
  let displayEnded = 0;
  const leftChapters: MangaChapterResult[] = [];
  const chapter = makeChapter('c-unmount', 0);
  const controller = Object.create(MangaSessionController.prototype) as MangaSessionController;
  const internal = controller as unknown as Record<string, unknown>;
  internal['generation'] = 1;
  internal['pageGeneration'] = 1;
  internal['active'] = new Map([['0:0', { ordinal: 0, tileIndex: 0 }]]);
  internal['inflight'] = new Map();
  internal['retained'] = { clear: () => {} };
  internal['facts'] = new Map([[0, chapter.manifest.pages[0]]]);
  internal['requests'] = new Map();
  internal['geometries'] = new Map();
  internal['wanted'] = new Map();
  internal['native'] = new Map();
  internal['renewedBindings'] = new Map();
  internal['chapterData'] = chapter;
  internal['disposeActivationReset'] = () => { resetDisposed += 1; };
  internal['preparation'] = {
    close: async () => { throw new Error('RELEASE_REJECTED_ON_UNMOUNT'); },
    leaveCurrent: (ch: MangaChapterResult) => { leftChapters.push(ch); },
  };
  internal['resources'] = {
    release: () => {},
    endDisplaySession: () => { displayEnded += 1; },
  };

  await assert.rejects(() => controller.close('exit', true), /RELEASE_REJECTED_ON_UNMOUNT/);
  assert.equal(resetDisposed, 1, 'unmount teardown must dispose activation reset listener even on release failure');
  assert.equal(displayEnded, 1, 'unmount teardown must end display session / release PixelMaps even on release failure');
  assert.equal(internal['chapterData'], undefined, 'unmount teardown must clear chapterData');
  assert.equal((internal['active'] as Map<string, unknown>).size, 0, 'unmount teardown must clear active tiles');
  assert.equal(leftChapters.length, 1, 'unmount teardown must call leaveCurrent');
});
