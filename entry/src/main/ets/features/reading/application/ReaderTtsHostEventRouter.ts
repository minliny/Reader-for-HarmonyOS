import type { ReaderTtsHost, ReaderTtsHostEvent } from '../../../platform/contracts/ReaderTtsHostContract.ts';
import { errorMessageOf } from '../../../common/ErrorMessage.ts';
import { isReaderTtsSupportedPlaybackRate, type ReaderTtsPauseReason, type ReaderTtsSessionIdentity, type ReaderTtsState, type ReaderTtsStopReason, type ReaderTtsUtteranceToken } from './ReaderTtsState.ts';
import type { ReaderTtsQueueSnapshot } from './ReaderTtsGateway.ts';
import {
  type ActiveSession,
  type CorrelatedUtterance,
  type ReaderTtsAuditionSession,
  type ReaderTtsCoordinatorGateway,
  type ReaderTtsHostResumeOrigin,
  type ReaderTtsProgressCommit,
} from './ReaderTtsSessionTypes.ts';
import {
  TtsUtteranceCorrelationWindow,
  logTtsCoordinatorEvent,
  reportCorrelatedTtsCallback,
} from './ReaderTtsSessionHelpers.ts';
import { handleTtsAuditionHostEvent, type TtsAuditionAndProbePort } from './ReaderTtsAuditionAndProbe.ts';

