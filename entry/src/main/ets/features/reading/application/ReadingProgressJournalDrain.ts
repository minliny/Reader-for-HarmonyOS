import type { LocalReadingAnchor, LocalReadingLayout } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingPositionSaveRequest } from './ReadingPositionGateway';
import {
  ReadingProgressJournalCorruptError,
  type ReadingProgressCheckpoint,
  type ReadingProgressCheckpointIntent,
} from './ReadingProgressJournal';
import type { ReadingProgressSettlement } from './ReadingSessionContractsV2';

export interface ReadingProgressDrainJournalPort {
  all(): Promise<ReadonlyArray<ReadingProgressCheckpoint>>;
  clear(sourceId: string, bookId: string, sequence: number): Promise<void>;
  recoverAfterCorrupt?(): Promise<boolean>;
}

export interface ReadingPositionSavePort {
  save(request: ReadingPositionSaveRequest): Promise<ReadingProgressSettlement>;
}

export type ReadingProgressDrainState = 'confirmed' | 'unknown' | 'corrupt';

export interface ReadingProgressJournalDrainItemResult {
  readonly sourceId: string;
  readonly bookId: string;
  readonly sequence: number;
  readonly operationId?: string;
  readonly outcome: ReadingProgressDrainState;
  readonly progressRevision?: string;
  readonly reason?: string;
}

export interface ReadingProgressJournalDrainResult {
  readonly state: ReadingProgressDrainState;
  readonly confirmed: number;
  readonly unknown: number;
  readonly corrupt: number;
  readonly records: ReadonlyArray<ReadingProgressJournalDrainItemResult>;
}

export interface ReadingProgressJournalDrainOptions {
  readonly current?: () => boolean;
  readonly idPrefix?: string;
}

function buildDrainOperationId(
  prefix: string,
  record: ReadingProgressCheckpoint,
  intent: ReadingProgressCheckpointIntent,
): string {
  const raw = `${prefix}-${record.sourceId}-${record.bookId}-${record.sequence}-${intent.anchor.chapterIndex}-${intent.anchor.chapterOffset}`;
  if (raw.length <= 128) {
    return raw;
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash = Math.imul(hash ^ raw.charCodeAt(i), 0x01000193) >>> 0;
  }
  const suffix = `-${record.sequence}-${intent.anchor.chapterIndex}-${intent.anchor.chapterOffset}-${hash.toString(16)}`;
  return `${prefix.slice(0, Math.max(1, 128 - suffix.length))}${suffix}`.slice(0, 128);
}

function isCorruptJournalReadError(error: unknown): boolean {
  if (error instanceof ReadingProgressJournalCorruptError) {
    return true;
  }
  if (error instanceof SyntaxError) {
    return true;
  }
  if (error instanceof Error && error.message === 'READING_PROGRESS_JOURNAL_INVALID') {
    return true;
  }
  return false;
}

function isValidAnchor(anchor: LocalReadingAnchor | undefined): boolean {
  if (anchor === undefined) return false;
  return Number.isSafeInteger(anchor.chapterIndex) &&
    anchor.chapterIndex >= 0 &&
    Number.isSafeInteger(anchor.chapterOffset) &&
    anchor.chapterOffset >= 0 &&
    Number.isFinite(anchor.chapterProgress) &&
    anchor.chapterProgress >= 0 &&
    anchor.chapterProgress <= 1;
}

function isValidLayout(layout: LocalReadingLayout | undefined): boolean {
  if (layout === undefined) return false;
  return Number.isFinite(layout.viewportWidth) &&
    layout.viewportWidth > 0 &&
    Number.isFinite(layout.viewportHeight) &&
    layout.viewportHeight > 0;
}

function isValidRecordIntent(intent: ReadingProgressCheckpointIntent | undefined): intent is ReadingProgressCheckpointIntent {
  if (intent === undefined) return false;
  return isValidAnchor(intent.anchor) && isValidLayout(intent.layout);
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return 'READING_PROGRESS_DRAIN_ERROR';
}

/**
 * One-time startup reconciliation helper that reads any pending legacy `ReadingProgressJournal`
 * snapshot, dispatches a single idempotent `ReadingPositionGateway.save(...)` per pending book
 * carrying `operationId`, clears ONLY on confirmed `'committed'`, preserves intact on `'unknown'`,
 * and recovers safely from corrupt records without triggering a `corruptBlocked` deadlock.
 */
