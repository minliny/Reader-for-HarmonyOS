import type { JsonObject } from '@reader/core-harmony';
import { BookRequestNotDispatchedError, type BookRequestOptions } from '../../../common/BookRequestTypes';
import type { ReadingGatewayRuntime } from '../../reading/application/ReadingGatewayRuntime';
import { readingImageResourcesOf, type ReadingImageResourcesPort } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingDownloadExpectedChapter, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { MangaChapterIdentity } from '../../../common/MangaContracts';
import type { MangaDownloadAction, MangaDownloadChapterState, MangaDownloadChapterStatus,
  MangaDownloadDeleteOutcome, MangaDownloadOperation, MangaDownloadRetention, MangaDownloadSnapshot } from '../../../common/MangaDownloadContracts';
export type { MangaDownloadAction, MangaDownloadActionId, MangaDownloadChapterState, MangaDownloadChapterStatus,
  MangaDownloadDeleteOutcome, MangaDownloadOperation, MangaDownloadRetention, MangaDownloadSnapshot } from '../../../common/MangaDownloadContracts';
export interface MangaDownloadSnapshotResult extends MangaDownloadSnapshot {
  refreshError?: string;
}

const STATES: MangaDownloadChapterState[] = ['missing', 'queued', 'paused', 'inProgress', 'cached', 'completed', 'failed', 'cancelled'];
const INVALID = '漫画下载状态需要重新读取，请重试';
interface ChapterVersions { chapter: MangaChapterIdentity; versions: string[]; }
interface DownloadRow {
  chapterIndex: number;
  url: string;
  state: MangaDownloadChapterState;
  navigable?: boolean;
  attempts?: number;
  maxAttempts?: number;
  mangaManifestVersion?: string;
}
interface DownloadReceipt { sourceId: string; bookId: string; chapterIndex: number; status: string; attempts: number; maxAttempts: number; }

function requireObject(value: unknown, code: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(code);
  return value as JsonObject;
}

export class MangaDownloadActionsGateway {
  private readonly runtime: ReadingGatewayRuntime;
  private readonly images: ReadingImageResourcesPort;
  constructor(runtime: ReadingGatewayRuntime) {
    this.runtime = runtime;
    this.images = readingImageResourcesOf(runtime);
  }

  private async request(method: string, params: JsonObject, current?: () => boolean,
    onDispatch?: () => void): Promise<JsonObject> {
    if (current?.() === false) throw new Error('CANCELLED');
    const options: BookRequestOptions = {
      canDispatch: current,
      canContinue: current,
      shouldCancel: (): boolean => current?.() === false,
    };
    if (onDispatch !== undefined) options.onDispatch = onDispatch;
    const response = await this.runtime.request(method, params, options);
    if (current?.() === false) throw new Error('CANCELLED');
    return requireObject(response?.data, INVALID);
  }

  async snapshot(session: RemoteReadingSession, current?: () => boolean): Promise<MangaDownloadSnapshot> {
    const sourceId = session.identity.sourceId, bookId = session.identity.bookId;
    if (session.contentKind !== 'manga' || this.runtime.supportsCoreCapability?.('manga.offline.v1') !== true ||
      !this.identity(sourceId) || !this.identity(bookId)) throw new Error('漫画下载暂不可用');
    const chapters = await this.chapterStatuses(session, current);
    const retained = (await this.request('manga.retention.list', { sourceId, bookId }, current))['retentions'];
    if (!Array.isArray(retained)) throw new Error(INVALID);
    const retentions: MangaDownloadRetention[] = [];
    for (const rawRow of retained) {
      const row = requireObject(rawRow, INVALID) as unknown as MangaDownloadRetention;
      requireObject(row.chapter, INVALID);
      if (!this.owned(session, row.chapter) || !this.identity(row.manifestVersion) ||
        !this.integer(row.retainedAt, Number.MAX_SAFE_INTEGER)) throw new Error(INVALID);
      retentions.push(row);
    }
    const downloadChapters = await this.images.listMangaDownloadChapters(sourceId, bookId, current);
    if (current?.() === false || !Array.isArray(downloadChapters) || downloadChapters.some(row => !this.owned(session, row))) throw new Error(INVALID);
    return { chapters, retentions, downloadChapters };
  }

