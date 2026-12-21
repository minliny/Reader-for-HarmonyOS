import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { MangaChapterResult, MangaManifestPage, MangaPreparedEntry } from '../../entry/src/main/ets/common/MangaContracts.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB.replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },'),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const {
  resolveMangaBoundaryPageIndex,
  resolveMangaBoundaryPullDirection,
  resolveMangaBoundaryTurnDirection,
  resolveMangaContinuousActivePage,
  resolveMangaContinuousRelayoutRange,
} = await import('../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts');
const { MangaChapterPreparationCoordinator, MangaSessionController } = await import(
  '../../entry/src/main/ets/features/manga/application/MangaSession.ts'
);
hooks.deregister();

const surface = await readFile(
  new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url),
  'utf8',
);

function pageIdFor(chapterId: string, version: string, ordinal: number): string {
  const hash = createHash('sha256').update(`r2:${chapterId}:${version}:${ordinal}`).digest('hex');
  return `mp1:${hash}`;
}

function makeChapter(
  chapterId: string,
  chapterIndex: number,
  version: string,
  pageIdentities: string[],
  withResources: boolean,
): MangaChapterResult {
  const pages: MangaManifestPage[] = pageIdentities.map((seed, ordinal) => {
    const pageId = pageIdFor(chapterId, version, ordinal);
    return {
      pageId,
      ordinal,
      resourceRef: `manga:${pageId}`,
      identity: { kind: 'request', value: createHash('sha256').update(seed).digest('hex') },
    };
  });
  return {
    chapterIndex,
    chapterTitle: `Chapter ${chapterIndex}`,
    cached: true,
    manifest: {
      chapter: { sourceId: 'src', bookId: 'book', chapterId },
      sourceRuleVersion: 'rule-v1',
      manifestVersion: version,
      decodeRevision: 'identity-v1',
      pages,
    },
    resources: withResources
      ? pages.map((page) => ({ resourceRef: page.resourceRef, request: { url: `https://fixture.invalid/${chapterId}/${version}/${page.ordinal}.png` } }))
      : [],
  };
}

function sliceWindow(chapter: MangaChapterResult, start: number, limit: number) {
  const pages = chapter.manifest.pages.slice(start, start + limit);
  const refs = new Set(pages.map((p) => p.resourceRef));
  return {
    ...chapter,
    pageStart: start,
    totalPages: chapter.manifest.pages.length,
    manifest: { ...chapter.manifest, pages },
    resources: chapter.resources.filter((r) => refs.has(r.resourceRef)),
  };
}

function braceBlock(source: string, marker: string, fromIndex: number = 0): string {
  const start = source.indexOf(marker, fromIndex);
  assert.ok(start >= 0, `missing marker: ${marker}`);
  const open = source.indexOf('{', start);
  assert.ok(open >= 0, `missing opening brace for: ${marker}`);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed brace block for: ${marker}`);
}

function parenBlock(source: string, marker: string, fromIndex: number = 0): string {
  const start = source.indexOf(marker, fromIndex);
  assert.ok(start >= 0, `missing marker: ${marker}`);
  const open = source.indexOf('(', start);
  assert.ok(open >= 0, `missing opening paren for: ${marker}`);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed paren block for: ${marker}`);
}

