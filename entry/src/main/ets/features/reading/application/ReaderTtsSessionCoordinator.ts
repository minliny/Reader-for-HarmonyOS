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
  isReaderTtsSupportedPlaybackRate,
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
  TTS_RATE_MAX,
  TTS_RATE_MIN,
  createHostTtsTransportState,
  type ActiveSession,
  type CorrelatedUtterance,
  type HostTtsTransportState,
  type ReaderTtsAuditionCode,
  type ReaderTtsAuditionInput,
  type ReaderTtsAuditionOutcome,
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
  isValidTtsAuditionInput,
  logTtsCoordinatorEvent,
  nextTtsAuditionOperationId,
  nextTtsCoordinatorOwnerToken,
  nextTtsGeneration,
  reportCorrelatedTtsCallback,
  reportTtsAudition,
  traceTtsAudition,
  resolveTtsPublishedPlaybackState,
  resolveTtsSnapshotStatus,
} from './ReaderTtsSessionHelpers.ts';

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

function copyState(source: ReaderTtsState, change?: (next: ReaderTtsState) => void): ReaderTtsState {
  const next: ReaderTtsState = {
    status: source.status,
    sessionGeneration: source.sessionGeneration,
    utteranceGeneration: source.utteranceGeneration,
    positionGeneration: source.positionGeneration,
    contentVersion: source.contentVersion,
    chapterKey: source.chapterKey,
    chapterIndex: source.chapterIndex,
    sliceIndex: source.sliceIndex,
    totalSlices: source.totalSlices,
    charStart: source.charStart,
    charEnd: source.charEnd,
    requestId: source.requestId,
    rate: source.rate,
    consecutiveFailures: source.consecutiveFailures,
    timerDeadlineMs: source.timerDeadlineMs,
    pauseReason: source.pauseReason,
    stopReason: source.stopReason,
    errorMessage: source.errorMessage,
    audioStarted: source.audioStarted,
  };
  change?.(next);
  return next;
}

function copyStartInput(source: ReaderTtsStartInput, change?: (next: ReaderTtsStartInput) => void): ReaderTtsStartInput {
  const next: ReaderTtsStartInput = {
    chapter: source.chapter,
    content: source.content,
    contentVersion: source.contentVersion,
    scalarPosition: source.scalarPosition,
    rate: source.rate,
    pitch: source.pitch,
    language: source.language,
    person: source.person,
    pauseOnInterruption: source.pauseOnInterruption,
    allowMixing: source.allowMixing,
    backgroundPlayback: source.backgroundPlayback,
    failurePolicy: source.failurePolicy,
    timerDurationMs: source.timerDurationMs,
    bookTitle: source.bookTitle,
    bookAuthor: source.bookAuthor,
    coverUri: source.coverUri,
  };
  change?.(next);
  return next;
}

function copyTransport(source: HostTtsTransportState): HostTtsTransportState {
  return {
    engine: source.engine,
    audioSession: source.audioSession,
    focus: source.focus,
    sessionGeneration: source.sessionGeneration,
    utteranceGeneration: source.utteranceGeneration,
    currentRequestId: source.currentRequestId,
    interruption: source.interruption,
    timerDeadlineMs: source.timerDeadlineMs,
  };
}

function copyChapterRef(source: ReaderTtsChapterRef): ReaderTtsChapterRef {
  return {
    bodyVersion: source.bodyVersion,
    processingVersion: source.processingVersion,
    sourceId: source.sourceId,
    bookId: source.bookId,
    chapterIndex: source.chapterIndex,
    chapterTitle: source.chapterTitle,
    chapterUrl: source.chapterUrl,
  };
}

interface PendingVoiceChoice {
  active: ActiveSession;
  control: number;
  language: string;
  person: number;
  result: Promise<boolean>;
}

interface PendingMixingChoice {
  active: ActiveSession;
  value: boolean;
  result: Promise<boolean>;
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
  private readonly transport: HostTtsTransportState = createHostTtsTransportState();
  private coreSnapshot: ReaderTtsQueueSnapshot | undefined = undefined;
  private probedConfig: ReaderTtsConfig | undefined = undefined;
  private active: ActiveSession | undefined = undefined;
  private disposed: boolean = false;
  private desiredPlaying: boolean = true;
  private userPauseAttempt: ReaderTtsUserPauseAttempt | undefined = undefined;
  private nativeStopReceipt: ReaderTtsNativeStopReceipt | undefined = undefined;
  private controlGeneration: number = 0;
  private voicePreferenceGeneration: number = 0;
  private idleVoicePreparationGeneration: number = 0;
  private pendingVoicePreference: number | undefined = undefined;
  private mixingPreferenceGeneration: number = 0;
  private pendingMixingPreference: number | undefined = undefined;
  private mixingNeedsReconciliation: boolean = false;
  private pendingVoiceChoice: PendingVoiceChoice | undefined = undefined;
  private pendingMixingChoice: PendingMixingChoice | undefined = undefined;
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

  private routeHostEvent(event: ReaderTtsHostEvent): void {
    if (this.disposed) return;
    if (event.type === 'backgroundLeaseRevoked') {
      // Platform background eligibility is mandatory, independent from the
      // user's optional interruption preference. Router admits this event
      // only while the app is actually in background.
      this.voidLogged(this.stopAudition(), 'audition.background-lease-revoked');
      this.voidLogged(this.pauseForBackground(), 'background-lease-revoked');
      return;
    }
    const audition = this.audition;
    if (audition !== undefined && this.handleAuditionEvent(audition, event)) {
      return;
    }
    if (event.type === 'mediaControl') {
      if (event.action === 'play') this.resumeFromHost('mediaPlay');
      else if (event.action === 'pause') this.voidLogged(this.pause(), 'mediaControl.pause');
      else if (event.action === 'stop') this.voidLogged(this.stop('user'), 'mediaControl.stop');
      else if (event.action === 'next') this.voidLogged(this.next(), 'mediaControl.next');
      else this.voidLogged(this.previous(), 'mediaControl.previous');
      return;
    }
    if (event.type === 'mediaRate') {
      const active = this.active;
      if (active !== undefined && active.plan !== undefined && this.isSessionCurrent(active.identity) &&
        audition === undefined && isReaderTtsSupportedPlaybackRate(event.rate)) {
        const onMediaRate = this.onMediaRate;
        if (onMediaRate !== undefined) onMediaRate(event.rate);
        else this.voidLogged(this.setRate(event.rate), 'mediaControl.rate');
      }
      return;
    }
    if (event.type === 'interruption') {
      if (event.action === 'pause' || event.action === 'stop') {
        if (this.active?.input.pauseOnInterruption ?? true) {
          this.voidLogged(this.pauseForReason('systemInterruption'), 'interruption.pause');
        } else {
          this.voidLogged(this.stop('systemInterruption'), 'interruption.stop');
        }
      } else if (event.action === 'resume') {
        this.resumeFromHost('interruptionResume');
      }
      return;
    }
    if (event.type === 'deviceChange') {
      if (event.action === 'stop') {
        this.voidLogged(this.pauseForReason('deviceChange'), 'deviceChange.stop');
      }
      return;
    }
    this.voidLogged(this.enqueue(async (): Promise<void> => this.handleCorrelatedHostEvent(event)), `callback.${event.type}`);
  }

