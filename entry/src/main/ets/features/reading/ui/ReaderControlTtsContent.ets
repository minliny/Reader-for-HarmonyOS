import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import { readerOnlineTtsProfile, type ReaderTtsAudioFormat } from '@reader/foundation-contracts';
import inputMethod from '@ohos.inputMethod';
import hilog from '@ohos.hilog';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { consumeReaderControlKeyboardBack } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import {
  READER_TTS_RATE_MIN, READER_TTS_RATE_MAX, READER_TTS_RATE_STEP,
  READER_TTS_TIMER_DEFAULT_MINUTES, READER_TTS_TIMER_MAX_MINUTES, READER_TTS_TIMER_MAX_SECONDS,
  createReaderTtsState, type ReaderTtsState,
} from '../application/ReaderTtsState';
import {
  measureReaderTtsMinimum, readerControlPlaybackProfileMatches, readerControlTtsMinimumFacts,
  readerControlTtsStatusLabel, readerControlTtsTimerCaption,
  type ReaderControlPlaybackProfileData, type ReaderControlPlaybackProfileReader,
  type ReaderControlPlaybackProfileReceipt, type ReaderTtsMinimumProfile,
} from './ReaderControlTtsMinimum';
import {
  readerControlModuleProfileMatches,
  type ReaderControlModuleFacts, type ReaderControlPreparedModuleProfile,
} from './ReaderControlMinimumMeasurement';
import type { ReaderControlForm } from './ReaderControlSessionState';
import type { ReaderControlCandidateWidths, ReaderControlModuleMeasurer, ReaderControlModuleMinimum } from './ReaderLayoutGeometry';
import { readerControlPlaybackSourceKind, type ReaderControlPlaybackMeasuredRect } from './ReaderControlPlaybackGeometry';
import { readerSessionMorphActorId, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';
import type { ReaderControlIntent, ReaderControlIntentHandler, ReaderControlPlaybackSnapshot } from './ReaderControlPanelNativeContract';
import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderIslandC1PlaybackStrip } from './ReaderIslandRefinedControls';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderTtsWaveformSample } from './ReaderTtsWaveformModel';

type ReaderTtsPanelField = '' | 'voice' | 'engine' | 'language' | 'session' | 'failure' | 'manage';

function readerTtsVoiceId(voice: ReaderTtsVoiceOption): string {
  return `voice:${voice.language}:${voice.person}`;
}

function readerTtsLanguageLabel(language: string): string {
  const normalized = language.replace(/_/g, '-').toLowerCase();
  if (normalized === 'zh-cn') return '普通话';
  if (normalized === 'zh-hk') return '粤语';
  if (normalized === 'zh-tw') return '中文（台湾）';
  if (normalized === 'en-us') return '英语（美国）';
  if (normalized === 'en-gb') return '英语（英国）';
  return language;
}

type TtsPanelFacts = ReaderControlPlaybackSnapshot['speech'];
const EMPTY_PANEL: TtsPanelFacts = {
  state: createReaderTtsState(), timerMode: 'duration', timerMinutes: READER_TTS_TIMER_DEFAULT_MINUTES, timerSeconds: 0,
  followHighlight: true, pauseOnInterruption: true, allowMixing: false, backgroundPlayback: true, keepScreenOn: false,
  failurePolicy: 'stop', engine: 'system', httpEngines: [], voiceOptions: [], language: 'zh-CN', person: 0,
  configurationRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
  configurationLoading: false, configurationLoadFailed: false,
};

let nextTtsPanelId = 0;
type TimerPreset = number | 'chapterEnd';
type TtsPanelToggle = 'follow' | 'interrupt' | 'background' | 'awake';

