import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { SearchHost } from '../../entry/src/main/ets/features/search/application/SearchHost.ts';
import type { SearchFacts } from '../../entry/src/main/ets/features/search/application/SearchHost.ts';
import { SearchGateway } from '../../entry/src/main/ets/features/search/application/SearchGateway.ts';
import type { SearchCore, SearchSource } from '../../entry/src/main/ets/features/search/application/SearchGateway.ts';
import {
  BookSearchPageProgress,
  readBookSearchPageReceipt,
} from '../../entry/src/main/ets/app/library/BookSearchPageProgress.ts';
import { CORE_CYCLING_PAGE_AUTHORITY, CORE_INPUT_RULE_AUTHORITY } from '../helpers/search-page-dispatch.ts';
import { parseReaderCoreEvent } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';

type Params = Parameters<SearchCore['request']>[1];
type Reply = ReturnType<SearchCore['request']> extends Promise<infer T> ? T['data'] : never;
type ObservedFacts = SearchFacts & { event: string };

type WireSource = {
  sourceId: string;
  name: string;
  enabled: boolean;
  bookSourceType?: number;
  sourceVersion?: string;
  baseUrl?: string;
  bookSourceGroup?: string;
};

type WireBook = { bookId: string; title: string; author?: string };

type PageResult = {
  books: WireBook[];
  state: 'next' | 'end' | 'unknown';
  reason?: string;
  responseBody?: string;
};

type ServedPage = { page: number; receipt: Record<string, unknown> | undefined; bookIds: string[] };

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function book(bookId: string, title: string): WireBook {
  return { bookId, title, author: 'Author' };
}

/** Wire rows as returned by `source.list`; `category` is derived by SearchGateway, not sent by Core. */
function wireSource(sourceId: string, sourceVersion: string, overrides: Partial<WireSource> = {}): WireSource {
  return {
    sourceId,
    name: 'Page Source',
    enabled: true,
    bookSourceType: 0,
    sourceVersion,
    baseUrl: `https://${sourceId}.example.test`,
    ...overrides,
  };
}

function domainSource(
  sourceId: string,
  sourceVersion: string,
  category: SearchSource['category'] = 'novel',
): SearchSource {
  return {
    sourceId,
    name: 'Page Source',
    enabled: true,
    baseUrl: `https://${sourceId}.example.test`,
    group: undefined,
    sourceVersion,
    category,
  };
}

/** Controlled gateway fixture: enforces the Host client rule that every dispatched page is a
 * positive integer. This is not Core's actual input contract (Core defaults a missing or zero
 * page to requestedPage 1); authoritative Core dispatch samples live below. */
function requireRawPage(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`INVALID_PARAMS: book.search page expects u32, received ${JSON.stringify(value)}`);
  }
  return value;
}

function buildReceipt(
  params: Params,
  source: WireSource,
  page: number,
  keyword: string,
  result: PageResult,
): Record<string, unknown> {
  const responseBody = result.responseBody ?? JSON.stringify(result.books);
  const candidates = result.books.map(candidate => [candidate.bookId, candidate.title]);
  const receipt: Record<string, unknown> = {
    sourceId: source.sourceId,
    sourceVersion: source.sourceVersion,
    query: keyword,
    requestedPage: page,
    state: result.state,
    requestFingerprint: sha256(JSON.stringify({
      sourceId: source.sourceId,
      sourceVersion: source.sourceVersion,
      query: keyword,
      page,
    })),
    responseFingerprint: sha256(responseBody),
    candidateFingerprint: sha256(JSON.stringify(candidates)),
  };
  if (result.state === 'next') {
    if (result.books.length === 0) throw new Error('fixture invariant: next receipt requires non-empty books');
    receipt.nextPage = page + 1;
  }
  if (result.reason !== undefined) receipt.reason = result.reason;
  return receipt;
}

