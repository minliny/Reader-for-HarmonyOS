import { BookSearchPageProgress } from '../../../app/library/BookSearchPageProgress';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import type { BookAcquisitionChange } from '../../../common/reading/ReadingFlowTypes';
import { readerSourceCategoryIsReadable } from '../../../common/ReaderSourceCategory';
import { searchBookKey } from '../../../common/SearchContracts';
import {
  SearchGateway, type SearchBook, type SearchCore, type SearchOutcome, type SearchSource, type SearchWorkCompletion,
} from './SearchGateway';

export type SearchContentType = '全部类型' | '小说' | '漫画';

export class SearchReturnState {
  revision: number = 0;
  pageRevision: number = 0;
  keywordDraft: string = '';
  category: string = '全部';
  contentType: SearchContentType = '全部类型';
  shownKeys: string[] = [];
  anchorIndex: number = 0;
  private detailKey: string = '';
  private returnKey: string = '';

  reset(keyword: string = ''): void {
    this.revision += 1;
    this.pageRevision += 1;
    this.keywordDraft = keyword;
    this.category = '全部';
    this.contentType = '全部类型';
    this.shownKeys = [];
    this.anchorIndex = 0;
    this.detailKey = '';
    this.returnKey = '';
  }

  updateShownKeys(keys: string[]): void {
    // A reader already at the top should see the newly promoted match.
    const anchor = this.anchorIndex > 0 ? this.shownKeys[this.anchorIndex] : undefined;
    this.shownKeys = keys;
    this.anchorIndex = anchor === undefined ? 0 : Math.max(0, keys.indexOf(anchor));
  }

  rememberDetailResult(key: string): void { this.detailKey = key; }
  returnFromDetail(): void {
    this.returnKey = this.detailKey;
    this.detailKey = '';
  }
  takeReturningResult(): string {
    const key = this.returnKey;
    this.returnKey = '';
    return key;
  }
}

export interface SearchWriteLease { generation: number; session: number; active: boolean; }
export type SearchReadState = 'loading' | 'ready' | 'failed';
export interface SearchSnapshot {
  kind: 'idle' | 'loading' | 'results' | 'empty' | 'error' | 'sourceLoadError';
  keyword: string;
  results: SearchBook[];
  running: boolean;
  retrying: boolean;
  stopped: boolean;
  scanned: number;
  total: number;
  failedSourceCount: number;
  skippedSourceCount: number;
  hasMore: boolean;
  localFailed: boolean;
  sourcesFailed: boolean;
}

type Sweep = 'initial' | 'retry' | 'viewport';
type SourceAttemptOutcome =
  | { kind: 'ok'; rows: SearchSource[] }
  | { kind: 'err'; error: unknown }
  | { kind: 'superseded' };
export interface SearchFacts {
  generation: number;
  session: number;
  stage?: 'admitted' | 'started' | 'settled';
  phase?: 'started' | 'settled';
  trigger?: 'initial' | 'retry' | 'viewport' | 'empty';
  sourceOrdinal?: number;
  sourceCount?: number;
  requestedPage?: number;
  previousPage?: number;
  attempt?: number;
  sameFailedSource?: boolean;
  outcome?: 'receipt' | 'failed' | 'completed' | 'missing-receipt' | 'ready' | 'noSources' | 'allDisabled';
  addedResultCount?: number;
  receiptState?: 'next' | 'end' | 'unknown';
  receiptReason?: string;
  progressState?: 'ready' | 'end' | 'unknown' | 'satisfied';
  nextPage?: number;
  httpStatus?: number;
  capability?: string;
  completion?: SearchWorkCompletion;
  currentGeneration?: number;
  currentSession?: number;
  queryRevision?: number;
  owner?: number;
  page?: number;
  publicationRevision?: number;
}
export type SearchObserver = (name: string, facts: SearchFacts) => void;

interface SourceCursor {
  source: SearchSource;
  observedVersion?: string;
  ordinal: number;
  progress: BookSearchPageProgress;
  started: boolean;
  failed: boolean;
  skipped: boolean;
}
interface SearchRun {
  keyword: string;
  requestId: string;
  scope?: ReadonlySet<string>;
  cursors?: SourceCursor[];
  books: Map<string, SearchBook>;
  localDone: boolean;
  localFailed: boolean;
  sourcesFailed: boolean;
  stopped: boolean;
  retrying: boolean;
  sourcesStale: boolean;
  pending: number;
  transportFailures: Map<string, number>;
}

const MAX_WORKERS = 8;
const SEARCH_PUBLICATION_MS = 150;
const EMPTY_PAGES_PER_SWEEP = 3;