/** The panel hosts one playback strip and one editor. The reader remains the intent owner. */
@Component
export struct ReaderControlTtsContent {
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') @Watch('publishMinimum') private readerWindowMetricsRevision: number = 0;
  @Prop fixedIsland: boolean = false;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop @Watch('adoptMinimum') preparedMinimum: ReaderControlPreparedModuleProfile | undefined = undefined;
  @Prop preparedMinimumRequired: boolean = false;
  onMinimumFactsChanged: (identity: string, facts: ReaderControlModuleFacts) => void =
    (_identity: string, _facts: ReaderControlModuleFacts): void => {};
  @Prop sourceMinimum: ReaderControlPlaybackProfileReceipt | undefined = undefined;
  @Prop sourceMinimumIdentity: string = '';
  @Prop sourceMinimumKey: string = '';
  @Prop sourceMinimumMetricsRevision: number = -1;
  @Prop frozenWaveformSample: ReaderTtsWaveformSample | undefined = undefined;
  @Prop reduceMotion: boolean = false;
  @Prop waveformActive: boolean = true;
  @Prop @Watch('updateActor') sourceDetached: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  onMorphActorRetired: (generation: number, actorId: string) => void = (_generation: number, _actorId: string): void => {};
  onMorphActorVisible: (kind: ReaderSessionMorphSourceKind) => void =
    (_kind: ReaderSessionMorphSourceKind): void => {};
  @Prop moreSheetMode: boolean = false;
  @Prop chapterTitle: string = '';
  onOpenMore: () => void = (): void => {};
  @Prop @Watch('updateActor') motionProgress: number = 0;
  @Prop @Watch('updateActor') interactionEnabled: boolean = true;
  inputCurrent?: () => boolean;
  editorInputCurrent?: () => boolean;
  @Prop @Watch('updateActor') form: ReaderControlForm = 'quick';
  @Prop @Watch('publishMinimum') minimumIdentity: string = '';
  @Prop @Watch('adoptMinimum') minimumKey: string = '';
  onMinimumMeasurerReady: (identity: string, measurer: ReaderControlModuleMeasurer | undefined,
    profileReader?: ReaderControlPlaybackProfileReader) => void =
    (_identity: string, _measurer: ReaderControlModuleMeasurer | undefined,
      _profileReader?: ReaderControlPlaybackProfileReader): void => {};
  @Prop @Watch('stateChanged') speech: TtsPanelFacts = EMPTY_PANEL;
  @Prop frozenState: ReaderTtsState | undefined = undefined;
  @Prop @Watch('closeEditor') dismissTemporaryRevision: number = 0;
  onTemporaryLayerChange: (active: boolean) => void = (_active: boolean): void => {};
  dispatch: ReaderControlIntentHandler = (_intent: ReaderControlIntent): void => {};
  onMorphActorMeasured: (kind: ReaderSessionMorphSourceKind, left: number, top: number,
    width: number, height: number) => void =
    (_kind: ReaderSessionMorphSourceKind, _left: number, _top: number, _width: number, _height: number): void => {};
  @State private field: ReaderTtsPanelField = '';
  @State private busy: boolean = false;
  @State private ratePreview: number = -1;
  private readonly focusPrefix: string = 'reader-tts-config:' + String(++nextTtsPanelId);
  private mounted = false;
  private actor: ReaderControlPlaybackMeasuredRect | undefined;
  private actorVisible = false;
  private measurementIdentity = '';
  private paintProfile: ReaderControlPreparedModuleProfile | undefined;
  private rateIntent = 0;
  @State private message = '';
  @State private preview = '';
  @State private draftId = -1;
  @State private name = '';
  @State private url = '';
  @State private apiKey = '';
  @State private voice = '';
  @State private format: ReaderTtsAudioFormat = 'mp3';
  @State private clearKey = false;
  private operation = 0;
  private previewIntent = 0;
  private editorOrigin: ReaderTtsPanelField = '';

  aboutToAppear(): void {
    if (this.sourceOnly !== 'none') return;
    this.mounted = true;
    this.adoptMinimum();
    this.publishMinimum();
  }

  aboutToDisappear(): void {
    if (!this.mounted) return;
    this.closeEditor();
    this.mounted = false;
    ++this.rateIntent;
    if (this.measurementIdentity.length > 0) this.onMinimumMeasurerReady(this.measurementIdentity, undefined);
  }

  private adoptMinimum(): void {
    const profile = this.preparedMinimum;
    if (profile !== undefined && profile.identity === this.minimumIdentity && profile.key === this.minimumKey &&
      readerControlModuleProfileMatches(profile.moduleData, 'tts')) this.paintProfile = profile;
    this.updateActor();
  }

  private publishMinimum(): void {
    if (!this.mounted || this.minimumIdentity.length === 0) return;
    const identity = this.minimumIdentity;
    const facts = readerControlTtsMinimumFacts(this.speech.state, this.speech.timerMode, this.speech.timerMinutes, this.speech.timerSeconds, this.ratePreview);
    if (this.preparedMinimumRequired) {
      this.onMinimumFactsChanged(identity, { module: 'tts', tts: facts });
      return;
    }
    const profiles = new Map<string, ReaderTtsMinimumProfile>();
    const current = (): boolean => this.mounted && identity === this.minimumIdentity;
    const measure: ReaderControlModuleMeasurer = (widths: ReaderControlCandidateWidths, key: string): ReaderControlModuleMinimum | undefined => {
      if (!current()) return undefined;
      const profile = measureReaderTtsMinimum(widths);
      profiles.set(key, profile);
      return profile.minimum;
    };
    this.measurementIdentity = identity;
    this.onMinimumMeasurerReady(identity, measure, (key: string): ReaderControlPlaybackProfileData | undefined =>
      current() ? { tts: profiles.get(key), ttsFacts: facts } : undefined);
  }

