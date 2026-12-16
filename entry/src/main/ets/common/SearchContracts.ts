import type { JsonObject } from '@reader/core-harmony';
import type { BookAuthorIdentityProof } from '../app/library/BookAuthorMetadata';
import type { ReaderSourceCategory } from './ReaderSourceCategoryTypes';

/**
 * A single `book.search` result. Reader Core serializes the domain `Book`
 * shape (`bookId`, `title`, `lastChapter`); the source identity is supplied by
 * the request that produced it, not guessed from a stale search cache.
 */
export type SearchBook = {
  /** Assigned when this exact identity first enters a query, before category filtering. */
  admittedOrder?: number;
  acquisition?: JsonObject;
  groupKey?: string;
  sourceId: string;
  sourceName: string;
  /** The source's own URL identity (legado `bookSourceUrl`). */
  bookSourceUrl: string;
  bookId: string;
  /** Exact detail URL/path emitted as Core's non-blank remote `bookId`. */
  detailUrl: string;
  /** Search sweep that produced this result; stale sweeps are rejected downstream. */
  searchRequestId: string;
  /** Opaque Core hash of the complete source rule definition. */
  sourceRuleVersion: string;
  category: ReaderSourceCategory;
  title: string;
  author: string;
  authorIdentity?: BookAuthorIdentityProof;
  coverUrl?: string;
  intro?: string;
  kind?: string;
  latestChapterTitle?: string;
  /** Typed continuation variables emitted by this exact search result. */
  variables: SearchBookVariable[];
};

/** Keep source variants distinct even when their titles or remote IDs coincide. */
export function searchBookKey(sourceId: string, bookId: string): string {
  return JSON.stringify([sourceId, bookId]);
}

export type SearchBookVariable = {
  name: string;
  value: string;
};

/**
 * A single `source.list` entry used by search intent selection. `enabled`
 * is the persisted Core state, not a presentation-derived default: callers
 * decide which of the returned sources may be searched.
 */
export type SearchSource = {
  sourceVersion?: string;
  sourceId: string;
  name: string;
  enabled: boolean;
  /** Source URL identity from `source.list`; falls back to sourceId when absent. */
  baseUrl?: string;
  /** Legado `bookSourceGroup`, trimmed; undefined when the source declares none. */
  group?: string;
  category: ReaderSourceCategory;
  /** Last Core source.check evidence, when the paired Core exposes reports. */
  health?: SearchSourceHealth;
};

export type SearchSourceHealth = {
  state: 'unknown' | 'passed' | 'failed' | 'stale';
  checkedAtMs?: number;
  mode?: 'search' | 'explore' | 'legacy';
  failedLevels?: string[];
};
