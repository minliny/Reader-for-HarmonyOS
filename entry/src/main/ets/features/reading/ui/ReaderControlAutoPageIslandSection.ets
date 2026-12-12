import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import {
  READER_ISLAND_C1_STRIP_HEIGHT,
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
import { readerControlPlaybackSourceKind } from './ReaderControlLayout';
import type { ReaderControlForm } from '../presentation/ReaderControlState';
import type { ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';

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
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop playbackOnly: boolean = false;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop sourceDetached: boolean = false;
  @Prop sourceHandoffPending: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  @Prop availableWidth: number = 286;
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

  onMorphActorVisible: (kind: ReaderSessionMorphSourceKind) => void =
    (_kind: ReaderSessionMorphSourceKind): void => {};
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

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  private shouldScrollIsland(): boolean {
    return this.availableHeight < 188 || this.availableWidth < 300 || this.fontScale >= 1.3;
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
    Column({ space: 6 }) {
      if (!this.sourceDetached) {
        this.islandPlayback();
      } else if (this.sourceHandoffPending) {
        Blank().width(this.availableWidth).height(READER_ISLAND_C1_STRIP_HEIGHT)
          .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => {
            if (visible && ratio > 0) this.onMorphActorVisible(readerControlPlaybackSourceKind('autoPage', this.form));
          });
      } else {
        Blank().height(READER_ISLAND_C1_STRIP_HEIGHT);
      }
      ReaderIslandTealSliderRow({
        scheme: this.appScheme,
        frosted: this.isFrostedInner(),
        label: '翻页间隔',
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
      ReaderIslandTimerMoreRow({
        scrollable: this.shouldScrollIsland(),
        scheme: this.appScheme,
        frosted: this.isFrostedInner(),
        timerText: readerControlAutoPageTimerShortLabel(
          normalizeReaderAutoPageTimerValue(this.timerMinutes, true),
          normalizeReaderAutoPageTimerValue(this.timerSeconds, false),
          this.timerSummaryText,
        ),
        moreText: '更多',
        nativeChrome: isReaderNativeChromeStyle(this.navigationPreferences),
        enabledInput: this.inputReady,
        timerEnabledInput: this.timerEditReady,
        timerDomainEnabled: this.status === 'stopped',
        reduceMotion: this.reducedMotion,
        timerButtonId: 'reader-control-auto-page-timer-cycle',
        moreButtonId: 'reader-control-auto-page-more',
        onCycleTimer: (): void => this.cycleIslandTimerPreset(),
        onOpenMore: (): void => { if (this.inputReady) this.onOpenMore(); },
      });
    }.width('100%');
  }

  @Builder
  private islandContent() {
    Column() {
      if (this.shouldScrollIsland()) {
        Scroll(this.scroller) {
          this.islandRows();
        }.width('100%').height('100%').scrollBar(BarState.Off).edgeEffect(EdgeEffect.None)
          .onDidScroll((): void => this.onReportMorphActor());
      } else {
        Column() {
          this.islandRows();
        }.width('100%').height('100%').justifyContent(FlexAlign.Start);
      }
    }.id('reader-control-module-autoPage').width(this.availableWidth).height(this.availableHeight)
      .hitTestBehavior(this.inputReady ? HitTestMode.Default : HitTestMode.None).clip(true);
  }

  @Builder
  private islandPlayback() {
    Stack() { this.islandPlaybackContents(); }
      .id(this.actorIdValue).width(this.availableWidth).height(READER_ISLAND_C1_STRIP_HEIGHT)
      .onDisAppear((): void => {
        if (this.sourceDetached && this.sourceTransferGeneration > 0) {
          this.onMorphActorRetired(this.sourceTransferGeneration, this.actorIdValue);
        }
      })
      .onAreaChange((_old: Area, area: Area): void => this.onMeasureActor(area))
      .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => this.onReportActorVisible(visible, ratio));
  }

  @Builder
  private islandPlaybackContents() {
    ReaderIslandC1PlaybackStrip({
      scrollable: this.shouldScrollIsland(),
      scheme: this.appScheme,
      frosted: this.isFrostedInner(),
      mode: 'autoPage',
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
