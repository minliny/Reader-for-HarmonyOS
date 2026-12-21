import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  READER_ISLAND_ROW_DIVIDER_HEIGHT,
  ReaderControlQuickModuleFrame,
  readerIslandRowSpacing,
} from './ReaderControlQuickModuleFrame';
import {
  READER_ISLAND_C1_STRIP_HEIGHT,
  READER_ISLAND_REFINED_ROW_HEIGHT,
  ReaderIslandC1PlaybackStrip,
  ReaderIslandTealSliderRow,
  ReaderIslandTimerMoreRow,
} from './ReaderIslandRefinedControls';
import {
  READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
  normalizeReaderAutoPageTimerValue,
  readerAutoPageTimerProgressPercent,
  type ReaderAutoPageStatus,
} from './ReaderAutoPageState';
import type { ReaderControlForm } from '../presentation/ReaderControlState';

function readerControlAutoPageStripStatus(status: ReaderAutoPageStatus, speedSeconds: number): string {
  if (status === 'running') return `自动翻页中 · ${speedSeconds}s`;
  if (status === 'paused') return `已暂停 · ${speedSeconds}s`;
  return `${speedSeconds}秒/页 · 待机`;
}

function readerControlAutoPageTimerShortLabel(minutes: number, seconds: number, summaryText: string): string {
  if (minutes === 0 && seconds === 0) return '不限';
  if (seconds === 0) return `${minutes}分`;
  return summaryText;
}

@Component
export struct ReaderControlAutoPageIslandSection {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerReduceMotion') private reducedMotion: boolean = false;

  @Prop playbackOnly: boolean = false;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop sourceDetached: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  @Prop availableHeight: number = 190;
  @Prop fontScale: number = 1;
  @Prop form: ReaderControlForm = 'quick';
  @Prop chapterTitle: string = '';
  @Prop status: ReaderAutoPageStatus = 'stopped';
  @Prop speedSeconds: number = 8;
  @Prop effectiveSpeed: number = 8;
  @Prop remainingSeconds: number = -1;
  @Prop awaitingPageCommit: boolean = false;
  @Prop timerMinutes: number = 15;
  @Prop timerSeconds: number = 0;
  @Prop timerSummaryText: string = '15:00';
  @Prop canPreviousChapter: boolean = false;
  @Prop canNextChapter: boolean = false;
  @Prop runningPulseHigh: boolean = false;
  @Prop inputReady: boolean = true;
  @Prop sharedInputReady: boolean = true;
  @Prop timerEditReady: boolean = false;
  @Prop actorIdValue: string = '';
  @Prop speedSliderId: string = '';
  @Prop speedReadoutId: string = '';

  scroller: Scroller = new Scroller();
  @State private scrollStartRevision: number = 0;
  private mountedActorId: string = '';
  private retiredActorGeneration: number = 0;

  onMorphActorRetired: (generation: number, actorId: string) => void =
    (_generation: number, _actorId: string): void => {};
  onMeasureActor: (area: Area) => void = (_area: Area): void => {};
  onReportActorVisible: (visible: boolean, ratio: number) => void = (_visible: boolean, _ratio: number): void => {};
  onReportMorphActor: () => void = (): void => {};
  onPulseVisibleChange: (visible: boolean) => void = (_visible: boolean): void => {};
  onPreviousChapter: () => void = (): void => {};
  onToggleRunning: () => void = (): void => {};
  onStop: () => void = (): void => {};
  onNextChapter: () => void = (): void => {};
  onSpeedSliderChange: (value: number, mode: SliderChangeMode) => void =
    (_value: number, _mode: SliderChangeMode): void => {};
  onTimerChange: (minutes: number, seconds: number) => void =
    (_minutes: number, _seconds: number): void => {};
  onOpenMore: () => void = (): void => {};

  private rowSpacing(): number {
    return readerIslandRowSpacing(this.availableHeight, READER_ISLAND_C1_STRIP_HEIGHT,
      READER_ISLAND_REFINED_ROW_HEIGHT, false);
  }

