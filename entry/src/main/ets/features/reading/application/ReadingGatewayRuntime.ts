import type { ReaderOperationRuntimePort } from '../../../common/ReaderRuntimeOwnerPort';
import type { BookRequestOptions } from '../../../app/BookRequestScheduler';
import type { ReadingSessionProgressReceipt } from './ReadingSessionProgressOwner';
import type { common } from '@kit.AbilityKit';
import type { image } from '@kit.ImageKit';
import type {
  JsonObject,
  ReaderCoreResultEvent,
} from '@reader/core-harmony';
import type {
  ReadingGatewayImage,
  MangaDisplaySessionScope,
  ReadingGatewayImageCacheIdentity,
  ReadingGatewayImageChapterIdentity,
  RemoteReadingSession,
  ReadingBookAcquisitionPort,
  ReadingDownloadCoordinatorPort,
} from '../../../common/reading/ReadingFlowTypes';
export type {
  ReadingGatewayImage,
  MangaDisplaySessionScope,
  ReadingGatewayImageCacheIdentity,
  ReadingGatewayImageChapterIdentity,
} from '../../../common/reading/ReadingFlowTypes';

/** The only Core request surface feature gateways may consume. */
export interface ReadingGatewayRuntime extends ReaderOperationRuntimePort {
  /** One upgrade drain shared across reading entry and live progress writes. */
  drainLegacyReadingProgress?(sourceId?: string, bookId?: string): Promise<ReadingSessionProgressReceipt | undefined>;
  getReadingRecordGateway?(): { currentDeviceId(): Promise<string> };
  /** Qualified background ACK only; reuses the existing shelf change channel. */
  notifyBackgroundReadingProgressConfirmed?(sourceId: string, bookId: string): void;
  /** Existing Ability context supplies only platform IO to finite mutation intents. */
  getUIAbilityContext?(): common.UIAbilityContext;
  /** Ephemeral debug observation; never part of the persisted reading contract. */
  subscribeMangaOfflineProbe?(listener: (state: string) => void): () => void;
  finishMangaOfflineProbe?(sourceId: string, bookId: string): void;
  /** Optional preparation has read authority only; foreground gateways own repairs. */
  readonly allowSourceContentCorrection?: boolean;
  /** Runtime/content lifetime for already displayed position persistence. */
  captureReadingContentValidity?(sourceId: string, bookId: string): () => boolean;
  /** Accepted explicit downloads outlive page/catalog metadata reads, while
   * source/content/restore mutations revoke their original resource epoch. */
  captureMangaImageContentValidity?(sourceId: string, bookId: string): () => boolean;
  getDownloadCoordinator?(): ReadingDownloadCoordinatorPort;
  waitForDownloadStorageIdle?(): Promise<void>;
  releaseLegacyDownloadProtection?(sourceId: string, bookId: string, chapterIndexes?: number[]): Promise<void>;
  supportsCoreCapability?(capability: string): boolean;
  /** Read one bounded persisted entry through the dedicated storage operation. */
  readPreparedEntryAsync?(params: JsonObject): Promise<JsonObject>;
  /** Existing immutable local archive for optional background parser upgrades. */
  retainedLocalBookSourcePath?(bookId: string, isCurrent: () => boolean): Promise<string | undefined>;
  /** Read-only catalog proof for preparation runtimes without acquisition authority. */
  hasCurrentCatalogProjection?(session: RemoteReadingSession): boolean;
  bookAcquisitions?(): ReadingBookAcquisitionPort;
  request(
    method: string,
    params?: JsonObject,
    options?: BookRequestOptions,
  ): Promise<ReaderCoreResultEvent>;

  requestBook?(method: string, params?: JsonObject, options?: BookRequestOptions,
    priority?: 'foreground' | 'background'): Promise<ReaderCoreResultEvent>;
  allowOptionalMangaPreparation?(allowUnderMemoryPressure?: boolean): boolean;
  captureOptionalMangaPreparation?(): () => boolean;
  isMangaPreparationForeground?(): boolean;

  /**
   * Optional in pure gateway tests; production ReaderRuntimeOwner implements
   * it with Core `source.imageRequest` plus the existing Host HTTP adapter.
   */
  loadReadingImage?(
    sourceId: string,
    bookId: string,
    chapterIndex: number,
    contentVersion: string,
    imageUrl: string,
    baseUrl: string | undefined,
    allowNetwork: boolean,
    isCurrent?: () => boolean,
    resourceRef?: string,
    mangaPosition?: number,
    expectedSourceVersion?: string,
    mangaPreview?: boolean,
    mangaDecodeRevision?: string,
    mangaDisplaySessionId?: number,
  ): Promise<ReadingGatewayImage>;

  beginMangaDisplaySession?(scope: MangaDisplaySessionScope, isCurrent: () => boolean): number;
  endMangaDisplaySession?(sessionId: number): void;
  /** Synchronous prepared-file lease; no byte I/O, hashing or native decode. */
  tryAcquireMangaPreparedImage?(sessionId: number, scope: MangaDisplaySessionScope, resourceRef: string,
    mangaPosition: number, isCurrent: () => boolean): ReadingGatewayImage | undefined;

  /** Exact encoded page from the existing resource owner for user-initiated Save As. */
  readMangaImageForSave?(identity: ReadingGatewayImageCacheIdentity, sourceRuleVersion: string,
    allowNetwork: boolean, current: () => boolean): Promise<Uint8Array | undefined>;

  prefetchReadingImage?(
    identity: ReadingGatewayImageCacheIdentity,
    isCurrent?: () => boolean,
    expectedSourceVersion?: string,
    allowNetwork?: boolean,
    priority?: 'foreground' | 'chapter' | 'background' | 'download',
  ): Promise<void>;

  markOfflineImageChapterComplete?(
    chapter: ReadingGatewayImageChapterIdentity,
    resources: ReadingGatewayImageCacheIdentity[],
    isCurrent?: () => boolean,
  ): Promise<void>;

  isOfflineImageChapterComplete?(chapter: ReadingGatewayImageChapterIdentity, manga?: boolean,
    isCurrent?: () => boolean): Promise<boolean>;


  clearOfflineBookImages?(sourceId: string, bookId: string, manga?: boolean): Promise<void>;
  clearOfflineChapterImages?(sourceId: string, bookId: string, chapterIndex: number, manga?: boolean): Promise<void>;

  listMangaDownloadChapters?(sourceId: string, bookId: string, isCurrent?: () => boolean):
    Promise<Array<{ sourceId: string; bookId: string; chapterId: string; }>>;
  listMangaDownloadVersions?(chapter: { sourceId: string; bookId: string; chapterId: string; },
    isCurrent?: () => boolean): Promise<string[]>;
  /** Called after retention release; false means the exact content is still protected. */
  deleteMangaDownload?(chapter: { sourceId: string; bookId: string; chapterId: string; },
    manifestVersion: string, isCurrent?: () => boolean): Promise<boolean>;
  invalidateMangaStorageClassifications?(scope?: { sourceId: string; bookId: string; chapterId?: string; }): void;

  /** Releases one acquired display lease when its caller retires or closes. */
  releaseReadingImage?(fileUri: string, pixelMap?: image.PixelMap): void;
}
