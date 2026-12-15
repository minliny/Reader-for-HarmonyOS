import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: READING_COMMON_SPECIFIERS,
  suffixes: READING_COMMON_SUFFIXES,
});

const {
  clearReaderDirectoryBookStates,
  openReaderDirectoryNavigation,
  ReaderDirectoryNavigationGateway,
} = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');
const {
  DIRECTORY_PAGE_SIZE,
  ReaderDirectoryPageWindow,
  cacheReaderDirectoryNavigationPage,
  cachedDirectoryPage,
  clearReaderDirectoryPages,
  directoryPagePrefix,
} = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryPageCache.ts');
hooks.deregister();

interface CoreRowSeed {
  nodeId: string;
  title: string;
  chapterIndex: number;
}

function makeRawCoreRows(prefix: string, offset: number, count: number, depth: number = 0): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 0; i < count; i += 1) {
    const idx = offset + i;
    rows.push({
      nodeId: `${prefix}:${idx}`,
      depth,
      title: `${prefix} Chapter ${idx}`,
      kind: 'target',
      chapterIndex: idx,
      hasChildren: false,
      expanded: true,
    });
  }
  return rows;
}

function makeCoreRuntime(options: {
  v2?: boolean;
  revision?: string;
  catalogRevision?: string;
  visibleTotal?: number;
  rowPrefixFor?: (bookId: string, query: string, descending: boolean, collapsed: string[]) => string;
}) {
  let nextId = 0;
  const v2 = options.v2 === true;
  const revision = options.revision ?? 'rev-1';
  const catalogRevision = options.catalogRevision ?? 'cat-1';
  const visibleTotal = options.visibleTotal ?? 300;
  const activeViews = new Map<string, { bookId: string; prefix: string; query: string }>();

  return {
    resetRuntimeViews() {
      nextId = 0;
      activeViews.clear();
    },
    supportsCoreCapability(cap: string) {
      return v2 && cap === 'reading.directory.view.v2';
    },
    async request(method: string, params?: Record<string, unknown>) {
      if (method === 'reading.directory.view.open.v1' || method === 'reading.directory.view.open.v2') {
        const sourceId = String(params?.['sourceId'] ?? 'local');
        const bookId = String(params?.['bookId'] ?? '');
        const query = String(params?.['query'] ?? '');
        const descending = params?.['descending'] === true;
        const collapsed = Array.isArray(params?.['collapsedNodeIds']) ? params['collapsedNodeIds'].map(String) : [];
        const limit = Math.min(DIRECTORY_PAGE_SIZE, Number(params?.['limit'] ?? DIRECTORY_PAGE_SIZE));
        const viewId = v2
          ? `v2:${revision}:${nextId++}`
          : `${revision}:${nextId++}`;
        const prefix = options.rowPrefixFor
          ? options.rowPrefixFor(bookId, query, descending, collapsed)
          : `${bookId}:${query || 'all'}:${descending ? 'desc' : 'asc'}:${collapsed.join(',')}`;
        activeViews.set(viewId, { bookId, prefix, query });
        const count = Math.min(limit, visibleTotal);
        const nodes = makeRawCoreRows(prefix, 0, count, v2 ? 1 : 0);
        const payload: Record<string, unknown> = {
          status: 'ready',
          viewId,
          navigationRevision: revision,
          visibleTotal,
          nodes,
          nextOffset: count < visibleTotal ? count : undefined,
        };
        if (v2) {
          payload['sourceId'] = sourceId;
          payload['bookId'] = bookId;
          payload['catalogRevision'] = catalogRevision;
          payload['structureRevision'] = revision;
        }
        return { data: payload };
      }
      if (method === 'reading.directory.view.page.v1' || method === 'reading.directory.view.page.v2') {
        const viewId = String(params?.['viewId'] ?? '');
        const offset = Number(params?.['offset'] ?? 0);
        const limit = Math.min(DIRECTORY_PAGE_SIZE, Number(params?.['limit'] ?? DIRECTORY_PAGE_SIZE));
        const view = activeViews.get(viewId);
        if (!view) throw new Error('directory view is stale');
        const remaining = Math.max(0, visibleTotal - offset);
        const count = Math.min(limit, remaining);
        const nodes = makeRawCoreRows(view.prefix, offset, count, v2 ? 1 : 0);
        const payload: Record<string, unknown> = {
          viewId,
          visibleTotal,
          nodes,
          nextOffset: offset + count < visibleTotal ? offset + count : undefined,
        };
        if (v2) {
          payload['sourceId'] = String(params?.['sourceId'] ?? 'local');
          payload['bookId'] = view.bookId;
          payload['catalogRevision'] = catalogRevision;
          payload['structureRevision'] = revision;
        }
        return { data: payload };
      }
      throw new Error(`Unexpected RPC ${method}`);
    },
  };
}

