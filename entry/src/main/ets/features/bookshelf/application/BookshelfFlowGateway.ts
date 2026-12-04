import {
  type BookshelfState,
  type BookshelfListParams,
  ReaderCoreGateway,
  type ShelfBook,
  type BookshelfRemoveTarget,
  type BookshelfAddReceipt,
  type ShelfBookUpsert,
} from '../../../app/ReaderCoreGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { type CommitReadbackSummary, type OperationFacts, projectOperationFacts } from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { type LocalImportBatch, LocalBookImportGateway } from './LocalBookImportGateway';
import type { LocalBookPreparation } from '../../../app/ReaderHostRegistry';
import { type JsonObject, ReaderCoreRequestError } from '@reader/core-harmony';
import {
  BookshelfManagementIntentStore,
  type BookshelfManagementMethod,
  type BookshelfManagementMutationState,
  type BookshelfManagementIntent,
  isBookshelfRemovalMethod,
  BookshelfManagementGateway,
} from './BookshelfManagementIntentStore';
import type { BookSource } from '../../../app/services/SourceService';
import {
  bookshelfSourceDisplayName,
  bookshelfSourceNameNeedsLookup,
  readableBookshelfSourceName,
  type BookshelfNamedSource,
} from '../../../common/BookshelfSourceNameProjection';
import type { RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingEntrySeed } from '../../reading/application/ReadingEntryPreparation';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { LocalBookSelectionFailure } from '../../../common/LocalBookImportContracts';
import { WebDavCredentialStore } from '../../../app/services/WebDavCredentialStore';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import { DEFAULT_BOOKSHELF_VIEW, type BookshelfViewMode } from '../../../common/BookshelfViewMode.ts';

export type BookshelfFilter = { readingState: string; sourceKind: string; contentKind?: string };
export const BOOKSHELF_PAGE_SIZE = 48;

export type BookshelfDataState =
  | { kind: 'empty'; shelf: BookshelfState; continueReading: undefined }
  | { kind: 'populated'; shelf: BookshelfState; continueReading: ShelfBook | undefined };

export type BookshelfImportOutcome = {
  batch: LocalImportBatch;
  shelf: BookshelfDataState | undefined;
  readback: CommitReadbackSummary;
  operation: OperationFacts<BookshelfDataState>;
  refreshWarning?: string;
};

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
    const confirmation = importConfirmation(batch);
    const read = await this.readback(confirmation);
    return { batch, shelf: read.value, readback: read.receipt, operation: read.facts,
      refreshWarning: read.refreshError };
  }

  async remove(sourceId: string, bookId: string): Promise<BookshelfRemoveOutcome> {
    const batch = await this.removeTargets([{ sourceId, bookId }], false);
    return { removed: batch.removedCount > 0, shelf: batch.shelf, receipt: batch.receipt, cleanupWarning: batch.cleanupWarning };
  }
  removeMany(targets: BookshelfRemovalTarget[]): Promise<BookshelfRemoveBatchOutcome> {
    return this.removeTargets(targets, true);
  }
  private async removeTargets(targets: BookshelfRemovalTarget[], batch: boolean): Promise<BookshelfRemoveBatchOutcome> {
    const evidence = new ReaderWriteEvidence();
    let removedCount = 0;
    let issue: string | undefined;
    try {
      if (targets.length === 0 || (!batch && targets.length !== 1) || targets.some((item: BookshelfRemovalTarget): boolean =>
        item.sourceId.trim() === '' || item.bookId.trim() === '')) throw new Error('删除书籍身份无效');
      const method = batch ? 'bookshelf.removeBatch' : 'bookshelf.remove';
      const params: JsonObject = batch ? { targets: targets.map((target: BookshelfRemovalTarget): JsonObject =>
        ({ sourceId: target.sourceId, bookId: target.bookId })) } : { sourceId: targets[0].sourceId, bookId: targets[0].bookId };
      const store = BookshelfManagementIntentStore.forRuntime(this.owner);
      const current = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner);
      removedCount = await store.execute(method, params, (actual: BookshelfManagementMethod, input: JsonObject, data: JsonObject): number =>
        actual === 'bookshelf.remove' ? (this.bookshelf.qualifyBookRemoval(data) ? 1 : 0) :
          this.bookshelf.qualifyBookBatchRemoval(input['targets'] as BookshelfRemoveTarget[], data).removedTargets.length, evidence, current);
      const id = store.snapshot().operationId;
      if (id === undefined) throw new Error('删除原操作标识缺失');
      await this.finishRemoval(store, id, current);
    } catch (error) { issue = errorMessageOf(error); }
    const confirmation = evidence.confirmation();
    const receipt = await this.readback(confirmation, undefined, undefined, undefined,
      confirmation === 'confirmed' ? undefined : issue);
    return { removedCount, shelf: receipt.value, receipt, cleanupWarning: confirmation === 'confirmed' ? issue : undefined };
  }
  async recoverRemoval(current: () => boolean, continuing: boolean): Promise<BookshelfManagementMutationState> {
    const store = BookshelfManagementIntentStore.forRuntime(this.owner);
    const groups = new BookshelfManagementGateway(this.owner, store);
    const qualify = (method: BookshelfManagementMethod, params: JsonObject, data: JsonObject): void =>
      groups.qualifyOriginal(method, params, data);
    const state = await store.recover(qualify, current);
    if (!continuing || !isBookshelfRemovalMethod(state.method) || !state.blocked || !state.canContinueOriginal) return state;
    const exact = state.confirmation === 'confirmed' ? state : await store.recover(qualify, current, true);
    if (exact.confirmation === 'confirmed' && exact.operationId !== undefined)
      await this.finishRemoval(store, exact.operationId, current);
    return store.snapshot();
  }
  private finishRemoval(store: BookshelfManagementIntentStore, id: string, current: () => boolean): Promise<void> {
    return store.completeRemoval(id, (original: BookshelfManagementIntent): Promise<void> => {
      const params = original.mutation.params;
      const targets: BookshelfRemoveTarget[] = original.mutation.method === 'bookshelf.remove' ?
        [{ sourceId: params['sourceId'] as string, bookId: params['bookId'] as string }] : params['targets'] as BookshelfRemoveTarget[];
      return this.bookshelf.finishBookRemoval(targets, current);
    }, current);
  }
  reconcile(receipt: PersistedReceiptProjection<BookshelfDataState>, generation: number, current?: () => boolean):
    Promise<PersistedReceiptProjection<BookshelfDataState>> {
    return this.readback(receipt.receipt.confirmation, receipt.value, generation, current);
  }
  private async readback(confirmation: 'confirmed' | 'unknown' | 'undispatched', previous?: BookshelfDataState,
    generation?: number, current?: () => boolean, message?: string): Promise<PersistedReceiptProjection<BookshelfDataState>> {
    try {
      const value = await this.load(current);
      return projectPersistedReceipt({ confirmation, readback: 'succeeded', value, generation, message,
        canRetry: confirmation === 'unknown' });
    } catch (error) {
      return projectPersistedReceipt({ confirmation, readback: 'failed', value: previous, generation, message,
        refreshError: errorMessageOf(error), canRetry: true });
    }
  }

  private classify(shelf: BookshelfState, continueReading: ShelfBook | undefined): BookshelfDataState {
    return (shelf.unfilteredTotal ?? shelf.total) === 0 ?
      { kind: 'empty', shelf, continueReading: undefined } : { kind: 'populated', shelf, continueReading };
  }
}

