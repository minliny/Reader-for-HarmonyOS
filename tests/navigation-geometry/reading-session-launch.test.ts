import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { createDefaultReaderSettingsSnapshot } from '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts';
import { createDefaultReaderAppearanceSnapshot } from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import { createReaderTtsState } from '../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts';
import {
  createReaderControlSessionState,
  openReaderControlSession,
  setReaderControlHostPage,
  type ReaderControlPage,
  type ReaderControlSessionState,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import { DEFAULT_READER_SMART_GESTURES } from '../../entry/src/main/ets/features/reading/application/ReaderSmartGesturePolicy.ts';
import { deriveReaderSessionCapsule } from '../../entry/src/main/ets/features/reading/ui/ReaderSessionCapsuleModel.ts';
import { ReaderSessionMorphSourceMeasurement } from '../../entry/src/main/ets/features/reading/ui/ReaderSessionMorphState.ts';
import { buildReaderSessionLaunchGeometry, sampleReaderSessionLaunch }
  from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchPresentation.ts';
import { READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS, ReaderSessionLaunchController }
  from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchController.ts';

globalThis['__launchTestState'] = {
  volumeKeyHandler: undefined as unknown,
  smartGestureDecide: undefined as ((gesture: string) => string) | undefined,
  animateParam: undefined as ((id: string, reduceMotion: boolean, onFinish?: () => void) => Record<string, unknown>) | undefined,
};

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': `${STRICT_ARKUI_WINDOW_METRICS_STUB}\n${STRICT_ARKUI_FRAME_CALLBACK_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.vibrator': 'export default { startVibration: async () => undefined };',
    '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (x) => x }), springMotion: () => ({}) };',
    '../../../app/ReaderTtsPrivacyPreferences':
      'export class ReaderTtsPrivacyPreferences { static isHidden() { return false; } static subscribe() { return () => {}; } static async read() { return {}; } }',
    '../application/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } createSessionToken() { return {}; } retireSession() {} }',
    '../application/ReaderTtsPreferenceHost': 'export class ReaderTtsPreferenceHost {}',
    '../application/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway {}',
    './ReaderUIFrameCallback': 'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } onFrame(ts) { this.cb(ts); } }',
    '../../../ui/foundation/ReaderMotionPolicy':
      'export function readerMotionReducedFadeParam(onFinish) { return { duration: 0, onFinish }; } export function readerMotionAnimateParam(id, reduceMotion, onFinish) { return globalThis.__launchTestState.animateParam ? globalThis.__launchTestState.animateParam(id, reduceMotion, onFinish) : {}; }',
    '../../../app/ReaderBrightnessWriter': 'export class ReaderBrightnessWriter { reset() {} }',
    '../platform/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static bind() {} static setForeground() {} static destroy() {} }',
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
    '../../../ui/foundation/ReaderFonts': 'export async function prepareReaderFontFamily() {} export function readerFontFamilyReady() { return true; }',
    '../application/ReaderAppearanceGateway': 'export class ReaderAppearanceGateway {}',
    '../application/ReaderChineseConversionGateway': 'export class ReaderChineseConversionGateway {}',
    '../application/ReaderSettingsGateway': 'export class ReaderSettingsGateway {}',
    '../application/ReadingMeasurementPipeline': 'export function readingGestureInset(floor, gesture, nav) { return Math.max(floor, gesture, nav); }',
    '../../../app/ReaderReadingSystemEventHost': `
      export class ReaderReadingSystemEventHost {
        setVolumeKeyHandler(handler) { globalThis.__launchTestState.volumeKeyHandler = handler; }
        setScreenOffHandler() {}
        setScreenLockHandler() {}
        dispose() { globalThis.__launchTestState.volumeKeyHandler = undefined; }
      }
    `,
    '../application/ReadingPlatformBridge': `
      export class HarmonySmartGestureHost {
        attach(_ctx, callbacks) { globalThis.__launchTestState.smartGestureDecide = callbacks.decide; }
        detach() { globalThis.__launchTestState.smartGestureDecide = undefined; }
      }
      export class ReaderTtsCredentialStore {
        static instance = { load: async () => undefined, save: async () => {} };
      }
    `,
    './ReaderSessionCapsule': `
      export function measureReaderSessionCapsule() {
        return { width: 96, paintHeight: 24, targetHeight: 44, labelWidth: 42, labelHeight: 16, countdownSize: 16 };
      }
    `,
  },
});

const previousCurve = (globalThis as Record<string, unknown>)['Curve'];
(globalThis as Record<string, unknown>)['Curve'] = { Ease: 0, EaseIn: 1, EaseOut: 2, EaseInOut: 3 };
const { motionSpecGet, motionAnimateParam } = await import('../../entry/src/main/ets/ui/foundation/MotionSpec.ets');
if (previousCurve === undefined) {
  delete (globalThis as Record<string, unknown>)['Curve'];
} else {
  (globalThis as Record<string, unknown>)['Curve'] = previousCurve;
}
const { ReaderWindowCoordinator } = await import('../../entry/src/main/ets/app/ReaderWindowCoordinator.ts');
const { ReadingRenderState } = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const { ReaderAuxiliarySessionHost } = await import('../../entry/src/main/ets/features/reading/ui/ReaderAuxiliarySessionHost.ets');
const { ReaderPlaybackAndControlController } = await import('../../entry/src/main/ets/features/reading/ui/ReaderPlaybackAndControlController.ets');
const { ReaderViewportAndPrefsController } = await import('../../entry/src/main/ets/features/reading/ui/ReaderViewportAndPrefsController.ets');
hooks.deregister();

const linear = (progress: number): number => progress;
const curves = { flight: linear, controlsExit: linear, expand: linear, easeOut: linear };

function startSourceTransfer(controller: ReaderSessionLaunchController, now: number, reducedMotion = false) {
  const identity = { lifecycle: 1, bookIdentity: 'local:fixture', moduleVisit: 2, viewportRevision: 1,
    scrollRevision: 3, layoutRevision: 1, paletteRevision: 1, fontRevision: 1, sourceRevision: 3, sourceActorId: 'quick-auto' };
  const geometry = buildReaderSessionLaunchGeometry({
    source: { kind: 'quickAutoPage', actorId: identity.sourceActorId, left: 16, top: 284, width: 268, height: 138,
      revision: identity.sourceRevision, visibleLeft: 0, visibleTop: 0, visibleRight: 268, visibleBottom: 138, cornerRadius: 12 },
    fixedIsland: true, targetLeft: 230, targetTop: 770, topBarExitDistance: 64, dockExitDistance: 380,
  });
  assert.ok(geometry);
  const launch = controller.begin(identity, geometry, now, reducedMotion);
  assert.ok(launch);
  return launch;
}

test('regular launch holds origin paint until a measured proxy is ready and will not paint alongside the origin', () => {
  const controller = new ReaderSessionLaunchController(curves);
  const start = startSourceTransfer(controller, 100);
  assert.equal(start.sourceTransfer, 'preparingProxy');
  assert.equal(controller.mayStartBusiness(start.generation), true);
  assert.equal(controller.acknowledgeBusiness(start.generation, 'playing'), true);
  assert.equal(controller.confirmSourceTransfer(start.generation, 116, false, false), 'waiting');
  assert.equal(controller.confirmSourceTransfer(start.generation, 132, true, false), 'retireSource');
  assert.equal(controller.advance(start.generation, 148)?.sample.timeMs, 0);
  assert.equal(controller.confirmSourceTransfer(start.generation, 148, true, false), 'waiting');
  assert.equal(controller.confirmSourceTransfer(start.generation, 164, false, true), 'waiting');
  assert.equal(controller.confirmSourceTransfer(start.generation, 180, true, true), 'present');
  const admitted = controller.snapshot();
  assert.equal(admitted?.sourceTransfer, 'presenting');
  assert.equal(admitted?.startTimeMs, 100);
  assert.equal(admitted?.businessStatus, 'playing');
  assert.equal(admitted?.sample.timeMs, 0);
  assert.equal(controller.advance(start.generation, 196)?.sample.timeMs, 0);
  assert.equal(controller.advance(start.generation, 212)?.sample.timeMs, 16);
  assert.equal(controller.cancel('openControl')?.ownership, 'handoffPending');
  assert.equal(controller.confirmHandoffReady(start.generation), true);
});

function nativeBezier(x: number, x1: number, x2: number): number {
  let min = 0;
  let max = 1;
  for (let i = 0; i < 36; i += 1) {
    const t = (min + max) / 2;
    const inverse = 1 - t;
    const trial = 3 * inverse * inverse * t * x1 + 3 * inverse * t * t * x2 + t ** 3;
    if (trial < x) min = t;
    else max = t;
  }
  const t = (min + max) / 2;
  return 3 * (1 - t) * t * t + t ** 3;
}

const standard = (progress: number): number => nativeBezier(progress, 0.2, 0);

