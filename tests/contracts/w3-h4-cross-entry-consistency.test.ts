import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_URL_STUB,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.util': createStrictOhosUtilStub({ fixedUuid: '12345678-1234-4234-8123-123456789abc' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.app.ability.common': 'export default {};',
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static current() { throw new Error('ReaderRuntimeOwner.current requires an explicit owner in this fixture'); }
        static isCurrent(owner) {
          return owner !== undefined && owner !== null && (typeof owner.isCurrent !== 'function' || owner.isCurrent() === true);
        }
      }
    `,
  },
});

const { ReaderCoreGateway } = await import('../../entry/src/main/ets/app/ReaderCoreGateway.ts');
const { SearchGateway } = await import('../../entry/src/main/ets/features/search/application/SearchGateway.ts');
const { SourceSwitchGateway } = await import('../../entry/src/main/ets/features/source/application/SourceSwitchGateway.ts');
const { DownloadCore } = await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/common/BookRequestTypes.ts');
const { RemoteReadingGatewayError, READING_CATALOG_SOURCE_SWITCH_PENDING } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const {
  RemoteReadingSourceError,
  isRemoteSourceFailureKind,
  remoteReadingFailureKindOf,
  verdictForFailureKind,
} = await import('../../entry/src/main/ets/common/reading/RemoteContentAdmission.ts');
const { readingFailureHint } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingFailurePresentation.ts');
hooks.deregister();

type RequestRecord = { method: string; params: JsonObject; options?: { shouldCancel?: () => boolean } };
type CoreResponse = { data: JsonObject };

const shelfBook = { sourceId: 's1', bookId: 'b1', title: 'Book', author: 'Author', addedAt: 10, sortIndex: 1 };
const probeQuery = {
  sourceId: 'origin', bookId: '/1', bookName: 'Target Book', author: 'Alice',
  contentKind: 'text' as const, currentChapterIndex: 0, currentChapterTitle: 'Ch 1',
};
const searchSource = {
  sourceId: 's1', name: 'Source One', enabled: true, baseUrl: 'https://s1.test',
  sourceVersion: 'v1', category: 'novel' as const,
};

function bookshelfRuntime(responder: (method: string, params: JsonObject) => CoreResponse | Promise<CoreResponse>) {
  const calls: RequestRecord[] = [];
  return {
    calls,
    runtime: {
      async request(method: string, params: JsonObject): Promise<CoreResponse> {
        calls.push({ method, params });
        return responder(method, params);
      },
    },
  };
}

test('T13/N13: bookshelf single lookup, list and continue-reading share composite identity and cancellation semantics', async () => {
  const fixture = bookshelfRuntime((method) => {
    if (method === 'bookshelf.get') return { data: { book: { ...shelfBook } } };
    if (method === 'bookshelf.list') return { data: { books: [{ ...shelfBook }], total: 1 } };
    throw new Error(`unexpected ${method}`);
  });
  const gateway = new ReaderCoreGateway(fixture.runtime as never);
  const listed = await gateway.loadBookshelf({}, () => true);
  const single = await gateway.loadShelfBook('s1', 'b1', () => true);
  const continued = await gateway.loadContinueReading(() => true);
  assert.equal(listed.books.length, 1);
  assert.deepEqual(single, listed.books[0]);
  assert.deepEqual(continued, single);
  const continueCall = fixture.calls.find((call) => call.method === 'bookshelf.list' && call.params['limit'] === 1);
  assert.deepEqual(continueCall?.params, {
    hasReadingProgress: true, sortBy: 'lastReadAt', sortDirection: 'descending', limit: 1,
  });

  // The same malformed Core book row fails closed through both the list and single-book decoders.
  const malformed = { ...shelfBook, title: undefined };
  const malformedGateway = new ReaderCoreGateway(bookshelfRuntime((method) => (
    method === 'bookshelf.get'
      ? { data: { book: malformed } }
      : { data: { books: [malformed], total: 1 } }
  )).runtime as never);
  await assert.rejects(malformedGateway.loadShelfBook('s1', 'b1', () => true),
    { message: 'bookshelf.list returned invalid title' });
  await assert.rejects(malformedGateway.loadContinueReading(() => true),
    { message: 'bookshelf.list returned invalid title' });

  // A mismatched composite key on single lookup is rejected, while empty shelves remain valid empty results.
  const mismatchGateway = new ReaderCoreGateway(bookshelfRuntime((method) => (
    method === 'bookshelf.get'
      ? { data: { book: { ...shelfBook, sourceId: 's2', bookId: 'b2' } } }
      : { data: { books: [], total: 0 } }
  )).runtime as never);
  await assert.rejects(mismatchGateway.loadShelfBook('s1', 'b1', () => true),
    { message: 'bookshelf.get returned a mismatched composite key' });
  assert.deepEqual((await mismatchGateway.loadBookshelf({}, () => true)).books, []);
  assert.equal(await mismatchGateway.loadContinueReading(() => true), undefined);
  const emptyGet = new ReaderCoreGateway(bookshelfRuntime(() => ({ data: { book: null } })).runtime as never);
  assert.equal(await emptyGet.loadShelfBook('s1', 'b1', () => true), undefined);

  // Cancellation before dispatch and after dispatch fail closed with no book result.
  await assert.rejects(gateway.loadShelfBook('s1', 'b1', () => false), { message: 'BOOKSHELF_READ_RETIRED' });
  await assert.rejects(gateway.loadBookshelf({}, () => false), { message: 'BOOKSHELF_READ_CANCELLED' });
  await assert.rejects(gateway.loadContinueReading(() => false), { message: 'BOOKSHELF_READ_CANCELLED' });
  let current = true;
  const lateGateway = new ReaderCoreGateway(bookshelfRuntime((method) => {
    current = false;
    return method === 'bookshelf.get'
      ? { data: { book: { ...shelfBook } } }
      : { data: { books: [{ ...shelfBook }], total: 1 } };
  }).runtime as never);
  await assert.rejects(lateGateway.loadShelfBook('s1', 'b1', () => current), { message: 'BOOKSHELF_READ_RETIRED' });
  current = true;
  await assert.rejects(lateGateway.loadContinueReading(() => current), { message: 'BOOKSHELF_READ_CANCELLED' });

  // Identity mismatch and both cancellation forms all map to the same non-source recovery action.
  for (const failure of [
    new Error('BOOKSHELF_READ_RETIRED'),
    new Error('BOOKSHELF_READ_CANCELLED'),
    new Error('bookshelf.get returned a mismatched composite key'),
  ]) {
    const kind = remoteReadingFailureKindOf(failure);
    assert.equal(kind, 'RENDER_FAILED');
    assert.equal(isRemoteSourceFailureKind(kind), false);
    assert.equal(verdictForFailureKind(kind), 'contentUnavailable');
    assert.equal(readingFailureHint('', kind), '本章暂时无法显示，请重试或调整阅读设置。');
    assert.equal(readingFailureHint('', kind).includes('切换书源'), false);
  }
});

test('T13/N13: search and source-switch reject the same source identity mismatch and exclude disabled sources', async () => {
  // A mismatched sourceId is rejected by search and never accepted as a switch candidate.
  const mismatchedSearch = new SearchGateway({
    async request(method: string) {
      assert.equal(method, 'book.search');
      return { data: { sourceId: 's2', sourceVersion: 'v1', books: [] } };
    },
  } as never);
  const searchOutcome = await mismatchedSearch.searchBySource(searchSource, 'keyword', () => true);
  assert.equal(searchOutcome.ok, false);
  assert.deepEqual(searchOutcome.results, []);
  assert.equal(searchOutcome.error, 'Core search source identity changed');
  assert.equal(searchOutcome.transportFailure, false);

  const switchSearches: string[] = [];
  const switchMismatch = new SourceSwitchGateway({
    supportsCoreCapability: () => false,
    bookAcquisitions: () => ({ sourceRegistryRevision: () => 1 }),
    async request(method: string, params: JsonObject) {
      if (method === 'source.list') {
        return { data: { sources: [{ ...searchSource, bookSourceType: 0 }] } };
      }
      if (method === 'book.search') {
        switchSearches.push(String(params['sourceId']));
        return { data: { sourceId: 's2', sourceVersion: 'v1', books: [] } };
      }
      throw new Error(`unexpected ${method}`);
    },
  } as never);
  const switchOutcome = await switchMismatch.refreshCandidates(probeQuery, () => true);
  assert.equal(switchOutcome.kind, 'sources');
  assert.deepEqual(switchOutcome.candidates, []);
  assert.equal(switchOutcome.incompleteSourceCount, 1);
  assert.deepEqual(switchSearches, ['s1']);
  for (const error of [
    new Error(searchOutcome.error),
    new RemoteReadingGatewayError('identityMismatch', 'book.search returned a mismatched sourceId', 'book.search'),
  ]) {
    const kind = remoteReadingFailureKindOf(error);
    assert.equal(kind, 'RENDER_FAILED');
    assert.equal(isRemoteSourceFailureKind(kind), false);
    assert.equal(readingFailureHint('', kind).includes('切换书源'), false);
  }

  // Disabled sources are excluded directly by source-switch discovery while search preserves the enabled flag.
  const disabledRow = { sourceId: 's1', name: 'Source One', baseUrl: 'https://s1.test', enabled: false, bookSourceType: 0, sourceVersion: 'v1' };
  const disabledSearch = new SearchGateway({
    async request() { return { data: { sources: [disabledRow] } }; },
  } as never);
  const loadedSources = await disabledSearch.loadSources();
  assert.equal(loadedSources.length, 1);
  assert.equal(loadedSources[0].enabled, false);
  assert.equal(loadedSources[0].category, 'novel');
  let disabledSearchCalls = 0;
  const disabledSwitch = new SourceSwitchGateway({
    supportsCoreCapability: () => false,
    bookAcquisitions: () => ({ sourceRegistryRevision: () => 1 }),
    async request(method: string) {
      if (method === 'source.list') return { data: { sources: [disabledRow] } };
      if (method === 'book.search') { disabledSearchCalls += 1; return { data: { sourceId: 's1', books: [] } }; }
      throw new Error(`unexpected ${method}`);
    },
  } as never);
  const disabledOutcome = await disabledSwitch.refreshCandidates(probeQuery, () => true);
  assert.equal(disabledOutcome.kind, 'sources');
  assert.deepEqual(disabledOutcome.candidates, []);
  assert.equal(disabledOutcome.incompleteSourceCount, 0);
  assert.equal(disabledSearchCalls, 0, 'disabled source must not be searched during source switch discovery');

  // Network failure propagates from source-switch instead of being counted as an ordinary source failure;
  // search returns a failure outcome, and the shared classifier identifies the same network category and hint.
  const networkFailure = new RemoteReadingGatewayError('networkEnvironment', 'dns failed', 'book.search');
  const networkSearch = new SearchGateway({
    async request() { throw networkFailure; },
  } as never);
  const networkOutcome = await networkSearch.searchBySource(searchSource, 'keyword', () => true);
  assert.equal(networkOutcome.ok, false);
  assert.deepEqual(networkOutcome.results, []);
  assert.equal(networkOutcome.error, 'dns failed');
  const networkSwitch = new SourceSwitchGateway({
    supportsCoreCapability: () => false,
    bookAcquisitions: () => ({ sourceRegistryRevision: () => 1 }),
    async request(method: string) {
      if (method === 'source.list') return { data: { sources: [{ ...searchSource, bookSourceType: 0 }] } };
      if (method === 'book.search') throw networkFailure;
      throw new Error(`unexpected ${method}`);
    },
  } as never);
  await assert.rejects(networkSwitch.refreshCandidates(probeQuery, () => true), (error: unknown) => error === networkFailure);
  const networkKind = remoteReadingFailureKindOf(networkFailure);
  assert.equal(networkKind, 'NETWORK_ENVIRONMENT');
  assert.equal(isRemoteSourceFailureKind(networkKind), false);
  assert.equal(verdictForFailureKind(networkKind), 'networkFailed');
  assert.equal(readingFailureHint('', networkKind), '当前网络无法获取正文，请检查网络连接后重试。');
  assert.equal(readingFailureHint('', networkKind).includes('切换书源'), false);

  // Retired search returns obsoleteCompletion instead of results; retired switch discovery returns noSources, not empty sources.
  const retiredSearch = new SearchGateway({
    async request() { return { data: { sourceId: 's1', sourceVersion: 'v1', books: [{ bookId: 'b1', title: 'Book' }] } }; },
  } as never);
  const retiredOutcome = await retiredSearch.searchBySource(searchSource, 'keyword', () => false);
  assert.equal(retiredOutcome.ok, false);
  assert.deepEqual(retiredOutcome.results, []);
  assert.equal(retiredOutcome.obsoleteCompletion, 'received-results');
  let cancelledSwitchSearches = 0;
  const cancelledSwitch = new SourceSwitchGateway({
    supportsCoreCapability: () => false,
    bookAcquisitions: () => ({ sourceRegistryRevision: () => 1 }),
    async request(method: string) {
      if (method === 'source.list') return { data: { sources: [{ ...searchSource, bookSourceType: 0 }] } };
      if (method === 'book.search') { cancelledSwitchSearches += 1; return { data: { sourceId: 's1', books: [] } }; }
      throw new Error(`unexpected ${method}`);
    },
  } as never);
  const cancelledOutcome = await cancelledSwitch.refreshCandidates(probeQuery, () => false);
  assert.deepEqual(cancelledOutcome, { kind: 'noSources' });
  assert.equal(cancelledSwitchSearches, 0);
});

test('T13/N13: download status and request cancellation share identity rejection and non-source recovery with reading', async () => {
  const downloadBook = { sourceId: 's1', bookId: 'b1' };
  const statusRequests: RequestRecord[] = [];
  const mismatchCore = new DownloadCore(createDownloadRuntimePortFixture({
    async request(method: string, params: JsonObject, options?: { shouldCancel?: () => boolean }): Promise<CoreResponse> {
      statusRequests.push({ method, params, options });
      return { data: { sourceId: 's2', bookId: 'b2', chapters: [] } };
    },
  }) as never);
  try {
    await assert.rejects(mismatchCore.status(downloadBook, () => true), (error: unknown) => {
      assert.ok(error instanceof RemoteReadingGatewayError);
      assert.equal(error.code, 'identityMismatch');
      assert.equal(error.category, 'IDENTITY_MISMATCH');
      const kind = remoteReadingFailureKindOf(error);
      assert.equal(kind, 'RENDER_FAILED');
      assert.equal(isRemoteSourceFailureKind(kind), false);
      assert.equal(verdictForFailureKind(kind), 'contentUnavailable');
      assert.equal(readingFailureHint('', kind), '本章暂时无法显示，请重试或调整阅读设置。');
      assert.equal(readingFailureHint('', kind).includes('切换书源'), false);
      return true;
    });
    assert.equal(statusRequests[0]?.method, 'cache.book.status');
  } finally {
    mismatchCore.dispose();
  }

  // A retired download guard is forwarded to the transport as shouldCancel, and pre-dispatch cancellation
  // throws the shared not-dispatched error without dispatching a prefetch.
  const methods: string[] = [];
  const cancelCore = new DownloadCore(createDownloadRuntimePortFixture({
    async request(method: string, _params: JsonObject, options?: { shouldCancel?: () => boolean }): Promise<CoreResponse> {
      methods.push(method);
      if (method === 'cache.book.status') {
        assert.equal(options?.shouldCancel?.(), true, 'download status must forward the retired guard as shouldCancel');
        throw new BookRequestNotDispatchedError('书籍请求已取消');
      }
      if (method === 'cache.download.operation.query') {
        return { data: { head: null, receipt: null, canResumeOriginal: false } };
      }
      throw new Error(`unexpected ${method}`);
    },
  }) as never);
  try {
    await assert.rejects(cancelCore.status(downloadBook, () => false), { message: '书籍请求已取消' });
    await assert.rejects(
      cancelCore.requestExact('cache.book.prefetch',
        { sourceId: 's1', bookId: 'b1', chapterRange: [0, 1] }, { shouldCancel: () => true }),
      { message: '书籍请求已取消' },
    );
    assert.deepEqual(methods, ['cache.book.status', 'cache.download.operation.query']);
    await assert.rejects(cancelCore.requestExact('cache.book.prefetch', { bookId: 'b1' }),
      { message: '下载操作缺少书籍或章节身份' });
    for (const failure of [
      new BookRequestNotDispatchedError('书籍请求已取消'),
      new RemoteReadingGatewayError('cancelled', '书籍请求已取消', 'cache.book.prefetch'),
    ]) {
      const kind = remoteReadingFailureKindOf(failure);
      assert.equal(kind, 'RENDER_FAILED');
      assert.equal(isRemoteSourceFailureKind(kind), false);
      assert.equal(readingFailureHint('', kind), '本章暂时无法显示，请重试或调整阅读设置。');
    }
  } finally {
    cancelCore.dispose();
  }
});

test('T13/N13: the same failure input produces the same category, verdict and recovery action across reading entries', () => {
  type FailureCase = {
    label: string;
    errors: unknown[];
    kind: string;
    sourceSwitch: boolean;
    verdict: string;
    hint: string;
    hintExcludes?: string[];
  };
  const cases: FailureCase[] = [
    {
      label: 'source HTTP failed',
      errors: [
        new RemoteReadingGatewayError('commandFailed', 'http failed', 'book.detail'),
        new RemoteReadingSourceError('SOURCE_HTTP_FAILED', 'http failed'),
      ],
      kind: 'SOURCE_HTTP_FAILED', sourceSwitch: true, verdict: 'networkFailed',
      hint: '当前网络无法获取正文，请检查网络连接后重试。',
    },
    {
      label: 'source parse failed',
      errors: [new RemoteReadingSourceError('SOURCE_PARSE_FAILED', 'parse failed')],
      kind: 'SOURCE_PARSE_FAILED', sourceSwitch: true, verdict: 'parseFailed',
      hint: '书源暂时无法解析本章，请重试或切换书源。',
    },
    {
      label: 'source TOC empty',
      errors: [new RemoteReadingGatewayError('emptyToc', 'empty toc', 'book.toc')],
      kind: 'SOURCE_TOC_EMPTY', sourceSwitch: true, verdict: 'contentUnavailable',
      hint: '暂未获取到目录，请重试或切换书源。',
    },
    {
      label: 'source content empty',
      errors: [new RemoteReadingSourceError('SOURCE_CONTENT_EMPTY', 'empty body')],
      kind: 'SOURCE_CONTENT_EMPTY', sourceSwitch: true, verdict: 'contentUnavailable',
      hint: '暂未获取到本章正文，请重试或切换书源。',
    },
    {
      label: 'source auth required',
      errors: [new RemoteReadingSourceError('SOURCE_AUTH_REQUIRED', 'login required')],
      kind: 'SOURCE_AUTH_REQUIRED', sourceSwitch: true, verdict: 'authRequired',
      hint: '书源需要登录或验证，请完成验证后重试。',
    },
    {
      label: 'source paywall',
      errors: [new RemoteReadingSourceError('SOURCE_PAYWALL', 'paywall')],
      kind: 'SOURCE_PAYWALL', sourceSwitch: true, verdict: 'paywalled',
      hint: '此章节需要书源授权，请检查购买或登录状态。',
    },
    {
      label: 'source unavailable',
      errors: [
        new RemoteReadingGatewayError('commandFailed', 'source_disabled', 'book.detail', undefined, undefined, undefined, 'SOURCE_DISABLED'),
        new RemoteReadingSourceError('SOURCE_UNAVAILABLE', 'source disabled'),
      ],
      kind: 'SOURCE_UNAVAILABLE', sourceSwitch: true, verdict: 'contentUnavailable',
      hint: '当前书源已停用或删除，且本机没有可读缓存，请切换书源或恢复书源后重试。',
    },
    {
      label: 'local book unmaterialized',
      errors: [
        new RemoteReadingGatewayError('invalidInput', 'local book is not materialized', 'chapter.content'),
        new RemoteReadingSourceError('LOCAL_BOOK_UNMATERIALIZED', 'local book missing'),
      ],
      kind: 'LOCAL_BOOK_UNMATERIALIZED', sourceSwitch: false, verdict: 'contentUnavailable',
      hint: '本地书籍内容尚未就绪或原文件缺失，请重新导入原书后重试。',
      hintExcludes: ['切换书源'],
    },
    {
      label: 'storage failed',
      errors: [
        new RemoteReadingGatewayError('storageFailure', 'disk full', 'cache.book.status'),
        new RemoteReadingSourceError('STORAGE_FAILED', 'disk full'),
      ],
      kind: 'STORAGE_FAILED', sourceSwitch: false, verdict: 'contentUnavailable',
      hint: '本地内容暂时无法读写，请检查存储空间后重试。',
      hintExcludes: ['切换书源'],
    },
    {
      label: 'network environment',
      errors: [
        new RemoteReadingGatewayError('networkEnvironment', 'dns failed', 'book.search'),
        new RemoteReadingSourceError('NETWORK_ENVIRONMENT', 'dns failed'),
      ],
      kind: 'NETWORK_ENVIRONMENT', sourceSwitch: false, verdict: 'networkFailed',
      hint: '当前网络无法获取正文，请检查网络连接后重试。',
      hintExcludes: ['切换书源'],
    },
    {
      label: 'position context stale',
      errors: [new RemoteReadingGatewayError('positionContextStale', 'stale', 'reader.location.resolve')],
      kind: 'POSITION_CONTEXT_STALE', sourceSwitch: false, verdict: 'contentUnavailable',
      hint: '章节内容已变化，原位置暂时无法对应，请重新打开本章。',
      hintExcludes: ['切换书源'],
    },
    {
      label: 'source switch pending',
      errors: [new RemoteReadingGatewayError('sourceSwitchPending', 'pending', 'book.toc')],
      kind: 'SOURCE_SWITCH_PENDING', sourceSwitch: false, verdict: 'contentUnavailable',
      hint: READING_CATALOG_SOURCE_SWITCH_PENDING,
      hintExcludes: ['切换书源'],
    },
    {
      label: 'identity mismatch',
      errors: [new RemoteReadingGatewayError('identityMismatch', 'mismatch', 'cache.book.status')],
      kind: 'RENDER_FAILED', sourceSwitch: false, verdict: 'contentUnavailable',
      hint: '本章暂时无法显示，请重试或调整阅读设置。',
      hintExcludes: ['切换书源'],
    },
    {
      label: 'cancelled',
      errors: [
        new RemoteReadingGatewayError('cancelled', 'cancelled', 'book.search'),
        new BookRequestNotDispatchedError('书籍请求已取消'),
      ],
      kind: 'RENDER_FAILED', sourceSwitch: false, verdict: 'contentUnavailable',
      hint: '本章暂时无法显示，请重试或调整阅读设置。',
      hintExcludes: ['切换书源'],
    },
  ];
  for (const item of cases) {
    for (const error of item.errors) {
      const kind = remoteReadingFailureKindOf(error);
      assert.equal(kind, item.kind, item.label);
      assert.equal(isRemoteSourceFailureKind(kind), item.sourceSwitch, item.label);
      assert.equal(verdictForFailureKind(kind), item.verdict, item.label);
      const hint = readingFailureHint('', kind);
      assert.equal(hint, item.hint, item.label);
      assert.equal(readingFailureHint(kind, kind), hint, item.label);
      for (const forbidden of item.hintExcludes ?? []) {
        assert.equal(hint.includes(forbidden), false, `${item.label}: ${forbidden}`);
      }
    }
  }
  // Only the seven source failure kinds may offer the user-confirmed source switch.
  for (const kind of ['LOCAL_BOOK_UNMATERIALIZED', 'PAGINATION_FAILED', 'LAYOUT_FAILED', 'RENDER_FAILED',
    'STORAGE_FAILED', 'POSITION_CONTEXT_STALE', 'SOURCE_SWITCH_PENDING', 'NETWORK_ENVIRONMENT'] as const) {
    assert.equal(isRemoteSourceFailureKind(kind), false, kind);
    assert.equal(readingFailureHint('', kind).includes('切换书源'), false, kind);
  }
});
