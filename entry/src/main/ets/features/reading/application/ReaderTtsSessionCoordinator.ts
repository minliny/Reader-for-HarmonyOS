import { ReaderHttpTtsGateway, type ReaderHttpTtsRuntime } from '../../../platform/tts/ReaderHttpTtsGateway';
import { readReadingWindowChapter, type ReadingChapterWindow, type ReadingSessionChapter } from './ReadingChapterWindow';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane.ts';
import { diagnosticCodeOf, errorMessageOf } from '../../../common/ErrorMessage.ts';
import { ReaderStartupTrace, type ReaderTtsCapsuleTiming } from '../../../common/ReaderStartupTrace.ts';
import type {
  ReaderTtsHost, ReaderTtsHostEvent, ReaderTtsHostSpeakRequest, ReaderTtsMediaMetadata,
  ReaderTtsNativeSpeakPoint, ReaderTtsHostProbe,
} from '../../../platform/contracts/ReaderTtsHostContract.ts';
import {
  createReaderTtsState, isReaderTtsSupportedPlaybackRate, readerTtsChapterKey, readerTtsCoreRateForMultiplier,
  type ReaderTtsContentVersion, type ReaderTtsPauseReason, type ReaderTtsState, type ReaderTtsStopReason,
} from './ReaderTtsState.ts';
import {
  ReaderTtsGateway, type ReaderTtsRuntime, type ReaderTtsChapterRef, type ReaderTtsConfig,
  type ReaderTtsQueueSnapshot, type ReaderTtsSlice, type ReaderTtsSlicePlan,
} from './ReaderTtsGateway';
export type {
  HostTtsTransportState, ReaderTtsAuditionReceipt, ReaderTtsChapterAdvanceInput,
  ReaderTtsChapterAdvanceRange, ReaderTtsCoordinatorGateway, ReaderTtsCoordinatorOptions,
  ReaderTtsHostResumeOrigin, ReaderTtsProgressCommit, ReaderTtsStartInput,
};

const DEFAULT_START_CALLBACK_TIMEOUT_MS = 15_000;

type ReaderTtsHostResumeOrigin = 'mediaPlay' | 'interruptionResume';

type ReaderTtsCoordinatorOptions = {
  /** Max delay between host.speak() acceptance and the real onStart callback. */
  startCallbackTimeoutMs?: number;
  /** Admit a native resume while the current reading session owns a resumable queue. */
  admitHostResume?: (origin: ReaderTtsHostResumeOrigin) => boolean;
  /** Reuse the current reading owner's rate and preference transaction. */
  onMediaRate?: (rate: number) => void;
  /** Defer native speech setup while the capsule launch animation owns frames. */
  waitForLaunchMotion?: () => Promise<void>;
  /** Whether lock screen / media center should hide book title and author details. */
  hideMediaTitle?: () => boolean;
  /** Optional teardown callback run when the coordinator is disposed. */
  onDispose?: () => void;
};

type ReaderTtsStartInput = {
  chapter: ReaderTtsChapterRef;
  content: string;
  contentVersion: ReaderTtsContentVersion;
  scalarPosition: number;
  rate?: number;
  pitch?: number;
  language?: string;
  person?: number;
  pauseOnInterruption?: boolean;
  allowMixing?: boolean;
  backgroundPlayback?: boolean;
  failurePolicy?: 'skip' | 'stop';
  timerDurationMs?: number;
  bookTitle?: string;
  bookAuthor?: string;
  coverUri?: string;
};

type ReaderTtsProgressCommit = {
  chapter: ReaderTtsChapterRef;
  charEnd: number;
  sessionGeneration?: number;
};

type ReaderTtsChapterAdvanceInput = {
  chapter: ReaderTtsChapterRef;
  content: string;
  contentVersion: ReaderTtsContentVersion;
  onAdmitted?: (firstRange?: ReaderTtsChapterAdvanceRange) => boolean;
};

interface ReaderTtsChapterAdvanceRange {
  charStart: number;
  charEnd: number;
}

type ReaderTtsCoordinatorGateway = Pick<ReaderTtsGateway, 'getConfig' | 'slice' | 'play' | 'pause' | 'resume' | 'stop' |
  'previous' | 'seek' | 'skip' | 'setRate' | 'chapterPlan' | 'reportCallback'>;

interface ReaderTtsAuditionInput {
  engine?: string;
  language: string;
  person: number;
  rate?: number;
  pitch?: number;
  observe?: (receipt: ReaderTtsAuditionReceipt) => void;
}
type ReaderTtsAuditionState = 'started' | 'completed' | 'failed' | 'unavailable';
type ReaderTtsAuditionCode = 'system-capability-missing' | 'book-pause' | 'engine-selection' | 'voice-probe' |
  'audio-session' | 'native-speak' | 'native-error' | 'native-stop' | 'timeout' | 'cleanup' |
  'audio-session-paused' | 'audio-session-stopped' | 'output-device-stopped';
interface ReaderTtsAuditionReceipt {
  readonly schemaVersion: 1;
  readonly operationId: number;
  readonly state: ReaderTtsAuditionState;
  readonly code?: ReaderTtsAuditionCode;
}

interface ReaderTtsAuditionOutcome {
  readonly state: 'completed' | 'failed' | 'unavailable';
  readonly code?: ReaderTtsAuditionCode;
}

interface ReaderTtsAuditionSession {
  requestId: string;
  operationId: number;
  started: boolean;
  observe?: (receipt: ReaderTtsAuditionReceipt) => void;
  restoreEngine: string | undefined;
  selectedEngine: string | undefined;
  restoreBackgroundPlayback: boolean | undefined;
  timer: number;
  resolve: () => void;
  reject: (error: Error) => void;
}

type HostTtsTransportState = {
  engine: 'system' | 'http';
  audioSession: 'inactive' | 'active';
  focus: 'none' | 'held' | 'interrupted';
  sessionGeneration: number;
  utteranceGeneration: number;
  currentRequestId?: string;
  interruption?: 'systemInterruption' | 'routeBackground' | 'deviceChange';
  timerDeadlineMs?: number;
};

let READER_TTS_COORDINATOR_SEQ = 0;
let READER_TTS_AUDITION_OPERATION_SEQ = 0;

function nextTtsCoordinatorOwnerToken(): string {
  return `tts-coordinator-${++READER_TTS_COORDINATOR_SEQ}`;
}

function nextTtsAuditionOperationId(): number {
  return ++READER_TTS_AUDITION_OPERATION_SEQ;
}

function firstTtsSliceIndex(plan: ReaderTtsSlicePlan, scalarPosition: number): number {
  for (const slice of plan.slices) {
    if (scalarPosition >= slice.charStart && scalarPosition < slice.charEnd) return slice.index;
    if (scalarPosition < slice.charStart) return slice.index;
  }
  return plan.slices[plan.slices.length - 1].index;
}

function isValidTtsAuditionInput(input: ReaderTtsAuditionInput): boolean {
  return input.language.trim().length > 0 && Number.isSafeInteger(input.person) && input.person >= 0 &&
    (input.rate === undefined || (Number.isFinite(input.rate) && input.rate >= 0.5 && input.rate <= 2)) &&
    (input.pitch === undefined || (Number.isFinite(input.pitch) && input.pitch >= 0.5 && input.pitch <= 2));
}

function assertTtsStartInput(input: ReaderTtsStartInput): void {
  if (input.chapter.sourceId.trim().length === 0 || input.chapter.bookId.trim().length === 0 ||
    !Number.isSafeInteger(input.chapter.chapterIndex) || input.chapter.chapterIndex < 0) {
    throw new Error('Reader TTS start requires a valid chapter identity');
  }
  if (input.content.trim().length === 0) throw new Error('Reader TTS start requires non-empty content');
  const contentVersionValid = typeof input.contentVersion === 'string' ?
    input.contentVersion.trim().length > 0 : Number.isSafeInteger(input.contentVersion) && input.contentVersion >= 0;
  if (!contentVersionValid || !Number.isSafeInteger(input.scalarPosition) || input.scalarPosition < 0) {
    throw new Error('Reader TTS start requires safe content version and scalar position');
  }
  if (input.language !== undefined && input.language.trim().length === 0) {
    throw new Error('Reader TTS start requires a non-blank language');
  }
  if (input.person !== undefined && (!Number.isSafeInteger(input.person) || input.person < 0)) {
    throw new Error('Reader TTS start requires a non-negative voice person');
  }
}

