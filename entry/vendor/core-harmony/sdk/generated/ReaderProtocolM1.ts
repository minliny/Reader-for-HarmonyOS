// GENERATED FILE — DO NOT EDIT.
// Generator: scripts/generate-protocol-bindings.mjs
// Inputs and SHA-256 fingerprints:
//   protocol/reader-command.schema.json  0324f3dec38408a81bf3af0775ef0ddad4cd0fca79c99c270e59fce778a09a90
//   protocol/reader-event.schema.json  70e1aeb5a823dd7b3f733b166864c66f3cb6c75f23c209ccb4253dfb8da8060e
//   protocol/reader-runtime-config.schema.json  574a0741b16c8803b28a24c91f28e60084d99a6f8a052c66c9627391da22871e
//   protocol/reader-m2-bindings.schema.json  c0b186444af2c1e8facaa385f27393d66e6a573be1d1399ba86831be93b339aa
//   protocol/reader-m2-host.schema.json  f74615cd4fa59a1d5b284f36cc958fa05c55432e9d9d773a1540c2114de4ea98
//   protocol/reader-m2-sources.schema.json  9c18d4b3f6f9d69fa1bfbc2652afca6d247b1f4660dce8a9afc766d041786e60
//   protocol/reader-m2-source-receipts.schema.json  ec7eb3696e653992272bd7cbf8117fa525704a73ec384e2183dbec716aa786cc
//   protocol/reader-m2-search.schema.json  05504c32457fe81ce8f5ce9f387d5e83352b8be67451c44601cfe3545e5d9972
//   protocol/reader-m2-download.schema.json  ad1dcd655280eff33ad53c099fa5a8d4a670e76306f0472243465408cf108554
//   protocol/reader-m2-reading.schema.json  fbb56ca5ca79008b89175303053b185366a23aa0f25cd58b4c8f9374418b554d
//   protocol/reader-m3-bindings.schema.json  e7619cd6fb5be91788de9609fa942b30b93cd3ec596f1184edbc42219f6a6aac
//   protocol/reader-m3-manga.schema.json  079c3b969d02a6de4ae2dcc92d8e2945b6e876af2a09b9911388474d6f38e740
//   protocol/reader-m3-speech.schema.json  2b4f58a59c1329782fa90bd271217d2187a292171577cc9cb89cac1dbc54fed4
//   protocol/reader-m3-reading-entry.schema.json  cb9f04605baf3975d109703c32da3e955aed6957d0f481757645be7a1691641e
//   protocol/reader-m4-bindings.schema.json  bb78c962b91c0a02fae8ceef042595650c739f6fc96a0f57cffedfb3b8a5c60f
//   protocol/rpc-dispatch-exceptions.json  23dc4b427e25336ab45a6556189197d2c36faccf429b1510788404cd7e631b02

import type { JsonObject, JsonValue } from '../reader_core.ts';

import type { ReaderCoreError, ReaderErrorCode, ReaderHostCapability } from './ReaderProtocolModels.ts';

export interface EmptyParams {
}

export interface CoreInfoData {
  readonly abiVersion: number;
  readonly protocolVersion: number;
  readonly buildVersion: string;
  readonly buildIdentity: CoreBuildIdentity;
  readonly capabilities: readonly string[];
  readonly sqliteUserVersion?: number;
  readonly storageFormat?: CoreStorageFormatInfo;
}

export interface CoreBuildIdentity {
  readonly schemaVersion: number;
  readonly buildId: string;
  readonly gitCommit: string;
  readonly gitDirty: boolean;
  readonly cargoLockSha256: string;
  readonly protocolSha256: string;
  readonly rustProfile: string;
  readonly storageCompatibility?: CoreBuildIdentityStorageCompatibility;
}

export interface CoreBuildIdentityStorageCompatibility {
  readonly sqliteMaxUserVersion: number;
  readonly sqliteStorageSourceSha256: string;
}

export interface CoreStorageFormatInfo {
  readonly format: CoreStorageFormatInfoFormat;
  readonly portableSnapshotSupported: boolean;
  readonly capabilities?: CoreStorageCapabilities;
}

export type CoreStorageFormatInfoFormat = "legacy" | "library47" | "library48" | "library49" | "library50" | "library51";

export interface CoreStorageCapabilities {
  readonly logicalExport: boolean;
  readonly logicalRestore: boolean;
  readonly legacyHostImport: boolean;
  readonly physicalBackup: boolean;
  readonly physicalRestore: boolean;
  readonly webdavConfigRestore: boolean;
  readonly activeLibrarySync: boolean;
  readonly logicalExportRequiresDataPreflight: boolean;
  readonly logicalRestoreRequiresCompleteCoverage: boolean;
  readonly resourceEvidenceOnly: boolean;
  readonly externalFilesIncluded: boolean;
}

