import fileIo from '@ohos.file.fs';
import type { BusinessError } from '@ohos.base';
import { quarantineCorruptSnapshotFile } from '../../../app/ReaderAtomicSnapshotFile';
import type { LocalReadingAnchor, LocalReadingLayout, LocalReadingProgress, LocalReadingProgressState } from '../../../common/reading/LocalReadingFlowTypes';
import { readingLocationLayoutError, type RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import { sha256Text } from '../../../platform/reading-resources/ReadingContentSha256';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { ReadingPositionGateway, type ReadingPositionSaveRequest, type ReadingProgressSettlement } from './ReadingPositionGateway';
import type { ReadingSessionProgressReceipt } from './ReadingSessionProgressOwner';

interface LegacyIntent {
  sequence: number;
  title?: string;
  anchor: LocalReadingAnchor;
  layout: LocalReadingLayout;
  baseline?: LocalReadingProgressState;
  writeDispatched: boolean;
  phase?: 'prepared' | 'dispatched';
  transactionId?: string;
}
interface LegacyRecord {
  sourceId: string;
  bookId: string;
  sequence: number;
  active?: LegacyIntent;
  tail?: LegacyIntent;
}
interface LegacyDocument { version: number; records: LegacyRecord[]; quarantined?: unknown[]; }
interface LegacyPredecessor {
  readonly expectedRevision?: string;
  readonly receiptRevision?: string;
  readonly readbackRevision?: string;
}
interface LegacyBookResult { sourceSwitchReceipt?: ReadingSessionProgressReceipt; failure?: Error; }
interface LegacyDrainPlan {
  books: Map<string, Promise<LegacyBookResult>>;
  completion: Promise<void>;
}

export interface ReadingLegacyProgressStorage {
  read(): Promise<string | undefined>;
  remove(): Promise<void>;
  quarantine(): Promise<void>;
}

export function readingLegacyProgressStorage(filesDir: string): ReadingLegacyProgressStorage {
  const path = `${filesDir}/reader-progress-pending-v1.json`;
  return {
    read: async (): Promise<string | undefined> => {
      try { return await fileIo.readText(path); }
      catch (error) { if ((error as BusinessError).code !== 13900002) throw error; return undefined; }
    },
    remove: async (): Promise<void> => {
      try { await fileIo.unlink(path); }
      catch (error) { if ((error as BusinessError).code !== 13900002) throw error; }
    },
    quarantine: (): Promise<void> => quarantineCorruptSnapshotFile(path, filesDir),
  };
}

function recordKey(record: LegacyRecord): string | undefined {
  if (typeof record?.sourceId !== 'string' || !record.sourceId.trim() ||
    typeof record.bookId !== 'string' || !record.bookId.trim()) return undefined;
  return JSON.stringify([record.sourceId, record.bookId]);
}

function validBaseline(baseline: LocalReadingProgressState | undefined, bookId: string): boolean {
  if (!baseline?.progressRevision || typeof baseline.progressRevision !== 'string') return false;
  if (baseline.kind === 'missing')
    return baseline.pendingRestoreUnverified === undefined || typeof baseline.pendingRestoreUnverified === 'boolean';
  if (baseline.kind !== 'restored' || baseline.progress?.bookId !== bookId) return false;
  const progress = baseline.progress;
  return Number.isSafeInteger(progress.chapterIndex) && progress.chapterIndex >= 0 &&
    Number.isSafeInteger(progress.chapterOffset) && progress.chapterOffset >= 0 &&
    Number.isFinite(progress.chapterProgress) && progress.chapterProgress >= 0 && progress.chapterProgress <= 1 &&
    Number.isSafeInteger(progress.updatedAt) && progress.updatedAt >= 0;
}

function validIntent(intent: LegacyIntent, seq: number, bookId: string): boolean {
  const anchor = intent?.anchor;
  return anchor !== undefined && anchor !== null && intent.layout !== undefined && intent.layout !== null &&
    Number.isSafeInteger(intent.sequence) && intent.sequence > 0 && intent.sequence <= seq &&
    Number.isSafeInteger(anchor.chapterIndex) && anchor.chapterIndex >= 0 &&
    Number.isSafeInteger(anchor.chapterOffset) && anchor.chapterOffset >= 0 &&
    Number.isFinite(anchor.chapterProgress) && anchor.chapterProgress >= 0 && anchor.chapterProgress <= 1 &&
    readingLocationLayoutError(intent.layout) === undefined &&
    (intent.title === undefined || typeof intent.title === 'string') &&
    typeof intent.writeDispatched === 'boolean' &&
    (intent.phase === undefined || intent.phase === (intent.writeDispatched ? 'dispatched' : 'prepared')) &&
    (intent.baseline === undefined ? !intent.writeDispatched :
      validBaseline(intent.baseline, bookId)) &&
    (intent.transactionId === undefined || (typeof intent.transactionId === 'string' && !!intent.transactionId.trim()));
}

function sameCoordinates(progress: LocalReadingProgress, anchor: LocalReadingAnchor): boolean {
  return progress.chapterIndex === anchor.chapterIndex && progress.chapterOffset === anchor.chapterOffset &&
    progress.chapterProgress === anchor.chapterProgress;
}

function matchesTarget(progress: LocalReadingProgress, anchor: LocalReadingAnchor): boolean {
  return sameCoordinates(progress, anchor) &&
    (anchor.bodyVersion === undefined || progress.bodyVersion === anchor.bodyVersion) &&
    (anchor.processingVersion === undefined || progress.processingVersion === anchor.processingVersion) &&
    (anchor.retainedProgressReceipt?.locationRevision === undefined ||
      progress.locationRevision === anchor.retainedProgressReceipt.locationRevision);
}

function hasReplacement(baseline: LocalReadingProgressState | undefined, current: LocalReadingProgressState): boolean {
  if (current.kind !== 'restored') return false;
  if (baseline?.kind === 'missing') return baseline.pendingRestoreUnverified !== true;
  const original = baseline?.kind === 'restored' ? baseline.progress : undefined;
  return original !== undefined && current.progress.updatedAt > original.updatedAt &&
    !sameCoordinates(current.progress, original);
}

function acknowledgedRevision(settlement: ReadingProgressSettlement): string | undefined {
  if (settlement.kind === 'committed') return settlement.progressRevision;
  throw settlement.error;
}

async function settle(position: ReadingPositionGateway, identity: RemoteReadingIdentity, intent: LegacyIntent,
  predecessor: LegacyPredecessor | undefined, book: LegacyBookResult, current: () => boolean):
  Promise<LegacyPredecessor | undefined> {
  const { anchor, layout, title, transactionId } = intent;
  const originalRevision = intent.baseline?.progressRevision;
  const inherited = originalRevision === undefined || originalRevision === predecessor?.expectedRevision ?
    predecessor?.receiptRevision : undefined;
  const capturedRevision = inherited ?? originalRevision;
  if (transactionId !== undefined) {
    // A dispatched source switch must replay its original CAS payload, even if
    // its committed receipt is now historical.
    let expected = originalRevision ?? inherited;
    if (expected === undefined) {
      const saved = await position.read(identity, current);
      if (saved.kind !== 'missing' || saved.pendingRestoreUnverified === true || !saved.progressRevision)
        throw new Error('READING_LEGACY_PROGRESS_BASELINE_UNPROVEN');
      expected = saved.progressRevision;
    }
    const stored = await position.write(identity, {
      chapterIndex: anchor.chapterIndex, chapterOffset: anchor.chapterOffset, chapterProgress: anchor.chapterProgress,
      expectedBodyVersion: anchor.bodyVersion, expectedProcessingVersion: anchor.processingVersion,
      expectedProgressRevision: expected,
    }, current, { anchor, layout, chapterTitle: title }, { canDispatch: current }, transactionId);
    book.sourceSwitchReceipt = { ...stored, sourceSwitchTransactionId: transactionId };
    return { expectedRevision: expected, receiptRevision: stored.progressRevision };
  }

  const operationId = `legacy-journal:${await sha256Text(JSON.stringify([identity.sourceId, identity.bookId, intent]))}`;
  const request: ReadingPositionSaveRequest = { identity, operationId, anchor, layout, chapterTitle: title, current };
  const receipt = await position.reconcileSave(request);
  if (receipt !== undefined)
    return { expectedRevision: originalRevision, receiptRevision: acknowledgedRevision(receipt) };

  const saved = await position.read(identity, current);
  if (!saved.progressRevision || (saved.kind === 'missing' && saved.pendingRestoreUnverified === true))
    throw new Error('READING_LEGACY_PROGRESS_REVISION_UNAVAILABLE');
  if (saved.kind === 'restored' && matchesTarget(saved.progress, anchor) &&
    saved.progress.bodyVersion === anchor.bodyVersion && saved.progress.processingVersion === anchor.processingVersion &&
    capturedRevision !== saved.progressRevision) {
    // A matching row settles this target but neither authorizes nor supersedes its tail.
    return { readbackRevision: saved.progressRevision };
  }
  // Never manufacture a CAS baseline for an old target over a different current row.
  if (capturedRevision === undefined && saved.kind === 'restored')
    throw new Error('READING_LEGACY_PROGRESS_BASELINE_UNPROVEN');
  if (capturedRevision !== undefined && capturedRevision !== saved.progressRevision) {
    // Core's revision includes its open epoch. A new revision alone cannot retire old bytes.
    if (inherited === undefined && predecessor?.readbackRevision !== saved.progressRevision &&
      hasReplacement(intent.baseline, saved)) return undefined;
    throw new Error('READING_LEGACY_PROGRESS_BASELINE_UNPROVEN');
  }
  const result = await position.save({ ...request, expectedProgressRevision: saved.progressRevision });
  return { expectedRevision: saved.progressRevision, receiptRevision: acknowledgedRevision(result) };
}

async function drainBook(runtime: ReadingGatewayRuntime, position: ReadingPositionGateway, record: LegacyRecord,
  current: () => boolean): Promise<LegacyBookResult> {
  const book: LegacyBookResult = {};
  const contentCurrent = runtime.readingEntryPreparations?.().captureContentValidity(record.sourceId, record.bookId);
  const valid = (): boolean => current() && contentCurrent?.() !== false;
  try {
    let predecessor: LegacyPredecessor | undefined;
    for (const intent of [record.active, record.tail]) {
      if (intent === undefined) continue;
      if (!valid()) throw new Error('READING_LEGACY_PROGRESS_RETIRED');
      predecessor = await settle(position, record, intent, predecessor, book, valid);
    }
    if (!valid()) throw new Error('READING_LEGACY_PROGRESS_RETIRED');
  } catch (error) {
    book.failure = error as Error;
  }
  return book;
}

async function prepareDrain(runtime: ReadingGatewayRuntime, storage: ReadingLegacyProgressStorage,
  current: () => boolean): Promise<LegacyDrainPlan | undefined> {
  if (!current()) return undefined;
  const raw = await storage.read();
  if (raw === undefined || !current()) return undefined;
  let document: LegacyDocument;
  try {
    document = JSON.parse(raw) as LegacyDocument;
    if (document?.version !== 1 || !Array.isArray(document.records)) throw new Error('READING_LEGACY_PROGRESS_DOCUMENT_INVALID');
  } catch (_) {
    if (current()) await storage.quarantine();
    return undefined;
  }
  const counts = new Map<string, number>();
  for (const record of document.records) {
    const key = recordKey(record);
    if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const position = new ReadingPositionGateway(runtime);
  const books = new Map<string, Promise<LegacyBookResult>>();
  let malformed = document.quarantined !== undefined &&
    (!Array.isArray(document.quarantined) || document.quarantined.length > 0);
  for (const record of document.records) {
    const key = recordKey(record);
    if (key === undefined || counts.get(key) !== 1 || !Number.isSafeInteger(record.sequence) || record.sequence < 1) {
      malformed = true;
      continue;
    }
    const active = record.active !== undefined && validIntent(record.active, record.sequence, record.bookId) ? record.active : undefined;
    const tail = record.tail !== undefined && validIntent(record.tail, record.sequence, record.bookId) &&
      (active === undefined || active.sequence < record.tail.sequence) ? record.tail : undefined;
    if (active !== record.active || tail !== record.tail || (active === undefined && tail === undefined)) malformed = true;
    if (active !== undefined || tail !== undefined)
      books.set(key, drainBook(runtime, position, { ...record, active, tail }, current));
  }
  // Each book owns its own Core work. Only file retirement requires all books to settle.
  const completion = Promise.all(Array.from(books.values())).then(async (results: LegacyBookResult[]): Promise<void> => {
    const deferred = results.find(result => result.failure !== undefined)?.failure;
    if (deferred !== undefined) throw deferred;
    if (!current()) return;
    if (malformed) await storage.quarantine();
    else await storage.remove();
  });
  return { books, completion };
}

/** The original bytes remain the retry input until all admitted entries are settled. */
export class ReadingLegacyProgressDrain {
  private readonly plan: Promise<LegacyDrainPlan | undefined>;
  readonly completion: Promise<void>;

  constructor(runtime: ReadingGatewayRuntime, storage: ReadingLegacyProgressStorage, current: () => boolean) {
    this.plan = prepareDrain(runtime, storage, current);
    this.completion = this.plan.then(plan => plan?.completion);
  }

  async forBook(sourceId: string, bookId: string): Promise<ReadingSessionProgressReceipt | undefined> {
    const plan = await this.plan;
    return (await plan?.books.get(JSON.stringify([sourceId, bookId])))?.sourceSwitchReceipt;
  }
}

/** One process-owner generation and its shared legacy-file drain. */
export class ReadingLegacyProgressRecovery {
  private activation: number = -1;
  private drain: ReadingLegacyProgressDrain | undefined;

  start(generation: number, runtime: ReadingGatewayRuntime, storage: ReadingLegacyProgressStorage,
    current: () => boolean, track: (task: Promise<void>) => Promise<void>,
    onError: (error: Error) => void): ReadingLegacyProgressDrain {
    if (this.activation !== generation) {
      this.activation = generation;
      const drain = new ReadingLegacyProgressDrain(runtime, storage, current);
      this.drain = drain;
      void track(drain.completion.catch(onError));
    }
    if (this.drain === undefined) throw new Error('READING_LEGACY_PROGRESS_DRAIN_UNAVAILABLE');
    return this.drain;
  }

  recover(generation: number, runtime: ReadingGatewayRuntime, storage: ReadingLegacyProgressStorage,
    current: () => boolean, track: (task: Promise<void>) => Promise<void>,
    onError: (error: Error) => void, sourceId?: string, bookId?: string): Promise<ReadingSessionProgressReceipt | undefined> {
    const drain = this.start(generation, runtime, storage, current, track, onError);
    if (sourceId === undefined || bookId === undefined) return Promise.resolve(undefined);
    return drain.forBook(sourceId, bookId)
      .then((receipt): ReadingSessionProgressReceipt | undefined => current() ? receipt : undefined)
      .catch((): undefined => undefined);
  }
}

export function drainLegacyReadingProgress(runtime: ReadingGatewayRuntime, storage: ReadingLegacyProgressStorage,
  current: () => boolean): Promise<void> {
  return new ReadingLegacyProgressDrain(runtime, storage, current).completion;
}
