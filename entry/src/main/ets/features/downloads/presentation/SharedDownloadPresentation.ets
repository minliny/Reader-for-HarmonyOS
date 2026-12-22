import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderCoreGateway, type ShelfBook } from '../../../app/ReaderCoreGateway';
import { BookshelfFlowGateway } from '../../bookshelf/application/BookshelfFlowGateway';
import { readingDownloadServicesOf } from '../../../common/reading/ReadingDownloadServices';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { readableBookshelfSourceName } from '../../../common/BookshelfSourceNameProjection';
import { readingOfflineFailureHint } from '../../../common/reading/ReadingOfflineFailure';
import { DownloadCore, DownloadBookView, DownloadChapter, downloadBookWithoutShelfEntry, downloadKey } from '../application/DownloadCore';
import type { DownloadStorageSummary } from '../application/SharedDownloadStorageGateway';
import type { SharedDownloadAction, SharedDownloadCoordinatorSnapshot, SharedDownloadExpectedChapter, SharedDownloadJob } from '../application/SharedDownloadCoordinator';
import { canSelectDownloadBook, compareDownloadBookViews, isSharedDownloadActionAllowed } from './SharedDownloadActionPolicy';
import {
  freezeDownloadDispatchTargets,
  recheckLiveDownloadDispatchTarget,
  recheckLiveRetentionReleaseTarget,
  type FrozenDownloadDispatchTarget,
} from './SharedDownloadChapterSelection';
import {
  SHARED_DOWNLOAD_SCROLL_TOP, type SharedDownloadOpeningIntent, type SharedDownloadViewState,
  type SharedDownloadReturnState, type SharedDownloadReadingFocus, type SharedDownloadReadingControl,
} from './SharedDownloadUiContract';

function sameNumberList(left: readonly number[], right: readonly number[]): boolean {
  if (left.length !== right.length) return false;
  const leftSet = new Set<number>(left);
  const rightSet = new Set<number>(right);
  if (leftSet.size !== rightSet.size) return false;
  for (const item of leftSet) {
    if (!rightSet.has(item)) return false;
  }
  return true;
}

function copyUnconfirmedVisualState(target: DownloadBookView, prior: DownloadBookView): void {
  if (target.book.addedAt !== prior.book.addedAt || target.book.contentKind !== prior.book.contentKind) return;
  target.kind = prior.kind;
  target.chapters = prior.chapters;
  target.ready = prior.ready;
  target.confirmed = false;
  target.catalogVersion = prior.catalogVersion;
}

function cloneUnconfirmedDownloadRows(rows: readonly DownloadBookView[]): DownloadBookView[] {
  return rows.map((prior: DownloadBookView): DownloadBookView => {
    const view = new DownloadBookView(prior.book);
    copyUnconfirmedVisualState(view, prior);
    view.error = prior.error;
    return view;
  });
}

export interface DownloadReadingEntry {
  shelfBook: ShelfBook;
  chapterIndex: number;
  mangaOfflineChapterId?: string;
  seed?: RemoteReadingBookSeed;
  sourceLabel: string;
  session?: RemoteReadingSession;
}
interface DownloadOpening {
  owner: ReaderRuntimeOwner;
  identity: string;
  current: () => boolean;
  core: DownloadCore;
  resetRevision: number;
  initialHydration: boolean;
  readingBook?: ShelfBook;
}
export interface DownloadDetailRecoveryView {
  readonly view: ReaderRecoveryView;
  readonly busy: boolean;
}
export interface DownloadPolicy { capacityBytes: number; expiryDays: number; }
export interface SharedDownloadOperateOptions {
  readonly targets?: readonly FrozenDownloadDispatchTarget[];
  readonly recheckBook?: (target: FrozenDownloadDispatchTarget, action: SharedDownloadAction) => boolean;
  readonly recheckRetention?: (target: FrozenDownloadDispatchTarget) => boolean;
  readonly checkLiveView?: boolean;
}
interface PendingQualificationEntry { seq: number; row: DownloadBookView; }
export interface DownloadPaint {
  rows: DownloadBookView[];
  jobs: SharedDownloadJob[];
  loading: boolean;
  error: string;
  storage: DownloadStorageSummary;
  policy?: DownloadPolicy;
  storageBusy: boolean;
  storageError?: string;
  hydratingKeys: readonly string[];
}

export function downloadInitialView(): SharedDownloadViewState {
  return { query: '', type: 'all', state: 'all', detailKey: '',
    listScroll: SHARED_DOWNLOAD_SCROLL_TOP, chapterScroll: SHARED_DOWNLOAD_SCROLL_TOP, sortTitle: false };
}

function copyDownloadView(view: SharedDownloadViewState): SharedDownloadViewState {
  return { query: view.query, type: view.type, state: view.state, detailKey: view.detailKey,
    listScroll: view.listScroll, chapterScroll: view.chapterScroll, sortTitle: view.sortTitle === true };
}

@Observed
export class SharedDownloadPresentation {
  identity: string = '';
  paint: DownloadPaint = { rows: [], jobs: [], loading: false, error: '', storage: {}, storageBusy: false, hydratingKeys: [] };
  recovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  refreshRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  refreshRecoveryBusy: boolean = false;
  detailRecoveries: ReadonlyMap<string, DownloadDetailRecoveryView> = new Map();
  private recoveryRevision: number = 0;
  private refreshRecoveryRevision: number = 0;
  private view: SharedDownloadViewState = downloadInitialView();
  private opening?: DownloadOpening;
  private unbind?: () => void;
  private unregisterSavedOwnerReset?: () => void;
  private savedOwner?: ReaderRuntimeOwner;
  private savedRows: DownloadBookView[] = [];
  private membershipRevision: number = 0;
  private reloadRevision: number = 0;
  private readRevision: number = 0;
  private activationResetRevision: number = 0;
  private qualificationSeq: number = 0;
  private readingFocus?: SharedDownloadReadingFocus;
  private readonly appliedQualificationSeq: Map<string, number> = new Map();
  private readonly reloadHydrating: Set<string> = new Set();
  private readonly refreshingCounts: Map<string, number> = new Map();
  private readonly bookRefreshInFlight: Map<string, boolean> = new Map();
  private readonly bookRefreshQueued: Map<string, ShelfBook> = new Map();
  private tailFlushTimer: number | undefined = undefined;