export interface RuntimeStatusParams {
  readonly includeCapacity?: boolean;
}

export interface RuntimeStatusData {
  readonly activeRequestCount: number;
  readonly activeRequestIds: readonly number[];
  readonly pendingHostOperationCount: number;
  readonly pendingHostOperations: readonly PendingHostOperationStatus[];
  readonly shuttingDown: boolean;
  readonly capacity?: RuntimeCapacityStatusData;
}

export interface PendingHostOperationStatus {
  readonly operationId: number;
  readonly requestId: number;
  readonly capability: ReaderHostCapability;
  readonly state: string;
}

export interface RuntimeCapacityStatusData {
  readonly current: RuntimeCapacityUsageData;
  readonly peak: RuntimeCapacityUsageData;
}

export interface RuntimeCapacityUsageData {
  readonly retainedRequestCount: number;
  readonly queuedCommandCount: number;
  readonly queuedInputBytes: number;
  readonly inputReservedBytes: number;
  readonly resultReservedBytes: number;
  readonly hostReservedBytes: number;
  readonly pendingDeliveryCount: number;
  readonly hostOperationCount: number;
}

export interface RuntimeSetHostCapabilitiesParams {
  readonly extensions?: readonly string[];
  readonly capabilities: readonly ReaderHostCapability[];
  readonly lanes?: readonly HostLane[];
  readonly platform?: string;
  readonly platformVersion?: string;
}

export type HostLane = "anti_bot" | "login_cookie" | "webview_render" | "media_download";

export interface RuntimeSetHostCapabilitiesData {
  readonly applied: boolean;
  readonly capabilities: number;
  readonly lanes: number;
}

export interface M1HostSmokeParams {
  readonly capability: "host.smoke.echo";
  readonly params: M1HostSmokePayload;
}

export type M1HostSmokeParamsCapability = "host.smoke.echo";

export interface M1HostSmokePayload {
  readonly message?: string;
  readonly clock?: string;
  readonly timezone?: string;
}

export interface M1HostEchoData {
  readonly message: string;
}

export interface M1HostCompleteParams {
  readonly operationId: number;
  readonly result: M1HostEchoData;
}

export interface HostErrorParams {
  readonly operationId: number;
  readonly error: ReaderCoreError;
  readonly diagnostics?: HostErrorDiagnostics;
}

export interface HostErrorDiagnostics {
  readonly code: HostErrorCode;
  readonly phase: HostErrorPhase;
  readonly message?: string;
  readonly details?: JsonObject;
}

export type HostErrorCode = "CAPABILITY_UNAVAILABLE" | "PERMISSION_DENIED" | "TIMEOUT" | "NETWORK_ERROR" | "TLS_ERROR" | "HTTP_ERROR" | "INVALID_RESPONSE" | "CANCELLED" | "CHALLENGE_REQUIRED" | "INTERNAL";

export type HostErrorPhase = "request" | "transport" | "response" | "decode" | "storage" | "runtime";

export interface ImportLocalBookParseParams {
  readonly kind: "localBook";
  readonly input: LocalBookParseParams;
}

export type ImportLocalBookParseParamsKind = "localBook";

export interface LocalBookParseParams {
  readonly bookId: string;
  readonly title?: string;
  readonly author?: string;
  readonly fileName?: string;
  readonly filePath?: string;
  readonly text?: string;
  readonly bytesBase64?: string;
  readonly format?: string;
}

export interface ImportLocalBookParseData {
  readonly kind: "localBook";
  readonly preview: ImportLocalBookPreview;
}

export type ImportLocalBookParseDataKind = "localBook";

export interface ImportLocalBookPreview {
  readonly input: LocalBookParseParams;
  readonly summary: LocalBookImportData;
  readonly contentSha256: string;
}

export interface LocalBookImportData {
  readonly integrity?: LocalBookIntegrity;
  readonly book: LocalBookImportBook;
  readonly format: string;
  readonly encoding: string;
  readonly byteLen: number;
  readonly charLen: number;
  readonly chapterCount: number;
  readonly toc: readonly BookTocEntryData[];
}

export interface LocalBookIntegrity {
  readonly schemaVersion: number;
  readonly parserVersion: string;
  readonly readability: LocalBookIntegrityReadability;
  readonly sourceDocumentCount: number;
  readonly warnings: readonly string[];
}

export type LocalBookIntegrityReadability = "complete" | "recoverable" | "metadataOnly" | "unreadable" | "unverified";

export interface LocalBookImportBook {
  readonly bookId: string;
  readonly title: string;
  readonly author: string;
  readonly coverUrl?: string;
  readonly intro?: string;
  readonly kind?: string;
  readonly lastChapter?: string;
  readonly variables?: Readonly<Record<string, string>>;
}

