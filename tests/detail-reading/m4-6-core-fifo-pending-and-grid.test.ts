import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  ReaderDirectoryNavigationGateway,
  type ReaderDirectoryNavigationNode,
} from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts';
import {
  mangaDirectoryNodeRows,
} from '../../entry/src/main/ets/ui/patterns/MangaDirectoryLayout.ts';
import { STRICT_ARKTS_UTIL_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

function makeNumericNodes(start: number, count: number): ReaderDirectoryNavigationNode[] {
  return Array.from({ length: count }, (_, i) => ({
    nodeId: `ch-${start + i}`,
    title: `第${start + i + 1}话`,
    chapterIndex: start + i,
    depth: 0,
    kind: 'target',
    hasChildren: false,
    expanded: false,
  }));
}

test('M4-6 (A2-D3): opening 5 projections keeps FIFO=4 cap and transparently reopens evicted view once with identity check', async () => {
  const openQueries: string[] = [];
  const pageCalls: string[] = [];
  let seq = 0;
  const activeViews = new Map<string, { query: string; rev: string }>();

  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.directory.view.v2',
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'reading.directory.view.open.v2') {
        const query = String(params['query'] ?? '');
        openQueries.push(query);
        const viewId = `view-${++seq}`;
        activeViews.set(viewId, { query, rev: 'rev-1' });
        if (activeViews.size > 4) {
          activeViews.delete(activeViews.keys().next().value as string);
        }
        return {
          data: {
            status: 'ready',
            viewId,
            sourceId: 'src',
            bookId: 'book',
            catalogRevision: 'cat-1',
            structureRevision: 'rev-1',
            navigationRevision: 'rev-1',
            visibleTotal: 300,
            nextOffset: 2,
            nodes: makeNumericNodes(0, 2),
          },
        };
      }
      if (method === 'reading.directory.view.page.v2') {
        const viewId = String(params['viewId']);
        pageCalls.push(viewId);
        if (!activeViews.has(viewId)) {
          throw new Error('directory view was evicted');
        }
        return {
          data: {
            viewId,
            sourceId: 'src',
            bookId: 'book',
            catalogRevision: 'cat-1',
            structureRevision: 'rev-1',
            visibleTotal: 300,
            nodes: makeNumericNodes(256, 2),
          },
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  };

  const gateway = new ReaderDirectoryNavigationGateway(runtime as never);
  // Open 5 distinct projections -> view-1 is evicted from Core FIFO=4!
  for (let i = 1; i <= 5; i += 1) {
    await gateway.open({ sourceId: 'src', bookId: 'book', query: `q${i}`, limit: 256 });
  }
  assert.equal(openQueries.length, 5);
  assert.equal(activeViews.has('view-1'), false, 'view-1 must be evicted under FIFO=4');

  // Requesting a page from evicted view-1 transparently reopens q1 once and fetches page 256!
  const page = await gateway.page('book', 'view-1', 256);
  assert.equal(page.viewId, 'view-6', 'reopened view must carry the newly admitted viewId');
  assert.equal(openQueries.filter((q) => q === 'q1').length, 2, 'must reopen q1 exactly once (no livelock)');
  assert.deepEqual(pageCalls, ['view-6'], 'Host FIFO=4 detection transparently reopens q1 and fetches only view-6 (zero wasted RPC)');
});

test('M4-6 (A2-D3): evicted reopen rejects drifted structureRevision instead of mis-locating', async () => {
  let openCount = 0;
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.directory.view.v2',
    request: async (method: string) => {
      if (method === 'reading.directory.view.open.v2') {
        openCount += 1;
        const rev = openCount === 1 ? 'rev-1' : 'rev-2';
        return {
          data: {
            status: 'ready',
            viewId: `view-${openCount}`,
            sourceId: 'src',
            bookId: 'book',
            catalogRevision: 'cat-1',
            structureRevision: rev,
            navigationRevision: rev,
            visibleTotal: 300,
            nodes: makeNumericNodes(0, 1),
          },
        };
      }
      throw new Error('directory view was evicted');
    },
  };
  const gateway = new ReaderDirectoryNavigationGateway(runtime as never);
  await gateway.open({ sourceId: 'src', bookId: 'book', query: 'q', limit: 256 });
  await assert.rejects(() => gateway.page('book', 'view-1', 256), /directory structure changed/);
  assert.equal(openCount, 2, 'must NOT loop on revision drift');
});

