import type { ReaderTtsHost } from '../../../platform/contracts/ReaderTtsHostContract.ts';
import { errorMessageOf } from '../../../common/ErrorMessage.ts';
import {
  readerTtsChapterKey,
  readerTtsCoreRateForMultiplier,
  type ReaderTtsContentVersion,
  type ReaderTtsSessionIdentity,
  type ReaderTtsState,
  type ReaderTtsStopReason,
} from './ReaderTtsState.ts';
import type { ReaderTtsChapterRef, ReaderTtsQueueSnapshot } from './ReaderTtsGateway.ts';
import type {
  ActiveSession,
  HostTtsTransportState,
  ReaderTtsChapterAdvanceInput,
  ReaderTtsChapterAdvanceRange,
  ReaderTtsCoordinatorGateway,
} from './ReaderTtsSessionTypes.ts';
import { logTtsCoordinatorEvent, nextTtsGeneration } from './ReaderTtsSessionHelpers.ts';

export interface TtsNavigationPort {
  getHost(): ReaderTtsHost;
  getGateway(): ReaderTtsCoordinatorGateway;
  getActive(): ActiveSession | undefined;
  setActive(active: ActiveSession | undefined): void;
  getCoreSnapshot(): ReaderTtsQueueSnapshot | undefined;
  setCoreSnapshot(snapshot: ReaderTtsQueueSnapshot | undefined): void;
  getState(): ReaderTtsState;
  setState(state: ReaderTtsState): void;
  getTransport(): HostTtsTransportState;
  setTransport(transport: HostTtsTransportState): void;
  getControlGeneration(): number;
  retireControlIntent(): number;
  getChapterAdvance():
    ((chapter: ReaderTtsChapterRef) => Promise<ReaderTtsChapterAdvanceInput | undefined>) | undefined;
  isSessionCurrent(identity: ReaderTtsSessionIdentity): boolean;
  sessionIdentity(contentVersion: ReaderTtsContentVersion, chapterKey: string): ReaderTtsSessionIdentity;
  stopHostTransportImmediately(): Promise<Error | undefined>;
  rememberCoreSnapshot(active: ActiveSession, snapshot: ReaderTtsQueueSnapshot): void;
  prepareIntentQueue(
    active: ActiveSession,
    index: number,
    paused: boolean,
    current: () => boolean,
    forceSeek?: boolean,
  ): Promise<ReaderTtsQueueSnapshot | undefined>;
  applyCoreSnapshot(snapshot: ReaderTtsQueueSnapshot): void;
  prepareChapterAdvance(snapshot: ReaderTtsQueueSnapshot): void;
  refreshMediaMetadata(): void;
  resetMediaMetadata(): void;
  speakSlice(active: ActiveSession, index: number, status: 'preparing'): Promise<boolean>;
  requireSnapshotIndex(snapshot: ReaderTtsQueueSnapshot, command: string): number;
  terminateToError(message: string, stopReason: ReaderTtsStopReason): Promise<void>;
  clearTimer(): void;
  clearStartWatchdog(): void;
  clearStartConfirmation(): void;
  invalidateUtterance(): void;
  resolveStartWaiters(started: boolean): void;
  enqueue(operation: () => Promise<void>): Promise<void>;
}

export function executeTtsSeek(port: TtsNavigationPort, sliceIndex: number): Promise<void> {
  if (!Number.isSafeInteger(sliceIndex) || sliceIndex < 0) {
    return Promise.reject(new Error('Reader TTS seek requires a non-negative safe slice index'));
  }
  const active = port.getActive();
  if (active === undefined || active.plan === undefined) return Promise.resolve();
  const state = port.getState();
  const wasPaused = state.status === 'paused' || state.status === 'interrupted';
  const controlGeneration = port.retireControlIntent();
  const positionGeneration = nextTtsGeneration(state.positionGeneration ?? 0);
  port.setState({
    ...state,
    positionGeneration,
    charStart: undefined,
    charEnd: undefined,
    requestId: undefined,
  });
  const identity = active.identity;
  const hostStopTask = port.stopHostTransportImmediately();
  return port.enqueue(async (): Promise<void> => {
    const hostStopError = await hostStopTask;
    if (hostStopError !== undefined) throw hostStopError;
    if (!port.isSessionCurrent(identity)) return;
    const current = (): boolean => port.isSessionCurrent(identity) &&
      port.getControlGeneration() === controlGeneration &&
      port.getState().positionGeneration === positionGeneration;
    const snapshot = await port.prepareIntentQueue(active, sliceIndex, wasPaused, current, true);
    if (snapshot === undefined || !current()) return;
    port.applyCoreSnapshot(snapshot);
    if (wasPaused || snapshot.state === 'paused') return;
    await port.speakSlice(active, port.requireSnapshotIndex(snapshot, 'tts.queue.seek'), 'preparing');
  });
}