  private showFull(): boolean {
    return this.moreSheetMode || this.sourceOnly === 'none' && !this.fixedIsland && this.form === 'full';
  }

  private canControl(): boolean {
    return this.mounted && !this.sourceDetached && this.interactionEnabled &&
      (this.inputCurrent?.() ?? true) &&
      (!this.preparedMinimumRequired || this.paintProfile?.ownerCurrent?.() === true);
  }

  private canEdit(): boolean {
    return this.mounted && this.field !== '' && !this.sourceDetached && (this.editorInputCurrent?.() ?? this.canControl());
  }

  private setEditor(field: ReaderTtsPanelField): void {
    if (this.field === '' && !this.canControl() || this.field !== '' && !this.canEdit()) return;
    if (this.field === '') {
      this.editorOrigin = field;
      this.onTemporaryLayerChange(true);
    }
    this.retireEditor();
    this.field = field;
    this.focusClose();

  }

  private closeEditor(): void {
    if (this.field === '') return;
    const origin = this.editorOrigin;
    this.field = '';
    this.editorOrigin = '';
    this.retireEditor();
    this.onTemporaryLayerChange(false);
    if (this.mounted && origin !== '') {
      const context = this.getUIContext();
      context.postFrameCallback(new ReaderUIFrameCallback((): void => {
        if (this.mounted && this.field === '') context.getFocusController().requestFocus(this.focusPrefix + ':' + origin);
      }));
    }
  }

  private sourceCurrent(): boolean {
    if (this.sourceMinimumIdentity.length === 0) return this.sourceMinimum === undefined;
    return readerControlPlaybackProfileMatches(this.sourceMinimum, 'tts', this.sourceMinimumIdentity,
      this.sourceMinimumKey, this.readerWindowMetricsRevision);
  }

  private rememberActor(area: Area): void {
    const current: ReaderControlPlaybackMeasuredRect = { left: Number(area.globalPosition.x),
      top: Number(area.globalPosition.y), width: Number(area.width), height: Number(area.height) };
    if (current.width <= 0 || current.height <= 0) return;
    this.actor = current;
    this.updateActor();
  }

  private updateActor(): void {
    if (!this.mounted || this.moreSheetMode || this.sourceDetached || this.actor === undefined) return;
    const rect = this.actor;
    const kind = readerControlPlaybackSourceKind('tts', this.form);
    this.onMorphActorMeasured(kind, rect.left, rect.top, rect.width, rect.height);
    if (this.actorVisible) this.onMorphActorVisible(kind);
  }

  private active(): boolean {
    return this.speech.state.status === 'playing' || this.speech.state.status === 'preparing' || this.speech.state.status === 'resuming' ||
      this.speech.state.status === 'paused' || this.speech.state.status === 'interrupted';
  }

  private transportAvailable(action: 'previous' | 'toggle' | 'stop' | 'next'): boolean {
    if (action === 'toggle') return this.speech.state.status !== 'probing' && this.speech.state.status !== 'stopping';
    if (action === 'stop') return this.active();
    return this.active() && this.speech.state.sliceIndex !== undefined &&
      (action === 'previous' ? this.speech.state.sliceIndex > 0 : this.speech.state.totalSlices > 0);
  }

  private transport(action: 'previous' | 'toggle' | 'stop' | 'next'): void {
    if (!this.canControl() || !this.transportAvailable(action)) return;
    if (action === 'toggle') this.updateActor();
    this.dispatch({ kind: action === 'toggle' ? 'ttsToggle' : action === 'stop' ? 'ttsStop' :
      action === 'previous' ? 'ttsPrevious' : 'ttsNext' });
  }

  private sliderCommit(mode: SliderChangeMode): boolean {
    return mode === SliderChangeMode.End || mode === SliderChangeMode.Click;
  }

  private changeRate(rate: number, mode: SliderChangeMode): void {
    if (!this.canControl()) return;
    this.ratePreview = rate;
    if (!this.sliderCommit(mode)) return;
    const intent = ++this.rateIntent;
    this.dispatch({ kind: 'ttsRateChange', rate, onDeclined: (): void => { if (intent === this.rateIntent) this.ratePreview = -1; } });
  }