test('after leaving the frozen origin the moving card separates from the departing dock', () => {
  // Starting geometry from the paged quick-autopage VM capture.
  const dockTop = 451;
  const geometry = buildReaderSessionLaunchGeometry({
    source: { kind: 'quickAutoPage', actorId: 'quick-auto', left: 26, top: 477.14, width: 313.71, height: 76, revision: 1,
      visibleLeft: 0, visibleTop: 0, visibleRight: 313.71, visibleBottom: 76, cornerRadius: undefined },
    fixedIsland: true, targetLeft: 247.2, targetTop: 757.14, topBarExitDistance: 64, dockExitDistance: 330,
  });
  assert.ok(geometry);
  const launchCurves = {
    ...curves,
    flight: (progress: number): number => nativeBezier(progress, 0.4, 0.2),
    controlsExit: (progress: number): number => nativeBezier(progress, 0.42, 1),
    easeInOut: (progress: number): number => nativeBezier(progress, 0.42, 0.58),
  };
  for (const elapsed of [200, 210]) {
    const sample = sampleReaderSessionLaunch(elapsed, geometry, launchCurves);
    const gap = dockTop + sample.dockOffsetY - sample.proxyTop - sample.proxyHeight;
    assert.ok(gap >= 8, `expected a visible gap at ${elapsed}ms, had ${gap.toFixed(1)}vp`);
    assert.ok(sample.flight > 0 && sample.flight < 1);
    assert.ok(sample.sharpOpacity > 0);
  }
});

test('a delayed first presentation frame still starts the nonlinear flight at the frozen control pose', () => {
  const controller = new ReaderSessionLaunchController({
    flight: standard, controlsExit: standard, expand: standard, easeOut: (x: number): number => nativeBezier(x, 0, 0.58),
  });
  const start = startSourceTransfer(controller, 100);
  assert.equal(controller.confirmSourceTransfer(start.generation, 116, true, false), 'retireSource');
  assert.equal(controller.confirmSourceTransfer(start.generation, 132, true, true), 'present');

  // The UI can stall between native retirement and the first renderable tick.
  const first = controller.advance(start.generation, 282)?.sample;
  assert.ok(first);
  assert.equal(first.proxyHeight, start.geometry.sourceHeight);
  assert.equal(first.proxyTop, start.geometry.sourceTop);
  assert.equal(first.sharpOpacity, 1);
  assert.equal(first.expansion, 0);

  const moving = controller.advance(start.generation, 402)?.sample;
  assert.ok(moving && moving.flight > 0 && moving.flight < 1);
  assert.ok(moving.proxyTop > first.proxyTop && moving.proxyHeight < first.proxyHeight);
  assert.ok(moving.sharpOpacity > 0);
  assert.equal(moving.expansion, 0);
  const point = controller.advance(start.generation, 742)?.sample;
  assert.ok(point);
  assert.equal(point.phase, 'dot');
  assert.equal(point.proxyHeight, 24);
  assert.equal(point.expansion, 0);
  const expanded = controller.advance(start.generation, 882)?.sample;
  assert.ok(expanded && expanded.expansion > 0 && expanded.proxyWidth > point.proxyWidth);
  assert.ok(Math.abs(expanded.proxyLeft + expanded.proxyWidth - point.proxyLeft - point.proxyWidth) < 0.001);
});

test('a frame straddling the flight boundary presents the dot before expansion without shifting the finish', () => {
  const controller = new ReaderSessionLaunchController(curves);
  const { generation, geometry } = startSourceTransfer(controller, 100);
  assert.equal(controller.confirmSourceTransfer(generation, 116, true, false), 'retireSource');
  assert.equal(controller.confirmSourceTransfer(generation, 132, true, true), 'present');
  const sample = (elapsed: number) => controller.advance(generation, 148 + elapsed)!.sample;
  assert.equal(sample(0).expansion, 0);
  assert.ok(sample(264).proxyWidth > 24);
  // A 31 ms interval crosses 280 ms without ever ticking at exactly 280.
  const dot = sample(295);
  assert.equal(dot.phase, 'dot');
  assert.equal(dot.proxyWidth, 24);
  assert.equal(dot.proxyHeight, 24);
  assert.equal(dot.proxyLeft, geometry.dotLeft);
  assert.equal(dot.canonicalSurfaceOpacity, 1);
  assert.equal(dot.leadingOpacity, 0);
  assert.equal(sample(295).expansion, 0);
  assert.equal(sample(320).expansion, 0);
  const expanded = sample(360);
  assert.equal(expanded.phase, 'expand');
  assert.ok(expanded.proxyWidth > 24);
  assert.ok(Math.abs(expanded.proxyLeft + expanded.proxyWidth - (dot.proxyLeft + 24)) < 0.001);
  assert.equal(sample(499).finished, false);
  assert.equal(sample(500).finished, true);
});

test('a missing or stale native transfer cannot block playback or resume a cancelled launch', () => {
  const controller = new ReaderSessionLaunchController(curves);
  const old = startSourceTransfer(controller, 200, true);
  assert.equal(old.sample.finished, true);
  assert.equal(controller.confirmSourceTransfer(old.generation, 208, true, false), 'retireSource');
  assert.equal(controller.confirmSourceTransfer(old.generation, 200 + READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS, true, false),
    'fallback');
  assert.equal(controller.mayStartBusiness(old.generation), true);
  controller.dispose();
  const current = startSourceTransfer(controller, 500, true);
  assert.equal(controller.confirmSourceTransfer(old.generation, 504, true, true), 'stale');
  assert.equal(controller.confirmSourceTransfer(current.generation, 516, true, true), 'retireSource');
  assert.equal(controller.confirmSourceTransfer(current.generation, 532, true, true), 'present');
  assert.equal(controller.snapshot()?.sample.finished, true);
  assert.equal(controller.snapshot()?.sample.pauseOpacity, 1);
});

for (const kind of ['quickTts', 'quickAutoPage'] as const) {
  test(`${kind} launch preserves measured island card bounds and uniformly fits its source into the dot`, () => {
    for (const [width, height] of [[268, 138], [356.5, 84], [256, 296], [512, 84]]) {
      const geometry = buildReaderSessionLaunchGeometry({
        source: { kind, actorId: kind, left: 16, top: 284, width, height, revision: 3,
          visibleLeft: 0, visibleTop: 8, visibleRight: width, visibleBottom: height, cornerRadius: undefined },
        fixedIsland: true,
        targetLeft: 230, targetTop: 770, topBarExitDistance: 64, dockExitDistance: 380,
      });
      assert.ok(geometry);
      const first = sampleReaderSessionLaunch(0, geometry, curves);
      assert.deepEqual([first.proxyLeft, first.proxyTop, first.proxyWidth, first.proxyHeight], [16, 284, width, height]);
      assert.equal(first.sourceClipTop, 8);
      assert.equal(first.sourceRadius, 12);
      assert.equal(first.sourceContentBaseOffset, 0);
      assert.equal(first.sourceContentScale, 1);
      const docked = sampleReaderSessionLaunch(280, geometry, curves);
      assert.equal(docked.phase, 'dot');
      assert.equal(docked.flight, 1);
      assert.equal(docked.expansion, 0);
      assert.deepEqual([docked.proxyLeft, docked.proxyTop, docked.proxyWidth, docked.proxyHeight],
        [geometry.dotLeft, geometry.targetTop, 24, 24]);
      assert.ok(Math.abs(Math.max(width, height) * docked.sourceContentScale - 24) < 1e-6);
      assert.equal(width / 2 + docked.sourceContentTranslateX, 12);
      assert.equal(height / 2 + docked.sourceContentTranslateY, 12);
      const settled = sampleReaderSessionLaunch(500, geometry, curves);
      assert.deepEqual([settled.proxyLeft, settled.proxyTop, settled.proxyWidth, settled.proxyHeight],
        [230, 770, kind === 'quickTts' ? 94 : 96, 24]);
    }
  });

  test(`${kind} blends the measured controls into a painted dot before revealing capsule content`, () => {
    const geometry = buildReaderSessionLaunchGeometry({
      source: { kind, actorId: kind, left: 16, top: 284, width: 268, height: 138, revision: 3,
        visibleLeft: 0, visibleTop: 0, visibleRight: 268, visibleBottom: 138, cornerRadius: 12 },
      fixedIsland: true,
      targetLeft: 230, targetTop: 770, topBarExitDistance: 64, dockExitDistance: 380,
    });
    assert.ok(geometry);
    let previous = sampleReaderSessionLaunch(0, geometry, curves);
    assert.equal(previous.sharpOpacity, 1);
    assert.equal(previous.canonicalSurfaceOpacity, 0);
    const moving = sampleReaderSessionLaunch(260, geometry, curves);
    assert.equal(moving.sharpOpacity, 0);
    assert.equal(moving.blurOpacity, 0);
    assert.equal(moving.sourceBlurRadius, 0);
    assert.equal(moving.canonicalSurfaceOpacity, 1);
    assert.equal(moving.pauseOpacity, 0);
    assert.deepEqual([moving.canonicalSurfaceWidth, moving.canonicalSurfaceHeight], [24, 24]);
    assert.ok(moving.proxyWidth > moving.canonicalSurfaceWidth);
    const landed = sampleReaderSessionLaunch(280, geometry, curves);
    assert.deepEqual([landed.canonicalSurfaceWidth, landed.canonicalSurfaceHeight, landed.canonicalSurfaceOpacity], [24, 24, 1]);
    for (let ms = 1; ms <= 500; ms++) {
      const sample = sampleReaderSessionLaunch(ms, geometry, curves);
      assert.ok(sample.sharpOpacity <= previous.sharpOpacity);
      assert.ok(sample.canonicalSurfaceOpacity >= previous.canonicalSurfaceOpacity);
      assert.equal(sample.sourceBlurRadius, 0);
      assert.equal(sample.blurOpacity, 0);
      assert.ok(sample.leadingOpacity >= previous.leadingOpacity);
      assert.ok(sample.pauseOpacity >= previous.pauseOpacity);
      if (ms < 280) {
        assert.equal(sample.pauseOpacity, 0);
        assert.equal(sample.leadingOpacity, 0);
      }
      if (sample.sharpOpacity > 0) {
        assert.equal(sample.leadingOpacity, 0);
        assert.equal(sample.pauseOpacity, 0);
      }
      assert.ok(Math.max(sample.sharpOpacity, sample.canonicalSurfaceOpacity) >= 0.5,
        `visibility dip at ${ms}ms: sharp=${sample.sharpOpacity} surface=${sample.canonicalSurfaceOpacity}`);
      if (ms >= 280) {
        assert.ok(Math.abs(sample.proxyLeft + sample.canonicalSurfaceWidth - (geometry.dotLeft + 24)) < 1e-6);
      }
      previous = sample;
    }
    const reduced = sampleReaderSessionLaunch(0, geometry, curves, true);
    assert.equal(reduced.sharpOpacity, 0);
    assert.equal(reduced.canonicalSurfaceOpacity, 1);
    assert.deepEqual([reduced.canonicalSurfaceWidth, reduced.canonicalSurfaceHeight], [reduced.capsuleWidth, reduced.capsuleHeight]);
    assert.equal(reduced.pauseOpacity, 1);
  });
}