test('X-P0-1 regression 1: fast-scroll geometry arrival preserves visible row range instead of snapping to old anchor.page', () => {
  // User fast-scrolled from painted page 0 (anchor.page=0) to unrendered page 5 (unknown row 5).
  // Page 5 geometry arrives with 3 strips -> rows 5, 6, 7 are now page 5.
  const prevRows = [0, 1, 2, 3, 4, 5, 6].map((page) => ({ page, region: 0 }));
  const nextRows = [
    { page: 0, region: 0 },
    { page: 1, region: 0 },
    { page: 2, region: 0 },
    { page: 3, region: 0 },
    { page: 4, region: 0 },
    { page: 5, region: 0 },
    { page: 5, region: 1 },
    { page: 5, region: 2 },
    { page: 6, region: 0 },
  ];
  assert.deepEqual(
    resolveMangaContinuousRelayoutRange({
      previousRows: prevRows,
      nextRows,
      firstVisibleRowIndex: 5,
      lastVisibleRowIndex: 5,
      fallbackPage: 0,
    }),
    { firstRow: 5, lastRow: 5 },
    'must keep page 5 visible instead of snapping to old anchor.page 0',
  );

  // Earlier page 2 expands to 2 strips while user is viewing page 5 -> row index shifts from 5 to 6.
  const nextRowsEarlierExpanded = [
    { page: 0, region: 0 },
    { page: 1, region: 0 },
    { page: 2, region: 0 },
    { page: 2, region: 1 },
    { page: 3, region: 0 },
    { page: 4, region: 0 },
    { page: 5, region: 0 },
    { page: 6, region: 0 },
  ];
  assert.deepEqual(
    resolveMangaContinuousRelayoutRange({
      previousRows: prevRows,
      nextRows: nextRowsEarlierExpanded,
      firstVisibleRowIndex: 5,
      lastVisibleRowIndex: 5,
      fallbackPage: 0,
    }),
    { firstRow: 6, lastRow: 6 },
    'must follow page 5 when an earlier page expands',
  );

  // Explicit pending anchor restore wins over stale pre-scroll visible row 0.
  assert.deepEqual(
    resolveMangaContinuousRelayoutRange({
      previousRows: prevRows,
      nextRows: nextRowsEarlierExpanded,
      firstVisibleRowIndex: 0,
      lastVisibleRowIndex: 1,
      fallbackPage: 0,
      pendingRestorePage: 5,
      pendingRestoreRowIndex: 6,
    }),
    { firstRow: 6, lastRow: 7 },
    'pendingAnchorRestore must anchor to its target row while preserving visible span',
  );

  // Static UI-shell pre-check only; native ArkUI List relayout remains UNVERIFIED on VM/device.
  const attachBody = braceBlock(surface, 'private attachControllerOnChange(');
  assert.match(attachBody, /this\.restore === undefined/, 'attachControllerOnChange must not consume unconsumed this.restore');
  assert.match(attachBody, /resolveMangaContinuousRelayoutRange\(/);
  assert.doesNotMatch(attachBody, /this\.rowIndexForAnchor\(this\.anchor\.page/);
});

test('X-P0-1 regression 2 & 3: chapter-end pull-up calls openAdjacent(1) directly; top pull-down uses firstVisiblePage', () => {
  // Regression 3: page 0 and page 1 co-visible at yOffset <= 1; pulling down must use firstVisiblePage (0) -> no prev chapter.
  const topPage = resolveMangaBoundaryPageIndex({
    continuous: true,
    ordinal: 0,
    firstVisiblePage: 0,
    lastVisiblePage: 1,
    isPullDown: true,
  });
  assert.equal(topPage, 0);
  assert.equal(
    resolveMangaBoundaryPullDirection({
      horizontal: false,
      isAtEnd: false,
      yOffset: 0,
      pageIndex: topPage,
      totalPages: 5,
      zoom: 1,
      controlsVisible: false,
    }),
    0,
    'MANGA-05: top pull-down on page 0 (co-visible with page 1) must not arm previous chapter',
  );
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: -1,
      distance: 180,
      pageIndex: topPage,
      totalPages: 5,
      zoom: 1,
      viewportHeight: 800,
    }),
    0,
    'MANGA-05: releasing pull-down on page 0 must return 0',
  );

  // Pull-up at bottom uses lastVisiblePage (4) even when displayedOrdinal is N-2 (3).
  const bottomPage = resolveMangaBoundaryPageIndex({
    continuous: true,
    ordinal: 3,
    firstVisiblePage: 3,
    lastVisiblePage: 4,
    isPullDown: false,
  });
  assert.equal(bottomPage, 4);
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: 1,
      distance: -162,
      pageIndex: bottomPage,
      totalPages: 5,
      zoom: 1,
      viewportHeight: 809,
    }),
    1,
  );

  // Static UI-shell pre-check only; native ArkUI PanGesture handling remains UNVERIFIED on VM/device.
  const startBody = braceBlock(surface, 'private handlePagePanStart(');
  assert.match(startBody, /resolveMangaBoundaryPageIndex\(/);
  assert.match(startBody, /isPullDown:\s*!isAtEnd/);
  const updateBody = braceBlock(surface, 'private handlePagePanUpdate(');
  assert.match(updateBody, /resolveMangaBoundaryPageIndex\(/);
  const endBody = braceBlock(surface, 'private handlePagePanEnd(');
  assert.match(endBody, /resolveMangaBoundaryPageIndex\(/);
  assert.match(endBody, /this\.openAdjacent\(controller,\s*1\)/, 'continuous bottom pull-up must call openAdjacent(controller, 1) directly instead of turn(1)');
});

test('J6 / X-P0-1 regression 4: short/tail page stays on target page without bouncing or remounting List', async () => {
  // Opening 2-page short chapter at page 0 (both visible, isAtEnd=true, yOffset=0) -> page 0 (1 / 2).
  assert.equal(
    resolveMangaContinuousActivePage({ firstVisiblePage: 0, lastVisiblePage: 1, isAtEnd: true, yOffset: 0, explicitPage: 0 }),
    0,
  );
  // Clicking Next / sliding to tail page 1 -> stays on page 1 (2 / 2) even while rows 0..1 are both visible.
  assert.equal(
    resolveMangaContinuousActivePage({ firstVisiblePage: 0, lastVisiblePage: 1, isAtEnd: true, yOffset: 0, explicitPage: 1 }),
    1,
  );
  // Pending restore blocks stale onScrollIndex(0, 1) from flipping displayedOrdinal back to 0.
  assert.equal(
    resolveMangaContinuousActivePage({ firstVisiblePage: 0, lastVisiblePage: 1, isAtEnd: false, yOffset: 0, pendingRestorePage: 5 }),
    5,
  );
  // Natural scroll to bottom of 10-page chapter with short last page -> page 9 (10 / 10).
  assert.equal(
    resolveMangaContinuousActivePage({ firstVisiblePage: 8, lastVisiblePage: 9, isAtEnd: true, yOffset: 5200 }),
    9,
  );
  // Explicit page scrolled out of visible range falls back to firstVisiblePage.
  assert.equal(
    resolveMangaContinuousActivePage({ firstVisiblePage: 3, lastVisiblePage: 4, isAtEnd: false, yOffset: 2100, explicitPage: 1 }),
    3,
  );

  // Real MangaSessionController.focusContinuousPage updates displayedOrdinal without retiring sibling tiles.
  const chapter = makeChapter('ch-j6', 0, 'v1', ['p0', 'p1'], true);
  const entry: MangaPreparedEntry = {
    chapter: sliceWindow(chapter, 0, 2),
    progress: { token: { epoch: 1, revision: 0 }, location: null },
    targetOrdinal: 0,
    recoveryRequired: false,
  };
  const controller = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async () => assert.fail('unexpected RPC'),
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, _v, url) => ({
        pixelMap: undefined,
        fileUri: `file:///${url.split('/').pop()}`,
        width: 800,
        height: 400,
        intrinsicWidth: 800,
        intrinsicHeight: 400,
        revision: 'r',
      }),
    }),
  });
  try {
    await controller.openPrepared(entry, false);
    const window = [{ ordinal: 0, tileIndex: 0 }, { ordinal: 1, tileIndex: 0 }];
    controller.setNativeViewportTiles(window);
    await controller.setTileWindow(window);
    await controller.focusContinuousPage(1);
    assert.equal(controller.displayedOrdinal, 1);
    assert.ok(controller.tile(0, 0)?.image?.fileUri.endsWith('/0.png'), 'focusContinuousPage must retain sibling page 0 tile');
    assert.ok(controller.tile(1, 0)?.image?.fileUri.endsWith('/1.png'), 'focusContinuousPage must retain target page 1 tile');
  } finally {
    await controller.close();
  }

  // Static UI-shell pre-check only; native List scroll/slider persistence remains UNVERIFIED on VM/device.
  const navigateBody = braceBlock(surface, 'private async navigateToPage(');
  assert.match(navigateBody, /controller\.focusContinuousPage\(target\)/);
  assert.match(navigateBody, /this\.pendingContinuousSavePage = target;/);
  assert.doesNotMatch(navigateBody, /this\.viewportEpoch\+\+/);
  const onPaintBody = braceBlock(surface, 'private onPaint(');
  assert.match(onPaintBody, /this\.flushPendingContinuousSave\(\);/, 'unpainted target jump must flush save on first paint');
  const actBody = braceBlock(surface, 'private async act(');
  assert.match(actBody, /this\.busy = false;\s*this\.flushPendingContinuousSave\(\);/, 'sync postFrameCallback fallback must flush save once act() clears busy');
  const scrollStopBody = parenBlock(surface, '.onScrollStop(');
  assert.match(scrollStopBody, /syncAnchorToPreferredTile\(\)/, 'onScrollStop must anchor on displayed active page, not always firstActiveTile');
});

