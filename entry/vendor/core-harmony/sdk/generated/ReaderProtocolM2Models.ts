// GENERATED FILE — DO NOT EDIT.
// Generator: scripts/generate-protocol-bindings.mjs
// Inputs and SHA-256 fingerprints:
//   protocol/reader-command.schema.json  e65c1a9bd6613979d427178b7a81c2a0c71abe2c3dcec6fd30196abe918fbc35
//   protocol/reader-event.schema.json  b777743e431970658075d3c9ab0ffffb68b2a7ea086757cba41c05465f12a7a6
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

export interface M2HttpExecuteSmokeParams {
  readonly capability: "http.execute";
  readonly params: M2HostHttpRequest;
}

export type M2HttpExecuteSmokeParamsCapability = "http.execute";

export interface M2HostHttpRequest {
  readonly timeoutMs?: number;
  readonly url: string;
  readonly method?: string;
  readonly headers?: JsonObject;
  readonly body?: JsonValue;
  readonly charset?: string;
  readonly followRedirects?: boolean;
  readonly maxRedirects?: number;
  readonly retry?: M2HostHttpRetryPolicy;
  readonly usePlatformCookieJar?: boolean;
  readonly session?: M2HostHttpSession;
  readonly responseAsset?: boolean;
  readonly diagnostic?: M2HostHttpDiagnostic;
}

export interface M2HostHttpRetryPolicy {
  readonly maxAttempts: number;
  readonly backoffMillis?: number;
}

export interface M2HostHttpSession {
  readonly id: string;
}

export interface M2HostHttpDiagnostic {
  readonly traceId: string;
  readonly requestId: number;
  readonly sourceId: string;
  readonly stage: M2HostHttpDiagnosticStage;
}

export type M2HostHttpDiagnosticStage = "L2" | "L3" | "L4" | "L5";

export interface M2HostHttpResponse {
  readonly body?: string;
  readonly status?: number;
  readonly headers?: JsonObject | null;
  readonly finalUrl?: string;
  readonly charsetHint?: string;
  readonly bodyBase64?: string;
  readonly bodyAsset?: M2HostHttpResponseBodyAsset;
  readonly session?: M2HostHttpSession;
  readonly redirects?: readonly M2HostHttpRedirect[];
  readonly cookies?: readonly M2HostHttpCookie[];
}

export interface M2HostHttpResponseBodyAsset {
  readonly assetId: number;
  readonly operationId: number;
  readonly bytes: number;
  readonly contentType?: string;
}

export interface M2HostHttpRedirect {
  readonly status: number;
  readonly fromUrl: string;
  readonly toUrl: string;
  readonly headers?: JsonObject;
}

export interface M2HostHttpCookie {
  readonly name: string;
  readonly value?: string;
  readonly domain?: string;
  readonly path?: string;
  readonly expiresAt?: string;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: string;
}

export interface M2HttpExecuteCompleteParams {
  readonly operationId: number;
  readonly result: M2HostHttpResponse;
}

export interface M2EmptyParams {
}

export interface M2CookieGetSmokeParams {
  readonly capability: "cookie.get";
  readonly params: M2HostCookieGetRequest;
}

export type M2CookieGetSmokeParamsCapability = "cookie.get";

export interface M2HostCookieGetRequest {
  readonly url?: string;
  readonly domain?: string;
  readonly name?: string;
  readonly sessionId?: string;
}

export interface M2HostCookieGetResponse {
  readonly cookies: readonly M2HostCookieRecord[];
}

export interface M2HostCookieRecord {
  readonly name: string;
  readonly value?: string;
  readonly domain?: string;
  readonly path?: string;
  readonly expiresAt?: string;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: string;
}

export interface M2CookieGetCompleteParams {
  readonly operationId: number;
  readonly result: M2HostCookieGetResponse;
}

export interface M2CookieSetSmokeParams {
  readonly capability: "cookie.set";
  readonly params: M2HostCookieSetRequest;
}

export type M2CookieSetSmokeParamsCapability = "cookie.set";

export interface M2HostCookieSetRequest {
  readonly cookie: M2HostCookieRecord;
  readonly url?: string;
  readonly sessionId?: string;
}

export interface M2HostCookieSetResponse {
  readonly stored: boolean;
}

export interface M2CookieSetCompleteParams {
  readonly operationId: number;
  readonly result: M2HostCookieSetResponse;
}

export interface M2WebViewEvaluateJavaScriptSmokeParams {
  readonly capability: "webview.evaluateJavaScript";
  readonly params: M2HostWebViewEvaluateJavaScriptRequest;
}

export type M2WebViewEvaluateJavaScriptSmokeParamsCapability = "webview.evaluateJavaScript";

export interface M2HostWebViewEvaluateJavaScriptRequest {
  readonly resourceUrlMatcherJavaScript?: string;
  readonly document: M2HostWebViewDocument;
  readonly javaScript: string;
  readonly headers?: JsonObject;
  readonly settleDelayMillis?: number;
  readonly timeoutMillis?: number;
  readonly profileId?: string;
}

export type M2HostWebViewDocument = M2HostWebViewDocumentHtml | M2HostWebViewDocumentUrl;

export interface M2HostWebViewDocumentHtml {
  readonly kind: "html";
  readonly body: string;
  readonly baseUrl?: string;
}

export type M2HostWebViewDocumentHtmlKind = "html";

export interface M2HostWebViewDocumentUrl {
  readonly kind: "url";
  readonly url: string;
}

export type M2HostWebViewDocumentUrlKind = "url";

export interface M2HostWebViewEvaluateJavaScriptResponse {
  readonly resourceUrl?: string;
  readonly value: JsonValue;
  readonly finalUrl?: string;
  readonly title?: string;
}

export interface M2WebViewEvaluateJavaScriptCompleteParams {
  readonly operationId: number;
  readonly result: M2HostWebViewEvaluateJavaScriptResponse;
}

export interface M2MediaDownloadSmokeParams {
  readonly capability: "media.download";
  readonly params: M2HostMediaDownloadRequest;
}

export type M2MediaDownloadSmokeParamsCapability = "media.download";

export interface M2HostMediaDownloadRequest {
  readonly url: string;
  readonly method?: M2HostMediaDownloadRequestMethod;
  readonly headers?: Readonly<Record<string, string>>;
  readonly rangeStart?: number;
  readonly rangeEnd?: number;
  readonly ifNoneMatch?: string;
  readonly ifModifiedSince?: string;
  readonly cacheKey?: string;
  readonly savePath?: string;
  readonly maxBytes?: number;
  readonly sessionId?: string;
  readonly timeoutMillis?: number;
}

export type M2HostMediaDownloadRequestMethod = "GET" | "HEAD";

export interface M2HostMediaDownloadResponse {
  readonly resourceId: string;
  readonly tempPath?: string;
  readonly statusCode: number;
  readonly contentType?: string;
  readonly contentLength?: number;
  readonly etag?: string;
  readonly byteLength: number;
  readonly sha256?: string;
  readonly fromCache?: boolean;
  readonly finalUrl?: string;
}

export interface M2MediaDownloadCompleteParams {
  readonly operationId: number;
  readonly result: M2HostMediaDownloadResponse;
}

export interface M2HostErrorParams {
  readonly operationId: number;
  readonly error: ReaderCoreError;
  readonly diagnostics?: M2HostErrorDiagnostics;
}

export interface M2HostErrorDiagnostics {
  readonly code: M2HostErrorCode;
  readonly phase: M2HostErrorPhase;
  readonly message?: string;
  readonly details?: JsonObject;
}

export type M2HostErrorCode = "CAPABILITY_UNAVAILABLE" | "PERMISSION_DENIED" | "TIMEOUT" | "NETWORK_ERROR" | "TLS_ERROR" | "HTTP_ERROR" | "INVALID_RESPONSE" | "CANCELLED" | "CHALLENGE_REQUIRED" | "INTERNAL";

export type M2HostErrorPhase = "request" | "transport" | "response" | "decode" | "storage" | "runtime";

export interface M2RuntimeCancelParams {
  readonly requestId: number;
}

export interface M2RuntimeCancelData {
  readonly cancelled: boolean;
}

export interface M2RuntimeSetHostCapabilitiesParams {
  readonly extensions?: readonly string[];
  readonly capabilities: readonly ReaderHostCapability[];
  readonly lanes?: readonly M2HostLane[];
  readonly platform?: string;
  readonly platformVersion?: string;
}

export type M2HostLane = "anti_bot" | "login_cookie" | "webview_render" | "media_download";

export interface M2RuntimeSetHostCapabilitiesData {
  readonly applied: boolean;
  readonly capabilities: number;
  readonly lanes: number;
}

export interface M2SourceImportParams {
  readonly sourceId?: string;
  readonly name?: string;
  readonly baseUrl?: string;
  readonly rules?: JsonObject | null;
  readonly bookSource?: JsonObject | null;
  readonly useSourceReplacement?: boolean;
  readonly expectedVersion?: string;
}

export interface M2SourceImportData {
  readonly sourceId: string;
  readonly name: string;
  readonly imported: boolean;
}

export interface M2BookTocParams {
  readonly preparationRevision?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly tocResponse?: string;
  readonly tocRequest?: M2HostHttpRequest | null;
  readonly source?: JsonObject | null;
  readonly tocUrl?: string | null;
  readonly variables?: Readonly<Record<string, string>>;
}

export interface M2BookTocData {
  readonly sourceVersion?: string;
  readonly catalogAt?: number;
  readonly catalogVersion?: string;
  readonly contextVersion?: string;
  readonly continuationVariables?: Readonly<Record<string, string>>;
  readonly catalogInstalled?: boolean;
  readonly sourceId: string;
  readonly bookId: string;
  readonly toc: readonly M2BookTocEntryData[];
  readonly http?: M2RemoteHttpDiagnosticsData;
  readonly readableChapterIndexes?: readonly number[];
  readonly directoryProofState?: M2BookTocDataDirectoryProofState;
  readonly catalogDeferredReason?: "sourceSwitchPending";
}

