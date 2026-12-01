import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPaperMaterial } from '../../../ui/foundation/ReaderPaperMaterial';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  TYPE_READER_TTS_QUICK_PLAYBACK_LABEL,
  TYPE_READER_TTS_QUICK_SETTING_LABEL,
  TYPE_READER_TTS_SECTION_META,
  TYPE_READER_TTS_SECTION_SPEED_META,
  TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE,
  TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL,
  TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE,
  TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE,
  TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL,
  TYPE_READER_TTS_RETAINED_SPEED_VALUE,
  TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY,
  TYPE_READER_TTS_RETAINED_TIMER_META,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import {
  READER_TTS_RATE_MAX,
  READER_TTS_RATE_MIN,
  READER_TTS_RATE_STEP,
  READER_TTS_TIMER_DEFAULT_MINUTES,
  type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import { ReaderTtsWaveform } from './ReaderTtsWaveform';
import type { ReaderTtsWaveformSample } from './ReaderTtsWaveformModel';
import { ReaderControlTtsTimerCard } from './ReaderControlTtsDetailSection';
import type { ReaderTtsTextMinimum, ReaderTtsTimerCardLayout } from './ReaderControlTtsMinimum';
import { sampleReaderControlTts, type ReaderControlTransportKind, type ReaderControlTtsFrame } from './ReaderControlPlaybackGeometry';
import {
  ttsTransportActor,
  ttsTransportGlyphSize,
  ttsTransportPaint,
  ttsTransportResponse,
} from './ReaderControlTtsFormatting';
import {
  ReaderTtsNaturalRangeFrame,
  ReaderTtsPresetModifier,
  ReaderTtsTransportModifier,
  readerTtsPresetLabelColor,
  readerTtsShadow,
  type ReaderControlTtsSection,
} from './ReaderControlTtsModifiers';

const RATE_PRESETS: number[] = [0.50, 0.75, 1.0, 1.25, 1.5];

@Component
export struct ReaderControlTtsModuleHeader {
  @Prop appScheme: string = 'day';
  @Prop kind: ReaderControlTtsSection = 'playback';
  @Prop metaText: string = '';
  @Prop headerWidth: number = 0;
  @Prop headerHeight: number = 0;
  @Prop textHeaderHeight: number = 18;
  @Prop playbackMetaWidth: number = 0;
  @Prop activelySpeaking: boolean = false;
  @Prop timerOff: boolean = true;

  private metaRadius(): number {
    if (this.kind !== 'playback') return 0;
    return Math.min(this.textHeaderHeight, this.headerWidth * 0.45, this.playbackMetaWidth + 26) / 2;
  }

  build() {
    Row() {
      Text(this.kind === 'playback' ? '朗读控制' : (this.kind === 'timer' ? '定时停止' : '语速'))
        .layoutWeight(1)
        .fontFamily(TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE.fontFamily)
        .fontWeight(TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE.fontWeight)
        .fontSize(TYPE_READER_TTS_RETAINED_MODULE_HEADER_VALUE.fontSizeFp)
        .fontColor(readerAppColor('TOK_TTS_INK', this.appScheme));
      Row({ space: 5 }) {
        if (this.kind === 'playback') {
          Row().width(5).height(5).borderRadius(2.5)
            .backgroundColor(this.activelySpeaking ? readerAppColor('TOK_TTS_TEAL', this.appScheme) : readerAppColor('app.control.paint.B4A697', this.appScheme));
        } else if (this.kind === 'timer') {
          Image($r(this.appScheme === 'night' ? 'app.media.reader_tts_clock_theme_night' : 'app.media.reader_tts_clock')).width(13).height(13);
        }
        Text(this.metaText)
          .fontFamily(this.kind === 'speed' ? TYPE_READER_TTS_SECTION_SPEED_META.fontFamily : TYPE_READER_TTS_SECTION_META.fontFamily)
          .fontWeight(this.kind === 'speed' ? TYPE_READER_TTS_SECTION_SPEED_META.fontWeight : TYPE_READER_TTS_SECTION_META.fontWeight, { enableVariableFontWeight: true })
          .fontSize(this.kind === 'speed' ? TYPE_READER_TTS_SECTION_SPEED_META.fontSizeFp : TYPE_READER_TTS_SECTION_META.fontSizeFp)
          .lineHeight(this.kind === 'speed'
            ? readerLineHeightFp(TYPE_READER_TTS_SECTION_SPEED_META.lineHeightFp, TYPE_READER_TTS_SECTION_SPEED_META.fontSizeFp)
            : readerLineHeightFp(TYPE_READER_TTS_SECTION_META.lineHeightFp, TYPE_READER_TTS_SECTION_META.fontSizeFp))
          .fontColor(this.kind === 'timer' && this.timerOff ? readerAppColor('TOK_TTS_MUTED', this.appScheme) :
            this.kind === 'playback' && !this.activelySpeaking ? readerAppColor('TOK_TTS_MUTED', this.appScheme) : readerAppColor('TOK_TTS_TEAL', this.appScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
        .height(this.textHeaderHeight)
        .padding({ left: this.kind === 'playback' ? 8 : 0, right: this.kind === 'playback' ? 8 : 0 })
        .borderRadius(this.metaRadius())
        .backgroundColor(this.kind === 'playback' ?
          (this.activelySpeaking ? readerAppColor('app.control.paint.1A2F6373', this.appScheme) : readerAppColor('TOK_TTS_FIELD', this.appScheme)) : Color.Transparent)
        .constraintSize({ maxWidth: this.headerWidth * 0.45 });
    }.width(this.headerWidth).height(this.headerHeight).padding({ left: 3, right: 3 }).alignItems(VerticalAlign.Center);
  }
}

@Component
export struct ReaderControlTtsQuickLabel {
  @Prop appScheme: string = 'day';
  @Prop kind: ReaderControlTtsSection = 'playback';
  @Prop labelWidth: number = 0;
  @Prop labelHeight: number = 0;
  @Prop playbackLabelText: string = '';
  @Prop activelySpeaking: boolean = false;
  @Prop quickPlaybackTitleHeight: number = 16;
  @Prop quickSettingTitleHeight: number = 18;
  @Prop quickPlaybackStatusHeight: number = 13;

  private iconResource(): Resource {
    if (this.kind === 'playback') {
      return $r(this.appScheme === 'night' ? 'app.media.reader_tts_headphones_theme_night' : 'app.media.reader_tts_headphones');
    }
    if (this.kind === 'timer') {
      return $r(this.appScheme === 'night' ? 'app.media.reader_tts_clock_theme_night' : 'app.media.reader_tts_clock');
    }
    return $r(this.appScheme === 'night' ? 'app.media.reader_tts_rate_theme_night' : 'app.media.reader_tts_rate');
  }

  build() {
    Row({ space: this.kind === 'playback' ? 9 : 8 }) {
      Stack({ alignContent: Alignment.Center }) {
        Image(this.iconResource())
          .width(this.kind === 'playback' ? 16 : 15)
          .height(this.kind === 'playback' ? 16 : 15);
      }.width(this.kind === 'playback' ? 34 : 26).height(this.kind === 'playback' ? 34 : 26)
        .backgroundColor(readerAppColor('TOK_TTS_TEAL_SOFT', this.appScheme)).borderRadius(this.kind === 'playback' ? 10 : 8)
        .border({ width: 0.5, color: readerAppColor('TOK_TTS_TEAL_LINE', this.appScheme) });
      Column({ space: 0 }) {
        Text(this.kind === 'playback' ? '播放' : (this.kind === 'timer' ? '定时' : '语速'))
          .fontFamily(this.kind === 'playback' ? TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.fontFamily : TYPE_READER_TTS_QUICK_SETTING_LABEL.fontFamily)
          .fontWeight(this.kind === 'playback' ? TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.fontWeight : TYPE_READER_TTS_QUICK_SETTING_LABEL.fontWeight)
          .fontSize(this.kind === 'playback' ? TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.fontSizeFp : TYPE_READER_TTS_QUICK_SETTING_LABEL.fontSizeFp)
          .fontColor(readerAppColor('TOK_TTS_INK', this.appScheme))
          .lineHeight(this.kind === 'playback'
            ? readerLineHeightFp(TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.lineHeightFp, TYPE_READER_TTS_QUICK_PLAYBACK_LABEL.fontSizeFp)
            : readerLineHeightFp(TYPE_READER_TTS_QUICK_SETTING_LABEL.lineHeightFp, TYPE_READER_TTS_QUICK_SETTING_LABEL.fontSizeFp))
          .height(this.kind === 'playback' ? this.quickPlaybackTitleHeight : this.quickSettingTitleHeight)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.kind === 'playback') {
          Row({ space: 4 }) {
            Row().width(5).height(5).borderRadius(3)
              .backgroundColor(this.activelySpeaking ? readerAppColor('TOK_TTS_TEAL', this.appScheme) : readerAppColor('app.control.paint.B4A697', this.appScheme));
            Text(this.playbackLabelText)
              .fontFamily(TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.fontFamily)
              .fontWeight(TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.fontWeight)
              .fontSize(TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.lineHeightFp, TYPE_READER_TTS_RETAINED_QUICK_LABEL_VALUE.fontSizeFp))
              .fontColor(this.activelySpeaking ? readerAppColor('TOK_TTS_TEAL', this.appScheme) : readerAppColor('TOK_TTS_MUTED', this.appScheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1);
          }.height(this.quickPlaybackStatusHeight).width('100%').alignItems(VerticalAlign.Center);
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
    }.width(this.labelWidth).height(this.labelHeight).alignItems(VerticalAlign.Center);
  }
}

@Component
export struct ReaderControlTtsSectionSurface {
  @Prop appScheme: string = 'day';
  @Prop frostedInner: boolean = false;
  @Prop p: number = 0;

  build() {
    Stack() {
      Row().width('100%').height('100%').backgroundColor(this.frostedInner ?
        readerFrostedInnerSurfaceColor('soft', this.appScheme) : readerAppColor('TOK_TTS_QUICK_CARD', this.appScheme))
        .opacity(1 - this.p).hitTestBehavior(HitTestMode.None);
      Row().width('100%').height('100%').backgroundColor(this.frostedInner ?
        readerFrostedInnerSurfaceColor('card', this.appScheme) : readerAppColor('TOK_TTS_CARD', this.appScheme))
        .opacity(this.p).hitTestBehavior(HitTestMode.None);
      Row().width('100%').height(1).backgroundColor(readerAppColor('app.control.paint.99FFFFFF', this.appScheme))
        .position({ x: 0, y: 0 }).opacity(this.p).hitTestBehavior(HitTestMode.None);
    }.width('100%').height('100%');
  }
}

@Component
export struct ReaderControlTtsPlaybackSection {
  @Prop appScheme: string = 'day';
  @Prop frostedInner: boolean = false;
  @Prop p: number = 0;
  @Prop frame: ReaderControlTtsFrame = sampleReaderControlTts(0, 286);
  @Prop textMinimum: ReaderTtsTextMinimum | undefined = undefined;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop outlineOpacityValue: number = 1;
  @Prop sharedInputReady: boolean = true;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop activelySpeaking: boolean = false;
  @Prop isPlayingState: boolean = false;
  @Prop hasActiveQueueValue: boolean = false;
  @Prop displayHasActiveQueueValue: boolean = false;
  @Prop isStoppingState: boolean = false;
  @Prop serviceBusy: boolean = false;
  @Prop onlineServiceBlocked: boolean = false;
  @Prop totalSlices: number = 0;
  @Prop sliceIndex: number = 0;
  @Prop displayError: string = '';
  @Prop statusTextValue: string = '';
  @Prop playbackLabelValue: string = '';
  @Prop currentVoiceLabelValue: string = '';
  @Prop previousControlText: string = '上一句';
  @Prop toggleControlText: string = '开始或继续朗读';
  @Prop stopControlText: string = '停止朗读';
  @Prop nextControlText: string = '下一句';
  @Prop waveformActiveReady: boolean = false;
  @Prop frozenWaveformSample: ReaderTtsWaveformSample | undefined = undefined;
  @Prop reduceMotion: boolean = false;
  onTransportAction: (kind: ReaderControlTransportKind) => void = (_kind: ReaderControlTransportKind): void => {};
  onSeekSlider: (value: number, mode: SliderChangeMode) => void =
    (_value: number, _mode: SliderChangeMode): void => {};
  onMeasurePlaybackErrorHeight: (height: number) => void = (_height: number): void => {};

  private transportAccessibleText(kind: ReaderControlTransportKind): string {
    if (kind === 'previous') return this.previousControlText;
    if (kind === 'toggle') return this.toggleControlText;
    if (kind === 'stop') return this.stopControlText;
    return this.nextControlText;
  }

  private roundIconResource(kind: ReaderControlTransportKind): Resource {
    if (kind === 'toggle') {
      if (this.activelySpeaking) {
        return $r(this.appScheme === 'night' ? 'app.media.reader_tts_make_pause_theme_night' : 'app.media.reader_tts_make_pause');
      }
      return $r(this.appScheme === 'night' ? 'app.media.reader_tts_make_play_theme_night' : 'app.media.reader_tts_make_play');
    }
    if (kind === 'stop') {
      return $r(this.appScheme === 'night' ? 'app.media.reader_tts_make_stop_theme_night' : 'app.media.reader_tts_make_stop');
    }
    if (kind === 'previous') {
      if (this.p === 0) {
        return $r(this.appScheme === 'night' ? 'app.media.reader_tts_make_previous_quick_theme_night' : 'app.media.reader_tts_make_previous_quick');
      }
      return $r(this.appScheme === 'night' ? 'app.media.reader_tts_make_previous_theme_night' : 'app.media.reader_tts_make_previous');
    }
    if (this.p === 0) {
      return $r(this.appScheme === 'night' ? 'app.media.reader_tts_make_next_quick_theme_night' : 'app.media.reader_tts_make_next_quick');
    }
    return $r(this.appScheme === 'night' ? 'app.media.reader_tts_make_next_theme_night' : 'app.media.reader_tts_make_next');
  }

  @Builder
  private roundControl(kind: ReaderControlTransportKind) {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Row({ space: 4 * this.p }) {
        Image(this.roundIconResource(kind))
          .width(ttsTransportGlyphSize(kind, this.p, this.activelySpeaking))
          .height(ttsTransportGlyphSize(kind, this.p, this.activelySpeaking));
        if (kind === 'stop') {
          Text('停止')
            .fontFamily(TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.fontFamily)
            .fontWeight(TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.fontWeight)
            .fontSize(TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.lineHeightFp, TYPE_READER_TTS_RETAINED_ROUND_CONTROL_LABEL.fontSizeFp))
            .halfLeading(true)
            .fontColor(readerAppColor('TOK_TTS_CLAY', this.appScheme))
            .width((this.textMinimum?.stopLabelWidth ?? 24) * this.p)
            .height(this.textMinimum?.stopLabel ?? 14).opacity(this.p).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
      }.width('100%').height('100%').justifyContent(FlexAlign.Center).alignItems(VerticalAlign.Center)
        .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }
      .id(this.sourceOnly === 'none' ? 'reader-control-tts-transport-' + kind : '')
      .width(ttsTransportPaint(kind, this.p, ttsTransportActor(this.frame, kind), this.textMinimum?.stopLabel, this.textMinimum?.stopLabelWidth).width)
      .height(ttsTransportPaint(kind, this.p, ttsTransportActor(this.frame, kind), this.textMinimum?.stopLabel, this.textMinimum?.stopLabelWidth).height)
      .padding(0).clip(false)
      .position({
        x: ttsTransportActor(this.frame, kind).x + ttsTransportPaint(kind, this.p, ttsTransportActor(this.frame, kind), this.textMinimum?.stopLabel, this.textMinimum?.stopLabelWidth).x,
        y: ttsTransportActor(this.frame, kind).y + ttsTransportPaint(kind, this.p, ttsTransportActor(this.frame, kind), this.textMinimum?.stopLabel, this.textMinimum?.stopLabelWidth).y,
      })
      .responseRegion(ttsTransportResponse(kind, this.p, this.frame, this.textMinimum?.stopLabel, this.textMinimum?.stopLabelWidth))
      .attributeModifier(new ReaderTtsTransportModifier(
        kind, this.p, this.appScheme,
        Math.min(
          ttsTransportPaint(kind, this.p, ttsTransportActor(this.frame, kind), this.textMinimum?.stopLabel, this.textMinimum?.stopLabelWidth).width,
          ttsTransportPaint(kind, this.p, ttsTransportActor(this.frame, kind), this.textMinimum?.stopLabel, this.textMinimum?.stopLabelWidth).height,
        ) / 2,
      ))
      .enabled(!this.serviceBusy && !this.onlineServiceBlocked && (kind === 'toggle' ? !this.isStoppingState : this.hasActiveQueueValue))
      .opacity((kind === 'toggle' || this.displayHasActiveQueueValue) ? 1 : 0.42)
      .accessibilityText(this.transportAccessibleText(kind))
      .onClick((): void => this.onTransportAction(kind));
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.sourceOnly !== 'full') {
        ReaderControlTtsSectionSurface({ appScheme: this.appScheme, frostedInner: this.frostedInner, p: this.p })
          .width(this.frame.playback.width)
          .height(this.frame.playback.height - this.frame.playbackCard.y)
          .position({ x: 0, y: this.frame.playbackCard.y })
          .border({ width: 0.5, color: readerAppColor('TOK_TTS_LINE', this.appScheme) })
          .borderRadius(9 + 5 * this.p).clip(true).opacity(this.outlineOpacityValue)
          .hitTestBehavior(HitTestMode.None);
      }
      Stack({ alignContent: Alignment.TopStart }) {
        if (this.sourceOnly !== 'full' || this.p !== 1) {
          Row().width(3).height(42).borderRadius(2)
            .backgroundColor(this.activelySpeaking ? readerAppColor('TOK_TTS_TEAL', this.appScheme) : readerAppColor('app.control.paint.B4A697', this.appScheme))
            .position({ x: 0, y: 12 }).opacity(1 - this.p).hitTestBehavior(HitTestMode.None);
        }
        ReaderControlTtsModuleHeader({
          appScheme: this.appScheme,
          kind: 'playback',
          metaText: this.statusTextValue,
          headerWidth: this.frame.playbackHeader.width,
          headerHeight: this.frame.playbackHeader.height,
          textHeaderHeight: this.textMinimum?.header ?? 18,
          playbackMetaWidth: this.textMinimum?.playbackMetaWidth ?? 0,
          activelySpeaking: this.activelySpeaking,
          timerOff: false,
        })
          .position({ x: this.frame.playbackHeader.x, y: this.frame.playbackHeader.y })
          .opacity(this.frame.playbackHeader.opacity).hitTestBehavior(HitTestMode.None);
        if (this.sourceOnly !== 'full' || this.p !== 1 || this.frame.quickPlaybackLabel.opacity !== 0) {
          ReaderControlTtsQuickLabel({
            appScheme: this.appScheme,
            kind: 'playback',
            labelWidth: this.frame.quickPlaybackLabel.width,
            labelHeight: this.frame.quickPlaybackLabel.height,
            playbackLabelText: this.playbackLabelValue,
            activelySpeaking: this.activelySpeaking,
            quickPlaybackTitleHeight: this.textMinimum?.quickPlaybackTitle ?? 16,
            quickSettingTitleHeight: this.textMinimum?.quickSettingTitle ?? 18,
            quickPlaybackStatusHeight: this.textMinimum?.quickPlaybackStatus ?? 13,
          })
            .position({ x: this.frame.quickPlaybackLabel.x, y: this.frame.quickPlaybackLabel.y })
            .opacity(this.frame.quickPlaybackLabel.opacity).hitTestBehavior(HitTestMode.None);
        }
        ReaderTtsWaveform({
          playing: this.isPlayingState,
          appThemeScheme: this.appScheme,
          slotWidth: this.frame.waveform.width,
          slotHeight: this.frame.waveform.height,
          frozen: this.sourceOnly !== 'none',
          frozenSample: this.frozenWaveformSample,
          reduceMotion: this.reduceMotion,
          active: this.waveformActiveReady,
        })
          .position({ x: this.frame.waveform.x, y: this.frame.waveform.y })
          .opacity(this.frame.waveform.opacity).hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
        this.roundControl('previous');
        this.roundControl('toggle');
        this.roundControl('stop');
        this.roundControl('next');
        Row({ space: 6 }) {
          Image($r(this.appScheme === 'night' ? 'app.media.reader_tts_header_theme_night' : 'app.media.reader_tts_header')).width(16).height(16);
          Text('当前音色 · ' + this.currentVoiceLabelValue)
            .fontFamily(TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.fontFamily)
            .fontSize(TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.fontSizeFp)
            .fontWeight(TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.fontWeight)
            .lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.lineHeightFp, TYPE_READER_TTS_RETAINED_PLAYBACK_LABEL.fontSizeFp))
            .halfLeading(true)
            .fontColor(readerAppColor('app.control.paint.5B5046', this.appScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1);
        }.width(this.frame.voice.width).height(this.frame.voice.height).alignItems(VerticalAlign.Center)
          .position({ x: this.frame.voice.x, y: this.frame.voice.y })
          .opacity(this.frame.voice.opacity).hitTestBehavior(HitTestMode.None);
        if (this.totalSlices > 1) {
          Slider({
            value: this.sliceIndex, min: 0, max: this.totalSlices - 1,
            step: 1, style: SliderStyle.OutSet, direction: Axis.Horizontal, reverse: false,
          })
            .id(this.sourceOnly === 'none' ? 'reader-control-tts-seek-slider' : '')
            .attributeModifier(new ReaderPaperMaterial())
            .width(this.frame.playback.width - 32).height(44).position({ x: 16, y: this.textMinimum?.seekY ?? 198 })
            .selectedColor(readerAppColor('TOK_TTS_TEAL', this.appScheme)).enabled(this.p > 0).opacity(this.p)
            .accessibilityText('跳转朗读句子')
            .onChange((value: number, mode: SliderChangeMode): void => this.onSeekSlider(value, mode));
        }
        if (this.displayError.length > 0) {
          Text(this.displayError).width(this.frame.playback.width - 32)
            .fontFamily(MESSAGE_BODY.fontFamily).fontWeight(MESSAGE_BODY.fontWeight)
            .fontSize(MESSAGE_BODY.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
            .fontColor(readerAppColor('TOK_TTS_CLAY', this.appScheme)).wordBreak(WordBreak.BREAK_WORD)
            .position({ x: 16, y: this.textMinimum?.errorY ?? (this.totalSlices > 1 ? 230 : 198) }).opacity(this.p)
            .onAreaChange((_old: Area, area: Area): void => {
              if (this.sourceOnly !== 'none') return;
              const height = Number(area.height);
              if (Number.isFinite(height) && height > 0) this.onMeasurePlaybackErrorHeight(height);
            });
        }
      }.width(this.frame.playback.width).height(this.frame.playback.height)
        .opacity(this.contentOpacity).blur(this.contentBlur)
        .accessibilityLevel(this.sharedInputReady ? 'auto' : 'no-hide-descendants');
    }.width(this.frame.playback.width).height(this.frame.playback.height);
  }
}

@Component
export struct ReaderControlTtsTimerSection {
  @Prop appScheme: string = 'day';
  @Prop frostedInner: boolean = false;
  @Prop p: number = 0;
  @Prop frame: ReaderControlTtsFrame = sampleReaderControlTts(0, 286);
  @Prop textMinimum: ReaderTtsTextMinimum | undefined = undefined;
  @Prop timerCardLayout: ReaderTtsTimerCardLayout = { topPadding: 14, rowGap: 8, sectionGap: 12, height: 168 };
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop outlineOpacityValue: number = 1;
  @Prop sharedInputReady: boolean = true;
  @Prop fullInputReady: boolean = true;
  @Prop configOpen: boolean = false;
  @Prop timerSummaryText: string = '';
  @Prop timerCaptionText: string = '';
  @Prop displayedTimerMode: ReaderTtsTimerMode = 'duration';
  @Prop timerMinutes: number = READER_TTS_TIMER_DEFAULT_MINUTES;
  @Prop timerSeconds: number = 0;
  @Prop displayedTimerMinutes: number = READER_TTS_TIMER_DEFAULT_MINUTES;
  @Prop displayedTimerSeconds: number = 0;
  @Prop displayedMinutesDigits: string = '00';
  @Prop displayedSecondsDigits: string = '00';
  onCycleQuickTimer: () => void = (): void => {};
  onChoosePreset: (minutes: number | 'chapterEnd') => void = (_minutes: number | 'chapterEnd'): void => {};
  onStepTimer: (minutes: boolean, delta: number) => void = (_minutes: boolean, _delta: number): void => {};

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderControlTtsSectionSurface({ appScheme: this.appScheme, frostedInner: this.frostedInner, p: this.p })
        .width(this.frame.timer.width)
        .height(this.frame.timer.height - this.frame.timerCard.y * this.p)
        .position({ x: 0, y: this.frame.timerCard.y * this.p })
        .border({ width: 0.5, color: readerAppColor('TOK_TTS_LINE', this.appScheme) })
        .borderRadius(9 + 5 * this.p).clip(true).opacity(this.outlineOpacityValue)
        .hitTestBehavior(HitTestMode.None);
      Stack({ alignContent: Alignment.TopStart }) {
        ReaderControlTtsModuleHeader({
          appScheme: this.appScheme,
          kind: 'timer',
          metaText: this.timerSummaryText,
          headerWidth: this.frame.timerHeader.width,
          headerHeight: this.frame.timerHeader.height,
          textHeaderHeight: this.textMinimum?.header ?? 18,
          playbackMetaWidth: this.textMinimum?.playbackMetaWidth ?? 0,
          activelySpeaking: false,
          timerOff: this.displayedTimerMode === 'off',
        })
          .position({ x: this.frame.timerHeader.x, y: this.frame.timerHeader.y })
          .opacity(this.frame.timerHeader.opacity).hitTestBehavior(HitTestMode.None);
        ReaderControlTtsQuickLabel({
          appScheme: this.appScheme,
          kind: 'timer',
          labelWidth: this.frame.quickTimerLabel.width,
          labelHeight: this.frame.quickTimerLabel.height,
          playbackLabelText: '',
          activelySpeaking: false,
          quickPlaybackTitleHeight: this.textMinimum?.quickPlaybackTitle ?? 16,
          quickSettingTitleHeight: this.textMinimum?.quickSettingTitle ?? 18,
          quickPlaybackStatusHeight: this.textMinimum?.quickPlaybackStatus ?? 13,
        })
          .position({ x: this.frame.quickTimerLabel.x, y: this.frame.quickTimerLabel.y })
          .opacity(this.frame.quickTimerLabel.opacity).hitTestBehavior(HitTestMode.None);
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Stack({ alignContent: Alignment.Center }) {
            Row({ space: 4 }) {
              Text(this.timerCaptionText)
                .fontFamily(TYPE_READER_TTS_RETAINED_TIMER_META.fontFamily)
                .fontWeight(TYPE_READER_TTS_RETAINED_TIMER_META.fontWeight)
                .fontSize(TYPE_READER_TTS_RETAINED_TIMER_META.fontSizeFp)
                .lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_TIMER_META.lineHeightFp, TYPE_READER_TTS_RETAINED_TIMER_META.fontSizeFp))
                .halfLeading(true).fontColor(readerAppColor('TOK_TTS_TEAL', this.appScheme))
                .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).textAlign(TextAlign.Center);
              Image(this.appScheme === 'night' ? $r('app.media.reader_tts_timer_cycle_theme_night') :
                $r('app.media.reader_tts_timer_cycle')).width(12).height(12).accessibilityLevel('no');
            }.width('100%').alignItems(VerticalAlign.Center)
              .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
          }.width('100%').height(this.textMinimum?.quickTimerPaintHeight ?? 30)
            .padding({ left: 8, right: 8 })
            .backgroundColor(readerAppColor('TOK_TTS_TEAL_SOFT', this.appScheme))
            .border({ width: 0.5, color: readerAppColor('TOK_TTS_TEAL_LINE', this.appScheme) })
            .borderRadius(Math.min(this.frame.quickTimerSelect.width, this.textMinimum?.quickTimerPaintHeight ?? 30) / 2)
            .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
        }.width(this.frame.quickTimerSelect.width).height(this.frame.quickTimerSelect.height)
          .padding(0)
          .position({ x: this.frame.quickTimerSelect.x, y: this.frame.quickTimerSelect.y })
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appScheme, this.frame.quickTimerSelect.height / 2,
            this.frame.quickTimerSelect.height / 2, this.sharedInputReady && this.p === 0))
          .opacity(this.frame.quickTimerSelect.opacity).enabled(this.p === 0)
          .accessibilityLevel(this.sharedInputReady && this.p === 0 ? 'auto' : 'no-hide-descendants')
          .accessibilityText(`定时${this.timerCaptionText}，循环切换定时预设`)
          .accessibilityRole(AccessibilityRoleType.BUTTON)
          .onClick((): void => this.onCycleQuickTimer());
        Column() {
          ReaderControlTtsTimerCard({
            textMinimum: this.textMinimum,
            timerCardLayout: this.timerCardLayout,
            timerWidth: this.frame.timer.width,
            fullInputEnabled: this.fullInputReady,
            configOpen: this.configOpen,
            displayedMode: this.displayedTimerMode,
            timerMinutes: this.timerMinutes,
            timerSeconds: this.timerSeconds,
            displayedMinutes: this.displayedTimerMinutes,
            displayedSeconds: this.displayedTimerSeconds,
            displayedMinutesDigits: this.displayedMinutesDigits,
            displayedSecondsDigits: this.displayedSecondsDigits,
            onChoosePreset: (minutes: number | 'chapterEnd'): void => this.onChoosePreset(minutes),
            onStepTimer: (minutes: boolean, delta: number): void => this.onStepTimer(minutes, delta),
          });
        }.width(this.frame.timer.width).height(this.frame.timerCard.height)
          .padding({ left: 14, right: 14, top: this.timerCardLayout.topPadding, bottom: 14 })
          .position({ x: this.frame.timerCard.x, y: this.frame.timerCard.y })
          .opacity(this.frame.timerCard.opacity).enabled(this.p > 0)
          .hitTestBehavior(this.fullInputReady ? HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants');
      }.width(this.frame.timer.width).height(this.frame.timer.height)
        .opacity(this.contentOpacity).blur(this.contentBlur)
        .accessibilityLevel(this.sharedInputReady ? 'auto' : 'no-hide-descendants');
    }.width(this.frame.timer.width).height(this.frame.timer.height);
  }
}

