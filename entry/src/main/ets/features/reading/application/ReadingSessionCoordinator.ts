import type {
  LocalReadingAnchor,
  LocalReadingChapter,
  LocalReadingProgressState,
} from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import {
  ReadingProgressCoalescingLane,
  type ProgressPositionWriter,
} from './ReadingProgressCoalescingLane';
import {
  ReadingLayoutEngine,
  resolvePageIndexForOffset,
  toReadingTypographySpec,
  toReadingViewportSpec,
  type ReadingTypographySpec,
  type ReadingViewportSpec,
} from './ReadingLayoutEngine';
import type {
  ReadingAppearancePreferencesSnapshot,
  ReadingHostDeps,
  ReadingWindowViewport,
} from './ReadingHostDeps';
import { ReadingPositionGateway } from './ReadingPositionGateway';
import type {
  ChapterPaginationResult,
  ReadingBookTarget,
  ReadingProgressSettlement,
  ReadingSessionError,
  ReadingSessionSnapshot,
  ReadingTurnStage,
  TurnCancelReason,
  TurnPresentationEvent,
  TurnStageHostSink,
} from './ReadingSessionContractsV2';

export interface ReadingPositionReaderWriter extends ProgressPositionWriter {
  read(identity: RemoteReadingIdentity, current?: () => boolean): Promise<LocalReadingProgressState>;
}

export interface ReadingTtsSessionHook {
  pauseAndDispose(): Promise<void>;
}

export interface ReadingSessionCoordinatorOptions {
  readonly positionGateway: ReadingPositionReaderWriter;
  readonly chapterLoader: (target: ReadingBookTarget, chapterIndex: number) => Promise<LocalReadingChapter>;
  readonly layoutEngine: ReadingLayoutEngine;
  readonly initialViewport: ReadingViewportSpec;
  readonly initialTypography: ReadingTypographySpec;
  readonly stage?: ReadingTurnStage;
  readonly tts?: ReadingTtsSessionHook;
  readonly hostDeps?: ReadingHostDeps;
  readonly releaseImages?: () => Promise<void> | void;
  readonly closeGateway?: () => Promise<void> | void;
  readonly onAutoPageFramePresented?: (event: TurnPresentationEvent) => void;
  readonly onTurnCancelledTrace?: (turnOperationId: string, reason: TurnCancelReason) => void;
  readonly now?: () => number;
  readonly idFactory?: () => string;
}

function initialAnchorForChapter(chapterIndex: number): LocalReadingAnchor {
  return {
    chapterIndex,
    chapterOffset: 0,
    chapterProgress: 0,
  };
}

function toSessionError(error: unknown): ReadingSessionError {
  if (error instanceof Error) {
    return {
      code: error.name || 'READING_SESSION_ERROR',
      message: error.message || '阅读会话加载失败',
      recoverable: true,
    };
  }
  return {
    code: 'READING_SESSION_ERROR',
    message: '阅读会话加载失败',
    recoverable: true,
  };
}

/**
 * Single reading session owner uniting local and remote books under one observable
 * state machine (`idle` -> `loading` -> `ready`/`error` -> `disposing` -> `disposed`),
 * ADR-A 1+1 coalescing lane, and strict `INV-08` resource teardown order.
 */
export class ReadingSessionCoordinator implements TurnStageHostSink {
  private readonly deps: ReadingSessionCoordinatorOptions;
  private readonly subscribers: Set<(snapshot: Readonly<ReadingSessionSnapshot>) => void> = new Set();

  private viewport: ReadingViewportSpec;
  private typography: ReadingTypographySpec;
  private sessionGeneration: number = 0;
  private progressLane: ReadingProgressCoalescingLane | undefined;
  private disposePromise: Promise<void> | undefined;
  private snapshot: ReadingSessionSnapshot = {
    phase: 'idle',
    currentChapterIndex: 0,
    currentPageIndex: 0,
    totalPages: 0,
    displayProgress: 0,
  };

  constructor(options: ReadingSessionCoordinatorOptions) {
    this.deps = options;
    this.viewport = options.initialViewport;
    this.typography = options.initialTypography;
  }

