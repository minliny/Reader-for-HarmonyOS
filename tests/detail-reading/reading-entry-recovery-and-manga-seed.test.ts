import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const portModules = new Map<string, string>([
  ['@kit.ImageKit', 'export const image = {};'],
  ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@ohos.hilog', 'export default { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@reader/core-harmony', 'export class ReaderCoreRequestError extends Error {}'],
]);

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const port = portModules.get(specifier);
    return port === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
  },
});

const { classifyRemoteReadingCommandFailure, RemoteReadingGatewayError } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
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
    selectionToken: () => 4,
    isSelectionActive: (l, s) => l === 12 && s === 4,
    ensureSession: async () => {},
    hasFailed: () => false,
    startTrace: () => {},
    trace: () => {},
    loadAppearance: async () => {},
    loadSettings: async () => {},
    bookId: () => 'book',
    isLocal: () => true,
    sourceSwitchRequested: () => false,
    hasPendingSourceSwitch: () => false,
    remoteSession: () => undefined,
    paragraphBoundaryMode: () => 'lineSeparated',
    preparedEntry: () => undefined,
    discardPreparedEntry: () => {},
    retirePreparedSession: () => {},
    waitForContentIdle: async () => {},
    clearChapterWindow: () => {},
    loadToc: async () => { events.push('toc'); return toc; },
    admitFullToc: () => {},
    admitSnapshotToc: () => true,
    configureChapterWindow: () => {},
    readableToc: () => toc.entries,
    selection: () => ({ chapterIndex: undefined, bookmark: undefined }),
    positionContext: () => undefined,
    requireKnownChapter: (i) => i ?? 0,
    restoreProgress: () => {},
    openInitialChapter: async () => { events.push('open'); },
    fail: (error) => assert.fail(`should not fail: ${error.message}`),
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
