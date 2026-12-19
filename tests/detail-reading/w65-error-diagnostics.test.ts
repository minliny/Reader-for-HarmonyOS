import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_OHOS_URL_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.url': STRICT_OHOS_URL_STUB,
  },
  suffixes: READING_COMMON_SUFFIXES,
});

const {
  classifyRemoteReadingCommandFailure,
  remoteReadingFailureMessageWithDetails,
  remoteReadingPublicationFailureOf,
  remoteReadingRecoveryHintOf,
  RemoteReadingGatewayError,
} = await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const {
  RemoteReadingSourceError,
  classifyChapterBody,
  isRemoteSourceFailureKind,
  remoteReadingFailureKindOf,
  verdictForFailureKind,
} = await import('../../entry/src/main/ets/common/reading/RemoteContentAdmission.ts');
const { readingFailureHint } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReadingFailurePresentation.ts');
const { requestLocalBook, loadLocalReadingToc } =
  await import('../../entry/src/main/ets/common/reading/LocalReadingToc.ts');
const { readReadingEntrySnapshot } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntrySnapshot.ts');
const { readingOfflineFailureReason } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { readingOfflineFailureHint } =
  await import('../../entry/src/main/ets/common/reading/ReadingOfflineFailure.ts');
const { detailChapterEmptyText, detailLoadingOrBlockedMessage } =
  await import('../../entry/src/main/ets/features/reading/presentation/DetailDirectorySummaryPolicy.ts');
const {
  syncFailureMessage,
  WEBDAV_BUSY,
  WEBDAV_FAILURE,
  WEBDAV_INVALID_BACKUP,
  WEBDAV_RESOURCE_EXHAUSTED,
  WEBDAV_STORAGE_APPLY_NOT_CONFIRMED,
  WEBDAV_THEME_LEGACY_SCHEME_UNAVAILABLE,
  WEBDAV_TIMEOUT,
} = await import('../../entry/src/main/ets/features/sync/application/SyncWebDavCodec.ts');
const { SourceSwitchHost } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
hooks.deregister();

function diagnostic(overrides: Record<string, unknown> = {}): never {
  return {
    sourceId: 's1',
    bookId: 'b1',
    tocUrl: 'https://example.test/toc',
    returnedEntryCount: 0,
    ...overrides,
  } as never;
}

function source(relative: string): string {
  return readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8');
}

test('SOURCE_LOGIN_REQUIRED and SOURCE_LOGIN_CHECK_FAILED classify as SOURCE_AUTH_REQUIRED before HTTP failure', () => {
  for (const reason of ['SOURCE_LOGIN_REQUIRED', 'SOURCE_LOGIN_CHECK_FAILED']) {
    const wrapped = classifyRemoteReadingCommandFailure('chapter.content', {
      event: { error: { code: 'INTERNAL', message: 'source requires login', details: { reason, category: 'SOURCE_HTTP_FAILED' } } },
    });
    assert.equal(wrapped.code, 'commandFailed');
    assert.equal(wrapped.category, 'SOURCE_AUTH_REQUIRED');
    assert.equal(remoteReadingFailureKindOf(wrapped), 'SOURCE_AUTH_REQUIRED');
    assert.equal(isRemoteSourceFailureKind('SOURCE_AUTH_REQUIRED'), true);
    assert.match(readingFailureHint('source requires login', remoteReadingFailureKindOf(wrapped)), /登录或验证/);
  }

  // Negative: an ordinary source HTTP failure keeps the network/source diagnosis.
  const httpFailure = classifyRemoteReadingCommandFailure('chapter.content', {
    event: { error: { code: 'INTERNAL', message: 'HTTP 503', details: { category: 'SOURCE_HTTP_FAILED', reason: 'SOURCE_HTTP_FAILED' } } },
  });
  assert.equal(httpFailure.category, 'SOURCE_HTTP_FAILED');
  assert.equal(remoteReadingFailureKindOf(httpFailure), 'SOURCE_HTTP_FAILED');
  assert.equal(readingFailureHint('HTTP 503', remoteReadingFailureKindOf(httpFailure)), '当前网络无法获取正文，请检查网络连接后重试。');
});

