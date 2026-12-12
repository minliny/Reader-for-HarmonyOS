import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  createReaderControlSessionState,
  dismissReaderControlSession,
  openReaderControlSession,
  readerControlHostClosing,
  readerControlHostVisible,
  setReaderControlHostPage,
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
import { createDefaultReaderControlLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { READER_CONTROL_MR1_DOCK_TRANSLATE_Y } from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { buildReaderSessionLaunchGeometry } from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchPresentation.ts';
import { ReaderSessionLaunchController } from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchController.ts';

function stripArkUiStructsAndBuilders(source: string): string {
  // Strip @Component struct ... { ... } and @Builder functions so non-UI classes
  // in .ets files can be executed directly under Node's TypeScript stripper.
  let out = source.replace(/@(?:Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g, '');
  const removeBlock = (text: string, markerRe: RegExp): string => {
    let result = text;
    while (true) {
      const m = markerRe.exec(result);
      if (!m) break;
      const braceStart = result.indexOf('{', m.index);
      if (braceStart < 0) break;
      let depth = 0;
      let end = braceStart;
      for (let i = braceStart; i < result.length; i += 1) {
        if (result[i] === '{') depth += 1;
        else if (result[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
      result = result.slice(0, m.index) + result.slice(end);
    }
    return result;
  };
  out = removeBlock(out, /@Component\s+(?:export\s+)?struct\s+[A-Za-z0-9_]+\s*\{/);
  out = removeBlock(out, /@Builder\s+(?:export\s+)?function\s+[A-Za-z0-9_]+\s*\([^)]*\)\s*\{/);
  return out;
}

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }) };',
    '@ohos.vibrator': 'export default { startVibration: async () => {} };',
    '../../../ui/foundation/ReaderMotionPolicy': 'export function readerMotionReducedFadeParam(onFinish) { return { duration: 150, onFinish }; }',
    '../application/ReadingPlatformBridge': 'export function subscribeReaderHoldingHand() { return () => {}; }',
    './ReaderControlPanelHost': 'export class ReaderControlPanelFrame { constructor(facts) { Object.assign(this, facts); } } export function ReaderControlPanel() {}',
  },
  load(url) {
    const parsed = new URL(url);
    if (
      parsed.protocol === 'file:' &&
      (parsed.pathname.endsWith('/ReaderControlPanelSurface.ets') ||
        parsed.pathname.endsWith('/ReaderControlDirectoryHost.ets'))
    ) {
      const raw = readFileSync(fileURLToPath(parsed), 'utf8');
      const stripped = stripArkUiStructsAndBuilders(raw);
      return {
        format: 'module',
        source: stripTypeScriptTypes(stripped, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    return undefined;
  },
});

const { ReaderControlPanelMotionPaint, ReaderControlPanelRuntimeHost } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlPanelSurface.ets'
);
const { ReaderControlDirectorySession } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryHost.ets'
);
hooks.deregister();

function makeFacts(reduceMotion: boolean): ReaderControlPanelFacts {
  const layout = createDefaultReaderControlLayout(360, 800, false);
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

function makeRuntimeHarness(options: { reduceMotion: boolean; onVisualIntent?: (state: ReaderControlSessionState) => void }) {
  const paint = new ReaderControlPanelMotionPaint();
  let facts = makeFacts(options.reduceMotion);
  let linked: ReaderControlSessionState = createReaderControlSessionState();
  const publishedSessions: ReaderControlSessionState[] = [];
  const visualIntents: ReaderControlSessionState[] = [];
  const pendingOnFinish: Array<() => void> = [];
  let syncProgressCalls = 0;

  const env = {
    facts: () => facts,
    paint: () => paint,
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
    setReduceMotion(value: boolean) { facts = makeFacts(value); },
    publishedSessions,
    visualIntents,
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

test('ReaderSessionLaunchController + ReaderControlDirectorySession coordinate capsule ownership, 380ms settle, reduceMotion settle, and handoff', () => {
  const linear = (t: number): number => t;
  const launchController = new ReaderSessionLaunchController({ flight: linear, expand: linear, easeOut: linear });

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

  // Advance to 380ms settle, then toggle reduceMotion=true mid-ownership.
  const settled = launchController.advance(started.generation, 1032 + 380);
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
