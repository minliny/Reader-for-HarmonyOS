import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  ReaderControlFactDelivery,
  advanceReaderControlSession,
  createReaderControlSessionState,
  dismissReaderControlSession,
  openReaderControlSession,
  readerControlHostClosing,
  readerControlHostVisible,
  setReaderControlHostPage,
  type ReaderControlFactWatch,
  type ReaderControlIntent,
  type ReaderControlPage,
  type ReaderControlPanelFacts,
  type ReaderControlSessionState,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import { createDefaultReaderAppearanceSnapshot } from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import { createDefaultReaderSettingsSnapshot } from '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts';
import { createReaderTtsState } from '../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts';
import { ReaderContentSearchPublication } from '../../entry/src/main/ets/features/reading/presentation/ReaderContentSearchPublication.ts';
import { createReaderControlReplaceState } from '../../entry/src/main/ets/features/reading/presentation/ReaderControlReplaceState.ts';
import { EMPTY_READING_DIRECTORY_RECOVERY } from '../../entry/src/main/ets/features/reading/presentation/ReadingDirectoryRecovery.ts';
import { resolveReaderControlLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { createDefaultReaderWindowMetrics } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import { READER_CONTROL_MR1_DOCK_TRANSLATE_Y } from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import {
  buildReaderSessionLaunchGeometry,
  sampleReaderSessionLaunch,
} from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchPresentation.ts';
import { ReaderSessionLaunchController } from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchController.ts';

function stripControlPanelScrimBuilder(source: string): string {
  const scrimStart = source.indexOf('\ninterface ReaderControlPanelScrimProps');
  const trimmed = scrimStart >= 0 ? source.slice(0, scrimStart) : source;
  return trimmed.replace(
    /@(?:Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g,
    '',
  );
}

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../foundation/MotionSpec': 'export function motionAnimateParamDelayed() { return {}; }',
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@kit.ArkUI': `${STRICT_ARKUI_WINDOW_METRICS_STUB}\n${STRICT_ARKUI_FRAME_CALLBACK_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (p) => p }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => {} };',
    '../../../app/ReaderTtsPrivacyPreferences':
      'export class ReaderTtsPrivacyPreferences { static isHidden() { return false; } static subscribe() { return () => {}; } static async read() { return {}; } }',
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
    '../../../app/ReaderBrightnessWriter': 'export class ReaderBrightnessWriter { reset() {} }',
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static bind() {} static destroy() {} static isPresented() { return false; } }',
    '../platform/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static bind() {} static setForeground() {} static destroy() {} }',
    '../../../ui/foundation/ReaderFonts': 'export async function prepareReaderFontFamily() {} export function readerFontFamilyReady() { return true; }',
    '../../../ui/foundation/ReaderMotionPolicy':
      'export function readerMotionReducedFadeParam(onFinish) { return { duration: 150, onFinish }; } export function readerMotionAnimateParam() { return {}; }',
    '../../../ui/foundation/MotionSpec':
      'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderTransitionSignals':
      'export function readerTransitionFrameSamplingEnabled() { return false; }',
    './BookTurnNativeBridge':
      'export const BOOK_TURN_PROFILE_AUTOMATIC = 0; export const BOOK_TURN_PROFILE_MANUAL = 1; export const BOOK_TURN_PROFILE_RAPID = 2; ' +
      'export class BookTurnNativeBridge { session = { isReady: () => false }; scheduleTextures() {} surfaceLoaded() {} onNativeEvent() {} } export class BookTurnNativeEvent {} ' +
      'export function beginBookTurnMotion() {} export function bookTurnInput() { return {}; } ' +
      'export function stopBookTurnMotion() {} export function updateBookTurnMotionInPlace() {}',
    './ReaderPageGeometryHost': 'export function firstReaderParagraphStart() { return 0; }',
    '../application/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } createSessionToken() { return {}; } retireSession() {} }',
    '../application/ReadingMeasurementPipeline': 'export function readingGestureInset(floor, gesture, nav) { return Math.max(floor, gesture, nav); }',
    '../application/ReaderAppearanceGateway':
      'export class ReaderAppearanceGateway { constructor() {} current() { return globalThis.__lifecycleAppearance; } currentRevision() { return 1; } async load() { return globalThis.__lifecycleAppearance; } saveState() { return { unconfirmed: false, canRetry: false, saving: false, retrying: false }; } subscribeSaveState() { return () => {}; } }',
    '../application/ReaderChineseConversionGateway': 'export class ReaderChineseConversionGateway {}',
    '../application/ReaderSettingsGateway':
      'export class ReaderSettingsGateway { constructor() {} current() { return globalThis.__lifecycleSettings; } async load() { return globalThis.__lifecycleSettings; } saveState() { return { unconfirmed: false, canRetry: false, saving: false, retrying: false }; } subscribeSaveState() { return () => {}; } }',
    '../application/ReaderTtsPreferenceHost': 'export class ReaderTtsPreferenceHost {}',
    '../application/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway {}',
    '../application/ReadingPlatformBridge': `
      export function subscribeReaderHoldingHand() { return () => {}; }
      export class HarmonySmartGestureHost { attach() {} detach() {} }
      export class ReaderTtsCredentialStore { static instance = { load: async () => undefined, save: async () => {} }; }
    `,
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:' && parsed.pathname.endsWith('/ReaderControlPanelSurface.ets')) {
      const raw = readFileSync(fileURLToPath(parsed), 'utf8');
      return {
        format: 'module',
        source: stripTypeScriptTypes(stripControlPanelScrimBuilder(raw), { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    return undefined;
  },
});

globalThis['__lifecycleAppearance'] = createDefaultReaderAppearanceSnapshot();
globalThis['__lifecycleSettings'] = createDefaultReaderSettingsSnapshot();

const { ReaderControlPanelMotionPaint, ReaderControlPanelRuntimeHost } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlPanelSurface.ets'
);
const { ReaderControlDirectorySession } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReaderControlDirectorySession.ts'
);
const { ReaderPlaybackAndControlController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderPlaybackAndControlController.ets'
);
const { ReaderViewportAndPrefsController } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderViewportAndPrefsController.ets'
);
const { ReadingRenderState } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets'
);
const { ReaderWindowCoordinator } = await import(
  '../../entry/src/main/ets/app/ReaderWindowCoordinator.ts'
);
hooks.deregister();

