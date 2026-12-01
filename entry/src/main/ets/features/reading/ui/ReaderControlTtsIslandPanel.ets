import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { TYPE_APP_ROW_DETAIL } from '../../../ui/foundation/ReaderTypography';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import {
  READER_TTS_RATE_MAX,
  READER_TTS_RATE_MIN,
  READER_TTS_RATE_STEP,
  type ReaderTtsState,
} from '../application/ReaderTtsState';
import type { ReaderTtsWaveformSample } from './ReaderTtsWaveformModel';
import {
  readerControlPlaybackSourceKind,
  type ReaderControlTransportKind,
} from './ReaderControlPlaybackGeometry';
import {
  ReaderIslandControlFrame,
  ReaderIslandSwitchRow,
} from './ReaderIslandControlStyle';
import {
  READER_ISLAND_C1_STRIP_HEIGHT,
  ReaderIslandC1PlaybackStrip,
  ReaderIslandTealSliderRow,
  ReaderIslandTimerMoreRow,
} from './ReaderIslandRefinedControls';
import { readerIslandControlPaint } from '../../../ui/foundation/ReaderIslandControlPaint';
import type { ReaderControlForm } from './ReaderControlSessionState';
import type { ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';
import {
  readerControlTtsStatusLabel,
  type ReaderTtsMinimumFacts,
} from './ReaderControlTtsMinimum';
import {
  ttsControlText,
  ttsFieldLabel,
  ttsFieldValueText,
  ttsHasActiveQueue,
  ttsIsActivelySpeaking,
  ttsStripProgress,
  ttsToggleLabel,
  ttsTransportAvailable,
} from './ReaderControlTtsFormatting';
import type {
  ReaderControlTtsField,
  ReaderControlTtsToggle,
} from './ReaderControlTtsModifiers';

@Component
export struct ReaderControlTtsConfigurationRow {
  @Prop appScheme: string = 'day';
  @Prop kind: ReaderControlTtsField | 'manage' = 'voice';
  @Prop serviceBusy: boolean = false;
  @Prop fullInputEnabled: boolean = true;
  @Prop configOpen: boolean = false;
  @Prop configFocusId: string = '';
  @Prop manageConfigured: boolean = false;
  @Prop displayedManageLabel: string | undefined = undefined;
  @Prop displayedEngineValue: string | undefined = undefined;
  @Prop displayedLanguageValue: string | undefined = undefined;
  @Prop displayedFailureValue: string | undefined = undefined;
  @Prop voiceLabel: string = '';
  @Prop systemEngineDisplay: string = '';
  @Prop httpSelected: boolean = false;
  @Prop language: string = 'zh-CN';
  @Prop allowMixing: boolean = false;
  @Prop failurePolicy: 'skip' | 'stop' = 'stop';
  onOpenConfiguration: (kind: ReaderControlTtsField | 'manage') => void =
    (_kind: ReaderControlTtsField | 'manage'): void => {};

  private ready(): boolean {
    return this.fullInputEnabled && !this.configOpen && (this.kind !== 'manage' || !this.serviceBusy);
  }

  private inkColor(): string {
    return readerAppColor(readerIslandControlPaint(this.kind !== 'manage' || !this.serviceBusy).ink, this.appScheme);
  }

  private valueText(): string {
    if (this.kind === 'manage') {
      return this.displayedManageLabel ?? (this.manageConfigured ? '已配置 · 编辑' : '立即配置');
    }
    return ttsFieldValueText(
      this.kind,
      this.displayedEngineValue,
      this.displayedLanguageValue,
      this.displayedFailureValue,
      this.voiceLabel,
      this.systemEngineDisplay,
      this.httpSelected,
      this.language,
      this.allowMixing,
      this.failurePolicy,
    );
  }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 8 }) {
        Text(this.kind === 'manage' ? '服务信息' : ttsFieldLabel(this.kind)).flexShrink(0)
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
          .fontColor(this.inkColor());
        Text(this.valueText()).layoutWeight(1)
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
          .fontColor(this.inkColor()).textAlign(TextAlign.End)
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        Image($r(this.appScheme === 'night' ? 'app.media.reader_appearance_make_chevron_theme_night' :
          'app.media.reader_appearance_make_chevron')).width(14).height(14).flexShrink(0);
      }.id('reader-control-tts-choice-' + this.kind).width('100%').alignItems(VerticalAlign.Center)
        .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }.id(`${this.configFocusId}:${this.kind}`).width('100%').constraintSize({ minHeight: 44 })
      .padding({ left: 10, right: 10, top: 5, bottom: 5 }).opacity(1)
      .attributeModifier(new ReaderIslandControlFrame(this.appScheme, this.kind !== 'manage' || !this.serviceBusy, 'normal', 8, this.ready()))
      .enabled(this.kind !== 'manage' || !this.serviceBusy)
      .accessibilityText(this.kind === 'manage' ? (this.manageConfigured ? '已配置在线 TTS，编辑服务信息' : '立即配置在线 TTS') :
        `${ttsFieldLabel(this.kind)}：${this.valueText()}，选择配置`)
      .onClick((): void => { if (this.ready()) this.onOpenConfiguration(this.kind); });
  }
}

