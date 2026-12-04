import { BookSearchPageProgress } from '../../../app/library/BookSearchPageProgress';
import { type HttpTransportFailureSummary } from '../../../common/ErrorMessage';
import { searchBookWithAdmission, type SearchBook, type SearchSource } from './SearchGateway';
import type { SearchSourceSkip } from '../presentation/SearchPresentation';

export const HOST_TRANSPORT_FAILURE_TRIP_COUNT = 2;
/** Bounded automatic empty-result continuation rounds before settling as empty. */
export const MAX_EMPTY_CONTINUATION_ROUNDS = 2;
/** A failed live request is cooled down exponentially across retries; explicit retry bypasses it. */
export const SOURCE_FAILURE_COOLDOWN_MS = [60 * 1000, 180 * 1000, 600 * 1000];
export const MAX_SOURCE_COOLDOWN_ENTRIES = 256;

export interface SourceCooldownEntry {
  until: number;
  streak: number;
}

/** One isolated source failure; healthy sources continue in the same search. */
export interface WorkerFailure {
  source: SearchSource;
  error: string;
  diagnostic?: HttpTransportFailureSummary;
}

export type SearchBranchStatus = 'running' | 'done' | 'failed';

export function hostOfSearchUrlText(value: string): string {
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

/** Query ownership survives stop/retry and is independent of a rendered frame. */
export class SearchQueryRun {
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
