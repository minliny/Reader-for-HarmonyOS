import type { MangaTileDecodeTarget } from './MangaTileGeometry';
import type { image } from '@kit.ImageKit';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '@reader/foundation-contracts';
import type { BookRequestOptions, BookRequestPriority } from '../BookRequestTypes';
import type { BookAuthorIdentityProof } from '../../app/library/BookAuthorMetadata';
import type { ReaderDirectoryTargetProof } from './ReaderDirectoryTargetProof';
import type { ReaderOperationRuntimePort } from '../ReaderRuntimeOwnerPort';
import type { ReadingSessionChapter } from './ReadingSessionChapter';
import type {
  RemoteReadingHostCapabilityId,
  RemoteReadingIdentity,
  RemoteReadingVariable,
} from './RemoteReadingContract';
import type { RemoteReadingPositionContext } from './RemoteReadingPositionMigration';
import type { ReadingDownloadServiceHost } from './ReadingDownloadServices';
import type { DiscoverySkippedSource } from '../DiscoverySkippedSources';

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
  detailUrlSourceVersion?: string;
  sourceId: string;
  bookId: string;
  /** Exact detail URL/path produced by the source search result. */
  detailUrl: string;
  title: string;
  author: string;
  authorIdentity?: BookAuthorIdentityProof;
  coverUrl?: string;
  customCoverUrl?: string;
  customCoverSourceId?: string;
  effectiveCoverUrl?: string;
  effectiveCoverSourceId?: string;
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
  customCoverUrl?: string;
  customCoverSourceId?: string;
  effectiveCoverUrl?: string;
  effectiveCoverSourceId?: string;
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
  authorizedDetailUrl?: string;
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
  /** Core `change.bookSource` diagnostics, preserved verbatim when present. */
  skippedSources?: DiscoverySkippedSource[];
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
  expectedCatalogVersion?: string;
}
export interface ReadingDownloadAcceptance {
  key: string;
  accepted: boolean;
  alreadyRunning: boolean;
  requestedChapters: number;
}

export interface ReadingDownloadClearFence {
  readonly ready?: Promise<void>;
  commit(): Promise<void>;
  rollback(): void;
  markUnknown?(): Promise<void>;
}

export interface ReadingDownloadCoordinatorPort {
  submit(session: RemoteReadingSession, indexes?: number[]): Promise<ReadingDownloadAcceptance>;
  operate(action: ReadingDownloadAction, target: ReadingDownloadTarget): Promise<ReadingDownloadAcceptance | undefined>;
  fenceBookClear?(book: ReadingDownloadTarget['book']): ReadingDownloadClearFence;
  notifyMangaBookChanged?(
    book: ReadingDownloadTarget['book'],
    action: 'deleteDownloads' | 'releaseRetention',
    chapterIndexes?: number[],
    deleteOutcome?: {
      removedVersions: number;
      protectedVersions: number;
      removedIndexes?: number[];
      protectedIndexes?: number[];
    },
  ): Promise<void> | void;
}

