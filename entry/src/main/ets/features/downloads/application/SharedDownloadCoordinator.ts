import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { MangaDownloadActionsGateway } from '../../manga/application/MangaDownloadActionsGateway';
import { CacheClearOperationIntentStore } from '../../reading/application/ReadingOperationIntents';
import { ReadingOfflineGateway } from '../../reading/application/ReadingOfflineGateway';
import type { ReadingGatewayRuntime } from '../../reading/application/ReadingGatewayRuntime';
import { ReadingSessionGateway } from '../../reading/application/ReadingSessionGateway';
import { diagnosticCodeOf } from '../../../app/LogPrivacy';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { readingOfflineFailureHint } from '../../reading/presentation/ReadingOfflineFailurePresentation';
import type {
  ReadingDownloadAction,
  ReadingDownloadAcceptance,
  ReadingDownloadCoordinatorPort,
  ReadingDownloadExpectedChapter,
  ReadingDownloadTarget,
  RemoteReadingBookSeed,
  RemoteReadingSession,
} from '../../../common/reading/ReadingFlowTypes';
import { classifyReaderSource } from '../../../common/ReaderSourceCategory';
import { registerLibraryActivationCacheReset } from '../../../app/ReaderLibraryActivationRegistry';
import { DownloadCore, downloadChapterKey, downloadKey, type DownloadChapterIdentity, type DownloadControl } from './DownloadCore';

export type SharedDownloadAction = ReadingDownloadAction;
export type SharedDownloadExpectedChapter = ReadingDownloadExpectedChapter;
export type SharedDownloadTarget = ReadingDownloadTarget;
export type SharedDownloadAcceptance = ReadingDownloadAcceptance;
export type SharedDownloadJobStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
export class SharedDownloadAdmissionError extends Error {}
export class SharedDownloadProjectionRefreshError extends Error {
  readonly action: SharedDownloadAction;
  readonly originalFailure: unknown;

  constructor(action: SharedDownloadAction, originalFailure: unknown) {
    super('下载状态已更新，列表信息暂时无法读取，请刷新');
    this.action = action;
    this.originalFailure = originalFailure;
  }
}

export interface SharedDownloadJob {
  key: string;
  sourceId: string;
  bookId: string;
  book: ShelfBook;
  status: SharedDownloadJobStatus;
  requestedIndexes: number[];
  retainedIndexes: number[];
  pausedIndexes: number[];
  completedChapters: number;
  totalChapters: number;
  error: string;
  revision: number;
}

interface Work {
  job: SharedDownloadJob;
  session: RemoteReadingSession;
  remaining: number[];
  completed: Set<number>;
  busy?: Promise<void>;
  stopped: boolean;
  controlling: boolean;
  activeIndex?: number;
  withdraw?: Set<number>;
}

export interface SharedDownloadCoordinatorSnapshot { books: ShelfBook[]; jobs: SharedDownloadJob[]; restoring: boolean; error: string; }

// Core owns committed chapters and their queue state. This bounded book
// scheduler only holds unfinished work for the live runtime.
export class SharedDownloadCoordinator implements ReadingDownloadCoordinatorPort {
  private readonly core: DownloadCore;
  private readonly offline: ReadingOfflineGateway;
  private readonly manga: MangaDownloadActionsGateway;
  private readonly work: Map<string, Work> = new Map();
  private readonly listeners: Set<(state: SharedDownloadCoordinatorSnapshot) => void> = new Set();
  private readonly mutations: Map<string, Promise<void>> = new Map();
  private readonly recoveringChapters: Map<string, DownloadChapterIdentity> = new Map();
  private restoreWork?: Promise<void>;
  private restoreEpoch: number = 0;
  private active: number = 0;
  private revision: number = 0;
  private closed: boolean = false;
  private restoring: boolean = false;
  private error: string = '';

  private readonly runtime: ReadingGatewayRuntime;
  private readonly ownsRuntime: () => boolean;
  private readonly shelf: (current: () => boolean, background: boolean) => Promise<ShelfBook[]>;