interface BookshelfReadResult {
  facts: OperationFacts<BookshelfDataState>;
  presentationFailed: boolean;
}

export interface BookshelfProjectionSnapshot {
  generation: number;
  filter: BookshelfFilter;
  booksFilter: BookshelfFilter;
  books: ShelfBook[];
  revision: string;
  matchedTotal: number;
  offset: number;
  hasOnlineBooks: boolean;
  continueReading?: ShelfBook;
  value?: BookshelfDataState;
  facts?: OperationFacts<BookshelfDataState>;
  pageLoading: boolean;
  visualAdmitted: boolean;
  coreEmpty: boolean;
}
export interface BookshelfProjectionBinding {
  identity: string;
  current: () => boolean;
  anchorKey: () => string;
  sources: () => BookshelfNamedSource[][];
  emit: (snapshot: BookshelfProjectionSnapshot) => void;
  membership: (books: ShelfBook[]) => void;
  membershipNeeded?: () => boolean;
  accepted?: (state: BookshelfDataState, filterOnly?: boolean) => void;
  failed?: (error: Error) => void;
  readFailure?: (error: Object, attempt: number) => void;
}

const ALL: BookshelfFilter = { readingState: 'all', sourceKind: 'all', contentKind: 'all' };
function key(book: ShelfBook): string { return JSON.stringify([book.sourceId, book.bookId]); }

export class BookshelfProjectionOwner {
  private binding?: BookshelfProjectionBinding = undefined;
  private readonly metricRevision = new Map<string, string>();
  private membershipRequest = 0;
  private value: BookshelfProjectionSnapshot = { generation: 0, filter: ALL, booksFilter: ALL, books: [], revision: '',
    matchedTotal: 0, offset: 0, hasOnlineBooks: false, pageLoading: false, visualAdmitted: false, coreEmpty: false };

  constructor(private readonly owner: ReaderRuntimeOwner, private readonly ownsRuntime: () => boolean,
    private readonly gateway: (filter: BookshelfFilter) => BookshelfFlowGateway,
    private readonly loadSources: (ids: string[], current: () => boolean) => Promise<BookSource[]>) {}

  owns(owner: ReaderRuntimeOwner): boolean { return this.owner === owner; }
  snapshot(): BookshelfProjectionSnapshot { return this.value; }
  attach(binding: BookshelfProjectionBinding): boolean {
    if (!this.ownsRuntime() || !binding.current()) return false;
    this.binding = binding;
    this.publish();
    return true;
  }
  detach(identity: string): void { if (this.binding?.identity === identity) this.binding = undefined; }
  invalidate(): void {
    this.value.generation += 1;
    this.value.pageLoading = false;
    this.publish();
  }
  private active(binding: BookshelfProjectionBinding, generation: number): boolean {
    return this.binding === binding && this.value.generation === generation && this.ownsRuntime() && binding.current();
  }
  private publish(): boolean {
    const binding = this.binding;
    if (binding === undefined || !this.active(binding, this.value.generation)) return false;
    const s = this.value;
    try {
      binding.emit({ generation: s.generation, filter: s.filter, booksFilter: s.booksFilter, books: s.books,
        revision: s.revision, matchedTotal: s.matchedTotal, offset: s.offset, hasOnlineBooks: s.hasOnlineBooks,
        continueReading: s.continueReading, value: s.value, facts: s.facts, pageLoading: s.pageLoading,
        visualAdmitted: s.visualAdmitted, coreEmpty: s.coreEmpty });
      return true;
    } catch (_) { return false; }
  }

  async refresh(filter: BookshelfFilter, binding: BookshelfProjectionBinding, retryBlank: boolean,
    filterOnly: boolean = false): Promise<BookshelfReadResult | undefined> {
    if (!this.attach(binding)) return undefined;
    const generation = ++this.value.generation, previous = this.value.value;
    const current = (): boolean => this.active(binding, generation);
    this.value.pageLoading = false;
    this.value.filter = filter;
    this.value.facts = projectOperationFacts({ phase: previous === undefined ? 'loading' : 'refreshing', value: previous, generation });
    this.publish();
    for (let n = 0; n < (retryBlank && previous === undefined ? 2 : 1); n += 1) {
      let next: BookshelfDataState;
      try { next = await this.gateway(filter).load(current); }
      catch (error) {
        if (!current()) return undefined;
        try { binding.readFailure?.(error as Object, n + 1); } catch (_) { /* Diagnostics are best-effort. */ }
        if (retryBlank && n === 0 && previous === undefined) continue;
        const facts = projectOperationFacts({ phase: previous === undefined ? 'failed' : 'refreshFailed',
          value: previous, generation, canRetry: true, message: '无法读取书架内容，请重试。' });
        this.value.facts = facts;
        return { facts, presentationFailed: !this.publish() };
      }
      if (!current()) return undefined;
      if (next.kind === 'empty' && previous?.kind === 'populated' && !retryBlank) {
        const facts = projectOperationFacts({ phase: 'partial', value: previous, generation, canRetry: true,
          message: '当前读回为空，暂保留原书架，可重新读取以核对' });
        this.value.facts = facts;
        return { facts, presentationFailed: !this.publish() };
      }
      this.value.facts = projectOperationFacts({ phase: next.kind === 'empty' ? 'empty' : 'succeeded', value: next, generation });
      const accepted = this.accept(next, filter, binding, false, true, filterOnly);
      return { facts: this.value.facts, presentationFailed: !accepted };
    }
    return undefined;
  }

  accept(state: BookshelfDataState, filter: BookshelfFilter, binding: BookshelfProjectionBinding,
    refreshOnly: boolean = false, preserveAnchor: boolean = true, filterOnly: boolean = false): boolean {
    const generation = this.value.generation;
    const current = (): boolean => this.active(binding, generation);
    if (!current() || (refreshOnly && state.kind === 'empty' && this.value.visualAdmitted)) return false;
    const s = this.value, shelf = state.shelf;
    if (preserveAnchor && state.kind === 'populated' && shelf.projectionRevision !== undefined) {
      const anchor = binding.anchorKey();
      const book = s.books.find((candidate: ShelfBook): boolean => key(candidate) === anchor);
      if (book !== undefined && !shelf.books.some((candidate: ShelfBook): boolean => key(candidate) === anchor)) {
        void this.gateway(filter).loadAnchor(book, s.offset, current).then((page?: BookshelfState): void => {
          if (page !== undefined && current())
            this.accept({ kind: 'populated', shelf: page, continueReading: state.continueReading }, filter, binding, refreshOnly, false, filterOnly);
        }).catch((): void => { if (current()) this.accept(state, filter, binding, refreshOnly, false, filterOnly); });
        return true;
      }
    }
    const books = shelf.books.map((book: ShelfBook): ShelfBook => this.withName(book,
      book.sourceName === '书源已移除' || readableBookshelfSourceName(book.sourceId, book.sourceName ?? '') ?
        book.sourceName ?? '' : bookshelfSourceDisplayName(book.sourceId, '', binding.sources())));
    s.value = state;
    s.filter = filter;
    s.booksFilter = filter;
    s.books = books;
    s.revision = shelf.projectionRevision ?? '';
    s.matchedTotal = shelf.total;
    s.offset = shelf.offset ?? 0;
    s.hasOnlineBooks = (shelf.unfilteredOnlineTotal ?? 0) > 0;
    s.continueReading = state.continueReading;
    s.coreEmpty = state.kind === 'empty';
    s.visualAdmitted = state.kind === 'populated';
    const published = this.publish();
    try {
      if (s.revision === '' || (filter.sourceKind === 'all' && (filter.contentKind ?? 'all') === 'all' && books.length === shelf.total))
        binding.membership(books);
      else if (binding.membershipNeeded?.() === true) void this.refreshMembership(binding);
      binding.accepted?.(state, filterOnly);
    } catch (_) { return false; }
    void this.enrich(books, binding, generation);
    return published;
  }

