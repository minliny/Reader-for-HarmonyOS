import {
  type BookshelfState, type BookshelfListParams, ReaderCoreGateway, type ShelfBook, type BookshelfRemoveTarget,
  type BookshelfRemoveBatchReceipt,
} from '../../../app/ReaderCoreGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { CommitReadbackSummary, OperationFacts } from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { type LocalImportBatch, LocalBookImportGateway } from './LocalBookImportGateway';
import type { LocalBookPreparation } from '../../../app/ReaderHostRegistry';
import type { JsonObject } from '@reader/core-harmony';
import {
  BookshelfManagementIntentStore, type BookshelfManagementMethod, type BookshelfManagementMutationState,
  type BookshelfManagementIntent, isBookshelfRemovalMethod,
} from './BookshelfManagementIntentStore';
import { BookshelfManagementGateway } from './BookshelfManagementGateway';

/** Two original deletion commands use the same complete intent, Core head,
 * AtomicFile and IO lane as group management. Domain projection and EPUB
 * cleanup remain finite bookshelf responsibilities. */
export class BookshelfRemovalGateway {
  private readonly store: BookshelfManagementIntentStore;
  private readonly core: ReaderCoreGateway;
  constructor(private readonly owner: ReaderRuntimeOwner) {
    this.store = BookshelfManagementIntentStore.forRuntime(owner);
    this.core = new ReaderCoreGateway(owner);
  }
  snapshot(): BookshelfManagementMutationState { return this.store.snapshot(); }

  async remove(targets: BookshelfRemoveTarget[], batch: boolean, evidence: ReaderWriteEvidence,
    confirmed: (count: number) => void): Promise<number> {
    if (targets.length === 0 || (!batch && targets.length !== 1) || targets.some((target: BookshelfRemoveTarget): boolean =>
      typeof target.sourceId !== 'string' || target.sourceId.trim().length === 0 ||
      typeof target.bookId !== 'string' || target.bookId.trim().length === 0)) throw new Error('删除书籍身份无效');
    const method: BookshelfManagementMethod = batch ? 'bookshelf.removeBatch' : 'bookshelf.remove';
    const params: JsonObject = batch ? { targets: targets.map((target: BookshelfRemoveTarget): JsonObject =>
      ({ sourceId: target.sourceId, bookId: target.bookId })) } : { sourceId: targets[0].sourceId, bookId: targets[0].bookId };
    const result = await this.store.execute(method, params,
      (actualMethod: BookshelfManagementMethod, original: JsonObject, data: JsonObject): number =>
        this.qualify(actualMethod, original, data), evidence, (): boolean => ReaderRuntimeOwner.isCurrent(this.owner));
    confirmed(result);
    const id = this.store.snapshot().operationId;
    if (id === undefined) throw new Error('删除原操作标识缺失');
    await this.cleanup(id); return result;
  }

  /** Pure exact historical query. A matching current list is never an ACK;
   * an original group intent is projected as blocked, never executed here. */
  async recover(current: () => boolean, continueOriginal: boolean = false): Promise<BookshelfManagementMutationState> {
    const admitted = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner) && current();
    const state = await this.store.recover((method: BookshelfManagementMethod, params: JsonObject, data: JsonObject): void => {
      if (isBookshelfRemovalMethod(method)) this.qualify(method, params, data);
      else new BookshelfManagementGateway(this.owner, this.store).qualifyOriginal(method, params, data);
    }, admitted, false);
    if (!isBookshelfRemovalMethod(state.method) || !continueOriginal) return state;
    if (!state.canContinueOriginal || !state.blocked) return state;
    const continued = state.confirmation === 'confirmed' ? state : await this.store.recover(
      (method: BookshelfManagementMethod, params: JsonObject, data: JsonObject): void => { this.qualify(method, params, data); }, admitted, true);
    if (continued.confirmation === 'confirmed' && continued.operationId !== undefined) await this.cleanup(continued.operationId, admitted);
    return this.store.snapshot();
  }
  private qualify(method: BookshelfManagementMethod, params: JsonObject, data: JsonObject): number {
    if (method === 'bookshelf.remove') return this.core.qualifyBookRemoval(data) ? 1 : 0;
    if (method === 'bookshelf.removeBatch') {
      const receipt: BookshelfRemoveBatchReceipt = this.core.qualifyBookBatchRemoval(params['targets'] as BookshelfRemoveTarget[], data);
      return receipt.removedTargets.length;
    }
    throw new Error('原操作属于分组管理，不能执行删除或释放资产');
  }
  private async cleanup(operationId: string, current: () => boolean = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner)): Promise<void> {
    await this.store.completeRemoval(operationId, async (intent: BookshelfManagementIntent): Promise<void> => {
      const original = intent.mutation.params;
      const targets: BookshelfRemoveTarget[] = intent.mutation.method === 'bookshelf.remove' ?
        [{ sourceId: original['sourceId'] as string, bookId: original['bookId'] as string }] : original['targets'] as BookshelfRemoveTarget[];
      await this.core.finishBookRemoval(targets, current);
    }, current);
  }
}