@Component
export struct ReaderControlTtsAudioToggleRow {
  @Prop appScheme: string = 'day';
  @Prop kind: ReaderControlTtsToggle = 'followHighlight';
  @Prop value: boolean = false;
  @Prop fullInputEnabled: boolean = true;
  @Prop configOpen: boolean = false;
  onToggleChange: (kind: ReaderControlTtsToggle) => void = (_kind: ReaderControlTtsToggle): void => {};

  build() {
    ReaderIslandSwitchRow({
      scheme: this.appScheme,
      label: ttsToggleLabel(this.kind),
      accessibleLabel: `${ttsToggleLabel(this.kind)}，${this.value ? '已开启' : '已关闭'}`,
      value: this.value,
      actionReady: this.fullInputEnabled && !this.configOpen,
      onChange: (): void => this.onToggleChange(this.kind),
    });
  }
}

@Component
export struct ReaderControlTtsIslandStrip {
  @Prop appScheme: string = 'day';
  @Prop frostedInner: boolean = false;
  @Prop chapterTitle: string = '';
  @Prop state: ReaderTtsState;
  @Prop displayedFacts: ReaderTtsMinimumFacts | undefined = undefined;
  @Prop serviceBusy: boolean = false;
  @Prop serviceTab: string = '';
  @Prop engine: string = 'system';
  @Prop reduceMotion: boolean = false;
  @Prop actionEnabled: boolean = true;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop waveformActive: boolean = false;
  @Prop frozenWaveformSample: ReaderTtsWaveformSample | undefined = undefined;
  onPreviousAction: () => void = (): void => {};
  onToggleAction: () => void = (): void => {};
  onStopAction: () => void = (): void => {};
  onNextAction: () => void = (): void => {};

  private viewState(): ReaderTtsState { return this.displayedFacts?.readViewState() ?? this.state; }
  private activelySpeaking(): boolean { return ttsIsActivelySpeaking(this.viewState()); }
  private hasQueue(): boolean { return ttsHasActiveQueue(this.state); }
  private available(kind: ReaderControlTransportKind): boolean {
    const httpSelected = this.engine.startsWith('http-tts:');
    const onlinePage = this.serviceTab === '' ? httpSelected : this.serviceTab === 'online';
    return ttsTransportAvailable(kind, this.state, this.serviceBusy, onlinePage, httpSelected, this.hasQueue());
  }
  private controlLabel(kind: ReaderControlTransportKind): string {
    return ttsControlText(kind, this.viewState(), this.activelySpeaking());
  }