export interface BookTocEntryData {
  readonly displayTitle?: string;
  readonly contextTitle?: string;
  readonly isVip?: boolean;
  readonly isPay?: boolean;
  readonly index: number;
  readonly title: string;
  readonly url: string;
  readonly level?: number;
  readonly variables?: Readonly<Record<string, string>>;
}

export interface ImportLocalBookPersistParams {
  readonly transactionId: string;
  readonly parsed: ImportLocalBookParseData;
}

export interface ImportLocalBookPersistData {
  readonly persisted: ImportLocalBookPersistedData;
  readonly rollbackToken: ImportLocalBookRollbackToken;
}

export interface ImportLocalBookPersistedData {
  readonly kind: "localBook";
  readonly data: LocalBookImportData;
}

export type ImportLocalBookPersistedDataKind = "localBook";

export interface ImportLocalBookRollbackToken {
  readonly kind: "localBook";
  readonly token: ImportRollbackTokenBody;
}

export type ImportLocalBookRollbackTokenKind = "localBook";

export interface ImportRollbackTokenBody {
  readonly transactionId: string;
  readonly journal: JsonValue;
}

export interface ImportLocalBookRollbackParams {
  readonly rollbackToken: ImportLocalBookRollbackToken;
}

export interface ImportLocalBookRollbackData {
  readonly kind: "localBook";
  readonly data: ImportLocalBookRollbackDataData;
}

export type ImportLocalBookRollbackDataKind = "localBook";

export interface ImportLocalBookRollbackDataData {
  readonly book_id: string;
  readonly restored: boolean;
}

export interface ImportLocalBookFinalizeParams {
  readonly rollbackToken: ImportLocalBookRollbackToken;
}

export interface ImportLocalBookFinalizeData {
  readonly kind: "localBook";
  readonly data: ImportLocalBookFinalizeDataData;
}

export type ImportLocalBookFinalizeDataKind = "localBook";

export interface ImportLocalBookFinalizeDataData {
  readonly bookId: string;
  readonly finalized: boolean;
}

export interface ImportTransactionQueryParams {
  readonly transactionId: string;
}

export interface ImportTransactionQueryData {
  readonly receipt?: ImportTransactionReceiptData | null;
}

export interface ImportTransactionReceiptData {
  readonly transactionId: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly status: ImportTransactionStatus;
  readonly journalSha256: string;
  readonly rollbackToken?: ImportLocalBookRollbackToken | null;
}

export type ImportTransactionStatus = "committed" | "rolledBack" | "finalized";

export interface BookshelfAddParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly title: string;
  readonly author: string;
  readonly coverUrl?: string;
  readonly intro?: string;
  readonly kind?: string;
  readonly lastChapter?: string;
  readonly group?: string;
  readonly sortIndex?: number;
  readonly mangaFirstImage?: MangaFirstImageReceipt;
  readonly preparationRevision?: number;
  readonly requireReadable?: boolean;
}

export interface MangaFirstImageReceipt {
  readonly chapter: MangaChapterIdentity;
  readonly chapterIndex: number;
  readonly width: number;
  readonly height: number;
  readonly manifestVersion: string;
  readonly sourceRuleVersion: string;
  readonly decodeRevision: string;
  readonly pageId: string;
  readonly resourceRef: string;
  readonly imageRevision: string;
}

export interface MangaChapterIdentity {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterId: string;
}

export interface BookshelfAddData {
  readonly sourceId: string;
  readonly bookId: string;
  readonly created: boolean;
  readonly addedAt: number;
}

export interface BookshelfListParams {
  readonly anchor?: BookshelfGetParams;
  readonly pageProjection?: boolean;
  readonly membershipOnly?: boolean;
  readonly projectionRevision?: string;
  readonly readingState?: BookshelfListParamsReadingState;
  readonly sourceKind?: BookshelfListParamsSourceKind;
  readonly contentKind?: BookshelfListParamsContentKind;
  readonly sourceId?: string;
  readonly bookId?: string;
  readonly group?: string;
  readonly keyword?: string;
  readonly hasReadingProgress?: boolean;
  readonly sortBy?: BookshelfListParamsSortBy;
  readonly sortDirection?: BookshelfListParamsSortDirection;
  readonly offset?: number;
  readonly limit?: number;
  readonly hasGroup?: boolean;
}

export interface BookshelfGetParams {
  readonly sourceId: string;
  readonly bookId: string;
}

export type BookshelfListParamsReadingState = "all" | "unread" | "reading" | "finished";

export type BookshelfListParamsSourceKind = "all" | "local" | "online";

