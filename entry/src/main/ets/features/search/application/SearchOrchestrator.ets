import { BookSearchPageProgress } from '../../../app/library/BookSearchPageProgress';
import {
  SearchGateway,
  searchBookWithAdmission,
  type SearchBook,
  type SearchResultDelta,
  type SearchHistory,
  type SearchOutcome,
  type SearchSource,
  type SearchWorkCompletion,
  searchSourceHealthState,
} from './SearchGateway';
import { projectOperationFacts } from '../../../app/ReaderOperationFacts';
import type {
  SearchEntrySourceReadObservation,
  SearchHistoryStatus,
  SearchIncompleteSource,
  SearchOperationFacts,
  SearchOperationValue,
  SearchPresentation,
  SearchSourceSkip,
} from '../presentation/SearchPresentation';
import type { SearchBookPatch } from './SearchBookProjection';
import type { BookAcquisitionChange } from '../../reading/application/BookAcquisitionCoordinator';
import { runBookSourceWorkers } from '../../../app/BookRequestScheduler';
import type { RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf, type HttpTransportFailureSummary } from '../../../common/ErrorMessage';
import { readerSourceCategoryIsReadable } from '../../../common/ReaderSourceCategory';

const DOMAIN = 0x5244;

/**
 * Feature-local bound on how many `book.search` source requests run at once.
 * Bounded so a slow or stuck source cannot stack latency across every enabled
 * source; outcomes are still assembled in source registration order.
 */
const MAX_SEARCH_CONCURRENCY = 8;
const SEARCH_PARTIAL_PUBLISH_INTERVAL_MS = 250;
const SEARCH_PARTIAL_PUBLISH_MAX_MS = 400;
const SEARCH_SHARED_REFRESH_DEBOUNCE_MS = 150;
const HOST_TRANSPORT_FAILURE_TRIP_COUNT = 2;
const MAX_EMPTY_CONTINUATION_ROUNDS = 2;
/** A failed live request is cooled down exponentially across retries; explicit retry bypasses it. */
const SOURCE_FAILURE_COOLDOWN_MS = [60 * 1000, 180 * 1000, 600 * 1000];
const MAX_SOURCE_COOLDOWN_ENTRIES = 256;

interface SourceCooldownEntry { until: number; streak: number; }
/** One isolated source failure; healthy sources continue in the same search. */
interface WorkerFailure { source: SearchSource; error: string; diagnostic?: HttpTransportFailureSummary; }
type SearchBranchStatus = 'running' | 'done' | 'failed';

/** Query ownership survives stop/retry and is independent of a rendered frame. */
class SearchQueryRun {
  keyword: string;
  requestId: string;
  scope: string[] | undefined;
  sources: SearchSource[] = [];
  sourceResults: Map<string, SearchBook[]> = new Map();
  pages: Map<string, BookSearchPageProgress> = new Map();
  continuationRunning: boolean = false;
  emptyContinuationRounds: number = 0;
  resumePages: boolean = false;
  completed: Set<string> = new Set();
  completedVersions: Map<string, string | undefined> = new Map();
  failures: Map<string, WorkerFailure> = new Map();
  localResults: SearchBook[] = [];
  localStatus: SearchBranchStatus = 'running';
  localFailed: boolean = false;
  localFailureReason: string | undefined = undefined;
  historyWritten: boolean = false;
  onlineStatus: SearchBranchStatus = 'running';
  sourceListFailed: boolean = false;
  sourceListFailureReason: string | undefined = undefined;
  stopped: boolean = false;
  order: Map<string, number> = new Map();
  revision: number = 0;
  flattenedRevision: number = -1;
  flattened: SearchBook[] = [];
  timer: number = -1;
  pendingSince: number = 0;
  skippedSourceCount: number = 0;
  skippedSources: SearchSourceSkip[] = [];
  totalSourceCount: number = 0;
  hostTransportFailures: Map<string, number> = new Map();
  circuitSkippedIds: Set<string> = new Set();
  /** True while an explicit retry is refreshing retained search results. */
  retrying: boolean = false;

  constructor(keyword: string, requestId: string, scope?: string[]) {
    this.keyword = keyword;
    this.requestId = requestId;
    this.scope = scope;
  }

