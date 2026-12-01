import { type BookAuthorIdentityProof } from '../../../app/library/BookAuthorMetadata';
import { bookSearchDuration, readBookSearchTiming } from '../../../app/library/BookSearchTiming';
import type { JsonObject } from '@reader/core-harmony';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { type RemoteReadingVariable } from '../../reading/application/RemoteReadingContract';
import { type RemoteReadingBookSeed, type RemoteReadingSession, type RemoteReadingTocEntry } from '../../reading/application/RemoteReadingFlowGateway';
import { type ReaderSourceCategory } from './ReaderSourceCategory';

export { type RemoteReadingVariable, type RemoteReadingBookSeed, type RemoteReadingSession, type RemoteReadingTocEntry };

// Legado caps ChangeBookSourceDialog at nine workers. Keep one lane in reserve
// for the foreground reading session while avoiding one unbounded request per
// imported source.
export const SOURCE_SWITCH_DISCOVERY_CONCURRENCY = 8;
export const SOURCE_SWITCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Page-facing source-switch candidate. Discovery supplies the stable book
 * identity; the detail/TOC/content probe supplies the chapter and response
 * time fields persisted through Core `search-book.*` storage.
 */
export type SourceSwitchCandidate = {
  acquisitionState?: 'discovered' | 'catalogReady' | 'readable' | 'failed' | 'attemptFailed' | 'stale';
  acquisitionMessage?: string;
  verifiedChapterUrl?: string;
  sourceVersion?: string;
  searchVariables?: RemoteReadingVariable[];
  sourceId: string;
  sourceName?: string;
  /** Display-only provider family; sourceId/bookUrl remain the identity. */
  providerFamily?: string;
  providerFamilyCount?: number;
  category: ReaderSourceCategory;
  sourceOrder?: number;
  bookUrl: string;
  bookName: string;
  author?: string;
  authorIdentity?: BookAuthorIdentityProof;
  coverUrl?: string;
  latestChapterTitle?: string;
  currentChapterTitle?: string;
  currentChapterIndex?: number;
  chapterWordCount?: number;
  checkedAt?: number;
  /** Version-bound source search duration; never first-image/content latency. */
  latencyMs?: number;
  latencyKind?: 'search';
  /** A version-bound measurement retained from an earlier search. */
  latencyFromCache?: boolean;
  latencyMeasuredAt?: number;
  offline?: boolean;
  timeout?: boolean;
  isCurrent?: boolean;
};

export interface SourceSwitchSweepProgress {
  checked: number;
  total: number;
}

export type SourceSwitchProbeQuery = {
  contentKind?: 'text' | 'manga';
  sourceId: string;
  bookId: string;
  bookName: string;
  author: string;
  authorIdentity?: BookAuthorIdentityProof;
  sourceVersion?: string;
  currentChapterIndex: number;
  currentChapterTitle: string;
};

export type SourceSwitchRegistryEntry = {
  sourceId: string;
  sourceName: string;
  sourceOrder: number;
  sourceVersion?: string;
  category: ReaderSourceCategory;
  baseUrl?: string;
  providerFamily: string;
};

export type SourceSwitchCachedChapter = {
  title: string;
  index?: number;
};

export type SourceSwitchSearchSample = {
  sourceVersion?: string;
  latencyMs: number;
  measuredAt: number;
};

/** Shared by live Search seeds and persisted candidate projection. Legacy
 * body respondTime and timing from another source rule are never admitted. */
export const readSourceSwitchSearchTiming = readBookSearchTiming;

/** An earlier search may supply display evidence, but never a measurement
 * for the sweep that is starting now. */
export function retainSourceSwitchSearchTiming(candidate: SourceSwitchCandidate): SourceSwitchCandidate {
  return candidate.latencyFromCache === true || bookSearchDuration(candidate) === undefined ? candidate :
    { ...candidate, latencyFromCache: true };
}

/** Stable identity shared by discovery, rendering, and click admission. */
export function sourceSwitchCandidateKey(sourceId: string, bookUrl: string): string {
  return `${sourceId.length}:${sourceId}:${bookUrl.length}:${bookUrl}`;
}

/** Match the search card's distinct-source unit; alternate URLs stay selectable. */
export function sourceSwitchSourceCount(candidates: SourceSwitchCandidate[]): number {
  const sources = new Set<string>();
  // Status text counts selectable source identities. Provider-family folding
  // only changes the visible row; sourceId/bookUrl remain the exact action
  // target and alternate rules must still be counted as distinct sources.
  for (const candidate of candidates) sources.add(candidate.sourceId);
  return sources.size;
}

/** The current shelf binding is context, not a selectable alternate source. */
export function sourceSwitchIsAlternative(candidate: SourceSwitchCandidate): boolean {
  return candidate.isCurrent !== true;
}