/**
 * Plain page data only. `empty` and `populated` are the two mutually
 * exclusive bookshelf facts derived from the restored Core state; neither
 * value carries a layout or presentation decision.
 */
export type BookshelfFilter = { readingState: string; sourceKind: string; contentKind?: string };
export const BOOKSHELF_PAGE_SIZE = 48;

export type BookshelfDataState =
  | { kind: 'empty'; shelf: BookshelfState; continueReading: undefined }
  | { kind: 'populated'; shelf: BookshelfState; continueReading: ShelfBook | undefined };

/**
 * A completed import batch and its follow-up shelf read-back are two separate
 * facts. `shelf` is undefined when the follow-up shelf read failed;
 * `readback` preserves whether the batch was confirmed, pending
 * reconciliation, or never dispatched, and `refreshWarning` carries the
 * human-readable read-back cause. A committed batch is never reclassified as
 * an import failure merely because the refresh rejected.
 */
export type BookshelfImportOutcome = {
  batch: LocalImportBatch;
  shelf: BookshelfDataState | undefined;
  readback: CommitReadbackSummary;
  operation: OperationFacts<BookshelfDataState>;
  refreshWarning?: string;
};

/**
 * Derive the write fact from the Core-owned per-file batch before looking at
 * the follow-up shelf read. A cancelled or all-rejected batch did not prove a
 * durable write; a recovery-pending item means the reply for a mutation was
 * lost and must remain pending reconciliation. A successful item is enough
 * to confirm the batch even when another item failed deterministically.
 */
function importConfirmation(batch: LocalImportBatch): 'confirmed' | 'unknown' | 'undispatched' {
  if (batch.state === 'cancelled') return 'undispatched';
  if (batch.items.some((item): boolean => item.failure?.code === 'recoveryPending')) return 'unknown';
  if (batch.imported > 0) return 'confirmed';
  return 'undispatched';
}

export type BookshelfRemoveOutcome = {
  removed: boolean;
  shelf: BookshelfDataState | undefined;
  receipt: PersistedReceiptProjection<BookshelfDataState>;
  /** Core ACK and retained-file cleanup are independent facts. */
  cleanupWarning?: string;
};

export interface BookshelfRemovalTarget {
  sourceId: string;
  bookId: string;
}

export type BookshelfRemoveBatchOutcome = {
  removedCount: number;
  shelf: BookshelfDataState | undefined;
  receipt: PersistedReceiptProjection<BookshelfDataState>;
  cleanupWarning?: string;
};

/**
 * Keeps the bookshelf page on plain state and user-intent boundaries. It is
 * deliberately a feature-local gateway rather than a reusable page engine.
 */