  auditionVoice(input: ReaderTtsAuditionInput): Promise<void> {
    if (this.disposed || !isValidTtsAuditionInput(input)) {
      return Promise.reject(new Error('试听参数无效'));
    }
    const previous = this.stopAudition();
    const pause = this.pause();
    let resolve: () => void = (): void => {};
    let reject: (error: Error) => void = (_error: Error): void => {};
    const completed = new Promise<void>((accept, fail): void => { resolve = accept; reject = fail; });
    // Core Speech Kit accepts alphanumeric request IDs. One process-wide
    // sequence identifies the native preview and its diagnostic receipt.
    const operationId = nextTtsAuditionOperationId();
    const session: ReaderTtsAuditionSession = {
      requestId: `ReaderTtsAudition${operationId}`,
      operationId,
      started: false,
      observe: input.observe,
      trace: input.trace,
      restoreEngine: this.active?.config?.engine ?? this.probedConfig?.engine,
      timer: -1,
      resolve,
      reject,
    };
    this.audition = session;
    traceTtsAudition(session, 'admitted');
    session.timer = globalThis.setTimeout((): void => {
      traceTtsAudition(session, 'timeout');
      this.voidLogged(this.finishAudition(session, { state: 'failed', code: 'timeout' },
        new Error('试听超时，请重试')), 'audition.timeout');
    }, 15000) as number;
    const current = (): boolean => this.audition === session && !this.disposed;
    const host = this.host;
    const prepare = this.enqueue(async (): Promise<void> => {
      let stage: ReaderTtsAuditionCode = 'book-pause';
      try {
        await previous;
        await pause;
        if (!current()) return;
        traceTtsAudition(session, 'book-paused');
        stage = 'engine-selection';
        const selected = await host.selectEngine(input.engine ?? session.restoreEngine);
        if (!current()) return;
        if (!selected) throw new Error('当前试听引擎不可用');
        traceTtsAudition(session, 'engine-selected');
        stage = 'voice-probe';
        const probe = await host.probe(input.language, input.person, true);
        if (!current()) return;
        if (!probe.available && probe.unavailableCode !== undefined) {
          this.voidLogged(this.finishAudition(session, { state: 'unavailable', code: probe.unavailableCode },
            new Error(probe.reason ?? '当前音色不可用')), 'audition.probe');
          return;
        }
        if (!probe.available) throw new Error(probe.reason ?? '当前音色不可用');
        traceTtsAudition(session, 'voice-probed');
        stage = 'audio-session';
        host.setBackgroundPlaybackEnabled?.(false);
        await host.activateAudioSession(false);
        if (!current()) return;
        traceTtsAudition(session, 'audio-activated');
        // Speaking is an owned transport operation. Its completion is delivered by
        // the existing Host listener; a missing acceptance ACK must not hold
        // the config lane and prevent cancellation/engine restoration.
        stage = 'native-speak';
        traceTtsAudition(session, 'speak-dispatched');
        void host.speak({
          requestId: session.requestId,
          exactVoice: true,
          text: '这是音色试听。愿你在阅读中，发现更广阔的世界。',
          language: input.language,
          person: input.person,
          rate: input.rate ?? 1,
          pitch: input.pitch ?? 1,
          engine: input.engine ?? session.restoreEngine,
        }).catch((error: Error): void => {
          this.voidLogged(this.finishAudition(session, { state: 'failed', code: 'native-speak' }, error), 'audition.speak');
        });
      } catch (error) {
        // Release after this operation returns; awaiting our own queued cleanup would deadlock.
        this.voidLogged(this.finishAudition(session, { state: 'failed', code: stage },
          new Error(errorMessageOf(error))), 'audition.prepare');
      }
    });
    void prepare.catch((error: Error): void => {
      this.voidLogged(this.finishAudition(session, { state: 'failed', code: 'book-pause' }, error), 'audition.prepare');
    });
    return completed;
  }

  stopAudition(): Promise<void> {
    const session = this.audition;
    if (session === undefined) return Promise.resolve();
    traceTtsAudition(session, 'owner-cancelled');
    return this.finishAudition(session);
  }

  getState(): ReaderTtsState {
    return copyState(this.state);
  }

  /** Only completed audio is eligible for exit progress, never a queued slice. */
  captureCompletedProgress(): ReaderTtsProgressCommit | undefined {
    const progress = this.latestCompletedProgress;
    if (progress === undefined) return undefined;
    return { chapter: copyChapterRef(progress.chapter), charEnd: progress.charEnd };
  }