export type BookshelfListParamsContentKind = "all" | "text" | "manga";

export type BookshelfListParamsSortBy = "manual" | "addedAt" | "lastReadAt" | "title" | "author";

export type BookshelfListParamsSortDirection = "ascending" | "descending";

export interface BookshelfListData {
  readonly offset?: number;
  readonly anchorFound?: boolean;
  readonly unfilteredTotal?: number;
  readonly unfilteredOnlineTotal?: number;
  readonly projectionRevision?: string;
  readonly changed?: boolean;
  readonly books: readonly BookshelfEntryData[];
  readonly total: number;
}

export interface BookshelfEntryData {
  readonly readingPosition?: BookshelfReadingPositionData;
  readonly sourceName?: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly title: string;
  readonly author: string;
  readonly coverUrl?: string;
  readonly customCoverUrl?: string;
  readonly customCoverSourceId?: string;
  readonly effectiveCoverUrl?: string;
  readonly effectiveCoverSourceId?: string;
  readonly intro?: string;
  readonly kind?: string;
  readonly lastChapter?: string;
  readonly addedAt: number;
  readonly lastReadAt?: number;
  readonly group?: string;
  readonly sortIndex: number;
  readonly contentKind?: BookshelfEntryDataContentKind;
  readonly unreadCount?: number;
  readonly lastCheckAt?: number;
  readonly currentChapterTitle?: string;
  readonly currentChapterIndex?: number;
  readonly chapterCount?: number;
  readonly readProgress?: number;
}

export interface BookshelfReadingPositionData {
  readonly chapterIndex: number;
  readonly chapterOffset: number;
  readonly updatedAt: number;
  readonly locationRevision?: string;
  readonly bodyVersion?: string;
  readonly processingVersion?: string;
}

export type BookshelfEntryDataContentKind = "text" | "manga" | "audio";

export interface BookshelfGetData {
  readonly book: BookshelfEntryData | null;
  readonly original?: LocalBookOriginalData;
  readonly originalExpectation?: LocalBookOriginalExpectationData;
}

export interface LocalBookOriginalData {
  readonly schemaVersion: number;
  readonly provenance: string;
  readonly bookId: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly sourceFormat: string;
  readonly fileName?: string;
}

export interface LocalBookOriginalExpectationData {
  readonly schemaVersion: number;
  readonly original: LocalBookOriginalData;
  readonly basis: string;
}

export interface BookshelfBookUpdateParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly title?: string;
  readonly author?: string | null;
  readonly coverUrl?: string | null;
  readonly customCoverUrl?: string | null;
  readonly customCoverSourceId?: string | null;
  readonly intro?: string | null;
  readonly kind?: string | null;
  readonly lastChapter?: string | null;
}

export interface BookshelfBookUpdateData {
  readonly book: BookshelfEntryData;
}

export interface LocalBookTocParams {
  readonly bookId: string;
}

export interface LocalBookTocData {
  readonly sourceId: string;
  readonly bookId: string;
  readonly toc: readonly BookTocEntryData[];
}

export interface LocalBookChapterContentParams {
  readonly directoryTargetProof?: DirectoryTargetProof;
  readonly bookId: string;
  readonly chapterIndex: number;
}

export interface DirectoryTargetProof {
  readonly sourceId: string;
  readonly bookId: string;
  readonly catalogRevision: string;
  readonly structureRevision: string;
  readonly nodeId: string;
  readonly chapterIndex: number;
  readonly url: string;
}

export interface LocalBookChapterContentData {
  readonly bodyVersion?: string;
  readonly processingVersion?: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly content: string;
  readonly blocks?: readonly ReadingDocumentBlockData[];
}

export type ReadingDocumentBlockData = ReadingDocumentBlockDataText | ReadingDocumentBlockDataImage;

export interface ReadingDocumentBlockDataText {
  readonly kind: "text";
  readonly text: string;
  readonly startScalar: number;
  readonly endScalar: number;
}

export type ReadingDocumentBlockDataTextKind = "text";

export interface ReadingDocumentBlockDataImage {
  readonly kind: "image";
  readonly source: string;
  readonly imageWidthBasisPoints?: number;
  readonly imageIntrinsicWidth?: number;
  readonly imageIntrinsicHeight?: number;
  readonly startScalar: number;
  readonly endScalar: number;
}

export type ReadingDocumentBlockDataImageKind = "image";

export interface LocalBookChapterPresentationParams {
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly localSourcePath: string;
}

export interface LocalBookChapterPresentationData {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly bodyVersion: string;
  readonly processingVersion: string;
  readonly entryPath: string;
  readonly documentCanonicalContent: string;
  readonly chapterStartScalar: number;
  readonly chapterEndScalar: number;
}