function reportTtsAudition(
  session: ReaderTtsAuditionSession,
  state: ReaderTtsAuditionState,
  code?: ReaderTtsAuditionCode,
): void {
  try {
    session.observe?.({ schemaVersion: 1, operationId: session.operationId, state, code });
  } catch (_) {
    // The optional diagnostic sink has no authority over native playback or its promise.
  }
}

function logTtsCoordinatorEvent(stage: string, detail: string): void {
  console.error(`[ReaderTTS] stage=${stage} code=${diagnosticCodeOf(detail)}`);
}

interface SpeechSession {
  input: ReaderTtsStartInput;
  plan?: ReaderTtsSlicePlan;
  queue?: ReaderTtsQueueSnapshot;
  engine?: string;
  traceId?: number;
}

interface SpeechRequest {
  session: SpeechSession;
  id: string;
  slice: ReaderTtsSlice;
  started: boolean;
}

interface SpeechVoice { language: string; person: number; }
type PositionChange = 'next' | 'previous' | 'seek';

export const DEFAULT_TTS_MEDIA_METADATA: ReaderTtsMediaMetadata = {
  assetId: 'reader-tts', title: 'Reader 朗读', artist: '本地有声朗读',
};

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === '' ? undefined : trimmed;
}

export function resolveTtsMediaMetadata(
  input: Pick<ReaderTtsStartInput, 'chapter' | 'bookTitle' | 'bookAuthor' | 'coverUri'>, hideTitle: boolean,
): ReaderTtsMediaMetadata {
  if (hideTitle) return DEFAULT_TTS_MEDIA_METADATA;
  return {
    assetId: input.chapter.sourceId + ':' + input.chapter.bookId + ':' + String(input.chapter.chapterIndex),
    title: nonEmpty(input.bookTitle) ?? DEFAULT_TTS_MEDIA_METADATA.title,
    subtitle: nonEmpty(input.chapter.chapterTitle),
    artist: nonEmpty(input.bookAuthor) ?? 'Reader',
    mediaImage: nonEmpty(input.coverUri),
  };
}

/** One lane owns Core, system or HTTP speech, and its native media lease.
 * A native request belongs to one materialized chapter and one control intent. */
export class ReaderTtsSessionCoordinator {
  private readonly lane = new AsyncSerialLane();
  private readonly progressLane = new AsyncSerialLane();
  private readonly controlWaiters = new Set<() => void>();
  private readonly ownerToken = nextTtsCoordinatorOwnerToken();
  private engine: HostTtsTransportState['engine'] = 'system';
  private audioActive = false;
  private hostTransportOwned = false;
  private interruption: HostTtsTransportState['interruption'];
  private state: ReaderTtsState = createReaderTtsState();
  private session: SpeechSession | undefined;
  private speaking: SpeechRequest | undefined;
  private audition: ReaderTtsAuditionSession | undefined;
  private probedConfig: ReaderTtsConfig | undefined;
  private latestProgress: ReaderTtsProgressCommit | undefined;
  private startWaiters: ((started: boolean) => void)[] = [];
  private stopping: Promise<void> | undefined;
  private pausing: Promise<void> | undefined;
  private activeSpeak: Promise<void> | undefined;
  private timer = -1;
  private watchdog = -1;
  private timerRevision = 0;
  private pausedTimerRemainingMs: number | undefined = undefined;
  private control = 0;
  private desired = true;
  private disposed = false;

  private readonly gateway: ReaderTtsCoordinatorGateway;
  private readonly host: ReaderTtsHost;
  private readonly progressCommit: (progress: ReaderTtsProgressCommit) => Promise<void>;
  private readonly stateListener?: (state: ReaderTtsState) => void;
  private readonly chapterAdvance?: (chapter: ReaderTtsChapterRef) => Promise<ReaderTtsChapterAdvanceInput | undefined>;
  private readonly options?: ReaderTtsCoordinatorOptions;

  constructor(gateway: ReaderTtsCoordinatorGateway, host: ReaderTtsHost,
    progressCommit: (progress: ReaderTtsProgressCommit) => Promise<void> =
      async (_progress: ReaderTtsProgressCommit): Promise<void> => {},
    stateListener?: (state: ReaderTtsState) => void,
    chapterAdvance?: (chapter: ReaderTtsChapterRef) => Promise<ReaderTtsChapterAdvanceInput | undefined>,
    options?: ReaderTtsCoordinatorOptions) {
    this.gateway = gateway;
    this.host = host;
    this.progressCommit = progressCommit;
    this.stateListener = stateListener;
    this.chapterAdvance = chapterAdvance;
    this.options = options;
  }

  private bindHostListener(): void {
    this.host.setEventListener((event: ReaderTtsHostEvent): void => this.onHostEvent(event), this.ownerToken);
  }

  private canMutateHost(): boolean {
    return this.host.isEventListenerOwner === undefined || this.host.isEventListenerOwner(this.ownerToken);
  }

  private canProbeHostEngine(): boolean {
    return this.host.canMutateHost !== undefined ? this.host.canMutateHost(this.ownerToken) : this.canMutateHost();
  }

  getState(): ReaderTtsState { return { ...this.state }; }
  getTransportState(): HostTtsTransportState {
    return { engine: this.engine, audioSession: this.audioActive ? 'active' : 'inactive',
      focus: this.audioActive ? 'held' : this.interruption === undefined ? 'none' : 'interrupted',
      sessionGeneration: this.state.sessionGeneration, utteranceGeneration: this.state.utteranceGeneration,
      currentRequestId: this.speaking?.id, interruption: this.interruption, timerDeadlineMs: this.state.timerDeadlineMs };
  }
  getProbedConfig(): ReaderTtsConfig | undefined { return this.probedConfig; }

  captureCompletedProgress(): ReaderTtsProgressCommit | undefined {
    const progress = this.latestProgress;
    return progress === undefined ? undefined : { chapter: { ...progress.chapter }, charEnd: progress.charEnd };
  }

  hasConfirmedUserPause(generation: number): boolean {
    return this.session !== undefined && this.state.sessionGeneration === generation && this.state.pauseReason === 'user' &&
      this.state.status === 'paused' && this.state.audioStarted === true && this.session.queue?.state === 'paused' &&
      !this.audioActive && this.interruption === undefined && this.speaking === undefined;
  }

  private publish(change: Partial<ReaderTtsState>): void {
    this.state = { ...this.state, ...change };
    this.stateListener?.(this.getState());
  }

  private current(session: SpeechSession, control: number = this.control): boolean {
    return !this.disposed && this.session === session && control === this.control;
  }

  private paused(): boolean { return this.state.status === 'paused' || this.state.status === 'interrupted'; }

  private enqueue(operation: () => Promise<void>): Promise<void> { return this.lane.enqueue(operation); }

  private voidLogged(promise: Promise<void>, stage: string): void {
    void promise.catch((error: Error): void => logTtsCoordinatorEvent(stage, errorMessageOf(error)));
  }

  private settleStart(started: boolean): void {
    const waiters = this.startWaiters;
    this.startWaiters = [];
    for (const waiter of waiters) waiter(started);
  }

  whenStarted(): Promise<boolean> {
    if (this.state.audioStarted === true) return Promise.resolve(true);
    if (this.session === undefined) return Promise.resolve(false);
    return new Promise<boolean>((resolve: (started: boolean) => void): void => { this.startWaiters.push(resolve); });
  }