  private clearTailFlush(): void {
    if (this.tailFlushTimer !== undefined) {
      clearTimeout(this.tailFlushTimer);
      this.tailFlushTimer = undefined;
    }
  }

  private bindSavedOwner(owner: ReaderRuntimeOwner): void {
    if (this.savedOwner === owner && this.unregisterSavedOwnerReset !== undefined) return;
    this.unregisterSavedOwnerReset?.();
    this.unregisterSavedOwnerReset = undefined;
    if (this.savedOwner !== owner) {
      this.savedRows = [];
      this.appliedQualificationSeq.clear();
    }
    this.savedOwner = owner;
    this.unregisterSavedOwnerReset = registerLibraryActivationCacheReset((): void => {
      this.resetActivationCache();
    }, owner);
  }

  private resetActivationCache(): void {
    this.clearTailFlush();
    this.unregisterSavedOwnerReset?.();
    this.unregisterSavedOwnerReset = undefined;
    this.savedRows = [];
    this.savedOwner = undefined;
    this.appliedQualificationSeq.clear();
    this.reloadHydrating.clear();
    this.refreshingCounts.clear();
    this.bookRefreshInFlight.clear();
    this.bookRefreshQueued.clear();
    this.readingFocus = undefined;
    this.membershipRevision += 1;
    this.reloadRevision += 1;
    this.readRevision += 1;
    this.activationResetRevision += 1;
    this.updateRecovery('');
    this.refreshRecoveryBusy = false;
    this.updateRefreshRecovery('');
    this.detailRecoveries = new Map();
    this.paint = {
      rows: [],
      jobs: [],
      loading: false,
      error: '',
      storage: {},
      policy: undefined,
      storageBusy: false,
      hydratingKeys: [],
    };
  }

  private currentHydratingKeys(): string[] {
    if (this.reloadHydrating.size === 0 && this.refreshingCounts.size === 0) return [];
    const keys = new Set<string>(this.reloadHydrating);
    this.refreshingCounts.forEach((count: number, key: string): void => {
      if (count > 0) keys.add(key);
    });
    return Array.from(keys);
  }

  private decrementRefreshingCount(key: string): void {
    const nextCount = (this.refreshingCounts.get(key) ?? 1) - 1;
    if (nextCount <= 0) this.refreshingCounts.delete(key);
    else this.refreshingCounts.set(key, nextCount);
  }

  private openingCurrent(opening: DownloadOpening, identity: string): () => boolean {
    const resetRevision = this.activationResetRevision;
    const activationCurrent = opening.owner.currentLibraryActivationChecker?.() ?? ((): boolean => true);
    return (): boolean => this.opening === opening && this.isCurrent(identity) &&
      this.activationResetRevision === resetRevision && activationCurrent();
  }

  private isSubscribeCurrent(opening: DownloadOpening, identity: string): boolean {
    const activationCurrent = opening.owner.currentLibraryActivationChecker?.();
    return this.opening === opening && this.isCurrent(identity) &&
      this.activationResetRevision === opening.resetRevision &&
      (activationCurrent === undefined || activationCurrent());
  }

  private publishHydratingKeys(): void {
    this.publishPaintOnly(this.paint.rows, this.paint.loading, this.paint.error);
  }

  isCurrent(identity: string): boolean { return identity.length > 0 && this.opening?.identity === identity && this.opening.current(); }

  private initialOpenRows(owner: ReaderRuntimeOwner, readingBook?: ShelfBook, seedBooks?: readonly ShelfBook[]): DownloadBookView[] {
    const activationChecker = owner.currentLibraryActivationChecker?.();
    const activationValid = activationChecker === undefined || activationChecker();
    if (activationValid && this.savedOwner === owner && this.savedRows.length > 0) {
      const cloned = cloneUnconfirmedDownloadRows(this.savedRows);
      if (readingBook !== undefined) {
        const readingKey = downloadKey(readingBook.sourceId, readingBook.bookId);
        if (!cloned.some((row: DownloadBookView): boolean => row.key === readingKey)) {
          cloned.push(new DownloadBookView(readingBook));
        }
      }
      return cloned;
    }
    const seeded = new Map<string, ShelfBook>();
    const addSeed = (book: ShelfBook): void => {
      const key = downloadKey(book.sourceId, book.bookId);
      if (!seeded.has(key)) seeded.set(key, book);
    };
    if (seedBooks !== undefined) {
      for (const book of seedBooks) addSeed(book);
    }
    const coordinator = owner.downloads.getDownloadCoordinator();
    if (typeof coordinator.books === 'function') {
      for (const book of coordinator.books()) addSeed(book);
    }
    if (readingBook !== undefined) addSeed(readingBook);
    return Array.from(seeded.values()).map((book: ShelfBook): DownloadBookView => new DownloadBookView(book));
  }