  private async chapterStatuses(session: RemoteReadingSession, current?: () => boolean): Promise<MangaDownloadChapterStatus[]> {
    const { sourceId, bookId } = session.identity;
    const data = await this.request('cache.book.status', { sourceId, bookId, includeGlobalStats: false, includeChapterStates: true }, current);
    if (data['sourceId'] !== sourceId || data['bookId'] !== bookId || !Array.isArray(data['chapters'])) throw new Error(INVALID);
    const rows = data['chapters'] as unknown[];
    const seen = new Set<number>(), chapters: MangaDownloadChapterStatus[] = [];
    for (const rawRow of rows) {
      const row = requireObject(rawRow, INVALID) as unknown as DownloadRow;
      if (!this.integer(row.chapterIndex) || seen.has(row.chapterIndex)) throw new Error(INVALID);
      seen.add(row.chapterIndex);
      if (row.navigable === false || !this.identity(row.url)) continue;
      if (!STATES.includes(row.state) || !this.integer(row.attempts ?? 0) || !this.integer(row.maxAttempts ?? 0) ||
        (row.mangaManifestVersion !== undefined && !this.identity(row.mangaManifestVersion))) throw new Error(INVALID);
      chapters.push({ chapterIndex: row.chapterIndex, chapter: { sourceId, bookId, chapterId: row.url },
        manifestVersion: row.mangaManifestVersion, state: row.state, attempts: row.attempts ?? 0, maxAttempts: row.maxAttempts ?? 0 });
    }
    return chapters;
  }

  actions(snapshot: MangaDownloadSnapshot, index?: number, active: boolean = false): MangaDownloadAction[] {
    const rows = this.rows(snapshot, index), actions: MangaDownloadAction[] = [];
    const paused = rows.some(row => row.state === 'paused');
    const chapter = index === undefined ? undefined : rows[0].chapter.chapterId;
    const retained = snapshot.downloadChapters.concat(snapshot.retentions.map(row => row.chapter))
      .some(row => chapter === undefined || row.chapterId === chapter);
    if (!active && !paused && rows.some(row => row.state !== 'completed')) actions.push(
      { id: index === undefined ? 'downloadBook' : 'downloadChapter', label: index === undefined ? '下载全部章节' : '下载本话' });
    if (rows.some(row => row.state === 'queued' || row.state === 'inProgress')) actions.push({ id: 'pause', label: '暂停下载' });
    if (paused) actions.push({ id: 'resume', label: index === undefined ? '继续已暂停章节' : '继续下载' });
    if (rows.some(row => row.maxAttempts > 0 && this.applies('cancel', row.state))) actions.push({ id: 'cancel', label: '取消下载' });
    if (index !== undefined && retained && !active && !paused) actions.push({ id: 'updateChapter', label: '更新本话' });
    if (retained) actions.push({ id: 'releaseRetention', label: '解除永久保留' }, { id: 'deleteDownloads', label: '删除下载' });
    if (index === undefined) actions.push({ id: 'clearCache', label: '清除普通阅读缓存' });
    return actions;
  }

  async operate(session: RemoteReadingSession, operation: MangaDownloadOperation, index?: number,
    current?: () => boolean): Promise<MangaDownloadSnapshotResult> {
    const snapshot = await this.snapshot(session, current), sourceId = session.identity.sourceId, bookId = session.identity.bookId;
    const confirmedUpdates = new Map<number, DownloadReceipt>();
    for (const row of this.rows(snapshot, index)) {
      if (row.maxAttempts === 0 || !this.applies(operation, row.state)) continue;
      const result = await this.request(`cache.download.${operation}`, { sourceId, bookId, chapterIndex: row.chapterIndex }, current);
      const receipt = requireObject(result, INVALID) as unknown as DownloadReceipt;
      if (receipt.sourceId !== sourceId || receipt.bookId !== bookId || receipt.chapterIndex !== row.chapterIndex ||
        !['pending', 'paused', 'inProgress', 'completed', 'failed', 'cancelled'].includes(receipt.status) ||
        !this.integer(receipt.attempts) || !this.integer(receipt.maxAttempts)) throw new Error(INVALID);
      confirmedUpdates.set(row.chapterIndex, receipt);
    }
    try {
      return await this.snapshot(session, current);
    } catch (refreshError) {
      if (current?.() === false) throw refreshError;
      return {
        chapters: snapshot.chapters.map((row: MangaDownloadChapterStatus): MangaDownloadChapterStatus => {
          const receipt = confirmedUpdates.get(row.chapterIndex);
          if (receipt === undefined) return row;
          const nextState: MangaDownloadChapterState =
            receipt.status === 'pending' ? 'queued' : receipt.status as MangaDownloadChapterState;
          return {
            chapterIndex: row.chapterIndex,
            chapter: row.chapter,
            manifestVersion: row.manifestVersion,
            state: nextState,
            attempts: receipt.attempts,
            maxAttempts: receipt.maxAttempts,
          };
        }),
        retentions: snapshot.retentions,
        downloadChapters: snapshot.downloadChapters,
        refreshError: refreshError instanceof Error ? refreshError.message : String(refreshError),
      };
    }
  }