function makeFacts(reduceMotion: boolean): ReaderControlPanelFacts {
  const layout = resolveReaderControlLayout(0, 0, false, createDefaultReaderWindowMetrics());
  const appearance = createDefaultReaderAppearanceSnapshot();
  const settings = createDefaultReaderSettingsSnapshot();
  return {
    geometry: {
      directSheet: true,
      fixedIsland: true,
      allowsTextSelection: true,
      fontScale: 1,
      theme: {
        ink: '#1D1B18',
        muted: '#6E695F',
        primary: '#2F6F4E',
        panel: '#F8F5EE',
        panelSoft: '#EFEAE0',
        line: '#D8D1C5',
        lineStrong: '#BFB7A8',
      },
      layout,
      reduceMotion,
      inputEnabled: true,
      obscured: false,
      openRevision: 1,
      temporary: { dismissRevision: 0, retireRevision: 0, layer: '' },
    },
    launch: {
      sample: undefined,
      generation: 0,
      sourceKind: 'quickAutoPage',
      ownsControls: false,
      topBarOffsetY: 0,
      dockOffsetY: 0,
      recovering: false,
    },
    document: {
      bookTitle: 'Test Book',
      chapterTitle: 'Chapter 1',
      source: { id: 'local', bookId: 'book-1', name: 'Local' },
      progressPercent: 10,
      chapterSelectionPending: false,
      pendingChapterIndex: -1,
      totalChapters: 10,
      readableChapterPosition: 0,
      chapterIndex: 0,
      bookmarks: {
        allowChapterStart: true,
        loadFailed: false,
        message: '',
        recovery: EMPTY_READING_DIRECTORY_RECOVERY,
        book: undefined,
        pageStatus: 'empty',
        pageEnabled: true,
      },
      catalog: {
        publication: undefined,
        revision: 0,
        complete: true,
        loading: false,
        loadFailed: false,
        chapterCount: 10,
        position: 0,
        defaultEntries: [],
      },
      search: {
        query: '',
        revision: 0,
        publication: new ReaderContentSearchPublication(),
        manga: false,
      },
      replace: createReaderControlReplaceState(),
      recovery: { available: false, identity: 'local:book-1' },
      download: { chapterEnabled: false, bookEnabled: false, bookActive: false },
      allowChapterRefresh: true,
    },
    preferences: {
      brightness: { percent: 50, automatic: true, revision: 0 },
      appearance,
      conversion: { identity: 'local:book-1', mode: 'none' },
      settings,
      widePageLayout: 'spread',
      pageTurnSimulationAvailable: true,
    },
    playback: {
      automatic: {
        status: 'stopped',
        speedSeconds: 10,
        timerMinutes: 0,
        timerSeconds: 0,
        timerSummary: '',
        followHighlight: false,
      },
      speech: {
        state: createReaderTtsState(false),
        timerMode: 'duration',
        timerMinutes: 15,
        timerSeconds: 0,
        followHighlight: true,
        pauseOnInterruption: true,
        allowMixing: false,
        backgroundPlayback: true,
        keepScreenOn: false,
        failurePolicy: 'stop',
        engine: 'system',
        httpEngines: [],
        configurationRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
        configurationLoading: false,
        configurationLoadFailed: false,
        voiceOptions: [],
        language: 'zh-CN',
        person: 0,
      },
    },
  };
}

function makeRuntimeHarness(options: { reduceMotion: boolean; usesNativeDirectSheet?: boolean;
  onVisualIntent?: (state: ReaderControlSessionState) => void }) {
  const paint = new ReaderControlPanelMotionPaint();
  let facts = makeFacts(options.reduceMotion);
  let linked: ReaderControlSessionState = createReaderControlSessionState();
  const publishedSessions: ReaderControlSessionState[] = [];
  const visualIntents: ReaderControlSessionState[] = [];
  const launchSources: Array<{ generation: number; kind: string }> = [];
  const launchSourceReadyGenerations: number[] = [];
  const launchSourceReadyEvents: Array<{ generation: number; actorId: string }> = [];
  const morphMeasurements: Array<{ kind: string; cornerRadius: number }> = [];
  const delivery = new ReaderControlFactDelivery();
  const pendingOnFinish: Array<() => void> = [];
  let syncProgressCalls = 0;

  const env = {
    facts: () => delivery.active() ?? facts,
    paint: () => paint,
    usesNativeDirectSheet: () => options.usesNativeDirectSheet === true,
    context: () => ({
      animateTo: (param: { onFinish?: () => void }, apply: () => void) => {
        apply();
        if (param.onFinish) pendingOnFinish.push(param.onFinish);
      },
    }),
    linkedSession: () => linked,
    publishSession: (session: ReaderControlSessionState) => {
      linked = session;
      publishedSessions.push(session);
    },
    intent: (intent: ReaderControlIntent) => {
      if (intent.kind === 'visualSessionChange') {
        visualIntents.push(intent.state);
        options.onVisualIntent?.(intent.state);
      } else if (intent.kind === 'launchSource') {
        launchSources.push({ generation: intent.source.generation, kind: intent.source.kind });
      } else if (intent.kind === 'launchSourceReady') {
        launchSourceReadyGenerations.push(intent.generation);
        launchSourceReadyEvents.push({ generation: intent.generation, actorId: intent.actorId });
      } else if (intent.kind === 'sessionMorphSourceMeasured') {
        morphMeasurements.push({ kind: intent.measurement.kind, cornerRadius: intent.measurement.cornerRadius });
      }
      return undefined;
    },
    hasIntent: () => true,
    editingOffset: () => 0,
    setEditingOffset: () => {},
    alignmentPreference: () => 'center',
    foreground: () => true,
    holdsPlacement: () => false,
    syncProgress: () => { syncProgressCalls += 1; },
    admitInitialBookmark: () => {},
    canStepChapter: () => true,
    topBarMenuVisible: () => false,
    dismissTopBarMenu: () => {},
    topBarRectangle: () => ({ x: 0, y: 0, width: 360, height: 56 }),
  };

  const host = new ReaderControlPanelRuntimeHost(env as never);
  return {
    host,
    paint,
    setLinked(next: ReaderControlSessionState) { linked = next; },
    getLinked() { return linked; },
    getFacts() { return facts; },
    deliverFacts(next: ReaderControlPanelFacts) {
      const previous = facts;
      facts = next;
      delivery.deliver(previous, next, (event: ReaderControlFactWatch) => {
        if (event === 'placement') host.refreshDockPlacement();
        else if (event === 'launch') host.onLaunchSampleChanged();
        else if (event === 'runtimeInput') host.onRuntimeEnabledChanged();
        else if (event === 'layout') host.onLayoutChanged();
      });
    },
    setReduceMotion(value: boolean) { facts = makeFacts(value); },
    publishedSessions,
    visualIntents,
    launchSources,
    launchSourceReadyGenerations,
    launchSourceReadyEvents,
    morphMeasurements,
    pendingOnFinish,
    getSyncProgressCalls: () => syncProgressCalls,
  };
}

test('ReaderControlPanelRuntimeHost under reduceMotion=true settles hidden synchronously without overwriting by stale dismiss session', () => {
  const harness = makeRuntimeHarness({ reduceMotion: true });
  harness.host.mount();

  // Open home under reduceMotion=true
  const openTx = openReaderControlSession(harness.getLinked(), 200);
  harness.setLinked(openTx);
  harness.host.onControlSessionChanged();

  assert.equal(harness.paint.visualSession.location.level, 'home');
  assert.equal(harness.paint.visualSession.transition, undefined);
  assert.equal(harness.paint.controlPresented, true);
  assert.equal(harness.getSyncProgressCalls() >= 1, true);

  // Dismiss home -> hidden under reduceMotion=true
  const dismissCountBefore = harness.publishedSessions.length;
  const intentCountBefore = harness.visualIntents.length;
  const dismissTx = dismissReaderControlSession(harness.getLinked(), 200);
  assert.equal(dismissTx.transition?.kind, 'dismiss');
  harness.setLinked(dismissTx);
  harness.host.onControlSessionChanged();

  // finish() must run once and settled hidden state must NOT be overwritten by stale dismissTx
  assert.equal(harness.publishedSessions.length - dismissCountBefore, 1);
  const settledPublished = harness.publishedSessions.at(-1)!;
  assert.equal(settledPublished.location.level, 'hidden');
  assert.equal(settledPublished.transition, undefined);
  assert.equal(settledPublished.closeRevision, 1);

  assert.equal(harness.paint.visualSession.location.level, 'hidden');
  assert.equal(harness.paint.visualSession.transition, undefined);
  assert.equal(harness.paint.controlPresented, false);
  assert.equal(harness.paint.visibilityAnimating, false);
  assert.equal(harness.paint.topBarOpacity, 0);
  assert.equal(harness.paint.dockOpacity, 0);

  const dismissIntents = harness.visualIntents.slice(intentCountBefore);
  assert.equal(dismissIntents.length, 1);
  assert.equal(dismissIntents[0].location.level, 'hidden');
  assert.equal(dismissIntents[0].transition, undefined);
});