test('X-P0-1 regression 5 & 6: continuous bad page keeps banner/dock via hasViewportGeometry; direction switch/confirmAdjacent defer restore', () => {
  // Static UI-shell pre-check only; native error banner, bottom dock, and rotation/chapter restore remain UNVERIFIED on VM/device.
  const failBody = braceBlock(surface, 'private fail(');
  assert.match(failBody, /if \(this\.hasViewportGeometry\(this\.revision\)\)/);
  assert.doesNotMatch(failBody, /this\.geometry\(this\.revision\)/);

  const retryBody = braceBlock(surface, 'private retry(');
  assert.match(retryBody, /hasViewportGeometry\(this\.revision\)/);
  assert.doesNotMatch(retryBody, /this\.geometry\(this\.revision\)/);

  const fatalBody = braceBlock(surface, 'private isFatalOpenError(');
  assert.match(fatalBody, /!this\.hasViewportGeometry\(this\.revision\) && this\.error\.length > 0/);
  assert.doesNotMatch(fatalBody, /this\.geometry\(this\.revision\)/);

  // Regression 6: after viewportEpoch++, neither confirmAdjacent nor applyMangaPreferencesView consumes this.restore synchronously.
  const confirmBody = braceBlock(surface, 'private async confirmAdjacent(');
  assert.match(confirmBody, /this\.restore = landingAnchor;/);
  assert.doesNotMatch(confirmBody, /this\.refreshTileResolution\(\);/, 'confirmAdjacent must not consume this.restore before new List mounts');

  const prefsBody = braceBlock(surface, 'private applyMangaPreferencesView(');
  const directionBranch = braceBlock(prefsBody, 'if (directionChanged) {');
  assert.match(directionBranch, /this\.restore = restoreTarget;/);
  assert.doesNotMatch(directionBranch, /refreshTileResolution|scheduleAnchorRestore/);
  const elseBranch = braceBlock(prefsBody, '} else {');
  assert.match(elseBranch, /this\.scheduleAnchorRestore\(restoreTarget\);/);
  assert.match(elseBranch, /this\.refreshTileResolution\(\);/);

  const areaStart = surface.indexOf('.onAreaChange((_old: Area, area: Area): void => {\n        const prevWidth');
  assert.ok(areaStart >= 0, 'root onAreaChange handler must exist');
  const areaBody = parenBlock(surface, '.onAreaChange(', areaStart);
  assert.match(areaBody, /if \(resized && this\.restore === undefined\)/,
    'onAreaChange must not consume pending this.restore before the newly mounted List fires onScrollIndex');
});

