import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as drainTasks } from 'node:timers/promises';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

// ---- M06: ReaderTtsPrivacyPreferences fail-closed + HarmonyTtsMediaSession dedup ----
const appStorageValues = new Map<string, unknown>();
const prevAppStorage = (globalThis as Record<string, unknown>)['AppStorage'];
const avSessionState = {
  setMetadataCalls: [] as Array<Record<string, unknown>>,
  failSetMetadataCount: 0,
};
const prefsTestControl = {
  failOpen: false,
  failGet: false,
  stored: new Map<string, unknown>(),
};

(globalThis as Record<string, unknown>)['__b2aPrefsTest'] = prefsTestControl;
(globalThis as Record<string, unknown>)['__b2aAvSession'] = avSessionState;

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static bind() {} static destroy() {} static isPresented() { return false; } }',
    '../platform/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static bind() {} static setForeground() {} static destroy() {} }',
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.deviceInfo': 'export default { distributionOSApiVersion: 0, apiAvailable: () => false };',
    '@kit.AVSessionKit': `
      export const avSession = {
        PlaybackState: {
          PLAYBACK_STATE_PREPARE: 1,
          PLAYBACK_STATE_PLAY: 2,
          PLAYBACK_STATE_PAUSE: 3,
          PLAYBACK_STATE_COMPLETED: 4,
          PLAYBACK_STATE_ERROR: 5,
          PLAYBACK_STATE_STOP: 6,
        },
        BackgroundPlayMode: { ENABLE_BACKGROUND_PLAY: 1, DISABLE_BACKGROUND_PLAY: 0 },
        async createAVSession() {
          const ctl = globalThis.__b2aAvSession;
          return {
            async activate() {},
            async deactivate() {},
            async destroy() {},
            on() {},
            off() {},
            async setAVPlaybackState() {},
            async setBackgroundPlayMode() {},
            async setSupportedPlaySpeeds() {},
            async setMediaCenterControlType() {},
            async setAVMetadata(meta) {
              ctl.setMetadataCalls.push(meta);
              if (ctl.failSetMetadataCount > 0) {
                ctl.failSetMetadataCount -= 1;
                throw new Error('AVSESSION_METADATA_FAILED');
              }
            },
          };
        },
      };
    `,
    './ReaderHostPreferences': `
      export async function openReaderHostPreferences() {
        const ctl = globalThis.__b2aPrefsTest;
        if (ctl.failOpen) throw new Error('PREFS_OPEN_FAILED');
        return {
          async get(key, fallback) {
            if (ctl.failGet) throw new Error('PREFS_GET_FAILED');
            return ctl.stored.has(key) ? ctl.stored.get(key) : fallback;
          },
          async put(key, value) { ctl.stored.set(key, value); },
          async flush() {},
        };
      }
    `,
    './ReaderThemeHost': 'export class ReaderThemeHost {}',
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
    '../../../ui/foundation/ReaderFonts': 'export async function prepareReaderFontFamily() {} export function readerFontFamilyReady() { return true; }',
    '../presentation/ReaderPageChromeModel': 'export class ReaderPageChromeSnapshot {} export function setReaderTopInfoSuppressed() {} export function releaseReaderTopInfoSuppressed() {}',
    '../application/ReaderAppearanceGateway': 'export class ReaderAppearanceGateway { subscribeSaveState() { return () => {}; } }',
    '../application/ReaderChineseConversionGateway': 'export class ReaderChineseConversionGateway {}',
    '../application/ReadingMeasurementPipeline': 'export function readingGestureInset(f, g, n) { return Math.max(f, g, n); }',
    '../application/ReaderSettingsGateway': 'export class ReaderSettingsGateway {}',
    '../application/ReadingPlatformBridge': 'export class HarmonySmartGestureHost { attach() {} detach() {} }',
    '../application/ReaderSmartGesturePolicy': 'export const READER_SMART_GESTURE_VIEWPORT_FRACTION = 0.25; export function readerSmartGestureAction() { return undefined; }',
    '../presentation/ReaderControlState': 'export function readerControlContentLocation() { return {}; } export function readerControlHostVisible() { return false; }',
    '../../../app/ReaderReadingSystemEventHost': `
      export class ReaderReadingSystemEventHost {
        setScreenOffHandler() {}
        setVolumeKeyHandler() {}
        setScreenLockHandler() {}
        dispose() {}
      }
    `,
  },
});

