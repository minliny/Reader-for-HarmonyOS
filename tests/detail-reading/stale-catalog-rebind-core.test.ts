import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: READING_COMMON_SPECIFIERS,
  suffixes: READING_COMMON_SUFFIXES,
});
const { BookAcquisitionCoordinator } =
  await import('../../entry/src/main/ets/features/reading/application/BookAcquisitionCoordinator.ts');
const { RemoteReadingGatewayError } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
hooks.deregister();

const SOURCE_ID = 'https://api-bc.wtzw.com';
const LEGACY_URL = `${SOURCE_ID}/api/book/detail?id=1805231&sign=v6-old`;
const FRESH_URL = `${SOURCE_ID}/api/book/detail?id=1805231&sign=v7-fresh`;
const DISTRACTOR_URL = `${SOURCE_ID}/api/book/detail?id=2222222&sign=v7-other`;
const TITLE = '重塑千禧年代';
const AUTHOR = 'Author';

function hex64(ch: string): string {
  return ch.repeat(64);
}

function makeReceipt(options: {
  sourceId?: string;
  sourceVersion?: string;
  query?: string;
  requestedPage?: number;
  state?: 'next' | 'end' | 'unknown';
  nextPage?: number;
  req?: string;
  res?: string;
  cand?: string;
} = {}): JsonObject {
  const page = options.requestedPage ?? 1;
  const state = options.state ?? 'end';
  const receipt: JsonObject = {
    sourceId: options.sourceId ?? SOURCE_ID,
    sourceVersion: options.sourceVersion ?? 'v7',
    query: options.query ?? TITLE,
    requestedPage: page,
    state,
    responseFingerprint: options.res ?? hex64('b'),
    candidateFingerprint: options.cand ?? hex64('c'),
  };
  if (state !== 'unknown' || options.req !== undefined) {
    receipt['requestFingerprint'] = options.req ?? hex64('a');
  }
  if (state === 'next') {
    receipt['nextPage'] = options.nextPage ?? page + 1;
  }
  return receipt;
}

function createHarness(options: {
  capabilities?: string[];
  bookSourceType?: number;
  contentKind?: 'text' | 'manga' | 'audio';
  onSearch: (params: JsonObject, seq: number) => Promise<JsonObject> | JsonObject;
  onDetail?: (bookUrl: string) => void;
}) {
  let reqSeq = 0;
  const searchParamsLog: JsonObject[] = [];
  const detailUrls: string[] = [];
  const caps = new Set(options.capabilities ?? ['book.search.page-receipt.v1']);
  const coordinator = new BookAcquisitionCoordinator(async (method, params) => {
    const id = ++reqSeq;
    const reply = (data: JsonObject): ReaderCoreResultEvent => ({
      protocolVersion: 1,
      requestId: id,
      type: 'result',
      data,
    });
    if (method === 'source.list') {
      return reply({
        sources: [{
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          enabled: true,
          bookSource: { bookSourceType: options.bookSourceType ?? 0 },
        }],
      });
    }
    if (method === 'cache.chapter.open') throw new Error('NO_CACHE');
    if (method === 'cache.book.status') {
      return reply({ sourceId: SOURCE_ID, bookId: LEGACY_URL, tocAvailable: false, chapters: [] });
    }
    if (method === 'search-book.get') {
      return reply({
        book: {
          origin: SOURCE_ID,
          bookUrl: LEGACY_URL,
          name: TITLE,
          author: AUTHOR,
          acquisition: { sourceVersion: 'v6', detailUrl: LEGACY_URL },
        },
      });
    }
    if (method === 'search-book.put') return reply({});
    if (method === 'book.search') {
      searchParamsLog.push(params);
      return reply(await options.onSearch(params, searchParamsLog.length));
    }
    if (method === 'book.detail') {
      const bookUrl = String(params['bookUrl'] ?? '');
      detailUrls.push(bookUrl);
      options.onDetail?.(bookUrl);
      if (bookUrl === LEGACY_URL) {
        throw Object.assign(new Error('HTTP 401'), {
          code: 'INTERNAL',
          details: { category: 'SOURCE_HTTP_FAILED', stage: 'book.detail', httpStatus: 401 },
        });
      }
      return reply({
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        contentKind: options.contentKind ?? 'text',
        tocUrl: `${SOURCE_ID}/toc/1805231`,
        book: { bookId: LEGACY_URL, title: TITLE, author: AUTHOR },
        variables: {},
      });
    }
    if (method === 'book.toc') {
      return reply({
        sourceId: SOURCE_ID,
        bookId: LEGACY_URL,
        sourceVersion: 'v7',
        catalogVersion: 'cat-v7',
        contextVersion: 'ctx-v7',
        catalogInstalled: true,
        toc: [{ index: 0, title: '第1章', url: `${SOURCE_ID}/ch/0` }],
      });
    }
    assert.fail(`unexpected RPC ${method}`);
  }, cap => caps.has(cap));

  const runAcquire = (isCurrent: () => boolean = () => true) =>
    coordinator.acquireBook({
      sourceId: SOURCE_ID,
      bookId: LEGACY_URL,
      detailUrl: LEGACY_URL,
      title: TITLE,
      author: AUTHOR,
      contentKind: options.contentKind,
      searchVariables: [],
    }, { forceRefresh: true, isCurrent }, 'foreground');

  return { coordinator, runAcquire, searchParamsLog, detailUrls };
}