test('details.storageReason is preserved on the diagnostic and mapped to precise non-storage hints', () => {
  const cases: Array<{ storageReason: string; kind: string; forbidden: string }> = [
    { storageReason: 'SOURCE_SWITCH_PENDING', kind: 'SOURCE_SWITCH_PENDING', forbidden: '检查存储空间' },
    { storageReason: 'SOURCE_SWITCH_CONFLICT', kind: 'SOURCE_SWITCH_CONFLICT', forbidden: '检查存储空间' },
    { storageReason: 'CATALOG_PUBLICATION_CHANGED', kind: 'CATALOG_PUBLICATION_CHANGED', forbidden: '检查存储空间' },
    { storageReason: 'READING_PREPARATION_FENCE_REJECTED', kind: 'PREPARATION_STALE', forbidden: '检查存储空间' },
    { storageReason: 'LIBRARY_WRITE_SCOPE_STALE', kind: 'LIBRARY_WRITE_SCOPE_STALE', forbidden: '检查存储空间' },
  ];
  for (const item of cases) {
    const failure = classifyRemoteReadingCommandFailure('chapter.content', {
      message: 'storage write rejected',
      details: { category: 'STORAGE_FAILURE', storageReason: item.storageReason },
    });
    assert.equal(failure.code, 'storageFailure');
    assert.equal(failure.diagnostic?.storageReason, item.storageReason);
    const kind = remoteReadingFailureKindOf(failure);
    assert.equal(kind, item.kind, item.storageReason);
    assert.equal(isRemoteSourceFailureKind(kind), false, item.storageReason);
    const hint = readingFailureHint(failure.message, kind);
    assert.equal(hint.includes(item.forbidden), false, item.storageReason);
    assert.ok(hint.length > 0, item.storageReason);
    assert.equal(remoteReadingRecoveryHintOf(failure), item.storageReason);
  }

  // Raw (unclassified) envelopes also resolve the storage reason without the Gateway wrapper.
  assert.equal(
    remoteReadingFailureKindOf({ message: 'rejected', details: { storageReason: 'SOURCE_SWITCH_CONFLICT' } }),
    'SOURCE_SWITCH_CONFLICT',
  );
  assert.equal(
    remoteReadingFailureKindOf({ message: 'rejected', details: { storageReason: 'READING_PREPARATION_FENCE_REJECTED' } }),
    'PREPARATION_STALE',
  );

  // Negative: unknown storage reasons are ignored and keep the generic storage diagnosis.
  const unknown = classifyRemoteReadingCommandFailure('chapter.content', {
    message: 'sqlite io failure',
    details: { category: 'STORAGE_FAILURE', storageReason: 'SOMETHING_ELSE' },
  });
  assert.equal(unknown.diagnostic?.storageReason, undefined);
  assert.equal(remoteReadingFailureKindOf(unknown), 'STORAGE_FAILED');
  assert.match(readingFailureHint(unknown.message, 'STORAGE_FAILED'), /检查存储空间/);
});

test('IDENTITY_MISMATCH and POSITION_CONTEXT_STALE no longer collapse into commandFailed', () => {
  const mismatch = classifyRemoteReadingCommandFailure('cache.book.status', {
    message: 'book identity mismatch',
    details: { category: 'IDENTITY_MISMATCH' },
  });
  assert.equal(mismatch.code, 'identityMismatch');
  assert.equal(mismatch.category, 'IDENTITY_MISMATCH');
  assert.equal(remoteReadingFailureKindOf(mismatch), 'RENDER_FAILED');
  assert.equal(isRemoteSourceFailureKind('RENDER_FAILED'), false);

  const stale = classifyRemoteReadingCommandFailure('chapter.content', {
    message: 'position context stale',
    details: { category: 'POSITION_CONTEXT_STALE' },
  });
  assert.equal(stale.code, 'positionContextStale');
  assert.equal(stale.category, 'POSITION_CONTEXT_STALE');
  assert.equal(remoteReadingFailureKindOf(stale), 'POSITION_CONTEXT_STALE');
  assert.equal(isRemoteSourceFailureKind('POSITION_CONTEXT_STALE'), false);
  assert.match(readingFailureHint('', 'POSITION_CONTEXT_STALE'), /重新打开本章/);
});