export interface M2BookTocEntryData {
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

export interface M2RemoteHttpDiagnosticsData {
  readonly responseBytes?: number;
  readonly firstResponseBytes?: number;
  readonly responseDigest?: string;
  readonly firstResponseDigest?: string;
  readonly finalUrlDigest?: string;
  readonly status?: number;
  readonly headers?: JsonObject;
  readonly finalUrl?: string;
  readonly charsetHint?: string;
  readonly session?: M2HostHttpSession;
  readonly redirects?: readonly M2HostHttpRedirect[];
  readonly cookies?: readonly M2HostHttpCookie[];
}

export type M2BookTocDataDirectoryProofState = "verified" | "legacyUnknown" | "invalid";

export type M2BookTocDataCatalogDeferredReason = "sourceSwitchPending";

export interface M2CacheBookPrefetchParams {
  readonly preparationRevision?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterRange: readonly number[];
  readonly priority?: number;
  readonly requestedAt?: number;
  readonly contentKind?: M2CacheBookPrefetchParamsContentKind;
  readonly operationId?: string;
  readonly sequence?: number;
  readonly progressEvents?: boolean;
}

export type M2CacheBookPrefetchParamsContentKind = "text" | "manga";

export interface M2CacheBookPrefetchData {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterRange: readonly number[];
  readonly chapterCount: number;
  readonly prefetchedCount: number;
  readonly queuedIndexes: readonly number[];
  readonly alreadyQueuedIndexes: readonly number[];
  readonly skippedCachedIndexes: readonly number[];
  readonly materializations: readonly M2CacheChapterMaterializationData[];
}

export interface M2CacheChapterMaterializationData {
  readonly chapterIndex: number;
  readonly token: string;
  readonly manga?: M2MangaChapterData;
}

export interface M2MangaChapterData {
  readonly manifest: M2MangaManifest;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly cached: boolean;
  readonly resources: readonly M2MangaResourceData[];
  readonly progressMapping?: M2MangaProgressMapping;
  readonly anchorMapping?: M2MangaAnchorMapping;
}

export interface M2MangaManifest {
  readonly chapter: M2MangaChapterIdentity;
  readonly sourceRuleVersion: string;
  readonly manifestVersion: string;
  readonly decodeRevision: string;
  readonly pages: readonly M2MangaManifestPage[];
  readonly displayHints?: M2MangaDisplayHints;
}

export interface M2MangaChapterIdentity {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterId: string;
}

export interface M2MangaManifestPage {
  readonly pageId: string;
  readonly ordinal: number;
  readonly resourceRef: string;
  readonly identity?: M2MangaPageIdentity;
}

export interface M2MangaPageIdentity {
  readonly kind: M2MangaPageIdentityKind;
  readonly value: string;
}

export type M2MangaPageIdentityKind = "sourceId" | "request";

export interface M2MangaDisplayHints {
  readonly sourceImageStyle: string;
  readonly fit?: M2MangaDisplayHintsFit;
}

export type M2MangaDisplayHintsFit = "width" | "contain";

export interface M2MangaResourceData {
  readonly resourceRef: string;
  readonly request: M2MangaResourceDataRequest;
}

export interface M2MangaResourceDataRequest {
  readonly url: string;
  readonly requestRule?: string;
  readonly referrer?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly sourcePageId?: string;
}

export interface M2MangaProgressMapping {
  readonly status: M2MangaProgressMappingStatus;
  readonly reason: string;
  readonly fromManifestVersion: string;
  readonly fromPageId: string;
  readonly progressRevision: number;
  readonly targetPageId?: string;
  readonly targetOrdinal?: number;
}

export type M2MangaProgressMappingStatus = "exact" | "approximate" | "unresolved";

export interface M2MangaAnchorMapping {
  readonly status: M2MangaAnchorMappingStatus;
  readonly reason: string;
  readonly fromManifestVersion: string;
  readonly fromPageId: string;
  readonly targetPageId?: string;
  readonly targetOrdinal?: number;
}

export type M2MangaAnchorMappingStatus = "exact" | "approximate" | "unresolved";

export interface M2CacheDownloadOperationQueryParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly operationId?: string;
  readonly expected?: M2DownloadOperationExpected;
  readonly action: M2CacheDownloadOperationQueryParamsAction;
  readonly chapterIndex?: number;
}

export type M2DownloadOperationExpected = M2DownloadOperationExpectedPrefetch | M2DownloadOperationExpectedPause | M2DownloadOperationExpectedResume | M2DownloadOperationExpectedCancel | M2DownloadOperationExpectedReport;

export interface M2DownloadOperationExpectedPrefetch {
  readonly action: "prefetch";
  readonly params: M2DownloadOperationExpectedPrefetchParams;
}

export type M2DownloadOperationExpectedPrefetchAction = "prefetch";

export interface M2DownloadOperationExpectedPrefetchParams {
  readonly preparationRevision?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterRange: readonly number[];
  readonly priority?: number;
  readonly requestedAt?: number;
  readonly contentKind?: M2DownloadOperationExpectedPrefetchParamsContentKind;
  readonly operationId: string;
  readonly sequence: number;
  readonly progressEvents?: boolean;
}

export type M2DownloadOperationExpectedPrefetchParamsContentKind = "text" | "manga";

export interface M2DownloadOperationExpectedPause {
  readonly action: "pause";
  readonly params: M2DownloadOperationExpectedPauseParams;
}

export type M2DownloadOperationExpectedPauseAction = "pause";

export interface M2DownloadOperationExpectedPauseParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly now?: number | null;
  readonly operationId: string;
  readonly sequence: number;
}

export interface M2DownloadOperationExpectedResume {
  readonly action: "resume";
  readonly params: M2DownloadOperationExpectedResumeParams;
}

export type M2DownloadOperationExpectedResumeAction = "resume";

export interface M2DownloadOperationExpectedResumeParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly now?: number | null;
  readonly operationId: string;
  readonly sequence: number;
}

export interface M2DownloadOperationExpectedCancel {
  readonly action: "cancel";
  readonly params: M2DownloadOperationExpectedCancelParams;
}

export type M2DownloadOperationExpectedCancelAction = "cancel";

export interface M2DownloadOperationExpectedCancelParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly now?: number | null;
  readonly operationId: string;
  readonly sequence: number;
}

export interface M2DownloadOperationExpectedReport {
  readonly action: "report";
  readonly params: M2DownloadOperationExpectedReportParams;
}

export type M2DownloadOperationExpectedReportAction = "report";

export interface M2DownloadOperationExpectedReportParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly token: string;
  readonly outcome: M2DownloadOperationExpectedReportParamsOutcome;
  readonly errorCode?: string;
  readonly reportedAt?: number;
  readonly manga?: M2MangaOfflineReceipt;
  readonly operationId: string;
  readonly sequence: number;
}

export type M2DownloadOperationExpectedReportParamsOutcome = "completed" | "failed";

export interface M2MangaOfflineReceipt {
  readonly chapter: M2MangaChapterIdentity;
  readonly manifestVersion: string;
  readonly resourceRefs: readonly string[];
}

export type M2CacheDownloadOperationQueryParamsAction = "prefetch" | "pause" | "resume" | "cancel" | "report";

export interface M2DownloadOperationQueryData {
  readonly head: M2ReadingOperationBinding | null;
  readonly receipt: M2DownloadOperationReceipt | null;
  readonly canResumeOriginal: boolean;
}

export interface M2ReadingOperationBinding {
  readonly operationId: string;
  readonly sequence: number;
  readonly payloadFingerprint: string;
}

export interface M2DownloadOperationReceipt {
  readonly binding: M2ReadingOperationBinding;
  readonly phase: M2DownloadOperationReceiptPhase;
  readonly action: M2DownloadOperationReceiptAction;
  readonly data: M2DownloadOperationData | null;
}

export type M2DownloadOperationReceiptPhase = "pending" | "committed" | "settled";

export type M2DownloadOperationReceiptAction = "prefetch" | "pause" | "resume" | "cancel" | "report";

export type M2DownloadOperationData = M2CacheBookPrefetchData | M2CacheDownloadTaskResult | M2CacheChapterMaterializationReportData;

export interface M2CacheDownloadTaskResult {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly status: M2CacheDownloadTaskResultStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
}

export type M2CacheDownloadTaskResultStatus = "pending" | "paused" | "inProgress" | "completed" | "failed" | "cancelled";

export interface M2CacheChapterMaterializationReportData {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly state: M2CacheChapterState;
  readonly retainedCachedBody: boolean;
}

export type M2CacheChapterState = "missing" | "queued" | "paused" | "inProgress" | "cached" | "completed" | "failed" | "cancelled";

export interface M2CacheDownloadOperationSettleParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly payloadFingerprint: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly action: M2CacheDownloadOperationSettleParamsAction;
  readonly chapterIndex?: number;
}

export type M2CacheDownloadOperationSettleParamsAction = "prefetch" | "pause" | "resume" | "cancel" | "report";

export interface M2SourceListParams {
  readonly includeCheckReports?: boolean | null;
  readonly checkReportVersion?: M2SourceListParamsCheckReportVersion;
  readonly sourceId?: string | null;
  readonly enabledOnly?: boolean | null;
  readonly includeBookSource?: boolean | null;
}

export type M2SourceListParamsCheckReportVersion = 1 | 2;

export interface M2SourceListData {
  readonly sources: readonly M2SourceListEntry[];
  readonly total: number;
}

export interface M2SourceListEntry {
  readonly checkReports?: readonly M2SourceCheckHistoryEntry[];
  readonly sourceVersion?: string | null;
  readonly sourceId: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly enabled: boolean;
  readonly enabledExplore: boolean;
  readonly bookSourceGroup?: string | null;
  readonly bookSourceType?: JsonValue;
  readonly loginUrl?: string | null;
  readonly hasLoginUi?: boolean;
  readonly bookSource?: JsonObject | null;
}

export interface M2SourceCheckHistoryEntry {
  readonly checkedAtMs: number;
  readonly stale: boolean;
  readonly report: M2SourceCheckReport;
}

export interface M2SourceCheckReport {
  readonly version: M2SourceCheckReportVersion;
  readonly mode: M2SourceCheckReportMode;
  readonly traceId: string;
  readonly ruleDigest?: string;
  readonly inputDigest: string;
  readonly executionOptions?: M2SourceCheckExecutionOptions;
  readonly executionOptionsDigest?: string;
  readonly contentKind?: M2SourceCheckReportContentKind;
  readonly steps: readonly M2SourceCheckReportStepsItem[];
}

export type M2SourceCheckReportVersion = 1 | 2;

