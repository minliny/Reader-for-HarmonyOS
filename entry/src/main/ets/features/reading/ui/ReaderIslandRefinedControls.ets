import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
} from '../../../ui/foundation/ReaderFontFamilies';
import { ReaderPaperMaterial } from '../../../ui/foundation/ReaderPaperMaterial';
import { readerPressOpacity, readerPressPointer, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { readerSvgTint } from '../../../ui/foundation/ReaderSvgTint';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderTtsWaveform } from './ReaderTtsWaveform';
import { type ReaderTtsWaveformSample } from './ReaderTtsWaveformModel';

export const READER_ISLAND_C1_STRIP_HEIGHT = 76;
export const READER_ISLAND_REFINED_ROW_HEIGHT = 50;

/**
 * 76vp warm ceramic C1 playback strip shared by AutoPage and TTS quick island views.
 * Preserves exact 76vp height for 380ms capsule launch source measurement.
 */
@Component
export struct ReaderIslandC1PlaybackStrip {
  @Prop scheme: string = 'day';
  @Prop frosted: boolean = false;
  @Prop mode: 'autoPage' | 'tts' = 'autoPage';
  @Prop chapterTitle: string = '';
  @Prop statusLabel: string = '';
  @Prop playing: boolean = false;
  @Prop idle: boolean = true;
  @Prop progressPercent: number = 0;
  @Prop reduceMotion: boolean = false;
  @Prop actionEnabled: boolean = true;
  @Prop previousAvailable: boolean = true;
  @Prop toggleAvailable: boolean = true;
  @Prop stopAvailable: boolean = false;
  @Prop nextAvailable: boolean = true;
  @Prop previousId: string = '';
  @Prop toggleId: string = '';
  @Prop stopId: string = '';
  @Prop nextId: string = '';
  @Prop previousAccessibleLabel: string = '';
  @Prop toggleAccessibleLabel: string = '';
  @Prop stopAccessibleLabel: string = '停止';
  @Prop nextAccessibleLabel: string = '';
  @Prop waveformActive: boolean = false;
  @Prop waveformFrozen: boolean = false;
  @Prop frozenWaveformSample: ReaderTtsWaveformSample | undefined = undefined;
  @Prop pulseHigh: boolean = false;
  onPulseVisibleChange: (visible: boolean) => void = (_visible: boolean): void => {};
  onPrevious: () => void = (): void => {};
  onToggle: () => void = (): void => {};
  onStop: () => void = (): void => {};
  onNext: () => void = (): void => {};

  @State private pressedKey: string = '';
  private pressedPointer: number = -1;

  aboutToDisappear(): void {
    this.pressedKey = '';
    this.pressedPointer = -1;
  }

  private badgeIconName(): string {
    const night = this.scheme === 'night';
    if (this.mode === 'tts') {
      return night ? 'rc_headphones_theme_night' : 'rc_headphones';
    }
    return night ? 'reader_c1_autopage_theme_night' : 'reader_c1_autopage';
  }

  private prevIconName(): string {
    return this.scheme === 'night' ? 'reader_tts_make_previous_quick_theme_night' : 'reader_tts_make_previous_quick';
  }

  private nextIconName(): string {
    return this.scheme === 'night' ? 'reader_tts_make_next_quick_theme_night' : 'reader_tts_make_next_quick';
  }

  private playOrbIconName(): string {
    const night = this.scheme === 'night';
    if (this.playing) {
      return night ? 'reader_c1_pause_theme_night' : 'reader_c1_pause';
    }
    return night ? 'reader_c1_play_theme_night' : 'reader_c1_play';
  }

  private observeButtonTouch(event: TouchEvent, key: string, ready: boolean): void {
    if (this.pressedKey.length > 0 && this.pressedKey !== key) return;
    const next = readerPressPointer(event, this.pressedPointer, ready);
    if (next === this.pressedPointer) return;
    this.pressedPointer = next;
    this.pressedKey = next < 0 ? '' : key;
  }

