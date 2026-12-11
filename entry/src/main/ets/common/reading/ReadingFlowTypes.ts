import type { image } from '@kit.ImageKit';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '@reader/foundation-contracts';
import type { BookRequestOptions, BookRequestPriority } from '../BookRequestTypes';
import type { BookAuthorIdentityProof } from '../../app/library/BookAuthorMetadata';
import type { ReaderDirectoryTargetProof } from './ReaderDirectoryTargetProof';
import type { ReadingSessionChapter } from './ReadingSessionChapter';
import type {
  RemoteReadingHostCapabilityId,
  RemoteReadingIdentity,
  RemoteReadingVariable,
} from './RemoteReadingContract';
import type { RemoteReadingPositionContext } from './RemoteReadingPositionMigration';

export type ReadingGatewayImage = {
  pixelMap: image.PixelMap | undefined;
  fileUri: string;
  width: number;
  height: number;
  intrinsicWidth?: number;
  intrinsicHeight?: number;
  regionY?: number;
  revision: string;
};

/** Exact chapter presentation owned until its reader/preview closes. */
export type MangaDisplaySessionScope = {
  sourceId: string;
  bookId: string;
  chapterId: string;
  contentVersion: string;
  sourceRuleVersion: string;
  decodeRevision: string;
  preview: boolean;
};

export type ReadingGatewayImageCacheIdentity = {
  sourceId: string;
  bookId: string;
  chapterIndex: number;
  chapterId?: string;
  contentVersion: string;
  mangaDecodeRevision?: string;
  imageUrl: string;
  resourceRef?: string;
  baseUrl?: string;
};

export type ReadingGatewayImageChapterIdentity = {
  sourceId: string;
  bookId: string;
  chapterIndex: number;
  chapterId?: string;
  contentVersion: string;
  mangaDecodeRevision?: string;
};

export type RemoteReadingBookSeed = {
  contentKind?: 'text' | 'manga' | 'audio';
  sourceVersion?: string;
  sourceId: string;
  bookId: string;
  /** Exact detail URL/path produced by the source search result. */
  detailUrl: string;
  title: string;
  author: string;
  authorIdentity?: BookAuthorIdentityProof;
  coverUrl?: string;
  intro?: string;
  kind?: string;
  lastChapter?: string;
  /** Transient variables emitted by the search rule for this exact item. */
  searchVariables?: RemoteReadingVariable[];
};

export type RemoteReadingBookDetail = {
  contentKind?: 'text' | 'manga' | 'audio';
  title: string;
  author: string;
  authorIdentity?: BookAuthorIdentityProof;
  coverUrl?: string;
  intro?: string;
  kind?: string;
  lastChapter?: string;
};

export type RemoteReadingTocEntry = {
  navigable?: boolean;
  proofState?: string;
  resumeOnly?: boolean;
  level?: number;
  index: number;
  title: string;
  displayTitle?: string;
  isVip?: boolean;
  isPay?: boolean;
  contextTitle?: string;
  url: string;
  variables: RemoteReadingVariable[];
};

/** One validated current chapter; never a second durable/content cache. */
export type RemoteReadingPreparedChapter = {
  session: RemoteReadingSession;
  chapter: ReadingSessionChapter;
  projectionRevision: number;
  positionContext?: RemoteReadingPositionContext;
};

export type RemoteReadingSession = {
  contentKind?: 'text' | 'manga' | 'audio';
  sourceVersion?: string;
  /** Core-owned canonical catalog snapshot; absent on legacy caches. */
  catalogAt?: number;
  catalogVersion?: string;
  contextVersion?: string;
  preparedChapter?: RemoteReadingPreparedChapter;
  acquisitionMode: 'online' | 'offline';
  identity: RemoteReadingIdentity;
  detailUrl: string;
  tocUrl: string;
  book: RemoteReadingBookDetail;
  /** Search + detail variables, ready to be overridden by a TOC entry. */
  continuationVariables: RemoteReadingVariable[];
  continuationSourceVersion?: string | null;
  entries: RemoteReadingTocEntry[];
  hostRequirements: RemoteReadingHostCapabilityId[];
  requiresContextRefresh?: boolean;
  refreshRecommended?: boolean;
};

export type RemoteReadingProgress = {
  progressRevision?: string;
  bodyVersion?: string;
  processingVersion?: string;
  sourceId: string;
  bookId: string;
  chapterIndex: number;
  chapterOffset: number;
  chapterProgress: number;
  updatedAt: number;
  locationRevision?: string;
};

export type RemoteReadingProgressState =
  | { kind: 'missing'; progressRevision?: string }
  | { kind: 'restored'; progress: RemoteReadingProgress; progressRevision?: string };

