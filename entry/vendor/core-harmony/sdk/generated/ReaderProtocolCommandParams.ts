// GENERATED FILE — DO NOT EDIT.
// Generator: scripts/generate-protocol-bindings.mjs
// Inputs and SHA-256 fingerprints:
//   protocol/reader-command.schema.json  90eaf02f65f0cf6ac86ba3b66093966ce88d25a3c0bd5a6c8e663514725206a0
//   protocol/reader-event.schema.json  0bc44a388283bde5f6e737d45faba7516941dcbefc5141fde10a752d3b7f6dce
//   protocol/reader-runtime-config.schema.json  25a1d92ed101ee6710c23577a4e560f3e2af07f0edf811600d95d7ef538c5239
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

// Command params models: 258 definitions.
/** Params schema `BookChapterReviewParams`. */
export interface BookChapterReviewParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterUrl?: string | null;
  readonly reviewResponse?: string;
  readonly reviewRequest?: JsonValue;
  readonly source?: JsonObject | null;
  readonly reviewUrl?: string | null;
}

/** Params schema `BookDetailParams`. */
export interface BookDetailParams {
  readonly preparationRevision?: number;
  readonly sourceId: string;
  readonly book: JsonObject;
  readonly detailResponse?: string;
  readonly detailRequest?: JsonValue;
  readonly source?: JsonObject | null;
  readonly bookUrl?: string | null;
}

/** Params schema `BookGroupCreateParams`. */
export interface BookGroupCreateParams {
  readonly groupName?: string;
  readonly cover?: string | null;
  readonly order?: number;
  readonly enableRefresh?: boolean;
  readonly show?: boolean;
  readonly groupId?: number | null;
}

/** Params schema `BookGroupDeleteParams`. */
export interface BookGroupDeleteParams {
  readonly groupId: number;
}

/** Params schema `BookGroupListParams`. */
export interface BookGroupListParams {
  readonly showOnly?: boolean | null;
}

/** Params schema `BookGroupUpdateParams`. */
export interface BookGroupUpdateParams {
  readonly groupId: number;
  readonly groupName?: string | null;
  readonly cover?: string | null;
  readonly order?: number | null;
  readonly enableRefresh?: boolean | null;
  readonly show?: boolean | null;
}

/** Params schema `BookHighlightCreateParams`. */
export interface BookHighlightCreateParams {
  readonly time?: JsonValue;
  readonly bookUrl?: string;
  readonly chapterUrl?: string;
  readonly bookName?: string;
  readonly bookAuthor?: string;
  readonly chapterIndex?: number;
  readonly chapterPos?: number;
  readonly chapterPosEnd?: number;
  readonly layoutTitleLength?: number;
  readonly chapterName?: string;
  readonly bookText?: string;
  readonly style?: string;
  readonly note?: string;
  readonly positionScope?: JsonValue;
}

/** Params schema `BookHighlightDeleteParams`. */
export interface BookHighlightDeleteParams {
  readonly time: number;
}

/** Params schema `BookHighlightListParams`. */
export interface BookHighlightListParams {
  readonly bookUrl?: string | null;
  readonly query?: string | null;
}

/** Params schema `BookHighlightUpdateParams`. */
export interface BookHighlightUpdateParams {
  readonly time: number;
  readonly bookUrl?: string | null;
  readonly chapterUrl?: JsonValue;
  readonly bookName?: JsonValue;
  readonly bookAuthor?: JsonValue;
  readonly chapterIndex?: JsonValue;
  readonly chapterPos?: JsonValue;
  readonly chapterPosEnd?: JsonValue;
  readonly layoutTitleLength?: JsonValue;
  readonly chapterName?: JsonValue;
  readonly bookText?: JsonValue;
  readonly style?: JsonValue;
  readonly note?: JsonValue;
  readonly positionScope?: JsonValue;
}

/** Params schema `BookSearchParams`. */
export interface BookSearchParams {
  readonly sourceId: string;
  readonly searchResponse?: string;
  readonly searchRequest?: JsonValue;
  readonly source?: JsonObject | null;
  readonly keyword?: string | null;
  readonly page?: number | null;
  readonly pageReceipt?: boolean | null;
  readonly expectedSourceVersion?: string | null;
}

/** Params schema `BookTocParams`. */
export interface BookTocParams {
  readonly preparationRevision?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly tocResponse?: string;
  readonly tocRequest?: JsonValue;
  readonly source?: JsonObject | null;
  readonly tocUrl?: string | null;
  readonly variables?: JsonObject;
}

/** Params schema `BookshelfGroupAssignParams`. */
export interface BookshelfGroupAssignParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly group: string;
}

/** Params schema `BookshelfManagementApplyParams`. */
export interface BookshelfManagementApplyParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly mutation: JsonValue;
}

/** Params schema `BookshelfManagementQueryParams`. */
export interface BookshelfManagementQueryParams {
  readonly operationId?: JsonValue;
  readonly expected?: JsonValue;
}

/** Params schema `CacheBookPrefetchParams`. */
export interface CacheBookPrefetchParams {
  readonly preparationRevision?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterRange: readonly JsonValue[];
  readonly priority?: number;
  readonly requestedAt?: number;
  readonly contentKind?: "text" | "manga";
  readonly operationId?: string;
  readonly sequence?: number;
  readonly progressEvents?: boolean;
}

/** Params schema `CacheBookStatusParams`. */
export interface CacheBookStatusParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly includeGlobalStats?: boolean;
  readonly includeChapterStates?: boolean;
}

/** Params schema `CacheChapterMaterializationReportParams`. */
export interface CacheChapterMaterializationReportParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly token: string;
  readonly outcome: "completed" | "failed";
  readonly errorCode?: string;
  readonly reportedAt?: number;
  readonly manga?: JsonValue;
  readonly operationId?: string;
  readonly sequence?: number;
}

/** Params schema `CacheClearOperationQueryParams`. */
export interface CacheClearOperationQueryParams {
  readonly operationId?: JsonValue;
  readonly expected?: JsonValue;
}

/** Params schema `CacheClearParams`. */
export interface CacheClearParams {}

/** Params schema `CacheDownloadTaskParams`. */
export interface CacheDownloadTaskParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly now?: number | null;
  readonly operationId?: string;
  readonly sequence?: number;
}

/** Params schema `CacheStorageCleanupOperationQueryParams`. */
export interface CacheStorageCleanupOperationQueryParams {
  readonly operationId: string;
}