  build() {
    Stack({ alignContent: Alignment.BottomStart }) {
      Row({ space: 8 }) {
        // Left: pine accent bar + icon badge + 2-line title/status
        Row({ space: 8 }) {
          Row()
            .width(2.5)
            .height(34)
            .borderRadius(1.25)
            .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
            .opacity(this.playing ? 1 : 0.72)
            .flexShrink(0)
            .accessibilityLevel('no');

          Stack({ alignContent: Alignment.Center }) {
            Image($r(`app.media.${this.badgeIconName()}`))
              .width(16)
              .height(16)
              .attributeModifier(readerSvgTint(readerAppColor('TOK_READ_PRIMARY', this.scheme)))
              .accessibilityLevel('no');
          }
          .width(34)
          .height(34)
          .borderRadius(10)
          .backgroundColor(readerAppColor('TOK_READ_CIRCLE', this.scheme))
          .flexShrink(0)
          .accessibilityLevel('no');

          Column({ space: 3 }) {
            Text(this.chapterTitle.length > 0 ? this.chapterTitle : (this.mode === 'tts' ? '朗读' : '自动翻页'))
              .width('100%')
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
              .fontWeight(FontWeight.Bold)
              .fontSize(12.5)
              .lineHeight('16fp')
              .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis });

            Row({ space: 5 }) {
              if (this.mode === 'tts' && this.playing) {
                ReaderTtsWaveform({
                  playing: true,
                  appThemeScheme: this.scheme,
                  slotWidth: 20,
                  slotHeight: 11,
                  frozen: this.waveformFrozen,
                  frozenSample: this.frozenWaveformSample,
                  reduceMotion: this.reduceMotion,
                  active: this.waveformActive,
                })
                  .flexShrink(0)
                  .hitTestBehavior(HitTestMode.None)
                  .accessibilityLevel('no');
              } else if (this.mode === 'autoPage' && this.playing) {
                Row()
                  .width(6)
                  .height(6)
                  .borderRadius(3)
                  .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
                  .scale({ x: this.pulseHigh ? 1.08 : 0.9, y: this.pulseHigh ? 1.08 : 0.9 })
                  .opacity(this.pulseHigh || this.reduceMotion ? 1 : 0.65)
                  .flexShrink(0)
                  .accessibilityLevel('no')
                  .onVisibleAreaChange([0, 0.01, 1], (visible: boolean, ratio: number): void => {
                    this.onPulseVisibleChange(visible && ratio > 0);
                  });
              } else if (!this.idle) {
                Row()
                  .width(6)
                  .height(6)
                  .borderRadius(3)
                  .backgroundColor(readerAppColor('TOK_READ_UNREAD', this.scheme))
                  .flexShrink(0)
                  .accessibilityLevel('no');
              }

              Text(this.statusLabel)
                .layoutWeight(1)
                .fontFamily(this.playing ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                .fontWeight(this.playing ? FontWeight.Medium : FontWeight.Normal)
                .fontSize(11)
                .lineHeight('14fp')
                .fontFeature('"tnum" 1')
                .fontColor(readerAppColor(this.playing ? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this.scheme))
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis });
            }
            .width('100%')
            .alignItems(VerticalAlign.Center);
          }
          .layoutWeight(1)
          .alignItems(HorizontalAlign.Start)
          .justifyContent(FlexAlign.Center);
        }
        .layoutWeight(1)
        .alignItems(VerticalAlign.Center);

