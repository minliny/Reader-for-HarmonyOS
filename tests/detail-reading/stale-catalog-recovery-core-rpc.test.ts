import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as drainTasks } from 'node:timers/promises';
import { ReaderCoreRequestError, type JsonObject, type ReaderCoreResultEvent } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import {
  ReadingChapterWindow,
  type ReadingSessionChapter,
} from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.ArkUI': STRICT_ARKUI_FRAME_CALLBACK_STUB,
    '../../../app/ReaderWindowCoordinator':
      'export class ReaderWindowCoordinator { static metrics() { return { viewportWidth: 360, viewportHeight: 800, densityPixels: 3, scaledDensity: 3, windowRect: { width: 360, height: 800 }, ready: true, revision: 0 }; } }',
  },
  suffixes: READING_COMMON_SUFFIXES,
});

const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
const { ReadingSessionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { decodeBookSearchResult } =
  await import('../../entry/src/main/ets/features/search/application/SearchGateway.ts');
const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
const { ReadingPositionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts');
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

function preparedEntryData(current: ReadingSessionChapter, options: { chapterCount: number }) {
  const scalarCount = Array.from(current.content).length;
  return {
    kind: 'ready',
    sourceId: current.sourceId,
    bookId: current.bookId,
    chapterIndex: current.chapterIndex,
    chapterTitle: current.chapterTitle,
    baseUrl: current.chapterUrl ?? '',
    positionScope: {
      sourceId: current.sourceId,
      bookId: current.bookId,
      chapterIndex: current.chapterIndex,
      bodyVersion: current.bodyVersion,
      processingVersion: current.processingVersion,
    },
    progressRevision: 'rev-1',
    content: current.content,
    blocks: [{ type: 'text', startScalar: 0, endScalar: scalarCount, text: current.content }],
    progress: {
      sourceId: current.sourceId,
      bookId: current.bookId,
      chapterIndex: current.chapterIndex,
      chapterOffset: 120,
      chapterProgress: 0.5,
      updatedAt: 10,
      bodyVersion: current.bodyVersion,
      processingVersion: current.processingVersion,
    },
    navigation: {
      revision: 'dir2-stale-source:test',
      chapterCount: options.chapterCount,
      readableChapterCount: 0,
      current: {
        index: current.chapterIndex,
        position: current.chapterIndex,
        title: current.chapterTitle,
        navigable: false,
      },
      before: [],
      after: [],
    },
    resumeOnly: true,
  };
}

async function createCatalogController(fixture: {
  coldLocalGateway?: InstanceType<typeof ReadingSessionGateway>;
  loadSettings?: () => Promise<void>;
  sourceId: string;
  bookId: string;
  current: ReadingSessionChapter;
  runtime: ReadingGatewayRuntime;
  remoteSession?: RemoteReadingSession;
  remoteBookSeed?: RemoteReadingBookSeed;
}) {
  const { sourceId, bookId, current, runtime } = fixture;
  const window = new ReadingChapterWindow();
  const calls = { admitToc: 0, resumePaging: 0, catalogLoadFailed: 0 };
  const renderState = {
    published: {
      catalogPending: false,
      currentChapter: undefined as ReadingSessionChapter | undefined,
      activeChapterIndex: -1,
      catalogNavigation: undefined as unknown,
      suppressInitialUnverifiedPersist: false,
    },
    session: {
      mounted: false,
      exitRequested: false,
      phase: 'idle',
      entryCatalogLoading: false,
      entryCatalogLoadFailed: false,
      loadingChapterIndex: undefined as number | undefined,
      contentMetrics: undefined as unknown,
    },
    chrome: {
      tocEntries: [] as LocalReadingTocEntry[],
      chapterTitle: '',
      readerSettingsSnapshot: { navigationMode: 'paged', screenDirection: 'portrait' },
    },
    overlay: {
      readerRecoveryRequested: false,
      failureCode: '',
      failureHint: '',
      readerRecoveryActionLabel: '重试',
      readerRecoveryView: { message: '', visible: false, canRetry: false, generation: 0 },
    },
  };
  const ctx = {
    localSourceId: 'local',
    route: {
      sourceId: () => sourceId,
      bookId: () => bookId,
      bookKind: () => 'prose',
      appForeground: () => true,
      windowChromeActive: () => true,
      chapterSelectionToken: () => 1,
      isReaderIdentityCurrent: () => true,
      matchesReaderIdentity: (candidateSource: string, candidateBook: string) =>
        candidateSource === sourceId && candidateBook === bookId,
      totalChapters: () => 0,
      requestedChapterIndex: () => undefined,
      requestedBookmarkAnchor: () => undefined,
      sourceSwitchTransactionId: () => undefined,
      remoteSession: () => fixture.remoteSession,
      remoteBookSeed: () => fixture.remoteBookSeed,
      onRemoteSessionReady: () => undefined,
      onDirectoryProjectionChanged: () => undefined,
      onReadingFailure: () => undefined,
      onReadingReady: () => undefined,
      onChapterCommitted: () => undefined,
      registerExit: () => () => undefined,
      entryPresentationProvider: () => undefined,
    },
    renderState,
    shared: {
      chapterWindow: window,
      exitProgress: { resetExitDelivery: () => undefined },
      readingRecordHost: { begin: () => undefined, retire: () => undefined },
      directoryOps: {
        selection: { ticket: undefined },
        admitToc: (entries: LocalReadingTocEntry[], admit: (admitted: LocalReadingTocEntry[]) => void) => {
          calls.admitToc++;
          admit(entries);
        },
      },
      autoPage: {
        catalogLoadFailed: () => { calls.catalogLoadFailed++; },
        stop: () => undefined,
      },
      replaceRuntime: runtime,
    },
  };
  const effects = {
    beginChapterPresentation: () => {},
    finishChapterPresentation: () => {},
    measureEntry: (chapter: ReadingSessionChapter) => {
      renderState.published.currentChapter = chapter;
    },
    drainTurnPreparation: () => undefined,
    resumePaging: () => { calls.resumePaging++; },
  };
  const preferences = {
    admitCached: () => fixture.coldLocalGateway === undefined,
    fontReady: () => true,
    loadAppearance: async () => undefined,
    loadSettings: fixture.loadSettings ?? (async () => undefined),
    onChapterReady: () => undefined,
    restartEntry: () => undefined,
  };
  const controller = new ReaderChapterSessionController(
    ctx as never,
    preferences as never,
    () => undefined,
    effects as never,
    fixture.coldLocalGateway === undefined ? undefined : { openGateway: async () => fixture.coldLocalGateway },
  );
  // Drive the public mount lifecycle so the controller itself creates the
  // gateway and admits the resume-only prepared entry through the real
  // persisted first-frame path (no private-state injection).
  controller.beginMountSession();
  controller.finishMountSession();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((controller.gatewayOrUndefined() !== undefined && renderState.published.catalogPending) ||
      renderState.session.phase === 'failed') break;
    await drainTasks();
  }
  assert.ok(controller.gatewayOrUndefined(),
    `real mount session must install its reading gateway: ${String(renderState.overlay.failureCode)}`);
  assert.equal(controller.mounted(), true);
  if (fixture.coldLocalGateway !== undefined) {
    return { controller, window, calls, renderState, gateway: controller.gatewayOrUndefined()! };
  }
  assert.equal(renderState.published.catalogPending, true);
  assert.equal(calls.admitToc, 1, 'real mount must admit the prepared entry navigation once');
  assert.equal(renderState.published.currentChapter?.chapterIndex, current.chapterIndex);
  // Counters below measure the explicit hydrateCatalog phase only.
  calls.admitToc = 0;
  calls.resumePaging = 0;
  calls.catalogLoadFailed = 0;
  return { controller, window, calls, renderState, gateway: controller.gatewayOrUndefined()! };
}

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

test(
  'real reader-cli T1: cross-version rebind rejects id=2222222, rebinds exact id=1805231, preserves Ch3->Ch4 across restart, and deduplicates legacy shelf entry on re-search',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false },
  async (t) => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-rebind-t1-'));
    t.after(() => rm(dataDirectory, { recursive: true, force: true }));

    const wrongCandidateUrl = `${SOURCE_ID}/api/book/detail?id=2222222`;
    const freshCleanUrl = `${SOURCE_ID}/api/book/detail?id=1805231`;
    const tocUrl = `${SOURCE_ID}/api/book/toc?id=1805231`;
    const chapterUrl = (idx: number) => `${SOURCE_ID}/ch/1805231/${idx}`;

    const cliV1 = await createRealCoreCliRuntime({ dataDirectory, filesDir: dataDirectory });
    t.after(() => cliV1.close().catch(() => {}));
    await cliV1.request('source.import', {
      sourceId: SOURCE_ID,
      baseUrl: SOURCE_ID,
      bookSource: buildBookSource('v6'),
    });
    const v1Version = String(((await cliV1.request('source.list', { sourceId: SOURCE_ID, includeBookSource: false })).data['sources'] as JsonObject[])[0]['sourceVersion']);

    await cliV1.request('bookshelf.add', {
      sourceId: SOURCE_ID,
      bookId: LEGACY_RAW_URL,
      title: '重塑千禧年代',
      author: 'Author',
    });
    await cliV1.request('book.detail', {
      sourceId: SOURCE_ID,
      book: { bookId: LEGACY_RAW_URL, title: '重塑千禧年代', author: 'Author' },
      bookUrl: LEGACY_RAW_URL,
      detailResponse: `<h1>重塑千禧年代</h1><span class="author">Author</span><a class="toc" href="${tocUrl}">目录</a>`,
    });
    await cliV1.request('book.toc', {
      sourceId: SOURCE_ID,
      bookId: LEGACY_RAW_URL,
      tocUrl,
      tocResponse: `<ol class="toc">${[0, 1, 2, 3, 4].map(i => `<li><a href="${chapterUrl(i)}">第${i + 1}章</a></li>`).join('')}</ol>`,
    });
    const posV1 = new ReadingPositionGateway(cliV1 as unknown as ReadingGatewayRuntime);
    await posV1.write(
      { sourceId: SOURCE_ID, bookId: LEGACY_RAW_URL },
      { chapterIndex: 2, chapterOffset: 120, chapterProgress: 0.5 },
      () => true,
      { chapterTitle: '第3章', anchor: { chapterIndex: 2, chapterOffset: 120, chapterProgress: 0.5 }, layout: { viewportWidth: 360, viewportHeight: 800, fontScale: 1 } },
    );
    await cliV1.request('source.import', {
      sourceId: SOURCE_ID,
      baseUrl: SOURCE_ID,
      bookSource: buildBookSource('v7'),
    });
    const v2Version = String(((await cliV1.request('source.list', { sourceId: SOURCE_ID, includeBookSource: false })).data['sources'] as JsonObject[])[0]['sourceVersion']);
    assert.notEqual(v2Version, v1Version);

    // Search returns decoy id=2222222 only -> must refuse rebind.
    const rejectedUrls: string[] = [];
    const rejectCoordinator = new BookAcquisitionCoordinator(async (method, params, options) => {
      if (method === 'book.search') {
        return cliV1.request(method, {
          ...params,
          searchResponse: `<ul class="results"><li class="book"><span class="name">重塑千禧年代</span><span class="author">Author</span><a class="detail" data-url="${escapeHtmlAttr(wrongCandidateUrl)}">wrong</a></li></ul>`,
        }, options);
      }
      if (method === 'book.detail') {
        const u = String(params['bookUrl'] ?? '');
        rejectedUrls.push(u);
        assert.notEqual(u, wrongCandidateUrl);
        throw Object.assign(new Error('HTTP 401'), { code: 'INTERNAL', details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 } });
      }
      return cliV1.request(method, params, options);
    });
    const seed: RemoteReadingBookSeed = {
      sourceId: SOURCE_ID,
      bookId: LEGACY_RAW_URL,
      detailUrl: LEGACY_RAW_URL,
      title: '重塑千禧年代',
      author: 'Author',
      searchVariables: [],
    };
    await assert.rejects(
      rejectCoordinator.acquireBook(seed, { forceRefresh: true }, 'foreground'),
      (err: unknown) => err instanceof Error && /HTTP 401/i.test(err.message),
    );
    assert.deepEqual(rejectedUrls, [LEGACY_RAW_URL]);
    rejectCoordinator.close();
    await cliV1.close();

    // Restart #2: search has wrong id=2222222 + matching id=1805231 -> recovers, re-anchors Ch3->Ch4, and cold-reopens without searching.
    const cliRecover = await createRealCoreCliRuntime({ dataDirectory, filesDir: dataDirectory });
    t.after(() => cliRecover.close().catch(() => {}));
    const recoveredDetailUrls: string[] = [];
    let recoverSearchCalls = 0;
    const recoverCoordinator = new BookAcquisitionCoordinator(async (method, params, options) => {
      if (method === 'book.search') {
        recoverSearchCalls += 1;
        return cliRecover.request(method, {
          ...params,
          searchResponse: [
            '<ul class="results">',
            `<li class="book"><span class="name">重塑千禧年代</span><span class="author">Author</span><a class="detail" data-url="${escapeHtmlAttr(wrongCandidateUrl)}">wrong</a></li>`,
            `<li class="book"><span class="name">重塑千禧年代</span><span class="author">Author</span><a class="detail" data-url="${escapeHtmlAttr(freshCleanUrl)}">match</a></li>`,
            '</ul>',
          ].join(''),
        }, options);
      }
      if (method === 'book.detail') {
        recoveredDetailUrls.push(String(params['bookUrl'] ?? ''));
        return cliRecover.request(method, {
          ...params,
          detailResponse: `<h1>重塑千禧年代</h1><span class="author">Author</span><a class="toc" href="${tocUrl}">目录</a>`,
        }, options);
      }
      if (method === 'book.toc') {
        return cliRecover.request(method, {
          ...params,
          tocResponse: `<ol class="toc">${[0, 1, 2, 3, 4].map(i => `<li><a href="${chapterUrl(i)}">第${i + 1}章</a></li>`).join('')}</ol>`,
        }, options);
      }
      return cliRecover.request(method, params, options);
    });
    const resumeChapter = {
      sourceId: SOURCE_ID,
      bookId: LEGACY_RAW_URL,
      chapterIndex: 2,
      chapterTitle: '第3章',
      chapterUrl: chapterUrl(2),
      content: CH3_PROSE,
      images: [],
      bodyVersion: 'body-2',
      processingVersion: 'proc-1',
      contentVersion: 'content-2',
      extractionVia: 'rule' as const,
    };
    const recoverRuntime: ReadingGatewayRuntime = {
      supportsCoreCapability: (cap: string) =>
        cap === 'reading.entry.firstFrame.v1' || cliRecover.supportsCoreCapability(cap),
      readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
      bookAcquisitions: () => recoverCoordinator,
      readPreparedEntryAsync: async () => preparedEntryData(resumeChapter, { chapterCount: 5 }),
      request: (method, params, options) => recoverCoordinator.request(method, params, options),
    };
    const session = await createCatalogController({
      sourceId: SOURCE_ID,
      bookId: LEGACY_RAW_URL,
      current: resumeChapter,
      runtime: recoverRuntime,
      remoteBookSeed: seed,
    });
    const gateway = session.gateway;
    const window = session.window;
    await session.controller.hydrateCatalog();
    assert.equal(recoverSearchCalls, 1);
    assert.deepEqual(recoveredDetailUrls, [freshCleanUrl]);
    assert.equal(gateway.remoteSession()?.detailUrl, freshCleanUrl);
    assert.deepEqual(session.calls, { admitToc: 1, resumePaging: 1, catalogLoadFailed: 0 });
    assert.equal(window.position(2), 2, 'recovered chapter 2 must join the readable directory');
    assert.equal(window.contains(2), true);
    assert.equal(window.adjacentChapterIndex(2, 1), 3, 'chapter 4 (index 3) must be navigable after recovery');
    const chapter3 = { ...resumeChapter, chapterIndex: 3, chapterTitle: '第4章', chapterUrl: chapterUrl(3),
      content: CH4_PROSE, bodyVersion: 'body-3', contentVersion: 'content-3' };
    window.setCurrent(chapter3);
    assert.equal(window.adjacentChapterIndex(3, -1), 2, 'chapter 2 must remain reachable backwards after recovery');
    const backToChapter2 = window.get(2);
    assert.ok(backToChapter2, 'chapter 2 must stay in window after 2 -> 3');
    window.setCurrent(backToChapter2);
    assert.equal(window.adjacentChapterIndex(2, 1), 3);

    // Core defense-in-depth: direct openRemoteSession with id=2222222 rejects with detailUrlBookIdentifierConflict.
    let conflictTocCalls = 0;
    const conflictRuntime: ReadingGatewayRuntime = {
      request: async (method, params) => {
        if (method === 'book.detail') {
          return cliRecover.request(method, {
            ...params,
            detailResponse: `<h1>重塑千禧年代</h1><span class="author">Author</span><a class="toc" href="${tocUrl}">目录</a>`,
          });
        }
        if (method === 'book.toc') {
          conflictTocCalls += 1;
          assert.fail('book.toc must not run after Core identity conflict');
        }
        return cliRecover.request(method, params);
      },
    };
    await assert.rejects(
      ReadingSessionGateway.openRemoteSession(conflictRuntime, { ...seed, detailUrl: wrongCandidateUrl }),
      (err: unknown) => {
        const cause = (err as { causeValue?: { event?: { error?: { details?: Record<string, unknown> } } } }).causeValue;
        return cause?.event?.error?.details?.['reason'] === 'detailUrlBookIdentifierConflict';
      },
    );
    assert.equal(conflictTocCalls, 0);

    // Re-searching the shelved legacy book deduplicates against the legacy shelf book_id while preserving freshCleanUrl as detailUrl.
    const searchRes = await cliRecover.request('book.search', {
      sourceId: SOURCE_ID,
      keyword: '重塑千禧年代',
      page: 1,
      searchResponse: `<ul class="results"><li class="book"><span class="name">重塑千禧年代</span><span class="author">Author</span><a class="detail" data-url="${escapeHtmlAttr(freshCleanUrl)}">match</a></li></ul>`,
    });
    const books = searchRes.data['books'] as JsonObject[];
    assert.equal(books.length, 1);
    assert.equal(books[0]['bookId'], LEGACY_RAW_URL);
    assert.equal(books[0]['detailUrl'], freshCleanUrl);
    const shelfRes = await cliRecover.request('bookshelf.list', {});
    const shelfBooks = (shelfRes.data['books'] as JsonObject[]).filter(b => b['sourceId'] === SOURCE_ID);
    assert.equal(shelfBooks.length, 1);
    assert.equal(shelfBooks[0]['bookId'], LEGACY_RAW_URL);

    recoverCoordinator.close();
    await cliRecover.close();
  },
);

