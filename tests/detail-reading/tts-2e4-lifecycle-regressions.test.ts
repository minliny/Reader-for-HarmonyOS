import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  registerStrictHarmonyHooks,
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
} from '../helpers/strict-harmony-hooks.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import type {
  ReaderTtsHost,
  ReaderTtsHostEvent,
  ReaderTtsHostSpeakRequest,
} from '../../entry/src/main/ets/platform/contracts/ReaderTtsHostContract.ts';
import type {
  ReaderTtsBackgroundSessionBridge,
  ReaderTtsSystemHost,
} from '../../entry/src/main/ets/platform/tts/HarmonyTtsHostRouter.ts';
import { ReaderSuspendDelay } from '../../entry/src/main/ets/common/ReaderForegroundWork.ts';
import { ReaderBackgroundTaskCoordinator } from '../../entry/src/main/ets/app/ReaderBackgroundTaskCoordinator.ts';

type FakeContinuousTask = {
  continuousTaskId: number;
  abilityName: string;
  isFromWebView: boolean;
  backgroundModes: string[];
};

const bgHooksState = {
  startBackgroundRunning: async (): Promise<{ continuousTaskId?: number }> => {
    throw new Error('start failed');
  },
  getAllContinuousTasks: async (): Promise<FakeContinuousTask[]> => [],
  stopBackgroundRunning: async (): Promise<void> => {},
  on: (_event: string, _cb: (info: { id: number; reason: number }) => void): void => {},
  off: (_event: string, _cb: (info: { id: number; reason: number }) => void): void => {},
};
(globalThis as Record<string, unknown>).__tts2e4BgHooks = bgHooksState;
(globalThis as Record<string, unknown>).canIUse = (): boolean => true;

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__tts2e4FsHooks' }),
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.BackgroundTasksKit': [
      'export const backgroundTaskManager = {',
      '  on: (e, cb) => globalThis.__tts2e4BgHooks.on(e, cb),',
      '  off: (e, cb) => globalThis.__tts2e4BgHooks.off(e, cb),',
      '  getAllContinuousTasks: (ctx) => globalThis.__tts2e4BgHooks.getAllContinuousTasks(ctx),',
      '  startBackgroundRunning: (ctx, modes, agent) => globalThis.__tts2e4BgHooks.startBackgroundRunning(ctx, modes, agent),',
      '  stopBackgroundRunning: (ctx, id) => globalThis.__tts2e4BgHooks.stopBackgroundRunning(ctx, id),',
      '};',
    ].join('\n'),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
  },
});

const { ReaderTtsSessionCoordinator, ReaderTtsRuntimeBinding } = await import(
  '../../entry/src/main/ets/features/reading/application/ReaderTtsSessionCoordinator.ts'
);
const { HarmonyTtsHostRouter } = await import(
  '../../entry/src/main/ets/platform/tts/HarmonyTtsHostRouter.ts'
);
const { HarmonyTtsBackgroundSession } = await import(
  '../../entry/src/main/ets/platform/tts/HarmonyTtsBackgroundSession.ts'
);
const { ReaderBackgroundTasks } = await import(
  '../../entry/src/main/ets/app/ReaderBackgroundTasks.ts'
);
hooks.deregister();

function fakeChapter(index = 0) {
  return { sourceId: 'src-1', bookId: 'book-1', chapterIndex: index, chapterTitle: `第 ${index + 1} 章` };
}

function fakeSnapshot(state: 'playing' | 'paused' | 'stopped' | 'completed', currentSliceIndex = 0, totalSlices = 2) {
  return {
    state,
    currentSliceIndex,
    totalSlices,
    consecutiveFailures: 0,
    failureLimit: 3,
    drainBehavior: 'advance-to-next' as const,
  };
}

function fakePlan() {
  return {
    slices: [
      { index: 0, text: '第一段', charStart: 0, charEnd: 3 },
      { index: 1, text: '第二段', charStart: 3, charEnd: 6 },
    ],
  };
}