  async whenSettled(): Promise<void> {
    await this.enqueue(async (): Promise<void> => {});
    await this.progressLane.enqueue(async (): Promise<void> => {});
  }

  private clearWatchdog(): void {
    if (this.watchdog < 0) return;
    clearTimeout(this.watchdog);
    this.watchdog = -1;
  }

  private retireRequest(): number {
    this.clearWatchdog();
    this.speaking = undefined;
    this.control += 1;
    for (const cancel of this.controlWaiters) cancel();
    this.controlWaiters.clear();
    return this.control;
  }

  private waitForControl<T>(work: Promise<T>, control: number): Promise<T | undefined> {
    return new Promise<T | undefined>((resolve, reject): void => {
      const cancel = (): void => resolve(undefined);
      if (control === this.control) this.controlWaiters.add(cancel);
      else cancel();
      void work.then((value: T): void => {
        this.controlWaiters.delete(cancel);
        resolve(value);
      }, (error: Error): void => {
        this.controlWaiters.delete(cancel);
        reject(error);
      });
    });
  }

  private updateQueue(session: SpeechSession, snapshot: ReaderTtsQueueSnapshot): ReaderTtsQueueSnapshot {
    session.queue = snapshot;
    return snapshot;
  }

  private projectQueue(session: SpeechSession, status: ReaderTtsState['status'], reason?: ReaderTtsPauseReason): void {
    const queue = session.queue;
    const slice = session.plan?.slices[queue?.currentSliceIndex ?? -1];
    this.publish({ status: status, pauseReason: reason, sliceIndex: queue?.currentSliceIndex,
      totalSlices: queue?.totalSlices ?? 0, charStart: slice?.charStart, charEnd: slice?.charEnd,
      requestId: this.speaking?.id, consecutiveFailures: queue?.consecutiveFailures ?? 0 });
    if (status === 'playing') this.host.publishPlaybackState('playing', this.state.rate, this.ownerToken);
    else if (status === 'paused' || status === 'interrupted') this.host.publishPlaybackState('paused', this.state.rate, this.ownerToken);
    else if (status === 'preparing') this.host.publishPlaybackState('preparing', this.state.rate, this.ownerToken);
  }

  private stopHostTransportImmediately(): Promise<Error | undefined> {
    return this.host.stop(this.ownerToken).then((): undefined => undefined, (error: Error): Error => error);
  }

  private async release(intent?: 'pause'): Promise<void> {
    try { await this.host.deactivateAudioSession(intent, this.ownerToken); }
    finally {
      this.audioActive = false;
      if (intent !== 'pause') this.hostTransportOwned = false;
    }
  }

  private async stopQueue(session: SpeechSession | undefined): Promise<void> {
    if (session?.queue === undefined) return;
    try { await this.gateway.stop(session.input.chapter); }
    catch (error) { logTtsCoordinatorEvent('queue.stop', errorMessageOf(error)); }
    session.queue = undefined;
  }

  private async fail(session: SpeechSession, reason: ReaderTtsStopReason, message: string): Promise<void> {
    if (!this.current(session)) return;
    this.session = undefined;
    const control = this.retireRequest();
    this.pausedTimerRemainingMs = undefined;
    this.clearTimer();
    this.resetMediaMetadata();
    this.host.publishPlaybackState('error', undefined, this.ownerToken);
    this.publish({ status: 'error', stopReason: reason, errorMessage: message, requestId: undefined,
      sliceIndex: undefined, charStart: undefined, charEnd: undefined, totalSlices: 0,
      pauseReason: undefined, ...this.clearedTimerFields(),
      audioStarted: false });
    await this.stopHostTransportImmediately();
    await this.stopQueue(session);
    try { await this.release(); }
    catch (error) { logTtsCoordinatorEvent('lease.release', errorMessageOf(error)); }
    if (control === this.control) this.settleStart(false);
  }

  probeAvailability(): Promise<boolean> { return this.probe(true, (): boolean => true); }

  probeConfigurationAvailability(admit: () => boolean): Promise<boolean> { return this.probe(false, admit); }

  private probe(publish: boolean, admit: () => boolean): Promise<boolean> {
    const generation = this.state.sessionGeneration;
    const control = this.control;
    const current = (): boolean => !this.disposed && generation === this.state.sessionGeneration &&
      control === this.control && admit();
    return this.lane.enqueue(async (): Promise<boolean> => {
      if (!current()) return false;
      if (publish && this.session === undefined) this.publish({ status: 'probing' });
      try {
        const config = await this.waitForControl(this.gateway.getConfig(), control);
        if (!current()) return false;
        if (this.session === undefined && this.audition === undefined && this.canProbeHostEngine()) {
          this.probedConfig = config;
          if (!await this.host.selectEngine(config?.engine, this.ownerToken)) {
            if (!this.canProbeHostEngine()) return false;
            throw new Error('当前朗读引擎不可用');
          }
          if (!current()) return false;
          this.engine = config?.engine?.startsWith('http-tts:') ? 'http' : 'system';
        }
        const probe = await this.waitForControl<ReaderTtsHostProbe>(this.host.probe(), control);
        if (!current() || probe === undefined) return false;
        if (publish && this.session === undefined) {
          this.publish({ status: probe.available ? 'idle' : 'unavailable', stopReason: probe.available ? undefined : 'engineUnavailable',
            errorMessage: probe.available ? undefined : probe.reason ?? '当前朗读引擎不可用' });
        }
        return probe.available;
      } catch (error) {
        if (!current()) return false;
        if (!publish) throw error;
        this.publish({ status: 'unavailable', stopReason: 'engineUnavailable', errorMessage: errorMessageOf(error) });
        return false;
      }
    });
  }

  start(input: ReaderTtsStartInput, desiredPlaying: boolean = true, capsuleTiming?: ReaderTtsCapsuleTiming): Promise<void> {
    assertTtsStartInput(input);
    if (this.disposed) return Promise.resolve();
    this.bindHostListener();
    const prior = this.session;
    const preview = this.stopAudition();
    const stopped = prior === undefined ? undefined : this.stopHostTransportImmediately();
    const session: SpeechSession = { input: { ...input }, traceId: ReaderStartupTrace.currentTts()?.beginTtsOperation(capsuleTiming) };
    const startControl = this.retireRequest();
    this.settleStart(false);
    this.session = session;
    this.latestProgress = undefined;
    this.desired = desiredPlaying;
    this.interruption = undefined;
    this.publish({ status: 'preparing', contentVersion: input.contentVersion, chapterIndex: input.chapter.chapterIndex,
      chapterKey: readerTtsChapterKey(input.chapter.sourceId, input.chapter.bookId, input.chapter.chapterIndex),
      sessionGeneration: this.state.sessionGeneration + 1, positionGeneration: 0, requestId: undefined,
      rate: input.rate ?? 1, totalSlices: 0, sliceIndex: undefined, charStart: undefined, charEnd: undefined,
      stopReason: undefined, errorMessage: undefined, audioStarted: false, consecutiveFailures: 0 });
    this.setTimer(input.timerDurationMs);
    return this.enqueue(async (): Promise<void> => {
      try {
        await preview;
        const error = await stopped;
        await this.stopQueue(prior);
        if (prior !== undefined) await this.release();
        if (error !== undefined) throw error;
        if (!this.current(session)) return;
        await this.options?.waitForLaunchMotion?.();
        if (!this.current(session)) return;
        const config = await this.gateway.getConfig();
        if (!this.current(session)) return;
        session.engine = config?.engine;
        const selected = await this.host.selectEngine(session.engine, this.ownerToken);
        if (!this.current(session)) return;
        const probe = await this.host.probe(input.language ?? 'zh-CN', input.person ?? 0);
        if (!this.current(session)) return;
        if (!selected || !probe.available) {
          this.session = undefined;
          this.pausedTimerRemainingMs = undefined;
          this.clearTimer();
          this.publish({ status: 'unavailable', stopReason: 'engineUnavailable',
            ...this.clearedTimerFields(),
            errorMessage: probe.reason ?? '当前朗读引擎不可用' });
          this.settleStart(false);
          return;
        }
        this.engine = session.engine?.startsWith('http-tts:') ? 'http' : 'system';
        await this.openQueue(session, input.scalarPosition);
        if (this.current(session)) {
          this.refreshMediaMetadata();
          if (startControl === this.control && this.state.status === 'preparing') {
            await this.playCurrent(session);
          }
        }
      } catch (error) {
        await this.fail(session, 'startFailed', '朗读启动失败：' + errorMessageOf(error));
      }
    });
  }