  build() {
    ReaderIslandC1PlaybackStrip({
      scheme: this.appScheme,
      frosted: this.frostedInner,
      mode: 'tts',
      chapterTitle: this.chapterTitle.length > 0 ? this.chapterTitle : '语音朗读',
      statusLabel: this.displayedFacts?.status ?? readerControlTtsStatusLabel(this.state),
      playing: this.activelySpeaking(),
      idle: !this.hasQueue(),
      progressPercent: ttsStripProgress(this.viewState()),
      reduceMotion: this.reduceMotion,
      actionEnabled: this.sourceOnly === 'none' && this.actionEnabled,
      previousAvailable: this.available('previous'),
      toggleAvailable: this.available('toggle'),
      stopAvailable: this.available('stop'),
      nextAvailable: this.available('next'),
      previousId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-previous' : '',
      toggleId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-toggle' : '',
      stopId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-stop' : '',
      nextId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-next' : '',
      previousAccessibleLabel: this.controlLabel('previous'),
      toggleAccessibleLabel: this.controlLabel('toggle'),
      stopAccessibleLabel: this.controlLabel('stop'),
      nextAccessibleLabel: this.controlLabel('next'),
      waveformActive: this.waveformActive,
      waveformFrozen: this.sourceOnly !== 'none',
      frozenWaveformSample: this.frozenWaveformSample,
      onPrevious: (): void => { if (this.sourceOnly === 'none' && this.actionEnabled && this.available('previous')) this.onPreviousAction(); },
      onToggle: (): void => { if (this.sourceOnly === 'none' && this.actionEnabled && this.available('toggle')) this.onToggleAction(); },
      onStop: (): void => { if (this.sourceOnly === 'none' && this.actionEnabled && this.available('stop')) this.onStopAction(); },
      onNext: (): void => { if (this.sourceOnly === 'none' && this.actionEnabled && this.available('next')) this.onNextAction(); },
    });
  }
}

@Component
export struct ReaderControlTtsIslandPanel {
  @Prop appScheme: string = 'day';
  @Prop frostedInner: boolean = false;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop fontScale: number = 1;
  @Prop chapterTitle: string = '';
  @Prop state: ReaderTtsState;
  @Prop displayedFacts: ReaderTtsMinimumFacts | undefined = undefined;
  @Prop serviceBusy: boolean = false;
  @Prop serviceTab: string = '';
  @Prop engine: string = 'system';
  @Prop reduceMotion: boolean = false;
  @Prop currentInputEnabled: boolean = true;
  @Prop sharedInputEnabled: boolean = true;
  @Prop configOpen: boolean = false;
  @Prop sourceDetached: boolean = false;
  @Prop sourceHandoffPending: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  @Prop form: ReaderControlForm = 'quick';
  @Prop actorId: string = '';
  @Prop effectiveRate: number = 1;
  @Prop timerCaption: string = '';
  @Prop waveformActive: boolean = false;
  @Prop frozenWaveformSample: ReaderTtsWaveformSample | undefined = undefined;
  scroller: Scroller = new Scroller();
  onMeasureActor: (area: Area) => void = (_area: Area): void => {};
  onActorVisible: (visible: boolean, ratio: number) => void = (_visible: boolean, _ratio: number): void => {};
  onMorphActorRetired: (generation: number, actorId: string) => void =
    (_generation: number, _actorId: string): void => {};
  onMorphActorVisible: (kind: ReaderSessionMorphSourceKind) => void =
    (_kind: ReaderSessionMorphSourceKind): void => {};
  onDidScroll: () => void = (): void => {};
  onPreviousAction: () => void = (): void => {};
  onToggleAction: () => void = (): void => {};
  onStopAction: () => void = (): void => {};
  onNextAction: () => void = (): void => {};
  onRateSlider: (value: number, mode: SliderChangeMode) => void =
    (_value: number, _mode: SliderChangeMode): void => {};
  onCycleTimer: () => void = (): void => {};
  onOpenMore: () => void = (): void => {};

  private displayErrorText(): string {
    return (this.displayedFacts?.readViewState() ?? this.state).errorMessage ?? '';
  }

  private shouldScroll(): boolean {
    return this.availableHeight < 188 || this.fontScale >= 1.3 || this.displayErrorText().length > 0;
  }