  getSnapshot(): Readonly<ReadingSessionSnapshot> {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: Readonly<ReadingSessionSnapshot>) => void): () => void {
    this.subscribers.add(listener);
    return (): void => {
      this.subscribers.delete(listener);
    };
  }

  async openSession(target: ReadingBookTarget): Promise<void> {
    if (this.disposePromise !== undefined) {
      await this.disposePromise;
    }
    if (
      this.snapshot.phase === 'ready' ||
      this.snapshot.phase === 'loading' ||
      this.snapshot.phase === 'error'
    ) {
      await this.dispose();
    }

    this.sessionGeneration += 1;
    const gen = this.sessionGeneration;
    const initialChapter = target.initialAnchor?.chapterIndex ?? target.initialChapterIndex ?? 0;

    this.updateSnapshot({
      phase: 'loading',
      target,
      currentChapterIndex: initialChapter,
      currentPageIndex: 0,
      totalPages: 0,
      activeAnchor: target.initialAnchor,
      progressRevision: undefined,
      lastSettlement: undefined,
      error: undefined,
      displayProgress: target.initialAnchor?.chapterProgress ?? 0,
    });

    try {
      const identity: RemoteReadingIdentity = { sourceId: target.sourceId, bookId: target.bookId };
      let progressRevision: string | undefined = undefined;
      let startAnchor = target.initialAnchor;

      if (startAnchor === undefined) {
        const readState = await this.deps.positionGateway.read(identity, (): boolean => gen === this.sessionGeneration);
        if (gen !== this.sessionGeneration) return;
        progressRevision = readState.progressRevision;
        if (readState.kind === 'restored') {
          startAnchor = {
            chapterIndex: readState.progress.chapterIndex,
            chapterOffset: readState.progress.chapterOffset,
            chapterProgress: readState.progress.chapterProgress,
            bodyVersion: readState.progress.bodyVersion,
            processingVersion: readState.progress.processingVersion,
          };
        } else {
          startAnchor = initialAnchorForChapter(initialChapter);
        }
      }

      const chapter = await this.deps.chapterLoader(target, startAnchor.chapterIndex);
      if (gen !== this.sessionGeneration) return;

      const pagination = this.deps.layoutEngine.paginateChapter(chapter, this.viewport, this.typography);
      const startPage = resolvePageIndexForOffset(pagination, startAnchor.chapterOffset);
      const laneAnchor: LocalReadingAnchor = {
        ...startAnchor,
        bodyVersion: chapter.bodyVersion ?? startAnchor.bodyVersion,
        processingVersion: chapter.processingVersion ?? startAnchor.processingVersion,
      };

      this.progressLane = new ReadingProgressCoalescingLane({
        identity,
        gateway: this.deps.positionGateway,
        initialProgressRevision: progressRevision,
        now: this.deps.now,
        idFactory: this.deps.idFactory,
        onSettlement: (settlement: ReadingProgressSettlement): void => {
          if (gen !== this.sessionGeneration) return;
          this.updateSnapshot({
            ...this.snapshot,
            progressRevision:
              settlement.kind === 'committed' && settlement.progressRevision !== undefined
                ? settlement.progressRevision
                : this.snapshot.progressRevision,
            lastSettlement: settlement,
          });
        },
      });

      this.deps.stage?.bindChapterPages(chapter.chapterIndex, pagination, startPage);

      this.updateSnapshot({
        phase: 'ready',
        target,
        currentChapterIndex: chapter.chapterIndex,
        currentPageIndex: startPage,
        totalPages: pagination.totalPages,
        activeAnchor: laneAnchor,
        progressRevision,
        lastSettlement: this.snapshot.lastSettlement,
        error: undefined,
        displayProgress: pagination.pages[startPage]?.chapterProgress ?? laneAnchor.chapterProgress,
      });
    } catch (error) {
      if (gen !== this.sessionGeneration) return;
      this.updateSnapshot({
        ...this.snapshot,
        phase: 'error',
        error: toSessionError(error),
      });
    }
  }

  onNativeFramePresented(event: TurnPresentationEvent): void {
    if (this.snapshot.phase !== 'ready') return;
    const displayProgress =
      event.totalPages > 0 ? Math.min(1, Math.max(0, (event.pageIndex + 1) / event.totalPages)) : event.anchor.chapterProgress;

    this.updateSnapshot({
      ...this.snapshot,
      currentChapterIndex: event.chapterIndex,
      currentPageIndex: event.pageIndex,
      totalPages: event.totalPages,
      activeAnchor: event.anchor,
      displayProgress,
    });

    // Advance AutoPage immediately upon physical frame presentation (never wait for Core persistence).
    this.deps.onAutoPageFramePresented?.(event);

    if (this.progressLane !== undefined) {
      this.progressLane.submit({
        anchor: event.anchor,
        layout: event.layout,
        chapterTitle: event.chapterTitle,
      });
    }
  }

  onTurnCancelled(turnOperationId: string, reason: TurnCancelReason): void {
    this.deps.onTurnCancelledTrace?.(turnOperationId, reason);
  }

  async requestAdjacentChapter(direction: 'prev' | 'next'): Promise<ChapterPaginationResult | undefined> {
    if (this.snapshot.phase !== 'ready' || this.snapshot.target === undefined) {
      return undefined;
    }
    const gen = this.sessionGeneration;
    const target = this.snapshot.target;
    const nextChapterIndex = this.snapshot.currentChapterIndex + (direction === 'next' ? 1 : -1);
    if (nextChapterIndex < 0) {
      return undefined;
    }
    const chapter = await this.deps.chapterLoader(target, nextChapterIndex);
    if (gen !== this.sessionGeneration || this.snapshot.phase !== 'ready') {
      return undefined;
    }
    return this.deps.layoutEngine.paginateChapter(chapter, this.viewport, this.typography);
  }

  getChapterSpeechText(chapterIndex: number): string | undefined {
    return this.deps.layoutEngine.getSpeechText(chapterIndex);
  }

  async reconcileUnknownProgress(): Promise<ReadingProgressSettlement | undefined> {
    if (this.progressLane === undefined) return undefined;
    return this.progressLane.reconcileUnknown();
  }

  updateViewportAndTypography(viewport: ReadingViewportSpec, typography: ReadingTypographySpec): void {
    this.viewport = viewport;
    this.typography = typography;
  }

  async dispose(): Promise<void> {
    if (this.disposePromise !== undefined) {
      return this.disposePromise;
    }
    if (this.snapshot.phase === 'idle' || this.snapshot.phase === 'disposed') {
      return;
    }

    const work = this.executeDispose();
    this.disposePromise = work;
    try {
      await work;
    } finally {
      if (this.disposePromise === work) {
        this.disposePromise = undefined;
      }
    }
  }

  private async executeDispose(): Promise<void> {
    this.sessionGeneration += 1;
    this.updateSnapshot({
      ...this.snapshot,
      phase: 'disposing',
    });

    // Strict INV-08 teardown order: TTS -> Stage -> Progress flush -> Layout cache -> Images -> Gateway.
    await this.deps.tts?.pauseAndDispose();
    await this.deps.stage?.retireAndRelease();
    if (this.progressLane !== undefined) {
      await this.progressLane.flushAndDispose();
      this.progressLane = undefined;
    }
    this.deps.layoutEngine.disposeChapterCache();
    await this.deps.releaseImages?.();
    if (this.deps.releaseImages === undefined) {
      await this.deps.hostDeps?.images.releaseUnretained();
    }
    await this.deps.closeGateway?.();

    this.updateSnapshot({
      ...this.snapshot,
      phase: 'disposed',
    });
  }

  private updateSnapshot(next: ReadingSessionSnapshot): void {
    this.snapshot = next;
    for (const listener of this.subscribers) {
      try {
        listener(this.snapshot);
      } catch (error) {
        this.deps.onTurnCancelledTrace?.('subscriber-error', 'sessionDisposed');
        void error;
      }
    }
  }
}