test('ReaderControlPanelRuntimeHost duration<=0 settles synchronously with dockTranslateY bounds and single-shot finish guard', async () => {
  const harness = makeRuntimeHarness({ reduceMotion: false });
  harness.host.mount();

  const openTx = openReaderControlSession(harness.getLinked(), 0);
  harness.setLinked(openTx);
  harness.host.onControlSessionChanged();
  assert.equal(harness.paint.visualSession.location.level, 'home');

  const dismissTx = dismissReaderControlSession(harness.getLinked(), 200);
  dismissTx.transition!.durationMs = 0;
  harness.setLinked(dismissTx);
  harness.host.onControlSessionChanged();

  assert.equal(harness.paint.visualSession.location.level, 'hidden');
  assert.equal(harness.paint.visualSession.transition, undefined);
  assert.equal(harness.paint.dockTranslateY, READER_CONTROL_MR1_DOCK_TRANSLATE_Y);
  assert.equal(harness.visualIntents.at(-1)?.location.level, 'hidden');
  assert.equal(harness.visualIntents.at(-1)?.transition, undefined);

  // Now verify non-zero async animation finish() is strictly single-shot and clears fallback timer
  const asyncHarness = makeRuntimeHarness({ reduceMotion: false });
  asyncHarness.host.mount();
  const asyncOpen = openReaderControlSession(asyncHarness.getLinked(), 20);
  asyncHarness.setLinked(asyncOpen);
  asyncHarness.host.onControlSessionChanged();
  assert.equal(asyncHarness.pendingOnFinish.length, 1);
  const countBeforeFinish = asyncHarness.publishedSessions.length;
  asyncHarness.pendingOnFinish[0]();
  asyncHarness.pendingOnFinish[0](); // duplicate onFinish must be ignored
  await new Promise(resolve => setTimeout(resolve, 110)); // fallback timer duration(20) + 64ms must be cancelled
  assert.equal(asyncHarness.publishedSessions.length - countBeforeFinish, 1);
  asyncHarness.host.unmount();
});

test('a native directory exit settles the reader owner after the linked watcher finishes', async () => {
  const harness = makeRuntimeHarness({ reduceMotion: false, usesNativeDirectSheet: true });
  harness.host.mount();
  const opening = setReaderControlHostPage(openReaderControlSession(harness.getLinked(), 0), 'moduleDirectory', {
    showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0,
  });
  harness.setLinked(opening);
  harness.host.onControlSessionChanged();
  const published = harness.publishedSessions.length;
  const animations = harness.pendingOnFinish.length;
  const dismissing = dismissReaderControlSession(harness.getLinked(), 200);
  harness.setLinked(dismissing);
  harness.host.onControlSessionChanged();
  assert.equal(harness.publishedSessions.length, published, 'owner must receive the acknowledgement after its current watch');
  assert.equal(harness.pendingOnFinish.length, animations, 'bindSheet owns the only close animation');
  await Promise.resolve();
  assert.equal(harness.publishedSessions.length, published + 1);
  assert.equal(harness.getLinked().location.level, 'hidden');
  assert.equal(harness.getLinked().transition, undefined);
  assert.equal(harness.visualIntents.at(-1)?.transition, undefined);
  harness.host.unmount();
});

test('ReaderControlDirectorySession.admitVisual triggers applyWindowPolicy on visibility transitions and pairs with reduceMotion=true dismiss', () => {
  let windowControlsPresented = false;
  let sessionControlClosing = false;
  let applyWindowPolicyCount = 0;
  let publishedSession = createReaderControlSessionState();
  const backdropInvalidations: number[] = [];

  const directory = new ReaderControlDirectorySession(publishedSession, {
    publish: (session: ReaderControlSessionState) => { publishedSession = session; },
    applyWindowPolicy: () => {
      applyWindowPolicyCount += 1;
      windowControlsPresented = readerControlHostVisible(directory.visualSession()) || sessionControlClosing;
    },
    geometry: () => ({
      invalidateBackdrop: () => { backdropInvalidations.push(1); },
      hideKeyboardIfVisible: () => {},
      dismissTemporaryLayers: () => {},
    }) as never,
    cancelAutomaticStart: () => {},
    scheduleSpeechFollow: () => {},
    publishClosing: (closing: boolean) => { sessionControlClosing = closing; },
    windowOwnedByControl: () => windowControlsPresented,
    preparation: () => ({ suspend: () => {}, drain: () => {} }),
    search: () => ({ retirePresentation: () => false, cancel: () => {} }) as never,
    bumpSearchRevision: () => {},
    replace: () => ({ advancePanel: () => {} }) as never,
    preparePage: (_page: ReaderControlPage) => {},
    resetSearch: () => {},
    canResumeReading: () => true,
    resumeAutomatic: () => {},
  });

  const harness = makeRuntimeHarness({
    reduceMotion: true,
    onVisualIntent: (state) => directory.admitVisual(state),
  });
  harness.host.mount();

  // Direct admitVisual test: hidden -> open in-flight triggers applyWindowPolicy
  const openTx = openReaderControlSession(createReaderControlSessionState(), 200);
  directory.admitVisual(openTx);
  assert.equal(applyWindowPolicyCount, 1);
  assert.equal(windowControlsPresented, true);
  assert.equal(sessionControlClosing, false);

  // Dismiss in-flight: still presented via closing=true, so no redundant policy churn
  const dismissInFlight = dismissReaderControlSession(
    setReaderControlHostPage(openTx, 'home', {
      showDurationMs: 200, dismissDurationMs: 200, morphDurationMs: 200, navigateDurationMs: 200,
    }),
    200,
  );
  directory.admitVisual(dismissInFlight);
  assert.equal(applyWindowPolicyCount, 1);
  assert.equal(sessionControlClosing, true);

  // Settled hidden: wasPresented=true, nowPresented=false -> triggers applyWindowPolicy and clears windowControlsPresented!
  const settledHidden: ReaderControlSessionState = {
    location: { level: 'hidden', module: 'directory', directoryTab: 'directory', form: 'quick' },
    transition: undefined,
    heldPointerId: -1,
    epoch: dismissInFlight.epoch,
    closeRevision: dismissInFlight.closeRevision + 1,
  };
  directory.admitVisual(settledHidden);
  assert.equal(applyWindowPolicyCount, 2);
  assert.equal(windowControlsPresented, false);
  assert.equal(sessionControlClosing, false);
  assert.equal(readerControlHostClosing(directory.visualSession()), false);

  // End-to-end with ReaderControlPanelRuntimeHost under reduceMotion=true
  const policyBefore = applyWindowPolicyCount;
  const open2 = openReaderControlSession(harness.getLinked(), 200);
  harness.setLinked(open2);
  harness.host.onControlSessionChanged();
  assert.equal(windowControlsPresented, true);
  assert.equal(applyWindowPolicyCount, policyBefore + 1);

  const dismiss2 = dismissReaderControlSession(harness.getLinked(), 200);
  harness.setLinked(dismiss2);
  harness.host.onControlSessionChanged();
  assert.equal(windowControlsPresented, false);
  assert.equal(directory.visualSession().location.level, 'hidden');
  assert.equal(applyWindowPolicyCount, policyBefore + 2);
  harness.host.unmount();
});