function createCore(options: {
  sources: () => WireSource[];
  capability: boolean;
  page: (params: Params) => PageResult | Promise<PageResult>;
}): { core: SearchCore; calls: Params[]; served: ServedPage[] } {
  const history: string[] = [];
  const calls: Params[] = [];
  const served: ServedPage[] = [];
  async function searchReply(params: Params): Promise<Reply> {
    const raw = structuredClone(params);
    calls.push(raw);
    const page = requireRawPage(params.page);
    const sourceId = params.sourceId;
    if (typeof sourceId !== 'string') throw new Error('INVALID_PARAMS: book.search sourceId');
    const source = options.sources().find(candidate => candidate.sourceId === sourceId);
    if (source === undefined) throw new Error(`INVALID_PARAMS: unknown source ${String(sourceId)}`);
    const keyword = params.keyword;
    if (typeof keyword !== 'string') throw new Error('INVALID_PARAMS: book.search keyword');
    if (params.expectedSourceVersion !== undefined &&
      (typeof params.expectedSourceVersion !== 'string' || params.expectedSourceVersion !== source.sourceVersion)) {
      throw new Error('INVALID_PARAMS: expectedSourceVersion mismatch');
    }
    const result = await options.page(params);
    const receipt = options.capability && params.pageReceipt === true
      ? buildReceipt(params, source, page, keyword, result)
      : undefined;
    served.push({ page, receipt, bookIds: result.books.map(candidate => candidate.bookId) });
    return {
      sourceId: source.sourceId,
      sourceVersion: source.sourceVersion,
      contentKind: 'text',
      books: result.books,
      ...(receipt === undefined ? {} : { pageReceipt: receipt }),
    } as Reply;
  }
  const core: SearchCore = {
    supportsCoreCapability: name => options.capability && name === 'book.search.page-receipt.v1',
    request: async (method, params) => {
      let data: Reply;
      switch (method) {
        case 'source.list': data = { sources: options.sources() }; break;
        case 'bookshelf.list': data = { books: [] }; break;
        case 'search.history.list': data = { keywords: history.slice(), count: history.length }; break;
        case 'search.history.add': history.unshift(String(params.keyword)); data = {}; break;
        case 'book.search': data = await searchReply(params); break;
        default: throw new Error(`unexpected RPC ${method}`);
      }
      return { data } as Awaited<ReturnType<SearchCore['request']>>;
    },
  };
  return { core, calls, served };
}

function observeHost(core: () => SearchCore): { host: SearchHost; settled: () => ObservedFacts[] } {
  const facts: ObservedFacts[] = [];
  const host = new SearchHost(core, () => true, () => {}, (name, entry) => {
    facts.push({ event: name, ...entry });
  }, () => true);
  return { host, settled: () => facts.filter(entry => entry.stage === 'settled') };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500 && !predicate(); turn += 1) await setImmediate();
  assert.ok(predicate(), 'search did not reach the expected public state');
}

test('SearchGateway separates wire source rows from SearchSource domain records with category', async () => {
  const wireRows: WireSource[] = [
    wireSource('source-novel', 'v1'),
    wireSource('source-comic', 'v2', { name: 'Comic Wire', bookSourceType: 2 }),
  ];
  let calls = 0;
  const core: SearchCore = {
    supportsCoreCapability: () => false,
    request: async (method, params) => {
      calls += 1;
      assert.equal(method, 'source.list');
      assert.deepEqual(params, {});
      return { data: { sources: wireRows } } as never;
    },
  };
  const loaded = await new SearchGateway(core).loadSources();
  assert.deepEqual(loaded, [
    domainSource('source-novel', 'v1'),
    { ...domainSource('source-comic', 'v2', 'comic'), name: 'Comic Wire' },
  ]);
  for (const row of wireRows) {
    assert.equal(Object.prototype.hasOwnProperty.call(row, 'category'), false);
  }
  assert.equal(calls, 1);
});

test('SearchGateway rejects invalid pages before dispatch and a wrong frozen source version at the controlled gateway', async () => {
  const dispatched: Params[] = [];
  const rejectingCore: SearchCore = {
    supportsCoreCapability: name => name === 'book.search.page-receipt.v1',
    request: async (_method, params) => {
      dispatched.push(structuredClone(params));
      return { data: {} } as never;
    },
  };
  const gateway = new SearchGateway(rejectingCore);
  const invalidPages: unknown[] = [0, -1, 1.5, Number.NaN, '2'];
  for (const page of invalidPages) {
    const outcome = await gateway.searchBySource(
      domainSource('source-page', 'v1'), 'Fixture novel', () => true, 'query', undefined, page as number,
    );
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, 'invalid search request');
    assert.deepEqual(outcome.results, []);
  }
  assert.equal(dispatched.length, 0);

  const strict = createCore({
    sources: () => [wireSource('source-page', 'v2')],
    capability: true,
    page: () => ({ books: [book('target', 'Target')], state: 'end' }),
  });
  const outcome = await new SearchGateway(strict.core).searchBySource(
    domainSource('source-page', 'v1'), 'Fixture novel', () => true, 'query',
  );
  assert.equal(outcome.ok, false);
  assert.match(outcome.error ?? '', /INVALID_PARAMS: expectedSourceVersion mismatch/);
  assert.deepEqual(outcome.results, []);
  assert.equal(strict.calls.length, 1);
  assert.equal(strict.calls[0].page, 1);
  assert.equal(typeof strict.calls[0].page, 'number');
  assert.equal(strict.calls[0].pageReceipt, true);
  assert.equal(strict.calls[0].expectedSourceVersion, 'v1');
  assert.equal(strict.served.length, 0);
});