export async function drainReadingProgressJournal(
  journal: ReadingProgressDrainJournalPort,
  gateway: ReadingPositionSavePort,
  options?: ReadingProgressJournalDrainOptions,
): Promise<ReadingProgressJournalDrainResult> {
  const prefix = options?.idPrefix?.trim().length ? options.idPrefix.trim() : 'legacy-drain';
  let records: ReadonlyArray<ReadingProgressCheckpoint>;

  try {
    records = await journal.all();
  } catch (error) {
    const reason = describeError(error);
    if (isCorruptJournalReadError(error)) {
      await journal.recoverAfterCorrupt?.();
      return {
        state: 'corrupt',
        confirmed: 0,
        unknown: 0,
        corrupt: 1,
        records: [{ sourceId: '', bookId: '', sequence: 0, outcome: 'corrupt', reason }],
      };
    }
    return {
      state: 'unknown',
      confirmed: 0,
      unknown: 1,
      corrupt: 0,
      records: [{ sourceId: '', bookId: '', sequence: 0, outcome: 'unknown', reason }],
    };
  }

  if (records.length === 0) {
    return { state: 'confirmed', confirmed: 0, unknown: 0, corrupt: 0, records: [] };
  }

  const results: ReadingProgressJournalDrainItemResult[] = [];
  let confirmed = 0;
  let unknown = 0;
  let corrupt = 0;

  for (const record of records) {
    if (!record || typeof record.sourceId !== 'string' || !record.sourceId ||
      typeof record.bookId !== 'string' || !record.bookId ||
      !Number.isSafeInteger(record.sequence) || record.sequence < 1) {
      corrupt += 1;
      results.push({
        sourceId: record?.sourceId ?? '',
        bookId: record?.bookId ?? '',
        sequence: record?.sequence ?? 0,
        outcome: 'corrupt',
        reason: 'CORRUPT_CHECKPOINT_IDENTITY',
      });
      continue;
    }

    if (record.tail === undefined && record.active === undefined) {
      await journal.clear(record.sourceId, record.bookId, record.sequence);
      confirmed += 1;
      results.push({
        sourceId: record.sourceId,
        bookId: record.bookId,
        sequence: record.sequence,
        outcome: 'confirmed',
      });
      continue;
    }

    const latest = record.tail ?? record.active;
    if (!isValidRecordIntent(latest)) {
      await journal.clear(record.sourceId, record.bookId, record.sequence);
      corrupt += 1;
      results.push({
        sourceId: record.sourceId,
        bookId: record.bookId,
        sequence: record.sequence,
        outcome: 'corrupt',
        reason: 'CORRUPT_CHECKPOINT_PAYLOAD',
      });
      continue;
    }

    const operationId = buildDrainOperationId(prefix, record, latest);
    try {
      const settlement = await gateway.save({
        identity: { sourceId: record.sourceId, bookId: record.bookId },
        anchor: latest.anchor,
        layout: latest.layout,
        chapterTitle: latest.title,
        operationId,
        expectedProgressRevision: latest.baseline?.progressRevision,
        current: options?.current,
      });

      if (settlement.kind === 'committed') {
        await journal.clear(record.sourceId, record.bookId, record.sequence);
        confirmed += 1;
        results.push({
          sourceId: record.sourceId,
          bookId: record.bookId,
          sequence: record.sequence,
          operationId,
          outcome: 'confirmed',
          progressRevision: settlement.progressRevision,
        });
      } else {
        unknown += 1;
        results.push({
          sourceId: record.sourceId,
          bookId: record.bookId,
          sequence: record.sequence,
          operationId,
          outcome: 'unknown',
          reason: settlement.kind === 'unknown' ? settlement.reason : 'SUPERSEDED',
        });
      }
    } catch (error) {
      unknown += 1;
      results.push({
        sourceId: record.sourceId,
        bookId: record.bookId,
        sequence: record.sequence,
        operationId,
        outcome: 'unknown',
        reason: describeError(error),
      });
    }
  }

  const state: ReadingProgressDrainState = unknown > 0 ? 'unknown' : corrupt > 0 ? 'corrupt' : 'confirmed';
  return {
    state,
    confirmed,
    unknown,
    corrupt,
    records: results,
  };
}

export class ReadingProgressJournalDrain {
  private readonly journal: ReadingProgressDrainJournalPort;
  private readonly gateway: ReadingPositionSavePort;
  private readonly options?: ReadingProgressJournalDrainOptions;
  private drainedOnce: boolean = false;
  private inFlight: Promise<ReadingProgressJournalDrainResult> | undefined;

  constructor(
    journal: ReadingProgressDrainJournalPort,
    gateway: ReadingPositionSavePort,
    options?: ReadingProgressJournalDrainOptions,
  ) {
    this.journal = journal;
    this.gateway = gateway;
    this.options = options;
  }

  hasCompleted(): boolean {
    return this.drainedOnce;
  }

  async runOnce(): Promise<ReadingProgressJournalDrainResult> {
    if (this.drainedOnce) {
      return { state: 'confirmed', confirmed: 0, unknown: 0, corrupt: 0, records: [] };
    }
    if (this.inFlight !== undefined) {
      return this.inFlight;
    }
    const task = drainReadingProgressJournal(this.journal, this.gateway, this.options)
      .then((result): ReadingProgressJournalDrainResult => {
        if (result.state !== 'unknown') {
          this.drainedOnce = true;
        }
        return result;
      })
      .finally((): void => {
        if (this.inFlight === task) {
          this.inFlight = undefined;
        }
      });
    this.inFlight = task;
    return task;
  }
}