  private async openQueue(session: SpeechSession, scalar: number, plan?: ReaderTtsSlicePlan): Promise<void> {
    const trace = ReaderStartupTrace.currentTts();
    const traceId = session.traceId;
    const chapter = session.input.chapter;
    if (plan === undefined) {
      trace?.markTtsCapsule('tts.core-slice.enter', traceId);
      const slicing = this.gateway.slice(chapter, session.input.content, 'paragraph-then-sentence');
      trace?.markTtsCapsule('tts.core-slice.return', traceId);
      plan = await slicing;
      trace?.markTtsCapsule('tts.core-slice.ready', traceId);
    }
    if (!this.current(session)) return;
    session.plan = plan;
    trace?.markTtsCapsule('tts.core-play.enter', traceId);
    const playing = this.gateway.play(plan, firstTtsSliceIndex(plan, scalar));
    trace?.markTtsCapsule('tts.core-play.return', traceId);
    this.updateQueue(session, await playing);
    trace?.markTtsCapsule('tts.core-play.ready', traceId);
    if (!this.current(session)) return;
    this.updateQueue(session, await this.gateway.setRate(chapter, readerTtsCoreRateForMultiplier(session.input.rate ?? 1)));
  }

  setDesiredPlaying(value: boolean): void { this.desired = value; }
  pause(): Promise<void> { return this.pauseWithReason('user'); }
  pauseForBackground(): Promise<void> { return this.pauseWithReason('routeBackground'); }

  private pauseWithReason(reason: ReaderTtsPauseReason): Promise<void> {
    this.desired = false;
    const session = this.session;
    if (session === undefined) return this.stopping ?? Promise.resolve();
    if (this.pausing !== undefined && this.state.pauseReason === reason) return this.pausing;
    if (this.hasConfirmedUserPause(this.state.sessionGeneration) && reason === 'user') return Promise.resolve();
    const index = this.state.sliceIndex;
    const control = this.retireRequest();
    this.interruption = reason === 'user' ? undefined : reason;
    if (this.timer >= 0 && this.state.timerDeadlineMs !== undefined) {
      const remaining = Math.max(0, this.state.timerDeadlineMs - Date.now());
      this.clearTimer();
      if (remaining > 0) {
        this.pausedTimerRemainingMs = remaining;
        this.publish({ timerDeadlineMs: undefined, timerPaused: true, timerRemainingMs: remaining });
      } else {
        this.pausedTimerRemainingMs = undefined;
        this.publish(this.clearedTimerFields());
        return this.stop('timer');
      }
    }
    this.projectQueue(session, reason === 'user' ? 'paused' : 'interrupted', reason);
    const stopped = this.stopHostTransportImmediately();
    const task = this.enqueue(async (): Promise<void> => {
      try {
        const error = await stopped;
        if (error !== undefined) throw error;
        if (!this.current(session, control)) return;
        await this.prepareCursor(session, index, true, control);
      } finally {
        if (this.current(session, control) || (!this.disposed && this.session === session && this.paused())) {
          await this.release('pause');
        } else if (this.disposed || this.session !== session) {
          await this.release();
        }
      }
      if (this.current(session, control)) this.projectQueue(session, reason === 'user' ? 'paused' : 'interrupted', reason);
    });
    this.pausing = task;
    return task.finally((): void => { if (this.pausing === task) this.pausing = undefined; });
  }

  resume(): Promise<void> {
    const session = this.session;
    this.desired = true;
    if (session === undefined || !this.paused()) return Promise.resolve();
    this.bindHostListener();
    const preview = this.stopAudition();
    const control = this.retireRequest();
    this.publish({ status: 'preparing', pauseReason: undefined });
    return this.enqueue(async (): Promise<void> => {
      try {
        await preview;
        await this.options?.waitForLaunchMotion?.();
        if (!this.current(session, control)) return;
        await this.prepareCursor(session, this.state.sliceIndex, false, control);
        if (this.current(session, control)) {
          if (this.pausedTimerRemainingMs !== undefined) {
            this.armTimer(this.pausedTimerRemainingMs);
          }
          await this.playCurrent(session);
        }
      } catch (error) {
        if (this.current(session, control)) await this.fail(session, 'utteranceFailed', errorMessageOf(error));
      }
    });
  }

  private async prepareCursor(session: SpeechSession, index: number | undefined, paused: boolean,
    control: number, forceSeek: boolean = false): Promise<void> {
    const plan = session.plan;
    let snapshot = session.queue;
    if (!this.current(session, control) || snapshot === undefined || plan === undefined) return;
    const chapter = session.input.chapter;
    const target = index ?? snapshot.currentSliceIndex;
    if (target === undefined || plan.slices[target] === undefined) return;
    if (snapshot.state === 'completed' || snapshot.state === 'stopped') {
      snapshot = this.updateQueue(session, await this.gateway.play(plan, target));
      if (!this.current(session, control)) return;
      snapshot = this.updateQueue(session, await this.gateway.setRate(chapter, readerTtsCoreRateForMultiplier(session.input.rate ?? 1)));
    } else if (forceSeek || snapshot.currentSliceIndex !== target) {
      snapshot = this.updateQueue(session, await this.gateway.seek(chapter, target));
    }
    if (!this.current(session, control)) return;
    if (paused && snapshot.state === 'playing') this.updateQueue(session, await this.gateway.pause(chapter));
    if (!paused && snapshot.state === 'paused') this.updateQueue(session, await this.gateway.resume(chapter));
  }

  previous(): Promise<void> { return this.move('previous'); }
  next(): Promise<void> { return this.move('next'); }
  seek(index: number): Promise<void> { return this.move('seek', index); }

  private move(action: PositionChange, index?: number): Promise<void> {
    const session = this.session;
    const count = session?.plan?.slices.length ?? 0;
    const cursor = this.state.sliceIndex ?? session?.queue?.currentSliceIndex;
    if (session === undefined || count === 0 || cursor === undefined) return Promise.resolve();
    const target = action === 'seek' ? (index ?? -1) : cursor + (action === 'next' ? 1 : -1);
    const restartChapterStart = action === 'previous' && target < 0;
    if (!restartChapterStart && (!Number.isSafeInteger(target) || target < 0 || (action === 'seek' && target >= count))) {
      return Promise.reject(new Error('朗读段落位置不可用'));
    }
    const resolvedTarget = restartChapterStart ? 0 : target;
    const paused = this.paused() || !this.desired;
    const reason = this.state.pauseReason;
    const control = this.retireRequest();
    this.publish({ positionGeneration: (this.state.positionGeneration ?? 0) + 1, requestId: undefined,
      charStart: undefined, charEnd: undefined, status: paused ? this.state.status : 'preparing' });
    const stopped = this.stopHostTransportImmediately();
    return this.enqueue(async (): Promise<void> => {
      try {
        const error = await stopped;
        if (error !== undefined) throw error;
        if (!this.current(session, control)) return;
        const snapshot = session.queue;
        const chapter = session.input.chapter;
        if (restartChapterStart) {
          await this.prepareCursor(session, 0, paused, control, true);
        } else if (action !== 'seek' && snapshot?.currentSliceIndex === cursor &&
          (snapshot.state === 'paused' || snapshot.state === 'playing')) {
          this.updateQueue(session, action === 'next' ? await this.gateway.skip(chapter) : await this.gateway.previous(chapter));
        } else if (resolvedTarget < count || snapshot?.state !== 'completed') {
          await this.prepareCursor(session, Math.min(resolvedTarget, count - 1), paused, control, true);
          if (resolvedTarget >= count && this.current(session, control)) this.updateQueue(session, await this.gateway.skip(chapter));
        }
        if (!this.current(session, control)) return;
        if (session.queue?.state === 'completed') await this.advance(session, control);
        else if (paused) this.projectQueue(session, reason === 'user' ? 'paused' : 'interrupted', reason);
        else await this.playCurrent(session);
      } catch (error) {
        if (this.current(session, control)) await this.fail(session, 'utteranceFailed', errorMessageOf(error));
        throw error;
      }
    });
  }