const { ReaderTtsPrivacyPreferences, TTS_HIDE_LOCK_SCREEN_TITLE_KEY } = await import(
  '../../entry/src/main/ets/app/ReaderTtsPrivacyPreferences.ts'
);
const { HarmonyTtsMediaSession } = await import(
  '../../entry/src/main/ets/platform/tts/HarmonyTtsMediaSession.ts'
);
const { ReaderWindowCoordinator } = await import(
  '../../entry/src/main/ets/app/ReaderWindowCoordinator.ts'
);
const { ReaderViewportAndPrefsController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderViewportAndPrefsController.ets'
);
const { createDefaultReaderSettingsSnapshot } = await import(
  '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts'
);
const { createDefaultReaderAppearanceSnapshot } = await import(
  '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts'
);
const { ReaderBrightnessWriter } = await import(
  '../../entry/src/main/ets/app/ReaderBrightnessWriter.ts'
);
const { ReaderBrightnessSession } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderBrightnessSession.ts'
);
const { readerBrightnessWindowValue } = await import(
  '../../entry/src/main/ets/common/reading/ReaderBrightnessCurve.ts'
);
hooks.deregister();

function installMockAppStorage(): void {
  appStorageValues.clear();
  (globalThis as Record<string, unknown>)['AppStorage'] = {
    get: (key: string) => appStorageValues.get(key),
    setOrCreate: (key: string, value: unknown) => { appStorageValues.set(key, value); },
  };
}

function restoreAppStorage(): void {
  if (prevAppStorage === undefined) delete (globalThis as Record<string, unknown>)['AppStorage'];
  else (globalThis as Record<string, unknown>)['AppStorage'] = prevAppStorage;
}