        // Right: transport controls
        Row({ space: 4 }) {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Stack({ alignContent: Alignment.Center }) {
              Image($r(`app.media.${this.prevIconName()}`))
                .width(14.5)
                .height(14.5)
                .attributeModifier(readerSvgTint(readerAppColor('TOK_READ_MUTED', this.scheme)))
                .accessibilityLevel('no');
            }
            .width(26)
            .height(26)
            .borderRadius(13)
            .scale(readerPressScale(this.pressedKey === 'prev', this.reduceMotion))
            .opacity((this.previousAvailable ? 1 : 0.36) * readerPressOpacity(this.pressedKey === 'prev', this.reduceMotion));
          }
          .id(this.previousId)
          .width(26)
          .height(26)
          .padding(0)
          .backgroundColor(Color.Transparent)
          .responseRegion({ x: -9, y: -9, width: 44, height: 44 })
          .enabled(this.actionEnabled && this.previousAvailable)
          .accessibilityText(this.previousAccessibleLabel || (this.mode === 'tts' ? '上一句' : '上一章'))
          .onTouch((event: TouchEvent): void => this.observeButtonTouch(event, 'prev', this.actionEnabled && this.previousAvailable))
          .onClick((): void => {
            if (this.actionEnabled && this.previousAvailable) this.onPrevious();
          });

          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Stack({ alignContent: Alignment.Center }) {
              Image($r(`app.media.${this.playOrbIconName()}`))
                .width(17.5)
                .height(17.5)
                .attributeModifier(readerSvgTint(readerAppColor('TOK_ON_PRIMARY', this.scheme)))
                .accessibilityLevel('no');
            }
            .width(42)
            .height(42)
            .borderRadius(21)
            .linearGradient({
              angle: 155,
              colors: [
                [readerAppColor('TOK_READ_PLAY_START', this.scheme), 0],
                [readerAppColor('TOK_READ_PLAY_END', this.scheme), 1],
              ],
            })
            .border({ width: 0.5, color: this.scheme === 'night' ? '#3DFFFFFF' : '#3DFFFDF6' })
            .shadow({
              radius: 10,
              offsetX: 0,
              offsetY: 3,
              color: this.scheme === 'night' ? '#70000000' : '#471F3D31',
            })
            .scale(readerPressScale(this.pressedKey === 'toggle', this.reduceMotion))
            .opacity((this.toggleAvailable ? 1 : 0.45) * readerPressOpacity(this.pressedKey === 'toggle', this.reduceMotion));
          }
          .id(this.toggleId)
          .width(42)
          .height(42)
          .padding(0)
          .backgroundColor(Color.Transparent)
          .responseRegion({ x: -1, y: -1, width: 44, height: 44 })
          .enabled(this.actionEnabled && this.toggleAvailable)
          .accessibilityText(this.toggleAccessibleLabel || (this.playing ? '暂停' : '播放'))
          .onTouch((event: TouchEvent): void => this.observeButtonTouch(event, 'toggle', this.actionEnabled && this.toggleAvailable))
          .onClick((): void => {
            if (this.actionEnabled && this.toggleAvailable) this.onToggle();
          });

          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Stack({ alignContent: Alignment.Center }) {
              Row()
                .width(9)
                .height(9)
                .borderRadius(2.5)
                .backgroundColor(readerAppColor('TOK_READ_CLAY_SQ', this.scheme))
                .accessibilityLevel('no');
            }
            .width(28)
            .height(28)
            .borderRadius(14)
            .backgroundColor(readerAppColor('TOK_READ_CLAY_DOT', this.scheme))
            .scale(readerPressScale(this.pressedKey === 'stop', this.reduceMotion))
            .opacity((this.idle ? 0.55 : 1) * readerPressOpacity(this.pressedKey === 'stop', this.reduceMotion));
          }
          .id(this.stopId)
          .width(28)
          .height(28)
          .padding(0)
          .backgroundColor(Color.Transparent)
          .responseRegion({ x: -8, y: -8, width: 44, height: 44 })
          .enabled(this.actionEnabled && this.stopAvailable)
          .accessibilityText(this.stopAccessibleLabel)
          .onTouch((event: TouchEvent): void => this.observeButtonTouch(event, 'stop', this.actionEnabled && this.stopAvailable))
          .onClick((): void => {
            if (this.actionEnabled && this.stopAvailable) this.onStop();
          });

          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Stack({ alignContent: Alignment.Center }) {
              Image($r(`app.media.${this.nextIconName()}`))
                .width(14.5)
                .height(14.5)
                .attributeModifier(readerSvgTint(readerAppColor('TOK_READ_MUTED', this.scheme)))
                .accessibilityLevel('no');
            }
            .width(26)
            .height(26)
            .borderRadius(13)
            .scale(readerPressScale(this.pressedKey === 'next', this.reduceMotion))
            .opacity((this.nextAvailable ? 1 : 0.36) * readerPressOpacity(this.pressedKey === 'next', this.reduceMotion));
          }
          .id(this.nextId)
          .width(26)
          .height(26)
          .padding(0)
          .backgroundColor(Color.Transparent)
          .responseRegion({ x: -9, y: -9, width: 44, height: 44 })
          .enabled(this.actionEnabled && this.nextAvailable)
          .accessibilityText(this.nextAccessibleLabel || (this.mode === 'tts' ? '下一句' : '下一章'))
          .onTouch((event: TouchEvent): void => this.observeButtonTouch(event, 'next', this.actionEnabled && this.nextAvailable))
          .onClick((): void => {
            if (this.actionEnabled && this.nextAvailable) this.onNext();
          });
        }
        .alignItems(VerticalAlign.Center)
        .flexShrink(0);
      }
      .width('100%')
      .height('100%')
      .padding({ left: 10, right: 10 })
      .alignItems(VerticalAlign.Center);

      if (!this.idle) {
        Stack({ alignContent: Alignment.Start }) {
          Row()
            .width('100%')
            .height(2.5)
            .backgroundColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.scheme));
          Row()
            .width(`${Math.max(4, Math.min(100, Math.round(this.progressPercent)))}%`)
            .height(2.5)
            .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme));
        }
        .width('100%')
        .height(2.5)
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no');
      }
    }
    .width('100%')
    .height(READER_ISLAND_C1_STRIP_HEIGHT)
    .borderRadius(16)
    .clip(true)
    .backgroundColor(this.frosted ?
      readerFrostedInnerSurfaceColor('emphasis', this.scheme) :
      readerAppColor('TOK_READ_STRIP', this.scheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) });
  }
}

