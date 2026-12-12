import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReaderTtsSessionCoordinator, type ReaderTtsCoordinatorGateway, type ReaderTtsProgressCommit } from
  '../../entry/src/main/ets/features/reading/application/ReaderTtsSessionCoordinator.ts';
import type { ReaderTtsHost, ReaderTtsHostEvent, ReaderTtsHostSpeakRequest } from
  '../../entry/src/main/ets/platform/contracts/ReaderTtsHostContract.ts';
import type { ReaderTtsQueueSnapshot } from '../../entry/src/main/ets/features/reading/application/ReaderTtsGateway.ts';

test('explicit voice replacement requires the chosen voice while startup keeps ordinary fallback', async () => {
  const chapter = { sourceId: 'source', bookId: 'book', chapterIndex: 0 };
  const playing: ReaderTtsQueueSnapshot = {
    state: 'playing', currentSliceIndex: 0, totalSlices: 1, completedSlices: 0, chapter,
    sliceStatuses: ['pending'], failurePolicy: 'stop', consecutiveFailures: 0, failureLimit: 1,
    drainBehavior: 'stop-on-boundary', restartPolicy: 'reset-on-core-restart',
  };
  const ack = async (): Promise<ReaderTtsQueueSnapshot> => playing;
  const gateway: ReaderTtsCoordinatorGateway = {
    getConfig: async () => undefined,
    slice: async () => ({ chapter, strategy: 'paragraph-then-sentence', sourceCharCount: 4,
      slices: [{ index: 0, text: 'read', charStart: 0, charEnd: 4, paragraphIndex: 0 }] }),
    play: ack, pause: ack, resume: ack, stop: ack, previous: ack, seek: ack, skip: ack, setRate: ack,
    chapterPlan: async () => ({ current: chapter, drainBehavior: 'stop-on-boundary' }),
    reportCallback: async () => ({ snapshot: playing, callbackDisposition: 'applied' }),
  };
  const requests: ReaderTtsHostSpeakRequest[] = [];
  const host: ReaderTtsHost = {
    setEventListener() {}, clearEventListener() {},
    isAvailable: async () => true, selectEngine: async () => true, probe: async () => ({ available: true }),
    activateAudioSession: async () => {}, deactivateAudioSession: async () => {}, stop: async () => {},
    publishPlaybackState() {},
    speak: async (request) => {
      requests.push(request);
      if (request.person === 13 && request.exactVoice === true) throw new Error('selected voice unavailable');
    },
  };
  const coordinator = new ReaderTtsSessionCoordinator(gateway, host);
  try {
    await coordinator.start({ chapter, content: 'read', contentVersion: 'v1', scalarPosition: 0 }, true);
    assert.equal(requests[0].exactVoice, undefined);
    await assert.rejects(coordinator.setVoice('zh-CN', 13), /selected voice unavailable/);
    assert.equal(requests[1].exactVoice, true);
    assert.equal(requests[2]?.person, 0);
    assert.equal(requests[2]?.exactVoice, undefined);
  } finally {
    await coordinator.dispose();
  }
});


