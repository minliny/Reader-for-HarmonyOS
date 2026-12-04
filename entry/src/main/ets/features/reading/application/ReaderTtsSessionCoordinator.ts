import type { ReaderTtsPlaybackCoordinator } from './ReaderTtsPlaybackOwner';
import type {
  ReaderTtsHost,
  ReaderTtsHostEvent,
  ReaderTtsMediaMetadata,
  ReaderTtsNativeSpeakPoint,
} from '../../../platform/contracts/ReaderTtsHostContract.ts';
import { ReaderStartupTrace, type ReaderTtsCapsuleTiming } from '../../../common/ReaderStartupTrace.ts';
import { errorMessageOf } from '../../../common/ErrorMessage.ts';
import {
  createReaderTtsState,
  readerTtsChapterKey,
  readerTtsCoreRateForMultiplier,
  type ReaderTtsContentVersion,
  type ReaderTtsPauseReason,
  type ReaderTtsSessionIdentity,
  type ReaderTtsState,
  type ReaderTtsStopReason,
  type ReaderTtsUtteranceToken,
} from './ReaderTtsState.ts';
import {
  type ReaderTtsChapterRef,
  type ReaderTtsConfig,
  type ReaderTtsGateway,
  type ReaderTtsQueueSnapshot,
  type ReaderTtsSlicePlan,
} from './ReaderTtsGateway.ts';
import {
  DEFAULT_START_CALLBACK_TIMEOUT_MS,
  createHostTtsTransportState,
  type ActiveSession,
  type CorrelatedUtterance,
  type HostTtsTransportState,
  type ReaderTtsAuditionInput,
  type ReaderTtsAuditionPhase,
  type ReaderTtsAuditionReceipt,
  type ReaderTtsAuditionSession,
  type ReaderTtsChapterAdvanceInput,
  type ReaderTtsChapterAdvanceRange,
  type ReaderTtsCoordinatorGateway,
  type ReaderTtsCoordinatorOptions,
  type ReaderTtsHostResumeOrigin,
  type ReaderTtsNativeStopReceipt,
  type ReaderTtsProgressCommit,
  type ReaderTtsStartInput,
  type ReaderTtsUserPauseAttempt,
  type StartWaiter,
} from './ReaderTtsSessionTypes.ts';
import {
  TtsUtteranceCorrelationWindow,
  assertTtsStartInput,
  firstTtsSliceIndex,
  logTtsCoordinatorEvent,
  nextTtsCoordinatorOwnerToken,
  nextTtsGeneration,
  reportCorrelatedTtsCallback,
  resolveTtsPublishedPlaybackState,
  resolveTtsSnapshotStatus,
} from './ReaderTtsSessionHelpers.ts';
import {
  probeTtsAvailability,
  startTtsVoiceAudition,
  stopTtsVoiceAudition,
  type TtsAuditionAndProbePort,
} from './ReaderTtsAuditionAndProbe.ts';
import {
  dispatchTtsHostEvent,
  handleTtsUtteranceFailureCallback,
  type TtsHostEventRouterPort,
} from './ReaderTtsHostEventRouter.ts';
import {
  ReaderTtsPreferenceController,
  type TtsPreferenceTransitionPort,
} from './ReaderTtsPreferenceTransitions.ts';
import {
  executeTtsAdvanceOrComplete,
  executeTtsSeek,
  executeTtsSkipToAdjacent,
  executeTtsStopAfterCoreFailure,
  type TtsNavigationPort,
} from './ReaderTtsNavigationAndCompletion.ts';

export type {
  HostTtsTransportState,
  ReaderTtsAuditionPhase,
  ReaderTtsAuditionReceipt,
  ReaderTtsChapterAdvanceInput,
  ReaderTtsChapterAdvanceRange,
  ReaderTtsCoordinatorGateway,
  ReaderTtsCoordinatorOptions,
  ReaderTtsHostResumeOrigin,
  ReaderTtsProgressCommit,
  ReaderTtsStartInput,
};

export const DEFAULT_TTS_MEDIA_METADATA: ReaderTtsMediaMetadata = {
  assetId: 'reader-tts',
  title: 'Reader 朗读',
  artist: '本地有声朗读',
};

function nonEmptyMetadataText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

export function resolveTtsMediaMetadata(
  input: Pick<ReaderTtsStartInput, 'chapter' | 'bookTitle' | 'bookAuthor' | 'coverUri'>,
  hideTitle: boolean,
): ReaderTtsMediaMetadata {
  if (hideTitle) {
    return DEFAULT_TTS_MEDIA_METADATA;
  }
  const title = nonEmptyMetadataText(input.bookTitle) ?? DEFAULT_TTS_MEDIA_METADATA.title;
  const subtitle = nonEmptyMetadataText(input.chapter.chapterTitle);
  const artist = nonEmptyMetadataText(input.bookAuthor) ?? 'Reader';
  const mediaImage = nonEmptyMetadataText(input.coverUri);
  return {
    assetId: `${input.chapter.sourceId}:${input.chapter.bookId}:${input.chapter.chapterIndex}`,
    title,
    subtitle,
    artist,
    mediaImage,
  };
}

/**
 * Serial bridge between Core's queue and the actual Harmony system engine.
 * Every public intent and every Host callback enters one operation tail.
 */
export class ReaderTtsSessionCoordinator implements ReaderTtsPlaybackCoordinator {
  private readonly gateway: ReaderTtsCoordinatorGateway;
  private readonly host: ReaderTtsHost;
  private readonly progressCommit: (progress: ReaderTtsProgressCommit) => Promise<void>;
  private readonly stateListener: ((state: ReaderTtsState) => void) | undefined;
  private readonly chapterAdvance:
    ((chapter: ReaderTtsChapterRef) => Promise<ReaderTtsChapterAdvanceInput | undefined>) | undefined;
  private operationTail: Promise<void> = Promise.resolve();
  /** Persist completed slices in order without putting storage on the next-speech path. */
  private progressCommitTail: Promise<void> = Promise.resolve();
  private latestCompletedProgress: ReaderTtsProgressCommit | undefined = undefined;
  private state: ReaderTtsState = createReaderTtsState(false);
  private transport: HostTtsTransportState = createHostTtsTransportState();
  private coreSnapshot: ReaderTtsQueueSnapshot | undefined = undefined;
  private probedConfig: ReaderTtsConfig | undefined = undefined;
  private active: ActiveSession | undefined = undefined;
  private disposed: boolean = false;
  private desiredPlaying: boolean = true;
  private userPauseAttempt: ReaderTtsUserPauseAttempt | undefined = undefined;
  private nativeStopReceipt: ReaderTtsNativeStopReceipt | undefined = undefined;
  private controlGeneration: number = 0;
  private readonly preferences: ReaderTtsPreferenceController = new ReaderTtsPreferenceController();
  private audition: ReaderTtsAuditionSession | undefined = undefined;
  private timerHandle: number = -1;
  private timerGeneration: number = 0;
  private readonly utterances: TtsUtteranceCorrelationWindow = new TtsUtteranceCorrelationWindow();
  private readonly ownerToken: string;
  private readonly startCallbackTimeoutMs: number;
  private readonly admitHostResume: ((origin: ReaderTtsHostResumeOrigin) => boolean) | undefined;
  private readonly onMediaRate: ((rate: number) => void) | undefined;
  private readonly waitForLaunchMotion: (() => Promise<void>) | undefined;
  private readonly hideMediaTitle: (() => boolean) | undefined;
  private readonly startWaiters: StartWaiter[] = [];
  private startConfirmedRequestId: string | undefined = undefined;
  private startWatchdogHandle: number = -1;
  private awaitingStartToken: ReaderTtsUtteranceToken | undefined = undefined;
  private lastTraceOperationId: number | undefined = undefined;