export interface TtsHostEventRouterPort {
  isDisposed(): boolean;
  getActive(): ActiveSession | undefined;
  getGateway(): ReaderTtsCoordinatorGateway;
  getHost(): ReaderTtsHost;
  getState(): ReaderTtsState;
  getUtterances(): TtsUtteranceCorrelationWindow;
  getAudition(): ReaderTtsAuditionSession | undefined;
  getAuditionPort(): TtsAuditionAndProbePort;
  getProgressCommitTail(): Promise<void>;
  getAdmitHostResume(): ((origin: ReaderTtsHostResumeOrigin) => boolean) | undefined;
  getOnMediaRate(): ((rate: number) => void) | undefined;
  stopAudition(): Promise<void>;
  pause(): Promise<void>;
  pauseForBackground(): Promise<void>;
  pauseForReason(reason: ReaderTtsPauseReason): Promise<void>;
  stop(reason: 'user' | 'timer' | 'lifecycle' | 'contentChanged' | 'screenOff' | 'systemInterruption'): Promise<void>;
  resume(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  setRate(rate: number): Promise<void>;
  resumableSession(): ActiveSession | undefined;
  isSessionCurrent(identity: ReaderTtsSessionIdentity): boolean;
  isUtteranceCurrent(token: ReaderTtsUtteranceToken): boolean;
  isCorrelatedSessionCurrent(correlated: CorrelatedUtterance): boolean;
  isUtteranceContinuationCurrent(correlated: CorrelatedUtterance): boolean;
  markStartConfirmed(requestId: string): void;
  applyCoreSnapshot(
    snapshot: ReaderTtsQueueSnapshot,
    errorMessage?: string,
    pauseReason?: 'user' | 'systemInterruption' | 'routeBackground' | 'deviceChange',
    confirmedStart?: Pick<ReaderTtsState, 'status' | 'consecutiveFailures' | 'audioStarted'>,
  ): void;
  resolveStartWaiters(started: boolean): void;
  rememberCoreSnapshot(active: ActiveSession, snapshot: ReaderTtsQueueSnapshot): void;
  queueProgressCommit(progress: ReaderTtsProgressCommit): void;
  prepareChapterAdvance(snapshot: ReaderTtsQueueSnapshot): void;
  advanceOrComplete(active: ActiveSession, snapshot: ReaderTtsQueueSnapshot, continuationCurrent: () => boolean): Promise<void>;
  speakSlice(active: ActiveSession, index: number, status: 'preparing', voice?: { language: string; person: number }): Promise<boolean>;
  requireSnapshotIndex(snapshot: ReaderTtsQueueSnapshot, command: string): number;
  handleSessionUtteranceFailure(active: ActiveSession, token: ReaderTtsUtteranceToken, message: string): Promise<void>;
  terminateToError(message: string, stopReason: ReaderTtsStopReason): Promise<void>;
  stopAfterCoreFailure(snapshot: ReaderTtsQueueSnapshot, message: string): Promise<void>;
  enqueue(operation: () => Promise<void>): Promise<void>;
  voidLogged(promise: Promise<void>, stage: string): void;
}

export function dispatchTtsHostEvent(port: TtsHostEventRouterPort, event: ReaderTtsHostEvent): void {
  if (port.isDisposed()) return;
  if (event.type === 'backgroundLeaseRevoked') {
    // Platform background eligibility is mandatory, independent from the
    // user's optional interruption preference. Router admits this event
    // only while the app is actually in background.
    port.voidLogged(port.stopAudition(), 'audition.background-lease-revoked');
    port.voidLogged(port.pauseForBackground(), 'background-lease-revoked');
    return;
  }
  const audition = port.getAudition();
  if (audition !== undefined && handleTtsAuditionHostEvent(port.getAuditionPort(), audition, event)) {
    return;
  }
  if (event.type === 'mediaControl') {
    if (event.action === 'play') resumeTtsFromHost(port, 'mediaPlay');
    else if (event.action === 'pause') port.voidLogged(port.pause(), 'mediaControl.pause');
    else if (event.action === 'stop') port.voidLogged(port.stop('user'), 'mediaControl.stop');
    else if (event.action === 'next') port.voidLogged(port.next(), 'mediaControl.next');
    else port.voidLogged(port.previous(), 'mediaControl.previous');
    return;
  }
  if (event.type === 'mediaRate') {
    const active = port.getActive();
    if (active !== undefined && active.plan !== undefined && port.isSessionCurrent(active.identity) &&
      audition === undefined && isReaderTtsSupportedPlaybackRate(event.rate)) {
      const onMediaRate = port.getOnMediaRate();
      if (onMediaRate !== undefined) onMediaRate(event.rate);
      else port.voidLogged(port.setRate(event.rate), 'mediaControl.rate');
    }
    return;
  }
  if (event.type === 'interruption') {
    if (event.action === 'pause' || event.action === 'stop') {
      if (port.getActive()?.input.pauseOnInterruption ?? true) {
        port.voidLogged(port.pauseForReason('systemInterruption'), 'interruption.pause');
      } else {
        port.voidLogged(port.stop('systemInterruption'), 'interruption.stop');
      }
    } else if (event.action === 'resume') {
      resumeTtsFromHost(port, 'interruptionResume');
    }
    return;
  }
  if (event.type === 'deviceChange') {
    if (event.action === 'stop') {
      port.voidLogged(port.pauseForReason('deviceChange'), 'deviceChange.stop');
    }
    return;
  }
  port.voidLogged(port.enqueue(async (): Promise<void> => handleTtsCorrelatedHostEvent(port, event)), `callback.${event.type}`);
}

function resumeTtsFromHost(port: TtsHostEventRouterPort, origin: ReaderTtsHostResumeOrigin): void {
  const stage = origin === 'mediaPlay' ? 'mediaControl.play' : 'interruption.resume';
  const admit = port.getAdmitHostResume();
  if (admit === undefined) {
    port.voidLogged(port.resume(), stage);
    return;
  }
  const active = port.resumableSession();
  if (active === undefined || !port.isSessionCurrent(active.identity)) return;
  try {
    if (admit(origin) && port.resumableSession() === active && port.isSessionCurrent(active.identity)) {
      port.voidLogged(port.resume(), stage);
    }
  } catch (error) {
    logTtsCoordinatorEvent(stage, errorMessageOf(error));
  }
}

export async function handleTtsCorrelatedHostEvent(port: TtsHostEventRouterPort, event: ReaderTtsHostEvent): Promise<void> {
  if (event.type === 'mediaControl' || event.type === 'mediaRate' || event.type === 'interruption' || event.type === 'deviceChange' ||
    event.type === 'backgroundLeaseRevoked') {
    return;
  }
  const active = port.getActive();
  const utterances = port.getUtterances();
  const correlated = utterances.get(event.requestId);
  if (correlated === undefined) return;
  const state = port.getState();
  const token: ReaderTtsUtteranceToken = {
    ...correlated.identity,
    utteranceGeneration: state.requestId === event.requestId ? state.utteranceGeneration : -1,
    requestId: event.requestId,
    chapterIndex: correlated.chapter.chapterIndex,
    sliceIndex: correlated.sliceIndex,
  };
  const gateway = port.getGateway();
  const host = port.getHost();
  try {
    if (event.type === 'start') {
      const result = await reportCorrelatedTtsCallback(gateway, correlated, event.requestId, 'start', 'speaking');
      if (active !== undefined && result.callbackDisposition === 'applied' && port.isUtteranceCurrent(token)) {
        port.markStartConfirmed(event.requestId);
        port.applyCoreSnapshot(result.snapshot, undefined, undefined, {
          status: 'playing',
          consecutiveFailures: 0,
          audioStarted: true,
        });
        const nextSlice = active.plan?.slices[correlated.sliceIndex + 1];
        if (nextSlice !== undefined) {
          try {
            host.prefetchNext?.({
              requestId: `prefetch-after-${event.requestId}`,
              text: nextSlice.text,
              rate: active.input.rate ?? 1,
              pitch: active.input.pitch ?? 1,
              language: active.input.language ?? 'zh-CN',
              person: active.input.person ?? 0,
              engine: active.config?.engine,
            });
          } catch (error) {
            logTtsCoordinatorEvent('prefetch', errorMessageOf(error));
          }
        }
        port.resolveStartWaiters(true);
      }
      return;
    }
    if (event.type === 'complete') {
      if (event.completion !== 'audio') return;
      const result = await reportCorrelatedTtsCallback(gateway, correlated, event.requestId, 'done', 'done');
      if (active === undefined || result.callbackDisposition !== 'applied' ||
        !port.isCorrelatedSessionCurrent(correlated)) return;
      // Keep only a bounded late-callback window. The first completion is
      // still present while its progress/next-slice work runs, so a
      // duplicate event queued by the Host can reach Core exactly as before.
      utterances.retain(event.requestId);
      port.rememberCoreSnapshot(active, result.snapshot);
      // Core accepted a real, already heard slice. Keep that fact even if
      // pause/rate/seek retired its transport while the ACK was in flight.
      port.queueProgressCommit({ chapter: correlated.chapter, charEnd: correlated.charEnd });
      if (!port.isUtteranceContinuationCurrent(correlated)) return;
      if (result.snapshot.state === 'completed') port.prepareChapterAdvance(result.snapshot);
      else port.applyCoreSnapshot(result.snapshot);
      // The old chapter must be durable before the next chapter becomes the
      // visible progress owner. Ordinary adjacent slices can speak while the
      // same ordered commit tail writes the preceding scalar position.
      if (result.snapshot.state === 'completed') await port.getProgressCommitTail();
      if (!port.isCorrelatedSessionCurrent(correlated) || !port.isUtteranceContinuationCurrent(correlated)) return;
      if (result.snapshot.state === 'completed') {
        await port.advanceOrComplete(active, result.snapshot, (): boolean => port.isUtteranceContinuationCurrent(correlated));
        return;
      }
      await port.speakSlice(
        active,
        port.requireSnapshotIndex(result.snapshot, 'tts.queue.report-callback'),
        'preparing',
      );
      return;
    }
    if (event.type === 'error') {
      if (active === undefined) {
        await reportCorrelatedTtsCallback(gateway, correlated, event.requestId, 'error', 'failed');
      } else {
        await port.handleSessionUtteranceFailure(active, token, event.message);
      }
    }
  } catch (error) {
    const detail = errorMessageOf(error);
    logTtsCoordinatorEvent(`callback.${event.type}`, detail);
    if (event.type === 'stop') return;
    // A failed callback must never leave a ghost `playing`/`preparing` state:
    // stop the current utterance and land in a retryable error.
    if (port.isCorrelatedSessionCurrent(correlated) && port.isUtteranceContinuationCurrent(correlated)) {
      await port.terminateToError(
        `朗读回调处理失败：${detail}`,
        port.getState().audioStarted ? 'utteranceFailed' : 'startFailed',
      );
    }
  }
}

export async function handleTtsUtteranceFailureCallback(
  port: TtsHostEventRouterPort,
  active: ActiveSession,
  token: ReaderTtsUtteranceToken,
  message: string,
): Promise<void> {
  const utterances = port.getUtterances();
  const correlated = utterances.get(token.requestId);
  if (correlated === undefined) return;
  const result = await reportCorrelatedTtsCallback(port.getGateway(), correlated, token.requestId, 'error', 'failed');
  if (result.callbackDisposition === 'applied') {
    utterances.remove(token.requestId);
    port.rememberCoreSnapshot(active, result.snapshot);
  }
  if (result.callbackDisposition !== 'applied' || !port.isCorrelatedSessionCurrent(correlated) ||
    !port.isUtteranceContinuationCurrent(correlated)) return;
  if (result.snapshot.state === 'completed') port.prepareChapterAdvance(result.snapshot);
  else port.applyCoreSnapshot(result.snapshot, message);
  if (result.failureAction === 'stop' || result.snapshot.state === 'stopped') {
    await port.stopAfterCoreFailure(result.snapshot, message);
    return;
  }
  if (result.snapshot.state === 'completed') {
    await port.advanceOrComplete(active, result.snapshot, (): boolean => port.isUtteranceContinuationCurrent(correlated));
    return;
  }
  await port.speakSlice(
    active,
    port.requireSnapshotIndex(result.snapshot, 'tts.queue.report-callback'),
    'preparing',
  );
}
