import { isPreDispatchReadableAddFailure } from '../../../common/BookRequestTypes';
import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import {
  type BookshelfState,
  type BookshelfListParams,
  ReaderCoreGateway,
  type ShelfBook,
  type ShelfBookUpsert,
} from '../../../app/ReaderCoreGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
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
  type BookshelfOriginalIdentity,
  type BookshelfManagementMutationState,
  isBookshelfRemovalMethod,
  BookshelfManagementGateway,
} from './BookshelfManagementGateway';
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
  BOOKSHELF_DROP_FILE_LIMIT,
  LocalBookSelectionFailure,
  parsePendingLocalImportTargets,
  READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE,
} from '../../../common/LocalBookImportContracts';
import { BookshelfViewModePreferences } from '../../../app/BookshelfViewModePreferences';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import { DEFAULT_BOOKSHELF_VIEW, type BookshelfViewMode, type BookshelfViewModePort } from '../../../common/BookshelfViewMode.ts';
import { ReaderDocumentPickerActivity } from '../../../platform/ReaderDocumentPickerActivity';
import type { BookshelfImportProgress } from '../presentation/BookshelfImportDialogLayout';
export type { BookshelfImportProgress };

export type BookshelfFilter = {
  readingState: string;
  sourceKind: string;
  contentKind?: string;
  group?: string;
  hiddenGroups?: string[];
};
function normalizedHiddenGroups(groups?: string[]): string[] {
  if (groups === undefined || groups.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of groups) {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  out.sort();
  return out;
}
export function sameBookshelfFilter(left: BookshelfFilter, right: BookshelfFilter): boolean {
  if (left.sourceKind !== right.sourceKind || left.readingState !== right.readingState ||
    (left.contentKind ?? 'all') !== (right.contentKind ?? 'all') ||
    (left.group ?? 'all') !== (right.group ?? 'all')) {
    return false;
  }
  const leftHidden = normalizedHiddenGroups(left.hiddenGroups);
  const rightHidden = normalizedHiddenGroups(right.hiddenGroups);
  if (leftHidden.length !== rightHidden.length) return false;
  for (let i = 0; i < leftHidden.length; i += 1) {
    if (leftHidden[i] !== rightHidden[i]) return false;
  }
  return true;
}
export const BOOKSHELF_PAGE_SIZE = 48;
export const BOOKSHELF_GROUPS_REVISION_STORAGE_KEY = 'readerBookshelfGroupsRevision';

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
  mutation?: BookshelfManagementMutationState;
  cleanupWarning?: string;
}

export type PendingImportLoadState =
  | { status: 'loaded'; targets: PendingLocalImportTarget[] }
  | { status: 'absent' }
  | { status: 'unavailable' };

export interface PendingLocalImportReconcilePort {
  read: () => Promise<PendingImportLoadState>;
  narrow: (targets: PendingLocalImportTarget[]) => Promise<void>;
  settle: () => Promise<void>;
}

const PENDING_IMPORT_UNAVAILABLE_MESSAGE = '等待核对：导入核对记录暂不可读，请重试核对';
const PENDING_IMPORT_ABSENT_MESSAGE = '尚未执行：未找到待核对的导入记录，已刷新书架；如书籍未出现可重新导入';
const PENDING_IMPORT_ABSENT_READBACK_FAILED_MESSAGE = '等待核对：书架刷新失败，导入结果仍待核对';
function pendingImportUnresolvedMessage(count: number): string {
  return `等待核对：还有 ${count} 本导入结果待核对，请稍后重试`;
}

function shelfKey(book: ShelfBook): string { return JSON.stringify([book.sourceId, book.bookId]); }

interface LocalMetricBackfillCache {
  revisions: Map<string, string>;
  inFlight: Set<string>;
}

