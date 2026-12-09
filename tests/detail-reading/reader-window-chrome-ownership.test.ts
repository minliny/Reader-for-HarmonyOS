import assert from 'node:assert/strict';
import test from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  copyReaderSettingsSnapshot,
  createDefaultReaderSettingsSnapshot,
} from '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts';
import {
  createDefaultReaderAppearanceSnapshot,
} from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import { createReadingPaginationLayoutSignature } from '../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts';
import { createDefaultReaderWindowMetrics } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import { readerThemeDefinition } from '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';

const arkUiKitStub = `
export const KeyboardAvoidMode = { OFFSET: 0, RESIZE: 1, NONE: 4 };
export const display = {
  FoldStatus: {
    FOLD_STATUS_UNKNOWN: 0,
    FOLD_STATUS_EXPANDED: 1,
    FOLD_STATUS_FOLDED: 2,
    FOLD_STATUS_HALF_FOLDED: 3,
    FOLD_STATUS_EXPANDED_WITH_SECOND_EXPANDED: 4,
  },
  CornerType: { TOP_LEFT: 0, TOP_RIGHT: 1 },
  isFoldable() { return false; },
  getDefaultDisplaySync() {
    return { id: 0, width: 1080, height: 2400, rotation: 0, densityPixels: 3, scaledDensity: 3 };
  },
  getDisplayByIdSync() { return this.getDefaultDisplaySync(); },
  on() {},
  off() {},
};
export const window = {
  Orientation: { UNSPECIFIED: 0, PORTRAIT: 1, LANDSCAPE: 2, AUTO_ROTATION_UNSPECIFIED: 3 },
  AvoidAreaType: { TYPE_SYSTEM: 0, TYPE_CUTOUT: 1, TYPE_SYSTEM_GESTURE: 2, TYPE_KEYBOARD: 3, TYPE_NAVIGATION_INDICATOR: 4 },
  WindowStatusType: { UNDEFINED: 0, FULL_SCREEN: 1, MAXIMIZE: 2, MINIMIZE: 3, FLOATING: 4, SPLIT_SCREEN: 5 },
};
`;

const basicServicesStub = `
export const deviceInfo = { deviceType: 'phone' };
export const batteryInfo = { batterySOC: 85 };
`;

let currentSettingsSnapshot = createDefaultReaderSettingsSnapshot();
let deferredSettingsResolver: ((snap: ReturnType<typeof createDefaultReaderSettingsSnapshot>) => void) | undefined;
let appearanceLoadResult = createDefaultReaderAppearanceSnapshot();
let deferredAppearanceResolver: ((snap: typeof appearanceLoadResult) => void) | undefined;
let settingsUpdateCount = 0;

function makeDeferredSettingsStore() {
  return {
    current() { return currentSettingsSnapshot; },
    async load() {
      if (deferredSettingsResolver !== undefined) {
        throw new Error('unexpected parallel settings load');
      }
      return new Promise(resolve => {
        deferredSettingsResolver = resolve;
      });
    },
    async update(next: ReturnType<typeof createDefaultReaderSettingsSnapshot>) {
      settingsUpdateCount += 1;
      currentSettingsSnapshot = copyReaderSettingsSnapshot(next);
      return currentSettingsSnapshot;
    },
    async retryAccepted() {
      return currentSettingsSnapshot;
    },
    saveState() {
      return { unconfirmed: false, canRetry: false, saving: false, retrying: false };
    },
    subscribeSaveState() {
      return () => {};
    },
  };
}

function makeDeferredAppearanceStore() {
  return {
    current() { return appearanceLoadResult; },
    currentRevision() { return 1; },
    async load() {
      if (deferredAppearanceResolver !== undefined) {
        return new Promise(resolve => {
          const prev = deferredAppearanceResolver;
          deferredAppearanceResolver = value => { prev?.(value); resolve(value); };
        });
      }
      return new Promise(resolve => {
        deferredAppearanceResolver = resolve;
      });
    },
    async prepareThemeChange() {},
    async registerCustomFont() { return true; },
    async selectReaderTheme(theme: typeof appearanceLoadResult.activeTheme) {
      appearanceLoadResult = { ...appearanceLoadResult, activeTheme: theme };
      return { revision: 2, saved: Promise.resolve() };
    },
    async selectReaderDefaultTheme(theme: typeof appearanceLoadResult.activeTheme) {
      appearanceLoadResult = { ...appearanceLoadResult, activeTheme: theme };
      return { revision: 2, saved: Promise.resolve() };
    },
    async update(change: (cur: typeof appearanceLoadResult) => typeof appearanceLoadResult) {
      appearanceLoadResult = change(appearanceLoadResult);
      return { revision: 2, saved: Promise.resolve() };
    },
    async retrySave() {},
    saveState() {
      return { unconfirmed: false, canRetry: false, saving: false, retrying: false };
    },
    subscribeSaveState() {
      return () => {};
    },
  };
}

