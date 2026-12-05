import type { JsonObject } from '@reader/core-harmony';
import type { ReadingGatewayRuntime } from '../../../app/services/ReadingRuntimePort';
import type { RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { MangaChapterIdentity } from '../../../common/MangaContracts';
import type { MangaDownloadAction, MangaDownloadChapterState, MangaDownloadChapterStatus,
  MangaDownloadDeleteOutcome, MangaDownloadOperation, MangaDownloadRetention, MangaDownloadSnapshot } from '../../../common/MangaDownloadContracts';
export type { MangaDownloadAction, MangaDownloadActionId, MangaDownloadChapterState, MangaDownloadChapterStatus,
  MangaDownloadDeleteOutcome, MangaDownloadOperation, MangaDownloadRetention, MangaDownloadSnapshot } from '../../../common/MangaDownloadContracts';

const STATES: MangaDownloadChapterState[] = ['missing', 'queued', 'paused', 'inProgress', 'cached', 'completed', 'failed', 'cancelled'];
const INVALID = '漫画下载状态需要重新读取，请重试';
interface ChapterVersions { chapter: MangaChapterIdentity; versions: string[]; }
interface DownloadRow { chapterIndex: number; url: string; state: MangaDownloadChapterState; navigable?: boolean; attempts?: number; maxAttempts?: number; }
interface DownloadReceipt { sourceId: string; bookId: string; chapterIndex: number; status: string; attempts: number; maxAttempts: number; }

function requireObject(value: unknown, code: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(code);
  return value as JsonObject;
}

export class MangaDownloadActionsGateway {
  private readonly runtime: ReadingGatewayRuntime;
  constructor(runtime: ReadingGatewayRuntime) { this.runtime = runtime; }

  private async request(method: string, params: JsonObject, current?: () => boolean): Promise<JsonObject> {
    if (current?.() === false) throw new Error('CANCELLED');
    const response = await this.runtime.request(method, params, { canDispatch: current, canContinue: current,
      shouldCancel: (): boolean => current?.() === false });
    if (current?.() === false) throw new Error('CANCELLED');
    return requireObject(response?.data, INVALID);
  }

  async snapshot(session: RemoteReadingSession, current?: () => boolean): Promise<MangaDownloadSnapshot> {
    const sourceId = session.identity.sourceId, bookId = session.identity.bookId;
    if (session.contentKind !== 'manga' || this.runtime.supportsCoreCapability?.('manga.offline.v1') !== true ||
      !this.identity(sourceId) || !this.identity(bookId)) throw new Error('漫画下载暂不可用');
    const data = await this.request('cache.book.status', { sourceId, bookId, includeGlobalStats: false, includeChapterStates: true }, current);
    if (data['sourceId'] !== sourceId || data['bookId'] !== bookId || !Array.isArray(data['chapters'])) throw new Error(INVALID);
    const rows = data['chapters'] as unknown[];
    const seen = new Set<number>(), chapters: MangaDownloadChapterStatus[] = [];
    for (const rawRow of rows) {
      const row = requireObject(rawRow, INVALID) as unknown as DownloadRow;
      if (!this.integer(row.chapterIndex) || seen.has(row.chapterIndex)) throw new Error(INVALID);
      seen.add(row.chapterIndex);
      if (row.navigable === false || !this.identity(row.url)) continue;
      if (!STATES.includes(row.state) || !this.integer(row.attempts ?? 0) || !this.integer(row.maxAttempts ?? 0)) throw new Error(INVALID);
      chapters.push({ chapterIndex: row.chapterIndex, chapter: { sourceId, bookId, chapterId: row.url },
        state: row.state, attempts: row.attempts ?? 0, maxAttempts: row.maxAttempts ?? 0 });
    }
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
    const downloadChapters = this.runtime.listMangaDownloadChapters === undefined ? retentions.map(row => row.chapter) :
      await this.runtime.listMangaDownloadChapters(sourceId, bookId, current);
    if (current?.() === false || !Array.isArray(downloadChapters) || downloadChapters.some(row => !this.owned(session, row))) throw new Error(INVALID);
    return { chapters, retentions, downloadChapters };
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
    current?: () => boolean): Promise<MangaDownloadSnapshot> {
    const snapshot = await this.snapshot(session, current), sourceId = session.identity.sourceId, bookId = session.identity.bookId;
    for (const row of this.rows(snapshot, index)) {
      if (row.maxAttempts === 0 || !this.applies(operation, row.state)) continue;
      const result = await this.request(`cache.download.${operation}`, { sourceId, bookId, chapterIndex: row.chapterIndex }, current);
      const receipt = requireObject(result, INVALID) as unknown as DownloadReceipt;
      if (receipt.sourceId !== sourceId || receipt.bookId !== bookId || receipt.chapterIndex !== row.chapterIndex ||
        !['pending', 'paused', 'inProgress', 'completed', 'failed', 'cancelled'].includes(receipt.status) ||
        !this.integer(receipt.attempts) || !this.integer(receipt.maxAttempts)) throw new Error(INVALID);
    }
    return this.snapshot(session, current);
  }

  async releaseRetention(session: RemoteReadingSession, index?: number, current?: () => boolean): Promise<MangaDownloadSnapshot> {
    const snapshot = await this.snapshot(session, current);
    for (const chapter of this.ownedChapters(snapshot, index)) await this.release(chapter, current);
    return this.snapshot(session, current);
  }

  async deleteDownloads(session: RemoteReadingSession, index?: number, current?: () => boolean): Promise<MangaDownloadDeleteOutcome> {
    const snapshot = await this.snapshot(session, current);
    const inventory = this.runtime.listMangaDownloadVersions, remove = this.runtime.deleteMangaDownload;
    if (inventory === undefined || remove === undefined) throw new Error('当前暂时无法删除漫画下载，请稍后重试');
    const prepared: ChapterVersions[] = [];
    for (const chapter of this.ownedChapters(snapshot, index)) {
      const owned = await this.runtime.listMangaDownloadVersions?.(chapter, current);
      if (current?.() === false || !Array.isArray(owned) || owned.some(version => !this.identity(version))) throw new Error(INVALID);
      const retained = snapshot.retentions.filter(row => row.chapter.chapterId === chapter.chapterId).map(row => row.manifestVersion);
      prepared.push({ chapter, versions: Array.from(new Set(owned.concat(retained))) });
    }
    let removedVersions = 0, protectedVersions = 0;
    for (const entry of prepared) {
      await this.release(entry.chapter, current);
      for (const version of entry.versions) {
        if (current?.() === false) throw new Error('CANCELLED');
        const removed = await this.runtime.deleteMangaDownload?.(entry.chapter, version, current);
        if (current?.() === false || typeof removed !== 'boolean') throw new Error(INVALID);
        if (removed) removedVersions++; else protectedVersions++;
      }
    }
    return { removedVersions, protectedVersions };
  }

  private async release(chapter: MangaChapterIdentity, current?: () => boolean): Promise<void> {
    const outcome = await this.request('manga.retention.set', { chapter: chapter as unknown as JsonObject, retain: false }, current);
    if (outcome['retention'] !== null) throw new Error(INVALID);
  }
  private ownedChapters(snapshot: MangaDownloadSnapshot, index?: number): MangaChapterIdentity[] {
    if (index !== undefined) return [this.rows(snapshot, index)[0].chapter];
    if (this.runtime.listMangaDownloadChapters === undefined) throw new Error('当前暂时无法管理本书全部下载，请稍后重试');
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