  async setRate(rate: number): Promise<void> {
    if (!Number.isFinite(rate) || rate < 0.5 || rate > 2) throw new Error('语速超出支持范围');
    const session = this.session;
    const previous = this.state.rate;
    if (previous === rate) return;
    if (session?.queue === undefined) {
      if (session !== undefined) session.input.rate = rate;
      this.publish({ rate: rate });
      return;
    }
    const apply = async (value: number, control: number): Promise<void> => {
      const coreRate = readerTtsCoreRateForMultiplier(value);
      this.updateQueue(session, await this.gateway.setRate(session.input.chapter, coreRate));
      if (this.current(session, control)) {
        session.input.rate = value;
        this.publish({ rate: value });
      }
    };
    await this.replaceCurrent(session, '语速切换失败',
      (control: number): Promise<void> => apply(rate, control), (control: number): Promise<void> => apply(previous, control));
  }

  async setVoice(language: string, person: number): Promise<boolean> {
    const normalized = language.trim();
    if (normalized.length === 0 || !Number.isSafeInteger(person) || person < 0) throw new Error('音色无效');
    const session = this.session;
    if (session === undefined) return true;
    if ((session.input.language ?? 'zh-CN') === normalized && (session.input.person ?? 0) === person) return true;
    this.voidLogged(this.stopAudition(), 'voice.preview');
    if (session.queue === undefined || this.paused()) {
      session.input.language = normalized;
      session.input.person = person;
      return true;
    }
    return this.replaceCurrent(session, '音色切换失败', async (control: number): Promise<void> => {
      const playing = await this.playCurrent(session, { language: normalized, person });
      if (!this.current(session, control)) return;
      if (!playing) throw new Error('所选音色不可用');
      session.input.language = normalized;
      session.input.person = person;
    }, undefined, true);
  }

  private replaceCurrent(session: SpeechSession, errorPrefix: string, apply: (control: number) => Promise<void>,
    rollback?: (control: number) => Promise<void>, dispatchesSpeech: boolean = false): Promise<boolean> {
    const index = this.state.sliceIndex;
    const paused = this.paused();
    const reason = this.state.pauseReason;
    const control = this.retireRequest();
    const stopped = this.stopHostTransportImmediately();
    return this.lane.enqueue(async (): Promise<boolean> => {
      try {
        const error = await stopped;
        if (error !== undefined) throw error;
        if (!this.current(session, control)) return false;
        await this.prepareCursor(session, index, paused, control);
        if (!this.current(session, control)) return false;
        await apply(control);
        if (!this.current(session, control)) return false;
        if (paused) this.projectQueue(session, reason === 'user' ? 'paused' : 'interrupted', reason);
        else if (!dispatchesSpeech) await this.playCurrent(session);
        return this.current(session, control);
      } catch (error) {
        if (!this.current(session, control)) return false;
        try {
          await rollback?.(control);
          if (this.current(session, control) && !paused) {
            const stopError = await this.stopHostTransportImmediately();
            if (stopError !== undefined) throw stopError;
            if (this.current(session, control)) await this.playCurrent(session);
          }
          if (this.current(session, control)) this.publish({ errorMessage: errorPrefix + '：' + errorMessageOf(error) });
        } catch (recovery) {
          if (this.current(session, control)) await this.fail(session, 'utteranceFailed', errorPrefix + '：' + errorMessageOf(recovery));
        }
        throw error;
      }
    });
  }

  setAllowMixing(value: boolean): Promise<boolean> {
    const session = this.session;
    if (session === undefined) return Promise.resolve(true);
    return this.lane.enqueue(async (): Promise<boolean> => {
      if (!this.current(session)) return false;
      if (this.audioActive) {
        this.hostTransportOwned = true;
        await this.host.activateAudioSession(value, this.ownerToken);
      }
      if (!this.current(session)) return false;
      session.input.allowMixing = value;
      return true;
    });
  }

  setFailurePolicy(value: 'skip' | 'stop'): void { if (this.session !== undefined) this.session.input.failurePolicy = value; }
  setPauseOnInterruption(value: boolean): void { if (this.session !== undefined) this.session.input.pauseOnInterruption = value; }

  setBackgroundPlayback(value: boolean): void {
    if (this.session !== undefined) this.session.input.backgroundPlayback = value;
    this.host.setBackgroundPlaybackEnabled?.(value, this.ownerToken);
  }

  setVoiceForNextSpeech(language: string, person: number, admit: () => boolean = (): boolean => true): void {
    const normalized = language.trim();
    if (normalized.length === 0 || !Number.isSafeInteger(person) || person < 0) throw new Error('音色无效');
    if (!admit()) return;
    if (this.session !== undefined) {
      this.session.input.language = normalized;
      this.session.input.person = person;
    } else {
      this.voidLogged(this.enqueue(async (): Promise<void> => {
        if (!this.disposed && this.session === undefined && this.audition === undefined && this.engine === 'system' && admit()) {
          await this.waitForControl(this.host.probe(normalized, person), this.control);
        }
      }), 'voice.prepare');
    }
  }

  refreshMediaMetadata(): void {
    this.host.updateMediaMetadata?.(this.session === undefined ? DEFAULT_TTS_MEDIA_METADATA :
      resolveTtsMediaMetadata(this.session.input, this.options?.hideMediaTitle?.() === true), this.ownerToken);
  }

  private resetMediaMetadata(): void { this.host.updateMediaMetadata?.(DEFAULT_TTS_MEDIA_METADATA, this.ownerToken); }

  setTimer(duration: number | undefined): void {
    const activeDuration = this.session === undefined ? undefined : duration;
    if (activeDuration === undefined) {
      this.pausedTimerRemainingMs = undefined;
      this.clearTimer();
      this.publish(this.clearedTimerFields());
      return;
    }
    if (!Number.isSafeInteger(activeDuration) || activeDuration <= 0) {
      throw new Error('定时停止时长无效');
    }
    if (this.paused()) {
      this.clearTimer();
      this.pausedTimerRemainingMs = activeDuration;
      this.publish({ timerDeadlineMs: undefined, timerPaused: true, timerRemainingMs: activeDuration });
      return;
    }
    this.armTimer(activeDuration);
  }

  private clearedTimerFields(): Partial<ReaderTtsState> {
    return { timerDeadlineMs: undefined, timerPaused: false, timerRemainingMs: undefined };
  }