test(
  'real reader-cli T1: 2-page book.search rebind negotiates pageReceipt, stops at page 2 without 3rd request, preserves bookId/downloads/progress/bookmarks and cold-reopen',
  { skip: process.env['READER_HOST_TEST_TIER'] === 't0' ? 'requires real reader-cli (T1)' : false },
  async (t: TestContext) => {
    const root = await mkdtemp(join(tmpdir(), 'reader-rebind-2page-t1-'));
    const dataDirectory = join(root, 'core');
    const filesDir = join(root, 'files');
    await Promise.all([mkdir(dataDirectory), mkdir(filesDir)]);

    let activeCli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
    t.after(async () => {
      await activeCli?.close();
      await rm(root, { recursive: true, force: true });
    });

    const EXPIRED_V6_DETAIL_URL = `${SOURCE_ID}/api/book/detail?id=1805231&sign=v6-expired`;
    const PAGE1_DISTRACTOR_URL = `${SOURCE_ID}/api/book/detail?id=2222222&sign=v7-p1`;
    const PAGE1_OTHER_URL = `${SOURCE_ID}/api/book/detail?id=3333333&sign=v7-p1`;
    const PAGE2_FRESH_URL = `${SOURCE_ID}/api/book/detail?id=1805231&sign=v7-p2`;
    const PAGE2_TOC_URL = `${SOURCE_ID}/api/toc/1805231?sign=v7-p2`;
    const CH1_PROSE = '第一节正文：旧版本已缓存下载的开篇章节，在重绑与冷重启后必须继续可读。';

    const pagedSource = (versionTag: 'v6' | 'v7') => ({
      ...buildBookSource(versionTag),
      searchUrl: `${SOURCE_ID}/search?q={{key}}&page={{page}}&ver=${versionTag}`,
    });

    // 1. Seed v6 source, legacy expired detailUrl book, bookshelf, cached downloads (Ch1 & Ch3), Ch3 progress, and bookmark.
    activeCli = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError as never });
    await activeCli.request('source.import', { sourceId: SOURCE_ID, bookSource: pagedSource('v6') });
    await activeCli.request('book.detail', {
      sourceId: SOURCE_ID,
      book: { bookId: EXPIRED_V6_DETAIL_URL, title: '重塑千禧年代', author: 'Author' },
      bookUrl: EXPIRED_V6_DETAIL_URL,
      detailResponse: `<main><h1>重塑千禧年代</h1><span class="author">Author</span><a class="toc" href="${SOURCE_ID}/toc/v6">toc</a></main>`,
    });
    await activeCli.request('book.toc', {
      sourceId: SOURCE_ID,
      bookId: EXPIRED_V6_DETAIL_URL,
      tocUrl: `${SOURCE_ID}/toc/v6`,
      tocResponse: '<ol class="toc">' +
        Array.from({ length: 5 }, (_, index) =>
          `<li><a href="${SOURCE_ID}/v6/chapter/${index}">第${index + 1}章</a></li>`).join('') +
        '</ol>',
    });
    await activeCli.request('bookshelf.add', {
      sourceId: SOURCE_ID,
      bookId: EXPIRED_V6_DETAIL_URL,
      title: '重塑千禧年代',
      author: 'Author',
    });
    await activeCli.request('chapter.content', {
      sourceId: SOURCE_ID,
      bookId: EXPIRED_V6_DETAIL_URL,
      chapterIndex: 0,
      chapterTitle: '第1章',
      chapterUrl: `${SOURCE_ID}/v6/chapter/0`,
      chapterResponse: `<div class="content">${CH1_PROSE}</div>`,
    });
    const v6Ch3 = await activeCli.request('chapter.content', {
      sourceId: SOURCE_ID,
      bookId: EXPIRED_V6_DETAIL_URL,
      chapterIndex: 2,
      chapterTitle: '第3章',
      chapterUrl: `${SOURCE_ID}/v6/chapter/2`,
      chapterResponse: `<div class="content">${CH3_PROSE}</div>`,
    });
    await activeCli.request('reading.progress.update', {
      sourceId: SOURCE_ID,
      bookId: EXPIRED_V6_DETAIL_URL,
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
      content: 'Two-Page Bookmark Note',
    });

    // 2. Upgrade source to v7 with page-dependent searchUrl.
    await activeCli.request('source.import', { sourceId: SOURCE_ID, bookSource: pagedSource('v7') });
    const v7Sources = await activeCli.request('source.list', { sourceId: SOURCE_ID, includeBookSource: false });
    const v7Version = (v7Sources.data['sources'] as Array<Record<string, unknown>>)[0]?.['sourceVersion'] as string;
    assert.ok(typeof v7Version === 'string' && v7Version.length > 0);

    const searchPages: number[] = [];
    const searchRequests: Array<{ page: unknown; pageReceipt: unknown; expectedSourceVersion: unknown }> = [];
    const detailUrls: string[] = [];

    const page1Html = [
      '<ul class="results">',
      `  <li class="book"><span class="name">重塑千禧年代</span><span class="author">Author</span><a class="detail" data-url="${escapeHtmlAttr(PAGE1_DISTRACTOR_URL)}">distractor-same-name</a></li>`,
      `  <li class="book"><span class="name">其他干扰书籍</span><span class="author">Other</span><a class="detail" data-url="${escapeHtmlAttr(PAGE1_OTHER_URL)}">distractor-other</a></li>`,
      '</ul>',
    ].join('\n');
    const page2Html = [
      '<ul class="results">',
      `  <li class="book"><span class="name">重塑千禧年代</span><span class="author">Author</span><a class="detail" data-url="${escapeHtmlAttr(PAGE2_FRESH_URL)}">match-page-2</a></li>`,
      '</ul>',
    ].join('\n');
    const detailHtml =
      `<main><h1>重塑千禧年代</h1><span class="author">Author</span><a class="toc" href="${PAGE2_TOC_URL}">toc</a></main>`;
    const tocHtml = '<ol class="toc">' +
      Array.from({ length: 5 }, (_, index) =>
        `<li><a href="${SOURCE_ID}/chapter/1805231/${index}">第${index + 1}章</a></li>`).join('') +
      '</ol>';

    const runtime = {
      supportsCoreCapability: (cap: string) => activeCli!.supportsCoreCapability(cap),
      getUIAbilityContext: () => ({ filesDir }),
      request: async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
        if (method === 'book.search') {
          const page = Number(params['page'] ?? 1);
          searchPages.push(page);
          searchRequests.push({
            page: params['page'],
            pageReceipt: params['pageReceipt'],
            expectedSourceVersion: params['expectedSourceVersion'],
          });
          if (page === 1) return activeCli!.request(method, { ...params, searchResponse: page1Html });
          if (page === 2) return activeCli!.request(method, { ...params, searchResponse: page2Html });
          assert.fail(`book.search must not request page ${page} after page 2 match`);
        }
        if (method === 'book.detail') {
          const bookUrl = String(params['bookUrl'] ?? '');
          detailUrls.push(bookUrl);
          if (bookUrl === EXPIRED_V6_DETAIL_URL) {
            throw new ReaderCoreRequestError({
              protocolVersion: 1,
              requestId: 9002,
              type: 'error',
              error: {
                code: 'INTERNAL',
                message: 'HTTP 401 for expired v6 detail URL',
                details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
              },
            });
          }
          return activeCli!.request(method, { ...params, detailResponse: detailHtml });
        }
        if (method === 'book.toc') {
          return activeCli!.request(method, { ...params, tocResponse: tocHtml });
        }
        if (method === 'chapter.content' && params['cacheOnly'] !== true) {
          const idx = Number(params['chapterIndex'] ?? 0);
          return activeCli!.request(method, {
            ...params,
            chapterResponse: `<div class="content">v7:${CH4_PROSE} (chapter=${idx + 1})</div>`,
          });
        }
        return activeCli!.request(method, params);
      },
    };

    const coordinator = new BookAcquisitionCoordinator(
      (method, params) => runtime.request(method, params),
      cap => runtime.supportsCoreCapability(cap),
      runtime as never,
    );
    try {
      const session = await coordinator.acquireBook({
        sourceId: SOURCE_ID,
        bookId: EXPIRED_V6_DETAIL_URL,
        detailUrl: EXPIRED_V6_DETAIL_URL,
        title: '重塑千禧年代',
        author: 'Author',
        searchVariables: [],
      }, { forceRefresh: true }, 'foreground');

      assert.deepEqual(searchPages, [1, 2], 'must search page 1 then page 2 and stop without a 3rd request');
      assert.deepEqual(searchRequests, [
        { page: 1, pageReceipt: true, expectedSourceVersion: v7Version },
        { page: 2, pageReceipt: true, expectedSourceVersion: v7Version },
      ]);
      assert.deepEqual(detailUrls, [EXPIRED_V6_DETAIL_URL, PAGE2_FRESH_URL], 'detail URL sequence must be expired -> refreshed');
      assert.equal(session.identity.bookId, EXPIRED_V6_DETAIL_URL, 'original bookId must be preserved');
      assert.equal(session.detailUrl, PAGE2_FRESH_URL);
      assert.equal(session.entries.length, 5);

      // Verify cached/downloaded Ch1 & Ch3 remain available and Ch4 loads under v7.
      const gatewayRuntime = {
        bookAcquisitions: () => coordinator,
        supportsCoreCapability: (cap: string) => runtime.supportsCoreCapability(cap),
        request: (method: string, params: JsonObject = {}) => runtime.request(method, params),
      };
      const ch1Offline = await ReadingSessionGateway.loadRemoteChapter(gatewayRuntime, {
        ...session,
        acquisitionMode: 'offline',
      }, 0);
      assert.equal(ch1Offline.content, CH1_PROSE);
      const ch3Offline = await ReadingSessionGateway.loadRemoteChapter(gatewayRuntime, {
        ...session,
        acquisitionMode: 'offline',
      }, 2);
      assert.equal(ch3Offline.content, CH3_PROSE);
      const ch4 = await ReadingSessionGateway.loadRemoteChapter(gatewayRuntime, session, 3);
      assert.equal(ch4.content, `${CH4_PROSE} (chapter=4)`);
    } finally {
      coordinator.close();
    }

    // 3. Cold restart Core CLI and verify preserved bookId, refreshed detailUrl, downloads, progress, bookmarks, and reopen without search.
    await activeCli.close();
    activeCli = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError as never });

    const coldRecord = await activeCli.request('search-book.get', { origin: SOURCE_ID, bookUrl: EXPIRED_V6_DETAIL_URL });
    const storedBook = coldRecord.data['book'] as Record<string, unknown>;
    assert.equal(storedBook['bookUrl'], EXPIRED_V6_DETAIL_URL);
    assert.equal((storedBook['acquisition'] as Record<string, unknown>)['detailUrl'], PAGE2_FRESH_URL);

    const coldCacheStatus = await activeCli.request('cache.book.status', {
      sourceId: SOURCE_ID,
      bookId: EXPIRED_V6_DETAIL_URL,
      includeChapterStates: true,
    });
    const cachedChapters = (coldCacheStatus.data['chapters'] as Array<Record<string, unknown>>)
      .filter(c => c['state'] === 'cached' || c['state'] === 'completed');
    assert.deepEqual(cachedChapters.map(c => c['chapterIndex']), [0, 2, 3]);

    const coldProgress = await activeCli.request('reading.progress.get', { sourceId: SOURCE_ID, bookId: EXPIRED_V6_DETAIL_URL });
    assert.equal(coldProgress.data['found'], true);
    assert.equal((coldProgress.data['progress'] as Record<string, unknown>)['chapterIndex'], 2);
    assert.equal((coldProgress.data['progress'] as Record<string, unknown>)['chapterOffset'], 42);

    const coldBookmarks = await activeCli.request('bookmark.list', { bookName: '重塑千禧年代', bookAuthor: 'Author' });
    const bookmarks = coldBookmarks.data['bookmarks'] as Array<Record<string, unknown>>;
    assert.equal(bookmarks.length, 1);
    assert.equal(bookmarks[0]['content'], 'Two-Page Bookmark Note');

    let coldSearchCalls = 0;
    const coldDetailUrls: string[] = [];
    const coldRuntime = {
      supportsCoreCapability: (cap: string) => activeCli!.supportsCoreCapability(cap),
      getUIAbilityContext: () => ({ filesDir }),
      request: async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
        if (method === 'book.search') {
          coldSearchCalls += 1;
          assert.fail('cold reopen must reuse persisted detailUrl without book.search');
        }
        if (method === 'book.detail') {
          coldDetailUrls.push(String(params['bookUrl'] ?? ''));
          return activeCli!.request(method, { ...params, detailResponse: detailHtml });
        }
        if (method === 'book.toc') {
          return activeCli!.request(method, { ...params, tocResponse: tocHtml });
        }
        return activeCli!.request(method, params);
      },
    };
    const coldCoordinator = new BookAcquisitionCoordinator(
      (method, params) => coldRuntime.request(method, params),
      cap => coldRuntime.supportsCoreCapability(cap),
      coldRuntime as never,
    );
    try {
      const coldSession = await coldCoordinator.acquireBook({
        sourceId: SOURCE_ID,
        bookId: EXPIRED_V6_DETAIL_URL,
        detailUrl: EXPIRED_V6_DETAIL_URL,
        title: '重塑千禧年代',
        author: 'Author',
        searchVariables: [],
      }, {}, 'foreground');
      assert.equal(coldSearchCalls, 0);
      assert.deepEqual(coldDetailUrls, []);
      assert.equal(coldSession.identity.bookId, EXPIRED_V6_DETAIL_URL);
      assert.equal(coldSession.detailUrl, PAGE2_FRESH_URL);

      const coldGatewayRuntime = {
        bookAcquisitions: () => coldCoordinator,
        supportsCoreCapability: (cap: string) => coldRuntime.supportsCoreCapability(cap),
        request: (method: string, params: JsonObject = {}) => coldRuntime.request(method, params),
      };
      const coldCh1 = await ReadingSessionGateway.loadRemoteChapter(coldGatewayRuntime, {
        ...coldSession,
        acquisitionMode: 'offline',
      }, 0);
      assert.equal(coldCh1.content, CH1_PROSE);
      const coldCh4 = await ReadingSessionGateway.loadRemoteChapter(coldGatewayRuntime, {
        ...coldSession,
        acquisitionMode: 'offline',
      }, 3);
      assert.equal(coldCh4.content, `${CH4_PROSE} (chapter=4)`);
    } finally {
      coldCoordinator.close();
    }
  },
);


