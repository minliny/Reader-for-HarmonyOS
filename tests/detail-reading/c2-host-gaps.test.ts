import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../foundation/MotionSpec': 'export function motionAnimateParamDelayed() { return {}; }',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.ArkUI': `${STRICT_ARKUI_WINDOW_METRICS_STUB}\n${STRICT_ARKUI_FRAME_CALLBACK_STUB}\nexport const LengthMetrics = { vp: (v) => v, fp: (v) => v };`,
    '@ohos.arkui.node': 'export const LengthMetrics = { vp: (v) => v, fp: (v) => v }; export const typeNode = {};',
    '@ohos.arkui.UIContext': 'export class UIContext {}',
    '@ohos.deviceInfo': 'export default { sdkApiVersion: 23 };',
    '@kit.LocalizationKit': 'export const i18n = {};',
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (x) => x }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => {} };',
    '../../../app/ReaderTtsPrivacyPreferences':
      'export class ReaderTtsPrivacyPreferences { static isHidden() { return false; } static subscribe() { return () => {}; } static async read() { return {}; } }',
    '../../../app/ReaderReadingSystemEventHost':
      'export class ReaderReadingSystemEventHost { setVolumeTurnEnabled() {} setVolumeKeyHandler() {} setVolumeTurnHandler() {} setScreenOffHandler() {} setScreenLockHandler() {} dispose() {} detach() {} }',
    '../../../app/ReaderBrightnessWriter': 'export class ReaderBrightnessWriter { reset() {} }',
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static bind() {} static destroy() {} static isPresented() { return false; } }',
    '../platform/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static bind() {} static setForeground() {} static destroy() {} }',
    '../../../ui/foundation/ReaderFonts': 'export async function prepareReaderFontFamily() {} export function readerFontFamilyReady() { return true; } export function readerRegisteredFontFamily(f) { return f; }',
    '../../../ui/foundation/ReaderMotionPolicy':
      'export function readerMotionReducedFadeParam(onFinish) { return { duration: 150, onFinish }; } export function readerMotionAnimateParam() { return {}; }',
    '../../../ui/foundation/MotionSpec':
      'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderTransitionSignals':
      'export function readerTransitionFrameSamplingEnabled() { return false; } export function readerBeginTransition() {} export function readerTransitionsEnabled() { return false; }',
    './BookTurnNativeBridge':
      'export const BOOK_TURN_PROFILE_AUTOMATIC = 0; export const BOOK_TURN_PROFILE_MANUAL = 1; export const BOOK_TURN_PROFILE_RAPID = 2; ' +
      'export class BookTurnNativeBridge { session = { isReady: () => false }; scheduleTextures() {} surfaceLoaded() {} onNativeEvent() {} } export class BookTurnNativeEvent {} ' +
      'export function beginBookTurnMotion() {} export function bookTurnInput() { return {}; } ' +
      'export function stopBookTurnMotion() {} export function updateBookTurnMotionInPlace() {}',
    './ReaderPageGeometryHost': 'export function firstReaderParagraphStart() { return 0; }',
    '../application/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } createSessionToken() { return {}; } retireSession() {} }',
    '../application/ReadingMeasurementPipeline': 'export function readingGestureInset(floor, gesture, nav) { return Math.max(floor, gesture, nav); }',
    '../application/ReaderAppearanceGateway': 'export class ReaderAppearanceGateway {}',
    '../application/ReaderChineseConversionGateway': 'export class ReaderChineseConversionGateway {}',
    '../application/ReaderSettingsGateway': 'export class ReaderSettingsGateway {}',
    '../application/ReaderTtsPreferenceHost': 'export class ReaderTtsPreferenceHost {}',
    '../application/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway {}',
    '../application/ReadingPlatformBridge':
      'export function subscribeReaderHoldingHand() { return () => {}; } ' +
      'export function readerHardwareKeyboardShortcut() { return undefined; } ' +
      'export class HarmonySmartGestureHost { attach() {} detach() {} } ' +
      'export class ReaderTtsCredentialStore { static instance = { load: async () => undefined, save: async () => {} }; }',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/HarmonyCapabilityProbe': 'export function readerHarmonyCapabilities() { return { materialLevel: "solid" }; }',
    '/ReaderSharePresentation': 'export function readerSelectionShareAnchor() { return ""; } export function readerShareMessage() { return undefined; } export function readerSystemShareActions() { return {}; }',
    '/ReaderPageTurnStage': 'export const READER_PAGE_TURN_SLOT_A = 0; export const READER_PAGE_TURN_SLOT_B = 1; export function ReaderPageTurnStage() {}',
    '/ReaderContinuousReadingStage': 'export function ReaderContinuousReadingStage() {}',
    '/ReaderNativeParagraph': 'export function readerNativeParagraphKey() { return "k"; } export class ReaderNativeParagraphResources { retain() {} close() {} }',
  },
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { ReaderPlaybackAndControlController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderPlaybackAndControlController.ets'
);
const { ReaderContentSearchPublication } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReaderContentSearchPublication.ts'
);
const { ReaderPageChromeAndContinuousController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderPageChromeAndContinuousController.ets'
);
const { ReaderTextSelectionActivity } = await import(
  '../../entry/src/main/ets/features/reading/application/ReaderKeyboardShortcuts.ts'
);
const { ReadingOfflineHost } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingOfflineHost.ts'
);
const { SharedDownloadCoordinator } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { readerForegroundWork } = await import(
  '../../entry/src/main/ets/common/ReaderForegroundWork.ts'
);
const { downloadKey } = await import(
  '../../entry/src/main/ets/features/downloads/application/DownloadCore.ts'
);
hooks.deregister();