/** Params schema `CacheStorageCleanupOperationSettleParams`. */
export interface CacheStorageCleanupOperationSettleParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly acknowledgedHostFiles: readonly JsonValue[];
}

/** Params schema `CacheStorageParams`. */
export interface CacheStorageParams {
  readonly retainCompletedQueue?: boolean;
  readonly retainedChapters?: readonly JsonValue[];
  readonly protectedChapters?: readonly JsonValue[];
  readonly reason?: "clear" | "expiry" | "capacity";
  readonly nowSeconds?: JsonValue;
  readonly ttlSeconds?: JsonValue;
  readonly capacityBytes?: JsonValue;
  readonly hostImageChapters?: readonly JsonValue[];
  readonly completedQueueAfter?: JsonValue;
  readonly contentScope?: "all" | "text";
  readonly operationId?: string;
  readonly sequence?: number;
}

/** Params schema `ChangeBookSourceParams`. */
export interface ChangeBookSourceParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly keyword?: string | null;
  readonly sourceIds: readonly string[];
}

/** Params schema `ChangeCoverParams`. */
export interface ChangeCoverParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly sourceIds: readonly string[];
}

/** Params schema `ChapterContentParams`. */
export interface ChapterContentParams {
  readonly directoryTargetProof?: JsonValue;
  readonly preparationRevision?: number;
  readonly cacheOnly?: boolean;
  readonly forceRefresh?: boolean;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterTitle?: string;
  readonly chapterIndex?: number | null;
  readonly chapterResponse?: string;
  readonly chapterRequest?: JsonValue;
  readonly jsRule?: string | null;
  readonly source?: JsonObject | null;
  readonly chapterUrl?: string | null;
  readonly variables?: JsonObject;
  readonly upgradeCachedContent?: boolean;
  readonly positionContext?: JsonValue;
}

/** Params schema `ChineseConversionPutParams`. */
export interface ChineseConversionPutParams {
  readonly mode: JsonValue;
}

/** Params schema `ContentEditDeleteParams`. */
export interface ContentEditDeleteParams {
  readonly editId?: number | null;
  readonly sourceId?: string | null;
  readonly bookId?: string | null;
}

/** Params schema `ContentEditGetParams`. */
export interface ContentEditGetParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
}

/** Params schema `ContentEditListParams`. */
export interface ContentEditListParams {
  readonly sourceId: string;
  readonly bookId: string;
}

/** Params schema `ContentEditPutParams`. */
export interface ContentEditPutParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly editedContent?: string;
  readonly editedAt?: number;
}

/** Params schema `CoverDecodeTransferParams`. */
export interface CoverDecodeTransferParams {
  readonly sourceId: string;
  readonly imageUrl: string;
  readonly baseUrl?: string;
  readonly bookId?: string;
  readonly expectedSourceVersion?: string;
  readonly source?: JsonObject | null;
  readonly transferId: string;
}

/** Params schema `DictRuleDeleteParams`. */
export interface DictRuleDeleteParams {
  readonly name: string;
}

/** Params schema `DictRulePutParams`. */
export interface DictRulePutParams {
  readonly name: string;
  readonly urlRule?: string;
  readonly showRule?: string;
  readonly enabled?: boolean;
  readonly sortNumber?: number;
}

/** Params schema `DictRuleQueryParams`. */
export interface DictRuleQueryParams {
  readonly ruleName: string;
  readonly word: string;
  readonly dictResponse?: string;
  readonly dictRequest?: JsonValue;
}

/** Params schema `DirectoryRulesParamsV2`. */
export interface DirectoryRulesParamsV2 {
  readonly sourceId: "local";
  readonly bookId: string;
  readonly rules: readonly JsonObject[];
}

/** Params schema `DirectoryRulesPrepareParamsV2`. */
export interface DirectoryRulesPrepareParamsV2 {
  readonly sourceId: "local";
  readonly bookId: string;
  readonly rules?: readonly JsonObject[];
}

/** Params schema `DirectoryTargetResolveParamsV2`. */
export interface DirectoryTargetResolveParamsV2 {
  readonly bookId: string;
  readonly viewId: string;
  readonly nodeId: string;
  readonly sourceId: string;
  readonly catalogRevision: string;
  readonly structureRevision: string;
}

/** Params schema `DirectoryViewOpenParams`. */
export interface DirectoryViewOpenParams {
  readonly bookId: string;
  readonly collapsedNodeIds?: readonly string[];
  readonly query?: string;
  readonly descending?: boolean;
  readonly chapterIndex?: number;
  readonly chapterOffsetScalar?: number;
  readonly anchorNodeId?: string;
  readonly limit?: number;
}

/** Params schema `DirectoryViewOpenParamsV2`. */
export interface DirectoryViewOpenParamsV2 {
  readonly bookId: string;
  readonly collapsedNodeIds?: readonly string[];
  readonly query?: string;
  readonly descending?: boolean;
  readonly chapterIndex?: number;
  readonly chapterOffsetScalar?: number;
  readonly anchorNodeId?: string;
  readonly limit?: number;
  readonly sourceId: string;
}

/** Params schema `DirectoryViewPageParams`. */
export interface DirectoryViewPageParams {
  readonly bookId: string;
  readonly viewId: string;
  readonly offset: number;
  readonly limit: number;
}

/** Params schema `DirectoryViewPageParamsV2`. */
export interface DirectoryViewPageParamsV2 {
  readonly bookId: string;
  readonly viewId: string;
  readonly offset: number;
  readonly limit: number;
  readonly sourceId: string;
  readonly catalogRevision: string;
  readonly structureRevision: string;
}

/** Params schema `DirectoryViewTargetResolveParams`. */
export interface DirectoryViewTargetResolveParams {
  readonly bookId: string;
  readonly viewId: string;
  readonly nodeId: string;
}

/** Params schema `DownloadOperationQueryParams`. */
export interface DownloadOperationQueryParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly operationId?: string;
  readonly expected?: JsonValue;
  readonly action: "prefetch" | "pause" | "resume" | "cancel" | "report";
  readonly chapterIndex?: number;
}

/** Params schema `DownloadOperationSettleParams`. */
export interface DownloadOperationSettleParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly payloadFingerprint: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly action: "prefetch" | "pause" | "resume" | "cancel" | "report";
  readonly chapterIndex?: number;
}

/** Params schema `HostBrowserInteractiveRequest`. */
export interface HostBrowserInteractiveRequest {
  readonly url: string;
  readonly title?: string;
  readonly awaitCompletion?: boolean;
  readonly refetchAfterSuccess?: boolean;
}

