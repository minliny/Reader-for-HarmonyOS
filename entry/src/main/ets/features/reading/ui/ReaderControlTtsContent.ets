import { ReaderPaperMaterial } from '../../../ui/foundation/ReaderPaperMaterial';
import { READER_SHEET_CLOSE_MS } from '../../../ui/foundation/ProductMotionTiming';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../app/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerControlTtsPlaybackLabel, readerControlTtsStatusLabel, readerControlTtsTwoDigits, readerControlTtsTimerSummary, readerControlTtsTimerCaption, readerControlTtsEngineLabel, readerControlTtsVoiceLabel, readerControlTtsSessionLabel, readerControlTtsMinimumFacts, measureReaderTtsMinimum, sampleReaderTtsTextMinimum, readerTtsTimerCardLayout, type ReaderTtsTimerCardLayout, type ReaderTtsMinimumFacts, type ReaderTtsMinimumProfile, type ReaderTtsTextMinimum } from './ReaderControlTtsMinimum';

import { readerControlModuleProfileMatches, readerControlModuleFactsMatch, type ReaderControlPreparedModuleProfile, type ReaderControlModuleFacts } from './ReaderControlMinimumMeasurement';
import { TYPE_READER_PANEL_LABEL, TYPE_READER_PANEL_NUMBER, TYPE_APP_ROW_DETAIL, TYPE_READER_PANEL_META, TYPE_READER_TTS_QUICK_PLAYBACK_LABEL, TYPE_READER_TTS_QUICK_SETTING_LABEL, TYPE_READER_TTS_SECTION_META, TYPE_READER_TTS_SECTION_SPEED_META, TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE, TYPE_READER_TTS_RETAINED_ONLINE_SERVICE_INFO_ROW_LABEL, TYPE_READER_TTS_RETAINED_ONLINE_SERVICE_INFO_ROW_VALUE, TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL, TYPE_READER_TTS_RETAINED_PLAYBACK_STATUS, TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE, TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE, TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL, TYPE_READER_TTS_RETAINED_SECTION_HEADER_LABEL, TYPE_READER_TTS_RETAINED_SECTION_HEADER_META, TYPE_READER_TTS_RETAINED_SPEED_VALUE, TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY, TYPE_READER_TTS_RETAINED_TIMER_LABEL, TYPE_READER_TTS_RETAINED_TIMER_LABEL_SECONDARY, TYPE_READER_TTS_RETAINED_TIMER_META, TYPE_READER_TTS_RETAINED_TIMER_PRESET_VALUE, TYPE_READER_TTS_RETAINED_TIMER_STEPPER_VALUE, TYPE_READER_TTS_RETAINED_TOGGLE_ROW_VALUE, TYPE_READER_TTS_RETAINED_TTS_CLOSED_CONFIG_ROW_VALUE, TYPE_READER_TTS_RETAINED_TTS_SELECT_VALUE_FIELD_VALUE, TYPE_READER_TTS_RETAINED_TTS_SELECT_VALUE_FIELD_VALUE_SECONDARY, TYPE_READER_TTS_RETAINED_TTS_SERVICE_TYPE_TAB_VALUE, TYPE_READER_TTS_RETAINED_TTS_SERVICE_TYPE_TAB_VALUE_SECONDARY, TYPE_READER_TTS_RETAINED_VOICE_SELECTOR_ROW_LABEL,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';

import { ReaderTtsWaveform } from './ReaderTtsWaveform';
import hilog from '@ohos.hilog';
import inputMethod from '@ohos.inputMethod';
import { FrameCallback } from '@kit.ArkUI';
import {
  ReaderControlTtsConfigSection,
  ReaderControlTtsTimerCard,
  readerTtsSectionHeader,
} from './ReaderControlTtsDetailSection';
import {
  measureTtsFieldHeight,
  measureTtsFieldWidth,
  nextQuickTimerPreset,
  nextSteppedTimer,
  ttsControlText,
  ttsFieldLabel,
  ttsFieldValueText,
  ttsHasActiveQueue,
  ttsOnlineAccessibilityText,
  ttsOnlineServiceDescription,
  ttsTimerPresetLabel,
  ttsToggleLabel,
} from './ReaderControlTtsFormatting';
import {
  ReaderTtsConfigurationFocusFrame,
  ReaderTtsNaturalRangeFrame,
  ReaderTtsPresetModifier,
  ReaderTtsTransportModifier,
  readerTtsPresetLabelColor,
  readerTtsShadow,
  type ReaderControlTtsField,
  type ReaderControlTtsSection,
  type ReaderControlTtsToggle,
  type ReaderTtsConfigurationReturnFocus,
  type ReaderTtsInlineConfigurationGeometry,
  type ReaderTtsSectionHeader,
} from './ReaderControlTtsModifiers';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { ReaderTtsWaveformSample } from './ReaderTtsWaveformModel';
import { consumeReaderControlKeyboardBack } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderActionAccessibility, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { PathShape } from '@ohos.arkui.shape';
import { createReaderControlMorphScroll, advanceReaderControlMorphScroll, observeReaderControlMorphScroll,
  readerControlMorphScrollTranslation, readerControlMorphScrollExtent, readerControlMorphScrollAllowsNative,
  readerControlMorphScrollPath, sampleReaderControlMorphScrollPath, type ReaderControlMorphScrollPath,
  type ReaderControlMorphScrollState } from './ReaderControlMorphScroll';
import {
  READER_TTS_RATE_MAX, READER_TTS_RATE_MIN, READER_TTS_RATE_STEP, READER_TTS_RATE_STEP_SCALE,
  READER_TTS_TIMER_DEFAULT_MINUTES, READER_TTS_TIMER_MAX_MINUTES, READER_TTS_TIMER_MAX_SECONDS,
  READER_TTS_TIMER_MIN, type ReaderTtsState, type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import type { ReaderTtsVoiceOption } from '../application/ReaderTtsPreferencesState';
import { ReaderTtsConfigOverlay } from './ReaderTtsConfigOverlay';
import { readerTtsConfigChoices, readerTtsVoiceId, readerTtsLanguageLabel,
  type ReaderTtsConfigChoice, type ReaderTtsConfigField } from '../presentation/ReaderTtsConfigOptions';
import type { ReaderHttpTtsConfig } from '../application/ReaderHttpTtsGateway';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import { readerTtsVoicePickerAuditionCurrent, type ReaderTtsVoicePickerAudition } from '../application/ReaderTtsConfigAdmission';
import type { ReaderControlForm } from './ReaderControlSessionState';
import { readerControlExtentFits, type ReaderControlCandidateWidths, type ReaderControlModuleMinimum, type ReaderControlModuleMeasurer } from './ReaderLayoutGeometry';

import { readerControlPlaybackProfileMatches, type ReaderControlPlaybackProfileData,
  type ReaderControlPlaybackProfileReader, type ReaderControlPlaybackProfileReceipt } from './ReaderControlPlaybackProfile';
import { readerSessionMorphActorId, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';
import { readerControlUnit, readerControlActor, readerControlPaidResponses, type ReaderControlActorFrame } from './ReaderControlActorGeometry';
import {
  sampleReaderControlTts, readerControlPlaybackSourceKind, readerControlPlaybackMeasuredSource,
  readerControlTtsTimerVisibleRects,
  type ReaderControlTtsFrame, type ReaderControlTransportKind, type ReaderControlPlaybackMeasuredRect,
} from './ReaderControlPlaybackGeometry';
import { readerTtsPlayGradientStart } from './ReaderControlTtsStyle';
import { ReaderIslandAction, ReaderIslandControlFrame, ReaderIslandSwitchRow, readerIslandTransportLayout }
  from './ReaderIslandControlStyle';
import { READER_ISLAND_C1_STRIP_HEIGHT, ReaderIslandC1PlaybackStrip, ReaderIslandCapsuleStepper, ReaderIslandTealSliderRow,
  ReaderIslandTimerMoreRow } from './ReaderIslandRefinedControls';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { READER_ISLAND_PLAYBACK_INSET_X, READER_ISLAND_PLAYBACK_INSET_Y, READER_ISLAND_PLAYBACK_STATUS_GAP,
  READER_ISLAND_PLAYBACK_ACTION_GAP, type ReaderIslandPlaybackLayout } from './ReaderIslandPlaybackLayout';
import { readerIslandControlPaint } from '../../../ui/foundation/ReaderIslandControlPaint';
import { sampleReaderControlMotionPresentation, ReaderControlMotionPathCache, readerControlMotionOutlineOpacity,
  readerControlMotionClipRects, readerControlMotionClipPath,
  type ReaderControlMotionPresentation } from './ReaderControlMotionPresentation';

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
  private preparedProfile(): ReaderTtsMinimumProfile | undefined {
    return this.presentationPrepared()?.moduleData.tts;
  }
  private displayTimerMode(): ReaderTtsTimerMode { return this.displayedFacts()?.viewTimerMode ?? this.timerMode; }
  private displayTimerMinutes(): number { return this.displayedFacts()?.viewTimerMinutes ?? this.timerMinutes; }
  private displayTimerSeconds(): number { return this.displayedFacts()?.viewTimerSeconds ?? this.timerSeconds; }
  private displayTimerDigits(minutes: boolean): string {
    const displayed = this.displayedFacts();
    return displayed === undefined ? this.twoDigits(minutes ? this.timerMinutes : this.timerSeconds) :
      minutes ? displayed.minutes : displayed.seconds;
  }
  private displayHasActiveQueue(): boolean {
    const state = this.displayState();
    return state.status === 'preparing' || state.status === 'playing' || state.status === 'paused' ||
      state.status === 'resuming' || state.status === 'interrupted';
  }
  private displayError(): string { return this.displayState().errorMessage ?? ''; }
  private displayState(): ReaderTtsState {
    return this.displayedFacts()?.readViewState() ?? this.state;
  }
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
  private configCloseTimer: number | undefined = undefined;
  @State private managerBusy: boolean = false;
  @State @Watch('onMinimumInputsChanged') private serviceTab: string = '';
  @State private serviceBusy: boolean = false;
  @State private measuredPlaybackErrorHeight: number = 42;
  private serviceGeneration: number = 0;
  private cachedOnlinePage: boolean = false;
  private configGeneration: number = 0;
  private configMounted: boolean = false;
  private readonly configFocusId: string = `reader-tts-config:${++ttsConfigurationFocusSequence}`;
  private managerFocusOrigin: ReaderTtsConfigField | 'manage' = 'manage';
  private islandConfigurationReturnFocus: ReaderTtsConfigurationReturnFocus | undefined = undefined;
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
  private minimumProfileTicket: string = '';
  private minimumMeasurer: ReaderControlModuleMeasurer | undefined = undefined;
  private registeredMinimumIdentity: string = '';

  private minimumFacts(): ReaderTtsMinimumFacts {
    return readerControlTtsMinimumFacts({ state: this.state, timerMode: this.timerMode, timerMinutes: this.timerMinutes,
      timerSeconds: this.timerSeconds, failurePolicy: this.failurePolicy, allowMixing: this.allowMixing, engine: this.engine,
      httpEngines: this.httpEngines, voiceOptions: this.voiceOptions, language: this.language, person: this.person,
      ratePreview: this.ratePreview, serviceTab: this.serviceTab });
  }

  private publishMinimumMeasurer(): void {
    if (!this.configMounted || this.sourceOnly !== 'none' || this.minimumIdentity.length === 0) return;
    const identity = this.minimumIdentity, context = this.getUIContext(), facts = this.minimumFacts();
    if (this.preparedMinimumRequired) { this.onMinimumFactsChanged(identity, { module: 'tts', tts: facts }); return; }
    const cache = new Map<string, ReaderTtsMinimumProfile>();
    let measurer: ReaderControlModuleMeasurer;
    measurer = (widths: ReaderControlCandidateWidths, key: string): ReaderControlModuleMinimum | undefined => {
      if (!this.configMounted || this.sourceOnly !== 'none' || identity !== this.minimumIdentity ||
        this.minimumMeasurer !== measurer) return undefined;
      let profile = cache.get(key);
      if (profile === undefined) {
        profile = measureReaderTtsMinimum(context, widths, facts);
        if (profile === undefined) return undefined;
        cache.set(key, profile);
      }
      const ticket = key.slice(0, key.lastIndexOf('|'));
      if (ticket !== this.minimumProfileTicket) {
        const selected = this.minimumProfiles.get(this.minimumKey);
        this.minimumProfiles.clear();
        if (selected !== undefined) this.minimumProfiles.set(this.minimumKey, selected);
        this.minimumProfileTicket = ticket;
      }
      this.minimumProfiles.set(key, profile);
      return profile.minimum;
    };
    this.registeredMinimumIdentity = identity;
    this.minimumMeasurer = measurer;
    const profileReader: ReaderControlPlaybackProfileReader = (key: string): ReaderControlPlaybackProfileData | undefined => {
      if (!this.configMounted || this.sourceOnly !== 'none' || identity !== this.minimumIdentity ||
        this.minimumMeasurer !== measurer) return undefined;
      // Read only this exact measurer's completed candidates, never measure or
      // mix a retained previous-ticket selection into the current receipt.
      return { tts: cache.get(key), ttsFacts: facts, ttsPlaybackErrorHeight: this.measuredPlaybackErrorHeight };
    };
    this.onMinimumMeasurerReady(identity, measurer, profileReader);
  }

  private sourceMinimumCurrent(): boolean {
    // Only the old zero-prop entry is the legacy/probe contract. A partial new
    // receipt must not silently draw authored geometry as a measured source.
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
    // The mounted text and motion actors share one natural-layout sample for this pose.
    if (profile !== this.cachedTextMinimumProfile || progress !== this.cachedTextMinimumProgress) {
      this.cachedTextMinimumProfile = profile;
      this.cachedTextMinimumProgress = progress;
      this.cachedTextMinimum = profile === undefined ? undefined : sampleReaderTtsTextMinimum(profile, progress);
    }
    return this.cachedTextMinimum;
  }
  private onMinimumIdentityChanged(): void {
    if (this.sourceOnly !== 'none') return;
    this.publishMinimumMeasurer();
  }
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
    if (this.fixedIsland || !this.configMounted || field === '' || field === 'manage') return;
    const identity = this.configIdentity;
    this.getUIContext().postFrameCallback(new ReaderTtsConfigurationFocusFrame((): void => {
      if (this.configMounted && this.configIdentity === identity) this.captureInlineConfigurationGeometry(field);
    }));
  }
  private onMinimumKeyChanged(): void {
    this.cachedProgress = -1;
    if (this.configMounted) this.syncMorphScroll();
    if (this.sourceOnly !== 'none' || !this.configMounted || this.minimumIdentity.length === 0 ||
      this.minimumKey.length === 0) return;
    const identity = this.minimumIdentity, key = this.minimumKey;
    // Let the selected key and its container props settle in the same native
    // update before considering a rect already measured at this endpoint.
    this.getUIContext().postFrameCallback(new ReaderTtsConfigurationFocusFrame((): void => {
      if (!this.configMounted || this.sourceOnly !== 'none' || this.sourceDetached ||
        this.minimumIdentity !== identity || this.minimumKey !== key || this.selectedMinimum() === undefined ||
        (!this.fixedIsland && (this.form === 'quick' ? this.p() !== 0 : this.p() !== 1))) return;
      if (!this.measuredActorCurrent()) return;
      this.reportMorphActor();
    }));
  }

  private p(): number { return readerControlUnit(this.motionProgress); }
  private playbackExtraHeight(): number {
    const displayState = this.displayState();
    const sourceHeight = this.sourceMinimum?.data.ttsPlaybackErrorHeight;
    const errorHeight = this.sourceOnly === 'none' ? this.measuredPlaybackErrorHeight :
      this.sourceMinimumCurrent() && sourceHeight !== undefined && Number.isFinite(sourceHeight) && sourceHeight >= 0 ?
        sourceHeight : 42;
    return (displayState.totalSlices > 1 ? 32 : 0) +
      (displayState.errorMessage ? errorHeight + 12 : 0);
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
    // An accepted native editor has its own current owner through measurement
    // reflow. Ordinary module minimum admission may briefly become false when
    // its keyboard/RESIZE facts change; it must not dismiss that editor.
    const currentEditor = this.configMounted && this.configField !== '' && p === 1 &&
      (this.editorInputCurrent?.() ?? this.fullInput());
    if (!this.fullInput() && !currentEditor) this.dismissConfiguration(false, true);
  }
  aboutToAppear(): void {
    this.configMounted = this.sourceOnly === 'none';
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
    this.configMounted = false;
    this.clearConfigCloseTimer();
    if (this.sourceOnly !== 'none') return;
    this.serviceGeneration += 1;
    this.dismissConfiguration(false, true);
  }

  private clearConfigCloseTimer(): void {
    if (this.configCloseTimer === undefined) return;
    clearTimeout(this.configCloseTimer);
    this.configCloseTimer = undefined;
  }

  private requestConfigurationDismiss(): void {
    if (this.configField === 'manage' && this.managerBusy) return;
    this.dismissConfiguration(true);
  }

  private dismissConfiguration(returnFocus: boolean = false, immediate: boolean = false): void {
    const origin = this.configField;
    if (this.sourceOnly !== 'none' || origin === '') return;
    const identity = this.configIdentity;
    const generation = this.configGeneration;
    const animatedModal = !immediate && this.configMounted && (this.fixedIsland || origin === 'manage');
    if (animatedModal) {
      if (!this.configOverlayVisible) return;
      if (returnFocus && this.fixedIsland && this.configMounted) {
        this.islandConfigurationReturnFocus = {
          identity: identity, generation: generation, origin: origin === 'manage' ? this.managerFocusOrigin : origin,
        };
      }
      if (origin === 'voice') this.onAuditionStop();
      this.configOverlayVisible = false;
      this.clearConfigCloseTimer();
      this.configCloseTimer = setTimeout((): void => {
        this.finishConfigurationDismiss(identity);
      }, READER_SHEET_CLOSE_MS + 160);
      return;
    }
    this.clearConfigCloseTimer();
    if (returnFocus && this.fixedIsland && this.configMounted) {
      this.islandConfigurationReturnFocus = {
        identity: identity, generation: generation, origin: origin === 'manage' ? this.managerFocusOrigin : origin,
      };
    }
    this.configGeneration += 1;
    this.configOverlayVisible = false;
    this.configField = '';
    this.configIdentity = '';
    this.inlineConfigurationGeometry = undefined;
    this.managerBusy = false;
    if (origin === 'voice') this.onAuditionStop();
    this.onTemporaryLayerChange(false);
    if (returnFocus && !this.fixedIsland && origin !== 'manage') {
      this.scheduleConfigurationFocus(identity, generation, origin);
    }
  }

  private finishConfigurationDismiss(identity: string): void {
    this.clearConfigCloseTimer();
    if (this.sourceOnly !== 'none' || this.configField === '' || this.configOverlayVisible ||
      identity.length === 0 || identity !== this.configIdentity) return;
    const origin = this.configField;
    const generation = this.configGeneration;
    this.configGeneration += 1;
    this.configField = '';
    this.configIdentity = '';
    this.inlineConfigurationGeometry = undefined;
    this.managerBusy = false;
    this.onTemporaryLayerChange(false);
    if (!this.fixedIsland && origin !== 'manage') {
      this.scheduleConfigurationFocus(identity, generation, origin);
    }
  }

  private openConfiguration(field: ReaderTtsConfigField | 'manage'): void {
    if (!this.fullInput() || this.configField === 'manage') return;
    if (this.configField !== '' && !this.configOverlayVisible) return;
    this.clearConfigCloseTimer();
    this.islandConfigurationReturnFocus = undefined;
    if (field === 'manage') this.managerFocusOrigin = this.configField === '' ? 'manage' : this.configField;
    if (this.configField === 'voice') this.onAuditionStop();
    if (!this.fixedIsland && field !== 'manage') this.captureInlineConfigurationGeometry(field);
    this.configField = field;
    this.configIdentity = `${field}:${++this.configGeneration}`;
    this.configOverlayVisible = true;
    this.onTemporaryLayerChange(true);
  }

  private configurationChoices(): ReaderTtsConfigChoice[] {
    const online = this.onlineServicePage();
    return readerTtsConfigChoices(this.configField === '' || this.configField === 'manage' ? 'engine' : this.configField,
      online ? 'http-tts:configuration' : this.engine, this.httpEngines, this.voiceOptions);
  }

  private configurationSelectedId(): string {
    if (this.configField === 'engine' || this.configField === 'manage') return this.engine;
    if (this.configField === 'language') return this.language;
    if (this.configField === 'voice') return `voice:${this.language}:${this.person}`;
    if (this.configField === 'session') return this.allowMixing ? 'mix' : 'exclusive';
    return this.failurePolicy;
  }

  private configurationMessage(): string {
    if (this.configField !== 'voice' && this.configField !== 'language') return '';
    if (this.onlineServicePage()) return '音色和语言由在线服务的配置决定，可在“管理在线 TTS”中编辑。';
    return this.voiceOptions.length === 0 ? '当前没有可用的系统音色，请先在系统中安装或启用语音服务，也可以配置在线 TTS。' : '';
  }

  private async previewConfigurationVoice(id: string, identity: string): Promise<void> {
    // The modal keeps its own editor admission during its measurement reflow.
    const admission: ReaderTtsVoicePickerAudition = {
      mounted: this.configMounted, pickerIdentity: this.configIdentity, callbackIdentity: identity,
      voicePicker: this.configField === 'voice', editorInputCurrent: this.editorInputCurrent?.() ?? this.fullInput(),
    };
    const current = readerTtsVoicePickerAuditionCurrent(admission);
    const observing = READER_LAYOUT_DEBUG_BUILD && AppStorage.get<boolean>('readerLayoutInvariantAutomation') === true;
    if (observing) {
      hilog.info(0x5244, 'Reader', 'READER_VM_TTS_AUDITION_INPUT picker-owner mounted=%{public}d voice=%{public}d identity=%{public}d editor=%{public}d current=%{public}d',
        Number(admission.mounted), Number(admission.voicePicker),
        Number(admission.pickerIdentity.length > 0 && admission.pickerIdentity === admission.callbackIdentity),
        Number(admission.editorInputCurrent), Number(current));
    }
    if (!current) return;
    const voice = this.voiceOptions.find((item: ReaderTtsVoiceOption): boolean => readerTtsVoiceId(item) === id);
    if (observing) {
      hilog.info(0x5244, 'Reader', 'READER_VM_TTS_AUDITION_INPUT picker-voice-found=%{public}d', Number(voice !== undefined));
    }
    if (voice === undefined) throw new Error('当前音色已不可用，请重新选择');
    await this.onVoiceAudition(voice.language, voice.person);
  }

  private async commitConfiguration(id: string, identity: string): Promise<void> {
    if (!this.fullInput() || !this.configOverlayVisible || identity !== this.configIdentity || this.configField === '' ||
      !this.configurationChoices().some((choice: ReaderTtsConfigChoice): boolean => choice.id === id)) return;
    const field = this.configField;
    if (field === 'engine' || field === 'manage') {
      if (id !== this.engine) await this.onEngineChange(id);
    } else if (field === 'session') {
      // The displayed accepted value may precede an in-flight native choice.
      // Its owner decides whether this selection supersedes or is a no-op.
      this.onAllowMixingChange(id === 'mix');
    } else if (field === 'failure') {
      if (id !== this.failurePolicy) this.onFailurePolicyChange(id === 'skip' ? 'skip' : 'stop');
    } else {
      const voice = field === 'voice' ? this.voiceOptions.find((item: ReaderTtsVoiceOption): boolean => readerTtsVoiceId(item) === id) :
        this.voiceOptions.find((item: ReaderTtsVoiceOption): boolean => item.language === id && item.person === this.person) ??
        this.voiceOptions.find((item: ReaderTtsVoiceOption): boolean => item.language === id);
      if (voice !== undefined)
        this.onVoiceChange(voice.language, voice.person);
    }
  }
  private syncMorphScroll(): void {
    const offset = this.scroller.currentOffset()?.yOffset;
    if (offset === undefined || !Number.isFinite(offset)) return;
    const path = this.minimumScrollPath;
    if (path !== undefined) {
      const target = sampleReaderControlMorphScrollPath(path, this.p());
      this.scrollMotion = observeReaderControlMorphScroll(this.scrollMotion, offset, false);
      if (Math.abs(offset - target) > .1) this.scroller.scrollTo({ xOffset: 0, yOffset: target, animation: false });
      if (this.currentInputEnabled() && (this.p() === 0 || this.p() === 1)) {
        this.minimumQuickScrollOffset = this.p() === 0 ? path.quickOffset : 0;
        this.minimumScrollPath = undefined;
      }
      return;
    }
    if (this.quickMinimumScrollPresentation()) {
      this.scrollMotion = observeReaderControlMorphScroll(this.scrollMotion, offset, false);
      this.minimumQuickScrollOffset = offset;
      return;
    }
    const update = advanceReaderControlMorphScroll(this.scrollMotion, this.motionProgress,
      this.currentInputEnabled(), offset);
    this.scrollMotion = update.state;
    if (update.targetOffset !== undefined) {
      this.scroller.scrollTo({ xOffset: 0, yOffset: update.targetOffset, animation: false });
      this.onFullDidScroll();
    }
  }
  private onFullDidScroll(): void {
    if (this.sourceOnly !== 'none') return;
    const offset = this.scroller.currentOffset()?.yOffset;
    if (offset === undefined || !Number.isFinite(offset)) return;
    this.scrollMotion = observeReaderControlMorphScroll(this.scrollMotion,
      offset, this.fullInput());
    if (this.quickMinimumScrollPresentation()) this.minimumQuickScrollOffset = offset;
    this.reportMorphActor();
  }
  private nativeScrollDelta(y: number, source: ScrollSource): OffsetResult {
    if (this.quickMinimumScrollInput() || (this.minimumScrollPath !== undefined && source === ScrollSource.SCROLLER))
      return { xOffset: 0, yOffset: y };
    return { xOffset: 0, yOffset: readerControlMorphScrollAllowsNative(this.scrollMotion,
      this.fullInput(), source === ScrollSource.SCROLLER) ? y : 0 };
  }
  private sharedScrollTranslation(): number {
    if (this.minimumScrollPath !== undefined) return this.scrollMotion.nativeScrollOffset -
      sampleReaderControlMorphScrollPath(this.minimumScrollPath, this.p());
    if (this.quickMinimumScrollPresentation()) return 0;
    return readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress);
  }
  private quickMinimumScrollInput(): boolean {
    return this.currentInputEnabled() && this.quickMinimumScrollPresentation();
  }

  private quickMinimumScrollPresentation(): boolean {
    const profile = this.selectedMinimum();
    return this.p() === 0 && profile !== undefined &&
      !readerControlExtentFits(profile.minimum.quick.heightVp, this.availableHeight);
  }

  private fullOnlyScrollTranslation(): number {
    return readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress, 'fullOnly');
  }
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
    const seek = this.playbackExtraHeight();
    const full = sampleReaderControlTts(1, this.availableWidth, 0, seek, this.onlineServicePage(), this.selectedMinimum());
    const actor = kind === 'playback' ? full.playback : kind === 'timer' ? full.timer : full.speed;
    return readerControlMotionOutlineOpacity(this.motionProgress, actor.y, actor.height,
      this.fullViewportHeight, this.scrollMotion.fullScrollOffset);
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
      this.scrollMotion.fullScrollOffset, density, this.playbackExtraHeight(), this.effectiveRate()], (): string => {
      const seek = this.playbackExtraHeight();
      const full = sampleReaderControlTts(1, this.availableWidth, 0, seek, this.onlineServicePage(), this.selectedMinimum());
      const quick = sampleReaderControlTts(0, this.availableWidth, 0, seek, this.onlineServicePage(), this.selectedMinimum());
      const current = this.frame();
      const a = kind === 'playback' ? full.playback : kind === 'timer' ? full.timer : full.speed;
      const b = kind === 'playback' ? current.playback : kind === 'timer' ? current.timer : current.speed;
      const c = kind === 'playback' ? quick.playback : kind === 'timer' ? quick.timer : quick.speed;
      const clips = readerControlMotionClipRects(this.p(), a, b, c,
        this.fullViewportHeight, this.scrollMotion.fullScrollOffset);
      return readerControlMotionClipPath(kind === 'timer' ?
        readerControlTtsTimerVisibleRects(clips, current,
          readerControlMotionClipRects(this.p(), full.speed, current.speed, quick.speed,
            this.fullViewportHeight, this.scrollMotion.fullScrollOffset)) : clips, density);
    });
  }
  private sharedInput(): boolean {
    return this.currentInputEnabled() && (this.fixedIsland || this.p() === 0 || this.p() === 1);
  }
  private playbackLabel(): string {
    return this.displayedFacts()?.playbackLabel ?? readerControlTtsPlaybackLabel(this.state);
  }
  private actorId(full: boolean): string {
    if (this.sourceOnly !== 'none') return '';
    if ((this.form === 'full') === full) return readerSessionMorphActorId(readerControlPlaybackSourceKind('tts', this.form));
    return full ? 'reader-control-tts-playback' : 'reader-control-tts-viewport';
  }
  private actorMeasurementScope(): string {
    // The fixed island measures its own card independently of the legacy morph frame.
    const actor = this.fixedIsland ? undefined : this.frame().playback;
    return JSON.stringify([this.minimumIdentity, this.readerWindowMetricsRevision, this.availableWidth,
      this.availableHeight, this.fullViewportHeight, this.form, this.fixedIsland ? 0 : this.p(),
      this.fixedIsland, actor?.x, actor?.y]);
  }
  private measuredActorCurrent(): boolean {
    if (this.selectedMinimum() === undefined ||
      (!this.fixedIsland && (this.form === 'quick' ? this.p() !== 0 : this.p() !== 1))) return false;
    const full = this.form === 'full';
    const rect = full ? this.fullMeasurement : this.quickMeasurement;
    const scope = full ? this.fullMeasurementScope : this.quickMeasurementScope;
    const width = full ? this.frame().playback.width : this.availableWidth;
    const height = full ? this.frame().playback.height : this.fixedIsland ? this.islandPlaybackHeight() : this.availableHeight;
    if (rect === undefined || scope !== this.actorMeasurementScope() || rect.width <= 0 || rect.height <= 0) return false;
    const sizeError = Math.max(Math.abs(rect.width - width), Math.abs(rect.height - height));
    return this.fixedIsland && !full ? sizeError <= 0.5 : sizeError < 0.1;
  }
  private measureActor(full: boolean, area: Area): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached) return;
    const rect: ReaderControlPlaybackMeasuredRect = { left: Number(area.globalPosition.x),
      top: Number(area.globalPosition.y), width: Number(area.width), height: Number(area.height) };
    if (full) {
      const offset = this.scroller.currentOffset()?.yOffset;
      if (offset === undefined || !Number.isFinite(offset)) return;
      this.fullMeasurement = rect;
      this.fullMeasurementScope = this.actorMeasurementScope();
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
    // Other existing reports (visibility, form, theme and scroll) share the
    // same admission as key refresh, so none can re-sign an old native rect
    // with the newly selected natural layout key.
    if (this.minimumIdentity.length > 0 && !this.measuredActorCurrent()) return;
    const full = this.fullMeasurement;
    let scrolled: ReaderControlPlaybackMeasuredRect | undefined = undefined;
    if (this.form === 'full' && full !== undefined) {
      const offset = this.scroller.currentOffset()?.yOffset;
      if (offset === undefined || !Number.isFinite(offset)) return;
      scrolled = { left: full.left, top: full.top - (offset - this.fullMeasurementScrollOffset),
        width: full.width, height: full.height };
    }
    const quick = this.quickMeasurement;
    const islandOffset = this.fixedIsland ? (this.scroller.currentOffset()?.yOffset ?? 0) - this.islandMeasurementScrollOffset : 0;
    const scrolledQuick: ReaderControlPlaybackMeasuredRect | undefined = quick === undefined || islandOffset === 0 ? quick :
      { left: quick.left, top: quick.top - islandOffset, width: quick.width, height: quick.height };
    const rect = readerControlPlaybackMeasuredSource(this.form, scrolledQuick, scrolled);
    if (rect !== undefined) this.onMorphActorMeasured(readerControlPlaybackSourceKind('tts', this.form),
      rect.left, rect.top, rect.width, rect.height);
  }
  private transport(kind: ReaderControlTransportKind): ReaderControlActorFrame {
    if (kind === 'previous') return this.frame().previous;
    if (kind === 'toggle') return this.frame().toggle;
    if (kind === 'stop') return this.frame().stop;
    return this.frame().next;
  }

  private transportResponse(kind: ReaderControlTransportKind): Rectangle {
    const frame = this.frame();
    const paints = [frame.previous, frame.toggle, frame.stop, frame.next];
    const allocation = readerControlPaidResponses(paints, readerControlActor(0, 0, frame.playback.width, frame.playback.height));
    const index = kind === 'previous' ? 0 : kind === 'toggle' ? 1 : kind === 'stop' ? 2 : 3;
    const target = paints[index], paint = this.transportPaint(kind), response = allocation[index].response;
    return { x: response.x - target.x - paint.x, y: response.y - target.y - paint.y,
      width: response.width, height: response.height };
  }

  private transportPaint(kind: ReaderControlTransportKind): ReaderControlActorFrame {
    const p = this.p();
    const target = this.transport(kind);
    const width = Math.min(target.width, kind === 'toggle' ? 36 + 22 * p : kind === 'stop' ?
      Math.max(28 + 29 * p, 10 + (18 + (this.textMinimum()?.stopLabelWidth ?? 24)) * p) : 28 + 14 * p);
    const height = Math.min(target.height, kind === 'toggle' ? 36 + 22 * p : kind === 'stop' ?
      Math.max(28 - 7 * p, ((this.textMinimum()?.stopLabel ?? 14) + 7) * p) : 28 + 14 * p);
    return { x: (target.width - width) / 2, y: (target.height - height) / 2,
      width: width, height: height, opacity: 1 };
  }

  private transportGlyphSize(kind: ReaderControlTransportKind): number {
    if (kind === 'toggle') return this.isActivelySpeaking() ? 13 + 7 * this.p() : 14 + 8 * this.p();
    return kind === 'stop' ? 10 : 17 + 9 * this.p();
  }

  private timerCardLayout(): ReaderTtsTimerCardLayout {
    return readerTtsTimerCardLayout(this.textMinimum()?.timerPreset ?? 44,
      this.textMinimum()?.timerPresetPaint ?? 36, this.textMinimum()?.timerCustom ?? 48);
  }

  build() {
    if (this.moreSheetMode) {
      this.moreSheetContent();
    } else if (!this.preparedMinimumRequired || this.presentationPrepared() !== undefined) {
    if (this.fixedIsland && this.sourceOnly === 'none') {
      this.islandContent();
    } else if (this.fixedIsland && this.sourceOnly === 'quick') {
      if (this.sourceMinimumCurrent()) this.islandPlaybackContents();
    } else if (this.sourceOnly !== 'none') {
      this.launchSourceContent();
    } else {
      this.normalContent();
    }

    }
  }

  private cachedIslandPlaybackLayoutKey: string = '';
  private cachedIslandPlaybackLayout: ReaderIslandPlaybackLayout | undefined = undefined;

  private islandPlaybackLayout(): ReaderIslandPlaybackLayout {
    this.readerWindowMetricsRevision;
    const scale = ReaderWindowCoordinator.metrics().systemFontScale;
    const actionChars = Math.max(this.controlText('previous').length, this.controlText('next').length);
    const key = `${this.readerWindowMetricsRevision}|${this.availableWidth}|${scale}|${actionChars}`;
    if (key === this.cachedIslandPlaybackLayoutKey && this.cachedIslandPlaybackLayout !== undefined) {
      return this.cachedIslandPlaybackLayout;
    }
    this.cachedIslandPlaybackLayoutKey = key;
    this.cachedIslandPlaybackLayout = readerIslandTransportLayout(this.availableWidth, scale, actionChars);
    return this.cachedIslandPlaybackLayout;
  }

  private islandPlaybackHeight(): number { return READER_ISLAND_C1_STRIP_HEIGHT; }

  private shouldScrollTtsIsland(): boolean {
    return this.availableHeight < 188 || this.fontScale >= 1.3 || this.displayError().length > 0;
  }

  private ttsStripProgress(): number {
    const state = this.displayState();
    const total = state.totalSlices;
    const index = state.sliceIndex ?? 0;
    if (total <= 1) return 0;
    return Math.min(100, Math.max(0, Math.round((index / (total - 1)) * 100)));
  }

  private cycleTtsTimerPreset(): void {
    if (!this.currentInputEnabled()) return;
    const current: number | 'chapterEnd' | -1 = this.timerMode === 'chapterEnd' ? 'chapterEnd' :
      this.timerSeconds === 0 && (this.timerMinutes === 0 || this.timerMinutes === 15 || this.timerMinutes === 30) ?
        this.timerMinutes : -1;
    const presets: (number | 'chapterEnd')[] = [0, 15, 30, 'chapterEnd'];
    const idx = current === -1 ? -1 : presets.indexOf(current);
    const next = idx >= 0 ? presets[(idx + 1) % presets.length] : 15;
    this.chooseTimerPreset(next);
  }

  private commitRatePreset(targetRate: number): void {
    if (!this.currentInputEnabled()) return;
    const rate = Math.round(targetRate * READER_TTS_RATE_STEP_SCALE) / READER_TTS_RATE_STEP_SCALE;
    this.ratePreview = -1;
    this.pendingRate = rate;
    const generation = ++this.rateInputGeneration;
    this.onRateChange(rate, (): void => {
      if (generation === this.rateInputGeneration) this.pendingRate = -1;
    });
  }

  private selectMoreEngine(engineId: string): void {
    if (!this.currentInputEnabled() || this.serviceBusy || engineId === this.engine) return;
    const generation = ++this.serviceGeneration;
    this.serviceBusy = true;
    void this.onEngineChange(engineId).finally((): void => {
      if (generation === this.serviceGeneration) this.serviceBusy = false;
    });
  }

  private toggleMoreVoiceAudition(voice: ReaderTtsVoiceOption): void {
    if (!this.currentInputEnabled()) return;
    const key = `${voice.language}:${voice.person}`;
    if (this.moreAuditionVoiceKey === key) {
      this.moreAuditionVoiceKey = '';
      this.onAuditionStop();
      return;
    }
    this.moreAuditionVoiceKey = key;
    void this.onVoiceAudition(voice.language, voice.person).catch((): void => {
      if (this.moreAuditionVoiceKey === key) this.moreAuditionVoiceKey = '';
    });
  }

  @Builder
  private islandRows() {
    Column({ space: 6 }) {
      if (!this.sourceDetached) {
        this.islandPlayback();
      } else if (this.sourceHandoffPending) {
        Blank().width(this.availableWidth).height(this.islandPlaybackHeight())
          .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => {
            if (visible && ratio > 0) this.onMorphActorVisible(readerControlPlaybackSourceKind('tts', this.form));
          });
      } else {
        Blank().height(this.islandPlaybackHeight());
      }
      if (this.displayError().length > 0) {
        Text(this.displayError())
          .width('100%')
          .padding(10)
          .fontFamily(MESSAGE_BODY.fontFamily)
          .fontWeight(MESSAGE_BODY.fontWeight)
          .fontSize(MESSAGE_BODY.fontSizeFp)
          .fontColor(readerAppColor('TOK_DANGER', this.appScheme))
          .attributeModifier(new ReaderPanelFrame('reader-island-card', this.appScheme, false, undefined, undefined, this.isFrostedInner()));
      }
      ReaderIslandTealSliderRow({
        scheme: this.appScheme,
        frosted: this.isFrostedInner(),
        label: '朗读语速',
        readout: this.effectiveRate().toFixed(2) + '×',
        readoutWidth: 48,
        value: this.effectiveRate(),
        min: READER_TTS_RATE_MIN,
        max: READER_TTS_RATE_MAX,
        step: READER_TTS_RATE_STEP,
        enabledInput: this.sharedInput(),
        sliderId: 'reader-control-tts-rate-slider',
        accessibleLabel: '朗读语速',
        onSliderChange: (value: number, mode: SliderChangeMode): void => this.changeRateSlider(value, mode),
      });
      ReaderIslandTimerMoreRow({
        scheme: this.appScheme,
        frosted: this.isFrostedInner(),
        timerText: `定时：${this.timerCaption()}`,
        moreText: '更多',
        enabledInput: this.currentInputEnabled(),
        reduceMotion: this.reduceMotion,
        timerButtonId: 'reader-control-tts-timer-cycle',
        moreButtonId: 'reader-control-tts-more',
        onCycleTimer: (): void => this.cycleTtsTimerPreset(),
        onOpenMore: (): void => { if (this.currentInputEnabled()) this.onOpenMore(); },
      });
    }.width('100%');
  }

  @Builder
  private islandContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column() {
        if (this.shouldScrollTtsIsland()) {
          Scroll(this.scroller) {
            this.islandRows();
          }.width('100%').height('100%').scrollBar(BarState.Off).edgeEffect(EdgeEffect.None)
            .onDidScroll((): void => this.reportMorphActor());
        } else {
          Column() {
            this.islandRows();
          }.width('100%').height('100%').justifyContent(FlexAlign.Start);
        }
      }.width('100%').height('100%').hitTestBehavior(this.configField === '' && this.currentInputEnabled() ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.configField === '' ? 'auto' : 'no-hide-descendants');
    }.id(this.moduleRootId()).width(this.availableWidth).height(this.availableHeight).clip(true)
      .bindContentCover(this.configField !== '', this.islandConfigurationCover, this.islandCoverOptions());
  }

  @Builder
  private moreSheetContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column({ space: 12 }) {
        if (this.displayError().length > 0) {
          Text(this.displayError())
            .width('100%')
            .padding(12)
            .borderRadius(12)
            .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_DANGER', this.appScheme) })
            .fontFamily(MESSAGE_BODY.fontFamily)
            .fontWeight(MESSAGE_BODY.fontWeight)
            .fontSize(MESSAGE_BODY.fontSizeFp)
            .fontColor(readerAppColor('TOK_DANGER', this.appScheme));
        }

        if (this.displayState().totalSlices > 1) {
          Column({ space: 6 }) {
            Row() {
              Text('朗读进度位置')
                .fontSize(14)
                .fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
                .lineHeight('20fp')
                .layoutWeight(1);
              Text(`${(this.displayState().sliceIndex ?? 0) + 1} / ${this.displayState().totalSlices}`)
                .fontSize(12)
                .fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
                .fontFeature('"tnum" 1')
                .lineHeight('18fp');
            }.width('100%');
            Slider({
              value: this.displayState().sliceIndex ?? 0,
              min: 0,
              max: this.displayState().totalSlices - 1,
              step: 1,
            })
              .id('reader-control-tts-seek-slider')
              .attributeModifier(new ReaderPaperMaterial())
              .width('100%')
              .height(34)
              .responseRegion(readerUnionTouchRegion('100%', 34))
              .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
              .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.appScheme))
              .enabled(true)
              .accessibilityText('跳转朗读句子')
              .onChange((value: number, mode: SliderChangeMode): void => this.changeSeekSlider(value, mode));
          }
          .width('100%')
          .padding(14)
          .borderRadius(14)
          .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });
        }

        // Rate slider + presets
        Column({ space: 8 }) {
          Row() {
            Text('朗读语速')
              .fontSize(14)
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .lineHeight('20fp')
              .layoutWeight(1);
            Text(this.effectiveRate().toFixed(2) + '×')
              .fontSize(14)
              .fontWeight(FontWeight.Bold)
              .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
              .fontFeature('"tnum" 1')
              .lineHeight('20fp');
          }.width('100%');
          Slider({
            value: this.effectiveRate(),
            min: READER_TTS_RATE_MIN,
            max: READER_TTS_RATE_MAX,
            step: READER_TTS_RATE_STEP,
          })
            .attributeModifier(new ReaderPaperMaterial())
            .width('100%')
            .height(34)
            .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.appScheme))
            .enabled(true)
            .accessibilityText('朗读语速')
            .onChange((value: number, mode: SliderChangeMode): void => this.changeRateSlider(value, mode));
          Row({ space: 6 }) {
            ForEach([0.8, 1.0, 1.25, 1.5, 2.0], (preset: number): void => {
              Button(`${preset.toFixed(preset === 1.25 ? 2 : 1)}×`, { stateEffect: true })
                .layoutWeight(1)
                .height(32)
                .borderRadius(10)
                .backgroundColor(readerAppColor(Math.abs(this.effectiveRate() - preset) < 0.03 ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
                .border({
                  width: TOK_BORDER_W,
                  color: readerAppColor(Math.abs(this.effectiveRate() - preset) < 0.03 ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appScheme),
                })
                .fontSize(12)
                .fontWeight(Math.abs(this.effectiveRate() - preset) < 0.03 ? FontWeight.Medium : FontWeight.Regular)
                .fontColor(readerAppColor(Math.abs(this.effectiveRate() - preset) < 0.03 ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
                .enabled(true)
                .onClick((): void => this.commitRatePreset(preset));
            }, (preset: number): string => preset.toString());
          }.width('100%');
        }
        .width('100%')
        .padding(14)
        .borderRadius(14)
        .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });

        // Timer card
        Column({ space: 10 }) {
          Row() {
            Text('定时停止')
              .fontSize(14)
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .lineHeight('20fp')
              .layoutWeight(1);
            Text(this.timerCaption())
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
              .fontFeature('"tnum" 1')
              .lineHeight('18fp');
          }.width('100%');
          Row({ space: 6 }) {
            this.moreTimerPreset('关闭', 0);
            this.moreTimerPreset('15分钟', 15);
            this.moreTimerPreset('30分钟', 30);
            this.moreTimerPreset('章末', 'chapterEnd');
          }.width('100%');
          Row() {
            Text('定时分钟')
              .fontSize(13)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .lineHeight('18fp')
              .layoutWeight(1);
            ReaderIslandCapsuleStepper({
              scheme: this.appScheme,
              valueLabel: `${this.displayTimerDigits(true)}分`,
              minusLabel: '−',
              plusLabel: '+',
              minusAvailable: this.islandTimerStepAvailable(true, -1),
              plusAvailable: this.islandTimerStepAvailable(true, 1),
              enabledInput: this.currentInputEnabled() && this.configField === '',
              reduceMotion: this.reduceMotion,
              minusId: 'reader-tts-more-min-minus',
              valueId: 'reader-tts-more-min-value',
              plusId: 'reader-tts-more-min-plus',
              minusAccessibleLabel: '减少朗读定时分钟',
              plusAccessibleLabel: '增加朗读定时分钟',
              onMinus: (): void => { this.stepTimer(true, -1); },
              onPlus: (): void => { this.stepTimer(true, 1); },
            });
          }.width('100%').alignItems(VerticalAlign.Center);
          Row() {
            Text('定时秒数')
              .fontSize(13)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .lineHeight('18fp')
              .layoutWeight(1);
            ReaderIslandCapsuleStepper({
              scheme: this.appScheme,
              valueLabel: `${this.displayTimerDigits(false)}秒`,
              minusLabel: '−',
              plusLabel: '+',
              minusAvailable: this.islandTimerStepAvailable(false, -1),
              plusAvailable: this.islandTimerStepAvailable(false, 1),
              enabledInput: this.currentInputEnabled() && this.configField === '',
              reduceMotion: this.reduceMotion,
              minusId: 'reader-tts-more-sec-minus',
              valueId: 'reader-tts-more-sec-value',
              plusId: 'reader-tts-more-sec-plus',
              minusAccessibleLabel: '减少朗读定时秒钟',
              plusAccessibleLabel: '增加朗读定时秒钟',
              onMinus: (): void => { this.stepTimer(false, -1); },
              onPlus: (): void => { this.stepTimer(false, 1); },
            });
          }.width('100%').alignItems(VerticalAlign.Center);
        }
        .width('100%')
        .padding(14)
        .borderRadius(14)
        .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });

        // Engine & Inline Voices card
        Column({ space: 10 }) {
          Row() {
            Text('语音引擎与音色')
              .fontSize(14)
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .lineHeight('20fp')
              .layoutWeight(1);
            Text(this.currentEngineLabel())
              .fontSize(12)
              .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
              .lineHeight('18fp')
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis });
          }.width('100%');
          Row({ space: 6 }) {
            Button('系统内置语音', { stateEffect: true })
              .layoutWeight(1)
              .height(34)
              .borderRadius(10)
              .backgroundColor(readerAppColor(!this.isHttpEngineSelected() ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
              .border({
                width: TOK_BORDER_W,
                color: readerAppColor(!this.isHttpEngineSelected() ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appScheme),
              })
              .fontSize(12)
              .fontWeight(!this.isHttpEngineSelected() ? FontWeight.Medium : FontWeight.Regular)
              .fontColor(readerAppColor(!this.isHttpEngineSelected() ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
              .enabled(!this.serviceBusy)
              .onClick((): void => this.selectMoreEngine('system'));
            if (this.httpEngines.length > 0) {
              Button('在线语音服务', { stateEffect: true })
                .layoutWeight(1)
                .height(34)
                .borderRadius(10)
                .backgroundColor(readerAppColor(this.isHttpEngineSelected() ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
                .border({
                  width: TOK_BORDER_W,
                  color: readerAppColor(this.isHttpEngineSelected() ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appScheme),
                })
                .fontSize(12)
                .fontWeight(this.isHttpEngineSelected() ? FontWeight.Medium : FontWeight.Regular)
                .fontColor(readerAppColor(this.isHttpEngineSelected() ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
                .enabled(!this.serviceBusy)
                .onClick((): void => this.selectMoreEngine(this.onlineEngineId()));
            }
          }.width('100%');
          if (!this.isHttpEngineSelected() && this.voiceOptions.length > 0) {
            Column({ space: 6 }) {
              ForEach(this.voiceOptions, (voice: ReaderTtsVoiceOption): void => {
                Row({ space: 8 }) {
                  Column({ space: 2 }) {
                    Text(voice.label)
                      .fontSize(13)
                      .fontWeight(voice.language === this.language && voice.person === this.person ? FontWeight.Medium : FontWeight.Regular)
                      .fontColor(readerAppColor(
                        voice.language === this.language && voice.person === this.person ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK',
                        this.appScheme,
                      ))
                      .lineHeight('18fp')
                      .maxLines(1)
                      .textOverflow({ overflow: TextOverflow.Ellipsis });
                    Text(readerTtsLanguageLabel(voice.language))
                      .fontSize(11)
                      .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
                      .lineHeight('15fp')
                      .maxLines(1)
                      .textOverflow({ overflow: TextOverflow.Ellipsis });
                  }
                  .layoutWeight(1)
                  .alignItems(HorizontalAlign.Start)
                  .onClick((): void => { if (this.currentInputEnabled()) this.onVoiceChange(voice.language, voice.person); });

                  Button(this.moreAuditionVoiceKey === `${voice.language}:${voice.person}` ? '停止' : '试听', { stateEffect: true })
                    .height(28)
                    .padding({ left: 10, right: 10 })
                    .borderRadius(14)
                    .backgroundColor(readerAppColor('TOK_READ_CIRCLE', this.appScheme))
                    .fontSize(11)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
                    .enabled(true)
                    .onClick((): void => this.toggleMoreVoiceAudition(voice));
                }
                .width('100%')
                .padding({ left: 10, right: 10, top: 8, bottom: 8 })
                .borderRadius(10)
                .backgroundColor(readerAppColor(
                  voice.language === this.language && voice.person === this.person ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL',
                  this.appScheme,
                ))
                .border({
                  width: TOK_BORDER_W,
                  color: readerAppColor(
                    voice.language === this.language && voice.person === this.person ? 'TOK_READ_PRIMARY' : 'TOK_LINE',
                    this.appScheme,
                  ),
                });
              }, (voice: ReaderTtsVoiceOption): string => `${voice.language}:${voice.person}`);
            }.width('100%');
          }
          if (this.isHttpEngineSelected()) {
            this.islandConfigurationRow('manage');
          }
          this.islandConfigurationRow('language');
          this.islandConfigurationRow('session');
          this.islandConfigurationRow('failure');
        }
        .width('100%')
        .padding(14)
        .borderRadius(14)
        .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });

        // 5 behavior switches card
        Column({ space: 8 }) {
          this.islandAudioToggle('followHighlight');
          Divider().color(readerAppColor('TOK_LINE', this.appScheme)).strokeWidth(TOK_BORDER_W);
          this.islandAudioToggle('pauseOnInterruption');
          Divider().color(readerAppColor('TOK_LINE', this.appScheme)).strokeWidth(TOK_BORDER_W);
          this.islandAudioToggle('allowMixing');
          Divider().color(readerAppColor('TOK_LINE', this.appScheme)).strokeWidth(TOK_BORDER_W);
          this.islandAudioToggle('backgroundPlayback');
          Divider().color(readerAppColor('TOK_LINE', this.appScheme)).strokeWidth(TOK_BORDER_W);
          this.islandAudioToggle('keepScreenOn');
        }
        .width('100%')
        .padding(14)
        .borderRadius(14)
        .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });
      }.width('100%');
    }.width('100%')
      .bindContentCover(this.configField !== '', this.islandConfigurationCover, this.islandCoverOptions());
  }

  @Builder
  private moreTimerPreset(label: string, value: number | 'chapterEnd') {
    Button(label, { stateEffect: true })
      .layoutWeight(1)
      .height(32)
      .borderRadius(10)
      .backgroundColor(readerAppColor(this.timerPresetIsSelected(value) ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
      .border({
        width: TOK_BORDER_W,
        color: readerAppColor(this.timerPresetIsSelected(value) ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appScheme),
      })
      .fontSize(12)
      .fontWeight(this.timerPresetIsSelected(value) ? FontWeight.Medium : FontWeight.Regular)
      .fontColor(readerAppColor(this.timerPresetIsSelected(value) ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
      .enabled(true)
      .onClick((): void => { if (this.currentInputEnabled()) this.chooseTimerPreset(value); });
  }

  private moduleRootId(): string {
    return 'reader-control-module-tts';
  }

  @Builder
  private islandPlayback() {
    Stack() { this.islandPlaybackContents(); }
      .id(this.actorId(false)).width(this.availableWidth).height(this.islandPlaybackHeight())
      .onDisAppear((): void => {
        if (this.sourceDetached && this.sourceTransferGeneration > 0)
          this.onMorphActorRetired(this.sourceTransferGeneration, this.actorId(false));
      })
      .onAreaChange((_old: Area, area: Area): void => this.measureActor(false, area))
      .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => this.reportActorVisible(false, visible, ratio));
  }

  @Builder
  private islandPlaybackContents() {
    ReaderIslandC1PlaybackStrip({
      scheme: this.appScheme,
      frosted: this.isFrostedInner(),
      mode: 'tts',
      chapterTitle: this.chapterTitle.length > 0 ? this.chapterTitle : '语音朗读',
      statusLabel: this.statusText(),
      playing: this.isActivelySpeaking(),
      idle: !this.hasActiveQueue(),
      progressPercent: this.ttsStripProgress(),
      reduceMotion: this.reduceMotion,
      actionEnabled: this.sourceOnly === 'none' && this.currentInputEnabled(),
      previousAvailable: this.islandTransportAvailable('previous'),
      toggleAvailable: this.islandTransportAvailable('toggle'),
      stopAvailable: this.islandTransportAvailable('stop'),
      nextAvailable: this.islandTransportAvailable('next'),
      previousId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-previous' : '',
      toggleId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-toggle' : '',
      stopId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-stop' : '',
      nextId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-next' : '',
      previousAccessibleLabel: this.controlText('previous'),
      toggleAccessibleLabel: this.controlText('toggle'),
      stopAccessibleLabel: this.controlText('stop'),
      nextAccessibleLabel: this.controlText('next'),
      waveformActive: this.waveformActive && this.currentInputEnabled() && !this.sourceDetached && this.configField === '',
      waveformFrozen: this.sourceOnly !== 'none',
      frozenWaveformSample: this.frozenWaveformSample,
      onPrevious: (): void => {
        if (this.sourceOnly === 'none' && this.currentInputEnabled() && this.islandTransportAvailable('previous')) {
          this.onPrevious();
        }
      },
      onToggle: (): void => {
        if (this.sourceOnly === 'none' && this.currentInputEnabled() && this.islandTransportAvailable('toggle')) {
          this.reportMorphActor();
          this.onToggle();
        }
      },
      onStop: (): void => {
        if (this.sourceOnly === 'none' && this.currentInputEnabled() && this.islandTransportAvailable('stop')) {
          this.onStop();
        }
      },
      onNext: (): void => {
        if (this.sourceOnly === 'none' && this.currentInputEnabled() && this.islandTransportAvailable('next')) {
          this.onNext();
        }
      },
    });
  }

  @Builder
  private islandTransportRow(kinds: ReaderControlTransportKind[]) {
    // Row resolves the fractional native width before distributing weights.
    Row({ space: READER_ISLAND_PLAYBACK_ACTION_GAP }) {
      ForEach(kinds, (kind: ReaderControlTransportKind): void => {
        this.islandTransport(kind, kinds.length === 4);
      }, (kind: ReaderControlTransportKind): string => kind);
    }.width('100%').height(this.islandPlaybackLayout().rowHeight);
  }

  private islandTransportAsset(kind: ReaderControlTransportKind): string {
    if (kind === 'previous') return 'reader_tts_make_previous';
    if (kind === 'next') return 'reader_tts_make_next';
    if (kind === 'stop') return 'reader_tts_make_stop';
    return this.isActivelySpeaking() ? 'reader_tts_make_pause' : 'reader_tts_make_play';
  }

  private islandTransportAvailable(kind: ReaderControlTransportKind): boolean {
    if (this.serviceBusy || (this.onlineServicePage() && !this.isHttpEngineSelected())) return false;
    if (kind === 'toggle') return this.state.status !== 'stopping';
    if (!this.hasActiveQueue()) return false;
    if (kind === 'stop') return true;
    const index = this.state.sliceIndex;
    if (index === undefined) return false;
    // Next on the final utterance uses the existing chapter advance or completion path.
    return kind === 'next' || index > 0;
  }

  @Builder
  private islandTransport(kind: ReaderControlTransportKind, emphasizeToggle: boolean) {
    ReaderIslandAction({
      scheme: this.appScheme, kind: 'transport',
      label: kind === 'toggle' ? this.isActivelySpeaking() ? '暂停' : '播放' : kind === 'stop' ? '停止' : this.controlText(kind),
      accessibleLabel: this.controlText(kind),
      nativeId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-' + kind : '',
      tone: kind === 'toggle' ? 'selected' : kind === 'stop' ? 'stop' : 'normal',
      icon: $r(`app.media.${this.islandTransportAsset(kind)}`),
      visualAvailable: this.islandTransportAvailable(kind),
      actionReady: this.sourceOnly === 'none' && this.currentInputEnabled() && this.islandTransportAvailable(kind),
      onAction: (): void => {
        if (this.sourceOnly !== 'none' || !this.currentInputEnabled() || !this.islandTransportAvailable(kind)) return;
        if (kind === 'previous') this.onPrevious();
        else if (kind === 'next') this.onNext();
        else if (kind === 'stop') this.onStop();
        else { this.reportMorphActor(); this.onToggle(); }
      },
    }).layoutWeight(emphasizeToggle && kind === 'toggle' ? 1.25 : 1)
      .height(this.islandPlaybackLayout().rowHeight);
  }

  @Builder
  private islandRate() {
    Column({ space: 4 }) {
      this.sectionHeader({ title: '语速', meta: this.effectiveRate().toFixed(2) + '×' });
      Row() {
        Slider({ value: this.effectiveRate(), min: READER_TTS_RATE_MIN, max: READER_TTS_RATE_MAX, step: READER_TTS_RATE_STEP })
          .id('reader-control-tts-rate-slider')
          .attributeModifier(new ReaderPaperMaterial())
          .width('100%').height(34)
          .responseRegion(readerUnionTouchRegion('100%', 34))
          .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .trackColor(readerAppColor('TOK_TTS_TRACK', this.appScheme))
          .accessibilityText('朗读语速').onChange((value: number, mode: SliderChangeMode): void => this.changeRateSlider(value, mode));
      }.width('100%');
    }.width('100%').padding(8).attributeModifier(new ReaderPanelFrame('reader-island-card', this.appScheme, false, undefined, undefined, this.isFrostedInner()));
  }

  @Builder
  private islandTimer() {
    Column() {
      this.sectionHeader({ title: '定时停止', meta: this.timerCaption() });
      Row({ space: 4 }) {
        this.islandTimerPreset('关闭', 0);
        this.islandTimerPreset('15 分钟', 15);
        this.islandTimerPreset('30 分钟', 30);
        this.islandTimerPreset('章末', 'chapterEnd');
      }.width('100%').padding({ left: 8, right: 8 });
      this.islandTimerStep(true);
      this.islandTimerStep(false);
    }.width('100%').attributeModifier(new ReaderPanelFrame('reader-island-card', this.appScheme, false, undefined, undefined, this.isFrostedInner()));
  }

  @Builder
  private islandTimerPreset(label: string, value: number | 'chapterEnd') {
    ReaderButton({ scheme: this.appScheme, label,
      layout: 'full', visualSize: 'small',
      variant: this.timerPresetIsSelected(value) ? 'reader-island-selected' : 'reader-island',
      primary: this.timerPresetIsSelected(value), selectionSemantic: true, actionEnabled: true,
      onAction: (): void => this.chooseTimerPreset(value),
    }).layoutWeight(1);
  }

  @Builder
  private islandTimerStep(minutes: boolean) {
    Row({ space: 4 }) {
      Text(minutes ? '分钟' : '秒钟').layoutWeight(1).fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight).fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
      this.islandTimerAction(minutes, -1);
      Text(this.displayTimerDigits(minutes)).width(44).textAlign(TextAlign.Center)
        .fontFamily(TYPE_READER_PANEL_NUMBER.fontFamily).fontWeight(TYPE_READER_PANEL_NUMBER.fontWeight).fontSize(TYPE_READER_PANEL_NUMBER.fontSizeFp).fontFeature('"tnum" 1').fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme));
      this.islandTimerAction(minutes, 1);
    }.width('100%').padding({ left: 14, right: 14 });
  }

  @Builder
  private islandTimerAction(minutes: boolean, delta: number) {
    ReaderIslandAction({
      scheme: this.appScheme, label: delta < 0 ? '−' : '+',
      accessibleLabel: `${delta < 0 ? '减少' : '增加'}朗读${minutes ? '分钟' : '秒钟'}`,
      actionReady: this.currentInputEnabled() && this.islandTimerStepAvailable(minutes, delta),
      visualAvailable: this.islandTimerStepAvailable(minutes, delta),
      onAction: (): void => {
        if (this.islandTimerStepAvailable(minutes, delta)) this.stepTimer(minutes, delta);
      },
    });
  }

  private islandTimerStepAvailable(minutes: boolean, delta: number): boolean {
    if (this.timerMode !== 'duration') return true;
    const value = minutes ? this.timerMinutes : this.timerSeconds;
    const maximum = minutes ? READER_TTS_TIMER_MAX_MINUTES : READER_TTS_TIMER_MAX_SECONDS;
    return delta < 0 ? value > READER_TTS_TIMER_MIN : value < maximum;
  }

  @Builder
  private islandAudio() {
    Column({ space: 5 }) {
      this.sectionHeader({ title: '音频配置', meta: this.currentVoiceLabel() });
      this.islandConfigurationRow('voice');
      this.islandConfigurationRow('engine');
      this.islandConfigurationRow('language');
      this.islandConfigurationRow('session');
      this.islandConfigurationRow('failure');
      if (this.isHttpEngineSelected()) this.islandConfigurationRow('manage');
      this.islandAudioToggle('followHighlight');
      this.islandAudioToggle('pauseOnInterruption');
      this.islandAudioToggle('allowMixing');
      this.islandAudioToggle('backgroundPlayback');
      this.islandAudioToggle('keepScreenOn');
    }.width('100%').padding(8).attributeModifier(new ReaderPanelFrame('reader-island-card', this.appScheme, false, undefined, undefined, this.isFrostedInner()));
  }

  @Builder
  private islandConfigurationRow(kind: ReaderControlTtsField | 'manage') {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 8 }) {
        Text(kind === 'manage' ? '服务信息' : this.fieldLabel(kind)).flexShrink(0)
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
          .fontColor(this.islandConfigInk(kind));
        Text(kind === 'manage' ? this.displayedFacts()?.manageLabel ??
          (this.manageConfigured() ? '已配置 · 编辑' : '立即配置') : this.fieldValue(kind)).layoutWeight(1)
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
          .fontColor(this.islandConfigInk(kind)).textAlign(TextAlign.End)
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        Image($r(this.appScheme === 'night' ? 'app.media.reader_appearance_make_chevron_theme_night' :
          'app.media.reader_appearance_make_chevron')).width(14).height(14).flexShrink(0);
      }.id('reader-control-tts-choice-' + kind).width('100%').alignItems(VerticalAlign.Center)
        .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }.id(`${this.configFocusId}:${kind}`).width('100%').constraintSize({ minHeight: 44 })
      .padding({ left: 10, right: 10, top: 5, bottom: 5 }).opacity(1)
      .attributeModifier(new ReaderIslandControlFrame(this.appScheme, kind !== 'manage' || !this.serviceBusy, 'normal', 8, this.islandConfigReady(kind)))
      .enabled(kind !== 'manage' || !this.serviceBusy)
      .accessibilityText(kind === 'manage' ? (this.manageConfigured() ? '已配置在线 TTS，编辑服务信息' : '立即配置在线 TTS') :
        `${this.fieldLabel(kind)}：${this.fieldValue(kind)}，选择配置`)
      .onClick((): void => { if (this.islandConfigReady(kind)) this.openConfiguration(kind); });
  }

  private islandConfigReady(kind: ReaderControlTtsField | 'manage'): boolean {
    return this.fullInput() && this.configField === '' && (kind !== 'manage' || !this.serviceBusy);
  }

  private islandConfigInk(kind: ReaderControlTtsField | 'manage'): string {
    return readerAppColor(readerIslandControlPaint(kind !== 'manage' || !this.serviceBusy).ink, this.appScheme);
  }

  @Builder
  private islandAudioToggle(kind: ReaderControlTtsToggle) {
    ReaderIslandSwitchRow({ scheme: this.appScheme, label: this.toggleLabel(kind),
      accessibleLabel: `${this.toggleLabel(kind)}，${this.toggleValue(kind) ? '已开启' : '已关闭'}`,
      value: this.toggleValue(kind), actionReady: this.fullInput() && this.configField === '',
      onChange: (): void => this.changeToggle(kind),
    });
  }

  @Builder
  private launchSourceContent() {
    if (this.sourceMinimumCurrent()) {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        this.playback();
        if (this.sourceOnly === 'quick') { this.timer(); this.speed(); }
      }.width(this.availableWidth).height(this.availableHeight)
        .translate({ x: this.sourceOnly === 'full' ? -this.frame().playback.x : 0,
          y: this.sourceOnly === 'full' ? -this.frame().playback.y : 0 });
    }.width(this.sourceOnly === 'full' ? this.frame().playback.width : this.availableWidth)
      .height(this.sourceOnly === 'full' ? this.frame().playback.height : this.availableHeight)
      .clip(true).enabled(false).hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
    }
  }

  @Builder
  private normalContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.quickBackdrop();
      Scroll(this.scroller) {
        Stack({ alignContent: Alignment.TopStart }) {
          this.playback();
          this.timer();
          this.speed();
          Column() {
            ReaderControlTtsConfigSection({
              section: 'detail',
              displayedFacts: this.displayedFacts(),
              textMinimum: this.textMinimum(),
              fullInputEnabled: this.fullInput(),
              followHighlight: this.followHighlight,
              pauseOnInterruption: this.pauseOnInterruption,
              allowMixing: this.allowMixing,
              backgroundPlayback: this.backgroundPlayback,
              keepScreenOn: this.keepScreenOn,
              failurePolicy: this.failurePolicy,
              engine: this.engine,
              httpEngines: this.httpEngines,
              voiceOptions: this.voiceOptions,
              language: this.language,
              person: this.person,
              serviceBusy: this.serviceBusy,
              serviceTab: this.serviceTab,
              configWidth: this.frame().config.width,
              configFocusId: this.configFocusId,
              onOpenConfiguration: (origin: ReaderTtsConfigField | 'manage'): void => this.openConfiguration(origin),
              onSelectServiceType: (http: boolean): void => this.selectTtsServiceType(http),
              onToggleChange: (kind: ReaderControlTtsToggle, _next: boolean): void => this.changeToggle(kind),
            });
          }
            .width(this.frame().detail.width).height(this.frame().detail.height)
            .position({ x: this.frame().detail.x, y: this.frame().detail.y })
            .translate({ y: this.fullOnlyScrollTranslation() })
            .opacity(this.frame().detail.opacity * this.presentation().contentOpacity)
            .blur(this.presentation().contentBlur).enabled(this.p() > 0)
            .hitTestBehavior(this.fullInput() ? HitTestMode.Default : HitTestMode.None)
            .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants');
          Column() {
            ReaderControlTtsConfigSection({
              section: 'system',
              displayedFacts: this.displayedFacts(),
              textMinimum: this.textMinimum(),
              fullInputEnabled: this.fullInput(),
              followHighlight: this.followHighlight,
              pauseOnInterruption: this.pauseOnInterruption,
              allowMixing: this.allowMixing,
              backgroundPlayback: this.backgroundPlayback,
              keepScreenOn: this.keepScreenOn,
              failurePolicy: this.failurePolicy,
              engine: this.engine,
              httpEngines: this.httpEngines,
              voiceOptions: this.voiceOptions,
              language: this.language,
              person: this.person,
              serviceBusy: this.serviceBusy,
              serviceTab: this.serviceTab,
              configWidth: this.frame().config.width,
              configFocusId: this.configFocusId,
              onOpenConfiguration: (origin: ReaderTtsConfigField | 'manage'): void => this.openConfiguration(origin),
              onSelectServiceType: (http: boolean): void => this.selectTtsServiceType(http),
              onToggleChange: (kind: ReaderControlTtsToggle, _next: boolean): void => this.changeToggle(kind),
            });
          }
            .width(this.frame().config.width).height(this.frame().config.height)
            .position({ x: this.frame().config.x, y: this.frame().config.y })
            .translate({ y: this.fullOnlyScrollTranslation() })
            .opacity(this.frame().config.opacity * this.presentation().contentOpacity)
            .blur(this.presentation().contentBlur).enabled(this.p() > 0)
            .hitTestBehavior(this.fullInput() ? HitTestMode.Default : HitTestMode.None)
            .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants');
        }.width(this.availableWidth)
          .height(Math.max(this.frame().contentHeight,
            this.availableHeight + readerControlMorphScrollExtent(this.scrollMotion)));
      }.id(this.moduleRootId()).width(this.availableWidth).height(this.availableHeight).scrollBar(BarState.Off)
        .edgeEffect(EdgeEffect.None).enableScrollInteraction((this.fullInput() || this.quickMinimumScrollInput()) && this.configField === '')
        .hitTestBehavior(this.configField === '' ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.configField === '' ? 'auto' : 'no-hide-descendants')
        .onAppear((): void => this.syncMorphScroll())
        .onWillScroll((_x: number, y: number, _state: ScrollState, source: ScrollSource): OffsetResult =>
          this.nativeScrollDelta(y, source))
        .onDidScroll((): void => this.onFullDidScroll());
      this.configurationOverlay();
    }.width(this.availableWidth).height(this.availableHeight).clip(true)
      .opacity(this.sourceDetached && this.form === 'quick' ? 0 : 1)
      .id(this.actorId(false)).onAreaChange((_old: Area, area: Area): void => this.measureActor(false, area))
      .onVisibleAreaChange([0, 0.01, 1], (visible: boolean, ratio: number): void => this.reportActorVisible(false, visible, ratio))
      .bindContentCover(this.configField === 'manage', this.managerOverlay(this.configIdentity),
        this.managerCoverOptions(this.configIdentity));
  }

  @Builder
  private quickBackdrop() {
    Row().width(this.availableWidth).height(this.availableHeight)
        .linearGradient({ angle: 155, colors: [[readerAppColor('app.control.paint.FFFAF4', this.appScheme), 0], [readerAppColor('app.control.paint.F6ECDD', this.appScheme), 1]] })
        .border({ width: 0.5, color: readerAppColor('app.control.paint.66B4A697', this.appScheme) }).borderRadius(8)
        .opacity(1 - this.p()).hitTestBehavior(HitTestMode.None);
  }

  private nativeConfigurationRect(id: string): ReaderRectVp | undefined {
    try {
      const context = this.getUIContext();
      const node = context.getFrameNodeById(id);
      if (node === null) return undefined;
      const position = node.getPositionToWindowWithTransform();
      const size = context.getComponentUtils().getRectangleById(id).size;
      const width = context.px2vp(size.width), height = context.px2vp(size.height);
      if ([position.x, position.y, width, height].every(Number.isFinite) && width > 0 && height > 0) {
        return new ReaderRectVp(position.x, position.y, width, height);
      }
    } catch (_) {
      // The overlay remains bounded by the inline host if a native actor is retiring.
    }
    return undefined;
  }

  private captureInlineConfigurationGeometry(field: ReaderTtsConfigField): void {
    const host = this.nativeConfigurationRect(this.actorId(false));
    this.inlineConfigurationGeometry = { host, anchor: host === undefined ? undefined :
      this.nativeConfigurationRect(`${this.configFocusId}:${field}`) };
  }

  private managerCurrent(identity: string): boolean {
    return this.configField === 'manage' && identity === this.configIdentity;
  }

  private managerInputEnabled(identity: string): boolean {
    return this.managerCurrent(identity) && (this.editorInputCurrent?.() ?? this.currentInputEnabled());
  }

  private scheduleConfigurationFocus(identity: string, generation: number, origin?: ReaderTtsConfigField | 'manage'): void {
    if (!this.configMounted || identity.length === 0) return;
    this.getUIContext().postFrameCallback(new ReaderTtsConfigurationFocusFrame((): void => {
      if (!this.configMounted || !this.fullInput()) return;
      let target: ReaderTtsConfigField | 'manage' | 'close' = 'close';
      if (origin === undefined) {
        if (this.configIdentity !== identity || this.configGeneration !== generation || this.configField === '' || this.managerBusy) return;
      } else {
        if (this.configField !== '' || this.configGeneration !== generation + 1) return;
        target = origin;
        // Saving or deleting a service can replace the original engine row.
        if (this.onlineServicePage() && (origin === 'engine' || origin === 'language')) target = 'manage';
        if (!this.onlineServicePage() && origin === 'manage') target = 'engine';
      }
      try {
        this.getUIContext().getFocusController().requestFocus(`${this.configFocusId}:${target}`);
      } catch (_) {
        // The native focus context may already be retiring with the reader.
      }
    }));
  }

  private managerCoverOptions(identity: string): ContentCoverOptions {
    const generation = this.configGeneration;
    const origin = this.managerFocusOrigin;
    return {
      modalTransition: ModalTransition.NONE, backgroundColor: Color.Transparent, enableSafeArea: false,
      onAppear: (): void => this.scheduleConfigurationFocus(identity, generation),
      onDisappear: (): void => {
        if (this.managerCurrent(identity)) this.dismissConfiguration(false, true);
        this.scheduleConfigurationFocus(identity, generation, origin);
      },
      onWillDismiss: (action: DismissContentCoverAction): void => {
        if (!this.managerCurrent(identity)) return;
        if (this.consumeManagerKeyboardBack(action, identity)) return;
        if (this.managerBusy) return;
        if (this.managerCurrent(identity)) this.dismissConfiguration(this.fixedIsland);
      },
    };
  }

  private consumeManagerKeyboardBack(action: DismissContentCoverAction, identity: string): boolean {
    return action.reason === DismissReason.PRESS_BACK &&
      consumeReaderControlKeyboardBack(ReaderWindowCoordinator.metrics(), {
        hideTextInput: (): Promise<void> => inputMethod.getController().hideTextInput(),
        onFailure: (): void => {
          if (this.managerCurrent(identity)) hilog.warn(0x5244, 'Reader', 'TTS manager keyboard dismissal failed');
        },
      });
  }

  private islandCoverOptions(): ContentCoverOptions {
    return {
      // The content-cover root uses full-window coordinates. The panel owns the interactive safe bounds.
      modalTransition: ModalTransition.NONE, backgroundColor: Color.Transparent, enableSafeArea: false,
      onWillDismiss: (action: DismissContentCoverAction): void => {
        if (!this.configMounted || this.configField === '') return;
        if (this.configField === 'manage' &&
          (this.consumeManagerKeyboardBack(action, this.configIdentity) || this.managerBusy)) return;
        this.dismissConfiguration(true);
      },
      onDisappear: (): void => {
        if (this.configField !== '') this.dismissConfiguration(false, true);
        const focus = this.islandConfigurationReturnFocus;
        this.islandConfigurationReturnFocus = undefined;
        if (focus !== undefined) this.scheduleConfigurationFocus(focus.identity, focus.generation, focus.origin);
      },
    };
  }

  @Builder
  private islandConfigurationCover() {
    if (this.configField === 'manage') {
      this.managerOverlay(this.configIdentity);
    } else {
      this.configurationOverlay();
    }
  }

  @Builder
  private managerOverlay(identity: string) {
    ReaderTtsConfigOverlay({ title: '第三方 TTS 配置', manager: true, windowModal: true,
      overlayVisible: this.configOverlayVisible,
      engines: this.httpEngines, engine: this.onlineEngineId(), selectionId: identity,
      closeFocusId: `${this.configFocusId}:close`,
      recoveryView: this.configurationRecovery,
      listLoading: this.configurationLoading, listLoadFailed: this.configurationLoadFailed,
      inputCurrent: (): boolean => this.managerInputEnabled(identity),
      onChoose: (id: string, selectedIdentity: string): Promise<void> => this.commitConfiguration(id, selectedIdentity),
      onPut: (config: ReaderTtsConfigurationDraft): Promise<void> =>
        this.managerInputEnabled(identity) ? this.onHttpEnginePut(config) : Promise.resolve(),
      onDelete: (id: number): Promise<void> =>
        this.managerInputEnabled(identity) ? this.onHttpEngineDelete(id) : Promise.resolve(),
      onBusyChange: (busy: boolean): void => { if (this.managerCurrent(identity)) this.managerBusy = busy; },
      onClose: (selectedIdentity: string): void => {
        if (this.managerCurrent(selectedIdentity)) this.dismissConfiguration(this.fixedIsland);
      },
      onDismissed: (selectedIdentity: string): void => {
        this.finishConfigurationDismiss(selectedIdentity);
      },
    }).onAppear((): void => {
      if (this.fixedIsland && this.managerCurrent(identity)) this.scheduleConfigurationFocus(identity, this.configGeneration);
    });
  }

  @Builder
  private configurationOverlay() {
    if (this.configField !== '' && this.configField !== 'manage') {
      ForEach([this.configIdentity], (opening: string): void => {
        ReaderTtsConfigOverlay({ title: this.fieldLabel(this.configField as ReaderControlTtsField),
          choices: this.configurationChoices(), selectedId: this.configurationSelectedId(),
          message: this.configurationMessage(), manager: false, windowModal: this.fixedIsland,
          overlayVisible: this.configOverlayVisible,
          showManage: this.configField === 'engine' || this.configurationMessage().length > 0,
          availableWidth: this.availableWidth, availableHeight: this.availableHeight,
          inlineHost: this.inlineConfigurationGeometry?.host, inlineAnchor: this.inlineConfigurationGeometry?.anchor,
          voicePicker: this.configField === 'voice',
          engines: this.httpEngines, engine: this.engine, selectionId: opening,
          closeFocusId: `${this.configFocusId}:close`,
          recoveryView: this.configurationRecovery,
          listLoading: this.configField === 'engine' && this.configurationLoading,
          listLoadFailed: this.configField === 'engine' && this.configurationLoadFailed,
          onChoose: (id: string, identity: string): Promise<void> => this.commitConfiguration(id, identity),
          onPreview: (id: string, identity: string): Promise<void> => this.previewConfigurationVoice(id, identity),
          onPreviewStop: (identity: string): void => {
            if (this.configField === 'voice' && identity === this.configIdentity) this.onAuditionStop();
          },
          onPut: this.onHttpEnginePut, onDelete: this.onHttpEngineDelete,
          onManage: (identity: string): void => {
            if (this.configField !== '' && identity === this.configIdentity) this.openConfiguration('manage');
          },
          onClose: (identity: string): void => { if (identity === this.configIdentity) this.dismissConfiguration(true); },
          onDismissed: (identity: string): void => { this.finishConfigurationDismiss(identity); },
        }).onAppear((): void => {
          if (this.fixedIsland && this.configIdentity === opening) this.scheduleConfigurationFocus(opening, this.configGeneration);
        });
      }, (opening: string): string => opening);
    }
  }

  private headerActor(kind: ReaderControlTtsSection): ReaderControlActorFrame {
    if (kind === 'playback') return this.frame().playbackHeader;
    return kind === 'timer' ? this.frame().timerHeader : this.frame().speedHeader;
  }

  private headerMeta(kind: ReaderControlTtsSection): string {
    if (kind === 'playback') return this.statusText();
    return kind === 'timer' ? this.timerSummary() : this.effectiveRate().toFixed(2) + 'x';
  }

  private quickLabelActor(kind: ReaderControlTtsSection): ReaderControlActorFrame {
    if (kind === 'playback') return this.frame().quickPlaybackLabel;
    return kind === 'timer' ? this.frame().quickTimerLabel : this.frame().quickSpeedLabel;
  }

  private headerMetaRadius(kind: ReaderControlTtsSection): number {
    if (kind !== 'playback') return 0;
    const text = this.textMinimum();
    // The natural Row includes its 5vp dot, 5vp gap and 16vp side padding.
    return Math.min(text?.header ?? 18, this.headerActor(kind).width * 0.45,
      (text?.playbackMetaWidth ?? 0) + 26) / 2;
  }

  // Keep Builder arguments semantic; every observer reads current geometry.
  @Builder
  private moduleHeader(kind: ReaderControlTtsSection) {
    Row() {
      Text(kind === 'playback' ? '朗读控制' : (kind === 'timer' ? '定时停止' : '语速'))
        .layoutWeight(1).fontFamily(TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE.fontFamily).fontWeight(TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE.fontWeight)
        .fontSize(TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE.fontSizeFp).fontColor(readerAppColor('TOK_TTS_INK', this.appScheme));
      Row({ space: 5 }) {
        if (kind === 'playback') {
          Row().width(5).height(5).borderRadius(2.5)
            .backgroundColor(this.isActivelySpeaking() ? readerAppColor('TOK_TTS_TEAL', this.appScheme) : readerAppColor('app.control.paint.B4A697', this.appScheme));
        } else if (kind === 'timer') {
          Image($r(this.appScheme === 'night' ? 'app.media.reader_tts_clock_theme_night' : 'app.media.reader_tts_clock')).width(13).height(13);
        }
        Text(this.headerMeta(kind)).fontFamily(kind === 'speed' ? TYPE_READER_TTS_SECTION_SPEED_META.fontFamily : TYPE_READER_TTS_SECTION_META.fontFamily)
          .fontWeight(kind === 'speed' ? TYPE_READER_TTS_SECTION_SPEED_META.fontWeight : TYPE_READER_TTS_SECTION_META.fontWeight, { enableVariableFontWeight: true }).fontSize(kind === 'speed' ? TYPE_READER_TTS_SECTION_SPEED_META.fontSizeFp : TYPE_READER_TTS_SECTION_META.fontSizeFp)
          .lineHeight(kind === 'speed'
            ? readerLineHeightFp(TYPE_READER_TTS_SECTION_SPEED_META.lineHeightFp, TYPE_READER_TTS_SECTION_SPEED_META.fontSizeFp)
            : readerLineHeightFp(TYPE_READER_TTS_SECTION_META.lineHeightFp, TYPE_READER_TTS_SECTION_META.fontSizeFp))
          .fontColor(kind === 'timer' && this.displayTimerMode() === 'off' ? readerAppColor('TOK_TTS_MUTED', this.appScheme) :
            kind === 'playback' && !this.isActivelySpeaking() ? readerAppColor('TOK_TTS_MUTED', this.appScheme) : readerAppColor('TOK_TTS_TEAL', this.appScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.height(this.textMinimum()?.header ?? 18).padding({ left: kind === 'playback' ? 8 : 0, right: kind === 'playback' ? 8 : 0 })
        .borderRadius(this.headerMetaRadius(kind)).backgroundColor(kind === 'playback' ?
          (this.isActivelySpeaking() ? readerAppColor('app.control.paint.1A2F6373', this.appScheme) : readerAppColor('TOK_TTS_FIELD', this.appScheme)) : Color.Transparent)
        .constraintSize({ maxWidth: this.headerActor(kind).width * 0.45 });
    }.width(this.headerActor(kind).width).height(this.headerActor(kind).height)
      .padding({ left: 3, right: 3 }).alignItems(VerticalAlign.Center)
      .position({ x: this.headerActor(kind).x, y: this.headerActor(kind).y })
      .opacity(this.headerActor(kind).opacity).hitTestBehavior(HitTestMode.None);
  }

  @Builder
  private quickLabel(kind: ReaderControlTtsSection) {
    Row({ space: kind === 'playback' ? 9 : 8 }) {
      Stack({ alignContent: Alignment.Center }) {
        Image($r(kind === 'playback' ? (this.appScheme === 'night' ? 'app.media.reader_tts_headphones_theme_night' : 'app.media.reader_tts_headphones') :
          (kind === 'timer' ? (this.appScheme === 'night' ? 'app.media.reader_tts_clock_theme_night' : 'app.media.reader_tts_clock') : (this.appScheme === 'night' ? 'app.media.reader_tts_rate_theme_night' : 'app.media.reader_tts_rate'))))
          .width(kind === 'playback' ? 16 : 15).height(kind === 'playback' ? 16 : 15);
      }.width(kind === 'playback' ? 34 : 26).height(kind === 'playback' ? 34 : 26)
        .backgroundColor(readerAppColor('TOK_TTS_TEAL_SOFT', this.appScheme)).borderRadius(kind === 'playback' ? 10 : 8)
        .border({ width: 0.5, color: readerAppColor('TOK_TTS_TEAL_LINE', this.appScheme) });
      Column({ space: 0 }) {
        Text(kind === 'playback' ? '播放' : (kind === 'timer' ? '定时' : '语速'))
          .fontFamily(kind === 'playback' ? TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.fontFamily : TYPE_READER_TTS_QUICK_SETTING_LABEL.fontFamily).fontWeight(kind === 'playback' ? TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.fontWeight : TYPE_READER_TTS_QUICK_SETTING_LABEL.fontWeight).fontSize(kind === 'playback' ? TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.fontSizeFp : TYPE_READER_TTS_QUICK_SETTING_LABEL.fontSizeFp)
          .fontColor(readerAppColor('TOK_TTS_INK', this.appScheme))
          .lineHeight(kind === 'playback'
            ? readerLineHeightFp(TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.lineHeightFp, TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.fontSizeFp)
            : readerLineHeightFp(TYPE_READER_TTS_QUICK_SETTING_LABEL.lineHeightFp, TYPE_READER_TTS_QUICK_SETTING_LABEL.fontSizeFp))
          .height(kind === 'playback' ? this.textMinimum()?.quickPlaybackTitle ?? 16 : this.textMinimum()?.quickSettingTitle ?? 18).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (kind === 'playback') {
          Row({ space: 4 }) {
            Row().width(5).height(5).borderRadius(3)
              .backgroundColor(this.isActivelySpeaking() ? readerAppColor('TOK_TTS_TEAL', this.appScheme) : readerAppColor('app.control.paint.B4A697', this.appScheme));
            Text(this.playbackLabel()).fontFamily(TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.fontFamily).fontWeight(TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.fontWeight).fontSize(TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.lineHeightFp, TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.fontSizeFp))
              .fontColor(this.isActivelySpeaking() ? readerAppColor('TOK_TTS_TEAL', this.appScheme) : readerAppColor('TOK_TTS_MUTED', this.appScheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1);
          }.height(this.textMinimum()?.quickPlaybackStatus ?? 13).width('100%').alignItems(VerticalAlign.Center);
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
    }.width(this.quickLabelActor(kind).width).height(this.quickLabelActor(kind).height)
      .alignItems(VerticalAlign.Center)
      .position({ x: this.quickLabelActor(kind).x, y: this.quickLabelActor(kind).y })
      .opacity(this.quickLabelActor(kind).opacity).hitTestBehavior(HitTestMode.None);
  }

  private surfaceY(kind: ReaderControlTtsSection): number {
    return (kind === 'playback' ? this.frame().playbackCard.y : kind === 'timer' ?
      this.frame().timerCard.y * this.p() : this.frame().speedCard.y);
  }
  private sectionActor(kind: ReaderControlTtsSection): ReaderControlActorFrame {
    return kind === 'playback' ? this.frame().playback : kind === 'timer' ? this.frame().timer : this.frame().speed;
  }
  @Builder
  private sectionSurface(kind: ReaderControlTtsSection) {
    Stack() {
      Row().width('100%').height('100%').backgroundColor(this.isFrostedInner() ?
        readerFrostedInnerSurfaceColor('soft', this.appScheme) : readerAppColor('TOK_TTS_QUICK_CARD', this.appScheme))
        .opacity(1 - this.p()).hitTestBehavior(HitTestMode.None);
      Row().width('100%').height('100%').backgroundColor(this.isFrostedInner() ?
        readerFrostedInnerSurfaceColor('card', this.appScheme) : readerAppColor('TOK_TTS_CARD', this.appScheme))
        .opacity(this.p()).hitTestBehavior(HitTestMode.None);
      Row().width('100%').height(1).backgroundColor(readerAppColor('app.control.paint.99FFFFFF', this.appScheme))
        .position({ x: 0, y: 0 }).opacity(this.p()).hitTestBehavior(HitTestMode.None);
    }.width(this.sectionActor(kind).width)
      .height(this.sectionActor(kind).height - this.surfaceY(kind))
      .position({ x: 0, y: this.surfaceY(kind) })
      .border({ width: 0.5, color: readerAppColor('TOK_TTS_LINE', this.appScheme) })
      .borderRadius(9 + 5 * this.p()).clip(true).opacity(this.outlineOpacity(kind))
      .hitTestBehavior(HitTestMode.None);
  }

  @Builder
  private playback() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.sourceOnly !== 'full') { this.sectionSurface('playback'); }
      Stack({ alignContent: Alignment.TopStart }) {
        // The retained Full endpoint has a fixed actor extent. Its transparent
        // Quick accents do not need to mount in either source copy.
        if (this.sourceOnly !== 'full' || this.p() !== 1) {
          Row().width(3).height(42).borderRadius(2)
            .backgroundColor(this.isActivelySpeaking() ? readerAppColor('TOK_TTS_TEAL', this.appScheme) : readerAppColor('app.control.paint.B4A697', this.appScheme))
            .position({ x: 0, y: 12 }).opacity(1 - this.p()).hitTestBehavior(HitTestMode.None);
        }
        this.moduleHeader('playback');
        if (this.sourceOnly !== 'full' || this.p() !== 1 || this.quickLabelActor('playback').opacity !== 0) {
          this.quickLabel('playback');
        }
        this.waveform();
        this.roundControl('previous'); this.roundControl('toggle');
        this.roundControl('stop'); this.roundControl('next');
        Row({ space: 6 }) {
          Image($r(this.appScheme === 'night' ? 'app.media.reader_tts_header_theme_night' : 'app.media.reader_tts_header')).width(16).height(16);
          Text('当前音色 · ' + this.currentVoiceLabel()).fontFamily(TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.fontFamily).fontSize(TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.fontSizeFp).fontWeight(TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.fontWeight)
            .lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.lineHeightFp, TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.fontSizeFp)).halfLeading(true)
            .fontColor(readerAppColor('app.control.paint.5B5046', this.appScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1);
        }.width(this.frame().voice.width).height(this.frame().voice.height).alignItems(VerticalAlign.Center)
          .position({ x: this.frame().voice.x, y: this.frame().voice.y })
          .opacity(this.frame().voice.opacity).hitTestBehavior(HitTestMode.None);
        if (this.displayState().totalSlices > 1) {
          Slider({ value: this.displayState().sliceIndex ?? 0, min: 0, max: this.displayState().totalSlices - 1,
            step: 1, style: SliderStyle.OutSet, direction: Axis.Horizontal, reverse: false })
            .id(this.sourceOnly === 'none' ? 'reader-control-tts-seek-slider' : '')
            .attributeModifier(new ReaderPaperMaterial())
            .width(this.frame().playback.width - 32).height(44).position({ x: 16, y: this.textMinimum()?.seekY ?? 198 })
            .selectedColor(readerAppColor('TOK_TTS_TEAL', this.appScheme)).enabled(this.p() > 0).opacity(this.p())
            .accessibilityText('跳转朗读句子')
            .onChange((value: number, mode: SliderChangeMode): void => {
              this.changeSeekSlider(value, mode);
            });
        }
        if (this.displayError().length > 0) {
          Text(this.displayError()).width(this.frame().playback.width - 32)
            .fontFamily(MESSAGE_BODY.fontFamily).fontWeight(MESSAGE_BODY.fontWeight)
            .fontSize(MESSAGE_BODY.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
            .fontColor(readerAppColor('TOK_TTS_CLAY', this.appScheme)).wordBreak(WordBreak.BREAK_WORD)
            .position({ x: 16, y: this.textMinimum()?.errorY ?? (this.displayState().totalSlices > 1 ? 230 : 198) }).opacity(this.p())
            .onAreaChange((_old: Area, area: Area): void => {
              if (this.sourceOnly !== 'none') return;
              // The persistent playback task keeps its error in context. Its
              // measured height also extends the actor, clip and scroll range.
              const height = Number(area.height);
              if (this.selectedMinimum() === undefined && Number.isFinite(height) && height > 0 &&
                Math.abs(height - this.measuredPlaybackErrorHeight) > .1) {
                this.measuredPlaybackErrorHeight = height;
              }
            });
        }
      }.width(this.frame().playback.width).height(this.frame().playback.height)
        .opacity(this.presentation().contentOpacity).blur(this.presentation().contentBlur)
        .accessibilityLevel(this.sharedInput() ? 'auto' : 'no-hide-descendants');
    }.width(this.frame().playback.width).height(this.frame().playback.height)
      .position({ x: this.frame().playback.x, y: this.frame().playback.y })
      .translate({ y: this.sharedScrollTranslation() }).clipShape(this.sharedClip('playback'))
      .opacity(this.sourceDetached && this.form === 'full' ? 0 : 1)
      .id(this.actorId(true)).onAreaChange((_old: Area, area: Area): void => this.measureActor(true, area))
      .onVisibleAreaChange([0, 0.01, 1], (visible: boolean, ratio: number): void => this.reportActorVisible(true, visible, ratio));
  }

  @Builder
  private waveform() {
    ReaderTtsWaveform({ playing: this.state.status === 'playing', appThemeScheme: this.appScheme,
      slotWidth: this.frame().waveform.width, slotHeight: this.frame().waveform.height,
      frozen: this.sourceOnly !== 'none', frozenSample: this.frozenWaveformSample, reduceMotion: this.reduceMotion,
      active: this.waveformActive && this.currentInputEnabled() && !this.sourceDetached })
      .position({ x: this.frame().waveform.x, y: this.frame().waveform.y })
      .opacity(this.frame().waveform.opacity).hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
  }

  @Builder
  private roundControl(kind: ReaderControlTransportKind) {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Row({ space: 4 * this.p() }) {
        Image($r(kind === 'toggle' ? (this.isActivelySpeaking() ? (this.appScheme === 'night' ? 'app.media.reader_tts_make_pause_theme_night' : 'app.media.reader_tts_make_pause') : (this.appScheme === 'night' ? 'app.media.reader_tts_make_play_theme_night' : 'app.media.reader_tts_make_play')) :
          (kind === 'stop' ? (this.appScheme === 'night' ? 'app.media.reader_tts_make_stop_theme_night' : 'app.media.reader_tts_make_stop') :
          (kind === 'previous' ? (this.p() === 0 ? (this.appScheme === 'night' ? 'app.media.reader_tts_make_previous_quick_theme_night' : 'app.media.reader_tts_make_previous_quick') : (this.appScheme === 'night' ? 'app.media.reader_tts_make_previous_theme_night' : 'app.media.reader_tts_make_previous')) : (this.p() === 0 ? (this.appScheme === 'night' ? 'app.media.reader_tts_make_next_quick_theme_night' : 'app.media.reader_tts_make_next_quick') : (this.appScheme === 'night' ? 'app.media.reader_tts_make_next_theme_night' : 'app.media.reader_tts_make_next'))))))
          .width(this.transportGlyphSize(kind)).height(this.transportGlyphSize(kind));
        if (kind === 'stop') {
          Text('停止').fontFamily(TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.fontFamily).fontWeight(TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.fontWeight).fontSize(TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.lineHeightFp, TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.fontSizeFp)).halfLeading(true).fontColor(readerAppColor('TOK_TTS_CLAY', this.appScheme))
            .width((this.textMinimum()?.stopLabelWidth ?? 24) * this.p())
            .height(this.textMinimum()?.stopLabel ?? 14).opacity(this.p()).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
      }.width('100%').height('100%').justifyContent(FlexAlign.Center).alignItems(VerticalAlign.Center)
        .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }.id(this.sourceOnly === 'none' ? 'reader-control-tts-transport-' + kind : '')
      .width(this.transportPaint(kind).width).height(this.transportPaint(kind).height).padding(0).clip(false)
      .position({ x: this.transport(kind).x + this.transportPaint(kind).x, y: this.transport(kind).y + this.transportPaint(kind).y })
      .responseRegion(this.transportResponse(kind))
      .attributeModifier(new ReaderTtsTransportModifier(kind, this.p(), this.appScheme,
        Math.min(this.transportPaint(kind).width, this.transportPaint(kind).height) / 2))
      .enabled(!this.serviceBusy && !(this.onlineServicePage() && !this.isHttpEngineSelected()) && (kind === 'toggle' ?
        this.state.status !== 'stopping' : this.hasActiveQueue()))
      .opacity((kind === 'toggle' || this.displayHasActiveQueue()) ? 1 : 0.42)
      .accessibilityText(this.controlText(kind)).onClick((): void => {
        if (!this.sharedInput() || this.serviceBusy || (this.onlineServicePage() && !this.isHttpEngineSelected())) return;
        if (kind === 'toggle' && this.state.status === 'stopping') return;
        if (kind !== 'toggle' && !this.hasActiveQueue()) return;
        if (kind === 'previous') this.onPrevious(); else if (kind === 'next') this.onNext();
        else if (kind === 'stop') this.onStop(); else this.onToggle();
      });
  }

  private cycleQuickTimer(): void {
    if (!this.sharedInput() || this.p() !== 0) return;
    const next = nextQuickTimerPreset(this.timerMode, this.timerMinutes, this.timerSeconds);
    this.onTimerChange(next.minutes, next.seconds, next.mode);
  }

  private timerPresetSelected(minutes: number): boolean {
    return this.displayTimerMode() === 'duration' && this.displayTimerMinutes() === minutes && this.displayTimerSeconds() === 0;
  }
  private timerCaption(): string {
    return this.displayedFacts()?.timerCaption ?? readerControlTtsTimerCaption(this.timerMode, this.timerMinutes, this.timerSeconds);
  }
  private chooseTimerPreset(minutes: number | 'chapterEnd'): void {
    if (!this.fullInput() || this.configField !== '') return;
    if (minutes === 'chapterEnd') this.onTimerChange(0, 0, 'chapterEnd');
    else if (minutes === 0) this.onTimerChange(0, 0, 'off');
    else this.onTimerChange(minutes, 0, 'duration');
  }

  private timerPresetIsSelected(minutes: number | 'chapterEnd'): boolean {
    return minutes === 'chapterEnd' ? this.displayTimerMode() === 'chapterEnd' :
      (this.displayTimerMode() === 'off' ? minutes === 0 : this.timerPresetSelected(minutes));
  }
  @Builder
  private timer() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.sectionSurface('timer');
      Stack({ alignContent: Alignment.TopStart }) {
        this.moduleHeader('timer'); this.quickLabel('timer');
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Stack({ alignContent: Alignment.Center }) {
          Row({ space: 4 }) {
          Text(this.timerCaption()).fontFamily(TYPE_READER_TTS_RETAINED_TIMER_META.fontFamily).fontWeight(TYPE_READER_TTS_RETAINED_TIMER_META.fontWeight).fontSize(TYPE_READER_TTS_RETAINED_TIMER_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_TIMER_META.lineHeightFp, TYPE_READER_TTS_RETAINED_TIMER_META.fontSizeFp)).halfLeading(true).fontColor(readerAppColor('TOK_TTS_TEAL', this.appScheme))
            .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).textAlign(TextAlign.Center);
          Image(this.appScheme === 'night' ? $r('app.media.reader_tts_timer_cycle_theme_night') :
            $r('app.media.reader_tts_timer_cycle')).width(12).height(12).accessibilityLevel('no');
          }.width('100%').alignItems(VerticalAlign.Center)
            .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
          }.width('100%').height(this.textMinimum()?.quickTimerPaintHeight ?? 30)
            .padding({ left: 8, right: 8 })
            .backgroundColor(readerAppColor('TOK_TTS_TEAL_SOFT', this.appScheme))
            .border({ width: 0.5, color: readerAppColor('TOK_TTS_TEAL_LINE', this.appScheme) })
            .borderRadius(Math.min(this.frame().quickTimerSelect.width, this.textMinimum()?.quickTimerPaintHeight ?? 30) / 2)
            .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
        }.width(this.frame().quickTimerSelect.width).height(this.frame().quickTimerSelect.height)
          .padding(0)
          .position({ x: this.frame().quickTimerSelect.x, y: this.frame().quickTimerSelect.y })
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appScheme, this.frame().quickTimerSelect.height / 2,
            this.frame().quickTimerSelect.height / 2, this.sharedInput() && this.p() === 0))
          .opacity(this.frame().quickTimerSelect.opacity).enabled(this.p() === 0)
          .accessibilityLevel(this.sharedInput() && this.p() === 0 ? 'auto' : 'no-hide-descendants')
          .accessibilityText(`定时${this.timerCaption()}，循环切换定时预设`)
          .accessibilityRole(AccessibilityRoleType.BUTTON)
          .onClick((): void => this.cycleQuickTimer());
        Column() {
          ReaderControlTtsTimerCard({
            textMinimum: this.textMinimum(),
            timerCardLayout: this.timerCardLayout(),
            timerWidth: this.frame().timer.width,
            fullInputEnabled: this.fullInput(),
            configOpen: this.configField !== '',
            displayedMode: this.displayTimerMode(),
            timerMinutes: this.timerMinutes,
            timerSeconds: this.timerSeconds,
            displayedMinutes: this.displayTimerMinutes(),
            displayedSeconds: this.displayTimerSeconds(),
            displayedMinutesDigits: this.displayTimerDigits(true),
            displayedSecondsDigits: this.displayTimerDigits(false),
            onChoosePreset: (minutes: number | 'chapterEnd'): void => this.chooseTimerPreset(minutes),
            onStepTimer: (minutes: boolean, delta: number): void => this.stepTimer(minutes, delta),
          });
        }.width(this.frame().timer.width).height(this.frame().timerCard.height)
          .padding({ left: 14, right: 14, top: this.timerCardLayout().topPadding, bottom: 14 })
          .position({ x: this.frame().timerCard.x, y: this.frame().timerCard.y })
          .opacity(this.frame().timerCard.opacity).enabled(this.p() > 0)
          .hitTestBehavior(this.fullInput() ? HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants');
      }.width(this.frame().timer.width).height(this.frame().timer.height)
        .opacity(this.presentation().contentOpacity).blur(this.presentation().contentBlur)
        .accessibilityLevel(this.sharedInput() ? 'auto' : 'no-hide-descendants');
    }.width(this.frame().timer.width).height(this.frame().timer.height)
      .position({ x: this.frame().timer.x, y: this.frame().timer.y }).clip(true)
      .translate({ y: this.sharedScrollTranslation() }).clipShape(this.sharedClip('timer'));
  }

  private ratePresets(): number[] { return [0.50, 0.75, 1.0, 1.25, 1.5]; }
  private ratePresetWidth(): number {
    // Five presets share the Make 8vp gaps and consume the full responsive
    // row, keeping 0.50x visible at the left edge without horizontal overflow.
    return Math.max(0, (this.frame().speedPresets.width - 32) / 5);
  }
  private chooseRatePreset(rate: number): void {
    if (!this.fullInput() || this.configField !== '') return;
    this.rateInputGeneration += 1;
    this.pendingRate = -1;
    this.committedSliderRate = -1;
    this.ratePreview = -1;
    this.onRateChange(rate);
  }
  @Builder
  private speed() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.sectionSurface('speed');
      Stack({ alignContent: Alignment.TopStart }) {
        this.moduleHeader('speed'); this.quickLabel('speed');
        Text(this.effectiveRate().toFixed(2) + 'x').fontFamily(TYPE_READER_TTS_RETAINED_SPEED_VALUE.fontFamily as string).fontSize(TYPE_READER_TTS_RETAINED_SPEED_VALUE.fontSizeFp)
          .fontColor(readerAppColor('TOK_TTS_TEAL', this.appScheme)).textAlign(TextAlign.End)
          .width(this.frame().quickSpeedValue.width).height(this.frame().quickSpeedValue.height)
          .position({ x: this.frame().quickSpeedValue.x, y: this.frame().quickSpeedValue.y })
          .opacity(this.frame().quickSpeedValue.opacity);
        Row().width(this.frame().speedTrack.width).height(this.frame().speedTrack.height)
          .backgroundColor(readerAppColor('TOK_TTS_TRACK', this.appScheme)).borderRadius(Math.min(this.frame().speedTrack.width, this.frame().speedTrack.height) / 2)
          .position({ x: this.frame().speedTrack.x, y: this.frame().speedTrack.y });
        Row().width(this.frame().speedThumb.x + 9 - this.frame().speedTrack.x)
          .height(this.frame().speedTrack.height).backgroundColor(readerAppColor('TOK_TTS_TEAL', this.appScheme)).borderRadius(Math.min(this.frame().speedThumb.x + 9 - this.frame().speedTrack.x, this.frame().speedTrack.height) / 2)
          .position({ x: this.frame().speedTrack.x, y: this.frame().speedTrack.y });
        Row().width(18).height(18).border({ width: 1.5, color: readerAppColor('TOK_TTS_TEAL', this.appScheme) }).borderRadius(9)
          .backgroundColor(readerAppColor('TOK_TTS_PAPER', this.appScheme))
          .shadow(readerTtsShadow(2, 1, readerAppColor('app.control.paint.382F2314', this.appScheme)))
          .position({ x: this.frame().speedThumb.x, y: this.frame().speedThumb.y });
        Text(READER_TTS_RATE_MIN.toFixed(2) + 'x').fontFamily(TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY.fontFamily as string).fontSize(TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY.fontSizeFp).fontColor(readerAppColor('TOK_TTS_MUTED', this.appScheme))
          .attributeModifier(new ReaderTtsNaturalRangeFrame(this.textMinimum()?.speedRange, this.textMinimum()?.speedRangeWidth))
          .position({ x: 16, y: this.textMinimum()?.speedRangeY ?? 75 }).opacity(this.p());
        Text(READER_TTS_RATE_MAX.toFixed(2) + 'x').fontFamily(TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY.fontFamily as string).fontSize(TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY.fontSizeFp).fontColor(readerAppColor('TOK_TTS_MUTED', this.appScheme))
          .attributeModifier(new ReaderTtsNaturalRangeFrame(this.textMinimum()?.speedRange, this.textMinimum()?.speedRangeWidth))
          .position({ x: this.frame().speed.width - 16 - (this.textMinimum()?.speedRangeWidth ?? 21),
            y: this.textMinimum()?.speedRangeY ?? 75 }).opacity(this.p());
        Scroll() {
        Row({ space: 8 }) {
          ForEach(this.ratePresets(), (rate: number): void => { this.ratePreset(rate); }, (rate: number): string => rate.toString());
        }.width(this.frame().speedPresets.width).height(this.frame().speedPresets.height);
        }.width(Math.max(0, this.frame().speed.width - 32)).height(this.frame().speedPresets.height)
          .scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).edgeEffect(EdgeEffect.None)
          .position({ x: this.frame().speedPresets.x, y: this.frame().speedPresets.y })
          .opacity(this.frame().speedPresets.opacity).enabled(this.p() > 0)
          .hitTestBehavior(this.fullInput() ? HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants');
        Slider({ value: this.effectiveRate(), min: READER_TTS_RATE_MIN, max: READER_TTS_RATE_MAX,
          step: READER_TTS_RATE_STEP, style: SliderStyle.OutSet, direction: Axis.Horizontal, reverse: false })
          .attributeModifier(new ReaderPaperMaterial())
          .width(this.frame().speedTrack.width).height(44)
          .position({ x: this.frame().speedTrack.x, y: this.frame().speedTrack.y - 20 })
          .opacity(0.001).accessibilityText('调整朗读语速')
          .onChange((value: number, mode: SliderChangeMode): void => {
            this.changeRateSlider(value, mode);
          });
      }.width(this.frame().speed.width).height(this.frame().speed.height)
        .opacity(this.presentation().contentOpacity).blur(this.presentation().contentBlur)
        .accessibilityLevel(this.sharedInput() ? 'auto' : 'no-hide-descendants');
    }.width(this.frame().speed.width).height(this.frame().speed.height)
      .position({ x: this.frame().speed.x, y: this.frame().speed.y })
      .translate({ y: this.sharedScrollTranslation() }).clipShape(this.sharedClip('speed'));
  }
  @Builder
  private ratePreset(rate: number) {
    Stack({ alignContent: Alignment.Center }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text(rate.toFixed(2) + 'x').fontFamily(TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.fontFamily).fontWeight(TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.fontWeight).fontSize(TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.lineHeightFp, TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.fontSizeFp))
        .textAlign(TextAlign.Center).fontColor(readerTtsPresetLabelColor(this.effectiveRate() === rate, this.appScheme))
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      }.width('100%').height(this.textMinimum()?.ratePresetPaint ?? 32).padding(0)
        .responseRegion({ x: 0, y: ((this.textMinimum()?.ratePresetPaint ?? 32) - (this.textMinimum()?.ratePreset ?? 44)) / 2,
          width: '100%', height: this.textMinimum()?.ratePreset ?? 44 })
        .attributeModifier(new ReaderActionAccessibility(`语速${rate.toFixed(2)}倍`, true,
          this.effectiveRate() === rate, true, new ReaderTtsPresetModifier(this.effectiveRate() === rate, this.appScheme,
            this.fullInput() && this.configField === ''), 'nativeButton'))
        .onClick((): void => this.chooseRatePreset(rate));
    }.width(this.ratePresetWidth()).height(this.textMinimum()?.ratePreset ?? 44);
  }

  @Builder
  // One object-literal parameter is passed by reference, so the live rate/timer/voice text re-renders.
  private sectionHeader(header: ReaderTtsSectionHeader) {
    readerTtsSectionHeader(header, this.appScheme, this.textMinimum()?.sectionHeader ?? 18);
  }

  private fieldLabel(kind: ReaderControlTtsField): string {
    return ttsFieldLabel(kind);
  }

  private fieldValue(kind: ReaderControlTtsField): string {
    return ttsFieldValueText(
      kind,
      this.displayedFacts()?.engineValue,
      this.displayedFacts()?.languageValue,
      this.displayedFacts()?.failureValue,
      this.currentVoiceLabel(),
      this.systemEngineDisplay(),
      this.isHttpEngineSelected(),
      this.language,
      this.allowMixing,
      this.failurePolicy,
    );
  }

  private toggleValue(kind: ReaderControlTtsToggle): boolean {
    if (kind === 'followHighlight') return this.followHighlight;
    if (kind === 'pauseOnInterruption') return this.pauseOnInterruption;
    if (kind === 'allowMixing') return this.allowMixing;
    return kind === 'backgroundPlayback' ? this.backgroundPlayback : this.keepScreenOn;
  }

  private toggleLabel(kind: ReaderControlTtsToggle): string {
    return ttsToggleLabel(kind);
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

  private timerSummary(): string {
    return this.displayedFacts()?.timerSummary ?? readerControlTtsTimerSummary(this.timerMinutes, this.timerSeconds);
  }

  private stepTimer(minutes: boolean, delta: number): void {
    if (!this.fullInput() || this.configField !== '') return;
    const next = nextSteppedTimer(minutes, delta, this.timerMode, this.timerMinutes, this.timerSeconds);
    this.onTimerChange(next.minutes, next.seconds, next.mode);
  }

  private twoDigits(value: number): string {
    return readerControlTtsTwoDigits(value);
  }

  private effectiveRate(): number {
    return this.ratePreview >= READER_TTS_RATE_MIN ? this.ratePreview :
      this.pendingRate >= READER_TTS_RATE_MIN ? this.pendingRate : this.displayedFacts()?.viewRate ?? this.state.rate;
  }

  private settlePendingRate(): void {
    // Prepared facts can still contain the drag preview before the playback owner accepts it.
    if (this.pendingRate >= READER_TTS_RATE_MIN && Math.abs(this.state.rate - this.pendingRate) <= 0.001 &&
      Math.abs((this.displayedFacts()?.viewRate ?? this.state.rate) - this.pendingRate) <= 0.001) this.pendingRate = -1;
  }

  private changeRateSlider(value: number, mode: SliderChangeMode): void {
    if (!this.sharedInput()) { this.ratePreview = -1; return; }
    if (mode === SliderChangeMode.Begin) {
      this.rateInputGeneration += 1;
      this.committedSliderRate = -1;
      this.pendingRate = -1;
    }
    this.ratePreview = Math.round(value * READER_TTS_RATE_STEP_SCALE) / READER_TTS_RATE_STEP_SCALE;
    if (mode !== SliderChangeMode.End && mode !== SliderChangeMode.Click) return;
    const rate = this.ratePreview;
    if (this.committedSliderRate === rate && (mode === SliderChangeMode.End ||
      this.pendingRate === rate || this.state.rate === rate)) {
      this.ratePreview = -1;
      return;
    }
    this.committedSliderRate = rate;
    this.pendingRate = rate;
    this.ratePreview = -1;
    this.settlePendingRate();
    const generation = ++this.rateInputGeneration;
    this.onRateChange(rate, (): void => {
      if (generation !== this.rateInputGeneration) return;
      this.pendingRate = -1;
    });
  }

  private changeSeekSlider(value: number, mode: SliderChangeMode): void {
    if (!this.fullInput()) return;
    if (mode === SliderChangeMode.Begin) this.committedSliderSeek = -1;
    if (mode !== SliderChangeMode.End && mode !== SliderChangeMode.Click) return;
    const index = Math.round(value);
    if (index === this.committedSliderSeek) return;
    this.committedSliderSeek = index;
    this.onSeek(index);
  }

  private isHttpEngineSelected(): boolean {
    return this.engine.startsWith('http-tts:');
  }

  private onlineServicePage(): boolean {
    return this.serviceTab === '' ? this.isHttpEngineSelected() : this.serviceTab === 'online';
  }

  private onEngineChanged(): void {
    this.serviceTab = this.isHttpEngineSelected() ? 'online' : 'system';
    this.publishMinimumMeasurer();
  }

  private onlineEngineId(): string {
    return this.isHttpEngineSelected() ? this.engine :
      this.httpEngines.length > 0 ? `http-tts:${this.httpEngines[0].id}` : '';
  }

  private onlineServiceDescription(): string {
    const displayed = this.displayedFacts();
    if (displayed !== undefined) return displayed.serviceDescription;
    const id = this.onlineEngineId();
    return this.httpEngines.find((option: ReaderHttpTtsConfig): boolean => `http-tts:${option.id}` === id)?.name ??
      '第三方语音服务';
  }

  private isTtsServiceTabSelected(http: boolean): boolean {
    return http === (this.displayedFacts()?.online ?? this.onlineServicePage());
  }

  private selectTtsServiceType(http: boolean): void {
    if (!this.fullInput() || this.serviceBusy) return;
    this.serviceTab = http ? 'online' : 'system';
    const target = http ? this.onlineEngineId() : 'system';
    // Browsing the unconfigured Online tab cannot invent an executable engine.
    if (target === '') { if (this.hasActiveQueue()) this.onStop(); return; }
    if (target === this.engine) return;
    const generation = ++this.serviceGeneration;
    this.serviceBusy = true;
    void this.onEngineChange(target).catch((_error: Error): void => {
      if (generation !== this.serviceGeneration) return;
      this.serviceTab = this.isHttpEngineSelected() ? 'online' : 'system';
      // The original host exposes the selection receipt and owns feedback.
    }).finally((): void => {
      if (generation === this.serviceGeneration) this.serviceBusy = false;
    });
  }

  private manageConfigured(): boolean {
    const border = this.displayedFacts()?.manageBorderWidth;
    return border === undefined ? this.httpEngines.length > 0 : border > 0;
  }

  private systemEngineDisplay(): string {
    return this.isHttpEngineSelected() ? this.currentEngineLabel() : '系统默认';
  }

  private currentEngineLabel(): string {
    return readerControlTtsEngineLabel(this.engine, this.httpEngines);
  }

  private currentVoiceLabel(): string {
    return this.displayedFacts()?.voice ?? readerControlTtsVoiceLabel(this.engine, this.onlineServicePage(), this.voiceOptions, this.language, this.person);
  }

  private statusText(): string {
    return this.displayedFacts()?.status ?? readerControlTtsStatusLabel(this.state);
  }

  private controlText(kind: 'previous' | 'toggle' | 'stop' | 'next'): string {
    return ttsControlText(kind, this.displayState(), this.isActivelySpeaking());
  }

  private isActivelySpeaking(): boolean {
    const state = this.displayedFacts()?.readViewState() ?? this.state;
    return state.status === 'preparing' || state.status === 'playing' || state.status === 'resuming';
  }

  private hasActiveQueue(): boolean {
    return ttsHasActiveQueue(this.state);
  }
}
