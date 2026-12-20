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

import type { M2BookDetailData, M2BookDetailParams, M2BookSearchData, M2BookSearchParams, M2BookTocData, M2BookTocParams, M2BrowserInteractiveCompleteParams, M2BrowserInteractiveSmokeParams, M2CacheBookPrefetchData, M2CacheBookPrefetchParams, M2CacheBookStatusData, M2CacheBookStatusParams, M2CacheChapterMaterializationReportData, M2CacheChapterMaterializationReportParams, M2CacheClearData, M2CacheClearOperationQueryData, M2CacheClearOperationQueryParams, M2CacheClearOperationReceipt, M2CacheClearParams, M2CacheDownloadOperationQueryParams, M2CacheDownloadOperationSettleParams, M2CacheDownloadTaskParams, M2CacheDownloadTaskResult, M2CacheStorageCleanupOperationQueryParams, M2CacheStorageCleanupOperationReceipt, M2CacheStorageCleanupOperationSettleParams, M2CacheStorageData, M2CacheStorageParams, M2CaptchaVerifyCompleteParams, M2CaptchaVerifySmokeParams, M2ChangeBookSourceData, M2ChangeBookSourceParams, M2ChapterContentData, M2ChapterContentParams, M2CookieGetCompleteParams, M2CookieGetSmokeParams, M2CookieSetCompleteParams, M2CookieSetSmokeParams, M2DirectoryTargetResolveDataV2, M2DirectoryTargetResolveParamsV2, M2DirectoryViewOpenDataV2, M2DirectoryViewOpenParamsV2, M2DirectoryViewPageDataV2, M2DirectoryViewPageParamsV2, M2DownloadOperationQueryData, M2DownloadOperationReceipt, M2EmptyParams, M2HostBrowserInteractiveResponse, M2HostCaptchaVerifyResponse, M2HostCookieGetResponse, M2HostCookieSetResponse, M2HostErrorParams, M2HostHttpResponse, M2HostMediaDownloadResponse, M2HostWebViewEvaluateJavaScriptResponse, M2HttpExecuteCompleteParams, M2HttpExecuteSmokeParams, M2MediaDownloadCompleteParams, M2MediaDownloadSmokeParams, M2ReadingCatalogPageData, M2ReadingCatalogPageParams, M2ReadingDocumentWindowData, M2ReadingDocumentWindowParams, M2ReadingEntryPrepareData, M2ReadingEntryPrepareParams, M2ReadingEntrySnapshotData, M2ReadingEntrySnapshotParams, M2ReadingOperationBinding, M2ReadingPreparationData, M2ReadingPreparationParams, M2RuleSubDeleteData, M2RuleSubGetData, M2RuleSubKeyParams, M2RuleSubListData, M2RuleSubPutData, M2RuleSubPutParams, M2RuleSubUpdatePreviewData, M2RuleSubUpdatePreviewParams, M2RulesMutationApplyParams, M2RulesMutationQueryData, M2RulesMutationQueryParams, M2RulesMutationReceipt, M2RuntimeCancelData, M2RuntimeCancelParams, M2RuntimeSetHostCapabilitiesData, M2RuntimeSetHostCapabilitiesParams, M2SearchBookBatchGetData, M2SearchBookBatchGetParams, M2SearchBookDeleteData, M2SearchBookGetData, M2SearchBookKeyParams, M2SearchBookListData, M2SearchBookListParams, M2SearchBookPutData, M2SearchBookPutParams, M2SearchBookRelatedData, M2SearchBookRelatedParams, M2SearchHistoryAddData, M2SearchHistoryAddParams, M2SearchHistoryClearData, M2SearchHistoryClearParams, M2SearchHistoryListData, M2SearchHistoryListParams, M2SearchKeywordDeleteData, M2SearchKeywordKeyParams, M2SourceCheckEphemeralRunParams, M2SourceCheckParams, M2SourceCheckReportClearData, M2SourceCheckReportClearParams, M2SourceCheckResultData, M2SourceCheckRunParams, M2SourceDebugData, M2SourceDebugParams, M2SourceDeleteData, M2SourceDeleteParams, M2SourceExportData, M2SourceExportParams, M2SourceGroupCatalogData, M2SourceGroupCatalogParams, M2SourceImageRequestData, M2SourceImageRequestParams, M2SourceImportData, M2SourceImportParams, M2SourceListData, M2SourceListParams, M2SourceLoginInspectData, M2SourceLoginInspectParams, M2SourceLoginSubmitData, M2SourceLoginSubmitParams, M2SourceSwitchCommitData, M2SourceSwitchCommitParams, M2SourceSwitchFinalizeData, M2SourceSwitchPendingListData, M2SourceSwitchRecoverData, M2SourceSwitchRollbackData, M2SourceSwitchTransactionParams, M2SourceSwitchTransactionQueryData, M2SourceSwitchTransactionQueryParams, M2SourceUpdateData, M2SourceUpdateParams, M2WebViewEvaluateJavaScriptCompleteParams, M2WebViewEvaluateJavaScriptSmokeParams } from './ReaderProtocolM2Models.ts';

