import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: READING_COMMON_SPECIFIERS,
  suffixes: READING_COMMON_SUFFIXES,
});

const {
  classifyRemoteReadingCommandFailure,
  isRemoteReadingCacheRecoveryEligible,
  RemoteReadingGatewayError,
} =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const { RemoteReadingSourceError } =
  await import('../../entry/src/main/ets/common/reading/RemoteContentAdmission.ts');
const { readReadingEntrySnapshot } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntrySnapshot.ts');
const { loadInitialReading } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingInitialChapter.ts');
const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
hooks.deregister();

test('classifyRemoteReadingCommandFailure keeps cache.book.status storage failures scoped to STORAGE_FAILURE', () => {
  const genericError = classifyRemoteReadingCommandFailure('cache.book.status', {
    message: 'source version drift or transport error',
    details: { category: 'SOURCE_RULE_FAILED' },
  });
  assert.notEqual(genericError.code, 'storageFailure');
  assert.equal(genericError.code, 'invalidResponse');

  const untypedError = classifyRemoteReadingCommandFailure('cache.book.status', new Error('unexpected rpc error'));
  assert.notEqual(untypedError.code, 'storageFailure');

  const realStorage = classifyRemoteReadingCommandFailure('cache.book.status', {
    message: 'sqlite io failure',
    details: { category: 'STORAGE_FAILURE' },
  });
  assert.equal(realStorage.code, 'storageFailure');
});

test('readReadingEntrySnapshot unwraps CACHE_DERIVED_CORRUPT and ReadingInitialChapter falls back on settled retry', async () => {
  await assert.rejects(
    () => readReadingEntrySnapshot(
      {
        supportsCoreCapability: (cap) => cap === 'reading.entry.snapshot.v1',
        async request() {
          throw {
            message: 'derived cache mismatch',
            details: { category: 'CACHE_DERIVED_CORRUPT' },
          };
        },
      },
      'src-novel',
      'https://book.example/1',
      0,
      () => true,
    ),
    (err: unknown) => err instanceof RemoteReadingGatewayError && err.code === 'cacheDerivedCorrupt',
  );

  let pending: { kind: 'restored'; presentationPending: boolean; progress: { bookId: string; chapterIndex: number; chapterOffset: number; chapterProgress: number; updatedAt: number; bodyVersion: string; processingVersion: string } } | undefined = {
    kind: 'restored',
    presentationPending: true,
    progress: {
      bookId: 'book',
      chapterIndex: 0,
      chapterOffset: 10,
      chapterProgress: 0.1,
      updatedAt: 1,
      bodyVersion: 'bv1',
      processingVersion: 'pv1',
    },
  };
  let calls = 0;
  const events: string[] = [];
  const toc = { bookId: 'book', entries: [{ index: 0, title: '第一章', downloadState: 'cached' as const }] };
  await loadInitialReading(12, {
    selection: {
      token: () => 4,
      isActive: (l, s) => l === 12 && s === 4,
      hasFailed: () => false,
      target: () => ({ chapterIndex: undefined, bookmark: undefined }),
      positionContext: () => undefined,
    },
    session: {
      bookId: () => 'book',
      isLocal: () => true,
      sourceSwitchRequested: () => false,
      remoteSession: () => undefined,
      activeGateway: () => ({
        hasPendingSourceSwitch: () => false,
        pendingPresentedProgress: () => pending,
        awaitPresentedProgressPersistence: async () => {
          const snapshot = pending?.progress;
          pending = undefined;
          events.push('settled');
          return snapshot;
        },
        async loadProgress() { return { kind: 'missing' as const }; },
        async loadEntrySnapshot() {
          calls += 1;
          if (calls === 1) return undefined;
          throw new RemoteReadingGatewayError('cacheDerivedCorrupt', 'retry derived corrupt', 'chapter.content');
        },
      }),
      ensureSession: async () => {},
      retirePreparedSession: () => {},
      waitForContentIdle: async () => {},
    },
    layout: {
      loadAppearance: async () => {},
      loadSettings: async () => {},
      paragraphBoundaryMode: () => 'lineSeparated',
      startTrace: () => {},
      trace: () => {},
    },
    catalog: {
      discardPreparedEntry: () => {},
      clearChapterWindow: () => {},
      loadToc: async () => { events.push('toc'); return toc; },
      admitFullToc: () => {},
      admitSnapshotToc: () => true,
      configureChapterWindow: () => {},
      readableToc: () => toc.entries,
    },
    opening: {
      restoreProgress: () => {},
      openInitialChapter: async () => { events.push('open'); },
      fail: (error) => assert.fail(`should not fail: ${error.message}`),
    },
  });
  assert.deepEqual(events, ['settled', 'toc', 'open']);
});

