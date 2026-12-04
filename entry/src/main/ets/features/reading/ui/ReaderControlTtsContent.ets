import inputMethod from '@ohos.inputMethod';
import hilog from '@ohos.hilog';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { consumeReaderControlKeyboardBack } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import {
  READER_TTS_RATE_MIN, READER_TTS_RATE_MAX, READER_TTS_RATE_STEP,
  READER_TTS_TIMER_DEFAULT_MINUTES, READER_TTS_TIMER_MAX_MINUTES, READER_TTS_TIMER_MAX_SECONDS,
  type ReaderTtsState, type ReaderTtsTimerMode,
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
import { ReaderIslandC1PlaybackStrip } from './ReaderIslandRefinedControls';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderTtsWaveformSample } from './ReaderTtsWaveformModel';
import { ReaderTtsConfigOverlay, type ReaderTtsPanelField } from './ReaderTtsConfigOverlay';

let nextTtsPanelId = 0;
type TimerPreset = number | 'chapterEnd';
type TtsPanelToggle = 'follow' | 'interrupt' | 'background' | 'awake';

/** The panel hosts one playback strip and one editor. The reader remains the intent owner. */
@Component
export struct ReaderControlTtsContent {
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
  @Prop sourceHandoffPending: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  onMorphActorRetired: (generation: number, actorId: string) => void = (_generation: number, _actorId: string): void => {};
  onMorphActorVisible: (kind: ReaderSessionMorphSourceKind) => void =
    (_kind: ReaderSessionMorphSourceKind): void => {};
  @Prop moreSheetMode: boolean = false;
  @Prop fontScale: number = 1;
  @Prop chapterTitle: string = '';
  onOpenMore: () => void = (): void => {};
  @Prop @Watch('updateActor') motionProgress: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop expandedLayout: boolean = false;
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
  @Prop @Watch('stateChanged') state: ReaderTtsState;
  @Prop @Watch('publishMinimum') timerMode: ReaderTtsTimerMode = 'duration';
  @Prop @Watch('publishMinimum') timerMinutes: number = READER_TTS_TIMER_DEFAULT_MINUTES;
  @Prop @Watch('publishMinimum') timerSeconds: number = 0;
  @Prop followHighlight: boolean = true;
  @Prop pauseOnInterruption: boolean = true;
  @Prop @Watch('publishMinimum') allowMixing: boolean = false;
  @Prop backgroundPlayback: boolean = true;
  @Prop keepScreenOn: boolean = false;
  @Prop @Watch('publishMinimum') failurePolicy: 'skip' | 'stop' = 'stop';
  @Prop @Watch('publishMinimum') engine: string = 'system';
  @Prop @Watch('publishMinimum') httpEngines: ReaderHttpTtsConfig[] = [];
  @Prop configurationRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Prop configurationLoading: boolean = false;
  @Prop configurationLoadFailed: boolean = false;
  @Prop @Watch('publishMinimum') voiceOptions: ReaderTtsVoiceOption[] = [];
  @Prop @Watch('publishMinimum') language: string = 'zh-CN';
  @Prop @Watch('publishMinimum') person: number = 0;
  @Prop @Watch('closeEditor') dismissTemporaryRevision: number = 0;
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
  @Prop fullViewportHeight: number = 666;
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
    const facts = readerControlTtsMinimumFacts(this.state, this.timerMode, this.timerMinutes, this.timerSeconds, this.ratePreview);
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
    if (this.field === 'voice' || this.field === 'language') this.onAuditionStop();
    this.field = field;
  }

  private closeEditor(): void {
    if (this.field === '') return;
    const origin = this.editorOrigin;
    this.field = '';
    this.editorOrigin = '';
    this.busy = false;
    this.onAuditionStop();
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
    return this.state.status === 'playing' || this.state.status === 'preparing' || this.state.status === 'resuming' ||
      this.state.status === 'paused' || this.state.status === 'interrupted';
  }

  private transportAvailable(action: 'previous' | 'toggle' | 'stop' | 'next'): boolean {
    if (action === 'toggle') return this.state.status !== 'probing' && this.state.status !== 'stopping';
    if (action === 'stop') return this.active();
    return this.active() && this.state.sliceIndex !== undefined &&
      (action === 'previous' ? this.state.sliceIndex > 0 : this.state.totalSlices > 0);
  }

  private transport(action: 'previous' | 'toggle' | 'stop' | 'next'): void {
    if (!this.canControl() || !this.transportAvailable(action)) return;
    if (action === 'toggle') { this.updateActor(); this.onToggle(); }
    else if (action === 'stop') this.onStop();
    else if (action === 'previous') this.onPrevious();
    else this.onNext();
  }

  private sliderCommit(mode: SliderChangeMode): boolean {
    return mode === SliderChangeMode.End || mode === SliderChangeMode.Click;
  }

  private changeRate(rate: number, mode: SliderChangeMode): void {
    if (!this.canControl()) return;
    this.ratePreview = rate;
    if (!this.sliderCommit(mode)) return;
    const intent = ++this.rateIntent;
    this.onRateChange(rate, (): void => { if (intent === this.rateIntent) this.ratePreview = -1; });
  }

  private stateChanged(): void {
    if (this.ratePreview === this.state.rate) this.ratePreview = -1;
    this.publishMinimum();
  }

  private timerPreset(preset: TimerPreset): void {
    if (!this.canControl()) return;
    if (preset === 'chapterEnd') this.onTimerChange(0, 0, 'chapterEnd');
    else this.onTimerChange(preset, 0, preset === 0 ? 'off' : 'duration');
  }

  private stepTimer(minutes: boolean, direction: number): void {
    if (!this.canControl()) return;
    const nextMinutes = Math.max(0, Math.min(READER_TTS_TIMER_MAX_MINUTES, this.timerMinutes + (minutes ? direction * 5 : 0)));
    const nextSeconds = Math.max(0, Math.min(READER_TTS_TIMER_MAX_SECONDS, this.timerSeconds + (minutes ? 0 : direction)));
    this.onTimerChange(nextMinutes, nextSeconds, nextMinutes + nextSeconds === 0 ? 'off' : 'duration');
  }

  private changeToggle(kind: TtsPanelToggle, value: boolean): void {
    if (!this.canControl()) return;
    if (kind === 'follow') this.onFollowHighlightChange(value);
    else if (kind === 'interrupt') this.onPauseOnInterruptionChange(value);
    else if (kind === 'background') this.onBackgroundPlaybackChange(value);
    else this.onKeepScreenOnChange(value);
  }

  private visualState(): ReaderTtsState {
    return this.sourceOnly === 'none' ? this.state : this.sourceMinimum?.data.ttsFacts?.readViewState() ?? this.state;
  }

  @Builder
  private playback() {
    ReaderIslandC1PlaybackStrip({
      scheme: this.appScheme, mode: 'tts', chapterTitle: this.chapterTitle,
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
      toggleAccessibleLabel: this.state.status === 'playing' ? '暂停' : this.active() ? '继续' : '播放',
      waveformActive: this.waveformActive && !this.sourceDetached,
      waveformFrozen: this.sourceOnly !== 'none', frozenWaveformSample: this.frozenWaveformSample,
      onPrevious: (): void => this.transport('previous'), onToggle: (): void => this.transport('toggle'),
      onStop: (): void => this.transport('stop'), onNext: (): void => this.transport('next'),
    });
  }

  @Builder
  private seekAndRate() {
    if (this.showFull() && this.state.totalSlices > 1) {
      Text('朗读进度位置 · ' + String((this.state.sliceIndex ?? 0) + 1) + ' / ' + String(this.state.totalSlices))
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
      Slider({ value: this.state.sliceIndex ?? 0, min: 0, max: this.state.totalSlices - 1, step: 1 })
        .id('reader-control-tts-seek-slider').accessibilityText('跳转朗读段落')
        .onChange((value: number, mode: SliderChangeMode): void => {
          if (this.canControl() && this.sliderCommit(mode)) this.onSeek(Math.round(value));
        });
    }
    Row() {
      Text('朗读语速').fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).layoutWeight(1);
      Text((this.ratePreview < 0 ? this.state.rate : this.ratePreview).toFixed(2) + '×')
        .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme));
    }.width('100%');
    Slider({ value: this.ratePreview < 0 ? this.state.rate : this.ratePreview, min: READER_TTS_RATE_MIN,
      max: READER_TTS_RATE_MAX, step: READER_TTS_RATE_STEP })
      .id('reader-control-tts-rate-slider').accessibilityText('朗读语速').onChange((rate: number, mode: SliderChangeMode): void =>
        this.changeRate(rate, mode));
  }

  @Builder
  private timer() {
    Text('定时停止 · ' + readerControlTtsTimerCaption(this.timerMode, this.timerMinutes, this.timerSeconds))
      .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
    Scroll() {
      Row({ space: 4 }) {
        ForEach([0, 15, 30, 45, 60] as number[], (minutes: number): void => {
          Button(minutes === 0 ? '关闭' : String(minutes) + ' 分钟')
            .height(40).accessibilitySelected(minutes === 0 ? this.timerMode === 'off' :
              this.timerMode === 'duration' && this.timerMinutes === minutes && this.timerSeconds === 0)
            .onClick((): void => this.timerPreset(minutes));
        }, (minutes: number): string => String(minutes));
        Button('本章结束').height(40).accessibilitySelected(this.timerMode === 'chapterEnd')
          .onClick((): void => this.timerPreset('chapterEnd'));
      }
    }.width('100%').scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off);
    if (this.showFull()) {
      Row({ space: 4 }) {
        Button('−').accessibilityText('减少五分钟').onClick((): void => this.stepTimer(true, -1));
        Text(String(this.timerMinutes) + ' 分').fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
        Button('+').accessibilityText('增加五分钟').onClick((): void => this.stepTimer(true, 1));
        Button('−').accessibilityText('减少一秒').onClick((): void => this.stepTimer(false, -1));
        Text(String(this.timerSeconds) + ' 秒').fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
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
    if (!this.engine.startsWith('http-tts:')) {
      this.fieldButton('voice', '音色选项');
      this.fieldButton('language', '朗读语言');
    }
    this.fieldButton('session', '音频会话');
    this.fieldButton('failure', '不可用处理');
    this.toggleRow('follow', '跟随高亮', this.followHighlight);
    this.toggleRow('interrupt', '来电自动暂停', this.pauseOnInterruption);
    this.toggleRow('background', '后台继续朗读', this.backgroundPlayback);
    this.toggleRow('awake', '朗读时屏幕常亮', this.keepScreenOn);
  }

  @Builder
  private config() {
    ReaderTtsConfigOverlay({ focusPrefix: this.focusPrefix, field: this.field, engines: this.httpEngines,
      selectedEngine: this.engine, voices: this.voiceOptions, language: this.language, person: this.person,
      allowMixing: this.allowMixing, failurePolicy: this.failurePolicy, loading: this.configurationLoading,
      loadFailed: this.configurationLoadFailed, recovery: this.configurationRecovery,
      isCurrent: (): boolean => this.canEdit(),
      onBusyChange: (busy: boolean): void => { this.busy = busy; },
      onClose: (): void => this.closeEditor(), onOpenManager: (): void => this.setEditor('manage'),
      onVoice: (language: string, person: number): void => this.onVoiceChange(language, person),
      onAudition: (language: string, person: number): Promise<void> => this.onVoiceAudition(language, person),
      onAuditionStop: (): void => this.onAuditionStop(), onMixing: (enabled: boolean): void => this.onAllowMixingChange(enabled),
      onFailurePolicy: (policy: 'skip' | 'stop'): void => this.onFailurePolicyChange(policy),
      onEngine: (engine: string): Promise<void> => this.onEngineChange(engine),
      onPut: (draft: ReaderTtsConfigurationDraft): Promise<void> => this.onHttpEnginePut(draft),
      onDelete: (id: number): Promise<void> => this.onHttpEngineDelete(id),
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
            if (this.state.errorMessage !== undefined) {
              Text(this.state.errorMessage).fontColor(readerAppColor('TOK_DANGER', this.appScheme));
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