test('direct local resume reaches retained source recovery through the mounted chapter session', async () => {
  const lookups: string[] = [];
  const runtime = {
    currentLibraryActivationChecker: () => () => true,
    admitsDirectoryState: () => true,
    localBooks: { retainedLocalBookSourcePath: async (id: string) => { lookups.push(id); return undefined; } },
    request: async () => assert.fail('no import should be sent without a retained source'),
  };
  const { renderState } = await createCatalogController({
    sourceId: 'local', bookId: 'local-cold', current: { chapterIndex: 0 } as ReadingSessionChapter,
    runtime: runtime as never, coldLocalGateway: {
      observeRemoteSession: () => () => {}, attachLiveSession: () => {},
      loadProgress: async () => ({ kind: 'missing' }),
      loadToc: async () => { throw new Error('local_book_not_materialized'); },
    } as never,
  });
  assert.deepEqual(lookups, ['local-cold'], renderState.overlay.failureCode);
  assert.equal(renderState.session.phase, 'failed');
  assert.match(renderState.overlay.failureHint, /原书/);
});

test('direct local resume cannot restore an identically named book in a replacement library', async () => {
  const lookups: string[] = [];
  let generation = 1;
  const runtime = {
    currentLibraryActivationChecker: () => { const initial = generation; return () => initial === generation; },
    admitsDirectoryState: () => true,
    localBooks: { retainedLocalBookSourcePath: async (id: string) => { lookups.push(id); return undefined; } },
  };
  const { renderState } = await createCatalogController({
    sourceId: 'local', bookId: 'local-cold', current: { chapterIndex: 0 } as ReadingSessionChapter,
    runtime: runtime as never, coldLocalGateway: {
      observeRemoteSession: () => () => {}, attachLiveSession: () => {},
      loadProgress: async () => ({ kind: 'missing' }),
      loadToc: async () => { generation++; throw new Error('local_book_not_materialized'); },
    } as never,
  });
  assert.equal(generation, 2);
  assert.deepEqual(lookups, []);
  assert.equal(renderState.overlay.readerRecoveryView.visible, false);
});

