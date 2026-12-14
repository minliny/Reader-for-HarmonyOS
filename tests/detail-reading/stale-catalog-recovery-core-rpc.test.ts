import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ReaderCoreRequestError, type JsonObject, type ReaderCoreResultEvent } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
  },
});

const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
const { ReadingSessionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { decodeBookSearchResult } =
  await import('../../entry/src/main/ets/features/search/application/SearchGateway.ts');
const { classifySourceCheckOutcome, summarizeSourceCheckItems } =
  await import('../../entry/src/main/ets/features/source/application/SourceCheckSession.ts');
hooks.deregister();

const SOURCE_ID = 'https://api-bc.wtzw.com';
const LEGACY_RAW_URL = `${SOURCE_ID}/api/book/detail?id=1805231,{"headers":{"X-Legacy":"1"}}`;
const LEGACY_CANONICAL_ID = `${SOURCE_ID}/api/book/detail?id=1805231`;
const FRESH_SEARCH_URL = `${SOURCE_ID}/api/book/detail?id=1805231&sign=v7-fresh,{"headers":{"X-Fresh":"2"}}`;
const WRONG_SEARCH_URL = `${SOURCE_ID}/api/book/detail?id=2222222&sign=v7-wrong`;
const FRESH_TOC_URL = `${SOURCE_ID}/api/toc/1805231?sign=v7-fresh`;

const CH3_PROSE = '第三节正文：夜风吹过旧街巷口，灯火在雨后的石板路上拉出长长的倒影，主角推开书店木门继续追查线索。';
const CH4_PROSE = '第四节正文：翻过残破的目录索引之后，新的线索终于指向城西老钟楼的密室入口，解密后的段落完整可读。';

function buildBookSource(versionTag: 'v6' | 'v7') {
  return {
    bookSourceName: `Qimao Fixture ${versionTag}`,
    bookSourceUrl: SOURCE_ID,
    enabled: true,
    bookSourceType: 0,
    searchUrl: `${SOURCE_ID}/search?q={{key}}&ver=${versionTag}`,
    ruleSearch: {
      bookList: 'ul.results li.book',
      name: 'span.name@text',
      author: 'span.author@text',
      bookUrl: 'a.detail@data-url',
    },
    ruleBookInfo: {
      name: 'h1@text',
      author: 'span.author@text',
      tocUrl: 'a.toc@href',
    },
    ruleToc: {
      chapterList: 'ol.toc li',
      chapterName: 'a@text',
      chapterUrl: 'a@href',
    },
    ruleContent: {
      content: versionTag === 'v7'
        ? "div.content@text\n<js>String(result).replace(/^v7:/, '')</js>"
        : 'div.content@text',
    },
  };
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function createResponseInjectingRuntime(
  cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>,
  filesDir: string,
  options: {
    rejectLegacyDetail?: boolean;
    rpcLog?: Array<{ method: string; params: JsonObject }>;
  } = {},
) {
  const searchHtml = [
    '<ul class="results">',
    `  <li class="book"><span class="name">重塑千禧年代</span><span class="author">Author</span><a class="detail" data-url="${escapeHtmlAttr(WRONG_SEARCH_URL)}">wrong</a></li>`,
    `  <li class="book"><span class="name">重塑千禧年代</span><span class="author">Author</span><a class="detail" data-url="${escapeHtmlAttr(FRESH_SEARCH_URL)}">match</a></li>`,
    '</ul>',
  ].join('\n');
  const detailHtml =
    `<main><h1>重塑千禧年代</h1><span class="author">Author</span><a class="toc" href="${FRESH_TOC_URL}">toc</a></main>`;
  const tocHtml = '<ol class="toc">' +
    Array.from({ length: 5 }, (_, index) =>
      `<li><a href="${SOURCE_ID}/chapter/1805231/${index}">第${index + 1}章</a></li>`).join('') +
    '</ol>';

  const request = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    options.rpcLog?.push({ method, params });
    if (method === 'book.search') {
      return cli.request(method, { ...params, searchResponse: searchHtml });
    }
    if (method === 'book.detail') {
      const bookUrl = String(params['bookUrl'] ?? '');
      if (options.rejectLegacyDetail === true && bookUrl === LEGACY_RAW_URL) {
        throw new ReaderCoreRequestError({
          protocolVersion: 1,
          requestId: 9001,
          type: 'error',
          error: {
            code: 'INTERNAL',
            message: 'HTTP 401 for stale legacy URL',
            details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
          },
        });
      }
      return cli.request(method, { ...params, detailResponse: detailHtml });
    }
    if (method === 'book.toc') {
      return cli.request(method, { ...params, tocResponse: tocHtml });
    }
    if (method === 'chapter.content' && params['cacheOnly'] !== true) {
      const idx = Number(params['chapterIndex'] ?? 0);
      const body = idx === 2 ? `v7:${CH3_PROSE}` : `v7:${CH4_PROSE} (chapter=${idx + 1})`;
      return cli.request(method, {
        ...params,
        chapterResponse: `<div class="content">${body}</div>`,
      });
    }
    return cli.request(method, params);
  };

  return {
    request,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
  };
}

test('real Core RPC: stale inline book recovers across source upgrade, preserves progress/bookmarks, reads ch3->ch4, rejects conflict, and survives cold reopen', async (t: TestContext) => {
  const root = await mkdtemp(join(tmpdir(), 'reader-stale-core-rpc-'));
  const dataDirectory = join(root, 'core');
  const filesDir = join(root, 'files');
  await Promise.all([mkdir(dataDirectory), mkdir(filesDir)]);

  let activeCli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    await activeCli?.close();
    await rm(root, { recursive: true, force: true });
  });

  // 1. Seed v6 source + legacy book + bookshelf + Chapter 3 progress + bookmark in real Core SQLite.
  activeCli = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError as never });
  await activeCli.request('source.import', { sourceId: SOURCE_ID, bookSource: buildBookSource('v6') });
  await activeCli.request('book.detail', {
    sourceId: SOURCE_ID,
    book: { bookId: LEGACY_RAW_URL, title: '重塑千禧年代', author: 'Author' },
    bookUrl: LEGACY_RAW_URL,
    detailResponse: `<main><h1>重塑千禧年代</h1><span class="author">Author</span><a class="toc" href="${SOURCE_ID}/toc/v6">toc</a></main>`,
  });
  await activeCli.request('book.toc', {
    sourceId: SOURCE_ID,
    bookId: LEGACY_RAW_URL,
    tocUrl: `${SOURCE_ID}/toc/v6`,
    tocResponse: '<ol class="toc">' +
      Array.from({ length: 5 }, (_, index) =>
        `<li><a href="${SOURCE_ID}/v6/chapter/${index}">第${index + 1}章</a></li>`).join('') +
      '</ol>',
  });
  await activeCli.request('bookshelf.add', {
    sourceId: SOURCE_ID,
    bookId: LEGACY_RAW_URL,
    title: '重塑千禧年代',
    author: 'Author',
  });
  const v6Ch3 = await activeCli.request('chapter.content', {
    sourceId: SOURCE_ID,
    bookId: LEGACY_RAW_URL,
    chapterIndex: 2,
    chapterTitle: '第3章',
    chapterUrl: `${SOURCE_ID}/v6/chapter/2`,
    chapterResponse: `<div class="content">${CH3_PROSE}</div>`,
  });
  await activeCli.request('reading.progress.update', {
    sourceId: SOURCE_ID,
    bookId: LEGACY_RAW_URL,
    chapterIndex: 2,
    chapterTitle: '第3章',
    chapterOffset: 42,
    chapterProgress: 0.45,
    expectedBodyVersion: v6Ch3.data['bodyVersion'],
    expectedProcessingVersion: v6Ch3.data['processingVersion'],
  });
  await activeCli.request('bookmark.create', {
    bookName: '重塑千禧年代',
    bookAuthor: 'Author',
    chapterIndex: 2,
    chapterName: '第3章',
    chapterPos: 42,
    content: 'User Bookmark Note',
  });

  // 2. Upgrade source to v7 in real Core.
  await activeCli.request('source.import', { sourceId: SOURCE_ID, bookSource: buildBookSource('v7') });
  const v7Sources = await activeCli.request('source.list', { sourceId: SOURCE_ID });
  const v7Version = (v7Sources.data['sources'] as Array<Record<string, unknown>>)[0]?.['sourceVersion'] as string;
  assert.ok(typeof v7Version === 'string' && v7Version.length > 0);

  // Verify real Core book.search canonicalizes bookId (stripping volatile headers) while retaining raw detailUrl.
  const directSearch = await activeCli.request('book.search', {
    sourceId: SOURCE_ID,
    keyword: '重塑千禧年代',
    page: 1,
    searchResponse: `<ul class="results"><li class="book"><span class="name">重塑千禧年代</span><span class="author">Author</span><a class="detail" data-url="${escapeHtmlAttr(FRESH_SEARCH_URL)}">match</a></li></ul>`,
  });
  const searchedRow = (directSearch.data['books'] as Array<Record<string, unknown>>)[0];
  assert.equal(searchedRow['bookId'], `${SOURCE_ID}/api/book/detail?id=1805231&sign=v7-fresh`);
  assert.equal(searchedRow['detailUrl'], FRESH_SEARCH_URL);
  const decodedSearch = decodeBookSearchResult(
    searchedRow as never,
    { sourceId: SOURCE_ID, name: 'Qimao Fixture v7', enabled: true, category: 'novel', baseUrl: SOURCE_ID },
    { searchRequestId: 'real-core', bookSourceUrl: SOURCE_ID, sourceRuleVersion: v7Version },
  );
  assert.equal(decodedSearch.bookId, `${SOURCE_ID}/api/book/detail?id=1805231&sign=v7-fresh`);
  assert.equal(decodedSearch.detailUrl, FRESH_SEARCH_URL);

  // 3. Drive real BookAcquisitionCoordinator recovery against real Core RPCs.
  const rpcLog: Array<{ method: string; params: JsonObject }> = [];
  const runtime = createResponseInjectingRuntime(activeCli, filesDir, { rejectLegacyDetail: true, rpcLog });
  const coordinator = new BookAcquisitionCoordinator(
    (method, params) => runtime.request(method, params),
    cap => runtime.supportsCoreCapability(cap),
    runtime as never,
  );
  try {
    const session = await coordinator.acquireBook({
      sourceId: SOURCE_ID,
      bookId: LEGACY_RAW_URL,
      detailUrl: LEGACY_RAW_URL,
      title: '重塑千禧年代',
      author: 'Author',
      searchVariables: [],
    }, { forceRefresh: true }, 'foreground');

    assert.equal(session.identity.bookId, LEGACY_RAW_URL);
    assert.equal(session.detailUrl, FRESH_SEARCH_URL);
    assert.equal(session.entries.length, 5);
    assert.ok(rpcLog.some(entry => entry.method === 'book.search'), 'must dispatch real book.search');
    const detailCalls = rpcLog.filter(entry => entry.method === 'book.detail');
    assert.ok(detailCalls.some(entry => entry.params['bookUrl'] === FRESH_SEARCH_URL));
    assert.equal(detailCalls.some(entry => entry.params['bookUrl'] === WRONG_SEARCH_URL), false,
      'must never dispatch book.detail for conflicting book id=2222222');

    // 4. Read Chapter 3 (index 2) and Chapter 4 (index 3) via real ReadingSessionGateway -> Core chapter.content decryption & cache.
    const gatewayRuntime = {
      bookAcquisitions: () => coordinator,
      supportsCoreCapability: (cap: string) => runtime.supportsCoreCapability(cap),
      request: (method: string, params: JsonObject = {}) => runtime.request(method, params),
    };
    const ch3 = await ReadingSessionGateway.loadRemoteChapter(gatewayRuntime, session, 2);
    assert.equal(ch3.chapterIndex, 2);
    assert.equal(ch3.content, CH3_PROSE);

    const ch4 = await ReadingSessionGateway.loadRemoteChapter(gatewayRuntime, session, 3);
    assert.equal(ch4.chapterIndex, 3);
    assert.equal(ch4.content, `${CH4_PROSE} (chapter=4)`);

    // 5. Real Core book.detail guard must reject conflicting book identifier and preserve persisted detailUrl.
    await assert.rejects(
      activeCli.request('book.detail', {
        sourceId: SOURCE_ID,
        book: { bookId: LEGACY_RAW_URL, title: '重塑千禧年代', author: 'Author' },
        bookUrl: WRONG_SEARCH_URL,
        detailResponse: `<main><h1>重塑千禧年代</h1><span class="author">Author</span><a class="toc" href="${SOURCE_ID}/toc/wrong">toc</a></main>`,
      }),
      (error: unknown) => error instanceof ReaderCoreRequestError,
    );
  } finally {
    coordinator.close();
  }

  // 6. Cold restart Core CLI and verify durable identity, detailUrl, progress, bookmark, and cached Chapter 4 readback.
  await activeCli.close();
  activeCli = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError as never });

  const coldRecord = await activeCli.request('search-book.get', { origin: SOURCE_ID, bookUrl: LEGACY_RAW_URL });
  const storedBook = coldRecord.data['book'] as Record<string, unknown>;
  assert.equal(storedBook['bookUrl'], LEGACY_RAW_URL);
  assert.equal((storedBook['acquisition'] as Record<string, unknown>)['detailUrl'], FRESH_SEARCH_URL);

  const coldProgress = await activeCli.request('reading.progress.get', { sourceId: SOURCE_ID, bookId: LEGACY_RAW_URL });
  assert.equal(coldProgress.data['found'], true);
  const progress = coldProgress.data['progress'] as Record<string, unknown>;
  assert.equal(progress['chapterIndex'], 2);
  assert.equal(progress['chapterOffset'], 42);

  const coldBookmarks = await activeCli.request('bookmark.list', { bookName: '重塑千禧年代', bookAuthor: 'Author' });
  const bookmarks = coldBookmarks.data['bookmarks'] as Array<Record<string, unknown>>;
  assert.equal(bookmarks.length, 1);
  assert.equal(bookmarks[0]['content'], 'User Bookmark Note');

  const coldRuntime = createResponseInjectingRuntime(activeCli, filesDir);
  const coldCoordinator = new BookAcquisitionCoordinator(
    (method, params) => coldRuntime.request(method, params),
    cap => coldRuntime.supportsCoreCapability(cap),
    coldRuntime as never,
  );
  try {
    const coldSession = await coldCoordinator.acquireBook({
      sourceId: SOURCE_ID,
      bookId: LEGACY_RAW_URL,
      detailUrl: LEGACY_RAW_URL,
      title: '重塑千禧年代',
      author: 'Author',
      searchVariables: [],
    }, {}, 'foreground');
    assert.equal(coldSession.detailUrl, FRESH_SEARCH_URL);

    const coldGatewayRuntime = {
      bookAcquisitions: () => coldCoordinator,
      supportsCoreCapability: (cap: string) => coldRuntime.supportsCoreCapability(cap),
      request: (method: string, params: JsonObject = {}) => coldRuntime.request(method, params),
    };
    const coldCh4 = await ReadingSessionGateway.loadRemoteChapter(coldGatewayRuntime, {
      ...coldSession,
      acquisitionMode: 'offline',
    }, 3);
    assert.equal(coldCh4.content, `${CH4_PROSE} (chapter=4)`);
  } finally {
    coldCoordinator.close();
  }
});

