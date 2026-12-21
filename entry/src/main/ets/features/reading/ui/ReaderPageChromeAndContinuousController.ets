import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingProgress, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { readerControlKeyboardVisible } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerBeginTransition, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { readerRegisteredFontFamily } from '../../../ui/foundation/ReaderFonts';
import { ReaderNativeAlertWindow } from '../../../ui/platform/ReaderNativeAlertWindow';
import { formatReaderPageClock } from '../application/ReaderPageClock';
import { hasKnownReadingImageGeometry, type ReadingSessionChapter, type ReadingSessionImage } from '../application/ReadingChapterWindow';
import type { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import { emptyReadingChapterEnd } from '../application/ReadingMeasurementFacts';
import type { ReaderReadingImageResources } from '../application/ReaderReadingImageResources';
import type { ReadingPaginationKey } from '../application/ReadingPaginationIndex';
import type { ReaderProgressProducerGateway } from '../application/ReadingProgressCoordinator';
import { readerHardwareKeyboardShortcut } from '../application/ReadingPlatformBridge';
import type { ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import {
  READER_CHAPTER_LOADING_DELAY_MS,
  type ReaderChapterLoadSource,
  type ReaderChapterPresentationLease,
} from '../presentation/ReaderChapterPresentationGate';
import {
  ReaderFacingChapter,
  ReaderFacingChapterPreview,
  ReaderPageChromeSnapshot,
  ReaderPageOrdinal,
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
import type { ReaderContinuousHighlight, ReaderContinuousReadingProjection } from './ReaderContinuousReadingProjection';
import type { ReaderReadingMeasurementNative } from './ReaderReadingMeasurementNative';
import type { ReaderContinuousRenderFrame } from './ReaderContinuousReadingStage';
import {
  type ReaderPageTurnDirection,
  type ReaderPageTurnOutcome,
} from './ReaderPageGestureState';
import { readerNativeParagraphKey, type ReaderNativeParagraphResource } from './ReaderNativeParagraph';
import { READER_CHAPTER_TITLE_FONT_SIZE_FP } from './ReaderNativeTextMeasurement';
import {
  READER_PAGE_TURN_SLOT_A,
  READER_PAGE_TURN_SLOT_B,
} from './ReaderPageTurnStage';
import type { ReaderRetainedChapterFrame, ReaderPageChromeInputs } from './ReadingSessionContext';
import { readBatteryPercentSafe } from './ReadingRenderState';

export type ReaderReadingShortcut = ReaderPageTurnDirection | 'directory' | 'search';

export interface ReaderContinuousReadingEffects {
  readonly progressGateway: () => ReaderProgressProducerGateway;
  readonly refreshPageChrome: () => void;
  readonly captureRetainedFrame: (chrome?: ReaderPageChromeSnapshot) => ReaderRetainedChapterFrame | undefined;
  readonly retainContinuousFrame: (frame: ReaderContinuousRenderFrame) => void;
  readonly resolveVisibleImage: (scalar: number) => void;
  readonly recordProgress: (stored: LocalReadingProgress) => void;
  readonly finishScrollTurn: (direction?: ReaderPageTurnDirection) => void;
  readonly changeChapter: (direction: ReaderPageTurnDirection) => void;
  readonly expandChapter: (chapter: ReadingSessionChapter) => void;
  readonly requestCatalog?: () => void;
  readonly manualInteraction: () => void;
  readonly retirePagedInput: () => void;
  readonly requestBack: () => boolean;
  readonly dispatchShortcut: (action: ReaderReadingShortcut) => void;
}

/** Owns page chrome (clock + battery + progress/ordinal), continuous reading surface, chapter transition gate and device input routing. */
export class ReaderPageChromeAndContinuousController {
  private readonly ctx: ReaderPageChromeInputs;
  private readonly measurement: ReaderReadingMeasurementNative;
  private readonly images: ReaderReadingImageResources;
  private readonly effects: ReaderContinuousReadingEffects;
  private readonly projection: ReaderContinuousReadingProjection<ReadingSurfacePageFragment>;

  private clockTimer: number = -1;
  private continuousChrome: ReaderPageChromeSnapshot | undefined = undefined;
  private continuousScroller: Scroller | undefined = undefined;
  private continuousProgrammaticScroll: (() => void) | undefined = undefined;
  private continuousAnchorRevision: number = 0;
  private continuousInitialFragmentIndex: number = 0;
  private continuousInitialFragmentProgress: number = 0;
  private continuousProgressRevision: number = 0;
  private continuousSelection: number = -1;
  private continuousChapter: ReadingSessionChapter | undefined = undefined;
  private continuousChangedFragmentIndex: number = -1;
  private continuousTitleRecipe: ReaderNativeParagraphRecipe | undefined = undefined;
  private continuousUserInteractionActive: boolean = false;
  private continuousBoundaryTurnPending: boolean = false;
  private loadingDelayTimer: number = -1;
  private continuousStepSettleTimer: number = -1;

  constructor(ctx: ReaderPageChromeInputs, measurement: ReaderReadingMeasurementNative,
    images: ReaderReadingImageResources, effects: ReaderContinuousReadingEffects) {
    this.ctx = ctx;
    this.measurement = measurement;
    this.images = images;
    this.effects = effects;
    this.projection = ctx.renderState.published.continuousProjection;
  }

  // ---- Stage mode & chrome queries ----

  private continuousActive(): boolean {
    return this.ctx.renderState.continuousActive();
  }

  continuousVisibleScalar(): number {
    return this.ctx.renderState.published.continuousVisibleScalar;
  }

  // ---- Clock & Battery Chrome (fixes pageChromeBatteryPercent publish!) ----

  startClock(): void {
    this.stopClock();
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    this.refreshClock(lifecycle);
    this.armClock(lifecycle);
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
      this.effects.refreshPageChrome();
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
    const progress = this.ctx.renderState.progressAt(chapter.chapterIndex, page.startScalar, total);
    this.ctx.renderState.chrome.continuousChromeProgressText = formatReaderPageProgress(progress * 100);
  }

  pageChromeSnapshotFor(
    chapterIndex: number,
    chapterTitle: string,
    pageStartScalar: number,
    _pageEndScalar: number,
    layoutMap: ReadingSurfaceLayoutMap | undefined,
  ): ReaderPageChromeSnapshot {
    const scalarCount = Math.max(1, layoutMap?.scalarCount() ?? 1);
    const progress = this.ctx.renderState.progressAt(chapterIndex, pageStartScalar, scalarCount);
    const state = this.ctx.renderState;
    const contentVersion = state.published.chapterKeys.get(chapterIndex)?.contentVersion;
    const geometry = this.ctx.shared.pageGeometry;
    const metrics = ReaderWindowCoordinator.metrics();
    const key = contentVersion === undefined || contentVersion.length === 0
      ? geometry.existingChapterKey(state, this.ctx.route, metrics, chapterIndex)
      : geometry.chapterKey(state, this.ctx.route, metrics, chapterIndex, contentVersion);
    const ordinal = this.pageChromeOrdinal(key, pageStartScalar);
    const clock = this.ctx.renderState.chrome.pageChromeClockText;
    const battery = this.ctx.renderState.chrome.pageChromeBatteryPercent;
    const capsule = this.ctx.renderState.chrome.sessionCapsuleMeasurement;
    const sessionVisible = state.session.playbackCapsuleActive();
    const progressText = formatReaderPageProgress(progress * 100);
    return new ReaderPageChromeSnapshot(
      chapterTitle,
      clock,
      formatReaderPageOrdinal(ordinal),
      progressText,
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
      this.ctx.renderState.published.currentLayoutMap,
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
      this.ctx.renderState.published.currentLayoutMap,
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

  private pageChromeOrdinal(key: ReadingPaginationKey | undefined, pageStartScalar: number): ReaderPageOrdinal | undefined {
    if (key === undefined) return undefined;
    const index = this.ctx.renderState.published.physicalPagination.index;
    const found = index.findContainingPage(key, pageStartScalar);
    const last = index.findLastPage(key);
    if (found !== undefined && last !== undefined) {
      return new ReaderPageOrdinal(found.pageIndex, last.pageIndex + 1);
    }
    return undefined;
  }

  // ---- Chapter Presentation Gate & Transitions ----

  beginRetainedChapterPresentation(
    _chapterIndex: number,
    lifecycle: number,
    selection: number,
    source: ReaderChapterLoadSource,
  ): void {
    this.cancelChapterLoadingDelay();
    const retained = this.effects.captureRetainedFrame(this.continuousChrome);
    const lease = this.ctx.renderState.published.chapterPresentation.begin(lifecycle, selection, source, retained, readerMotionNowMs());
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
        this.ctx.renderState.published.chapterPresentation.owns(lease)) {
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
    const lease = this.ctx.renderState.published.chapterPresentation.current(lifecycle, selection);
    if (lease !== undefined) {
      this.ctx.renderState.published.chapterPresentation.markBodyReady(lease, readerMotionNowMs());
    }
  }

  finishRetainedChapterPresentation(lifecycle: number, selection: number): void {
    const lease = this.ctx.renderState.published.chapterPresentation.current(lifecycle, selection);
    if (lease !== undefined) {
      this.cancelChapterLoadingDelay();
      this.ctx.renderState.published.chapterPresentation.complete(lease);
    }
  }

  markChapterPresented(): void {
    this.ctx.renderState.pageTurn.chapterPresentationRevision += 1;
  }

  shouldShowChapterLoading(): boolean {
    return this.ctx.renderState.showChapterLoading(this.ctx.route.chapterSelectionToken());
  }

  clearChapterPresentation(): void {
    this.cancelChapterLoadingDelay();
    this.ctx.renderState.published.chapterPresentation.clear();
  }

  observeRetainedChapterCommit(targetChapterIndex: number, lifecycle: number, selection: number): void {
    if (!readerTransitionsEnabled()) return;
    const lease = this.ctx.renderState.published.chapterPresentation.current(lifecycle, selection);
    if (lease === undefined || lease.source === 'coldRemote') return;
    const origin = this.ctx.renderState.published.chapterPresentation.visibleOrigin(lease)?.context.chapter.chapterIndex;
    if (origin !== undefined && origin !== targetChapterIndex) {
      this.observeChapterTransition(lease.source, targetChapterIndex, origin);
    }
  }

  observeChapterTransition(source: 'local' | 'cache', targetChapterIndex: number, originChapterIndex?: number): void {
    if (!readerTransitionsEnabled()) return;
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
      chapterIdentity: this.projection.chapterIdentity,
      chapterIndex: chapter?.chapterIndex ?? this.projection.chapterIndex,
      chapterTitle: this.projection.chapterTitle,
      geometryKey: this.projection.geometryKey,
      titleRecipe: this.continuousTitleRecipe,
      fragments: this.projection.fragments,
      changedFragmentIndex: this.continuousChangedFragmentIndex,
      initialFragmentIndex: this.continuousInitialFragmentIndex,
      initialFragmentProgress: this.continuousInitialFragmentProgress,
      initialAnchorRevision: this.continuousAnchorRevision,
    };
  }

  rebuildContinuousFragments(preserveExisting: boolean = false, initialScalar?: number): void {
    const published = this.ctx.renderState.published;
    const chapter = published.currentChapter;
    if (chapter === undefined || published.currentLayoutMap === undefined) return;
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const appearance = this.ctx.renderState.chrome.appearanceSnapshot;
    const ui = this.ctx.route.uiContext();
    const horizontal = this.ctx.shared.pageGeometry.bodyTextHorizontalGeometry(layout, appearance.fontSize, ui);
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
      punctuationOverflow: horizontal.punctuationOverflow,
      rightPaintOutsetVp: horizontal.rightPaintOutsetVp,
      indentVp: ui.px2vp(ui.fp2px(readerAppearanceParagraphIndent(appearance.fontSize, appearance.indent))),
    };
    const layoutSignature = this.ctx.shared.pageGeometry.sessionPaginationLayoutSignature(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const imageHeightLimit = Math.max(style.lineHeight, layout.bodyHeight(false));
    const previousChapter = this.continuousChapter;
    const retainFragments = preserveExisting && previousChapter?.sourceId === chapter.sourceId &&
      previousChapter.bookId === chapter.bookId && previousChapter.chapterIndex === chapter.chapterIndex &&
      previousChapter.contentVersion === chapter.contentVersion &&
      this.projection.geometryKey === layoutSignature;
    const fragments = this.projection.project(
      chapter,
      published.currentParagraphRanges,
      retainFragments,
      (startScalar: number): ReadingSessionImage | undefined =>
        this.images.atScalar(startScalar),
      (id: string, image: ReadingSessionImage): ReadingSurfacePageFragment =>
        this.materializeContinuousImage(id, image, style.lineHeight, imageHeightLimit),
      (id: string, text: string, startScalar: number, endScalar: number): ReadingSurfacePageFragment =>
        this.materializeContinuousText(id, text, startScalar, endScalar, style),
    );
    const emptyEnd = emptyReadingChapterEnd(chapter.content, published.currentLayoutMap);
    if (emptyEnd !== undefined) {
      const retained = retainFragments ? this.projection.fragments[0] : undefined;
      const fallback = retained?.unavailable === 'chapter' ? retained :
        new ReadingSurfacePageFragment(`continuous:${chapter.chapterIndex}:empty`, '', true, 0, emptyEnd,
          undefined, style.lineHeight, undefined, style.lineHeight);
      fallback.unavailable = 'chapter';
      fragments.length = 0;
      fragments.push(fallback);
    }
    const measuredTitle = this.measurement.title();
    this.continuousTitleRecipe = measuredTitle?.text === chapter.chapterTitle ? measuredTitle : {
      key: readerNativeParagraphKey(), text: chapter.chapterTitle, startScalar: 0, firstLine: 0, lastLine: 0, wholeParagraph: true,
      style: { widthVp: style.widthVp, color: style.color, fontFamily: style.fontFamily, fontWeight: FontWeight.Bold,
        fontSize: READER_CHAPTER_TITLE_FONT_SIZE_FP, lineHeight: layout.titleLineHeightFp, letterSpacing: 0,
        alignment: TextAlign.Center, breakAll: true },
    };
    const targetScalar = initialScalar ?? this.ctx.renderState.published.continuousVisibleScalar;
    this.continuousChapter = chapter;
    this.continuousSelection = this.ctx.route.chapterSelectionToken();
    this.ctx.renderState.published.continuousVisibleScalar = targetScalar;
    this.continuousProgressRevision += 1;
    this.projection.commit(chapter, fragments, targetScalar, (): string => layoutSignature);
    if (initialScalar !== undefined) {
      const anchor = this.projection.anchor(targetScalar);
      this.continuousInitialFragmentIndex = anchor.index;
      this.continuousInitialFragmentProgress = anchor.progress;
      this.continuousAnchorRevision += 1;
    }
    this.continuousChangedFragmentIndex = -1;
    this.continuousBoundaryTurnPending = false;
    this.ctx.renderState.pageTurn.continuousRenderRevision += 1;
    if (previousChapter !== undefined && previousChapter !== chapter) {
      this.effects.retainContinuousFrame(this.continuousRenderFrame());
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
    const fragment = new ReadingSurfacePageFragment(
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
    if (image.state === 'failed') fragment.unavailable = 'image';
    return fragment;
  }

  refreshContinuousImageFragment(image: ReadingSessionImage): boolean {
    const chapter = this.ctx.renderState.published.currentChapter;
    const lineHeight = readerAppearanceLineHeight(this.ctx.renderState.chrome.appearanceSnapshot);
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const heightLimit = Math.max(lineHeight, layout.bodyHeight(false));
    const index = this.projection.replaceResolvedImage(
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
    const range = this.projection.admitVisibleRange(start, end, startProgress);
    if (range === undefined) return;
    if (range.scalar !== this.ctx.renderState.published.continuousVisibleScalar) {
      this.ctx.renderState.published.continuousVisibleScalar = range.scalar;
      this.continuousProgressRevision += 1;
    }
    this.projection.resolveVisibleImages(start, end, this.effects.resolveVisibleImage);
    const chapter = this.ctx.renderState.published.currentChapter;
    if (chapter !== undefined) {
      const count = Math.max(1, this.ctx.renderState.published.currentLayoutMap?.scalarCount() ?? 1);
      const progress = this.ctx.renderState.progressAt(chapter.chapterIndex, range.scalar, count);
      this.ctx.renderState.chrome.continuousChromeProgressText = formatReaderPageProgress(progress * 100);
      this.continuousChrome = this.continuousSnapshot(this.ctx.renderState.pageTurn.continuousRenderRevision, range.scalar, count);
    }
  }

  onContinuousScrollStopped(): void {
    this.clearContinuousStepSettleTimer();
    void this.sampleAndCommitContinuous().catch((error: Error): void => hilog.warn(0x5244, 'Reader',
      'Continuous scroll progress warning: %{private}s', errorMessageOf(error)));
  }

  sampleAndCommitContinuous(): Promise<void> {
    this.clearContinuousStepSettleTimer();
    this.continuousUserInteractionActive = false;
    this.continuousBoundaryTurnPending = false;
    const published = this.ctx.renderState.published;
    const lifecycle = published.lifecycleGeneration;
    const selection = this.ctx.route.chapterSelectionToken();
    const direction = published.pageTurnInput.rapidTurn;
    this.continuousProgrammaticScroll?.();
    const active = (): boolean => published.mounted && published.ready &&
      lifecycle === published.lifecycleGeneration && this.ctx.route.isReaderIdentityCurrent() &&
      this.continuousActive() && this.continuousChapter === published.currentChapter &&
      this.continuousSelection === selection;
    return this.ctx.shared.exitProgress.commitContinuous({
      active,
      suppressInitialUnverifiedPersist: (): boolean => published.suppressInitialUnverifiedPersist,
      identity: () => ({ sourceId: this.ctx.route.sourceId(), bookId: this.ctx.route.bookId() }),
      capture: () => {
        const chapter = published.currentChapter;
        const map = published.currentLayoutMap;
        if (chapter === undefined || map === undefined) return undefined;
        return {
          chapter,
          scalarCount: map.scalarCount(),
          scalar: this.ctx.renderState.published.continuousVisibleScalar,
          revision: this.continuousProgressRevision,
          ownsSample: (): boolean => active() && published.currentChapter === chapter &&
            this.ctx.route.chapterSelectionToken() === selection,
        };
      },
      latestSample: () => published.currentChapter,
      revision: (): number => this.continuousProgressRevision,
      visibleScalar: (): number => this.ctx.renderState.published.continuousVisibleScalar,
      gateway: this.effects.progressGateway,
      layout: () => this.ctx.shared.pageGeometry.progressLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
      publish: this.effects.recordProgress,
      completed: (): void => this.ctx.shared.autoPage.pageCommitted(),
      settled: (): void => this.effects.finishScrollTurn(published.mounted &&
        lifecycle === published.lifecycleGeneration && this.ctx.route.isReaderIdentityCurrent() &&
        selection === this.ctx.route.chapterSelectionToken() ? direction : undefined),
      failed: (error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Continuous scroll progress persist warning: %{private}s', errorMessageOf(error));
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

  private readContinuousOffsetY(scroller: Scroller, fallback: number = 0): number {
    try {
      return scroller.currentOffset()?.yOffset ?? fallback;
    } catch (_) {
      return fallback;
    }
  }

  private isContinuousScrollerAtStart(): boolean {
    const scroller = this.continuousScroller;
    if (scroller === undefined) return false;
    return this.readContinuousOffsetY(scroller, Number.POSITIVE_INFINITY) <= 0.5;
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

  private clearContinuousStepSettleTimer(): void {
    if (this.continuousStepSettleTimer >= 0) {
      clearTimeout(this.continuousStepSettleTimer);
      this.continuousStepSettleTimer = -1;
    }
  }

  private advanceContinuousBoundary(direction: ReaderPageTurnDirection, manual: boolean = false): ReaderPageTurnOutcome | undefined {
    const chapter = this.ctx.renderState.published.currentChapter;
    const range = chapter?.documentRange;
    if (chapter !== undefined && range !== undefined &&
      (direction === 'next' ? range.endScalar < range.totalScalars : range.startScalar > 0)) {
      this.continuousUserInteractionActive = false;
      this.effects.expandChapter(chapter);
      return { kind: 'preparing' };
    }
    if (chapter !== undefined &&
      this.ctx.shared.chapterWindow.adjacentChapterIndex(chapter.chapterIndex, direction === 'next' ? 1 : -1) === undefined) {
      const catalogPending = this.ctx.renderState.published.catalogPending;
      const catalogFailed = this.ctx.renderState.session?.entryCatalogLoadFailed === true;
      if (catalogPending || catalogFailed) {
        if (catalogFailed && manual) {
          this.effects.requestCatalog?.();
          return { kind: 'preparing' };
        }
        if (catalogPending) return { kind: 'preparing' };
        // Non-manual edge with failed catalog must neither hammer requestCatalog() nor falsely end at book end.
        return { kind: 'busy' };
      }
      return undefined;
    }
    if (this.continuousBoundaryTurnPending) return { kind: 'preparing' };
    this.continuousUserInteractionActive = false;
    this.continuousBoundaryTurnPending = true;
    this.effects.changeChapter(direction);
    return { kind: 'preparing' };
  }

  private continuousBoundary(direction: ReaderPageTurnDirection, drag: boolean): void {
    if (!this.continuousActive() || this.continuousBoundaryTurnPending) return;
    if (!this.continuousUserInteractionActive) return;
    if (direction === 'previous'
      ? ((!drag && this.projection.visibleStart > 0) || !this.isContinuousScrollerAtStart())
      : !this.isContinuousScrollerAtEnd()) return;
    this.clearContinuousStepSettleTimer();
    this.advanceContinuousBoundary(direction, true);
  }

  onContinuousManualInteraction(): void {
    this.continuousUserInteractionActive = true;
    this.effects.manualInteraction();
  }

  followContinuousScalar(scalar: number): boolean {
    const anchor = this.projection.anchor(scalar);
    if (anchor.index >= this.projection.visibleStart && anchor.index <= this.projection.visibleEnd) return true;
    const scroller = this.continuousScroller;
    if (scroller === undefined) return false;
    this.continuousProgrammaticScroll?.();
    const titleOffset = this.projection.chapterTitle.length > 0 ? 1 : 0;
    scroller.scrollToIndex(anchor.index + titleOffset, false, ScrollAlign.START);
    return true;
  }

  stepContinuousPage(direction: ReaderPageTurnDirection, viewportFraction: number = 0.85,
    manual: boolean = false): ReaderPageTurnOutcome {
    const scroller = this.continuousScroller;
    if (scroller === undefined) return { kind: 'busy' };
    this.clearContinuousStepSettleTimer();
    const atBoundary = direction === 'next' ? this.isContinuousScrollerAtEnd() : this.isContinuousScrollerAtStart();
    if (atBoundary) {
      return this.advanceContinuousBoundary(direction, manual) ??
        { kind: 'boundary', edge: direction === 'next' ? 'end' : 'start' };
    }
    const height = Math.max(1, this.ctx.shared.pageGeometry.sessionViewportHeight(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()));
    const delta = height * viewportFraction * (direction === 'next' ? 1 : -1);
    const beforeOffset = this.readContinuousOffsetY(scroller, 0);
    const beforeRevision = this.continuousProgressRevision;
    const chapter = this.ctx.renderState.published.currentChapter;
    const selection = this.ctx.route.chapterSelectionToken();
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    try {
      this.continuousProgrammaticScroll?.();
      scroller.scrollBy(0, delta);
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Continuous scroll warning: %{private}s', errorMessageOf(error as Error));
      return { kind: 'busy' };
    }
    this.continuousStepSettleTimer = setTimeout((): void => {
      this.continuousStepSettleTimer = -1;
      if (!this.continuousActive() || !this.ctx.renderState.published.mounted ||
        this.ctx.renderState.published.lifecycleGeneration !== lifecycle ||
        this.ctx.route.chapterSelectionToken() !== selection ||
        this.ctx.renderState.published.currentChapter !== chapter ||
        this.continuousScroller !== scroller) {
        return;
      }
      const afterOffset = this.readContinuousOffsetY(scroller, beforeOffset);
      if (Math.abs(afterOffset - beforeOffset) <= 0.5 && this.continuousProgressRevision === beforeRevision) {
        if (direction === 'next' ? this.isContinuousScrollerAtEnd() : this.isContinuousScrollerAtStart()) {
          if (this.advanceContinuousBoundary(direction, manual) === undefined && direction === 'next') {
            this.ctx.shared.autoPage.endAtBookEnd();
          }
        } else {
          this.onContinuousScrollStopped();
        }
      }
    }, 180);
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

  continuousTtsHighlight(_renderRevision: number): ReaderContinuousHighlight | undefined {
    return this.projection.ttsHighlight(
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
      this.effects.retirePagedInput();
    }
  }

  clearTextSelection(activity: ReaderTextSelectionActivity): void {
    activity.clear();
    this.ctx.renderState.pageTurn.textSelectionActive = false;
    this.ctx.renderState.pageTurn.clearTextSelectionRevision += 1;
  }

  handleKeyEvent(event: KeyEvent): boolean {
    if (!this.ctx.renderState.published.mounted) return false;
    if (readerHardwareKeyboardShortcut(event, {
      bodyOwnsInput: !ReaderNativeAlertWindow.isPresented(),
      inputFocused: false,
      selectionActive: false,
    }) === 'back') return this.effects.requestBack();
    const loading = this.shouldShowChapterLoading() || this.ctx.renderState.session.phase !== 'ready';
    const action = readerHardwareKeyboardShortcut(event, {
      bodyOwnsInput: this.ctx.renderState.pageInteractionEnabled(this.ctx.route) &&
        !this.ctx.renderState.pageTurn.textSelectionActive && !ReaderNativeAlertWindow.isPresented() &&
        this.ctx.renderState.overlay.sessionLaunch === undefined,
      inputFocused: readerControlKeyboardVisible(ReaderWindowCoordinator.metrics()),
      selectionActive: this.ctx.renderState.pageTurn.textSelectionActive,
    });
    if (action === undefined) return false;
    if (loading && (action === 'next' || action === 'previous')) return false;
    this.effects.dispatchShortcut(action === 'back' ? 'search' : action);
    return true;
  }

  resetContinuousState(): void {
    this.clearContinuousStepSettleTimer();
    this.continuousUserInteractionActive = false;
    this.continuousBoundaryTurnPending = false;
    this.projection.clear();
    this.continuousChapter = undefined;
    this.continuousSelection = -1;
    this.continuousProgressRevision += 1;
    this.continuousChrome = undefined;
    this.continuousScroller = undefined;
    this.continuousProgrammaticScroll = undefined;
    this.ctx.renderState.published.continuousVisibleScalar = 0;
    this.continuousChangedFragmentIndex = -1;
    this.ctx.renderState.pageTurn.continuousRenderRevision += 1;
  }
}