/** M2 typed RPC method table (82 methods). */
export interface ReaderM2RpcDescriptor {
  readonly method: string;
  readonly hasParams: boolean;
}

export interface ReaderM2RpcMethodMap {
  readonly "book.detail": { readonly params: M2BookDetailParams; readonly result: M2BookDetailData };
  readonly "book.search": { readonly params: M2BookSearchParams; readonly result: M2BookSearchData };
  readonly "book.toc": { readonly params: M2BookTocParams; readonly result: M2BookTocData };
  readonly "cache.book.prefetch": { readonly params: M2CacheBookPrefetchParams; readonly result: M2CacheBookPrefetchData };
  readonly "cache.book.status": { readonly params: M2CacheBookStatusParams; readonly result: M2CacheBookStatusData };
  readonly "cache.chapter.materialization.report": { readonly params: M2CacheChapterMaterializationReportParams; readonly result: M2CacheChapterMaterializationReportData };
  readonly "cache.clear": { readonly params: M2CacheClearParams; readonly result: M2CacheClearData };
  readonly "cache.clear.operation.query": { readonly params: M2CacheClearOperationQueryParams; readonly result: M2CacheClearOperationQueryData };
  readonly "cache.clear.operation.settle": { readonly params: M2ReadingOperationBinding; readonly result: M2CacheClearOperationReceipt };
  readonly "cache.download.cancel": { readonly params: M2CacheDownloadTaskParams; readonly result: M2CacheDownloadTaskResult };
  readonly "cache.download.operation.query": { readonly params: M2CacheDownloadOperationQueryParams; readonly result: M2DownloadOperationQueryData };
  readonly "cache.download.operation.settle": { readonly params: M2CacheDownloadOperationSettleParams; readonly result: M2DownloadOperationReceipt };
  readonly "cache.download.pause": { readonly params: M2CacheDownloadTaskParams; readonly result: M2CacheDownloadTaskResult };
  readonly "cache.download.resume": { readonly params: M2CacheDownloadTaskParams; readonly result: M2CacheDownloadTaskResult };
  readonly "cache.storage.cleanup": { readonly params: M2CacheStorageParams; readonly result: M2CacheStorageData };
  readonly "cache.storage.cleanup.operation.query": { readonly params: M2CacheStorageCleanupOperationQueryParams; readonly result: M2CacheStorageCleanupOperationReceipt };
  readonly "cache.storage.cleanup.operation.settle": { readonly params: M2CacheStorageCleanupOperationSettleParams; readonly result: M2CacheStorageCleanupOperationReceipt };
  readonly "cache.storage.summary": { readonly params: M2CacheStorageParams; readonly result: M2CacheStorageData };
  readonly "change.bookSource": { readonly params: M2ChangeBookSourceParams; readonly result: M2ChangeBookSourceData };
  readonly "chapter.content": { readonly params: M2ChapterContentParams; readonly result: M2ChapterContentData };
  readonly "host.complete.BrowserInteractive": { readonly params: M2BrowserInteractiveCompleteParams; readonly result: M2EmptyParams };
  readonly "host.complete.CaptchaVerify": { readonly params: M2CaptchaVerifyCompleteParams; readonly result: M2EmptyParams };
  readonly "host.complete.CookieGet": { readonly params: M2CookieGetCompleteParams; readonly result: M2EmptyParams };
  readonly "host.complete.CookieSet": { readonly params: M2CookieSetCompleteParams; readonly result: M2EmptyParams };
  readonly "host.complete.HttpExecute": { readonly params: M2HttpExecuteCompleteParams; readonly result: M2EmptyParams };
  readonly "host.complete.MediaDownload": { readonly params: M2MediaDownloadCompleteParams; readonly result: M2EmptyParams };
  readonly "host.complete.WebViewEvaluateJavaScript": { readonly params: M2WebViewEvaluateJavaScriptCompleteParams; readonly result: M2EmptyParams };
  readonly "host.error": { readonly params: M2HostErrorParams; readonly result: M2EmptyParams };
  readonly "reading.catalog.page": { readonly params: M2ReadingCatalogPageParams; readonly result: M2ReadingCatalogPageData };
  readonly "reading.directory.target.resolve.v2": { readonly params: M2DirectoryTargetResolveParamsV2; readonly result: M2DirectoryTargetResolveDataV2 };
  readonly "reading.directory.view.open.v2": { readonly params: M2DirectoryViewOpenParamsV2; readonly result: M2DirectoryViewOpenDataV2 };
  readonly "reading.directory.view.page.v2": { readonly params: M2DirectoryViewPageParamsV2; readonly result: M2DirectoryViewPageDataV2 };
  readonly "reading.document.window": { readonly params: M2ReadingDocumentWindowParams; readonly result: M2ReadingDocumentWindowData };
  readonly "reading.entry.prepare": { readonly params: M2ReadingEntryPrepareParams; readonly result: M2ReadingEntryPrepareData };
  readonly "reading.entry.snapshot": { readonly params: M2ReadingEntrySnapshotParams; readonly result: M2ReadingEntrySnapshotData };
  readonly "reading.preparation": { readonly params: M2ReadingPreparationParams; readonly result: M2ReadingPreparationData };
  readonly "rule-sub.delete": { readonly params: M2RuleSubKeyParams; readonly result: M2RuleSubDeleteData };
  readonly "rule-sub.get": { readonly params: M2RuleSubKeyParams; readonly result: M2RuleSubGetData };
  readonly "rule-sub.list": { readonly params: M2EmptyParams; readonly result: M2RuleSubListData };
  readonly "rule-sub.put": { readonly params: M2RuleSubPutParams; readonly result: M2RuleSubPutData };
  readonly "rule-sub.update.preview.v1": { readonly params: M2RuleSubUpdatePreviewParams; readonly result: M2RuleSubUpdatePreviewData };
  readonly "rules.mutation.apply": { readonly params: M2RulesMutationApplyParams; readonly result: M2RulesMutationReceipt };
  readonly "rules.mutation.query": { readonly params: M2RulesMutationQueryParams; readonly result: M2RulesMutationQueryData };
  readonly "runtime.cancel": { readonly params: M2RuntimeCancelParams; readonly result: M2RuntimeCancelData };
  readonly "runtime.hostSmoke.BrowserInteractive": { readonly params: M2BrowserInteractiveSmokeParams; readonly result: M2HostBrowserInteractiveResponse };
  readonly "runtime.hostSmoke.CaptchaVerify": { readonly params: M2CaptchaVerifySmokeParams; readonly result: M2HostCaptchaVerifyResponse };
  readonly "runtime.hostSmoke.CookieGet": { readonly params: M2CookieGetSmokeParams; readonly result: M2HostCookieGetResponse };
  readonly "runtime.hostSmoke.CookieSet": { readonly params: M2CookieSetSmokeParams; readonly result: M2HostCookieSetResponse };
  readonly "runtime.hostSmoke.HttpExecute": { readonly params: M2HttpExecuteSmokeParams; readonly result: M2HostHttpResponse };
  readonly "runtime.hostSmoke.MediaDownload": { readonly params: M2MediaDownloadSmokeParams; readonly result: M2HostMediaDownloadResponse };
  readonly "runtime.hostSmoke.WebViewEvaluateJavaScript": { readonly params: M2WebViewEvaluateJavaScriptSmokeParams; readonly result: M2HostWebViewEvaluateJavaScriptResponse };
  readonly "runtime.setHostCapabilities": { readonly params: M2RuntimeSetHostCapabilitiesParams; readonly result: M2RuntimeSetHostCapabilitiesData };
  readonly "search-book.batch.get": { readonly params: M2SearchBookBatchGetParams; readonly result: M2SearchBookBatchGetData };
  readonly "search-book.delete": { readonly params: M2SearchBookKeyParams; readonly result: M2SearchBookDeleteData };
  readonly "search-book.get": { readonly params: M2SearchBookKeyParams; readonly result: M2SearchBookGetData };
  readonly "search-book.list": { readonly params: M2SearchBookListParams; readonly result: M2SearchBookListData };
  readonly "search-book.put": { readonly params: M2SearchBookPutParams; readonly result: M2SearchBookPutData };
  readonly "search-book.related": { readonly params: M2SearchBookRelatedParams; readonly result: M2SearchBookRelatedData };
  readonly "search-keyword.delete": { readonly params: M2SearchKeywordKeyParams; readonly result: M2SearchKeywordDeleteData };
  readonly "search.history.add": { readonly params: M2SearchHistoryAddParams; readonly result: M2SearchHistoryAddData };
  readonly "search.history.clear": { readonly params: M2SearchHistoryClearParams; readonly result: M2SearchHistoryClearData };
  readonly "search.history.list": { readonly params: M2SearchHistoryListParams; readonly result: M2SearchHistoryListData };
  readonly "source.check": { readonly params: M2SourceCheckParams; readonly result: M2SourceCheckResultData };
  readonly "source.check.ephemeral.run": { readonly params: M2SourceCheckEphemeralRunParams; readonly result: M2SourceCheckResultData };
  readonly "source.check.report.clear": { readonly params: M2SourceCheckReportClearParams; readonly result: M2SourceCheckReportClearData };
  readonly "source.check.run": { readonly params: M2SourceCheckRunParams; readonly result: M2SourceCheckResultData };
  readonly "source.debug": { readonly params: M2SourceDebugParams; readonly result: M2SourceDebugData };
  readonly "source.delete": { readonly params: M2SourceDeleteParams; readonly result: M2SourceDeleteData };
  readonly "source.export": { readonly params: M2SourceExportParams; readonly result: M2SourceExportData };
  readonly "source.group.catalog": { readonly params: M2SourceGroupCatalogParams; readonly result: M2SourceGroupCatalogData };
  readonly "source.imageRequest": { readonly params: M2SourceImageRequestParams; readonly result: M2SourceImageRequestData };
  readonly "source.import": { readonly params: M2SourceImportParams; readonly result: M2SourceImportData };
  readonly "source.list": { readonly params: M2SourceListParams; readonly result: M2SourceListData };
  readonly "source.login.inspect": { readonly params: M2SourceLoginInspectParams; readonly result: M2SourceLoginInspectData };
  readonly "source.login.submit": { readonly params: M2SourceLoginSubmitParams; readonly result: M2SourceLoginSubmitData };
  readonly "source.switch.commit": { readonly params: M2SourceSwitchCommitParams; readonly result: M2SourceSwitchCommitData };
  readonly "source.switch.finalize": { readonly params: M2SourceSwitchTransactionParams; readonly result: M2SourceSwitchFinalizeData };
  readonly "source.switch.pending.list": { readonly params: M2EmptyParams; readonly result: M2SourceSwitchPendingListData };
  readonly "source.switch.recover": { readonly params: M2EmptyParams; readonly result: M2SourceSwitchRecoverData };
  readonly "source.switch.rollback": { readonly params: M2SourceSwitchTransactionParams; readonly result: M2SourceSwitchRollbackData };
  readonly "source.switch.transaction.query": { readonly params: M2SourceSwitchTransactionQueryParams; readonly result: M2SourceSwitchTransactionQueryData };
  readonly "source.update": { readonly params: M2SourceUpdateParams; readonly result: M2SourceUpdateData };
}

