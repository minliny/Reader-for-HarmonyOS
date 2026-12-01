import type { BookAcquisitionChange } from '../../reading/application/BookAcquisitionCoordinator';
import { BookshelfFlowGateway } from '../../bookshelf/application/BookshelfFlowGateway';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { ReaderCoreGateway } from '../../../app/ReaderCoreGateway';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { SharedDownloadGateway } from './SharedDownloadGateway';
import { createDownloadBookView, projectDownloadBookAvailability, sameDownloadBookView,
  type DownloadBookView, type DownloadStorageSummary, type DownloadStoragePolicyView, type SharedDownloadActionTarget } from '../presentation/SharedDownloadProjection';
import { SharedDownloadAdmissionError, SharedDownloadProjectionRefreshError, type SharedDownloadCoordinatorSnapshot } from './SharedDownloadCoordinator';

export type SharedDownloadBookAction = 'download' | 'pause' | 'cancel' | 'deleteLocal';

/** Counts exact book outcomes without claiming an interrupted write was undone. */
export interface SharedDownloadBatchReceipt {
  requested: number;
  confirmed: number;
  unavailable: number;
  stop?: 'scopeChanged' | 'operationRejected' | 'operationUnconfirmed' | 'readbackFailed';
  error?: Error;
}

export interface SharedDownloadSnapshot {
  books: DownloadBookView[];
  loading: boolean;
  error: string;
  storageSummary: DownloadStorageSummary;
  storagePolicy?: DownloadStoragePolicyView;
}

export function withoutDownloadStorageSummary(snapshot: SharedDownloadSnapshot): SharedDownloadSnapshot {
  return { ...snapshot, storageSummary: {} };
}

type IndexedDownloadBook = {
  statusRevision: string;
  view: DownloadBookView;
};

// The download page is mounted again when returning from settings. Keep the
// last Core-certified per-book summary for the lifetime of the runtime, while
// binding every reuse to the independent download clock and catalog revision.
// This avoids thousands of repeated cache.book.status calls on a large shelf
// without treating a download/clear/source mutation as a fresh fact.
const DOWNLOAD_STATUS_INDEX = new WeakMap<object, Map<string, IndexedDownloadBook>>();

const INITIAL_BATCH_SIZE = 12;
const TAIL_FLUSH_SIZE = 8;
const INITIAL_SUMMARY_WAIT_MS = 250;

/** Incremental page projection over bookshelf/cache authorities. Mutations
 * delegate to the durable Runtime coordinator and storage owner. */
export class SharedDownloadHost {
  private generation: number = 0;
  private storagePolicyReadRevision: number = 0;
  private storagePolicyRead: Promise<boolean> | undefined;
  private storageSummaryRevision: number = 0;
  private storageSummaryMeasured: boolean = false;
  private snapshot: SharedDownloadSnapshot = { books: [], loading: false, error: '', storageSummary: {} };
  private readonly gateway: SharedDownloadGateway;
  private readonly shelfGateway: ReaderCoreGateway;
  private readonly refreshes: Map<string, Promise<void>> = new Map();
  private readonly owner: ReaderRuntimeOwner;
  private readonly publish: (snapshot: SharedDownloadSnapshot) => void;
  private unsubscribeDownloadStatus: (() => void) | undefined;
  private unsubscribeDownloadIntents: (() => void) | undefined;
  private progressTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingBookKeys: Set<string> = new Set();
  private progressInFlight: boolean = false;
  private progressCurrent: (() => boolean) | undefined;
  private readonly rowPositions: Map<string, number> = new Map();
  private readonly intentSignatures: Map<string, string> = new Map();
  private readonly statusIndex: Map<string, IndexedDownloadBook> | undefined;

  constructor(owner: ReaderRuntimeOwner, publish: (snapshot: SharedDownloadSnapshot) => void) {
    this.owner = owner;
    this.publish = publish;
    this.gateway = new SharedDownloadGateway(owner);
    this.shelfGateway = new ReaderCoreGateway(owner);
    this.statusIndex = DOWNLOAD_STATUS_INDEX.get(owner) ?? new Map<string, IndexedDownloadBook>();
    DOWNLOAD_STATUS_INDEX.set(owner, this.statusIndex);
  }