globalThis['__readerTestDeps'] = {
  makeSettingsGateway: () => makeDeferredSettingsStore(),
  makeAppearanceGateway: () => makeDeferredAppearanceStore(),
  layoutSig: createReadingPaginationLayoutSignature,
  defaultMetrics: createDefaultReaderWindowMetrics,
  themeDef: readerThemeDefinition,
};

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': arkUiKitStub,
    '@kit.BasicServicesKit': basicServicesStub,
    '../../../app/ReaderReadingSystemEventHost': `
      export class ReaderReadingSystemEventHost {
        setVolumeTurnEnabled() {}
        setVolumeKeyHandler() {}
        setVolumeTurnHandler() {}
        setScreenOffHandler() {}
        setScreenLockHandler() {}
        dispose() {}
        detach() {}
      }
    `,
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static bind() {} static destroy() {} static isPresented() { return false; } }',
    '../platform/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static bind() {} static setForeground() {} static destroy() {} }',
    '../../../app/ReaderBrightnessWriter': 'export class ReaderBrightnessWriter { reset() {} }',
    '../../../ui/foundation/ReaderFonts': 'export async function prepareReaderFontFamily() {} export function readerFontFamilyReady() { return true; }',
    '../presentation/ReaderPageChromeModel': 'export class ReaderPageChromeSnapshot {} export function setReaderTopInfoSuppressed() {}',
    '../application/ReaderAppearanceGateway': 'export class ReaderAppearanceGateway { constructor() { return globalThis.__readerTestDeps.makeAppearanceGateway(); } }',
    '../application/ReadingAppearanceAdmission': `
      export async function loadReadingAppearance(gateway, refreshSaveState, ports) {
        refreshSaveState();
        const snap = await gateway.load();
        if (!ports.current()) return;
        await ports.prepareFont(snap);
        if (!ports.current()) return;
        ports.admit(snap);
      }
      export async function commitReadingAppearance() { return undefined; }
    `,
    '../application/ReaderChineseConversionGateway': 'export class ReaderChineseConversionGateway {}',
    '../application/ReadingMeasurementPipeline': 'export function readingGestureInset(floor, gesture, nav) { return Math.max(floor, gesture, nav); }',
    '../application/ReaderSettingsGateway': 'export class ReaderSettingsGateway { constructor() { return globalThis.__readerTestDeps.makeSettingsGateway(); } }',
    '../application/ReadingPlatformBridge': 'export class HarmonySmartGestureHost { attach() {} detach() {} }',
    '../application/ReaderSmartGesturePolicy': 'export const READER_SMART_GESTURE_VIEWPORT_FRACTION = 0.25; export function readerSmartGestureAction() { return undefined; }',
    './ReaderAppearanceRenderStyle': `
      export function createNativeReadingPaginationLayoutSignature() { return 'sig-1'; }
      export function readerAppearanceSnapshotFontFamily() { return 'serif'; }
      export function readerAppearanceChromeTone(theme) { return globalThis.__readerTestDeps.themeDef(theme).scheme === 'night' ? 'light' : 'dark'; }
      export function readerAppearanceThemeStyle(theme) { const d = globalThis.__readerTestDeps.themeDef(theme); return { paperStart: d.paperStart, ink: d.ink }; }
    `,
    './ReaderLayoutGeometry': 'export class ReaderReadingLayoutSnapshot {} export function createDefaultReaderReadingLayout() { return new ReaderReadingLayoutSnapshot(); }',
    './ReaderControlState': 'export function readerControlContentLocation() { return {}; } export function readerControlHostVisible() { return false; }',
  },
});

const { ReaderWindowChromeStyle, ReaderWindowCoordinator, ReaderWindowPolicy } = await import(
  '../../entry/src/main/ets/app/ReaderWindowCoordinator.ts'
);
const { ReaderViewportAndPrefsController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderViewportAndPrefsController.ets'
);
hooks.deregister();