  constructor(runtime: ReadingGatewayRuntime, ownsRuntime: () => boolean,
    shelf: (current: () => boolean, background: boolean) => Promise<ShelfBook[]> = async (): Promise<ShelfBook[]> => []) {
    this.runtime = runtime;
    this.ownsRuntime = ownsRuntime;
    this.shelf = shelf;
    this.core = new DownloadCore(runtime);
    this.manga = new MangaDownloadActionsGateway(runtime);
    this.offline = new ReadingOfflineGateway(runtime, new CacheClearOperationIntentStore(runtime, ownsRuntime),
      true, (method, params, options) => {
        if (params === undefined) return Promise.reject(new Error('下载请求缺少身份'));
        return this.core.requestExact(method, params, options);
      });
    registerLibraryActivationCacheReset((): void => {
      this.resetLibraryScopedState();
    });
  }

  private resetLibraryScopedState(): void {
    this.core.resetLibraryCache();
    this.recoveringChapters.clear();
    for (const item of this.work.values()) {
      item.stopped = true;
      item.remaining.length = 0;
    }
    this.work.clear();
    this.restoreEpoch += 1;
    this.restoreWork = undefined;
    this.restoring = false;
    this.error = '';
    this.publish();
  }

  books(): ShelfBook[] { return Array.from(this.work.values()).map(item => item.job.book); }
  jobs(): SharedDownloadJob[] {
    return Array.from(this.work.values()).map(item => {
      const job = item.job;
      const row: SharedDownloadJob = { key: job.key, sourceId: job.sourceId, bookId: job.bookId, book: job.book,
        status: job.status, requestedIndexes: job.requestedIndexes, retainedIndexes: job.retainedIndexes, pausedIndexes: job.pausedIndexes,
        completedChapters: job.completedChapters, totalChapters: job.totalChapters, error: job.error, revision: job.revision };
      return row;
    });
  }
  job(sourceId: string, bookId: string): SharedDownloadJob | undefined { return this.work.get(downloadKey(sourceId, bookId))?.job; }
  ownershipSignature(): string { return this.revision.toString(); }
  snapshot(): SharedDownloadCoordinatorSnapshot {
    return { books: this.books(), jobs: this.jobs(), restoring: this.restoring, error: this.error };
  }

  subscribe(listener: (state: SharedDownloadCoordinatorSnapshot) => void): () => void {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  }

  async reconcileReceipts(): Promise<void> {
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    const candidates = new Map((await this.shelf(current, true)).concat(this.books())
      .map(book => [downloadKey(book.sourceId, book.bookId), book]));
    if (!current()) return;
    this.error = '';
    const books = Array.from(candidates.values());
    for (let offset = 0; offset < books.length && current(); offset += 4) {
      await Promise.all(books.slice(offset, offset + 4).map(book => this.restoreBook(book, current)));
    }
    if (current()) this.publish();
  }

  restore(): Promise<void> {
    if (this.restoreWork !== undefined) return this.restoreWork;
    const epoch = this.restoreEpoch;
    this.restoring = true;
    this.restoreWork = this.reconcileReceipts().then((): void => {
      if (epoch !== this.restoreEpoch) return;
      this.restoring = false;
      this.publish();
    }, (error): never => {
      if (epoch === this.restoreEpoch) {
        this.restoreWork = undefined;
        this.restoring = false;
        this.error = '下载状态暂时无法恢复，请刷新';
        this.publish();
      }
      throw error;
    });
    return this.restoreWork;
  }

  private async restoreBook(book: ShelfBook, current: () => boolean): Promise<void> {
    if (!current() || book.sourceId === 'local' || book.contentKind === 'manga' || book.contentKind === 'audio') return;
    const key = downloadKey(book.sourceId, book.bookId);
    if (this.work.get(key)?.busy !== undefined) return;
    try {
      await this.serial(key, async (): Promise<void> => {
        if (current() && this.work.get(key)?.busy === undefined) await this.recover(book, current);
      });
    } catch (error) {
      if (current()) this.error = readingOfflineFailureHint(error as Error) || '部分下载的原操作尚未确认';
    }
  }