/**
 * 50vp warm ceramic single-line slider bar for interval (autoPage) and rate (TTS).
 */
@Component
export struct ReaderIslandTealSliderRow {
  @Prop scheme: string = 'day';
  @Prop frosted: boolean = false;
  @Prop label: string = '';
  @Prop readout: string = '';
  @Prop readoutWidth: number = 42;
  @Prop value: number = 0;
  @Prop min: number = 0;
  @Prop max: number = 10;
  @Prop step: number = 1;
  @Prop enabledInput: boolean = true;
  @Prop sliderId: string = '';
  @Prop accessibleLabel: string = '';
  onSliderChange: (value: number, mode: SliderChangeMode) => void = (_value: number, _mode: SliderChangeMode): void => {};

  private readonly paperMaterial: ReaderPaperMaterial = new ReaderPaperMaterial();

  build() {
    Row({ space: 10 }) {
      Stack({ alignContent: Alignment.Center }) {
        Image($r(`app.media.${this.scheme === 'night' ? 'reader_c1_waveline_theme_night' : 'reader_c1_waveline'}`))
          .width(15)
          .height(15)
          .attributeModifier(readerSvgTint(readerAppColor('TOK_READ_PRIMARY', this.scheme)))
          .accessibilityLevel('no');
      }
      .width(30)
      .height(30)
      .borderRadius(9)
      .backgroundColor(readerAppColor('TOK_READ_CIRCLE', this.scheme))
      .flexShrink(0)
      .accessibilityLevel('no');

      Text(this.label)
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
        .fontWeight(FontWeight.Medium)
        .fontSize(12.5)
        .lineHeight('17fp')
        .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .flexShrink(0);

      Slider({
        value: this.value,
        min: this.min,
        max: this.max,
        step: this.step,
        style: SliderStyle.OutSet,
        direction: Axis.Horizontal,
        reverse: false,
      })
        .id(this.sliderId)
        .layoutWeight(1)
        .height(34)
        .trackThickness(5)
        .blockSize({ width: 17, height: 17 })
        .blockColor(readerAppColor('TOK_READ_ELEVATED', this.scheme))
        .blockBorderColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
        .blockBorderWidth(2.5)
        .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
        .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.scheme))
        .showSteps(false)
        .showTips(false)
        .enableHapticFeedback(false)
        .attributeModifier(this.paperMaterial)
        .responseRegion({ x: 0, y: -5, width: '100%', height: 44 })
        .enabled(this.enabledInput)
        .accessibilityText(this.accessibleLabel || this.label)
        .onChange((value: number, mode: SliderChangeMode): void => this.onSliderChange(value, mode));