  getTransportState(): HostTtsTransportState {
    return copyTransport(this.transport);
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

  private async probeAvailabilityInternal(publishPlaybackState: boolean = true, isAdmitted: () => boolean = (): boolean => true): Promise<boolean> {
    // Public stop/start intents update transport state synchronously before
    // entering the operation tail. Capture the generation here so a probe
    // that is already awaiting a platform call cannot publish idle/unavailable
    // state over that newer intent when its callback resumes.
    const probeGeneration = this.transport.sessionGeneration;
    const isProbeCurrent = (): boolean => !this.disposed && isAdmitted() &&
      this.transport.sessionGeneration === probeGeneration;
    const hadActiveSession = this.active !== undefined;
    if (publishPlaybackState && !hadActiveSession && isProbeCurrent()) {
      this.setState(copyState(this.state, (next: ReaderTtsState): void => {
        next.status = 'probing';
      }));
    }
    const host = this.host;
    try {
      const config = await this.gateway.getConfig();
      if (!isProbeCurrent()) return false;
      // A session may have been admitted while getConfig awaited. Do not
      // select another engine in that case: the session's prepare transaction
      // owns the router, and probing the already-selected Host is sufficient.
      if (this.active !== undefined) {
        const probe = await host.probe();
        if (!isProbeCurrent()) return false;
        return probe.available;
      }
      this.probedConfig = config;
      await host.selectEngine(config?.engine);
      if (!isProbeCurrent()) return false;
      // start() can be called while selectEngine is awaiting a platform
      // response. Its prepare transaction will select the correct engine;
      // avoid publishing the stale probe's engine classification.
      if (this.active !== undefined) {
        const probe = await host.probe();
        if (!isProbeCurrent()) return false;
        return probe.available;
      }
      this.transport.engine = config?.engine?.startsWith('http-tts:') ? 'http' : 'system';
      const probe = await host.probe();
      if (!isProbeCurrent()) return false;
      const state = this.state;
      if (!probe.available) {
        if (publishPlaybackState && this.active === undefined && isProbeCurrent()) {
          this.setState(copyState(state, (next: ReaderTtsState): void => {
            next.status = 'unavailable';
            next.stopReason = 'engineUnavailable';
            next.errorMessage = probe.reason ?? '当前朗读引擎不可用';
          }));
        }
        return false;
      }
      if (publishPlaybackState && this.active === undefined && isProbeCurrent()) {
        const wasEngineUnavailable = state.stopReason === 'engineUnavailable';
        this.setState(copyState(state, (next: ReaderTtsState): void => {
          next.status = 'idle';
          next.stopReason = wasEngineUnavailable ? undefined : state.stopReason;
          next.errorMessage = wasEngineUnavailable ? undefined : state.errorMessage;
        }));
      }
      return true;
    } catch (error) {
      const detail = errorMessageOf(error);
      logTtsCoordinatorEvent('probe', detail);
      if (!publishPlaybackState) throw error;
      if (this.active === undefined && isProbeCurrent()) {
        this.setState(copyState(this.state, (next: ReaderTtsState): void => {
          next.status = 'unavailable';
          next.stopReason = 'engineUnavailable';
          next.errorMessage = detail.length > 0 ? detail : '朗读可用性探测失败';
        }));
      }
      return false;
    }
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
    this.transport.sessionGeneration = nextTtsGeneration(this.transport.sessionGeneration);
    this.transport.utteranceGeneration = nextTtsGeneration(this.transport.utteranceGeneration);
    this.transport.currentRequestId = undefined;
    this.transport.interruption = undefined;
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
    const startInput = copyStartInput(input);
    startInput.rate = rate;
    this.active = { identity, traceOperationId, input: startInput };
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
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = reason === 'user' ? 'paused' : 'interrupted';
      next.requestId = undefined;
      next.pauseReason = reason;
    }));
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
        this.transport.audioSession = 'inactive';
        this.transport.focus = systemPause ? 'interrupted' : 'none';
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
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = 'preparing';
      next.pauseReason = undefined;
      next.requestId = undefined;
    }));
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
    return this.skipToAdjacent('next');
  }

  previous(): Promise<void> {
    return this.skipToAdjacent('previous');
  }

  seek(sliceIndex: number): Promise<void> {
    if (!Number.isSafeInteger(sliceIndex) || sliceIndex < 0) {
      return Promise.reject(new Error('Reader TTS seek requires a non-negative safe slice index'));
    }
    const active = this.active;
    if (active === undefined || active.plan === undefined) return Promise.resolve();
    const state = this.state;
    const wasPaused = state.status === 'paused' || state.status === 'interrupted';
    const controlGeneration = this.retireControlIntent();
    const positionGeneration = nextTtsGeneration(state.positionGeneration ?? 0);
    this.setState(copyState(state, (next: ReaderTtsState): void => {
      next.positionGeneration = positionGeneration;
      next.charStart = undefined;
      next.charEnd = undefined;
      next.requestId = undefined;
    }));
    const identity = active.identity;
    const hostStopTask = this.stopHostTransportImmediately();
    return this.enqueue(async (): Promise<void> => {
      const hostStopError = await hostStopTask;
      if (hostStopError !== undefined) throw hostStopError;
      if (!this.isSessionCurrent(identity)) return;
      const current = (): boolean => this.isSessionCurrent(identity) &&
        this.controlGeneration === controlGeneration &&
        this.state.positionGeneration === positionGeneration;
      const snapshot = await this.prepareIntentQueue(active, sliceIndex, wasPaused, current, true);
      if (snapshot === undefined || !current()) return;
      this.applyCoreSnapshot(snapshot);
      if (wasPaused || snapshot.state === 'paused') return;
      await this.speakSlice(active, this.requireSnapshotIndex(snapshot, 'tts.queue.seek'), 'preparing');
    });
  }

  setRate(rate: number): Promise<void> {
    const active = this.active;
    const state = this.state;
    const priorRate = state.rate;
    if (!Number.isFinite(rate) || rate < TTS_RATE_MIN || rate > TTS_RATE_MAX) {
      return Promise.reject(new Error('Reader TTS rate must be between 0.5 and 2.0'));
    }
    // Re-selecting the current rate must retain the in-flight utterance token.
    if (priorRate === rate) return Promise.resolve();
    if (active === undefined || active.plan === undefined || state.sliceIndex === undefined) {
      if (active !== undefined) active.input = copyStartInput(active.input, (next: ReaderTtsStartInput): void => {
        next.rate = rate;
      });
      this.setState(copyState(state, (next: ReaderTtsState): void => {
        next.rate = rate;
      }));
      return Promise.resolve();
    }
    const priorInputRate = active.input.rate;
    const priorState = state;
    const identity = active.identity;
    const index = state.sliceIndex;
    const controlGeneration = this.retireControlIntent();
    const current = (): boolean => this.isSessionCurrent(identity) && this.controlGeneration === controlGeneration;
    this.setState(copyState(state, (next: ReaderTtsState): void => {
      next.status = 'preparing';
      next.rate = priorRate;
      next.requestId = undefined;
      next.errorMessage = undefined;
    }));
    const hostStopTask = this.stopHostTransportImmediately();
    const gateway = this.gateway;
    return this.enqueue(async (): Promise<void> => {
      try {
        const hostStopError = await hostStopTask;
        if (hostStopError !== undefined) throw hostStopError;
        if (!current()) return;
        const accepted = await gateway.setRate(active.input.chapter, readerTtsCoreRateForMultiplier(rate));
        this.rememberCoreSnapshot(active, accepted);
        if (!current()) return;
        const paused = priorState.status === 'paused' || priorState.status === 'interrupted';
        // Commit the candidate only after Core accepted the precise rate.
        active.input = copyStartInput(active.input, (next: ReaderTtsStartInput): void => {
          next.rate = rate;
        });
        this.setState(copyState(this.state, (next: ReaderTtsState): void => {
          next.rate = rate;
        }));
        const snapshot = await this.prepareIntentQueue(active, index, paused, current);
        if (snapshot === undefined || !current()) return;
        this.applyCoreSnapshot(snapshot);
        if (paused || snapshot.state === 'paused') return;
        await this.speakSlice(active, index, 'preparing');
      } catch (error) {
        if (!current()) throw error;
        active.input = copyStartInput(active.input, (next: ReaderTtsStartInput): void => {
          next.rate = priorInputRate;
        });
        let restored = true;
        // Core may have accepted the mutation before the transport reported
        // an error. Restore the old value before exposing the failure.
        try {
          const restoredSnapshot = await gateway.setRate(active.input.chapter, readerTtsCoreRateForMultiplier(priorRate));
          this.rememberCoreSnapshot(active, restoredSnapshot);
        } catch (_) {
          restored = false;
        }
        if (!current()) throw error;
        if (!restored) {
          await this.terminateToError(`语速切换失败：${errorMessageOf(error)}`, 'utteranceFailed');
        } else if (priorState.status === 'playing' || priorState.status === 'preparing' ||
          priorState.status === 'resuming') {
          const snapshot = await this.prepareIntentQueue(active, index, false, current);
          if (snapshot === undefined || !current()) throw error;
          this.setState(copyState(this.state, (next: ReaderTtsState): void => {
            next.rate = priorRate;
            next.status = priorState.status;
            next.errorMessage = `语速切换失败：${errorMessageOf(error)}`;
          }));
          try {
            await this.speakSlice(active, index, 'preparing');
          } catch (recoveryError) {
            if (!current()) throw error;
            await this.terminateToError(`语速切换失败：${errorMessageOf(recoveryError)}`, 'utteranceFailed');
          }
        } else {
          this.setState(copyState(this.state, (next: ReaderTtsState): void => {
            next.rate = priorRate;
            next.status = priorState.status;
            next.errorMessage = `语速切换失败：${errorMessageOf(error)}`;
          }));
        }
        throw error;
      }
    });
  }

  setTimer(durationMs: number | undefined): void {
    this.configureTimer(durationMs);
  }

  setAllowMixing(allowMixing: boolean): Promise<boolean> {
    const active = this.active;
    if (active === undefined) return Promise.resolve(true);
    const pending = this.pendingMixingChoice;
    if (pending !== undefined && pending.active === active && pending.value === allowMixing) return pending.result;
    if (this.pendingMixingPreference === undefined && !this.mixingNeedsReconciliation &&
      (active.input.allowMixing ?? false) === allowMixing) {
      return Promise.resolve(true);
    }
    const request = nextTtsGeneration(this.mixingPreferenceGeneration);
    this.mixingPreferenceGeneration = request;
    this.pendingMixingPreference = request;
    const generation = active.identity.sessionGeneration;
    const current = (): boolean => this.active === active && this.transport.sessionGeneration === generation &&
      this.isSessionCurrent(active.identity) && request === this.mixingPreferenceGeneration;
    let accepted = false;
    const host = this.host;
    const result = this.enqueue(async (): Promise<void> => {
      if (!current()) return;
      if (this.transport.audioSession === 'active') {
        this.mixingNeedsReconciliation = true;
        await host.activateAudioSession(allowMixing);
      }
      if (current()) {
        active.input = copyStartInput(active.input, (next: ReaderTtsStartInput): void => {
          next.allowMixing = allowMixing;
        });
        this.mixingNeedsReconciliation = false;
        accepted = true;
      }
    }).then((): boolean => accepted).catch((error: Error): boolean => {
      if (!current()) return false;
      throw error;
    }).finally((): void => {
      if (this.pendingMixingPreference === request) {
        this.pendingMixingPreference = undefined;
        this.pendingMixingChoice = undefined;
      }
    });
    this.pendingMixingChoice = { active, value: allowMixing, result };
    return result;
  }

  setFailurePolicy(failurePolicy: 'skip' | 'stop'): void {
    if (this.active !== undefined) this.active.input = copyStartInput(this.active.input, (next: ReaderTtsStartInput): void => {
      next.failurePolicy = failurePolicy;
    });
  }

  setPauseOnInterruption(pauseOnInterruption: boolean): void {
    if (this.active !== undefined) this.active.input = copyStartInput(this.active.input, (next: ReaderTtsStartInput): void => {
      next.pauseOnInterruption = pauseOnInterruption;
    });
  }

  setBackgroundPlayback(backgroundPlayback: boolean): void {
    if (this.active !== undefined) this.active.input = copyStartInput(this.active.input, (next: ReaderTtsStartInput): void => {
      next.backgroundPlayback = backgroundPlayback;
    });
    this.host.setBackgroundPlaybackEnabled?.(backgroundPlayback);
  }

  /** Saved metadata can arrive after first play. Reconcile its desired voice
   * at the next speech boundary without stealing an accepted seek or pause. */
  setVoiceForNextSpeech(
    language: string,
    person: number,
    isAdmitted: () => boolean = (): boolean => true,
  ): void {
    const normalizedLanguage = language.trim();
    if (normalizedLanguage.length === 0 || !Number.isSafeInteger(person) || person < 0) {
      throw new Error('Reader TTS voice requires a language and non-negative person');
    }
    if (!isAdmitted()) return;
    const active = this.active;
    if (active !== undefined) {
      active.input = copyStartInput(active.input, (next: ReaderTtsStartInput): void => {
        next.language = normalizedLanguage;
        next.person = person;
      });
      return;
    }
    const generation = nextTtsGeneration(this.idleVoicePreparationGeneration);
    this.idleVoicePreparationGeneration = generation;
    const host = this.host;
    this.voidLogged(this.enqueue(async (): Promise<void> => {
      if (this.disposed || this.active !== undefined || this.audition !== undefined ||
        this.transport.engine !== 'system' || generation !== this.idleVoicePreparationGeneration || !isAdmitted()) return;
      // Prepare only the device voice. Explicit play still owns audio and speech.
      await host.probe(normalizedLanguage, person);
    }), 'voice.prepare');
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
    const normalizedLanguage = language.trim();
    if (normalizedLanguage.length === 0 || !Number.isSafeInteger(person) || person < 0) {
      return Promise.reject(new Error('Reader TTS voice requires a language and non-negative person'));
    }
    const active = this.active;
    if (active === undefined) return Promise.resolve(true);
    const controlBefore = this.controlGeneration;
    const pending = this.pendingVoiceChoice;
    if (pending !== undefined && pending.active === active && pending.control === controlBefore &&
      pending.language === normalizedLanguage && pending.person === person) return pending.result;
    if (this.pendingVoicePreference === undefined &&
      (active.input.language ?? 'zh-CN') === normalizedLanguage && (active.input.person ?? 0) === person) {
      return Promise.resolve(true);
    }
    this.voidLogged(this.stopAudition(), 'audition.voice-change');
    const request = nextTtsGeneration(this.voicePreferenceGeneration);
    this.voicePreferenceGeneration = request;
    const priorLanguage = active.input.language;
    const priorPerson = active.input.person;
    const state = this.state;
    const priorState = state;
    if (active.plan === undefined || state.sliceIndex === undefined ||
      state.status === 'paused' || state.status === 'interrupted') {
      // No transport transaction is needed. Merge only these live settings
      // now so preparation/automatic handoff can read them before speaking.
      active.input = copyStartInput(active.input, (next: ReaderTtsStartInput): void => {
        next.language = normalizedLanguage;
        next.person = person;
      });
      this.pendingVoicePreference = undefined;
      this.pendingVoiceChoice = undefined;
      return Promise.resolve(true);
    }
    const identity = active.identity;
    const index = state.sliceIndex;
    const controlGeneration = this.retireControlIntent();
    this.pendingVoicePreference = request;
    const current = (): boolean => this.isSessionCurrent(identity) && this.controlGeneration === controlGeneration &&
      request === this.voicePreferenceGeneration;
    this.setState(copyState(state, (next: ReaderTtsState): void => {
      next.status = 'preparing';
      next.requestId = undefined;
      next.errorMessage = undefined;
    }));
    const hostStopTask = this.stopHostTransportImmediately();
    let accepted = false;
    const result = this.enqueue(async (): Promise<void> => {
      try {
        const hostStopError = await hostStopTask;
        if (hostStopError !== undefined) throw hostStopError;
        if (!current()) return;
        const snapshot = await this.prepareIntentQueue(active, index, false, current);
        if (snapshot === undefined || !current()) return;
        this.applyCoreSnapshot(snapshot);
        // Do not expose a tentative voice as the accepted consumer value:
        // a newer intent may retire this native request while it awaits ACK.
        const spoken = await this.speakSlice(active, index, 'preparing', { language: normalizedLanguage, person });
        if (!current()) return;
        if (!spoken) throw new Error('Reader TTS replacement voice was not admitted');
        active.input = copyStartInput(active.input, (next: ReaderTtsStartInput): void => {
          next.language = normalizedLanguage;
          next.person = person;
        });
        accepted = true;
      } catch (error) {
        if (!current()) return;
        active.input = copyStartInput(active.input, (next: ReaderTtsStartInput): void => {
          next.language = priorLanguage;
          next.person = priorPerson;
        });
        this.setState(copyState(this.state, (next: ReaderTtsState): void => {
          next.status = priorState.status;
          next.errorMessage = `音色切换失败：${errorMessageOf(error)}`;
        }));
        try {
          if (priorState.status === 'playing' || priorState.status === 'preparing' ||
            priorState.status === 'resuming') {
            const snapshot = await this.prepareIntentQueue(active, index, false, current);
            if (snapshot === undefined || !current()) throw error;
            await this.speakSlice(active, index, 'preparing');
          }
        } catch (recoveryError) {
          if (!current()) throw error;
          await this.terminateToError(`音色切换失败：${errorMessageOf(recoveryError)}`, 'utteranceFailed');
        }
        throw error;
      }
    }).then((): boolean => accepted).finally((): void => {
      if (this.pendingVoicePreference === request) {
        this.pendingVoicePreference = undefined;
        this.pendingVoiceChoice = undefined;
      }
    });
    this.pendingVoiceChoice = { active, control: controlGeneration, language: normalizedLanguage, person, result };
    return result;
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
    this.transport.sessionGeneration = nextTtsGeneration(this.transport.sessionGeneration);
    this.transport.utteranceGeneration = nextTtsGeneration(this.transport.utteranceGeneration);
    this.transport.currentRequestId = undefined;
    this.startConfirmedRequestId = undefined;
    this.resolveStartWaiters(false);
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = 'stopping';
      next.sessionGeneration = this.transport.sessionGeneration;
      next.utteranceGeneration = this.transport.utteranceGeneration;
      next.requestId = undefined;
      next.timerDeadlineMs = undefined;
      next.stopReason = reason;
    }));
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
      this.transport.audioSession = 'inactive';
      this.transport.focus = 'none';
      if (this.state.status === 'stopping') {
        this.coreSnapshot = undefined;
        this.setState(copyState(this.state, (next: ReaderTtsState): void => {
          next.status = 'idle';
          next.chapterKey = undefined;
          next.chapterIndex = undefined;
          next.sliceIndex = undefined;
          next.totalSlices = 0;
          next.charStart = undefined;
          next.charEnd = undefined;
          next.requestId = undefined;
          next.pauseReason = undefined;
          next.errorMessage = undefined;
          next.audioStarted = false;
        }));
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
      this.transport.engine = active.config?.engine?.startsWith('http-tts:') ? 'http' : 'system';
      const probe = await this.host.probe(active.input.language ?? 'zh-CN', active.input.person ?? 0);
      if (!this.isSessionCurrent(identity)) return;
      if (!probe.available) {
        this.abandonSessionTo('unavailable', 'engineUnavailable', probe.reason ?? '当前朗读引擎不可用');
        return;
      }
      if (this.state.stopReason !== undefined || this.state.errorMessage !== undefined) {
        this.setState(copyState(this.state, (next: ReaderTtsState): void => {
          next.stopReason = undefined;
          next.errorMessage = undefined;
        }));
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
    this.transport.currentRequestId = undefined;
    this.transport.audioSession = 'inactive';
    this.transport.focus = 'none';
    this.resetMediaMetadata();
    this.host.publishPlaybackState('error');
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = 'error';
      next.chapterKey = undefined;
      next.chapterIndex = undefined;
      next.sliceIndex = undefined;
      next.totalSlices = 0;
      next.charStart = undefined;
      next.charEnd = undefined;
      next.requestId = undefined;
      next.pauseReason = undefined;
      next.timerDeadlineMs = undefined;
      next.audioStarted = false;
      next.stopReason = stopReason;
      next.errorMessage = message;
    }));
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
    this.transport.currentRequestId = undefined;
    this.transport.audioSession = 'inactive';
    this.transport.focus = 'none';
    this.resetMediaMetadata();
    this.host.publishPlaybackState('error');
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = status;
      next.chapterKey = undefined;
      next.chapterIndex = undefined;
      next.sliceIndex = undefined;
      next.totalSlices = 0;
      next.charStart = undefined;
      next.charEnd = undefined;
      next.requestId = undefined;
      next.pauseReason = undefined;
      next.timerDeadlineMs = undefined;
      next.audioStarted = false;
      next.stopReason = stopReason;
      next.errorMessage = message;
    }));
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
    this.transport.audioSession = 'inactive';
    this.transport.focus = 'none';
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
    this.transport.utteranceGeneration = utteranceGeneration;
    this.transport.currentRequestId = requestId;
    this.transport.interruption = undefined;
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = status;
      next.utteranceGeneration = utteranceGeneration;
      next.sliceIndex = slice.index;
      next.totalSlices = plan.slices.length;
      next.charStart = slice.charStart;
      next.charEnd = slice.charEnd;
      next.requestId = requestId;
      next.pauseReason = undefined;
      next.stopReason = undefined;
      next.errorMessage = undefined;
    }));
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
    this.transport.audioSession = 'active';
    this.transport.focus = 'held';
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
    const utterances = this.utterances;
    const correlated = utterances.get(token.requestId);
    if (correlated === undefined) return;
    const result = await reportCorrelatedTtsCallback(this.gateway, correlated, token.requestId, 'error', 'failed');
    if (result.callbackDisposition === 'applied') {
      utterances.remove(token.requestId);
      this.rememberCoreSnapshot(active, result.snapshot);
    }
    if (result.callbackDisposition !== 'applied' || !this.isCorrelatedSessionCurrent(correlated) ||
      !this.isUtteranceContinuationCurrent(correlated)) return;
    if (result.snapshot.state === 'completed') this.prepareChapterAdvance(result.snapshot);
    else this.applyCoreSnapshot(result.snapshot, message);
    if (result.failureAction === 'stop' || result.snapshot.state === 'stopped') {
      await this.stopAfterCoreFailure(result.snapshot, message);
      return;
    }
    if (result.snapshot.state === 'completed') {
      await this.advanceOrComplete(active, result.snapshot, (): boolean => this.isUtteranceContinuationCurrent(correlated));
      return;
    }
    await this.speakSlice(
      active,
      this.requireSnapshotIndex(result.snapshot, 'tts.queue.report-callback'),
      'preparing',
    );
  }

  private async advanceOrComplete(
    active: ActiveSession,
    snapshot: ReaderTtsQueueSnapshot,
    continuationCurrent: () => boolean,
  ): Promise<void> {
    // The chapter identity changes during our own admitted handoff. The
    // initiating position/transport ticket must stay fixed across that change.
    const current = (): boolean => this.active === active &&
      this.isSessionCurrent(active.identity) && continuationCurrent();
    if (!current()) return;
    const loader = this.chapterAdvance;
    if (loader === undefined) {
      await this.completeSession();
      return;
    }
    const gateway = this.gateway;
    try {
      const nextChapter = await loader(active.input.chapter);
      if (!current()) return;
      const transition = await gateway.chapterPlan(
        active.input.chapter,
        nextChapter?.chapter,
        snapshot.drainBehavior,
      );
      if (!current()) return;
      if (nextChapter === undefined || transition.next === undefined || transition.drainBehavior !== 'advance-to-next') {
        await this.completeSession();
        return;
      }
      const nextPlan = await gateway.slice(nextChapter.chapter, nextChapter.content, 'paragraph-then-sentence');
      if (!current()) return;
      const firstSlice = nextPlan.slices[0];
      const firstRange: ReaderTtsChapterAdvanceRange | undefined = firstSlice === undefined ? undefined :
        { charStart: firstSlice.charStart, charEnd: firstSlice.charEnd };
      const alignedRange = nextChapter.onAdmitted?.(firstRange) === true ? firstRange : undefined;
      if (!current()) return;
      const nextChapterKey = this.chapterKey(nextChapter.chapter);
      this.setState(copyState(this.state, (next: ReaderTtsState): void => {
        next.status = 'preparing';
        next.contentVersion = nextChapter.contentVersion;
        next.chapterKey = nextChapterKey;
        next.chapterIndex = nextChapter.chapter.chapterIndex;
        next.sliceIndex = 0;
        next.totalSlices = nextPlan.slices.length;
        next.charStart = alignedRange?.charStart;
        next.charEnd = alignedRange?.charEnd;
        next.requestId = undefined;
        next.consecutiveFailures = 0;
        next.pauseReason = undefined;
        next.stopReason = undefined;
        next.errorMessage = undefined;
      }));
      active.input = copyStartInput(active.input, (next: ReaderTtsStartInput): void => {
        next.chapter = nextChapter.chapter;
        next.content = nextChapter.content;
        next.contentVersion = nextChapter.contentVersion;
        next.scalarPosition = 0;
      });
      active.identity = this.sessionIdentity(nextChapter.contentVersion, nextChapterKey);
      active.plan = nextPlan;
      this.coreSnapshot = undefined;
      const nextSnapshot = await gateway.play(nextPlan, 0);
      this.rememberCoreSnapshot(active, nextSnapshot);
      if (!current()) return;
      const ratedSnapshot = await gateway.setRate(
        nextChapter.chapter,
        readerTtsCoreRateForMultiplier(active.input.rate ?? 1),
      );
      this.rememberCoreSnapshot(active, ratedSnapshot);
      if (!current()) return;
      this.applyCoreSnapshot(ratedSnapshot);
      this.refreshMediaMetadata();
      await this.speakSlice(active, this.requireSnapshotIndex(nextSnapshot, 'tts.queue.play'), 'preparing');
    } catch (error) {
      const detail = errorMessageOf(error);
      logTtsCoordinatorEvent('chapter.advance', detail);
      // A new start or stop can replace ownership while the old chapter is
      // still loading. Its failure must not stop the replacement session.
      if (!current()) return;
      await this.terminateToError(`章节推进失败：${detail}`, 'utteranceFailed');
    }
  }

  private async stopAfterCoreFailure(snapshot: ReaderTtsQueueSnapshot, message: string): Promise<void> {
    const generation = this.transport.sessionGeneration;
    this.clearTimer();
    this.clearStartWatchdog();
    this.awaitingStartToken = undefined;
    this.startConfirmedRequestId = undefined;
    this.active = undefined;
    const host = this.host;
    await host.stop();
    await host.deactivateAudioSession();
    // Cleanup still runs in order, but a newer intent owns the state and
    // its onStart waiters by the time the platform acknowledges release.
    if (generation !== this.transport.sessionGeneration) return;
    this.transport.audioSession = 'inactive';
    this.transport.focus = 'none';
    this.transport.currentRequestId = undefined;
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = 'error';
      next.requestId = undefined;
      next.audioStarted = false;
      next.consecutiveFailures = snapshot.consecutiveFailures;
      next.stopReason = snapshot.consecutiveFailures >= snapshot.failureLimit ? 'failureLimit' : 'utteranceFailed';
      next.errorMessage = message.length > 0 ? message : 'Harmony system TTS failed';
    }));
    this.resolveStartWaiters(false);
  }

  private markStartConfirmed(requestId: string): void {
    this.clearStartWatchdog();
    this.awaitingStartToken = undefined;
    this.startConfirmedRequestId = requestId;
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
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = status;
      next.chapterKey = this.chapterKey(snapshot.chapter);
      next.chapterIndex = snapshot.chapter.chapterIndex;
      next.sliceIndex = snapshot.currentSliceIndex;
      next.totalSlices = snapshot.totalSlices;
      next.charStart = currentSlice?.charStart;
      next.charEnd = currentSlice?.charEnd;
      next.requestId = currentRequestStillValid ? this.transport.currentRequestId : undefined;
      next.consecutiveFailures = snapshot.consecutiveFailures;
      next.pauseReason = snapshot.state === 'paused' ? pauseReason ?? this.state.pauseReason : undefined;
      next.errorMessage = errorMessage;
      if (confirmedStart !== undefined) {
        next.status = confirmedStart.status;
        next.consecutiveFailures = confirmedStart.consecutiveFailures;
        next.audioStarted = confirmedStart.audioStarted;
      }
    }));
    const published = resolveTtsPublishedPlaybackState(snapshot, status, errorMessage);
    this.host.publishPlaybackState(published, this.state.rate);
  }

  /** Core has drained this chapter, but the UI lease must remain active until
   * its final progress is stored and the adjacent chapter is admitted. */
  private prepareChapterAdvance(snapshot: ReaderTtsQueueSnapshot): void {
    this.coreSnapshot = snapshot;
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = 'preparing';
      next.chapterKey = this.chapterKey(snapshot.chapter);
      next.chapterIndex = snapshot.chapter.chapterIndex;
      next.sliceIndex = undefined;
      next.charStart = undefined;
      next.charEnd = undefined;
      next.requestId = undefined;
      next.consecutiveFailures = snapshot.consecutiveFailures;
      next.pauseReason = undefined;
    }));
    this.host.publishPlaybackState('preparing');
  }

  private queueProgressCommit(progress: ReaderTtsProgressCommit): void {
    this.latestCompletedProgress = { chapter: copyChapterRef(progress.chapter), charEnd: progress.charEnd };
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
    this.transport.utteranceGeneration = nextTtsGeneration(this.transport.utteranceGeneration);
    this.transport.currentRequestId = undefined;
    this.transport.interruption = interruption;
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
      sessionGeneration: identity.sessionGeneration,
      contentVersion: identity.contentVersion,
      chapterKey: identity.chapterKey,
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
        this.setState(copyState(this.state, (next: ReaderTtsState): void => {
          next.timerDeadlineMs = undefined;
        }));
      }
      return;
    }
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
      throw new Error('Reader TTS timer duration must be a positive safe integer');
    }
    const deadline = Date.now() + durationMs;
    if (!Number.isSafeInteger(deadline)) throw new Error('Reader TTS timer deadline exceeds the safe integer range');
    this.transport.timerDeadlineMs = deadline;
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.timerDeadlineMs = deadline;
    }));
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
    this.transport.timerDeadlineMs = undefined;
  }

  private setState(state: ReaderTtsState): void {
    this.state = state;
    this.stateListener?.(copyState(state));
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


  private finishAudition(
    session: ReaderTtsAuditionSession,
    outcome?: ReaderTtsAuditionOutcome,
    failure?: Error,
  ): Promise<void> {
    if (this.audition !== session) return Promise.resolve();
    this.audition = undefined;
    globalThis.clearTimeout(session.timer);
    const stopping = this.stopHostTransportImmediately();
    const host = this.host;
    return this.enqueue(async (): Promise<void> => {
      let result = failure;
      let terminal = outcome;
      try {
        const stopError = await stopping;
        if (stopError !== undefined) throw stopError;
        await host.deactivateAudioSession();
        if (!await host.selectEngine(session.restoreEngine)) throw new Error('试听后恢复朗读引擎失败');
      } catch (error) {
        logTtsCoordinatorEvent('audition.cleanup', errorMessageOf(error));
        result ??= new Error(errorMessageOf(error));
        terminal = { state: 'failed', code: 'cleanup' };
      }
      if (terminal !== undefined) reportTtsAudition(session, terminal.state, terminal.code);
      if (result === undefined) session.resolve();
      else session.reject(result);
    });
  }

  private handleAuditionEvent(audition: ReaderTtsAuditionSession, event: ReaderTtsHostEvent): boolean {
    if ('requestId' in event && event.requestId === audition.requestId) {
      if (event.type === 'start' && !audition.started) {
        audition.started = true;
        reportTtsAudition(audition, 'started');
      } else if (event.type === 'error') {
        this.voidLogged(this.finishAudition(audition, { state: 'failed', code: 'native-error' },
          new Error(event.message)), 'audition.error');
      } else if (event.type === 'stop') {
        this.voidLogged(this.finishAudition(audition, { state: 'failed', code: 'native-stop' },
          new Error('试听已停止，请重试')), 'audition.stop');
      } else if (event.type === 'complete' && event.completion === 'audio') {
        traceTtsAudition(audition, 'audio-complete-callback');
        this.voidLogged(this.finishAudition(audition, { state: 'completed' }), 'audition.complete');
      }
      return true;
    }
    if (event.type === 'interruption') {
      if (event.action === 'pause' || event.action === 'stop') {
        const paused = event.action === 'pause';
        this.voidLogged(this.finishAudition(audition,
          { state: 'failed', code: paused ? 'audio-session-paused' : 'audio-session-stopped' },
          new Error(paused ? '系统音频会话已暂停，请重试试听' : '系统音频会话已停止，请重试试听')), 'audition.interruption');
      } else if (event.action === 'resume') {
        traceTtsAudition(audition, 'audio-session-resumed');
      }
      return true;
    }
    if (event.type === 'deviceChange') {
      if (event.action === 'stop') {
        this.voidLogged(this.finishAudition(audition, { state: 'failed', code: 'output-device-stopped' },
          new Error('音频输出设备已切换，请重试试听')), 'audition.deviceChange');
      } else {
        traceTtsAudition(audition, 'output-device-continue');
      }
      return true;
    }
    return false;
  }

  private resumeFromHost(origin: ReaderTtsHostResumeOrigin): void {
    const stage = origin === 'mediaPlay' ? 'mediaControl.play' : 'interruption.resume';
    const admit = this.admitHostResume;
    if (admit === undefined) {
      this.voidLogged(this.resume(), stage);
      return;
    }
    const active = this.resumableSession();
    if (active === undefined || !this.isSessionCurrent(active.identity)) return;
    try {
      if (admit(origin) && this.resumableSession() === active && this.isSessionCurrent(active.identity)) {
        this.voidLogged(this.resume(), stage);
      }
    } catch (error) {
      logTtsCoordinatorEvent(stage, errorMessageOf(error));
    }
  }

  private async handleCorrelatedHostEvent(event: ReaderTtsHostEvent): Promise<void> {
    if (event.type === 'mediaControl' || event.type === 'mediaRate' || event.type === 'interruption' || event.type === 'deviceChange' ||
      event.type === 'backgroundLeaseRevoked') {
      return;
    }
    const active = this.active;
    const utterances = this.utterances;
    const correlated = utterances.get(event.requestId);
    if (correlated === undefined) return;
    const state = this.state;
    const token: ReaderTtsUtteranceToken = {
      sessionGeneration: correlated.identity.sessionGeneration,
      contentVersion: correlated.identity.contentVersion,
      chapterKey: correlated.identity.chapterKey,
      utteranceGeneration: state.requestId === event.requestId ? state.utteranceGeneration : -1,
      requestId: event.requestId,
      chapterIndex: correlated.chapter.chapterIndex,
      sliceIndex: correlated.sliceIndex,
    };
    const gateway = this.gateway;
    const host = this.host;
    try {
      if (event.type === 'start') {
        const result = await reportCorrelatedTtsCallback(gateway, correlated, event.requestId, 'start', 'speaking');
        if (active !== undefined && result.callbackDisposition === 'applied' && this.isUtteranceCurrent(token)) {
          this.markStartConfirmed(event.requestId);
          this.applyCoreSnapshot(result.snapshot, undefined, undefined, {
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
          this.resolveStartWaiters(true);
        }
        return;
      }
      if (event.type === 'complete') {
        if (event.completion !== 'audio') return;
        const result = await reportCorrelatedTtsCallback(gateway, correlated, event.requestId, 'done', 'done');
        if (active === undefined || result.callbackDisposition !== 'applied' ||
          !this.isCorrelatedSessionCurrent(correlated)) return;
        // Keep only a bounded late-callback window. The first completion is
        // still present while its progress/next-slice work runs, so a
        // duplicate event queued by the Host can reach Core exactly as before.
        utterances.retain(event.requestId);
        this.rememberCoreSnapshot(active, result.snapshot);
        // Core accepted a real, already heard slice. Keep that fact even if
        // pause/rate/seek retired its transport while the ACK was in flight.
        this.queueProgressCommit({ chapter: correlated.chapter, charEnd: correlated.charEnd });
        if (!this.isUtteranceContinuationCurrent(correlated)) return;
        if (result.snapshot.state === 'completed') this.prepareChapterAdvance(result.snapshot);
        else this.applyCoreSnapshot(result.snapshot);
        // The old chapter must be durable before the next chapter becomes the
        // visible progress owner. Ordinary adjacent slices can speak while the
        // same ordered commit tail writes the preceding scalar position.
        if (result.snapshot.state === 'completed') await this.progressCommitTail;
        if (!this.isCorrelatedSessionCurrent(correlated) || !this.isUtteranceContinuationCurrent(correlated)) return;
        if (result.snapshot.state === 'completed') {
          await this.advanceOrComplete(active, result.snapshot, (): boolean => this.isUtteranceContinuationCurrent(correlated));
          return;
        }
        await this.speakSlice(
          active,
          this.requireSnapshotIndex(result.snapshot, 'tts.queue.report-callback'),
          'preparing',
        );
        return;
      }
      if (event.type === 'error') {
        if (active === undefined) {
          await reportCorrelatedTtsCallback(gateway, correlated, event.requestId, 'error', 'failed');
        } else {
          await this.handleSessionUtteranceFailure(active, token, event.message);
        }
      }
    } catch (error) {
      const detail = errorMessageOf(error);
      logTtsCoordinatorEvent(`callback.${event.type}`, detail);
      if (event.type === 'stop') return;
      // A failed callback must never leave a ghost `playing`/`preparing` state:
      // stop the current utterance and land in a retryable error.
      if (this.isCorrelatedSessionCurrent(correlated) && this.isUtteranceContinuationCurrent(correlated)) {
        await this.terminateToError(
          `朗读回调处理失败：${detail}`,
          this.state.audioStarted ? 'utteranceFailed' : 'startFailed',
        );
      }
    }
  }

  private skipToAdjacent(direction: 'next' | 'previous'): Promise<void> {
    const active = this.active;
    if (active === undefined || active.plan === undefined) return Promise.resolve();
    const state = this.state;
    const coreSnapshot = this.coreSnapshot;
    const index = state.sliceIndex ?? coreSnapshot?.currentSliceIndex;
    if (index === undefined) return Promise.resolve();
    const target = direction === 'next' ? index + 1 : index - 1;
    if (target < 0) return Promise.reject(new Error('Reader TTS previous rejected: already at first slice'));
    const wasPaused = state.status === 'paused' || state.status === 'interrupted';
    const controlGeneration = this.retireControlIntent();
    const positionGeneration = nextTtsGeneration(state.positionGeneration ?? 0);
    this.setState(copyState(state, (next: ReaderTtsState): void => {
      next.status = 'preparing';
      next.requestId = undefined;
      next.errorMessage = undefined;
      next.positionGeneration = positionGeneration;
      next.charStart = undefined;
      next.charEnd = undefined;
    }));
    const identity = active.identity;
    const hostStopTask = this.stopHostTransportImmediately();
    const gateway = this.gateway;
    return this.enqueue(async (): Promise<void> => {
      const hostStopError = await hostStopTask;
      if (hostStopError !== undefined) throw hostStopError;
      if (!this.isSessionCurrent(identity)) return;
      const current = (): boolean => this.isSessionCurrent(identity) &&
        this.controlGeneration === controlGeneration &&
        this.state.positionGeneration === positionGeneration;
      if (!current()) return;
      let snapshot: ReaderTtsQueueSnapshot | undefined;
      const latestCore = this.coreSnapshot;
      if (target >= active.plan!.slices.length && latestCore?.state === 'completed') {
        snapshot = latestCore;
      } else if (latestCore?.currentSliceIndex === index &&
        (latestCore.state === 'playing' || latestCore.state === 'paused')) {
        snapshot = direction === 'next'
          ? await gateway.skip(active.input.chapter)
          : await gateway.previous(active.input.chapter);
        this.rememberCoreSnapshot(active, snapshot);
      } else {
        snapshot = await this.prepareIntentQueue(active, Math.min(target, active.plan!.slices.length - 1), wasPaused, current, true);
        if (snapshot !== undefined && target >= active.plan!.slices.length && current()) {
          snapshot = await gateway.skip(active.input.chapter);
          this.rememberCoreSnapshot(active, snapshot);
        }
      }
      if (snapshot === undefined || !current()) return;
      if (snapshot.state === 'completed') this.prepareChapterAdvance(snapshot);
      else this.applyCoreSnapshot(snapshot);
      if (snapshot.state === 'completed') {
        await this.advanceOrComplete(
          active,
          snapshot,
          (): boolean => this.controlGeneration === controlGeneration &&
            this.state.positionGeneration === positionGeneration,
        );
        return;
      }
      if (wasPaused || snapshot.state === 'paused') return;
      await this.speakSlice(active, this.requireSnapshotIndex(snapshot, `tts.queue.${direction}`), 'preparing');
    });
  }

  private async completeSession(): Promise<void> {
    this.clearTimer();
    this.invalidateUtterance();
    this.setState(copyState(this.state, (next: ReaderTtsState): void => {
      next.status = 'completed';
      next.requestId = undefined;
      next.timerDeadlineMs = undefined;
      next.stopReason = 'completed';
    }));
    this.active = undefined;
    this.resetMediaMetadata();
    await this.host.deactivateAudioSession();
    this.transport.audioSession = 'inactive';
    this.transport.focus = 'none';
  }
}