test('M4-6 (A2-D3): 4-column manga grid keeps absolute slot phase after preceding 256-slot page eviction', () => {
  const nodesAt256 = makeNumericNodes(256, 8);
  const rowsEvicted = mangaDirectoryNodeRows(nodesAt256, false, 256, 1, 360, 0, '');
  assert.ok(rowsEvicted.length >= 2);
  // Start offset 256 is divisible by 4, so phase starts at 0 with 4 columns.
  assert.equal(rowsEvicted[0].columns, 4);
  assert.equal(rowsEvicted[0].nodes.length, 4);

  // Offset 258 (2 slots past 256 boundary) has phase 2 -> first bounded fragment has 2 items to align with col 0 at 260!
  const nodesAt258 = makeNumericNodes(258, 6);
  const rowsPhase = mangaDirectoryNodeRows(nodesAt258, false, 258, 1, 360, 0, '');
  assert.equal(rowsPhase[0].columns, 4);
  assert.equal(rowsPhase[0].nodes.length, 2, 'leading fragment at offset 258 must emit 2 items to preserve 4-col phase');
  assert.equal(rowsPhase[1].nodes.length, 4, 'next row at offset 260 must be a full 4-column row');
});

test('M4-6 (A2-D3): DataSource admit() registers pending before refetching evicted page (no duplicate dispatch)', async () => {
  const dsHooks = registerStrictHarmonyHooks({
    specifiers: {
      '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
      '../../../ui/foundation/ReaderPressFeedback': 'export class ReaderPressFeedback {}',
      '../../../ui/foundation/ReaderPressMotion': 'export const readerPressOpacity = () => 1; export const readerPressScale = () => 1; export const readerAnimatePress = () => {}; export class ReaderDelayedRowPress {}',
      '../../../ui/feedback/ReaderPageState': 'export function ReaderPageState() {}',
      '../../../ui/foundation/ReaderAppColors': 'export const readerAppColor = () => "";',
      '../../../ui/foundation/ReaderFontFamilies': 'export const READER_FONT_NOTO_SANS_SC_UI_REGULAR = "";',
      '../../../ui/foundation/ReaderKeyedListDiffArkUI': 'export class ReaderBaseDataSource { notifyReload() {} notifyDataReload() {} notifyDiff() {} notifyDataChange() {} notifyDataAdd() {} notifyDataDelete() {} }',
    },
    load(url) {
      const parsed = new URL(url);
      if (!parsed.pathname.endsWith('/ReaderDirectoryNavigationDataSource.ets')) return undefined;
      const raw = readFileSync(fileURLToPath(parsed), 'utf8');
      const cutStart = raw.indexOf('@Component');
      const cutEnd = raw.indexOf('export interface MangaGridProjectionState');
      const source = cutStart > 0 && cutEnd > cutStart ? raw.slice(0, cutStart) + raw.slice(cutEnd) : raw;
      return {
        format: 'module',
        source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    },
  });
  try {
    const mod = await import('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationDataSource.ets?grid=1');
    const loads: number[] = [];
    const ds = new mod.ReaderDirectoryNavigationDataSource((offset: number) => {
      loads.push(offset);
    });
    const view = {
      status: 'ready' as const,
      viewId: 'v1',
      runtimeScope: 1,
      navigationRevision: 'rev-1',
      visibleTotal: 512,
      nodes: [],
    };
    ds.replace(view);
    // Simulate two concurrent evicted admits for offset 256 (empty nodes, not in cache):
    // First admit releases pending and retries once; second admit sees bounded retry already consumed and marks failed.
    const emptyPage = { viewId: 'v1', visibleTotal: 512, nodes: [] };
    ds.admit(256, emptyPage);
    ds.admit(256, emptyPage);
    assert.deepEqual(loads, [256], 'empty uncached admit() must clear pending, retry once, and fail on repeated empty');

    // Rebinding to a transparently reopened viewId lets admit() accept nodes from the new viewId.
    const rebound = ds.rebindViewId('v1', 'v2');
    assert.equal(rebound, true);
    ds.admit(0, { viewId: 'v2', visibleTotal: 512, nodes: makeNumericNodes(0, 2) });
    assert.equal(ds.loadedNode(0)?.nodeId, 'ch-0', 'admit() must accept nodes from rebound reopened viewId');
  } finally {
    dsHooks.deregister();
  }
});

test('M4-6: gateway.page() coalesces concurrent evicted reopens and rejects asymmetric identity', async () => {
  let openCount = 0;
  let seq = 0;
  const activeViews = new Set<string>();
  const runtime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.directory.view.v2',
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'reading.directory.view.open.v2') {
        openCount += 1;
        await new Promise((r) => setTimeout(r, 10));
        const viewId = `v-${++seq}`;
        activeViews.add(viewId);
        if (activeViews.size > 4) activeViews.delete(activeViews.values().next().value as string);
        return {
          data: {
            status: 'ready',
            viewId,
            sourceId: 'src',
            bookId: 'book',
            catalogRevision: 'cat-1',
            structureRevision: 'rev-1',
            navigationRevision: 'rev-1',
            visibleTotal: 600,
            nextOffset: 2,
            nodes: makeNumericNodes(0, 2),
          },
        };
      }
      if (method === 'reading.directory.view.page.v2') {
        const viewId = String(params['viewId']);
        if (!activeViews.has(viewId)) throw new Error('directory view was evicted');
        const offset = Number(params['offset']);
        return {
          data: {
            viewId,
            sourceId: 'src',
            bookId: 'book',
            catalogRevision: 'cat-1',
            structureRevision: 'rev-1',
            visibleTotal: 600,
            nodes: makeNumericNodes(offset, 2),
          },
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const gateway = new ReaderDirectoryNavigationGateway(runtime as never);
  await gateway.open({ sourceId: 'src', bookId: 'book', query: 'q1', limit: 256 });
  for (let i = 2; i <= 5; i += 1) {
    await gateway.open({ sourceId: 'src', bookId: 'book', query: `q${i}`, limit: 256 });
  }
  assert.equal(openCount, 5);
  const [p1, p2] = await Promise.all([
    gateway.page('book', 'v-1', 256),
    gateway.page('book', 'v-1', 512),
  ]);
  assert.equal(openCount, 6, 'concurrent page() misses for the same evicted viewId must coalesce into 1 reopen');
  assert.equal(p1.viewId, 'v-6');
  assert.equal(p2.viewId, 'v-6');
});

test('M4-6: volume header at index 0 + 300 numeric chapters keeps item 256 at column 3 after evicting page 0', () => {
  const volumeHeader: ReaderDirectoryNavigationNode = {
    nodeId: 'vol-0',
    title: '第一卷',
    depth: 0,
    kind: 'group',
    hasChildren: true,
    expanded: true,
  };
  const chapters = makeNumericNodes(0, 300).map((node) => ({
    ...node,
    parentId: 'vol-0',
    depth: 1,
  }));
  const allNodes: ReaderDirectoryNavigationNode[] = [volumeHeader, ...chapters];
  const page0 = allNodes.slice(0, 256);
  const page1 = allNodes.slice(256, 301);
  const knownGroupStarts = new Map<string, number>();

  // Step 1: Observe page 0 (index 0 is volume header, index 1..255 are numeric chapters).
  mangaDirectoryNodeRows(page0, false, 0, 1, 360, 0, '', knownGroupStarts);
  // Step 2: Evict page 0 and lay out only page 1 (offset = 256).
  const page1Rows = mangaDirectoryNodeRows(page1, false, 256, 1, 360, 0, '', knownGroupStarts);
  // Item 256 is the 256th chapter (0-based ordinal 255 in its group -> column 3 of a 4-column grid).
  // So its leading row fragment must contain exactly 1 item (column 3), and the next row starts at 257 with 4 items.
  assert.equal(page1Rows[0].startIndex, 256);
  assert.equal(page1Rows[0].nodes.length, 1, 'item 256 must stay in column 3 (1 trailing cell) after page 0 eviction');
  assert.equal(page1Rows[1].startIndex, 257);
  assert.equal(page1Rows[1].nodes.length, 4, 'next row at index 257 must be a full 4-column row');
});

test('M4-6: updateMangaGridProjection preserves knownGroupStarts when viewId changes via transparent rebindViewId', async () => {
  const dsHooks = registerStrictHarmonyHooks({
    specifiers: {
      '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
      '../../../ui/foundation/ReaderPressFeedback': 'export class ReaderPressFeedback {}',
      '../../../ui/foundation/ReaderPressMotion': 'export const readerPressOpacity = () => 1; export const readerPressScale = () => 1; export const readerAnimatePress = () => {}; export class ReaderDelayedRowPress {}',
      '../../../ui/feedback/ReaderPageState': 'export function ReaderPageState() {}',
      '../../../ui/foundation/ReaderAppColors': 'export const readerAppColor = () => "";',
      '../../../ui/foundation/ReaderFontFamilies': 'export const READER_FONT_NOTO_SANS_SC_UI_REGULAR = "";',
      '../../../ui/foundation/ReaderKeyedListDiffArkUI': 'export class ReaderBaseDataSource { notifyReload() {} notifyDataReload() {} notifyDiff() {} notifyDataChange() {} notifyDataAdd() {} notifyDataDelete() {} }',
    },
    load(url) {
      const parsed = new URL(url);
      if (!parsed.pathname.endsWith('/ReaderDirectoryNavigationDataSource.ets')) return undefined;
      const raw = readFileSync(fileURLToPath(parsed), 'utf8');
      const cutStart = raw.indexOf('@Component');
      const cutEnd = raw.indexOf('export interface MangaGridProjectionState');
      const source = cutStart > 0 && cutEnd > cutStart ? raw.slice(0, cutStart) + raw.slice(cutEnd) : raw;
      return {
        format: 'module',
        source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    },
  });
  try {
    const mod = await import('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationDataSource.ets?grid=1');
    const state = mod.createMangaGridProjectionState();
    const volumeHeader: ReaderDirectoryNavigationNode = {
      nodeId: 'vol-0',
      title: '第一卷',
      depth: 0,
      kind: 'group',
      hasChildren: true,
      expanded: true,
    };
    const chapters = makeNumericNodes(0, 300).map((node) => ({
      ...node,
      parentId: 'vol-0',
      depth: 1,
    }));
    const allNodes: ReaderDirectoryNavigationNode[] = [volumeHeader, ...chapters];
    mod.updateMangaGridProjection(
      state,
      [{ offset: 0, nodes: allNodes.slice(0, 256) }],
      'view-old',
      301,
      7,
      0,
      0,
      360,
      1,
      false,
      false,
      false,
      () => 0,
    );
    assert.ok(state.knownGroupStarts.size > 0, 'initial projection must record group start offsets');
    const snapshot = new Map(state.knownGroupStarts);

    // Transparent reopen: viewId changes, generation (7) and visibleTotal (301) stay identical.
    mod.updateMangaGridProjection(
      state,
      [{ offset: 256, nodes: allNodes.slice(256, 301) }],
      'view-reopened',
      301,
      7,
      0,
      0,
      360,
      1,
      false,
      false,
      false,
      () => 0,
    );
    assert.equal(state.knownGroupViewId, 'view-reopened');
    assert.deepEqual([...state.knownGroupStarts.entries()], [...snapshot.entries()]);
    // Item 256 stays aligned to column 3 (1 trailing cell in its row fragment).
    assert.equal(state.layoutByNode.get('ch-255')?.rowLength, 1);

    // Real generation change still clears knownGroupStarts.
    mod.updateMangaGridProjection(
      state,
      [{ offset: 256, nodes: allNodes.slice(256, 301) }],
      'view-next-gen',
      301,
      8,
      0,
      0,
      360,
      1,
      false,
      false,
      false,
      () => 0,
    );
    assert.equal(state.knownGroupGeneration, 8);
    assert.equal(state.layoutByNode.get('ch-255')?.rowLength, 4);
  } finally {
    dsHooks.deregister();
  }
});