  open(owner: ReaderRuntimeOwner, identity: string, isRouteCurrent: () => boolean, intent: SharedDownloadOpeningIntent,
    readingBook: ShelfBook | undefined, _feedback: (message: string) => void, seedBooks?: readonly ShelfBook[]): void {
    this.retire();
    const rows = this.initialOpenRows(owner, readingBook, seedBooks);
    this.bindSavedOwner(owner);
    const opening: DownloadOpening = {
      owner,
      identity,
      current: isRouteCurrent,
      core: new DownloadCore(owner),
      resetRevision: this.activationResetRevision,
      initialHydration: true,
      readingBook,
    };
    this.opening = opening;
    if (intent.kind !== 'resume') {
      this.readingFocus = undefined;
      if (intent.detailKey !== this.view.detailKey) this.view.chapterScroll = SHARED_DOWNLOAD_SCROLL_TOP;
      this.view.detailKey = intent.detailKey;
    }
    this.paint = {
      rows,
      jobs: owner.downloads.getDownloadCoordinator().jobs(),
      loading: rows.length === 0,
      error: '',
      storage: {},
      storageBusy: false,
      hydratingKeys: [],
    };
    this.identity = identity;
    this.refreshRecoveryBusy = false;
    this.updateRefreshRecovery('');
    this.detailRecoveries = new Map();
    this.updateRecovery(owner.downloads.getDownloadCoordinator().snapshot().error, true);
    this.unbind = owner.downloads.getDownloadCoordinator().subscribe((snapshot: SharedDownloadCoordinatorSnapshot): void => {
      if (!this.isSubscribeCurrent(opening, identity)) return;
      this.updateRecovery(snapshot.error);
      const previous = new Map(this.paint.jobs.map(job => [job.key, job]));
      const nextKeys = new Set(snapshot.jobs.map(job => job.key));
      const changes = new Map<string, ShelfBook>();
      for (const job of snapshot.jobs) {
        const old = previous.get(job.key);
        const newBook = old === undefined && !this.paint.rows.some(row => row.key === job.key);
        const jobChanged = old === undefined
          ? (job.status === 'completed' || job.status === 'failed' || job.status === 'paused' ||
            job.status === 'cancelled' || job.completedChapters > 0)
          : (old.status !== job.status || old.completedChapters !== job.completedChapters ||
            !sameNumberList(old.pausedIndexes, job.pausedIndexes));
        if (newBook || jobChanged) {
          changes.set(job.key, job.book);
        }
      }
      previous.forEach((oldJob: SharedDownloadJob, key: string): void => {
        if (!nextKeys.has(key)) changes.set(key, oldJob.book);
      });
      const changedBook = snapshot.changedBook;
      if (changedBook !== undefined) changes.set(downloadKey(changedBook.sourceId, changedBook.bookId), changedBook);
      this.paint = { rows: this.paint.rows, jobs: snapshot.jobs, loading: this.paint.loading,
        error: this.paint.error, storage: this.paint.storage, policy: this.paint.policy, storageBusy: this.paint.storageBusy,
        hydratingKeys: this.paint.hydratingKeys };
      changes.forEach((book: ShelfBook, key: string): void => {
        void this.scheduleBookRefresh(identity, key, book);
      });
    });
    void this.reload(identity, readingBook);
    void this.refreshStorage(identity);
  }

  retire(): void {
    this.clearTailFlush();
    this.unbind?.();
    this.unbind = undefined;
    this.opening?.core.dispose();
    this.opening = undefined;
    this.identity = '';
    this.reloadRevision += 1;
    this.reloadHydrating.clear();
    this.refreshingCounts.clear();
    this.bookRefreshInFlight.clear();
    this.bookRefreshQueued.clear();
    this.refreshRecoveryBusy = false;
    this.updateRefreshRecovery('');
    this.detailRecoveries = new Map();
  }

  dispose(): void {
    this.retire();
    this.unregisterSavedOwnerReset?.();
    this.unregisterSavedOwnerReset = undefined;
    this.savedOwner = undefined;
    this.savedRows = [];
    this.appliedQualificationSeq.clear();
    this.readingFocus = undefined;
  }

  initialView(): SharedDownloadViewState { return copyDownloadView(this.view); }

  updateView(identity: string, view: SharedDownloadViewState): void {
    if (this.isCurrent(identity)) this.view = copyDownloadView(view);
  }

  captureReturn(owner: ReaderRuntimeOwner): SharedDownloadReturnState {
    return { view: this.initialView(), readingFocus: this.readingFocus,
      rows: this.savedOwner === owner ? this.savedRows : [], membershipRevision: this.membershipRevision };
  }

  restoreReturn(owner: ReaderRuntimeOwner, state: SharedDownloadReturnState): void {
    this.view = copyDownloadView(state.view);
    this.readingFocus = state.readingFocus;
    this.bindSavedOwner(owner);
    this.savedRows = state.membershipRevision === this.membershipRevision ? cloneUnconfirmedDownloadRows(state.rows) : [];
  }

  takeReadingFocus(identity: string): SharedDownloadReadingFocus | undefined {
    if (!this.isCurrent(identity)) return undefined;
    const focus = this.readingFocus;
    this.readingFocus = undefined;
    return focus;
  }

  invalidateMembership(): void {
    this.membershipRevision += 1;
    this.savedRows = [];
    if (this.identity.length > 0) void this.reload(this.identity);
  }