for (const stage of ['waiting for layout', 'reading body', 'missing body'] as const) {
  test('direct local resume with a valid catalog: ' + stage, async () => {
    let generation = 1;
    const lookups: string[] = [], requests: number[] = [];
    const runtime = {
      currentLibraryActivationChecker: () => { const initial = generation; return () => initial === generation; },
      admitsDirectoryState: () => true,
      localBooks: { retainedLocalBookSourcePath: async (id: string) => { lookups.push(id); return undefined; } },
    };
    const { renderState } = await createCatalogController({
      sourceId: 'local', bookId: 'local-cold', current: { chapterIndex: 1 } as ReadingSessionChapter,
      loadSettings: async () => { await drainTasks(); if (stage === 'waiting for layout') generation++; },
      runtime: runtime as never, coldLocalGateway: {
        observeRemoteSession: () => () => {}, attachLiveSession: () => {},
        captureEntryContentValidity: () => () => true,
        loadProgress: async () => ({ kind: 'missing' }),
        loadToc: async () => ({ entries: [{ index: 1, title: 'one', navigable: true }] }),
        loadChapter: async (_id: string, index: number, current: () => boolean) => {
          requests.push(index);
          if (stage === 'missing body') throw new Error('local_book_not_materialized');
          await drainTasks();
          if (stage === 'reading body') generation++;
          if (current()) throw new Error('retired library');
          throw new Error('cancelled');
        },
      } as never,
    });
    assert.deepEqual(requests, stage === 'waiting for layout' ? [] : [1], renderState.overlay.failureCode);
    assert.deepEqual(lookups, stage === 'missing body' ? ['local-cold'] : []);
    assert.equal(renderState.overlay.readerRecoveryView.visible, stage === 'missing body');
    if (stage !== 'missing body') assert.equal(generation, 2);
  });
}