  private armTimer(durationMs: number): void {
    const deadline = Date.now() + durationMs;
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0 || !Number.isSafeInteger(deadline)) {
      throw new Error('定时停止时长无效');
    }
    this.pausedTimerRemainingMs = undefined;
    this.clearTimer();
    this.publish({ timerDeadlineMs: deadline, timerPaused: false, timerRemainingMs: undefined });
    const revision = this.timerRevision;
    this.timer = setTimeout((): void => {
      if (revision === this.timerRevision && !this.disposed) this.voidLogged(this.stop('timer'), 'timer');
    }, durationMs);
  }

  private clearTimer(): void {
    if (this.timer >= 0) clearTimeout(this.timer);
    this.timer = -1;
    ++this.timerRevision;
  }

  stop(reason: 'user' | 'timer' | 'lifecycle' | 'contentChanged' | 'screenOff' | 'systemInterruption' = 'user'): Promise<void> {
    const hadAudition = this.audition !== undefined;
    const preview = this.stopAudition();
    const session = this.session;
    const ownsHost = this.hostTransportOwned || this.audioActive || session !== undefined || hadAudition;
    const canTouchHost = ownsHost && this.canMutateHost();
    this.hostTransportOwned = false;
    this.audioActive = false;
    this.session = undefined;
    const control = this.retireRequest();
    const stopped = canTouchHost ? this.stopHostTransportImmediately() : Promise.resolve(undefined);
    this.pausedTimerRemainingMs = undefined;
    this.clearTimer();
    if (reason !== 'lifecycle') this.latestProgress = undefined;
    this.settleStart(false);
    this.interruption = undefined;
    this.publish({ status: 'stopping', stopReason: reason, requestId: undefined,
      ...this.clearedTimerFields(),
      sessionGeneration: this.state.sessionGeneration + 1 });
    if (canTouchHost) {
      this.resetMediaMetadata();
      this.host.publishPlaybackState('stopped', undefined, this.ownerToken);
    }
    const progress = this.progressLane.enqueue(async (): Promise<void> => {});
    const transport = this.lane.enqueue(async (): Promise<Error | undefined> => {
      await preview;
      const stopError = await stopped;
      await this.stopQueue(session);
      if (canTouchHost) await this.release();
      else {
        this.audioActive = false;
        this.hostTransportOwned = false;
      }
      return stopError;
    });
    const task = transport.then(async (stopError: Error | undefined): Promise<void> => {
      if (control === this.control) this.publish({ status: 'idle', chapterIndex: undefined, chapterKey: undefined,
        sliceIndex: undefined, totalSlices: 0, charStart: undefined, charEnd: undefined, audioStarted: false,
        pauseReason: undefined, errorMessage: undefined });
      if (reason === 'lifecycle') await progress;
      if (stopError !== undefined) throw stopError;
    }, async (error: Error): Promise<void> => {
      if (reason === 'lifecycle') await progress;
      throw error;
    });
    this.stopping = task;
    return task.finally((): void => { if (this.stopping === task) this.stopping = undefined; });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const ownsHost = this.hostTransportOwned || this.audioActive || this.session !== undefined ||
      this.audition !== undefined;
    try {
      if (ownsHost) {
        await this.stop('lifecycle');
      } else {
        this.clearWatchdog();
        this.clearTimer();
        this.settleStart(false);
        this.retireRequest();
        await this.progressLane.enqueue(async (): Promise<void> => {});
      }
    } finally {
      this.host.clearEventListener(this.ownerToken);
      this.options?.onDispose?.();
    }
  }

  private async playCurrent(session: SpeechSession, voice?: SpeechVoice): Promise<boolean> {
    if (!this.current(session)) return false;
    const control = this.control;
    if (!this.desired) {
      await this.prepareCursor(session, session.queue?.currentSliceIndex, true, control);
      if (!this.current(session, control)) return false;
      await this.release('pause');
      if (!this.current(session, control)) return false;
      if (this.desired) {
        await this.prepareCursor(session, session.queue?.currentSliceIndex, false, control);
        return this.current(session, control) && await this.playCurrent(session, voice);
      }
      this.retireRequest();
      this.projectQueue(session, 'paused', 'user');
      return false;
    }
    const slice = session.plan?.slices[session.queue?.currentSliceIndex ?? -1];
    if (slice === undefined) throw new Error('Core 未返回当前朗读段落');
    const utteranceGeneration = this.state.utteranceGeneration + 1;
    const request: SpeechRequest = { session, slice, started: false,
      id: this.ownerToken + '-s' + String(this.state.sessionGeneration) + '-u' + String(utteranceGeneration) };
    this.speaking = request;
    this.interruption = undefined;
    this.publish({ utteranceGeneration, stopReason: undefined, errorMessage: undefined });
    this.projectQueue(session, 'preparing');
    try {
      const trace = ReaderStartupTrace.currentTts();
      if (!this.canMutateHost()) return false;
      this.host.setBackgroundPlaybackEnabled?.(session.input.backgroundPlayback ?? true, this.ownerToken);
      trace?.markTtsCapsule('tts.host-audio.enter', session.traceId);
      this.hostTransportOwned = true;
      const activation = this.host.activateAudioSession(session.input.allowMixing ?? false, this.ownerToken);
      trace?.markTtsCapsule('tts.host-audio.return', session.traceId);
      await activation;
      trace?.markTtsCapsule('tts.host-audio.ready', session.traceId);
      this.audioActive = true;
      if (!this.current(session, control)) return false;
      if (!this.desired) return this.playCurrent(session, voice);
      if (this.activeSpeak !== undefined) {
        await this.waitForControl(this.activeSpeak, control);
        if (!this.current(session, control)) return false;
      }
      await this.waitForControl(this.trackSpeak(this.speakInput(session, slice, request.id, voice)), control);
    } catch (error) {
      if (!this.current(session, control)) return false;
      if (voice !== undefined) throw error;
      await this.callback({ type: 'error', requestId: request.id, message: errorMessageOf(error) });
      return false;
    }
    if (!this.current(session, control)) return false;
    this.clearWatchdog();
    this.watchdog = setTimeout((): void => {
      this.voidLogged(this.enqueue(async (): Promise<void> => {
        if (this.speaking === request && !request.started) {
          await this.fail(session, 'startTimeout', '语音引擎未在规定时间内开始播放');
        }
      }), 'speech.watchdog');
    }, this.options?.startCallbackTimeoutMs ?? DEFAULT_START_CALLBACK_TIMEOUT_MS);
    return true;
  }

  private speakInput(session: SpeechSession, slice: ReaderTtsSlice, id: string, voice?: SpeechVoice): ReaderTtsHostSpeakRequest {
    const input = session.input;
    const trace = ReaderStartupTrace.currentTts();
    return { text: slice.text, requestId: id, rate: input.rate ?? 1, pitch: input.pitch ?? 1,
      language: voice?.language ?? input.language ?? 'zh-CN', person: voice?.person ?? input.person ?? 0,
      engine: session.engine, exactVoice: voice === undefined ? undefined : true, traceOperationId: session.traceId,
      traceNativeSpeak: trace?.observingTtsCapsule(session.traceId) === true ?
        (point: ReaderTtsNativeSpeakPoint): void => trace.markTtsCapsule('tts.system-speak.' + point, session.traceId) : undefined };
  }

  private onHostEvent(event: ReaderTtsHostEvent): void {
    if (this.disposed) return;
    if (this.audition !== undefined && this.handleAuditionEvent(this.audition, event)) return;
    switch (event.type) {
      case 'backgroundLeaseRevoked':
        this.voidLogged(this.stopAudition(), 'background.preview');
        this.voidLogged(this.pauseForBackground(), 'background.pause');
        return;
      case 'mediaControl':
        if (event.action === 'play') this.resumeFromMedia('mediaPlay');
        else if (event.action === 'pause') this.voidLogged(this.pause(), 'media.pause');
        else if (event.action === 'stop') this.voidLogged(this.stop(), 'media.stop');
        else this.voidLogged(event.action === 'next' ? this.next() : this.previous(), 'media.position');
        return;
      case 'mediaRate':
        if (this.session?.queue !== undefined && this.audition === undefined && isReaderTtsSupportedPlaybackRate(event.rate)) {
          if (this.options?.onMediaRate !== undefined) this.options.onMediaRate(event.rate);
          else this.voidLogged(this.setRate(event.rate), 'media.rate');
        }
        return;
      case 'interruption':
        if (event.action === 'resume') this.resumeFromMedia('interruptionResume');
        else if (event.action === 'pause' || event.action === 'stop') {
          this.voidLogged(this.session?.input.pauseOnInterruption === false ? this.stop('systemInterruption') :
            this.pauseWithReason('systemInterruption'), 'media.interruption');
        }
        return;
      case 'deviceChange':
        if (event.action === 'stop') this.voidLogged(this.pauseWithReason('deviceChange'), 'media.device');
        return;
      case 'stop':
        return;
      default:
        this.voidLogged(this.enqueue((): Promise<void> => this.callback(event)), 'speech.callback');
    }
  }

  private resumeFromMedia(origin: ReaderTtsHostResumeOrigin): void {
    if (this.session === undefined || !this.paused()) return;
    if (this.options?.admitHostResume?.(origin) !== false) this.voidLogged(this.resume(), 'media.resume');
  }

  private async callback(event: Extract<ReaderTtsHostEvent, { type: 'start' | 'complete' | 'error' }>): Promise<void> {
    const request = this.speaking;
    if (request === undefined || request.id !== event.requestId || !this.current(request.session)) return;
    if (event.type === 'complete' && event.completion !== 'audio' || event.type === 'start' && request.started) return;
    const session = request.session;
    const chapter = session.input.chapter;
    const control = this.control;
    const status = event.type === 'start' ? 'speaking' : event.type === 'complete' ? 'done' : 'failed';
    const suffix = event.type === 'complete' ? 'done' : event.type;
    try {
      const result = await this.gateway.reportCallback(chapter, request.slice.index, status, request.id + ':' + suffix,
        session.input.failurePolicy ?? 'stop', 3);
      if (!this.current(session) || result.callbackDisposition !== 'applied') return;
      this.updateQueue(session, result.snapshot);
      if (event.type === 'complete') {
        const progress: ReaderTtsProgressCommit = {
          chapter: chapter,
          charEnd: request.slice.charEnd,
          sessionGeneration: this.state.sessionGeneration,
        };
        this.latestProgress = progress;
        this.voidLogged(this.progressLane.enqueue((): Promise<void> => this.progressCommit(progress)), 'progress.commit');
      }
      if (!this.current(session, control) || this.speaking !== request) return;
      this.clearWatchdog();
      if (event.type === 'start') {
        request.started = true;
        this.publish({ audioStarted: true });
        this.projectQueue(session, 'playing');
        this.settleStart(true);
        const next = session.plan?.slices[request.slice.index + 1];
        if (next !== undefined) {
          try { this.host.prefetchNext?.(this.speakInput(session, next, 'prefetch-' + request.id)); }
          catch (error) { logTtsCoordinatorEvent('prefetch', errorMessageOf(error)); }
        }
        return;
      }
      if (event.type === 'error' && (!this.state.audioStarted || result.failureAction === 'stop' || result.snapshot.state === 'stopped')) {
        const reason = !this.state.audioStarted ? 'startFailed' :
          result.snapshot.consecutiveFailures >= result.snapshot.failureLimit ? 'failureLimit' : 'utteranceFailed';
        await this.fail(session, reason, event.message);
      } else if (result.snapshot.state === 'completed') {
        await this.advance(session, control);
      } else {
        await this.playCurrent(session);
      }
    } catch (error) {
      if (this.current(session, control)) {
        await this.fail(session, this.state.audioStarted ? 'utteranceFailed' : 'startFailed', errorMessageOf(error));
      }
    }
  }

  private async advance(session: SpeechSession, control: number): Promise<void> {
    await this.waitForControl(this.progressLane.enqueue(async (): Promise<void> => {}), control);
    if (!this.current(session, control)) return;
    const next = await this.waitForControl(this.chapterAdvance?.(session.input.chapter) ?? Promise.resolve(undefined), control);
    if (!this.current(session, control)) return;
    const transition = await this.gateway.chapterPlan(session.input.chapter, next?.chapter, session.queue?.drainBehavior);
    if (!this.current(session, control)) return;
    if (next === undefined || transition.next === undefined || transition.drainBehavior !== 'advance-to-next') {
      this.session = undefined;
      this.retireRequest();
      this.pausedTimerRemainingMs = undefined;
      this.clearTimer();
      this.resetMediaMetadata();
      this.host.publishPlaybackState('completed', undefined, this.ownerToken);
      this.publish({ status: 'completed', stopReason: 'completed',
        ...this.clearedTimerFields(), requestId: undefined });
      await this.release();
      this.settleStart(false);
      return;
    }
    const plan = await this.gateway.slice(next.chapter, next.content, 'paragraph-then-sentence');
    if (!this.current(session, control)) return;
    const first = plan.slices[0];
    if (first === undefined) throw new Error('下一章没有可朗读的内容');
    const range = { charStart: first.charStart, charEnd: first.charEnd };
    const aligned = next.onAdmitted?.(range) === true;
    if (!this.current(session, control)) return;
    this.speaking = undefined;
    session.input.chapter = next.chapter;
    session.input.content = next.content;
    session.input.contentVersion = next.contentVersion;
    session.queue = undefined;
    this.publish({ status: 'preparing', requestId: undefined, contentVersion: next.contentVersion,
      chapterIndex: next.chapter.chapterIndex, chapterKey: readerTtsChapterKey(next.chapter.sourceId, next.chapter.bookId, next.chapter.chapterIndex),
      sliceIndex: undefined, charStart: aligned ? range.charStart : undefined, charEnd: aligned ? range.charEnd : undefined });
    await this.openQueue(session, 0, plan);
    if (!this.current(session, control)) return;
    this.refreshMediaMetadata();
    await this.playCurrent(session);
  }

  private trackSpeak(request: ReaderTtsHostSpeakRequest): Promise<void> {
    const rawSpeak = this.host.speak(request);
    const speakDone = rawSpeak.then((): void => {}, (): void => {});
    this.activeSpeak = speakDone;
    void speakDone.finally((): void => { if (this.activeSpeak === speakDone) this.activeSpeak = undefined; });
    return rawSpeak;
  }

  private selectEngineForAudition(host: ReaderTtsHost, engine?: string): Promise<boolean> {
    if (!this.canMutateHost()) return Promise.resolve(false);
    const router = host as { selectEngineForAudition?: (target?: string, owner?: string) => Promise<boolean> };
    return router.selectEngineForAudition !== undefined ?
      router.selectEngineForAudition(engine, this.ownerToken) : host.selectEngine(engine, this.ownerToken);
  }

  auditionVoice(input: ReaderTtsAuditionInput): Promise<void> {
    if (this.disposed || !isValidTtsAuditionInput(input)) return Promise.reject(new Error('试听参数无效'));
    this.bindHostListener();
    const previous = this.stopAudition();
    const pause = this.pause();
    let resolve: () => void = (): void => {};
    let reject: (error: Error) => void = (_error: Error): void => {};
    const completed = new Promise<void>((accept, fail): void => { resolve = accept; reject = fail; });
    const operationId = nextTtsAuditionOperationId();
    const audition: ReaderTtsAuditionSession = { requestId: 'ReaderTtsAudition' + String(operationId), operationId,
      started: false, observe: input.observe, restoreEngine: this.session?.engine ?? this.probedConfig?.engine,
      selectedEngine: input.engine ?? this.session?.engine ?? this.probedConfig?.engine,
      restoreBackgroundPlayback: this.session === undefined ? undefined : (this.session.input.backgroundPlayback ?? true),
      timer: -1, resolve, reject };
    this.audition = audition;
    const current = (): boolean => this.audition === audition && !this.disposed;
    const failed = (code: ReaderTtsAuditionCode, error: Error, state: 'failed' | 'unavailable' = 'failed'): void =>
      this.voidLogged(this.finishAudition(audition, { state, code }, error), 'audition.' + code);
    audition.timer = setTimeout((): void => {
      failed('timeout', new Error('试听超时，请重试'));
    }, 15_000);
    this.voidLogged(this.enqueue(async (): Promise<void> => {
      let stage: ReaderTtsAuditionCode = 'book-pause';
      const host = this.host;
      const engine = input.engine ?? audition.restoreEngine;
      try {
        await previous;
        await pause;
        if (!current()) return;
        stage = 'engine-selection';
        const selected = await this.selectEngineForAudition(host, engine);
        if (!current()) return;
        if (!selected) throw new Error('当前试听引擎不可用');
        stage = 'voice-probe';
        const probe = await host.probe(input.language, input.person, true);
        if (!current()) return;
        if (!probe.available) {
          failed(probe.unavailableCode ?? stage, new Error(probe.reason ?? '当前音色不可用'),
            probe.unavailableCode === undefined ? 'failed' : 'unavailable');
          return;
        }
        stage = 'audio-session';
        host.setBackgroundPlaybackEnabled?.(false, this.ownerToken);
        this.hostTransportOwned = true;
        await host.activateAudioSession(false, this.ownerToken);
        if (!current()) return;
        stage = 'native-speak';
        if (this.activeSpeak !== undefined) {
          await this.activeSpeak;
          if (!current()) return;
        }
        // Native completion settles the preview independently of dispatch ACK.
        void this.trackSpeak({ requestId: audition.requestId, exactVoice: true, engine,
          text: '这是音色试听。愿你在阅读中，发现更广阔的世界。', language: input.language,
          person: input.person, rate: input.rate ?? 1, pitch: input.pitch ?? 1 })
          .catch((error: Error): void => failed('native-speak', error));
      } catch (error) { failed(stage, new Error(errorMessageOf(error))); }
    }), 'audition.prepare');
    return completed;
  }

  stopAudition(): Promise<void> {
    const audition = this.audition;
    if (audition === undefined) return Promise.resolve();
    return this.finishAudition(audition);
  }

  private finishAudition(audition: ReaderTtsAuditionSession, outcome?: ReaderTtsAuditionOutcome,
    failure?: Error): Promise<void> {
    if (this.audition !== audition) return Promise.resolve();
    this.audition = undefined;
    clearTimeout(audition.timer);
    const stopping = this.stopHostTransportImmediately();
    return this.enqueue(async (): Promise<void> => {
      let result = failure;
      let terminal = outcome;
      try {
        const error = await stopping;
        if (error !== undefined) throw error;
        const preservePausedSession = !this.disposed && this.session !== undefined && this.paused();
        await this.host.deactivateAudioSession(preservePausedSession ? 'pause' : undefined, this.ownerToken);
        if (!preservePausedSession) this.hostTransportOwned = false;
        const restoreBackground = this.session !== undefined ?
          (this.session.input.backgroundPlayback ?? true) : audition.restoreBackgroundPlayback;
        if (restoreBackground !== undefined) {
          this.host.setBackgroundPlaybackEnabled?.(restoreBackground, this.ownerToken);
        }
        const shouldRestoreEngine = !preservePausedSession || audition.selectedEngine !== audition.restoreEngine;
        if (shouldRestoreEngine && this.canMutateHost()) {
          const restored = preservePausedSession ?
            await this.selectEngineForAudition(this.host, audition.restoreEngine) :
            await this.host.selectEngine(audition.restoreEngine, this.ownerToken);
          if (!restored) throw new Error('试听后恢复朗读引擎失败');
        }
      } catch (error) {
        logTtsCoordinatorEvent('audition.cleanup', errorMessageOf(error));
        result ??= new Error(errorMessageOf(error));
        terminal = { state: 'failed', code: 'cleanup' };
      }
      if (terminal !== undefined) reportTtsAudition(audition, terminal.state, terminal.code);
      if (result === undefined) audition.resolve();
      else audition.reject(result);
    });
  }

  private handleAuditionEvent(audition: ReaderTtsAuditionSession, event: ReaderTtsHostEvent): boolean {
    const failed = (code: ReaderTtsAuditionCode, message: string): void =>
      this.voidLogged(this.finishAudition(audition, { state: 'failed', code }, new Error(message)), 'audition.' + code);
    if ('requestId' in event && event.requestId === audition.requestId) {
      if (event.type === 'start' && !audition.started) {
        audition.started = true;
        reportTtsAudition(audition, 'started');
      } else if (event.type === 'complete' && event.completion === 'audio') {
        this.voidLogged(this.finishAudition(audition, { state: 'completed' }), 'audition.complete');
      } else if (event.type === 'error') failed('native-error', event.message);
      else if (event.type === 'stop') failed('native-stop', '试听已停止，请重试');
      return true;
    }
    if (event.type === 'interruption') {
      if (event.action === 'pause') failed('audio-session-paused', '系统音频会话已暂停，请重试试听');
      else if (event.action === 'stop') failed('audio-session-stopped', '系统音频会话已停止，请重试试听');
      return true;
    }
    if (event.type === 'deviceChange') {
      if (event.action === 'stop') failed('output-device-stopped', '音频输出设备已切换，请重试试听');
      return true;
    }
    return false;
  }
}