test('Core BUSY, TIMEOUT, RESOURCE_EXHAUSTED, and PREPARATION_STALE map to precise kinds and hints', () => {
  const busy = classifyRemoteReadingCommandFailure('chapter.content', { code: 'BUSY', message: 'reader core busy' });
  assert.equal(busy.category, 'SOURCE_RESPONSE_FORMAT');
  assert.equal(remoteReadingFailureKindOf(busy), 'BUSY');
  assert.equal(readingFailureHint('', 'BUSY'), '阅读服务正忙，请稍后重试。');

  const timeout = classifyRemoteReadingCommandFailure('chapter.content', { code: 'TIMEOUT', message: 'request timed out' });
  assert.equal(remoteReadingFailureKindOf(timeout), 'TIMEOUT');
  assert.equal(readingFailureHint('', 'TIMEOUT'), '请求超时，请检查网络后重试。');

  const exhausted = classifyRemoteReadingCommandFailure('chapter.content', {
    code: 'RESOURCE_EXHAUSTED',
    message: 'too many open readers',
  });
  assert.equal(remoteReadingFailureKindOf(exhausted), 'RESOURCE_EXHAUSTED');
  assert.equal(readingFailureHint('', 'RESOURCE_EXHAUSTED'), '当前资源占用过高，请稍后重试。');

  const preparation = classifyRemoteReadingCommandFailure('chapter.content', {
    message: 'preparation fence rejected',
    details: { reason: 'PREPARATION_STALE' },
  });
  assert.equal(remoteReadingFailureKindOf(preparation), 'PREPARATION_STALE');
  assert.equal(readingFailureHint('', 'PREPARATION_STALE'), '阅读准备状态已更新，请重新打开本章后重试。');
  for (const kind of ['BUSY', 'TIMEOUT', 'RESOURCE_EXHAUSTED', 'PREPARATION_STALE'] as const) {
    assert.equal(isRemoteSourceFailureKind(kind), false, kind);
  }
});

test('remoteReadingFailureKindOf does not promote HTTP 504 or cancelled messages to TIMEOUT', () => {
  const gatewayTimeout = classifyRemoteReadingCommandFailure('chapter.content', {
    event: { error: { code: 'INTERNAL', message: 'HTTP 504 Gateway Timeout' } },
  });
  assert.equal(gatewayTimeout.code, 'commandFailed');
  assert.equal(gatewayTimeout.category, 'SOURCE_HTTP_FAILED');
  assert.equal(remoteReadingFailureKindOf(gatewayTimeout), 'SOURCE_HTTP_FAILED');
  assert.equal(isRemoteSourceFailureKind(remoteReadingFailureKindOf(gatewayTimeout)), true);

  const cancelled = classifyRemoteReadingCommandFailure('chapter.content', {
    event: { error: { code: 'CANCELLED', message: 'cancelled while waiting for timeout' } },
  });
  assert.equal(cancelled.code, 'cancelled');
  assert.equal(remoteReadingFailureKindOf(cancelled), 'RENDER_FAILED');

  // Even a response-format-shaped cancelled error must stay a render failure.
  const cancelledResponseFormat = new RemoteReadingGatewayError('cancelled', 'timeout during cancel',
    'chapter.content', undefined, undefined, undefined, 'SOURCE_RESPONSE_FORMAT');
  assert.equal(remoteReadingFailureKindOf(cancelledResponseFormat), 'RENDER_FAILED');

  // Positive: a genuine Core response-format failure still promotes message tokens.
  const coreBusy = new RemoteReadingGatewayError('commandFailed', 'reader core busy',
    'chapter.content', undefined, undefined, undefined, 'SOURCE_RESPONSE_FORMAT');
  assert.equal(remoteReadingFailureKindOf(coreBusy), 'BUSY');
  const coreTimeout = new RemoteReadingGatewayError('commandFailed', 'request timed out',
    'chapter.content', undefined, undefined, undefined, 'SOURCE_RESPONSE_FORMAT');
  assert.equal(remoteReadingFailureKindOf(coreTimeout), 'TIMEOUT');
  const coreExhausted = new RemoteReadingGatewayError('commandFailed', 'too many open readers',
    'chapter.content', undefined, undefined, { code: 'RESOURCE_EXHAUSTED' }, 'SOURCE_RESPONSE_FORMAT');
  assert.equal(remoteReadingFailureKindOf(coreExhausted), 'RESOURCE_EXHAUSTED');
});