test('retired content callbacks cannot commit progress and chapter advance waits for current audio', async () => {
  const chapter = { sourceId: 'source', bookId: 'book', chapterIndex: 2 };
  const playing: ReaderTtsQueueSnapshot = {
    state: 'playing', currentSliceIndex: 0, totalSlices: 1, completedSlices: 0, chapter,
    sliceStatuses: ['pending'], failurePolicy: 'stop', consecutiveFailures: 0, failureLimit: 1,
    drainBehavior: 'stop-on-boundary', restartPolicy: 'reset-on-core-restart',
  };
  const nextChapter = { ...chapter, chapterIndex: 3, bodyVersion: 'next' };
  const nextPlaying: ReaderTtsQueueSnapshot = { ...playing, chapter: nextChapter };
  const ack = async (ref: typeof chapter): Promise<ReaderTtsQueueSnapshot> =>
    ref.chapterIndex === nextChapter.chapterIndex ? nextPlaying : playing;
  const callbacks: string[] = [];
  const gateway: ReaderTtsCoordinatorGateway = {
    getConfig: async () => undefined,
    slice: async (ref, content) => ({ chapter: ref, strategy: 'paragraph-then-sentence', sourceCharCount: 4,
      slices: [{ index: 0, text: content, charStart: 0, charEnd: 4, paragraphIndex: 0 }] }),
    play: async (plan) => ack(plan.chapter),
    pause: ack, resume: ack, stop: ack, previous: ack, seek: ack, skip: ack, setRate: ack,
    chapterPlan: async (current, next) => ({ current, next, drainBehavior: 'advance-to-next' }),
    reportCallback: async (ref, _index, status, callbackId) => {
      callbacks.push(callbackId);
      const current = await ack(ref);
      return {
        snapshot: status === 'done'
          ? { ...current, state: 'completed', completedSlices: 1, sliceStatuses: ['done'] }
          : current,
        callbackDisposition: 'applied',
      };
    },
  };
  const requests: ReaderTtsHostSpeakRequest[] = [];
  let listener: ((event: ReaderTtsHostEvent) => void) | undefined;
  const host: ReaderTtsHost = {
    setEventListener(callback) { listener = callback; },
    clearEventListener() { listener = undefined; },
    isAvailable: async () => true, selectEngine: async () => true, probe: async () => ({ available: true }),
    activateAudioSession: async () => {}, deactivateAudioSession: async () => {}, stop: async () => {},
    publishPlaybackState() {},
    speak: async (request) => { requests.push(request); },
  };
  const committed: ReaderTtsProgressCommit[] = [];
  const persisted = Promise.withResolvers<void>();
  const coordinator = new ReaderTtsSessionCoordinator(gateway, host, async (progress) => {
    await persisted.promise;
    committed.push(progress);
  }, undefined, async (currentChapter) => {
    assert.equal(currentChapter.chapterIndex, 2);
    assert.equal(committed.length, 1);
    return { chapter: nextChapter, content: 'next', contentVersion: 'v3' };
  });
  try {
    await coordinator.start({ chapter: { ...chapter, bodyVersion: 'old' }, content: 'read', contentVersion: 'v1', scalarPosition: 0 });
    await coordinator.start({ chapter: { ...chapter, bodyVersion: 'current' }, content: 'read', contentVersion: 'v2', scalarPosition: 0 });
    const [oldRequest, currentRequest] = requests;
    assert.ok(oldRequest && currentRequest && listener);
    listener({ type: 'start', requestId: oldRequest.requestId });
    listener({ type: 'complete', requestId: oldRequest.requestId, completion: 'audio' });
    listener({ type: 'complete', requestId: currentRequest.requestId, completion: 'synthesis' });
    await coordinator.whenSettled();
    assert.equal(coordinator.getState().status, 'preparing');
    assert.deepEqual(callbacks, []);
    assert.deepEqual(committed, []);

    listener({ type: 'start', requestId: currentRequest.requestId });
    await coordinator.whenSettled();
    assert.equal(coordinator.getState().status, 'playing');
    listener({ type: 'complete', requestId: currentRequest.requestId, completion: 'audio' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(requests.length, 2);
    persisted.resolve();
    await coordinator.whenSettled();
    assert.equal(requests.length, 3);
    assert.equal(requests[2].text, 'next');
    assert.equal(coordinator.getState().chapterIndex, 3);
    assert.equal(coordinator.getState().contentVersion, 'v3');
    assert.deepEqual(callbacks, [currentRequest.requestId + ':start', currentRequest.requestId + ':done']);
    assert.equal(committed.length, 1);
    assert.equal(committed[0].chapter.bodyVersion, 'current');
    assert.equal(committed[0].charEnd, 4);
  } finally {
    persisted.resolve();
    await coordinator.dispose();
  }
});

test('a paused native lease keeps its Core cursor, then HTTP engine activation owns the timer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const chapter = { sourceId: 'source', bookId: 'book', chapterIndex: 0 };
  const playing: ReaderTtsQueueSnapshot = {
    state: 'playing', currentSliceIndex: 0, totalSlices: 2, completedSlices: 0, chapter,
    sliceStatuses: ['pending', 'pending'], failurePolicy: 'stop', consecutiveFailures: 0, failureLimit: 3,
    drainBehavior: 'stop-on-boundary', restartPolicy: 'reset-on-core-restart',
  };
  let engine = 'system';
  let cursor = 0;
  const operations: string[] = [];
  const playback: ReaderTtsHostSpeakRequest[] = [];
  let event: ((event: ReaderTtsHostEvent) => void) | undefined;
  const ack = async (): Promise<ReaderTtsQueueSnapshot> => ({ ...playing, currentSliceIndex: cursor });
  const gateway: ReaderTtsCoordinatorGateway = {
    getConfig: async () => ({ engine, rate: 5, pitch: 1, followSys: false }),
    slice: async () => ({ chapter, strategy: 'paragraph-then-sentence', sourceCharCount: 8,
      slices: [
        { index: 0, text: 'head', charStart: 0, charEnd: 4, paragraphIndex: 0 },
        { index: 1, text: 'tail', charStart: 4, charEnd: 8, paragraphIndex: 0 },
      ] }),
    play: async (_plan, index) => { cursor = index; return ack(); },
    pause: async () => ({ ...playing, currentSliceIndex: cursor, state: 'paused' }),
    resume: ack, stop: async () => { operations.push('queue-stop'); return { ...playing, state: 'stopped' }; },
    previous: ack, seek: async (_chapter, index) => { cursor = index; return { ...playing, currentSliceIndex: cursor, state: 'paused' }; },
    skip: ack, setRate: ack, chapterPlan: async () => ({ current: chapter, drainBehavior: 'stop-on-boundary' }),
    reportCallback: async () => ({ snapshot: await ack(), callbackDisposition: 'applied' }),
  };
  const host: ReaderTtsHost = {
    setEventListener(listener) { event = listener; }, clearEventListener() { event = undefined; },
    isAvailable: async () => true, probe: async () => ({ available: true }),
    selectEngine: async (name) => { operations.push('engine:' + name); return true; },
    activateAudioSession: async (mixing) => { operations.push('lease:' + mixing); },
    deactivateAudioSession: async (intent) => { operations.push('release:' + intent); },
    speak: async (request) => { playback.push(request); },
    stop: async () => { operations.push('native-stop'); }, publishPlaybackState() {},
  };
  const session = new ReaderTtsSessionCoordinator(gateway, host);
  try {
    await session.start({ chapter, content: 'headtail', contentVersion: 'v1', scalarPosition: 0 });
    const audible = session.whenStarted();
    event?.({ type: 'start', requestId: playback[0].requestId });
    assert.equal(await audible, true);
    assert.equal(session.getTransportState().focus, 'held');
    event?.({ type: 'mediaControl', action: 'pause' });
    await session.whenSettled();
    assert.equal(session.hasConfirmedUserPause(session.getState().sessionGeneration), true);
    await session.seek(1);
    assert.equal(session.getState().sliceIndex, 1);
    assert.equal(playback.length, 1, 'seeking a paused queue does not play');
    event?.({ type: 'mediaControl', action: 'play' });
    await session.whenSettled();
    assert.equal(playback[1].text, 'tail');

    engine = 'http-tts:7';
    await session.start({ chapter, content: 'headtail', contentVersion: 'v2', scalarPosition: 0,
      timerDurationMs: 60_000, allowMixing: true });
    event?.({ type: 'start', requestId: playback[2].requestId });
    await session.whenSettled();
    assert.equal(playback[2].engine, engine);
    assert.ok(operations.includes('engine:http-tts:7'));
    assert.ok(operations.includes('lease:true'));
    assert.equal(session.getTransportState().engine, 'http');
    t.mock.timers.tick(60_000);
    await session.whenSettled();
    assert.equal(session.getState().status, 'idle');
    assert.equal(session.getState().stopReason, 'timer');
    assert.equal(session.getTransportState().audioSession, 'inactive');
    assert.deepEqual(operations.slice(-3), ['native-stop', 'queue-stop', 'release:undefined']);
  } finally {
    await session.dispose();
  }
});

test('R21: ReaderTtsSessionCoordinator attaches sessionGeneration to ReaderTtsProgressCommit and advances it before stop() drains', async () => {
  const playback: ReaderTtsHostSpeakRequest[] = [];
  let event: ((e: ReaderTtsHostEvent) => void) | undefined;
  const commits: ReaderTtsProgressCommit[] = [];
  const progressEntered = Promise.withResolvers<void>();
  const finishProgress = Promise.withResolvers<void>();
  const queue = { state: 'playing', chapterIndex: 6, currentSliceIndex: 0, totalSlices: 2,
    consecutiveFailures: 0, failureLimit: 3, rate: 1, charStart: 0, charEnd: 4 };
  const gateway = {
    getConfig: async () => ({ defaultRate: 1, rate: 1, pitch: 1, language: 'zh-CN', person: 0,
      pauseOnInterruption: true, allowMixing: false, backgroundPlayback: true, engine: 'system-tts:default' }),
    slice: async () => ({ strategy: 'natural', slices: [
      { index: 0, text: 'head', charStart: 0, charEnd: 4 },
      { index: 1, text: 'tail', charStart: 4, charEnd: 8 },
    ] }),
    play: async () => ({ snapshot: queue, nextSlice: { index: 0, text: 'head', charStart: 0, charEnd: 4 } }),
    pause: async () => queue,
    resume: async () => ({ snapshot: queue }),
    stop: async () => queue,
    previous: async () => ({ snapshot: queue }),
    seek: async () => ({ snapshot: queue }),
    skip: async () => ({ snapshot: queue }),
    setRate: async () => queue,
    chapterPlan: async () => ({ snapshot: queue }),
    reportCallback: async (_chapter, _sliceIndex, status) => {
      if (status === 'done') queue.currentSliceIndex = 1;
      return { callbackDisposition: 'applied' as const, snapshot: queue };
    },
  } as unknown as ReaderTtsCoordinatorGateway;
  const host: ReaderTtsHost = {
    setEventListener(handler) { event = handler; },
    clearEventListener() { event = undefined; },
    isAvailable: async () => true, probe: async () => ({ available: true }),
    selectEngine: async () => true, activateAudioSession: async () => {}, deactivateAudioSession: async () => {},
    speak: async (request) => { playback.push(request); },
    stop: async () => {}, publishPlaybackState() {},
  };
  const chapter = {
    sourceId: 'src-tts',
    bookId: 'book-tts',
    chapterIndex: 6,
    chapterTitle: 'Chapter 6',
  };
  const session = new ReaderTtsSessionCoordinator(gateway, host, async (progress) => {
    commits.push(progress);
    progressEntered.resolve();
    await finishProgress.promise;
  });
  try {
    session.setTimer(60_000);
    assert.equal(session.getTransportState().timerDeadlineMs, undefined, 'idle settings cannot arm a speech timer');
    await session.start({ chapter, content: 'headtail', contentVersion: 'v1', scalarPosition: 0, timerDurationMs: 60_000 });
    assert.ok(session.getTransportState().timerDeadlineMs);
    event?.({ type: 'start', requestId: playback[0].requestId });
    await session.whenSettled();
    const activeGen = session.getState().sessionGeneration;
    event?.({ type: 'complete', completion: 'audio', requestId: playback[0].requestId });
    await progressEntered.promise;
    assert.equal(commits[0]?.sessionGeneration, activeGen);

    // Stopping synchronously bumps sessionGeneration and marks status stopping before progressLane drains.
    const stopping = session.stop('user');
    assert.equal(session.getState().status, 'stopping');
    assert.equal(session.getTransportState().timerDeadlineMs, undefined);
    assert.notEqual(session.getState().sessionGeneration, commits[0]?.sessionGeneration);
    await stopping;
    assert.equal(session.getState().status, 'idle');
    let drained = false;
    const teardown = session.dispose().then(() => { drained = true; });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(drained, false);
    finishProgress.resolve();
    await teardown;
  } finally {
    finishProgress.resolve();
    await session.dispose();
  }
});

test('pause retires the pending synthesis without waiting for the host speak promise', async () => {
  const chapter = { sourceId: 'source', bookId: 'book', chapterIndex: 0 };
  let pauseRequests = 0;
  const playing: ReaderTtsQueueSnapshot = {
    state: 'playing', currentSliceIndex: 0, totalSlices: 1, completedSlices: 0, chapter,
    sliceStatuses: ['pending'], failurePolicy: 'stop', consecutiveFailures: 0, failureLimit: 1,
    drainBehavior: 'stop-on-boundary', restartPolicy: 'reset-on-core-restart',
  };
  const ack = async (): Promise<ReaderTtsQueueSnapshot> => playing;
  const gateway: ReaderTtsCoordinatorGateway = {
    getConfig: async () => undefined,
    slice: async () => ({ chapter, strategy: 'paragraph-then-sentence', sourceCharCount: 4,
      slices: [{ index: 0, text: 'read', charStart: 0, charEnd: 4, paragraphIndex: 0 }] }),
    play: ack, resume: ack, stop: ack, previous: ack, seek: ack, skip: ack, setRate: ack,
    pause: async () => { pauseRequests += 1; return { ...playing, state: 'paused' }; },
    chapterPlan: async () => ({ current: chapter, drainBehavior: 'stop-on-boundary' }),
    reportCallback: async () => ({ snapshot: playing, callbackDisposition: 'applied' }),
  };
  const entered = Promise.withResolvers<void>();
  const synthesis = Promise.withResolvers<void>();
  let stopped = 0;
  const host: ReaderTtsHost = {
    setEventListener() {}, clearEventListener() {},
    isAvailable: async () => true, selectEngine: async () => true, probe: async () => ({ available: true }),
    activateAudioSession: async () => {}, deactivateAudioSession: async () => {}, stop: async () => { stopped += 1; },
    speak() { entered.resolve(); return synthesis.promise; },
    publishPlaybackState() {},
  };
  const coordinator = new ReaderTtsSessionCoordinator(gateway, host);
  const start = coordinator.start({ chapter, content: 'read', contentVersion: 'v1', scalarPosition: 0 });
  try {
    await entered.promise;
    const paused = coordinator.pause().then(() => true);
    assert.equal(await Promise.race([paused, new Promise(resolve => setTimeout(resolve, 250, false))]), true);
    assert.equal(coordinator.getState().status, 'paused');
    assert.equal(pauseRequests, 1);
    assert.equal(stopped, 1);
    synthesis.reject(new Error('late synthesis failure'));
    await start;
    assert.equal(coordinator.getState().status, 'paused');
  } finally { synthesis.resolve(); await start; await coordinator.dispose(); }
});