test('U-P0-4: syncWindow releases brightness when inactive or backgrounded and restores manga brightness on resume', () => {
  // Static UI-shell pre-check only; real Window brightness transitions remain UNVERIFIED on VM/device.
  const syncBody = braceBlock(surface, 'private syncWindow(');
  const inactiveBranch = braceBlock(syncBody, 'if (!this.windowChromeActive) {');
  const backgroundBranch = braceBlock(syncBody, 'if (!this.foreground) {');
  assert.match(inactiveBranch, /this\.releaseBrightness\(\);/, 'syncWindow must release brightness when !windowChromeActive');
  assert.match(backgroundBranch, /this\.releaseBrightness\(\);/, 'syncWindow must release brightness when !foreground');
  const activeTailStart = syncBody.indexOf('this.ownsChrome = true;');
  assert.ok(activeTailStart > 0);
  const fgEnd = syncBody.indexOf(backgroundBranch) + backgroundBranch.length;
  assert.ok(fgEnd > backgroundBranch.length && activeTailStart >= fgEnd);
  const beforeOwnsChrome = syncBody.slice(fgEnd, activeTailStart);
  assert.match(beforeOwnsChrome, /this\.restoreBrightness\(\);/,
    'syncWindow must call restoreBrightness() directly on foreground active resume');
  assert.ok(surface.includes('private restoreBrightness(): void {'));
});