  /**
   * Inspects in-memory job retention plus active recovery and unsettled Core
   * prefetch receipts without awaiting `restore()`. Core's `download_storage`
   * inventory independently queries SQLite `list_chapter_downloads` to protect
   * already-persisted Completed/Pending/InProgress/Paused chapters even before
   * `restore()` finishes.
   */
  async captureProtectionFacts(): Promise<{
    retainedChapters: DownloadChapterIdentity[];
    protectedChapters: DownloadChapterIdentity[];
  }> {
    const retainedMap = new Map<string, DownloadChapterIdentity>();
    const protectedMap = new Map<string, DownloadChapterIdentity>();
    const addChapter = (target: Map<string, DownloadChapterIdentity>, chapter: DownloadChapterIdentity): void => {
      const key = downloadChapterKey(chapter);
      if (!target.has(key)) target.set(key, chapter);
    };
    for (const job of this.jobs()) {
      if (job.book.contentKind !== 'manga') {
        for (const chapterIndex of job.retainedIndexes) {
          addChapter(retainedMap, { sourceId: job.sourceId, bookId: job.bookId, chapterIndex });
        }
      }
      if (job.status === 'queued' || job.status === 'downloading') {
        for (const chapterIndex of job.requestedIndexes) {
          addChapter(protectedMap, { sourceId: job.sourceId, bookId: job.bookId, chapterIndex });
        }
      }
    }
    for (const chapter of this.recoveringChapters.values()) {
      addChapter(protectedMap, chapter);
    }
    const current = (): boolean => this.current();
    if (current()) {
      const candidates = new Map((await this.shelf(current, false)).concat(this.books())
        .map(book => [downloadKey(book.sourceId, book.bookId), book]));
      const books = Array.from(candidates.values()).filter(book =>
        book.sourceId !== 'local' && book.contentKind !== 'manga' && book.contentKind !== 'audio');
      for (let offset = 0; offset < books.length && current(); offset += 4) {
        const batch = await Promise.all(
          books.slice(offset, offset + 4).map(book => this.core.pendingTextPrefetchChapters(book, current)),
        );
        for (const chapters of batch) {
          for (const chapter of chapters) {
            addChapter(protectedMap, chapter);
          }
        }
      }
    }
    return {
      retainedChapters: Array.from(retainedMap.values()),
      protectedChapters: Array.from(protectedMap.values()),
    };
  }

  private async recover(book: ShelfBook, current: () => boolean): Promise<void> {
    await this.core.recoverTextPrefetch(book, async (data): Promise<void> => {
      this.assertCurrent();
      const range = data['chapterRange'];
      if (!Array.isArray(range) || range.length !== 2 || typeof range[0] !== 'number' || range[1] !== range[0] + 1)
        throw new Error('下载回执缺少原章节');
      const index = range[0];
      const chapter: DownloadChapterIdentity = { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: index };
      const recoveryKey = downloadChapterKey(chapter);
      this.recoveringChapters.set(recoveryKey, chapter);
      try {
        const session = await this.resolve(book, true);
        // A prior failure reply may have reached Core before the process stopped.
        // Use its code to submit the original lease token and require Core to
        // confirm the disposition. The mutable queue row supplies no completion.
        const status = await this.core.status(book, current);
        const previous = status.chapters.find(chapter => chapter.index === index && chapter.state === 'failed');
        await this.offline.recoverSelectedChapter(session, data, index, current, previous?.lastError);
      } finally {
        this.recoveringChapters.delete(recoveryKey);
      }
    });
  }

  async submit(session: RemoteReadingSession, indexes?: number[]): Promise<SharedDownloadAcceptance> {
    const book: ShelfBook = { sourceId: session.identity.sourceId, bookId: session.identity.bookId,
      title: session.book.title, author: session.book.author, coverUrl: session.book.coverUrl,
      kind: session.book.kind, contentKind: session.contentKind, addedAt: Date.now() };
    await this.runtime.waitForDownloadStorageIdle?.();
    await this.restore();
    const key = downloadKey(book.sourceId, book.bookId);
    return this.serial(key, (): Promise<SharedDownloadAcceptance> => this.admit(book, session, indexes));
  }