export interface LocalBookPresentationKindData {
  readonly sourceId: "local";
  readonly bookId: string;
  readonly kind: LocalBookPresentationKindDataKind;
  readonly format: string;
  readonly reimportRequired: boolean;
}

export type LocalBookPresentationKindDataSourceId = "local";

export type LocalBookPresentationKindDataKind = "text" | "ebook";

export interface TextReadingProgressGetParams {
  readonly bookId: string;
  readonly sourceId?: string;
}

export interface ReadingProgressGetData {
  readonly progressRevision?: string;
  readonly found: boolean;
  readonly progress: ReadingProgressData | null;
  readonly pendingRestore?: LocalPositionPendingRestoreData;
}

export interface ReadingProgressData {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly chapterOffset: number;
  readonly chapterProgress: number;
  readonly updatedAt: number;
  readonly deviceId?: string | null;
  readonly locationRevision?: string | null;
  readonly bodyVersion?: string | null;
  readonly processingVersion?: string | null;
}

export interface LocalPositionPendingRestoreData {
  readonly archiveIds: readonly string[];
  readonly progressEntries: number;
  readonly legacyProgressEntries: number;
  readonly historyEntries: number;
  readonly bookmarkEntries: number;
  readonly highlightEntries: number;
  readonly currentProgressUnverified: boolean;
}

export interface TextReadingProgressUpdateParams {
  readonly directoryTargetProof?: DirectoryTargetProof;
  readonly expectedProgressRevision?: string;
  readonly bookId: string;
  readonly sourceId?: string;
  readonly deviceId?: string;
  readonly updatedAt?: number;
  readonly chapterIndex?: number;
  readonly chapterOffset?: number;
  readonly chapterProgress?: number;
  readonly anchor?: ReaderLocationAnchorData;
  readonly layout?: ReaderLocationLayoutData;
  readonly chapterTitle?: string;
  readonly locationRevision?: string;
  readonly transactionId?: string;
  readonly operationId?: string;
  readonly expectedBodyVersion?: string | null;
  readonly expectedProcessingVersion?: string | null;
}

export interface ReaderLocationAnchorData {
  readonly chapterOffset: number;
  readonly chapterProgress: number;
}

export interface ReaderLocationLayoutData {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly fontScale: number;
  readonly lineHeight?: number | null;
  readonly pageIndex?: number | null;
  readonly pageCount?: number | null;
}

export interface ReadingProgressUpdateData {
  readonly progressRevision?: string;
  readonly bookId: string;
  readonly sourceId: string;
  readonly deviceId?: string | null;
  readonly updatedAt: number;
  readonly chapterIndex: number;
  readonly chapterOffset: number;
  readonly chapterProgress: number;
  readonly stored: boolean;
  readonly locationRevision?: string | null;
  readonly transactionId?: string;
  readonly sourceSwitchFinalized?: boolean;
  readonly operationId?: string;
  readonly operationReplayed?: boolean;
  readonly bodyVersion?: string | null;
  readonly processingVersion?: string | null;
}

export interface ReadingProgressOperationQueryParams {
  readonly bookId: string;
  readonly sourceId?: string;
  readonly operationId: string;
}

export interface ReadingProgressOperationQueryData {
  readonly status: ReadingProgressOperationStatus;
  readonly receipt?: ReadingProgressOperationReceipt | null;
}

export type ReadingProgressOperationStatus = "committed" | "not_found";

export interface ReadingProgressOperationReceipt {
  readonly sourceId: string;
  readonly bookId: string;
  readonly operationId: string;
  readonly sequence: number;
  readonly committedRevision: string;
  readonly committedAt: number;
  readonly result: ReadingProgressUpdateData;
}

export interface BookmarkCreateParams {
  readonly time?: number | null;
  readonly bookName?: string;
  readonly bookAuthor?: string;
  readonly chapterIndex?: number;
  readonly chapterPos?: number;
  readonly chapterName?: string;
  readonly bookText?: string;
  readonly content?: string;
  readonly positionScope?: RemoteContentPositionScope | null;
  readonly operationId?: string | null;
  readonly sequence?: number | null;
}

export interface RemoteContentPositionScope {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly bodyVersion: string;
  readonly processingVersion: string;
}

export interface BookmarkCreateData {
  readonly bookmark: BookmarkData;
}

export interface BookmarkData {
  readonly time: number;
  readonly bookName: string;
  readonly bookAuthor: string;
  readonly chapterIndex: number;
  readonly chapterPos: number;
  readonly chapterName: string;
  readonly bookText: string;
  readonly content: string;
  readonly positionScope?: RemoteContentPositionScope | null;
}

