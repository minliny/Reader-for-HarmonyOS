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

export interface M3MangaChapterGetParams {
  readonly directoryTargetProof?: M3DirectoryTargetProof;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly policy?: M3MangaChapterGetParamsPolicy;
  readonly expectedManifestVersion?: string;
  readonly preparationRevision?: number;
  readonly anchor?: M3MangaChapterAnchor;
}

export interface M3DirectoryTargetProof {
  readonly sourceId: string;
  readonly bookId: string;
  readonly catalogRevision: string;
  readonly structureRevision: string;
  readonly nodeId: string;
  readonly chapterIndex: number;
  readonly url: string;
}

export type M3MangaChapterGetParamsPolicy = "cacheOnly" | "cacheFirst" | "refresh";

export interface M3MangaChapterAnchor {
  readonly pageId: string;
  readonly ordinal: number;
}

export interface M3MangaChapterData {
  readonly manifest: M3MangaManifest;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly cached: boolean;
  readonly resources: readonly M3MangaResourceData[];
  readonly progressMapping?: M3MangaProgressMapping;
  readonly anchorMapping?: M3MangaAnchorMapping;
}

export interface M3MangaManifest {
  readonly chapter: M3MangaChapterIdentity;
  readonly sourceRuleVersion: string;
  readonly manifestVersion: string;
  readonly decodeRevision: string;
  readonly pages: readonly M3MangaManifestPage[];
  readonly displayHints?: M3MangaDisplayHints;
}

export interface M3MangaChapterIdentity {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterId: string;
}

export interface M3MangaManifestPage {
  readonly pageId: string;
  readonly ordinal: number;
  readonly resourceRef: string;
  readonly identity?: M3MangaPageIdentity;
}

export interface M3MangaPageIdentity {
  readonly kind: M3MangaPageIdentityKind;
  readonly value: string;
}

export type M3MangaPageIdentityKind = "sourceId" | "request";

export interface M3MangaDisplayHints {
  readonly sourceImageStyle: string;
  readonly fit?: M3MangaDisplayHintsFit;
}

export type M3MangaDisplayHintsFit = "width" | "contain";

export interface M3MangaResourceData {
  readonly resourceRef: string;
  readonly request: M3MangaResourceDataRequest;
}

export interface M3MangaResourceDataRequest {
  readonly url: string;
  readonly requestRule?: string;
  readonly referrer?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly sourcePageId?: string;
}

export interface M3MangaProgressMapping {
  readonly status: M3MangaProgressMappingStatus;
  readonly reason: string;
  readonly fromManifestVersion: string;
  readonly fromPageId: string;
  readonly progressRevision: number;
  readonly targetPageId?: string;
  readonly targetOrdinal?: number;
}

export type M3MangaProgressMappingStatus = "exact" | "approximate" | "unresolved";

export interface M3MangaAnchorMapping {
  readonly status: M3MangaAnchorMappingStatus;
  readonly reason: string;
  readonly fromManifestVersion: string;
  readonly fromPageId: string;
  readonly targetPageId?: string;
  readonly targetOrdinal?: number;
}

export type M3MangaAnchorMappingStatus = "exact" | "approximate" | "unresolved";

export interface M3MangaResourcePrepareParams {
  readonly chapter: M3MangaChapterIdentity;
  readonly manifestVersion: string;
  readonly resourceRef: string;
  readonly sourceRuleVersion: string;
  readonly transferId: string;
}

export interface M3MangaResourcePrepareData {
  readonly prepared: boolean;
  readonly resourceRef: string;
  readonly transferId: string;
  readonly bytes: number;
}

export interface M3CoverDecodeTransferParams {
  readonly sourceId: string;
  readonly imageUrl: string;
  readonly baseUrl?: string;
  readonly bookId?: string;
  readonly expectedSourceVersion?: string;
  readonly source?: JsonObject | null;
  readonly transferId: string;
}

export interface M3CoverDecodeTransferData {
  readonly decoded: boolean;
  readonly transferId: string;
  readonly bytes: number;
  readonly scriptApplied: boolean;
}

export interface M3MangaEntryGetParams {
  readonly directoryTargetProof?: M3DirectoryTargetProof;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex?: number;
}

export interface M3MangaEntryData {
  readonly entry: M3MangaPreparedEntry | null;
}

export interface M3MangaPreparedEntry {
  readonly resumeOnly?: boolean;
  readonly chapter: M3MangaChapterWindow;
  readonly progress: M3MangaProgressState;
  readonly targetOrdinal: number;
  readonly recoveryRequired: boolean;
  readonly progressMapping?: M3MangaProgressMapping;
}

export interface M3MangaChapterWindow {
  readonly resumeOnly?: boolean;
  readonly manifest: M3MangaWindowManifest;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly cached: boolean;
  readonly resources: readonly M3MangaResourceData[];
  readonly pageStart: number;
  readonly totalPages: number;
  readonly progressMapping?: M3MangaProgressMapping;
  readonly anchorMapping?: M3MangaAnchorMapping;
}

export interface M3MangaWindowManifest {
  readonly chapter: M3MangaChapterIdentity;
  readonly sourceRuleVersion: string;
  readonly manifestVersion: string;
  readonly decodeRevision: string;
  readonly pages: readonly M3MangaManifestPage[];
}

export interface M3MangaProgressState {
  readonly token: M3MangaProgressToken;
  readonly location: M3MangaLocation | null;
}

export interface M3MangaProgressToken {
  readonly epoch: number;
  readonly revision: number;
}

export interface M3MangaLocation {
  readonly kind: "manga";
  readonly chapter: M3MangaChapterIdentity;
  readonly manifestVersion: string;
  readonly pageId: string;
  readonly pageOrdinalFallback: number;
  readonly x: number;
  readonly y: number;
  readonly progressRevision: number;
}

export type M3MangaLocationKind = "manga";

export interface M3MangaPagesWindowParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterId: string;
  readonly manifestVersion: string;
  readonly start: number;
  readonly limit: number;
}

export interface M3MangaSourceSwitchParams {
  readonly fromSourceId: string;
  readonly fromBookId: string;
  readonly expectedFrom: M3MangaProgressToken;
  readonly expectedTarget: M3MangaProgressToken;
  readonly firstImage: M3MangaFirstImageReceipt;
  readonly targetPageOrdinal: number;
  readonly acceptApproximate: boolean;
}