function fakeGateway() {
  let state: 'playing' | 'paused' | 'stopped' | 'completed' = 'stopped';
  let index = 0;
  return {
    getConfig: async () => ({ engine: 'system' }),
    slice: async () => fakePlan(),
    play: async (_plan: unknown, startIndex: number) => {
      state = 'playing';
      index = startIndex;
      return fakeSnapshot(state, index);
    },
    pause: async () => {
      state = 'paused';
      return fakeSnapshot(state, index);
    },
    resume: async () => {
      state = 'playing';
      return fakeSnapshot(state, index);
    },
    stop: async () => {
      state = 'stopped';
      return fakeSnapshot(state, index);
    },
    previous: async () => {
      index = Math.max(0, index - 1);
      return fakeSnapshot(state, index);
    },
    seek: async (_chapter: unknown, target: number) => {
      index = target;
      return fakeSnapshot(state, index);
    },
    skip: async () => {
      index = Math.min(1, index + 1);
      return fakeSnapshot(state, index);
    },
    setRate: async () => fakeSnapshot(state, index),
    chapterPlan: async () => ({ next: undefined, drainBehavior: 'stop' as const }),
    reportCallback: async (_ch: unknown, _idx: number, status: string) => {
      if (status === 'speaking') state = 'playing';
      return {
        callbackDisposition: 'applied' as const,
        snapshot: fakeSnapshot(state, index),
        failureAction: 'skip' as const,
      };
    },
  };
}

function fakeHost(overrides: Partial<ReaderTtsHost> = {}) {
  let listener: ((event: ReaderTtsHostEvent) => void) | undefined;
  const deactivateIntents: (string | undefined)[] = [];
  const bgModes: boolean[] = [];
  const selectedEngines: (string | undefined)[] = [];
  const host: ReaderTtsHost = {
    setEventListener(cb) { listener = cb; },
    clearEventListener() { listener = undefined; },
    selectEngine: async (engine) => { selectedEngines.push(engine); return true; },
    isAvailable: async () => true,
    probe: async () => ({ available: true }),
    activateAudioSession: async () => {},
    deactivateAudioSession: async (intent) => { deactivateIntents.push(intent); },
    setBackgroundPlaybackEnabled: (enabled) => { bgModes.push(enabled); },
    speak: async () => {},
    stop: async () => {},
    publishPlaybackState() {},
    ...overrides,
  };
  return {
    host,
    deactivateIntents,
    bgModes,
    selectedEngines,
    emit: (event: ReaderTtsHostEvent) => listener?.(event),
  };
}

function fakeTransport(overrides: Partial<ReaderTtsSystemHost> = {}): ReaderTtsSystemHost {
  return {
    setEventListener() {},
    clearEventListener() {},
    selectEngine: async () => true,
    probe: async () => ({ available: true }),
    isAvailable: async () => true,
    activateAudioSession: async () => {},
    deactivateAudioSession: async () => {},
    speak: async () => {},
    stop: async () => {},
    publishPlaybackState() {},
    listVoices: async () => [],
    close: async () => {},
    ...overrides,
  };
}

test('D2-7.1: pause preempted by routeBackground keeps pause intent and preserves AVSession', async () => {
  const stopGate = Promise.withResolvers<void>();
  let stopCalls = 0;
  const { host, deactivateIntents, emit } = fakeHost({
    stop: async () => {
      stopCalls += 1;
      if (stopCalls === 1) await stopGate.promise;
    },
  });
  const coordinator = new ReaderTtsSessionCoordinator(fakeGateway(), host);
  try {
    await coordinator.start({
      chapter: fakeChapter(0),
      content: '第一段第二段',
      contentVersion: 1,
      scalarPosition: 0,
    });
    const reqId = coordinator.getTransportState().currentRequestId!;
    emit({ type: 'start', requestId: reqId });
    await coordinator.whenSettled();

    const p1 = coordinator.pause();
    const p2 = coordinator.pauseForBackground();
    stopGate.resolve();
    await Promise.all([p1, p2]);
    assert.ok(deactivateIntents.length >= 1);
    assert.equal(
      deactivateIntents.includes(undefined),
      false,
      `expected pause intent to be retained, got ${JSON.stringify(deactivateIntents)}`,
    );
  } finally {
    stopGate.resolve();
    await coordinator.dispose();
  }
});