export interface ReadingBookAcquisitionPort {
  sourceRegistryRevision?(): number;
  presentationContentKind?(seed: RemoteReadingBookSeed): 'text' | 'manga' | 'audio' | undefined;
  readingProjectionRevision(sourceId: string, bookId: string): number;
  hasCurrentCatalogProjection(session: RemoteReadingSession, current: () => boolean): Promise<boolean>;
  acquireBook(seed: RemoteReadingBookSeed, options?: BookPreparationOpenOptions, priority?: BookRequestPriority): Promise<RemoteReadingSession>;
  acquireBookWithBackgroundRefresh(
    seed: RemoteReadingBookSeed,
    options?: RemoteReadingOpenOptions,
    priority?: BookRequestPriority,
    canDispatchBackground?: () => boolean,
  ): Promise<BookAcquisitionAdmission>;
  visibilityChanged?(): void;
  resumeReadingPreparations?(allowed: () => boolean, allowCatalogAcquisition?: () => boolean): Promise<void>;
  backgroundReadingProgressConfirmed?(sourceId: string, bookId: string): void;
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

export interface ReadingImageClearScope {
  sourceId: string;
  bookId: string;
  manga: boolean;
  chapterIndex?: number;
}

export interface ReadingImageResourcesPort {
  readonly storage: {
    clearChapter(sourceId: string, bookId: string, chapterIndex: number): Promise<void>;
    captureClearFiles?(scope: ReadingImageClearScope): Promise<string[]>;
  };
  loadReadingImage(sourceId: string, bookId: string, chapterIndex: number, contentVersion: string,
    imageUrl: string, baseUrl: string | undefined, allowNetwork: boolean, isCurrent?: () => boolean,
    resourceRef?: string, mangaPosition?: number, expectedSourceVersion?: string, mangaPreview?: boolean,
    mangaDecodeRevision?: string, mangaDisplaySessionId?: number, mangaDecodeTarget?: MangaTileDecodeTarget): Promise<ReadingGatewayImage>;
  readMangaImageForSave(identity: ReadingGatewayImageCacheIdentity, sourceRuleVersion: string,
    allowNetwork: boolean, current: () => boolean): Promise<Uint8Array | undefined>;
  prefetchReadingImage(identity: ReadingGatewayImageCacheIdentity, isCurrent?: () => boolean,
    expectedSourceVersion?: string, allowNetwork?: boolean,
    priority?: 'foreground' | 'chapter' | 'background' | 'download', canDispatch?: () => boolean): Promise<void>;
  beginMangaDisplaySession(scope: MangaDisplaySessionScope, isCurrent: () => boolean): number;
  endMangaDisplaySession(sessionId: number): void;
  tryAcquireMangaPreparedImage(sessionId: number, scope: MangaDisplaySessionScope, resourceRef: string,
    mangaPosition: number, isCurrent: () => boolean): ReadingGatewayImage | undefined;
  markOfflineImageChapterComplete(chapter: ReadingGatewayImageChapterIdentity,
    resources: ReadingGatewayImageCacheIdentity[], isCurrent?: () => boolean): Promise<void>;
  isOfflineImageChapterComplete(chapter: ReadingGatewayImageChapterIdentity, manga?: boolean,
    isCurrent?: () => boolean): Promise<boolean>;
  clearCapturedFiles?(scope: ReadingImageClearScope, files: string[], current: () => boolean): Promise<void>;
  clearOfflineBookImages(sourceId: string, bookId: string, manga?: boolean): Promise<void>;
  listMangaDownloadChapters(sourceId: string, bookId: string, isCurrent?: () => boolean):
    Promise<Array<{ sourceId: string; bookId: string; chapterId: string; }>>;
  listMangaDownloadVersions(chapter: { sourceId: string; bookId: string; chapterId: string; },
    isCurrent?: () => boolean): Promise<string[]>;
  deleteMangaDownload(chapter: { sourceId: string; bookId: string; chapterId: string; },
    manifestVersion: string, isCurrent?: () => boolean): Promise<boolean>;
  invalidateMangaClassifications(scope?: { sourceId: string; bookId: string; chapterId?: string; }): void;
  releaseReadingImage(fileUri: string, pixelMap?: image.PixelMap): void;
}

export interface ReadingDownloadsPort {
  getDownloadCoordinator(): ReadingDownloadCoordinatorPort;
  waitForDownloadStorageIdle(): Promise<void>;
  releaseLegacyDownloadProtection(sourceId: string, bookId: string, chapterIndexes?: number[]): Promise<void>;
}

export interface ReadingLocalBookFilesPort {
  retainedLocalBookSourcePath(bookId: string, isCurrent: () => boolean): Promise<string | undefined>;
}

export interface ReadingEntryPreparationsPort {
  setForeground(foreground: boolean, catalogAllowed: boolean): void;
  setPaused(paused: boolean): void;
  setVisibleBooks(seeds: RemoteReadingBookSeed[]): void;
  noteReadingPreparationIntent(sourceId: string, bookId: string): void;
  preparePersistedShelf(revision: string, loadSeeds: (current: () => boolean) =>
    Promise<RemoteReadingBookSeed[] | undefined>, allowed: () => boolean): Promise<void>;
  observeDeepReadingPrefetchNetwork(advance: () => void): () => void;
  deepReadingPrefetchNetworkAllowed(): boolean;
  canDeepReadingPrefetchWrite(current: () => boolean): Promise<boolean>;
  isMangaPreparationForeground(): boolean;
  readingProjectionRevision?(sourceId: string, bookId: string): number;
  captureContentValidity(sourceId: string, bookId: string, allowTeardownDrain?: boolean): () => boolean;
  captureMangaImageContentValidity(sourceId: string, bookId: string): () => boolean;
}

export interface ReadingResourceRuntimePort {
  readonly imageResources?: ReadingImageResourcesPort;
  readonly downloads?: ReadingDownloadsPort;
  readonly localBooks?: ReadingLocalBookFilesPort;
}

export interface ReadingEntryPreparationRuntimePort {
  readingEntryPreparations?(): ReadingEntryPreparationsPort;
}

/** Runtime surface consumed by download gateways without importing reading session types. */
export interface ReadingDownloadRuntimePort extends ReaderOperationRuntimePort,
  ReadingResourceRuntimePort, ReadingEntryPreparationRuntimePort, ReadingDownloadServiceHost {
  supportsCoreCapability?(capability: string): boolean;
  bookAcquisitions?(): ReadingBookAcquisitionPort;
  requestBook?(method: string, params?: JsonObject, options?: BookRequestOptions,
    priority?: 'foreground' | 'background'): Promise<ReaderCoreResultEvent>;
}

export function readingImageResourcesOf(runtime: ReadingResourceRuntimePort): ReadingImageResourcesPort {
  if (runtime.imageResources === undefined) throw new Error('READING_IMAGE_RESOURCES_UNAVAILABLE');
  return runtime.imageResources;
}

export function readingDownloadsOf(runtime: ReadingResourceRuntimePort): ReadingDownloadsPort {
  if (runtime.downloads === undefined) throw new Error('READING_DOWNLOADS_UNAVAILABLE');
  return runtime.downloads;
}

export function readingEntryPreparationsOf(runtime: ReadingEntryPreparationRuntimePort): ReadingEntryPreparationsPort {
  const preparations = runtime.readingEntryPreparations?.();
  if (preparations === undefined) throw new Error('READING_ENTRY_PREPARATIONS_UNAVAILABLE');
  return preparations;
}