export interface M3MangaFirstImageReceipt {
  readonly chapter: M3MangaChapterIdentity;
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

export interface M3MangaSourceSwitchData {
  readonly mapping: "approximate";
  readonly progress: M3MangaProgressState;
}

export type M3MangaSourceSwitchDataMapping = "approximate";

export interface M3MangaResourceInspectParams {
  readonly transferId: string;
  readonly sha256: string;
  readonly bytes: number;
}

export type M3MangaResourceInspectData = M3MangaResourceInspectDataAbsent | M3MangaResourceInspectDataPresent;

export interface M3MangaResourceInspectDataAbsent {
  readonly transferId: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly status: "absent";
  readonly orientation: M3Null;
  readonly decodeProfile: M3MangaImageDecodeProfile;
}

export type M3MangaResourceInspectDataAbsentStatus = "absent";

export type M3Null = null;

export interface M3MangaImageDecodeProfile {
  readonly format: M3MangaImageDecodeProfileFormat;
  readonly encodedWidth?: number;
  readonly encodedHeight?: number;
  readonly allocationClass: M3MangaImageDecodeProfileAllocationClass;
}

export type M3MangaImageDecodeProfileFormat = "jpeg" | "png" | "webp";

export type M3MangaImageDecodeProfileAllocationClass = "scanline" | "pngInterlaced" | "fullFrame";

export interface M3MangaResourceInspectDataPresent {
  readonly transferId: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly status: "present";
  readonly orientation: number;
  readonly decodeProfile: M3MangaImageDecodeProfile;
}

export type M3MangaResourceInspectDataPresentStatus = "present";

export interface M3MangaRetentionSetParams {
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly retain: boolean;
  readonly retainedAt?: number | null;
}

export interface M3MangaRetentionChapterIdentity {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterId: string;
}

export interface M3MangaRetentionSetResult {
  readonly retention: M3MangaRetentionData | null;
}

export interface M3MangaRetentionData {
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly manifestVersion: string;
  readonly retainedAt: number;
}

export interface M3MangaRetentionGetParams {
  readonly chapter: M3MangaRetentionChapterIdentity;
}

export interface M3MangaRetentionListParams {
  readonly sourceId: string;
  readonly bookId: string;
}

export interface M3MangaRetentionListResult {
  readonly retentions: readonly M3MangaRetentionData[];
}

export interface M3MangaCacheRecordReadParams {
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly manifestVersion: string;
  readonly readAt: number;
}

export interface M3MangaCacheRecordReadResult {
  readonly recorded: boolean;
}

export interface M3MangaCacheEvictParams {
  readonly nowSeconds: number;
  readonly ttlSeconds: number;
}

export interface M3MangaCacheEvictResult {
  readonly candidates: readonly M3MangaEvictionCandidateData[];
}

export interface M3MangaEvictionCandidateData {
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly manifestVersion: string;
  readonly lastReadAt: number | null;
}

export interface M3MangaSessionProtectParams {
  readonly chapters: readonly M3MangaRetentionChapterIdentity[];
  readonly sessionEpoch: number;
}

export interface M3MangaSessionProtectResult {
  readonly protected: number;
}

export interface M3MangaSessionReleaseParams {
  readonly sessionEpoch: number;
  readonly expectedRuntimeEpoch?: number;
}

export interface M3MangaSessionReleaseResult {
  readonly released: boolean;
}

export interface M3MangaSessionRuntimeParams {
}

export interface M3MangaSessionRuntimeResult {
  readonly runtimeEpoch: number;
}

export interface M3MangaSessionReplaceParams {
  readonly chapters: readonly M3MangaRetentionChapterIdentity[];
  readonly sessionEpoch: number;
  readonly expectedRuntimeEpoch: number;
}

export interface M3MangaSessionReplaceResult {
  readonly protected: number;
  readonly runtimeEpoch: number;
}

export interface M3MangaCacheMaterializationPrepareParams {
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly manifestVersion: string;
  readonly intent: M3MangaCacheMaterializationPrepareParamsIntent;
}

export type M3MangaCacheMaterializationPrepareParamsIntent = "cache" | "download";

export interface M3MangaCacheMaterializationPrepareResult {
  readonly token: string;
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly manifestVersion: string;
  readonly intent: M3MangaCacheMaterializationPrepareResultIntent;
}

export type M3MangaCacheMaterializationPrepareResultIntent = "cache" | "download";

export interface M3MangaCacheMaterializationCompleteParams {
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly manifestVersion: string;
  readonly token: string;
  readonly resourceRefs: readonly string[];
}

export interface M3MangaCacheMaterializationCompleteResult {
  readonly completed: boolean;
  readonly manifestVersion: string;
}

export interface M3MangaCacheMaterializationAbortParams {
  readonly token: string;
}

export interface M3MangaCacheMaterializationAbortResult {
  readonly aborted: boolean;
}

export interface M3MangaCacheVersionParams {
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly manifestVersion: string;
}

export interface M3MangaCacheClassifyResult {
  readonly status: M3MangaCacheClassifyResultStatus;
  readonly inUse: boolean;
  readonly lastReadAt: number | null;
}

export type M3MangaCacheClassifyResultStatus = "cache" | "download" | "protected" | "unknown" | "missing";

export interface M3MangaCacheClassifyBatchParams {
  readonly versions: readonly M3MangaCacheVersionParams[];
}

export interface M3MangaCacheClassifyBatchResult {
  readonly results: readonly M3MangaCacheClassifyResult[];
}

export interface M3MangaCacheEvictionClaimParams {
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly manifestVersion: string;
  readonly nowSeconds?: number;
  readonly ttlSeconds?: number;
}

export interface M3MangaCacheEvictionClaimResult {
  readonly grant: M3MangaEvictionGrantData | null;
}

export interface M3MangaEvictionGrantData {
  readonly chapter: M3MangaRetentionChapterIdentity;
  readonly manifestVersion: string;
  readonly token: string;
}

export interface M3MangaCacheEvictionCompleteParams {
  readonly token: string;
  readonly removed: boolean;
}

export interface M3MangaCacheEvictionCompleteResult {
  readonly completed: boolean;
}

export interface M3MangaCacheEvictionPendingParams {
}

export interface M3MangaCacheEvictionPendingResult {
  readonly grants: readonly M3MangaEvictionGrantData[];
}

export interface M3MangaSourceSwitchOperationParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly fromSourceId: string;
  readonly fromBookId: string;
  readonly expectedFrom: M3MangaProgressToken;
  readonly expectedTarget: M3MangaProgressToken;
  readonly firstImage: M3MangaFirstImageReceipt;
  readonly targetPageOrdinal: number;
  readonly acceptApproximate: boolean;
}

export interface M3MangaSourceSwitchOperationReceipt {
  readonly binding: M3ReadingOperationBinding;
  readonly mapping: "approximate";
  readonly progress: M3MangaProgressState;
}

export interface M3ReadingOperationBinding {
  readonly operationId: string;
  readonly sequence: number;
  readonly payloadFingerprint: string;
}