test('M03: resolvePageResourceIdentity prefers renewedBindings/renewedHead and saveCurrentPageImage uses it', async () => {
  const v1 = makeChapter('ch-m03-save', 0, 'manga-v1-1', ['a', 'b'], false);
  const v2 = makeChapter('ch-m03-save', 0, 'manga-v1-2', ['a', 'b'], true);
  const controller = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method, params: JsonObject) => {
      if (method === 'cache.book.status') return { data: { sourceId: 'src', bookId: 'book', chapters: [{ chapterIndex: 0, title: 'Ch 0', url: 'ch-m03-save' }] } } as never;
      if (method === 'manga.chapter.get' && params['policy'] === 'refresh') return { data: v2 } as never;
      throw new Error(`unexpected ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      loadReadingImage: async (_s, _b, _ci, version, _u, _base, allowNetwork) => {
        if (!allowNetwork) throw new Error('REMOTE_READING_IMAGE_NOT_DOWNLOADED');
        return { pixelMap: undefined, fileUri: `file:///${version}.png`, width: 600, height: 800, intrinsicWidth: 600, intrinsicHeight: 800, revision: 'r' };
      },
    }),
  });
  try {
    await controller.openPrepared({
      chapter: sliceWindow(v1, 0, 2),
      progress: { token: { epoch: 1, revision: 0 }, location: null },
      targetOrdinal: 0,
      recoveryRequired: false,
    }, false);
    const resolved = controller.resolvePageResourceIdentity(0);
    assert.ok(resolved);
    assert.equal(resolved.identity.contentVersion, 'manga-v1-2');
    assert.equal(resolved.identity.resourceRef, v2.manifest.pages[0].resourceRef);
    assert.equal(resolved.identity.imageUrl, v2.resources[0].request.url);
    assert.equal(resolved.hasNetworkRequest, true);
  } finally {
    await controller.close();
  }

  // Static UI-shell pre-check only; document picker image save remains UNVERIFIED on VM/device.
  const saveBody = braceBlock(surface, 'private async saveCurrentPageImage(');
  assert.match(saveBody, /controller\.resolvePageResourceIdentity\(ordinal/);
});