  constructor(
    gateway: ReaderTtsCoordinatorGateway | ReaderTtsGateway,
    host: ReaderTtsHost,
    progressCommit: (progress: ReaderTtsProgressCommit) => Promise<void> = async (): Promise<void> => {},
    stateListener?: (state: ReaderTtsState) => void,
    chapterAdvance?: (chapter: ReaderTtsChapterRef) => Promise<ReaderTtsChapterAdvanceInput | undefined>,
    options?: ReaderTtsCoordinatorOptions,
  ) {
    this.gateway = gateway;
    this.host = host;
    this.progressCommit = progressCommit;
    this.stateListener = stateListener;
    this.chapterAdvance = chapterAdvance;
    this.ownerToken = nextTtsCoordinatorOwnerToken();
    this.startCallbackTimeoutMs = options?.startCallbackTimeoutMs ?? DEFAULT_START_CALLBACK_TIMEOUT_MS;
    this.admitHostResume = options?.admitHostResume;
    this.onMediaRate = options?.onMediaRate;
    this.waitForLaunchMotion = options?.waitForLaunchMotion;
    this.hideMediaTitle = options?.hideMediaTitle;
    this.host.setEventListener((event: ReaderTtsHostEvent): void => {
      this.routeHostEvent(event);
    }, this.ownerToken);
  }

  private auditionPort(): TtsAuditionAndProbePort {
    return {
      isDisposed: (): boolean => this.disposed,
      getHost: (): ReaderTtsHost => this.host,
      getGateway: (): ReaderTtsCoordinatorGateway => this.gateway,
      getActive: (): ActiveSession | undefined => this.active,
      getProbedConfig: (): ReaderTtsConfig | undefined => this.probedConfig,
      setProbedConfig: (config: ReaderTtsConfig | undefined): void => { this.probedConfig = config; },
      getState: (): ReaderTtsState => this.state,
      setState: (state: ReaderTtsState): void => { this.setState(state); },
      getTransport: (): HostTtsTransportState => this.transport,
      setTransport: (transport: HostTtsTransportState): void => { this.transport = transport; },
      getAudition: (): ReaderTtsAuditionSession | undefined => this.audition,
      setAudition: (session: ReaderTtsAuditionSession | undefined): void => { this.audition = session; },
      pause: (): Promise<void> => this.pause(),
      stopHostTransportImmediately: (): Promise<Error | undefined> => this.stopHostTransportImmediately(),
      enqueue: (operation: () => Promise<void>): Promise<void> => this.enqueue(operation),
      voidLogged: (promise: Promise<void>, stage: string): void => { this.voidLogged(promise, stage); },
    };
  }

  private hostEventPort(): TtsHostEventRouterPort {
    return {
      isDisposed: (): boolean => this.disposed,
      getActive: (): ActiveSession | undefined => this.active,
      getGateway: (): ReaderTtsCoordinatorGateway => this.gateway,
      getHost: (): ReaderTtsHost => this.host,
      getState: (): ReaderTtsState => this.state,
      getUtterances: (): TtsUtteranceCorrelationWindow => this.utterances,
      getAudition: (): ReaderTtsAuditionSession | undefined => this.audition,
      getAuditionPort: (): TtsAuditionAndProbePort => this.auditionPort(),
      getProgressCommitTail: (): Promise<void> => this.progressCommitTail,
      getAdmitHostResume: (): ((origin: ReaderTtsHostResumeOrigin) => boolean) | undefined => this.admitHostResume,
      getOnMediaRate: (): ((rate: number) => void) | undefined => this.onMediaRate,
      stopAudition: (): Promise<void> => this.stopAudition(),
      pause: (): Promise<void> => this.pause(),
      pauseForBackground: (): Promise<void> => this.pauseForBackground(),
      pauseForReason: (reason: ReaderTtsPauseReason): Promise<void> => this.pauseForReason(reason),
      stop: (reason): Promise<void> => this.stop(reason),
      resume: (): Promise<void> => this.resume(),
      next: (): Promise<void> => this.next(),
      previous: (): Promise<void> => this.previous(),
      setRate: (rate: number): Promise<void> => this.setRate(rate),
      resumableSession: (): ActiveSession | undefined => this.resumableSession(),
      isSessionCurrent: (identity: ReaderTtsSessionIdentity): boolean => this.isSessionCurrent(identity),
      isUtteranceCurrent: (token: ReaderTtsUtteranceToken): boolean => this.isUtteranceCurrent(token),
      isCorrelatedSessionCurrent: (correlated: CorrelatedUtterance): boolean => this.isCorrelatedSessionCurrent(correlated),
      isUtteranceContinuationCurrent: (correlated: CorrelatedUtterance): boolean => this.isUtteranceContinuationCurrent(correlated),
      markStartConfirmed: (requestId: string): void => {
        this.clearStartWatchdog();
        this.awaitingStartToken = undefined;
        this.startConfirmedRequestId = requestId;
      },
      applyCoreSnapshot: (snapshot, errorMessage, pauseReason, confirmedStart): void => {
        this.applyCoreSnapshot(snapshot, errorMessage, pauseReason, confirmedStart);
      },
      resolveStartWaiters: (started: boolean): void => { this.resolveStartWaiters(started); },
      rememberCoreSnapshot: (active: ActiveSession, snapshot: ReaderTtsQueueSnapshot): void => {
        this.rememberCoreSnapshot(active, snapshot);
      },
      queueProgressCommit: (progress: ReaderTtsProgressCommit): void => { this.queueProgressCommit(progress); },
      prepareChapterAdvance: (snapshot: ReaderTtsQueueSnapshot): void => { this.prepareChapterAdvance(snapshot); },
      advanceOrComplete: (active, snapshot, continuationCurrent): Promise<void> =>
        this.advanceOrComplete(active, snapshot, continuationCurrent),
      speakSlice: (active, index, status, voice): Promise<boolean> => this.speakSlice(active, index, status, voice),
      requireSnapshotIndex: (snapshot, command): number => this.requireSnapshotIndex(snapshot, command),
      handleSessionUtteranceFailure: (active, token, message): Promise<void> =>
        this.handleSessionUtteranceFailure(active, token, message),
      terminateToError: (message, stopReason): Promise<void> => this.terminateToError(message, stopReason),
      stopAfterCoreFailure: (snapshot, message): Promise<void> => this.stopAfterCoreFailure(snapshot, message),
      enqueue: (operation: () => Promise<void>): Promise<void> => this.enqueue(operation),
      voidLogged: (promise: Promise<void>, stage: string): void => { this.voidLogged(promise, stage); },
    };
  }

  private preferencePort(): TtsPreferenceTransitionPort {
    return {
      isDisposed: (): boolean => this.disposed,
      getHost: (): ReaderTtsHost => this.host,
      getGateway: (): ReaderTtsCoordinatorGateway => this.gateway,
      getActive: (): ActiveSession | undefined => this.active,
      getAudition: (): ReaderTtsAuditionSession | undefined => this.audition,
      getState: (): ReaderTtsState => this.state,
      setState: (state: ReaderTtsState): void => { this.setState(state); },
      getTransport: (): HostTtsTransportState => this.transport,
      getControlGeneration: (): number => this.controlGeneration,
      retireControlIntent: (): number => this.retireControlIntent(),
      isSessionCurrent: (identity: ReaderTtsSessionIdentity): boolean => this.isSessionCurrent(identity),
      stopAudition: (): Promise<void> => this.stopAudition(),
      stopHostTransportImmediately: (): Promise<Error | undefined> => this.stopHostTransportImmediately(),
      rememberCoreSnapshot: (active: ActiveSession, snapshot: ReaderTtsQueueSnapshot): void => {
        this.rememberCoreSnapshot(active, snapshot);
      },
      prepareIntentQueue: (active, index, paused, current): Promise<ReaderTtsQueueSnapshot | undefined> =>
        this.prepareIntentQueue(active, index, paused, current),
      applyCoreSnapshot: (snapshot): void => { this.applyCoreSnapshot(snapshot); },
      speakSlice: (active, index, status, voice): Promise<boolean> => this.speakSlice(active, index, status, voice),
      terminateToError: (message, stopReason): Promise<void> => this.terminateToError(message, stopReason),
      enqueue: (operation: () => Promise<void>): Promise<void> => this.enqueue(operation),
      voidLogged: (promise: Promise<void>, stage: string): void => { this.voidLogged(promise, stage); },
    };
  }