export class BookshelfFlowGateway {
  private static readonly metricRevisions = new WeakMap<ReaderRuntimeOwner, LocalMetricBackfillCache>();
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
    if (this.filter.readingState === 'all' && this.filter.sourceKind === 'all' &&
      (this.filter.contentKind ?? 'all') === 'all' &&
      (this.filter.group ?? 'all') === 'all' &&
      normalizedHiddenGroups(this.filter.hiddenGroups).length === 0) {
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

  private usesHiddenGroupExclusion(): boolean {
    return (this.filter.group ?? 'all') === 'all' && normalizedHiddenGroups(this.filter.hiddenGroups).length > 0;
  }

  private excludeHiddenGroups(books: ShelfBook[]): ShelfBook[] {
    const hidden = new Set<string>(normalizedHiddenGroups(this.filter.hiddenGroups));
    if (hidden.size === 0) return books;
    return books.filter((book: ShelfBook): boolean => !hidden.has((book.group ?? '').trim()));
  }

  private async loadFirstPage(current?: () => boolean): Promise<BookshelfState> {
    if (this.usesHiddenGroupExclusion()) {
      const all = await this.loadAll(current ?? ((): boolean => true), false);
      if (all === undefined) throw new Error('BOOKSHELF_PROJECTION_CHANGED');
      return {
        books: all.books.slice(0, BOOKSHELF_PAGE_SIZE),
        total: all.total,
        offset: 0,
        unfilteredOnlineTotal: all.unfilteredOnlineTotal,
        unfilteredTotal: all.unfilteredTotal,
        projectionRevision: all.projectionRevision,
      };
    }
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
    if (this.usesHiddenGroupExclusion()) {
      const all = await this.loadAll(current, false);
      if (all === undefined) return undefined;
      const idx = all.books.findIndex((row: ShelfBook): boolean => row.sourceId === anchor.sourceId && row.bookId === anchor.bookId);
      const targetOffset = idx >= 0 ? Math.floor(idx / BOOKSHELF_PAGE_SIZE) * BOOKSHELF_PAGE_SIZE :
        Math.max(0, Math.min(fallbackOffset, Math.max(0, all.total - BOOKSHELF_PAGE_SIZE)));
      return {
        books: all.books.slice(targetOffset, targetOffset + BOOKSHELF_PAGE_SIZE),
        total: all.total,
        offset: targetOffset,
        unfilteredOnlineTotal: all.unfilteredOnlineTotal,
        unfilteredTotal: all.unfilteredTotal,
        projectionRevision: all.projectionRevision,
      };
    }
    const params = this.pageParams(fallbackOffset, false);
    params.anchor = anchor;
    const page = await this.bookshelf.loadBookshelf(params, current);
    if (page.changed) throw new Error('BOOKSHELF_PROJECTION_CHANGED');
    return current() ? page : undefined;
  }
  private pageParams(offset: number, membershipOnly: boolean): BookshelfListParams {
    const filter = this.filter, kind = filter.contentKind, group = filter.group ?? 'all';
    const params: BookshelfListParams = { pageProjection: true, membershipOnly, offset, limit: BOOKSHELF_PAGE_SIZE, sortBy: 'lastReadAt',
      sortDirection: 'descending', readingState: membershipOnly ? 'all' : filter.readingState,
      sourceKind: membershipOnly ? 'all' : filter.sourceKind,
      contentKind: !membershipOnly && (kind === 'text' || kind === 'manga') ? kind : 'all' };
    if (!membershipOnly) {
      if (group === 'default') params.hasGroup = false;
      else if (group !== 'all' && group.length > 0) params.group = group;
    }
    return params;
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
        if (snapshot.books.length >= snapshot.total) {
          if (!membershipOnly && this.usesHiddenGroupExclusion()) {
            const visible = this.excludeHiddenGroups(snapshot.books);
            return { ...snapshot, books: visible, total: visible.length };
          }
          return snapshot;
        }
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
    if (this.usesHiddenGroupExclusion()) {
      const all = await this.loadAll(current, false);
      if (!current() || all === undefined) return undefined;
      if (all.projectionRevision !== revision) return this.load(current);
      if (all.total !== shelf.total) return this.load(current);
      const offset = previous ? Math.max(0, start - BOOKSHELF_PAGE_SIZE) : start + shelf.books.length;
      const slice = all.books.slice(offset, offset + BOOKSHELF_PAGE_SIZE);
      if (slice.length === 0) return undefined;
      const combined = previous ? slice.concat(shelf.books) : shelf.books.concat(slice);
      const limit = 3 * BOOKSHELF_PAGE_SIZE;
      const drop = Math.ceil(Math.max(0, combined.length - limit) / BOOKSHELF_PAGE_SIZE) * BOOKSHELF_PAGE_SIZE;
      const window: BookshelfState = { books: previous ? combined.slice(0, limit) : combined.slice(drop), total: all.total,
        offset: previous ? offset : start + drop, unfilteredOnlineTotal: all.unfilteredOnlineTotal,
        unfilteredTotal: all.unfilteredTotal, projectionRevision: revision };
      return this.classify(window, state.continueReading);
    }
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
    let cache = BookshelfFlowGateway.metricRevisions.get(this.owner);
    if (cache === undefined) {
      cache = { revisions: new Map<string, string>(), inFlight: new Set<string>() };
      BookshelfFlowGateway.metricRevisions.set(this.owner, cache);
      const state = cache;
      registerLibraryActivationCacheReset((): void => {
        state.revisions.clear();
        state.inFlight.clear();
      }, this.owner);
    }
    const seen = cache.revisions;
    const inFlight = cache.inFlight;
    let changed = false;
    for (const book of books) {
      if (!current()) break;
      if (book.sourceId !== 'local' || book.contentKind === 'manga' || (book.readProgress ?? -1) >= 0 ||
        (book.readingPosition === undefined && (book.currentChapterTitle?.trim() ?? '') === '') ||
        seen.get(book.bookId) === revision || inFlight.has(book.bookId)) continue;
      let cancelled = false;
      const active = (): boolean => {
        if (cancelled) return false;
        if (!current()) { cancelled = true; return false; }
        return true;
      };
      inFlight.add(book.bookId);
      try {
        await this.owner.requestBook('local_book.content.metrics', { bookId: book.bookId },
          { shouldCancel: (): boolean => !active() }, 'background');
        if (active()) {
          if (seen.size >= 200 && !seen.has(book.bookId)) {
            const oldest = seen.keys().next();
            if (!oldest.done) seen.delete(oldest.value);
          }
          seen.set(book.bookId, revision);
          changed = true;
        }
      } catch (error) {
        hilog.warn(0x5244, 'Reader', 'Bookshelf book repair skipped damaged item: %{private}s', errorMessageOf(error));
      } finally {
        inFlight.delete(book.bookId);
      }
    }
    return changed && current();
  }

  async importPreparedSelections(selections: LocalBookPreparation[], onDispatched: () => void,
    preserveExisting: boolean, onProgress?: (completed: number, total: number) => void,
    onTransactionId?: (bookId: string, transactionId: string) => void | Promise<void>): Promise<BookshelfImportOutcome> {
    const batch = await this.localImport.importPreparedSelections(
      selections, onDispatched, preserveExisting, onProgress, onTransactionId);
    return this.finalizeImportReadback(batch);
  }

  async finalizeImportReadback(batch: LocalImportBatch): Promise<BookshelfImportOutcome> {
    const confirmation = batch.items.some(item => item.failure?.code === 'recoveryPending') ? 'unknown' :
      batch.imported > 0 ? 'confirmed' : 'undispatched';
    return { batch, receipt: await this.readback(confirmation) };
  }

  async remove(targets: BookshelfRemovalTarget[], batch: boolean, current: () => boolean): Promise<BookshelfRemoveOutcome> {
    const evidence = new ReaderWriteEvidence();
    const management = BookshelfManagementGateway.forRuntime(this.owner);
    let original: BookshelfManagementMutationState | undefined;
    let issue: string | undefined;
    try {
      if (targets.length === 0 || (!batch && targets.length !== 1) || targets.some((item: BookshelfRemovalTarget): boolean =>
        item.sourceId.trim() === '' || item.bookId.trim() === '')) throw new Error('删除书籍身份无效');
      const method = batch ? 'bookshelf.removeBatch' : 'bookshelf.remove';
      const params: JsonObject = batch ? { targets: targets.map((target: BookshelfRemovalTarget): JsonObject =>
        ({ sourceId: target.sourceId, bookId: target.bookId })) } : { sourceId: targets[0].sourceId, bookId: targets[0].bookId };
      await management.write(method, params, evidence, current, dispatched => { original = dispatched; });
    } catch (error) { issue = errorMessageOf(error); }
    const confirmation = evidence.confirmation();
    const receipt = await this.readback(confirmation, undefined, undefined, current,
      confirmation === 'confirmed' ? undefined : issue);
    const pending = management.mutationSnapshot('removal');
    const mutation = original !== undefined && pending.operationId === original.operationId ? pending :
      confirmation === 'unknown' ? original : undefined;
    return { shelf: receipt.value, receipt, mutation, cleanupWarning: confirmation === 'confirmed' ? issue : undefined };
  }
  async reconcile(receipt: PersistedReceiptProjection<BookshelfDataState>, generation: number, current?: () => boolean,
    pending?: PendingLocalImportReconcilePort): Promise<PersistedReceiptProjection<BookshelfDataState>> {
    if (pending === undefined || receipt.receipt.confirmation !== 'unknown') {
      return this.readback(receipt.receipt.confirmation, receipt.value, generation, current);
    }
    const state = await pending.read();
    if (state.status === 'unavailable') {
      const original = projectPersistedReceipt({
        confirmation: 'unknown', readback: 'idle', value: receipt.value, generation, canRetry: true,
        message: PENDING_IMPORT_UNAVAILABLE_MESSAGE,
      });
      return this.readback(original.receipt.confirmation, original.value, generation, current, original.facts.message);
    }
    if (state.status === 'absent' || state.targets.length === 0) {
      const probe = await this.readback('unknown', receipt.value, generation, current,
        PENDING_IMPORT_ABSENT_READBACK_FAILED_MESSAGE);
      if (probe.receipt.readback === 'failed') return probe;
      return projectPersistedReceipt({
        confirmation: 'undispatched', readback: 'succeeded', value: probe.value, generation,
        canRetry: false, message: PENDING_IMPORT_ABSENT_MESSAGE,
      });
    }
    const settled = await this.localImport.reconcilePendingImportDetailed(state.targets, current);
    if (settled.confirmation !== 'unknown') {
      await pending.settle();
      return this.readback(settled.confirmation, receipt.value, generation, current,
        settled.confirmation === 'confirmed' ? undefined : '上次导入未写入书架，可重新导入');
    }
    const unresolved = settled.unresolvedTargets.length > 0 ? settled.unresolvedTargets : state.targets;
    if (unresolved.length < state.targets.length) await pending.narrow(unresolved);
    const original = projectPersistedReceipt({
      confirmation: 'unknown', readback: 'idle', value: receipt.value, generation, canRetry: true,
      message: pendingImportUnresolvedMessage(unresolved.length),
    });
    return this.readback(original.receipt.confirmation, original.value, generation, current, original.facts.message);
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
export function bookshelfLibraryClock(revision: string): string {
  return revision.slice(revision.lastIndexOf('/') + 1);
}

export interface BookshelfCatalogSnapshot {
  generation: number;
  manualRunning: boolean;
  automaticRunning: boolean;
  readonly reconciling: boolean;
  done: number;
  total: number;
  readbackFailed: boolean;
  facts?: OperationFacts<BookshelfCatalogProgress>;
  seeds?: BookshelfCatalogSeeds;
}
interface MutableCatalogSnapshot {
  generation: number;
  manualRunning: boolean;
  automaticRunning: boolean;
  reconciling: boolean;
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
  readGeneration?: () => number;
  emit: (snapshot: BookshelfCatalogSnapshot) => void;
  project: (state: BookshelfDataState, filter?: BookshelfFilter) => void;
  prefetch: (session: RemoteReadingSession, current: () => boolean, canDispatch?: () => boolean) => Promise<void>;
  diagnostic: (message: string) => void;
}
interface CatalogScan { books: ShelfBook[]; binding: BookshelfCatalogBinding; intervalMs: number; }

export class BookshelfCatalogOwner {
  private binding?: BookshelfCatalogBinding = undefined;
  private work?: 'automatic' | 'manual' | 'readback' = undefined;
  private queued?: CatalogScan = undefined;
  private token = 0;
  private registry = -1;
  private readbackCutoff?: number = undefined;
  private readonly failed = new Map<string, number>();
  private readonly view: MutableCatalogSnapshot = { generation: 0, manualRunning: false,
    automaticRunning: false, reconciling: false, done: 0, total: 0, readbackFailed: false };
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
      this.retireActiveWork();
      this.readbackCutoff = undefined;
      const s = this.view;
      s.readbackFailed = false;
      s.facts = undefined;
      s.seeds = undefined;
      this.emit();
    }, owner);
  }