/** Params schema `HostCacheGetRequest`. */
export interface HostCacheGetRequest {
  readonly namespace: string;
  readonly key: string;
}

/** Params schema `HostCachePutRequest`. */
export interface HostCachePutRequest {
  readonly namespace: string;
  readonly key: string;
  readonly value?: string;
  readonly valueBase64?: string;
  readonly ttlMillis?: number;
}

/** Params schema `HostCaptchaVerifyRequest`. */
export interface HostCaptchaVerifyRequest {
  readonly imageUrl: string;
}

/** Params schema `HostCompleteParams`. */
export interface HostCompleteParams {
  readonly operationId: number;
  readonly result: JsonObject;
}

/** Params schema `HostCookieSetRequest`. */
export interface HostCookieSetRequest {
  readonly cookie: JsonValue;
  readonly url?: string;
  readonly sessionId?: string;
}

/** Params schema `HostFileReadRequest`. */
export interface HostFileReadRequest {
  readonly path: string;
  readonly encoding?: string;
  readonly byteOffset?: number;
  readonly maxBytes?: number;
}

/** Params schema `HostFileWriteRequest`. */
export interface HostFileWriteRequest {
  readonly path: string;
  readonly content?: string;
  readonly contentBase64?: string;
  readonly encoding?: string;
  readonly createDirectories?: boolean;
  readonly append?: boolean;
}

/** Params schema `HostLogEmitRequest`. */
export interface HostLogEmitRequest {
  readonly level: JsonValue;
  readonly message: string;
  readonly target?: string;
  readonly fields?: JsonObject;
}

/** Params schema `HostPersistenceGetRequest`. */
export interface HostPersistenceGetRequest {
  readonly namespace: string;
  readonly key: string;
}

/** Params schema `HostPersistencePutRequest`. */
export interface HostPersistencePutRequest {
  readonly namespace: string;
  readonly key: string;
  readonly value?: string;
  readonly valueBase64?: string;
  readonly expectedRevision?: string;
}

/** Params schema `HostSmokeParams`. */
export interface HostSmokeParams {
  readonly capability?: JsonValue;
  readonly params?: JsonObject;
}

/** Params schema `HostSourceActionRequest`. */
export interface HostSourceActionRequest {
  readonly action: "toast" | "longToast" | "refreshTocUrl" | "refreshExplore" | "reGetBook";
  readonly message?: string;
  readonly sourceId?: string;
}

/** Params schema `HostSystemInfoRequest`. */
export interface HostSystemInfoRequest {
  readonly keys?: readonly string[];
}

/** Params schema `HostWebViewEvaluateJavaScriptRequest`. */
export interface HostWebViewEvaluateJavaScriptRequest {
  readonly resourceUrlMatcherJavaScript?: string;
  readonly document: JsonValue;
  readonly javaScript: string;
  readonly headers?: JsonObject;
  readonly settleDelayMillis?: number;
  readonly timeoutMillis?: number;
  readonly profileId?: string;
}

/** Params schema `HttpTtsImportParams`. */
export interface HttpTtsImportParams {
  readonly json: string;
  readonly replaceExisting?: boolean;
}

/** Params schema `ImportFinalizeParams`. */
export interface ImportFinalizeParams {}

/** Params schema `ImportParseParams`. */
export interface ImportParseParams {}

/** Params schema `ImportPersistParams`. */
export interface ImportPersistParams {}

/** Params schema `ImportRollbackParams`. */
export interface ImportRollbackParams {}

/** Params schema `LibraryPackageExportParams`. */
export interface LibraryPackageExportParams {
  readonly password: string;
}

/** Params schema `LibraryPackageInspectParams`. */
export interface LibraryPackageInspectParams {
  readonly includeLocalOriginals?: boolean;
  readonly includeSourceLibraryId?: boolean;
  readonly content: string;
  readonly password: string;
}

/** Params schema `LibraryPackageRestoreApplyParams`. */
export interface LibraryPackageRestoreApplyParams {
  readonly operationId: string;
  readonly packageSha256: string;
  readonly password: string;
  readonly content: string;
  readonly quarantineRestoredRules?: boolean;
}

/** Params schema `LibraryPackageRestoreStatusParams`. */
export interface LibraryPackageRestoreStatusParams {
  readonly operationId: string;
  readonly packageSha256: string;
}

/** Params schema `LibraryResourceRestorePersistParams`. */
export interface LibraryResourceRestorePersistParams {
  readonly binding: JsonValue;
  readonly parsed: JsonValue;
}

/** Params schema `LibraryResourceRestoreStatusParams`. */
export interface LibraryResourceRestoreStatusParams {
  readonly binding: JsonValue;
}

/** Params schema `LocalBookCatalogParams`. */
export interface LocalBookCatalogParams {
  readonly catalog: JsonObject;
  readonly entry: JsonObject;
  readonly chapters?: readonly JsonObject[];
  readonly resources?: readonly JsonObject[];
}

/** Params schema `LocalBookContentMetricsParams`. */
export interface LocalBookContentMetricsParams {
  readonly bookId: string;
}

/** Params schema `LocalBookNavigationBackfillParams`. */
export interface LocalBookNavigationBackfillParams {
  readonly bookId: string;
  readonly filePath: string;
}

/** Params schema `LocalBookOriginalReclaimVerifyParams`. */
export interface LocalBookOriginalReclaimVerifyParams {
  readonly bookId?: string;
  readonly sha256?: string;
}

/** Params schema `LocalBookPositionArchiveListParams`. */
export interface LocalBookPositionArchiveListParams {
  readonly bookId: string;
  readonly offset?: number;
  readonly limit?: number;
}

/** Params schema `MangaCacheClassifyBatchParams`. */
export interface MangaCacheClassifyBatchParams {
  readonly versions: readonly JsonValue[];
}

/** Params schema `MangaCacheEvictParams`. */
export interface MangaCacheEvictParams {
  readonly nowSeconds: number;
  readonly ttlSeconds: number;
}

/** Params schema `MangaCacheEvictionClaimParams`. */
export interface MangaCacheEvictionClaimParams {
  readonly chapter: JsonValue;
  readonly manifestVersion: string;
  readonly nowSeconds?: number;
  readonly ttlSeconds?: number;
}

/** Params schema `MangaCacheEvictionCompleteParams`. */
export interface MangaCacheEvictionCompleteParams {
  readonly token: string;
  readonly removed: boolean;
}

/** Params schema `MangaCacheEvictionPendingParams`. */
export interface MangaCacheEvictionPendingParams {}

