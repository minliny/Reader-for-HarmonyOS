import { LengthMetrics } from '@kit.ArkUI';
import {
  readerTtsControlAccessibilityDescription,
  readerTtsControlEnabledOpacity,
  readerTtsTimerControlAccessibilityText,
} from '../presentation/ReaderControlState';
import { readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerScaledBarHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { READER_ISLAND_PLAYBACK_TARGET, readerPlaybackStripShowsBadge } from './ReaderControlLayout';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
} from '../../../ui/foundation/ReaderFontFamilies';
import { ReaderPaperMaterial } from '../../../ui/foundation/ReaderPaperMaterial';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAnimatePress, ReaderDelayedRowPress, readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerFrostedInnerSurfaceColor, readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
export const READER_ISLAND_C1_STRIP_HEIGHT = 76;
export const READER_ISLAND_REFINED_ROW_HEIGHT = 50;

type IslandPlaybackAction = 'previous' | 'toggle' | 'stop' | 'next';

@Component
struct ReaderIslandPlaybackControlButton {
  @Prop scheme: string = 'day';
  @Prop kind: IslandPlaybackAction = 'toggle';
  @Prop controlId: string = '';
  @Prop label: string = '';
  @Prop available: boolean = true;
  @Prop playing: boolean = false;
  @Prop idle: boolean = true;
  @Prop actionEnabled: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop pressed: boolean = false;
  onControlTouch: (event: TouchEvent) => void = (_event: TouchEvent): void => {};
  onAction: () => void = (): void => {};

  private icon(): Resource {
    if (this.kind === 'previous') return readerUiSymbol('chevronLeft');
    if (this.kind === 'next') return readerUiSymbol('chevronRight');
    if (this.playing) return readerUiSymbol('pause');
    return readerUiSymbol('play');
  }

  private controlSize(): number { return this.kind === 'toggle' ? 42 : this.kind === 'stop' ? 28 : 26; }

  private playColor(token: 'TOK_READ_PLAY_START' | 'TOK_READ_PLAY_END'): ResourceColor {
    const color = readerAppColor(token, this.scheme);
    return this.pressed && this.actionEnabled && this.available ?
      new ReaderPressFeedback(color, this.scheme, 0, 0, true, true, false).pressedSurface() : color;
  }

  private controlOpacity(): number {
    return readerTtsControlEnabledOpacity(this.available);
  }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Stack({ alignContent: Alignment.Center }) {
        if (this.kind === 'stop') {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('stop'), iconSize: 12,
            iconColor: readerAppColor('TOK_READ_CLAY_SQ', this.scheme),
          });
        } else {
          ReaderSymbolIcon({
            symbol: this.icon(),
            iconSize: this.kind === 'toggle' ? 17.5 : 14.5,
            iconColor: readerAppColor(this.kind === 'toggle' ? 'TOK_ON_PRIMARY' : 'TOK_READ_INK', this.scheme),
          });
        }
      }.width(this.controlSize()).height(this.controlSize())
        .border({ width: this.kind === 'toggle' ? 0.5 : 0, color: readerAppColor('app.tts.transportHighlight', this.scheme) })
        .borderRadius(this.controlSize() / 2)
        .attributeModifier(new ReaderPressFeedback(this.kind === 'stop' ?
          readerAppColor('TOK_READ_CLAY_DOT', this.scheme) : Color.Transparent, this.scheme,
          this.controlSize() / 2, this.controlSize() / 2, this.actionEnabled && this.available, this.pressed, false))
        .linearGradient(this.kind === 'toggle' ? { angle: 155,
          colors: [[this.playColor('TOK_READ_PLAY_START'), 0], [this.playColor('TOK_READ_PLAY_END'), 1]] } : undefined)
        .shadow(this.kind === 'toggle' ? readerSurfaceElevation('popover', this.scheme) : undefined)
        .scale(readerPressScale(this.pressed, this.reduceMotion))
        .opacity(this.controlOpacity() * readerPressOpacity(this.pressed, this.reduceMotion))
        .animation(readerPressAnimation(this.reduceMotion));
    }.id(this.controlId.length > 0 ? this.controlId : undefined).width(READER_ISLAND_PLAYBACK_TARGET).height(READER_ISLAND_PLAYBACK_TARGET)
      .padding(0).backgroundColor(Color.Transparent)
      .enabled(this.available).accessibilityText(this.label)
      .accessibilityDescription(readerTtsControlAccessibilityDescription(this.available))
      .accessibilitySelected(this.kind === 'toggle' ? this.playing : false)
      .hitTestBehavior(this.actionEnabled ? HitTestMode.Default : HitTestMode.None)
      .onTouch(this.onControlTouch)
      .onClick((): void => { if (this.actionEnabled && this.available) this.onAction(); });
  }
}

