import {
  type BookshelfState,
  type BookshelfListParams,
  ReaderCoreGateway,
  type ShelfBook,
  type BookshelfRemoveTarget,
  type ShelfBookUpsert,
} from '../../../app/ReaderCoreGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { registerLibraryActivationCacheReset } from '../../../app/ReaderLibraryActivationRegistry';
import { type OperationFacts, projectOperationFacts } from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { type LocalImportBatch, LocalBookImportGateway, type PendingLocalImportTarget } from './LocalBookImportGateway';
import type { LocalBookPreparation } from '../../../app/ReaderHostRegistry';
import fileIo from '@ohos.file.fs';
import type { BusinessError } from '@ohos.base';
import { replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import {
  matchesLibraryActivation,
  readLibraryActivationState,
  type LibraryActivationFields,
  type ReaderOperationRuntimePort,
} from '../../../common/ReaderRuntimeOwnerPort';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { type JsonObject, ReaderCoreRequestError } from '@reader/core-harmony';
import {
  BookshelfManagementIntentStore,
  type BookshelfOriginalIdentity,
  type BookshelfManagementMutationState,
  type BookshelfManagementIntent,
  isBookshelfRemovalMethod,
  BookshelfManagementGateway,
} from './BookshelfManagementIntentStore';
import { SourceGateway } from '../../source/application/SourceGateway';
import {
  bookshelfSourceDisplayName,
  bookshelfSourceNameNeedsLookup,
  readableBookshelfSourceName,
  type BookshelfNamedSource,
} from '../../../common/BookshelfSourceNameProjection';
import type { RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingEntrySeed } from '../../reading/application/ReadingEntryPreparation';
import { hilog } from '@kit.PerformanceAnalysisKit';
import {
  LocalBookSelectionFailure,
  parsePendingLocalImportTargets,
  READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE,
} from '../../../common/LocalBookImportContracts';
import { BookshelfViewModePreferences } from '../../../app/BookshelfViewModePreferences';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import { DEFAULT_BOOKSHELF_VIEW, type BookshelfViewMode, type BookshelfViewModePort } from '../../../common/BookshelfViewMode.ts';

export type BookshelfFilter = { readingState: string; sourceKind: string; contentKind?: string };
export const BOOKSHELF_PAGE_SIZE = 48;

export type BookshelfDataState =
  | { kind: 'empty'; shelf: BookshelfState; continueReading: undefined }
  | { kind: 'populated'; shelf: BookshelfState; continueReading: ShelfBook | undefined };

interface BookshelfImportOutcome {
  batch: LocalImportBatch;
  receipt: PersistedReceiptProjection<BookshelfDataState>;
}

export interface BookshelfRemovalTarget { sourceId: string; bookId: string; }
export interface BookshelfRemoveOutcome {
  shelf: BookshelfDataState | undefined;
  receipt: PersistedReceiptProjection<BookshelfDataState>;
  cleanupWarning?: string;
}

function shelfKey(book: ShelfBook): string { return JSON.stringify([book.sourceId, book.bookId]); }

export class BookshelfFlowGateway {
  private static readonly metricRevisions = new WeakMap<ReaderRuntimeOwner, Map<string, string>>();
  private static readonly activeMetricMaps = new Set<Map<string, string>>();

  static resetLibraryCaches(): void {
    for (const map of BookshelfFlowGateway.activeMetricMaps) {
      map.clear();
    }
  }
  private readonly owner: ReaderRuntimeOwner;
  private readonly bookshelf: ReaderCoreGateway;
  private readonly filter: BookshelfFilter;
  private readonly background: boolean;
  readonly localImport: LocalBookImportGateway;

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current(),
    filter: BookshelfFilter = { readingState: 'all', sourceKind: 'all' }, background: boolean = false) {
    this.owner = runtimeOwner;
    this.filter = filter;
    this.background = background;
    this.bookshelf = new ReaderCoreGateway(runtimeOwner);
    this.localImport = new LocalBookImportGateway(runtimeOwner);
  }

  async load(isCurrent?: () => boolean): Promise<BookshelfDataState> {
    if (this.filter.readingState === 'all' && this.filter.sourceKind === 'all' && (this.filter.contentKind ?? 'all') === 'all') {
      const shelf = await this.loadFirstPage(isCurrent);
      // A leading ambiguous legacy or manga row needs Core's global summary.
      // Use the page itself when its first candidate proves recorded progress.
      const candidate = shelf.books.find((book: ShelfBook): boolean =>
        book.currentChapterIndex !== undefined || book.readingPosition !== undefined ||
        (book.contentKind === 'manga' && book.lastReadAt !== undefined));
      const proven = candidate?.readingPosition !== undefined || (candidate === undefined && shelf.books.length >= shelf.total);
      return this.classify(shelf, proven ? candidate : await this.bookshelf.loadContinueReading(isCurrent));
    }
    const [shelf, continueReading] = await Promise.all([this.loadFirstPage(isCurrent), this.bookshelf.loadContinueReading(isCurrent)]);
    return this.classify(shelf, continueReading);
  }

  private async loadFirstPage(current?: () => boolean): Promise<BookshelfState> {
    const page = await this.loadPage(0, undefined, false, current);
    if (page.changed) throw new Error('BOOKSHELF_PROJECTION_CHANGED');
    return page;
  }
  private loadPage(offset: number, revision: string | undefined, membershipOnly: boolean, current?: () => boolean): Promise<BookshelfState> {
    const params = this.pageParams(offset, membershipOnly);
    if (revision !== undefined) params.projectionRevision = revision;
    return this.bookshelf.loadBookshelf(params, current, this.background);
  }
  async loadAnchor(anchor: BookshelfRemovalTarget, fallbackOffset: number,
    current: () => boolean): Promise<BookshelfState | undefined> {
    if (!current()) return undefined;
    const params = this.pageParams(fallbackOffset, false);
    params.anchor = anchor;
    const page = await this.bookshelf.loadBookshelf(params, current);
    if (page.changed) throw new Error('BOOKSHELF_PROJECTION_CHANGED');
    return current() ? page : undefined;
  }
  private pageParams(offset: number, membershipOnly: boolean): BookshelfListParams {
    const filter = this.filter, kind = filter.contentKind;
    return { pageProjection: true, membershipOnly, offset, limit: BOOKSHELF_PAGE_SIZE, sortBy: 'lastReadAt',
      sortDirection: 'descending', readingState: membershipOnly ? 'all' : filter.readingState,
      sourceKind: membershipOnly ? 'all' : filter.sourceKind,
      contentKind: !membershipOnly && (kind === 'text' || kind === 'manga') ? kind : 'all' };
  }

  async loadAll(isCurrent: () => boolean, membershipOnly: boolean = false): Promise<BookshelfState | undefined> {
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

  async pageFrom(state: BookshelfDataState, previous: boolean, current: () => boolean): Promise<BookshelfDataState | undefined> {
    const shelf = state.shelf, revision = shelf.projectionRevision, start = shelf.offset ?? 0;
    if (revision === undefined || !current() || (previous ? start === 0 : start + shelf.books.length >= shelf.total))
      return undefined;
    const offset = previous ? Math.max(0, start - BOOKSHELF_PAGE_SIZE) : start + shelf.books.length;
    const page = await this.loadPage(offset, revision, false, current);
    if (!current()) return undefined;
    if (page.changed) return this.load(current);
    const keys = new Set<string>(shelf.books.map(shelfKey));
    if (page.projectionRevision !== revision || page.offset !== offset || page.total !== shelf.total || !page.books.length ||
      page.books.some((book: ShelfBook): boolean => keys.has(shelfKey(book)))) throw new Error('BOOKSHELF_PAGE_INCONSISTENT');
    const combined = previous ? page.books.concat(shelf.books) : shelf.books.concat(page.books);
    const limit = 3 * BOOKSHELF_PAGE_SIZE;
    const drop = Math.ceil(Math.max(0, combined.length - limit) / BOOKSHELF_PAGE_SIZE) * BOOKSHELF_PAGE_SIZE;
    const window: BookshelfState = { books: previous ? combined.slice(0, limit) : combined.slice(drop), total: page.total,
      offset: previous ? offset : start + drop, unfilteredOnlineTotal: page.unfilteredOnlineTotal,
      unfilteredTotal: page.unfilteredTotal, projectionRevision: revision };
    return this.classify(window, state.continueReading);
  }

  async selectionMatches(selection: BookshelfState, current: () => boolean): Promise<boolean | undefined> {
    if (!current()) return undefined;
    const revision = selection.projectionRevision;
    if (revision === undefined) return false;
    const latest = await this.loadPage(0, revision, false, current);
    return current() ? !latest.changed && latest.projectionRevision === revision : undefined;
  }

  async resolveNames(books: ShelfBook[], sources: BookshelfNamedSource[][], current: () => boolean): Promise<ShelfBook[]> {
    const ids = Array.from(new Set(books.filter((book: ShelfBook): boolean =>
      bookshelfSourceNameNeedsLookup(book.sourceId, book.sourceName ?? '')).map((book: ShelfBook): string => book.sourceId)));
    const names = new Map<string, string>();
    if (ids.length > 0 && current()) {
      try {
        const registered = await new SourceGateway(this.owner).loadSourcesForIds(ids, current);
        for (const source of registered) {
          if (readableBookshelfSourceName(source.sourceId, source.name)) names.set(source.sourceId, source.name);
        }
      } catch (error) {
        hilog.warn(0x5244, 'Reader', 'Bookshelf source lookup failed: %{private}s', errorMessageOf(error));
      }
    }
    if (!current()) return books;
    return books.map((book: ShelfBook): ShelfBook => {
      const stored = book.sourceName ?? '';
      if (stored === '书源已移除' || readableBookshelfSourceName(book.sourceId, stored)) return book;
      const name = names.get(book.sourceId) ?? bookshelfSourceDisplayName(book.sourceId, stored, sources);
      if (name === stored) return book;
      const row = JSON.parse(JSON.stringify(book)) as ShelfBook;
      row.sourceName = name;
      return row;
    });
  }

  async backfillLocalMetrics(books: ShelfBook[], revision: string, current: () => boolean): Promise<boolean> {
    let seen = BookshelfFlowGateway.metricRevisions.get(this.owner);
    if (seen === undefined) {
      seen = new Map<string, string>();
      BookshelfFlowGateway.metricRevisions.set(this.owner, seen);
      BookshelfFlowGateway.activeMetricMaps.add(seen);
    }
    let changed = false;
    for (const book of books) {
      if (!current()) break;
      if (book.sourceId !== 'local' || book.contentKind === 'manga' || (book.readProgress ?? -1) >= 0 ||
        (book.readingPosition === undefined && (book.currentChapterTitle?.trim() ?? '') === '') ||
        seen.get(book.bookId) === revision) continue;
      if (seen.size >= 200) {
        const oldest = seen.keys().next();
        if (!oldest.done) seen.delete(oldest.value);
      }
      seen.set(book.bookId, revision);
      try {
        await this.owner.requestBook('local_book.content.metrics', { bookId: book.bookId },
          { shouldCancel: (): boolean => !current() }, 'background');
        changed = true;
      } catch (error) {
        hilog.warn(0x5244, 'Reader', 'Bookshelf book repair skipped damaged item: %{private}s', errorMessageOf(error));
      }
    }
    return changed && current();
  }

  async importPreparedSelections(selections: LocalBookPreparation[], onDispatched: () => void,
    preserveExisting: boolean): Promise<BookshelfImportOutcome> {
    const batch = await this.localImport.importPreparedSelections(selections, onDispatched, preserveExisting);
    const confirmation = batch.items.some(item => item.failure?.code === 'recoveryPending') ? 'unknown' :
      batch.imported > 0 ? 'confirmed' : 'undispatched';
    return { batch, receipt: await this.readback(confirmation) };
  }

  async remove(targets: BookshelfRemovalTarget[], batch: boolean): Promise<BookshelfRemoveOutcome> {
    const evidence = new ReaderWriteEvidence();
    let issue: string | undefined;
    try {
      if (targets.length === 0 || (!batch && targets.length !== 1) || targets.some((item: BookshelfRemovalTarget): boolean =>
        item.sourceId.trim() === '' || item.bookId.trim() === '')) throw new Error('删除书籍身份无效');
      const method = batch ? 'bookshelf.removeBatch' : 'bookshelf.remove';
      const params: JsonObject = batch ? { targets: targets.map((target: BookshelfRemovalTarget): JsonObject =>
        ({ sourceId: target.sourceId, bookId: target.bookId })) } : { sourceId: targets[0].sourceId, bookId: targets[0].bookId };
      const store = BookshelfManagementIntentStore.forRuntime(this.owner);
      const groups = new BookshelfManagementGateway(this.owner, store);
      const current = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner);
      await store.execute(method, params, (actual, original, data): void => groups.qualifyOriginal(actual, original, data), evidence, current);
      const id = store.snapshot().operationId;
      if (id === undefined) throw new Error('删除原操作标识缺失');
      await this.finishRemoval(store, id, current);
    } catch (error) { issue = errorMessageOf(error); }
    const confirmation = evidence.confirmation();
    const receipt = await this.readback(confirmation, undefined, undefined, undefined,
      confirmation === 'confirmed' ? undefined : issue);
    return { shelf: receipt.value, receipt, cleanupWarning: confirmation === 'confirmed' ? issue : undefined };
  }
  async recoverRemoval(current: () => boolean, continuation?: BookshelfOriginalIdentity): Promise<BookshelfManagementMutationState> {
    const store = BookshelfManagementIntentStore.forRuntime(this.owner);
    const groups = new BookshelfManagementGateway(this.owner, store);
    const removal = continuation !== undefined && isBookshelfRemovalMethod(continuation.method) ? continuation : undefined;
    const state = await store.recover((method, params, data) => groups.qualifyOriginal(method, params, data), current, removal);
    if (removal === undefined || state.operationId !== removal.operationId || state.method !== removal.method ||
      state.confirmation !== 'confirmed' || !state.blocked || !state.canContinueOriginal) return state;
    await this.finishRemoval(store, removal.operationId, current);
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

export class BookshelfProjectionSnapshot {
  readonly generation: number;
  readonly filter: BookshelfFilter;
  readonly pageLoading: boolean;
  readonly value?: BookshelfDataState;
  readonly facts?: OperationFacts<BookshelfDataState>;
  readonly books: ShelfBook[];
  constructor(generation: number, filter: BookshelfFilter, pageLoading: boolean,
    value?: BookshelfDataState, facts?: OperationFacts<BookshelfDataState>, books: ShelfBook[] = value?.shelf.books ?? []) {
    this.generation = generation;
    this.filter = filter;
    this.pageLoading = pageLoading;
    this.value = value;
    this.facts = facts;
    this.books = books;
  }

  get revision(): string { return this.value?.shelf.projectionRevision ?? ''; }
  get matchedTotal(): number { return this.value?.shelf.total ?? 0; }
  get offset(): number { return this.value?.shelf.offset ?? 0; }
  get hasOnlineBooks(): boolean { return (this.value?.shelf.unfilteredOnlineTotal ?? 0) > 0; }
  get continueReading(): ShelfBook | undefined { return this.value?.continueReading; }
  get visualAdmitted(): boolean { return this.value?.kind === 'populated'; }
  get coreEmpty(): boolean { return this.value?.kind === 'empty'; }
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
interface CatalogScan { books: ShelfBook[]; binding: BookshelfCatalogBinding; intervalMs: number; }

export class BookshelfCatalogOwner {
  private binding?: BookshelfCatalogBinding = undefined;
  private work?: 'automatic' | 'manual' | 'readback' = undefined;
  private queued?: CatalogScan = undefined;
  private token = 0;
  private registry = -1;
  private readonly failed = new Map<string, number>();
  private readonly view: BookshelfCatalogSnapshot = { generation: 0, manualRunning: false,
    automaticRunning: false, done: 0, total: 0, readbackFailed: false };
  private readonly owner: ReaderRuntimeOwner;
  private readonly ownsRuntime: () => boolean;
  private readonly gateway: (filter: BookshelfFilter, background: boolean) => BookshelfFlowGateway;
  private readonly now: () => number;
  constructor(owner: ReaderRuntimeOwner, ownsRuntime: () => boolean,
    gateway: (filter: BookshelfFilter, background: boolean) => BookshelfFlowGateway, now: () => number = Date.now) {
    this.owner = owner;
    this.ownsRuntime = ownsRuntime;
    this.gateway = gateway;
    this.now = now;
    registerLibraryActivationCacheReset((): void => {
      this.failed.clear();
      this.queued = undefined;
      this.work = undefined;
      this.token += 1;
      const s = this.view;
      s.manualRunning = false;
      s.automaticRunning = false;
      s.done = 0;
      s.total = 0;
      s.readbackFailed = false;
      s.facts = undefined;
      s.seeds = undefined;
      BookshelfFlowGateway.resetLibraryCaches();
      this.emit();
    });
  }

  attach(binding: BookshelfCatalogBinding): boolean {
    if (!this.ownsRuntime() || !binding.current()) return false;
    this.binding = binding;
    this.emit();
    return true;
  }
  detach(identity: string): void { if (this.binding?.identity === identity) this.binding = undefined; }
  private current(binding: BookshelfCatalogBinding): boolean {
    return binding === this.binding && this.ownsRuntime() && binding.current();
  }
  snapshot(): BookshelfCatalogSnapshot {
    const s = this.view;
    return { generation: s.generation, manualRunning: s.manualRunning, automaticRunning: s.automaticRunning,
      done: s.done, total: s.total, readbackFailed: s.readbackFailed, facts: s.facts, seeds: s.seeds };
  }
  private emit(): void {
    const binding = this.binding;
    if (binding !== undefined && this.current(binding)) {
      try { binding.emit(this.snapshot()); } catch (_) { /* Presentation does not change the accepted update. */ }
    }
  }
  automatic(books: ShelfBook[], binding: BookshelfCatalogBinding, intervalMs: number, retried: boolean = false): void {
    if (!this.current(binding) || !binding.automaticAllowed()) return;
    if (this.work === 'automatic') this.queued = { books, binding, intervalMs };
    else if (this.work === undefined) void this.check({ books, binding, intervalMs }, true, retried);
  }
  manual(books: ShelfBook[], binding: BookshelfCatalogBinding, intervalMs: number): void {
    if (!this.current(binding) || this.work === 'manual' || this.work === 'readback') return;
    this.queued = undefined;
    void this.check({ books, binding, intervalMs }, false, false);
    this.owner.bookAcquisitions().visibilityChanged();
  }
  private async check(scan: CatalogScan, automatic: boolean, retried: boolean): Promise<void> {
    const s = this.view, binding = scan.binding, revision = binding.revision(), token = ++this.token;
    const alive = (): boolean => token === this.token && this.current(binding);
    const current = (): boolean => alive() && (!automatic || (binding.automaticAllowed() && revision === binding.revision()));
    const result: BookshelfCatalogProgress = { total: 0, attempted: 0, succeeded: 0, failed: 0, preparationFailed: 0, cancelled: false };
    this.work = automatic ? 'automatic' : 'manual';
    if (!automatic) { s.generation += 1; s.facts = undefined; s.readbackFailed = false; }
    s.manualRunning = !automatic;
    s.automaticRunning = false;
    s.done = 0;
    s.total = 0;
    this.emit();
    let projected = false;
    try {
      const registry = this.owner.bookAcquisitions().sourceRegistryRevision();
      if (registry !== this.registry) { this.registry = registry; this.failed.clear(); }
      const load = revision === '' ? Promise.resolve(undefined) :
        this.gateway({ readingState: 'all', sourceKind: 'all' }, automatic).loadAll(current);
      if (automatic && revision !== '') {
        s.seeds = { owner: this.owner, revision, seeds: load.then((shelf?: BookshelfState): ReadingEntrySeed[] | undefined =>
          shelf?.projectionRevision !== revision ? undefined : shelf.books.filter((book: ShelfBook): boolean =>
            book.contentKind === undefined || book.contentKind === 'text').map((book: ShelfBook): ReadingEntrySeed =>
            ({ sourceId: book.sourceId, bookId: book.bookId }))).catch((): undefined => undefined) };
        this.emit();
      }
      const shelf = await load;
      if (!current() || (revision !== '' && shelf?.projectionRevision !== revision)) return;
      const targets = (shelf?.books ?? scan.books).filter((book: ShelfBook): boolean => {
        if (book.sourceId === 'local') return false;
        return !automatic || (this.now() - (this.failed.get(shelfKey(book)) ?? -Infinity) >= scan.intervalMs &&
          this.now() - (book.lastCheckAt ?? -Infinity) * 1000 >= scan.intervalMs &&
          !this.owner.mangaOfflineProbeProtectsAutomaticCatalog(book.sourceId, book.bookId));
      });
      s.total = result.total = targets.length;
      s.automaticRunning = automatic && targets.length > 0;
      this.emit();
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < targets.length && current()) {
          const book = targets[next++];
          result.attempted += 1;
          try {
            const session = await this.owner.bookAcquisitions().acquireBook({ sourceId: book.sourceId, bookId: book.bookId,
              detailUrl: book.bookId, title: book.title, author: book.author, coverUrl: book.coverUrl,
              intro: book.intro, lastChapter: book.lastChapter },
              { forceRefresh: true, isCurrent: current, canDispatch: current }, automatic ? 'background' : 'foreground');
            result.succeeded += 1;
            this.failed.delete(shelfKey(book));
            if (!automatic && current()) try { await binding.prefetch(session, current); }
            catch (_) { if (current()) result.preparationFailed += 1; }
          } catch (_) {
            if (current()) { result.failed += 1; this.failed.set(shelfKey(book), this.now()); }
          }
          if (current()) { s.done = result.succeeded + result.failed; this.emit(); }
        }
      };
      await Promise.all([worker(), worker()]);
      if (current() && result.total > 0) projected = await this.readback(binding, current);
      result.cancelled = !current();
      if (!automatic && alive()) this.finish(result, !result.cancelled && result.total > 0 && !projected);
    } catch (error) {
      if (alive()) {
        if (automatic) binding.diagnostic(errorMessageOf(error));
        else s.facts = projectOperationFacts({ phase: 'failed', generation: -s.generation, message: '未能读取书架检查目标，请重试' });
      }
    } finally {
      if (token === this.token) {
        const queued = this.queued;
        this.queued = undefined;
        this.work = undefined;
        s.automaticRunning = s.manualRunning = false;
        this.emit();
        if (automatic && queued !== undefined && queued.binding !== binding)
          this.automatic(queued.books, queued.binding, queued.intervalMs);
        else if (automatic && !retried && !projected && revision !== binding.revision())
          this.automatic(queued?.books ?? scan.books, binding, scan.intervalMs, true);
      }
    }
  }
  private finish(result: BookshelfCatalogProgress, readbackFailed: boolean): void {
    this.view.readbackFailed = readbackFailed;
    this.view.facts = projectOperationFacts({ value: result, generation: -this.view.generation, canRetry: readbackFailed,
      phase: readbackFailed ? 'refreshFailed' : result.cancelled || result.failed > 0 || result.preparationFailed > 0 ? 'partial' : 'succeeded',
      message: `检查完成：成功 ${result.succeeded}/${result.total}，失败 ${result.failed}` +
        (result.preparationFailed > 0 ? `；${result.preparationFailed} 本章节预加载未完成` : '') +
        (readbackFailed ? '；刷新失败，保留原书架，可只读刷新' : '') });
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
    const facts = this.view.facts;
    if (this.work !== undefined || !this.current(binding) || !facts?.canRetry || facts.generation !== generation || facts.value === undefined)
      return;
    const token = this.token;
    this.work = 'readback';
    try {
      if (await this.readback(binding, (): boolean => token === this.token && this.current(binding)) && token === this.token) {
        this.finish(facts.value, false);
      }
    } finally {
      if (token === this.token) {
        this.work = undefined;
        this.emit();
      }
    }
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
  importFailureMessage: string;
}

export const EMPTY_BOOKSHELF_OPERATION_SNAPSHOT: BookshelfOperationSnapshot = {
  generation: 0, action: 'remove', filter: {readingState: 'all', sourceKind: 'all'}, busy: false, removalKey: '', batchRemovalBusy: false, reconcileBusy: false,
  receipt: undefined, cleanupWarning: '', importPresentation: undefined, importIdentity: 0, importFailureMessage: '',
};
type BookshelfOperationObserver = (operation?: BookshelfOperationSnapshot, admissions?: BookshelfReadableAdmissionSnapshot[]) => void;
interface BookshelfImportLease { current: () => boolean; canOpenPicker: () => boolean; }
let nextOperationGeneration: number = 0;

interface SavedLocalImportTargetsEnvelope {
  version: 1;
  libraryId?: string;
  writerInstanceId?: string;
  targets: PendingLocalImportTarget[];
}

export class BookshelfOperationOwner {
  private state = JSON.parse(JSON.stringify(EMPTY_BOOKSHELF_OPERATION_SNAPSHOT)) as BookshelfOperationSnapshot;
  private pendingRecovery?: () => Promise<void>;
  private importLease?: BookshelfImportLease;
  private instance = 0;
  private observer?: BookshelfOperationObserver;
  private readonly tasks = new Map<string, ReadableAdmissionTask>();
  private admissionGeneration = 0;
  private pendingImportTargets: PendingLocalImportTarget[] = [];
  private readonly gateway: ReaderCoreGateway;
  private readonly owner: ReaderRuntimeOwner;
  private readonly ledger: BookshelfManagementIntentStore;
  constructor(owner: ReaderRuntimeOwner) {
    this.owner = owner;
    this.ledger = BookshelfManagementIntentStore.forRuntime(owner);
    this.gateway = new ReaderCoreGateway(owner);
    registerLibraryActivationCacheReset((): void => {
      this.pendingRecovery = undefined;
      this.importLease = undefined;
      this.tasks.clear();
      this.pendingImportTargets = [];
      this.admissionGeneration += 1;
      this.state = JSON.parse(JSON.stringify(EMPTY_BOOKSHELF_OPERATION_SNAPSHOT)) as BookshelfOperationSnapshot;
    });
  }

  observe(instance: number, observer: BookshelfOperationObserver): (() => void) | undefined {
    if (!this.active() || !Number.isSafeInteger(instance) || instance < this.instance) return undefined;
    const lease: BookshelfOperationObserver = (operation, admissions): void => observer(operation, admissions);
    this.instance = instance;
    this.observer = lease;
    this.importLease = undefined;
    this.publish(true);
    return (): void => {
      if (this.observer !== lease) return;
      this.observer = undefined;
      this.importLease = undefined;
    };
  }
  current(): BookshelfOperationSnapshot {
    const s = this.state;
    return { generation: s.generation, action: s.action, filter: s.filter, busy: s.busy, removalKey: s.removalKey,
      batchRemovalBusy: s.batchRemovalBusy, reconcileBusy: s.reconcileBusy, receipt: s.receipt, cleanupWarning: s.cleanupWarning,
      removalMutation: s.removalMutation, importPresentation: s.importPresentation, importIdentity: s.importIdentity,
      importFailureMessage: s.importFailureMessage };
  }
  canMutate(): boolean {
    return this.active() && !this.state.busy && !this.state.reconcileBusy &&
      this.state.receipt?.receipt.confirmation !== 'unknown' && !this.ledger.snapshot().blocked;
  }
  private active(current?: () => boolean): boolean {
    try { return ReaderRuntimeOwner.isCurrent(this.owner) && (current?.() ?? true); } catch (_) { return false; }
  }
  presentImport(instance: number, current: () => boolean, canOpenPicker: () => boolean, restored?: string): number | undefined {
    if (!this.isObservedBy(instance) || !this.active(current)) return undefined;
    this.importLease = { current, canOpenPicker };
    if (restored === undefined || this.state.importIdentity === 0) {
      this.state.importIdentity = ++nextPresentationIdentity;
      this.state.importPresentation = restored === undefined ? { state: 'fileSelection' } : restoreImportPresentation(restored);
      this.state.importFailureMessage = '';
    }
    const identity = this.state.importIdentity;
    this.publish();
    return identity;
  }
  closeImport(instance: number): void {
    if (!this.isObservedBy(instance)) return;
    this.importLease = undefined;
    this.state.importIdentity = ++nextPresentationIdentity;
    this.state.importPresentation = undefined;
    this.state.importFailureMessage = '';
    this.publish();
  }
  isObservedBy(instance: number): boolean {
    return this.observer !== undefined && instance === this.instance && this.active();
  }

  async remove(targets: BookshelfRemovalTarget[], batch: boolean, filter: BookshelfFilter, current: () => boolean):
    Promise<BookshelfRemoveOutcome | undefined> {
    if (!this.canMutate() || !this.active(current) || targets.length === 0) return undefined;
    this.begin('remove', filter);
    this.state.removalKey = batch ? '' : JSON.stringify([targets[0].sourceId, targets[0].bookId]);
    this.state.batchRemovalBusy = batch;
    this.publish();
    try {
      const gateway = new BookshelfFlowGateway(this.owner, filter);
      const result = await gateway.remove(targets, batch);
      this.state.removalMutation = this.ledger.snapshot();
      this.state.cleanupWarning = result.cleanupWarning ?? '';
      result.receipt.facts.generation = this.state.generation;
      this.state.receipt = result.receipt;
      return result;
    } finally { this.finish(); }
  }

  async importFiles(filter: BookshelfFilter, admitted: () => boolean, dropped?: string[]): Promise<BookshelfImportOutcome | undefined> {
    if (!this.canMutate() || !this.active(admitted) || this.state.importPresentation?.state !== 'fileSelection') return undefined;
    const opening = this.state.importIdentity;
    const current = (): boolean => this.state.importIdentity === opening && this.state.importPresentation !== undefined &&
      this.active((): boolean => this.importLease?.current() === true);
    const launch = (): boolean => current() && this.active(admitted);
    await this.recoverRemoval(filter, launch);
    if (!this.canMutate() || !launch() || this.state.importPresentation?.state !== 'fileSelection') return undefined;
    this.begin('import', filter);
    this.showImport(dropped === undefined ? 'pickerOpening' : 'importing', '');
    const gateway = new BookshelfFlowGateway(this.owner, filter), evidence = new ReaderWriteEvidence();
    let targets: PendingLocalImportTarget[] = [];
    try {
      const selections = dropped === undefined ?
        await gateway.localImport.selectLocalBookInputs((): boolean => current() && this.active((): boolean => this.importLease?.canOpenPicker() === true)) :
        await gateway.localImport.prepareDroppedBookInputs(dropped, current);
      if (!current()) { await gateway.localImport.releaseUnusedSelections(selections); return undefined; }
      if (selections.length === 0) { this.showImport('fileSelection'); return undefined; }
      for (const selection of selections) {
        if (selection.state === 'failed') continue;
        let existedBeforeImport = false;
        try { existedBeforeImport = await gateway.localImport.hasBookOnShelf(selection.input.bookId); }
        catch (_) { existedBeforeImport = false; }
        targets.push({ bookId: selection.input.bookId, existedBeforeImport });
      }
      this.pendingImportTargets = targets;
      await this.savePendingImportTargets(targets);
      this.showImport('importing');
      const result = await gateway.importPreparedSelections(selections, (): void => evidence.dispatched(), dropped !== undefined);
      result.receipt.facts.generation = this.state.generation;
      this.state.receipt = result.receipt;
      if (result.receipt.receipt.confirmation === 'unknown') {
        const byBookId = new Map<string, PendingLocalImportTarget>(
          targets.map((target: PendingLocalImportTarget): [string, PendingLocalImportTarget] => [target.bookId, target]),
        );
        const matched: PendingLocalImportTarget[] = [];
        for (let index = 0; index < selections.length; index += 1) {
          const selection = selections[index];
          if (selection.state !== 'ready') continue;
          if (result.batch.items[index]?.failure?.code === 'recoveryPending') {
            matched.push(byBookId.get(selection.input.bookId) ?? { bookId: selection.input.bookId, existedBeforeImport: false });
          }
        }
        this.pendingImportTargets = matched;
        if (this.pendingImportTargets.length > 0) {
          await this.savePendingImportTargets(this.pendingImportTargets);
        } else {
          await this.clearPendingImportTargets();
        }
      } else {
        this.pendingImportTargets = [];
        await this.clearPendingImportTargets();
      }
      if (current()) this.showImport(result.batch.state === 'cancelled' ? 'fileSelection' : 'result',
        result.receipt.refreshError ?? '', result.batch);
      return result;
    } catch (error) {
      const unknown = evidence.hasDispatched();
      const message = !unknown && error instanceof LocalBookSelectionFailure ? error.message :
        unknown ? '导入结果待核对；已成功保存的书籍会保留' : '导入未完成，请重试；已成功保存的书籍会保留';
      if (unknown) {
        this.pendingImportTargets = targets;
        await this.savePendingImportTargets(targets);
        this.state.receipt = projectPersistedReceipt({ confirmation: 'unknown', readback: 'idle',
          generation: this.state.generation, canRetry: true, message });
      } else {
        this.pendingImportTargets = [];
        await this.clearPendingImportTargets();
      }
      if (current()) this.showImport('fileSelection', message);
      return undefined;
    } finally { this.finish(); }
  }

  reconcile(generation: number, filter: BookshelfFilter, admitted: () => boolean):
    Promise<PersistedReceiptProjection<BookshelfDataState> | undefined> {
    const s = this.state;
    return generation === s.generation && s.receipt !== undefined && (s.receipt.facts.canRetry || s.removalMutation?.blocked) ?
      this.inspect(filter, admitted, false) : Promise.resolve(undefined);
  }
  async recoverRemoval(filter: BookshelfFilter, admitted: () => boolean): Promise<void> {
    if (this.state.busy || this.state.reconcileBusy) {
      if (this.active(admitted)) {
        this.pendingRecovery = (): Promise<void> => this.recoverRemoval(filter, admitted);
      }
      return;
    }
    await this.inspect(filter, admitted, true);
  }
  continueRemoval(generation: number, filter: BookshelfFilter, admitted: () => boolean):
    Promise<PersistedReceiptProjection<BookshelfDataState> | undefined> {
    const state = this.state.removalMutation;
    return generation === this.state.generation && state?.canContinueOriginal && state.operationId !== undefined &&
      state.method !== undefined && isBookshelfRemovalMethod(state.method) ?
      this.inspect(filter, admitted, false, { operationId: state.operationId, method: state.method }) : Promise.resolve(undefined);
  }
  private async inspect(filter: BookshelfFilter, admitted: () => boolean, cold: boolean, continuation?: BookshelfOriginalIdentity):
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
      let recoveredColdImport = false;
      if (cold || continuation !== undefined || s.action === 'remove') {
        let exact: BookshelfManagementMutationState;
        try { exact = await flow.recoverRemoval(current, continuation); }
        catch (error) {
          hilog.warn(0x5244, 'Reader', 'Bookshelf deletion ledger reconcile fell back: %{private}s', errorMessageOf(error));
          exact = this.ledger.snapshot();
        }
        if (!current()) return undefined;
        s.removalMutation = exact;
        if (isBookshelfRemovalMethod(exact.method) && exact.operationId !== undefined) {
          if (cold && s.action === 'import' && s.receipt?.receipt.confirmation === 'unknown') return undefined;
          original = projectPersistedReceipt({ confirmation: exact.confirmation, readback: 'idle', value: s.receipt?.value,
            generation, canRetry: exact.blocked || exact.confirmation === 'unknown', message: exact.message || undefined });
        } else if (continuation !== undefined || (!cold && s.action === 'remove' && s.receipt?.receipt.confirmation === 'unknown')) {
          original = projectPersistedReceipt({ confirmation: exact.confirmation, readback: 'idle', value: s.receipt?.value,
            generation, canRetry: exact.blocked || exact.confirmation === 'unknown', message: exact.message || undefined });
        } else if (cold) {
          const persistedImport = await this.loadPersistedPendingImportTargets();
          if (!current() || persistedImport.length === 0) return undefined;
          this.pendingImportTargets = persistedImport;
          recoveredColdImport = true;
          original = projectPersistedReceipt({ confirmation: 'unknown', readback: 'idle', value: s.receipt?.value,
            generation, canRetry: true, message: '导入结果待核对；已成功保存的书籍会保留' });
        }
      }
      if (original === undefined) return undefined;
      if ((recoveredColdImport || (!cold && s.action === 'import')) && original.receipt.confirmation === 'unknown') {
        if (this.pendingImportTargets.length === 0) {
          this.pendingImportTargets = await this.loadPersistedPendingImportTargets();
          if (!current()) return undefined;
        }
        if (this.pendingImportTargets.length > 0) {
          const settled = await flow.localImport.reconcilePendingImportDetailed(this.pendingImportTargets, current);
          if (!current()) return undefined;
          if (settled.confirmation !== 'unknown') {
            this.pendingImportTargets = [];
            await this.clearPendingImportTargets();
            original = projectPersistedReceipt({
              confirmation: settled.confirmation,
              readback: 'idle',
              value: s.receipt?.value,
              generation,
              canRetry: false,
              message: settled.confirmation === 'confirmed' ? undefined : '上次导入未写入书架，可重新导入',
            });
          } else if (settled.unresolvedTargets.length > 0 && settled.unresolvedTargets.length < this.pendingImportTargets.length) {
            this.pendingImportTargets = settled.unresolvedTargets;
            await this.savePendingImportTargets(this.pendingImportTargets);
          }
        }
      }
      const read = await flow.reconcile(original, generation, current);
      if (!current()) return undefined;
      if (recoveredColdImport) {
        s.action = 'import';
        s.generation = ++nextOperationGeneration;
      } else if (cold && (s.action !== 'remove' || s.receipt === undefined)) {
        s.action = 'remove';
        s.generation = ++nextOperationGeneration;
      }
      read.facts.generation = s.generation;
      s.filter = filter;
      s.receipt = read;
      if (s.action === 'import') s.importFailureMessage = read.refreshError ?? '';
      return read;
    } finally { s.reconcileBusy = false; this.publish(); this.resumeRecovery(); }
  }

  private pendingImportDirectory(): string | undefined {
    const context = (this.owner as { getUIAbilityContext?: () => { filesDir?: string } | undefined }).getUIAbilityContext?.();
    if (typeof context?.filesDir !== 'string' || context.filesDir.length === 0) return undefined;
    return readerHostFilesDirectory(context.filesDir);
  }
  private pendingImportIntentPath(): string | undefined {
    const dir = this.pendingImportDirectory();
    return dir === undefined ? undefined : `${dir}/${READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE}`;
  }
  private async loadPersistedPendingImportTargets(): Promise<PendingLocalImportTarget[]> {
    const path = this.pendingImportIntentPath();
    if (path === undefined) return [];
    let raw: string;
    try { raw = await fileIo.readText(path); }
    catch (error) {
      if ((error as BusinessError).code === 13900002) return [];
      hilog.warn(0x5244, 'Reader', 'Local import intent read failed: %{private}s', errorMessageOf(error));
      return [];
    }
    const valid = parsePendingLocalImportTargets(raw);
    if (valid === undefined) {
      hilog.warn(0x5244, 'Reader', 'Local import intent parse failed: invalid payload');
      return [];
    }
    const port = this.owner as unknown as ReaderOperationRuntimePort;
    if (port.readLibraryBackupIdentity !== undefined) {
      const activation = await readLibraryActivationState(port);
      if (activation.status !== 'ok') return [];
      try {
        const parsed = JSON.parse(raw) as LibraryActivationFields;
        const saved: LibraryActivationFields = {
          libraryId: typeof parsed.libraryId === 'string' ? parsed.libraryId : undefined,
          writerInstanceId: typeof parsed.writerInstanceId === 'string' ? parsed.writerInstanceId : undefined,
        };
        if (matchesLibraryActivation(saved, activation) !== 'match') return [];
      } catch (_) {
        return [];
      }
    }
    return valid;
  }
  private async savePendingImportTargets(targets: PendingLocalImportTarget[]): Promise<void> {
    const dir = this.pendingImportDirectory();
    const path = this.pendingImportIntentPath();
    if (dir === undefined || path === undefined || targets.length === 0) return;
    try {
      const port = this.owner as unknown as ReaderOperationRuntimePort;
      if (port.readLibraryBackupIdentity !== undefined) {
        const activation = await readLibraryActivationState(port);
        if (activation.status !== 'ok' || activation.identity === undefined) return;
        const envelope: SavedLocalImportTargetsEnvelope = {
          version: 1,
          libraryId: activation.identity.libraryId,
          writerInstanceId: activation.identity.writerInstanceId,
          targets,
        };
        await replaceReaderAtomicSnapshot(path, dir, JSON.stringify(envelope));
        return;
      }
      const envelope: SavedLocalImportTargetsEnvelope = { version: 1, targets };
      await replaceReaderAtomicSnapshot(path, dir, JSON.stringify(envelope));
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Local import intent save failed: %{private}s', errorMessageOf(error));
    }
  }
  private async clearPendingImportTargets(): Promise<void> {
    const path = this.pendingImportIntentPath();
    if (path === undefined) return;
    try { await fileIo.unlink(path); }
    catch (error) {
      if ((error as BusinessError).code !== 13900002) {
        hilog.warn(0x5244, 'Reader', 'Local import intent unlink failed: %{private}s', errorMessageOf(error));
      }
    }
  }

  private begin(action: 'import' | 'remove', filter: BookshelfFilter): void {
    this.state.generation = ++nextOperationGeneration;
    this.pendingImportTargets = [];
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
    this.resumeRecovery();
  }
  private resumeRecovery(): void {
    const next = this.pendingRecovery;
    this.pendingRecovery = undefined;
    void next?.().catch((): void => { /* The current opening owns receipt feedback. */ });
  }
  private showImport(state: LocalImportDialogState, message?: string, batch?: LocalImportBatch): void {
    this.state.importPresentation = { state, batch: state === 'result' ? batch : undefined };
    if (message !== undefined) this.state.importFailureMessage = message;
    this.publish();
  }
  private publish(readable: boolean = false): void {
    const observer = this.observer;
    if (observer === undefined || !this.active()) return;
    try {
      if (readable) observer(undefined, Array.from(this.tasks.values(), (task: ReadableAdmissionTask) => this.view(task)));
      else observer(this.current());
    } catch (_) { /* Presentation does not change accepted operations. */ }
  }

  private inFlight(task: ReadableAdmissionTask): boolean {
    return task.pending || task.cancel === 'active';
  }
  private activeAdmission(task: ReadableAdmissionTask): boolean {
    return this.inFlight(task) || task.cancel === 'uncertain' || task.view.confirmation === 'unknown';
  }
  private view(task: ReadableAdmissionTask): BookshelfReadableAdmissionSnapshot {
    const snapshot = task.view;
    return { key: snapshot.key, generation: snapshot.generation, adding: this.inFlight(task),
      cancelling: task.cancel === 'active', message: snapshot.message, confirmation: snapshot.confirmation,
      membership: snapshot.membership };
  }
  async addReadable(book: ShelfBookUpsert, admitted: () => boolean, completed: (effect: BookshelfReadableAdmissionEffect) => void): Promise<void> {
    const key = book.sourceId + '\u0000' + book.bookId, previous = this.tasks.get(key);
    const current = (): boolean => this.active(admitted);
    if (!current() || book.sourceId === 'local' || (previous !== undefined && this.activeAdmission(previous))) return;
    const limited = Array.from(this.tasks.values()).filter((task: ReadableAdmissionTask): boolean => this.inFlight(task)).length >= 16;
    const view: BookshelfReadableAdmissionSnapshot = { key, generation: ++this.admissionGeneration, adding: !limited,
      cancelling: false, confirmation: 'none', message: limited ? '正在准备的书籍较多，请稍后重试' : '' };
    const task: ReadableAdmissionTask = { view, pending: !limited, cancel: 'idle' };
    this.tasks.set(key, task);
    this.publish(true);
    let duplicate = false;
    try {
      if (current() && !limited) {
        await this.gateway.upsertBook(book);
        view.confirmation = 'confirmed';
        view.membership = true;
      }
    } catch (error) {
      if (task.cancel === 'idle') {
        duplicate = error instanceof ReaderCoreRequestError && error.event.error.code === 'BOOK_ALREADY_ON_SHELF';
        view.confirmation = duplicate ? 'rejected' : 'unknown';
        view.message = duplicate ? '这本书已加入书架，请从书架打开已有书籍后换源。' : `加入书架未完成：${errorMessageOf(error)}`;
      }
    } finally { task.pending = false; this.settle(task, duplicate, current, completed); }
  }
  async cancelReadable(sourceId: string, bookId: string, admitted: () => boolean,
    completed: (effect: BookshelfReadableAdmissionEffect) => void): Promise<void> {
    const task = this.tasks.get(sourceId + '\u0000' + bookId), current = (): boolean => this.active(admitted);
    if (!current() || task === undefined || !this.activeAdmission(task) || task.cancel === 'active' || task.cancel === 'confirmed') return;
    task.cancel = 'active';
    const view = task.view;
    view.generation = ++this.admissionGeneration;
    view.message = '';
    this.publish(true);
    try {
      if (!current()) return;
      await this.owner.bookAcquisitions().cancelReadableBook(sourceId, bookId);
      if (!current()) return;
      view.membership = (await this.gateway.loadShelfBook(sourceId, bookId, current)) !== undefined;
      if (!current()) return;
      task.cancel = 'confirmed';
      if (view.confirmation !== 'confirmed') view.confirmation = 'none';
      view.message = view.membership ? '' : '已取消加入书架';
    } catch (error) { view.message = `取消状态未确认，请重试：${errorMessageOf(error)}`; }
    finally {
      if (task.cancel === 'active') task.cancel = 'uncertain';
      this.settle(task, false, current, completed);
    }
  }
  private settle(task: ReadableAdmissionTask, duplicate: boolean, current: () => boolean,
    completed: (effect: BookshelfReadableAdmissionEffect) => void): void {
    const idle = Array.from(this.tasks.entries()).filter(entry => !this.inFlight(entry[1]));
    for (let index = 0; index < idle.length - 32; index += 1) this.tasks.delete(idle[index][0]);
    this.publish(true);
    if (current()) try { completed({ membership: task.view.membership, duplicate }); } catch (_) { /* Action is settled. */ }
  }
}

