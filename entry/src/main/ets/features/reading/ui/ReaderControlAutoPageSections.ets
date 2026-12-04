import { PathShape } from '@ohos.arkui.shape';
import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../common/HarmonyCapabilityPolicy';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPaperMaterial } from '../../../ui/foundation/ReaderPaperMaterial';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE,
  TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL,
  TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META,
  TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE,
  TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL,
  TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL,
  TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE,
  TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL,
  TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL,
  TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY,
  TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY,
  TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META,
  TYPE_READER_AUTO_SPEED_LABEL_FULL,
  TYPE_READER_AUTO_SPEED_LABEL_QUICK,
  TYPE_READER_AUTO_SPEED_VALUE_FULL,
  TYPE_READER_AUTO_SPEED_VALUE_QUICK,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  READER_AUTO_PAGE_FULL_MAX_MINUTES,
  READER_AUTO_PAGE_FULL_MAX_SECONDS,
  READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_MINUTES,
  READER_AUTO_PAGE_FULL_MIN_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
} from './ReaderAutoPageFullState';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import { readerControlLerp, type ReaderControlActorFrame } from './ReaderControlActorGeometry';
import {
  readerControlAutoPageTimerValue,
  readerControlAutoPageTransportResponse,
  type ReaderAutoPageIslandTransport,
} from './ReaderControlAutoPageHelpers';
import {
  sampleReaderControlAutoPage,
  type ReaderControlAutoPageFrame,
} from './ReaderControlPlaybackGeometry';
import type { ReaderControlForm } from './ReaderControlSessionState';
import { ReaderControlTimerWheel } from './ReaderControlTimerWheel';

@Component
export struct ReaderControlAutoPageControlSection {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerReduceMotion') private reducedMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop sourceDetached: boolean = false;
  @Prop form: ReaderControlForm = 'quick';
  @Prop status: ReaderAutoPageStatus = 'stopped';
  @Prop headerMetaText: string = '';
  @Prop canPreviousChapter: boolean = false;
  @Prop canNextChapter: boolean = false;
  @Prop runningPulseHigh: boolean = false;
  @Prop pValue: number = 0;
  @Prop sharedInputReady: boolean = true;
  @Prop sectionInnerWidth: number = 278;
  @Prop controlContentTop: number = 32.3906;
  @Prop controlContentHeight: number = 62;
  @Prop chapterLabelWidth: number = 27;
  @Prop chapterLabelHeight: number = 9;
  @Prop runningLabelWidth: number = 36;
  @Prop runningLabelHeight: number = 9;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop fullOnlyScrollY: number = 0;
  @Prop sharedScrollY: number = 0;
  @Prop actorIdValue: string = '';
  @Prop frameData: ReaderControlAutoPageFrame = sampleReaderControlAutoPage(0, 286);

  controlClipShape?: PathShape;

  onPulseVisibleChange: (visible: boolean) => void = (_visible: boolean): void => {};
  onPreviousChapter: () => void = (): void => {};
  onToggleRunning: () => void = (): void => {};
  onStop: () => void = (): void => {};
  onNextChapter: () => void = (): void => {};
  onMeasureActor: (area: Area) => void = (_area: Area): void => {};
  onReportActorVisible: (visible: boolean, ratio: number) => void = (_visible: boolean, _ratio: number): void => {};

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  private transportResponse(kind: ReaderAutoPageIslandTransport): Rectangle {
    return readerControlAutoPageTransportResponse(this.frameData, this.sectionInnerWidth, this.controlContentHeight, kind);
  }

