import type { UIContext } from '@ohos.arkui.UIContext';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderTtsPrivacyPreferences } from '../../../app/ReaderTtsPrivacyPreferences';
import { ReaderTtsCredentialStore } from '../application/ReadingPlatformBridge';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { LocalReadingLayout, LocalReadingProgress } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingAutomaticSpeech } from '../application/ReadingAuxiliaryFlowBridge';
import type { ReadingChapterWindow, ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReadingCommit } from '../application/ReadingCommit';
import type { ReadingExitSpeech } from '../application/ReadingExitProgressCoordinator';
import { CoreReadingAnchor } from '../application/ReadingMeasurementFacts';
import type { ReaderProgressProducerIntent } from '../application/ReaderProgressProducerHost';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import { admitReaderTtsRate, ReaderTtsPreparation, type ReaderTtsPreparationIntent,
  type ReaderTtsWarmupOwner } from '../application/ReaderTtsConfigAdmission';
import { ReaderTtsConfigurationHost, type ReaderTtsConfigurationDraft,
  type ReaderTtsConfigurationSnapshot } from '../application/ReaderTtsConfigurationHost';
import type { ReaderTtsChapterRef, ReaderTtsConfig } from '../../../common/tts/ReaderTtsContracts';
import { ReaderTtsPlaybackOwner, type ReaderControlPlaybackPresentation, type ReaderTtsPlaybackCoordinator,
  type ReaderTtsPlaybackPresentation, type ReaderTtsPlaybackScope, type ReaderTtsStartPage } from '../application/ReaderTtsPlaybackOwner';
