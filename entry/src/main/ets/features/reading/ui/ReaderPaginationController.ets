import type { UIContext } from '@ohos.arkui.UIContext';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingProgress } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import type { ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import {
  ReaderReadingImageResources,
  type ReaderReadingImageAllocator,
} from '../application/ReaderReadingImageResources';
import type { ReadingSessionChapter, ReadingSessionImage } from '../application/ReadingChapterWindow';
import {
  lastVisibleReadingScalar,
  persistReaderMeasuredProgress,
  type ReaderFirstPagePlan,
} from '../application/ReadingEntryLifecycle';
import {
  CoreReadingAnchor,
  ParagraphRange,
  createCoreReadingLayout,
  type CoreReadingLayout,
} from '../application/ReadingMeasurementFacts';
import {
  ReaderMeasurementRun,
  ReadingMeasurementCoordinator,
  lastMeasurableParagraphScalar,
  projectRetainedReadingParagraphWindow,
  readMeasuredParagraphWindow,
  type ReadingChapterMeasurementProjection,
  type ReadingMeasurementLayoutHost,
  type ReadingMeasurementStartHost,
  type ReaderUnicodeMeasurement,
} from '../application/ReadingMeasurementPipeline';
import {
  createReadingPaginationLayoutSignature,
  deriveReadingContentVersion,
  type ReadingPaginationKey,
  type ReadingPaginationPrefix,
} from '../application/ReadingPaginationIndex';
import {
  prepareReadingParagraphUtf16Ranges,
  readingParagraphBoundaryMode,
  type ReadingParagraphUtf16Range,
} from '../application/ReadingParagraphProjection';
import type { ReadingCommit } from '../application/ReadingCommit';
import type { ReaderProgressProducerIntent } from '../application/ReadingProgressCoordinator';
import {
  readingChapterLayoutMap,
  type ReadingSurfaceLayoutMap,
} from '../application/ReadingSurfaceLayoutMap';
import { ReadingPageTurnCoordinator } from '../application/ReadingPageTurnCoordinator';
import { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import {
  KnownReadingContentVersion,
  PreparedReaderPageTurn,
  PreviousChapterMeasurement,
  ReaderMaterializedChapterContext,
  ReaderPageTurnPreparation,
  ReaderPageTurnTarget,
} from '../presentation/ReaderPagePresentationModels';
import { PhysicalReadingPage, ReadingSurfacePageFragment } from '../presentation/ReadingPhysicalPageModels';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import { readerPageBottomJustifyGap } from './ReaderPageChromeLayout';
import type { ReaderPageTurnDirection } from './ReaderPageGestureState';
import { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import {
  ReaderNativeParagraphResources,
  type ReaderNativeParagraphRecipe,
} from './ReaderNativeParagraph';
import {
  ReaderPhysicalPaginationOwner,
  type ReaderAdjacentPageEvidence,
  type ReaderMeasuredParagraphResult,
} from './ReaderPhysicalPaginationOwner';
import {
  ReaderReadingMeasurementNative,
  type MeasurementParagraph,
} from './ReaderReadingMeasurementNative';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderMeasuredFirstPage, ReaderRetainedChapterFrame, ReadingSessionContext } from './ReadingSessionContext';

const MEASUREMENT_SLICE_MS = 6;
const INITIAL_ANCHOR_MISMATCH = 'READING_INITIAL_PROGRESS_ANCHOR_MISMATCH';

interface DeferredImagePixelEntry {
  readonly chapterIndex: number;
  readonly startScalar: number;
  readonly image: ReadingSessionImage;
}

interface PendingMeasurementStep {
  readonly current: () => boolean;
  readonly measure: () => void;
}

interface PendingAdjacentPrepareJob {
  readonly target: ReaderPageTurnTarget;
  readonly direction: ReaderPageTurnDirection;
  readonly preparation: ReaderPageTurnPreparation;
  readonly selectionToken: number;
  readonly lifecycleToken: number;
  readonly onReady: (prepared: PreparedReaderPageTurn) => void;
  readonly onError: (error: Error) => void;
}

interface ReadingPaginationTimer {
  set: (delayMs: number, callback: () => void) => number;
  clear: (timer: number) => void;
}

/** Owns physical pagination, native text measurement, first-page admission and image residency. */
export class ReaderPaginationController {
  private readonly ctx: ReadingSessionContext;
  readonly physicalPagination: ReaderPhysicalPaginationOwner<ReadingSurfacePageFragment> =
    new ReaderPhysicalPaginationOwner<ReadingSurfacePageFragment>();
  readonly nativeParagraphResources: ReaderNativeParagraphResources = new ReaderNativeParagraphResources();
  readonly measurementRun: ReaderMeasurementRun;
  readonly measurementCoordinator: ReadingMeasurementCoordinator;
  readonly nativeMeasurement: ReaderReadingMeasurementNative;
  readonly imageResources: ReaderReadingImageResources;

  private readonly measurementTimer: ReadingPaginationTimer = {
    set: (delayMs: number, callback: () => void): number => setTimeout(callback, delayMs),
    clear: (timer: number): void => clearTimeout(timer),
  };

  // Published chapter & page state
  private currentChapterValue: ReadingSessionChapter | undefined = undefined;
  private currentLayoutMap: ReadingSurfaceLayoutMap | undefined = undefined;
  private currentContentVersion: string = '';
  private currentParagraphRanges: ParagraphRange[] = [];
  private currentPageValue: PhysicalReadingPage | undefined = undefined;
  private localPages: PhysicalReadingPage[] = [];
  private localPageIndex: number = 0;

  private renderedBookId: string = '';
  private renderedChapterIndex: number = -1;
  private renderedPageStartScalar: number = 0;
  private readonly knownVersions: Map<number, KnownReadingContentVersion> = new Map();
  private readonly chapterKeys: Map<number, ReadingPaginationKey> = new Map();

  // Working measurement state
  private activeChapter: ReadingSessionChapter | undefined = undefined;
  private activeLayoutMap: ReadingSurfaceLayoutMap | undefined = undefined;
  private activeRanges: ParagraphRange[] = [];
  private activeOffset: number = 0;
  private activeProgress: number = 0;
  private activeRequestedAnchor: number = 0;
  private activeChapterStartRequest: number | undefined = undefined;
  private activeIsCanonicalMode: boolean = false;
  private activeEnumeratePredecessor: boolean = false;
  private activeKnownEnd: number | undefined = undefined;
  private activeSelectionToken: number = 0;
  private activeLifecycleToken: number = 0;
  private activeMeasurementGeneration: number = 0;
  private activePreparationGeneration: number = 0;

  // Adjacent / reverse measurement state
  private pendingAdjacentJob: PendingAdjacentPrepareJob | undefined = undefined;
  private previousChapterMeasurement: PreviousChapterMeasurement | undefined = undefined;
  private previousChapterLayoutPreparation: (() => void) | undefined = undefined;

  // First-page admission state
  private ordinarySelection: number = -1;
  private ordinaryLifecycle: number = -1;
  private ordinaryChapterIndex: number = -1;
  private ordinaryPersistence: Promise<void> | undefined = undefined;
  private retainedChapterFrame: ReaderRetainedChapterFrame | undefined = undefined;

  // Frame continuation queue
  private continuationStep: PendingMeasurementStep | undefined = undefined;
  private continuationRunning: boolean = false;
  private continuationScheduled: boolean = false;

  // Deferred image pixels when a page turn is in flight
  private readonly deferredImagePixels: DeferredImagePixelEntry[] = [];

  constructor(ctx: ReadingSessionContext) {
    this.ctx = ctx;
    this.measurementRun = new ReaderMeasurementRun(this.measurementTimer);
    this.measurementCoordinator = new ReadingMeasurementCoordinator(this.measurementRun);
    this.nativeMeasurement = new ReaderReadingMeasurementNative(
      {
        context: (): UIContext => this.ctx.route.uiContext(),
        appearance: (): ReaderAppearanceSnapshot => this.ctx.controllers.viewportAndPrefs.appearanceSnapshot(),
        layout: (): ReaderReadingLayoutSnapshot => this.ctx.controllers.viewportAndPrefs.layoutSnapshot(),
      },
      this.nativeParagraphResources,
      this.measurementRun,
    );
    const allocator: ReaderReadingImageAllocator = {
      releaseReadingImage: (fileUri: string, pixelMap): void => {
        this.ctx.controllers.chapterSession.progressGateway().releaseReadingImage(fileUri, pixelMap);
      },
    };
    this.imageResources = new ReaderReadingImageResources(allocator, (error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Image release warning: %{public}s', errorMessageOf(error));
    });
  }

  // ---- Public accessors ----

  hasPages(): boolean {
    return this.currentPageValue !== undefined;
  }

  currentReadingPage(): PhysicalReadingPage {
    if (this.currentPageValue === undefined) {
      throw new Error('READER_NO_CURRENT_PAGE');
    }
    return this.currentPageValue;
  }

  currentReadingPageMaybe(): PhysicalReadingPage | undefined {
    return this.currentPageValue;
  }

  currentChapter(): ReadingSessionChapter {
    if (this.currentChapterValue === undefined) {
      throw new Error('READER_NO_CURRENT_CHAPTER');
    }
    return this.currentChapterValue;
  }

  currentChapterMaybe(): ReadingSessionChapter | undefined {
    return this.currentChapterValue;
  }

  currentMaterializedContext(): ReaderMaterializedChapterContext | undefined {
    if (this.currentChapterValue === undefined || this.currentLayoutMap === undefined) return undefined;
    return this.captureMaterializedChapterContext();
  }

  visiblePageStartScalar(): number {
    return this.currentPageValue?.startScalar ?? 0;
  }

  renderedCurrentBookId(): string {
    return this.renderedBookId;
  }

  renderedCurrentChapterIndex(): number {
    return this.renderedChapterIndex;
  }

  renderedCurrentPageStartScalar(): number {
    return this.renderedPageStartScalar;
  }

  knownContentVersion(chapterIndex: number): string {
    return this.knownVersions.get(chapterIndex)?.contentVersion ?? '';
  }

  contentVersionForChapter(chapterIndex: number): string {
    return this.knownContentVersion(chapterIndex);
  }

  existingChapterKey(chapterIndex: number): ReadingPaginationKey | undefined {
    return this.chapterKeys.get(chapterIndex);
  }

  chapterKey(chapterIndex: number, contentVersion: string, _layout: ReaderReadingLayoutSnapshot): ReadingPaginationKey {
    const key: ReadingPaginationKey = {
      sourceId: this.ctx.route.sourceId(),
      bookId: this.ctx.route.bookId(),
      chapterIndex,
      layoutSignature: this.ctx.controllers.viewportAndPrefs.paginationLayoutSignature(),
      contentVersion,
    };
    this.chapterKeys.set(chapterIndex, key);
    return key;
  }

  firstParagraphStart(chapter: ReadingSessionChapter): number | undefined {
    const ranges = this.buildParagraphRanges(chapter);
    return ranges.length > 0 ? ranges[0].startScalar : 0;
  }

  preparationGeneration(): number {
    return this.activePreparationGeneration;
  }

  measurementGeneration(): number {
    return this.activeMeasurementGeneration;
  }

  isMeasurementBusy(): boolean {
    return this.activeChapter !== undefined || this.pendingAdjacentJob !== undefined ||
      this.previousChapterMeasurement !== undefined;
  }

  isAdjacentMeasurementRunning(): boolean {
    return this.pendingAdjacentJob !== undefined || this.previousChapterMeasurement !== undefined;
  }

  currentRenderPage(): ReaderPageTurnRenderPage {
    const page = this.currentPageValue;
    const chapter = this.currentChapterValue;
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    const appearance = this.ctx.controllers.viewportAndPrefs.appearanceSnapshot();
    if (page === undefined || chapter === undefined) {
      return new ReaderPageTurnRenderPage(
        'empty',
        'empty',
        this.ctx.renderState.pageTurn.pageTurnRenderRevision,
        this.ctx.renderState.chrome.chapterTitle,
        this.ctx.renderState.chrome.showChapterTitle,
        [],
        0,
        new ReaderPageChromeSnapshot(),
        appearance,
        undefined,
        undefined,
        -1,
      );
    }
    const showTitle = this.isChapterFirstPageStart(page.startScalar);
    const chrome = this.ctx.controllers.pageChromeAndContinuous.pageChromeSnapshotFor(
      chapter.chapterIndex,
      chapter.chapterTitle,
      page.startScalar,
      page.endScalar,
      this.currentLayoutMap,
    );
    const bookmark = this.ctx.controllers.pageTurn.bookmarkSnapshotCurrent(
      this.ctx.renderState.pageTurn.bookmarkPresentationRevision,
    );
    const gap = this.bottomJustifyGapFor(page, layout, appearance);
    const identity = `${this.ctx.route.sourceId()}:${this.ctx.route.bookId()}:${chapter.chapterIndex}:${page.startScalar}:${page.endScalar}`;
    return new ReaderPageTurnRenderPage(
      identity,
      `${identity}:${this.ctx.renderState.pageTurn.pageTurnRenderRevision}`,
      this.ctx.renderState.pageTurn.pageTurnRenderRevision,
      chapter.chapterTitle,
      showTitle,
      page.fragments,
      gap,
      chrome,
      page.measuredAppearance ?? appearance,
      bookmark,
      undefined,
      chapter.chapterIndex,
    );
  }

  renderPageForPrepared(prepared: PreparedReaderPageTurn): ReaderPageTurnRenderPage {
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    const appearance = prepared.page.measuredAppearance ?? this.ctx.controllers.viewportAndPrefs.appearanceSnapshot();
    const showTitle = prepared.page.startScalar === 0;
    const chrome = this.ctx.controllers.pageChromeAndContinuous.pageChromeSnapshotFor(
      prepared.key.chapterIndex,
      prepared.context.chapter.chapterTitle,
      prepared.page.startScalar,
      prepared.page.endScalar,
      prepared.context.layoutMap,
    );
    const bookmark = this.ctx.controllers.pageTurn.bookmarkSnapshotPrepared(
      prepared.key.chapterIndex,
      prepared.key.sourceId,
      prepared.key.bookId,
      prepared.context.contentVersion,
      prepared.page.startScalar,
      prepared.page.endScalar,
    );
    const gap = this.bottomJustifyGapFor(prepared.page, layout, appearance);
    const identity = `${prepared.key.sourceId}:${prepared.key.bookId}:${prepared.key.chapterIndex}:${prepared.page.startScalar}:${prepared.page.endScalar}`;
    return new ReaderPageTurnRenderPage(
      identity,
      `${identity}:${prepared.generation}`,
      prepared.generation,
      prepared.context.chapter.chapterTitle,
      showTitle,
      prepared.page.fragments,
      gap,
      chrome,
      appearance,
      bookmark,
      undefined,
      prepared.key.chapterIndex,
    );
  }

  private bottomJustifyGapFor(
    page: PhysicalReadingPage,
    _layout: ReaderReadingLayoutSnapshot,
    _appearance: ReaderAppearanceSnapshot,
  ): number {
    const last = page.fragments.length > 0 ? page.fragments[page.fragments.length - 1] : undefined;
    return readerPageBottomJustifyGap(
      this.ctx.controllers.viewportAndPrefs.settingsSnapshot().alignPageBottom,
      page.fragments.length,
      page.contentHeight,
      page.bodyCapacity,
      last?.layoutHeight ?? 0,
      (last?.imageHeight ?? 0) > 0,
    );
  }

  retainedFrame(): ReaderRetainedChapterFrame | undefined {
    return this.retainedChapterFrame;
  }

  discardRetainedFrame(): void {
    this.retainedChapterFrame = undefined;
  }

  paragraphResources(): ReaderNativeParagraphResources {
    return this.nativeParagraphResources;
  }

  // ---- Materialized context & ownership ----

  isChapterFirstPageStart(startScalar: number): boolean {
    if (this.currentParagraphRanges.length === 0) return startScalar <= 0;
    return startScalar <= this.currentParagraphRanges[0].startScalar;
  }

  captureMaterializedChapterContext(): ReaderMaterializedChapterContext {
    const chapter = this.currentChapter();
    const map = this.currentLayoutMap ?? readingChapterLayoutMap(chapter);
    return new ReaderMaterializedChapterContext(
      chapter,
      map,
      this.currentContentVersion,
      this.copyParagraphRanges(this.currentParagraphRanges),
      this.physicalPagination.draft,
      this.visiblePageStartScalar(),
      this.activeProgress,
      this.activeRequestedAnchor,
    );
  }

  restoreMaterializedChapterContext(
    context: ReaderMaterializedChapterContext,
    page: PhysicalReadingPage,
    selectionToken: number,
  ): void {
    this.currentChapterValue = context.chapter;
    this.currentLayoutMap = context.layoutMap;
    this.currentContentVersion = context.contentVersion;
    this.currentParagraphRanges = this.copyParagraphRanges(context.paragraphRanges);
    this.currentPageValue = page;
    this.localPages = [page];
    this.localPageIndex = 0;
    this.physicalPagination.draft = context.paginationDraft;
    this.renderedBookId = this.ctx.route.bookId();
    this.renderedChapterIndex = context.chapter.chapterIndex;
    this.renderedPageStartScalar = page.startScalar;
    this.knownVersions.set(
      context.chapter.chapterIndex,
      new KnownReadingContentVersion(context.chapter.chapterIndex, context.contentVersion),
    );
    this.ctx.shared.chapterWindow.setCurrent(context.chapter);
    this.imageResources.indexChapter(context.chapter);
    this.publishPageRenderState(page, context.chapter, selectionToken);
  }

  owns(page: PhysicalReadingPage, selection: number): boolean {
    return this.currentPageValue === page && selection === this.ctx.route.chapterSelectionToken();
  }

  ownsPublishedPage(page: PhysicalReadingPage, chapter: ReadingSessionChapter, selection: number): boolean {
    return this.currentPageValue === page &&
      this.currentChapterValue?.chapterIndex === chapter.chapterIndex &&
      selection === this.ctx.route.chapterSelectionToken();
  }

  // ---- Page publishing & local stepping ----

  publishPageRenderState(
    page: PhysicalReadingPage,
    chapter: ReadingSessionChapter,
    selectionToken: number,
  ): void {
    this.currentPageValue = page;
    this.currentChapterValue = chapter;
    this.renderedBookId = this.ctx.route.bookId();
    this.renderedChapterIndex = chapter.chapterIndex;
    this.renderedPageStartScalar = page.startScalar;
    this.ctx.renderState.pageTurn.visibleFragments = page.fragments;
    this.ctx.renderState.chrome.chapterTitle = chapter.chapterTitle;
    this.ctx.renderState.chrome.showChapterTitle = this.isChapterFirstPageStart(page.startScalar);
    this.ctx.renderState.pageTurn.pageTurnRenderRevision += 1;
    this.retainNativeParagraphResources();
    this.resolvePageImagePixels(chapter, page.fragments);
    this.ctx.controllers.pageChromeAndContinuous.updatePageChrome(chapter, page, this.currentLayoutMap);
    this.ctx.controllers.playbackAndControl.syncAfterPagePublished(chapter.chapterIndex, page.startScalar, selectionToken);
  }

  publishPreparedDestination(prepared: PreparedReaderPageTurn): void {
    this.activePreparationGeneration += 1;
    this.restoreMaterializedChapterContext(prepared.context, prepared.page, this.ctx.route.chapterSelectionToken());
    this.ctx.renderState.pageTurn.pageTurnReadinessRevision += 1;
    this.ctx.controllers.pageTurn.invalidateBookmarkPageTurn();
    this.releaseUnretainedReadingImages();
  }

  advanceLocalPage(): boolean {
    if (this.localPageIndex + 1 < this.localPages.length && this.currentChapterValue !== undefined) {
      this.localPageIndex += 1;
      const next = this.localPages[this.localPageIndex];
      this.publishPageRenderState(next, this.currentChapterValue, this.ctx.route.chapterSelectionToken());
      this.ctx.controllers.chapterSession.commitCurrentProgress(this.currentChapterValue, next.startScalar);
      return true;
    }
    return false;
  }

  retreatLocalPage(): boolean {
    if (this.localPageIndex > 0 && this.currentChapterValue !== undefined) {
      this.localPageIndex -= 1;
      const prev = this.localPages[this.localPageIndex];
      this.publishPageRenderState(prev, this.currentChapterValue, this.ctx.route.chapterSelectionToken());
      this.ctx.controllers.chapterSession.commitCurrentProgress(this.currentChapterValue, prev.startScalar);
      return true;
    }
    return false;
  }

  adjacentTarget(direction: ReaderPageTurnDirection, evidence: ReaderAdjacentPageEvidence): ReaderPageTurnTarget | undefined {
    return this.physicalPagination.adjacentTarget(direction, evidence);
  }

  knownBoundary(
    direction: ReaderPageTurnDirection,
    evidence: ReaderAdjacentPageEvidence,
    firstParagraphStart: () => number | undefined,
  ): 'start' | 'end' | undefined {
    return this.physicalPagination.knownBoundary(direction, evidence, firstParagraphStart);
  }

  // ---- Forward & anchor measurement ----

  measureAndPublishFirstPage(
    chapter: ReadingSessionChapter,
    offset: number,
    progress: number,
    selectionToken: number,
    lifecycleToken: number,
  ): void {
    this.interruptAdjacentMeasurement();
    this.activeMeasurementGeneration += 1;
    this.activePreparationGeneration += 1;
    this.activeChapter = chapter;
    this.activeLayoutMap = readingChapterLayoutMap(chapter);
    this.currentLayoutMap = this.activeLayoutMap;
    this.currentContentVersion = deriveReadingContentVersion(chapter.content);
    this.activeRanges = this.buildParagraphRanges(chapter);
    this.currentParagraphRanges = this.copyParagraphRanges(this.activeRanges);
    this.activeOffset = Math.max(0, offset);
    this.activeProgress = progress;
    this.activeRequestedAnchor = Math.max(0, offset);
    this.activeChapterStartRequest = offset <= 0 ? 0 : undefined;
    this.activeIsCanonicalMode = false;
    this.activeEnumeratePredecessor = false;
    this.activeKnownEnd = undefined;
    this.activeSelectionToken = selectionToken;
    this.activeLifecycleToken = lifecycleToken;
    this.imageResources.indexChapter(chapter);
    this.markOrdinaryPageMeasurement(chapter.chapterIndex, selectionToken, lifecycleToken);
    this.beginMeasurement(lifecycleToken);
  }

  measureNextSlice(chapter: ReadingSessionChapter, offset: number): void {
    const selectionToken = this.ctx.route.chapterSelectionToken();
    const lifecycleToken = this.ctx.controllers.chapterSession.lifecycleGeneration();
    this.measureAndPublishFirstPage(chapter, offset, 0, selectionToken, lifecycleToken);
  }

  measureAnchorSlice(chapter: ReadingSessionChapter, offset: number, _direction: ReaderPageTurnDirection): void {
    this.measureNextSlice(chapter, offset);
  }

  prepareAdjacentTarget(
    target: ReaderPageTurnTarget,
    direction: ReaderPageTurnDirection,
    preparation: ReaderPageTurnPreparation,
    selectionToken: number,
    lifecycleToken: number,
    onReady: (prepared: PreparedReaderPageTurn) => void,
    onError: (error: Error) => void,
  ): void {
    this.pendingAdjacentJob = {
      target,
      direction,
      preparation,
      selectionToken,
      lifecycleToken,
      onReady,
      onError,
    };
    const existingChapter = this.ctx.shared.chapterWindow.get(target.chapterIndex);
    if (existingChapter !== undefined) {
      this.runAdjacentMeasurement(existingChapter, target, direction, preparation, selectionToken, lifecycleToken);
      return;
    }
    this.ctx.controllers.chapterSession.loadChapterForPreparation(
      target.chapterIndex,
      selectionToken,
      lifecycleToken,
      (chapter: ReadingSessionChapter): void => {
        if (this.pendingAdjacentJob?.preparation !== preparation) return;
        this.runAdjacentMeasurement(chapter, target, direction, preparation, selectionToken, lifecycleToken);
      },
      (error: Error): void => {
        if (this.pendingAdjacentJob?.preparation !== preparation) return;
        this.pendingAdjacentJob = undefined;
        onError(error);
      },
    );
  }

  private runAdjacentMeasurement(
    chapter: ReadingSessionChapter,
    target: ReaderPageTurnTarget,
    direction: ReaderPageTurnDirection,
    preparation: ReaderPageTurnPreparation,
    selectionToken: number,
    lifecycleToken: number,
  ): void {
    this.activeMeasurementGeneration += 1;
    this.activeChapter = chapter;
    this.activeLayoutMap = readingChapterLayoutMap(chapter);
    this.activeRanges = this.buildParagraphRanges(chapter);
    this.activeOffset = Math.max(0, target.chapterOffset);
    this.activeProgress = 0;
    this.activeRequestedAnchor = Math.max(0, target.chapterOffset);
    this.activeChapterStartRequest = target.chapterOffset <= 0 ? 0 : undefined;
    this.activeIsCanonicalMode = false;
    this.activeEnumeratePredecessor = false;
    this.activeKnownEnd = undefined;
    this.activeSelectionToken = selectionToken;
    this.activeLifecycleToken = lifecycleToken;
    this.imageResources.indexChapter(chapter);
    if (this.pendingAdjacentJob?.preparation !== preparation) return;
    this.beginMeasurement(lifecycleToken);
  }

  discoverPreviousChapterLastPage(
    previousChapterIndex: number,
    originChapterIndex: number,
    originChapterOffset: number,
    prepareOnly: boolean,
    origin?: ReaderMaterializedChapterContext,
  ): void {
    const generation = this.activePreparationGeneration;
    this.previousChapterMeasurement = new PreviousChapterMeasurement(
      originChapterIndex,
      originChapterOffset,
      previousChapterIndex,
      prepareOnly,
      origin,
      generation,
    );
    const existing = this.ctx.shared.chapterWindow.get(previousChapterIndex);
    if (existing !== undefined) {
      this.startPreviousChapterMeasurement(existing);
      return;
    }
    const selectionToken = this.ctx.route.chapterSelectionToken();
    const lifecycleToken = this.ctx.controllers.chapterSession.lifecycleGeneration();
    this.ctx.controllers.chapterSession.loadChapterForPreparation(
      previousChapterIndex,
      selectionToken,
      lifecycleToken,
      (chapter: ReadingSessionChapter): void => {
        if (this.previousChapterMeasurement?.targetChapterIndex !== previousChapterIndex) return;
        this.startPreviousChapterMeasurement(chapter);
      },
      (error: Error): void => this.recoverPreviousChapterMeasurement(error, lifecycleToken),
    );
  }

  private startPreviousChapterMeasurement(chapter: ReadingSessionChapter): void {
    const pending = this.previousChapterMeasurement;
    if (pending === undefined) return;
    const selectionToken = this.ctx.route.chapterSelectionToken();
    const lifecycleToken = this.ctx.controllers.chapterSession.lifecycleGeneration();
    this.activeMeasurementGeneration += 1;
    this.activeChapter = chapter;
    this.activeLayoutMap = readingChapterLayoutMap(chapter);
    this.activeRanges = this.buildParagraphRanges(chapter);
    this.activeSelectionToken = selectionToken;
    this.activeLifecycleToken = lifecycleToken;
    pending.endScalar = lastVisibleReadingScalar(chapter.content, this.activeLayoutMap);
    pending.nextRangeIndex = this.nativeMeasurement.previousRangeIndex(this.activeRanges, pending.endScalar);
    this.imageResources.indexChapter(chapter);
    this.beginReversePageMeasurement(lifecycleToken, selectionToken);
  }

  turnToPreviousChapter(chapterIndex: number, _originChapter: number, _originOffset: number): boolean {
    const chapter = this.ctx.shared.chapterWindow.get(chapterIndex);
    if (chapter === undefined) {
      this.discoverPreviousChapterLastPage(chapterIndex, _originChapter, _originOffset, false, this.currentMaterializedContext());
      return false;
    }
    this.discoverPreviousChapterLastPage(chapterIndex, _originChapter, _originOffset, false, this.currentMaterializedContext());
    return true;
  }

  recoverPreviousChapterMeasurement(error: Error, lifecycleToken: number): void {
    if (!this.ctx.controllers.chapterSession.mounted() ||
      lifecycleToken !== this.ctx.controllers.chapterSession.lifecycleGeneration()) {
      return;
    }
    hilog.warn(0x5244, 'Reader', 'Reverse chapter measurement failed: %{public}s', errorMessageOf(error));
    this.previousChapterMeasurement = undefined;
    this.activeChapter = undefined;
  }

  // ---- Core measurement loop ----

  beginMeasurement(lifecycleToken: number): void {
    const startHost: ReadingMeasurementStartHost = {
      isActive: (): boolean =>
        this.ctx.controllers.chapterSession.mounted() &&
        lifecycleToken === this.ctx.controllers.chapterSession.lifecycleGeneration(),
      hasViewport: (): boolean =>
        this.ctx.controllers.viewportAndPrefs.viewportWidth() > 0 &&
        this.ctx.controllers.viewportAndPrefs.viewportHeight() > 0,
      isCompleting: (): boolean => this.ctx.renderState.pageTurn.pageTurnSettlementActive,
      defer: (): void => {
        this.measurementCoordinator.deferMeasurement();
      },
      captureContent: () => {
        const chapter = this.activeChapter;
        const map = this.activeLayoutMap;
        if (chapter === undefined || map === undefined) return undefined;
        return {
          prepare: (): void => {
            this.physicalPagination.resetPage();
            this.nativeMeasurement.chapterRanges = this.activeRanges;
          },
          hasParagraphs: (): boolean => this.activeRanges.length > 0 || chapter.content.length > 0,
          hasPreviousPage: (): boolean => this.previousChapterMeasurement !== undefined,
          measurePrevious: (): void => {
            this.beginReversePageMeasurement(lifecycleToken, this.activeSelectionToken);
          },
          document: () => ({
            offset: this.activeOffset,
            content: chapter.content,
            map,
            ranges: this.activeRanges,
          }),
          expand: (_dir: 'before' | 'after'): void => {
            this.expandMeasurementParagraphWindow(_dir);
          },
          measureForward: (): void => {
            this.beginForwardMeasurement(lifecycleToken);
          },
        };
      },
      retry: (_error: Error): boolean => false,
      fail: (error: Error): void => {
        this.failActiveMeasurement(error);
      },
    };
    this.measurementCoordinator.begin(startHost);
  }

  private beginForwardMeasurement(lifecycleToken: number): void {
    const chapter = this.activeChapter;
    if (chapter === undefined) return;
    const generation = this.activeMeasurementGeneration;
    const selectionToken = this.activeSelectionToken;
    this.nativeMeasurement.resetTitle();
    this.nativeMeasurement.startForward(this.activeRanges, this.activeOffset);
    this.nativeMeasurement.prepareForward(chapter.content, this.activeRanges);
    this.measurementRun.beginForwardGates();
    this.nativeMeasurement.beginBatch(
      (): boolean => this.measurementIncludesChapterTitle(),
      (): string => chapter.chapterTitle,
    );
    this.ctx.renderState.pageTurn.measurementEpoch += 1;
    this.measurementRun.armDeadline(
      (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken),
      (error: Error): void => this.failActiveMeasurement(error),
    );
  }

  private beginReversePageMeasurement(lifecycleToken: number, selectionToken: number): void {
    const chapter = this.activeChapter;
    const pending = this.previousChapterMeasurement;
    if (chapter === undefined || pending === undefined) return;
    this.nativeMeasurement.resetTitle();
    const nextIdx = this.nativeMeasurement.preparePrevious(chapter.content, this.activeRanges, pending.nextRangeIndex);
    if (nextIdx === undefined) {
      this.finishEmptyReverseMeasurement();
      return;
    }
    pending.nextRangeIndex = nextIdx;
    this.measurementRun.beginNativeLayout();
    this.nativeMeasurement.beginBatch((): boolean => false, (): string => chapter.chapterTitle);
    this.ctx.renderState.pageTurn.measurementEpoch += 1;
    this.measurementRun.armDeadline(
      (): boolean => this.isMeasurementCurrent(this.activeMeasurementGeneration, selectionToken, lifecycleToken),
      (error: Error): void => this.recoverPreviousChapterMeasurement(error, lifecycleToken),
    );
  }

  captureMeasurementAfterLayout(): void {
    const generation = this.activeMeasurementGeneration;
    const selectionToken = this.activeSelectionToken;
    const lifecycleToken = this.activeLifecycleToken;
    const layoutHost: ReadingMeasurementLayoutHost = {
      isCurrent: (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken),
      readUnicode: (): ReaderUnicodeMeasurement => this.nativeMeasurement.readUnicode(),
      captureTitle: (): boolean => this.nativeMeasurement.captureTitle(
        this.measurementIncludesChapterTitle(),
        (): string => this.activeChapter?.chapterTitle ?? '',
        (error: Error): void => this.failActiveMeasurement(error),
      ),
      hasBatch: (): boolean => this.nativeMeasurement.hasBatch,
      consumeBatch: (): void => this.consumeMeasuredBatch(generation, selectionToken, lifecycleToken),
      trace: (message: string): void => {
        hilog.debug(0x5244, 'Reader', '%{public}s', message);
      },
      fail: (error: Error): void => this.failActiveMeasurement(error),
    };
    this.measurementCoordinator.captureLayout(layoutHost);
  }

  private consumeMeasuredBatch(generation: number, selectionToken: number, lifecycleToken: number): void {
    if (!this.isMeasurementCurrent(generation, selectionToken, lifecycleToken)) return;
    if (this.previousChapterMeasurement !== undefined) {
      this.consumeReversePageParagraph(generation, selectionToken, lifecycleToken);
      return;
    }
    const chapter = this.activeChapter;
    if (chapter === undefined) return;
    const result = this.nativeMeasurement.advanceBatch(
      this.physicalPagination,
      (): number | undefined => this.activeKnownEnd,
      (paragraph: MeasurementParagraph, index: number, end: number | undefined): ReaderMeasuredParagraphResult => {
        const bodyImage = this.imageResources.atScalar(paragraph.chapterStartScalar);
        if (bodyImage !== undefined) {
          return this.consumeForwardMeasuredImage(bodyImage, index);
        }
        return this.nativeMeasurement.packForward(paragraph, index, this.physicalPagination, {
          knownEnd: end,
          chapterIndex: chapter.chapterIndex,
          bodyCapacity: (): number => this.pendingPageBodyCapacity(),
          enumeratePredecessor: this.activeEnumeratePredecessor,
          continuous: this.ctx.controllers.pageChromeAndContinuous.continuousActive(),
        });
      },
      (): boolean => this.nativeMeasurement.prepareForward(chapter.content, this.activeRanges),
    );
    if (result === 'page-ready') {
      this.measurementRun.cancelDeadline();
      this.finalizeForwardMeasuredPage(generation, selectionToken, lifecycleToken);
    } else if (result === 'next-batch') {
      this.scheduleContinuationStep(
        (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken),
        (): void => {
          this.nativeMeasurement.beginBatch(
            (): boolean => this.measurementIncludesChapterTitle(),
            (): string => chapter.chapterTitle,
          );
          this.ctx.renderState.pageTurn.measurementEpoch += 1;
        },
      );
    }
  }

  private consumeForwardMeasuredImage(bodyImage: ReadingSessionImage, _batchIndex: number): ReaderMeasuredParagraphResult {
    const capacityFn = (): number => this.pendingPageBodyCapacity();
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    const appearance = this.ctx.controllers.viewportAndPrefs.appearanceSnapshot();
    const plan = this.physicalPagination.planForwardMeasuredImage(bodyImage, {
      capacity: capacityFn,
      lineHeight: (): number => appearance.fontSize * appearance.lineHeightMultiplier,
      paragraphSpacing: (): number => appearance.paragraphSpacing,
      scaledHeight: (capacity: number): number => {
        if (bodyImage.intrinsicWidth <= 0 || bodyImage.intrinsicHeight <= 0) {
          return appearance.fontSize * appearance.lineHeightMultiplier;
        }
        const fitted = layout.bodyWidth() * ((bodyImage.imageWidthBasisPoints ?? 10000) / 10000) *
          bodyImage.intrinsicHeight / bodyImage.intrinsicWidth;
        return Math.max(1, Math.min(capacity, fitted));
      },
    });
    if (plan.result === 'waiting') {
      this.resolvePendingReadingImage(bodyImage, this.activeMeasurementGeneration, this.activeSelectionToken, this.activeLifecycleToken);
      return 'waiting';
    }
    if (plan.result === 'page-ready') return 'page-ready';
    const chapter = this.activeChapter;
    if (chapter === undefined) return 'page-ready';
    const fragment = new ReadingSurfacePageFragment(
      `chapter-${chapter.chapterIndex}:image:${bodyImage.startScalar}`,
      '\uFFFC',
      true,
      bodyImage.startScalar,
      bodyImage.endScalar,
      bodyImage.pixelMap,
      plan.height,
      bodyImage.fileUri,
      plan.height,
      bodyImage.imageWidthBasisPoints,
    );
    this.physicalPagination.appendFragment(
      fragment,
      bodyImage.startScalar,
      bodyImage.endScalar,
      plan.height,
      true,
      appearance.paragraphSpacing,
    );
    return 'continue';
  }

  private consumeReversePageParagraph(generation: number, selectionToken: number, lifecycleToken: number): void {
    const chapter = this.activeChapter;
    const pending = this.previousChapterMeasurement;
    if (chapter === undefined || pending === undefined) return;
    const paragraph = this.nativeMeasurement.firstParagraph;
    if (paragraph === undefined) {
      this.finishEmptyReverseMeasurement();
      return;
    }
    const full = this.nativeMeasurement.packReverse(paragraph, this.physicalPagination, {
      chapterIndex: chapter.chapterIndex,
      endScalar: pending.endScalar,
      capacityAt: (_startScalar: number): number => this.pendingPageBodyCapacity(),
    });
    if (full || pending.nextRangeIndex < 0) {
      this.measurementRun.cancelDeadline();
      this.completePreviousChapterPreparation(pending, generation, selectionToken, lifecycleToken);
      return;
    }
    const nextIdx = this.nativeMeasurement.preparePrevious(chapter.content, this.activeRanges, pending.nextRangeIndex);
    if (nextIdx === undefined) {
      this.measurementRun.cancelDeadline();
      this.completePreviousChapterPreparation(pending, generation, selectionToken, lifecycleToken);
      return;
    }
    pending.nextRangeIndex = nextIdx;
    this.scheduleContinuationStep(
      (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken),
      (): void => {
        this.nativeMeasurement.beginBatch((): boolean => false, (): string => chapter.chapterTitle);
        this.ctx.renderState.pageTurn.measurementEpoch += 1;
      },
    );
  }

  private completePreviousChapterPreparation(
    pending: PreviousChapterMeasurement,
    generation: number,
    selectionToken: number,
    lifecycleToken: number,
  ): void {
    const chapter = this.activeChapter;
    const map = this.activeLayoutMap;
    if (chapter === undefined || map === undefined) return;
    const page = this.buildPhysicalPageFromOwner();
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    const contentVersion = deriveReadingContentVersion(chapter.content);
    const key = this.chapterKey(chapter.chapterIndex, contentVersion, layout);
    const context = new ReaderMaterializedChapterContext(
      chapter,
      map,
      contentVersion,
      this.copyParagraphRanges(this.activeRanges),
      this.physicalPagination.draft,
      page.startScalar,
      0,
      page.startScalar,
    );
    this.previousChapterMeasurement = undefined;
    this.activeChapter = undefined;
    if (pending.prepareOnly) {
      this.ctx.controllers.pageTurn.completeReversePreparedTurn(
        page,
        context,
        key,
        pending.originalChapterIndex,
        pending.originalChapterOffset,
        pending.pageTurnGeneration,
        selectionToken,
        lifecycleToken,
      );
      return;
    }
    this.restoreMaterializedChapterContext(context, page, selectionToken);
    this.ctx.controllers.chapterSession.commitCurrentProgress(chapter, page.startScalar);
  }

  private finishEmptyReverseMeasurement(): void {
    this.measurementRun.cancelDeadline();
    this.previousChapterMeasurement = undefined;
    this.activeChapter = undefined;
  }

  private finalizeForwardMeasuredPage(generation: number, selectionToken: number, lifecycleToken: number): void {
    const chapter = this.activeChapter;
    const map = this.activeLayoutMap;
    if (chapter === undefined || map === undefined) return;
    const page = this.buildPhysicalPageFromOwner();
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    const contentVersion = deriveReadingContentVersion(chapter.content);
    const key = this.chapterKey(chapter.chapterIndex, contentVersion, layout);
    const admission = this.physicalPagination.observe(page, {
      key,
      requestedAnchor: this.activeRequestedAnchor,
      chapterStartRequest: this.activeChapterStartRequest,
      draft: this.physicalPagination.draft,
      previousChapterMeasurement: false,
      lastVisibleScalar: lastVisibleReadingScalar(chapter.content, map),
      contentScalarLength: map.scalarCount(),
      partialDocument: map.residentEnd() < map.scalarCount(),
    });
    this.physicalPagination.draft = admission.draft;
    const pendingJob = this.pendingAdjacentJob;
    if (pendingJob !== undefined && pendingJob.target.chapterIndex === chapter.chapterIndex) {
      this.pendingAdjacentJob = undefined;
      this.activeChapter = undefined;
      const context = new ReaderMaterializedChapterContext(
        chapter,
        map,
        contentVersion,
        this.copyParagraphRanges(this.activeRanges),
        this.physicalPagination.draft,
        page.startScalar,
        0,
        this.activeRequestedAnchor,
      );
      const prepared = new PreparedReaderPageTurn(
        pendingJob.direction,
        page,
        context,
        key,
        pendingJob.preparation.originChapterIndex,
        pendingJob.preparation.originPageStartScalar,
        pendingJob.preparation.generation,
      );
      pendingJob.onReady(prepared);
      return;
    }
    this.activeChapter = undefined;
    this.currentChapterValue = chapter;
    this.currentLayoutMap = map;
    this.currentContentVersion = contentVersion;
    this.currentParagraphRanges = this.copyParagraphRanges(this.activeRanges);
    void this.completeFirstPage(page, generation, selectionToken, lifecycleToken);
  }

  private buildPhysicalPageFromOwner(): PhysicalReadingPage {
    const appearance = this.ctx.controllers.viewportAndPrefs.appearanceSnapshot();
    return new PhysicalReadingPage(
      this.physicalPagination.fragments.slice(),
      Math.max(0, this.physicalPagination.startScalar),
      Math.max(0, this.physicalPagination.endScalar),
      this.physicalPagination.height,
      this.pendingPageBodyCapacity(),
      appearance,
    );
  }

  private measurementIncludesChapterTitle(): boolean {
    if (this.activeChapter === undefined || this.activeRanges.length === 0) return false;
    return this.activeOffset <= this.activeRanges[0].startScalar;
  }

  private pendingPageBodyCapacity(): number {
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    return layout.bodyHeightAfterTitle(this.measurementIncludesChapterTitle() ? this.nativeMeasurement.titleHeight() : 0);
  }

  private isMeasurementCurrent(generation: number, selectionToken: number, lifecycleToken: number): boolean {
    return this.ctx.controllers.chapterSession.mounted() &&
      generation === this.activeMeasurementGeneration &&
      selectionToken === this.ctx.route.chapterSelectionToken() &&
      lifecycleToken === this.ctx.controllers.chapterSession.lifecycleGeneration();
  }

  private failActiveMeasurement(error: Error): void {
    this.measurementRun.cancelDeadline();
    const pending = this.pendingAdjacentJob;
    if (pending !== undefined) {
      this.pendingAdjacentJob = undefined;
      this.activeChapter = undefined;
      pending.onError(error);
      return;
    }
    this.activeChapter = undefined;
    this.ctx.controllers.chapterSession.onMeasurementFailed(error);
  }

  private buildParagraphRanges(chapter: ReadingSessionChapter): ParagraphRange[] {
    const mode = readingParagraphBoundaryMode(this.ctx.route.sourceId(), this.ctx.route.bookKind());
    const map = this.currentLayoutMap?.scalarCount() !== undefined && this.currentChapterValue?.chapterIndex === chapter.chapterIndex
      ? this.currentLayoutMap
      : readingChapterLayoutMap(chapter);
    const utf16Ranges: ReadingParagraphUtf16Range[] = [];
    let cursor = 0;
    const text = chapter.content;
    for (let i = 0; i <= text.length; i += 1) {
      const atEnd = i === text.length;
      const ch = atEnd ? '\n' : text.charAt(i);
      if (atEnd || ch === '\n' || ch === '\r') {
        if (mode === 'lineSeparated' || atEnd) {
          if (i > cursor && text.substring(cursor, i).trim().length > 0) {
            utf16Ranges.push({ startUtf16: cursor, endUtf16: i });
          }
          if (ch === '\r' && text.charAt(i + 1) === '\n') i += 1;
          cursor = i + 1;
        }
      }
    }
    if (utf16Ranges.length === 0 && text.length > 0) {
      utf16Ranges.push({ startUtf16: 0, endUtf16: text.length });
    }
    return utf16Ranges.map((range: ReadingParagraphUtf16Range, index: number): ParagraphRange =>
      new ParagraphRange(
        `p-${chapter.chapterIndex}-${index}`,
        range.startUtf16,
        range.endUtf16,
        map.scalarForUtf16(range.startUtf16),
        map.scalarForUtf16(range.endUtf16),
      ));
  }

  private copyParagraphRanges(ranges: ParagraphRange[]): ParagraphRange[] {
    return ranges.map((r: ParagraphRange): ParagraphRange =>
      new ParagraphRange(r.id, r.startUtf16, r.endUtf16, r.startScalar, r.endScalar));
  }

  private expandMeasurementParagraphWindow(direction: 'before' | 'after'): void {
    const chapter = this.activeChapter;
    if (chapter === undefined) return;
    void readMeasuredParagraphWindow;
    void projectRetainedReadingParagraphWindow;
    void lastMeasurableParagraphScalar;
    void prepareReadingParagraphUtf16Ranges;
    if (direction === 'after' || direction === 'before') {
      this.ctx.controllers.chapterSession.requestChapterReloadForExpansion(chapter.chapterIndex);
    }
  }

  // ---- Frame slice continuation (inline 6ms bounded slice) ----

  private scheduleContinuationStep(current: () => boolean, measure: () => void): void {
    this.continuationStep = { current, measure };
    if (!this.continuationRunning && !this.continuationScheduled) {
      this.drainContinuation();
    }
  }

  private drainContinuation(): void {
    const deadline = readerMotionNowMs() + MEASUREMENT_SLICE_MS;
    this.continuationRunning = true;
    try {
      while (this.continuationStep !== undefined) {
        const step = this.continuationStep;
        this.continuationStep = undefined;
        if (step.current()) step.measure();
        if (readerMotionNowMs() >= deadline) break;
      }
    } finally {
      this.continuationRunning = false;
    }
    if (this.continuationStep !== undefined && this.ctx.controllers.chapterSession.mounted()) {
      this.continuationScheduled = true;
      this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
        this.continuationScheduled = false;
        this.drainContinuation();
      }));
    }
  }

  // ---- First-page admission & ordinary persistence ----

  markOrdinaryPageMeasurement(chapterIndex: number, selection: number, lifecycle: number): void {
    this.ordinaryChapterIndex = chapterIndex;
    this.ordinarySelection = selection;
    this.ordinaryLifecycle = lifecycle;
  }

  retireOrdinaryMeasurement(): void {
    this.ordinarySelection = -1;
  }

  canPresentOrdinaryPage(chapter: ReadingSessionChapter): boolean {
    return this.isOrdinaryPageMeasurement(
      chapter,
      this.ctx.route.chapterSelectionToken(),
      this.ctx.controllers.chapterSession.lifecycleGeneration(),
    );
  }

  private isOrdinaryPageMeasurement(chapter: ReadingSessionChapter, selection: number, lifecycle: number): boolean {
    return chapter.chapterIndex === this.ordinaryChapterIndex &&
      selection === this.ordinarySelection &&
      lifecycle === this.ordinaryLifecycle;
  }

  async completeFirstPage(
    page: PhysicalReadingPage,
    _generation: number,
    selection: number,
    lifecycle: number,
  ): Promise<void> {
    const chapter = this.currentChapterValue;
    if (chapter === undefined) return;
    const isCurrent = (): boolean =>
      this.ctx.controllers.chapterSession.mounted() &&
      selection === this.ctx.route.chapterSelectionToken() &&
      lifecycle === this.ctx.controllers.chapterSession.lifecycleGeneration();
    const first: ReaderMeasuredFirstPage = {
      page,
      chapter,
      progress: Math.max(0, Math.min(1, page.startScalar / Math.max(1, this.currentLayoutMap?.scalarCount() ?? 1))),
      selectionToken: selection,
      lifecycleToken: lifecycle,
    };
    const measuredLayoutSignature = this.ctx.controllers.viewportAndPrefs.paginationLayoutSignature();
    try {
      if (!isCurrent()) return;
      const plan = this.buildFirstPagePlan(first, measuredLayoutSignature);
      if (plan.kind === 'ordinary') {
        await plan.present();
        return;
      }
      if (!isCurrent()) return;
      const stored = await plan.persist((): boolean =>
        isCurrent() && measuredLayoutSignature === this.ctx.controllers.viewportAndPrefs.paginationLayoutSignature());
      if (!isCurrent()) return;
      if (!plan.matchesAnchor(stored)) throw new Error(INITIAL_ANCHOR_MISMATCH);
      if (measuredLayoutSignature !== this.ctx.controllers.viewportAndPrefs.paginationLayoutSignature()) {
        plan.admitSavedProgress(stored);
        return;
      }
      plan.present(stored);
    } catch (error) {
      hilog.error(0x5244, 'Reader', 'First page admission failed: %{public}s', errorMessageOf(error as Error));
      this.ctx.controllers.chapterSession.onMeasurementFailed(error as Error);
    }
  }

  private buildFirstPagePlan(first: ReaderMeasuredFirstPage, _measuredLayoutSignature: string): ReaderFirstPagePlan {
    if (this.canPresentOrdinaryPage(first.chapter) &&
      !this.ctx.controllers.chapterSession.progressGateway().hasPendingSourceSwitch()) {
      return {
        kind: 'ordinary',
        present: async (): Promise<void> => {
          this.publishMeasuredFirstPage(first.page, first.chapter, first.selectionToken);
          await this.persistOrdinaryFirstPage(first);
        },
      };
    }
    const anchor = this.coreAnchor(first);
    const layout = this.coreLayout();
    const gateway = this.ctx.controllers.chapterSession.progressGateway();
    return {
      kind: 'durable',
      persist: (isAdmitted: () => boolean) => persistReaderMeasuredProgress(
        () => ({
          hasPendingSourceSwitch: (): boolean => gateway.hasPendingSourceSwitch(),
          persistPresentedProgress: (bookId, title, a, l, admitted) =>
            gateway.persistPresentedProgress(bookId, title, a, l, admitted),
          persistCanonicalProgress: (bookId, title, a, l, admitted) =>
            gateway.persistCanonicalProgress(bookId, title, a, l, admitted),
        }),
        this.ctx.route.bookId(),
        first.chapter.chapterTitle,
        anchor,
        layout,
        isAdmitted,
      ),
      matchesAnchor: (stored: LocalReadingProgress): boolean =>
        stored.chapterIndex === first.chapter.chapterIndex && stored.chapterOffset === first.page.startScalar,
      admitSavedProgress: (stored: LocalReadingProgress): void => {
        this.ctx.controllers.chapterSession.recordCommittedProgress(stored);
      },
      present: (stored: LocalReadingProgress): void => {
        this.publishMeasuredFirstPage(first.page, first.chapter, first.selectionToken);
        this.ctx.controllers.chapterSession.recordCommittedProgress(stored);
      },
    };
  }

  publishMeasuredFirstPage(page: PhysicalReadingPage, chapter: ReadingSessionChapter, selection: number): void {
    this.localPages = [page];
    this.localPageIndex = 0;
    this.publishPageRenderState(page, chapter, selection);
    this.ctx.controllers.chapterSession.markReadingReady(chapter, page.startScalar);
    this.ctx.controllers.pageTurn.schedulePreparation();
    this.ctx.controllers.pageTurn.drain();
    this.ctx.controllers.pageTurn.scheduleBookTurnTextures();
  }

  private coreAnchor(first: ReaderMeasuredFirstPage, proof?: ReaderDirectoryTargetProof): CoreReadingAnchor {
    return new CoreReadingAnchor(
      first.chapter.chapterIndex,
      first.page.startScalar,
      first.progress,
      this.currentContentVersion,
      undefined,
      proof,
    );
  }

  private coreLayout(): CoreReadingLayout {
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    const appearance = this.ctx.controllers.viewportAndPrefs.appearanceSnapshot();
    return createCoreReadingLayout(
      layout.viewportWidth,
      layout.viewportHeight,
      appearance.fontSize,
      appearance.lineHeightMultiplier,
    );
  }

  private async persistOrdinaryFirstPage(first: ReaderMeasuredFirstPage): Promise<void> {
    const gateway = this.ctx.controllers.chapterSession.progressGateway();
    const intent: ReaderProgressProducerIntent = {
      sourceId: this.ctx.route.sourceId(),
      bookId: this.ctx.route.bookId(),
      title: first.chapter.chapterTitle,
      anchor: this.coreAnchor(first),
      layout: this.coreLayout(),
      gateway,
      isOwner: (): boolean =>
        this.ctx.controllers.chapterSession.mounted() &&
        first.lifecycleToken === this.ctx.controllers.chapterSession.lifecycleGeneration(),
      isCurrent: (): boolean =>
        this.ctx.controllers.chapterSession.mounted() &&
        first.lifecycleToken === this.ctx.controllers.chapterSession.lifecycleGeneration() &&
        first.selectionToken === this.ctx.route.chapterSelectionToken(),
      committed: (): ReadingCommit | undefined => this.ctx.shared.exitProgress.committed,
      publish: (stored: LocalReadingProgress): void => {
        this.ctx.controllers.chapterSession.recordCommittedProgress(stored);
      },
    };
    const op = this.ctx.shared.progressProducers.persistPresented(intent, INITIAL_ANCHOR_MISMATCH)
      .then((): void => {})
      .catch((error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Ordinary first-page persist failed: %{public}s', errorMessageOf(error));
      });
    this.ordinaryPersistence = op;
    await op;
  }

  async awaitOrdinaryFirstPagePersistence(): Promise<void> {
    const pending = this.ordinaryPersistence;
    if (pending !== undefined) {
      this.ordinaryPersistence = undefined;
      await pending;
    }
  }

  reprojectChapter(chapterIndex: number): void {
    const chapter = this.ctx.shared.chapterWindow.get(chapterIndex) ?? this.currentChapterValue;
    if (chapter === undefined) return;
    this.measureAndPublishFirstPage(
      chapter,
      this.visiblePageStartScalar(),
      0,
      this.ctx.route.chapterSelectionToken(),
      this.ctx.controllers.chapterSession.lifecycleGeneration(),
    );
  }

  // ---- Image residency & paragraph resource retention ----

  indexChapterImages(chapter: ReadingSessionChapter): void {
    this.imageResources.indexChapter(chapter);
  }

  readingImageForParagraph(paragraph: MeasurementParagraph): ReadingSessionImage | undefined {
    return this.imageResources.atScalar(paragraph.chapterStartScalar);
  }

  resolvePendingReadingImage(
    image: ReadingSessionImage,
    generation: number,
    selectionToken: number,
    lifecycleToken: number,
  ): void {
    const chapter = this.activeChapter;
    if (chapter === undefined) return;
    const isCurrent = (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken);
    void this.ctx.controllers.chapterSession.progressGateway().resolveReadingImage(chapter, image, isCurrent)
      .then((resolved: ReadingSessionImage): void => {
        if (!isCurrent()) return;
        this.imageResources.adopt(resolved);
        this.imageResources.indexChapter(chapter);
        this.publishGeometryImagePixels(chapter, resolved);
        this.measureNativeTextBatch();
      })
      .catch((error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Reading image load failed: %{public}s', errorMessageOf(error));
      });
  }

  resolveContinuousImage(startScalar: number): void {
    const chapter = this.currentChapterValue;
    const image = this.imageResources.atScalar(startScalar);
    if (chapter === undefined || image === undefined || image.pixelMap !== undefined) return;
    void this.ctx.controllers.chapterSession.progressGateway().resolveReadingImage(
      chapter,
      image,
      (): boolean => this.ctx.controllers.chapterSession.mounted(),
    )
      .then((resolved: ReadingSessionImage): void => {
        if (!this.ctx.controllers.chapterSession.mounted()) return;
        this.imageResources.adopt(resolved);
        this.publishGeometryImagePixels(chapter, resolved);
      })
      .catch((error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Continuous image load failed: %{public}s', errorMessageOf(error));
      });
  }

  resolvePageImagePixels(chapter: ReadingSessionChapter, fragments: ReadingSurfacePageFragment[]): void {
    for (const fragment of fragments) {
      if ((fragment.fileUri?.length ?? 0) === 0 || fragment.imageSource !== undefined) continue;
      const image = this.imageResources.atScalar(fragment.startScalar);
      if (image === undefined) continue;
      if (image.pixelMap !== undefined) {
        fragment.imageSource = image.pixelMap;
        continue;
      }
      void this.ctx.controllers.chapterSession.progressGateway().resolveReadingImage(
        chapter,
        image,
        (): boolean => this.ctx.controllers.chapterSession.mounted(),
      )
        .then((resolved: ReadingSessionImage): void => {
          if (!this.ctx.controllers.chapterSession.mounted()) return;
          this.imageResources.adopt(resolved);
          this.publishGeometryImagePixels(chapter, resolved);
        })
        .catch((error: Error): void => {
          hilog.warn(0x5244, 'Reader', 'Page image decode failed: %{public}s', errorMessageOf(error));
        });
    }
  }

  private publishGeometryImagePixels(chapter: ReadingSessionChapter, resolved: ReadingSessionImage): void {
    if (resolved.pixelMap === undefined) return;
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.deferredImagePixels.push({
        chapterIndex: chapter.chapterIndex,
        startScalar: resolved.startScalar,
        image: resolved,
      });
      return;
    }
    let updated = false;
    if (this.currentPageValue !== undefined && this.currentChapterValue?.chapterIndex === chapter.chapterIndex) {
      updated = this.replaceFragmentPixels(this.currentPageValue.fragments, resolved);
    }
    if (updated) {
      this.ctx.renderState.pageTurn.pageTurnRenderRevision += 1;
      this.ctx.controllers.pageTurn.scheduleBookTurnTextures();
    }
  }

  private replaceFragmentPixels(fragments: ReadingSurfacePageFragment[], resolved: ReadingSessionImage): boolean {
    let changed = false;
    for (const fragment of fragments) {
      if (fragment.startScalar === resolved.startScalar && fragment.imageSource !== resolved.pixelMap) {
        fragment.imageSource = resolved.pixelMap;
        changed = true;
      }
    }
    return changed;
  }

  flushDeferredReadingImagePixels(): void {
    if (this.deferredImagePixels.length === 0) return;
    const queued = this.deferredImagePixels.splice(0, this.deferredImagePixels.length);
    for (const item of queued) {
      const chapter = this.ctx.shared.chapterWindow.get(item.chapterIndex);
      if (chapter !== undefined) {
        this.publishGeometryImagePixels(chapter, item.image);
      }
    }
  }

  releaseUnretainedReadingImages(): void {
    const retained = this.ctx.shared.chapterWindow.retainedImages();
    this.imageResources.prune((candidate: ReadingSessionImage): boolean =>
      retained.some((item: ReadingSessionImage): boolean =>
        item.fileUri === candidate.fileUri && item.pixelMap === candidate.pixelMap));
  }

  retainNativeParagraphResources(): void {
    const recipes: ReaderNativeParagraphRecipe[] = [];
    for (const fragment of this.ctx.renderState.pageTurn.visibleFragments) {
      if (fragment.nativeParagraph !== undefined) recipes.push(fragment.nativeParagraph);
      if (fragment.nativeTitle !== undefined) recipes.push(fragment.nativeTitle);
    }
    const keys = new Set<string>(recipes.map((recipe: ReaderNativeParagraphRecipe): string => recipe.key));
    this.nativeParagraphResources.retain(keys);
  }

  measureNativeTextBatch(): void {
    this.captureMeasurementAfterLayout();
  }

  // ---- Invalidations & teardown ----

  interruptAdjacentMeasurement(): void {
    this.pendingAdjacentJob = undefined;
    this.previousChapterMeasurement = undefined;
    this.previousChapterLayoutPreparation?.();
    this.previousChapterLayoutPreparation = undefined;
    this.measurementRun.cancelDeadline();
  }

  invalidateMeasurements(): void {
    this.interruptAdjacentMeasurement();
    this.activeChapter = undefined;
    this.activeMeasurementGeneration += 1;
    this.activePreparationGeneration += 1;
    this.physicalPagination.draft = undefined;
    this.physicalPagination.resetPage();
    this.nativeMeasurement.clear();
    this.nativeMeasurement.clearBatch();
    this.nativeMeasurement.resetTitle();
    this.localPages = [];
    this.localPageIndex = 0;
  }

  reset(): void {
    this.invalidateMeasurements();
    this.currentChapterValue = undefined;
    this.currentLayoutMap = undefined;
    this.currentContentVersion = '';
    this.currentParagraphRanges = [];
    this.currentPageValue = undefined;
    this.renderedBookId = '';
    this.renderedChapterIndex = -1;
    this.renderedPageStartScalar = 0;
    this.knownVersions.clear();
    this.chapterKeys.clear();
    this.retainedChapterFrame = undefined;
    this.ordinarySelection = -1;
    this.ordinaryLifecycle = -1;
    this.ordinaryChapterIndex = -1;
    this.ordinaryPersistence = undefined;
    this.deferredImagePixels.length = 0;
    this.imageResources.resetChapter();
    this.ctx.renderState.pageTurn.visibleFragments = [];
  }

  dispose(): void {
    this.reset();
    this.imageResources.close();
    this.nativeParagraphResources.close();
  }
}