  async page(previous: boolean, binding: BookshelfProjectionBinding): Promise<void> {
    const s = this.value, generation = s.generation;
    const current = (): boolean => this.active(binding, generation);
    if (!current() || s.pageLoading || s.revision === '' ||
      (previous ? s.offset === 0 : s.offset + s.books.length >= s.matchedTotal)) return;
    const offset = previous ? Math.max(0, s.offset - 48) : s.offset + s.books.length;
    s.pageLoading = true;
    this.publish();
    try {
      const page = await this.gateway(s.filter).loadPage(offset, s.revision, false, current);
      if (!current()) return;
      if (page.changed) { await this.refresh(s.filter, binding, false); return; }
      const keys = new Set<string>(s.books.map(key));
      if (page.projectionRevision !== s.revision || page.offset !== offset || page.total !== s.matchedTotal ||
        page.books.length === 0 || page.books.some((book: ShelfBook): boolean => keys.has(key(book)))) return;
      const combined = previous ? page.books.concat(s.books) : s.books.concat(page.books);
      const drop = Math.ceil(Math.max(0, combined.length - 144) / 48) * 48;
      s.books = previous ? combined.slice(0, 144) : combined.slice(drop);
      s.offset = previous ? offset : s.offset + drop;
      void this.enrich(s.books, binding, generation);
    } catch (error) { if (current()) binding.failed?.(error as Error); }
    finally { if (current()) { s.pageLoading = false; this.publish(); } }
  }
  async refreshMembership(binding: BookshelfProjectionBinding): Promise<void> {
    const generation = this.value.generation, request = ++this.membershipRequest;
    const current = (): boolean => request === this.membershipRequest && this.active(binding, generation);
    try {
      const shelf = await this.gateway(ALL).loadAll(current, true);
      if (current() && shelf !== undefined) binding.membership(shelf.books);
    } catch (error) { if (current()) binding.failed?.(error as Error); }
  }
  selection(binding: BookshelfProjectionBinding, filter: BookshelfFilter = ALL): Promise<BookshelfState | undefined> {
    const generation = this.value.generation;
    return this.gateway(filter).loadAll((): boolean => this.active(binding, generation));
  }
  async selectionMatches(selection: BookshelfState, binding: BookshelfProjectionBinding,
    admitted: () => boolean, filter: BookshelfFilter = ALL): Promise<boolean | undefined> {
    const generation = this.value.generation;
    const current = (): boolean => admitted() && this.active(binding, generation);
    if (!current()) return undefined;
    if (selection.projectionRevision !== undefined) {
      const page = await this.gateway(filter).loadPage(0, undefined, false, current);
      return current() ? page.projectionRevision === selection.projectionRevision : undefined;
    }
    const latest = await this.gateway(filter).loadAll(current);
    const entries = new Map<string, number>();
    selection.books.forEach((book: ShelfBook): void => { entries.set(key(book), book.addedAt); });
    return !current() || latest === undefined ? undefined : latest.books.length === entries.size &&
      latest.books.every((book: ShelfBook): boolean => entries.get(key(book)) === book.addedAt);
  }

  private async enrich(books: ShelfBook[], binding: BookshelfProjectionBinding, generation: number): Promise<void> {
    const current = (): boolean => this.active(binding, generation);
    const ids = books.filter((book: ShelfBook): boolean => bookshelfSourceNameNeedsLookup(book.sourceId, book.sourceName ?? ''))
      .map((book: ShelfBook): string => book.sourceId);
    if (ids.length > 0) {
      try {
        const sources = await this.loadSources(ids, current);
        if (!current() || books !== this.value.books) return;
        const names = new Map<string, string>();
        sources.forEach((source: BookSource): void => { names.set(source.sourceId, source.name); });
        this.value.books = books.map((book: ShelfBook): ShelfBook => {
          const name = names.get(book.sourceId) ?? '';
          return book.sourceName === '书源已移除' || !readableBookshelfSourceName(book.sourceId, name) ? book : this.withName(book, name);
        });
        this.publish();
      } catch (_) { /* Persisted source names survive registry errors. */ }
    }
    const revision = this.value.revision;
    let refreshed = false;
    for (const book of books) {
      if (!current()) return;
      if (book.sourceId !== 'local' || book.contentKind === 'manga' || (book.readProgress ?? -1) >= 0 ||
        (book.readingPosition === undefined && (book.currentChapterTitle?.trim() ?? '') === '') ||
        this.metricRevision.get(book.bookId) === revision) continue;
      if (this.metricRevision.size >= 200) {
        const oldest = this.metricRevision.keys().next();
        if (!oldest.done) this.metricRevision.delete(oldest.value);
      }
      this.metricRevision.set(book.bookId, revision);
      try {
        await this.owner.requestBook('local_book.content.metrics', { bookId: book.bookId },
          { shouldCancel: (): boolean => !current() }, 'background');
        refreshed = true;
      } catch (_) { /* Independent books can still be enriched. */ }
    }
    if (refreshed && current()) await this.refresh(this.value.filter, binding, false);
  }
  private withName(book: ShelfBook, name: string): ShelfBook {
    if (book.sourceName === name) return book;
    const copy = JSON.parse(JSON.stringify(book)) as ShelfBook;
    copy.sourceName = name;
    return copy;
  }
}

export interface BookshelfCatalogIdentity {
  readonly sourceId: string;
  readonly bookId: string;
}

export function bookshelfCatalogBookKey(book: BookshelfCatalogIdentity): string {
  return JSON.stringify([book.sourceId, book.bookId]);
}

export function isBookshelfBookEligibleForCatalogUpdate(
  book: ShelfBook,
  automatic: boolean,
  intervalMs: number,
  nowMs: number,
  failedCheckAt?: ReadonlyMap<string, number>,
): boolean {
  if (book.sourceId === 'local') return false;
  if (!automatic) return true;
  if (book.lastCheckAt !== undefined && nowMs - book.lastCheckAt * 1000 < intervalMs) return false;
  if (failedCheckAt !== undefined) {
    const failedAt = failedCheckAt.get(bookshelfCatalogBookKey(book));
    if (failedAt !== undefined && nowMs - failedAt < intervalMs) return false;
  }
  return true;
}

export interface BookshelfCatalogProgress {
  total: number;
  attempted: number;
  succeeded: number;
  failed: number;
  preparationFailed: number;
  cancelled: boolean;
}

export interface BookshelfCatalogSeeds {
  owner: ReaderRuntimeOwner;
  revision: string;
  seeds: Promise<ReadingEntrySeed[] | undefined>;
}
export interface BookshelfCatalogSnapshot {
  generation: number;
  manualRunning: boolean;
  automaticRunning: boolean;
  done: number;
  total: number;
  readbackFailed: boolean;
  facts?: OperationFacts<BookshelfCatalogProgress>;
  seeds?: BookshelfCatalogSeeds;
}
export interface BookshelfCatalogBinding {
  identity: string;
  current: () => boolean;
  automaticAllowed: () => boolean;
  revision: () => string;
  filter: () => BookshelfFilter;
  emit: (snapshot: BookshelfCatalogSnapshot) => void;
  project: (state: BookshelfDataState) => void;
  prefetch: (session: RemoteReadingSession, current: () => boolean) => Promise<void>;
  diagnostic: (message: string) => void;
}
type CatalogRun = 'automatic' | 'manual' | 'readback';
interface CatalogScan { books: ShelfBook[]; binding: BookshelfCatalogBinding; intervalMs: number; }