export interface CreateReadingSessionCoordinatorFromHostDepsOptions {
  readonly hostDeps: ReadingHostDeps;
  readonly chapterLoader: (target: ReadingBookTarget, chapterIndex: number) => Promise<LocalReadingChapter>;
  readonly positionGateway?: ReadingPositionReaderWriter;
  readonly layoutEngine?: ReadingLayoutEngine;
  readonly stage?: ReadingTurnStage;
  readonly tts?: ReadingTtsSessionHook;
  readonly closeGateway?: () => Promise<void> | void;
  readonly onAutoPageFramePresented?: (event: TurnPresentationEvent) => void;
  readonly onTurnCancelledTrace?: (turnOperationId: string, reason: TurnCancelReason) => void;
  readonly now?: () => number;
  readonly idFactory?: () => string;
}

export function createReadingSessionCoordinatorFromHostDeps(
  options: CreateReadingSessionCoordinatorFromHostDepsOptions,
): ReadingSessionCoordinator {
  const hostDeps = options.hostDeps;
  let currentViewport = toReadingViewportSpec(hostDeps.windowAndInteraction.getViewport());
  let currentTypography = toReadingTypographySpec(hostDeps.preferences.getAppearance());
  let unsubViewport: (() => void) | undefined = undefined;
  let unsubAppearance: (() => void) | undefined = undefined;

  const coordinator = new ReadingSessionCoordinator({
    positionGateway: options.positionGateway ?? new ReadingPositionGateway(hostDeps.core),
    chapterLoader: options.chapterLoader,
    layoutEngine: options.layoutEngine ?? new ReadingLayoutEngine(),
    initialViewport: currentViewport,
    initialTypography: currentTypography,
    stage: options.stage,
    tts: options.tts,
    hostDeps,
    releaseImages: (): Promise<void> => hostDeps.images.releaseUnretained(),
    closeGateway: async (): Promise<void> => {
      unsubViewport?.();
      unsubViewport = undefined;
      unsubAppearance?.();
      unsubAppearance = undefined;
      await options.closeGateway?.();
    },
    onAutoPageFramePresented: options.onAutoPageFramePresented,
    onTurnCancelledTrace: options.onTurnCancelledTrace,
    now: options.now,
    idFactory: options.idFactory,
  });

  unsubViewport = hostDeps.windowAndInteraction.subscribeViewport((viewport: ReadingWindowViewport): void => {
    currentViewport = toReadingViewportSpec(viewport);
    coordinator.updateViewportAndTypography(currentViewport, currentTypography);
  });
  unsubAppearance = hostDeps.preferences.subscribeAppearance((appearance: ReadingAppearancePreferencesSnapshot): void => {
    currentTypography = toReadingTypographySpec(appearance);
    coordinator.updateViewportAndTypography(currentViewport, currentTypography);
  });

  return coordinator;
}
