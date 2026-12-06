import { BookRequestNotDispatchedError, type BookRequestOptions } from '../../../app/BookRequestScheduler';
import type {
  LocalReadingAnchor,
  LocalReadingAtomicResolution,
  LocalReadingLayout,
  LocalReadingProgress,
  ReadingProgressOperationQueryResult,
} from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import type { ReadingProgressSettlement } from './ReadingSessionContractsV2';

export interface ProgressPositionWriter {
  write(
    identity: RemoteReadingIdentity,
    update: {
      deviceId?: string;
      expectedProgressRevision?: string;
      expectedBodyVersion?: string;
      expectedProcessingVersion?: string;
      chapterIndex: number;
      chapterOffset: number;
      chapterProgress: number;
      locationRevision?: string;
      operationId?: string;
    },
    current?: () => boolean,
    resolution?: LocalReadingAtomicResolution,
    dispatch?: BookRequestOptions,
    transactionId?: string,
  ): Promise<LocalReadingProgress>;
  queryOperation(
    identity: RemoteReadingIdentity,
    operationId: string,
    current?: () => boolean,
  ): Promise<ReadingProgressOperationQueryResult>;
}

export interface QueuedProgressTarget {
  readonly operationId: string;
  readonly anchor: LocalReadingAnchor;
  readonly layout: LocalReadingLayout;
  readonly chapterTitle?: string;
}

export interface ReadingProgressCoalescingLaneOptions {
  readonly identity: RemoteReadingIdentity;
  readonly gateway: ProgressPositionWriter;
  readonly initialProgressRevision?: string;
  readonly now?: () => number;
  readonly idFactory?: () => string;
  readonly onSettlement?: (settlement: ReadingProgressSettlement) => void;
}

interface FailureDetailsShape {
  readonly details?: Record<string, unknown>;
}

interface ProgressFailureLike {
  readonly message?: string;
  readonly code?: string;
  readonly nonExecution?: boolean;
  readonly causeValue?: unknown;
  readonly event?: { readonly type?: string; readonly error?: FailureDetailsShape };
}

function defaultOperationId(seq: number, timestamp: number): string {
  return `prog-${timestamp.toString(36)}-${seq}`;
}

function isDeterministicNonExecution(error: unknown): boolean {
  if (error instanceof BookRequestNotDispatchedError) return true;
  if (error === null || typeof error !== 'object') return false;
  const candidate = error as ProgressFailureLike;
  if (candidate.nonExecution === true) return true;
  if (candidate.causeValue !== undefined && candidate.causeValue !== error) {
    if (isDeterministicNonExecution(candidate.causeValue)) return true;
  }
  const details = candidate.event?.error?.details;
  if (details !== undefined) {
    if (details['nonExecution'] === true) return true;
    const reason = details['reason'];
    if (
      reason === 'READING_PROGRESS_CHANGED' ||
      reason === 'POSITION_CONTEXT_STALE' ||
      reason === 'DIRECTORY_TARGET_STALE'
    ) {
      return true;
    }
  }
  return false;
}

function describeFailure(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error !== null && typeof error === 'object' && typeof (error as ProgressFailureLike).message === 'string') {
    return (error as ProgressFailureLike).message as string;
  }
  return 'PROGRESS_WRITE_UNKNOWN';
}

/**
 * ADR-A single-lane progress coalescer: retains at most 1 in-flight operation + 1 pending latest
 * target in memory. Intermediate page turns emit `superseded` immediately without queuing Core writes.
 */
export class ReadingProgressCoalescingLane {
  private readonly identity: RemoteReadingIdentity;
  private readonly gateway: ProgressPositionWriter;
  private readonly now: () => number;
  private readonly idFactory: () => string;
  private readonly onSettlement?: (settlement: ReadingProgressSettlement) => void;

  private seq: number = 0;
  private lastProgressRevision: string | undefined;
  private activeOp: QueuedProgressTarget | undefined;
  private pendingLatest: QueuedProgressTarget | undefined;
  private unknownOp: QueuedProgressTarget | undefined;
  private loopPromise: Promise<void> | undefined;
  private disposed: boolean = false;
  private flushingOnDispose: boolean = false;

