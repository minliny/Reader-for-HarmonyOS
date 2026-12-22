import { BookRequestNotDispatchedError, type BookRequestOptions } from '../../../common/BookRequestTypes';
import type { JsonObject } from '@reader/core-harmony';
import { readerForegroundWork, type ReaderForegroundWork } from '../../../common/ReaderForegroundWork';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { MangaDownloadActionsGateway } from '../../manga/application/MangaDownloadActionsGateway';
import {
  readingDownloadsOf,
  readingEntryPreparationsOf,
  type ReadingDownloadRuntimePort,
  type ReadingDownloadsPort,
  type ReadingEntryPreparationsPort,
} from '../../../common/reading/ReadingFlowTypes';
import {
  readingDownloadServicesOf,
  type ReadingDownloadOfflinePort,
  type ReadingDownloadServicesPort,
} from '../../../common/reading/ReadingDownloadServices';
import type { CacheBookStatus } from '../../../common/reading/RemoteReadingContract';
import { diagnosticCodeOf, errorMessageOf } from '../../../common/ErrorMessage';
import { readingOfflineFailureHint } from '../../../common/reading/ReadingOfflineFailure';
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
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import {
  DownloadCore, DownloadSourceDisabled, downloadChapterKey, downloadKey,
  type DownloadChapterIdentity, type DownloadControl, type PrefetchRecoveryOptions,
} from './DownloadCore';
import type { PendingDownloadQueueEntry } from './SharedDownloadStorageGateway';

interface PendingQueueStore {
  loadPendingQueueEntry(book: { sourceId: string; bookId: string; addedAt: number; contentKind?: 'text' | 'manga' | 'audio' }):
    Promise<PendingDownloadQueueEntry | undefined>;
  savePendingQueueEntry(entry: PendingDownloadQueueEntry): Promise<void>;
  removePendingQueueEntry(sourceId: string, bookId: string): Promise<void>;
}
interface DownloadStorageGatewayProvider {
  getDownloadStorageGateway?: () => unknown;
}

export type SharedDownloadAction = ReadingDownloadAction;
export type SharedDownloadExpectedChapter = ReadingDownloadExpectedChapter;
export interface SharedDownloadTarget extends ReadingDownloadTarget {
  expectedAddedAt?: number;
  admitBeforeDispatch?: () => boolean;
}
export interface SharedDownloadSubmitBookOptions {
  expectedCatalogVersion?: string;
  expectedAddedAt?: number;
  admitBeforeDispatch?: () => boolean;
}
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
  processedChapters: number;
  totalChapters: number;
  error: string;
  revision: number;
}

class DownloadAdmissionDeferred extends Error {}
type DeferredRecovery = { book: ShelfBook; withdrawn?: Set<number> };
type WaitingAdmission = { key: string; withdrawn: Set<number> };

interface RetainedDownloadTargets {
  paused: number[];
  failed: Map<number, string>;
}

interface Work {
  job: SharedDownloadJob;
  session: RemoteReadingSession;
  remaining: number[];
  completed: Set<number>;
  processed: Set<number>;
  failed: Map<number, string>;
  busy?: Promise<void>;
  stopped: boolean;
  controlling: boolean;
  activeRange?: [number, number];
  pausedTextRange?: [number, number];
  cancelActiveRange?: boolean;
  withdraw?: Set<number>;
  clearFenceGeneration?: number;
  clearFencePrev?: {
    stopped: boolean;
    controlling: boolean;
    cancelActiveRange?: boolean;
    withdraw?: Set<number>;
  };
}

export interface SharedDownloadCoordinatorSnapshot {
  books: ShelfBook[];
  jobs: SharedDownloadJob[];
  restoring: boolean;
  error: string;
  changedBook?: ShelfBook;
}

const TEXT_PREFETCH_RANGE_LIMIT = 64;

// Core owns committed chapters and their queue state. This bounded book
// scheduler only holds unfinished work for the live runtime.
export class SharedDownloadCoordinator implements ReadingDownloadCoordinatorPort {
  private readonly core: DownloadCore;
  private offlinePort?: ReadingDownloadOfflinePort;
  private downloadServicesPort?: ReadingDownloadServicesPort;
  private readonly manga: MangaDownloadActionsGateway;
  private readonly work: Map<string, Work> = new Map();
  private readonly listeners: Set<(state: SharedDownloadCoordinatorSnapshot) => void> = new Set();
  private readonly mutations: Map<string, Promise<void>> = new Map();
  private readonly queueOps: Map<string, Promise<void>> = new Map();
  private readonly activeQueueOps: Set<Promise<void>> = new Set();
  private readonly queueOpFailures: Map<string, { error: unknown; book?: ShelfBook }> = new Map();
  private readonly queueReadFailures: Map<string, { error: unknown; book?: ShelfBook }> = new Map();
  private readonly activeClearFences: Map<string, number> = new Map();
  private readonly retiringProducers: Set<Promise<void>> = new Set();
  private readonly recoveringChapters: Map<string, DownloadChapterIdentity> = new Map();
  private restoreWork?: Promise<void>;
  private deferredRecoveryWork?: Promise<void>;
  private restoreEpoch: number = 0;
  private active: number = 0;
  private revision: number = 0;
  private closed: boolean = false;
  private readonly foreground: ReaderForegroundWork;
  private readonly stopForegroundObservation: () => void;
  private readonly unregisterActivationReset: () => void;
  private readonly deferredRecovery = new Map<string, DeferredRecovery>();
  private readonly deferredRecoveryFailures = new Set<string>();
  private readonly waitingAdmissions = new Set<WaitingAdmission>();
  private recoveringDeferred = false;
  private restoring: boolean = false;
  private error: string = '';

  private readonly runtime: ReadingDownloadRuntimePort;
  private readonly downloads: ReadingDownloadsPort;
  private readonly preparations: ReadingEntryPreparationsPort;
  private readonly ownsRuntime: () => boolean;
  private readonly hasShelfProvider: boolean;
  private readonly shelf: (current: () => boolean, background: boolean) => Promise<ShelfBook[]>;

  constructor(runtime: ReadingDownloadRuntimePort, ownsRuntime: () => boolean,
    shelf?: (current: () => boolean, background: boolean) => Promise<ShelfBook[]>) {
    this.runtime = runtime;
    this.foreground = readerForegroundWork(runtime);
    this.stopForegroundObservation = this.foreground.observe((): void => {
      if (this.foreground.isForeground()) this.deferredRecoveryFailures.clear();
      this.resumeDeferredRecovery();
      this.drain();
    });
    this.downloads = readingDownloadsOf(runtime);
    this.preparations = readingEntryPreparationsOf(runtime);
    this.ownsRuntime = ownsRuntime;
    this.hasShelfProvider = shelf !== undefined;
    this.shelf = shelf ?? (async (): Promise<ShelfBook[]> => []);
    this.core = new DownloadCore(runtime);
    this.manga = new MangaDownloadActionsGateway(runtime);
    this.unregisterActivationReset = registerLibraryActivationCacheReset((): void => {
      this.resetLibraryScopedState();
    }, runtime);
  }

  private downloadServices(): ReadingDownloadServicesPort {
    return this.downloadServicesPort ??= readingDownloadServicesOf(this.runtime);
  }

  private offlineGateway(): ReadingDownloadOfflinePort {
    return this.offlinePort ??= this.downloadServices().createDownloadOfflineGateway(this.runtime, this.ownsRuntime,
      (method: string, params?: JsonObject, options?: BookRequestOptions) => {
        if (params === undefined) return Promise.reject(new Error('下载请求缺少身份'));
        const sourceId = params['sourceId'];
        const bookId = params['bookId'];
        const item = typeof sourceId === 'string' && typeof bookId === 'string' ? this.work.get(downloadKey(sourceId, bookId)) : undefined;
        // The explicit control waits for its book's in-flight lease handoff.
        const background = method !== 'cache.chapter.materialization.report' || item?.withdraw === undefined;
        return this.core.requestExact(method, params, options, background);
      });
  }

  private retainRetiringProducer(promise?: Promise<void>): void {
    if (promise === undefined || this.retiringProducers.has(promise)) return;
    this.retiringProducers.add(promise);
    const done = (): void => { this.retiringProducers.delete(promise); };
    void promise.then(done, done);
  }