/** Params schema `MangaCacheMaterializationAbortParams`. */
export interface MangaCacheMaterializationAbortParams {
  readonly token: string;
}

/** Params schema `MangaCacheMaterializationCompleteParams`. */
export interface MangaCacheMaterializationCompleteParams {
  readonly chapter: JsonValue;
  readonly manifestVersion: string;
  readonly token: string;
  readonly resourceRefs: readonly string[];
}

/** Params schema `MangaCacheMaterializationPrepareParams`. */
export interface MangaCacheMaterializationPrepareParams {
  readonly chapter: JsonValue;
  readonly manifestVersion: string;
  readonly intent: "cache" | "download";
}

/** Params schema `MangaCacheRecordReadParams`. */
export interface MangaCacheRecordReadParams {
  readonly chapter: JsonValue;
  readonly manifestVersion: string;
  readonly readAt: number;
}

/** Params schema `MangaCacheVersionParams`. */
export interface MangaCacheVersionParams {
  readonly chapter: JsonValue;
  readonly manifestVersion: string;
}

/** Params schema `MangaChapterGetParams`. */
export interface MangaChapterGetParams {
  readonly directoryTargetProof?: JsonValue;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly policy?: "cacheOnly" | "cacheFirst" | "refresh";
  readonly expectedManifestVersion?: string;
  readonly preparationRevision?: number;
  readonly anchor?: JsonValue;
}

/** Params schema `MangaEntryGetParams`. */
export interface MangaEntryGetParams {
  readonly directoryTargetProof?: JsonValue;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex?: number;
}

/** Params schema `MangaPagesExtractParams`. */
export interface MangaPagesExtractParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterTitle?: string;
  readonly chapterResponse?: string;
  readonly chapterRequest?: JsonValue;
  readonly source?: JsonObject | null;
  readonly chapterUrl?: string | null;
  readonly variables?: JsonObject;
}

/** Params schema `MangaPagesWindowParams`. */
export interface MangaPagesWindowParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterId: string;
  readonly manifestVersion: string;
  readonly start: number;
  readonly limit: number;
}

/** Params schema `MangaResourceInspectParams`. */
export interface MangaResourceInspectParams {
  readonly transferId: string;
  readonly sha256: string;
  readonly bytes: number;
}

/** Params schema `MangaResourcePrepareParams`. */
export interface MangaResourcePrepareParams {
  readonly chapter: JsonValue;
  readonly manifestVersion: string;
  readonly resourceRef: string;
  readonly sourceRuleVersion: string;
  readonly transferId: string;
}

/** Params schema `MangaRetentionGetParams`. */
export interface MangaRetentionGetParams {
  readonly chapter: JsonValue;
}

/** Params schema `MangaRetentionListParams`. */
export interface MangaRetentionListParams {
  readonly sourceId: string;
  readonly bookId: string;
}

/** Params schema `MangaRetentionSetParams`. */
export interface MangaRetentionSetParams {
  readonly chapter: JsonValue;
  readonly retain: boolean;
  readonly retainedAt?: number | null;
}

/** Params schema `MangaSessionProtectParams`. */
export interface MangaSessionProtectParams {
  readonly chapters: readonly JsonValue[];
  readonly sessionEpoch: number;
}

/** Params schema `MangaSessionReleaseParams`. */
export interface MangaSessionReleaseParams {
  readonly sessionEpoch: number;
  readonly expectedRuntimeEpoch?: number;
}

/** Params schema `MangaSessionReplaceParams`. */
export interface MangaSessionReplaceParams {
  readonly chapters: readonly JsonValue[];
  readonly sessionEpoch: number;
  readonly expectedRuntimeEpoch: number;
}

/** Params schema `MangaSessionRuntimeParams`. */
export interface MangaSessionRuntimeParams {}

/** Params schema `MangaSourceSwitchOperationParams`. */
export interface MangaSourceSwitchOperationParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly fromSourceId: string;
  readonly fromBookId: string;
  readonly expectedFrom: JsonValue;
  readonly expectedTarget: JsonValue;
  readonly firstImage: JsonValue;
  readonly targetPageOrdinal: 0;
  readonly acceptApproximate: true;
}

/** Params schema `MangaSourceSwitchOperationQueryParams`. */
export interface MangaSourceSwitchOperationQueryParams {
  readonly operationId?: string;
  readonly expected?: JsonValue;
}

/** Params schema `MangaSourceSwitchParams`. */
export interface MangaSourceSwitchParams {
  readonly fromSourceId: string;
  readonly fromBookId: string;
  readonly expectedFrom: JsonValue;
  readonly expectedTarget: JsonValue;
  readonly firstImage: JsonValue;
  readonly targetPageOrdinal: 0;
  readonly acceptApproximate: true;
}

/** Params schema `ProcessingSettingsGetParams`. */
export interface ProcessingSettingsGetParams {
  readonly sourceId: string;
  readonly bookId: string;
}

/** Params schema `ProcessingSettingsPutParams`. */
export interface ProcessingSettingsPutParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly useReplace?: boolean | null;
  readonly reSegment?: boolean | null;
  readonly upRemoveSameTitle?: boolean | null;
}

/** Params schema `ReadRecordAccumulateParams`. */
export interface ReadRecordAccumulateParams {
  readonly deviceId: string;
  readonly bookName: string;
  readonly author?: string;
  readonly elapsedMillis: number;
  readonly readAt: number;
  readonly operationId?: string;
  readonly sequence?: number;
}

/** Params schema `ReadRecordClearParams`. */
export interface ReadRecordClearParams {}

/** Params schema `ReadRecordCreateParams`. */
export interface ReadRecordCreateParams {
  readonly deviceId?: string;
  readonly bookName: string;
  readonly author?: string;
  readonly readTime?: number;
  readonly lastRead?: number;
}

/** Params schema `ReadRecordDeleteByBookParams`. */
export interface ReadRecordDeleteByBookParams {
  readonly bookName: string;
}

/** Params schema `ReadRecordDeleteParams`. */
export interface ReadRecordDeleteParams {
  readonly deviceId: string;
  readonly bookName: string;
}

/** Params schema `ReadRecordListParams`. */
export interface ReadRecordListParams {
  readonly deviceId?: string;
}

/** Params schema `ReadRecordSummaryParams`. */
export interface ReadRecordSummaryParams {
  readonly query?: string;
  readonly sortBy?: "bookName" | "readTime" | "lastRead";
}