  constructor(options: ReadingProgressCoalescingLaneOptions) {
    this.identity = options.identity;
    this.gateway = options.gateway;
    this.lastProgressRevision = options.initialProgressRevision;
    this.now = options.now ?? ((): number => Date.now());
    this.idFactory = options.idFactory ?? ((): string => {
      this.seq += 1;
      return defaultOperationId(this.seq, this.now());
    });
    this.onSettlement = options.onSettlement;
  }

  get progressRevision(): string | undefined {
    return this.lastProgressRevision;
  }

  get hasUnknownOperation(): boolean {
    return this.unknownOp !== undefined;
  }

  get pendingOperationId(): string | undefined {
    return this.pendingLatest?.operationId;
  }

  submit(target: { anchor: LocalReadingAnchor; layout: LocalReadingLayout; chapterTitle?: string }): string {
    if (this.disposed || this.flushingOnDispose) {
      throw new Error('READING_PROGRESS_LANE_DISPOSED');
    }
    const op: QueuedProgressTarget = {
      operationId: this.idFactory(),
      anchor: { ...target.anchor },
      layout: { ...target.layout },
      chapterTitle: target.chapterTitle,
    };
    if (this.activeOp !== undefined || this.unknownOp !== undefined) {
      if (this.pendingLatest !== undefined) {
        this.emit({
          kind: 'superseded',
          operationId: this.pendingLatest.operationId,
          replacedByOperationId: op.operationId,
          settledAt: this.now(),
        });
      }
      this.pendingLatest = op;
      return op.operationId;
    }

    this.activeOp = op;
    this.startLoop();
    return op.operationId;
  }

  async waitForIdle(): Promise<void> {
    if (this.loopPromise !== undefined) {
      await this.loopPromise;
    }
  }

  async reconcileUnknown(): Promise<ReadingProgressSettlement | undefined> {
    await this.waitForIdle();
    const target = this.unknownOp;
    if (target === undefined || this.disposed) {
      return undefined;
    }
    const query = await this.gateway.queryOperation(
      this.identity,
      target.operationId,
      (): boolean => !this.disposed,
    );
    if (query.status === 'committed' && query.receipt !== undefined) {
      this.lastProgressRevision = query.receipt.committedRevision;
      this.unknownOp = undefined;
      const settlement: ReadingProgressSettlement = {
        kind: 'committed',
        operationId: target.operationId,
        progressRevision: query.receipt.committedRevision,
        anchor: target.anchor,
        replayed: true,
        settledAt: this.now(),
      };
      this.emit(settlement);
      if (!this.disposed && this.pendingLatest !== undefined && this.activeOp === undefined) {
        this.activeOp = this.pendingLatest;
        this.pendingLatest = undefined;
        this.startLoop();
        await this.loopPromise;
      }
      return settlement;
    }

    // Core did not execute `unknownOp`: either supersede in favor of `pendingLatest` or replay it.
    this.unknownOp = undefined;
    if (this.pendingLatest !== undefined) {
      const replacement = this.pendingLatest;
      this.pendingLatest = undefined;
      const superseded: ReadingProgressSettlement = {
        kind: 'superseded',
        operationId: target.operationId,
        replacedByOperationId: replacement.operationId,
        settledAt: this.now(),
      };
      this.emit(superseded);
      if (!this.disposed && this.activeOp === undefined) {
        this.activeOp = replacement;
        this.startLoop();
        await this.loopPromise;
      }
      return superseded;
    }

    if (!this.disposed && this.activeOp === undefined) {
      this.activeOp = target;
      this.startLoop();
      await this.loopPromise;
    }
    return undefined;
  }

  async flushAndDispose(): Promise<void> {
    if (this.disposed) return;
    this.flushingOnDispose = true;
    try {
      await this.waitForIdle();
      if (this.pendingLatest !== undefined && this.unknownOp === undefined && this.activeOp === undefined) {
        this.activeOp = this.pendingLatest;
        this.pendingLatest = undefined;
        this.startLoop();
        await this.loopPromise;
      }
    } finally {
      this.disposed = true;
      this.activeOp = undefined;
      this.pendingLatest = undefined;
    }
  }

  private startLoop(): void {
    const run = this.drainActive();
    let wrapped: Promise<void> | undefined = undefined;
    wrapped = run.then(
      (): void => {
        if (this.loopPromise === wrapped) this.loopPromise = undefined;
      },
      (): void => {
        if (this.loopPromise === wrapped) this.loopPromise = undefined;
      },
    );
    this.loopPromise = wrapped;
  }