export class BookshelfFlowGateway {
  private readonly owner: ReaderRuntimeOwner;
  private readonly bookshelf: ReaderCoreGateway;
  private readonly localImport: LocalBookImportGateway;

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current(),
    private readonly filter: BookshelfFilter = { readingState: 'all', sourceKind: 'all' },
    private readonly background: boolean = false) {
    this.owner = runtimeOwner;
    this.bookshelf = new ReaderCoreGateway(runtimeOwner);
    this.localImport = new LocalBookImportGateway(runtimeOwner);
  }

  async load(isCurrent?: () => boolean): Promise<BookshelfDataState> {
    if (!this.bookshelf.supportsShelfPages()) {
      const shelf = await this.bookshelf.loadBookshelf({ sortBy: 'lastReadAt', sortDirection: 'descending' }, isCurrent);
      return this.classify(shelf, shelf.books.find((book: ShelfBook): boolean => book.currentChapterIndex !== undefined));
    }
    if (this.filter.readingState === 'all' && this.filter.sourceKind === 'all' && (this.filter.contentKind ?? 'all') === 'all') {
      const shelf = await this.loadPage(0, undefined, false, isCurrent);
      // Both Core projections use lastReadAt descending and the same
      // composite-key tie break. readingPosition proves a progress record;
      // currentChapterIndex alone can also come from legacy catalog metadata.
      // An earlier ambiguous row must keep the global summary path. A manga
      // read time can outlive its catalog mapping; never skip that row merely
      // because it has no text-shaped position or mapped chapter index. Keep a
      // proven card in this snapshot so no late header moves a book under a tap.
      const candidate = shelf.books.find((book: ShelfBook): boolean =>
        book.currentChapterIndex !== undefined || book.readingPosition !== undefined ||
        (book.contentKind === 'manga' && book.lastReadAt !== undefined));
      if (candidate?.readingPosition !== undefined) {
        return this.classify(shelf, candidate);
      }
      if (candidate === undefined && shelf.books.length >= shelf.total) {
        return this.classify(shelf, undefined);
      }
      // A truncated prefix or ambiguous catalog-only position cannot establish
      // the global record. Retain its summary instead of silently dropping it.
      return this.classify(shelf, await this.bookshelf.loadContinueReading(isCurrent));
    }
    // A filtered page cannot establish the global continue-reading book.
    // Keep both requests concurrent and publish their original stable header.
    const results = await Promise.all([this.loadPage(0, undefined, false, isCurrent), this.bookshelf.loadContinueReading(isCurrent)]);
    return this.classify(results[0], results[1]);
  }

  async loadPage(offset: number, projectionRevision?: string, membershipOnly: boolean = false, isCurrent?: () => boolean): Promise<BookshelfState> {
    const contentKind: 'all' | 'text' | 'manga' = this.filter.contentKind === 'text' ? 'text' :
      this.filter.contentKind === 'manga' ? 'manga' : 'all';
    const params: BookshelfListParams = { pageProjection: true, membershipOnly,
      sortBy: 'lastReadAt', sortDirection: 'descending', limit: BOOKSHELF_PAGE_SIZE, offset,
      readingState: membershipOnly ? 'all' : this.filter.readingState,
      contentKind: membershipOnly ? 'all' : contentKind,
      sourceKind: membershipOnly ? 'all' : this.filter.sourceKind };
    if (projectionRevision !== undefined) params.projectionRevision = projectionRevision;
    const page = await this.bookshelf.loadBookshelf(params, isCurrent, this.background);
    if (offset === 0 && page.changed) throw new Error('BOOKSHELF_PROJECTION_CHANGED');
    return page;
  }

  /** Resolve a deep position in SQLite; never load the prefix into ArkUI. */
  async loadAnchor(anchor: BookshelfRemovalTarget, fallbackOffset: number,
    isCurrent: () => boolean): Promise<BookshelfState | undefined> {
    if (!isCurrent()) return undefined;
    if (!this.bookshelf.supportsShelfAnchorPages()) return this.loadPage(0, undefined, false, isCurrent);
    const contentKind: 'all' | 'text' | 'manga' = this.filter.contentKind === 'text' ? 'text' :
      this.filter.contentKind === 'manga' ? 'manga' : 'all';
    const page = await this.bookshelf.loadBookshelf({ pageProjection: true, anchor,
      sortBy: 'lastReadAt', sortDirection: 'descending', limit: BOOKSHELF_PAGE_SIZE,
      offset: fallbackOffset, readingState: this.filter.readingState, sourceKind: this.filter.sourceKind, contentKind }, isCurrent);
    if (!isCurrent()) return undefined;
    if (page.changed) throw new Error('BOOKSHELF_PROJECTION_CHANGED');
    return page;
  }

  async extendPage(initial: BookshelfState, minimumCount: number, isCurrent: () => boolean): Promise<BookshelfState | undefined> {
    let snapshot = initial;
    const identities = new Set(snapshot.books.map((book: ShelfBook): string => JSON.stringify([book.sourceId, book.bookId])));
    while (snapshot.projectionRevision !== undefined && snapshot.books.length < Math.min(minimumCount, snapshot.total)) {
      if (!isCurrent()) return undefined;
      const page = await this.loadPage(snapshot.books.length, snapshot.projectionRevision, false, isCurrent);
      if (!isCurrent()) return undefined;
      if (page.changed || page.projectionRevision !== snapshot.projectionRevision || page.total !== snapshot.total || page.books.length === 0)
        throw new Error('BOOKSHELF_PROJECTION_CHANGED');
      for (const book of page.books) {
        const key = JSON.stringify([book.sourceId, book.bookId]);
        if (identities.has(key)) throw new Error('BOOKSHELF_PAGE_DUPLICATE');
        identities.add(key);
      }
      snapshot = { books: snapshot.books.concat(page.books), total: page.total,
        unfilteredOnlineTotal: page.unfilteredOnlineTotal, unfilteredTotal: page.unfilteredTotal, projectionRevision: page.projectionRevision };
    }
    return isCurrent() ? snapshot : undefined;
  }

  /** Explicit management/search work, never a reading-entry prerequisite.
   * Publish only a complete single-revision set. Do not splice changed pages. */
  async loadAll(isCurrent: () => boolean, membershipOnly: boolean = false): Promise<BookshelfState | undefined> {
    if (!this.bookshelf.supportsShelfPages()) {
      const shelf = await this.bookshelf.loadBookshelf({ sortBy: 'lastReadAt', sortDirection: 'descending' }, isCurrent, this.background);
      return isCurrent() ? shelf : undefined;
    }
    for (let attempt = 0; attempt < 2 && isCurrent(); attempt += 1) {
      let snapshot: BookshelfState | undefined;
      while (isCurrent()) {
        const page = await this.loadPage(snapshot?.books.length ?? 0, snapshot?.projectionRevision, membershipOnly, isCurrent);
        if (!isCurrent()) return undefined;
        if (page.changed) break;
        if (snapshot === undefined) snapshot = page;
        else {
          if (page.total !== snapshot.total || page.books.length === 0 ||
            page.projectionRevision !== snapshot.projectionRevision) throw new Error('BOOKSHELF_PAGE_INCONSISTENT');
          snapshot = { books: snapshot.books.concat(page.books), total: page.total, unfilteredOnlineTotal: page.unfilteredOnlineTotal, unfilteredTotal: page.unfilteredTotal, projectionRevision: page.projectionRevision };
        }
        if (snapshot.books.length >= snapshot.total) return snapshot;
        await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
      }
    }
    if (isCurrent()) throw new Error('BOOKSHELF_PROJECTION_CHANGED');
    return undefined;
  }

  async selectLocalBookInputs(canOpenPicker: () => boolean): Promise<LocalBookPreparation[]> {
    return this.localImport.selectLocalBookInputs(canOpenPicker);
  }

  async prepareDroppedBookInputs(uris: string[], isCurrent: () => boolean): Promise<LocalBookPreparation[]> {
    return this.localImport.prepareDroppedBookInputs(uris, isCurrent);
  }

  async releaseUnusedSelections(selections: LocalBookPreparation[]): Promise<void> {
    return this.localImport.releaseUnusedSelections(selections);
  }

  async importPreparedSelections(selections: LocalBookPreparation[], onDispatched?: () => void,
    preserveExisting: boolean = false): Promise<BookshelfImportOutcome> {
    const batch = await this.localImport.importPreparedSelections(selections, onDispatched, preserveExisting);
    // Always re-read after the batch returns. A completed picker batch can upsert an
    // existing book, and a cancelled batch must still expose the restored
    // Core-owned shelf instead of retaining a UI-side copy.
    //
    // The batch is already committed once importPreparedSelections resolves.
    // A shelf-refresh rejection must not reject the whole operation: that
    // would swallow the committed per-file results and present the import as
    // unfinished. Return the batch together with the shared
    // confirmed/refresh-failed projection so the caller can show the durable
    // truth and offer a targeted re-read instead of a file re-selection.
    const confirmation = importConfirmation(batch);
    try {
      const shelf = await this.load();
      const projection = projectPersistedReceipt<BookshelfDataState>({
        confirmation, readback: 'succeeded', value: shelf, canRetry: confirmation === 'unknown',
      });
      return {
        batch,
        shelf,
        readback: projection.receipt,
        operation: projection.facts,
      };
    } catch (error) {
      const cause = errorMessageOf(error);
      const projection = projectPersistedReceipt<BookshelfDataState>({
        confirmation, readback: 'failed', refreshError: cause, canRetry: true,
      });
      return {
        batch,
        shelf: undefined,
        readback: projection.receipt,
        operation: projection.facts,
        refreshWarning: confirmation === 'confirmed' ?
          `导入已确认，书架刷新失败：${cause}` :
          `导入结果${confirmation === 'unknown' ? '待核对' : '未执行'}，书架刷新失败：${cause}`,
      };
    }
  }

  async remove(sourceId: string, bookId: string): Promise<BookshelfRemoveOutcome> {
    const evidence = new ReaderWriteEvidence();
    let removed = false;
    let issue: string | undefined;
    try {
      await new BookshelfRemovalGateway(this.owner).remove([{ sourceId, bookId }], false, evidence,
        (count: number): void => { removed = count > 0; });
    } catch (error) { issue = errorMessageOf(error); }
    const receipt = await this.readAfterRemoval(evidence, issue);
    return { removed, shelf: receipt.value, receipt,
      cleanupWarning: evidence.confirmation() === 'confirmed' ? issue : undefined };
  }

  async removeMany(targets: BookshelfRemovalTarget[]): Promise<BookshelfRemoveBatchOutcome> {
    const evidence = new ReaderWriteEvidence();
    let removedCount = 0;
    let issue: string | undefined;
    try {
      await new BookshelfRemovalGateway(this.owner).remove(targets, true, evidence,
        (count: number): void => { removedCount = count; });
    } catch (error) { issue = errorMessageOf(error); }
    const receipt = await this.readAfterRemoval(evidence, issue);
    return { removedCount, shelf: receipt.value, receipt,
      cleanupWarning: evidence.confirmation() === 'confirmed' ? issue : undefined };
  }

  /** Read only: absence in a later read cannot manufacture a missing ACK. */
  async reconcile(receipt: PersistedReceiptProjection<BookshelfDataState>, generation: number, current?: () => boolean):
    Promise<PersistedReceiptProjection<BookshelfDataState>> {
    try {
      const shelf = await this.load(current);
      return projectPersistedReceipt({ confirmation: receipt.receipt.confirmation,
        readback: 'succeeded', value: shelf, generation,
        canRetry: receipt.receipt.confirmation === 'unknown' });
    } catch (error) {
      return projectPersistedReceipt({ confirmation: receipt.receipt.confirmation,
        readback: 'failed', value: receipt.value, refreshError: errorMessageOf(error),
        generation, canRetry: true });
    }
  }

  private async readAfterRemoval(evidence: ReaderWriteEvidence, issue?: string):
    Promise<PersistedReceiptProjection<BookshelfDataState>> {
    const confirmation = evidence.confirmation();
    try {
      const shelf = await this.load();
      return projectPersistedReceipt({ confirmation, readback: 'succeeded', value: shelf,
        canRetry: confirmation === 'unknown',
        message: confirmation === 'confirmed' || issue === undefined ? undefined :
          `${confirmation === 'unknown' ? '等待核对' : '尚未执行'}：${issue}` });
    } catch (error) {
      return projectPersistedReceipt({ confirmation, readback: 'failed',
        refreshError: errorMessageOf(error), canRetry: true,
        message: confirmation === 'confirmed' || issue === undefined ? undefined :
          `${confirmation === 'unknown' ? '等待核对' : '尚未执行'}：${issue}` });
    }
  }

  private classify(shelf: BookshelfState, continueReading: ShelfBook | undefined): BookshelfDataState {
    if ((shelf.unfilteredTotal ?? shelf.total) === 0) {
      return { kind: 'empty', shelf, continueReading: undefined };
    }
    return { kind: 'populated', shelf, continueReading };
  }
}