test('rebind negotiates pageReceipt + expectedSourceVersion and verifies receipt before early strongMatches return', async () => {
  // Missing pageReceipt blocks early accept even when strongMatches is present on page 1.
  const missingHarness = createHarness({
    onSearch: () => ({
      sourceId: SOURCE_ID,
      sourceVersion: 'v7',
      books: [{ bookId: FRESH_URL, title: TITLE, author: AUTHOR }],
    }),
  });
  await assert.rejects(missingHarness.runAcquire(), /HTTP 401/i);
  assert.equal(missingHarness.searchParamsLog.length, 1);
  assert.equal(missingHarness.searchParamsLog[0]['pageReceipt'], true);
  assert.equal(missingHarness.searchParamsLog[0]['expectedSourceVersion'], 'v7');
  assert.deepEqual(missingHarness.detailUrls, [LEGACY_URL], 'must never retry detailUrl from unreceipted search');
  missingHarness.coordinator.close();

  // Invalid pageReceipt variants block early accept even with strongMatches on page 1.
  const invalidReceipts: Array<{ label: string; patch: JsonObject; topLevel?: JsonObject }> = [
    { label: 'mismatched receipt sourceId', patch: makeReceipt({ sourceId: 'https://other.source' }) },
    { label: 'mismatched receipt sourceVersion', patch: makeReceipt({ sourceVersion: 'v6' }) },
    { label: 'mismatched receipt query', patch: makeReceipt({ query: 'Wrong Title' }) },
    { label: 'mismatched receipt requestedPage', patch: makeReceipt({ requestedPage: 2 }) },
    { label: 'invalid fingerprint', patch: makeReceipt({ res: 'not-a-sha256' }) },
    { label: 'mismatched top-level query', patch: makeReceipt(), topLevel: { query: 'Wrong Title' } },
    { label: 'mismatched top-level page', patch: makeReceipt(), topLevel: { page: 2 } },
  ];
  for (const item of invalidReceipts) {
    const harness = createHarness({
      onSearch: () => ({
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        ...(item.topLevel ?? {}),
        books: [{ bookId: FRESH_URL, title: TITLE, author: AUTHOR }],
        pageReceipt: item.patch,
      }),
    });
    await assert.rejects(harness.runAcquire(), /HTTP 401/i, item.label);
    assert.deepEqual(harness.detailUrls, [LEGACY_URL], `${item.label}: must not retry unverified candidate`);
    harness.coordinator.close();
  }
});