  retire(): void {
    this.generation += 1; this.refreshes.clear(); this.stopProgress();
    this.storagePolicyReadRevision += 1;
    this.storagePolicyRead = undefined;
  }

  private stopProgress(): void {
    this.progressCurrent = undefined;
    this.unsubscribeDownloadStatus?.(); this.unsubscribeDownloadStatus = undefined;
    this.unsubscribeDownloadIntents?.(); this.unsubscribeDownloadIntents = undefined;
    this.intentSignatures.clear();
    if (this.progressTimer !== undefined) clearTimeout(this.progressTimer);
    this.progressTimer = undefined; this.pendingBookKeys.clear();
  }

  /** Return from the reader to the same runtime's loaded page. Rebind the
   * presentation and reconcile changed download clocks without a shelf walk. */
  resume(snapshot: SharedDownloadSnapshot, current: () => boolean): void {
    const generation = ++this.generation;
    this.refreshes.clear(); this.stopProgress();
    this.storageSummaryMeasured = snapshot.storageSummary.totalBytes !== undefined;
    const active = (): boolean => generation === this.generation && current();
    if (!active()) return;
    this.rowPositions.clear();
    snapshot.books.forEach((book: DownloadBookView, index: number): void => { this.rowPositions.set(book.key, index); });
    this.snapshot = { ...snapshot, loading: false, storagePolicy: undefined };
    this.publish(this.snapshot);
    void this.refreshStoragePolicy(current, true);
    this.bindProgress(active);
    this.bindAcceptedIntents(active);
    for (const book of this.snapshot.books) {
      if (this.reuseIndexedRow(book, this.currentStatusRevision(book)) === undefined)
        this.pendingBookKeys.add(book.key);
    }
    this.scheduleProgress(active);
  }

  updateShelfBook(book: ShelfBook, current: () => boolean): void {
    if (!current()) return;
    const index = this.rowPositions.get(JSON.stringify([book.sourceId, book.bookId]));
    if (index === undefined) return;
    const books = this.snapshot.books.slice();
    books[index] = this.withShelfMetadata(books[index], book);
    this.update({ ...this.snapshot, books }, current);
  }

  async refreshReadingMetadata(sourceId: string, bookId: string, current: () => boolean): Promise<void> {
    const generation = this.generation;
    const active = (): boolean => generation === this.generation && current();
    if (!active()) return;
    const book = await this.shelfGateway.loadShelfBook(sourceId, bookId, active);
    if (active() && book !== undefined) this.updateShelfBook(book, active);
  }

  private withShelfMetadata(view: DownloadBookView, book: ShelfBook): DownloadBookView {
    const fresh = createDownloadBookView(book);
    const contentKind = book.contentKind === undefined && view.shelfBook.contentKind === undefined ?
      view.contentKind : fresh.contentKind;
    return { ...view, key: fresh.key, shelfBook: book, sourceId: fresh.sourceId,
      bookId: fresh.bookId, coverUrl: fresh.coverUrl, title: fresh.title, author: fresh.author,
      sourceLabel: fresh.sourceLabel, contentKind, recentRead: fresh.recentRead };
  }