test('X-P1-5: clearing query or cancelling during loading immediately aborts in-flight content search', async () => {
  const pendingSearch = Promise.withResolvers<{
    results: Array<{ sourceId: string; bookId: string; chapterIndex: number; chapterTitle: string; chapterOffset: number; matchLength: number; snippet: string; snippetStart: number }>;
    hasMore: boolean;
    nextCursor?: string;
  }>();
  const closedCursors: string[] = [];
  const selectedCalls: number[] = [];
  let activeCheck: (() => boolean) | undefined;

  const publication = new ReaderContentSearchPublication();
  const chrome = { quickSearchQuery: 'alpha', quickSearchRevision: 0 };
  const ctx = {
    shared: {
      quickSearchPublication: publication,
      directoryOps: {
        observeQuickSelection: () => { selectedCalls.push(1); },
      },
    },
    renderState: {
      chrome,
      published: { mounted: true },
    },
    route: {
      bookId: () => 'book-1',
    },
  };
  const gateway = {
    searchContentPage: (_bookId: string, _keyword: string, _limit: number, _offset: number, current: () => boolean) => {
      activeCheck = current;
      return pendingSearch.promise;
    },
    closeContentSearch: async (cursor: string) => {
      closedCursors.push(cursor);
    },
  };
  const controller = new ReaderPlaybackAndControlController(ctx as never, {} as never, {
    session: () => gateway,
  } as never, () => {}, () => {}, () => {});

  controller.runQuickSearch();
  assert.equal(publication.stateAt(chrome.quickSearchRevision).kind, 'loading');
  assert.equal(activeCheck?.(), true);

  // Clearing the query while loading must immediately cancel the in-flight search.
  controller.updateQuickSearchQuery('');
  assert.equal(publication.stateAt(chrome.quickSearchRevision).kind, 'idle');
  assert.equal(activeCheck?.(), false);

  pendingSearch.resolve({
    results: [{ sourceId: 's1', bookId: 'book-1', chapterIndex: 0, chapterTitle: 'Ch1', chapterOffset: 0, matchLength: 5, snippet: 'alpha', snippetStart: 0 }],
    hasMore: true,
    nextCursor: 'cursor-stale-1',
  });
  await setImmediate();
  assert.equal(publication.stateAt(chrome.quickSearchRevision).kind, 'idle', 'late result after clearing must not overwrite idle state');
  assert.deepEqual(closedCursors, ['cursor-stale-1']);

  // Dedicated cancelQuickSearch() cancels loading without erasing typed query.
  const pendingSecond = Promise.withResolvers<Awaited<typeof pendingSearch.promise>>();
  gateway.searchContentPage = (_b, _k, _l, _o, current) => {
    activeCheck = current;
    return pendingSecond.promise;
  };
  chrome.quickSearchQuery = 'beta';
  controller.runQuickSearch();
  assert.equal(publication.stateAt(chrome.quickSearchRevision).kind, 'loading');
  assert.equal(typeof (controller as { cancelQuickSearch?: () => void }).cancelQuickSearch, 'function',
    'ReaderPlaybackAndControlController must expose cancelQuickSearch()');
  (controller as { cancelQuickSearch: () => void }).cancelQuickSearch();
  assert.equal(publication.stateAt(chrome.quickSearchRevision).kind, 'idle');
  assert.equal(chrome.quickSearchQuery, 'beta', 'explicit cancel keeps query text for editing');
  assert.equal(activeCheck?.(), false);

  pendingSecond.reject(new Error('late stale failure'));
  await setImmediate();
  assert.equal(publication.stateAt(chrome.quickSearchRevision).kind, 'idle');

  // Clearing query during continuation loadingMore also cancels cleanly.
  const pendingMore = Promise.withResolvers<Awaited<typeof pendingSearch.promise>>();
  gateway.searchContentPage = (_b, _k, _l, offset, current) => {
    activeCheck = current;
    if (offset === 0) {
      return Promise.resolve({
        results: [{ sourceId: 's1', bookId: 'book-1', chapterIndex: 0, chapterTitle: 'Ch1', chapterOffset: 0, matchLength: 4, snippet: 'beta', snippetStart: 0 }],
        hasMore: true,
        nextCursor: 'cursor-page-1',
      });
    }
    return pendingMore.promise;
  };
  chrome.quickSearchQuery = 'beta';
  controller.runQuickSearch();
  await setImmediate();
  assert.equal(publication.stateAt(chrome.quickSearchRevision).kind, 'results');
  controller.loadMoreQuickSearch(false);
  const moreState = publication.stateAt(chrome.quickSearchRevision);
  assert.equal(moreState.kind === 'results' && moreState.loadingMore, true);
  controller.updateQuickSearchQuery('');
  assert.equal(publication.stateAt(chrome.quickSearchRevision).kind, 'idle');
  assert.equal(activeCheck?.(), false);
  pendingMore.resolve({
    results: [{ sourceId: 's1', bookId: 'book-1', chapterIndex: 1, chapterTitle: 'Ch2', chapterOffset: 0, matchLength: 4, snippet: 'beta', snippetStart: 0 }],
    hasMore: false,
    nextCursor: 'cursor-stale-more',
  });
  await setImmediate();
  assert.equal(publication.stateAt(chrome.quickSearchRevision).kind, 'idle');
});