  async releaseRetention(session: RemoteReadingSession, index?: number, current?: () => boolean,
    expected?: ReadingDownloadExpectedChapter[]): Promise<MangaDownloadSnapshotResult> {
    const snapshot = await this.snapshot(session, current);
    const indexes = index === undefined ? undefined : [index];
    const releasedChapterIds = new Set<string>();
    for (const chapter of this.removalTargets(snapshot, session, indexes, expected)) {
      await this.release(chapter, current);
      releasedChapterIds.add(chapter.chapterId);
    }
    try {
      return await this.snapshot(session, current);
    } catch (refreshError) {
      if (current?.() === false) throw refreshError;
      return {
        chapters: snapshot.chapters,
        retentions: snapshot.retentions.filter((row: MangaDownloadRetention): boolean =>
          !releasedChapterIds.has(row.chapter.chapterId)),
        downloadChapters: snapshot.downloadChapters,
        refreshError: refreshError instanceof Error ? refreshError.message : String(refreshError),
      };
    }
  }

  async deleteDownloads(session: RemoteReadingSession, index?: number, current?: () => boolean): Promise<MangaDownloadDeleteOutcome> {
    return this.deleteSelectedDownloads(session, index === undefined ? undefined : [index], undefined, current);
  }

  async deleteSelectedDownloads(
    session: RemoteReadingSession,
    indexes: number[] | undefined,
    expected: ReadingDownloadExpectedChapter[] | undefined,
    current?: () => boolean,
    onChapterOutcomes?: (details: { removedIndexes: number[]; protectedIndexes: number[] }) => void,
  ): Promise<MangaDownloadDeleteOutcome> {
    const snapshot = await this.snapshot(session, current);
    const targets = this.removalTargets(snapshot, session, indexes, expected);

    const prepared: ChapterVersions[] = [];
    for (const chapter of targets) {
      const owned = await this.images.listMangaDownloadVersions(chapter, current);
      if (current?.() === false || !Array.isArray(owned) || owned.some(version => !this.identity(version))) throw new Error(INVALID);
      const retained = snapshot.retentions.filter(row => row.chapter.chapterId === chapter.chapterId).map(row => row.manifestVersion);
      prepared.push({ chapter, versions: Array.from(new Set(owned.concat(retained))) });
    }
    if (prepared.length > 0) {
      const initialByIndex = new Map(snapshot.chapters.map(row => [row.chapterIndex, row]));
      const indexesToCheck = indexes ?? session.entries
        .filter(row => row.navigable !== false && this.identity(row.url)).map(row => row.index);
      const proof = indexesToCheck.map((chapterIndex): ReadingDownloadExpectedChapter => {
        const row = initialByIndex.get(chapterIndex)!;
        return { chapterIndex, chapterId: row.chapter.chapterId, manifestVersion: row.manifestVersion ?? null };
      });
      const chapters = await this.chapterStatuses(session, current);
      this.removalTargets({ ...snapshot, chapters }, session, indexes, proof);
    }
    const retentionByChapter = new Map(snapshot.retentions.map(row => [row.chapter.chapterId, row]));
    const indexByChapterId = new Map(snapshot.chapters.map(row => [row.chapter.chapterId, row.chapterIndex]));
    const removedIndexes = new Set<number>();
    const protectedIndexes = new Set<number>();
    let removedVersions = 0, protectedVersions = 0;
    for (const entry of prepared) {
      const chapterIndex = indexByChapterId.get(entry.chapter.chapterId);
      const previousRetention = retentionByChapter.get(entry.chapter.chapterId);
      let releaseDispatched = false;
      let entryProtected = false;
      let retainedVersionDeleted = false;
      try {
        await this.release(entry.chapter, current, (): void => { releaseDispatched = true; });
        for (const version of entry.versions) {
          if (current?.() === false) throw new Error('CANCELLED');
          const removed = await this.images.deleteMangaDownload(entry.chapter, version, current);
          if (current?.() === false || typeof removed !== 'boolean') throw new Error(INVALID);
          if (removed) {
            removedVersions++;
            if (chapterIndex !== undefined) removedIndexes.add(chapterIndex);
            if (version === previousRetention?.manifestVersion) {
              retainedVersionDeleted = true;
            }
            this.images.invalidateMangaClassifications(entry.chapter);
          } else {
            protectedVersions++;
            entryProtected = true;
            if (chapterIndex !== undefined) protectedIndexes.add(chapterIndex);
          }
        }
      } catch (error) {
        if (releaseDispatched && previousRetention !== undefined && !retainedVersionDeleted) {
          try {
            await this.retain(entry.chapter, previousRetention.retainedAt, undefined);
          } catch (restoreError) {
            console.warn('[MangaDownloadActionsGateway] best-effort retention rollback failed:', restoreError);
          }
        }
        throw error;
      }
      if (entryProtected && previousRetention !== undefined && !retainedVersionDeleted) {
        await this.retain(entry.chapter, previousRetention.retainedAt, undefined);
      }
    }
    onChapterOutcomes?.({
      removedIndexes: Array.from(removedIndexes).sort((left, right) => left - right),
      protectedIndexes: Array.from(protectedIndexes).sort((left, right) => left - right),
    });
    return { removedVersions, protectedVersions };
  }

