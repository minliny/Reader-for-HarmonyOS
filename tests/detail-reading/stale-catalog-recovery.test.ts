import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate as drainTasks } from 'node:timers/promises';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import {
  ReadingChapterWindow,
  readingChapterWindowOrder,
  type ReadingSessionChapter,
} from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.ArkUI': STRICT_ARKUI_FRAME_CALLBACK_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves': 'export default { initCurve: () => ({ interpolate: (x) => x }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => undefined };',
    '../../../app/ReaderTtsPrivacyPreferences':
      'export class ReaderTtsPrivacyPreferences { static isHidden() { return false; } static subscribe() { return () => {}; } static async read() { return {}; } }',
    '../../../app/ReaderWindowCoordinator':
      'export class ReaderWindowCoordinator { static metrics() { return { viewportWidth: 360, viewportHeight: 800, densityPixels: 3, scaledDensity: 3, windowRect: { width: 360, height: 800 }, ready: true, revision: 0 }; } }',
    '../../../ui/foundation/ReaderMotionPolicy':
      'export function readerMotionReducedFadeParam() { return {}; } export function readerMotionAnimateParam() { return {}; }',
    '../../../ui/foundation/MotionSpec':
      'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderTransitionSignals':
      'export function readerTransitionFrameSamplingEnabled() { return false; }',
    './ReaderAppearanceRenderStyle':
      'export function readerAppearanceSnapshotFontFamily() { return ""; } export function readerAppearanceChromeTone() { return "day"; }',
    './BookTurnNativeBridge':
      'export const BOOK_TURN_PROFILE_AUTOMATIC = 0; export const BOOK_TURN_PROFILE_MANUAL = 1; export const BOOK_TURN_PROFILE_RAPID = 2; ' +
      'export class BookTurnNativeBridge { session = { isReady: () => false }; scheduleTextures() {} surfaceLoaded() {} onNativeEvent() {} } export class BookTurnNativeEvent {} ' +
      'export function beginBookTurnMotion() {} export function bookTurnInput() { return {}; } ' +
      'export function stopBookTurnMotion() {} export function updateBookTurnMotionInPlace() {}',
    './ReaderPageGeometryHost':
      'export function firstReaderParagraphStart() { return 0; }',
    './ReaderUIFrameCallback':
      'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } }',
    '../application/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } }',
    '../application/ReadingPlatformBridge':
      'export class ReaderTtsCredentialStore { static instance = { load: async () => undefined, save: async () => {} }; }',
    '../application/ReaderTtsPreferenceHost': 'export class ReaderTtsPreferenceHost {}',
    '../application/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway {}',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
  },
});

const { readReadingCatalog } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntrySnapshot.ts');
const { ReadingSessionGateway, remoteReadingRefreshSeed } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
const {
  canonicalLegadoBookRequestIdentity,
  isSameLegadoBookRequestIdentity,
} = await import('../../entry/src/main/ets/features/reading/application/LegadoBookRequestIdentity.ts');
const { ReaderPageTurnController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
const { ReadingRenderState } =
  await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
const { decodeBookSearchResult } =
  await import('../../entry/src/main/ets/features/search/application/SearchGateway.ts');
hooks.deregister();

const SOURCE_ID = 'https://api-bc.wtzw.com';
const BOOK_ID = 'book-1805231';

function remoteSeed(sourceVersion: string = 'v6'): RemoteReadingBookSeed {
  return {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    sourceVersion,
    detailUrl: `${SOURCE_ID}/book/${BOOK_ID}`,
    tocUrl: `${SOURCE_ID}/toc/${BOOK_ID}`,
    book: { title: '重塑千禧年代', author: 'Author' },
    searchVariables: [],
    acquisitionMode: 'online',
  };
}

function remoteSession(count: number, sourceVersion: string, options: {
  catalogVersion?: string;
  navigable?: boolean;
  urlPrefix?: string;
} = {}): RemoteReadingSession {
  const catalogVersion = options.catalogVersion ?? `cat-${sourceVersion}`;
  const urlPrefix = options.urlPrefix ?? `${SOURCE_ID}/ch/${BOOK_ID}`;
  return {
    identity: { sourceId: SOURCE_ID, bookId: BOOK_ID },
    acquisitionMode: 'online',
    sourceVersion,
    catalogVersion,
    contextVersion: `ctx-${sourceVersion}`,
    detailUrl: `${SOURCE_ID}/book/${BOOK_ID}`,
    tocUrl: `${SOURCE_ID}/toc/${BOOK_ID}`,
    book: { title: '重塑千禧年代', author: 'Author' },
    continuationVariables: [],
    hostRequirements: [],
    entries: Array.from({ length: count }, (_v, index) => ({
      index,
      title: `第${index + 1}章`,
      url: `${urlPrefix}/${index}`,
      variables: [],
      ...(options.navigable === false ? { navigable: false } : {}),
    })),
  };
}

function chapterFixture(chapterIndex: number, overrides: Partial<ReadingSessionChapter> = {}): ReadingSessionChapter {
  return {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    chapterIndex,
    chapterTitle: `第${chapterIndex + 1}章`,
    chapterUrl: `${SOURCE_ID}/ch/${BOOK_ID}/${chapterIndex}`,
    content: '正文内容测试段落。\n第二行内容。',
    images: [],
    bodyVersion: `body-${chapterIndex}`,
    processingVersion: 'proc-1',
    contentVersion: `content-${chapterIndex}`,
    extractionVia: 'rule',
    ...overrides,
  };
}

function preparedEntryData(
  current: ReadingSessionChapter,
  options: { chapterCount?: number; chapterOffset?: number; chapterProgress?: number; revision?: string } = {},
) {
  const scalarCount = Array.from(current.content).length;
  const chapterCount = options.chapterCount ?? 5;
  return {
    kind: 'ready',
    sourceId: current.sourceId,
    bookId: current.bookId,
    chapterIndex: current.chapterIndex,
    chapterTitle: current.chapterTitle,
    baseUrl: current.chapterUrl ?? '',
    positionScope: {
      sourceId: current.sourceId,
      bookId: current.bookId,
      chapterIndex: current.chapterIndex,
      bodyVersion: current.bodyVersion,
      processingVersion: current.processingVersion,
    },
    progressRevision: 'rev-1',
    content: current.content,
    blocks: [{ type: 'text', startScalar: 0, endScalar: scalarCount, text: current.content }],
    progress: {
      sourceId: current.sourceId,
      bookId: current.bookId,
      chapterIndex: current.chapterIndex,
      chapterOffset: options.chapterOffset ?? 120,
      chapterProgress: options.chapterProgress ?? 0.5,
      updatedAt: 10,
      bodyVersion: current.bodyVersion,
      processingVersion: current.processingVersion,
    },
    navigation: {
      revision: options.revision ?? 'dir2-stale-source:test',
      chapterCount,
      readableChapterCount: 0,
      current: {
        index: current.chapterIndex,
        position: current.chapterIndex,
        title: current.chapterTitle,
        navigable: false,
      },
      before: [],
      after: [],
    },
    resumeOnly: true,
  };
}

async function createCatalogController(fixture: {
  sourceId: string;
  bookId: string;
  current: ReadingSessionChapter;
  runtime: ReadingGatewayRuntime;
  remoteSession?: RemoteReadingSession;
  remoteBookSeed?: RemoteReadingBookSeed;
}) {
  const { sourceId, bookId, current, runtime } = fixture;
  const window = new ReadingChapterWindow();
  const calls = { admitToc: 0, resumePaging: 0, catalogLoadFailed: 0 };
  const renderState = {
    published: {
      catalogPending: false,
      currentChapter: undefined as ReadingSessionChapter | undefined,
      activeChapterIndex: -1,
      catalogNavigation: undefined as unknown,
      suppressInitialUnverifiedPersist: false,
    },
    session: {
      mounted: false,
      exitRequested: false,
      phase: 'idle',
      entryCatalogLoading: false,
      entryCatalogLoadFailed: false,
      loadingChapterIndex: undefined as number | undefined,
      contentMetrics: undefined as unknown,
    },
    chrome: {
      tocEntries: [] as LocalReadingTocEntry[],
      chapterTitle: '',
      readerSettingsSnapshot: { navigationMode: 'paged', screenDirection: 'portrait' },
    },
    overlay: {
      readerRecoveryRequested: false,
      failureCode: '',
      failureHint: '',
      readerRecoveryActionLabel: '重试',
      readerRecoveryView: { message: '', visible: false, canRetry: false, generation: 0 },
    },
  };
  const ctx = {
    localSourceId: 'local',
    route: {
      sourceId: () => sourceId,
      bookId: () => bookId,
      bookKind: () => 'prose',
      appForeground: () => true,
      windowChromeActive: () => true,
      chapterSelectionToken: () => 1,
      isReaderIdentityCurrent: () => true,
      matchesReaderIdentity: (candidateSource: string, candidateBook: string) =>
        candidateSource === sourceId && candidateBook === bookId,
      totalChapters: () => 0,
      requestedChapterIndex: () => undefined,
      requestedBookmarkAnchor: () => undefined,
      sourceSwitchTransactionId: () => undefined,
      remoteSession: () => fixture.remoteSession,
      remoteBookSeed: () => fixture.remoteBookSeed,
      onRemoteSessionReady: () => undefined,
      onDirectoryProjectionChanged: () => undefined,
      onReadingFailure: () => undefined,
      onReadingReady: () => undefined,
      onChapterCommitted: () => undefined,
      registerExit: () => () => undefined,
      entryPresentationProvider: () => undefined,
    },
    renderState,
    shared: {
      chapterWindow: window,
      exitProgress: { resetExitDelivery: () => undefined },
      readingRecordHost: { begin: () => undefined, retire: () => undefined },
      directoryOps: {
        admitToc: (entries: LocalReadingTocEntry[], admit: (admitted: LocalReadingTocEntry[]) => void) => {
          calls.admitToc++;
          admit(entries);
        },
      },
      autoPage: {
        catalogLoadFailed: () => { calls.catalogLoadFailed++; },
        stop: () => undefined,
      },
      replaceRuntime: runtime,
    },
  };
  const effects = {
    measureEntry: (chapter: ReadingSessionChapter) => {
      renderState.published.currentChapter = chapter;
    },
    drainTurnPreparation: () => undefined,
    resumePaging: () => { calls.resumePaging++; },
  };
  const preferences = {
    admitCached: () => true,
    fontReady: () => true,
    loadAppearance: async () => undefined,
    loadSettings: async () => undefined,
    onChapterReady: () => undefined,
    restartEntry: () => undefined,
  };
  const controller = new ReaderChapterSessionController(
    ctx as never,
    preferences as never,
    () => undefined,
    effects as never,
  );
  // Drive the public mount lifecycle so the controller itself creates the
  // gateway and admits the resume-only prepared entry through the real
  // persisted first-frame path (no private-state injection).
  controller.beginMountSession();
  controller.finishMountSession();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((controller.gatewayOrUndefined() !== undefined && renderState.published.catalogPending) ||
      renderState.session.phase === 'failed') break;
    await drainTasks();
  }
  assert.ok(controller.gatewayOrUndefined(),
    `real mount session must install its reading gateway: ${String(renderState.overlay.failureCode)}`);
  assert.equal(controller.mounted(), true);
  assert.equal(renderState.published.catalogPending, true);
  assert.equal(calls.admitToc, 1, 'real mount must admit the prepared entry navigation once');
  assert.equal(renderState.published.currentChapter?.chapterIndex, current.chapterIndex);
  // Counters below measure the explicit hydrateCatalog phase only, matching the
  // previous pre-hydration baseline.
  calls.admitToc = 0;
  calls.resumePaging = 0;
  calls.catalogLoadFailed = 0;
  return { controller, window, calls, renderState, gateway: controller.gatewayOrUndefined()! };
}

