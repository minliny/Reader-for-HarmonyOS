import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SDK_KEYS } from '../../scripts/lib/development-environment.mjs';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';
import { resolveHarmonyTool } from '../../scripts/lib/harmony-toolchain.mjs';
import { isHermeticHarmonyT0Ci } from '../../scripts/lib/workspace-repositories.mjs';
import {
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  ReaderDetailSceneTransition,
  readerDetailSceneOpacity,
  readerRouteMotionPose,
} from '../../entry/src/main/ets/app/navigation/ReaderRouteMotionModel.ts';

const PUSH_MS = 260;
const POP_MS = 240;
const REDUCED_MS = 120;
const GRACE_MS = 300;

// Only the view declarations use ArkUI's trailing-closure syntax. Leave the
// typed lifecycle methods, their imports, and the transition owners executable.
function hostLogic(source: string): string {
  if (!source.includes('export struct ')) {
    return source.split(/^@\w+\r?\n(?=(?:export )?function )/m, 1)[0];
  }
  return source
    .replace(/^  (?:@\w+\r?\n  (?:private )?\w+\([^\r\n)]*\)|build\(\)) \{(?:[^\r\n]*\}|\r?\n[\s\S]*?^  \})\r?$/gm, '')
    .replace(/\bimport\s+lazy\s+/g, 'import ')
    .replace(/@Component\s+export\s+struct\s+(\w+)/g, 'export class $1')
    .replace(/^([ \t]*)(?:@\w+(?:\([^)\n]*\))?[ \t]*)+/gm, '$1');
}

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\nexport const LengthMetrics = { vp: (value) => value };`,
    '@kit.UIDesignKit': `
      export const BlurStrategy = {};
      export const DividerShowType = {};
      export const HdsNavDestination = {};
      export const HdsNavDestinationTitleMode = {};
      export const HdsNavigation = {};
      export const HdsNavigationTitleMode = {};
      export const hdsMaterial = {};
    `,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves':
      'export default { cubicBezierCurve: (...points) => ({ points, interpolate: (p) => p * p }), initCurve: () => ({ interpolate: (p) => p }), springMotion: () => ({}) };',
  },
  suffixes: {
    '/composition/RetainedReaderScene': 'export function RetainedReaderScene() {}',
    '/navigation/ReaderRouteMotion': 'export function readerSceneTransition() { return {}; }',
    '/navigation/ReaderNavigation': `
      export function retainedReaderRoute() { return undefined; }
      export class ReaderNavigation {}
    `,
    '/navigation/ReaderRouteChromePolicy': 'export function readerSecondaryChromeRoute() { return false; }',
    '/navigation/ReaderRootTitleBarActionPolicy': `
      export function resolveRootDestinationPopInitiationPresence() { return undefined; }
      export function resolveRootDestinationPreviewPresence() { return undefined; }
    `,
    '/navigation/ReaderSettingsPresentationPolicy': 'export function readerRebaseSettingsViewport(value) { return value; }',
    '/ui/foundation/ReaderTransitionSignals': `
      export const READER_DETAIL_TRANSITION_HEADER = 'reader-detail-transition-header';
      export const READER_DETAIL_PRIMARY_ACTION = 'reader-detail-primary-action';
      export function readerTransitionsEnabled() { return globalThis.__detailTransitionEnabled === true; }
      export function readerTransitionFrameSamplingEnabled() { return globalThis.__detailFrameSampling === true; }
      export function readerBeginTransition(observation) {
        const log = globalThis.__detailTransitionLog;
        if (Array.isArray(log)) log.push(observation);
      }
      export function readerRouteTransitionLaneId(surface, lane) { return 'reader-route-transition:' + surface + ':' + lane; }
      export function readerTransitionActorX() { return undefined; }
    `,
    '/ui/foundation/ReaderLayoutInvariantSignals': `
      export const READER_LAYOUT_DEBUG_BUILD = false;
      export const READER_LAYOUT_INVARIANT_PROPERTY = '';
    `,
    '/ui/foundation/ReaderMotionClock': 'export function readerMotionNowMs() { return 0; }',
    '/ui/foundation/ReaderThemeRegistry': 'export function readerAppColor() { return "#000000"; }',
    '/ui/foundation/ReaderAppColors': 'export function readerAppColor() { return "#000000"; }',
    '/ui/layout/ReaderPageNativeAttributes': 'export function readerLayoutCarrierResponseRegion() { return {}; }',
    '/ui/layout/ReaderScrollLayout': 'export const READER_TOP_BAR_HEIGHT_VP = 56;',
    '/common/HarmonyCapabilityPolicy': `
      export function resolveReaderAppearanceTransitionTiming(reduceMotion) {
        return { totalMs: 0, outgoingDurationMs: 0, incomingDelayMs: 0, incomingDurationMs: 0, reducedMotion: reduceMotion };
      }
      export function isReaderNativeChromeStyle() { return false; }
      export function isReaderRealtimeBlurEnabled() { return false; }
      export function resolveReaderCustomSurfacePaint() { return {}; }
      export function readerCustomSurfacePaint() { return {}; }
      export function normalizeReaderNavigationPreferences(value) { return value ?? {}; }
      export function defaultNavigationPreferences() { return {}; }
    `,
    '/common/HarmonyCapabilityProbe': 'export const readerHarmonyCapabilities = {};',
    '/ui/chrome/ReaderSecondaryChrome': `
      export class ReaderSecondaryChrome {}
      export function ReaderSecondaryTitleBar() {}
    `,
    '/ui/surfaces/ReaderSurfaceMaterial': `
      export function defaultNavigationPreferences() { return {}; }
      export class ReaderFrostedSurfaceModifier {}
      export class ReaderModalScrimModifier {}
      export function readerCustomSurfacePaint() { return {}; }
    `,
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return undefined;
    const policy = parsed.pathname.endsWith('/ReaderMotionPolicy.ets');
    if (!policy && !parsed.pathname.endsWith('/AppReadingRouteSurface.ets') &&
      !parsed.pathname.endsWith('/ReaderRouteStackSurface.ets')) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    // Node strips only explicitly marked type imports. MotionSpecEntry is an ArkTS interface.
    const source = policy ? raw.replace(', MotionSpecEntry }', ', type MotionSpecEntry }') : hostLogic(raw);
    return {
      format: 'module',
      source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});

// Keep the real product timings and curve selection. Only the OS curve
// factory is deterministic here, so incorrect interpolation is observable.
const globals = globalThis as Record<string, unknown>;
const previousCurve = globals.Curve;
globals.Curve = { Ease: 0, EaseIn: 1, EaseOut: 2, EaseInOut: 3 };
const { readerMotionStandardCurve } = await import('../../entry/src/main/ets/ui/foundation/MotionSpec.ets');
if (previousCurve === undefined) delete globals.Curve;
else globals.Curve = previousCurve;
const previousStack = globals.NavPathStack;
after(() => {
  if (previousStack === undefined) delete globals.NavPathStack;
  else globals.NavPathStack = previousStack;
});
globals.NavPathStack = class {
  getAllPathName() { return []; }
  size() { return 0; }
  pushPath() {}
  pop() {}
  replacePath() {}
};
const { AppReadingDetailMotion } = await import('../../entry/src/main/ets/pages/AppReadingRouteSurface.ets');
const { ReaderRouteStackSurface } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderRouteStackSurface.ets'
);
hooks.deregister();

function createFakeClock() {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let nextId = 1;
  const timers: Array<{ id: number; fn: () => void; ms: number; cleared: boolean }> = [];
  const clearedIds: number[] = [];
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    const entry = { id: nextId, fn, ms: Number(ms), cleared: false };
    nextId += 1;
    timers.push(entry);
    return entry.id;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((id: number) => {
    clearedIds.push(id);
    const entry = timers.find(timer => timer.id === id);
    if (entry !== undefined) entry.cleared = true;
  }) as unknown as typeof clearTimeout;
  return {
    timers,
    clearedIds,
    restore() {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    },
  };
}

type DetailSnapshot = ReturnType<ReaderDetailSceneTransition['snapshot']>;

function createDetailHarness(options: {
  reduceMotion?: boolean;
  frameSampling?: boolean;
  transitionsEnabled?: boolean;
} = {}) {
  const clock = createFakeClock();
  let published: DetailSnapshot = undefined;
  const snapshots: DetailSnapshot[] = [];
  const frames: Array<{ onFrame?: (time: number) => void; onIdle?: (remaining: number) => void }> = [];
  const animateCalls: Array<{ duration: number; curve: unknown; onFinish?: () => void }> = [];
  const animators: Array<{
    params: Record<string, unknown>;
    onFrame?: (fraction: number) => void;
    onFinish?: () => void;
    playCalls: number;
    cancelCalls: number;
  }> = [];
  const transitionLog: Array<Record<string, unknown>> = [];
  const state = {
    reduceMotion: options.reduceMotion ?? false,
    foreground: true,
    width: 400,
    canPreview: true,
    bookKey: 'local\u0000book',
    backCalls: 0,
  };
  (globalThis as Record<string, unknown>).__detailTransitionEnabled = options.transitionsEnabled ?? false;
  (globalThis as Record<string, unknown>).__detailFrameSampling = options.frameSampling ?? false;
  (globalThis as Record<string, unknown>).__detailTransitionLog = transitionLog;

  const ui = {
    postFrameCallback(callback: { onFrame?: (time: number) => void; onIdle?: (remaining: number) => void }) {
      frames.push(callback);
    },
    animateTo(param: { duration: number; curve: unknown; onFinish?: () => void }, apply: () => void) {
      animateCalls.push({ duration: param.duration, curve: param.curve, onFinish: param.onFinish });
      apply();
    },
    createAnimator(params: Record<string, unknown>) {
      const animator = {
        params,
        onFrame: undefined as ((fraction: number) => void) | undefined,
        onFinish: undefined as (() => void) | undefined,
        playCalls: 0,
        cancelCalls: 0,
        play() { this.playCalls += 1; },
        cancel() { this.cancelCalls += 1; },
      };
      animators.push(animator);
      return animator;
    },
    getAttachedFrameNodeById() { return null; },
  };

  let motion!: InstanceType<typeof AppReadingDetailMotion>;
  motion = new AppReadingDetailMotion({
    current: () => published,
    publish: (snapshot: DetailSnapshot) => { published = snapshot; snapshots.push(snapshot); },
    ui: () => ui as never,
    reduceMotion: () => state.reduceMotion,
    foreground: () => state.foreground,
    viewportWidth: () => state.width,
    canPreview: () => state.canPreview,
    bookKey: () => state.bookKey,
    back: () => {
      state.backCalls += 1;
      motion.back();
      return true;
    },
  });

  type FrameCallbackLike = { onFrame?: (time: number) => void; onIdle?: (remaining: number) => void };
  function stepFrame(): FrameCallbackLike {
    const callback = frames.shift();
    assert.ok(callback, 'expected a queued post-frame callback');
    callback.onFrame?.(0);
    return callback;
  }

  function stepIdle(callback?: FrameCallbackLike) {
    const target = callback ?? frames.shift();
    assert.ok(target, 'expected a queued post-frame idle callback');
    target.onIdle?.(0);
  }

  function runPostLayout() {
    const callback = stepFrame();
    // ReaderPostLayoutFrame.onFrame queues a fallback frame before idle delivery.
    const fallback = frames.shift();
    stepIdle(callback);
    fallback?.onFrame?.(0);
  }

  function cleanup() {
    clock.restore();
    delete (globalThis as Record<string, unknown>).__detailTransitionEnabled;
    delete (globalThis as Record<string, unknown>).__detailFrameSampling;
    delete (globalThis as Record<string, unknown>).__detailTransitionLog;
  }

  return {
    motion, state, clock, frames, animateCalls, animators, snapshots, transitionLog,
    getPublished: () => published,
    stepFrame, stepIdle, runPostLayout, cleanup,
  };
}

function createLaneHarness() {
  const lane = new ReaderRouteStackSurface();
  lane.surfaceId = 'reader-app-route-stack';
  lane.route = 'detail';
  lane.viewportWidth = 400;
  lane.reduceMotion = false;
  lane.paint = undefined;
  lane.pendingPushLane = undefined;
  lane.pendingPushFromRoot = false;
  lane.pendingPushTimer = -1;
  return lane;
}

function laneView(
  lane: InstanceType<typeof ReaderRouteStackSurface>,
  snapshot: DetailSnapshot,
  route: 'detail' | 'reading' = 'detail',
  reduceMotion: boolean = false,
) {
  lane.route = route;
  lane.readerDetailScene = snapshot;
  lane.reduceMotion = reduceMotion;
  lane.viewportWidth = 400;
  lane.paint = undefined;
  return {
    detailX: lane.laneX('detail', 'reader-detail-scene'),
    readingX: lane.laneX('reading', 'reader-detail-scene'),
    detailOpacity: lane.laneOpacity('detail', 'reader-detail-scene'),
    readingOpacity: lane.laneOpacity('reading', 'reader-detail-scene'),
    detailAcceptsInput: lane.laneAcceptsInput('detail'),
    readingAcceptsInput: lane.laneAcceptsInput('reading'),
  };
}

test('AppReadingDetailMotion pushes after native layout, settles covered, pops to retired, and clears/reopens with stale callbacks ignored', () => {
  const h = createDetailHarness({ transitionsEnabled: true });
  try {
    h.motion.open();
    assert.deepEqual(h.getPublished(), { generation: 1, phase: 'push', coverage: 0 });
    assert.equal(h.motion.matchesBook(), true);
    assert.equal(h.clock.timers.length, 0);
    assert.equal(h.animateCalls.length, 0);
    assert.equal(h.frames.length, 0);

    h.motion.animate();
    assert.equal(h.clock.timers.length, 1);
    assert.equal(h.clock.timers[0].ms, PUSH_MS + GRACE_MS);
    assert.equal(h.frames.length, 1);
    assert.equal(h.animateCalls.length, 0);
    assert.equal(h.transitionLog.length, 0);

    const layoutFrame = h.stepFrame();
    assert.equal(h.frames.length, 1);
    assert.equal(h.animateCalls.length, 0);
    h.stepIdle(layoutFrame);
    h.frames.shift()?.onFrame?.(0);
    assert.equal(h.frames.length, 0);
    assert.equal(h.animateCalls.length, 1);
    assert.equal(h.animateCalls[0].duration, PUSH_MS);
    assert.equal(h.animateCalls[0].curve, readerMotionStandardCurve());
    assert.deepEqual((h.animateCalls[0].curve as { points: number[] }).points, [0.2, 0, 0, 1]);
    assert.equal(h.transitionLog.length, 2);
    assert.equal(h.transitionLog[0].kind, 'route');
    assert.equal(h.transitionLog[0].action, 'push');
    assert.equal(h.transitionLog[0].staticMotion, false);
    assert.equal(h.transitionLog[1].kind, 'surface');
    assert.equal(h.transitionLog[1].action, 'mount');
    assert.deepEqual(h.transitionLog[1].nodes, [
      'reader-detail-transition-header',
      'reader-detail-primary-action',
    ]);
    assert.deepEqual(h.getPublished(), { generation: 1, phase: 'push', coverage: 1 });

    const pushFinish = h.animateCalls[0].onFinish;
    assert.equal(typeof pushFinish, 'function');
    pushFinish?.();
    assert.deepEqual(h.getPublished(), { generation: 2, phase: 'covered', coverage: 1 });
    assert.equal(h.clock.timers[0].cleared, true);
    const settledSnapshotCount = h.snapshots.length;
    pushFinish?.();
    assert.equal(h.snapshots.length, settledSnapshotCount);

    h.motion.back();
    assert.deepEqual(h.getPublished(), { generation: 3, phase: 'pop', coverage: 1 });
    h.motion.animate();
    assert.equal(h.clock.timers.length, 2);
    assert.equal(h.clock.timers[1].ms, POP_MS + GRACE_MS);
    h.runPostLayout();
    assert.equal(h.animateCalls.length, 2);
    assert.equal(h.animateCalls[1].duration, POP_MS);
    assert.equal(h.animateCalls[1].curve, readerMotionStandardCurve());
    assert.deepEqual(h.getPublished(), { generation: 3, phase: 'pop', coverage: 0 });
    const popFinish = h.animateCalls[1].onFinish;
    popFinish?.();
    assert.deepEqual(h.getPublished(), { generation: 4, phase: 'retired', coverage: 0 });
    assert.equal(h.clock.timers[1].cleared, true);

    const snapshotsBeforeClear = h.snapshots.length;
    h.motion.clear();
    assert.equal(h.getPublished(), undefined);
    assert.equal(h.motion.matchesBook(), false);
    assert.equal(h.snapshots.length, snapshotsBeforeClear + 1);
    const clearedSnapshots = h.snapshots.length;
    popFinish?.();
    h.clock.timers[1].fn();
    assert.equal(h.snapshots.length, clearedSnapshots);
    assert.equal(h.animateCalls.length, 2);

    h.state.bookKey = 'local\u0000book-2';
    h.motion.open();
    assert.equal(h.motion.matchesBook(), true);
    assert.deepEqual(h.getPublished(), { generation: 6, phase: 'push', coverage: 0 });
  } finally {
    h.cleanup();
  }
});

test('AppReadingDetailMotion frame-sampled push reverses into pop from the sampled pose and ignores stale frames and finish callbacks', () => {
  const h = createDetailHarness({ frameSampling: true });
  try {
    h.motion.open();
    h.motion.animate();
    h.runPostLayout();
    assert.equal(h.animators.length, 1);
    const pushAnimator = h.animators[0];
    assert.equal(pushAnimator.playCalls, 1);
    assert.deepEqual(pushAnimator.params, {
      duration: PUSH_MS,
      easing: 'linear',
      delay: 0,
      fill: 'forwards',
      direction: 'normal',
      iterations: 1,
      begin: 0,
      end: 1,
    });

    pushAnimator.onFrame?.(0.25);
    assert.deepEqual(h.getPublished(), { generation: 1, phase: 'push', coverage: 0.0625 });
    pushAnimator.onFrame?.(0.5);
    assert.deepEqual(h.getPublished(), { generation: 1, phase: 'push', coverage: 0.25 });

    h.motion.back();
    assert.deepEqual(h.getPublished(), { generation: 2, phase: 'pop', coverage: 0.25 });
    h.motion.animate();
    assert.equal(pushAnimator.cancelCalls, 1);
    assert.equal(h.clock.timers[0].cleared, true);
    assert.equal(h.clock.timers.length, 2);
    assert.equal(h.clock.timers[1].ms, Math.round(POP_MS * 0.25) + GRACE_MS);
    h.runPostLayout();
    assert.equal(h.animators.length, 2);
    const popAnimator = h.animators[1];
    assert.equal(popAnimator.playCalls, 1);
    assert.equal(popAnimator.params.duration, Math.round(POP_MS * 0.25));

    const afterInterrupt = h.snapshots.length;
    pushAnimator.onFrame?.(0.9);
    pushAnimator.onFinish?.();
    assert.equal(h.snapshots.length, afterInterrupt);

    popAnimator.onFrame?.(0.5);
    assert.deepEqual(h.getPublished(), { generation: 2, phase: 'pop', coverage: 0.1875 });
    popAnimator.onFinish?.();
    assert.deepEqual(h.getPublished(), { generation: 3, phase: 'retired', coverage: 0 });
    assert.equal(popAnimator.cancelCalls, 1);
    assert.equal(h.clock.timers[1].cleared, true);

    const afterRetire = h.snapshots.length;
    pushAnimator.onFrame?.(1);
    pushAnimator.onFinish?.();
    h.clock.timers[1].fn();
    assert.equal(h.snapshots.length, afterRetire);
  } finally {
    h.cleanup();
  }
});

test('AppReadingDetailMotion reduced motion uses fade timing, zero translation, coverage opacity and still respects input ownership', () => {
  const h = createDetailHarness({ reduceMotion: true, frameSampling: true });
  const lane = createLaneHarness();
  try {
    h.motion.open();
    h.motion.animate();
    assert.equal(h.clock.timers.length, 1);
    assert.equal(h.clock.timers[0].ms, REDUCED_MS + GRACE_MS);
    h.runPostLayout();
    assert.equal(h.animators.length, 1);
    assert.equal(h.animators[0].params.duration, REDUCED_MS);
    assert.equal(h.animators[0].params.easing, 'ease-out');

    h.animators[0].onFrame?.(0.4);
    assert.deepEqual(h.getPublished(), { generation: 1, phase: 'push', coverage: 0.4 });
    const pushLane = laneView(lane, h.getPublished(), 'detail', true);
    assert.equal(pushLane.detailX, 0);
    assert.equal(pushLane.readingX, 0);
    assert.equal(pushLane.detailOpacity, 0.4);
    assert.equal(pushLane.detailOpacity, readerDetailSceneOpacity(0.4, true));
    assert.equal(pushLane.readingOpacity, 0);
    assert.equal(pushLane.detailAcceptsInput, false);
    assert.equal(readerRouteMotionPose('push', 'child', 400, 0.4, true), 0);

    h.animators[0].onFrame?.(1);
    assert.deepEqual(h.getPublished(), { generation: 1, phase: 'push', coverage: 1 });
    assert.equal(laneView(lane, h.getPublished(), 'detail', true).detailAcceptsInput, false);
    h.animators[0].onFinish?.();
    assert.deepEqual(h.getPublished(), { generation: 2, phase: 'covered', coverage: 1 });
    const coveredLane = laneView(lane, h.getPublished(), 'detail', true);
    assert.equal(coveredLane.detailOpacity, 1);
    assert.equal(coveredLane.detailX, 0);
    assert.equal(coveredLane.detailAcceptsInput, true);

    h.motion.back();
    h.motion.animate();
    assert.equal(h.clock.timers[1].ms, REDUCED_MS + GRACE_MS);
    h.runPostLayout();
    assert.equal(h.animators.length, 2);
    assert.equal(h.animators[1].params.duration, REDUCED_MS);
    assert.equal(h.animators[1].params.easing, 'ease-out');
    h.animators[1].onFrame?.(0.5);
    assert.deepEqual(h.getPublished(), { generation: 3, phase: 'pop', coverage: 0.5 });
    const popLane = laneView(lane, h.getPublished(), 'detail', true);
    assert.equal(popLane.detailX, 0);
    assert.equal(popLane.detailOpacity, 0.5);
    assert.equal(popLane.detailAcceptsInput, false);
    h.animators[1].onFinish?.();
    assert.deepEqual(h.getPublished(), { generation: 4, phase: 'retired', coverage: 0 });
    const retiredLane = laneView(lane, h.getPublished(), 'detail', true);
    assert.equal(retiredLane.detailAcceptsInput, false);
    assert.equal(laneView(lane, h.getPublished(), 'reading', true).readingAcceptsInput, true);
  } finally {
    h.cleanup();
  }
});

test('AppReadingDetailMotion foreground loss and motion policy change settle active push or pop and cancel tasks', () => {
  const h = createDetailHarness({ frameSampling: true });
  try {
    h.motion.open();
    h.motion.animate();
    h.runPostLayout();
    const pushAnimator = h.animators[0];
    pushAnimator.onFrame?.(0.5);
    assert.deepEqual(h.getPublished(), { generation: 1, phase: 'push', coverage: 0.25 });

    h.motion.foregroundLost();
    assert.deepEqual(h.getPublished(), { generation: 2, phase: 'covered', coverage: 1 });
    assert.equal(pushAnimator.cancelCalls, 1);
    assert.equal(h.clock.timers[0].cleared, true);
    const afterForegroundSettle = h.snapshots.length;
    pushAnimator.onFrame?.(1);
    pushAnimator.onFinish?.();
    h.clock.timers[0].fn();
    assert.equal(h.snapshots.length, afterForegroundSettle);

    h.motion.back();
    h.motion.animate();
    h.runPostLayout();
    assert.equal(h.animators.length, 2);
    const popAnimator = h.animators[1];
    popAnimator.onFrame?.(0.5);
    assert.deepEqual(h.getPublished(), { generation: 3, phase: 'pop', coverage: 0.75 });

    h.motion.motionPolicyChanged();
    assert.deepEqual(h.getPublished(), { generation: 4, phase: 'retired', coverage: 0 });
    assert.equal(popAnimator.cancelCalls, 1);
    assert.equal(h.clock.timers[1].cleared, true);
    const afterPolicySettle = h.snapshots.length;
    popAnimator.onFrame?.(1);
    popAnimator.onFinish?.();
    h.clock.timers[1].fn();
    assert.equal(h.snapshots.length, afterPolicySettle);

    h.motion.clear();
    h.motion.open();
    h.state.foreground = false;
    const timersBeforeBackground = h.clock.timers.length;
    const animateBeforeBackground = h.animateCalls.length;
    const animatorsBeforeBackground = h.animators.length;
    h.motion.animate();
    assert.equal(h.getPublished()?.phase, 'covered');
    assert.equal(h.getPublished()?.coverage, 1);
    assert.equal(h.clock.timers.length, timersBeforeBackground);
    assert.equal(h.animateCalls.length, animateBeforeBackground);
    assert.equal(h.animators.length, animatorsBeforeBackground);
    h.state.foreground = true;

    h.motion.clear();
    h.motion.open();
    h.motion.back();
    assert.deepEqual(h.getPublished(), { generation: 10, phase: 'pop', coverage: 0 });
    const timersBeforeZeroDistance = h.clock.timers.length;
    h.motion.animate();
    assert.deepEqual(h.getPublished(), { generation: 11, phase: 'retired', coverage: 0 });
    assert.equal(h.clock.timers.length, timersBeforeZeroDistance);
    assert.equal(h.animateCalls.length, animateBeforeBackground);
  } finally {
    h.cleanup();
  }
});

test('AppReadingDetailMotion edge preview commits from finger pose, cancels back to covered, and ignores stale cancel settle', () => {
  const h = createDetailHarness();
  const lane = createLaneHarness();
  try {
    h.motion.open();
    h.motion.animate();
    h.runPostLayout();
    h.animateCalls[0].onFinish?.();
    assert.equal(h.getPublished()?.phase, 'covered');

    h.state.canPreview = false;
    const beforeRejectedPreview = h.snapshots.length;
    h.motion.beginPreview(80);
    assert.equal(h.snapshots.length, beforeRejectedPreview);
    h.state.canPreview = true;

    // Start already carries the finger offset. A second offset must move the same preview.
    h.motion.beginPreview(80);
    assert.deepEqual(h.getPublished(), { generation: 3, phase: 'preview', coverage: 0.8 });
    assert.equal(laneView(lane, h.getPublished()).detailAcceptsInput, false);
    h.motion.updatePreview(40);
    assert.deepEqual(h.getPublished(), { generation: 3, phase: 'preview', coverage: 0.9 });
    h.motion.updatePreview(80);
    assert.deepEqual(h.getPublished(), { generation: 3, phase: 'preview', coverage: 0.8 });
    assert.equal(h.frames.length, 0);

    h.motion.viewportChanged();
    assert.equal(h.getPublished()?.phase, 'preview');
    h.state.width = 401;
    h.motion.viewportChanged();
    assert.deepEqual(h.getPublished(), { generation: 4, phase: 'cancel-pending', coverage: 0.8 });
    assert.equal(laneView(lane, h.getPublished()).detailAcceptsInput, false);
    assert.equal(h.frames.length, 1);
    assert.equal(h.clock.timers.at(-1)?.ms, GRACE_MS);
    const cancelSettleTimer = h.clock.timers.at(-1);
    const beforeCancel = h.snapshots.length;
    h.runPostLayout();
    // The host publishes the release pose before animateTo synchronously
    // applies its target. The finish callback alone can return input ownership.
    assert.deepEqual(h.snapshots.slice(beforeCancel), [
      { generation: 5, phase: 'cancel', coverage: 0.8 },
      { generation: 5, phase: 'cancel', coverage: 1 },
    ]);
    assert.equal(cancelSettleTimer?.cleared, true);
    assert.equal(h.animateCalls.length, 2);
    assert.equal(h.animateCalls[1].duration, Math.round(PUSH_MS * 0.2));
    assert.deepEqual(h.getPublished(), { generation: 5, phase: 'cancel', coverage: 1 });
    assert.equal(laneView(lane, h.getPublished()).detailAcceptsInput, false);
    const returning = h.snapshots.length;
    cancelSettleTimer?.fn();
    assert.equal(h.snapshots.length, returning);
    assert.equal(h.clock.timers.at(-1)?.cleared, false);
    h.animateCalls[1].onFinish?.();
    assert.deepEqual(h.getPublished(), { generation: 6, phase: 'covered', coverage: 1 });
    assert.equal(laneView(lane, h.getPublished()).detailAcceptsInput, true);
    assert.equal(h.clock.timers.at(-1)?.cleared, true);
    const afterCancelCovered = h.snapshots.length;
    cancelSettleTimer?.fn();
    assert.equal(h.snapshots.length, afterCancelCovered);
    h.state.width = 400;

    h.motion.beginPreview(40);
    h.motion.updatePreview(40);
    h.state.foreground = false;
    const timersBeforeBackgroundCancel = h.clock.timers.length;
    const framesBeforeBackgroundCancel = h.frames.length;
    h.motion.endPreview(40);
    assert.equal(h.getPublished()?.phase, 'covered');
    assert.equal(h.getPublished()?.coverage, 1);
    assert.equal(h.clock.timers.length, timersBeforeBackgroundCancel);
    assert.equal(h.frames.length, framesBeforeBackgroundCancel);
    h.state.foreground = true;

    h.motion.beginPreview(160);
    h.motion.updatePreview(160);
    assert.deepEqual(h.getPublished(), { generation: 10, phase: 'preview', coverage: 0.6 });
    assert.equal(h.state.backCalls, 0);
    h.motion.endPreview(160);
    assert.equal(h.state.backCalls, 1);
    assert.deepEqual(h.getPublished(), { generation: 11, phase: 'pop', coverage: 0.6 });
    h.motion.animate();
    assert.equal(h.clock.timers.at(-1)?.ms, Math.round(POP_MS * 0.6) + GRACE_MS);
    h.runPostLayout();
    assert.equal(h.animateCalls.length, 3);
    assert.equal(h.animateCalls[2].duration, Math.round(POP_MS * 0.6));
    assert.deepEqual(h.getPublished(), { generation: 11, phase: 'pop', coverage: 0 });
    h.animateCalls[2].onFinish?.();
    assert.deepEqual(h.getPublished(), { generation: 12, phase: 'retired', coverage: 0 });

    h.motion.back();
    const retiredCount = h.snapshots.length;
    h.motion.beginPreview(20);
    assert.equal(h.snapshots.length, retiredCount);
  } finally {
    h.cleanup();
  }
});

test('ReaderRouteStackSurface lane geometry, opacity and input ownership consume real detail snapshots across every keyframe', () => {
  const h = createDetailHarness({ frameSampling: true });
  const lane = createLaneHarness();
  try {
    h.motion.open();
    const initial = laneView(lane, h.getPublished());
    assert.equal(initial.detailX, 400);
    assert.equal(initial.detailOpacity, 1);
    assert.equal(initial.detailAcceptsInput, false);
    assert.equal(initial.readingX, 0);
    assert.equal(initial.readingOpacity, 0);
    assert.equal(initial.readingAcceptsInput, false);

    h.motion.animate();
    h.runPostLayout();
    h.animators[0].onFrame?.(0.5);
    const pushMid = laneView(lane, h.getPublished());
    assert.equal(pushMid.detailX, 300);
    assert.equal(pushMid.detailOpacity, 1);
    assert.equal(pushMid.detailAcceptsInput, false);
    assert.equal(pushMid.readingOpacity, 0);

    h.animators[0].onFinish?.();
    const covered = laneView(lane, h.getPublished());
    assert.equal(covered.detailX, 0);
    assert.equal(covered.detailOpacity, 1);
    assert.equal(covered.detailAcceptsInput, true);
    assert.equal(covered.readingOpacity, 0);

    h.motion.back();
    h.motion.animate();
    h.runPostLayout();
    h.animators[1].onFrame?.(0.5);
    const popMid = laneView(lane, h.getPublished());
    assert.equal(popMid.detailX, 100);
    assert.equal(popMid.detailOpacity, 1);
    assert.equal(popMid.detailAcceptsInput, false);
    assert.equal(popMid.readingOpacity, 0);

    h.animators[1].onFinish?.();
    const retiredDetail = laneView(lane, h.getPublished(), 'detail');
    assert.equal(retiredDetail.detailX, 400);
    assert.equal(retiredDetail.detailOpacity, 1);
    assert.equal(retiredDetail.detailAcceptsInput, false);
    const retiredParent = laneView(lane, h.getPublished(), 'reading');
    assert.equal(retiredParent.readingX, 0);
    assert.equal(retiredParent.readingOpacity, 1);
    assert.equal(retiredParent.readingAcceptsInput, true);
    assert.equal(retiredParent.detailAcceptsInput, false);
  } finally {
    h.cleanup();
  }
});

test('SDK AST binds the detail lane and retained reader to the observed input, pose and visibility', t => {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  if (resolveHarmonyTool('etsLoader', { cwd, required: false }) === undefined && isHermeticHarmonyT0Ci({
    repoRoot: cwd,
    explicitKeys: [...SDK_KEYS, 'READER_ETS_LOADER_ROOT', 'READER_DEVECO_HOME', 'DEVECO_HOME'],
  })) {
    t.skip('NOT_RUN: Harmony SDK etsLoader unavailable in hermetic CI T0');
    return;
  }
  const { ts, parse } = createHarmonyEtsParser({ cwd });
  const stack = parse('entry/src/main/ets/app/navigation/ReaderRouteStackSurface.ets');
  const surface = parse('entry/src/main/ets/pages/AppReadingRouteSurface.ets');

  function one(root: any, label: string, predicate: (node: any) => boolean) {
    const matches: any[] = [];
    function visit(node: any) {
      if (predicate(node)) matches.push(node);
      ts.forEachChild(node, visit);
    }
    visit(root);
    assert.equal(matches.length, 1, label);
    return matches[0];
  }
  function component(root: any, name: string) {
    return one(root, name, n => (n.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(n)) &&
      ts.isIdentifier(n.expression) && n.expression.text === name);
  }
  function argument(component: any, name: string) {
    const matching = [];
    for (let node = component; ts.isPropertyAccessExpression(node.parent) &&
      ts.isCallExpression(node.parent.parent); node = node.parent.parent) {
      if (node.parent.name.text === name) matching.push(node.parent.parent.arguments);
    }
    assert.equal(matching.length, 1, name);
    assert.equal(matching[0].length, 1, name);
    return matching[0][0].getText().replace(/\s+/g, ' ');
  }

  const lane = component(one(stack, 'lane', n => ts.isMethodDeclaration(n) && n.name.getText() === 'lane'), 'Stack');
  assert.equal(argument(lane, 'translate'), '{ x: this.laneX(route, lane) }');
  assert.equal(argument(lane, 'opacity'), 'this.laneOpacity(route, lane)');
  assert.equal(argument(lane, 'visibility'),
    "this.isOverlayRoute(route) && this.readerDetailScene?.phase === 'retired' ? Visibility.Hidden : Visibility.Visible");
  assert.equal(argument(lane, 'enabled'), "!(this.isOverlayRoute(route) && this.readerDetailScene?.phase === 'retired')");
  assert.equal(argument(lane, 'hitTestBehavior'), 'this.laneAcceptsInput(route) ? HitTestMode.Default : HitTestMode.None');
  assert.equal(argument(lane, 'accessibilityLevel'), "this.laneAcceptsInput(route) ? 'auto' : 'no-hide-descendants'");

  const route = one(surface, 'AppReadingRouteSurface', n =>
    ts.isFunctionDeclaration(n) && n.name?.text === 'AppReadingRouteSurface');
  const reader = component(route, 'RetainedReaderScene');
  const allowed = one(reader, 'inputAllowed', n => ts.isPropertyAssignment(n) && n.name.getText() === 'inputAllowed');
  assert.equal(allowed.initializer.getText(),
    '$$.reading.sessionActive && $$.foreground && !$$.covered && $$.detail === undefined');
  assert.equal(argument(reader, 'transition'),
    "readerSceneTransition($$.viewportWidth, $$.reduceMotion, readerConditionalSceneMotion($$.foreground, $$.detail !== undefined).enter === 'push')");
  assert.equal(argument(component(route, 'Stack'), 'translate'),
    "{ x: readerRouteMotionPose('push', 'parent', $$.viewportWidth, $$.detail?.coverage ?? 0, $$.reduceMotion) }");
});