interface ReaderSpeechRuntime extends ReaderTtsRuntime, ReaderHttpTtsRuntime {
  readonly ttsHost: ReaderTtsHost;
  registerActiveTtsStopper?(owner: object, stop: () => Promise<void>): () => void;
}

/** The original runtime owns all gateways and the native listener together. */
export class ReaderTtsRuntimeBinding {
  readonly gateway: ReaderTtsGateway;
  readonly httpGateway: ReaderHttpTtsGateway;
  readonly coordinator: ReaderTtsSessionCoordinator;
  private unregisterStopper?: () => void;

  constructor(runtime: ReaderSpeechRuntime,
    commit: (progress: ReaderTtsProgressCommit) => Promise<void>,
    publish: (state: ReaderTtsState) => void,
    advance: (chapter: ReaderTtsChapterRef) => Promise<ReaderTtsChapterAdvanceInput | undefined>,
    options: ReaderTtsCoordinatorOptions) {
    this.gateway = new ReaderTtsGateway(runtime);
    this.httpGateway = new ReaderHttpTtsGateway(runtime);
    const coordinatorOptions: ReaderTtsCoordinatorOptions = {
      ...options,
      onDispose: (): void => {
        this.unregisterStopper?.();
        this.unregisterStopper = undefined;
        options.onDispose?.();
      },
    };
    this.coordinator = new ReaderTtsSessionCoordinator(this.gateway, runtime.ttsHost, commit, publish, advance, coordinatorOptions);
    this.unregisterStopper = runtime.registerActiveTtsStopper?.(this,
      (): Promise<void> => this.coordinator.stop('lifecycle'));
  }
}