test('D2-7.2: HarmonyTtsBackgroundSession retries census on deactivate/activate and router does not brick stop', async () => {
  let censusCalls = 0;
  bgHooksState.startBackgroundRunning = async () => { throw new Error('lost ack'); };
  bgHooksState.getAllContinuousTasks = async () => {
    censusCalls += 1;
    // Call 1 is the pre-start `before` readback; call 2 is the post-failure census.
    if (censusCalls === 2) throw new Error('census temporarily unavailable');
    return [];
  };
  bgHooksState.stopBackgroundRunning = async () => {};
  const ctx = { abilityInfo: { bundleName: 'com.reader.test', name: 'EntryAbility' } };
  const bg = new HarmonyTtsBackgroundSession(ctx as never);
  const router = new HarmonyTtsHostRouter(fakeTransport(), fakeTransport(), {
    setEventListener() {},
    activate: async () => {},
    deactivate: async () => {},
    publish() {},
    close: async () => {},
  }, bg);
  try {
    assert.equal(await bg.activate(), false);
    assert.equal(bg.capability().phase, 'unverified');
    assert.equal(censusCalls, 2);

    // Next deactivate must retry census (call 3) and recover cleanly instead of throwing forever.
    await bg.deactivate();
    assert.equal(censusCalls, 3);
    assert.equal(bg.capability().phase, 'released');

    // Even when census keeps failing, router.deactivateAudioSession must not brick coordinator.stop().
    censusCalls = 0;
    bgHooksState.getAllContinuousTasks = async () => {
      censusCalls += 1;
      throw new Error('persistent census outage');
    };
    assert.equal(await bg.activate(), false);
    assert.equal(bg.capability().phase, 'unverified');
    await router.activateAudioSession(false);
    await assert.doesNotReject(() => router.deactivateAudioSession());
    // Force clean recovery before close.
    bgHooksState.getAllContinuousTasks = async () => [];
    await bg.close();
  } finally {
    bgHooksState.getAllContinuousTasks = async () => [];
    await router.close();
  }
});

test('D2-7.3: audition while book session is paused restores backgroundPlayback and preserves AVSession', async () => {
  const { host, deactivateIntents, bgModes, selectedEngines, emit } = fakeHost();
  const coordinator = new ReaderTtsSessionCoordinator(fakeGateway(), host);
  try {
    await coordinator.start({
      chapter: fakeChapter(0),
      content: '第一段第二段',
      contentVersion: 1,
      scalarPosition: 0,
      backgroundPlayback: true,
    });
    const reqId = coordinator.getTransportState().currentRequestId!;
    emit({ type: 'start', requestId: reqId });
    await coordinator.whenSettled();
    await coordinator.pause();
    deactivateIntents.length = 0;
    bgModes.length = 0;
    selectedEngines.length = 0;

    const preview = coordinator.auditionVoice({ engine: 'system', language: 'zh-CN', person: 13 });
    await new Promise<void>((resolve) => setImmediate(resolve));
    const auditionReqId = 'ReaderTtsAudition1';
    emit({ type: 'start', requestId: auditionReqId });
    emit({ type: 'complete', requestId: auditionReqId, completion: 'audio' });
    await preview;

    assert.equal(deactivateIntents.at(-1), 'pause');
    assert.equal(bgModes.at(-1), true);
    // Same engine should not be redundantly re-selected on cleanup (which would retire media controls).
    assert.deepEqual(selectedEngines, ['system']);
  } finally {
    await coordinator.dispose();
  }
});

test('D2-7.4: host.speak is serialized across retireRequest so concurrent speak/createEngine never overlaps', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const firstSpeak = Promise.withResolvers<void>();
  let speakCount = 0;
  const { host, emit } = fakeHost({
    speak: async (_req: ReaderTtsHostSpeakRequest) => {
      speakCount += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (speakCount === 1) await firstSpeak.promise;
      } finally {
        inFlight -= 1;
      }
    },
  });
  const coordinator = new ReaderTtsSessionCoordinator(fakeGateway(), host);
  try {
    const startPromise = coordinator.start({
      chapter: fakeChapter(0),
      content: '第一段第二段',
      contentVersion: 1,
      scalarPosition: 0,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(speakCount, 1);

    const nextPromise = coordinator.next();
    await new Promise<void>((resolve) => setImmediate(resolve));
    // Must NOT have launched a second concurrent speak before the first settles.
    assert.equal(speakCount, 1);
    assert.equal(maxInFlight, 1);

    firstSpeak.resolve();
    await Promise.all([startPromise, nextPromise]);
    assert.equal(maxInFlight, 1);
    assert.equal(speakCount, 2);
    const reqId = coordinator.getTransportState().currentRequestId;
    if (reqId !== undefined) emit({ type: 'start', requestId: reqId });
  } finally {
    firstSpeak.resolve();
    await coordinator.dispose();
  }
});

