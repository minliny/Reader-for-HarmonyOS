import { needsChapterPayConfirmation } from '../../../common/reading/ChapterPayActionPolicy';
import { finishReadingImageClear, requestReadingMutation } from './ReadingMutationReceipt';
import type { CacheClearOperationIntentStore, ReadingOperationContext, ReadingOperationIntent, ReadingRecoveredOperation } from './ReadingLegacyOperationDrain';
import { BookRequestNotDispatchedError, type BookRequestOptions } from '../../../common/BookRequestTypes';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { diagnosticCodeOf } from '../../../common/ErrorMessage';
import {
  readingEntryPreparationsOf,
  readingImageResourcesOf,
  type ReadingBookAcquisitionPort,
  type ReadingEntryPreparationsPort,
  type ReadingGatewayImageCacheIdentity,
  type ReadingGatewayImageChapterIdentity,
  type ReadingImageClearScope,
  type ReadingImageResourcesPort,
  type RemoteReadingSession,
} from '../../../common/reading/ReadingFlowTypes';
import { MangaChapterPreparationCoordinator, MangaSessionGateway } from '../../manga/application/MangaSession';
import type { MangaChapterResult, MangaPreparedEntry } from '../../../common/MangaContracts';
import type { JsonObject, ReaderCoreResultEvent, ReaderCoreUpdateEvent, RequestOptions } from '@reader/core-harmony';
import type { LocalReadingDownloadState, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { ReadingSessionGateway } from './ReadingSessionGateway';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import type { ReadingSessionChapter, ReadingSessionImage } from './ReadingChapterWindow';
import { materializeReadingDocument } from './ReadingDocumentWindow';
import { remoteReadingDirectoryRow } from './RemoteReadingEvidence';
import { remoteReadingFailureKindOf } from '../../../common/reading/RemoteContentAdmission';
import type { CacheChapterStatus, RemoteReadingGatewayError } from '../../../common/reading/RemoteReadingContract';
import {
  normalizeReadingOfflineMaterializationError,
  ReadingOfflineMaterializationError,
  type ReadingOfflineMaterializationErrorCode,
} from '../../../platform/contracts/ReadingOfflineContract';

export class TextPrefetchSuspended extends Error {}

export function readingOfflineFailureReason(error: string | undefined): string {
  const text = error ?? '';
  if (text === 'storage_full') return '存储空间不足';
  const status = /\bHTTP(?:\s+status)?\s+([1-5][0-9]{2})\b/i.exec(text) ??
    /\bSOURCE_HTTP_FAILED\s*[:：]?\s*([1-5][0-9]{2})\b/i.exec(text) ??
    /\bstatus\s*[:：]?\s*([1-5][0-9]{2})\b/i.exec(text);
  if (status !== null) return `书源返回 HTTP ${status[1]}`;
  if (/SOURCE_DISABLED|SOURCE_UNAVAILABLE|SOURCE_NOT_FOUND|source_disabled|source_unavailable|source_not_found/i.test(text) ||
    text.includes('书源已停用或删除')) return '书源已停用或删除';
  if (/SOURCE_LOGIN_REQUIRED|SOURCE_LOGIN_CHECK_FAILED|SOURCE_AUTH_REQUIRED/i.test(text)) {
    return '书源需要登录或验证，请完成验证后重试';
  }
  if (text.includes('上次下载尚未取得 Core 完成回执') || /DownloadReceiptPending/i.test(text)) {
    return '上次下载尚未取得完成回执，请稍后重试';
  }
  switch (diagnosticCodeOf(text)) {
    case 'CANCELLED': return '下载已取消';
    case 'TIMEOUT': return '请求超时';
    case 'NO_SPACE': return '存储空间不足';
    case 'NETWORK': return '网络请求失败';
    case 'INVALID_DATA': return '正文或图片解析失败';
    default: return '正文或图片处理失败';
  }
}

export type DeepPrefetchOutcome = 'success' | 'failed' | 'throttled';

function isPrefetchCancellation(error: Error): boolean {
  const failure = error as Error & { code?: string; event?: { error: { code: string } } };
  return error instanceof BookRequestNotDispatchedError || failure.code === 'CANCELLED' ||
    failure.event?.error.code === 'CANCELLED' || /^Reader-Core request cancelled by caller: [0-9]+$/.test(error.message);
}

type OfflineRequestGuard = () => boolean;
export type ReadingOfflineProjectionFailureStage = 'status' | 'retention' | 'assembly' | 'image-files';
export type ReadingOfflineProjectionFailureObserver =
  (stage: ReadingOfflineProjectionFailureStage, error: unknown) => void;

type CacheChapterMaterializationLease = {
  manga?: MangaChapterResult;
  chapterIndex: number;
  token: string;
  hasImages?: boolean;
  materializationCompleted?: boolean;
};

interface SelectedChapterOutcome {
  state?: LocalReadingDownloadState;
  error?: string;
}

interface TextDownloadRangeOptions {
  isCurrent: OfflineRequestGuard;
  keepRange: OfflineRequestGuard;
  suspendWire?: OfflineRequestGuard;
  resumingPausedRange?: boolean;
  wantsChapter: (index: number) => boolean;
  onProgress: (indexes: number[]) => void;
  onBookChanged: () => void;
}

interface TextDownloadRangeResult {
  completed: Set<number>;
  failures: Map<number, string>;
}

interface TextDownloadRecovery {
  current: OfflineRequestGuard;
  previous: Map<number, CacheChapterStatus>;
  withdrawn?: Set<number>;
  legacySingle: boolean;
}

export type ReadingOfflineBookProgress = {
  processedChapters: number;
  completedChapters: number;
  cachedChapters: number;
  failedChapters: number;
  firstFailure?: { chapterIndex: number; reason: string };
  totalChapters: number;
  entries: LocalReadingTocEntry[];
};

interface TextPrefetchAvailability {
  cached: Set<number>;
  reserved: Set<number>;
}

type OfflineChapterProof = {
  identity: ReadingGatewayImageChapterIdentity;
  isCurrent: () => boolean;
};

const READER_OFFLINE_MANIFEST_CONCURRENCY = 8;
const READER_OFFLINE_CHAPTER_CONCURRENCY = 2;
const READER_OFFLINE_IMAGE_CONCURRENCY = 3;

/**
 * Feature orchestration over Core's existing durable download queue.
 *
 * This class deliberately owns no queue, retry counter, socket, or body
 * database. Core performs the exact half-open range transaction; the Host
 * validates and persists bounded image bytes before publishing its chapter
 * manifest. A body-only result remains `cached`, never falsely `completed`.
 */
export class ReadingOfflineGateway {
  private readonly runtime: ReadingGatewayRuntime;
  private readonly commands: ReadingGatewayRuntime;
  private readonly images: ReadingImageResourcesPort;
  private readonly preparations: ReadingEntryPreparationsPort;
  private backgroundWindow: ReadingOfflineGateway | undefined;
  private refreshedMangaSession?: RemoteReadingSession;

  private readonly clearIntents?: CacheClearOperationIntentStore;
  private readonly downloadOwned: boolean;
  private readonly backgroundWindowMode: boolean;
  private readonly downloadRequest?: ReadingGatewayRuntime['request'];

  constructor(runtime: ReadingGatewayRuntime, clearIntents?: CacheClearOperationIntentStore, downloadOwned: boolean = false,
    downloadRequest?: ReadingGatewayRuntime['request'], background: boolean = false) {
    this.downloadRequest = downloadRequest;
    this.runtime = runtime; this.clearIntents = clearIntents;
    this.images = readingImageResourcesOf(runtime);
    this.preparations = readingEntryPreparationsOf(runtime);
    this.downloadOwned = downloadOwned;
    this.backgroundWindowMode = background;
    const coordinator = background ? runtime.bookAcquisitions?.() : undefined;
    // Route only Core requests into the scheduler lane. Exact image resources
    // and their native lifetime still belong to the real runtime.
    this.commands = coordinator === undefined ? runtime : {
      bookAcquisitions: (): ReadingBookAcquisitionPort => coordinator,
      supportsCoreCapability: (capability: string): boolean => runtime.supportsCoreCapability?.(capability) === true,
      request: (method: string, params: JsonObject = {}, options: RequestOptions = {}): Promise<ReaderCoreResultEvent> =>
        coordinator.request(method, params, options, 'background'),
    };
  }

  async loadProjection(
    session: RemoteReadingSession,
    isCurrent?: OfflineRequestGuard,
  ): Promise<LocalReadingTocEntry[]> {
    return (await this.loadProjectionResult(session, isCurrent)).entries;
  }

  /** Text directories need durable body availability only. Manga completion
   * also requires its retained exact manifest and the existing Host files. */
  async loadDirectoryProjection(
    session: RemoteReadingSession,
    isCurrent?: OfflineRequestGuard,
    failureObserver?: ReadingOfflineProjectionFailureObserver,
  ): Promise<LocalReadingTocEntry[]> {
    return (await this.loadProjectionResult(session, isCurrent, undefined, session.contentKind === 'manga', failureObserver)).entries;
  }

  private async loadProjectionResult(
    session: RemoteReadingSession,
    isCurrent?: OfflineRequestGuard,
    proofs?: Map<string, OfflineChapterProof>,
    verifyImages: boolean = true,
    failureObserver?: ReadingOfflineProjectionFailureObserver,
  ): Promise<ReadingOfflineBookProgress> {
    let failureStage: ReadingOfflineProjectionFailureStage = 'status';
    try {
      // A mutation after an early worker finishes must invalidate the whole
      // returned projection, including its already checked chapters.
      const current = this.contentGuard(session, isCurrent);
      this.assertCurrent(current);
      const statuses = await this.loadCoreStatuses(session, current);
      const retained = new Map<string, string>();
      failureStage = 'retention';
      if (session.contentKind === 'manga') {
        const result = await this.backgroundRequest('manga.retention.list', {
          sourceId: session.identity.sourceId, bookId: session.identity.bookId,
        }, this.requestOptions(current));
        this.assertCurrent(current);
        if (!Array.isArray(result.data['retentions'])) throw new Error('manga retention projection is unavailable');
        for (const value of result.data['retentions'] as JsonObject[]) {
          const row = this.requireObject(value, 'manga.retention.list row');
          const chapter = this.requireObject(row['chapter'], 'manga retention chapter');
          if (chapter['sourceId'] !== session.identity.sourceId || chapter['bookId'] !== session.identity.bookId ||
            typeof chapter['chapterId'] !== 'string' || (chapter['chapterId'] as string).trim().length === 0 ||
            typeof row['manifestVersion'] !== 'string' || (row['manifestVersion'] as string).trim().length === 0 ||
            retained.has(chapter['chapterId'] as string)) throw new Error('manga retention identity changed');
          retained.set(chapter['chapterId'] as string, row['manifestVersion'] as string);
        }
      }
      failureStage = 'assembly';
    const statusByChapter = new Map<number, CacheChapterStatus>();
    for (const status of statuses) statusByChapter.set(status.index, status);
    const entries: LocalReadingTocEntry[] = [];
    const manifestChecks: number[] = [];
    const readableIndexes = new Set<number>();
    for (let position = 0; position < session.entries.length; position += 1) {
      const tocEntry = session.entries[position];
      if (tocEntry.navigable === false || tocEntry.url.trim().length === 0) {
        entries.push(remoteReadingDirectoryRow(tocEntry));
        continue;
      }
      readableIndexes.add(tocEntry.index);
      const status = statusByChapter.get(tocEntry.index);
      let state = status?.state ?? 'missing';
      // A failed/cancelled image step does not erase the confirmed text body.
      if (session.contentKind !== 'manga' && (status?.cachedBytes ?? 0) > 0 && state !== 'completed' && state !== 'paused') state = 'cached';
      if (session.contentKind === 'manga' && state === 'completed' &&
        retained.get(tocEntry.url) !== status?.mangaManifestVersion) state = 'cached';
      if (state === 'completed' && verifyImages) {
        manifestChecks.push(position);
      }
      entries.push(remoteReadingDirectoryRow(tocEntry, state));
    }
    failureStage = 'image-files';
    await this.forEachConcurrent(manifestChecks, READER_OFFLINE_MANIFEST_CONCURRENCY,
      async (position: number): Promise<void> => {
        this.assertCurrent(current);
        const entry = entries[position];
        if (session.contentKind === 'manga') {
          const version = statusByChapter.get(entry.index)?.mangaManifestVersion;
          let prepared: MangaPreparedEntry | null = null;
          if (version !== undefined) {
            try {
              prepared = await new MangaSessionGateway(this.commands).entry(session.identity.sourceId,
                session.identity.bookId, entry.index, current);
            } catch (_) { this.assertCurrent(current); }
          }
          const materialized = prepared !== null && prepared.chapter.manifest.manifestVersion === version &&
            await this.images.isOfflineImageChapterComplete({ sourceId: session.identity.sourceId,
              bookId: session.identity.bookId, chapterIndex: entry.index, chapterId: prepared.chapter.manifest.chapter.chapterId, contentVersion: version!,
              mangaDecodeRevision: prepared.chapter.manifest.decodeRevision }, true, current);
          this.assertCurrent(current);
          entry.downloadState = materialized ? 'completed' : 'cached';
          return;
        }
        const key = this.proofKey(session, entry.index);
        const saved = proofs?.get(key);
        const identity = saved !== undefined && saved.isCurrent() ? saved.identity :
          await this.currentChapterIdentity(session, position, current);
        this.assertCurrent(current);
        if (identity === undefined) {
          entry.downloadState = 'cached';
          return;
        }
        const materialized = await this.images.isOfflineImageChapterComplete(identity);
        this.assertCurrent(current);
        if (saved !== undefined && identity === saved.identity) this.assertCurrent(saved.isCurrent);
        // The map belongs only to this explicit download. Every use still
        // checks the exact manifest and resource files; no completion is cached.
        proofs?.set(key, { identity, isCurrent: current });
        entry.downloadState = materialized ? 'completed' : 'cached';
      });
    this.assertCurrent(current);
    const failures = statuses.filter(status => status.state === 'failed' && readableIndexes.has(status.index));
    const first = failures[0];
    return {
      processedChapters: 0,
      completedChapters: entries.filter(entry => entry.downloadState === 'completed').length,
      cachedChapters: entries.filter(entry => entry.downloadState === 'cached').length,
      failedChapters: failures.length,
      firstFailure: first === undefined ? undefined : {
        chapterIndex: first.index, reason: this.failureReason(first.lastError),
      },
      totalChapters: entries.filter(entry => entry.navigable !== false).length,
      entries,
    };
    } catch (error) {
      try { failureObserver?.(failureStage, error); } catch (_) { /* Diagnostics never alter the projection result. */ }
      throw error;
    }
  }

  private async currentChapterIdentity(
    session: RemoteReadingSession,
    position: number,
    current: OfflineRequestGuard,
  ): Promise<ReadingGatewayImageChapterIdentity | undefined> {
    // An older Core must never turn an unrecognized cacheOnly projection into
    // transport. Keep its body-only state until the exact read is supported.
    if (this.runtime.supportsCoreCapability?.('chapter.content.cacheOnly.v1') !== true) return undefined;
    const chapter = session.entries[position];
    this.assertCurrent(current);
    // Never use online loadChapter here: this is a read-only projection, even
    // when a body disappears after cache.book.status. Core enforces cacheOnly.
    const result = await this.backgroundRequest('chapter.content', {
      sourceId: session.identity.sourceId, bookId: session.identity.bookId,
      chapterIndex: chapter.index, chapterTitle: chapter.title, chapterUrl: chapter.url,
      cacheOnly: true,
    }, this.requestOptions(current));
    this.assertCurrent(current);
    if (result.data['sourceId'] !== session.identity.sourceId || result.data['bookId'] !== session.identity.bookId) {
      throw new Error('offline chapter projection returned a mismatched book identity');
    }
    const http = result.data['http'];
    let baseUrl = chapter.url;
    if (http !== undefined && http !== null) {
      const finalUrl = this.requireObject(http, 'chapter.content http')['finalUrl'];
      if (finalUrl !== undefined && finalUrl !== null) {
        if (typeof finalUrl !== 'string') throw new Error('chapter.content returned invalid finalUrl');
        baseUrl = finalUrl;
      }
    }
    // Use exactly the same canonical content/image identity as loadChapter and
    // markOfflineImageChapterComplete, including redirect base URL and geometry.
    const document = await materializeReadingDocument(result.data, session.identity.sourceId,
      baseUrl, current);
    this.assertCurrent(current);
    return { sourceId: session.identity.sourceId, bookId: session.identity.bookId,
      chapterIndex: chapter.index, contentVersion: document.contentVersion };
  }

  private contentGuard(session: RemoteReadingSession, isCurrent?: OfflineRequestGuard): OfflineRequestGuard {
    // Persistent downloads survive catalog/detail reads and navigation, while
    // the shared resource epoch still revokes real source/clear/restore writes.
    const contentCurrent = this.downloadOwned ?
      this.preparations.captureMangaImageContentValidity(session.identity.sourceId, session.identity.bookId) :
      this.preparations.captureContentValidity(session.identity.sourceId, session.identity.bookId);
    return (): boolean => isCurrent?.() !== false && contentCurrent();
  }

  private proofKey(session: RemoteReadingSession, chapterIndex: number): string {
    return JSON.stringify([session.identity.sourceId, session.identity.bookId, chapterIndex]);
  }

  private failureReason(error: string | undefined): string {
    return readingOfflineFailureReason(error);
  }

  /** Exact lease outcomes feed the download owner. Its final book refresh
   * reconciles paused, already queued and lease-free rows together. */
  async prefetchSelectedChapter(session: RemoteReadingSession, chapterIndex: number,
    isCurrent?: OfflineRequestGuard): Promise<ReadingOfflineBookProgress> {
    const current = this.contentGuard(session, isCurrent);
    const outcome: SelectedChapterOutcome = {};
    await this.materializeRange(session, chapterIndex, chapterIndex + 1, current, undefined, undefined, outcome, current);
    this.assertCurrent(current);
    const chapter = session.entries[chapterIndex];
    const state = outcome.state;
    const entries = state === undefined ? [] : [remoteReadingDirectoryRow(chapter, state)];
    return { entries, processedChapters: 1, completedChapters: state === 'completed' ? 1 : 0,
      cachedChapters: state === 'cached' ? 1 : 0, failedChapters: outcome.error === undefined ? 0 : 1,
      firstFailure: outcome.error === undefined ? undefined : { chapterIndex, reason: this.failureReason(outcome.error) }, totalChapters: 1 };
  }

  /** Core checkpoints the text range. Exact leases prove the completed offline download. */
  async prefetchTextRange(session: RemoteReadingSession, start: number, end: number,
    options: TextDownloadRangeOptions): Promise<TextDownloadRangeResult> {
    const current = this.contentGuard(session, options.isCurrent);
    this.assertRange(session, start, end);
    this.assertCurrent(current);
    const params = this.prefetchParams(session, start, end);
    params['progressEvents'] = true;
    const failures = new Map<number, string>();
    const entries = session.entries.slice(start, end);
    let sentToCore = false;
    let suspendedByGate = false;
    const ownsRange = (): boolean => current() && options.keepRange() &&
      (sentToCore || options.resumingPausedRange === true ? entries.some(entry => options.wantsChapter(entry.index)) :
        entries.every(entry => options.wantsChapter(entry.index)));
    const wire = await this.requestDownload('cache.book.prefetch', params, {
      ...this.requestOptions((): boolean => {
        if (!ownsRange()) return false;
        if (options.suspendWire?.() === true) suspendedByGate = true;
        return !suspendedByGate;
      }, 300000),
      onCoreAccepted: (): void => { sentToCore = true; },
      onUpdate: (event: ReaderCoreUpdateEvent): void => {
        if (!current()) return;
        const data = event.data;
        if (data['sourceId'] !== session.identity.sourceId || data['bookId'] !== session.identity.bookId) return;
        if (event.kind === 'bookChanged') {
          options.onBookChanged();
          return;
        }
        if (event.kind !== 'downloadProgress') return;
        const range = data['chapterRange'];
        if (!Array.isArray(range) || range.length !== 2 || range[0] !== start || range[1] !== end) return;
        const indexes: number[] = [];
        const acceptIndex = (value: unknown): value is number =>
          typeof value === 'number' && Number.isSafeInteger(value) && value >= start && value < end &&
          options.wantsChapter(value);
        const completed = data['completedIndexes'];
        if (Array.isArray(completed)) {
          for (const index of completed) if (acceptIndex(index)) indexes.push(index);
        }
        const failed = data['failed'];
        if (Array.isArray(failed)) {
          for (const value of failed) {
            if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
            const failure = value as JsonObject;
            const index = failure['chapterIndex'];
            if (!acceptIndex(index)) continue;
            const status = failure['httpStatus'];
            const code = failure['code'];
            failures.set(index, this.failureReason(typeof status === 'number' ? `HTTP ${status}` :
              typeof code === 'string' ? code : undefined));
            indexes.push(index);
          }
        }
        options.onProgress(indexes);
      },
    }).catch((error: Error): never => {
      if (current() && suspendedByGate && isPrefetchCancellation(error)) throw new TextPrefetchSuspended();
      throw error;
    });
    this.assertCurrent(current);
    const leases = this.assertPrefetchResult(wire, session, start, end);
    const completed = new Set<number>();
    let reportFailure: Error | undefined;
    await this.forEachConcurrent(leases, READER_OFFLINE_CHAPTER_CONCURRENCY, async (lease): Promise<void> => {
      try {
        this.assertCurrent(current);
        const index = lease.chapterIndex;
        if (!options.wantsChapter(index)) {
          if (lease.materializationCompleted !== true) await this.reportMaterialization(session, lease, 'failed', 'cancelled', true);
          return;
        }
        const ownsChapter = (): boolean => current() && options.wantsChapter(index);
        const error = await this.materializeChapter(session, lease, ownsChapter, undefined, true);
        if (ownsChapter()) {
          if (error === undefined) completed.add(index);
          else failures.set(index, this.failureReason(error));
          options.onProgress([index]);
        }
      } catch (error) {
        if (reportFailure === undefined) reportFailure = error as Error;
      }
    });
    if (reportFailure !== undefined) throw reportFailure;
    return { completed, failures };
  }

  /** Resume the physical handoff from Core's immutable exact text receipt. */
  async recoverTextRange(session: RemoteReadingSession, data: JsonObject, start: number, end: number,
    recovery: TextDownloadRecovery): Promise<void> {
    this.assertRange(session, start, end);
    const result: ReaderCoreResultEvent = { type: 'result', protocolVersion: 1, requestId: 0, data };
    const leases = this.assertPrefetchResult(result, session, start, end);
    for (const lease of leases) {
      this.assertCurrent(recovery.current);
      if (lease.materializationCompleted === true) continue;
      const previous = recovery.previous.get(lease.chapterIndex);
      const previousFailure = previous?.state === 'failed' ? previous.lastError : undefined;
      if (previous?.state === 'completed') {
        await this.reportMaterialization(session, lease, 'completed', undefined, true);
      } else if (previousFailure === 'storage_full' || previousFailure === 'cancelled' || previousFailure === 'host_materialization_failed') {
        await this.reportMaterialization(session, lease, 'failed', previousFailure, true);
      } else if (recovery.withdrawn?.has(lease.chapterIndex) === true) {
        await this.reportMaterialization(session, lease, 'failed', 'cancelled', true);
      } else {
        const legacyEvidenceNeeded = recovery.legacySingle && end === start + 1 && lease.hasImages === undefined;
        await this.materializeChapter(session, lease, recovery.current, undefined, true, legacyEvidenceNeeded);
      }
    }
  }

  private requestDownload(method: string, params: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
    return this.downloadRequest === undefined ? this.commands.request(method, params, options) :
      this.downloadRequest(method, params, options);
  }

  /** Explicit replacement only; the old selected download remains owned until
   * all new files are verified and Core completes the replacement transaction. */
  async updateMangaChapter(session: RemoteReadingSession, chapterIndex: number,
    isCurrent?: OfflineRequestGuard, evidence?: ReaderWriteEvidence): Promise<LocalReadingTocEntry[]> {
    if (session.contentKind !== 'manga') throw new Error('MANGA_UPDATE_REQUIRES_MANGA');
    const readable = session.entries.find(entry => entry.index === chapterIndex &&
      entry.navigable !== false && entry.url.trim().length > 0);
    if (readable === undefined) throw new Error('MANGA_UPDATE_REQUIRES_READABLE_CHAPTER');
    if (needsChapterPayConfirmation('manga', readable)) throw new Error('请先在阅读器确认购买该章节');
    const valid = this.preparations.captureContentValidity(session.identity.sourceId, session.identity.bookId);
    const current = (): boolean => isCurrent?.() !== false && valid();
    this.assertCurrent(current);
    const statuses = await this.loadCoreStatuses(session, current);
    if (statuses.some(status => status.index === chapterIndex && status.state === 'paused'))
      throw new Error('MANGA_DOWNLOAD_PAUSED_RESUME_REQUIRED');
    const refreshed = await new MangaSessionGateway(this.runtime).chapter(session.identity.sourceId,
      session.identity.bookId, chapterIndex, 'refresh', current);
    this.assertCurrent(current);
    if (refreshed.manifest.chapter.chapterId !== readable.url) throw new Error('MANGA_DOWNLOAD_CATALOG_CHANGED_REOPEN_REQUIRED');
    const materialized = await this.materializeRange(session, chapterIndex, chapterIndex + 1, current, undefined, evidence);
    return this.loadProjection(materialized, current);
  }

  /** Rolling reader work verifies only its requested window. A full directory
   * or explicit download still uses the complete projection above. */
  async prefetchWindow(session: RemoteReadingSession, startInclusive: number, endExclusive: number,
    isCurrent?: OfflineRequestGuard, canDispatch?: OfflineRequestGuard): Promise<ReadingOfflineBookProgress> {
    const gateway = this.backgroundWindow ??= new ReadingOfflineGateway(this.runtime, undefined, false, undefined, true);
    const current = gateway.contentGuard(session, isCurrent);
    this.assertRange(session, startInclusive, endExclusive);
    const proofs = new Map<string, OfflineChapterProof>();
    let availability: TextPrefetchAvailability | undefined;
    if (session.contentKind !== 'manga') {
      availability = await gateway.loadTextPrefetchAvailability(session, current);
      this.assertCurrent(current);
    }
    let materialized = session;
    let start = startInclusive;
    for (let index = start; index <= endExclusive; index += 1) {
      const skip = index < endExclusive &&
        (needsChapterPayConfirmation(session.contentKind ?? 'text', session.entries[index]) ||
          availability?.cached.has(index) === true || availability?.reserved.has(index) === true);
      if (!skip && index < endExclusive) continue;
      if (start < index) {
        materialized = await gateway.materializeRange(materialized, start, index, current, proofs, undefined, undefined, canDispatch);
      }
      start = index + 1;
    }
    const window = { ...materialized, entries: materialized.entries.slice(startInclusive, endExclusive) };
    return gateway.loadProjectionResult(window, current, proofs);
  }

  /** Only Core's body receipts open the low-water refill. Explicitly managed
   * queue entries are unavailable to this optional producer. */
  async loadTextPrefetchAvailability(session: RemoteReadingSession,
    isCurrent: OfflineRequestGuard): Promise<TextPrefetchAvailability> {
    const current = this.contentGuard(session, isCurrent);
    this.assertCurrent(current);
    const statuses = await this.loadCoreStatuses(session, current);
    this.assertCurrent(current);
    const cached = new Set<number>(), reserved = new Set<number>();
    for (const status of statuses) {
      if ((status.cachedBytes ?? 0) > 0) cached.add(status.index);
      if (status.state === 'queued' || status.state === 'inProgress' || status.state === 'paused' ||
        status.state === 'cancelled') reserved.add(status.index);
    }
    return { cached, reserved };
  }

  /** Deep cache fills use the ordinary cache-first body path. Image assets
   * and explicit download queue ownership remain with their original owners. */
  async prefetchTextChapter(session: RemoteReadingSession, chapterIndex: number,
    isCurrent: OfflineRequestGuard): Promise<LocalReadingTocEntry> {
    const current = this.contentGuard(session, isCurrent);
    const coordinator = this.runtime.bookAcquisitions?.();
    const entry = session.entries.find((candidate): boolean => candidate.index === chapterIndex);
    if (session.contentKind !== 'text' || session.identity.sourceId === 'local' || session.acquisitionMode !== 'online' ||
      coordinator === undefined || entry === undefined) throw new Error('READING_PREFETCH_TEXT_SCOPE_REQUIRED');
    const sourceVersion = await coordinator.currentSourceVersion(session.identity.sourceId);
    this.assertCurrent(current);
    if (sourceVersion === undefined || sourceVersion !== session.sourceVersion) throw new Error('READING_PREFETCH_SOURCE_CHANGED');
    const background: ReadingGatewayRuntime = {
      allowSourceContentCorrection: false,
      request: (method: string, params: JsonObject = {}, options: RequestOptions = {}): Promise<ReaderCoreResultEvent> =>
        coordinator.request(method, params, options, 'background'),
    };
    await ReadingSessionGateway.loadRemoteChapter(background, session, chapterIndex, current);
    this.assertCurrent(current);
    return { index: chapterIndex, title: entry.title, navigable: true, downloadState: 'cached' };
  }

  deepPrefetchFailure(error: Error): DeepPrefetchOutcome {
    const status = (error as RemoteReadingGatewayError).diagnostic?.httpStatus;
    return status === 429 || status === 403 || remoteReadingFailureKindOf(error) === 'SOURCE_AUTH_REQUIRED' ||
      /\bHTTP(?:\s+status)?\s+(?:403|429)\b|rate.?limit|too many requests|anti.?crawl|captcha|限流|反爬|验证码/i.test(error.message) ?
      'throttled' : 'failed';
  }

  private async materializeRange(session: RemoteReadingSession, startInclusive: number, endExclusive: number,
    current: OfflineRequestGuard, proofs?: Map<string, OfflineChapterProof>, evidence?: ReaderWriteEvidence,
    selected?: SelectedChapterOutcome, canDispatch?: OfflineRequestGuard): Promise<RemoteReadingSession> {
    this.assertCurrent(current);
    if (session.contentKind === 'manga') {
      const requestedSession = session;
      const coordinator = this.runtime.bookAcquisitions?.();
      if (coordinator !== undefined) {
        const version = await coordinator.currentSourceVersion(session.identity.sourceId);
        this.assertCurrent(current);
        const prior = this.refreshedMangaSession;
        if (prior !== undefined && prior.identity.sourceId === session.identity.sourceId &&
          prior.identity.bookId === session.identity.bookId && prior.sourceVersion === version) session = prior;
        if (version !== undefined && session.sourceVersion !== version) {
          const fresh = await ReadingSessionGateway.acquireRemoteSession(this.commands, { ...session.book, ...session.identity,
            detailUrl: session.detailUrl, sourceVersion: version, contentKind: 'manga', searchVariables: [] },
            { forceRefresh: true, isCurrent: current });
          this.assertCurrent(current);
          if (fresh.contentKind !== 'manga') throw new Error('MANGA_DOWNLOAD_KIND_CHANGED_REOPEN_REQUIRED');
          this.refreshedMangaSession = fresh;
          session = fresh;
        }
        // Reusing a refreshed catalog must also preserve every requested identity.
        for (const old of requestedSession.entries.filter(entry => entry.index >= startInclusive && entry.index < endExclusive)) {
          if (!session.entries.some(entry => entry.index === old.index && entry.url === old.url &&
            (old.navigable === false || entry.navigable !== false))) {
            throw new Error('MANGA_DOWNLOAD_CATALOG_CHANGED_REOPEN_REQUIRED');
          }
        }
      }
    }
    this.assertRange(session, startInclusive, endExclusive);
    this.assertCurrent(current);
    if (session.contentKind === 'manga' && this.runtime.supportsCoreCapability?.('manga.offline.v1') !== true) throw new Error('MANGA_OFFLINE_CORE_REQUIRED');
    if (!session.entries.some(entry => entry.index >= startInclusive && entry.index < endExclusive && entry.navigable !== false && entry.url.trim().length > 0)) {
      return session;
    }
    const params = this.prefetchParams(session, startInclusive, endExclusive);
    if (session.contentKind === 'manga') params['contentKind'] = 'manga';
    let dispatched = false;
    const options: BookRequestOptions = this.requestOptions(current, 300000);
    if (canDispatch !== undefined) options.canDispatch = canDispatch;
    if (evidence !== undefined) {
      options.onDispatch = (): void => { dispatched = true; evidence?.dispatched(); };
    }
    let result: ReaderCoreResultEvent;
    try {
      result = await this.requestDownload('cache.book.prefetch', params, options);
    } catch (error) {
      if (error instanceof BookRequestNotDispatchedError && dispatched) evidence?.rejectedBeforeExecution();
      throw error;
    }
    if (!dispatched) evidence?.dispatched();
    const materializations = this.assertPrefetchResult(result, session, startInclusive, endExclusive);
    evidence?.confirmed();
    if (session.contentKind === 'manga') {
      // Even cancellation must settle every lease returned by Core. Manga manual downloads reach this gateway one chapter at a time.
      let failure: Error | undefined;
      for (const lease of materializations) {
        if (failure !== undefined) {
          try { await this.reportMaterialization(session, lease, 'failed', 'cancelled'); }
          catch (error) { console.warn(`Manga lease settlement failed: ${diagnosticCodeOf((error as Error).message)}`); }
          continue;
        }
        try {
          await this.materializeManga(session, lease, current);
          if (selected !== undefined) selected.state = 'completed';
        } catch (error) { failure = error as Error; }
      }
      if (failure !== undefined) throw failure;
      return session;
    }
    let materializationError: Error | undefined;
    await this.forEachConcurrent(materializations, READER_OFFLINE_CHAPTER_CONCURRENCY,
      async (materialization: CacheChapterMaterializationLease): Promise<void> => {
        // Core already granted these leases. Even if the caller leaves, every
        // lease must reach its guarded materialization or cancellation report;
        // one rejected worker must not strand the unclaimed remainder.
        try {
          const failure = await this.materializeChapter(session, materialization, current, proofs);
          if (selected !== undefined) {
            selected.state = failure === undefined ? 'completed' : 'cached';
            selected.error = failure;
          }
        }
        catch (error) { if (materializationError === undefined) materializationError = error as Error; }
      });
    if (materializationError !== undefined) throw materializationError;
    this.assertCurrent(current);
    return session;
  }

  private async materializeManga(session: RemoteReadingSession, lease: CacheChapterMaterializationLease,
    isCurrent: OfflineRequestGuard): Promise<void> {
    try {
      this.assertCurrent(isCurrent);
      if (lease.manga === undefined) throw new Error('MANGA_OFFLINE_HOST_REQUIRED');
      const data = lease.manga;
      await MangaChapterPreparationCoordinator.forRuntime(this.runtime).prepareDownload(data, data.manifest.pages.length,
        (): boolean => isCurrent?.() !== false);
      this.assertCurrent(isCurrent);
    } catch (error) {
      const failure = normalizeReadingOfflineMaterializationError(error);
      await this.reportMaterialization(session, lease, 'failed', failure.code);
      throw failure;
    }
    await this.reportMaterialization(session, lease, 'completed');
  }

  private async materializeChapter(
    session: RemoteReadingSession,
    materialization: CacheChapterMaterializationLease,
    isCurrent?: OfflineRequestGuard,
    proofs?: Map<string, OfflineChapterProof>,
    acceptRetiredLease: boolean = false,
    legacyEvidenceNeeded: boolean = false,
  ): Promise<string | undefined> {
    const current = this.contentGuard(session, isCurrent);
    if (materialization.materializationCompleted === true) return undefined;
    if (session.contentKind !== 'manga' && materialization.hasImages === false) {
      await this.reportMaterialization(session, materialization, 'completed', undefined, acceptRetiredLease);
      this.assertCurrent(current);
      return undefined;
    }
    if (this.downloadOwned && materialization.hasImages !== true && !legacyEvidenceNeeded) {
      await this.reportMaterialization(session, materialization, 'failed', 'host_materialization_failed', acceptRetiredLease);
      return 'host_materialization_failed';
    }
    let identity: ReadingGatewayImageChapterIdentity | undefined = undefined;
    try {
      this.assertCurrent(current);
      // The Core lease already owns the installed body.
      const chapter = await this.readMaterializationChapter(session, materialization.chapterIndex, current);
      this.assertCurrent(current);
      identity = this.chapterIdentity(chapter);
      const resources = this.imageResources(chapter);
      await this.forEachConcurrent(resources, READER_OFFLINE_IMAGE_CONCURRENCY,
        async (resource: ReadingGatewayImageCacheIdentity): Promise<void> => {
          await this.images.prefetchReadingImage(resource, current);
          this.assertCurrent(current);
        });
      if (resources.length > 0 || !legacyEvidenceNeeded) {
        await this.images.markOfflineImageChapterComplete(identity, resources, current);
        if (resources.length > 0 && !await this.images.isOfflineImageChapterComplete(identity, false, current))
          throw new Error('offline reading image manifest verification failed');
        this.assertCurrent(current);
      }
    } catch (error) {
      const failure = normalizeReadingOfflineMaterializationError(error as Error);
      try {
        await this.reportMaterialization(session, materialization, 'failed', failure.code, acceptRetiredLease);
      } catch (reportError) {
        throw new ReadingOfflineMaterializationError(
          failure.code,
          `${failure.message}; Core materialization failure report failed: ${(reportError as Error).message}`,
        );
      }
      if (failure.code === 'cancelled' && acceptRetiredLease) return failure.code;
      if (failure.code === 'cancelled') {
        throw failure;
      }
      console.warn(`ReadingOfflineGateway image materialization incomplete: ${diagnosticCodeOf(failure.message)}`);
      return failure.code === 'storage_full' ? failure.code : failure.message;
    }
    await this.reportMaterialization(session, materialization, 'completed', undefined, acceptRetiredLease);
    this.assertCurrent(current);
    if (identity !== undefined) proofs?.set(this.proofKey(session, materialization.chapterIndex), { identity, isCurrent: current });
    return undefined;
  }

  private readMaterializationChapter(session: RemoteReadingSession, chapterIndex: number,
    current: OfflineRequestGuard): Promise<ReadingSessionChapter> {
    const cachedReader: ReadingGatewayRuntime = {
      request: (method, params, options): Promise<ReaderCoreResultEvent> => this.commands.request(method, params, options),
    };
    return ReadingSessionGateway.loadRemoteChapter(cachedReader,
      { ...session, acquisitionMode: 'offline', requiresContextRefresh: false, hostRequirements: [] }, chapterIndex, current);
  }

  private async forEachConcurrent<T>(
    items: T[],
    concurrency: number,
    work: (item: T) => Promise<void>,
  ): Promise<void> {
    let nextIndex = 0;
    const workerCount = Math.min(Math.max(1, concurrency), items.length);
    const workers: Promise<void>[] = [];
    for (let worker = 0; worker < workerCount; worker += 1) {
      workers.push((async (): Promise<void> => {
        while (nextIndex < items.length) {
          const index = nextIndex;
          nextIndex += 1;
          await work(items[index]);
        }
      })());
    }
    await Promise.all(workers);
  }

  async clearBook(session: RemoteReadingSession, isCurrent?: OfflineRequestGuard, evidence?: ReaderWriteEvidence,
    expected?: { expectedCatalogVersion?: string }): Promise<void> {
    const expectedCatalogVersion = expected?.expectedCatalogVersion ??
      (session.identity.sourceId !== 'local' && typeof session.catalogVersion === 'string' && session.catalogVersion.trim().length > 0
        ? session.catalogVersion : undefined);
    return this.clearBookIdentity(
      session.identity.sourceId,
      session.identity.bookId,
      isCurrent,
      evidence,
      session.contentKind === 'manga',
      expectedCatalogVersion === undefined ? undefined : { expectedCatalogVersion },
    );
  }

  /** Uses the existing receipt/position transaction with an exact chapter
   * scope; callers must withdraw and settle the corresponding downloader. */
  async clearChapter(session: RemoteReadingSession, chapterIndex: number, isCurrent?: OfflineRequestGuard,
    evidence?: ReaderWriteEvidence, expected?: { expectedCatalogVersion?: string; expectedChapterId?: string }): Promise<void> {
    const entry = session.entries.find(candidate => candidate.index === chapterIndex && candidate.navigable !== false);
    if (entry === undefined) throw new Error('目标章节不可用');
    if (session.identity.sourceId === 'local') throw new Error('本地导入正文不是临时下载内容');
    this.assertCurrent(isCurrent);
    const identity = { ...session.identity };
    const manga = session.contentKind === 'manga';
    const params: JsonObject = { scope: 'chapter', ...identity, chapterIndex };
    const expectedCatalogVersion = expected?.expectedCatalogVersion ??
      (typeof session.catalogVersion === 'string' && session.catalogVersion.trim().length > 0 ? session.catalogVersion : undefined);
    const expectedChapterId = expected?.expectedChapterId ?? (entry.url.trim().length > 0 ? entry.url : undefined);
    if (expectedCatalogVersion !== undefined) params['expectedCatalogVersion'] = expectedCatalogVersion;
    if (expectedChapterId !== undefined) params['expectedChapterId'] = expectedChapterId;
    await this.clearWithImages(params, identity, 'chapter', isCurrent, evidence, manga ? undefined : false, chapterIndex);
  }

  async clearBookIdentity(
    sourceId: string,
    bookId: string,
    isCurrent?: OfflineRequestGuard,
    evidence?: ReaderWriteEvidence,
    manga: boolean = false,
    expected?: { expectedCatalogVersion?: string },
  ): Promise<void> {
    if (sourceId.trim().length === 0 || bookId.trim().length === 0) {
      throw new Error('offline book identity must be non-blank');
    }
    this.assertCurrent(isCurrent);
    const params: JsonObject = { scope: 'book', sourceId, bookId };
    if (sourceId !== 'local' && typeof expected?.expectedCatalogVersion === 'string' && expected.expectedCatalogVersion.trim().length > 0) {
      params['expectedCatalogVersion'] = expected.expectedCatalogVersion;
    }
    await this.clearWithImages(params, { sourceId, bookId }, 'book', isCurrent, evidence, manga);
  }

  private async clearWithImages(params: JsonObject, context: ReadingOperationContext, scope: 'chapter' | 'book',
    isCurrent: OfflineRequestGuard | undefined, evidence: ReaderWriteEvidence | undefined,
    manga: boolean | undefined, chapterIndex?: number): Promise<void> {
    const imageScope: ReadingImageClearScope | undefined = manga === undefined ? undefined :
      { sourceId: context.sourceId, bookId: context.bookId, manga, chapterIndex };
    const files = imageScope === undefined ? undefined : await this.images.storage.captureClearFiles?.(imageScope);
    const complete = imageScope === undefined ? undefined : (current: () => boolean): Promise<void> =>
      finishReadingImageClear(this.images, imageScope, current, files);
    const qualify = (data: JsonObject): JsonObject => this.qualifyClear(data, scope);
    const current = isCurrent ?? ((): boolean => true);
    if (this.clearIntents !== undefined) {
      await this.clearIntents.execute('cache.clear', params, context, qualify, current, evidence, complete, manga, files);
      return;
    }
    qualify(await requestReadingMutation(this.runtime, 'cache.clear', params, isCurrent, evidence));
    evidence?.confirmed();
    await complete?.(current);
  }

  retireLiveClears(): void { this.clearIntents?.retireLive(); }

  async pendingClearOperation(context?: ReadingOperationContext): Promise<ReadingOperationIntent | undefined> { return this.clearIntents?.pending(context); }
  async discardBlockedClearOperation(expected: ReadingOperationIntent): Promise<boolean> {
    if (this.clearIntents === undefined) return false;
    return this.clearIntents.discardBlocked(expected);
  }
  async reconcileClearOperation(context: ReadingOperationContext, current: () => boolean,
    evidence?: ReaderWriteEvidence, continueOriginal: boolean = false, manga: boolean = false): Promise<ReadingRecoveredOperation | undefined> {
    const qualify = (data: JsonObject, intent: ReadingOperationIntent): JsonObject =>
      this.qualifyClear(data, intent.params['scope']);
    if (!continueOriginal) return this.clearIntents?.reconcile(context, qualify, current);
    return this.clearIntents?.continueOriginal(context, qualify, evidence, current, async (intent): Promise<void> => {
      const chapterIndex = intent.params['chapterIndex'];
      if (intent.params['sourceId'] !== context.sourceId || intent.params['bookId'] !== context.bookId ||
        (intent.params['scope'] === 'chapter' && (typeof chapterIndex !== 'number' || !Number.isSafeInteger(chapterIndex) || chapterIndex < 0)))
        throw new Error('旧图片清理范围不匹配');
      if (intent.params['scope'] === 'chapter' && manga) return;
      await finishReadingImageClear(this.images, { sourceId: context.sourceId, bookId: context.bookId, manga,
        chapterIndex: typeof chapterIndex === 'number' ? chapterIndex : undefined }, current);
    });
  }
  private qualifyClear(data: JsonObject, scope: unknown): JsonObject {
    if (data['scope'] !== scope) throw new Error('cache.clear receipt scope mismatch');
    for (const key of ['cacheEntriesRemoved', 'chapterEntriesRemoved', 'queueEntriesRemoved', 'removedContentBytes'])
      this.requireNonNegativeInteger(data[key], key);
    return data;
  }

  private loadCoreStatuses(session: RemoteReadingSession, isCurrent?: OfflineRequestGuard): Promise<CacheChapterStatus[]> {
    return ReadingSessionGateway.loadDownloadStatuses((method, params) =>
      this.backgroundRequest(method, params, this.requestOptions(isCurrent)), session.identity, true);
  }

  private backgroundRequest(method: string, params: JsonObject,
    options?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
    const coordinator = this.runtime.bookAcquisitions?.();
    if (coordinator !== undefined) return coordinator.request(method, params, options, 'background');
    return this.runtime.requestBook === undefined ? this.runtime.request(method, params, options) :
      this.runtime.requestBook(method, params, options, 'background');
  }

  private imageResources(chapter: ReadingSessionChapter): ReadingGatewayImageCacheIdentity[] {
    const resources: ReadingGatewayImageCacheIdentity[] = [];
    for (const image of chapter.images) {
      if (this.isEmbeddedImage(image)) {
        continue;
      }
      resources.push({
        sourceId: chapter.sourceId,
        bookId: chapter.bookId,
        chapterIndex: chapter.chapterIndex,
        contentVersion: chapter.contentVersion,
        imageUrl: image.source,
        baseUrl: image.baseUrl,
      });
    }
    return resources;
  }

  private isEmbeddedImage(image: ReadingSessionImage): boolean {
    return image.source.trim().toLowerCase().startsWith('data:image/');
  }

  private chapterIdentity(chapter: ReadingSessionChapter): ReadingGatewayImageChapterIdentity {
    return {
      sourceId: chapter.sourceId,
      bookId: chapter.bookId,
      chapterIndex: chapter.chapterIndex,
      contentVersion: chapter.contentVersion,
    };
  }

  private assertPrefetchResult(
    result: ReaderCoreResultEvent,
    session: RemoteReadingSession,
    startInclusive: number,
    endExclusive: number,
  ): CacheChapterMaterializationLease[] {
    if (result.data['sourceId'] !== session.identity.sourceId ||
      result.data['bookId'] !== session.identity.bookId) {
      throw new Error('cache.book.prefetch returned a mismatched book identity');
    }
    const range = result.data['chapterRange'];
    if (!Array.isArray(range) || range.length !== 2 ||
      range[0] !== startInclusive || range[1] !== endExclusive) {
      throw new Error('cache.book.prefetch returned a mismatched chapter range');
    }
    const rawMaterializations = result.data['materializations'];
    if (!Array.isArray(rawMaterializations)) {
      throw new Error('cache.book.prefetch returned invalid materializations');
    }
    const materializations: CacheChapterMaterializationLease[] = [];
    const seenIndexes = new Set<number>();
    for (const rawValue of rawMaterializations) {
      const raw = this.requireObject(rawValue, 'cache.book.prefetch materialization');
      const chapterIndex = this.requireNonNegativeInteger(raw['chapterIndex'], 'chapterIndex');
      const token = raw['token'];
      if (chapterIndex < startInclusive || chapterIndex >= endExclusive ||
        !session.entries.some(entry => entry.index === chapterIndex && entry.navigable !== false && entry.url.trim().length > 0) ||
        seenIndexes.has(chapterIndex) || typeof token !== 'string' || token.trim().length === 0) {
        throw new Error('cache.book.prefetch returned an invalid materialization lease');
      }
      seenIndexes.add(chapterIndex);
      let manga: MangaChapterResult | undefined = undefined;
      if (session.contentKind === 'manga') {
        manga = new MangaSessionGateway(this.runtime).validateChapter(raw['manga'] as unknown as MangaChapterResult,
          session.identity.sourceId, session.identity.bookId, chapterIndex);
        if (manga.manifest.chapter.chapterId !== session.entries.find(entry => entry.index === chapterIndex)?.url) throw new Error('MANGA_OFFLINE_CATALOG_CHANGED');
      } else if (raw['manga'] !== undefined) throw new Error('MANGA_OFFLINE_KIND_MISMATCH');
      const rawHasImages = raw['hasImages'];
      const hasImages: boolean | undefined = typeof rawHasImages === 'boolean' ? rawHasImages : undefined;
      if (rawHasImages !== undefined && hasImages === undefined) throw new Error('cache.book.prefetch returned an invalid image flag');
      const materializationCompleted = typeof raw['materializationCompleted'] === 'boolean' ? raw['materializationCompleted'] : undefined;
      materializations.push({ chapterIndex, token, manga, hasImages, materializationCompleted });
    }
    return materializations;
  }

  private async reportMaterialization(
    session: RemoteReadingSession,
    materialization: CacheChapterMaterializationLease,
    outcome: 'completed' | 'failed',
    errorCode?: ReadingOfflineMaterializationErrorCode,
    acceptRetiredLease: boolean = false,
  ): Promise<void> {
    const params: JsonObject = {
      sourceId: session.identity.sourceId,
      bookId: session.identity.bookId,
      chapterIndex: materialization.chapterIndex,
      token: materialization.token,
      outcome,
      reportedAt: Date.now(),
    };
    if (errorCode !== undefined) {
      params['errorCode'] = errorCode;
    }
    if (materialization.manga !== undefined) {
      const manifest = materialization.manga.manifest;
      params['manga'] = { chapter: manifest.chapter as unknown as JsonObject, manifestVersion: manifest.manifestVersion,
        resourceRefs: manifest.pages.map(page => page.resourceRef) };
    }
    // This terminal report deliberately has no route cancellation guard. The
    // opaque token makes it safe after navigation and prevents a stale task
    // from changing a newer attempt.
    let lastError: Error | undefined = undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const result = await this.requestDownload(
          'cache.chapter.materialization.report',
          params,
          { timeoutMs: 30000 },
        );
        const state = result.data['state'];
        const retired = (acceptRetiredLease || (this.downloadRequest !== undefined && materialization.manga === undefined)) &&
          (state === 'paused' || state === 'cancelled');
        if (result.data['sourceId'] !== session.identity.sourceId ||
          result.data['bookId'] !== session.identity.bookId ||
          result.data['chapterIndex'] !== materialization.chapterIndex ||
          (!retired && (state !== outcome || result.data['retainedCachedBody'] !== (materialization.manga === undefined)))) {
          throw new Error('cache.chapter.materialization.report returned a mismatched result');
        }
        return;
      } catch (error) {
        lastError = error as Error;
      }
    }
    throw lastError ?? new Error('cache.chapter.materialization.report failed');
  }

  private assertRange(session: RemoteReadingSession, startInclusive: number, endExclusive: number): void {
    if (!Number.isSafeInteger(startInclusive) || !Number.isSafeInteger(endExclusive) ||
      startInclusive < 0 || endExclusive <= startInclusive || endExclusive > session.entries.length) {
      throw new Error('offline chapter range must be a non-empty in-TOC half-open range');
    }
    for (let chapterIndex = startInclusive; chapterIndex < endExclusive; chapterIndex += 1) {
      if (session.entries[chapterIndex].index !== chapterIndex) {
        throw new Error('offline prefetch requires a contiguous zero-based TOC');
      }
    }
  }

  private prefetchParams(session: RemoteReadingSession, start: number, end: number): JsonObject {
    if (session.entries.slice(start, end).some(entry => needsChapterPayConfirmation(session.contentKind ?? 'text', entry)))
      throw new Error('请先在阅读器确认购买该章节');
    return { sourceId: session.identity.sourceId, bookId: session.identity.bookId,
      chapterRange: [start, end], priority: this.backgroundWindowMode ? -1 : 0, requestedAt: Date.now() };
  }

  private requireObject(value: unknown, context: string): JsonObject {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`${context} must be an object`);
    }
    return value as JsonObject;
  }

  private requireNonNegativeInteger(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new Error(`cache.book.status returned invalid ${field}`);
    }
    return value;
  }

  private requestOptions(isCurrent: OfflineRequestGuard | undefined, timeoutMs?: number): BookRequestOptions {
    const options: BookRequestOptions = {};
    if (isCurrent !== undefined) {
      options.shouldCancel = (): boolean => !isCurrent();
    }
    if (timeoutMs !== undefined) {
      options.timeoutMs = timeoutMs;
    }
    return options;
  }

  private assertCurrent(isCurrent: OfflineRequestGuard | undefined): void {
    if (isCurrent !== undefined && !isCurrent()) {
      throw new Error('reading offline request was superseded');
    }
  }
}