  admit(books: SearchBook[], previous: SearchBook[] = []): SearchBook[] {
    const admitted: SearchBook[] = [];
    const seen = new Set<string>();
    for (const book of books) {
      if (book.searchRequestId !== this.requestId) continue;
      const key = `${book.sourceId}\u0000${book.bookId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let rank = this.order.get(key);
      if (rank === undefined) { rank = this.order.size; this.order.set(key, rank); }
      admitted.push(searchBookWithAdmission(book, rank));
    }
    // A successful empty source changes completion counters only. Replacing
    // an earlier nonempty bucket still changes membership and must invalidate.
    if (admitted.length > 0 || previous.length > 0) this.revision += 1;
    return admitted;
  }

  progress(source: SearchSource): BookSearchPageProgress {
    let value = this.pages.get(source.sourceId);
    if (value === undefined) { value = new BookSearchPageProgress(); this.pages.set(source.sourceId, value); }
    return value;
  }

  append(source: SearchSource, books: SearchBook[]): number {
    const previous = this.sourceResults.get(source.sourceId) ?? [];
    const merged = new Map<string, SearchBook>();
    for (const book of previous) merged.set(`${book.sourceId}\u0000${book.bookId}`, book);
    for (const book of this.admit(books)) merged.set(`${book.sourceId}\u0000${book.bookId}`, book);
    this.sourceResults.set(source.sourceId, Array.from(merged.values()));
    return merged.size - previous.length;
  }

  results(): SearchBook[] {
    if (this.flattenedRevision === this.revision) return this.flattened;
    const results = this.localResults.slice();
    for (const source of this.sources) {
      const books = this.sourceResults.get(source.sourceId);
      if (books !== undefined) results.push(...books);
    }
    this.flattened = results;
    this.flattenedRevision = this.revision;
    return results;
  }
}

/**
 * Owns the Search page's orchestration. A plain class, not a component:
 * per-entry `session` and per-submit `work` counters guard every async write-back,
 * source/history loading and result dedup live here, and it emits typed
 * `SearchPresentation` / `SearchSource[]` snapshots. Index only mounts the page
 * and forwards snapshots; it never re-implements search logic.
 *
 * `isCurrent()` is provided by Index and answers "is the Search route still the
 * active one?" so the orchestrator needs no knowledge of navigation.
 */
export type SearchObsoleteWorkObserver = (generation: number, session: number, completion: SearchWorkCompletion) => void;

export interface SearchWriteLease {
  generation: number;
  session: number;
  active: boolean;
}

type SearchContinuationTrigger = 'viewport' | 'empty';

export interface SearchContinuationPageObservation {
  stage: 'admitted' | 'settled';
  trigger: SearchContinuationTrigger;
  generation: number;
  session: number;
  sourceOrdinal: number;
  requestedPage: number;
  previousPage: number;
  outcome?: 'receipt' | 'failed' | 'missing-receipt';
  addedResultCount?: number;
  receiptState?: 'next' | 'end' | 'unknown';
  progressState?: 'ready' | 'end' | 'unknown' | 'satisfied';
  nextPage?: number;
}

export interface SearchContinuationObserver {
  enabled: () => boolean;
  observe: (observation: SearchContinuationPageObservation) => void;
  observeAttempt?: (observation: SearchOnlineAttemptObservation) => void;
}

export interface SearchOnlineAttemptObservation {
  stage: 'started' | 'settled';
  trigger: 'initial' | 'retry';
  generation: number;
  session: number;
  sourceCount: number;
  sourceOrdinal: number;
  requestedPage: number;
  sameFailedSource?: boolean;
  outcome?: 'completed' | 'failed';
  httpStatus?: number;
  capability?: 'book.search.page-receipt.v1';
  receiptState?: 'next' | 'unknown';
  receiptReason?: 'unverifiedEmpty';
  progressState?: 'ready' | 'unknown';
  nextPage?: number;
  addedResultCount?: number;
}

export interface SearchSourceRetryObservation {
  phase: 'started' | 'settled';
  session: number;
  attempt: number;
  outcome?: 'ready' | 'noSources' | 'allDisabled' | 'failed';
  sourceCount?: number;
}

interface SearchEntrySourceRead {
  readonly load: Promise<SearchSource[]>;
  observation?: SearchEntrySourceReadObservation;
}

export class SearchOrchestrator {
  private obsoleteWorkObserver: SearchObsoleteWorkObserver | undefined;
  private continuationObserver: SearchContinuationObserver | undefined;
  private sourceRetryObserver: ((observation: SearchSourceRetryObservation) => void) | undefined;
  private gateway: SearchGateway;
  private emitPresentation: (presentation: SearchPresentation) => void;
  private emitSources: (sources: SearchSource[]) => void;
  /** Visibility gates dispatch only; it never cancels an admitted request. */
  private isCurrent: () => boolean;
  private sessionOpen: boolean = false;
  private dispatchWaiters: Array<() => void> = [];
  /** Authoritative mirror; Index's @State is a projection of it. */
  private presentation: SearchPresentation = { kind: 'initial', history: [] };
  /** Recent searches belong to the entry, independently of source-list state. */
  private entryHistory: string[] = [];
  private historyStatus: SearchHistoryStatus = 'loading';
  private historyRevision: number = 0;
  private historyClearing: boolean = false;
  /** One durable history write tail, retained across close/reopen. */
  private historyClearTask: Promise<void> | undefined = undefined;
  private sources: SearchSource[] = [];
  private unsubscribeBooks: (() => void) | undefined = undefined;
  private refreshPending: boolean = false;
  private refreshAgain: boolean = false;
  private resultGeneration: number = 0;
  private pendingBookReset: boolean = false;
  private pendingBookIdentities: Map<string, RemoteReadingIdentity> = new Map();
  private rawResultsInput: SearchBook[] | undefined = undefined;
  private owner: ReaderRuntimeOwner;
  /** Bumped on every entry into Search; stale-entry async work is dropped. */
  private session: number = 0;
  /** Bumped on every submit/clear; a newer submit supersedes an older one. */
  private work: number = 0;
  private sourceLoad: Promise<SearchSource[]> | undefined = undefined;
  private sourceLoadSession: number = 0;
  private entrySourceRead: SearchEntrySourceRead | undefined = undefined;
  private sourceRetry: Promise<SearchSource[]> | undefined = undefined;
  private sourceRetryAttempt: number = 0;
  /**
   * True while the live sweep has active or paused workers.
   */
  private sweepAlive: boolean = false;
  /**
   * Completed (ok or failed) sources of the live sweep. stop() reads it to
   * settle an interrupted loading surface with an honest source count.
   */
  private sweepCompletedSourceCount: number = 0;
  /** Scope of the most recent search; an explicit retry uses the same subset. */
  private lastScope: string[] | undefined = undefined;
  private resultIndex: Map<string, SearchBook> = new Map();
  private resultRevision: number = 0;
  private rawIdentityKeys: Set<string> = new Set();
  private run: SearchQueryRun | undefined = undefined;
  private failedSourceCooldown: Map<string, SourceCooldownEntry> = new Map();
  private refreshDebounceTimer: number = -1;
  private pendingPresentRefreshIdentities: Map<string, RemoteReadingIdentity> = new Map();

  constructor(
    emitPresentation: (presentation: SearchPresentation) => void,
    emitSources: (sources: SearchSource[]) => void,
    isCurrent: () => boolean,
    owner: ReaderRuntimeOwner = ReaderRuntimeOwner.current(),
  ) {
    this.owner = owner;
    this.gateway = new SearchGateway(owner);
    this.emitPresentation = emitPresentation;
    this.emitSources = emitSources;
    this.isCurrent = isCurrent;
  }

  /** Enter the Search page: invalidate prior entries, load sources + history. */
  open(observeEntrySourceRead: boolean = false): void {
    this.close();
    this.sessionOpen = true;
    this.unsubscribeBooks = this.owner.bookAcquisitions?.().subscribe((change: BookAcquisitionChange): void => {
      if (change !== undefined && change.searchEcho === true) return;
      if (change !== undefined && !change.reset && change.identities.length === 0) return;
      void this.refreshSharedBooks(change ?? { reset: true, identities: [] });
    });
    this.session += 1;
    const session = this.session;
    this.work = 0;
    this.sweepAlive = false;
    this.entryHistory = [];
    this.historyStatus = 'loading';
    this.historyClearing = false;
    // Source and history are independent Core facts. In particular, a
    // history failure must not make a valid source list disappear, and an
    // early submit must be able to await this very source-list transaction.
    this.presentInitial();
    this.presentSources([]);
    const sourceLoad = this.gateway.loadSources();
    this.sourceLoad = sourceLoad;
    this.sourceLoadSession = session;
    const entryRead: SearchEntrySourceRead | undefined = observeEntrySourceRead ? { load: sourceLoad } : undefined;
    this.entrySourceRead = entryRead;
    sourceLoad
      .then((sources: SearchSource[]): void => {
        if (!this.isCurrentSession(session) || this.sourceLoad !== sourceLoad) {
          return;
        }
        const entry = this.presentation.kind === 'initial' ? this.entryPresentationForSources(sources) : undefined;
        if (entryRead !== undefined && this.entrySourceRead === entryRead && this.work === 0 &&
          this.presentation.kind === 'initial') {
          const outcome = entry?.kind === 'sourceRequired' ? entry.reason : 'ready';
          entryRead.observation = { session, outcome, sourceCount: sources.length };
        }
        this.presentSources(sources);
        // Online-source availability does not disable local book search.
        // A user who already left Initial keeps the active search state.
        if (this.presentation.kind === 'initial' && entry !== undefined) {
          this.present(entry);
        }
      }, (error: Error): void => {
        if (entryRead !== undefined && this.entrySourceRead === entryRead && this.isCurrentSession(session) &&
          this.sourceLoad === sourceLoad && this.work === 0 && this.presentation.kind === 'initial') {
          entryRead.observation = { session, outcome: 'failed' };
        }
        throw error;
      })
      .catch((error: Error): void => {
        if (!this.isCurrentSession(session) || this.sourceLoad !== sourceLoad) {
          return;
        }
        hilog.error(DOMAIN, 'Reader', 'Search source list failed to load: %{private}s', error.message);
        if (this.presentation.kind === 'initial') {
          // Keep the local search field usable while making the failed online
          // source projection explicit. An early real search owns its state.
          this.present({ kind: 'sourceLoadError', history: this.entryHistory });
        }
        this.presentSources([]);
      });
    this.loadEntryHistory(false);
  }

  observeEntrySourceRead(): SearchEntrySourceReadObservation | undefined {
    const read = this.entrySourceRead;
    if (read === undefined || read.load !== this.sourceLoad || !this.sessionOpen ||
      this.work !== 0 || this.sourceLoadSession !== this.session) return undefined;
    return read.observation;
  }

  /** Retry only history; do not reset a query, its scope, or source metadata. */
  retryHistory(): void {
    if (!this.sessionOpen || this.historyStatus === 'loading') return;
    this.loadEntryHistory(this.historyStatus === 'clearFailed');
  }

  refreshHistory(): void {
    if (!this.sessionOpen || this.historyStatus === 'loading') return;
    this.loadEntryHistory(false);
  }

  private enqueueHistoryWrite(action: () => Promise<void>): Promise<void> {
    const previous = this.historyClearTask;
    // A failed earlier mutation must not prevent a later explicit operation.
    const task = previous === undefined ? action() : previous.catch((): void => {}).then(action);
    this.historyClearTask = task;
    void task.finally((): void => {
      if (this.historyClearTask === task) this.historyClearTask = undefined;
    }).catch((): void => {});
    return task;
  }

  private loadEntryHistory(clear: boolean): void {
    const session = this.session;
    const revision = ++this.historyRevision;
    this.historyStatus = 'loading';
    this.historyClearing = clear;
    this.presentEntryHistory(this.entryHistory);
    let cleared = false;
    const current = (): boolean => this.isCurrentSession(session) && revision === this.historyRevision;
    const load = async (): Promise<SearchHistory | undefined> => {
      // Reads and newly admitted mutations share one durable write order.
      const clearing = clear ? this.enqueueHistoryWrite(async (): Promise<void> => {
        await this.gateway.clearHistory();
        this.entryHistory = [];
      }) : this.historyClearTask;
      if (clearing !== undefined) {
        if (clear) await clearing;
        else await clearing.catch((): void => {});
        if (!current()) return undefined;
        if (clear) {
          cleared = true;
          this.presentEntryHistory([]);
        }
      }
      return this.gateway.loadHistory();
    };
    void load()
      .then((history: SearchHistory | undefined): void => {
        if (!current() || history === undefined) return;
        this.historyStatus = 'ready';
        this.presentEntryHistory(history.keywords);
      })
      .catch((error: Error): void => {
        if (!current()) return;
        this.historyStatus = clear && !cleared ? 'clearFailed' : 'loadFailed';
        hilog.error(DOMAIN, 'Reader', 'Search history operation failed: %{private}s',
          this.sanitizedLogText(errorMessageOf(error)));
        this.presentEntryHistory(this.entryHistory);
      })
      .finally((): void => {
        if (current()) this.historyClearing = false;
      });
  }

  /**
   * Begin a real search across enabled sources. An explicit `scopeSourceIds`
   * subset (ACQ-02) restricts the sweep to those sources; omitted scope means
   * all enabled sources. Explicit retry retains the subset; resume retains
   * the existing workers and cursor.
   */
  search(keyword: string, scopeSourceIds?: string[]): void {
    if (keyword.trim().length === 0) {
      return;
    }
    this.cancelRunTimer();
    this.cancelPresentRefreshDebounce();
    this.resultGeneration += 1;
    this.gateway.resetBookProjection();
    this.pendingBookReset = false;
    this.pendingBookIdentities.clear();
    this.sourceLoad = this.gateway.loadSources();
    this.sourceLoadSession = this.session;
    this.entrySourceRead = undefined;
    this.work += 1;
    this.wakeDispatchers();
    this.sweepAlive = true;
    this.lastScope = scopeSourceIds === undefined ? undefined : scopeSourceIds.slice();
    this.sweepCompletedSourceCount = 0;
    const run = new SearchQueryRun(keyword, this.gateway.generateSearchRequestId(keyword), this.lastScope);
    this.run = run;
    this.present({ kind: 'loading', keyword, operation: this.operationFactsForRun(run, [], true, false) });
    void this.performSearch(this.work, this.session, run, true, true);
  }

  /**
   * Stop the live sweep (ACQ-02): supersede the workers so no further source
   * requests are issued and settle the visible surface with what already
   * landed. Partial results stay; stopping is never destructive.
   */
  stop(): void {
    const run = this.run;
    if (run !== undefined && this.sweepAlive) {
      // The run owns already decoded outcomes even when the batching timer has
      // not published them yet. Stop is a synchronous commit boundary.
      this.cancelRunTimer();
      run.stopped = true;
      run.resumePages = true;
      run.continuationRunning = false;
      run.retrying = false;
      hilog.info(DOMAIN, 'Reader', 'Search sweep stopped by user: %{private}s', this.truncatedKeywordForLog(run.keyword));
      this.publishRun(run, true);
      this.work += 1;
      this.sweepAlive = false;
      this.wakeDispatchers();
      return;
    }
    const presentation = this.presentation;
    if (presentation.kind === 'loading') {
      this.work += 1;
      this.wakeDispatchers();
      this.sweepAlive = false;
      hilog.info(DOMAIN, 'Reader', 'Search sweep stopped by user: %{private}s',
        this.truncatedKeywordForLog(presentation.keyword));
      this.present({
        kind: 'empty', keyword: presentation.keyword, searchedSourceCount: this.sweepCompletedSourceCount, stopped: true,
        operation: projectOperationFacts<SearchOperationValue>({ phase: 'cancelled', canRetry: true, generation: this.work }),
      });
      return;
    }
    if (presentation.kind === 'results' && presentation.searching) {
      this.work += 1;
      this.wakeDispatchers();
      this.sweepAlive = false;
      hilog.info(DOMAIN, 'Reader', 'Search sweep stopped by user: %{private}s', this.truncatedKeywordForLog(presentation.keyword));
      this.present({
        kind: 'results', keyword: presentation.keyword, results: presentation.results, searching: false,
        totalSourceCount: presentation.totalSourceCount, completedSourceCount: presentation.completedSourceCount,
        failedSourceCount: presentation.failedSourceCount, skippedSourceCount: presentation.skippedSourceCount,
        skippedSources: presentation.skippedSources, stopped: true,
        localSearchFailed: presentation.localSearchFailed, sourceListFailed: presentation.sourceListFailed,
        localFailureMessage: presentation.localFailureMessage, sourceListFailureMessage: presentation.sourceListFailureMessage,
        operation: projectOperationFacts<SearchOperationValue>({
          phase: 'cancelled', canRetry: true, generation: this.work,
          value: { resultCount: presentation.results.length, totalSourceCount: presentation.totalSourceCount,
            completedSourceCount: presentation.completedSourceCount, failedSourceCount: presentation.failedSourceCount },
        }),
      });
    }
  }

  /** Diagnostic view of the same lease used by the worker publication guard. */
  observeWriteLease(): SearchWriteLease {
    return { generation: this.work, session: this.session, active: this.sweepAlive };
  }

  observeObsoleteWork(observer?: SearchObsoleteWorkObserver): void {
    this.obsoleteWorkObserver = observer;
  }

  observeContinuation(observer?: SearchContinuationObserver): void {
    this.continuationObserver = observer;
  }

  observeSourceRetry(observer?: (observation: SearchSourceRetryObservation) => void): void {
    this.sourceRetryObserver = observer;
  }

  private acceptsCompletedWork(generation: number, session: number, completion: SearchWorkCompletion): boolean {
    if (this.isCurrentWork(generation, session)) return true;
    this.obsoleteWorkObserver?.(generation, session, completion);
    return false;
  }

  private onlineWorkCompletion(outcome: SearchOutcome): SearchWorkCompletion {
    if (outcome.ok === false) return outcome.obsoleteCompletion ?? 'other';
    return outcome.results.length > 0 ? 'decoded-results' : 'other';
  }

  private onlineAttempt(run: SearchQueryRun, source: SearchSource, generation: number, session: number,
    requestedPage: number, previousFailures: Map<string, WorkerFailure> | undefined): SearchOnlineAttemptObservation | undefined {
    const sourceOrdinal = run.sources.indexOf(source);
    if (this.run !== run || !this.isCurrentWork(generation, session) || sourceOrdinal < 0) return undefined;
    const attempt: SearchOnlineAttemptObservation = { stage: 'started', trigger: previousFailures === undefined ? 'initial' : 'retry',
      generation, session, sourceCount: run.sources.length, sourceOrdinal, requestedPage };
    const previous = previousFailures?.get(source.sourceId)?.source;
    if (previous === undefined && previousFailures !== undefined && previousFailures.size > 0) attempt.sameFailedSource = false;
    else if (previous?.sourceVersion !== undefined && source.sourceVersion !== undefined) {
      attempt.sameFailedSource = previous.sourceVersion === source.sourceVersion;
    }
    return attempt;
  }

  /** Re-run the last failed or empty search, or reload sources after a list failure. */
  retry(): void {
    const run = this.run;
    if (run !== undefined) {
      if (run.continuationRunning || run.retrying) return;
      const retryLocal = run.localStatus === 'failed' || (!this.sweepAlive && run.localStatus !== 'done');
      const retryOnline = (!this.sweepAlive || run.onlineStatus !== 'running') && (run.onlineStatus !== 'done' || run.failures.size > 0 ||
        run.skippedSourceCount > 0 || run.resumePages || run.sources.some((source: SearchSource): boolean => run.progress(source).state === 'unknown') || run.sources.some((source: SearchSource): boolean => !run.completed.has(source.sourceId)));
      if (!retryLocal && !retryOnline) {
        if (this.presentation.kind === 'empty' && run.emptyContinuationRounds >= MAX_EMPTY_CONTINUATION_ROUNDS) {
          const now = Date.now();
          const hasReadyCursors = run.sources.some((source: SearchSource): boolean => !run.circuitSkippedIds.has(source.sourceId) &&
            run.completed.has(source.sourceId) && !run.failures.has(source.sourceId) &&
            run.progress(source).state === 'ready' && !this.sourceInCooldown(source, now));
          if (hasReadyCursors) {
            run.emptyContinuationRounds = 0;
            this.needMoreResults('empty');
            return;
          }
        }
        // The empty surface labels this action as a new search, not failure recovery.
        if (this.presentation.kind === 'empty' || this.presentation.kind === 'error') this.search(run.keyword, run.scope);
        return;
      }
      this.cancelRunTimer();
      if (!this.sweepAlive) this.work += 1;
      this.wakeDispatchers();
      run.stopped = false;
      run.emptyContinuationRounds = 0;
      this.sweepAlive = true;
      if (retryLocal) run.localStatus = 'running';
      if (retryOnline) {
        run.onlineStatus = 'running';
        this.sourceLoad = this.gateway.loadSources();
        this.sourceLoadSession = this.session;
      }
      run.retrying = true;
      this.publishRun(run);
      void this.performSearch(this.work, this.session, run, retryLocal, retryOnline, true);
      return;
    }
    if (this.presentation.kind === 'empty' || this.presentation.kind === 'error') {
      this.search(this.presentation.keyword, this.lastScope);
    } else if (this.presentation.kind === 'sourceLoadError') {
      this.retrySourceLoad();
    }
  }

  /** Resume the same workers and source cursor; never create a new query. */
  resume(): void {
    this.wakeDispatchers();
  }

  /** Called after route or Ability foreground changes. In-flight work is retained. */
  visibilityChanged(): void {
    this.wakeDispatchers();
    if (this.isCurrent() && (this.pendingBookReset || this.pendingBookIdentities.size > 0)) {
      void this.refreshSharedBooks();
    }
  }

  /** Logical exit releases the query, including workers waiting for foreground. */
  close(): void {
    this.cancelRunTimer();
    this.cancelPresentRefreshDebounce();
    this.run = undefined;
    this.resultIndex.clear(); this.rawIdentityKeys.clear(); this.rawResultsInput = undefined;
    this.resultGeneration += 1;
    this.gateway.resetBookProjection();
    this.pendingBookReset = false;
    this.pendingBookIdentities.clear();
    this.unsubscribeBooks?.();
    this.unsubscribeBooks = undefined;
    this.sessionOpen = false;
    this.entrySourceRead = undefined;
    this.sourceRetry = undefined;
    this.work += 1;
    this.sweepAlive = false;
    this.wakeDispatchers();
  }

  private async refreshSharedBooks(change?: BookAcquisitionChange): Promise<void> {
    if (change !== undefined) {
      this.pendingBookReset = this.pendingBookReset || change.reset;
      for (const identity of change.identities) {
        this.pendingBookIdentities.set(`${identity.sourceId}\u0000${identity.bookId}`, identity);
      }
    }
    if (this.refreshPending) { this.refreshAgain = true; return; }
    if (!this.sessionOpen || this.presentation.kind !== 'results' || !this.isCurrent()) return;
    const delta: BookAcquisitionChange = { reset: this.pendingBookReset || this.pendingBookIdentities.size === 0,
      identities: Array.from(this.pendingBookIdentities.values()) };
    this.pendingBookReset = false;
    this.pendingBookIdentities.clear();
    this.refreshAgain = false;
    this.refreshPending = true;
    const session = this.session;
    const resultGeneration = this.resultGeneration;
    const current = this.presentation;
    try {
      if (typeof this.gateway.refreshBookDelta === 'function') {
        const patch = await this.gateway.refreshBookDelta(this.resultIndex, delta);
        if (!this.isCurrentSession(session) || resultGeneration !== this.resultGeneration || this.presentation.kind !== 'results') return;
        const accepted: SearchBook[] = []; const removed: string[] = [];
        for (const diagnostic of patch.diagnostics ?? []) hilog.warn(DOMAIN, 'Reader', 'Search projection retained incomplete facts: %{private}s', this.sanitizedLogText(diagnostic));
        for (const identity of patch.retryIdentities) this.pendingBookIdentities.set(`${identity.sourceId}\u0000${identity.bookId}`, identity);
        const accepts = (key: string): boolean => {
          if (this.resultIndex.get(key) === patch.captured.get(key)) return true;
          const book = this.resultIndex.get(key);
          if (book !== undefined) this.pendingBookIdentities.set(key, { sourceId: book.sourceId, bookId: book.bookId });
          this.refreshAgain = true; return false;
        };
        for (const book of patch.upserted) if (accepts(`${book.sourceId}\u0000${book.bookId}`)) accepted.push(book);
        for (const key of patch.removedKeys) if (accepts(key)) removed.push(key);
        if (accepted.length === 0 && removed.length === 0) return;
        const latest = this.presentation;
        for (const key of removed) this.resultIndex.delete(key);
        for (const book of accepted) this.resultIndex.set(`${book.sourceId}\u0000${book.bookId}`, book);
        const resultDelta: SearchResultDelta = { baseRevision: this.resultRevision, revision: this.resultRevision + 1,
          reset: false, upserted: accepted, removedKeys: removed };
        this.present({ kind: 'results', keyword: latest.keyword, results: Array.from(this.resultIndex.values()), delta: resultDelta,
          searching: latest.searching, continuing: latest.continuing, hasMoreSources: latest.hasMoreSources, incompleteSourceCount: latest.incompleteSourceCount, incompleteSources: latest.incompleteSources, exhaustedSourceCount: latest.exhaustedSourceCount, stopped: latest.stopped, totalSourceCount: latest.totalSourceCount,
          completedSourceCount: latest.completedSourceCount, failedSourceCount: latest.failedSourceCount,
          skippedSourceCount: latest.skippedSourceCount,
          skippedSources: latest.skippedSources,
          localSearchFailed: latest.localSearchFailed, sourceListFailed: latest.sourceListFailed,
          localFailureMessage: latest.localFailureMessage, sourceListFailureMessage: latest.sourceListFailureMessage,
          operation: latest.operation }, false);
      } else {
      const results = await this.gateway.refreshBooks(current.results, delta);
      if (this.isCurrentSession(session) && resultGeneration === this.resultGeneration && this.presentation.kind === 'results') {
        const latest = this.presentation;
        // Counters and later source arrivals must not invalidate completed
        // canonical facts. Replace only the exact rows captured by this read;
        // a newer identity payload remains owned by the newer publication.
        const captured = new Map<string, SearchBook>();
        const projected = new Map<string, SearchBook>();
        for (const book of current.results) captured.set(`${book.sourceId}\u0000${book.bookId}`, book);
        for (const book of results) projected.set(`${book.sourceId}\u0000${book.bookId}`, book);
        const merged: SearchBook[] = [];
        const seen = new Set<string>();
        for (const book of latest.results) {
          const key = `${book.sourceId}\u0000${book.bookId}`;
          seen.add(key);
          if (captured.get(key) === book) {
            const refreshed = projected.get(key);
            if (refreshed !== undefined) merged.push(refreshed);
          } else {
            merged.push(book);
            this.refreshAgain = true;
            this.pendingBookIdentities.set(key, { sourceId: book.sourceId, bookId: book.bookId });
          }
        }
        for (const book of results) {
          const key = `${book.sourceId}\u0000${book.bookId}`;
          if (!seen.has(key) && !captured.has(key)) merged.push(book);
        }
        if (merged.length === latest.results.length &&
          merged.every((book: SearchBook, index: number): boolean => book === latest.results[index])) return;
        this.present({ kind: 'results', keyword: latest.keyword, results: merged,
          localSearchFailed: latest.localSearchFailed, sourceListFailed: latest.sourceListFailed,
          localFailureMessage: latest.localFailureMessage, sourceListFailureMessage: latest.sourceListFailureMessage,
          searching: latest.searching, continuing: latest.continuing, hasMoreSources: latest.hasMoreSources, incompleteSourceCount: latest.incompleteSourceCount, incompleteSources: latest.incompleteSources, exhaustedSourceCount: latest.exhaustedSourceCount, stopped: latest.stopped, totalSourceCount: latest.totalSourceCount,
          completedSourceCount: latest.completedSourceCount, failedSourceCount: latest.failedSourceCount,
          skippedSourceCount: latest.skippedSourceCount, skippedSources: latest.skippedSources,
          operation: latest.operation }, false);
      }
      }

    } catch (_error) {
      // Keep the displayed results and retry these exact facts only on a later
      // event/visibility change. Dropping a consumed delta loses it permanently
      // once unrelated changes stop triggering full cache reads.
      if (this.isCurrentSession(session) && resultGeneration === this.resultGeneration) {
        this.pendingBookReset = this.pendingBookReset || delta.reset;
        for (const identity of delta.identities) {
          this.pendingBookIdentities.set(`${identity.sourceId}\u0000${identity.bookId}`, identity);
        }
      }
    }
    finally {
      this.refreshPending = false;
      if (this.refreshAgain) void this.refreshSharedBooks();
    }
  }

  private wakeDispatchers(): void {
    const waiters = this.dispatchWaiters;
    this.dispatchWaiters = [];
    for (const wake of waiters) wake();
  }

  private async waitForDispatch(work: number, session: number): Promise<boolean> {
    while (this.isCurrentWork(work, session) && !this.isCurrent()) {
      await new Promise<void>((resolve: () => void): void => {
        this.dispatchWaiters.push(resolve);
      });
    }
    return this.isCurrentWork(work, session);
  }

  /**
   * Reload sources without discarding the current presentation. Used when the
   * user returns to Search from Source Management without an explicit
   * re-search: chips refresh, and the pre-search surface reflects the current
   * source configuration in either direction.
   */
  refreshSources(): void {
    const session = this.session;
    const sourceLoad = this.gateway.loadSources();
    this.sourceLoad = sourceLoad;
    this.sourceLoadSession = session;
    this.entrySourceRead = undefined;
    sourceLoad
      .then((sources: SearchSource[]): void => {
        if (!this.isCurrentSession(session) || this.sourceLoad !== sourceLoad) {
          return;
        }
        this.presentSources(sources);
        const kind = this.presentation.kind;
        if (kind === 'initial' || kind === 'sourceRequired' || kind === 'sourceLoadError') {
          const entry = this.entryPresentationForSources(sources);
          if (entry === undefined && kind !== 'initial') {
            // The configuration gap is resolved; the normal entry reset keeps
            // Initial, history and sources coherent.
            this.open();
            return;
          }
          if (entry !== undefined) this.present(entry);
        }
      })
      .catch((error: Error): void => {
        if (!this.isCurrentSession(session) || this.sourceLoad !== sourceLoad) {
          return;
        }
        hilog.error(DOMAIN, 'Reader', 'Search source list failed to refresh: %{private}s', error.message);
        // A failed refresh cannot continue to claim that the old source-list
        // verdict is current. A real search retains its own branch outcome.
        const kind = this.presentation.kind;
        if (kind === 'initial' || kind === 'sourceRequired' || kind === 'sourceLoadError') {
          this.present({ kind: 'sourceLoadError', history: this.entryHistory });
        }
      });
  }

  /** Clear history only; the query, sweep, draft and result identities survive. */
  clearHistory(): void {
    if (!this.sessionOpen || this.historyClearing) return;
    this.loadEntryHistory(true);
  }

  /** Persistence API only; the delete gesture/entry remains a UI decision. */
  async deleteHistory(keyword: string): Promise<void> {
    if (!this.sessionOpen) return;
    const word = keyword.trim();
    if (word.length === 0) throw new Error('History deletion requires a non-blank keyword');
    const session = this.session;
    const revision = ++this.historyRevision;
    const current = (): boolean => this.isCurrentSession(session) && revision === this.historyRevision;
    this.historyClearing = false;
    try {
      await this.enqueueHistoryWrite(async (): Promise<void> => {
        await this.gateway.deleteHistory(word);
        this.entryHistory = this.entryHistory.filter((value: string): boolean => value !== word);
      });
      if (current()) {
        this.historyStatus = 'ready';
        this.presentEntryHistory(this.entryHistory);
      }
    } catch (error) {
      // Read back facts without replaying the mutation. The future delete UI
      // still receives the original rejection; a read is not a write ACK.
      if (current()) this.loadEntryHistory(false);
      const failure: Error = error instanceof Error ? error : new Error(errorMessageOf(error));
      throw failure;
    }
  }

  private cancelRunTimer(): void {
    if (this.run !== undefined && this.run.timer >= 0) clearTimeout(this.run.timer);
    if (this.run !== undefined) { this.run.timer = -1; this.run.pendingSince = 0; }
  }

  private operationFactsForRun(run: SearchQueryRun, results: SearchBook[], searching: boolean,
    stopped: boolean): SearchOperationFacts {
    const value: SearchOperationValue = {
      resultCount: results.length,
      totalSourceCount: run.sources.length,
      completedSourceCount: run.completed.size,
      failedSourceCount: run.failures.size,
    };
    const activeSources = run.sources.filter((source: SearchSource): boolean => !run.circuitSkippedIds.has(source.sourceId));
    const hasResults = results.length > 0;
    const failed = run.localFailed || run.sourceListFailed ||
      (activeSources.length > 0 && run.failures.size === activeSources.length);
    let phase: 'loading' | 'refreshing' | 'succeeded' | 'empty' | 'partial' | 'failed' | 'cancelled';
    if (stopped) phase = 'cancelled';
    else if (run.retrying) phase = 'refreshing';
    else if (searching) phase = hasResults ? 'partial' : 'loading';
    else if (!hasResults) phase = failed ? 'failed' :
      activeSources.some((source: SearchSource): boolean => run.progress(source).state === 'unknown') ? 'partial' : 'empty';
    else if (failed || run.failures.size > 0 || activeSources.some((source: SearchSource): boolean => run.progress(source).state !== 'end')) phase = 'partial';
    else phase = 'succeeded';
    // A health/cooldown skip is not a live empty result. Keep explicit retry
    // available so the page can dispatch the skipped sources with fresh work.
    const canRetry = !searching && (stopped || failed || run.failures.size > 0 || run.skippedSourceCount > 0 ||
      activeSources.some((source: SearchSource): boolean => run.progress(source).state === 'unknown'));
    return projectOperationFacts({
      phase,
      value: hasResults ? value : undefined,
      canRetry,
      canCancel: searching || run.continuationRunning,
      generation: this.work,
    });
  }

  private publishRun(run: SearchQueryRun, stopped: boolean = false): void {
    if (this.run !== run || !this.sessionOpen) return;
    const results = run.results();
    const activeSources = run.sources.filter((source: SearchSource): boolean => !run.circuitSkippedIds.has(source.sourceId));
    const searching = !stopped && (run.localStatus === 'running' || run.onlineStatus === 'running' ||
      (results.length === 0 && run.continuationRunning));
    const localFailureMessage = this.branchFailureMessage(run.localFailureReason);
    const sourceListFailureMessage = this.branchFailureMessage(run.sourceListFailureReason);
    const incompleteSources: SearchIncompleteSource[] = activeSources
      .filter((source: SearchSource): boolean => run.progress(source).state === 'unknown')
      .map((source: SearchSource): SearchIncompleteSource => ({ sourceId: source.sourceId,
        sourceVersion: source.sourceVersion, requestedPage: run.progress(source).page,
        reason: run.progress(source).reason }));
    this.sweepCompletedSourceCount = run.completed.size;
    if (results.length > 0) {
      this.present({ kind: 'results', keyword: run.keyword, results, searching, continuing: run.continuationRunning,
        hasMoreSources: activeSources.some((source: SearchSource): boolean => run.progress(source).state === 'ready'),
        incompleteSourceCount: incompleteSources.length, incompleteSources,
        exhaustedSourceCount: activeSources.filter((source: SearchSource): boolean => run.progress(source).state === 'end').length,
        totalSourceCount: run.totalSourceCount, completedSourceCount: run.completed.size,
        failedSourceCount: run.failures.size, localSearchFailed: run.localFailed,
        skippedSourceCount: run.skippedSourceCount > 0 ? run.skippedSourceCount : undefined,
        skippedSources: run.skippedSources.length > 0 ? run.skippedSources : undefined,
        sourceListFailed: run.sourceListFailed, localFailureMessage, sourceListFailureMessage, stopped: stopped || undefined,
        operation: this.operationFactsForRun(run, results, searching, stopped) });
    } else if (!searching) {
      const failed = run.localFailed || run.sourceListFailed ||
        (activeSources.length > 0 && run.failures.size === activeSources.length);
      this.present({ kind: (failed || incompleteSources.length > 0) && !stopped ? 'error' : 'empty', keyword: run.keyword,
        incompleteSourceCount: incompleteSources.length, incompleteSources,
        searchedSourceCount: run.completed.size, failedSourceCount: run.failures.size,
        skippedSourceCount: run.skippedSourceCount > 0 ? run.skippedSourceCount : undefined,
        skippedSources: run.skippedSources.length > 0 ? run.skippedSources : undefined,
        localSearchFailed: run.localFailed, sourceListFailed: run.sourceListFailed,
        localFailureMessage, sourceListFailureMessage,
        stopped: stopped || undefined,
        operation: this.operationFactsForRun(run, results, searching, stopped) });
    } else {
      const nextOperation = this.operationFactsForRun(run, results, searching, stopped);
      if (this.presentation.kind !== 'loading' || this.presentation.operation?.fact !== nextOperation.fact) {
        this.present({ kind: 'loading', keyword: run.keyword, operation: nextOperation });
      }
    }
  }

  private scheduleRunPublish(run: SearchQueryRun, work: number, session: number): void {
    if (!this.isCurrentWork(work, session) || this.run !== run) return;
    const settled = run.localStatus !== 'running' && run.onlineStatus !== 'running';
    let first = this.presentation.kind !== 'results' && run.localResults.length > 0;
    if (!first && this.presentation.kind !== 'results') {
      for (const books of run.sourceResults.values()) if (books.length > 0) { first = true; break; }
    }
    if (settled || first) {
      this.cancelRunTimer();
      this.publishRun(run);
      return;
    }
    if (run.timer >= 0) return;
    const now = Date.now();
    if (run.pendingSince === 0) run.pendingSince = now;
    const delay = Math.max(0, Math.min(SEARCH_PARTIAL_PUBLISH_INTERVAL_MS,
      SEARCH_PARTIAL_PUBLISH_MAX_MS - (now - run.pendingSince)));
    run.timer = setTimeout((): void => {
      run.timer = -1;
      run.pendingSince = 0;
      if (this.isCurrentWork(work, session) && this.run === run) this.publishRun(run);
    }, delay);
  }

  private async performSearch(work: number, session: number, run: SearchQueryRun,
    searchLocal: boolean, searchOnline: boolean, forceSourceRetry: boolean = false): Promise<void> {
    if (!run.historyWritten) {
      run.historyWritten = true;
      const historyRevision = this.historyRevision;
      void this.enqueueHistoryWrite((): Promise<void> => this.gateway.addHistory(run.keyword)).then((): void => {
        // A new query records history without resetting its live presentation.
        // A later explicit clear/delete retains publication ownership.
        if (this.isCurrentSession(session) && historyRevision === this.historyRevision) this.loadEntryHistory(false);
      }).catch((error: Error): void => {
        hilog.warn(DOMAIN, 'Reader', 'Search history add failed: %{private}s', error.message);
      });
    }
    const local = async (): Promise<void> => {
      if (!searchLocal) return;
      try {
        const books = await this.gateway.searchLocalBooks(run.keyword, run.requestId,
          (): boolean => this.isCurrentWork(work, session));
        if (!this.acceptsCompletedWork(work, session, books.length > 0 ? 'decoded-results' : 'other')) return;
        run.localResults = run.admit(books, run.localResults);
        run.localStatus = 'done';
        run.localFailed = false;
        run.localFailureReason = undefined;
      } catch (error) {
        if (!this.isCurrentWork(work, session)) return;
        run.localStatus = 'failed';
        run.localFailed = true;
        run.localFailureReason = errorMessageOf(error);
        hilog.warn(DOMAIN, 'Reader', 'Search local branch failed: %{private}s', this.sanitizedLogText(run.localFailureReason));
      }
      this.scheduleRunPublish(run, work, session);
    };
    const online = async (): Promise<void> => {
      if (!searchOnline) return;
      try {
        const sources = await this.sourcesForSession(session);
        if (!this.isCurrentWork(work, session)) return;
        this.presentSources(sources);
        const scope = run.scope === undefined ? undefined : new Set<string>(run.scope);
        const enabled = sources.filter((source: SearchSource): boolean => source.enabled &&
          source.name.trim().length > 0 && readerSourceCategoryIsReadable(source.category) &&
          (scope === undefined || scope.has(source.sourceId)));
        const now = Date.now();
        const admitted = enabled.filter((source: SearchSource): boolean => forceSourceRetry ||
          (searchSourceHealthState(source, now) !== 'failed' && !this.sourceInCooldown(source, now)));
        const admittedSet = new Set<SearchSource>(admitted);
        run.totalSourceCount = enabled.length;
        run.skippedSourceCount = enabled.length - admitted.length;
        run.skippedSources = forceSourceRetry ? [] : enabled.filter((source: SearchSource): boolean =>
          !admittedSet.has(source)).map((source: SearchSource): SearchSourceSkip => ({
            sourceId: source.sourceId,
            baseUrl: source.baseUrl,
            reason: searchSourceHealthState(source, now) === 'failed' ? 'healthFailed' : 'cooldown',
          }));
        run.sources = admitted;
        run.circuitSkippedIds.clear();
        if (forceSourceRetry) run.hostTransportFailures.clear();
        run.sourceListFailed = false; run.sourceListFailureReason = undefined;
        const observer = this.continuationObserver;
        const observe = observer?.enabled() === true ? observer.observeAttempt : undefined;
        const previousFailures = observe !== undefined && forceSourceRetry ? new Map<string, WorkerFailure>(run.failures) : undefined;
        // Keep successful source buckets on retry. Replaced/deleted sources
        // cannot survive an explicit registry refresh through a stale bucket.
        const retained = new Set<string>(enabled.map((source: SearchSource): string => source.sourceId));
        for (const id of run.sourceResults.keys()) if (!retained.has(id)) { run.sourceResults.delete(id); run.pages.delete(id); }
        for (const id of run.completed) if (!retained.has(id)) run.completed.delete(id);
        for (const id of run.failures.keys()) if (!retained.has(id)) run.failures.delete(id);
        for (const source of enabled) {
          if (run.completed.has(source.sourceId) && run.completedVersions.get(source.sourceId) !== source.sourceVersion) {
            run.completed.delete(source.sourceId); run.sourceResults.delete(source.sourceId); run.pages.delete(source.sourceId);
          }
        }
        run.revision += 1;
        const pending = admitted.filter((source: SearchSource): boolean =>
          !run.completed.has(source.sourceId) || run.failures.has(source.sourceId) || run.progress(source).state === 'unknown' ||
          (run.resumePages && run.progress(source).state === 'ready'));
        if (pending.length > 1) {
          const rankHealth = (source: SearchSource): number => {
            const state = searchSourceHealthState(source, now);
            if (state === 'passed') return 0;
            if (state === 'unknown') return 1;
            if (state === 'stale') return 2;
            return 3;
          };
          pending.sort((left: SearchSource, right: SearchSource): number => rankHealth(left) - rankHealth(right));
        }
        run.resumePages = false;
        await runBookSourceWorkers(pending, MAX_SEARCH_CONCURRENCY, async (source: SearchSource): Promise<void> => {
            const sourceHost = this.hostOfUrlText(source.baseUrl ?? source.sourceId);
            if (!forceSourceRetry && this.isCircuitOpen(run, sourceHost)) {
              this.tripCircuitSkip(run, source);
              this.scheduleRunPublish(run, work, session);
              return;
            }
            const requestedPage = run.progress(source).page;
            const attempt = observe === undefined ? undefined :
              this.onlineAttempt(run, source, work, session, requestedPage, previousFailures);
            if (attempt !== undefined) observe?.(attempt);
            const outcome = await this.gateway.searchBySource(source, run.keyword,
              (): boolean => this.isCurrentWork(work, session), run.requestId, (): boolean => this.isCurrent(), requestedPage);
            if (!this.acceptsCompletedWork(work, session, this.onlineWorkCompletion(outcome))) return;
            const settled: SearchOnlineAttemptObservation | undefined = attempt !== undefined && this.run === run
              ? { stage: 'settled', trigger: attempt.trigger, generation: attempt.generation, session: attempt.session,
                sourceCount: attempt.sourceCount, sourceOrdinal: attempt.sourceOrdinal,
                requestedPage: attempt.requestedPage, sameFailedSource: attempt.sameFailedSource,
                outcome: outcome.ok ? 'completed' : 'failed',
                httpStatus: outcome.ok === false ? outcome.httpStatus : undefined,
                capability: attempt.capability, receiptState: attempt.receiptState,
                receiptReason: attempt.receiptReason, progressState: attempt.progressState,
                nextPage: attempt.nextPage, addedResultCount: attempt.addedResultCount } : undefined;
            run.completed.add(source.sourceId);
            run.completedVersions.set(source.sourceId, source.sourceVersion);
            if (outcome.ok === false) {
              this.recordSourceFailure(run, source, sourceHost, outcome.error, outcome.diagnostic);
            } else {
              if ((outcome.discardedCount ?? 0) > 0) hilog.warn(DOMAIN, 'Reader',
                'Search source %{private}s discarded %{public}d malformed rows: %{public}s',
                this.sourceIdentityForLog(source), outcome.discardedCount ?? 0, (outcome.discardedReasons ?? []).join('; '));
              this.recordSourceSuccess(run, source);
              const addedResultCount = run.append(source, outcome.results);
              const progress = run.progress(source);
              const receipt = outcome.pageReceipt;
              progress.accept(receipt, outcome.results.map((book: SearchBook): string => book.bookId));
              // A negotiated receipt alone is insufficient when the source cursor refuses to advance.
              if (settled !== undefined && (settled.trigger === 'initial' || settled.sameFailedSource === true) &&
                  requestedPage === 1 && receipt?.state === 'next' &&
                  source.sourceVersion !== undefined && source.sourceVersion.length > 0 && receipt.sourceVersion === source.sourceVersion &&
                  receipt.nextPage === 2 && progress.state === 'ready' && progress.page === 2) {
                settled.capability = 'book.search.page-receipt.v1';
                settled.receiptState = 'next';
                settled.progressState = 'ready';
                settled.nextPage = progress.page;
                settled.addedResultCount = addedResultCount;
              } else if (settled?.trigger === 'initial' && requestedPage === 1 && receipt?.state === 'unknown' &&
                  receipt.reason === 'unverifiedEmpty' && receipt.requestFingerprint !== undefined &&
                  source.sourceVersion !== undefined && source.sourceVersion.length > 0 && receipt.sourceVersion === source.sourceVersion &&
                  progress.state === 'unknown' && progress.reason === 'unverifiedEmpty' && progress.page === requestedPage &&
                  outcome.results.length === 0 && addedResultCount === 0) {
                settled.capability = 'book.search.page-receipt.v1';
                settled.receiptState = 'unknown';
                settled.receiptReason = 'unverifiedEmpty';
                settled.progressState = 'unknown';
                settled.addedResultCount = 0;
              }
            }
            if (settled !== undefined) observe?.(settled);
            this.scheduleRunPublish(run, work, session);
        }, async (): Promise<boolean> => await this.waitForDispatch(work, session) && this.isCurrent());
        if (!this.isCurrentWork(work, session)) return;
        run.onlineStatus = 'done';
      } catch (error) {
        if (!this.isCurrentWork(work, session)) return;
        run.sourceListFailed = true;
        run.onlineStatus = 'failed';
        run.sourceListFailureReason = errorMessageOf(error);
        hilog.warn(DOMAIN, 'Reader', 'Search source list branch failed: %{private}s', this.sanitizedLogText(run.sourceListFailureReason));
      }
      this.scheduleRunPublish(run, work, session);
    };
    await Promise.all([local(), online()]);
    if (this.isCurrentWork(work, session) && this.run === run) {
      this.cancelRunTimer();
      const settled = run.localStatus !== 'running' && run.onlineStatus !== 'running';
      if (settled) run.retrying = false;
      this.sweepAlive = !settled;
      this.publishRun(run);
      if (settled && run.results().length === 0) this.needMoreResults();
    }
  }

  needMoreResults(trigger: SearchContinuationTrigger = 'empty'): void {
    const run = this.run;
    if (run === undefined || run.stopped || this.sweepAlive || run.continuationRunning || !this.isCurrent() ||
      run.localStatus === 'running' || run.onlineStatus !== 'done') return;
    if (trigger === 'empty' && run.emptyContinuationRounds >= MAX_EMPTY_CONTINUATION_ROUNDS) return;
    const now = Date.now();
    const pending = run.sources.filter((source: SearchSource): boolean => !run.circuitSkippedIds.has(source.sourceId) &&
      run.completed.has(source.sourceId) && !run.failures.has(source.sourceId) &&
      run.progress(source).state === 'ready' && !this.sourceInCooldown(source, now));
    if (pending.length === 0) return;
    if (trigger === 'empty') run.emptyContinuationRounds += 1;
    const work = this.work, session = this.session;
    const observer = this.continuationObserver;
    const sourceOrdinals = observer?.enabled() === true ? new Map<string, number>() : undefined;
    if (sourceOrdinals !== undefined) {
      run.sources.forEach((source: SearchSource, index: number): void => { sourceOrdinals.set(source.sourceId, index); });
    }
    run.continuationRunning = true; this.sweepAlive = true;
    this.publishRun(run);
    void runBookSourceWorkers(pending, MAX_SEARCH_CONCURRENCY, async (source: SearchSource): Promise<void> => {
      const sourceHost = this.hostOfUrlText(source.baseUrl ?? source.sourceId);
      if (this.isCircuitOpen(run, sourceHost)) {
        this.tripCircuitSkip(run, source);
        this.scheduleRunPublish(run, work, session);
        return;
      }
      const progress = run.progress(source);
      const requestedPage = progress.page;
      const sourceOrdinal = sourceOrdinals?.get(source.sourceId);
      // Only a validated Core next receipt advances ready progress beyond page one.
      const observation: SearchContinuationPageObservation | undefined = sourceOrdinal !== undefined &&
        requestedPage > 1 && progress.state === 'ready' && this.isCurrentWork(work, session) && this.run === run
        ? { stage: 'admitted', trigger, generation: work, session, sourceOrdinal, requestedPage, previousPage: requestedPage - 1 }
        : undefined;
      if (observation !== undefined) observer?.observe(observation);
      const outcome = await this.gateway.searchBySource(source, run.keyword,
        (): boolean => this.isCurrentWork(work, session), run.requestId, (): boolean => this.isCurrent(), requestedPage);
      if (!this.acceptsCompletedWork(work, session, this.onlineWorkCompletion(outcome)) || this.run !== run) return;
      if (outcome.ok === false) {
        this.recordSourceFailure(run, source, sourceHost, outcome.error, outcome.diagnostic);
        if (observation !== undefined) {
          observer?.observe({ stage: 'settled', trigger: observation.trigger, generation: observation.generation,
            session: observation.session, sourceOrdinal: observation.sourceOrdinal,
            requestedPage: observation.requestedPage, previousPage: observation.previousPage, outcome: 'failed', addedResultCount: 0 });
        }
      } else {
        const addedResultCount = run.append(source, outcome.results);
        const receipt = outcome.pageReceipt;
        progress.accept(receipt, outcome.results.map((book: SearchBook): string => book.bookId));
        this.recordSourceSuccess(run, source);
        if (observation !== undefined) {
          observer?.observe({ stage: 'settled', trigger: observation.trigger, generation: observation.generation,
            session: observation.session, sourceOrdinal: observation.sourceOrdinal,
            requestedPage: observation.requestedPage, previousPage: observation.previousPage,
            outcome: receipt === undefined ? 'missing-receipt' : 'receipt', addedResultCount,
            receiptState: receipt?.state, progressState: progress.state, nextPage: receipt?.nextPage });
        }
      }
      this.scheduleRunPublish(run, work, session);
    }, async (): Promise<boolean> => await this.waitForDispatch(work, session) && this.isCurrent()).catch((error: Error): void => {
      if (this.isCurrentWork(work, session)) { run.sourceListFailureReason = errorMessageOf(error); run.sourceListFailed = true; }
    }).finally((): void => {
      if (!this.isCurrentWork(work, session) || this.run !== run) return;
      this.cancelRunTimer(); run.continuationRunning = false; this.sweepAlive = false; this.publishRun(run);
      if (run.results().length === 0) this.needMoreResults();
    });
  }

  private isCurrentSession(session: number): boolean {
    return this.sessionOpen && session === this.session;
  }

  /** Raw causes stay query-owned and in private diagnostics, never in UI text. */
  private branchFailureMessage(reason: string | undefined): string | undefined {
    if (reason === undefined) return undefined;
    if (/timeout|timed.out|超时/i.test(reason)) return '读取超时，请重试';
    if (/sqlite|database|storage|disk|数据库|存储/i.test(reason)) return '本地数据暂时无法读取，请稍后重试';
    if (/cancel|closed|shutdown|取消|关闭/i.test(reason)) return '读取已中断，可重试';
    if (/network|connect|dns|enotfound|网络|连接/i.test(reason)) return '连接暂时不可用，请稍后重试';
    return '读取未完成，请稍后重试';
  }

  private isCurrentWork(work: number, session: number): boolean {
    return this.sessionOpen && session === this.session && work === this.work;
  }

  private truncatedKeywordForLog(keyword: string): string {
    const normalized = keyword.trim();
    return normalized.length <= 12 ? normalized : `${normalized.slice(0, 12)}…`;
  }

  private sourceCooldownKey(source: SearchSource): string {
    return `${source.sourceId}\u0000${source.sourceVersion ?? ''}`;
  }

  private sourceInCooldown(source: SearchSource, now: number): boolean {
    const entry = this.failedSourceCooldown.get(this.sourceCooldownKey(source));
    return entry !== undefined && entry.until > now;
  }

  private isCircuitOpen(run: SearchQueryRun, sourceHost: string): boolean {
    return sourceHost.length > 0 && (run.hostTransportFailures.get(sourceHost) ?? 0) >= HOST_TRANSPORT_FAILURE_TRIP_COUNT;
  }

  private tripCircuitSkip(run: SearchQueryRun, source: SearchSource): void {
    if (run.circuitSkippedIds.has(source.sourceId)) return;
    run.circuitSkippedIds.add(source.sourceId);
    run.skippedSourceCount += 1;
    run.skippedSources.push({ sourceId: source.sourceId, baseUrl: source.baseUrl, reason: 'cooldown' });
  }

  private recordSourceFailure(run: SearchQueryRun, source: SearchSource, sourceHost: string,
    errorMessage: string, diagnostic?: HttpTransportFailureSummary): void {
    run.failures.set(source.sourceId, { source, error: errorMessage, diagnostic });
    if (diagnostic !== undefined && sourceHost.length > 0) {
      run.hostTransportFailures.set(sourceHost, (run.hostTransportFailures.get(sourceHost) ?? 0) + 1);
    }
    const now = Date.now();
    const cooldownKey = this.sourceCooldownKey(source);
    const prev = this.failedSourceCooldown.get(cooldownKey);
    const maxMs = SOURCE_FAILURE_COOLDOWN_MS[SOURCE_FAILURE_COOLDOWN_MS.length - 1];
    const nextStreak = prev === undefined || now - prev.until > maxMs ? 0 : Math.min(prev.streak + 1, SOURCE_FAILURE_COOLDOWN_MS.length - 1);
    if (this.failedSourceCooldown.size >= MAX_SOURCE_COOLDOWN_ENTRIES && !this.failedSourceCooldown.has(cooldownKey)) {
      const expired: string[] = [];
      this.failedSourceCooldown.forEach((e: SourceCooldownEntry, k: string): void => { if (e.until <= now) expired.push(k); });
      for (const k of expired) this.failedSourceCooldown.delete(k);
      if (this.failedSourceCooldown.size >= MAX_SOURCE_COOLDOWN_ENTRIES) {
        let rem = this.failedSourceCooldown.size - MAX_SOURCE_COOLDOWN_ENTRIES + 1;
        const evict: string[] = [];
        this.failedSourceCooldown.forEach((_e: SourceCooldownEntry, k: string): void => { if (rem > 0) { evict.push(k); rem -= 1; } });
        for (const k of evict) this.failedSourceCooldown.delete(k);
      }
    }
    this.failedSourceCooldown.set(cooldownKey, { until: now + SOURCE_FAILURE_COOLDOWN_MS[nextStreak], streak: nextStreak });
    hilog.warn(DOMAIN, 'Reader', 'Search source %{private}s failed: %{private}s transport=%{public}s',
      this.sourceIdentityForLog(source), this.sanitizedLogText(errorMessage),
      diagnostic === undefined ? 'none' : JSON.stringify(diagnostic));
  }

  private recordSourceSuccess(run: SearchQueryRun, source: SearchSource): void {
    run.failures.delete(source.sourceId);
    this.failedSourceCooldown.delete(this.sourceCooldownKey(source));
  }

  private sourceIdentityForLog(source: SearchSource): string {
    const host = this.hostOfUrlText(source.sourceId);
    return host.length > 0 ? host : this.truncatedKeywordForLog(source.name);
  }

  /**
   * P2-9: Core and transport error text can embed the request URL or the
   * final redirect URL; every http(s) URL is reduced to its host and the
   * whole text is bounded before it reaches hilog.
   */
  private sanitizedLogText(text: string): string {
    const reduced = text.replace(/https?:\/\/[^\s"'<>]+/gi,
      (match: string): string => {
        const host = this.hostOfUrlText(match);
        return host.length > 0 ? `[host:${host}]` : '[url]';
      });
    return reduced.length > 240 ? `${reduced.slice(0, 240)}…` : reduced;
  }

  private hostOfUrlText(value: string): string {
    let rest = value.trim();
    const schemeMatch = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.exec(rest);
    if (schemeMatch !== null) {
      rest = rest.slice(schemeMatch[0].length);
    }
    const authority = rest.split(/[/?#]/)[0];
    const atSign = authority.lastIndexOf('@');
    const hostPort = atSign >= 0 ? authority.slice(atSign + 1) : authority;
    if (hostPort.startsWith('[')) {
      const bracketEnd = hostPort.indexOf(']');
      return bracketEnd < 0 ? '' : hostPort.slice(1, bracketEnd).toLowerCase();
    }
    const colon = hostPort.indexOf(':');
    const host = colon >= 0 ? hostPort.slice(0, colon) : hostPort;
    return host.toLowerCase();
  }

  private async sourcesForSession(session: number): Promise<SearchSource[]> {
    if (!this.isCurrentSession(session)) {
      throw new Error('search session is no longer active');
    }
    const loading = this.sourceLoad;
    if (loading !== undefined && this.sourceLoadSession === session) {
      return await loading;
    }
    return this.sources;
  }

  /**
   * Entry-surface decision for a freshly loaded source list. This only changes
   * the pre-search surface; the search field and local-book branch stay usable.
   * Apply the same text-source admission as performSearch so an enabled audio
   * source or an unnamed source does not masquerade as an online book source.
   */
  private entryPresentationForSources(sources: SearchSource[]): SearchPresentation | undefined {
    if (sources.length === 0) return { kind: 'sourceRequired', reason: 'noSources', history: this.entryHistory };
    if (sources.some((source: SearchSource): boolean => source.enabled &&
      source.name.trim().length > 0 && readerSourceCategoryIsReadable(source.category))) return undefined;
    return { kind: 'sourceRequired', reason: 'allDisabled', history: this.entryHistory };
  }

  /** Re-run the source-list load after a sourceLoadError, staying on the same session. */
  private retrySourceLoad(): void {
    if (!this.sessionOpen || this.sourceRetry !== undefined && this.sourceRetry === this.sourceLoad) return;
    const session = this.session;
    const attempt = ++this.sourceRetryAttempt;
    const sourceLoad = this.gateway.loadSources(true);
    this.sourceRetry = sourceLoad;
    this.sourceLoad = sourceLoad;
    this.sourceLoadSession = session;
    this.entrySourceRead = undefined;
    this.sourceRetryObserver?.({ phase: 'started', session, attempt });
    void sourceLoad.then((sources: SearchSource[]): void => {
      if (this.sourceRetry === sourceLoad) this.sourceRetry = undefined;
      if (!this.isCurrentSession(session) || this.sourceLoad !== sourceLoad) return;
      const entry = this.entryPresentationForSources(sources);
      this.presentSources(sources);
      this.present(entry ?? { kind: 'initial', history: this.entryHistory });
      const outcome = entry?.kind === 'sourceRequired' ? entry.reason : 'ready';
      this.sourceRetryObserver?.({ phase: 'settled', session, attempt, outcome, sourceCount: sources.length });
    }, (error: Error): void => {
      if (this.sourceRetry === sourceLoad) this.sourceRetry = undefined;
      if (!this.isCurrentSession(session) || this.sourceLoad !== sourceLoad) return;
      hilog.error(DOMAIN, 'Reader', 'Search source list retry failed: %{private}s', error.message);
      this.presentSources([]);
      this.present({ kind: 'sourceLoadError', history: this.entryHistory });
      this.sourceRetryObserver?.({ phase: 'settled', session, attempt, outcome: 'failed' });
    });
  }

  private dedupeSearchResults(results: SearchBook[]): SearchBook[] {
    const deduped: SearchBook[] = [];
    const seenKeys = new Set<string>();
    for (const result of results) {
      const key = `${result.sourceId}\u0000${result.bookId}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        deduped.push(result);
      }
    }
    return deduped;
  }

  private presentInitial(): void {
    this.presentation = { kind: 'initial', history: this.entryHistory, historyStatus: this.historyStatus };
    this.emitPresentation(this.presentation);
  }

  private presentEntryHistory(history: string[]): void {
    this.entryHistory = history;
    // History-only publication must not rerun result projection or invalidate
    // its delta, operation, row references or ongoing network sweep.
    const current = this.presentation;
    if (current.kind === 'initial') {
      this.presentation = { kind: 'initial', history, historyStatus: this.historyStatus };
    } else if (current.kind === 'sourceRequired') {
      this.presentation = { kind: 'sourceRequired', reason: current.reason, history, historyStatus: this.historyStatus };
    } else if (current.kind === 'sourceLoadError') {
      this.presentation = { kind: 'sourceLoadError', history, historyStatus: this.historyStatus };
    } else if (current.kind === 'loading') {
      this.presentation = { kind: 'loading', keyword: current.keyword, operation: current.operation,
        history, historyStatus: this.historyStatus };
    } else if (current.kind === 'results') {
      this.presentation = {
        kind: 'results', keyword: current.keyword, results: current.results, delta: current.delta,
        searching: current.searching, continuing: current.continuing, hasMoreSources: current.hasMoreSources, incompleteSourceCount: current.incompleteSourceCount, incompleteSources: current.incompleteSources, exhaustedSourceCount: current.exhaustedSourceCount, totalSourceCount: current.totalSourceCount,
        completedSourceCount: current.completedSourceCount, failedSourceCount: current.failedSourceCount,
        skippedSourceCount: current.skippedSourceCount, skippedSources: current.skippedSources,
        stopped: current.stopped, operation: current.operation,
        localSearchFailed: current.localSearchFailed, sourceListFailed: current.sourceListFailed,
        localFailureMessage: current.localFailureMessage, sourceListFailureMessage: current.sourceListFailureMessage,
        history, historyStatus: this.historyStatus,
      };
    } else if (current.kind === 'empty') {
      this.presentation = {
        kind: 'empty', keyword: current.keyword, searchedSourceCount: current.searchedSourceCount,
        incompleteSourceCount: current.incompleteSourceCount, incompleteSources: current.incompleteSources,
        failedSourceCount: current.failedSourceCount, skippedSourceCount: current.skippedSourceCount,
        skippedSources: current.skippedSources, stopped: current.stopped, operation: current.operation,
        localSearchFailed: current.localSearchFailed, sourceListFailed: current.sourceListFailed,
        localFailureMessage: current.localFailureMessage, sourceListFailureMessage: current.sourceListFailureMessage,
        history, historyStatus: this.historyStatus,
      };
    } else {
      this.presentation = {
        kind: 'error', keyword: current.keyword, searchedSourceCount: current.searchedSourceCount,
        incompleteSourceCount: current.incompleteSourceCount, incompleteSources: current.incompleteSources,
        failedSourceCount: current.failedSourceCount, skippedSourceCount: current.skippedSourceCount,
        skippedSources: current.skippedSources, operation: current.operation,
        localSearchFailed: current.localSearchFailed, sourceListFailed: current.sourceListFailed,
        localFailureMessage: current.localFailureMessage, sourceListFailureMessage: current.sourceListFailureMessage,
        history, historyStatus: this.historyStatus,
      };
    }
    this.emitPresentation(this.presentation);
  }

  private present(presentation: SearchPresentation, retainShared: boolean = true): void {
    presentation.history = this.entryHistory;
    presentation.historyStatus = this.historyStatus;
    const previous = this.presentation;
    if (presentation.kind === 'results' && presentation.delta !== undefined &&
      (presentation.delta.baseRevision !== this.resultRevision || presentation.delta.revision <= this.resultRevision)) {
      presentation.delta = undefined;
    }
    let newBooks: SearchBook[] = [];
    if (presentation.kind === 'results') {
      const rawResults = presentation.results;
      if (retainShared && previous.kind === 'results' && previous.keyword === presentation.keyword && this.rawResultsInput === rawResults) {
        presentation.results = previous.results;
        presentation.delta = previous.delta;
      } else if (presentation.delta === undefined) {
        const next = new Map<string, SearchBook>();
        const rawKeys = new Set<string>();
        for (const book of rawResults) {
          const key = `${book.sourceId}\u0000${book.bookId}`;
          rawKeys.add(key);
          const old = this.resultIndex.get(key);
          const retained = retainShared && old !== undefined && old.sourceRuleVersion === book.sourceRuleVersion && old.searchRequestId === book.searchRequestId;
          next.set(key, retained ? old as SearchBook : book);
          if (old === undefined) newBooks.push(book);
        }
        if (retainShared) {
          // Retain only cache-discovered variants. A replaced/removed raw source
          // bucket is authoritative and must not be resurrected by an old frame.
          let enabled: Set<string> | undefined = undefined;
          this.resultIndex.forEach((book: SearchBook, key: string): void => {
            if (!next.has(key) && !this.rawIdentityKeys.has(key)) {
              if (book.sourceId === 'local' || this.run === undefined) {
                next.set(key, book);
              } else {
                if (enabled === undefined) {
                  enabled = new Set(this.run.sources.map((source: SearchSource): string => source.sourceId));
                }
                if (enabled.has(book.sourceId)) next.set(key, book);
              }
            }
          });
        }
        const upserted: SearchBook[] = []; const removedKeys: string[] = [];
        next.forEach((book: SearchBook, key: string): void => { if (this.resultIndex.get(key) !== book) upserted.push(book); });
        for (const key of this.resultIndex.keys()) if (!next.has(key)) removedKeys.push(key);
        const changed = upserted.length > 0 || removedKeys.length > 0 || previous.kind !== 'results';
        if (changed) {
          presentation.results = Array.from(next.values());
          presentation.delta = { baseRevision: this.resultRevision, revision: this.resultRevision + 1,
            reset: previous.kind !== 'results', upserted, removedKeys };
          this.resultIndex = next;
        } else if (previous.kind === 'results') { presentation.results = previous.results; presentation.delta = previous.delta; }
        if (retainShared) this.rawIdentityKeys = rawKeys;
      }
      this.resultRevision = presentation.delta?.revision ?? this.resultRevision;
      if (retainShared) this.rawResultsInput = rawResults;
    } else {
      this.rawResultsInput = undefined;
      if (presentation.kind === 'loading' || presentation.kind === 'initial') {
        this.resultIndex.clear(); this.rawIdentityKeys.clear();
      }
    }
    this.presentation = presentation;
    this.emitPresentation(presentation);
    if (retainShared && this.unsubscribeBooks !== undefined) {
      if (newBooks.length > 0) {
        for (const book of newBooks) {
          this.pendingPresentRefreshIdentities.set(`${book.sourceId}\u0000${book.bookId}`,
            { sourceId: book.sourceId, bookId: book.bookId });
        }
      }
      if (this.pendingPresentRefreshIdentities.size > 0) {
        if (presentation.kind === 'results' && presentation.searching) {
          if (this.refreshDebounceTimer < 0) {
            this.refreshDebounceTimer = setTimeout((): void => {
              this.refreshDebounceTimer = -1;
              this.flushPendingPresentRefresh();
            }, SEARCH_SHARED_REFRESH_DEBOUNCE_MS);
          }
        } else {
          this.flushPendingPresentRefresh();
        }
      }
    }
  }

  private cancelPresentRefreshDebounce(): void {
    if (this.refreshDebounceTimer >= 0) {
      clearTimeout(this.refreshDebounceTimer);
      this.refreshDebounceTimer = -1;
    }
    this.pendingPresentRefreshIdentities.clear();
  }

  private flushPendingPresentRefresh(): void {
    if (this.refreshDebounceTimer >= 0) { clearTimeout(this.refreshDebounceTimer); this.refreshDebounceTimer = -1; }
    if (!this.sessionOpen || this.unsubscribeBooks === undefined || this.pendingPresentRefreshIdentities.size === 0) return;
    const identities = Array.from(this.pendingPresentRefreshIdentities.values());
    this.pendingPresentRefreshIdentities.clear();
    void this.refreshSharedBooks({ reset: false, identities });
  }

  private presentSources(sources: SearchSource[]): void { this.sources = sources; this.emitSources(sources); }
}
