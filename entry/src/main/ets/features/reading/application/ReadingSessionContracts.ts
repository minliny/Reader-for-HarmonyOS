import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReadingSessionProgressReceipt } from './ReadingSessionProgressOwner';

/**
 * The source-specific acquisition state admitted into one reader instance.
 * Remote URL/rule variables remain inside the already-opened remote session;
 * the renderer only sees this discriminant through the session controller.
 */
export type ReadingSessionSource =
  | { kind: 'local' }
  | {
      kind: 'remote';
      session?: RemoteReadingSession;
      seed?: RemoteReadingBookSeed;
      onSessionReady?: (session: RemoteReadingSession) => void;
    };

export interface ReadingSessionOpenIntent {
  sourceId: string;
  bookId: string;
  remoteSession?: RemoteReadingSession;
  remoteBookSeed?: RemoteReadingBookSeed;
  /** Prepared body reuse bypasses the cold snapshot's atomic pending check. */
  hasPreparedEntry?: boolean;
  sourceSwitchTransactionId?: string;
  isCurrent: () => boolean;
  resolveSourceSwitchTransactionId: (sourceId: string, bookId: string) => Promise<string | undefined>;
  onRemoteSessionReady: (session: RemoteReadingSession) => void;
}

/**
 * One literal occurrence in Core's source-scoped chapter cache. Both local
 * and remote reading sessions use this DTO. Search covers every currently
 * materialized chapter occurrence and never changes acquisition state.
 */
export type ReadingContentSearchResult = {
  positionScope?: RemoteReadingPositionScope;
  sourceId: string;
  bookId: string;
  bookName: string;
  chapterIndex: number;
  chapterOffset: number;
  matchLength: number;
  snippetStart: number;
  chapterTitle: string;
  snippet: string;
};

/** One bounded page of source-scoped cached-content matches. */
export type ReadingContentSearchPage = {
  results: ReadingContentSearchResult[];
  offset: number;
  limit: number;
  hasMore: boolean;
  nextCursor?: string;
};

export interface ReadingContentSearchCacheScope {
  cachedChapters: number;
  totalChapters: number;
}

export type ReadingSessionCommittedProgress = ReadingSessionProgressReceipt;
