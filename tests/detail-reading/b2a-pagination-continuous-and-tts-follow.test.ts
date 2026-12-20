import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  suffixes: READING_COMMON_SUFFIXES,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.AbilityKit': 'export const common = {};',
    '@ohos.hilog': 'export default { debug() {}, info() {}, warn() {}, error() {} };',
    '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }) };',
    '@ohos.vibrator': 'export default { startVibration() {} };',
    'libreader_bookturn_napi.so': 'export default {};',
    '../../../ui/foundation/MotionSpec': 'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderMotionClock': 'export function readerMotionNowMs() { return 0; }',
    '../../../ui/foundation/ReaderMotionPolicy': 'export function readerMotionReducedFadeParam(fn) { fn?.(); return {}; }',
    '../../../ui/foundation/ReaderThemeRegistry': 'export function readerAppColor() { return "#000"; } export function readerThemeDefinition() { return { scheme: "day", paperStart: "#fff", ink: "#000" }; }',
    '../../../ui/foundation/ReaderKeyboardBack': 'export function readerControlKeyboardVisible() { return false; }',
    '../../../ui/foundation/ReaderTransitionSignals': 'export function readerBeginTransition() {} export function readerTransitionsEnabled() { return false; }',
    '../../../ui/foundation/ReaderFonts': 'export function readerRegisteredFontFamily(_f, family) { return family; }',
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
    '../application/ReadingPlatformBridge': 'export function readerHardwareKeyboardShortcut() { return undefined; }',
    '../../../app/ReaderWindowCoordinator': `
      export class ReaderWindowCoordinator {
        static metrics() {
          return {
            ready: true, revision: 1, densityPixels: 1, systemFontScale: 1,
            windowRect: { left: 0, top: 0, width: 400, height: 800 },
            statusBarHeight: 24, statusBarRect: { left: 0, top: 0, width: 400, height: 24 },
            statusBarCutoutRect: { left: 0, top: 0, width: 0, height: 0 },
            systemInsets: { top: 24, right: 0, bottom: 16, left: 0 },
            cutoutInsets: { top: 0, right: 0, bottom: 0, left: 0 },
            gestureInsets: { top: 0, right: 16, bottom: 24, left: 16 },
            navigationInsets: { top: 0, right: 0, bottom: 16, left: 0 },
          };
        }
      }
    `,
    './ReaderAppearanceRenderStyle': 'export function createNativeReadingPaginationLayoutSignature() { return "sig"; } export function readerAppearanceChromeTone() { return "dark"; } export function readerAppearanceLineHeight() { return 24; } export function readerAppearanceParagraphIndent() { return 0; } export function readerAppearanceSnapshotFontFamily() { return "system"; } export function readerAppearanceThemeStyle() { return { ink: "#000" }; } export function readerAppearanceUsesJustify() { return false; }',
    './ReaderNativeParagraph': 'export class ReaderNativeParagraphResources { retain() {} release() {} close() {} } export function readerNativeParagraphKey() { return "p"; }',
    './ReaderNativeTextMeasurement': 'export const READER_CHAPTER_TITLE_FONT_SIZE_FP = 20;',
    './ReaderPageTurnStage': 'export const READER_PAGE_TURN_SLOT_A = "a"; export const READER_PAGE_TURN_SLOT_B = "b";',
    './BookTurnNativeBridge': `
      export const BOOK_TURN_PROFILE_AUTOMATIC = 1;
      export const BOOK_TURN_PROFILE_MANUAL = 2;
      export const BOOK_TURN_PROFILE_RAPID = 3;
      export class BookTurnNativeEvent {}
      export class BookTurnNativeBridge {
        constructor() {
          this.phase = 'idle';
          this.surfaceGeneration = 0;
          this.awaitingSlots = false;
          this.staticFallbackPending = false;
          this.surfaceRecoveryPending = false;
          this.preferredDirection = 'next';
          this.session = {
            mount() {}, release() {}, isReady: () => true, canStart: () => true,
            startProgrammatic: () => true, updateInput() {}, endGesture: () => true,
            regrab: () => undefined, commitSlots: () => true, settle: () => true,
            clearCapturedTextures() {}, retainedTerminalGeneration: () => 0,
            startAutomaticTimeline: () => true,
          };
        }
        armDeadline() {}
        scheduleTextures() {}
        invalidateTextures() {}
        clearActiveSurface() {}
        releaseContent() {}
        recoverIfIdle() {}
        surfaceLoaded() {}
        onNativeEvent() {}
        refreshViewport() {}
        updateHighlights() {}
        fail() {}
      }
      export function beginBookTurnMotion(gen, dir) { return { generation: gen, direction: dir, active: true }; }
      export function bookTurnInput(m) { return m; }
      export function stopBookTurnMotion(m) { m.active = false; return m; }
      export function updateBookTurnMotionInPlace() {}
    `,
    './ReaderReadingMeasurementNative': `
      export class ReaderReadingMeasurementNative {
        constructor() { this.hasBatch = false; }
        previousRangeIndex(ranges, endScalar) {
          for (let i = ranges.length - 1; i >= 0; i -= 1) {
            if (ranges[i].startScalar < endScalar) return i;
          }
          return -1;
        }
        resetTitle() {}
        clear() {}
        clearBatch() {}
        preparePrevious(_content, _ranges, idx) {
          globalThis.__b2aReverseCalls?.push('preparePrevious');
          return idx >= 0 ? idx - 1 : undefined;
        }
        beginBatch() { this.hasBatch = true; }
        readUnicode() { return { lines: [] }; }
        captureTitle() { return true; }
        startForward() { globalThis.__b2aReverseCalls?.push('startForward'); }
        prepareForward() { return true; }
        title() { return undefined; }
        titleHeight() { return 0; }
      }
    `,
    './ReadingRenderState': 'export function readBatteryPercentSafe() { return 80; }',
    '../application/ReadingEntryLifecycle': 'export class ReadingEntryHost {}',
    '../application/ReadingEntrySnapshot': 'export async function readPreparedReadingEntrySnapshot() { return undefined; } export function readingEntryToc() { return []; }',
    '../application/ReadingFirstPageOpening': `
      export const INITIAL_ANCHOR_MISMATCH = 'MISMATCH';
      export async function completeReaderFirstPage() {}
      export function lastVisibleReadingScalar(content, map) { return Math.max(0, map.scalarCount() - 1); }
      export async function persistReaderMeasuredProgress() { throw new Error('unexpected'); }
      export async function prepareReadingChapterOpening() {}
      export function resolveReadingChapterOpeningAnchor(_c, map, _p, off, prog) {
        const len = map.scalarCount();
        const raw = off !== undefined ? off : prog !== undefined ? Math.round(prog * len) : 0;
        const clamped = Math.max(0, Math.min(len, raw));
        return { offset: clamped, progress: len > 0 ? clamped / len : 0 };
      }
    `,
  },
});

