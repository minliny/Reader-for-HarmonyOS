import assert from 'node:assert/strict';
import test from 'node:test';
import type { LocalReadingBookmark } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';

// WP-0A2 / N02 + N03 locked acceptance contract:
// 1. Page-corner, pre-turn and pull-down bookmark status must verify both bodyVersion
//    and processingVersion of the current chapter.
// 2. Pull-down toggle must never delete bookmarks whose chapter version is stale.
// 3. Committed chapter position migration must refresh bookmarks through the production
//    ReaderChapterSessionController -> directoryOps.refreshBookmarks wiring.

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
      'export class ReaderWindowCoordinator { static metrics() { return { viewportWidth: 360, viewportHeight: 800, densityPixels: 3, scaledDensity: 3 }; } }',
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
    './ReaderPageGeometryHost': 'export function firstReaderParagraphStart() { return 0; }',
    './ReaderUIFrameCallback': 'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } }',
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

const { ReadingRenderState } =
  await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const { ReaderPageTurnController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
hooks.deregister();

const SOURCE_ID = 'source-a';
const BOOK_ID = 'book-1';

function bookmark(bodyVersion: string | undefined, processingVersion: string | undefined, chapterOffset: number, time: number): LocalReadingBookmark {
  return {
    time,
    chapterIndex: 2,
    chapterOffset,
    chapterTitle: 'Chapter 2',
    content: 'excerpt',
    positionScope: {
      sourceId: SOURCE_ID,
      bookId: BOOK_ID,
      chapterIndex: 2,
      bodyVersion,
      processingVersion,
    },
  };
}

function renderStateWithChapter(bodyVersion: string, processingVersion: string) {
  const renderState = new ReadingRenderState();
  renderState.chrome.readerSettingsSnapshot = {
    ...renderState.chrome.readerSettingsSnapshot,
    navigationMode: 'page',
  };
  renderState.published.currentChapter = {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    chapterIndex: 2,
    chapterTitle: 'Chapter 2',
    bodyVersion,
    processingVersion,
    content: 'alpha beta gamma',
  } as never;
  renderState.published.currentPage = {
    startScalar: 100,
    endScalar: 200,
    fragments: [{ id: 'p1', text: 'alpha beta gamma', isParagraphStart: true, startScalar: 100, endScalar: 200 }],
  } as never;
  return renderState;
}

function pageTurnFixture(renderState: InstanceType<typeof ReadingRenderState>) {
  const toggles: Array<Record<string, unknown>> = [];
  const route = {
    sourceId: () => SOURCE_ID,
    bookId: () => BOOK_ID,
    bookmarkIdentity: () => ({ sourceId: SOURCE_ID, bookId: BOOK_ID }),
    bookTitle: () => 'Book',
    uiContext: () => ({}),
    reduceMotion: () => false,
    onCreateCurrentPageBookmark: () => undefined,
    onTogglePageBookmark: (req: Record<string, unknown>) => {
      toggles.push(req);
    },
  };
  const pageGeometry = {
    sessionLayout: () => ({ pageWidth: 360, pageHeight: 800 }),
    bookmarkCornerLayout: () => ({}),
    bookmarkRibbonX: () => 0,
    bookmarkRibbonPaperTop: () => 0,
  };
  const controller = new ReaderPageTurnController(
    {
      route,
      renderState,
      shared: { pageGeometry, transientFeedback: { show: () => undefined } },
    } as never,
    () => undefined,
    () => undefined,
    () => undefined,
    {
      session: () => ({} as never),
      handoffPendingProgress: () => undefined,
      onProgressConfirmed: () => undefined,
      onChapterCommitted: () => undefined,
      requestCatalog: () => undefined,
      openNextChapter: () => undefined,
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
      measurePageAt: () => undefined,
      observeChapterTransition: () => undefined,
      flushDeferredImages: () => undefined,
      resumeDeferredMeasurement: () => undefined,
      reprojectChapter: () => undefined,
    },
  );
  return { controller, route, toggles };
}

test('page bookmark status rejects bookmarks whose bodyVersion or processingVersion no longer matches the current chapter', () => {
  const renderState = renderStateWithChapter('body-2', 'proc-2');
  const route = {
    sourceId: () => SOURCE_ID,
    bookId: () => BOOK_ID,
    bookmarkIdentity: () => ({ sourceId: SOURCE_ID, bookId: BOOK_ID }),
  };

  renderState.published.chapterBookmarks = [bookmark('body-1', 'proc-1', 120, 1)];
  assert.equal(renderState.pageBookmarkStatus(route as never), 'empty',
    'stale bodyVersion bookmark must not paint the page as bookmarked');
  assert.equal(renderState.pageBookmarkEnabled(route as never), true);

  renderState.published.chapterBookmarks = [bookmark('body-2', 'proc-1', 120, 2)];
  assert.equal(renderState.pageBookmarkStatus(route as never), 'empty',
    'stale processingVersion bookmark must not paint the page as bookmarked');

  renderState.published.chapterBookmarks = [bookmark('body-2', 'proc-2', 120, 3)];
  assert.equal(renderState.pageBookmarkStatus(route as never), 'bookmarked');
});

test('pre-turn bookmark snapshot ignores stale bodyVersion and processingVersion bookmarks', () => {
  const renderState = renderStateWithChapter('body-2', 'proc-2');
  const { controller } = pageTurnFixture(renderState);

  renderState.published.chapterBookmarks = [bookmark('body-1', 'proc-1', 120, 1)];
  const stale = controller.bookmarkSnapshotPrepared(2, SOURCE_ID, BOOK_ID, 'body-2', 100, 200);
  assert.equal(stale.mode, 'hidden', 'pre-turn snapshot must reject stale-version bookmark');
  assert.equal(stale.opacity, 0);

  renderState.published.chapterBookmarks = [bookmark('body-2', 'proc-1', 120, 2)];
  const staleProcessing = controller.bookmarkSnapshotPrepared(2, SOURCE_ID, BOOK_ID, 'body-2', 100, 200);
  assert.equal(staleProcessing.mode, 'hidden', 'pre-turn snapshot must reject stale processingVersion bookmark');

  renderState.published.chapterBookmarks = [bookmark('body-2', 'proc-2', 120, 3)];
  const current = controller.bookmarkSnapshotPrepared(2, SOURCE_ID, BOOK_ID, 'body-2', 100, 200);
  assert.equal(current.mode, 'filled');
  assert.equal(current.opacity, 1);

  const staleArgument = controller.bookmarkSnapshotPrepared(2, SOURCE_ID, BOOK_ID, 'body-1', 100, 200);
  assert.equal(staleArgument.mode, 'hidden', 'pre-turn snapshot must honour its bodyVersion argument');
});

test('pull-down toggle only targets bookmarks matching the current chapter version scope', () => {
  const renderState = renderStateWithChapter('body-2', 'proc-2');
  const { controller, toggles } = pageTurnFixture(renderState);

  renderState.published.chapterBookmarks = [bookmark('body-1', 'proc-1', 120, 11)];
  controller.toggleBookmark();
  assert.equal(toggles.length, 1);
  assert.deepEqual(toggles[0]['bookmarkTimes'], [],
    'stale-version bookmark must not be selected for deletion');
  assert.equal(renderState.pageTurn.bookmarkPendingTarget, 'bookmarked');

  const freshState = renderStateWithChapter('body-2', 'proc-2');
  const fresh = pageTurnFixture(freshState);
  freshState.published.chapterBookmarks = [
    bookmark('body-1', 'proc-1', 120, 21),
    bookmark('body-2', 'proc-2', 130, 22),
  ];
  fresh.controller.toggleBookmark();
  assert.equal(fresh.toggles.length, 1);
  assert.deepEqual(fresh.toggles[0]['bookmarkTimes'], [22],
    'only the bookmark for the current chapter version may be deleted');
  assert.equal(freshState.pageTurn.bookmarkPendingTarget, 'empty');
});

test('committed chapter position migration refreshes bookmarks through the production controller wiring', async () => {
  const renderState = renderStateWithChapter('body-new', 'proc-new');
  const refreshCalls: Array<{ chapterIndex: number; lifecycle: number; selection: number }> = [];
  const chapter = {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    chapterIndex: 2,
    chapterTitle: 'Chapter 2',
    chapterUrl: undefined,
    content: 'alpha beta gamma',
    images: [],
    extractionVia: 'rule',
    contentVersion: 'cv-1',
    bodyVersion: 'body-new',
    processingVersion: 'proc-new',
    positionMigration: {
      status: 'committed',
      reason: 'positions_partially_restored',
      previousBodyVersion: 'body-old',
      previousProcessingVersion: 'proc-old',
      bodyVersion: 'body-new',
      processingVersion: 'proc-new',
      anchors: [{ id: 'requested', previousOffset: 5, offset: 9 }],
    },
  };
  const gateway = {
    captureEntryContentValidity: () => () => true,
    loadChapter: async () => chapter,
    supportsExactContentMetrics: () => false,
    observeRemoteSession: () => () => undefined,
  };
  const directoryOps = {
    refreshBookmarks: (target: { chapterIndex: number }, lifecycle: number, selection: number) => {
      refreshCalls.push({ chapterIndex: target.chapterIndex, lifecycle, selection });
    },
    selection: { ticket: undefined, reset: () => undefined, recover: () => undefined },
    selectAnchor: () => undefined,
    admitToc: (_entries: unknown, callback: (entries: unknown[]) => void) => callback([]),
    loadBookmarks: () => undefined,
  };
  const chapterWindow = {
    get: () => undefined,
    setCurrent: () => undefined,
    admitNeighbour: () => undefined,
    configure: () => undefined,
  };
  const effects = new Proxy({
    beginChapterPresentation: () => undefined,
    invalidateChapterTurn: () => undefined,
    measureEntry: () => undefined,
    resumePaging: () => undefined,
  } as Record<string, unknown>, {
    get: (target, property) => (property in target ? target[property] : () => undefined),
  });
  const route = {
    sourceId: () => SOURCE_ID,
    bookId: () => BOOK_ID,
    bookKind: () => 'novel',
    chapterSelectionToken: () => 1,
    advanceChapterSelectionToken: () => 2,
    isReaderIdentityCurrent: () => true,
    confirmChapterPay: async () => true,
    positionContextForScope: () => undefined,
    matchesReaderIdentity: () => true,
    onRemoteSessionReady: () => undefined,
    reduceMotion: () => false,
  };
  const shared = {
    chapterWindow,
    autoPage: { pause: () => undefined, stop: () => undefined, catalogLoadFailed: () => undefined },
    directoryOps,
    directoryJumpProof: { admit: (admitted: unknown) => admitted, clear: () => undefined },
    exitProgress: { resetExitDelivery: () => undefined },
    pageGeometry: { progressLayout: () => ({}) },
  };
  const controller = new ReaderChapterSessionController(
    { renderState, route, shared, localSourceId: 'local' } as never,
    {
      admitCached: () => true,
      fontReady: () => true,
      loadAppearance: async () => undefined,
      loadSettings: async () => undefined,
      onChapterReady: () => undefined,
      restartEntry: () => undefined,
    } as never,
    () => undefined,
    effects as never,
  );
  (controller as unknown as { mountedState: boolean }).mountedState = true;
  (controller as unknown as { gateway: unknown }).gateway = gateway;

  await controller.reopenRefreshedChapter(2, 5, {
    bodyVersion: 'body-old',
    processingVersion: 'proc-old',
    anchors: [{ id: 'requested', offset: 5 }],
  });

  assert.deepEqual(refreshCalls, [{ chapterIndex: 2, lifecycle: 0, selection: 2 }],
    'committed position migration must reload bookmarks through directoryOps.refreshBookmarks');
});