export class BookshelfCatalogOwner {
  private binding?: BookshelfCatalogBinding = undefined;
  private runKind?: CatalogRun = undefined;
  private queued?: CatalogScan = undefined;
  private token = 0;
  private lastRegistryRevision?: number = undefined;
  private readonly failed = new Map<string, number>();
  private value: BookshelfCatalogSnapshot = { generation: 0, manualRunning: false,
    automaticRunning: false, done: 0, total: 0, readbackFailed: false };

  constructor(private readonly owner: ReaderRuntimeOwner, private readonly ownsRuntime: () => boolean,
    private readonly gateway: (filter: BookshelfFilter, background: boolean) => BookshelfFlowGateway,
    private readonly now: () => number = Date.now) {}

  owns(owner: ReaderRuntimeOwner): boolean { return this.owner === owner; }
  snapshot(): BookshelfCatalogSnapshot { return this.value; }
  attach(binding: BookshelfCatalogBinding): boolean {
    if (!this.ownsRuntime() || !binding.current()) return false;
    this.binding = binding;
    this.publish();
    return true;
  }
  detach(identity: string): void { if (this.binding?.identity === identity) this.binding = undefined; }
  private current(binding: BookshelfCatalogBinding): boolean {
    return binding === this.binding && this.ownsRuntime() && binding.current();
  }
  private publish(): void {
    const binding = this.binding, s = this.value;
    if (binding === undefined || !this.current(binding)) return;
    try { binding.emit({ generation: s.generation, manualRunning: s.manualRunning, automaticRunning: s.automaticRunning,
      done: s.done, total: s.total, readbackFailed: s.readbackFailed, facts: s.facts, seeds: s.seeds }); }
    catch (_) { /* Presentation cannot change the accepted batch. */ }
  }
  automatic(books: ShelfBook[], binding: BookshelfCatalogBinding, intervalMs: number, revisionRetry: boolean = false): void {
    if (!this.current(binding) || !binding.automaticAllowed()) return;
    if (this.runKind === 'automatic') this.queued = { books, binding, intervalMs };
    else if (this.runKind === undefined) void this.check(books, binding, intervalMs, true, revisionRetry);
  }
  manual(books: ShelfBook[], binding: BookshelfCatalogBinding, intervalMs: number): void {
    if (this.current(binding) && this.runKind !== 'manual' && this.runKind !== 'readback') {
      if (this.runKind === 'automatic') {
        this.token += 1;
        this.queued = undefined;
        this.owner.bookAcquisitions().visibilityChanged();
      }
      void this.check(books, binding, intervalMs, false, false);
    }
  }

  private async check(books: ShelfBook[], binding: BookshelfCatalogBinding, intervalMs: number,
    automatic: boolean, revisionRetry: boolean): Promise<void> {
    const token = ++this.token, revision = binding.revision(), s = this.value;
    let projected = false;
    const stillCurrent = (): boolean => token === this.token && this.current(binding);
    const current = (): boolean => stillCurrent() && (!automatic || (binding.automaticAllowed() && revision === binding.revision()));
    this.runKind = automatic ? 'automatic' : 'manual';
    if (!automatic) s.generation += 1;
    s.done = 0;
    s.total = 0;
    s.manualRunning = !automatic;
    s.automaticRunning = false;
    s.readbackFailed = false;
    s.facts = undefined;
    const progress: BookshelfCatalogProgress = { total: 0, attempted: 0, succeeded: 0, failed: 0, preparationFailed: 0, cancelled: false };
    this.publish();
    try {
      const registry = this.owner.bookAcquisitions().sourceRegistryRevision();
      if (registry !== this.lastRegistryRevision) {
        this.failed.clear();
        this.lastRegistryRevision = registry;
      }
      const targetRead = revision === '' ? Promise.resolve(undefined) :
        this.gateway({ readingState: 'all', sourceKind: 'all' }, automatic).loadAll(current);
      if (automatic && revision !== '') {
        s.seeds = { owner: this.owner, revision, seeds: targetRead.then((shelf?: BookshelfState): ReadingEntrySeed[] | undefined =>
          shelf !== undefined && shelf.projectionRevision === revision ?
            shelf.books.filter((book: ShelfBook): boolean => book.contentKind === undefined || book.contentKind === 'text')
              .map((book: ShelfBook): ReadingEntrySeed => ({ sourceId: book.sourceId, bookId: book.bookId })) : undefined)
          .catch((): undefined => undefined) };
        this.publish();
      }
      const shelf = await targetRead;
      if (!current() || (revision !== '' && shelf?.projectionRevision !== revision)) return;
      const target = (shelf?.books ?? books).filter((book: ShelfBook): boolean =>
        isBookshelfBookEligibleForCatalogUpdate(book, automatic, intervalMs, this.now(), this.failed) &&
        (!automatic || !this.owner.mangaOfflineProbeProtectsAutomaticCatalog(book.sourceId, book.bookId)));
      s.total = progress.total = target.length;
      s.automaticRunning = automatic && target.length > 0;
      this.publish();
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < target.length && current()) {
          const book = target[next++];
          progress.attempted += 1;
          try {
            const session = await this.owner.bookAcquisitions().acquireBook({ sourceId: book.sourceId, bookId: book.bookId,
              detailUrl: book.bookId, title: book.title, author: book.author, coverUrl: book.coverUrl,
              intro: book.intro, lastChapter: book.lastChapter },
              { forceRefresh: true, isCurrent: current, canDispatch: current }, automatic ? 'background' : 'foreground');
            progress.succeeded += 1;
            this.failed.delete(bookshelfCatalogBookKey(book));
            if (!automatic && current()) {
              try { await binding.prefetch(session, current); }
              catch (_) { if (current()) progress.preparationFailed += 1; }
            }
          } catch (_) {
            if (current()) {
              progress.failed += 1;
              this.failed.set(bookshelfCatalogBookKey(book), this.now());
            }
          }
          if (current()) { s.done = progress.succeeded + progress.failed; this.publish(); }
        }
      };
      if (target.length > 0) {
        await Promise.all([worker(), worker()]);
        progress.cancelled = !current();
        if (current()) projected = await this.readback(binding, current);
      }
      if (!automatic && stillCurrent()) {
        s.readbackFailed = current() && target.length > 0 && !projected;
        const message = `检查完成：成功 ${progress.succeeded}/${progress.total}，失败 ${progress.failed}` +
          (progress.preparationFailed ? `；${progress.preparationFailed} 本章节预加载未完成` : '') +
          (s.readbackFailed ? '；刷新失败，保留原书架，可只读刷新' : '');
        s.facts = projectOperationFacts({ phase: s.readbackFailed ? 'refreshFailed' :
          (progress.cancelled || progress.failed || progress.preparationFailed) ? 'partial' : 'succeeded',
          value: progress, message, generation: -s.generation, canRetry: s.readbackFailed });
      }
    } catch (error) {
      if (stillCurrent()) {
        if (automatic) binding.diagnostic((error as Error).message);
        else s.facts = projectOperationFacts({ phase: 'failed', generation: -s.generation, value: progress,
          message: '未能读取书架检查目标，请重试' });
      }
    } finally {
      if (token === this.token) {
        this.runKind = undefined;
        s.automaticRunning = false;
        s.manualRunning = false;
        this.publish();
        const queued = this.queued;
        this.queued = undefined;
        if (automatic && queued !== undefined && queued.binding !== binding)
          this.automatic(queued.books, queued.binding, queued.intervalMs);
        else if (automatic && !revisionRetry && !projected && this.current(binding) && revision !== binding.revision())
          this.automatic(queued?.books ?? books, binding, intervalMs, true);
      }
    }
  }

  private async readback(binding: BookshelfCatalogBinding, current: () => boolean): Promise<boolean> {
    try {
      const state = await this.gateway(binding.filter(), false).load(current);
      if (!current()) return false;
      binding.project(state);
      return true;
    } catch (_) { return false; }
  }
  async reconcile(generation: number, binding: BookshelfCatalogBinding): Promise<void> {
    const s = this.value, facts = s.facts;
    if (this.runKind !== undefined || !this.current(binding) || facts?.generation !== generation || !facts.canRetry || !s.readbackFailed)
      return;
    this.runKind = 'readback';
    try {
      if (await this.readback(binding, (): boolean => this.current(binding))) {
        s.readbackFailed = false;
        s.facts = projectOperationFacts({ phase: (facts.value?.failed ?? 0) > 0 || (facts.value?.preparationFailed ?? 0) > 0 ?
          'partial' : 'succeeded', value: facts.value, generation,
          message: facts.message?.replace('；刷新失败，保留原书架，可只读刷新', '') });
      }
    } finally { this.runKind = undefined; this.publish(); }
  }
}