/**
 * 76vp warm ceramic C1 playback strip shared by AutoPage and TTS quick island views.
 * Preserves exact 76vp height for 380ms capsule launch source measurement.
 */
@Component
export struct ReaderIslandC1PlaybackStrip {
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  @State private stripWidth: number = 0;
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
  @Prop pulseHigh: boolean = false;
  onPulseVisibleChange: (visible: boolean) => void = (_visible: boolean): void => {};
  onPrevious: () => void = (): void => {};
  onToggle: () => void = (): void => {};
  onStop: () => void = (): void => {};
  onNext: () => void = (): void => {};

  @Prop @Watch('resetPress') scrollable: boolean = false;
  @Prop @Watch('resetPress') scrollStartRevision: number = 0;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  private pressedPointer: number = -1;

  aboutToDisappear(): void { this.resetPress(); }

  private resetPress(): void {
    this.rowPress.cancel();
    this.pressedKey = '';
    this.pressedPointer = -1;
  }

  private showsBadge(): boolean {
    return readerPlaybackStripShowsBadge(this.stripWidth, this.fontScale);
  }

  private badgeSymbol(): Resource {
    return this.mode === 'tts' ? readerUiSymbol('headphones') : readerUiSymbol('autoPage');
  }

  private observeButtonTouch(event: TouchEvent, key: string, ready: boolean): void {
    if (this.scrollable) { this.rowPress.observe(event, key, ready); return; }
    if (this.pressedKey.length > 0 && this.pressedKey !== key) return;
    const next = readerPressPointer(event, this.pressedPointer, ready);
    if (next === this.pressedPointer) return;
    this.pressedPointer = next;
    this.pressedKey = next < 0 ? '' : key;
  }

