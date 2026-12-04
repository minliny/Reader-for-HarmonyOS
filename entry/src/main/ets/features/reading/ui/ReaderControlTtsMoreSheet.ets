import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { ReaderPaperMaterial } from '../../../ui/foundation/ReaderPaperMaterial';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  READER_TTS_RATE_MAX,
  READER_TTS_RATE_MIN,
  READER_TTS_RATE_STEP,
  READER_TTS_TIMER_DEFAULT_MINUTES,
  type ReaderTtsState,
  type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import { readerTtsLanguageLabel } from '../presentation/ReaderTtsConfigOptions';
import {
  readerControlTtsEngineLabel,
  readerControlTtsTimerCaption,
  readerControlTtsTwoDigits,
  readerControlTtsVoiceLabel,
  type ReaderTtsMinimumFacts,
} from './ReaderControlTtsMinimum';
import { ReaderIslandCapsuleStepper } from './ReaderIslandRefinedControls';
import {
  ttsTimerPresetIsSelected,
  ttsTimerStepAvailable,
} from './ReaderControlTtsFormatting';
import {
  ReaderControlTtsAudioToggleRow,
  ReaderControlTtsConfigurationRow,
} from './ReaderControlTtsIslandPanel';
import type {
  ReaderControlTtsField,
  ReaderControlTtsToggle,
} from './ReaderControlTtsModifiers';

@Component
export struct ReaderControlTtsMoreSheet {
  @Prop appScheme: string = 'day';
  @Prop state: ReaderTtsState;
  @Prop displayedFacts: ReaderTtsMinimumFacts | undefined = undefined;
  @Prop effectiveRate: number = 1;
  @Prop timerMode: ReaderTtsTimerMode = 'duration';
  @Prop timerMinutes: number = READER_TTS_TIMER_DEFAULT_MINUTES;
  @Prop timerSeconds: number = 0;
  @Prop currentInputEnabled: boolean = true;
  @Prop fullInputEnabled: boolean = true;
  @Prop configOpen: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop serviceBusy: boolean = false;
  @Prop serviceTab: string = '';
  @Prop engine: string = 'system';
  @Prop httpEngines: ReaderHttpTtsConfig[] = [];
  @Prop voiceOptions: ReaderTtsVoiceOption[] = [];
  @Prop language: string = 'zh-CN';
  @Prop person: number = 0;
  @Prop allowMixing: boolean = false;
  @Prop followHighlight: boolean = true;
  @Prop pauseOnInterruption: boolean = true;
  @Prop backgroundPlayback: boolean = true;
  @Prop keepScreenOn: boolean = false;
  @Prop failurePolicy: 'skip' | 'stop' = 'stop';
  @Prop moreAuditionVoiceKey: string = '';
  @Prop configFocusId: string = '';
  onSeekSlider: (value: number, mode: SliderChangeMode) => void =
    (_value: number, _mode: SliderChangeMode): void => {};
  onRateSlider: (value: number, mode: SliderChangeMode) => void =
    (_value: number, _mode: SliderChangeMode): void => {};
  onCommitRatePreset: (preset: number) => void = (_preset: number): void => {};
  onChooseTimerPreset: (value: number | 'chapterEnd') => void = (_value: number | 'chapterEnd'): void => {};
  onStepTimer: (minutes: boolean, delta: number) => void = (_minutes: boolean, _delta: number): void => {};
  onSelectMoreEngine: (engineId: string) => void = (_engineId: string): void => {};
  onVoiceChange: (language: string, person: number) => void = (_language: string, _person: number): void => {};
  onToggleMoreVoiceAudition: (voice: ReaderTtsVoiceOption) => void = (_voice: ReaderTtsVoiceOption): void => {};
  onOpenConfiguration: (kind: ReaderControlTtsField | 'manage') => void =
    (_kind: ReaderControlTtsField | 'manage'): void => {};
  onToggleChange: (kind: ReaderControlTtsToggle) => void = (_kind: ReaderControlTtsToggle): void => {};