export type ReaderM2MethodName = keyof ReaderM2RpcMethodMap;

export const READER_M2_RPC_DESCRIPTORS: Readonly<Record<ReaderM2MethodName, ReaderM2RpcDescriptor>> = {
  "book.detail": { method: "book.detail", hasParams: true },
  "book.search": { method: "book.search", hasParams: true },
  "book.toc": { method: "book.toc", hasParams: true },
  "cache.book.prefetch": { method: "cache.book.prefetch", hasParams: true },
  "cache.book.status": { method: "cache.book.status", hasParams: true },
  "cache.chapter.materialization.report": { method: "cache.chapter.materialization.report", hasParams: true },
  "cache.clear": { method: "cache.clear", hasParams: true },
  "cache.clear.operation.query": { method: "cache.clear.operation.query", hasParams: true },
  "cache.clear.operation.settle": { method: "cache.clear.operation.settle", hasParams: true },
  "cache.download.cancel": { method: "cache.download.cancel", hasParams: true },
  "cache.download.operation.query": { method: "cache.download.operation.query", hasParams: true },
  "cache.download.operation.settle": { method: "cache.download.operation.settle", hasParams: true },
  "cache.download.pause": { method: "cache.download.pause", hasParams: true },
  "cache.download.resume": { method: "cache.download.resume", hasParams: true },
  "cache.storage.cleanup": { method: "cache.storage.cleanup", hasParams: true },
  "cache.storage.cleanup.operation.query": { method: "cache.storage.cleanup.operation.query", hasParams: true },
  "cache.storage.cleanup.operation.settle": { method: "cache.storage.cleanup.operation.settle", hasParams: true },
  "cache.storage.summary": { method: "cache.storage.summary", hasParams: true },
  "change.bookSource": { method: "change.bookSource", hasParams: true },
  "chapter.content": { method: "chapter.content", hasParams: true },
  "host.complete.BrowserInteractive": { method: "host.complete.BrowserInteractive", hasParams: true },
  "host.complete.CaptchaVerify": { method: "host.complete.CaptchaVerify", hasParams: true },
  "host.complete.CookieGet": { method: "host.complete.CookieGet", hasParams: true },
  "host.complete.CookieSet": { method: "host.complete.CookieSet", hasParams: true },
  "host.complete.HttpExecute": { method: "host.complete.HttpExecute", hasParams: true },
  "host.complete.MediaDownload": { method: "host.complete.MediaDownload", hasParams: true },
  "host.complete.WebViewEvaluateJavaScript": { method: "host.complete.WebViewEvaluateJavaScript", hasParams: true },
  "host.error": { method: "host.error", hasParams: true },
  "reading.catalog.page": { method: "reading.catalog.page", hasParams: true },
  "reading.directory.target.resolve.v2": { method: "reading.directory.target.resolve.v2", hasParams: true },
  "reading.directory.view.open.v2": { method: "reading.directory.view.open.v2", hasParams: true },
  "reading.directory.view.page.v2": { method: "reading.directory.view.page.v2", hasParams: true },
  "reading.document.window": { method: "reading.document.window", hasParams: true },
  "reading.entry.prepare": { method: "reading.entry.prepare", hasParams: true },
  "reading.entry.snapshot": { method: "reading.entry.snapshot", hasParams: true },
  "reading.preparation": { method: "reading.preparation", hasParams: true },
  "rule-sub.delete": { method: "rule-sub.delete", hasParams: true },
  "rule-sub.get": { method: "rule-sub.get", hasParams: true },
  "rule-sub.list": { method: "rule-sub.list", hasParams: true },
  "rule-sub.put": { method: "rule-sub.put", hasParams: true },
  "rule-sub.update.preview.v1": { method: "rule-sub.update.preview.v1", hasParams: true },
  "rules.mutation.apply": { method: "rules.mutation.apply", hasParams: true },
  "rules.mutation.query": { method: "rules.mutation.query", hasParams: true },
  "runtime.cancel": { method: "runtime.cancel", hasParams: true },
  "runtime.hostSmoke.BrowserInteractive": { method: "runtime.hostSmoke.BrowserInteractive", hasParams: true },
  "runtime.hostSmoke.CaptchaVerify": { method: "runtime.hostSmoke.CaptchaVerify", hasParams: true },
  "runtime.hostSmoke.CookieGet": { method: "runtime.hostSmoke.CookieGet", hasParams: true },
  "runtime.hostSmoke.CookieSet": { method: "runtime.hostSmoke.CookieSet", hasParams: true },
  "runtime.hostSmoke.HttpExecute": { method: "runtime.hostSmoke.HttpExecute", hasParams: true },
  "runtime.hostSmoke.MediaDownload": { method: "runtime.hostSmoke.MediaDownload", hasParams: true },
  "runtime.hostSmoke.WebViewEvaluateJavaScript": { method: "runtime.hostSmoke.WebViewEvaluateJavaScript", hasParams: true },
  "runtime.setHostCapabilities": { method: "runtime.setHostCapabilities", hasParams: true },
  "search-book.batch.get": { method: "search-book.batch.get", hasParams: true },
  "search-book.delete": { method: "search-book.delete", hasParams: true },
  "search-book.get": { method: "search-book.get", hasParams: true },
  "search-book.list": { method: "search-book.list", hasParams: true },
  "search-book.put": { method: "search-book.put", hasParams: true },
  "search-book.related": { method: "search-book.related", hasParams: true },
  "search-keyword.delete": { method: "search-keyword.delete", hasParams: true },
  "search.history.add": { method: "search.history.add", hasParams: true },
  "search.history.clear": { method: "search.history.clear", hasParams: true },
  "search.history.list": { method: "search.history.list", hasParams: true },
  "source.check": { method: "source.check", hasParams: true },
  "source.check.ephemeral.run": { method: "source.check.ephemeral.run", hasParams: true },
  "source.check.report.clear": { method: "source.check.report.clear", hasParams: true },
  "source.check.run": { method: "source.check.run", hasParams: true },
  "source.debug": { method: "source.debug", hasParams: true },
  "source.delete": { method: "source.delete", hasParams: true },
  "source.export": { method: "source.export", hasParams: true },
  "source.group.catalog": { method: "source.group.catalog", hasParams: true },
  "source.imageRequest": { method: "source.imageRequest", hasParams: true },
  "source.import": { method: "source.import", hasParams: true },
  "source.list": { method: "source.list", hasParams: true },
  "source.login.inspect": { method: "source.login.inspect", hasParams: true },
  "source.login.submit": { method: "source.login.submit", hasParams: true },
  "source.switch.commit": { method: "source.switch.commit", hasParams: true },
  "source.switch.finalize": { method: "source.switch.finalize", hasParams: true },
  "source.switch.pending.list": { method: "source.switch.pending.list", hasParams: true },
  "source.switch.recover": { method: "source.switch.recover", hasParams: true },
  "source.switch.rollback": { method: "source.switch.rollback", hasParams: true },
  "source.switch.transaction.query": { method: "source.switch.transaction.query", hasParams: true },
  "source.update": { method: "source.update", hasParams: true },
};