function makeFakeWindow() {
  const chromeWrites: Array<{ statusBarContentColor?: string; statusBarColor?: string }> = [];
  const barWrites: Array<{ bar: string; enable: boolean }> = [];
  const uiContext = {
    getKeyboardAvoidMode: () => 0,
    setKeyboardAvoidMode: () => {},
    getFont: () => ({}),
    px2vp: (v: number) => v / 3,
    fp2px: (v: number) => v * 3,
    getMeasureUtils: () => ({ measureText: () => 20, measureTextSize: () => ({ width: 20, height: 14 }) }),
  };
  const win = {
    chromeWrites,
    barWrites,
    getWindowProperties: () => ({
      id: 1,
      displayId: 0,
      isKeepScreenOn: false,
      windowRect: { left: 0, top: 0, width: 1080, height: 2400 },
      globalDisplayRect: { left: 0, top: 0, width: 1080, height: 2400 },
    }),
    getWindowAvoidArea: (type: number) => {
      const zero = { left: 0, top: 0, width: 0, height: 0 };
      if (type === 0) return { leftRect: zero, topRect: { left: 0, top: 0, width: 1080, height: 117 }, rightRect: zero, bottomRect: zero };
      return { leftRect: zero, topRect: zero, rightRect: zero, bottomRect: zero };
    },
    getWindowStatus: () => 1,
    getPreferredOrientation: () => 0,
    getUIContext: () => uiContext,
    async setWindowLayoutFullScreen() {},
    async setWindowSystemBarEnable() {},
    async setPreferredOrientation() {},
    async setWindowKeepScreenOn() {},
    async setSpecificSystemBarEnabled(bar: string, enable: boolean) {
      barWrites.push({ bar, enable });
    },
    async setWindowSystemBarProperties(props: { statusBarContentColor?: string; statusBarColor?: string }) {
      chromeWrites.push(props);
    },
    getWindowSystemBarProperties: () => chromeWrites[chromeWrites.length - 1] ?? {},
    on() {},
    off() {},
  };
  return win;
}

function makeControllerContext(flags: {
  mounted: boolean;
  identityCurrent: boolean;
  windowChromeActive: boolean;
  appForeground: boolean;
  hideStatusBar?: boolean;
}) {
  const layout = { viewportWidth: 360, viewportHeight: 800, isExpanded: () => false };
  const state = {
    published: { mounted: flags.mounted, exiting: false, ready: false, lifecycleGeneration: 1, preparationGeneration: 1 },
    chrome: {
      viewportWidth: 360,
      viewportHeight: 800,
      appearanceSnapshot: createDefaultReaderAppearanceSnapshot(),
      readerSettingsSnapshot: {
        ...createDefaultReaderSettingsSnapshot(),
        hideStatusBar: flags.hideStatusBar === true,
      },
      pageChromeClockText: '12:00',
      sessionControlClosing: false,
      windowControlsPresented: false,
      controlSession: { location: { level: 'hidden' } },
      readerWindowPolicyPending: false,
    },
    pageTurn: { pageTurnSettlementActive: false },
    session: { ttsState: { status: 'idle' }, ttsKeepScreenOn: false },
    overlay: {
      appearanceSaveRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
      appearanceSaveRecoveryBusy: false,
      readerSettingsRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
      readerSettingsRecoveryBusy: false,
    },
  };
  const ctx = {
    renderState: state,
    route: {
      expandedLayout: () => false,
      paneWidthHint: () => 360,
      paneHeightHint: () => 800,
      isReaderIdentityCurrent: () => flags.identityCurrent,
      windowChromeActive: () => flags.windowChromeActive,
      windowChromeOverlayActive: () => false,
      appForeground: () => flags.appForeground,
      smartGestureSettings: () => ({ enabled: false }),
      uiContext: () => ({
        getFont: () => ({}),
        px2vp: (v: number) => v / 3,
        fp2px: (v: number) => v * 3,
      }),
    },
    shared: {
      replaceRuntime: {},
      pageGeometry: { readingLayout: () => layout },
      brightnessSession: { refresh() {}, restore() {} },
    },
    controllers: {
      chapterSession: {
        mounted: () => flags.mounted,
        exiting: () => false,
        syncReadingRecordClock() {},
        handoffPendingProgress() {},
      },
      playbackAndControl: {
        isReaderPageInteractionEnabled: () => true,
        controlMotionVisible: () => false,
        scheduleTtsFollow() {},
        stopReaderTtsAudition() {},
        pauseTtsForBackground() {},
        observePrefetchActivity() {},
        resumeAutomatic() {},
        autoPageCoordinator: { pause() {} },
      },
      auxiliarySession: {
        rememberBackgroundCapsuleOrigin() {},
        finish() {},
        sessionLaunchRenderWorkBlocked: () => false,
      },
      pageTurn: {
        cancelAutomaticPageStart() {},
        backgroundBookmark() {},
        invalidate() {},
      },
      pageChromeAndContinuous: { continuousActive: () => false },
      pagination: {
        measurementCoordinator: {
          reflowWindow(ports: { windowLayout: () => unknown; applyChrome: () => void }) {
            ports.windowLayout();
            ports.applyChrome();
          },
          invalidateMeasurements() {},
        },
        invalidateMeasurements() {},
        isMeasurementBusy: () => false,
        currentChapterMaybe: () => undefined,
      },
    },
  };
  return { ctx, state };
}