/** Params schema `ReadRecordUpdateParams`. */
export interface ReadRecordUpdateParams {
  readonly deviceId: string;
  readonly bookName: string;
  readonly author?: string;
  readonly readTime?: number;
  readonly lastRead?: number;
}

/** Params schema `ReaderLocationResolveParams`. */
export interface ReaderLocationResolveParams {
  readonly sourceId?: string | null;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly chapterTitle?: string | null;
  readonly anchor: JsonValue;
  readonly layout: JsonValue;
}

/** Params schema `ReadingCatalogPageParams`. */
export interface ReadingCatalogPageParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly offset?: number;
  readonly limit: number;
  readonly revision?: string;
}

/** Params schema `ReadingDocumentWindowParams`. */
export interface ReadingDocumentWindowParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly startScalar: number;
  readonly scalarLimit: number;
  readonly positionContext: JsonValue;
}

/** Params schema `ReadingEntryPrepareParams`. */
export interface ReadingEntryPrepareParams {
  readonly localSourcePath?: string;
  readonly chapterIndex?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly neighborOffset: number;
}

/** Params schema `ReadingEntrySnapshotParams`. */
export interface ReadingEntrySnapshotParams {
  readonly directoryTargetProof?: JsonValue;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex?: number;
  readonly windowScalarLimit?: number;
  readonly positionContext?: JsonValue;
}

/** Params schema `ReadingPreparationParams`. */
export interface ReadingPreparationParams {
  readonly action: "begin" | "list" | "status" | "pause" | "resume" | "cancel" | "block";
  readonly sourceId?: string;
  readonly bookId?: string;
  readonly reason?: "add" | "read" | "download";
  readonly revision?: number;
  readonly blockReason?: string;
  readonly pendingAdd?: JsonObject;
  readonly offset?: number;
  readonly limit?: number;
}

/** Params schema `ReplaceApplyParams`. */
export interface ReplaceApplyParams {
  readonly text: string;
  readonly bookName: string;
  readonly bookOrigin: string;
  readonly target: "chapter" | "title";
}

/** Params schema `ReplacePersistParams`. */
export interface ReplacePersistParams {}

/** Params schema `ReplacePreviewParams`. */
export interface ReplacePreviewParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly maxScalars?: number;
}

/** Params schema `ReplaceRuleCreateParams`. */
export interface ReplaceRuleCreateParams {
  readonly id?: number;
  readonly name?: string;
  readonly group?: string;
  readonly pattern?: string;
  readonly replacement?: string;
  readonly scope?: string;
  readonly scopeTitle?: boolean;
  readonly scopeSource?: boolean;
  readonly scopeContent?: boolean;
  readonly excludeScope?: string;
  readonly isEnabled?: boolean;
  readonly isRegex?: boolean;
  readonly timeoutMillisecond?: number;
  readonly order?: number;
}

/** Params schema `ReplaceRuleDeleteParams`. */
export interface ReplaceRuleDeleteParams {
  readonly id: number;
}

/** Params schema `ReplaceRuleListParams`. */
export interface ReplaceRuleListParams {
  readonly enabledOnly?: boolean;
}

/** Params schema `ReplaceRuleUpdateParams`. */
export interface ReplaceRuleUpdateParams {
  readonly id: number;
  readonly name?: string;
  readonly group?: string | null;
  readonly pattern?: string;
  readonly replacement?: string;
  readonly scope?: string | null;
  readonly scopeTitle?: boolean;
  readonly scopeSource?: boolean;
  readonly scopeContent?: boolean;
  readonly excludeScope?: string | null;
  readonly isEnabled?: boolean;
  readonly isRegex?: boolean;
  readonly timeoutMillisecond?: number;
  readonly order?: number;
}

/** Params schema `ReplaceUndoParams`. */
export interface ReplaceUndoParams {
  readonly undoToken: JsonValue;
}

/** Params schema `ReplaceValidateParams`. */
export interface ReplaceValidateParams {
  readonly pattern: string;
  readonly isRegex?: boolean;
  readonly scope: readonly string[];
}

/** Params schema `RssFavoriteListParams`. */
export interface RssFavoriteListParams {
  readonly subscriptionId?: string;
  readonly limit?: number;
}

/** Params schema `RssItemReadParams`. */
export interface RssItemReadParams {
  readonly guid: string;
  readonly read: boolean;
  readonly subscriptionId?: string;
}

/** Params schema `RssListParams`. */
export interface RssListParams {
  readonly feedUrl?: string;
  readonly xml: string;
  readonly unreadOnly?: boolean;
  readonly limit?: number;
}

/** Params schema `RssParseParams`. */
export interface RssParseParams {
  readonly feedUrl?: string;
  readonly xml: string;
}

/** Params schema `RssRefreshParams`. */
export interface RssRefreshParams {
  readonly subscriptionId: string;
  readonly enabled?: boolean;
  readonly updateIntervalMinutes?: number;
  readonly lastFetchedAt?: number;
  readonly forceRefresh?: boolean;
  readonly evaluatedAt: number;
}

/** Params schema `RssSourceExportParams`. */
export interface RssSourceExportParams {
  readonly exportedAt?: number;
}

/** Params schema `RssSourceImportParams`. */
export interface RssSourceImportParams {
  readonly json: string;
  readonly replaceExisting?: boolean;
}

/** Params schema `RssSourcePutParams`. */
export interface RssSourcePutParams {
  readonly subscriptionId?: string;
  readonly source: JsonObject;
}

/** Params schema `RssSubscriptionAddParams`. */
export interface RssSubscriptionAddParams {
  readonly subscriptionId: string;
  readonly feedUrl: string;
  readonly title?: string;
  readonly siteUrl?: string | null;
  readonly enabled?: boolean;
}

/** Params schema `RssSubscriptionCreateParams`. */
export interface RssSubscriptionCreateParams {
  readonly feedUrl: string;
  readonly title?: string;
  readonly enabled?: boolean;
}

/** Params schema `RssSubscriptionDeleteParams`. */
export interface RssSubscriptionDeleteParams {
  readonly subscriptionId: string;
}

/** Params schema `RssSubscriptionItemsParams`. */
export interface RssSubscriptionItemsParams {
  readonly subscriptionId: string;
  readonly unreadOnly?: boolean;
  readonly limit?: number;
}

/** Params schema `RssSubscriptionListParams`. */
export interface RssSubscriptionListParams {}

/** Params schema `RssSubscriptionRefreshParams`. */
export interface RssSubscriptionRefreshParams {
  readonly subscriptionId: string;
  readonly evaluatedAt?: number;
}