  build() {
    Stack({ alignContent: Alignment.BottomStart }) {
      Row({ space: this.showsBadge() ? 8 : 4 }) {
        Row({ space: 8 }) {
          if (this.showsBadge()) {
            Row()
              .width(2.5)
              .height(34)
              .borderRadius(1.25)
              .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
              .opacity(this.playing ? 1 : 0.72)
              .flexShrink(0)
              .accessibilityLevel('no');

            Stack({ alignContent: Alignment.Center }) {
              if (this.mode === 'tts' && this.playing) {
                Row({ space: 2 }) {
                  Row().width(2).height(7).borderRadius(1).backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme));
                  Row().width(2).height(13).borderRadius(1).backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme));
                  Row().width(2).height(9).borderRadius(1).backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme));
                  Row().width(2).height(11).borderRadius(1).backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme));
                }.alignItems(VerticalAlign.Bottom).accessibilityLevel('no');
              } else {
                ReaderSymbolIcon({
                  symbol: this.badgeSymbol(), iconSize: 16,
                  iconColor: readerAppColor('TOK_READ_PRIMARY', this.scheme),
                });
              }
            }
            .width(34)
            .height(34)
            .borderRadius(10)
            .backgroundColor(readerAppColor('TOK_READ_CIRCLE', this.scheme))
            .flexShrink(0)
            .accessibilityLevel('no');
          }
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
              if (this.playing || !this.idle) {
                Row().width(6).height(6).borderRadius(3).flexShrink(0).accessibilityLevel('no')
                  .backgroundColor(readerAppColor(this.playing ? 'TOK_READ_PRIMARY' : 'TOK_READ_UNREAD', this.scheme))
                  .scale(this.mode === 'autoPage' && this.playing ?
                    { x: this.pulseHigh ? 1.08 : 0.9, y: this.pulseHigh ? 1.08 : 0.9 } : { x: 1, y: 1 })
                  .opacity(this.mode === 'autoPage' && this.playing && !this.pulseHigh && !this.reduceMotion ? 0.65 : 1)
                  .onVisibleAreaChange([0, 0.01, 1], (visible: boolean, ratio: number): void => {
                    if (this.mode === 'autoPage') this.onPulseVisibleChange(visible && ratio > 0);
                  })
                  .onDisAppear((): void => {
                    if (this.mode === 'autoPage') this.onPulseVisibleChange(false);
                  });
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

        Row() {
          ReaderIslandPlaybackControlButton({
            scheme: this.scheme, kind: 'previous', controlId: this.previousId,
            label: this.previousAccessibleLabel || (this.mode === 'tts' ? '上一句' : '上一章'),
            available: this.previousAvailable, playing: this.playing, idle: this.idle,
            actionEnabled: this.actionEnabled, reduceMotion: this.reduceMotion,
            pressed: this.pressedKey === 'previous',
            onControlTouch: (event: TouchEvent): void => this.observeButtonTouch(event, 'previous', this.actionEnabled && this.previousAvailable),
            onAction: this.onPrevious,
          });
          ReaderIslandPlaybackControlButton({
            scheme: this.scheme, kind: 'toggle', controlId: this.toggleId,
            label: this.toggleAccessibleLabel || (this.playing ? '暂停' : '播放'),
            available: this.toggleAvailable, playing: this.playing, idle: this.idle,
            actionEnabled: this.actionEnabled, reduceMotion: this.reduceMotion,
            pressed: this.pressedKey === 'toggle',
            onControlTouch: (event: TouchEvent): void => this.observeButtonTouch(event, 'toggle', this.actionEnabled && this.toggleAvailable),
            onAction: this.onToggle,
          });
          ReaderIslandPlaybackControlButton({
            scheme: this.scheme, kind: 'stop', controlId: this.stopId,
            label: this.stopAccessibleLabel,
            available: this.stopAvailable, playing: this.playing, idle: this.idle,
            actionEnabled: this.actionEnabled, reduceMotion: this.reduceMotion,
            pressed: this.pressedKey === 'stop',
            onControlTouch: (event: TouchEvent): void => this.observeButtonTouch(event, 'stop', this.actionEnabled && this.stopAvailable),
            onAction: this.onStop,
          });
          ReaderIslandPlaybackControlButton({
            scheme: this.scheme, kind: 'next', controlId: this.nextId,
            label: this.nextAccessibleLabel || (this.mode === 'tts' ? '下一句' : '下一章'),
            available: this.nextAvailable, playing: this.playing, idle: this.idle,
            actionEnabled: this.actionEnabled, reduceMotion: this.reduceMotion,
            pressed: this.pressedKey === 'next',
            onControlTouch: (event: TouchEvent): void => this.observeButtonTouch(event, 'next', this.actionEnabled && this.nextAvailable),
            onAction: this.onNext,
          });
        }.alignItems(VerticalAlign.Center).flexShrink(0);
      }
      .width('100%')
      .height('100%')
      .padding({ left: this.showsBadge() ? 10 : 6, right: this.showsBadge() ? 10 : 4 })
      .alignItems(VerticalAlign.Center);

      if (!this.idle && this.progressPercent >= 0) {
        Stack({ alignContent: Alignment.Start }) {
          Row()
            .width('100%')
            .height(2.5)
            .backgroundColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.scheme));
          Row()
            .width(`${Math.max(this.mode === 'tts' ? 4 : 0, Math.min(100, Math.round(this.progressPercent)))}%`)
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
    .onAreaChange((_old: Area, area: Area): void => {
      const width = readerPageAreaLength(area.width);
      this.stripWidth = Number.isFinite(width) ? width : 0;
    })
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
    .borderRadius(16)
    .clip(true)
    .backgroundColor(this.frosted ?
      readerFrostedInnerSurfaceColor('emphasis', this.scheme) :
      readerAppColor('TOK_READ_STRIP', this.scheme));
  }
}

/**
 * The quick island scrolls when the scaled readout needs its own line above the slider.
 */
