import {
  ReadingOperationPendingError,
  type BookmarkOperationIntentStore,
  type ReadingOperationContext,
  type ReadingOperationIntent,
} from './ReadingLegacyOperationDrain';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import type { CommitReadbackPhase } from '../../../app/ReaderOperationFacts';
import type { LocalReadingPositionBookmarkInput, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { ReadingBookmarkGateway } from './ReadingBookmarkGateway';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';

export interface ReaderDirectoryOperation {
  action: 'createChapterStart' | 'createPosition' | 'delete';
  book: ReadingBookDetail;
  generation: number;
  requestedCount: number;
  confirmedCount: number;
  completion: 'notDispatched' | 'partial' | 'complete' | 'unknown';
  canContinueOriginal?: boolean;
  canDiscardOriginal?: boolean;
  recoveryAction?: 'reconcile' | 'continue';
  projection: PersistedReceiptProjection<LocalReadingTocEntry[]>;
}

/** A legacy record with no provable display identity stays in its original
 * global operation owner. It is never projected as the current book's result. */
export interface ReaderOriginalBookmarkRecovery {
  identity: string;
  generation: number;
  busy: boolean;
  message: string;
}

type OriginalBookmarkReadback = 'confirmed' | 'confirmedReadbackFailed' | 'notDispatched' | 'pending' | 'rejected';

export interface ReaderDirectoryBinding {
  book: ReadingBookDetail;
  /** Captured navigation, entity and reading-session identity; never used as
   * cancellation of a write already accepted by the gateway. */
  current: () => boolean;
  currentEntries: () => LocalReadingTocEntry[];
  emitEntries: (entries: LocalReadingTocEntry[]) => void;
  emitOperation?: (operation: ReaderDirectoryOperation) => void;
  emitWriteAdmission?: (enabled: boolean) => void;
  failed?: (error: Error) => void;
  onSettled?: (confirmed: boolean) => void;
}

export interface ReaderDirectoryDependencies {
  gateway: ReadingBookmarkGateway;
  ownsRuntime: () => boolean;
  deliveryFailed?: (error: Error) => void;
  activationScope?: object;
}

export interface ReaderControlBookmarkProjectionHost {
  isCurrent: () => boolean;
  currentEntries: () => LocalReadingTocEntry[];
  read: (entries: LocalReadingTocEntry[], isCurrent: () => boolean) => Promise<LocalReadingTocEntry[]>;
  commit: (entries: LocalReadingTocEntry[]) => void;
}

/** Only bookmarks belong to this read. Titles and offline facts have other owners. */
export function mergeReaderControlBookmarkProjection(
  current: LocalReadingTocEntry[], projected: LocalReadingTocEntry[],
): LocalReadingTocEntry[] {
  const byChapter = new Map<number, LocalReadingTocEntry>();
  for (const entry of projected) {
    if (byChapter.has(entry.index)) throw new Error('Bookmark projection duplicate chapter');
    if (entry.bookmarks === undefined) throw new Error('Bookmark projection incomplete');
    byChapter.set(entry.index, entry);
  }
  const next: LocalReadingTocEntry[] = [];
  for (const entry of current) {
    const source = byChapter.get(entry.index);
    next.push({ ...entry, bookmarks: source === undefined ? entry.bookmarks : source.bookmarks });
  }
  return next;
}

/**
 * Read-only admission: the caller guards book/session/read/mutation identity.
 * Re-check after the await, and merge into the latest TOC, never the old input.
 * A rejected or superseded read leaves unknown facts unknown and is retryable.
 */
export async function loadReaderControlBookmarkProjection(
  host: ReaderControlBookmarkProjectionHost,
): Promise<void> {
  if (!host.isCurrent()) throw new Error('Bookmark projection superseded');
  const entries = await host.read(host.currentEntries(), host.isCurrent);
  if (!host.isCurrent()) throw new Error('Bookmark projection superseded');
  const merged = mergeReaderControlBookmarkProjection(host.currentEntries(), entries);
  for (const entry of merged) {
    // A catalog may grow during the read. Keep that new chapter unknown, and
    // expose retry rather than accepting an incomplete snapshot as ready.
    if (entry.bookmarks === undefined) throw new Error('Bookmark projection incomplete after directory change');
  }
  host.commit(merged);
}

/** Bookmark mutations and canonical projection belong here. The page owns
 * navigation and its current TOC; this finite owner retains one receipt and
 * one mutex, never another bookmark database or generic task journal. */
export class ReaderDirectoryHost {
  private static readonly retainedHosts: WeakMap<ReadingGatewayRuntime, ReaderDirectoryHost> = new WeakMap();

  /** A recreated Index in the same Runtime shares accepted writes/mutex.
   * A lookup from an obsolete Runtime must not replace the current cache. */
  static forRuntime(runtime: ReadingGatewayRuntime, ownsRuntime: () => boolean,
    deliveryFailed?: (error: Error) => void, intents?: BookmarkOperationIntentStore): ReaderDirectoryHost | undefined {
    let current = false;
    try { current = ownsRuntime(); } catch (_error) { return undefined; }
    if (!current) return undefined;
    let host = ReaderDirectoryHost.retainedHosts.get(runtime);
    if (host !== undefined) return host;
    host = new ReaderDirectoryHost({
      gateway: new ReadingBookmarkGateway(runtime, intents),
      ownsRuntime,
      deliveryFailed,
      activationScope: runtime,
    });
    ReaderDirectoryHost.retainedHosts.set(runtime, host);
    return host;
  }

  private readonly dependencies: ReaderDirectoryDependencies;
  private generation: number = 0;
  private writeLockGeneration: number = 0;
  private active: boolean = false;
  /** One latest captured read intent may join accepted work after UI recreation.
   * It never becomes a mutation or obtains a fresh operation identity. */
  private pendingRead: { binding: ReaderDirectoryBinding; resolve: () => void; reject: (error: Error) => void } | undefined;
  private readGeneration: number = 0;
  private recoveryAttempt: number = 0;
  private operation: ReaderDirectoryOperation | undefined;
  private bookmarkProjectionStale: boolean = false;
  private bookmarkAdmissionUnknown: boolean = false;
  private pendingBookmarkBook: ReadingOperationContext | undefined;
  private currentBook: ReadingBookDetail | undefined;

  constructor(dependencies: ReaderDirectoryDependencies) {
    this.dependencies = dependencies;
    registerLibraryActivationCacheReset((): void => {
      this.dependencies.gateway.retireLiveBookmarkOperations?.();
      this.active = false;
      const pendingRead = this.pendingRead;
      this.pendingRead = undefined;
      this.operation = undefined;
      this.bookmarkProjectionStale = false;
      this.bookmarkAdmissionUnknown = false;
      this.pendingBookmarkBook = undefined;
      this.currentBook = undefined;
      this.originalBookmarkIntent = undefined;
      this.originalBookmarkState = undefined;
      this.generation += 1;
      this.writeLockGeneration += 1;
      this.readGeneration += 1;
      this.recoveryAttempt += 1;
      pendingRead?.resolve();
    }, dependencies.activationScope ?? this);
  }

  static currentForRuntime(runtime: ReadingGatewayRuntime): ReaderDirectoryHost | undefined {
    return ReaderDirectoryHost.retainedHosts.get(runtime);
  }

  private originalBookmarkIntent: ReadingOperationIntent | undefined;
  private originalBookmarkState: ReaderOriginalBookmarkRecovery | undefined;

  originalBookmarkRecovery(): ReaderOriginalBookmarkRecovery | undefined {
    return this.originalBookmarkState === undefined ? undefined : { ...this.originalBookmarkState };
  }

  reconcileOriginalBookmark(generation: number, identity: string, binding: ReaderDirectoryBinding): Promise<OriginalBookmarkReadback> {
    return this.withOriginalBookmark<OriginalBookmarkReadback>(generation, identity, binding, 'rejected', async (state, expected, writeLock) => {
      try {
        const result = await this.dependencies.gateway.reconcileOriginalBookmarkOperation(expected, (): boolean =>
          writeLock === this.writeLockGeneration && this.admitted(binding));
        if (writeLock !== this.writeLockGeneration) return 'pending';
        if (result.kind === 'notDispatched') return 'notDispatched';
        if (result.kind !== 'confirmed') return 'rejected';
        // A legacy delete carries a global key. Refresh this book before it can admit another write.
        try { await this.refreshBookmarkProjection(binding, writeLock); }
        catch (_readback) { return 'confirmedReadbackFailed'; }
        return 'confirmed';
      } catch (error) {
        if (writeLock !== this.writeLockGeneration || !this.admitted(binding)) return 'pending';
        const message = error instanceof ReadingOperationPendingError && error.message.trim().length > 0
          ? error.message
          : '这条原书签操作尚未取得合格回执，可再次核对。当前页面未派发新的书签操作。';
        if (this.originalBookmarkState?.identity === identity) this.originalBookmarkState = { ...state, message };
        return 'pending';
      }
    });
  }

  discardOriginalBookmark(generation: number, identity: string, binding: ReaderDirectoryBinding): Promise<boolean> {
    return this.withOriginalBookmark(generation, identity, binding, false, (_state, expected, writeLock) =>
      this.discardIntent(expected, binding, writeLock, (): void => {
        if (writeLock === this.writeLockGeneration) {
          this.originalBookmarkIntent = undefined;
          this.originalBookmarkState = undefined;
        }
      }));
  }

  async discardBlockedBookmark(generation: number, binding: ReaderDirectoryBinding): Promise<boolean> {
    if (this.active || !this.admitted(binding) || this.operation?.generation !== generation ||
      this.operation.recoveryAction !== undefined || !this.sameBook(this.operation.book, binding.book) ||
      this.operation.canDiscardOriginal !== true) return false;
    const attempt = ++this.recoveryAttempt;
    this.setRecoveryAction(generation, 'continue', binding);
    return this.withBookmarkLock(binding, async (writeLock): Promise<boolean> => {
      try {
        const pending = await this.dependencies.gateway.pendingBookmarkOperation(this.context(binding));
        if (writeLock !== this.writeLockGeneration || !this.admitted(binding)) return false;
        return await this.discardIntent(pending, binding, writeLock, (): void => {
          if (writeLock === this.writeLockGeneration) this.operation = undefined;
        });
      } catch (_error) { return false; }
    }, (): void => { if (attempt === this.recoveryAttempt) this.setRecoveryAction(generation, undefined, binding); });
  }

  private async withOriginalBookmark<T>(generation: number, identity: string, binding: ReaderDirectoryBinding,
    rejected: T, work: (state: ReaderOriginalBookmarkRecovery, expected: ReadingOperationIntent, writeLock: number) => Promise<T>): Promise<T> {
    const state = this.originalBookmarkState, expected = this.originalBookmarkIntent;
    if (this.active || !this.admitted(binding) || state === undefined || expected === undefined ||
      state.generation !== generation || state.identity !== identity || state.busy) return rejected;
    this.originalBookmarkState = { ...state, busy: true };
    return this.withBookmarkLock(binding, (writeLock): Promise<T> => work(state, expected, writeLock), (): void => {
      if (this.originalBookmarkState?.identity === identity)
        this.originalBookmarkState = { ...this.originalBookmarkState, busy: false };
    });
  }

  private async withBookmarkLock<T>(binding: ReaderDirectoryBinding, work: (writeLock: number) => Promise<T>, clear: () => void): Promise<T> {
    const writeLock = ++this.writeLockGeneration;
    this.active = true;
    this.publishWriteAdmission(binding);
    try { return await work(writeLock); }
    finally {
      if (writeLock === this.writeLockGeneration && this.admitted(binding)) {
        await this.refreshWriteAdmission(binding, writeLock);
      }
      if (writeLock === this.writeLockGeneration) {
        clear();
        this.active = false;
        this.publishWriteAdmission(binding);
        this.drainPendingRead();
      }
    }
  }

  private async discardIntent(expected: ReadingOperationIntent | undefined, binding: ReaderDirectoryBinding,
    writeLock: number, clear: () => void): Promise<boolean> {
    try {
      if (expected === undefined || !await this.dependencies.gateway.discardBlockedBookmarkOperation(expected)) return false;
      if (writeLock !== this.writeLockGeneration) return false;
      clear();
      await this.refreshBookmarkProjection(binding, writeLock).catch((error: unknown): void => {
        if (writeLock === this.writeLockGeneration && this.admitted(binding)) {
          this.deliver(binding, (): void => binding.failed?.(error as Error));
        }
      });
      return true;
    } catch (_error) { return false; }
  }

  private refreshBookmarkProjection(binding: ReaderDirectoryBinding, writeLock?: number): Promise<void> {
    if (writeLock !== undefined && writeLock !== this.writeLockGeneration) return Promise.resolve();
    this.bookmarkProjectionStale = true;
    return this.read(binding, (): boolean =>
      this.admitted(binding) && (writeLock === undefined || writeLock === this.writeLockGeneration), false);
  }

  private pendingBookmarkContext(pending: ReadingOperationIntent): ReadingOperationContext {
    const context = { ...pending.context };
    if (pending.method === 'bookmark.create' && typeof pending.params['bookName'] === 'string' &&
      typeof pending.params['bookAuthor'] === 'string' &&
      (context.title === undefined || context.title === pending.params['bookName']) &&
      (context.author === undefined || context.author === pending.params['bookAuthor'])) {
      if (context.title === undefined) context.title = pending.params['bookName'];
      if (context.author === undefined) context.author = pending.params['bookAuthor'];
    }
    return context;
  }

  private recordPendingBookmark(pending: ReadingOperationIntent | undefined): void {
    this.bookmarkAdmissionUnknown = false;
    const context = pending === undefined ? undefined : this.pendingBookmarkContext(pending);
    this.pendingBookmarkBook = context;
    if (pending === undefined || (context?.title !== undefined && context.author !== undefined)) {
      this.originalBookmarkIntent = undefined;
      this.originalBookmarkState = undefined;
      return;
    }
    const same = this.originalBookmarkIntent !== undefined && this.originalBookmarkIntent.method === pending.method &&
      JSON.stringify(this.originalBookmarkIntent.params) === JSON.stringify(pending.params) &&
      JSON.stringify(this.originalBookmarkIntent.context) === JSON.stringify(pending.context);
    if (same) return;
    const generation = ++this.generation;
    this.originalBookmarkIntent = JSON.parse(JSON.stringify(pending)) as ReadingOperationIntent;
    this.originalBookmarkState = { generation, identity: JSON.stringify([pending.params['operationId'], pending.params['sequence'], generation]),
      busy: false, message: '旧版书签记录缺少书名或作者，无法归入当前书籍，仅支持核对此记录。' };
  }

  blockingBookmarkBook(): ReadingOperationContext | undefined {
    return this.pendingBookmarkBook === undefined ? undefined : { ...this.pendingBookmarkBook };
  }

  busy(): boolean { return this.active; }
  snapshot(): ReaderDirectoryOperation | undefined { return this.operation; }
  bookmarkWriteEnabled(): boolean {
    try {
      const pending = this.pendingBookmarkBook;
      const book = this.currentBook;
      const pendingForBook = pending !== undefined && (book === undefined ||
        (pending.sourceId === book.sourceId && pending.bookId === book.bookId));
      const awaitingReadback = this.operation !== undefined &&
        (book === undefined || this.sameBook(this.operation.book, book)) &&
        this.operation.projection.receipt.confirmation === 'unknown' &&
        this.operation.projection.receipt.readback !== 'succeeded';
      return this.dependencies.ownsRuntime() && this.dependencies.gateway.bookmarkAuthorityAvailable?.() === true &&
        !pendingForBook && !this.active && !this.bookmarkProjectionStale && !this.bookmarkAdmissionUnknown && !awaitingReadback;
    } catch (_error) { return false; }
  }

  async createChapterStart(chapterIndex: number, binding: ReaderDirectoryBinding): Promise<void> {
    const entry = this.knownChapter(chapterIndex, binding);
    if (entry === undefined) { this.settled(binding, false); return; }
    const book = { ...binding.book };
    const chapterTitle = entry.title;
    await this.write('createChapterStart', 1, binding, async (evidence, current): Promise<void> => {
      const chapterCurrent = (): boolean => current() && this.sameBook(binding.book, book) &&
        binding.currentEntries().some(item => item.index === chapterIndex && item.title === chapterTitle && item.navigable !== false);
      await this.dependencies.gateway.createChapterStartBookmark({ bookName: book.title,
        bookAuthor: book.author, chapterIndex, chapterTitle }, chapterCurrent,
        { sourceId: book.sourceId, bookId: book.bookId }, evidence, { ...this.context(binding), ownerAction: 'createChapterStart' });
    });
  }

  async createPosition(input: LocalReadingPositionBookmarkInput, binding: ReaderDirectoryBinding): Promise<void> {
    const entry = this.knownChapter(input.chapterIndex, binding);
    if (entry === undefined || entry.title !== input.chapterTitle || input.bookName !== binding.book.title ||
      input.bookAuthor !== binding.book.author || !Number.isSafeInteger(input.chapterOffset) || input.chapterOffset < 0 ||
      (input.positionScope !== undefined && (input.positionScope.sourceId !== binding.book.sourceId ||
        input.positionScope.bookId !== binding.book.bookId || input.positionScope.chapterIndex !== input.chapterIndex))) {
      this.settled(binding, false); return;
    }
    const captured: LocalReadingPositionBookmarkInput = { ...input,
      positionScope: input.positionScope === undefined ? undefined : { ...input.positionScope } };
    await this.write('createPosition', 1, binding, async (evidence, current): Promise<void> => {
      await this.dependencies.gateway.createPositionBookmark(captured, current, evidence, { ...this.context(binding), ownerAction: 'createPosition' });
    });
  }

  async deleteBookmarks(times: number[], binding: ReaderDirectoryBinding): Promise<void> {
    const known = new Set<number>();
    for (const entry of binding.currentEntries()) for (const bookmark of entry.bookmarks ?? []) known.add(bookmark.time);
    const captured = Array.from(new Set(times));
    if (captured.length === 0 || captured.some(time => !Number.isSafeInteger(time) || !known.has(time))) {
      this.settled(binding, false); return;
    }
    await this.write('delete', captured.length, binding, async (evidence, current): Promise<void> => {
      for (const time of captured) {
        // Admission only controls the next dispatch. A prior ACK remains a
        // confirmed fact even when navigation retired during its await.
        if (!current()) return;
        const deleted = await this.dependencies.gateway.deleteBookmark(time, current, evidence, { ...this.context(binding), ownerAction: 'delete',
          requestedCount: captured.length, confirmedBefore: evidence.confirmedCount });
        if (!deleted) throw new Error('bookmark.delete confirmed that the projected bookmark was already absent');
      }
    });
  }

  /** Pure canonical list read. A matching list is current data, never proof
   * that an old unknown bookmark.create/delete transaction was confirmed. */
  async load(binding: ReaderDirectoryBinding): Promise<void> {
    if (!this.admitted(binding)) return;
    if (this.active) {
      this.publishWriteAdmission(binding);
      if (this.operation !== undefined && this.sameBook(this.operation.book, binding.book))
        this.deliver(binding, (): void => binding.emitOperation?.(this.operation!));
      return new Promise<void>((resolve, reject): void => {
        this.pendingRead?.resolve();
        this.pendingRead = { binding, resolve, reject };
      });
    }
    try {
      const stillCurrent = await this.recoverPending(binding, false);
      if (!stillCurrent || this.active || !this.admitted(binding)) return;
      const readGeneration = ++this.readGeneration;
      const operationGeneration = this.generation;
      const current = (): boolean => this.admitted(binding) && !this.active &&
        readGeneration === this.readGeneration && operationGeneration === this.generation;
      await this.read(binding, current);
    } finally { this.drainPendingRead(); }
  }

  private drainPendingRead(): void {
    if (this.active || this.pendingRead === undefined) return;
    const pending = this.pendingRead;
    this.pendingRead = undefined;
    if (!this.admitted(pending.binding)) { pending.resolve(); return; }
    void this.load(pending.binding).then(pending.resolve, pending.reject);
  }

  reconcile(generation: number, binding: ReaderDirectoryBinding): Promise<boolean> {
    return this.recover(generation, binding, false);
  }

  continueOriginal(generation: number, binding: ReaderDirectoryBinding): Promise<boolean> {
    return this.recover(generation, binding, true);
  }

  private async recover(generation: number, binding: ReaderDirectoryBinding, continuing: boolean): Promise<boolean> {
    const operation = this.operation;
    if (this.active || !this.admitted(binding) || operation?.generation !== generation ||
      operation.recoveryAction !== undefined || !this.sameBook(operation.book, binding.book) ||
      !(continuing ? operation.canContinueOriginal : operation.projection.facts.canRetry)) return false;
    const attempt = ++this.recoveryAttempt;
    this.setRecoveryAction(generation, continuing ? 'continue' : 'reconcile', binding);
    try {
      if (continuing) {
        const stillCurrent = await this.recoverPending(binding, true);
        if (!stillCurrent || this.active || !this.admitted(binding)) return true;
      }
      await this.load(binding);
      return true;
    } finally {
      if (attempt === this.recoveryAttempt) this.setRecoveryAction(generation, undefined, binding);
      if (continuing) this.drainPendingRead();
    }
  }

  private setRecoveryAction(generation: number, action: ReaderDirectoryOperation['recoveryAction'],
    binding: ReaderDirectoryBinding): void {
    const operation = this.operation;
    if (operation === undefined || operation.generation !== generation) return;
    operation.recoveryAction = action;
    this.deliver(binding, (): void => binding.emitOperation?.(operation));
  }

  private context(binding: ReaderDirectoryBinding): ReadingOperationContext {
    return { sourceId: binding.book.sourceId, bookId: binding.book.bookId, title: binding.book.title, author: binding.book.author };
  }
  private async recoverPending(binding: ReaderDirectoryBinding, continueOriginal: boolean): Promise<boolean> {
    if (this.active || !this.admitted(binding)) return false;
    const writeLock = ++this.writeLockGeneration;
    this.active = true; const previous = this.operation !== undefined && this.sameBook(this.operation.book, binding.book) ? this.operation : undefined;
    this.publishWriteAdmission(binding);
    let reconciled = false;
    const current = (): boolean => writeLock === this.writeLockGeneration && this.admitted(binding);
    const commitCurrentBook = (): boolean => {
      if (!current()) return false;
      this.currentBook = { ...binding.book };
      return true;
    };
    if (previous !== undefined) this.updateReadback(binding, 'reading');
    try {
      const pending = await this.readBookmarkAdmission(binding, writeLock);
      if (!current()) return false;
      if (pending === undefined) return commitCurrentBook();
      const context = this.pendingBookmarkContext(pending);
      if (context.sourceId !== binding.book.sourceId || context.bookId !== binding.book.bookId ||
        context.title !== binding.book.title || context.author !== binding.book.author) {
        // That original write retains its own owner. It cannot turn this
        // book's independent canonical list read into a loading failure.
        return commitCurrentBook();
      }
      const evidence = new ReaderWriteEvidence();
      try {
        reconciled = true;
        const legacy = pending.context.title === undefined || pending.context.author === undefined;
        if (legacy && continueOriginal) return commitCurrentBook();
        const recovered = await this.dependencies.gateway.reconcileBookmarkOperation(legacy ? pending.context : this.context(binding),
          current, evidence, continueOriginal, legacy ? pending : undefined);
        if (!current()) return false;
        if (recovered === undefined) return commitCurrentBook();
        const requestedCount = previous?.requestedCount ?? pending.context.requestedCount ?? 1;
        const confirmedCount = Math.min(requestedCount, (previous?.confirmedCount ?? pending.context.confirmedBefore ?? 0) +
          (previous?.projection.receipt.confirmation === 'confirmed' ? 0 : 1));
        const generation = previous?.generation ?? ++this.generation;
        const action = pending.context.ownerAction === 'createChapterStart' ? 'createChapterStart' : pending.method === 'bookmark.delete' ? 'delete' : 'createPosition';
        this.operation = { action, book: { ...binding.book }, generation, requestedCount, confirmedCount,
          completion: confirmedCount === requestedCount ? 'complete' : 'partial', canContinueOriginal: false,
          recoveryAction: previous?.recoveryAction,
          projection: projectPersistedReceipt({ confirmation: 'confirmed', readback: 'idle', generation, canRetry: true,
            message: confirmedCount === requestedCount ? '原书签操作已核实' : '原操作已核实，未派发后续书签操作' }) };
        this.deliver(binding, (): void => binding.emitOperation?.(this.operation!));
      } catch (error) {
        if (!current()) return false;
        const issue = error as ReadingOperationPendingError;
        const generation = previous?.generation ?? ++this.generation;
        const confirmed = issue.confirmed === true || previous?.projection.receipt.confirmation === 'confirmed';
        const requestedCount = previous?.requestedCount ?? pending.context.requestedCount ?? 1;
        const confirmedCount = confirmed ? Math.min(requestedCount, (previous?.confirmedCount ?? pending.context.confirmedBefore ?? 0) + (previous?.projection.receipt.confirmation === 'confirmed' ? 0 : 1)) : previous?.confirmedCount ?? pending.context.confirmedBefore ?? 0;
        const canContinueOriginal = pending.context.title !== undefined && pending.context.author !== undefined &&
          !confirmed && issue.blocked !== true;
        this.operation = { action: pending.context.ownerAction === 'createChapterStart' ? 'createChapterStart' : pending.method === 'bookmark.delete' ? 'delete' : 'createPosition',
          book: { ...binding.book }, generation, requestedCount, confirmedCount, completion: confirmed ? (confirmedCount === requestedCount ? 'complete' : 'partial') : 'unknown',
          canContinueOriginal,
          canDiscardOriginal: !canContinueOriginal && (!confirmed || issue.blocked === true),
          recoveryAction: previous?.recoveryAction,
          projection: projectPersistedReceipt({ confirmation: confirmed ? 'confirmed' : 'unknown', readback: 'failed', generation, canRetry: true,
            message: issue.message, blockedReason: issue.blocked ? issue.message : undefined, refreshError: issue.message, value: binding.currentEntries(), stale: true }) };
        this.deliver(binding, (): void => binding.emitOperation?.(this.operation!));
        this.deliver(binding, (): void => binding.failed?.(error as Error));
      }
      return commitCurrentBook();
    } catch (error) {
      if (!current()) return false;
      this.bookmarkAdmissionUnknown = true;
      const issue = error as ReadingOperationPendingError;
      // A failed intent-file read supplies no transaction identity. Keep it a
      // retryable loading failure instead of inventing an unknown create for
      // this book or clearing another book's pending bookmark. A previously
      // accepted operation keeps its exact receipt.
      if (previous === undefined) {
        this.deliver(binding, (): void => binding.failed?.(error as Error));
        return false;
      }
      const generation = previous.generation;
      this.operation = { action: previous.action, book: { ...binding.book }, generation,
        requestedCount: previous.requestedCount, confirmedCount: previous.confirmedCount,
        completion: previous.completion, canContinueOriginal: false, recoveryAction: previous.recoveryAction,
        projection: projectPersistedReceipt({ confirmation: previous.projection.receipt.confirmation,
          readback: 'failed', generation, canRetry: true, value: binding.currentEntries(), stale: true,
          blockedReason: issue.message, message: issue.message, refreshError: issue.message }) };
      this.deliver(binding, (): void => binding.emitOperation?.(this.operation!));
      this.deliver(binding, (): void => binding.failed?.(error as Error));
      return false;
    } finally {
      if (reconciled && current()) {
        await this.refreshWriteAdmission(binding, writeLock);
      }
      if (writeLock === this.writeLockGeneration) {
        this.active = false;
        this.publishWriteAdmission(binding);
      }
    }
  }

  private async write(action: ReaderDirectoryOperation['action'], requestedCount: number,
    binding: ReaderDirectoryBinding, mutation: (evidence: ReaderWriteEvidence, current: () => boolean) => Promise<void>): Promise<void> {
    if (this.active || !this.admitted(binding)) { this.publishWriteAdmission(binding); this.settled(binding, false); return; }
    // Exact receipts can recover the original operation. A new mutation can
    // neither replace unknown nor use an old/stale bookmark projection.
    if (this.bookmarkProjectionStale || this.bookmarkAdmissionUnknown) {
      this.publishWriteAdmission(binding);
      this.deliver(binding, (): void => binding.failed?.(new Error(
        this.bookmarkAdmissionUnknown ? '书签状态尚未核实，请先重新载入核对' : '书签视图尚未刷新，请先重新载入核对')));
      this.settled(binding, false); return;
    }
    if (this.operation?.projection.receipt.confirmation === 'unknown' &&
      this.operation.projection.receipt.readback !== 'succeeded' && this.sameBook(this.operation.book, binding.book)) {
      this.publishWriteAdmission(binding);
      this.deliver(binding, (): void => binding.failed?.(new Error('书签操作结果未确认，请重新载入核对，不要重复操作')));
      this.settled(binding, false); return;
    }
    const generation = ++this.generation;
    const writeLock = ++this.writeLockGeneration;
    ++this.readGeneration;
    const book = { ...binding.book };
    const evidence = new ReaderWriteEvidence();
    this.active = true;
    this.publishWriteAdmission(binding);
    const current = (): boolean => writeLock === this.writeLockGeneration && generation === this.generation &&
      this.active && this.admitted(binding);
    this.publish(action, book, generation, requestedCount, evidence, 'idle', binding);
    try {
      await mutation(evidence, current);
      if (writeLock === this.writeLockGeneration && generation === this.generation) {
        this.publish(action, book, generation, requestedCount, evidence, 'idle', binding);
      }
      if (current()) await this.read(binding, current, false);
    } catch (error) {
      if (writeLock === this.writeLockGeneration && generation === this.generation) {
        this.publish(action, book, generation, requestedCount, evidence, 'failed', binding, (error as Error).message);
      }
      if (current()) {
        this.bookmarkProjectionStale = true;
        this.deliver(binding, (): void => binding.failed?.(error as Error));
      }
    } finally {
      this.settled(binding, evidence.confirmation() === 'confirmed' && evidence.confirmedCount === requestedCount);
      if (writeLock === this.writeLockGeneration) {
        this.active = false;
        this.publishWriteAdmission(binding);
        this.drainPendingRead();
      }
    }
  }

  private async read(binding: ReaderDirectoryBinding, current: () => boolean, reportFailure: boolean = true): Promise<void> {
    if (!current()) return;
    this.updateReadback(binding, 'reading');
    try {
      await loadReaderControlBookmarkProjection({ isCurrent: current, currentEntries: binding.currentEntries,
        read: (entries, guard): Promise<LocalReadingTocEntry[]> => this.dependencies.gateway.loadBookmarkProjection(
          binding.book.title, binding.book.author, entries, guard),
        commit: (entries): void => this.deliver(binding, (): void => binding.emitEntries(entries)) });
      if (current()) {
        this.bookmarkProjectionStale = false;
      this.bookmarkAdmissionUnknown = false;
        this.updateReadback(binding, 'succeeded');
        this.publishWriteAdmission(binding);
      }
    } catch (error) {
      if (!current()) return;
      this.bookmarkProjectionStale = true; this.updateReadback(binding, 'failed', (error as Error).message);
      this.publishWriteAdmission(binding);
      if (reportFailure) this.deliver(binding, (): void => binding.failed?.(error as Error));
      throw error;
    }
  }

  private updateReadback(binding: ReaderDirectoryBinding, readback: CommitReadbackPhase, message?: string): void {
    const operation = this.operation;
    if (operation === undefined || !this.sameBook(operation.book, binding.book)) return;
    const effectiveReadback: CommitReadbackPhase =
      readback === 'succeeded' && operation.canDiscardOriginal === true ? 'failed' : readback;
    operation.projection = projectPersistedReceipt({ confirmation: operation.projection.receipt.confirmation,
      readback: effectiveReadback, generation: operation.generation, value: binding.currentEntries(),
      refreshError: message ?? operation.projection.refreshError,
      message: operation.completion === 'partial' ? '部分书签已更新，后续操作未派发，请重新载入核对' : message ??
        (operation.projection.facts.blockedReason ??
        (operation.projection.receipt.confirmation === 'unknown' ? operation.projection.facts.message :
        effectiveReadback === 'failed' ? operation.projection.facts.message : undefined)),
      blockedReason: operation.projection.facts.blockedReason,
      canRetry: effectiveReadback === 'failed' || operation.projection.receipt.confirmation === 'unknown' || operation.canDiscardOriginal === true,
      stale: readback === 'failed' });
    this.deliver(binding, (): void => binding.emitOperation?.(operation));
  }

  private publish(action: ReaderDirectoryOperation['action'], book: ReadingBookDetail, generation: number,
    requestedCount: number, evidence: ReaderWriteEvidence, readback: CommitReadbackPhase,
    binding: ReaderDirectoryBinding, message?: string): void {
    if (generation !== this.generation) return;
    const completion: ReaderDirectoryOperation['completion'] = evidence.confirmation() === 'unknown' ? 'unknown' :
      evidence.confirmation() === 'undispatched' ? 'notDispatched' : evidence.confirmedCount === requestedCount ? 'complete' : 'partial';
    this.operation = { action, book, generation, requestedCount, confirmedCount: evidence.confirmedCount, completion,
      projection: projectPersistedReceipt({ confirmation: evidence.confirmation(), readback, generation,
        refreshError: message, message: completion === 'partial' ? '部分书签已更新，后续操作未派发，请重新载入核对' : message,
        canRetry: evidence.confirmation() !== 'undispatched' && readback !== 'reading',
        stale: readback === 'failed' }) };
    const operation = this.operation;
    this.deliver(binding, (): void => binding.emitOperation?.(operation));
  }

  private knownChapter(index: number, binding: ReaderDirectoryBinding): LocalReadingTocEntry | undefined {
    if (!Number.isSafeInteger(index) || index < 0 || !this.admitted(binding)) return undefined;
    return binding.currentEntries().find(entry => entry.index === index && entry.navigable !== false && entry.title.trim().length > 0);
  }

  private async readBookmarkAdmission(binding: ReaderDirectoryBinding, writeLock?: number): Promise<ReadingOperationIntent | undefined> {
    if ((writeLock !== undefined && writeLock !== this.writeLockGeneration) || !this.admitted(binding)) return undefined;
    const gateway = this.dependencies.gateway;
    const pending = await gateway.pendingBookmarkOperation(this.context(binding));
    if ((writeLock !== undefined && writeLock !== this.writeLockGeneration) || !this.admitted(binding)) return undefined;
    this.recordPendingBookmark(pending);
    return pending;
  }

  private async refreshWriteAdmission(binding: ReaderDirectoryBinding, writeLock: number): Promise<void> {
    if (writeLock !== this.writeLockGeneration || !this.admitted(binding)) return;
    try {
      await this.readBookmarkAdmission(binding, writeLock);
    }
    catch (error) {
      if (writeLock !== this.writeLockGeneration || !this.admitted(binding)) return;
      this.bookmarkAdmissionUnknown = true;
      this.deliver(binding, (): void => binding.failed?.(error as Error));
    }
  }

  private publishWriteAdmission(binding: ReaderDirectoryBinding): void {
    this.deliver(binding, (): void => binding.emitWriteAdmission?.(this.bookmarkWriteEnabled()));
  }

  private sameBook(a: ReadingBookDetail, b: ReadingBookDetail): boolean {
    return a.sourceId === b.sourceId && a.bookId === b.bookId && a.title === b.title && a.author === b.author;
  }
  private admitted(binding: ReaderDirectoryBinding): boolean {
    try { return this.dependencies.ownsRuntime() && binding.current(); } catch (_error) { return false; }
  }
  private settled(binding: ReaderDirectoryBinding, confirmed: boolean): void {
    this.deliver(binding, (): void => binding.onSettled?.(confirmed));
  }
  private deliver(binding: ReaderDirectoryBinding, callback: () => void): void {
    if (!this.admitted(binding)) return;
    try { callback(); } catch (error) {
      try { this.dependencies.deliveryFailed?.(error as Error); } catch (_reportError) { /* UI-only reporting cannot change write facts. */ }
    }
  }
}