export interface BookshelfReadableAdmissionSnapshot {
  key: string;
  generation: number;
  adding: boolean;
  cancelling: boolean;
  message: string;
  confirmation: 'none' | 'confirmed' | 'unknown' | 'rejected';
  membership?: boolean;
}
export const EMPTY_READABLE_ADMISSION: BookshelfReadableAdmissionSnapshot = {
  key: '', generation: 0, adding: false, cancelling: false, message: '', confirmation: 'none',
};
interface ReadableAdmissionTask {
  view: BookshelfReadableAdmissionSnapshot;
  pending: boolean;
  cancel: 'idle' | 'active' | 'uncertain' | 'confirmed';
}
export interface BookshelfReadableAdmissionEffect { membership?: boolean; duplicate: boolean; }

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
  private readonly store: BookshelfViewModePort;
  private readonly prepare: () => Promise<void>;
  constructor(store: BookshelfViewModePort = BookshelfViewModePreferences.instance,
    prepare: () => Promise<void> = (): Promise<void> => ReaderThemeHost.prepareUserChange()) {
    this.store = store;
    this.prepare = prepare;
  }

  async resetDefaults(owner: ReaderRuntimeOwner): Promise<void> {
    const context = this.store.contextGeneration();
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(owner) && context === this.store.contextGeneration();
    // Reset never waits on the view lane: a queued save may itself wait for restore.
    const reset = ++this.resetGeneration;
    await this.store.save(DEFAULT_BOOKSHELF_VIEW, { isCurrent: current });
    if (!current() || reset !== this.resetGeneration) throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
    this.snapshot = { canonical: DEFAULT_BOOKSHELF_VIEW };
    AppStorage.setOrCreate('readerBookshelfViewMode', DEFAULT_BOOKSHELF_VIEW);
  }
  load(current: () => boolean): Promise<BookshelfViewModeSnapshot | undefined> { return this.run(current); }
  save(mode: BookshelfViewMode, current: () => boolean): Promise<BookshelfViewModeSnapshot | undefined> { return this.run(current, mode); }
  reconcile(expected: number, current: () => boolean): Promise<BookshelfViewModeSnapshot | undefined> {
    return this.run(current, undefined, expected);
  }
  private run(current: () => boolean, mode?: BookshelfViewMode, expected?: number): Promise<BookshelfViewModeSnapshot | undefined> {
    const reset = this.resetGeneration;
    return this.lane.enqueue(async (): Promise<BookshelfViewModeSnapshot | undefined> => {
      let owner: ReaderRuntimeOwner;
      try { owner = ReaderRuntimeOwner.current(); } catch (_) { return undefined; }
      const context = this.store.contextGeneration(), last = this.snapshot.receipt;
      const owns = (): boolean => ReaderRuntimeOwner.isCurrent(owner) && reset === this.resetGeneration &&
        context === this.store.contextGeneration();
      const admitted = (): boolean => owns() && current();
      if (!admitted()) return undefined;
      const facts = last?.facts ?? this.snapshot.readFacts;
      if (expected !== undefined && (facts?.generation !== expected || facts.canRetry !== true)) return undefined;
      if (mode !== undefined && last?.receipt.confirmation === 'unknown') return this.snapshot;
      const generation = ++this.generation, evidence = new ReaderWriteEvidence();
      let writeError: string | undefined, readError: string | undefined;
      if (mode !== undefined) {
        try { await this.prepare(); await this.store.save(mode, { observation: evidence, isCurrent: admitted }); }
        catch (error) { writeError = errorMessageOf(error); }
      }
      const confirmation = mode === undefined ? last?.receipt.confirmation : evidence.confirmation();
      let canonical = confirmation === 'confirmed' && mode !== undefined ? mode : this.snapshot.canonical;
      if (owns()) {
        try { canonical = await this.store.load(last === undefined && mode === undefined); }
        catch (error) { readError = errorMessageOf(error); }
      }
      if (!owns() && (confirmation !== 'unknown' || reset !== this.resetGeneration)) return undefined;
      this.snapshot = confirmation === undefined ? { canonical, readFacts: projectOperationFacts({
        phase: readError === undefined ? 'succeeded' : 'failed', value: canonical, generation, canRetry: readError !== undefined, message: readError,
      }) } : { canonical: owns() ? canonical : undefined, receipt: projectPersistedReceipt({
        confirmation, readback: !owns() ? 'idle' : readError === undefined ? 'succeeded' : 'failed',
        value: canonical, generation, refreshError: readError, message: writeError,
        blockedReason: writeError === 'BOOKSHELF_RESTORE_PENDING' ? writeError : mode === undefined ? last?.facts.blockedReason : undefined,
        canRetry: confirmation === 'unknown' || readError !== undefined,
      }) };
      return admitted() ? this.snapshot : undefined;
    });
  }
}

