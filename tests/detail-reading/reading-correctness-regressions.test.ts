import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
});

const { ReaderControlDirectorySession } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReaderControlDirectorySession.ts');
const { createReaderControlSessionState } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts');
const { admitChapterPay } =
  await import('../../entry/src/main/ets/common/reading/ChapterPayActionPolicy.ts');
const { RemoteReadingGatewayError } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const { ReadingOfflineGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
hooks.deregister();

test('ReaderControlDirectorySession ignores structurally equal session proxies without republishing chrome', () => {
  let publishCount = 0;
  let applyWindowCount = 0;
  const initial = createReaderControlSessionState();
  const session = new ReaderControlDirectorySession(initial, {
    publish: () => { publishCount += 1; },
    applyWindowPolicy: () => { applyWindowCount += 1; },
    geometry: () => ({ layout: () => ({}) } as never),
    cancelAutomaticStart: () => {},
    scheduleSpeechFollow: () => {},
    publishClosing: () => {},
    windowOwnedByControl: () => false,
    preparation: () => ({ suspend: () => {}, drain: () => {} }),
    search: () => ({} as never),
    bumpSearchRevision: () => {},
    replace: () => ({} as never),
    preparePage: () => {},
    resetSearch: () => {},
    canResumeReading: () => true,
    resumeAutomatic: () => {},
  });

  session.admit(initial);
  session.request(initial);
  assert.equal(publishCount, 1);

  const proxyClone = { ...initial, location: { ...initial.location } };
  session.admit(proxyClone);
  session.request(proxyClone);
  assert.equal(publishCount, 1);
  assert.equal(applyWindowCount, 1);
});

test('admitChapterPay fails closed with sourceVersionChanged on missing/drifted catalog rows even when allowCached=true', async () => {
  await assert.rejects(
    () => admitChapterPay('text', async () => undefined, () => true, true),
    (err: unknown) => err instanceof RemoteReadingGatewayError && err.code === 'sourceVersionChanged',
  );
  await assert.rejects(
    () => admitChapterPay('text', async () => ({
      index: 0, title: 'Vol 1', url: 'https://example.test/vol', navigable: false,
      state: 'missing', cachedBytes: 0, attempts: 0, maxAttempts: 0, raw: {},
    }), () => true, true),
    (err: unknown) => err instanceof RemoteReadingGatewayError && err.code === 'sourceVersionChanged',
  );
});

test('ReadingOfflineGateway.prefetchWindow skips cancelled/queued/paused/cached chapters and dispatches priority -1', async () => {
  const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
  const statuses = [
    { chapterIndex: 0, state: 'cancelled', cachedBytes: 0, title: 'Ch0', url: 'https://ex.test/0', attempts: 0, maxAttempts: 3 },
    { chapterIndex: 1, state: 'queued', cachedBytes: 0, title: 'Ch1', url: 'https://ex.test/1', attempts: 0, maxAttempts: 3 },
    { chapterIndex: 2, state: 'missing', cachedBytes: 0, title: 'Ch2', url: 'https://ex.test/2', attempts: 0, maxAttempts: 3 },
    { chapterIndex: 3, state: 'paused', cachedBytes: 0, title: 'Ch3', url: 'https://ex.test/3', attempts: 0, maxAttempts: 3 },
    { chapterIndex: 4, state: 'completed', cachedBytes: 100, title: 'Ch4', url: 'https://ex.test/4', attempts: 0, maxAttempts: 3 },
  ];
  const runtime = {
    supportsCoreCapability: () => true,
    imageResources: {
      prefetchReadingImage: async () => {},
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => true,
    },
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
    request: async (method: string, params: Record<string, unknown>) => {
      requests.push({ method, params });
      if (method === 'cache.book.status') {
        return { data: { sourceId: 'src-1', bookId: 'book-1', chapterCount: 5, chapters: statuses } };
      }
      if (method === 'cache.book.prefetch') {
        return {
          data: {
            sourceId: 'src-1',
            bookId: 'book-1',
            chapterRange: params['chapterRange'],
            chapterCount: 5,
            prefetchedCount: 1,
            queuedIndexes: [2],
            alreadyQueuedIndexes: [],
            skippedCachedIndexes: [],
            materializations: [],
          },
        };
      }
      if (method === 'chapter.content') {
        const idx = Number(params['chapterIndex'] ?? 0);
        const content = `Body ${idx}`;
        return {
          data: {
            sourceId: 'src-1',
            bookId: 'book-1',
            chapterTitle: `Ch${idx}`,
            content,
            via: 'cache',
            blocks: [{ kind: 'text', startScalar: 0, endScalar: content.length, text: content }],
          },
        };
      }
      if (method === 'cache.chapter.materialization.report') {
        return { data: {} };
      }
      throw new Error(`unexpected method: ${method}`);
    },
  };
  const offline = new ReadingOfflineGateway(runtime as never, undefined, false, undefined, true);
  const session = {
    identity: { sourceId: 'src-1', bookId: 'book-1' },
    detailUrl: 'https://ex.test/book',
    contentKind: 'text' as const,
    acquisitionMode: 'online' as const,
    sourceVersion: 'v1',
    book: { sourceId: 'src-1', bookId: 'book-1', title: 'Book', author: 'Author', coverUrl: '', intro: '', kind: '', lastChapter: '' },
    continuationVariables: [],
    entries: statuses.map((s) => ({
      index: s.chapterIndex, title: s.title, url: s.url, navigable: true, isVip: false, isPay: false,
      state: s.state as never, cachedBytes: s.cachedBytes, cached: s.cachedBytes > 0, raw: {},
    })),
  };

  await offline.prefetchWindow(session as never, 0, 5);
  const prefetches = requests.filter((r) => r.method === 'cache.book.prefetch');
  assert.equal(prefetches.length, 1);
  assert.deepEqual(prefetches[0].params['chapterRange'], [2, 3]);
  assert.equal(prefetches[0].params['priority'], -1);
});
