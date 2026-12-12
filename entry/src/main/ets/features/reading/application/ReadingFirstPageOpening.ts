import { errorMessageOf } from '../../../common/ErrorMessage';
import type {
  LocalReadingAnchor, LocalReadingProgress, LocalReadingProgressState,
} from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingPositionContext } from '../../../common/reading/RemoteReadingPositionMigration';
import { readReadingWindowChapter, type ReadingChapterWindow, type ReadingSessionChapter } from './ReadingChapterWindow';
import type { CoreReadingLayout } from './ReadingMeasurementFacts';
import { prepareReadingChapterMeasurement, type ReadingChapterMeasurementProjection } from './ReadingMeasurementPipeline';
import type { ReadingParagraphBoundaryMode } from './ReadingParagraphProjection';
import type { ReaderProgressProducerHost, ReaderProgressProducerIntent } from './ReadingProgressCoordinator';
import type { ReadingSessionCommittedProgress } from './ReadingSessionContracts';
import type { ReadingSurfaceLayoutMap } from './ReadingSurfaceLayoutMap';

export interface ReaderFirstPageMeasurementLease {
  isCurrent: () => boolean;
  liveLayoutSignature: () => string;
  resumeSuperseded?: (measuredLayoutSignature: string) => boolean;
  remeasureFailedPage?: () => void;
  hasCurrentControlCandidate?: () => boolean;
  diagnose?: (error: Error) => void;
  fail: (error: Error) => void;
}

interface ReaderOrdinaryFirstPage {
  readonly kind: 'ordinary';
  present: () => Promise<void>;
}

interface ReaderDurableFirstPage {
  readonly kind: 'durable';
  persist: (isAdmitted: () => boolean) => Promise<ReadingSessionCommittedProgress>;
  matchesAnchor: (stored: ReadingSessionCommittedProgress) => boolean;
  admitSavedProgress: (stored: ReadingSessionCommittedProgress) => void;
  present: (stored: ReadingSessionCommittedProgress) => void;
}

export type ReaderFirstPagePlan = ReaderOrdinaryFirstPage | ReaderDurableFirstPage;

export const INITIAL_ANCHOR_MISMATCH = 'READING_INITIAL_PROGRESS_ANCHOR_MISMATCH';

export async function completeReaderFirstPage(
  lease: ReaderFirstPageMeasurementLease,
  prepare: (measuredLayoutSignature: string) => ReaderFirstPagePlan,
): Promise<void> {
  let measuredLayoutSignature = '';
  try {
    if (!lease.isCurrent()) return;
    measuredLayoutSignature = lease.liveLayoutSignature();
    const plan = prepare(measuredLayoutSignature);
    if (plan.kind === 'ordinary') {
      await plan.present();
      return;
    }
    if (!lease.isCurrent() || lease.resumeSuperseded?.(measuredLayoutSignature) === true) return;
    const layoutIsCurrent = (): boolean => measuredLayoutSignature === lease.liveLayoutSignature();
    const stored = await plan.persist((): boolean => lease.isCurrent() && layoutIsCurrent());
    if (!lease.isCurrent()) return;
    if (!plan.matchesAnchor(stored)) throw new Error(INITIAL_ANCHOR_MISMATCH);
    if (!layoutIsCurrent()) {
      plan.admitSavedProgress(stored);
      lease.resumeSuperseded?.(measuredLayoutSignature);
      return;
    }
    plan.present(stored);
  } catch (error) {
    const failure = error as Error;
    if (errorMessageOf(failure) !== INITIAL_ANCHOR_MISMATCH) {
      if (lease.resumeSuperseded?.(measuredLayoutSignature) === true) return;
      if (lease.remeasureFailedPage !== undefined && lease.isCurrent() && measuredLayoutSignature !== lease.liveLayoutSignature()) {
        lease.remeasureFailedPage();
        return;
      }
    }
    lease.diagnose?.(failure);
    if (lease.isCurrent() || lease.hasCurrentControlCandidate?.() === true) lease.fail(failure);
  }
}

export interface ReaderMeasuredProgressGateway {
  hasPendingSourceSwitch(): boolean;
  persistPresentedProgress(bookId: string, title: string | undefined, anchor: LocalReadingAnchor,
    layout: CoreReadingLayout, isAdmitted: () => boolean, transferOnHandoff?: boolean): Promise<ReadingSessionCommittedProgress>;
  persistCanonicalProgress(bookId: string, title: string | undefined, anchor: LocalReadingAnchor,
    layout: CoreReadingLayout, isAdmitted: () => boolean, transferOnHandoff?: boolean): Promise<ReadingSessionCommittedProgress>;
}