test('readingFailureHint supports optional 3rd/4th arguments and keeps positionContextStale precise', () => {
  assert.equal(
    readingFailureHint('', 'STORAGE_FAILED', 'SOURCE_SWITCH_POSITION_PROTECTION'),
    '为保留原书源的阅读进度，暂时无法加载当前书源的正文。你可以换回原书源，或另选书源。',
  );
  assert.equal(
    readingFailureHint('', 'STORAGE_FAILED', 'SQLITE_WRITE_FAILURE'),
    '本地内容写入失败，请检查存储空间或稍后重试。',
  );
  assert.equal(
    readingFailureHint('', 'STORAGE_FAILED', 'OTHER_STORAGE_FAILURE'),
    '本地内容写入失败，请检查存储空间或稍后重试。',
  );
  // Position stale keeps its own recovery copy even when a publication failure is present.
  assert.match(
    readingFailureHint('', 'POSITION_CONTEXT_STALE', 'SOURCE_SWITCH_POSITION_PROTECTION'),
    /重新打开本章/,
  );
  assert.match(
    readingFailureHint('', 'POSITION_CONTEXT_STALE', undefined, 'reimport_original_with_position_migration'),
    /重新导入本地原书/,
  );
  assert.match(
    readingFailureHint('', 'POSITION_CONTEXT_STALE', undefined, 'check_processing_settings'),
    /简繁转换和正文替换/,
  );
  // Recovery hint wins over a generic storage failure; publication failure still applies when present.
  assert.match(readingFailureHint('', 'STORAGE_FAILED', undefined, 'SOURCE_SWITCH_CONFLICT'), /换源状态发生冲突/);
  assert.match(readingFailureHint('', 'STORAGE_FAILED', undefined, 'READING_PREPARATION_FENCE_REJECTED'), /阅读准备状态已更新/);
  // Two-argument legacy calls remain compatible.
  assert.equal(readingFailureHint('', 'SOURCE_HTTP_FAILED'), '当前网络无法获取正文，请检查网络连接后重试。');
  assert.equal(readingFailureHint('SOURCE_SWITCH_PENDING', 'SOURCE_SWITCH_PENDING'), '正在处理换源，请在换源完成后重试打开目录。');
});

