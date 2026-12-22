import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ReadingPaginationPrefix,
  type ReadingPaginationKey,
} from '../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts';
import {
  ReaderPhysicalPaginationOwner,
  type ReaderPhysicalPageReceipt,
} from '../../entry/src/main/ets/features/reading/ui/ReaderPhysicalPaginationOwner.ts';
import {
  createReaderControlSessionState,
  readerControlHostClosing,
  readerControlHostPage,
  readerControlHostVisible,
  readerControlTargetLocation,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const ENTRY_ROOT = new URL('../../entry/src/main/ets/', import.meta.url);

function source(relativePath: string): string {
  return readFileSync(new URL(relativePath, ENTRY_ROOT), 'utf8');
}

function sliceFrom(text: string, marker: string, length: number): string {
  const index = text.indexOf(marker);
  assert.ok(index >= 0, `missing marker: ${marker}`);
  return text.slice(index, index + length);
}

function sliceBetween(text: string, startMarker: string, endMarker: string): string {
  const start = text.indexOf(startMarker);
  assert.ok(start >= 0, `missing start marker: ${startMarker}`);
  const end = text.indexOf(endMarker, start);
  assert.ok(end > start, `missing end marker: ${endMarker}`);
  return text.slice(start, end);
}

// ---- Recovery presentation state machine (real controller + render state) ----

const hooksA = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../foundation/MotionSpec': 'export function motionAnimateParamDelayed() { return {}; }',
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
    './ReaderPageGeometryHost':
      'export function firstReaderParagraphStart() { return 0; }',
    './ReaderUIFrameCallback':
      'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } }',
    '../application/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } createSessionToken() { return {}; } retireSession() {} }',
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
const { ReaderPlaybackAndControlController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPlaybackAndControlController.ets');
const { ReadingRenderState } =
  await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
hooksA.deregister();

// ---- Source switch host rollbackAlreadyFinalized ----

const hooksB = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
  },
  suffixes: READING_COMMON_SUFFIXES,
});
const { SourceSwitchHost } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
hooksB.deregister();

// ---- Viewport/prefs controller (anchor sampler, appearance retry, gesture) ----