@Component
export struct ReaderControlTtsSpeedSection {
  @Prop appScheme: string = 'day';
  @Prop frostedInner: boolean = false;
  @Prop p: number = 0;
  @Prop frame: ReaderControlTtsFrame = sampleReaderControlTts(0, 286);
  @Prop textMinimum: ReaderTtsTextMinimum | undefined = undefined;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop outlineOpacityValue: number = 1;
  @Prop sharedInputReady: boolean = true;
  @Prop fullInputReady: boolean = true;
  @Prop configOpen: boolean = false;
  @Prop effectiveRate: number = 1;
  onRateSlider: (value: number, mode: SliderChangeMode) => void =
    (_value: number, _mode: SliderChangeMode): void => {};
  onChooseRatePreset: (rate: number) => void = (_rate: number): void => {};

  private ratePresetWidth(): number {
    return Math.max(0, (this.frame.speedPresets.width - 32) / 5);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderControlTtsSectionSurface({ appScheme: this.appScheme, frostedInner: this.frostedInner, p: this.p })
        .width(this.frame.speed.width)
        .height(this.frame.speed.height - this.frame.speedCard.y)
        .position({ x: 0, y: this.frame.speedCard.y })
        .border({ width: 0.5, color: readerAppColor('TOK_TTS_LINE', this.appScheme) })
        .borderRadius(9 + 5 * this.p).clip(true).opacity(this.outlineOpacityValue)
        .hitTestBehavior(HitTestMode.None);
      Stack({ alignContent: Alignment.TopStart }) {
        ReaderControlTtsModuleHeader({
          appScheme: this.appScheme,
          kind: 'speed',
          metaText: this.effectiveRate.toFixed(2) + 'x',
          headerWidth: this.frame.speedHeader.width,
          headerHeight: this.frame.speedHeader.height,
          textHeaderHeight: this.textMinimum?.header ?? 18,
          playbackMetaWidth: this.textMinimum?.playbackMetaWidth ?? 0,
          activelySpeaking: false,
          timerOff: false,
        })
          .position({ x: this.frame.speedHeader.x, y: this.frame.speedHeader.y })
          .opacity(this.frame.speedHeader.opacity).hitTestBehavior(HitTestMode.None);
        ReaderControlTtsQuickLabel({
          appScheme: this.appScheme,
          kind: 'speed',
          labelWidth: this.frame.quickSpeedLabel.width,
          labelHeight: this.frame.quickSpeedLabel.height,
          playbackLabelText: '',
          activelySpeaking: false,
          quickPlaybackTitleHeight: this.textMinimum?.quickPlaybackTitle ?? 16,
          quickSettingTitleHeight: this.textMinimum?.quickSettingTitle ?? 18,
          quickPlaybackStatusHeight: this.textMinimum?.quickPlaybackStatus ?? 13,
        })
          .position({ x: this.frame.quickSpeedLabel.x, y: this.frame.quickSpeedLabel.y })
          .opacity(this.frame.quickSpeedLabel.opacity).hitTestBehavior(HitTestMode.None);
        Text(this.effectiveRate.toFixed(2) + 'x')
          .fontFamily(TYPE_READER_TTS_RETAINED_SPEED_VALUE.fontFamily as string)
          .fontSize(TYPE_READER_TTS_RETAINED_SPEED_VALUE.fontSizeFp)
          .fontColor(readerAppColor('TOK_TTS_TEAL', this.appScheme)).textAlign(TextAlign.End)
          .width(this.frame.quickSpeedValue.width).height(this.frame.quickSpeedValue.height)
          .position({ x: this.frame.quickSpeedValue.x, y: this.frame.quickSpeedValue.y })
          .opacity(this.frame.quickSpeedValue.opacity);
        Row().width(this.frame.speedTrack.width).height(this.frame.speedTrack.height)
          .backgroundColor(readerAppColor('TOK_TTS_TRACK', this.appScheme))
          .borderRadius(Math.min(this.frame.speedTrack.width, this.frame.speedTrack.height) / 2)
          .position({ x: this.frame.speedTrack.x, y: this.frame.speedTrack.y });
        Row().width(this.frame.speedThumb.x + 9 - this.frame.speedTrack.x)
          .height(this.frame.speedTrack.height).backgroundColor(readerAppColor('TOK_TTS_TEAL', this.appScheme))
          .borderRadius(Math.min(this.frame.speedThumb.x + 9 - this.frame.speedTrack.x, this.frame.speedTrack.height) / 2)
          .position({ x: this.frame.speedTrack.x, y: this.frame.speedTrack.y });
        Row().width(18).height(18).border({ width: 1.5, color: readerAppColor('TOK_TTS_TEAL', this.appScheme) }).borderRadius(9)
          .backgroundColor(readerAppColor('TOK_TTS_PAPER', this.appScheme))
          .shadow(readerTtsShadow(2, 1, readerAppColor('app.control.paint.382F2314', this.appScheme)))
          .position({ x: this.frame.speedThumb.x, y: this.frame.speedThumb.y });
        Text(READER_TTS_RATE_MIN.toFixed(2) + 'x')
          .fontFamily(TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY.fontFamily as string)
          .fontSize(TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY.fontSizeFp)
          .fontColor(readerAppColor('TOK_TTS_MUTED', this.appScheme))
          .attributeModifier(new ReaderTtsNaturalRangeFrame(this.textMinimum?.speedRange, this.textMinimum?.speedRangeWidth))
          .position({ x: 16, y: this.textMinimum?.speedRangeY ?? 75 }).opacity(this.p);
        Text(READER_TTS_RATE_MAX.toFixed(2) + 'x')
          .fontFamily(TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY.fontFamily as string)
          .fontSize(TYPE_READER_TTS_RETAINED_SPEED_VALUE_SECONDARY.fontSizeFp)
          .fontColor(readerAppColor('TOK_TTS_MUTED', this.appScheme))
          .attributeModifier(new ReaderTtsNaturalRangeFrame(this.textMinimum?.speedRange, this.textMinimum?.speedRangeWidth))
          .position({ x: this.frame.speed.width - 16 - (this.textMinimum?.speedRangeWidth ?? 21),
            y: this.textMinimum?.speedRangeY ?? 75 }).opacity(this.p);
        Scroll() {
          Row({ space: 8 }) {
            ForEach(RATE_PRESETS, (rate: number): void => {
              Stack({ alignContent: Alignment.Center }) {
                Button({ type: ButtonType.Normal, stateEffect: false }) {
                  Text(rate.toFixed(2) + 'x')
                    .fontFamily(TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.fontFamily)
                    .fontWeight(TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.fontWeight)
                    .fontSize(TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.fontSizeFp)
                    .lineHeight(readerLineHeightFp(TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.lineHeightFp, TYPE_READER_TTS_RETAINED_RATE_PRESET_VALUE.fontSizeFp))
                    .textAlign(TextAlign.Center).fontColor(readerTtsPresetLabelColor(this.effectiveRate === rate, this.appScheme))
                    .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
                }
                  .width('100%').height(this.textMinimum?.ratePresetPaint ?? 32).padding(0)
                  .responseRegion({
                    x: 0,
                    y: ((this.textMinimum?.ratePresetPaint ?? 32) - (this.textMinimum?.ratePreset ?? 44)) / 2,
                    width: '100%',
                    height: this.textMinimum?.ratePreset ?? 44,
                  })
                  .attributeModifier(new ReaderActionAccessibility(`语速${rate.toFixed(2)}倍`, true,
                    this.effectiveRate === rate, true, new ReaderTtsPresetModifier(this.effectiveRate === rate, this.appScheme,
                      this.fullInputReady && !this.configOpen), 'nativeButton'))
                  .onClick((): void => this.onChooseRatePreset(rate));
              }.width(this.ratePresetWidth()).height(this.textMinimum?.ratePreset ?? 44);
            }, (rate: number): string => rate.toString());
          }.width(this.frame.speedPresets.width).height(this.frame.speedPresets.height);
        }.width(Math.max(0, this.frame.speed.width - 32)).height(this.frame.speedPresets.height)
          .scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).edgeEffect(EdgeEffect.None)
          .position({ x: this.frame.speedPresets.x, y: this.frame.speedPresets.y })
          .opacity(this.frame.speedPresets.opacity).enabled(this.p > 0)
          .hitTestBehavior(this.fullInputReady ? HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants');
        Slider({
          value: this.effectiveRate, min: READER_TTS_RATE_MIN, max: READER_TTS_RATE_MAX,
          step: READER_TTS_RATE_STEP, style: SliderStyle.OutSet, direction: Axis.Horizontal, reverse: false,
        })
          .attributeModifier(new ReaderPaperMaterial())
          .width(this.frame.speedTrack.width).height(44)
          .position({ x: this.frame.speedTrack.x, y: this.frame.speedTrack.y - 20 })
          .opacity(0.001).accessibilityText('调整朗读语速')
          .onChange((value: number, mode: SliderChangeMode): void => this.onRateSlider(value, mode));
      }.width(this.frame.speed.width).height(this.frame.speed.height)
        .opacity(this.contentOpacity).blur(this.contentBlur)
        .accessibilityLevel(this.sharedInputReady ? 'auto' : 'no-hide-descendants');
    }.width(this.frame.speed.width).height(this.frame.speed.height);
  }
}