test('remoteReadingFailureKindOf distinguishes CACHE_MISSING, SOURCE_VERSION_CHANGED, and NON_TEXT_CHAPTER', () => {
  const notCached = new RemoteReadingGatewayError('chapterNotDownloaded', 'chapter is not cached', 'chapter.content');
  assert.equal(remoteReadingFailureKindOf(notCached), 'CACHE_MISSING');
  assert.equal(readingFailureHint('', 'CACHE_MISSING'), '本机尚未缓存所需内容，请联网后重新打开或下载。');

  const genericCacheMiss = new RemoteReadingGatewayError('cachedSessionUnavailable', 'cached artifact evicted', 'cache.book.status');
  assert.equal(remoteReadingFailureKindOf(genericCacheMiss), 'STORAGE_FAILED');

  const changed = new RemoteReadingGatewayError('sourceVersionChanged', 'source version changed', 'book.toc');
  assert.equal(remoteReadingFailureKindOf(changed), 'SOURCE_VERSION_CHANGED');
  assert.equal(readingFailureHint('', 'SOURCE_VERSION_CHANGED'), '目录或书源已更新，请重新打开书籍后再试。');

  const nonText = new RemoteReadingGatewayError('nonTextChapter', 'audio chapter', 'chapter.content');
  assert.equal(remoteReadingFailureKindOf(nonText), 'NON_TEXT_CHAPTER');
  assert.equal(readingFailureHint('', 'NON_TEXT_CHAPTER'), '当前版本暂未接入此类阅读器，书籍和已下载内容仍保留。');

  // Negative: cancelled/identity mismatch stay non-source render failures.
  assert.equal(remoteReadingFailureKindOf(new RemoteReadingGatewayError('cancelled', 'cancelled', 'chapter.content')), 'RENDER_FAILED');
  assert.equal(remoteReadingFailureKindOf(new RemoteReadingGatewayError('identityMismatch', 'mismatch', 'cache.book.status')), 'RENDER_FAILED');
  assert.equal(verdictForFailureKind('NON_TEXT_CHAPTER'), 'contentUnavailable');
});

test('single-line anti-crawler and error placeholders are rejected without blocking short literary chapters', () => {
  assert.deepEqual(classifyChapterBody('403 Forbidden'), {
    kind: 'SOURCE_AUTH_REQUIRED',
    reason: 'source returned a single-line anti-crawler or access error',
  });
  assert.equal(classifyChapterBody('Too Many Requests').kind, 'SOURCE_AUTH_REQUIRED');
  assert.equal(classifyChapterBody('访问过于频繁，请稍后再试').kind, 'SOURCE_AUTH_REQUIRED');
  assert.equal(classifyChapterBody('HTTP 503 Service Unavailable').kind, 'SOURCE_CONTENT_EMPTY');
  assert.equal(classifyChapterBody('章节已被删除').kind, 'SOURCE_CONTENT_EMPTY');
  assert.equal(classifyChapterBody('页面不存在').kind, 'SOURCE_CONTENT_EMPTY');
  assert.equal(classifyChapterBody('请求参数错误，请稍后重试').kind, 'SOURCE_PARSE_FAILED');

  // Counterexamples: six-character poem lines, wedge/preface lines, and prose mentioning HTTP numbers stay readable.
  assert.equal(classifyChapterBody('床前明月光啊').kind, 'readable');
  assert.equal(classifyChapterBody('楔子：天地玄黄').kind, 'readable');
  assert.equal(classifyChapterBody('第一章 初见').kind, 'readable');
  assert.equal(classifyChapterBody('他掏出手机，屏幕上显示 403 房间号，随后推门而入。').kind, 'readable');
  assert.equal(classifyChapterBody('房间号是404，他敲了敲门，屋里没有回应。').kind, 'readable');
  assert.equal(classifyChapterBody('这一章讲述的是普通人的日常生活与悲欢离合。'.repeat(20)).kind, 'readable');
});

test('LocalReadingToc wraps transport failures and protocol violations as RemoteReadingGatewayError', async () => {
  await assert.rejects(
    () => requestLocalBook({
      async request() {
        throw { message: 'source disabled', details: { category: 'SOURCE_DISABLED' } };
      },
    } as never, 'local_book.toc', 'book-1', {}),
    (error: unknown) => error instanceof RemoteReadingGatewayError &&
      remoteReadingFailureKindOf(error) === 'SOURCE_UNAVAILABLE',
  );

  await assert.rejects(
    () => requestLocalBook({
      async request() {
        return { data: { sourceId: 'remote', bookId: 'book-1', toc: [] } };
      },
    } as never, 'local_book.toc', 'book-1', {}),
    (error: unknown) => error instanceof RemoteReadingGatewayError && error.code === 'invalidResponse',
  );

  await assert.rejects(
    () => loadLocalReadingToc({
      async request() {
        return { data: { sourceId: 'local', bookId: 'book-1', toc: 'not-an-array' } };
      },
    } as never, 'book-1'),
    (error: unknown) => error instanceof RemoteReadingGatewayError && error.code === 'invalidResponse',
  );

  // Local chapter reads are classified as chapter.content so cache misses keep
  // their precise CACHE_MISSING diagnosis instead of collapsing into book.toc errors.
  await assert.rejects(
    () => requestLocalBook({
      async request() {
        throw { message: 'chapter is not cached', details: { category: 'CACHE_MISSING' } };
      },
    } as never, 'local_book.chapter.content', 'book-1', {}),
    (error: unknown) => error instanceof RemoteReadingGatewayError &&
      error.code === 'chapterNotDownloaded' &&
      error.command === 'chapter.content' &&
      remoteReadingFailureKindOf(error) === 'CACHE_MISSING',
  );
});