export interface BookmarkListParams {
  readonly bookName?: string;
  readonly bookAuthor?: string;
  readonly query?: string;
  readonly sortBy?: BookmarkListParamsSortBy;
}

export type BookmarkListParamsSortBy = "time" | "bookLocation";

export interface BookmarkListData {
  readonly bookmarks: readonly BookmarkData[];
}

export interface BookmarkUpdateParams {
  readonly time: number;
  readonly bookName?: string | null;
  readonly bookAuthor?: string | null;
  readonly chapterIndex?: number | null;
  readonly chapterPos?: number | null;
  readonly chapterName?: string | null;
  readonly bookText?: string | null;
  readonly content?: string | null;
  readonly positionScope?: RemoteContentPositionScope | null;
}

export interface BookmarkUpdateData {
  readonly bookmark: BookmarkData;
}

export interface BookmarkDeleteParams {
  readonly time: number;
  readonly operationId?: string | null;
  readonly sequence?: number | null;
}

export interface BookmarkDeleteData {
  readonly time: number;
  readonly deleted: boolean;
}

export interface BookmarkOperationQueryParams {
  readonly operationId?: string | null;
  readonly expected?: BookmarkOperationExpected | null;
}

export type BookmarkOperationExpected = BookmarkOperationExpectedCreate | BookmarkOperationExpectedDelete;

export interface BookmarkOperationExpectedCreate {
  readonly action: "create";
  readonly params: BookmarkCreateParams;
}

export type BookmarkOperationExpectedCreateAction = "create";

export interface BookmarkOperationExpectedDelete {
  readonly action: "delete";
  readonly params: BookmarkDeleteParams;
}

export type BookmarkOperationExpectedDeleteAction = "delete";

export interface BookmarkOperationQueryData {
  readonly head: ReadingOperationBinding | null;
  readonly receipt: BookmarkOperationReceipt | null;
}

export interface ReadingOperationBinding {
  readonly operationId: string;
  readonly sequence: number;
  readonly payloadFingerprint: string;
}

export interface BookmarkOperationReceipt {
  readonly binding: ReadingOperationBinding;
  readonly phase: BookmarkOperationReceiptPhase;
  readonly outcome: BookmarkOperationResult;
}

export type BookmarkOperationReceiptPhase = "committed" | "settled";

export type BookmarkOperationResult = BookmarkOperationResultCreate | BookmarkOperationResultDelete;

export interface BookmarkOperationResultCreate {
  readonly action: "create";
  readonly result: BookmarkCreateData;
}

export type BookmarkOperationResultCreateAction = "create";

export interface BookmarkOperationResultDelete {
  readonly action: "delete";
  readonly result: BookmarkDeleteData;
}

export type BookmarkOperationResultDeleteAction = "delete";

export interface M1TimeNowSmokeParams {
  readonly capability: "time.now";
  readonly params: HostTimeNowRequest;
}

export type M1TimeNowSmokeParamsCapability = "time.now";

export interface HostTimeNowRequest {
  readonly clock?: string;
  readonly timezone?: string;
}

export interface HostTimeNowResponse {
  readonly unixMillis: number;
  readonly iso8601: string;
  readonly timezone?: string;
}

export interface M1CookieGetSmokeParams {
  readonly capability: "cookie.get";
  readonly params: HostCookieGetRequest;
}

export type M1CookieGetSmokeParamsCapability = "cookie.get";

export interface HostCookieGetRequest {
  readonly url?: string;
  readonly domain?: string;
  readonly name?: string;
  readonly sessionId?: string;
}

export interface HostCookieGetResponse {
  readonly cookies: readonly HostCookieRecord[];
}

export interface HostCookieRecord {
  readonly name: string;
  readonly value?: string;
  readonly domain?: string;
  readonly path?: string;
  readonly expiresAt?: string;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: string;
}

export interface M1HostTimeCompleteParams {
  readonly operationId: number;
  readonly result: HostTimeNowResponse;
}

export interface BookshelfRemoveParams {
  readonly sourceId: string;
  readonly bookId: string;
}

export interface BookshelfRemoveData {
  readonly removed: boolean;
}

export interface BookshelfRemoveBatchParams {
  readonly targets: readonly BookshelfRemoveBatchTarget[];
}

export interface BookshelfRemoveBatchTarget {
  readonly sourceId: string;
  readonly bookId: string;
}

export interface BookshelfRemoveBatchData {
  readonly requestedCount: number;
  readonly uniqueCount: number;
  readonly removedTargets: readonly BookshelfRemoveBatchTarget[];
  readonly missingTargets: readonly BookshelfRemoveBatchTarget[];
  readonly duplicateTargets: readonly BookshelfRemoveBatchTarget[];
}