export async function persistReaderMeasuredProgress(
  currentGateway: () => ReaderMeasuredProgressGateway,
  bookId: string,
  title: string | undefined,
  anchor: LocalReadingAnchor,
  layout: CoreReadingLayout,
  isAdmitted: () => boolean,
  transferOnHandoff: boolean = true,
): Promise<ReadingSessionCommittedProgress> {
  const gateway = currentGateway();
  return gateway.hasPendingSourceSwitch() ?
    gateway.persistCanonicalProgress(bookId, title, anchor, layout, isAdmitted, transferOnHandoff) :
    gateway.persistPresentedProgress(bookId, title, anchor, layout, isAdmitted, transferOnHandoff);
}

export interface ReaderOrdinaryFirstPageReceipt {
  traceIfReaderCurrent: () => boolean;
  isPresentationCurrent: () => boolean;
  layoutIsCurrent: () => boolean;
  requestRemeasurement: () => void;
  ready: () => void;
  failed: (error: Error) => void;
}

export class ReaderOrdinaryFirstPagePersistence {
  private operation: Promise<void> | undefined = undefined;

  pending(): Promise<void> | undefined { return this.operation; }
  release(): void { this.operation = undefined; }

  async persist(
    producer: ReaderProgressProducerHost,
    capture: () => ReaderProgressProducerIntent,
    presentedTurn: boolean,
    receipt: ReaderOrdinaryFirstPageReceipt,
  ): Promise<void> {
    const intent = capture();
    const operation = producer.persistPresented(intent, INITIAL_ANCHOR_MISMATCH).then((): void => {
      if (!receipt.traceIfReaderCurrent()) return;
      if (!receipt.isPresentationCurrent()) return;
      if (!receipt.isPresentationCurrent() || presentedTurn) return;
      if (!receipt.layoutIsCurrent()) {
        receipt.requestRemeasurement();
        return;
      }
      receipt.ready();
    });
    this.operation = operation;
    await operation.catch((error: Error): void => receipt.failed(error));
  }
}

export interface ReadingChapterOpeningRequest {
  chapterIndex: number;
  refreshContent: boolean;
  restored: LocalReadingProgress | undefined;
  explicitContext: RemoteReadingPositionContext | undefined;
  prepared: ReadingPreparedChapterBody | undefined;
  layoutReady: Promise<void[]> | undefined;
}

interface ReadingPreparedChapterBody {
  chapter: ReadingSessionChapter;
  isCurrent: () => boolean;
}

interface ReadingChapterOpeningLease {
  isCurrent: () => boolean;
  contentCurrent: () => boolean;
  restartPreparedEntry: () => Promise<void>;
}

export type ReadingChapterPositionUpdate =
  | { kind: 'requested'; offset: number }
  | { kind: 'restored'; progress: LocalReadingProgressState };

export interface ReadingChapterOpeningHost {
  loadChapter: (context: RemoteReadingPositionContext | undefined) => Promise<ReadingSessionChapter>;
  chapterReady?: () => void;
  boundaryMode: () => ReadingParagraphBoundaryMode;
  confirmContentMetrics: (chapter: ReadingSessionChapter, map: ReadingSurfaceLayoutMap,
    current: () => boolean) => Promise<boolean>;
  applyPosition: (update: ReadingChapterPositionUpdate) => void;
  admit: (chapter: ReadingSessionChapter, layout: ReadingChapterMeasurementProjection) => void;
  fail: (error: Error) => Promise<void>;
}

export async function prepareReadingChapterOpening(
  request: ReadingChapterOpeningRequest,
  window: ReadingChapterWindow,
  lease: ReadingChapterOpeningLease,
  host: ReadingChapterOpeningHost,
): Promise<void> {
  const selectionHasContent = (): boolean => {
    if (!lease.isCurrent()) return false;
    if (!lease.contentCurrent()) throw new Error('READING_CONTENT_EPOCH_CHANGED');
    return true;
  };
  try {
    const restored = request.restored;
    const context: RemoteReadingPositionContext | undefined = request.explicitContext ??
      (restored?.bodyVersion !== undefined && restored.processingVersion !== undefined ?
        { bodyVersion: restored.bodyVersion, processingVersion: restored.processingVersion,
          anchors: [{ id: 'restored', offset: restored.chapterOffset }] } : undefined);
    const [chapter] = await Promise.all([
      (request.prepared === undefined ? readReadingWindowChapter(window, request.chapterIndex,
        (): Promise<ReadingSessionChapter> => host.loadChapter(context), request.refreshContent, context) :
        Promise.resolve(request.prepared.chapter))
        .then((loaded: ReadingSessionChapter): ReadingSessionChapter => {
          if (host.chapterReady !== undefined && lease.isCurrent()) host.chapterReady();
          return loaded;
        }),
      request.layoutReady,
    ]);
    if (!selectionHasContent()) return;
    if (request.prepared?.isCurrent() === false) return await lease.restartPreparedEntry();
    applyChapterPositionMigration(chapter, context, restored, host.applyPosition);
    const projection = await prepareReadingChapterMeasurement(chapter, host.boundaryMode,
      (): boolean => lease.isCurrent() && lease.contentCurrent());
    if (!await host.confirmContentMetrics(chapter, projection.map, lease.isCurrent)) return;
    if (!selectionHasContent()) return;
    if (request.prepared?.isCurrent() === false) return await lease.restartPreparedEntry();
    host.admit(chapter, projection);
  } catch (error) {
    await host.fail(error as Error);
  }
}

