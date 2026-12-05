import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { readerControlKeyboardVisible } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerBeginTransition, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { ReaderNativeAlertWindow } from '../../../ui/platform/ReaderNativeAlertWindow';
import { formatReaderPageClock } from '../application/ReaderPageClock';
import { wholeBookProgressPercent } from '../application/LocalReadingWholeBookProgress';
import type { ReadingSessionChapter, ReadingSessionImage } from '../application/ReadingChapterWindow';
import type { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import type { ReadingPaginationKey } from '../application/ReadingPaginationIndex';
import { readerHardwareKeyboardShortcut } from '../application/ReadingPlatformBridge';
import type { ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import { ReaderChapterPresentationGate, type ReaderChapterLoadSource } from '../presentation/ReaderChapterPresentationGate';
import {
  ReaderFacingChapter,
  ReaderFacingChapterPreview,
  ReaderPageChromeSnapshot,
  ReaderPageOrdinal,
  formatReaderPageBottomProgress,
  formatReaderPageOrdinal,
  formatReaderPageProgress,
} from '../presentation/ReaderPageChromeModel';
import {
  PhysicalReadingPage,
  ReadingSurfacePageFragment,
  type ReaderNativeParagraphRecipe,
} from '../presentation/ReadingPhysicalPageModels';
import {
  READER_CONTROL_PROGRESS_MAX,
  READER_CONTROL_PROGRESS_MIN,
} from './ReaderControlLayout';
import {
  ReaderContinuousReadingProjection,
  type ReaderContinuousHighlight,
} from './ReaderContinuousReadingProjection';
import type { ReaderContinuousRenderFrame } from './ReaderContinuousReadingStage';
import {
  readerRenderStageKind,
  type ReaderPageTurnDirection,
  type ReaderPageTurnOutcome,
  type ReaderRenderStageKind,
} from './ReaderPageGestureState';
import type { ReaderNativeParagraphResource } from './ReaderNativeParagraph';
import {
  READER_PAGE_TURN_SLOT_A,
  READER_PAGE_TURN_SLOT_B,
  type ReaderPageTurnRenderPage,
} from './ReaderPageTurnStage';
import type { ReaderRetainedChapterFrame, ReadingSessionContext } from './ReadingSessionContext';
import { readBatteryPercentSafe } from './ReadingRenderState';

/** Owns page chrome (clock + battery + progress/ordinal), continuous reading surface, chapter transition gate and device input routing. */
export class ReaderPageChromeAndContinuousController {
  private readonly ctx: ReadingSessionContext;
  readonly chapterPresentationGate: ReaderChapterPresentationGate<ReaderRetainedChapterFrame> =
    new ReaderChapterPresentationGate<ReaderRetainedChapterFrame>();
  readonly continuousProjection: ReaderContinuousReadingProjection<ReadingSurfacePageFragment> =
    new ReaderContinuousReadingProjection<ReadingSurfacePageFragment>();

  private clockTimer: number = -1;
  private continuousChrome: ReaderPageChromeSnapshot | undefined = undefined;
  private continuousScroller: Scroller | undefined = undefined;
  private continuousProgrammaticScroll: (() => void) | undefined = undefined;
  private continuousAnchorSampler: (() => void) | undefined = undefined;
  private continuousAnchorRevision: number = 0;
  private continuousInitialFragmentIndex: number = 0;
  private continuousInitialFragmentProgress: number = 0;
  private continuousVisibleScalarValue: number = 0;
  private continuousChangedFragmentIndex: number = -1;
  private continuousTitleRecipe: ReaderNativeParagraphRecipe | undefined = undefined;
  private activeClockLifecycle: number = 0;
  private transitionToken: number = 0;

  constructor(ctx: ReadingSessionContext) {
    this.ctx = ctx;
  }

  // ---- Stage mode & chrome queries ----

  renderStageKind(): ReaderRenderStageKind {
    const settings = this.ctx.controllers.viewportAndPrefs.settingsSnapshot();
    return readerRenderStageKind(settings.navigationMode, this.hasContinuousRenderContent());
  }

  continuousActive(): boolean {
    return this.ctx.controllers.viewportAndPrefs.settingsSnapshot().navigationMode === 'continuous';
  }

  continuousVisibleScalar(): number {
    return this.continuousVisibleScalarValue;
  }

  hasContinuousRenderContent(): boolean {
    return this.continuousProjection.fragments.length > 0;
  }

  pageChromeClockText(): string {
    return this.ctx.renderState.chrome.pageChromeClockText;
  }

  pageChromeBatteryPercent(): number {
    return this.ctx.renderState.chrome.pageChromeBatteryPercent;
  }

  controlProgress(): number {
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    if (chapter === undefined) return READER_CONTROL_PROGRESS_MIN;
    const scalar = this.continuousActive()
      ? this.continuousVisibleScalarValue
      : this.ctx.controllers.pagination.visiblePageStartScalar();
    const map = this.ctx.controllers.pagination.currentMaterializedContext()?.layoutMap;
    const total = Math.max(1, map?.scalarCount() ?? 1);
    const ratio = this.progressAt(chapter.chapterIndex, scalar, total);
    return Math.max(READER_CONTROL_PROGRESS_MIN, Math.min(READER_CONTROL_PROGRESS_MAX, Math.round(ratio * 1000) / 10));
  }

  // ---- Clock & Battery Chrome (fixes pageChromeBatteryPercent publish!) ----

  startClock(): void {
    this.stopClock();
    this.activeClockLifecycle = this.ctx.controllers.chapterSession.lifecycleGeneration();
    this.refreshClock(this.activeClockLifecycle);
    this.armClock(this.activeClockLifecycle);
  }

  stopClock(): void {
    this.clearClockTimer();
  }

  private clearClockTimer(): void {
    if (this.clockTimer >= 0) {
      clearTimeout(this.clockTimer);
      this.clockTimer = -1;
    }
  }

  private armClock(lifecycle: number): void {
    this.clearClockTimer();
    if (!this.ctx.controllers.chapterSession.mounted()) return;
    const now = new Date();
    const delayMs = Math.max(1000, (60 - now.getSeconds()) * 1000 - now.getMilliseconds());
    this.clockTimer = setTimeout((): void => {
      this.clockTimer = -1;
      if (!this.ctx.controllers.chapterSession.mounted() ||
        lifecycle !== this.ctx.controllers.chapterSession.lifecycleGeneration()) {
        return;
      }
      this.refreshClock(lifecycle);
      this.armClock(lifecycle);
    }, delayMs);
  }

  private refreshClock(lifecycle: number): void {
    if (!this.ctx.controllers.chapterSession.mounted() ||
      lifecycle !== this.ctx.controllers.chapterSession.lifecycleGeneration()) {
      return;
    }
    this.admitClock(formatReaderPageClock(Date.now()), readBatteryPercentSafe());
  }

  admitClock(text: string, batteryPercent: number): void {
    const normalizedBattery = Number.isFinite(batteryPercent) && batteryPercent >= 0
      ? Math.max(0, Math.min(100, Math.round(batteryPercent)))
      : -1;
    if (text === this.ctx.renderState.chrome.pageChromeClockText &&
      normalizedBattery === this.ctx.renderState.chrome.pageChromeBatteryPercent) {
      return;
    }
    // Always publish both clock text and battery percent together so battery HUD never stalls.
    this.ctx.renderState.chrome.pageChromeClockText = text;
    this.ctx.renderState.chrome.pageChromeBatteryPercent = normalizedBattery;
    if (this.ctx.controllers.chapterSession.ready()) {
      this.ctx.controllers.pageTurn.advanceRenderRevision();
    }
  }

  // ---- Page Chrome Snapshot ----

  updatePageChrome(
    chapter: ReadingSessionChapter,
    page: PhysicalReadingPage,
    layoutMap: ReadingSurfaceLayoutMap | undefined,
  ): void {
    const total = Math.max(1, layoutMap?.scalarCount() ?? 1);
    const snapshot = this.pageChromeSnapshotFor(
      chapter.chapterIndex,
      chapter.chapterTitle,
      page.startScalar,
      page.endScalar,
      layoutMap,
    );
    this.continuousChrome = snapshot;
    const progress = this.progressAt(chapter.chapterIndex, page.startScalar, total);
    this.ctx.renderState.chrome.continuousChromeProgressText = formatReaderPageProgress(progress * 100);
  }

  currentPage(): ReaderPageTurnRenderPage {
    return this.ctx.controllers.pagination.currentRenderPage();
  }

  preparedPage(direction: ReaderPageTurnDirection): ReaderPageTurnRenderPage | undefined {
    const candidate = this.ctx.controllers.pageTurn.prepared(direction);
    return candidate === undefined ? undefined : this.ctx.controllers.pagination.renderPageForPrepared(candidate);
  }

  pageChromeSnapshotFor(
    chapterIndex: number,
    chapterTitle: string,
    pageStartScalar: number,
    _pageEndScalar: number,
    layoutMap: ReadingSurfaceLayoutMap | undefined,
  ): ReaderPageChromeSnapshot {
    const scalarCount = Math.max(1, layoutMap?.scalarCount() ?? 1);
    const progress = this.progressAt(chapterIndex, pageStartScalar, scalarCount);
    const contentVersion = this.ctx.controllers.pagination.knownContentVersion(chapterIndex);
    const key = this.paginationKey(chapterIndex, contentVersion);
    const ordinal = this.pageChromeOrdinal(key, pageStartScalar);
    const clock = this.ctx.renderState.chrome.pageChromeClockText;
    const battery = this.ctx.renderState.chrome.pageChromeBatteryPercent;
    const capsule = this.ctx.renderState.chrome.sessionCapsuleMeasurement;
    const sessionVisible = this.ctx.controllers.playbackAndControl.isSessionCapsuleVisible();
    const progressText = formatReaderPageProgress(progress * 100);
    return new ReaderPageChromeSnapshot(
      chapterTitle,
      clock,
      formatReaderPageOrdinal(ordinal),
      formatReaderPageBottomProgress(ordinal, progressText),
      sessionVisible,
      capsule?.width ?? 0,
      capsule?.height ?? 0,
      battery,
    );
  }

  currentBodyChrome(): ReaderPageChromeSnapshot {
    if (this.continuousActive() && this.continuousChrome !== undefined) {
      return this.continuousChrome;
    }
    const page = this.ctx.controllers.pagination.currentReadingPageMaybe();
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    const context = this.ctx.controllers.pagination.currentMaterializedContext();
    if (page === undefined || chapter === undefined) {
      return new ReaderPageChromeSnapshot(
        this.ctx.renderState.chrome.chapterTitle,
        this.ctx.renderState.chrome.pageChromeClockText,
        '',
        this.ctx.renderState.chrome.continuousChromeProgressText,
        false,
        0,
        0,
        this.ctx.renderState.chrome.pageChromeBatteryPercent,
      );
    }
    return this.pageChromeSnapshotFor(
      chapter.chapterIndex,
      chapter.chapterTitle,
      page.startScalar,
      page.endScalar,
      context?.layoutMap,
    );
  }

  continuousSnapshot(
    _revision: number,
    scalar: number,
    _scalarCount: number,
  ): ReaderPageChromeSnapshot {
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    if (chapter === undefined) return this.currentBodyChrome();
    return this.pageChromeSnapshotFor(
      chapter.chapterIndex,
      chapter.chapterTitle,
      scalar,
      scalar,
      this.ctx.controllers.pagination.currentMaterializedContext()?.layoutMap,
    );
  }

  currentFacing(_renderRevision: number): ReaderFacingChapter | undefined {
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    if (chapter === undefined) return undefined;
    const nextIndex = this.ctx.shared.chapterWindow.adjacentChapterIndex(chapter.chapterIndex, 1);
    if (nextIndex === undefined) return undefined;
    const preview = new ReaderFacingChapterPreview();
    const candidate = this.ctx.shared.chapterWindow.get(nextIndex);
    return preview.current(
      this.ctx.route.sourceId(),
      this.ctx.route.bookId(),
      nextIndex,
      candidate,
      (): LocalReadingTocEntry | undefined =>
        this.ctx.renderState.chrome.tocEntries.find((entry: LocalReadingTocEntry): boolean => entry.index === nextIndex),
    );
  }

  private paginationKey(chapterIndex: number, contentVersion: string): ReadingPaginationKey | undefined {
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    if (contentVersion.length === 0) return this.ctx.controllers.pagination.existingChapterKey(chapterIndex);
    return this.ctx.controllers.pagination.chapterKey(chapterIndex, contentVersion, layout);
  }

  private pageChromeOrdinal(key: ReadingPaginationKey | undefined, pageStartScalar: number): ReaderPageOrdinal | undefined {
    if (key === undefined) return undefined;
    const index = this.ctx.controllers.pagination.physicalPagination.index;
    const found = index.findContainingPage(key, pageStartScalar);
    const last = index.findLastPage(key);
    if (found !== undefined && last !== undefined) {
      return new ReaderPageOrdinal(found.pageIndex, last.pageIndex + 1);
    }
    return undefined;
  }

  private progressAt(chapterIndex: number, pageStartScalar: number, chapterScalarCount: number): number {
    const metrics = this.ctx.renderState.session.contentMetrics;
    if (metrics !== undefined) {
      return wholeBookProgressPercent(metrics, chapterIndex, pageStartScalar) / 100;
    }
    const ratio = chapterScalarCount <= 0 ? 0 : Math.max(0, Math.min(1, pageStartScalar / chapterScalarCount));
    const toc = this.ctx.renderState.chrome.tocEntries;
    if (toc.length > 0) {
      const idx = toc.findIndex((entry: LocalReadingTocEntry): boolean => entry.index === chapterIndex);
      if (idx >= 0) {
        return Math.max(0, Math.min(1, (idx + ratio) / toc.length));
      }
    }
    return ratio;
  }

  // ---- Chapter Presentation Gate & Transitions ----

  beginRetainedChapterPresentation(
    _chapterIndex: number,
    lifecycle: number,
    selection: number,
    source: ReaderChapterLoadSource,
  ): void {
    const retained = this.ctx.controllers.pagination.retainedFrame();
    this.chapterPresentationGate.begin(lifecycle, selection, source, retained, readerMotionNowMs());
  }

  markRetainedChapterBodyReady(lifecycle: number, selection: number): void {
    const lease = this.chapterPresentationGate.current(lifecycle, selection);
    if (lease !== undefined) {
      this.chapterPresentationGate.markBodyReady(lease, readerMotionNowMs());
    }
  }

  finishRetainedChapterPresentation(lifecycle: number, selection: number): void {
    const lease = this.chapterPresentationGate.current(lifecycle, selection);
    if (lease !== undefined) {
      this.chapterPresentationGate.complete(lease);
    }
  }

  markChapterPresented(): void {
    this.ctx.renderState.pageTurn.chapterPresentationRevision += 1;
  }

  shouldShowChapterLoading(): boolean {
    if (this.ctx.renderState.session.loadingChapterIndex === undefined) return false;
    const lifecycle = this.ctx.controllers.chapterSession.lifecycleGeneration();
    const selection = this.ctx.route.chapterSelectionToken();
    const lease = this.chapterPresentationGate.current(lifecycle, selection);
    if (lease === undefined) return this.ctx.renderState.session.phase === 'loading';
    return this.chapterPresentationGate.shouldShowLoading(lease, readerMotionNowMs());
  }

  clearChapterPresentation(): void {
    this.chapterPresentationGate.clear();
  }

  observeChapterTransition(source: 'local' | 'cache', targetChapterIndex: number, originChapterIndex?: number): void {
    if (!readerTransitionsEnabled()) return;
    this.transitionToken += 1;
    const nodes = this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode === 'continuous'
      ? ['reader-reading-interaction-host-continuous']
      : [`${READER_PAGE_TURN_SLOT_A}:transition-body`, `${READER_PAGE_TURN_SLOT_B}:transition-body`];
    const chapterBodyCount = nodes.length;
    nodes.push('reader-chapter-loading-state');
    readerBeginTransition({
      kind: 'chapter',
      action: 'advance',
      subject: `reader-chapter-${source}`,
      scope: 'reader-chapter',
      nodes,
      chapterBodyCount,
      originChapterIndex,
      targetChapterIndex,
    });
  }

  // ---- Continuous Reading Surface ----

  continuousRenderFrame(): ReaderContinuousRenderFrame {
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    return {
      chapterIdentity: this.continuousProjection.chapterIdentity,
      chapterIndex: chapter?.chapterIndex ?? this.continuousProjection.chapterIndex,
      chapterTitle: this.continuousProjection.chapterTitle,
      geometryKey: this.continuousProjection.geometryKey,
      titleRecipe: this.continuousTitleRecipe,
      fragments: this.continuousProjection.fragments,
      changedFragmentIndex: this.continuousChangedFragmentIndex,
      initialFragmentIndex: this.continuousInitialFragmentIndex,
      initialFragmentProgress: this.continuousInitialFragmentProgress,
      initialAnchorRevision: this.continuousAnchorRevision,
    };
  }

  rebuildContinuousFragments(preserveExisting: boolean = false, initialScalar?: number): void {
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    const context = this.ctx.controllers.pagination.currentMaterializedContext();
    if (chapter === undefined || context === undefined) return;
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    const fragments = this.continuousProjection.project(
      chapter,
      context.paragraphRanges,
      preserveExisting,
      (startScalar: number): ReadingSessionImage | undefined =>
        this.ctx.controllers.pagination.imageResources.atScalar(startScalar),
      (id: string, image: ReadingSessionImage): ReadingSurfacePageFragment =>
        this.materializeContinuousImage(id, image),
      (id: string, text: string, startScalar: number, endScalar: number): ReadingSurfacePageFragment =>
        this.materializeContinuousText(id, text, startScalar, endScalar),
    );
    const layoutSignature = this.ctx.controllers.viewportAndPrefs.paginationLayoutSignature();
    const targetScalar = initialScalar ?? this.continuousVisibleScalarValue;
    this.continuousVisibleScalarValue = targetScalar;
    this.continuousProjection.commit(chapter, fragments, targetScalar, (): string => layoutSignature);
    const anchor = this.continuousProjection.anchor(targetScalar);
    this.continuousInitialFragmentIndex = anchor.index;
    this.continuousInitialFragmentProgress = anchor.progress;
    this.continuousAnchorRevision += 1;
    this.continuousChangedFragmentIndex = -1;
    this.ctx.renderState.pageTurn.continuousRenderRevision += 1;
  }

  private materializeContinuousText(
    id: string,
    text: string,
    startScalar: number,
    endScalar: number,
  ): ReadingSurfacePageFragment {
    return new ReadingSurfacePageFragment(id, text, true, startScalar, endScalar);
  }

  private materializeContinuousImage(id: string, image: ReadingSessionImage): ReadingSurfacePageFragment {
    return new ReadingSurfacePageFragment(
      id,
      '\uFFFC',
      true,
      image.startScalar,
      image.endScalar,
      image.pixelMap,
      image.displayHeight,
      image.fileUri,
      image.displayHeight,
      image.imageWidthBasisPoints,
    );
  }

  refreshContinuousImageFragment(image: ReadingSessionImage): boolean {
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    const index = this.continuousProjection.replaceResolvedImage(
      chapter,
      image,
      (id: string, resolved: ReadingSessionImage): ReadingSurfacePageFragment =>
        this.materializeContinuousImage(id, resolved),
    );
    if (index === undefined) return false;
    this.continuousChangedFragmentIndex = index;
    this.ctx.renderState.pageTurn.continuousRenderRevision += 1;
    return true;
  }

  onContinuousVisibleRangeChanged(start: number, end: number, startProgress: number): void {
    const range = this.continuousProjection.admitVisibleRange(start, end, startProgress);
    if (range === undefined) return;
    this.continuousVisibleScalarValue = range.scalar;
    this.continuousProjection.resolveVisibleImages(start, end, (scalar: number): void => {
      this.ctx.controllers.pagination.resolveContinuousImage(scalar);
    });
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    if (chapter !== undefined) {
      const count = Math.max(1, this.ctx.controllers.pagination.currentMaterializedContext()?.layoutMap.scalarCount() ?? 1);
      const progress = this.progressAt(chapter.chapterIndex, range.scalar, count);
      this.ctx.renderState.chrome.continuousChromeProgressText = formatReaderPageProgress(progress * 100);
      this.continuousChrome = this.continuousSnapshot(this.ctx.renderState.pageTurn.continuousRenderRevision, range.scalar, count);
    }
  }

  onContinuousScrollStopped(): void {
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    if (chapter === undefined) return;
    this.ctx.controllers.chapterSession.commitCurrentProgress(chapter, this.continuousVisibleScalarValue);
  }

  onContinuousReachStart(): void {
    this.continuousBoundary('previous', false);
  }

  onContinuousReachEnd(): void {
    this.continuousBoundary('next', false);
  }

  onContinuousBoundaryDrag(direction: ReaderPageTurnDirection): void {
    this.continuousBoundary(direction, true);
  }

  private continuousBoundary(direction: ReaderPageTurnDirection, _drag: boolean): void {
    if (direction === 'next') this.ctx.controllers.chapterSession.nextChapter();
    else this.ctx.controllers.chapterSession.previousChapter();
  }

  onContinuousManualInteraction(): void {
    this.ctx.controllers.playbackAndControl.invalidateSpeechFollow();
  }

  stepContinuousPage(direction: ReaderPageTurnDirection, viewportFraction: number = 0.85): ReaderPageTurnOutcome {
    const scroller = this.continuousScroller;
    if (scroller === undefined) return { kind: 'busy' };
    const height = Math.max(1, this.ctx.controllers.viewportAndPrefs.viewportHeight());
    const delta = height * viewportFraction * (direction === 'next' ? 1 : -1);
    try {
      scroller.scrollBy(0, delta);
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Continuous scroll warning: %{public}s', errorMessageOf(error as Error));
      return { kind: 'busy' };
    }
    return {
      kind: 'started',
    };
  }

  bindContinuousScroller(scroller: Scroller | undefined): void {
    this.continuousScroller = scroller;
  }

  bindContinuousProgrammaticScroll(begin: (() => void) | undefined): void {
    this.continuousProgrammaticScroll = begin;
  }

  bindContinuousAnchorSampler(sample: (() => void) | undefined): void {
    this.continuousAnchorSampler = sample;
  }

  continuousTtsHighlight(_renderRevision: number): ReaderContinuousHighlight | undefined {
    return this.continuousProjection.ttsHighlight(
      this.ctx.renderState.session.ttsState,
      this.ctx.renderState.session.ttsFollowHighlight,
    );
  }

  admitTextSelectionActivity(activity: ReaderTextSelectionActivity, owner: string, active: boolean): void {
    const previous = activity.active();
    activity.change(owner, active);
    const selected = activity.active();
    if (previous === selected) return;
    this.ctx.renderState.pageTurn.textSelectionActive = selected;
    if (!selected) return;
    if (!this.continuousActive()) {
      this.ctx.controllers.pageTurn.retirePointer();
    }
  }

  handleKeyEvent(event: KeyEvent): boolean {
    if (!this.ctx.controllers.chapterSession.mounted()) return false;
    const loading = this.shouldShowChapterLoading() || this.ctx.renderState.session.phase !== 'ready';
    const action = readerHardwareKeyboardShortcut(event, {
      bodyOwnsInput: !this.ctx.controllers.playbackAndControl.interactionBlockedOrSelectionActive() &&
        !ReaderNativeAlertWindow.isPresented() &&
        this.ctx.renderState.overlay.sessionLaunch === undefined,
      inputFocused: readerControlKeyboardVisible(ReaderWindowCoordinator.metrics()),
      selectionActive: this.ctx.renderState.pageTurn.textSelectionActive,
    });
    if (action === undefined) return false;
    if (loading && (action === 'next' || action === 'previous')) return false;
    if (action === 'back') {
      this.ctx.controllers.chapterSession.requestExit();
    } else if (action === 'next' || action === 'previous') {
      this.ctx.controllers.pageTurn.request(action);
    } else {
      this.ctx.controllers.playbackAndControl.openControl();
    }
    return true;
  }

  resetContinuousState(): void {
    this.continuousProjection.clear();
    this.continuousChrome = undefined;
    this.continuousScroller = undefined;
    this.continuousProgrammaticScroll = undefined;
    this.continuousAnchorSampler = undefined;
    this.continuousVisibleScalarValue = 0;
    this.continuousChangedFragmentIndex = -1;
    this.ctx.renderState.pageTurn.continuousRenderRevision += 1;
  }
}
