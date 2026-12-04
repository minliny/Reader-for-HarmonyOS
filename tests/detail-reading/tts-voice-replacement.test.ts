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