export type M2SourceCheckReportMode = "legacy" | "search" | "explore";

export interface M2SourceCheckExecutionOptions {
  readonly timeoutMs: number;
}

export type M2SourceCheckReportContentKind = "text" | "url_only" | "image" | "audio" | "empty" | "unsupported";

export interface M2SourceCheckReportStepsItem {
  readonly level: M2SourceCheckReportStepsItemLevel;
  readonly requested: boolean;
  readonly executed: boolean;
  readonly status: M2SourceCheckReportStepsItemStatus;
  readonly durationMs: number;
  readonly reason?: string;
}

export type M2SourceCheckReportStepsItemLevel = "L1" | "L2" | "L3" | "L4" | "L5";

export type M2SourceCheckReportStepsItemStatus = "pass" | "fail" | "not_requested" | "not_supported" | "blocked" | "cancelled";

export interface M2SourceUpdateParams {
  readonly sourceId: string;
  readonly enabled: boolean;
  readonly expectedSourceVersion?: string;
}

export interface M2SourceUpdateData {
  readonly source: M2SourceListEntry;
}

export interface M2SourceDeleteParams {
  readonly sourceIds: readonly string[];
}

export interface M2SourceDeleteData {
  readonly deleted: number;
}

export interface M2SourceCheckParams {
  readonly sourceIds: readonly string[];
  readonly keyword?: string;
  readonly timeoutMs?: number;
  readonly levels?: readonly M2SourceCheckParamsLevelsItem[];
  readonly responses?: readonly M2SourceCheckInput[];
}

export type M2SourceCheckParamsLevelsItem = "L1" | "L2" | "L3" | "L4" | "L5";

export interface M2SourceCheckInput {
  readonly sourceId: string;
  readonly searchResponse?: string;
  readonly detailResponse?: string;
  readonly tocResponse?: string;
  readonly contentResponse?: string;
  readonly book?: JsonObject | null;
  readonly bookId?: string | null;
  readonly chapterTitle?: string | null;
}

export interface M2SourceCheckResultData {
  readonly results: readonly M2SourceCheckResult[];
  readonly traceId?: string;
}

export interface M2SourceCheckResult {
  readonly sourceId: string;
  readonly available: boolean;
  readonly levelsPassed: readonly M2SourceCheckResultLevelsPassedItem[];
  readonly failureReason?: string;
  readonly durationMs: number;
  readonly report?: M2SourceCheckReport;
  readonly debugLogs?: readonly M2DebugLogEntry[];
}

export type M2SourceCheckResultLevelsPassedItem = "L1" | "L2" | "L3" | "L4" | "L5";

export interface M2DebugLogEntry {
  readonly state: number;
  readonly msg: string;
  readonly timestampMs: number;
  readonly step?: string;
  readonly rule?: string;
  readonly extractedCount?: number;
  readonly errorKind?: string;
}

export interface M2SourceCheckRunParams {
  readonly reportVersion?: M2SourceCheckRunParamsReportVersion;
  readonly mode?: M2SourceCheckRunParamsMode;
  readonly sourceIds: readonly string[];
  readonly keyword?: string;
  readonly keywordOverride?: boolean;
  readonly timeoutMs?: number;
  readonly levels?: readonly M2SourceCheckRunParamsLevelsItem[];
}

export type M2SourceCheckRunParamsReportVersion = 1 | 2;

export type M2SourceCheckRunParamsMode = "legacy" | "search" | "explore";

export type M2SourceCheckRunParamsLevelsItem = "L1" | "L2" | "L3" | "L4" | "L5";

export interface M2SourceCheckEphemeralRunParams {
  readonly reportVersion?: number;
  readonly sources: readonly JsonValue[];
  readonly mode?: M2SourceCheckEphemeralRunParamsMode;
  readonly keyword?: string;
  readonly keywordOverride?: boolean;
  readonly timeoutMs?: number;
  readonly levels?: readonly M2SourceCheckRunParamsItem[];
}

export type M2SourceCheckEphemeralRunParamsMode = "legacy" | "search" | "explore";

export type M2SourceCheckRunParamsItem = "L1" | "L2" | "L3" | "L4" | "L5";

export interface M2SourceCheckReportClearParams {
  readonly sourceIds: readonly string[];
}

export interface M2SourceCheckReportClearData {
  readonly clearedCount: number;
  readonly sourceIds: readonly string[];
}

export interface M2SourceGroupCatalogParams {
  readonly reportVersion: 1;
}

export type M2SourceGroupCatalogParamsReportVersion = 1;

export interface M2SourceGroupCatalogData {
  readonly version: 1;
  readonly revision: number;
  readonly groups: readonly M2SourceGroupRecord[];
  readonly memberships: readonly M2SourceGroupMembership[];
}

export type M2SourceGroupCatalogDataVersion = 1;

export interface M2SourceGroupRecord {
  readonly groupId: string;
  readonly name: string;
}

export interface M2SourceGroupMembership {
  readonly sourceId: string;
  readonly groupId: string;
  readonly locallyAssigned: boolean;
}

export interface M2RuleSubUpdatePreviewParams {
  readonly subscriptionId: number;
  readonly remoteJson: string;
  readonly targetKind?: M2RuleSubUpdatePreviewParamsTargetKind;
  readonly expected?: M2RuleSubUpdatePreviewExpected | null;
}

export type M2RuleSubUpdatePreviewParamsTargetKind = "bookSource" | "replaceRule" | "rss";

export interface M2RuleSubUpdatePreviewExpected {
  readonly subscription: M2RuleSubPutParams;
  readonly rulesHead?: M2ReadingOperationBinding | null;
}

export interface M2RuleSubPutParams {
  readonly id: number;
  readonly name?: string;
  readonly url?: string;
  readonly type?: number;
  readonly customOrder?: number;
  readonly autoUpdate?: boolean;
  readonly update?: number;
}

export interface M2RuleSubUpdatePreviewData {
  readonly planId: string;
  readonly subscriptionId: number;
  readonly remoteDigest: string;
  readonly expiresAt: number;
  readonly changes: readonly M2RuleSubUpdateChange[];
}

export interface M2RuleSubUpdateChange {
  readonly sourceId: string;
  readonly name: string;
  readonly kind: M2RuleSubUpdateChangeKind;
}

export type M2RuleSubUpdateChangeKind = "added" | "update" | "unchanged" | "localOnly" | "conflict" | "removedRemote";

export interface M2BookDetailParams {
  readonly preparationRevision?: number;
  readonly sourceId: string;
  readonly book: M2BookDetailBookInput;
  readonly detailResponse?: string;
  readonly detailRequest?: M2HostHttpRequest | null;
  readonly source?: JsonObject | null;
  readonly bookUrl?: string | null;
}

export interface M2BookDetailBookInput {
  readonly bookId: string;
  readonly title?: string;
  readonly author?: string;
  readonly coverUrl?: string;
  readonly intro?: string;
  readonly kind?: string;
  readonly lastChapter?: string;
  readonly variables?: Readonly<Record<string, string>>;
}

export interface M2BookDetailData {
  readonly sourceVersion?: string | null;
  readonly sourceId: string;
  readonly book: M2BookDetailBookData;
  readonly tocUrl?: string;
  readonly http?: M2RemoteHttpDiagnosticsData;
  readonly contentKind?: M2BookDetailDataContentKind | null;
  readonly variables?: Readonly<Record<string, string>>;
}

export interface M2BookDetailBookData {
  readonly bookId: string;
  readonly title: string;
  readonly author: string;
  readonly authorIdentity?: M2BookAuthorIdentityData;
  readonly coverUrl?: string;
  readonly intro?: string;
  readonly kind?: string;
  readonly lastChapter?: string;
}

export interface M2BookAuthorIdentityData {
  readonly schemaVersion: 1;
  readonly sourceVersion: string;
  readonly field: M2BookAuthorIdentityDataField;
  readonly raw: string;
  readonly label: string;
  readonly rule: "author-nickname-at-v1";
}

export type M2BookAuthorIdentityDataSchemaVersion = 1;

export type M2BookAuthorIdentityDataField = "search" | "detail";

export type M2BookAuthorIdentityDataRule = "author-nickname-at-v1";

export type M2BookDetailDataContentKind = "text" | "manga" | "audio";

export interface M2ChapterContentParams {
  readonly directoryTargetProof?: M2DirectoryTargetProof;
  readonly preparationRevision?: number;
  readonly cacheOnly?: boolean;
  readonly forceRefresh?: boolean;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterTitle?: string;
  readonly chapterIndex?: number | null;
  readonly chapterResponse?: string;
  readonly chapterRequest?: M2HostHttpRequest | null;
  readonly jsRule?: string | null;
  readonly source?: JsonObject | null;
  readonly chapterUrl?: string | null;
  readonly variables?: Readonly<Record<string, string>>;
  readonly upgradeCachedContent?: boolean;
  readonly positionContext?: M2RemoteContentPositionContext | null;
}

export interface M2DirectoryTargetProof {
  readonly sourceId: string;
  readonly bookId: string;
  readonly catalogRevision: string;
  readonly structureRevision: string;
  readonly nodeId: string;
  readonly chapterIndex: number;
  readonly url: string;
}

export interface M2RemoteContentPositionContext {
  readonly bodyVersion: string;
  readonly processingVersion: string;
  readonly anchors: readonly M2RemoteContentPositionAnchor[];
}

export interface M2RemoteContentPositionAnchor {
  readonly id: string;
  readonly offset: number;
}

export interface M2ChapterContentData {
  readonly bodyVersion?: string;
  readonly processingVersion?: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterTitle: string;
  readonly content: JsonValue;
  readonly blocks?: readonly M2ReadingDocumentBlockData[];
  readonly contentFormatVersion?: number;
  readonly contentRefreshRequired?: boolean;
  readonly sourceCorrectionRequired?: boolean;
  readonly via: M2ChapterContentDataVia;
  readonly http?: M2RemoteHttpDiagnosticsData;
  readonly positionMigration?: M2RemoteContentPositionMigrationData | null;
}

export type M2ReadingDocumentBlockData = M2ReadingDocumentBlockDataText | M2ReadingDocumentBlockDataImage;

export interface M2ReadingDocumentBlockDataText {
  readonly kind: "text";
  readonly text: string;
  readonly startScalar: number;
  readonly endScalar: number;
}