  private chapterActor(previous: boolean): ReaderControlActorFrame {
    return previous ? this.frameData.previous : this.frameData.next;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.controlHeader();
      Stack({ alignContent: Alignment.TopStart }) {
        this.chapterButton(true);
        this.runningButton();
        this.stopButton();
        this.chapterButton(false);
      }.width(this.sectionInnerWidth).height(this.controlContentHeight)
        .position({ x: 4, y: this.controlContentTop })
        .translate({ y: this.sharedScrollY })
        .opacity(this.contentOpacity).blur(this.contentBlur)
        .clipShape(this.controlClipShape);
    }.width(this.frameData.control.width).height(this.frameData.control.height)
      .backgroundColor(this.sourceOnly === 'full' ? Color.Transparent :
        this.isFrostedInner() ? readerFrostedInnerSurfaceColor('soft', this.appScheme) : readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
      .border({ width: this.sourceOnly === 'full' ? 0 : TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
      .borderRadius(8)
      .opacity(this.sourceDetached && this.form === 'full' ? 0 : 1)
      .id(this.actorIdValue).onAreaChange((_old: Area, area: Area): void => this.onMeasureActor(area))
      .onVisibleAreaChange([0, 0.01, 1], (visible: boolean, ratio: number): void => this.onReportActorVisible(visible, ratio));
  }

  @Builder
  private controlHeader() {
    Row() {
      Text('自动翻页控制').layoutWeight(1)
        .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE.fontFamily)
        .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE.fontWeight)
        .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      Row().width(6).height(6).borderRadius(3).margin({ right: 5 })
        .backgroundColor(readerAppColor(this.status === 'running' ? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this.appScheme))
        .scale({ x: this.runningPulseHigh ? 1.05 : .9, y: this.runningPulseHigh ? 1.05 : .9 })
        .opacity(this.status === 'stopped' ? 0 : this.runningPulseHigh || this.reducedMotion ? 1 : .6)
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None)
        .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => {
          this.onPulseVisibleChange(visible && ratio > 0);
        });
      if (this.headerMetaText.length > 0) {
        Text(this.headerMetaText)
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META.fontFamily as string)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META.fontSizeFp)
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme));
      }
    }.width(this.frameData.controlHeader.width).height(this.frameData.controlHeader.height).alignItems(VerticalAlign.Center)
      .position({ x: this.frameData.controlHeader.x, y: this.frameData.controlHeader.y })
      .translate({ y: this.fullOnlyScrollY })
      .opacity(this.frameData.controlHeader.opacity * this.contentOpacity).blur(this.contentBlur)
      .hitTestBehavior(HitTestMode.None);
  }

  @Builder
  private chapterButton(previous: boolean) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Stack({ alignContent: Alignment.TopStart }) {
        Stack({ alignContent: Alignment.TopStart }) {
          Image($r(previous ? (this.appScheme === 'night' ? 'app.media.reader_auto_full_chevron_left_theme_night' : 'app.media.reader_auto_full_chevron_left') : (this.appScheme === 'night' ? 'app.media.reader_auto_full_chevron_right_theme_night' : 'app.media.reader_auto_full_chevron_right')))
            .width(16).height(16).position({ x: 3, y: 5.5 });
          Image($r(previous ? (this.appScheme === 'night' ? 'app.media.reader_auto_full_chevron_left_theme_night' : 'app.media.reader_auto_full_chevron_left') : (this.appScheme === 'night' ? 'app.media.reader_auto_full_chevron_right_theme_night' : 'app.media.reader_auto_full_chevron_right')))
            .width(16).height(16).position({ x: 8, y: 5.5 });
        }.width(27).height(27).backgroundColor(this.isFrostedInner() ?
          readerFrostedInnerSurfaceColor('elevated', this.appScheme) : readerAppColor('TOK_READ_ELEVATED', this.appScheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
          .borderRadius(8).position({ x: (this.chapterActor(previous).width - 27) / 2, y: 5 });
        Text(previous ? '上一章' : '下一章').width(this.chapterLabelWidth)
          .height(this.chapterLabelHeight)
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.fontFamily)
          .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.fontWeight)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .textAlign(TextAlign.Center).position({
            x: this.chapterLabelWidth > 27 ? Math.max(0, (this.chapterActor(previous).width - this.chapterLabelWidth) / 2) : 22.5,
            y: 39,
          });
      }.width('100%').height('100%').accessibilityLevel('no-hide-descendants');
    }.width(this.chapterActor(previous).width).height(this.chapterActor(previous).height)
      .padding(0).backgroundColor(Color.Transparent).borderRadius(0).clip(false)
      .position({ x: this.chapterActor(previous).x, y: this.chapterActor(previous).y })
      .responseRegion(this.transportResponse(previous ? 'previous' : 'next'))
      .opacity((previous ? this.canPreviousChapter : this.canNextChapter) ? 1 : 0.4)
      .attributeModifier(new ReaderActionAccessibility(previous ? '上一章' : '下一章',
        (previous ? this.canPreviousChapter : this.canNextChapter), false, true, undefined, 'nativeButton'))
      .onClick((): void => {
        if (!this.sharedInputReady) return;
        if (previous && this.canPreviousChapter) this.onPreviousChapter();
        else if (!previous && this.canNextChapter) this.onNextChapter();
      });
  }

  @Builder
  private runningButton() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Stack({ alignContent: Alignment.TopStart }) {
        Stack({ alignContent: Alignment.Center }) {
          Image($r(this.status === 'running' ? (this.appScheme === 'night' ? 'app.media.reader_session_pause_theme_night' : 'app.media.reader_session_pause') : (this.appScheme === 'night' ? 'app.media.reader_auto_full_play_theme_night' : 'app.media.reader_auto_full_play')))
            .width(20).height(20);
        }.width(this.frameData.playIcon.width).height(this.frameData.playIcon.height)
          .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme)).borderRadius(16)
          .position({ x: this.frameData.playIcon.x, y: this.frameData.playIcon.y });
        // 1939:803 is static inside its parent. The -31.492/-2.5 track belongs
        // to 1939:801 above, not this label (the previous Full adapter mixed them).
        Text('自动翻页').width(this.runningLabelWidth).height(this.runningLabelHeight)
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.fontFamily)
          .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.fontWeight)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).textAlign(TextAlign.Center).opacity(this.pValue)
          .position({
            x: this.runningLabelWidth > 36 ? Math.max(0, (this.frameData.toggle.width - this.runningLabelWidth) / 2) : 29.4921875,
            y: 39,
          });
      }.width('100%').height('100%').accessibilityLevel('no-hide-descendants');
    }.id(this.sourceOnly === 'none' ? 'reader-control-autopage-transport-toggle' : '')
      .width(this.frameData.toggle.width).height(this.frameData.toggle.height)
      .padding(0).backgroundColor(Color.Transparent).borderRadius(0)
      .position({ x: this.frameData.toggle.x, y: this.frameData.toggle.y }).clip(true)
      .responseRegion(this.transportResponse('toggle'))
      .accessibilityText(this.status === 'running' ? '暂停自动翻页' :
        (this.status === 'paused' ? '继续自动翻页' : '开始自动翻页'))
      .onClick((): void => { if (this.sharedInputReady) this.onToggleRunning(); });
  }

  @Builder
  private stopButton() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Image($r(this.appScheme === 'night' ? 'app.media.reader_auto_full_stop_theme_night' : 'app.media.reader_auto_full_stop'))
        .width(17).height(17).accessibilityLevel('no');
    }.width(this.frameData.stop.width).height(this.frameData.stop.height).padding(0)
      .backgroundColor(this.isFrostedInner() ?
        readerFrostedInnerSurfaceColor('elevated', this.appScheme) : readerAppColor('TOK_READ_ELEVATED', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) }).borderRadius(12)
      .position({ x: this.frameData.stop.x, y: this.frameData.stop.y })
      .responseRegion(this.transportResponse('stop'))
      .enabled(this.status !== 'stopped').opacity(this.status === 'stopped' ? 0.4 : 1)
      .accessibilityText('停止自动翻页').onClick((): void => { if (this.sharedInputReady && this.status !== 'stopped') this.onStop(); });
    Text('停止').width(this.frameData.stopLabel.width).height(this.frameData.stopLabel.height)
      .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.fontFamily)
      .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.fontWeight)
      .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.fontSizeFp))
      .fontColor(readerAppColor('app.control.paint.8C3D36', this.appScheme)).textAlign(TextAlign.Center)
      .position({ x: this.frameData.stopLabel.x, y: this.frameData.stopLabel.y }).hitTestBehavior(HitTestMode.None);
  }
}