test('setReduceMotion after finishExit never resurrects released transaction and clear() drops stale state', () => {
  const controller = new ReaderSessionLaunchController(curves);
  const start = startSourceTransfer(controller, 100);
  assert.equal(controller.confirmSourceTransfer(start.generation, 116, true, false), 'retireSource');
  assert.equal(controller.confirmSourceTransfer(start.generation, 132, true, true), 'present');
  assert.equal(controller.cancel('openControl')?.ownership, 'handoffPending');
  assert.equal(controller.confirmHandoffReady(start.generation), true);
  assert.equal(controller.finishExit(start.generation), true);
  assert.equal(controller.snapshot()?.ownership, 'released');

  // Calling setReduceMotion(true) or setReduceMotion(false) after finishExit must never return a released transaction.
  assert.equal(controller.setReduceMotion(true), undefined);
  assert.equal(controller.setReduceMotion(false), undefined);

  // clear() only clears the matching generation (or unconditionally when omitted).
  controller.clear(start.generation + 1);
  assert.equal(controller.snapshot()?.ownership, 'released');
  controller.clear(start.generation);
  assert.equal(controller.snapshot(), undefined);
});

function createLaunchHostFixture(options: { reduceMotion?: boolean } = {}) {
  const storageMap = new Map<string, unknown>();
  const prevAppStorage = globalThis['AppStorage'];
  globalThis['AppStorage'] = {
    get: (k: string) => storageMap.get(k),
    setOrCreate: (k: string, v: unknown) => { storageMap.set(k, v); },
  };
  globalThis['__launchTestState'].volumeKeyHandler = undefined;
  globalThis['__launchTestState'].smartGestureDecide = undefined;

  const renderState = new ReadingRenderState();
  renderState.published.mounted = true;
  renderState.published.ready = true;
  renderState.published.lifecycleGeneration = 1;
  renderState.session.mounted = true;
  renderState.chrome.viewportWidth = 360;
  renderState.chrome.viewportHeight = 800;
  renderState.chrome.appearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  renderState.chrome.readerSettingsSnapshot = {
    ...createDefaultReaderSettingsSnapshot(),
    volumeKeysTurnPage: true,
  };

  let visibleControl = setReaderControlHostPage(
    openReaderControlSession(createReaderControlSessionState(), 0),
    'quickAutoPage',
    { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
  );
  visibleControl = { ...visibleControl, transition: undefined };
  renderState.chrome.controlSession = visibleControl;

  let reduceMotion = options.reduceMotion === true;
  let controlObscured = false;
  let interactionBlocked = false;
  let scheme = 'day';
  let layoutSignature = '360x800:paged:phone';
  const frameCallbacks: Array<() => void> = [];
  const exitAnimators: Array<{ options: unknown; onFrame?: (val: number) => void; onFinish?: () => void; played: boolean; cancelled: boolean }> = [];
  const restoredPages: ReaderControlPage[] = [];
  const requestedSessions: ReaderControlSessionState[] = [];
  let hideControlCalls = 0;
  let createAnimatorCalls = 0;

  const uiContext = {
    getFont: () => ({}),
    px2vp: (v: number) => v / 3,
    fp2px: (v: number) => v * 3,
    createAnimator: (options: unknown) => {
      createAnimatorCalls += 1;
      const animator = {
        options,
        onFrame: undefined as ((val: number) => void) | undefined,
        onFinish: undefined as (() => void) | undefined,
        played: false,
        cancelled: false,
        play() { this.played = true; },
        cancel() { this.cancelled = true; },
      };
      exitAnimators.push(animator);
      return animator;
    },
    postFrameCallback: (cb: { onFrame?: (ts: number) => void }) => {
      frameCallbacks.push(() => cb.onFrame?.(0));
    },
    getMeasureUtils: () => ({ measureText: () => 20, measureTextSize: () => ({ width: 20, height: 14 }) }),
  };

  const readingLayout = {
    viewportWidth: 360,
    viewportHeight: 800,
    contentLeft: 20,
    contentRight: 340,
    contentTop: 48,
    contentBottom: 752,
    contentWidth: 320,
    contentHeight: 704,
    pageChromeFooterHeight: 28,
    pageChromeVisualSafeLeft: 16,
    pageChromeVisualSafeRight: 16,
    pageChromeVisualSafeTop: 32,
    pageChromeTopRegionHeight: 36,
    pageChromeVisualSafeBottom: 24,
    pageChromeInteractiveSafeRight: 16,
    pageChromeInteractiveSafeBottom: 24,
    hideNavigationBar: false,
    systemFontScale: 1,
    isExpanded: () => false,
  };

  const route = {
    sourceId: () => 'local',
    bookId: () => 'book-1',
    expandedLayout: () => false,
    paneWidthHint: () => 360,
    paneHeightHint: () => 800,
    appForeground: () => true,
    windowChromeActive: () => true,
    windowChromeOverlayActive: () => false,
    interactionBlocked: () => interactionBlocked,
    controlObscured: () => controlObscured,
    reduceMotion: () => reduceMotion,
    readerAppScheme: () => scheme,
    sharedAppearanceRevision: () => 1,
    readerWindowMetricsRevision: () => 1,
    smartGestureSettings: () => ({ ...DEFAULT_READER_SMART_GESTURES, enabled: true }),
    sourceSwitchPresentationVisible: () => false,
    sourceSwitchRollbackInFlight: () => false,
    sourceSwitchFailureMessage: () => '',
    chapterSelectionToken: () => 1,
    isReaderIdentityCurrent: () => true,
    externalInputCurrent: () => true,
    uiContext: () => uiContext,
  };

  const controlDirectory = {
    visitRevision: () => 2,
    visualSession: () => renderState.chrome.controlSession,
    request: (next: ReaderControlSessionState) => {
      requestedSessions.push(next);
      const settled = next.transition !== undefined
        ? { ...next, location: next.transition.toLocation, transition: undefined }
        : next;
      renderState.chrome.controlSession = settled;
    },
    copyVisual: (session: ReaderControlSessionState) => {
      renderState.chrome.controlSession = session;
    },
  };

  const ctx = {
    renderState,
    route,
    shared: {
      replaceRuntime: {},
      brightnessSession: { cancel() {}, restore() {} },
      pageGeometry: {
        sessionLayout: () => readingLayout,
        sessionPaginationLayoutSignature: () => layoutSignature,
      },
      controlDirectory,
    },
  };

  const viewportController = new ReaderViewportAndPrefsController(ctx as never, {
    rememberWindowLayout() {},
    reflowWindow() {},
    reprojectChapter() {},
    deferViewport() {},
    invalidateTurn() {},
    deferAppearance() {},
    refreshPageAppearance() {},
    async settleContinuousProgress() {},
    deferWindowSettings() {},
    resumeAutomaticPlayback() {},
    retireNavigationPlayback() {},
    stopTtsOnScreenOff() {},
    pauseAutomaticForScreenLock() {},
    observePrefetchActivity() {},
    dispatchSmartGesture() {},
    requestPageTurn() {},
    onConversionChanged() {},
    async awaitOrdinaryFirstPagePersistence() {},
    deferReplaceReload() {},
    reloadCurrentChapter() {},
  });
  viewportController.attachSystemEvents();

  let chromeStateNotifications = 0;
  const host = new ReaderAuxiliarySessionHost(
    ctx as never,
    (page: ReaderControlPage) => { restoredPages.push(page); },
    () => { hideControlCalls += 1; },
    () => {
      chromeStateNotifications += 1;
      viewportController.applyWindowPolicyForChromeOwner();
      viewportController.updateSmartGestureMonitor();
    },
  );
  host.prepareOnMount();
  host.noteShellExitDistances(64, 380);
  host.admitSessionMorphSourceMeasurement(
    new ReaderSessionMorphSourceMeasurement('quickAutoPage', 'quick-auto', 16, 284, 268, 138, 3, 0, 0, 268, 138, 12),
  );

  return {
    renderState,
    host,
    viewportController,
    storageMap,
    frameCallbacks,
    flushFrames: () => {
      const pending = frameCallbacks.splice(0, frameCallbacks.length);
      for (const fn of pending) fn();
    },
    exitAnimators,
    restoredPages,
    requestedSessions,
    getHideControlCalls: () => hideControlCalls,
    getCreateAnimatorCalls: () => createAnimatorCalls,
    getChromeStateNotifications: () => chromeStateNotifications,
    setControlObscured: (val: boolean) => { controlObscured = val; },
    setInteractionBlocked: (val: boolean) => { interactionBlocked = val; },
    setReduceMotion: (val: boolean) => { reduceMotion = val; },
    setScheme: (val: string) => { scheme = val; },
    setLayoutSignature: (val: string) => { layoutSignature = val; },
    cleanup: () => {
      viewportController.dispose();
      host.dispose();
      ReaderWindowCoordinator.detach();
      if (prevAppStorage === undefined) delete globalThis['AppStorage'];
      else globalThis['AppStorage'] = prevAppStorage;
    },
  };
}

test('760ms flight settlement preserves stage and flightOriginLocation while releasing chrome overlay, volume keys, and smart gestures', async () => {
  const realDateNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  const fixture = createLaunchHostFixture();
  try {
    const started = fixture.host.beginSessionCapsuleMorph('autoPage');
    assert.equal(started, true);
    assert.equal(fixture.renderState.overlay.launchRenderWorkBlocked(), true);
    assert.equal(fixture.renderState.overlay.launchFlightActive(), true);
    assert.equal(fixture.renderState.overlay.launchControlsBlocking(), true);
    assert.equal(fixture.renderState.overlay.launchChromeOverlayActive(), true);
    assert.equal(fixture.storageMap.get('readerSessionChromeOverlayActive'), true);
    assert.equal(globalThis['__launchTestState'].volumeKeyHandler, undefined);
    assert.equal(globalThis['__launchTestState'].smartGestureDecide?.('slideForward'), 'block');

    //Wait for proxy area ready -> retireSource
    now = 1016;
    const gen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(gen, 268, 138);
    fixture.flushFrames();
    assert.equal(fixture.renderState.overlay.sessionLaunch?.sourceTransfer, 'retiringSource');

    // Original source retired -> presenting at 1032ms
    now = 1032;
    fixture.host.onOriginalSourceRetired(gen, 'quick-auto');
    assert.equal(fixture.renderState.overlay.sessionLaunch?.sourceTransfer, 'presenting');

    fixture.flushFrames(); // First drawable frame anchors the timeline.
    // Advance past 760ms Plan B flight duration (1032 + 780 = 1812ms)
    now = 1812;
    fixture.flushFrames();

    // At 760ms+: finish() must NOT be called; stage & origin remain intact for tap-to-return / J9-J10
    const settled = fixture.renderState.overlay.sessionLaunch;
    assert.ok(settled);
    assert.equal(settled.ownership, 'stage');
    assert.equal(settled.sample.finished, true);
    assert.equal(fixture.renderState.overlay.launchRenderWorkBlocked(), false);
    assert.equal(fixture.renderState.overlay.launchFlightActive(), false);
    assert.equal(fixture.renderState.overlay.launchControlsBlocking(), false);
    assert.equal(fixture.renderState.overlay.launchChromeOverlayActive(), false);
    assert.equal(fixture.storageMap.get('readerSessionChromeOverlayActive'), false);

    // Volume keys and smart gestures are unblocked once the 760ms flight finishes
    assert.equal(typeof globalThis['__launchTestState'].volumeKeyHandler, 'function');
    assert.equal(globalThis['__launchTestState'].smartGestureDecide?.('slideForward'), 'pageNext');

    // Tapping to open controls later still hands off back to quickAutoPage because flightOriginLocation stayed intact
    const prep = fixture.host.prepareControlOpen();
    assert.equal(prep.intercepted, true);
    assert.equal(fixture.renderState.overlay.sessionLaunch?.ownership, 'handoffPending');
    assert.deepEqual(fixture.restoredPages, ['quickAutoPage']);
  } finally {
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('reconcileLayout preserves flightOriginLocation before finish() clears it', async () => {
  const realDateNow = Date.now;
  let now = 2000;
  Date.now = () => now;
  const fixture = createLaunchHostFixture();
  try {
    fixture.renderState.session.autoPageStatus = 'running';
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    now = 2016;
    const gen2 = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(gen2, 268, 138);
    fixture.flushFrames();
    now = 2032;
    fixture.host.onOriginalSourceRetired(gen2, 'quick-auto');
    fixture.flushFrames(); // First drawable frame anchors the timeline.
    now = 2812;
    fixture.flushFrames();
    assert.equal(fixture.renderState.overlay.sessionLaunch?.sample.finished, true);

    // Layout changes (e.g. viewport resize or theme change) after 760ms settlement
    fixture.setLayoutSignature('720x1000:paged:tablet');
    fixture.host.reconcileLayout();

    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
    const origin = fixture.host.consumeStaticCapsuleOrigin();
    assert.equal(origin?.level, 'secondary');
    assert.equal(origin?.module, 'autoPage');
    assert.equal(origin?.form, 'quick');
  } finally {
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('TTS interrupted status keeps capsule active, reports paused state, and routes capsule type to tts', () => {
  const fixture = createLaunchHostFixture();
  try {
    fixture.renderState.session.autoPageStatus = 'stopped';
    fixture.renderState.session.ttsState = { ...createReaderTtsState(false), status: 'interrupted' };

    assert.equal(fixture.renderState.session.playbackCapsuleActive(), true);
    assert.equal(fixture.host.shouldShowSessionCapsule(), true);
    assert.equal(fixture.host.sessionCapsuleType(), 'tts');
    assert.equal(fixture.host.sessionCapsuleState(), 'paused');

    const snapshot = deriveReaderSessionCapsule({
      mounted: true,
      exitRequested: false,
      pageReady: true,
      controlObscured: false,
      interactionBlocked: false,
      controlVisible: false,
      autoPageStatus: 'stopped',
      autoPageRemainingSeconds: 0,
      ttsStatus: 'interrupted',
    });
    assert.deepEqual(snapshot, { type: 'tts', sessionState: 'paused', countdown: 0 });
  } finally {
    fixture.cleanup();
  }
});

test('reduceMotion toggle mid-flight settles stage and never resurrects released transaction after finish', async () => {
  const realDateNow = Date.now;
  let now = 3000;
  Date.now = () => now;
  const fixture = createLaunchHostFixture();
  try {
    fixture.renderState.session.autoPageStatus = 'running';
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    now = 3016;
    const gen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(gen, 268, 138);
    fixture.flushFrames();
    now = 3032;
    fixture.host.onOriginalSourceRetired(gen, 'quick-auto');
    assert.equal(fixture.storageMap.get('readerSessionChromeOverlayActive'), true);

    // Toggle reduceMotion=true mid-flight
    fixture.setReduceMotion(true);
    fixture.host.onReduceMotionChanged();
    assert.equal(fixture.renderState.overlay.sessionLaunch?.ownership, 'stage');
    assert.equal(fixture.renderState.overlay.sessionLaunch?.sample.finished, true);
    assert.equal(fixture.storageMap.get('readerSessionChromeOverlayActive'), false);
    assert.equal(typeof globalThis['__launchTestState'].volumeKeyHandler, 'function');

    // Cancel -> handoff -> finish, then toggle reduceMotion again: must NOT resurrect released transaction
    fixture.host.cancel('openControl');
    fixture.host.onSourceReady(gen, 'quick-auto');
    fixture.host.finish(fixture.renderState.overlay.sessionLaunch);
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);

    fixture.host.onReduceMotionChanged();
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
  } finally {
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('syncTtsLaunchState releases preparing TTS stage on stopping and idle, and failure cancels with failure', async () => {
  const realDateNow = Date.now;
  let now = 4000;
  Date.now = () => now;
  const fixture = createLaunchHostFixture();
  try {
    fixture.renderState.chrome.controlSession = setReaderControlHostPage(
      openReaderControlSession(createReaderControlSessionState(), 0),
      'moduleTts',
      { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
    );
    fixture.renderState.chrome.controlSession = { ...fixture.renderState.chrome.controlSession, transition: undefined };
    fixture.host.admitSessionMorphSourceMeasurement(
      new ReaderSessionMorphSourceMeasurement('quickTts', 'quick-tts', 16, 284, 268, 138, 3, 0, 0, 268, 138, 12),
    );
    assert.equal(fixture.host.beginSessionCapsuleMorph('tts'), true);
    assert.equal(fixture.renderState.overlay.sessionLaunch?.businessStatus, 'preparing');
    assert.equal(fixture.renderState.sessionLaunchAllowsControlInput(), false);

    // Stopping while still preparing (before presenting) must release stage ownership and unblock control input.
    fixture.host.syncTtsLaunchState('stopping');
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
    assert.equal(fixture.renderState.sessionLaunchAllowsControlInput(), true);

    // Also test idle arriving directly while launch.businessStatus === 'preparing' when presenting.
    assert.equal(fixture.host.beginSessionCapsuleMorph('tts'), true);
    now = 4016;
    const ttsGen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(ttsGen, 268, 138);
    fixture.flushFrames();
    now = 4032;
    fixture.host.onOriginalSourceRetired(ttsGen, 'quick-tts');
    assert.equal(fixture.renderState.overlay.sessionLaunch?.sourceTransfer, 'presenting');
    assert.equal(fixture.renderState.overlay.sessionLaunch?.businessStatus, 'preparing');

    fixture.host.syncTtsLaunchState('idle');
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
    assert.equal(fixture.renderState.sessionLaunchAllowsControlInput(), true);
    assert.deepEqual(fixture.restoredPages, []);

    // Failure during TTS launch still cancels with 'failure' handoff.
    assert.equal(fixture.host.beginSessionCapsuleMorph('tts'), true);
    now = 4048;
    const failGen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(failGen, 268, 138);
    fixture.flushFrames();
    now = 4064;
    fixture.host.onOriginalSourceRetired(failGen, 'quick-tts');
    fixture.host.syncTtsLaunchState('error');
    assert.equal(fixture.renderState.overlay.sessionLaunch?.ownership, 'handoffPending');
    assert.deepEqual(fixture.restoredPages, ['moduleTts']);
    fixture.host.onSourceReady(failGen, 'quick-tts');
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
  } finally {
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('onSessionStopped(autoPage) settles capsule and static origin on timer/end-of-book/error stop', async () => {
  const realDateNow = Date.now;
  let now = 5000;
  Date.now = () => now;
  const fixture = createLaunchHostFixture();
  try {
    fixture.renderState.session.autoPageStatus = 'running';
    fixture.host.rememberStaticSessionCapsuleOrigin('autoPage', {
      level: 'secondary', module: 'autoPage', directoryTab: 'directory', form: 'quick',
    });
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    now = 5016;
    const stopGen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(stopGen, 268, 138);
    fixture.flushFrames();
    now = 5032;
    fixture.host.onOriginalSourceRetired(stopGen, 'quick-auto');
    assert.equal(fixture.renderState.overlay.sessionLaunch?.ownership, 'stage');

    fixture.renderState.session.autoPageStatus = 'stopped';
    fixture.host.onSessionStopped('autoPage');
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
    assert.equal(fixture.host.sessionCapsuleType(), undefined);
    assert.equal(fixture.host.consumeStaticCapsuleOrigin(), undefined);
  } finally {
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('sessionCapsuleType never falls back blindly to autoPage, and presentedSessionCapsule respects surface gating', () => {
  const fixture = createLaunchHostFixture();
  try {
    fixture.renderState.session.autoPageStatus = 'stopped';
    fixture.renderState.session.ttsState = { ...createReaderTtsState(false), status: 'idle' };
    fixture.renderState.chrome.controlSession = createReaderControlSessionState();

    assert.equal(fixture.host.sessionCapsuleType(), undefined);
    assert.equal(fixture.host.shouldShowSessionCapsule(), false);
    assert.equal(fixture.host.presentedSessionCapsule(), undefined);

    fixture.renderState.session.autoPageStatus = 'running';
    fixture.renderState.session.autoPageRemainingSeconds = 7;
    assert.equal(fixture.host.sessionCapsuleType(), 'autoPage');
    assert.deepEqual(fixture.host.presentedSessionCapsule(), {
      type: 'autoPage',
      sessionState: 'playing',
      countdown: 7,
    });

    // Control obscured / interaction blocked / exit requested / page not ready suppress the floating capsule.
    fixture.setControlObscured(true);
    assert.equal(fixture.host.presentedSessionCapsule(), undefined);
    fixture.setControlObscured(false);
    fixture.setInteractionBlocked(true);
    assert.equal(fixture.host.presentedSessionCapsule(), undefined);
    fixture.setInteractionBlocked(false);
    fixture.renderState.published.exiting = true;
    assert.equal(fixture.host.presentedSessionCapsule(), undefined);
    fixture.renderState.published.exiting = false;
    fixture.renderState.published.ready = false;
    assert.equal(fixture.host.presentedSessionCapsule(), undefined);
  } finally {
    fixture.cleanup();
  }
});

test('prepareControlOpen with non-matching module releases launch cleanly without sourceChanged handoff, and dispose avoids creating exitAnimator', async () => {
  const realDateNow = Date.now;
  let now = 6000;
  Date.now = () => now;
  const fixture = createLaunchHostFixture();
  try {
    fixture.renderState.session.autoPageStatus = 'running';
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    now = 6016;
    const nonMatchGen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(nonMatchGen, 268, 138);
    fixture.flushFrames();
    now = 6032;
    fixture.host.onOriginalSourceRetired(nonMatchGen, 'quick-auto');
    assert.equal(fixture.renderState.overlay.sessionLaunch?.sourceTransfer, 'presenting');

    // Opening directory while autoPage launch is on stage must release sessionLaunch cleanly without handoff.
    const prep = fixture.host.prepareControlOpen('moduleDirectory');
    assert.deepEqual(prep, { intercepted: false, capsuleOrigin: undefined });
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
    assert.deepEqual(fixture.restoredPages, []);

    // Re-launch into presenting stage and dispose: must NOT invoke createAnimator() via cancel('stop').
    fixture.renderState.chrome.controlSession = setReaderControlHostPage(
      openReaderControlSession(createReaderControlSessionState(), 0),
      'quickAutoPage',
      { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
    );
    fixture.renderState.chrome.controlSession = { ...fixture.renderState.chrome.controlSession, transition: undefined };
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    now = 6048;
    const disposeGen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(disposeGen, 268, 138);
    fixture.flushFrames();
    now = 6064;
    fixture.host.onOriginalSourceRetired(disposeGen, 'quick-auto');
    assert.equal(fixture.renderState.overlay.sessionLaunch?.sourceTransfer, 'presenting');

    fixture.host.dispose();
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
    assert.equal(fixture.getCreateAnimatorCalls(), 0);
  } finally {
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('ReaderPlaybackAndControlController.requestBack settles in-flight sessionLaunch without dropping or misrouting Back', async () => {
  const realDateNow = Date.now;
  let now = 7000;
  Date.now = () => now;
  const fixture = createLaunchHostFixture();
  try {
    let exitRequested = 0;
    const controller = new ReaderPlaybackAndControlController(
      {
        localSourceId: 'local',
        renderState: fixture.renderState,
        route: {
          sourceId: () => 'local',
          bookId: () => 'book-1',
          appForeground: () => true,
          windowChromeActive: () => true,
          interactionBlocked: () => false,
          controlObscured: () => false,
          externalInputCurrent: () => true,
          reduceMotion: () => false,
        },
        shared: {
          controlDirectory: {
            visitRevision: () => 2,
            visualSession: () => fixture.renderState.chrome.controlSession,
            request: (next: ReaderControlSessionState) => {
              fixture.requestedSessions.push(next);
              const settled = next.transition !== undefined
                ? { ...next, location: next.transition.toLocation, transition: undefined }
                : next;
              fixture.renderState.chrome.controlSession = settled;
            },
            copyVisual: (session: ReaderControlSessionState) => {
              fixture.renderState.chrome.controlSession = session;
            },
          },
          controlGeometry: {
            invalidateBackdrop() {},
            consumeKeyboardBack: () => false,
            consumeTemporaryBack: () => false,
          },
          autoPage: {
            snapshot: () => ({ status: 'stopped', speedSeconds: 8, remainingSeconds: 0, generation: 1 }),
          },
        },
      } as never,
      {
        clearStaticCapsuleOrigin: (type) => fixture.host.clearStaticCapsuleOrigin(type),
        prepareControlOpen: (page) => fixture.host.prepareControlOpen(page),
        rememberCapsuleOriginOnHide: (loc) => fixture.host.rememberCapsuleOriginOnHide(loc),
        cancel: (reason) => fixture.host.cancel(reason),
        beginSessionCapsuleMorph: (type) => fixture.host.beginSessionCapsuleMorph(type),
        acknowledgeAutoPageLaunch: (status) => fixture.host.acknowledgeAutoPageLaunch(status),
        rememberStaticSessionCapsuleOrigin: (type, loc) => fixture.host.rememberStaticSessionCapsuleOrigin(type, loc),
        onSessionStopped: (type) => fixture.host.onSessionStopped(type),
        syncTtsLaunchState: (status) => fixture.host.syncTtsLaunchState(status),
        waitForLaunchMotion: () => fixture.host.waitForLaunchMotion(),
      },
      {
        session: () => undefined,
        beginControlOpen: () => true,
        advanceControlRender: () => {},
        retireTurnInput: () => {},
        cancelAutomaticPageStart: () => {},
        requestExit: () => { exitRequested += 1; },
        refreshChapter: () => {},
        hydrateCatalog: () => undefined,
        advanceSpeechChapter: () => {},
        retireStalePlaybackChapter: () => {},
        commitSpeechProgress: async () => {},
        completeEntryWindow: async () => {},
        retryEntry: () => {},
        followContinuousScalar: () => false,
        followPagedSpeech: () => {},
        requestTtsFollowTurn: () => {},
        openRecovery: () => {},
        stopTtsAuditionOnFailure: () => {},
      } as never,
      () => {},
      () => {},
      () => {},
    );

    // 1) In-flight stage launch while quickAutoPage control is still visible: Back cancels launch and dismisses shell (never misroutes to home).
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    assert.equal(controller.controlVisible(), true);
    assert.equal(controller.requestBack(), true);
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
    assert.equal(controller.controlVisible(), false);
    assert.equal(exitRequested, 0);

    // 2) Settled capsule launch (controls hidden): Back settles launch cleanly and exits reading.
    fixture.renderState.chrome.controlSession = setReaderControlHostPage(
      openReaderControlSession(createReaderControlSessionState(), 0),
      'quickAutoPage',
      { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
    );
    fixture.renderState.chrome.controlSession = { ...fixture.renderState.chrome.controlSession, transition: undefined };
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    now = 7016;
    const backGen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(backGen, 268, 138);
    fixture.flushFrames();
    now = 7032;
    fixture.host.onOriginalSourceRetired(backGen, 'quick-auto');
    fixture.flushFrames(); // First drawable frame anchors the timeline.
    now = 7432;
    fixture.flushFrames();
    assert.equal(controller.controlVisible(), false);
    assert.equal(controller.requestBack(), true);
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
    assert.equal(exitRequested, 1);
  } finally {
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('production beginSessionCapsuleMorph drives frames via postFrameCallback and updates footer yield tracks', () => {
  const realDateNow = Date.now;
  let now = 8000;
  Date.now = () => now;
  const fixture = createLaunchHostFixture();
  try {
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    assert.ok(fixture.frameCallbacks.length > 0, 'production launch must register postFrameCallback instead of sleeping 16ms');

    now = 8032;
    const gen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(gen, 268, 138);
    fixture.flushFrames();
    fixture.host.onOriginalSourceRetired(gen, 'quick-auto');
    fixture.flushFrames();
    assert.ok(fixture.renderState.overlay.sessionLaunchFooterOffset > 0,
      `expected positive footer yield offset during early launch, got ${fixture.renderState.overlay.sessionLaunchFooterOffset}`);
    assert.equal(fixture.renderState.overlay.sessionLaunchFooterOpacity,
      fixture.renderState.overlay.sessionLaunch!.sample.footerOpacity);

    // At 120ms (early flight, before footer yield starts at 180ms): footer stays put at resting right edge.
    now = 8152;
    const flightCb = fixture.frameCallbacks.shift();
    assert.ok(flightCb, 'expected next frame scheduled via postFrameCallback');
    flightCb();
    const flightSample = fixture.renderState.overlay.sessionLaunch!.sample;
    assert.equal(flightSample.phase, 'flight');
    assert.equal(flightSample.pauseOpacity, 0);
    assert.equal(flightSample.footerTranslateX, fixture.renderState.overlay.sessionLaunch!.geometry.footerStart);

    // Crossing 280ms snaps the first dot-hold frame to 280ms (pauseOpacity === 0).
    now = 8322;
    const landingCb = fixture.frameCallbacks.shift();
    assert.ok(landingCb, 'expected dot-hold frame via postFrameCallback');
    landingCb();
    const landing = fixture.renderState.overlay.sessionLaunch!.sample;
    assert.equal(landing.phase, 'dot');
    assert.equal(landing.proxyWidth, 24);
    assert.equal(landing.proxyHeight, 24);
    assert.equal(landing.canonicalSurfaceOpacity, 1);
    assert.equal(landing.leadingOpacity, 0);
    assert.equal(landing.pauseOpacity, 0);
    assert.equal(fixture.renderState.overlay.sessionLaunchFooterOpacity, 1);

    // At 310ms (inside dot hold 280..340ms): pause fades in cleanly after landing.
    now = 8342;
    const pauseCb = fixture.frameCallbacks.shift();
    assert.ok(pauseCb, 'expected pause fade frame via postFrameCallback');
    pauseCb();
    const pausing = fixture.renderState.overlay.sessionLaunch!.sample;
    assert.equal(pausing.phase, 'dot');
    assert.ok(pausing.pauseOpacity > 0 && pausing.pauseOpacity < 1);
    assert.equal(pausing.leadingOpacity, 0);

    // At 420ms (expand phase, 340..500ms): leading snaps visible and footer expands synchronously.
    now = 8452;
    const midCb = fixture.frameCallbacks.shift();
    assert.ok(midCb, 'expected expand-phase frame scheduled via postFrameCallback');
    midCb();
    const midSample = fixture.renderState.overlay.sessionLaunch!.sample;
    assert.equal(midSample.phase, 'expand');
    assert.equal(midSample.leadingOpacity, 1);
    assert.equal(midSample.pauseOpacity, 1);
    assert.equal(fixture.renderState.overlay.sessionLaunchFooterOffset, midSample.footerTranslateX);
    assert.equal(fixture.renderState.overlay.sessionLaunchFooterOpacity, 1);
  } finally {
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('MotionSpec defines 200ms exit timing for reader.session.capsule.exit', () => {
  const exitEntry = motionSpecGet('reader.session.capsule.exit');
  assert.ok(exitEntry, 'MotionSpec must register reader.session.capsule.exit');
  assert.equal(exitEntry.durationMs, 200);
  const param = motionAnimateParam('reader.session.capsule.exit');
  assert.equal(param.duration, 200);
});

test('onSessionStopped drives 200ms reader.session.capsule.exit with footer exit recovery', () => {
  const realDateNow = Date.now;
  let now = 9000;
  Date.now = () => now;
  const motionCalls: string[] = [];
  const state = globalThis['__launchTestState'] as {
    animateParam?: (id: string, reduceMotion: boolean, onFinish?: () => void) => Record<string, unknown>;
  };
  state.animateParam = (id: string, reduceMotion: boolean, onFinish?: () => void) => {
    motionCalls.push(id);
    return motionAnimateParam(reduceMotion ? 'app.motion.reduced.fade' : id, onFinish) as Record<string, unknown>;
  };
  const fixture = createLaunchHostFixture();
  try {
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    now = 9016;
    const gen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(gen, 268, 138);
    fixture.flushFrames();
    now = 9032;
    fixture.host.onOriginalSourceRetired(gen, 'quick-auto');
    fixture.flushFrames(); // First drawable frame anchors the timeline.
    now = 9832;
    fixture.flushFrames();
    assert.equal(fixture.renderState.overlay.sessionLaunch?.sample.finished, true);

    fixture.host.onSessionStopped('autoPage');
    assert.ok(motionCalls.includes('reader.session.capsule.exit'), `expected reader.session.capsule.exit in ${JSON.stringify(motionCalls)}`);
    assert.equal(fixture.exitAnimators.length, 1);
    const animator = fixture.exitAnimators[0]!;
    assert.equal((animator.options as { duration?: number }).duration, 200);
    assert.equal(animator.played, true);
    assert.equal(fixture.renderState.overlay.sessionLaunchFooterExiting, true);
    assert.equal(fixture.renderState.overlay.launchChromeOverlayActive(), true);

    animator.onFrame?.(0.4);
    assert.equal(fixture.renderState.overlay.sessionLaunchStageOpacity, 0.4);
    assert.ok(Math.abs(fixture.renderState.overlay.sessionLaunchFooterExitProgress - 0.6) < 1e-6);

    animator.onFinish?.();
    assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
    assert.equal(fixture.renderState.overlay.sessionLaunchFooterExiting, false);
    assert.equal(fixture.renderState.overlay.sessionLaunchFooterExitProgress, 0);
    assert.equal(fixture.renderState.overlay.sessionLaunchStageOpacity, 1);

    // Stale exitAnimator from a previous stop is cancelled when a new launch starts and ignores late onFrame callbacks
    fixture.renderState.chrome.controlSession = setReaderControlHostPage(
      openReaderControlSession(createReaderControlSessionState(), 0),
      'quickAutoPage',
      { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
    );
    fixture.renderState.chrome.controlSession = { ...fixture.renderState.chrome.controlSession, transition: undefined };
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    now = 9516;
    const nextGen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(nextGen, 268, 138);
    fixture.flushFrames();
    now = 9532;
    fixture.host.onOriginalSourceRetired(nextGen, 'quick-auto');
    fixture.flushFrames(); // First drawable frame anchors the timeline.
    now = 10332;
    fixture.flushFrames();
    fixture.host.onSessionStopped('autoPage');
    const priorAnimator = fixture.exitAnimators[1]!;

    fixture.renderState.chrome.controlSession = setReaderControlHostPage(
      openReaderControlSession(createReaderControlSessionState(), 0),
      'quickAutoPage',
      { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
    );
    fixture.renderState.chrome.controlSession = { ...fixture.renderState.chrome.controlSession, transition: undefined };
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    assert.equal(priorAnimator.cancelled, true, 'prior exit animator must be cancelled on new launch');
    priorAnimator.onFrame?.(0.2);
    assert.equal(fixture.renderState.overlay.sessionLaunchStageOpacity, 1);
    assert.equal(fixture.renderState.overlay.sessionLaunchFooterExitProgress, 0);
  } finally {
    state.animateParam = undefined;
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('reverse handoff invokes restoreControlAfterHandoff at most once per generation across normal ready, timeout fallback, layout reconcile, and reduceMotion for both autoPage and tts', () => {
  const realDateNow = Date.now;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let now = 10000;
  Date.now = () => now;
  let nextTimerId = 1;
  const timers = new Map<number, () => void>();
  globalThis.setTimeout = ((fn: () => void, _delay?: number) => {
    const id = nextTimerId++;
    timers.set(id, fn);
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    timers.delete(id as unknown as number);
  }) as typeof clearTimeout;

  const fixture = createLaunchHostFixture();
  try {
    const setupModuleLaunch = (module: 'autoPage' | 'tts') => {
      const page: ReaderControlPage = module === 'tts' ? 'moduleTts' : 'quickAutoPage';
      const sourceKind = module === 'tts' ? 'quickTts' : 'quickAutoPage';
      const actorId = module === 'tts' ? 'quick-tts' : 'quick-auto';
      let ctrl = setReaderControlHostPage(
        openReaderControlSession(createReaderControlSessionState(), 0),
        page,
        { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
      );
      ctrl = { ...ctrl, transition: undefined };
      fixture.renderState.chrome.controlSession = ctrl;
      if (module === 'tts') {
        fixture.renderState.session.autoPageStatus = 'stopped';
        fixture.renderState.session.ttsState = { ...createReaderTtsState(false), status: 'playing' };
      } else {
        fixture.renderState.session.ttsState = createReaderTtsState(false);
        fixture.renderState.session.autoPageStatus = 'running';
      }
      fixture.host.admitSessionMorphSourceMeasurement(
        new ReaderSessionMorphSourceMeasurement(sourceKind, actorId, 16, 284, 268, 138, 3, 0, 0, 268, 138, 12),
      );
      assert.equal(fixture.host.beginSessionCapsuleMorph(module), true);
      now += 16;
      const gen = fixture.renderState.overlay.sessionLaunch!.generation;
      fixture.host.onLaunchProxyReady(gen, 268, 138);
      fixture.flushFrames();
      now += 16;
      fixture.host.onOriginalSourceRetired(gen, actorId);
      assert.equal(fixture.renderState.overlay.sessionLaunch?.sourceTransfer, 'presenting');
      fixture.flushFrames(); // First drawable frame anchors the timeline.
      now += 780;
      fixture.flushFrames();
      assert.equal(fixture.renderState.overlay.sessionLaunch?.sample.finished, true);
      return gen;
    };

    for (const module of ['autoPage', 'tts'] as const) {
      // 1) Normal onSourceReady path
      const normalGen = setupModuleLaunch(module);
      const revBeforeNormal = fixture.renderState.chrome.controlOpenRevision;
      fixture.restoredPages.length = 0;
      fixture.host.cancel('openControl');
      assert.equal(fixture.renderState.overlay.sessionLaunch?.ownership, 'handoffPending');
      assert.equal(fixture.renderState.chrome.controlOpenRevision, revBeforeNormal + 1);
      fixture.host.onSourceReady(normalGen, module === 'tts' ? 'quick-tts' : 'quick-auto');
      assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
      assert.equal(fixture.renderState.chrome.controlOpenRevision, revBeforeNormal + 1);
      assert.equal(fixture.restoredPages.length, 1);

      // 2) Timeout fallback path (deadlineTimer fires because real bar did not report ready in time)
      setupModuleLaunch(module);
      const revBeforeTimeout = fixture.renderState.chrome.controlOpenRevision;
      fixture.restoredPages.length = 0;
      timers.clear();
      fixture.host.cancel('openControl');
      assert.equal(fixture.renderState.overlay.sessionLaunch?.ownership, 'handoffPending');
      assert.equal(fixture.renderState.chrome.controlOpenRevision, revBeforeTimeout + 1);
      assert.equal(timers.size, 1, `expected handoff deadline timer for ${module}`);
      const [timeoutFn] = [...timers.values()];
      timers.clear();
      timeoutFn();
      assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
      assert.equal(
        fixture.renderState.chrome.controlOpenRevision,
        revBeforeTimeout + 1,
        `${module} timeout fallback must NOT increment controlOpenRevision a second time`,
      );
      assert.equal(fixture.restoredPages.length, 1);

      // 3) Mid-handoff reconcileLayout path
      setupModuleLaunch(module);
      const revBeforeLayout = fixture.renderState.chrome.controlOpenRevision;
      fixture.restoredPages.length = 0;
      fixture.host.cancel('openControl');
      assert.equal(fixture.renderState.chrome.controlOpenRevision, revBeforeLayout + 1);
      fixture.setLayoutSignature(`720x1000:paged:tablet:${module}`);
      fixture.host.reconcileLayout();
      assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
      assert.equal(
        fixture.renderState.chrome.controlOpenRevision,
        revBeforeLayout + 1,
        `${module} reconcileLayout during handoffPending must NOT increment controlOpenRevision a second time`,
      );
      assert.equal(fixture.restoredPages.length, 1);

      // 4) Mid-handoff reduceMotion toggle path
      fixture.setReduceMotion(false);
      setupModuleLaunch(module);
      const revBeforeReduce = fixture.renderState.chrome.controlOpenRevision;
      fixture.restoredPages.length = 0;
      fixture.host.cancel('openControl');
      assert.equal(fixture.renderState.chrome.controlOpenRevision, revBeforeReduce + 1);
      fixture.setReduceMotion(true);
      fixture.host.onReduceMotionChanged();
      assert.equal(fixture.renderState.overlay.sessionLaunch, undefined);
      assert.equal(
        fixture.renderState.chrome.controlOpenRevision,
        revBeforeReduce + 1,
        `${module} reduceMotion toggle during handoffPending must NOT increment controlOpenRevision a second time`,
      );
      assert.equal(fixture.restoredPages.length, 1);
      fixture.setReduceMotion(false);
    }
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('settled launch preserves footer capsule footprint and keeps autoPage/tts priority identical to sessionCapsuleType', () => {
  const realDateNow = Date.now;
  let now = 20_000;
  Date.now = () => now;
  const fixture = createLaunchHostFixture();
  try {
    // (a) Initial idle state reserves nothing.
    assert.deepEqual(fixture.renderState.activeSessionCapsuleFootprint(), { visible: false, width: 0, height: 0 });

    // Takeover state: autoPage running while tts is paused -> both owners must agree on 'autoPage'.
    fixture.renderState.session.autoPageStatus = 'running';
    fixture.renderState.session.ttsState = { ...createReaderTtsState(false), status: 'paused' };
    assert.equal(fixture.renderState.activePlaybackCapsuleKind(), 'autoPage');
    assert.equal(fixture.host.sessionCapsuleType(), 'autoPage');

    // (e) Mismatched standing measurement ('tts') must be rejected while 'autoPage' is active.
    fixture.renderState.chrome.sessionCapsuleMeasurement = { kind: 'tts', identity: 'stale-tts', width: 94, height: 24 };
    assert.deepEqual(fixture.renderState.activeSessionCapsuleFootprint(), { visible: false, width: 0, height: 0 });
    fixture.renderState.chrome.sessionCapsuleMeasurement = undefined;

    // Launch autoPage and settle past 760ms with no standing sessionCapsuleMeasurement yet.
    assert.equal(fixture.host.beginSessionCapsuleMorph('autoPage'), true);
    now += 16;
    const gen = fixture.renderState.overlay.sessionLaunch!.generation;
    fixture.host.onLaunchProxyReady(gen, 268, 138);
    fixture.flushFrames();
    now += 16;
    fixture.host.onOriginalSourceRetired(gen, 'quick-auto');
    fixture.flushFrames(); // Anchor t=0 on first drawable frame.

    // (c) Mid-flight exitPending keeps reservation while sample.finished === false.
    const inflight = fixture.renderState.overlay.sessionLaunch!;
    fixture.renderState.overlay.sessionLaunch = { ...inflight, ownership: 'exitPending' };
    assert.deepEqual(fixture.renderState.activeSessionCapsuleFootprint(), { visible: true, width: 96, height: 24 });
    fixture.renderState.overlay.sessionLaunch = inflight;

    now += 800;
    fixture.flushFrames();

    // (b) Settled stage without standing measurement reserves paintHeight (24), not targetHeight (44).
    const settled = fixture.renderState.overlay.sessionLaunch!;
    assert.equal(settled.sample.finished, true);
    assert.equal(fixture.renderState.overlay.launchChromeOverlayActive(), false);
    assert.equal(fixture.renderState.chrome.sessionCapsuleMeasurement, undefined);
    assert.deepEqual(fixture.renderState.activeSessionCapsuleFootprint(), { visible: true, width: 96, height: 24 });

    // Settled exitPending with footerExiting === false releases stage reservation.
    fixture.renderState.overlay.sessionLaunch = { ...settled, ownership: 'exitPending' };
    assert.deepEqual(fixture.renderState.activeSessionCapsuleFootprint(), { visible: false, width: 0, height: 0 });

    // (d) sessionLaunchFooterExiting keeps reservation from footer capsule dimensions.
    fixture.renderState.overlay.sessionLaunch = undefined;
    fixture.renderState.overlay.sessionLaunchFooterExiting = true;
    fixture.renderState.overlay.sessionLaunchFooterCapsuleWidth = 98;
    fixture.renderState.overlay.sessionLaunchFooterCapsuleHeight = 24;
    assert.deepEqual(fixture.renderState.activeSessionCapsuleFootprint(), { visible: true, width: 98, height: 24 });
    fixture.renderState.overlay.sessionLaunchFooterExiting = false;

    // (f) Matching standing measurement is accepted once active kind matches.
    fixture.renderState.chrome.sessionCapsuleMeasurement = { kind: 'autoPage', identity: 'live-auto', width: 102, height: 26 };
    assert.deepEqual(fixture.renderState.activeSessionCapsuleFootprint(), { visible: true, width: 102, height: 26 });

    // (g) Stopping playback releases reservation even if a stale measurement remains.
    fixture.renderState.session.autoPageStatus = 'stopped';
    fixture.renderState.session.ttsState = createReaderTtsState(false);
    assert.deepEqual(fixture.renderState.activeSessionCapsuleFootprint(), { visible: false, width: 0, height: 0 });
  } finally {
    Date.now = realDateNow;
    fixture.cleanup();
  }
});

test('crisp 500ms timeline removes blur, keeps pause strictly after 280ms dot landing, and yields footer near landing', () => {
  for (const kind of ['quickAutoPage', 'quickTts'] as const) {
    const geometry = buildReaderSessionLaunchGeometry({
      source: {
        kind, actorId: kind, left: 36, top: 537, width: 264, height: kind === 'quickTts' ? 66 : 104,
        revision: 1, visibleLeft: 0, visibleTop: 0, visibleRight: 264, visibleBottom: kind === 'quickTts' ? 66 : 104,
        cornerRadius: kind === 'quickTts' ? 9 : 8,
      },
      fixedIsland: true,
      targetLeft: kind === 'quickTts' ? 271 : 269,
      targetTop: 797,
      topBarExitDistance: 73,
      dockExitDistance: 348.557,
    });
    assert.ok(geometry);
    const planBCurves = {
      flight: (p: number): number => nativeBezier(p, 0.4, 0.2),
      controlsExit: (p: number): number => nativeBezier(p, 0.42, 1),
      expand: standard,
      easeOut: (p: number): number => nativeBezier(p, 0, 0.58),
      easeInOut: (p: number): number => nativeBezier(p, 0.42, 0.58),
    };

    const s0 = sampleReaderSessionLaunch(0, geometry, planBCurves, false);
    assert.equal(s0.phase, 'flight');
    assert.equal(s0.sharpOpacity, 1);
    assert.equal(s0.blurOpacity, 0);
    assert.equal(s0.sourceBlurRadius, 0);
    assert.equal(s0.controlsPresented, true);
    assert.equal(s0.dockOffsetY, 0);
    assert.equal(s0.topBarOffsetY, 0);
    assert.equal(s0.immersiveOpacity, 0);
    assert.equal(s0.footerTranslateX, geometry.footerStart);

    // Footer stays put until the shrinking circle approaches landing (180ms).
    const s170 = sampleReaderSessionLaunch(170, geometry, planBCurves, false);
    assert.equal(s170.footerTranslateX, geometry.footerStart);
    assert.equal(s170.pauseOpacity, 0);

    const s200 = sampleReaderSessionLaunch(200, geometry, planBCurves, false);
    assert.equal(s200.controlsPresented, false);
    assert.equal(s200.sourceNeeded, true);
    assert.equal(s200.dockOffsetY, geometry.dockExitDistance);
    assert.equal(s200.topBarOffsetY, -geometry.topBarExitDistance);
    assert.ok(s200.footerTranslateX < geometry.footerStart && s200.footerTranslateX > geometry.footerDot);
    assert.equal(s200.pauseOpacity, 0);

    const s280 = sampleReaderSessionLaunch(280, geometry, planBCurves, false);
    assert.equal(s280.phase, 'dot');
    assert.equal(s280.proxyWidth, 24);
    assert.equal(s280.proxyHeight, 24);
    assert.equal(s280.sourceNeeded, false);
    assert.equal(s280.canonicalSurfaceOpacity, 1);
    assert.equal(s280.pauseOpacity, 0);
    assert.equal(s280.leadingOpacity, 0);
    assert.equal(s280.sourceBlurRadius, 0);

    const s340 = sampleReaderSessionLaunch(340, geometry, planBCurves, false);
    assert.equal(s340.phase, 'expand');
    assert.equal(s340.proxyWidth, 24);
    assert.equal(s340.expansion, 0);
    assert.equal(s340.pauseOpacity, 1);
    assert.equal(s340.leadingOpacity, 1);
    assert.equal(s340.footerTranslateX, s280.footerTranslateX);

    const s420 = sampleReaderSessionLaunch(420, geometry, planBCurves, false);
    assert.equal(s420.phase, 'expand');
    assert.equal(s420.leadingOpacity, 1);
    assert.ok(s420.proxyWidth > 24 && s420.proxyWidth < geometry.capsuleWidth);
    assert.ok(Math.abs((s420.proxyLeft + s420.proxyWidth) - (geometry.dotLeft + 24)) < 1e-6);
    assert.ok(s420.footerTranslateX <= s420.proxyLeft - geometry.targetLeft + 1e-6);

    const s500 = sampleReaderSessionLaunch(500, geometry, planBCurves, false);
    assert.equal(s500.phase, 'settled');
    assert.equal(s500.finished, true);
    assert.equal(s500.proxyWidth, geometry.capsuleWidth);
    assert.equal(s500.proxyLeft, geometry.targetLeft);
    assert.equal(s500.footerTranslateX, 0);
    assert.equal(s500.blurOpacity, 0);

    // Continuity invariant across the entire 500ms curve: never dips below 0.5 opacity and never blurs.
    for (let ms = 0; ms <= 500; ms++) {
      const sample = sampleReaderSessionLaunch(ms, geometry, planBCurves, false);
      assert.equal(sample.sourceBlurRadius, 0);
      assert.equal(sample.blurOpacity, 0);
      if (ms < 280) assert.equal(sample.pauseOpacity, 0);
      assert.ok(Math.max(sample.sharpOpacity, sample.canonicalSurfaceOpacity) >= 0.5,
        `${kind} opacity dip at ${ms}ms: sharp=${sample.sharpOpacity} surface=${sample.canonicalSurfaceOpacity}`);
    }
  }
});