  async submitBook(book: ShelfBook, indexes?: number[], expectedChapters?: SharedDownloadExpectedChapter[]): Promise<SharedDownloadAcceptance> {
    this.assertBook(book);
    await this.runtime.waitForDownloadStorageIdle?.();
    await this.restore();
    return this.serial(downloadKey(book.sourceId, book.bookId), async (): Promise<SharedDownloadAcceptance> => {
      const session = await this.resolve(book);
      this.verifyChapters(session, indexes, expectedChapters);
      return this.admit(book, session, indexes);
    });
  }

  private async admit(book: ShelfBook, session: RemoteReadingSession, indexes?: number[]): Promise<SharedDownloadAcceptance> {
    this.assertCurrent();
    this.assertBook(book);
    const key = downloadKey(book.sourceId, book.bookId);
    const selected = this.selected(session, indexes);
    if (selected.length === 0) throw new SharedDownloadAdmissionError('没有可下载的章节');
    let item = this.work.get(key);
    const running = item !== undefined && (item.busy !== undefined || item.job.status === 'queued');
    if (item !== undefined && running) {
      this.verifySameSelection(item.session, session, selected);
      const wasRequested = new Set(item.job.requestedIndexes);
      item.remaining = item.remaining.concat(selected.filter(index => !wasRequested.has(index)));
      item.job.requestedIndexes = this.merge(item.job.requestedIndexes, selected);
      item.job.retainedIndexes = this.merge(item.job.retainedIndexes, selected);
      item.job.totalChapters = item.job.requestedIndexes.length;
    } else {
      const current = (): boolean => this.current();
      const status = await this.core.status(book, current);
      const selectedSet = new Set(selected);
      let completed: Set<number>;
      if (session.contentKind === 'manga') {
        const view = await this.core.rows(book, current);
        completed = new Set(view.chapters.filter(chapter => chapter.saved && selectedSet.has(chapter.index))
          .map(chapter => chapter.index));
      } else {
        completed = new Set(status.chapters.filter(row => row.state === 'completed' &&
          (row.cachedBytes ?? 0) > 0 && selectedSet.has(row.index)).map(row => row.index));
      }
      const retained = this.merge(item?.job.retainedIndexes ?? [], selected);
      const job: SharedDownloadJob = { key, sourceId: book.sourceId, bookId: book.bookId, book,
        status: 'queued', requestedIndexes: selected, retainedIndexes: retained, pausedIndexes: [],
        completedChapters: completed.size, totalChapters: selected.length, error: '', revision: 0 };
      item = { job, session, remaining: selected.filter(index => !completed.has(index)), completed, stopped: false, controlling: false };
      for (const chapter of status.chapters) {
        if (selectedSet.has(chapter.index) && chapter.state === 'paused')
          await this.core.control(book, chapter.index, 'resume', true);
      }
      this.assertCurrent();
      this.work.set(key, item);
    }
    this.publish(item);
    this.drain();
    return { key, accepted: true, alreadyRunning: running, requestedChapters: selected.length };
  }