export interface ReaderTtsChapterAdvanceLease {
  current(): boolean;
  select(chapterIndex: number, firstRange?: ReaderTtsChapterAdvanceRange): boolean | void;
}

export interface ReaderTtsChapterAdvanceHost {
  capture(): ReaderTtsChapterAdvanceLease;
  hydrateCatalogIfNeeded(): Promise<void> | undefined;
  nextChapterIndex(): number | undefined;
  load(chapterIndex: number, current: () => boolean): Promise<ReadingSessionChapter>;
  admit(chapter: ReadingSessionChapter): void;
  chapterRef(chapter: ReadingSessionChapter): ReaderTtsChapterRef;
}

/** The audio queue and its own chapter lease own fetching. The UI changes
 * visible selection only when the speech coordinator admits the result. */
export async function loadNextReaderTtsChapter(window: ReadingChapterWindow, host: ReaderTtsChapterAdvanceHost):
  Promise<ReaderTtsChapterAdvanceInput | undefined> {
  const lease = host.capture();
  const catalog = host.hydrateCatalogIfNeeded();
  if (catalog !== undefined) {
    await catalog;
    if (!lease.current()) return undefined;
  }
  const target = host.nextChapterIndex();
  if (target === undefined) return undefined;
  const current = (): boolean => lease.current();
  const chapter = await readReadingWindowChapter(window, target, (): Promise<ReadingSessionChapter> => host.load(target, current));
  if (!current()) return undefined;
  host.admit(chapter);
  window.admitNeighbour(chapter);
  return { chapter: host.chapterRef(chapter), content: chapter.content, contentVersion: chapter.contentVersion,
    onAdmitted: (firstRange?: ReaderTtsChapterAdvanceRange): boolean => current() && lease.select(target, firstRange) === true };
}