import { ReaderTtsPreferenceHost, type ReaderTtsPreferenceAdmission } from '../application/ReaderTtsPreferenceHost';
import { ReaderTtsPreferencesGateway } from '../application/ReaderTtsPreferencesGateway';
import {
  createDefaultReaderTtsPreferencesSnapshot, mergeReaderTtsPreferencesPatch,
  type ReaderTtsPreferencesPatch, type ReaderTtsPreferencesSnapshot, type ReaderTtsVoiceOption,
} from '../../../common/tts/ReaderTtsPreferencesState';
import {
  loadNextReaderTtsChapter, ReaderTtsRuntimeBinding, type HostTtsTransportState, type ReaderTtsChapterAdvanceInput,
  type ReaderTtsChapterAdvanceLease, type ReaderTtsChapterAdvanceRange, type ReaderTtsAuditionPhase, type ReaderTtsAuditionReceipt,
  type ReaderTtsHostResumeOrigin, type ReaderTtsProgressCommit, type ReaderTtsSessionCoordinator, type ReaderTtsStartInput,
} from '../application/ReaderTtsSessionCoordinator';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import {
  createReaderTtsState, readerTtsCoreRateForMultiplier, readerTtsRatePercentForMultiplier,
  READER_TTS_RATE_MAX, READER_TTS_RATE_MIN, READER_TTS_RATE_STEP_SCALE, READER_TTS_TIMER_DEFAULT_MINUTES,
  READER_TTS_TIMER_MAX_MINUTES, READER_TTS_TIMER_MAX_SECONDS, READER_TTS_TIMER_MIN,
  type ReaderTtsState, type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';

export interface ReaderReadingSpeechPresentation {
  readonly ttsState: ReaderTtsState;
  readonly ttsTimerMode: ReaderTtsTimerMode;
  readonly ttsTimerMinutes: number;
  readonly ttsTimerSeconds: number;
  readonly ttsFollowHighlight: boolean;
  readonly ttsPauseOnInterruption: boolean;
  readonly ttsAllowMixing: boolean;
  readonly ttsBackgroundPlayback: boolean;
  readonly ttsKeepScreenOn: boolean;
  readonly ttsFailurePolicy: 'skip' | 'stop';
  readonly ttsEngine: string;
  readonly ttsHttpEngines: ReaderHttpTtsConfig[];
  readonly ttsVoiceOptions: ReaderTtsVoiceOption[];
  readonly ttsLanguage: string;
  readonly ttsPerson: number;
  readonly ttsPreferencesRecovery: ReaderRecoveryView;
  readonly ttsPreferencesRecoveryBusy: boolean;
  readonly ttsConfigurationLoading: boolean;
  readonly ttsConfigurationLoadFailed: boolean;
  readonly ttsConfigurationRecovery: ReaderRecoveryView;
}

export interface ReaderReadingSpeechSession {
  readonly scope: () => ReaderTtsPlaybackScope;
  readonly bookTitle?: () => string;
  readonly bookAuthor?: () => string;
  readonly bookCoverUrl?: () => string;
  readonly uiContext: () => UIContext;
  readonly mounted: () => boolean;
  readonly mountedToken: (lifecycle: number) => boolean;
  readonly active: (lifecycle: number) => boolean;
  readonly ready: () => boolean;
  readonly foreground: () => boolean;
  readonly progressAllowed: (lifecycle: number) => boolean;
}

export interface ReaderReadingSpeechView {
  readonly publish: (presentation: ReaderReadingSpeechPresentation) => void;
  readonly applyWindowPolicy: () => Promise<void>;
  readonly observePrefetch: () => void;
  readonly followPage: (state: ReaderTtsState) => void;
  readonly retirePageFollow: () => void;
}

export interface ReaderReadingSpeechProgress {
  readonly chapter: () => ReadingSessionChapter | undefined;
  readonly scalarCount: () => number;
  readonly layout: () => LocalReadingLayout;
  readonly intent: (chapter: ReadingSessionChapter, anchor: CoreReadingAnchor, layout: LocalReadingLayout, current: () => boolean, publish: (stored: LocalReadingProgress) => void) => ReaderProgressProducerIntent;
  readonly commit: (intent: ReaderProgressProducerIntent) => Promise<void>;
  readonly admit: (stored: LocalReadingProgress) => void;
  readonly accepted: () => ReadingCommit | undefined;
}

export interface ReaderReadingSpeechAdvanceSelection {
  readonly sessionGeneration: number;
  readonly positionGeneration: number;
  readonly isCurrent: () => boolean;
  readonly select: (chapterIndex: number, offset: number) => void;
}

export interface ReaderReadingSpeechChapter {
  readonly startPage: () => ReaderTtsStartPage | undefined;
  readonly materializedContentVersion: () => string;
  readonly hydrateEntry: (chapter: ReadingSessionChapter) => Promise<void>;
  readonly window: () => ReadingChapterWindow;
  readonly captureAdvanceSelection: (state: ReaderTtsState) => ReaderReadingSpeechAdvanceSelection;
  readonly continuous: () => boolean;
  readonly hydrateCatalogForNext: (chapterIndex: number) => Promise<void> | undefined;
  readonly nextChapterIndex: (chapterIndex: number) => number | undefined;
  readonly load: (chapterIndex: number, current: () => boolean) => Promise<ReadingSessionChapter>;
  readonly admitContentVersion: (chapter: ReadingSessionChapter) => void;
}

export interface ReaderReadingSpeechControls {
  readonly capsule: ReaderTtsPlaybackPresentation;
  readonly inputAllowed: () => boolean;
  readonly controlVisible: () => boolean;
  readonly controlInputEnabled: () => boolean;
  readonly chromeOverlayActive: () => boolean;
  readonly preferenceModule: () => string;
  readonly openTtsConfiguration: () => void;
  readonly onSpeechState: (state: ReaderTtsState) => void;
  readonly retireBlockedStarts: () => void;
  readonly retireSpeechCapsule: () => void;
  readonly autoPageActive: () => boolean;
  readonly cancelAutoPageStart: () => void;
  readonly pauseAutoPage: () => void;
  readonly stopAutoPage: () => void;
  readonly waitForLaunchMotion?: () => Promise<void>;
}

/** Owns one mounted reader's native speech actor, its accepted settings and
 * the exact audible receipt. The page still owns layout, position and gestures. */
export class ReaderReadingSpeechHost {
  private ttsTransport: ReaderTtsRuntimeBinding | undefined;
  private readonly ttsPreparation: ReaderTtsPreparation = new ReaderTtsPreparation();
  private readonly ttsPreferences: ReaderTtsPreferenceHost;
  private readonly ttsPlayback: ReaderTtsPlaybackOwner;
  private readonly transientFeedback: ReaderTransientFeedback;
  private readonly session: ReaderReadingSpeechSession;
  private readonly view: ReaderReadingSpeechView;
  private readonly progress: ReaderReadingSpeechProgress;
  private readonly chapter: ReaderReadingSpeechChapter;
  private readonly controls: ReaderReadingSpeechControls;

  private ttsState: ReaderTtsState = createReaderTtsState(false);
  private preferences: ReaderTtsPreferencesSnapshot = createDefaultReaderTtsPreferencesSnapshot();
  private ttsTimerMode: ReaderTtsTimerMode = 'duration';
  private ttsTimerMinutes: number = READER_TTS_TIMER_DEFAULT_MINUTES;
  private ttsTimerSeconds: number = 0;
  private ttsEngine: string = 'system';
  private ttsHttpEngines: ReaderHttpTtsConfig[] = [];
  private ttsVoiceOptions: ReaderTtsVoiceOption[] = [];
  private ttsPreferencesRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  private ttsPreferencesRecoveryBusy: boolean = false;
  private ttsConfigurationLoading: boolean = false;
  private ttsConfigurationLoadFailed: boolean = false;
  private ttsConfigurationMetadataFailed: boolean = false;
  private ttsConfigurationRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  private ttsConfig: ReaderTtsConfig | undefined = undefined;
  private ttsConfigurationHost: ReaderTtsConfigurationHost | undefined = undefined;
  private ttsConfigurationNotice: string | undefined = undefined;
  /** Exact durable TTS receipt. A later page or manual commit replaces ownership. */
  private lastTtsCommittedProgress: ReadingCommit | undefined = undefined;
  private lastTtsCommittedChapter: ReadingSessionChapter | undefined = undefined;
  private lastTtsCommittedSelectionToken: number = -1;
  private ttsPrivacyUnsubscribe: (() => void) | undefined = undefined;

  constructor(transientFeedback: ReaderTransientFeedback, session: ReaderReadingSpeechSession,
    view: ReaderReadingSpeechView, progress: ReaderReadingSpeechProgress,
    chapter: ReaderReadingSpeechChapter, controls: ReaderReadingSpeechControls) {
    this.transientFeedback = transientFeedback;
    this.session = session;
    this.view = view;
    this.progress = progress;
    this.chapter = chapter;
    this.controls = controls;
    this.ttsPreferences = new ReaderTtsPreferenceHost(new ReaderTtsPreferencesGateway(ReaderRuntimeOwner.current()), {
      captureOwner: (): (() => boolean) => this.captureTtsPreferenceOwner(),
      voices: (): ReaderTtsVoiceOption[] => this.ttsVoiceOptions,
      publishVoices: (voices: ReaderTtsVoiceOption[]): void => {
        this.ttsVoiceOptions = voices;
        this.publishPresentation();
      },
      admit: (input: ReaderTtsPreferenceAdmission, current: () => boolean): void => this.admitTtsPreferences(input, current),
      notice: (message: string, canRetry: boolean, busy?: boolean): void => this.setPreferenceNotice(message, canRetry, busy),
      log: (stage: string, error: Error): void => this.logTtsFailure(stage, error),
    });
    this.ttsPlayback = new ReaderTtsPlaybackOwner({
      scope: (): ReaderTtsPlaybackScope => this.session.scope(),
      scopeCurrent: (scope: ReaderTtsPlaybackScope): boolean => {
        if (!this.session.active(scope.lifecycleToken)) return false;
        const current = this.session.scope();
        return scope.selectionToken === current.selectionToken &&
          scope.sourceId === current.sourceId && scope.bookId === current.bookId;
      },
      state: (): ReaderTtsState => this.ttsState,
      coordinator: (): ReaderTtsPlaybackCoordinator | undefined => this.ttsTransport?.coordinator,
      inputAllowed: (): boolean => this.controls.inputAllowed(),
      retireBlockedStarts: (): void => this.controls.retireBlockedStarts(),
      cancelAutoPageStart: (): void => this.controls.cancelAutoPageStart(),
      stopAutoPage: (): void => this.controls.stopAutoPage(),
      initialize: (lifecycle: number, retry: boolean): Promise<boolean> => this.initializeTtsSession(lifecycle, retry),
      startPage: (): ReaderTtsStartPage | undefined => this.chapter.startPage(),
      hydrateEntry: (chapter: ReadingSessionChapter): Promise<void> => this.chapter.hydrateEntry(chapter),
      startInput: (page: ReaderTtsStartPage): ReaderTtsStartInput => this.ttsStartInput(page),
      logFailure: (operation: string, error: Error): void => this.logTtsFailure(operation, error),
    }, this.controls.capsule, this.ttsPreparation);
  }

  presentation(): ReaderReadingSpeechPresentation {
    return {
      ttsState: this.ttsState,
      ttsTimerMode: this.ttsTimerMode,
      ttsTimerMinutes: this.ttsTimerMinutes,
      ttsTimerSeconds: this.ttsTimerSeconds,
      ttsFollowHighlight: this.preferences.followHighlight,
      ttsPauseOnInterruption: this.preferences.pauseOnInterruption,
      ttsAllowMixing: this.preferences.allowMixing,
      ttsBackgroundPlayback: this.preferences.backgroundPlayback,
      ttsKeepScreenOn: this.preferences.keepScreenOn,
      ttsFailurePolicy: this.preferences.failurePolicy,
      ttsEngine: this.ttsEngine,
      ttsHttpEngines: this.ttsHttpEngines,
      ttsVoiceOptions: this.ttsVoiceOptions,
      ttsLanguage: this.preferences.language,
      ttsPerson: this.preferences.person,
      ttsPreferencesRecovery: this.ttsPreferencesRecovery,
      ttsPreferencesRecoveryBusy: this.ttsPreferencesRecoveryBusy,
      ttsConfigurationLoading: this.ttsConfigurationLoading,
      ttsConfigurationLoadFailed: this.ttsConfigurationLoadFailed,
      ttsConfigurationRecovery: this.ttsConfigurationRecovery,
    };
  }

  private publishPresentation(): void {
    this.view.publish(this.presentation());
  }

  /** Run in the original aboutToAppear slots. The preparation queue resets
   * after chapter presentation and independently from the speech projection. */
  beginMount(): void {
    this.ttsPreferences.retireChoiceObservations();
    this.ttsPrivacyUnsubscribe?.();
    this.ttsPrivacyUnsubscribe = ReaderTtsPrivacyPreferences.subscribe((): void => {
      this.ttsTransport?.coordinator?.refreshMediaMetadata?.();
    });
    this.ttsState = createReaderTtsState(false);
    this.publishPresentation();
  }

  resetPreparation(): void {
    this.ttsPreparation.reset();
  }

  /** Revoke the native publishing session before other reader resources retire.
   * The caller invokes disposal at its original point in teardown. */
  detach(): (() => void) | undefined {
    const coordinator = this.ttsTransport?.coordinator;
    this.ttsPrivacyUnsubscribe?.();
    this.ttsPrivacyUnsubscribe = undefined;
    this.ttsConfigurationHost?.retire();
    this.ttsConfigurationHost = undefined;
    this.ttsConfigurationNotice = undefined;
    this.ttsTransport = undefined;
    this.ttsPreparation.reset();
    return coordinator === undefined ? undefined : (): void => { void coordinator.dispose(); };
  }

  isAttached(): boolean { return this.ttsTransport?.coordinator !== undefined; }
  isPrepared(): boolean { return this.ttsPreparation.resolved(); }
  startPending(): boolean { return this.ttsPlayback.startPending(); }
  cancelPending(): void { this.ttsPlayback.cancelPending(); }
  clearResumePresentation(): void { this.ttsPlayback.clearResumePresentation(); }

  acknowledgeResume(state: ReaderTtsState, capsuleAbsent: () => boolean): ReaderControlPlaybackPresentation | undefined {
    return this.ttsPlayback.acknowledgeResume(state, capsuleAbsent);
  }

  setDesiredPlaying(desired: boolean): void { this.ttsTransport?.coordinator?.setDesiredPlaying(desired); }

  transportState(): HostTtsTransportState | undefined { return this.ttsTransport?.coordinator?.getTransportState(); }

  automaticSpeech(): ReadingAutomaticSpeech | undefined { return this.ttsTransport?.coordinator; }

  automaticSpeechCurrent(speech: ReadingAutomaticSpeech | undefined, speechGeneration: number): boolean {
    return this.ttsTransport?.coordinator === speech && this.ttsState.sessionGeneration === speechGeneration;
  }

  interruptForContentChange(stopTts: boolean): void {
    if (stopTts) this.runSpeech('content stop', (owner: ReaderTtsSessionCoordinator): Promise<void> => owner.stop('contentChanged'));
  }

  exitSpeech(): ReadingExitSpeech | undefined {
    const speech = this.ttsTransport?.coordinator;
    return speech === undefined ? undefined : {
      capture: (): ReaderTtsProgressCommit | undefined => speech.captureCompletedProgress(),
      stop: (): Promise<void> => speech.stop('lifecycle'),
    };
  }

  ttsOwnsPosition(committed: ReadingCommit | undefined, chapter: ReadingSessionChapter, selectionToken: number): boolean {
    return this.lastTtsCommittedProgress !== undefined && this.lastTtsCommittedProgress === committed &&
      this.lastTtsCommittedChapter === chapter && this.lastTtsCommittedSelectionToken === selectionToken;
  }

  pauseForBackground(current: () => boolean): void {
    const coordinator = this.ttsTransport?.coordinator;
    if (coordinator === undefined) return;
    const pause = (): void => {
      if (!current() || !this.session.mounted() || this.session.foreground() || this.ttsTransport?.coordinator !== coordinator) return;
      void coordinator.pauseForBackground().catch((error: Error): void => this.logTtsFailure('background pause', error));
    };
    const host = ReaderRuntimeOwner.current().getTtsHost();
    if (!this.preferences.backgroundPlayback) pause();
    else if (!host.isBackgroundPlaybackActive()) {
      // Optional platform admission is off the speech-critical path. A
      // quick lock-screen transition must observe its bounded result.
      void host.waitForBackgroundPlaybackAdmission().then((admitted: boolean): void => {
        if (!this.preferences.backgroundPlayback || !admitted) pause();
      }).catch((error: Error): void => {
        this.logTtsFailure('background admission', error);
        pause();
      });
    }
  }

  retryPreferences(generation: number): void {
    const view = this.ttsPreferencesRecovery;
    if (!view.canRetry || view.generation !== generation || !this.session.active(this.session.scope().lifecycleToken)) return;
    this.setPreferenceNotice('正在核对并保存朗读设置…', false, true);
    this.ttsPreferences.retryPending();
  }

  private setPreferenceNotice(message: string, canRetry: boolean, busy: boolean = false): void {
    this.ttsPreferencesRecovery = {
      message, visible: message.length > 0, canRetry, generation: this.ttsPreferencesRecovery.generation + 1,
    };
    this.ttsPreferencesRecoveryBusy = busy;
    this.publishPresentation();
  }

  scheduleTtsPresentationWarmup(): void {
    if (!this.session.active(this.session.scope().lifecycleToken) || !this.session.ready()) return;
    this.ttsPreparation.scheduleWarmup(this.ttsTransport?.coordinator !== undefined, (): ReaderTtsWarmupOwner => {
      const scope = this.session.scope();
      return {
        postFrame: (callback: () => void): void => this.session.uiContext().postFrameCallback(new ReaderUIFrameCallback(callback)),
        isMounted: (): boolean => this.session.mountedToken(scope.lifecycleToken) && this.sameBook(scope),
        isReady: (): boolean => this.session.active(scope.lifecycleToken) && this.session.ready(),
        initialize: (): Promise<boolean> => this.initializeTtsSession(scope.lifecycleToken),
      };
    });
  }

  initializeTtsSession(lifecycleToken: number, retry: boolean = false): Promise<boolean> {
    return this.ttsPreparation.initialize(retry, (): boolean => this.session.active(lifecycleToken),
      (): ReaderTtsPreparationIntent => this.bindTtsPreparation(lifecycleToken));
  }

  private bindTtsPreparation(lifecycleToken: number): ReaderTtsPreparationIntent {
    const scope = this.session.scope();
    const isOwnerCurrent = (): boolean => this.session.active(lifecycleToken) &&
      this.sameBook(scope);
    const owner = ReaderRuntimeOwner.current();
    const active = (): boolean => isOwnerCurrent() && this.ttsTransport === binding;
    const binding = this.ttsTransport ?? new ReaderTtsRuntimeBinding(owner,
      (progress: ReaderTtsProgressCommit): Promise<void> => this.commitTtsProgress(progress, lifecycleToken),
      (state: ReaderTtsState): void => { if (active()) this.publishTtsState(state); },
      (chapter: ReaderTtsChapterRef): Promise<ReaderTtsChapterAdvanceInput | undefined> => this.loadNextTtsChapter(chapter, lifecycleToken),
      { waitForLaunchMotion: this.controls.waitForLaunchMotion, hideMediaTitle: (): boolean => ReaderTtsPrivacyPreferences.isHidden(),
        onMediaRate: (rate: number): void => { if (active()) this.changeTtsRate(rate); },
        admitHostResume: (origin: ReaderTtsHostResumeOrigin): boolean => {
          if (!active()) return false;
          if (origin === 'interruptionResume') return !this.controls.autoPageActive() && this.ttsState.pauseReason !== 'user';
          if (this.controls.autoPageActive()) this.controls.stopAutoPage();
          return true;
        } });
    this.ttsTransport = binding;
    const coordinator = binding.coordinator;
    this.requireTtsConfigurationHost();
    return {
      probe: coordinator,
      isCurrent: (): boolean => isOwnerCurrent() && this.ttsTransport?.coordinator === coordinator,
      loadMetadata: (): Promise<void> => this.loadTtsPresentationMetadata(owner, coordinator, lifecycleToken),
      admitConfig: (config: ReaderTtsConfig | undefined): void => {
        this.ttsConfig = config;
        this.ttsEngine = config?.engine ?? 'system';
        this.publishPresentation();
        this.ttsConfigurationHost?.admitInitialConfig(config);
      },
      reportFailure: (stage: 'initial-rate' | 'initialization', error: Error): void => this.logTtsFailure(stage, error),
    };
  }

  private publishTtsState(state: ReaderTtsState): void {
    const wasAwake = this.ttsWindowAwakeRequested();
    this.ttsState = state;
    this.publishPresentation();
    this.view.observePrefetch();
    this.reconcileTtsWindowAwake(wasAwake);
    this.view.followPage(state);
    this.controls.onSpeechState(state);
  }

  private loadTtsPresentationMetadata(owner: ReaderRuntimeOwner, coordinator: ReaderTtsSessionCoordinator,
    lifecycleToken: number): Promise<void> {
    const scope = this.session.scope();
    const isCurrent = (): boolean => this.session.active(lifecycleToken) && this.ttsTransport?.coordinator === coordinator &&
      this.sameBook(scope);
    return this.ttsPreferences.refreshMetadata(isCurrent,
      (): Promise<void> => this.requireTtsConfigurationHost().refreshMetadata(),
      (): Promise<ReaderTtsVoiceOption[]> => owner.getTtsHost().listSystemVoices(),
      (message: string): void => hilog.error(0x5244, 'Reader', '%{private}s', message));
  }

  private admitTtsPreferences(input: ReaderTtsPreferenceAdmission, current: () => boolean): void {
    const acceptsVoice = !this.ttsPreferences.voiceChangePending();
    const acceptsMixing = !this.ttsPreferences.mixingChangePending();
    const next: ReaderTtsPreferencesSnapshot = { ...input.preferences,
      language: acceptsVoice ? input.language : this.preferences.language,
      person: acceptsVoice ? input.person : this.preferences.person,
      allowMixing: acceptsMixing ? input.preferences.allowMixing : this.preferences.allowMixing };
    this.ttsVoiceOptions = input.voices;
    this.applyPreferences(next, true);
    if (acceptsMixing) this.runSpeech('audio-session', async (speech: ReaderTtsSessionCoordinator): Promise<void> => {
      await speech.setAllowMixing(next.allowMixing);
    });
    if (acceptsVoice) {
      this.ttsTransport?.coordinator?.setVoiceForNextSpeech(next.language, next.person,
        (): boolean => current() && this.preferences.language === next.language && this.preferences.person === next.person);
      if (input.repairedVoice) this.ttsPreferences.accept({ voice: { language: next.language, person: next.person } });
    }
  }

  private applyPreferences(next: ReaderTtsPreferencesSnapshot, loaded: boolean): void {
    const previous = this.preferences;
    const wasAwake = this.ttsWindowAwakeRequested();
    this.preferences = next;
    this.publishPresentation();
    if (previous.followHighlight !== next.followHighlight) {
      if (next.followHighlight) this.view.followPage(this.ttsState);
      else this.view.retirePageFollow();
    }
    const speech = this.ttsTransport?.coordinator;
    if (loaded || previous.pauseOnInterruption !== next.pauseOnInterruption) speech?.setPauseOnInterruption(next.pauseOnInterruption);
    if (loaded || previous.backgroundPlayback !== next.backgroundPlayback) {
      speech?.setBackgroundPlayback(next.backgroundPlayback);
      if (!next.backgroundPlayback && !this.session.foreground()) {
        this.runSpeech('background pause', (speech: ReaderTtsSessionCoordinator): Promise<void> => speech.pauseForBackground());
      }
    }
    if (loaded || previous.failurePolicy !== next.failurePolicy) speech?.setFailurePolicy(next.failurePolicy);
    this.reconcileTtsWindowAwake(wasAwake);
  }

  private captureTtsPreferenceOwner(): () => boolean {
    const scope = this.session.scope();
    const coordinator = this.ttsTransport?.coordinator;
    return (): boolean => this.session.active(scope.lifecycleToken) && this.sameBook(scope) &&
      coordinator === this.ttsTransport?.coordinator;
  }

  private sameBook(scope: ReaderTtsPlaybackScope): boolean {
    const live = this.session.scope();
    return scope.sourceId === live.sourceId && scope.bookId === live.bookId;
  }

  toggleTts(): void { this.ttsPlayback.toggle(); }

  private ttsStartInput(page: ReaderTtsStartPage): ReaderTtsStartInput {
    return {
      chapter: this.ttsChapterRef(page.chapter),
      content: page.chapter.content,
      contentVersion: this.chapter.materializedContentVersion(),
      scalarPosition: page.startScalar,
      rate: this.ttsState.rate,
      pitch: 1,
      language: this.preferences.language,
      person: this.preferences.person,
      pauseOnInterruption: this.preferences.pauseOnInterruption,
      allowMixing: this.preferences.allowMixing,
      backgroundPlayback: this.preferences.backgroundPlayback,
      failurePolicy: this.preferences.failurePolicy,
      timerDurationMs: this.ttsTimerDurationMs(),
      bookTitle: this.session.bookTitle?.(),
      bookAuthor: this.session.bookAuthor?.(),
      coverUri: this.session.bookCoverUrl?.(),
    };
  }

  async auditionReaderTtsVoice(language: string, person: number): Promise<void> {
    const coordinator = this.ttsTransport?.coordinator;
    const lifecycle = this.session.scope().lifecycleToken;
    const sceneActive = this.session.active(lifecycle);
    const controlVisible = this.controls.controlVisible();
    const controlInput = this.controls.controlInputEnabled();
    const chromeOverlay = this.controls.chromeOverlayActive();
    const observing = READER_LAYOUT_DEBUG_BUILD && AppStorage.get<boolean>('readerLayoutInvariantAutomation') === true;
    if (observing) {
      hilog.info(0x5244, 'Reader', 'READER_VM_TTS_AUDITION_INPUT speech-owner scene=%{public}d visible=%{public}d input=%{public}d cover=%{public}d coordinator=%{public}d',
        Number(sceneActive), Number(controlVisible), Number(controlInput), Number(chromeOverlay), Number(coordinator !== undefined));
    }
    if (!sceneActive || !controlVisible || !controlInput || chromeOverlay) {
      throw new Error('当前阅读界面无法试听，请返回朗读配置后重试。');
    }
    if (coordinator === undefined) throw new Error('朗读服务尚未就绪，请重试。');
    const observe = observing ?
      (receipt: ReaderTtsAuditionReceipt): void => {
        hilog.info(0x5244, 'Reader', 'READER_VM_TTS_AUDITION %{public}s', JSON.stringify(receipt));
      } : undefined;
    const trace = observing ?
      (operationId: number, phase: ReaderTtsAuditionPhase): void => {
        hilog.info(0x5244, 'Reader', 'READER_VM_TTS_AUDITION_INPUT coordinator operation=%{public}d phase=%{public}s',
          operationId, phase);
      } : undefined;
    this.controls.pauseAutoPage();
    await coordinator.auditionVoice({ engine: this.ttsEngine, language, person, rate: this.ttsState.rate, pitch: 1,
      observe, trace });
    if (!this.session.active(lifecycle) && this.ttsTransport?.coordinator === coordinator) await coordinator.stopAudition();
  }

  stopReaderTtsAudition(): void {
    const coordinator = this.ttsTransport?.coordinator;
    if (coordinator === undefined) return;
    void coordinator.stopAudition().catch((error: Error): void => {
      hilog.warn(0x0000, 'ReaderTtsAudition', 'stop audition failed: %{private}s', error.message);
    });
  }

  stopTts(): void {
    this.view.retirePageFollow();
    this.controls.retireSpeechCapsule();
    this.ttsPlayback.cancelPending();
    this.runSpeech('stop', (owner: ReaderTtsSessionCoordinator): Promise<void> => owner.stop('user'));
  }

  /** Manual navigation invalidates the chapter-bound one-shot stop target. */
  clearTtsChapterEndTimer(): void {
    if (this.ttsTimerMode !== 'chapterEnd') return;
    this.changeTtsTimer(0, 0, 'off');
  }

  previousTtsUtterance(): void { this.runSpeech('previous', (owner: ReaderTtsSessionCoordinator): Promise<void> => owner.previous()); }
  nextTtsUtterance(): void { this.runSpeech('next', (owner: ReaderTtsSessionCoordinator): Promise<void> => owner.next()); }

  seekTtsUtterance(sliceIndex: number): void {
    this.runSpeech('seek', (owner: ReaderTtsSessionCoordinator): Promise<void> => owner.seek(sliceIndex));
  }

  private runSpeech(operation: string, action: (owner: ReaderTtsSessionCoordinator) => Promise<void>): void {
    const coordinator = this.ttsTransport?.coordinator;
    if (coordinator !== undefined) void action(coordinator).catch((error: Error): void => {
      if (this.ttsTransport?.coordinator === coordinator) this.logTtsFailure(operation, error);
    });
  }

  changeTtsRate(rate: number, onDeclined?: () => void): void {
    const normalized = Math.max(READER_TTS_RATE_MIN, Math.min(READER_TTS_RATE_MAX,
      Math.round(rate * READER_TTS_RATE_STEP_SCALE) / READER_TTS_RATE_STEP_SCALE));
    const coordinator = this.ttsTransport?.coordinator;
    if (coordinator === undefined) { onDeclined?.(); return; }
    const isConfigCurrent = this.ttsPreparation.beginConfiguration();
    const scope = this.session.scope();
    const current = (): boolean => this.session.active(scope.lifecycleToken) && this.sameBook(scope) &&
      this.ttsTransport?.coordinator === coordinator &&
      isConfigCurrent();
    void admitReaderTtsRate((rate: number): Promise<void> => coordinator.setRate(rate), normalized, this.ttsState.rate, {
      isCurrent: current,
      persistRate: (rate: number): Promise<void> => this.persistTtsConfig(rate),
      presentPendingReconciliation: (): boolean => {
        if (this.ttsConfigurationHost?.snapshot().selection.receipt.fact !== 'pendingReconciliation') return false;
        // A missing config reply may have committed. Retain the live rate
        // while the configuration owner reconciles the durable receipt.
        const snapshot = this.ttsConfigurationHost?.snapshot();
        if (snapshot !== undefined) this.projectTtsConfigurationRecovery(snapshot);
        return true;
      },
      declineRate: (): void => {
        onDeclined?.();
        this.notifyTtsConfigurationFailure('语速未能保存，请重试');
      },
      reportFailure: (error: Error): void => this.logTtsFailure('rate', error),
    });
  }

  changeTtsTimer(minutes: number, seconds: number, mode: ReaderTtsTimerMode = 'duration'): void {
    const limit = (value: number, max: number): number =>
      Number.isFinite(value) ? Math.max(READER_TTS_TIMER_MIN, Math.min(max, Math.trunc(value))) : 0;
    this.ttsTimerMinutes = mode === 'duration' ? limit(minutes, READER_TTS_TIMER_MAX_MINUTES) : 0;
    this.ttsTimerSeconds = mode === 'duration' ? limit(seconds, READER_TTS_TIMER_MAX_SECONDS) : 0;
    this.ttsTimerMode = mode === 'duration' && this.ttsTimerMinutes + this.ttsTimerSeconds === 0 ? 'off' : mode;
    this.publishPresentation();
    if (this.ttsState.chapterKey !== undefined) this.ttsTransport?.coordinator?.setTimer(this.ttsTimerDurationMs());
  }

  changeTtsAllowMixing(enabled: boolean): void {
    this.ttsPreferences.changeMixing(enabled, (accepted: boolean): Promise<boolean> => {
      const coordinator = this.ttsTransport?.coordinator;
      return coordinator === undefined ? Promise.resolve(true) : coordinator.setAllowMixing(accepted);
    }, (accepted: boolean): void => {
      this.preferences.allowMixing = accepted;
      this.publishPresentation();
    });
  }

  changeTtsBackgroundPlayback(enabled: boolean): void { this.setPreference({ backgroundPlayback: enabled }); }
  changeTtsKeepScreenOn(enabled: boolean): void { this.setPreference({ keepScreenOn: enabled }); }
  changeTtsFailurePolicy(policy: 'skip' | 'stop'): void { this.setPreference({ failurePolicy: policy }); }
  changeTtsFollowHighlight(enabled: boolean): void { this.setPreference({ followHighlight: enabled }); }
  changeTtsPauseOnInterruption(enabled: boolean): void { this.setPreference({ pauseOnInterruption: enabled }); }

  private setPreference(patch: ReaderTtsPreferencesPatch): void {
    if (!this.captureTtsPreferenceOwner()()) return;
    this.applyPreferences(mergeReaderTtsPreferencesPatch(this.preferences, patch), false);
    this.ttsPreferences.accept(patch);
  }

  changeTtsVoice(language: string, person: number): void {
    this.ttsPreferences.changeVoice(language, person, (option: ReaderTtsVoiceOption): Promise<boolean> => {
      const coordinator = this.ttsTransport?.coordinator;
      return coordinator === undefined ? Promise.resolve(true) : coordinator.setVoice(option.language, option.person);
    }, (option: ReaderTtsVoiceOption): void => {
      this.preferences.language = option.language;
      this.preferences.person = option.person;
      this.publishPresentation();
    });
  }

  private requireTtsConfigurationHost(): ReaderTtsConfigurationHost {
    if (this.ttsConfigurationHost !== undefined) return this.ttsConfigurationHost;
    const http = this.ttsTransport?.httpGateway;
    const config = this.ttsTransport?.gateway;
    const coordinator = this.ttsTransport?.coordinator;
    if (http === undefined || config === undefined || coordinator === undefined) {
      throw new Error('朗读服务正在初始化，请稍后重试');
    }
    const scope = this.session.scope();
    const current = (): boolean => this.session.active(scope.lifecycleToken) && this.sameBook(scope) &&
      this.ttsTransport?.coordinator === coordinator;
    const host = new ReaderTtsConfigurationHost({
      http, config, credentials: ReaderTtsCredentialStore.instance,
      coordinator: {
        stop: (reason: 'user'): Promise<void> => coordinator.stop(reason),
        probeAvailability: (isAdmitted: () => boolean): Promise<boolean> =>
          coordinator.probeConfigurationAvailability(isAdmitted),
      },
      isCurrent: current,
      fallbackConfig: (): ReaderTtsConfig => ({ engine: this.ttsEngine,
        rate: readerTtsCoreRateForMultiplier(this.ttsState.rate),
        ratePercent: readerTtsRatePercentForMultiplier(this.ttsState.rate),
        pitch: this.ttsConfig?.pitch ?? 0, followSys: this.ttsConfig?.followSys ?? false }),
      publish: (snapshot: ReaderTtsConfigurationSnapshot): void => {
        if (!current() || this.ttsConfigurationHost !== host) return;
        this.ttsConfig = snapshot.config;
        this.ttsEngine = snapshot.config?.engine ?? 'system';
        this.ttsHttpEngines = snapshot.engines;
        // Configuration receipts are independent from formal speech state.
        this.projectTtsConfigurationRecovery(snapshot);
      },
      log: (message: string): void => hilog.error(0x5244, 'Reader', '%{private}s', message),
    }, this.ttsConfig, this.ttsHttpEngines);
    this.ttsConfigurationHost = host;
    return host;
  }

  retryTtsConfigurationMetadataOnOpen(): void {
    const host = this.ttsConfigurationHost;
    if (host === undefined) return;
    const metadata = host.snapshot().metadata;
    if (metadata.canRetry && (metadata.fact === 'failed' || metadata.fact === 'refreshFailed')) {
      // Reopening the existing configuration layer retries only its read.
      // It never replays a durable save or restarts formal playback.
      void host.refreshMetadata();
    }
  }

  private projectTtsConfigurationRecovery(snapshot: ReaderTtsConfigurationSnapshot): void {
    const lifecycleToken = this.session.scope().lifecycleToken;
    const feedbackCurrent = (): boolean => this.session.active(lifecycleToken) && this.controls.controlInputEnabled();
    const metadataFailed = snapshot.metadata.fact === 'failed' || snapshot.metadata.fact === 'refreshFailed';
    this.ttsConfigurationLoading = !snapshot.metadata.hasValue && snapshot.metadata.fact === 'loading';
    this.ttsConfigurationLoadFailed = !snapshot.metadata.hasValue && metadataFailed;
    this.publishPresentation();
    if (metadataFailed && snapshot.metadata.hasValue && !this.ttsConfigurationMetadataFailed &&
      snapshot.notice === undefined && snapshot.durable.receipt.fact !== 'pendingReconciliation' &&
      snapshot.selection.receipt.fact !== 'pendingReconciliation' && this.controls.preferenceModule() === 'tts') {
      this.transientFeedback.show(() => this.session.uiContext(), { message: '朗读配置刷新失败，当前配置已保留' },
        feedbackCurrent);
    }
    this.ttsConfigurationMetadataFailed = metadataFailed;
    const pending = snapshot.durable.receipt.fact === 'pendingReconciliation' ||
      snapshot.selection.receipt.fact === 'pendingReconciliation';
    const message = pending ? '配置操作结果尚未确认，请核对当前配置；确认前不会重复提交。' : '';
    if (message !== this.ttsConfigurationRecovery.message) {
      this.ttsConfigurationRecovery = { message, visible: pending, canRetry: pending,
        generation: this.ttsConfigurationRecovery.generation + 1 };
      this.publishPresentation();
    }
    if (!pending && snapshot.notice !== undefined && snapshot.notice !== this.ttsConfigurationNotice) {
      const message = snapshot.durable.receipt.fact === 'confirmedRefreshFailed' ?
        (snapshot.durable.value?.kind === 'http-delete' ? '配置已删除，列表刷新失败，请重新打开设置刷新列表' :
          '配置已保存，列表刷新失败，请重新打开设置刷新列表') : '配置已保存，当前引擎暂不可用，请检查朗读设置';
      this.transientFeedback.show(() => this.session.uiContext(), { message }, feedbackCurrent);
    }
    this.ttsConfigurationNotice = snapshot.notice;
  }

  openTtsConfigurationRecovery(generation: number): void {
    if (!this.session.active(this.session.scope().lifecycleToken) || !this.controls.controlInputEnabled() ||
      generation !== this.ttsConfigurationRecovery.generation || !this.ttsConfigurationRecovery.visible) return;
    this.controls.openTtsConfiguration();
    // Viewing the original configuration never repeats or confirms its write.
  }

  private notifyTtsConfigurationFailure(message: string): void {
    const lifecycleToken = this.session.scope().lifecycleToken;
    const snapshot = this.ttsConfigurationHost?.snapshot();
    if (snapshot !== undefined) {
      this.projectTtsConfigurationRecovery(snapshot);
      if (this.ttsConfigurationRecovery.visible || snapshot.notice !== undefined) return;
    }
    this.transientFeedback.show(() => this.session.uiContext(), { message, tone: 'error' }, (): boolean =>
      this.session.active(lifecycleToken) && this.controls.controlInputEnabled());
  }

  changeTtsEngine(engine: string): Promise<void> {
    return this.runConfiguration((config: ReaderTtsConfigurationHost): Promise<void> => config.changeEngine(engine),
      '朗读引擎未能切换，请检查配置后重试');
  }

  saveHttpTtsEngine(draft: ReaderTtsConfigurationDraft): Promise<void> {
    return this.runConfiguration((config: ReaderTtsConfigurationHost): Promise<void> => config.save(draft),
      '在线朗读配置未能保存，请检查输入后重试');
  }

  deleteHttpTtsEngine(id: number): Promise<void> {
    return this.runConfiguration((config: ReaderTtsConfigurationHost): Promise<void> => config.delete(id),
      '在线朗读配置未能删除，请重试');
  }

  private runConfiguration(action: (config: ReaderTtsConfigurationHost) => Promise<void>, message: string): Promise<void> {
    const lifecycle = this.session.scope().lifecycleToken;
    return this.ttsPreparation.configure(action,
      (run: (config: ReaderTtsConfigurationHost) => Promise<void>): Promise<void> => run(this.requireTtsConfigurationHost()),
      (): boolean => this.session.active(lifecycle), (): void => this.notifyTtsConfigurationFailure(message));
  }

  private persistTtsConfig(rate: number): Promise<void> {
    return this.requireTtsConfigurationHost().persistRate(readerTtsCoreRateForMultiplier(rate), readerTtsRatePercentForMultiplier(rate));
  }

  private async commitTtsProgress(progress: ReaderTtsProgressCommit, lifecycleToken: number): Promise<void> {
    const chapter = this.progress.chapter();
    const selectionToken = this.session.scope().selectionToken;
    const isCurrent = (): boolean => {
      if (!this.session.progressAllowed(lifecycleToken)) return false;
      const scope = this.session.scope();
      return scope.sourceId === progress.chapter.sourceId && scope.bookId === progress.chapter.bookId &&
        this.progress.chapter() === chapter && scope.selectionToken === selectionToken;
    };
    if (chapter === undefined || !isCurrent() ||
      progress.chapter.chapterIndex !== chapter.chapterIndex || progress.chapter.bodyVersion !== chapter.bodyVersion ||
      progress.chapter.processingVersion !== chapter.processingVersion) return;
    const scalarCount = this.progress.scalarCount();
    const offset = Math.max(0, Math.min(scalarCount, progress.charEnd));
    const intent = this.progress.intent(chapter,
      new CoreReadingAnchor(chapter.chapterIndex, offset, scalarCount === 0 ? 0 : offset / scalarCount,
        chapter.bodyVersion, chapter.processingVersion), this.progress.layout(),
      isCurrent, (stored: LocalReadingProgress): void => {
        this.progress.admit(stored);
        if (!isCurrent()) return;
        this.lastTtsCommittedProgress = this.progress.accepted();
        this.lastTtsCommittedChapter = chapter;
        this.lastTtsCommittedSelectionToken = selectionToken;
      });
    try {
      await this.progress.commit(intent);
    } catch (error) {
      if (!isCurrent()) return;
      this.logTtsFailure('progress', error as Error);
    }
  }

  private loadNextTtsChapter(
    current: ReaderTtsChapterRef,
    lifecycleToken: number,
  ): Promise<ReaderTtsChapterAdvanceInput | undefined> {
    if (!this.session.active(lifecycleToken)) return Promise.resolve(undefined);
    const scope = this.session.scope();
    if (current.sourceId !== scope.sourceId || current.bookId !== scope.bookId ||
      current.chapterIndex !== this.ttsState.chapterIndex) return Promise.resolve(undefined);
    if (this.ttsTimerMode === 'chapterEnd') return Promise.resolve(undefined);
    return loadNextReaderTtsChapter(this.chapter.window(), {
      capture: (): ReaderTtsChapterAdvanceLease => {
        const owner = this.chapter.captureAdvanceSelection(this.ttsState);
        return {
          current: (): boolean => {
            if (!this.session.active(lifecycleToken)) return false;
            const live = this.session.scope();
            return current.sourceId === live.sourceId && current.bookId === live.bookId &&
              owner.sessionGeneration === this.ttsState.sessionGeneration &&
              owner.positionGeneration === (this.ttsState.positionGeneration ?? 0) && current.chapterIndex === this.ttsState.chapterIndex;
          },
          select: (target: number, firstRange?: ReaderTtsChapterAdvanceRange): boolean => {
            if (!owner.isCurrent()) return false;
            const alignContinuous = firstRange !== undefined && this.preferences.followHighlight && this.chapter.continuous();
            const offset = alignContinuous ? firstRange?.charStart ?? 0 : 0;
            owner.select(target, offset);
            return alignContinuous;
          },
        };
      },
      hydrateCatalogIfNeeded: (): Promise<void> | undefined => this.chapter.hydrateCatalogForNext(current.chapterIndex),
      nextChapterIndex: (): number | undefined => this.chapter.nextChapterIndex(current.chapterIndex),
      load: (target: number, isCurrent: () => boolean): Promise<ReadingSessionChapter> => this.chapter.load(target, isCurrent),
      admit: (chapter: ReadingSessionChapter): void => this.chapter.admitContentVersion(chapter),
      chapterRef: (chapter: ReadingSessionChapter): ReaderTtsChapterRef => this.ttsChapterRef(chapter),
    });
  }

  private ttsChapterRef(chapter: ReadingSessionChapter): ReaderTtsChapterRef {
    return {
      sourceId: this.session.scope().sourceId,
      bookId: chapter.bookId,
      chapterIndex: chapter.chapterIndex,
      chapterTitle: chapter.chapterTitle,
      bodyVersion: chapter.bodyVersion, processingVersion: chapter.processingVersion,
    };
  }

  private ttsTimerDurationMs(): number | undefined {
    if (this.ttsTimerMode !== 'duration') return undefined;
    const seconds = this.ttsTimerMinutes * 60 + this.ttsTimerSeconds;
    return seconds > 0 ? seconds * 1000 : undefined;
  }

  logTtsFailure(operation: string, error: Error): void {
    hilog.error(0x5244, 'Reader', '%{private}s', `Reader TTS ${operation} failed: ${error.message}`);
    this.ttsState = { ...this.ttsState, errorMessage: error.message || ('TTS ' + operation + ' failed') };
    this.publishPresentation();
  }

  stopTtsOnScreenOff(): void {
    this.runSpeech('screen-off stop', (owner: ReaderTtsSessionCoordinator): Promise<void> => owner.stop('screenOff'));
  }

  ttsWindowAwakeRequested(): boolean {
    return this.preferences.keepScreenOn && (this.ttsState.status === 'preparing' ||
      this.ttsState.status === 'playing' || this.ttsState.status === 'resuming');
  }

  private reconcileTtsWindowAwake(previous: boolean): void {
    if (previous === this.ttsWindowAwakeRequested()) return;
    const current = this.captureTtsPreferenceOwner();
    void this.view.applyWindowPolicy()
      .catch((error: Error): void => { if (current()) this.logTtsFailure('window-policy', error); });
  }
}