  private navigationPort(): TtsNavigationPort {
    return {
      getHost: (): ReaderTtsHost => this.host,
      getGateway: (): ReaderTtsCoordinatorGateway => this.gateway,
      getActive: (): ActiveSession | undefined => this.active,
      setActive: (active: ActiveSession | undefined): void => { this.active = active; },
      getCoreSnapshot: (): ReaderTtsQueueSnapshot | undefined => this.coreSnapshot,
      setCoreSnapshot: (snapshot: ReaderTtsQueueSnapshot | undefined): void => { this.coreSnapshot = snapshot; },
      getState: (): ReaderTtsState => this.state,
      setState: (state: ReaderTtsState): void => { this.setState(state); },
      getTransport: (): HostTtsTransportState => this.transport,
      setTransport: (transport: HostTtsTransportState): void => { this.transport = transport; },
      getControlGeneration: (): number => this.controlGeneration,
      retireControlIntent: (): number => this.retireControlIntent(),
      getChapterAdvance: (): ((chapter: ReaderTtsChapterRef) => Promise<ReaderTtsChapterAdvanceInput | undefined>) | undefined =>
        this.chapterAdvance,
      isSessionCurrent: (identity: ReaderTtsSessionIdentity): boolean => this.isSessionCurrent(identity),
      sessionIdentity: (contentVersion: ReaderTtsContentVersion, chapterKey: string): ReaderTtsSessionIdentity =>
        this.sessionIdentity(contentVersion, chapterKey),
      stopHostTransportImmediately: (): Promise<Error | undefined> => this.stopHostTransportImmediately(),
      rememberCoreSnapshot: (active: ActiveSession, snapshot: ReaderTtsQueueSnapshot): void => {
        this.rememberCoreSnapshot(active, snapshot);
      },
      prepareIntentQueue: (active, index, paused, current, forceSeek): Promise<ReaderTtsQueueSnapshot | undefined> =>
        this.prepareIntentQueue(active, index, paused, current, forceSeek),
      applyCoreSnapshot: (snapshot): void => { this.applyCoreSnapshot(snapshot); },
      prepareChapterAdvance: (snapshot): void => { this.prepareChapterAdvance(snapshot); },
      refreshMediaMetadata: (): void => { this.refreshMediaMetadata(); },
      resetMediaMetadata: (): void => { this.resetMediaMetadata(); },
      speakSlice: (active, index, status): Promise<boolean> => this.speakSlice(active, index, status),
      requireSnapshotIndex: (snapshot, command): number => this.requireSnapshotIndex(snapshot, command),
      terminateToError: (message, stopReason): Promise<void> => this.terminateToError(message, stopReason),
      clearTimer: (): void => { this.clearTimer(); },
      clearStartWatchdog: (): void => { this.clearStartWatchdog(); },
      clearStartConfirmation: (): void => {
        this.awaitingStartToken = undefined;
        this.startConfirmedRequestId = undefined;
      },
      invalidateUtterance: (): void => { this.invalidateUtterance(); },
      resolveStartWaiters: (started: boolean): void => { this.resolveStartWaiters(started); },
      enqueue: (operation: () => Promise<void>): Promise<void> => this.enqueue(operation),
    };
  }

  private routeHostEvent(event: ReaderTtsHostEvent): void {
    dispatchTtsHostEvent(this.hostEventPort(), event);
  }

  auditionVoice(input: ReaderTtsAuditionInput): Promise<void> {
    return startTtsVoiceAudition(this.auditionPort(), input);
  }

  stopAudition(): Promise<void> {
    return stopTtsVoiceAudition(this.auditionPort());
  }

  getState(): ReaderTtsState {
    return { ...this.state };
  }

  /** Only completed audio is eligible for exit progress, never a queued slice. */
  captureCompletedProgress(): ReaderTtsProgressCommit | undefined {
    const progress = this.latestCompletedProgress;
    if (progress === undefined) return undefined;
    return { chapter: { ...progress.chapter }, charEnd: progress.charEnd };
  }

  getTransportState(): HostTtsTransportState {
    return { ...this.transport };
  }

  /** The locally published pause can precede Host stop and the Core acknowledgement. */
  hasConfirmedUserPause(generation: number): boolean {
    return this.active?.identity.sessionGeneration === generation && this.state.sessionGeneration === generation &&
      this.transport.sessionGeneration === generation && this.state.status === 'paused' &&
      this.state.pauseReason === 'user' && this.state.audioStarted === true && this.coreSnapshot?.state === 'paused' &&
      this.transport.audioSession === 'inactive' && this.transport.focus === 'none' &&
      this.transport.currentRequestId === undefined;
  }

  getProbedConfig(): ReaderTtsConfig | undefined {
    return this.probedConfig;
  }

  /**
   * Engine probing is a transport mutation (selectEngine can replace the
   * active Host implementation), so it must share the same serial tail as
   * playback intents.  Without this boundary a delayed probe can switch the
   * router after a newer session has already started speaking.
   */
  async probeAvailability(): Promise<boolean> {
    let available = false;
    await this.enqueue(async (): Promise<void> => {
      available = await this.probeAvailabilityInternal();
    });
    return available;
  }

  /** Configuration inspection shares transport ownership, but its failures
   * belong to configuration facts, never to the formal book playback state. */
  async probeConfigurationAvailability(isAdmitted: () => boolean): Promise<boolean> {
    let available = false;
    await this.enqueue(async (): Promise<void> => {
      if (isAdmitted()) available = await this.probeAvailabilityInternal(false, isAdmitted);
    });
    return available;
  }

  private async probeAvailabilityInternal(publishPlaybackState: boolean = true,
    isAdmitted: () => boolean = (): boolean => true): Promise<boolean> {
    return probeTtsAvailability(this.auditionPort(), publishPlaybackState, isAdmitted);
  }

  start(input: ReaderTtsStartInput, desiredPlaying: boolean = true,
    capsuleTiming?: ReaderTtsCapsuleTiming): Promise<void> {
    assertTtsStartInput(input);
    const traceOperationId = ReaderStartupTrace.currentTts()?.beginTtsOperation(capsuleTiming);
    this.lastTraceOperationId = traceOperationId;
    this.voidLogged(this.stopAudition(), 'audition.formal-start');
    this.desiredPlaying = desiredPlaying;
    const chapterKey = this.chapterKey(input.chapter);
    const rate = input.rate ?? 1;
    this.utterances.clear();
    this.resolveStartWaiters(false);
    this.transport = {
      ...this.transport,
      sessionGeneration: nextTtsGeneration(this.transport.sessionGeneration),
      utteranceGeneration: nextTtsGeneration(this.transport.utteranceGeneration),
      currentRequestId: undefined,
      interruption: undefined,
    };
    this.startConfirmedRequestId = undefined;
    this.coreSnapshot = undefined;
    this.setState({
      status: 'preparing',
      sessionGeneration: this.transport.sessionGeneration,
      utteranceGeneration: this.transport.utteranceGeneration,
      contentVersion: input.contentVersion,
      chapterKey,
      chapterIndex: input.chapter.chapterIndex,
      totalSlices: 0,
      rate,
      consecutiveFailures: 0,
      timerDeadlineMs: this.transport.timerDeadlineMs,
      audioStarted: false,
      errorMessage: undefined,
    });
    this.configureTimer(input.timerDurationMs);
    const identity = this.sessionIdentity(input.contentVersion, chapterKey);
    const prior = this.active;
    const hostStopTask = prior === undefined ? undefined : this.stopHostTransportImmediately();
    this.latestCompletedProgress = undefined;
    this.active = { identity, traceOperationId, input: { ...input, rate } };
    return this.enqueue(async (): Promise<void> => this.prepareNewSession(identity, prior, hostStopTask));
  }