      Text(this.readout)
        .width(this.readoutWidth)
        .textAlign(TextAlign.End)
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
        .fontWeight(FontWeight.Medium)
        .fontSize(12)
        .lineHeight('16fp')
        .fontFeature('"tnum" 1')
        .fontColor(readerAppColor('TOK_READ_MUTED', this.scheme))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .flexShrink(0);
    }
    .width('100%')
    .height(READER_ISLAND_REFINED_ROW_HEIGHT)
    .padding({ left: 12, right: 12 })
    .borderRadius(14)
    .backgroundColor(this.frosted ?
      readerFrostedInnerSurfaceColor('emphasis', this.scheme) :
      readerAppColor('TOK_READ_STRIP', this.scheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
    .alignItems(VerticalAlign.Center);
  }
}

/**
 * 50vp warm ceramic timer cycle + "More ›" drawer trigger row.
 */
@Component
export struct ReaderIslandTimerMoreRow {
  @Prop scheme: string = 'day';
  @Prop frosted: boolean = false;
  @Prop timerText: string = '关闭';
  @Prop moreText: string = '更多配置';
  @Prop enabledInput: boolean = true;
  @Prop timerEnabledInput: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop timerButtonId: string = '';
  @Prop moreButtonId: string = '';
  onCycleTimer: () => void = (): void => {};
  onOpenMore: () => void = (): void => {};

  @State private pressedKey: string = '';
  private pressedPointer: number = -1;

  aboutToDisappear(): void {
    this.pressedKey = '';
    this.pressedPointer = -1;
  }

  private observeTouch(event: TouchEvent, key: string, enabled: boolean): void {
    if (this.pressedKey.length > 0 && this.pressedKey !== key) return;
    const next = readerPressPointer(event, this.pressedPointer, enabled);
    if (next === this.pressedPointer) return;
    this.pressedPointer = next;
    this.pressedKey = next < 0 ? '' : key;
  }

  build() {
    Row({ space: 8 }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 8 }) {
          Stack({ alignContent: Alignment.Center }) {
            Image($r(`app.media.${this.scheme === 'night' ? 'reader_auto_full_clock_theme_night' : 'reader_auto_full_clock'}`))
              .width(15)
              .height(15)
              .attributeModifier(readerSvgTint(readerAppColor('TOK_READ_PRIMARY', this.scheme)))
              .accessibilityLevel('no');
          }
          .width(30)
          .height(30)
          .borderRadius(9)
          .backgroundColor(readerAppColor('TOK_READ_CIRCLE', this.scheme))
          .flexShrink(0)
          .accessibilityLevel('no');

          Row({ space: 4 }) {
            Text(`定时 · ${this.timerText}`)
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
              .fontWeight(FontWeight.Medium)
              .fontSize(11.5)
              .lineHeight('16fp')
              .fontFeature('"tnum" 1')
              .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis });

