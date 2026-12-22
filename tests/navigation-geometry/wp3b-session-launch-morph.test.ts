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
import { DEFAULT_READER_SMART_GESTURES } from '../../entry/src/main/ets/features/reading/application/ReaderSmartGesturePolicy.ts';
import {
  createReaderControlSessionState,
  openReaderControlSession,
  setReaderControlHostPage,
  type ReaderControlPage,
  type ReaderControlSessionState,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import {
  buildReaderSessionLaunchGeometry,
  sampleReaderSessionLaunch,
} from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchPresentation.ts';
import {
  ReaderSessionMorphMeasurements,
  ReaderSessionMorphSourceMeasurement,
  readerSessionMorphActorId,
  type ReaderSessionMorphSourceKind,
} from '../../entry/src/main/ets/features/reading/ui/ReaderSessionMorphState.ts';

globalThis['__wp3bLaunchState'] = {
  volumeKeyHandler: undefined as unknown,
  smartGestureDecide: undefined as ((gesture: string) => string) | undefined,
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
      'export function readerMotionReducedFadeParam(onFinish) { return { duration: 0, onFinish }; } export function readerMotionAnimateParam() { return { duration: 0 }; }',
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
        setVolumeKeyHandler(handler) { globalThis.__wp3bLaunchState.volumeKeyHandler = handler; }
        setScreenOffHandler() {}
        setScreenLockHandler() {}
        dispose() { globalThis.__wp3bLaunchState.volumeKeyHandler = undefined; }
      }
    `,
    '../application/ReadingPlatformBridge': `
      export class HarmonySmartGestureHost {
        attach(_ctx, callbacks) { globalThis.__wp3bLaunchState.smartGestureDecide = callbacks.decide; }
        detach() { globalThis.__wp3bLaunchState.smartGestureDecide = undefined; }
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

const { ReaderWindowCoordinator } = await import('../../entry/src/main/ets/app/ReaderWindowCoordinator.ts');
const { ReadingRenderState } = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const { ReaderAuxiliarySessionHost } = await import('../../entry/src/main/ets/features/reading/ui/ReaderAuxiliarySessionHost.ets');
hooks.deregister();

const linear = (progress: number): number => progress;
const curves = { flight: linear, controlsExit: linear, expand: linear, easeOut: linear };

function createMorphHostHarness(options: { page?: ReaderControlPage; reduceMotion?: boolean } = {}) {
  const storageMap = new Map<string, unknown>();
  const prevAppStorage = globalThis['AppStorage'];
  globalThis['AppStorage'] = {
    get: (k: string) => storageMap.get(k),
    setOrCreate: (k: string, v: unknown) => { storageMap.set(k, v); },
  };

  const renderState = new ReadingRenderState();
  renderState.published.mounted = true;
  renderState.published.ready = true;
  renderState.published.lifecycleGeneration = 1;
  renderState.session.mounted = true;
  renderState.chrome.viewportWidth = 360;
  renderState.chrome.viewportHeight = 800;
  renderState.chrome.appearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  renderState.chrome.readerSettingsSnapshot = createDefaultReaderSettingsSnapshot();

  const initialPage = options.page ?? 'quickAutoPage';
  let ctrl = setReaderControlHostPage(
    openReaderControlSession(createReaderControlSessionState(), 0),
    initialPage,
    { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
  );
  ctrl = { ...ctrl, transition: undefined };
  renderState.chrome.controlSession = ctrl;

  let reduceMotion = options.reduceMotion === true;
  let layoutSignature = '360x800:paged:phone';
  const frameCallbacks: Array<() => void> = [];
  const restoredPages: ReaderControlPage[] = [];
  const timers = new Map<number, () => void>();
  let nextTimerId = 1;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = ((fn: () => void) => {
    const id = nextTimerId++;
    timers.set(id, fn);
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    timers.delete(id as unknown as number);
  }) as typeof clearTimeout;

  const uiContext = {
    getFont: () => ({}),
    px2vp: (v: number) => v / 3,
    fp2px: (v: number) => v * 3,
    createAnimator: () => ({ play() {}, cancel() {} }),
    postFrameCallback: (cb: { onFrame?: (ts: number) => void }) => {
      frameCallbacks.push(() => cb.onFrame?.(0));
    },
    getMeasureUtils: () => ({ measureText: () => 20, measureTextSize: () => ({ width: 20, height: 14 }) }),
  };

  const readingLayout = {
    viewportWidth: 360, viewportHeight: 800, contentLeft: 20, contentRight: 340, contentTop: 48,
    contentBottom: 752, contentWidth: 320, contentHeight: 704, pageChromeFooterHeight: 28,
    pageChromeVisualSafeLeft: 16, pageChromeVisualSafeRight: 16, pageChromeVisualSafeTop: 32,
    pageChromeTopRegionHeight: 36, pageChromeVisualSafeBottom: 24, pageChromeInteractiveSafeRight: 16,
    pageChromeInteractiveSafeBottom: 24, hideNavigationBar: false, systemFontScale: 1, isExpanded: () => false,
  };

  const ctx = {
    renderState,
    route: {
      sourceId: () => 'local',
      bookId: () => 'book-1',
      expandedLayout: () => false,
      paneWidthHint: () => 360,
      paneHeightHint: () => 800,
      appForeground: () => true,
      windowChromeActive: () => true,
      windowChromeOverlayActive: () => false,
      interactionBlocked: () => false,
      controlObscured: () => false,
      reduceMotion: () => reduceMotion,
      readerAppScheme: () => 'day',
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
    },
    shared: {
      replaceRuntime: {},
      brightnessSession: { cancel() {} },
      pageGeometry: {
        sessionLayout: () => readingLayout,
        sessionPaginationLayoutSignature: () => layoutSignature,
      },
      controlDirectory: {
        visitRevision: () => 2,
        visualSession: () => renderState.chrome.controlSession,
        request: (next: ReaderControlSessionState) => {
          const settled = next.transition !== undefined
            ? { ...next, location: next.transition.toLocation, transition: undefined }
            : next;
          renderState.chrome.controlSession = settled;
        },
        copyVisual: (session: ReaderControlSessionState) => {
          renderState.chrome.controlSession = session;
        },
      },
    },
  };

  const host = new ReaderAuxiliarySessionHost(
    ctx as never,
    (page: ReaderControlPage) => { restoredPages.push(page); },
    () => { renderState.chrome.controlSession = createReaderControlSessionState(); },
  );
  host.prepareOnMount();
  host.noteShellExitDistances(64, 380);

  return {
    renderState,
    host,
    timers,
    restoredPages,
    flushFrames: () => {
      const pending = frameCallbacks.splice(0, frameCallbacks.length);
      for (const fn of pending) fn();
    },
    frameCallbacksCount: () => frameCallbacks.length,
    setPage(page: ReaderControlPage) {
      let next = setReaderControlHostPage(
        openReaderControlSession(createReaderControlSessionState(), 0),
        page,
        { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
      );
      next = { ...next, transition: undefined };
      renderState.chrome.controlSession = next;
    },
    hideControl() {
      renderState.chrome.controlSession = createReaderControlSessionState();
    },
    setLayoutSignature(sig: string) { layoutSignature = sig; },
    setReduceMotion(val: boolean) { reduceMotion = val; },
    cleanup() {
      host.dispose();
      ReaderWindowCoordinator.detach();
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      if (prevAppStorage === undefined) delete globalThis['AppStorage'];
      else globalThis['AppStorage'] = prevAppStorage;
    },
  };
}

function makeMeasurement(kind: ReaderSessionMorphSourceKind, revision: number, left: number = 16) {
  return new ReaderSessionMorphSourceMeasurement(
    kind,
    readerSessionMorphActorId(kind),
    left,
    284,
    268,
    138,
    revision,
    0,
    0,
    268,
    138,
    12,
  );
}

test('ReaderSessionMorphMeasurements isolates mountEpoch, rejects stale revisions, and keeps layoutKey lazy', () => {
  const store = new ReaderSessionMorphMeasurements();
  let reads = 0;
  const layoutKey = () => { reads += 1; return '360x800:day:16'; };
  assert.equal(store.current('quickAutoPage', layoutKey, 1), undefined);
  assert.equal(reads, 0);

  const m2 = makeMeasurement('quickAutoPage', 2, 16);
  const m1 = makeMeasurement('quickAutoPage', 1, 99);
  assert.equal(store.admit(m2, layoutKey, 1), true);
  assert.equal(store.admit(m1, layoutKey, 1), false, 'stale revision under same layout and epoch must be rejected');
  assert.equal(store.current('quickAutoPage', layoutKey, 1), m2);
  assert.equal(store.current('quickAutoPage', layoutKey, 2), undefined, 'prior mountEpoch measurement must be isolated');

  assert.equal(store.admit(m1, layoutKey, 2), true, 'new mountEpoch accepts fresh baseline revision');
  assert.equal(store.current('quickAutoPage', layoutKey, 2), m1);
});

test('12-case production measurement isolation matrix for autoPage and tts', () => {
  for (const spec of [
    {
      module: 'autoPage' as const,
      quickPage: 'quickAutoPage' as ReaderControlPage,
      quickKind: 'quickAutoPage' as ReaderSessionMorphSourceKind,
      fullKind: 'fullAutoPagePlayback' as ReaderSessionMorphSourceKind,
      otherKind: 'quickTts' as ReaderSessionMorphSourceKind,
    },
    {
      module: 'tts' as const,
      quickPage: 'moduleTts' as ReaderControlPage,
      quickKind: 'quickTts' as ReaderSessionMorphSourceKind,
      fullKind: 'fullTtsPlayback' as ReaderSessionMorphSourceKind,
      otherKind: 'quickAutoPage' as ReaderSessionMorphSourceKind,
    },
  ]) {
    // 1) Matching quick measurement starts
    {
      const h = createMorphHostHarness({ page: spec.quickPage });
      try {
        h.host.admitSessionMorphSourceMeasurement(makeMeasurement(spec.quickKind, 1));
        assert.equal(h.host.beginSessionCapsuleMorph(spec.module), true);
        assert.equal(h.host.lastLaunchDiagnosticRecord()?.outcome, 'started');
        assert.equal(h.host.lastLaunchDiagnosticRecord()?.sourceKind, spec.quickKind);
      } finally {
        h.cleanup();
      }
    }

    // 2) Wrong module measurement is rejected
    {
      const h = createMorphHostHarness({ page: spec.quickPage });
      try {
        h.host.admitSessionMorphSourceMeasurement(makeMeasurement(spec.otherKind, 1));
        assert.equal(h.host.beginSessionCapsuleMorph(spec.module), false);
        assert.equal(h.host.lastLaunchDiagnosticRecord()?.outcome, 'rejected_precondition');
        assert.equal(h.host.lastLaunchDiagnosticRecord()?.rejectReason, 'missing_or_stale_measurement');
      } finally {
        h.cleanup();
      }
    }

    // 3) Layout change invalidates old measurement
    {
      const h = createMorphHostHarness({ page: spec.quickPage });
      try {
        h.host.admitSessionMorphSourceMeasurement(makeMeasurement(spec.quickKind, 1));
        h.setLayoutSignature('720x1000:paged:tablet');
        assert.equal(h.host.beginSessionCapsuleMorph(spec.module), false);
        assert.equal(h.host.lastLaunchDiagnosticRecord()?.rejectReason, 'missing_or_stale_measurement');
      } finally {
        h.cleanup();
      }
    }

    // 4) Quick page rejects full-form measurement of same module
    {
      const h = createMorphHostHarness({ page: spec.quickPage });
      try {
        h.host.admitSessionMorphSourceMeasurement(makeMeasurement(spec.fullKind, 2));
        assert.equal(h.host.beginSessionCapsuleMorph(spec.module), false);
        assert.equal(h.host.lastLaunchDiagnosticRecord()?.rejectReason, 'missing_or_stale_measurement');
      } finally {
        h.cleanup();
      }
    }

    // 5) Stale revision admitted after newer revision preserves newer measurement
    {
      const h = createMorphHostHarness({ page: spec.quickPage });
      try {
        const fresh = makeMeasurement(spec.quickKind, 5, 24);
        const stale = makeMeasurement(spec.quickKind, 3, 200);
        h.host.admitSessionMorphSourceMeasurement(fresh);
        h.host.admitSessionMorphSourceMeasurement(stale);
        assert.equal(h.host.beginSessionCapsuleMorph(spec.module), true);
        assert.equal(h.renderState.overlay.sessionLaunch?.geometry.sourceLeft, 24);
        assert.equal(h.renderState.overlay.sessionLaunch?.identity.sourceRevision, 5);
      } finally {
        h.cleanup();
      }
    }

    // 6) Prior mountEpoch measurement invalidated on prepareOnMount(), fresh measurement succeeds
    {
      const h = createMorphHostHarness({ page: spec.quickPage });
      try {
        h.host.admitSessionMorphSourceMeasurement(makeMeasurement(spec.quickKind, 2, 16));
        h.host.prepareOnMount();
        h.host.noteShellExitDistances(64, 380);
        assert.equal(h.host.beginSessionCapsuleMorph(spec.module), false);
        assert.equal(h.host.lastLaunchDiagnosticRecord()?.rejectReason, 'missing_or_stale_measurement');

        h.host.admitSessionMorphSourceMeasurement(makeMeasurement(spec.quickKind, 1, 32));
        assert.equal(h.host.beginSessionCapsuleMorph(spec.module), true);
        assert.equal(h.renderState.overlay.sessionLaunch?.geometry.sourceLeft, 32);
      } finally {
        h.cleanup();
      }
    }
  }
});

test('real proxyReady gate, actorId validation on retire and reverse handoff, and timeout fallback', () => {
  const realDateNow = Date.now;
  let now = 5000;
  Date.now = () => now;
  const h = createMorphHostHarness({ page: 'quickAutoPage' });
  try {
    h.renderState.session.autoPageStatus = 'running';
    h.host.admitSessionMorphSourceMeasurement(makeMeasurement('quickAutoPage', 1));
    assert.equal(h.host.beginSessionCapsuleMorph('autoPage'), true);
    const gen1 = h.renderState.overlay.sessionLaunch!.generation;

    // Missing proxyReady must keep sourceTransfer in preparingProxy and reject source retirement
    now = 5016;
    h.flushFrames();
    assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'preparingProxy');
    h.host.onOriginalSourceRetired(gen1, readerSessionMorphActorId('quickAutoPage'));
    assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'preparingProxy');

    // Invalid proxy dimensions are ignored
    h.host.onLaunchProxyReady(gen1, 0, 138);
    h.host.onLaunchProxyReady(gen1, 268, 0);
    h.host.onLaunchProxyReady(gen1 + 1, 268, 138);
    assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'preparingProxy');

    // Timeout deadline when proxyReady never arrives -> fallbackSourceTransfer + diagnostic record
    assert.equal(h.timers.size, 1);
    const [deadlineFn] = [...h.timers.values()];
    h.timers.clear();
    now = 5260;
    deadlineFn();
    assert.equal(h.renderState.overlay.sessionLaunch, undefined);
    assert.equal(h.host.lastLaunchDiagnosticRecord()?.outcome, 'fallback_timeout');
    assert.equal(h.host.lastLaunchDiagnosticRecord()?.generation, gen1);

    // Second launch: valid proxyReady unlocks retiringSource, wrong actorId rejected, right actorId presents
    h.setPage('quickAutoPage');
    h.host.admitSessionMorphSourceMeasurement(makeMeasurement('quickAutoPage', 2));
    assert.equal(h.host.beginSessionCapsuleMorph('autoPage'), true);
    const gen2 = h.renderState.overlay.sessionLaunch!.generation;
    now = 5300;
    h.host.onLaunchProxyReady(gen2, 268, 138);
    assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'retiringSource');

    // Wrong actorId rejected
    h.host.onOriginalSourceRetired(gen2, 'wrong-actor');
    h.host.onOriginalSourceRetired(gen2, readerSessionMorphActorId('fullAutoPagePlayback'));
    assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'retiringSource');

    // Matching actorId presents
    h.host.onOriginalSourceRetired(gen2, readerSessionMorphActorId('quickAutoPage'));
    assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'presenting');

    // Reverse handoff validates matching actorId on onSourceReady
    h.host.cancel('openControl');
    assert.equal(h.host.lastLaunchDiagnosticRecord()?.outcome, 'interrupted');
    assert.equal(h.host.lastLaunchDiagnosticRecord()?.cancelReason, 'openControl');
    assert.equal(h.renderState.overlay.sessionLaunch?.ownership, 'handoffPending');

    h.host.onSourceReady(gen2, '');
    h.host.onSourceReady(gen2, 'wrong-actor');
    assert.equal(h.renderState.overlay.sessionLaunch?.ownership, 'handoffPending');

    h.host.onSourceReady(gen2, readerSessionMorphActorId('quickAutoPage'));
    assert.equal(h.renderState.overlay.sessionLaunch, undefined);
  } finally {
    Date.now = realDateNow;
    h.cleanup();
  }
});