export type RemoteReadingProgressUpdate = {
  deviceId?: string;
  directoryTargetProof?: ReaderDirectoryTargetProof;
  expectedProgressRevision?: string;
  expectedBodyVersion?: string;
  expectedProcessingVersion?: string;
  chapterIndex: number;
  chapterOffset: number;
  chapterProgress: number;
  locationRevision?: string;
};

export type RemoteReadingAnchor = {
  deviceId?: string;
  directoryTargetProof?: ReaderDirectoryTargetProof;
  bodyVersion?: string;
  processingVersion?: string;
  chapterIndex: number;
  chapterOffset: number;
  chapterProgress: number;
};

export type RemoteReadingOpenOptions = {
  forceRefresh?: boolean;
  /** The admitted manga coordinator requests a catalog only, never a text body. */
  allowMangaCatalog?: boolean;
  isCurrent?: () => boolean;
  /** Pause an owned queued acquisition without cancelling a started chain. */
  canDispatch?: () => boolean;
  /** Requirements known from source metadata; blocked Host semantics stop before I/O. */
  hostRequirements?: RemoteReadingHostCapabilityId[];
};

export interface BookAcquisitionCandidate {
  seed: RemoteReadingBookSeed;
  catalogReady: boolean;
  failed: boolean;
}

export interface BookAcquisitionChange {
  reset: boolean;
  identities: RemoteReadingIdentity[];
  shelfChanged?: boolean;
  searchEcho?: boolean;
}

export interface BookPreparationOpenOptions extends RemoteReadingOpenOptions {
  preparationRevision?: number;
}

export type BookAcquisitionAdmission = {
  session: RemoteReadingSession;
  /** A refresh started after a fresh cached session was admitted. */
  backgroundRefresh?: Promise<RemoteReadingSession>;
};

export interface RemoteReadingEntryInput {
  seed: RemoteReadingBookSeed;
  sourceName: string;
  /** Display-only search-group cover; canonical acquisition metadata remains source-owned. */
  displayCoverUrl?: string;
  shelfSnapshot?: ShelfBook;
  /** Current Core shelf projection can establish presence, never absence. */
  shelfBooks?: ShelfBook[];
  fromSearch?: boolean;
  sourceSwitchPending?: boolean;
  resumeImmediately?: boolean;
  fallbackSeeds?: RemoteReadingBookSeed[];
  fallbackSourceNames?: string[];
  candidates?: BookAcquisitionCandidate[];
  validatedSession?: RemoteReadingSession;
  retainedSession?: RemoteReadingSession;
  retainAdmissionThroughProbe?: boolean;
}

export type ReadingDownloadAction = 'download' | 'pause' | 'resume' | 'cancel' | 'delete';
export interface ReadingDownloadExpectedChapter {
  chapterIndex: number;
  chapterId: string;
  /** Null confirms that the displayed catalog had no manga manifest. */
  manifestVersion?: string | null;
}
export interface ReadingDownloadTarget {
  book: ShelfBook;
  chapterIndexes?: number[];
  expectedChapters?: ReadingDownloadExpectedChapter[];
}
export interface ReadingDownloadAcceptance {
  key: string;
  accepted: boolean;
  alreadyRunning: boolean;
  requestedChapters: number;
}

export interface ReadingDownloadCoordinatorPort {
  submit(session: RemoteReadingSession, indexes?: number[]): Promise<ReadingDownloadAcceptance>;
  operate(action: ReadingDownloadAction, target: ReadingDownloadTarget): Promise<ReadingDownloadAcceptance | undefined>;
}

export interface ReadingBookAcquisitionPort {
  sourceRegistryRevision?(): number;
  presentationContentKind?(seed: RemoteReadingBookSeed): 'text' | 'manga' | 'audio' | undefined;
  readingProjectionRevision(): number;
  hasCurrentCatalogProjection(session: RemoteReadingSession): boolean;
  acquireBook(seed: RemoteReadingBookSeed, options?: BookPreparationOpenOptions, priority?: BookRequestPriority): Promise<RemoteReadingSession>;
  acquireBookWithBackgroundRefresh(
    seed: RemoteReadingBookSeed,
    options?: RemoteReadingOpenOptions,
    priority?: BookRequestPriority,
    canDispatchBackground?: () => boolean,
  ): Promise<BookAcquisitionAdmission>;
  visibilityChanged?(): void;
  currentSourceVersion(sourceId: string): Promise<string | undefined>;
  beginAttempt(): number;
  reportVerdict(
    session: RemoteReadingSession,
    chapterIndex: number,
    chapterUrl: string,
    contentVersion: string,
    bodyVersion: string | undefined,
    processingVersion: string | undefined,
    message?: string,
    checkedAt?: number,
    isCurrent?: () => boolean,
  ): Promise<void>;
  request(method: string, params?: JsonObject, options?: BookRequestOptions, priority?: BookRequestPriority): Promise<ReaderCoreResultEvent>;
}