/** Controlled-gateway client-rule test: the synthetic fixture error proves the Host sends
 * expectedSourceVersion and surfaces a gateway rejection; Core's actual rejection shape
 * (details.reason sourceVersionDrift) is recorded in CORE_INPUT_RULE_AUTHORITY. */
test('controlled gateway rejects string page, invalid page, and wrong source version instead of coercing', async () => {
  let servedPages = 0;
  const strict = createCore({
    sources: () => [wireSource('source-page', 'v1')],
    capability: true,
    page: () => {
      servedPages += 1;
      return { books: [book('p1', 'First')], state: 'end' };
    },
  });
  for (const page of ['2', 0, -1, 1.5, undefined]) {
    await assert.rejects(
      () => strict.core.request('book.search', {
        sourceId: 'source-page', keyword: 'Fixture novel', page,
        pageReceipt: true, expectedSourceVersion: 'v1',
      }),
      /INVALID_PARAMS: book\.search page expects u32/,
    );
  }
  await assert.rejects(
    () => strict.core.request('book.search', {
      sourceId: 'source-page', keyword: 'Fixture novel', page: 2,
      pageReceipt: true, expectedSourceVersion: 'wrong',
    }),
    /INVALID_PARAMS: expectedSourceVersion mismatch/,
  );
  assert.equal(strict.calls.length, 6);
  assert.equal(servedPages, 0);
});

test('three-page continuation keeps raw integer page, receipt flag, and frozen version per page and reaches the unique third-page target', async () => {
  const wireV1 = wireSource('source-page', 'v1');
  const { core, calls, served } = createCore({
    sources: () => [wireV1],
    capability: true,
    page: params => {
      const page = requireRawPage(params.page);
      if (page === 1) return { books: [book('p1-distractor', 'First Page Distractor')], state: 'next' };
      if (page === 2) return { books: [book('p2-distractor', 'Second Page Distractor')], state: 'next' };
      if (page === 3) return { books: [book('p3-target', 'Unique Third Page Target')], state: 'end' };
      throw new Error(`unexpected page ${page}`);
    },
  });
  const { host, settled } = observeHost(() => core);
  host.open();
  host.search('Fixture novel');
  await waitFor(() => !host.isRunning() && host.presentation().results.some(item => item.bookId === 'p1-distractor'));
  assert.deepEqual(host.sources(), [domainSource('source-page', 'v1')]);
  assert.equal(host.presentation().hasMore, true);

  host.needMoreResults();
  await waitFor(() => calls.length === 2 && !host.isRunning());
  assert.equal(calls[1].page, 2);
  assert.equal(typeof calls[1].page, 'number');
  assert.equal(calls[1].expectedSourceVersion, 'v1');
  assert.equal(calls[1].pageReceipt, true);
  assert.equal(host.presentation().hasMore, true);
  host.needMoreResults();
  await waitFor(() => calls.length === 3 && !host.isRunning());

  assert.deepEqual(calls.map(params => params.page), [1, 2, 3]);
  for (const params of calls) {
    assert.equal(typeof params.page, 'number');
    assert.equal(params.keyword, 'Fixture novel');
    assert.equal(params.sourceId, 'source-page');
    assert.equal(params.expectedSourceVersion, 'v1');
    assert.equal(params.pageReceipt, true);
  }
  assert.deepEqual(served.map(entry => entry.page), [1, 2, 3]);
  assert.deepEqual(served.map(entry => entry.receipt?.requestedPage), [1, 2, 3]);
  assert.deepEqual(served.map(entry => entry.receipt?.state), ['next', 'next', 'end']);
  assert.deepEqual(served.map(entry => entry.receipt?.sourceId), ['source-page', 'source-page', 'source-page']);
  assert.deepEqual(served.map(entry => entry.receipt?.sourceVersion), ['v1', 'v1', 'v1']);
  assert.deepEqual(served.map(entry => entry.receipt?.nextPage), [2, 3, undefined]);

  const facts = settled();
  assert.deepEqual(facts.map(entry => entry.requestedPage), [1, 2, 3]);
  assert.deepEqual(facts.map(entry => entry.receiptState), ['next', 'next', 'end']);
  assert.deepEqual(facts.map(entry => entry.progressState), ['ready', 'ready', 'end']);
  assert.deepEqual(facts.map(entry => entry.nextPage), [2, 3, undefined]);
  assert.deepEqual(facts.map(entry => entry.outcome), ['completed', 'receipt', 'receipt']);

  const presentation = host.presentation();
  assert.deepEqual(presentation.results.map(item => item.bookId), ['p1-distractor', 'p2-distractor', 'p3-target']);
  assert.equal(presentation.hasMore, false);
  assert.equal(presentation.failedSourceCount, 0);
  assert.equal(presentation.stopped, false);
  for (const result of presentation.results) {
    assert.equal(result.sourceId, 'source-page');
    assert.equal(result.sourceName, 'Page Source');
    assert.equal(result.bookSourceUrl, 'https://source-page.example.test');
    assert.equal(result.sourceRuleVersion, 'v1');
    assert.equal(result.category, 'novel');
    assert.equal(result.searchRequestId, presentation.results[0].searchRequestId);
  }
  host.needMoreResults();
  await setImmediate();
  await setImmediate();
  assert.equal(calls.length, 3);
  host.close();
});