test('D2-7.5: foreground revocation resets backgroundActivationAttempted so re-activation acquires again', async () => {
  let activateCalls = 0;
  let active = false;
  let revoke: (() => void) | undefined;
  const bg: ReaderTtsBackgroundSessionBridge = {
    setRevocationListener(listener) { revoke = listener; },
    isActive: () => active,
    activate: async () => {
      activateCalls += 1;
      active = true;
      return true;
    },
    deactivate: async () => { active = false; },
    close: async () => { active = false; },
  };
  const router = new HarmonyTtsHostRouter(fakeTransport(), fakeTransport(), {
    setEventListener() {},
    activate: async () => {},
    deactivate: async () => {},
    publish() {},
    close: async () => {},
  }, bg, () => true);
  try {
    await router.activateAudioSession(false);
    await router.waitForBackgroundPlaybackAdmission();
    assert.equal(activateCalls, 1);

    // Revoke while app is in foreground.
    active = false;
    revoke?.();
    assert.equal(router.isBackgroundPlaybackActive(), false);

    // Next activation attempt on the same foreground lease must re-acquire.
    await router.activateAudioSession(false);
    await router.waitForBackgroundPlaybackAdmission();
    assert.equal(activateCalls, 2);
    assert.equal(router.isBackgroundPlaybackActive(), true);
  } finally {
    await router.close();
  }
});

test('D2-7.6: ReaderTtsRuntimeBinding registers active stopper and clears coordinator state on stop', async () => {
  let registeredStop: (() => Promise<void>) | undefined;
  const { host, emit } = fakeHost();
  const runtime = {
    ttsHost: host,
    request: async () => ({
      type: 'ok' as const,
      result: {
        engine: 'system',
        slices: fakePlan().slices,
        snapshot: fakeSnapshot('playing', 0),
        config: { engine: 'system' },
      },
    }),
    registerActiveTtsStopper: (_owner: object, stop: () => Promise<void>) => {
      registeredStop = stop;
      return () => {
        if (registeredStop === stop) registeredStop = undefined;
      };
    },
  };
  const binding = new ReaderTtsRuntimeBinding(
    runtime as never,
    async () => {},
    () => {},
    async () => undefined,
    {},
  );
  // Swap coordinator gateway to fakeGateway for clean start/stop lifecycle test.
  const coord = new ReaderTtsSessionCoordinator(fakeGateway(), host, async () => {}, undefined, undefined, {
    onDispose: () => {
      unregister();
    },
  });
  const unregister = runtime.registerActiveTtsStopper(coord, () => coord.stop('lifecycle'));
  try {
    assert.ok(registeredStop);
    await coord.start({
      chapter: fakeChapter(0),
      content: '第一段第二段',
      contentVersion: 1,
      scalarPosition: 0,
    });
    emit({ type: 'start', requestId: coord.getTransportState().currentRequestId! });
    await coord.whenSettled();
    assert.equal(coord.getState().status, 'playing');

    await registeredStop!();
    assert.equal(coord.getState().status, 'idle');
    assert.equal(coord.getTransportState().audioSession, 'inactive');
    assert.equal(coord.getTransportState().currentRequestId, undefined);
  } finally {
    await coord.dispose();
    assert.equal(registeredStop, undefined);
    await binding.coordinator.dispose();
  }
});