test('readReadingEntrySnapshot classifies non-storage failures instead of leaking raw errors', async () => {
  await assert.rejects(
    () => readReadingEntrySnapshot({
      supportsCoreCapability: (capability: string): boolean => capability === 'reading.entry.snapshot.v1',
      async request() {
        throw { message: 'source requires login', details: { reason: 'SOURCE_LOGIN_REQUIRED' } };
      },
    } as never, 'src-1', 'book-1', 0, () => true),
    (error: unknown) => error instanceof RemoteReadingGatewayError &&
      error.category === 'SOURCE_AUTH_REQUIRED' &&
      remoteReadingFailureKindOf(error) === 'SOURCE_AUTH_REQUIRED',
  );
});

test('reading offline failure reasons and hints do not misreport HTTP/disabled/login/receipt errors as parse failures', () => {
  assert.equal(readingOfflineFailureReason('INTERNAL:SOURCE_HTTP_FAILED:403'), '书源返回 HTTP 403');
  assert.equal(readingOfflineFailureReason('INVALID_PARAMS:SOURCE_DISABLED'), '书源已停用或删除');
  assert.equal(readingOfflineFailureReason('SOURCE_LOGIN_REQUIRED'), '书源需要登录或验证，请完成验证后重试');
  assert.equal(readingOfflineFailureReason('DownloadReceiptPending'), '上次下载尚未取得完成回执，请稍后重试');
  assert.equal(readingOfflineFailureReason('上次下载尚未取得 Core 完成回执'), '上次下载尚未取得完成回执，请稍后重试');
  assert.equal(readingOfflineFailureReason('decode failed'), '正文或图片解析失败');
  assert.equal(readingOfflineFailureReason('cancelled by user'), '下载已取消');

  assert.equal(readingOfflineFailureHint(new Error('INTERNAL:SOURCE_HTTP_FAILED:403')), '书源返回 HTTP 403，请稍后重试。');
  assert.equal(readingOfflineFailureHint(new Error('INVALID_PARAMS:SOURCE_DISABLED')), '当前书源已停用或删除，请切换书源或恢复书源后重试。');
  assert.equal(readingOfflineFailureHint(new Error('SOURCE_LOGIN_REQUIRED')), '书源需要登录或验证，请完成验证后重试。');
  assert.equal(readingOfflineFailureHint(new Error('DownloadReceiptPending')), '上次下载尚未取得完成回执，请稍后重试。');
  assert.equal(readingOfflineFailureHint(new Error('上次下载尚未取得 Core 完成回执')), '上次下载尚未取得完成回执，请稍后重试。');
  assert.equal(readingOfflineFailureHint(new Error('ENOSPC')), '存储空间不足，请释放空间后重试。');
  assert.equal(readingOfflineFailureHint(new Error('unclassified failure')), '请稍后重试。');
});