test('continuation requests pageReceipt and frozen source version for every page and reaches the unique second-page target', async () => {
  const wireV1 = wireSource('source-page', 'v1');
  const { core, calls, served } = createCore({
    sources: () => [wireV1],
    capability: true,
    page: params => {
      const page = requireRawPage(params.page);
      if (page === 1) return { books: [book('p1-distractor', 'First Page Distractor')], state: 'next' };
      if (page === 2) return { books: [book('p2-target', 'Unique Second Page Target')], state: 'end' };
      throw new Error(`unexpected page ${page}`);
    },
  });
  const { host, settled } = observeHost(() => core);
  host.open();
  host.search('Fixture novel');
  await waitFor(() => !host.isRunning() && host.presentation().results.some(item => item.bookId === 'p1-distractor'));
  assert.equal(calls.length, 1);
  assert.equal(host.presentation().hasMore, true);

  host.needMoreResults();
  await waitFor(() => calls.length === 2 && !host.isRunning());
  assert.deepEqual(calls.map(params => params.page), [1, 2]);
  for (const params of calls) {
    assert.equal(typeof params.page, 'number');
    assert.equal(params.keyword, 'Fixture novel');
    assert.equal(params.sourceId, 'source-page');
    assert.equal(params.expectedSourceVersion, 'v1');
    assert.equal(params.pageReceipt, true);
  }
  assert.deepEqual(served.map(entry => entry.receipt?.state), ['next', 'end']);
  assert.deepEqual(settled().map(entry => entry.progressState), ['ready', 'end']);
  assert.deepEqual(host.presentation().results.map(item => item.bookId).sort(), ['p1-distractor', 'p2-target']);
  assert.equal(host.presentation().hasMore, false);
  assert.equal(host.presentation().failedSourceCount, 0);
  host.close();
});

test('missing page-receipt capability sends no receipt fields and does not continue pagination', async () => {
  const wireV1 = wireSource('source-page', 'v1');
  const { core, calls, served } = createCore({
    sources: () => [wireV1],
    capability: false,
    page: params => {
      const page = requireRawPage(params.page);
      if (page === 1) return { books: [book('legacy-1', 'Legacy Hit')], state: 'next' };
      throw new Error(`unexpected page ${page}`);
    },
  });
  const { host, settled } = observeHost(() => core);
  host.open();
  host.search('Fixture novel');
  await waitFor(() => !host.isRunning() && host.presentation().results.some(item => item.bookId === 'legacy-1'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].page, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0], 'pageReceipt'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0], 'expectedSourceVersion'), false);
  assert.equal(served[0].receipt, undefined);
  assert.equal(host.presentation().hasMore, false);
  assert.equal(host.presentation().failedSourceCount, 0);
  const facts = settled();
  assert.equal(facts.length, 1);
  assert.equal(facts[0].outcome, 'completed');
  assert.equal(facts[0].receiptState, undefined);
  assert.equal(facts[0].progressState, 'unknown');
  host.needMoreResults();
  await setImmediate();
  await setImmediate();
  assert.equal(calls.length, 1);
  host.close();
});

test('explicit end receipt stops continuation without dispatching another page', async () => {
  const wireV1 = wireSource('source-page', 'v1');
  const { core, calls } = createCore({
    sources: () => [wireV1],
    capability: true,
    page: () => ({ books: [book('p1-only', 'Only Page')], state: 'end' }),
  });
  const { host, settled } = observeHost(() => core);
  host.open();
  host.search('Fixture novel');
  await waitFor(() => !host.isRunning() && host.presentation().results.some(item => item.bookId === 'p1-only'));
  assert.equal(host.presentation().hasMore, false);
  assert.equal(host.presentation().failedSourceCount, 0);
  const facts = settled();
  assert.equal(facts.length, 1);
  assert.equal(facts[0].receiptState, 'end');
  assert.equal(facts[0].progressState, 'end');
  assert.equal(facts[0].nextPage, undefined);
  host.needMoreResults();
  await setImmediate();
  await setImmediate();
  assert.equal(calls.length, 1);
  host.close();
});