function ready(cursor: SourceCursor): boolean { return cursor.progress.state === 'ready'; }
function sourceHost(source: SearchSource): string {
  const match = /^https?:\/\/([^/?#]+)/i.exec(source.baseUrl ?? source.sourceId);
  return match === null ? '' : match[1].toLowerCase();
}

/** One search run owns all of its results. A work token also fences retry and stop within the same query. */
export class SearchHost {
  readonly viewState = new SearchReturnState();
  history: string[] = [];
  historyState: SearchReadState = 'loading';
  sourceState: SearchReadState = 'loading';
  private sourceRows: SearchSource[] = [];
  private membership: ShelfBook[] | undefined;
  private gateway: SearchGateway | undefined;
  private run: SearchRun | undefined;
  private session = 0;
  private generation = 0;
  private opened = false;
  private sourceRead: Promise<SearchSource[]> | undefined;
  private sourceSupersede: (() => void) | undefined;
  private sourceToken = 0;
  private sourceError: unknown = undefined;
  private historyToken = 0;
  private sourceRetry = 0;
  private readonly metadataTokens: Map<string, number> = new Map();
  private passWakeups: Set<() => void> = new Set();
  private readonly cooldown: Map<string, number> = new Map();
  private readonly transportCooldowns: Set<string> = new Set();

  private readonly core: () => SearchCore;
  private readonly isVisible: () => boolean;
  private readonly publish: () => void;
  private publicationTimer: number | undefined;
  private publishedHits = false;
  private readonly observe: SearchObserver | undefined;
  private readonly canObserve: () => boolean;
  private readonly inDetail: () => boolean;

  constructor(core: () => SearchCore, visible: () => boolean, changed: () => void,
    observe?: SearchObserver, canObserve: () => boolean = (): boolean => false,
    inDetail: () => boolean = (): boolean => false) {
    this.core = core;
    this.isVisible = visible;
    this.publish = changed;
    this.observe = observe;
    this.canObserve = canObserve;
    this.inDetail = inDetail;
  }

  prepareEntry(): void { this.viewState.reset(); }

  open(): void {
    this.close();
    this.opened = true;
    this.gateway = new SearchGateway(this.core());
    this.sourceRetry = 0;
    this.history = [];
    this.historyState = 'loading';
    void this.readSources(true).catch((): void => {});
    this.refreshHistory();
  }

  close(): void {
    this.opened = false;
    this.session += 1;
    this.sourceToken += 1;
    this.invalidate();
    this.run = undefined;
    this.gateway = undefined;
    const wake = this.sourceSupersede;
    this.sourceRead = undefined;
    this.sourceSupersede = undefined;
    wake?.();
    this.sourceError = undefined;
    this.sourceRows = [];
    this.sourceState = 'loading';
    this.metadataTokens.clear();
  }

  sources(): SearchSource[] { return this.sourceRows; }
  shelfMembership(): ShelfBook[] | undefined { return this.membership; }
  updateShelf(books: ShelfBook[]): void { this.membership = books; this.changed(); }
  clearShelfMembership(): void { this.membership = undefined; this.changed(); }

  visibilityChanged(): void {
    for (const wake of Array.from(this.passWakeups)) wake();
  }
  private wakeScheduler(): void {
    if (!this.opened) return;
    try {
      const core = this.core();
      core?.visibilityChanged?.();
      core?.bookAcquisitions?.()?.visibilityChanged?.();
    } catch (_error) {
      // Retired or detached runtime cores cannot interrupt search state transitions.
    }
  }
  resume(): void {
    if (this.run?.sourcesStale === true || this.sourceRead !== undefined) {
      this.publishNow();
      if (this.sourceRead === undefined && this.run !== undefined && this.run.sourcesStale) {
        if (this.sourceState === 'ready') {
          this.reconcileRunSources(this.run);
          this.visibilityChanged();
          this.wakeScheduler();
          this.publishNow();
        } else if (this.sourceState === 'failed') {
          this.run.sourcesFailed = true;
          this.visibilityChanged();
          this.wakeScheduler();
          this.publishNow();
        }
      }
      return;
    }
    this.visibilityChanged();
    this.wakeScheduler();
    this.publishNow();
  }

  refreshSources(): Promise<void> {
    if (!this.opened) return Promise.resolve();
    if (this.run !== undefined) this.run.sourcesStale = true;
    return this.readSources(true).then((): void => {}, (): void => {});
  }
  refreshHistory(): void {
    const session = this.session, token = ++this.historyToken;
    this.historyState = 'loading';
    this.changed();
    void this.gateway?.loadHistory().then((history): void => {
      if (session !== this.session || token !== this.historyToken) return;
      this.history = history.keywords;
      this.historyState = 'ready';
      this.changed();
    }).catch((): void => {
      if (session !== this.session || token !== this.historyToken) return;
      this.historyState = 'failed';
      this.changed();
    });
  }
  retryHistory(): void { this.refreshHistory(); }
  clearHistory(): void { void this.changeHistory(); }
  deleteHistory(word: string): Promise<void> { return this.changeHistory(word); }
  private async changeHistory(word?: string): Promise<void> {
    const session = this.session, token = ++this.historyToken;
    try {
      if (word === undefined) await this.gateway?.clearHistory();
      else await this.gateway?.deleteHistory(word);
      if (session === this.session && token === this.historyToken) this.refreshHistory();
    } catch (_error) {
      if (session === this.session && token === this.historyToken) {
        this.historyState = 'failed';
        this.changed();
      }
    }
  }

  search(keyword: string, scope?: string[]): void {
    const query = keyword.trim();
    if (query.length === 0 || !this.opened) return;
    this.invalidate();
    this.viewState.reset(query);
    const run: SearchRun = {
      keyword: query, scope: scope === undefined ? undefined : new Set<string>(scope),
      requestId: `search-${Date.now().toString(36)}-${this.session}-${this.generation}`,
      books: new Map<string, SearchBook>(), localDone: scope !== undefined, localFailed: false,
      sourcesFailed: false, stopped: false, retrying: false, sourcesStale: false, pending: 0, transportFailures: new Map<string, number>(),
    };
    this.run = run;
    const session = this.session;
    void this.gateway?.addHistory(query).then((): void => {
      if (session === this.session) this.refreshHistory();
    }).catch((): void => {});
    this.begin(run, 'initial');
  }

  stop(): void {
    const run = this.run;
    this.invalidate();
    if (run !== undefined) {
      run.pending = 0;
      run.stopped = true;
      run.retrying = false;
    }
    this.changed();
  }

  retrySources(): void {
    if (!this.opened || this.sourceState === 'loading') return;
    const attempt = ++this.sourceRetry, session = this.session;
    if (this.canObserve()) this.observe?.('search-source-list-retry',
      { phase: 'started', attempt, session, generation: this.generation });
    void this.readSources(true).then((sources: SearchSource[]): void => {
      if (session !== this.session || !this.canObserve()) return;
      this.observe?.('search-source-list-retry', { phase: 'settled', attempt, session, generation: this.generation,
        sourceCount: sources.length, outcome: sources.length === 0 ? 'noSources' :
          sources.some((source: SearchSource): boolean => source.enabled) ? 'ready' : 'allDisabled' });
    }).catch((): void => {
      if (session === this.session && this.canObserve()) this.observe?.('search-source-list-retry',
        { phase: 'settled', attempt, session, generation: this.generation, outcome: 'failed' });
    });
  }

  retry(): void {
    const run = this.run;
    if (run === undefined || run.retrying) return;
    if (run.pending > 0) {
      const gateway = this.gateway, generation = this.generation;
      if (!run.localFailed || gateway === undefined) return;
      run.pending += 1;
      run.retrying = true;
      const current = (): boolean => this.opened && this.run === run && this.generation === generation;
      void this.readLocal(gateway, run, current).finally((): void => this.finish(run, current));
      this.publishNow();
      return;
    }
    this.invalidate();
    run.pending = 0;
    run.stopped = false;
    run.transportFailures.clear();
    this.clearTransportCooldowns();
    this.begin(run, 'retry');
  }

  clearTransportCooldowns(): void {
    for (const key of this.transportCooldowns) this.cooldown.delete(key);
    this.transportCooldowns.clear();
  }

  needMoreResults(): void {
    const run = this.run;
    if (run === undefined || run.stopped || run.pending > 0 || !this.isVisible() ||
      !run.cursors?.some((cursor: SourceCursor): boolean => ready(cursor) && !cursor.failed && !cursor.skipped)) return;
    this.begin(run, 'viewport');
  }

  refreshCandidates(change: BookAcquisitionChange): void {
    const gateway = this.gateway, run = this.run;
    if (gateway === undefined || change.searchEcho === true) return;
    if (change.reset) this.refreshSources();
    if (run === undefined) return;
    const books: SearchBook[] = [];
    for (const identity of change.identities) {
      const book = run.books.get(searchBookKey(identity.sourceId, identity.bookId));
      if (book !== undefined && book.sourceId !== 'local') books.push(book);
    }
    if (books.length === 0) return;
    const expectedTokens = new Map<string, number>();
    for (const book of books) {
      const bookKey = searchBookKey(book.sourceId, book.bookId);
      const nextToken = (this.metadataTokens.get(bookKey) ?? 0) + 1;
      this.metadataTokens.set(bookKey, nextToken);
      expectedTokens.set(bookKey, nextToken);
    }
    const isCurrentBook = (book: SearchBook): boolean => {
      const bookKey = searchBookKey(book.sourceId, book.bookId);
      return this.run === run && this.metadataTokens.get(bookKey) === expectedTokens.get(bookKey);
    };
    const current = (): boolean => this.run === run && books.some(isCurrentBook);
    void this.readCandidates(gateway, run, books, expectedTokens, current);
  }

  private async readCandidates(gateway: SearchGateway, run: SearchRun, books: SearchBook[],
    expectedTokens: Map<string, number>, current: () => boolean): Promise<void> {
    for (let start = 0; start < books.length && current(); start += 128) {
      try {
        const admitted = books.slice(start, start + 128).filter((book: SearchBook): boolean => {
          const bookKey = searchBookKey(book.sourceId, book.bookId);
          return this.run === run && this.metadataTokens.get(bookKey) === expectedTokens.get(bookKey);
        });
        if (admitted.length === 0) continue;
        const updates = await gateway.refreshAdmitted(admitted, current);
        if (!current()) return;
        const original = new Map<string, SearchBook>();
        for (const book of admitted) original.set(searchBookKey(book.sourceId, book.bookId), book);
        let applied = false;
        for (const book of updates) {
          const key = searchBookKey(book.sourceId, book.bookId);
          if (this.metadataTokens.get(key) === expectedTokens.get(key) && run.books.get(key) === original.get(key)) {
            run.books.set(key, book);
            applied = true;
          }
        }
        if (applied) this.changed();
      } catch (_error) {
        // Optional acquisition facts cannot replace a live query result on error.
      }
    }
  }

  isRunning(): boolean { return (this.run?.pending ?? 0) > 0; }

  observeWriteLease(): SearchWriteLease {
    return { generation: this.generation, session: this.session, active: this.opened && this.isRunning() };
  }

  presentation(): SearchSnapshot {
    const run = this.run;
    const cursors = run?.cursors ?? [];
    const running = this.isRunning(), results = run === undefined ? [] : Array.from(run.books.values());
    const failedSourceCount = cursors.filter((cursor: SourceCursor): boolean => cursor.failed).length;
    const scanned = cursors.filter((cursor: SourceCursor): boolean => cursor.started).length;
    const skippedSourceCount = cursors.filter((cursor: SourceCursor): boolean => cursor.skipped).length;
    const kind: SearchSnapshot['kind'] = run === undefined ? (this.sourceState === 'failed' ? 'sourceLoadError' : 'idle') :
      results.length > 0 ? 'results' : running ? 'loading' :
      (run.localFailed || run.sourcesFailed || failedSourceCount > 0 || skippedSourceCount > 0) ? 'error' : 'empty';
    return { kind, keyword: run?.keyword ?? '', results, running, retrying: run?.retrying ?? false, stopped: run?.stopped ?? false,
      scanned, total: cursors.length, failedSourceCount, skippedSourceCount,
      hasMore: cursors.some((cursor: SourceCursor): boolean => ready(cursor) && !cursor.failed && !cursor.skipped),
      localFailed: run?.localFailed ?? false,
      sourcesFailed: run?.sourcesFailed ?? (this.sourceState === 'failed') };
  }

  private cancelPublication(): void {
    if (this.publicationTimer !== undefined) clearTimeout(this.publicationTimer);
    this.publicationTimer = undefined;
  }

  private publishNow(): void {
    this.cancelPublication();
    this.publishedHits = (this.run?.books.size ?? 0) > 0;
    try { this.publish(); } catch (_error) { /* A retired observer cannot interrupt a search. */ }
  }

  // Merge notifications only. Source receipts, progress and candidate updates remain live.
  private changed(): void {
    const run = this.run;
    if (run === undefined || run.pending === 0 || (!this.publishedHits && run.books.size > 0)) {
      this.publishNow();
      return;
    }
    if (this.publicationTimer !== undefined) return;
    const timer = setTimeout((): void => {
      if (this.publicationTimer !== timer || this.run !== run) return;
      this.publicationTimer = undefined;
      this.publishNow();
    }, SEARCH_PUBLICATION_MS);
    this.publicationTimer = timer;
  }

  private invalidate(): void {
    this.cancelPublication();
    this.generation += 1;
    this.visibilityChanged();
    this.wakeScheduler();
  }

  private settledCurrentSources(): SearchSource[] | undefined {
    if (this.sourceRead !== undefined) return undefined;
    if (this.sourceState === 'ready') return this.sourceRows;
    if (this.sourceState === 'failed') throw this.sourceError ?? new Error('source list failed');
    return undefined;
  }

  private readSources(force: boolean): Promise<SearchSource[]> {
    const gateway = this.gateway;
    if (!this.opened || gateway === undefined) return Promise.resolve([]);
    if (!force && this.sourceRead !== undefined) return this.sourceRead;
    if (!force && this.sourceState === 'ready') return Promise.resolve(this.sourceRows);

    const session = this.session;
    const token = ++this.sourceToken;
    const previousSupersede = this.sourceSupersede;
    let resolveSuperseded: () => void = (): void => {};
    const superseded = new Promise<void>((resolve): void => { resolveSuperseded = resolve; });

    this.sourceState = 'loading';
    this.sourceError = undefined;
    const pending = gateway.loadSources();
    void pending.catch((): void => {});

    const tracked = (async (): Promise<SearchSource[]> => {
      const outcome = await Promise.race<SourceAttemptOutcome>([
        pending.then(
          (rows: SearchSource[]): SourceAttemptOutcome => ({ kind: 'ok', rows }),
          (error: unknown): SourceAttemptOutcome => ({ kind: 'err', error }),
        ),
        superseded.then((): SourceAttemptOutcome => ({ kind: 'superseded' })),
      ]);
      if (!this.opened || session !== this.session) return [];
      if (outcome.kind === 'superseded' || token !== this.sourceToken) {
        if (this.sourceRead !== undefined) return this.sourceRead;
        return this.settledCurrentSources() ?? [];
      }
      if (outcome.kind === 'ok') {
        this.sourceRows = outcome.rows;
        this.sourceState = 'ready';
        this.sourceError = undefined;
        this.sourceRead = undefined;
        this.sourceSupersede = undefined;
        let published = false;
        if (this.run !== undefined) {
          if (this.run.cursors !== undefined) published = this.reconcileRunSources(this.run);
          else this.run.sourcesStale = true;
        }
        this.visibilityChanged();
        this.wakeScheduler();
        if (!published) this.changed();
        return outcome.rows;
      }
      this.sourceState = 'failed';
      this.sourceError = outcome.error;
      this.sourceRead = undefined;
      this.sourceSupersede = undefined;
      if (this.run !== undefined && this.run.cursors !== undefined && this.run.sourcesStale) {
        this.run.sourcesFailed = true;
      }
      this.visibilityChanged();
      this.wakeScheduler();
      this.changed();
      throw outcome.error;
    })();

    this.sourceRead = tracked;
    this.sourceSupersede = resolveSuperseded;
    previousSupersede?.();
    this.changed();
    return tracked;
  }

  private begin(run: SearchRun, sweep: Sweep): void {
    const gateway = this.gateway;
    if (gateway === undefined) return;
    const generation = this.generation, session = this.session;
    const current = (): boolean => this.opened && this.run === run && this.generation === generation;
    if (sweep === 'retry') {
      if (run.cursors !== undefined && run.books.size === 0 &&
        !run.cursors.some((cursor: SourceCursor): boolean => cursor.failed || cursor.skipped) &&
        !run.cursors.some((cursor: SourceCursor): boolean => ready(cursor))) {
        run.cursors = undefined;
        run.localDone = run.scope !== undefined;
      }
    }
    const refreshCursors = run.cursors === undefined || run.sourcesStale;
    run.retrying = sweep === 'retry';
    run.pending = 1;
    this.publishNow();
    const online = async (): Promise<void> => {
      try {
        if (refreshCursors) {
          await this.readSources(sweep === 'retry');
          while (current() && this.sourceRead !== undefined) {
            await this.readSources(false);
          }
          if (!current()) return;
          if (this.sourceState !== 'ready') throw this.sourceError ?? new Error('source list failed');
          if (run.cursors === undefined || run.sourcesStale) this.reconcileRunSources(run);
        }
        await this.searchPages(gateway, run, sweep, generation, session, current);
      } catch (_error) {
        if (current()) run.sourcesFailed = true;
      }
    };
    const local = sweep === 'viewport' || run.localDone ? Promise.resolve() : this.readLocal(gateway, run, current);
    void Promise.all([local, online()]).finally((): void => this.finish(run, current));
  }

  private async readLocal(gateway: SearchGateway, run: SearchRun, current: () => boolean): Promise<void> {
    run.localFailed = false;
    try {
      const books = await gateway.searchLocalBooks(run.keyword, run.requestId, current);
      if (!current()) return;
      this.admit(run, books);
      run.localDone = true;
    } catch (_error) {
      if (current()) run.localFailed = true;
    } finally {
      if (current()) this.changed();
    }
  }

  private finish(run: SearchRun, current: () => boolean): void {
    if (!current()) return;
    run.pending = Math.max(0, run.pending - 1);
    if (run.pending === 0) run.retrying = false;
    this.changed();
  }

  private eligibleSources(run: SearchRun): SearchSource[] {
    return this.sourceRows.filter((source: SearchSource): boolean => source.enabled &&
      readerSourceCategoryIsReadable(source.category) &&
      (run.scope === undefined || run.scope.has(source.sourceId)));
  }

  // Reconciliation assigns each eligible cursor its current slot. A replacement
  // with the same ID but no version must not inherit the old cursor's work.
  private ownsCursor(run: SearchRun, cursor: SourceCursor, expectedSource: SearchSource): boolean {
    return run.cursors?.[cursor.ordinal] === cursor &&
      cursor.source.sourceId === expectedSource.sourceId &&
      cursor.source.sourceVersion === expectedSource.sourceVersion;
  }

  private isCursorActive(run: SearchRun, cursor: SourceCursor, expectedSource: SearchSource): boolean {
    return !run.sourcesStale && !run.sourcesFailed && this.sourceState === 'ready' &&
      this.sourceRead === undefined && this.ownsCursor(run, cursor, expectedSource);
  }

  private reconcileRunSources(run: SearchRun): boolean {
    const eligible = this.eligibleSources(run);
    const previousCursors = run.cursors;
    let pruned = false;
    if (previousCursors !== undefined) {
      const eligibleById = new Map<string, SearchSource>(
        eligible.map((source: SearchSource): [string, SearchSource] => [source.sourceId, source]));
      const previousById = new Map<string, SourceCursor>(
        previousCursors.map((cursor: SourceCursor): [string, SourceCursor] => [cursor.source.sourceId, cursor]));
      for (const [key, book] of Array.from(run.books.entries())) {
        if (book.sourceId === 'local') continue;
        const nextSource = eligibleById.get(book.sourceId);
        const previousCursor = previousById.get(book.sourceId);
        if (nextSource === undefined ||
          previousCursor === undefined ||
          previousCursor.source.sourceVersion === undefined ||
          nextSource.sourceVersion !== previousCursor.source.sourceVersion) {
          run.books.delete(key);
          pruned = true;
        }
      }
      run.cursors = eligible.map((source: SearchSource, ordinal: number): SourceCursor => {
        const previous = previousById.get(source.sourceId);
        if (previous !== undefined && previous.source.sourceVersion !== undefined &&
          previous.source.sourceVersion === source.sourceVersion) {
          previous.source = source;
          previous.ordinal = ordinal;
          return previous;
        }
        return { source, ordinal, progress: new BookSearchPageProgress(), started: false, failed: false, skipped: false };
      });
    } else {
      run.cursors = eligible.map((source: SearchSource, ordinal: number): SourceCursor =>
        ({ source, ordinal, progress: new BookSearchPageProgress(), started: false, failed: false, skipped: false }));
    }
    run.sourcesFailed = false;
    run.sourcesStale = false;
    const cursorsChanged = previousCursors !== undefined &&
      (previousCursors.length !== run.cursors.length ||
        run.cursors.some((cursor: SourceCursor, index: number): boolean => previousCursors[index] !== cursor));
    if (pruned || cursorsChanged) {
      this.publishNow();
      return true;
    }
    return false;
  }

  private async awaitSourceSync(run: SearchRun, current: () => boolean): Promise<boolean> {
    while (current()) {
      if (this.sourceRead !== undefined) {
        try { await this.sourceRead; } catch (_error) { /* Handled via sourceState below. */ }
        continue;
      }
      if (!run.sourcesStale) return this.sourceState === 'ready' && !run.sourcesFailed;
      if (this.sourceState === 'ready') {
        this.reconcileRunSources(run);
        continue;
      }
      if (this.sourceState === 'failed') {
        run.sourcesFailed = true;
        return false;
      }
      try { await this.readSources(false); } catch (_error) { /* Handled on next iteration. */ }
    }
    return false;
  }

  private async searchPages(gateway: SearchGateway, run: SearchRun, sweep: Sweep,
    generation: number, session: number, current: () => boolean): Promise<void> {
    const failed = new Set<SourceCursor>();
    const retryTargets: Set<SourceCursor> | undefined = sweep === 'retry' ? new Set<SourceCursor>() : undefined;
    for (const cursor of run.cursors ?? []) {
      if (cursor.failed) failed.add(cursor);
      if (retryTargets !== undefined && ready(cursor) && (cursor.failed || cursor.skipped || !cursor.started)) {
        retryTargets.add(cursor);
      }
    }
    if (retryTargets !== undefined) {
      if (retryTargets.size === 0 && run.books.size > 0) return;
      for (const cursor of retryTargets) { cursor.failed = false; cursor.skipped = false; }
    }
    const isEligibleInPass = (cursor: SourceCursor, attempted: Set<SourceCursor>): boolean => {
      if (!ready(cursor) || cursor.failed || cursor.skipped || attempted.has(cursor)) return false;
      return retryTargets === undefined || retryTargets.size === 0 || retryTargets.has(cursor) || !cursor.started;
    };
    for (let pass = 0; pass < EMPTY_PAGES_PER_SWEEP && current(); pass += 1) {
      const attempted = new Set<SourceCursor>();
      let nextScanIndex = 0;
      let observedCursors: SourceCursor[] | undefined = run.cursors;
      const peekNextCursor = (): SourceCursor | undefined => {
        // Reconciliation always publishes a new array. Revisit its order, but
        // keep the attempts of surviving cursor objects for this pass.
        const activeList: SourceCursor[] = run.cursors ?? [];
        if (observedCursors !== activeList) {
          nextScanIndex = 0;
          observedCursors = activeList;
        }
        while (nextScanIndex < activeList.length && !isEligibleInPass(activeList[nextScanIndex], attempted)) {
          nextScanIndex += 1;
        }
        return nextScanIndex < activeList.length ? activeList[nextScanIndex] : undefined;
      };
      if (peekNextCursor() === undefined && !run.sourcesStale && this.sourceRead === undefined) return;
      let dispatchedInPass = 0;
      const pickNextCursor = (): SourceCursor | undefined => {
        const cursor = peekNextCursor();
        if (cursor === undefined) return undefined;
        nextScanIndex += 1;
        attempted.add(cursor);
        dispatchedInPass += 1;
        return cursor;
      };
      const runCursor = async (cursor: SourceCursor): Promise<void> => {
        const expectedSource = cursor.source;
        const page = cursor.progress.page, continued = page > 1;
        const trigger = sweep === 'viewport' ? 'viewport' : sweep === 'retry' ? 'retry' : continued ? 'empty' : 'initial';
        const lease: SearchWriteLease = { generation, session, active: true };
        const facts: SearchFacts = { generation, session, trigger, requestedPage: page,
          previousPage: page - 1, sourceOrdinal: cursor.ordinal + 1, sourceCount: (run.cursors ?? []).length,
          sameFailedSource: failed.has(cursor) };
        const event = continued && sweep !== 'retry' ? 'search-continuation-page' : 'search-online-attempt';
        facts.stage = event === 'search-continuation-page' ? 'admitted' : 'started';
        if (this.canObserve()) this.observe?.(event, facts);
        let suspendedForDetail = false;
        const sourceCurrent = (): boolean => {
          if (this.inDetail()) suspendedForDetail = true;
          return !suspendedForDetail &&
            current() &&
            !run.sourcesFailed &&
            this.sourceState !== 'failed' &&
            this.ownsCursor(run, cursor, expectedSource) &&
            (run.sourcesStale || this.sourceRead !== undefined || this.sourceState === 'ready');
        };
        const canDispatch = (): boolean =>
          this.isVisible() && current() && this.isCursorActive(run, cursor, expectedSource);
        const requestSource: SearchSource = cursor.observedVersion === undefined ? expectedSource :
          { ...expectedSource, sourceVersion: cursor.observedVersion };
        const outcome = await gateway.searchBySource(requestSource, run.keyword, sourceCurrent, run.requestId, canDispatch, page);
        if (!current()) {
          if (this.canObserve() && outcome.obsoleteCompletion !== undefined) this.observe?.('search-obsolete-work-discarded', {
            generation: lease.generation, session: lease.session, currentGeneration: this.generation, currentSession: this.session,
            completion: outcome.obsoleteCompletion,
          });
          return;
        }
        if ((suspendedForDetail || this.inDetail()) && !outcome.ok) {
          // Navigating to detail cancelled the slow in-flight request to free scheduler slots.
          // Keep the cursor ready, rewind the scan cursor so the pass stays alive and retries it
          // on return from detail, and never drop ok results.
          attempted.delete(cursor);
          const activeList: SourceCursor[] = run.cursors ?? [];
          if (observedCursors === activeList) {
            const idx = activeList.indexOf(cursor);
            if (idx >= 0 && idx < nextScanIndex) nextScanIndex = idx;
          }
          return;
        }
        if (run.sourcesStale || this.sourceRead !== undefined) {
          await this.awaitSourceSync(run, current);
          if (!current()) return;
        }
        if (!this.isCursorActive(run, cursor, expectedSource)) return;
        if (outcome.ok && expectedSource.sourceVersion === undefined && cursor.observedVersion === undefined) {
          cursor.observedVersion = outcome.pageReceipt?.sourceVersion;
        }
        cursor.started = true;
        facts.addedResultCount = this.settleSource(run, cursor, outcome, sourceHost(expectedSource));
        facts.stage = 'settled';
        facts.outcome = outcome.ok ? (event === 'search-continuation-page' ?
          (outcome.pageReceipt === undefined ? 'missing-receipt' : 'receipt') : 'completed') : 'failed';
        facts.httpStatus = outcome.httpStatus;
        facts.receiptState = outcome.pageReceipt?.state;
        facts.receiptReason = outcome.pageReceipt?.reason;
        facts.progressState = cursor.progress.state;
        facts.nextPage = ready(cursor) ? cursor.progress.page : undefined;
        facts.capability = outcome.pageReceipt === undefined ? undefined : 'book.search.page-receipt.v1';
        if (this.canObserve()) this.observe?.(event, facts);
        this.changed();
      };
      await new Promise<void>((resolvePass): void => {
        let active = 0;
        let running = true;
        let pumping = false;
        let pumpAgain = false;
        const finishPass = (): void => {
          if (running && active === 0) {
            running = false;
            this.passWakeups.delete(launch);
            resolvePass();
          }
        };
        const launch = (): void => {
          if (pumping) { pumpAgain = true; return; }
          pumping = true;
          try {
            do {
              pumpAgain = false;
              if (!running) break;
              if (!current()) { finishPass(); break; }
              if (this.sourceRead !== undefined) break;
              if (run.sourcesStale) {
                if (this.sourceState === 'ready') {
                  this.reconcileRunSources(run);
                  pumpAgain = true;
                  continue;
                }
                if (this.sourceState === 'failed') {
                  run.sourcesFailed = true;
                  finishPass();
                  break;
                }
                void this.readSources(false).catch((): void => {});
                break;
              }
              if (this.sourceState !== 'ready' || run.sourcesFailed) { finishPass(); break; }
              if (!this.isVisible()) {
                if (peekNextCursor() === undefined) finishPass();
                break;
              }
              while (active < MAX_WORKERS && current() && !run.sourcesStale && this.sourceRead === undefined && this.isVisible()) {
                const cursor = pickNextCursor();
                if (cursor === undefined) break;
                if (!this.isCursorActive(run, cursor, cursor.source)) continue;
                const key = this.cooldownKey(cursor.source), host = sourceHost(cursor.source);
                if (sweep === 'initial' && ((this.cooldown.get(key) ?? 0) > Date.now() ||
                  (host.length > 0 && (run.transportFailures.get(host) ?? 0) >= 2))) {
                  cursor.skipped = true;
                  continue;
                }
                active += 1;
                void runCursor(cursor).finally((): void => {
                  active -= 1;
                  launch();
                });
              }
              if (active === 0 && peekNextCursor() === undefined && !run.sourcesStale && this.sourceRead === undefined) {
                finishPass();
              }
            } while (pumpAgain);
          } finally {
            pumping = false;
          }
        };
        this.passWakeups.add(launch);
        launch();
      });
      if (dispatchedInPass === 0 || run.books.size > 0 || sweep === 'viewport' || run.sourcesFailed) return;
    }
  }

  private settleSource(run: SearchRun, cursor: SourceCursor, outcome: SearchOutcome, host: string): number {
    const key = this.cooldownKey(cursor.source);
    if (!outcome.ok) {
      cursor.failed = true;
      this.cooldown.set(key, Date.now() + 30_000);
      if (outcome.transportFailure === true) this.transportCooldowns.add(key);
      else this.transportCooldowns.delete(key);
      if (this.cooldown.size > 512) {
        const first = this.cooldown.keys().next().value;
        if (first !== undefined) {
          this.cooldown.delete(first);
          this.transportCooldowns.delete(first);
        }
      }
      if (outcome.transportFailure === true && host.length > 0) {
        run.transportFailures.set(host, (run.transportFailures.get(host) ?? 0) + 1);
      }
      return 0;
    }
    cursor.progress.accept(outcome.pageReceipt, outcome.results.map((book: SearchBook): string => book.bookId));
    this.cooldown.delete(key);
    this.transportCooldowns.delete(key);
    return this.admit(run, outcome.results);
  }

  private cooldownKey(source: SearchSource): string { return `${source.sourceId}\u0000${source.sourceVersion ?? ''}`; }

  private admit(run: SearchRun, books: SearchBook[]): number {
    const before = run.books.size;
    for (const book of books) {
      const key = searchBookKey(book.sourceId, book.bookId), existing = run.books.get(key);
      book.admittedOrder = existing?.admittedOrder ?? run.books.size;
      run.books.set(key, book);
    }
    return run.books.size - before;
  }
}