  private resetLibraryScopedState(): void {
    this.offlinePort?.retireLiveClears();
    this.recoveringChapters.clear();
    this.retainRetiringProducer(this.restoreWork);
    this.retainRetiringProducer(this.deferredRecoveryWork);
    for (const item of this.work.values()) {
      item.stopped = true;
      item.cancelActiveRange = true;
      item.remaining.length = 0;
      this.retainRetiringProducer(item.busy);
    }
    this.work.clear();
    this.activeClearFences.clear();
    this.deferredRecovery.clear();
    this.deferredRecoveryFailures.clear();
    this.restoreEpoch += 1;
    this.foreground.recheckWaiters();
    this.restoreWork = undefined;
    this.deferredRecoveryWork = undefined;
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
        completedChapters: job.completedChapters, processedChapters: job.processedChapters,
        totalChapters: job.totalChapters, error: job.error, revision: job.revision };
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
    for (const [key, entry] of this.deferredRecovery) candidates.set(key, entry.book);
    if (!current()) return;
    this.error = '';
    this.deferredRecoveryFailures.clear();
    const books = Array.from(candidates.values());
    for (let offset = 0; offset < books.length && current(); offset += 4) {
      await Promise.all(books.slice(offset, offset + 4).map(book => this.restoreBook(book, current)));
    }
    if (current()) {
      this.publish();
      this.drain();
    }
  }

  restore(): Promise<void> {
    if (this.restoreWork !== undefined) return this.restoreWork;
    const epoch = this.restoreEpoch;
    this.restoring = true;
    this.restoreWork = this.reconcileReceipts().then((): void => {
      if (epoch !== this.restoreEpoch) return;
      this.restoreWork = undefined;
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

  private pendingQueueStore(): PendingQueueStore | undefined {
    const downloads = this.runtime.downloads as unknown as DownloadStorageGatewayProvider | undefined;
    const candidate = downloads?.getDownloadStorageGateway?.() as Partial<PendingQueueStore> | undefined;
    if (typeof candidate?.loadPendingQueueEntry === 'function' &&
      typeof candidate.savePendingQueueEntry === 'function' &&
      typeof candidate.removePendingQueueEntry === 'function') {
      return candidate as PendingQueueStore;
    }
    return undefined;
  }

  private enqueueQueueOp<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const run = (this.queueOps.get(key) ?? Promise.resolve()).then(operation, operation);
    const tail = run.then((): void => {}, (): void => {});
    this.queueOps.set(key, tail);
    const tracked: Promise<void> = run.then((): void => {});
    this.activeQueueOps.add(tracked);
    const cleanup = (): void => {
      this.activeQueueOps.delete(tracked);
      if (this.queueOps.get(key) === tail) this.queueOps.delete(key);
    };
    void tracked.then(cleanup, cleanup);
    return run;
  }

  private trackBackgroundQueueOp(promise: Promise<void>): void {
    void promise.catch((): void => {
      // Failure is already retained in queueOpFailures and activeQueueOps for close() and snapshot().error.
    });
  }

  private recordQueueOpFailure(
    key: string,
    error: unknown,
    book: ShelfBook | undefined,
  ): void {
    this.queueOpFailures.set(key, { error, book });
    this.error = readingOfflineFailureHint(error as Error) || '下载队列状态暂未同步，请刷新核对';
  }

  private recordQueueReadFailure(key: string, error: unknown, book: ShelfBook | undefined): void {
    this.queueReadFailures.set(key, { error, book });
    this.error = readingOfflineFailureHint(error as Error) || '下载队列状态暂未同步，请刷新核对';
  }

  private isBookClearFenced(key: string): boolean {
    return (this.activeClearFences.get(key) ?? 0) > 0;
  }

  private async syncPersistedQueue(item: Work, current: () => boolean): Promise<void> {
    const key = item.job.key;
    if (this.pendingQueueStore() === undefined || !current() || item.stopped || this.work.get(key) !== item) return;
    await this.enqueueQueueOp(key, async (): Promise<void> => {
      const store = this.pendingQueueStore();
      if (store === undefined || !current() || item.stopped || this.work.get(key) !== item) return;
      try {
        if (item.remaining.length === 0) {
          await store.removePendingQueueEntry(item.job.sourceId, item.job.bookId);
        } else {
          await store.savePendingQueueEntry({
            sourceId: item.job.sourceId,
            bookId: item.job.bookId,
            addedAt: item.job.book.addedAt,
            contentKind: item.session.contentKind ?? item.job.book.contentKind,
            catalogVersion: item.session.catalogVersion,
            title: item.job.book.title,
            author: item.job.book.author,
            remainingIndexes: item.remaining.slice(),
          });
        }
        this.queueOpFailures.delete(key);
      } catch (error) {
        console.warn(`Download queue persistence unavailable: ${diagnosticCodeOf(errorMessageOf(error))}`);
        this.recordQueueOpFailure(key, error, item.job.book);
        throw error;
      }
    });
  }

  private async clearPersistedQueue(
    sourceId: string,
    bookId: string,
    current: () => boolean,
    book?: ShelfBook,
  ): Promise<void> {
    const key = downloadKey(sourceId, bookId);
    await this.enqueueQueueOp(key, async (): Promise<void> => {
      const store = this.pendingQueueStore();
      if (store === undefined || !current()) return;
      try {
        await store.removePendingQueueEntry(sourceId, bookId);
        this.queueOpFailures.delete(key);
      } catch (error) {
        console.warn(`Download queue cleanup unavailable: ${diagnosticCodeOf(errorMessageOf(error))}`);
        this.recordQueueOpFailure(key, error, book);
        throw error;
      }
    });
  }

  private async resolveQueueBook(book: ShelfBook, current: () => boolean): Promise<ShelfBook> {
    if (book.addedAt > 0) return book;
    try {
      if (this.runtime.supportsCoreCapability?.('bookshelf.v1') === true) {
        return await this.core.qualifyBook(book, current, false, true);
      }
      if (this.hasShelfProvider) {
        const shelf = await this.shelf(current, false);
        return shelf.find(row => row.sourceId === book.sourceId && row.bookId === book.bookId) ?? book;
      }
    } catch (error) {
      console.warn(`Download queue book qualification unavailable: ${diagnosticCodeOf(errorMessageOf(error))}`);
    }
    return book;
  }

  private async prunePersistedQueueMatching(
    book: ShelfBook,
    shouldRemove: (index: number) => boolean,
    current: () => boolean,
  ): Promise<void> {
    const key = downloadKey(book.sourceId, book.bookId);
    await this.enqueueQueueOp(key, async (): Promise<void> => {
      const store = this.pendingQueueStore();
      if (store === undefined || !current()) return;
      try {
        const persisted = await store.loadPendingQueueEntry(book);
        if (persisted === undefined || !current()) {
          return;
        }
        const remainingIndexes = persisted.remainingIndexes.filter(index => !shouldRemove(index));
        if (remainingIndexes.length === persisted.remainingIndexes.length) {
          return;
        }
        if (remainingIndexes.length === 0) {
          await store.removePendingQueueEntry(book.sourceId, book.bookId);
        } else {
          await store.savePendingQueueEntry({
            sourceId: persisted.sourceId,
            bookId: persisted.bookId,
            addedAt: persisted.addedAt,
            contentKind: persisted.contentKind,
            catalogVersion: persisted.catalogVersion,
            title: persisted.title,
            author: persisted.author,
            remainingIndexes,
          });
        }
        this.queueOpFailures.delete(key);
      } catch (error) {
        console.warn(`Download queue prune unavailable: ${diagnosticCodeOf(errorMessageOf(error))}`);
        this.recordQueueOpFailure(key, error, book);
        throw error;
      }
    });
  }

  private prunePersistedQueue(
    book: ShelfBook,
    removedIndexes: ReadonlySet<number>,
    current: () => boolean,
  ): Promise<void> {
    return this.prunePersistedQueueMatching(book, index => removedIndexes.has(index), current);
  }

  private async loadPersistedQueue(
    book: ShelfBook,
    current: () => boolean = (): boolean => this.current(),
  ): Promise<PendingDownloadQueueEntry | undefined> {
    if (!current() || this.pendingQueueStore() === undefined) return undefined;
    const key = downloadKey(book.sourceId, book.bookId);
    return this.enqueueQueueOp(key, async (): Promise<PendingDownloadQueueEntry | undefined> => {
      const store = this.pendingQueueStore();
      if (!current() || store === undefined) return undefined;
      try {
        const entry = await store.loadPendingQueueEntry(book);
        this.queueReadFailures.delete(key);
        return entry;
      } catch (error) {
        console.warn(`Download queue load unavailable: ${diagnosticCodeOf(errorMessageOf(error))}`);
        this.recordQueueReadFailure(key, error, book);
        throw error;
      }
    });
  }

  private async restoreBook(book: ShelfBook, current: () => boolean): Promise<void> {
    if (!current() || book.sourceId === 'local' || book.contentKind === 'audio') return;
    if (book.contentKind === 'manga' && this.runtime.supportsCoreCapability?.('manga.offline.v1') === false) return;
    const key = downloadKey(book.sourceId, book.bookId);
    if (this.work.get(key)?.busy !== undefined || this.isBookClearFenced(key)) return;
    try {
      await this.serial(key, async (): Promise<void> => {
        const item = this.work.get(key);
        const deferred = this.deferredRecovery.get(key);
        if (!current() || item?.busy !== undefined || this.isBookClearFenced(key)) return;
        if (book.contentKind === 'manga') {
          await this.restoreQueuedChapters(book, current);
          return;
        }
        if (item?.pausedTextRange !== undefined) {
          if (deferred?.withdrawn !== undefined) await this.recoverWithdrawal(item, deferred.withdrawn, current);
          else this.deferredRecovery.delete(key);
          return;
        }
        const receiptState: { resolved: boolean } = { resolved: false };
        const recovered = await this.recover(book, current, deferred?.withdrawn, {
          onReceiptResolved: (): void => { receiptState.resolved = true; },
        });
        if (!current()) return;
        if (recovered) {
          if (item !== undefined) item.pausedTextRange = undefined;
          this.deferredRecovery.delete(key);
          const persisted = await this.loadPersistedQueue(book, current);
          if (!current()) return;
          // Skip re-enqueueing when an active receipt just settled on this pass unless a persisted >64-ch tail remains;
          // preserves receipt settlement tests forbidding immediate prefetch/source.list during the settling reconcile.
          if (!receiptState.resolved || persisted !== undefined) {
            await this.restoreQueuedChapters(book, current, persisted, true);
          }
        } else if (current()) this.deferredRecovery.set(key, deferred ?? { book });
      });
      this.resumeDeferredRecovery();
    } catch (error) {
      if (current()) {
        if (this.deferredRecovery.has(key)) this.deferredRecoveryFailures.add(key);
        this.error = readingOfflineFailureHint(error as Error) || '部分下载的原操作尚未确认';
      }
    }
  }

  private async restoreQueuedChapters(
    book: ShelfBook,
    current: () => boolean,
    preloadedPersisted?: PendingDownloadQueueEntry,
    hasLoadedPersisted: boolean = false,
  ): Promise<void> {
    const key = downloadKey(book.sourceId, book.bookId);
    if (!current() || this.work.get(key) !== undefined || this.isBookClearFenced(key)) return;
    const persisted = hasLoadedPersisted ? preloadedPersisted : await this.loadPersistedQueue(book, current);
    if (!current() || this.work.get(key) !== undefined || this.isBookClearFenced(key)) return;
    const status = await this.core.status(book, current, true);
    if (!current() || this.work.get(key) !== undefined || this.isBookClearFenced(key) || status.raw['chapterStatesIncluded'] === false) return;
    const isManga = book.contentKind === 'manga';
    const validRow = (row: { navigable?: boolean; url?: string }): boolean =>
      row.navigable !== false && typeof row.url === 'string' && row.url.trim().length > 0;
    // Core startup converts orphaned inProgress rows to queued/failed; live inProgress belongs to an active command.
    const queuedRows = status.chapters.filter(row => validRow(row) && row.state === 'queued');
    const pausedRows = status.chapters.filter(row => validRow(row) && row.state === 'paused');
    const rowByIndex = new Map(status.chapters.map(row => [row.index, row]));
    let tailIndexes: number[] = [];
    let staleTail = false;
    if (persisted !== undefined) {
      const tocReady = status.raw['tocAvailable'] === true;
      const catalogMatches = persisted.catalogVersion === undefined || persisted.catalogVersion === status.raw['catalogVersion'];
      if (!tocReady || !catalogMatches) {
        staleTail = true;
      } else {
        tailIndexes = persisted.remainingIndexes.filter((index: number): boolean => {
          const row = rowByIndex.get(index);
          if (row === undefined || !validRow(row)) return false;
          if (row.state === 'paused' || row.state === 'cancelled' || row.state === 'failed') return false;
          if (row.state === 'completed' && (isManga || (row.cachedBytes ?? 0) > 0)) return false;
          return true;
        });
        if (tailIndexes.length === 0) staleTail = true;
      }
    }
    if (staleTail) await this.clearPersistedQueue(book.sourceId, book.bookId, current, book);
    const candidateIndexes = this.merge(queuedRows.map(row => row.index), tailIndexes);
    if (candidateIndexes.length === 0) return;
    if (!await this.core.isSourceEnabled(book.sourceId, current, true)) return;
    if (!current() || this.work.get(key) !== undefined) return;
    const session = await this.resolve(book, 'cacheOnly');
    if (!current() || this.work.get(key) !== undefined) return;
    this.verifyCatalog(session, status.raw['catalogVersion']);
    const urlByEntry = new Map(session.entries
      .filter(row => row.navigable !== false && row.url.trim().length > 0)
      .map(row => [row.index, row.url]));
    const selected = candidateIndexes.filter(index => {
      const row = rowByIndex.get(index);
      return row !== undefined && urlByEntry.get(index) === row.url;
    });
    const paused = pausedRows
      .filter(row => urlByEntry.get(row.index) === row.url)
      .map(row => row.index)
      .sort((left, right) => left - right);
    if (selected.length === 0) {
      if (persisted !== undefined) await this.clearPersistedQueue(book.sourceId, book.bookId, current, book);
      return;
    }
    const requested = this.merge(selected, paused);
    const item = this.createWork(book, session, selected, new Set<number>(), requested);
    item.job.pausedIndexes = paused;
    item.job.requestedIndexes = requested;
    item.job.totalChapters = requested.length;
    item.job.status = 'queued';
    this.work.set(key, item);
    const sameTail = persisted !== undefined && selected.length === persisted.remainingIndexes.length &&
      selected.every((index, pos) => index === persisted.remainingIndexes[pos]);
    if (persisted !== undefined && !sameTail) {
      await this.syncPersistedQueue(item, current);
    }
    if (current() && this.work.get(key) === item) this.publish(item);
  }

  private resumeDeferredRecovery(): void {
    if (!this.current() || !this.foreground.isForeground() || this.recoveringDeferred || this.deferredRecovery.size === 0) return;
    const batch = Array.from(this.deferredRecovery.entries())
      .filter(([key]) => !this.deferredRecoveryFailures.has(key) &&
        !this.isBookClearFenced(key) &&
        this.work.get(key)?.busy === undefined)
      .slice(0, 4);
    if (batch.length === 0) return;
    this.recoveringDeferred = true;
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    const batchWork = Promise.all(batch.map(([, entry]) => this.restoreBook(entry.book, current))).then(
      (): void => {},
      (): void => {},
    );
    this.deferredRecoveryWork = batchWork;
    void batchWork.finally((): void => {
      if (this.deferredRecoveryWork === batchWork) this.deferredRecoveryWork = undefined;
      this.recoveringDeferred = false;
      if (current()) this.publish();
      this.resumeDeferredRecovery();
      this.drain();
    });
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
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    if (current()) {
      const shelf = await this.shelf(current, false);
      if (current()) {
        const candidates = new Map(shelf.concat(this.books())
          .map(book => [downloadKey(book.sourceId, book.bookId), book]));
        const books = Array.from(candidates.values()).filter(book =>
          book.sourceId !== 'local' && book.contentKind !== 'manga' && book.contentKind !== 'audio');
        for (let offset = 0; offset < books.length && current(); offset += 4) {
          const batch = await Promise.all(
            books.slice(offset, offset + 4).map(book => this.core.pendingTextPrefetchChapters(book, current)),
          );
          if (!current()) break;
          for (const chapters of batch) {
            for (const chapter of chapters) {
              addChapter(protectedMap, chapter);
            }
          }
        }
      }
    }
    return {
      retainedChapters: Array.from(retainedMap.values()),
      protectedChapters: Array.from(protectedMap.values()),
    };
  }

  private async recover(book: ShelfBook, current: () => boolean, withdrawn?: Set<number>,
    options: PrefetchRecoveryOptions = {}): Promise<boolean> {
    return this.core.recoverTextPrefetch(book, async (data, legacySingle): Promise<void> => {
      if (!current()) throw new Error('下载运行环境已关闭');
      const range = data['chapterRange'];
      if (!Array.isArray(range) || range.length !== 2 || typeof range[0] !== 'number' || typeof range[1] !== 'number' ||
        !Number.isSafeInteger(range[0]) || !Number.isSafeInteger(range[1]) || range[0] < 0 || range[1] <= range[0])
        throw new Error('下载回执缺少原章节');
      const materializations = data['materializations'];
      if (Array.isArray(materializations) && materializations.length === 0) return;
      const [start, end] = range;
      const session = await this.resolve(book, 'cacheOnly');
      if (!current()) throw new Error('下载运行环境已关闭');
      const recovering: DownloadChapterIdentity[] = [];
      for (const entry of session.entries.slice(start, end)) {
        const chapter: DownloadChapterIdentity = { sourceId: book.sourceId, bookId: book.bookId, chapterIndex: entry.index };
        this.recoveringChapters.set(downloadChapterKey(chapter), chapter);
        recovering.push(chapter);
      }
      try {
        // A terminal report may have reached Core before the process stopped.
        // Replay that outcome with the exact token so Core confirms it.
        const status = await this.core.status(book, current, options.background);
        if (!current()) throw new Error('下载运行环境已关闭');
        const previous = new Map(status.chapters.map(chapter => [chapter.index, chapter]));
        // Controls can outlive the coordinator. A retired lease must not
        // cause another content or image fetch for the withdrawn chapter.
        const retired = new Set(withdrawn);
        for (const row of status.chapters) {
          if (row.state === 'cancelled' || row.state === 'paused' || row.state === 'missing') retired.add(row.index);
        }
        await this.offlineGateway().recoverTextRange(session, data, start, end, { current, previous, withdrawn: retired, legacySingle });
        if (!current()) throw new Error('下载运行环境已关闭');
      } finally {
        for (const chapter of recovering) {
          const key = downloadChapterKey(chapter);
          if (this.recoveringChapters.get(key) === chapter) this.recoveringChapters.delete(key);
        }
      }
    }, current, { ...options, onInvalidated: (start, end): Promise<void> =>
      this.invalidateRange(book, start, end, current, options.background) });
  }

  private async invalidateRange(book: ShelfBook, start: number, end: number, current: () => boolean,
    background?: boolean): Promise<void> {
    const item = this.work.get(downloadKey(book.sourceId, book.bookId));
    if (item?.pausedTextRange?.[0] !== start || item.pausedTextRange[1] !== end) return;
    // Only this admitted range lost its authority. Keep later unsubmitted
    // ranges runnable and require an explicit retry for each failed chapter.
    const status = await this.core.status(book, current, background);
    if (!current()) throw new Error('下载运行环境已关闭');
    const saved = new Set(status.chapters.filter(row => row.state === 'completed' && (row.cachedBytes ?? 0) > 0 &&
      item.session.entries[row.index]?.url === row.url).map(row => row.index));
    const reason = '原下载任务已失效，请重新选择章节';
    item.remaining = item.remaining.filter(index => {
      if (index < start || index >= end) return true;
      item.processed.add(index);
      if (saved.has(index)) item.completed.add(index);
      else item.failed.set(index, reason);
      return false;
    });
    if (item.remaining.length === 0) {
      item.job.status = item.failed.size > 0 ? 'failed' : item.job.pausedIndexes.length > 0 ? 'paused' : 'completed';
      item.job.error = item.job.status === 'failed' ? reason : '';
    }
    this.trackBackgroundQueueOp(this.syncPersistedQueue(item, current));
    // Reconciliation may publish the whole snapshot, without this item.
    this.updateProgress(item);
  }

  private async recoverForAdmission(book: ShelfBook, current: () => boolean, background: boolean = true): Promise<void> {
    const key = downloadKey(book.sourceId, book.bookId);
    const deferred = this.deferredRecovery.get(key);
    const recovered = await this.recover(book, current, deferred?.withdrawn, { background });
    if (!current()) throw new Error('下载运行环境已关闭');
    if (!recovered) throw new DownloadAdmissionDeferred();
    this.deferredRecovery.delete(key);
    const item = this.work.get(key);
    if (item !== undefined && deferred?.withdrawn !== undefined) item.pausedTextRange = undefined;
  }

  private async withForegroundAdmission<T>(key: string, operation: (withdrawn: Set<number>) => Promise<T>): Promise<T> {
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    const admission: WaitingAdmission = { key, withdrawn: new Set<number>() };
    const attempt = (): Promise<T> => {
      if (!current()) throw new Error('下载运行环境已关闭');
      // Register inside the book lane so only later controls can narrow this selection.
      this.waitingAdmissions.add(admission);
      return operation(admission.withdrawn);
    };
    try {
      while (current()) {
        try { return await this.serial(key, attempt); }
        catch (error) {
          if (!(error instanceof DownloadAdmissionDeferred)) throw error;
          if (!await this.foreground.waitForForeground(current)) break;
        }
      }
      throw new Error('下载运行环境已关闭');
    } finally { this.waitingAdmissions.delete(admission); }
  }

  async submit(session: RemoteReadingSession, indexes?: number[]): Promise<SharedDownloadAcceptance> {
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    const book: ShelfBook = { sourceId: session.identity.sourceId, bookId: session.identity.bookId,
      title: session.book.title, author: session.book.author, coverUrl: session.book.coverUrl,
      kind: session.book.kind, contentKind: session.contentKind, addedAt: 0 };
    await this.downloads.waitForDownloadStorageIdle();
    if (!current()) throw new Error('下载运行环境已关闭');
    const key = downloadKey(book.sourceId, book.bookId);
    return this.withForegroundAdmission(key, async withdrawn => {
      if (!current()) throw new Error('下载运行环境已关闭');
      // A reader can keep showing an offline catalog after its source changes.
      // Never replace its selected indexes with a newly fetched catalog.
      const acquisition = this.runtime.bookAcquisitions?.();
      if (session.requiresContextRefresh === true || (session.continuationSourceVersion === null &&
        session.sourceVersion !== undefined)) {
        throw new SharedDownloadAdmissionError('书源上下文已变化，请重新获取目录');
      }
      if (acquisition !== undefined) {
        if (session.sourceVersion === undefined) throw new SharedDownloadAdmissionError('书源上下文已变化，请重新获取目录');
        const observedSourceVersion = await acquisition.currentSourceVersion(book.sourceId);
        if (!current()) throw new Error('下载运行环境已关闭');
        if (session.sourceVersion !== observedSourceVersion) {
          throw new SharedDownloadAdmissionError('书源上下文已变化，请重新获取目录');
        }
      }
      // Reader sessions carry no shelf timestamp. Bind the task to the current
      // instance before publishing it, even if the session already has a kind.
      const exact = await this.qualifyReaderBook(book, current, session.contentKind === undefined);
      if (!current()) throw new BookRequestNotDispatchedError('书籍请求已取消');
      this.assertSyncTargetAdmission(exact, exact.addedAt);
      if (session.contentKind === undefined) {
        if (exact.contentKind !== 'text') throw new SharedDownloadAdmissionError('下载内容类型需要重新确认');
        return this.admit(exact, { ...session, contentKind: 'text' }, indexes, withdrawn, undefined, epoch);
      }
      if (exact.contentKind !== session.contentKind) throw new SharedDownloadAdmissionError('书源内容类型已变化');
      return this.admit(exact, session, indexes, withdrawn, undefined, epoch);
    });
  }

  async submitBook(
    book: ShelfBook,
    indexes?: number[],
    expectedChapters?: SharedDownloadExpectedChapter[],
    options?: SharedDownloadSubmitBookOptions,
  ): Promise<SharedDownloadAcceptance> {
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    this.assertBook(book);
    this.assertSyncTargetAdmission(book, options?.expectedAddedAt, options?.admitBeforeDispatch);
    await this.downloads.waitForDownloadStorageIdle();
    if (!current()) throw new Error('下载运行环境已关闭');
    return this.withForegroundAdmission(downloadKey(book.sourceId, book.bookId), async (withdrawn): Promise<SharedDownloadAcceptance> => {
      if (!current()) throw new Error('下载运行环境已关闭');
      const exactBook = await this.resolveAndVerifyOperateBook(
        book, options?.expectedAddedAt, options?.admitBeforeDispatch, true, current,
      );
      if (!current()) throw new Error('下载运行环境已关闭');
      const session = await this.resolve(exactBook, 'newDownload');
      if (!current()) throw new Error('下载运行环境已关闭');
      this.assertDispatchAdmitted(options?.admitBeforeDispatch);
      this.verifyChapters(session, indexes, expectedChapters, options?.expectedCatalogVersion);
      return this.admit(exactBook, session, indexes, withdrawn, options?.admitBeforeDispatch, epoch);
    });
  }

  private async admit(book: ShelfBook, session: RemoteReadingSession, indexes?: number[],
    withdrawn?: Set<number>, admitBeforeDispatch?: () => boolean,
    epoch: number = this.restoreEpoch): Promise<SharedDownloadAcceptance> {
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    if (!current()) throw new Error('下载运行环境已关闭');
    this.assertBook(book);
    this.assertDispatchAdmitted(admitBeforeDispatch);
    const key = downloadKey(book.sourceId, book.bookId);
    if (this.isBookClearFenced(key)) throw new SharedDownloadAdmissionError('本书缓存正在清理，请稍后重试');
    const selected = this.selected(session, indexes).filter(index => !withdrawn?.has(index));
    if (selected.length === 0) throw new SharedDownloadAdmissionError('没有可下载的章节');
    let item = this.work.get(key);
    const running = item !== undefined && (item.busy !== undefined || item.job.status === 'queued');
    if (item !== undefined && running) {
      this.verifySameSelection(item.session, session, selected);
      this.assertDispatchAdmitted(admitBeforeDispatch);
      const wasRequested = new Set(item.job.requestedIndexes);
      item.remaining = item.remaining.concat(selected.filter(index => !wasRequested.has(index)));
      item.job.requestedIndexes = this.merge(item.job.requestedIndexes, selected);
      item.job.retainedIndexes = this.merge(item.job.retainedIndexes, selected);
      item.job.totalChapters = item.job.requestedIndexes.length;
    } else {
      if (session.contentKind !== 'manga') {
        await this.recoverForAdmission(book, current);
        if (!current()) throw new Error('下载运行环境已关闭');
      }
      this.assertDispatchAdmitted(admitBeforeDispatch);
      const status = await this.core.status(book, current);
      if (!current()) throw new Error('下载运行环境已关闭');
      this.verifyCatalog(session, status.raw['catalogVersion']);
      this.verifySourceContext(session, status.raw['sourceVersion']);
      this.assertDispatchAdmitted(admitBeforeDispatch);
      const selectedSet = new Set(selected);
      let saved: Set<number>;
      if (session.contentKind === 'manga') {
        const view = await this.core.rows(book, current, true, false);
        if (!current()) throw new Error('下载运行环境已关闭');
        this.verifyCatalog(session, view.catalogVersion);
        this.verifySourceContext(session, view.sourceVersion);
        this.assertDispatchAdmitted(admitBeforeDispatch);
        saved = new Set(view.chapters.filter(chapter => chapter.saved).map(chapter => chapter.index));
      } else {
        saved = new Set(status.chapters.filter(row => row.state === 'completed' &&
          (row.cachedBytes ?? 0) > 0).map(row => row.index));
      }
      const completed = new Set(selected.filter(index => saved.has(index)));
      const { paused, failed } = this.retainedTargets(item, session, book, status, saved, selectedSet);
      const requested = this.merge(selected, paused.concat(Array.from(failed.keys())));
      const retained = this.merge(item?.job.retainedIndexes ?? [], requested);
      item = this.createWork(book, session, selected, completed, retained);
      item.failed = failed;
      item.job.pausedIndexes = paused;
      item.job.requestedIndexes = requested;
      item.job.totalChapters = requested.length;
      for (const chapter of status.chapters) {
        if (selectedSet.has(chapter.index) && chapter.state === 'paused') {
          this.assertDispatchAdmitted(admitBeforeDispatch);
          if (!current()) throw new Error('下载运行环境已关闭');
          await this.core.control(book, chapter.index, 'resume', true);
          if (!current()) throw new Error('下载运行环境已关闭');
        }
      }
      this.assertDispatchAdmitted(admitBeforeDispatch);
      if (!current()) throw new Error('下载运行环境已关闭');
      this.work.set(key, item);
    }
    await this.syncPersistedQueue(item, current);
    if (!current()) throw new Error('下载运行环境已关闭');
    this.publish(item);
    this.drain();
    return { key, accepted: true, alreadyRunning: running, requestedChapters: selected.length };
  }

  private retainedTargets(previous: Work | undefined, session: RemoteReadingSession, book: ShelfBook,
    status: CacheBookStatus, saved: Set<number>, selected: Set<number>): RetainedDownloadTargets {
    const paused: number[] = [], failed = new Map<number, string>();
    const readable = new Map(session.entries.filter(row => row.navigable !== false && row.url.trim().length > 0)
      .map(row => [row.index, row.url]));
    const same = previous !== undefined && previous.job.book.addedAt === book.addedAt &&
      previous.session.contentKind === session.contentKind && previous.session.sourceVersion === session.sourceVersion &&
      previous.session.catalogVersion === session.catalogVersion ? previous : undefined;
    const urls = new Map(same?.session.entries.map(row => [row.index, row.url]) ?? []);
    const held = new Set(same?.job.pausedIndexes ?? []);
    const pending = new Set(same === undefined ? [] : this.retryIndexes(same));
    for (const row of status.chapters) {
      if (selected.has(row.index) || saved.has(row.index) || !readable.has(row.index) ||
          readable.get(row.index) !== row.url) continue;
      if (row.state === 'paused') paused.push(row.index);
      else if (same !== undefined && urls.get(row.index) === row.url) {
        // Before dispatch Core may still show a prior cancellation. Only the current work
        // owns these requests. A subsequent cancel removes the chapter from both sets.
        if (held.has(row.index)) paused.push(row.index);
        else if (pending.has(row.index)) failed.set(row.index, same.failed.get(row.index) ?? same.job.error);
      }
    }
    return { paused, failed };
  }

  private retryIndexes(item: Work): number[] {
    // Range failures leave the unsent tail in remaining. A partial success records individual failures.
    const failures = Array.from(item.failed.keys());
    return item.job.status === 'failed' ? failures.concat(item.remaining) : failures;
  }

  private createWork(book: ShelfBook, session: RemoteReadingSession, selected: number[], completed: Set<number>,
    retained: number[]): Work {
    const key = downloadKey(book.sourceId, book.bookId);
    const jobBook: ShelfBook = { ...book, contentKind: session.contentKind ?? book.contentKind };
    const job: SharedDownloadJob = { key, sourceId: book.sourceId, bookId: book.bookId, book: jobBook,
      status: 'queued', requestedIndexes: selected, retainedIndexes: retained, pausedIndexes: [],
      completedChapters: completed.size, processedChapters: completed.size, totalChapters: selected.length, error: '', revision: 0 };
    return { job, session, remaining: selected.filter(index => !completed.has(index)), completed,
      processed: new Set(completed), failed: new Map(), stopped: false, controlling: false };
  }

  async operate(action: SharedDownloadAction, target: SharedDownloadTarget): Promise<SharedDownloadAcceptance | undefined> {
    if (action === 'download') {
      return this.submitBook(target.book, target.chapterIndexes, target.expectedChapters, {
        expectedCatalogVersion: target.expectedCatalogVersion,
        expectedAddedAt: target.expectedAddedAt,
        admitBeforeDispatch: target.admitBeforeDispatch,
      });
    }
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    const withdrawing = action === 'pause' || action === 'cancel';
    const retained = withdrawing ? this.job(target.book.sourceId, target.book.bookId) : undefined;
    const useRetained = retained !== undefined && retained.book.addedAt === target.book.addedAt &&
      (target.book.contentKind === undefined || target.book.contentKind === 'audio');
    const book = useRetained && retained !== undefined ? retained.book : target.book;
    this.assertBook(book);
    this.assertSyncTargetAdmission(book, target.expectedAddedAt, target.admitBeforeDispatch);
    await this.downloads.waitForDownloadStorageIdle();
    if (!current()) throw new Error('下载运行环境已关闭');
    const key = downloadKey(book.sourceId, book.bookId);
    const operation = async (withdrawn?: Set<number>): Promise<SharedDownloadAcceptance | undefined> => {
      if (!current()) throw new Error('下载运行环境已关闭');
      const exactBook = await this.resolveAndVerifyOperateBook(
        book, target.expectedAddedAt, target.admitBeforeDispatch, action === 'resume', current,
      );
      if (!current()) throw new Error('下载运行环境已关闭');
      let item = this.work.get(key);
      if (useRetained && item?.job !== retained) throw new SharedDownloadAdmissionError('下载任务已变化');
      // Every control is qualified against the presently published chapter URLs.
      const session = await this.resolve(exactBook, action === 'resume' ? 'newDownload' : item !== undefined ? 'cacheOnly' : 'control');
      if (!current()) throw new Error('下载运行环境已关闭');
      this.assertDispatchAdmitted(target.admitBeforeDispatch);
      this.verifyChapters(session, target.chapterIndexes, target.expectedChapters, target.expectedCatalogVersion);
      let coldPendingReceipt = false;
      if (item === undefined && session.contentKind !== 'manga') {
        if (action === 'resume') {
          await this.recoverForAdmission(exactBook, current, false);
          if (!current()) throw new Error('下载运行环境已关闭');
        } else {
          const withdrawn = this.deferredRecovery.get(key)?.withdrawn ?? new Set<number>();
          const recovered = await this.recover(exactBook, current, withdrawn, { background: false, replayPending: false });
          if (!current()) throw new Error('下载运行环境已关闭');
          coldPendingReceipt = !recovered;
          if (!coldPendingReceipt) {
            this.deferredRecovery.delete(key);
            this.deferredRecoveryFailures.delete(key);
          }
        }
        this.assertDispatchAdmitted(target.admitBeforeDispatch);
      }
      let destination: number[] | undefined = target.chapterIndexes;
      if (action === 'resume') {
        if (item === undefined) {
          const status = await this.core.status(exactBook, current, false);
          if (!current()) throw new Error('下载运行环境已关闭');
          this.verifyCatalog(session, status.raw['catalogVersion']);
          this.verifySourceContext(session, status.raw['sourceVersion']);
          this.assertDispatchAdmitted(target.admitBeforeDispatch);
          const readableSet = new Set(this.selected(session, undefined));
          if (destination === undefined) {
            destination = status.chapters
              .filter(chapter => readableSet.has(chapter.index) &&
                (chapter.state === 'paused' || chapter.state === 'queued'))
              .map(chapter => chapter.index);
          } else {
            const requested = this.selected(session, destination);
            const stateByIndex = new Map(status.chapters.map(chapter => [chapter.index, chapter.state]));
            destination = requested.filter(index => {
              const state = stateByIndex.get(index);
              return state === 'paused' || state === 'failed' || state === 'queued';
            });
          }
          if (destination.length === 0) throw new SharedDownloadAdmissionError('没有可继续的下载任务');
        } else if (destination === undefined) {
          destination = this.merge(item.job.pausedIndexes, this.retryIndexes(item));
          if (destination.length === 0) throw new SharedDownloadAdmissionError('没有可继续的下载任务');
        }
      }
      const selected = this.selected(session, destination).filter(index => !withdrawn?.has(index));
      if (action !== 'delete' && selected.length === 0) throw new SharedDownloadAdmissionError('没有可操作的章节');
      const selectedSet = new Set(selected);
      const expectedDeleteChapters = action === 'delete' ? target.expectedChapters : undefined;
      const queueAction: DownloadControl = action === 'delete' ? 'cancel' : action;
      this.assertDispatchAdmitted(target.admitBeforeDispatch);
      const acknowledged = new Set<number>();
      let withdrawing = false;
      if (item !== undefined) {
        this.verifySameSelection(item.session, session, selected);
        item.controlling = true;
        if (queueAction !== 'resume') {
          item.withdraw = selectedSet;
          withdrawing = this.intersectsActiveRange(item, selectedSet);
          if (withdrawing && item.activeRange !== undefined && session.contentKind !== 'manga') {
            this.core.prioritizeRange(exactBook, item.activeRange);
          }
        }
      }
      try {
        if (withdrawing) {
          await this.controlSelected(exactBook, session, selectedSet, queueAction, expectedDeleteChapters, item,
            target.admitBeforeDispatch, current, acknowledged);
          if (!current()) throw new Error('下载运行环境已关闭');
          if (session.contentKind === 'manga') {
            this.foreground.recheckWaiters();
            this.runtime.bookAcquisitions?.().visibilityChanged?.();
          }
        }
        // An unrelated manga chapter can be paused between pages until foreground.
        // Its lease is independent of controls for the other chapters of this book.
        if (item?.busy !== undefined && (session.contentKind !== 'manga' || withdrawing)) await item.busy;
        if (!current()) throw new Error('下载运行环境已关闭');
        this.assertDispatchAdmitted(target.admitBeforeDispatch);
        const latestSession = action === 'delete' ? await this.resolve(exactBook, item !== undefined ? 'cacheOnly' : 'control') : session;
        if (!current()) throw new Error('下载运行环境已关闭');
        if (action === 'delete') {
          this.assertDispatchAdmitted(target.admitBeforeDispatch);
          this.verifyChapters(latestSession, target.chapterIndexes, target.expectedChapters, target.expectedCatalogVersion);
        }
        if (action === 'resume' && item !== undefined && latestSession.contentKind !== 'manga' &&
          (item.pausedTextRange === undefined || this.deferredRecovery.has(key))) {
          await this.recoverForAdmission(exactBook, current, false);
          if (!current()) throw new Error('下载运行环境已关闭');
          this.assertDispatchAdmitted(target.admitBeforeDispatch);
        }
        const pending = coldPendingReceipt && action === 'delete' && target.chapterIndexes !== undefined
          ? await this.core.pendingTextPrefetchChapters(exactBook, current) : [];
        if (!current()) throw new Error('下载运行环境已关闭');
        this.assertDispatchAdmitted(target.admitBeforeDispatch);
        const status = await this.controlSelected(exactBook, latestSession, selectedSet, queueAction, expectedDeleteChapters,
          undefined, target.admitBeforeDispatch, current, acknowledged);
        if (!current()) throw new Error('下载运行环境已关闭');
        if (pending.some(chapter => selectedSet.has(chapter.chapterIndex))) {
          // Provisional projection only. Keep it if Core hands back the
          // original range after the clear, never as a fresh admission.
          const indexes = new Set(pending.map(chapter => chapter.chapterIndex));
          const urls = new Map(session.entries.map(row => [row.index, row.url]));
          const retained = status.chapters.filter(row => indexes.has(row.index) && !selectedSet.has(row.index) &&
            (row.state === 'queued' || row.state === 'inProgress') && urls.get(row.index) === row.url).map(row => row.index);
          if (retained.length > 0) {
            item = this.createWork(exactBook, session, this.merge([], retained), new Set<number>(), retained);
            item.controlling = true;
            item.pausedTextRange = [pending[0].chapterIndex, pending[pending.length - 1].chapterIndex + 1];
            this.work.set(key, item);
          }
        }
        const settlesWithdrawal = item !== undefined && session.contentKind !== 'manga' && action !== 'resume' &&
          (withdrawing || this.intersectsRange(item.pausedTextRange, selectedSet));
        const settleControl = async (): Promise<void> => {
          if (settlesWithdrawal && item !== undefined) {
            try { await this.recoverWithdrawal(item, selectedSet, current); }
            finally {
              if (current() && coldPendingReceipt && (this.deferredRecovery.has(key) || item.pausedTextRange === undefined)) {
                this.work.delete(key);
                item = undefined;
              }
            }
          } else if (coldPendingReceipt) await this.recoverWithdrawnReceipt(exactBook, key, selectedSet, undefined, current);
          if (!current()) throw new Error('下载运行环境已关闭');
        };
        if (action === 'resume') {
          if (this.isBookClearFenced(key)) throw new SharedDownloadAdmissionError('本书缓存正在清理，请稍后重试');
          if (item !== undefined) {
            item.remaining = this.merge(item.remaining, selected.filter(index => !item.completed.has(index)));
            for (const index of selected) {
              if (!item.completed.has(index)) item.processed.delete(index);
              item.failed.delete(index);
            }
            item.job.pausedIndexes = item.job.pausedIndexes.filter(index => !selectedSet.has(index));
            item.job.requestedIndexes = this.merge(item.job.requestedIndexes, selected);
            item.job.retainedIndexes = this.merge(item.job.retainedIndexes, selected);
            item.job.totalChapters = item.job.requestedIndexes.length;
            item.job.error = '';
            item.stopped = false;
            item.job.status = 'queued';
            await this.syncPersistedQueue(item, current);
            if (!current()) throw new Error('下载运行环境已关闭');
            this.publish(item);
            return { key, accepted: true, alreadyRunning: false, requestedChapters: selected.length };
          }
          return this.admit(exactBook, session, selected, undefined, undefined, epoch);
        }
        if (item !== undefined && !(action === 'delete' && latestSession.contentKind === 'manga')) {
          this.applyWithdrawal(item, queueAction, selectedSet);
        }
        acknowledged.clear();
        if (action === 'delete') {
          const cleared: number[] = [];
          let mangaRemovedIndexes: number[] = [];
          let clearedBook = false;
          const expectedCatalogVersion = target.expectedCatalogVersion ?? latestSession.catalogVersion;
          const expectedChapterIdByIndex = new Map((target.expectedChapters ?? []).map(row => [row.chapterIndex, row.chapterId]));
          try {
            if (latestSession.contentKind === 'manga') {
              let chapterOutcomes: { removedIndexes: number[]; protectedIndexes: number[] } | undefined;
              const result = await this.manga.deleteSelectedDownloads(
                latestSession,
                target.chapterIndexes === undefined ? undefined : selected,
                target.expectedChapters,
                current,
                (details): void => {
                  chapterOutcomes = details;
                  mangaRemovedIndexes = details.removedIndexes.slice();
                },
              );
              if (!current()) throw new Error('下载运行环境已关闭');
              if (result.protectedVersions > 0) {
                if (item !== undefined && chapterOutcomes !== undefined && chapterOutcomes.removedIndexes.length > 0) {
                  const removed = new Set(chapterOutcomes.removedIndexes);
                  this.applyWithdrawal(item, queueAction, removed);
                  item.job.retainedIndexes = item.job.retainedIndexes.filter(index => !removed.has(index));
                  removed.forEach(index => item!.completed.delete(index));
                  item.job.completedChapters = item.completed.size;
                }
                throw new SharedDownloadAdmissionError('受保护的漫画下载已保留');
              }
              if (item !== undefined) {
                const actualRemoved = chapterOutcomes !== undefined ? chapterOutcomes.removedIndexes : selected;
                const actualRemovedSet = new Set(actualRemoved);
                this.applyWithdrawal(item, queueAction, actualRemovedSet);
                item.job.retainedIndexes = item.job.retainedIndexes.filter(index => !actualRemovedSet.has(index));
                actualRemoved.forEach(index => item!.completed.delete(index));
                item.job.completedChapters = item.completed.size;
              }
            } else {
              if (target.chapterIndexes === undefined) {
                await this.offlineGateway().clearBook(latestSession, current, undefined,
                  expectedCatalogVersion === undefined ? undefined : { expectedCatalogVersion });
                if (!current()) throw new Error('下载运行环境已关闭');
                clearedBook = true;
                if (item !== undefined) {
                  item.job.retainedIndexes = item.job.retainedIndexes.filter(index => !selectedSet.has(index));
                  selected.forEach(index => item.completed.delete(index));
                  item.job.completedChapters = item.completed.size;
                }
                await this.downloads.releaseLegacyDownloadProtection(exactBook.sourceId, exactBook.bookId, undefined);
                if (!current()) throw new Error('下载运行环境已关闭');
              } else {
                for (const index of selected) {
                  await this.offlineGateway().clearChapter(latestSession, index, current, undefined, {
                    expectedCatalogVersion,
                    expectedChapterId: expectedChapterIdByIndex.get(index),
                  });
                  if (!current()) throw new Error('下载运行环境已关闭');
                  cleared.push(index);
                  if (item !== undefined) {
                    item.job.retainedIndexes = item.job.retainedIndexes.filter(retained => retained !== index);
                    item.completed.delete(index);
                    item.job.completedChapters = item.completed.size;
                  }
                }
                if (cleared.length > 0) {
                  const prefix = cleared.splice(0);
                  await this.downloads.releaseLegacyDownloadProtection(exactBook.sourceId, exactBook.bookId, prefix);
                  if (!current()) throw new Error('下载运行环境已关闭');
                }
              }
            }
          } catch (error) {
            if (current() && session.contentKind !== 'manga' && target.chapterIndexes !== undefined && cleared.length > 0) {
              await this.downloads.releaseLegacyDownloadProtection(exactBook.sourceId, exactBook.bookId, cleared).catch((): void => {
                /* Best-effort legacy protection release for already-deleted chapter prefix. */
              });
            }
            if (!current()) throw error;
            let settled = true;
            await settleControl().catch((): void => {
              settled = false;
              /* Preserve the delete error. Deferred recovery retains the withdrawn receipt. */
            });
            if (item !== undefined && current()) {
              if (clearedBook && settled) {
                try {
                  await this.clearPersistedQueue(exactBook.sourceId, exactBook.bookId, current, exactBook);
                } catch (_persistError) {
                  // Failure is retained in queueOpFailures for close() and snapshot().error.
                }
                this.work.delete(key);
                item = undefined;
                this.publish(undefined, true, exactBook);
              } else {
                try {
                  await this.syncPersistedQueue(item, current);
                } catch (_persistError) {
                  // Failure is retained in queueOpFailures for close() and snapshot().error.
                }
                if (cleared.length > 0 || clearedBook || mangaRemovedIndexes.length > 0) {
                  this.publish(item, true, exactBook);
                } else {
                  this.publish(item);
                }
              }
            } else if (item === undefined && current()) {
              if (clearedBook && settled) {
                try {
                  await this.clearPersistedQueue(exactBook.sourceId, exactBook.bookId, current, exactBook);
                } catch (_persistError) {
                  // Failure is retained in queueOpFailures for close() and snapshot().error.
                }
                this.publish(undefined, true, exactBook);
              } else {
                const removedIndexes = latestSession.contentKind === 'manga' ? mangaRemovedIndexes : cleared;
                if (removedIndexes.length > 0) {
                  try {
                    await this.prunePersistedQueue(exactBook, new Set(removedIndexes), current);
                  } catch (_persistError) {
                    // Failure is retained in queueOpFailures for close() and snapshot().error.
                  }
                  this.publish(undefined, true, exactBook);
                }
              }
            }
            throw error;
          }
          await settleControl();
          if (item !== undefined) {
            if (target.chapterIndexes === undefined ||
              (item.remaining.length === 0 && item.job.pausedIndexes.length === 0 &&
                item.job.retainedIndexes.length === 0 && item.job.completedChapters === 0)) {
              await this.clearPersistedQueue(exactBook.sourceId, exactBook.bookId, current, exactBook);
              this.work.delete(key);
              this.publish(undefined, true, exactBook);
            } else {
              await this.syncPersistedQueue(item, current);
              const hasRemainingWork = item.remaining.length > 0;
              if (hasRemainingWork) this.publish(item);
              else this.publish(item, true, exactBook);
            }
          } else {
            if (target.chapterIndexes === undefined) await this.clearPersistedQueue(exactBook.sourceId, exactBook.bookId, current, exactBook);
            else await this.prunePersistedQueue(exactBook, selectedSet, current);
            this.publish(undefined, true, exactBook);
          }
        } else {
          await settleControl();
          if (item !== undefined) {
            await this.syncPersistedQueue(item, current);
            this.publish(item);
          } else if (action === 'cancel' || action === 'pause') {
            if (target.chapterIndexes === undefined) await this.clearPersistedQueue(exactBook.sourceId, exactBook.bookId, current, exactBook);
            else await this.prunePersistedQueue(exactBook, selectedSet, current);
            this.publish(undefined, true, exactBook);
          }
        }
        return undefined;
      } catch (error) {
        // Control RPCs commit per chapter. A later rejection cannot roll back the accepted prefix.
        if (current() && acknowledged.size > 0 && item !== undefined && this.work.get(key) === item) {
          this.applyWithdrawal(item, queueAction, acknowledged);
          try {
            await this.syncPersistedQueue(item, current);
          } catch (_persistError) {
            // Failure is retained in queueOpFailures for close() and snapshot().error.
          }
          if (current()) this.publish(item, true, exactBook);
        }
        throw error;
      } finally {
        if (item !== undefined) {
          item.controlling = false;
          item.withdraw = undefined;
          item.cancelActiveRange = undefined;
        }
        this.resumeDeferredRecovery();
        this.drain();
      }
    };
    return action === 'resume' ? this.withForegroundAdmission(key, operation) : this.serial(key, operation);
  }

  fenceBookClear(book: ShelfBook): {
    readonly ready: Promise<void>;
    commit: () => Promise<void>;
    rollback: () => void;
    markUnknown: () => Promise<void>;
  } {
    const key = downloadKey(book.sourceId, book.bookId);
    const epoch = this.restoreEpoch;
    const item = this.work.get(key);
    let activeFence = true;
    let fenceReleased = false;
    let fenceGeneration = 0;
    this.activeClearFences.set(key, (this.activeClearFences.get(key) ?? 0) + 1);
    const releaseFenceCount = (): void => {
      if (fenceReleased) return;
      fenceReleased = true;
      const next = (this.activeClearFences.get(key) ?? 1) - 1;
      if (next > 0) this.activeClearFences.set(key, next);
      else this.activeClearFences.delete(key);
    };
    if (this.current() && item !== undefined) {
      if (item.clearFencePrev === undefined) {
        item.clearFencePrev = {
          stopped: item.stopped,
          controlling: item.controlling,
          cancelActiveRange: item.cancelActiveRange,
          withdraw: item.withdraw === undefined ? undefined : new Set<number>(item.withdraw),
        };
      }
      fenceGeneration = (item.clearFenceGeneration ?? 0) + 1;
      item.clearFenceGeneration = fenceGeneration;
      const withdrawn = new Set<number>(item.withdraw);
      for (const index of item.remaining) withdrawn.add(index);
      if (item.activeRange !== undefined) {
        for (let index = item.activeRange[0]; index < item.activeRange[1]; index += 1) withdrawn.add(index);
      }
      item.withdraw = withdrawn;
      item.cancelActiveRange = true;
      item.controlling = true;
      item.stopped = true;
      if (item.busy !== undefined) {
        this.foreground.recheckWaiters();
        this.runtime.bookAcquisitions?.().visibilityChanged?.();
      }
    }
    const ready: Promise<void> = item?.busy !== undefined
      ? item.busy.then((): void => {}, (): void => {})
      : Promise.resolve();
    const restore = (): void => {
      if (item === undefined || !this.current() || this.restoreEpoch !== epoch ||
        this.work.get(key) !== item || item.clearFenceGeneration !== fenceGeneration) {
        this.resumeDeferredRecovery();
        this.drain();
        return;
      }
      const prev = item.clearFencePrev;
      item.clearFencePrev = undefined;
      if (prev !== undefined) {
        item.stopped = prev.stopped;
        item.controlling = prev.controlling;
        item.cancelActiveRange = prev.cancelActiveRange;
        item.withdraw = prev.withdraw;
      }
      if (!item.stopped && !item.controlling && item.busy === undefined && item.job.status === 'downloading') {
        item.job.status = item.remaining.length > 0 ? 'queued'
          : item.job.pausedIndexes.length > 0 ? 'paused'
          : item.failed.size > 0 ? 'failed' : 'completed';
        this.publish(item);
      }
      this.resumeDeferredRecovery();
      this.drain();
    };
    return {
      ready,
      commit: async (): Promise<void> => {
        if (!activeFence) return;
        activeFence = false;
        try {
          if (item !== undefined && this.work.get(key) === item && item.clearFenceGeneration === fenceGeneration) {
            item.clearFencePrev = undefined;
          }
          await this.notifyMangaBookChanged(book, 'deleteDownloads', undefined, { removedVersions: 1, protectedVersions: 0 });
        } finally {
          releaseFenceCount();
          this.resumeDeferredRecovery();
          this.drain();
        }
      },
      rollback: (): void => {
        if (!activeFence) return;
        activeFence = false;
        if (item === undefined || !this.current() || this.restoreEpoch !== epoch ||
          this.work.get(key) !== item || item.clearFenceGeneration !== fenceGeneration) {
          releaseFenceCount();
          this.resumeDeferredRecovery();
          this.drain();
          return;
        }
        // Wait for the fenced run() to exit before lifting flags so it cannot misclassify
        // its interruption as a hard failure and wipe the persisted queue.
        if (item.busy !== undefined) {
          void item.busy.finally((): void => {
            releaseFenceCount();
            restore();
          });
          return;
        }
        releaseFenceCount();
        restore();
      },
      markUnknown: async (): Promise<void> => {
        if (!activeFence) return;
        activeFence = false;
        try {
          await ready;
          if (item !== undefined && this.current() && this.restoreEpoch === epoch &&
            this.work.get(key) === item && item.clearFenceGeneration === fenceGeneration) {
            item.clearFencePrev = undefined;
            item.stopped = true;
            item.controlling = false;
            item.job.status = 'failed';
            item.job.error = '本书缓存清理结果待核对，请刷新后重试';
            this.publish(item, true, book);
          }
        } finally {
          releaseFenceCount();
        }
      },
    };
  }

  async notifyMangaBookChanged(
    book: ShelfBook,
    action: 'deleteDownloads' | 'releaseRetention',
    chapterIndexes?: number[],
    deleteOutcome?: {
      removedVersions: number;
      protectedVersions: number;
      removedIndexes?: number[];
      protectedIndexes?: number[];
    },
  ): Promise<void> {
    if (!this.current()) return;
    const partialWholeBookWithBreakdown = action === 'deleteDownloads' && chapterIndexes === undefined &&
      deleteOutcome !== undefined && deleteOutcome.protectedVersions > 0 && deleteOutcome.protectedIndexes !== undefined;
    if (action === 'deleteDownloads' && (deleteOutcome === undefined ||
      (deleteOutcome.removedVersions <= 0 && !partialWholeBookWithBreakdown))) {
      return;
    }
    const key = downloadKey(book.sourceId, book.bookId);
    if (action === 'releaseRetention' || ((deleteOutcome?.protectedVersions ?? 0) > 0 && !partialWholeBookWithBreakdown)) {
      this.publish(this.work.get(key), true, book);
      return;
    }
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    await this.serial(key, async (): Promise<void> => {
      if (!current()) return;
      const item = this.work.get(key);
      if (chapterIndexes === undefined) {
        if (partialWholeBookWithBreakdown) {
          const protectedSet = new Set(deleteOutcome.protectedIndexes);
          if (item !== undefined) {
            const withdrawn = new Set<number>(item.withdraw);
            const collect = (index: number): void => { if (!protectedSet.has(index)) withdrawn.add(index); };
            item.remaining.forEach(collect);
            item.job.pausedIndexes.forEach(collect);
            item.job.requestedIndexes.forEach(collect);
            item.job.retainedIndexes.forEach(collect);
            deleteOutcome.removedIndexes?.forEach(collect);
            if (item.activeRange !== undefined) {
              for (let index = item.activeRange[0]; index < item.activeRange[1]; index += 1) collect(index);
            }
            for (const admission of this.waitingAdmissions) {
              if (admission.key === key) withdrawn.forEach(index => admission.withdrawn.add(index));
            }
            item.withdraw = withdrawn;
            if (this.intersectsActiveRange(item, withdrawn)) item.cancelActiveRange = true;
            item.remaining = item.remaining.filter(index => protectedSet.has(index));
            item.job.pausedIndexes = item.job.pausedIndexes.filter(index => protectedSet.has(index));
            item.job.retainedIndexes = item.job.retainedIndexes.filter(index => protectedSet.has(index));
            item.job.requestedIndexes = item.job.requestedIndexes.filter(index => protectedSet.has(index));
            for (const index of withdrawn) {
              item.completed.delete(index);
              item.processed.delete(index);
              item.failed.delete(index);
            }
            item.job.totalChapters = item.job.requestedIndexes.length;
            if (item.busy !== undefined) {
              this.foreground.recheckWaiters();
              this.runtime.bookAcquisitions?.().visibilityChanged?.();
            }
            if (item.remaining.length === 0 && item.job.pausedIndexes.length === 0 &&
              item.job.retainedIndexes.length === 0 && item.completed.size === 0) {
              await this.clearPersistedQueue(book.sourceId, book.bookId, current, item.job.book);
              if (!current()) return;
              this.work.delete(key);
              this.publish(undefined, true, item.job.book);
              return;
            }
            item.job.status = item.busy !== undefined
              ? 'downloading'
              : item.remaining.length > 0
                ? (item.stopped ? 'failed' : 'queued')
                : (item.job.pausedIndexes.length > 0 ? 'paused' : item.failed.size > 0 ? 'failed' : item.completed.size > 0 ? 'completed' : 'cancelled');
          }
          let queueBook = item?.job.book ?? book;
          if (queueBook.addedAt === 0) {
            queueBook = await this.resolveQueueBook(queueBook, current);
            if (!current()) return;
          }
          if (item !== undefined && item.busy === undefined) {
            await this.syncPersistedQueue(item, current);
          } else if (queueBook.addedAt > 0) {
            await this.prunePersistedQueueMatching(queueBook, index => !protectedSet.has(index), current);
          }
          if (current()) this.publish(item, true, queueBook);
          return;
        }
        if (item !== undefined) {
          const withdrawn = new Set<number>(item.withdraw);
          for (const index of item.remaining) withdrawn.add(index);
          if (item.activeRange !== undefined) {
            for (let index = item.activeRange[0]; index < item.activeRange[1]; index += 1) {
              withdrawn.add(index);
            }
          }
          for (const admission of this.waitingAdmissions) {
            if (admission.key === key) {
              for (const index of withdrawn) admission.withdrawn.add(index);
            }
          }
          item.withdraw = withdrawn;
          item.cancelActiveRange = true;
          item.stopped = true;
          item.remaining.length = 0;
          this.work.delete(key);
          if (item.busy !== undefined) {
            this.foreground.recheckWaiters();
            this.runtime.bookAcquisitions?.().visibilityChanged?.();
          }
        }
        await this.clearPersistedQueue(book.sourceId, book.bookId, current, item?.job.book ?? book);
        if (!current()) return;
        this.deferredRecovery.delete(key);
        this.deferredRecoveryFailures.delete(key);
        this.publish(undefined, true, item?.job.book ?? book);
        return;
      }
      if (item === undefined || item.busy !== undefined) {
        let queueBook = item?.job.book ?? book;
        if (queueBook.addedAt === 0) {
          queueBook = await this.resolveQueueBook(queueBook, current);
          if (!current()) return;
        }
        if (queueBook.addedAt > 0) {
          await this.prunePersistedQueue(queueBook, new Set(chapterIndexes), current);
        }
        if (current()) this.publish(item, true, queueBook);
        return;
      }
      const removed = new Set(chapterIndexes);
      item.remaining = item.remaining.filter(index => !removed.has(index));
      item.job.pausedIndexes = item.job.pausedIndexes.filter(index => !removed.has(index));
      item.job.retainedIndexes = item.job.retainedIndexes.filter(index => !removed.has(index));
      item.job.requestedIndexes = item.job.requestedIndexes.filter(index => !removed.has(index));
      for (const index of removed) {
        item.completed.delete(index);
        item.processed.delete(index);
        item.failed.delete(index);
      }
      item.job.totalChapters = item.job.requestedIndexes.length;
      if (item.remaining.length === 0 && item.job.pausedIndexes.length === 0 &&
        item.job.retainedIndexes.length === 0 && item.completed.size === 0) {
        await this.clearPersistedQueue(book.sourceId, book.bookId, current, item.job.book);
        if (!current()) return;
        this.work.delete(key);
        this.publish(undefined, true, book);
        return;
      }
      item.job.status = item.busy !== undefined
        ? 'downloading'
        : item.remaining.length > 0
          ? (item.stopped ? 'failed' : 'queued')
          : (item.job.pausedIndexes.length > 0 ? 'paused' : item.failed.size > 0 ? 'failed' : item.completed.size > 0 ? 'completed' : 'cancelled');
      await this.syncPersistedQueue(item, current);
      if (current()) this.publish(item, true, book);
    });
  }

  async releaseRetention(target: SharedDownloadTarget): Promise<void> {
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    const book = target.book;
    this.assertBook(book);
    this.assertSyncTargetAdmission(book, target.expectedAddedAt, target.admitBeforeDispatch);
    await this.downloads.waitForDownloadStorageIdle();
    if (!current()) throw new Error('下载运行环境已关闭');
    const key = downloadKey(book.sourceId, book.bookId);
    await this.serial(key, async (): Promise<void> => {
      if (!current()) throw new Error('下载运行环境已关闭');
      await this.verifyTargetBeforeDispatch(book, target.expectedAddedAt, target.admitBeforeDispatch, false, current);
      if (!current()) throw new Error('下载运行环境已关闭');
      const item = this.work.get(key);
      const session = await this.resolve(book, item !== undefined ? 'cacheOnly' : 'control');
      if (!current()) throw new Error('下载运行环境已关闭');
      if (session.contentKind !== 'manga') {
        throw new SharedDownloadAdmissionError('仅漫画下载支持解除长期保留');
      }
      this.assertDispatchAdmitted(target.admitBeforeDispatch);
      this.verifyChapters(session, target.chapterIndexes, target.expectedChapters, target.expectedCatalogVersion);
      if (target.chapterIndexes === undefined) {
        await this.manga.releaseRetention(session, undefined, current, target.expectedChapters);
      } else {
        const selected = this.selected(session, target.chapterIndexes);
        const expectedByIndex = new Map((target.expectedChapters ?? []).map(row => [row.chapterIndex, row]));
        for (const index of selected) {
          if (!current()) throw new Error('下载运行环境已关闭');
          const proof = expectedByIndex.get(index);
          await this.manga.releaseRetention(session, index, current, proof === undefined ? undefined : [proof]);
        }
      }
      if (!current()) throw new Error('下载运行环境已关闭');
      this.publish(item, true, book);
    });
  }

  private async recoverWithdrawal(item: Work, selected: Set<number>,
    current: () => boolean = (): boolean => this.current()): Promise<void> {
    if (!current()) return;
    const { book, key } = item.job;
    const range = item.pausedTextRange;
    if (range === undefined || item.remaining.some(index => index >= range[0] && index < range[1])) {
      await this.recoverWithdrawnReceipt(book, key, selected, item, current);
      return;
    }
    const withdrawn = new Set<number>();
    for (let index = range[0]; index < range[1]; index++) withdrawn.add(index);
    item.pausedTextRange = undefined;
    await this.recoverWithdrawnReceipt(book, key, withdrawn, undefined, current);
  }

  private async recoverWithdrawnReceipt(book: ShelfBook, key: string, selected: Set<number>, retained?: Work,
    current: () => boolean = (): boolean => this.current()): Promise<void> {
    if (!current()) return;
    const withdrawn = new Set(this.deferredRecovery.get(key)?.withdrawn);
    for (const chapter of selected) withdrawn.add(chapter);
    this.deferredRecovery.set(key, { book, withdrawn });
    try {
      // A retained range replays through runTextRange so progress stays with its job.
      // Only an exact pending receipt may keep that range across a partial withdrawal.
      const settled = await this.recover(book, current, withdrawn, {
        background: false, replayPending: retained === undefined, settlingWithdrawal: true,
      });
      if (!current()) return;
      if (settled && retained !== undefined) retained.pausedTextRange = undefined;
      if (settled || retained !== undefined) {
        this.deferredRecovery.delete(key);
        this.deferredRecoveryFailures.delete(key);
      } else if (this.foreground.isForeground()) {
        // Wait for explicit reconciliation or a foreground transition.
        this.deferredRecoveryFailures.add(key);
      }
    } catch (error) {
      if (!current()) return;
      // Keep the receipt eligible for the next reconciliation without retrying from this control's finally block.
      this.deferredRecoveryFailures.add(key);
      if (error instanceof DownloadSourceDisabled) return;
      throw error;
    }
  }

  private applyWithdrawal(item: Work, action: DownloadControl, selectedSet: Set<number>): void {
    const selected = Array.from(selectedSet);
    item.remaining = item.remaining.filter(index => !selectedSet.has(index));
    if (action === 'pause') {
      const pausable = selected.filter(index => item.job.requestedIndexes.includes(index) && !item.completed.has(index));
      item.job.pausedIndexes = this.merge(item.job.pausedIndexes, pausable);
    } else {
      item.job.pausedIndexes = item.job.pausedIndexes.filter(index => !selectedSet.has(index));
    }
    if (action === 'cancel') {
      item.job.requestedIndexes = item.job.requestedIndexes.filter(index => !selectedSet.has(index));
      item.job.totalChapters = item.job.requestedIndexes.length;
      for (const index of selected) {
        item.processed.delete(index);
        item.failed.delete(index);
      }
    }
    item.job.status = item.remaining.length > 0
      ? (item.stopped ? 'failed' : 'queued')
      : (item.job.pausedIndexes.length > 0 ? 'paused' : item.failed.size > 0 ? 'failed' : 'cancelled');
    if (item.failed.size > 0 && item.job.status === 'failed') {
      item.job.error = item.failed.values().next().value ?? '下载未完成，请重试';
    }
  }

  private async controlSelected(book: ShelfBook, session: RemoteReadingSession,
    selected: Set<number>, action: DownloadControl, expected?: SharedDownloadExpectedChapter[], active?: Work,
    admitBeforeDispatch?: () => boolean,
    current: () => boolean = (): boolean => this.current(), acknowledged?: Set<number>): Promise<CacheBookStatus> {
    const status = await this.core.status(book, current, false);
    if (!current()) throw new Error('下载运行环境已关闭');
    this.verifyCatalog(session, status.raw['catalogVersion']);
    if (action === 'resume') this.verifySourceContext(session, status.raw['sourceVersion']);
    this.assertDispatchAdmitted(admitBeforeDispatch);
    if (expected !== undefined) {
      const byIndex = new Map(status.chapters.map(row => [row.index, row]));
      for (const proof of expected) {
        const row = byIndex.get(proof.chapterIndex);
        if (row?.url !== proof.chapterId ||
          (proof.manifestVersion !== undefined && proof.manifestVersion !== (row?.mangaManifestVersion ?? null))) {
          throw new SharedDownloadAdmissionError('目录或下载版本已变化，请重新选择章节');
        }
      }
    }
    const catalog = new Map(session.entries.map(row => [row.index, row.url]));
    const range = active?.activeRange;
    if (active !== undefined && range !== undefined && session.contentKind !== 'manga') {
      const byIndex = new Map(status.chapters.map(chapter => [chapter.index, chapter]));
      for (const index of selected) {
        if (index < range[0] || index >= range[1]) continue;
        const row = byIndex.get(index);
        // Native send can precede the prefetch transaction. When the status
        // lane cannot see an exact controllable or terminal row, stop that
        // submission and let the retained chapters form new ranges.
        if (row === undefined || row.url !== catalog.get(index) || row.state === undefined ||
          row.state === 'missing' || row.state === 'cached') active.cancelActiveRange = true;
      }
    }
    const key = downloadKey(book.sourceId, book.bookId);
    const withdraw = (index: number): void => {
      for (const admission of this.waitingAdmissions) {
        if (admission.key === key) admission.withdrawn.add(index);
      }
    };
    for (const chapter of status.chapters) {
      const eligible = action === 'resume'
        ? chapter.state === 'paused'
        : action === 'pause'
          ? (chapter.state === 'queued' || chapter.state === 'inProgress' || chapter.state === 'failed')
          : (chapter.state === 'queued' || chapter.state === 'inProgress' || chapter.state === 'paused' || chapter.state === 'failed');
      if (!selected.has(chapter.index) || !eligible) continue;
      if (catalog.get(chapter.index) !== chapter.url) throw new SharedDownloadAdmissionError('目录已变化，请重新选择章节');
      this.assertDispatchAdmitted(admitBeforeDispatch);
      if (!current()) throw new Error('下载运行环境已关闭');
      await this.core.control(book, chapter.index, action);
      if (!current()) throw new Error('下载运行环境已关闭');
      // A later failure in this batch cannot undo an acknowledged chapter control.
      if (action !== 'resume') {
        acknowledged?.add(chapter.index);
        withdraw(chapter.index);
      }
    }
    if (action !== 'resume') selected.forEach(withdraw);
    return status;
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const item of this.work.values()) item.cancelActiveRange = true;
    this.deferredRecovery.clear();
    this.deferredRecoveryFailures.clear();
    this.foreground.recheckWaiters();
    this.stopForegroundObservation();
    this.unregisterActivationReset();
    this.core.dispose();
    this.listeners.clear();
    // Wait for every producer that can still enqueue persisted queue updates.
    const awaitedProducers = new Set<Promise<void>>();
    for (;;) {
      const producers: Array<Promise<void>> = [];
      const addProducer = (promise?: Promise<void>): void => {
        if (promise !== undefined && !awaitedProducers.has(promise)) {
          awaitedProducers.add(promise);
          producers.push(promise);
        }
      };
      addProducer(this.restoreWork);
      addProducer(this.deferredRecoveryWork);
      for (const retiring of this.retiringProducers) addProducer(retiring);
      for (const mutation of this.mutations.values()) addProducer(mutation);
      for (const item of this.work.values()) addProducer(item.busy);
      if (producers.length === 0) break;
      await Promise.allSettled(producers);
    }
    // Wait for the actual read/write/delete promises rather than error-swallowing tails.
    const errors: unknown[] = [];
    const seen = new Set<unknown>();
    const collectError = (error: unknown): void => {
      if (seen.has(error)) return;
      seen.add(error);
      errors.push(error);
    };
    const awaitedOps = new Set<Promise<void>>();
    for (;;) {
      const pendingOps = Array.from(this.activeQueueOps).filter(op => !awaitedOps.has(op));
      if (pendingOps.length === 0) break;
      pendingOps.forEach(op => awaitedOps.add(op));
      const settled = await Promise.allSettled(pendingOps);
      for (const result of settled) {
        if (result.status === 'rejected') collectError(result.reason);
      }
    }
    const failures = Array.from(this.queueOpFailures.values());
    this.queueOpFailures.clear();
    const readFailures = Array.from(this.queueReadFailures.values());
    this.queueReadFailures.clear();
    for (const failure of failures) {
      collectError(failure.error);
    }
    for (const failure of readFailures) {
      collectError(failure.error);
    }
    if (errors.length === 1) {
      throw errors[0] instanceof Error ? errors[0] : new Error(String(errors[0]));
    }
    if (errors.length > 1) {
      throw new Error(`下载队列关闭时仍有读写失败：${errors.map(err => err instanceof Error ? err.message : String(err)).join('；')}`);
    }
  }

  private drain(): void {
    if (!this.current() || !this.foreground.isForeground()) return;
    for (const item of this.work.values()) {
      if (this.active >= 2) break;
      if (item.busy !== undefined || item.controlling || item.stopped || item.job.status !== 'queued' ||
        this.isBookClearFenced(item.job.key) ||
        this.deferredRecovery.has(item.job.key)) continue;
      this.active += 1;
      item.job.status = 'downloading';
      this.publish(item);
      const owns = item.session.contentKind === 'manga'
          ? this.preparations.captureMangaImageContentValidity(item.job.sourceId, item.job.bookId)
          : this.preparations.captureContentValidity(item.job.sourceId, item.job.bookId);
        const current = (): boolean => this.current() && this.work.get(item.job.key) === item && owns();
      item.busy = this.run(item, current).finally((): void => {
        item.busy = undefined;
        this.active -= 1;
        this.resumeDeferredRecovery();
        this.drain();
      });
    }
  }

  private async run(item: Work, current: () => boolean): Promise<void> {
    const fenceGeneration = item.clearFenceGeneration ?? 0;
    const fenced = (): boolean => (item.clearFenceGeneration ?? 0) !== fenceGeneration;
    let bookChanged = false;
    const onBookChanged = (): void => { bookChanged = true; };
    try {
      const session = item.session;
      while (item.remaining.length > 0 && current() && !item.controlling && !fenced() && this.foreground.isForeground()) {
        const index = item.remaining[0];
        if (session.contentKind !== 'manga') {
          await this.runTextRange(item, current, onBookChanged);
          item.activeRange = undefined;
          if (current() && item.remaining.length > 0 && !item.controlling && !fenced()) {
            this.publish(item, bookChanged);
            bookChanged = false;
          }
          continue;
        }
        item.activeRange = [index, index + 1];
        const ownsChapter = (): boolean =>
          current() && !item.stopped && !fenced() && this.work.get(item.job.key) === item && item.withdraw?.has(index) !== true;
        const result = await this.offlineGateway().prefetchSelectedChapter(session, index, ownsChapter);
        if (!ownsChapter() || this.work.get(item.job.key) !== item || item.stopped || fenced()) break;
        if (result.failedChapters > 0) throw new Error(result.firstFailure?.reason ?? '下载失败');
        if (result.completedChapters !== 1) {
          // Some Core paths return no new lease when a chapter is already
          // cached. Its cache-only, physical projection must prove completion.
          const verified = await this.core.rows(item.job.book, current, true, false);
          if (!current() || this.work.get(item.job.key) !== item || item.stopped || fenced()) break;
          if (!verified.chapters.some(chapter => chapter.index === index && chapter.saved))
            throw new Error('章节尚未完整保存，请继续下载');
        }
        // A concurrent resume of another manga chapter may have reordered the list.
        const position = item.remaining.indexOf(index);
        if (position >= 0) item.remaining.splice(position, 1);
        item.activeRange = undefined;
        item.completed.add(index);
        item.processed.add(index);
        if (this.work.get(item.job.key) === item && !item.stopped && !fenced()) {
          this.trackBackgroundQueueOp(this.syncPersistedQueue(item, current));
          this.publish(item);
        }
      }
      if (this.work.get(item.job.key) !== item || fenced()) return;
      if (!current()) throw new Error('书源或内容已变化，请重新读取目录后下载');
      item.job.status = item.remaining.length > 0 ? 'queued' : item.job.pausedIndexes.length > 0 ? 'paused' :
        item.failed.size > 0 ? 'failed' : 'completed';
      item.job.error = item.job.status === 'failed' ? item.failed.values().next().value ?? '下载未完成，请重试' : '';
      if (this.work.get(item.job.key) === item && !item.stopped) {
        this.trackBackgroundQueueOp(this.syncPersistedQueue(item, current));
      }
    } catch (error) {
      if (this.work.get(item.job.key) !== item || item.stopped || fenced()) return;
      const withdrawn = item.withdraw !== undefined && this.intersectsActiveRange(item, item.withdraw);
      const suspended = current() && (this.downloadServices().isTextPrefetchSuspended(error) ||
        (item.session.contentKind === 'manga' && error instanceof BookRequestNotDispatchedError && !this.foreground.isForeground()));
      if ((suspended || withdrawn) && item.session.contentKind !== 'manga') item.pausedTextRange = item.activeRange;
      if (suspended) bookChanged = false;
      item.stopped = !withdrawn && !suspended;
      item.job.status = item.stopped ? 'failed' : 'queued';
      item.job.error = item.stopped ? readingOfflineFailureHint(error as Error) || '下载未完成，请重试' : '';
      if (item.stopped) this.trackBackgroundQueueOp(this.clearPersistedQueue(item.job.sourceId, item.job.bookId, current, item.job.book));
    } finally {
      item.activeRange = undefined;
    }
    if (this.work.get(item.job.key) === item) {
      // Refresh after exact image reports settle, or reconcile a failed range.
      this.publish(item, bookChanged || (item.session.contentKind !== 'manga' && item.job.status === 'failed'));
    }
  }

  private async runTextRange(item: Work, current: () => boolean, onBookChanged: () => void): Promise<void> {
    const start = item.pausedTextRange?.[0] ?? item.remaining[0];
    let end = item.pausedTextRange?.[1] ?? start + 1;
    if (item.pausedTextRange === undefined) {
      while (end - start < TEXT_PREFETCH_RANGE_LIMIT && item.remaining[end - start] === end) end++;
    }
    item.activeRange = [start, end];
    const selected = new Set(item.remaining);
    const ownsText = (): boolean => current() && !item.stopped && this.work.get(item.job.key) === item;
    const wantsChapter = (index: number): boolean => ownsText() && selected.has(index) && item.withdraw?.has(index) !== true;
    let suspended = !this.foreground.isForeground();
    const stop = this.foreground.observe((): void => { if (!this.foreground.isForeground()) suspended = true; });
    const result = await this.offlineGateway().prefetchTextRange(item.session, start, end, {
      isCurrent: ownsText, keepRange: (): boolean => ownsText() && item.cancelActiveRange !== true, suspendWire: (): boolean => suspended,
      resumingPausedRange: item.pausedTextRange !== undefined, wantsChapter, onBookChanged,
      onProgress: (indexes: number[]): void => {
        if (!ownsText()) return;
        const size = item.processed.size;
        for (const index of indexes) item.processed.add(index);
        if (item.processed.size !== size) this.publish(item);
      },
    }).finally(stop);
    if (!ownsText()) return;
    await this.core.finishTextPrefetch(item.job.book, false);
    if (!ownsText()) return;
    item.pausedTextRange = undefined;
    const unresolved = new Set<number>();
    for (let index = start; index < end; index += 1) {
      if (wantsChapter(index) && !result.completed.has(index) && !result.failures.has(index)) unresolved.add(index);
    }
    if (unresolved.size > 0) {
      // A concurrent Core owner can finish an already queued chapter without
      // granting this range a lease. Qualify all such rows in one projection.
      // This checks the outcome of an already admitted range. A new shelf or
      // source read here would mix a later book incarnation into its receipt.
      const verified = await this.core.rows(item.job.book, ownsText, false, false);
      if (!ownsText()) return;
      for (const chapter of verified.chapters) {
        if (chapter.saved && unresolved.has(chapter.index)) result.completed.add(chapter.index);
      }
    }
    // Already cached bodies can gain new Host completion without a Core body event.
    if (result.completed.size > 0 || result.failures.size > 0 || unresolved.size > 0) onBookChanged();
    item.remaining = item.remaining.filter(index => index < start || index >= end || !wantsChapter(index));
    if (this.work.get(item.job.key) === item && !item.stopped) {
      this.trackBackgroundQueueOp(this.syncPersistedQueue(item, current));
    }
    for (let index = start; index < end; index += 1) {
      if (!wantsChapter(index)) continue;
      item.processed.add(index);
      if (result.completed.has(index)) item.completed.add(index);
      else item.failed.set(index, result.failures.get(index) ?? '章节尚未完整保存，请继续下载');
    }
  }

  private intersectsActiveRange(item: Work, indexes: Set<number>): boolean {
    return this.intersectsRange(item.activeRange, indexes);
  }

  private intersectsRange(range: [number, number] | undefined, indexes: Set<number>): boolean {
    if (range === undefined) return false;
    for (const index of indexes) if (index >= range[0] && index < range[1]) return true;
    return false;
  }

  private async resolve(book: ShelfBook, mode: 'cacheOnly' | 'control' | 'newDownload'): Promise<RemoteReadingSession> {
    const cacheOnly = mode === 'cacheOnly';
    const needsCurrentContext = mode === 'newDownload';
    this.assertBook(book);
    const epoch = this.restoreEpoch;
    const current = (): boolean => this.current() && epoch === this.restoreEpoch;
    const kind = needsCurrentContext && (book.addedAt === 0 || book.contentKind === undefined)
      ? (await this.core.qualifyBook(book, current)).contentKind
      : book.contentKind ?? await this.sourceKind(book.sourceId);
    if (!current()) throw new Error('下载运行环境已关闭');
    if (kind !== 'text' && kind !== 'manga') throw new SharedDownloadAdmissionError('当前下载页不支持此类内容');
    const acquisition = this.runtime.bookAcquisitions?.();
    let sourceVersion: string | undefined;
    let sourceVersionUnavailable = false;
    try { sourceVersion = await acquisition?.currentSourceVersion(book.sourceId); }
    catch (error) {
      if (!current()) throw new Error('下载运行环境已关闭');
      if (!cacheOnly || book.contentKind === undefined) throw error;
      sourceVersionUnavailable = true;
      console.warn(`Download source version unavailable: ${diagnosticCodeOf(errorMessageOf(error))}`);
    }
    if (!current()) throw new Error('下载运行环境已关闭');
    const seed: RemoteReadingBookSeed = { title: book.title, author: book.author, coverUrl: book.coverUrl,
      sourceId: book.sourceId, bookId: book.bookId, detailUrl: book.bookId, contentKind: kind,
      sourceVersion };
    try {
      const contextIsCurrent = !sourceVersionUnavailable && (acquisition === undefined || sourceVersion !== undefined);
      const session = await this.downloadServices().openCachedCatalogSession(this.runtime, seed, current, contextIsCurrent,
        kind === 'manga', sourceVersionUnavailable);
      if (!current()) throw new Error('下载运行环境已关闭');
      if (session.contentKind === undefined) session.contentKind = kind;
      if (session.contentKind !== kind) throw new SharedDownloadAdmissionError('书源内容类型已变化');
      // A version copied from the request seed is not evidence from the cached TOC.
      if (!needsCurrentContext || (!session.requiresContextRefresh &&
        (sourceVersion === undefined || session.continuationSourceVersion === sourceVersion))) return session;
    } catch (error) {
      if (!current()) throw new Error('下载运行环境已关闭');
      if (cacheOnly || error instanceof SharedDownloadAdmissionError) throw error;
    }
    if (!current()) throw new Error('下载运行环境已关闭');
    if (needsCurrentContext && acquisition !== undefined && sourceVersion === undefined) {
      throw new SharedDownloadAdmissionError('书源已停用或删除，请重新选择书源');
    }
    const fresh = await this.downloadServices().acquireRemoteSession(this.runtime, seed, {
      isCurrent: current, allowMangaCatalog: kind === 'manga', forceRefresh: needsCurrentContext,
    });
    if (!current()) throw new Error('下载运行环境已关闭');
    if (needsCurrentContext && (fresh.requiresContextRefresh === true || fresh.acquisitionMode === 'offline' ||
      (sourceVersion !== undefined && fresh.sourceVersion !== sourceVersion))) {
      throw new SharedDownloadAdmissionError('书源上下文已变化，请重新获取目录');
    }
    return fresh;
  }

  private async sourceKind(sourceId: string): Promise<'manga' | 'text'> {
    const data = (await this.runtime.request('source.list', { sourceId })).data;
    if (!Array.isArray(data['sources']) || data['sources'].length !== 1) throw new SharedDownloadAdmissionError('未找到书源');
    const source = data['sources'][0] as Record<string, unknown>;
    const rawRules = source['bookSource'];
    const rules = rawRules !== null && typeof rawRules === 'object' && !Array.isArray(rawRules)
      ? rawRules as Record<string, unknown> : undefined;
    const hasMediaType = (value: unknown): boolean =>
      value !== undefined && value !== null && (typeof value !== 'string' || value.trim().length > 0);
    const rawType = hasMediaType(rules?.['bookSourceType']) ? rules?.['bookSourceType'] : source['bookSourceType'];
    const normalizedKind = hasMediaType(rawType) ? rawType : 0;
    if (source['sourceId'] !== sourceId || (typeof normalizedKind !== 'string' && typeof normalizedKind !== 'number'))
      throw new SharedDownloadAdmissionError('下载内容类型需要重新确认');
    const nestedGroup = typeof rules?.['bookSourceGroup'] === 'string' && rules['bookSourceGroup'].trim().length > 0
      ? rules['bookSourceGroup'].trim() : undefined;
    const topGroup = typeof source['bookSourceGroup'] === 'string' && source['bookSourceGroup'].trim().length > 0
      ? source['bookSourceGroup'].trim() : undefined;
    const category = classifyReaderSource({ sourceId, bookSourceType: normalizedKind,
      name: typeof source['name'] === 'string' ? source['name'] : undefined,
      baseUrl: typeof source['baseUrl'] === 'string' ? source['baseUrl'] : undefined,
      group: nestedGroup ?? topGroup });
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

  private verifySourceContext(session: RemoteReadingSession, observed: unknown): void {
    if (session.sourceVersion !== undefined && observed !== session.sourceVersion) {
      throw new SharedDownloadAdmissionError('书源上下文已变化，请重新获取目录');
    }
  }

  private verifyCatalog(session: RemoteReadingSession, observed: unknown): void {
    if (session.catalogVersion !== undefined && observed !== session.catalogVersion) {
      throw new SharedDownloadAdmissionError('目录已变化，请重新选择章节');
    }
  }

  private verifyChapters(
    session: RemoteReadingSession,
    indexes?: number[],
    expected?: SharedDownloadExpectedChapter[],
    expectedCatalogVersion?: string,
  ): void {
    if (expectedCatalogVersion !== undefined && session.catalogVersion !== expectedCatalogVersion) {
      throw new SharedDownloadAdmissionError('目录已变化，请重新选择章节');
    }
    if (expected === undefined) return;
    const selected = this.selected(session, indexes);
    const proofs = new Map(expected.map(row => [row.chapterIndex, row.chapterId]));
    const catalog = new Map(session.entries.map(row => [row.index, row.url]));
    if (expected.length !== selected.length || proofs.size !== selected.length ||
      selected.some(index => proofs.get(index) !== catalog.get(index)))
      throw new SharedDownloadAdmissionError('目录已变化，请重新选择章节');
  }

  private verifySameSelection(previous: RemoteReadingSession, next: RemoteReadingSession, indexes: number[]): void {
    this.verifyCatalog(previous, next.catalogVersion);
    const old = new Map(previous.entries.map(entry => [entry.index, entry.url]));
    const fresh = new Map(next.entries.map(entry => [entry.index, entry.url]));
    if (indexes.some(index => old.get(index) !== fresh.get(index)))
      throw new SharedDownloadAdmissionError('目录已变化，请重新选择章节');
  }

  private merge(first: number[], second: number[]): number[] {
    return Array.from(new Set(first.concat(second))).sort((left, right) => left - right);
  }

  private assertDispatchAdmitted(admitBeforeDispatch?: () => boolean): void {
    if (admitBeforeDispatch !== undefined && !admitBeforeDispatch()) {
      throw new SharedDownloadAdmissionError('书籍状态或筛选条件已变化，请重新选择');
    }
  }

  private assertSyncTargetAdmission(book: ShelfBook, expectedAddedAt?: number, admitBeforeDispatch?: () => boolean): void {
    this.assertDispatchAdmitted(admitBeforeDispatch);
    if (expectedAddedAt === undefined) return;
    if (book.addedAt !== expectedAddedAt) {
      throw new SharedDownloadAdmissionError('书籍已重建，请重新选择');
    }
    const existing = this.work.get(downloadKey(book.sourceId, book.bookId));
    if (existing !== undefined && existing.job.book.addedAt !== undefined && existing.job.book.addedAt !== expectedAddedAt) {
      throw new SharedDownloadAdmissionError('书籍已重建，请重新选择');
    }
  }

  private async qualifyReaderBook(book: ShelfBook, current: () => boolean, contentKindMissing: boolean): Promise<ShelfBook> {
    if (this.runtime.supportsCoreCapability?.('bookshelf.v1') === true || contentKindMissing) {
      return this.core.qualifyBook(book, current, false, true);
    }
    if (this.hasShelfProvider) {
      const shelf = await this.shelf(current, false);
      return shelf.find(row => row.sourceId === book.sourceId && row.bookId === book.bookId) ?? book;
    }
    return book;
  }

  private async resolveAndVerifyOperateBook(
    book: ShelfBook,
    expectedAddedAt: number | undefined,
    admitBeforeDispatch: (() => boolean) | undefined,
    newDownload: boolean,
    current: () => boolean,
  ): Promise<ShelfBook> {
    if (expectedAddedAt !== undefined) {
      await this.verifyTargetBeforeDispatch(book, expectedAddedAt, admitBeforeDispatch, newDownload, current);
      return book;
    }
    this.assertDispatchAdmitted(admitBeforeDispatch);
    if (book.sourceId === 'local') return book;
    const key = downloadKey(book.sourceId, book.bookId);
    if (book.addedAt !== 0 && !this.hasShelfProvider && this.work.get(key) === undefined &&
      (!newDownload || (this.runtime.supportsCoreCapability?.('bookshelf.v1') !== true && book.contentKind !== undefined))) {
      return book;
    }
    // Qualify against the live shelf using addedAt: 0 so Core returns either the
    // authoritative shelf row or the unlisted entry (addedAt: 0, matching submit()).
    const exact = await this.qualifyReaderBook(
      book.addedAt === 0 ? book : { ...book, addedAt: 0 },
      current,
      book.contentKind === undefined,
    );
    if (!current()) throw new BookRequestNotDispatchedError('书籍请求已取消');
    this.assertDispatchAdmitted(admitBeforeDispatch);
    if (book.addedAt > 0 && exact.addedAt > 0 && exact.addedAt !== book.addedAt) {
      throw new SharedDownloadAdmissionError('书籍已重建，请重新选择');
    }
    if (newDownload && book.addedAt > 0 && exact.addedAt === 0) {
      throw new SharedDownloadAdmissionError('书籍已从书架移除，请重新选择');
    }
    this.assertSyncTargetAdmission(exact, exact.addedAt, admitBeforeDispatch);
    if (newDownload && book.contentKind !== undefined && exact.contentKind !== book.contentKind) {
      throw new SharedDownloadAdmissionError('书源内容类型已变化');
    }
    return exact;
  }

  private async verifyTargetBeforeDispatch(book: ShelfBook, expectedAddedAt?: number,
    admitBeforeDispatch?: () => boolean, newDownload: boolean = false,
    current: () => boolean = (): boolean => this.current()): Promise<void> {
    this.assertSyncTargetAdmission(book, expectedAddedAt, admitBeforeDispatch);
    if (expectedAddedAt === undefined) return;
    let liveShelf: ShelfBook | undefined;
    if (newDownload && this.runtime.supportsCoreCapability?.('bookshelf.v1') === true && book.sourceId !== 'local') {
      const data = (await this.runtime.request('bookshelf.get', { sourceId: book.sourceId, bookId: book.bookId },
        { canDispatch: current, shouldCancel: (): boolean => !current() })).data;
      if (!current()) throw new Error('下载运行环境已关闭');
      const raw = data['book'];
      if (raw !== null && raw !== undefined && typeof raw === 'object' && !Array.isArray(raw)) {
        const record = raw as JsonObject;
        const addedAt = typeof record['addedAt'] === 'number' ? record['addedAt'] : 0;
        const kind = record['contentKind'];
        const contentKind = kind === 'text' || kind === 'manga' || kind === 'audio' ? kind : undefined;
        liveShelf = addedAt > 0 ? { ...book, addedAt, contentKind } : undefined;
      } else {
        liveShelf = undefined;
      }
    } else if (this.hasShelfProvider) {
      const shelfBooks = await this.shelf(current, false);
      if (!current()) throw new Error('下载运行环境已关闭');
      liveShelf = shelfBooks.find((row: ShelfBook): boolean => row.sourceId === book.sourceId && row.bookId === book.bookId);
    } else {
      return;
    }
    this.assertDispatchAdmitted(admitBeforeDispatch);
    if (liveShelf !== undefined && liveShelf.addedAt !== expectedAddedAt) {
      throw new SharedDownloadAdmissionError('书籍已重建，请重新选择');
    }
    if (newDownload && expectedAddedAt > 0 && liveShelf === undefined) {
      throw new SharedDownloadAdmissionError('书籍已从书架移除，请重新选择');
    }
    if (newDownload && book.contentKind !== undefined && liveShelf !== undefined && liveShelf.contentKind !== book.contentKind)
      throw new SharedDownloadAdmissionError('书源内容类型已变化');
  }

  private assertBook(book: ShelfBook): void {
    if (book.sourceId === 'local' || book.contentKind === 'audio') throw new SharedDownloadAdmissionError('当前内容不支持网络下载');
  }

  private current(): boolean { return !this.closed && this.ownsRuntime(); }

  private updateProgress(item: Work): void {
    item.job.completedChapters = item.completed.size;
    item.job.processedChapters = item.processed.size;
  }

  private publish(item?: Work, bookChanged: boolean = false, changedBookOverride?: ShelfBook): void {
    this.revision += 1;
    if (item !== undefined) {
      item.job.revision += 1;
      this.updateProgress(item);
    }
    const state = this.snapshot();
    if (bookChanged) state.changedBook = changedBookOverride ?? item?.job.book;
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
