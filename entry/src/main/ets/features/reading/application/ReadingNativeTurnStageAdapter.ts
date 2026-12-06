import type { LocalReadingAnchor, LocalReadingLayout } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingPreferencesPort, ReadingWindowInteractionPort } from './ReadingHostDeps';
import { resolvePageIndexForOffset } from './ReadingLayoutEngine';
import type {
  ChapterPaginationResult,
  ReadingTurnMode,
  ReadingTurnStage,
  TurnCancelReason,
  TurnPresentationEvent,
  TurnStageHostSink,
  TurnTrigger,
} from './ReadingSessionContractsV2';
import { ReadingTurnStageController } from './ReadingTurnStageController';

export interface ReadingNativePagedTurnRequest {
  readonly turnOperationId: string;
  readonly direction: 'next' | 'prev';
  readonly mode: ReadingTurnMode;
  readonly trigger: TurnTrigger;
  readonly chapterIndex: number;
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly anchor: LocalReadingAnchor;
  readonly chapterTitle: string;
}

/** Pure TS host port implemented by `BookTurnNativeBridge` & `ReaderPageTurnStage`. */
export interface ReadingNativePagedStagePort {
  readonly defersPresentation?: boolean;
  setTurnMode?(mode: ReadingTurnMode): void;
  bindChapterPages?(chapterIndex: number, pagination: ChapterPaginationResult, initialPageIndex: number): void;
  presentPageTurn?(request: ReadingNativePagedTurnRequest): void;
  cancelTurn?(turnOperationId: string, reason: TurnCancelReason): void;
  release?(): Promise<void> | void;
}

export interface ReadingNativeContinuousScrollRequest {
  readonly turnOperationId: string;
  readonly direction: 'next' | 'prev';
  readonly trigger: TurnTrigger;
  readonly chapterIndex: number;
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly anchor: LocalReadingAnchor;
}

/** Pure TS host port implemented by `ReaderContinuousReadingStage`. */
export interface ReadingNativeContinuousStagePort {
  readonly defersPresentation?: boolean;
  bindChapterPages?(chapterIndex: number, pagination: ChapterPaginationResult, initialPageIndex: number): void;
  scrollViewportBy?(request: ReadingNativeContinuousScrollRequest): void;
  cancelScroll?(turnOperationId: string, reason: TurnCancelReason): void;
  release?(): Promise<void> | void;
}

export interface ReadingNativeTurnStageAdapterOptions {
  readonly sink: TurnStageHostSink;
  readonly layoutProvider: () => LocalReadingLayout;
  readonly initialMode?: ReadingTurnMode;
  readonly pagedPort?: ReadingNativePagedStagePort;
  readonly continuousPort?: ReadingNativeContinuousStagePort;
  readonly preferencesPort?: ReadingPreferencesPort;
  readonly windowPort?: ReadingWindowInteractionPort;
  readonly idFactory?: () => string;
}

interface PendingNativeTurn {
  readonly event: TurnPresentationEvent;
  readonly direction: 'next' | 'prev';
  readonly previousChapter: ChapterPaginationResult;
  readonly previousPageIndex: number;
}

interface ControllerDispatchOrigin {
  readonly direction: 'next' | 'prev';
  readonly originChapter: ChapterPaginationResult | undefined;
  readonly originPageIndex: number;
  consumedSync: boolean;
}

/**
 * Bridges `ReadingTurnStageController` onto ArkUI `BookTurnNativeBridge` / `ReaderPageTurnStage`
 * and `ReaderContinuousReadingStage` host ports without violating `.ts -> .ets` boundaries.
 */
export class ReadingNativeTurnStageAdapter implements ReadingTurnStage, TurnStageHostSink {
  private readonly outerSink: TurnStageHostSink;
  private readonly layoutProvider: () => LocalReadingLayout;
  private readonly pagedPort?: ReadingNativePagedStagePort;
  private readonly continuousPort?: ReadingNativeContinuousStagePort;
  private readonly controller: ReadingTurnStageController;

