import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type {
  ReaderTtsHostEvent,
} from '../../entry/src/main/ets/platform/contracts/ReaderTtsHostContract.ts';
import type {
  ReaderTtsBackgroundSessionBridge,
  ReaderTtsSystemHost,
} from '../../entry/src/main/ets/platform/tts/HarmonyTtsHostRouter.ts';
import type { ReaderTtsMediaSessionBridge } from '../../entry/src/main/ets/platform/tts/HarmonyTtsMediaSession.ts';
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

const speechHooksState = {
  createEngine: async (_params: unknown) => {
    return {
      setListener() {},
      speak() {},
      stop() {},
      shutdown() {},
    };
  },
};
(globalThis as Record<string, unknown>).__tts2e4SpeechHooks = speechHooksState;

const mediaHooksState = {
  createAVPlayer: async () => {
    return {
      state: 'idle',
      on() {},
      set dataSrc(_src: unknown) {},
      set audioRendererInfo(_info: unknown) {},
      prepare: async () => {},
      play: async () => {},
      stop: async () => {},
      release: async () => {},
    };
  },
};
(globalThis as Record<string, unknown>).__tts2e4MediaHooks = mediaHooksState;

const fsHooksState: {
  beforeReadText?: (filePath: string) => Promise<void>;
} = {};
(globalThis as Record<string, unknown>).__tts2e4FsHooks = fsHooksState;

(globalThis as Record<string, unknown>).canIUse = (): boolean => true;

const { '/ReaderRuntimeOwner': _omittedOwnerStub, ...REAL_OWNER_SUFFIXES } = READING_COMMON_SUFFIXES;
void _omittedOwnerStub;
const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  load: (url) => {
    if (url.endsWith('/HarmonySystemTtsHost.ts')) {
      const source = fs.readFileSync(fileURLToPath(url), 'utf8').replace(/\bimport\s+lazy\s+\{/g, 'import {');
      return {
        format: 'module',
        source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: url }),
        shortCircuit: true,
      };
    }
    return undefined;
  },
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__tts2e4FsHooks' }),
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.AVSessionKit': 'export const avSession = {};',
    '@kit.AssetStoreKit': 'export const asset = {};',
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.BackgroundTasksKit': [
      'export const backgroundTaskManager = {',
      '  on: (e, cb) => globalThis.__tts2e4BgHooks.on(e, cb),',
      '  off: (e, cb) => globalThis.__tts2e4BgHooks.off(e, cb),',
      '  getAllContinuousTasks: (ctx) => globalThis.__tts2e4BgHooks.getAllContinuousTasks(ctx),',
      '  startBackgroundRunning: (ctx, modes, agent) => globalThis.__tts2e4BgHooks.startBackgroundRunning(ctx, modes, agent),',
      '  stopBackgroundRunning: (ctx, id) => globalThis.__tts2e4BgHooks.stopBackgroundRunning(ctx, id),',
      '};',
    ].join('\n'),
    '@kit.CoreSpeechKit': [
      'export const textToSpeech = {',
      '  createEngine: (params) => globalThis.__tts2e4SpeechHooks.createEngine(params),',
      '  listVoices: async () => [],',
      '};',
    ].join('\n'),
    '@kit.MediaKit': [
      'export const media = {',
      '  createAVPlayer: () => globalThis.__tts2e4MediaHooks.createAVPlayer(),',
      '};',
    ].join('\n'),
    '@kit.AudioKit': [
      'export const audio = {',
      '  AudioConcurrencyMode: { CONCURRENCY_MIX_WITH_OTHERS: 1, CONCURRENCY_DEFAULT: 0 },',
      '  InterruptForceType: { INTERRUPT_FORCE: 0, INTERRUPT_SHARE: 1 },',
      '  InterruptHint: { INTERRUPT_HINT_PAUSE: 2, INTERRUPT_HINT_STOP: 3, INTERRUPT_HINT_RESUME: 1, INTERRUPT_HINT_DUCK: 4, INTERRUPT_HINT_UNDUCK: 5 },',
      '  DeviceChangeType: { DISCONNECT: 1, CONNECT: 0 },',
      '  AudioDeviceChangeReason: { REASON_OLD_DEVICE_UNAVAILABLE: 2 },',
      '  StreamUsage: { STREAM_USAGE_AUDIOBOOK: 11 },',
      '  getAudioManager: () => ({',
      '    getSessionManager: () => ({',
      '      activateAudioSession: async () => {},',
      '      deactivateAudioSession: async () => {},',
      '      on: () => {},',
      '      off: () => {},',
      '    }),',
      '    getRoutingManager: () => ({ on: () => {}, off: () => {} }),',
      '  }),',
      '};',
    ].join('\n'),
  },
  suffixes: {
    ...REAL_OWNER_SUFFIXES,
    '/ArkWebExecutor': 'export class ArkWebExecutor { clearRuntimeState() {} }',
    '/HttpExecuteHost': `export class HttpExecuteHost {
      static instance = {
        async executeBytes() {
          return { status: 200, bytes: Uint8Array.from([1, 2, 3, 4]), headers: {} };
        },
        clearRuntimeState() {},
      };
    }`,
    '/ReaderCoreGateway': 'export class ReaderCoreGateway {}',
    '/MangaDownloadActionsGateway': 'export class MangaDownloadActionsGateway {}',
    '/ReaderTransientFeedback': 'export function registerReaderSourceActionHandler() { return () => {}; } export function publishReaderSourceActionFromHost() {} export function publishReaderTransientFeedbackFromHost() {}',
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
const { HarmonySystemTtsHost } = await import(
  '../../entry/src/main/ets/platform/tts/HarmonySystemTtsHost.ts'
);
const { HarmonyHttpTtsHost } = await import(
  '../../entry/src/main/ets/platform/tts/HarmonyHttpTtsHost.ts'
);
const { ReaderBackgroundTasks } = await import(
  '../../entry/src/main/ets/app/ReaderBackgroundTasks.ts'
);
const { ReaderRuntimeOwner } = await import(
  '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts'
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
    completedSlices: 0,
    chapter: fakeChapter(0),
    sliceStatuses: ['pending', 'pending'],
    failurePolicy: 'stop' as const,
    consecutiveFailures: 0,
    failureLimit: 3,
    drainBehavior: 'advance-to-next' as const,
    restartPolicy: 'reset-on-core-restart' as const,
  };
}