export type M2ReadingDocumentBlockDataTextKind = "text";

export interface M2ReadingDocumentBlockDataImage {
  readonly kind: "image";
  readonly source: string;
  readonly imageWidthBasisPoints?: number;
  readonly imageIntrinsicWidth?: number;
  readonly imageIntrinsicHeight?: number;
  readonly startScalar: number;
  readonly endScalar: number;
}

export type M2ReadingDocumentBlockDataImageKind = "image";

export type M2ChapterContentDataVia = "rule" | "js" | "cache";

export interface M2RemoteContentPositionMigrationData {
  readonly status: M2RemoteContentPositionMigrationDataStatus;
  readonly reason?: string | null;
  readonly previousBodyVersion: string;
  readonly bodyVersion: string;
  readonly previousProcessingVersion: string;
  readonly processingVersion: string;
  readonly anchors: readonly M2RemoteContentMappedAnchor[];
  readonly progress?: M2ReadingProgressData | null;
}

export type M2RemoteContentPositionMigrationDataStatus = "committed" | "unchanged" | "preserved";

export interface M2RemoteContentMappedAnchor {
  readonly id: string;
  readonly previousOffset: number;
  readonly offset: number;
}

export interface M2ReadingProgressData {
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

export interface M2ChangeBookSourceParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly keyword?: string | null;
  readonly sourceIds: readonly string[];
}

export interface M2ChangeBookSourceData {
  readonly candidates: readonly M2ChangeBookSourceCandidate[];
  readonly skippedSources?: readonly M2DiscoverySkippedSource[];
}

export interface M2ChangeBookSourceCandidate {
  readonly sourceId: string;
  readonly bookUrl: string;
  readonly bookName: string;
  readonly author?: string | null;
  readonly authorIdentity?: M2BookAuthorIdentityData;
  readonly coverUrl?: string | null;
}

export interface M2DiscoverySkippedSource {
  readonly sourceId: string;
  readonly reason?: string;
  readonly category?: string;
}

export interface M2SourceSwitchCommitParams {
  readonly operationId?: string;
  readonly sequence?: number;
  readonly from: M2SourceSwitchBookKey;
  readonly target: M2SourceSwitchTargetBookData;
  readonly newToc: readonly M2SourceSwitchChapterData[];
  readonly currentChapterTitle: string;
  readonly currentChapterIndex: number;
  readonly updatedAt: number;
}

export interface M2SourceSwitchBookKey {
  readonly sourceId: string;
  readonly bookId: string;
}

export interface M2SourceSwitchTargetBookData {
  readonly sourceId: string;
  readonly bookId: string;
  readonly title: string;
  readonly author?: string;
  readonly coverUrl?: string;
  readonly intro?: string;
  readonly kind?: string;
  readonly lastChapter?: string;
}

export interface M2SourceSwitchChapterData {
  readonly chapterId: string;
  readonly chapterTitle: string;
  readonly chapterUrl: string;
  readonly order: number;
}

export interface M2SourceSwitchCommitData {
  readonly transactionId: string;
  readonly phase: M2SourceSwitchTransactionPhase;
  readonly book: M2BookshelfEntryData;
  readonly progress?: M2ReadingProgressData;
  readonly matchedChapter: M2SourceSwitchChapterData;
  readonly strategy: M2SourceSwitchCommitDataStrategy;
}

export type M2SourceSwitchTransactionPhase = "pending" | "finalized" | "rolledBack";

export interface M2BookshelfEntryData {
  readonly readingPosition?: M2BookshelfReadingPositionData;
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
  readonly contentKind?: M2BookshelfEntryDataContentKind;
}

export interface M2BookshelfReadingPositionData {
  readonly chapterIndex: number;
  readonly chapterOffset: number;
  readonly updatedAt: number;
  readonly locationRevision?: string;
  readonly bodyVersion?: string;
  readonly processingVersion?: string;
}

export type M2BookshelfEntryDataContentKind = "text" | "manga" | "audio";

export type M2SourceSwitchCommitDataStrategy = "exactTitleMatch" | "orderIndexMatch" | "fuzzyTitleMatch" | "lastReadFallback";

export interface M2SourceSwitchPendingListData {
  readonly pending: readonly M2PendingSourceSwitchData[];
}

export interface M2PendingSourceSwitchData {
  readonly transactionId: string;
  readonly phase: "pending";
  readonly createdAt: number;
  readonly from: M2SourceSwitchBookKey;
  readonly target: M2SourceSwitchBookKey;
}

export type M2PendingSourceSwitchDataPhase = "pending";

export interface M2SourceSwitchTransactionQueryParams {
  readonly operationId: string;
  readonly expected?: M2SourceSwitchCommitParams;
  readonly expectedStage?: M2SourceSwitchStageExpected;
  readonly expectedCanonical?: M2ReadingProgressUpdateParams;
}

export interface M2SourceSwitchStageExpected {
  readonly method: M2SourceSwitchStageExpectedMethod;
  readonly params: M2SourceSwitchTransactionParams;
}

export type M2SourceSwitchStageExpectedMethod = "source.switch.finalize" | "source.switch.rollback";

export interface M2SourceSwitchTransactionParams {
  readonly transactionId: string;
  readonly operationId?: string;
  readonly sequence?: number;
}

export type M2ReadingProgressUpdateParams = M2TextReadingProgressUpdateParams | M2MangaProgressUpdateParams;

export interface M2TextReadingProgressUpdateParams {
  readonly directoryTargetProof?: M2DirectoryTargetProof;
  readonly expectedProgressRevision?: string;
  readonly bookId: string;
  readonly sourceId?: string;
  readonly deviceId?: string;
  readonly updatedAt?: number;
  readonly chapterIndex?: number;
  readonly chapterOffset?: number;
  readonly chapterProgress?: number;
  readonly anchor?: M2ReaderLocationAnchorData;
  readonly layout?: M2ReaderLocationLayoutData;
  readonly chapterTitle?: string;
  readonly locationRevision?: string;
  readonly transactionId?: string;
  readonly operationId?: string;
  readonly expectedBodyVersion?: string | null;
  readonly expectedProcessingVersion?: string | null;
}

export interface M2ReaderLocationAnchorData {
  readonly chapterOffset: number;
  readonly chapterProgress: number;
}

export interface M2ReaderLocationLayoutData {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly fontScale: number;
  readonly lineHeight?: number | null;
  readonly pageIndex?: number | null;
  readonly pageCount?: number | null;
}

export interface M2MangaProgressUpdateParams {
  readonly kind: "manga";
  readonly location: M2MangaLocation;
  readonly expectedEpoch: number;
  readonly expectedRevision: number;
}

export type M2MangaProgressUpdateParamsKind = "manga";

export interface M2MangaLocation {
  readonly kind: "manga";
  readonly chapter: M2MangaChapterIdentity;
  readonly manifestVersion: string;
  readonly pageId: string;
  readonly pageOrdinalFallback: number;
  readonly x: number;
  readonly y: number;
  readonly progressRevision: number;
}

export type M2MangaLocationKind = "manga";

export interface M2SourceSwitchTransactionQueryData {
  readonly head: M2SourceSwitchHeadData | null;
  readonly transaction: M2SourceSwitchTransactionReceiptData | null;
}

export interface M2SourceSwitchHeadData {
  readonly operationId: string;
  readonly sequence: number;
}

export interface M2SourceSwitchTransactionReceiptData {
  readonly operationId: string;
  readonly sequence: number;
  readonly payloadFingerprint: string;
  readonly from: M2SourceSwitchBookKey;
  readonly target: M2SourceSwitchBookKey;
  readonly phase: M2SourceSwitchTransactionPhase;
  readonly commit: M2SourceSwitchCommitData;
  readonly restoredBook?: M2BookshelfEntryData;
  readonly restoredProgress?: M2ReadingProgressData;
  readonly originalCommit?: M2SourceSwitchCommitData;
  readonly stage?: M2SourceSwitchStageReceiptData;
  readonly canonicalProgress?: M2ReadingProgressUpdateData;
}

export interface M2SourceSwitchStageReceiptData {
  readonly operationId: string;
  readonly sequence: number;
  readonly method: M2SourceSwitchStageReceiptDataMethod;
  readonly payloadFingerprint: string;
  readonly result?: M2SourceSwitchStageReceiptDataResult;
  readonly error?: ReaderCoreError;
}

export type M2SourceSwitchStageReceiptDataMethod = "source.switch.finalize" | "source.switch.rollback";

export type M2SourceSwitchStageReceiptDataResult = M2SourceSwitchFinalizeData | M2SourceSwitchRollbackData;

export interface M2SourceSwitchFinalizeData {
  readonly transactionId: string;
  readonly phase: "finalized";
  readonly changed: boolean;
}

export type M2SourceSwitchFinalizeDataPhase = "finalized";

export interface M2SourceSwitchRollbackData {
  readonly transactionId: string;
  readonly phase: "rolledBack";
  readonly changed: boolean;
  readonly restoredBook: M2BookshelfEntryData;
  readonly restoredProgress?: M2ReadingProgressData;
  readonly reinstatedTargetBook?: M2BookshelfEntryData;
  readonly reinstatedTargetProgress?: M2ReadingProgressData;
}

export type M2SourceSwitchRollbackDataPhase = "rolledBack";

export interface M2ReadingProgressUpdateData {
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

export interface M2SourceSwitchRecoverData {
  readonly recovered: readonly M2SourceSwitchRollbackData[];
}

export interface M2CacheBookStatusParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly includeGlobalStats?: boolean;
  readonly includeChapterStates?: boolean;
}

export interface M2CacheBookStatusData {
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
  readonly chapters: readonly M2CacheChapterStatusData[];
  readonly cachedCount: number;
  readonly queuedCount: number;
  readonly inProgressCount: number;
  readonly completedCount: number;
  readonly failedCount: number;
  readonly cancelledCount: number;
  readonly missingCount: number;
  readonly globalStats: M2CacheGlobalStatsData;
  readonly readableChapterCount?: number;
}

export interface M2CacheChapterStatusData {
  readonly level?: number;
  readonly displayTitle?: string;
  readonly contextTitle?: string;
  readonly isVip?: boolean;
  readonly isPay?: boolean;
  readonly chapterIndex: number;
  readonly title: string;
  readonly url: string;
  readonly state: M2CacheChapterState;
  readonly cachedBytes: number;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly lastError?: string;
  readonly navigable?: boolean;
  readonly proofState?: M2CacheChapterStatusDataProofState;
  readonly resumeOnly?: boolean;
  readonly mangaManifestVersion?: string;
}