test('M10: A -> B -> A and A -> B -> C -> D -> A keep/relaunch A backfill without reusing a dying promise', async () => {
  const chapters = ['A', 'B', 'C', 'D', 'E'].map((name, index) => makeChapter(name, index, `v-${name}`, [`${name}-0`, `${name}-1`], true));
  const gates = new Map<string, Array<() => void>>();
  const releaseGate = (key: string): boolean => {
    const queue = gates.get(key);
    const next = queue?.shift();
    if (next === undefined) return false;
    next();
    return true;
  };
  const drainAllGates = (): void => {
    for (const queue of gates.values()) {
      while (queue.length > 0) queue.shift()?.();
    }
  };
  const aborted: string[] = [];
  const completed: string[] = [];
  const started: Array<{ chapterId: string; page: number; priority: string }> = [];
  let page0StillCurrentOnReturn = false;

  const runtime = {
    supportsCoreCapability: () => true,
    requestBook: async (method: string, params: JsonObject) => {
      if (method === 'manga.session.runtime') return { data: { runtimeEpoch: 1 } } as never;
      if (method === 'manga.session.replace') return { data: { protected: (params['chapters'] as unknown[]).length, runtimeEpoch: 1 } } as never;
      if (method === 'manga.pages.window') {
        const ch = chapters.find((c) => c.manifest.chapter.chapterId === params['chapterId'])!;
        return { data: sliceWindow(ch, Number(params['start']), Number(params['limit'])) } as never;
      }
      if (method === 'manga.cache.materialization.prepare') {
        const ch = params['chapter'] as { chapterId: string };
        return { data: { token: `tok-${ch.chapterId}`, chapter: ch, manifestVersion: params['manifestVersion'], intent: params['intent'] } } as never;
      }
      if (method === 'manga.cache.materialization.complete') {
        completed.push(String(params['manifestVersion']));
        return { data: { completed: true, manifestVersion: params['manifestVersion'] } } as never;
      }
      throw new Error(`unexpected requestBook ${method}`);
    },
    request: async (method: string, params: JsonObject) => {
      if (method === 'manga.cache.materialization.abort') {
        aborted.push(String(params['token']));
        return { data: { aborted: true } } as never;
      }
      if (method === 'manga.session.release') return { data: { released: true } } as never;
      throw new Error(`unexpected request ${method}`);
    },
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      isMangaPreparationForeground: () => true,
    }) as never,
    imageResources: createReadingImageResourcesFixture({
      prefetchReadingImage: async (identity, isCurrent, _rule, _allowNetwork, priority) => {
        const page = Number(identity.imageUrl.split('/').pop()?.split('.')[0] ?? 0);
        const key = `${identity.chapterId}:${page}`;
        started.push({ chapterId: identity.chapterId ?? '', page, priority: priority ?? '' });
        await new Promise<void>((resolve) => {
          const queue = gates.get(key) ?? [];
          queue.push(resolve);
          gates.set(key, queue);
        });
        if (identity.chapterId === 'A' && page === 0) {
          page0StillCurrentOnReturn = isCurrent?.() === true;
        }
        if (isCurrent?.() === false) throw new Error('MANGA_SESSION_CANCELLED');
      },
      markOfflineImageChapterComplete: async () => {},
      isOfflineImageChapterComplete: async () => true,
    }),
  } satisfies ConstructorParameters<typeof MangaSessionController>[0];

  const coord = MangaChapterPreparationCoordinator.forRuntime(runtime);
  const openWithNewClosure = async (ch: MangaChapterResult) => {
    const freshCurrent = (): boolean => true;
    await coord.activate(ch, 2, freshCurrent, true, () => true);
    coord.startCurrent(ch);
    await setImmediate();
    await setImmediate();
  };

  try {
    // Case 1: A -> B -> A inside 3-entry window keeps original entry & in-flight job alive.
    await openWithNewClosure(chapters[0]);
    await openWithNewClosure(chapters[1]);
    await openWithNewClosure({ ...chapters[0] });

    assert.equal(releaseGate('A:0'), true);
    await setImmediate();
    await setImmediate();
    await setImmediate();

    assert.equal(page0StillCurrentOnReturn, true, 'A page 0 in-flight job must stay current after A -> B -> A');
    assert.ok(!aborted.includes('tok-A'), 'A lease must not be aborted on A -> B -> A round-trip');
    assert.equal(
      started.find((item) => item.chapterId === 'A' && item.page === 1)?.priority,
      'chapter',
      'A page 1 must resume at chapter priority after returning to A',
    );

    // Case 2: Evict A past 3-entry window (A -> B -> C -> D), then immediately re-enter A while dying promise1 is still in flight.
    await openWithNewClosure(chapters[2]); // C -> [C, A, B]
    await openWithNewClosure(chapters[1]); // B -> [B, C, A]
    await openWithNewClosure(chapters[2]); // C -> [C, B, A]
    await openWithNewClosure(chapters[3]); // D -> [D, C, B] (A evicted; A:1 is now dying!)
    const aPage0StartsBeforeReenter = started.filter((item) => item.chapterId === 'A' && item.page === 0).length;
    const dyingAPage1 = gates.get('A:1')?.shift();
    assert.ok(dyingAPage1 !== undefined, 'expected dying A:1 gate before re-entering A');
    await openWithNewClosure({ ...chapters[0] }); // Re-enter A BEFORE dying promise1 settles!
    assert.equal(
      started.filter((item) => item.chapterId === 'A' && item.page === 0).length,
      aPage0StartsBeforeReenter + 1,
      're-entering evicted A must launch a fresh backfill instead of reusing the dying promise',
    );
    dyingAPage1();
    await setImmediate();
    await setImmediate();
    assert.equal(releaseGate('A:0'), true);
    await setImmediate();
    await setImmediate();
    await setImmediate();
    assert.equal(releaseGate('A:1'), true);
    const deadline = Date.now() + 2000;
    while (!completed.includes('v-A') && Date.now() < deadline) {
      drainAllGates();
      await setImmediate();
    }
    assert.ok(completed.includes('v-A'), 'A must complete materialization after eviction and immediate re-entry');

    // Case 3 (M10): E -> B -> trimOptionalAdjacentPreparation() -> E BEFORE dying promiseE settles must start a new backfill.
    const chE = chapters[4];
    await openWithNewClosure(chE); // E active (E:0 in flight, not completed)
    await openWithNewClosure(chapters[1]); // B active, E paused by trim below
    const eStartsBeforeTrim = started.filter((item) => item.chapterId === 'E' && item.page === 0).length;
    assert.equal(eStartsBeforeTrim, 1, 'expected initial E:0 backfill before trim');
    coord.trimOptionalAdjacentPreparation();
    await openWithNewClosure({ ...chE }); // Re-enter E immediately while trimmed promiseE is still unsettled!
    assert.equal(
      started.filter((item) => item.chapterId === 'E' && item.page === 0).length,
      eStartsBeforeTrim + 1,
      'M10: re-entering E after trimOptionalAdjacentPreparation must start a fresh cache job instead of reusing cancelled promise',
    );
  } finally {
    const closing = coord.close();
    const drainTimer = setInterval(drainAllGates, 5);
    try {
      drainAllGates();
      await closing;
    } finally {
      clearInterval(drainTimer);
    }
  }
});