test('repeated page content with content-derived fingerprints becomes unknown and never advances to a third page', async () => {
  const wireV1 = wireSource('source-page', 'v1');
  const repeated = [book('p1-distractor', 'First Page Distractor')];
  const { core, calls, served } = createCore({
    sources: () => [wireV1],
    capability: true,
    page: params => {
      const page = requireRawPage(params.page);
      if (page === 1) return { books: repeated, state: 'next' };
      if (page === 2) return { books: repeated, state: 'next' };
      throw new Error(`unexpected page ${page}`);
    },
  });
  const { host, settled } = observeHost(() => core);
  host.open();
  host.search('Fixture novel');
  await waitFor(() => !host.isRunning() && host.presentation().results.some(item => item.bookId === 'p1-distractor'));
  host.needMoreResults();
  await waitFor(() => calls.length === 2 && !host.isRunning());
  assert.deepEqual(calls.map(params => params.page), [1, 2]);
  assert.equal(served.length, 2);
  assert.equal(served[1].receipt?.responseFingerprint, served[0].receipt?.responseFingerprint);
  assert.equal(served[1].receipt?.candidateFingerprint, served[0].receipt?.candidateFingerprint);
  assert.notEqual(served[1].receipt?.requestFingerprint, served[0].receipt?.requestFingerprint);
  const progress = new BookSearchPageProgress();
  for (const entry of served) {
    progress.accept(
      readBookSearchPageReceipt(entry.receipt, 'source-page', 'v1', 'Fixture novel', entry.page),
      entry.bookIds,
    );
  }
  assert.equal(progress.state, 'unknown');
  assert.equal(progress.reason, 'noNewCandidates');
  assert.equal(progress.page, 2);
  const facts = settled();
  assert.deepEqual(facts.map(entry => entry.receiptState), ['next', 'next']);
  assert.deepEqual(facts.map(entry => entry.progressState), ['ready', 'unknown']);
  assert.equal(facts[1].nextPage, undefined);
  assert.deepEqual(host.presentation().results.map(item => item.bookId), ['p1-distractor']);
  assert.equal(host.presentation().hasMore, false);
  assert.equal(host.presentation().failedSourceCount, 0);
  host.needMoreResults();
  await setImmediate();
  await setImmediate();
  assert.equal(calls.length, 2);
  host.close();
});

test('source version switch prunes old cursor and restarts page one with the new frozen version', async () => {
  const wireV1 = wireSource('source-page', 'v1');
  const wireV2 = wireSource('source-page', 'v2');
  let activeSources: WireSource[] = [wireV1];
  const { core, calls, served } = createCore({
    sources: () => activeSources,
    capability: true,
    page: params => {
      const page = requireRawPage(params.page);
      if (page !== 1) throw new Error(`unexpected page ${page}`);
      const version = activeSources[0].sourceVersion;
      return version === 'v1'
        ? { books: [book('v1-distractor', 'V1 Distractor')], state: 'next' }
        : { books: [book('v2-target', 'V2 Target')], state: 'end' };
    },
  });
  const { host, settled } = observeHost(() => core);
  host.open();
  host.search('Fixture novel');
  await waitFor(() => !host.isRunning() && host.presentation().results.some(item => item.bookId === 'v1-distractor'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].page, 1);
  assert.equal(calls[0].expectedSourceVersion, 'v1');
  assert.equal(host.presentation().hasMore, true);

  activeSources = [wireV2];
  host.refreshSources();
  await waitFor(() => host.sources().length === 1 && host.sources()[0].sourceVersion === 'v2');
  await setImmediate();
  assert.equal(host.presentation().results.some(item => item.bookId === 'v1-distractor'), false);
  assert.equal(host.presentation().hasMore, true);

  host.needMoreResults();
  await waitFor(() => calls.length === 2 && !host.isRunning());
  assert.deepEqual(calls.map(params => params.page), [1, 1]);
  assert.deepEqual(calls.map(params => params.expectedSourceVersion), ['v1', 'v2']);
  for (const params of calls) {
    assert.equal(typeof params.page, 'number');
    assert.equal(params.pageReceipt, true);
  }
  assert.deepEqual(served.map(entry => entry.receipt?.sourceVersion), ['v1', 'v2']);
  assert.deepEqual(settled().map(entry => entry.progressState), ['ready', 'end']);
  assert.deepEqual(host.presentation().results.map(item => item.bookId), ['v2-target']);
  assert.equal(host.presentation().hasMore, false);
  assert.equal(host.presentation().failedSourceCount, 0);
  host.close();
});