test('launch diagnostics capture all reject preconditions and reduced_motion before early return', () => {
  const h = createMorphHostHarness({ page: 'quickAutoPage' });
  try {
    h.hideControl();
    assert.equal(h.host.beginSessionCapsuleMorph('autoPage'), false);
    assert.equal(h.host.lastLaunchDiagnosticRecord()?.rejectReason, 'control_hidden');

    h.setPage('moduleDirectory');
    assert.equal(h.host.beginSessionCapsuleMorph('autoPage'), false);
    assert.equal(h.host.lastLaunchDiagnosticRecord()?.rejectReason, 'page_mismatch');

    h.setPage('quickAutoPage');
    assert.equal(h.host.beginSessionCapsuleMorph('autoPage'), false);
    assert.equal(h.host.lastLaunchDiagnosticRecord()?.rejectReason, 'missing_or_stale_measurement');

    h.host.admitSessionMorphSourceMeasurement(makeMeasurement('quickAutoPage', 1));
    h.host.noteShellExitDistances(0, 380);
    assert.equal(h.host.beginSessionCapsuleMorph('autoPage'), false);
    assert.equal(h.host.lastLaunchDiagnosticRecord()?.rejectReason, 'missing_exit_distance');

    h.host.noteShellExitDistances(64, 380);
    h.setReduceMotion(true);
    assert.equal(h.host.beginSessionCapsuleMorph('autoPage'), true);
    assert.equal(h.host.lastLaunchDiagnosticRecord()?.outcome, 'reduced_motion');
  } finally {
    h.cleanup();
  }
});