  /**
   * Resolves once the current session either received its first real onStart
   * callback (true) or terminated without one (false). Call right after
   * start(); the control panel may only hide on `true`.
   */
  whenStarted(): Promise<boolean> {
    if (this.state.audioStarted === true) return Promise.resolve(true);
    if (this.active === undefined) return Promise.resolve(this.state.status === 'playing');
    const generation = this.transport.sessionGeneration;
    return new Promise<boolean>((resolve: (started: boolean) => void): void => {
      this.startWaiters.push({ generation, resolve });
    });
  }

  /** Synchronous launch intent; preparation reads it again before any native speech.
   * Ready/playing callers still use resume()/pause() for the transport transaction. */
  setDesiredPlaying(value: boolean): void {
    this.desiredPlaying = value;
  }

  pause(): Promise<void> {
    return this.pauseForReason('user');
  }

  pauseForBackground(): Promise<void> {
    return this.pauseForReason('routeBackground');
  }

  private pauseForReason(reason: ReaderTtsPauseReason): Promise<void> {
    this.desiredPlaying = false;
    const stop = this.nativeStopReceipt;
    if (reason === 'user' && this.state.status === 'stopping' &&
      stop !== undefined && stop.sessionGeneration === this.transport.sessionGeneration) {
      return stop.result.then((error: Error | undefined): void => {
        if (error !== undefined) throw error;
      });
    }
    const active = this.active;
    if (active === undefined) return Promise.resolve();
    const previous = this.userPauseAttempt;
    const sameUserPause = reason === 'user' && this.state.status === 'paused' && previous !== undefined &&
      previous.sessionGeneration === active.identity.sessionGeneration && previous.controlGeneration === this.controlGeneration &&
      this.isSessionCurrent(active.identity);
    const pending = sameUserPause ? previous?.task : undefined;
    if (pending !== undefined) return pending;
    if (!sameUserPause && !this.canPause()) return Promise.resolve();
    this.userPauseAttempt = undefined;
    const systemPause = reason === 'systemInterruption' || reason === 'deviceChange';
    const index = this.state.sliceIndex;
    const controlGeneration = this.retireControlIntent(reason === 'user' ? undefined : reason);
    const utteranceGeneration = this.transport.utteranceGeneration;
    const positionGeneration = this.state.positionGeneration;
    const ownsPause = (): boolean => this.isSessionCurrent(active.identity) &&
      this.controlGeneration === controlGeneration &&
      this.transport.utteranceGeneration === utteranceGeneration &&
      this.state.positionGeneration === positionGeneration;
    const currentPause = (): boolean => ownsPause() && !this.desiredPlaying;
    this.setState({
      ...this.state,
      status: reason === 'user' ? 'paused' : 'interrupted',
      requestId: undefined,
      pauseReason: reason,
    });
    const hostStopTask = this.stopHostTransportImmediately();
    const transaction = this.enqueue(async (): Promise<void> => {
      let pauseFailed = false;
      try {
        const hostStopError = await hostStopTask;
        if (hostStopError !== undefined) throw hostStopError;
        if (this.isSessionCurrent(active.identity) && (!systemPause || active.plan !== undefined)) {
          const target = index ?? this.coreSnapshot?.currentSliceIndex;
          if (target === undefined || active.plan === undefined) return;
          const snapshot = await this.prepareIntentQueue(active, target, true, ownsPause);
          if (snapshot !== undefined && currentPause()) this.applyCoreSnapshot(snapshot, undefined, reason);
        }
      } catch (error) {
        pauseFailed = true;
        if (currentPause()) this.host.publishPlaybackState('error');
        throw error;
      } finally {
        // The serialized owner releases platform leases even if pause cannot be acknowledged.
        await this.host.deactivateAudioSession(!pauseFailed && currentPause() ? 'pause' : undefined);
        this.transport = { ...this.transport, audioSession: 'inactive', focus: systemPause ? 'interrupted' : 'none' };
      }
    });
    if (reason !== 'user') return transaction;
    const attempt: ReaderTtsUserPauseAttempt = { sessionGeneration: active.identity.sessionGeneration, controlGeneration };
    const completion = transaction.then((): void => {
      if (this.userPauseAttempt === attempt) this.userPauseAttempt = undefined;
    }, (error: Error): never => {
      if (this.userPauseAttempt === attempt) {
        // A failed local pause still projects paused. Allow only the same
        // admitted user intent to retry the underlying transport and queue.
        if (currentPause()) attempt.task = undefined;
        else this.userPauseAttempt = undefined;
      }
      throw error;
    });
    attempt.task = completion;
    this.userPauseAttempt = attempt;
    return completion;
  }

  resume(): Promise<void> {
    this.voidLogged(this.stopAudition(), 'audition.formal-resume');
    this.desiredPlaying = true;
    const active = this.resumableSession();
    if (active === undefined) return Promise.resolve();
    this.setState({ ...this.state, status: 'preparing', pauseReason: undefined, requestId: undefined });
    const identity = active.identity;
    const controlGeneration = this.controlGeneration;
    return this.enqueue(async (): Promise<void> => {
      if (!this.isSessionCurrent(identity)) return;
      if (this.waitForLaunchMotion !== undefined) {
        await this.waitForLaunchMotion();
        if (!this.isSessionCurrent(identity) || this.controlGeneration !== controlGeneration) return;
      }
      const snapshot = await this.gateway.resume(active.input.chapter);
      this.rememberCoreSnapshot(active, snapshot);
      if (!this.isSessionCurrent(identity) || this.controlGeneration !== controlGeneration) return;
      this.applyCoreSnapshot(snapshot);
      const index = this.requireSnapshotIndex(snapshot, 'tts.queue.resume');
      await this.speakSlice(active, index, 'preparing');
    });
  }

  private resumableSession(): ActiveSession | undefined {
    const active = this.active;
    return (this.state.status === 'paused' || this.state.status === 'interrupted') &&
      active?.plan !== undefined && this.state.sliceIndex !== undefined ? active : undefined;
  }

  next(): Promise<void> {
    return executeTtsSkipToAdjacent(this.navigationPort(), 'next');
  }

  previous(): Promise<void> {
    return executeTtsSkipToAdjacent(this.navigationPort(), 'previous');
  }

  seek(sliceIndex: number): Promise<void> {
    return executeTtsSeek(this.navigationPort(), sliceIndex);
  }

  setRate(rate: number): Promise<void> {
    return this.preferences.setRate(this.preferencePort(), rate);
  }

  setTimer(durationMs: number | undefined): void {
    this.configureTimer(durationMs);
  }

  setAllowMixing(allowMixing: boolean): Promise<boolean> {
    return this.preferences.setAllowMixing(this.preferencePort(), allowMixing);
  }

  setFailurePolicy(failurePolicy: 'skip' | 'stop'): void {
    if (this.active !== undefined) this.active.input = { ...this.active.input, failurePolicy };
  }

  setPauseOnInterruption(pauseOnInterruption: boolean): void {
    if (this.active !== undefined) this.active.input = { ...this.active.input, pauseOnInterruption };
  }

