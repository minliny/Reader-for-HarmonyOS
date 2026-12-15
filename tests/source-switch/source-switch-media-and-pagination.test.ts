import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { STRICT_OHOS_UTIL_STUB, STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '../../../app/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static current() { return new ReaderRuntimeOwner(); }
        static isCurrent() { return true; }
      }
    `,
    '../../reading/application/BookAcquisitionCoordinator': 'export {};',
  },
});

const { SourceSwitchGateway } = await import('../../entry/src/main/ets/features/source/application/SourceSwitchGateway.ts');
hooks.deregister();

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function makePageReceipt(sourceId: string, query: string, page: number, state: 'next' | 'end' | 'unknown', books: unknown[], sourceVersion?: string) {
  return {
    sourceId,
    ...(sourceVersion !== undefined ? { sourceVersion } : {}),
    query,
    requestedPage: page,
    state,
    ...(state === 'next' ? { nextPage: page + 1 } : {}),
    requestFingerprint: sha256(`req:${sourceId}:${query}:${page}`),
    responseFingerprint: sha256(`resp:${sourceId}:${query}:${page}:${JSON.stringify(books)}`),
    candidateFingerprint: sha256(`cand:${sourceId}:${query}:${page}:${JSON.stringify(books)}`),
  };
}

test('Audit 2.3: SourceSwitchGateway.loadEnabledSources reads both top-level summary and nested bookSource media types/groups', async () => {
  let revision = 1;
  const fakeRuntime = {
    supportsCoreCapability: () => false,
    bookAcquisitions: () => ({ sourceRegistryRevision: () => revision }),
    async request(method: string) {
      assert.equal(method, 'source.list');
      return {
        data: {
          sources: [
            { sourceId: 'summary-comic-num', name: 'Source 1', baseUrl: 'https://s1.test', enabled: true, bookSourceType: 2, sourceVersion: 'v1' },
            { sourceId: 'summary-comic-str', name: 'Source 2', baseUrl: 'https://s2.test', enabled: true, bookSourceType: 'comic', sourceVersion: 'v1' },
            { sourceId: 'summary-manga-str', name: 'Source 3', baseUrl: 'https://s3.test', enabled: true, bookSourceType: 'manga', sourceVersion: 'v1' },
            { sourceId: 'summary-image-str', name: 'Source 4', baseUrl: 'https://s4.test', enabled: true, bookSourceType: 'image', sourceVersion: 'v1' },
            { sourceId: 'summary-audio-num', name: 'Source 5', baseUrl: 'https://s5.test', enabled: true, bookSourceType: 1, sourceVersion: 'v1' },
            { sourceId: 'summary-audio-str', name: 'Source 6', baseUrl: 'https://s6.test', enabled: true, bookSourceType: 'audio', sourceVersion: 'v1' },
            { sourceId: 'summary-group-comic', name: 'Source 7', baseUrl: 'https://s7.test', enabled: true, bookSourceType: 0, bookSourceGroup: '漫画', sourceVersion: 'v1' },
            { sourceId: 'summary-text-str', name: 'Source 8', baseUrl: 'https://s8.test', enabled: true, bookSourceType: 'text', sourceVersion: 'v1' },
            { sourceId: 'nested-comic', name: 'Source 9', baseUrl: 'https://s9.test', enabled: true, bookSource: { bookSourceType: 2 }, sourceVersion: 'v1' },
          ],
        },
      };
    },
  };

  const gateway = new SourceSwitchGateway(fakeRuntime as never);
  const loaded = await (gateway as unknown as {
    loadEnabledSources(c?: () => boolean): Promise<Map<string, { sourceId: string; category: string }>>;
  }).loadEnabledSources();

  assert.equal(loaded.get('summary-comic-num')?.category, 'comic');
  assert.equal(loaded.get('summary-comic-str')?.category, 'comic');
  assert.equal(loaded.get('summary-manga-str')?.category, 'comic');
  assert.equal(loaded.get('summary-image-str')?.category, 'comic');
  assert.equal(loaded.get('summary-group-comic')?.category, 'comic');
  assert.equal(loaded.get('summary-text-str')?.category, 'novel');
  assert.equal(loaded.get('nested-comic')?.category, 'comic');
  assert.equal(loaded.has('summary-audio-num'), false, 'audio numeric source must not be admitted as readable text');
  assert.equal(loaded.has('summary-audio-str'), false, 'audio string source must not be admitted as readable text');
});

test('a sweep bounds distinct nonmatching pages and does not replay uncertain pages until explicit restart', async () => {
  const calls: number[] = [];
  const gateway = new SourceSwitchGateway({
    supportsCoreCapability: () => true,
    bookAcquisitions: () => ({ sourceRegistryRevision: () => 1 }),
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'source.list') return { data: { sources: [
        { sourceId: 'other', name: 'Other', baseUrl: 'https://a.test', enabled: true, bookSourceType: 0, sourceVersion: 'v1' },
      ] } };
      if (method !== 'book.search') throw new Error(method);
      const page = Number(params.page);
      calls.push(page);
      const books = [{ bookId: 'https://a.test/' + page, title: 'Another book', author: 'B' }];
      return { data: { sourceId: 'other', sourceVersion: 'v1', books,
        pageReceipt: makePageReceipt('other', 'Target Book', page, page > 5 ? 'unknown' : 'next', books, 'v1') } };
    },
  } as never);
  const query = { sourceId: 'origin', bookId: '/1', bookName: 'Target Book', author: 'A',
    contentKind: 'text' as const, currentChapterIndex: 0, currentChapterTitle: 'Ch 1' };
  const result = await gateway.refreshCandidates(query);
  assert.equal(result.kind, 'sources');
  assert.equal(result.incompleteSourceCount, 1);
  assert.deepEqual(calls, [1, 2, 3, 4, 5]);
  await gateway.refreshCandidates(query);
  assert.equal(calls.length, 5);
  await gateway.refreshCandidates(query, undefined, undefined, [], true);
  assert.deepEqual(calls.slice(5), [1, 2, 3, 4, 5]);
});

const unversionedQuery = { sourceId: 'origin', bookId: '/1', bookName: 'Target Book', author: 'Alice',
  contentKind: 'text' as const, currentChapterIndex: 0, currentChapterTitle: 'Ch 1' };

// Host input variants allowed by the schema, not claims about what a specific Core binary emits.
function unversionedSweep(response: (page: number, call: number) => Record<string, unknown>,
  authority: { sourceRegistryRevision(): number; currentSourceVersion?(id: string): Promise<string | undefined> } =
    { sourceRegistryRevision: () => 1 }) {
  const searches: unknown[][] = [];
  const timings: unknown[] = [];
  const gateway = new SourceSwitchGateway({
    supportsCoreCapability: (cap: string) => cap === 'book.search.page-receipt.v1',
    bookAcquisitions: () => authority,
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'source.list') return { data: { sources: [
        { sourceId: 'other', name: 'Other', baseUrl: 'https://a.test', enabled: true, bookSourceType: 0 },
      ] } };
      if (method === 'search-book.put') {
        timings.push((params.acquisition as { sourceVersion: string }).sourceVersion);
        return { data: {} };
      }
      if (method !== 'book.search') throw new Error(method);
      searches.push([params.page, params.expectedSourceVersion, params.pageReceipt]);
      return { data: { sourceId: 'other', ...response(Number(params.page), searches.length) } };
    },
  } as never);
  return { gateway, searches, timings };
}

test('a receipt-only version pins the next page and a different version cannot publish a candidate or timing', async () => {
  const { gateway, searches, timings } = unversionedSweep(page => {
    const books = [{ bookId: 'https://a.test/' + page, title: page === 1 ? 'Other' : 'Target Book', author: 'Alice' }];
    return { books, ...(page === 1 ? {} : { sourceVersion: 'v2' }),
      pageReceipt: makePageReceipt('other', 'Target Book', page, page === 1 ? 'next' : 'end', books, page === 1 ? 'v1' : 'v2') };
  });
  const result = await gateway.refreshCandidates(unversionedQuery);
  assert.equal(result.kind, 'sources');
  assert.deepEqual(searches, [[1, undefined, true], [2, 'v1', true]]);
  assert.deepEqual(result.candidates, []);
  assert.equal(result.incompleteSourceCount, 1);
  assert.deepEqual(timings, []);
});

test('a contradictory response cannot pin a version and a valid retry carries the receipt version through timing', async () => {
  const { gateway, searches, timings } = unversionedSweep((page, call) => {
    const books = [{ bookId: 'https://a.test/1', title: 'Target Book', author: 'Alice' }];
    return { books, ...(call === 1 ? { sourceVersion: 'wrong' } : {}),
      pageReceipt: makePageReceipt('other', 'Target Book', page, 'end', books, 'v1') };
  });
  const rejected = await gateway.refreshCandidates(unversionedQuery);
  assert.equal(rejected.kind, 'sources');
  assert.equal(rejected.incompleteSourceCount, 1);
  assert.deepEqual(rejected.candidates, []);
  assert.deepEqual(timings, []);
  const retried = await gateway.refreshCandidates(unversionedQuery);
  assert.equal(retried.kind, 'sources');
  assert.deepEqual(searches, [[1, undefined, true], [1, undefined, true]]);
  assert.equal(retried.incompleteSourceCount, 0);
  assert.deepEqual(retried.candidates.map(row => row.sourceVersion), ['v1']);
  assert.deepEqual(timings, ['v1']);
});

test('picking a receipt-only candidate requires live authority for the same source and registry revision', async () => {
  let live: string | undefined = 'v1';
  let revision = 1;
  let changeDuringRead = false;
  const checks: string[] = [];
  const { gateway, timings } = unversionedSweep(page => {
    const books = [{ bookId: 'https://a.test/1', title: 'Target Book', author: 'Alice' }];
    return { books, pageReceipt: makePageReceipt('other', 'Target Book', page, 'end', books, 'v1') };
  }, {
    sourceRegistryRevision: () => revision,
    async currentSourceVersion(id: string) {
      checks.push(id);
      if (changeDuringRead) revision += 1;
      return live;
    },
  });
  const result = await gateway.refreshCandidates(unversionedQuery);
  assert.equal(result.kind, 'sources');
  const candidate = result.candidates[0];
  assert.equal(candidate.sourceVersion, 'v1');
  assert.deepEqual(checks, []);
  const qualify = () => gateway.resolveProbeQueryIdentity(unversionedQuery, () => true, candidate);
  assert.deepEqual(await qualify(), unversionedQuery);
  live = 'v2';
  await assert.rejects(qualify(), /候选书源已变更或不可用/);
  live = undefined;
  await assert.rejects(qualify(), /候选书源已变更或不可用/);
  live = 'v1';
  changeDuringRead = true;
  await assert.rejects(qualify(), /书源配置已变更/);
  assert.deepEqual(checks, ['other', 'other', 'other', 'other']);
  assert.deepEqual(timings, ['v1']);
});

test('retiring a sweep during candidate decoding leaves the page and observed version available to its successor', async () => {
  let current = true;
  const { gateway, searches, timings } = unversionedSweep((page, call) => {
    // Invalidate after receiving the response, while the decoder yields on a large page.
    if (call === 1) setTimeout(() => { current = false; }, 0);
    const books = Array.from({ length: call === 1 ? 64 : 1 }, (_, i) =>
      ({ bookId: 'https://a.test/' + i, title: 'Target Book', author: 'Alice' }));
    const sourceVersion = call === 1 ? 'v1' : 'v2';
    return { books, sourceVersion, pageReceipt: makePageReceipt('other', 'Target Book', page, 'end', books, sourceVersion) };
  });
  const retired = await gateway.refreshCandidates(unversionedQuery, () => current);
  assert.equal(retired.kind, 'noSources');
  assert.deepEqual(timings, []);
  const successor = await gateway.refreshCandidates(unversionedQuery);
  assert.equal(successor.kind, 'sources');
  assert.deepEqual(searches, [[1, undefined, true], [1, undefined, true]]);
  assert.deepEqual(successor.candidates.map(row => row.sourceVersion), ['v2']);
  assert.deepEqual(timings, ['v2']);
});

test('an explicit unknown receipt stays incomplete without replay until the user restarts', async () => {
  const { gateway, searches } = unversionedSweep(page => {
    const books = [{ bookId: 'https://a.test/1', title: 'Other', author: 'Alice' }];
    return { books, pageReceipt: makePageReceipt('other', 'Target Book', page, 'unknown', books, 'v1') };
  });
  for (const restart of [false, false, true]) {
    const result = await gateway.refreshCandidates(unversionedQuery, undefined, undefined, [], restart);
    assert.equal(result.kind, 'sources');
    assert.equal(result.incompleteSourceCount, 1);
    assert.equal(searches.length, restart ? 2 : 1);
  }
  assert.deepEqual(searches, [[1, undefined, true], [1, undefined, true]]);
});

test('H4: SourceSwitchGateway.refreshCandidates terminates cleanly on empty page, duplicate candidates, end receipt, and version drift without infinite loop', async () => {
  const searchCalls = new Map<string, number>();
  const fakeRuntime = {
    supportsCoreCapability: (cap: string) => cap === 'book.search.page-receipt.v1',
    bookAcquisitions: () => ({ sourceRegistryRevision: () => 1 }),
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'source.list') {
        return {
          data: {
            sources: [
              // Empty page claiming state='next' -> must terminate as incomplete/unknown, never loop infinitely!
              { sourceId: 'empty-next', name: 'EmptyNext', baseUrl: 'https://e.test', enabled: true, bookSourceType: 0, sourceVersion: 'v1' },
              // Duplicate bookUrl across pages claiming state='next' -> must terminate as unknown (noNewCandidates).
              { sourceId: 'dup-next', name: 'DupNext', baseUrl: 'https://d.test', enabled: true, bookSourceType: 0, sourceVersion: 'v1' },
              // Clean multi-page ending with 'end' on page 2.
              { sourceId: 'clean-end', name: 'CleanEnd', baseUrl: 'https://c.test', enabled: true, bookSourceType: 0, sourceVersion: 'v1' },
              // Source without pinned sourceVersion drifting from v1 on page 1 to v2 on page 2.
              { sourceId: 'drift-ver', name: 'DriftVer', baseUrl: 'https://v.test', enabled: true, bookSourceType: 0 },
            ],
          },
        };
      }
      if (method === 'book.search') {
        const sourceId = params['sourceId'] as string;
        const page = params['page'] as number;
        const count = (searchCalls.get(sourceId) ?? 0) + 1;
        searchCalls.set(sourceId, count);
        if (count > 5) throw new Error(`Infinite pagination loop detected for ${sourceId}`);

        if (sourceId === 'empty-next') {
          return {
            data: {
              sourceId,
              sourceVersion: 'v1',
              books: [],
              pageReceipt: makePageReceipt(sourceId, 'Target Book', page, 'next', [], 'v1'),
            },
          };
        }
        if (sourceId === 'dup-next') {
          const books = [{ bookId: 'https://d.test/other', title: 'Other Book', author: 'Someone' }];
          return {
            data: {
              sourceId,
              sourceVersion: 'v1',
              books,
              pageReceipt: makePageReceipt(sourceId, 'Target Book', page, 'next', books, 'v1'),
            },
          };
        }
        if (sourceId === 'clean-end') {
          const books = page === 1
            ? [{ bookId: 'https://c.test/other', title: 'Other Book', author: 'Someone' }]
            : [{ bookId: 'https://c.test/target', title: 'Target Book', author: 'Alice' }];
          return {
            data: {
              sourceId,
              sourceVersion: 'v1',
              books,
              pageReceipt: makePageReceipt(sourceId, 'Target Book', page, page === 1 ? 'next' : 'end', books, 'v1'),
            },
          };
        }
        if (sourceId === 'drift-ver') {
          const ver = page === 1 ? 'v1' : 'v2';
          const books = [{ bookId: `https://v.test/p${page}`, title: 'Other Book', author: 'Someone' }];
          return {
            data: {
              sourceId,
              sourceVersion: ver,
              books,
              pageReceipt: makePageReceipt(sourceId, 'Target Book', page, 'next', books, ver),
            },
          };
        }
      }
      if (method === 'search-book.put') {
        return { data: {} };
      }
      throw new Error(`unexpected request: ${method}`);
    },
  };

  const gateway = new SourceSwitchGateway(fakeRuntime as never);
  const outcome = await gateway.refreshCandidates({
    sourceId: 'origin',
    bookId: 'https://origin.test/1',
    bookName: 'Target Book',
    author: 'Alice',
    contentKind: 'text',
    currentChapterIndex: 0,
    currentChapterTitle: 'Ch 1',
  });

  assert.equal(outcome.kind, 'sources');
  assert.equal(outcome.candidates.length, 1);
  assert.equal(outcome.candidates[0].sourceId, 'clean-end');
  assert.equal(searchCalls.get('empty-next'), 1, 'empty page with state=next must terminate immediately after 1 page');
  assert.equal(searchCalls.get('dup-next'), 2, 'duplicate candidates across pages must terminate on page 2');
  assert.equal(searchCalls.get('clean-end'), 2);
  assert.equal(searchCalls.get('drift-ver'), 2, 'version drift on page 2 must stop further pagination');
  assert.equal(outcome.incompleteSourceCount, 3, 'empty-next, dup-next, and drift-ver must be counted incomplete');
});