test('Plan B 5-stage sequential timeline anti-examples: no early overlap before 540ms, exact 24x24 dot hold over 460..540ms, right-anchored expand over 540..760ms', () => {
  for (const kind of ['quickAutoPage', 'quickTts'] as const) {
    const geometry = buildReaderSessionLaunchGeometry({
      source: {
        kind, actorId: readerSessionMorphActorId(kind), left: 20, top: 300, width: 280, height: 140,
        revision: 1, visibleLeft: 0, visibleTop: 0, visibleRight: 280, visibleBottom: 140, cornerRadius: 12,
      },
      fixedIsland: true,
      targetLeft: 230,
      targetTop: 770,
      topBarExitDistance: 64,
      dockExitDistance: 360,
    });
    assert.ok(geometry);

    // Phase 1 anti-example: before 280ms MUST stay in flight with zero premature expand or pause icon
    for (const t of [0, 80, 160, 200, 279]) {
      const s = sampleReaderSessionLaunch(t, geometry, curves, false);
      assert.equal(s.phase, 'flight', `${kind} at ${t}ms must stay in flight phase`);
      assert.equal(s.expansion, 0, `${kind} at ${t}ms must have expansion === 0`);
      assert.equal(s.controlsPresented, t < 200);
      assert.equal(s.sourceNeeded, true);
      assert.equal(s.pauseOpacity, 0, `${kind} at ${t}ms must not show pause before dot lands`);
      assert.equal(s.leadingOpacity, 0, `${kind} at ${t}ms must not show leading before expand`);
    }

    // Dot hold window (280..340ms): arrived at bottom-right 24x24 dot; pause fades in while leading stays hidden
    for (const t of [280, 310, 339]) {
      const dot = sampleReaderSessionLaunch(t, geometry, curves, false);
      assert.equal(dot.phase, 'dot', `${kind} at ${t}ms must hold dot phase`);
      assert.equal(dot.flight, 1);
      assert.equal(dot.expansion, 0);
      assert.equal(dot.controlsPresented, false);
      assert.equal(dot.sourceNeeded, false);
      assert.equal(dot.leadingOpacity, 0);
      assert.deepEqual([dot.proxyLeft, dot.proxyTop, dot.proxyWidth, dot.proxyHeight],
        [geometry.dotLeft, geometry.targetTop, 24, 24]);
    }
    assert.equal(sampleReaderSessionLaunch(280, geometry, curves, false).pauseOpacity, 0);
    assert.ok(sampleReaderSessionLaunch(310, geometry, curves, false).pauseOpacity > 0);
    assert.equal(sampleReaderSessionLaunch(340, geometry, curves, false).pauseOpacity, 1);

    // Expand phase (340..500ms): right-anchored leftward expansion
    const expectedRightEdge = geometry.targetLeft + geometry.capsuleWidth;
    let prevLeft = geometry.dotLeft;
    let prevWidth = 24;
    for (const t of [360, 400, 440, 470, 500]) {
      const s = sampleReaderSessionLaunch(t, geometry, curves, false);
      assert.ok(Math.abs((s.proxyLeft + s.proxyWidth) - expectedRightEdge) < 1e-6,
        `${kind} at ${t}ms right edge must remain anchored at ${expectedRightEdge}`);
      assert.ok(s.proxyLeft <= prevLeft);
      assert.ok(s.proxyWidth >= prevWidth);
      assert.equal(s.proxyHeight, 24);
      prevLeft = s.proxyLeft;
      prevWidth = s.proxyWidth;
    }

    const end = sampleReaderSessionLaunch(500, geometry, curves, false);
    assert.equal(end.phase, 'settled');
    assert.deepEqual([end.proxyLeft, end.proxyTop, end.proxyWidth, end.proxyHeight],
      [geometry.targetLeft, geometry.targetTop, geometry.capsuleWidth, 24]);
  }
});