/** Params schema `RssSubscriptionUpdateParams`. */
export interface RssSubscriptionUpdateParams {
  readonly subscriptionId: string;
  readonly feedUrl?: string | null;
  readonly title?: string | null;
  readonly enabled?: boolean | null;
}

/** Params schema `RuleBundleImportParams`. */
export interface RuleBundleImportParams {
  readonly json: string;
  readonly replaceExisting?: boolean;
  readonly format?: "auto" | "ruleBundle" | "legado";
}

/** Params schema `RuleSubKeyParams`. */
export interface RuleSubKeyParams {
  readonly id: number;
}

/** Params schema `RuleSubPutParams`. */
export interface RuleSubPutParams {
  readonly id: number;
  readonly name?: string;
  readonly url?: string;
  readonly type?: number;
  readonly customOrder?: number;
  readonly autoUpdate?: boolean;
  readonly update?: number;
}

/** Params schema `RuleSubUpdatePreviewParams`. */
export interface RuleSubUpdatePreviewParams {
  readonly subscriptionId: number;
  readonly remoteJson: string;
  readonly targetKind?: "bookSource" | "replaceRule" | "rss";
  readonly expected?: JsonValue;
}

/** Params schema `RulesMutationApplyParams`. */
export interface RulesMutationApplyParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly mutation: JsonValue;
}

/** Params schema `RulesMutationQueryParams`. */
export interface RulesMutationQueryParams {
  readonly operationId?: JsonValue;
  readonly expected?: JsonValue;
}

/** Params schema `RuntimeCancelParams`. */
export interface RuntimeCancelParams {
  readonly requestId: number;
}

/** Params schema `RuntimeShutdownParams`. */
export interface RuntimeShutdownParams {}

/** Params schema `RuntimeStorageApplyParams`. */
export interface RuntimeStorageApplyParams {
  readonly manifest: JsonValue;
  readonly payload: string;
}

/** Params schema `RuntimeStorageBackupCreateParams`. */
export interface RuntimeStorageBackupCreateParams {}

/** Params schema `RuntimeStorageBackupRestoreParams`. */
export interface RuntimeStorageBackupRestoreParams {
  readonly operationId: string;
  readonly backupId: string;
  readonly expectedSha256: string;
  readonly expectedLiveProof: JsonValue;
}

/** Params schema `RuntimeStorageBackupRestoreStatusParams`. */
export interface RuntimeStorageBackupRestoreStatusParams {
  readonly operationId: string;
  readonly expectedLiveProof?: JsonValue;
}

/** Params schema `RuntimeStorageExportParams`. */
export interface RuntimeStorageExportParams {}

/** Params schema `RuntimeStorageFlushParams`. */
export interface RuntimeStorageFlushParams {}

/** Params schema `RuntimeStorageRestoreParams`. */
export interface RuntimeStorageRestoreParams {}

/** Params schema `SearchBookBatchGetParams`. */
export interface SearchBookBatchGetParams {
  readonly identities: readonly JsonValue[];
}

/** Params schema `SearchBookKeyParams`. */
export interface SearchBookKeyParams {
  readonly bookUrl: string;
  readonly origin?: string | null;
}

/** Params schema `SearchBookListParams`. */
export interface SearchBookListParams {
  readonly origin?: string | null;
}

/** Params schema `SearchBookPutParams`. */
export interface SearchBookPutParams {
  readonly bookUrl: string;
  readonly origin?: string;
  readonly originName?: string;
  readonly type?: number;
  readonly name?: string;
  readonly author?: string;
  readonly kind?: string | null;
  readonly coverUrl?: string | null;
  readonly intro?: string | null;
  readonly wordCount?: string | null;
  readonly latestChapterTitle?: string | null;
  readonly tocUrl?: string;
  readonly time?: number;
  readonly variable?: string | null;
  readonly originOrder?: number;
  readonly chapterWordCountText?: string | null;
  readonly chapterWordCount?: number;
  readonly respondTime?: number;
  readonly acquisition?: JsonValue;
}

/** Params schema `SearchBookRelatedParams`. */
export interface SearchBookRelatedParams {
  readonly mode?: "mangaCandidates";
  readonly identity?: JsonValue;
  readonly name?: string;
  readonly author?: string;
  readonly limit?: number;
  readonly cursor?: string;
}

/** Params schema `SearchContentParams`. */
export interface SearchContentParams {
  readonly keyword: string;
  readonly sourceId?: string | null;
  readonly bookId?: string | null;
  readonly maxResults?: number | null;
  readonly offset?: number | null;
  readonly useCursor?: boolean;
  readonly cursor?: string | null;
  readonly closeCursor?: boolean;
}

/** Params schema `SearchCoverParams`. */
export interface SearchCoverParams {
  readonly bookName: string;
  readonly author?: string | null;
  readonly sourceIds: readonly string[];
}

/** Params schema `SearchHistoryAddParams`. */
export interface SearchHistoryAddParams {
  readonly keyword: string;
}

/** Params schema `SearchHistoryClearParams`. */
export interface SearchHistoryClearParams {}

/** Params schema `SearchHistoryListParams`. */
export interface SearchHistoryListParams {
  readonly limit?: number;
}

/** Params schema `SearchKeywordKeyParams`. */
export interface SearchKeywordKeyParams {
  readonly word: string;
}

/** Params schema `SearchKeywordPutParams`. */
export interface SearchKeywordPutParams {
  readonly word: string;
  readonly usage?: number;
  readonly lastUseTime?: number;
}

/** Params schema `SourceCheckEphemeralRunParams`. */
export interface SourceCheckEphemeralRunParams {
  readonly reportVersion?: 2;
  readonly sources: readonly JsonValue[];
  readonly mode?: "legacy" | "search" | "explore";
  readonly keyword?: JsonValue;
  readonly keywordOverride?: JsonValue;
  readonly timeoutMs?: JsonValue;
  readonly levels?: JsonValue;
}

/** Params schema `SourceCheckParams`. */
export interface SourceCheckParams {
  readonly sourceIds: readonly string[];
  readonly keyword?: string;
  readonly timeoutMs?: number;
  readonly levels?: readonly ("L1" | "L2" | "L3" | "L4" | "L5")[];
  readonly responses?: readonly JsonValue[];
}

/** Params schema `SourceCheckReportClearParams`. */
export interface SourceCheckReportClearParams {
  readonly sourceIds: readonly string[];
}