test('late continuation result after stop cannot overwrite retained results', async () => {
  const wireV1 = wireSource('source-page', 'v1');
  const pageTwo = Promise.withResolvers<PageResult>();
  const { core, calls } = createCore({
    sources: () => [wireV1],
    capability: true,
    page: params => {
      const page = requireRawPage(params.page);
      if (page === 1) return { books: [book('p1-retained', 'Retained Result')], state: 'next' };
      if (page === 2) return pageTwo.promise;
      throw new Error(`unexpected page ${page}`);
    },
  });
  const { host, settled } = observeHost(() => core);
  host.open();
  host.search('Fixture novel');
  await waitFor(() => !host.isRunning() && host.presentation().results.some(item => item.bookId === 'p1-retained'));
  host.needMoreResults();
  await waitFor(() => calls.length === 2);
  host.stop();
  assert.equal(host.isRunning(), false);
  assert.equal(host.presentation().stopped, true);
  pageTwo.resolve({ books: [book('p2-late', 'Late Second Page Target')], state: 'end' });
  await setImmediate();
  await setImmediate();
  assert.equal(host.presentation().stopped, true);
  assert.equal(host.presentation().failedSourceCount, 0);
  assert.deepEqual(host.presentation().results.map(item => item.bookId), ['p1-retained']);
  assert.equal(settled().length, 1);
  host.needMoreResults();
  await setImmediate();
  await setImmediate();
  assert.equal(calls.length, 2);
  host.close();
});

test('second page error is isolated and leaves retained first-page results without further dispatch', async () => {
  const wireV1 = wireSource('source-page', 'v1');
  const { core, calls, served } = createCore({
    sources: () => [wireV1],
    capability: true,
    page: params => {
      const page = requireRawPage(params.page);
      if (page === 1) return { books: [book('p1-retained', 'Retained Result')], state: 'next' };
      throw new Error('second page failed');
    },
  });
  const { host, settled } = observeHost(() => core);
  host.open();
  host.search('Fixture novel');
  await waitFor(() => !host.isRunning() && host.presentation().results.some(item => item.bookId === 'p1-retained'));
  host.needMoreResults();
  await waitFor(() => calls.length === 2 && !host.isRunning() && host.presentation().failedSourceCount === 1);
  assert.deepEqual(calls.map(params => params.page), [1, 2]);
  assert.equal(served.length, 1);
  const facts = settled();
  assert.deepEqual(facts.map(entry => entry.outcome), ['completed', 'failed']);
  assert.equal(facts[1].progressState, 'ready');
  assert.equal(facts[1].receiptState, undefined);
  assert.deepEqual(host.presentation().results.map(item => item.bookId), ['p1-retained']);
  assert.equal(host.presentation().kind, 'results');
  assert.equal(host.presentation().failedSourceCount, 1);
  assert.equal(host.presentation().hasMore, false);
  host.needMoreResults();
  await setImmediate();
  await setImmediate();
  assert.equal(calls.length, 2);
  host.close();
});

test('authoritative Core cycling page template keeps distinct candidates while third page request fingerprint repeats', () => {
  const { buildIdentity, pages } = CORE_CYCLING_PAGE_AUTHORITY;
  assert.equal(buildIdentity.gitDirty, false);
  assert.equal(pages.length, 3);
  assert.deepEqual(pages.map(page => page.books.map(item => item.bookId)), [
    ['https://isolated.example.test/b1'],
    ['https://isolated.example.test/b2'],
    ['https://isolated.example.test/b3'],
  ]);
  const receipts = pages.map(page => page.pageReceipt);
  assert.deepEqual(receipts.map(receipt => receipt.requestedPage), [1, 2, 3]);
  assert.deepEqual(receipts.map(receipt => receipt.state), ['next', 'next', 'next']);
  assert.deepEqual(receipts.map(receipt => receipt.nextPage), [2, 3, 4]);
  assert.equal(receipts[2].requestFingerprint, receipts[0].requestFingerprint);
  assert.notEqual(receipts[1].requestFingerprint, receipts[0].requestFingerprint);
  assert.equal(new Set(receipts.map(receipt => receipt.responseFingerprint)).size, 3);
  assert.equal(new Set(receipts.map(receipt => receipt.candidateFingerprint)).size, 3);

  const parsed = pages.map((page, index) => readBookSearchPageReceipt(
    page.pageReceipt, page.sourceId, page.sourceVersion, page.pageReceipt.query, index + 1,
  ));
  assert.deepEqual(parsed.map(receipt => receipt.requestedPage), [1, 2, 3]);
  const progress = new BookSearchPageProgress();
  progress.accept(parsed[0], pages[0].books.map(item => item.bookId));
  assert.equal(progress.state, 'ready');
  assert.equal(progress.page, 2);
  progress.accept(parsed[1], pages[1].books.map(item => item.bookId));
  assert.equal(progress.state, 'ready');
  assert.equal(progress.page, 3);
  progress.accept(parsed[2], pages[2].books.map(item => item.bookId));
  assert.equal(progress.state, 'unknown');
  assert.equal(progress.reason, 'noProgress');
  assert.equal(progress.page, 3);
});