export type M3MangaSourceSwitchOperationReceiptMapping = "approximate";

export interface M3MangaSourceSwitchOperationQueryParams {
  readonly operationId?: string;
  readonly expected?: M3MangaSourceSwitchOperationParams;
}

export interface M3MangaSourceSwitchOperationQueryData {
  readonly head: M3ReadingOperationBinding | null;
  readonly receipt: M3MangaSourceSwitchOperationReceipt | null;
}

export interface M3MangaProgressGetParams {
  readonly kind: "manga";
  readonly sourceId: string;
  readonly bookId: string;
}

export type M3MangaProgressGetParamsKind = "manga";

export interface M3MangaProgressUpdateParams {
  readonly kind: "manga";
  readonly location: M3MangaLocation;
  readonly expectedEpoch: number;
  readonly expectedRevision: number;
}

export type M3MangaProgressUpdateParamsKind = "manga";

export interface M3CacheBookPrefetchParams {
  readonly preparationRevision?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterRange: readonly number[];
  readonly priority?: number;
  readonly requestedAt?: number;
  readonly contentKind?: M3CacheBookPrefetchParamsContentKind;
  readonly operationId?: string;
  readonly sequence?: number;
  readonly progressEvents?: boolean;
}

export type M3CacheBookPrefetchParamsContentKind = "text" | "manga";

export interface M3CacheBookPrefetchData {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterRange: readonly number[];
  readonly chapterCount: number;
  readonly prefetchedCount: number;
  readonly queuedIndexes: readonly number[];
  readonly alreadyQueuedIndexes: readonly number[];
  readonly skippedCachedIndexes: readonly number[];
  readonly materializations: readonly M3CacheChapterMaterializationData[];
}

export interface M3CacheChapterMaterializationData {
  readonly chapterIndex: number;
  readonly token: string;
  readonly manga?: M3MangaChapterData;
}

export interface M3CacheBookStatusParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly includeGlobalStats?: boolean;
  readonly includeChapterStates?: boolean;
}

export interface M3CacheBookStatusData {
  readonly sourceVersion?: string;
  readonly catalogAt?: number;
  readonly catalogVersion?: string;
  readonly contextVersion?: string;
  readonly continuationVariables?: Readonly<Record<string, string>>;
  readonly sourceId: string;
  readonly bookId: string;
  readonly tocAvailable: boolean;
  readonly chapterStatesIncluded?: boolean;
  readonly chapterCount: number;
  readonly chapters: readonly M3CacheChapterStatusData[];
  readonly cachedCount: number;
  readonly queuedCount: number;
  readonly inProgressCount: number;
  readonly completedCount: number;
  readonly failedCount: number;
  readonly cancelledCount: number;
  readonly missingCount: number;
  readonly globalStats: M3CacheGlobalStatsData;
  readonly readableChapterCount?: number;
}

export interface M3CacheChapterStatusData {
  readonly level?: number;
  readonly displayTitle?: string;
  readonly contextTitle?: string;
  readonly isVip?: boolean;
  readonly isPay?: boolean;
  readonly chapterIndex: number;
  readonly title: string;
  readonly url: string;
  readonly state: M3CacheChapterState;
  readonly cachedBytes: number;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly lastError?: string;
  readonly navigable?: boolean;
  readonly proofState?: M3CacheChapterStatusDataProofState;
  readonly resumeOnly?: boolean;
  readonly mangaManifestVersion?: string;
}

export type M3CacheChapterState = "missing" | "queued" | "paused" | "inProgress" | "cached" | "completed" | "failed" | "cancelled";

export type M3CacheChapterStatusDataProofState = "verified" | "legacyUnknown" | "invalid";

export interface M3CacheGlobalStatsData {
  readonly entryCount: number;
  readonly totalContentBytes: number;
  readonly oldestCachedAt?: number;
  readonly newestCachedAt?: number;
  readonly queueEntryCount: number;
  readonly queuedCount: number;
  readonly inProgressCount: number;
  readonly completedCount: number;
  readonly failedCount: number;
  readonly cancelledCount: number;
}

export interface M3CacheDownloadTaskParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly now?: number | null;
  readonly operationId?: string;
  readonly sequence?: number;
}

export interface M3CacheDownloadTaskResult {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly status: M3CacheDownloadTaskResultStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
}

export type M3CacheDownloadTaskResultStatus = "pending" | "paused" | "inProgress" | "completed" | "failed" | "cancelled";

export interface M3CacheDownloadOperationQueryParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly operationId?: string;
  readonly expected?: M3DownloadOperationExpected;
  readonly action: M3CacheDownloadOperationQueryParamsAction;
  readonly chapterIndex?: number;
}

export type M3DownloadOperationExpected = M3DownloadOperationExpectedPrefetch | M3DownloadOperationExpectedPause | M3DownloadOperationExpectedResume | M3DownloadOperationExpectedCancel | M3DownloadOperationExpectedReport;

export interface M3DownloadOperationExpectedPrefetch {
  readonly action: "prefetch";
  readonly params: M3DownloadOperationExpectedPrefetchParams;
}

export type M3DownloadOperationExpectedPrefetchAction = "prefetch";

export interface M3DownloadOperationExpectedPrefetchParams {
  readonly preparationRevision?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterRange: readonly number[];
  readonly priority?: number;
  readonly requestedAt?: number;
  readonly contentKind?: M3DownloadOperationExpectedPrefetchParamsContentKind;
  readonly operationId: string;
  readonly sequence: number;
  readonly progressEvents?: boolean;
}

export type M3DownloadOperationExpectedPrefetchParamsContentKind = "text" | "manga";

export interface M3DownloadOperationExpectedPause {
  readonly action: "pause";
  readonly params: M3DownloadOperationExpectedPauseParams;
}

export type M3DownloadOperationExpectedPauseAction = "pause";

export interface M3DownloadOperationExpectedPauseParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly now?: number | null;
  readonly operationId: string;
  readonly sequence: number;
}

export interface M3DownloadOperationExpectedResume {
  readonly action: "resume";
  readonly params: M3DownloadOperationExpectedResumeParams;
}

export type M3DownloadOperationExpectedResumeAction = "resume";

export interface M3DownloadOperationExpectedResumeParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly now?: number | null;
  readonly operationId: string;
  readonly sequence: number;
}

export interface M3DownloadOperationExpectedCancel {
  readonly action: "cancel";
  readonly params: M3DownloadOperationExpectedCancelParams;
}

export type M3DownloadOperationExpectedCancelAction = "cancel";

export interface M3DownloadOperationExpectedCancelParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly now?: number | null;
  readonly operationId: string;
  readonly sequence: number;
}

