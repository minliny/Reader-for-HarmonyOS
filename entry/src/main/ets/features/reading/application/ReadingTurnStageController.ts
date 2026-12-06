import type { LocalReadingAnchor, LocalReadingLayout } from '../../../common/reading/LocalReadingFlowTypes';
import type {
  ReadingAppearancePreferencesSnapshot,
  ReadingPreferencesPort,
  ReadingWindowInteractionPort,
} from './ReadingHostDeps';
import type {
  ChapterPaginationPage,
  ChapterPaginationResult,
  ReadingTurnMode,
  ReadingTurnStage,
  TurnCancelReason,
  TurnPresentationEvent,
  TurnStageHostSink,
  TurnTrigger,
} from './ReadingSessionContractsV2';

export interface ReadingTurnStageControllerOptions {
  readonly sink: TurnStageHostSink;
  readonly layoutProvider: () => LocalReadingLayout;
  readonly initialMode?: ReadingTurnMode;
  readonly idFactory?: () => string;
  readonly preferencesPort?: ReadingPreferencesPort;
  readonly windowPort?: ReadingWindowInteractionPort;
}

/**
 * Unidirectional turn stage owning paged (`bookTurn`/`flat`/`none`) & `continuous` scroll stepping,
 * reporting only physical presentation frames & cancellations to `TurnStageHostSink`.
 */
export class ReadingTurnStageController implements ReadingTurnStage {
  private readonly sink: TurnStageHostSink;
  private readonly layoutProvider: () => LocalReadingLayout;
  private readonly idFactory: () => string;

  private seq: number = 0;
  private mode: ReadingTurnMode;
  private currentChapter: ChapterPaginationResult | undefined;
  private currentPageIndex: number = 0;
  private stageGeneration: number = 0;
  private retired: boolean = false;
  private transitionPromise: Promise<void> | undefined;
  private readonly unsubscribers: Array<() => void> = [];

  constructor(options: ReadingTurnStageControllerOptions) {
    this.sink = options.sink;
    this.layoutProvider = options.layoutProvider;
    this.mode = options.initialMode ?? options.preferencesPort?.getAppearance().turnMode ?? 'flat';
    this.idFactory = options.idFactory ?? ((): string => {
      this.seq += 1;
      return `turn-${this.seq}`;
    });
    if (options.preferencesPort !== undefined) {
      this.unsubscribers.push(options.preferencesPort.subscribeAppearance((next: ReadingAppearancePreferencesSnapshot): void => {
        if (!this.retired) {
          this.setMode(next.turnMode);
        }
      }));
    }
    if (options.windowPort?.subscribeKeyEvents !== undefined) {
      this.unsubscribers.push(options.windowPort.subscribeKeyEvents((keyCode: string): boolean => {
        if (this.retired) return false;
        if (keyCode === 'ArrowRight' || keyCode === 'ArrowDown' || keyCode === 'PageDown' || keyCode === 'Space') {
          const opId = this.mode === 'continuous'
            ? this.scrollByViewport('next', 'shortcut')
            : this.stepPagedNext('shortcut');
          return opId.length > 0;
        }
        if (keyCode === 'ArrowLeft' || keyCode === 'ArrowUp' || keyCode === 'PageUp') {
          const opId = this.mode === 'continuous'
            ? this.scrollByViewport('prev', 'shortcut')
            : this.stepPagedPrevious('shortcut');
          return opId.length > 0;
        }
        return false;
      }));
    }
  }

  getMode(): ReadingTurnMode {
    return this.mode;
  }

  getCurrentPageIndex(): number {
    return this.currentPageIndex;
  }

  setMode(mode: ReadingTurnMode): void {
    this.mode = mode;
  }

  bindChapterPages(
    _chapterIndex: number,
    pagination: ChapterPaginationResult,
    initialPageIndex: number,
  ): void {
    if (this.retired) return;
    this.currentChapter = pagination;
    const maxPage = Math.max(0, pagination.pages.length - 1);
    this.currentPageIndex = Math.min(maxPage, Math.max(0, initialPageIndex));
  }

  stepPagedNext(trigger: 'tap' | 'autopage' | 'shortcut'): string {
    return this.stepDirection('next', trigger);
  }

  stepPagedPrevious(trigger: 'tap' | 'shortcut'): string {
    return this.stepDirection('prev', trigger);
  }

  scrollByViewport(
    direction: 'next' | 'prev',
    trigger: 'tap' | 'autopage' | 'shortcut',
  ): string {
    if (this.retired || this.mode !== 'continuous') {
      return '';
    }
    return this.stepDirection(direction, trigger === 'autopage' ? 'autopage' : 'scroll');
  }

  cancelPendingTurn(turnOperationId: string, reason: TurnCancelReason): void {
    this.sink.onTurnCancelled(turnOperationId, reason);
  }

  async waitForPendingTransition(): Promise<void> {
    if (this.transitionPromise !== undefined) {
      await this.transitionPromise;
    }
  }

  async retireAndRelease(): Promise<void> {
    this.retired = true;
    this.stageGeneration += 1;
    this.currentChapter = undefined;
    const unsubs = this.unsubscribers.splice(0, this.unsubscribers.length);
    for (const unsubscribe of unsubs) {
      unsubscribe();
    }
    await this.waitForPendingTransition();
  }

  private stepDirection(direction: 'next' | 'prev', trigger: TurnTrigger): string {
    if (this.retired || this.currentChapter === undefined || this.currentChapter.pages.length === 0) {
      return '';
    }
    const turnOperationId = this.idFactory();
    const targetPageIndex = this.currentPageIndex + (direction === 'next' ? 1 : -1);

    if (targetPageIndex >= 0 && targetPageIndex < this.currentChapter.pages.length) {
      this.currentPageIndex = targetPageIndex;
      const page = this.currentChapter.pages[targetPageIndex];
      this.emitFrame(this.currentChapter, page, turnOperationId, trigger);
      return turnOperationId;
    }

    const gen = this.stageGeneration;
    this.transitionPromise = this.advanceAcrossChapter(direction, trigger, turnOperationId, gen);
    return turnOperationId;
  }

  private async advanceAcrossChapter(
    direction: 'next' | 'prev',
    trigger: TurnTrigger,
    turnOperationId: string,
    gen: number,
  ): Promise<void> {
    const adjacent = await this.sink.requestAdjacentChapter(direction);
    if (this.retired || gen !== this.stageGeneration || adjacent === undefined || adjacent.pages.length === 0) {
      return;
    }
    const targetPageIndex = direction === 'next' ? 0 : adjacent.pages.length - 1;
    this.currentChapter = adjacent;
    this.currentPageIndex = targetPageIndex;
    this.emitFrame(adjacent, adjacent.pages[targetPageIndex], turnOperationId, trigger);
  }

  private emitFrame(
    chapter: ChapterPaginationResult,
    page: ChapterPaginationPage,
    turnOperationId: string,
    trigger: TurnTrigger,
  ): void {
    const anchor: LocalReadingAnchor = {
      chapterIndex: chapter.chapterIndex,
      chapterOffset: page.startOffset,
      chapterProgress: page.chapterProgress,
      bodyVersion: chapter.bodyVersion,
      processingVersion: chapter.processingVersion,
    };
    const event: TurnPresentationEvent = {
      turnOperationId,
      chapterIndex: chapter.chapterIndex,
      pageIndex: page.pageIndex,
      totalPages: chapter.totalPages,
      anchor,
      layout: this.layoutProvider(),
      chapterTitle: chapter.chapterTitle,
      trigger,
    };
    this.sink.onNativeFramePresented(event);
  }
}
