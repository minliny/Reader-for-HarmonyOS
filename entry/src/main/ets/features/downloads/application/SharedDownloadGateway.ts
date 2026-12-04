import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../../app/BookRequestScheduler';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { LocalReadingFlowGateway, type LocalReadingDownloadState } from '../../../app/services/LocalReadingService';
import type { ReadingGatewayRuntime } from '../../../app/services/ReadingRuntimePort';
import type { RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import { readCacheBookStatus, type CacheChapterStatus, type RemoteReadingVariable } from '../../../common/reading/RemoteReadingContract';
import { MangaSessionClient as MangaSessionGateway } from '../../../app/services/MangaSessionService';
import {
  createDownloadBookView, downloadChapterStateLabel, projectDownloadBookAvailability,
  type DownloadBookView, type DownloadChapterView,
} from '../presentation/SharedDownloadProjection';

/** Read-only joins of the existing Core catalog/body/queue and Host manifests.
 * No network acquisition, queue, cache policy or mutation authority lives here. */
export class SharedDownloadGateway {
  private readonly reads: ReadingGatewayRuntime;
  private readonly local: LocalReadingFlowGateway;
  private readonly manifests: MangaSessionGateway;
  private readonly runtime: ReadingGatewayRuntime;

  constructor(runtime: ReadingGatewayRuntime) {
    this.runtime = runtime;
    this.reads = {
      supportsCoreCapability: (capability: string): boolean => runtime.supportsCoreCapability?.(capability) === true,
      request: (method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent> => {
        if (!['cache.book.status', 'local_book.toc', 'manga.entry.get'].includes(method)) {
          return Promise.reject(new Error('下载页当前仅允许读取已有内容'));
        }
        return runtime.requestBook === undefined ? runtime.request(method, params, options) :
          runtime.requestBook(method, params, options, 'background');
      },
    };
    this.local = new LocalReadingFlowGateway(this.reads);
    this.manifests = new MangaSessionGateway(this.reads);
  }

  /** Rebuild the minimal cache-only session needed by the existing offline
   * Host. It uses Core's canonical TOC/variables and never invents a source
   * URL, so download-page actions share the same queue/materialization path as
   * the reader directory. */
  async loadOfflineSession(input: DownloadBookView, isCurrent: () => boolean): Promise<RemoteReadingSession> {
    this.assertCurrent(isCurrent);
    const { raw: data, chapters } = await readCacheBookStatus((method, params) =>
      this.reads.request(method, params, { shouldCancel: (): boolean => !isCurrent() }), input);
    this.assertCurrent(isCurrent);
    const variables = this.variables(data['continuationVariables']);
    const entries = chapters.map((chapter): RemoteReadingSession['entries'][number] => ({
      index: chapter.index, title: chapter.title ?? '', url: chapter.url ?? '', variables: this.variables(chapter.variables),
      navigable: chapter.navigable !== false && (chapter.url ?? '').trim().length > 0,
      level: chapter.level, proofState: chapter.proofState, resumeOnly: chapter.resumeOnly,
    }));
    return {
      contentKind: input.contentKind === 'manga' ? 'manga' : 'text', acquisitionMode: 'offline',
      identity: { sourceId: input.sourceId, bookId: input.bookId }, detailUrl: '', tocUrl: '',
      book: { title: input.title, author: input.author, kind: input.shelfBook.kind, contentKind: input.contentKind === 'manga' ? 'manga' : 'text' },
      continuationVariables: variables, entries, hostRequirements: [],
      sourceVersion: typeof data['sourceVersion'] === 'string' ? data['sourceVersion'] as string : undefined,
      catalogAt: typeof data['catalogAt'] === 'number' ? data['catalogAt'] as number : undefined,
      catalogVersion: typeof data['catalogVersion'] === 'string' ? data['catalogVersion'] as string : undefined,
      contextVersion: typeof data['contextVersion'] === 'string' ? data['contextVersion'] as string : undefined,
    };
  }

  async load(input: ShelfBook | DownloadBookView, isCurrent: () => boolean): Promise<DownloadBookView> {
    this.assertCurrent(isCurrent);
    const projected = (input as DownloadBookView).shelfBook;
    const book: ShelfBook = projected === undefined ? input as ShelfBook : projected;
    const view = createDownloadBookView(book);
    if (view.contentKind === undefined) return view;
    const contentCurrent = this.runtime.captureReadingContentValidity?.(book.sourceId, book.bookId);
    const current = (): boolean => isCurrent() && (contentCurrent === undefined || contentCurrent());
    this.assertCurrent(current);
    try {
      const status = await readCacheBookStatus((method, params) =>
        this.reads.request(method, params, { shouldCancel: (): boolean => !current() }), book);
      this.assertCurrent(current);
      const tocAvailable = status.raw['tocAvailable'];
      if (typeof tocAvailable !== 'boolean') throw new Error('下载内容归属需要重新读取');
      // Legacy shelf rows without a media kind can use the canonical Core manifest hint.
      if (book.sourceId !== 'local' && book.contentKind === undefined && status.chapters.some(chapter =>
        chapter.navigable !== false && (chapter.url ?? '').trim().length > 0 && chapter.mangaManifestVersion !== undefined)) {
        view.contentKind = 'manga';
      }
      let chapters = this.chapterRows(view, status.chapters);
      let totalChapters: number | undefined = tocAvailable ? chapters.filter(chapter => chapter.navigable).length : undefined;
      if (book.sourceId === 'local') {
        const toc = await this.local.loadToc(book.bookId, current);
        this.assertCurrent(current);
        const known = new Map<number, DownloadChapterView>();
        for (const chapter of chapters) known.set(chapter.index, chapter);
        chapters = toc.entries.map(entry => {
          const cached = known.get(entry.index);
          const navigable = entry.navigable !== false;
          // Local imported books already reside on device; treat navigable entries as
          // ready to read locally without displaying remote missing/undownloaded progress.
          const localComplete = navigable ? true : cached?.localComplete === true;
          const queueState: LocalReadingDownloadState = navigable ? 'completed' : (cached?.queueState ?? 'missing');
          return { key: JSON.stringify([book.sourceId, book.bookId, entry.index]),
            sourceId: book.sourceId, bookId: book.bookId, index: entry.index,
            title: entry.title, chapterId: cached?.chapterId ?? '', level: entry.level,
            navigable, localComplete, queueState,
            cachedBytes: cached?.cachedBytes,
            stateLabel: navigable ? '本地导入' : '' };
        });
        totalChapters = chapters.filter(chapter => chapter.navigable).length;
      }
      // Core queue state is only a first-pass hint for manga. A completed or
      // cached row with a manifest may still point at a missing or stale Host
      // file; validate the manifest and file lease in bounded batches before
      // publishing the list. Core can retain `cached` after a partial/retried
      // image write, so filtering to `completed` would hide repairable rows.
      // This keeps initialization bounded while preserving the old Host
      // completeness semantics for repair/cleanup decisions.
      if (view.contentKind === 'manga') {
        const candidates = chapters.filter(chapter => chapter.navigable &&
          chapter.mangaManifestVersion !== undefined &&
          (chapter.queueState === 'completed' || chapter.queueState === 'cached'));
        if (candidates.length > 0 && this.runtime.supportsCoreCapability?.('manga.entry.v1') !== true) {
          throw new Error('当前无法读取漫画本地内容版本');
        }
        for (let start = 0; start < candidates.length; start += 4) {
          this.assertCurrent(current);
          await Promise.all(candidates.slice(start, start + 4).map(chapter => this.verifyMangaChapter(chapter, current)));
          this.assertCurrent(current);
        }
      }
      this.assertCurrent(current);
      // Core only measures cached text-body bytes. Manga image totals are not
      // exposed by the current read surface, so size stays empty rather than
      // presenting a JSON/body-size estimate as occupied disk space.
      const bytes = view.contentKind === 'novel' ? chapters.filter(chapter => chapter.navigable)
        .reduce((total, chapter) => total + (chapter.cachedBytes ?? 0), 0) : undefined;
      return projectDownloadBookAvailability(view, chapters, totalChapters, bytes);
    } catch (error) {
      this.assertCurrent(current);
      const message = (error as Error).message;
      return { ...view, projectionStatus: 'unavailable', projectionError: this.publicProjectionError(message) };
    }
  }

  private async verifyMangaChapter(chapter: DownloadChapterView, current: () => boolean): Promise<void> {
    this.assertCurrent(current);
    if (this.runtime.isOfflineImageChapterComplete === undefined) {
      throw new Error('当前无法验证漫画本地图片完整性');
    }
    const entry = await this.manifests.entry(chapter.sourceId, chapter.bookId, chapter.index, current);
    this.assertCurrent(current);
    const manifest = entry?.chapter.manifest;
    if (manifest !== undefined && manifest.chapter.chapterId === chapter.chapterId &&
      manifest.manifestVersion === chapter.mangaManifestVersion) {
      chapter.mangaTotalPages = entry?.chapter.totalPages;
      chapter.localComplete = await this.runtime.isOfflineImageChapterComplete({
        sourceId: chapter.sourceId,
        bookId: chapter.bookId,
        chapterIndex: chapter.index,
        chapterId: manifest.chapter.chapterId,
        contentVersion: manifest.manifestVersion,
        mangaDecodeRevision: manifest.decodeRevision,
      }, true, current);
      this.assertCurrent(current);
      chapter.mangaSavedPages = chapter.localComplete ? chapter.mangaTotalPages : undefined;
    } else {
      chapter.localComplete = false;
      chapter.mangaTotalPages = undefined;
      chapter.mangaSavedPages = undefined;
    }
    chapter.stateLabel = chapter.localComplete ? downloadChapterStateLabel(chapter.queueState, true) :
      chapter.mangaManifestVersion !== undefined ? '待修复' : downloadChapterStateLabel(chapter.queueState, false);
  }

  private publicProjectionError(message: string): string {
    if (message === 'MANGA_CACHE_STORAGE_FULL' || message === 'MANGA_CHAPTER_CACHE_CAPACITY' ||
      /ENOSPC|no space|disk full|空间不足/i.test(message)) return '存储空间不足，请释放空间后重试。';
    return message;
  }

  private chapterRows(book: DownloadBookView, statuses: CacheChapterStatus[]): DownloadChapterView[] {
    return statuses.map((row): DownloadChapterView => {
      const chapterId = row.url;
      if (row.title === undefined || chapterId === undefined) throw new Error('下载目录条目不完整');
      if (row.state === undefined || row.cachedBytes === undefined) throw new Error('下载章节状态无效');
      const level = row.level;
      if (row.raw['level'] != null && (level === undefined || level < 1 || level > 32)) throw new Error('下载目录层级无效');
      const navigable = row.navigable !== false && chapterId.trim().length > 0;
      // Core's text bytes come from the body and manga's queue state is only
      // a hint, so the latter still passes exact manifest/file verification.
      const localComplete = navigable && (book.contentKind === 'novel' ? row.cachedBytes > 0 :
        row.mangaManifestVersion !== undefined && row.state === 'completed');
      return { key: JSON.stringify([book.sourceId, book.bookId, row.index]), sourceId: book.sourceId,
        bookId: book.bookId, index: row.index, title: row.title, chapterId, navigable, level,
        localComplete, queueState: row.state, cachedBytes: row.cachedBytes, mangaManifestVersion: row.mangaManifestVersion,
        stateLabel: downloadChapterStateLabel(row.state, localComplete) };
    }).sort((left, right) => left.index - right.index);
  }

  private variables(value: unknown): RemoteReadingVariable[] {
    if (value === undefined || value === null) return [];
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error('下载章节变量无效');
    return Object.entries(value as Record<string, unknown>).filter((entry): boolean => typeof entry[1] === 'string')
      .map(([name, variable]): RemoteReadingVariable => ({ name, value: variable as string }));
  }
  private assertCurrent(current: () => boolean): void {
    if (!current()) throw new Error('下载页读取已失效');
  }
}
