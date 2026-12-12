import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { BookshelfFlowGateway } from '../../bookshelf/application/BookshelfFlowGateway';
import { ReadingSessionGateway } from '../../reading/application/ReadingSessionGateway';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import { readingOfflineFailureHint } from '../../reading/presentation/ReadingOfflineFailurePresentation';
import { DownloadCore, DownloadBookView, DownloadChapter, downloadKey } from '../application/DownloadCore';
import type { DownloadStorageSummary } from '../application/SharedDownloadStorageGateway';
import type { SharedDownloadAction, SharedDownloadCoordinatorSnapshot, SharedDownloadExpectedChapter, SharedDownloadJob } from '../application/SharedDownloadCoordinator';
import {
  SHARED_DOWNLOAD_SCROLL_TOP, type SharedDownloadOpeningIntent, type SharedDownloadViewState,
  type SharedDownloadReturnState, type SharedDownloadReadingFocus, type SharedDownloadReadingControl,
} from './SharedDownloadUiContract';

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
}
export interface DownloadPolicy { capacityBytes: number; expiryDays: number; }
export interface DownloadPaint {
  rows: DownloadBookView[];
  jobs: SharedDownloadJob[];
  loading: boolean;
  error: string;
  storage: DownloadStorageSummary;
  policy?: DownloadPolicy;
  storageBusy: boolean;
}

export function downloadInitialView(): SharedDownloadViewState {
  return { query: '', type: 'all', state: 'all', detailKey: '',
    listScroll: SHARED_DOWNLOAD_SCROLL_TOP, chapterScroll: SHARED_DOWNLOAD_SCROLL_TOP };
}

function copyDownloadView(view: SharedDownloadViewState): SharedDownloadViewState {
  return { query: view.query, type: view.type, state: view.state, detailKey: view.detailKey,
    listScroll: view.listScroll, chapterScroll: view.chapterScroll };
}

@Observed
export class SharedDownloadPresentation {
  identity: string = '';
  paint: DownloadPaint = { rows: [], jobs: [], loading: false, error: '', storage: {}, storageBusy: false };
  recovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  private recoveryRevision: number = 0;
  private view: SharedDownloadViewState = downloadInitialView();
  private opening?: DownloadOpening;
  private unbind?: () => void;
  private savedOwner?: ReaderRuntimeOwner;
  private savedRows: DownloadBookView[] = [];
  private membershipRevision: number = 0;
  private reloadRevision: number = 0;
  private readRevision: number = 0;
  private readingFocus?: SharedDownloadReadingFocus;
  private readonly bookRefreshInFlight: Map<string, boolean> = new Map();
  private readonly bookRefreshQueued: Map<string, ShelfBook> = new Map();

  isCurrent(identity: string): boolean { return identity.length > 0 && this.opening?.identity === identity && this.opening.current(); }