test('directory empty text keeps localized Chinese blocked reasons over raw English Core errors', () => {
  assert.equal(detailChapterEmptyText(' 正在加载 ', false, '网络错误'), '正在加载');
  assert.equal(detailChapterEmptyText('', false, ' 网络错误 '), '网络错误');
  assert.equal(detailChapterEmptyText('', false, ' '), '暂无章节信息');
  assert.equal(detailChapterEmptyText('', true, '网络错误'), '暂无章节信息');
  assert.equal(
    detailChapterEmptyText('INTERNAL:SOURCE_HTTP_FAILED:403', false, '当前网络不可用，请稍后重试。'),
    '当前网络不可用，请稍后重试。',
  );
  assert.equal(
    detailChapterEmptyText('chapter.content failed: SOURCE_DISABLED', false, '当前书源已停用或删除'),
    '当前书源已停用或删除',
  );
  assert.equal(detailLoadingOrBlockedMessage('INTERNAL:SOURCE_HTTP_FAILED:403', '当前网络不可用'), '当前网络不可用');
  assert.equal(detailLoadingOrBlockedMessage('正在加载', '网络错误'), '正在加载');
  assert.equal(detailLoadingOrBlockedMessage('', '网络错误'), '网络错误');
  assert.equal(detailLoadingOrBlockedMessage('', ''), '');
});

test('syncFailureMessage decodes theme, storage confirmation, and Core resource failures', () => {
  assert.equal(
    syncFailureMessage({ event: { error: { code: 'INVALID_PARAMS', message: 'WebDAV config backup package checksum mismatch' } } }),
    WEBDAV_INVALID_BACKUP,
  );
  assert.equal(
    syncFailureMessage({ event: { error: { code: 'INVALID_PARAMS', message: 'WebDAV config payload corrupted' } } }),
    WEBDAV_INVALID_BACKUP,
  );
  assert.equal(syncFailureMessage(new Error('请设置独立的备份加密密码')), '请设置独立的备份加密密码');
  assert.equal(syncFailureMessage(new Error('安全配置中没有备份加密密码')), '安全配置中没有备份加密密码');

  assert.equal(syncFailureMessage(new Error('THEME_LEGACY_SCHEME_UNAVAILABLE')), WEBDAV_THEME_LEGACY_SCHEME_UNAVAILABLE);
  assert.equal(
    syncFailureMessage({ event: { error: { code: 'INVALID_PARAMS', message: 'THEME_LEGACY_SCHEME_UNAVAILABLE' } } }),
    WEBDAV_THEME_LEGACY_SCHEME_UNAVAILABLE,
  );
  assert.equal(
    syncFailureMessage({ event: { error: { code: 'INTERNAL', message: 'apply failed', details: { reason: 'storageApplyNotConfirmed' } } } }),
    WEBDAV_STORAGE_APPLY_NOT_CONFIRMED,
  );
  assert.equal(syncFailureMessage(new Error('storageApplyNotConfirmed')), WEBDAV_STORAGE_APPLY_NOT_CONFIRMED);
  assert.equal(syncFailureMessage({ event: { error: { code: 'BUSY', message: 'busy' } } }), WEBDAV_BUSY);
  assert.equal(syncFailureMessage({ event: { error: { code: 'TIMEOUT', message: 'timeout' } } }), WEBDAV_TIMEOUT);
  assert.equal(syncFailureMessage({ event: { error: { code: 'RESOURCE_EXHAUSTED', message: 'oom' } } }), WEBDAV_RESOURCE_EXHAUSTED);

  // Negative: unknown raw messages never leak through.
  assert.equal(syncFailureMessage({ event: { error: { code: 'INTERNAL', message: 'secret detail' } } }), WEBDAV_FAILURE);
  assert.equal(syncFailureMessage(new Error('secret detail')), WEBDAV_FAILURE);
  assert.equal(syncFailureMessage(null), WEBDAV_FAILURE);
});