/** Params schema `SourceCheckRunParams`. */
export interface SourceCheckRunParams {
  readonly reportVersion?: 1 | 2;
  readonly mode?: "legacy" | "search" | "explore";
  readonly sourceIds: readonly string[];
  readonly keyword?: string;
  readonly keywordOverride?: boolean;
  readonly timeoutMs?: number;
  readonly levels?: readonly ("L1" | "L2" | "L3" | "L4" | "L5")[];
}

/** Params schema `SourceDebugParams`. */
export interface SourceDebugParams {
  readonly sourceId: string;
  readonly key?: string;
  readonly responses?: JsonValue;
}

/** Params schema `SourceDeleteParams`. */
export interface SourceDeleteParams {
  readonly sourceIds: readonly string[];
}

/** Params schema `SourceExploreKindsParams`. */
export interface SourceExploreKindsParams {
  readonly source?: JsonObject;
  readonly sourceId?: string;
  readonly exploreUrl?: string;
}

/** Params schema `SourceExploreParams`. */
export interface SourceExploreParams {
  readonly source?: JsonObject;
  readonly sourceId?: string;
  readonly url?: string;
  readonly page?: number;
  readonly exploreResponse?: string;
  readonly exploreRequest?: JsonValue;
}

/** Params schema `SourceExportParams`. */
export interface SourceExportParams {
  readonly sourceIds?: readonly string[] | null;
  readonly format?: "json" | "encrypted-json";
  readonly encryptKey?: string | null;
}

/** Params schema `SourceGroupCatalogParams`. */
export interface SourceGroupCatalogParams {
  readonly reportVersion: 1;
}

/** Params schema `SourceImageRequestParams`. */
export interface SourceImageRequestParams {
  readonly sourceId: string;
  readonly imageUrl: string;
  readonly baseUrl?: string;
  readonly source?: JsonObject | null;
  readonly expectedSourceVersion?: string;
}

/** Params schema `SourceImportParams`. */
export interface SourceImportParams {
  readonly sourceId?: string;
  readonly name?: string;
  readonly baseUrl?: string;
  readonly rules?: JsonObject | null;
  readonly bookSource?: JsonObject | null;
  readonly useSourceReplacement?: boolean;
  readonly expectedVersion?: string;
}

/** Params schema `SourceListParams`. */
export interface SourceListParams {
  readonly includeCheckReports?: boolean | null;
  readonly checkReportVersion?: 1 | 2;
  readonly sourceId?: string | null;
  readonly enabledOnly?: boolean | null;
  readonly includeBookSource?: boolean | null;
}

/** Params schema `SourceLoginInspectParams`. */
export interface SourceLoginInspectParams {
  readonly sourceId: string;
}

/** Params schema `SourceLoginSubmitParams`. */
export interface SourceLoginSubmitParams {
  readonly sourceId: string;
  readonly fields?: JsonObject;
  readonly action?: string | null;
  readonly responseBody?: string | null;
  readonly loginInfo?: JsonObject;
  readonly loginHeader?: JsonObject;
}

/** Params schema `SourceSupplyParams`. */
export interface SourceSupplyParams {}

/** Params schema `SourceSwitchCommitParams`. */
export interface SourceSwitchCommitParams {
  readonly operationId?: string;
  readonly sequence?: number;
  readonly from: JsonValue;
  readonly target: JsonValue;
  readonly newToc: readonly JsonValue[];
  readonly currentChapterTitle: string;
  readonly currentChapterIndex: number;
  readonly updatedAt: number;
}

/** Params schema `SourceSwitchTransactionParams`. */
export interface SourceSwitchTransactionParams {
  readonly transactionId: string;
  readonly operationId?: string;
  readonly sequence?: number;
}

/** Params schema `SourceSwitchTransactionQueryParams`. */
export interface SourceSwitchTransactionQueryParams {
  readonly operationId: string;
  readonly expected?: JsonValue;
  readonly expectedStage?: JsonValue;
  readonly expectedCanonical?: JsonValue;
}

/** Params schema `SourceUpdateBatchParams`. */
export interface SourceUpdateBatchParams {
  readonly updates: readonly JsonValue[];
}

/** Params schema `SourceUpdateParams`. */
export interface SourceUpdateParams {
  readonly sourceId: string;
  readonly enabled: boolean;
  readonly expectedSourceVersion?: string;
}

/** Params schema `SyncBackupAutoDecisionParams`. */
export interface SyncBackupAutoDecisionParams {
  readonly enabled: boolean;
  readonly lastBackupAt?: number;
  readonly evaluatedAt: number;
}

/** Params schema `SyncBackupContentPlanParams`. */
export interface SyncBackupContentPlanParams {
  readonly request: JsonObject;
}

/** Params schema `SyncBackupParams`. */
export interface SyncBackupParams {
  readonly package: JsonObject;
  readonly policy: JsonObject;
}

/** Params schema `SyncBackupRestoreScopePlanParams`. */
export interface SyncBackupRestoreScopePlanParams {
  readonly request: JsonObject;
}

/** Params schema `SyncBackupRetentionParams`. */
export interface SyncBackupRetentionParams {
  readonly config: JsonObject;
  readonly preservingBackupId: string;
  readonly evaluatedAt: number;
  readonly candidates?: readonly JsonObject[];
}

/** Params schema `SyncConflictResolveParams`. */
export interface SyncConflictResolveParams {
  readonly local: JsonObject;
  readonly remote: JsonObject;
  readonly mergedSnapshotId?: string;
  readonly mergedDeviceId?: string;
  readonly mergedCreatedAt?: number;
  readonly resolutions: readonly JsonValue[];
}

/** Params schema `SyncMergeParams`. */
export interface SyncMergeParams {
  readonly local: JsonObject;
  readonly remote: JsonObject;
  readonly mergedSnapshotId?: string;
  readonly mergedDeviceId?: string;
  readonly mergedCreatedAt?: number;
}

/** Params schema `SyncWebDavBackupReceiptQueryParams`. */
export interface SyncWebDavBackupReceiptQueryParams {
  readonly transactionId: string;
  readonly auth?: string;
  readonly response?: JsonValue;
}

/** Params schema `SyncWebDavBackupRetentionSkipParams`. */
export interface SyncWebDavBackupRetentionSkipParams {
  readonly transactionId: string;
  readonly response?: JsonValue;
}

/** Params schema `SyncWebDavDirectoryListPlanParams`. */
export interface SyncWebDavDirectoryListPlanParams {
  readonly baseUrl: string;
  readonly directory: string;
  readonly auth?: string;
}

/** Params schema `SyncWebDavMultistatusParseParams`. */
export interface SyncWebDavMultistatusParseParams {
  readonly response: JsonValue;
}