            Image($r(`app.media.${this.scheme === 'night' ? 'reader_chevron_down_theme_night' : 'reader_chevron_down'}`))
              .width(12)
              .height(12)
              .attributeModifier(readerSvgTint(readerAppColor('TOK_READ_INK', this.scheme)))
              .flexShrink(0)
              .accessibilityLevel('no');
          }
          .height(30)
          .padding({ left: 10, right: 10 })
          .borderRadius(15)
          .backgroundColor(readerAppColor('TOK_READ_PILL', this.scheme))
          .alignItems(VerticalAlign.Center);
        }
        .alignItems(VerticalAlign.Center)
        .scale(readerPressScale(this.pressedKey === 'timer', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressedKey === 'timer', this.reduceMotion));
      }
      .id(this.timerButtonId)
      .height(30)
      .padding(0)
      .backgroundColor(Color.Transparent)
      .responseRegion({ x: 0, y: -7, width: '100%', height: 44 })
      .enabled(this.timerEnabledInput)
      .accessibilityText(`定时停止，当前${this.timerText}，点击切换`)
      .onTouch((event: TouchEvent): void => this.observeTouch(event, 'timer', this.timerEnabledInput))
      .onClick((): void => {
        if (this.timerEnabledInput) this.onCycleTimer();
      });

      Blank().layoutWeight(1);

      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 2 }) {
          Text(this.moreText)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
            .fontWeight(FontWeight.Bold)
            .fontSize(11.5)
            .lineHeight('16fp')
            .fontColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis });

          Image($r(`app.media.${this.scheme === 'night' ? 'reader_chevron_right_theme_night' : 'reader_chevron_right'}`))
            .width(12)
            .height(12)
            .attributeModifier(readerSvgTint(readerAppColor('TOK_READ_PRIMARY', this.scheme)))
            .flexShrink(0)
            .accessibilityLevel('no');
        }
        .height(30)
        .padding({ left: 12, right: 10 })
        .borderRadius(15)
        .backgroundColor(readerAppColor('TOK_READ_CIRCLE', this.scheme))
        .alignItems(VerticalAlign.Center)
        .scale(readerPressScale(this.pressedKey === 'more', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressedKey === 'more', this.reduceMotion));
      }
      .id(this.moreButtonId)
      .height(30)
      .padding(0)
      .backgroundColor(Color.Transparent)
      .responseRegion({ x: 0, y: -7, width: '100%', height: 44 })
      .enabled(this.enabledInput)
      .accessibilityText(this.moreText)
      .onTouch((event: TouchEvent): void => this.observeTouch(event, 'more', this.enabledInput))
      .onClick((): void => {
        if (this.enabledInput) this.onOpenMore();
      });
    }
    .width('100%')
    .height(READER_ISLAND_REFINED_ROW_HEIGHT)
    .padding({ left: 12, right: 12 })
    .borderRadius(14)
    .backgroundColor(this.frosted ?
      readerFrostedInnerSurfaceColor('emphasis', this.scheme) :
      readerAppColor('TOK_READ_STRIP', this.scheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
    .alignItems(VerticalAlign.Center);
  }
}

/**
 * Unified 32vp pill stepper: `A- | 18px | A+` or `− | 1.8 | +`.
 */
@Component
export struct ReaderIslandCapsuleStepper {
  @Prop scheme: string = 'day';
  @Prop valueLabel: string = '';
  @Prop minusLabel: string = '−';
  @Prop plusLabel: string = '+';
  @Prop minusAvailable: boolean = true;
  @Prop plusAvailable: boolean = true;
  @Prop enabledInput: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop minusId: string = '';
  @Prop valueId: string = '';
  @Prop plusId: string = '';
  @Prop minusAccessibleLabel: string = '减少';
  @Prop plusAccessibleLabel: string = '增加';
  onMinus: () => void = (): void => {};
  onPlus: () => void = (): void => {};