  open(owner: ReaderRuntimeOwner, identity: string, isRouteCurrent: () => boolean, intent: SharedDownloadOpeningIntent,
    readingBook: ShelfBook | undefined, _feedback: (message: string) => void): void {
    this.retire();
    const opening: DownloadOpening = { owner, identity, current: isRouteCurrent, core: new DownloadCore(owner) };
    this.opening = opening;
    if (intent.kind !== 'resume') {
      this.readingFocus = undefined;
      if (intent.detailKey !== this.view.detailKey) this.view.chapterScroll = SHARED_DOWNLOAD_SCROLL_TOP;
      this.view.detailKey = intent.detailKey;
    }
    const rows = intent.kind === 'resume' && this.savedOwner === owner ? this.savedRows : [];
    this.paint = { rows, jobs: owner.downloads.getDownloadCoordinator().jobs(), loading: rows.length === 0, error: '', storage: {}, storageBusy: false };
    this.identity = identity;
    this.updateRecovery(owner.downloads.getDownloadCoordinator().snapshot().error, true);
    this.unbind = owner.downloads.getDownloadCoordinator().subscribe((snapshot: SharedDownloadCoordinatorSnapshot): void => {
      if (!this.isCurrent(identity)) return;
      this.updateRecovery(snapshot.error);
      const previous = new Map(this.paint.jobs.map(job => [job.key, job]));
      const changes = new Map<string, ShelfBook>();
      for (const job of snapshot.jobs) {
        const old = previous.get(job.key);
        const newBook = old === undefined && !this.paint.rows.some(row => row.key === job.key);
        const mangaChanged = job.book.contentKind === 'manga' &&
          (old?.status !== job.status || old?.completedChapters !== job.completedChapters);
        if (newBook || mangaChanged) {
          changes.set(job.key, job.book);
        }
      }
      const changedBook = snapshot.changedBook;
      if (changedBook !== undefined) changes.set(downloadKey(changedBook.sourceId, changedBook.bookId), changedBook);
      this.paint = { rows: this.paint.rows, jobs: snapshot.jobs, loading: this.paint.loading,
        error: this.paint.error, storage: this.paint.storage, policy: this.paint.policy, storageBusy: this.paint.storageBusy };
      changes.forEach((book: ShelfBook, key: string): void => {
        void this.scheduleBookRefresh(identity, key, book);
      });
    });
    void this.reload(identity, readingBook);
    void this.refreshStorage(identity);
  }

  retire(): void {
    this.unbind?.();
    this.unbind = undefined;
    this.opening?.core.dispose();
    this.opening = undefined;
    this.identity = '';
    this.bookRefreshInFlight.clear();
    this.bookRefreshQueued.clear();
  }

  dispose(): void {
    this.retire();
    this.savedOwner = undefined;
    this.savedRows = [];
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
    this.savedRows = state.membershipRevision === this.membershipRevision ? state.rows : [];
    this.savedOwner = owner;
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

  async reload(identity: string, readingBook?: ShelfBook): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    const revision = ++this.reloadRevision;
    const current = (): boolean => this.isCurrent(identity) && this.reloadRevision === revision;
    this.setRows(this.paint.rows, true, '');
    try {
      const shelf = await new BookshelfFlowGateway(opening.owner,
        { readingState: 'all', sourceKind: 'all', contentKind: 'all' }, true).loadAll(current);
      if (!current() || shelf === undefined) return;
      const combined = new Map(shelf.books.map(book => [downloadKey(book.sourceId, book.bookId), book]));
      for (const book of opening.owner.downloads.getDownloadCoordinator().books()) {
        const key = downloadKey(book.sourceId, book.bookId);
        if (!combined.has(key)) combined.set(key, book);
      }
      const recovered = await opening.owner.downloads.getDownloadStorageGateway().completedBooks().catch(() => []);
      if (!current()) return;
      for (const identity of recovered) {
        const key = downloadKey(identity.sourceId, identity.bookId);
        if (!combined.has(key)) {
          const fallback: ShelfBook = { sourceId: identity.sourceId, bookId: identity.bookId,
            title: '未加入书架的下载', author: '', addedAt: 0 };
          combined.set(key, fallback);
        }
      }
      if (readingBook !== undefined) {
        const key = downloadKey(readingBook.sourceId, readingBook.bookId);
        if (!shelf.books.some(book => downloadKey(book.sourceId, book.bookId) === key)) combined.set(key, readingBook);
      }
      const existing = new Map(this.paint.rows.map(row => [row.key, row]));
      const rows = Array.from(combined.values()).map(book => existing.get(downloadKey(book.sourceId, book.bookId)) ?? new DownloadBookView(book));
      this.setRows(rows, true, '');
      for (let offset = 0; offset < rows.length && current(); offset += 4) {
        const batch = await Promise.all(rows.slice(offset, offset + 4).map(row => this.qualifiedRow(opening.core, row.book, current)));
        if (!current()) return;
        const next = this.paint.rows.slice();
        batch.forEach((row, index): void => { next[offset + index] = row; });
        this.setRows(next, true, '');
      }
      if (current()) this.setRows(this.paint.rows, false, '');
    } catch (error) {
      if (current()) this.setRows(this.paint.rows, false, readingOfflineFailureHint(error as Error) || '下载列表暂时无法读取');
    }
  }