  private readonly pendingTurns: Map<string, PendingNativeTurn> = new Map();
  private readonly asyncControllerDispatches: Map<string, ControllerDispatchOrigin> = new Map();
  private readonly knownChapters: Map<number, ChapterPaginationResult> = new Map();
  private boundChapter: ChapterPaginationResult | undefined;
  private boundPageIndex: number = 0;
  private activeDispatch: ControllerDispatchOrigin | undefined;
  private localSeq: number = 0;
  private retired: boolean = false;

  constructor(options: ReadingNativeTurnStageAdapterOptions) {
    this.outerSink = options.sink;
    this.layoutProvider = options.layoutProvider;
    this.pagedPort = options.pagedPort;
    this.continuousPort = options.continuousPort;
    this.controller = new ReadingTurnStageController({
      sink: this,
      layoutProvider: options.layoutProvider,
      initialMode: options.initialMode,
      preferencesPort: options.preferencesPort,
      windowPort: options.windowPort,
      idFactory: options.idFactory,
    });
  }

  getMode(): ReadingTurnMode {
    return this.controller.getMode();
  }

  getCurrentPageIndex(): number {
    return this.controller.getCurrentPageIndex();
  }

  hasPendingNativeTurn(turnOperationId?: string): boolean {
    if (turnOperationId !== undefined) {
      return this.pendingTurns.has(turnOperationId);
    }
    return this.pendingTurns.size > 0;
  }

  setMode(mode: ReadingTurnMode): void {
    this.controller.setMode(mode);
    this.pagedPort?.setTurnMode?.(mode);
  }

  bindChapterPages(
    chapterIndex: number,
    pagination: ChapterPaginationResult,
    initialPageIndex: number,
  ): void {
    if (this.retired) return;
    const maxPage = Math.max(0, pagination.pages.length - 1);
    const clampedPage = Math.min(maxPage, Math.max(0, initialPageIndex));
    this.knownChapters.set(chapterIndex, pagination);
    this.boundChapter = pagination;
    this.boundPageIndex = clampedPage;
    this.controller.bindChapterPages(chapterIndex, pagination, clampedPage);
    if (this.controller.getMode() === 'continuous') {
      this.continuousPort?.bindChapterPages?.(chapterIndex, pagination, clampedPage);
    } else {
      this.pagedPort?.bindChapterPages?.(chapterIndex, pagination, clampedPage);
    }
  }

  stepPagedNext(trigger: 'tap' | 'autopage' | 'shortcut'): string {
    return this.dispatchPaged('next', trigger);
  }

  stepPagedPrevious(trigger: 'tap' | 'shortcut'): string {
    return this.dispatchPaged('prev', trigger);
  }

  scrollByViewport(
    direction: 'next' | 'prev',
    trigger: 'tap' | 'autopage' | 'shortcut',
  ): string {
    if (this.retired || this.controller.getMode() !== 'continuous') {
      return '';
    }
    const dispatch: ControllerDispatchOrigin = {
      direction,
      originChapter: this.boundChapter,
      originPageIndex: this.boundPageIndex,
      consumedSync: false,
    };
    this.activeDispatch = dispatch;
    let opId = '';
    try {
      opId = this.controller.scrollByViewport(direction, trigger);
      if (opId.length > 0 && !dispatch.consumedSync) {
        this.asyncControllerDispatches.set(opId, dispatch);
      }
      return opId;
    } finally {
      this.activeDispatch = undefined;
    }
  }

  /**
   * Sink callback from `ReadingTurnStageController` OR external native confirmation
   * (`BookTurnNativeBridge` `framePresented` / `ReaderPageTurnStage.onCurrentPagePresented`).
   */
  onNativeFramePresented(event: TurnPresentationEvent): void {
    if (this.retired) return;

    if (this.activeDispatch !== undefined) {
      this.activeDispatch.consumedSync = true;
      this.handleControllerCalculatedFrame(event, this.activeDispatch);
      return;
    }

    const asyncDispatch = this.asyncControllerDispatches.get(event.turnOperationId);
    if (asyncDispatch !== undefined) {
      this.asyncControllerDispatches.delete(event.turnOperationId);
      this.handleControllerCalculatedFrame(event, asyncDispatch);
      return;
    }

    const pending = this.pendingTurns.get(event.turnOperationId);
    if (pending !== undefined) {
      this.pendingTurns.delete(event.turnOperationId);
      this.commitBoundPageFromEvent(pending.event);
      this.outerSink.onNativeFramePresented(pending.event);
      return;
    }

    this.commitBoundPageFromEvent(event);
    this.outerSink.onNativeFramePresented(event);
  }