test('SearchHost stops on authoritative Core noProgress third page and never dispatches page four', async () => {
  const authority = CORE_CYCLING_PAGE_AUTHORITY;
  const sourceVersion = authority.pages[0].sourceVersion;
  const calls: Params[] = [];
  const served: number[] = [];
  const history: string[] = [];
  const core: SearchCore = {
    supportsCoreCapability: name => name === 'book.search.page-receipt.v1',
    request: async (method, params) => {
      let data: unknown;
      switch (method) {
        case 'source.list':
          data = {
            sources: [wireSource(authority.sourceId, sourceVersion, {
              name: 'test', baseUrl: 'https://isolated.example.test',
            })],
          };
          break;
        case 'bookshelf.list': data = { books: [] }; break;
        case 'search.history.list': data = { keywords: history.slice(), count: history.length }; break;
        case 'search.history.add': history.unshift(String(params.keyword)); data = {}; break;
        case 'book.search': {
          calls.push(structuredClone(params));
          const page = params.page;
          assert.equal(typeof page, 'number');
          assert.equal(Number.isSafeInteger(page), true);
          assert.ok((page as number) >= 1);
          assert.equal(params.sourceId, authority.sourceId);
          assert.equal(params.keyword, authority.keyword);
          assert.equal(params.pageReceipt, true);
          assert.equal(params.expectedSourceVersion, sourceVersion);
          if ((page as number) > authority.pages.length) throw new Error(`unexpected page ${String(page)}`);
          served.push(page as number);
          data = authority.pages[(page as number) - 1];
          break;
        }
        default: throw new Error(`unexpected RPC ${method}`);
      }
      return { data } as Awaited<ReturnType<SearchCore['request']>>;
    },
  };
  const { host, settled } = observeHost(() => core);
  host.open();
  host.search(authority.keyword);
  await waitFor(() => !host.isRunning() &&
    host.presentation().results.some(item => item.bookId === 'https://isolated.example.test/b1'));
  assert.deepEqual(host.sources().map(source => source.sourceId), [authority.sourceId]);
  assert.equal(host.presentation().hasMore, true);
  host.needMoreResults();
  await waitFor(() => calls.length === 2 && !host.isRunning());
  assert.equal(host.presentation().hasMore, true);
  host.needMoreResults();
  await waitFor(() => calls.length === 3 && !host.isRunning());

  assert.deepEqual(calls.map(params => params.page), [1, 2, 3]);
  for (const params of calls) {
    assert.equal(typeof params.page, 'number');
    assert.equal(params.pageReceipt, true);
    assert.equal(params.expectedSourceVersion, sourceVersion);
    assert.equal(params.sourceId, authority.sourceId);
    assert.equal(params.keyword, authority.keyword);
  }
  assert.deepEqual(served, [1, 2, 3]);
  const facts = settled();
  assert.deepEqual(facts.map(entry => entry.requestedPage), [1, 2, 3]);
  assert.deepEqual(facts.map(entry => entry.receiptState), ['next', 'next', 'next']);
  assert.deepEqual(facts.map(entry => entry.progressState), ['ready', 'ready', 'unknown']);
  assert.deepEqual(facts.map(entry => entry.nextPage), [2, 3, undefined]);
  assert.deepEqual(facts.map(entry => entry.outcome), ['completed', 'receipt', 'receipt']);
  const presentation = host.presentation();
  assert.deepEqual(presentation.results.map(item => item.bookId), [
    'https://isolated.example.test/b1',
    'https://isolated.example.test/b2',
    'https://isolated.example.test/b3',
  ]);
  assert.equal(presentation.hasMore, false);
  assert.equal(presentation.failedSourceCount, 0);
  assert.equal(presentation.stopped, false);
  host.needMoreResults();
  await setImmediate();
  await setImmediate();
  assert.deepEqual(calls.map(params => params.page), [1, 2, 3]);
  assert.equal(served.length, 3);
  host.close();
});

test('authoritative Core dispatch defaults missing or zero page to requestedPage one while Host sends explicit positive integers', () => {
  const authority = CORE_INPUT_RULE_AUTHORITY;
  assert.equal(Object.prototype.hasOwnProperty.call(authority.missingPageRequest, 'page'), false);
  assert.equal(authority.zeroPageRequest.page, 0);
  assert.equal(authority.explicitPageTwoRequest.page, 2);
  assert.equal(authority.defaultedPageResult.type, 'result');
  assert.equal(authority.defaultedPageResult.data.pageReceipt.requestedPage, 1);
  assert.equal(authority.defaultedPageResult.data.pageReceipt.state, 'next');
  assert.equal(authority.defaultedPageResult.data.pageReceipt.nextPage, 2);
  const parsed = readBookSearchPageReceipt(
    authority.defaultedPageResult.data.pageReceipt, authority.sourceId, authority.sourceVersion, 'fiction', 1,
  );
  assert.equal(parsed.requestedPage, 1);
  assert.equal(parsed.state, 'next');
  assert.equal(parsed.nextPage, 2);
  assert.equal(authority.explicitPageTwoResult.data.pageReceipt.requestedPage, 2);
  assert.equal(authority.explicitPageTwoResult.data.pageReceipt.nextPage, 3);
  assert.notEqual(
    authority.explicitPageTwoResult.data.pageReceipt.requestFingerprint,
    authority.defaultedPageResult.data.pageReceipt.requestFingerprint,
  );
});