export interface MangaProgressGetParams {
  readonly kind: "manga";
  readonly sourceId: string;
  readonly bookId: string;
}

export type MangaProgressGetParamsKind = "manga";

export interface MangaProgressState {
  readonly token: MangaProgressToken;
  readonly location: MangaLocation | null;
}

export interface MangaProgressToken {
  readonly epoch: number;
  readonly revision: number;
}

export interface MangaLocation {
  readonly kind: "manga";
  readonly chapter: MangaChapterIdentity;
  readonly manifestVersion: string;
  readonly pageId: string;
  readonly pageOrdinalFallback: number;
  readonly x: number;
  readonly y: number;
  readonly progressRevision: number;
}

export type MangaLocationKind = "manga";

export interface MangaProgressUpdateParams {
  readonly kind: "manga";
  readonly location: MangaLocation;
  readonly expectedEpoch: number;
  readonly expectedRevision: number;
}

export type MangaProgressUpdateParamsKind = "manga";

export type ReadingProgressGetParams = TextReadingProgressGetParams | MangaProgressGetParams;

export type ReadingProgressUpdateParams = TextReadingProgressUpdateParams | MangaProgressUpdateParams;

export interface ReaderM1ErrorEvent {
  readonly deliveryId?: number;
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: string;
  readonly error: ReaderM1Error;
}

export interface ReaderM1Error {
  readonly code: ReaderErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly details?: ReaderM1ErrorDetails;
}

export interface ReaderM1ErrorDetails {
  readonly reason?: string;
  readonly host?: ReaderM1HostErrorDetails;
}

export interface ReaderM1HostErrorDetails {
  readonly capability: ReaderHostCapability;
  readonly operationId?: number;
  readonly requestId?: number;
  readonly diagnostics?: HostErrorDiagnostics;
}

/** M1 typed RPC method table (35 methods). */
export interface ReaderM1RpcDescriptor {
  readonly method: string;
  readonly hasParams: boolean;
}

export interface ReaderM1RpcMethodMap {
  readonly "bookmark.create": { readonly params: BookmarkCreateParams; readonly result: BookmarkCreateData };
  readonly "bookmark.delete": { readonly params: BookmarkDeleteParams; readonly result: BookmarkDeleteData };
  readonly "bookmark.list": { readonly params: BookmarkListParams; readonly result: BookmarkListData };
  readonly "bookmark.operation.query": { readonly params: BookmarkOperationQueryParams; readonly result: BookmarkOperationQueryData };
  readonly "bookmark.operation.settle": { readonly params: ReadingOperationBinding; readonly result: BookmarkOperationReceipt };
  readonly "bookmark.update": { readonly params: BookmarkUpdateParams; readonly result: BookmarkUpdateData };
  readonly "bookshelf.add": { readonly params: BookshelfAddParams; readonly result: BookshelfAddData };
  readonly "bookshelf.book.update": { readonly params: BookshelfBookUpdateParams; readonly result: BookshelfBookUpdateData };
  readonly "bookshelf.get": { readonly params: BookshelfGetParams; readonly result: BookshelfGetData };
  readonly "bookshelf.list": { readonly params: BookshelfListParams; readonly result: BookshelfListData };
  readonly "bookshelf.remove": { readonly params: BookshelfRemoveParams; readonly result: BookshelfRemoveData };
  readonly "bookshelf.removeBatch": { readonly params: BookshelfRemoveBatchParams; readonly result: BookshelfRemoveBatchData };
  readonly "core.info": { readonly params: EmptyParams; readonly result: CoreInfoData };
  readonly "host.complete": { readonly params: M1HostCompleteParams; readonly result: EmptyParams };
  readonly "host.complete.timeNow": { readonly params: M1HostTimeCompleteParams; readonly result: EmptyParams };
  readonly "host.error": { readonly params: HostErrorParams; readonly result: EmptyParams };
  readonly "import.finalize": { readonly params: ImportLocalBookFinalizeParams; readonly result: ImportLocalBookFinalizeData };
  readonly "import.parse": { readonly params: ImportLocalBookParseParams; readonly result: ImportLocalBookParseData };
  readonly "import.persist": { readonly params: ImportLocalBookPersistParams; readonly result: ImportLocalBookPersistData };
  readonly "import.rollback": { readonly params: ImportLocalBookRollbackParams; readonly result: ImportLocalBookRollbackData };
  readonly "import.transaction.query": { readonly params: ImportTransactionQueryParams; readonly result: ImportTransactionQueryData };
  readonly "local_book.chapter.content": { readonly params: LocalBookChapterContentParams; readonly result: LocalBookChapterContentData };
  readonly "local_book.chapter.presentation.v1": { readonly params: LocalBookChapterPresentationParams; readonly result: LocalBookChapterPresentationData };
  readonly "local_book.presentation.kind.v1": { readonly params: LocalBookTocParams; readonly result: LocalBookPresentationKindData };
  readonly "local_book.toc": { readonly params: LocalBookTocParams; readonly result: LocalBookTocData };
  readonly "reading.progress.get": { readonly params: TextReadingProgressGetParams; readonly result: ReadingProgressGetData };
  readonly "reading.progress.get.manga": { readonly params: MangaProgressGetParams; readonly result: MangaProgressState };
  readonly "reading.progress.operation.query": { readonly params: ReadingProgressOperationQueryParams; readonly result: ReadingProgressOperationQueryData };
  readonly "reading.progress.update": { readonly params: TextReadingProgressUpdateParams; readonly result: ReadingProgressUpdateData };
  readonly "reading.progress.update.manga": { readonly params: MangaProgressUpdateParams; readonly result: MangaProgressState };
  readonly "runtime.hostSmoke": { readonly params: M1HostSmokeParams; readonly result: M1HostEchoData };
  readonly "runtime.hostSmoke.cookieGet": { readonly params: M1CookieGetSmokeParams; readonly result: HostCookieGetResponse };
  readonly "runtime.hostSmoke.timeNow": { readonly params: M1TimeNowSmokeParams; readonly result: HostTimeNowResponse };
  readonly "runtime.setHostCapabilities": { readonly params: RuntimeSetHostCapabilitiesParams; readonly result: RuntimeSetHostCapabilitiesData };
  readonly "runtime.status": { readonly params: RuntimeStatusParams; readonly result: RuntimeStatusData };
}