  private cycleIslandTimerPreset(): void {
    if (!this.timerEditReady) return;
    const presets = [0, 15, 30, 45, 60];
    const currentMin = normalizeReaderAutoPageTimerValue(this.timerMinutes, true);
    const currentSec = normalizeReaderAutoPageTimerValue(this.timerSeconds, false);
    const currentIdx = currentSec === 0 ? presets.indexOf(currentMin) : -1;
    const nextMin = currentIdx >= 0 ? presets[(currentIdx + 1) % presets.length] : 15;
    this.onTimerChange(nextMin, 0);
  }

  build() {
    if (this.playbackOnly) {
      this.islandPlaybackContents();
    } else {
      this.islandContent();
    }
  }

  @Builder
  private islandRows() {
    Column({ space: this.rowSpacing() }) {
      if (!this.sourceDetached) {
        this.islandPlayback();
      } else {
        Blank().height(READER_ISLAND_C1_STRIP_HEIGHT);
      }
      Divider().strokeWidth(READER_ISLAND_ROW_DIVIDER_HEIGHT).color(readerAppColor('TOK_LINE', this.appScheme)).margin({ left: 12, right: 12 });
      Stack({ alignContent: Alignment.Center }) {
        ReaderIslandTealSliderRow({
          scheme: this.appScheme,
          label: '间隔',
          readout: `${this.effectiveSpeed} 秒`,
          readoutWidth: 44,
          value: this.effectiveSpeed,
          min: READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
          max: READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
          step: 1,
          enabledInput: this.sharedInputReady,
          sliderId: this.speedSliderId,
          readoutId: this.speedReadoutId,
          accessibleLabel: '自动翻页间隔',
          onSliderChange: (value: number, mode: SliderChangeMode): void => this.onSpeedSliderChange(value, mode),
        });
      }.width('100%').constraintSize({ minHeight: READER_ISLAND_REFINED_ROW_HEIGHT });
      Divider().strokeWidth(READER_ISLAND_ROW_DIVIDER_HEIGHT).color(readerAppColor('TOK_LINE', this.appScheme)).margin({ left: 12, right: 12 });
      Stack({ alignContent: Alignment.Center }) {
        ReaderIslandTimerMoreRow({
          scrollable: true,
          scrollStartRevision: this.scrollStartRevision,
          scheme: this.appScheme,
          timerText: readerControlAutoPageTimerShortLabel(
            normalizeReaderAutoPageTimerValue(this.timerMinutes, true),
            normalizeReaderAutoPageTimerValue(this.timerSeconds, false),
            this.timerSummaryText,
          ),
          moreText: '更多配置',
          enabledInput: this.inputReady,
          timerEnabledInput: this.timerEditReady,
          timerDomainEnabled: this.status === 'stopped',
          reduceMotion: this.reducedMotion,
          timerButtonId: 'reader-control-auto-page-timer-cycle',
          moreButtonId: 'reader-control-auto-page-more',
          onCycleTimer: (): void => this.cycleIslandTimerPreset(),
          onOpenMore: (): void => { if (this.inputReady) this.onOpenMore(); },
        });
      }.width('100%').constraintSize({ minHeight: READER_ISLAND_REFINED_ROW_HEIGHT });
    }.width('100%');
  }

  @Builder
  private islandContent() {
    ReaderControlQuickModuleFrame({
      moduleId: 'reader-control-module-autoPage',
      groupId: 'reader-control-auto-page-content-group',
      availableHeight: this.availableHeight,
      scheme: this.appScheme,
      frameHitTest: this.inputReady ? HitTestMode.Default : HitTestMode.None,
      scroller: this.scroller,
      onScrollStartEvent: (): void => { this.scrollStartRevision++; },
      onDidScrollEvent: (): void => this.onReportMorphActor(),
      content: (): void => { this.islandRows(); },
    });
  }