  private viewState(): ReaderTtsState { return this.displayedFacts?.readViewState() ?? this.state; }
  private displayError(): string { return this.viewState().errorMessage ?? ''; }
  private httpSelected(): boolean { return this.engine.startsWith('http-tts:'); }
  private onlineServicePage(): boolean { return this.serviceTab === '' ? this.httpSelected() : this.serviceTab === 'online'; }
  private onlineEngineId(): string { return this.httpSelected() ? this.engine : this.httpEngines.length > 0 ? `http-tts:${this.httpEngines[0].id}` : ''; }
  private currentEngineLabel(): string { return readerControlTtsEngineLabel(this.engine, this.httpEngines); }
  private voiceLabel(): string {
    return this.displayedFacts?.voice ?? readerControlTtsVoiceLabel(this.engine, this.onlineServicePage(), this.voiceOptions, this.language, this.person);
  }
  private systemEngineDisplay(): string { return this.httpSelected() ? this.currentEngineLabel() : '系统默认'; }
  private manageConfigured(): boolean {
    const border = this.displayedFacts?.manageBorderWidth;
    return border === undefined ? this.httpEngines.length > 0 : border > 0;
  }
  private timerCaption(): string {
    return this.displayedFacts?.timerCaption ?? readerControlTtsTimerCaption(this.timerMode, this.timerMinutes, this.timerSeconds);
  }
  private displayedTimerDigits(minutes: boolean): string {
    if (this.displayedFacts === undefined) return readerControlTtsTwoDigits(minutes ? this.timerMinutes : this.timerSeconds);
    return minutes ? this.displayedFacts.minutes : this.displayedFacts.seconds;
  }
  private timerPresetSelected(value: number | 'chapterEnd'): boolean {
    return ttsTimerPresetIsSelected(value, this.displayedFacts?.viewTimerMode ?? this.timerMode,
      this.displayedFacts?.viewTimerMinutes ?? this.timerMinutes, this.displayedFacts?.viewTimerSeconds ?? this.timerSeconds);
  }
  private timerStepAvailable(minutes: boolean, delta: number): boolean {
    return ttsTimerStepAvailable(minutes, delta, this.timerMode, this.timerMinutes, this.timerSeconds);
  }

