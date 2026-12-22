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
  readonly completeEntryWindow?: (chapter: ReadingSessionChapter) => Promise<void>;
  readonly confirmAutomaticBoundary?: (generation: number) => void;
  readonly requestCatalog?: () => void;
  readonly manualInteraction: () => void;
  readonly retirePagedInput: () => void;
  readonly requestBack: () => boolean;
  readonly dispatchShortcut: (action: ReaderReadingShortcut) => void;
}

const AUTO_SCROLL_SETTLE_DELAY_MS = 180;
const AUTO_SCROLL_MAX_IDLE_RECHECKS = 2;
const AUTO_SCROLL_MAX_MOVING_RECHECKS = 4;

interface ContinuousEndCheck {
  atEnd: boolean;
  failed: boolean;
}

interface ReaderAutomaticContinuousScroll {
  generation: number;
  chapter: ReadingSessionChapter;
  selection: number;
  lifecycle: number;
  scroller: Scroller;
  initialOffset: number;
  initialRevision: number;
  observedOffset: number | undefined;
  observedRevision: number | undefined;
  settleTimer: number;
  recheckCount: number;
  expansionAttempts: number;
  windowExpanding: boolean;
}

function sameContinuousChapterIdentity(
  left: ReadingSessionChapter | undefined,
  right: ReadingSessionChapter | undefined,
): boolean {
  return left !== undefined && right !== undefined &&
    left.sourceId === right.sourceId &&
    left.bookId === right.bookId &&
    left.chapterIndex === right.chapterIndex &&
    left.contentVersion === right.contentVersion;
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
  private continuousScrollerToken: object | undefined = undefined;
  private continuousProgrammaticScroll: (() => void) | undefined = undefined;
  private continuousProgrammaticScrollToken: object | undefined = undefined;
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
  private automaticScroll: ReaderAutomaticContinuousScroll | undefined = undefined;
  private expandedWindowLayoutRevision: number = -1;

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
    const capsule = state.activeSessionCapsuleFootprint();
    const progressText = formatReaderPageProgress(progress * 100);
    return new ReaderPageChromeSnapshot(
      chapterTitle,
      clock,
      formatReaderPageOrdinal(ordinal),
      progressText,
      capsule.visible,
      capsule.width,
      capsule.height,
      battery,
    );
  }

  currentBodyChrome(): ReaderPageChromeSnapshot {
    if (this.continuousActive() && this.continuousChrome !== undefined) {
      const capsule = this.ctx.renderState.activeSessionCapsuleFootprint();
      if (this.continuousChrome.sessionVisible === capsule.visible &&
        this.continuousChrome.sessionWidth === capsule.width &&
        this.continuousChrome.sessionHeight === capsule.height) {
        return this.continuousChrome;
      }
      return new ReaderPageChromeSnapshot(
        this.continuousChrome.topStartText,
        this.continuousChrome.topEndText,
        this.continuousChrome.bottomStartText,
        this.continuousChrome.bottomEndText,
        capsule.visible,
        capsule.width,
        capsule.height,
        this.continuousChrome.batteryPercent,
      );
    }
    const page = this.ctx.renderState.published.currentPage;
    const chapter = this.ctx.renderState.published.currentChapter;
    if (page === undefined || chapter === undefined) {
      const capsule = this.ctx.renderState.activeSessionCapsuleFootprint();
      return new ReaderPageChromeSnapshot(
        this.ctx.renderState.chrome.chapterTitle,
        this.ctx.renderState.chrome.pageChromeClockText,
        '',
        this.ctx.renderState.chrome.continuousChromeProgressText,
        capsule.visible,
        capsule.width,
        capsule.height,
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
    const sameChapter = sameContinuousChapterIdentity(previousChapter, chapter);
    if (!sameChapter) {
      this.cancelAutomaticScroll();
      this.expandedWindowLayoutRevision = -1;
    }
    this.ctx.renderState.pageTurn.continuousRenderRevision += 1;
    if (previousChapter !== undefined && !sameChapter) {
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

  onAutomaticPlaybackInactive(): void {
    const scroll = this.automaticScroll;
    this.cancelAutomaticScroll();
    if (scroll !== undefined) {
      const playback = this.ctx.shared.autoPage.snapshot();
      if (playback.status === 'paused' && playback.awaitingPageCommit && playback.generation === scroll.generation) {
        this.ctx.shared.autoPage.retryTurn(scroll.generation);
      }
    }
  }

  onContinuousWindowExpanded(): void {
    this.expandedWindowLayoutRevision = this.ctx.renderState.pageTurn.continuousRenderRevision;
    const scroll = this.automaticScroll;
    if (scroll !== undefined) {
      scroll.windowExpanding = true;
      if (scroll.settleTimer >= 0) {
        clearTimeout(scroll.settleTimer);
        scroll.settleTimer = -1;
      }
    }
  }

  onContinuousViewportLayout(revision: number): void {
    if (!this.continuousActive() || this.continuousScroller === undefined) return;
    if (this.expandedWindowLayoutRevision >= 0 &&
      revision >= this.expandedWindowLayoutRevision &&
      revision === this.ctx.renderState.pageTurn.continuousRenderRevision) {
      this.expandedWindowLayoutRevision = -1;
      const scroll = this.automaticScroll;
      if (scroll !== undefined && scroll.windowExpanding) {
        scroll.windowExpanding = false;
        if (!this.automaticScrollCurrent(scroll)) {
          this.cancelAutomaticScroll(scroll);
          return;
        }
        const expandedChapter = this.ctx.renderState.published.currentChapter;
        if (expandedChapter !== undefined && sameContinuousChapterIdentity(expandedChapter, scroll.chapter)) {
          scroll.chapter = expandedChapter;
        }
        scroll.initialOffset = this.readContinuousOffsetY(scroll.scroller, scroll.initialOffset);
        scroll.initialRevision = this.continuousProgressRevision;
        scroll.observedOffset = undefined;
        scroll.observedRevision = undefined;
        const endCheck = this.readContinuousAtEnd(scroll.scroller);
        if (!endCheck.failed && !endCheck.atEnd) {
          this.issueAutomaticScrollStep(scroll, 0.85);
          return;
        }
        this.reconcileAutomaticScroll(scroll, 'layout');
        return;
      }
      this.ctx.shared.autoPage.resumePendingTurn();
      return;
    }
    const scroll = this.automaticScroll;
    if (scroll !== undefined && !scroll.windowExpanding) {
      this.reconcileAutomaticScroll(scroll, 'layout');
    }
  }

  onContinuousScrollStopped(): void {
    if (this.continuousBoundaryTurnPending) return;
    const scroll = this.automaticScroll;
    if (scroll !== undefined) {
      if (scroll.windowExpanding) return;
      this.reconcileAutomaticScroll(scroll, 'scrollStop');
      return;
    }
    this.commitStoppedContinuousScroll();
  }

  private commitStoppedContinuousScroll(automaticGeneration?: number): void {
    void this.sampleAndCommitContinuous(automaticGeneration).catch((error: Error): void => hilog.warn(0x5244, 'Reader',
      'Continuous scroll progress warning: %{private}s', errorMessageOf(error)));
  }

  sampleAndCommitContinuous(automaticGeneration?: number): Promise<void> {
    this.continuousUserInteractionActive = false;
    this.continuousBoundaryTurnPending = false;
    const published = this.ctx.renderState.published;
    const lifecycle = published.lifecycleGeneration;
    const selection = this.ctx.route.chapterSelectionToken();
    const direction = published.pageTurnInput.rapidTurn;
    this.continuousProgrammaticScroll?.();
    const active = (): boolean => published.mounted && published.ready &&
      lifecycle === published.lifecycleGeneration && this.ctx.route.isReaderIdentityCurrent() &&
      this.continuousActive() && sameContinuousChapterIdentity(this.continuousChapter, published.currentChapter) &&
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
          ownsSample: (): boolean => active() && sameContinuousChapterIdentity(published.currentChapter, chapter) &&
            this.ctx.route.chapterSelectionToken() === selection,
        };
      },
      latestSample: () => published.currentChapter,
      revision: (): number => this.continuousProgressRevision,
      visibleScalar: (): number => this.ctx.renderState.published.continuousVisibleScalar,
      gateway: this.effects.progressGateway,
      layout: () => this.ctx.shared.pageGeometry.progressLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
      publish: this.effects.recordProgress,
      completed: (): void => {
        const playback = this.ctx.shared.autoPage;
        const current = playback.snapshot();
        if (current.awaitingPageCommit &&
          (this.continuousBoundaryTurnPending || automaticGeneration !== current.generation)) {
          return;
        }
        playback.pageCommitted();
      },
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
    const scroll = this.automaticScroll;
    if (scroll !== undefined && this.automaticScrollCurrent(scroll)) {
      return;
    }
    this.continuousBoundary('next', false);
  }

  onContinuousBoundaryDrag(direction: ReaderPageTurnDirection): void {
    this.continuousBoundary(direction, true);
  }

  private readContinuousOffsetY(scroller: Scroller, fallback: number = 0): number {
    try {
      const value = scroller.currentOffset()?.yOffset;
      return value !== undefined && Number.isFinite(value) ? value : fallback;
    } catch (_) {
      return fallback;
    }
  }

  private readContinuousAtEnd(scroller: Scroller): ContinuousEndCheck {
    try {
      const result: ContinuousEndCheck = { atEnd: scroller.isAtEnd(), failed: false };
      return result;
    } catch (_) {
      const result: ContinuousEndCheck = { atEnd: false, failed: true };
      return result;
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
    return this.readContinuousAtEnd(scroller).atEnd;
  }

  private clearContinuousStepSettleTimer(): void {
    if (this.continuousStepSettleTimer >= 0) {
      clearTimeout(this.continuousStepSettleTimer);
      this.continuousStepSettleTimer = -1;
    }
  }

  private cancelAutomaticScroll(expected?: ReaderAutomaticContinuousScroll): void {
    this.clearContinuousStepSettleTimer();
    const target = expected ?? this.automaticScroll;
    if (target === undefined) {
      if (expected === undefined) this.expandedWindowLayoutRevision = -1;
      return;
    }
    if (target.settleTimer >= 0) {
      clearTimeout(target.settleTimer);
      target.settleTimer = -1;
    }
    if (target.windowExpanding) {
      this.expandedWindowLayoutRevision = -1;
    }
    if (this.automaticScroll === target) {
      this.automaticScroll = undefined;
    }
  }

  private automaticScrollCurrent(scroll: ReaderAutomaticContinuousScroll): boolean {
    const published = this.ctx.renderState.published;
    const playback = this.ctx.shared.autoPage.snapshot();
    return this.automaticScroll === scroll &&
      this.continuousActive() &&
      published.mounted &&
      published.ready &&
      published.lifecycleGeneration === scroll.lifecycle &&
      this.ctx.route.isReaderIdentityCurrent() &&
      this.ctx.route.chapterSelectionToken() === scroll.selection &&
      sameContinuousChapterIdentity(published.currentChapter, scroll.chapter) &&
      this.continuousScroller === scroll.scroller &&
      playback.status === 'running' &&
      playback.awaitingPageCommit &&
      playback.generation === scroll.generation;
  }

  private pauseAutomaticForUnavailableChapter(scroll: ReaderAutomaticContinuousScroll): void {
    const generation = scroll.generation;
    this.cancelAutomaticScroll(scroll);
    this.ctx.shared.autoPage.pause('chapterUnavailable');
    this.ctx.shared.autoPage.retryTurn(generation);
  }

  private issueAutomaticScrollStep(scroll: ReaderAutomaticContinuousScroll, viewportFraction: number): boolean {
    const height = Math.max(1, this.ctx.shared.pageGeometry.sessionViewportHeight(
      this.ctx.renderState.chrome,
      this.ctx.route,
      ReaderWindowCoordinator.metrics(),
    ));
    const delta = height * viewportFraction;
    try {
      this.continuousProgrammaticScroll?.();
      scroll.scroller.scrollBy(0, delta);
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Continuous scroll warning: %{private}s', errorMessageOf(error as Error));
      this.pauseAutomaticForUnavailableChapter(scroll);
      return false;
    }
    this.scheduleAutomaticScrollCheck(scroll, AUTO_SCROLL_SETTLE_DELAY_MS);
    return true;
  }

  private scheduleAutomaticScrollCheck(scroll: ReaderAutomaticContinuousScroll, delayMs: number): void {
    if (scroll.settleTimer >= 0) {
      clearTimeout(scroll.settleTimer);
      scroll.settleTimer = -1;
    }
    scroll.settleTimer = setTimeout((): void => {
      scroll.settleTimer = -1;
      this.reconcileAutomaticScroll(scroll, 'timer');
    }, delayMs);
  }

  private expandContinuousWindow(chapter: ReadingSessionChapter, automaticScroll?: ReaderAutomaticContinuousScroll): void {
    if (automaticScroll !== undefined) {
      automaticScroll.windowExpanding = true;
    }
    const selection = this.ctx.route.chapterSelectionToken();
    const expander = this.effects.completeEntryWindow;
    if (expander === undefined) {
      this.effects.expandChapter(chapter);
      if (automaticScroll !== undefined) {
        automaticScroll.windowExpanding = false;
        this.pauseAutomaticForUnavailableChapter(automaticScroll);
      }
      return;
    }
    void expander(chapter).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Reading window expansion warning: %{private}s', errorMessageOf(error));
      if (automaticScroll === undefined || !this.automaticScrollCurrent(automaticScroll) ||
        selection !== this.ctx.route.chapterSelectionToken() ||
        !sameContinuousChapterIdentity(this.ctx.renderState.published.currentChapter, chapter)) {
        return;
      }
      automaticScroll.windowExpanding = false;
      this.pauseAutomaticForUnavailableChapter(automaticScroll);
    });
  }

  private reconcileAutomaticScroll(
    scroll: ReaderAutomaticContinuousScroll,
    trigger: 'timer' | 'scrollStop' | 'layout',
  ): void {
    if (scroll.settleTimer >= 0) {
      clearTimeout(scroll.settleTimer);
      scroll.settleTimer = -1;
    }
    if (!this.automaticScrollCurrent(scroll)) {
      this.cancelAutomaticScroll(scroll);
      return;
    }
    if (scroll.windowExpanding && trigger !== 'layout') return;
    const offset = this.readContinuousOffsetY(scroll.scroller, scroll.initialOffset);
    const revision = this.continuousProgressRevision;
    const displaced = offset > scroll.initialOffset + 0.5 || revision !== scroll.initialRevision;
    if (displaced) {
      if (trigger === 'scrollStop' ||
        (scroll.observedOffset === offset && scroll.observedRevision === revision)) {
        const generation = scroll.generation;
        this.cancelAutomaticScroll(scroll);
        this.commitStoppedContinuousScroll(generation);
        return;
      }
      if (trigger === 'timer') {
        if (scroll.recheckCount < AUTO_SCROLL_MAX_MOVING_RECHECKS) {
          scroll.observedOffset = offset;
          scroll.observedRevision = revision;
          scroll.recheckCount += 1;
          this.scheduleAutomaticScrollCheck(scroll, AUTO_SCROLL_SETTLE_DELAY_MS);
          return;
        }
        this.pauseAutomaticForUnavailableChapter(scroll);
        return;
      }
      scroll.observedOffset = offset;
      scroll.observedRevision = revision;
      this.scheduleAutomaticScrollCheck(scroll, AUTO_SCROLL_SETTLE_DELAY_MS);
      return;
    }
    const endCheck = this.readContinuousAtEnd(scroll.scroller);
    if (!endCheck.failed && endCheck.atEnd) {
      const currentChapter = this.ctx.renderState.published.currentChapter ?? scroll.chapter;
      const range = currentChapter.documentRange;
      if (range !== undefined && range.endScalar < range.totalScalars) {
        if (scroll.expansionAttempts >= 1) {
          this.pauseAutomaticForUnavailableChapter(scroll);
          return;
        }
        scroll.expansionAttempts += 1;
        this.expandContinuousWindow(currentChapter, scroll);
        return;
      }
      const generation = scroll.generation;
      this.cancelAutomaticScroll(scroll);
      if (this.effects.confirmAutomaticBoundary !== undefined) {
        this.effects.confirmAutomaticBoundary(generation);
      } else {
        this.ctx.shared.autoPage.pause('chapterUnavailable');
        this.ctx.shared.autoPage.retryTurn(generation);
      }
      return;
    }
    if (!endCheck.failed) {
      if (trigger !== 'timer') {
        this.scheduleAutomaticScrollCheck(scroll, AUTO_SCROLL_SETTLE_DELAY_MS);
        return;
      }
      if (scroll.recheckCount < AUTO_SCROLL_MAX_IDLE_RECHECKS) {
        scroll.recheckCount += 1;
        this.scheduleAutomaticScrollCheck(scroll, AUTO_SCROLL_SETTLE_DELAY_MS);
        return;
      }
    }
    this.pauseAutomaticForUnavailableChapter(scroll);
  }

  private advanceContinuousBoundary(direction: ReaderPageTurnDirection, manual: boolean = false): ReaderPageTurnOutcome | undefined {
    const chapter = this.ctx.renderState.published.currentChapter;
    const range = chapter?.documentRange;
    if (chapter !== undefined && range !== undefined &&
      (direction === 'next' ? range.endScalar < range.totalScalars : range.startScalar > 0)) {
      this.continuousUserInteractionActive = false;
      this.expandContinuousWindow(chapter);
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
    this.cancelAutomaticScroll();
    this.advanceContinuousBoundary(direction, true);
  }

  onContinuousManualInteraction(): void {
    this.continuousUserInteractionActive = true;
    this.effects.manualInteraction();
    this.cancelAutomaticScroll();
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

  stepContinuousPage(
    direction: ReaderPageTurnDirection,
    viewportFraction: number = 0.85,
    automaticGeneration?: number,
    manual: boolean = false,
  ): ReaderPageTurnOutcome {
    const scroller = this.continuousScroller;
    if (scroller === undefined) return { kind: 'busy' };
    if (automaticGeneration !== undefined && direction === 'next') {
      const existing = this.automaticScroll;
      if (existing !== undefined) {
        if (this.automaticScrollCurrent(existing)) return { kind: 'busy' };
        this.cancelAutomaticScroll(existing);
      }
      if (this.expandedWindowLayoutRevision >= 0) return { kind: 'busy' };
      const chapter = this.ctx.renderState.published.currentChapter;
      if (chapter === undefined) return { kind: 'busy' };
      const endCheck = this.readContinuousAtEnd(scroller);
      if (!endCheck.failed && endCheck.atEnd) {
        const range = chapter.documentRange;
        if (range !== undefined && range.endScalar < range.totalScalars) {
          const scroll: ReaderAutomaticContinuousScroll = {
            generation: automaticGeneration,
            chapter,
            selection: this.ctx.route.chapterSelectionToken(),
            lifecycle: this.ctx.renderState.published.lifecycleGeneration,
            scroller,
            initialOffset: this.readContinuousOffsetY(scroller, 0),
            initialRevision: this.continuousProgressRevision,
            observedOffset: undefined,
            observedRevision: undefined,
            settleTimer: -1,
            recheckCount: 0,
            expansionAttempts: 1,
            windowExpanding: true,
          };
          this.automaticScroll = scroll;
          this.expandContinuousWindow(chapter, scroll);
          return { kind: 'preparing' };
        }
        return { kind: 'boundary', edge: 'end' };
      }
      let initialOffset: number;
      try {
        const measured = scroller.currentOffset()?.yOffset;
        if (measured === undefined || !Number.isFinite(measured)) return { kind: 'busy' };
        initialOffset = measured;
      } catch (_) {
        return { kind: 'busy' };
      }
      const height = Math.max(1, this.ctx.shared.pageGeometry.sessionViewportHeight(
        this.ctx.renderState.chrome,
        this.ctx.route,
        ReaderWindowCoordinator.metrics(),
      ));
      const delta = height * viewportFraction;
      const scroll: ReaderAutomaticContinuousScroll = {
        generation: automaticGeneration,
        chapter,
        selection: this.ctx.route.chapterSelectionToken(),
        lifecycle: this.ctx.renderState.published.lifecycleGeneration,
        scroller,
        initialOffset,
        initialRevision: this.continuousProgressRevision,
        observedOffset: undefined,
        observedRevision: undefined,
        settleTimer: -1,
        recheckCount: 0,
        expansionAttempts: 0,
        windowExpanding: false,
      };
      try {
        this.continuousProgrammaticScroll?.();
        scroller.scrollBy(0, delta);
      } catch (error) {
        hilog.warn(0x5244, 'Reader', 'Continuous scroll warning: %{private}s', errorMessageOf(error as Error));
        return { kind: 'busy' };
      }
      this.automaticScroll = scroll;
      this.scheduleAutomaticScrollCheck(scroll, AUTO_SCROLL_SETTLE_DELAY_MS);
      return { kind: 'started' };
    }
    this.cancelAutomaticScroll();
    const atBoundary = direction === 'next' ? this.isContinuousScrollerAtEnd() : this.isContinuousScrollerAtStart();
    if (atBoundary) {
      return this.advanceContinuousBoundary(direction, manual) ??
        { kind: 'boundary', edge: direction === 'next' ? 'end' : 'start' };
    }
    const height = Math.max(1, this.ctx.shared.pageGeometry.sessionViewportHeight(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()));
    const delta = height * viewportFraction * (direction === 'next' ? 1 : -1);
    const readOffset = (): number | undefined => {
      try {
        const value = scroller.currentOffset()?.yOffset;
        return value !== undefined && Number.isFinite(value) ? value : undefined;
      } catch (_) {
        return undefined;
      }
    };
    const beforeOffset = readOffset();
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
        !sameContinuousChapterIdentity(this.ctx.renderState.published.currentChapter, chapter) ||
        this.continuousScroller !== scroller) {
        return;
      }
      const afterOffset = readOffset();
      if (beforeOffset !== undefined && afterOffset !== undefined &&
        Math.abs(afterOffset - beforeOffset) <= 0.5 && this.continuousProgressRevision === beforeRevision) {
        if (direction === 'next' ? this.isContinuousScrollerAtEnd() : this.isContinuousScrollerAtStart()) {
          if (this.advanceContinuousBoundary(direction, manual) === undefined && direction === 'next') {
            this.ctx.shared.autoPage.endAtBookEnd();
          }
        } else if (this.continuousUserInteractionActive) {
          this.onContinuousScrollStopped();
        }
      }
    }, AUTO_SCROLL_SETTLE_DELAY_MS);
    return { kind: 'started' };
  }

  bindContinuousScroller(scroller: Scroller | undefined, mountToken?: object): void {
    if (scroller === undefined) {
      if (mountToken !== undefined && this.continuousScrollerToken !== undefined &&
        this.continuousScrollerToken !== mountToken) {
        return;
      }
      this.continuousScroller = undefined;
      this.continuousScrollerToken = undefined;
      return;
    }
    this.continuousScroller = scroller;
    this.continuousScrollerToken = mountToken;
  }

  bindContinuousProgrammaticScroll(begin: (() => void) | undefined, mountToken?: object): void {
    if (begin === undefined) {
      if (mountToken !== undefined && this.continuousProgrammaticScrollToken !== undefined &&
        this.continuousProgrammaticScrollToken !== mountToken) {
        return;
      }
      this.continuousProgrammaticScroll = undefined;
      this.continuousProgrammaticScrollToken = undefined;
      return;
    }
    this.continuousProgrammaticScroll = begin;
    this.continuousProgrammaticScrollToken = mountToken;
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
    this.cancelAutomaticScroll();
    this.expandedWindowLayoutRevision = -1;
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