@Component
export struct ReaderControlAutoPageTimerSection {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop timerSummaryText: string = '15:00';
  @Prop timerMinutes: number = 15;
  @Prop timerSeconds: number = 0;
  @Prop pValue: number = 0;
  @Prop fullInputReady: boolean = false;
  @Prop hasMinimumProfile: boolean = false;
  @Prop contentWidthValue: number = 286;
  @Prop sectionInnerWidth: number = 278;
  @Prop timerHeight: number = 0;
  @Prop timerX: number = 0;
  @Prop timerY: number = 0;
  @Prop timerOpacity: number = 0;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop fullOnlyScrollY: number = 0;
  @Prop timerTitleHeight: number = 14.4;
  @Prop timerMetaWidth: number = 27.8;
  @Prop timerMetaHeight: number = 12;
  @Prop timerLabelWidth: number = 84;
  @Prop timerLabelHeight: number = 30;
  @Prop timerLabelY: number = 54;
  @Prop timerColonHeight: number = 22;
  @Prop timerPickerX: number = 115;
  @Prop timerPickerY: number = 12;
  @Prop wheelWidth: number = 44;
  @Prop wheelRowHeight: number = 44;
  @Prop wheelUnitHeight: number = 8;

  onTimerStep: (minutes: boolean, delta: number) => void = (_minutes: boolean, _delta: number): void => {};

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  @Builder
  private timerWheel(minutes: boolean) {
    ReaderControlTimerWheel({
      value: readerControlAutoPageTimerValue(minutes ? this.timerMinutes : this.timerSeconds, minutes),
      minimum: minutes ? READER_AUTO_PAGE_FULL_MIN_MINUTES : READER_AUTO_PAGE_FULL_MIN_SECONDS,
      maximum: minutes ? READER_AUTO_PAGE_FULL_MAX_MINUTES : READER_AUTO_PAGE_FULL_MAX_SECONDS,
      wheelWidth: this.wheelWidth, rowHeight: this.wheelRowHeight,
      unitHeight: this.wheelUnitHeight, neighbours: 1,
      unit: minutes ? '分' : '秒', interactionEnabled: this.fullInputReady,
      onStep: (delta: number): void => this.onTimerStep(minutes, delta),
    }).position({ x: minutes ? 0 : this.wheelWidth + 24, y: 0 });
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Row() {
        Text('定时')
          .layoutWeight(1)
          .constraintSize({ maxWidth: 270.2 })
          .height(this.timerTitleHeight)
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.fontFamily)
          .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.fontWeight)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(this.timerSummaryText)
          .width(this.timerMetaWidth)
          .height(this.timerMetaHeight)
          .margin({ left: 8 })
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.fontFamily)
          .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.fontWeight)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
          .textAlign(TextAlign.End)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
      .width(this.sectionInnerWidth)
      .height(this.timerTitleHeight)
      .position({ x: 4, y: 11 });

      Stack({ alignContent: Alignment.TopStart }) {
        Row({ space: 8 }) {
          Stack({ alignContent: Alignment.Center }) {
            Image($r(this.appScheme === 'night' ? 'app.media.reader_auto_full_clock_theme_night' : 'app.media.reader_auto_full_clock'))
              .width(14)
              .height(14);
          }
          .width(30)
          .height(30)
          .borderRadius(15);
          Text('自动停止')
            .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.fontFamily)
            .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.fontWeight)
            .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.fontSizeFp))
            .halfLeading(true).fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
        .width(this.timerLabelWidth)
        .height(this.timerLabelHeight)
        .alignItems(VerticalAlign.Center)
        .position({ x: 15, y: this.timerLabelY });

        Stack({ alignContent: Alignment.TopStart }) {
          this.timerWheel(true);
          Text(':')
            .width(8)
            .height(this.timerColonHeight)
            .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.fontFamily)
            .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.fontWeight)
            .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.fontSizeFp))
            .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .textAlign(TextAlign.Center)
            .position({
              x: this.wheelWidth + 8,
              y: this.wheelRowHeight * 1.5 - this.timerColonHeight / 2 + .5,
            });
          this.timerWheel(false);
        }
        .width(this.wheelWidth * 2 + 24)
        .height(this.wheelRowHeight * 3 + 4 + this.wheelUnitHeight)
        .position({ x: this.timerPickerX, y: this.timerPickerY });
      }
      .width(this.sectionInnerWidth)
      .height(!this.hasMinimumProfile ? 138 :
        this.timerHeight - (33.39 + this.timerTitleHeight - 14.4) - 10)
      .backgroundColor(this.sourceOnly === 'full' ? Color.Transparent :
        this.isFrostedInner() ? readerFrostedInnerSurfaceColor('soft', this.appScheme) : readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
      .border({ width: this.sourceOnly === 'full' ? 0 : TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
      .borderRadius(10)
      .position({ x: 4, y: 33.39 + this.timerTitleHeight - 14.4 });
    }
    .width(this.contentWidthValue)
    .height(this.timerHeight)
    .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.appScheme) })
    .position({ x: this.timerX, y: this.timerY })
    .translate({ y: this.fullOnlyScrollY })
    .opacity(this.timerOpacity * this.contentOpacity).blur(this.contentBlur)
    .enabled(this.pValue > 0)
    .hitTestBehavior(this.fullInputReady ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants');
  }
}