test('rebind rejects wrong-type candidates without retrying wrong book.detail', async () => {
  // Response-level wrong contentKind (manga for a text book)
  const responseKindHarness = createHarness({
    contentKind: 'text',
    onSearch: () => ({
      sourceId: SOURCE_ID,
      sourceVersion: 'v7',
      contentKind: 'manga',
      books: [{ bookId: FRESH_URL, title: TITLE, author: AUTHOR }],
      pageReceipt: makeReceipt({ state: 'end' }),
    }),
  });
  await assert.rejects(responseKindHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(responseKindHarness.detailUrls, [LEGACY_URL]);
  responseKindHarness.coordinator.close();

  // Per-book wrong contentKind
  const itemKindHarness = createHarness({
    contentKind: 'text',
    onSearch: () => ({
      sourceId: SOURCE_ID,
      sourceVersion: 'v7',
      contentKind: 'text',
      books: [{ bookId: FRESH_URL, title: TITLE, author: AUTHOR, contentKind: 'manga' }],
      pageReceipt: makeReceipt({ state: 'end' }),
    }),
  });
  await assert.rejects(itemKindHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(itemKindHarness.detailUrls, [LEGACY_URL]);
  itemKindHarness.coordinator.close();
});

test('rebind preserves valid page-1 compatibility and conservative stop when capability is unsupported', async () => {
  // Valid page 1 match succeeds without sending pageReceipt or expectedSourceVersion.
  const page1Ok = createHarness({
    capabilities: [],
    onSearch: () => ({
      sourceId: SOURCE_ID,
      sourceVersion: 'v7',
      books: [{ bookId: FRESH_URL, title: TITLE, author: AUTHOR }],
    }),
  });
  const session = await page1Ok.runAcquire();
  assert.equal(session.detailUrl, FRESH_URL);
  assert.equal(page1Ok.searchParamsLog.length, 1);
  assert.equal('pageReceipt' in page1Ok.searchParamsLog[0], false);
  assert.equal('expectedSourceVersion' in page1Ok.searchParamsLog[0], false);
  assert.deepEqual(page1Ok.detailUrls, [LEGACY_URL, FRESH_URL]);
  page1Ok.coordinator.close();

  // No match on page 1 stops conservatively at page 1 even if a server includes a pageReceipt.
  const stopHarness = createHarness({
    capabilities: [],
    onSearch: (params) => {
      const page = Number(params['page']);
      if (page > 1) assert.fail('unsupported capability must stop conservatively at page 1');
      return {
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        books: [{ bookId: DISTRACTOR_URL, title: TITLE, author: AUTHOR }],
        pageReceipt: makeReceipt({ state: 'next', nextPage: 2 }),
      };
    },
  });
  await assert.rejects(stopHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(stopHarness.searchParamsLog.map(p => p['page']), [1]);
  assert.deepEqual(stopHarness.detailUrls, [LEGACY_URL]);
  stopHarness.coordinator.close();
});

test('rebind stops cleanly on end, unknown, duplicate page, no-progress, ambiguous candidates, and page limit', async () => {
  // 1. end state on page 1 stops without page 2.
  const endHarness = createHarness({
    onSearch: () => ({
      sourceId: SOURCE_ID,
      sourceVersion: 'v7',
      books: [{ bookId: DISTRACTOR_URL, title: TITLE, author: AUTHOR }],
      pageReceipt: makeReceipt({ state: 'end' }),
    }),
  });
  await assert.rejects(endHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(endHarness.searchParamsLog.map(p => p['page']), [1]);
  endHarness.coordinator.close();

  // 2. unknown state on page 1 stops without page 2.
  const unknownHarness = createHarness({
    onSearch: () => ({
      sourceId: SOURCE_ID,
      sourceVersion: 'v7',
      books: [{ bookId: DISTRACTOR_URL, title: TITLE, author: AUTHOR }],
      pageReceipt: makeReceipt({ state: 'unknown' }),
    }),
  });
  await assert.rejects(unknownHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(unknownHarness.searchParamsLog.map(p => p['page']), [1]);
  unknownHarness.coordinator.close();

  // 3. duplicate page (nextPage does not advance / repeats page 1) rejects before page 2.
  const dupPageHarness = createHarness({
    onSearch: () => ({
      sourceId: SOURCE_ID,
      sourceVersion: 'v7',
      books: [{ bookId: DISTRACTOR_URL, title: TITLE, author: AUTHOR }],
      pageReceipt: makeReceipt({ requestedPage: 1, state: 'next', nextPage: 1 }),
    }),
  });
  await assert.rejects(dupPageHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(dupPageHarness.searchParamsLog.map(p => p['page']), [1]);
  dupPageHarness.coordinator.close();

  // 4. no-progress (page 2 repeats page 1 fingerprints / candidates) stops at page 2 and blocks injected strongMatch.
  const noProgressHarness = createHarness({
    onSearch: (params) => {
      const page = Number(params['page']);
      if (page === 1) {
        return {
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          books: [{ bookId: DISTRACTOR_URL, title: TITLE, author: AUTHOR }],
          pageReceipt: makeReceipt({ requestedPage: 1, state: 'next', nextPage: 2, req: hex64('1'), res: hex64('2'), cand: hex64('3') }),
        };
      }
      return {
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        books: [{ bookId: FRESH_URL, title: TITLE, author: AUTHOR }],
        pageReceipt: makeReceipt({ requestedPage: 2, state: 'end', req: hex64('4'), res: hex64('2'), cand: hex64('5') }),
      };
    },
  });
  await assert.rejects(noProgressHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(noProgressHarness.searchParamsLog.map(p => p['page']), [1, 2]);
  assert.deepEqual(noProgressHarness.detailUrls, [LEGACY_URL], 'no-progress page 2 must not retry candidate detail');
  noProgressHarness.coordinator.close();

  // 5. noNewCandidates (page 2 returns same bookIds with state=next) stops at page 2 without page 3.
  const noNewHarness = createHarness({
    onSearch: (params) => {
      const page = Number(params['page']);
      const tag = String(page);
      return {
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        books: [{ bookId: DISTRACTOR_URL, title: TITLE, author: AUTHOR }],
        pageReceipt: makeReceipt({
          requestedPage: page,
          state: 'next',
          nextPage: page + 1,
          req: hex64(tag),
          res: hex64(page === 1 ? 'a' : 'd'),
          cand: hex64(page === 1 ? 'b' : 'e'),
        }),
      };
    },
  });
  await assert.rejects(noNewHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(noNewHarness.searchParamsLog.map(p => p['page']), [1, 2]);
  noNewHarness.coordinator.close();

  // 6. ambiguous candidates on page 2 stops and never retries detail.
  const ambiguousHarness = createHarness({
    onSearch: (params) => {
      const page = Number(params['page']);
      if (page === 1) {
        return {
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          books: [{ bookId: DISTRACTOR_URL, title: TITLE, author: AUTHOR }],
          pageReceipt: makeReceipt({ requestedPage: 1, state: 'next', nextPage: 2, req: hex64('1'), res: hex64('2'), cand: hex64('3') }),
        };
      }
      return {
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        books: [
          { bookId: `${SOURCE_ID}/api/book/detail?id=1805231&sign=a`, title: TITLE, author: AUTHOR },
          { bookId: `${SOURCE_ID}/api/book/detail?id=1805231&sign=b`, title: TITLE, author: AUTHOR },
        ],
        pageReceipt: makeReceipt({ requestedPage: 2, state: 'end', req: hex64('4'), res: hex64('5'), cand: hex64('6') }),
      };
    },
  });
  await assert.rejects(ambiguousHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(ambiguousHarness.searchParamsLog.map(p => p['page']), [1, 2]);
  assert.deepEqual(ambiguousHarness.detailUrls, [LEGACY_URL]);
  ambiguousHarness.coordinator.close();

  // 7. page limit (MAX_REBIND_SEARCH_PAGES = 5) stops after page 5 without page 6.
  const limitHarness = createHarness({
    onSearch: (params) => {
      const page = Number(params['page']);
      const hex = page.toString(16).padStart(64, '0');
      return {
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        books: [{ bookId: `${SOURCE_ID}/api/book/detail?id=${9000 + page}`, title: TITLE, author: AUTHOR }],
        pageReceipt: makeReceipt({ requestedPage: page, state: 'next', nextPage: page + 1, req: hex, res: hex, cand: hex }),
      };
    },
  });
  await assert.rejects(limitHarness.runAcquire(), /HTTP 401/i);
  assert.deepEqual(limitHarness.searchParamsLog.map(p => p['page']), [1, 2, 3, 4, 5]);
  limitHarness.coordinator.close();
});

test('rebind propagates cancel and sourceVersionChanged without retrying wrong detail', async () => {
  // Cancel during book.search
  let current = true;
  const cancelHarness = createHarness({
    onSearch: () => {
      current = false;
      return {
        sourceId: SOURCE_ID,
        sourceVersion: 'v7',
        books: [{ bookId: FRESH_URL, title: TITLE, author: AUTHOR }],
        pageReceipt: makeReceipt({ state: 'end' }),
      };
    },
  });
  await assert.rejects(
    cancelHarness.runAcquire(() => current),
    (err: unknown) => err instanceof RemoteReadingGatewayError && err.code === 'cancelled',
  );
  assert.deepEqual(cancelHarness.detailUrls, [LEGACY_URL]);
  cancelHarness.coordinator.close();

  // Version change during book.search page 2
  const versionHarness = createHarness({
    onSearch: (params) => {
      const page = Number(params['page']);
      if (page === 1) {
        return {
          sourceId: SOURCE_ID,
          sourceVersion: 'v7',
          books: [{ bookId: DISTRACTOR_URL, title: TITLE, author: AUTHOR }],
          pageReceipt: makeReceipt({ requestedPage: 1, state: 'next', nextPage: 2, req: hex64('1'), res: hex64('2'), cand: hex64('3') }),
        };
      }
      return {
        sourceId: SOURCE_ID,
        sourceVersion: 'v8',
        books: [{ bookId: FRESH_URL, title: TITLE, author: AUTHOR }],
        pageReceipt: makeReceipt({ sourceVersion: 'v8', requestedPage: 2, state: 'end', req: hex64('4'), res: hex64('5'), cand: hex64('6') }),
      };
    },
  });
  await assert.rejects(
    versionHarness.runAcquire(),
    (err: unknown) => err instanceof RemoteReadingGatewayError && err.code === 'sourceVersionChanged',
  );
  assert.deepEqual(versionHarness.searchParamsLog.map(p => p['page']), [1, 2]);
  assert.deepEqual(versionHarness.detailUrls, [LEGACY_URL]);
  versionHarness.coordinator.close();
});