export interface M3DownloadOperationExpectedReport {
  readonly action: "report";
  readonly params: M3DownloadOperationExpectedReportParams;
}

export type M3DownloadOperationExpectedReportAction = "report";

export interface M3DownloadOperationExpectedReportParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly token: string;
  readonly outcome: M3DownloadOperationExpectedReportParamsOutcome;
  readonly errorCode?: string;
  readonly reportedAt?: number;
  readonly manga?: M3MangaOfflineReceipt;
  readonly operationId: string;
  readonly sequence: number;
}

export type M3DownloadOperationExpectedReportParamsOutcome = "completed" | "failed";

export interface M3MangaOfflineReceipt {
  readonly chapter: M3MangaChapterIdentity;
  readonly manifestVersion: string;
  readonly resourceRefs: readonly string[];
}

export type M3CacheDownloadOperationQueryParamsAction = "prefetch" | "pause" | "resume" | "cancel" | "report";

export interface M3DownloadOperationQueryData {
  readonly head: M3ReadingOperationBinding | null;
  readonly receipt: M3DownloadOperationReceipt | null;
  readonly canResumeOriginal: boolean;
}

export interface M3DownloadOperationReceipt {
  readonly binding: M3ReadingOperationBinding;
  readonly phase: M3DownloadOperationReceiptPhase;
  readonly action: M3DownloadOperationReceiptAction;
  readonly data: M3DownloadOperationData | null;
}

export type M3DownloadOperationReceiptPhase = "pending" | "committed" | "settled";

export type M3DownloadOperationReceiptAction = "prefetch" | "pause" | "resume" | "cancel" | "report";

export type M3DownloadOperationData = M3CacheBookPrefetchData | M3CacheDownloadTaskResult | M3CacheChapterMaterializationReportData;

export interface M3CacheChapterMaterializationReportData {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly state: M3CacheChapterState;
  readonly retainedCachedBody: boolean;
}

export interface M3CacheDownloadOperationSettleParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly payloadFingerprint: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly action: M3CacheDownloadOperationSettleParamsAction;
  readonly chapterIndex?: number;
}

export type M3CacheDownloadOperationSettleParamsAction = "prefetch" | "pause" | "resume" | "cancel" | "report";

export interface M3CacheChapterMaterializationReportParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly token: string;
  readonly outcome: M3CacheChapterMaterializationReportParamsOutcome;
  readonly errorCode?: string;
  readonly reportedAt?: number;
  readonly manga?: M3MangaOfflineReceipt;
  readonly operationId?: string;
  readonly sequence?: number;
}

export type M3CacheChapterMaterializationReportParamsOutcome = "completed" | "failed";

export interface M3ReadingEntryPrepareParams {
  readonly localSourcePath?: string;
  readonly chapterIndex?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly neighborOffset: number;
}

export interface M3ReadingEntryPrepareData {
  readonly kind: string;
  readonly reason: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number | null;
  readonly imagePresentationChanged?: boolean;
  readonly pendingRestore?: M3LocalPositionPendingRestoreData | null;
}

export interface M3LocalPositionPendingRestoreData {
  readonly archiveIds: readonly string[];
  readonly progressEntries: number;
  readonly legacyProgressEntries: number;
  readonly historyEntries: number;
  readonly bookmarkEntries: number;
  readonly highlightEntries: number;
  readonly currentProgressUnverified: boolean;
}

export interface M3TtsQueueReportCallbackParams {
  readonly chapter: M3TtsChapterRef;
  readonly sliceIndex: number;
  readonly status: M3TtsSliceStatus;
  readonly callbackId: string;
  readonly failurePolicy?: M3TtsFailurePolicy;
  readonly failureLimit?: number;
}

export interface M3TtsChapterRef {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly chapterTitle?: string;
  readonly chapterUrl?: string;
}

export type M3TtsSliceStatus = "pending" | "speaking" | "done" | "skipped" | "failed";

export type M3TtsFailurePolicy = "skip" | "stop";

export interface M3TtsQueueReportCallbackData {
  readonly snapshot: M3TtsQueueSnapshot;
  readonly callbackDisposition: M3TtsCallbackDisposition;
  readonly failureAction?: M3TtsFailureAction | null;
}

export interface M3TtsQueueSnapshot {
  readonly state: M3TtsQueueState;
  readonly currentSliceIndex?: number | null;
  readonly totalSlices: number;
  readonly completedSlices: number;
  readonly chapter: M3TtsChapterRef;
  readonly sliceStatuses?: readonly M3TtsSliceStatus[];
  readonly failurePolicy?: M3TtsFailurePolicy;
  readonly consecutiveFailures?: number;
  readonly failureLimit?: number;
  readonly drainBehavior?: M3TtsQueueDrainBehavior;
  readonly restartPolicy?: M3TtsQueueRestartPolicy;
}

export type M3TtsQueueState = "idle" | "playing" | "paused" | "completed" | "stopped";

export type M3TtsQueueDrainBehavior = "stop-on-boundary" | "advance-to-next";

export type M3TtsQueueRestartPolicy = "reset-on-core-restart";

export type M3TtsCallbackDisposition = "applied" | "duplicate" | "stale";

export type M3TtsFailureAction = "skip" | "stop";

export interface M3TtsSliceParams {
  readonly chapter: M3TtsChapterRef;
  readonly content: string;
  readonly strategy?: M3TtsSlicingStrategy;
}

export type M3TtsSlicingStrategy = "paragraph" | "sentence" | "paragraph-then-sentence" | "line-break";

export interface M3TtsSliceData {
  readonly plan: M3TtsSlicePlan;
}

export interface M3TtsSlicePlan {
  readonly chapter: M3TtsChapterRef;
  readonly strategy?: M3TtsSlicingStrategy;
  readonly slices: readonly M3TtsSlice[];
  readonly sourceCharCount: number;
}

export interface M3TtsSlice {
  readonly index: number;
  readonly text: string;
  readonly charStart: number;
  readonly charEnd: number;
  readonly paragraphIndex: number;
}

export interface M3TtsQueueStatusParams {
  readonly chapter: M3TtsChapterRef;
}

export interface M3TtsQueueStatusData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3TtsChapterPlanParams {
  readonly chapter: M3TtsChapterRef;
  readonly drainBehavior?: M3TtsQueueDrainBehavior;
  readonly nextChapter?: M3TtsChapterRef;
}

export interface M3TtsChapterPlanData {
  readonly transition: M3TtsChapterTransition;
}

export interface M3TtsChapterTransition {
  readonly current: M3TtsChapterRef;
  readonly next?: M3TtsChapterRef | null;
  readonly drainBehavior?: M3TtsQueueDrainBehavior;
}

