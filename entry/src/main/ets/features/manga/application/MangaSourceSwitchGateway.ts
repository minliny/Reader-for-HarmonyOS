import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { BookRequestNotDispatchedError } from '../../../common/BookRequestTypes';
import type { JsonObject } from '@reader/core-harmony';
import type { ReadingGatewayRuntime } from '../../reading/application/ReadingGatewayRuntime';
import type { RemoteReadingSession, RemoteReadingTocEntry } from '../../../common/reading/ReadingFlowTypes';
import type { MangaFirstImageReceipt, MangaProgressState, MangaProgressToken } from '../../../common/MangaContracts';
import { MangaSessionGateway, MangaResourceGateway, type MangaResourcePage } from './MangaSession';
import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import { ReaderCoreRequestError, isReaderCoreTransactionPendingError } from '@reader/core-harmony';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { quarantineCorruptSnapshotFile, replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import {
  matchesLibraryActivation,
  readLibraryActivationState,
  type ReaderOperationRuntimePort,
} from '../../../common/ReaderRuntimeOwnerPort';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { isCurrentRuntimeRequestPort } from '../../../app/ReaderRuntimePort';
import type { RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';

export interface MangaSwitchProposal {
  fromSourceId: string;
  fromBookId: string;
  expectedFrom: MangaProgressToken;
  expectedTarget: MangaProgressToken;
  firstImage: MangaFirstImageReceipt;
  targetPageOrdinal: number;
  chapterTitle: string;
  mapping: 'approximate';
}
/** A catalog choice is needed, not a shelf/progress mutation or confirmation. */
export class MangaSwitchChapterSelectionRequired extends Error {
  readonly code: string = 'MANGA_SWITCH_CHAPTER_SELECTION_REQUIRED';
  readonly targetSession: RemoteReadingSession;
  readonly fromSourceId: string;
  readonly fromBookId: string;
  readonly expectedFrom: MangaProgressToken;
  readonly currentChapterTitle: string;
  readonly reason: 'missing' | 'ambiguous';

  constructor(fromSourceId: string, fromBookId: string, targetSession: RemoteReadingSession,
    expectedFrom: MangaProgressToken, currentChapterTitle: string, reason: 'missing' | 'ambiguous') {
    super('请选择目标章节继续换源');
    this.name = 'MangaSwitchChapterSelectionRequired';
    this.fromSourceId = fromSourceId; this.fromBookId = fromBookId; this.targetSession = targetSession;
    this.expectedFrom = { epoch: expectedFrom.epoch, revision: expectedFrom.revision }; this.currentChapterTitle = currentChapterTitle; this.reason = reason;
  }
}

export const MANGA_SWITCH_RECEIPT_CAPABILITY = 'manga.sourceSwitch.receipt.v1';
export interface MangaSwitchOperationId { operationId: string; sequence: number; }
export interface MangaSwitchReceiptBinding extends MangaSwitchOperationId { payloadFingerprint: string; }
export interface MangaSwitchCommitParams {
  fromSourceId: string;
  fromBookId: string;
  expectedFrom: MangaProgressToken;
  expectedTarget: MangaProgressToken;
  firstImage: MangaFirstImageReceipt;
  targetPageOrdinal: number;
  acceptApproximate: boolean;
}
interface MangaSwitchResult { mapping: string; progress: MangaProgressState; binding?: MangaSwitchReceiptBinding; }
interface MangaSwitchQuery { head: MangaSwitchReceiptBinding | null; receipt: MangaSwitchResult | null; }

function mangaSwitchCommitParams(proposal: MangaSwitchProposal): MangaSwitchCommitParams {
  if (proposal.targetPageOrdinal !== 0) throw new BookRequestNotDispatchedError('MANGA_SWITCH_LANDING_INVALID');
  return { fromSourceId: proposal.fromSourceId, fromBookId: proposal.fromBookId,
    expectedFrom: proposal.expectedFrom, expectedTarget: proposal.expectedTarget, firstImage: proposal.firstImage,
    targetPageOrdinal: proposal.targetPageOrdinal, acceptApproximate: true };
}

export class MangaSourceSwitchGateway {
  private readonly runtime: ReadingGatewayRuntime;
  constructor(runtime: ReadingGatewayRuntime) { this.runtime = runtime; }

  async prepare(fromSourceId: string, fromBookId: string, target: RemoteReadingSession,
    currentChapterTitle: string, _currentChapterIndex: number, current: () => boolean): Promise<MangaSwitchProposal> {
    this.assertTarget(target, current);
    const sessions = new MangaSessionGateway(this.runtime);
    const previous = await sessions.progress(fromSourceId, fromBookId, current);
    // Core supplies the readable catalog. Only one exact title is reliable;
    // unlike a novel probe, a manga switch must never fall back to an index.
    const title = currentChapterTitle.trim();
    const titles = this.readable(target).filter(row => title.length > 0 && row.title.trim() === title);
    if (titles.length !== 1) throw new MangaSwitchChapterSelectionRequired(fromSourceId, fromBookId,
      target, previous.token, currentChapterTitle, titles.length === 0 ? 'missing' : 'ambiguous');
    return this.prepareEntry(fromSourceId, fromBookId, target, titles[0], previous, current);
  }

  /** An explicit selection from the existing directory is authoritative.
   * Keep the original switch observation when supplied; do not silently use
   * a newer reading position after the user has left the source picker. */
  async prepareSelected(fromSourceId: string, fromBookId: string, target: RemoteReadingSession,
    targetChapterIndex: number, current: () => boolean, expectedFrom?: MangaProgressToken,
    directoryTargetProof?: ReaderDirectoryTargetProof): Promise<MangaSwitchProposal> {
    this.assertTarget(target, current);
    if (!Number.isSafeInteger(targetChapterIndex) || targetChapterIndex < 0) throw new Error('MANGA_SWITCH_SELECTED_CHAPTER_INVALID');
    const selected = this.readable(target).filter(row => row.index === targetChapterIndex);
    if (selected.length !== 1) throw new Error('MANGA_SWITCH_SELECTED_CHAPTER_INVALID');
    const previous = await new MangaSessionGateway(this.runtime).progress(fromSourceId, fromBookId, current);
    if (expectedFrom !== undefined && (previous.token.epoch !== expectedFrom.epoch || previous.token.revision !== expectedFrom.revision)) throw new Error('MANGA_SWITCH_PROGRESS_CHANGED');
    return this.prepareEntry(fromSourceId, fromBookId, target, selected[0], previous, current, directoryTargetProof);
  }

  private async prepareEntry(fromSourceId: string, fromBookId: string, target: RemoteReadingSession,
    entry: RemoteReadingTocEntry, previous: MangaProgressState, current: () => boolean,
    directoryTargetProof?: ReaderDirectoryTargetProof): Promise<MangaSwitchProposal> {
    const sessions = new MangaSessionGateway(this.runtime);
    let chapter = await sessions.chapter(target.identity.sourceId, target.identity.bookId, entry.index, 'cacheFirst', current,
      undefined, undefined, undefined, directoryTargetProof);
    if (chapter.manifest.sourceRuleVersion !== target.sourceVersion) throw new Error('MANGA_SWITCH_SOURCE_CHANGED');
    if (chapter.manifest.chapter.chapterId !== entry.url) throw new Error('MANGA_SWITCH_CATALOG_CHANGED');
    const targetProgress = await sessions.progress(target.identity.sourceId, target.identity.bookId, current);
    const resources = new MangaResourceGateway(this.runtime);
    const loadFirstForChapter = async (resolvedChapter: typeof chapter): Promise<Awaited<ReturnType<MangaResourceGateway['loadPage']>>> => {
      const first = resolvedChapter.manifest.pages[0];
      const binding = resolvedChapter.resources.find(row => row.resourceRef === first.resourceRef)?.request;
      const page: MangaResourcePage = { url: binding?.url ?? first.resourceRef, requestRule: binding?.requestRule,
        referrer: binding?.referrer, headers: binding?.headers, resourceRef: first.resourceRef };
      return resources.loadPage({ sourceId: target.identity.sourceId, bookId: target.identity.bookId,
        sourceRuleVersion: resolvedChapter.manifest.sourceRuleVersion, decodeRevision: resolvedChapter.manifest.decodeRevision,
        chapterIndex: entry.index, chapterUrl: resolvedChapter.manifest.chapter.chapterId,
        contentVersion: resolvedChapter.manifest.manifestVersion },
        page, binding !== undefined, current, 0);
    };
    let image: Awaited<ReturnType<MangaResourceGateway['loadPage']>>;
    try {
      image = await loadFirstForChapter(chapter);
    } catch (error) {
      if (!current() || !chapter.cached ||
        chapter.resources.some(row => row.resourceRef === chapter.manifest.pages[0].resourceRef) ||
        chapter.manifest.sourceRuleVersion !== target.sourceVersion) {
        throw error;
      }
      chapter = await sessions.chapter(target.identity.sourceId, target.identity.bookId, entry.index, 'refresh', current,
        chapter.manifest.manifestVersion, undefined, undefined, directoryTargetProof);
      if (chapter.manifest.sourceRuleVersion !== target.sourceVersion) throw new Error('MANGA_SWITCH_SOURCE_CHANGED');
      if (chapter.manifest.chapter.chapterId !== entry.url) throw new Error('MANGA_SWITCH_CATALOG_CHANGED');
      image = await loadFirstForChapter(chapter);
    }
    const first = chapter.manifest.pages[0];
    try {
      if (!current()) throw new Error('MANGA_SWITCH_CANCELLED');
      return { fromSourceId, fromBookId, expectedFrom: previous.token, expectedTarget: targetProgress.token,
        firstImage: { chapter: chapter.manifest.chapter, chapterIndex: entry.index,
          manifestVersion: chapter.manifest.manifestVersion, sourceRuleVersion: chapter.manifest.sourceRuleVersion,
          decodeRevision: chapter.manifest.decodeRevision, pageId: first.pageId, resourceRef: first.resourceRef,
          imageRevision: image.revision, width: image.width, height: image.height },
        targetPageOrdinal: 0, chapterTitle: entry.title, mapping: 'approximate' };
    } finally { resources.release(image); }
  }

  private readable(target: RemoteReadingSession): RemoteReadingTocEntry[] {
    return target.entries.filter(row => row.navigable !== false && row.url.trim().length > 0 &&
      Number.isSafeInteger(row.index) && row.index >= 0);
  }
  private assertTarget(target: RemoteReadingSession, current: () => boolean): void {
    if (!current()) throw new Error('MANGA_SWITCH_CANCELLED');
    if (target.contentKind !== 'manga') throw new Error('MANGA_SWITCH_INVALID');
  }

  async commitSaved(params: MangaSwitchCommitParams, operation: MangaSwitchOperationId,
    current: () => boolean, onDispatch?: () => void): Promise<MangaSwitchResult> {
    if (!current()) throw new BookRequestNotDispatchedError('MANGA_SWITCH_CANCELLED');
    const result = await this.runtime.request('manga.sourceSwitch.commit.v2',
      this.operationParams(params, operation), { canDispatch: current, canContinue: current, onDispatch });
    onDispatch?.();
    return this.requireResult(result.data as unknown as MangaSwitchResult, params, operation);
  }

  async readHead(current: () => boolean): Promise<number> {
    return (await this.queryOperation({}, current)).head?.sequence ?? 0;
  }

  async queryOperationReceipt(params: MangaSwitchCommitParams, operation: MangaSwitchOperationId,
    current: () => boolean): Promise<{ head: MangaSwitchReceiptBinding | null; receipt: MangaSwitchResult | undefined }> {
    const query = await this.queryOperation({ operationId: operation.operationId, expected: this.operationParams(params, operation) }, current);
    if (query.receipt === null) return { head: query.head, receipt: undefined };
    const receipt = this.requireResult(query.receipt, params, operation);
    if (query.head === null || query.head.sequence < operation.sequence ||
      (query.head.sequence === operation.sequence && (query.head.operationId !== operation.operationId ||
        query.head.payloadFingerprint !== receipt.binding?.payloadFingerprint))) throw new Error('MANGA_SWITCH_RECEIPT_INVALID');
    return { head: query.head, receipt };
  }

  async readReceipt(params: MangaSwitchCommitParams, operation: MangaSwitchOperationId,
    current: () => boolean): Promise<MangaSwitchResult | undefined> {
    return (await this.queryOperationReceipt(params, operation, current)).receipt;
  }

  private async queryOperation(params: JsonObject, current: () => boolean): Promise<MangaSwitchQuery> {
    if (!current()) throw new Error('MANGA_SWITCH_CANCELLED');
    const result = await this.runtime.request('manga.sourceSwitch.operation.query.v1', params,
      { canDispatch: current, canContinue: current, shouldCancel: (): boolean => !current() });
    const query = result.data as unknown as MangaSwitchQuery;
    if (!current() || (query?.head !== null && !this.validBinding(query?.head)) || query?.receipt === undefined)
      throw new Error('MANGA_SWITCH_RECEIPT_INVALID');
    return query;
  }

  private operationParams(params: MangaSwitchCommitParams, operation: MangaSwitchOperationId): JsonObject {
    return { fromSourceId: params.fromSourceId, fromBookId: params.fromBookId,
      expectedFrom: params.expectedFrom as unknown as JsonObject, expectedTarget: params.expectedTarget as unknown as JsonObject,
      firstImage: params.firstImage as unknown as JsonObject, targetPageOrdinal: params.targetPageOrdinal,
      acceptApproximate: params.acceptApproximate, operationId: operation.operationId, sequence: operation.sequence };
  }

  private validBinding(binding: MangaSwitchReceiptBinding | undefined): boolean {
    return binding !== undefined && typeof binding?.operationId === 'string' && binding.operationId.length > 0 &&
      Number.isSafeInteger(binding.sequence) && binding.sequence > 0 && typeof binding.payloadFingerprint === 'string' &&
      /^[0-9a-f]{64}$/.test(binding.payloadFingerprint);
  }

  private requireResult(data: MangaSwitchResult, params: MangaSwitchCommitParams, operation: MangaSwitchOperationId): MangaSwitchResult {
    if ((!this.validBinding(data?.binding) || data.binding?.operationId !== operation.operationId ||
      data.binding.sequence !== operation.sequence)) throw new Error('MANGA_SWITCH_RECEIPT_INVALID');
    const location = data?.progress?.location;
    if (data?.mapping !== 'approximate' || location?.kind !== 'manga' ||
      location.chapter?.sourceId !== params.firstImage.chapter.sourceId || location.chapter.bookId !== params.firstImage.chapter.bookId ||
      location.chapter.chapterId !== params.firstImage.chapter.chapterId || location.manifestVersion !== params.firstImage.manifestVersion ||
      location.pageId !== params.firstImage.pageId || location.pageOrdinalFallback !== 0 || location.x !== 0 || location.y !== 0 ||
      data.progress.token?.epoch !== params.expectedTarget.epoch || data.progress.token.revision !== params.expectedTarget.revision + 1 ||
      location.progressRevision !== data.progress.token.revision) throw new Error('MANGA_SWITCH_RECEIPT_INVALID');
    return data;
  }
}

interface MangaOriginalRequest {
  version: number;
  operationId: string;
  sequence?: number;
  libraryId?: string;
  writerInstanceId?: string;
  phase?: 'prepared' | 'dispatching' | 'rejected';
  params: MangaSwitchCommitParams;
}
export interface MangaSwitchRecoveryItem {
  operationId: string;
  fact: 'unknown' | 'unsupported' | 'confirmed' | 'cleanupPending' | 'rejected';
  canReplay?: boolean;
}
export class MangaSwitchRecoveryError extends Error {
  readonly confirmed: boolean;
  readonly reconcile?: () => Promise<boolean>;
  constructor(message: string, confirmed: boolean = false, reconcile?: () => Promise<boolean>) {
    super(message); this.confirmed = confirmed; this.reconcile = reconcile;
  }
}

/** New writes use Core's atomic switch and exact receipt. The file is read only for old recovery. */
export class MangaSwitchOperations {
  private readonly legacyWrites = new AsyncSerialLane();
  private readonly rejectedOperationIds = new Set<string>();
  private readonly runtime: ReaderRuntimeOwner;
  private readonly gateway: MangaSourceSwitchGateway;
  constructor(runtime: ReaderRuntimeOwner) { this.runtime = runtime; this.gateway = new MangaSourceSwitchGateway(runtime); }

  async commit(proposal: MangaSwitchProposal, admitted: () => boolean): Promise<void> {
    const current = (): boolean => this.current() && admitted();
    if (!current()) throw new BookRequestNotDispatchedError('MANGA_SWITCH_CANCELLED');
    if (!this.runtime.supportsCoreCapability(MANGA_SWITCH_RECEIPT_CAPABILITY))
      throw new BookRequestNotDispatchedError('MANGA_SWITCH_RECEIPT_REQUIRED');
    const params = JSON.parse(JSON.stringify(mangaSwitchCommitParams(proposal))) as MangaSwitchCommitParams;
    return this.legacyWrites.enqueue(async (): Promise<void> => {
      if (!current()) throw new BookRequestNotDispatchedError('MANGA_SWITCH_CANCELLED');
      const existing = await this.load();
      if (existing.some(record => record.sequence !== undefined)) {
        throw new MangaSwitchRecoveryError('已有未确认的漫画换源请求，请先核对原操作');
      }
      let libraryId: string | undefined;
      let writerInstanceId: string | undefined;
      const port = this.runtime as unknown as ReaderOperationRuntimePort;
      if (port.readLibraryBackupIdentity !== undefined) {
        const activation = await readLibraryActivationState(port);
        if (activation.status !== 'ok' || activation.identity === undefined) {
          throw new BookRequestNotDispatchedError('MANGA_SWITCH_PERSIST_FAILED');
        }
        libraryId = activation.identity.libraryId;
        writerInstanceId = activation.identity.writerInstanceId;
      }
      // The receipt sequence is global in Core. A racing book may claim the next
      // sequence first. Only a Core non-execution receipt permits another ID.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        let sequence: number;
        try { sequence = await this.gateway.readHead(current) + 1; }
        catch (_) { throw new BookRequestNotDispatchedError('MANGA_SWITCH_HEAD_UNAVAILABLE'); }
        if (!Number.isSafeInteger(sequence) || sequence < 1 || !current())
          throw new BookRequestNotDispatchedError('MANGA_SWITCH_CANCELLED');
        const operation: MangaSwitchOperationId = { operationId: `${util.generateRandomUUID()}/${sequence}`, sequence };
        const record: MangaOriginalRequest = {
          version: 1,
          operationId: operation.operationId,
          sequence: operation.sequence,
          phase: 'prepared',
          params,
        };
        if (libraryId !== undefined) record.libraryId = libraryId;
        if (writerInstanceId !== undefined) record.writerInstanceId = writerInstanceId;
        // Persist the full recoverable request BEFORE handing commit.v2 to transport.
        try {
          await this.save([...existing, record]);
        } catch (_) {
          throw new BookRequestNotDispatchedError('MANGA_SWITCH_PERSIST_FAILED');
        }
        if (!current()) {
          try {
            await this.removeIntentById(operation.operationId);
          } catch (_) {
            await this.markIntentRejected(operation.operationId);
            throw new MangaSwitchRecoveryError('漫画换源已取消，原请求尚未清理', false,
              this.cleanupOnlyReconcile(operation.operationId));
          }
          throw new BookRequestNotDispatchedError('MANGA_SWITCH_CANCELLED');
        }
        let dispatched = false;
        try {
          await this.gateway.commitSaved(params, operation, current, (): void => { dispatched = true; });
          try { await this.removeIntentById(operation.operationId); }
          catch (_) { throw new MangaSwitchRecoveryError('漫画换源已保存，原请求尚未清理', true); }
          return;
        } catch (error) {
          if (error instanceof MangaSwitchRecoveryError && error.confirmed) throw error;
          if (error instanceof ReaderCoreRequestError && error.event.error.details?.['nonExecution'] === true &&
            error.event.error.details?.['domain'] === 'mangaSourceSwitch' &&
            error.event.error.details?.['reason'] === 'sequence_conflict') {
            try { await this.removeIntentById(operation.operationId); }
            catch (_) {
              await this.markIntentRejected(operation.operationId);
              throw new MangaSwitchRecoveryError('漫画换源序号冲突，原请求尚未清理', false,
                this.cleanupOnlyReconcile(operation.operationId));
            }
            continue;
          }
          if (!dispatched || error instanceof BookRequestNotDispatchedError || isReaderCoreTransactionPendingError(error) ||
            this.isDeterministicNonExecutionRejection(error)) {
            try {
              await this.removeIntentById(operation.operationId);
            } catch (_) {
              await this.markIntentRejected(operation.operationId);
              throw new MangaSwitchRecoveryError('漫画换源已拒绝，原请求尚未清理', false,
                this.cleanupOnlyReconcile(operation.operationId));
            }
            throw new BookRequestNotDispatchedError('MANGA_SWITCH_REJECTED');
          }
          // Upgrade to 'dispatching' ONLY once transport has actually received commit.v2.
          await this.markIntentDispatching(operation.operationId);
          const reconcileNow = async (): Promise<boolean> => {
            let result = await this.gateway.queryOperationReceipt(params, operation, (): boolean => this.current());
            if (result.receipt === undefined) {
              if (result.head !== null && result.head.sequence >= operation.sequence) {
                // Core reads the receipt before reading the head; re-query once to catch a racing commit.
                result = await this.gateway.queryOperationReceipt(params, operation, (): boolean => this.current());
                if (result.receipt !== undefined) {
                  try { await this.removeIntentById(operation.operationId); }
                  catch (_) { throw new MangaSwitchRecoveryError('漫画换源已保存，原请求尚未清理', true); }
                  return true;
                }
                // Only exact head.sequence === operation.sequence with another operationId proves rejection.
                // When head.sequence > operation.sequence, Core's finite receipt window (8) may have evicted it.
                if (result.head !== null && result.head.sequence === operation.sequence &&
                  result.head.operationId !== operation.operationId) {
                  try {
                    await this.removeIntentById(operation.operationId);
                  } catch (_) {
                    await this.markIntentRejected(operation.operationId);
                    throw new MangaSwitchRecoveryError('原漫画换源流水已变更，原请求尚未清理', false,
                      this.cleanupOnlyReconcile(operation.operationId));
                  }
                  return false;
                }
              }
              throw new MangaSwitchRecoveryError('尚未取得 Core 回执，可稍后核对或从书架重新打开。');
            }
            try { await this.removeIntentById(operation.operationId); }
            catch (_) { throw new MangaSwitchRecoveryError('漫画换源已保存，原请求尚未清理', true); }
            return true;
          };
          const reconcile = (): Promise<boolean> => this.legacyWrites.enqueue(reconcileNow);
          let reconciled: boolean | undefined;
          try { reconciled = await reconcileNow(); } catch (reconcileError) {
            if (reconcileError instanceof MangaSwitchRecoveryError && reconcileError.confirmed) throw reconcileError;
            if (reconcileError instanceof MangaSwitchRecoveryError && reconcileError.reconcile !== undefined) throw reconcileError;
          }
          if (reconciled === true) return;
          if (reconciled === false) throw new BookRequestNotDispatchedError('MANGA_SWITCH_REJECTED');
          throw new MangaSwitchRecoveryError('漫画换源结果尚未确认，请核对原操作', false, reconcile);
        }
      }
      throw new BookRequestNotDispatchedError('MANGA_SWITCH_REJECTED');
    });
  }

  reconcile(identities: { from: RemoteReadingIdentity; target: RemoteReadingIdentity }): Promise<boolean> {
    return this.legacyWrites.enqueue(async (): Promise<boolean> => {
      const records = await this.load();
      const candidates = records.filter(record => record.params.fromSourceId === identities.from.sourceId &&
        record.params.fromBookId === identities.from.bookId && sameSourceBook(record.params.firstImage.chapter, identities.target));
      if (candidates.length > 1) throw new MangaSwitchRecoveryError('找到多条漫画换源请求，原记录已保留');
      if (candidates.length === 0) return false;
      return (await this.settle(candidates[0], records.filter(record => record !== candidates[0]))) === 'confirmed';
    });
  }

  inspectMangaRecovery(): Promise<MangaSwitchRecoveryItem[]> {
    return this.legacyWrites.enqueue(async (): Promise<MangaSwitchRecoveryItem[]> => {
      let records = await this.load();
      const outcomes: MangaSwitchRecoveryItem[] = [];
      for (const record of records.slice()) {
        const remaining = records.filter(item => item !== record);
        const result = await this.recovery(record, remaining);
        outcomes.push(result);
        if (result.fact === 'confirmed' || result.fact === 'rejected') records = remaining;
      }
      return outcomes;
    });
  }

  reconcileMangaRecovery(id: string): Promise<MangaSwitchRecoveryItem | undefined> {
    return this.legacyWrites.enqueue(async (): Promise<MangaSwitchRecoveryItem | undefined> => {
      const records = await this.load(), original = records.find(record => record.operationId === id);
      return original === undefined ? undefined : this.recovery(original, records.filter(record => record !== original), false);
    });
  }

  replayMangaRecovery(id: string): Promise<MangaSwitchRecoveryItem | undefined> {
    return this.legacyWrites.enqueue(async (): Promise<MangaSwitchRecoveryItem | undefined> => {
      const records = await this.load(), original = records.find(record => record.operationId === id);
      return original === undefined ? undefined : this.recovery(original, records.filter(record => record !== original), true);
    });
  }

  retryMangaRecovery(id: string): Promise<MangaSwitchRecoveryItem | undefined> {
    return this.replayMangaRecovery(id);
  }

  /** Explicitly discards a local unreplayable unknown recovery record after user confirmation.
   * Never dispatches any Core write. */
  discardMangaRecovery(operationId: string): Promise<boolean> {
    return this.legacyWrites.enqueue(async (): Promise<boolean> => {
      const records = await this.load();
      const target = records.find(record => record.operationId === operationId);
      if (target === undefined) return false;
      const canReplay = target.phase === 'dispatching' && !this.rejectedOperationIds.has(target.operationId);
      if (canReplay) {
        this.requireRuntime();
        if (target.sequence === undefined) {
          throw new MangaSwitchRecoveryError('漫画换源记录缺少 Core 回执标识，不可直接放弃');
        }
        if (!await this.matchesReplayActivation(target)) {
          throw new MangaSwitchRecoveryError('当前书库状态与原请求不符，不可直接放弃');
        }
        const query = await this.gateway.queryOperationReceipt(
          target.params,
          { operationId: target.operationId, sequence: target.sequence },
          (): boolean => this.current(),
        );
        if (query.receipt !== undefined) {
          throw new MangaSwitchRecoveryError('漫画换源已确认，原请求不可放弃', true);
        }
        if ((query.head?.sequence ?? 0) === target.sequence - 1) {
          throw new MangaSwitchRecoveryError('漫画换源仍可续发，请先核对或继续原请求');
        }
      }
      await this.removeIntentById(operationId);
      return true;
    });
  }

  private async recovery(original: MangaOriginalRequest, remaining: MangaOriginalRequest[], replay: boolean = false): Promise<MangaSwitchRecoveryItem> {
    const operationId = original.operationId;
    if (original.sequence === undefined) return { operationId, fact: 'unsupported' };
    try {
      await this.runtime.start();
      if (!this.runtime.supportsCoreCapability(MANGA_SWITCH_RECEIPT_CAPABILITY)) return { operationId, fact: 'unsupported' };
      const outcome = await this.settleWithReplayFlag(original, remaining, replay);
      return outcome.fact === 'unknown'
        ? { operationId, fact: 'unknown', canReplay: outcome.canReplay }
        : { operationId, fact: outcome.fact };
    } catch (error) {
      return error instanceof MangaSwitchRecoveryError && error.confirmed
        ? { operationId, fact: 'cleanupPending' }
        : { operationId, fact: 'unknown', canReplay: false };
    }
  }

  private isDeterministicNonExecutionRejection(error: unknown): boolean {
    return error instanceof ReaderCoreRequestError && (error.event.error.code === 'INVALID_PARAMS' ||
      (error.event.error.details?.['nonExecution'] === true && error.event.error.details?.['domain'] === 'mangaSourceSwitch'));
  }

  private async settle(original: MangaOriginalRequest, remaining: MangaOriginalRequest[],
    replay: boolean = false): Promise<'confirmed' | 'rejected'> {
    const outcome = await this.settleWithReplayFlag(original, remaining, replay);
    if (outcome.fact === 'unknown') {
      throw new MangaSwitchRecoveryError('漫画换源结果尚未确认，原请求已保留');
    }
    return outcome.fact;
  }

  private async settleWithReplayFlag(original: MangaOriginalRequest, remaining: MangaOriginalRequest[],
    replay: boolean = false): Promise<{ fact: 'confirmed' | 'rejected' | 'unknown'; canReplay: boolean }> {
    if (original.phase === 'rejected' || this.rejectedOperationIds.has(original.operationId)) {
      try { await this.removeIntentById(original.operationId); }
      catch (_) { throw new MangaSwitchRecoveryError('漫画换源已拒绝，原请求尚未清理'); }
      return { fact: 'rejected', canReplay: false };
    }
    if (original.sequence === undefined) throw new MangaSwitchRecoveryError('此漫画换源记录缺少 Core 回执标识，原记录已保留');
    const binding: MangaSwitchOperationId = { operationId: original.operationId, sequence: original.sequence };
    const current = (): boolean => this.current();
    let query = await this.gateway.queryOperationReceipt(original.params, binding, current);
    if (query.receipt === undefined && query.head !== null && query.head.sequence >= binding.sequence) {
      query = await this.gateway.queryOperationReceipt(original.params, binding, current);
      // Only exact head.sequence === binding.sequence with another operationId proves rejection.
      // When head.sequence > binding.sequence, Core's finite receipt window (8) may have evicted it.
      if (query.receipt === undefined && query.head !== null &&
        query.head.sequence === binding.sequence && query.head.operationId !== binding.operationId) {
        try { await this.removeIntentById(original.operationId); }
        catch (_) {
          await this.markIntentRejected(original.operationId);
          throw new MangaSwitchRecoveryError('原漫画换源流水已变更，原请求尚未清理');
        }
        return { fact: 'rejected', canReplay: false };
      }
    }
    let receipt = query.receipt;
    const replayAllowed = original.phase === 'dispatching' &&
      !this.rejectedOperationIds.has(original.operationId) &&
      await this.matchesReplayActivation(original) &&
      (query.head?.sequence ?? 0) === binding.sequence - 1;
    if (receipt === undefined && replay && replayAllowed) {
      try {
        await this.gateway.commitSaved(original.params, binding, current);
      } catch (error) {
        if (this.isDeterministicNonExecutionRejection(error)) {
          try {
            await this.save(remaining);
          } catch (saveError) {
            await this.markIntentRejected(original.operationId);
            throw saveError;
          }
          return { fact: 'rejected', canReplay: false };
        }
        throw error;
      }
      receipt = await this.gateway.readReceipt(original.params, binding, current);
    }
    if (receipt === undefined) {
      if (!replay) {
        return { fact: 'unknown', canReplay: replayAllowed };
      }
      return { fact: 'unknown', canReplay: false };
    }
    try { await this.save(remaining); }
    catch (_) { throw new MangaSwitchRecoveryError('漫画换源已保存，原请求尚未清理', true); }
    return { fact: 'confirmed', canReplay: false };
  }

  private async load(): Promise<MangaOriginalRequest[]> {
    this.requireRuntime();
    let text: string;
    try { text = await fileIo.readText(this.path()); }
    catch (error) {
      if ((error as Error & { code?: number }).code === 13900002) return [];
      throw new MangaSwitchRecoveryError('漫画换源原请求暂不可读');
    }
    this.requireRuntime();
    let records: MangaOriginalRequest[];
    try { records = JSON.parse(text) as MangaOriginalRequest[]; }
    catch (_) { throw new MangaSwitchRecoveryError('漫画换源原请求格式错误，原文件已保留'); }
    if (!Array.isArray(records) || records.some(record => !this.valid(record)) ||
      new Set(records.map(record => record.operationId)).size !== records.length ||
      records.filter(record => record.sequence !== undefined).length > 1)
      throw new MangaSwitchRecoveryError('漫画换源原请求校验失败，原文件已保留');
    const port = this.runtime as unknown as ReaderOperationRuntimePort;
    if (records.length > 0 && port.readLibraryBackupIdentity !== undefined) {
      const activation = await readLibraryActivationState(port);
      if (activation.status !== 'ok') {
        throw new MangaSwitchRecoveryError('图书馆状态校验尚未完成，原请求已保留');
      }
      const matched = records.filter((record: MangaOriginalRequest): boolean =>
        (record.libraryId === undefined && record.writerInstanceId === undefined) ||
        matchesLibraryActivation(record, activation) === 'match');
      if (matched.length === 0) {
        try {
          await quarantineCorruptSnapshotFile(this.path(), this.directory(), 'library-mismatch');
        } catch (_) {
          throw new MangaSwitchRecoveryError('漫画换源原请求隔离失败，原文件已保留');
        }
        return [];
      }
    }
    return records;
  }

  private async matchesReplayActivation(original: MangaOriginalRequest): Promise<boolean> {
    if (this.runtime.readLibraryBackupIdentity === undefined) return true;
    return matchesLibraryActivation(original, await readLibraryActivationState(this.runtime)) === 'match';
  }

  private valid(record: MangaOriginalRequest): boolean {
    const params = record?.params, image = params?.firstImage, target = image?.chapter;
    return record?.version === 1 && (record.phase === undefined || record.phase === 'prepared' || record.phase === 'dispatching' || record.phase === 'rejected') && typeof record.operationId === 'string' && record.operationId.length > 0 &&
      record.operationId.length <= 128 && (record.sequence === undefined || (Number.isSafeInteger(record.sequence) &&
        record.sequence > 0 && record.operationId.endsWith(`/${record.sequence}`))) &&
      params?.acceptApproximate === true && params.targetPageOrdinal === 0 &&
      [params.fromSourceId, params.fromBookId, target?.sourceId, target?.bookId, target?.chapterId, image?.manifestVersion,
        image?.sourceRuleVersion, image?.decodeRevision, image?.pageId, image?.resourceRef, image?.imageRevision]
        .every(value => typeof value === 'string' && value.length > 0) &&
      [params.expectedFrom?.epoch, params.expectedFrom?.revision, params.expectedTarget?.epoch, params.expectedTarget?.revision,
        image?.chapterIndex, image?.width, image?.height].every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
  }

  private current(): boolean { return isCurrentRuntimeRequestPort(this.runtime); }
  private requireRuntime(): void { if (!this.current()) throw new MangaSwitchRecoveryError('漫画换源服务已退役，原请求已保留'); }
  private directory(): string { return readerHostFilesDirectory(this.runtime.getUIAbilityContext().filesDir); }
  private path(): string { return `${this.directory()}/reader-manga-source-switch-intent-v1.json`; }
  private cleanupOnlyReconcile(operationId: string): () => Promise<boolean> {
    return (): Promise<boolean> => this.legacyWrites.enqueue(async (): Promise<boolean> => {
      await this.removeIntentById(operationId);
      // Cancelled, rejected, conflicted, or superseded intents are never confirmed commits.
      return false;
    });
  }

  private async removeIntentById(operationId: string): Promise<boolean> {
    const latest = await this.load();
    const filtered = latest.filter(record => record.operationId !== operationId);
    if (filtered.length === latest.length) return false;
    await this.save(filtered);
    this.rejectedOperationIds.delete(operationId);
    return true;
  }

  private async markIntentDispatching(operationId: string): Promise<void> {
    if (this.rejectedOperationIds.has(operationId)) return;
    try {
      const latest = await this.load();
      const updated = latest.map((record): MangaOriginalRequest =>
        record.operationId === operationId && record.phase !== 'rejected' ? { ...record, phase: 'dispatching' } : record);
      await this.save(updated);
    } catch (_) { /* Retain prepared record; never risk deleting or fabricating a replayable state. */ }
  }

  private async markIntentRejected(operationId: string): Promise<void> {
    this.rejectedOperationIds.add(operationId);
    try {
      const latest = await this.load();
      const updated = latest.map((record): MangaOriginalRequest =>
        record.operationId === operationId ? { ...record, phase: 'rejected' } : record);
      await this.save(updated);
    } catch (_) { /* Keep in-memory rejected guard; caller already surfaces MangaSwitchRecoveryError with cleanup-only reconcile. */ }
  }

  private async save(records: MangaOriginalRequest[]): Promise<void> {
    this.requireRuntime();
    await replaceReaderAtomicSnapshot(this.path(), this.directory(), JSON.stringify(records));
    this.requireRuntime();
  }
}

function sameSourceBook(left: RemoteReadingIdentity, right: RemoteReadingIdentity): boolean {
  return left.sourceId === right.sourceId && left.bookId === right.bookId;
}