for (const chapterCount of [1463, 2]) {
  test(`cold-start ${chapterCount}-chapter dir2-stale-source persisted catalog forces refresh instead of accepting 0 readable chapters`, async () => {
    const forceRefreshCalls: boolean[] = [];
    const refreshed = remoteSession(chapterCount, 'v7');
    const runtime: ReadingGatewayRuntime = {
      supportsCoreCapability: (capability: string) => capability === 'reading.catalog.page.v1',
      readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
      bookAcquisitions: () => ({
        acquireBook: async (_seed: RemoteReadingBookSeed, options?: { forceRefresh?: boolean }) => {
          forceRefreshCalls.push(options?.forceRefresh === true);
          return refreshed;
        },
        acquireBookWithBackgroundRefresh: async () => {
          assert.fail('cold stale catalog must force foreground refresh, not open stale cache');
        },
      } as never),
      request: async (method: string, params?: Record<string, unknown>) => {
        if (method === 'reading.catalog.page') {
          const offset = Number(params?.['offset'] ?? 0);
          const limit = Number(params?.['limit'] ?? 256);
          const slice = Array.from(
            { length: Math.min(limit, chapterCount - offset) },
            (_v, rel) => {
              const index = offset + rel;
              return { index, position: index, title: `第${index + 1}章`, navigable: false };
            },
          );
          return {
            requestId: 1,
            ok: true,
            data: {
              kind: 'ready',
              sourceId: SOURCE_ID,
              bookId: BOOK_ID,
              revision: `dir2-stale-source:${BOOK_ID}`,
              chapterCount,
              readableChapterCount: 0,
              offset,
              entries: slice,
            },
          };
        }
        if (method === 'cache.book.status') {
          return {
            requestId: 2,
            ok: true,
            data: {
              sourceId: SOURCE_ID,
              bookId: BOOK_ID,
              catalogVersion: refreshed.catalogVersion,
              contextVersion: refreshed.contextVersion,
              chapters: refreshed.entries.map(entry => ({
                chapterIndex: entry.index,
                title: entry.title,
                url: entry.url,
                navigable: true,
              })),
            },
          };
        }
        assert.fail(`unexpected RPC ${method}`);
      },
    };

    const persisted = await readReadingCatalog(runtime, SOURCE_ID, BOOK_ID, () => true);
    assert.ok(persisted);
    assert.equal(persisted.entries.length, chapterCount);
    assert.equal(persisted.readableChapterCount, 0);

    const gateway = new ReadingSessionGateway(
      SOURCE_ID,
      BOOK_ID,
      { kind: 'remote', seed: remoteSeed('v7') },
      runtime,
    );
    const toc = await gateway.loadToc(BOOK_ID, () => true);
    assert.deepEqual(forceRefreshCalls, [true]);
    assert.equal(toc.entries.length, chapterCount);
    assert.equal(toc.entries.every(entry => entry.navigable !== false), true);
  });
}

test('warm retained source.session still forces acquireBook(forceRefresh: true) when persisted catalog has 0 readable chapters', async () => {
  const staleRetained = remoteSession(4, 'v6', { catalogVersion: 'cat-v6', navigable: true });
  const refreshed = remoteSession(4, 'v7', { catalogVersion: 'cat-v7', navigable: true });
  const forceRefreshCalls: Array<{ forceRefresh?: boolean; seedVersion: string }> = [];
  let publishedSession: RemoteReadingSession | undefined;

  const runtime: ReadingGatewayRuntime = {
    supportsCoreCapability: (capability: string) => capability === 'reading.catalog.page.v1',
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
    bookAcquisitions: () => ({
      currentSourceVersion: async () => staleRetained.sourceVersion,
      acquireBook: async (seed: RemoteReadingBookSeed, options?: { forceRefresh?: boolean }) => {
        forceRefreshCalls.push({ forceRefresh: options?.forceRefresh, seedVersion: seed.sourceVersion });
        return refreshed;
      },
      acquireBookWithBackgroundRefresh: async () => {
        assert.fail('expected forceRefresh path rather than cache admission');
      },
    } as never),
    request: async (method: string) => {
      if (method === 'reading.catalog.page') {
        return {
          requestId: 1,
          ok: true,
          data: {
            kind: 'ready',
            sourceId: SOURCE_ID,
            bookId: BOOK_ID,
            revision: 'dir2-stale-source:retained',
            chapterCount: 4,
            readableChapterCount: 0,
            offset: 0,
            entries: [0, 1, 2, 3].map(index => ({ index, position: index, title: `第${index + 1}章`, navigable: false })),
          },
        };
      }
      if (method === 'cache.book.status') {
        return {
          requestId: 2,
          ok: true,
          data: {
            sourceId: SOURCE_ID,
            bookId: BOOK_ID,
            catalogVersion: refreshed.catalogVersion,
            contextVersion: refreshed.contextVersion,
            chapters: refreshed.entries.map(entry => ({
              chapterIndex: entry.index,
              title: entry.title,
              url: entry.url,
              navigable: true,
            })),
          },
        };
      }
      assert.fail(`unexpected RPC ${method}`);
    },
  };

  const gateway = new ReadingSessionGateway(
    SOURCE_ID,
    BOOK_ID,
    { kind: 'remote', session: staleRetained, onSessionReady: next => { publishedSession = next; } },
    runtime,
  );
  const toc = await gateway.loadToc(BOOK_ID, () => true);
  assert.deepEqual(forceRefreshCalls, [{ forceRefresh: true, seedVersion: 'v6' }]);
  assert.equal(publishedSession, refreshed);
  assert.equal(toc.entries.length, 4);
  assert.equal(toc.entries[3].navigable, true);
});

test('warm retained source.session recovers when reading.catalog.page is missing and cache.book.status reports stale/non-navigable catalog', async () => {
  for (const staleMode of ['sourceVersionChanged', 'zeroNavigable'] as const) {
    const staleRetained = remoteSession(3, 'v6', { catalogVersion: 'cat-v6', navigable: false });
    const refreshed = remoteSession(3, 'v7', { catalogVersion: 'cat-v7', navigable: true });
    let statusCalls = 0;
    let acquireCalls = 0;

    const runtime: ReadingGatewayRuntime = {
      supportsCoreCapability: (capability: string) => capability === 'reading.catalog.page.v1',
      readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
      bookAcquisitions: () => ({
        currentSourceVersion: async () => refreshed.sourceVersion,
        acquireBook: async (_seed: RemoteReadingBookSeed, options?: { forceRefresh?: boolean }) => {
          acquireCalls += 1;
          assert.equal(options?.forceRefresh, true);
          return refreshed;
        },
        acquireBookWithBackgroundRefresh: async () => assert.fail('unexpected non-forced acquire'),
      } as never),
      request: async (method: string) => {
        if (method === 'reading.catalog.page') {
          return { requestId: 1, ok: true, data: { kind: 'missing', sourceId: SOURCE_ID, bookId: BOOK_ID } };
        }
        if (method === 'cache.book.status') {
          statusCalls += 1;
          if (statusCalls === 1) {
            return {
              requestId: 2,
              ok: true,
              data: {
                sourceId: SOURCE_ID,
                bookId: BOOK_ID,
                catalogVersion: staleMode === 'sourceVersionChanged' ? 'cat-v7-changed' : staleRetained.catalogVersion,
                contextVersion: staleRetained.contextVersion,
                chapters: staleRetained.entries.map(entry => ({
                  chapterIndex: entry.index,
                  title: entry.title,
                  url: entry.url,
                  navigable: false,
                })),
              },
            };
          }
          return {
            requestId: 3,
            ok: true,
            data: {
              sourceId: SOURCE_ID,
              bookId: BOOK_ID,
              catalogVersion: refreshed.catalogVersion,
              contextVersion: refreshed.contextVersion,
              chapters: refreshed.entries.map(entry => ({
                chapterIndex: entry.index,
                title: entry.title,
                url: entry.url,
                navigable: true,
              })),
            },
          };
        }
        assert.fail(`unexpected RPC ${method}`);
      },
    };

    const gateway = new ReadingSessionGateway(
      SOURCE_ID,
      BOOK_ID,
      { kind: 'remote', session: staleRetained },
      runtime,
    );
    const toc = await gateway.loadToc(BOOK_ID, () => true);
    assert.equal(acquireCalls, 1);
    assert.equal(statusCalls, 2);
    assert.equal(toc.entries.filter(entry => entry.navigable !== false).length, 3);
  }
});

function catalogRuntime(
  entries: Pick<LocalReadingTocEntry, 'index' | 'title' | 'navigable'>[],
  snapshotRequests?: Record<string, unknown>[],
  prepared?: Record<string, unknown>,
): ReadingGatewayRuntime {
  return {
    supportsCoreCapability: (capability: string) => capability === 'reading.catalog.page.v1' ||
      (snapshotRequests !== undefined && capability === 'reading.entry.snapshot.v1') ||
      (prepared !== undefined && capability === 'reading.entry.firstFrame.v1'),
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
    ...(prepared === undefined ? {} : { readPreparedEntryAsync: async () => prepared }),
    request: async (method: string, params?: Record<string, unknown>) => {
      if (method === 'reading.entry.snapshot' && snapshotRequests !== undefined) {
        snapshotRequests.push(params ?? {});
        throw new Error('snapshot request captured');
      }
      if (method === 'reading.catalog.page') {
        const offset = Number(params?.['offset'] ?? 0);
        const limit = Number(params?.['limit'] ?? 256);
        return {
          requestId: 1,
          ok: true,
          data: {
            kind: 'ready',
            sourceId: SOURCE_ID,
            bookId: BOOK_ID,
            revision: 'dir2-stale-source:test',
            chapterCount: entries.length,
            readableChapterCount: entries.filter(entry => entry.navigable !== false).length,
            offset,
            entries: entries.slice(offset, offset + limit).map((entry, position) => ({
              index: entry.index,
              position: offset + position,
              title: entry.title,
              navigable: entry.navigable !== false,
            })),
          },
        };
      }
      assert.fail(`unexpected RPC ${method}`);
    },
  };
}