export interface M3TtsQueuePlayParams {
  readonly plan: M3TtsSlicePlan;
  readonly startSliceIndex?: number;
}

export interface M3TtsQueuePlayData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3TtsQueuePauseParams {
  readonly chapter: M3TtsChapterRef;
}

export interface M3TtsQueuePauseData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3TtsQueueResumeParams {
  readonly chapter: M3TtsChapterRef;
}

export interface M3TtsQueueResumeData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3TtsQueueStopParams {
  readonly chapter: M3TtsChapterRef;
}

export interface M3TtsQueueStopData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3TtsQueueNextParams {
  readonly chapter: M3TtsChapterRef;
}

export interface M3TtsQueueNextData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3TtsQueuePrevParams {
  readonly chapter: M3TtsChapterRef;
}

export interface M3TtsQueuePrevData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3TtsQueueSeekParams {
  readonly chapter: M3TtsChapterRef;
  readonly sliceIndex: number;
}

export interface M3TtsQueueSeekData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3TtsQueueSkipParams {
  readonly chapter: M3TtsChapterRef;
}

export interface M3TtsQueueSkipData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3TtsQueueSetRateParams {
  readonly chapter: M3TtsChapterRef;
  readonly rate: number;
}

export interface M3TtsQueueSetRateData {
  readonly snapshot: M3TtsQueueSnapshot;
  readonly rate: number;
}

export interface M3TtsQueueReportStatusParams {
  readonly chapter: M3TtsChapterRef;
  readonly sliceIndex: number;
  readonly status: M3TtsSliceStatus;
}

export interface M3TtsQueueReportStatusData {
  readonly snapshot: M3TtsQueueSnapshot;
}

export interface M3EmptyParams {
}

export interface M3TtsConfigGetData {
  readonly config?: M3TtsConfigData;
}

export interface M3TtsConfigData {
  readonly configId?: number;
  readonly engine?: string;
  readonly rate: number;
  readonly pitch: number;
  readonly followSys: boolean;
  readonly ratePercent?: number;
}

export interface M3TtsConfigPutParams {
  readonly engine?: string;
  readonly rate: number;
  readonly pitch: number;
  readonly followSys: boolean;
  readonly ratePercent?: number;
}

export interface M3TtsConfigPutData {
  readonly config: M3TtsConfigData;
}

export interface M3HttpTtsPutParams {
  readonly id: number;
  readonly name: string;
  readonly url: string;
  readonly contentType?: string;
  readonly concurrentRate?: string;
  readonly loginUrl?: string;
  readonly loginUi?: string;
  readonly header?: string;
  readonly jsLib?: string;
  readonly enabledCookieJar?: boolean;
  readonly loginCheckJs?: string;
  readonly lastUpdateTime?: number;
  readonly readerProfile?: string;
}

export interface M3HttpTtsPutData {
  readonly tts: M3HttpTtsData;
}

export interface M3HttpTtsData {
  readonly id: number;
  readonly name: string;
  readonly url: string;
  readonly contentType?: string;
  readonly concurrentRate?: string;
  readonly loginUrl?: string;
  readonly loginUi?: string;
  readonly header?: string;
  readonly jsLib?: string;
  readonly enabledCookieJar?: boolean;
  readonly loginCheckJs?: string;
  readonly lastUpdateTime: number;
  readonly readerProfile?: string;
}

export interface M3HttpTtsGetParams {
  readonly id: number;
}

export interface M3HttpTtsGetData {
  readonly tts?: M3HttpTtsData;
}

export interface M3HttpTtsListData {
  readonly items: readonly M3HttpTtsData[];
}

export interface M3HttpTtsDeleteParams {
  readonly id: number;
}

export interface M3HttpTtsDeleteData {
  readonly id: number;
  readonly deleted: boolean;
}

export interface M3HttpTtsBuildRequestParams {
  readonly id: number;
  readonly text: string;
  readonly ratePercent?: number;
}

export interface M3HttpTtsBuildRequestData {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly contentType?: string;
  readonly concurrentRate?: string;
  readonly playback?: M3HttpTtsPlayback;
}

export interface M3HttpTtsPlayback {
  readonly format: M3HttpTtsPlaybackFormat;
  readonly sampleRate: number | null;
  readonly channels: M3HttpTtsPlaybackChannels | null;
  readonly sampleFormat: "s16le";
  readonly credentialRef: string | null;
  readonly credentialHeader: string | null;
  readonly credentialPrefix: string;
  readonly rateApplied: boolean;
  readonly ratePercent: number;
}

export type M3HttpTtsPlaybackFormat = "mp3" | "wav" | "pcm";

export type M3HttpTtsPlaybackChannels = 1 | 2;

export type M3HttpTtsPlaybackSampleFormat = "s16le";

export interface M3MangaTransferInputCompleteParams {
  readonly operationId: number;
  readonly result: M3MangaTransferInputReceipt;
}

export interface M3MangaTransferInputReceipt {
  readonly assetId: number;
  readonly operationId: number;
  readonly bytes: number;
  readonly width?: number;
  readonly height?: number;
}

export interface M3MangaTransferOutputCompleteParams {
  readonly operationId: number;
  readonly result: M3MangaTransferOutputReceipt;
}

export interface M3MangaTransferOutputReceipt {
  readonly consumed: boolean;
  readonly assetId: number;
  readonly bytes: number;
  readonly preparedBytes?: number;
}

export interface M3MangaResourceTransferHostRequest {
  readonly type: "host.request";
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly operationId: number;
  readonly capability: "manga.resource.transfer";
  readonly params: M3MangaTransferStage;
  readonly deliveryId?: number;
}

export type M3MangaResourceTransferHostRequestType = "host.request";

export type M3MangaResourceTransferHostRequestCapability = "manga.resource.transfer";

export type M3MangaTransferStage = M3MangaTransferInput | M3MangaTransferOutput | M3MangaTransferInspectInput | M3CoverTransferInput | M3CoverTransferOutput;

export interface M3MangaTransferInput {
  readonly stage: "input";
  readonly inspectGraphics: boolean;
  readonly transferId: string;
  readonly resourceRef: string;
  readonly request: M3MangaTransferRequest;
  readonly maxBytes: M3MangaTransferInputMaxBytes;
}

export type M3MangaTransferInputStage = "input";

export type M3MangaTransferRequest = M3HostHttpRequest | M3MangaTransferDataUri;

export interface M3HostHttpRequest {
  readonly timeoutMs?: number;
  readonly url: string;
  readonly method?: string;
  readonly headers?: JsonObject;
  readonly body?: JsonValue;
  readonly charset?: string;
  readonly followRedirects?: boolean;
  readonly maxRedirects?: number;
  readonly retry?: M3HostHttpRetryPolicy;
  readonly usePlatformCookieJar?: boolean;
  readonly session?: M3HostHttpSession;
  readonly responseAsset?: boolean;
  readonly diagnostic?: M3HostHttpDiagnostic;
}