export interface BookshelfOperationSnapshot {
  generation: number;
  action: 'import' | 'remove';
  filter: BookshelfFilter;
  busy: boolean;
  removalKey: string;
  batchRemovalBusy: boolean;
  reconcileBusy: boolean;
  receipt: PersistedReceiptProjection<BookshelfDataState> | undefined;
  cleanupWarning: string;
  removalMutation?: BookshelfManagementMutationState;
  importPresentation: LocalImportPresentation | undefined;
  importIdentity: number;
  importSerialized: string;
  importFailureMessage: string;
}

export const EMPTY_BOOKSHELF_OPERATION_SNAPSHOT: BookshelfOperationSnapshot = {
  generation: 0, action: 'remove', filter: {readingState: 'all', sourceKind: 'all'}, busy: false, removalKey: '', batchRemovalBusy: false, reconcileBusy: false,
  receipt: undefined, cleanupWarning: '', importPresentation: undefined, importIdentity: 0, importSerialized: '', importFailureMessage: '',
};
let nextOperationGeneration: number = 0;

export class BookshelfOperationOwner {
  private state = JSON.parse(JSON.stringify(EMPTY_BOOKSHELF_OPERATION_SNAPSHOT)) as BookshelfOperationSnapshot;
  private presentationCurrent: () => boolean = (): boolean => false;
  private mayOpenPicker: () => boolean = (): boolean => false;
  private instance = 0;
  private readonly presentation = new LocalImportPresentationOwner();
  private readonly listeners = new Set<(snapshot: BookshelfOperationSnapshot) => void>();
  private readonly ledger: BookshelfManagementIntentStore;
  constructor(private readonly owner: ReaderRuntimeOwner) { this.ledger = BookshelfManagementIntentStore.forRuntime(owner); }

  subscribe(listener: (snapshot: BookshelfOperationSnapshot) => void): () => void {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  }
  owns(owner: ReaderRuntimeOwner): boolean { return this.owner === owner; }
  current(): BookshelfOperationSnapshot {
    const s = this.state;
    return { generation: s.generation, action: s.action, filter: s.filter, busy: s.busy, removalKey: s.removalKey,
      batchRemovalBusy: s.batchRemovalBusy, reconcileBusy: s.reconcileBusy, receipt: s.receipt, cleanupWarning: s.cleanupWarning,
      removalMutation: s.removalMutation, importPresentation: s.importPresentation, importIdentity: s.importIdentity,
      importSerialized: s.importSerialized, importFailureMessage: s.importFailureMessage };
  }
  canMutate(): boolean {
    return this.active() && !this.state.busy && !this.state.reconcileBusy &&
      this.state.receipt?.receipt.confirmation !== 'unknown' && !this.ledger.snapshot().blocked;
  }
  private active(current?: () => boolean): boolean {
    try { return ReaderRuntimeOwner.isCurrent(this.owner) && (current?.() ?? true); } catch (_) { return false; }
  }
  private attach(current: () => boolean, picker: () => boolean, instance: number): boolean {
    if (!this.active(current) || !Number.isSafeInteger(instance) || instance < this.instance) return false;
    this.instance = instance;
    this.presentationCurrent = current;
    this.mayOpenPicker = picker;
    return true;
  }
  restoreImport(value: string, current: () => boolean, picker: () => boolean, instance: number = 0): void {
    if (this.attach(current, picker, instance)) { this.presentation.restore(value); this.publishImport(); }
  }
  openImport(current: () => boolean, picker: () => boolean, instance: number = 0): void {
    if (this.attach(current, picker, instance)) { this.presentation.open(); this.publishImport(''); }
  }
  closeImport(instance: number = 0): void {
    if (this.isImportPresentationInstance(instance)) { this.presentation.close(); this.publishImport(''); }
  }
  isImportPresentationInstance(instance: number): boolean { return this.active() && instance === this.instance; }

  async remove(targets: BookshelfRemovalTarget[], batch: boolean, filter: BookshelfFilter, current: () => boolean):
    Promise<BookshelfRemoveOutcome | BookshelfRemoveBatchOutcome | undefined> {
    if (!this.canMutate() || !this.active(current) || targets.length === 0) return undefined;
    this.begin('remove', filter);
    this.state.removalKey = batch ? '' : JSON.stringify([targets[0].sourceId, targets[0].bookId]);
    this.state.batchRemovalBusy = batch;
    this.publish();
    try {
      const gateway = new BookshelfFlowGateway(this.owner, filter);
      const result = batch ? await gateway.removeMany(targets) : await gateway.remove(targets[0].sourceId, targets[0].bookId);
      this.state.removalMutation = this.ledger.snapshot();
      this.state.cleanupWarning = result.cleanupWarning ?? '';
      result.receipt.facts.generation = this.state.generation;
      this.state.receipt = result.receipt;
      return result;
    } finally { this.finish(); }
  }

