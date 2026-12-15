import { LengthMetrics } from '@kit.ArkUI';
import { readerActionTouchRegion, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressOpacity, readerPressScale, readerAnimatePress, ReaderDelayedRowPress }
  from '../../../ui/foundation/ReaderPressMotion';
import hilog from '@ohos.hilog';
import type { ReaderPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderSymbolStepButton } from '../../../ui/controls/ReaderSymbolStepButton';
import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { prepareReaderFontFamily } from '../../../ui/foundation/ReaderFonts';
import {
  READER_FONT_INTER,
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
} from '../../../ui/foundation/ReaderFontFamilies';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
  beginReaderAutoPageSpeedPreview,
  clearReaderAutoPageSpeedPreview,
  createReaderAutoPageSpeedPreviewState,
  effectiveReaderAutoPageSpeed,
  normalizeReaderAutoPageSpeedSeconds,
  normalizeReaderAutoPageTimerValue,
  type ReaderAutoPageSpeedPreviewState,
  type ReaderAutoPageStatus,
} from './ReaderAutoPageState';
import { ReaderControlAutoPageIslandSection } from './ReaderControlAutoPageIslandSection';
import {
  readerControlPlaybackSourceKind,
  resolveReaderPanelControlMetrics,
  type ReaderControlPlaybackMeasuredRect,
} from './ReaderControlLayout';
import { readerControlAutoPageTimerEditable, type ReaderControlForm } from '../presentation/ReaderControlState';
import { resolveAutoPageMountEffect, shouldRunAutoPagePulse } from '../presentation/ReaderControlMoreSheetState';
import { readerSessionMorphActorId, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';

function readerControlAutoPagePageTurnStyleName(style: ReaderPageTurnStyle): string {
  if (style === 'slide') return '平移翻页';
  if (style === 'simulation') return '拟真翻页';
  if (style === 'scroll') return '上下滚动';
  if (style === 'none') return '无动画';
  return '覆盖翻页';
}

@Component
export struct ReaderControlAutoPageContent {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') @Watch('reportActor') private metricsRevision: number = 0;
  @StorageProp('readerAppForeground') @Watch('syncPulse') private foreground: boolean = true;
  @StorageProp('readerReduceMotion') @Watch('syncPulse') private reducedMotion: boolean = false;
  @Prop fixedIsland: boolean = false;
  @Prop moreSheetMode: boolean = false;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop @Watch('sourceChanged') sourceDetached: boolean = false;
  @Prop @Watch('sourceChanged') sourceHandoffPending: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  @Prop fontScale: number = 1;
  @Prop chapterTitle: string = '';
  @Prop pageTurnStyle: ReaderPageTurnStyle = 'cover';
  @Prop motionProgress: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop fullViewportHeight: number = 666;
  @Prop expandedLayout: boolean = false;
  @Prop @Watch('onInteractionChanged') interactionEnabled: boolean = true;
  @Prop @Watch('sourceChanged') form: ReaderControlForm = 'quick';
  @Prop @Watch('syncPulse') status: ReaderAutoPageStatus = 'stopped';
  @Prop timerSummaryText: string = '15:00';
  @Prop timerMinutes: number = 15;
  @Prop timerSeconds: number = 0;
  @Prop @Watch('acceptSpeed') speedSeconds: number = 8;
  @Prop remainingSeconds: number = -1;
  @Prop awaitingPageCommit: boolean = false;
  @Prop followHighlight: boolean = false;
  @Prop canPreviousChapter: boolean = false;
  @Prop canNextChapter: boolean = false;
  inputCurrent?: () => boolean;
  onOpenMore: () => void = (): void => {};
  onMorphActorRetired: (generation: number, actorId: string) => void = (_generation: number, _actorId: string): void => {};
  onMorphActorVisible: (kind: ReaderSessionMorphSourceKind) => void = (_kind: ReaderSessionMorphSourceKind): void => {};
  onMorphActorMeasured: (kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number) => void =
    (_kind: ReaderSessionMorphSourceKind, _left: number, _top: number, _width: number, _height: number): void => {};
  onPreviousChapter: () => void = (): void => {};
  onToggleRunning: () => void = (): void => {};
  onStop: () => void = (): void => {};
  onNextChapter: () => void = (): void => {};
  onBack: () => void = (): void => {};
  onTimerChange: (minutes: number, seconds: number) => void = (_minutes: number, _seconds: number): void => {};
  onSpeedChange: (seconds: number, onDeclined?: () => void) => void = (_seconds: number, onDeclined?: () => void): void => { onDeclined?.(); };
  onFollowHighlightChange: (enabled: boolean) => void = (_enabled: boolean): void => {};
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reducedMotion, (): void => { this.pressedKey = key; });
  });
  @State private detailsOpen: boolean = false;
  @State private speedPreview: ReaderAutoPageSpeedPreviewState = createReaderAutoPageSpeedPreviewState();
  @State private pulse: boolean = false;
  private mounting: number = 0;
  private mounted: boolean = false;
  private pulsingVisible: boolean = false;
  private actorVisible: boolean = false;
  private measured: ReaderControlPlaybackMeasuredRect | undefined = undefined;
  private measuredScroll: number = 0;
  private measuredRevision: number = -1;
  private readonly scroller: Scroller = new Scroller();

  aboutToAppear(): void {
    const mount = resolveAutoPageMountEffect(this.sourceOnly, this.moreSheetMode);
    if (!mount.markMounted) return;
    this.mounted = true;
    if (!mount.prepareFonts) return;
    const generation = ++this.mounting;
    const families: string[] = [READER_FONT_NOTO_SANS_SC_UI_REGULAR, READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_INTER];
    void Promise.all(families.map((family: string): Promise<void> => prepareReaderFontFamily(family)))
      .then((): void => {
        if (!this.mounted || generation !== this.mounting) return;
      })
      .catch((error: Error): void => {
        // Optional font warmup failure falls back to system fonts cleanly.
        hilog.warn(0x5244, 'Reader', 'AutoPage font preparation failed: %{private}s', error?.message ?? 'unknown');
      });
  }

  aboutToDisappear(): void {
    this.rowPress.cancel();
    this.mounted = false;
    this.mounting++;
    this.measured = undefined;
    this.actorVisible = false;
    this.clearSpeedPreview();
    this.syncPulse();
  }

  private actionable(): boolean {
    return this.sourceOnly === 'none' && this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private onInteractionChanged(): void {
    if (!this.actionable()) {
      this.rowPress.cancel();
      this.pressedKey = '';
      this.clearSpeedPreview();
    }
    this.syncPulse();
  }

  private syncPulse(): void {
    const running = shouldRunAutoPagePulse({
      mounted: this.mounted,
      moreSheetMode: this.moreSheetMode,
      pulsingVisible: this.pulsingVisible,
      foreground: this.foreground,
      reducedMotion: this.reducedMotion,
      sourceDetached: this.sourceDetached,
      status: this.status,
      actionable: this.actionable(),
    });
    if (running === this.pulse) return;
    const timing = motionAnimateParam('reader.autoPage.pulse.half');
    try {
      this.getUIContext().animateTo(
        running ? { duration: timing.duration, curve: timing.curve, iterations: -1, playMode: PlayMode.Alternate } : { duration: 0 },
        (): void => { this.pulse = running; },
      );
    } catch (_detached) {
      // A detached or tearing-down UIContext falls back directly to the target pulse state.
      this.pulse = running;
    }
  }

  private kind(): ReaderSessionMorphSourceKind {
    return readerControlPlaybackSourceKind('autoPage', this.form);
  }

  private sourceChanged(): void {
    if (this.sourceDetached) {
      this.measured = undefined;
      this.actorVisible = false;
      this.clearSpeedPreview();
    } else {
      this.emitHandoffVisibleIfReady();
    }
    this.syncPulse();
  }

  private emitHandoffVisibleIfReady(): void {
    if (!this.mounted || this.moreSheetMode || this.sourceOnly !== 'none' || this.sourceDetached || !this.sourceHandoffPending ||
      !this.actorVisible || this.measured === undefined || this.measured.width <= 0 || this.measured.height <= 0) {
      return;
    }
    this.onMorphActorVisible(this.kind());
  }

  private readScrollY(): number {
    try {
      return this.scroller.currentOffset()?.yOffset ?? 0;
    } catch (_error) {
      // Scroller may not yet be attached to a mounted Scroll container.
      return 0;
    }
  }

  private measureActor(area: Area): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached) return;
    const width = Number(area.width);
    const height = Number(area.height);
    if (width <= 0 || height <= 0) return;
    this.measured = {
      left: Number(area.globalPosition.x),
      top: Number(area.globalPosition.y),
      width,
      height,
    };
    this.measuredScroll = this.readScrollY();
    this.measuredRevision = this.metricsRevision;
    this.reportActor();
    this.emitHandoffVisibleIfReady();
  }

  private reportActor(): void {
    const rect = this.measured;
    if (this.sourceOnly !== 'none' || this.sourceDetached || rect === undefined || rect.width <= 0 || rect.height <= 0 ||
      this.measuredRevision !== this.metricsRevision) return;
    const scroll = this.readScrollY() - this.measuredScroll;
    this.onMorphActorMeasured(this.kind(), rect.left, rect.top - scroll, rect.width, rect.height);
  }

  private observeVisible(visible: boolean, ratio: number): void {
    this.actorVisible = visible && ratio > 0 && !this.sourceDetached && this.sourceOnly === 'none';
    if (!this.actorVisible) return;
    this.reportActor();
    this.emitHandoffVisibleIfReady();
  }

  private effectiveSpeed(): number {
    return effectiveReaderAutoPageSpeed(this.speedSeconds, this.speedPreview);
  }

  private clearSpeedPreview(): void {
    this.speedPreview = clearReaderAutoPageSpeedPreview(this.speedPreview);
  }

  private acceptSpeed(): void {
    this.clearSpeedPreview();
  }

  private editSpeed(value: number, mode: SliderChangeMode): void {
    if (!this.actionable() || !Number.isFinite(value)) {
      this.clearSpeedPreview();
      return;
    }
    const speed = normalizeReaderAutoPageSpeedSeconds(value);
    if (mode !== SliderChangeMode.End && mode !== SliderChangeMode.Click) {
      this.speedPreview = beginReaderAutoPageSpeedPreview(this.speedPreview, speed);
      return;
    }
    const committed = normalizeReaderAutoPageSpeedSeconds(this.speedSeconds);
    const activeTarget = this.speedPreview.pendingSpeed >= READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS
      ? this.speedPreview.pendingSpeed
      : committed;
    if (speed === activeTarget) {
      this.speedPreview = { previewSpeed: -1, pendingSpeed: this.speedPreview.pendingSpeed, generation: this.speedPreview.generation };
      return;
    }
    const nextGeneration = this.speedPreview.generation >= Number.MAX_SAFE_INTEGER ? 1 : this.speedPreview.generation + 1;
    this.speedPreview = { previewSpeed: -1, pendingSpeed: speed, generation: nextGeneration };
    this.onSpeedChange(speed, (): void => {
      if (nextGeneration === this.speedPreview.generation) this.clearSpeedPreview();
    });
  }

  private timerValue(minutes: boolean): number {
    return normalizeReaderAutoPageTimerValue(minutes ? this.timerMinutes : this.timerSeconds, minutes);
  }

  private timerDomainReady(minutes: boolean, delta: number): boolean {
    if (this.status !== 'stopped') return false;
    const next = this.timerValue(minutes) + delta;
    return normalizeReaderAutoPageTimerValue(next, minutes) === next;
  }

  private timerReady(minutes: boolean, delta: number): boolean {
    return readerControlAutoPageTimerEditable(this.status, this.actionable()) && this.timerDomainReady(minutes, delta);
  }

  private editTimer(minutes: boolean, delta: number): void {
    if (!this.timerReady(minutes, delta)) return;
    const next = this.timerValue(minutes) + delta;
    this.onTimerChange(minutes ? next : this.timerValue(true), minutes ? this.timerValue(false) : next);
  }

  @Builder
  private Playback(playbackOnly: boolean) {
    ReaderControlAutoPageIslandSection({
      playbackOnly,
      sourceOnly: this.sourceOnly,
      sourceDetached: this.sourceDetached,
      sourceTransferGeneration: this.sourceTransferGeneration,
      availableWidth: this.availableWidth,
      availableHeight: this.availableHeight,
      fontScale: this.fontScale,
      form: this.form,
      chapterTitle: this.chapterTitle,
      status: this.status,
      speedSeconds: this.speedSeconds,
      effectiveSpeed: this.effectiveSpeed(),
      remainingSeconds: this.remainingSeconds,
      awaitingPageCommit: this.awaitingPageCommit,
      timerMinutes: this.timerMinutes,
      timerSeconds: this.timerSeconds,
      timerSummaryText: this.timerSummaryText,
      canPreviousChapter: this.canPreviousChapter,
      canNextChapter: this.canNextChapter,
      runningPulseHigh: this.pulse,
      inputReady: this.actionable(),
      sharedInputReady: this.actionable(),
      timerEditReady: readerControlAutoPageTimerEditable(this.status, this.actionable()),
      actorIdValue: this.sourceOnly === 'none' ? readerSessionMorphActorId(this.kind()) : '',
      speedSliderId: 'reader-auto-speed-slider',
      speedReadoutId: 'reader-auto-speed-current',
      scroller: this.scroller,
      onMorphActorRetired: (generation: number, actorId: string): void => {
        this.measured = undefined;
        this.actorVisible = false;
        this.onMorphActorRetired(generation, actorId);
      },
      onMeasureActor: (area: Area): void => this.measureActor(area),
      onReportActorVisible: (visible: boolean, ratio: number): void => this.observeVisible(visible, ratio),
      onReportMorphActor: (): void => this.reportActor(),
      onPulseVisibleChange: (visible: boolean): void => { this.pulsingVisible = visible; this.syncPulse(); },
      onPreviousChapter: this.onPreviousChapter,
      onToggleRunning: this.onToggleRunning,
      onStop: this.onStop,
      onNextChapter: this.onNextChapter,
      onSpeedSliderChange: (value: number, mode: SliderChangeMode): void => this.editSpeed(value, mode),
      onTimerChange: this.onTimerChange,
      onOpenMore: (): void => {
        this.clearSpeedPreview();
        if (this.fixedIsland) this.onOpenMore();
        else this.detailsOpen = true;
      },
    });
  }

  @Builder
  private Timer(minutes: boolean) {
    Flex({
      wrap: FlexWrap.Wrap,
      justifyContent: FlexAlign.SpaceBetween,
      alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(10), cross: LengthMetrics.vp(6) },
    }) {
      Text(minutes ? '分钟' : '秒')
        .fontSize(13.5).lineHeight('18fp')
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .flexGrow(1);
      Row({ space: 10 }) {
        ReaderSymbolStepButton({
          symbol: readerUiSymbol('minus'), scheme: this.appScheme,
          accessibilityLabel: minutes ? '减少一分钟' : '减少一秒',
          disabledReason: this.status !== 'stopped' ? '停止后可调整' : (minutes ? '已为 0 分钟' : '已为 0 秒'),
          actionEnabled: this.timerDomainReady(minutes, -1),
          onAction: (): void => this.editTimer(minutes, -1),
        });
        Text(String(this.timerValue(minutes)))
          .constraintSize({ minWidth: resolveReaderPanelControlMetrics(this.fontScale).metricValueMinWidth })
          .fontSize(13.5).lineHeight('18fp').fontFeature('"tnum" 1')
          .textAlign(TextAlign.Center)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
        ReaderSymbolStepButton({
          symbol: readerUiSymbol('plus'), scheme: this.appScheme,
          accessibilityLabel: minutes ? '增加一分钟' : '增加一秒',
          disabledReason: this.status !== 'stopped' ? '停止后可调整' : '已达最大值',
          actionEnabled: this.timerDomainReady(minutes, 1),
          onAction: (): void => this.editTimer(minutes, 1),
        });
      }.alignItems(VerticalAlign.Center).flexShrink(0);
    }.width('100%').constraintSize({ minHeight: 44 });
  }

  @Builder
  private Details() {
    Scroll() {
      Column({ space: 10 }) {
        if (!this.moreSheetMode) {
          Button('返回自动翻页', { type: ButtonType.Normal, stateEffect: false })
            .constraintSize({ minHeight: this.fontScale >= 1.6 ? 44 : 34 })
            .fontSize(13).padding({ left: 12, right: 12 }).borderRadius(17)
            .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_ACTIVE_SOFT', this.appScheme),
              this.appScheme, 17, 17, this.actionable(), this.pressedKey === 'back', false))
            .scale(readerPressScale(this.pressedKey === 'back', this.reducedMotion))
            .opacity(readerPressOpacity(this.pressedKey === 'back', this.reducedMotion))
            .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'back', this.actionable()); })
            .responseRegion(readerUnionTouchRegion('100%', this.fontScale >= 1.6 ? 44 : 34))
            .hitTestBehavior(this.actionable() ? HitTestMode.Default : HitTestMode.None)
            .onClick((): void => {
              if (this.actionable()) {
                this.clearSpeedPreview();
                this.detailsOpen = false;
              }
            });
        }
        Column({ space: 8 }) {
          Flex({
            wrap: FlexWrap.Wrap,
            justifyContent: FlexAlign.SpaceBetween,
            alignItems: ItemAlign.Center,
            space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) },
          }) {
            Text('翻页间隔').fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
              .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
            Text(`${this.effectiveSpeed()} 秒`).fontSize(13).lineHeight('18fp').fontFeature('"tnum" 1')
              .fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme));
          }.width('100%');
          Text(readerControlAutoPagePageTurnStyleName(this.pageTurnStyle))
            .fontSize(12).lineHeight('16fp').width('100%')
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme));
          Slider({
            value: this.effectiveSpeed(),
            min: READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
            max: READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
            step: 1,
          })
            .width('100%')
            .height(34)
            .responseRegion(readerActionTouchRegion('100%', 34))
            .id('reader-control-auto-page-more-speed-slider')
            .accessibilityText('自动翻页间隔')
            .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.appScheme))
            .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .hitTestBehavior(this.actionable() ? HitTestMode.Default : HitTestMode.None)
            .onChange((value: number, mode: SliderChangeMode): void => this.editSpeed(value, mode));
        }
          .width('100%').padding(12)
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
          .borderRadius(14)
          .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme));

        Column({ space: 6 }) {
          Text(this.status === 'stopped' ? '定时停止' : '定时停止（停止后可调整）')
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
            .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
            .width('100%')
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
          this.Timer(true);
          this.Timer(false);
        }
          .width('100%').padding(12)
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
          .borderRadius(14)
          .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme));

        Column() {
          Row({ space: 8 }) {
            Text(this.status === 'stopped' ? '翻页时高亮' : '翻页时高亮（停止后可调整）')
              .fontSize(13.5).lineHeight('18fp').layoutWeight(1)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
            ReaderToggle({
              value: this.followHighlight,
              actionEnabled: this.status === 'stopped',
              inputIdentity: 'reader-auto-page:followHighlight',
              accessibilityLabel: this.status === 'stopped' ? '翻页时高亮' : '翻页时高亮（停止后可调整）',
              onToggle: (enabled: boolean): void => {
                if (readerControlAutoPageTimerEditable(this.status, this.actionable())) {
                  this.onFollowHighlightChange(enabled);
                }
              },
            }).accessibilityDescription(this.status === 'stopped' ? '' : '停止后可调整');
          }
            .width('100%')
            .padding({ top: 4, bottom: 4 })
            .constraintSize({ minHeight: resolveReaderPanelControlMetrics(this.fontScale).switchRowMinHeight });
        }
          .width('100%').padding({ left: 12, right: 12, top: 2, bottom: 2 })
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
          .borderRadius(14)
          .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme));
      }.width('100%').padding({ top: 0, bottom: 12 });
    }
      .id(this.moreSheetMode ? 'reader-control-module-autoPage-details' : 'reader-control-module-autoPage')
      .width('100%')
      .height(this.moreSheetMode ? '100%' : this.availableHeight)
      .align(Alignment.TopStart)
      .onScrollStart((): void => {
        this.rowPress.cancel();
        if (!this.actionable()) this.clearSpeedPreview();
      })
      .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('reader.module.layer', this.reducedMotion)))
      .scrollBar(BarState.Auto)
      .edgeEffect(this.moreSheetMode ? EdgeEffect.Spring : EdgeEffect.None);
  }

  build() {
    if (this.moreSheetMode || this.detailsOpen) {
      this.Details();
    } else if (this.sourceOnly === 'none') {
      if (this.fixedIsland) {
        this.Playback(false);
      } else {
        Stack() { this.Playback(false); }
          .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('reader.module.layer', this.reducedMotion)));
      }
    } else {
      this.Playback(true);
    }
  }
}