@Component
export struct ReaderIslandTealSliderRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @State private rowWidth: number = 0;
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
  @Prop readoutId: string = '';
  @Prop accessibleLabel: string = '';
  onSliderChange: (value: number, mode: SliderChangeMode) => void = (_value: number, _mode: SliderChangeMode): void => {};

  private readonly paperMaterial: ReaderPaperMaterial = new ReaderPaperMaterial();

  private stackedLayout(): boolean {
    return this.systemFontScale >= 1.3 || (this.rowWidth > 0 && this.rowWidth < 290);
  }

  @Builder
  private caption() {
    Text(this.label)
      .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
      .fontWeight(FontWeight.Medium)
      .fontSize(12.5)
      .lineHeight('17fp')
      .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
      .maxLines(1)
      .textOverflow({ overflow: TextOverflow.Ellipsis })
      .flexShrink(0);
  }

  @Builder
  private slider() {
    Slider({
      value: this.value,
      min: this.min,
      max: this.max,
      step: this.step,
      style: SliderStyle.OutSet,
      direction: Axis.Horizontal,
      reverse: false,
    })
      .id(this.sliderId.length > 0 ? this.sliderId : undefined)
      .layoutWeight(this.stackedLayout() ? 0 : 1)
      .width(this.stackedLayout() ? '100%' : undefined)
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
      .hitTestBehavior(this.enabledInput ? HitTestMode.Default : HitTestMode.None)
      .accessibilityText(this.accessibleLabel || this.label)
      .onChange((value: number, mode: SliderChangeMode): void => {
        if (this.enabledInput) this.onSliderChange(value, mode);
      });
  }

  @Builder
  private valueLabel() {
    Text(this.readout)
      .id(this.readoutId.length > 0 ? this.readoutId : undefined)
      .constraintSize({ minWidth: this.readoutWidth })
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

  build() {
    Column({ space: this.stackedLayout() ? 4 : 0 }) {
      if (this.stackedLayout()) {
        Flex({
          wrap: FlexWrap.Wrap,
          justifyContent: FlexAlign.SpaceBetween,
          alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(4) },
        }) {
          this.caption();
          this.valueLabel();
        }.width('100%');
        this.slider();
      } else {
        Row({ space: 10 }) {
          Stack({ alignContent: Alignment.Center }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('waveform'), iconSize: 15,
              iconColor: readerAppColor('TOK_READ_PRIMARY', this.scheme),
            });
          }
          .width(30)
          .height(30)
          .borderRadius(9)
          .backgroundColor(readerAppColor('TOK_READ_CIRCLE', this.scheme))
          .flexShrink(0)
          .accessibilityLevel('no');
          this.caption();
          this.slider();
          this.valueLabel();
        }.width('100%').alignItems(VerticalAlign.Center);
      }
    }
    .width('100%')
    .constraintSize({ minHeight: READER_ISLAND_REFINED_ROW_HEIGHT })
    .justifyContent(FlexAlign.Center)
    .padding({ left: 12, right: 12, top: 6, bottom: 6 })
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
    .borderRadius(14)
    .onAreaChange((_old: Area, area: Area): void => {
      const width = readerPageAreaLength(area.width);
      this.rowWidth = Number.isFinite(width) ? width : 0;
    })
    .backgroundColor(this.frosted ?
      readerFrostedInnerSurfaceColor('emphasis', this.scheme) :
      readerAppColor('TOK_READ_STRIP', this.scheme));
  }
}

/**
 * Keep each timer and more action's entire touch target inside its wrap line.
 */