function applyChapterPositionMigration(
  chapter: ReadingSessionChapter,
  context: RemoteReadingPositionContext | undefined,
  restored: LocalReadingProgress | undefined,
  apply: (update: ReadingChapterPositionUpdate) => void,
): void {
  const migration = chapter.positionMigration;
  if (migration === undefined && context?.bodyVersion !== undefined &&
    (chapter.bodyVersion !== context.bodyVersion || chapter.processingVersion !== context.processingVersion)) {
    throw new Error('READING_POSITION_CONTEXT_STALE');
  }
  if (migration?.status !== 'committed' || context?.bodyVersion === undefined) return;
  if (migration.previousBodyVersion !== context.bodyVersion || migration.previousProcessingVersion !== context.processingVersion ||
    migration.bodyVersion !== chapter.bodyVersion || migration.processingVersion !== chapter.processingVersion) {
    throw new Error('READING_POSITION_MIGRATION_IDENTITY_MISMATCH');
  }
  for (const anchor of context.anchors) {
    const mapped = migration.anchors.find((item): boolean => item.id === anchor.id && item.previousOffset === anchor.offset);
    if (mapped === undefined) throw new Error('READING_POSITION_MIGRATION_ANCHOR_MISSING');
    if (anchor.id === 'requested') apply({ kind: 'requested', offset: mapped.offset });
    if (anchor.id === 'restored' && restored !== undefined) {
      apply({
        kind: 'restored',
        progress: {
          kind: 'restored',
          progress: {
            bookId: restored.bookId,
            chapterIndex: restored.chapterIndex,
            chapterOffset: mapped.offset,
            chapterProgress: restored.chapterProgress,
            updatedAt: restored.updatedAt,
            locationRevision: restored.locationRevision,
            bodyVersion: chapter.bodyVersion,
            processingVersion: chapter.processingVersion,
          },
        },
      });
    }
  }
}

interface ReadingChapterOpeningAnchor {
  offset: number;
  progress: number;
}

export function resolveReadingChapterOpeningAnchor(
  chapter: ReadingSessionChapter,
  map: ReadingSurfaceLayoutMap,
  progressState: LocalReadingProgressState | undefined,
  requestedOffset?: number,
  requestedProgress?: number,
): ReadingChapterOpeningAnchor {
  const restored = progressState?.kind === 'restored' && progressState.progress.chapterIndex === chapter.chapterIndex ?
    progressState.progress : undefined;
  if (requestedOffset === undefined && requestedProgress === undefined && restored === undefined) {
    return { offset: 0, progress: 0 };
  }
  const scalarCount = map.scalarCount();
  let requested = requestedOffset;
  if (requested === undefined && requestedProgress !== undefined) {
    const ratio = Number.isFinite(requestedProgress) ? Math.max(0, Math.min(1, requestedProgress)) : 0;
    requested = Math.round(ratio * scalarCount);
  }
  if (requested === undefined && restored !== undefined) {
    requested = restored.chapterOffset <= scalarCount ? restored.chapterOffset :
      Math.round(restored.chapterProgress * scalarCount);
  }
  const offset = Math.max(0, Math.min(lastVisibleReadingScalar(chapter.content, map), requested ?? 0));
  return { offset, progress: scalarCount === 0 ? 0 : offset / scalarCount };
}

export function lastVisibleReadingScalar(content: string, map: ReadingSurfaceLayoutMap): number {
  const scalarCount = map.scalarCount();
  if (map.residentEnd() < scalarCount) return scalarCount - 1;
  for (let scalar = map.residentEnd() - 1; scalar >= map.residentStart(); scalar -= 1) {
    const startUtf16 = map.utf16ForScalar(scalar);
    const endUtf16 = map.utf16ForScalar(scalar + 1);
    if (content.substring(startUtf16, endUtf16).trim().length > 0) return scalar;
  }
  return map.residentStart() - 1;
}