  setBackgroundPlayback(backgroundPlayback: boolean): void {
    if (this.active !== undefined) this.active.input = { ...this.active.input, backgroundPlayback };
    this.host.setBackgroundPlaybackEnabled?.(backgroundPlayback);
  }

  /** Saved metadata can arrive after first play. Reconcile its desired voice
   * at the next speech boundary without stealing an accepted seek or pause. */
  setVoiceForNextSpeech(language: string, person: number, isAdmitted: () => boolean = (): boolean => true): void {
    this.preferences.setVoiceForNextSpeech(this.preferencePort(), language, person, isAdmitted);
  }

  refreshMediaMetadata(): void {
    const metadata = this.active === undefined
      ? DEFAULT_TTS_MEDIA_METADATA
      : resolveTtsMediaMetadata(this.active.input, this.hideMediaTitle?.() === true);
    this.host.updateMediaMetadata?.(metadata);
  }

  private resetMediaMetadata(): void {
    this.host.updateMediaMetadata?.(DEFAULT_TTS_MEDIA_METADATA);
  }

  setVoice(language: string, person: number): Promise<boolean> {
    return this.preferences.setVoice(this.preferencePort(), language, person);
  }

  stop(reason: 'user' | 'timer' | 'lifecycle' | 'contentChanged' | 'screenOff' |
    'systemInterruption' = 'user'): Promise<void> {
    if (this.lastTraceOperationId !== undefined) {
      ReaderStartupTrace.currentTts()?.markTts('tts.stop-intent', this.lastTraceOperationId);
    }
    this.voidLogged(this.stopAudition(), 'audition.stop');
    if (reason !== 'lifecycle') this.latestCompletedProgress = undefined;
    const active = this.active;
    this.clearTimer();
    this.clearStartWatchdog();
    this.awaitingStartToken = undefined;
    this.transport = {
      ...this.transport,
      sessionGeneration: nextTtsGeneration(this.transport.sessionGeneration),
      utteranceGeneration: nextTtsGeneration(this.transport.utteranceGeneration),
      currentRequestId: undefined,
    };
    this.startConfirmedRequestId = undefined;
    this.resolveStartWaiters(false);
    this.setState({
      ...this.state,
      status: 'stopping',
      sessionGeneration: this.transport.sessionGeneration,
      utteranceGeneration: this.transport.utteranceGeneration,
      requestId: undefined,
      timerDeadlineMs: undefined,
      stopReason: reason,
    });
    this.active = undefined;
    this.utterances.clear();
    const hostStopTask = this.stopHostTransportImmediately();
    const receipt: ReaderTtsNativeStopReceipt = { sessionGeneration: this.transport.sessionGeneration, result: hostStopTask };
    this.nativeStopReceipt = receipt;
    this.resetMediaMetadata();
    this.host.publishPlaybackState('stopped');
    return this.enqueue(async (): Promise<void> => {
      const hostStopError = await hostStopTask;
      await this.progressCommitTail;
      if (active !== undefined && active.plan !== undefined) {
        try {
          await this.gateway.stop(active.input.chapter);
        } catch (_) {
          // Core may already be stopped/completed; Host cleanup still wins.
        }
      }
      await this.host.deactivateAudioSession();
      this.transport = { ...this.transport, audioSession: 'inactive', focus: 'none' };
      if (this.state.status === 'stopping') {
        this.coreSnapshot = undefined;
        this.setState({
          ...this.state,
          status: 'idle',
          chapterKey: undefined,
          chapterIndex: undefined,
          sliceIndex: undefined,
          totalSlices: 0,
          charStart: undefined,
          charEnd: undefined,
          requestId: undefined,
          pauseReason: undefined,
          errorMessage: undefined,
          audioStarted: false,
        });
      }
      if (hostStopError !== undefined) throw hostStopError;
    }).finally((): void => {
      if (this.nativeStopReceipt === receipt) this.nativeStopReceipt = undefined;
    });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.resolveStartWaiters(false);
    try {
      await this.stop('lifecycle');
    } finally {
      this.host.clearEventListener(this.ownerToken);
      if (this.lastTraceOperationId !== undefined) {
        ReaderStartupTrace.currentTts()?.markTts('tts.owner-release', this.lastTraceOperationId, 'ready');
      }
    }
  }

  async whenSettled(): Promise<void> {
    await this.operationTail;
    await this.progressCommitTail;
  }

  private async prepareNewSession(
    identity: ReaderTtsSessionIdentity,
    prior: ActiveSession | undefined,
    hostStopTask: Promise<Error | undefined> | undefined,
  ): Promise<void> {
    try {
      // A replacement session must not overtake an older completed slice's
      // durable position, even when the next audio request is already ready.
      await this.progressCommitTail;
      if (prior !== undefined) {
        if (hostStopTask === undefined) throw new Error('Reader TTS prior session has no Host stop task');
        const hostStopError = await hostStopTask;
        if (hostStopError !== undefined) throw hostStopError;
        if (prior.plan !== undefined) {
          try {
            await this.gateway.stop(prior.input.chapter);
          } catch (_) {
            // A completed/stopped prior queue is already safe.
          }
        }
        await this.host.deactivateAudioSession();
      }
      if (!this.isSessionCurrent(identity)) return;
      const active = this.active;
      if (active === undefined || !this.isSessionCurrent(identity)) return;
      if (this.waitForLaunchMotion !== undefined) {
        await this.waitForLaunchMotion();
        if (!this.isSessionCurrent(identity)) return;
      }
      active.config = await this.gateway.getConfig();
      if (!this.isSessionCurrent(identity)) return;
      await this.host.selectEngine(active.config?.engine);
      if (!this.isSessionCurrent(identity)) return;
      this.transport = {
        ...this.transport,
        engine: active.config?.engine?.startsWith('http-tts:') ? 'http' : 'system',
      };
      const probe = await this.host.probe(active.input.language ?? 'zh-CN', active.input.person ?? 0);
      if (!this.isSessionCurrent(identity)) return;
      if (!probe.available) {
        this.abandonSessionTo('unavailable', 'engineUnavailable', probe.reason ?? '当前朗读引擎不可用');
        return;
      }
      if (this.state.stopReason !== undefined || this.state.errorMessage !== undefined) {
        this.setState({ ...this.state, stopReason: undefined, errorMessage: undefined });
      }
      const trace = active.traceOperationId === undefined ? undefined : ReaderStartupTrace.currentTts();
      trace?.markTtsCapsule('tts.core-slice.enter', active.traceOperationId);
      const slice = this.gateway.slice(active.input.chapter, active.input.content, 'paragraph-then-sentence');
      trace?.markTtsCapsule('tts.core-slice.return', active.traceOperationId);
      active.plan = await slice;
      trace?.markTtsCapsule('tts.core-slice.ready', active.traceOperationId);
      if (!this.isSessionCurrent(identity)) return;
      const startIndex = firstTtsSliceIndex(active.plan, active.input.scalarPosition);
      trace?.markTtsCapsule('tts.core-play.enter', active.traceOperationId);
      const play = this.gateway.play(active.plan, startIndex);
      trace?.markTtsCapsule('tts.core-play.return', active.traceOperationId);
      const snapshot = await play;
      trace?.markTtsCapsule('tts.core-play.ready', active.traceOperationId);
      if (!this.isSessionCurrent(identity)) return;
      const ratedSnapshot = await this.gateway.setRate(
        active.input.chapter,
        readerTtsCoreRateForMultiplier(active.input.rate ?? 1),
      );
      if (!this.isSessionCurrent(identity)) return;
      this.applyCoreSnapshot(ratedSnapshot);
      this.refreshMediaMetadata();
      const index = this.requireSnapshotIndex(snapshot, 'tts.queue.play');
      await this.speakSlice(active, index, 'preparing');
    } catch (error) {
      await this.rollbackFailedStart(identity, error);
    }
  }