  private async release(chapter: MangaChapterIdentity, current?: () => boolean,
    onDispatched?: () => void): Promise<void> {
    let dispatched = false;
    let outcome: JsonObject;
    try {
      outcome = await this.request('manga.retention.set',
        { chapter: chapter as unknown as JsonObject, retain: false }, current,
        (): void => { dispatched = true; });
    } catch (error) {
      // A rejected-before-execution request (including the real executor's
      // onDispatch-then-NotDispatched boundary) never released protection.
      if (error instanceof BookRequestNotDispatchedError) throw error;
      if (dispatched) onDispatched?.();
      throw error;
    }
    onDispatched?.();
    if (outcome['retention'] !== null) throw new Error(INVALID);
    this.images.invalidateMangaClassifications(chapter);
  }

  private async retain(chapter: MangaChapterIdentity, retainedAt: number, current?: () => boolean): Promise<void> {
    const outcome = await this.request('manga.retention.set',
      { chapter: chapter as unknown as JsonObject, retain: true, retainedAt }, current);
    if (outcome['retention'] === null) throw new Error(INVALID);
    this.images.invalidateMangaClassifications(chapter);
  }
  private removalTargets(snapshot: MangaDownloadSnapshot, session: RemoteReadingSession, indexes?: number[],
    expected?: ReadingDownloadExpectedChapter[]): MangaChapterIdentity[] {
    const catalog = new Map(session.entries.filter(entry => entry.navigable !== false && this.identity(entry.url))
      .map(entry => [entry.index, entry.url]));
    const rows = new Map(snapshot.chapters.map(row => [row.chapterIndex, row]));
    const requested = indexes ?? Array.from(catalog.keys());
    const proofs = new Map(expected?.map(entry => [entry.chapterIndex, entry]));
    if (expected !== undefined && proofs.size !== requested.length) throw new Error(INVALID);
    const selected = requested.map((index): MangaChapterIdentity => {
      const row = rows.get(index);
      const proof = proofs.get(index);
      if (row === undefined || catalog.get(index) !== row.chapter.chapterId ||
        (expected !== undefined && proof?.chapterId !== row.chapter.chapterId) ||
        (proof?.manifestVersion !== undefined && proof.manifestVersion !== (row.manifestVersion ?? null))) {
        throw new Error('漫画目录或下载版本已变化，请重新选择章节');
      }
      return row.chapter;
    });
    if (indexes !== undefined) return selected;
    const owners = new Map<string, MangaChapterIdentity>();
    for (const item of snapshot.downloadChapters.concat(snapshot.retentions.map(row => row.chapter))) owners.set(item.chapterId, item);
    return Array.from(owners.values());
  }
  private rows(snapshot: MangaDownloadSnapshot, index?: number): MangaDownloadChapterStatus[] {
    if (index === undefined) return snapshot.chapters;
    const result = snapshot.chapters.find(row => row.chapterIndex === index && this.integer(index));
    if (result === undefined) throw new Error('目标章节不可用，请重新打开目录');
    return [result];
  }
  private applies(operation: MangaDownloadOperation, state: MangaDownloadChapterState): boolean {
    if (operation === 'resume') return state === 'paused';
    return state === 'queued' || state === 'inProgress' || state === 'failed' || (operation === 'cancel' && state === 'paused');
  }
  private owned(session: RemoteReadingSession, chapter?: MangaChapterIdentity): boolean {
    return chapter?.sourceId === session.identity.sourceId && chapter?.bookId === session.identity.bookId && this.identity(chapter.chapterId);
  }
  private identity(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= 4096 && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
  }
  private integer(value: number, maximum: number = 4294967295): boolean {
    return Number.isSafeInteger(value) && value >= 0 && value <= maximum;
  }
}