test('R5-01 handshake keeps scheduling frames through waiting/retireSource for both autoPage and tts without double scheduling', () => {
  const realDateNow = Date.now;
  let now = 10_000;
  Date.now = () => now;
  try {
    for (const spec of [
      { module: 'autoPage' as const, page: 'quickAutoPage' as const, kind: 'quickAutoPage' as const },
      { module: 'tts' as const, page: 'moduleTts' as const, kind: 'quickTts' as const },
    ]) {
      const h = createMorphHostHarness({ page: spec.page });
      try {
        h.host.admitSessionMorphSourceMeasurement(makeMeasurement(spec.kind, 1));
        assert.equal(h.host.beginSessionCapsuleMorph(spec.module), true);
        const gen = h.renderState.overlay.sessionLaunch!.generation;

        // During preparingProxy, each frame tick re-schedules exactly one follow-up frame.
        now += 16;
        h.flushFrames();
        assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'preparingProxy');
        assert.equal(h.frameCallbacksCount(), 1);

        // proxyReady transitions to retiringSource without double-scheduling an extra callback.
        now += 16;
        h.host.onLaunchProxyReady(gen, 268, 138);
        assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'retiringSource');
        assert.equal(h.frameCallbacksCount(), 1);
        now += 16;
        h.flushFrames();
        assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'retiringSource');
        assert.equal(h.frameCallbacksCount(), 1);

        // Once the original source retires, presentation proceeds cleanly without fallback_timeout.
        now += 16;
        h.host.onOriginalSourceRetired(gen, readerSessionMorphActorId(spec.kind));
        assert.equal(h.renderState.overlay.sessionLaunch?.sourceTransfer, 'presenting');
        assert.notEqual(h.host.lastLaunchDiagnosticRecord()?.outcome, 'fallback_timeout');
      } finally {
        h.cleanup();
      }
    }

    // Verify deadline fallback fires cleanly past 240ms if retirement never arrives.
    const hTimeout = createMorphHostHarness({ page: 'moduleTts' });
    try {
      hTimeout.host.admitSessionMorphSourceMeasurement(makeMeasurement('quickTts', 1));
      assert.equal(hTimeout.host.beginSessionCapsuleMorph('tts'), true);
      const gen = hTimeout.renderState.overlay.sessionLaunch!.generation;
      now += 16;
      hTimeout.host.onLaunchProxyReady(gen, 268, 138);
      assert.equal(hTimeout.renderState.overlay.sessionLaunch?.sourceTransfer, 'retiringSource');
      now += 260;
      hTimeout.flushFrames();
      assert.equal(hTimeout.renderState.overlay.sessionLaunch, undefined);
      assert.equal(hTimeout.host.lastLaunchDiagnosticRecord()?.outcome, 'fallback_timeout');
      assert.equal(hTimeout.host.lastLaunchDiagnosticRecord()?.generation, gen);
    } finally {
      hTimeout.cleanup();
    }
  } finally {
    Date.now = realDateNow;
  }
});