  private stateChanged(): void {
    if (this.ratePreview === this.speech.state.rate) this.ratePreview = -1;
    this.publishMinimum();
  }

  private timerPreset(preset: TimerPreset): void {
    if (!this.canControl()) return;
    this.dispatch({ kind: 'ttsTimerChange', minutes: preset === 'chapterEnd' ? 0 : preset, seconds: 0,
      mode: preset === 'chapterEnd' ? 'chapterEnd' : preset === 0 ? 'off' : 'duration' });
  }

  private stepTimer(minutes: boolean, direction: number): void {
    if (!this.canControl()) return;
    const nextMinutes = Math.max(0, Math.min(READER_TTS_TIMER_MAX_MINUTES, this.speech.timerMinutes + (minutes ? direction * 5 : 0)));
    const nextSeconds = Math.max(0, Math.min(READER_TTS_TIMER_MAX_SECONDS, this.speech.timerSeconds + (minutes ? 0 : direction)));
    this.dispatch({ kind: 'ttsTimerChange', minutes: nextMinutes, seconds: nextSeconds,
      mode: nextMinutes + nextSeconds === 0 ? 'off' : 'duration' });
  }

  private changeToggle(kind: TtsPanelToggle, value: boolean): void {
    if (!this.canControl()) return;
    this.dispatch({ kind: kind === 'follow' ? 'ttsFollowHighlightChange' : kind === 'interrupt' ? 'ttsPauseOnInterruptionChange' :
      kind === 'background' ? 'ttsBackgroundPlaybackChange' : 'ttsKeepScreenOnChange', enabled: value });
  }

  private visualState(): ReaderTtsState {
    return this.sourceOnly === 'none' ? this.speech.state : this.sourceMinimum?.data.ttsFacts?.readViewState() ?? this.frozenState ?? this.speech.state;
  }

  @Builder
  private playback() {
    ReaderIslandC1PlaybackStrip({
      scheme: this.appScheme, mode: 'tts', chapterTitle: this.chapterTitle,
      frosted: isReaderNativeChromeStyle(this.navigationPreferences) && isReaderRealtimeBlurEnabled(this.navigationPreferences),
      statusLabel: readerControlTtsStatusLabel(this.visualState()), playing: this.visualState().status === 'playing',
      idle: this.visualState().totalSlices === 0,
      progressPercent: 100 * ((this.visualState().sliceIndex ?? 0) / Math.max(1, this.visualState().totalSlices - 1)),
      reduceMotion: this.reduceMotion, actionEnabled: this.sourceOnly === 'none' && this.interactionEnabled,
      previousAvailable: this.transportAvailable('previous'), toggleAvailable: this.transportAvailable('toggle'),
      stopAvailable: this.transportAvailable('stop'), nextAvailable: this.transportAvailable('next'),
      previousId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-previous' : '',
      toggleId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-toggle' : '',
      stopId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-stop' : '',
      nextId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-next' : '',
      previousAccessibleLabel: '上一段', stopAccessibleLabel: '停止', nextAccessibleLabel: '下一段',
      toggleAccessibleLabel: this.speech.state.status === 'playing' ? '暂停' : this.active() ? '继续' : '播放',
      waveformActive: this.waveformActive && !this.sourceDetached,
      waveformFrozen: this.sourceOnly !== 'none', frozenWaveformSample: this.frozenWaveformSample,
      onPrevious: (): void => this.transport('previous'), onToggle: (): void => this.transport('toggle'),
      onStop: (): void => this.transport('stop'), onNext: (): void => this.transport('next'),
    });
  }