  async importFiles(filter: BookshelfFilter, admitted: () => boolean, dropped?: string[]): Promise<BookshelfImportOutcome | undefined> {
    if (!this.canMutate() || !this.active(admitted) || this.presentation.current()?.state !== 'fileSelection') return undefined;
    const opening = this.presentation.generation();
    const current = (): boolean => this.presentation.owns(opening) && this.active(this.presentationCurrent);
    const launch = (): boolean => current() && this.active(admitted);
    await this.recoverRemoval(filter, launch);
    if (!this.canMutate() || !launch() || this.presentation.current()?.state !== 'fileSelection') return undefined;
    this.begin('import', filter);
    this.presentation.write(opening, dropped === undefined ? 'pickerOpening' : 'importing');
    this.publishImport('');
    const gateway = new BookshelfFlowGateway(this.owner, filter), evidence = new ReaderWriteEvidence();
    try {
      const selections = dropped === undefined ?
        await gateway.selectLocalBookInputs((): boolean => current() && this.active(this.mayOpenPicker)) :
        await gateway.prepareDroppedBookInputs(dropped, current);
      if (!current()) { await gateway.releaseUnusedSelections(selections); return undefined; }
      if (selections.length === 0) { this.presentation.write(opening, 'fileSelection'); this.publishImport(); return undefined; }
      this.presentation.write(opening, 'importing');
      this.publishImport();
      const result = await gateway.importPreparedSelections(selections, (): void => evidence.dispatched(), dropped !== undefined);
      result.operation.generation = this.state.generation;
      this.state.receipt = { receipt: result.readback, facts: result.operation, value: result.shelf,
        hasValue: result.shelf !== undefined, refreshError: result.refreshWarning };
      if (current()) {
        this.presentation.write(opening, result.batch.state === 'cancelled' ? 'fileSelection' : 'result', result.batch);
        this.publishImport(result.refreshWarning ?? '');
      }
      return result;
    } catch (error) {
      const unknown = evidence.hasDispatched();
      const message = !unknown && error instanceof LocalBookSelectionFailure ? error.message :
        unknown ? '导入结果待核对；已成功保存的书籍会保留' : '导入未完成，请重试；已成功保存的书籍会保留';
      if (unknown) this.state.receipt = projectPersistedReceipt({ confirmation: 'unknown', readback: 'idle',
        generation: this.state.generation, canRetry: true, message });
      if (current()) { this.presentation.write(opening, 'fileSelection'); this.publishImport(message); }
      return undefined;
    } finally { this.finish(); }
  }

  reconcile(generation: number, filter: BookshelfFilter, admitted: () => boolean):
    Promise<PersistedReceiptProjection<BookshelfDataState> | undefined> {
    const s = this.state;
    return generation === s.generation && s.receipt !== undefined && (s.receipt.facts.canRetry || s.removalMutation?.blocked) ?
      this.inspect(filter, admitted, false, false) : Promise.resolve(undefined);
  }
  async recoverRemoval(filter: BookshelfFilter, admitted: () => boolean): Promise<void> {
    await this.inspect(filter, admitted, false, true);
  }
  continueRemoval(generation: number, filter: BookshelfFilter, admitted: () => boolean):
    Promise<PersistedReceiptProjection<BookshelfDataState> | undefined> {
    const state = this.state.removalMutation;
    return generation === this.state.generation && state?.canContinueOriginal && isBookshelfRemovalMethod(state.method) ?
      this.inspect(filter, admitted, true, false) : Promise.resolve(undefined);
  }
  private async inspect(filter: BookshelfFilter, admitted: () => boolean, continuing: boolean, cold: boolean):
    Promise<PersistedReceiptProjection<BookshelfDataState> | undefined> {
    const s = this.state;
    if (!this.active(admitted) || s.busy || s.reconcileBusy) return undefined;
    s.reconcileBusy = true;
    this.publish();
    const generation = s.generation;
    const current = (): boolean => this.active(admitted) && s.generation === generation;
    try {
      const flow = new BookshelfFlowGateway(this.owner, filter);
      let original = s.receipt;
      if (cold || continuing || s.action === 'remove') {
        let exact: BookshelfManagementMutationState;
        try { exact = await flow.recoverRemoval(current, continuing); }
        catch (_) { exact = this.ledger.snapshot(); }
        if (!current()) return undefined;
        s.removalMutation = exact;
        if (isBookshelfRemovalMethod(exact.method) && exact.operationId !== undefined) {
          if (cold && s.action === 'import' && s.receipt?.receipt.confirmation === 'unknown') return undefined;
          original = projectPersistedReceipt({ confirmation: exact.confirmation, readback: 'idle', value: s.receipt?.value,
            generation, canRetry: exact.blocked || exact.confirmation === 'unknown', message: exact.message || undefined });
        } else if (cold) return undefined;
      }
      if (original === undefined) return undefined;
      const read = await flow.reconcile(original, generation, current);
      if (!current()) return undefined;
      if (cold && (s.action !== 'remove' || s.receipt === undefined)) {
        s.action = 'remove';
        s.generation = ++nextOperationGeneration;
      }
      read.facts.generation = s.generation;
      s.filter = filter;
      s.receipt = read;
      if (s.action === 'import') s.importFailureMessage = read.refreshError ?? '';
      return read;
    } finally { s.reconcileBusy = false; this.publish(); }
  }

  private begin(action: 'import' | 'remove', filter: BookshelfFilter): void {
    this.state.generation = ++nextOperationGeneration;
    this.state.action = action;
    this.state.filter = filter;
    this.state.busy = true;
    this.state.receipt = undefined;
    this.state.cleanupWarning = '';
  }
  private finish(): void {
    this.state.busy = false;
    this.state.batchRemovalBusy = false;
    this.state.removalKey = '';
    this.publish();
  }
  private publishImport(message?: string): void {
    this.state.importPresentation = this.presentation.current();
    this.state.importIdentity = this.presentation.generation();
    this.state.importSerialized = this.presentation.serialized();
    if (message !== undefined) this.state.importFailureMessage = message;
    this.publish();
  }
  private publish(): void {
    if (!this.active()) return;
    const value = this.current();
    for (const listener of this.listeners) {
      try { listener(value); } catch (_) { /* Subscribers cannot change accepted operations. */ }
    }
  }
}

export interface BookshelfReadableAdmissionSnapshot {
  key: string;
  generation: number;
  adding: boolean;
  cancelling: boolean;
  message: string;
  confirmation: 'none' | 'confirmed' | 'unknown' | 'rejected';
  receipt?: BookshelfAddReceipt;
  membership?: boolean;
}
export const EMPTY_READABLE_ADMISSION: BookshelfReadableAdmissionSnapshot = {
  key: '', generation: 0, adding: false, cancelling: false, message: '', confirmation: 'none',
};
interface ReadableAdmissionTask {
  snapshot: BookshelfReadableAdmissionSnapshot;
  addPending: boolean;
  cancelPending: boolean;
  cancelUnconfirmed: boolean;
  addUnconfirmed: boolean;
  cancelConfirmed: boolean;
}
export interface BookshelfReadableAdmissionEffect {
  snapshot: BookshelfReadableAdmissionSnapshot;
  duplicate: boolean;
}
let nextReadableAdmission: number = 0;

/** Button/cancellation coordination only. BookAcquisitionCoordinator remains
 * the sole durable preparation owner. A shelf read is current membership,
 * never an acknowledgement of this accepted add. */
export class BookshelfReadableAdmissionOwner {
  private readonly tasks: Map<string, ReadableAdmissionTask> = new Map();
  private readonly subscribers: Set<(snapshots: BookshelfReadableAdmissionSnapshot[]) => void> = new Set();
  constructor(private readonly owner: ReaderRuntimeOwner) {}
  owns(owner: ReaderRuntimeOwner): boolean { return owner === this.owner; }
  current(): BookshelfReadableAdmissionSnapshot[] { return Array.from(this.tasks.values()).map((task): BookshelfReadableAdmissionSnapshot => this.view(task)); }
  subscribe(emit: (snapshots: BookshelfReadableAdmissionSnapshot[]) => void): () => void {
    this.subscribers.add(emit); return (): void => { this.subscribers.delete(emit); };
  }
  find(sourceId: string, bookId: string): BookshelfReadableAdmissionSnapshot | undefined { const task = this.tasks.get(this.key(sourceId, bookId)); return task === undefined ? undefined : this.view(task); }