test('resumeOnly reconciliation clears resumeOnly only when chapter identity matches and keeps chapter 2 across 2 -> 3 -> 2', async () => {
  const refreshed = remoteSession(5, 'v7', { urlPrefix: `${SOURCE_ID}/v7/${BOOK_ID}` });
  const resumeUrl = refreshed.entries[2].url;
  const snapshotRequests: Record<string, unknown>[] = [];
  const current = chapterFixture(2, { chapterUrl: resumeUrl });
  const runtime = catalogRuntime(
    refreshed.entries,
    snapshotRequests,
    preparedEntryData(current, { chapterCount: 5, chapterOffset: 2226, chapterProgress: 0.9 }),
  );
  const session = await createCatalogController({
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    current,
    runtime,
    remoteSession: refreshed,
  });
  const gateway = session.gateway;
  const window = session.window;
  // A resume-only expansion has no explicit target. A verified one must request this chapter by index.
  const partial = { ...current, documentRange: { startScalar: 0, endScalar: 5, totalScalars: 50 } };
  await assert.rejects(gateway.completeEntryChapter(partial, () => true), /snapshot request captured/);
  await session.controller.hydrateCatalog();
  assert.deepEqual(session.calls, { admitToc: 1, resumePaging: 1, catalogLoadFailed: 0 });
  await assert.rejects(gateway.completeEntryChapter(partial, () => true), /snapshot request captured/);
  assert.deepEqual(snapshotRequests.map(request => request.chapterIndex), [undefined, 2]);
  assert.equal(window.position(2), 2, 'matched navigable chapter 2 must join the readable directory');
  assert.equal(window.contains(2), true);
  assert.equal(window.adjacentChapterIndex(2, 1), 3);

  const chapter3 = chapterFixture(3, { chapterUrl: refreshed.entries[3].url });
  window.setCurrent(chapter3);
  assert.equal(window.adjacentChapterIndex(3, -1), 2);
  const backToChapter2 = window.get(2);
  assert.ok(backToChapter2, 'chapter 2 must stay in window after 2 -> 3');
  window.setCurrent(backToChapter2);
  assert.equal(window.adjacentChapterIndex(2, 1), 3);
});

test('resumeOnly reconciliation rejects URL identity mismatch and preserves resumeOnly for still-non-navigable entries', async () => {
  const refreshed = remoteSession(4, 'v7', { urlPrefix: `${SOURCE_ID}/v7/${BOOK_ID}` });
  // Mismatched URL case
  const mismatchedCurrent = chapterFixture(2, { chapterUrl: `${SOURCE_ID}/old-v6/${BOOK_ID}/99` });
  const mismatchRuntime = catalogRuntime(
    refreshed.entries,
    undefined,
    preparedEntryData(mismatchedCurrent, { chapterCount: 4 }),
  );
  const mismatchSession = await createCatalogController({
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    current: mismatchedCurrent,
    runtime: mismatchRuntime,
    remoteSession: refreshed,
  });
  const mismatchWindow = mismatchSession.window;

  await assert.rejects(mismatchSession.controller.hydrateCatalog(), {
    message: 'READING_CATALOG_CURRENT_CHAPTER_IDENTITY_MISMATCH',
  });
  assert.deepEqual(mismatchSession.calls, { admitToc: 0, resumePaging: 0, catalogLoadFailed: 1 });
  assert.equal(mismatchSession.renderState.session.entryCatalogLoadFailed, true);
  assert.equal(mismatchSession.renderState.published.catalogPending, false);
  assert.equal(mismatchSession.renderState.session.entryCatalogLoading, false);
  assert.equal(mismatchWindow.currentIndex(), 2);
  assert.equal(mismatchWindow.get(2)?.chapterUrl, mismatchedCurrent.chapterUrl);
  assert.equal(mismatchWindow.contains(2), false);
  assert.equal(mismatchWindow.adjacentChapterIndex(2, 1), undefined, 'mismatched resume chapter must stay restricted');
  assert.equal(mismatchWindow.position(2), -1);

  // Still non-navigable volume group preserves resumeOnly
  const groupChapter = chapterFixture(2, { chapterUrl: refreshed.entries[2].url });
  const groupEntries: LocalReadingTocEntry[] = refreshed.entries.map(entry => ({
    index: entry.index,
    title: entry.title,
    navigable: entry.index !== 2,
    downloadState: 'unknown',
  }));
  const groupRuntime = catalogRuntime(
    groupEntries,
    undefined,
    preparedEntryData(groupChapter, { chapterCount: 4 }),
  );
  const groupSession = await createCatalogController({
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    current: groupChapter,
    runtime: groupRuntime,
    remoteSession: refreshed,
  });
  const groupWindow = groupSession.window;
  assert.equal(groupSession.gateway.reconcileResumeChapter(groupChapter, groupEntries), 'resume-only');
  const retainedOrder = readingChapterWindowOrder(groupEntries, 2);
  assert.deepEqual(retainedOrder, [0, 1, 2, 3]);

  await groupSession.controller.hydrateCatalog();
  assert.deepEqual(groupSession.calls, { admitToc: 1, resumePaging: 1, catalogLoadFailed: 0 });
  assert.equal(groupWindow.currentIndex(), 2);
  assert.equal(groupWindow.adjacentChapterIndex(2, 1), 3);
  assert.equal(groupWindow.position(2), -1, 'non-navigable resume chapter must not enter the readable directory');
  assert.equal(groupWindow.contains(2), false);
  const chapter3 = chapterFixture(3, { chapterUrl: refreshed.entries[3].url });
  groupWindow.setCurrent(chapter3);
  assert.equal(groupWindow.adjacentChapterIndex(3, -1), 1,
    'leaving a non-navigable resume chapter must not make it a readable back target');
  assert.equal(groupWindow.get(2), undefined);
});

test('offline or failed catalog recovery keeps intra-chapter turns working and retries only on manual edge turns', () => {
  const renderState = new ReadingRenderState();
  renderState.session.mounted = true;
  renderState.session.entryCatalogLoadFailed = true;
  renderState.published.mounted = true;
  renderState.published.ready = true;
  renderState.published.catalogPending = false;
  renderState.published.publishedSelectionToken = 1;
  renderState.published.materializedSelectionToken = 1;

  const current = chapterFixture(2, { content: '正文内容测试段落第一页和第二页。' });
  renderState.published.currentChapter = current;
  renderState.published.chapterKeys.set(2, {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    chapterIndex: 2,
    layoutSignature: 'sig-1',
    contentVersion: current.contentVersion,
  });

  const chapterWindow = new ReadingChapterWindow();
  chapterWindow.configure(SOURCE_ID, BOOK_ID, [2], 2);
  chapterWindow.setCurrent(current);

  let catalogRequests = 0;
  const measuredAt: number[] = [];
  const route = {
    sourceId: () => SOURCE_ID,
    bookId: () => BOOK_ID,
    bookKind: () => 'remote',
    appForeground: () => true,
    windowChromeActive: () => true,
    interactionBlocked: () => false,
    controlObscured: () => false,
    externalInputCurrent: () => true,
    reduceMotion: () => true,
    chapterSelectionToken: () => 1,
    bookmarkIdentity: () => ({ sourceId: SOURCE_ID, bookId: BOOK_ID }),
  };

  const controller = new ReaderPageTurnController(
    {
      bookTurnComponentId: 'book-turn-test',
      route,
      renderState,
      shared: {
        chapterWindow,
        transientFeedback: { show: () => undefined },
        exitProgress: { writeActive: false, acquireWrite: () => () => undefined },
        progressProducers: { continuousInFlight: false },
        pageGeometry: {
          sessionViewportWidth: () => 360,
          sessionViewportHeight: () => 800,
          sessionLayout: () => ({} as never),
        },
      },
    } as never,
    () => undefined,
    () => undefined,
    () => undefined,
    {
      session: () => ({} as never),
      handoffPendingProgress: () => undefined,
      onProgressConfirmed: () => undefined,
      onChapterCommitted: () => undefined,
      requestCatalog: () => { catalogRequests += 1; },
      openNextChapter: () => assert.fail('stale 1-chapter window has no chapter 3 yet'),
      retireChapterPlayback: () => undefined,
      requestExit: () => undefined,
      applyRequestedChapter: () => undefined,
      applyDeferredChapterSelection: () => undefined,
      renderPage: () => ({} as never),
      scheduleSpeechFollow: () => undefined,
      invalidateSpeechFollow: () => undefined,
      onPageTurnCommitted: () => undefined,
      openControl: () => undefined,
      stepContinuous: () => ({ kind: 'ignored' } as never),
      discardAdjacentMeasurement: () => undefined,
      publishDestination: () => undefined,
      prepareNeighbour: () => undefined,
      measurePreviousChapter: () => undefined,
      measurePageAt: (_chapter, scalar) => { measuredAt.push(scalar); },
      observeChapterTransition: () => undefined,
      flushDeferredImages: () => undefined,
      resumeDeferredMeasurement: () => undefined,
      reprojectChapter: () => undefined,
    },
  );

  // Intra-chapter turn works offline without requesting catalog or hitting book end.
  renderState.published.currentPage = {
    chapterIndex: 2,
    startScalar: 0,
    endScalar: 6,
    layoutSignature: 'sig-1',
    fragments: [],
    isFirst: true,
    isLast: false,
  } as never;
  assert.equal(controller.knownBoundary('next', true), undefined);
  assert.deepEqual(controller.perform('next', 'manual'), { kind: 'preparing' });
  assert.deepEqual(measuredAt, [6]);
  assert.equal(catalogRequests, 0);

  // Chapter end while entryCatalogLoadFailed=true: passive/autoTimer checks do not return boundary:end and do not loop catalog requests.
  renderState.published.currentPage = {
    chapterIndex: 2,
    startScalar: 6,
    endScalar: current.content.length + 1,
    layoutSignature: 'sig-1',
    fragments: [],
    isFirst: false,
    isLast: true,
  } as never;
  assert.equal(controller.isUnknownCatalogEdge(2, 'next'), true);
  assert.deepEqual(controller.knownBoundary('next', false), { kind: 'preparing' });
  assert.deepEqual(controller.perform('next', 'autoTimer', 0), { kind: 'preparing' });
  assert.equal(catalogRequests, 0);

  // Manual edge turn triggers catalog retry and avoids false book-end boundary.
  assert.deepEqual(controller.knownBoundary('next', true), { kind: 'preparing' });
  assert.equal(catalogRequests, 1);

  assert.deepEqual(controller.perform('next', 'manual'), { kind: 'preparing' });
  assert.equal(catalogRequests, 2);
});