  @Builder
  private seekAndRate() {
    if (this.showFull() && this.speech.state.totalSlices > 1) {
      Text('朗读进度位置 · ' + String((this.speech.state.sliceIndex ?? 0) + 1) + ' / ' + String(this.speech.state.totalSlices))
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
      Slider({ value: this.speech.state.sliceIndex ?? 0, min: 0, max: this.speech.state.totalSlices - 1, step: 1 })
        .id('reader-control-tts-seek-slider').accessibilityText('跳转朗读段落')
        .onChange((value: number, mode: SliderChangeMode): void => {
          if (this.canControl() && this.sliderCommit(mode)) this.dispatch({ kind: 'ttsSeek', sliceIndex: Math.round(value) });
        });
    }
    Row() {
      Text('朗读语速').fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).layoutWeight(1);
      Text((this.ratePreview < 0 ? this.speech.state.rate : this.ratePreview).toFixed(2) + '×')
        .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme));
    }.width('100%');
    Slider({ value: this.ratePreview < 0 ? this.speech.state.rate : this.ratePreview, min: READER_TTS_RATE_MIN,
      max: READER_TTS_RATE_MAX, step: READER_TTS_RATE_STEP })
      .id('reader-control-tts-rate-slider').accessibilityText('朗读语速').onChange((rate: number, mode: SliderChangeMode): void =>
        this.changeRate(rate, mode));
  }

  @Builder
  private timer() {
    Text('定时停止 · ' + readerControlTtsTimerCaption(this.speech.timerMode, this.speech.timerMinutes, this.speech.timerSeconds))
      .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
    Scroll() {
      Row({ space: 4 }) {
        ForEach([0, 15, 30, 45, 60] as number[], (minutes: number): void => {
          Button(minutes === 0 ? '关闭' : String(minutes) + ' 分钟')
            .height(40).accessibilitySelected(minutes === 0 ? this.speech.timerMode === 'off' :
              this.speech.timerMode === 'duration' && this.speech.timerMinutes === minutes && this.speech.timerSeconds === 0)
            .onClick((): void => this.timerPreset(minutes));
        }, (minutes: number): string => String(minutes));
        Button('本章结束').height(40).accessibilitySelected(this.speech.timerMode === 'chapterEnd')
          .onClick((): void => this.timerPreset('chapterEnd'));
      }
    }.width('100%').scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off);
    if (this.showFull()) {
      Row({ space: 4 }) {
        Button('−').accessibilityText('减少五分钟').onClick((): void => this.stepTimer(true, -1));
        Text(String(this.speech.timerMinutes) + ' 分').fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
        Button('+').accessibilityText('增加五分钟').onClick((): void => this.stepTimer(true, 1));
        Button('−').accessibilityText('减少一秒').onClick((): void => this.stepTimer(false, -1));
        Text(String(this.speech.timerSeconds) + ' 秒').fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
        Button('+').accessibilityText('增加一秒').onClick((): void => this.stepTimer(false, 1));
      }.width('100%').justifyContent(FlexAlign.SpaceBetween);
    }
  }

  @Builder
  private toggleRow(kind: TtsPanelToggle, label: string, value: boolean) {
    Row({ space: 8 }) {
      Text(label).fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).layoutWeight(1);
      ReaderToggle({ value: value, accessibilityLabel: label, inputIdentity: this.focusPrefix + ':' + kind,
        onToggle: (enabled: boolean): void => this.changeToggle(kind, enabled) });
    }.width('100%').constraintSize({ minHeight: 44 });
  }

  @Builder
  private fieldButton(field: ReaderTtsPanelField, label: string) {
    Button(label).id(this.focusPrefix + ':' + field).height(44).width('100%')
      .onClick((): void => this.setEditor(field));
  }

  @Builder
  private settings() {
    this.fieldButton('engine', '语音引擎');
    if (!this.speech.engine.startsWith('http-tts:')) {
      this.fieldButton('voice', '音色选项');
      this.fieldButton('language', '朗读语言');
    }
    this.fieldButton('session', '音频会话');
    this.fieldButton('failure', '不可用处理');
    this.toggleRow('follow', '跟随高亮', this.speech.followHighlight);
    this.toggleRow('interrupt', '来电自动暂停', this.speech.pauseOnInterruption);
    this.toggleRow('background', '后台继续朗读', this.speech.backgroundPlayback);
    this.toggleRow('awake', '朗读时屏幕常亮', this.speech.keepScreenOn);
  }

  private retireEditor(): void {
    ++this.operation;
    ++this.previewIntent;
    this.dispatch({ kind: 'ttsAuditionStop' });
    this.preview = '';
    this.busy = false;
    this.clearDraft();
  }

  private focusClose(): void {
    if (!this.mounted) return;
    const field = this.field;
    this.getUIContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (this.mounted && this.field === field) this.getUIContext().getFocusController().requestFocus(this.focusPrefix + ':close');
    }));
  }

  private accepts(): boolean { return this.canEdit() && !this.busy; }

  private title(): string {
    switch (this.field) {
      case 'engine': return '语音引擎';
      case 'language': return '朗读语言';
      case 'voice': return '音色选项';
      case 'session': return '音频会话';
      case 'failure': return '不可用处理';
      default: return '管理在线 TTS';
    }
  }

  private surfaceId(): string {
    return this.field === 'manage' ? 'reader-control-tts-manager-overlay' : 'reader-control-tts-overlay';
  }

  private languages(): string[] {
    const seen = new Set<string>();
    this.speech.voiceOptions.forEach((voice: ReaderTtsVoiceOption): void => { seen.add(voice.language); });
    return Array.from(seen);
  }

  private chooseLanguage(language: string): void {
    const preferred = this.speech.voiceOptions.find((voice: ReaderTtsVoiceOption): boolean => voice.language === language && voice.person === this.speech.person) ??
      this.speech.voiceOptions.find((voice: ReaderTtsVoiceOption): boolean => voice.language === language);
    if (preferred !== undefined) this.applyVoice(preferred);
  }

  private applyVoice(voice: ReaderTtsVoiceOption): void {
    this.dispatch({ kind: 'ttsAuditionStop' });
    this.dispatch({ kind: 'ttsVoiceChange', language: voice.language, person: voice.person });
    this.closeEditor();
  }

  private audition(voice: ReaderTtsVoiceOption): void {
    if (!this.accepts()) return;
    const generation = ++this.previewIntent;
    const key = readerTtsVoiceId(voice);
    this.dispatch({ kind: 'ttsAuditionStop' });
    if (this.preview === key) { this.preview = ''; return; }
    this.preview = key;
    this.message = '';
    void this.runIntent({ kind: 'ttsVoiceAudition', language: voice.language, person: voice.person }).catch((error: Error): void => {
      if (this.mounted && generation === this.previewIntent) this.message = error.message;
    }).finally((): void => {
      if (this.mounted && generation === this.previewIntent) this.preview = '';
    });
  }

  private async runIntent(intent: ReaderControlIntent): Promise<void> {
    await (this.dispatch(intent) as Promise<void> | undefined);
  }

  private run(action: () => Promise<void>, completed?: () => void): void {
    if (!this.accepts()) return;
    const operation = ++this.operation;
    this.message = '';
    this.busy = true;
    void action().then((): void => {
      if (this.mounted && operation === this.operation && this.canEdit()) completed?.();
    }).catch((error: Error): void => {
      if (this.mounted && operation === this.operation) this.message = error.message;
    }).finally((): void => {
      if (this.mounted && operation === this.operation) {
        this.busy = false;
          }
    });
  }

  private clearDraft(): void {
    this.draftId = -1;
    this.name = '';
    this.url = '';
    this.apiKey = '';
    this.voice = '';
    this.format = 'mp3';
    this.clearKey = false;
    this.message = '';
  }

  private edit(engine: ReaderHttpTtsConfig): void {
    this.clearDraft();
    this.draftId = engine.id;
    this.name = engine.name;
    this.url = engine.url;
    try {
      const profile = readerOnlineTtsProfile(engine.readerProfile);
      this.voice = profile.voice;
      this.format = profile.format;
    } catch (error) {
      // Only show the structured error. A stored profile may contain credential references.
      this.message = error instanceof Error ? error.message : '在线 TTS 配置格式无效';
    }
  }

  private canSave(): boolean { return this.name.trim().length > 0 && this.url.trim().length > 0; }

  private save(): void {
    if (!this.accepts() || !this.canSave()) return;
    const now = Date.now();
    if (this.draftId < 0) this.draftId = now;
    const draft: ReaderTtsConfigurationDraft = { id: this.draftId, name: this.name.trim(), url: this.url.trim(),
      apiKey: this.apiKey, voice: this.voice.trim(), format: this.format, clearApiKey: this.clearKey, lastUpdateTime: now };
    this.run((): Promise<void> => this.runIntent({ kind: 'ttsHttpEnginePut', config: draft }), (): void => { this.clearDraft(); this.closeEditor(); });
  }

  @Builder
  private choice(label: string, selected: boolean, choose: () => void) {
    Button(label).width('100%').height(44).accessibilitySelected(selected).enabled(!this.busy)
      .fontColor(readerAppColor(selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
      .backgroundColor(readerAppColor(selected ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_SURFACE', this.appScheme))
      .onClick((): void => { if (this.accepts()) choose(); });
  }

  @Builder
  private choices() {
    if (this.field === 'engine') {
      this.choice('系统 TTS', this.speech.engine === 'system', (): void =>
        this.run((): Promise<void> => this.runIntent({ kind: 'ttsEngineChange', engine: 'system' }), (): void => this.closeEditor()));
      ForEach(this.speech.httpEngines, (engine: ReaderHttpTtsConfig): void => {
        this.choice(engine.name, this.speech.engine === 'http-tts:' + String(engine.id), (): void =>
          this.run((): Promise<void> => this.runIntent({ kind: 'ttsEngineChange', engine: 'http-tts:' + String(engine.id) }), (): void => this.closeEditor()));
      }, (engine: ReaderHttpTtsConfig): string => String(engine.id));
      this.choice('管理在线 TTS', false, (): void => this.setEditor('manage'));
    } else if (this.field === 'language') {
      ForEach(this.languages(), (language: string): void => {
        this.choice(readerTtsLanguageLabel(language), this.speech.language === language, (): void => this.chooseLanguage(language));
      }, (language: string): string => language);
    } else if (this.field === 'voice') {
      ForEach(this.speech.voiceOptions, (voice: ReaderTtsVoiceOption): void => {
        Row({ space: 8 }) {
          Button(voice.label).height(44).layoutWeight(1)
            .accessibilitySelected(this.speech.language === voice.language && this.speech.person === voice.person)
            .onClick((): void => { if (this.accepts()) this.applyVoice(voice); });
          Button(this.preview === readerTtsVoiceId(voice) ? '停止试听' : '试听').height(44)
            .onClick((): void => this.audition(voice));
        }.width('100%');
      }, (voice: ReaderTtsVoiceOption): string => readerTtsVoiceId(voice));
    } else if (this.field === 'session') {
      this.choice('语音播放', !this.speech.allowMixing, (): void => { this.dispatch({ kind: 'ttsAllowMixingChange', enabled: false }); this.closeEditor(); });
      this.choice('混音播放', this.speech.allowMixing, (): void => { this.dispatch({ kind: 'ttsAllowMixingChange', enabled: true }); this.closeEditor(); });
    } else if (this.field === 'failure') {
      this.choice('停止并提示', this.speech.failurePolicy === 'stop', (): void => { this.dispatch({ kind: 'ttsFailurePolicyChange', policy: 'stop' }); this.closeEditor(); });
      this.choice('跳过不可用内容', this.speech.failurePolicy === 'skip', (): void => { this.dispatch({ kind: 'ttsFailurePolicyChange', policy: 'skip' }); this.closeEditor(); });
    }
    if ((this.field === 'voice' || this.field === 'language') && this.speech.voiceOptions.length === 0) {
      ReaderPageState({ variant: 'inline', message: '当前没有可用的系统音色', padded: false });
    }
  }

  @Builder
  private manager() {
    ForEach(this.speech.httpEngines, (engine: ReaderHttpTtsConfig): void => {
      Row({ space: 4 }) {
        Text(engine.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.appScheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        Button('编辑').enabled(!this.busy).onClick((): void => { if (this.accepts()) this.edit(engine); });
        Button('删除').enabled(!this.busy).onClick((): void =>
          this.run((): Promise<void> => this.runIntent({ kind: 'ttsHttpEngineDelete', id: engine.id }), (): void => {
            if (this.draftId === engine.id) this.clearDraft();
          }));
      }.width('100%');
    }, (engine: ReaderHttpTtsConfig): string => String(engine.id));
    Column({ space: 8 }) {
      TextInput({ text: this.name, placeholder: '服务名称' }).enabled(!this.busy)
        .onChange((value: string): void => { if (this.accepts()) this.name = value; });
      TextInput({ text: this.url, placeholder: 'HTTPS 请求地址' }).enabled(!this.busy)
        .onChange((value: string): void => { if (this.accepts()) this.url = value; });
      TextInput({ text: this.voice, placeholder: '服务音色' }).enabled(!this.busy)
        .onChange((value: string): void => { if (this.accepts()) this.voice = value; });
      TextInput({ text: this.apiKey, placeholder: 'API 密钥（可选）' }).type(InputType.Password).enabled(!this.busy)
        .onChange((value: string): void => { if (this.accepts()) { this.apiKey = value; this.clearKey = false; } });
      Row({ space: 4 }) {
        Button('MP3').layoutWeight(1).accessibilitySelected(this.format === 'mp3')
          .onClick((): void => { if (this.accepts()) this.format = 'mp3'; });
        Button('WAV').layoutWeight(1).accessibilitySelected(this.format === 'wav')
          .onClick((): void => { if (this.accepts()) this.format = 'wav'; });
      }.width('100%');
      if (this.draftId >= 0 && this.apiKey.length === 0) {
        this.choice('清除已保存的 API 密钥', this.clearKey, (): void => { this.clearKey = !this.clearKey; });
      }
      Row({ space: 8 }) {
        if (this.draftId >= 0) Button('新增').onClick((): void => { if (this.accepts()) this.clearDraft(); });
        Button('保存').enabled(this.canSave() && !this.busy).onClick((): void => this.save());
      }.width('100%').justifyContent(FlexAlign.End);
    }.id('reader-tts-manager-form').width('100%');
  }

  @Builder
  private configurationCard(width: number) {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        Text(this.title()).fontSize(18).fontWeight(FontWeight.Medium).layoutWeight(1)
          .fontColor(readerAppColor('TOK_INK', this.appScheme));
        Button('关闭').id(this.focusPrefix + ':close').enabled(!this.busy)
          .onClick((): void => { if (this.accepts()) this.closeEditor(); });
      }.width('100%');
      if (this.speech.configurationRecovery.visible) ReaderRecoveryNotice({ view: this.speech.configurationRecovery, tag: '朗读配置', actionLabel: '' });
      else if (this.message.length > 0 || this.speech.configurationLoading || this.speech.configurationLoadFailed) {
        ReaderPageState({ variant: 'inline', padded: false, loading: this.speech.configurationLoading,
          message: this.message || (this.speech.configurationLoadFailed ? '无法读取在线 TTS 配置' : '') });
      }
      if (this.field === 'manage') this.manager();
      else this.choices();
    }.id(this.surfaceId()).width(Math.max(1, Math.min(width - 24, 460))).padding(14).borderRadius(16)
      .backgroundColor(readerAppColor('TOK_PAPER', this.appScheme)).hitTestBehavior(HitTestMode.Default);
  }

  @Builder
  private config() {
    ReaderDialogHost({ scheme: this.appScheme, dismissible: !this.busy, overlayChromeToken: this.focusPrefix,
      overlayChromeOwner: 'tts-config', transitionSubject: this.surfaceId(),
      onDismiss: (): void => { if (this.accepts()) this.closeEditor(); },
      content: (width: number, _height: number): void => { this.configurationCard(width); },
    });
  }

  build() {
    if (this.sourceOnly !== 'none') {
      if (this.sourceCurrent()) this.playback();
    } else if (!this.preparedMinimumRequired || this.paintProfile !== undefined || this.moreSheetMode) {
      Stack() {
        Scroll() {
          Column({ space: 8 }) {
            Column() { this.playback(); }.id(readerSessionMorphActorId(readerControlPlaybackSourceKind('tts', this.form)))
              .opacity(this.sourceDetached ? 0 : 1)
              .onAreaChange((_old: Area, area: Area): void => this.rememberActor(area))
              .onVisibleAreaChange([0, 0.01], (visible: boolean, ratio: number): void => {
                this.actorVisible = visible && ratio > 0;
                this.updateActor();
              })
              .onDisAppear((): void => {
                if (this.sourceDetached && this.sourceTransferGeneration > 0) this.onMorphActorRetired(this.sourceTransferGeneration,
                  readerSessionMorphActorId(readerControlPlaybackSourceKind('tts', this.form)));
              });
            if (this.speech.state.errorMessage !== undefined) {
              Text(this.speech.state.errorMessage).fontColor(readerAppColor('TOK_DANGER', this.appScheme));
            }
            this.seekAndRate();
            this.timer();
            if (this.showFull()) this.settings();
            else Button('更多设置').height(44).onClick((): void => { if (this.canControl()) this.onOpenMore(); });
          }.width('100%').padding(8).alignItems(HorizontalAlign.Start);
        }.width('100%').height('100%').scrollBar(BarState.Off)
          .hitTestBehavior(this.interactionEnabled && !this.sourceDetached ? HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(this.field !== '' || this.sourceDetached ? 'no-hide-descendants' : 'auto');
      }.id('reader-control-module-tts').width('100%').height('100%')
        .bindContentCover(this.field !== '', this.config, { modalTransition: ModalTransition.NONE,
          backgroundColor: Color.Transparent, enableSafeArea: false,
          onWillDismiss: (action: DismissContentCoverAction): void => {
            if (this.field === 'manage' && action.reason === DismissReason.PRESS_BACK &&
              consumeReaderControlKeyboardBack(readerWindowMetrics(), {
                hideTextInput: (): Promise<void> => inputMethod.getController().hideTextInput(),
                onFailure: (): void => { hilog.warn(0x5244, 'Reader', 'TTS manager keyboard dismissal failed'); },
              })) return;
            if (!this.busy) { this.closeEditor(); action.dismiss(); }
          } });
    }
  }
}