const {
  PreparedReaderPageTurn,
  ReaderMaterializedChapterContext,
  PreviousChapterMeasurement,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReaderPagePresentationModels.ets');
const { PhysicalReadingPage } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingPhysicalPageModels.ets');
const { ReaderPageTurnController } = await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
const { ReaderPaginationController } = await import('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets');
const { ReaderPageChromeAndContinuousController } = await import('../../entry/src/main/ets/features/reading/ui/ReaderPageChromeAndContinuousController.ets');
const { ReaderContinuousReadingProjection } = await import('../../entry/src/main/ets/features/reading/ui/ReaderContinuousReadingProjection.ts');
const { ReaderChapterSessionController } = await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
const { ReaderPhysicalPaginationOwner } = await import('../../entry/src/main/ets/features/reading/ui/ReaderPhysicalPaginationOwner.ts');
const { ReaderPageTurnInput } = await import('../../entry/src/main/ets/features/reading/application/ReadingPageTurnCoordinator.ts');
const { ReaderPreparedPageDestination } = await import('../../entry/src/main/ets/features/reading/application/ReaderPreparedPageSettlement.ts');
const { createDefaultReaderSettingsSnapshot } = await import('../../entry/src/main/ets/common/reading/ReaderSettingsState.ts');
const { createDefaultReaderAppearanceSnapshot } = await import('../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts');
const { ReadingSurfaceLayoutMap } = await import('../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts');
const { ReadingChapterWindow } = await import('../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts');
const { createReaderTtsState } = await import('../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts');
const { ReaderTtsPageFollow } = await import('../../entry/src/main/ets/features/reading/ui/ReaderTtsPageFollow.ts');
hooks.deregister();

test('U-P0-2: speculative background reverse measurement does not block ready forward turn or drag commit', () => {
  const ch1Key = { sourceId: 'local', bookId: 'b', chapterIndex: 1, layoutSignature: 'sig', contentVersion: 'v1' };
  const ch1 = { sourceId: 'local', bookId: 'b', chapterIndex: 1, chapterTitle: '第二章', content: 'A'.repeat(200), contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [] };
  const map = new ReadingSurfaceLayoutMap(ch1.content);
  const page0 = new PhysicalReadingPage([], 0, 100, 500, 600);
  const page1 = new PhysicalReadingPage([], 100, 200, 500, 600);
  const ctx1 = new ReaderMaterializedChapterContext(ch1, map, 'v1', [], undefined, 0, 0, 0);
  const preparedNext = new PreparedReaderPageTurn('next', page1, ctx1, ch1Key, 1, 0, 1);
  const paginationWork = {
    activeChapter: ch1,
    progress: 0,
    requestedAnchor: 0,
    pendingAdjacentJob: undefined as unknown,
    previousChapterMeasurement: new PreviousChapterMeasurement(1, 0, 0, true, ctx1, 1),
    get busy() {
      return this.activeChapter !== undefined || this.pendingAdjacentJob !== undefined || this.previousChapterMeasurement !== undefined;
    },
  };
  let discarded = 0;
  const renderState = {
    published: {
      mounted: true, exiting: false, ready: true, lifecycleGeneration: 1,
      currentPage: page0, currentChapter: ch1, currentLayoutMap: map,
      currentContentVersion: 'v1', currentParagraphRanges: [],
      renderedBookId: 'b', renderedChapterIndex: 1, renderedPageStartScalar: 0,
      preparationGeneration: 1, paginationWork,
      chapterKeys: new Map([[1, ch1Key]]),
      physicalPagination: new ReaderPhysicalPaginationOwner(),
      pageTurnInput: new ReaderPageTurnInput(),
      pageTurnDestination: new ReaderPreparedPageDestination(),
      selectionPublished: () => true,
      chapterStartsAt: () => true,
      requireCurrentPage: () => page0,
      requireCurrentChapter: () => ch1,
      materializedContext: () => ctx1,
      isTtsFollowCurrent: () => false,
    },
    chrome: {
      appearanceSnapshot: createDefaultReaderAppearanceSnapshot(),
      readerSettingsSnapshot: { ...createDefaultReaderSettingsSnapshot(), navigationMode: 'paged', pageTransition: 'slide' },
      controlSession: {},
      readerWindowPolicyPending: false,
    },
    pageTurn: {
      pageTurnSettlementActive: false,
      textSelectionActive: false,
      bookTurnRuntimeFailed: false,
      pageTurnDirection: undefined as 'next' | 'previous' | undefined,
      pageTurnOffsetX: 0,
      pageTurnPresentationWidth: 0,
      bookTurnSurfaceOpacity: 0,
      pageTurnInputOwned: false,
      pageTurnInputRevision: 0,
      pageTurnRenderRevision: 0,
      promotePageTurnSlot() {},
    },
    session: { loadingChapterIndex: undefined, entryCatalogLoadFailed: false, autoPageRevision: 0 },
    overlay: { launchRenderWorkBlocked: () => false },
    continuousActive: () => false,
    pageInteractionEnabled: () => true,
    effectivePageTurnStyle: () => 'slide',
    noAnimationPageTurn: () => false,
  };
  const window = new ReadingChapterWindow();
  window.configure('local', 'b', [0, 1]);
  window.setCurrent(ch1 as never);
  const pageTurn = new ReaderPageTurnController(
    {
      localSourceId: 'local',
      bookTurnComponentId: 'bt',
      renderState,
      route: {
        sourceId: () => 'local', bookId: () => 'b', bookKind: () => 'txt',
        chapterSelectionToken: () => 1, appForeground: () => true, reduceMotion: () => false,
        matchesReaderIdentity: (s: string, b: string) => s === 'local' && b === 'b',
        uiContext: () => ({ postFrameCallback() {}, animateTo(_p: unknown, fn: () => void) { fn(); } }),
      },
      shared: {
        chapterWindow: window,
        exitProgress: { writeActive: false, committed: undefined, acquireWrite: () => () => {} },
        autoPage: { snapshot: () => ({ generation: 0, status: 'stopped' }), pageCommitted() {}, resumePendingTurn() {} },
        directoryJumpProof: { forProgress: () => undefined, acknowledge() {} },
        directoryOps: { notifyReadingReady() {} },
        progressProducers: { continuousInFlight: false },
        transientFeedback: { show() {} },
        pageGeometry: {
          sessionViewportWidth: () => 400, sessionViewportHeight: () => 800,
          sessionLayout: () => ({ viewportWidth: 400, viewportHeight: 800 }),
          sessionPaginationLayoutSignature: () => 'sig',
          chapterKey: () => ch1Key,
          existingChapterKey: () => ch1Key,
        },
      },
    } as never,
    () => {},
    () => {},
    () => {},
    {
      session: () => ({ canPersistPresentedProgress: () => true, runProgressCommitSerial: async (op: () => Promise<void>) => op(), loadProgress: async () => ({ kind: 'missing' }) }),
      handoffPendingProgress() {},
      onProgressConfirmed() {},
      onChapterCommitted() {},
      requestCatalog() {},
      openNextChapter() {},
      retireChapterPlayback() {},
      requestExit() {},
      applyRequestedChapter() {},
      applyDeferredChapterSelection() {},
      renderPage: () => ({}),
      scheduleSpeechFollow() {},
      invalidateSpeechFollow() {},
      onPageTurnCommitted() {},
      openControl() {},
      stepContinuous: () => ({ kind: 'busy' }),
      discardAdjacentMeasurement: () => {
        discarded += 1;
        paginationWork.previousChapterMeasurement = undefined;
        paginationWork.pendingAdjacentJob = undefined;
        paginationWork.activeChapter = undefined;
      },
      publishDestination() {},
      prepareNeighbour() {},
      measurePreviousChapter() {},
      measurePageAt() {},
      observeChapterTransition() {},
      flushDeferredImages() {},
      resumeDeferredMeasurement() {},
      reprojectChapter() {},
    } as never,
  );
  // Seed prepared forward page into coordinator.
  (pageTurn as unknown as { coordinator: { setNeighbour: (d: string, p: unknown) => void } }).coordinator.setNeighbour('next', preparedNext);

  assert.equal(pageTurn.canTurnPage('next'), true, 'speculative reverse pre-layout must not block canTurnPage("next")');
  assert.equal(pageTurn.canStart('next'), true, 'speculative reverse pre-layout must not block dragging next page');
  const outcome = pageTurn.request('next');
  assert.equal(outcome.kind, 'started', 'ready forward turn must start immediately despite speculative reverse measurement');
  assert.equal(discarded, 1, 'starting ready forward turn must interrupt the speculative reverse measurement');
});

test('U-P0-3: actively returning to unindexed large chapter (>32768) without draft uses packReverse instead of forward tail slice', () => {
  const calls: string[] = [];
  (globalThis as Record<string, unknown>)['__b2aReverseCalls'] = calls;
  const bigContent = `${'甲'.repeat(40000)}\n尾段`;
  const ch0 = {
    sourceId: 'local', bookId: 'b', chapterIndex: 0, chapterTitle: '大章',
    content: bigContent, contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [],
  };
  const ch0Key = { sourceId: 'local', bookId: 'b', chapterIndex: 0, layoutSignature: 'sig', contentVersion: 'v1' };
  const paginationWork = {
    activeChapter: undefined as unknown,
    progress: 0, requestedAnchor: 0,
    pendingAdjacentJob: undefined as unknown,
    previousChapterMeasurement: undefined as unknown,
    get busy() { return this.activeChapter !== undefined || this.pendingAdjacentJob !== undefined || this.previousChapterMeasurement !== undefined; },
  };
  const pagination = new ReaderPaginationController(
    {
      renderState: {
        published: {
          mounted: true, exiting: false, ready: true, lifecycleGeneration: 1,
          currentChapter: undefined, currentPage: undefined, currentLayoutMap: undefined,
          currentContentVersion: '', currentParagraphRanges: [],
          physicalPagination: new ReaderPhysicalPaginationOwner(),
          paginationWork,
        },
        chrome: { appearanceSnapshot: createDefaultReaderAppearanceSnapshot(), readerSettingsSnapshot: createDefaultReaderSettingsSnapshot() },
        pageTurn: { measurementEpoch: 0, pageTurnSettlementActive: false, visibleFragments: [] },
        continuousActive: () => false,
      },
      route: {
        sourceId: () => 'local', bookId: () => 'b', bookKind: () => 'txt',
        chapterSelectionToken: () => 1, isReaderIdentityCurrent: () => true,
        uiContext: () => ({ postFrameCallback() {} }),
      },
      shared: {
        pageGeometry: {
          chapterKey: () => ch0Key,
          sessionViewportWidth: () => 400,
          sessionViewportHeight: () => 800,
          sessionLayout: () => ({ viewportWidth: 400, viewportHeight: 800, bodyHeightAfterTitle: () => 700, bodyWidth: () => 360 }),
        },
        chapterWindow: { setCurrent() {} },
      },
    } as never,
    {
      session: () => ({ releaseReadingImage() {} }),
      loadAdjacent: (_idx: number, _sel: number, _lc: number, ready: (c: unknown) => void) => ready(ch0),
      onMeasurementFailed: (error: Error) => { throw error; },
      onProgressConfirmed() {},
      commitVisibleProgress() {},
      onPagePublished() {},
      onPreparedDestination() {},
      onReverseMeasurementFailed() {},
      onReversePrepared() {},
      onReverseCommitted() {},
      onFirstPagePublishing() {},
      onFirstPagePublished() {},
      onImageResolved() {},
      onPagePixelsUpdated() {},
    } as never,
  );
  pagination.discoverPreviousChapterLastPage(0, 1, 0, false);
  assert.ok(calls.includes('preparePrevious'), `expected reverse packing (preparePrevious), got: ${JSON.stringify(calls)}`);
  assert.ok(!calls.includes('startForward'), `must NOT forward-slice from tailTarget, got: ${JSON.stringify(calls)}`);
});

test('X-P1-3: continuous reload keeps continuousVisibleScalar, previousChapter requests end (progress=1), and chapter-end step advances immediately', async () => {
  const deferred: Array<{
    chapterIndex: number;
    chapterOffset: number;
    requireChapterStart: boolean;
    requestedProgress?: number;
  }> = [];
  const window = new ReadingChapterWindow();
  window.configure('local', 'b', [0, 1, 2]);
  let sampled = 0;
  const sessionController = new ReaderChapterSessionController(
    {
      localSourceId: 'local',
      renderState: {
        published: {
          currentPage: { startScalar: 0 },
          continuousVisibleScalar: 1234,
          activeChapterIndex: 1,
          suppressInitialUnverifiedPersist: false,
          catalogPending: false,
        },
        chrome: {
          controlOpenRevision: 0,
          readerSettingsSnapshot: { ...createDefaultReaderSettingsSnapshot(), navigationMode: 'continuous' },
        },
        pageTurn: { pageTurnSettlementActive: true },
        session: { ttsState: createReaderTtsState(false) },
        continuousActive: () => true,
      },
      route: {
        sourceId: () => 'local', bookId: () => 'b',
        chapterSelectionToken: () => 1,
        positionContextForScope: () => undefined,
      },
      shared: { chapterWindow: window },
    } as never,
    {} as never,
    () => {},
    {
      sampleContinuousAnchor: () => { sampled += 1; },
      deferChapterSelection: (selection: {
        chapterIndex: number;
        chapterOffset: number;
        requireChapterStart: boolean;
        requestedProgress?: number;
      }) => {
        deferred.push({
          chapterIndex: selection.chapterIndex,
          chapterOffset: selection.chapterOffset,
          requireChapterStart: selection.requireChapterStart,
          requestedProgress: selection.requestedProgress,
        });
      },
      retireNavigationPlayback() {},
      invalidateChapterTurn() {},
    } as never,
  );
  // Drive the real openChapterByIndex -> deferChapterSelection path (never stub SUT methods).
  (sessionController as unknown as { mountedState: boolean; exitingState: boolean }).mountedState = true;

  sessionController.reloadCurrentChapter('conversion');
  sessionController.reloadCurrentChapter('replace');
  sessionController.requestChapterReloadForExpansion(1);
  sessionController.previousChapter();

  assert.equal(sampled, 3);
  assert.deepEqual(deferred, [
    { chapterIndex: 1, chapterOffset: 1234, requireChapterStart: false, requestedProgress: undefined },
    { chapterIndex: 1, chapterOffset: 1234, requireChapterStart: false, requestedProgress: undefined },
    { chapterIndex: 1, chapterOffset: 1234, requireChapterStart: false, requestedProgress: undefined },
    { chapterIndex: 0, chapterOffset: 0, requireChapterStart: false, requestedProgress: 1 },
  ]);

  // Continuous chapter-end tap/volume/auto-page must NOT spin on scrollBy when already at EOF.
  let scrollByCalls = 0;
  let changeDirection: string | undefined;
  let settleCalls = 0;
  const ch1 = {
    sourceId: 'local', bookId: 'b', chapterIndex: 1, chapterTitle: '第二章',
    content: '正文', contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [],
  };
  let atEnd = true;
  let offsetY = 500;
  const chromeCtrl = new ReaderPageChromeAndContinuousController(
    {
      renderState: {
        published: {
          mounted: true, ready: true, lifecycleGeneration: 1,
          currentChapter: ch1,
          continuousProjection: new ReaderContinuousReadingProjection(),
          continuousVisibleScalar: 0,
          pageTurnInput: { rapidTurn: undefined },
        },
        chrome: {},
        pageTurn: { continuousRenderRevision: 0 },
        continuousActive: () => true,
      },
      route: { sourceId: () => 'local', bookId: () => 'b', chapterSelectionToken: () => 1, isReaderIdentityCurrent: () => true },
      shared: {
        chapterWindow: window,
        pageGeometry: { sessionViewportHeight: () => 800 },
        autoPage: { pageCommitted() {} },
      },
    } as never,
    {} as never,
    {} as never,
    {
      changeChapter: (dir: string) => { changeDirection = dir; },
      expandChapter() {},
      finishScrollTurn: () => { settleCalls += 1; },
      progressGateway: () => ({}),
      recordProgress() {},
    } as never,
  );
  chromeCtrl.bindContinuousScroller({
    isAtEnd: () => atEnd,
    currentOffset: () => ({ yOffset: offsetY }),
    scrollBy: () => { scrollByCalls += 1; },
    scrollToIndex() {},
  } as never);

  const outcome = chromeCtrl.stepContinuousPage('next');
  assert.equal(scrollByCalls, 0, 'at EOF, stepContinuousPage("next") must advance chapter instead of spinning scrollBy');
  assert.equal(changeDirection, 'next');
  assert.equal(outcome.kind, 'preparing');

  // When scroller reports not-at-end yet scrollBy moves 0px without onScrollStop, bounded settle must recover.
  chromeCtrl.resetContinuousState();
  changeDirection = undefined;
  scrollByCalls = 0;
  atEnd = false;
  offsetY = 500;
  chromeCtrl.bindContinuousScroller({
    isAtEnd: () => scrollByCalls > 0,
    currentOffset: () => ({ yOffset: offsetY }),
    scrollBy: () => { scrollByCalls += 1; },
    scrollToIndex() {},
  } as never);
  try {
    const started = chromeCtrl.stepContinuousPage('next');
    assert.equal(started.kind, 'started');
    assert.equal(scrollByCalls, 1);
    await sleep(220);
    assert.equal(changeDirection, 'next', 'stuck scrollBy at EOF without onScrollStop must advance chapter');
    assert.equal(settleCalls, 0);
  } finally {
    chromeCtrl.resetContinuousState();
  }
});

test('X-P0-2: continuous TTS follow applies +1 title list offset and manual detach resists next-sentence hijacking until explicit reattach', () => {
  const prevScrollAlign = (globalThis as Record<string, unknown>)['ScrollAlign'];
  (globalThis as Record<string, unknown>)['ScrollAlign'] = { START: 0, CENTER: 1, END: 2, AUTO: 3 };
  try {
    const scrolled: number[] = [];
    const projection = new ReaderContinuousReadingProjection();
    const chWithTitle = {
      sourceId: 'local', bookId: 'b', chapterIndex: 0, chapterTitle: '第一章',
      content: '一二三四五', contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [],
    };
    projection.commit(
      chWithTitle as never,
      [
        { text: '一', startScalar: 0, endScalar: 1 },
        { text: '二', startScalar: 1, endScalar: 2 },
        { text: '三', startScalar: 2, endScalar: 3 },
      ] as never,
      0,
      () => 'sig',
    );
    const chromeCtrl = new ReaderPageChromeAndContinuousController(
      {
        renderState: { published: { continuousProjection: projection } },
        route: {},
        shared: {},
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    chromeCtrl.bindContinuousScroller({
      scrollToIndex: (index: number) => { scrolled.push(index); },
    } as never);

    assert.equal(chromeCtrl.followContinuousScalar(2), true);
    assert.deepEqual(scrolled, [3], 'fragment index 2 with title item at list index 0 must scrollToIndex(3)');

    // Without a title item (documentRange.startScalar > 0), offset is 0.
    scrolled.length = 0;
    projection.commit(
      { ...chWithTitle, documentRange: { startScalar: 10, endScalar: 20, totalScalars: 30 } } as never,
      [
        { text: '一', startScalar: 10, endScalar: 11 },
        { text: '二', startScalar: 11, endScalar: 12 },
        { text: '三', startScalar: 12, endScalar: 13 },
      ] as never,
      10,
      () => 'sig',
    );
    assert.equal(chromeCtrl.followContinuousScalar(12), true);
    assert.deepEqual(scrolled, [2]);

    // Manual detach must survive subsequent utterance advances and expose detached state until reattach().
    const follow = new ReaderTtsPageFollow();
    const scope = { sourceId: 'local', bookId: 'b', lifecycleToken: 1 };
    const s1 = {
      ...createReaderTtsState(false),
      status: 'playing' as const,
      sessionGeneration: 1,
      positionGeneration: 1,
      utteranceGeneration: 1,
      chapterIndex: 0,
      chapterKey: 'local:b:0',
      contentVersion: 'v1',
      charStart: 10,
      charEnd: 20,
    };
    follow.offer(scope, s1);
    assert.equal(follow.pending()?.scalar, 10);
    follow.aligned(follow.pending()!);
    assert.equal(follow.pending(), undefined);

    // User manually navigates away during active playback.
    follow.invalidate(scope, s1, true);
    assert.equal(follow.isDetached(scope, s1), true);

    // Next sentence arrives (utteranceGeneration increments, same session & positionGeneration): MUST NOT hijack page!
    const s2 = { ...s1, utteranceGeneration: 2, charStart: 25, charEnd: 35 };
    follow.offer(scope, s2);
    assert.equal(follow.pending(), undefined, 'manual detach must hold across subsequent sentences');
    assert.equal(follow.isDetached(scope, s2), true);

    // Explicit "回到朗读位置" reattaches with allowBackward=true at the latest speaking scalar.
    const reattached = follow.reattach(scope, s2);
    assert.equal(reattached?.scalar, 25);
    assert.equal(reattached?.allowBackward, true);
    assert.equal(follow.isDetached(scope, s2), false);
    assert.equal(follow.pending()?.scalar, 25);
  } finally {
    if (prevScrollAlign === undefined) delete (globalThis as Record<string, unknown>)['ScrollAlign'];
    else (globalThis as Record<string, unknown>)['ScrollAlign'] = prevScrollAlign;
  }
});
