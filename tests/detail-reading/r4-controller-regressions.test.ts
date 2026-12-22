import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_HILOG_STUB,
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
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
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
          this.session = { isReady: () => false, invalidateTextures() {}, cancel() {} };
        }
        onNativeEvent() {}
        surfaceLoaded() {}
        scheduleTextures() {}
      }
      export function beginBookTurnMotion() {}
      export function bookTurnInput() { return {}; }
      export function stopBookTurnMotion() {}
      export function updateBookTurnMotionInPlace() {}
    `,
  },
});

const { createDefaultReaderSettingsSnapshot } = await import(
  '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts'
);
const { ReadingChapterWindow } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts'
);
const { createReaderTtsState } = await import(
  '../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts'
);
const { ReaderContinuousReadingProjection } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderContinuousReadingProjection.ts'
);
const { ReaderAutoPageCoordinator } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderAutoPageCoordinator.ts'
);
const { ReaderDeferredChapterSelection } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReaderChapterSelectionOwner.ts'
);
const { ReaderPageTurnController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets'
);
const { ReaderChapterSessionController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets'
);
const { ReaderPageChromeAndContinuousController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderPageChromeAndContinuousController.ets'
);
hooks.deregister();

test('Group 5: ReaderPageTurnController opens control during speculative reverse prep but defers on forward/primary busy work', () => {
  const ch1 = {
    sourceId: 'local', bookId: 'b', chapterIndex: 1, chapterTitle: 'Ch 2',
    content: '正文', contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [],
  };
  const ch1Key = 'local\u0000b\u00001\u0000v1';
  const paginationWork: {
    busy: boolean;
    pendingAdjacentJob?: { direction: 'previous' | 'next' };
    previousChapterMeasurement?: { prepareOnly: boolean };
    activeChapter?: object;
  } = {
    busy: true,
    pendingAdjacentJob: { direction: 'previous' },
    previousChapterMeasurement: { prepareOnly: true },
  };
  const renderState = {
    published: {
      mounted: true, ready: true, exiting: false,
      currentChapter: ch1,
      currentPage: { startScalar: 0, endScalar: 10 },
      paginationWork,
      selectionPublished: () => true,
      pageInputEnabled: () => true,
    },
    chrome: {
      readerSettingsSnapshot: { ...createDefaultReaderSettingsSnapshot(), pageTurnAnimation: 'none' },
      readerWindowPolicyPending: false,
    },
    pageTurn: {
      pageTurnSettlementActive: false,
      continuousRenderRevision: 0,
      pageTurnInput: { phase: 'idle', rapidTurn: undefined },
    },
    session: { loadingChapterIndex: undefined },
    pageInteractionEnabled: () => true,
    continuousActive: () => false,
  };
  const window = new ReadingChapterWindow();
  window.configure('local', 'b', [0, 1]);
  window.setCurrent(ch1 as never);
  let openControlCalls = 0;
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
      openControl: () => { openControlCalls += 1; },
    } as never,
  );

  assert.equal(pageTurn.hasOnlySpeculativeReversePreparation(), true);
  pageTurn.resolveDeferred('control');
  assert.equal(openControlCalls, 1, 'speculative reverse prep must not block tap-center opening control');

  paginationWork.pendingAdjacentJob = { direction: 'next' };
  assert.equal(pageTurn.hasOnlySpeculativeReversePreparation(), false);
  pageTurn.resolveDeferred('control');
  assert.equal(openControlCalls, 1, 'forward preparation must still defer control open');
});

test('Group 5: ReaderChapterSessionController TTS chapter jumps preserve follow state on immediate and deferred paths', async () => {
  const invalidateArgs: Array<boolean | undefined> = [];
  const window = new ReadingChapterWindow();
  window.configure('local', 'b', [0, 1, 2]);
  const controller = new ReaderChapterSessionController(
    {
      localSourceId: 'local',
      renderState: {
        published: {
          currentPage: { startScalar: 0 },
          currentChapter: { sourceId: 'local', bookId: 'b', chapterIndex: 0, chapterTitle: 'Ch 1' },
          continuousVisibleScalar: 0,
          activeChapterIndex: 0,
          suppressInitialUnverifiedPersist: false,
          catalogPending: false,
          ready: true,
        },
        chrome: {
          controlOpenRevision: 0,
          readerSettingsSnapshot: createDefaultReaderSettingsSnapshot(),
        },
        pageTurn: { pageTurnSettlementActive: false },
        session: {
          mounted: false,
          exitRequested: false,
          phase: 'idle',
          loadingChapterIndex: undefined,
          ttsState: { ...createReaderTtsState(true), status: 'playing', sessionGeneration: 1 },
        },
        overlay: {
          readerRecoveryRequested: false,
          failureCode: '',
          readerRecoveryActionLabel: '重试',
          readerRecoveryView: { message: '', visible: false, canRetry: false, generation: 0 },
        },
        continuousActive: () => false,
        syncLifecycle() {},
      },
      route: {
        sourceId: () => 'local', bookId: () => 'b',
        chapterSelectionToken: () => 1,
        advanceChapterSelectionToken: () => 2,
        isReaderIdentityCurrent: () => true,
        positionContextForScope: () => undefined,
        onSessionFailure() {},
        onReadingFailure() {},
        registerExit: () => () => {},
        appForeground: () => true,
        matchesReaderIdentity: (s: string, b: string) => s === 'local' && b === 'b',
      },
      shared: {
        replaceRuntime: { currentLibraryActivationChecker: () => () => true },
        chapterWindow: window,
        exitProgress: { resetExitDelivery() {} },
        directoryOps: { selection: { ticket: undefined, recover() {} } },
        pageGeometry: { sessionPaginationLayoutSignature: () => 'sig' },
        autoPage: { stop() {}, snapshot: () => ({ status: 'stopped', generation: 0 }) },
      },
    } as never,
    {} as never,
    () => {},
    {
      retireNavigationPlayback() {},
      invalidateChapterTurn: (preserveTtsFollow?: boolean) => { invalidateArgs.push(preserveTtsFollow); },
      sampleContinuousAnchor() {},
      deferChapterSelection() {},
      measureEntry() {},
    } as never,
  );

  controller.beginMountSession();

  controller.openChapterByIndex(1, 42, 'tts');
  assert.equal(invalidateArgs.at(-1), true, 'openChapterByIndex("tts") must pass preserveTtsFollow=true');

  controller.openChapterByIndex(2, 0, 'navigation');
  assert.equal(invalidateArgs.at(-1), false, 'non-tts openChapterByIndex must pass preserveTtsFollow=false');

  const deferredSpeech = new ReaderDeferredChapterSelection(1, 42, false, false, undefined, 0, true, false);
  deferredSpeech.playbackRequest = { owner: 'speech', current: () => true };
  controller.openDirectorySelection(deferredSpeech, 1, 1);
  assert.equal(invalidateArgs.at(-1), true, 'deferred speech openDirectorySelection must pass preserveTtsFollow=true');
  await sleep(10);
});

test('Group 5: stepContinuousPage("next") settle timer ends ReaderAutoPageCoordinator at book end', async () => {
  const window = new ReadingChapterWindow();
  window.configure('local', 'b', [0]);
  const ch0 = {
    sourceId: 'local', bookId: 'b', chapterIndex: 0, chapterTitle: '末章',
    content: '正文', contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [],
  };
  const autoPage = new ReaderAutoPageCoordinator({
    now: () => 0,
    schedule: () => 1,
    cancel: () => {},
    active: () => true,
    ready: () => true,
    canResumeTurn: () => true,
    turn: () => ({ kind: 'started' }),
    changed: () => {},
  });
  autoPage.start();
  let scrollCalls = 0;
  const chromeCtrl = new ReaderPageChromeAndContinuousController(
    {
      renderState: {
        published: {
          mounted: true, ready: true, lifecycleGeneration: 1,
          currentChapter: ch0,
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
        autoPage,
      },
    } as never,
    {} as never,
    {} as never,
    {
      changeChapter: () => undefined,
      expandChapter() {},
      finishScrollTurn() {},
      progressGateway: () => ({}),
      recordProgress() {},
    } as never,
  );
  chromeCtrl.bindContinuousScroller({
    isAtEnd: () => scrollCalls > 0,
    currentOffset: () => ({ yOffset: 500 }),
    scrollBy: () => { scrollCalls += 1; },
    scrollToIndex() {},
  } as never);

  const outcome = chromeCtrl.stepContinuousPage('next');
  assert.equal(outcome.kind, 'started');
  assert.equal(autoPage.snapshot().status, 'running');
  await sleep(230);
  assert.equal(autoPage.snapshot().status, 'stopped', 'settle timer at book end must stop running continuous auto-page');
});

test('F2-S12: ReaderChapterSessionController releases idle progress owner when ensureSession is stale, install returns false, or installGateway throws', async () => {
  const makeFixture = (opts: {
    supportsPreparedEntry: boolean;
    readFirstFrame?: () => Promise<unknown>;
    openGateway?: () => Promise<unknown>;
    createGateway?: () => unknown;
    selectionToken: () => number;
  }) => {
    const controller = new ReaderChapterSessionController(
      {
        localSourceId: 'local',
        renderState: {
          published: {
            mounted: true, ready: true, exiting: false, lifecycleGeneration: 1,
            catalogPending: false, activeChapterIndex: 0, paginationWork: { busy: false },
          },
          chrome: { readerSettingsSnapshot: createDefaultReaderSettingsSnapshot() },
          session: { phase: 'loading', entryCatalogLoading: false, entryCatalogLoadFailed: false },
          overlay: {
            readerRecoveryRequested: false,
            failureCode: '',
            readerRecoveryActionLabel: '重试',
            readerRecoveryView: { message: '', visible: false, canRetry: false, generation: 0 },
          },
          pageTurn: {},
          continuousActive: () => false,
          syncLifecycle() {},
        },
        route: {
          sourceId: () => 'local', bookId: () => 'b-s12', bookKind: () => 'txt',
          chapterSelectionToken: opts.selectionToken,
          matchesReaderIdentity: (s: string, b: string) => s === 'local' && b === 'b-s12',
          remoteSession: () => undefined, remoteBookSeed: () => undefined,
          sourceSwitchTransactionId: () => undefined,
          resolveSourceSwitchTransactionId: async () => undefined,
          onRemoteSessionReady() {},
          requestedChapterIndex: () => undefined,
          requestedBookmarkAnchor: () => undefined,
          registerExit: () => () => {},
          appForeground: () => true,
          windowChromeActive: () => true,
          isReaderIdentityCurrent: () => true,
          entryPresentationProvider: () => undefined,
          onSessionFailure() {},
          onReadingFailure() {},
        },
        shared: {
          replaceRuntime: {
            currentLibraryActivationChecker: () => () => true,
            supportsCoreCapability: () => opts.supportsPreparedEntry,
            request: async () => ({}),
          },
          chapterWindow: new ReadingChapterWindow(),
          exitProgress: { resetExitDelivery() {} },
          directoryOps: { selection: { ticket: undefined, recover() {} } },
          pageGeometry: { sessionPaginationLayoutSignature: () => 'sig' },
          autoPage: { stop() {}, snapshot: () => ({ status: 'stopped', generation: 0 }) },
          readingRecordHost: { begin() {}, pause() {}, flush() {} },
        },
      } as never,
      {
        admitCached: () => true,
        fontReady: () => true,
        loadAppearance: async () => {},
        loadSettings: async () => {},
        onChapterReady() {},
        restartEntry() {},
      } as never,
      () => {},
      {
        resumePaging() {},
        measureEntry() {},
      } as never,
      {
        openGateway: opts.openGateway as never,
        createGateway: opts.createGateway as never,
        readFirstFrame: opts.readFirstFrame as never,
      },
    );
    return controller;
  };

  // Case 1: openGateway returns after selectionToken changes -> released immediately without installing.
  let released = 0;
  let selectionToken = 1;
  const controller1 = makeFixture({
    supportsPreparedEntry: false,
    selectionToken: () => selectionToken,
    openGateway: async () => {
      selectionToken += 1;
      return {
        observeRemoteSession: () => () => {},
        releaseProgressOwnerIfIdle: () => { released += 1; },
      };
    },
  });
  controller1.beginMountSession();
  controller1.finishMountSession();
  await sleep(20);
  assert.equal(released, 1, 'stale gateway returned by openGateway must call releaseProgressOwnerIfIdle()');

  // Case 2: install() returns false inside restoreFirstFrame -> candidate gateway released immediately.
  released = 0;
  const controller2 = makeFixture({
    supportsPreparedEntry: true,
    selectionToken: () => 1,
    createGateway: () => ({
      pendingPresentedProgress: () => undefined,
      admitPreparedEntry() {},
      observeRemoteSession: () => () => {},
      releaseProgressOwnerIfIdle: () => { released += 1; },
    }),
    readFirstFrame: async () => ({
      isCurrent: () => false,
      navigation: undefined,
      progress: { kind: 'missing' },
      chapter: {
        sourceId: 'local', bookId: 'b-s12', chapterIndex: 0, chapterTitle: 'Ch 1',
        content: '正文', contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [],
      },
    }),
  });
  controller2.beginMountSession();
  controller2.finishMountSession();
  await sleep(20);
  assert.ok(released >= 1, 'candidate gateway must call releaseProgressOwnerIfIdle() when install() returns false');

  // Case 3: installGateway() throws during previous remoteSessionSubscription cleanup -> candidate gateway MUST be released.
  let secondReleased = 0;
  let firstCall = true;
  const controller3 = makeFixture({
    supportsPreparedEntry: true,
    selectionToken: () => 1,
    createGateway: () => {
      if (firstCall) {
        firstCall = false;
        return {
          pendingPresentedProgress: () => undefined,
          admitPreparedEntry() {},
          observeRemoteSession: () => () => { throw new Error('UNSUBSCRIBE_FAILED'); },
          attachLiveSession: () => {},
          releaseProgressOwnerIfIdle: () => {},
        };
      }
      return {
        pendingPresentedProgress: () => undefined,
        admitPreparedEntry() {},
        observeRemoteSession: () => () => {},
        attachLiveSession: () => {},
        releaseProgressOwnerIfIdle: () => { secondReleased += 1; },
      };
    },
    readFirstFrame: async () => ({
      isCurrent: () => true,
      resumeOnly: false,
      navigation: { current: { index: 0, title: 'Ch 1', navigable: true } },
      entries: [{ index: 0, title: 'Ch 1', navigable: true }],
      progress: { kind: 'missing' },
      chapter: {
        sourceId: 'local', bookId: 'b-s12', chapterIndex: 0, chapterTitle: 'Ch 1',
        content: '正文', contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [],
      },
    }),
  });
  controller3.beginMountSession();
  controller3.finishMountSession();
  await sleep(20);
  // First gateway installed; now trigger a second mount whose installGateway() throws on old unsubscribe.
  controller3.beginMountSession();
  controller3.finishMountSession();
  await sleep(20);
  assert.equal(secondReleased, 1, 'candidate gateway must call releaseProgressOwnerIfIdle() if installGateway() throws before assigning this.gateway');
});

test('F2-AutoPage: no-animation forward turn without prepared next preempts speculative reverse preparation', () => {
  const ch1 = {
    sourceId: 'local', bookId: 'b', chapterIndex: 1, chapterTitle: 'Ch 2',
    content: '正文'.repeat(40), contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [],
  };
  const ch1Key = 'local\u0000b\u00001\u0000v1';
  const paginationWork: {
    busy: boolean;
    pendingAdjacentJob?: { direction: 'previous' | 'next' };
    previousChapterMeasurement?: { prepareOnly: boolean };
    activeChapter?: object;
  } = {
    busy: true,
    pendingAdjacentJob: { direction: 'previous' },
    previousChapterMeasurement: { prepareOnly: true },
  };
  const renderState = {
    published: {
      mounted: true, ready: true, exiting: false,
      currentChapter: ch1,
      currentPage: { startScalar: 0, endScalar: 10 },
      paginationWork,
      selectionPublished: () => true,
      requireCurrentPage: () => ({ startScalar: 0, endScalar: 10 }),
      requireCurrentChapter: () => ch1,
      physicalPagination: { knownBoundary: () => undefined },
    },
    chrome: {
      readerSettingsSnapshot: { ...createDefaultReaderSettingsSnapshot(), pageTurnAnimation: 'none' },
      readerWindowPolicyPending: false,
    },
    pageTurn: {
      pageTurnSettlementActive: false,
      continuousRenderRevision: 0,
      pageTurnInput: { phase: 'idle', rapidTurn: undefined },
    },
    session: { loadingChapterIndex: undefined, entryCatalogLoadFailed: false },
    pageInteractionEnabled: () => true,
    continuousActive: () => false,
    isTtsFollowCurrent: () => false,
  };
  const window = new ReadingChapterWindow();
  window.configure('local', 'b', [0, 1, 2]);
  window.setCurrent(ch1 as never);
  let discarded = 0;
  let measured = 0;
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
        autoPage: { snapshot: () => ({ generation: 1, status: 'running' }), pageCommitted() {}, resumePendingTurn() {} },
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
      discardAdjacentMeasurement: () => {
        discarded += 1;
        paginationWork.previousChapterMeasurement = undefined;
        paginationWork.pendingAdjacentJob = undefined;
      },
      measurePageAt: () => { measured += 1; },
      openNextChapter() {},
      invalidateSpeechFollow() {},
    } as never,
  );
  assert.equal(pageTurn.canTurnPage('next'), true, 'no-animation forward auto-page must not be blocked by reverse speculation');
  const outcome = pageTurn.perform('next', 'autoTimer', 1);
  assert.notEqual(outcome.kind, 'busy', 'auto-page forward turn must not stall with busy during speculative reverse prep');
  assert.equal(discarded, 1, 'forward auto-page turn must interrupt speculative reverse measurement');
  assert.equal(measured, 1, 'forward auto-page turn must advance to measurePageAt');

  // Review #4: when ONLY activePreparation.direction === 'previous' exists (no activeChapter / pendingAdjacentJob),
  // forward auto-page must still interrupt and clear activePreparation.
  discarded = 0;
  measured = 0;
  paginationWork.previousChapterMeasurement = undefined;
  paginationWork.pendingAdjacentJob = undefined;
  paginationWork.activeChapter = undefined;
  paginationWork.busy = true;
  (pageTurn as unknown as { activePreparation: { direction: 'previous' } | undefined }).activePreparation = { direction: 'previous' };
  const outcome2 = pageTurn.perform('next', 'autoTimer', 1);
  assert.notEqual(outcome2.kind, 'busy', 'reverse activePreparation alone must not stall forward auto-page');
  assert.equal(discarded, 1, 'forward auto-page must interrupt reverse activePreparation even without activeChapter/pendingAdjacentJob');
  assert.equal(measured, 1);
  assert.equal(pageTurn.activePreparationValue(), undefined, 'reverse activePreparation must be cleared');
});

test('F2-ContinuousEdge: continuous auto-page must not call endAtBookEnd while catalogPending or entryCatalogLoadFailed', async () => {
  for (const mode of ['catalogPending', 'entryCatalogLoadFailed'] as const) {
    const window = new ReadingChapterWindow();
    window.configure('local', 'b', [0]);
    const ch0 = {
      sourceId: 'local', bookId: 'b', chapterIndex: 0, chapterTitle: '末章暂未确认',
      content: '正文', contentVersion: 'v1', bodyVersion: 'b1', processingVersion: 'p1', images: [],
    };
    const autoPage = new ReaderAutoPageCoordinator({
      now: () => 0,
      schedule: () => 1,
      cancel: () => {},
      active: () => true,
      ready: () => true,
      canResumeTurn: () => true,
      turn: () => ({ kind: 'started' }),
      changed: () => {},
    });
    autoPage.start();
    let scrollCalls = 0;
    let catalogRequests = 0;
    const chromeCtrl = new ReaderPageChromeAndContinuousController(
      {
        renderState: {
          published: {
            mounted: true, ready: true, lifecycleGeneration: 1,
            catalogPending: mode === 'catalogPending',
            currentChapter: ch0,
            continuousProjection: new ReaderContinuousReadingProjection(),
            continuousVisibleScalar: 0,
            pageTurnInput: { rapidTurn: undefined },
          },
          session: { entryCatalogLoadFailed: mode === 'entryCatalogLoadFailed' },
          chrome: {},
          pageTurn: { continuousRenderRevision: 0 },
          continuousActive: () => true,
        },
        route: { sourceId: () => 'local', bookId: () => 'b', chapterSelectionToken: () => 1, isReaderIdentityCurrent: () => true },
        shared: {
          chapterWindow: window,
          pageGeometry: { sessionViewportHeight: () => 800 },
          autoPage,
        },
      } as never,
      {} as never,
      {} as never,
      {
        changeChapter: () => undefined,
        expandChapter() {},
        finishScrollTurn() {},
        progressGateway: () => ({}),
        recordProgress() {},
        requestCatalog: () => { catalogRequests += 1; },
      } as never,
    );
    chromeCtrl.bindContinuousScroller({
      isAtEnd: () => scrollCalls > 0,
      currentOffset: () => ({ yOffset: 500 }),
      scrollBy: () => { scrollCalls += 1; },
      scrollToIndex() {},
    } as never);

    chromeCtrl.stepContinuousPage('next');
    await sleep(230);
    assert.equal(
      autoPage.snapshot().status,
      'running',
      `${mode}: settle timer must not stop continuous auto-page at an unconfirmed catalog edge`,
    );
    if (mode === 'entryCatalogLoadFailed') {
      assert.equal(catalogRequests, 0, 'non-manual auto-page edge must NOT hammer requestCatalog() while entryCatalogLoadFailed');
      // Repeated auto-page ticks must stay at 0 requestCatalog() calls and never stop via endAtBookEnd().
      const repeatedAuto = chromeCtrl.stepContinuousPage('next', 0.85, undefined, false);
      assert.equal(repeatedAuto.kind, 'busy', 'auto-page edge with failed catalog must return busy instead of preparing/hammering');
      assert.equal(catalogRequests, 0, 'repeated non-manual edge attempts must not trigger requestCatalog()');
      assert.equal(autoPage.snapshot().status, 'running');
      // Manual retry at the boundary must trigger requestCatalog() once and return preparing.
      const manualRetry = chromeCtrl.stepContinuousPage('next', 0.85, undefined, true);
      assert.equal(manualRetry.kind, 'preparing', 'manual retry at failed catalog edge must enter preparing');
      assert.equal(catalogRequests, 1, 'manual edge retry must trigger requestCatalog() exactly once');
    } else {
      assert.equal(catalogRequests, 0, 'catalogPending edge must wait without duplicate requestCatalog()');
    }
  }
});