function fakePlan() {
  return {
    chapter: fakeChapter(0),
    strategy: 'paragraph-then-sentence' as const,
    sourceCharCount: 6,
    slices: [
      { index: 0, text: '第一段', charStart: 0, charEnd: 3, paragraphIndex: 0 },
      { index: 1, text: '第二段', charStart: 3, charEnd: 6, paragraphIndex: 1 },
    ],
  };
}

function fakeGateway(engine: string = 'system') {
  let state: 'playing' | 'paused' | 'stopped' | 'completed' = 'stopped';
  let index = 0;
  return {
    getConfig: async () => ({ engine }),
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
    chapterPlan: async () => ({ next: undefined, drainBehavior: 'stop-on-boundary' as const }),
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

function fakeTransport(overrides: Partial<ReaderTtsSystemHost> = {}): {
  host: ReaderTtsSystemHost;
  emit: (event: ReaderTtsHostEvent) => void;
} {
  let listener: ((event: ReaderTtsHostEvent) => void) | undefined;
  const host: ReaderTtsSystemHost = {
    setEventListener(cb) { listener = cb; },
    clearEventListener() { listener = undefined; },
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
  return { host, emit: (event: ReaderTtsHostEvent) => listener?.(event) };
}

function createFakeMediaSession() {
  let listener: ((event: ReaderTtsHostEvent) => void) | undefined;
  const states: string[] = [];
  let activateCalls = 0;
  let deactivateCalls = 0;
  const bridge: ReaderTtsMediaSessionBridge = {
    setEventListener(cb) { listener = cb; },
    activate: async () => { activateCalls += 1; },
    deactivate: async () => { deactivateCalls += 1; },
    publish: (state) => { states.push(state); },
    close: async () => {},
  };
  return {
    bridge,
    states,
    get activateCalls() { return activateCalls; },
    get deactivateCalls() { return deactivateCalls; },
    emit: (event: ReaderTtsHostEvent) => listener?.(event),
  };
}

function createCoreRuntimeMock(engine: string = 'system') {
  return {
    request: async (method: string, params: Record<string, unknown> = {}) => {
      if (method === 'tts.config.get') return { type: 'ok' as const, data: { config: undefined } };
      if (method === 'tts.slice') return { type: 'ok' as const, data: { plan: fakePlan() } };
      if (method === 'tts.queue.play') {
        return { type: 'ok' as const, data: { snapshot: fakeSnapshot('playing', Number(params['startSliceIndex'] ?? 0)) } };
      }
      if (method === 'tts.queue.pause') return { type: 'ok' as const, data: { snapshot: fakeSnapshot('paused', 0) } };
      if (method === 'tts.queue.resume') return { type: 'ok' as const, data: { snapshot: fakeSnapshot('playing', 0) } };
      if (method === 'tts.queue.stop') return { type: 'ok' as const, data: { snapshot: fakeSnapshot('stopped', 0) } };
      if (method === 'tts.queue.set-rate') {
        return { type: 'ok' as const, data: { rate: params['rate'], snapshot: fakeSnapshot('playing', 0) } };
      }
      if (method === 'tts.queue.report-callback') {
        return {
          type: 'ok' as const,
          data: { callbackDisposition: 'applied', snapshot: fakeSnapshot('playing', 0), failureAction: 'skip' },
        };
      }
      void engine;
      return { type: 'ok' as const, data: {} };
    },
  };
}

test('D2-7.1: real HarmonyTtsHostRouter preserves AVSession across routeBackground pause, paused next/seek, and resume preemption', async () => {
  const stopGate = Promise.withResolvers<void>();
  let stopCalls = 0;
  const sys = fakeTransport({
    stop: async () => {
      stopCalls += 1;
      if (stopCalls === 1) await stopGate.promise;
    },
  });
  const http = fakeTransport();
  const media = createFakeMediaSession();
  const router = new HarmonyTtsHostRouter(sys.host, http.host, media.bridge);
  const coordinator = new ReaderTtsSessionCoordinator(fakeGateway(), router);
  try {
    await coordinator.start({
      chapter: fakeChapter(0),
      content: '第一段第二段',
      contentVersion: 1,
      scalarPosition: 0,
    });
    const reqId = coordinator.getTransportState().currentRequestId!;
    sys.emit({ type: 'start', requestId: reqId });
    await coordinator.whenSettled();
    assert.equal(media.activateCalls, 1);
    assert.equal(media.deactivateCalls, 0);

    // Preempt pause() with pauseForBackground() while host.stop() is suspended.
    const p1 = coordinator.pause();
    const p2 = coordinator.pauseForBackground();
    stopGate.resolve();
    await Promise.all([p1, p2]);
    assert.equal(media.deactivateCalls, 0, 'preempted pause must NOT deactivate AVSession');

    // Lock-screen media Play control must still be admitted and resume playback.
    media.emit({ type: 'mediaControl', action: 'play' });
    await coordinator.whenSettled();
    assert.equal(coordinator.getState().status, 'preparing');
    sys.emit({ type: 'start', requestId: coordinator.getTransportState().currentRequestId! });
    await coordinator.whenSettled();
    assert.equal(coordinator.getState().status, 'playing');
    assert.equal(media.deactivateCalls, 0);

    // Pause, then preempt with paused next() and verify AVSession stays alive.
    const p3 = coordinator.pause();
    const mv = coordinator.next();
    await Promise.all([p3, mv]);
    assert.equal(media.deactivateCalls, 0, 'pause preempted by paused next() must NOT deactivate AVSession');

    // Media Play still resumes after paused seek.
    media.emit({ type: 'mediaControl', action: 'play' });
    await coordinator.whenSettled();
    assert.equal(coordinator.getState().status, 'preparing');
  } finally {
    stopGate.resolve();
    await coordinator.dispose();
    await router.close();
  }
});

test('D2-7.2: HarmonyTtsBackgroundSession retries census on activate/deactivate, stops orphan once, and router never bricks stop', async () => {
  let censusCalls = 0;
  let stopCalls = 0;
  bgHooksState.startBackgroundRunning = async () => { throw new Error('lost ack'); };
  bgHooksState.getAllContinuousTasks = async () => {
    censusCalls += 1;
    // Call 1: pre-start `before`; call 2: post-failure census throws; call 3: deactivate retries and finds no orphan.
    if (censusCalls === 2) throw new Error('census temporarily unavailable');
    return [];
  };
  bgHooksState.stopBackgroundRunning = async () => { stopCalls += 1; };
  const ctx = { abilityInfo: { bundleName: 'com.reader.test', name: 'EntryAbility' } };
  const bg = new HarmonyTtsBackgroundSession(ctx as never);
  const router = new HarmonyTtsHostRouter(fakeTransport().host, fakeTransport().host, createFakeMediaSession().bridge, bg);
  try {
    // Failed start + failed census leaves unverifiedTask = true.
    assert.equal(await bg.activate(), false);
    assert.equal(bg.capability().phase, 'unverified');
    assert.equal(censusCalls, 2);

    // deactivate() retries census and clears unverifiedTask.
    await bg.deactivate();
    assert.equal(censusCalls, 3);
    assert.equal(bg.capability().phase, 'released');

    // Second scenario: unverifiedTask = true when activate() is called AND census finds 1 orphan whose stop fails once.
    censusCalls = 0;
    stopCalls = 0;
    bgHooksState.getAllContinuousTasks = async () => {
      censusCalls += 1;
      if (censusCalls === 1) return []; // before
      if (censusCalls === 2) throw new Error('census down'); // catch census
      return [{ continuousTaskId: 77, abilityName: 'EntryAbility', isFromWebView: false, backgroundModes: ['audioPlayback'] }];
    };
    bgHooksState.stopBackgroundRunning = async () => {
      stopCalls += 1;
      throw new Error('stop failed once');
    };
    assert.equal(await bg.activate(), false);
    assert.equal(bg.capability().phase, 'unverified');
    // Calling deactivate() must invoke stopOwnedTask() ONCE (not twice inside the same transition!).
    await assert.rejects(() => bg.deactivate(), /stop failed once/);
    assert.equal(stopCalls, 1, 'settleOwnedTask must not call stopOwnedTask twice when stop fails');

    // Persistent outage must not brick router.deactivateAudioSession().
    bgHooksState.stopBackgroundRunning = async () => { throw new Error('still failing'); };
    await router.activateAudioSession(false);
    await assert.doesNotReject(() => router.deactivateAudioSession());

    bgHooksState.stopBackgroundRunning = async () => {};
    bgHooksState.getAllContinuousTasks = async () => [];
    await bg.close();
  } finally {
    bgHooksState.stopBackgroundRunning = async () => {};
    bgHooksState.getAllContinuousTasks = async () => [];
    await router.close();
  }
});

test('D2-7.3: real HarmonyTtsHostRouter keeps paused AVSession alive across cross-engine audition, failed probe, and early stopAudition', async () => {
  const sys = fakeTransport();
  let httpProbeResult: { available: boolean; reason?: string } = { available: true };
  const http = fakeTransport({
    probe: async () => httpProbeResult,
  });
  const media = createFakeMediaSession();
  const bgModes: boolean[] = [];
  const bg: ReaderTtsBackgroundSessionBridge = {
    isActive: () => false,
    activate: async () => false,
    deactivate: async () => {},
    close: async () => {},
  };
  const router = new HarmonyTtsHostRouter(sys.host, http.host, {
    ...media.bridge,
    setBackgroundPlaybackEnabled: (enabled) => { bgModes.push(enabled); },
  }, bg);
  const coordinator = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
  try {
    await coordinator.start({
      chapter: fakeChapter(0),
      content: '第一段第二段',
      contentVersion: 1,
      scalarPosition: 0,
      backgroundPlayback: true,
    });
    sys.emit({ type: 'start', requestId: coordinator.getTransportState().currentRequestId! });
    await coordinator.whenSettled();
    await coordinator.pause();
    assert.equal(media.deactivateCalls, 0);

    // 1. Cross-engine audition: system -> http-tts:1 -> system.
    const crossPreview = coordinator.auditionVoice({ engine: 'http-tts:1', language: 'zh-CN', person: 1 });
    await new Promise<void>((resolve) => setImmediate(resolve));
    http.emit({ type: 'start', requestId: 'ReaderTtsAudition1' });
    http.emit({ type: 'complete', requestId: 'ReaderTtsAudition1', completion: 'audio' });
    await crossPreview;
    assert.equal(media.deactivateCalls, 0, 'cross-engine audition must NOT destroy paused AVSession');

    // Verify lock-screen play control still works after cross-engine audition!
    media.emit({ type: 'mediaControl', action: 'play' });
    await coordinator.whenSettled();
    assert.equal(coordinator.getState().status, 'preparing');
    sys.emit({ type: 'start', requestId: coordinator.getTransportState().currentRequestId! });
    await coordinator.whenSettled();
    await coordinator.pause();
    assert.equal(media.deactivateCalls, 0);

    // 2. Failed voice probe on cross-engine audition.
    httpProbeResult = { available: false, reason: 'voice missing' };
    await assert.rejects(
      coordinator.auditionVoice({ engine: 'http-tts:1', language: 'zh-CN', person: 99 }),
      /voice missing/,
    );
    assert.equal(media.deactivateCalls, 0, 'failed voice probe must NOT destroy paused AVSession');

    // 3. Early stopAudition() before probe/speak finishes.
    httpProbeResult = { available: true };
    const cancelledPreview = coordinator.auditionVoice({ engine: 'http-tts:1', language: 'zh-CN', person: 2 });
    await coordinator.stopAudition();
    await cancelledPreview;
    assert.equal(media.deactivateCalls, 0, 'early stopAudition must NOT destroy paused AVSession');

    // Confirm media Play STILL reaches the coordinator after all 3 audition outcomes.
    media.emit({ type: 'mediaControl', action: 'play' });
    await coordinator.whenSettled();
    assert.equal(coordinator.getState().status, 'preparing');
  } finally {
    await coordinator.dispose();
    await router.close();
  }
});

test('D2-7.4: real HarmonySystemTtsHost and HarmonyHttpTtsHost serialize createEngine and createAVPlayer across dual coordinators', async () => {
  // System TTS: concurrent probe/speak from two coordinators sharing one HarmonySystemTtsHost.
  let engineInFlight = 0;
  let maxEngineInFlight = 0;
  let engineCreates = 0;
  speechHooksState.createEngine = async () => {
    engineCreates += 1;
    engineInFlight += 1;
    maxEngineInFlight = Math.max(maxEngineInFlight, engineInFlight);
    await new Promise<void>((resolve) => setTimeout(resolve, 15));
    engineInFlight -= 1;
    return {
      setListener() {},
      speak() {},
      stop() {},
      shutdown() {},
    };
  };
  const systemHost = new HarmonySystemTtsHost();
  const sysCoordA = new ReaderTtsSessionCoordinator(fakeGateway('system'), systemHost);
  const sysCoordB = new ReaderTtsSessionCoordinator(fakeGateway('system'), systemHost);
  try {
    await Promise.all([
      systemHost.probe('zh-CN', 0, true),
      systemHost.probe('zh-CN', 1, true),
      sysCoordA.start({ chapter: fakeChapter(0), content: '甲', contentVersion: 1, scalarPosition: 0, language: 'zh-CN', person: 2 }),
      sysCoordB.start({ chapter: fakeChapter(1), content: '乙', contentVersion: 1, scalarPosition: 0, language: 'zh-CN', person: 3 }),
    ]);
    assert.ok(engineCreates >= 2);
    assert.equal(maxEngineInFlight, 1, 'createEngine must be strictly serialized');
  } finally {
    await sysCoordA.dispose();
    await sysCoordB.dispose();
    await systemHost.close();
  }

  // HTTP TTS: hold the first media.createAVPlayer() inside playerLane, then issue a second speak() and stop().
  let playerInFlight = 0;
  let maxPlayerInFlight = 0;
  let playerCreates = 0;
  const firstCreateEntered = Promise.withResolvers<void>();
  const releaseFirstCreate = Promise.withResolvers<void>();
  mediaHooksState.createAVPlayer = async () => {
    playerCreates += 1;
    const myIndex = playerCreates;
    playerInFlight += 1;
    maxPlayerInFlight = Math.max(maxPlayerInFlight, playerInFlight);
    try {
      if (myIndex === 1) {
        firstCreateEntered.resolve();
        await releaseFirstCreate.promise;
      } else {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
    } finally {
      playerInFlight -= 1;
    }
    const listeners = new Map<string, (arg: unknown) => void>();
    const player = {
      state: 'idle',
      on(ev: string, cb: (arg: unknown) => void) { listeners.set(ev, cb); },
      set dataSrc(_src: unknown) {
        queueMicrotask(() => {
          player.state = 'initialized';
          listeners.get('stateChange')?.('initialized');
        });
      },
      set audioRendererInfo(_info: unknown) {},
      prepare: async () => {
        player.state = 'prepared';
        listeners.get('stateChange')?.('prepared');
      },
      play: async () => {
        player.state = 'playing';
        listeners.get('stateChange')?.('playing');
      },
      stop: async () => { player.state = 'stopped'; },
      release: async () => { player.state = 'released'; },
    };
    return player;
  };
  const fakeHttpRuntime = {
    request: async (method: string) => {
      if (method === 'http-tts.build-request') {
        return {
          type: 'ok' as const,
          data: {
            url: 'https://example.test/tts',
            method: 'GET',
            headers: {},
            playback: {
              format: 'mp3',
              ratePercent: 100,
              rateApplied: false,
              sampleFormat: 's16le',
              credentialPrefix: '',
            },
          },
        };
      }
      return { type: 'ok' as const, data: {} };
    },
  };
  const httpHost = new HarmonyHttpTtsHost(fakeHttpRuntime as never);
  try {
    await httpHost.selectEngine('http-tts:1');
    const firstSpeak = httpHost.speak({ requestId: 'h1', text: 'a', rate: 1, pitch: 1, language: 'zh-CN', person: 0 });
    await firstCreateEntered.promise;
    const secondSpeak = httpHost.speak({ requestId: 'h2', text: 'b', rate: 1, pitch: 1, language: 'zh-CN', person: 0 });
    await new Promise<void>((resolve) => setImmediate(resolve));
    // While first createAVPlayer is held inside playerLane, second speak MUST NOT enter createAVPlayer concurrently.
    assert.equal(playerCreates, 1);
    assert.equal(maxPlayerInFlight, 1);
    releaseFirstCreate.resolve();
    await Promise.all([firstSpeak, secondSpeak]);
    await httpHost.stop();
    assert.ok(playerCreates >= 1, `expected at least 1 createAVPlayer call, got ${playerCreates}`);
    assert.equal(maxPlayerInFlight, 1, 'createAVPlayer must be strictly serialized');
  } finally {
    releaseFirstCreate.resolve();
    await httpHost.close();
  }
});

test('D2-7.5: foreground revocation re-acquires background lease inside the same sentence on waitForBackgroundPlaybackAdmission', async () => {
  let activateCalls = 0;
  let active = false;
  let foreground = true;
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
  const router = new HarmonyTtsHostRouter(fakeTransport().host, fakeTransport().host, createFakeMediaSession().bridge, bg,
    () => foreground);
  try {
    await router.activateAudioSession(false);
    assert.equal(await router.waitForBackgroundPlaybackAdmission(), true);
    assert.equal(activateCalls, 1);

    // Revoked while foreground -> continues reading.
    active = false;
    revoke?.();
    assert.equal(router.isBackgroundPlaybackActive(), false);

    // Same sentence switches to background -> waitForBackgroundPlaybackAdmission MUST re-acquire immediately.
    foreground = false;
    assert.equal(await router.waitForBackgroundPlaybackAdmission(), true);
    assert.equal(activateCalls, 2);
    assert.equal(router.isBackgroundPlaybackActive(), true);
  } finally {
    await router.close();
  }
});

test('D2-7.6: real ReaderRuntimeOwner manages multiple overlapping ReaderTtsRuntimeBindings independently and stops/clears on replacement and close', async () => {
  const sys = fakeTransport();
  const router = new HarmonyTtsHostRouter(sys.host, fakeTransport().host, createFakeMediaSession().bridge);
  // Construct a real ReaderRuntimeOwner instance using its real methods (no hand-written registeredStop fake).
  const owner = Object.create(ReaderRuntimeOwner.prototype) as InstanceType<typeof ReaderRuntimeOwner>;
  (owner as unknown as {
    ttsRouter: HarmonyTtsHostRouter;
    activeTtsStoppers: Map<object, () => Promise<void>>;
  }).ttsRouter = router;
  (owner as unknown as {
    activeTtsStoppers: Map<object, () => Promise<void>>;
  }).activeTtsStoppers = new Map();

  const runtime = {
    ttsHost: router,
    request: createCoreRuntimeMock().request,
    registerActiveTtsStopper: (o: object, stop: () => Promise<void>) => owner.registerActiveTtsStopper(o, stop),
  };

  const binding1 = new ReaderTtsRuntimeBinding(runtime as never, async () => {}, () => {}, async () => undefined, {});
  const binding2 = new ReaderTtsRuntimeBinding(runtime as never, async () => {}, () => {}, async () => undefined, {});
  const stoppers = (owner as unknown as { activeTtsStoppers: Map<object, () => Promise<void>> }).activeTtsStoppers;
  try {
    assert.equal(stoppers.size, 2);
    // binding2 is the latest listener owner on the shared router.
    await binding2.coordinator.start({ chapter: fakeChapter(0), content: '第一段第二段', contentVersion: 1, scalarPosition: 0 });
    sys.emit({ type: 'start', requestId: binding2.coordinator.getTransportState().currentRequestId! });
    await binding2.coordinator.whenSettled();
    assert.equal(binding2.coordinator.getState().status, 'playing');

    // Disposing binding #1 must NOT lose binding #2's registration!
    await binding1.coordinator.dispose();
    assert.equal(stoppers.size, 1);
    assert.equal(binding2.coordinator.getState().status, 'playing');

    // Library replacement stopper must truly stop binding #2.
    await (owner as unknown as { stopActiveTtsForLibraryReplacement(): Promise<void> }).stopActiveTtsForLibraryReplacement();
    assert.equal(binding2.coordinator.getState().status, 'idle');
    assert.equal(binding2.coordinator.getTransportState().audioSession, 'inactive');
    assert.equal(binding2.coordinator.getTransportState().currentRequestId, undefined);
  } finally {
    await binding1.coordinator.dispose();
    await binding2.coordinator.dispose();
    assert.equal(stoppers.size, 0);
    await router.close();
  }
});

test('D2-7.7a: ReaderSuspendDelay retries pending cancels before acquire() and keeps remaining IDs when reportFailure throws', () => {
  let nextId = 1;
  let failCancels = true;
  let throwInReport = false;
  const cancelled: number[] = [];
  const reported: number[] = [];
  const delay = new ReaderSuspendDelay({
    request: () => nextId++,
    cancel: (id: number) => {
      cancelled.push(id);
      if (failCancels) throw new Error(`cancel failed for ${id}`);
    },
  }, (error) => {
    const num = Number(error.message.match(/\d+/)?.[0] ?? 0);
    reported.push(num);
    if (throwInReport && num === 1) throw new Error('observer threw');
  });

  // Fail cancel for id 1.
  delay.acquire();
  delay.finish();
  assert.deepEqual(cancelled, [1]);

  // Fail cancel for id 2 (acquire() retries id 1 first!).
  delay.acquire();
  assert.deepEqual(cancelled, [1, 1]);
  delay.finish();
  assert.ok(cancelled.includes(2));

  // Now simulate reportFailure throwing on id 1 during retryPendingCancels(): id 2 MUST NOT be lost!
  cancelled.length = 0;
  throwInReport = true;
  assert.throws(() => delay.finish(), /observer threw/);

  // Clear failure and retry via acquire(): BOTH id 1 and id 2 must be cancelled cleanly.
  cancelled.length = 0;
  failCancels = false;
  throwInReport = false;
  delay.acquire();
  assert.ok(cancelled.includes(1), `expected id 1 to be retried, got ${JSON.stringify(cancelled)}`);
  assert.ok(cancelled.includes(2), `expected id 2 to be retried, got ${JSON.stringify(cancelled)}`);
  delay.finish();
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

test('D2-7.7c: startup no-arg drainLegacyReadingProgress tracks real drain.completion until delayed read/write settles', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-2e4-77c-'));
  const pendingPath = path.join(tmpDir, 'reader-progress-pending-v1.json');
  const readStarted = Promise.withResolvers<void>();
  const releaseRead = Promise.withResolvers<void>();
  const doc = {
    version: 1,
    records: [
      {
        sourceId: 'src-1',
        bookId: 'book-1',
        sequence: 1,
        active: {
          sequence: 1,
          anchor: { chapterIndex: 0, chapterOffset: 10, chapterProgress: 0.25 },
          layout: { contentMode: 'text', layoutVersion: 1 },
          writeDispatched: false,
        },
      },
    ],
  };
  fs.writeFileSync(pendingPath, JSON.stringify(doc), 'utf8');
  fsHooksState.beforeReadText = async (filePath: string) => {
    if (filePath.endsWith('reader-progress-pending-v1.json')) {
      readStarted.resolve();
      await releaseRead.promise;
    }
  };

  const scheduler = new ReaderBackgroundTaskCoordinator();
  const tasks = new ReaderBackgroundTasks({
    scheduler,
    runtime: {
      supportsCoreCapability: () => true,
      getUIAbilityContext: () => ({ filesDir: tmpDir }),
      request: async () => ({ type: 'ok' }),
    } as never,
    host: {
      localBooks: { setCoreStageReconciler() {} },
      getContext: () => ({ filesDir: tmpDir }),
      readBundledRawFileText: async () => '',
    } as never,
    requestBundledSource: async () => ({ type: 'ok' } as never),
    onBundledSourcesChanged() {},
    fixtures: { allowsBundledSources: () => false, hasPublicFixture: () => true } as never,
    downloads: { recoverAfterStartup: async () => {} } as never,
    activation: { isCurrent: () => true, generation: () => 1 },
    ready: () => true,
    current: () => true,
    trackLibraryTask: async (t: Promise<void>) => { await t; },
    bundledSourceSha256: 'abc',
  });
  (tasks as unknown as { state: string }).state = 'running';

  try {
    // No-arg startup call: recover() itself returns Promise.resolve(undefined), so ONLY tracking drain.completion works!
    const returned = tasks.drainLegacyReadingProgress();
    await returned; // returns immediately!
    await readStarted.promise;

    let schedulerDrained = false;
    const draining = scheduler.drain().then(() => { schedulerDrained = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(schedulerDrained, false, 'scheduler.drain() must wait for real drain.completion while in flight');

    releaseRead.resolve();
    await draining;
    assert.equal(schedulerDrained, true);
    assert.equal(scheduler.activeCount(), 0);
  } finally {
    releaseRead.resolve();
    fsHooksState.beforeReadText = undefined;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('#06: old/idle coordinator dispose must not stop, deactivate, or clear metadata for active shared-host reader B', async () => {
  const sysOps: string[] = [];
  const mediaOps: string[] = [];
  const sys = fakeTransport({
    speak: async () => { sysOps.push('speak'); },
    stop: async () => { sysOps.push('stop'); },
    deactivateAudioSession: async () => { sysOps.push('deactivateAudioSession'); },
  });
  const http = fakeTransport();
  const media = createFakeMediaSession();
  const mediaBridge: ReaderTtsMediaSessionBridge = {
    ...media.bridge,
    publish: (state) => {
      mediaOps.push(`publish:${state}`);
      media.bridge.publish(state);
    },
    updateMetadata: (metadata) => {
      mediaOps.push(`metadata:${metadata.assetId}`);
    },
  };
  const router = new HarmonyTtsHostRouter(sys.host, http.host, mediaBridge);

  const coordB = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
  const coordAIdle = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
  try {
    // Case 1: B is actively playing; idle A disposes -> ZERO stop/deactivate/stopped/metadata ops emitted.
    await coordB.start({
      chapter: fakeChapter(0),
      content: '第一段第二段',
      contentVersion: 1,
      scalarPosition: 0,
      bookTitle: 'Book B',
    });
    sys.emit({ type: 'start', requestId: coordB.getTransportState().currentRequestId! });
    await coordB.whenSettled();
    assert.equal(coordB.getState().status, 'playing');

    sysOps.length = 0;
    mediaOps.length = 0;
    await coordAIdle.dispose();
    assert.equal(sysOps.filter((op) => op === 'stop').length, 0, `idle A must not stop B: ${JSON.stringify(sysOps)}`);
    assert.equal(
      sysOps.filter((op) => op === 'deactivateAudioSession').length,
      0,
      `idle A must not deactivate B: ${JSON.stringify(sysOps)}`,
    );
    assert.equal(
      mediaOps.filter((op) => op === 'publish:stopped').length,
      0,
      `idle A must not publish stopped over B: ${JSON.stringify(mediaOps)}`,
    );
    assert.equal(
      mediaOps.filter((op) => op.startsWith('metadata:')).length,
      0,
      `idle A must not overwrite B metadata: ${JSON.stringify(mediaOps)}`,
    );
    assert.equal(coordB.getState().status, 'playing');

    // Case 2: B itself stops and then disposes -> deactivateAudioSession runs EXACTLY once.
    sysOps.length = 0;
    await coordB.stop('user');
    await coordB.dispose();
    assert.equal(
      sysOps.filter((op) => op === 'deactivateAudioSession').length,
      1,
      `B stop+dispose must deactivateAudioSession exactly once: ${JSON.stringify(sysOps)}`,
    );

    // Case 3: A previously spoke, B takes over and plays, then A disposes -> ZERO stop/deactivate/stopped ops.
    const coordAPrev = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
    const coordBNext = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
    try {
      await coordAPrev.start({
        chapter: fakeChapter(0),
        content: '第一段第二段',
        contentVersion: 1,
        scalarPosition: 0,
        bookTitle: 'Book A',
      });
      sys.emit({ type: 'start', requestId: coordAPrev.getTransportState().currentRequestId! });
      await coordAPrev.whenSettled();

      await coordBNext.start({
        chapter: fakeChapter(1),
        content: '第一段第二段',
        contentVersion: 1,
        scalarPosition: 0,
        bookTitle: 'Book B2',
      });
      sys.emit({ type: 'start', requestId: coordBNext.getTransportState().currentRequestId! });
      await coordBNext.whenSettled();
      assert.equal(coordBNext.getState().status, 'playing');

      sysOps.length = 0;
      mediaOps.length = 0;
      await coordAPrev.dispose();
      assert.equal(sysOps.filter((op) => op === 'stop').length, 0, `superseded A must not stop B2: ${JSON.stringify(sysOps)}`);
      assert.equal(
        sysOps.filter((op) => op === 'deactivateAudioSession').length,
        0,
        `superseded A must not deactivate B2: ${JSON.stringify(sysOps)}`,
      );
      assert.equal(
        mediaOps.filter((op) => op === 'publish:stopped').length,
        0,
        `superseded A must not publish stopped over B2: ${JSON.stringify(mediaOps)}`,
      );
      assert.equal(coordBNext.getState().status, 'playing');
    } finally {
      await coordAPrev.dispose();
      await coordBNext.dispose();
    }
  } finally {
    await coordAIdle.dispose();
    await coordB.dispose();
    await router.close();
  }
});

test('#06b: listener takeover clears stale transportOwner so successor setBackgroundPlaybackEnabled(false) is applied', async () => {
  let bgActivates = 0;
  let bgActive = false;
  const bg: ReaderTtsBackgroundSessionBridge = {
    isActive: () => bgActive,
    activate: async () => {
      bgActivates += 1;
      bgActive = true;
      return true;
    },
    deactivate: async () => { bgActive = false; },
    close: async () => { bgActive = false; },
  };
  const sys = fakeTransport();
  const router = new HarmonyTtsHostRouter(sys.host, fakeTransport().host, createFakeMediaSession().bridge, bg);
  const coordA = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
  const coordB = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
  try {
    // A starts with backgroundPlayback = true, then pauses (transportOwner stays A).
    await coordA.start({
      chapter: fakeChapter(0),
      content: '第一段第二段',
      contentVersion: 1,
      scalarPosition: 0,
      backgroundPlayback: true,
    });
    sys.emit({ type: 'start', requestId: coordA.getTransportState().currentRequestId! });
    await coordA.whenSettled();
    await coordA.pause();
    assert.equal(bgActivates, 1);

    // B takes over with backgroundPlayback = false BEFORE activateAudioSession.
    // Stale transportOwner from A must NOT drop B's setBackgroundPlaybackEnabled(false).
    bgActivates = 0;
    await coordB.start({
      chapter: fakeChapter(1),
      content: '第一段第二段',
      contentVersion: 1,
      scalarPosition: 0,
      backgroundPlayback: false,
    });
    sys.emit({ type: 'start', requestId: coordB.getTransportState().currentRequestId! });
    await coordB.whenSettled();
    assert.equal(bgActivates, 0, 'B backgroundPlayback=false must not be dropped by stale A transportOwner');
  } finally {
    await coordA.dispose();
    await coordB.dispose();
    await router.close();
  }
});

test('Post-3 P1-3 & P1-4: selectEngine respects owner, activateAudioSession rejects stale owner, and sync stop()+dispose() deactivates once', async () => {
  const sysOps: string[] = [];
  const mediaOps: string[] = [];
  const bgOps: string[] = [];
  let activateGate: PromiseWithResolvers<void> | undefined;
  let audioDeactivates = 0;

  const sys = fakeTransport({
    selectEngine: async () => { sysOps.push('selectEngine'); return true; },
    stop: async () => { sysOps.push('stop'); },
    deactivateAudioSession: async () => {
      audioDeactivates += 1;
      sysOps.push('deactivateAudioSession');
    },
    activateAudioSession: async () => {
      sysOps.push('activateAudioSession');
      if (activateGate !== undefined) {
        const g = activateGate;
        activateGate = undefined;
        await g.promise;
      }
    },
  });
  const media = createFakeMediaSession();
  const origDeactivateMedia = media.bridge.deactivate;
  media.bridge.deactivate = async () => {
    mediaOps.push('deactivate');
    await origDeactivateMedia();
  };
  const bg: ReaderTtsBackgroundSessionBridge = {
    isActive: () => false,
    activate: async () => { bgOps.push('activate'); return true; },
    deactivate: async () => { bgOps.push('deactivate'); },
    close: async () => {},
  };
  const router = new HarmonyTtsHostRouter(sys.host, fakeTransport().host, media.bridge, bg);

  const coordA = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
  const coordB = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
  const coordIdle = new ReaderTtsSessionCoordinator(fakeGateway('system'), router);
  try {
    // 1) A starts audition, B takes over and plays, A disposes -> B gets ZERO stop/deactivate/selectEngine teardown.
    const auditionPromise = coordA.auditionVoice({ language: 'zh-CN', person: 1 });
    await new Promise<void>((resolve) => setImmediate(resolve));
    await coordB.start({ chapter: fakeChapter(0), content: '第一段', contentVersion: 1, scalarPosition: 0 });
    sys.emit({ type: 'start', requestId: coordB.getTransportState().currentRequestId! });
    await coordB.whenSettled();
    assert.equal(coordB.getState().status, 'playing');

    sysOps.length = 0;
    mediaOps.length = 0;
    bgOps.length = 0;
    await coordA.dispose();
    await auditionPromise.catch(() => {});
    assert.equal(sysOps.filter((op) => op === 'selectEngine').length, 0, `A dispose must not selectEngine over B: ${JSON.stringify(sysOps)}`);
    assert.equal(sysOps.filter((op) => op === 'deactivateAudioSession').length, 0, `A dispose must not deactivate B audio: ${JSON.stringify(sysOps)}`);
    assert.equal(mediaOps.filter((op) => op === 'deactivate').length, 0, `A dispose must not deactivate B media: ${JSON.stringify(mediaOps)}`);
    assert.equal(bgOps.filter((op) => op === 'deactivate').length, 0, `A dispose must not deactivate B background: ${JSON.stringify(bgOps)}`);

    // 2) While B is playing, idle coordinator calls probeConfigurationAvailability -> ZERO teardown on B.
    sysOps.length = 0;
    mediaOps.length = 0;
    bgOps.length = 0;
    await coordIdle.probeConfigurationAvailability(() => true);
    assert.equal(sysOps.filter((op) => op === 'selectEngine').length, 0, `idle probe must not selectEngine over B: ${JSON.stringify(sysOps)}`);
    assert.equal(sysOps.filter((op) => op === 'deactivateAudioSession').length, 0, `idle probe must not deactivate B audio: ${JSON.stringify(sysOps)}`);
    assert.equal(mediaOps.filter((op) => op === 'deactivate').length, 0, `idle probe must not deactivate B media: ${JSON.stringify(mediaOps)}`);

    // 3) Direct stale activateAudioSession(allowMixing, 'stale-owner') while B owns listenerOwner must NOT overwrite transportOwner.
    await router.activateAudioSession(false, 'stale-owner');
    audioDeactivates = 0;
    // 4) Sync B.stop('user'); void B.dispose(); must deactivate audio session EXACTLY ONCE (no split deadlock, no double deactivate).
    const p1 = coordB.stop('user');
    const p2 = coordB.dispose();
    await Promise.all([p1, p2]);
    assert.equal(audioDeactivates, 1, `sync stop()+dispose() must deactivateAudioSession exactly once, got ${audioDeactivates}`);
  } finally {
    await coordA.dispose();
    await coordB.dispose();
    await coordIdle.dispose();
    await router.close();
  }
});

test('R1 P1-2: cold-start probe selects configured HTTP engine when system is unavailable; idle A never disturbs playing B', async () => {
  const sys = fakeTransport({
    probe: async () => ({ available: false, reason: 'system unavailable' }),
  });
  let httpSelected = 0;
  const http = fakeTransport({
    selectEngine: async () => { httpSelected += 1; return true; },
    probe: async () => ({ available: true }),
  });
  const router = new HarmonyTtsHostRouter(sys.host, http.host, createFakeMediaSession().bridge);
  const coordCold = new ReaderTtsSessionCoordinator(fakeGateway('http-tts:1'), router);
  try {
    // 1) Cold start (listenerOwner === undefined): system unavailable, configured HTTP available.
    const cfgOk = await coordCold.probeConfigurationAvailability(() => true);
    assert.equal(cfgOk, true, 'cold-start probeConfigurationAvailability must select HTTP engine and return true');
    assert.equal(httpSelected, 1, 'cold-start probe must call http.selectEngine');
    const availOk = await coordCold.probeAvailability();
    assert.equal(availOk, true, 'cold-start probeAvailability must return true for available HTTP engine');
  } finally {
    await coordCold.dispose();
    await router.close();
  }

  // 2) Cold start with system available + HTTP unavailable returns false when HTTP is configured.
  const sysAvail = fakeTransport({ probe: async () => ({ available: true }) });
  const httpUnavail = fakeTransport({ probe: async () => ({ available: false, reason: 'http down' }) });
  const router2 = new HarmonyTtsHostRouter(sysAvail.host, httpUnavail.host, createFakeMediaSession().bridge);
  const coordHttpDown = new ReaderTtsSessionCoordinator(fakeGateway('http-tts:2'), router2);
  try {
    assert.equal(await coordHttpDown.probeAvailability(), false,
      'cold-start probe must follow configured HTTP engine even when system engine is available');
  } finally {
    await coordHttpDown.dispose();
    await router2.close();
  }

  // 3) While B is actively playing on system engine, idle A probing HTTP config must NOT switch B or tear B down.
  const sysOps: string[] = [];
  const sysB = fakeTransport({
    selectEngine: async () => { sysOps.push('selectEngine'); return true; },
    stop: async () => { sysOps.push('stop'); },
    deactivateAudioSession: async () => { sysOps.push('deactivateAudioSession'); },
  });
  let httpSelectWhileB = 0;
  const httpB = fakeTransport({
    selectEngine: async () => { httpSelectWhileB += 1; return true; },
    probe: async () => ({ available: true }),
  });
  const router3 = new HarmonyTtsHostRouter(sysB.host, httpB.host, createFakeMediaSession().bridge);
  const coordA = new ReaderTtsSessionCoordinator(fakeGateway('http-tts:3'), router3);
  const coordB = new ReaderTtsSessionCoordinator(fakeGateway('system'), router3);
  try {
    await coordB.start({ chapter: fakeChapter(0), content: '第一段', contentVersion: 1, scalarPosition: 0 });
    sysB.emit({ type: 'start', requestId: coordB.getTransportState().currentRequestId! });
    await coordB.whenSettled();
    assert.equal(coordB.getState().status, 'playing');

    sysOps.length = 0;
    await coordA.probeConfigurationAvailability(() => true);
    assert.equal(httpSelectWhileB, 0, 'idle A probe must NOT switch engine while B owns the host');
    assert.deepEqual(sysOps, [], `idle A probe must cause 0 teardowns on B, got ${JSON.stringify(sysOps)}`);
  } finally {
    await coordA.dispose();
    await coordB.dispose();
    await router3.close();
  }
});