globalThis['__w6SmartGestureInputs'] = [];
const hooksC = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/ReaderReadingSystemEventHost': 'export class ReaderReadingSystemEventHost { setScreenLockHandler() {} setVolumeKeyHandler() {} dispose() {} }',
    '/ReaderWindowCoordinator':
      'export class ReaderWindowCoordinator { static metrics() { return { windowRect: { width: 390, height: 844 }, gestureInsets: { left: 0, right: 0, bottom: 0 }, navigationInsets: { left: 0, right: 0, bottom: 0 } }; } static isTabletDevice() { return false; } static requestAppWindowPolicy() { return Promise.resolve(); } static requestReaderWindowPolicy() { return Promise.resolve(); } static requestOverlayChrome() {} static requestReaderChrome() {} } export class ReaderWindowChromeStyle {} export class ReaderWindowPolicy {} export class ReaderWindowPolicyOwner {}',
    '/ReaderFonts': 'export function prepareReaderFontFamily() { return Promise.resolve(); } export function readerFontFamilyReady() { return true; }',
    '/ReaderThemeRegistry': 'export function readerThemeDefinition() { return { scheme: "day" }; }',
    '/ReaderPageChromeModel': 'export function setReaderTopInfoSuppressed() {} export function releaseReaderTopInfoSuppressed() {}',
    '/ReaderAppearanceGateway':
      'export class ReaderAppearanceGateway { ' +
      'currentRevision() { return globalThis.__w6AppearanceRevision ?? 3; } ' +
      'async retrySave(expected) { globalThis.__w6AppearanceRetries.push(expected); } }',
    '/ReaderAppearanceState':
      'export function copyReaderAppearanceSnapshot(v) { return v; } export function sameReaderAppearanceFont() { return true; } ' +
      'export function setReaderAppearanceAlignment(v) { return v; } export function setReaderAppearanceFont(v) { return v; } ' +
      'export function setReaderAppearanceFontOrder(v) { return v; } export function setReaderAppearanceIndent(v) { return v; } ' +
      'export function stepReaderAppearanceMetric(v) { return v; }',
    '/ReadingAppearanceAdmission':
      'export function commitReadingAppearance() {} export function loadReadingAppearance() {} export class ReadingAppearanceRevision { acceptLocal() {} shouldReload() { return false; } }',
    '/ReadingMeasurementPipeline': 'export function readingGestureInset(v) { return v; }',
    '/ReaderSettingsGateway': 'export class ReaderSettingsGateway {}',
    '/ReadingPlatformBridge': 'export class HarmonySmartGestureHost { attach() {} detach() {} }',
    '/ReaderSmartGesturePolicy':
      'export function readerSmartGestureAction(gesture, settings, input) { globalThis.__w6SmartGestureInputs.push({ gesture, settings, input }); return { kind: "none" }; }',
    '/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
    '/ReaderWindowSettingsCommit': 'export function completeReaderWindowSettingsCommit() { return Promise.resolve(); }',
    '/ReaderAppearanceRenderStyle':
      'export function classifyReaderAppearanceUpdate() { return "none"; } export function readerAppearanceSnapshotFontFamily() { return "system"; } ' +
      'export function readerAppearanceChromeTone() { return "dark"; } export function readerAppearanceThemeStyle() { return { paperStart: "#fff", ink: "#000" }; }',
    '/ReaderControlState':
      'export function readerControlContentLocation() { return { level: "root", module: "" }; } export function readerControlHostVisible() { return false; }',
    '/ReaderPagePresentationModels': 'export function readerStatusBarTemporarilyVisible() { return false; }',
  },
});
const { ReaderViewportAndPrefsController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderViewportAndPrefsController.ets');
hooksC.deregister();

function createPlaybackHarness() {
  const renderState = new ReadingRenderState();
  renderState.session.mounted = true;
  renderState.published.mounted = true;
  renderState.published.lifecycleGeneration = 1;

  const baseBookmarkRecovery = () => ({
    presentationId: 'pres-1',
    bookmarks: { message: '', visible: false, canRetry: false, generation: 0 },
    offline: { message: '', visible: false, canRetry: false, generation: 0 },
    canContinueBookmarks: false,
    canContinueOffline: false,
    bookmarkWriteEnabled: false,
  });
  const routeState: {
    reduceMotion: boolean;
    sourceSwitchPresentationVisible: boolean;
    inputEnabled: boolean;
    selection: number;
    bookmarkRecovery: ReturnType<typeof baseBookmarkRecovery> & { originalBookmarks?: { identity: string; generation: number; busy: boolean; message: string } };
    callbacks: Array<Record<string, unknown>>;
    switchSourceFocus: Array<string | undefined>;
  } = {
    reduceMotion: false,
    sourceSwitchPresentationVisible: false,
    inputEnabled: true,
    selection: 9,
    bookmarkRecovery: baseBookmarkRecovery(),
    callbacks: [],
    switchSourceFocus: [],
  };
  const route = {
    sourceId: () => 'src-1',
    bookId: () => 'book-1',
    bookTitle: () => '测试书籍',
    reduceMotion: () => routeState.reduceMotion,
    appForeground: () => true,
    windowChromeActive: () => true,
    interactionBlocked: () => false,
    controlObscured: () => false,
    externalInputCurrent: () => routeState.inputEnabled,
    chapterSelectionToken: () => routeState.selection,
    sourceSwitchPresentationVisible: () => routeState.sourceSwitchPresentationVisible,
    windowChromeOverlayActive: () => false,
    bookmarkRecovery: () => routeState.bookmarkRecovery,
    onReconcileBookmarks: (generation: number, presentation: string) =>
      routeState.callbacks.push({ kind: 'reconcileBookmarks', generation, presentation }),
    onContinueBookmarks: (generation: number, presentation: string) =>
      routeState.callbacks.push({ kind: 'continueBookmarks', generation, presentation }),
    onReconcileOffline: (generation: number, presentation: string) =>
      routeState.callbacks.push({ kind: 'reconcileOffline', generation, presentation }),
    onContinueOffline: (generation: number, presentation: string) =>
      routeState.callbacks.push({ kind: 'continueOffline', generation, presentation }),
    onSwitchSource: (focusId?: string) => { routeState.switchSourceFocus.push(focusId); },
    uiContext: () => ({ postFrameCallback: () => undefined }),
  };

  let exitCalls = 0;
  let retryEntryCalls = 0;
  const controlDirectory = {
    requests: [] as unknown[],
    request(next: unknown): void {
      this.requests.push(next);
      renderState.chrome.controlSession = next as never;
    },
    visualSession: () => renderState.chrome.controlSession,
    visitRevision: () => 0,
  };
  const geometry = {
    invalidateBackdropCalls: 0,
    invalidateBackdrop(): void { this.invalidateBackdropCalls += 1; },
    consumeKeyboardBack: () => false,
    consumeTemporaryBack: () => false,
  };
  const launchMotion = {
    prepareControlOpen: () => ({ intercepted: false, capsuleOrigin: undefined }),
    cancel: () => undefined,
    rememberCapsuleOriginOnHide: () => undefined,
  };
  const effects = {
    beginControlOpen: () => true,
    advanceControlRender: () => undefined,
    retireTurnInput: () => undefined,
    cancelAutomaticPageStart: () => undefined,
    requestExit: () => { exitCalls += 1; },
    retryEntry: () => { retryEntryCalls += 1; },
  };
  const controller = new ReaderPlaybackAndControlController(
    {
      route,
      renderState,
      shared: {
        controlDirectory,
        controlGeometry: geometry,
        directoryOps: {
          retainDirectory: () => undefined,
          loadBookmarks: () => undefined,
          retireDirectorySession: () => undefined,
        },
        replaceRuntime: {},
        replacePanel: { open: () => undefined, prepare: () => undefined },
        autoPage: { pause: () => undefined, pendingStart: () => false, cancelStart: () => undefined, reset: () => undefined },
        auxiliaryFlows: { retirePlayback: () => undefined },
        quickSearchPublication: {},
        brightnessSession: {},
      },
    } as never,
    launchMotion as never,
    effects as never,
    () => undefined,
    () => undefined,
    () => undefined,
  );
  return {
    controller,
    renderState,
    route,
    routeState,
    controlDirectory,
    geometry,
    exitCalls: () => exitCalls,
    retryEntryCalls: () => retryEntryCalls,
    baseBookmarkRecovery,
  };
}

function createViewportHarness() {
  const chrome = {
    chineseConversionMode: 'none',
    chineseConversionOperationId: '',
    viewportWidth: 390,
    viewportHeight: 844,
    readerSettingsSnapshot: { navigationMode: 'paged' },
    appearanceSnapshot: { activeTheme: 'paper' },
    controlTemporaryLayerPresented: '',
    controlSession: {},
  };
  const overlay = {
    readerRecoveryRequested: false,
    readerRecoveryView: { message: '', visible: false, canRetry: false, generation: 0 },
    appearanceSaveRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
    launchControlsBlocking: () => false,
  };
  const route = {
    sourceId: () => 'src-1',
    bookId: () => 'book-1',
    uiContext: () => ({}),
    appForeground: () => true,
    windowChromeActive: () => true,
    isReaderIdentityCurrent: () => true,
    sourceSwitchPresentationVisible: () => false,
    windowChromeOverlayActive: () => false,
    smartGestureSettings: () => ({ enabled: true }),
    chapterSelectionToken: () => 1,
    sourceSwitchRollbackInFlight: () => false,
    sourceSwitchFailureMessage: () => '',
    readerWindowMetricsRevision: () => 0,
  };
  const published = {
    mounted: true,
    exiting: false,
    ready: true,
    screenLocked: false,
    lifecycleGeneration: 1,
    continuousVisibleScalar: 42,
    currentPage: { startScalar: 7 },
  };
  const renderState = {
    chrome,
    overlay,
    route,
    pageTurn: { textSelectionActive: false },
    published,
    continuousActive: () => true,
    controlInputEnabled: () => true,
    showChapterLoading: () => false,
    pageTurnInputBusy: () => false,
    pageInteractionEnabled: () => true,
  };
  const ctx = {
    shared: {
      replaceRuntime: {},
      transientFeedback: { show: () => undefined },
      brightnessSession: { cancel: () => undefined },
      controlDirectory: { visualSession: () => ({ location: { level: 'hidden' } }) },
    },
    route,
    renderState,
  };
  const effects = {
    awaitOrdinaryFirstPagePersistence: async () => undefined,
    onConversionChanged: () => undefined,
  };
  const controller = new ReaderViewportAndPrefsController(ctx as never, effects as never);
  return { controller, chrome, overlay, renderState, route, published };
}

test('ReadingRenderState decouples explicit recovery presentation request from business eligibility', () => {
  const state = new ReadingRenderState();
  state.session.mounted = true;
  const route = {
    appForeground: () => true,
    windowChromeActive: () => true,
    interactionBlocked: () => false,
    controlObscured: () => false,
    externalInputCurrent: () => true,
  };
  assert.equal(state.recoveryRequestCurrent(), false);
  state.overlay.readerRecoveryView = { message: '失败', visible: true, canRetry: true, generation: 4 };
  assert.equal(state.recoveryRequestCurrent(), false, 'business eligibility must not auto-open the recovery overlay');
  assert.equal(state.controlInputEnabled(route as never), true);
  assert.equal(state.pageInteractionEnabled(route as never), true, 'visible recovery view must not lock page gestures');

  state.overlay.readerRecoveryRequested = true;
  assert.equal(state.recoveryRequestCurrent(), true);
  assert.equal(state.pageInteractionEnabled(route as never), false, 'explicit presentation request blocks page interaction');

  state.overlay.readerRecoveryRequested = false;
  state.overlay.readerRecoveryView = { message: '', visible: false, canRetry: false, generation: 5 };
  assert.equal(state.recoveryRequestCurrent(), false);
  assert.equal(state.pageInteractionEnabled(route as never), true);
});

test('retireRecovery only retires the presentation request and preserves readerRecoveryView.visible/canRetry', () => {
  const h = createPlaybackHarness();
  h.renderState.overlay.readerRecoveryRequested = true;
  h.renderState.overlay.readerRecoveryView = { message: '失败', visible: true, canRetry: true, generation: 5 };

  h.controller.retireRecovery();
  assert.equal(h.renderState.overlay.readerRecoveryRequested, false);
  assert.deepEqual(h.renderState.overlay.readerRecoveryView, {
    message: '失败', visible: true, canRetry: true, generation: 5,
  });
});

test('openControl retires the explicit recovery request before opening the control bar', () => {
  const h = createPlaybackHarness();
  h.renderState.overlay.readerRecoveryRequested = true;
  h.renderState.overlay.readerRecoveryView = { message: '失败', visible: true, canRetry: true, generation: 2 };

  h.controller.openControl();
  assert.equal(h.renderState.overlay.readerRecoveryRequested, false);
  assert.equal(readerControlHostVisible(h.renderState.chrome.controlSession), true);
  assert.equal(h.renderState.overlay.readerRecoveryView.visible, true);
  assert.equal(h.renderState.overlay.readerRecoveryView.canRetry, true);
});

test('openControl while dismissing does not retire an explicit recovery request (lifecycle guard)', () => {
  const h = createPlaybackHarness();
  h.controller.openControl();
  h.controller.dismissControlShell();
  assert.equal(readerControlHostClosing(h.renderState.chrome.controlSession), true);
  const before = h.renderState.chrome.controlSession;
  h.renderState.overlay.readerRecoveryRequested = true;

  h.controller.openControl();
  assert.equal(h.renderState.overlay.readerRecoveryRequested, true);
  assert.equal(h.renderState.chrome.controlSession, before);
});

test('requestBack retires a visible recovery overlay before dismissing controls or exiting reading', () => {
  const h = createPlaybackHarness();
  h.renderState.overlay.readerRecoveryRequested = true;
  h.renderState.overlay.readerRecoveryView = { message: '失败', visible: true, canRetry: true, generation: 3 };

  assert.equal(h.controller.requestBack(), true);
  assert.equal(h.renderState.overlay.readerRecoveryRequested, false);
  assert.equal(h.renderState.overlay.readerRecoveryView.visible, true);
  assert.equal(h.renderState.overlay.readerRecoveryView.canRetry, true);
  assert.equal(h.exitCalls(), 0);

  // Recovery overlay also takes priority over control-bar back navigation.
  const h2 = createPlaybackHarness();
  h2.controller.openControl();
  assert.equal(h2.controller.controlVisible(), true);
  h2.renderState.overlay.readerRecoveryRequested = true;
  assert.equal(h2.controller.requestBack(), true);
  assert.equal(h2.renderState.overlay.readerRecoveryRequested, false);
  assert.equal(readerControlHostClosing(h2.renderState.chrome.controlSession), false);
  assert.equal(h2.exitCalls(), 0);

  // Without a recovery request or visible controls, back exits reading.
  const h3 = createPlaybackHarness();
  assert.equal(h3.controller.requestBack(), true);
  assert.equal(h3.exitCalls(), 1);
});

test('recoveryInputIsCurrent requires hidden controls, enabled input, and no source-switch presentation', () => {
  const h = createPlaybackHarness();
  assert.equal(h.controller.recoveryInputIsCurrent(), true);

  h.routeState.inputEnabled = false;
  assert.equal(h.controller.recoveryInputIsCurrent(), false);
  h.routeState.inputEnabled = true;

  h.routeState.sourceSwitchPresentationVisible = true;
  assert.equal(h.controller.recoveryInputIsCurrent(), false);
  h.routeState.sourceSwitchPresentationVisible = false;

  h.controller.openControl();
  assert.equal(h.controller.controlVisible(), true);
  assert.equal(h.controller.recoveryInputIsCurrent(), false);
});

test('openRecovery validates identity and eligibility, and dismisses the control bar before requesting the overlay', () => {
  const h = createPlaybackHarness();
  h.controller.openRecovery('reader-recovery:other:book');
  assert.equal(h.renderState.overlay.readerRecoveryRequested, false);

  // No eligible recovery source.
  h.controller.openRecovery('reader-recovery:src-1:book-1');
  assert.equal(h.renderState.overlay.readerRecoveryRequested, false);

  // Eligible through any adjacent recovery notice.
  h.renderState.overlay.readerSettingsRecovery = { message: '设置未保存', visible: true, canRetry: true, generation: 1 };
  h.controller.openRecovery('reader-recovery:src-1:book-1');
  assert.equal(h.renderState.overlay.readerRecoveryRequested, true);

  // Eligible through originalBookmarks even when bookmarks/offline views are hidden.
  const h2 = createPlaybackHarness();
  h2.routeState.bookmarkRecovery = {
    ...h2.baseBookmarkRecovery(),
    originalBookmarks: { identity: 'old-op', generation: 2, busy: false, message: '' },
  };
  h2.controller.openRecovery('reader-recovery:src-1:book-1');
  assert.equal(h2.renderState.overlay.readerRecoveryRequested, true);

  // openRecovery dismisses a visible control bar first.
  const h3 = createPlaybackHarness();
  h3.renderState.overlay.ttsPreferencesRecovery = { message: '朗读设置未保存', visible: true, canRetry: true, generation: 1 };
  h3.controller.openControl();
  assert.equal(h3.controller.controlVisible(), true);
  h3.controller.openRecovery('reader-recovery:src-1:book-1');
  assert.equal(h3.renderState.overlay.readerRecoveryRequested, true);
  assert.equal(readerControlHostClosing(h3.renderState.chrome.controlSession), true);
  assert.equal(readerControlTargetLocation(h3.renderState.chrome.controlSession).level, 'hidden');
});

test('retryReading validates generation/visible/canRetry and keeps view eligibility after retiring presentation', () => {
  const h = createPlaybackHarness();
  h.renderState.overlay.readerRecoveryRequested = true;
  h.renderState.overlay.readerRecoveryView = { message: '失败', visible: true, canRetry: true, generation: 3 };

  h.controller.retryReading(2);
  assert.equal(h.retryEntryCalls(), 0);
  assert.equal(h.renderState.overlay.readerRecoveryRequested, true);

  h.renderState.overlay.readerRecoveryView = { message: '失败', visible: true, canRetry: false, generation: 3 };
  h.controller.retryReading(3);
  assert.equal(h.retryEntryCalls(), 0);

  h.renderState.overlay.readerRecoveryView = { message: '失败', visible: false, canRetry: true, generation: 3 };
  h.controller.retryReading(3);
  assert.equal(h.retryEntryCalls(), 0);

  h.renderState.overlay.readerRecoveryView = { message: '失败', visible: true, canRetry: true, generation: 3 };
  h.controller.retryReading(3);
  assert.equal(h.retryEntryCalls(), 1);
  assert.equal(h.renderState.overlay.readerRecoveryRequested, false);
  assert.equal(h.renderState.overlay.readerRecoveryView.visible, true);
  assert.equal(h.renderState.overlay.readerRecoveryView.canRetry, true);
});

test('openReplaceRecovery rejects stale or hidden replace recovery and opens quickReplace for the current generation', () => {
  const h = createPlaybackHarness();
  h.renderState.overlay.replaceRecovery = { message: '替换未确认', visible: true, canRetry: true, generation: 4 };

  h.controller.openReplaceRecovery(3);
  assert.equal(h.controller.controlVisible(), false);

  h.controller.openReplaceRecovery(4);
  assert.equal(h.controller.controlVisible(), true);
  assert.equal(readerControlHostPage(h.renderState.chrome.controlSession), 'quickReplace');

  const h2 = createPlaybackHarness();
  h2.renderState.overlay.replaceRecovery = { message: '替换未确认', visible: false, canRetry: true, generation: 4 };
  h2.controller.openReplaceRecovery(4);
  assert.equal(h2.controller.controlVisible(), false);
});

test('TTS recovery retries validate generation, visible, canRetry, and hidden controls', () => {
  const h = createPlaybackHarness();
  let configCalls = 0;
  let preferenceCalls = 0;
  (h.controller as unknown as { ttsConfigHostValue: unknown }).ttsConfigHostValue = {
    reconcilePending: async () => { configCalls += 1; },
  };
  (h.controller as unknown as { ttsPreferences: unknown }).ttsPreferences = {
    retryPending: () => { preferenceCalls += 1; },
  };

  h.renderState.overlay.ttsPreferencesRecovery = { message: '朗读设置未保存', visible: true, canRetry: true, generation: 2 };
  h.controller.retryTtsPreferences(1);
  assert.equal(preferenceCalls, 0);
  h.controller.retryTtsPreferences(2);
  assert.equal(preferenceCalls, 1);

  h.renderState.overlay.ttsPreferencesRecovery = { message: '朗读设置未保存', visible: true, canRetry: false, generation: 2 };
  h.controller.retryTtsPreferences(2);
  assert.equal(preferenceCalls, 1);
  h.renderState.overlay.ttsPreferencesRecovery = { message: '朗读设置未保存', visible: false, canRetry: true, generation: 2 };
  h.controller.retryTtsPreferences(2);
  assert.equal(preferenceCalls, 1);

  h.renderState.overlay.ttsConfigurationRecovery = { message: '朗读配置未确认', visible: true, canRetry: true, generation: 3 };
  h.controller.retryTtsConfigurationRecovery(2);
  assert.equal(configCalls, 0);

  h.controller.openControl();
  h.controller.retryTtsConfigurationRecovery(3);
  assert.equal(configCalls, 0, 'control bar visible must block recovery retry');

  h.renderState.chrome.controlSession = createReaderControlSessionState();
  h.controller.retryTtsConfigurationRecovery(3);
  assert.equal(configCalls, 1);
});

test('reconcileBookmarksRecovery validates generation, presentation, visibility, selection token, and originalBookmarks path', () => {
  const h = createPlaybackHarness();
  const base = {
    ...h.baseBookmarkRecovery(),
    bookmarks: { message: '书签未确认', visible: true, canRetry: true, generation: 5 },
  };
  h.routeState.bookmarkRecovery = base;
  h.controller.openRecovery('reader-recovery:src-1:book-1');

  h.controller.reconcileBookmarksRecovery(4, 'pres-1', false);
  assert.equal(h.routeState.callbacks.length, 0);
  h.controller.reconcileBookmarksRecovery(5, 'other-pres', false);
  assert.equal(h.routeState.callbacks.length, 0);

  h.controller.reconcileBookmarksRecovery(5, 'pres-1', false);
  assert.deepEqual(h.routeState.callbacks.at(-1), { kind: 'reconcileBookmarks', generation: 5, presentation: 'pres-1' });
  h.controller.reconcileBookmarksRecovery(5, 'pres-1', true);
  assert.deepEqual(h.routeState.callbacks.at(-1), { kind: 'continueBookmarks', generation: 5, presentation: 'pres-1' });

  // Hidden bookmarks view is not current even if the generation happens to match.
  h.routeState.bookmarkRecovery = { ...base, bookmarks: { ...base.bookmarks, visible: false } };
  h.routeState.callbacks.length = 0;
  h.controller.reconcileBookmarksRecovery(5, 'pres-1', false);
  assert.equal(h.routeState.callbacks.length, 0);

  // Original bookmark recovery notice carries its own generation.
  h.routeState.bookmarkRecovery = {
    ...h.baseBookmarkRecovery(),
    originalBookmarks: { identity: 'old-op', generation: 7, busy: false, message: '' },
  };
  h.controller.reconcileBookmarksRecovery(7, 'pres-1', false);
  assert.deepEqual(h.routeState.callbacks.at(-1), { kind: 'reconcileBookmarks', generation: 7, presentation: 'pres-1' });
  h.routeState.callbacks.length = 0;
  h.controller.reconcileBookmarksRecovery(5, 'pres-1', false);
  assert.equal(h.routeState.callbacks.length, 0);

  // A chapter selection change after the overlay opened rejects the stale action.
  h.routeState.bookmarkRecovery = base;
  h.routeState.selection = 10;
  h.routeState.callbacks.length = 0;
  h.controller.reconcileBookmarksRecovery(5, 'pres-1', false);
  assert.equal(h.routeState.callbacks.length, 0);

  // An event carrying a stale selection token is rejected even when the current selection matches the capture.
  h.routeState.selection = 9;
  h.controller.reconcileBookmarksRecovery(5, 'pres-1', false, 8);
  assert.equal(h.routeState.callbacks.length, 0);
  h.controller.reconcileBookmarksRecovery(5, 'pres-1', false, 9);
  assert.deepEqual(h.routeState.callbacks.at(-1), { kind: 'reconcileBookmarks', generation: 5, presentation: 'pres-1' });

  // Control bar visible blocks recovery reconciliation.
  h.routeState.bookmarkRecovery = base;
  h.controller.openControl();
  h.routeState.callbacks.length = 0;
  h.controller.reconcileBookmarksRecovery(5, 'pres-1', false);
  assert.equal(h.routeState.callbacks.length, 0);
});

test('reconcileOfflineRecovery validates visibility, generation, presentation, selection token, and hidden controls', () => {
  const h = createPlaybackHarness();
  h.routeState.bookmarkRecovery = {
    ...h.baseBookmarkRecovery(),
    offline: { message: '缓存未确认', visible: true, canRetry: true, generation: 6 },
  };
  h.controller.openRecovery('reader-recovery:src-1:book-1');

  h.controller.reconcileOfflineRecovery(5, 'pres-1', false);
  assert.equal(h.routeState.callbacks.length, 0);
  h.controller.reconcileOfflineRecovery(6, 'other-pres', false);
  assert.equal(h.routeState.callbacks.length, 0);
  h.controller.reconcileOfflineRecovery(6, 'pres-1', false);
  assert.deepEqual(h.routeState.callbacks.at(-1), { kind: 'reconcileOffline', generation: 6, presentation: 'pres-1' });
  h.controller.reconcileOfflineRecovery(6, 'pres-1', true);
  assert.deepEqual(h.routeState.callbacks.at(-1), { kind: 'continueOffline', generation: 6, presentation: 'pres-1' });

  h.routeState.bookmarkRecovery = {
    ...h.baseBookmarkRecovery(),
    offline: { message: '缓存未确认', visible: false, canRetry: true, generation: 6 },
  };
  h.routeState.callbacks.length = 0;
  h.controller.reconcileOfflineRecovery(6, 'pres-1', false);
  assert.equal(h.routeState.callbacks.length, 0);

  h.routeState.bookmarkRecovery = {
    ...h.baseBookmarkRecovery(),
    offline: { message: '缓存未确认', visible: true, canRetry: true, generation: 6 },
  };

  // A chapter selection change after the overlay opened rejects the stale action.
  h.routeState.selection = 4;
  h.controller.reconcileOfflineRecovery(6, 'pres-1', false);
  assert.equal(h.routeState.callbacks.length, 0);

  // An event carrying a stale selection token is rejected even when the current selection matches the capture.
  h.routeState.selection = 3;
  h.controller.reconcileOfflineRecovery(6, 'pres-1', false, 2);
  assert.equal(h.routeState.callbacks.length, 0);
  h.controller.reconcileOfflineRecovery(6, 'pres-1', false, 3);
  assert.deepEqual(h.routeState.callbacks.at(-1), { kind: 'reconcileOffline', generation: 6, presentation: 'pres-1' });

  h.controller.openControl();
  h.routeState.callbacks.length = 0;
  h.controller.reconcileOfflineRecovery(6, 'pres-1', false);
  assert.equal(h.routeState.callbacks.length, 0);
});

test('controlTiming.layerDurationMs uses READER_CONTROL_LAYER_SWITCH_MS (220ms) and reduced fade 120ms', () => {
  const h = createPlaybackHarness();
  h.routeState.reduceMotion = false;
  assert.equal(h.controller.controlTiming().layerDurationMs, 220);
  h.routeState.reduceMotion = true;
  assert.equal(h.controller.controlTiming().layerDurationMs, 120);
});

// ---- SourceSwitchHost rollbackAlreadyFinalized ----

test('SourceSwitchHost.rollbackAlreadyFinalized surfaces the finalized rollback failure to the user', () => {
  const host = new SourceSwitchHost({} as never) as unknown as {
    snapshot: Record<string, unknown>;
    rollbackAlreadyFinalized(transactionId: string, generation: number, keepSwitching?: boolean): void;
  };
  const switchingState = { kind: 'switching', targetSourceId: 'target-src' };
  host.snapshot = {
    scopeId: 1,
    visible: true,
    state: switchingState,
    failureMessage: '',
    rollbackInFlight: false,
    pending: { transactionId: 'tx-1' },
  };

  host.rollbackAlreadyFinalized('tx-1', 9, false);
  assert.equal(host.snapshot.pending, undefined);
  assert.deepEqual(host.snapshot.write, {
    generation: 9,
    action: 'rollback',
    confirmation: 'undispatched',
    transactionId: 'tx-1',
  });
  assert.deepEqual(host.snapshot.state, {
    kind: 'discoveryError',
    message: '阅读位置已经确认，换源不能再撤销，当前阅读已保留',
  });
  assert.equal(host.snapshot.failureMessage, '阅读位置已经确认，换源不能再撤销，当前阅读已保留');

  // Internal keepSwitching path keeps the switching state and does not raise a failure notice.
  host.snapshot = {
    scopeId: 1,
    visible: true,
    state: switchingState,
    failureMessage: '',
    rollbackInFlight: false,
    pending: { transactionId: 'tx-2' },
  };
  host.rollbackAlreadyFinalized('tx-2', 10, true);
  assert.equal(host.snapshot.pending, undefined);
  assert.deepEqual(host.snapshot.state, switchingState);
  assert.equal(host.snapshot.failureMessage, '');
  assert.deepEqual(host.snapshot.write, {
    generation: 10,
    action: 'rollback',
    confirmation: 'undispatched',
    transactionId: 'tx-2',
  });
});

// ---- Viewport controller: anchor sampler, appearance retry, smart gesture ----

test('ReaderViewportAndPrefsController samples the continuous anchor on visibleScalar and exposes sampler binding', () => {
  const h = createViewportHarness();
  let samples = 0;
  h.controller.bindContinuousAnchorSampler(() => { samples += 1; });
  assert.equal((h.controller as unknown as { visibleScalar(): number }).visibleScalar(), 42);
  assert.equal(samples, 1);

  h.renderState.continuousActive = () => false;
  assert.equal((h.controller as unknown as { visibleScalar(): number }).visibleScalar(), 7);
  assert.equal(samples, 1, 'paged mode must not sample continuous anchor');

  h.controller.sampleContinuousAnchor();
  assert.equal(samples, 2);
  h.controller.bindContinuousAnchorSampler(undefined);
  h.controller.sampleContinuousAnchor();
  assert.equal(samples, 2);
});

test('ReaderViewportAndPrefsController.retryAppearanceSaveRecovery validates generation, visible, and canRetry', async () => {
  const h = createViewportHarness();
  const saved: number[] = [];
  globalThis['__w6AppearanceRetries'] = saved;
  globalThis['__w6AppearanceRevision'] = 3;
  h.overlay.appearanceSaveRecovery = { message: '外观未保存', visible: true, canRetry: true, generation: 4 };

  h.controller.retryAppearanceSaveRecovery(3);
  assert.deepEqual(saved, []);
  h.overlay.appearanceSaveRecovery = { message: '外观未保存', visible: true, canRetry: false, generation: 4 };
  h.controller.retryAppearanceSaveRecovery(4);
  assert.deepEqual(saved, []);
  h.overlay.appearanceSaveRecovery = { message: '外观未保存', visible: false, canRetry: true, generation: 4 };
  h.controller.retryAppearanceSaveRecovery(4);
  assert.deepEqual(saved, []);

  h.overlay.appearanceSaveRecovery = { message: '外观未保存', visible: true, canRetry: true, generation: 4 };
  h.controller.retryAppearanceSaveRecovery(4);
  assert.deepEqual(saved, [3]);
});

test('smart gesture dialogOpen ignores business-visible recovery view and follows explicit recovery request/temporary layer', () => {
  const h = createViewportHarness();
  const inputs = globalThis['__w6SmartGestureInputs'] as Array<{ input: { dialogOpen: boolean } }>;
  inputs.length = 0;
  const decide = (h.controller as unknown as { smartGestureDecision(gesture: unknown): unknown }).smartGestureDecision.bind(h.controller);

  h.overlay.readerRecoveryView = { message: '失败', visible: true, canRetry: true, generation: 1 };
  h.overlay.readerRecoveryRequested = false;
  h.chrome.controlTemporaryLayerPresented = '';
  decide({ kind: 'doubleTap' });
  assert.equal(inputs.at(-1)?.input.dialogOpen, false);

  h.overlay.readerRecoveryRequested = true;
  decide({ kind: 'doubleTap' });
  assert.equal(inputs.at(-1)?.input.dialogOpen, true);

  h.overlay.readerRecoveryRequested = false;
  h.chrome.controlTemporaryLayerPresented = 'modal';
  decide({ kind: 'doubleTap' });
  assert.equal(inputs.at(-1)?.input.dialogOpen, true);
});

// ---- Reverse pre-pagination ----

test('reverse pagination admits adjacent prepended pages into the same draft and rejects non-adjacent ones', () => {
  const key: ReadingPaginationKey = {
    sourceId: 'local', bookId: 'book', chapterIndex: 3, layoutSignature: 'layout', contentVersion: 'v1',
  };
  const owner = new ReaderPhysicalPaginationOwner<number>();
  const receipt = (startScalar: number, endScalar: number): ReaderPhysicalPageReceipt => ({
    startScalar, endScalar, paginationKey: undefined, paginationObservation: undefined,
  });
  const first = owner.observe(receipt(1003, 1100), {
    key, requestedAnchor: 1000, chapterStartRequest: undefined, draft: owner.draft,
    previousChapterMeasurement: true, lastVisibleScalar: 1099, contentScalarLength: 5000, partialDocument: false,
  });
  assert.equal(first.completed, false);
  assert.ok(first.draft !== undefined);
  assert.equal(first.draft?.matches(key), true);
  owner.draft = first.draft;

  const second = owner.observe(receipt(903, 1000), {
    key, requestedAnchor: 900, chapterStartRequest: undefined, draft: owner.draft,
    previousChapterMeasurement: true, lastVisibleScalar: 999, contentScalarLength: 5000, partialDocument: false,
  });
  assert.ok(second.draft !== undefined);
  assert.deepEqual(second.draft?.pageStartScalars(), [903, 1003]);
  assert.deepEqual(second.draft?.observationForPageStart(903),
    { requestScalar: 900, startScalar: 903, endScalarExclusive: 1000 });
  owner.draft = second.draft;

  // Non-adjacent reverse observation must be rejected rather than silently reset.
  assert.throws(() => owner.observe(receipt(803, 899), {
    key, requestedAnchor: 800, chapterStartRequest: undefined, draft: owner.draft,
    previousChapterMeasurement: true, lastVisibleScalar: 898, contentScalarLength: 5000, partialDocument: false,
  }), /PAGINATION_PREVIOUS_PAGE_NOT_ADJACENT/);

  const prefix = new ReadingPaginationPrefix(key, {
    requestScalar: 1000, startScalar: 1003, endScalarExclusive: 1100,
  });
  assert.equal(prefix.admit({ requestScalar: 900, startScalar: 903, endScalarExclusive: 1000 }), true);
  assert.equal(prefix.admit({ requestScalar: 800, startScalar: 803, endScalarExclusive: 899 }), false);
  assert.deepEqual(prefix.pageStartScalars(), [903, 1003]);
});

// ---- Static wiring guardrails (UI/host files not loadable in this host test) ----

test('ReaderReadingSurfaceHost mounts recovery overlay only for explicit request and validates every recovery callback', () => {
  const host = source('features/reading/ui/ReaderReadingSurfaceHost.ets');
  const condition = sliceBetween(host, 'if (!this.sourceSwitchVisible', 'ReaderRecoveryOverlay({');
  assert.match(condition, /!readerControlHostVisible\(this\.chrome\.controlSession\)/);
  assert.match(condition, /this\.overlayState\.readerRecoveryRequested/);
  for (const forbidden of [
    'readerSettingsRecovery.visible', 'appearanceSaveRecovery.visible', 'ttsPreferencesRecovery.visible',
    'ttsConfigurationRecovery.visible', 'replaceRecovery.visible', 'recoveryRequestCurrent()',
  ]) {
    assert.equal(condition.includes(forbidden), false, `recovery overlay condition must not auto-mount ${forbidden}`);
  }

  const focusHelper = sliceBetween(host, 'private switchSourceFocusId(): string | undefined', 'private showSourceSwitchPreparation');
  assert.match(focusHelper, /this\.sourceId !== 'local'/);
  assert.match(focusHelper, /sourceSwitchTriggerFocusId\(this\.sourceId, this\.bookId, 'reader-recovery'\)/);

  const loading = sliceBetween(host, 'ReaderChapterLoadingState({', '}).zIndex(6);');
  assert.match(loading, /switchSourceFocusId: this\.sourceId !== 'local'/);
  assert.match(loading, /sourceSwitchTriggerFocusId\(this\.sourceId, this\.bookId, 'reader-loading'\)/);

  const progress = sliceBetween(host, 'SourceSwitchProgress({', '}).zIndex(6);');
  assert.match(progress, /focusId: this\.switchSourceFocusId\(\) \?\? ''/);
  assert.match(progress, /sourceSwitchTriggerFocusId\(this\.sourceId, this\.bookId, 'reader-recovery'\) \+ ':switch'/);
  assert.match(progress, /onBack: \(\): void => \{/);
  assert.match(progress, /this\.actors!\.playback\.readerInputIsCurrent\(\)/);
  assert.match(progress, /this\.actors!\.chapterSession\.requestExit\(\)/);

  const failure = sliceBetween(host, 'ReaderReadingFailureSurface({', '}).zIndex(6);');
  assert.match(failure, /selectionToken: this\.view!\.chapterSelectionToken\(\)/);
  assert.match(failure, /switchSourceFocusId: this\.switchSourceFocusId\(\)/);
  assert.match(failure, /onRetryRecovery: \(generation: number\): void => this\.actors!\.playback\.retryReading\(generation\)/);
  assert.match(failure, /onSwitchSource: \(\): void => this\.view!\.onSwitchSource\(this\.switchSourceFocusId\(\)\)/);

  const overlay = sliceBetween(host, 'ReaderRecoveryOverlay({', '}).zIndex(12)');
  assert.match(overlay, /selectionToken: \(\): number => this\.view!\.chapterSelectionToken\(\),/);
  assert.match(overlay, /onBookmarkAction: \(id: string, continuing: boolean, generation\?: number, selectionToken\?: number\)/);
  assert.match(overlay, /if \(id !== this\.bookmarkRecovery\.presentationId\) return;/);
  assert.match(overlay, /generation \?\? this\.bookmarkRecovery\.originalBookmarks\?\.generation \?\? this\.bookmarkRecovery\.bookmarks\.generation/);
  assert.match(overlay, /onOfflineAction: \(id: string, gen: number, pres: string, continuing: boolean, selectionToken\?: number\)/);
  assert.match(overlay, /reconcileBookmarksRecovery\([\s\S]*?id, continuing, selectionToken\)/);
  assert.match(overlay, /reconcileOfflineRecovery\(gen, pres, continuing, selectionToken\)/);
  assert.match(overlay, /const notice = this\.overlayState\.readerRecoveryView;/);
  assert.match(overlay, /if \(notice\.visible && generation === notice\.generation\) this\.actors!\.playback\.retryReading\(generation\)/);
  assert.match(overlay, /if \(generation !== notice\.generation \|\| !notice\.visible\) return;/);
  assert.match(overlay, /onAppearanceNoticeAction: \(gen: number\): void => \{/);
  assert.match(overlay, /if \(!notice\.visible \|\| gen !== notice\.generation\) return;/);
  assert.match(overlay, /onTtsConfigurationNoticeAction: \(generation: number\): void =>/);
  assert.match(overlay, /this\.actors!\.playback\.retryTtsConfigurationRecovery\(generation\)/);

  const continuous = sliceBetween(host, 'onScrollerReady: (scroller: Scroller | undefined, mountToken?: object)', 'layout: this.actors!.viewport.layoutSnapshot()');
  assert.match(continuous, /onAnchorSamplerReady: \(sample: \(\(\) => void\) \| undefined,\s*mountToken\?: object\): void => \{/);
  assert.match(continuous, /this\.actors!\.viewport\.bindContinuousAnchorSampler\(sample,\s*mountToken\)/);
});

test('loading/progress focus ids and recovery overlay callbacks are wired with generation guards', () => {
  const loading = source('features/reading/ui/ReaderChapterLoadingState.ets');
  assert.match(loading, /@Prop switchSourceFocusId: string = '';/);
  assert.match(loading, /\.id\(this\.switchSourceFocusId\.length > 0 \? this\.switchSourceFocusId : undefined\)/);

  const progress = source('features/source/ui/SourceSwitchProgress.ets');
  assert.match(progress, /\.id\(key === 'switch' && this\.focusId\.length > 0 \? `\$\{this\.focusId\}:switch` : undefined\)/);
  assert.match(progress, /onBack: \(\(\) => void\) \| undefined = undefined;/);
  assert.match(progress, /else this\.onBack\?\.\(\);/);

  const overlay = source('features/reading/ui/ReaderRecoveryOverlay.ets');
  assert.match(overlay, /selectionToken: \(\) => number = \(\): number => 0;/);
  assert.match(overlay, /aboutToAppear\(\): void \{\s*this\.presentedSelectionToken = this\.selectionToken\(\);\s*\}/);
  assert.match(overlay, /onBookmarkAction: \(identity: string, continuing: boolean, generation\?: number, selectionToken\?: number\) => void/);
  assert.match(overlay, /onOfflineAction: \(identity: string, generation: number, presentation: string, continuing: boolean,\s*selectionToken\?: number\) => void/);
  assert.match(overlay, /onReconcileBookmarks: \(generation: number\): void => \{/);
  assert.match(overlay, /if \(this\.inputCurrent\(\) && this\.bookmarkCurrent\(identity\)\) \{\s*this\.onBookmarkAction\(identity, false, generation, this\.presentedSelectionToken\);/);
  assert.match(overlay, /if \(this\.inputCurrent\(\) && this\.bookmarkCurrent\(identity\)\) \{\s*this\.onBookmarkAction\(identity, true, generation, this\.presentedSelectionToken\);/);
  assert.match(overlay, /if \(this\.inputCurrent\(\) && this\.offlineCurrent\(identity\)\) \{\s*this\.onOfflineAction\(identity, generation, presentation, false, this\.presentedSelectionToken\);/);
  assert.match(overlay, /if \(this\.inputCurrent\(\) && this\.offlineCurrent\(identity\)\) \{\s*this\.onOfflineAction\(identity, generation, presentation, true, this\.presentedSelectionToken\);/);
  assert.match(overlay, /onReconcile: \(\): void => \{ if \(this\.inputCurrent\(\)\) this\.onAppearanceNoticeAction\(generation\); \}/);
});

test('ReaderControlDirectoryHost derives inBookshelf, exposes originalBookmarks recovery, and compares inBookshelf', () => {
  const directory = source('features/reading/ui/ReaderControlDirectoryHost.ets');
  assert.match(directory, /interface ReaderControlShelfRoute \{\s*readonly inBookshelf\?: \(\) => boolean;\s*\}/);
  assert.equal(directory.includes(' as {'), false);
  assert.match(directory, /\(route as ReaderControlShelfRoute\)\.inBookshelf\?\.\(\) \?\? false/);
  assert.match(directory, /bookmarkRecovery\.offline\.visible \|\|\s*bookmarkRecovery\.originalBookmarks !== undefined/);
  assert.match(directory, /first\.inBookshelf === second\.inBookshelf/);
});

test('more menu two-layer wiring restores group/downloads/shelf/downloadChapter actions', () => {
  const topBar = source('features/reading/ui/ReaderControlTopBar.ets');
  for (const action of ['info', 'group', 'refresh', 'downloadChapter', 'download', 'downloads', 'shelf', 'recovery']) {
    assert.match(topBar, new RegExp(`action === '${action}'`), `missing more action ${action}`);
  }
  assert.match(topBar, /'编辑书籍分组'/);
  assert.match(topBar, /'下载管理'/);
  assert.match(topBar, /'加入书架'/);
  assert.match(topBar, /'移出书架'/);
  assert.match(topBar, /'下载本章'/);
  assert.match(topBar, /doc\.inBookshelf === true/);
  assert.match(topBar, /!this\.isLocalBook\(\) && doc\.download\.chapterEnabled && doc\.chapterIndex >= 0/);
  assert.match(topBar, /kind: 'openGroup', focusId/);
  assert.match(topBar, /kind: 'downloadChapter', chapterIndex/);
  assert.match(topBar, /kind: 'openDownloads'/);
  assert.match(topBar, /kind: 'toggleShelf'/);
  assert.match(topBar, /private queueMoreAction\(action: \(\) => void\): void \{/);

  const experience = source('features/reading/ui/LocalReadingExperience.ets');
  const dispatch = sliceBetween(experience, 'private dispatchControlIntent(intent: ReaderControlIntent)', 'private onSharedAppearanceChanged');
  assert.match(dispatch, /case 'openBookInfo':\s*this\.onOpenBookInfo\(\);/);
  assert.match(dispatch, /case 'downloadBook':\s*this\.onDownloadBook\(\);/);
  assert.match(dispatch, /case 'downloadChapter':\s*this\.onDownloadChapter\(intent\.chapterIndex\);/);
  assert.match(dispatch, /case 'openDownloads':\s*this\.onOpenDownloads\(\);/);
  assert.match(dispatch, /case 'toggleShelf':\s*this\.onToggleShelf\(\);/);
  assert.match(dispatch, /case 'openGroup':\s*this\.onOpenGroup\(intent\.focusId\);/);
});

test('LocalReadingExperience wires source-switch failure collapse, inBookshelf route, anchor sampler, and selection token', () => {
  const experience = source('features/reading/ui/LocalReadingExperience.ets');
  assert.match(experience, /@Prop @Watch\('onSourceSwitchFailureChanged'\) sourceSwitchFailureMessage: string = '';/);
  const watcher = sliceBetween(experience, 'private onSourceSwitchFailureChanged(): void {', 'private sourceSwitchCompletionVisibleChanged');
  assert.match(watcher, /const enteredFailure = next\.length > 0 && this\.lastSourceSwitchFailureMessage\.length === 0;/);
  assert.match(watcher, /this\.lastSourceSwitchFailureMessage = next;/);
  assert.match(watcher, /if \(enteredFailure && this\.playbackAndControl\.controlVisible\(\)\) this\.playbackAndControl\.hideControl\(\);/);
  assert.match(experience, /interface ReadingExperienceRoute extends ReadingSessionRoute \{\s*readonly inBookshelf: \(\) => boolean;\s*\}/);
  assert.equal(experience.includes('ReadingSessionRoute & {'), false);
  assert.match(experience, /private readonly route: ReadingExperienceRoute = \{/);
  assert.match(experience, /inBookshelf: \(\): boolean => this\.inBookshelf,/);
  assert.match(experience, /sampleContinuousAnchor: \(\): void => this\.viewportAndPrefs\.sampleContinuousAnchor\(\),/);
  assert.match(experience, /chapterSelectionToken: \(\): number => this\.chapterSelectionToken,/);
});

test('ReaderShell passes onRetryCatalog to directory and forwards onOpenDownloads to MangaReadingSurface', () => {
  const shell = source('features/reading/ui/ReaderShell.ets');
  assert.match(shell, /onRetryCatalog: \(\) => void = \(\): void => \{\};/);
  const directory = sliceBetween(shell, 'ReaderDirectoryDestination({', '});');
  assert.match(directory, /onRetryCatalog: this\.onRetryCatalog,/);
  const manga = sliceBetween(shell, 'MangaReadingSurface({', 'onToggleShelf:');
  assert.match(manga, /onOpenDownloads: \(\): void => \{ if \(this\.acceptsMangaInput\(_identity\)\) this\.onOpenDownloads\(\); \},/);
  const scene = source('app/composition/RetainedReaderScene.ets');
  assert.match(scene, /@State private catalogRetryRequest: number = 0;/);
  const retryCatalog = sliceBetween(scene, 'onRetryCatalog: (): void => {', '},');
  assert.match(retryCatalog, /this\.ports\?\.directory\.loadDirectory\(\);/);
  assert.match(retryCatalog, /this\.catalogRetryRequest \+= 1;/);
  assert.match(scene, /catalogRetryRequest: this\.catalogRetryRequest,/);
  assert.match(shell, /@Prop catalogRetryRequest: number = 0;/);
  const experience = sliceBetween(shell, 'ReadingExperience({', 'inBookshelf: this.inBookshelf');
  assert.match(experience, /catalogRetryRequest: this\.catalogRetryRequest,/);
  const local = source('features/reading/ui/LocalReadingExperience.ets');
  assert.match(local, /@Prop @Watch\('onCatalogRetryRequested'\) catalogRetryRequest: number = 0;/);
  const watcher = sliceBetween(local, 'private onCatalogRetryRequested(): void {', 'private reprojectVisibleChapter');
  assert.match(watcher, /if \(!this\.isReaderIdentityCurrent\(\)\) return;/);
  assert.match(watcher, /this\.chapterSession\.scheduleCatalog\(\);/);
});

test('viewport/session controller wiring covers anchor sampler, appearance generation, and gesture dialogOpen', () => {
  const viewport = source('features/reading/ui/ReaderViewportAndPrefsController.ets');
  assert.match(viewport, /private continuousAnchorSampler: \(\(\) => void\) \| undefined = undefined;/);
  assert.match(viewport, /bindContinuousAnchorSampler\(sample: \(\(\) => void\) \| undefined,\s*mountToken\?: object\): void \{/);
  assert.match(viewport, /sampleContinuousAnchor\(\): void \{/);
  const visibleScalar = sliceBetween(viewport, 'private visibleScalar(): number {', 'applyDeferredWindowSettings');
  assert.match(visibleScalar, /if \(render\.continuousActive\(\)\) \{\s*this\.sampleContinuousAnchor\(\);/);
  const pageTurnStyle = sliceBetween(viewport, 'changeReaderPageTurnStyle(', 'private ');
  assert.ok(pageTurnStyle.includes('this.sampleContinuousAnchor();'));
  assert.match(viewport, /if \(!view\.visible \|\| !view\.canRetry \|\| generation !== view\.generation\) return;/);
  const gesture = sliceBetween(viewport, 'dialogOpen:', 'selectionActive:');
  assert.equal(gesture.includes('readerRecoveryView.visible'), false);
  assert.match(gesture, /renderState\.overlay\.readerRecoveryRequested/);

  const session = source('features/reading/ui/ReaderChapterSessionController.ets');
  assert.match(session, /readonly sampleContinuousAnchor\?: \(\) => void;/);
  assert.match(session, /this\.effects\.sampleContinuousAnchor\?\.\(\);\s*return published\.continuousVisibleScalar;/);
});

test('ReadingSurface only mounts the highlight canvas when tts or auto-page highlight is active', () => {
  const surface = source('features/reading/ui/ReadingSurface.ets');
  const method = sliceBetween(surface, 'private usesHighlightCanvas(): boolean {', 'private onHighlightContentChanged');
  assert.match(method, /return this\.ttsHighlightStart !== undefined \|\| this\.autoPageHighlightStart !== undefined;/);
  assert.equal(method.includes('staticSnapshotId'), false);
  assert.equal(method.includes('snapshotSynchronousImages'), false);
  assert.match(surface, /@Prop @Watch\('onHighlightContentChanged'\) ttsHighlightStart: number \| undefined = undefined;/);
  assert.match(surface, /@Prop @Watch\('onHighlightContentChanged'\) autoPageHighlightStart: number \| undefined = undefined;/);
  const changed = sliceBetween(surface, 'private onHighlightContentChanged(): void {', 'private enqueueHighlightMeasurement');
  assert.match(changed, /this\.highlightCanvasReady = false;/);
  assert.match(changed, /this\.highlightMeasurements = \[\];/);
  assert.match(changed, /this\.highlightRects\.clear\(\);/);
  assert.match(changed, /if \(this\.highlightPublished\.length > 0\) \{/);
  assert.match(changed, /this\.onDynamicHighlights\(this\.highlightTextureIdentity, \[\]\);/);
});

test('ReaderPaginationController wires reverse observation into the draft and scales measurement line height', () => {
  const pagination = source('features/reading/ui/ReaderPaginationController.ets');
  const lineHeight = sliceBetween(pagination, 'private measurementLineHeight(): number {', 'private consumeMeasuredImage');
  assert.match(lineHeight, /systemFontScale/);
  assert.match(lineHeight, /return appearance\.fontSize \* appearance\.lineHeightMultiplier \* fontScale;/);
  const previous = sliceBetween(pagination, 'private completePreviousChapterPreparation(', 'private buildPhysicalPageFromOwner');
  assert.match(previous, /const sameAsPublishedChapter = this\.published\.currentChapter\?\.chapterIndex === chapter\.chapterIndex &&/);
  assert.match(previous, /const admission: ReaderPhysicalPageAdmissionResult = page\.endScalar <= page\.startScalar \?/);
  assert.match(previous, /\{ draft: undefined, completed: true \} :/);
  assert.match(previous, /this\.physicalPagination\.observe\(page, \{/);
  assert.match(previous, /draft: sameAsPublishedChapter \? this\.physicalPagination\.draft : undefined,/);
  assert.match(previous, /previousChapterMeasurement: true/);
  assert.match(previous, /if \(sameAsPublishedChapter \|\| !pending\.prepareOnly\) \{\s*this\.physicalPagination\.draft = admission\.draft;/);
  assert.match(previous, /admission\.draft,/);
});