function flushMicrotasks() {
  return new Promise<void>(resolve => setTimeout(resolve, 10));
}

test('inactive retained reading surface cannot reclaim chrome ownership from app or block Day/Night updates', async () => {
  const prevAppStorage = globalThis['AppStorage'];
  const storageMap = new Map<string, unknown>();
  globalThis['AppStorage'] = {
    get: (k: string) => storageMap.get(k),
    setOrCreate: (k: string, v: unknown) => { storageMap.set(k, v); },
  };
  const fakeWin = makeFakeWindow();
  try {
    await ReaderWindowCoordinator.install(fakeWin);
    await flushMicrotasks();

    const flags = { mounted: true, identityCurrent: true, windowChromeActive: true, appForeground: true };
    const { ctx, state } = makeControllerContext(flags);
    state.chrome.appearanceSnapshot = { ...createDefaultReaderAppearanceSnapshot(), activeTheme: 'night' };
    const controller = new ReaderViewportAndPrefsController(ctx);
    controller.beginWindowPolicyOwnership(1);

    // Active reader claims dark/night reader chrome.
    controller.requestReaderWindowChrome();
    await flushMicrotasks();
    assert.equal(fakeWin.chromeWrites.at(-1)?.statusBarContentColor, '#FFE4DDD0');

    // User exits back to Bookshelf: Index hands chrome back to app, then retained props become inactive.
    ReaderWindowCoordinator.requestAppChrome();
    await flushMicrotasks();
    flags.windowChromeActive = false;

    // Inactive retained callbacks must not steal chrome ownership back to 'reader'.
    controller.onWindowChromeActiveChanged();
    flags.appForeground = false;
    controller.onAppForegroundChanged();
    flags.appForeground = true;
    controller.onAppForegroundChanged();
    controller.admitAppearanceSnapshot({ ...createDefaultReaderAppearanceSnapshot(), activeTheme: 'night' });
    controller.reflowAfterWindowGeometryChange();
    await flushMicrotasks();

    // Switching App theme Night -> Day must apply Day foreground immediately because baseState stays 'app'.
    ReaderWindowCoordinator.updateAppChromeStyle(
      new ReaderWindowChromeStyle('#FFECE5D8', 'dark', '#FF1D1B18', '', true),
    );
    await flushMicrotasks();
    assert.equal(fakeWin.chromeWrites.at(-1)?.statusBarContentColor, '#FF1D1B18');

    // Re-arm reader ownership, then verify both published.exiting and setReaderChromeAllowed(false)
    // block late chrome hijacks even when ArkUI leaves @Prop windowChromeActive stale during unmount transition.
    flags.windowChromeActive = true;
    controller.requestReaderWindowChrome();
    await flushMicrotasks();
    assert.equal(fakeWin.chromeWrites.at(-1)?.statusBarContentColor, '#FFE4DDD0');

    // Case (a): exiting reader with stale windowChromeActive=true cannot reclaim chrome after requestAppChrome.
    ReaderWindowCoordinator.requestAppChrome();
    await flushMicrotasks();
    state.published.exiting = true;
    controller.requestReaderWindowChrome();
    await flushMicrotasks();
    ReaderWindowCoordinator.updateAppChromeStyle(
      new ReaderWindowChromeStyle('#FFECE5D8', 'dark', '#FF1D1B18', '', true),
    );
    await flushMicrotasks();
    assert.equal(fakeWin.chromeWrites.at(-1)?.statusBarContentColor, '#FF1D1B18');

    // Case (b): route gate setReaderChromeAllowed(false) blocks even un-exited/stale windowChromeActive=true callbacks.
    state.published.exiting = false;
    ReaderWindowCoordinator.updateAppChromeStyle(
      new ReaderWindowChromeStyle('#FF0F1110', 'light', '#FFECE8E0', '', true),
    );
    ReaderWindowCoordinator.setReaderChromeAllowed(false);
    controller.requestReaderWindowChrome();
    await flushMicrotasks();
    // Late ownerless or retained window policy (e.g. MangaReadingSurface.syncWindow / un-exited controller)
    // must also be rejected when route gate disables reader chrome.
    const barCountBeforeBlockedPolicy = fakeWin.barWrites.length;
    await ReaderWindowCoordinator.requestReaderWindowPolicy(
      new ReaderWindowPolicy('system', false, true, true, true),
    );
    await controller.applyReaderWindowPolicy({ ...createDefaultReaderSettingsSnapshot(), hideStatusBar: true }, false);
    await flushMicrotasks();
    assert.equal(fakeWin.barWrites.length, barCountBeforeBlockedPolicy);

    ReaderWindowCoordinator.updateAppChromeStyle(
      new ReaderWindowChromeStyle('#FFECE5D8', 'dark', '#FF1D1B18', '', true),
    );
    await flushMicrotasks();
    assert.equal(fakeWin.chromeWrites.at(-1)?.statusBarContentColor, '#FF1D1B18');
  } finally {
    ReaderWindowCoordinator.destroyWindow();
    if (prevAppStorage === undefined) delete globalThis['AppStorage'];
    else globalThis['AppStorage'] = prevAppStorage;
  }
});