  /**
   * Transactional start rollback: any RPC, audio-session, or Host failure
   * releases the transport and lands in a retryable `error` state instead of
   * wedging in `preparing`.
   */
  private async rollbackFailedStart(identity: ReaderTtsSessionIdentity, error: unknown): Promise<void> {
    const detail = errorMessageOf(error);
    logTtsCoordinatorEvent('start.failed', detail);
    if (!this.isSessionCurrent(identity)) return;
    await this.terminateToError(`朗读启动失败：${detail}`, 'startFailed');
  }

  /** Releases every transport resource and lands in a retryable `error`. */
  private async terminateToError(message: string, stopReason: ReaderTtsStopReason): Promise<void> {
    this.clearTimer();
    this.clearStartWatchdog();
    this.awaitingStartToken = undefined;
    const active = this.active;
    if (active?.traceOperationId !== undefined) {
      ReaderStartupTrace.currentTts()?.markTts('tts.session-failure', active.traceOperationId, 'failed');
    }
    this.active = undefined;
    this.utterances.clear();
    this.startConfirmedRequestId = undefined;
    this.transport = {
      ...this.transport,
      currentRequestId: undefined,
      audioSession: 'inactive',
      focus: 'none',
    };
    this.resetMediaMetadata();
    this.host.publishPlaybackState('error');
    this.setState({
      ...this.state,
      status: 'error',
      chapterKey: undefined,
      chapterIndex: undefined,
      sliceIndex: undefined,
      totalSlices: 0,
      charStart: undefined,
      charEnd: undefined,
      requestId: undefined,
      pauseReason: undefined,
      timerDeadlineMs: undefined,
      audioStarted: false,
      stopReason,
      errorMessage: message,
    });
    try {
      await this.host.stop();
    } catch (error) {
      logTtsCoordinatorEvent('error-stop.host', errorMessageOf(error));
    }
    if (active !== undefined) {
      try {
        await this.gateway.stop(active.input.chapter);
      } catch (error) {
        logTtsCoordinatorEvent('error-stop.queue', errorMessageOf(error));
      }
    }
    try {
      await this.host.deactivateAudioSession();
    } catch (error) {
      logTtsCoordinatorEvent('error-stop.audio', errorMessageOf(error));
    }
    // Waiters unblock only after the transport is fully released, so a
    // `whenStarted(false)` consumer observes the settled error state.
    this.resolveStartWaiters(false);
  }

  /** Leaves the current session without a retryable error (capability gate). */
  private abandonSessionTo(
    status: 'unavailable',
    stopReason: ReaderTtsStopReason,
    message: string,
  ): void {
    this.clearTimer();
    this.clearStartWatchdog();
    this.awaitingStartToken = undefined;
    this.active = undefined;
    this.utterances.clear();
    this.startConfirmedRequestId = undefined;
    this.transport = {
      ...this.transport,
      currentRequestId: undefined,
      audioSession: 'inactive',
      focus: 'none',
    };
    this.resetMediaMetadata();
    this.host.publishPlaybackState('error');
    this.setState({
      ...this.state,
      status,
      chapterKey: undefined,
      chapterIndex: undefined,
      sliceIndex: undefined,
      totalSlices: 0,
      charStart: undefined,
      charEnd: undefined,
      requestId: undefined,
      pauseReason: undefined,
      timerDeadlineMs: undefined,
      audioStarted: false,
      stopReason,
      errorMessage: message,
    });
    this.resolveStartWaiters(false);
  }

  private async parkPreparedSession(active: ActiveSession): Promise<boolean> {
    if (!this.isSessionCurrent(active.identity)) return true;
    if (this.desiredPlaying) return false;
    this.invalidateUtterance();
    const paused = await this.gateway.pause(active.input.chapter);
    if (!this.isSessionCurrent(active.identity)) return true;
    this.applyCoreSnapshot(paused, undefined, 'user');
    await this.host.deactivateAudioSession('pause');
    if (!this.isSessionCurrent(active.identity)) return true;
    this.transport = { ...this.transport, audioSession: 'inactive', focus: 'none' };
    if (!this.desiredPlaying) return true;
    // A second click while the pause acknowledgement was in flight is newer.
    const resumed = await this.gateway.resume(active.input.chapter);
    if (!this.isSessionCurrent(active.identity)) return true;
    this.applyCoreSnapshot(resumed);
    return false;
  }

  private async speakSlice(active: ActiveSession, index: number, status: 'preparing',
    voice?: { language: string; person: number }): Promise<boolean> {
    if (await this.parkPreparedSession(active)) return false;
    const plan = active.plan;
    if (plan === undefined) throw new Error('Reader TTS has no active slice plan');
    const slice = plan.slices[index];
    if (slice === undefined) throw new Error('Reader TTS Core cursor is outside the slice plan');
    if (!this.isSessionCurrent(active.identity)) return false;
    const utteranceGeneration = nextTtsGeneration(this.transport.utteranceGeneration);
    const requestId = `${this.ownerToken}-tts-s${this.transport.sessionGeneration}-u${utteranceGeneration}` +
      `-c${active.input.chapter.chapterIndex}-i${slice.index}`;
    this.transport = {
      ...this.transport,
      utteranceGeneration,
      currentRequestId: requestId,
      interruption: undefined,
    };
    this.setState({
      ...this.state,
      status,
      utteranceGeneration,
      sliceIndex: slice.index,
      totalSlices: plan.slices.length,
      charStart: slice.charStart,
      charEnd: slice.charEnd,
      requestId,
      pauseReason: undefined,
      stopReason: undefined,
      errorMessage: undefined,
    });
    this.host.publishPlaybackState('preparing');
    const token = this.utteranceToken(active.identity, active.input.chapter, slice.index, requestId);
    this.utterances.set(token.requestId, {
      identity: active.identity,
      positionGeneration: this.state.positionGeneration ?? 0,
      controlGeneration: this.controlGeneration,
      utteranceGeneration: token.utteranceGeneration,
      requestId: token.requestId,
      chapter: active.input.chapter,
      sliceIndex: token.sliceIndex,
      charEnd: slice.charEnd,
      failurePolicy: active.input.failurePolicy ?? 'stop',
    });
    const trace = active.traceOperationId === undefined ? undefined : ReaderStartupTrace.currentTts();
    try {
      this.host.setBackgroundPlaybackEnabled?.(active.input.backgroundPlayback ?? true);
      trace?.markTtsCapsule('tts.host-audio.enter', active.traceOperationId);
      let activation: Promise<void>;
      try {
        activation = this.host.activateAudioSession(active.input.allowMixing ?? false);
      } finally {
        trace?.markTtsCapsule('tts.host-audio.return', active.traceOperationId);
      }
      await activation;
      trace?.markTtsCapsule('tts.host-audio.ready', active.traceOperationId);
    } catch (error) {
      if (voice !== undefined) {
        this.utterances.remove(token.requestId);
        throw new Error(`音频会话启动失败：${errorMessageOf(error)}`);
      }
      await this.handleSessionUtteranceFailure(active, token,
        `音频会话启动失败：${errorMessageOf(error)}`);
      return false;
    }
    this.transport = { ...this.transport, audioSession: 'active', focus: 'held' };
    if (!this.isUtteranceCurrent(token)) return false;
    if (!this.desiredPlaying) {
      if (!await this.parkPreparedSession(active) && this.isSessionCurrent(active.identity)) {
        return this.speakSlice(active, index, status, voice);
      }
      return false;
    }
    try {
      await this.host.speak({
        requestId: token.requestId,
        traceOperationId: active.traceOperationId,
        traceNativeSpeak: trace?.observingTtsCapsule(active.traceOperationId) === true ?
          (point: ReaderTtsNativeSpeakPoint): void => trace.markTtsCapsule(`tts.system-speak.${point}`, active.traceOperationId) : undefined,
        text: slice.text,
        rate: active.input.rate ?? 1,
        pitch: active.input.pitch ?? 1,
        language: voice?.language ?? active.input.language ?? 'zh-CN',
        person: voice?.person ?? active.input.person ?? 0,
        exactVoice: voice === undefined ? undefined : true,
        engine: active.config?.engine,
      });
    } catch (error) {
      if (voice !== undefined) {
        this.utterances.remove(token.requestId);
        throw error;
      }
      await this.handleSessionUtteranceFailure(active, token, errorMessageOf(error));
      return false;
    }
    if (!this.isUtteranceCurrent(token)) return false;
    this.awaitingStartToken = token;
    this.armStartWatchdog(token);
    return true;
  }