export function executeTtsSkipToAdjacent(port: TtsNavigationPort, direction: 'next' | 'previous'): Promise<void> {
  const active = port.getActive();
  if (active === undefined || active.plan === undefined) return Promise.resolve();
  const state = port.getState();
  const coreSnapshot = port.getCoreSnapshot();
  const index = state.sliceIndex ?? coreSnapshot?.currentSliceIndex;
  if (index === undefined) return Promise.resolve();
  const target = direction === 'next' ? index + 1 : index - 1;
  if (target < 0) return Promise.reject(new Error('Reader TTS previous rejected: already at first slice'));
  const wasPaused = state.status === 'paused' || state.status === 'interrupted';
  const controlGeneration = port.retireControlIntent();
  const positionGeneration = nextTtsGeneration(state.positionGeneration ?? 0);
  port.setState({
    ...state,
    status: 'preparing',
    requestId: undefined,
    errorMessage: undefined,
    positionGeneration,
    charStart: undefined,
    charEnd: undefined,
  });
  const identity = active.identity;
  const hostStopTask = port.stopHostTransportImmediately();
  const gateway = port.getGateway();
  return port.enqueue(async (): Promise<void> => {
    const hostStopError = await hostStopTask;
    if (hostStopError !== undefined) throw hostStopError;
    if (!port.isSessionCurrent(identity)) return;
    const current = (): boolean => port.isSessionCurrent(identity) &&
      port.getControlGeneration() === controlGeneration &&
      port.getState().positionGeneration === positionGeneration;
    if (!current()) return;
    let snapshot: ReaderTtsQueueSnapshot | undefined;
    const latestCore = port.getCoreSnapshot();
    if (target >= active.plan!.slices.length && latestCore?.state === 'completed') {
      snapshot = latestCore;
    } else if (latestCore?.currentSliceIndex === index &&
      (latestCore.state === 'playing' || latestCore.state === 'paused')) {
      snapshot = direction === 'next'
        ? await gateway.skip(active.input.chapter)
        : await gateway.previous(active.input.chapter);
      port.rememberCoreSnapshot(active, snapshot);
    } else {
      snapshot = await port.prepareIntentQueue(active, Math.min(target, active.plan!.slices.length - 1), wasPaused, current, true);
      if (snapshot !== undefined && target >= active.plan!.slices.length && current()) {
        snapshot = await gateway.skip(active.input.chapter);
        port.rememberCoreSnapshot(active, snapshot);
      }
    }
    if (snapshot === undefined || !current()) return;
    if (snapshot.state === 'completed') port.prepareChapterAdvance(snapshot);
    else port.applyCoreSnapshot(snapshot);
    if (snapshot.state === 'completed') {
      await executeTtsAdvanceOrComplete(
        port,
        active,
        snapshot,
        (): boolean => port.getControlGeneration() === controlGeneration &&
          port.getState().positionGeneration === positionGeneration,
      );
      return;
    }
    if (wasPaused || snapshot.state === 'paused') return;
    await port.speakSlice(active, port.requireSnapshotIndex(snapshot, `tts.queue.${direction}`), 'preparing');
  });
}