test('SourceSwitchHost public copy covers storage reasons and publication failures', () => {
  const host = new SourceSwitchHost({} as never);
  const publicFailure = (host as unknown as { publicFailure(error: unknown): string }).publicFailure.bind(host);

  assert.match(publicFailure(new RemoteReadingSourceError('NETWORK_ENVIRONMENT', 'offline', 'book.toc')), /当前网络不可用/);
  assert.match(publicFailure(new RemoteReadingSourceError('SOURCE_UNAVAILABLE', 'disabled', 'book.toc')), /目标书源已停用或删除/);
  assert.match(publicFailure(new RemoteReadingSourceError('POSITION_CONTEXT_STALE', 'stale', 'chapter.content')), /阅读位置校验已变更/);
  assert.match(publicFailure(new RemoteReadingSourceError('STORAGE_FAILED', 'sqlite err', 'chapter.content')), /本地数据读写异常/);

  assert.match(
    publicFailure(new RemoteReadingGatewayError('storageFailure', 'write failed', 'chapter.content', undefined,
      diagnostic({ chapterPublicationFailure: 'SOURCE_SWITCH_POSITION_PROTECTION' }), undefined, 'STORAGE_FAILURE')),
    /保留原书源/,
  );
  assert.match(
    publicFailure(classifyRemoteReadingCommandFailure('source.switch.commit', {
      message: 'switch conflict',
      details: { category: 'STORAGE_FAILURE', storageReason: 'SOURCE_SWITCH_CONFLICT' },
    })),
    /换源状态发生冲突/,
  );
  assert.equal(
    publicFailure(new RemoteReadingGatewayError('sourceSwitchPending', 'pending', 'source.switch.commit')),
    '还有换源待处理，请先返回对应书籍确认或撤销',
  );
  assert.equal(
    publicFailure(new RemoteReadingGatewayError('cancelled', 'cancelled', 'source.switch.commit')),
    '换源暂时未完成，请重试或选择其他书源。',
  );
});

test('structured diagnostics survive string-only boundaries and integration hosts pass them through', () => {
  const failure = classifyRemoteReadingCommandFailure('source.switch.commit', {
    message: 'switch conflict',
    details: { category: 'STORAGE_FAILURE', storageReason: 'SOURCE_SWITCH_CONFLICT' },
  });
  assert.equal(remoteReadingRecoveryHintOf(failure), 'SOURCE_SWITCH_CONFLICT');
  const message = remoteReadingFailureMessageWithDetails(failure);
  assert.ok(message.includes('switch conflict'));
  assert.ok(message.includes('SOURCE_SWITCH_CONFLICT'));
  assert.equal(message.split('SOURCE_SWITCH_CONFLICT').length - 1, 1);

  const raw = { event: { error: { code: 'BUSY', message: 'busy now', details: { reason: 'caller_pending_busy' } } } };
  const rawMessage = remoteReadingFailureMessageWithDetails(raw);
  assert.ok(rawMessage.includes('BUSY'));
  assert.ok(rawMessage.includes('caller_pending_busy'));
  assert.equal(remoteReadingPublicationFailureOf({ message: 'x', details: { chapterPublicationFailure: 'SQLITE_WRITE_FAILURE' } }), 'SQLITE_WRITE_FAILURE');
  assert.equal(remoteReadingPublicationFailureOf({ message: 'OTHER_STORAGE_FAILURE' }), 'OTHER_STORAGE_FAILURE');

  assert.match(source('entry/src/main/ets/features/source/application/SourceSwitchGateway.ts'),
    /const message = remoteReadingFailureMessageWithDetails\(error\);/);
  assert.match(source('entry/src/main/ets/features/reading/ui/ReaderControlDirectoryOperationsHost.ets'),
    /readingFailureHint\(admittedCode, remoteReadingFailureKindOf\(error\),\s*remoteReadingPublicationFailureOf\(error\), remoteReadingRecoveryHintOf\(error\), positionVerified\)/);
  assert.match(source('entry/src/main/ets/features/search/presentation/LibrarySearchPresentation.ets'),
    /readingFailureHint\(diagnosticCodeOf\(errorMessageOf\(error\)\), remoteReadingFailureKindOf\(error\),\s*remoteReadingPublicationFailureOf\(error\), remoteReadingRecoveryHintOf\(error\)\)/);
});
