import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import {
  readerControlTtsPlaybackLabel, readerControlTtsStatusLabel, readerControlTtsTwoDigits,
  readerControlTtsTimerSummary, readerControlTtsTimerCaption, readerControlTtsVoiceLabel,
  readerControlTtsMinimumFacts, sampleReaderTtsTextMinimum, readerTtsTimerCardLayout,
  type ReaderTtsTimerCardLayout, type ReaderTtsMinimumFacts, type ReaderTtsMinimumProfile, type ReaderTtsTextMinimum,
} from './ReaderControlTtsMinimum';
import {
  readerControlModuleProfileMatches, readerControlModuleFactsMatch,
  type ReaderControlPreparedModuleProfile, type ReaderControlModuleFacts,
} from './ReaderControlMinimumMeasurement';
import { ReaderControlTtsConfigSection } from './ReaderControlTtsDetailSection';
import {
  nextQuickTimerPreset, nextSteppedTimer, nextTtsIslandTimerPreset, ttsControlText, ttsFieldLabel,
  ttsHasActiveQueue, ttsIsActivelySpeaking,
} from './ReaderControlTtsFormatting';
import {
  ReaderTtsConfigurationFocusFrame,
  type ReaderControlTtsField, type ReaderControlTtsSection, type ReaderControlTtsToggle,
  type ReaderTtsInlineConfigurationGeometry,
} from './ReaderControlTtsModifiers';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { PathShape } from '@ohos.arkui.shape';
import {
  createReaderControlMorphScroll, observeReaderControlMorphScroll, readerControlMorphScrollTranslation,
  readerControlMorphScrollExtent, readerControlMorphScrollAllowsNative, readerControlMorphScrollPath,
  type ReaderControlMorphScrollPath, type ReaderControlMorphScrollState,
} from './ReaderControlMorphScroll';
import {
  READER_TTS_RATE_MAX, READER_TTS_RATE_MIN,
  READER_TTS_TIMER_DEFAULT_MINUTES, type ReaderTtsState, type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import type { ReaderTtsWaveformSample } from './ReaderTtsWaveformModel';
import type { ReaderTtsConfigField } from '../presentation/ReaderTtsConfigOptions';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import type { ReaderControlForm } from './ReaderControlSessionState';
import type { ReaderControlModuleMeasurer } from './ReaderLayoutGeometry';
import {
  readerControlPlaybackProfileMatches,
  type ReaderControlPlaybackProfileReader, type ReaderControlPlaybackProfileReceipt,
} from './ReaderControlPlaybackProfile';
import { readerSessionMorphActorId, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';
import { readerControlUnit } from './ReaderControlActorGeometry';
import {
  sampleReaderControlTts, readerControlPlaybackSourceKind,
  type ReaderControlTtsFrame, type ReaderControlTransportKind, type ReaderControlPlaybackMeasuredRect,
} from './ReaderControlPlaybackGeometry';
import {
  sampleReaderControlMotionPresentation, ReaderControlMotionPathCache, type ReaderControlMotionPresentation,
} from './ReaderControlMotionPresentation';
import { ReaderControlTtsIslandPanel, ReaderControlTtsIslandStrip } from './ReaderControlTtsIslandPanel';
import { ReaderControlTtsMoreSheet } from './ReaderControlTtsMoreSheet';
import {
  ReaderControlTtsPlaybackSection, ReaderControlTtsSpeedSection, ReaderControlTtsTimerSection,
} from './ReaderControlTtsFullSections';
import {
  ReaderControlTtsInlineOverlay, ReaderControlTtsManagerOverlay, ReaderTtsConfigController,
} from './ReaderControlTtsConfigHost';
import {
  buildTtsActorMeasurementScope, computeTtsMeasuredMorphRect, computeTtsOutlineOpacity,
  computeTtsPendingSettled, computeTtsSharedClipPath, computeTtsTimerPresetUpdate,
  createTtsMinimumMeasurerBundle, isTtsMeasuredActorCurrent, isTtsQuickMinimumScrollPresentation,
  roundTtsRate, sharedTtsScrollTranslation, stepTtsMorphScroll, type ReaderTtsMeasurerTicketState,
} from './ReaderControlTtsMotionHelpers';

let ttsConfigurationFocusSequence = 0;

/** Make v17 redraw on persistent Playback/Timer/Speed actors.
 * All actors consume the production Runtime's one p. Header, grabber, shell and whole visibility are
 * intentionally absent here. Business commands remain supplied by the owner. */
@Component
export struct ReaderControlTtsContent {
  @StorageLink('readerAppScheme') @Watch('reportMorphActor') private appScheme: string = 'day';
  @StorageLink('readerWindowMetricsRevision') @Watch('onWindowMetricsChanged') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) && isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  // Pure retained source projections have no Scroll, IDs, callbacks or modal hosts.
  @Prop fixedIsland: boolean = false;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop @Watch('onPreparedMinimumChanged') preparedMinimum: ReaderControlPreparedModuleProfile | undefined = undefined;
  @Prop preparedMinimumRequired: boolean = false;
  onMinimumFactsChanged: (identity: string, facts: ReaderControlModuleFacts) => void =
    (_identity: string, _facts: ReaderControlModuleFacts): void => {};
  @Prop @Watch('onSourceMinimumChanged') sourceMinimum: ReaderControlPlaybackProfileReceipt | undefined = undefined;
  @Prop @Watch('onSourceMinimumChanged') sourceMinimumIdentity: string = '';
  @Prop @Watch('onSourceMinimumChanged') sourceMinimumKey: string = '';
  @Prop @Watch('onSourceMinimumChanged') sourceMinimumMetricsRevision: number = -1;
  @Prop frozenWaveformSample: ReaderTtsWaveformSample | undefined = undefined;
  @Prop reduceMotion: boolean = false;
  @Prop waveformActive: boolean = true;
  @Prop @Watch('onSourceDetachedChanged') sourceDetached: boolean = false;
  @Prop sourceHandoffPending: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  onMorphActorRetired: (generation: number, actorId: string) => void = (_generation: number, _actorId: string): void => {};
  onMorphActorVisible: (kind: ReaderSessionMorphSourceKind) => void =
    (_kind: ReaderSessionMorphSourceKind): void => {};

  private adoptedPrepared: ReaderControlPreparedModuleProfile | undefined = undefined;
  private presentationPrepared(): ReaderControlPreparedModuleProfile | undefined {
    const current = this.preparedMinimum;
    if (current !== undefined && current.identity === this.minimumIdentity && current.key === this.minimumKey &&
      readerControlModuleProfileMatches(current.moduleData, 'tts') && readerControlModuleFactsMatch(current.facts, 'tts')) return current;
    const adopted = this.adoptedPrepared;
    return this.preparedMinimumRequired && adopted !== undefined &&
      readerControlModuleProfileMatches(adopted.moduleData, 'tts') && readerControlModuleFactsMatch(adopted.facts, 'tts') ? adopted : undefined;
  }
  private preparedProfile(): ReaderTtsMinimumProfile | undefined { return this.presentationPrepared()?.moduleData.tts; }
  private displayTimerMode(): ReaderTtsTimerMode { return this.displayedFacts()?.viewTimerMode ?? this.timerMode; }
  private displayTimerMinutes(): number { return this.displayedFacts()?.viewTimerMinutes ?? this.timerMinutes; }
  private displayTimerSeconds(): number { return this.displayedFacts()?.viewTimerSeconds ?? this.timerSeconds; }
  private displayTimerDigits(minutes: boolean): string {
    const displayed = this.displayedFacts();
    return displayed === undefined ? this.twoDigits(minutes ? this.timerMinutes : this.timerSeconds) :
      minutes ? displayed.minutes : displayed.seconds;
  }
  private displayHasActiveQueue(): boolean { return ttsHasActiveQueue(this.displayState()); }
  private displayError(): string { return this.displayState().errorMessage ?? ''; }
  private displayState(): ReaderTtsState { return this.displayedFacts()?.readViewState() ?? this.state; }
  private displayedFacts(): ReaderTtsMinimumFacts | undefined {
    if (this.sourceOnly !== 'none' && this.sourceMinimumCurrent()) return this.sourceMinimum?.data.ttsFacts;
    const facts = this.preparedMinimumRequired && this.preparedProfile() !== undefined ? this.presentationPrepared()?.facts.tts : undefined;
    return this.fixedIsland && facts?.online !== this.onlineServicePage() ? undefined : facts;
  }
  private adoptedPreparedKey: string = '';
  private onPreparedMinimumChanged(): void {
    if (!this.preparedMinimumRequired) { this.onMinimumKeyChanged(); return; }
    const prepared = this.preparedMinimum;
    if (prepared === undefined || prepared.identity !== this.minimumIdentity || prepared.key !== this.minimumKey ||
      !readerControlModuleProfileMatches(prepared.moduleData, 'tts') || !readerControlModuleFactsMatch(prepared.facts, 'tts')) return;
    this.adoptedPrepared = prepared;
    this.settlePendingRate();
    const adopted = `${prepared.identity}|${prepared.key}`;
    if (adopted === this.adoptedPreparedKey) return;
    this.adoptedPreparedKey = adopted;
    this.onMinimumKeyChanged();
  }
  private currentInputEnabled(): boolean {
    return (!this.preparedMinimumRequired || this.presentationPrepared()?.ownerCurrent?.() === true) &&
      this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }
  private onSourceDetachedChanged(): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached) return;
    const measured = this.form === 'full' ? this.fullMeasurement : this.quickMeasurement;
    if (measured === undefined || measured.width <= 0 || measured.height <= 0) return;
    this.reportMorphActor();
    this.onMorphActorVisible(readerControlPlaybackSourceKind('tts', this.form));
  }
  private reportActorVisible(full: boolean, visible: boolean, ratio: number): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached || !visible || ratio <= 0 ||
      (this.form === 'full') !== full) return;
    this.reportMorphActor();
    this.onMorphActorVisible(readerControlPlaybackSourceKind('tts', this.form));
  }

  @Prop moreSheetMode: boolean = false;
  @Prop fontScale: number = 1;
  @Prop chapterTitle: string = '';
  onOpenMore: () => void = (): void => {};
  @State private moreAuditionVoiceKey: string = '';
  @Prop @Watch('onMotionChanged') motionProgress: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop expandedLayout: boolean = false;
  @Prop @Watch('onMotionChanged') interactionEnabled: boolean = true;
  inputCurrent?: () => boolean;
  editorInputCurrent?: () => boolean;
  @Prop @Watch('reportMorphActor') form: ReaderControlForm = 'quick';
  @Prop @Watch('onMinimumIdentityChanged') minimumIdentity: string = '';
  @Prop @Watch('onPreparedMinimumChanged') minimumKey: string = '';
  onMinimumMeasurerReady: (identity: string, measurer: ReaderControlModuleMeasurer | undefined,
    profileReader?: ReaderControlPlaybackProfileReader) => void =
    (_identity: string, _measurer: ReaderControlModuleMeasurer | undefined,
      _profileReader?: ReaderControlPlaybackProfileReader): void => {};
  @Prop @Watch('onMinimumInputsChanged') state: ReaderTtsState;
  @Prop @Watch('onMinimumInputsChanged') timerMode: ReaderTtsTimerMode = 'duration';
  @Prop @Watch('onMinimumInputsChanged') timerMinutes: number = READER_TTS_TIMER_DEFAULT_MINUTES;
  @Prop @Watch('onMinimumInputsChanged') timerSeconds: number = 0;
  @Prop followHighlight: boolean = true;
  @Prop pauseOnInterruption: boolean = true;
  @Prop @Watch('onMinimumInputsChanged') allowMixing: boolean = false;
  @Prop backgroundPlayback: boolean = true;
  @Prop keepScreenOn: boolean = false;
  @Prop @Watch('onMinimumInputsChanged') failurePolicy: 'skip' | 'stop' = 'stop';
  @Prop @Watch('onEngineChanged') engine: string = 'system';
  @Prop @Watch('onMinimumInputsChanged') httpEngines: ReaderHttpTtsConfig[] = [];
  @Prop configurationRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Prop configurationLoading: boolean = false;
  @Prop configurationLoadFailed: boolean = false;
  @Prop @Watch('onMinimumInputsChanged') voiceOptions: ReaderTtsVoiceOption[] = [];
  @Prop @Watch('onMinimumInputsChanged') language: string = 'zh-CN';
  @Prop @Watch('onMinimumInputsChanged') person: number = 0;
  @Prop @Watch('requestConfigurationDismiss') dismissTemporaryRevision: number = 0;
  onTemporaryLayerChange: (active: boolean) => void = (_active: boolean): void => {};
  onToggle: () => void = (): void => {};
  onStop: () => void = (): void => {};
  onPrevious: () => void = (): void => {};
  onNext: () => void = (): void => {};
  onSeek: (sliceIndex: number) => void = (_sliceIndex: number): void => {};
  onTimerChange: (minutes: number, seconds: number, mode?: ReaderTtsTimerMode) => void =
    (_minutes: number, _seconds: number, _mode?: ReaderTtsTimerMode): void => {};
  onRateChange: (rate: number, onDeclined?: () => void) => void =
    (_rate: number, onDeclined?: () => void): void => { onDeclined?.(); };
  onFollowHighlightChange: (enabled: boolean) => void = (_enabled: boolean): void => {};
  onPauseOnInterruptionChange: (enabled: boolean) => void = (_enabled: boolean): void => {};
  onAllowMixingChange: (enabled: boolean) => void = (_enabled: boolean): void => {};
  onBackgroundPlaybackChange: (enabled: boolean) => void = (_enabled: boolean): void => {};
  onKeepScreenOnChange: (enabled: boolean) => void = (_enabled: boolean): void => {};
  onFailurePolicyChange: (policy: 'skip' | 'stop') => void = (_policy: 'skip' | 'stop'): void => {};
  onVoiceAudition: (language: string, person: number) => Promise<void> =
    (_language: string, _person: number): Promise<void> => Promise.resolve();
  onAuditionStop: () => void = (): void => {};
  onVoiceChange: (language: string, person: number) => void =
    (_language: string, _person: number): void => {};
  onEngineChange: (engine: string) => Promise<void> = (_engine: string): Promise<void> => Promise.resolve();
  onHttpEnginePut: (config: ReaderTtsConfigurationDraft) => Promise<void> =
    (_config: ReaderTtsConfigurationDraft): Promise<void> => Promise.resolve();
  onHttpEngineDelete: (id: number) => Promise<void> = (_id: number): Promise<void> => Promise.resolve();
  onMorphActorMeasured: (kind: ReaderSessionMorphSourceKind, left: number, top: number,
    width: number, height: number) => void =
    (_kind: ReaderSessionMorphSourceKind, _left: number, _top: number, _width: number, _height: number): void => {};
  @State @Watch('onMinimumInputsChanged') private ratePreview: number = -1;
  private committedSliderRate: number = -1;
  private rateInputGeneration: number = 0;
  @State private pendingRate: number = -1;
  private committedSliderSeek: number = -1;
  @State private configField: ReaderTtsConfigField | 'manage' | '' = '';
  @State private configIdentity: string = '';
  @State private configOverlayVisible: boolean = false;
  @State private inlineConfigurationGeometry: ReaderTtsInlineConfigurationGeometry | undefined = undefined;
  @State private managerBusy: boolean = false;
  @State @Watch('onMinimumInputsChanged') private serviceTab: string = '';
  @State private serviceBusy: boolean = false;
  @State private measuredPlaybackErrorHeight: number = 42;
  private serviceGeneration: number = 0;
  private cachedOnlinePage: boolean = false;
  private readonly configFocusId: string = `reader-tts-config:${++ttsConfigurationFocusSequence}`;
  private readonly configController: ReaderTtsConfigController = new ReaderTtsConfigController({
    configFocusId: this.configFocusId,
    getUIContext: (): UIContext => this.getUIContext(),
    getSourceOnly: (): 'none' | 'quick' | 'full' => this.sourceOnly,
    isFixedIsland: (): boolean => this.fixedIsland,
    isFullInput: (): boolean => this.fullInput(),
    isCurrentInputEnabled: (): boolean => this.currentInputEnabled(),
    isEditorInputCurrent: (): boolean | undefined => this.editorInputCurrent?.(),
    isOnlineServicePage: (): boolean => this.onlineServicePage(),
    getHostActorId: (): string => this.actorId(false),
    getEngine: (): string => this.engine,
    getHttpEngines: (): ReaderHttpTtsConfig[] => this.httpEngines,
    getVoiceOptions: (): ReaderTtsVoiceOption[] => this.voiceOptions,
    getLanguage: (): string => this.language,
    getPerson: (): number => this.person,
    getAllowMixing: (): boolean => this.allowMixing,
    getFailurePolicy: (): 'skip' | 'stop' => this.failurePolicy,
    getConfigField: (): ReaderTtsConfigField | 'manage' | '' => this.configField,
    setConfigField: (value: ReaderTtsConfigField | 'manage' | ''): void => { this.configField = value; },
    getConfigIdentity: (): string => this.configIdentity,
    setConfigIdentity: (value: string): void => { this.configIdentity = value; },
    getConfigOverlayVisible: (): boolean => this.configOverlayVisible,
    setConfigOverlayVisible: (value: boolean): void => { this.configOverlayVisible = value; },
    setInlineGeometry: (value: ReaderTtsInlineConfigurationGeometry | undefined): void => { this.inlineConfigurationGeometry = value; },
    getManagerBusy: (): boolean => this.managerBusy,
    setManagerBusy: (busy: boolean): void => { this.managerBusy = busy; },
    onTemporaryLayerChange: (active: boolean): void => this.onTemporaryLayerChange(active),
    onAuditionStop: (): void => this.onAuditionStop(),
    onVoiceAudition: (language: string, person: number): Promise<void> => this.onVoiceAudition(language, person),
    onEngineChange: (engine: string): Promise<void> => this.onEngineChange(engine),
    onAllowMixingChange: (enabled: boolean): void => this.onAllowMixingChange(enabled),
    onFailurePolicyChange: (policy: 'skip' | 'stop'): void => this.onFailurePolicyChange(policy),
    onVoiceChange: (language: string, person: number): void => this.onVoiceChange(language, person),
  });
  @State private scrollMotion: ReaderControlMorphScrollState = createReaderControlMorphScroll();
  @Prop fullViewportHeight: number = 666;
  private readonly scroller: Scroller = new Scroller();
  private minimumQuickScrollOffset: number = 0;
  private minimumScrollPath: ReaderControlMorphScrollPath | undefined = undefined;
  private minimumLastProgress: number = 0;
  private quickMeasurement: ReaderControlPlaybackMeasuredRect | undefined = undefined;
  private fullMeasurement: ReaderControlPlaybackMeasuredRect | undefined = undefined;
  private quickMeasurementScope: string = '';
  private fullMeasurementScope: string = '';
  private fullMeasurementScrollOffset: number = 0;
  private islandMeasurementScrollOffset: number = 0;
  private cachedProgress: number = -1;
  private cachedWidth: number = -1;
  private cachedRate: number = -1;
  private cachedSeek: number = -1;
  private cachedFrame: ReaderControlTtsFrame = sampleReaderControlTts(0, 286);
  private cachedMinimumKey: string = '';
  private cachedMinimumProfile: ReaderTtsMinimumProfile | undefined = undefined;
  private cachedTextMinimumProfile: ReaderTtsMinimumProfile | undefined = undefined;
  private cachedTextMinimumProgress: number = -1;
  private cachedTextMinimum: ReaderTtsTextMinimum | undefined = undefined;
  private minimumProfiles: Map<string, ReaderTtsMinimumProfile> = new Map<string, ReaderTtsMinimumProfile>();
  private minimumTicketState: ReaderTtsMeasurerTicketState = { ticket: '' };
  private minimumMeasurer: ReaderControlModuleMeasurer | undefined = undefined;
  private registeredMinimumIdentity: string = '';

  private minimumFacts(): ReaderTtsMinimumFacts {
    return readerControlTtsMinimumFacts({ state: this.state, timerMode: this.timerMode, timerMinutes: this.timerMinutes,
      timerSeconds: this.timerSeconds, failurePolicy: this.failurePolicy, allowMixing: this.allowMixing, engine: this.engine,
      httpEngines: this.httpEngines, voiceOptions: this.voiceOptions, language: this.language, person: this.person,
      ratePreview: this.ratePreview, serviceTab: this.serviceTab });
  }

  private publishMinimumMeasurer(): void {
    if (!this.configController.isMounted || this.sourceOnly !== 'none' || this.minimumIdentity.length === 0) return;
    const identity = this.minimumIdentity, facts = this.minimumFacts();
    if (this.preparedMinimumRequired) { this.onMinimumFactsChanged(identity, { module: 'tts', tts: facts }); return; }
    const bundle = createTtsMinimumMeasurerBundle(
      this.getUIContext(), facts, this.minimumProfiles, this.minimumTicketState,
      (): string => this.minimumKey, (): number => this.measuredPlaybackErrorHeight,
      (measurer: ReaderControlModuleMeasurer): boolean =>
        this.configController.isMounted && this.sourceOnly === 'none' && identity === this.minimumIdentity && this.minimumMeasurer === measurer,
    );
    this.registeredMinimumIdentity = identity;
    this.minimumMeasurer = bundle.measurer;
    this.onMinimumMeasurerReady(identity, bundle.measurer, bundle.profileReader);
  }

  private sourceMinimumCurrent(): boolean {
    if (this.sourceMinimumIdentity.length === 0) return this.sourceMinimum === undefined &&
      this.sourceMinimumKey.length === 0 && this.sourceMinimumMetricsRevision < 0;
    return this.sourceMinimumMetricsRevision === this.readerWindowMetricsRevision &&
      readerControlPlaybackProfileMatches(this.sourceMinimum, 'tts', this.sourceMinimumIdentity,
        this.sourceMinimumKey, this.sourceMinimumMetricsRevision);
  }
  private onSourceMinimumChanged(): void { this.cachedProgress = -1; }
  private selectedMinimum(): ReaderTtsMinimumProfile | undefined {
    if (this.sourceOnly === 'none') return this.preparedMinimumRequired ? this.preparedProfile() : this.preparedProfile() ?? this.minimumProfiles.get(this.minimumKey);
    return this.sourceMinimumCurrent() ? this.sourceMinimum?.data.tts : undefined;
  }
  private textMinimum(): ReaderTtsTextMinimum | undefined {
    const profile = this.selectedMinimum();
    const progress = this.p();
    if (profile !== this.cachedTextMinimumProfile || progress !== this.cachedTextMinimumProgress) {
      this.cachedTextMinimumProfile = profile;
      this.cachedTextMinimumProgress = progress;
      this.cachedTextMinimum = profile === undefined ? undefined : sampleReaderTtsTextMinimum(profile, progress);
    }
    return this.cachedTextMinimum;
  }
  private onMinimumIdentityChanged(): void { if (this.sourceOnly === 'none') this.publishMinimumMeasurer(); }
  private onMinimumInputsChanged(): void {
    if (this.sourceOnly !== 'none') { this.cachedProgress = -1; return; }
    this.settlePendingRate();
    this.cachedProgress = -1;
    this.publishMinimumMeasurer();
  }
  private onWindowMetricsChanged(): void {
    if (this.sourceOnly !== 'none') { this.cachedProgress = -1; return; }
    this.onMinimumInputsChanged();
    const field = this.configField;
    if (this.fixedIsland || !this.configController.isMounted || field === '' || field === 'manage') return;
    const identity = this.configIdentity;
    this.getUIContext().postFrameCallback(new ReaderTtsConfigurationFocusFrame((): void => {
      if (this.configController.isMounted && this.configIdentity === identity) {
        this.configController.captureInlineGeometry(field);
      }
    }));
  }
  private onMinimumKeyChanged(): void {
    this.cachedProgress = -1;
    if (this.configController.isMounted) this.syncMorphScroll();
    if (this.sourceOnly !== 'none' || !this.configController.isMounted || this.minimumIdentity.length === 0 ||
      this.minimumKey.length === 0) return;
    const identity = this.minimumIdentity, key = this.minimumKey;
    this.getUIContext().postFrameCallback(new ReaderTtsConfigurationFocusFrame((): void => {
      if (!this.configController.isMounted || this.sourceOnly !== 'none' || this.sourceDetached ||
        this.minimumIdentity !== identity || this.minimumKey !== key || this.selectedMinimum() === undefined ||
        (!this.fixedIsland && (this.form === 'quick' ? this.p() !== 0 : this.p() !== 1))) return;
      if (this.measuredActorCurrent()) this.reportMorphActor();
    }));
  }

  private p(): number { return readerControlUnit(this.motionProgress); }
  private playbackExtraHeight(): number {
    const displayState = this.displayState();
    const sourceHeight = this.sourceMinimum?.data.ttsPlaybackErrorHeight;
    const errorHeight = this.sourceOnly === 'none' ? this.measuredPlaybackErrorHeight :
      this.sourceMinimumCurrent() && sourceHeight !== undefined && Number.isFinite(sourceHeight) && sourceHeight >= 0 ?
        sourceHeight : 42;
    return (displayState.totalSlices > 1 ? 32 : 0) + (displayState.errorMessage ? errorHeight + 12 : 0);
  }
  private frame(): ReaderControlTtsFrame {
    const rate = (this.effectiveRate() - READER_TTS_RATE_MIN) / (READER_TTS_RATE_MAX - READER_TTS_RATE_MIN);
    const seek = this.playbackExtraHeight();
    const minimum = this.selectedMinimum();
    if (this.cachedProgress !== this.motionProgress || this.cachedWidth !== this.availableWidth ||
      this.cachedRate !== rate || this.cachedSeek !== seek || this.cachedOnlinePage !== this.onlineServicePage() ||
      this.cachedMinimumKey !== this.minimumKey || this.cachedMinimumProfile !== minimum) {
      this.cachedProgress = this.motionProgress; this.cachedWidth = this.availableWidth;
      this.cachedRate = rate; this.cachedSeek = seek; this.cachedOnlinePage = this.onlineServicePage();
      this.cachedMinimumKey = this.minimumKey;
      this.cachedMinimumProfile = minimum;
      this.cachedFrame = sampleReaderControlTts(this.motionProgress, this.availableWidth, rate, seek,
        this.cachedOnlinePage, minimum);
    }
    return this.cachedFrame;
  }
  private onMotionChanged(): void {
    const p = this.p();
    if (this.minimumLastProgress === 0 && p > 0 && this.minimumQuickScrollOffset > 0)
      this.minimumScrollPath = readerControlMorphScrollPath(0, this.minimumQuickScrollOffset);
    this.minimumLastProgress = p;
    if (this.sourceOnly !== 'none') return;
    this.syncMorphScroll();
    if (!this.sharedInput()) this.ratePreview = -1;
    const currentEditor = this.configController.isMounted && this.configField !== '' && p === 1 &&
      (this.editorInputCurrent?.() ?? this.fullInput());
    if (!this.fullInput() && !currentEditor) this.configController.dismiss(false, true);
  }
  aboutToAppear(): void {
    this.configController.setMounted(this.sourceOnly === 'none');
    if (this.sourceOnly !== 'none') return;
    this.publishMinimumMeasurer();
    if (this.preparedMinimumRequired) this.onPreparedMinimumChanged();
  }
  aboutToDisappear(): void {
    this.rateInputGeneration += 1;
    this.adoptedPrepared = undefined;
    this.adoptedPreparedKey = '';
    this.pendingRate = -1;
    const identity = this.registeredMinimumIdentity;
    this.minimumMeasurer = undefined;
    if (identity.length > 0) this.onMinimumMeasurerReady(identity, undefined);
    this.configController.dispose();
    if (this.sourceOnly !== 'none') return;
    this.serviceGeneration += 1;
  }

  private requestConfigurationDismiss(): void {
    this.configController.requestDismiss();
  }

  private syncMorphScroll(): void {
    const step = stepTtsMorphScroll(
      this.scroller.currentOffset()?.yOffset, this.p(), this.motionProgress,
      this.currentInputEnabled(), this.quickMinimumScrollPresentation(),
      this.scrollMotion, this.minimumQuickScrollOffset, this.minimumScrollPath,
    );
    if (step === undefined) return;
    this.scrollMotion = step.scrollMotion;
    this.minimumQuickScrollOffset = step.minimumQuickScrollOffset;
    this.minimumScrollPath = step.minimumScrollPath;
    if (step.targetOffset !== undefined) {
      this.scroller.scrollTo({ xOffset: 0, yOffset: step.targetOffset, animation: false });
      if (step.shouldCallDidScroll) this.onFullDidScroll();
    }
  }
  private onFullDidScroll(): void {
    if (this.sourceOnly !== 'none') return;
    const offset = this.scroller.currentOffset()?.yOffset;
    if (offset === undefined || !Number.isFinite(offset)) return;
    this.scrollMotion = observeReaderControlMorphScroll(this.scrollMotion, offset, this.fullInput());
    if (this.quickMinimumScrollPresentation()) this.minimumQuickScrollOffset = offset;
    this.reportMorphActor();
  }
  private nativeScrollDelta(y: number, source: ScrollSource): OffsetResult {
    if (this.quickMinimumScrollInput() || (this.minimumScrollPath !== undefined && source === ScrollSource.SCROLLER))
      return { xOffset: 0, yOffset: y };
    return { xOffset: 0, yOffset: readerControlMorphScrollAllowsNative(this.scrollMotion, this.fullInput(), source === ScrollSource.SCROLLER) ? y : 0 };
  }
  private sharedScrollTranslation(): number {
    return sharedTtsScrollTranslation(this.minimumScrollPath, this.scrollMotion.nativeScrollOffset, this.p(),
      this.quickMinimumScrollPresentation(), this.scrollMotion, this.motionProgress);
  }
  private quickMinimumScrollInput(): boolean { return this.currentInputEnabled() && this.quickMinimumScrollPresentation(); }
  private quickMinimumScrollPresentation(): boolean {
    return isTtsQuickMinimumScrollPresentation(this.p(), this.selectedMinimum(), this.availableHeight);
  }
  private fullOnlyScrollTranslation(): number { return readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress, 'fullOnly'); }

  private cachedPaint: ReaderControlMotionPresentation | undefined = undefined;
  private paintProgress: number = -1;
  private presentation(): ReaderControlMotionPresentation {
    if (this.cachedPaint === undefined || this.paintProgress !== this.motionProgress) {
      this.paintProgress = this.motionProgress;
      this.cachedPaint = sampleReaderControlMotionPresentation(this.motionProgress, this.reduceMotion);
    }
    return this.cachedPaint;
  }
  private outlineOpacity(kind: ReaderControlTtsSection): number {
    return computeTtsOutlineOpacity(kind, this.motionProgress, this.availableWidth, this.playbackExtraHeight(),
      this.onlineServicePage(), this.selectedMinimum(), this.fullViewportHeight, this.scrollMotion.fullScrollOffset);
  }
  private fullInput(): boolean { return this.currentInputEnabled() && (this.fixedIsland || this.p() === 1); }

  private pathCache: ReaderControlMotionPathCache<PathShape> = new ReaderControlMotionPathCache<PathShape>(
    (path: string): PathShape => new PathShape().commands(path));
  private clipMinimumKey: string = '';
  private sharedClip(kind: ReaderControlTtsSection): PathShape {
    const key = this.sourceOnly !== 'none' ? (this.sourceMinimumCurrent() ? this.sourceMinimumKey : '') :
      this.preparedMinimumRequired ? this.presentationPrepared()?.key ?? '' : this.minimumKey;
    if (this.clipMinimumKey !== key) {
      this.clipMinimumKey = key;
      this.pathCache = new ReaderControlMotionPathCache<PathShape>((path: string): PathShape => new PathShape().commands(path));
    }
    const density = this.getUIContext().vp2px(1);
    return this.pathCache.sample(kind, [this.motionProgress, this.availableWidth, this.fullViewportHeight,
      this.scrollMotion.fullScrollOffset, density, this.playbackExtraHeight(), this.effectiveRate()], (): string =>
      computeTtsSharedClipPath(kind, this.p(), this.availableWidth, this.playbackExtraHeight(),
        this.onlineServicePage(), this.selectedMinimum(), this.frame(), this.fullViewportHeight,
        this.scrollMotion.fullScrollOffset, density));
  }

  private sharedInput(): boolean { return this.currentInputEnabled() && (this.fixedIsland || this.p() === 0 || this.p() === 1); }
  private playbackLabel(): string { return this.displayedFacts()?.playbackLabel ?? readerControlTtsPlaybackLabel(this.state); }
  private actorId(full: boolean): string {
    if (this.sourceOnly !== 'none') return '';
    if ((this.form === 'full') === full) return readerSessionMorphActorId(readerControlPlaybackSourceKind('tts', this.form));
    return full ? 'reader-control-tts-playback' : 'reader-control-tts-viewport';
  }
  private actorMeasurementScope(): string {
    const actor = this.fixedIsland ? undefined : this.frame().playback;
    return buildTtsActorMeasurementScope(this.minimumIdentity, this.readerWindowMetricsRevision, this.availableWidth,
      this.availableHeight, this.fullViewportHeight, this.form, this.p(), this.fixedIsland, actor?.x, actor?.y);
  }
  private measuredActorCurrent(): boolean {
    return isTtsMeasuredActorCurrent(this.selectedMinimum(), this.fixedIsland, this.form, this.p(),
      this.frame().playback.width, this.frame().playback.height, this.availableWidth, this.availableHeight,
      this.fullMeasurement, this.quickMeasurement, this.fullMeasurementScope, this.quickMeasurementScope,
      this.actorMeasurementScope());
  }
  private measureActor(full: boolean, area: Area): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached) return;
    const rect: ReaderControlPlaybackMeasuredRect = { left: Number(area.globalPosition.x),
      top: Number(area.globalPosition.y), width: Number(area.width), height: Number(area.height) };
    if (full) {
      const offset = this.scroller.currentOffset()?.yOffset;
      if (offset === undefined || !Number.isFinite(offset)) return;
      this.fullMeasurement = rect; this.fullMeasurementScope = this.actorMeasurementScope();
      this.fullMeasurementScrollOffset = offset;
    } else {
      this.quickMeasurement = rect;
      if (this.fixedIsland) this.islandMeasurementScrollOffset = this.scroller.currentOffset()?.yOffset ?? 0;
      this.quickMeasurementScope = this.actorMeasurementScope();
    }
    this.reportMorphActor();
  }
  private reportMorphActor(): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached) return;
    if (this.minimumIdentity.length > 0 && !this.measuredActorCurrent()) return;
    const rect = computeTtsMeasuredMorphRect(this.form, this.fixedIsland, this.fullMeasurement, this.quickMeasurement,
      this.fullMeasurementScrollOffset, this.islandMeasurementScrollOffset, this.scroller.currentOffset()?.yOffset);
    if (rect !== undefined) this.onMorphActorMeasured(readerControlPlaybackSourceKind('tts', this.form), rect.left, rect.top, rect.width, rect.height);
  }
  private timerCardLayout(): ReaderTtsTimerCardLayout {
    return readerTtsTimerCardLayout(this.textMinimum()?.timerPreset ?? 44,
      this.textMinimum()?.timerPresetPaint ?? 36, this.textMinimum()?.timerCustom ?? 48);
  }

  build() {
    if (this.moreSheetMode) {
      this.moreSheetContent();
    } else if (!this.preparedMinimumRequired || this.presentationPrepared() !== undefined) {
      if (this.fixedIsland && this.sourceOnly === 'none') this.islandContent();
      else if (this.fixedIsland && this.sourceOnly === 'quick') {
        if (this.sourceMinimumCurrent()) this.islandPlaybackContents();
      } else if (this.sourceOnly !== 'none') this.launchSourceContent();
      else this.normalContent();
    }
  }

  private moduleRootId(): string { return 'reader-control-module-tts'; }

  private cycleTtsTimerPreset(): void {
    if (this.currentInputEnabled()) this.chooseTimerPreset(nextTtsIslandTimerPreset(this.timerMode, this.timerMinutes, this.timerSeconds));
  }

  private commitRatePreset(targetRate: number): void {
    if (!this.currentInputEnabled()) return;
    const rate = roundTtsRate(targetRate);
    this.ratePreview = -1; this.pendingRate = rate;
    const generation = ++this.rateInputGeneration;
    this.onRateChange(rate, (): void => { if (generation === this.rateInputGeneration) this.pendingRate = -1; });
  }
  private selectMoreEngine(engineId: string): void {
    if (!this.currentInputEnabled() || this.serviceBusy || engineId === this.engine) return;
    const generation = ++this.serviceGeneration;
    this.serviceBusy = true;
    void this.onEngineChange(engineId).finally((): void => { if (generation === this.serviceGeneration) this.serviceBusy = false; });
  }
  private toggleMoreVoiceAudition(voice: ReaderTtsVoiceOption): void {
    if (!this.currentInputEnabled()) return;
    const key = `${voice.language}:${voice.person}`;
    if (this.moreAuditionVoiceKey === key) { this.moreAuditionVoiceKey = ''; this.onAuditionStop(); return; }
    this.moreAuditionVoiceKey = key;
    void this.onVoiceAudition(voice.language, voice.person).catch((): void => {
      if (this.moreAuditionVoiceKey === key) this.moreAuditionVoiceKey = '';
    });
  }

  @Builder
  private islandPlaybackContents() {
    ReaderControlTtsIslandStrip({
      appScheme: this.appScheme, frostedInner: this.isFrostedInner(), chapterTitle: this.chapterTitle,
      state: this.state, displayedFacts: this.displayedFacts(), serviceBusy: this.serviceBusy,
      serviceTab: this.serviceTab, engine: this.engine, reduceMotion: this.reduceMotion,
      actionEnabled: this.currentInputEnabled(), sourceOnly: this.sourceOnly,
      waveformActive: this.waveformActive && this.currentInputEnabled() && !this.sourceDetached && this.configField === '',
      frozenWaveformSample: this.frozenWaveformSample,
      onPreviousAction: (): void => this.onPrevious(),
      onToggleAction: (): void => { this.reportMorphActor(); this.onToggle(); },
      onStopAction: (): void => this.onStop(),
      onNextAction: (): void => this.onNext(),
    });
  }

  @Builder
  private islandContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderControlTtsIslandPanel({
        appScheme: this.appScheme, frostedInner: this.isFrostedInner(), availableWidth: this.availableWidth,
        availableHeight: this.availableHeight, fontScale: this.fontScale, chapterTitle: this.chapterTitle,
        state: this.state, displayedFacts: this.displayedFacts(), serviceBusy: this.serviceBusy,
        serviceTab: this.serviceTab, engine: this.engine, reduceMotion: this.reduceMotion,
        currentInputEnabled: this.currentInputEnabled(), sharedInputEnabled: this.sharedInput(),
        configOpen: this.configField !== '', sourceDetached: this.sourceDetached,
        sourceHandoffPending: this.sourceHandoffPending, sourceTransferGeneration: this.sourceTransferGeneration,
        form: this.form, actorId: this.actorId(false), effectiveRate: this.effectiveRate(),
        timerCaption: this.timerCaption(), waveformActive: this.waveformActive,
        frozenWaveformSample: this.frozenWaveformSample, scroller: this.scroller,
        onMeasureActor: (area: Area): void => this.measureActor(false, area),
        onActorVisible: (visible: boolean, ratio: number): void => this.reportActorVisible(false, visible, ratio),
        onMorphActorRetired: (generation: number, actorId: string): void => this.onMorphActorRetired(generation, actorId),
        onMorphActorVisible: (kind: ReaderSessionMorphSourceKind): void => this.onMorphActorVisible(kind),
        onDidScroll: (): void => this.reportMorphActor(),
        onPreviousAction: (): void => this.onPrevious(),
        onToggleAction: (): void => { this.reportMorphActor(); this.onToggle(); },
        onStopAction: (): void => this.onStop(),
        onNextAction: (): void => this.onNext(),
        onRateSlider: (value: number, mode: SliderChangeMode): void => this.changeRateSlider(value, mode),
        onCycleTimer: (): void => this.cycleTtsTimerPreset(),
        onOpenMore: (): void => this.onOpenMore(),
      });
    }.id(this.moduleRootId()).width(this.availableWidth).height(this.availableHeight).clip(true)
      .bindContentCover(this.configField !== '', this.islandConfigurationCover, this.configController.islandCoverOptions());
  }

  @Builder
  private moreSheetContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderControlTtsMoreSheet({
        appScheme: this.appScheme, state: this.state, displayedFacts: this.displayedFacts(),
        effectiveRate: this.effectiveRate(), timerMode: this.timerMode, timerMinutes: this.timerMinutes,
        timerSeconds: this.timerSeconds, currentInputEnabled: this.currentInputEnabled(),
        fullInputEnabled: this.fullInput(), configOpen: this.configField !== '', reduceMotion: this.reduceMotion,
        serviceBusy: this.serviceBusy, serviceTab: this.serviceTab, engine: this.engine, httpEngines: this.httpEngines,
        voiceOptions: this.voiceOptions, language: this.language, person: this.person, allowMixing: this.allowMixing,
        followHighlight: this.followHighlight, pauseOnInterruption: this.pauseOnInterruption,
        backgroundPlayback: this.backgroundPlayback, keepScreenOn: this.keepScreenOn, failurePolicy: this.failurePolicy,
        moreAuditionVoiceKey: this.moreAuditionVoiceKey, configFocusId: this.configFocusId,
        onSeekSlider: (value: number, mode: SliderChangeMode): void => this.changeSeekSlider(value, mode),
        onRateSlider: (value: number, mode: SliderChangeMode): void => this.changeRateSlider(value, mode),
        onCommitRatePreset: (preset: number): void => this.commitRatePreset(preset),
        onChooseTimerPreset: (value: number | 'chapterEnd'): void => this.chooseTimerPreset(value),
        onStepTimer: (minutes: boolean, delta: number): void => this.stepTimer(minutes, delta),
        onSelectMoreEngine: (engineId: string): void => this.selectMoreEngine(engineId),
        onVoiceChange: (language: string, person: number): void => this.onVoiceChange(language, person),
        onToggleMoreVoiceAudition: (voice: ReaderTtsVoiceOption): void => this.toggleMoreVoiceAudition(voice),
        onOpenConfiguration: (kind: ReaderControlTtsField | 'manage'): void => this.configController.open(kind),
        onToggleChange: (kind: ReaderControlTtsToggle): void => this.changeToggle(kind),
      });
    }.width('100%')
      .bindContentCover(this.configField !== '', this.islandConfigurationCover, this.configController.islandCoverOptions());
  }

  @Builder
  private launchSourceContent() {
    if (this.sourceMinimumCurrent()) {
      Stack({ alignContent: Alignment.TopStart }) {
        Stack({ alignContent: Alignment.TopStart }) {
          this.playbackSection();
          if (this.sourceOnly === 'quick') { this.timerSection(); this.speedSection(); }
        }.width(this.availableWidth).height(this.availableHeight)
          .translate({ x: this.sourceOnly === 'full' ? -this.frame().playback.x : 0,
            y: this.sourceOnly === 'full' ? -this.frame().playback.y : 0 });
      }.width(this.sourceOnly === 'full' ? this.frame().playback.width : this.availableWidth)
        .height(this.sourceOnly === 'full' ? this.frame().playback.height : this.availableHeight)
        .clip(true).enabled(false).hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
    }
  }

  @Builder
  private configSection(section: 'detail' | 'system') {
    Column() {
      ReaderControlTtsConfigSection({
        section: section, displayedFacts: this.displayedFacts(), textMinimum: this.textMinimum(),
        fullInputEnabled: this.fullInput(), followHighlight: this.followHighlight,
        pauseOnInterruption: this.pauseOnInterruption, allowMixing: this.allowMixing,
        backgroundPlayback: this.backgroundPlayback, keepScreenOn: this.keepScreenOn,
        failurePolicy: this.failurePolicy, engine: this.engine, httpEngines: this.httpEngines,
        voiceOptions: this.voiceOptions, language: this.language, person: this.person,
        serviceBusy: this.serviceBusy, serviceTab: this.serviceTab,
        configWidth: this.frame().config.width, configFocusId: this.configFocusId,
        onOpenConfiguration: (origin: ReaderTtsConfigField | 'manage'): void => this.configController.open(origin),
        onSelectServiceType: (http: boolean): void => this.selectTtsServiceType(http),
        onToggleChange: (kind: ReaderControlTtsToggle, _next: boolean): void => this.changeToggle(kind),
      });
    }
      .width(section === 'detail' ? this.frame().detail.width : this.frame().config.width)
      .height(section === 'detail' ? this.frame().detail.height : this.frame().config.height)
      .position({
        x: section === 'detail' ? this.frame().detail.x : this.frame().config.x,
        y: section === 'detail' ? this.frame().detail.y : this.frame().config.y,
      })
      .translate({ y: this.fullOnlyScrollTranslation() })
      .opacity((section === 'detail' ? this.frame().detail.opacity : this.frame().config.opacity) * this.presentation().contentOpacity)
      .blur(this.presentation().contentBlur).enabled(this.p() > 0)
      .hitTestBehavior(this.fullInput() ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants');
  }

  @Builder
  private normalContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.quickBackdrop();
      Scroll(this.scroller) {
        Stack({ alignContent: Alignment.TopStart }) {
          this.playbackSection();
          this.timerSection();
          this.speedSection();
          this.configSection('detail');
          this.configSection('system');
        }.width(this.availableWidth)
          .height(Math.max(this.frame().contentHeight, this.availableHeight + readerControlMorphScrollExtent(this.scrollMotion)));
      }.id(this.moduleRootId()).width(this.availableWidth).height(this.availableHeight).scrollBar(BarState.Off)
        .edgeEffect(EdgeEffect.None).enableScrollInteraction((this.fullInput() || this.quickMinimumScrollInput()) && this.configField === '')
        .hitTestBehavior(this.configField === '' ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.configField === '' ? 'auto' : 'no-hide-descendants')
        .onAppear((): void => this.syncMorphScroll())
        .onWillScroll((_x: number, y: number, _state: ScrollState, source: ScrollSource): OffsetResult => this.nativeScrollDelta(y, source))
        .onDidScroll((): void => this.onFullDidScroll());
      this.configurationOverlay();
    }.width(this.availableWidth).height(this.availableHeight).clip(true)
      .opacity(this.sourceDetached && this.form === 'quick' ? 0 : 1)
      .id(this.actorId(false)).onAreaChange((_old: Area, area: Area): void => this.measureActor(false, area))
      .onVisibleAreaChange([0, 0.01, 1], (visible: boolean, ratio: number): void => this.reportActorVisible(false, visible, ratio))
      .bindContentCover(this.configField === 'manage', this.managerOverlay(this.configIdentity), this.configController.managerCoverOptions(this.configIdentity));
  }

  @Builder
  private quickBackdrop() {
    Row().width(this.availableWidth).height(this.availableHeight)
      .linearGradient({ angle: 155, colors: [[readerAppColor('app.control.paint.FFFAF4', this.appScheme), 0], [readerAppColor('app.control.paint.F6ECDD', this.appScheme), 1]] })
      .border({ width: 0.5, color: readerAppColor('app.control.paint.66B4A697', this.appScheme) }).borderRadius(8)
      .opacity(1 - this.p()).hitTestBehavior(HitTestMode.None);
  }

  @Builder
  private playbackSection() {
    ReaderControlTtsPlaybackSection({
      appScheme: this.appScheme, frostedInner: this.isFrostedInner(), p: this.p(),
      frame: this.frame(), textMinimum: this.textMinimum(),
      contentOpacity: this.presentation().contentOpacity, contentBlur: this.presentation().contentBlur,
      outlineOpacityValue: this.outlineOpacity('playback'), sharedInputReady: this.sharedInput(),
      sourceOnly: this.sourceOnly, activelySpeaking: this.isActivelySpeaking(),
      isPlayingState: this.state.status === 'playing', hasActiveQueueValue: this.hasActiveQueue(),
      displayHasActiveQueueValue: this.displayHasActiveQueue(), isStoppingState: this.state.status === 'stopping',
      serviceBusy: this.serviceBusy, onlineServiceBlocked: this.onlineServicePage() && !this.isHttpEngineSelected(),
      totalSlices: this.displayState().totalSlices, sliceIndex: this.displayState().sliceIndex ?? 0,
      displayError: this.displayError(), statusTextValue: this.statusText(), playbackLabelValue: this.playbackLabel(),
      currentVoiceLabelValue: this.currentVoiceLabel(),
      previousControlText: this.controlText('previous'), toggleControlText: this.controlText('toggle'),
      stopControlText: this.controlText('stop'), nextControlText: this.controlText('next'),
      waveformActiveReady: this.waveformActive && this.currentInputEnabled() && !this.sourceDetached,
      frozenWaveformSample: this.frozenWaveformSample, reduceMotion: this.reduceMotion,
      onTransportAction: (kind: ReaderControlTransportKind): void => this.handleTransportAction(kind),
      onSeekSlider: (value: number, mode: SliderChangeMode): void => this.changeSeekSlider(value, mode),
      onMeasurePlaybackErrorHeight: (height: number): void => {
        if (this.selectedMinimum() === undefined && Math.abs(height - this.measuredPlaybackErrorHeight) > .1) {
          this.measuredPlaybackErrorHeight = height;
        }
      },
    })
      .width(this.frame().playback.width).height(this.frame().playback.height)
      .position({ x: this.frame().playback.x, y: this.frame().playback.y })
      .translate({ y: this.sharedScrollTranslation() }).clipShape(this.sharedClip('playback'))
      .opacity(this.sourceDetached && this.form === 'full' ? 0 : 1)
      .id(this.actorId(true)).onAreaChange((_old: Area, area: Area): void => this.measureActor(true, area))
      .onVisibleAreaChange([0, 0.01, 1], (visible: boolean, ratio: number): void => this.reportActorVisible(true, visible, ratio));
  }

  @Builder
  private timerSection() {
    ReaderControlTtsTimerSection({
      appScheme: this.appScheme, frostedInner: this.isFrostedInner(), p: this.p(),
      frame: this.frame(), textMinimum: this.textMinimum(), timerCardLayout: this.timerCardLayout(),
      contentOpacity: this.presentation().contentOpacity, contentBlur: this.presentation().contentBlur,
      outlineOpacityValue: this.outlineOpacity('timer'), sharedInputReady: this.sharedInput(),
      fullInputReady: this.fullInput(), configOpen: this.configField !== '',
      timerSummaryText: this.timerSummary(), timerCaptionText: this.timerCaption(),
      displayedTimerMode: this.displayTimerMode(), timerMinutes: this.timerMinutes, timerSeconds: this.timerSeconds,
      displayedTimerMinutes: this.displayTimerMinutes(), displayedTimerSeconds: this.displayTimerSeconds(),
      displayedMinutesDigits: this.displayTimerDigits(true), displayedSecondsDigits: this.displayTimerDigits(false),
      onCycleQuickTimer: (): void => this.cycleQuickTimer(),
      onChoosePreset: (minutes: number | 'chapterEnd'): void => this.chooseTimerPreset(minutes),
      onStepTimer: (minutes: boolean, delta: number): void => this.stepTimer(minutes, delta),
    })
      .width(this.frame().timer.width).height(this.frame().timer.height)
      .position({ x: this.frame().timer.x, y: this.frame().timer.y }).clip(true)
      .translate({ y: this.sharedScrollTranslation() }).clipShape(this.sharedClip('timer'));
  }

  @Builder
  private speedSection() {
    ReaderControlTtsSpeedSection({
      appScheme: this.appScheme, frostedInner: this.isFrostedInner(), p: this.p(),
      frame: this.frame(), textMinimum: this.textMinimum(),
      contentOpacity: this.presentation().contentOpacity, contentBlur: this.presentation().contentBlur,
      outlineOpacityValue: this.outlineOpacity('speed'), sharedInputReady: this.sharedInput(),
      fullInputReady: this.fullInput(), configOpen: this.configField !== '', effectiveRate: this.effectiveRate(),
      onRateSlider: (value: number, mode: SliderChangeMode): void => this.changeRateSlider(value, mode),
      onChooseRatePreset: (rate: number): void => this.chooseRatePreset(rate),
    })
      .width(this.frame().speed.width).height(this.frame().speed.height)
      .position({ x: this.frame().speed.x, y: this.frame().speed.y })
      .translate({ y: this.sharedScrollTranslation() }).clipShape(this.sharedClip('speed'));
  }

  @Builder
  private islandConfigurationCover() {
    if (this.configField === 'manage') this.managerOverlay(this.configIdentity);
    else this.configurationOverlay();
  }

  @Builder
  private managerOverlay(identity: string) {
    ReaderControlTtsManagerOverlay({
      overlayVisible: this.configOverlayVisible, engines: this.httpEngines, engine: this.onlineEngineId(),
      selectionId: identity, configFocusId: this.configFocusId, recoveryView: this.configurationRecovery,
      listLoading: this.configurationLoading, listLoadFailed: this.configurationLoadFailed, fixedIsland: this.fixedIsland,
      inputCurrent: (): boolean => this.configController.managerInputEnabled(identity),
      onChoose: (id: string, selectedIdentity: string): Promise<void> => this.configController.commit(id, selectedIdentity),
      onPut: (config: ReaderTtsConfigurationDraft): Promise<void> =>
        this.configController.managerInputEnabled(identity) ? this.onHttpEnginePut(config) : Promise.resolve(),
      onDelete: (id: number): Promise<void> =>
        this.configController.managerInputEnabled(identity) ? this.onHttpEngineDelete(id) : Promise.resolve(),
      onBusyChange: (busy: boolean): void => { if (this.configController.managerCurrent(identity)) this.managerBusy = busy; },
      onClose: (selectedIdentity: string): void => {
        if (this.configController.managerCurrent(selectedIdentity)) this.configController.dismiss(this.fixedIsland);
      },
      onDismissed: (selectedIdentity: string): void => { this.configController.finishDismiss(selectedIdentity); },
      onManagerAppear: (appearedId: string): void => {
        if (this.fixedIsland && this.configController.managerCurrent(appearedId)) {
          this.configController.scheduleFocus(appearedId, this.configController.configGeneration);
        }
      },
    });
  }

  @Builder
  private configurationOverlay() {
    if (this.configField !== '' && this.configField !== 'manage') {
      ReaderControlTtsInlineOverlay({
        title: ttsFieldLabel(this.configField as ReaderControlTtsField), choices: this.configController.choices(),
        selectedId: this.configController.selectedId(), message: this.configController.message(), windowModal: this.fixedIsland,
        overlayVisible: this.configOverlayVisible, showManage: this.configField === 'engine' || this.configController.message().length > 0,
        availableWidth: this.availableWidth, availableHeight: this.availableHeight,
        inlineHost: this.inlineConfigurationGeometry?.host, inlineAnchor: this.inlineConfigurationGeometry?.anchor,
        voicePicker: this.configField === 'voice', engines: this.httpEngines, engine: this.engine,
        selectionId: this.configIdentity, configFocusId: this.configFocusId, recoveryView: this.configurationRecovery,
        listLoading: this.configField === 'engine' && this.configurationLoading,
        listLoadFailed: this.configField === 'engine' && this.configurationLoadFailed,
        onChoose: (id: string, identity: string): Promise<void> => this.configController.commit(id, identity),
        onPreview: (id: string, identity: string): Promise<void> => this.configController.previewVoice(id, identity),
        onPreviewStop: (identity: string): void => {
          if (this.configField === 'voice' && identity === this.configIdentity) this.onAuditionStop();
        },
        onPut: this.onHttpEnginePut, onDelete: this.onHttpEngineDelete,
        onManage: (identity: string): void => {
          if (this.configField !== '' && identity === this.configIdentity) this.configController.open('manage');
        },
        onClose: (identity: string): void => { if (identity === this.configIdentity) this.configController.dismiss(true); },
        onDismissed: (identity: string): void => { this.configController.finishDismiss(identity); },
        onOverlayAppear: (opening: string): void => {
          if (this.fixedIsland && this.configIdentity === opening) {
            this.configController.scheduleFocus(opening, this.configController.configGeneration);
          }
        },
      });
    }
  }

  private handleTransportAction(kind: ReaderControlTransportKind): void {
    if (!this.sharedInput() || this.serviceBusy || (this.onlineServicePage() && !this.isHttpEngineSelected())) return;
    if (kind === 'toggle' && this.state.status === 'stopping') return;
    if (kind !== 'toggle' && !this.hasActiveQueue()) return;
    if (kind === 'previous') this.onPrevious(); else if (kind === 'next') this.onNext();
    else if (kind === 'stop') this.onStop(); else this.onToggle();
  }
  private cycleQuickTimer(): void {
    if (!this.sharedInput() || this.p() !== 0) return;
    const next = nextQuickTimerPreset(this.timerMode, this.timerMinutes, this.timerSeconds);
    this.onTimerChange(next.minutes, next.seconds, next.mode);
  }
  private timerCaption(): string { return this.displayedFacts()?.timerCaption ?? readerControlTtsTimerCaption(this.timerMode, this.timerMinutes, this.timerSeconds); }
  private timerSummary(): string { return this.displayedFacts()?.timerSummary ?? readerControlTtsTimerSummary(this.timerMinutes, this.timerSeconds); }
  private chooseTimerPreset(minutes: number | 'chapterEnd'): void {
    if (!this.fullInput() || this.configField !== '') return;
    const next = computeTtsTimerPresetUpdate(minutes);
    this.onTimerChange(next.minutes, next.seconds, next.mode);
  }
  private stepTimer(minutes: boolean, delta: number): void {
    if (!this.fullInput() || this.configField !== '') return;
    const next = nextSteppedTimer(minutes, delta, this.timerMode, this.timerMinutes, this.timerSeconds);
    this.onTimerChange(next.minutes, next.seconds, next.mode);
  }
  private twoDigits(value: number): string { return readerControlTtsTwoDigits(value); }
  private chooseRatePreset(rate: number): void {
    if (!this.fullInput() || this.configField !== '') return;
    this.rateInputGeneration += 1; this.pendingRate = -1; this.committedSliderRate = -1; this.ratePreview = -1;
    this.onRateChange(rate);
  }
  private toggleValue(kind: ReaderControlTtsToggle): boolean {
    if (kind === 'followHighlight') return this.followHighlight;
    if (kind === 'pauseOnInterruption') return this.pauseOnInterruption;
    if (kind === 'allowMixing') return this.allowMixing;
    return kind === 'backgroundPlayback' ? this.backgroundPlayback : this.keepScreenOn;
  }
  private changeToggle(kind: ReaderControlTtsToggle): void {
    if (!this.fullInput()) return;
    const next = !this.toggleValue(kind);
    if (kind === 'followHighlight') this.onFollowHighlightChange(next);
    else if (kind === 'pauseOnInterruption') this.onPauseOnInterruptionChange(next);
    else if (kind === 'allowMixing') this.onAllowMixingChange(next);
    else if (kind === 'backgroundPlayback') this.onBackgroundPlaybackChange(next);
    else this.onKeepScreenOnChange(next);
  }
  private effectiveRate(): number {
    return this.ratePreview >= READER_TTS_RATE_MIN ? this.ratePreview :
      this.pendingRate >= READER_TTS_RATE_MIN ? this.pendingRate : this.displayedFacts()?.viewRate ?? this.state.rate;
  }
  private settlePendingRate(): void {
    if (computeTtsPendingSettled(this.pendingRate, this.state.rate, this.displayedFacts()?.viewRate)) this.pendingRate = -1;
  }
  private changeRateSlider(value: number, mode: SliderChangeMode): void {
    if (!this.sharedInput()) { this.ratePreview = -1; return; }
    if (mode === SliderChangeMode.Begin) { this.rateInputGeneration += 1; this.committedSliderRate = -1; this.pendingRate = -1; }
    this.ratePreview = roundTtsRate(value);
    if (mode !== SliderChangeMode.End && mode !== SliderChangeMode.Click) return;
    const rate = this.ratePreview;
    if (this.committedSliderRate === rate && (mode === SliderChangeMode.End || this.pendingRate === rate || this.state.rate === rate)) {
      this.ratePreview = -1; return;
    }
    this.committedSliderRate = rate; this.pendingRate = rate; this.ratePreview = -1; this.settlePendingRate();
    const generation = ++this.rateInputGeneration;
    this.onRateChange(rate, (): void => { if (generation === this.rateInputGeneration) this.pendingRate = -1; });
  }
  private changeSeekSlider(value: number, mode: SliderChangeMode): void {
    if (!this.fullInput()) return;
    if (mode === SliderChangeMode.Begin) this.committedSliderSeek = -1;
    if (mode !== SliderChangeMode.End && mode !== SliderChangeMode.Click) return;
    const index = Math.round(value);
    if (index === this.committedSliderSeek) return;
    this.committedSliderSeek = index; this.onSeek(index);
  }
  private isHttpEngineSelected(): boolean { return this.engine.startsWith('http-tts:'); }
  private onlineServicePage(): boolean { return this.serviceTab === '' ? this.isHttpEngineSelected() : this.serviceTab === 'online'; }
  private onEngineChanged(): void { this.serviceTab = this.isHttpEngineSelected() ? 'online' : 'system'; this.publishMinimumMeasurer(); }
  private onlineEngineId(): string { return this.isHttpEngineSelected() ? this.engine : this.httpEngines.length > 0 ? `http-tts:${this.httpEngines[0].id}` : ''; }
  private selectTtsServiceType(http: boolean): void {
    if (!this.fullInput() || this.serviceBusy) return;
    this.serviceTab = http ? 'online' : 'system';
    const target = http ? this.onlineEngineId() : 'system';
    if (target === '') { if (this.hasActiveQueue()) this.onStop(); return; }
    if (target === this.engine) return;
    const generation = ++this.serviceGeneration;
    this.serviceBusy = true;
    void this.onEngineChange(target).catch((_error: Error): void => {
      if (generation !== this.serviceGeneration) return;
      this.serviceTab = this.isHttpEngineSelected() ? 'online' : 'system';
    }).finally((): void => { if (generation === this.serviceGeneration) this.serviceBusy = false; });
  }
  private currentVoiceLabel(): string {
    return this.displayedFacts()?.voice ?? readerControlTtsVoiceLabel(this.engine, this.onlineServicePage(), this.voiceOptions, this.language, this.person);
  }
  private statusText(): string { return this.displayedFacts()?.status ?? readerControlTtsStatusLabel(this.state); }
  private controlText(kind: 'previous' | 'toggle' | 'stop' | 'next'): string { return ttsControlText(kind, this.displayState(), this.isActivelySpeaking()); }
  private isActivelySpeaking(): boolean { return ttsIsActivelySpeaking(this.displayedFacts()?.readViewState() ?? this.state); }
  private hasActiveQueue(): boolean { return ttsHasActiveQueue(this.state); }
}