export async function executeTtsAdvanceOrComplete(
  port: TtsNavigationPort,
  active: ActiveSession,
  snapshot: ReaderTtsQueueSnapshot,
  continuationCurrent: () => boolean,
): Promise<void> {
  // The chapter identity changes during our own admitted handoff. The
  // initiating position/transport ticket must stay fixed across that change.
  const current = (): boolean => port.getActive() === active &&
    port.isSessionCurrent(active.identity) && continuationCurrent();
  if (!current()) return;
  const loader = port.getChapterAdvance();
  if (loader === undefined) {
    await executeTtsCompleteSession(port);
    return;
  }
  const gateway = port.getGateway();
  try {
    const next = await loader(active.input.chapter);
    if (!current()) return;
    const transition = await gateway.chapterPlan(
      active.input.chapter,
      next?.chapter,
      snapshot.drainBehavior,
    );
    if (!current()) return;
    if (next === undefined || transition.next === undefined || transition.drainBehavior !== 'advance-to-next') {
      await executeTtsCompleteSession(port);
      return;
    }
    const nextPlan = await gateway.slice(next.chapter, next.content, 'paragraph-then-sentence');
    if (!current()) return;
    const firstSlice = nextPlan.slices[0];
    const firstRange: ReaderTtsChapterAdvanceRange | undefined = firstSlice === undefined ? undefined :
      { charStart: firstSlice.charStart, charEnd: firstSlice.charEnd };
    const alignedRange = next.onAdmitted?.(firstRange) === true ? firstRange : undefined;
    if (!current()) return;
    const nextChapterKey = readerTtsChapterKey(next.chapter.sourceId, next.chapter.bookId, next.chapter.chapterIndex);
    port.setState({
      ...port.getState(),
      status: 'preparing',
      contentVersion: next.contentVersion,
      chapterKey: nextChapterKey,
      chapterIndex: next.chapter.chapterIndex,
      sliceIndex: 0,
      totalSlices: nextPlan.slices.length,
      charStart: alignedRange?.charStart,
      charEnd: alignedRange?.charEnd,
      requestId: undefined,
      consecutiveFailures: 0,
      pauseReason: undefined,
      stopReason: undefined,
      errorMessage: undefined,
    });
    active.input = {
      ...active.input,
      chapter: next.chapter,
      content: next.content,
      contentVersion: next.contentVersion,
      scalarPosition: 0,
    };
    active.identity = port.sessionIdentity(next.contentVersion, nextChapterKey);
    active.plan = nextPlan;
    port.setCoreSnapshot(undefined);
    const nextSnapshot = await gateway.play(nextPlan, 0);
    port.rememberCoreSnapshot(active, nextSnapshot);
    if (!current()) return;
    const ratedSnapshot = await gateway.setRate(
      next.chapter,
      readerTtsCoreRateForMultiplier(active.input.rate ?? 1),
    );
    port.rememberCoreSnapshot(active, ratedSnapshot);
    if (!current()) return;
    port.applyCoreSnapshot(ratedSnapshot);
    port.refreshMediaMetadata();
    await port.speakSlice(active, port.requireSnapshotIndex(nextSnapshot, 'tts.queue.play'), 'preparing');
  } catch (error) {
    const detail = errorMessageOf(error);
    logTtsCoordinatorEvent('chapter.advance', detail);
    // A new start or stop can replace ownership while the old chapter is
    // still loading. Its failure must not stop the replacement session.
    if (!current()) return;
    await port.terminateToError(`章节推进失败：${detail}`, 'utteranceFailed');
  }
}

export async function executeTtsCompleteSession(port: TtsNavigationPort): Promise<void> {
  port.clearTimer();
  port.invalidateUtterance();
  port.setState({
    ...port.getState(),
    status: 'completed',
    requestId: undefined,
    timerDeadlineMs: undefined,
    stopReason: 'completed',
  });
  port.setActive(undefined);
  port.resetMediaMetadata();
  await port.getHost().deactivateAudioSession();
  port.setTransport({ ...port.getTransport(), audioSession: 'inactive', focus: 'none' });
}

export async function executeTtsStopAfterCoreFailure(
  port: TtsNavigationPort,
  snapshot: ReaderTtsQueueSnapshot,
  message: string,
): Promise<void> {
  const generation = port.getTransport().sessionGeneration;
  port.clearTimer();
  port.clearStartWatchdog();
  port.clearStartConfirmation();
  port.setActive(undefined);
  const host = port.getHost();
  await host.stop();
  await host.deactivateAudioSession();
  // Cleanup still runs in order, but a newer intent owns the state and
  // its onStart waiters by the time the platform acknowledges release.
  if (generation !== port.getTransport().sessionGeneration) return;
  port.setTransport({ ...port.getTransport(), audioSession: 'inactive', focus: 'none', currentRequestId: undefined });
  port.setState({
    ...port.getState(),
    status: 'error',
    requestId: undefined,
    audioStarted: false,
    consecutiveFailures: snapshot.consecutiveFailures,
    stopReason: snapshot.consecutiveFailures >= snapshot.failureLimit ? 'failureLimit' : 'utteranceFailed',
    errorMessage: message.length > 0 ? message : 'Harmony system TTS failed',
  });
  port.resolveStartWaiters(false);
}