export interface M3HostHttpRetryPolicy {
  readonly maxAttempts: number;
  readonly backoffMillis?: number;
}

export interface M3HostHttpSession {
  readonly id: string;
}

export interface M3HostHttpDiagnostic {
  readonly traceId: string;
  readonly requestId: number;
  readonly sourceId: string;
  readonly stage: M3HostHttpDiagnosticStage;
}

export type M3HostHttpDiagnosticStage = "L2" | "L3" | "L4" | "L5";

export interface M3MangaTransferDataUri {
  readonly dataUri: string;
}

export type M3MangaTransferInputMaxBytes = 8388608 | 16777216;

export interface M3MangaTransferOutput {
  readonly stage: "output";
  readonly graphicsPlan: M3MangaGraphicsPlan | null;
  readonly transferId: string;
  readonly resourceRef: string;
  readonly assetId: number;
  readonly operationId: number;
  readonly bytes: number;
}

export type M3MangaTransferOutputStage = "output";

export interface M3MangaGraphicsPlan {
  readonly __readerMangaGraphicsPlan: boolean;
  readonly toJSON: M3Null;
  readonly width: number;
  readonly height: number;
  readonly format: "jpeg";
  readonly quality: 90;
  readonly pixelFormat: "rgb565";
  readonly strips: readonly M3MangaGraphicsPlanStripsItem[];
}

export type M3MangaGraphicsPlanFormat = "jpeg";

export type M3MangaGraphicsPlanQuality = 90;

export type M3MangaGraphicsPlanPixelFormat = "rgb565";

export interface M3MangaGraphicsPlanStripsItem {
  readonly sourceY: number;
  readonly targetY: number;
  readonly height: number;
}

export interface M3MangaTransferInspectInput {
  readonly stage: "inspectInput";
  readonly transferId: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly maxBytes: 16777216;
}

export type M3MangaTransferInspectInputStage = "inspectInput";

export type M3MangaTransferInspectInputMaxBytes = 16777216;

export interface M3CoverTransferInput {
  readonly stage: "coverInput";
  readonly transferId: string;
  readonly imageUrl: string;
  readonly request: M3MangaTransferRequest;
  readonly maxBytes: M3CoverTransferInputMaxBytes;
}

export type M3CoverTransferInputStage = "coverInput";

export type M3CoverTransferInputMaxBytes = 8388608 | 16777216;

export interface M3CoverTransferOutput {
  readonly stage: "coverOutput";
  readonly transferId: string;
  readonly assetId: number;
  readonly operationId: number;
  readonly bytes: number;
}

export type M3CoverTransferOutputStage = "coverOutput";

export interface M3ReadingEntryFirstFrameParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex?: number;
  readonly positionContext?: M3RemoteContentPositionContext;
  readonly windowScalarLimit: number;
}

export interface M3RemoteContentPositionContext {
  readonly bodyVersion: string;
  readonly processingVersion: string;
  readonly anchors: readonly M3RemoteContentPositionAnchor[];
}

export interface M3RemoteContentPositionAnchor {
  readonly id: string;
  readonly offset: number;
}

export type M3ReadingEntryFirstFrameData = M3ReadingEntryFirstFrameReady | M3ReadingEntryFirstFrameUnavailable;

export interface M3ReadingEntryFirstFrameReady {
  readonly kind: "ready";
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly content: string;
  readonly blocks: readonly M3ReadingDocumentBlockData[];
  readonly positionScope: M3RemoteContentPositionScope;
  readonly progress: M3ReadingProgressData | null;
  readonly pendingRestore: M3LocalPositionPendingRestoreData | null;
  readonly baseUrl: string | null;
  readonly contentFormatVersion: number;
  readonly contentRefreshRequired: boolean;
  readonly sourceCorrectionRequired: boolean;
  readonly imagePresentationVersion?: string;
  readonly progressRevision: string;
  readonly navigation: M3ReadingNavigation;
  readonly documentWindow: M3ReadingEntryWindow;
}

export type M3ReadingEntryFirstFrameReadyKind = "ready";

export type M3ReadingDocumentBlockData = M3ReadingDocumentBlockDataText | M3ReadingDocumentBlockDataImage;

export interface M3ReadingDocumentBlockDataText {
  readonly kind: "text";
  readonly text: string;
  readonly startScalar: number;
  readonly endScalar: number;
}

export type M3ReadingDocumentBlockDataTextKind = "text";

export interface M3ReadingDocumentBlockDataImage {
  readonly kind: "image";
  readonly source: string;
  readonly imageWidthBasisPoints?: number;
  readonly imageIntrinsicWidth?: number;
  readonly imageIntrinsicHeight?: number;
  readonly startScalar: number;
  readonly endScalar: number;
}

export type M3ReadingDocumentBlockDataImageKind = "image";

export interface M3RemoteContentPositionScope {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly bodyVersion: string;
  readonly processingVersion: string;
}