  private retireMountedActorIfDetached(): void {
    if (!this.sourceDetached || this.sourceTransferGeneration <= 0 ||
      this.mountedActorId.length === 0 || this.retiredActorGeneration === this.sourceTransferGeneration) return;
    const actorId = this.mountedActorId;
    this.retiredActorGeneration = this.sourceTransferGeneration;
    this.onMorphActorRetired(this.sourceTransferGeneration, actorId);
  }

  aboutToDisappear(): void {
    this.retireMountedActorIfDetached();
    this.mountedActorId = '';
  }

  @Builder
  private islandPlayback() {
    Stack() { this.islandPlaybackContents(); }
      .id(this.actorIdValue).width('100%').height(READER_ISLAND_C1_STRIP_HEIGHT)
      .onAppear((): void => { this.mountedActorId = this.actorIdValue; })
      .onDisAppear((): void => {
        this.onReportActorVisible(false, 0);
        this.retireMountedActorIfDetached();
        this.mountedActorId = '';
      })
      .onAreaChange((_old: Area, area: Area): void => {
        if (!this.sourceDetached) this.mountedActorId = this.actorIdValue;
        this.onMeasureActor(area);
      })
      .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => this.onReportActorVisible(visible, ratio));
  }

  @Builder
  private islandPlaybackContents() {
    ReaderIslandC1PlaybackStrip({
      scrollable: true,
      scrollStartRevision: this.scrollStartRevision,
      scheme: this.appScheme,
      mode: 'autoPage',
      launchReplica: this.sourceOnly !== 'none',
      chapterTitle: this.chapterTitle.length > 0 ? this.chapterTitle : '自动翻页',
      statusLabel: readerControlAutoPageStripStatus(this.status, this.effectiveSpeed),
      playing: this.status === 'running',
      idle: this.status === 'stopped',
      progressPercent: readerAutoPageTimerProgressPercent(
        this.status,
        this.speedSeconds,
        this.remainingSeconds >= 0 ? this.remainingSeconds : undefined,
        this.awaitingPageCommit,
      ),
      reduceMotion: this.reducedMotion,
      actionEnabled: this.sourceOnly === 'none' && this.inputReady,
      previousAvailable: this.canPreviousChapter,
      toggleAvailable: true,
      stopAvailable: this.status !== 'stopped',
      nextAvailable: this.canNextChapter,
      previousId: this.sourceOnly === 'none' ? 'reader-control-auto-page-transport-previous' : '',
      toggleId: this.sourceOnly === 'none' ? 'reader-control-auto-page-transport-toggle' : '',
      stopId: this.sourceOnly === 'none' ? 'reader-control-auto-page-transport-stop' : '',
      nextId: this.sourceOnly === 'none' ? 'reader-control-auto-page-transport-next' : '',
      previousAccessibleLabel: '上一章',
      toggleAccessibleLabel: this.status === 'running' ? '暂停' : this.status === 'paused' ? '继续' : '开始',
      stopAccessibleLabel: '停止',
      nextAccessibleLabel: '下一章',
      pulseHigh: this.runningPulseHigh,
      onPulseVisibleChange: (visible: boolean): void => {
        if (this.sourceOnly === 'none') this.onPulseVisibleChange(visible);
      },
      onPrevious: (): void => {
        if (this.sourceOnly === 'none' && this.inputReady && this.canPreviousChapter) this.onPreviousChapter();
      },
      onToggle: (): void => {
        if (this.sourceOnly === 'none' && this.inputReady) {
          this.onReportMorphActor();
          this.onToggleRunning();
        }
      },
      onStop: (): void => {
        if (this.sourceOnly === 'none' && this.inputReady && this.status !== 'stopped') this.onStop();
      },
      onNext: (): void => {
        if (this.sourceOnly === 'none' && this.inputReady && this.canNextChapter) this.onNextChapter();
      },
    });
  }
}