  async add(book: ShelfBookUpsert, admitted: () => boolean,
    completed: (effect: BookshelfReadableAdmissionEffect) => void): Promise<void> {
    if (!this.live() || !this.allowed(admitted) || book.sourceId === 'local') return;
    const key = this.key(book.sourceId, book.bookId);
    const previous = this.tasks.get(key);
    if (previous !== undefined && (previous.addPending || previous.cancelPending || previous.cancelUnconfirmed || previous.addUnconfirmed)) return;
    const active = Array.from(this.tasks.values()).filter((task): boolean => task.addPending || task.cancelPending || task.cancelUnconfirmed || task.addUnconfirmed);
    if (active.length >= 16) {
      const capacity: ReadableAdmissionTask = {snapshot: { key, generation: ++nextReadableAdmission, adding: false, cancelling: false, confirmation: 'none',
        message: '加入书架未完成：正在准备的书籍较多，请稍后重试' }, addPending: false, cancelPending: false,
        cancelUnconfirmed: false, addUnconfirmed: false, cancelConfirmed: false};
      this.tasks.set(key, capacity); this.effect(capacity, false, admitted, completed); this.trim(); return;
    }
    const task: ReadableAdmissionTask = {snapshot: { key, generation: ++nextReadableAdmission, adding: true, cancelling: false, confirmation: 'none', message: '' },
      addPending: true, cancelPending: false, cancelUnconfirmed: false, addUnconfirmed: false, cancelConfirmed: false};
    this.tasks.set(key, task); this.publish();
    try {
      // A synchronous page publication may retire the originating intent.
      if (!this.live() || !this.allowed(admitted)) return;
      const receipt = await new ReaderCoreGateway(this.owner).upsertBook(book);
      task.snapshot.receipt = receipt;
      task.snapshot.confirmation = 'confirmed';
      task.snapshot.membership = true;
      task.snapshot.message = '';
      task.addUnconfirmed = false;
      this.effect(task, false, admitted, completed);
    } catch (error) {
      // Generic throws do not prove whether durable admission was dispatched.
      // No automatic replay or compensating remove is performed.
      if (task.snapshot.receipt === undefined && !task.cancelConfirmed) task.snapshot.confirmation = 'unknown';
      if (!task.cancelPending && !task.cancelConfirmed && !task.cancelUnconfirmed) {
        const duplicate = error instanceof ReaderCoreRequestError && error.event.error.code === 'BOOK_ALREADY_ON_SHELF';
        const rejected = duplicate;
        task.addUnconfirmed = !rejected;
        task.snapshot.confirmation = rejected ? 'rejected' : 'unknown';
        task.snapshot.message = duplicate ? '这本书已加入书架，请从书架打开已有书籍后换源。' : `加入书架未完成：${(error as Error).message}`;
        this.effect(task, duplicate, admitted, completed);
      }
    } finally {
      task.addPending = false; this.update(task); this.trim(); this.publish();
    }
  }

  async cancel(sourceId: string, bookId: string, admitted: () => boolean,
    completed: (effect: BookshelfReadableAdmissionEffect) => void): Promise<void> {
    const task = this.tasks.get(this.key(sourceId, bookId));
    if (!this.live() || !this.allowed(admitted) || task === undefined || task.cancelPending || task.cancelConfirmed ||
      (!task.addPending && !task.cancelUnconfirmed && !task.addUnconfirmed)) return;
    task.cancelPending = true; task.cancelUnconfirmed = true;
    task.snapshot.generation = ++nextReadableAdmission;
    task.snapshot.message = '';
    this.update(task); this.publish();
    try {
      if (!this.live() || !this.allowed(admitted)) return;
      await this.owner.bookAcquisitions().cancelReadableBook(sourceId, bookId);
      if (!this.live() || !this.allowed(admitted)) return;
      const saved = await new ReaderCoreGateway(this.owner).loadShelfBook(sourceId, bookId, (): boolean => this.live() && this.allowed(admitted));
      // Membership is a separate observed fact. A matching pre-existing row
      // never creates an add receipt or finalizes a pending preparation.
      task.cancelConfirmed = true; task.cancelUnconfirmed = false; task.addUnconfirmed = false;
      task.snapshot.membership = saved !== undefined;
      task.snapshot.confirmation = task.snapshot.receipt === undefined ? 'none' : 'confirmed';
      task.snapshot.message = saved === undefined ? '已取消加入书架' : '';
      this.effect(task, false, admitted, completed);
    } catch (error) {
      task.snapshot.message = `取消状态未确认，请重试：${(error as Error).message}`;
      this.effect(task, false, admitted, completed);
    } finally {
      task.cancelPending = false; this.update(task); this.trim(); this.publish();
    }
  }

  private view(task: ReadableAdmissionTask): BookshelfReadableAdmissionSnapshot {
    const s = task.snapshot;
    return { key: s.key, generation: s.generation, adding: s.adding, cancelling: s.cancelling, message: s.message,
      confirmation: s.confirmation, receipt: s.receipt, membership: s.membership };
  }
  private update(task: ReadableAdmissionTask): void {
    task.snapshot.adding = task.addPending || task.cancelUnconfirmed || task.addUnconfirmed;
    task.snapshot.cancelling = task.cancelPending;
  }
  private effect(task: ReadableAdmissionTask, duplicate: boolean, admitted: () => boolean,
    completed: (effect: BookshelfReadableAdmissionEffect) => void): void {
    this.update(task); this.publish();
    if (this.live() && this.allowed(admitted)) { try { completed({ snapshot: this.view(task), duplicate }); } catch (_presentation) { /* Presentation callback failure cannot change the admitted task state. */ } }
  }
  private publish(): void {
    if (!this.live()) return;
    const snapshots = this.current();
    this.subscribers.forEach((emit): void => { try { emit(snapshots); } catch (_presentation) { /* A failing subscriber must not block snapshot delivery to the others. */ } });
  }
  private trim(): void {
    // Active accepted work is never evicted. Only the latest 32 settled button
    // snapshots survive in this feature-local exact Runtime lane.
    const settled = Array.from(this.tasks.entries()).filter((entry): boolean => !entry[1].addPending && !entry[1].cancelPending && !entry[1].cancelUnconfirmed && !entry[1].addUnconfirmed);
    for (let index = 0; index < settled.length - 32; index += 1) this.tasks.delete(settled[index][0]);
  }
  private allowed(admitted: () => boolean): boolean { try { return admitted(); } catch (_retired) { return false; } }
  private live(): boolean { return ReaderRuntimeOwner.isCurrent(this.owner); }
  private key(sourceId: string, bookId: string): string { return `${sourceId}\u0000${bookId}`; }
}

export type { BookshelfViewMode } from '../../../common/BookshelfViewMode';
export interface BookshelfViewModeSnapshot {
  canonical: BookshelfViewMode | undefined;
  receipt?: PersistedReceiptProjection<BookshelfViewMode>;
  readFacts?: OperationFacts<BookshelfViewMode>;
}
export class BookshelfViewModeHost {
  static readonly instance = new BookshelfViewModeHost();
  private readonly lane = new AsyncSerialLane();
  private snapshot: BookshelfViewModeSnapshot = { canonical: undefined };
  private generation = 0;
  private resetGeneration = 0;
  constructor(private readonly store: WebDavCredentialStore = WebDavCredentialStore.instance,
    private readonly prepare: () => Promise<void> = (): Promise<void> => ReaderThemeHost.prepareUserChange()) {}

