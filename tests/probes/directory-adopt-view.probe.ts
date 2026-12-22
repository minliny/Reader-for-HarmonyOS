// Node pre-check only; native ArkUI rendering, List scrolling, and touch remain UNVERIFIED.
// Source slice anchors in entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets:
//   '  private adoptView(' .. '  private relayout('
//   '  private positionInitialCurrent(' .. '  private loadPage('
//   '  private loadPage(' .. '  private admitMangaPages('
//   '  private pageMayPublish(' .. '  private currentViewportPages('
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type {
  ReaderDirectoryNavigationNode,
  ReaderDirectoryNavigationReady,
} from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts';
import { READING_COMMON_SPECIFIERS, READING_COMMON_SUFFIXES, STRICT_ARKTS_UTIL_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const realHooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:' || !parsed.pathname.endsWith('/ReaderDirectoryNavigationSurface.ets')) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    // Extract real adoptView(), positionInitialCurrent(), loadPage(), and pageMayPublish() from
    // ReaderDirectoryNavigationSurface.ets without ArkUI simulation, bound to real sameDirectoryView().
    const adoptStart = raw.indexOf('  private adoptView(');
    const adoptEnd = raw.indexOf('  private relayout(', adoptStart);
    const posStart = raw.indexOf('  private positionInitialCurrent(');
    const posEnd = raw.indexOf('  private loadPage(', posStart);
    const loadStart = raw.indexOf('  private loadPage(');
    const loadEnd = raw.indexOf('  private admitMangaPages(', loadStart);
    const mayStart = raw.indexOf('  private pageMayPublish(');
    const mayEnd = raw.indexOf('  private currentViewportPages(', mayStart);
    assert.ok(adoptStart > 0 && adoptEnd > adoptStart, 'adoptView() must exist');
    assert.ok(posStart > 0 && posEnd > posStart, 'positionInitialCurrent() must exist');
    assert.ok(loadStart > 0 && loadEnd > loadStart, 'loadPage() must exist');
    assert.ok(mayStart > 0 && mayEnd > mayStart, 'pageMayPublish() must exist');
    const moduleSource = `
      import {
        DIRECTORY_PAGE_SIZE,
        sameDirectoryView,
        cacheReaderDirectoryNavigationPage,
        cachedDirectoryPage,
      } from '../application/ReaderDirectoryPageCache';
      import { isReaderDirectoryViewStale } from '../application/ReaderDirectoryNavigation';
      const Edge = { Top: 0 };
      const ScrollAlign = { START: 0, CENTER: 1 };
      const LengthMetrics = { vp: (v) => v };
      export class DirectorySurfaceHarness {
        ${raw.slice(adoptStart, adoptEnd)}
        ${raw.slice(posStart, posEnd)}
        ${raw.slice(loadStart, loadEnd)}
        ${raw.slice(mayStart, mayEnd)}
        invokeAdoptView(view) { return this.adoptView(view); }
        invokePositionInitialCurrent() { return this.positionInitialCurrent(); }
        invokeLoadPage(offset) { return this.loadPage(offset); }
      }
    `;
    return {
      format: 'module',
      source: stripTypeScriptTypes(moduleSource, { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});
const {
  ReaderDirectoryNavigationGateway,
  clearReaderDirectoryBookStatesForRuntime,
  readerDirectoryScopeKey,
  readerDirectoryQuerySignature,
} = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');
const {
  DIRECTORY_PAGE_SIZE,
  cacheReaderDirectoryNavigationPage,
  cachedDirectoryPage,
  sameDirectoryView,
} = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryPageCache.ts');
const { DirectorySurfaceHarness } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets'
);
realHooks.deregister();

function makeView(overrides: Partial<ReaderDirectoryNavigationReady> = {}): ReaderDirectoryNavigationReady {
  return {
    status: 'ready',
    viewId: 'rev-1:1',
    runtimeScope: 1,
    navigationRevision: 'rev-1',
    scopeKey: readerDirectoryScopeKey('local', 'book-1'),
    querySignature: readerDirectoryQuerySignature(),
    nodes: [],
    visibleTotal: 300,
    anchorVisibleIndex: 3,
    currentVisibleIndex: 3,
    locateCurrent: false,
    ...overrides,
  };
}

function makeRows(prefix: string, offset: number, count: number): ReaderDirectoryNavigationNode[] {
  return Array.from({ length: count }, (_, i) => ({
    nodeId: `${prefix}:${offset + i}`,
    title: `${prefix} ${offset + i}`,
    chapterIndex: offset + i,
    depth: 0,
    kind: 'target',
    hasChildren: false,
    expanded: false,
  }));
}

function makeHarness(initialView: ReaderDirectoryNavigationReady | undefined) {
  const calls: string[] = [];
  const plannedAnchors: Array<number | undefined> = [];
  const plannedCurrents: Array<number | undefined> = [];
  const harness = Object.assign(new DirectorySurfaceHarness(), {
    view: initialView,
    treeScope: '',
    treeGeneration: 1,
    positionGeneration: 1,
    pendingPages: [],
    positionPlan: undefined,
    initialPositionPending: false,
    rowPresentationRevision: 0,
    dataSource: {
      replace: (v: ReaderDirectoryNavigationReady) => { calls.push(`replace:${v.viewId}`); },
    },
    clearChapterPress: () => { calls.push('clearChapterPress'); },
    captureViewportAnchor: () => { calls.push('captureViewportAnchor'); },
    scope: () => readerDirectoryScopeKey('local', 'book-1'),
    retireSelection: () => { calls.push('retireSelection'); },
    planPosition: () => {
      calls.push('planPosition');
      plannedAnchors.push(harness.view?.anchorVisibleIndex);
      plannedCurrents.push(harness.view?.currentVisibleIndex);
      return { viewId: harness.view?.viewId, index: harness.view?.locateCurrent ? harness.view?.currentVisibleIndex : harness.view?.anchorVisibleIndex };
    },
    onChapterEntriesChanged: () => { calls.push('onChapterEntriesChanged'); },
    schedulePosition: () => { calls.push('schedulePosition'); },
  });
  return { harness, calls, plannedAnchors, plannedCurrents };
}

test('[GREEN-CONTROL] sameDirectoryView returns true for identical view identity and false on filter/sort/fold change', () => {
  const base = makeView();
  const updatedAnchor = makeView({ anchorVisibleIndex: 275 });
  assert.equal(sameDirectoryView(base, base), true);
  assert.equal(sameDirectoryView(base, updatedAnchor), true, 'page cache prefix legitimately ignores anchor changes');
  assert.equal(sameDirectoryView(base, makeView({ querySignature: readerDirectoryQuerySignature('Boss') })), false);
  assert.equal(sameDirectoryView(base, makeView({ querySignature: readerDirectoryQuerySignature('', true) })), false);
  assert.equal(sameDirectoryView(base, makeView({ querySignature: readerDirectoryQuerySignature('', false, ['vol-1']) })), false);
  assert.equal(sameDirectoryView(base, makeView({ viewId: 'rev-1:2' })), false);
});

test('[GREEN-CONTROL] unchanged view calls adoptView without redundant replace or re-plan', () => {
  const base = makeView();
  const { harness, calls } = makeHarness(base);
  harness.invokeAdoptView(base);
  assert.equal(calls.includes('replace:rev-1:1'), false);
  assert.equal(calls.includes('planPosition'), false);
  assert.equal(calls.includes('schedulePosition'), false);
});

test('[GREEN-CONTROL] filter change with different querySignature triggers full adoptView replacement and position plan', () => {
  const base = makeView();
  const filtered = makeView({ querySignature: readerDirectoryQuerySignature('search'), viewId: 'rev-1:2', currentVisibleIndex: 10 });
  const { harness, calls, plannedCurrents } = makeHarness(base);
  harness.invokeAdoptView(filtered);
  assert.equal(calls.includes('replace:rev-1:2'), true);
  assert.equal(calls.includes('planPosition'), true);
  assert.equal(calls.includes('schedulePosition'), true);
  assert.deepEqual(plannedCurrents, [10]);
});

test('[RED-PROBE][NEW-A2-D7] adoptView with real sameDirectoryView must apply updated anchor 3 -> 275 on same viewId', () => {
  const base = makeView({ anchorVisibleIndex: 3 });
  const next = makeView({ anchorVisibleIndex: 275 });
  assert.equal(sameDirectoryView(base, next), true, 'precondition: real sameDirectoryView returns true');
  const { harness, calls, plannedAnchors } = makeHarness(base);
  harness.invokeAdoptView(next);
  assert.equal(
    calls.includes('planPosition') && calls.includes('schedulePosition'),
    true,
    `adoptView must re-plan and schedule positioning when anchor moves 3 -> 275 on same viewId (calls=${JSON.stringify(calls)})`,
  );
  assert.deepEqual(plannedAnchors, [275]);
});

test('[RED-PROBE][NEW-A2-D7] adoptView with real sameDirectoryView must apply locateCurrent on same viewId', () => {
  const base = makeView({ currentVisibleIndex: 3, locateCurrent: false });
  const locate = makeView({ currentVisibleIndex: 275, locateCurrent: true });
  assert.equal(sameDirectoryView(base, locate), true, 'precondition: real sameDirectoryView returns true');
  const { harness, calls, plannedCurrents } = makeHarness(base);
  harness.invokeAdoptView(locate);
  assert.equal(
    calls.includes('planPosition') && calls.includes('schedulePosition'),
    true,
    `adoptView must consume locateCurrent when sameDirectoryView is true (calls=${JSON.stringify(calls)})`,
  );
  assert.deepEqual(plannedCurrents, [275]);
});

const probeRuntime = {
  request: async () => ({
    data: {
      status: 'ready',
      viewId: 'rev-1:1',
      navigationRevision: 'rev-1',
      visibleTotal: 300,
      nodes: [],
    },
  }),
} as never;

async function ensureProbeRuntimeRegistered(): Promise<void> {
  await new ReaderDirectoryNavigationGateway(probeRuntime).open({ bookId: 'book-1' });
}

test('[GREEN-CONTROL] page cache isolates 5 projections and ignores late pages from superseded views', async () => {
  await ensureProbeRuntimeRegistered();
  clearReaderDirectoryBookStatesForRuntime(probeRuntime);
  const views = [
    makeView({ viewId: 'rev-1:1', querySignature: readerDirectoryQuerySignature('') }),
    makeView({ viewId: 'rev-1:2', querySignature: readerDirectoryQuerySignature('a') }),
    makeView({ viewId: 'rev-1:3', querySignature: readerDirectoryQuerySignature('b') }),
    makeView({ viewId: 'rev-1:4', querySignature: readerDirectoryQuerySignature('', true) }),
    makeView({ viewId: 'rev-1:5', querySignature: readerDirectoryQuerySignature('', false, ['vol-1']) }),
  ];
  for (let i = 0; i < views.length; i++) {
    cacheReaderDirectoryNavigationPage(views[i], 0, {
      viewId: views[i].viewId,
      visibleTotal: 300,
      nodes: makeRows(`p${i}`, 0, DIRECTORY_PAGE_SIZE),
      nextOffset: DIRECTORY_PAGE_SIZE,
    });
  }
  // Cache lookup for projection 0 stays isolated from projections 1..4 (late/other-view pages cannot cross-contaminate).
  for (let i = 0; i < views.length; i++) {
    assert.equal(cachedDirectoryPage(views[i], 0)?.nodes[0].nodeId, `p${i}:0`);
  }
  const staleCheck = cachedDirectoryPage(makeView({ viewId: 'rev-1:99' }), 0);
  assert.equal(staleCheck, undefined);
  clearReaderDirectoryBookStatesForRuntime(probeRuntime);
});

test('[GREEN-CONTROL] TEST-0B-2: real loadPage handles multi-page offsets (0 / 256 / nextOffset) through real page cache', async () => {
  clearReaderDirectoryBookStatesForRuntime(probeRuntime);
  const view = makeView({ viewId: 'rev-mp:1', visibleTotal: 300 });
  const admitted: Array<{ offset: number; count: number; nextOffset?: number }> = [];
  const requestedOffsets: number[] = [];
  const { harness } = makeHarness(view);
  Object.assign(harness, {
    mounted: true,
    bookId: 'book-1',
    mangaDisplay: false,
    mangaDragging: false,
    interactionEnabled: true,
    rulesPending: false,
    treeInteractive: () => true,
    gateway: {
      page: async (_bookId: string, viewId: string, offset: number) => {
        requestedOffsets.push(offset);
        const count = offset === 0 ? DIRECTORY_PAGE_SIZE : 44;
        const nextOffset = offset === 0 ? DIRECTORY_PAGE_SIZE : undefined;
        return { viewId, visibleTotal: 300, nodes: makeRows('mp', offset, count), nextOffset };
      },
    },
    dataSource: {
      replace: () => {},
      inViewport: () => true,
      admit: (offset: number, page: { nodes: ReaderDirectoryNavigationNode[]; nextOffset?: number }) => {
        admitted.push({ offset, count: page.nodes.length, nextOffset: page.nextOffset });
      },
      failed: () => assert.fail('valid multi-page load must not fail'),
    },
    onTreeInvalidated: () => assert.fail('valid multi-page load must not invalidate tree'),
  });

  harness.invokeLoadPage(0);
  harness.invokeLoadPage(DIRECTORY_PAGE_SIZE);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(requestedOffsets.sort((a, b) => a - b), [0, DIRECTORY_PAGE_SIZE]);
  assert.deepEqual(
    admitted.sort((a, b) => a.offset - b.offset),
    [
      { offset: 0, count: DIRECTORY_PAGE_SIZE, nextOffset: DIRECTORY_PAGE_SIZE },
      { offset: DIRECTORY_PAGE_SIZE, count: 44, nextOffset: undefined },
    ],
  );
  clearReaderDirectoryBookStatesForRuntime(probeRuntime);
});

test('[GREEN-CONTROL] TEST-0B-2: async late old page is rejected after adoptView advances treeGeneration', async () => {
  clearReaderDirectoryBookStatesForRuntime(probeRuntime);
  const oldView = makeView({ viewId: 'rev-old:1', visibleTotal: 300 });
  const newView = makeView({ viewId: 'rev-new:2', querySignature: readerDirectoryQuerySignature('next'), visibleTotal: 300 });
  const oldPageGate = Promise.withResolvers<{
    viewId: string; visibleTotal: number; nodes: ReaderDirectoryNavigationNode[]; nextOffset?: number;
  }>();
  const admitted: string[] = [];
  const failedOffsets: number[] = [];
  const { harness } = makeHarness(oldView);
  Object.assign(harness, {
    mounted: true,
    bookId: 'book-1',
    mangaDisplay: false,
    mangaDragging: false,
    treeInteractive: () => true,
    gateway: {
      page: async (_bookId: string, viewId: string) => {
        if (viewId === 'rev-old:1') return oldPageGate.promise;
        return { viewId, visibleTotal: 300, nodes: makeRows('new', 0, DIRECTORY_PAGE_SIZE), nextOffset: DIRECTORY_PAGE_SIZE };
      },
    },
    dataSource: {
      replace: () => {},
      inViewport: () => true,
      admit: (_offset: number, page: { viewId: string }) => { admitted.push(page.viewId); },
      failed: (offset: number) => { failedOffsets.push(offset); },
    },
    onTreeInvalidated: () => assert.fail('superseded late page must be ignored silently'),
  });

  harness.invokeLoadPage(DIRECTORY_PAGE_SIZE);
  await new Promise((r) => setTimeout(r, 10));
  // Switch view (bumps treeGeneration) before old page resolves.
  harness.invokeAdoptView(newView);
  oldPageGate.resolve({
    viewId: 'rev-old:1',
    visibleTotal: 300,
    nodes: makeRows('old', DIRECTORY_PAGE_SIZE, 44),
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(admitted, [], 'late page from superseded view must not be admitted');
  assert.deepEqual(failedOffsets, [], 'superseded generation must exit cleanly without marking new view failed');
  assert.equal(cachedDirectoryPage(newView, DIRECTORY_PAGE_SIZE), undefined, 'late old page must not pollute new view cache');
  clearReaderDirectoryBookStatesForRuntime(probeRuntime);
});

test('[GREEN-CONTROL] TEST-0B-2: premature positionInitialCurrent while layoutReady is false defers scroll and keeps pending plan', () => {
  const view = makeView({ viewId: 'rev-scroll:1', startAtCatalogTop: true });
  const scrollCalls: string[] = [];
  const { harness } = makeHarness(view);
  Object.assign(harness, {
    layoutReady: false,
    initialPositionPending: true,
    positionPlan: { viewId: 'rev-scroll:1', index: 0, rowFraction: 0, alignKind: 'start', startAtCatalogTop: true },
    mangaDisplay: false,
    scroller: {
      scrollEdge: () => { scrollCalls.push('scrollEdge'); },
      scrollToIndex: () => { scrollCalls.push('scrollToIndex'); },
    },
  });
  harness.invokePositionInitialCurrent();
  assert.deepEqual(scrollCalls, [], 'premature scroll before layoutReady must not invoke scroller');
  assert.equal(harness.initialPositionPending, true, 'pending initial position plan must be retained until layout is ready');

  // Once layout is ready, the exact retained plan scrolls once and clears pending.
  harness.layoutReady = true;
  harness.invokePositionInitialCurrent();
  assert.deepEqual(scrollCalls, ['scrollToIndex']);
  assert.equal(harness.initialPositionPending, false);
});