test('BookAcquisitionCoordinator preserves manga contentKind across cached session admission', async () => {
  const coordinator = new BookAcquisitionCoordinator(async (method) => {
    if (method === 'source.list') {
      return {
        type: 'result',
        requestId: 1,
        data: {
          sources: [
            { sourceId: 'comic-src', name: 'MangaSource', enabled: true, sourceVersion: 'v1', bookSource: { bookSourceType: 2 } },
          ],
        },
      };
    }
    if (method === 'search-book.get') {
      return {
        type: 'result',
        requestId: 2,
        data: { book: null },
      };
    }
    if (method === 'cache.book.status') {
      return {
        type: 'result',
        requestId: 3,
        data: {
          sourceId: 'comic-src',
          bookId: 'https://comic.example/feirenzai',
          sourceVersion: 'v1',
          tocAvailable: true,
          chapters: [
            { chapterIndex: 0, title: '第1话', url: 'https://comic.example/feirenzai/1', navigable: true, proofState: 'verified' },
          ],
        },
      };
    }
    throw new Error(`unexpected method: ${method}`);
  });
  try {
    const session = await coordinator.acquireBook({
      sourceId: 'comic-src',
      bookId: 'https://comic.example/feirenzai',
      detailUrl: 'https://comic.example/feirenzai',
      title: '非人哉',
      author: '一汪空气',
      contentKind: 'manga',
    });
    assert.equal(session.contentKind, 'manga');
    assert.equal(session.acquisitionMode, 'offline');
    assert.equal(session.requiresContextRefresh, true);
    assert.equal(session.entries.length, 1);
  } finally {
    coordinator.close();
  }
});

test('RemoteReadingContract classifies SOURCE_DISABLED/EMPTY categories and skips cache fallback for non-HTTP RemoteReadingSourceError', () => {
  const disabled = classifyRemoteReadingCommandFailure('chapter.content', {
    message: 'source disabled',
    details: { category: 'SOURCE_DISABLED' },
  });
  assert.equal(disabled.code, 'commandFailed');
  assert.equal(disabled.category, 'SOURCE_DISABLED');

  const contentEmpty = classifyRemoteReadingCommandFailure('chapter.content', {
    message: 'empty content',
    details: { category: 'SOURCE_CONTENT_EMPTY' },
  });
  assert.equal(contentEmpty.code, 'invalidResponse');
  assert.equal(contentEmpty.category, 'SOURCE_CONTENT_EMPTY');

  const tocEmpty = classifyRemoteReadingCommandFailure('book.toc', {
    message: 'empty toc',
    details: { category: 'SOURCE_TOC_EMPTY' },
  });
  assert.equal(tocEmpty.code, 'emptyToc');
  assert.equal(tocEmpty.category, 'SOURCE_TOC_EMPTY');

  for (const kind of [
    'SOURCE_UNAVAILABLE',
    'SOURCE_AUTH_REQUIRED',
    'SOURCE_PAYWALL',
    'SOURCE_TOC_EMPTY',
    'SOURCE_CONTENT_EMPTY',
    'SOURCE_PARSE_FAILED',
    'LOCAL_BOOK_UNMATERIALIZED',
    'SOURCE_HTTP_FAILED',
  ] as const) {
    assert.equal(
      isRemoteReadingCacheRecoveryEligible(new RemoteReadingSourceError(kind, `err ${kind}`, 'chapter.content')),
      false,
      `expected cache recovery disabled for ${kind}`,
    );
  }
});

test('BookAcquisitionCoordinator and classifyRemoteReadingCommandFailure block fallback on non-recovery categories and keep PROCESSING_CONTEXT_STALE recoveryHint', async () => {
  for (const cat of [
    'LOCAL_BOOK_UNMATERIALIZED',
    'SOURCE_UNAVAILABLE',
    'SOURCE_AUTH_REQUIRED',
    'SOURCE_PAYWALL',
    'SOURCE_SWITCH_PENDING',
  ] as const) {
    const classified = classifyRemoteReadingCommandFailure('chapter.content', {
      event: { requestId: 1, error: { code: 'INVALID_PARAMS', message: cat, details: { category: cat } } },
    });
    assert.equal(classified.category, cat);
    assert.equal(isRemoteReadingCacheRecoveryEligible(classified), false);

    let remoteDispatched = false;
    const coordinator = new BookAcquisitionCoordinator(async (method) => {
      if (method === 'source.list') {
        return {
          type: 'result',
          requestId: 1,
          data: {
            sources: [
              { sourceId: 'src-nonfallback', name: 'Source', enabled: true, sourceVersion: 'v1' },
            ],
          },
        };
      }
      if (method === 'search-book.get') {
        return { type: 'result', requestId: 2, data: { book: null } };
      }
      if (method === 'cache.book.status') {
        throw { message: cat, details: { category: cat } };
      }
      remoteDispatched = true;
      throw new Error(`unexpected fallback dispatch: ${method}`);
    });
    try {
      await assert.rejects(
        () => coordinator.acquireBook({
          sourceId: 'src-nonfallback',
          bookId: `https://book.example/${cat}`,
          detailUrl: `https://book.example/${cat}`,
          title: 'Book',
          author: 'Author',
        }),
        (err: unknown) => err instanceof RemoteReadingGatewayError && err.category === cat,
      );
      assert.equal(remoteDispatched, false, `${cat} must not fall through to remote recovery`);
    } finally {
      coordinator.close();
    }
  }
  const stale = classifyRemoteReadingCommandFailure('chapter.content', {
    event: {
      requestId: 2,
      error: {
        code: 'INVALID_PARAMS',
        message: 'stale',
        details: { reason: 'PROCESSING_CONTEXT_STALE', recovery: 'reimport_original_with_position_migration' },
      },
    },
  });
  assert.equal(stale.code, 'positionContextStale');
  assert.equal(stale.diagnostic?.recoveryHint, 'reimport_original_with_position_migration');
  assert.match(stale.message, /重新导入本地原书/);
});