test('U-P0-4: ReaderViewportAndPrefsController restores window brightness on dispose() and when windowChromeActive turns false', async () => {
  installMockAppStorage();
  const brightnessWrites: number[] = [];
  let nativeBrightness = 0.35;
  const writer = new ReaderBrightnessWriter(async () => ({
    getWindowProperties: () => ({ brightness: nativeBrightness }),
    setWindowBrightness: async (value: number) => {
      nativeBrightness = value;
      brightnessWrites.push(value);
    },
  }));
  const fakeWin = {
    setWindowSystemBarProperties: async () => {},
    setWindowLayoutFullScreen: async () => {},
    setSpecificSystemBarEnabled: async () => {},
    setPreferredOrientation: async () => {},
    setWindowKeepScreenOn: async () => {},
    getWindowProperties: () => ({ id: 1, displayId: 0, isKeepScreenOn: false, brightness: nativeBrightness, windowRect: { left: 0, top: 0, width: 400, height: 800 }, globalDisplayRect: { left: 0, top: 0, width: 400, height: 800 } }),
    getWindowStatus: () => 1,
    getPreferredOrientation: () => 0,
    setWindowBrightness: async (value: number) => {
      nativeBrightness = value;
      brightnessWrites.push(value);
    },
    getWindowAvoidArea: () => ({ visible: true, topRect: { left: 0, top: 0, width: 0, height: 0 }, bottomRect: { left: 0, top: 0, width: 0, height: 0 }, leftRect: { left: 0, top: 0, width: 0, height: 0 }, rightRect: { left: 0, top: 0, width: 0, height: 0 } }),
    on: () => {},
    off: () => {},
  };
  await ReaderWindowCoordinator.install(fakeWin as never);
  try {
    let automatic = true;
    let percent = 50;
    const session = new ReaderBrightnessSession({
      writer: () => writer,
      isMounted: () => true,
      observeSystemBrightness: () => undefined,
      readAutomatic: () => automatic,
      readPercent: () => percent,
      publishAutomatic: (next: boolean) => { automatic = next; },
      publishPercent: (next: number) => { percent = next; },
      publishRevision: () => {},
      reportFailure: (_op: string, error: Error) => assert.fail(error.message),
    });
    const flags = { windowChromeActive: true, mounted: true, exiting: false, appForeground: true };
    const state = {
      published: { mounted: true, exiting: false, ready: true, lifecycleGeneration: 1, screenLocked: false },
      chrome: {
        viewportWidth: 400,
        viewportHeight: 800,
        appearanceSnapshot: createDefaultReaderAppearanceSnapshot(),
        readerSettingsSnapshot: createDefaultReaderSettingsSnapshot(),
        windowControlsPresented: false,
        sessionControlClosing: false,
        controlSession: { location: { level: 'hidden' } },
        controlTemporaryLayerPresented: '',
        readerWindowPolicyPending: false,
        chineseConversionMode: 'none',
        chineseConversionOperationId: '',
        continuousVisibleScalar: 0,
      },
      overlay: {
        launchRenderWorkBlocked: () => false,
        launchControlsBlocking: () => false,
        readerRecoveryRequested: false,
        appearanceSaveRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
        appearanceSaveRecoveryBusy: false,
        readerSettingsRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
        readerSettingsRecoveryBusy: false,
      },
      pageTurn: { pageTurnSettlementActive: false, textSelectionActive: false },
      session: { ttsState: { status: 'idle' }, ttsKeepScreenOn: false },
      continuousActive: () => false,
      pageInteractionEnabled: () => true,
      controlInputEnabled: () => true,
      showChapterLoading: () => false,
      pageTurnInputBusy: () => false,
    };
    const ctx = {
      renderState: state,
      route: {
        paneWidthHint: () => 400,
        paneHeightHint: () => 800,
        uiContext: () => ({ getFont: () => ({}), px2vp: (v: number) => v, fp2px: (v: number) => v }),
        appForeground: () => flags.appForeground,
        windowChromeActive: () => flags.windowChromeActive,
        windowChromeOverlayActive: () => false,
        isReaderIdentityCurrent: () => true,
        expandedLayout: () => false,
        smartGestureSettings: () => ({ enabled: false }),
        sourceSwitchPresentationVisible: () => false,
        sourceSwitchRollbackInFlight: () => false,
        sourceSwitchFailureMessage: () => '',
        chapterSelectionToken: () => 1,
        sourceId: () => 'local',
        bookId: () => 'book-1',
      },
      shared: {
        brightnessSession: session,
        replaceRuntime: {},
        controlDirectory: { visualSession: () => state.chrome.controlSession },
        transientFeedback: { show: () => {} },
        pageGeometry: {
          sessionViewportWidth: () => 400,
          sessionViewportHeight: () => 800,
          sessionLayout: () => ({}),
          sessionPaginationLayoutSignature: () => 'sig',
        },
      },
    };
    const effects = {
      rememberWindowLayout() {},
      reflowWindow() {},
      reprojectChapter() {},
      deferViewport() {},
      invalidateTurn() {},
      deferAppearance() {},
      refreshPageAppearance() {},
      settleContinuousProgress: async () => {},
      deferWindowSettings() {},
      resumeAutomaticPlayback() {},
      retireNavigationPlayback() {},
      stopTtsOnScreenOff() {},
      pauseAutomaticForScreenLock() {},
      observePrefetchActivity() {},
      dispatchSmartGesture() {},
      requestPageTurn() {},
      onConversionChanged() {},
      awaitOrdinaryFirstPagePersistence: async () => {},
      deferReplaceReload() {},
      reloadCurrentChapter() {},
    };
    const controller = new ReaderViewportAndPrefsController(ctx as never, effects as never);

    // 1) User adjusts brightness inside reader, then returns to detail (windowChromeActive -> false).
    session.setManual(85);
    await drainTasks();
    const manual = readerBrightnessWindowValue(85);
    assert.equal(nativeBrightness, manual);

    flags.windowChromeActive = false;
    controller.onWindowChromeActiveChanged();
    await drainTasks();
    assert.equal(nativeBrightness, 0.35, 'leaving reading chrome to detail must restore baseline brightness');
    assert.deepEqual(brightnessWrites, [manual, 0.35]);

    // 2) Returning to reading chrome and adjusting brightness again, then exiting via dispose().
    flags.windowChromeActive = true;
    controller.onWindowChromeActiveChanged();
    await drainTasks();
    session.setManual(90);
    await drainTasks();
    const manual2 = readerBrightnessWindowValue(90);
    assert.equal(nativeBrightness, manual2);

    controller.dispose();
    await drainTasks();
    assert.equal(nativeBrightness, 0.35, 'dispose() must restore baseline brightness instead of only cancel()');
    assert.deepEqual(brightnessWrites, [manual, 0.35, manual2, 0.35]);
  } finally {
    ReaderWindowCoordinator.destroyWindow(1);
    restoreAppStorage();
  }
});