  private async scheduleBookRefresh(identity: string, key: string, book: ShelfBook): Promise<void> {
    if (this.bookRefreshInFlight.get(key) === true) {
      this.bookRefreshQueued.set(key, book);
      return;
    }
    this.bookRefreshInFlight.set(key, true);
    try {
      await this.refreshBook(identity, book);
    } finally {
      this.bookRefreshInFlight.delete(key);
      const queued = this.bookRefreshQueued.get(key);
      this.bookRefreshQueued.delete(key);
      if (queued !== undefined && this.isCurrent(identity)) {
        void this.scheduleBookRefresh(identity, key, queued);
      }
    }
  }

  async refreshBook(identity: string, book: ShelfBook): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    const current = (): boolean => this.isCurrent(identity);
    const row = await this.qualifiedRow(opening.core, book, current);
    if (!current()) return;
    const previous = this.paint.rows.findIndex(prior => prior.key === row.key);
    const rows = this.paint.rows.slice();
    if (previous < 0) rows.push(row);
    else rows[previous] = row;
    this.setRows(rows, this.paint.loading, this.paint.error);
  }

  private async qualifiedRow(core: DownloadCore, book: ShelfBook, current: () => boolean): Promise<DownloadBookView> {
    try { return await core.rows(book, current); }
    catch (error) {
      const unavailable = new DownloadBookView(book);
      unavailable.error = readingOfflineFailureHint(error as Error) || '章节状态暂时无法读取';
      return unavailable;
    }
  }

  private setRows(rows: DownloadBookView[], loading: boolean, error: string): void {
    this.paint = { rows, loading, error, jobs: this.paint.jobs, storage: this.paint.storage,
      policy: this.paint.policy, storageBusy: this.paint.storageBusy };
    this.savedRows = rows;
    this.savedOwner = this.opening?.owner;
  }

  async operate(identity: string, action: SharedDownloadAction, rows: DownloadBookView[], selected: DownloadChapter[] | undefined,
    feedback: (message: string) => void): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    const coordinator = opening.owner.downloads.getDownloadCoordinator();
    let accepted = 0, failed = 0;
    let lastFailure = '';
    for (const row of rows) {
      if (!this.isCurrent(identity)) return;
      try {
        const available = selected ?? (action === 'download' && row.ready ? row.chapters.filter(chapter => chapter.navigable) : undefined);
        const mangaDelete = action === 'delete' && row.kind === 'manga';
        const expected = mangaDelete ? (available ?? row.chapters.filter(chapter => chapter.navigable)) : available;
        await coordinator.operate(action, { book: row.book, chapterIndexes: available?.map(chapter => chapter.index),
          expectedChapters: expected?.map((chapter: DownloadChapter): SharedDownloadExpectedChapter => ({
            chapterIndex: chapter.index, chapterId: chapter.chapterId,
            manifestVersion: mangaDelete ? chapter.manifestVersion ?? null : undefined,
          })) });
        accepted += 1;
        if (action !== 'download') await this.refreshBook(identity, row.book);
      } catch (error) {
        failed += 1;
        lastFailure = readingOfflineFailureHint(error as Error) || '下载操作暂时无法完成';
      }
    }
    if (!this.isCurrent(identity)) return;
    if (failed > 0) feedback(accepted === 0 ? lastFailure : `已处理 ${accepted} 本，${failed} 本需要重试`);
  }

  async reconcile(identity: string, generation: number): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity) || generation !== this.recovery.generation || !this.recovery.canRetry) return;
    const message = this.recovery.message;
    this.updateRecovery(message, true, false);
    try { await opening.owner.downloads.getDownloadCoordinator().reconcileReceipts(); }
    catch (_) { if (this.isCurrent(identity)) this.updateRecovery(message, true); }
    if (this.isCurrent(identity)) {
      this.updateRecovery(opening.owner.downloads.getDownloadCoordinator().snapshot().error, true);
      await this.reload(identity);
    }
  }

  private updateRecovery(message: string, force: boolean = false, canRetry: boolean = true): void {
    if (!force && this.recovery.message === message) return;
    this.recovery = { message, visible: message.length > 0, canRetry: canRetry && message.length > 0,
      generation: ++this.recoveryRevision };
  }

  async refreshStorage(identity: string): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity)) return;
    const storage = opening.owner.downloads.getDownloadStorageGateway();
    try {
      const summary = await storage.summary();
      const policy = await storage.readPolicy();
      if (this.isCurrent(identity)) this.setStorage(summary, policy, this.paint.storageBusy);
    } catch (_) { /* Unknown measurements stay empty. */ }
  }

  async storageAction(identity: string, requested: DownloadPolicy | undefined, feedback: (message: string) => void): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity) || this.paint.storageBusy) return;
    this.setStorage(this.paint.storage, this.paint.policy, true);
    try {
      if (requested === undefined) {
        const receipt = await opening.owner.downloads.getDownloadStorageGateway().cleanup();
        if (this.isCurrent(identity)) feedback(receipt.cleanupError === undefined ? '已清理可重建缓存' : '部分缓存暂时无法清理');
      } else {
        const result = await opening.owner.downloads.getDownloadStorageGateway().configurePolicy(requested);
        if (this.isCurrent(identity) && result.maintenanceMessage !== undefined) feedback(result.maintenanceMessage);
      }
      await this.refreshStorage(identity);
    } catch (_) {
      if (this.isCurrent(identity)) feedback('暂时无法更新存储，请稍后重试');
    } finally {
      if (this.isCurrent(identity)) this.setStorage(this.paint.storage, this.paint.policy, false);
    }
  }

  private setStorage(storage: DownloadStorageSummary, policy: DownloadPolicy | undefined, busy: boolean): void {
    this.paint = { rows: this.paint.rows, jobs: this.paint.jobs, loading: this.paint.loading,
      error: this.paint.error, storage, policy, storageBusy: busy };
  }

  async read(identity: string, book: DownloadBookView, chapter: DownloadChapter, control: SharedDownloadReadingControl,
    present: (entry: DownloadReadingEntry) => void, feedback: (message: string) => void): Promise<void> {
    const opening = this.opening;
    if (opening === undefined || !this.isCurrent(identity) || !chapter.readable() || !chapter.navigable) return;
    const revision = ++this.readRevision;
    const current = (): boolean => this.isCurrent(identity) && revision === this.readRevision &&
      this.paint.rows.find(row => row.key === book.key)?.chapters.some(row => row.index === chapter.index &&
        row.chapterId === chapter.chapterId && row.readable()) === true;
    try {
      const owner = book.book;
      const sourceLabel = owner.sourceName ?? '';
      const admitted: ShelfBook = { sourceId: owner.sourceId, bookId: owner.bookId, title: owner.title, author: owner.author,
        sourceName: owner.sourceName, coverUrl: owner.coverUrl, kind: owner.kind, addedAt: owner.addedAt,
        lastReadAt: owner.lastReadAt, readingPosition: owner.readingPosition, currentChapterIndex: owner.currentChapterIndex,
        contentKind: owner.contentKind ?? book.kind };
      const entry: DownloadReadingEntry = { shelfBook: admitted, chapterIndex: chapter.index, sourceLabel };
      if (owner.sourceId !== 'local') {
        const seed: RemoteReadingBookSeed = { sourceId: owner.sourceId, bookId: owner.bookId, detailUrl: owner.bookId,
          title: owner.title, author: owner.author, coverUrl: owner.coverUrl, contentKind: book.kind };
        const session = await ReadingSessionGateway.openCachedCatalogSession(opening.owner, seed, current, false, book.kind === 'manga');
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