/** Params schema `SyncWebDavPlanParams`. */
export interface SyncWebDavPlanParams {
  readonly baseUrl: string;
  readonly auth?: string;
  readonly requests?: readonly JsonObject[];
}

/** Params schema `SyncWebDavProgressMergeParams`. */
export interface SyncWebDavProgressMergeParams {
  readonly localRecords: readonly JsonObject[];
  readonly remoteRecords: readonly JsonObject[];
  readonly config: JsonObject;
}

/** Params schema `SyncWebDavProgressPushPlanParams`. */
export interface SyncWebDavProgressPushPlanParams {
  readonly localRecords: readonly JsonObject[];
  readonly remoteRecords: readonly JsonObject[];
  readonly conflictPolicy: "lastWriteWins" | "devicePriority" | "manual" | "keepBoth";
}

/** Params schema `SyncWebDavRemoteBookLocalImportPlanParams`. */
export interface SyncWebDavRemoteBookLocalImportPlanParams {
  readonly book: JsonObject;
  readonly downloadedByteCount: number;
}

/** Params schema `SyncWebDavRemoteBookPlanParams`. */
export interface SyncWebDavRemoteBookPlanParams {
  readonly request: JsonObject;
}

/** Params schema `SyncWebDavRemoteBookResultParams`. */
export interface SyncWebDavRemoteBookResultParams {
  readonly request: JsonObject;
}

/** Params schema `SyncWebDavTransactionAbortParams`. */
export interface SyncWebDavTransactionAbortParams {
  readonly transactionId: string;
  readonly publisherUndispatched?: boolean;
}

/** Params schema `SyncWebDavTransactionAdvanceParams`. */
export interface SyncWebDavTransactionAdvanceParams {
  readonly transactionId: string;
  readonly responses: readonly JsonValue[];
}

/** Params schema `SyncWebDavTransactionCommitParams`. */
export interface SyncWebDavTransactionCommitParams {
  readonly hostConfigApplied?: boolean;
  readonly queryOnly?: boolean;
  readonly transactionId: string;
  readonly appliedChecksum: string;
}

/** Params schema `SyncWebDavTransactionResolveParams`. */
export interface SyncWebDavTransactionResolveParams {
  readonly transactionId: string;
  readonly choice: "cancel" | "overwriteLocal";
}

/** Params schema `SyncWebDavTransactionStartParams`. */
export interface SyncWebDavTransactionStartParams {
  readonly systemScheme?: "day" | "night";
  readonly hostConfig?: JsonValue;
  readonly operation: "connectionTest" | "backup" | "restore";
  readonly baseUrl: string;
  readonly auth?: string;
  readonly directory: string;
  readonly encryptionKey?: string;
  readonly maxBackups?: number;
  readonly maxAgeDays?: number;
  readonly operationId?: string;
}

/** Params schema `TtsChapterPlanParams`. */
export interface TtsChapterPlanParams {
  readonly chapter: JsonValue;
  readonly drainBehavior?: JsonValue;
  readonly nextChapter?: JsonValue;
}

/** Params schema `TtsConfigPutParams`. */
export interface TtsConfigPutParams {
  readonly engine?: string;
  readonly rate: number;
  readonly pitch: number;
  readonly followSys: boolean;
  readonly ratePercent?: number;
}

/** Params schema `TtsQueueNextParams`. */
export interface TtsQueueNextParams {
  readonly chapter: JsonValue;
}

/** Params schema `TtsQueuePauseParams`. */
export interface TtsQueuePauseParams {
  readonly chapter: JsonValue;
}

/** Params schema `TtsQueuePlayParams`. */
export interface TtsQueuePlayParams {
  readonly plan: JsonValue;
  readonly startSliceIndex?: number;
}

/** Params schema `TtsQueuePrevParams`. */
export interface TtsQueuePrevParams {
  readonly chapter: JsonValue;
}

/** Params schema `TtsQueueReportCallbackParams`. */
export interface TtsQueueReportCallbackParams {
  readonly chapter: JsonValue;
  readonly sliceIndex: number;
  readonly status: JsonValue;
  readonly callbackId: string;
  readonly failurePolicy?: JsonValue;
  readonly failureLimit?: number;
}

/** Params schema `TtsQueueReportStatusParams`. */
export interface TtsQueueReportStatusParams {
  readonly chapter: JsonValue;
  readonly sliceIndex: number;
  readonly status: JsonValue;
}

/** Params schema `TtsQueueResumeParams`. */
export interface TtsQueueResumeParams {
  readonly chapter: JsonValue;
}

/** Params schema `TtsQueueSeekParams`. */
export interface TtsQueueSeekParams {
  readonly chapter: JsonValue;
  readonly sliceIndex: number;
}

/** Params schema `TtsQueueSetRateParams`. */
export interface TtsQueueSetRateParams {
  readonly chapter: JsonValue;
  readonly rate: number;
}

/** Params schema `TtsQueueSkipParams`. */
export interface TtsQueueSkipParams {
  readonly chapter: JsonValue;
}

/** Params schema `TtsQueueStatusParams`. */
export interface TtsQueueStatusParams {
  readonly chapter: JsonValue;
}

/** Params schema `TtsQueueStopParams`. */
export interface TtsQueueStopParams {
  readonly chapter: JsonValue;
}

/** Params schema `TtsSliceParams`. */
export interface TtsSliceParams {
  readonly chapter: JsonValue;
  readonly content: string;
  readonly strategy?: JsonValue;
}

/** Params schema `TxtTocRuleCreateParams`. */
export interface TxtTocRuleCreateParams {
  readonly id?: number;
  readonly name: string;
  readonly rule: string;
  readonly example?: string;
  readonly serialNumber?: number;
  readonly enable?: boolean;
}

/** Params schema `TxtTocRuleDeleteParams`. */
export interface TxtTocRuleDeleteParams {
  readonly id: number;
}

/** Params schema `TxtTocRuleListParams`. */
export interface TxtTocRuleListParams {
  readonly enabledOnly?: boolean;
}

/** Params schema `TxtTocRulePreviewParams`. */
export interface TxtTocRulePreviewParams {
  readonly bookId: string;
  readonly filePath: string;
  readonly draft: JsonValue;
  readonly editingRuleId?: number;
  readonly limit?: number;
}

/** Params schema `TxtTocRuleUpdateParams`. */
export interface TxtTocRuleUpdateParams {
  readonly id: number;
  readonly name?: string;
  readonly rule?: string;
  readonly example?: string;
  readonly serialNumber?: number;
  readonly enable?: boolean;
}