  /**
   * Before the first real onStart of a session, any speak-path failure is a
   * start-transaction failure and lands in retryable `error`. Afterwards the
   * Core failure policy governs (skip retries the next slice, stop ends it).
   */
  private async handleSessionUtteranceFailure(
    active: ActiveSession,
    token: ReaderTtsUtteranceToken,
    message: string,
  ): Promise<void> {
    if (!this.isUtteranceCurrent(token)) return;
    if (!this.state.audioStarted) {
      await this.terminateToError(message.length > 0 ? message : '朗读启动失败', 'startFailed');
      return;
    }
    await this.handleUtteranceFailure(active, token, message);
  }

  private armStartWatchdog(token: ReaderTtsUtteranceToken): void {
    this.clearStartWatchdog();
    this.startWatchdogHandle = setTimeout((): void => {
      this.startWatchdogHandle = -1;
      if (this.disposed) return;
      if (this.awaitingStartToken !== token || !this.isUtteranceCurrent(token)) return;
      void this.enqueue((): Promise<void> => this.onStartCallbackTimeout(token));
    }, this.startCallbackTimeoutMs);
  }

  private clearStartWatchdog(): void {
    if (this.startWatchdogHandle >= 0) {
      clearTimeout(this.startWatchdogHandle);
      this.startWatchdogHandle = -1;
    }
  }

  /** speak() was accepted but the engine never called onStart: hard error. */
  private async onStartCallbackTimeout(token: ReaderTtsUtteranceToken): Promise<void> {
    if (this.awaitingStartToken !== token) return;
    logTtsCoordinatorEvent('startCallbackTimeout', `requestId=${token.requestId}`);
    this.awaitingStartToken = undefined;
    const correlated = this.utterances.get(token.requestId);
    const active = this.active;
    if (correlated !== undefined) {
      this.utterances.remove(token.requestId);
      try {
        const result = await reportCorrelatedTtsCallback(this.gateway, correlated, token.requestId, 'error', 'failed');
        if (active !== undefined && result.callbackDisposition === 'applied') this.rememberCoreSnapshot(active, result.snapshot);
      } catch (error) {
        logTtsCoordinatorEvent('startCallbackTimeout.report', errorMessageOf(error));
      }
    }
    if (!this.isUtteranceCurrent(token)) return;
    await this.terminateToError('语音引擎未在规定时间内开始播放', 'startTimeout');
  }

  private async handleUtteranceFailure(
    active: ActiveSession,
    token: ReaderTtsUtteranceToken,
    message: string,
  ): Promise<void> {
    await handleTtsUtteranceFailureCallback(this.hostEventPort(), active, token, message);
  }

  private async advanceOrComplete(active: ActiveSession, snapshot: ReaderTtsQueueSnapshot,
    continuationCurrent: () => boolean): Promise<void> {
    await executeTtsAdvanceOrComplete(this.navigationPort(), active, snapshot, continuationCurrent);
  }

  private async stopAfterCoreFailure(
    snapshot: ReaderTtsQueueSnapshot,
    message: string,
  ): Promise<void> {
    await executeTtsStopAfterCoreFailure(this.navigationPort(), snapshot, message);
  }

  private requireSnapshotIndex(snapshot: ReaderTtsQueueSnapshot, command: string): number {
    if (snapshot.currentSliceIndex === undefined) {
      throw new Error(`${command} returned no current slice`);
    }
    return snapshot.currentSliceIndex;
  }

  /** Core ACKs are facts even when a later control owns publication. */
  private rememberCoreSnapshot(active: ActiveSession, snapshot: ReaderTtsQueueSnapshot): void {
    if (this.active === active && this.isSessionCurrent(active.identity) &&
      this.chapterKey(snapshot.chapter) === active.identity.chapterKey) this.coreSnapshot = snapshot;
  }

  /** Position controls can arrive while a prior callback drains/stops Core.
   * Restart only a terminal queue; otherwise use Core's normal seek transition.
   * A new play resets Core callback IDs, so retired Host correlations must not
   * be submitted against that new queue. Already accepted heard commits stay. */
  private async prepareIntentQueue(active: ActiveSession, index: number, paused: boolean,
    current: () => boolean, forceSeek: boolean = false): Promise<ReaderTtsQueueSnapshot | undefined> {
    if (!current()) return undefined;
    const plan = active.plan;
    let snapshot = this.coreSnapshot;
    if (plan === undefined || snapshot === undefined || plan.slices[index] === undefined ||
      this.chapterKey(snapshot.chapter) !== active.identity.chapterKey ||
      this.chapterKey(plan.chapter) !== active.identity.chapterKey) {
      throw new Error('Reader TTS control has no admitted target slice');
    }
    if (snapshot.state === 'completed' || snapshot.state === 'stopped') {
      this.utterances.clear();
      snapshot = await this.gateway.play(plan, index);
      this.rememberCoreSnapshot(active, snapshot);
      if (!current()) return undefined;
      snapshot = await this.gateway.setRate(active.input.chapter, readerTtsCoreRateForMultiplier(active.input.rate ?? 1));
      this.rememberCoreSnapshot(active, snapshot);
    } else if (forceSeek || snapshot.currentSliceIndex !== index) {
      snapshot = await this.gateway.seek(active.input.chapter, index);
      this.rememberCoreSnapshot(active, snapshot);
    }
    if (!current()) return undefined;
    if (paused && snapshot.state === 'playing') {
      snapshot = await this.gateway.pause(active.input.chapter);
      this.rememberCoreSnapshot(active, snapshot);
    } else if (!paused && snapshot.state === 'paused') {
      snapshot = await this.gateway.resume(active.input.chapter);
      this.rememberCoreSnapshot(active, snapshot);
    }
    return current() ? snapshot : undefined;
  }

  private retireControlIntent(interruption?: 'systemInterruption' | 'routeBackground' | 'deviceChange'): number {
    this.controlGeneration = nextTtsGeneration(this.controlGeneration);
    this.invalidateUtterance(interruption);
    return this.controlGeneration;
  }

  private isCorrelatedSessionCurrent(correlated: CorrelatedUtterance): boolean {
    return this.active !== undefined && this.isSessionCurrent(correlated.identity);
  }

  private isUtteranceContinuationCurrent(correlated: CorrelatedUtterance): boolean {
    return this.controlGeneration === correlated.controlGeneration &&
      (this.state.positionGeneration ?? 0) === correlated.positionGeneration &&
      this.transport.utteranceGeneration === correlated.utteranceGeneration &&
      this.transport.currentRequestId === correlated.requestId;
  }