test('P1 diagnostic contracts preserve valid hilog formatting in GESTURE_DROP and defer root footer state sync', () => {
  const interactionSource = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderPageInteractionLayer.ets', import.meta.url),
    'utf8',
  );
  const dropStart = interactionSource.indexOf('private logGestureDrop(');
  assert.notEqual(dropStart, -1);
  const dropSnippet = interactionSource.slice(dropStart, dropStart + 450);
  assert.equal(dropSnippet.includes('%{public}.1f'), false);
  assert.equal(dropSnippet.includes('%{public}s'), true);
  assert.equal(dropSnippet.includes('.toFixed(1)'), true);

  const routeSurfaceSource = readFileSync(
    new URL('../../entry/src/main/ets/app/navigation/ReaderRouteStackSurface.ets', import.meta.url),
    'utf8',
  );
  const syncStart = routeSurfaceSource.indexOf('private syncRootFooterState(): void');
  assert.notEqual(syncStart, -1);
  const syncEnd = routeSurfaceSource.indexOf('private routePath(', syncStart);
  assert.notEqual(syncEnd, -1);
  const syncSnippet = routeSurfaceSource.slice(syncStart, syncEnd);
  assert.equal(syncSnippet.includes('Promise.resolve().then'), true);
  assert.equal(syncSnippet.includes('rootFooterSyncGeneration'), true);
  assert.equal(syncSnippet.includes('this.onRootFooterStateChange({ route, active, destinationCovered });'), true);
});

test('forced reload uses the active session and drops stale search variables when the registry advances', async () => {
  const session = remoteSession(3, 'v2', { catalogVersion: 'cat-v2', navigable: true });
  const next = remoteSession(4, 'v3', { catalogVersion: 'cat-v3', navigable: true });
  const received: RemoteReadingBookSeed[] = [];
  const runtime: ReadingGatewayRuntime = {
    bookAcquisitions: () => ({
      currentSourceVersion: async () => 'v3',
      acquireBook: async (seed: RemoteReadingBookSeed) => { received.push(seed); return next; },
    } as never),
    request: async () => assert.fail('unexpected RPC'),
  };
  const gateway = new ReadingSessionGateway(SOURCE_ID, BOOK_ID, {
    kind: 'remote', session,
    seed: { ...session.book, ...session.identity, sourceVersion: 'v1', detailUrl: 'https://expired.test/page' },
  }, runtime);
  assert.equal(await gateway.ensureRemoteSession(() => true, 'foreground', true), next);
  assert.equal(received.length, 1);
  assert.equal(received[0].sourceVersion, 'v3');
  assert.equal(received[0].detailUrl, BOOK_ID);
  assert.deepEqual(received[0].searchVariables, []);
});

test('ensureRemoteSession observes backgroundRefresh against published source.session and notifies onSessionReady', async () => {
  const initialSession = remoteSession(3, 'v1', { catalogVersion: 'cat-v1', navigable: true });
  const refreshedSession = remoteSession(4, 'v2', { catalogVersion: 'cat-v2', navigable: true });
  const readySessions: RemoteReadingSession[] = [];
  let resolveRefresh!: (session: RemoteReadingSession) => void;
  const backgroundRefresh = new Promise<RemoteReadingSession>((resolve) => {
    resolveRefresh = resolve;
  });

  const seed: RemoteReadingBookSeed = {
    sourceId: SOURCE_ID,
    sourceName: 'TestSource',
    bookId: BOOK_ID,
    bookUrl: BOOK_ID,
    title: '测试书',
    author: '测试作者',
    kind: 'novel',
    sourceVersion: 'v1',
  };
  const source: Extract<
    import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts').ReadingSessionSource,
    { kind: 'remote' }
  > = {
    kind: 'remote',
    seed,
    onSessionReady: (next: RemoteReadingSession): void => {
      readySessions.push(next);
    },
  };
  const runtime: ReadingGatewayRuntime = {
    supportsCoreCapability: (): boolean => true,
    readingEntryPreparations: () => ({ captureContentValidity: () => (): boolean => true } as never),
    bookAcquisitions: () => ({
      acquireBook: async () => assert.fail('unexpected forceRefresh acquire'),
      acquireBookWithBackgroundRefresh: async () => ({
        session: initialSession,
        backgroundRefresh,
      }),
    } as never),
    request: async () => assert.fail('unexpected RPC request'),
  };

  const gateway = new ReadingSessionGateway(SOURCE_ID, BOOK_ID, source, runtime);
  const acquired = await gateway.ensureRemoteSession((): boolean => true);
  assert.equal(acquired, initialSession);
  assert.equal(source.session, initialSession);
  assert.deepEqual(readySessions, [initialSession]);

  resolveRefresh(refreshedSession);
  await backgroundRefresh;
  await Promise.resolve();

  assert.equal(source.session, refreshedSession);
  assert.deepEqual(readySessions, [initialSession, refreshedSession]);
});

test('cross-version legacy inline-option bookId and 401 detailUrl recover via foreground book.search, preserve bookId, exit resumeOnly, and reuse facts.detailUrl on reopen', async () => {
  for (const mode of ['inline-options', 'http-401-no-inline'] as const) {
    const legacyBookId = mode === 'inline-options'
      ? `${SOURCE_ID}/api/book/detail?id=1805231,{"headers":{"AUTHORIZATION":"","qm-params":"","sign":"<old>"}}`
      : `${SOURCE_ID}/api/book/detail?id=1805231&from=app`;
    const freshCleanUrl = mode === 'inline-options'
      ? `${SOURCE_ID}/api/book/detail?id=1805231`
      : `${SOURCE_ID}/api/book/detail?from=app&id=1805231,{"headers":{"Authorization":"fresh-v7"}}`;
    const chapterPrefix = `${SOURCE_ID}/ch/1805231`;
    let persistedAcquisition: Record<string, unknown> = { sourceVersion: 'v6' };
    let persistedVariable: string | undefined;
    let catalogRecovered = false;
    let searchCalls = 0;
    const detailBookUrls: string[] = [];
    const detailBookIds: string[] = [];
    let requestSeq = 0;
    const heldSearchGates = Array.from({ length: 8 }, () => Promise.withResolvers<void>());
    let heldSearchDispatched = 0;
    let allHeldDispatched = Promise.withResolvers<void>();

    const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
      const id = ++requestSeq;
      const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
      if (method === 'source.list') {
        return result({
          sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true, bookSourceType: 0 }],
        });
      }
      if (method === 'search-book.get') {
        return result({
          book: {
            origin: SOURCE_ID,
            bookUrl: legacyBookId,
            name: '重塑千禧年代',
            author: 'Author',
            acquisition: persistedAcquisition,
            ...(persistedVariable === undefined ? {} : { variable: persistedVariable }),
          },
        });
      }
      if (method === 'book.search') {
        const keyword = String(params['keyword'] ?? '');
        if (keyword.startsWith('bg-saturation-')) {
          const slot = Number(keyword.slice('bg-saturation-'.length));
          heldSearchDispatched += 1;
          if (heldSearchDispatched === 8) allHeldDispatched.resolve();
          await heldSearchGates[slot].promise;
          return result({ sourceId: SOURCE_ID, sourceVersion: 'v7', books: [] });
        }
        searchCalls += 1;
        assert.equal(params['sourceId'], SOURCE_ID);
        assert.equal(keyword, '重塑千禧年代');
        assert.equal(params['page'], 1);
        return result({
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          books: [
            { bookId: `${SOURCE_ID}/blank-author`, title: '重塑千禧年代', author: '' },
            { bookId: `${SOURCE_ID}/wrong-author`, title: '重塑千禧年代', author: 'OtherAuthor' },
            {
              bookId: freshCleanUrl,
              title: '重塑千禧年代',
              author: 'Author',
              variables: { token: 'v7-fresh' },
            },
          ],
        });
      }
      if (method === 'book.detail') {
        const book = params['book'] as Record<string, unknown>;
        const bookUrl = String(params['bookUrl'] ?? '');
        detailBookIds.push(String(book['bookId']));
        detailBookUrls.push(bookUrl);
        if (bookUrl === legacyBookId) {
          throw Object.assign(new Error('HTTP 401'), {
            code: 'INTERNAL',
            details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
          });
        }
        assert.equal(book['bookId'], legacyBookId);
        assert.equal(bookUrl, freshCleanUrl);
        assert.deepEqual(book['variables'], { token: 'v7-fresh' });
        persistedAcquisition = { sourceVersion: 'v7', detailUrl: freshCleanUrl, catalogAt: Date.now() };
        persistedVariable = JSON.stringify({ token: 'v7-fresh' });
        return result({
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          contentKind: 'text',
          tocUrl: `${SOURCE_ID}/toc/1805231`,
          variables: { token: 'v7-fresh' },
          book: { bookId: legacyBookId, title: '重塑千禧年代', author: 'Author' },
        });
      }
      if (method === 'book.toc') {
        catalogRecovered = true;
        return result({
          sourceId: SOURCE_ID,
          bookId: legacyBookId,
          sourceVersion: 'v7',
          catalogVersion: 'cat-v7',
          contextVersion: 'ctx-v7',
          catalogAt: Date.now(),
          catalogInstalled: true,
          toc: [0, 1, 2, 3, 4].map(index => ({
            index,
            title: `第${index + 1}章`,
            url: `${chapterPrefix}/${index}`,
          })),
        });
      }
      if (method === 'cache.book.status') {
        return result({
          sourceId: SOURCE_ID,
          bookId: legacyBookId,
          tocAvailable: catalogRecovered,
          sourceVersion: 'v7',
          catalogVersion: 'cat-v7',
          contextVersion: 'ctx-v7',
          chapters: catalogRecovered
            ? [0, 1, 2, 3, 4].map(index => ({
                chapterIndex: index,
                title: `第${index + 1}章`,
                url: `${chapterPrefix}/${index}`,
                navigable: true,
              }))
            : [],
        });
      }
      assert.fail(`unexpected coordinator RPC ${method}`);
    });

    // Occupy all 8 non-foreground slots in BookRequestScheduler; if recovery book.search
    // defaulted to 'search' priority, it would starve instead of entering the foreground lane.
    const saturationTasks = heldSearchGates.map((_gate, slot) =>
      coordinator.request('book.search', { sourceId: SOURCE_ID, keyword: `bg-saturation-${slot}`, page: 1 }),
    );
    await allHeldDispatched.promise;

    const current = chapterFixture(2, { bookId: legacyBookId, chapterUrl: `${chapterPrefix}/2` });
    const prepared = preparedEntryData(current, {
      chapterCount: 5,
      chapterOffset: 120,
      chapterProgress: 0.5,
      revision: 'dir2-stale-source:cross-version',
    });
    const runtime: ReadingGatewayRuntime = {
      supportsCoreCapability: (capability: string) =>
        capability === 'reading.catalog.page.v1' || capability === 'reading.entry.firstFrame.v1',
      readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
      bookAcquisitions: () => coordinator,
      readPreparedEntryAsync: async () => prepared,
      request: async (method: string, params?: Record<string, unknown>) => {
        if (method === 'reading.catalog.page') {
          return {
            requestId: 1,
            ok: true,
            data: {
              kind: 'ready',
              sourceId: SOURCE_ID,
              bookId: legacyBookId,
              revision: 'dir2-stale-source:cross-version',
              chapterCount: 5,
              readableChapterCount: 0,
              offset: 0,
              entries: [0, 1, 2, 3, 4].map(index => ({
                index,
                position: index,
                title: `第${index + 1}章`,
                navigable: false,
              })),
            },
          };
        }
        return coordinator.request(method, params as never);
      },
    };

    const seed: RemoteReadingBookSeed = {
      sourceId: SOURCE_ID,
      bookId: legacyBookId,
      detailUrl: legacyBookId,
      title: '重塑千禧年代',
      author: 'Author',
      searchVariables: [],
    };
    const session = await createCatalogController({
      sourceId: SOURCE_ID,
      bookId: legacyBookId,
      current,
      runtime,
      remoteBookSeed: seed,
    });
    const gateway = session.gateway;
    const window = session.window;

    await session.controller.hydrateCatalog();
    for (const gate of heldSearchGates) gate.resolve();
    await Promise.all(saturationTasks);

    assert.equal(searchCalls, 1);
    assert.deepEqual(
      detailBookUrls,
      mode === 'inline-options' ? [freshCleanUrl] : [legacyBookId, freshCleanUrl],
    );
    assert.ok(detailBookIds.every(id => id === legacyBookId), 'bookId must remain invariant');
    assert.equal(gateway.remoteSession()?.identity.bookId, legacyBookId);
    assert.equal(gateway.remoteSession()?.detailUrl, freshCleanUrl);
    assert.deepEqual(session.calls, { admitToc: 1, resumePaging: 1, catalogLoadFailed: 0 });
    assert.equal(window.position(2), 2, 'recovered chapter 2 must join the readable directory');
    assert.equal(window.adjacentChapterIndex(2, 1), 3, 'chapter 4 (index 3) must be navigable after recovery');
    const chapter3 = chapterFixture(3, { bookId: legacyBookId, chapterUrl: `${chapterPrefix}/3` });
    window.setCurrent(chapter3);
    assert.equal(window.currentIndex(), 3);
    assert.equal(window.adjacentChapterIndex(3, -1), 2, 'chapter 2 must remain reachable backwards after recovery');
    const backToChapter2 = window.get(2);
    assert.ok(backToChapter2, 'chapter 2 must stay in window after 2 -> 3');
    window.setCurrent(backToChapter2);
    assert.equal(window.adjacentChapterIndex(2, 1), 3);

    // Same-version second open must directly use persisted facts.detailUrl without re-searching.
    const reopenSession = await coordinator.acquireBook(seed, { forceRefresh: true }, 'foreground');
    assert.equal(searchCalls, 1, 'same-version reopen must not invoke book.search');
    assert.equal(reopenSession.identity.bookId, legacyBookId);
    assert.equal(reopenSession.detailUrl, freshCleanUrl);
    assert.equal(detailBookUrls.at(-1), freshCleanUrl);
    coordinator.close();
  }
});