test('ReaderSessionLaunchController + ReaderControlDirectorySession coordinate capsule ownership, 500ms settle, reduceMotion settle, and handoff', () => {
  const linear = (t: number): number => t;
  const launchController = new ReaderSessionLaunchController({ flight: linear, controlsExit: linear, expand: linear, easeOut: linear });

  let windowControlsPresented = false;
  let sessionControlClosing = false;
  let publishedSession = createReaderControlSessionState();
  const requestedPages: ReaderControlPage[] = [];

  const directory = new ReaderControlDirectorySession(publishedSession, {
    publish: (session: ReaderControlSessionState) => { publishedSession = session; },
    applyWindowPolicy: () => {
      windowControlsPresented = readerControlHostVisible(directory.visualSession()) || sessionControlClosing;
    },
    geometry: () => ({
      invalidateBackdrop: () => {},
      hideKeyboardIfVisible: () => {},
      dismissTemporaryLayers: () => {},
    }) as never,
    cancelAutomaticStart: () => {},
    scheduleSpeechFollow: () => {},
    publishClosing: (closing: boolean) => { sessionControlClosing = closing; },
    windowOwnedByControl: () => windowControlsPresented,
    preparation: () => ({ suspend: () => {}, drain: () => {} }),
    search: () => ({ retirePresentation: () => false, cancel: () => {} }) as never,
    bumpSearchRevision: () => {},
    replace: () => ({ advancePanel: () => {} }) as never,
    preparePage: (page: ReaderControlPage) => { requestedPages.push(page); },
    resetSearch: () => {},
    canResumeReading: () => true,
    resumeAutomatic: () => {},
  });

  const harness = makeRuntimeHarness({
    reduceMotion: false,
    onVisualIntent: (state) => directory.admitVisual(state),
  });
  harness.host.mount();

  // Open quickAutoPage inside ReaderControlDirectorySession so the capsule has a real origin.
  const openAuto = setReaderControlHostPage(
    openReaderControlSession(harness.getLinked(), 0),
    'quickAutoPage',
    { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
  );
  directory.request(openAuto);
  harness.setLinked(publishedSession);
  harness.host.onControlSessionChanged();
  assert.equal(windowControlsPresented, true);

  // Begin capsule flight while dismissing the control panel.
  const identity = {
    lifecycle: 1,
    bookIdentity: 'local:book-1',
    moduleVisit: directory.visitRevision(),
    viewportRevision: 1,
    scrollRevision: 1,
    layoutRevision: 1,
    paletteRevision: 1,
    fontRevision: 1,
    sourceRevision: 1,
    sourceActorId: 'quick-auto',
  };
  const geometry = buildReaderSessionLaunchGeometry({
    source: {
      kind: 'quickAutoPage',
      actorId: 'quick-auto',
      left: 16,
      top: 284,
      width: 268,
      height: 138,
      revision: 1,
      visibleLeft: 0,
      visibleTop: 0,
      visibleRight: 268,
      visibleBottom: 138,
      cornerRadius: 12,
    },
    fixedIsland: true,
    targetLeft: 230,
    targetTop: 770,
    topBarExitDistance: 64,
    dockExitDistance: 380,
  });
  assert.ok(geometry);

  const started = launchController.begin(identity, geometry, 1000, false);
  assert.ok(started);
  assert.equal(started.ownership, 'stage');
  assert.equal(launchController.confirmSourceTransfer(started.generation, 1016, true, false), 'retireSource');
  assert.equal(launchController.confirmSourceTransfer(started.generation, 1032, true, true), 'present');
  assert.equal(launchController.acknowledgeBusiness(started.generation, 'playing'), true);

  // Dismiss controls under reduceMotion=false -> settles to hidden in ReaderControlDirectorySession.
  const dismiss = dismissReaderControlSession(publishedSession, 0);
  directory.request(dismiss);
  harness.setLinked(publishedSession);
  harness.host.onControlSessionChanged();
  assert.equal(windowControlsPresented, false);

  // Start the drawable timeline, verify 280ms dot hold, then settle at 500ms before reducing motion.
  assert.equal(launchController.advance(started.generation, 1032)?.sample.timeMs, 0);
  const dotHold = launchController.advance(started.generation, 1032 + 280);
  assert.equal(dotHold?.sample.phase, 'dot');
  assert.equal(dotHold?.sample.finished, false);
  const settled = launchController.advance(started.generation, 1032 + 500);
  assert.equal(settled?.sample.finished, true);
  assert.equal(settled?.ownership, 'stage');
  const reduced = launchController.setReduceMotion(true);
  assert.equal(reduced?.sample.finished, true);

  // Tap capsule -> cancel('openControl') hands off back to ReaderControlDirectorySession at quickAutoPage.
  const handoff = launchController.cancel('openControl');
  assert.equal(handoff?.ownership, 'handoffPending');

  const reopen = setReaderControlHostPage(
    openReaderControlSession(publishedSession, 0),
    'quickAutoPage',
    { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
  );
  directory.request(reopen);
  harness.setLinked(publishedSession);
  harness.host.onControlSessionChanged();
  assert.equal(windowControlsPresented, true);
  assert.equal(directory.visualSession().location.module, 'autoPage');
  assert.equal(requestedPages.at(-1), 'quickAutoPage');

  assert.equal(launchController.confirmHandoffReady(started.generation), true);
  assert.equal(launchController.finishExit(started.generation), true);
  assert.equal(launchController.snapshot()?.ownership, 'released');
  assert.equal(launchController.setReduceMotion(false), undefined);
  launchController.clear(started.generation);
  assert.equal(launchController.snapshot(), undefined);
  harness.host.unmount();
});

function createIntegratedControlHarness(options: { reduceMotion: boolean; usesNativeDirectSheet?: boolean }) {
  const prevAppStorage = globalThis['AppStorage'];
  const storageMap = new Map<string, unknown>();
  globalThis['AppStorage'] = {
    get: (k: string) => storageMap.get(k),
    setOrCreate: (k: string, v: unknown) => { storageMap.set(k, v); },
  };

  let reduceMotion = options.reduceMotion;
  const renderState = new ReadingRenderState();
  renderState.session.mounted = true;
  renderState.published.mounted = true;
  renderState.published.lifecycleGeneration = 1;
  renderState.chrome.appearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  renderState.chrome.readerSettingsSnapshot = createDefaultReaderSettingsSnapshot();

  const paint = new ReaderControlPanelMotionPaint();
  let facts = makeFacts(reduceMotion);
  const pendingOnFinish: Array<() => void> = [];
  let animateToCalls = 0;
  let searchCancelCount = 0;
  let resetSearchCount = 0;
  let searchCancelledByReset = 0;
  const searchPublication = new ReaderContentSearchPublication();
  const originalSearchCancel = searchPublication.cancel.bind(searchPublication);
  searchPublication.cancel = () => {
    searchCancelCount += 1;
    originalSearchCancel();
  };

  let runtimeHost!: InstanceType<typeof ReaderControlPanelRuntimeHost>;
  let controller!: InstanceType<typeof ReaderPlaybackAndControlController>;
  let viewportController!: InstanceType<typeof ReaderViewportAndPrefsController>;

  const fakeWin = {
    getWindowProperties: () => ({ id: 1, isKeepScreenOn: false, windowRect: { left: 0, top: 0, width: 1080, height: 2400 } }),
    getPreferredOrientation: () => 0,
    setWindowLayoutFullScreen: async () => {},
    setWindowSystemBarEnable: async () => {},
    setWindowSystemBarProperties: async () => {},
    setWindowKeepScreenOn: async () => {},
    setPreferredOrientation: async () => {},
    setWindowPrivacyMode: async () => {},
    on: () => {},
    off: () => {},
    getWindowAvoidArea: () => ({ visible: true, leftRect: { left: 0, top: 0, width: 0, height: 0 }, topRect: { left: 0, top: 0, width: 1080, height: 96 }, rightRect: { left: 0, top: 0, width: 0, height: 0 }, bottomRect: { left: 0, top: 2328, width: 1080, height: 72 } }),
    getUIContext: () => ({
      getKeyboardAvoidMode: () => 0,
      setKeyboardAvoidMode: () => {},
      getFont: () => ({}),
      px2vp: (v: number) => v / 3,
      fp2px: (v: number) => v * 3,
    }),
  };

  const controlDirectory = new ReaderControlDirectorySession(renderState.chrome.controlSession, {
    publish: (session: ReaderControlSessionState) => {
      renderState.chrome.controlSession = session;
    },
    applyWindowPolicy: () => {
      viewportController.applyWindowPolicyForChromeOwner();
    },
    geometry: () => ({
      invalidateBackdrop: () => {},
      hideKeyboardIfVisible: () => {},
      dismissTemporaryLayers: () => {},
    }) as never,
    cancelAutomaticStart: () => {},
    scheduleSpeechFollow: () => {},
    publishClosing: (closing: boolean) => {
      controller.admitSessionControlClosing(closing);
    },
    windowOwnedByControl: () => renderState.chrome.windowControlsPresented,
    preparation: () => ({ suspend: () => {}, drain: () => {} }),
    search: () => searchPublication,
    bumpSearchRevision: () => {
      renderState.chrome.quickSearchRevision += 1;
    },
    replace: () => ({ advancePanel: () => {} }) as never,
    preparePage: (page: ReaderControlPage) => {
      controller.prepareControlPage(page);
    },
    resetSearch: () => {
      resetSearchCount += 1;
      const before = searchCancelCount;
      controller.resetQuickSearch();
      if (searchCancelCount > before) searchCancelledByReset += 1;
    },
    canResumeReading: () => true,
    resumeAutomatic: () => {},
  });

  const disconnectNative = controlDirectory.connect((session: ReaderControlSessionState) => {
    runtimeHost.onControlSessionChanged();
    void session;
  });

  const route = {
    sourceId: () => 'local',
    bookId: () => 'book-1',
    bookTitle: () => 'Test Book',
    expandedLayout: () => false,
    paneWidthHint: () => 360,
    paneHeightHint: () => 800,
    appForeground: () => true,
    windowChromeActive: () => true,
    windowChromeOverlayActive: () => false,
    interactionBlocked: () => false,
    controlObscured: () => false,
    reduceMotion: () => reduceMotion,
    isReaderIdentityCurrent: () => true,
    externalInputCurrent: () => true,
    chapterSelectionToken: () => 1,
    smartGestureSettings: () => ({ enabled: false }),
    sourceSwitchPresentationVisible: () => false,
    sourceSwitchRollbackInFlight: () => false,
    sourceSwitchFailureMessage: () => '',
    onSwitchSource: () => {},
    uiContext: () => ({
      getFont: () => ({}),
      px2vp: (v: number) => v / 3,
      fp2px: (v: number) => v * 3,
      postFrameCallback: () => {},
    }),
  };

  const ctx = {
    renderState,
    route,
    shared: {
      replaceRuntime: {},
      brightnessSession: { cancel: () => {}, restore: () => {}, refresh: () => {} },
      replacePanel: { open: () => {}, prepare: () => {} },
      directoryOps: { retainDirectory: () => {}, loadBookmarks: () => {} },
      quickSearchPublication: searchPublication,
      controlGeometry: {
        invalidateBackdrop: () => {},
        consumeKeyboardBack: () => false,
        consumeTemporaryBack: () => false,
      },
      pageGeometry: { sessionLayout: () => ({ contentWidth: 320, contentHeight: 704 }) },
      controlDirectory,
    },
  };

  viewportController = new ReaderViewportAndPrefsController(ctx as never, {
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

  controller = new ReaderPlaybackAndControlController(
    ctx as never,
    {
      prepareControlOpen: () => ({ intercepted: false, capsuleOrigin: undefined }),
      cancel: () => {},
      rememberCapsuleOriginOnHide: () => {},
    } as never,
    {
      beginControlOpen: () => true,
      advanceControlRender: () => {},
      requestExit: () => {},
    } as never,
    (syncVolumeKey: boolean) => viewportController.syncControlWindowChrome(syncVolumeKey),
    () => {},
    () => {},
  );

  runtimeHost = new ReaderControlPanelRuntimeHost({
    facts: () => facts,
    paint: () => paint,
    usesNativeDirectSheet: () => options.usesNativeDirectSheet === true,
    context: () => ({
      animateTo: (param: { onFinish?: () => void }, apply: () => void) => {
        animateToCalls += 1;
        apply();
        if (param.onFinish) pendingOnFinish.push(param.onFinish);
      },
    }),
    linkedSession: () => renderState.chrome.controlSession,
    publishSession: (session: ReaderControlSessionState) => {
      controlDirectory.admit(session);
    },
    intent: (intent: ReaderControlIntent) => {
      if (intent.kind === 'visualSessionChange') {
        controlDirectory.admitVisual(intent.state);
      }
      return undefined;
    },
    hasIntent: () => true,
    editingOffset: () => 0,
    setEditingOffset: () => {},
    alignmentPreference: () => 'center',
    foreground: () => true,
    holdsPlacement: () => false,
    syncProgress: () => {},
    admitInitialBookmark: () => {},
    canStepChapter: () => true,
    topBarMenuVisible: () => false,
    dismissTopBarMenu: () => {},
    topBarRectangle: () => ({ x: 0, y: 0, width: 360, height: 56 }),
  } as never);

  return {
    renderState,
    paint,
    runtimeHost,
    controller,
    viewportController,
    controlDirectory,
    pendingOnFinish,
    getAnimateToCalls: () => animateToCalls,
    getSearchCancelCount: () => searchCancelCount,
    getResetSearchCount: () => resetSearchCount,
    getSearchCancelledByReset: () => searchCancelledByReset,
    async setup() {
      await ReaderWindowCoordinator.install(fakeWin as never);
      ReaderWindowCoordinator.setReaderChromeAllowed(true);
      viewportController.attachSystemEvents();
      runtimeHost.mount();
    },
    flushNextAnimation() {
      const fn = pendingOnFinish.shift();
      assert.ok(fn, 'expected pending native animation callback');
      fn();
    },
    cleanup() {
      disconnectNative();
      runtimeHost.unmount();
      viewportController.dispose();
      ReaderWindowCoordinator.destroyWindow(1);
      if (prevAppStorage === undefined) delete globalThis['AppStorage'];
      else globalThis['AppStorage'] = prevAppStorage;
    },
  };
}

test('direct sheet open -> requestBack() -> animation finish settles cleanly back to home for catalog, search, and replace under both reduceMotion settings', async () => {
  const directPages: Array<{ page: ReaderControlPage; module: string }> = [
    { page: 'moduleDirectory', module: 'directory' },
    { page: 'quickSearch', module: 'search' },
    { page: 'quickReplace', module: 'replace' },
  ];

  for (const reduceMotion of [false, true]) {
    for (const entry of directPages) {
      const h = createIntegratedControlHarness({ reduceMotion });
      await h.setup();
      try {
        h.controller.openControl();
        if (!reduceMotion) h.flushNextAnimation();
        assert.equal(h.paint.visualSession.location.level, 'home');
        assert.equal(h.runtimeHost.navigationInputEnabled(), true);

        h.controller.setControlPage(entry.page);
        if (!reduceMotion) {
          assert.equal(h.paint.visualDirectSheet, true);
          h.flushNextAnimation();
        }
        assert.equal(h.paint.visualSession.location.level, 'secondary');
        assert.equal(h.paint.visualSession.location.module, entry.module);
        assert.equal(h.paint.visualDirectSheet, true);
        assert.equal(h.paint.visualExpansionProgress, 1);
        assert.equal(h.paint.directSheetOpacity, 1);
        assert.equal(h.paint.directSheetScrimOpacity, 1);
        assert.equal(h.runtimeHost.navigationInputEnabled(), false);

        assert.equal(h.controller.requestBack(), true);
        if (!reduceMotion) {
          assert.equal(h.paint.directSheetClosing, true);
          h.flushNextAnimation();
        }

        assert.equal(h.paint.visualSession.location.level, 'home', `${entry.page} reduceMotion=${reduceMotion}`);
        assert.equal(h.paint.visualSession.transition, undefined);
        assert.equal(h.paint.visualDirectSheet, false);
        assert.equal(h.paint.directSheetClosing, false);
        assert.equal(h.paint.visualExpansionProgress, 0);
        assert.equal(h.paint.visualVisibilityProgress, 1);
        assert.equal(h.paint.directSheetOpacity, 0);
        assert.equal(h.paint.directSheetScrimOpacity, 0);
        assert.equal(h.runtimeHost.layoutGeometry.directSheetVisible(), false);
        assert.equal(h.runtimeHost.navigationInputEnabled(), true);
        assert.equal(h.paint.visualSession.closeRevision, 0);
        assert.equal(h.pendingOnFinish.length, 0);
      } finally {
        h.cleanup();
      }
    }
  }
});

test('R5-04 native direct sheet back-to-home skips classic directSheetClosing timer and reduced fade under both reduceMotion settings', async () => {
  for (const reduceMotion of [false, true]) {
    for (const entry of [
      { page: 'moduleDirectory' as ReaderControlPage, module: 'directory' },
      { page: 'quickSearch' as ReaderControlPage, module: 'search' },
      { page: 'quickReplace' as ReaderControlPage, module: 'replace' },
    ]) {
      const h = createIntegratedControlHarness({ reduceMotion, usesNativeDirectSheet: true });
      await h.setup();
      try {
        h.controller.openControl();
        if (!reduceMotion) h.flushNextAnimation();
        h.controller.setControlPage(entry.page);
        if (!reduceMotion) h.flushNextAnimation();
        assert.equal(h.paint.visualSession.location.module, entry.module);

        const animateBeforeBack = h.getAnimateToCalls();
        assert.equal(h.controller.requestBack(), true);
        // Native bindSheet owns the exit: no classic directSheet animateTo timer, reduced fade, or directSheetClosing flag.
        assert.equal(h.getAnimateToCalls(), animateBeforeBack,
          `${entry.page}@${reduceMotion} must not invoke animateTo on native exit to home`);
        assert.equal(h.paint.directSheetClosing, false, `${entry.page}@${reduceMotion} must not set directSheetClosing`);
        assert.equal(h.pendingOnFinish.length, 0, `${entry.page}@${reduceMotion} must not start classic animateTo`);
        assert.equal(h.paint.visualSession.location.level, 'home');
        assert.equal(h.paint.visualDirectSheet, false);
        assert.equal(h.paint.directSheetOpacity, 0);
        assert.equal(h.paint.directSheetScrimOpacity, 0);
        assert.equal(h.paint.moduleMotionOpacity, 1);
        assert.equal(h.runtimeHost.navigationInputEnabled(), true);
      } finally {
        h.cleanup();
      }
    }
  }
});

test('direct sheet open and direct-sheet-to-direct-sheet switch settle with visualDirectSheet=true and visualExpansionProgress=1', async () => {
  for (const reduceMotion of [false, true]) {
    const h = createIntegratedControlHarness({ reduceMotion });
    await h.setup();
    try {
      h.controller.openControl();
      if (!reduceMotion) h.flushNextAnimation();

      h.controller.setControlPage('moduleDirectory');
      if (!reduceMotion) h.flushNextAnimation();
      assert.equal(h.paint.visualSession.location.module, 'directory');
      assert.equal(h.paint.visualDirectSheet, true);
      assert.equal(h.paint.visualExpansionProgress, 1);

      h.controller.setControlPage('quickSearch');
      if (!reduceMotion) h.flushNextAnimation();
      assert.equal(h.paint.visualSession.location.module, 'search');
      assert.equal(h.paint.visualDirectSheet, true);
      assert.equal(h.paint.visualExpansionProgress, 1);
      assert.equal(h.paint.directSheetOpacity, 1);

      h.controller.setControlPage('quickReplace');
      if (!reduceMotion) h.flushNextAnimation();
      assert.equal(h.paint.visualSession.location.module, 'replace');
      assert.equal(h.paint.visualDirectSheet, true);
      assert.equal(h.paint.visualExpansionProgress, 1);
      assert.equal(h.paint.visualSession.closeRevision, 0);
    } finally {
      h.cleanup();
    }
  }
});

test('openReaderControlSession reverses mid-dismiss cleanly in state machine without incrementing closeRevision', () => {
  const opened = openReaderControlSession(createReaderControlSessionState(), 0);
  const dismissing = dismissReaderControlSession(opened, 200);
  assert.equal(dismissing.transition?.kind, 'dismiss');
  assert.equal(dismissing.transition?.progress, 0);

  // Case 1: Native animation in flight (progress stays 0) -> reopen switches cleanly to open -> home
  const reopenedFromZero = openReaderControlSession(dismissing, 220);
  assert.equal(reopenedFromZero.transition?.kind, 'open');
  assert.equal(reopenedFromZero.transition?.intent, 'forward');
  assert.equal(reopenedFromZero.transition?.toLocation.level, 'home');
  assert.equal(reopenedFromZero.transition?.targetProgress, 1);
  assert.equal(reopenedFromZero.closeRevision, 0);

  const settledFromZero = advanceReaderControlSession(reopenedFromZero, 220, reopenedFromZero.epoch);
  assert.equal(settledFromZero.location.level, 'home');
  assert.equal(settledFromZero.transition, undefined);
  assert.equal(settledFromZero.closeRevision, 0);

  // Case 2: Frame-loop mid-dismiss progress > 0 -> reopen interpolates back to home without incrementing closeRevision
  const midDismiss = advanceReaderControlSession(dismissing, 120, dismissing.epoch);
  assert.ok(midDismiss.transition !== undefined && midDismiss.transition.progress > 0);
  const reopenedMid = openReaderControlSession(midDismiss, 220);
  assert.equal(reopenedMid.transition?.kind, 'open');
  assert.equal(reopenedMid.transition?.toLocation.level, 'home');
  const settledMid = advanceReaderControlSession(reopenedMid, 220, reopenedMid.epoch);
  assert.equal(settledMid.location.level, 'home');
  assert.equal(settledMid.transition, undefined);
  assert.equal(settledMid.closeRevision, 0);

  // Case 3: durationMs <= 0 during dismiss settles synchronously at home with closeRevision unchanged
  const reopenedInstant = openReaderControlSession(dismissing, 0);
  assert.equal(reopenedInstant.location.level, 'home');
  assert.equal(reopenedInstant.transition, undefined);
  assert.equal(reopenedInstant.closeRevision, 0);
});

test('openControl() interrupts active dismiss animation, restores interactive home UI, and controlTiming includes fixedIsland=true', async () => {
  const h = createIntegratedControlHarness({ reduceMotion: false });
  await h.setup();
  try {
    assert.equal(h.controller.controlTiming().fixedIsland, true);

    h.controller.openControl();
    h.flushNextAnimation();
    assert.equal(h.paint.visualSession.location.level, 'home');

    h.controller.hideControl();
    assert.equal(h.controller.controlVisible(), true);
    assert.equal(h.controller.controlShellExitArmed(), true);
    assert.equal(h.renderState.chrome.controlSession.transition?.kind, 'dismiss');

    // Interrupt dismiss via openControl() -> must NOT return early
    h.controller.openControl();
    assert.equal(h.controller.controlShellExitArmed(), false);
    assert.equal(h.renderState.chrome.controlSession.transition?.kind, 'open');
    assert.equal(h.renderState.chrome.controlSession.transition?.toLocation.level, 'home');

    // Finish the reopen animation (and confirm stale dismiss callback was superseded by generation)
    while (h.pendingOnFinish.length > 0) {
      h.flushNextAnimation();
    }
    assert.equal(h.paint.visualSession.location.level, 'home');
    assert.equal(h.paint.visualSession.transition, undefined);
    assert.equal(h.paint.visualSession.closeRevision, 0);
    assert.equal(h.paint.controlPresented, true);
    assert.equal(h.paint.topBarOpacity, 1);
    assert.equal(h.paint.dockOpacity, 1);
    assert.equal(h.runtimeHost.navigationInputEnabled(), true);

    // Interrupt dismiss with explicit page target -> routes cleanly to module without incrementing closeRevision
    h.controller.hideControl();
    assert.equal(h.controller.controlShellExitArmed(), true);

    // Non-dismiss guards remain enforced even during active dismiss
    h.renderState.overlay.readerRecoveryRequested = true;
    h.controller.openControl();
    assert.equal(h.controller.controlShellExitArmed(), true);
    h.renderState.overlay.readerRecoveryRequested = false;

    h.controller.openControl('quickAutoPage');
    while (h.pendingOnFinish.length > 0) {
      h.flushNextAnimation();
    }
    assert.equal(h.paint.visualSession.location.level, 'secondary');
    assert.equal(h.paint.visualSession.location.module, 'autoPage');
    assert.equal(h.paint.visualSession.closeRevision, 0);
    assert.equal(h.runtimeHost.navigationInputEnabled(), true);
  } finally {
    h.cleanup();
  }
});

test('window chrome resets from overlay to reader when controls finish dismissing and search cancel runs once via resetSearch', async () => {
  const h = createIntegratedControlHarness({ reduceMotion: false });
  await h.setup();
  try {
    h.controller.openControl();
    h.flushNextAnimation();
    assert.equal(h.renderState.chrome.windowControlsPresented, true);
    assert.equal(ReaderWindowCoordinator['chromeCoordinator'].desired().owner, 'overlay');

    h.controller.hideControl();
    assert.equal(h.renderState.chrome.windowControlsPresented, true);
    assert.equal(ReaderWindowCoordinator['chromeCoordinator'].desired().owner, 'overlay');

    // Finish dismiss animation -> controls settle hidden, chrome owner resets to 'reader', search reset runs once
    h.flushNextAnimation();
    assert.equal(h.paint.visualSession.location.level, 'hidden');
    assert.equal(h.paint.visualSession.closeRevision, 1);
    assert.equal(h.renderState.chrome.windowControlsPresented, false);
    assert.equal(ReaderWindowCoordinator['chromeCoordinator'].desired().owner, 'reader');
    assert.equal(h.getResetSearchCount(), 1);
    assert.equal(h.getSearchCancelCount(), 1);
    assert.equal(h.getSearchCancelledByReset(), 1);
  } finally {
    h.cleanup();
  }
});

test('0-160ms capsule launch propagates topBarTranslateY/dockTranslateY to runtime paint', () => {
  const harness = makeRuntimeHarness({ reduceMotion: false });
  harness.host.mount();

  const openAuto = setReaderControlHostPage(
    openReaderControlSession(harness.getLinked(), 200),
    'quickAutoPage',
    { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
  );
  harness.setLinked(openAuto);
  harness.host.onControlSessionChanged();
  while (harness.pendingOnFinish.length > 0) {
    const fn = harness.pendingOnFinish.shift()!;
    fn();
  }
  assert.equal(harness.paint.visualVisibilityProgress, 1);
  assert.equal(harness.paint.topBarTranslateY, 0);
  assert.equal(harness.paint.dockTranslateY, 0);

  const frame = harness.host.layoutGeometry.baseLayoutFrame();
  const sourceLeft = harness.host.layoutGeometry.baseDockLeft() + frame.content.x + 8;
  const sourceTop = harness.host.layoutGeometry.basePresentedDockTop() + frame.content.y + 8;

  const geometry = buildReaderSessionLaunchGeometry({
    source: {
      kind: 'quickAutoPage',
      actorId: 'quick-auto',
      left: sourceLeft,
      top: sourceTop,
      width: 300,
      height: 60,
      revision: 1,
      visibleLeft: 0,
      visibleTop: 0,
      visibleRight: 300,
      visibleBottom: 60,
      cornerRadius: 16,
    },
    fixedIsland: true,
    targetLeft: 230,
    targetTop: 770,
    topBarExitDistance: 64,
    dockExitDistance: 360,
  });
  assert.ok(geometry);

  const linear = { flight: (t: number) => t, controlsExit: (t: number) => t, expand: (t: number) => t, easeOut: (t: number) => t };
  for (const elapsed of [80, 159]) {
    const sample = sampleReaderSessionLaunch(elapsed, geometry, linear, false);
    const prev = harness.getFacts();
    harness.deliverFacts({
      ...prev,
      launch: {
        sample,
        generation: 1,
        sourceKind: 'quickAutoPage',
        ownsControls: true,
        topBarOffsetY: sample.topBarOffsetY,
        dockOffsetY: sample.dockOffsetY,
        recovering: false,
      },
    });
    assert.ok(sample.topBarOffsetY < -10, `expected negative topBarOffsetY at ${elapsed}ms, got ${sample.topBarOffsetY}`);
    assert.ok(sample.dockOffsetY > 50, `expected positive dockOffsetY at ${elapsed}ms, got ${sample.dockOffsetY}`);
    assert.equal(harness.paint.topBarTranslateY, sample.topBarOffsetY, `topBarTranslateY at ${elapsed}ms`);
    assert.equal(harness.paint.dockTranslateY, sample.dockOffsetY, `dockTranslateY at ${elapsed}ms`);
  }

  harness.host.unmount();
});

test('atomic launch fact delivery captures quickTts sourceKind on initial launch notification', () => {
  const harness = makeRuntimeHarness({ reduceMotion: false });
  harness.host.mount();

  const openTts = setReaderControlHostPage(
    openReaderControlSession(harness.getLinked(), 0),
    'quickTts',
    { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
  );
  harness.setLinked(openTts);
  harness.host.onControlSessionChanged();

  const geometry = buildReaderSessionLaunchGeometry({
    source: {
      kind: 'quickTts',
      actorId: 'quick-tts',
      left: 16,
      top: 560,
      width: 300,
      height: 60,
      revision: 1,
      visibleLeft: 0,
      visibleTop: 0,
      visibleRight: 300,
      visibleBottom: 60,
      cornerRadius: 16,
    },
    fixedIsland: true,
    targetLeft: 230,
    targetTop: 770,
    topBarExitDistance: 64,
    dockExitDistance: 360,
  });
  assert.ok(geometry);
  const linear = { flight: (t: number) => t, controlsExit: (t: number) => t, expand: (t: number) => t, easeOut: (t: number) => t };
  const sample = sampleReaderSessionLaunch(0, geometry, linear, false);

  const prev = harness.getFacts();
  assert.equal(prev.launch.sourceKind, 'quickAutoPage');
  harness.deliverFacts({
    ...prev,
    launch: {
      sample,
      generation: 1,
      sourceKind: 'quickTts',
      ownsControls: true,
      topBarOffsetY: sample.topBarOffsetY,
      dockOffsetY: sample.dockOffsetY,
      recovering: false,
    },
  });

  assert.equal(harness.launchSources.length, 1);
  assert.equal(harness.launchSources[0]?.kind, 'quickTts');
  harness.host.unmount();
});

test('reportSessionMorphSource uses 16vp cornerRadius matching playback strip on fixedIsland', () => {
  const harness = makeRuntimeHarness({ reduceMotion: false });
  harness.host.mount();
  const openAuto = setReaderControlHostPage(
    openReaderControlSession(harness.getLinked(), 0),
    'quickAutoPage',
    { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 },
  );
  harness.setLinked(openAuto);
  harness.host.onControlSessionChanged();

  const frame = harness.host.layoutGeometry.baseLayoutFrame();
  const sourceLeft = harness.host.layoutGeometry.baseDockLeft() + frame.content.x + 8;
  const sourceTop = harness.host.layoutGeometry.basePresentedDockTop() + frame.content.y + 8;
  harness.host.reportSessionMorphSource('quickAutoPage', sourceLeft, sourceTop, 300, 60);
  harness.host.reportSessionMorphSource('quickTts', sourceLeft, sourceTop, 300, 60);
  assert.equal(harness.morphMeasurements.length, 2);
  assert.equal(harness.morphMeasurements[0]?.cornerRadius, 16);
  assert.equal(harness.morphMeasurements[1]?.cornerRadius, 16);
  harness.host.unmount();
});

test('atomic launch delivery updates recovering before watch(launch) fires during handoff', () => {
  const delivery = new ReaderControlFactDelivery();
  const previous = makeFacts(false);
  const next: ReaderControlPanelFacts = {
    ...previous,
    launch: {
      ...previous.launch,
      generation: 2,
      ownsControls: true,
      recovering: false,
      topBarOffsetY: -40,
      dockOffsetY: 120,
    },
  };
  const handoff: ReaderControlPanelFacts = {
    ...next,
    launch: {
      ...next.launch,
      ownsControls: false,
      recovering: true,
    },
  };
  const observedRecoveringOnLaunch: boolean[] = [];
  delivery.deliver(next, handoff, (event) => {
    if (event === 'launch') {
      observedRecoveringOnLaunch.push(delivery.active()!.launch.recovering);
    }
  });
  assert.deepEqual(observedRecoveringOnLaunch, [true]);
});

test('forward launch visibility never emits or poisons launchSourceReady, and reverse handoff confirms only once real actor becomes visible during recovering', () => {
  for (const kind of ['quickAutoPage', 'quickTts'] as const) {
    const harness = makeRuntimeHarness({ reduceMotion: false });
    harness.host.mount();

    const geometry = buildReaderSessionLaunchGeometry({
      source: {
        kind,
        actorId: kind === 'quickTts' ? 'quick-tts' : 'quick-auto',
        left: 16,
        top: 560,
        width: 300,
        height: 60,
        revision: 1,
        visibleLeft: 0,
        visibleTop: 0,
        visibleRight: 300,
        visibleBottom: 60,
        cornerRadius: 16,
      },
      fixedIsland: true,
      targetLeft: 230,
      targetTop: 770,
      topBarExitDistance: 64,
      dockExitDistance: 360,
    });
    assert.ok(geometry);
    const linear = { flight: (t: number) => t, controlsExit: (t: number) => t, expand: (t: number) => t, easeOut: (t: number) => t };
    const sample = sampleReaderSessionLaunch(0, geometry, linear, false);

    // 1) Forward launch preparingProxy (recovering=false): actor visibility must NOT emit or consume launchSourceReadyGeneration.
    const base = harness.getFacts();
    const preparing: ReaderControlPanelFacts = {
      ...base,
      launch: {
        sample,
        generation: 1,
        sourceKind: kind,
        ownsControls: false,
        topBarOffsetY: sample.topBarOffsetY,
        dockOffsetY: sample.dockOffsetY,
        recovering: false,
      },
    };
    harness.deliverFacts(preparing);
    harness.host.onLaunchSourceVisible(kind);
    assert.deepEqual(
      harness.launchSourceReadyGenerations,
      [],
      `${kind} forward launch must not emit launchSourceReady before reverse handoff`,
    );

    // 2) Stage presenting (ownsControls=true, recovering=false): still must not emit.
    const presenting: ReaderControlPanelFacts = {
      ...preparing,
      launch: { ...preparing.launch, ownsControls: true, recovering: false },
    };
    harness.deliverFacts(presenting);
    assert.deepEqual(harness.launchSourceReadyGenerations, []);

    // 3) Reverse handoff (ownsControls=false, recovering=true):
    //    Must NOT auto-complete before the real playback bar reports visible.
    const handoff: ReaderControlPanelFacts = {
      ...presenting,
      launch: { ...presenting.launch, ownsControls: false, recovering: true },
    };
    harness.deliverFacts(handoff);
    assert.deepEqual(
      harness.launchSourceReadyGenerations,
      [],
      `${kind} reverse handoff must wait until the real playback bar becomes visible`,
    );

    // 3b) Mismatched source kind during reverse handoff must be ignored.
    const mismatchedKind = kind === 'quickTts' ? 'quickAutoPage' : 'quickTts';
    harness.host.onLaunchSourceVisible(mismatchedKind);
    assert.deepEqual(harness.launchSourceReadyGenerations, []);

    // 4) Real playback bar becomes visible after mounting -> emits launchSourceReady once for generation 1 with exact actorId.
    harness.host.onLaunchSourceVisible(kind);
    harness.host.onLaunchSourceVisible(kind);
    assert.deepEqual(harness.launchSourceReadyGenerations, [1]);
    assert.deepEqual(harness.launchSourceReadyEvents, [
      { generation: 1, actorId: `reader-session-morph-${kind}` },
    ]);

    harness.host.unmount();
  }
});