  current(): BookshelfViewModeSnapshot { return this.snapshot; }
  canSave(): boolean { return this.snapshot.receipt?.receipt.confirmation !== 'unknown'; }
  async resetDefaults(owner: ReaderRuntimeOwner): Promise<void> {
    const context = this.store.bookshelfModeContextGeneration();
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(owner) && context === this.store.bookshelfModeContextGeneration();
    // Reset never waits on the view lane: a queued save may itself wait for restore.
    const reset = ++this.resetGeneration;
    await this.store.saveBookshelfViewMode(DEFAULT_BOOKSHELF_VIEW, undefined, undefined, current);
    if (!current() || reset !== this.resetGeneration) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
    this.snapshot = { canonical: DEFAULT_BOOKSHELF_VIEW };
    AppStorage.setOrCreate('readerBookshelfViewMode', DEFAULT_BOOKSHELF_VIEW);
  }
  load(current: () => boolean): Promise<BookshelfViewModeSnapshot | undefined> {
    return this.run(current);
  }
  save(mode: BookshelfViewMode, current: () => boolean): Promise<BookshelfViewModeSnapshot | undefined> {
    return this.run(current, mode);
  }
  reconcile(generation: number, current: () => boolean): Promise<BookshelfViewModeSnapshot | undefined> {
    return this.run(current, undefined, generation);
  }
  private run(current: () => boolean, mode?: BookshelfViewMode, expected?: number): Promise<BookshelfViewModeSnapshot | undefined> {
    const reset = this.resetGeneration;
    return this.lane.enqueue(async (): Promise<BookshelfViewModeSnapshot | undefined> => {
      let owner: ReaderRuntimeOwner;
      try { owner = ReaderRuntimeOwner.current(); } catch (_) { return undefined; }
      const context = this.store.bookshelfModeContextGeneration();
      const owns = (): boolean => ReaderRuntimeOwner.isCurrent(owner) && reset === this.resetGeneration &&
        context === this.store.bookshelfModeContextGeneration();
      const admitted = (): boolean => owns() && current();
      if (!admitted()) return undefined;
      const last = this.snapshot.receipt, read = this.snapshot.readFacts;
      if (mode !== undefined && !this.canSave()) return this.snapshot;
      if (expected !== undefined && ((last?.facts.generation ?? read?.generation) !== expected ||
        !(last?.facts.canRetry ?? read?.canRetry))) return undefined;
      const generation = ++this.generation;
      const evidence = new ReaderWriteEvidence();
      let canonical = this.store.currentBookshelfViewMode() ?? this.snapshot.canonical;
      let error: string | undefined, writeError: string | undefined;
      if (mode !== undefined) {
        try {
          await this.prepare();
          if (!admitted()) return undefined;
          canonical = await this.store.loadBookshelfViewMode();
          if (!admitted()) return undefined;
          await this.store.saveBookshelfViewMode(mode, undefined, evidence, admitted);
          if (evidence.confirmation() === 'confirmed') canonical = mode;
        } catch (fault) { writeError = errorMessageOf(fault); }
      }
      const confirmation = mode === undefined ? last?.receipt.confirmation : evidence.confirmation();
      if (!owns()) {
        if (confirmation === 'unknown' && reset === this.resetGeneration) {
          this.snapshot = { canonical: undefined, receipt: projectPersistedReceipt({ confirmation,
            readback: 'idle', generation, canRetry: true }) };
        }
        return undefined;
      }
      try { canonical = await this.store.loadBookshelfViewMode(false); }
      catch (fault) { error = errorMessageOf(fault); }
      if (!owns()) return undefined;
      const blocked = writeError === 'BOOKSHELF_RESTORE_PENDING' ? writeError : mode === undefined ? last?.facts.blockedReason : undefined;
      this.snapshot = confirmation === undefined ? { canonical,
        readFacts: projectOperationFacts({ phase: error === undefined ? 'succeeded' : 'failed', value: canonical,
          generation, canRetry: error !== undefined, message: error }) } : { canonical, receipt: projectPersistedReceipt({
        confirmation, readback: error === undefined ? 'succeeded' : 'failed', value: canonical, generation,
        refreshError: error, message: writeError, blockedReason: blocked, canRetry: confirmation === 'unknown' || error !== undefined,
      }) };
      return admitted() ? this.snapshot : undefined;
    });
  }
}

export type LocalImportDialogState = 'fileSelection' | 'pickerOpening' | 'importing' | 'result';
export const LOCAL_IMPORT_PRESENTATION_KEY = 'reader.bookshelf.import.presentation.v1';
const MAX_IMPORT_RESULT_ITEMS = 50;
let nextPresentationIdentity: number = 0;

export class LocalImportPresentation {
  state: LocalImportDialogState;
  batch: LocalImportBatch | undefined;
  constructor(state: LocalImportDialogState, batch?: LocalImportBatch) { this.state = state; this.batch = batch; }
}

/** Finite process-local presentation owner; Core remains the import owner.
 * The adapter publishes one atomic string, never a state/batch pair. */
export class LocalImportPresentationOwner {
  private value: LocalImportPresentation | undefined;
  private identity: number = 0;
  private restored: boolean = false;

  current(): LocalImportPresentation | undefined { return this.value; }
  generation(): number { return this.identity; }
  serialized(): string { return this.value === undefined ? '' : JSON.stringify(this.value); }

  restore(serialized: string): void {
    if (this.restored) return;
    this.restored = true;
    const parsed = this.parse(serialized);
    // A new Runtime cannot resume another owner's picker/import task from a
    // UI string. A completed batch is a real result; in-flight presentation
    // becomes a fresh selection, without claiming the old write succeeded.
    this.value = parsed !== undefined && parsed.state !== 'result' ? new LocalImportPresentation('fileSelection') : parsed;
    this.identity = ++nextPresentationIdentity;
  }

  open(): void { this.restored = true; this.identity = ++nextPresentationIdentity; this.value = new LocalImportPresentation('fileSelection'); }
  close(): void { this.restored = true; this.identity = ++nextPresentationIdentity; this.value = undefined; }
  owns(identity: number): boolean { return identity === this.identity && this.value !== undefined; }
  write(identity: number, state: LocalImportDialogState, batch?: LocalImportBatch): boolean {
    if (!this.owns(identity) || (state === 'result' && !this.validBatch(batch))) return false;
    this.value = new LocalImportPresentation(state, state === 'result' ? batch : undefined);
    return true;
  }

  private parse(serialized: string): LocalImportPresentation | undefined {
    if (serialized.length === 0) return undefined;
    try {
      const value = JSON.parse(serialized) as LocalImportPresentation;
      if (value === null) return undefined;
      if (value.state === 'fileSelection' || value.state === 'pickerOpening' || value.state === 'importing')
        return value.batch === undefined ? new LocalImportPresentation(value.state) : undefined;
      return value.state === 'result' && this.validBatch(value.batch) ? new LocalImportPresentation('result', value.batch) : undefined;
    } catch (_) { return undefined; }
  }

  private validBatch(batch: LocalImportBatch | undefined): boolean {
    if (batch === undefined || batch === null || batch.state !== 'completed' || !Number.isSafeInteger(batch.imported) || batch.imported < 0 ||
      !Number.isSafeInteger(batch.failed) || batch.failed < 0 || !Array.isArray(batch.items) ||
      batch.items.length !== batch.imported + batch.failed || batch.items.length > MAX_IMPORT_RESULT_ITEMS) return false;
    let completed = 0;
    for (const item of batch.items) {
      if (item === null || typeof item.fileName !== 'string' || item.fileName.trim().length === 0 ||
        (item.state !== 'success' && item.state !== 'failed')) return false;
      if (item.state === 'success') completed += 1;
    }
    return completed === batch.imported;
  }
}
