import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { createCoreReadingLayout } from '../application/ReadingMeasurementFacts';
import { readerControlKeyboardVisible } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerBeginTransition, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { readerRegisteredFontFamily } from '../../../ui/foundation/ReaderFonts';
import { ReaderNativeAlertWindow } from '../../../ui/platform/ReaderNativeAlertWindow';
import { formatReaderPageClock } from '../application/ReaderPageClock';
import { wholeBookProgressPercent } from '../application/LocalReadingWholeBookProgress';
import { hasKnownReadingImageGeometry, type ReadingSessionChapter, type ReadingSessionImage } from '../application/ReadingChapterWindow';
import type { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import type { ReadingPaginationKey } from '../application/ReadingPaginationIndex';
import { readerHardwareKeyboardShortcut } from '../application/ReadingPlatformBridge';
import type { ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import {
  READER_CHAPTER_LOADING_DELAY_MS,
  ReaderChapterPresentationGate,
  type ReaderChapterLoadSource,
  type ReaderChapterPresentationLease,
} from '../presentation/ReaderChapterPresentationGate';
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
  type ReaderNativeTextStyle,
} from '../presentation/ReadingPhysicalPageModels';
import { readerAppearanceLineHeight, readerAppearanceParagraphIndent, readerAppearanceSnapshotFontFamily,
  readerAppearanceThemeStyle, readerAppearanceUsesJustify } from './ReaderAppearanceRenderStyle';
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
import { readerNativeParagraphKey, type ReaderNativeParagraphResource } from './ReaderNativeParagraph';
import { READER_CHAPTER_TITLE_FONT_SIZE_FP } from './ReaderNativeTextMeasurement';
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
  private continuousProgressRevision: number = 0;
  private continuousSelection: number = -1;
  private continuousChapter: ReadingSessionChapter | undefined = undefined;
  private continuousChangedFragmentIndex: number = -1;
  private continuousTitleRecipe: ReaderNativeParagraphRecipe | undefined = undefined;
  private continuousUserInteractionActive: boolean = false;
  private continuousBoundaryTurnPending: boolean = false;
  private activeClockLifecycle: number = 0;
  private transitionToken: number = 0;
  private loadingDelayTimer: number = -1;

  constructor(ctx: ReadingSessionContext) {
    this.ctx = ctx;
  }

  // ---- Stage mode & chrome queries ----

  renderStageKind(_publishedRevision?: number): ReaderRenderStageKind {
    const settings = this.ctx.renderState.chrome.readerSettingsSnapshot;
    return readerRenderStageKind(settings.navigationMode, this.hasContinuousRenderContent());
  }

  continuousActive(): boolean {
    return this.renderStageKind() === 'continuous';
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
    const chapter = this.ctx.renderState.published.currentChapter;
    if (chapter === undefined) return READER_CONTROL_PROGRESS_MIN;
    const scalar = this.continuousActive()
      ? this.continuousVisibleScalarValue
      : (this.ctx.renderState.published.currentPage?.startScalar ?? 0);
    const map = this.ctx.renderState.published.materializedContext()?.layoutMap;
    const total = Math.max(1, map?.scalarCount() ?? 1);
    const ratio = this.progressAt(chapter.chapterIndex, scalar, total);
    return Math.max(READER_CONTROL_PROGRESS_MIN, Math.min(READER_CONTROL_PROGRESS_MAX, Math.round(ratio * 1000) / 10));
  }

  // ---- Clock & Battery Chrome (fixes pageChromeBatteryPercent publish!) ----

  startClock(): void {
    this.stopClock();
    this.activeClockLifecycle = this.ctx.renderState.published.lifecycleGeneration;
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
    if (!this.ctx.renderState.published.mounted) return;
    const now = new Date();
    const delayMs = Math.max(1000, (60 - now.getSeconds()) * 1000 - now.getMilliseconds());
    this.clockTimer = setTimeout((): void => {
      this.clockTimer = -1;
      if (!this.ctx.renderState.published.mounted ||
        lifecycle !== this.ctx.renderState.published.lifecycleGeneration) {
        return;
      }
      this.refreshClock(lifecycle);
      this.armClock(lifecycle);
    }, delayMs);
  }

  private refreshClock(lifecycle: number): void {
    if (!this.ctx.renderState.published.mounted ||
      lifecycle !== this.ctx.renderState.published.lifecycleGeneration) {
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
    if (this.ctx.renderState.published.ready) {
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
    const page = this.ctx.renderState.published.currentPage;
    const chapter = this.ctx.renderState.published.currentChapter;
    const context = this.ctx.renderState.published.materializedContext();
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
    _progressText?: string,
  ): ReaderPageChromeSnapshot {
    const chapter = this.ctx.renderState.published.currentChapter;
    if (chapter === undefined) return this.currentBodyChrome();
    return this.pageChromeSnapshotFor(
      chapter.chapterIndex,
      chapter.chapterTitle,
      scalar,
      scalar,
      this.ctx.renderState.published.materializedContext()?.layoutMap,
    );
  }

  currentFacing(_renderRevision: number): ReaderFacingChapter | undefined {
    const chapter = this.ctx.renderState.published.currentChapter;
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

  private paginationKey(chapterIndex: number, contentVersion: string | undefined): ReadingPaginationKey | undefined {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    if (contentVersion === undefined || contentVersion.length === 0) return this.ctx.controllers.pagination.existingChapterKey(chapterIndex);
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
    this.cancelChapterLoadingDelay();
    const retained = this.ctx.controllers.pagination.captureRetainedFrame(this.currentPage(), this.continuousChrome);
    const lease = this.chapterPresentationGate.begin(lifecycle, selection, source, retained, readerMotionNowMs());
    if (source === 'coldRemote') {
      this.armChapterLoadingDelay(lease, lifecycle, selection);
    }
  }

  private armChapterLoadingDelay(lease: ReaderChapterPresentationLease, lifecycle: number, selection: number): void {
    this.cancelChapterLoadingDelay();
    this.loadingDelayTimer = setTimeout((): void => {
      this.loadingDelayTimer = -1;
      if (this.ctx.renderState.published.mounted &&
        lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
        selection === this.ctx.route.chapterSelectionToken() &&
        this.chapterPresentationGate.owns(lease)) {
        this.markChapterPresented();
      }
    }, READER_CHAPTER_LOADING_DELAY_MS);
  }

  private cancelChapterLoadingDelay(): void {
    if (this.loadingDelayTimer < 0) return;
    clearTimeout(this.loadingDelayTimer);
    this.loadingDelayTimer = -1;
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
      this.cancelChapterLoadingDelay();
      this.chapterPresentationGate.complete(lease);
    }
  }

  markChapterPresented(): void {
    this.ctx.renderState.pageTurn.chapterPresentationRevision += 1;
  }

  shouldShowChapterLoading(): boolean {
    void this.ctx.renderState.pageTurn.chapterPresentationRevision;
    if (this.ctx.renderState.session.loadingChapterIndex === undefined) return false;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const selection = this.ctx.route.chapterSelectionToken();
    const lease = this.chapterPresentationGate.current(lifecycle, selection);
    if (lease === undefined) return this.ctx.renderState.session.phase === 'loading';
    return this.chapterPresentationGate.shouldShowLoading(lease, readerMotionNowMs());
  }

  clearChapterPresentation(): void {
    this.cancelChapterLoadingDelay();
    this.chapterPresentationGate.clear();
  }

  observeRetainedChapterCommit(targetChapterIndex: number, lifecycle: number, selection: number): void {
    if (!readerTransitionsEnabled()) return;
    const lease = this.chapterPresentationGate.current(lifecycle, selection);
    if (lease === undefined || lease.source === 'coldRemote') return;
    const origin = this.chapterPresentationGate.visibleOrigin(lease)?.context.chapter.chapterIndex;
    if (origin !== undefined && origin !== targetChapterIndex) {
      this.observeChapterTransition(lease.source, targetChapterIndex, origin);
    }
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
    const chapter = this.ctx.renderState.published.currentChapter;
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
    const chapter = this.ctx.renderState.published.currentChapter;
    const context = this.ctx.renderState.published.materializedContext();
    if (chapter === undefined || context === undefined) return;
    const viewport = this.ctx.controllers.viewportAndPrefs;
    const layout = viewport.layoutSnapshot();
    const appearance = viewport.appearanceSnapshot();
    const ui = this.ctx.route.uiContext();
    const pagination = this.ctx.controllers.pagination;
    const measurement = pagination.nativeMeasurement;
    const style: ReaderNativeTextStyle = {
      widthVp: layout.bodyWidth(),
      fontFamily: readerRegisteredFontFamily(ui.getFont(), readerAppearanceSnapshotFontFamily(appearance)),
      fontSize: appearance.fontSize,
      fontWeight: FontWeight.Regular,
      lineHeight: readerAppearanceLineHeight(appearance),
      letterSpacing: appearance.letterSpacing,
      color: readerAppearanceThemeStyle(appearance.activeTheme).ink,
      alignment: readerAppearanceUsesJustify(appearance.alignment) ? TextAlign.JUSTIFY : TextAlign.Start,
      breakAll: false,
      bookBody: true,
      punctuationOverflow: measurement.punctuationOverflow,
      indentVp: ui.px2vp(ui.fp2px(readerAppearanceParagraphIndent(appearance.fontSize, appearance.indent))),
    };
    const layoutSignature = viewport.paginationLayoutSignature();
    const imageHeightLimit = Math.max(style.lineHeight, layout.bodyHeight(false));
    const previousChapter = this.continuousChapter;
    const retainFragments = preserveExisting && previousChapter?.sourceId === chapter.sourceId &&
      previousChapter.bookId === chapter.bookId && previousChapter.chapterIndex === chapter.chapterIndex &&
      previousChapter.contentVersion === chapter.contentVersion &&
      this.continuousProjection.geometryKey === layoutSignature;
    const fragments = this.continuousProjection.project(
      chapter,
      context.paragraphRanges,
      retainFragments,
      (startScalar: number): ReadingSessionImage | undefined =>
        this.ctx.controllers.pagination.imageResources.atScalar(startScalar),
      (id: string, image: ReadingSessionImage): ReadingSurfacePageFragment =>
        this.materializeContinuousImage(id, image, style.lineHeight, imageHeightLimit),
      (id: string, text: string, startScalar: number, endScalar: number): ReadingSurfacePageFragment =>
        this.materializeContinuousText(id, text, startScalar, endScalar, style),
    );
    const measuredTitle = measurement.title();
    this.continuousTitleRecipe = measuredTitle?.text === chapter.chapterTitle ? measuredTitle : {
      key: readerNativeParagraphKey(), text: chapter.chapterTitle, startScalar: 0, firstLine: 0, lastLine: 0, wholeParagraph: true,
      style: { widthVp: style.widthVp, color: style.color, fontFamily: style.fontFamily, fontWeight: FontWeight.Bold,
        fontSize: READER_CHAPTER_TITLE_FONT_SIZE_FP, lineHeight: layout.titleLineHeightFp, letterSpacing: 0,
        alignment: TextAlign.Center, breakAll: true },
    };
    const targetScalar = initialScalar ?? this.continuousVisibleScalarValue;
    this.continuousChapter = chapter;
    this.continuousSelection = this.ctx.route.chapterSelectionToken();
    this.continuousVisibleScalarValue = targetScalar;
    this.continuousProgressRevision += 1;
    this.continuousProjection.commit(chapter, fragments, targetScalar, (): string => layoutSignature);
    this.ctx.renderState.published.continuousRenderContent = this.continuousProjection.fragments.length > 0;
    if (initialScalar !== undefined) {
      const anchor = this.continuousProjection.anchor(targetScalar);
      this.continuousInitialFragmentIndex = anchor.index;
      this.continuousInitialFragmentProgress = anchor.progress;
      this.continuousAnchorRevision += 1;
    }
    this.continuousChangedFragmentIndex = -1;
    this.continuousBoundaryTurnPending = false;
    this.ctx.renderState.pageTurn.continuousRenderRevision += 1;
    if (previousChapter !== undefined && previousChapter !== chapter) {
      pagination.retainNativeParagraphResources(this.continuousRenderFrame());
      pagination.releaseUnretainedReadingImages();
    }
  }

  private materializeContinuousText(
    id: string,
    text: string,
    startScalar: number,
    endScalar: number,
    style: ReaderNativeTextStyle,
  ): ReadingSurfacePageFragment {
    const fragment = new ReadingSurfacePageFragment(id, text, true, startScalar, endScalar);
    fragment.nativeParagraph = { key: readerNativeParagraphKey(), text, startScalar,
      firstLine: 0, lastLine: 0, wholeParagraph: true, style };
    fragment.nativeParagraphFirst = true;
    return fragment;
  }

  private materializeContinuousImage(id: string, image: ReadingSessionImage, lineHeight: number, heightLimit: number): ReadingSurfacePageFragment {
    const ready = image.state === 'ready';
    const knownHeight = image.displayHeight ?? 0;
    const height = (ready || hasKnownReadingImageGeometry(image)) && knownHeight > 0 ? Math.min(heightLimit, knownHeight) : lineHeight;
    return new ReadingSurfacePageFragment(
      id,
      '',
      true,
      image.startScalar,
      image.endScalar,
      ready ? image.pixelMap : undefined,
      height,
      ready ? image.fileUri : undefined,
      height,
      image.imageWidthBasisPoints,
    );
  }

  refreshContinuousImageFragment(image: ReadingSessionImage): boolean {
    const chapter = this.ctx.renderState.published.currentChapter;
    const viewport = this.ctx.controllers.viewportAndPrefs;
    const lineHeight = readerAppearanceLineHeight(viewport.appearanceSnapshot());
    const heightLimit = Math.max(lineHeight, viewport.layoutSnapshot().bodyHeight(false));
    const index = this.continuousProjection.replaceResolvedImage(
      chapter,
      image,
      (id: string, resolved: ReadingSessionImage): ReadingSurfacePageFragment =>
        this.materializeContinuousImage(id, resolved, lineHeight, heightLimit),
    );
    if (index === undefined) return false;
    this.continuousChangedFragmentIndex = index;
    this.ctx.renderState.pageTurn.continuousRenderRevision += 1;
    return true;
  }

  onContinuousVisibleRangeChanged(start: number, end: number, startProgress: number): void {
    const range = this.continuousProjection.admitVisibleRange(start, end, startProgress);
    if (range === undefined) return;
    if (range.scalar !== this.continuousVisibleScalarValue) {
      this.continuousVisibleScalarValue = range.scalar;
      this.continuousProgressRevision += 1;
    }
    this.continuousProjection.resolveVisibleImages(start, end, (scalar: number): void => {
      this.ctx.controllers.pagination.resolveContinuousImage(scalar);
    });
    const chapter = this.ctx.renderState.published.currentChapter;
    if (chapter !== undefined) {
      const count = Math.max(1, this.ctx.renderState.published.materializedContext()?.layoutMap.scalarCount() ?? 1);
      const progress = this.progressAt(chapter.chapterIndex, range.scalar, count);
      this.ctx.renderState.chrome.continuousChromeProgressText = formatReaderPageProgress(progress * 100);
      this.continuousChrome = this.continuousSnapshot(this.ctx.renderState.pageTurn.continuousRenderRevision, range.scalar, count);
    }
  }

  onContinuousScrollStopped(): void {
    void this.sampleAndCommitContinuous().catch((error: Error): void => hilog.warn(0x5244, 'Reader',
      'Continuous scroll progress warning: %{public}s', errorMessageOf(error)));
  }

  sampleAndCommitContinuous(): Promise<void> {
    this.continuousUserInteractionActive = false;
    this.continuousBoundaryTurnPending = false;
    const session = this.ctx.controllers.chapterSession;
    const pagination = this.ctx.controllers.pagination;
    const viewport = this.ctx.controllers.viewportAndPrefs;
    const lifecycle = session.lifecycleGeneration();
    const selection = this.ctx.route.chapterSelectionToken();
    const direction = this.ctx.controllers.pageTurn.inFlightDirection();
    this.continuousProgrammaticScroll?.();
    const active = (): boolean => session.mounted() && session.ready() &&
      lifecycle === session.lifecycleGeneration() && this.ctx.route.isReaderIdentityCurrent() &&
      this.continuousActive() && this.continuousChapter === pagination.currentChapterMaybe() &&
      this.continuousSelection === selection;
    return this.ctx.shared.exitProgress.commitContinuous({
      active,
      suppressInitialUnverifiedPersist: (): boolean => session.shouldSuppressInitialProgressPersist(),
      identity: () => ({ sourceId: this.ctx.route.sourceId(), bookId: this.ctx.route.bookId() }),
      capture: () => {
        const chapter = pagination.currentChapterMaybe();
        const map = pagination.currentMaterializedContext()?.layoutMap;
        if (chapter === undefined || map === undefined) return undefined;
        return {
          chapter,
          scalarCount: map.scalarCount(),
          scalar: this.continuousVisibleScalarValue,
          revision: this.continuousProgressRevision,
          ownsSample: (): boolean => active() && pagination.currentChapterMaybe() === chapter &&
            this.ctx.route.chapterSelectionToken() === selection,
        };
      },
      latestSample: () => pagination.currentChapterMaybe(),
      revision: (): number => this.continuousProgressRevision,
      visibleScalar: (): number => this.continuousVisibleScalarValue,
      gateway: () => session.progressGateway(),
      layout: () => {
        const layout = viewport.layoutSnapshot();
        const appearance = viewport.appearanceSnapshot();
        return createCoreReadingLayout(layout.viewportWidth, layout.viewportHeight,
          appearance.fontSize, appearance.lineHeightMultiplier);
      },
      publish: (stored): void => session.recordCommittedProgress(stored),
      completed: (): void => this.ctx.controllers.playbackAndControl.autoPageCoordinator.pageCommitted(),
      settled: (): void => {
        if (session.mounted() && lifecycle === session.lifecycleGeneration() &&
          this.ctx.route.isReaderIdentityCurrent() && selection === this.ctx.route.chapterSelectionToken() &&
          direction !== undefined) {
          this.ctx.controllers.pageTurn.completeRapid(direction);
        }
        this.ctx.controllers.pageTurn.drain();
      },
      failed: (error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Continuous scroll progress persist warning: %{public}s', errorMessageOf(error));
      },
    });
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

  private isContinuousScrollerAtStart(): boolean {
    const scroller = this.continuousScroller;
    if (scroller === undefined) return false;
    try {
      return (scroller.currentOffset()?.yOffset ?? 0) <= 0.5;
    } catch (_) {
      return false;
    }
  }

  private isContinuousScrollerAtEnd(): boolean {
    const scroller = this.continuousScroller;
    if (scroller === undefined) return false;
    try {
      return scroller.isAtEnd();
    } catch (_) {
      return false;
    }
  }

  private continuousBoundary(direction: ReaderPageTurnDirection, drag: boolean): void {
    if (!this.continuousActive() || this.continuousBoundaryTurnPending) return;
    if (!this.continuousUserInteractionActive) return;
    if (direction === 'previous'
      ? ((!drag && this.continuousProjection.visibleStart > 0) || !this.isContinuousScrollerAtStart())
      : !this.isContinuousScrollerAtEnd()) return;
    const chapter = this.ctx.renderState.published.currentChapter;
    const range = chapter?.documentRange;
    if (chapter !== undefined && range !== undefined && (direction === 'next' ? range.endScalar < range.totalScalars : range.startScalar > 0)) {
      this.continuousUserInteractionActive = false;
      this.ctx.controllers.chapterSession.expandEntryWindow(chapter);
      return;
    }
    if (chapter !== undefined &&
      this.ctx.shared.chapterWindow.adjacentChapterIndex(chapter.chapterIndex, direction === 'next' ? 1 : -1) === undefined) {
      return;
    }
    this.continuousUserInteractionActive = false;
    this.continuousBoundaryTurnPending = true;
    if (direction === 'next') this.ctx.controllers.chapterSession.nextChapter();
    else this.ctx.controllers.chapterSession.previousChapter();
  }

  onContinuousManualInteraction(): void {
    this.continuousUserInteractionActive = true;
    this.ctx.controllers.playbackAndControl.manualInteraction();
  }

  followContinuousScalar(scalar: number): boolean {
    const anchor = this.continuousProjection.anchor(scalar);
    if (anchor.index >= this.continuousProjection.visibleStart && anchor.index <= this.continuousProjection.visibleEnd) return true;
    const scroller = this.continuousScroller;
    if (scroller === undefined) return false;
    this.continuousProgrammaticScroll?.();
    scroller.scrollToIndex(anchor.index, false, ScrollAlign.START);
    return true;
  }

  stepContinuousPage(direction: ReaderPageTurnDirection, viewportFraction: number = 0.85): ReaderPageTurnOutcome {
    const scroller = this.continuousScroller;
    if (scroller === undefined) return { kind: 'busy' };
    const height = Math.max(1, this.ctx.shared.pageGeometry.sessionViewportHeight(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()));
    const delta = height * viewportFraction * (direction === 'next' ? 1 : -1);
    try {
      this.continuousProgrammaticScroll?.();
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
    if (!this.ctx.renderState.published.mounted) return false;
    if (readerHardwareKeyboardShortcut(event, {
      bodyOwnsInput: !ReaderNativeAlertWindow.isPresented(),
      inputFocused: false,
      selectionActive: false,
    }) === 'back') return this.ctx.controllers.playbackAndControl.requestBack();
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
    if (action === 'next' || action === 'previous') {
      this.ctx.controllers.pageTurn.request(action);
    } else {
      this.ctx.controllers.playbackAndControl.openControl(action === 'directory' ? 'moduleDirectory' : 'quickSearch');
    }
    return true;
  }

  resetContinuousState(): void {
    this.continuousUserInteractionActive = false;
    this.continuousBoundaryTurnPending = false;
    this.continuousProjection.clear();
    this.ctx.renderState.published.continuousRenderContent = false;
    this.continuousChapter = undefined;
    this.continuousSelection = -1;
    this.continuousProgressRevision += 1;
    this.continuousChrome = undefined;
    this.continuousScroller = undefined;
    this.continuousProgrammaticScroll = undefined;
    this.continuousAnchorSampler = undefined;
    this.continuousVisibleScalarValue = 0;
    this.continuousChangedFragmentIndex = -1;
    this.continuousBoundaryTurnPending = false;
    this.ctx.renderState.pageTurn.continuousRenderRevision += 1;
  }
}
