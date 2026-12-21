import type { UIContext } from '@ohos.arkui.UIContext';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingAnchor, LocalReadingLayout, LocalReadingProgress } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import type { ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import {
  ReaderReadingImageResources,
  sameReadingImageChapter,
  type ReaderReadingImageAllocator,
  type ReaderReadingImageLoader,
} from '../application/ReaderReadingImageResources';
import type { ReadingSessionChapter, ReadingSessionImage } from '../application/ReadingChapterWindow';
import {
  completeReaderFirstPage,
  INITIAL_ANCHOR_MISMATCH,
  lastVisibleReadingScalar,
  persistReaderMeasuredProgress,
  type ReaderFirstPagePlan,
} from '../application/ReadingFirstPageOpening';
import {
  CoreReadingAnchor,
  emptyReadingChapterEnd,
  ParagraphRange,
  type CoreReadingLayout,
} from '../application/ReadingMeasurementFacts';
import {
  ReaderMeasurementRun,
  ReadingMeasurementCoordinator,
  readMeasuredParagraphWindow,
  lastMeasurableParagraphScalar,
  type ReadingChapterMeasurementProjection,
  type ReadingMeasurementLayoutHost,
  type ReadingParagraphWindowLoader,
  type ReadingMeasurementStart,
  type ReadingMeasurementStartHost,
  type ReaderUnicodeMeasurement,
} from '../application/ReadingMeasurementPipeline';
import {
  createReadingPaginationLayoutSignature,
  type ReadingPaginationKey,
  type ReadingPaginationPrefix,
} from '../application/ReadingPaginationIndex';
import {
  collectReadingParagraphUtf16Ranges,
  readingParagraphBoundaryMode,
  type ReadingParagraphUtf16Range,
} from '../application/ReadingParagraphProjection';
import type { ReadingCommit } from '../application/ReadingCommit';
import type { ReaderProgressProducerGateway, ReaderProgressProducerIntent } from '../application/ReadingProgressCoordinator';
import type { ReadingSessionCommittedProgress } from '../application/ReadingSessionContracts';
import {
  readingChapterLayoutMap,
  type ReadingDocumentRange,
  type ReadingSurfaceLayoutMap,
} from '../application/ReadingSurfaceLayoutMap';
import type { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import {
  PreparedReaderPageTurn,
  PreviousChapterMeasurement,
  ReaderMaterializedChapterContext,
  ReaderPageTurnPreparation,
  ReaderPageTurnTarget,
} from '../presentation/ReaderPagePresentationModels';
import type { ReaderContinuousRenderFrame } from './ReaderContinuousReadingStage';
import { PhysicalReadingPage, ReadingSurfacePageFragment } from '../presentation/ReadingPhysicalPageModels';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderBodyTextHorizontalGeometry } from './ReaderPageGeometryHost';
import type { ReaderPageTurnDirection } from './ReaderPageGestureState';
import type { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import {
  ReaderNativeParagraphResources,
  type ReaderNativeParagraphRecipe,
} from './ReaderNativeParagraph';
import {
  readerPageOpensChapter,
  type ReaderPhysicalPaginationOwner,
  type ReaderPhysicalPageAdmissionResult,
  type ReaderMeasuredImageGeometry,
  type ReaderMeasuredParagraphResult,
} from './ReaderPhysicalPaginationOwner';
import {
  ReaderReadingMeasurementNative,
  type MeasurementParagraph,
} from './ReaderReadingMeasurementNative';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderPaginationWork, ReadingPublishedSessionFacts } from './ReadingRenderState';
import type { ReaderMeasuredFirstPage, ReaderRetainedChapterFrame, ReaderPaginationInputs } from './ReadingSessionContext';

const MEASUREMENT_SLICE_MS = 6;
const CANONICAL_RECOVERY_WINDOW_LIMIT = 32768;
const CANONICAL_PREFIX_FIRST_FRAME_LIMIT = 4096;

interface DeferredImagePixelEntry {
  readonly chapter: ReadingSessionChapter;
  readonly image: ReadingSessionImage;
}

interface PendingReverseCommit {
  readonly chapterChanged: boolean;
}

interface PendingMeasurementStep {
  readonly current: () => boolean;
  readonly measure: () => void;
}

interface ReadingPaginationTimer {
  set: (delayMs: number, callback: () => void) => number;
  clear: (timer: number) => void;
}

export interface ReaderPaginationSession
  extends ReaderProgressProducerGateway, ReadingParagraphWindowLoader, ReaderReadingImageAllocator {
  hasPendingSourceSwitch(): boolean;
  persistCanonicalProgress(bookId: string, title: string | undefined, anchor: LocalReadingAnchor,
    layout: LocalReadingLayout, isAdmitted: () => boolean): Promise<ReadingSessionCommittedProgress>;
  readonly resolveReadingImage: ReaderReadingImageLoader;
}

export interface ReaderPaginationEffects {
  readonly session: () => ReaderPaginationSession;
  readonly loadAdjacent: (chapterIndex: number, selection: number, lifecycle: number,
    ready: (chapter: ReadingSessionChapter) => void, fail: (error: Error) => void) => void;
  readonly onMeasurementFailed: (error: Error) => void;
  readonly onProgressConfirmed: (stored: LocalReadingProgress) => void;
  readonly commitVisibleProgress: (chapter: ReadingSessionChapter, scalar: number) => void;
  readonly onPagePublished: (chapter: ReadingSessionChapter, page: PhysicalReadingPage,
    layoutMap: ReadingSurfaceLayoutMap | undefined) => void;
  readonly onPreparedDestination: () => void;
  readonly onReverseMeasurementFailed: () => void;
  readonly onReversePrepared: (page: PhysicalReadingPage, context: ReaderMaterializedChapterContext,
    key: ReadingPaginationKey, originChapter: number, offset: number, generation: number, selection: number, lifecycle: number) => void;
  readonly onReverseCommitted: (chapterChanged: boolean) => void;
  readonly onFirstPagePublishing: (chapterIndex: number, lifecycle: number, selection: number) => void;
  readonly onFirstPagePublished: (chapter: ReadingSessionChapter, scalar: number, lifecycle: number, selection: number) => void;
  readonly onImageResolved: (image: ReadingSessionImage) => void;
  readonly onPagePixelsUpdated: () => void;
}

/** Owns physical pagination, native text measurement, first-page admission and image residency. */
export class ReaderPaginationController {
  private readonly ctx: ReaderPaginationInputs;
  private readonly published: ReadingPublishedSessionFacts;
  private readonly effects: ReaderPaginationEffects;
  private readonly work: ReaderPaginationWork;
  readonly physicalPagination: ReaderPhysicalPaginationOwner<ReadingSurfacePageFragment>;
  readonly nativeParagraphResources: ReaderNativeParagraphResources = new ReaderNativeParagraphResources();
  readonly measurementRun: ReaderMeasurementRun;
  readonly measurementCoordinator: ReadingMeasurementCoordinator;
  readonly nativeMeasurement: ReaderReadingMeasurementNative;
  readonly imageResources: ReaderReadingImageResources;

  private readonly measurementTimer: ReadingPaginationTimer = {
    set: (delayMs: number, callback: () => void): number => setTimeout(callback, delayMs),
    clear: (timer: number): void => clearTimeout(timer),
  };

  // Working measurement state
  private activeLayoutMap: ReadingSurfaceLayoutMap | undefined = undefined;
  private activeRanges: ParagraphRange[] = [];
  private activeOffset: number = 0;
  private activeRequestScalar: number = 0;
  private activeCanonicalize: boolean = false;
  private activeCanonicalAnchor: number = -1;
  private activeEnumeratePredecessor: boolean = false;
  private activeKnownEnd: number | undefined = undefined;
  private activeSelectionToken: number = 0;
  private activeLifecycleToken: number = 0;
  private activePlaybackCurrent: (() => boolean) | undefined = undefined;
  private activeMeasurementGeneration: number = 0;
  private activePreparationGeneration: number = 0;

  // Adjacent / reverse measurement state
  private previousChapterLayoutPreparation: (() => void) | undefined = undefined;
  private pendingReverseCommit: PendingReverseCommit | undefined = undefined;
  private activeCanonicalFrameScalars: number = 0;

  // First-page admission state
  private ordinarySelection: number = -1;
  private ordinaryLifecycle: number = -1;
  private ordinaryChapterIndex: number = -1;
  private ordinaryPersistence: Promise<void> | undefined = undefined;

  // Frame continuation queue
  private continuationStep: PendingMeasurementStep | undefined = undefined;
  private continuationRunning: boolean = false;
  private continuationScheduled: boolean = false;
  private continuationScheduleToken: number = 0;
  private captureInProgress: boolean = false;
  private captureRerunNeeded: boolean = false;
  private scheduledCaptureGeneration: number = -1;
  private expandingChapter: ReadingSessionChapter | undefined;
  private pendingImage: ReadingSessionImage | undefined;

  // Deferred image pixels when a page turn is in flight
  private readonly deferredImagePixels: DeferredImagePixelEntry[] = [];

  constructor(ctx: ReaderPaginationInputs, effects: ReaderPaginationEffects) {
    this.ctx = ctx;
    this.effects = effects;
    this.published = ctx.renderState.published;
    this.work = this.published.paginationWork;
    this.physicalPagination = this.published.physicalPagination;
    this.measurementRun = new ReaderMeasurementRun(this.measurementTimer);
    this.measurementCoordinator = new ReadingMeasurementCoordinator(this.measurementRun);
    this.nativeMeasurement = new ReaderReadingMeasurementNative(
      {
        context: (): UIContext => this.ctx.route.uiContext(),
        appearance: (): ReaderAppearanceSnapshot => this.ctx.renderState.chrome.appearanceSnapshot,
        layout: (): ReaderReadingLayoutSnapshot => this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
        bodyTextHorizontalGeometry: (layout: ReaderReadingLayoutSnapshot, fontSize: number): ReaderBodyTextHorizontalGeometry =>
          this.ctx.shared.pageGeometry.bodyTextHorizontalGeometry(layout, fontSize, this.ctx.route.uiContext()),
      },
      this.nativeParagraphResources,
      this.measurementRun,
    );
    const allocator: ReaderReadingImageAllocator = {
      releaseReadingImage: (fileUri: string, pixelMap): void => {
        this.effects.session().releaseReadingImage(fileUri, pixelMap);
      },
    };
    this.imageResources = new ReaderReadingImageResources(allocator, (error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Image release warning: %{private}s', errorMessageOf(error));
    });
  }

  // ---- Shared pagination facts ----

  private syncPublishedState(): void {
    const published = this.published;
    published.paginationDraft = this.physicalPagination.draft;
    published.activeProgress = this.work.progress;
    published.activeRequestedAnchor = this.work.requestedAnchor;
    published.preparationGeneration = this.activePreparationGeneration;
  }

  private visiblePageStartScalar(): number {
    return this.published.currentPage?.startScalar ?? 0;
  }

  private chapterKey(chapterIndex: number, contentVersion: string): ReadingPaginationKey {
    return this.ctx.shared.pageGeometry.chapterKey(this.ctx.renderState, this.ctx.route, ReaderWindowCoordinator.metrics(),
      chapterIndex, contentVersion);
  }

  measurementGeneration(): number {
    return this.activeMeasurementGeneration;
  }

  captureRetainedFrame(
    renderPage: ReaderPageTurnRenderPage,
    continuousChrome?: ReaderPageChromeSnapshot,
  ): ReaderRetainedChapterFrame | undefined {
    if (this.published.currentChapter === undefined || this.published.currentPage === undefined ||
      this.published.currentLayoutMap === undefined) {
      return undefined;
    }
    const captured: ReaderRetainedChapterFrame = {
      renderPage,
      page: this.published.currentPage,
      context: this.published.captureMaterializedChapterContext(),
      continuousChrome,
    };
    this.published.retainedChapterFrame = captured;
    return captured;
  }

  // ---- Materialized context & ownership ----

  restoreMaterializedChapterContext(
    context: ReaderMaterializedChapterContext,
    page: PhysicalReadingPage,
    selectionToken: number,
  ): void {
    this.evictStaleChapterVersion(context.chapter.sourceId, context.chapter.bookId, context.chapter.chapterIndex, context.contentVersion);
    this.published.materializedSelectionToken = selectionToken;
    this.published.currentChapter = context.chapter;
    this.published.currentLayoutMap = context.layoutMap;
    this.published.currentContentVersion = context.contentVersion;
    this.published.currentParagraphRanges = this.copyParagraphRanges(context.paragraphRanges);
    this.published.currentPage = page;
    const key = this.chapterKey(context.chapter.chapterIndex, context.contentVersion);
    this.physicalPagination.draft = this.physicalPagination.index.has(key) ? undefined : context.paginationDraft;
    this.published.renderedBookId = this.ctx.route.bookId();
    this.published.renderedChapterIndex = context.chapter.chapterIndex;
    this.published.renderedPageStartScalar = page.startScalar;
    this.ctx.shared.chapterWindow.setCurrent(context.chapter);
    this.imageResources.indexChapter(context.chapter);
    this.syncPublishedState();
    this.publishPageRenderState(page, context.chapter, selectionToken);
  }

  private evictStaleChapterVersion(sourceId: string, bookId: string, chapterIndex: number, nextContentVersion: string): void {
    if (this.published.renderedChapterIndex === chapterIndex &&
      this.published.currentContentVersion.length > 0 &&
      this.published.currentContentVersion !== nextContentVersion) {
      this.invalidateChapterIndex(sourceId, bookId, chapterIndex);
    }
  }

  // ---- Page publishing ----

  publishPageRenderState(
    page: PhysicalReadingPage,
    chapter: ReadingSessionChapter,
    selectionToken: number,
  ): void {
    if (!this.ctx.renderState.pageTurn.pageTurnSettlementActive && this.ctx.renderState.noAnimationPageTurn(this.ctx.route.reduceMotion()) &&
      !this.ctx.renderState.continuousActive() && this.published.renderedBookId === chapter.bookId &&
      (this.published.renderedChapterIndex !== chapter.chapterIndex || this.published.renderedPageStartScalar !== page.startScalar)) {
      this.ctx.renderState.pageTurn.promotePageTurnSlot();
    }
    this.evictStaleChapterVersion(chapter.sourceId, chapter.bookId, chapter.chapterIndex, chapter.contentVersion);
    this.published.currentPage = page;
    this.published.currentChapter = chapter;
    this.published.publishedSelectionToken = selectionToken;
    if (!this.ctx.renderState.continuousActive()) {
      this.published.continuousProjection.clear();
    }
    this.recordIndexedLayoutSignature();
    const chapterIndex = chapter.chapterIndex;
    const retainedIndexes: number[] = [];
    if (chapterIndex > 0) retainedIndexes.push(chapterIndex - 1);
    retainedIndexes.push(chapterIndex);
    retainedIndexes.push(chapterIndex + 1);
    if (chapter.sourceId.length > 0 && chapter.bookId.length > 0) {
      this.physicalPagination.index.retainChapterWindow(chapter.sourceId, chapter.bookId, retainedIndexes);
    }
    this.syncPublishedState();
    this.published.renderedBookId = this.ctx.route.bookId();
    this.published.renderedChapterIndex = chapter.chapterIndex;
    this.published.renderedPageStartScalar = page.startScalar;
    this.ctx.renderState.pageTurn.visibleFragments = page.fragments;
    this.ctx.renderState.chrome.chapterTitle = chapter.chapterTitle;
    this.ctx.renderState.chrome.showChapterTitle = this.published.chapterStartsAt(page.startScalar);
    this.ctx.renderState.pageTurn.pageTurnRenderRevision += 1;
    this.retainNativeParagraphResources();
    this.resolvePageImagePixels(chapter, page.fragments);
    this.effects.onPagePublished(chapter, page, this.published.currentLayoutMap);
  }

  publishPreparedDestination(prepared: PreparedReaderPageTurn): void {
    this.activePreparationGeneration += 1;
    this.restoreMaterializedChapterContext(prepared.context, prepared.page, this.ctx.route.chapterSelectionToken());
    this.ctx.renderState.pageTurn.pageTurnReadinessRevision += 1;
    this.effects.onPreparedDestination();
    this.releaseUnretainedReadingImages();
  }

  // ---- Forward & anchor measurement ----

  measureAndPublishFirstPage(
    chapter: ReadingSessionChapter,
    offset: number,
    progress: number,
    selectionToken: number,
    lifecycleToken: number,
    playbackCurrent?: () => boolean,
    canonicalize: boolean = true,
    reverseCommit?: PendingReverseCommit,
  ): void {
    if (playbackCurrent?.() === false) return;
    this.cancelMeasurementRequests();
    this.pendingReverseCommit = reverseCommit;
    this.activePlaybackCurrent = playbackCurrent;
    this.activeMeasurementGeneration += 1;
    this.activePreparationGeneration += 1;
    this.work.activeChapter = chapter;
    this.activeLayoutMap = readingChapterLayoutMap(chapter);
    this.activeRanges = this.buildParagraphRanges(chapter);
    this.activeOffset = Math.max(0, offset);
    this.activeRequestScalar = this.activeOffset;
    this.activeCanonicalize = canonicalize;
    this.activeCanonicalAnchor = -1;
    this.activeCanonicalFrameScalars = 0;
    this.work.progress = progress;
    this.work.requestedAnchor = canonicalize ? this.activeOffset : this.nextMeasurableScalar(this.activeOffset);
    this.activeEnumeratePredecessor = false;
    this.activeKnownEnd = undefined;
    this.activeSelectionToken = selectionToken;
    this.activeLifecycleToken = lifecycleToken;
    this.imageResources.indexChapter(chapter);
    this.markOrdinaryPageMeasurement(chapter.chapterIndex, selectionToken, lifecycleToken);
    this.syncPublishedState();
    this.beginMeasurement(lifecycleToken);
  }

  captureEntryMeasurementRestart(): (() => void) | undefined {
    if (this.work.pendingAdjacentJob !== undefined || this.work.previousChapterMeasurement !== undefined) return undefined;
    if (this.activePlaybackCurrent?.() === false) return undefined;
    const selection = this.ctx.route.chapterSelectionToken();
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const chapter = this.work.activeChapter ??
      (this.published.selectionPublished(selection) ? undefined : this.published.currentChapter);
    if (chapter === undefined || !this.isOrdinaryPageMeasurement(chapter, selection, lifecycle)) return undefined;
    const offset = this.work.requestedAnchor;
    const progress = this.work.progress;
    const playback = this.activePlaybackCurrent;
    return (): void => this.measureAndPublishFirstPage(chapter, offset, progress, selection, lifecycle, playback);
  }

  measureNextSlice(chapter: ReadingSessionChapter, offset: number, playbackCurrent?: () => boolean): void {
    const selectionToken = this.ctx.route.chapterSelectionToken();
    const lifecycleToken = this.ctx.renderState.published.lifecycleGeneration;
    this.measureAndPublishFirstPage(chapter, offset, 0, selectionToken, lifecycleToken, playbackCurrent, false);
  }

  retireStalePlaybackMeasurement(): boolean {
    if (this.activePlaybackCurrent?.() !== false) return false;
    this.invalidateMeasurements();
    const chapter = this.published.currentChapter;
    if (chapter !== undefined) this.imageResources.indexChapter(chapter);
    return true;
  }

  private retireSupersededMeasurement(): ((error: Error) => void) | undefined {
    const supersededOnError = this.work.pendingAdjacentJob?.onError;
    if (this.work.busy || this.previousChapterLayoutPreparation !== undefined) this.cancelMeasurementRequests();
    return supersededOnError;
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
    const supersededOnError = this.retireSupersededMeasurement();
    this.work.pendingAdjacentJob = {
      target,
      direction,
      preparation,
      selectionToken,
      lifecycleToken,
      onReady,
      onError,
    };
    const job = this.work.pendingAdjacentJob;
    if (supersededOnError !== undefined) {
      supersededOnError(new Error('PAGINATION_ADJACENT_SUPERSEDED'));
      if (this.work.pendingAdjacentJob !== job) return;
    }
    this.effects.loadAdjacent(
      target.chapterIndex,
      selectionToken,
      lifecycleToken,
      (chapter: ReadingSessionChapter): void => {
        if (this.work.pendingAdjacentJob !== job) return;
        this.runAdjacentMeasurement(chapter, target, direction, preparation, selectionToken, lifecycleToken);
      },
      (error: Error): void => {
        if (this.work.pendingAdjacentJob !== job) return;
        this.work.pendingAdjacentJob = undefined;
        this.retireActiveMeasurementState();
        this.work.activeChapter = undefined;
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
    this.work.activeChapter = chapter;
    this.activeLayoutMap = readingChapterLayoutMap(chapter);
    this.activeRanges = this.buildParagraphRanges(chapter);
    this.activeOffset = Math.max(0, target.chapterOffset);
    this.activeRequestScalar = this.activeOffset;
    this.activeCanonicalize = false;
    this.activeCanonicalAnchor = -1;
    this.activeEnumeratePredecessor = false;
    this.activeKnownEnd = undefined;
    this.activeSelectionToken = selectionToken;
    this.activeLifecycleToken = lifecycleToken;
    this.imageResources.indexChapter(chapter);
    if (this.work.pendingAdjacentJob?.preparation !== preparation) return;
    this.beginMeasurement(lifecycleToken);
  }

  discoverPreviousChapterLastPage(
    previousChapterIndex: number,
    originChapterIndex: number,
    originChapterOffset: number,
    prepareOnly: boolean,
    origin?: ReaderMaterializedChapterContext,
    targetOffset?: number,
  ): void {
    const supersededOnError = this.retireSupersededMeasurement();
    const generation = this.activePreparationGeneration;
    const pending = new PreviousChapterMeasurement(
      originChapterIndex,
      originChapterOffset,
      previousChapterIndex,
      prepareOnly,
      origin,
      generation,
      targetOffset,
    );
    this.work.previousChapterMeasurement = pending;
    if (supersededOnError !== undefined) {
      supersededOnError(new Error('PAGINATION_ADJACENT_SUPERSEDED'));
      if (this.work.previousChapterMeasurement !== pending) return;
    }
    if (origin !== undefined && previousChapterIndex === origin.chapter.chapterIndex) {
      this.startPreviousChapterMeasurement(origin.chapter);
      return;
    }
    const selectionToken = this.ctx.route.chapterSelectionToken();
    const lifecycleToken = this.ctx.renderState.published.lifecycleGeneration;
    this.effects.loadAdjacent(
      previousChapterIndex,
      selectionToken,
      lifecycleToken,
      (chapter: ReadingSessionChapter): void => {
        if (this.work.previousChapterMeasurement !== pending) return;
        this.startPreviousChapterMeasurement(chapter);
      },
      (error: Error): void => {
        if (this.work.previousChapterMeasurement === pending) this.recoverPreviousChapterMeasurement(error, lifecycleToken);
      },
    );
  }

  private startPreviousChapterMeasurement(chapter: ReadingSessionChapter): void {
    const pending = this.work.previousChapterMeasurement;
    if (pending === undefined) return;
    const selectionToken = this.ctx.route.chapterSelectionToken();
    const lifecycleToken = this.ctx.renderState.published.lifecycleGeneration;
    const key = this.chapterKey(chapter.chapterIndex, chapter.contentVersion);
    const canonicalOffset = pending.targetOffset ?? (pending.targetChapterIndex !== pending.originalChapterIndex ?
      this.physicalPagination.index.findLastPage(key)?.startScalar : undefined);
    if (canonicalOffset !== undefined) {
      if (pending.prepareOnly) {
        const origin = pending.origin ?? this.published.materializedContext() as ReaderMaterializedChapterContext;
        const preparation = new ReaderPageTurnPreparation(
          'previous',
          origin,
          pending.originalChapterIndex,
          pending.originalChapterOffset,
          pending.pageTurnGeneration,
        );
        const target = new ReaderPageTurnTarget(chapter.chapterIndex, canonicalOffset);
        this.work.previousChapterMeasurement = undefined;
        this.work.pendingAdjacentJob = {
          target,
          direction: 'previous',
          preparation,
          selectionToken,
          lifecycleToken,
          onReady: (prepared: PreparedReaderPageTurn): void => {
            this.effects.onReversePrepared(
              prepared.page,
              prepared.context,
              prepared.key,
              prepared.originChapterIndex,
              prepared.originPageStartScalar,
              prepared.generation,
              selectionToken,
              lifecycleToken,
            );
          },
          onError: (error: Error): void => {
            this.recoverPreviousChapterMeasurement(error, lifecycleToken);
          },
        };
        this.runAdjacentMeasurement(chapter, target, 'previous', preparation, selectionToken, lifecycleToken);
        return;
      }
      const map = readingChapterLayoutMap(chapter);
      const progress = Math.max(0, Math.min(1, canonicalOffset / Math.max(1, map.scalarCount())));
      const chapterChanged = chapter.chapterIndex !== pending.originalChapterIndex;
      const reverseCommit: PendingReverseCommit = { chapterChanged };
      this.measureAndPublishFirstPage(chapter, canonicalOffset, progress, selectionToken, lifecycleToken, undefined, true,
        reverseCommit);
      return;
    }
    const map = readingChapterLayoutMap(chapter);
    const ranges = this.buildParagraphRanges(chapter);
    if (pending.targetChapterIndex !== pending.originalChapterIndex && ranges.length > 0 &&
      emptyReadingChapterEnd(chapter.content, map) === undefined) {
      const tailTarget = lastMeasurableParagraphScalar(chapter.content, map, ranges);
      const chapterKey = this.chapterKey(chapter.chapterIndex, chapter.contentVersion);
      const hasMatchingDraft = this.physicalPagination.draft !== undefined &&
        this.physicalPagination.draft.matches(chapterKey);
      const hasMatchingPrepareDraft = this.prepareOnlyDraft !== undefined &&
        this.prepareOnlyDraft.matches(chapterKey);
      if (!pending.prepareOnly && (tailTarget <= CANONICAL_RECOVERY_WINDOW_LIMIT || hasMatchingDraft)) {
        this.work.previousChapterMeasurement = undefined;
        const reverseCommit: PendingReverseCommit = { chapterChanged: true };
        this.measureAndPublishFirstPage(chapter, tailTarget, 1, selectionToken, lifecycleToken, undefined, true,
          reverseCommit);
        return;
      }
      if (pending.prepareOnly && (tailTarget <= CANONICAL_RECOVERY_WINDOW_LIMIT || hasMatchingPrepareDraft)) {
        const origin = pending.origin ?? this.published.materializedContext() as ReaderMaterializedChapterContext;
        const preparation = new ReaderPageTurnPreparation(
          'previous',
          origin,
          pending.originalChapterIndex,
          pending.originalChapterOffset,
          pending.pageTurnGeneration,
        );
        const target = new ReaderPageTurnTarget(chapter.chapterIndex, 0);
        this.work.previousChapterMeasurement = undefined;
        this.work.pendingAdjacentJob = {
          target,
          direction: 'previous',
          preparation,
          selectionToken,
          lifecycleToken,
          canonicalEndWalk: true,
          onReady: (prepared: PreparedReaderPageTurn): void => {
            this.effects.onReversePrepared(
              prepared.page,
              prepared.context,
              prepared.key,
              prepared.originChapterIndex,
              prepared.originPageStartScalar,
              prepared.generation,
              selectionToken,
              lifecycleToken,
            );
          },
          onError: (error: Error): void => {
            this.recoverPreviousChapterMeasurement(error, lifecycleToken);
          },
        };
        this.activeMeasurementGeneration += 1;
        this.work.activeChapter = chapter;
        this.activeLayoutMap = map;
        this.activeRanges = ranges;
        this.activeOffset = 0;
        this.activeRequestScalar = tailTarget;
        this.activeCanonicalize = true;
        this.activeCanonicalAnchor = -1;
        this.activeCanonicalFrameScalars = 0;
        this.activeEnumeratePredecessor = false;
        this.activeKnownEnd = undefined;
        this.activeSelectionToken = selectionToken;
        this.activeLifecycleToken = lifecycleToken;
        this.imageResources.indexChapter(chapter);
        if (this.work.pendingAdjacentJob?.preparation !== preparation) return;
        this.beginMeasurement(lifecycleToken);
        return;
      }
    }
    this.activeMeasurementGeneration += 1;
    this.work.activeChapter = chapter;
    this.activeLayoutMap = map;
    this.activeRanges = ranges;
    this.activeSelectionToken = selectionToken;
    this.activeLifecycleToken = lifecycleToken;
    this.activeOffset = 0;
    this.physicalPagination.resetPage();
    pending.endScalar = this.measurementCoordinator.reverseEnd(pending, this.activeLayoutMap, this.physicalPagination.draft,
      (): ReadingPaginationKey => this.chapterKey(chapter.chapterIndex, chapter.contentVersion));
    this.physicalPagination.endScalar = pending.endScalar;
    pending.nextRangeIndex = this.nativeMeasurement.previousRangeIndex(this.activeRanges, pending.endScalar);
    this.imageResources.indexChapter(chapter);
    this.beginReversePageMeasurement(lifecycleToken, selectionToken);
  }

  private releaseAbortedTrialResources(): void {
    const liveKeys = new Set<string>();
    const collect = (fragments: ReadingSurfacePageFragment[] | undefined): void => {
      if (fragments === undefined) return;
      for (const fragment of fragments) {
        if (fragment.nativeParagraph !== undefined) liveKeys.add(fragment.nativeParagraph.key);
        if (fragment.nativeTitle !== undefined) liveKeys.add(fragment.nativeTitle.key);
      }
    };
    collect(this.ctx.renderState.pageTurn.visibleFragments);
    collect(this.published.currentPage?.fragments);
    collect(this.published.retainedChapterFrame?.page.fragments);
    collect(this.published.retainedChapterFrame?.renderPage.fragments);
    for (const fragment of this.physicalPagination.fragments) {
      const paragraphKey = fragment.nativeParagraph?.key;
      if (paragraphKey !== undefined && !liveKeys.has(paragraphKey)) {
        this.nativeParagraphResources.release(paragraphKey);
      }
      const titleKey = fragment.nativeTitle?.key;
      if (titleKey !== undefined && !liveKeys.has(titleKey)) {
        this.nativeParagraphResources.release(titleKey);
      }
    }
    const pendingTitleKey = this.nativeMeasurement.title()?.key;
    if (pendingTitleKey !== undefined && !liveKeys.has(pendingTitleKey)) {
      this.nativeParagraphResources.release(pendingTitleKey);
    }
  }

  private clearTransferredPageBuffers(): void {
    this.physicalPagination.resetPage();
    this.nativeMeasurement.clear();
    this.nativeMeasurement.clearBatch();
    this.nativeMeasurement.resetTitle();
  }

  private retireActiveMeasurementState(): void {
    this.measurementCoordinator.clearDeferredRequest();
    this.releaseAbortedTrialResources();
    this.measurementRun.cancelDeadline();
    this.pendingImage = undefined;
    this.expandingChapter = undefined;
    this.activeCanonicalAnchor = -1;
    this.activeCanonicalize = false;
    this.activeCanonicalFrameScalars = 0;
    this.pendingReverseCommit = undefined;
    this.activeMeasurementGeneration += 1;
    this.continuationScheduleToken += 1;
    this.continuationStep = undefined;
    this.continuationScheduled = false;
    this.scheduledCaptureGeneration = -1;
    this.clearTransferredPageBuffers();
  }

  recoverPreviousChapterMeasurement(error: Error, lifecycleToken: number): void {
    if (!this.ctx.renderState.published.mounted ||
      lifecycleToken !== this.ctx.renderState.published.lifecycleGeneration) {
      return;
    }
    hilog.warn(0x5244, 'Reader', 'Reverse chapter measurement failed: %{private}s', errorMessageOf(error));
    const pendingAdjacent = this.work.pendingAdjacentJob;
    this.activePlaybackCurrent = undefined;
    this.work.pendingAdjacentJob = undefined;
    this.work.previousChapterMeasurement = undefined;
    this.previousChapterLayoutPreparation?.();
    this.previousChapterLayoutPreparation = undefined;
    this.retireActiveMeasurementState();
    this.work.activeChapter = undefined;
    pendingAdjacent?.onError(error);
    this.effects.onReverseMeasurementFailed();
  }

  // ---- Core measurement loop ----

  resumeDeferredMeasurement(): void {
    const lifecycle = this.activeLifecycleToken;
    this.measurementCoordinator.resumeDeferred(
      this.work.activeChapter !== undefined && !this.ctx.renderState.pageTurn.pageTurnSettlementActive &&
        this.isMeasurementCurrent(this.activeMeasurementGeneration, this.activeSelectionToken, lifecycle),
      (): void => this.invalidatePaginationDraft(),
      (): void => this.beginMeasurement(lifecycle),
    );
  }

  beginMeasurement(lifecycleToken: number): void {
    const startHost: ReadingMeasurementStartHost = {
      isActive: (): boolean =>
        this.isMeasurementCurrent(this.activeMeasurementGeneration, this.activeSelectionToken, lifecycleToken),
      hasViewport: (): boolean =>
        this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()) > 0 &&
        this.ctx.shared.pageGeometry.sessionViewportHeight(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()) > 0,
      isCompleting: (): boolean => this.ctx.renderState.pageTurn.pageTurnSettlementActive,
      defer: (): void => {
        this.measurementCoordinator.deferMeasurement();
      },
      captureContent: () => {
        const chapter = this.work.activeChapter;
        const map = this.activeLayoutMap;
        if (chapter === undefined || map === undefined) return undefined;
        return {
          prepare: (): void => {
            this.physicalPagination.resetPage();
            this.nativeMeasurement.resetTitle();
            this.nativeMeasurement.chapterRanges = this.activeRanges;
          },
          presentEmpty: (endScalar: number): void => {
            this.nativeMeasurement.resetTitle();
            this.appendEmptyChapter(chapter, endScalar);
            this.finalizeForwardMeasuredPage(this.activeMeasurementGeneration, this.activeSelectionToken, lifecycleToken, true);
          },
          hasPreviousPage: (): boolean => this.work.previousChapterMeasurement !== undefined,
          measurePrevious: (): void => {
            this.beginReversePageMeasurement(lifecycleToken, this.activeSelectionToken);
          },
          document: () => ({
            offset: this.activeOffset,
            content: chapter.content,
            map,
            ranges: this.activeRanges,
            requireChapterStart: this.requiresCanonicalChapterStart(chapter, map, this.activeOffset),
          }),
          expand: (direction: 'before' | 'after'): void => this.expandMeasurementParagraphWindow(direction),
          measureForward: (start: ReadingMeasurementStart): void => this.beginForwardMeasurement(start, lifecycleToken),
          isContinuous: (): boolean => this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode === 'continuous',
          presentContinuous: (start: ReadingMeasurementStart): void => {
            // First-page admission shares the durable scalar proof with scrolling.
            const anchor = new PhysicalReadingPage([], start.offset, start.offset, 0, 0);
            void this.completeFirstPage(anchor, chapter, map, this.activeMeasurementGeneration, this.activeSelectionToken, lifecycleToken);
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

  private beginForwardMeasurement(start: ReadingMeasurementStart, lifecycleToken: number): void {
    const chapter = this.work.activeChapter;
    if (chapter === undefined) return;
    const generation = this.activeMeasurementGeneration;
    const selectionToken = this.activeSelectionToken;
    const targetScalar = this.work.pendingAdjacentJob?.canonicalEndWalk === true ? this.activeRequestScalar : start.offset;
    this.activeOffset = this.canonicalForwardRequest(targetScalar, chapter);
    this.activeRequestScalar = this.activeOffset;
    this.nativeMeasurement.resetTitle();
    this.nativeMeasurement.startForward(this.activeRanges, this.activeOffset);
    if (!this.nativeMeasurement.prepareForward(chapter.content, this.activeRanges)) {
      this.failActiveMeasurement(new Error('PAGINATION_NO_MEASUREMENT_BATCH'));
      return;
    }
    this.measurementRun.beginForwardGates();
    this.measurementRun.beginNativeLayout();
    this.nativeMeasurement.beginBatch(
      (): boolean => this.measurementIncludesChapterTitle(),
      (): string => chapter.chapterTitle,
    );
    this.ctx.renderState.pageTurn.measurementEpoch += 1;
    this.measurementRun.armDeadline(
      (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken),
      (error: Error): void => this.failActiveMeasurement(error),
    );
    this.captureMeasurementAfterLayout();
  }

  private beginReversePageMeasurement(lifecycleToken: number, selectionToken: number): void {
    const chapter = this.work.activeChapter;
    const pending = this.work.previousChapterMeasurement;
    const map = this.activeLayoutMap;
    if (chapter === undefined || pending === undefined || map === undefined) return;
    const expansion = this.measurementCoordinator.reverseExpansion(map, pending.endScalar, pending.nextRangeIndex);
    if (expansion !== undefined) {
      this.expandMeasurementParagraphWindow(expansion);
      return;
    }
    const generation = this.activeMeasurementGeneration;
    this.nativeMeasurement.resetTitle();
    const emptyEnd = emptyReadingChapterEnd(chapter.content, map);
    if (emptyEnd !== undefined) {
      this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
        if (!this.isMeasurementCurrent(generation, selectionToken, lifecycleToken)) return;
        this.appendEmptyChapter(chapter, emptyEnd);
        this.completePreviousChapterPreparation(pending, generation, selectionToken, lifecycleToken);
      }));
      return;
    }
    const nextIdx = this.nativeMeasurement.preparePrevious(chapter.content, this.activeRanges, pending.nextRangeIndex);
    if (nextIdx === undefined) {
      this.recoverPreviousChapterMeasurement(new Error('PAGINATION_NO_REVERSE_PARAGRAPHS'), lifecycleToken);
      return;
    }
    pending.nextRangeIndex = nextIdx;
    this.measurementRun.beginNativeLayout();
    this.beginReverseNativeBatch(chapter);
    this.ctx.renderState.pageTurn.measurementEpoch += 1;
    this.measurementRun.armDeadline(
      (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken),
      (error: Error): void => this.recoverPreviousChapterMeasurement(error, lifecycleToken),
    );
    this.captureMeasurementAfterLayout();
  }

  private beginReverseNativeBatch(chapter: ReadingSessionChapter): void {
    this.nativeMeasurement.beginBatch((): boolean => this.measurementIncludesChapterTitle(), (): string => chapter.chapterTitle,
      (startScalar: number): boolean => this.imageResources.atScalar(startScalar) === undefined);
  }

  captureMeasurementAfterLayout(): void {
    if (this.captureInProgress) {
      this.captureRerunNeeded = true;
      return;
    }
    let lastGeneration = -1;
    let lastIsCurrent = (): boolean => false;
    for (;;) {
      if (this.work.activeChapter === undefined || this.expandingChapter !== undefined ||
        this.pendingImage !== undefined || this.continuationStep !== undefined || !this.nativeMeasurement.hasBatch) return;
      const generation = this.activeMeasurementGeneration;
      const selectionToken = this.activeSelectionToken;
      const lifecycleToken = this.activeLifecycleToken;
      const layoutHost: ReadingMeasurementLayoutHost = {
        isCurrent: (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken),
        readUnicode: (): ReaderUnicodeMeasurement => this.nativeMeasurement.readUnicode(),
        captureTitle: (): boolean => this.nativeMeasurement.captureTitle(
          this.measurementIncludesChapterTitle(),
          (): string => this.work.activeChapter?.chapterTitle ?? '',
          (error: Error): void => this.failActiveMeasurement(error),
        ),
        hasBatch: (): boolean => this.nativeMeasurement.hasBatch,
        consumeBatch: (): void => this.consumeMeasuredBatch(generation, selectionToken, lifecycleToken),
        trace: (message: string): void => {
          hilog.debug(0x5244, 'Reader', '%{public}s', message);
        },
        fail: (error: Error): void => this.failActiveMeasurement(error),
      };
      let shouldRerun = false;
      this.captureInProgress = true;
      this.captureRerunNeeded = false;
      try {
        this.measurementCoordinator.captureLayout(layoutHost);
      } catch (error) {
        if (layoutHost.isCurrent()) this.failActiveMeasurement(error as Error);
      } finally {
        this.captureInProgress = false;
        if (this.captureRerunNeeded) {
          this.captureRerunNeeded = false;
          shouldRerun = this.work.activeChapter !== undefined && this.expandingChapter === undefined &&
            this.pendingImage === undefined && this.continuationStep === undefined && this.nativeMeasurement.hasBatch;
        }
      }
      lastGeneration = generation;
      lastIsCurrent = layoutHost.isCurrent;
      if (shouldRerun) {
        continue;
      }
      break;
    }
    if (this.continuationStep !== undefined) {
      if (!this.continuationRunning && !this.continuationScheduled) {
        this.drainContinuation();
      }
      return;
    }
    if (!lastIsCurrent() || this.work.activeChapter === undefined || this.expandingChapter !== undefined ||
      this.pendingImage !== undefined || !this.nativeMeasurement.hasBatch || this.scheduledCaptureGeneration === lastGeneration) return;
    this.scheduledCaptureGeneration = lastGeneration;
    this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (this.scheduledCaptureGeneration === lastGeneration) this.scheduledCaptureGeneration = -1;
      if (lastIsCurrent()) this.captureMeasurementAfterLayout();
    }));
  }

  private consumeMeasuredBatch(generation: number, selectionToken: number, lifecycleToken: number): void {
    if (!this.isMeasurementCurrent(generation, selectionToken, lifecycleToken)) return;
    if (this.work.previousChapterMeasurement !== undefined) {
      this.consumeReversePageParagraph(generation, selectionToken, lifecycleToken);
      return;
    }
    const chapter = this.work.activeChapter;
    if (chapter === undefined) return;
    const result = this.nativeMeasurement.advanceBatch(
      this.physicalPagination,
      (): number | undefined => this.activeKnownEnd,
      (paragraph: MeasurementParagraph, index: number, end: number | undefined): ReaderMeasuredParagraphResult => {
        const bodyImage = this.imageResources.atScalar(paragraph.chapterStartScalar);
        if (bodyImage !== undefined) {
          return this.consumeMeasuredImage(chapter, bodyImage);
        }
        return this.nativeMeasurement.packForward(paragraph, index, this.physicalPagination, {
          knownEnd: end,
          chapterIndex: chapter.chapterIndex,
          bodyCapacity: (): number => this.pendingPageBodyCapacity(),
          enumeratePredecessor: this.activeEnumeratePredecessor,
          continuous: this.ctx.renderState.continuousActive(),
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
          this.captureMeasurementAfterLayout();
        },
      );
    }
  }

  private measureImageGeometry(bodyImage: ReadingSessionImage): ReaderMeasuredImageGeometry {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const appearance = this.ctx.renderState.chrome.appearanceSnapshot;
    return {
      capacity: (startScalar: number): number => this.pendingPageBodyCapacity(
        this.work.previousChapterMeasurement === undefined ? this.activeOffset : startScalar,
      ),
      lineHeight: (): number => this.measurementLineHeight(),
      paragraphSpacing: (): number => appearance.paragraphSpacing,
      scaledHeight: (capacity: number): number => {
        if (bodyImage.intrinsicWidth <= 0 || bodyImage.intrinsicHeight <= 0) {
          return this.measurementLineHeight();
        }
        const fitted = layout.bodyWidth() * ((bodyImage.imageWidthBasisPoints ?? 10000) / 10000) *
          bodyImage.intrinsicHeight / bodyImage.intrinsicWidth;
        return Math.max(1, Math.min(capacity, fitted));
      },
    };
  }

  private measuredImageFragment(chapter: ReadingSessionChapter, bodyImage: ReadingSessionImage,
    height: number): ReadingSurfacePageFragment {
    const fragment = new ReadingSurfacePageFragment(
      `chapter-${chapter.chapterIndex}:image:${bodyImage.startScalar}`,
      '\uFFFC',
      true,
      bodyImage.startScalar,
      bodyImage.endScalar,
      bodyImage.pixelMap,
      height,
      bodyImage.fileUri,
      height,
      bodyImage.imageWidthBasisPoints,
    );
    if (bodyImage.state === 'failed') fragment.unavailable = 'image';
    return fragment;
  }

  private appendEmptyChapter(chapter: ReadingSessionChapter, endScalar: number): void {
    const height = this.measurementLineHeight();
    const fragment = new ReadingSurfacePageFragment(`chapter-${chapter.chapterIndex}:empty`, '', true, 0, endScalar,
      undefined, 0, undefined, height);
    fragment.unavailable = 'chapter';
    this.physicalPagination.appendFragment(fragment, 0, endScalar, height, true, 0);
  }

  private measurementLineHeight(): number {
    const appearance = this.ctx.renderState.chrome.appearanceSnapshot;
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const fontScale = layout.systemFontScale > 0 ? layout.systemFontScale : 1;
    return appearance.fontSize * appearance.lineHeightMultiplier * fontScale;
  }

  private consumeMeasuredImage(chapter: ReadingSessionChapter, bodyImage: ReadingSessionImage,
    reverseEnd?: number): ReaderMeasuredParagraphResult {
    const geometry = this.measureImageGeometry(bodyImage);
    const reverse = reverseEnd !== undefined;
    const plan = reverseEnd !== undefined ? this.physicalPagination.planReverseMeasuredImage(bodyImage, reverseEnd, geometry) :
      this.physicalPagination.planForwardMeasuredImage(bodyImage, geometry);
    if (plan.result === 'waiting') {
      this.resolvePendingReadingImage(bodyImage, this.activeMeasurementGeneration, this.activeSelectionToken, this.activeLifecycleToken);
      return 'waiting';
    }
    if (plan.result === 'page-ready') return 'page-ready';
    if (plan.result === 'admitted') {
      const fragment = this.measuredImageFragment(chapter, bodyImage, plan.height);
      if (reverse) {
        this.physicalPagination.prependFragments([fragment], bodyImage.startScalar, plan.height, geometry.paragraphSpacing());
      } else {
        this.physicalPagination.appendFragment(
          fragment, bodyImage.startScalar, bodyImage.endScalar, plan.height, true, geometry.paragraphSpacing(),
        );
      }
    }
    return 'continue';
  }

  private consumeReversePageParagraph(generation: number, selectionToken: number, lifecycleToken: number): void {
    const chapter = this.work.activeChapter;
    const pending = this.work.previousChapterMeasurement;
    if (chapter === undefined || pending === undefined) return;
    const result = this.nativeMeasurement.advanceBatch(this.physicalPagination, (): undefined => undefined,
      (paragraph: MeasurementParagraph): ReaderMeasuredParagraphResult => {
        const bodyImage = this.imageResources.atScalar(paragraph.chapterStartScalar);
        return bodyImage !== undefined ? this.consumeMeasuredImage(chapter, bodyImage, pending.endScalar) :
          this.nativeMeasurement.packReverse(paragraph, this.physicalPagination, {
            chapterIndex: chapter.chapterIndex,
            endScalar: pending.endScalar,
            capacityAt: (startScalar: number): number => this.pendingPageBodyCapacity(startScalar),
          });
      }, (): boolean => {
        const next = this.nativeMeasurement.preparePrevious(chapter.content, this.activeRanges, pending.nextRangeIndex);
        if (next === undefined) return false;
        pending.nextRangeIndex = next;
        return true;
      });
    if (result === 'waiting') return;
    if (result === 'page-ready') {
      if (!this.nativeMeasurement.hasBatch && (this.activeLayoutMap?.residentStart() ?? 0) > 0) {
        this.expandMeasurementParagraphWindow('before');
        return;
      }
      this.measurementRun.cancelDeadline();
      this.completePreviousChapterPreparation(pending, generation, selectionToken, lifecycleToken);
      return;
    }
    this.scheduleContinuationStep(
      (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken),
      (): void => {
        this.beginReverseNativeBatch(chapter);
        this.ctx.renderState.pageTurn.measurementEpoch += 1;
        this.captureMeasurementAfterLayout();
      },
    );
  }

  private completePreviousChapterPreparation(
    pending: PreviousChapterMeasurement,
    generation: number,
    selectionToken: number,
    lifecycleToken: number,
  ): void {
    const chapter = this.work.activeChapter;
    const map = this.activeLayoutMap;
    if (chapter === undefined || map === undefined) return;
    if (this.physicalPagination.fragments.length === 0) {
      this.recoverPreviousChapterMeasurement(new Error('PAGINATION_NO_REVERSE_PAGE'), lifecycleToken);
      return;
    }
    this.measurementRun.cancelDeadline();
    const page = this.buildPhysicalPageFromOwner();
    const contentVersion = chapter.contentVersion;
    const key = this.chapterKey(chapter.chapterIndex, contentVersion);
    const sameAsPublishedChapter = this.published.currentChapter?.chapterIndex === chapter.chapterIndex &&
      this.published.currentContentVersion === contentVersion;
    const admission: ReaderPhysicalPageAdmissionResult = page.endScalar <= page.startScalar ?
      { draft: undefined, completed: true } :
      this.physicalPagination.observe(page, {
        key,
        requestedAnchor: page.startScalar,
        chapterStartRequest: undefined,
        draft: sameAsPublishedChapter ? this.physicalPagination.draft : undefined,
        previousChapterMeasurement: true,
        lastVisibleScalar: lastVisibleReadingScalar(chapter.content, map),
        contentScalarLength: map.scalarCount(),
        partialDocument: !map.isComplete(),
      });
    if (sameAsPublishedChapter || !pending.prepareOnly) {
      this.physicalPagination.draft = admission.draft;
    }
    const context = new ReaderMaterializedChapterContext(
      chapter,
      map,
      contentVersion,
      this.copyParagraphRanges(this.activeRanges),
      admission.draft,
      page.startScalar,
      0,
      page.startScalar,
    );
    this.work.previousChapterMeasurement = undefined;
    this.work.activeChapter = undefined;
    if (page.fragments[0]?.nativeTitle === undefined) {
      const unusedTitleKey = this.nativeMeasurement.title()?.key;
      if (unusedTitleKey !== undefined) this.nativeParagraphResources.release(unusedTitleKey);
    }
    this.clearTransferredPageBuffers();
    if (pending.prepareOnly) {
      this.effects.onReversePrepared(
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
    this.effects.commitVisibleProgress(chapter, page.startScalar);
    this.effects.onReverseCommitted(chapter.chapterIndex !== pending.originalChapterIndex);
  }

  private finalizeForwardMeasuredPage(generation: number, selectionToken: number, lifecycleToken: number,
    emptyChapter: boolean = false): void {
    const chapter = this.work.activeChapter;
    const map = this.activeLayoutMap;
    if (chapter === undefined || map === undefined) return;
    const end = this.physicalPagination.admitMeasuredPageEnd({
      residentRange: (): ReadingDocumentRange | undefined => chapter.documentRange,
      isReverse: (): boolean => false,
      knownEnd: (): number | undefined => this.activeKnownEnd,
      gapText: (start: number, finish: number): string => map.sliceByScalar(start, finish),
      lastMeasurable: (): number => lastMeasurableParagraphScalar(chapter.content, map, this.activeRanges),
    });
    if (end === 'empty') {
      this.failActiveMeasurement(new Error('PAGINATION_NO_PHYSICAL_PAGE'));
      return;
    }
    if (end === 'expand-after') {
      this.expandMeasurementParagraphWindow('after');
      return;
    }
    const page = this.buildPhysicalPageFromOwner();
    const contentVersion = chapter.contentVersion;
    const key = this.chapterKey(chapter.chapterIndex, contentVersion);
    const pendingJob = this.work.pendingAdjacentJob;
    const isPendingAdjacent = pendingJob !== undefined && pendingJob.target.chapterIndex === chapter.chapterIndex;
    const canonicalAdjacentWalk = isPendingAdjacent && pendingJob.canonicalEndWalk === true;
    const sameAsPublishedChapter = this.published.currentChapter?.chapterIndex === chapter.chapterIndex &&
      this.published.currentContentVersion === contentVersion;
    const admission: ReaderPhysicalPageAdmissionResult = emptyChapter ? { draft: undefined, completed: true } :
      this.physicalPagination.observe(page, {
      key,
      requestedAnchor: this.activeRequestScalar,
      chapterStartRequest: this.chapterStartRequest(),
      draft: canonicalAdjacentWalk ? this.prepareOnlyDraft :
        (!isPendingAdjacent || sameAsPublishedChapter) ? this.physicalPagination.draft : undefined,
      previousChapterMeasurement: false,
      lastVisibleScalar: lastVisibleReadingScalar(chapter.content, map),
      contentScalarLength: map.scalarCount(),
      partialDocument: !map.isComplete(),
    });
    if (isPendingAdjacent) {
      if (canonicalAdjacentWalk) {
        this.prepareOnlyDraft = this.physicalPagination.index.has(key) ? undefined : admission.draft;
      } else if (sameAsPublishedChapter) {
        this.physicalPagination.draft = this.physicalPagination.index.has(key) ? undefined : admission.draft;
        this.syncPublishedState();
      }
      if (canonicalAdjacentWalk && this.continueCanonicalWalk(page, chapter, map, generation, selectionToken, lifecycleToken)) {
        return;
      }
      if (canonicalAdjacentWalk) {
        this.prepareOnlyDraft = undefined;
      }
      this.work.pendingAdjacentJob = undefined;
      this.work.activeChapter = undefined;
      const context = new ReaderMaterializedChapterContext(
        chapter,
        map,
        contentVersion,
        this.copyParagraphRanges(this.activeRanges),
        admission.draft,
        page.startScalar,
        0,
        this.activeRequestScalar,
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
      this.clearTransferredPageBuffers();
      pendingJob.onReady(prepared);
      return;
    }
    this.physicalPagination.draft = this.physicalPagination.index.has(key) ? undefined : admission.draft;
    if (this.continueCanonicalWalk(page, chapter, map, generation, selectionToken, lifecycleToken)) {
      return;
    }
    this.clearTransferredPageBuffers();
    void this.completeFirstPage(page, chapter, map, generation, selectionToken, lifecycleToken);
  }

  private nextMeasurableScalar(scalar: number): number {
    const map = this.activeLayoutMap;
    if (map !== undefined && scalar < map.residentStart()) {
      return scalar;
    }
    let low = 0;
    let high = this.activeRanges.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.activeRanges[mid].endScalar > scalar) high = mid;
      else low = mid + 1;
    }
    if (low < this.activeRanges.length) {
      return Math.max(scalar, this.activeRanges[low].startScalar);
    }
    if (map !== undefined && map.residentEnd() >= map.scalarCount()) {
      return map.scalarCount();
    }
    return scalar;
  }

  private requiresCanonicalChapterStart(
    chapter: ReadingSessionChapter,
    map: ReadingSurfaceLayoutMap,
    offset: number,
  ): boolean {
    if (!this.activeCanonicalize || this.activeCanonicalAnchor >= 0 ||
      this.work.pendingAdjacentJob !== undefined || this.work.previousChapterMeasurement !== undefined ||
      map.residentStart() <= 0 || offset > CANONICAL_RECOVERY_WINDOW_LIMIT) {
      return false;
    }
    const key = this.chapterKey(chapter.chapterIndex, chapter.contentVersion);
    const known = this.physicalPagination.index.findContainingPage(key, offset);
    return known === undefined || known.startScalar < map.residentStart();
  }

  private chapterStartRequest(): number | undefined {
    return this.activeLayoutMap?.residentStart() === 0 && this.activeRanges.length > 0 ?
      this.activeRanges[0].startScalar : undefined;
  }

  private canonicalForwardRequest(target: number, chapter: ReadingSessionChapter): number {
    const adjacentEndWalk = this.work.pendingAdjacentJob?.canonicalEndWalk === true;
    if (!this.activeCanonicalize || this.activeCanonicalAnchor >= 0 ||
      (!adjacentEndWalk && this.work.pendingAdjacentJob !== undefined) ||
      this.work.previousChapterMeasurement !== undefined) {
      return target;
    }
    const key = this.chapterKey(chapter.chapterIndex, chapter.contentVersion);
    const known = this.physicalPagination.index.findContainingPage(key, target);
    if (known !== undefined) {
      this.activeCanonicalAnchor = -1;
      return known.startScalar;
    }
    if (target > CANONICAL_RECOVERY_WINDOW_LIMIT &&
      (adjacentEndWalk ? this.prepareOnlyDraft === undefined : this.physicalPagination.draft === undefined)) {
      return target;
    }
    const chapterStart = this.chapterStartRequest();
    if (chapterStart === undefined) {
      return target;
    }
    const plan = this.physicalPagination.canonicalMeasuredPageRequest(
      key,
      (): number => chapterStart,
      target,
      (end: number): number => this.nextMeasurableScalar(end),
      adjacentEndWalk ? this.prepareOnlyDraft : this.physicalPagination.draft,
      adjacentEndWalk,
    );
    this.activeCanonicalAnchor = plan.unresolvedAnchor;
    return plan.offset;
  }

  private continueCanonicalWalk(
    page: PhysicalReadingPage,
    chapter: ReadingSessionChapter,
    map: ReadingSurfaceLayoutMap,
    generation: number,
    selectionToken: number,
    lifecycleToken: number,
  ): boolean {
    const anchor = this.activeCanonicalAnchor;
    const pageCoveredEnd = this.nextMeasurableScalar(page.endScalar);
    if (anchor < 0 || pageCoveredEnd > anchor ||
      page.endScalar > lastVisibleReadingScalar(chapter.content, map) ||
      page.endScalar <= this.activeOffset) {
      this.activeCanonicalAnchor = -1;
      return false;
    }
    for (const fragment of page.fragments) {
      const paragraphKey = fragment.nativeParagraph?.key;
      if (paragraphKey !== undefined) this.nativeParagraphResources.release(paragraphKey);
      const titleKey = fragment.nativeTitle?.key;
      if (titleKey !== undefined) this.nativeParagraphResources.release(titleKey);
    }
    const titleKey = this.nativeMeasurement.title()?.key;
    if (titleKey !== undefined) this.nativeParagraphResources.release(titleKey);
    this.clearTransferredPageBuffers();
    this.activeCanonicalFrameScalars += Math.max(0, page.endScalar - page.startScalar);
    const nextOffset = page.endScalar;
    this.activeOffset = nextOffset;
    this.activeRequestScalar = nextOffset;
    this.scheduleContinuationStep(
      (): boolean => this.isMeasurementCurrent(generation, selectionToken, lifecycleToken),
      (): void => {
        this.beginMeasurement(lifecycleToken);
      },
    );
    return true;
  }

  private buildPhysicalPageFromOwner(): PhysicalReadingPage {
    const appearance = this.ctx.renderState.chrome.appearanceSnapshot;
    const first = this.physicalPagination.fragments[0];
    if (first !== undefined && this.isMeasurementChapterFirstPage(this.physicalPagination.startScalar)) {
      first.nativeTitle = this.nativeMeasurement.title();
    }
    return new PhysicalReadingPage(
      this.physicalPagination.fragments.slice(),
      Math.max(0, this.physicalPagination.startScalar),
      Math.max(0, this.physicalPagination.endScalar),
      this.physicalPagination.height,
      this.pendingPageBodyCapacity(this.physicalPagination.startScalar),
      appearance,
    );
  }

  admitExpandedEntryWindow(previous: ReadingSessionChapter, expanded: ReadingSessionChapter,
    ranges: ParagraphRange[], map: ReadingSurfaceLayoutMap): boolean {
    const priorMap = this.published.currentLayoutMap;
    const currentPage = this.published.currentPage;
    if (!sameReadingImageChapter(this.published.currentChapter, previous) || !sameReadingImageChapter(expanded, previous) ||
      priorMap === undefined || map.residentStart() > priorMap.residentStart() || map.residentEnd() < priorMap.residentEnd() ||
      currentPage === undefined || this.published.renderedChapterIndex !== previous.chapterIndex ||
      this.published.renderedBookId !== previous.bookId || !this.ctx.renderState.published.mounted ||
      (this.ctx.route.sourceId() !== previous.sourceId || this.ctx.route.bookId() !== previous.bookId ||
        !this.ctx.route.isReaderIdentityCurrent())) return false;
    this.published.currentChapter = expanded;
    this.published.currentLayoutMap = map;
    this.published.currentParagraphRanges = this.copyParagraphRanges(ranges);
    this.syncPublishedState();
    this.ctx.shared.chapterWindow.setCurrent(expanded);
    if (this.work.activeChapter === undefined) this.imageResources.indexChapter(expanded);
    const key = this.chapterKey(expanded.chapterIndex, expanded.contentVersion);
    if (priorMap.residentStart() > 0 && map.residentStart() === 0 &&
      !this.ctx.renderState.continuousActive() &&
      !this.physicalPagination.index.has(key) &&
      !this.ctx.renderState.pageTurn.pageTurnSettlementActive &&
      !this.work.busy) {
      const requested = this.published.activeRequestedAnchor;
      const anchor = requested >= currentPage.startScalar && requested < currentPage.endScalar
        ? requested : currentPage.startScalar;
      const progress = Math.max(0, Math.min(1, anchor / Math.max(1, map.scalarCount())));
      this.measureAndPublishFirstPage(
        expanded,
        anchor,
        progress,
        this.ctx.route.chapterSelectionToken(),
        this.ctx.renderState.published.lifecycleGeneration,
        undefined,
        true,
      );
    }
    return true;
  }

  private isMeasurementChapterFirstPage(startScalar: number): boolean {
    return readerPageOpensChapter(
      startScalar,
      this.activeLayoutMap?.residentStart(),
      this.activeRanges[0]?.startScalar,
    );
  }

  private measurementIncludesChapterTitle(): boolean {
    if ((this.work.activeChapter?.chapterTitle.length ?? 0) === 0 || this.activeRanges.length === 0) return false;
    const start = this.work.previousChapterMeasurement === undefined ? this.activeOffset : this.activeRanges[0].startScalar;
    return this.isMeasurementChapterFirstPage(start);
  }

  private pendingPageBodyCapacity(startScalar: number = this.activeOffset): number {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    return layout.bodyHeightAfterTitle(this.isMeasurementChapterFirstPage(startScalar) ? this.nativeMeasurement.titleHeight() : 0);
  }

  private isMeasurementCurrent(generation: number, selectionToken: number, lifecycleToken: number): boolean {
    return this.ctx.renderState.published.mounted && !this.ctx.renderState.published.exiting &&
      this.ctx.route.isReaderIdentityCurrent() && this.activePlaybackCurrent?.() !== false &&
      generation === this.activeMeasurementGeneration &&
      selectionToken === this.ctx.route.chapterSelectionToken() &&
      lifecycleToken === this.ctx.renderState.published.lifecycleGeneration;
  }

  private failActiveMeasurement(error: Error): void {
    const reverse = this.work.previousChapterMeasurement;
    if (reverse !== undefined) {
      this.recoverPreviousChapterMeasurement(error, this.activeLifecycleToken);
      return;
    }
    this.retireActiveMeasurementState();
    const pending = this.work.pendingAdjacentJob;
    if (pending !== undefined) {
      this.work.pendingAdjacentJob = undefined;
      this.work.activeChapter = undefined;
      pending.onError(error);
      return;
    }
    this.activePlaybackCurrent = undefined;
    this.work.activeChapter = undefined;
    this.effects.onMeasurementFailed(error);
  }

  private buildParagraphRanges(chapter: ReadingSessionChapter): ParagraphRange[] {
    const mode = readingParagraphBoundaryMode(chapter.sourceId, this.ctx.route.bookKind());
    const map = readingChapterLayoutMap(chapter);
    return collectReadingParagraphUtf16Ranges(chapter.content, mode)
      .map((range: ReadingParagraphUtf16Range, index: number): ParagraphRange => new ParagraphRange(
        `p-${chapter.chapterIndex}-${index}`, range.startUtf16, range.endUtf16,
        map.scalarForUtf16(range.startUtf16), map.scalarForUtf16(range.endUtf16)));
  }

  private copyParagraphRanges(ranges: ParagraphRange[]): ParagraphRange[] {
    return ranges.map((r: ParagraphRange): ParagraphRange =>
      new ParagraphRange(r.id, r.startUtf16, r.endUtf16, r.startScalar, r.endScalar));
  }

  private expandMeasurementParagraphWindow(direction: 'before' | 'after'): void {
    const chapter = this.work.activeChapter;
    const range = chapter?.documentRange;
    if (chapter === undefined || range === undefined || this.expandingChapter !== undefined) return;
    const generation = this.activeMeasurementGeneration;
    const selection = this.activeSelectionToken;
    const lifecycle = this.activeLifecycleToken;
    const pending = this.work.previousChapterMeasurement;
    const current = (): boolean => this.work.activeChapter === chapter && this.expandingChapter === chapter &&
      this.isMeasurementCurrent(generation, selection, lifecycle);
    const anchor = direction === 'before' ? range.startScalar : range.endScalar;
    this.expandingChapter = chapter;
    if (pending === undefined) {
      this.releaseAbortedTrialResources();
      this.clearTransferredPageBuffers();
    } else {
      this.nativeMeasurement.clear();
      this.nativeMeasurement.clearBatch();
    }
    this.measurementRun.cancelDeadline();
    void readMeasuredParagraphWindow(this.effects.session(), chapter, anchor, direction,
      readingParagraphBoundaryMode(chapter.sourceId, this.ctx.route.bookKind()), current,
      (expanded: ReadingSessionChapter, projection: ReadingChapterMeasurementProjection): void => {
        if (!current()) return;
        const grew = direction === 'before' ? projection.map.residentStart() < range.startScalar :
          projection.map.residentEnd() > range.endScalar;
        if (!grew) throw new Error('PAGINATION_PARAGRAPH_WINDOW_DID_NOT_ADVANCE');
        this.expandingChapter = undefined;
        this.work.activeChapter = expanded;
        this.activeLayoutMap = projection.map;
        this.activeRanges = projection.ranges;
        this.imageResources.indexChapter(expanded);
        if (pending !== undefined) {
          const boundary = this.physicalPagination.fragments.length > 0 ? this.physicalPagination.startScalar : pending.endScalar;
          pending.nextRangeIndex = this.nativeMeasurement.previousRangeIndex(projection.ranges, boundary);
          this.beginReversePageMeasurement(lifecycle, selection);
        } else {
          this.beginMeasurement(lifecycle);
        }
      }, async (error: Error): Promise<void> => {
        if (!current()) return;
        this.expandingChapter = undefined;
        this.failActiveMeasurement(error);
      });
  }

  // ---- Frame slice continuation (inline 6ms bounded slice) ----

  private scheduleContinuationStep(current: () => boolean, measure: () => void): void {
    this.continuationStep = { current, measure };
    if (!this.captureInProgress && !this.continuationRunning && !this.continuationScheduled) {
      this.drainContinuation();
    }
  }

  private drainContinuation(): void {
    const deadline = readerMotionNowMs() + MEASUREMENT_SLICE_MS;
    this.activeCanonicalFrameScalars = 0;
    this.continuationRunning = true;
    try {
      while (this.continuationStep !== undefined) {
        const step = this.continuationStep;
        this.continuationStep = undefined;
        if (step.current()) step.measure();
        if (this.activeCanonicalFrameScalars >= CANONICAL_PREFIX_FIRST_FRAME_LIMIT || readerMotionNowMs() >= deadline) {
          break;
        }
      }
    } finally {
      this.continuationRunning = false;
    }
    if (this.continuationStep !== undefined && this.ctx.renderState.published.mounted) {
      this.continuationScheduled = true;
      const token = this.continuationScheduleToken;
      this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
        if (token !== this.continuationScheduleToken) return;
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
      this.ctx.renderState.published.lifecycleGeneration,
    );
  }

  private isOrdinaryPageMeasurement(chapter: ReadingSessionChapter, selection: number, lifecycle: number): boolean {
    return chapter.chapterIndex === this.ordinaryChapterIndex &&
      selection === this.ordinarySelection &&
      lifecycle === this.ordinaryLifecycle;
  }

  private async completeFirstPage(
    page: PhysicalReadingPage,
    chapter: ReadingSessionChapter,
    map: ReadingSurfaceLayoutMap,
    generation: number,
    selection: number,
    lifecycle: number,
  ): Promise<void> {
    const reverseCommit = this.pendingReverseCommit;
    this.pendingReverseCommit = undefined;
    const isCurrent = (): boolean => this.isMeasurementCurrent(generation, selection, lifecycle);
    if (!isCurrent()) return;
    const playback = this.activePlaybackCurrent;
    const ranges = this.copyParagraphRanges(this.activeRanges);
    const manualFirstPage = playback === undefined;
    const materialize = (): void => {
      this.ctx.shared.chapterWindow?.setCurrent?.(chapter);
      this.work.activeChapter = undefined;
      this.activePlaybackCurrent = undefined;
      this.evictStaleChapterVersion(chapter.sourceId, chapter.bookId, chapter.chapterIndex, chapter.contentVersion);
      this.published.currentChapter = chapter;
      this.published.currentLayoutMap = map;
      this.published.currentContentVersion = chapter.contentVersion;
      this.published.currentParagraphRanges = ranges;
      this.syncPublishedState();
    };
    // Defer materializing currentChapter until presentation so durable writes
    // never leave published.currentChapter ahead of published.currentPage.
    if (playback !== undefined) {
      this.nativeMeasurement.clearBatch();
    }
    const first: ReaderMeasuredFirstPage = {
      page,
      chapter,
      progress: Math.max(0, Math.min(1, page.startScalar / Math.max(1, map.scalarCount()))),
      selectionToken: selection,
      lifecycleToken: lifecycle,
    };
    const liveLayoutSignature = (): string => this.ctx.shared.pageGeometry.sessionPaginationLayoutSignature(
      this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    await completeReaderFirstPage({
      isCurrent,
      liveLayoutSignature,
      remeasureFailedPage: (): void =>
        this.measureAndPublishFirstPage(chapter, page.startScalar, first.progress, selection, lifecycle, playback),
      diagnose: (error): void =>
        hilog.error(0x5244, 'Reader', 'First page admission failed: %{private}s', errorMessageOf(error)),
      fail: (error): void => {
        this.work.activeChapter = undefined;
        this.activePlaybackCurrent = undefined;
        this.effects.onMeasurementFailed(error);
      },
    }, (): ReaderFirstPagePlan => this.buildFirstPagePlan(first, manualFirstPage, materialize, reverseCommit));
  }

  private buildFirstPagePlan(first: ReaderMeasuredFirstPage, manualFirstPage: boolean, materialize: () => void,
    reverseCommit?: PendingReverseCommit): ReaderFirstPagePlan {
    const suppressUnverified = this.published.suppressInitialUnverifiedPersist &&
      first.chapter.chapterIndex === 0 && first.page.startScalar === 0;
    if (manualFirstPage && (this.canPresentOrdinaryPage(first.chapter) || suppressUnverified) &&
      this.ctx.shared.directoryOps.selection.ticket === undefined &&
      !this.effects.session().hasPendingSourceSwitch()) {
      return {
        kind: 'ordinary',
        present: async (): Promise<void> => {
          materialize();
          this.publishMeasuredFirstPage(first.page, first.chapter, first.selectionToken);
          this.ctx.shared.directoryOps.notifyReadingReady(
            first.chapter.chapterIndex,
            first.chapter.chapterTitle,
            first.page,
            first.selectionToken,
            first.lifecycleToken,
          );
          if (!this.published.suppressInitialUnverifiedPersist ||
            first.chapter.chapterIndex !== 0 || first.page.startScalar !== 0) {
            await this.persistOrdinaryFirstPage(first);
          }
          if (reverseCommit !== undefined) this.effects.onReverseCommitted(reverseCommit.chapterChanged);
        },
      };
    }
    const anchor = this.coreAnchor(first);
    const layout = this.coreLayout();
    const gateway = this.effects.session();
    return {
      kind: 'durable',
      persist: (isAdmitted: () => boolean) => persistReaderMeasuredProgress(
        () => gateway,
        this.ctx.route.bookId(),
        first.chapter.chapterTitle,
        anchor,
        layout,
        isAdmitted,
        manualFirstPage,
      ),
      matchesAnchor: (stored: LocalReadingProgress): boolean =>
        stored.chapterIndex === first.chapter.chapterIndex && stored.chapterOffset === first.page.startScalar,
      admitSavedProgress: (stored: LocalReadingProgress): void => {
        this.acknowledgeDirectoryJumpProof(first.selectionToken, anchor.directoryTargetProof, stored);
        this.effects.onProgressConfirmed(stored);
      },
      present: (stored: LocalReadingProgress): void => {
        materialize();
        this.acknowledgeDirectoryJumpProof(first.selectionToken, anchor.directoryTargetProof, stored);
        this.publishMeasuredFirstPage(first.page, first.chapter, first.selectionToken);
        this.effects.onProgressConfirmed(stored);
        this.ctx.shared.directoryOps.completeAfterCommit(stored, first.page, first.selectionToken, first.lifecycleToken);
        this.ctx.shared.directoryOps.notifyReadingReady(
          first.chapter.chapterIndex,
          first.chapter.chapterTitle,
          first.page,
          first.selectionToken,
          first.lifecycleToken,
        );
        if (reverseCommit !== undefined) this.effects.onReverseCommitted(reverseCommit.chapterChanged);
      },
    };
  }

  publishMeasuredFirstPage(page: PhysicalReadingPage, chapter: ReadingSessionChapter, selection: number): void {
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    this.published.materializedSelectionToken = selection;
    this.effects.onFirstPagePublishing(chapter.chapterIndex, lifecycle, selection);
    this.publishPageRenderState(page, chapter, selection);
    this.published.retainedChapterFrame = undefined;
    this.effects.onFirstPagePublished(chapter, page.startScalar, lifecycle, selection);
  }

  private acknowledgeDirectoryJumpProof(
    selectionToken: number,
    proof: ReaderDirectoryTargetProof | undefined,
    stored: LocalReadingProgress,
  ): void {
    if (proof !== undefined) {
      this.ctx.shared.directoryJumpProof.acknowledge(
        selectionToken,
        proof,
        stored.bookId,
        stored.chapterIndex,
      );
    }
  }

  private coreAnchor(first: ReaderMeasuredFirstPage): CoreReadingAnchor {
    const proof = this.ctx.shared.directoryJumpProof.forProgress(first.chapter, first.selectionToken) ??
      first.chapter.directoryTargetProof;
    return new CoreReadingAnchor(
      first.chapter.chapterIndex,
      first.page.startScalar,
      first.progress,
      first.chapter.bodyVersion,
      first.chapter.processingVersion,
      proof,
    );
  }

  private coreLayout(): CoreReadingLayout {
    return this.ctx.shared.pageGeometry.progressLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
  }

  private async persistOrdinaryFirstPage(first: ReaderMeasuredFirstPage): Promise<void> {
    const gateway = this.effects.session();
    const anchor = this.coreAnchor(first);
    const intent: ReaderProgressProducerIntent = {
      sourceId: this.ctx.route.sourceId(),
      bookId: this.ctx.route.bookId(),
      title: first.chapter.chapterTitle,
      anchor,
      layout: this.coreLayout(),
      gateway,
      isOwner: (): boolean =>
        this.ctx.renderState.published.mounted &&
        first.lifecycleToken === this.ctx.renderState.published.lifecycleGeneration,
      isCurrent: (): boolean =>
        this.ctx.renderState.published.mounted &&
        first.lifecycleToken === this.ctx.renderState.published.lifecycleGeneration &&
        first.selectionToken === this.ctx.route.chapterSelectionToken(),
      committed: (): ReadingCommit | undefined => this.ctx.shared.exitProgress.committed,
      publish: (stored: LocalReadingProgress): void => {
        this.acknowledgeDirectoryJumpProof(first.selectionToken, anchor.directoryTargetProof, stored);
        this.effects.onProgressConfirmed(stored);
      },
    };
    const op = this.ctx.shared.progressProducers.persistPresented(intent, INITIAL_ANCHOR_MISMATCH)
      .then((): void => {})
      .catch((error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Ordinary first-page persist failed: %{private}s', errorMessageOf(error));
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
    const chapter = this.ctx.shared.chapterWindow.get(chapterIndex) ?? this.published.currentChapter;
    if (chapter === undefined) return;
    this.measureAndPublishFirstPage(
      chapter,
      this.visiblePageStartScalar(),
      0,
      this.ctx.route.chapterSelectionToken(),
      this.ctx.renderState.published.lifecycleGeneration,
    );
  }

  // ---- Image residency & paragraph resource retention ----

  indexChapterImages(chapter: ReadingSessionChapter): void {
    this.imageResources.indexChapter(chapter);
  }

  resolvePendingReadingImage(
    image: ReadingSessionImage,
    generation: number,
    selectionToken: number,
    lifecycleToken: number,
  ): void {
    const chapter = this.work.activeChapter;
    if (chapter === undefined) return;
    if (this.pendingImage !== undefined) return;
    this.pendingImage = image;
    const isCurrent = (): boolean => this.work.activeChapter === chapter && this.pendingImage === image &&
      this.isMeasurementCurrent(generation, selectionToken, lifecycleToken);
    const gateway = this.effects.session();
    void this.imageResources.resolveMeasured(chapter, image, isCurrent,
      (owner: ReadingSessionChapter, requested: ReadingSessionImage, current: () => boolean): Promise<ReadingSessionImage> =>
        gateway.resolveReadingImage(owner, requested, current),
      (error: Error): void => hilog.warn(0x5244, 'Reader', 'Page image load failed: %{private}s', errorMessageOf(error)))
      .then((resolved: ReadingSessionImage | undefined): void => {
        if (!isCurrent()) return;
        this.pendingImage = undefined;
        if (resolved === undefined) {
          this.failActiveMeasurement(new Error('PAGINATION_IMAGE_RESOLUTION_SUPERSEDED'));
          return;
        }
        this.publishGeometryImagePixels(chapter, resolved);
        this.captureMeasurementAfterLayout();
      })
      .catch((error: Error): void => {
        if (isCurrent()) this.failActiveMeasurement(error);
      });
  }

  resolveContinuousImage(startScalar: number): void {
    const chapter = this.published.currentChapter;
    if (chapter === undefined) return;
    this.imageResources.resolveContinuous(chapter, startScalar, {
      captureCurrent: (owner: ReadingSessionChapter): (() => boolean) => this.visibleImageLease(owner),
      resolveGeometry: (owner: ReadingSessionChapter, image: ReadingSessionImage): void => this.decodeVisibleImage(owner, image),
      load: (owner: ReadingSessionChapter, image: ReadingSessionImage, current: () => boolean): Promise<ReadingSessionImage> =>
        this.effects.session().resolveReadingImage(owner, image, current),
      admit: (requested: ReadingSessionImage, resolved: ReadingSessionImage): void => {
        const owner = this.published.currentChapter;
        if (owner !== undefined && sameReadingImageChapter(owner, chapter) &&
          this.imageResources.replacePending(owner, this.work.activeChapter === undefined, requested, resolved)) {
          this.publishGeometryImagePixels(owner, resolved);
        }
      },
      fail: (error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Continuous image load failed: %{private}s', errorMessageOf(error));
      },
    });
  }

  resolvePageImagePixels(chapter: ReadingSessionChapter, fragments: ReadingSurfacePageFragment[]): void {
    for (const fragment of fragments) {
      if (fragment.text !== '\uFFFC' || fragment.imageSource !== undefined) continue;
      const image = chapter.images.find((candidate: ReadingSessionImage): boolean =>
        candidate.startScalar === fragment.startScalar && candidate.endScalar === fragment.endScalar);
      if (image?.pixelMap !== undefined) {
        fragment.imageSource = image.pixelMap;
      } else if (image !== undefined && image.state === 'pending') {
        this.decodeVisibleImage(chapter, image);
      }
    }
  }

  private visibleImageLease(chapter: ReadingSessionChapter): () => boolean {
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    return (): boolean => sameReadingImageChapter(this.published.currentChapter, chapter) &&
      this.ctx.renderState.published.mounted && this.ctx.route.isReaderIdentityCurrent() &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration;
  }

  private decodeVisibleImage(chapter: ReadingSessionChapter, requested: ReadingSessionImage): void {
    this.imageResources.resolveGeometry(chapter, requested, {
      captureCurrent: (): (() => boolean) => this.visibleImageLease(chapter),
      ownerCandidates: (_chapter: ReadingSessionChapter): (ReadingSessionChapter | undefined)[] => [this.published.currentChapter],
      load: (owner: ReadingSessionChapter, image: ReadingSessionImage, current: () => boolean): Promise<ReadingSessionImage> =>
        this.effects.session().resolveReadingImage(owner, image, current),
      ready: (): void => {
        this.imageResources.flushGeometry((_owner: ReadingSessionChapter): (ReadingSessionChapter | undefined)[] =>
          [this.published.currentChapter], (owner: ReadingSessionChapter, _matching: ReadingSessionChapter[],
            resolved: ReadingSessionImage): boolean => {
            this.publishGeometryImagePixels(owner, resolved);
            return true;
          });
      },
      fail: (error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Page image decode failed: %{private}s', errorMessageOf(error));
      },
    });
  }

  private publishGeometryImagePixels(chapter: ReadingSessionChapter, resolved: ReadingSessionImage): void {
    if (!sameReadingImageChapter(this.published.currentChapter, chapter)) return;
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.deferredImagePixels.push({
        chapter,
        image: resolved,
      });
      return;
    }
    this.effects.onImageResolved(resolved);
    let updated = false;
    if (this.published.currentPage !== undefined) {
      updated = this.replaceFragmentPixels(this.published.currentPage.fragments, resolved);
    }
    if (updated) {
      this.ctx.renderState.pageTurn.pageTurnRenderRevision += 1;
      this.effects.onPagePixelsUpdated();
    }
  }

  private replaceFragmentPixels(fragments: ReadingSurfacePageFragment[], resolved: ReadingSessionImage): boolean {
    let changed = false;
    for (const fragment of fragments) {
      if (fragment.text !== '\uFFFC' || fragment.startScalar !== resolved.startScalar ||
        fragment.endScalar !== resolved.endScalar) continue;
      const unavailable: 'image' | undefined = resolved.state === 'failed' ? 'image' : undefined;
      if (fragment.imageSource === resolved.pixelMap && fragment.fileUri === resolved.fileUri &&
        fragment.unavailable === unavailable) continue;
      fragment.imageSource = resolved.pixelMap;
      fragment.fileUri = resolved.fileUri;
      fragment.unavailable = unavailable;
      changed = true;
    }
    return changed;
  }

  flushDeferredReadingImagePixels(): void {
    if (this.deferredImagePixels.length === 0) return;
    const queued = this.deferredImagePixels.splice(0, this.deferredImagePixels.length);
    for (const item of queued) {
      if (sameReadingImageChapter(this.published.currentChapter, item.chapter)) {
        this.publishGeometryImagePixels(item.chapter, item.image);
      }
    }
  }

  releaseUnretainedReadingImages(): void {
    const retained = this.ctx.shared.chapterWindow.retainedImages();
    this.imageResources.prune((candidate: ReadingSessionImage): boolean =>
      retained.some((item: ReadingSessionImage): boolean =>
        item.fileUri === candidate.fileUri && item.pixelMap === candidate.pixelMap));
  }

  retainNativeParagraphResources(continuous?: ReaderContinuousRenderFrame): void {
    const recipes: ReaderNativeParagraphRecipe[] = [];
    for (const fragment of this.ctx.renderState.pageTurn.visibleFragments) {
      if (fragment.nativeParagraph !== undefined) recipes.push(fragment.nativeParagraph);
      if (fragment.nativeTitle !== undefined) recipes.push(fragment.nativeTitle);
    }
    if (continuous !== undefined) {
      if (continuous.titleRecipe !== undefined) recipes.push(continuous.titleRecipe);
      for (const fragment of continuous.fragments) {
        if (fragment.nativeParagraph !== undefined) recipes.push(fragment.nativeParagraph);
        if (fragment.nativeTitle !== undefined) recipes.push(fragment.nativeTitle);
      }
    }
    const keys = new Set<string>(recipes.map((recipe: ReaderNativeParagraphRecipe): string => recipe.key));
    this.nativeParagraphResources.retain(keys);
  }

  // ---- Invalidations & teardown ----

  interruptAdjacentMeasurement(): void {
    if (this.work.pendingAdjacentJob === undefined && this.work.previousChapterMeasurement === undefined &&
      this.previousChapterLayoutPreparation === undefined) return;
    this.cancelMeasurementRequests();
  }

  private cancelMeasurementRequests(): void {
    const wasCanonicalEndWalk = this.work.pendingAdjacentJob?.canonicalEndWalk === true;
    this.activePlaybackCurrent = undefined;
    this.work.pendingAdjacentJob = undefined;
    this.work.previousChapterMeasurement = undefined;
    this.previousChapterLayoutPreparation?.();
    this.previousChapterLayoutPreparation = undefined;
    this.retireActiveMeasurementState();
    this.work.activeChapter = undefined;
    if (wasCanonicalEndWalk) this.prepareOnlyDraft = undefined;
  }

  private prepareOnlyDraft: ReadingPaginationPrefix | undefined = undefined;
  private lastIndexedLayoutSignature: string = '';

  private currentLayoutSignatureIfValid(): string {
    const metrics = ReaderWindowCoordinator.metrics();
    if (metrics?.windowRect === undefined || metrics.windowRect.width <= 0 || metrics.windowRect.height <= 0) return '';
    return this.ctx.shared.pageGeometry.sessionPaginationLayoutSignature(
      this.ctx.renderState.chrome,
      this.ctx.route,
      metrics,
    );
  }

  private recordIndexedLayoutSignature(): void {
    const signature = this.currentLayoutSignatureIfValid();
    if (signature.length > 0) {
      this.lastIndexedLayoutSignature = signature;
    }
  }

  private invalidatePaginationDraft(): void {
    this.physicalPagination.draft = undefined;
    this.prepareOnlyDraft = undefined;
    this.syncPublishedState();
  }

  invalidateChapterIndex(sourceId: string, bookId: string, chapterIndex: number): void {
    if (sourceId.length > 0 && bookId.length > 0) {
      this.physicalPagination.index.invalidateChapter(sourceId, bookId, chapterIndex);
    }
  }

  invalidateMeasurements(): void {
    this.cancelMeasurementRequests();
    this.activePreparationGeneration += 1;
    const sourceId = this.ctx.route.sourceId();
    const bookId = this.ctx.route.bookId();
    const currentSignature = this.currentLayoutSignatureIfValid();
    if (this.lastIndexedLayoutSignature.length > 0 && currentSignature.length > 0 &&
      currentSignature !== this.lastIndexedLayoutSignature) {
      if (sourceId.length > 0 && bookId.length > 0) {
        this.physicalPagination.index.invalidateLayout(sourceId, bookId, this.lastIndexedLayoutSignature);
      }
      this.lastIndexedLayoutSignature = currentSignature;
    } else if (this.lastIndexedLayoutSignature.length === 0 && currentSignature.length > 0) {
      this.lastIndexedLayoutSignature = currentSignature;
    }
    this.invalidatePaginationDraft();
  }

  reset(): void {
    this.cancelMeasurementRequests();
    this.activePreparationGeneration += 1;
    this.invalidatePaginationDraft();
    const sourceId = this.ctx.route.sourceId();
    const bookId = this.ctx.route.bookId();
    if (sourceId.length > 0 && bookId.length > 0) {
      this.physicalPagination.index.invalidateBook(sourceId, bookId);
    }
    this.lastIndexedLayoutSignature = '';
    this.published.currentChapter = undefined;
    this.published.currentLayoutMap = undefined;
    this.published.currentContentVersion = '';
    this.published.currentParagraphRanges = [];
    this.published.currentPage = undefined;
    this.published.renderedBookId = '';
    this.published.renderedChapterIndex = -1;
    this.published.renderedPageStartScalar = 0;
    this.published.publishedSelectionToken = -1;
    this.published.materializedSelectionToken = -1;
    this.published.chapterKeys.clear();
    this.published.retainedChapterFrame = undefined;
    this.ordinarySelection = -1;
    this.ordinaryLifecycle = -1;
    this.ordinaryChapterIndex = -1;
    this.ordinaryPersistence = undefined;
    this.deferredImagePixels.length = 0;
    this.ctx.renderState.pageTurn.visibleFragments = [];
    this.imageResources.close();
    this.nativeParagraphResources.close();
    this.syncPublishedState();
  }

  dispose(): void { this.reset(); }
}