export function deduplicateSourceSwitchCandidates(
  candidates: SourceSwitchCandidate[],
): SourceSwitchCandidate[] {
  const result: SourceSwitchCandidate[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(candidate);
  }
  return result;
}

export type SourceSwitchDiscoveryOutcome =
  | { kind: 'sources'; candidates: SourceSwitchCandidate[]; incompleteSourceCount?: number }
  | { kind: 'noSources'; incompleteSourceCount?: number };

export type SourceSwitchTargetTocEntry = {
  index: number;
  title: string;
  url: string;
  variables: JsonObject;
};

export type SourceSwitchTargetToc = {
  /** The already acquired catalog/context is handed to the existing reader. */
  readingSession: RemoteReadingSession;
  sourceId: string;
  bookId: string;
  bookName: string;
  author: string;
  coverUrl?: string;
  latestChapterTitle?: string;
  intro?: string;
  kind?: string;
  tocUrl: string;
  variables: JsonObject;
  entries: SourceSwitchTargetTocEntry[];
};

export type SourceSwitchNewTocEntry = {
  chapterId: string;
  chapterTitle: string;
  chapterUrl: string;
  order: number;
};

export type SourceSwitchTarget = {
  sourceId: string;
  bookId: string;
  title: string;
  author?: string;
  coverUrl?: string;
  intro?: string;
  kind?: string;
  lastChapter?: string;
};

export type SourceSwitchCommitParams = {
  operationId?: string;
  sequence?: number;
  from: { sourceId: string; bookId: string };
  target: SourceSwitchTarget;
  newToc: SourceSwitchNewTocEntry[];
  currentChapterTitle: string;
  currentChapterIndex: number;
  updatedAt: number;
};

export interface SourceSwitchOperationHead { operationId: string; sequence: number; }
export interface SourceSwitchTransactionProjection {
  operationId: string;
  sequence: number;
  payloadFingerprint: string;
  from: { sourceId: string; bookId: string };
  target: { sourceId: string; bookId: string };
  phase: 'pending' | 'finalized' | 'rolledBack';
  commit: SourceSwitchCommittedOutcome;
  restoredBook?: ShelfBook;
}
export interface SourceSwitchOperationQuery {
  head?: SourceSwitchOperationHead;
  transaction?: SourceSwitchTransactionProjection;
}

/** Core-owned durable transaction identity. Harmony never receives the journal. */
export type SourceSwitchTransactionId = string;

export type SourceSwitchCommitOutcome =
  | SourceSwitchCommittedOutcome
  | { status: 'failed'; error: string; transactionId?: SourceSwitchTransactionId };

export interface SourceSwitchCommittedOutcome {
    status: 'success';
    book: ShelfBook;
    matchedChapter: SourceSwitchNewTocEntry;
    transactionId: SourceSwitchTransactionId;
}

export type SourceSwitchRollbackResult = {
  transactionId: SourceSwitchTransactionId;
  changed: boolean;
  restoredBook: ShelfBook;
};

export type PendingSourceSwitch = {
  transactionId: SourceSwitchTransactionId;
  fromSourceId: string;
  fromBookId: string;
  targetSourceId: string;
  targetBookId: string;
};


/**
 * Pure mapping from a discovered candidate + its fetched TOC into the
 * `source.switch.commit` params. Keeps Index thin and the mapping testable.
 */
export function buildSourceSwitchCommitParams(
  from: { sourceId: string; bookId: string },
  candidate: SourceSwitchCandidate,
  toc: SourceSwitchTargetToc,
  currentChapterTitle: string,
  currentChapterIndex: number,
  updatedAt: number,
): SourceSwitchCommitParams {
  if (candidate.sourceId !== toc.sourceId || candidate.bookUrl !== toc.bookId ||
    toc.readingSession.identity.sourceId !== toc.sourceId || toc.readingSession.identity.bookId !== toc.bookId) {
    throw new Error('source switch candidate and acquired catalog identities do not match');
  }
  const target: SourceSwitchTarget = {
    sourceId: toc.sourceId,
    bookId: toc.bookId,
    title: toc.bookName,
    author: toc.author,
    intro: toc.intro,
    kind: toc.kind,
    lastChapter: toc.latestChapterTitle,
  };
  if (toc.coverUrl !== undefined) {
    target.coverUrl = toc.coverUrl;
  }
  const newToc: SourceSwitchNewTocEntry[] = [];
  for (const entry of toc.entries) {
    newToc.push({
      chapterId: entry.url,
      chapterTitle: entry.title,
      chapterUrl: entry.url,
      order: entry.index,
    });
  }
  return {
    from,
    target,
    newToc,
    currentChapterTitle,
    currentChapterIndex,
    updatedAt,
  };
}