test('cross-version book.search recovery rejects blank-author candidates instead of impersonating a match', async () => {
  const legacyBookId = `${SOURCE_ID}/api/book/detail?id=99,{"headers":{"sign":"old"}}`;
  const detailUrls: string[] = [];
  let searchCalls = 0;
  let seq = 0;
  const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
    const id = ++seq;
    const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
    if (method === 'source.list') {
      return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true }] });
    }
    if (method === 'search-book.get') {
      return result({
        book: { origin: SOURCE_ID, bookUrl: legacyBookId, name: '空作者书籍', author: '', acquisition: { sourceVersion: 'v6' } },
      });
    }
    if (method === 'book.search') {
      searchCalls += 1;
      return result({
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        books: [{ bookId: `${SOURCE_ID}/hijack`, title: '空作者书籍', author: '' }],
      });
    }
    if (method === 'book.detail') {
      detailUrls.push(String(params['bookUrl'] ?? ''));
      throw Object.assign(new Error('HTTP 401'), {
        code: 'INTERNAL',
        details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
      });
    }
    if (method === 'cache.book.status') {
      return result({ sourceId: SOURCE_ID, bookId: legacyBookId, tocAvailable: false, chapters: [] });
    }
    if (method === 'search-book.put') return result({});
    assert.fail(`unexpected RPC ${method}`);
  });

  await assert.rejects(
    coordinator.acquireBook({
      sourceId: SOURCE_ID,
      bookId: legacyBookId,
      detailUrl: legacyBookId,
      title: '空作者书籍',
      author: '',
      searchVariables: [],
    }, { forceRefresh: true }, 'foreground'),
  );
  assert.equal(searchCalls, 0);
  assert.deepEqual(detailUrls, [legacyBookId]);
  coordinator.close();
});

// Error from reader-cli 3e8992d77 --session-ndjson: source.import with
// rules.detail=[{kind:'xPath',expression:'//title'}], then book.detail
// with detailResponse='<?xml version="1.0"?><broken>'. The CLI supplies no category.
const incompleteXml = {
  code: 'INTERNAL',
  message: 'rule engine error: rule chain step 0 failed: invalid XML input for XPath: XML parsing error at 29: {UnclosedElement}',
  retryable: true,
  details: { contentErrorKind: 'parse_unknown' },
};

test('stale detail with an incomplete XML response searches once and retries only the same identity', async () => {
  const bookId = SOURCE_ID + '/detail?id=401';
  const fresh = bookId + ',{"headers":{"X-Channel":"current"}}';
  const calls: string[] = [];
  const book = { bookId, title: 'History', author: 'Author' };
  let seq = 0;
  const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
    const id = ++seq;
    const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
    if (method === 'source.list') return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true }] });
    if (method === 'search-book.get') return result({
      book: { origin: SOURCE_ID, bookUrl: bookId, acquisition: { sourceVersion: 'v6' } },
    });
    calls.push(method === 'book.detail' ? String(params.bookUrl) : method);
    if (method === 'book.detail') {
      if (params.bookUrl === bookId) {
        throw Object.assign(new Error(incompleteXml.message), {
          event: { type: 'error', protocolVersion: 1, requestId: id, error: incompleteXml },
        });
      }
      return result({ sourceId: SOURCE_ID, sourceVersion: 'v7', book, tocUrl: SOURCE_ID + '/toc' });
    }
    if (method === 'book.search') {
      return result({ sourceId: SOURCE_ID, sourceVersion: 'v7', books: [{ ...book, detailUrl: fresh }] });
    }
    if (method === 'book.toc') return result({
      sourceId: SOURCE_ID, sourceVersion: 'v7', bookId, catalogInstalled: true,
      catalogVersion: 'catalog', contextVersion: 'context', toc: [{ index: 0, title: 'First', url: SOURCE_ID + '/ch/0' }],
    });
    assert.fail('unexpected RPC ' + method);
  });
  try {
    const session = await coordinator.acquireBook({ ...book, sourceId: SOURCE_ID, detailUrl: bookId },
      { forceRefresh: true }, 'foreground');
    assert.deepEqual(calls, [bookId, 'book.search', fresh, 'book.toc']);
    assert.equal(session.identity.bookId, bookId);
    assert.equal(session.detailUrl, fresh);
  } finally { coordinator.close(); }
});

test('stale detail format recovery requires a prior version and preserves the original failure without a safe match', async () => {
  const bookId = SOURCE_ID + '/detail?id=401';
  const seed = { bookId, sourceId: SOURCE_ID, title: 'History', author: 'Author', detailUrl: bookId };
  const format = { category: 'SOURCE_RESPONSE_FORMAT', stage: 'book.detail' };
  const parse = incompleteXml.details;
  const scenarios: Array<{
    label: string; prior?: string; details: Record<string, unknown>; code?: string;
    currentUrl?: string; expectedSearches?: number;
  }> = [
    { label: 'stale format, rejected identity', prior: 'v6', details: format, expectedSearches: 1 },
    { label: 'stale XML, rejected identity', prior: 'v6', details: parse, expectedSearches: 1 },
    { label: 'unversioned', details: parse },
    { label: 'blank version', prior: ' ', details: format },
    { label: 'same version', prior: 'v7', details: parse },
    { label: 'current detail equals ID', prior: 'v6', details: parse, currentUrl: bookId },
    { label: 'current detail', prior: 'v6', details: format, currentUrl: bookId + '&sign=current' },
    { label: 'missing required value', prior: 'v6', details: { ...parse, requiredResultFailure: true } },
    { label: 'unsupported', prior: 'v6', details: { ...parse, unsupported: true } },
    { label: 'syntax', prior: 'v6', details: { contentErrorKind: 'rule_syntax' } },
    { label: 'syntax over format', prior: 'v6', details: { ...format, contentErrorKind: 'rule_syntax' } },
    { label: 'timed out', prior: 'v6', details: parse, code: 'TIMEOUT' },
    { label: 'cancelled', prior: 'v6', details: parse, code: 'CANCELLED' },
    { label: 'storage', prior: 'v6', details: { ...parse, category: 'STORAGE_FAILURE' } },
    { label: 'environment', prior: 'v6', details: { ...parse, category: 'NETWORK_ENVIRONMENT' } },
  ];
  for (const scenario of scenarios) {
    const calls: string[] = [];
    const failure = Object.assign(new Error('original failure'), { code: scenario.code ?? 'INTERNAL', details: scenario.details });
    const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
      const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: 1, type: 'result' as const, data });
      if (method === 'source.list') return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true }] });
      if (method === 'search-book.get') return result({
        book: { origin: SOURCE_ID, bookUrl: bookId, acquisition: { sourceVersion: scenario.prior } },
      });
      if (method === 'search-book.put') return result({});
      calls.push(method === 'book.detail' ? String(params.bookUrl) : method);
      if (method === 'book.detail') throw failure;
      if (method === 'book.search') return result({
        sourceId: SOURCE_ID, sourceVersion: 'v7', books: [{ title: seed.title, author: seed.author, bookId: SOURCE_ID + '/detail?id=402' }],
      });
      assert.fail('unexpected RPC ' + method);
    });
    try {
      const requestedUrl = scenario.currentUrl ?? bookId;
      await assert.rejects(coordinator.acquireBook({
        ...seed, sourceVersion: 'v7', detailUrl: requestedUrl, detailUrlSourceVersion: scenario.currentUrl ? 'v7' : undefined,
      }, { forceRefresh: true }, 'foreground'), (e: unknown) =>
        e instanceof Error && 'causeValue' in e && e.causeValue === failure, scenario.label);
      assert.deepEqual(calls, scenario.expectedSearches ? [requestedUrl, 'book.search'] : [requestedUrl], scenario.label);
    } finally { coordinator.close(); }
  }
});

