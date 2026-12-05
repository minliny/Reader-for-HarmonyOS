import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { prepareReaderFontFamily } from '../../../ui/foundation/ReaderFonts';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import type { ReaderPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import {
  READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS, READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
  normalizeReaderAutoPageSpeedSeconds, type ReaderAutoPageStatus,
} from './ReaderAutoPageState';
import { ReaderControlAutoPageIslandSection } from './ReaderControlAutoPageIslandSection';
import {
  readerControlAutoPageAdjacentTimerValue, readerControlAutoPageHasAdjacentTimerValue,
  readerControlAutoPagePageTurnStyleName, readerControlAutoPageTimerValue,
} from './ReaderControlTtsFormatting';
import {
  readerControlAutoPageMinimumFacts, readerControlAutoPageMinimumFonts,
  readerControlPlaybackProfileMatches, type ReaderControlPlaybackProfileReceipt,
} from './ReaderControlTtsMinimum';
import type { ReaderControlModuleFacts, ReaderControlPreparedModuleProfile } from './ReaderControlMinimumMeasurement';
import { readerControlPlaybackSourceKind, type ReaderControlPlaybackMeasuredRect } from './ReaderControlPlaybackGeometry';
import type { ReaderControlForm } from './ReaderControlSessionState';
import { readerControlAutoPageTimerEditable } from './ReaderControlPanelContract';
import { readerSessionMorphActorId, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';

@Component
export struct ReaderControlAutoPageContent {
  @StorageProp('readerWindowMetricsRevision') @Watch('reportActor') private metricsRevision: number = 0;
  @StorageProp('readerAppForeground') @Watch('syncPulse') private foreground: boolean = true;
  @StorageProp('readerReduceMotion') @Watch('syncPulse') private reducedMotion: boolean = false;
  @Prop fixedIsland: boolean = false;
  @Prop moreSheetMode: boolean = false;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop @Watch('sourceChanged') sourceDetached: boolean = false;
  @Prop sourceHandoffPending: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  @Prop sourceMinimum: ReaderControlPlaybackProfileReceipt | undefined = undefined;
  @Prop sourceMinimumIdentity: string = '';
  @Prop sourceMinimumKey: string = '';
  @Prop sourceMinimumMetricsRevision: number = -1;
  @Prop @Watch('publishMinimum') minimumIdentity: string = '';
  @Prop @Watch('reportActor') minimumKey: string = '';
  @Prop @Watch('reportActor') preparedMinimum: ReaderControlPreparedModuleProfile | undefined = undefined;
  @Prop preparedMinimumRequired: boolean = false;
  @Prop fontScale: number = 1;
  @Prop chapterTitle: string = '';
  @Prop pageTurnStyle: ReaderPageTurnStyle = 'cover';
  @Prop motionProgress: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop fullViewportHeight: number = 666;
  @Prop expandedLayout: boolean = false;
  @Prop @Watch('syncPulse') interactionEnabled: boolean = true;
  @Prop @Watch('sourceChanged') form: ReaderControlForm = 'quick';
  @Prop @Watch('onStatusChanged') status: ReaderAutoPageStatus = 'stopped';
  @Prop @Watch('publishMinimum') timerSummaryText: string = '15:00';
  @Prop timerMinutes: number = 15;
  @Prop timerSeconds: number = 0;
  @Prop @Watch('acceptSpeed') speedSeconds: number = 8;
  @Prop followHighlight: boolean = false;
  @Prop canPreviousChapter: boolean = false;
  @Prop canNextChapter: boolean = false;
  inputCurrent?: () => boolean;
  onOpenMore: () => void = (): void => {};
  onMinimumFactsChanged: (identity: string, facts: ReaderControlModuleFacts) => void =
    (_identity: string, _facts: ReaderControlModuleFacts): void => {};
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
  @State private detailsOpen: boolean = false;
  @State private previewSpeed: number = -1;
  @State private pendingSpeed: number = -1;
  @State private pulse: boolean = false;
  private speedGeneration: number = 0;
  private mounting: number = 0;
  private mounted: boolean = false;
  private fontsReady: boolean = false;
  private pulsingVisible: boolean = false;
  private boundIdentity: string = '';
  private measured: ReaderControlPlaybackMeasuredRect | undefined = undefined;
  private measuredScroll: number = 0;
  private measuredRevision: number = -1;
  private readonly scroller: Scroller = new Scroller();

  aboutToAppear(): void {
    if (this.sourceOnly !== 'none' || this.moreSheetMode) return;
    this.mounted = true;
    const generation = ++this.mounting;
    void Promise.all(readerControlAutoPageMinimumFonts().map((family: string): Promise<void> => prepareReaderFontFamily(family)))
      .then((): void => {
        if (!this.mounted || generation !== this.mounting) return;
        this.fontsReady = true;
        this.publishMinimum();
      }).catch((): void => {});
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.mounting++;
    this.acceptSpeed();
    this.syncPulse();
    this.boundIdentity = '';
  }

  private actionable(): boolean {
    return this.sourceOnly === 'none' && this.interactionEnabled && (this.inputCurrent?.() ?? true) &&
      (!this.preparedMinimumRequired || this.preparedMinimum?.ownerCurrent?.() === true);
  }

  private onStatusChanged(): void {
    this.publishMinimum();
    this.syncPulse();
  }

  private publishMinimum(): void {
    if (!this.mounted || !this.fontsReady) return;
    const identity = this.minimumIdentity;
    this.boundIdentity = identity;
    if (identity.length === 0) return;
    const facts = readerControlAutoPageMinimumFacts({ status: this.status, timerSummary: this.timerSummaryText });
    this.onMinimumFactsChanged(identity, { module: 'autoPage', autoPage: facts });
  }

  private syncPulse(): void {
    const running = this.mounted && this.pulsingVisible && this.foreground && !this.reducedMotion &&
      !this.sourceDetached && this.status === 'running' && this.actionable();
    if (running === this.pulse) return;
    const timing = motionAnimateParam('reader.autoPage.pulse.half');
    this.getUIContext().animateTo(running ? { duration: timing.duration, curve: timing.curve, iterations: -1,
      playMode: PlayMode.Alternate } : { duration: 0 }, (): void => { this.pulse = running; });
  }

  private kind(): ReaderSessionMorphSourceKind { return readerControlPlaybackSourceKind('autoPage', this.form); }

  private sourceCurrent(): boolean {
    return this.sourceMinimumIdentity.length === 0 || (this.sourceMinimumMetricsRevision === this.metricsRevision &&
      readerControlPlaybackProfileMatches(this.sourceMinimum, 'autoPage', this.sourceMinimumIdentity,
        this.sourceMinimumKey, this.sourceMinimumMetricsRevision));
  }

  private sourceChanged(): void {
    this.measured = undefined;
    this.syncPulse();
  }

  private measureActor(area: Area): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached) return;
    this.measured = { left: Number(area.globalPosition.x), top: Number(area.globalPosition.y),
      width: Number(area.width), height: Number(area.height) };
    this.measuredScroll = this.scroller.currentOffset()?.yOffset ?? 0;
    this.measuredRevision = this.metricsRevision;
    this.reportActor();
  }

  private reportActor(): void {
    const rect = this.measured;
    if (this.sourceOnly !== 'none' || this.sourceDetached || rect === undefined || rect.width <= 0 || rect.height <= 0 ||
      this.measuredRevision !== this.metricsRevision) return;
    const scroll = (this.scroller.currentOffset()?.yOffset ?? 0) - this.measuredScroll;
    this.onMorphActorMeasured(this.kind(), rect.left, rect.top - scroll, rect.width, rect.height);
  }

  private observeVisible(visible: boolean, ratio: number): void {
    if (!visible || ratio <= 0 || this.sourceDetached || this.sourceOnly !== 'none') return;
    this.reportActor();
    this.onMorphActorVisible(this.kind());
  }

  private effectiveSpeed(): number {
    if (this.previewSpeed >= READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS) return this.previewSpeed;
    if (this.pendingSpeed >= READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS) return this.pendingSpeed;
    return normalizeReaderAutoPageSpeedSeconds(this.speedSeconds);
  }

  private acceptSpeed(): void {
    this.speedGeneration++;
    this.pendingSpeed = -1;
  }

  private editSpeed(value: number, mode: SliderChangeMode): void {
    if (!this.actionable() || !Number.isFinite(value)) {
      this.previewSpeed = -1;
      return;
    }
    const speed = normalizeReaderAutoPageSpeedSeconds(value);
    if (mode !== SliderChangeMode.End && mode !== SliderChangeMode.Click) {
      this.previewSpeed = speed;
      return;
    }
    this.previewSpeed = -1;
    if (speed === this.effectiveSpeed()) return;
    const generation = ++this.speedGeneration;
    this.pendingSpeed = speed;
    this.onSpeedChange(speed, (): void => { if (generation === this.speedGeneration) this.acceptSpeed(); });
  }

  private timerValue(minutes: boolean): number {
    return readerControlAutoPageTimerValue(minutes ? this.timerMinutes : this.timerSeconds, minutes);
  }

  private timerReady(minutes: boolean, delta: number): boolean {
    return readerControlAutoPageTimerEditable(this.status, this.actionable()) &&
      readerControlAutoPageHasAdjacentTimerValue(this.timerValue(minutes), minutes, delta);
  }

  private editTimer(minutes: boolean, delta: number): void {
    if (!this.timerReady(minutes, delta)) return;
    const next = readerControlAutoPageAdjacentTimerValue(this.timerValue(minutes), minutes, delta);
    this.onTimerChange(minutes ? next : this.timerValue(true), minutes ? this.timerValue(false) : next);
  }

  @Builder
  private Playback(playbackOnly: boolean) {
    ReaderControlAutoPageIslandSection({
      playbackOnly, sourceOnly: this.sourceOnly, sourceDetached: this.sourceDetached,
      sourceHandoffPending: this.sourceHandoffPending, sourceTransferGeneration: this.sourceTransferGeneration,
      availableWidth: this.availableWidth, availableHeight: this.availableHeight, fontScale: this.fontScale,
      form: this.form, chapterTitle: this.chapterTitle, status: this.status, effectiveSpeed: this.effectiveSpeed(),
      timerMinutes: this.timerMinutes, timerSeconds: this.timerSeconds, timerSummaryText: this.timerSummaryText,
      canPreviousChapter: this.canPreviousChapter, canNextChapter: this.canNextChapter, runningPulseHigh: this.pulse,
      inputReady: this.actionable(), sharedInputReady: this.actionable(), timerEditReady: readerControlAutoPageTimerEditable(this.status, this.actionable()),
      actorIdValue: this.sourceOnly === 'none' ? readerSessionMorphActorId(this.kind()) : '',
      speedSliderId: 'reader-control-auto-page-speed-slider',
      scroller: this.scroller,
      onMorphActorVisible: (kind: ReaderSessionMorphSourceKind): void => this.onMorphActorVisible(kind),
      onMorphActorRetired: (generation: number, actorId: string): void => this.onMorphActorRetired(generation, actorId),
      onMeasureActor: (area: Area): void => this.measureActor(area),
      onReportActorVisible: (visible: boolean, ratio: number): void => this.observeVisible(visible, ratio),
      onReportMorphActor: (): void => this.reportActor(),
      onPulseVisibleChange: (visible: boolean): void => { this.pulsingVisible = visible; this.syncPulse(); },
      onPreviousChapter: this.onPreviousChapter, onToggleRunning: this.onToggleRunning, onStop: this.onStop, onNextChapter: this.onNextChapter,
      onSpeedSliderChange: (value: number, mode: SliderChangeMode): void => this.editSpeed(value, mode),
      onTimerChange: this.onTimerChange, onOpenMore: (): void => { this.detailsOpen = true; },
    })
  }

  @Builder
  private Timer(minutes: boolean) {
    Row({ space: 10 }) {
      Text(minutes ? '分钟' : '秒').layoutWeight(1)
      Button('−').enabled(this.timerReady(minutes, -1)).onClick((): void => this.editTimer(minutes, -1))
      Text(String(this.timerValue(minutes))).width(44).textAlign(TextAlign.Center)
      Button('+').enabled(this.timerReady(minutes, 1)).onClick((): void => this.editTimer(minutes, 1))
    }.width('100%').constraintSize({ minHeight: 44 })
  }

  @Builder
  private Details() {
    Scroll() {
      Column({ space: 12 }) {
        if (!this.moreSheetMode) {
          Button('返回自动翻页').onClick((): void => { this.detailsOpen = false; })
        }
        Text(readerControlAutoPagePageTurnStyleName(this.pageTurnStyle)).width('100%')
        Row({ space: 8 }) {
          Text('翻页间隔').layoutWeight(1)
          Text(`${this.effectiveSpeed()}秒`)
        }.width('100%')
        Slider({ value: this.effectiveSpeed(), min: READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
          max: READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS, step: 1 })
          .width('100%').id('reader-control-auto-page-more-speed-slider').accessibilityText('自动翻页间隔')
          .enabled(this.actionable()).onChange((value: number, mode: SliderChangeMode): void => this.editSpeed(value, mode))
        Text(this.status === 'stopped' ? '定时停止' : '定时停止（停止后可调整）').width('100%')
        this.Timer(true)
        this.Timer(false)
        Row({ space: 8 }) {
          Text('翻页时高亮').layoutWeight(1)
          ReaderToggle({ value: this.followHighlight, actionEnabled: this.actionable(), accessibilityLabel: '翻页时高亮',
            onToggle: (enabled: boolean): void => { if (this.actionable()) this.onFollowHighlightChange(enabled); } })
        }.width('100%')
      }.width('100%').padding(12)
    }.width('100%').height(this.availableHeight).scrollBar(BarState.Auto)
  }

  build() {
    if (this.moreSheetMode || this.detailsOpen) {
      this.Details()
    } else if (this.sourceOnly === 'none') {
      this.Playback(false)
    } else if (this.sourceCurrent()) {
      this.Playback(true)
    }
  }
}