  async reload(current: () => boolean): Promise<void> {
    const generation = ++this.generation;
    this.refreshes.clear(); this.stopProgress();
    this.storageSummaryMeasured = false;
    const active = (): boolean => generation === this.generation && current();
    if (!active()) return;
    this.update({ ...this.snapshot, loading: true, error: '' }, active);
    if (this.snapshot.storagePolicy === undefined) void this.refreshStoragePolicy(current);
    try {
      const shelf = await new BookshelfFlowGateway(this.owner,
        { readingState: 'all', sourceKind: 'all', contentKind: 'all' }, true).loadAll(active);
      if (!active() || shelf === undefined) return;
      // Publish all shelf rows first. A cache/manifest failure cannot drop a
      // book or replace an unknown state with a fictitious download failure.
      const shelfKeys = new Set(shelf.books.map((book: ShelfBook): string => JSON.stringify([book.sourceId, book.bookId])));
      for (const key of this.statusIndex?.keys() ?? []) {
        if (!shelfKeys.has(key)) this.statusIndex?.delete(key);
      }
      const allBooks = new Map(shelf.books.map((book: ShelfBook) => [JSON.stringify([book.sourceId, book.bookId]), book]));
      for (const book of this.owner.getDownloadCoordinator?.().books() ?? [])
        if (!allBooks.has(JSON.stringify([book.sourceId, book.bookId]))) allBooks.set(JSON.stringify([book.sourceId, book.bookId]), book);
      const rows = Array.from(allBooks.values()).map((book: ShelfBook): DownloadBookView => {
        const fresh = createDownloadBookView(book);
        return this.reuseIndexedRow(fresh, this.currentStatusRevision(fresh)) ?? fresh;
      });
      if (rows.length === 0) {
        this.update({ ...this.snapshot, books: [], loading: false, error: '' }, active);
        this.bindProgress(active);
        this.bindAcceptedIntents(active);
        void this.refreshStorageSummary(active);
        return;
      }
      const working: DownloadBookView[] = rows.slice();
      const summaryWork = this.refreshStorageSummary(active);
      if (working.every((row: DownloadBookView): boolean => row.projectionStatus !== 'unloaded')) {
        this.publishWorkingBooks(working, false, active);
        this.bindProgress(active);
        this.bindAcceptedIntents(active);
        this.scheduleProgress(active);
        return;
      }
      const hydrateRange = async (start: number, end: number, flushEvery: number): Promise<void> => {
        let next = start;
        let completedSinceFlush = 0;
        const hydrate = async (): Promise<void> => {
          while (active() && next < end) {
            const index = next++;
            const row = working[index];
            if (row.projectionStatus !== 'unloaded') continue;
            const loaded = await this.loadRow(row, active, false, this.currentStatusRevision(row));
            if (!active()) return;
            working[index] = this.withMeasuredStorageBytes(this.withShelfMetadata(loaded, row.shelfBook));
            completedSinceFlush += 1;
            if (flushEvery > 0 && completedSinceFlush >= flushEvery) {
              completedSinceFlush = 0;
              this.publishWorkingBooks(working, true, active);
            }
          }
        };
        const workers: Promise<void>[] = [];
        for (let i = 0; i < 4; i += 1) workers.push(hydrate());
        await Promise.all(workers);
      };
      const initialEnd = Math.min(working.length, INITIAL_BATCH_SIZE);
      await hydrateRange(0, initialEnd, 0);
      if (!active()) return;
      if (initialEnd >= working.length) {
        let summaryTimer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          summaryWork,
          new Promise<void>((resolve): void => { summaryTimer = setTimeout(resolve, INITIAL_SUMMARY_WAIT_MS); }),
        ]);
        if (summaryTimer !== undefined) clearTimeout(summaryTimer);
        if (!active()) return;
        this.publishWorkingBooks(working, false, active);
        this.bindProgress(active);
        this.bindAcceptedIntents(active);
        this.scheduleProgress(active);
        return;
      }
      // Publish the first viewport batch atomically so visible cards render
      // together without per-row pop-in while tail rows continue hydrating.
      this.publishWorkingBooks(working, true, active);
      this.bindProgress(active);
      this.bindAcceptedIntents(active);
      await hydrateRange(initialEnd, working.length, TAIL_FLUSH_SIZE);
      if (!active()) return;
      this.publishWorkingBooks(working, false, active);
      this.scheduleProgress(active);
    } catch (_) {
      if (active()) this.update({ ...this.snapshot, loading: false,
        error: '书架下载信息暂时无法读取，请重试' }, active);
    }
  }

  refreshStoragePolicy(current: () => boolean, replaceRead: boolean = false): Promise<boolean> {
    if (!current()) return Promise.resolve(false);
    if (!replaceRead && this.storagePolicyRead !== undefined) return this.storagePolicyRead;
    const revision = ++this.storagePolicyReadRevision;
    const active = (): boolean => revision === this.storagePolicyReadRevision && current();
    this.storagePolicyRead = this.readStoragePolicy(active).finally((): void => {
      if (revision === this.storagePolicyReadRevision) this.storagePolicyRead = undefined;
    });
    return this.storagePolicyRead;
  }

  private async readStoragePolicy(current: () => boolean): Promise<boolean> {
    let measured: DownloadStoragePolicyView | undefined;
    try { measured = await this.owner.getDownloadStorageGateway?.().readPolicy(); } catch (_) { /* An unreadable policy leaves measured undefined, which is projected and returned as false below. */ }
    if (!current()) return false;
    const policy = measured !== undefined && Number.isSafeInteger(measured.capacityBytes) && measured.capacityBytes >= 0 &&
      Number.isSafeInteger(measured.expiryDays) && measured.expiryDays > 0 ? measured : undefined;
    this.updateStoragePolicy(policy, current);
    return policy !== undefined;
  }

  acceptStoragePolicy(capacityBytes: number, expiryDays: number, current: () => boolean): void {
    if (!current()) return;
    this.storagePolicyReadRevision += 1;
    this.storagePolicyRead = undefined;
    this.updateStoragePolicy({ capacityBytes, expiryDays }, current);
  }

  private updateStoragePolicy(policy: DownloadStoragePolicyView | undefined, current: () => boolean): void {
    const previous = this.snapshot.storagePolicy;
    if (previous?.capacityBytes !== policy?.capacityBytes || previous?.expiryDays !== policy?.expiryDays)
      this.update({ ...this.snapshot, storagePolicy: policy }, current);
  }

  invalidateStorageSummary(current: () => boolean): void {
    if (!current()) return;
    this.storageSummaryRevision += 1;
    this.storageSummaryMeasured = false;
    this.update(withoutDownloadStorageSummary(this.snapshot), current);
  }

  private withMeasuredStorageBytes(book: DownloadBookView): DownloadBookView {
    if (!this.storageSummaryMeasured || book.projectionStatus !== 'ready') return book;
    const storage = this.owner.getDownloadStorageGateway?.();
    if (storage === undefined) return book;
    const images = storage.bookImageBytes(book.sourceId, book.bookId);
    // A previous summary may already have put body and image bytes in
    // book.bytes. Rebuild from the raw Core chapter facts each time.
    const bodyBytes = book.contentKind === 'novel' ? book.chapters.reduce((total, chapter) =>
      chapter.navigable ? total + (chapter.cachedBytes ?? 0) : total, 0) : undefined;
    const bytes = images === undefined ? undefined : book.contentKind === 'manga' ? images :
      bodyBytes === undefined ? undefined : bodyBytes + images;
    return bytes === book.bytes ? book : { ...book, bytes };
  }

  private publishWorkingBooks(working: DownloadBookView[], loading: boolean, current: () => boolean): void {
    const books = working.map((book: DownloadBookView): DownloadBookView => this.withMeasuredStorageBytes(book));
    this.update({ ...this.snapshot, books, loading, error: '' }, current);
  }

  async refreshStorageSummary(current: () => boolean): Promise<void> {
    const generation = this.generation;
    const revision = ++this.storageSummaryRevision;
    const active = (): boolean => generation === this.generation && revision === this.storageSummaryRevision && current();
    try {
      const measured = await this.owner.mangaStorageSummary();
      if (active()) {
        this.storageSummaryMeasured = true;
        const books = this.snapshot.books.map(book => this.withMeasuredStorageBytes(book));
        this.update({ ...this.snapshot, books, storageSummary: measured }, active);
      }
    } catch (_) {
      // Storage summary is advisory; leave the rows usable and preserve the
      // last known summary for an explicit retry.
    }
  }

  async refreshBook(book: DownloadBookView, current: () => boolean): Promise<void> {
    // Avoid a second whole-book probe while the bounded refresh is active.
    if (this.snapshot.loading || !current()) return;
    const existing = this.refreshes.get(book.key);
    if (existing !== undefined) { await existing; return; }
    const generation = this.generation;
    const active = (): boolean => generation === this.generation && current();
    if (!this.snapshot.books.some((row: DownloadBookView): boolean => row.key === book.key)) return;
    const work = (async (): Promise<void> => {
      const loaded = await this.loadRow(book, active, true, this.currentStatusRevision(book));
      if (active()) this.replace(loaded, active);
    })();
    this.refreshes.set(book.key, work);
    try { await work; }
    finally { if (this.refreshes.get(book.key) === work) this.refreshes.delete(book.key); }
  }

  async runAction(action: SharedDownloadBookAction, targets: SharedDownloadActionTarget[],
    current: () => boolean): Promise<SharedDownloadBatchReceipt> {
    const receipt: SharedDownloadBatchReceipt = { requested: targets.length, confirmed: 0, unavailable: 0 };
    if (!current() || targets.length === 0) return receipt;
    // An intent whose original book disappeared before dispatch must not
    // operate on the surviving subset. Later row refreshes are checked per book.
    const bookKeys = new Set(this.snapshot.books.map(book => book.key));
    receipt.unavailable = targets.filter(target => !bookKeys.has(JSON.stringify([target.sourceId, target.bookId]))).length;
    if (receipt.unavailable > 0) return receipt;
    const coordinator = this.owner.getDownloadCoordinator();
    for (const target of targets) {
      if (!current()) break;
      const book = this.snapshot.books.find(row => row.sourceId === target.sourceId && row.bookId === target.bookId);
      if (book === undefined || book.projectionStatus !== 'ready') {
        receipt.unavailable += 1;
        if (target.expectedChapters !== undefined) {
          receipt.stop = 'scopeChanged';
          break;
        }
        continue;
      }
      const selected = target.chapterIndices === undefined ? undefined : book.chapters.filter(chapter => chapter.navigable &&
        target.chapterIndices!.includes(chapter.index));
      const expected = target.expectedChapters;
      if ((selected !== undefined && selected.length !== new Set(target.chapterIndices).size) ||
        (expected !== undefined && (selected === undefined || selected.length !== expected.length ||
        expected.some(proof => !selected.some(chapter => chapter.index === proof.chapterIndex &&
          chapter.chapterId === proof.chapterId))))) {
        receipt.unavailable += 1;
        receipt.stop = 'scopeChanged';
        break;
      }
      // Flushed Runtime intent ACK is the end of this UI operation. The page
      // generation never owns the accepted Core/Host materialization loop.
      try {
        const acceptance = await coordinator.operate(action === 'deleteLocal' ? 'delete' : action, { book: book.shelfBook,
          chapterIndexes: selected?.map(chapter => chapter.index),
          expectedChapters: expected ?? selected?.map(chapter => ({ chapterIndex: chapter.index, chapterId: chapter.chapterId })) });
        if (action === 'download' && acceptance?.accepted !== true) {
          receipt.stop = 'operationUnconfirmed';
          break;
        }
        receipt.confirmed += 1;
      } catch (error) {
        receipt.error = error as Error;
        if (error instanceof SharedDownloadProjectionRefreshError) {
          receipt.confirmed += 1;
          receipt.stop = 'readbackFailed';
        } else if (error instanceof SharedDownloadAdmissionError) {
          receipt.stop = 'operationRejected';
        } else {
          receipt.stop = 'operationUnconfirmed';
        }
        break;
      }
    }
    return receipt;
  }

  private bindAcceptedIntents(current: () => boolean): void {
    const coordinator = this.owner.getDownloadCoordinator?.();
    if (coordinator === undefined) return;
    void coordinator.restore().catch((): void => {});
    let initialized = false;
    this.unsubscribeDownloadIntents = coordinator.subscribe((state: SharedDownloadCoordinatorSnapshot): void => {
      if (!current()) return;
      const missing = state.books.filter(book => !this.rowPositions.has(JSON.stringify([book.sourceId, book.bookId])));
      if (missing.length > 0) this.update({ ...this.snapshot,
        books: [...this.snapshot.books, ...missing.map(book => createDownloadBookView(book))] }, current);
      const missingKeys = new Set(missing.map(book => JSON.stringify([book.sourceId, book.bookId])));
      const present = new Set<string>();
      for (const job of state.jobs) {
        present.add(job.key);
        const signature = JSON.stringify([job.revision, job.status, job.updatedAt,
          job.requestedIndexes.length, job.pausedIndexes.length, job.retainedIndexes.length]);
        if ((initialized && this.intentSignatures.get(job.key) !== signature) || missingKeys.has(job.key))
          this.pendingBookKeys.add(job.key);
        this.intentSignatures.set(job.key, signature);
      }
      for (const key of this.intentSignatures.keys()) if (!present.has(key)) this.intentSignatures.delete(key);
      initialized = true;
      this.scheduleProgress(current);
    });
  }

  private async loadRow(book: DownloadBookView, current: () => boolean, force: boolean,
    statusRevision: string | undefined): Promise<DownloadBookView> {
    if (!force) {
      const indexed = this.reuseIndexedRow(book, statusRevision);
      if (indexed !== undefined) return this.withMeasuredStorageBytes(this.withAcceptedIntent(indexed));
    }
    try {
      const loaded = await this.gateway.load(book, current);
      this.indexLoadedRow(loaded, statusRevision);
      return this.withMeasuredStorageBytes(this.withAcceptedIntent(loaded));
    }
    catch (_) {
      const unavailable = createDownloadBookView(book.shelfBook);
      unavailable.projectionStatus = 'unavailable';
      unavailable.projectionError = '下载信息暂时无法读取，请重试';
      return unavailable;
    }
  }

  private withAcceptedIntent(view: DownloadBookView): DownloadBookView {
    if (view.sourceId === 'local') return view;
    const job = this.owner.getDownloadCoordinator?.().job(view.sourceId, view.bookId);
    if (job === undefined || view.projectionStatus !== 'ready') return view;
    const requested = new Set(job.requestedIndexes), paused = new Set(job.pausedIndexes);
    const running = job.status === 'queued' || job.status === 'downloading';
    const chapters = view.chapters.map(chapter => chapter.localComplete || !requested.has(chapter.index) ? chapter :
      paused.has(chapter.index) ? { ...chapter, queueState: 'paused' as const, stateLabel: '已暂停' } :
        job.status === 'failed' && chapter.queueState === 'missing' ?
          { ...chapter, queueState: 'failed' as const, stateLabel: '下载失败' } :
          running && chapter.queueState === 'missing' ? { ...chapter, queueState: 'queued' as const, stateLabel: '等待下载' } : chapter);
    const projected = projectDownloadBookAvailability(view, chapters, view.totalChapters, view.bytes);
    // A failed accepted range can later be completed through the reader's
    // existing download path. Preserve that historical Runtime failure, but
    // do not let it mask newly proven local completeness in this read model.
    const complete = new Set(chapters.filter(chapter => chapter.navigable && chapter.localComplete)
      .map(chapter => chapter.index));
    const requestedComplete = requested.size > 0 && Array.from(requested).every(index => complete.has(index));
    const failed = job.status === 'failed' && !requestedComplete;
    return { ...projected, state: running || failed ? 'downloading' : projected.state,
      stateLabel: running ? '下载中' : failed ? '下载失败' : projected.stateLabel,
      statusAction: running || projected.statusAction === 'pause' ? 'pause' : failed ? 'retry' : projected.statusAction,
      downloadError: failed ? (job.error || '下载任务已停止，请重试') : undefined };
  }

  isOperationSettled(sourceId: string, bookId: string): boolean {
    const pending = this.owner.getDownloadCoordinator?.().hasPendingOperation?.(sourceId, bookId);
    return pending !== true;
  }

  private currentStatusRevision(book: DownloadBookView): string | undefined {
    try {
      const coordinator = this.owner.bookAcquisitions?.();
      const downloadRevision = coordinator?.downloadStatusRevision?.(book.sourceId, book.bookId);
      return typeof downloadRevision === 'number' && Number.isSafeInteger(downloadRevision) && downloadRevision >= 0 ?
        `${downloadRevision}:${this.owner.getDownloadCoordinator?.().projectionRevision(book.sourceId, book.bookId) ?? ''}` : undefined;
    } catch (_) {
      // Test/runtime adapters without the optional acquisition coordinator do
      // not get an index entry; their existing read behavior is unchanged.
      return undefined;
    }
  }

  private reuseIndexedRow(fresh: DownloadBookView, revision: string | undefined): DownloadBookView | undefined {
    if (revision === undefined || fresh.contentKind === undefined) return undefined;
    const indexed = this.statusIndex?.get(fresh.key);
    if (indexed === undefined || indexed.statusRevision !== revision ||
      indexed.view.shelfBook.contentKind !== fresh.shelfBook.contentKind) return undefined;
    const cached = indexed.view;
    if (this.requiresMangaHostRecheck(cached)) return undefined;
    if (JSON.stringify(cached.shelfBook) === JSON.stringify(fresh.shelfBook)) return cached;
    return this.withShelfMetadata(cached, fresh.shelfBook);
  }

  /** Core's download revision cannot certify a negative Host/entry check.
   * A transient manifest read failure is projected as incomplete too; let the
   * next ordinary page read revalidate those candidates without polling. */
  private requiresMangaHostRecheck(view: DownloadBookView): boolean {
    return view.contentKind === 'manga' && view.chapters.some(chapter => chapter.navigable &&
      chapter.mangaManifestVersion !== undefined &&
      (chapter.queueState === 'cached' || chapter.queueState === 'completed') && !chapter.localComplete);
  }

  private indexLoadedRow(view: DownloadBookView, revision: string | undefined): void {
    if (revision === undefined || view.projectionStatus !== 'ready' || view.contentKind === undefined ||
      this.currentStatusRevision(view) !== revision) return;
    if (this.requiresMangaHostRecheck(view)) {
      this.statusIndex?.delete(view.key);
      return;
    }
    this.statusIndex?.set(view.key, { statusRevision: revision, view });
  }

  private sameRow(left: DownloadBookView, right: DownloadBookView): boolean {
    return sameDownloadBookView(left, right);
  }

  private bindProgress(current: () => boolean): void {
    this.progressCurrent = current;
    this.unsubscribeDownloadStatus = this.owner.bookAcquisitions?.().subscribeDownloadStatus?.((change: BookAcquisitionChange): void => {
      if (!current()) return;
      if (change.reset) for (const book of this.snapshot.books) this.pendingBookKeys.add(book.key);
      for (const identity of change.identities) {
        const key = JSON.stringify([identity.sourceId, identity.bookId]);
        if (this.rowPositions.has(key)) this.pendingBookKeys.add(key);
      }
      this.scheduleProgress(current);
    });
  }

  /** Coalesce progress bursts, read only changed books and publish one patch.
   * Notification refreshes never rebuild unrelated shelf rows or catalog facts. */
  private scheduleProgress(current: () => boolean): void {
    if (!current() || this.progressTimer !== undefined || this.progressInFlight || this.pendingBookKeys.size === 0) return;
    this.progressTimer = setTimeout((): void => {
      this.progressTimer = undefined;
      if (!current()) return;
      if (this.snapshot.loading) { this.scheduleProgress(current); return; }
      this.progressInFlight = true;
      const keys = Array.from(this.pendingBookKeys); this.pendingBookKeys.clear();
      const changed: DownloadBookView[] = [];
      let next = 0;
      const hydrate = async (): Promise<void> => {
        while (current() && next < keys.length) {
          const index = this.rowPositions.get(keys[next++]);
          if (index === undefined) continue;
          const row = this.snapshot.books[index];
          const loaded = await this.loadRow(row, current, true, this.currentStatusRevision(row));
          if (current()) changed.push(loaded);
        }
      };
      void Promise.all([hydrate(), hydrate(), hydrate()]).then((): void => {
        if (!current()) return;
        let books: DownloadBookView[] | undefined;
        for (const row of changed) {
          const index = this.rowPositions.get(row.key);
          if (index === undefined) continue;
          const nextRow = this.withShelfMetadata(row, this.snapshot.books[index].shelfBook);
          if (this.sameRow(this.snapshot.books[index], nextRow)) continue;
          if (books === undefined) books = this.snapshot.books.slice();
          books[index] = nextRow;
        }
        if (books !== undefined) this.update({ ...this.snapshot, books }, current);
      }).finally((): void => {
        this.progressInFlight = false;
        // A same-Host reload may already own pending work. The retired read
        // still releases its lane, but only the currently bound generation
        // can schedule the successor projection.
        const continuation = this.progressCurrent;
        if (continuation !== undefined) this.scheduleProgress(continuation);
      });
    }, 100);
  }

  private replace(book: DownloadBookView, current: () => boolean): void {
    const index = this.rowPositions.get(book.key);
    if (index === undefined) return;
    const next = this.withShelfMetadata(book, this.snapshot.books[index].shelfBook);
    if (this.sameRow(this.snapshot.books[index], next)) return;
    // Clone only the outer list and replace the changed row. Unchanged book
    // objects retain identity so ArkUI can skip their full projection.
    const books = this.snapshot.books.slice(); books[index] = next;
    this.update({ ...this.snapshot, books }, current);
  }

  private update(snapshot: SharedDownloadSnapshot, current: () => boolean): void {
    if (!current()) return;
    if (snapshot.books !== this.snapshot.books) {
      this.rowPositions.clear();
      snapshot.books.forEach((book: DownloadBookView, index: number): void => { this.rowPositions.set(book.key, index); });
    }
    this.snapshot = snapshot;
    this.publish(snapshot);
  }
}
