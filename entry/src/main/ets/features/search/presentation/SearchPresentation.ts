import type { SearchBook, SearchResultDelta, SearchSource } from '../application/SearchGateway';
import type { OperationFacts } from '../../../app/ReaderOperationFacts';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';

export type SearchSourceSkip = {
  sourceId: string;
  baseUrl?: string;
  reason: 'healthFailed' | 'cooldown';
};

export type SearchHistoryStatus = 'loading' | 'ready' | 'loadFailed' | 'clearFailed';

export interface SearchEntrySourceReadObservation {
  readonly session: number;
  readonly outcome: 'ready' | 'noSources' | 'allDisabled' | 'failed';
  readonly sourceCount?: number;
}

/** Entry history is independent of the current query/result presentation. */
export interface SearchHistoryProjection {
  history?: string[];
  historyStatus?: SearchHistoryStatus;
}

/** Small summary facts; result rows remain in SearchPresentation. */
export interface SearchOperationValue {
  resultCount: number;
  totalSourceCount: number;
  completedSourceCount: number;
  failedSourceCount: number;
}

export type SearchOperationFacts = OperationFacts<SearchOperationValue>;

export interface SearchIncompleteSource {
  sourceId: string;
  sourceVersion?: string;
  requestedPage: number;
  /** Owner diagnostic code; the UI maps known codes, never displays raw text. */
  reason: string;
}

export interface SearchIncompleteProjection {
  incompleteSourceCount?: number;
  incompleteSources?: SearchIncompleteSource[];
}

/**
 * The search page's full presentation. The three pre-search surfaces retain
 * recent history even when online sources are unavailable. `keyword` is the
 * Figma Input text; results are real Core
 * `search-book` entries decoded by SearchGateway.
 */
export interface SearchInitialPresentation extends SearchHistoryProjection {
  kind: 'initial';
  history: string[];
  historyStatus?: SearchHistoryStatus;
}

export interface SearchLoadingPresentation extends SearchHistoryProjection {
  kind: 'loading';
  keyword: string;
  operation?: SearchOperationFacts;
}

export interface SearchResultsPresentation extends SearchHistoryProjection, SearchIncompleteProjection {
  kind: 'results';
  delta?: SearchResultDelta;
  localSearchFailed?: boolean;
  sourceListFailed?: boolean;
  /** Safe classified text only; raw causes remain with the query owner. */
  localFailureMessage?: string;
  sourceListFailureMessage?: string;
  keyword: string;
  results: SearchBook[];
  /**
   * True while the source sweep is still running: the list already shows
   * partial results plus a trailing in-progress slot, and keeps updating as
   * each source lands. False once the first round has finished; this is not source exhaustion.
   */
  searching: boolean;
  /** A demanded later-page round is active; initial loading UI stays separate. */
  continuing?: boolean;
  hasMoreSources?: boolean;
  exhaustedSourceCount?: number;
  /** Enabled sources the sweep attempts in total. */
  totalSourceCount: number;
  /** Enabled sources finished (ok or failed) so far. */
  completedSourceCount: number;
  /** Enabled sources whose `book.search` failed so far. */
  failedSourceCount: number;
  /** Enabled sources omitted by current health evidence or failure cooldown. */
  skippedSourceCount?: number;
  skippedSources?: SearchSourceSkip[];
  /** True when the user stopped the sweep early (ACQ-02); partial results stay. */
  stopped?: boolean;
  operation?: SearchOperationFacts;
}

export interface SearchEmptyPresentation extends SearchHistoryProjection, SearchIncompleteProjection {
  kind: 'empty';
  localSearchFailed?: boolean;
  sourceListFailed?: boolean;
  /** Safe classified text only; raw causes remain with the query owner. */
  localFailureMessage?: string;
  sourceListFailureMessage?: string;
  keyword: string;
  /** Enabled sources the search actually attempted. */
  searchedSourceCount: number;
  /** Enabled sources whose `book.search` failed before this verdict. */
  failedSourceCount?: number;
  /** Enabled sources omitted by current health evidence or failure cooldown. */
  skippedSourceCount?: number;
  skippedSources?: SearchSourceSkip[];
  /** True when the sweep was stopped by the user before this verdict (ACQ-02). */
  stopped?: boolean;
  operation?: SearchOperationFacts;
}

export interface SearchErrorPresentation extends SearchHistoryProjection, SearchIncompleteProjection {
  kind: 'error';
  localSearchFailed?: boolean;
  sourceListFailed?: boolean;
  /** Safe classified text only; raw causes remain with the query owner. */
  localFailureMessage?: string;
  sourceListFailureMessage?: string;
  keyword: string;
  /** Enabled sources the search actually attempted. */
  searchedSourceCount: number;
  /** Enabled sources whose `book.search` failed; every source failed here. */
  failedSourceCount?: number;
  /** Enabled sources omitted by current health evidence or failure cooldown. */
  skippedSourceCount?: number;
  skippedSources?: SearchSourceSkip[];
  operation?: SearchOperationFacts;
}

/**
 * P0 add-source flow: zero or fully-disabled sources is a configuration gap,
 * not a search failure. Product-approved extension state (no Figma final
 * frame); it reuses the Empty layout.
 */
export interface SearchSourceRequiredPresentation extends SearchHistoryProjection {
  kind: 'sourceRequired';
  reason: 'noSources' | 'allDisabled';
  history: string[];
  historyStatus?: SearchHistoryStatus;
}

/** `source.list` itself failed; the search chain never started. */
export interface SearchSourceLoadErrorPresentation extends SearchHistoryProjection {
  kind: 'sourceLoadError';
  history: string[];
  historyStatus?: SearchHistoryStatus;
}

export type SearchPresentation =
  | SearchInitialPresentation
  | SearchLoadingPresentation
  | SearchResultsPresentation
  | SearchEmptyPresentation
  | SearchErrorPresentation
  | SearchSourceRequiredPresentation
  | SearchSourceLoadErrorPresentation;

/** Navigation-owned immutable snapshots. Never pass the payload through @Prop:
 * ArkUI clones nested objects there, destroying delta identity on every tick.
 * The component observes only a numeric revision and reads this stable owner.
 */
export class SearchPublication {
  private presentation: SearchPresentation = { kind: 'initial', history: [] };
  private shelfBooks: ShelfBook[] = [];
  private sources: SearchSource[] = [];
  private entrySourceRead: SearchEntrySourceReadObservation | undefined = undefined;

  publish(presentation: SearchPresentation): void { this.presentation = presentation; }
  updateShelf(books: ShelfBook[]): void { this.shelfBooks = books; }
  updateSources(sources: SearchSource[]): void { this.sources = sources; }
  updateEntrySourceRead(observation: SearchEntrySourceReadObservation | undefined): void {
    this.entrySourceRead = observation;
  }
  presentationAt(_revision: number): SearchPresentation { return this.presentation; }
  shelfAt(_revision: number): ShelfBook[] { return this.shelfBooks; }
  sourcesAt(_revision: number): SearchSource[] { return this.sources; }
  entrySourceReadAt(_revision: number): SearchEntrySourceReadObservation | undefined { return this.entrySourceRead; }
}