  async operate(action: SharedDownloadAction, target: SharedDownloadTarget): Promise<SharedDownloadAcceptance | undefined> {
    if (action === 'download') return this.submitBook(target.book, target.chapterIndexes, target.expectedChapters);
    const book = target.book;
    this.assertBook(book);
    await this.runtime.waitForDownloadStorageIdle?.();
    await this.restore();
    const key = downloadKey(book.sourceId, book.bookId);
    return this.serial(key, async (): Promise<SharedDownloadAcceptance | undefined> => {
      const item = this.work.get(key);
      // Every control is qualified against the presently published chapter URLs.
      const session = await this.resolve(book, action !== 'resume' && item !== undefined);
      this.verifyChapters(session, target.chapterIndexes, target.expectedChapters);
      let destination: number[] | undefined = target.chapterIndexes;
      if (action === 'resume') {
        if (item === undefined) {
          const status = await this.core.status(book, (): boolean => this.current());
          const readableSet = new Set(this.selected(session, undefined));
          if (destination === undefined) {
            destination = status.chapters
              .filter(chapter => readableSet.has(chapter.index) && chapter.state === 'paused')
              .map(chapter => chapter.index);
          } else {
            const requested = this.selected(session, destination);
            const stateByIndex = new Map(status.chapters.map(chapter => [chapter.index, chapter.state]));
            destination = requested.filter(index => {
              const state = stateByIndex.get(index);
              return state === 'paused' || state === 'failed';
            });
          }
          if (destination.length === 0) throw new SharedDownloadAdmissionError('没有可继续的下载任务');
        } else if (destination === undefined) {
          destination = item.job.status === 'failed'
            ? this.merge(item.job.pausedIndexes, item.remaining)
            : item.job.pausedIndexes.slice();
          if (destination.length === 0) throw new SharedDownloadAdmissionError('没有可继续的下载任务');
        }
      }
      const selected = this.selected(session, destination);
      if (action !== 'delete' && selected.length === 0) throw new SharedDownloadAdmissionError('没有可操作的章节');
      const selectedSet = new Set(selected);
      const expectedManga = action === 'delete' && session.contentKind === 'manga' ? target.expectedChapters : undefined;
      const queueAction: DownloadControl = action === 'delete' ? 'cancel' : action;
      let withdrawing = false;
      if (item !== undefined) {
        this.verifySameSelection(item.session, session, selected);
        item.controlling = true;
        if (queueAction !== 'resume') {
          item.withdraw = selectedSet;
          withdrawing = item.activeIndex !== undefined && selectedSet.has(item.activeIndex);
        }
      }
      try {
        if (withdrawing) await this.controlSelected(book, session, selectedSet, queueAction, expectedManga);
        if (item?.busy !== undefined) await item.busy;
        this.assertCurrent();
        await this.controlSelected(book, session, selectedSet, queueAction, expectedManga);
        if (withdrawing && session.contentKind !== 'manga') await this.recover(book, (): boolean => this.current());
        if (action === 'resume') {
          if (item !== undefined) {
            item.remaining = this.merge(item.remaining, selected.filter(index => !item.completed.has(index)));
            item.job.pausedIndexes = item.job.pausedIndexes.filter(index => !selectedSet.has(index));
            item.job.requestedIndexes = this.merge(item.job.requestedIndexes, selected);
            item.job.retainedIndexes = this.merge(item.job.retainedIndexes, selected);
            item.job.totalChapters = item.job.requestedIndexes.length;
            item.job.error = '';
            item.stopped = false;
            item.job.status = 'queued';
            this.publish(item);
            return { key, accepted: true, alreadyRunning: false, requestedChapters: selected.length };
          }
          return this.admit(book, session, selected);
        }
        if (item !== undefined) {
          item.remaining = item.remaining.filter(index => !selectedSet.has(index));
          if (action === 'pause') {
            const pausable = selected.filter(index => item.job.requestedIndexes.includes(index) && !item.completed.has(index));
            item.job.pausedIndexes = this.merge(item.job.pausedIndexes, pausable);
          } else {
            item.job.pausedIndexes = item.job.pausedIndexes.filter(index => !selectedSet.has(index));
          }
          if (action === 'cancel' || action === 'delete') {
            item.job.requestedIndexes = item.job.requestedIndexes.filter(index => !selectedSet.has(index));
            item.job.totalChapters = item.job.requestedIndexes.length;
          }
          item.job.status = item.remaining.length > 0
            ? (item.stopped ? 'failed' : 'queued')
            : (item.job.pausedIndexes.length > 0 ? 'paused' : 'cancelled');
          if (action !== 'delete') this.publish(item);
        }
        if (action === 'delete') {
          const cleared: number[] = [];
          try {
            const current = (): boolean => this.current();
            if (session.contentKind === 'manga') {
              const result = await this.manga.deleteSelectedDownloads(session,
                target.chapterIndexes === undefined ? undefined : selected, target.expectedChapters, current);
              if (result.protectedVersions > 0) throw new SharedDownloadAdmissionError('受保护的漫画下载已保留');
              if (item !== undefined) {
                item.job.retainedIndexes = item.job.retainedIndexes.filter(index => !selectedSet.has(index));
                selected.forEach(index => item.completed.delete(index));
                item.job.completedChapters = item.completed.size;
              }
            } else {
              if (target.chapterIndexes === undefined) {
                await this.offline.clearBook(session, current);
                await this.runtime.releaseLegacyDownloadProtection?.(book.sourceId, book.bookId, undefined);
                if (item !== undefined) {
                  item.job.retainedIndexes = item.job.retainedIndexes.filter(index => !selectedSet.has(index));
                  selected.forEach(index => item.completed.delete(index));
                  item.job.completedChapters = item.completed.size;
                }
              } else {
                for (const index of selected) {
                  await this.offline.clearChapter(session, index, current);
                  cleared.push(index);
                  if (item !== undefined) {
                    item.job.retainedIndexes = item.job.retainedIndexes.filter(retained => retained !== index);
                    item.completed.delete(index);
                    item.job.completedChapters = item.completed.size;
                  }
                }
                if (cleared.length > 0) {
                  const prefix = cleared.splice(0);
                  await this.runtime.releaseLegacyDownloadProtection?.(book.sourceId, book.bookId, prefix);
                }
              }
            }
          } catch (error) {
            if (session.contentKind !== 'manga' && target.chapterIndexes !== undefined && cleared.length > 0) {
              await this.runtime.releaseLegacyDownloadProtection?.(book.sourceId, book.bookId, cleared).catch((): void => {
                /* Best-effort legacy protection release for already-deleted chapter prefix. */
              });
            }
            if (item !== undefined) this.publish(item);
            throw error;
          }
          if (item !== undefined) {
            if (target.chapterIndexes === undefined ||
              (item.remaining.length === 0 && item.job.pausedIndexes.length === 0 &&
                item.job.retainedIndexes.length === 0 && item.job.completedChapters === 0)) {
              this.work.delete(key);
              this.publish();
            } else {
              this.publish(item);
            }
          }
        }
        return undefined;
      } finally {
        if (item !== undefined) {
          item.controlling = false;
          item.withdraw = undefined;
        }
        this.drain();
      }
    });
  }