test('Same-runtime Core views use legal 256-node initial page and isolate prefix across filter/sort/fold, book switch, and v2 identity revisions', async () => {
  clearReaderDirectoryBookStates();
  assert.equal(DIRECTORY_PAGE_SIZE, 256);

  const runtimeV1 = makeCoreRuntime({ v2: false, revision: 'rev-1', visibleTotal: 300 });
  const gatewayV1 = new ReaderDirectoryNavigationGateway(runtimeV1 as never);

  const viewA = await openReaderDirectoryNavigation(gatewayV1, { bookId: 'book-alpha', sourceId: 'local' }, () => true);
  assert.ok(viewA && viewA.status === 'ready');
  assert.equal(viewA.viewId, 'rev-1:0');
  assert.equal(viewA.nodes.length, 256);
  assert.equal(viewA.nextOffset, 256);

  // Cache page 0 (256 nodes) and page 1 (44 nodes at offset 256) matching Core page_slice.
  const page0Cleared = cacheReaderDirectoryNavigationPage(viewA, 0, {
    viewId: viewA.viewId,
    visibleTotal: viewA.visibleTotal,
    nodes: viewA.nodes,
    nextOffset: viewA.nextOffset,
  });
  assert.deepEqual(page0Cleared.nodes, []);

  const page1 = await gatewayV1.page('book-alpha', viewA.viewId, 256, () => true);
  assert.equal(page1.nodes.length, 44);
  assert.equal(page1.nextOffset, undefined);
  cacheReaderDirectoryNavigationPage(viewA, 256, page1);

  assert.equal(cachedDirectoryPage(viewA, 0)?.nodes.length, 256);
  assert.equal(cachedDirectoryPage(viewA, 256)?.nodes.length, 44);
  assert.equal(cachedDirectoryPage(viewA, 256)?.nodes[0]?.nodeId, 'book-alpha:all:asc::256');
  assert.equal(cachedDirectoryPage(viewA, 256)?.nextOffset, undefined);

  // Same-runtime filter/sort/fold & book switch produce monotonic Core viewIds AND distinct cache prefixes.
  const viewAFiltered = await openReaderDirectoryNavigation(
    gatewayV1,
    { bookId: 'book-alpha', sourceId: 'local', query: 'Boss' },
    () => true,
  );
  const viewADesc = await openReaderDirectoryNavigation(
    gatewayV1,
    { bookId: 'book-alpha', sourceId: 'local', descending: true },
    () => true,
  );
  const viewAFolded = await openReaderDirectoryNavigation(
    gatewayV1,
    { bookId: 'book-alpha', sourceId: 'local', collapsedNodeIds: ['vol-1'] },
    () => true,
  );
  const viewB = await openReaderDirectoryNavigation(
    gatewayV1,
    { bookId: 'book-beta', sourceId: 'local' },
    () => true,
  );

  assert.equal(viewAFiltered?.viewId, 'rev-1:1');
  assert.equal(viewADesc?.viewId, 'rev-1:2');
  assert.equal(viewAFolded?.viewId, 'rev-1:3');
  assert.equal(viewB?.viewId, 'rev-1:4');
  assert.equal(cachedDirectoryPage(viewAFiltered!, 256), undefined);
  assert.equal(cachedDirectoryPage(viewADesc!, 256), undefined);
  assert.equal(cachedDirectoryPage(viewAFolded!, 256), undefined);
  assert.equal(cachedDirectoryPage(viewB!, 256), undefined);

  // open.v2 identity revision isolation: changing catalogRevision or structureRevision isolates cache even with matching viewId.
  const runtimeV2 = makeCoreRuntime({ v2: true, revision: 'struct-1', catalogRevision: 'cat-1', visibleTotal: 300 });
  const gatewayV2 = new ReaderDirectoryNavigationGateway(runtimeV2 as never);
  const v2View1 = await openReaderDirectoryNavigation(gatewayV2, { bookId: 'book-v2', sourceId: 'src-1' }, () => true);
  assert.ok(v2View1 && v2View1.identity !== undefined);
  assert.equal(v2View1.viewId, 'v2:struct-1:0');
  const v2Page1 = await gatewayV2.page('book-v2', v2View1.viewId, 256, () => true);
  cacheReaderDirectoryNavigationPage(v2View1, 256, v2Page1);
  assert.equal(cachedDirectoryPage(v2View1, 256)?.nodes.length, 44);

  const v2ChangedCatalog = {
    ...v2View1,
    identity: { ...v2View1.identity, catalogRevision: 'cat-2' },
  };
  assert.notEqual(directoryPagePrefix(v2View1), directoryPagePrefix(v2ChangedCatalog));
  assert.equal(cachedDirectoryPage(v2ChangedCatalog, 256), undefined);
});

