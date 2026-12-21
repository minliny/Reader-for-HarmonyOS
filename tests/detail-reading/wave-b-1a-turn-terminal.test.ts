// Node pre-check for Wave B sub-batch 1A (A1-1, A1-6, A1-8, A1-13).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_HILOG_STUB,
  STRICT_IMAGEKIT_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

let nativeEvents: ((event: number, generation: number, detail: number) => void) | undefined;
let nativeReadyMask = 0b111;
let nativeEndGestureResult = true;
let nativeCommitSlotsResult = true;
let nativeCommittedSlotsGen = -1;

const mockNative = {
  setEventCallback: (_id: string, cb: (event: number, generation: number, detail: number) => void) => {
    nativeEvents = cb;
    return true;
  },
  releaseHost: () => {},
  readyMask: () => nativeReadyMask,
  setDynamicHighlights: () => true,
  configure: () => true,
  updateViewport: () => true,
  setSurface: () => true,
  uploadTexture: () => true,
  clearTexture: () => true,
  updateInput: () => true,
  endGesture: () => nativeEndGestureResult,
  settle: () => true,
  regrab: () => ({ generation: 1, edgeX: 100, edgeY: 0, theta: 0 }),
  startProgrammatic: () => true,
  startAutomaticTimeline: () => true,
  commitSlots: () => nativeCommitSlotsResult,
  retainTerminalFrame: () => true,
  releaseTerminalFrame: () => true,
  clearSurface: () => true,
  committedSlotsGeneration: () => nativeCommittedSlotsGen,
  completedTerminalGeneration: () => -1,
  retainedTerminalGeneration: () => -1,
};

(globalThis as Record<string, unknown>).__waveB1aNative = mockNative;

const filteredCommonSpecifiers: Record<string, string> = { ...READING_COMMON_SPECIFIERS };
delete filteredCommonSpecifiers['./BookTurnNativeBridge'];

const filteredCommonSuffixes: Record<string, string> = {};
for (const [k, v] of Object.entries(READING_COMMON_SUFFIXES)) {
  if (!k.includes('BookTurnNativeBridge')) filteredCommonSuffixes[k] = v;
}

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  suffixes: filteredCommonSuffixes,
  specifiers: {
    ...filteredCommonSpecifiers,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}\nexport class ComponentContent {}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.ImageKit': STRICT_IMAGEKIT_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }) };',
    '@ohos.arkui.UIContext': 'export class UIContext {}',
    'libreader_bookturn_napi.so': 'export default globalThis.__waveB1aNative;',
    '../../../app/ReaderMemoryTrim': 'export function observeReaderMemoryTrim() { return () => {}; }',
    '../../../ui/foundation/MotionSpec': 'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    './MotionSpec': 'export class MotionSpecEntry {} export function motionAnimateParam() { return {}; } export function motionSpecGet() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderMotionClock': 'export function readerMotionNowMs() { return 0; }',
    '../../../ui/foundation/ReaderMotionPolicy': 'export function readerMotionReducedFadeParam(fn) { fn?.(); return {}; }',
    '../../../ui/foundation/ReaderThemeRegistry': 'export function readerAppColor() { return "#000"; } export function readerThemeDefinition() { return { scheme: "day", paperStart: "#fff", ink: "#000" }; }',
    '../../../ui/foundation/ReaderKeyboardBack': 'export function readerControlKeyboardVisible() { return false; }',
    '../../../ui/foundation/ReaderTransitionSignals': 'export function readerBeginTransition() {} export function readerTransitionsEnabled() { return false; }',
    '../../../ui/foundation/ReaderFonts': 'export function readerRegisteredFontFamily(_f, family) { return family; }',
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
    '../application/ReadingPlatformBridge': 'export function readerHardwareKeyboardShortcut() { return undefined; }',
    './ReadingSurface': 'export const ReadingSurface = () => {};',
    './ReaderPageTurnStage': 'export class ReaderPageTurnRenderPage {}',
  },
  resolve(specifier, context) {
    const parentURL = (context as { parentURL?: string })?.parentURL;
    if (!parentURL?.startsWith('file://') || !specifier.startsWith('.')) return undefined;
    const base = path.resolve(path.dirname(fileURLToPath(parentURL)), specifier);
    for (const ext of ['.ts', '.ets']) {
      if (existsSync(base + ext)) return { url: pathToFileURL(base + ext).href, shortCircuit: true };
    }
    return undefined;
  },
  load(url) {
    if (url.endsWith('/ReaderPageTurnStage.ets')) {
      return { format: 'module', shortCircuit: true, source: 'export class ReaderPageTurnRenderPage {}\n' };
    }
    if (url.endsWith('/ReadingSurface.ets')) {
      return { format: 'module', shortCircuit: true, source: 'export const ReadingSurface = () => {};\n' };
    }
    if (url.endsWith('/MotionSpec.ets') || url.endsWith('/MotionSpec.ts')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export class MotionSpecEntry {} export function motionAnimateParam() { return {}; } export function motionSpecGet() { return {}; } export function readerMotionStandardCurve() { return {}; }\n',
      };
    }
    if (url.endsWith('/BookTurnNativeBridge.ets')) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const stripped = source
        .replace(/@Builder\s*function\s+BookTurnTextureBuilder[\s\S]*$/, 'function BookTurnTextureBuilder() {}\n')
        .replace(/^@Builder\s*$/gm, '');
      return {
        format: 'module',
        shortCircuit: true,
        source: stripTypeScriptTypes(stripped, { mode: 'strip', sourceUrl: url }),
      };
    }
    return undefined;
  },
});