export interface M3ReadingProgressData {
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

export interface M3ReadingNavigation {
  readonly revision: string;
  readonly chapterCount: number;
  readonly readableChapterCount: number;
  readonly current: M3ReadingCatalogChapter;
  readonly before: readonly M3ReadingCatalogChapter[];
  readonly after: readonly M3ReadingCatalogChapter[];
}

export interface M3ReadingCatalogChapter {
  readonly index: number;
  readonly position: number;
  readonly readablePosition: number | null;
  readonly title: string;
  readonly navigable: boolean;
  readonly level?: number;
}

export interface M3ReadingEntryWindow {
  readonly startScalar: number;
  readonly endScalar: number;
  readonly totalScalars: number;
  readonly requestedScalar: number;
}

export interface M3ReadingEntryFirstFrameUnavailable {
  readonly kind: "unavailable";
  readonly sourceId: string;
  readonly bookId: string;
  readonly reason: string;
}

export type M3ReadingEntryFirstFrameUnavailableKind = "unavailable";

/** M3 typed RPC method table (60 methods). */
export interface ReaderM3RpcDescriptor {
  readonly method: string;
  readonly hasParams: boolean;
}

export interface ReaderM3RpcMethodMap {
  readonly "cache.book.prefetch": { readonly params: M3CacheBookPrefetchParams; readonly result: M3CacheBookPrefetchData };
  readonly "cache.book.status": { readonly params: M3CacheBookStatusParams; readonly result: M3CacheBookStatusData };
  readonly "cache.chapter.materialization.report": { readonly params: M3CacheChapterMaterializationReportParams; readonly result: M3CacheChapterMaterializationReportData };
  readonly "cache.download.cancel": { readonly params: M3CacheDownloadTaskParams; readonly result: M3CacheDownloadTaskResult };
  readonly "cache.download.operation.query": { readonly params: M3CacheDownloadOperationQueryParams; readonly result: M3DownloadOperationQueryData };
  readonly "cache.download.operation.settle": { readonly params: M3CacheDownloadOperationSettleParams; readonly result: M3DownloadOperationReceipt };
  readonly "cache.download.pause": { readonly params: M3CacheDownloadTaskParams; readonly result: M3CacheDownloadTaskResult };
  readonly "cache.download.resume": { readonly params: M3CacheDownloadTaskParams; readonly result: M3CacheDownloadTaskResult };
  readonly "cover.decode.transfer": { readonly params: M3CoverDecodeTransferParams; readonly result: M3CoverDecodeTransferData };
  readonly "host.complete.MangaTransferInput": { readonly params: M3MangaTransferInputCompleteParams; readonly result: M3EmptyParams };
  readonly "host.complete.MangaTransferOutput": { readonly params: M3MangaTransferOutputCompleteParams; readonly result: M3EmptyParams };
  readonly "http-tts.build-request": { readonly params: M3HttpTtsBuildRequestParams; readonly result: M3HttpTtsBuildRequestData };
  readonly "http-tts.delete": { readonly params: M3HttpTtsDeleteParams; readonly result: M3HttpTtsDeleteData };
  readonly "http-tts.get": { readonly params: M3HttpTtsGetParams; readonly result: M3HttpTtsGetData };
  readonly "http-tts.list": { readonly params: M3EmptyParams; readonly result: M3HttpTtsListData };
  readonly "http-tts.put": { readonly params: M3HttpTtsPutParams; readonly result: M3HttpTtsPutData };
  readonly "manga.cache.classify": { readonly params: M3MangaCacheVersionParams; readonly result: M3MangaCacheClassifyResult };
  readonly "manga.cache.classifyBatch": { readonly params: M3MangaCacheClassifyBatchParams; readonly result: M3MangaCacheClassifyBatchResult };
  readonly "manga.cache.evict": { readonly params: M3MangaCacheEvictParams; readonly result: M3MangaCacheEvictResult };
  readonly "manga.cache.eviction.claim": { readonly params: M3MangaCacheEvictionClaimParams; readonly result: M3MangaCacheEvictionClaimResult };
  readonly "manga.cache.eviction.complete": { readonly params: M3MangaCacheEvictionCompleteParams; readonly result: M3MangaCacheEvictionCompleteResult };
  readonly "manga.cache.eviction.pending": { readonly params: M3MangaCacheEvictionPendingParams; readonly result: M3MangaCacheEvictionPendingResult };
  readonly "manga.cache.materialization.abort": { readonly params: M3MangaCacheMaterializationAbortParams; readonly result: M3MangaCacheMaterializationAbortResult };
  readonly "manga.cache.materialization.complete": { readonly params: M3MangaCacheMaterializationCompleteParams; readonly result: M3MangaCacheMaterializationCompleteResult };
  readonly "manga.cache.materialization.prepare": { readonly params: M3MangaCacheMaterializationPrepareParams; readonly result: M3MangaCacheMaterializationPrepareResult };
  readonly "manga.cache.recordRead": { readonly params: M3MangaCacheRecordReadParams; readonly result: M3MangaCacheRecordReadResult };
  readonly "manga.chapter.get": { readonly params: M3MangaChapterGetParams; readonly result: M3MangaChapterData };
  readonly "manga.entry.get": { readonly params: M3MangaEntryGetParams; readonly result: M3MangaEntryData };
  readonly "manga.pages.window": { readonly params: M3MangaPagesWindowParams; readonly result: M3MangaChapterWindow };
  readonly "manga.resource.inspect": { readonly params: M3MangaResourceInspectParams; readonly result: M3MangaResourceInspectData };
  readonly "manga.resource.prepare": { readonly params: M3MangaResourcePrepareParams; readonly result: M3MangaResourcePrepareData };
  readonly "manga.retention.get": { readonly params: M3MangaRetentionGetParams; readonly result: M3MangaRetentionSetResult };
  readonly "manga.retention.list": { readonly params: M3MangaRetentionListParams; readonly result: M3MangaRetentionListResult };
  readonly "manga.retention.set": { readonly params: M3MangaRetentionSetParams; readonly result: M3MangaRetentionSetResult };
  readonly "manga.session.protect": { readonly params: M3MangaSessionProtectParams; readonly result: M3MangaSessionProtectResult };
  readonly "manga.session.release": { readonly params: M3MangaSessionReleaseParams; readonly result: M3MangaSessionReleaseResult };
  readonly "manga.session.replace": { readonly params: M3MangaSessionReplaceParams; readonly result: M3MangaSessionReplaceResult };
  readonly "manga.session.runtime": { readonly params: M3MangaSessionRuntimeParams; readonly result: M3MangaSessionRuntimeResult };
  readonly "manga.sourceSwitch.commit": { readonly params: M3MangaSourceSwitchParams; readonly result: M3MangaSourceSwitchData };
  readonly "manga.sourceSwitch.commit.v2": { readonly params: M3MangaSourceSwitchOperationParams; readonly result: M3MangaSourceSwitchOperationReceipt };
  readonly "manga.sourceSwitch.operation.query.v1": { readonly params: M3MangaSourceSwitchOperationQueryParams; readonly result: M3MangaSourceSwitchOperationQueryData };
  readonly "reading.entry.prepare": { readonly params: M3ReadingEntryPrepareParams; readonly result: M3ReadingEntryPrepareData };
  readonly "reading.progress.get.manga": { readonly params: M3MangaProgressGetParams; readonly result: M3MangaProgressState };
  readonly "reading.progress.update.manga": { readonly params: M3MangaProgressUpdateParams; readonly result: M3MangaProgressState };
  readonly "tts.chapter.plan": { readonly params: M3TtsChapterPlanParams; readonly result: M3TtsChapterPlanData };
  readonly "tts.config.get": { readonly params: M3EmptyParams; readonly result: M3TtsConfigGetData };
  readonly "tts.config.put": { readonly params: M3TtsConfigPutParams; readonly result: M3TtsConfigPutData };
  readonly "tts.queue.next": { readonly params: M3TtsQueueNextParams; readonly result: M3TtsQueueNextData };
  readonly "tts.queue.pause": { readonly params: M3TtsQueuePauseParams; readonly result: M3TtsQueuePauseData };
  readonly "tts.queue.play": { readonly params: M3TtsQueuePlayParams; readonly result: M3TtsQueuePlayData };
  readonly "tts.queue.prev": { readonly params: M3TtsQueuePrevParams; readonly result: M3TtsQueuePrevData };
  readonly "tts.queue.report-callback": { readonly params: M3TtsQueueReportCallbackParams; readonly result: M3TtsQueueReportCallbackData };
  readonly "tts.queue.report-status": { readonly params: M3TtsQueueReportStatusParams; readonly result: M3TtsQueueReportStatusData };
  readonly "tts.queue.resume": { readonly params: M3TtsQueueResumeParams; readonly result: M3TtsQueueResumeData };
  readonly "tts.queue.seek": { readonly params: M3TtsQueueSeekParams; readonly result: M3TtsQueueSeekData };
  readonly "tts.queue.set-rate": { readonly params: M3TtsQueueSetRateParams; readonly result: M3TtsQueueSetRateData };
  readonly "tts.queue.skip": { readonly params: M3TtsQueueSkipParams; readonly result: M3TtsQueueSkipData };
  readonly "tts.queue.status": { readonly params: M3TtsQueueStatusParams; readonly result: M3TtsQueueStatusData };
  readonly "tts.queue.stop": { readonly params: M3TtsQueueStopParams; readonly result: M3TtsQueueStopData };
  readonly "tts.slice": { readonly params: M3TtsSliceParams; readonly result: M3TtsSliceData };
}

export type ReaderM3MethodName = keyof ReaderM3RpcMethodMap;

export const READER_M3_RPC_DESCRIPTORS: Readonly<Record<ReaderM3MethodName, ReaderM3RpcDescriptor>> = {
  "cache.book.prefetch": { method: "cache.book.prefetch", hasParams: true },
  "cache.book.status": { method: "cache.book.status", hasParams: true },
  "cache.chapter.materialization.report": { method: "cache.chapter.materialization.report", hasParams: true },
  "cache.download.cancel": { method: "cache.download.cancel", hasParams: true },
  "cache.download.operation.query": { method: "cache.download.operation.query", hasParams: true },
  "cache.download.operation.settle": { method: "cache.download.operation.settle", hasParams: true },
  "cache.download.pause": { method: "cache.download.pause", hasParams: true },
  "cache.download.resume": { method: "cache.download.resume", hasParams: true },
  "cover.decode.transfer": { method: "cover.decode.transfer", hasParams: true },
  "host.complete.MangaTransferInput": { method: "host.complete.MangaTransferInput", hasParams: true },
  "host.complete.MangaTransferOutput": { method: "host.complete.MangaTransferOutput", hasParams: true },
  "http-tts.build-request": { method: "http-tts.build-request", hasParams: true },
  "http-tts.delete": { method: "http-tts.delete", hasParams: true },
  "http-tts.get": { method: "http-tts.get", hasParams: true },
  "http-tts.list": { method: "http-tts.list", hasParams: true },
  "http-tts.put": { method: "http-tts.put", hasParams: true },
  "manga.cache.classify": { method: "manga.cache.classify", hasParams: true },
  "manga.cache.classifyBatch": { method: "manga.cache.classifyBatch", hasParams: true },
  "manga.cache.evict": { method: "manga.cache.evict", hasParams: true },
  "manga.cache.eviction.claim": { method: "manga.cache.eviction.claim", hasParams: true },
  "manga.cache.eviction.complete": { method: "manga.cache.eviction.complete", hasParams: true },
  "manga.cache.eviction.pending": { method: "manga.cache.eviction.pending", hasParams: true },
  "manga.cache.materialization.abort": { method: "manga.cache.materialization.abort", hasParams: true },
  "manga.cache.materialization.complete": { method: "manga.cache.materialization.complete", hasParams: true },
  "manga.cache.materialization.prepare": { method: "manga.cache.materialization.prepare", hasParams: true },
  "manga.cache.recordRead": { method: "manga.cache.recordRead", hasParams: true },
  "manga.chapter.get": { method: "manga.chapter.get", hasParams: true },
  "manga.entry.get": { method: "manga.entry.get", hasParams: true },
  "manga.pages.window": { method: "manga.pages.window", hasParams: true },
  "manga.resource.inspect": { method: "manga.resource.inspect", hasParams: true },
  "manga.resource.prepare": { method: "manga.resource.prepare", hasParams: true },
  "manga.retention.get": { method: "manga.retention.get", hasParams: true },
  "manga.retention.list": { method: "manga.retention.list", hasParams: true },
  "manga.retention.set": { method: "manga.retention.set", hasParams: true },
  "manga.session.protect": { method: "manga.session.protect", hasParams: true },
  "manga.session.release": { method: "manga.session.release", hasParams: true },
  "manga.session.replace": { method: "manga.session.replace", hasParams: true },
  "manga.session.runtime": { method: "manga.session.runtime", hasParams: true },
  "manga.sourceSwitch.commit": { method: "manga.sourceSwitch.commit", hasParams: true },
  "manga.sourceSwitch.commit.v2": { method: "manga.sourceSwitch.commit.v2", hasParams: true },
  "manga.sourceSwitch.operation.query.v1": { method: "manga.sourceSwitch.operation.query.v1", hasParams: true },
  "reading.entry.prepare": { method: "reading.entry.prepare", hasParams: true },
  "reading.progress.get.manga": { method: "reading.progress.get.manga", hasParams: true },
  "reading.progress.update.manga": { method: "reading.progress.update.manga", hasParams: true },
  "tts.chapter.plan": { method: "tts.chapter.plan", hasParams: true },
  "tts.config.get": { method: "tts.config.get", hasParams: true },
  "tts.config.put": { method: "tts.config.put", hasParams: true },
  "tts.queue.next": { method: "tts.queue.next", hasParams: true },
  "tts.queue.pause": { method: "tts.queue.pause", hasParams: true },
  "tts.queue.play": { method: "tts.queue.play", hasParams: true },
  "tts.queue.prev": { method: "tts.queue.prev", hasParams: true },
  "tts.queue.report-callback": { method: "tts.queue.report-callback", hasParams: true },
  "tts.queue.report-status": { method: "tts.queue.report-status", hasParams: true },
  "tts.queue.resume": { method: "tts.queue.resume", hasParams: true },
  "tts.queue.seek": { method: "tts.queue.seek", hasParams: true },
  "tts.queue.set-rate": { method: "tts.queue.set-rate", hasParams: true },
  "tts.queue.skip": { method: "tts.queue.skip", hasParams: true },
  "tts.queue.status": { method: "tts.queue.status", hasParams: true },
  "tts.queue.stop": { method: "tts.queue.stop", hasParams: true },
  "tts.slice": { method: "tts.slice", hasParams: true },
};