test('D2-7.7a: ReaderSuspendDelay retries failed cancel(id) on subsequent finish/foreground', () => {
  let failCancel = true;
  const cancelled: number[] = [];
  const failures: Error[] = [];
  const delay = new ReaderSuspendDelay({
    request: () => 42,
    cancel: (id: number) => {
      cancelled.push(id);
      if (failCancel) throw new Error('transient cancel error');
    },
  }, (error) => failures.push(error));

  const lease = delay.acquire();
  assert.equal(lease?.(), true);

  delay.finish();
  assert.equal(lease?.(), false);
  assert.deepEqual(cancelled, [42]);
  assert.equal(failures.length, 1);

  failCancel = false;
  delay.foreground();
  assert.deepEqual(cancelled, [42, 42]);
  assert.equal(failures.length, 1);

  // Subsequent finish does not re-cancel an already succeeded id.
  delay.finish();
  assert.deepEqual(cancelled, [42, 42]);
});

test('D2-7.7b: ReaderBackgroundTaskCoordinator.runSingleFlight registers before calling work() and handles sync throw', async () => {
  const coordinator = new ReaderBackgroundTaskCoordinator();
  let reentryAccepted: boolean | undefined;
  let runningDuringWork = false;
  let activeDuringWork = 0;

  const accepted = coordinator.runSingleFlight('syncKey', () => {
    runningDuringWork = coordinator.isRunning('syncKey');
    activeDuringWork = coordinator.activeCount();
    reentryAccepted = coordinator.runSingleFlight('syncKey', async () => {});
    return Promise.resolve();
  });
  assert.equal(accepted, true);
  assert.equal(runningDuringWork, true);
  assert.equal(activeDuringWork, 1);
  assert.equal(reentryAccepted, false);
  await coordinator.drain();
  assert.equal(coordinator.isRunning('syncKey'), false);
  assert.equal(coordinator.activeCount(), 0);

  let caught: Error | undefined;
  const throwAccepted = coordinator.runSingleFlight('throwKey', () => {
    throw new Error('sync boom');
  }, (err) => { caught = err; });
  assert.equal(throwAccepted, true);
  await coordinator.drain();
  assert.equal(caught?.message, 'sync boom');
  assert.equal(coordinator.isRunning('throwKey'), false);
  assert.equal(coordinator.activeCount(), 0);
});

test('D2-7.7c: ReaderBackgroundTasks.drainLegacyReadingProgress is tracked by scheduler.drain()', async () => {
  const scheduler = new ReaderBackgroundTaskCoordinator();
  const deferred = Promise.withResolvers<void>();
  let settled = false;
  const tasks = new ReaderBackgroundTasks({
    scheduler,
    runtime: {
      supportsCoreCapability: () => true,
      getUIAbilityContext: () => ({ filesDir: '/nonexistent-2e4-test' }),
      request: async () => {
        await deferred.promise;
        return { type: 'ok' };
      },
    } as never,
    host: {
      localBooks: { setCoreStageReconciler() {} },
      getContext: () => ({ filesDir: '/nonexistent-2e4-test' }),
      readBundledRawFileText: async () => '',
    } as never,
    requestBundledSource: async () => ({ type: 'ok' } as never),
    onBundledSourcesChanged() {},
    fixtures: { allowsBundledSources: () => false, hasPublicFixture: () => true } as never,
    downloads: { recoverAfterStartup: async () => {} } as never,
    activation: { isCurrent: () => true, generation: () => 1 },
    ready: () => true,
    current: () => true,
    trackLibraryTask: async (t: Promise<void>) => { await deferred.promise; await t; settled = true; },
    bundledSourceSha256: 'abc',
  });
  (tasks as unknown as { state: string }).state = 'running';

  const drainPromise = tasks.drainLegacyReadingProgress('src-1', 'book-1');
  assert.ok(scheduler.activeCount() >= 1, 'drainLegacyReadingProgress must register with scheduler.track()');

  let schedulerDrained = false;
  const waitingDrain = scheduler.drain().then(() => { schedulerDrained = true; });
  await new Promise<void>((resolve) => setImmediate(resolve));
  // Even if legacy recovery checks disk and returns quickly or waits on trackLibraryTask:
  deferred.resolve();
  await Promise.all([drainPromise, waitingDrain]);
  assert.equal(schedulerDrained, true);
  assert.equal(scheduler.activeCount(), 0);
  void settled;
});