export type M2CacheChapterStatusDataProofState = "verified" | "legacyUnknown" | "invalid";

export interface M2CacheGlobalStatsData {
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

export interface M2CacheDownloadTaskParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly now?: number | null;
  readonly operationId?: string;
  readonly sequence?: number;
}

export interface M2CacheChapterMaterializationReportParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly token: string;
  readonly outcome: M2CacheChapterMaterializationReportParamsOutcome;
  readonly errorCode?: string;
  readonly reportedAt?: number;
  readonly manga?: M2MangaOfflineReceipt;
  readonly operationId?: string;
  readonly sequence?: number;
}

export type M2CacheChapterMaterializationReportParamsOutcome = "completed" | "failed";

export interface M2CacheStorageParams {
  readonly retainCompletedQueue?: boolean;
  readonly retainedChapters?: readonly M2CacheStorageChapter[];
  readonly protectedChapters?: readonly M2CacheStorageChapter[];
  readonly reason?: M2CacheStorageParamsReason;
  readonly nowSeconds?: number | null;
  readonly ttlSeconds?: number | null;
  readonly capacityBytes?: number | null;
  readonly hostImageChapters?: readonly M2CacheStorageImageChapter[];
  readonly completedQueueAfter?: M2CacheStorageChapter;
  readonly contentScope?: M2CacheStorageParamsContentScope;
  readonly operationId?: string;
  readonly sequence?: number;
}

export interface M2CacheStorageChapter {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
}

export type M2CacheStorageParamsReason = "clear" | "expiry" | "capacity";

export interface M2CacheStorageImageChapter {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly contentBytes: number;
  readonly cachedAtSeconds?: number | null;
  readonly fileTokens?: readonly string[];
}

export type M2CacheStorageParamsContentScope = "all" | "text";

export interface M2CacheStorageData {
  readonly totalBytes: number;
  readonly retainedBytes: number;
  readonly automaticBytes: number;
  readonly cleanableBytes: number;
  readonly protectedChapters: readonly M2CacheStorageChapter[];
  readonly removedChapters: readonly M2CacheStorageChapter[];
  readonly hasMore: boolean;
  readonly cleanupError?: string;
  readonly removedContentBytes: number;
  readonly completedQueueChapters: readonly M2CacheStorageChapter[];
  readonly completedQueueHasMore: boolean;
}

export interface M2CacheStorageCleanupOperationQueryParams {
  readonly operationId: string;
}

export interface M2CacheStorageCleanupOperationReceipt {
  readonly operationId: string;
  readonly sequence: number;
  readonly phase: M2CacheStorageCleanupOperationReceiptPhase;
  readonly removedChapters: readonly M2CacheStorageChapter[];
  readonly remainingChapters: readonly M2CacheStorageChapter[];
  readonly removedContentBytes: number;
  readonly pendingHostFiles: readonly M2CacheStorageCleanupHostFiles[];
  readonly cleanupError?: string;
}

export type M2CacheStorageCleanupOperationReceiptPhase = "completed" | "interrupted" | "settled";

export interface M2CacheStorageCleanupHostFiles {
  readonly chapter: M2CacheStorageChapter;
  readonly fileTokens: readonly string[];
}

export interface M2CacheStorageCleanupOperationSettleParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly acknowledgedHostFiles: readonly M2CacheStorageCleanupHostFiles[];
}