  async reload(identity: string, readingBook?: ShelfBook, retainRefreshRecovery: boolean = false): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    this.clearTailFlush();
    const revision = ++this.reloadRevision;
    // Allocate the batch's qualification order BEFORE reading the snapshot so a
    // single-book refresh dispatched after this reload started always wins.
    const batchSeq = ++this.qualificationSeq;
    const baseCurrent = this.openingCurrent(opening, identity);
    const current = (): boolean => baseCurrent() && this.reloadRevision === revision;
    if (!current()) return;
    const foregroundFirstBatch = opening.initialHydration;
    opening.initialHydration = false;
    opening.resetRevision = this.activationResetRevision;
    this.bindSavedOwner(opening.owner);
    this.reloadHydrating.clear();
    if (this.view.detailKey.length > 0) this.reloadHydrating.add(this.view.detailKey);
    if (!retainRefreshRecovery) {
      this.refreshRecoveryBusy = false;
      this.updateRefreshRecovery('');
    }
    this.publishPaintOnly(this.paint.rows, this.paint.rows.length === 0, '');
    try {
      const results = await Promise.all([
        new BookshelfFlowGateway(opening.owner,
          { readingState: 'all', sourceKind: 'all', contentKind: 'all' }, false).loadAll(current),
        opening.owner.downloads.getDownloadStorageGateway().completedBooks().catch(() => []),
      ]);
      const shelf = results[0];
      const recovered = results[1];
      if (!current() || shelf === undefined) return;
      const combined = new Map<string, ShelfBook>(
        shelf.books.map((book: ShelfBook): [string, ShelfBook] => [downloadKey(book.sourceId, book.bookId), book]),
      );
      for (const book of opening.owner.downloads.getDownloadCoordinator().books()) {
        const key = downloadKey(book.sourceId, book.bookId);
        if (!combined.has(key)) combined.set(key, downloadBookWithoutShelfEntry(book));
      }
      for (const item of recovered) {
        const key = downloadKey(item.sourceId, item.bookId);
        if (!combined.has(key)) {
          const fallback: ShelfBook = {
            sourceId: item.sourceId,
            bookId: item.bookId,
            title: '未加入书架的下载',
            author: '',
            addedAt: 0,
          };
          combined.set(key, fallback);
        }
      }
      const activeReadingBook = readingBook ?? opening.readingBook;
      if (activeReadingBook !== undefined) {
        const key = downloadKey(activeReadingBook.sourceId, activeReadingBook.bookId);
        if (!shelf.books.some((book: ShelfBook): boolean => downloadKey(book.sourceId, book.bookId) === key)) {
          combined.set(key, downloadBookWithoutShelfEntry(activeReadingBook));
        }
      }
      if (combined.size === 0) {
        this.reloadHydrating.clear();
        this.refreshRecoveryBusy = false;
        this.updateRefreshRecovery('');
        this.setRows([], false, '', []);
        return;
      }
      const books = Array.from(combined.values());
      const qualified = books.some(book => book.addedAt === 0 && book.sourceId !== 'local')
        ? await opening.core.unlistedForDisplay(books, current) : books;
      if (!current()) return;
      const priorByKey = new Map<string, DownloadBookView>();
      if (this.savedOwner === opening.owner) {
        for (const row of this.savedRows) {
          if (row.ready) priorByKey.set(row.key, row);
        }
      }
      for (const row of this.paint.rows) {
        if (row.ready) priorByKey.set(row.key, row);
      }
      const liveByKey = new Map<string, DownloadBookView>();
      for (const row of this.paint.rows) liveByKey.set(row.key, row);
      const preservedKeys = new Set<string>();
      const seenKeys = new Set<string>();
      const rows = qualified.map((freshBook: ShelfBook): DownloadBookView => {
        const key = downloadKey(freshBook.sourceId, freshBook.bookId);
        seenKeys.add(key);
        const live = liveByKey.get(key);
        const applied = this.appliedQualificationSeq.get(key) ?? 0;
        if (live !== undefined && applied > batchSeq) {
          // A single-book refresh resolved after this reload started; always keep
          // the newer authoritative row even when addedAt/contentKind changed (e.g.
          // removed or rebuilt while loadAll was in flight).
          preservedKeys.add(key);
          return live;
        }
        const view = new DownloadBookView(freshBook);
        const prior = priorByKey.get(view.key);
        if (prior !== undefined && prior.ready) copyUnconfirmedVisualState(view, prior);
        return view;
      });
      // Keep rows newly inserted by a concurrent refreshBook() after reload started.
      for (const live of this.paint.rows) {
        if (seenKeys.has(live.key)) continue;
        const applied = this.appliedQualificationSeq.get(live.key) ?? 0;
        if (applied > batchSeq) {
          preservedKeys.add(live.key);
          rows.push(live);
        }
      }
      const detailKey = this.view.detailKey;
      const queue = rows.filter((row: DownloadBookView): boolean => !preservedKeys.has(row.key))
        .sort((left: DownloadBookView, right: DownloadBookView): number => {
          if (detailKey.length > 0) {
            if (left.key === detailKey && right.key !== detailKey) return -1;
            if (right.key === detailKey && left.key !== detailKey) return 1;
          }
          return compareDownloadBookViews(left, right, false);
        });
      this.reloadHydrating.clear();
      for (const row of queue) this.reloadHydrating.add(row.key);
      this.setRows(rows, queue.length > 0, '');

      let cursor = 0;
      const pendingBatch = new Map<string, PendingQualificationEntry>();
      const flushPending = (stillLoading: boolean): void => {
        this.clearTailFlush();
        if (!current()) return;
        let nextRows = this.paint.rows;
        pendingBatch.forEach((entry: PendingQualificationEntry, key: string): void => {
          const applied = this.appliedQualificationSeq.get(key) ?? 0;
          if (entry.seq > applied) {
            this.appliedQualificationSeq.set(key, entry.seq);
            nextRows = this.mergeRowByKey(nextRows, entry.row);
          }
        });
        pendingBatch.clear();
        this.setRows(nextRows, stillLoading, '');
      };
      const scheduleTailFlush = (): void => {
        if (this.tailFlushTimer !== undefined) return;
        this.tailFlushTimer = setTimeout((): void => {
          this.tailFlushTimer = undefined;
          if (!current() || pendingBatch.size === 0) return;
          const queueDrained = cursor >= queue.length && this.reloadHydrating.size === 0;
          flushPending(!queueDrained);
        }, 0);
      };

      // Interactive first open dispatches the first visible batch on the foreground
      // lane so it is not throttled behind the 2-slot background limiter, and
      // publishes small batches as soon as they resolve.
      const foregroundLimit = foregroundFirstBatch ? Math.min(8, queue.length) : 0;
      const workerCount = Math.min(foregroundFirstBatch ? 8 : 4, queue.length);
      const flushBatchSize = foregroundFirstBatch ? 2 : 4;
      const workers: Promise<void>[] = [];
      const runWorker = async (): Promise<void> => {
        while (current()) {
          const index = cursor;
          if (index >= queue.length) return;
          cursor += 1;
          const target = queue[index];
          const seq = batchSeq;
          const foreground = index < foregroundLimit;
          const hydrated = await this.qualifiedRow(opening.core, target.book, current, priorByKey.get(target.key),
            target.key === detailKey && target.book.addedAt !== 0, undefined, !foreground);
          if (!current()) return;
          this.reloadHydrating.delete(target.key);
          const entry: PendingQualificationEntry = { seq, row: hydrated };
          pendingBatch.set(target.key, entry);
          const hitDetail = this.view.detailKey.length > 0 && target.key === this.view.detailKey;
          const allDispatched = cursor >= queue.length;
          const queueDrained = allDispatched && this.reloadHydrating.size === 0;
          if (hitDetail || pendingBatch.size >= flushBatchSize || queueDrained) {
            flushPending(!queueDrained);
          } else if (allDispatched) {
            scheduleTailFlush();
          }
        }
      };
      for (let i = 0; i < workerCount; i += 1) {
        workers.push(runWorker());
      }
      await Promise.all(workers);
      this.clearTailFlush();
      if (current() && (pendingBatch.size > 0 || this.paint.loading || this.reloadHydrating.size > 0)) {
        this.reloadHydrating.clear();
        flushPending(false);
      }
      if (current()) {
        this.refreshRecoveryBusy = false;
        this.updateRefreshRecovery('');
      }
    } catch (error) {
      if (current()) {
        const message = readingOfflineFailureHint(error as Error) || '下载列表暂时无法读取';
        this.reloadHydrating.clear();
        this.refreshRecoveryBusy = false;
        this.publishPaintOnly(this.paint.rows, false, message);
        this.updateRefreshRecovery(this.paint.rows.length > 0 ? message : '');
      }
    }
  }

  private async scheduleBookRefresh(identity: string, key: string, book: ShelfBook): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    const resetRevision = this.activationResetRevision;
    if (this.bookRefreshInFlight.get(key) === true) {
      this.bookRefreshQueued.set(key, book);
      return;
    }
    this.bookRefreshInFlight.set(key, true);
    try {
      await this.refreshBook(identity, book, true);
    } finally {
      if (this.opening === opening && this.activationResetRevision === resetRevision) {
        this.bookRefreshInFlight.delete(key);
        const queued = this.bookRefreshQueued.get(key);
        this.bookRefreshQueued.delete(key);
        if (queued !== undefined && this.isCurrent(identity)) {
          void this.scheduleBookRefresh(identity, key, queued);
        }
      }
    }
  }

  async refreshBook(identity: string, book: ShelfBook, recheckShelf: boolean = false): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    const resetRevision = this.activationResetRevision;
    const current = this.openingCurrent(opening, identity);
    if (!current()) return;
    this.bindSavedOwner(opening.owner);
    const key = downloadKey(book.sourceId, book.bookId);
    const seq = ++this.qualificationSeq;
    this.refreshingCounts.set(key, (this.refreshingCounts.get(key) ?? 0) + 1);
    this.publishHydratingKeys();
    let settled = false;
    try {
      const prior = this.paint.rows.find((item: DownloadBookView): boolean => item.key === key);
      const verify = book.sourceId !== 'local' && (recheckShelf || (prior !== undefined && prior.error.length > 0));
      const row = await this.qualifiedRow(opening.core, prior?.book ?? book, current, prior, !verify,
        verify ? opening.owner : undefined);
      if (!current()) return;
      this.decrementRefreshingCount(key);
      const applied = this.appliedQualificationSeq.get(key) ?? 0;
      // A reload may already have replaced the book while this lookup was in flight,
      // before its asynchronous chapter qualification has even started.
      const live = this.paint.rows.find(item => item.key === key);
      if (seq > applied && live?.book.addedAt === prior?.book.addedAt &&
        live?.book.contentKind === prior?.book.contentKind) {
        if (row.confirmed) this.appliedQualificationSeq.set(key, seq);
        const rows = this.mergeRowByKey(this.paint.rows, row);
        this.setRows(rows, this.paint.loading, this.paint.error);
      } else {
        this.publishHydratingKeys();
      }
      settled = true;
    } finally {
      if (!settled && this.opening === opening && this.activationResetRevision === resetRevision) {
        this.decrementRefreshingCount(key);
        if (this.isCurrent(identity)) this.publishHydratingKeys();
      }
    }
  }

  private mergeRowByKey(rows: readonly DownloadBookView[], row: DownloadBookView): DownloadBookView[] {
    const next = rows.slice();
    const index = next.findIndex((prior: DownloadBookView): boolean => prior.key === row.key);
    if (index < 0) next.push(row);
    else next[index] = row;
    return next;
  }

  private async qualifiedRow(core: DownloadCore, book: ShelfBook, current: () => boolean,
    prior?: DownloadBookView, targeted: boolean = true, shelfOwner?: ReaderRuntimeOwner,
    background: boolean = true): Promise<DownloadBookView> {
    let target = book;
    try {
      if (shelfOwner !== undefined) {
        // A job, a retry, and an offline read all need the current shelf proof.
        // A failed lookup must not reauthorize the previous text projection.
        target = downloadBookWithoutShelfEntry(book);
        const live = await new ReaderCoreGateway(shelfOwner).loadShelfBook(book.sourceId, book.bookId, current);
        if (live !== undefined) target = live;
        if (live === undefined && target.addedAt === 0) target = (await core.unlistedForDisplay([target], current))[0];
      }
      return await core.rows(target, current, background, targeted);
    } catch (error) {
      const unavailable = new DownloadBookView(target);
      if (prior !== undefined && prior.ready) copyUnconfirmedVisualState(unavailable, prior);
      unavailable.error = readingOfflineFailureHint(error as Error) || '章节状态暂时无法读取';
      return unavailable;
    }
  }

  private buildDetailRecoveries(
    rows: readonly DownloadBookView[],
    hydratingKeys: readonly string[],
  ): ReadonlyMap<string, DownloadDetailRecoveryView> {
    const next = new Map<string, DownloadDetailRecoveryView>();
    for (const row of rows) {
      if (row.error.length === 0) continue;
      const busy = hydratingKeys.includes(row.key);
      next.set(row.key, {
        view: this.buildRecoveryView(row.error, !busy, this.appliedQualificationSeq.get(row.key) ?? 0),
        busy,
      });
    }
    return next;
  }

  private publishPaintOnly(rows: DownloadBookView[], loading: boolean, error: string,
    hydratingKeys: readonly string[] = this.currentHydratingKeys()): void {
    this.detailRecoveries = this.buildDetailRecoveries(rows, hydratingKeys);
    this.paint = {
      rows,
      loading,
      error,
      jobs: this.paint.jobs,
      storage: this.paint.storage,
      policy: this.paint.policy,
      storageBusy: this.paint.storageBusy,
      hydratingKeys,
    };
  }

  private setRows(rows: DownloadBookView[], loading: boolean, error: string,
    hydratingKeys: readonly string[] = this.currentHydratingKeys()): void {
    this.publishPaintOnly(rows, loading, error, hydratingKeys);
    if (this.opening?.owner !== undefined) {
      this.bindSavedOwner(this.opening.owner);
      this.savedRows = rows;
    } else {
      this.savedOwner = undefined;
      this.savedRows = [];
    }
  }

  async operate(identity: string, action: SharedDownloadAction, rows: DownloadBookView[], selected: DownloadChapter[] | undefined,
    feedback: (message: string) => void, options?: SharedDownloadOperateOptions): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    const current = this.openingCurrent(opening, identity);
    if (!current()) return;
    const coordinator = opening.owner.downloads.getDownloadCoordinator();
    const initiatedDetailKey = this.view.detailKey;
    const fallbackTargets = freezeDownloadDispatchTargets(rows, this.paint.jobs, selected);
    const explicitTargetMap = new Map<string, FrozenDownloadDispatchTarget>(
      (options?.targets ?? []).map((target: FrozenDownloadDispatchTarget): [string, FrozenDownloadDispatchTarget] => [target.bookKey, target]),
    );
    const checkLivePresentation = options?.checkLiveView === true || options?.targets !== undefined;
    const isTargetAdmitted = (target: FrozenDownloadDispatchTarget): boolean => {
      if (!current()) return false;
      if (options?.recheckBook !== undefined) {
        return options.recheckBook(target, action);
      }
      if (!checkLivePresentation) {
        return true;
      }
      if (this.view.detailKey !== initiatedDetailKey) {
        return false;
      }
      const liveFilter = initiatedDetailKey.length === 0 ? this.view : undefined;
      return recheckLiveDownloadDispatchTarget(target, action, this.paint.rows, this.paint.jobs, liveFilter) !== undefined;
    };
    let accepted = 0, failed = 0;
    let lastFailure = '';
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const target = explicitTargetMap.get(row.key) ?? fallbackTargets[index];
      if (!current()) return;
      if ((action === 'delete' || action === 'download') && !row.confirmed) {
        failed += 1;
        lastFailure = '目录仍在刷新确认，请稍后再试';
        continue;
      }
      if ((!canSelectDownloadBook(row) && !isSharedDownloadActionAllowed(action, target.capabilities)) ||
        !isTargetAdmitted(target)) {
        failed += 1;
        lastFailure = '书籍状态或筛选条件已变化，已跳过未操作项';
        continue;
      }
      try {
        const scopedIndexes = target.chapters?.map(chapter => chapter.index);
        const available = selected ?? (action === 'download' && row.ready ? row.chapters.filter(chapter =>
          chapter.navigable && (scopedIndexes === undefined || scopedIndexes.includes(chapter.index))) : undefined);
        const mangaDelete = action === 'delete' && row.kind === 'manga';
        const expected = action === 'delete' && row.confirmed && row.ready
          ? (available ?? row.chapters.filter(chapter => chapter.navigable))
          : available;
        await coordinator.operate(action, {
          book: row.book,
          chapterIndexes: available?.map(chapter => chapter.index),
          expectedCatalogVersion: target.catalogVersion,
          expectedAddedAt: target.addedAt,
          admitBeforeDispatch: (): boolean => isTargetAdmitted(target),
          expectedChapters: expected?.map((chapter: DownloadChapter): SharedDownloadExpectedChapter => ({
            chapterIndex: chapter.index,
            chapterId: chapter.chapterId,
            manifestVersion: mangaDelete ? chapter.manifestVersion ?? null : undefined,
          })),
        });
        if (!current()) return;
        accepted += 1;
        if (action !== 'download') await this.refreshBook(identity, row.book);
      } catch (error) {
        failed += 1;
        lastFailure = readingOfflineFailureHint(error as Error) || '下载操作暂时无法完成';
      }
    }
    if (!current()) return;
    if (failed > 0) feedback(accepted === 0 ? lastFailure : `已处理 ${accepted} 本，${failed} 本需要重试`);
  }

  async releaseRetention(
    identity: string,
    rows: DownloadBookView[],
    selected: DownloadChapter[] | undefined,
    feedback: (message: string) => void,
    options?: SharedDownloadOperateOptions,
  ): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    const current = this.openingCurrent(opening, identity);
    if (!current()) return;
    const coordinator = opening.owner.downloads.getDownloadCoordinator();
    const initiatedDetailKey = this.view.detailKey;
    const fallbackTargets = freezeDownloadDispatchTargets(rows, this.paint.jobs, selected);
    const explicitTargetMap = new Map<string, FrozenDownloadDispatchTarget>(
      (options?.targets ?? []).map((target: FrozenDownloadDispatchTarget): [string, FrozenDownloadDispatchTarget] => [target.bookKey, target]),
    );
    const isTargetAdmitted = (target: FrozenDownloadDispatchTarget): boolean => {
      if (!current()) return false;
      if (options?.recheckRetention !== undefined) return options.recheckRetention(target);
      if (options?.checkLiveView !== true && options?.targets === undefined) return true;
      if (this.view.detailKey !== initiatedDetailKey) return false;
      const liveFilter = initiatedDetailKey.length === 0 ? this.view : undefined;
      return recheckLiveRetentionReleaseTarget(target, this.paint.rows, this.paint.jobs, liveFilter) !== undefined;
    };
    let released = 0;
    let failed = 0;
    let lastFailure = '';
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const target = explicitTargetMap.get(row.key) ?? fallbackTargets[index];
      if (!current()) return;
      if (!row.confirmed || row.kind !== 'manga' || !canSelectDownloadBook(row) || !isTargetAdmitted(target)) {
        failed += 1;
        lastFailure = '书籍状态已变化，已跳过未操作项';
        continue;
      }
      try {
        const expected = selected ?? row.chapters.filter(chapter => chapter.navigable);
        await coordinator.releaseRetention({
          book: row.book,
          chapterIndexes: selected?.map(chapter => chapter.index),
          expectedCatalogVersion: target.catalogVersion,
          expectedAddedAt: target.addedAt,
          admitBeforeDispatch: (): boolean => isTargetAdmitted(target),
          expectedChapters: expected.map((chapter: DownloadChapter): SharedDownloadExpectedChapter => ({
            chapterIndex: chapter.index,
            chapterId: chapter.chapterId,
            manifestVersion: chapter.manifestVersion ?? null,
          })),
        });
        if (!current()) return;
        released += 1;
        await this.refreshBook(identity, row.book);
      } catch (error) {
        failed += 1;
        lastFailure = readingOfflineFailureHint(error as Error) || '解除长期保留失败';
      }
    }
    if (!current()) return;
    if (failed > 0) feedback(released === 0 ? lastFailure : `已解除 ${released} 本，${failed} 本需要重试`);
    else if (released > 0) feedback('已解除长期保留，现有阅读缓存仍可使用');
  }

  async reconcile(identity: string, generation: number): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity) || generation !== this.recovery.generation || !this.recovery.canRetry) return;
    const current = this.openingCurrent(opening, identity);
    if (!current()) return;
    const message = this.recovery.message;
    this.updateRecovery(message, true, false);
    try { await opening.owner.downloads.getDownloadCoordinator().reconcileReceipts(); }
    catch (_) { if (current()) this.updateRecovery(message, true); }
    if (current()) {
      this.updateRecovery(opening.owner.downloads.getDownloadCoordinator().snapshot().error, true);
      await this.reload(identity);
    }
  }

  private buildRecoveryView(message: string, canRetry: boolean, generation: number): ReaderRecoveryView {
    const visible = message.length > 0;
    return { message, visible, canRetry: visible && canRetry, generation };
  }

  private updateRecovery(message: string, force: boolean = false, canRetry: boolean = true): void {
    if (!force && this.recovery.message === message) return;
    this.recovery = this.buildRecoveryView(message, canRetry, ++this.recoveryRevision);
  }

  private updateRefreshRecovery(message: string, canRetry: boolean = true): void {
    if (message.length === 0 && !this.refreshRecovery.visible) return;
    this.refreshRecovery = this.buildRecoveryView(message, canRetry, ++this.refreshRecoveryRevision);
  }

  async retryRefresh(identity: string, generation: number): Promise<void> {
    if (this.opening === undefined || !this.isCurrent(identity) ||
      generation !== this.refreshRecovery.generation || !this.refreshRecovery.canRetry ||
      this.refreshRecoveryBusy) return;
    this.refreshRecoveryBusy = true;
    await this.reload(identity, undefined, true);
  }

  async retryDetailRefresh(identity: string, bookKey: string, generation: number): Promise<void> {
    if (this.opening === undefined || !this.isCurrent(identity)) return;
    const entry = this.detailRecoveries.get(bookKey);
    if (entry === undefined || entry.busy || !entry.view.canRetry || entry.view.generation !== generation) return;
    const row = this.paint.rows.find((item: DownloadBookView): boolean => item.key === bookKey);
    if (row === undefined) return;
    await this.refreshBook(identity, row.book, true);
  }

  async refreshStorage(identity: string, throwOnError: boolean = false): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    const current = this.openingCurrent(opening, identity);
    if (!current()) return;
    const storage = opening.owner.downloads.getDownloadStorageGateway();
    try {
      const summary = await storage.summary();
      const policy = await storage.readPolicy();
      if (current()) this.setStorage(summary, policy, this.paint.storageBusy, '');
    } catch (error) {
      if (current()) {
        const message = readingOfflineFailureHint(error as Error) || '存储状态刷新失败';
        this.setStorage(this.paint.storage, this.paint.policy, this.paint.storageBusy, message);
      }
      if (throwOnError) {
        throw error instanceof Error ? error : new Error(readingOfflineFailureHint(error as Error) || '存储状态刷新失败');
      }
    }
  }

  async storageAction(identity: string, requested: DownloadPolicy | undefined, feedback: (message: string) => void): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity) || this.paint.storageBusy) return;
    const current = this.openingCurrent(opening, identity);
    if (!current()) return;
    this.setStorage(this.paint.storage, this.paint.policy, true, '');
    let mutated = false;
    let mutationMessage: string | undefined;
    try {
      if (requested === undefined) {
        const receipt = await opening.owner.downloads.getDownloadStorageGateway().cleanup();
        mutated = true;
        mutationMessage = receipt.cleanupError === undefined ? '已清理可重建缓存' : '部分缓存暂时无法清理';
      } else {
        const result = await opening.owner.downloads.getDownloadStorageGateway().configurePolicy(requested);
        mutated = true;
        if (current() && typeof result.capacityBytes === 'number' && typeof result.expiryDays === 'number') {
          this.setStorage(this.paint.storage, { capacityBytes: result.capacityBytes, expiryDays: result.expiryDays }, true, '');
        }
        mutationMessage = result.maintenanceMessage ?? (result.readbackError !== undefined ? '设置已保存，存储信息暂未刷新' : undefined);
      }
    } catch (_) {
      if (current()) feedback('暂时无法更新存储，请稍后重试');
    }
    if (mutated && current()) {
      try {
        await this.refreshStorage(identity, true);
        if (current() && mutationMessage !== undefined) feedback(mutationMessage);
      } catch (_) {
        if (current()) {
          feedback(mutationMessage !== undefined
            ? `${mutationMessage}；存储状态刷新失败`
            : '存储设置已更新，但存储状态刷新失败');
        }
      }
    }
    if (current()) this.setStorage(this.paint.storage, this.paint.policy, false, this.paint.storageError);
  }

  private setStorage(storage: DownloadStorageSummary, policy: DownloadPolicy | undefined, busy: boolean,
    storageError: string | undefined = this.paint.storageError): void {
    this.paint = { rows: this.paint.rows, jobs: this.paint.jobs, loading: this.paint.loading,
      error: this.paint.error, storage, policy, storageBusy: busy, storageError, hydratingKeys: this.paint.hydratingKeys };
  }

  async read(identity: string, book: DownloadBookView, chapter: DownloadChapter, control: SharedDownloadReadingControl,
    present: (entry: DownloadReadingEntry) => void, feedback: (message: string) => void): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity) || !book.confirmed || !chapter.readable() || !chapter.navigable ||
      (book.kind !== 'text' && book.kind !== 'manga')) return;
    const revision = ++this.readRevision;
    const active = this.openingCurrent(opening, identity);
    const current = (): boolean => active() && revision === this.readRevision &&
      this.paint.rows.some(live => live.key === book.key && live.confirmed && live.kind === book.kind &&
        live.book.addedAt === book.book.addedAt && live.chapters.some(row => row.index === chapter.index &&
          row.chapterId === chapter.chapterId && row.readable()));
    try {
      if (!current()) return;
      if (book.book.sourceId !== 'local') await this.refreshBook(identity, book.book, true);
      if (!current()) return;
      const owner = this.paint.rows.find(row => row.key === book.key)?.book;
      if (owner === undefined) return;
      const rawSource = (owner.sourceName ?? '').trim();
      const sourceLabel = readableBookshelfSourceName(owner.sourceId, rawSource) ? rawSource : '';
      const admitted: ShelfBook = { sourceId: owner.sourceId, bookId: owner.bookId, title: owner.title, author: owner.author,
        sourceName: owner.sourceName, coverUrl: owner.coverUrl, kind: owner.kind, addedAt: owner.addedAt,
        lastReadAt: owner.lastReadAt, readingPosition: owner.readingPosition, currentChapterIndex: owner.currentChapterIndex,
        contentKind: book.kind };
      const entry: DownloadReadingEntry = { shelfBook: admitted, chapterIndex: chapter.index, sourceLabel };
      if (owner.sourceId !== 'local') {
        const seed: RemoteReadingBookSeed = { sourceId: owner.sourceId, bookId: owner.bookId, detailUrl: owner.bookId,
          title: owner.title, author: owner.author, coverUrl: owner.coverUrl, contentKind: book.kind };
        const session = await readingDownloadServicesOf(opening.owner).openCachedCatalogSession(
          opening.owner, seed, current, false, book.kind === 'manga');
        if (!current()) return;
        if (!session.entries.some(row => row.index === chapter.index && row.url === chapter.chapterId && row.navigable !== false))
          throw new Error('目录已变化，请刷新后再试');
        entry.seed = seed;
        entry.session = session;
        if (book.kind === 'manga') entry.mangaOfflineChapterId = chapter.chapterId;
      }
      if (!current()) return;
      this.readingFocus = { bookKey: book.key, chapterIndex: chapter.index, chapterId: chapter.chapterId, control };
      present(entry);
    } catch (error) {
      if (current()) feedback(readingOfflineFailureHint(error as Error) || '本地目录尚未完整，请重新校验下载');
    }
  }
}
