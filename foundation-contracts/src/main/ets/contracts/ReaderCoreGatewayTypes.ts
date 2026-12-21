export type ShelfReadingPosition = {
  chapterIndex: number;
  chapterOffset: number;
  updatedAt: number;
  locationRevision?: string;
  bodyVersion?: string;
  processingVersion?: string;
};

export type ShelfBook = {
  sourceId: string;
  /** Core projects the existing durable source registry, independent of source.list. */
  sourceName?: string;
  bookId: string;
  title: string;
  author: string;
  /** Core-owned book kind. Local imports use values such as `TXT` / `EPUB`. */
  kind?: string;
  /** Core media type, independent of format/genre and preserved in shelf display. */
  contentKind?: 'text' | 'manga' | 'audio';
  coverUrl?: string;
  customCoverUrl?: string;
  customCoverSourceId?: string;
  effectiveCoverUrl?: string;
  effectiveCoverSourceId?: string;
  intro?: string;
  lastChapter?: string;
  addedAt: number;
  lastReadAt?: number;
  group?: string;
  sortIndex?: number;
  unreadCount?: number;
  lastCheckAt?: number;
  currentChapterTitle?: string;
  currentChapterIndex?: number;
  chapterCount?: number;
  /** Whole-book progress in basis points, 0..10000. */
  readProgress?: number;
  readingPosition?: ShelfReadingPosition;
  /** Exact local original is still expected by the current restored library. */
  localOriginalMissing?: boolean;
};

export type BookshelfState = {
  books: ShelfBook[];
  total: number;
  unfilteredTotal?: number;
  unfilteredOnlineTotal?: number;
  projectionRevision?: string;
  changed?: boolean;
  offset?: number;
  anchorFound?: boolean;
};

export type ShelfBookUpsert = {
  sourceId: string;
  bookId: string;
  title: string;
  author: string;
  coverUrl?: string;
  intro?: string;
  kind?: string;
  lastChapter?: string;
};

export type BookshelfAddReceipt = {
  sourceId: string;
  bookId: string;
  created: boolean;
  addedAt: number;
};

export type BookshelfRemoveTarget = {
  sourceId: string;
  bookId: string;
};

export type BookshelfListParams = {
  anchor?: BookshelfRemoveTarget;
  pageProjection?: boolean;
  membershipOnly?: boolean;
  projectionRevision?: string;
  readingState?: string;
  sourceKind?: string;
  contentKind?: 'all' | 'text' | 'manga';
  group?: string;
  hasGroup?: boolean;
  offset?: number;
  hasReadingProgress?: boolean;
  sortBy?: 'manual' | 'addedAt' | 'lastReadAt' | 'title' | 'author';
  sortDirection?: 'ascending' | 'descending';
  limit?: number;
};

export type BookshelfRemoveBatchReceipt = {
  requestedCount: number;
  uniqueCount: number;
  removedTargets: BookshelfRemoveTarget[];
  missingTargets: BookshelfRemoveTarget[];
  duplicateTargets: BookshelfRemoveTarget[];
};

/** Actual Core dispatch/ACK observation, before any independent Host cleanup. */
export interface BookshelfRemovalObservation<T> {
  dispatched: () => void;
  confirmed: (value: T) => void;
  rejectedBeforeExecution: () => void;
}