  private async controlSelected(book: ShelfBook, session: RemoteReadingSession,
    selected: Set<number>, action: DownloadControl, expected?: SharedDownloadExpectedChapter[]): Promise<void> {
    const status = await this.core.status(book, (): boolean => this.current());
    if (expected !== undefined) {
      const byIndex = new Map(status.chapters.map(row => [row.index, row]));
      for (const proof of expected) {
        const row = byIndex.get(proof.chapterIndex);
        if (row?.url !== proof.chapterId ||
          (proof.manifestVersion !== undefined && proof.manifestVersion !== (row?.mangaManifestVersion ?? null))) {
          throw new SharedDownloadAdmissionError('漫画目录或下载版本已变化，请重新选择章节');
        }
      }
    }
    const catalog = new Map(session.entries.map(row => [row.index, row.url]));
    for (const chapter of status.chapters) {
      const eligible = action === 'resume'
        ? chapter.state === 'paused'
        : action === 'pause'
          ? (chapter.state === 'queued' || chapter.state === 'inProgress' || chapter.state === 'failed')
          : (chapter.state === 'queued' || chapter.state === 'inProgress' || chapter.state === 'paused' || chapter.state === 'failed');
      if (!selected.has(chapter.index) || !eligible) continue;
      if (catalog.get(chapter.index) !== chapter.url) throw new SharedDownloadAdmissionError('目录已变化，请重新选择章节');
      await this.core.control(book, chapter.index, action);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.listeners.clear();
    await Promise.allSettled(Array.from(this.mutations.values()).concat(Array.from(this.work.values())
      .map(item => item.busy ?? Promise.resolve())));
  }

  private drain(): void {
    if (!this.current()) return;
    for (const item of this.work.values()) {
      if (this.active >= 2) break;
      if (item.busy !== undefined || item.controlling || item.stopped || item.job.status !== 'queued') continue;
      this.active += 1;
      item.job.status = 'downloading';
      this.publish(item);
      const owns = item.session.contentKind === 'manga'
        ? this.runtime.captureMangaImageContentValidity?.(item.job.sourceId, item.job.bookId)
        : this.runtime.captureReadingContentValidity?.(item.job.sourceId, item.job.bookId);
      const current = (): boolean => this.current() && owns?.() !== false;
      item.busy = this.run(item, current).finally((): void => {
        item.busy = undefined;
        this.active -= 1;
        this.drain();
      });
    }
  }

  private async run(item: Work, current: () => boolean): Promise<void> {
    try {
      const session = item.session;
      const text = session.contentKind !== 'manga';
      if (text) await this.recover(item.job.book, current);
      while (item.remaining.length > 0 && current() && !item.controlling) {
        const index = item.remaining[0];
        item.activeIndex = index;
        const ownsChapter = (): boolean => current() && item.withdraw?.has(index) !== true;
        const result = await this.offline.prefetchSelectedChapter(session, index, ownsChapter);
        if (text) await this.core.finishTextPrefetch(item.job.book);
        if (!ownsChapter()) break;
        if (result.failedChapters > 0) throw new Error(result.firstFailure?.reason ?? '下载失败');
        if (result.completedChapters !== 1) {
          // Some Core paths return no new lease when a chapter is already
          // cached. Its cache-only, physical projection must prove completion.
          const verified = await this.core.rows(item.job.book, current);
          if (!verified.chapters.some(chapter => chapter.index === index && chapter.saved))
            throw new Error('章节尚未完整保存，请继续下载');
        }
        item.remaining.shift();
        item.activeIndex = undefined;
        item.completed.add(index);
        item.job.completedChapters = item.completed.size;
        this.publish(item);
      }
      if (!current()) throw new Error('书源或内容已变化，请重新读取目录后下载');
      item.job.status = item.remaining.length > 0 ? 'queued' : item.job.pausedIndexes.length > 0 ? 'paused' : 'completed';
      item.job.error = '';
    } catch (error) {
      const withdrawn = item.activeIndex !== undefined && item.withdraw?.has(item.activeIndex) === true;
      item.stopped = !withdrawn;
      item.job.status = withdrawn ? 'queued' : 'failed';
      item.job.error = withdrawn ? '' : readingOfflineFailureHint(error as Error) || '下载未完成，请重试';
    } finally {
      item.activeIndex = undefined;
    }
    this.publish(item);
  }

  private async resolve(book: ShelfBook, cacheOnly: boolean = false): Promise<RemoteReadingSession> {
    this.assertBook(book);
    const current = (): boolean => this.current();
    const kind = book.contentKind ?? await this.sourceKind(book.sourceId);
    if (kind !== 'text' && kind !== 'manga') throw new SharedDownloadAdmissionError('当前下载页不支持此类内容');
    const acquisition = this.runtime.bookAcquisitions?.();
    let sourceVersion: string | undefined;
    let sourceVersionUnavailable = false;
    try { sourceVersion = await acquisition?.currentSourceVersion(book.sourceId); }
    catch (error) {
      if (!cacheOnly || book.contentKind === undefined) throw error;
      sourceVersionUnavailable = true;
      console.warn(`Download source version unavailable: ${diagnosticCodeOf(errorMessageOf(error))}`);
    }
    const seed: RemoteReadingBookSeed = { title: book.title, author: book.author, coverUrl: book.coverUrl,
      sourceId: book.sourceId, bookId: book.bookId, detailUrl: book.bookId, contentKind: kind,
      sourceVersion };
    try {
      const contextIsCurrent = !sourceVersionUnavailable && (acquisition === undefined || sourceVersion !== undefined);
      const session = await ReadingSessionGateway.openCachedCatalogSession(this.runtime, seed, current, contextIsCurrent,
        kind === 'manga', sourceVersionUnavailable);
      if (session.contentKind === undefined) session.contentKind = kind;
      if (session.contentKind !== kind) throw new SharedDownloadAdmissionError('书源内容类型已变化');
      return session;
    } catch (error) {
      if (cacheOnly || error instanceof SharedDownloadAdmissionError) throw error;
      this.assertCurrent();
      return ReadingSessionGateway.acquireRemoteSession(this.runtime, seed, { isCurrent: current, allowMangaCatalog: kind === 'manga' });
    }
  }

  private async sourceKind(sourceId: string): Promise<'manga' | 'text'> {
    const data = (await this.runtime.request('source.list', { sourceId })).data;
    if (!Array.isArray(data['sources']) || data['sources'].length !== 1) throw new SharedDownloadAdmissionError('未找到书源');
    const source = data['sources'][0] as Record<string, unknown>;
    const rules = source['bookSource'] as Record<string, unknown> | undefined;
    const kind = rules?.['bookSourceType'];
    const normalizedKind = kind === undefined || kind === null ? 0 : kind;
    if (source['sourceId'] !== sourceId || (typeof normalizedKind !== 'string' && typeof normalizedKind !== 'number'))
      throw new SharedDownloadAdmissionError('下载内容类型需要重新确认');
    const category = classifyReaderSource({ sourceId, bookSourceType: normalizedKind,
      name: typeof source['name'] === 'string' ? source['name'] : undefined,
      baseUrl: typeof source['baseUrl'] === 'string' ? source['baseUrl'] : undefined,
      group: typeof rules?.['bookSourceGroup'] === 'string' ? rules['bookSourceGroup'] as string : undefined });
    if (category === 'novel') return 'text';
    if (category === 'comic') return 'manga';
    throw new SharedDownloadAdmissionError('当前下载页不支持此类内容');
  }

  private selected(session: RemoteReadingSession, indexes?: number[]): number[] {
    const readable = new Set(session.entries.filter(row => row.navigable !== false && row.url.trim().length > 0).map(row => row.index));
    if (indexes === undefined) return Array.from(readable).sort((left, right) => left - right);
    if (indexes.some(index => !readable.has(index))) throw new SharedDownloadAdmissionError('目录已变化，请重新选择章节');
    return this.merge([], indexes);
  }

  private verifyChapters(session: RemoteReadingSession, indexes?: number[], expected?: SharedDownloadExpectedChapter[]): void {
    if (expected === undefined) return;
    const selected = this.selected(session, indexes);
    const proofs = new Map(expected.map(row => [row.chapterIndex, row.chapterId]));
    const catalog = new Map(session.entries.map(row => [row.index, row.url]));
    if (expected.length !== selected.length || proofs.size !== selected.length ||
      selected.some(index => proofs.get(index) !== catalog.get(index)))
      throw new SharedDownloadAdmissionError('目录已变化，请重新选择章节');
  }

  private verifySameSelection(previous: RemoteReadingSession, next: RemoteReadingSession, indexes: number[]): void {
    const old = new Map(previous.entries.map(entry => [entry.index, entry.url]));
    const fresh = new Map(next.entries.map(entry => [entry.index, entry.url]));
    if (indexes.some(index => old.get(index) !== fresh.get(index)))
      throw new SharedDownloadAdmissionError('目录已变化，请重新选择章节');
  }

  private merge(first: number[], second: number[]): number[] {
    return Array.from(new Set(first.concat(second))).sort((left, right) => left - right);
  }

  private assertBook(book: ShelfBook): void {
    if (book.sourceId === 'local' || book.contentKind === 'audio') throw new SharedDownloadAdmissionError('当前内容不支持网络下载');
  }

  private current(): boolean { return !this.closed && this.ownsRuntime(); }
  private assertCurrent(): void { if (!this.current()) throw new Error('下载运行环境已关闭'); }

  private publish(item?: Work): void {
    this.revision += 1;
    if (item !== undefined) item.job.revision += 1;
    const state = this.snapshot();
    for (const listener of this.listeners) listener(state);
  }

  private serial<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const work = (this.mutations.get(key) ?? Promise.resolve()).then(operation);
    const tail = work.then((): void => {}, (): void => {});
    this.mutations.set(key, tail);
    void tail.then((): void => { if (this.mutations.get(key) === tail) this.mutations.delete(key); });
    return work;
  }
}