  /** Called by `BookTurnNativeBridge` / `ReaderPageTurnStage` when a deferred turn completes physical scanout. */
  confirmNativeFramePresented(turnOperationId: string): boolean {
    if (this.retired) return false;
    const pending = this.pendingTurns.get(turnOperationId);
    if (pending === undefined) {
      return false;
    }
    this.pendingTurns.delete(turnOperationId);
    this.commitBoundPageFromEvent(pending.event);
    this.outerSink.onNativeFramePresented(pending.event);
    return true;
  }

  /** Called by `ReaderContinuousReadingStage.onVisibleRangeChanged` with the first visible canonical scalar. */
  notifyContinuousVisibleRangeChanged(
    visibleScalar: number,
    chapterProgress?: number,
    turnOperationId?: string,
  ): string {
    if (this.retired || this.controller.getMode() !== 'continuous' || this.boundChapter === undefined) {
      return '';
    }
    const chapter = this.boundChapter;
    const pageIndex = resolvePageIndexForOffset(chapter, visibleScalar);
    const page = chapter.pages[pageIndex];
    if (page === undefined) {
      return '';
    }
    const opId = turnOperationId ?? this.nextLocalId('scroll');
    const resolvedProgress = chapterProgress !== undefined && Number.isFinite(chapterProgress)
      ? Math.max(0, Math.min(1, chapterProgress))
      : page.chapterProgress;

    this.boundPageIndex = pageIndex;
    this.controller.bindChapterPages(chapter.chapterIndex, chapter, pageIndex);

    const event: TurnPresentationEvent = {
      turnOperationId: opId,
      chapterIndex: chapter.chapterIndex,
      pageIndex,
      totalPages: chapter.totalPages,
      anchor: {
        chapterIndex: chapter.chapterIndex,
        chapterOffset: Math.max(0, Math.floor(visibleScalar)),
        chapterProgress: resolvedProgress,
        bodyVersion: chapter.bodyVersion,
        processingVersion: chapter.processingVersion,
      },
      layout: this.layoutProvider(),
      chapterTitle: chapter.chapterTitle,
      trigger: 'scroll',
    };
    this.outerSink.onNativeFramePresented(event);
    return opId;
  }

  /** Called by `ReaderContinuousReadingStage` when dragging past start/end boundaries requests an adjacent chapter. */
  async notifyContinuousBoundaryReached(direction: 'prev' | 'next'): Promise<ChapterPaginationResult | undefined> {
    if (this.retired || this.controller.getMode() !== 'continuous') {
      return undefined;
    }
    const adjacent = await this.requestAdjacentChapter(direction);
    if (this.retired || adjacent === undefined || adjacent.pages.length === 0) {
      return undefined;
    }
    const targetPageIndex = direction === 'next' ? 0 : adjacent.pages.length - 1;
    const page = adjacent.pages[targetPageIndex];
    this.bindChapterPages(adjacent.chapterIndex, adjacent, targetPageIndex);
    const event: TurnPresentationEvent = {
      turnOperationId: this.nextLocalId('scroll-boundary'),
      chapterIndex: adjacent.chapterIndex,
      pageIndex: targetPageIndex,
      totalPages: adjacent.totalPages,
      anchor: {
        chapterIndex: adjacent.chapterIndex,
        chapterOffset: page.startOffset,
        chapterProgress: page.chapterProgress,
        bodyVersion: adjacent.bodyVersion,
        processingVersion: adjacent.processingVersion,
      },
      layout: this.layoutProvider(),
      chapterTitle: adjacent.chapterTitle,
      trigger: 'scroll',
    };
    this.outerSink.onNativeFramePresented(event);
    return adjacent;
  }

  onTurnCancelled(turnOperationId: string, reason: TurnCancelReason): void {
    const pending = this.pendingTurns.get(turnOperationId);
    if (pending !== undefined) {
      this.pendingTurns.delete(turnOperationId);
      this.boundChapter = pending.previousChapter;
      this.boundPageIndex = pending.previousPageIndex;
      this.controller.bindChapterPages(
        pending.previousChapter.chapterIndex,
        pending.previousChapter,
        pending.previousPageIndex,
      );
    }
    if (this.controller.getMode() === 'continuous') {
      this.continuousPort?.cancelScroll?.(turnOperationId, reason);
    } else {
      this.pagedPort?.cancelTurn?.(turnOperationId, reason);
    }
    this.outerSink.onTurnCancelled(turnOperationId, reason);
  }