  @State private pressedKey: string = '';
  private pressedPointer: number = -1;

  aboutToDisappear(): void {
    this.pressedKey = '';
    this.pressedPointer = -1;
  }

  private observeTouch(event: TouchEvent, key: string, ready: boolean): void {
    if (this.pressedKey.length > 0 && this.pressedKey !== key) return;
    const next = readerPressPointer(event, this.pressedPointer, ready);
    if (next === this.pressedPointer) return;
    this.pressedPointer = next;
    this.pressedKey = next < 0 ? '' : key;
  }

  build() {
    Row({ space: 0 }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Stack({ alignContent: Alignment.Center }) {
          Text(this.minusLabel)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
            .fontWeight(FontWeight.Medium)
            .fontSize(12)
            .lineHeight('16fp')
            .fontColor(readerAppColor(this.minusAvailable ? 'TOK_READ_INK' : 'TOK_READ_UNREAD', this.scheme))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }
        .width(32)
        .height(32)
        .scale(readerPressScale(this.pressedKey === 'minus', this.reduceMotion))
        .opacity((this.minusAvailable ? 1 : 0.4) * readerPressOpacity(this.pressedKey === 'minus', this.reduceMotion));
      }
      .id(this.minusId)
      .width(32)
      .height(32)
      .padding(0)
      .backgroundColor(Color.Transparent)
      .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
      .enabled(this.enabledInput && this.minusAvailable)
      .accessibilityText(this.minusAccessibleLabel)
      .onTouch((event: TouchEvent): void => this.observeTouch(event, 'minus', this.enabledInput && this.minusAvailable))
      .onClick((): void => {
        if (this.enabledInput && this.minusAvailable) this.onMinus();
      });

      Row()
        .width(0.5)
        .height(16)
        .backgroundColor(readerAppColor('TOK_LINE', this.scheme))
        .accessibilityLevel('no');

      Text(this.valueLabel)
        .id(this.valueId)
        .constraintSize({ minWidth: 48 })
        .padding({ left: 6, right: 6 })
        .textAlign(TextAlign.Center)
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
        .fontWeight(FontWeight.Bold)
        .fontSize(11.5)
        .lineHeight('16fp')
        .fontFeature('"tnum" 1')
        .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis });

      Row()
        .width(0.5)
        .height(16)
        .backgroundColor(readerAppColor('TOK_LINE', this.scheme))
        .accessibilityLevel('no');

      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Stack({ alignContent: Alignment.Center }) {
          Text(this.plusLabel)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
            .fontWeight(FontWeight.Medium)
            .fontSize(12)
            .lineHeight('16fp')
            .fontColor(readerAppColor(this.plusAvailable ? 'TOK_READ_INK' : 'TOK_READ_UNREAD', this.scheme))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }
        .width(32)
        .height(32)
        .scale(readerPressScale(this.pressedKey === 'plus', this.reduceMotion))
        .opacity((this.plusAvailable ? 1 : 0.4) * readerPressOpacity(this.pressedKey === 'plus', this.reduceMotion));
      }
      .id(this.plusId)
      .width(32)
      .height(32)
      .padding(0)
      .backgroundColor(Color.Transparent)
      .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
      .enabled(this.enabledInput && this.plusAvailable)
      .accessibilityText(this.plusAccessibleLabel)
      .onTouch((event: TouchEvent): void => this.observeTouch(event, 'plus', this.enabledInput && this.plusAvailable))
      .onClick((): void => {
        if (this.enabledInput && this.plusAvailable) this.onPlus();
      });
    }
    .height(32)
    .borderRadius(16)
    .backgroundColor(readerAppColor('TOK_READ_ELEVATED', this.scheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
    .alignItems(VerticalAlign.Center)
    .clip(true);
  }
}