const {
  BookTurnNativeBridge,
  BookTurnPresentationSession,
  BOOK_TURN_EVENT_SLOTS_COMMITTED,
  BOOK_TURN_TEXTURE_CURRENT,
  BOOK_TURN_TEXTURE_NEXT,
  BOOK_TURN_TEXTURE_PREVIOUS,
} = await import('../../entry/src/main/ets/features/reading/ui/BookTurnNativeBridge.ets');
const { ReaderPageTurnController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
const { ReadingPageTurnCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPageTurnCoordinator.ts');
const { ReaderAutoPageCoordinator } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderAutoPageCoordinator.ts');
const { createDefaultReaderSettingsSnapshot } =
  await import('../../entry/src/main/ets/common/reading/ReaderSettingsState.ts');
hooks.deregister();

test('A1-8: slots-ack timeout rotates capturedIdentities via BookTurnPresentationSession and ignores late duplicate ACK', () => {
  nativeEvents = undefined;
  nativeReadyMask = 0b111;
  nativeCommitSlotsResult = true;
  nativeCommittedSlotsGen = -1;

  const session = new BookTurnPresentationSession('test-comp');
  const seenEvents: number[] = [];
  const policy = {
    generation: 7,
    animationFinished: true,
    gesture: { phase: 'idle' },
    nativeEvent: (kind: string) => kind,
    confirmFrame: () => true,
    canScheduleFrame: () => true,
    recordVisualEndpoint: () => {},
  };
  const prepared = {
    commitStarted: true,
    commitSucceeded: true,
    prepared: undefined,
    deadlineAction: () => 'slots-ack',
    armDeadline: () => {},
    reset: () => {},
  };
  const host = {
    projection: {
      pageTurnSettlementActive: true,
      pageTurnReadinessRevision: 0,
      bookTurnSurfaceOpacity: 1,
      bookTurnRuntimeFailed: false,
      pageTurnRenderRevision: 1,
    },
    context: () => ({ postFrameCallback: () => {} }),
    mounted: () => true,
    sessionMounted: () => true,
    exiting: () => false,
    lifecycle: () => 1,
    surfaceMounted: () => true,
    simulation: () => true,
    launchBlocked: () => false,
    controlVisible: () => false,
    ready: () => true,
    preparing: () => false,
    preparationGeneration: () => 1,
    inputPhase: () => 'settling',
    viewportWidth: () => 400,
    viewportHeight: () => 800,
    reduceMotion: () => false,
    layout: () => ({}),
    appearance: () => ({}),
    currentPage: () => ({}),
    preparedPage: () => undefined,
    textureReady: () => {},
    framePresented: () => {},
    join: () => {},
    finishRollback: () => {},
    finishSuccessfulPresentation: () => {},
    automaticStartPending: () => false,
    clearAutomaticStart: () => {},
    cancelAutomaticStart: () => {},
    animateRollback: () => {},
    onPresentationReady: () => {},
    handoffPendingProgress: () => {},
    invalidateTextures: () => {},
  };

  // Seed identities via direct internal state (test verifies session rotation on timeout ACK).
  (session as unknown as { capturedIdentities: string[] }).capturedIdentities = ['prev', 'curr', 'next'];
  const bridge = Object.create(BookTurnNativeBridge.prototype) as {
    session: typeof session;
    host: typeof host;
    policy: typeof policy;
    prepared: typeof prepared;
    phase: string;
    awaitingSlots: boolean;
    recoverDeadline(generation: number): void;
    armDeadline(generation: number): void;
    onNativeEvent(event: { event: number; generation: number; detail: number }): void;
  };
  session.mount((ev: { event: number; generation: number; detail: number }) => {
    seenEvents.push(ev.event);
    bridge.onNativeEvent(ev);
  });
  assert.equal(session.commitSlots(7, 'next'), true);
  bridge.session = session;
  bridge.host = host;
  bridge.policy = policy;
  bridge.prepared = prepared;
  bridge.phase = 'logicalPromoted';
  bridge.awaitingSlots = true;
  bridge.armDeadline = () => {};
  const bridgeAny: Record<string, unknown> = bridge;
  bridgeAny['scheduleSurfaceRelease'] = () => {};

  // Trigger timeout slots-ack recovery.
  bridge.recoverDeadline(7);
  assert.equal(session.capturedIdentity(BOOK_TURN_TEXTURE_PREVIOUS), 'curr');
  assert.equal(session.capturedIdentity(BOOK_TURN_TEXTURE_CURRENT), 'next');
  assert.equal(session.capturedIdentity(BOOK_TURN_TEXTURE_NEXT), '');
  assert.equal(bridge.awaitingSlots, false);

  // Late real SLOTS_COMMITTED for generation 7 must NOT rotate a second time.
  assert.ok(nativeEvents);
  nativeEvents!(BOOK_TURN_EVENT_SLOTS_COMMITTED, 7, 0);
  assert.equal(session.capturedIdentity(BOOK_TURN_TEXTURE_PREVIOUS), 'curr');
  assert.equal(session.capturedIdentity(BOOK_TURN_TEXTURE_CURRENT), 'next');
  assert.equal(session.capturedIdentity(BOOK_TURN_TEXTURE_NEXT), '');
  assert.equal(seenEvents.filter((e) => e === BOOK_TURN_EVENT_SLOTS_COMMITTED).length, 2);
});

test('A1-1: (a) pointerDown blocks background preparation; (b) recoverPreparation wakes deferred Back exit', () => {
  let exitRequested = false;
  let postFrameCallbacks: Array<{ onFrame?: () => void }> = [];
  const coordinator = new ReadingPageTurnCoordinator(
    { cancelDeadline: () => {}, reset: () => {} } as never,
    { gesture: { phase: 'idle' }, rapidTurn: undefined },
  );
  coordinator.deferExit(true);

  const ctrl = Object.create(ReaderPageTurnController.prototype) as Record<string, unknown>;
  ctrl.pointerDown = true;
  ctrl.activePreparation = undefined;
  ctrl.coordinator = coordinator;
  ctrl.ctx = {
    renderState: {
      published: {
        mounted: true,
        exiting: false,
        ready: true,
        lifecycleGeneration: 1,
        paginationWork: { busy: false },
      },
      pageTurn: { pageTurnSettlementActive: false, pageTurnRenderRevision: 0 },
      overlay: { launchRenderWorkBlocked: () => false },
      continuousActive: () => false,
      chrome: {
        readerSettingsSnapshot: createDefaultReaderSettingsSnapshot(),
        controlSession: { visible: false },
      },
    },
    route: {
      appForeground: () => true,
      chapterSelectionToken: () => 1,
      uiContext: () => ({ postFrameCallback: (cb: { onFrame?: () => void }) => { postFrameCallbacks.push(cb); } }),
    },
    shared: {
      autoPage: { resumePendingTurn: () => {} },
    },
  };
  ctrl.preparationQueue = { remove: () => {} };
  ctrl.bridge = { preferredDirection: undefined, scheduleTextures: () => {} };
  ctrl.effects = {
    requestExit: () => { exitRequested = true; },
    discardAdjacentMeasurement: () => {},
    invalidateSpeechFollow: () => {},
    scheduleSpeechFollow: () => {},
  };
  ctrl.rapidHost = () => ({
    interactionEnabled: () => true,
    lifecycleActive: () => true,
    controlVisible: () => false,
    pointerHeld: () => true,
    workInFlight: () => false,
    canTurnPage: () => true,
    continuous: () => false,
  });

  // (a) laneBlocked must be true while pointerDown is true.
  const port = (ctrl as { preparationPort: () => { laneBlocked: () => boolean } }).preparationPort();
  assert.equal(port.laneBlocked(), true);
  ctrl.pointerDown = false;
  assert.equal(port.laneBlocked(), false);

  // (b) When preparation fails after Back cleared rapid intent, deferred exit must wake.
  (ctrl as { recoverPreparation: (d: string, e: Error, l: number) => void }).recoverPreparation(
    'next',
    new Error('cancelled'),
    1,
  );
  assert.equal(exitRequested, true);
  assert.equal(postFrameCallbacks.length, 1);
});

test('A1-6: regrab clears auto-page awaitingPageCommit before rollback wipes activePreparedOrigin', () => {
  let scheduled = 0;
  const autoPage = new ReaderAutoPageCoordinator({
    now: () => 1000,
    schedule: () => ++scheduled,
    cancel: () => {},
    active: () => true,
    ready: () => true,
    canResumeTurn: () => true,
    turn: () => ({ kind: 'started' }),
    changed: () => {},
  });
  autoPage.start();
  const startedState = autoPage.snapshot();
  // Enter awaitingPageCommit by forcing a turn due.
  autoPage.requestTurn(startedState.generation);
  (autoPage as unknown as { state: { awaitingPageCommit: boolean; remainingSeconds: number } }).state.awaitingPageCommit = true;
  (autoPage as unknown as { state: { awaitingPageCommit: boolean; remainingSeconds: number } }).state.remainingSeconds = 0;
  assert.equal(autoPage.snapshot().awaitingPageCommit, true);

  const coordinator = new ReadingPageTurnCoordinator(
    { cancelDeadline: () => {}, reset: () => {} } as never,
    { gesture: { phase: 'settling', direction: 'next' }, rapidTurn: undefined },
  );
  coordinator.generation = 1;
  coordinator.canRegrab = () => true;
  coordinator.completeRapid = () => {};
  coordinator.hasSlide = () => true;
  coordinator.slidePosition = () => -120;

  const ctrl = Object.create(ReaderPageTurnController.prototype) as Record<string, unknown>;
  ctrl.coordinator = coordinator;
  ctrl.settlement = { commitSucceeded: false, cancelDeadline: () => {}, reset: () => {} };
  ctrl.automaticStart = undefined;
  ctrl.activePreparedOrigin = 'autoTimer';
  ctrl.activePreparedAutoGeneration = startedState.generation;
  ctrl.usesBookTurnSimulation = () => false;
  ctrl.resetTurnSettlement = () => {
    ctrl.activePreparedOrigin = 'manual';
    ctrl.activePreparedAutoGeneration = 0;
    ctrl.automaticStart = undefined;
  };
  ctrl.ctx = {
    renderState: {
      pageTurn: {
        pageTurnDirection: 'next',
        pageTurnSettlementActive: true,
        pageTurnOffsetX: -120,
        bookTurnSurfaceOpacity: 0,
      },
      session: { autoPageRevision: 0 },
    },
    shared: { autoPage },
  };

  const resumed = (ctrl as { regrab: (...args: unknown[]) => unknown }).regrab(400, 800, 10, 10, 100, 'previous');
  assert.ok(resumed);
  assert.equal(autoPage.snapshot().awaitingPageCommit, false);
  (ctrl as { rearmAutomaticAfterRollback: () => void }).rearmAutomaticAfterRollback();
  assert.equal(scheduled > 0, true);
});

test('A1-13: native simulation endGesture rollback consumes paired onTurn', () => {
  nativeEndGestureResult = false;
  const coordinator = new ReadingPageTurnCoordinator(
    { cancelDeadline: () => {}, reset: () => {} } as never,
    { gesture: { phase: 'settling', direction: 'next' }, rapidTurn: undefined },
  );
  coordinator.generation = 3;

  const ctrl = Object.create(ReaderPageTurnController.prototype) as Record<string, unknown>;
  ctrl.coordinator = coordinator;
  ctrl.bridge = {
    motion: {
      active: true,
      generation: 3,
      direction: 'next',
      verticalPrevious: false,
      viewportWidth: 400,
      viewportHeight: 800,
      startX: 300,
      startY: 400,
      pointerX: 100,
      pointerY: 400,
      eventTimeMs: 50,
    },
    phase: 'tracking',
    session: { endGesture: () => false },
    armDeadline: () => {},
  };
  ctrl.ctx = {
    renderState: {
      pageTurn: { bookTurnRuntimeFailed: false },
      chrome: {},
    },
    route: {},
    shared: {
      pageGeometry: {
        sessionViewportWidth: () => 400,
        sessionViewportHeight: () => 800,
      },
    },
  };
  ctrl.prepared = () => undefined;
  ctrl.preparedIsFresh = () => false;
  ctrl.finishRollback = () => {
    // Mirrors retirePointer() running inside completeRollback.
    coordinator.expireNativePointerTurn();
  };

  (ctrl as { updateNativeGesture: (s: unknown) => void }).updateNativeGesture({
    phase: 'settling',
    direction: 'next',
    settleTarget: 'commit',
    currentLocalX: 100,
    currentLocalY: 400,
    eventTimeMs: 60,
  });

  // Paired onTurn emitted immediately after gestureChanged must be consumed.
  const outcome = coordinator.request(
    'next',
    {
      invalidateSpeechFollow: () => {},
      lifecycleActive: () => true,
      interactionEnabled: () => true,
      controlVisible: () => false,
      directBoundary: () => undefined,
      finishDirectGesture: () => {},
      pointerHeld: () => false,
      prioritize: () => {},
      workInFlight: () => false,
      canTurnPage: () => true,
      continuous: () => false,
      requiresPreparedPage: () => false,
      prepared: () => true,
      prepare: () => {},
      openControl: () => {},
      perform: () => {
        throw new Error('paired onTurn must NOT trigger a second page turn after native rollback');
      },
      recordStarted: () => {},
    },
    true,
  );
  assert.equal(outcome.kind, 'started');
});