@Component
export struct ReaderIslandTimerMoreRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop scheme: string = 'day';
  @Prop frosted: boolean = false;
  @Prop timerText: string = '关闭';
  @Prop moreText: string = '更多配置';
  @Prop nativeChrome: boolean = false;
  @Prop enabledInput: boolean = true;
  @Prop timerEnabledInput: boolean = true;
  @Prop timerDomainEnabled: boolean = true;
  @Prop timerAccessibilityLabel: string = '';
  @Prop reduceMotion: boolean = false;
  @Prop timerButtonId: string = '';
  @Prop moreButtonId: string = '';
  onCycleTimer: () => void = (): void => {};
  onOpenMore: () => void = (): void => {};

  @Prop @Watch('resetPress') scrollable: boolean = false;
  @Prop @Watch('resetPress') scrollStartRevision: number = 0;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  private pressedPointer: number = -1;

  aboutToDisappear(): void { this.resetPress(); }

  private resetPress(): void {
    this.rowPress.cancel();
    this.pressedKey = '';
    this.pressedPointer = -1;
  }

  private observeTouch(event: TouchEvent, key: string, enabled: boolean): void {
    if (this.scrollable) { this.rowPress.observe(event, key, enabled); return; }
    if (this.pressedKey.length > 0 && this.pressedKey !== key) return;
    const next = readerPressPointer(event, this.pressedPointer, enabled);
    if (next === this.pressedPointer) return;
    this.pressedPointer = next;
    this.pressedKey = next < 0 ? '' : key;
  }

  private actionHeight(): number {
    return readerScaledBarHeight(30, 16, this.systemFontScale, 5);
  }

  @Builder
  private action(timer: boolean) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 8 }) {
        if (timer && this.systemFontScale < 1.6) {
          Stack({ alignContent: Alignment.Center }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('clock'), iconSize: 15,
              iconColor: readerAppColor('TOK_READ_PRIMARY', this.scheme),
            });
          }.width(30).height(30).borderRadius(9).backgroundColor(readerAppColor('TOK_READ_CIRCLE', this.scheme))
            .flexShrink(0).accessibilityLevel('no');
        }
        Row({ space: timer ? 4 : 2 }) {
          Text(timer ? `定时 · ${this.timerText}` : this.moreText)
            .fontFamily(timer ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_BOLD)
            .fontWeight(timer ? FontWeight.Medium : FontWeight.Bold)
            .fontSize(11.5).lineHeight('16fp').fontFeature('"tnum" 1')
            .fontColor(readerAppColor(timer ? 'TOK_READ_INK' : 'TOK_READ_PRIMARY', this.scheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).flexShrink(1);
          ReaderSymbolIcon({
            symbol: timer ? readerUiSymbol('chevronDown') : readerMoreSymbol(this.nativeChrome), iconSize: 12,
            iconColor: readerAppColor(timer ? 'TOK_READ_INK' : 'TOK_READ_PRIMARY', this.scheme),
            presentation: timer ? 'system' : readerMorePresentation(this.nativeChrome),
          });
        }.height(this.actionHeight()).padding({ left: timer ? 10 : 12, right: 10 }).borderRadius(this.actionHeight() / 2)
          .attributeModifier(new ReaderPressFeedback(readerAppColor(timer ? 'TOK_READ_PILL' : 'TOK_READ_CIRCLE', this.scheme),
            this.scheme, this.actionHeight() / 2, this.actionHeight() / 2,
            timer ? (this.timerEnabledInput && this.timerDomainEnabled) : this.enabledInput,
            this.pressedKey === (timer ? 'timer' : 'more'), false))
          .animation(readerPressAnimation(this.reduceMotion))
          .alignItems(VerticalAlign.Center);
      }.alignItems(VerticalAlign.Center)
        .scale(readerPressScale(this.pressedKey === (timer ? 'timer' : 'more'), this.reduceMotion))
        .opacity(readerPressOpacity(
          this.pressedKey === (timer ? 'timer' : 'more'),
          this.reduceMotion,
          timer ? readerTtsControlEnabledOpacity(this.timerDomainEnabled) : 1,
        ))
        .animation(readerPressAnimation(this.reduceMotion));
    }.id((timer ? this.timerButtonId : this.moreButtonId).length > 0 ? (timer ? this.timerButtonId : this.moreButtonId) : undefined).height(this.actionHeight()).padding(0)
      .constraintSize({ maxWidth: '100%' })
      .margin({ top: 7, bottom: 7 }).backgroundColor(Color.Transparent)
      .responseRegion(readerActionTouchRegion('100%', this.actionHeight()))
      .enabled(timer ? this.timerDomainEnabled : true)
      .hitTestBehavior((timer ? this.timerEnabledInput : this.enabledInput) ? HitTestMode.Default : HitTestMode.None)
      .accessibilityText(timer
        ? (this.timerAccessibilityLabel || readerTtsTimerControlAccessibilityText(this.timerText, this.timerDomainEnabled))
        : this.moreText)
      .accessibilityDescription(timer ? readerTtsControlAccessibilityDescription(this.timerDomainEnabled, '停止后可调整') : '')
      .onTouch((event: TouchEvent): void => this.observeTouch(event, timer ? 'timer' : 'more',
        timer ? (this.timerEnabledInput && this.timerDomainEnabled) : this.enabledInput))
      .onClick((): void => {
        if (timer) {
          if (this.timerEnabledInput && this.timerDomainEnabled) this.onCycleTimer();
        } else if (this.enabledInput) this.onOpenMore();
      });
  }

  build() {
    Flex({
      wrap: FlexWrap.Wrap,
      justifyContent: FlexAlign.SpaceBetween,
      alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(4) },
    }) {
      this.action(true);
      this.action(false);
    }.width('100%').constraintSize({ minHeight: READER_ISLAND_REFINED_ROW_HEIGHT })
      .padding({ left: 12, right: 12, top: 2, bottom: 2 })
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
      .borderRadius(14)
      .backgroundColor(this.frosted ? readerFrostedInnerSurfaceColor('emphasis', this.scheme) :
        readerAppColor('TOK_READ_STRIP', this.scheme));
  }
}
