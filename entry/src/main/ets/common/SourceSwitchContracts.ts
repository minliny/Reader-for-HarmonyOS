import type { JsonObject } from '@reader/core-harmony';
import type { ShelfBook } from '@reader/foundation-contracts';
import type { BookAuthorIdentityProof } from '../app/library/BookAuthorMetadata';
import { bookSearchDuration, readBookSearchTiming } from '../app/library/BookSearchTiming';
import type { ReaderSourceCategory } from './ReaderSourceCategoryTypes';
import type { RemoteReadingBookSeed, RemoteReadingSession, RemoteReadingTocEntry } from './reading/ReadingFlowTypes';
import type { RemoteReadingVariable } from './reading/RemoteReadingContract';

export { type RemoteReadingVariable, type RemoteReadingBookSeed, type RemoteReadingSession, type RemoteReadingTocEntry };

export const SOURCE_SWITCH_DISCOVERY_CONCURRENCY = 8;
export const SOURCE_SWITCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type SourceSwitchCandidate = {
  acquisitionState?: 'discovered' | 'catalogReady' | 'readable' | 'failed' | 'attemptFailed' | 'stale';
  acquisitionMessage?: string;
  verifiedChapterUrl?: string;
  sourceVersion?: string;
  searchVariables?: RemoteReadingVariable[];
  sourceId: string;
  sourceName?: string;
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
  latencyMs?: number;
  latencyKind?: 'search';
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

export const readSourceSwitchSearchTiming = readBookSearchTiming;

export function retainSourceSwitchSearchTiming(candidate: SourceSwitchCandidate): SourceSwitchCandidate {
  return candidate.latencyFromCache === true || bookSearchDuration(candidate) === undefined ? candidate :
    { ...candidate, latencyFromCache: true };
}

export function sourceSwitchCandidateKey(sourceId: string, bookUrl: string): string {
  return `${sourceId.length}:${sourceId}:${bookUrl.length}:${bookUrl}`;
}

export function sourceSwitchSourceCount(candidates: SourceSwitchCandidate[]): number {
  const sources = new Set<string>();
  for (const candidate of candidates) sources.add(candidate.sourceId);
  return sources.size;
}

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