export type LocalImportDialogState = 'fileSelection' | 'pickerOpening' | 'importing' | 'result';
export const LOCAL_IMPORT_PRESENTATION_KEY = 'reader.bookshelf.import.presentation.v1';
let nextPresentationIdentity = 0;

interface LocalImportPresentation {
  state: LocalImportDialogState;
  batch?: LocalImportBatch;
}

function restoreImportPresentation(serialized: string): LocalImportPresentation | undefined {
  if (serialized === '') return undefined;
  try {
    const value = JSON.parse(serialized) as LocalImportPresentation;
    if (value?.state === 'fileSelection' || value?.state === 'pickerOpening' || value?.state === 'importing')
      return value.batch === undefined ? { state: 'fileSelection' } : undefined;
    const batch = value?.batch;
    if (value?.state !== 'result' || batch?.state !== 'completed' || !Number.isSafeInteger(batch.imported) || batch.imported < 0 ||
      !Number.isSafeInteger(batch.failed) || batch.failed < 0 || !Array.isArray(batch.items) ||
      batch.items.length !== batch.imported + batch.failed || batch.items.length > 50) return undefined;
    let succeeded = 0;
    for (const item of batch.items) {
      if (item === null || typeof item.fileName !== 'string' || item.fileName.trim() === '' ||
        (item.state !== 'success' && item.state !== 'failed')) return undefined;
      if (item.state === 'success') succeeded += 1;
    }
    return succeeded === batch.imported ? value : undefined;
  } catch (_) { return undefined; }
}