  private retireActiveWork(): void {
    this.token += 1;
    this.queued = undefined;
    this.work = undefined;
    const s = this.view;
    s.manualRunning = false;
    s.automaticRunning = false;
    s.reconciling = false;
    s.done = 0;
    s.total = 0;
    readerForegroundWork(this.owner).recheckWaiters();
    this.owner.bookAcquisitions().visibilityChanged();
  }

  attach(binding: BookshelfCatalogBinding): boolean {
    if (!this.ownsRuntime() || !binding.current()) return false;
    if (this.binding !== undefined && this.binding !== binding) this.retireActiveWork();
    this.binding = binding;
    this.emit();
    return true;
  }
  detach(identity: string): void {
    if (this.binding?.identity !== identity) return;
    this.binding = undefined;
    this.retireActiveWork();
  }
  private current(binding: BookshelfCatalogBinding): boolean {
    return binding === this.binding && this.ownsRuntime() && binding.current();
  }
  snapshot(): BookshelfCatalogSnapshot {
    const s = this.view;
    return { generation: s.generation, manualRunning: s.manualRunning, automaticRunning: s.automaticRunning,
      reconciling: s.reconciling, done: s.done, total: s.total, readbackFailed: s.readbackFailed,
      facts: s.facts, seeds: s.seeds };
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
  noteShelfRefreshed(binding: BookshelfCatalogBinding, readGeneration?: number): void {
    if (this.work !== undefined || !this.current(binding) || !this.view.readbackFailed || this.view.facts?.value === undefined) return;
    if (this.readbackCutoff !== undefined && (readGeneration === undefined || readGeneration <= this.readbackCutoff)) return;
    this.finish(this.view.facts.value, false);
    this.emit();
  }
  private async check(scan: CatalogScan, automatic: boolean, retried: boolean): Promise<void> {
    const s = this.view, binding = scan.binding, revision = binding.revision(), token = ++this.token;
    const clock = bookshelfLibraryClock(revision);
    const sameLibrary = (shelf?: BookshelfState): boolean =>
      clock.length > 0 && shelf?.projectionRevision !== undefined &&
      bookshelfLibraryClock(shelf.projectionRevision) === clock;
    const alive = (): boolean => token === this.token && this.current(binding);
    const current = (): boolean => alive() && (!automatic || (binding.automaticAllowed() && revision === binding.revision()));
    const foreground = readerForegroundWork(this.owner);
    let foregroundStopped = false;
    const waitForeground = async (): Promise<boolean> => {
      const ready = await foreground.waitForForeground(current);
      if (!ready) foregroundStopped = true;
      return ready;
    };
    const canDispatch = (): boolean => current() && (automatic || foreground.isForeground());
    const result: BookshelfCatalogProgress = { total: 0, attempted: 0, succeeded: 0, failed: 0, preparationFailed: 0, cancelled: false };
    this.work = automatic ? 'automatic' : 'manual';
    if (!automatic) { s.generation += 1; s.facts = undefined; s.readbackFailed = false; this.readbackCutoff = undefined; }
    s.manualRunning = !automatic;
    s.automaticRunning = false;
    s.reconciling = false;
    s.done = 0;
    s.total = 0;
    this.emit();
    let projected = false;
    try {
      if (!automatic && !await waitForeground()) return;
      const registry = this.owner.bookAcquisitions().sourceRegistryRevision();
      if (registry !== this.registry) { this.registry = registry; this.failed.clear(); }
      const load = revision === '' ? Promise.resolve(undefined) :
        this.gateway({ readingState: 'all', sourceKind: 'all' }, automatic).loadAll(current);
      if (automatic && revision !== '') {
        s.seeds = { owner: this.owner, revision, seeds: load.then((shelf?: BookshelfState): ReadingEntrySeed[] | undefined =>
          !sameLibrary(shelf) ? undefined : shelf!.books.filter((book: ShelfBook): boolean =>
            book.contentKind === undefined || book.contentKind === 'text').map((book: ShelfBook): ReadingEntrySeed =>
            ({ sourceId: book.sourceId, bookId: book.bookId }))).catch((): undefined => undefined) };
        this.emit();
      }
      const shelf = await load;
      if (!current() || (automatic && revision !== '' && !sameLibrary(shelf))) return;
      const targets = (shelf?.books ?? scan.books).filter((book: ShelfBook): boolean => {
        if (book.sourceId === 'local') return false;
        return !automatic || (this.now() - (this.failed.get(shelfKey(book)) ?? -Infinity) >= scan.intervalMs &&
          this.now() - (book.lastCheckAt ?? -Infinity) * 1000 >= scan.intervalMs &&
          this.owner.mangaProbes.network?.protectsAutomaticCatalog(book.sourceId, book.bookId) !== true);
      });
      s.total = result.total = targets.length;
      s.automaticRunning = automatic && targets.length > 0;
      this.emit();
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < targets.length && current()) {
          if (!automatic && !await waitForeground()) return;
          if (next >= targets.length) return;
          const book = targets[next++];
          result.attempted += 1;
          try {
            const session = await this.owner.bookAcquisitions().acquireBook({ sourceId: book.sourceId, bookId: book.bookId,
              detailUrl: book.bookId, title: book.title, author: book.author, coverUrl: book.coverUrl,
              intro: book.intro, lastChapter: book.lastChapter },
              { forceRefresh: true, isCurrent: current, canDispatch }, automatic ? 'background' : 'foreground');
            result.succeeded += 1;
            this.failed.delete(shelfKey(book));
            if (!automatic) {
              while (current() && !foreground.isForeground()) {
                if (!await waitForeground()) break;
              }
              if (canDispatch()) {
                try { await binding.prefetch(session, current, canDispatch); }
                catch (_) { if (current()) result.preparationFailed += 1; }
              }
            }
          } catch (_) {
            if (current()) { result.failed += 1; this.failed.set(shelfKey(book), this.now()); }
          }
          if (current()) { s.done = result.succeeded + result.failed; this.emit(); }
        }
      };
      await Promise.all([worker(), worker()]);
      const readbackCutoff = !automatic ? binding.readGeneration?.() : undefined;
      if (current() && result.total > 0 && (automatic || await waitForeground()))
        projected = await this.readback(binding, current, automatic);
      result.cancelled = !current() || foregroundStopped;
      if (!automatic && alive()) this.finish(result, !result.cancelled && result.total > 0 && !projected, readbackCutoff);
      else if (automatic && projected && alive() && this.view.readbackFailed && this.view.facts?.value !== undefined)
        this.finish(this.view.facts.value, false);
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
  private finish(result: BookshelfCatalogProgress, readbackFailed: boolean, readbackCutoff?: number): void {
    this.view.readbackFailed = readbackFailed;
    this.readbackCutoff = readbackFailed ? readbackCutoff : undefined;
    this.view.facts = projectOperationFacts({ value: result, generation: -this.view.generation, canRetry: readbackFailed,
      phase: readbackFailed ? 'refreshFailed' : result.cancelled || result.failed > 0 || result.preparationFailed > 0 ? 'partial' : 'succeeded',
      message: result.total === 0 ? '没有可检查的在线书籍' :
        `检查完成：成功 ${result.succeeded}/${result.total}，失败 ${result.failed}` +
        (result.preparationFailed > 0 ? `；${result.preparationFailed} 本章节预加载未完成` : '') +
        (readbackFailed ? '；刷新失败，保留原书架，可只读刷新' : '') });
  }
  private async readback(binding: BookshelfCatalogBinding, current: () => boolean,
    background: boolean = false): Promise<boolean> {
    try {
      for (let attempt = 0; attempt < 3 && current(); attempt += 1) {
        const filter = binding.filter();
        const state = await this.gateway(filter, background).load(current);
        if (!current()) return false;
        if (!sameBookshelfFilter(filter, binding.filter())) continue;
        binding.project(state, filter);
        return true;
      }
      return false;
    } catch (_) { return false; }
  }
  async reconcile(generation: number, binding: BookshelfCatalogBinding): Promise<void> {
    const facts = this.view.facts;
    if (this.work === 'manual' || this.work === 'readback' || !this.current(binding) ||
      !facts?.canRetry || facts.generation !== generation || facts.value === undefined)
      return;
    if (this.work === 'automatic') {
      this.queued = undefined;
      this.view.automaticRunning = false;
      this.token += 1;
      this.owner.bookAcquisitions().visibilityChanged();
    }
    const token = ++this.token;
    this.work = 'readback';
    this.view.reconciling = true;
    this.emit();
    try {
      const current = (): boolean => token === this.token && this.current(binding);
      if (await this.readback(binding, current) && current()) {
        this.finish(facts.value, false);
      }
    } finally {
      if (token === this.token) {
        this.work = undefined;
        this.view.reconciling = false;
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
  receipt: undefined, cleanupWarning: '', removalMutation: undefined, importPresentation: undefined, importIdentity: 0, importFailureMessage: '',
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

function newOperationSnapshot(): BookshelfOperationSnapshot {
  return { ...EMPTY_BOOKSHELF_OPERATION_SNAPSHOT, filter: { ...EMPTY_BOOKSHELF_OPERATION_SNAPSHOT.filter } };
}

export class BookshelfOperationOwner {
  private state = newOperationSnapshot();
  private pendingRecovery?: () => Promise<void>;
  private importLease?: BookshelfImportLease;
  private instance = 0;
  private observer?: BookshelfOperationObserver;
  private readonly tasks = new Map<string, ReadableAdmissionTask>();
  private admissionGeneration = 0;
  private pendingImportTargets: PendingLocalImportTarget[] = [];
  private readonly gateway: ReaderCoreGateway;
  private readonly owner: ReaderRuntimeOwner;
  private readonly management: BookshelfManagementGateway;
  private readonly activationCurrent: () => boolean;
  constructor(owner: ReaderRuntimeOwner) {
    this.owner = owner;
    this.activationCurrent = owner.currentLibraryActivationChecker();
    this.management = BookshelfManagementGateway.forRuntime(owner);
    this.gateway = new ReaderCoreGateway(owner);
    const unregister = registerLibraryActivationCacheReset((): void => {
      unregister();
      this.pendingRecovery = undefined;
      this.importLease = undefined;
      this.tasks.clear();
      this.pendingImportTargets = [];
      this.admissionGeneration += 1;
      this.state = newOperationSnapshot();
    }, owner);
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
    return { ...this.state };
  }
  canMutate(): boolean {
    return this.active() && !this.state.busy && !this.state.reconcileBusy &&
      this.state.receipt?.receipt.confirmation !== 'unknown' && !this.management.writesBlocked();
  }
  private active(current?: () => boolean): boolean {
    try { return ReaderRuntimeOwner.isCurrent(this.owner) && this.activationCurrent() && (current?.() ?? true); } catch (_) { return false; }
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
    const importState = this.state.importPresentation?.state;
    if (importState === 'pickerOpening' || importState === 'importing') return;
    this.clearImportPresentation();
  }
  closeImportOnRouteExit(instance: number): void {
    if (!this.isObservedBy(instance)) return;
    this.clearImportPresentation();
  }
  private clearImportPresentation(): void {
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
    const state = this.state;
    const currentRemoval = (): boolean => this.state === state && this.active();
    this.state.removalKey = batch ? '' : JSON.stringify([targets[0].sourceId, targets[0].bookId]);
    this.state.batchRemovalBusy = batch;
    this.publish();
    try {
      const gateway = new BookshelfFlowGateway(this.owner, filter);
      const result = await gateway.remove(targets, batch, currentRemoval);
      const paused = ReaderRuntimeOwner.isCurrent(this.owner) && this.owner.isLibraryReplacementInProgress();
      if (this.state !== state || (!currentRemoval() && !paused)) return undefined;
      this.state.removalMutation = result.mutation;
      this.state.cleanupWarning = result.cleanupWarning ?? '';
      result.receipt.facts.generation = this.state.generation;
      this.state.receipt = result.receipt;
      return currentRemoval() ? result : undefined;
    } finally { if (this.state === state) this.finish(); }
  }

  async importFiles(filter: BookshelfFilter, admitted: () => boolean, dropped?: string[]): Promise<BookshelfImportOutcome | undefined> {
    const opening = this.state.importIdentity;
    const current = (): boolean => this.state.importIdentity === opening && this.state.importPresentation !== undefined &&
      this.active((): boolean => this.importLease?.current() === true);
    const launch = (): boolean => current() && this.active(admitted);
    const canStart = (): boolean => {
      if (!launch() || this.state.importPresentation?.state !== 'fileSelection') return false;
      if (this.canMutate()) return true;
      this.showImport('fileSelection', this.state.busy || this.state.reconcileBusy ? '书架操作仍在处理，请稍候。' :
        '上次书架操作结果待核对，请先刷新书架。');
      return false;
    };
    if (!canStart()) return undefined;
    await this.recoverRemoval(filter, launch);
    if (!canStart()) return undefined;
    this.begin('import', filter);
    const state = this.state;
    const ownsState = (): boolean => this.state === state && this.active();
    const currentImport = (): boolean => ownsState() && current();
    this.showImport(dropped === undefined ? 'pickerOpening' : 'importing', '', undefined,
      dropped === undefined ? { stage: 'picker', completed: 0, total: 0 } : { stage: 'preparing', completed: 0, total: dropped.length });
    const gateway = new BookshelfFlowGateway(this.owner, filter), evidence = new ReaderWriteEvidence();
    let targets: PendingLocalImportTarget[] = [];
    let streamingMode = false;
    const allItems: LocalImportBatch['items'] = [];
    let importedTotal = 0;
    const recoveryPendingTargets: PendingLocalImportTarget[] = [];
    let readbackAttempted = false;
    const persistTransactionId = async (bookId: string, transactionId: string): Promise<void> => {
      if (!ownsState()) {
        throw new Error('local import owner changed before persisting transactionId');
      }
      for (const target of targets) {
        if (target.bookId === bookId) target.transactionId = transactionId;
      }
      if (!ownsState() || !(await this.savePendingImportTargets(targets))) {
        throw new Error('failed to persist local import transactionId');
      }
    };
    const refreshCommittedStreaming = async (unknownMessage: string): Promise<void> => {
      if (!ownsState() || !streamingMode || importedTotal <= 0 || readbackAttempted) return;
      readbackAttempted = true;
      const readback = await gateway.finalizeImportReadback({
        state: 'completed',
        imported: importedTotal,
        failed: allItems.length - importedTotal,
        items: allItems,
      });
      if (!ownsState()) return;
      readback.receipt.facts.generation = state.generation;
      state.receipt = recoveryPendingTargets.length > 0 || targets.length > 0
        ? projectPersistedReceipt({
            confirmation: 'unknown',
            readback: readback.receipt.receipt.readback,
            value: readback.receipt.value,
            generation: state.generation,
            canRetry: true,
            message: unknownMessage,
            refreshError: readback.receipt.refreshError,
          })
        : readback.receipt;
    };
    const pickerState = { sawPending: ReaderDocumentPickerActivity.isPending(), exited: false, released: false };
    const unsubscribePicker = dropped === undefined ? ReaderDocumentPickerActivity.subscribe((): void => {
      if (!currentImport()) return;
      const pending = ReaderDocumentPickerActivity.isPending();
      if (pending) {
        pickerState.sawPending = true;
      } else if (pickerState.sawPending && !pickerState.exited) {
        pickerState.exited = true;
        // Defer one microtask so synchronous empty-selection cancellations resolve directly to fileSelection.
        void Promise.resolve().then((): void => {
          if (currentImport() && !pickerState.released && state.importPresentation?.state === 'pickerOpening') {
            this.showImport('importing', '', undefined, { stage: 'preparing', completed: 0, total: 0 });
          }
        });
      }
    }) : undefined;
    const runImport = async (): Promise<BookshelfImportOutcome | undefined> => {
    try {
      const pipelineBatchSize = 2;
      let uris: string[] | undefined;
      if (dropped !== undefined) {
        if (dropped.length > BOOKSHELF_DROP_FILE_LIMIT) throw new LocalBookSelectionFailure('selectionLimit');
        uris = dropped;
      } else {
        uris = await gateway.localImport.selectLocalBookUris(
          (): boolean => currentImport() && this.active((): boolean => this.importLease?.canOpenPicker() === true),
        );
      }
      if (uris !== undefined) {
        streamingMode = true;
        pickerState.released = true;
        unsubscribePicker?.();
        if (!currentImport()) return undefined;
        if (uris.length === 0) { this.showImport('fileSelection'); return undefined; }
        const totalUris = uris.length;
        let cancelled = false;
        const persistCancelledPending = async (): Promise<void> => {
          if (!ownsState()) return;
          await this.persistPendingImportTargets(recoveryPendingTargets);
          if (ownsState() && recoveryPendingTargets.length > 0) {
            state.receipt = projectPersistedReceipt({
              confirmation: 'unknown',
              readback: 'idle',
              generation: state.generation,
              canRetry: true,
              message: '导入结果待核对；已成功保存的书籍会保留',
            });
          }
        };
        for (let offset = 0; offset < totalUris; offset += pipelineBatchSize) {
          if (!currentImport()) {
            await persistCancelledPending();
            return undefined;
          }
          const chunkUris = uris.slice(offset, offset + pipelineBatchSize);
          this.showImport('importing', '', undefined, { stage: 'preparing', completed: offset, total: totalUris });
          const onPrepared = (done: number): void => {
            if (currentImport() && state.importPresentation?.state === 'importing') {
              this.showImport('importing', undefined, undefined, { stage: 'preparing', completed: offset + done, total: totalUris });
            }
          };
          const chunkSelections = dropped !== undefined
            ? await gateway.localImport.prepareDroppedBookInputs(chunkUris, currentImport, onPrepared)
            : await gateway.localImport.stageSelectedLocalBookBatch(chunkUris, currentImport, onPrepared);
          if (!currentImport()) {
            await gateway.localImport.releaseUnusedSelections(chunkSelections);
            await persistCancelledPending();
            return undefined;
          }
          const chunkTargets: PendingLocalImportTarget[] = [];
          for (const selection of chunkSelections) {
            if (selection.state === 'failed') continue;
            let existedBeforeImport = false;
            let existedBeforeImportUnknown = false;
            try { existedBeforeImport = await gateway.localImport.hasBookOnShelf(selection.input.bookId); }
            catch (_) { existedBeforeImport = false; existedBeforeImportUnknown = true; }
            chunkTargets.push({
              bookId: selection.input.bookId,
              existedBeforeImport,
              ...(existedBeforeImportUnknown ? { existedBeforeImportUnknown: true } : {}),
            });
          }
          if (!currentImport()) {
            await gateway.localImport.releaseUnusedSelections(chunkSelections);
            await persistCancelledPending();
            return undefined;
          }
          targets = recoveryPendingTargets.concat(chunkTargets);
          this.pendingImportTargets = targets;
          if (targets.length > 0 && !(await this.savePendingImportTargets(targets))) {
            await gateway.localImport.releaseUnusedSelections(chunkSelections);
            // Drop un-dispatched chunk targets immediately so a readback error never persists them.
            targets = recoveryPendingTargets.slice();
            await persistCancelledPending();
            await refreshCommittedStreaming('导入结果待核对；已成功保存的书籍会保留');
            const message = importedTotal > 0
              ? `已导入 ${importedTotal} 本，剩余文件未提交，请重试`
              : '导入未完成，请重试；已成功保存的书籍会保留';
            if (currentImport()) this.showImport('fileSelection', message);
            return undefined;
          }
          if (!currentImport()) {
            if (ownsState()) {
              targets = recoveryPendingTargets.slice();
              this.pendingImportTargets = targets;
            }
            await gateway.localImport.releaseUnusedSelections(chunkSelections);
            await persistCancelledPending();
            return undefined;
          }
          this.showImport('importing', '', undefined, { stage: 'importing', completed: offset, total: totalUris });
          const chunkBatch = await gateway.localImport.importPreparedSelections(
            chunkSelections,
            (): void => evidence.dispatched(),
            dropped !== undefined,
            (done: number): void => {
              if (done > 0 && currentImport() && state.importPresentation?.state === 'importing') {
                this.showImport('importing', undefined, undefined, { stage: 'importing', completed: offset + done, total: totalUris });
              }
            },
            persistTransactionId,
          );
          if (!ownsState()) {
            return undefined;
          }
          if (chunkBatch.state === 'cancelled') {
            cancelled = true;
            break;
          }
          const chunkByBookId = new Map<string, PendingLocalImportTarget>(
            chunkTargets.map((target: PendingLocalImportTarget): [string, PendingLocalImportTarget] => [target.bookId, target]),
          );
          for (let index = 0; index < chunkSelections.length; index += 1) {
            const selection = chunkSelections[index];
            const item = chunkBatch.items[index];
            if (item !== undefined) {
              allItems.push(item);
              if (item.state === 'success') importedTotal += 1;
              if (selection.state === 'ready' && item.failure?.code === 'recoveryPending') {
                recoveryPendingTargets.push(
                  chunkByBookId.get(selection.input.bookId) ?? { bookId: selection.input.bookId, existedBeforeImport: false },
                );
              }
            }
          }
          await this.persistPendingImportTargets(recoveryPendingTargets);
          // Drop committed chunk targets immediately so a later staging fault never re-persists them.
          targets = recoveryPendingTargets.slice();
        }
        if (!ownsState()) return undefined;
        const batchState: LocalImportBatch['state'] = cancelled && allItems.length === 0 ? 'cancelled' : 'completed';
        const result = await gateway.finalizeImportReadback({
          state: batchState,
          imported: importedTotal,
          failed: allItems.length - importedTotal,
          items: allItems,
        });
        if (!ownsState()) return undefined;
        result.receipt.facts.generation = state.generation;
        state.receipt = result.receipt;
        await this.persistPendingImportTargets(
          result.receipt.receipt.confirmation === 'unknown' ? recoveryPendingTargets : [],
        );
        if (currentImport()) this.showImport(result.batch.state === 'cancelled' ? 'fileSelection' : 'result',
          result.receipt.refreshError ?? '', result.batch);
        return result;
      }
      const selections = await gateway.localImport.selectLocalBookInputs(
        (): boolean => currentImport() && this.active((): boolean => this.importLease?.canOpenPicker() === true),
      );
      if (!currentImport()) { await gateway.localImport.releaseUnusedSelections(selections); return undefined; }
      if (selections.length === 0) { this.showImport('fileSelection'); return undefined; }
      this.showImport('importing', '', undefined, { stage: 'preparing', completed: 0, total: selections.length });
      for (const selection of selections) {
        if (selection.state === 'failed') continue;
        let existedBeforeImport = false;
        let existedBeforeImportUnknown = false;
        try { existedBeforeImport = await gateway.localImport.hasBookOnShelf(selection.input.bookId); }
        catch (_) { existedBeforeImport = false; existedBeforeImportUnknown = true; }
        targets.push({
          bookId: selection.input.bookId,
          existedBeforeImport,
          ...(existedBeforeImportUnknown ? { existedBeforeImportUnknown: true } : {}),
        });
      }
      if (!currentImport()) { await gateway.localImport.releaseUnusedSelections(selections); return undefined; }
      this.pendingImportTargets = targets;
      await this.savePendingImportTargets(targets);
      if (!currentImport()) {
        if (ownsState()) {
          this.pendingImportTargets = [];
          await this.clearPendingImportTargets();
        }
        await gateway.localImport.releaseUnusedSelections(selections);
        return undefined;
      }
      this.showImport('importing', '', undefined, { stage: 'importing', completed: 0, total: selections.length });
      const result = await gateway.importPreparedSelections(
        selections,
        (): void => evidence.dispatched(),
        false,
        (completed: number, total: number): void => {
          if (currentImport() && state.importPresentation?.state === 'importing') {
            this.showImport('importing', undefined, undefined, { stage: 'importing', completed, total });
          }
        },
        persistTransactionId,
      );
      if (!ownsState()) return undefined;
      result.receipt.facts.generation = state.generation;
      state.receipt = result.receipt;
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
      if (currentImport()) this.showImport(result.batch.state === 'cancelled' ? 'fileSelection' : 'result',
        result.receipt.refreshError ?? '', result.batch);
      return result;
    } catch (error) {
      if (!ownsState()) return undefined;
      const hasUnresolvedTargets = targets.length > 0;
      const unknown = evidence.hasDispatched() && (hasUnresolvedTargets || !streamingMode || importedTotal === 0);
      const message = !unknown && error instanceof LocalBookSelectionFailure
        ? error.message
        : unknown
          ? '导入结果待核对；已成功保存的书籍会保留'
          : (streamingMode && importedTotal > 0
            ? `已导入 ${importedTotal} 本，剩余文件未提交，请重试`
            : '导入未完成，请重试；已成功保存的书籍会保留');
      if (unknown) {
        this.pendingImportTargets = targets;
        await this.savePendingImportTargets(targets);
        if (!ownsState()) return undefined;
        if (streamingMode && importedTotal > 0) {
          await refreshCommittedStreaming(message);
        } else {
          state.receipt = projectPersistedReceipt({ confirmation: 'unknown', readback: 'idle',
            generation: state.generation, canRetry: true, message });
        }
      } else {
        this.pendingImportTargets = [];
        await this.clearPendingImportTargets();
        if (!ownsState()) return undefined;
        if (streamingMode && importedTotal > 0) {
          await refreshCommittedStreaming(message);
        }
      }
      if (currentImport()) this.showImport('fileSelection', message);
      return undefined;
    } finally {
      pickerState.released = true;
      unsubscribePicker?.();
      if (this.state === state) this.finish();
    }
    };
    const track = this.owner.trackLibraryOperation;
    return typeof track === 'function' ? track.call(this.owner, runImport()) : runImport();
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
    const deletion = cold || continuation !== undefined || s.action === 'remove';
    let generation = s.generation;
    const sameScope = (): boolean => this.state === s && s.generation === generation && this.active();
    const current = (): boolean => sameScope() && this.active(admitted);
    s.reconcileBusy = true;
    this.publish();
    try {
      const flow = new BookshelfFlowGateway(this.owner, filter);
      let original = s.receipt;
      let recoveredColdImport = false;
      if (deletion) {
        let exact: BookshelfManagementMutationState;
        try { exact = await this.management.recoverWrites(current, continuation, 'removal',
          s.removalMutation?.blocked ? s.removalMutation.operationId : undefined); }
        catch (error) {
          hilog.warn(0x5244, 'Reader', 'Bookshelf deletion reconciliation failed: %{private}s', errorMessageOf(error));
          exact = this.management.mutationSnapshot('removal');
        }
        if (!sameScope()) return undefined;
        const previous = s.removalMutation;
        const removalNeedsReadback = s.action === 'remove' && s.receipt?.facts.canRetry === true;
        if (isBookshelfRemovalMethod(exact.method) && exact.operationId !== undefined &&
          (!previous?.blocked || (previous.operationId === exact.operationId && previous.method === exact.method))) {
          if (cold && s.action === 'import' && s.receipt?.receipt.confirmation === 'unknown') return undefined;
          if (s.action !== 'remove' || s.receipt === undefined) {
            s.action = 'remove';
            generation = ++nextOperationGeneration;
            s.generation = generation;
          }
          s.removalMutation = exact;
          original = projectPersistedReceipt({ confirmation: exact.confirmation, readback: 'idle', value: s.receipt?.value,
            generation, canRetry: true, message: exact.message || undefined });
          // The receipt belongs to the runtime even if this opening retires during readback.
          s.receipt = original;
        } else if (cold && !removalNeedsReadback && current()) {
          const persistedImport = await this.loadPersistedPendingImportTargets();
          if (!current()) return undefined;
          if (persistedImport.status === 'absent') return undefined;
          if (persistedImport.status === 'loaded' && persistedImport.targets.length === 0) return undefined;
          recoveredColdImport = true;
          if (persistedImport.status === 'loaded') {
            this.pendingImportTargets = persistedImport.targets;
            original = projectPersistedReceipt({ confirmation: 'unknown', readback: 'idle', value: s.receipt?.value,
              generation, canRetry: true, message: '导入结果待核对；已成功保存的书籍会保留' });
          } else {
            this.pendingImportTargets = [];
            original = projectPersistedReceipt({ confirmation: 'unknown', readback: 'idle', value: s.receipt?.value,
              generation, canRetry: true, message: PENDING_IMPORT_UNAVAILABLE_MESSAGE });
          }
        }
      }
      if (original === undefined || !current()) return undefined;
      const reconcilePendingImport = (recoveredColdImport || (!cold && s.action === 'import')) &&
        original.receipt.confirmation === 'unknown';
      const read = reconcilePendingImport ?
        await flow.reconcile(original, generation, current, this.pendingImportReconcilePort()) :
        await flow.reconcile(original, generation, current);
      if (!current()) return undefined;
      if (recoveredColdImport) {
        s.action = 'import';
        s.generation = ++nextOperationGeneration;
      }
      read.facts.generation = s.generation;
      s.filter = filter;
      s.receipt = read;
      if (s.action === 'import') s.importFailureMessage = read.refreshError ?? '';
      return read;
    } finally {
      s.reconcileBusy = false;
      this.publishSettlement(s);
    }
  }

  private pendingImportPaths(): { directory: string; path: string } | undefined {
    const context = (this.owner as { getUIAbilityContext?: () => { filesDir?: string } | undefined }).getUIAbilityContext?.();
    if (typeof context?.filesDir !== 'string' || context.filesDir.length === 0) return undefined;
    const directory = readerHostFilesDirectory(context.filesDir);
    return { directory, path: `${directory}/${READER_BOOKSHELF_LOCAL_IMPORT_INTENT_FILE}` };
  }
  private pendingImportReconcilePort(): PendingLocalImportReconcilePort {
    return {
      read: async (): Promise<PendingImportLoadState> => {
        if (this.pendingImportTargets.length > 0) {
          return { status: 'loaded', targets: this.pendingImportTargets };
        }
        const state = await this.loadPersistedPendingImportTargets();
        if (state.status === 'loaded' && state.targets.length > 0) this.pendingImportTargets = state.targets;
        return state;
      },
      narrow: async (targets: PendingLocalImportTarget[]): Promise<void> => {
        this.pendingImportTargets = targets;
        await this.savePendingImportTargets(targets);
      },
      settle: async (): Promise<void> => {
        this.pendingImportTargets = [];
        await this.clearPendingImportTargets();
      },
    };
  }
  private async loadPersistedPendingImportTargets(): Promise<PendingImportLoadState> {
    const paths = this.pendingImportPaths();
    if (paths === undefined) return { status: 'unavailable' };
    let raw: string;
    try { raw = await fileIo.readText(paths.path); }
    catch (error) {
      if ((error as BusinessError).code === 13900002) return { status: 'absent' };
      hilog.warn(0x5244, 'Reader', 'Local import intent read failed: %{private}s', errorMessageOf(error));
      return { status: 'unavailable' };
    }
    if (raw.trim().length === 0) {
      hilog.warn(0x5244, 'Reader', 'Local import intent parse failed: empty payload');
      return { status: 'unavailable' };
    }
    const valid = parsePendingLocalImportTargets(raw);
    if (valid === undefined) {
      hilog.warn(0x5244, 'Reader', 'Local import intent parse failed: invalid payload');
      return { status: 'unavailable' };
    }
    const port = this.owner as unknown as ReaderOperationRuntimePort;
    if (port.readLibraryBackupIdentity !== undefined) {
      const activation = await readLibraryActivationState(port);
      if (activation.status !== 'ok') return { status: 'unavailable' };
      try {
        const saved = JSON.parse(raw) as LibraryActivationFields;
        if (matchesLibraryActivation(saved, activation) !== 'match') return { status: 'unavailable' };
      } catch (_) {
        return { status: 'unavailable' };
      }
    }
    return { status: 'loaded', targets: valid };
  }
  private async persistPendingImportTargets(targets: PendingLocalImportTarget[]): Promise<void> {
    this.pendingImportTargets = targets;
    if (targets.length > 0) await this.savePendingImportTargets(targets);
    else await this.clearPendingImportTargets();
  }

  private async savePendingImportTargets(targets: PendingLocalImportTarget[]): Promise<boolean> {
    const paths = this.pendingImportPaths();
    if (paths === undefined || targets.length === 0) return false;
    try {
      const envelope: SavedLocalImportTargetsEnvelope = { version: 1, targets };
      const port = this.owner as unknown as ReaderOperationRuntimePort;
      if (port.readLibraryBackupIdentity !== undefined) {
        const activation = await readLibraryActivationState(port);
        if (activation.status !== 'ok' || activation.identity === undefined) {
          hilog.warn(0x5244, 'Reader', 'Local import intent save deferred: library activation unavailable');
          return false;
        }
        envelope.libraryId = activation.identity.libraryId;
        envelope.writerInstanceId = activation.identity.writerInstanceId;
      }
      await replaceReaderAtomicSnapshot(paths.path, paths.directory, JSON.stringify(envelope));
      return true;
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Local import intent save failed: %{private}s', errorMessageOf(error));
      return false;
    }
  }
  private async clearPendingImportTargets(): Promise<void> {
    const path = this.pendingImportPaths()?.path;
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
    this.publishSettlement(this.state);
  }
  private publishSettlement(state: BookshelfOperationSnapshot): void {
    const publish = (): void => {
      if (this.state === state && this.active()) { this.publish(); this.resumeRecovery(); }
    };
    const held = this.owner.libraryReplacementSettled?.();
    if (held !== undefined) void held.then(publish);
    else publish();
  }
  private resumeRecovery(): void {
    const next = this.pendingRecovery;
    this.pendingRecovery = undefined;
    void next?.().catch((): void => { /* The current opening owns receipt feedback. */ });
  }
  private showImport(state: LocalImportDialogState, message?: string, batch?: LocalImportBatch,
    progress?: BookshelfImportProgress): void {
    this.state.importPresentation = { state, batch: state === 'result' ? batch : undefined,
      progress: state === 'pickerOpening' || state === 'importing' ? progress : undefined };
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
      cancelling: task.cancel === 'active', canRetryCancellation: task.cancel === 'uncertain' && !task.pending,
      message: snapshot.message, confirmation: snapshot.confirmation,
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
        const preDispatch = isPreDispatchReadableAddFailure(error);
        view.confirmation = duplicate || preDispatch ? 'rejected' : 'unknown';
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
    // Refresh the just-settled task to the tail before pruning idle tasks so an older retained
    // cancellation that just retried and succeeded is not self-evicted prior to publish().
    if (this.tasks.get(task.view.key) === task) {
      this.tasks.delete(task.view.key);
      this.tasks.set(task.view.key, task);
    }
    // Retain uncertain cancellations and unknown confirmations: their original
    // operation still needs a retry identity and membership readback.
    const idle = Array.from(this.tasks.entries()).filter(entry => !this.activeAdmission(entry[1]));
    for (let index = 0; index < idle.length - 32; index += 1) this.tasks.delete(idle[index][0]);
    this.publish(true);
    if (current()) try { completed({ membership: task.view.membership, duplicate }); } catch (_) { /* Action is settled. */ }
  }
}

export interface BookshelfReadableAdmissionSnapshot {
  canRetryCancellation?: boolean;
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
  private snapshotContextGeneration: number | undefined = undefined;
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
    this.snapshotContextGeneration = context;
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
      const context = this.store.contextGeneration();
      if (this.snapshotContextGeneration !== context) {
        this.snapshot = { canonical: undefined };
        this.snapshotContextGeneration = context;
      }
      const last = this.snapshot.receipt;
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
      if (!owns() && (confirmation !== 'unknown' || reset !== this.resetGeneration || context !== this.store.contextGeneration())) {
        return undefined;
      }
      this.snapshotContextGeneration = context;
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
  progress?: BookshelfImportProgress;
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