@Component
export struct ReaderControlAutoPageSpeedRow {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop effectiveSpeed: number = 8;
  @Prop pValue: number = 0;
  @Prop sharedInputReady: boolean = true;
  @Prop fullInputReady: boolean = false;
  @Prop hasMinimumProfile: boolean = false;
  @Prop stepLabelWidth: number = 18;
  @Prop stepLabelHeight: number = 18;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop sharedScrollY: number = 0;
  @Prop frameData: ReaderControlAutoPageFrame = sampleReaderControlAutoPage(0, 286);

  speedClipShape?: PathShape;

  onSpeedStep: (increase: boolean) => void = (_increase: boolean): void => {};
  onSpeedSliderChange: (value: number, mode: SliderChangeMode) => void =
    (_value: number, _mode: SliderChangeMode): void => {};

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  private speedActorId(kind: string): string {
    return this.sourceOnly === 'none' ? `reader-auto-speed-${kind}` : '';
  }

  private speedActor(kind: 'title' | 'current' | 'minus' | 'plus' | 'minimum' | 'slider' | 'maximum'): ReaderControlActorFrame {
    return this.frameData.speedContent[kind];
  }

  @Builder
  private speedStepButton(increase: boolean) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text(increase ? '+' : '−').width(this.stepLabelWidth).height(this.stepLabelHeight)
        .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE.fontFamily as string)
        .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE.fontSizeFp))
        .fontColor(readerAppColor('TOK_READ_ICON', this.appScheme)).textAlign(TextAlign.Center).accessibilityLevel('no');
    }.width(this.speedActor(increase ? 'plus' : 'minus').width).height(this.speedActor(increase ? 'plus' : 'minus').height).padding(0)
      .backgroundColor(this.isFrostedInner() ?
        readerFrostedInnerSurfaceColor('elevated', this.appScheme) : readerAppColor('TOK_READ_ELEVATED', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.appScheme) })
      .borderRadius(12)
      .position({ x: this.speedActor(increase ? 'plus' : 'minus').x, y: this.speedActor(increase ? 'plus' : 'minus').y })
      .opacity(this.speedActor(increase ? 'plus' : 'minus').opacity)
      .enabled(this.pValue === 0)
      .accessibilityLevel(this.pValue === 0 ? 'auto' : 'no-hide-descendants')
      .accessibilityText(increase ? '增加翻页间隔' : '减少翻页间隔')
      .onClick((): void => this.onSpeedStep(increase));
  }

  build() {
    // Quick 736:48 contains only title, minus, current value and plus. Full
    // 1939:848 contains title/current and the 2–20 range. The previous adapter
    // painted both endpoint layouts together and repeated current as minimum.
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        Text('翻页速度').id(this.speedActorId('title'))
          .width(this.speedActor('title').width).height(this.speedActor('title').height)
          .fontFamily(TYPE_READER_AUTO_SPEED_LABEL_QUICK.fontFamily).fontWeight(TYPE_READER_AUTO_SPEED_LABEL_QUICK.fontWeight)
          .fontSize(readerControlLerp(TYPE_READER_AUTO_SPEED_LABEL_QUICK.fontSizeFp, TYPE_READER_AUTO_SPEED_LABEL_FULL.fontSizeFp, this.pValue))
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_SPEED_LABEL_QUICK.lineHeightFp, TYPE_READER_AUTO_SPEED_LABEL_QUICK.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).maxLines(!this.hasMinimumProfile ? 1 : undefined)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .position({ x: this.speedActor('title').x, y: this.speedActor('title').y });
        Text(`${this.effectiveSpeed} 秒`).id(this.speedActorId('current'))
          .width(this.speedActor('current').width).height(this.speedActor('current').height)
          .fontFamily(TYPE_READER_AUTO_SPEED_VALUE_QUICK.fontFamily).fontWeight(TYPE_READER_AUTO_SPEED_VALUE_QUICK.fontWeight)
          .fontSize(readerControlLerp(TYPE_READER_AUTO_SPEED_VALUE_QUICK.fontSizeFp, TYPE_READER_AUTO_SPEED_VALUE_FULL.fontSizeFp, this.pValue))
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_SPEED_VALUE_QUICK.lineHeightFp, TYPE_READER_AUTO_SPEED_VALUE_QUICK.fontSizeFp))
          .fontColor(readerAppColor(this.pValue === 0 ? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this.appScheme))
          .textAlign(TextAlign.Center).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .position({ x: this.speedActor('current').x, y: this.speedActor('current').y });
        this.speedStepButton(false);
        this.speedStepButton(true);
        Text('2 秒').id(this.speedActorId('minimum'))
          .width(this.speedActor('minimum').width).height(this.speedActor('minimum').height)
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontFamily as string)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .position({ x: this.speedActor('minimum').x, y: this.speedActor('minimum').y })
          .opacity(this.speedActor('minimum').opacity)
          .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants');
        Slider({
          value: this.effectiveSpeed, min: READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
          max: READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS, step: 1, style: SliderStyle.OutSet,
          direction: Axis.Horizontal, reverse: false,
        })
          .id(this.speedActorId('slider'))
          .attributeModifier(new ReaderPaperMaterial())
          .width(this.speedActor('slider').width).height(this.speedActor('slider').height)
          .trackThickness(4).blockSize({ width: 14, height: 14 })
          .trackColor(readerAppColor('TOK_READ_ACTIVE_SOFT', this.appScheme))
          .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .blockColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .opacity(this.speedActor('slider').opacity).enabled(this.pValue > 0)
          .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants')
          .accessibilityText('调整自动翻页速度')
          .onChange((value: number, mode: SliderChangeMode): void => this.onSpeedSliderChange(value, mode))
          .position({ x: this.speedActor('slider').x, y: this.speedActor('slider').y });
        Text('20 秒').id(this.speedActorId('maximum'))
          .width(this.speedActor('maximum').width).height(this.speedActor('maximum').height)
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontFamily as string)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).textAlign(TextAlign.End).maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .position({ x: this.speedActor('maximum').x, y: this.speedActor('maximum').y })
          .opacity(this.speedActor('maximum').opacity)
          .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants');
      }.width(this.frameData.speed.width).height(this.frameData.speed.height).position({ x: 0, y: 0 })
        .opacity(this.contentOpacity).blur(this.contentBlur);
    }.width(this.frameData.speed.width).height(this.frameData.speed.height)
      .backgroundColor(this.isFrostedInner() ?
        readerFrostedInnerSurfaceColor('card', this.appScheme) : readerAppColor('TOK_READ_SURFACE', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) }).borderRadius(6)
      .position({ x: this.frameData.speed.x, y: this.frameData.speed.y })
      .translate({ y: this.sharedScrollY }).clipShape(this.speedClipShape)
      .hitTestBehavior(this.sharedInputReady ? HitTestMode.Default : HitTestMode.None);
  }
}