test('Cross-runtime rebuild resets Core next_id=0: proves counter-evidence when reset is bypassed and verifies clearReaderDirectoryBookStates() clears cache', async () => {
  clearReaderDirectoryBookStates();

  // Runtime 1 opens book-alpha -> viewId 'rev-1:0', caches 44-node page at offset 256.
  const runtime1 = makeCoreRuntime({
    v2: false,
    revision: 'rev-1',
    visibleTotal: 300,
    rowPrefixFor: () => 'runtime-1-alpha',
  });
  const gateway1 = new ReaderDirectoryNavigationGateway(runtime1 as never);
  const view1 = await openReaderDirectoryNavigation(gateway1, { bookId: 'book-alpha', sourceId: 'local' }, () => true);
  assert.ok(view1);
  assert.equal(view1.viewId, 'rev-1:0');
  const r1Page1 = await gateway1.page('book-alpha', view1.viewId, 256, () => true);
  cacheReaderDirectoryNavigationPage(view1, 256, r1Page1);
  assert.equal(cachedDirectoryPage(view1, 256)?.nodes[0]?.nodeId, 'runtime-1-alpha:256');

  // Simulate Core runtime rebuild (new RemoteState -> next_id resets to 0 on same nav.revision 'rev-1') WITHOUT calling clearReaderDirectoryBookStates().
  const runtime2 = makeCoreRuntime({
    v2: false,
    revision: 'rev-1',
    visibleTotal: 300,
    rowPrefixFor: () => 'runtime-2-alpha',
  });
  const gateway2 = new ReaderDirectoryNavigationGateway(runtime2 as never);

  // Different filter or different book on rebuilt runtime still collides on viewId 'rev-1:0',
  // yet directoryPagePrefix (scopeKey + querySignature) prevents stale cache hit even before reset.
  const r2DifferentFilter = await openReaderDirectoryNavigation(
    gateway2,
    { bookId: 'book-alpha', sourceId: 'local', query: 'Boss' },
    () => true,
  );
  assert.equal(r2DifferentFilter?.viewId, 'rev-1:0');
  assert.equal(
    cachedDirectoryPage(r2DifferentFilter!, 256),
    undefined,
    'querySignature prevents same-viewId collision across runtime rebuild when filter differs',
  );

  runtime2.resetRuntimeViews();
  const r2DifferentBook = await openReaderDirectoryNavigation(
    gateway2,
    { bookId: 'book-beta', sourceId: 'local' },
    () => true,
  );
  assert.equal(r2DifferentBook?.viewId, 'rev-1:0');
  assert.equal(
    cachedDirectoryPage(r2DifferentBook!, 256),
    undefined,
    'scopeKey prevents same-viewId collision across runtime rebuild when book differs',
  );

  // Counter-evidence: if runtime rebuild opens the exact same book & query (viewId 'rev-1:0') WITHOUT calling clearReaderDirectoryBookStates(),
  // cachedDirectoryPage WOULD still return runtime-1's stale page!
  runtime2.resetRuntimeViews();
  const r2SameBookSameQuery = await openReaderDirectoryNavigation(
    gateway2,
    { bookId: 'book-alpha', sourceId: 'local' },
    () => true,
  );
  assert.equal(r2SameBookSameQuery?.viewId, 'rev-1:0');
  assert.equal(
    cachedDirectoryPage(r2SameBookSameQuery!, 256)?.nodes[0]?.nodeId,
    'runtime-1-alpha:256',
    'without clearReaderDirectoryBookStates(), rebuilt runtime with next_id=0 hits stale page under identical prefix',
  );

  // Real production boundary: ReaderRuntimeOwner calls clearReaderDirectoryBookStates(), which fires clearReaderDirectoryPages().
  clearReaderDirectoryBookStates();
  assert.equal(
    cachedDirectoryPage(r2SameBookSameQuery!, 256),
    undefined,
    'clearReaderDirectoryBookStates() must evict stale pages across runtime rebuild',
  );

  // Fresh page fetch from Runtime 2 populates clean Runtime 2 rows.
  const r2Page1 = await gateway2.page('book-alpha', r2SameBookSameQuery!.viewId, 256, () => true);
  cacheReaderDirectoryNavigationPage(r2SameBookSameQuery!, 256, r2Page1);
  assert.equal(cachedDirectoryPage(r2SameBookSameQuery!, 256)?.nodes[0]?.nodeId, 'runtime-2-alpha:256');
});