  private applyCoreSnapshot(
    snapshot: ReaderTtsQueueSnapshot,
    errorMessage?: string,
    pauseReason?: 'user' | 'systemInterruption' | 'routeBackground' | 'deviceChange',
    confirmedStart?: Pick<ReaderTtsState, 'status' | 'consecutiveFailures' | 'audioStarted'>,
  ): void {
    this.coreSnapshot = snapshot;
    const active = this.active;
    const currentSlice = active?.plan?.slices[snapshot.currentSliceIndex ?? -1];
    // Core snapshots may claim `playing` before the engine's real onStart
    // callback arrived; only a confirmed start may surface as `playing`.
    const startConfirmed = this.startConfirmedRequestId !== undefined &&
      this.startConfirmedRequestId === this.transport.currentRequestId;
    const currentRequestStillValid = snapshot.currentSliceIndex === this.state.sliceIndex &&
      snapshot.state === 'playing' && this.transport.currentRequestId === this.state.requestId;
    const status = resolveTtsSnapshotStatus(snapshot, startConfirmed, pauseReason, errorMessage);
    this.setState({
      ...this.state,
      status,
      chapterKey: this.chapterKey(snapshot.chapter),
      chapterIndex: snapshot.chapter.chapterIndex,
      sliceIndex: snapshot.currentSliceIndex,
      totalSlices: snapshot.totalSlices,
      charStart: currentSlice?.charStart,
      charEnd: currentSlice?.charEnd,
      requestId: currentRequestStillValid ? this.transport.currentRequestId : undefined,
      consecutiveFailures: snapshot.consecutiveFailures,
      pauseReason: snapshot.state === 'paused' ? pauseReason ?? this.state.pauseReason : undefined,
      errorMessage,
      ...confirmedStart,
    });
    const published = resolveTtsPublishedPlaybackState(snapshot, status, errorMessage);
    this.host.publishPlaybackState(published, this.state.rate);
  }

  /** Core has drained this chapter, but the UI lease must remain active until
   * its final progress is stored and the adjacent chapter is admitted. */
  private prepareChapterAdvance(snapshot: ReaderTtsQueueSnapshot): void {
    this.coreSnapshot = snapshot;
    this.setState({
      ...this.state,
      status: 'preparing',
      chapterKey: this.chapterKey(snapshot.chapter),
      chapterIndex: snapshot.chapter.chapterIndex,
      sliceIndex: undefined,
      charStart: undefined,
      charEnd: undefined,
      requestId: undefined,
      consecutiveFailures: snapshot.consecutiveFailures,
      pauseReason: undefined,
    });
    this.host.publishPlaybackState('preparing');
  }

  private queueProgressCommit(progress: ReaderTtsProgressCommit): void {
    this.latestCompletedProgress = { chapter: { ...progress.chapter }, charEnd: progress.charEnd };
    const commit = this.progressCommitTail.then((): Promise<void> => this.progressCommit(progress));
    // LRE logs its storage failure and leaves the prior durable position in
    // place. Keep the queue usable for later slices even if another caller's
    // progress callback rejects unexpectedly.
    this.progressCommitTail = commit.catch((error: Error): void => {
      logTtsCoordinatorEvent('progress.commit', errorMessageOf(error));
    });
  }

  private chapterKey(chapter: ReaderTtsChapterRef): string {
    return readerTtsChapterKey(chapter.sourceId, chapter.bookId, chapter.chapterIndex);
  }

  private canPause(): boolean {
    return this.state.status === 'playing' || this.state.status === 'preparing' ||
      this.state.status === 'resuming' || this.state.status === 'interrupted';
  }

  private invalidateUtterance(
    interruption?: 'systemInterruption' | 'routeBackground' | 'deviceChange',
  ): void {
    const currentRequestId = this.transport.currentRequestId;
    if (currentRequestId !== undefined) {
      // A stop/seek/rate/voice intent retires the current request even when
      // its Host callback never arrives.  Keep it in the same bounded late
      // callback window so repeated interruptions cannot grow the map.
      this.utterances.retain(currentRequestId);
    }
    if (currentRequestId === undefined && interruption === undefined) return;
    this.clearStartWatchdog();
    this.awaitingStartToken = undefined;
    this.transport = {
      ...this.transport,
      utteranceGeneration: nextTtsGeneration(this.transport.utteranceGeneration),
      currentRequestId: undefined,
      interruption,
    };
  }

  private sessionIdentity(
    contentVersion: ReaderTtsContentVersion,
    chapterKey: string,
  ): ReaderTtsSessionIdentity {
    return {
      sessionGeneration: this.transport.sessionGeneration,
      contentVersion,
      chapterKey,
    };
  }

  private utteranceToken(
    identity: ReaderTtsSessionIdentity,
    chapter: ReaderTtsChapterRef,
    sliceIndex: number,
    requestId: string,
  ): ReaderTtsUtteranceToken {
    return {
      ...identity,
      utteranceGeneration: this.transport.utteranceGeneration,
      requestId,
      chapterIndex: chapter.chapterIndex,
      sliceIndex,
    };
  }

  private isSessionCurrent(identity: ReaderTtsSessionIdentity): boolean {
    return this.transport.sessionGeneration === identity.sessionGeneration &&
      this.state.contentVersion === identity.contentVersion &&
      this.state.chapterKey === identity.chapterKey;
  }

  private isUtteranceCurrent(token: ReaderTtsUtteranceToken): boolean {
    return this.isSessionCurrent(token) &&
      this.transport.utteranceGeneration === token.utteranceGeneration &&
      this.transport.currentRequestId === token.requestId &&
      this.state.chapterIndex === token.chapterIndex &&
      this.state.sliceIndex === token.sliceIndex;
  }

  private configureTimer(durationMs: number | undefined): void {
    this.clearTimer();
    if (durationMs === undefined) {
      if (this.state.timerDeadlineMs !== undefined) {
        this.setState({ ...this.state, timerDeadlineMs: undefined });
      }
      return;
    }
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
      throw new Error('Reader TTS timer duration must be a positive safe integer');
    }
    const deadline = Date.now() + durationMs;
    if (!Number.isSafeInteger(deadline)) throw new Error('Reader TTS timer deadline exceeds the safe integer range');
    this.transport = { ...this.transport, timerDeadlineMs: deadline };
    this.setState({ ...this.state, timerDeadlineMs: deadline });
    const generation = this.timerGeneration;
    this.timerHandle = setTimeout((): void => {
      this.timerHandle = -1;
      if (generation !== this.timerGeneration || this.disposed) return;
      void this.stop('timer');
    }, durationMs);
  }

  private clearTimer(): void {
    if (this.timerHandle >= 0) {
      clearTimeout(this.timerHandle);
      this.timerHandle = -1;
    }
    this.timerGeneration += 1;
    if (this.timerGeneration >= Number.MAX_SAFE_INTEGER) this.timerGeneration = 1;
    this.transport = { ...this.transport, timerDeadlineMs: undefined };
  }

  private setState(state: ReaderTtsState): void {
    this.state = state;
    this.stateListener?.({ ...state });
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const task = this.operationTail.then(operation, operation);
    this.operationTail = task.catch((error: unknown): void => {
      // The tail only logs: every operation owns its own state transitions, so
      // a rejection here must never silently vanish nor fake a playing state.
      logTtsCoordinatorEvent('operation.rejected', errorMessageOf(error));
    });
    return task;
  }

  private voidLogged(promise: Promise<void>, stage: string): void {
    void promise.catch((error: unknown): void => {
      logTtsCoordinatorEvent(stage, errorMessageOf(error));
    });
  }

  private resolveStartWaiters(started: boolean): void {
    const waiters = this.startWaiters.splice(0, this.startWaiters.length);
    for (const waiter of waiters) {
      waiter.resolve(started);
    }
  }

  private stopHostTransportImmediately(): Promise<Error | undefined> {
    return this.host.stop().then(
      (): Error | undefined => undefined,
      (error: Error): Error => error,
    );
  }

}
