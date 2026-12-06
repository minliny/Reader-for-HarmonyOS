import inputMethod from '@ohos.inputMethod';
import hilog from '@ohos.hilog';
import { LengthMetrics } from '@kit.ArkUI';
import { readerOnlineTtsProfile, type ReaderTtsAudioFormat } from '@reader/foundation-contracts';
import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../common/HarmonyCapabilityPolicy';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { consumeReaderControlKeyboardBack } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import {
  READER_TTS_RATE_MAX,
  READER_TTS_RATE_MIN,
  READER_TTS_RATE_STEP,
  READER_TTS_TIMER_DEFAULT_MINUTES,
  READER_TTS_TIMER_MAX_MINUTES,
  READER_TTS_TIMER_MAX_SECONDS,
  createReaderTtsState,
  type ReaderTtsState,
} from '../application/ReaderTtsState';
import {
  readerControlPlaybackSourceKind,
  type ReaderControlPlaybackMeasuredRect,
} from './ReaderControlLayout';
import {
  type ReaderControlForm,
  type ReaderControlIntent,
  type ReaderControlIntentHandler,
  type ReaderControlSpeechSnapshot,
} from './ReaderControlState';
import {
  normalizeTtsRatePreview,
  readerControlTtsStatusLabel,
  readerControlTtsTimerCaption,
  shouldClearTtsRatePreview,
} from './ReaderControlTtsFormatting';
import { ReaderIslandC1PlaybackStrip } from './ReaderIslandRefinedControls';
import { readerSessionMorphActorId, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';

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

const EMPTY_PANEL: ReaderControlSpeechSnapshot = {
  state: createReaderTtsState(),
  timerMode: 'duration',
  timerMinutes: READER_TTS_TIMER_DEFAULT_MINUTES,
  timerSeconds: 0,
  followHighlight: true,
  pauseOnInterruption: true,
  allowMixing: false,
  backgroundPlayback: true,
  keepScreenOn: false,
  failurePolicy: 'stop',
  engine: 'system',
  httpEngines: [],
  voiceOptions: [],
  language: 'zh-CN',
  person: 0,
  configurationRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
  configurationLoading: false,
  configurationLoadFailed: false,
};

let nextTtsPanelId = 0;
type TimerPreset = number | 'chapterEnd';
type PlaybackAction = 'previous' | 'toggle' | 'stop' | 'next';
type ToggleIntent =
  | 'ttsFollowHighlightChange'
  | 'ttsPauseOnInterruptionChange'
  | 'ttsBackgroundPlaybackChange'
  | 'ttsKeepScreenOnChange';

@Component
struct ReaderTtsToggleRow {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop value: boolean = false;
  @Prop inputIdentity: string = '';
  onToggle: (enabled: boolean) => void = (_enabled: boolean): void => {};

  build() {
    Row({ space: 8 }) {
      Text(this.label).fontColor(readerAppColor('TOK_READ_INK', this.scheme)).layoutWeight(1);
      ReaderToggle({
        value: this.value,
        accessibilityLabel: this.label,
        inputIdentity: this.inputIdentity,
        onToggle: this.onToggle,
      });
    }.width('100%').constraintSize({ minHeight: 44 });
  }
}

@Component
struct ReaderTtsFieldButton {
  @Prop scheme: string = 'day';
  @Prop buttonId: string = '';
  @Prop label: string = '';
  @Prop summary: string = '';
  @Prop actionEnabled: boolean = true;
  onSelect: () => void = (): void => {};

  build() {
    Button({ type: ButtonType.Normal, stateEffect: true }) {
      Row({ space: 8 }) {
        Text(this.label).fontSize(14).fontColor(readerAppColor('TOK_READ_INK', this.scheme)).layoutWeight(1);
        Text(this.summary).fontSize(12).fontColor(readerAppColor('TOK_READ_MUTED', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.width('100%').padding({ left: 12, right: 12 });
    }
      .id(this.buttonId)
      .height(44)
      .width('100%')
      .borderRadius(10)
      .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.scheme))
      .enabled(this.actionEnabled)
      .onClick(this.onSelect);
  }
}

@Component
struct ReaderTtsChoiceButton {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop selected: boolean = false;
  @Prop actionEnabled: boolean = true;
  onChoose: () => void = (): void => {};

  build() {
    Button() {
      Text(this.label)
        .fontColor(readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.scheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }.width('100%').height(44).accessibilitySelected(this.selected).enabled(this.actionEnabled)
      .backgroundColor(readerAppColor(this.selected ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_SURFACE', this.scheme))
      .onClick(this.onChoose);
  }
}

@Component
struct ReaderTtsVoiceRow {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop selected: boolean = false;
  @Prop previewing: boolean = false;
  @Prop actionEnabled: boolean = true;
  onChoose: () => void = (): void => {};
  onAudition: () => void = (): void => {};

  build() {
    Row({ space: 8 }) {
      Button(this.label).height(44).layoutWeight(1)
        .fontColor(readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.scheme))
        .backgroundColor(readerAppColor(this.selected ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.scheme))
        .accessibilitySelected(this.selected)
        .onClick(this.onChoose);
      Button(this.previewing ? '停止试听' : '试听').height(44)
        .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
        .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.scheme))
        .enabled(this.actionEnabled)
        .onClick(this.onAudition);
    }.width('100%');
  }
}

@Component
export struct ReaderControlTtsContent {
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @Prop fixedIsland: boolean = false;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('updateActor') sourceDetached: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  onMorphActorRetired: (generation: number, actorId: string) => void = (_generation: number, _actorId: string): void => {};
  onMorphActorVisible: (kind: ReaderSessionMorphSourceKind) => void = (_kind: ReaderSessionMorphSourceKind): void => {};
  @Prop contentHeight: number | undefined = undefined;
  @Prop moreSheetMode: boolean = false;
  @Prop chapterTitle: string = '';
  onOpenMore: () => void = (): void => {};
  @Prop @Watch('updateActor') motionProgress: number = 0;
  @Prop @Watch('updateActor') interactionEnabled: boolean = true;
  inputCurrent?: () => boolean;
  editorInputCurrent?: () => boolean;
  @Prop @Watch('updateActor') form: ReaderControlForm = 'quick';
  @Prop @Watch('stateChanged') speech: ReaderControlSpeechSnapshot = EMPTY_PANEL;
  @Prop frozenState: ReaderTtsState | undefined = undefined;
  @Prop @Watch('closeEditor') dismissTemporaryRevision: number = 0;
  onTemporaryLayerChange: (active: boolean) => void = (_active: boolean): void => {};
  dispatch: ReaderControlIntentHandler = (_intent: ReaderControlIntent): void => {};
  onMorphActorMeasured: (kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number) => void =
    (_kind: ReaderSessionMorphSourceKind, _left: number, _top: number, _width: number, _height: number): void => {};
  @State private field: ReaderTtsPanelField = '';
  @State private busy: boolean = false;
  @State private ratePreview: number = -1;
  private readonly focusPrefix: string = 'reader-tts-config:' + String(++nextTtsPanelId);
  private mounted = false;
  private actor: ReaderControlPlaybackMeasuredRect | undefined;
  private actorVisible = false;
  private rateIntent = 0;
  @State private message: string = '';
  @State private preview: string = '';
  @State private draftId: number = -1;
  @State private name: string = '';
  @State private url: string = '';
  @State private apiKey: string = '';
  @State private voice: string = '';
  @State private format: ReaderTtsAudioFormat = 'mp3';
  @State private clearKey: boolean = false;
  private operation = 0;
  private previewIntent = 0;
  private editorOrigin: ReaderTtsPanelField = '';

  aboutToAppear(): void {
    if (this.sourceOnly !== 'none') return;
    this.mounted = true;
    this.updateActor();
  }

  aboutToDisappear(): void {
    if (!this.mounted) return;
    this.closeEditor();
    this.mounted = false;
    ++this.rateIntent;
  }

  private showFull(): boolean {
    return this.moreSheetMode || (this.sourceOnly === 'none' && !this.fixedIsland && this.form === 'full');
  }

  private canControl(): boolean {
    return this.mounted && !this.sourceDetached && this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private canEdit(): boolean {
    return this.mounted && this.field !== '' && !this.sourceDetached && (this.editorInputCurrent?.() ?? this.canControl());
  }

  private setEditor(field: ReaderTtsPanelField): void {
    if ((this.field === '' && !this.canControl()) || (this.field !== '' && !this.canEdit())) return;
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

  private rememberActor(area: Area): void {
    const current: ReaderControlPlaybackMeasuredRect = {
      left: Number(area.globalPosition.x),
      top: Number(area.globalPosition.y),
      width: Number(area.width),
      height: Number(area.height),
    };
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

  private active(state: ReaderTtsState = this.speech.state): boolean {
    return state.status === 'playing' || state.status === 'preparing' || state.status === 'resuming' ||
      state.status === 'paused' || state.status === 'interrupted';
  }

  private transportAvailable(action: PlaybackAction): boolean {
    if (action === 'toggle') return this.speech.state.status !== 'probing' && this.speech.state.status !== 'stopping';
    if (action === 'stop') return this.active();
    return this.active() && this.speech.state.sliceIndex !== undefined &&
      (action === 'previous' ? this.speech.state.sliceIndex > 0 : this.speech.state.totalSlices > 0);
  }

  private transport(action: PlaybackAction): void {
    if (!this.canControl() || !this.transportAvailable(action)) return;
    if (action === 'toggle') this.updateActor();
    this.dispatch({
      kind: action === 'toggle' ? 'ttsToggle' : action === 'stop' ? 'ttsStop' : action === 'previous' ? 'ttsPrevious' : 'ttsNext',
    });
  }

  private sliderCommit(mode: SliderChangeMode): boolean {
    return mode === SliderChangeMode.End || mode === SliderChangeMode.Click;
  }

  private changeRate(rate: number, mode: SliderChangeMode): void {
    if (!this.canControl()) return;
    const normalized = normalizeTtsRatePreview(rate);
    if (normalized < 0) return;
    this.ratePreview = normalized;
    if (!this.sliderCommit(mode)) return;
    const intent = ++this.rateIntent;
    this.dispatch({
      kind: 'ttsRateChange',
      rate: normalized,
      onDeclined: (): void => { if (intent === this.rateIntent) this.ratePreview = -1; },
    });
  }

  private stateChanged(): void {
    if (shouldClearTtsRatePreview(this.ratePreview, this.speech.state.rate)) this.ratePreview = -1;
  }

  private timerPreset(preset: TimerPreset): void {
    if (!this.canControl()) return;
    this.dispatch({
      kind: 'ttsTimerChange',
      minutes: preset === 'chapterEnd' ? 0 : preset,
      seconds: 0,
      mode: preset === 'chapterEnd' ? 'chapterEnd' : preset === 0 ? 'off' : 'duration',
    });
  }

  private stepTimer(minutes: boolean, direction: number): void {
    if (!this.canControl()) return;
    const nextMinutes = Math.max(0, Math.min(READER_TTS_TIMER_MAX_MINUTES, this.speech.timerMinutes + (minutes ? direction * 5 : 0)));
    const nextSeconds = Math.max(0, Math.min(READER_TTS_TIMER_MAX_SECONDS, this.speech.timerSeconds + (minutes ? 0 : direction)));
    this.dispatch({
      kind: 'ttsTimerChange',
      minutes: nextMinutes,
      seconds: nextSeconds,
      mode: nextMinutes + nextSeconds === 0 ? 'off' : 'duration',
    });
  }

  private visualState(): ReaderTtsState {
    return this.sourceOnly === 'none' ? this.speech.state : this.frozenState ?? this.speech.state;
  }

  private engineSummary(): string {
    if (this.speech.engine === 'system' || !this.speech.engine.startsWith('http-tts:')) return '系统 TTS';
    const id = Number(this.speech.engine.slice('http-tts:'.length));
    const found = this.speech.httpEngines.find((item: ReaderHttpTtsConfig): boolean => item.id === id);
    return found !== undefined ? found.name : '在线 TTS';
  }

  private voiceSummary(): string {
    const found = this.speech.voiceOptions.find((voice: ReaderTtsVoiceOption): boolean =>
      voice.language === this.speech.language && voice.person === this.speech.person);
    return found !== undefined ? found.label : this.speech.voiceOptions.length === 0 ? '无可用音色' : '默认音色';
  }

  @Builder
  private playback() {
    ReaderIslandC1PlaybackStrip({
      scheme: this.appScheme,
      mode: 'tts',
      chapterTitle: this.chapterTitle,
      frosted: isReaderNativeChromeStyle(this.navigationPreferences) && isReaderRealtimeBlurEnabled(this.navigationPreferences),
      statusLabel: readerControlTtsStatusLabel(this.visualState()),
      playing: this.visualState().status === 'playing',
      idle: !this.active(this.visualState()),
      progressPercent: 100 * ((this.visualState().sliceIndex ?? 0) / Math.max(1, this.visualState().totalSlices - 1)),
      reduceMotion: this.reduceMotion,
      actionEnabled: this.sourceOnly === 'none' && this.interactionEnabled,
      previousAvailable: this.transportAvailable('previous'),
      toggleAvailable: this.transportAvailable('toggle'),
      stopAvailable: this.transportAvailable('stop'),
      nextAvailable: this.transportAvailable('next'),
      previousId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-previous' : '',
      toggleId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-toggle' : '',
      stopId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-stop' : '',
      nextId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-next' : '',
      previousAccessibleLabel: '上一段',
      stopAccessibleLabel: '停止',
      nextAccessibleLabel: '下一段',
      toggleAccessibleLabel: this.speech.state.status === 'playing' ? '暂停' : this.active() ? '继续' : '播放',
      onPrevious: (): void => this.transport('previous'),
      onToggle: (): void => this.transport('toggle'),
      onStop: (): void => this.transport('stop'),
      onNext: (): void => this.transport('next'),
    });
  }

  @Builder
  private seekAndRate() {
    if (this.showFull() && this.speech.state.totalSlices > 1) {
      Text('朗读进度位置 · ' + String((this.speech.state.sliceIndex ?? 0) + 1) + ' / ' + String(this.speech.state.totalSlices))
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
      Slider({ value: this.speech.state.sliceIndex ?? 0, min: 0, max: this.speech.state.totalSlices - 1, step: 1 })
        .id('reader-control-tts-seek-slider').accessibilityText('跳转朗读段落')
        .enabled(this.canControl())
        .onChange((value: number, mode: SliderChangeMode): void => {
          if (this.canControl() && this.sliderCommit(mode)) this.dispatch({ kind: 'ttsSeek', sliceIndex: Math.round(value) });
        });
    }
    Row() {
      Text('朗读语速').fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).layoutWeight(1);
      Text((this.ratePreview < 0 ? this.speech.state.rate : this.ratePreview).toFixed(2) + '×')
        .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme));
    }.width('100%');
    Slider({
      value: this.ratePreview < 0 ? this.speech.state.rate : this.ratePreview,
      min: READER_TTS_RATE_MIN,
      max: READER_TTS_RATE_MAX,
      step: READER_TTS_RATE_STEP,
    })
      .id('reader-control-tts-rate-slider').accessibilityText('朗读语速')
      .enabled(this.canControl())
      .trackColor(readerAppColor('TOK_LINE', this.appScheme))
      .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
      .onChange((rate: number, mode: SliderChangeMode): void => this.changeRate(rate, mode));
  }

  @Builder
  private timer() {
    Text('定时停止 · ' + readerControlTtsTimerCaption(this.speech.timerMode, this.speech.timerMinutes, this.speech.timerSeconds))
      .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
    Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(4), cross: LengthMetrics.vp(4) } }) {
      ForEach([0, 15, 30, 45, 60] as number[], (minutes: number): void => {
        Button(minutes === 0 ? '关闭' : String(minutes) + ' 分钟')
          .height(40)
          .fontColor(readerAppColor(
            (minutes === 0 ? this.speech.timerMode === 'off' :
              this.speech.timerMode === 'duration' && this.speech.timerMinutes === minutes && this.speech.timerSeconds === 0)
              ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK',
            this.appScheme,
          ))
          .backgroundColor(readerAppColor(
            (minutes === 0 ? this.speech.timerMode === 'off' :
              this.speech.timerMode === 'duration' && this.speech.timerMinutes === minutes && this.speech.timerSeconds === 0)
              ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT',
            this.appScheme,
          ))
          .enabled(this.canControl())
          .accessibilitySelected(minutes === 0
            ? this.speech.timerMode === 'off'
            : this.speech.timerMode === 'duration' && this.speech.timerMinutes === minutes && this.speech.timerSeconds === 0)
          .onClick((): void => this.timerPreset(minutes));
      }, (minutes: number): string => String(minutes));
      Button('本章结束')
        .height(40)
        .fontColor(readerAppColor(this.speech.timerMode === 'chapterEnd' ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
        .backgroundColor(readerAppColor(this.speech.timerMode === 'chapterEnd' ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
        .enabled(this.canControl())
        .accessibilitySelected(this.speech.timerMode === 'chapterEnd')
        .onClick((): void => this.timerPreset('chapterEnd'));
    }.width('100%');
    if (this.showFull()) {
      Row({ space: 4 }) {
        Button('−').accessibilityText('减少五分钟')
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .enabled(this.canControl() && this.speech.timerMinutes > 0)
          .opacity(this.speech.timerMinutes > 0 ? 1 : 0.45)
          .onClick((): void => this.stepTimer(true, -1));
        Text(String(this.speech.timerMinutes) + ' 分').fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
        Button('+').accessibilityText('增加五分钟')
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .enabled(this.canControl() && this.speech.timerMinutes < READER_TTS_TIMER_MAX_MINUTES)
          .opacity(this.speech.timerMinutes < READER_TTS_TIMER_MAX_MINUTES ? 1 : 0.45)
          .onClick((): void => this.stepTimer(true, 1));
        Button('−').accessibilityText('减少一秒')
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .enabled(this.canControl() && this.speech.timerSeconds > 0)
          .opacity(this.speech.timerSeconds > 0 ? 1 : 0.45)
          .onClick((): void => this.stepTimer(false, -1));
        Text(String(this.speech.timerSeconds) + ' 秒').fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
        Button('+').accessibilityText('增加一秒')
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .enabled(this.canControl() && this.speech.timerSeconds < READER_TTS_TIMER_MAX_SECONDS)
          .opacity(this.speech.timerSeconds < READER_TTS_TIMER_MAX_SECONDS ? 1 : 0.45)
          .onClick((): void => this.stepTimer(false, 1));
      }.width('100%').justifyContent(FlexAlign.SpaceBetween);
    }
  }

  private emitToggle(kind: ToggleIntent, enabled: boolean): void {
    if (this.canControl()) this.dispatch({ kind, enabled });
  }

  @Builder
  private settings() {
    if (!this.speech.engine.startsWith('http-tts:')) {
      ReaderTtsFieldButton({
        scheme: this.appScheme, buttonId: this.focusPrefix + ':voice',
        label: '音色选项', summary: this.voiceSummary(), actionEnabled: this.canControl(),
        onSelect: (): void => this.setEditor('voice'),
      });
      ReaderTtsFieldButton({
        scheme: this.appScheme, buttonId: this.focusPrefix + ':language',
        label: '朗读语言', summary: readerTtsLanguageLabel(this.speech.language), actionEnabled: this.canControl(),
        onSelect: (): void => this.setEditor('language'),
      });
    }
    ReaderTtsFieldButton({
      scheme: this.appScheme, buttonId: this.focusPrefix + ':engine',
      label: '语音引擎', summary: this.engineSummary(), actionEnabled: this.canControl(),
      onSelect: (): void => this.setEditor('engine'),
    });
    ReaderTtsFieldButton({
      scheme: this.appScheme, buttonId: this.focusPrefix + ':session',
      label: '音频会话', summary: this.speech.allowMixing ? '混音播放' : '语音播放', actionEnabled: this.canControl(),
      onSelect: (): void => this.setEditor('session'),
    });
    ReaderTtsFieldButton({
      scheme: this.appScheme, buttonId: this.focusPrefix + ':failure',
      label: '不可用处理', summary: this.speech.failurePolicy === 'skip' ? '跳过不可用内容' : '停止并提示',
      actionEnabled: this.canControl(), onSelect: (): void => this.setEditor('failure'),
    });
    ReaderTtsToggleRow({
      scheme: this.appScheme, label: '跟随高亮', value: this.speech.followHighlight,
      inputIdentity: this.focusPrefix + ':ttsFollowHighlightChange',
      onToggle: (enabled: boolean): void => this.emitToggle('ttsFollowHighlightChange', enabled),
    });
    ReaderTtsToggleRow({
      scheme: this.appScheme, label: '来电自动暂停', value: this.speech.pauseOnInterruption,
      inputIdentity: this.focusPrefix + ':ttsPauseOnInterruptionChange',
      onToggle: (enabled: boolean): void => this.emitToggle('ttsPauseOnInterruptionChange', enabled),
    });
    ReaderTtsToggleRow({
      scheme: this.appScheme, label: '后台继续朗读', value: this.speech.backgroundPlayback,
      inputIdentity: this.focusPrefix + ':ttsBackgroundPlaybackChange',
      onToggle: (enabled: boolean): void => this.emitToggle('ttsBackgroundPlaybackChange', enabled),
    });
    ReaderTtsToggleRow({
      scheme: this.appScheme, label: '朗读时屏幕常亮', value: this.speech.keepScreenOn,
      inputIdentity: this.focusPrefix + ':ttsKeepScreenOnChange',
      onToggle: (enabled: boolean): void => this.emitToggle('ttsKeepScreenOnChange', enabled),
    });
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
      if (this.mounted && this.field === field) {
        this.getUIContext().getFocusController().requestFocus(this.focusPrefix + ':close');
      }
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
    return Array.from(new Set<string>(this.speech.voiceOptions.map((voice: ReaderTtsVoiceOption): string => voice.language)));
  }

  private chooseLanguage(language: string): void {
    const preferred =
      this.speech.voiceOptions.find((voice: ReaderTtsVoiceOption): boolean =>
        voice.language === language && voice.person === this.speech.person) ??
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
    void this.runIntent({ kind: 'ttsVoiceAudition', language: voice.language, person: voice.person })
      .catch((error: Error): void => {
        if (this.mounted && generation === this.previewIntent) this.message = error.message;
      })
      .finally((): void => {
        if (this.mounted && generation === this.previewIntent) this.preview = '';
      });
  }

  private async runIntent(intent: ReaderControlIntent): Promise<void> {
    await (this.dispatch(intent) as Promise<void> | undefined);
  }

  private run(intent: ReaderControlIntent, completed?: () => void): void {
    if (!this.accepts()) return;
    const operation = ++this.operation;
    this.message = '';
    this.busy = true;
    void this.runIntent(intent)
      .then((): void => {
        if (this.mounted && operation === this.operation && this.canEdit()) completed?.();
      })
      .catch((error: Error): void => {
        if (this.mounted && operation === this.operation) this.message = error.message;
      })
      .finally((): void => {
        if (this.mounted && operation === this.operation) this.busy = false;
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
      // Surface validation error without mutating saved credential fields.
      this.message = error instanceof Error ? error.message : '在线 TTS 配置格式无效';
    }
  }

  private canSave(): boolean { return this.name.trim().length > 0 && this.url.trim().length > 0; }

  private save(): void {
    if (!this.accepts() || !this.canSave()) return;
    const now = Date.now();
    const targetId = this.draftId < 0 ? now : this.draftId;
    const draft: ReaderTtsConfigurationDraft = {
      id: targetId,
      name: this.name.trim(),
      url: this.url.trim(),
      apiKey: this.apiKey,
      voice: this.voice.trim(),
      format: this.format,
      clearApiKey: this.clearKey,
      lastUpdateTime: now,
    };
    this.run({ kind: 'ttsHttpEnginePut', config: draft }, (): void => this.closeEditor());
  }

  private chooseEngine(engine: string): void {
    this.run({ kind: 'ttsEngineChange', engine }, (): void => this.closeEditor());
  }

  @Builder
  private choices() {
    if (this.field === 'engine') {
      ReaderTtsChoiceButton({
        scheme: this.appScheme, label: '系统 TTS', selected: this.speech.engine === 'system',
        actionEnabled: !this.busy, onChoose: (): void => { if (this.accepts()) this.chooseEngine('system'); },
      });
      ForEach(this.speech.httpEngines, (engine: ReaderHttpTtsConfig): void => {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: engine.name,
          selected: this.speech.engine === 'http-tts:' + String(engine.id),
          actionEnabled: !this.busy,
          onChoose: (): void => { if (this.accepts()) this.chooseEngine('http-tts:' + String(engine.id)); },
        });
      }, (engine: ReaderHttpTtsConfig): string => String(engine.id));
      ReaderTtsChoiceButton({
        scheme: this.appScheme, label: '管理在线 TTS', selected: false, actionEnabled: !this.busy,
        onChoose: (): void => { if (this.accepts()) this.setEditor('manage'); },
      });
    } else if (this.field === 'language') {
      ForEach(this.languages(), (language: string): void => {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: readerTtsLanguageLabel(language),
          selected: this.speech.language === language, actionEnabled: !this.busy,
          onChoose: (): void => { if (this.accepts()) this.chooseLanguage(language); },
        });
      }, (language: string): string => language);
    } else if (this.field === 'voice') {
      ForEach(this.speech.voiceOptions, (voice: ReaderTtsVoiceOption): void => {
        ReaderTtsVoiceRow({
          scheme: this.appScheme,
          label: voice.label,
          selected: this.speech.language === voice.language && this.speech.person === voice.person,
          previewing: this.preview === readerTtsVoiceId(voice),
          actionEnabled: !this.busy,
          onChoose: (): void => { if (this.accepts()) this.applyVoice(voice); },
          onAudition: (): void => this.audition(voice),
        });
      }, (voice: ReaderTtsVoiceOption): string => readerTtsVoiceId(voice));
    } else if (this.field === 'session') {
      ReaderTtsChoiceButton({
        scheme: this.appScheme, label: '语音播放', selected: !this.speech.allowMixing, actionEnabled: !this.busy,
        onChoose: (): void => {
          if (!this.accepts()) return;
          this.dispatch({ kind: 'ttsAllowMixingChange', enabled: false });
          this.closeEditor();
        },
      });
      ReaderTtsChoiceButton({
        scheme: this.appScheme, label: '混音播放', selected: this.speech.allowMixing, actionEnabled: !this.busy,
        onChoose: (): void => {
          if (!this.accepts()) return;
          this.dispatch({ kind: 'ttsAllowMixingChange', enabled: true });
          this.closeEditor();
        },
      });
    } else if (this.field === 'failure') {
      ReaderTtsChoiceButton({
        scheme: this.appScheme, label: '停止并提示', selected: this.speech.failurePolicy === 'stop', actionEnabled: !this.busy,
        onChoose: (): void => {
          if (!this.accepts()) return;
          this.dispatch({ kind: 'ttsFailurePolicyChange', policy: 'stop' });
          this.closeEditor();
        },
      });
      ReaderTtsChoiceButton({
        scheme: this.appScheme, label: '跳过不可用内容', selected: this.speech.failurePolicy === 'skip', actionEnabled: !this.busy,
        onChoose: (): void => {
          if (!this.accepts()) return;
          this.dispatch({ kind: 'ttsFailurePolicyChange', policy: 'skip' });
          this.closeEditor();
        },
      });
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
        Button('编辑').enabled(!this.busy)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .onClick((): void => { if (this.accepts()) this.edit(engine); });
        Button('删除').enabled(!this.busy)
          .fontColor(readerAppColor('TOK_DANGER', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .onClick((): void =>
            this.run({ kind: 'ttsHttpEngineDelete', id: engine.id }, (): void => {
              if (this.draftId === engine.id) this.clearDraft();
            }));
      }.width('100%');
    }, (engine: ReaderHttpTtsConfig): string => String(engine.id));
    Column({ space: 8 }) {
      TextInput({ text: this.name, placeholder: '服务名称' }).enabled(!this.busy)
        .fontColor(readerAppColor('TOK_INK', this.appScheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.appScheme))
        .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
        .onChange((value: string): void => { if (this.accepts()) this.name = value; });
      TextInput({ text: this.url, placeholder: 'HTTPS 请求地址' }).enabled(!this.busy)
        .fontColor(readerAppColor('TOK_INK', this.appScheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.appScheme))
        .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
        .onChange((value: string): void => { if (this.accepts()) this.url = value; });
      TextInput({ text: this.voice, placeholder: '服务音色' }).enabled(!this.busy)
        .fontColor(readerAppColor('TOK_INK', this.appScheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.appScheme))
        .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
        .onChange((value: string): void => { if (this.accepts()) this.voice = value; });
      TextInput({ text: this.apiKey, placeholder: 'API 密钥（可选）' }).type(InputType.Password).enabled(!this.busy)
        .fontColor(readerAppColor('TOK_INK', this.appScheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.appScheme))
        .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
        .onChange((value: string): void => { if (this.accepts()) { this.apiKey = value; this.clearKey = false; } });
      Row({ space: 4 }) {
        Button('MP3').layoutWeight(1).accessibilitySelected(this.format === 'mp3')
          .fontColor(readerAppColor(this.format === 'mp3' ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor(this.format === 'mp3' ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .onClick((): void => { if (this.accepts()) this.format = 'mp3'; });
        Button('WAV').layoutWeight(1).accessibilitySelected(this.format === 'wav')
          .fontColor(readerAppColor(this.format === 'wav' ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor(this.format === 'wav' ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .onClick((): void => { if (this.accepts()) this.format = 'wav'; });
      }.width('100%');
      if (this.draftId >= 0 && this.apiKey.length === 0) {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: '清除已保存的 API 密钥', selected: this.clearKey,
          actionEnabled: !this.busy, onChoose: (): void => { if (this.accepts()) this.clearKey = !this.clearKey; },
        });
      }
      Row({ space: 8 }) {
        if (this.draftId >= 0) {
          Button('新增')
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
            .onClick((): void => { if (this.accepts()) this.clearDraft(); });
        }
        Button('保存').enabled(this.canSave() && !this.busy)
          .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .backgroundColor(readerAppColor('TOK_READ_ACTIVE_SOFT', this.appScheme))
          .opacity(this.canSave() && !this.busy ? 1 : 0.45)
          .onClick((): void => this.save());
      }.width('100%').justifyContent(FlexAlign.End);
    }.id('reader-tts-manager-form').width('100%');
  }

  @Builder
  private configurationCard(width: number, height: number) {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        Text(this.title()).fontSize(18).fontWeight(FontWeight.Medium).layoutWeight(1)
          .fontColor(readerAppColor('TOK_INK', this.appScheme));
        Button('关闭').id(this.focusPrefix + ':close').enabled(!this.busy)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .onClick((): void => { if (this.accepts()) this.closeEditor(); });
      }.width('100%');
      if (this.speech.configurationRecovery.visible) {
        ReaderRecoveryNotice({ view: this.speech.configurationRecovery, tag: '朗读配置', actionLabel: '' });
      } else if (this.message.length > 0 || this.speech.configurationLoading || this.speech.configurationLoadFailed) {
        ReaderPageState({
          variant: 'inline',
          padded: false,
          loading: this.speech.configurationLoading,
          message: this.message || (this.speech.configurationLoadFailed ? '无法读取在线 TTS 配置' : ''),
        });
      }
      Scroll() {
        Column({ space: 8 }) {
          if (this.field === 'manage') this.manager();
          else this.choices();
        }.width('100%')
          .id(this.field === 'manage' ? 'reader-tts-manager-content' : 'reader-tts-choice-content');
      }.width('100%').constraintSize({ maxHeight: Math.max(180, height - 140) }).scrollBar(BarState.Off);
    }.id(this.surfaceId()).width(Math.max(1, Math.min(width - 24, 460))).padding(14).borderRadius(16)
      .backgroundColor(readerAppColor('TOK_PAPER', this.appScheme)).hitTestBehavior(HitTestMode.Default);
  }

  @Builder
  private config() {
    ReaderDialogHost({
      scheme: this.appScheme,
      dismissible: !this.busy,
      overlayChromeToken: this.focusPrefix,
      overlayChromeOwner: 'tts-config',
      transitionSubject: this.surfaceId(),
      onDismiss: (): void => { if (this.accepts()) this.closeEditor(); },
      content: (width: number, height: number): void => { this.configurationCard(width, height); },
    });
  }

  build() {
    if (this.sourceOnly !== 'none') {
      this.playback();
    } else {
      Stack() {
        Scroll() {
          Column({ space: 8 }) {
            Column() { this.playback(); }
              .id(readerSessionMorphActorId(readerControlPlaybackSourceKind('tts', this.form)))
              .opacity(this.sourceDetached ? 0 : 1)
              .onAreaChange((_old: Area, area: Area): void => this.rememberActor(area))
              .onVisibleAreaChange([0, 0.01], (visible: boolean, ratio: number): void => {
                this.actorVisible = visible && ratio > 0;
                this.updateActor();
              })
              .onDisAppear((): void => {
                if (this.sourceDetached && this.sourceTransferGeneration > 0) {
                  this.onMorphActorRetired(this.sourceTransferGeneration,
                    readerSessionMorphActorId(readerControlPlaybackSourceKind('tts', this.form)));
                }
              });
            if (this.speech.state.errorMessage !== undefined) {
              Text(this.speech.state.errorMessage).fontColor(readerAppColor('TOK_DANGER', this.appScheme));
            }
            this.seekAndRate();
            this.timer();
            if (this.showFull()) this.settings();
            else {
              Button('更多设置')
                .id('reader-control-tts-more-button')
                .height(44)
                .width('100%')
                .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
                .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
                .enabled(this.canControl())
                .onClick((): void => { if (this.canControl()) this.onOpenMore(); });
            }
          }.width('100%').padding(8).alignItems(HorizontalAlign.Start);
        }.width('100%').height('100%').scrollBar(BarState.Off)
          .hitTestBehavior(this.interactionEnabled && !this.sourceDetached ? HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(this.field !== '' || this.sourceDetached ? 'no-hide-descendants' : 'auto');
      }.id(this.moreSheetMode ? 'reader-control-module-tts-details' : 'reader-control-module-tts')
        .width('100%').height(this.contentHeight ?? '100%')
        .bindContentCover(this.field !== '', this.config, {
          modalTransition: ModalTransition.NONE,
          backgroundColor: Color.Transparent,
          enableSafeArea: false,
          onWillDismiss: (action: DismissContentCoverAction): void => {
            if (this.field === 'manage' && action.reason === DismissReason.PRESS_BACK &&
              consumeReaderControlKeyboardBack(readerWindowMetrics(), {
                hideTextInput: (): Promise<void> => inputMethod.getController().hideTextInput(),
                onFailure: (): void => { hilog.warn(0x5244, 'Reader', 'TTS manager keyboard dismissal failed'); },
              })) return;
            if (!this.busy) { this.closeEditor(); action.dismiss(); }
          },
        });
    }
  }
}