  @Builder
  private timerPresetButton(label: string, value: number | 'chapterEnd') {
    Button(label, { stateEffect: true })
      .layoutWeight(1)
      .height(32)
      .borderRadius(10)
      .backgroundColor(readerAppColor(this.timerPresetSelected(value) ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
      .border({
        width: TOK_BORDER_W,
        color: readerAppColor(this.timerPresetSelected(value) ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appScheme),
      })
      .fontSize(12)
      .fontWeight(this.timerPresetSelected(value) ? FontWeight.Medium : FontWeight.Regular)
      .fontColor(readerAppColor(this.timerPresetSelected(value) ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
      .enabled(true)
      .onClick((): void => { if (this.currentInputEnabled) this.onChooseTimerPreset(value); });
  }

  @Builder
  private configurationRow(kind: ReaderControlTtsField | 'manage') {
    ReaderControlTtsConfigurationRow({
      appScheme: this.appScheme, kind: kind, serviceBusy: this.serviceBusy, fullInputEnabled: this.fullInputEnabled,
      configOpen: this.configOpen, configFocusId: this.configFocusId, manageConfigured: this.manageConfigured(),
      displayedManageLabel: this.displayedFacts?.manageLabel, displayedEngineValue: this.displayedFacts?.engineValue,
      displayedLanguageValue: this.displayedFacts?.languageValue, displayedFailureValue: this.displayedFacts?.failureValue,
      voiceLabel: this.voiceLabel(), systemEngineDisplay: this.systemEngineDisplay(), httpSelected: this.httpSelected(),
      language: this.language, allowMixing: this.allowMixing, failurePolicy: this.failurePolicy,
      onOpenConfiguration: (target: ReaderControlTtsField | 'manage'): void => this.onOpenConfiguration(target),
    });
  }

  @Builder
  private toggleRow(kind: ReaderControlTtsToggle, value: boolean) {
    ReaderControlTtsAudioToggleRow({
      appScheme: this.appScheme, kind: kind, value: value, fullInputEnabled: this.fullInputEnabled,
      configOpen: this.configOpen, onToggleChange: (target: ReaderControlTtsToggle): void => this.onToggleChange(target),
    });
  }

  build() {
    Column({ space: 12 }) {
      if (this.displayError().length > 0) {
        Text(this.displayError())
          .width('100%').padding(12).borderRadius(12)
          .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_DANGER', this.appScheme) })
          .fontFamily(MESSAGE_BODY.fontFamily).fontWeight(MESSAGE_BODY.fontWeight)
          .fontSize(MESSAGE_BODY.fontSizeFp).fontColor(readerAppColor('TOK_DANGER', this.appScheme));
      }

      if (this.viewState().totalSlices > 1) {
        Column({ space: 6 }) {
          Row() {
            Text('朗读进度位置').fontSize(14).fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).lineHeight('20fp').layoutWeight(1);
            Text(`${(this.viewState().sliceIndex ?? 0) + 1} / ${this.viewState().totalSlices}`)
              .fontSize(12).fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
              .fontFeature('"tnum" 1').lineHeight('18fp');
          }.width('100%');
          Slider({ value: this.viewState().sliceIndex ?? 0, min: 0, max: this.viewState().totalSlices - 1, step: 1 })
            .id('reader-control-tts-seek-slider').attributeModifier(new ReaderPaperMaterial())
            .width('100%').height(34).responseRegion(readerUnionTouchRegion('100%', 34))
            .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.appScheme))
            .enabled(true).accessibilityText('跳转朗读句子')
            .onChange((value: number, mode: SliderChangeMode): void => this.onSeekSlider(value, mode));
        }
        .width('100%').padding(14).borderRadius(14)
        .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });
      }

      Column({ space: 8 }) {
        Row() {
          Text('朗读语速').fontSize(14).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).lineHeight('20fp').layoutWeight(1);
          Text(this.effectiveRate.toFixed(2) + '×').fontSize(14).fontWeight(FontWeight.Bold)
            .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme)).fontFeature('"tnum" 1').lineHeight('20fp');
        }.width('100%');
        Slider({ value: this.effectiveRate, min: READER_TTS_RATE_MIN, max: READER_TTS_RATE_MAX, step: READER_TTS_RATE_STEP })
          .attributeModifier(new ReaderPaperMaterial()).width('100%').height(34)
          .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.appScheme))
          .enabled(true).accessibilityText('朗读语速')
          .onChange((value: number, mode: SliderChangeMode): void => this.onRateSlider(value, mode));
        Row({ space: 6 }) {
          ForEach([0.8, 1.0, 1.25, 1.5, 2.0], (preset: number): void => {
            Button(`${preset.toFixed(preset === 1.25 ? 2 : 1)}×`, { stateEffect: true })
              .layoutWeight(1).height(32).borderRadius(10)
              .backgroundColor(readerAppColor(Math.abs(this.effectiveRate - preset) < 0.03 ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
              .border({
                width: TOK_BORDER_W,
                color: readerAppColor(Math.abs(this.effectiveRate - preset) < 0.03 ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appScheme),
              })
              .fontSize(12).fontWeight(Math.abs(this.effectiveRate - preset) < 0.03 ? FontWeight.Medium : FontWeight.Regular)
              .fontColor(readerAppColor(Math.abs(this.effectiveRate - preset) < 0.03 ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
              .enabled(true).onClick((): void => this.onCommitRatePreset(preset));
          }, (preset: number): string => preset.toString());
        }.width('100%');
      }
      .width('100%').padding(14).borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });

      Column({ space: 10 }) {
        Row() {
          Text('定时停止').fontSize(14).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).lineHeight('20fp').layoutWeight(1);
          Text(this.timerCaption()).fontSize(13).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme)).fontFeature('"tnum" 1').lineHeight('18fp');
        }.width('100%');
        Row({ space: 6 }) {
          this.timerPresetButton('关闭', 0);
          this.timerPresetButton('15分钟', 15);
          this.timerPresetButton('30分钟', 30);
          this.timerPresetButton('章末', 'chapterEnd');
        }.width('100%');
        Row() {
          Text('定时分钟').fontSize(13).fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).lineHeight('18fp').layoutWeight(1);
          ReaderIslandCapsuleStepper({
            scheme: this.appScheme, valueLabel: `${this.displayedTimerDigits(true)}分`, minusLabel: '−', plusLabel: '+',
            minusAvailable: this.timerStepAvailable(true, -1), plusAvailable: this.timerStepAvailable(true, 1),
            enabledInput: this.currentInputEnabled && !this.configOpen, reduceMotion: this.reduceMotion,
            minusId: 'reader-tts-more-min-minus', valueId: 'reader-tts-more-min-value', plusId: 'reader-tts-more-min-plus',
            minusAccessibleLabel: '减少朗读定时分钟', plusAccessibleLabel: '增加朗读定时分钟',
            onMinus: (): void => this.onStepTimer(true, -1), onPlus: (): void => this.onStepTimer(true, 1),
          });
        }.width('100%').alignItems(VerticalAlign.Center);
        Row() {
          Text('定时秒数').fontSize(13).fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).lineHeight('18fp').layoutWeight(1);
          ReaderIslandCapsuleStepper({
            scheme: this.appScheme, valueLabel: `${this.displayedTimerDigits(false)}秒`, minusLabel: '−', plusLabel: '+',
            minusAvailable: this.timerStepAvailable(false, -1), plusAvailable: this.timerStepAvailable(false, 1),
            enabledInput: this.currentInputEnabled && !this.configOpen, reduceMotion: this.reduceMotion,
            minusId: 'reader-tts-more-sec-minus', valueId: 'reader-tts-more-sec-value', plusId: 'reader-tts-more-sec-plus',
            minusAccessibleLabel: '减少朗读定时秒钟', plusAccessibleLabel: '增加朗读定时秒钟',
            onMinus: (): void => this.onStepTimer(false, -1), onPlus: (): void => this.onStepTimer(false, 1),
          });
        }.width('100%').alignItems(VerticalAlign.Center);
      }
      .width('100%').padding(14).borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });

      Column({ space: 10 }) {
        Row() {
          Text('语音引擎与音色').fontSize(14).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).lineHeight('20fp').layoutWeight(1);
          Text(this.currentEngineLabel()).fontSize(12).fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
            .lineHeight('18fp').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }.width('100%');
        Row({ space: 6 }) {
          Button('系统内置语音', { stateEffect: true })
            .layoutWeight(1).height(34).borderRadius(10)
            .backgroundColor(readerAppColor(!this.httpSelected() ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
            .border({
              width: TOK_BORDER_W,
              color: readerAppColor(!this.httpSelected() ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appScheme),
            })
            .fontSize(12).fontWeight(!this.httpSelected() ? FontWeight.Medium : FontWeight.Regular)
            .fontColor(readerAppColor(!this.httpSelected() ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
            .enabled(!this.serviceBusy).onClick((): void => this.onSelectMoreEngine('system'));
          if (this.httpEngines.length > 0) {
            Button('在线语音服务', { stateEffect: true })
              .layoutWeight(1).height(34).borderRadius(10)
              .backgroundColor(readerAppColor(this.httpSelected() ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
              .border({
                width: TOK_BORDER_W,
                color: readerAppColor(this.httpSelected() ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appScheme),
              })
              .fontSize(12).fontWeight(this.httpSelected() ? FontWeight.Medium : FontWeight.Regular)
              .fontColor(readerAppColor(this.httpSelected() ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
              .enabled(!this.serviceBusy).onClick((): void => this.onSelectMoreEngine(this.onlineEngineId()));
          }
        }.width('100%');
        if (!this.httpSelected() && this.voiceOptions.length > 0) {
          Column({ space: 6 }) {
            ForEach(this.voiceOptions, (voice: ReaderTtsVoiceOption): void => {
              Row({ space: 8 }) {
                Column({ space: 2 }) {
                  Text(voice.label).fontSize(13)
                    .fontWeight(voice.language === this.language && voice.person === this.person ? FontWeight.Medium : FontWeight.Regular)
                    .fontColor(readerAppColor(voice.language === this.language && voice.person === this.person ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
                    .lineHeight('18fp').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                  Text(readerTtsLanguageLabel(voice.language)).fontSize(11)
                    .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).lineHeight('15fp').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                }.layoutWeight(1).alignItems(HorizontalAlign.Start)
                  .onClick((): void => { if (this.currentInputEnabled) this.onVoiceChange(voice.language, voice.person); });
                Button(this.moreAuditionVoiceKey === `${voice.language}:${voice.person}` ? '停止' : '试听', { stateEffect: true })
                  .height(28).padding({ left: 10, right: 10 }).borderRadius(14)
                  .backgroundColor(readerAppColor('TOK_READ_CIRCLE', this.appScheme)).fontSize(11).fontWeight(FontWeight.Medium)
                  .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme)).enabled(true)
                  .onClick((): void => this.onToggleMoreVoiceAudition(voice));
              }
              .width('100%').padding({ left: 10, right: 10, top: 8, bottom: 8 }).borderRadius(10)
              .backgroundColor(readerAppColor(voice.language === this.language && voice.person === this.person ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
              .border({
                width: TOK_BORDER_W,
                color: readerAppColor(voice.language === this.language && voice.person === this.person ? 'TOK_READ_PRIMARY' : 'TOK_LINE', this.appScheme),
              });
            }, (voice: ReaderTtsVoiceOption): string => `${voice.language}:${voice.person}`);
          }.width('100%');
        }
        if (this.httpSelected()) this.configurationRow('manage');
        this.configurationRow('language');
        this.configurationRow('session');
        this.configurationRow('failure');
      }
      .width('100%').padding(14).borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });

      Column({ space: 8 }) {
        this.toggleRow('followHighlight', this.followHighlight);
        Divider().color(readerAppColor('TOK_LINE', this.appScheme)).strokeWidth(TOK_BORDER_W);
        this.toggleRow('pauseOnInterruption', this.pauseOnInterruption);
        Divider().color(readerAppColor('TOK_LINE', this.appScheme)).strokeWidth(TOK_BORDER_W);
        this.toggleRow('allowMixing', this.allowMixing);
        Divider().color(readerAppColor('TOK_LINE', this.appScheme)).strokeWidth(TOK_BORDER_W);
        this.toggleRow('backgroundPlayback', this.backgroundPlayback);
        Divider().color(readerAppColor('TOK_LINE', this.appScheme)).strokeWidth(TOK_BORDER_W);
        this.toggleRow('keepScreenOn', this.keepScreenOn);
      }
      .width('100%').padding(14).borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });
    }.width('100%');
  }
}