test('book.detail transient failures (HTTP 500, 429, 408, NETWORK_ENVIRONMENT) never trigger book.search', async () => {
  const legacyBookId = `${SOURCE_ID}/v1/book/1805231?sign=old`;
  const transientErrors: Array<{ label: string; error: Error }> = [
    {
      label: 'HTTP 500',
      error: Object.assign(new Error('HTTP 500'), {
        code: 'INTERNAL',
        details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 500 },
      }),
    },
    {
      label: 'HTTP 429',
      error: Object.assign(new Error('HTTP 429'), {
        code: 'INTERNAL',
        details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 429 },
      }),
    },
    {
      label: 'HTTP 408',
      error: Object.assign(new Error('HTTP 408'), {
        code: 'INTERNAL',
        details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 408 },
      }),
    },
    {
      label: 'NETWORK_ENVIRONMENT timeout',
      error: Object.assign(new Error('request timed out'), {
        code: 'TIMEOUT',
        details: { category: 'NETWORK_ENVIRONMENT', phase: 'transport', stage: 'request.dispatch', transient: true },
      }),
    },
  ];

  for (const scenario of transientErrors) {
    let searchCalls = 0;
    let detailCalls = 0;
    let seq = 0;
    const coordinator = new BookAcquisitionCoordinator(async (method) => {
      const id = ++seq;
      const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
      if (method === 'source.list') {
        return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true }] });
      }
      if (method === 'search-book.get') {
        return result({
          book: { origin: SOURCE_ID, bookUrl: legacyBookId, name: '重塑千禧年代', author: 'Author', acquisition: { sourceVersion: 'v6' } },
        });
      }
      if (method === 'book.search') {
        searchCalls += 1;
        return result({ sourceId: SOURCE_ID, sourceVersion: 'v7', books: [] });
      }
      if (method === 'book.detail') {
        detailCalls += 1;
        throw scenario.error;
      }
      if (method === 'cache.book.status') {
        return result({ sourceId: SOURCE_ID, bookId: legacyBookId, tocAvailable: false, chapters: [] });
      }
      if (method === 'search-book.put') return result({});
      assert.fail(`unexpected RPC ${method}`);
    });

    await assert.rejects(
      coordinator.acquireBook({
        sourceId: SOURCE_ID,
        bookId: legacyBookId,
        detailUrl: legacyBookId,
        title: '重塑千禧年代',
        author: 'Author',
        searchVariables: [],
      }, { forceRefresh: true }, 'foreground'),
      `expected failure for ${scenario.label}`,
    );
    assert.equal(detailCalls, 1, `${scenario.label} should attempt book.detail once`);
    assert.equal(searchCalls, 0, `${scenario.label} must never trigger book.search`);
    coordinator.close();
  }
});

test('nested JS HTTP 401 on book.detail triggers foreground book.search recovery', async () => {
  const legacyBookId = `${SOURCE_ID}/api/book/nested-401?id=401`;
  const freshCleanUrl = `${SOURCE_ID}/api/book/nested-401?id=401,{"headers":{"Authorization":"fresh"}}`;
  const detailUrls: string[] = [];
  let searchCalls = 0;
  let seq = 0;
  const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
    const id = ++seq;
    const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
    if (method === 'source.list') {
      return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true }] });
    }
    if (method === 'search-book.get') {
      return result({
        book: { origin: SOURCE_ID, bookUrl: legacyBookId, name: '嵌套鉴权书籍', author: 'Author', acquisition: { sourceVersion: 'v6' } },
      });
    }
    if (method === 'book.search') {
      searchCalls += 1;
      return result({
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        books: [{ bookId: freshCleanUrl, title: '嵌套鉴权书籍', author: 'Author' }],
      });
    }
    if (method === 'book.detail') {
      const bookUrl = String(params['bookUrl'] ?? '');
      detailUrls.push(bookUrl);
      if (bookUrl === legacyBookId) {
        throw Object.assign(new Error('nested JS HTTP 401'), {
          code: 'INTERNAL',
          details: {
            category: 'SOURCE_HTTP_FAILED',
            outerStage: 'book.detail',
            stage: 'js.http',
            cause: { phase: 'response', httpStatus: 401 },
          },
        });
      }
      assert.equal(bookUrl, freshCleanUrl);
      return result({
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        contentKind: 'text',
        tocUrl: `${SOURCE_ID}/toc/nested-401`,
        book: { bookId: legacyBookId, title: '嵌套鉴权书籍', author: 'Author' },
      });
    }
    if (method === 'book.toc') {
      return result({
        sourceId: SOURCE_ID,
        bookId: legacyBookId,
        sourceVersion: 'v7',
        catalogVersion: 'cat-v7',
        contextVersion: 'ctx-v7',
        catalogInstalled: true,
        toc: [{ index: 0, title: '第1章', url: `${SOURCE_ID}/ch/nested-401/0` }],
      });
    }
    if (method === 'cache.book.status') {
      return result({ sourceId: SOURCE_ID, bookId: legacyBookId, tocAvailable: false, chapters: [] });
    }
    assert.fail(`unexpected RPC ${method}`);
  });

  const session = await coordinator.acquireBook({
    sourceId: SOURCE_ID,
    bookId: legacyBookId,
    detailUrl: legacyBookId,
    title: '嵌套鉴权书籍',
    author: 'Author',
    searchVariables: [],
  }, { forceRefresh: true }, 'foreground');
  assert.equal(searchCalls, 1);
  assert.deepEqual(detailUrls, [legacyBookId, freshCleanUrl]);
  assert.equal(session.identity.bookId, legacyBookId);
  assert.equal(session.detailUrl, freshCleanUrl);
  coordinator.close();
});

test('resolveFreshDetailTarget refuses ambiguous candidates sharing title/author or canonical URL base with distinct POST options', async () => {
  const scenarios: Array<{ label: string; legacyBookId: string; candidates: Array<Record<string, unknown>> }> = [
    {
      label: 'distinct URLs',
      legacyBookId: `${SOURCE_ID}/v1/book/ambig`,
      candidates: [
        { bookId: `${SOURCE_ID}/v2/book/ambig-a`, title: '重名书', author: 'Author' },
        { bookId: `${SOURCE_ID}/v2/book/ambig-b`, title: '重名书', author: 'Author' },
      ],
    },
    {
      label: 'distinct POST inline options sharing canonical URL base',
      legacyBookId: `${SOURCE_ID}/api/book,{"method":"POST","body":"id=000"}`,
      candidates: [
        { bookId: `${SOURCE_ID}/api/book,{"method":"POST","body":"id=111"}`, title: '重名书', author: 'Author' },
        { bookId: `${SOURCE_ID}/api/book,{"method":"POST","body":"id=222"}`, title: '重名书', author: 'Author' },
      ],
    },
  ];

  for (const scenario of scenarios) {
    let searchCalls = 0;
    const detailUrls: string[] = [];
    let seq = 0;
    const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
      const id = ++seq;
      const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
      if (method === 'source.list') {
        return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true }] });
      }
      if (method === 'search-book.get') {
        return result({
          book: { origin: SOURCE_ID, bookUrl: scenario.legacyBookId, name: '重名书', author: 'Author', acquisition: { sourceVersion: 'v6' } },
        });
      }
      if (method === 'book.search') {
        searchCalls += 1;
        return result({ sourceId: SOURCE_ID, sourceVersion: 'v7', books: scenario.candidates });
      }
      if (method === 'book.detail') {
        detailUrls.push(String(params['bookUrl'] ?? ''));
        throw Object.assign(new Error('HTTP 401'), {
          code: 'INTERNAL',
          details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
        });
      }
      if (method === 'cache.book.status') {
        return result({ sourceId: SOURCE_ID, bookId: scenario.legacyBookId, tocAvailable: false, chapters: [] });
      }
      if (method === 'search-book.put') return result({});
      assert.fail(`unexpected RPC ${method}`);
    });

    await assert.rejects(
      coordinator.acquireBook({
        sourceId: SOURCE_ID,
        bookId: scenario.legacyBookId,
        detailUrl: scenario.legacyBookId,
        title: '重名书',
        author: 'Author',
        searchVariables: [],
      }, { forceRefresh: true }, 'foreground'),
      `expected ambiguity rejection for ${scenario.label}`,
    );
    assert.equal(searchCalls, 1, `${scenario.label} should inspect search results once`);
    assert.deepEqual(detailUrls, [scenario.legacyBookId], `${scenario.label} must not pick ambiguous candidate`);
    coordinator.close();
  }
});

test('resolveFreshDetailTarget hard-rejects single same-title/same-author candidates with conflicting GET id or POST body', async () => {
  const scenarios: Array<{ label: string; legacyBookId: string; candidateUrl: string }> = [
    {
      label: 'single GET candidate with different id',
      legacyBookId: `${SOURCE_ID}/api/book/detail?id=1805231,{"headers":{"sign":"old"}}`,
      candidateUrl: `${SOURCE_ID}/api/book/detail?id=2222222`,
    },
    {
      label: 'single GET candidate without inline options and different id',
      legacyBookId: `${SOURCE_ID}/api/book/detail?id=1805231`,
      candidateUrl: `${SOURCE_ID}/api/book/detail?id=2222222`,
    },
    {
      label: 'single POST candidate with different body',
      legacyBookId: `${SOURCE_ID}/api/book,{"method":"POST","body":"id=000"}`,
      candidateUrl: `${SOURCE_ID}/api/book,{"method":"POST","body":"id=111"}`,
    },
  ];

  for (const scenario of scenarios) {
    let searchCalls = 0;
    const detailUrls: string[] = [];
    let seq = 0;
    const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
      const id = ++seq;
      const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
      if (method === 'source.list') {
        return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true }] });
      }
      if (method === 'search-book.get') {
        return result({
          book: { origin: SOURCE_ID, bookUrl: scenario.legacyBookId, name: '重塑千禧年代', author: 'Author', acquisition: { sourceVersion: 'v6' } },
        });
      }
      if (method === 'book.search') {
        searchCalls += 1;
        return result({
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          books: [{ bookId: scenario.candidateUrl, title: '重塑千禧年代', author: 'Author' }],
        });
      }
      if (method === 'book.detail') {
        detailUrls.push(String(params['bookUrl'] ?? ''));
        throw Object.assign(new Error('HTTP 401'), {
          code: 'INTERNAL',
          details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
        });
      }
      if (method === 'cache.book.status') {
        return result({ sourceId: SOURCE_ID, bookId: scenario.legacyBookId, tocAvailable: false, chapters: [] });
      }
      if (method === 'search-book.put') return result({});
      assert.fail(`unexpected RPC ${method}`);
    });

    await assert.rejects(
      coordinator.acquireBook({
        sourceId: SOURCE_ID,
        bookId: scenario.legacyBookId,
        detailUrl: scenario.legacyBookId,
        title: '重塑千禧年代',
        author: 'Author',
        searchVariables: [],
      }, { forceRefresh: true }, 'foreground'),
      `expected hard rejection for ${scenario.label}`,
    );
    assert.equal(searchCalls, 1, `${scenario.label} should inspect search results once`);
    assert.equal(detailUrls.includes(scenario.candidateUrl), false,
      `${scenario.label} must never dispatch book.detail for conflicting candidate`);
    assert.deepEqual(detailUrls, [scenario.legacyBookId]);
    coordinator.close();
  }
});