export type ReaderM1MethodName = keyof ReaderM1RpcMethodMap;

export const READER_M1_RPC_DESCRIPTORS: Readonly<Record<ReaderM1MethodName, ReaderM1RpcDescriptor>> = {
  "bookmark.create": { method: "bookmark.create", hasParams: true },
  "bookmark.delete": { method: "bookmark.delete", hasParams: true },
  "bookmark.list": { method: "bookmark.list", hasParams: true },
  "bookmark.operation.query": { method: "bookmark.operation.query", hasParams: true },
  "bookmark.operation.settle": { method: "bookmark.operation.settle", hasParams: true },
  "bookmark.update": { method: "bookmark.update", hasParams: true },
  "bookshelf.add": { method: "bookshelf.add", hasParams: true },
  "bookshelf.book.update": { method: "bookshelf.book.update", hasParams: true },
  "bookshelf.get": { method: "bookshelf.get", hasParams: true },
  "bookshelf.list": { method: "bookshelf.list", hasParams: true },
  "bookshelf.remove": { method: "bookshelf.remove", hasParams: true },
  "bookshelf.removeBatch": { method: "bookshelf.removeBatch", hasParams: true },
  "core.info": { method: "core.info", hasParams: true },
  "host.complete": { method: "host.complete", hasParams: true },
  "host.complete.timeNow": { method: "host.complete.timeNow", hasParams: true },
  "host.error": { method: "host.error", hasParams: true },
  "import.finalize": { method: "import.finalize", hasParams: true },
  "import.parse": { method: "import.parse", hasParams: true },
  "import.persist": { method: "import.persist", hasParams: true },
  "import.rollback": { method: "import.rollback", hasParams: true },
  "import.transaction.query": { method: "import.transaction.query", hasParams: true },
  "local_book.chapter.content": { method: "local_book.chapter.content", hasParams: true },
  "local_book.chapter.presentation.v1": { method: "local_book.chapter.presentation.v1", hasParams: true },
  "local_book.presentation.kind.v1": { method: "local_book.presentation.kind.v1", hasParams: true },
  "local_book.toc": { method: "local_book.toc", hasParams: true },
  "reading.progress.get": { method: "reading.progress.get", hasParams: true },
  "reading.progress.get.manga": { method: "reading.progress.get.manga", hasParams: true },
  "reading.progress.operation.query": { method: "reading.progress.operation.query", hasParams: true },
  "reading.progress.update": { method: "reading.progress.update", hasParams: true },
  "reading.progress.update.manga": { method: "reading.progress.update.manga", hasParams: true },
  "runtime.hostSmoke": { method: "runtime.hostSmoke", hasParams: true },
  "runtime.hostSmoke.cookieGet": { method: "runtime.hostSmoke.cookieGet", hasParams: true },
  "runtime.hostSmoke.timeNow": { method: "runtime.hostSmoke.timeNow", hasParams: true },
  "runtime.setHostCapabilities": { method: "runtime.setHostCapabilities", hasParams: true },
  "runtime.status": { method: "runtime.status", hasParams: true },
};