test('M06: ReaderTtsPrivacyPreferences fails closed while unread and when initial open/get fails', async () => {
  installMockAppStorage();
  try {
    ReaderTtsPrivacyPreferences.detach();
    // Unread state before attach must fail closed.
    assert.equal(ReaderTtsPrivacyPreferences.isHidden(), true);

    const observed: boolean[] = [];
    const unsubscribe = ReaderTtsPrivacyPreferences.subscribe((hidden: boolean) => observed.push(hidden));
    try {
      // Simulate initial open failure.
      prefsTestControl.failOpen = true;
      prefsTestControl.failGet = false;
      prefsTestControl.stored.clear();
      ReaderTtsPrivacyPreferences.attach({ filesDir: '/tmp/b2a-open-fail' } as never);
      assert.equal(ReaderTtsPrivacyPreferences.isHidden(), true, 'must stay hidden while initial preference load is pending');
      await drainTasks();
      assert.equal(ReaderTtsPrivacyPreferences.isHidden(), true, 'openStore failure must fail closed');
      assert.equal(appStorageValues.get(TTS_HIDE_LOCK_SCREEN_TITLE_KEY), true);
      assert.equal(observed.at(-1), true);

      // Simulate initial get failure after open succeeds.
      ReaderTtsPrivacyPreferences.detach();
      prefsTestControl.failOpen = false;
      prefsTestControl.failGet = true;
      observed.length = 0;
      ReaderTtsPrivacyPreferences.attach({ filesDir: '/tmp/b2a-get-fail' } as never);
      assert.equal(ReaderTtsPrivacyPreferences.isHidden(), true);
      await drainTasks();
      assert.equal(ReaderTtsPrivacyPreferences.isHidden(), true, 'owner.get failure must fail closed');
      assert.equal(appStorageValues.get(TTS_HIDE_LOCK_SCREEN_TITLE_KEY), true);
      assert.equal(observed.at(-1), true);

      // Once a real read succeeds with false, it reveals.
      ReaderTtsPrivacyPreferences.detach();
      prefsTestControl.failGet = false;
      prefsTestControl.stored.set('hideLockScreenBookTitle', false);
      observed.length = 0;
      ReaderTtsPrivacyPreferences.attach({ filesDir: '/tmp/b2a-ok' } as never);
      await drainTasks();
      assert.equal(ReaderTtsPrivacyPreferences.isHidden(), false);
      assert.equal(observed.at(-1), false);
    } finally {
      unsubscribe();
      ReaderTtsPrivacyPreferences.detach();
    }
  } finally {
    restoreAppStorage();
  }
});

test('M06: HarmonyTtsMediaSession does not poison metadata dedup state when setAVMetadata fails and preserves A->B->A ordering', async () => {
  avSessionState.setMetadataCalls.length = 0;
  avSessionState.failSetMetadataCount = 0;
  const session = new HarmonyTtsMediaSession({} as never);
  try {
    await session.activate();
    assert.equal(avSessionState.setMetadataCalls.length, 1);

    const bookA = { assetId: 'local:a:0', title: '秘密书名', subtitle: '第一章', artist: '作者' };
    const masked = { assetId: 'reader-tts', title: 'Reader 朗读', artist: '本地有声朗读' };
    session.updateMetadata(bookA);
    await drainTasks();
    assert.equal(avSessionState.setMetadataCalls.length, 2);
    assert.equal(avSessionState.setMetadataCalls.at(-1)?.title, '秘密书名');

    // Privacy mask update fails transiently: retry with the exact same masked metadata MUST still dispatch.
    avSessionState.failSetMetadataCount = 1;
    session.updateMetadata(masked);
    await drainTasks();
    assert.equal(avSessionState.setMetadataCalls.length, 3);
    assert.equal(avSessionState.setMetadataCalls.at(-1)?.title, 'Reader 朗读');

    session.updateMetadata(masked);
    await drainTasks();
    assert.equal(avSessionState.setMetadataCalls.length, 4, 'failed updateMetadata must not pollute dedup state');
    assert.equal(avSessionState.setMetadataCalls.at(-1)?.title, 'Reader 朗读');

    // After succeeding, an identical update IS deduplicated.
    session.updateMetadata(masked);
    await drainTasks();
    assert.equal(avSessionState.setMetadataCalls.length, 4);

    // Rapid A -> B -> A must not drop the trailing A.
    const bookB = { assetId: 'local:b:0', title: '第二本书', subtitle: '序章', artist: '乙' };
    session.updateMetadata(bookB);
    session.updateMetadata(masked);
    await drainTasks();
    assert.equal(avSessionState.setMetadataCalls.length, 6);
    assert.equal(avSessionState.setMetadataCalls[4].title, '第二本书');
    assert.equal(avSessionState.setMetadataCalls[5].title, 'Reader 朗读');
  } finally {
    await session.close();
  }
});