test('ReaderDirectoryPageCache enforces 12-page global LRU budget and ReaderDirectoryPageWindow clears only its bound prefix', async () => {
  clearReaderDirectoryPages();
  const runtime = makeCoreRuntime({ v2: false, revision: 'rev-lru', visibleTotal: 300 });
  const gateway = new ReaderDirectoryNavigationGateway(runtime as never);
  const viewA = await openReaderDirectoryNavigation(gateway, { bookId: 'book-lru-a', sourceId: 'local' }, () => true);
  const viewB = await openReaderDirectoryNavigation(gateway, { bookId: 'book-lru-b', sourceId: 'local' }, () => true);
  assert.ok(viewA && viewB);

  const windowA = new ReaderDirectoryPageWindow();
  const windowB = new ReaderDirectoryPageWindow();
  windowA.bind(viewA);
  windowB.bind(viewB);

  // Populate 12 pages in windowA (offsets 0, 256, ..., 2816).
  for (let pageIndex = 0; pageIndex < 12; pageIndex += 1) {
    const offset = pageIndex * DIRECTORY_PAGE_SIZE;
    windowA.put(offset, makeRawCoreRows(`a-${pageIndex}`, offset, 4) as never);
  }
  assert.equal(windowA.keys().length, 12);

  // Touch offset 0 so offset 256 becomes least-recently-used.
  assert.ok(windowA.get(0) !== undefined);

  // Insert 13th page into windowB -> evicts offset 256 from windowA.
  windowB.put(0, makeRawCoreRows('b-0', 0, 4) as never);
  assert.equal(windowA.get(256), undefined, 'LRU budget of 12 must evict least-recently-used page');
  assert.ok(windowA.get(0) !== undefined, 'recently accessed page must survive 13th insert');
  assert.ok(windowB.get(0) !== undefined);

  // Clearing windowA must not disturb windowB's cached page.
  windowA.clear();
  assert.equal(windowA.keys().length, 0);
  assert.ok(windowB.get(0) !== undefined, 'windowA.clear() must only remove windowA prefix entries');
});