test('X-P1-1: clearTextSelection resets selection activity, clears textSelectionActive, and bumps clearTextSelectionRevision', () => {
  const activity = new ReaderTextSelectionActivity();
  const pageTurn: { textSelectionActive: boolean; clearTextSelectionRevision?: number } = {
    textSelectionActive: false,
    clearTextSelectionRevision: 0,
  };
  let retiredCount = 0;
  const controller = new ReaderPageChromeAndContinuousController({
    renderState: {
      pageTurn,
      chrome: { readerSettingsSnapshot: { navigationMode: 'paged' } },
      published: { continuousRenderContent: false },
      continuousActive: () => false,
    },
  } as never, {} as never, {} as never, {
    retirePagedInput: () => { retiredCount += 1; },
  } as never);

  controller.admitTextSelectionActivity(activity, 'para-1', true);
  assert.equal(activity.active(), true);
  assert.equal(pageTurn.textSelectionActive, true);
  assert.equal(retiredCount, 1);

  assert.equal(typeof (controller as { clearTextSelection?: (a: typeof activity) => void }).clearTextSelection, 'function',
    'ReaderPageChromeAndContinuousController must expose clearTextSelection()');
  (controller as { clearTextSelection: (a: typeof activity) => void }).clearTextSelection(activity);
  assert.equal(activity.active(), false);
  assert.equal(pageTurn.textSelectionActive, false);
  assert.equal(pageTurn.clearTextSelectionRevision, 1);
});