  @Builder
  private islandRows() {
    Column({ space: 6 }) {
      if (!this.sourceDetached) {
        Stack() {
          ReaderControlTtsIslandStrip({
            appScheme: this.appScheme,
            frostedInner: this.frostedInner,
            chapterTitle: this.chapterTitle,
            state: this.state,
            displayedFacts: this.displayedFacts,
            serviceBusy: this.serviceBusy,
            serviceTab: this.serviceTab,
            engine: this.engine,
            reduceMotion: this.reduceMotion,
            actionEnabled: this.currentInputEnabled,
            sourceOnly: 'none',
            waveformActive: this.waveformActive && this.currentInputEnabled && !this.sourceDetached && !this.configOpen,
            frozenWaveformSample: this.frozenWaveformSample,
            onPreviousAction: (): void => this.onPreviousAction(),
            onToggleAction: (): void => this.onToggleAction(),
            onStopAction: (): void => this.onStopAction(),
            onNextAction: (): void => this.onNextAction(),
          });
        }
          .id(this.actorId).width(this.availableWidth).height(READER_ISLAND_C1_STRIP_HEIGHT)
          .onDisAppear((): void => {
            if (this.sourceDetached && this.sourceTransferGeneration > 0) {
              this.onMorphActorRetired(this.sourceTransferGeneration, this.actorId);
            }
          })
          .onAreaChange((_old: Area, area: Area): void => this.onMeasureActor(area))
          .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => this.onActorVisible(visible, ratio));
      } else if (this.sourceHandoffPending) {
        Blank().width(this.availableWidth).height(READER_ISLAND_C1_STRIP_HEIGHT)
          .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => {
            if (visible && ratio > 0) this.onMorphActorVisible(readerControlPlaybackSourceKind('tts', this.form));
          });
      } else {
        Blank().height(READER_ISLAND_C1_STRIP_HEIGHT);
      }
      if (this.displayErrorText().length > 0) {
        Text(this.displayErrorText())
          .width('100%')
          .padding(10)
          .fontFamily(MESSAGE_BODY.fontFamily)
          .fontWeight(MESSAGE_BODY.fontWeight)
          .fontSize(MESSAGE_BODY.fontSizeFp)
          .fontColor(readerAppColor('TOK_DANGER', this.appScheme))
          .attributeModifier(new ReaderPanelFrame('reader-island-card', this.appScheme, false, undefined, undefined, this.frostedInner));
      }
      ReaderIslandTealSliderRow({
        scheme: this.appScheme,
        frosted: this.frostedInner,
        label: '朗读语速',
        readout: this.effectiveRate.toFixed(2) + '×',
        readoutWidth: 48,
        value: this.effectiveRate,
        min: READER_TTS_RATE_MIN,
        max: READER_TTS_RATE_MAX,
        step: READER_TTS_RATE_STEP,
        enabledInput: this.sharedInputEnabled,
        sliderId: 'reader-control-tts-rate-slider',
        accessibleLabel: '朗读语速',
        onSliderChange: (value: number, mode: SliderChangeMode): void => this.onRateSlider(value, mode),
      });
      ReaderIslandTimerMoreRow({
        scheme: this.appScheme,
        frosted: this.frostedInner,
        timerText: `定时：${this.timerCaption}`,
        moreText: '更多',
        enabledInput: this.currentInputEnabled,
        reduceMotion: this.reduceMotion,
        timerButtonId: 'reader-control-tts-timer-cycle',
        moreButtonId: 'reader-control-tts-more',
        onCycleTimer: (): void => this.onCycleTimer(),
        onOpenMore: (): void => { if (this.currentInputEnabled) this.onOpenMore(); },
      });
    }.width('100%');
  }

  build() {
    Column() {
      if (this.shouldScroll()) {
        Scroll(this.scroller) {
          this.islandRows();
        }.width('100%').height('100%').scrollBar(BarState.Off).edgeEffect(EdgeEffect.None)
          .onDidScroll((): void => this.onDidScroll());
      } else {
        Column() {
          this.islandRows();
        }.width('100%').height('100%').justifyContent(FlexAlign.Start);
      }
    }
      .width('100%')
      .height('100%')
      .hitTestBehavior(!this.configOpen && this.currentInputEnabled ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(!this.configOpen ? 'auto' : 'no-hide-descendants');
  }
}