test('concurrent ensureAppearanceLoaded and ensureSettingsLoaded do not cancel each other or drop hideStatusBar', async () => {
  const prevAppStorage = globalThis['AppStorage'];
  const storageMap = new Map<string, unknown>();
  globalThis['AppStorage'] = {
    get: (k: string) => storageMap.get(k),
    setOrCreate: (k: string, v: unknown) => { storageMap.set(k, v); },
  };
  const fakeWin = makeFakeWindow();
  deferredSettingsResolver = undefined;
  deferredAppearanceResolver = undefined;
  settingsUpdateCount = 0;
  try {
    await ReaderWindowCoordinator.install(fakeWin);
    await flushMicrotasks();

    const flags = { mounted: true, identityCurrent: true, windowChromeActive: true, appForeground: true };
    const { ctx, state } = makeControllerContext(flags);
    const controller = new ReaderViewportAndPrefsController(ctx);
    controller.beginWindowPolicyOwnership(1);

    const persistedAppearance = { ...createDefaultReaderAppearanceSnapshot(), activeTheme: 'warm' as const };
    const persistedSettings = { ...createDefaultReaderSettingsSnapshot(), hideStatusBar: true };

    const bothLoads = Promise.all([
      controller.ensureAppearanceLoaded(),
      controller.ensureSettingsLoaded(),
    ]);

    // Trigger concurrent shared appearance invalidation while settings load is still in flight.
    await flushMicrotasks();
    controller.onSharedAppearanceChanged();

    deferredAppearanceResolver?.(persistedAppearance);
    deferredSettingsResolver?.(persistedSettings);
    await bothLoads;
    await flushMicrotasks();

    assert.equal(state.chrome.appearanceSnapshot.activeTheme, 'warm');
    assert.equal(state.chrome.readerSettingsSnapshot.hideStatusBar, true);
    assert.equal(
      fakeWin.barWrites.some(entry => entry.bar === 'status' && entry.enable === false),
      true,
      'persisted hideStatusBar=true must reach setSpecificSystemBarEnabled("status", false)',
    );

    // Regression guard: an explicit user settings commit must still supersede an in-flight ensureSettingsLoaded.
    const flags2 = { mounted: true, identityCurrent: true, windowChromeActive: true, appForeground: true };
    const { ctx: ctx2, state: state2 } = makeControllerContext(flags2);
    const controller2 = new ReaderViewportAndPrefsController(ctx2);
    controller2.beginWindowPolicyOwnership(1);
    deferredSettingsResolver = undefined;

    const slowLoad = controller2.ensureSettingsLoaded();
    await flushMicrotasks();
    controller2.changeReaderSetting('hideStatusBar', false);
    await flushMicrotasks();

    // Old in-flight load resolves late with stale hideStatusBar: true; user commit (false) must win.
    deferredSettingsResolver?.({ ...createDefaultReaderSettingsSnapshot(), hideStatusBar: true });
    await slowLoad;
    await flushMicrotasks();
    assert.equal(state2.chrome.readerSettingsSnapshot.hideStatusBar, false);
    assert.equal(settingsUpdateCount, 1);
  } finally {
    deferredSettingsResolver = undefined;
    deferredAppearanceResolver = undefined;
    ReaderWindowCoordinator.destroyWindow();
    if (prevAppStorage === undefined) delete globalThis['AppStorage'];
    else globalThis['AppStorage'] = prevAppStorage;
  }
});