@Component
export struct ReaderControlAutoPageFollowRow {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop followHighlight: boolean = false;
  @Prop status: ReaderAutoPageStatus = 'stopped';
  @Prop pValue: number = 0;
  @Prop fullInputReady: boolean = false;
  @Prop hasMinimumProfile: boolean = false;
  @Prop sectionInnerWidth: number = 278;
  @Prop followLabelHeight: number = 13;
  @Prop followHeight: number = 32;
  @Prop followX: number = 4;
  @Prop followY: number = 0;
  @Prop followOpacity: number = 0;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop fullOnlyScrollY: number = 0;

  onFollowHighlightChange: (enabled: boolean) => void = (_enabled: boolean): void => {};

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row() {
        Text('跟随高亮')
          .layoutWeight(1)
          .constraintSize({ maxWidth: 236 })
          .height(this.followLabelHeight)
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.fontFamily)
          .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.fontWeight)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .maxLines(!this.hasMinimumProfile ? 1 : undefined).textOverflow({ overflow: TextOverflow.Ellipsis });
        // The soft Night surface shares the thumb's RGB. Use the shared off-track
        // palette at Night while retaining this control's authored Day surface.
        ReaderToggle({
          value: this.followHighlight,
          passiveDisplay: true,
          actionEnabled: this.status === 'stopped',
          inputIdentity: 'auto-page:follow-highlight',
          uncheckedColor: this.appScheme === 'night' ? '' : readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme),
        }).margin({ left: 8 }).accessibilityText(`跟随高亮，${this.followHighlight ? '已开启' : '已关闭'}`);
      }.width('100%').height('100%').alignItems(VerticalAlign.Center).accessibilityLevel('no-hide-descendants');
    }
    .width(this.sectionInnerWidth)
    .height(this.followHeight)
    .padding({ left: 9, right: 9, top: 6, bottom: 6 })
    .backgroundColor(this.isFrostedInner() ?
      readerFrostedInnerSurfaceColor('card', this.appScheme) : readerAppColor('TOK_READ_SURFACE', this.appScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
    .borderRadius(6)
    .position({ x: this.followX, y: this.followY })
    .translate({ y: this.fullOnlyScrollY })
    .enabled(this.pValue > 0 && this.status === 'stopped')
    .opacity(this.followOpacity * this.contentOpacity *
      (this.appScheme === 'night' && this.status !== 'stopped' ? 0.45 : 1))
    .blur(this.contentBlur)
    .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants')
    .accessibilityText(`跟随高亮，${this.followHighlight ? '已开启' : '已关闭'}`)
    .onClick((): void => {
      if (this.fullInputReady && this.status === 'stopped') this.onFollowHighlightChange(!this.followHighlight);
    });
  }
}