test('SourceCheckSession keeps Core no_results step reason out of recommendedDisableIds', () => {
  const source = {
    sourceId: SOURCE_ID,
    name: 'Qimao Fixture',
    baseUrl: SOURCE_ID,
    enabled: true,
    sourceVersion: 'v7',
    bookSourceType: 0,
  };
  const outcome = {
    sourceId: SOURCE_ID,
    available: false,
    levelsPassed: ['L1'],
    durationMs: 120,
    report: {
      schemaVersion: 1,
      sourceId: SOURCE_ID,
      ruleDigest: 'v7',
      keyword: '不存在的书名',
      passed: false,
      durationMs: 120,
      steps: [
        { level: 'L1', status: 'pass' as const, executed: true, durationMs: 10 },
        { level: 'L2', status: 'fail' as const, executed: true, durationMs: 110, reason: 'no_results', message: 'L2: no matching list item returned' },
      ],
    },
    logs: [
      { state: -1, msg: 'L2: no matching list item returned', timeMs: 120, step: 'search', errorKind: 'no_results' },
    ],
  };
  assert.equal(classifySourceCheckOutcome(outcome), 'noResults');
  const summary = summarizeSourceCheckItems([{ source: source as never, outcome: outcome as never, active: false }]);
  assert.equal(summary.noResults, 1);
  assert.equal(summary.rule, 0);
  assert.deepEqual(summary.recommendedDisableIds, []);
});