test('X-P1-10: ReadingOfflineHost notifies real SharedDownloadCoordinator and honors removedVersions/protectedVersions/queue persistence', async () => {
  const queueOps: string[] = [];
  const savedQueues: Array<{ remainingIndexes: number[] }> = [];
  const publishedBooks: Array<{ sourceId: string; bookId: string; jobCount: number }> = [];
  const book = { sourceId: 'manga-src', bookId: 'manga-1', title: 'Manga', author: 'Auth', contentKind: 'manga' as const, addedAt: 100 };
  const session = {
    identity: { sourceId: 'manga-src', bookId: 'manga-1' },
    book: { title: 'Manga', author: 'Auth' },
    contentKind: 'manga' as const,
    acquisitionMode: 'online' as const,
    sourceVersion: 'src-v1',
    catalogVersion: 'cat-1',
    detailUrl: 'https://m.invalid/book',
    tocUrl: 'https://m.invalid/toc',
    hostRequirements: [],
    continuationVariables: [],
    continuationSourceVersion: 'src-v1',
    entries: [
      { index: 0, title: 'Ch0', url: 'https://m.invalid/0', navigable: true, variables: [] },
      { index: 1, title: 'Ch1', url: 'https://m.invalid/1', navigable: true, variables: [] },
    ],
  };
  let persistedEntry: {
    sourceId: string; bookId: string; addedAt: number; contentKind: 'manga'; catalogVersion: string;
    title: string; author: string; remainingIndexes: number[];
  } | undefined = undefined;
  let chapter0Completed = true;
  let prefetchGate: PromiseWithResolvers<void> | undefined = undefined;
  let prefetchEntered: PromiseWithResolvers<void> | undefined = undefined;
  const fakeRuntime = {
    bookAcquisitions: () => ({
      currentSourceVersion: async () => 'src-v1',
    }),
    downloads: {
      getDownloadStorageGateway: () => ({
        loadPendingQueueEntry: async (target: { sourceId: string; bookId: string; addedAt: number; contentKind?: string }) =>
          persistedEntry !== undefined &&
            persistedEntry.sourceId === target.sourceId &&
            persistedEntry.bookId === target.bookId &&
            persistedEntry.addedAt === target.addedAt &&
            (persistedEntry.contentKind === undefined || target.contentKind === undefined || persistedEntry.contentKind === target.contentKind)
            ? persistedEntry
            : undefined,
        savePendingQueueEntry: async (entry: {
          sourceId: string; bookId: string; addedAt: number; contentKind?: string; catalogVersion?: string;
          title: string; author: string; remainingIndexes: number[];
        }) => {
          queueOps.push(`save:${entry.remainingIndexes.join(',')}`);
          savedQueues.push({ remainingIndexes: [...entry.remainingIndexes] });
          persistedEntry = { ...entry, contentKind: 'manga', catalogVersion: entry.catalogVersion ?? 'cat-1', remainingIndexes: [...entry.remainingIndexes] };
        },
        removePendingQueueEntry: async () => {
          queueOps.push('remove');
          persistedEntry = undefined;
        },
      }),
      getDownloadCoordinator: () => coordinator,
      waitForDownloadStorageIdle: async () => {},
      releaseLegacyDownloadProtection: async () => {},
    },
    imageResources: { storage: {}, isOfflineImageChapterComplete: async () => chapter0Completed },
    readingEntryPreparations: () => ({ captureMangaImageContentValidity: () => () => true, captureContentValidity: () => () => true }),
    readingDownloadServices: () => ({
      openCachedCatalogSession: async () => session,
      acquireRemoteSession: async () => session,
      createDownloadOfflineGateway: () => ({
        retireLiveClears: () => {},
        clearBook: async () => {},
        clearChapter: async () => {},
        prefetchSelectedChapter: async () => {
          prefetchEntered?.resolve();
          if (prefetchGate !== undefined) await prefetchGate.promise;
          return { completedChapters: 1, failedChapters: 0 };
        },
        prefetchTextRange: async () => ({ completed: new Set(), failures: new Map() }),
      }),
    }),
    supportsCoreCapability: () => true,
    request: async (method: string) => {
      if (method === 'manga.entry.get') {
        return {
          data: {
            entry: {
              chapter: {
                chapterIndex: 0,
                chapterTitle: 'Ch0',
                cached: chapter0Completed,
                pageStart: 0,
                totalPages: 1,
                manifest: {
                  chapter: { sourceId: book.sourceId, bookId: book.bookId, chapterId: 'https://m.invalid/0' },
                  sourceRuleVersion: 'rule-v1',
                  manifestVersion: 'v1',
                  decodeRevision: 'identity-v1',
                  pages: [{ pageId: 'mp1:' + '0'.repeat(64), ordinal: 0, resourceRef: 'manga:mp1:' + '0'.repeat(64) }],
                },
                resources: [{ resourceRef: 'manga:mp1:' + '0'.repeat(64), request: { url: 'https://m.invalid/0.png' } }],
              },
              progress: { token: { epoch: 1, revision: 0 }, location: null },
              targetOrdinal: 0,
              recoveryRequired: false,
            },
          },
        };
      }
      if (method === 'bookshelf.get') {
        return { data: { book } };
      }
      if (method === 'bookshelf.list') {
        return { data: { books: [book], total: 1 } };
      }
      if (method === 'cache.book.status') {
        return {
          data: {
            sourceId: book.sourceId,
            bookId: book.bookId,
            tocAvailable: true,
            catalogVersion: 'cat-1',
            sourceVersion: 'src-v1',
            chapters: [
              {
                chapterIndex: 0, title: 'Ch0', url: 'https://m.invalid/0', navigable: true,
                state: chapter0Completed ? 'completed' : 'missing',
                mangaManifestVersion: chapter0Completed ? 'v1' : undefined,
              },
              { chapterIndex: 1, title: 'Ch1', url: 'https://m.invalid/1', navigable: true, state: 'missing' },
            ],
          },
        };
      }
      if (method === 'cache.download.operation.query') {
        return { data: { head: null, receipt: null, canResumeOriginal: false } };
      }
      return { data: {} };
    },
  };
  const coordinator = new SharedDownloadCoordinator(
    fakeRuntime as never,
    () => true,
    async () => [book],
  );
  coordinator.subscribe((snapshot) => {
    if (snapshot.changedBook !== undefined) {
      publishedBooks.push({
        sourceId: snapshot.changedBook.sourceId,
        bookId: snapshot.changedBook.bookId,
        jobCount: snapshot.jobs.length,
      });
    }
  });

  let deleteOutcome = { removedVersions: 0, protectedVersions: 1 };
  let failNext = false;
  const host = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: { loadProjection: async () => session.entries } as never,
    mangaActions: {
      deleteSelectedDownloads: async () => {
        if (failNext) throw new Error('delete failed');
        return deleteOutcome;
      },
      releaseRetention: async () => {
        if (failNext) throw new Error('release failed');
        return {};
      },
    } as never,
    coordinator,
  });
  const binding = { session: session as never, current: () => true, currentEntries: () => session.entries as never, emitEntries: () => {} };
  const expected = [{ chapterIndex: 0, chapterId: 'https://m.invalid/0', manifestVersion: 'v1' }];

  // Seed via public submitBook while backgrounded so chapter 0 stays retained and chapter 1 stays queued (TEST-0B-4).
  readerForegroundWork(fakeRuntime).setForeground(false);
  await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-1' });
  assert.deepEqual(coordinator.job('manga-src', 'manga-1')?.requestedIndexes, [0, 1]);

  // 1) removedVersions === 0 (all protected): must NOT wipe live job or emit changedBook.
  deleteOutcome = { removedVersions: 0, protectedVersions: 1 };
  await host.operateManga('deleteDownloads', 0, binding, expected);
  assert.equal(publishedBooks.length, 0);
  assert.deepEqual(coordinator.job('manga-src', 'manga-1')?.retainedIndexes, [0, 1]);

  // 2) partial delete (removedVersions > 0 && protectedVersions > 0): notifies changedBook without wiping retainedIndexes.
  deleteOutcome = { removedVersions: 1, protectedVersions: 1 };
  await host.operateManga('deleteDownloads', undefined, binding, expected);
  assert.equal(publishedBooks.length, 1);
  assert.deepEqual(coordinator.job('manga-src', 'manga-1')?.retainedIndexes, [0, 1]);

  // 3) releaseRetention: notifies changedBook while keeping job intact.
  await host.operateManga('releaseRetention', 0, binding, expected);
  assert.equal(publishedBooks.length, 2);
  assert.deepEqual(coordinator.job('manga-src', 'manga-1')?.retainedIndexes, [0, 1]);

  // 4) unblocked single-chapter delete: prunes live job + persists queue + updates status.
  queueOps.length = 0;
  savedQueues.length = 0;
  deleteOutcome = { removedVersions: 1, protectedVersions: 0 };
  await host.operateManga('deleteDownloads', 0, binding, expected);
  assert.equal(publishedBooks.length, 3);
  assert.deepEqual(coordinator.job('manga-src', 'manga-1')?.retainedIndexes, [1]);
  assert.equal(coordinator.job('manga-src', 'manga-1')?.status, 'queued');
  assert.ok(queueOps.includes('save:1'), `expected save:1 in ${queueOps.join(',')}`);
  assert.deepEqual(savedQueues[savedQueues.length - 1]?.remainingIndexes, [1]);

  // 5) unblocked whole-book delete: clears persisted queue and deletes live job.
  queueOps.length = 0;
  await host.operateManga('deleteDownloads', undefined, binding, expected);
  assert.equal(publishedBooks.length, 4);
  assert.equal(publishedBooks[3].jobCount, 0);
  assert.equal(coordinator.job('manga-src', 'manga-1'), undefined);
  assert.ok(queueOps.includes('remove'));

  // 6) failed mutation must not notify downloads page.
  failNext = true;
  await assert.rejects(host.operateManga('deleteDownloads', 0, binding, expected), /delete failed/);
  assert.equal(publishedBooks.length, 4);

  // 7) busy in-flight item single-chapter delete via real foreground submitBook: leaves live job untouched and prunes persisted queue.
  failNext = false;
  chapter0Completed = false;
  queueOps.length = 0;
  savedQueues.length = 0;
  prefetchGate = Promise.withResolvers<void>();
  prefetchEntered = Promise.withResolvers<void>();
  readerForegroundWork(fakeRuntime).setForeground(true);
  await coordinator.submitBook(book, [0, 1], undefined, { expectedCatalogVersion: 'cat-1' });
  await prefetchEntered.promise;
  assert.equal(coordinator.job('manga-src', 'manga-1')?.status, 'downloading');
  await host.operateManga('deleteDownloads', 0, binding, expected);
  assert.equal(publishedBooks.length, 5);
  assert.deepEqual(coordinator.job('manga-src', 'manga-1')?.requestedIndexes, [0, 1]);
  assert.ok(queueOps.includes('save:1'), `expected busy prune save:1 in ${queueOps.join(',')}`);
  assert.deepEqual(savedQueues[savedQueues.length - 1]?.remainingIndexes, [1]);
  prefetchGate.resolve();
  await coordinator.close();

  // 8) absent item single-chapter delete via fresh coordinator (no private work Map mutation): resolves real shelf addedAt before pruning persisted queue.
  const coldPublished: Array<{ sourceId: string; bookId: string; jobCount: number }> = [];
  const absentCoordinator = new SharedDownloadCoordinator(
    fakeRuntime as never,
    () => true,
    async () => [book],
  );
  absentCoordinator.subscribe((snapshot) => {
    if (snapshot.changedBook !== undefined) {
      coldPublished.push({
        sourceId: snapshot.changedBook.sourceId,
        bookId: snapshot.changedBook.bookId,
        jobCount: snapshot.jobs.length,
      });
    }
  });
  const absentHost = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: { loadProjection: async () => session.entries } as never,
    mangaActions: {
      deleteSelectedDownloads: async () => ({ removedVersions: 1, protectedVersions: 0 }),
    } as never,
    coordinator: absentCoordinator,
  });
  queueOps.length = 0;
  savedQueues.length = 0;
  persistedEntry = {
    sourceId: 'manga-src',
    bookId: 'manga-1',
    addedAt: 100,
    contentKind: 'manga',
    catalogVersion: 'cat-1',
    title: 'Manga',
    author: 'Auth',
    remainingIndexes: [0, 1],
  };
  fakeRuntime.supportsCoreCapability = () => false;
  await absentHost.operateManga('deleteDownloads', 0, binding, expected);
  assert.equal(coldPublished.length, 1);
  assert.ok(queueOps.includes('save:1'), `expected absent-item prune save:1 in ${queueOps.join(',')}`);
  assert.deepEqual(savedQueues[savedQueues.length - 1]?.remainingIndexes, [1]);
  await absentCoordinator.reconcileReceipts();
  assert.equal(absentCoordinator.job('manga-src', 'manga-1'), undefined, 'cold reconcile must not resurrect deleted chapter 0');
  await absentCoordinator.close();
});