test('resolveFreshDetailTarget matches rotated GET auth params and rotated POST headers while preserving SearchGateway detailUrl', async () => {
  const scenarios: Array<{ label: string; legacyBookId: string; candidateUrl: string; expectPreSearch: boolean }> = [
    {
      label: 'rotated GET sign param',
      legacyBookId: `${SOURCE_ID}/api/book/detail?id=1805231&sign=old`,
      candidateUrl: `${SOURCE_ID}/api/book/detail?id=1805231&sign=new`,
      expectPreSearch: false,
    },
    {
      label: 'rotated POST headers with same body',
      legacyBookId: `${SOURCE_ID}/api/book,{"method":"POST","body":"id=000","headers":{"sign":"old"}}`,
      candidateUrl: `${SOURCE_ID}/api/book,{"method":"POST","body":"id=000","headers":{"sign":"new"}}`,
      expectPreSearch: true,
    },
  ];

  for (const scenario of scenarios) {
    let searchCalls = 0;
    const detailUrls: string[] = [];
    let seq = 0;
    const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
      const id = ++seq;
      const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
      if (method === 'source.list') {
        return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true }] });
      }
      if (method === 'search-book.get') {
        return result({
          book: { origin: SOURCE_ID, bookUrl: scenario.legacyBookId, name: '重塑千禧年代', author: 'Author', acquisition: { sourceVersion: 'v6' } },
        });
      }
      if (method === 'book.search') {
        searchCalls += 1;
        return result({
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          books: [{
            bookId: 'canonical-book-id',
            detailUrl: scenario.candidateUrl,
            title: '重塑千禧年代',
            author: 'Author',
          }],
        });
      }
      if (method === 'book.detail') {
        const bookUrl = String(params['bookUrl'] ?? '');
        detailUrls.push(bookUrl);
        if (bookUrl === scenario.legacyBookId) {
          throw Object.assign(new Error('HTTP 401'), {
            code: 'INTERNAL',
            details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
          });
        }
        assert.equal(bookUrl, scenario.candidateUrl);
        return result({
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          contentKind: 'text',
          tocUrl: `${SOURCE_ID}/toc/1805231`,
          book: { bookId: scenario.legacyBookId, title: '重塑千禧年代', author: 'Author' },
        });
      }
      if (method === 'book.toc') {
        return result({
          sourceId: SOURCE_ID,
          bookId: scenario.legacyBookId,
          sourceVersion: 'v7',
          catalogVersion: 'cat-v7',
          contextVersion: 'ctx-v7',
          catalogInstalled: true,
          toc: [{ index: 0, title: '第1章', url: `${SOURCE_ID}/ch/1805231/0` }],
        });
      }
      if (method === 'cache.book.status') {
        return result({ sourceId: SOURCE_ID, bookId: scenario.legacyBookId, tocAvailable: false, chapters: [] });
      }
      assert.fail(`unexpected RPC ${method}`);
    });

    const session = await coordinator.acquireBook({
      sourceId: SOURCE_ID,
      bookId: scenario.legacyBookId,
      detailUrl: scenario.legacyBookId,
      title: '重塑千禧年代',
      author: 'Author',
      searchVariables: [],
    }, { forceRefresh: true }, 'foreground');
    assert.equal(searchCalls, 1, scenario.label);
    assert.deepEqual(
      detailUrls,
      scenario.expectPreSearch ? [scenario.candidateUrl] : [scenario.legacyBookId, scenario.candidateUrl],
      scenario.label,
    );
    assert.equal(session.detailUrl, scenario.candidateUrl, scenario.label);
    coordinator.close();
  }

  const decodedExplicit = decodeBookSearchResult(
    { bookId: 'canonical-1805231', detailUrl: `${SOURCE_ID}/api/book/detail?id=1805231&sign=new`, title: '重塑千禧年代', author: 'Author' },
    { sourceId: SOURCE_ID, name: 'Test', enabled: true, category: 'novel', baseUrl: SOURCE_ID },
    { searchRequestId: 'req-1', bookSourceUrl: SOURCE_ID, sourceRuleVersion: 'v7' },
  );
  assert.equal(decodedExplicit.bookId, 'canonical-1805231');
  assert.equal(decodedExplicit.detailUrl, `${SOURCE_ID}/api/book/detail?id=1805231&sign=new`);

  const decodedFallback = decodeBookSearchResult(
    { bookId: 'canonical-1805231', detailUrl: '   ', title: '重塑千禧年代', author: 'Author' },
    { sourceId: SOURCE_ID, name: 'Test', enabled: true, category: 'novel', baseUrl: SOURCE_ID },
    { searchRequestId: 'req-2', bookSourceUrl: SOURCE_ID, sourceRuleVersion: 'v7' },
  );
  assert.equal(decodedFallback.bookId, 'canonical-1805231');
  assert.equal(decodedFallback.detailUrl, 'canonical-1805231');
});

test('canonicalLegadoBookRequestIdentity separates query/method/body identity from transport options across all 6 Core rules', () => {
  assert.equal(
    isSameLegadoBookRequestIdentity(
      'HTTPS://API-BC.WTZW.COM:443/api/book/detail?b=2&id=1805231#chapter-list',
      'https://api-bc.wtzw.com/api/book/detail?id=1805231&b=2,{"headers":{"sign":"new"}}',
    ),
    true,
  );
  assert.equal(
    isSameLegadoBookRequestIdentity(
      `${SOURCE_ID}/search?q=hello+world&tag=%E4%B8%AD%E6%96%87&a=2&a=1`,
      `${SOURCE_ID}/search?a=1&a=2&tag=中文&q=hello%20world#frag`,
    ),
    true,
  );
  assert.equal(
    isSameLegadoBookRequestIdentity(
      `${SOURCE_ID}/api/book,{"method":"POST","bodyJs":"computeBody()","customKey":"v1","headers":{"a":"1"},"webView":true,"webJs":"x()","webViewDelayTime":500,"charset":"gbk","retry":2,"type":1,"js":"y()","referer":"https://a","referrer":"https://b","follow_redirects":false,"followRedirects":false}`,
      `${SOURCE_ID}/api/book,{"method":"POST","bodyJs":"computeBody()","customKey":"v1"}`,
    ),
    true,
  );
  assert.equal(
    isSameLegadoBookRequestIdentity(
      `${SOURCE_ID}/api/book?id=1,{"method":"GET","body":"   "}`,
      `${SOURCE_ID}/api/book?id=1`,
    ),
    true,
  );
  assert.equal(
    isSameLegadoBookRequestIdentity(
      `${SOURCE_ID}/api/book,{"method":"POST","body":{"b":2,"a":{"y":1,"x":2}}}`,
      `${SOURCE_ID}/api/book,{"method":"POST","body":"  { \\"a\\" : { \\"x\\": 2, \\"y\\": 1 }, \\"b\\": 2 }  "}`,
    ),
    true,
  );
  assert.equal(
    isSameLegadoBookRequestIdentity(
      `${SOURCE_ID}/api/book,{"method":"POST",broken`,
      `${SOURCE_ID}/api/book`,
    ),
    false,
  );
  assert.equal(
    isSameLegadoBookRequestIdentity(
      'POST,https://example.test/book?b=2&a=1#top',
      'https://example.test/book?a=1&b=2,{"method":"post"}',
    ),
    true,
  );
  assert.equal(
    canonicalLegadoBookRequestIdentity(`${SOURCE_ID}/api/book/detail?id=1805231,{"headers":{"sign":"old"}}`),
    canonicalLegadoBookRequestIdentity(`${SOURCE_ID}/api/book/detail?id=1805231,{"headers":{"sign":"new"}}`),
  );
  assert.equal(
    isSameLegadoBookRequestIdentity(
      'https://example.test/book,{"headers":{"X":"1"}}@js:foo()',
      'https://example.test/book',
    ),
    false,
  );
  assert.notEqual(
    canonicalLegadoBookRequestIdentity('https://example.test/book,{"headers":{"X":"1"}}@js:foo()'),
    canonicalLegadoBookRequestIdentity('https://example.test/book'),
  );
});

test('remoteReadingRefreshSeed drops stale session detailUrl/variables on sourceVersion change and persistedDetailUrl beats stale session url', async () => {
  const staleSession: RemoteReadingSession = {
    sourceVersion: 'v7',
    acquisitionMode: 'online',
    identity: { sourceId: SOURCE_ID, bookId: `${SOURCE_ID}/api/book/detail?id=1805231,{"headers":{"sign":"v6"}}` },
    detailUrl: `${SOURCE_ID}/api/book/detail?id=1805231&v=v7`,
    tocUrl: `${SOURCE_ID}/toc/v7`,
    book: { title: '重塑千禧年代', author: 'Author' },
    continuationVariables: [{ key: 'token', value: 'v7-token' }],
    entries: [],
    hostRequirements: ['httpExecute'],
  };
  const refreshSeed = remoteReadingRefreshSeed(staleSession, 'v8');
  assert.equal(refreshSeed.detailUrl, staleSession.identity.bookId);
  assert.equal(refreshSeed.detailUrlSourceVersion, undefined);
  assert.deepEqual(refreshSeed.searchVariables, []);

  // Same version keeps session's verified detailUrl & version tag.
  const sameVersionSeed = remoteReadingRefreshSeed(staleSession, 'v7');
  assert.equal(sameVersionSeed.detailUrl, staleSession.detailUrl);
  assert.equal(sameVersionSeed.detailUrlSourceVersion, 'v7');

  // Persisted v8 detailUrl in Core storage overrides stale v7 session seed.detailUrl without searching.
  const persistedV8Url = `${SOURCE_ID}/api/book/detail?id=1805231&v=v8`;
  const detailUrls: string[] = [];
  let searchCalls = 0;
  let seq = 0;
  const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
    const id = ++seq;
    const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
    if (method === 'source.list') {
      return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v8', enabled: true, bookSource: { bookSourceType: 0 } }] });
    }
    if (method === 'cache.chapter.open') {
      throw new Error('NO_CACHE');
    }
    if (method === 'search-book.get') {
      return result({
        book: {
          bookUrl: staleSession.identity.bookId,
          acquisition: { sourceVersion: 'v8', detailUrl: persistedV8Url },
        },
      });
    }
    if (method === 'book.search') {
      searchCalls += 1;
      assert.fail('must use persisted v8 detailUrl instead of searching');
    }
    if (method === 'book.detail') {
      detailUrls.push(String(params['bookUrl'] ?? ''));
      return result({
        sourceId: SOURCE_ID,
        sourceVersion: 'v8',
        contentKind: 'text',
        tocUrl: `${SOURCE_ID}/toc/v8`,
        book: { bookId: staleSession.identity.bookId, title: '重塑千禧年代', author: 'Author' },
        variables: {},
      });
    }
    if (method === 'book.toc') {
      return result({
        sourceId: SOURCE_ID,
        bookId: staleSession.identity.bookId,
        sourceVersion: 'v8',
        catalogVersion: 'cat-v8',
        contextVersion: 'ctx-v8',
        catalogInstalled: true,
        toc: [{ index: 0, title: '第1章', url: `${SOURCE_ID}/ch/0` }],
      });
    }
    if (method === 'cache.book.status') {
      return result({ sourceId: SOURCE_ID, bookId: staleSession.identity.bookId, tocAvailable: false, chapters: [] });
    }
    assert.fail(`unexpected RPC ${method}`);
  });

  const session = await coordinator.acquireBook({
    ...refreshSeed,
    detailUrl: staleSession.detailUrl,
    detailUrlSourceVersion: 'v7',
    sourceVersion: 'v8',
  }, { forceRefresh: true }, 'foreground');
  assert.equal(searchCalls, 0);
  assert.deepEqual(detailUrls, [persistedV8Url]);
  assert.equal(session.detailUrl, persistedV8Url);
  coordinator.close();
});