test('authoritative Core dispatch reports sourceVersionDrift and rejects string or out-of-u32 pages', () => {
  const authority = CORE_INPUT_RULE_AUTHORITY;
  assert.equal(authority.stringPageRequest.page, '2');
  assert.equal(authority.outOfU32PageRequest.page, 4294967296);
  assert.equal(authority.wrongVersionRequest.expectedSourceVersion, 'wrong');
  assert.deepEqual(authority.wrongVersionError.error, {
    code: 'INVALID_PARAMS',
    message: 'book source version changed for a',
    retryable: false,
    details: {
      actualSourceVersion: authority.sourceVersion,
      expectedSourceVersion: 'wrong',
      reason: 'sourceVersionDrift',
      sourceId: 'a',
    },
  });
  assert.deepEqual(authority.stringPageError.error, {
    code: 'INVALID_PARAMS',
    message: 'invalid params for book.search',
    retryable: false,
    details: { method: 'book.search', source: 'invalid type: string "2", expected u32' },
  });
  assert.deepEqual(authority.outOfU32PageError.error, {
    code: 'INVALID_PARAMS',
    message: 'invalid params for book.search',
    retryable: false,
    details: { method: 'book.search', source: 'invalid value: integer `4294967296`, expected u32' },
  });

  const drift = parseReaderCoreEvent(JSON.stringify(authority.wrongVersionError));
  assert.equal(drift.type, 'error');
  assert.equal(drift.protocolVersion, 1);
  assert.equal(drift.requestId, 1);
  if (drift.type !== 'error') throw new Error('expected error event');
  assert.equal(drift.error.code, 'INVALID_PARAMS');
  assert.equal(drift.error.retryable, false);
  assert.equal(drift.error.message, 'book source version changed for a');
  assert.equal(drift.error.details.reason, 'sourceVersionDrift');
  assert.equal(drift.error.details.sourceId, 'a');
  assert.equal(drift.error.details.actualSourceVersion, authority.sourceVersion);
  assert.equal(drift.error.details.expectedSourceVersion, 'wrong');

  const stringPage = parseReaderCoreEvent(JSON.stringify(authority.stringPageError));
  assert.equal(stringPage.type, 'error');
  assert.equal(stringPage.protocolVersion, 1);
  assert.equal(stringPage.requestId, 1);
  if (stringPage.type !== 'error') throw new Error('expected error event');
  assert.equal(stringPage.error.code, 'INVALID_PARAMS');
  assert.equal(stringPage.error.retryable, false);
  assert.equal(stringPage.error.message, 'invalid params for book.search');
  assert.equal(stringPage.error.details.method, 'book.search');
  assert.equal(stringPage.error.details.source, 'invalid type: string "2", expected u32');

  const outOfU32Page = parseReaderCoreEvent(JSON.stringify(authority.outOfU32PageError));
  assert.equal(outOfU32Page.type, 'error');
  assert.equal(outOfU32Page.protocolVersion, 1);
  assert.equal(outOfU32Page.requestId, 1);
  if (outOfU32Page.type !== 'error') throw new Error('expected error event');
  assert.equal(outOfU32Page.error.code, 'INVALID_PARAMS');
  assert.equal(outOfU32Page.error.retryable, false);
  assert.equal(outOfU32Page.error.message, 'invalid params for book.search');
  assert.equal(outOfU32Page.error.details.method, 'book.search');
  assert.equal(outOfU32Page.error.details.source, 'invalid value: integer `4294967296`, expected u32');

  for (const valid of [authority.wrongVersionError, authority.stringPageError, authority.outOfU32PageError]) {
    assert.throws(
      () => parseReaderCoreEvent(JSON.stringify({ ...valid, protocolVersion: 0 })),
      /invalid Reader-Core event envelope/,
    );
  }
  assert.throws(
    () => parseReaderCoreEvent(JSON.stringify({
      ...authority.stringPageError,
      error: { code: 'INVALID_PARAMS', message: 'missing retryable', details: {} },
    })),
    /invalid Reader-Core error event/,
  );
});