  async requestAdjacentChapter(direction: 'prev' | 'next'): Promise<ChapterPaginationResult | undefined> {
    if (this.retired) return undefined;
    const adjacent = await this.outerSink.requestAdjacentChapter(direction);
    if (!this.retired && adjacent !== undefined && adjacent.pages.length > 0) {
      this.knownChapters.set(adjacent.chapterIndex, adjacent);
    }
    return adjacent;
  }

  async waitForPendingTransition(): Promise<void> {
    await this.controller.waitForPendingTransition();
  }

  async retireAndRelease(): Promise<void> {
    this.retired = true;
    this.asyncControllerDispatches.clear();
    const pendingIds = [...this.pendingTurns.keys()];
    this.pendingTurns.clear();
    for (const opId of pendingIds) {
      this.outerSink.onTurnCancelled(opId, 'sessionDisposed');
    }
    await this.controller.retireAndRelease();
    await this.pagedPort?.release?.();
    await this.continuousPort?.release?.();
  }

  private dispatchPaged(direction: 'next' | 'prev', trigger: 'tap' | 'autopage' | 'shortcut'): string {
    if (this.retired) return '';
    const dispatch: ControllerDispatchOrigin = {
      direction,
      originChapter: this.boundChapter,
      originPageIndex: this.boundPageIndex,
      consumedSync: false,
    };
    this.activeDispatch = dispatch;
    let opId = '';
    try {
      opId = direction === 'next'
        ? this.controller.stepPagedNext(trigger)
        : this.controller.stepPagedPrevious(trigger);
      if (opId.length > 0 && !dispatch.consumedSync) {
        this.asyncControllerDispatches.set(opId, dispatch);
      }
      return opId;
    } finally {
      this.activeDispatch = undefined;
    }
  }

  private handleControllerCalculatedFrame(
    event: TurnPresentationEvent,
    dispatch: ControllerDispatchOrigin,
  ): void {
    const mode = this.controller.getMode();
    const direction = dispatch.direction;
    const isContinuous = mode === 'continuous';
    const defers = isContinuous
      ? this.continuousPort?.defersPresentation === true
      : this.pagedPort?.defersPresentation === true;

    if (isContinuous) {
      this.continuousPort?.scrollViewportBy?.({
        turnOperationId: event.turnOperationId,
        direction,
        trigger: event.trigger,
        chapterIndex: event.chapterIndex,
        pageIndex: event.pageIndex,
        totalPages: event.totalPages,
        anchor: event.anchor,
      });
    } else {
      this.pagedPort?.presentPageTurn?.({
        turnOperationId: event.turnOperationId,
        direction,
        mode,
        trigger: event.trigger,
        chapterIndex: event.chapterIndex,
        pageIndex: event.pageIndex,
        totalPages: event.totalPages,
        anchor: event.anchor,
        chapterTitle: event.chapterTitle ?? '',
      });
    }

    if (defers && dispatch.originChapter !== undefined) {
      this.pendingTurns.set(event.turnOperationId, {
        event,
        direction,
        previousChapter: dispatch.originChapter,
        previousPageIndex: dispatch.originPageIndex,
      });
      return;
    }

    this.commitBoundPageFromEvent(event);
    this.outerSink.onNativeFramePresented(event);
  }

  private commitBoundPageFromEvent(event: TurnPresentationEvent): void {
    const known = this.knownChapters.get(event.chapterIndex);
    if (known !== undefined) {
      this.boundChapter = known;
    }
    this.boundPageIndex = event.pageIndex;
    if (this.boundChapter !== undefined && this.boundChapter.chapterIndex === event.chapterIndex) {
      this.controller.bindChapterPages(event.chapterIndex, this.boundChapter, event.pageIndex);
    }
  }

  private nextLocalId(prefix: string): string {
    this.localSeq += 1;
    return `${prefix}-${this.localSeq}`;
  }
}