test('resolveFreshDetailTarget supports bounded multi-page search via BookSearchPageProgress, rejects wrong contentKind, and preserves no-match refusal', async () => {
  const pagesRequested: number[] = [];
  const legacyUrl = `${SOURCE_ID}/api/book/detail?id=1805231`;
  const freshV7Page2 = `${SOURCE_ID}/api/book/detail?id=1805231&sign=page2`;
  let seq = 0;
  const pagedCoordinator = new BookAcquisitionCoordinator(async (method, params) => {
    const id = ++seq;
    const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
    if (method === 'source.list') {
      return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true, bookSource: { bookSourceType: 0 } }] });
    }
    if (method === 'cache.chapter.open') throw new Error('NO_CACHE');
    if (method === 'search-book.get') {
      return result({ book: { bookUrl: legacyUrl, acquisition: { sourceVersion: 'v6', detailUrl: legacyUrl } } });
    }
    if (method === 'book.search') {
      const page = Number(params['page'] ?? 1);
      assert.equal(params['pageReceipt'], true);
      assert.equal(params['expectedSourceVersion'], 'v7');
      pagesRequested.push(page);
      if (page === 1) {
        return result({
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          books: [{ bookId: `${SOURCE_ID}/api/book/detail?id=999`, title: '重塑千禧年代', author: 'Author' }],
          pageReceipt: {
            sourceId: SOURCE_ID,
            sourceVersion: 'v7',
            query: '重塑千禧年代',
            requestedPage: 1,
            state: 'next',
            nextPage: 2,
            requestFingerprint: 'a'.repeat(64),
            responseFingerprint: 'b'.repeat(64),
            candidateFingerprint: 'c'.repeat(64),
          },
        });
      }
      return result({
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        books: [{ bookId: freshV7Page2, title: '重塑千禧年代', author: 'Author' }],
        pageReceipt: {
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          query: '重塑千禧年代',
          requestedPage: 2,
          state: 'end',
          requestFingerprint: 'd'.repeat(64),
          responseFingerprint: 'e'.repeat(64),
          candidateFingerprint: 'f'.repeat(64),
        },
      });
    }
    if (method === 'book.detail') {
      if (params['bookUrl'] === legacyUrl) {
        throw Object.assign(new Error('HTTP 401'), {
          category: 'SOURCE_HTTP_FAILED',
          details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
        });
      }
      return result({
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        contentKind: 'text',
        tocUrl: `${SOURCE_ID}/toc/1805231`,
        book: { bookId: legacyUrl, title: '重塑千禧年代', author: 'Author' },
        variables: {},
      });
    }
    if (method === 'book.toc') {
      return result({
        sourceId: SOURCE_ID,
        bookId: legacyUrl,
        sourceVersion: 'v7',
        catalogVersion: 'cat-v7',
        contextVersion: 'ctx-v7',
        catalogInstalled: true,
        toc: [{ index: 0, title: '第1章', url: `${SOURCE_ID}/ch/0` }],
      });
    }
    if (method === 'cache.book.status') {
      return result({ sourceId: SOURCE_ID, bookId: legacyUrl, tocAvailable: false, chapters: [] });
    }
    assert.fail(`unexpected RPC ${method}`);
  }, cap => cap === 'book.search.page-receipt.v1');
  const pagedSession = await pagedCoordinator.acquireBook({
    sourceId: SOURCE_ID,
    bookId: legacyUrl,
    detailUrl: legacyUrl,
    title: '重塑千禧年代',
    author: 'Author',
    searchVariables: [],
  }, { forceRefresh: true }, 'foreground');
  assert.deepEqual(pagesRequested, [1, 2]);
  assert.equal(pagedSession.detailUrl, freshV7Page2);
  pagedCoordinator.close();

  // Duplicate page stops bounded search; manga contentKind on text book fails closed without retrying wrong detail.
  const wrongKindPages: number[] = [];
  const wrongKindDetailUrls: string[] = [];
  let seq2 = 0;
  const rejectCoordinator = new BookAcquisitionCoordinator(async (method, params) => {
    const id = ++seq2;
    const result = (data: Record<string, unknown>) => ({ protocolVersion: 1, requestId: id, type: 'result' as const, data });
    if (method === 'source.list') {
      return result({ sources: [{ sourceId: SOURCE_ID, sourceVersion: 'v7', enabled: true, bookSource: { bookSourceType: 0 } }] });
    }
    if (method === 'cache.chapter.open') throw new Error('NO_CACHE');
    if (method === 'search-book.get') return result({ book: null });
    if (method === 'book.detail') {
      wrongKindDetailUrls.push(String(params['bookUrl'] ?? ''));
      throw Object.assign(new Error('HTTP 401'), {
        category: 'SOURCE_HTTP_FAILED',
        details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
      });
    }
    if (method === 'book.search') {
      wrongKindPages.push(Number(params['page'] ?? 1));
      return result({
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        contentKind: 'manga',
        books: [{ bookId: `${SOURCE_ID}/api/book/detail?id=1805231&sign=wrong-manga`, title: '重塑千禧年代', author: 'Author' }],
        pageReceipt: {
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          query: '重塑千禧年代',
          requestedPage: 1,
          state: 'end',
          requestFingerprint: '1'.repeat(64),
          responseFingerprint: '2'.repeat(64),
          candidateFingerprint: '3'.repeat(64),
        },
      });
    }
    if (method === 'search-book.put') return result({});
    assert.fail(`unexpected RPC ${method}`);
  }, cap => cap === 'book.search.page-receipt.v1');
  await assert.rejects(
    rejectCoordinator.acquireBook({
      sourceId: SOURCE_ID,
      bookId: legacyUrl,
      detailUrl: legacyUrl,
      title: '重塑千禧年代',
      author: 'Author',
      searchVariables: [],
    }, { forceRefresh: true }, 'foreground'),
    (err: unknown) => err instanceof Error && /HTTP 401/i.test(err.message),
  );
  assert.deepEqual(wrongKindPages, [1]);
  assert.deepEqual(wrongKindDetailUrls, [legacyUrl]);
  rejectCoordinator.close();
});

test('ReadingSessionGateway.openRemoteSession rejects detail responses with request identity conflicts and checks authorizedDetailUrl', async () => {
  const seed: RemoteReadingBookSeed = {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    sourceVersion: 'v7',
    detailUrl: `${SOURCE_ID}/api/book/detail?id=1805231`,
    title: '重塑千禧年代',
    author: 'Author',
    searchVariables: [],
  };
  const cases: Array<{ label: string; detailData: Record<string, unknown> }> = [
    {
      label: 'mismatched returned detailUrl',
      detailData: {
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        contentKind: 'text',
        detailUrl: `${SOURCE_ID}/api/book/detail?id=2222222`,
        tocUrl: `${SOURCE_ID}/toc/other`,
        book: { bookId: BOOK_ID, title: '重塑千禧年代', author: 'Author' },
      },
    },
    {
      label: 'mismatched bookUrl in book payload',
      detailData: {
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        contentKind: 'text',
        tocUrl: `${SOURCE_ID}/toc/other`,
        book: { bookId: BOOK_ID, bookUrl: `${SOURCE_ID}/api/book/detail?id=2222222`, title: '重塑千禧年代', author: 'Author' },
      },
    },
  ];
  for (const item of cases) {
    let tocCalls = 0;
    const runtime: ReadingGatewayRuntime = {
      request: async (method: string) => {
        if (method === 'book.detail') return { requestId: 1, ok: true, data: item.detailData } as never;
        if (method === 'book.toc') {
          tocCalls += 1;
          assert.fail(`${item.label}: book.toc must not run`);
        }
        assert.fail(`unexpected RPC ${method}`);
      },
    };
    await assert.rejects(
      ReadingSessionGateway.openRemoteSession(runtime, seed),
      (err: unknown) => (err as { code?: string }).code === 'identityMismatch',
    );
    assert.equal(tocCalls, 0);
  }

  let detailCalls = 0;
  const authRuntime: ReadingGatewayRuntime = {
    request: async () => {
      detailCalls += 1;
      assert.fail('authorizedDetailUrl mismatch must reject before book.detail');
    },
  };
  await assert.rejects(
    ReadingSessionGateway.openRemoteSession(authRuntime, seed, {
      authorizedDetailUrl: `${SOURCE_ID}/api/book/detail?id=9999999`,
    }),
    (err: unknown) => (err as { code?: string }).code === 'identityMismatch',
  );
  assert.equal(detailCalls, 0);
});

test('ReadingSessionGateway.openRemoteSession allows shelf books when detail returns empty author, suffix, or cross-version cleaned author', async () => {
  for (const detailAuthor of ['', '唐家三少 著', '唐家三少(大神)']) {
    const seed: RemoteReadingBookSeed = {
      sourceId: SOURCE_ID,
      bookId: BOOK_ID,
      sourceVersion: 'v7',
      detailUrl: `${SOURCE_ID}/api/book/detail?id=1805231`,
      title: '斗罗大陆',
      author: '唐家三少',
      searchVariables: [],
    };
    const runtime: ReadingGatewayRuntime = {
      request: async (method: string) => {
        if (method === 'book.detail') {
          return {
            requestId: 1,
            ok: true,
            data: {
              sourceId: SOURCE_ID,
              sourceVersion: 'v7',
              contentKind: 'text',
              tocUrl: `${SOURCE_ID}/toc/1805231`,
              book: { bookId: BOOK_ID, title: '斗罗大陆', author: detailAuthor },
            },
          } as never;
        }
        if (method === 'book.toc') {
          return {
            requestId: 2,
            ok: true,
            data: {
              sourceId: SOURCE_ID,
              bookId: BOOK_ID,
              sourceVersion: 'v7',
              catalogVersion: 'cat-v7',
              contextVersion: 'ctx-v7',
              toc: [{ index: 0, title: '第1章', url: `${SOURCE_ID}/ch/1805231/0` }],
            },
          } as never;
        }
        assert.fail(`unexpected RPC ${method}`);
      },
    };
    const session = await ReadingSessionGateway.openRemoteSession(runtime, seed);
    assert.equal(session.identity.bookId, BOOK_ID);
    assert.equal(session.book.author, detailAuthor);
  }
});