export interface M2DirectoryViewOpenParamsV2 {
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

export interface M2DirectoryViewOpenDataV2 {
  readonly status: M2DirectoryViewOpenDataV2Status;
  readonly reason?: string;
  readonly viewId?: string;
  readonly navigationRevision?: string;
  readonly visibleTotal?: number;
  readonly nodes?: readonly M2DirectoryViewNodeV2[];
  readonly nextOffset?: number | null;
  readonly currentVisibleIndex?: number | null;
  readonly currentAncestorNodeId?: string | null;
  readonly anchorVisibleIndex?: number | null;
  readonly sourceId?: string;
  readonly bookId?: string;
  readonly catalogRevision?: string;
  readonly structureRevision?: string;
}

export type M2DirectoryViewOpenDataV2Status = "ready" | "unavailable";

export interface M2DirectoryViewNodeV2 {
  readonly displayTitle?: string;
  readonly contextTitle?: string;
  readonly isVip?: boolean;
  readonly isPay?: boolean;
  readonly parentTitle?: string;
  readonly readableDescendantCount?: number;
  readonly nodeId: string;
  readonly parentId?: string;
  readonly depth: number;
  readonly title: string;
  readonly kind: M2DirectoryViewNodeV2Kind;
  readonly chapterIndex?: number;
  readonly chapterOffsetScalar?: number;
  readonly hasChildren: boolean;
  readonly expanded: boolean;
}

export type M2DirectoryViewNodeV2Kind = "group" | "target" | "disabled";

export interface M2DirectoryViewPageParamsV2 {
  readonly bookId: string;
  readonly viewId: string;
  readonly offset: number;
  readonly limit: number;
  readonly sourceId: string;
  readonly catalogRevision: string;
  readonly structureRevision: string;
}

export interface M2DirectoryViewPageDataV2 {
  readonly viewId: string;
  readonly navigationRevision: string;
  readonly visibleTotal: number;
  readonly nodes: readonly M2DirectoryViewNodeV2[];
  readonly nextOffset: number | null;
  readonly sourceId: string;
  readonly bookId: string;
  readonly catalogRevision: string;
  readonly structureRevision: string;
}

export interface M2DirectoryTargetResolveParamsV2 {
  readonly bookId: string;
  readonly viewId: string;
  readonly nodeId: string;
  readonly sourceId: string;
  readonly catalogRevision: string;
  readonly structureRevision: string;
}

export interface M2DirectoryTargetResolveDataV2 {
  readonly chapterIndex: number;
  readonly chapterOffsetScalar?: number;
  readonly positionScope?: M2RemoteContentPositionScope;
  readonly sourceId: string;
  readonly bookId: string;
  readonly catalogRevision: string;
  readonly structureRevision: string;
  readonly kind: M2DirectoryTargetResolveDataV2Kind;
  readonly viewId: string;
  readonly nodeId: string;
  readonly directoryTargetProof: M2DirectoryTargetProof;
  readonly navigationRevision?: string;
}

export interface M2RemoteContentPositionScope {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly bodyVersion: string;
  readonly processingVersion: string;
}

export type M2DirectoryTargetResolveDataV2Kind = "chapterStart" | "exact";

export interface M2SourceExportParams {
  readonly sourceIds?: readonly string[] | null;
  readonly format?: M2SourceExportParamsFormat;
  readonly encryptKey?: string | null;
}

export type M2SourceExportParamsFormat = "json" | "encrypted-json";

export interface M2SourceExportData {
  readonly data: string;
  readonly count: number;
  readonly format: M2SourceExportDataFormat;
}

export type M2SourceExportDataFormat = "json" | "encrypted-json";

export interface M2SourceDebugParams {
  readonly sourceId: string;
  readonly key?: string;
  readonly responses?: M2SourceCheckInput;
}

export interface M2SourceDebugData {
  readonly logs: readonly M2SourceDebugLog[];
  readonly finalState: number;
  readonly durationMs: number;
}

export interface M2SourceDebugLog {
  readonly state: number;
  readonly msg: string;
  readonly timestampMs: number;
  readonly step?: string;
}

export interface M2RuleSubListData {
  readonly subs: readonly M2RuleSubData[];
}

export interface M2RuleSubData {
  readonly id: number;
  readonly name: string;
  readonly url: string;
  readonly type: number;
  readonly customOrder: number;
  readonly autoUpdate: boolean;
  readonly update: number;
}

export interface M2RuleSubPutData {
  readonly sub: M2RuleSubData;
}

export interface M2RuleSubKeyParams {
  readonly id: number;
}

export interface M2RuleSubGetData {
  readonly sub: M2RuleSubData | null;
}

export interface M2RuleSubDeleteData {
  readonly id: number;
  readonly deleted: boolean;
}

export interface M2BookSearchParams {
  readonly sourceId: string;
  readonly searchResponse?: string;
  readonly searchRequest?: M2HostHttpRequest | null;
  readonly source?: JsonObject | null;
  readonly keyword?: string | null;
  readonly page?: number | null;
  readonly pageReceipt?: boolean | null;
  readonly expectedSourceVersion?: string | null;
}

export interface M2BookSearchData {
  readonly searchTiming?: M2BookSearchDataSearchTiming;
  readonly sourceVersion?: string | null;
  readonly sourceId: string;
  readonly books: readonly M2BookSearchBookData[];
  readonly http?: M2RemoteHttpDiagnosticsData;
  readonly contentKind?: M2BookSearchDataContentKind | null;
  readonly pageReceipt?: M2BookSearchPageReceiptData;
}

export interface M2BookSearchDataSearchTiming {
  readonly kind: "search";
  readonly durationMs: number;
  readonly measuredAt: number;
  readonly sourceVersion: string;
}

export type M2BookSearchDataSearchTimingKind = "search";

export interface M2BookSearchBookData {
  readonly bookId: string;
  readonly title: string;
  readonly authorIdentity?: M2BookAuthorIdentityData;
  readonly author?: string | null;
  readonly coverUrl?: string | null;
  readonly intro?: string | null;
  readonly tocUrl?: string | null;
  readonly kind?: string | null;
  readonly lastChapter?: string | null;
  readonly wordCount?: string | null;
  readonly variables?: Readonly<Record<string, string>>;
}

export type M2BookSearchDataContentKind = "text" | "manga" | "audio";

export interface M2BookSearchPageReceiptData {
  readonly sourceId: string;
  readonly sourceVersion?: string;
  readonly query: string;
  readonly requestedPage: number;
  readonly state: M2BookSearchPageReceiptDataState;
  readonly nextPage?: number;
  readonly requestFingerprint?: string;
  readonly responseFingerprint: string;
  readonly candidateFingerprint: string;
  readonly reason?: string;
}

export type M2BookSearchPageReceiptDataState = "next" | "end" | "unknown";

export interface M2SearchBookPutParams {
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
  readonly acquisition?: M2BookAcquisitionVerdict | null;
}

export type M2BookAcquisitionVerdict = M2BookAcquisitionVerdictV1 | M2BookAcquisitionVerdictV2;

export interface M2BookAcquisitionVerdictV1 {
  readonly schemaVersion: 1;
  readonly sourceVersion: string;
  readonly stage: M2BookAcquisitionVerdictV1Stage;
  readonly checkedAt: number;
  readonly chapterUrl?: string;
  readonly message?: string;
}

export type M2BookAcquisitionVerdictV1SchemaVersion = 1;

export type M2BookAcquisitionVerdictV1Stage = "readable" | "failed";

export interface M2BookAcquisitionVerdictV2 {
  readonly schemaVersion: 2;
  readonly sourceVersion: string;
  readonly stage: M2BookAcquisitionVerdictV2Stage;
  readonly checkedAt: number;
  readonly catalogVersion?: string | null;
  readonly contextVersion?: string | null;
  readonly chapterIndex?: number | null;
  readonly chapterUrl?: string | null;
  readonly bodyVersion?: string | null;
  readonly processingVersion?: string | null;
  readonly contentVersion?: string | null;
  readonly projectionVersion?: string | null;
  readonly failureStage?: M2BookAcquisitionVerdictV2FailureStage | null;
  readonly failureCategory?: M2BookAcquisitionVerdictV2FailureCategory | null;
  readonly message?: string | null;
}

export type M2BookAcquisitionVerdictV2SchemaVersion = 2;

export type M2BookAcquisitionVerdictV2Stage = "readable" | "failed";

export type M2BookAcquisitionVerdictV2FailureStage = "detail" | "catalog" | "chapter" | "refresh";

export type M2BookAcquisitionVerdictV2FailureCategory = "CACHE_MISSING" | "CACHE_DERIVED_CORRUPT" | "STORAGE_FAILURE" | "CANCELLED" | "IDENTITY_MISMATCH" | "SOURCE_VERSION_CHANGED" | "SOURCE_HTTP_FAILED" | "SOURCE_RESPONSE_FORMAT" | "SOURCE_RULE_FAILED" | "SOURCE_TOC_EMPTY" | "SOURCE_CONTENT_EMPTY" | "POSITION_CONTEXT_STALE" | "NETWORK_ENVIRONMENT";

export interface M2SearchBookPutData {
  readonly book: M2SearchBookData;
}

export interface M2SearchBookData {
  readonly bookUrl: string;
  readonly origin: string;
  readonly originName: string;
  readonly type: number;
  readonly name: string;
  readonly author: string;
  readonly kind?: string | null;
  readonly coverUrl?: string | null;
  readonly intro?: string | null;
  readonly wordCount?: string | null;
  readonly latestChapterTitle?: string | null;
  readonly tocUrl: string;
  readonly time: number;
  readonly variable?: string | null;
  readonly originOrder: number;
  readonly chapterWordCountText?: string | null;
  readonly chapterWordCount: number;
  readonly respondTime: number;
  readonly acquisition?: M2BookAcquisitionVerdict | null;
  readonly relationKey?: string;
  readonly relationRevision?: string;
}

export interface M2SearchBookKeyParams {
  readonly bookUrl: string;
  readonly origin?: string | null;
}

export interface M2SearchBookGetData {
  readonly book: M2SearchBookData | null;
}

export interface M2SearchBookBatchGetParams {
  readonly identities: readonly M2SearchBookIdentity[];
}

export interface M2SearchBookIdentity {
  readonly sourceId: string;
  readonly bookId: string;
}

export interface M2SearchBookBatchGetData {
  readonly books: readonly M2SearchBookData[];
  readonly missing: readonly M2SearchBookIdentity[];
  readonly sourceVersions: readonly M2SearchBookSourceVersion[];
  readonly snapshotRevision: string;
  readonly complete: boolean;
}

export interface M2SearchBookSourceVersion {
  readonly sourceId: string;
  readonly sourceVersion: string;
  readonly enabled: boolean;
}

export interface M2SearchBookRelatedParams {
  readonly mode?: M2SearchBookRelatedParamsMode;
  readonly identity?: M2SearchBookIdentity;
  readonly name?: string;
  readonly author?: string;
  readonly limit?: number;
  readonly cursor?: string;
}

export type M2SearchBookRelatedParamsMode = "mangaCandidates";

export interface M2SearchBookRelatedData {
  readonly books: readonly M2SearchBookData[];
  readonly sourceVersions: readonly M2SearchBookSourceVersion[];
  readonly snapshotRevision: string;
  readonly complete: boolean;
  readonly nextCursor?: string;
}

export interface M2SearchBookDeleteData {
  readonly bookUrl: string;
  readonly deleted: boolean;
}

export interface M2SearchBookListParams {
  readonly origin?: string | null;
}

export interface M2SearchBookListData {
  readonly books: readonly M2SearchBookData[];
}

export interface M2SearchHistoryListParams {
  readonly limit?: number;
}

export interface M2SearchHistoryListData {
  readonly keywords: readonly string[];
  readonly count: number;
}

export interface M2SearchHistoryAddParams {
  readonly keyword: string;
}

export interface M2SearchHistoryAddData {
  readonly added: boolean;
  readonly keyword: string;
}

export interface M2SearchHistoryClearParams {
}

export interface M2SearchHistoryClearData {
  readonly cleared: number;
}

export interface M2SearchKeywordKeyParams {
  readonly word: string;
}

export interface M2SearchKeywordDeleteData {
  readonly word: string;
  readonly deleted: boolean;
}

export interface M2ReadingPreparationParams {
  readonly action: M2ReadingPreparationParamsAction;
  readonly sourceId?: string;
  readonly bookId?: string;
  readonly reason?: M2ReadingPreparationParamsReason;
  readonly revision?: number;
  readonly blockReason?: string;
  readonly pendingAdd?: JsonObject;
  readonly offset?: number;
  readonly limit?: number;
}

export type M2ReadingPreparationParamsAction = "begin" | "list" | "status" | "pause" | "resume" | "cancel" | "block";

export type M2ReadingPreparationParamsReason = "add" | "read" | "download";

export interface M2ReadingPreparationData {
  readonly intents: readonly M2ReadingPreparationIntent[];
  readonly total?: number;
  readonly issues?: readonly M2ReadingPreparationIssue[];
}

export interface M2ReadingPreparationIntent {
  readonly schemaVersion: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly revision: number;
  readonly sourceVersion: string;
  readonly reason: string;
  readonly state: string;
  readonly updatedAt: number;
  readonly blockReason?: string;
  readonly pendingAdd?: M2BookshelfAddParams;
  readonly entryChapterIndex?: number;
}

export interface M2BookshelfAddParams {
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
  readonly mangaFirstImage?: M2MangaFirstImageReceipt;
  readonly preparationRevision?: number;
  readonly requireReadable?: boolean;
}

export interface M2MangaFirstImageReceipt {
  readonly chapter: M2MangaChapterIdentity;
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

export interface M2ReadingPreparationIssue {
  readonly sourceId?: string;
  readonly bookId?: string;
  readonly reason?: string;
}

export interface M2ReadingEntryPrepareParams {
  readonly localSourcePath?: string;
  readonly chapterIndex?: number;
  readonly sourceId: string;
  readonly bookId: string;
  readonly neighborOffset: number;
}

export interface M2ReadingEntryPrepareData {
  readonly kind: string;
  readonly reason: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number | null;
  readonly imagePresentationChanged?: boolean;
  readonly pendingRestore?: M2LocalPositionPendingRestoreData | null;
}

export interface M2LocalPositionPendingRestoreData {
  readonly archiveIds: readonly string[];
  readonly progressEntries: number;
  readonly legacyProgressEntries: number;
  readonly historyEntries: number;
  readonly bookmarkEntries: number;
  readonly highlightEntries: number;
  readonly currentProgressUnverified: boolean;
}

export interface M2RulesMutationApplyParams {
  readonly operationId: string;
  readonly sequence: number;
  readonly mutation: M2RulesMutation;
}

export type M2RulesMutation = M2RulesMutationRuleSubPut | M2RulesMutationRuleSubDelete | M2RulesMutationSourceImport | M2RulesMutationSourceUpdate | M2RulesMutationSourceDelete | M2RulesMutationRuleSubUpdateApplyV1 | M2RulesMutationSourceGroupMutate | M2RulesMutationSourceImportGrouped;

export interface M2RulesMutationRuleSubPut {
  readonly method: "rule-sub.put";
  readonly params: M2RuleSubPutParams;
}

export type M2RulesMutationRuleSubPutMethod = "rule-sub.put";

export interface M2RulesMutationRuleSubDelete {
  readonly method: "rule-sub.delete";
  readonly params: M2RuleSubKeyParams;
}

export type M2RulesMutationRuleSubDeleteMethod = "rule-sub.delete";

export interface M2RulesMutationSourceImport {
  readonly method: "source.import";
  readonly params: M2SourceImportParams;
}

export type M2RulesMutationSourceImportMethod = "source.import";

export interface M2RulesMutationSourceUpdate {
  readonly method: "source.update";
  readonly params: M2SourceUpdateParams;
}

export type M2RulesMutationSourceUpdateMethod = "source.update";

export interface M2RulesMutationSourceDelete {
  readonly method: "source.delete";
  readonly params: M2SourceDeleteParams;
}

export type M2RulesMutationSourceDeleteMethod = "source.delete";

export interface M2RulesMutationRuleSubUpdateApplyV1 {
  readonly method: "rule-sub.update.apply.v1";
  readonly params: M2RuleSubUpdateApplyParams;
}

export type M2RulesMutationRuleSubUpdateApplyV1Method = "rule-sub.update.apply.v1";

export interface M2RuleSubUpdateApplyParams {
  readonly planId: string;
  readonly sourceIds: readonly string[];
  readonly targetKind?: M2RuleSubUpdateApplyParamsTargetKind;
}

export type M2RuleSubUpdateApplyParamsTargetKind = "bookSource" | "replaceRule" | "rss";

export interface M2RulesMutationSourceGroupMutate {
  readonly method: "source.group.mutate";
  readonly params: M2SourceGroupMutateParams;
}

export type M2RulesMutationSourceGroupMutateMethod = "source.group.mutate";

export interface M2SourceGroupMutateParams {
  readonly expectedRevision: number;
  readonly action: M2SourceGroupMutateParamsAction;
  readonly groupId?: string;
  readonly name?: string;
  readonly targetGroupId?: string;
  readonly sourceIds?: readonly string[];
}

export type M2SourceGroupMutateParamsAction = "create" | "rename" | "delete" | "assign";

export interface M2RulesMutationSourceImportGrouped {
  readonly method: "source.import.grouped";
  readonly params: M2SourceGroupedImportParams;
}

export type M2RulesMutationSourceImportGroupedMethod = "source.import.grouped";

export interface M2SourceGroupedImportParams {
  readonly expectedRevision: number;
  readonly strategy: M2SourceGroupedImportParamsStrategy;
  readonly targetGroupId?: string;
  readonly targetGroupName?: string;
  readonly items: readonly M2SourceImportParams[];
}

export type M2SourceGroupedImportParamsStrategy = "preserve" | "fill" | "all";

export type M2RulesMutationReceipt = M2RulesMutationReceiptSourceImport | M2RulesMutationReceiptSourceUpdate | M2RulesMutationReceiptSourceDelete | M2RulesMutationReceiptSourceGroupMutate | M2RulesMutationReceiptSourceImportGrouped | M2RulesMutationReceiptRuleSubPut | M2RulesMutationReceiptRuleSubDelete | M2RulesMutationReceiptRuleSubUpdateApplyV1 | M2RulesMutationReceiptRejected;

export interface M2RulesMutationReceiptSourceImport {
  readonly binding: M2RulesMutationBinding;
  readonly ackFingerprint: string;
  readonly method: "source.import";
  readonly outcome: "applied";
  readonly data: M2SourceImportData;
}

export interface M2RulesMutationBinding {
  readonly operationId: string;
  readonly sequence: number;
  readonly payloadFingerprint: string;
}

export type M2RulesMutationReceiptSourceImportMethod = "source.import";

export type M2RulesMutationReceiptSourceImportOutcome = "applied";

export interface M2RulesMutationReceiptSourceUpdate {
  readonly binding: M2RulesMutationBinding;
  readonly ackFingerprint: string;
  readonly method: "source.update";
  readonly outcome: "applied";
  readonly data: M2SourceUpdateData;
}

export type M2RulesMutationReceiptSourceUpdateMethod = "source.update";

export type M2RulesMutationReceiptSourceUpdateOutcome = "applied";

export interface M2RulesMutationReceiptSourceDelete {
  readonly binding: M2RulesMutationBinding;
  readonly ackFingerprint: string;
  readonly method: "source.delete";
  readonly outcome: "applied";
  readonly data: M2SourceDeleteData;
}

export type M2RulesMutationReceiptSourceDeleteMethod = "source.delete";

export type M2RulesMutationReceiptSourceDeleteOutcome = "applied";

export interface M2RulesMutationReceiptSourceGroupMutate {
  readonly binding: M2RulesMutationBinding;
  readonly ackFingerprint: string;
  readonly method: "source.group.mutate";
  readonly outcome: "applied";
  readonly data: M2SourceGroupMutateData;
}

export type M2RulesMutationReceiptSourceGroupMutateMethod = "source.group.mutate";

export type M2RulesMutationReceiptSourceGroupMutateOutcome = "applied";

export interface M2SourceGroupMutateData {
  readonly version: 1;
  readonly revision: number;
  readonly action: M2SourceGroupMutateDataAction;
  readonly groupId: string;
  readonly affectedSourceIds: readonly string[];
}

export type M2SourceGroupMutateDataVersion = 1;

export type M2SourceGroupMutateDataAction = "create" | "rename" | "delete" | "assign";

export interface M2RulesMutationReceiptSourceImportGrouped {
  readonly binding: M2RulesMutationBinding;
  readonly ackFingerprint: string;
  readonly method: "source.import.grouped";
  readonly outcome: "applied";
  readonly data: M2SourceGroupedImportData;
}

export type M2RulesMutationReceiptSourceImportGroupedMethod = "source.import.grouped";

export type M2RulesMutationReceiptSourceImportGroupedOutcome = "applied";

export interface M2SourceGroupedImportData {
  readonly version: 1;
  readonly revision: number;
  readonly importedCount: number;
  readonly failedCount: number;
  readonly results: readonly M2SourceGroupedImportResult[];
}

export type M2SourceGroupedImportDataVersion = 1;

export interface M2SourceGroupedImportResult {
  readonly index: number;
  readonly sourceId: string;
  readonly status: M2SourceGroupedImportResultStatus;
  readonly name?: string;
  readonly groupId?: string;
  readonly locallyAssigned?: boolean;
  readonly error?: string;
}

export type M2SourceGroupedImportResultStatus = "imported" | "failed";

export interface M2RulesMutationReceiptRuleSubPut {
  readonly binding: M2RulesMutationBinding;
  readonly ackFingerprint: string;
  readonly method: "rule-sub.put";
  readonly outcome: "applied";
  readonly data: M2RuleSubPutData;
}

export type M2RulesMutationReceiptRuleSubPutMethod = "rule-sub.put";

export type M2RulesMutationReceiptRuleSubPutOutcome = "applied";

export interface M2RulesMutationReceiptRuleSubDelete {
  readonly binding: M2RulesMutationBinding;
  readonly ackFingerprint: string;
  readonly method: "rule-sub.delete";
  readonly outcome: "applied";
  readonly data: M2RuleSubDeleteData;
}

export type M2RulesMutationReceiptRuleSubDeleteMethod = "rule-sub.delete";

export type M2RulesMutationReceiptRuleSubDeleteOutcome = "applied";

export interface M2RulesMutationReceiptRuleSubUpdateApplyV1 {
  readonly binding: M2RulesMutationBinding;
  readonly ackFingerprint: string;
  readonly method: "rule-sub.update.apply.v1";
  readonly outcome: "applied";
  readonly data: M2RuleSubUpdateApplyData;
}

export type M2RulesMutationReceiptRuleSubUpdateApplyV1Method = "rule-sub.update.apply.v1";

export type M2RulesMutationReceiptRuleSubUpdateApplyV1Outcome = "applied";

export interface M2RuleSubUpdateApplyData {
  readonly subscriptionId: number;
  readonly remoteDigest: string;
  readonly appliedSourceIds: readonly string[];
  readonly skippedSourceIds: readonly string[];
  readonly updatedAt: number;
}

export interface M2RulesMutationReceiptRejected {
  readonly binding: M2RulesMutationBinding;
  readonly ackFingerprint: string;
  readonly method: M2RulesMutationReceiptRejectedMethod;
  readonly outcome: "rejected";
  readonly data: M2RulesMutationReceiptRejectedData;
}

export type M2RulesMutationReceiptRejectedMethod = "source.import" | "source.update" | "source.delete" | "source.group.mutate" | "source.import.grouped" | "rule-sub.put" | "rule-sub.delete" | "rule-sub.update.apply.v1";

export type M2RulesMutationReceiptRejectedOutcome = "rejected";

export interface M2RulesMutationReceiptRejectedData {
  readonly error: M2ProtocolError;
}

export interface M2ProtocolError {
  readonly code: ReaderErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly details?: M2ProtocolErrorDetails;
}

export interface M2ProtocolErrorDetails {
  readonly reason?: string;
  readonly category?: string;
  readonly domain?: string;
  readonly stage?: string;
  readonly httpStatus?: number;
  readonly originalPending?: boolean;
  readonly nonExecution?: boolean;
  readonly binding?: M2ProtocolErrorDetailsBinding;
  readonly host?: M2ProtocolHostErrorDetails;
}

export interface M2ProtocolErrorDetailsBinding {
  readonly operationId?: string;
  readonly sequence?: number;
  readonly payloadFingerprint?: string;
}

export interface M2ProtocolHostErrorDetails {
  readonly capability: ReaderHostCapability;
  readonly operationId?: number;
  readonly requestId?: number;
  readonly diagnostics?: M2HostErrorDiagnostics;
}

export interface M2RulesMutationQueryParams {
  readonly operationId?: string | null;
  readonly expected?: M2RulesMutationApplyParams | null;
}

export interface M2RulesMutationQueryData {
  readonly head: M2RulesMutationBinding | null;
  readonly receipt: M2RulesMutationReceipt | null;
}

export interface M2ReadingEntrySnapshotParams {
  readonly directoryTargetProof?: M2DirectoryTargetProof;
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex?: number;
  readonly windowScalarLimit?: number;
  readonly positionContext?: M2RemoteContentPositionContext;
}

export type M2ReadingEntrySnapshotData = M2ReadingEntrySnapshotDataMissing | M2ReadingEntrySnapshotDataReady;

export interface M2ReadingEntrySnapshotDataMissing {
  readonly kind: "missing";
  readonly sourceId: string;
  readonly bookId: string;
  readonly reason: string;
  readonly pendingRestore?: M2LocalPositionPendingRestoreData;
}

export type M2ReadingEntrySnapshotDataMissingKind = "missing";

export interface M2ReadingEntrySnapshotDataReady {
  readonly kind: "ready";
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly resumeOnly?: boolean;
  readonly content: string;
  readonly blocks: readonly M2ReadingDocumentBlockData[];
  readonly positionScope: M2RemoteContentPositionScope;
  readonly progress: M2ReadingProgressData | null;
  readonly pendingRestore: M2LocalPositionPendingRestoreData | null;
  readonly navigation: M2ReadingNavigation | null;
  readonly baseUrl: string | null;
  readonly contentFormatVersion: number;
  readonly contentRefreshRequired: boolean;
  readonly sourceCorrectionRequired: boolean;
  readonly imagePresentationVersion?: string;
  readonly documentWindow: M2ReadingEntryWindow | null;
}

export type M2ReadingEntrySnapshotDataReadyKind = "ready";

export interface M2ReadingNavigation {
  readonly revision: string;
  readonly chapterCount: number;
  readonly readableChapterCount: number;
  readonly current: M2ReadingCatalogChapter;
  readonly before: readonly M2ReadingCatalogChapter[];
  readonly after: readonly M2ReadingCatalogChapter[];
}

export interface M2ReadingCatalogChapter {
  readonly index: number;
  readonly position: number;
  readonly readablePosition: number | null;
  readonly title: string;
  readonly navigable: boolean;
  readonly level?: number;
}

export interface M2ReadingEntryWindow {
  readonly startScalar: number;
  readonly endScalar: number;
  readonly totalScalars: number;
  readonly requestedScalar: number;
}

export interface M2ReadingCatalogPageParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly offset?: number;
  readonly limit: number;
  readonly revision?: string;
}

export type M2ReadingCatalogPageData = M2ReadingCatalogPageDataMissing | M2ReadingCatalogPageDataChanged | M2ReadingCatalogPageDataReady;

export interface M2ReadingCatalogPageDataMissing {
  readonly kind: "missing";
  readonly sourceId: string;
  readonly bookId: string;
}

export type M2ReadingCatalogPageDataMissingKind = "missing";

export interface M2ReadingCatalogPageDataChanged {
  readonly kind: "changed";
  readonly sourceId: string;
  readonly bookId: string;
  readonly revision: string;
}

export type M2ReadingCatalogPageDataChangedKind = "changed";

export interface M2ReadingCatalogPageDataReady {
  readonly kind: "ready";
  readonly sourceId: string;
  readonly bookId: string;
  readonly revision: string;
  readonly offset: number;
  readonly chapterCount: number;
  readonly readableChapterCount: number;
  readonly entries: readonly M2ReadingCatalogChapter[];
}

export type M2ReadingCatalogPageDataReadyKind = "ready";

export interface M2ReadingDocumentWindowParams {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly startScalar: number;
  readonly scalarLimit: number;
  readonly positionContext: M2RemoteContentPositionContext;
}

export type M2ReadingDocumentWindowData = M2ReadingDocumentWindowDataMissing | M2ReadingDocumentWindowDataReady;

export interface M2ReadingDocumentWindowDataMissing {
  readonly kind: "missing";
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly reason: string;
}

export type M2ReadingDocumentWindowDataMissingKind = "missing";

export interface M2ReadingDocumentWindowDataReady {
  readonly kind: "ready";
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly positionScope: M2RemoteContentPositionScope;
  readonly startScalar: number;
  readonly endScalar: number;
  readonly totalScalars: number;
  readonly hasMore: boolean;
  readonly content: string;
  readonly blocks: readonly M2ReadingDocumentBlockData[];
  readonly baseUrl: string | null;
  readonly chapterTitle: string;
}

export type M2ReadingDocumentWindowDataReadyKind = "ready";

export interface M2SourceImageRequestParams {
  readonly sourceId: string;
  readonly imageUrl: string;
  readonly baseUrl?: string;
  readonly source?: JsonObject | null;
  readonly expectedSourceVersion?: string;
}

export interface M2SourceImageRequestData {
  readonly request: M2HostHttpRequest;
  readonly coverDecodeJs?: string;
}

export type M2CacheClearParams = M2CacheClearParamsAll | M2CacheClearParamsCache | M2CacheClearParamsBook | M2CacheClearParamsChapter;

export interface M2CacheClearParamsAll {
  readonly scope: "all";
  readonly operationId?: string | null;
  readonly sequence?: number | null;
}

export type M2CacheClearParamsAllScope = "all";

export interface M2CacheClearParamsCache {
  readonly scope: "cache";
  readonly operationId?: string | null;
  readonly sequence?: number | null;
}

export type M2CacheClearParamsCacheScope = "cache";

export interface M2CacheClearParamsBook {
  readonly scope: "book";
  readonly sourceId: string;
  readonly bookId: string;
  readonly operationId?: string | null;
  readonly sequence?: number | null;
  readonly expectedCatalogVersion?: string;
}

export type M2CacheClearParamsBookScope = "book";

export interface M2CacheClearParamsChapter {
  readonly scope: "chapter";
  readonly sourceId: string;
  readonly bookId: string;
  readonly operationId?: string | null;
  readonly sequence?: number | null;
  readonly chapterIndex: number;
  readonly expectedCatalogVersion?: string;
  readonly expectedChapterId?: string;
}

export type M2CacheClearParamsChapterScope = "chapter";

export interface M2CacheClearData {
  readonly scope: M2CacheClearScope;
  readonly cacheEntriesRemoved: number;
  readonly chapterEntriesRemoved: number;
  readonly queueEntriesRemoved: number;
  readonly removedContentBytes: number;
}

export type M2CacheClearScope = "all" | "cache" | "book" | "chapter";

export interface M2CacheClearOperationQueryParams {
  readonly operationId?: string | null;
  readonly expected?: M2CacheClearParams | null;
}

export interface M2CacheClearOperationQueryData {
  readonly head: M2ReadingOperationBinding | null;
  readonly receipt: M2CacheClearOperationReceipt | null;
}

export interface M2CacheClearOperationReceipt {
  readonly binding: M2ReadingOperationBinding;
  readonly phase: M2CacheClearOperationReceiptPhase;
  readonly result: M2CacheClearData;
}

export type M2CacheClearOperationReceiptPhase = "committed" | "settled";

export interface M2BrowserInteractiveSmokeParams {
  readonly capability: "browser.interactive";
  readonly params: M2HostBrowserInteractiveRequest;
}

export type M2BrowserInteractiveSmokeParamsCapability = "browser.interactive";

export interface M2HostBrowserInteractiveRequest {
  readonly url: string;
  readonly title?: string;
  readonly awaitCompletion?: boolean;
  readonly refetchAfterSuccess?: boolean;
}

export interface M2HostBrowserInteractiveResponse {
  readonly accepted: boolean;
  readonly completed: boolean;
  readonly finalUrl?: string;
}

export interface M2BrowserInteractiveCompleteParams {
  readonly operationId: number;
  readonly result: M2HostBrowserInteractiveResponse;
}

export interface M2CaptchaVerifySmokeParams {
  readonly capability: "captcha.verify";
  readonly params: M2HostCaptchaVerifyRequest;
}

export type M2CaptchaVerifySmokeParamsCapability = "captcha.verify";

export interface M2HostCaptchaVerifyRequest {
  readonly imageUrl: string;
}

export interface M2HostCaptchaVerifyResponse {
  readonly code: string;
}

export interface M2CaptchaVerifyCompleteParams {
  readonly operationId: number;
  readonly result: M2HostCaptchaVerifyResponse;
}

export interface M2SourceLoginInspectParams {
  readonly sourceId: string;
  readonly loginInfo?: JsonObject;
  readonly loginHeader?: JsonObject;
}

export interface M2SourceLoginInspectData {
  readonly sourceId: string;
  readonly mode: M2SourceLoginInspectDataMode;
  readonly fields: readonly M2SourceLoginField[];
  readonly loginUrl?: string | null;
}

export type M2SourceLoginInspectDataMode = "form" | "webview" | "none";

export interface M2SourceLoginField {
  readonly name: string;
  readonly type: string;
  readonly label?: string;
  readonly action?: string;
  readonly default?: string;
  readonly hint?: string;
  readonly options?: readonly string[];
  readonly countdown?: number;
}

export interface M2SourceLoginSubmitParams {
  readonly sourceId: string;
  readonly fields?: Readonly<Record<string, string>>;
  readonly action?: string | null;
  readonly responseBody?: string | null;
  readonly loginInfo?: JsonObject;
  readonly loginHeader?: JsonObject;
}

export interface M2SourceLoginSubmitData {
  readonly sourceId: string;
  readonly mode: M2SourceLoginSubmitDataMode;
  readonly request?: M2HostHttpRequest;
  readonly updatedLoginHeader?: JsonValue;
  readonly updatedLoginInfo?: JsonValue;
  readonly removedLoginHeader?: boolean;
}

export type M2SourceLoginSubmitDataMode = "form" | "webview" | "none";

export interface M2HttpExecuteHostRequest {
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: "host.request";
  readonly operationId: number;
  readonly capability: "http.execute";
  readonly params: M2HostHttpRequest;
  readonly deliveryId?: number;
}

export type M2HttpExecuteHostRequestType = "host.request";

export type M2HttpExecuteHostRequestCapability = "http.execute";

export interface M2CookieGetHostRequest {
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: "host.request";
  readonly operationId: number;
  readonly capability: "cookie.get";
  readonly params: M2HostCookieGetRequest;
  readonly deliveryId?: number;
}

export type M2CookieGetHostRequestType = "host.request";

export type M2CookieGetHostRequestCapability = "cookie.get";

export interface M2CookieSetHostRequest {
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: "host.request";
  readonly operationId: number;
  readonly capability: "cookie.set";
  readonly params: M2HostCookieSetRequest;
  readonly deliveryId?: number;
}

export type M2CookieSetHostRequestType = "host.request";

export type M2CookieSetHostRequestCapability = "cookie.set";

export interface M2WebViewEvaluateJavaScriptHostRequest {
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: "host.request";
  readonly operationId: number;
  readonly capability: "webview.evaluateJavaScript";
  readonly params: M2HostWebViewEvaluateJavaScriptRequest;
  readonly deliveryId?: number;
}

export type M2WebViewEvaluateJavaScriptHostRequestType = "host.request";

export type M2WebViewEvaluateJavaScriptHostRequestCapability = "webview.evaluateJavaScript";

export interface M2MediaDownloadHostRequest {
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: "host.request";
  readonly operationId: number;
  readonly capability: "media.download";
  readonly params: M2HostMediaDownloadRequest;
  readonly deliveryId?: number;
}

export type M2MediaDownloadHostRequestType = "host.request";

export type M2MediaDownloadHostRequestCapability = "media.download";

export interface M2ProtocolErrorEvent {
  readonly deliveryId?: number;
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: "error";
  readonly error: M2ProtocolError;
}

export type M2ProtocolErrorEventType = "error";

export interface M2BrowserInteractiveHostRequest {
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: "host.request";
  readonly operationId: number;
  readonly capability: "browser.interactive";
  readonly params: M2HostBrowserInteractiveRequest;
  readonly deliveryId?: number;
}

export type M2BrowserInteractiveHostRequestType = "host.request";

export type M2BrowserInteractiveHostRequestCapability = "browser.interactive";

export interface M2CaptchaVerifyHostRequest {
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: "host.request";
  readonly operationId: number;
  readonly capability: "captcha.verify";
  readonly params: M2HostCaptchaVerifyRequest;
  readonly deliveryId?: number;
}

export type M2CaptchaVerifyHostRequestType = "host.request";

export type M2CaptchaVerifyHostRequestCapability = "captcha.verify";