  private async drainActive(): Promise<void> {
    while (this.activeOp !== undefined) {
      const current = this.activeOp;
      const outcome = await this.executeSingle(current);
      if (outcome === 'unknown') {
        this.unknownOp = current;
        this.activeOp = undefined;
        return;
      }
      if (this.pendingLatest !== undefined) {
        this.activeOp = this.pendingLatest;
        this.pendingLatest = undefined;
      } else {
        this.activeOp = undefined;
      }
    }
  }

  private async executeSingle(target: QueuedProgressTarget): Promise<'settled' | 'unknown'> {
    try {
      const stored = await this.gateway.write(
        this.identity,
        {
          deviceId: target.anchor.deviceId,
          directoryTargetProof: target.anchor.directoryTargetProof,
          expectedProgressRevision: this.lastProgressRevision,
          expectedBodyVersion: target.anchor.bodyVersion,
          expectedProcessingVersion: target.anchor.processingVersion,
          chapterIndex: target.anchor.chapterIndex,
          chapterOffset: target.anchor.chapterOffset,
          chapterProgress: target.anchor.chapterProgress,
          operationId: target.operationId,
        },
        (): boolean => !this.disposed,
        {
          chapterTitle: target.chapterTitle,
          anchor: target.anchor,
          layout: target.layout,
        },
      );
      if (stored.progressRevision !== undefined) {
        this.lastProgressRevision = stored.progressRevision;
      }
      this.emit({
        kind: 'committed',
        operationId: target.operationId,
        progressRevision: stored.progressRevision,
        anchor: target.anchor,
        replayed: stored.operationReplayed === true,
        settledAt: this.now(),
      });
      return 'settled';
    } catch (error) {
      if (isDeterministicNonExecution(error) && this.pendingLatest !== undefined) {
        this.lastProgressRevision = undefined;
        this.emit({
          kind: 'superseded',
          operationId: target.operationId,
          replacedByOperationId: this.pendingLatest.operationId,
          settledAt: this.now(),
        });
        return 'settled';
      }
      this.emit({
        kind: 'unknown',
        operationId: target.operationId,
        anchor: target.anchor,
        reason: describeFailure(error),
        settledAt: this.now(),
      });
      return 'unknown';
    }
  }

  private emit(settlement: ReadingProgressSettlement): void {
    this.onSettlement?.(settlement);
  }
}

export interface LegacyJournalRecordLike {
  readonly sourceId: string;
  readonly bookId: string;
  readonly sequence: number;
  readonly active?: { readonly anchor: LocalReadingAnchor; readonly layout: LocalReadingLayout; readonly title?: string };
  readonly tail?: { readonly anchor: LocalReadingAnchor; readonly layout: LocalReadingLayout; readonly title?: string };
}

export interface LegacyProgressJournalLike {
  all(): Promise<ReadonlyArray<LegacyJournalRecordLike>>;
  clear(sourceId: string, bookId: string, sequence: number): Promise<void>;
}

/**
 * One-time startup drain for any leftover legacy `ReadingProgressJournal` checkpoints:
 * flushes the latest non-empty target into Core with a deterministic `operationId` before clearing.
 */
export async function drainLegacyProgressJournal(
  journal: LegacyProgressJournalLike,
  writeToCore: (
    identity: RemoteReadingIdentity,
    anchor: LocalReadingAnchor,
    layout: LocalReadingLayout,
    title: string | undefined,
    operationId: string,
  ) => Promise<void>,
): Promise<{ drained: number; failed: number }> {
  const records = await journal.all();
  let drained = 0;
  let failed = 0;
  for (const record of records) {
    const latest = record.tail ?? record.active;
    if (latest === undefined) {
      await journal.clear(record.sourceId, record.bookId, record.sequence);
      drained += 1;
      continue;
    }
    const opId = `legacy-drain-${record.sequence}-${latest.anchor.chapterIndex}-${latest.anchor.chapterOffset}`;
    try {
      await writeToCore(
        { sourceId: record.sourceId, bookId: record.bookId },
        latest.anchor,
        latest.layout,
        latest.title,
        opId,
      );
      await journal.clear(record.sourceId, record.bookId, record.sequence);
      drained += 1;
    } catch (_) {
      failed += 1;
    }
  }
  return { drained, failed };
}
