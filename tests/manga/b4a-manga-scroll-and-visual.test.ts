import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { MangaChapterResult, MangaManifestPage, MangaPreparedEntry } from '../../entry/src/main/ets/common/MangaContracts.ts';
import { MANGA_FOREGROUND_VIEWPORT_BYTES, MANGA_MAX_TILE_BYTES } from '../../entry/src/main/ets/common/reading/MangaTileGeometry.ts';
import type * as MangaControlPolicyTypes from '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB.replace('export default {', 'export default { Type: { MIME: 0, BASIC_URL_SAFE: 1 },'),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static bind() {} static destroy() {} static isPresented() { return false; } }',
    '../platform/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static bind() {} static setForeground() {} static destroy() {} }',
    './ReaderBrightnessWriter': 'export class ReaderBrightnessWriter { reset() {} }',
  },
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});
const { READER_THEME_DEFINITIONS } = await import(
  '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts'
);
const MangaControlPolicy: typeof MangaControlPolicyTypes = await import(
  '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts'
);
const { MangaSessionController } = await import(
  '../../entry/src/main/ets/features/manga/application/MangaSession.ts'
);
const { ReaderWindowCoordinator, ReaderWindowChromeStyle } = await import(
  '../../entry/src/main/ets/app/ReaderWindowCoordinator.ts'
);
hooks.deregister();

function hexToRgb(hex: string): [number, number, number] {
  const s = hex.length === 9 ? hex.slice(3) : hex.slice(1);
  return [
    Number.parseInt(s.slice(0, 2), 16),
    Number.parseInt(s.slice(2, 4), 16),
    Number.parseInt(s.slice(4, 6), 16),
  ];
}

function alphaOf(hex: string): number {
  return hex.length === 9 ? Number.parseInt(hex.slice(1, 3), 16) / 255 : 1;
}

function blendOver(bgHex: string, fgHex: string): [number, number, number] {
  const a = alphaOf(fgHex);
  const bg = hexToRgb(bgHex);
  const fg = hexToRgb(fgHex);
  return [
    Math.round(bg[0] * (1 - a) + fg[0] * a),
    Math.round(bg[1] * (1 - a) + fg[1] * a),
    Math.round(bg[2] * (1 - a) + fg[2] * a),
  ];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function makeFakeWindow() {
  const chromeWrites: Array<{
    statusBarColor?: string;
    navigationBarColor?: string;
    statusBarContentColor?: string;
    navigationBarContentColor?: string;
  }> = [];
  const uiContext = {
    getKeyboardAvoidMode: () => 0,
    setKeyboardAvoidMode: () => {},
    getFont: () => ({}),
    px2vp: (v: number) => v / 3,
    fp2px: (v: number) => v * 3,
  };
  return {
    chromeWrites,
    getWindowProperties: () => ({
      id: 1,
      displayId: 0,
      isKeepScreenOn: false,
      windowRect: { left: 0, top: 0, width: 1080, height: 2427 },
      globalDisplayRect: { left: 0, top: 0, width: 1080, height: 2427 },
    }),
    getWindowAvoidArea: (type: number) => {
      const zero = { left: 0, top: 0, width: 0, height: 0 };
      if (type === 0) return { leftRect: zero, topRect: { left: 0, top: 0, width: 1080, height: 117 }, rightRect: zero, bottomRect: zero };
      return { leftRect: zero, topRect: zero, rightRect: zero, bottomRect: zero };
    },
    getWindowStatus: () => 1,
    getPreferredOrientation: () => 0,
    getUIContext: () => uiContext,
    async setWindowLayoutFullScreen() {},
    async setWindowSystemBarEnable() {},
    async setPreferredOrientation() {},
    async setWindowKeepScreenOn() {},
    async setSpecificSystemBarEnabled() {},
    async setWindowSystemBarProperties(props: {
      statusBarColor?: string;
      navigationBarColor?: string;
      statusBarContentColor?: string;
      navigationBarContentColor?: string;
    }) {
      chromeWrites.push(props);
    },
    getWindowSystemBarProperties: () => chromeWrites[chromeWrites.length - 1] ?? {},
    on() {},
    off() {},
  };
}

function makeShortPageChapter(pageCount: number): MangaChapterResult {
  const pages: MangaManifestPage[] = Array.from({ length: pageCount }, (_unused, ordinal) => {
    const pageId = `mp1:${createHash('sha256').update(`b4a-short:${ordinal}`).digest('hex')}`;
    return {
      pageId,
      ordinal,
      resourceRef: `manga:${pageId}`,
    };
  });
  return {
    chapterIndex: 0,
    chapterTitle: '第 1 话',
    cached: true,
    manifest: {
      chapter: { sourceId: 'src', bookId: 'book', chapterId: 'ch-1' },
      sourceRuleVersion: 'rule-v1',
      manifestVersion: 'v1',
      decodeRevision: 'identity-v1',
      pages,
    },
    resources: pages.map((page) => ({
      resourceRef: page.resourceRef,
      request: { url: `https://fixture.invalid/short/${page.ordinal}.png` },
    })),
  };
}

test('X-P1-4: chapter-end pull threshold calibrates to max(120, min(180, viewportHeight * 0.2)) for 63/64/120/161/162vp', () => {
  const viewportHeight = 809; // 809 * 0.2 = 161.8vp
  const expected = [
    { distance: -63, turn: 0, full: false },
    { distance: -64, turn: 0, full: false },
    { distance: -120, turn: 0, full: false },
    { distance: -161, turn: 0, full: false },
    { distance: -162, turn: 1, full: true },
  ];
  for (const sample of expected) {
    const turn = MangaControlPolicy.resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: 1,
      distance: sample.distance,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
      viewportHeight,
    } as Parameters<typeof MangaControlPolicy.resolveMangaBoundaryTurnDirection>[0]);
    const ratio = MangaControlPolicy.resolveMangaBoundaryPullRatio({
      horizontal: false,
      boundaryDirection: 1,
      distance: sample.distance,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
      viewportHeight,
    } as Parameters<typeof MangaControlPolicy.resolveMangaBoundaryPullRatio>[0]);
    assert.equal(turn, sample.turn, `distance ${sample.distance} at viewportHeight=${viewportHeight} must turn=${sample.turn}`);
    assert.equal(ratio >= 1, sample.full, `distance ${sample.distance} ratio=${ratio} full=${sample.full}`);
  }

  // Clamp floor (120vp) and ceiling (180vp).
  const resolveThreshold = (MangaControlPolicy as Record<string, unknown>).resolveMangaBoundaryPullThreshold as
    | ((vpH: number) => number)
    | undefined;
  assert.equal(typeof resolveThreshold, 'function', 'resolveMangaBoundaryPullThreshold must be exported');
  assert.equal(resolveThreshold!(500), 120);
  assert.equal(resolveThreshold!(809), 161.8);
  assert.equal(resolveThreshold!(1200), 180);
  assert.equal(resolveThreshold!(0), 120);

  // Catalog end suppresses icon rotation and turn(1); catalog fallback resolves across both sources.
  const resolveAdjacent = (MangaControlPolicy as Record<string, unknown>).resolveMangaAdjacentChapterInfo as
    | ((primary: Array<{ index: number; navigable?: boolean; title?: string; displayTitle?: string }>,
        fallback: Array<{ index: number; navigable?: boolean; url?: string; title?: string }>,
        currentIndex: number,
        direction: -1 | 1) => { hasTarget: boolean; known: boolean; index?: number; title?: string })
    | undefined;
  assert.equal(typeof resolveAdjacent, 'function', 'resolveMangaAdjacentChapterInfo must be exported');
  assert.deepEqual(
    resolveAdjacent!(
      [{ index: 99, navigable: true, title: '无关章' }],
      [
        { index: 0, navigable: true, url: 'https://a/0', title: '第1话' },
        { index: 1, navigable: true, url: 'https://a/1', title: '第2话' },
      ],
      0,
      1,
    ),
    { hasTarget: true, known: true, index: 1, title: '第2话' },
  );
  assert.deepEqual(
    resolveAdjacent!(
      [{ index: 1, navigable: true, title: '第2话' }],
      [],
      1,
      1,
    ),
    { hasTarget: false, known: true, index: undefined, title: undefined },
  );
});

test('X-P0-1: vertical continuous flow mounts multiple short pages via LazyForEach inside viewport tile budget and guards anchor.y', async () => {
  const resolveContinuous = (MangaControlPolicy as Record<string, unknown>).resolveMangaContinuousTileWindow as
    | ((input: {
        rows: Array<{
          ordinal: number;
          tileIndex: number;
          geometryWidth?: number;
          geometryHeight?: number;
          tileHeight?: number;
        }>;
        viewportWidth: number;
        viewportHeight: number;
        pixelsPerVp?: number;
        budgetBytes?: number;
        fit: boolean;
        zoom: number;
      }) => Array<{ ordinal: number; tileIndex: number; decodeWidth?: number; decodeHeightLimit?: number; estimatedBytes: number }>)
    | undefined;
  assert.equal(typeof resolveContinuous, 'function', 'resolveMangaContinuousTileWindow must be exported');

  // 3 short pages (800x400 each) all visible simultaneously in a 390x800 viewport.
  const requests = resolveContinuous!({
    rows: [
      { ordinal: 0, tileIndex: 0, geometryWidth: 800, geometryHeight: 400, tileHeight: 400 },
      { ordinal: 1, tileIndex: 0, geometryWidth: 800, geometryHeight: 400, tileHeight: 400 },
      { ordinal: 2, tileIndex: 0, geometryWidth: 800, geometryHeight: 400, tileHeight: 400 },
    ],
    viewportWidth: 390,
    viewportHeight: 800,
    pixelsPerVp: 1,
    budgetBytes: MANGA_FOREGROUND_VIEWPORT_BYTES,
    fit: false,
    zoom: 1,
  });
  assert.deepEqual(
    requests.map((item) => [item.ordinal, item.tileIndex]),
    [[0, 0], [1, 0], [2, 0]],
    'all 3 visible short pages must be planned concurrently',
  );
  assert.ok(
    requests.reduce((sum, item) => sum + item.estimatedBytes, 0) <= MANGA_FOREGROUND_VIEWPORT_BYTES,
    'combined multi-page viewport decode bytes must stay within foreground budget',
  );

  // Unknown-geometry pages reserve MANGA_MAX_TILE_BYTES (4 MiB) each: 5 unknown rows must be capped at 3 (12 MiB).
  const unknownRequests = resolveContinuous!({
    rows: [0, 1, 2, 3, 4].map((ordinal) => ({ ordinal, tileIndex: 0 })),
    viewportWidth: 390,
    viewportHeight: 800,
    budgetBytes: MANGA_FOREGROUND_VIEWPORT_BYTES,
    fit: false,
    zoom: 1,
  });
  assert.equal(unknownRequests.length, Math.floor(MANGA_FOREGROUND_VIEWPORT_BYTES / MANGA_MAX_TILE_BYTES));

  // Real MangaSessionController keeps multiple short pages active simultaneously without resetting native/active.
  const chapter = makeShortPageChapter(3);
  const entry: MangaPreparedEntry = {
    chapter: { ...chapter, pageStart: 0, totalPages: 3 },
    progress: { token: { epoch: 1, revision: 0 }, location: null },
    targetOrdinal: 0,
    recoveryRequired: false,
  };
  const controller = new MangaSessionController({
    supportsCoreCapability: () => true,
    request: async (method) => {
      throw new Error(`unexpected ${method}`);
    },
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
    const setContinuousOrdinal = (controller as unknown as Record<string, unknown>).setContinuousOrdinal as
      | ((ordinal: number) => void)
      | undefined;
    assert.equal(typeof setContinuousOrdinal, 'function', 'MangaSessionController.setContinuousOrdinal must exist');
    const multiWindow = [
      { ordinal: 0, tileIndex: 0 },
      { ordinal: 1, tileIndex: 0 },
      { ordinal: 2, tileIndex: 0 },
    ];
    controller.setNativeViewportTiles(multiWindow);
    await controller.setTileWindow(multiWindow);
    assert.ok(controller.tile(0, 0)?.image?.fileUri.endsWith('0.png'));
    assert.ok(controller.tile(1, 0)?.image?.fileUri.endsWith('1.png'));
    assert.ok(controller.tile(2, 0)?.image?.fileUri.endsWith('2.png'));
    setContinuousOrdinal!.call(controller, 1);
    assert.equal(controller.displayedOrdinal, 1);
    assert.ok(controller.tile(0, 0)?.image?.fileUri.endsWith('0.png'), 'switching continuous ordinal must keep visible sibling pages mounted');
    assert.ok(controller.tile(2, 0)?.image?.fileUri.endsWith('2.png'));
  } finally {
    await controller.close();
  }

  // Surface pre-check: vertical continuous uses LazyForEach, guards anchor.y during resize/zoom, and keeps B2-C intact.
  const surface = await readFile(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url),
    'utf8',
  );
  assert.match(surface, /LazyForEach\s*\(/, 'vertical continuous mode must mount pages via LazyForEach');
  assert.match(surface, /this\.continuousDataSource\.renderKey\(row\)/, 'LazyForEach keygen must use continuousDataSource.renderKey(row)');
  assert.match(surface, /interface MangaTileKey\b/, 'MangaReadingSurface must use named interface MangaTileKey (no inline object literal type)');
  assert.doesNotMatch(surface, /:\s*\{\s*page:\s*number;\s*region:\s*number\s*\}/, 'inline object literal type forbidden in ArkTS');
  assert.match(surface, /pendingAnchorRestore/, 'resize/zoom must hold pendingAnchorRestore to stop anchor.y overwrite');
  assert.match(surface, /if\s*\(this\.hasViewportGeometry\(this\.revision\)\)/, 'continuous List must stay mounted while scrolling onto geometry-pending page');
  const factsStart = surface.indexOf('private ensureUpcomingContinuousFacts(');
  const factsEnd = surface.indexOf('private observeContinuousRange(');
  assert.ok(factsStart >= 0 && factsEnd > factsStart, 'ensureUpcomingContinuousFacts block must exist');
  const factsBody = surface.slice(factsStart, factsEnd);
  assert.match(factsBody, /this\.ensuringFactsController === controller/);
  assert.match(factsBody, /if \(this\.ensuringFactsController === controller\) \{\s*this\.ensuringFactsController = undefined;/);
  assert.match(factsBody, /this\.pendingFactsRange/);
  assert.doesNotMatch(surface, /ensuringPageFacts/, 'boolean latch must not remain after controller-identity latch replacement');
});

test('U03: night manga provides opaque status bar backing and day dark-cover detail retains light foreground under source switch and bottom sheets', async () => {
  // 1. Night manga chrome request must use opaque underlay (transparentSystemBars: false) + backing strip.
  const mangaSurface = await readFile(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url),
    'utf8',
  );
  assert.match(
    mangaSurface,
    /new ReaderWindowChromeStyle\(this\.paper\(\),\s*this\.scheme === 'night' \? 'light' : 'dark',\s*this\.ink\(\),\s*'',\s*false\)/,
    'MangaReadingSurface must disable transparentSystemBars so white manga pages cannot wash out night status icons',
  );
  assert.match(
    mangaSurface,
    /private statusBarBackingVisible\(\):\s*boolean\s*\{\s*return this\.isChromeVisible\(\);\s*\}/,
    'MangaReadingSurface must keep status-bar backing visible even behind wide catalog drawer scrim',
  );

  // 2. LocalBookDetail must retain light status bar lease while directoryFocusContext === 'inactive' over dark backdrop.
  const detailSource = await readFile(
    new URL('../../entry/src/main/ets/features/reading/ui/LocalBookDetail.ets', import.meta.url),
    'utf8',
  );
  assert.match(
    detailSource,
    /directoryFocusContext\s*===\s*'inactive'\s*&&\s*this\.statusOnHeroBackdrop/,
    'LocalBookDetail must retain dark-backdrop status bar lease when covered by an in-place overlay (inactive), not drop it on losing input authority',
  );
  const ownsDetailStart = detailSource.indexOf('private ownsDetailChrome(');
  const ownsDetailEnd = detailSource.indexOf('private syncDetailChrome(');
  assert.ok(ownsDetailStart >= 0 && ownsDetailEnd > ownsDetailStart, 'ownsDetailChrome block must exist');
  assert.doesNotMatch(
    detailSource.slice(ownsDetailStart, ownsDetailEnd),
    /moreSheetId\.length\s*===\s*0/,
    'LocalBookDetail ownsDetailChrome must not drop status-bar ownership when moreSheet opens over dark backdrop',
  );
  const syncDetailStart = detailSource.indexOf('private syncDetailChrome(');
  const syncDetailEnd = detailSource.indexOf('private toggleDetailMore(');
  assert.ok(syncDetailStart >= 0 && syncDetailEnd > syncDetailStart, 'syncDetailChrome block must exist');
  assert.match(
    detailSource.slice(syncDetailStart, syncDetailEnd),
    /this\.detailChromeIdentity === identity && this\.detailChromeLease\?\.isActive\(\)[\s\S]*?\.updateStyle\(nextStyle\)/,
    'LocalBookDetail syncDetailChrome must update active lease in place instead of re-acquiring on top of open sheets',
  );

  // 3. ReaderWindowCoordinator preserves light status bar foreground when a day-mode translucent bottom-sheet sits over dark-cover book-detail.
  const prevAppStorage = globalThis['AppStorage'];
  const storageMap = new Map<string, unknown>();
  globalThis['AppStorage'] = {
    get: (k: string) => storageMap.get(k),
    setOrCreate: (k: string, v: unknown) => { storageMap.set(k, v); },
  };
  const win = makeFakeWindow();
  await ReaderWindowCoordinator.install(win as never);
  try {
    // Counterexample: translucent bottom-sheet WITHOUT dark-cover book-detail uses dark icons.
    const standaloneSheet = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'bottom-sheet:standalone',
      new ReaderWindowChromeStyle('#FF9A978E', 'dark', '#FF1D1B18', '', true),
      { owner: 'bottom-sheet', mountId: 'standalone', accepts: () => true },
    );
    await setImmediate();
    await setImmediate();
    assert.equal(
      win.chromeWrites[win.chromeWrites.length - 1]?.statusBarContentColor,
      '#FF1D1B18',
      'translucent bottom-sheet without dark-cover detail must keep dark status bar icons',
    );
    standaloneSheet.release();
    await setImmediate();
    await setImmediate();

    const detailLease = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'book-detail:test',
      new ReaderWindowChromeStyle('#FF0F1110', 'light', '#FFECE8E0', '', true),
      { owner: 'book-detail', mountId: 'test', accepts: () => true },
    );
    await setImmediate();
    await setImmediate();
    const sheetLease = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'bottom-sheet:1',
      new ReaderWindowChromeStyle('#FF9A978E', 'dark', '#FF1D1B18', '', true),
      { owner: 'bottom-sheet', mountId: '1', accepts: () => true },
    );
    await setImmediate();
    await setImmediate();
    const last = win.chromeWrites[win.chromeWrites.length - 1];
    assert.equal(
      last?.statusBarContentColor,
      '#FFECE8E0',
      'translucent bottom-sheet over dark-cover book-detail must keep light status bar icons',
    );
    assert.equal(
      last?.navigationBarContentColor,
      '#FF1D1B18',
      'navigation bar icons must stay dark over a day-mode bottom sheet body',
    );
    // In-place updateStyle on underlying book-detail (e.g. coveredByOverlay flipping transparentSystemBars to false)
    // must keep sheet on top with light status icons and dark navigation icons.
    detailLease.updateStyle(new ReaderWindowChromeStyle('#FF0F1110', 'light', '#FFECE8E0', '', false));
    await setImmediate();
    await setImmediate();
    const afterUpdate = win.chromeWrites[win.chromeWrites.length - 1];
    assert.equal(afterUpdate?.statusBarContentColor, '#FFECE8E0');
    assert.equal(afterUpdate?.navigationBarContentColor, '#FF1D1B18');
    // Updating underlying detail to day tone propagates dark status bar icons without stealing top ownership.
    detailLease.updateStyle(new ReaderWindowChromeStyle('#FFF8F4EC', 'dark', '#FF1D1B18', '', false));
    await setImmediate();
    await setImmediate();
    assert.equal(win.chromeWrites[win.chromeWrites.length - 1]?.statusBarContentColor, '#FF1D1B18');
    // Restoring light tone restores light status icons.
    detailLease.updateStyle(new ReaderWindowChromeStyle('#FF0F1110', 'light', '#FFECE8E0', '', false));
    await setImmediate();
    await setImmediate();
    assert.equal(win.chromeWrites[win.chromeWrites.length - 1]?.statusBarContentColor, '#FFECE8E0');
    // Releasing the underlying dark-cover detail while sheet stays open restores dark status bar icons.
    detailLease.release();
    await setImmediate();
    await setImmediate();
    assert.equal(
      win.chromeWrites[win.chromeWrites.length - 1]?.statusBarContentColor,
      '#FF1D1B18',
      'releasing dark-cover book-detail beneath open sheet must restore sheet foreground',
    );
    sheetLease.release();
    await setImmediate();
    await setImmediate();

    // Counterexample: opaque intervening overlay between dark-cover detail and translucent sheet blocks light bleed.
    const detailLease2 = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'book-detail:occluded',
      new ReaderWindowChromeStyle('#FF0F1110', 'light', '#FFECE8E0', '', false),
      { owner: 'book-detail', mountId: 'occluded', accepts: () => true },
    );
    const opaqueMid = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'opaque-page:mid',
      new ReaderWindowChromeStyle('#FFF8F4EC', 'dark', '#FF1D1B18', '', false),
      { owner: 'opaque-page', mountId: 'mid', accepts: () => true },
    );
    const sheetOverOpaque = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'bottom-sheet:2',
      new ReaderWindowChromeStyle('#FF9A978E', 'dark', '#FF1D1B18', '', true),
      { owner: 'bottom-sheet', mountId: '2', accepts: () => true },
    );
    await setImmediate();
    await setImmediate();
    assert.equal(
      win.chromeWrites[win.chromeWrites.length - 1]?.statusBarContentColor,
      '#FF1D1B18',
      'opaque intervening overlay must stop underlying dark-cover detail from forcing light status icons',
    );
    sheetOverOpaque.release();
    opaqueMid.release();
    detailLease2.release();
    await setImmediate();
    await setImmediate();

    // Counterexample: dynamically invalidated (accepts() => false) book-detail lease does not leak light icons.
    let detailValid = true;
    const staleDetail = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'book-detail:stale',
      new ReaderWindowChromeStyle('#FF0F1110', 'light', '#FFECE8E0', '', false),
      { owner: 'book-detail', mountId: 'stale', accepts: () => detailValid },
    );
    detailValid = false;
    const sheetOverStale = ReaderWindowCoordinator.acquireAppOverlayChrome(
      'bottom-sheet:3',
      new ReaderWindowChromeStyle('#FF9A978E', 'dark', '#FF1D1B18', '', true),
      { owner: 'bottom-sheet', mountId: '3', accepts: () => true },
    );
    await setImmediate();
    await setImmediate();
    assert.equal(
      win.chromeWrites[win.chromeWrites.length - 1]?.statusBarContentColor,
      '#FF1D1B18',
      'invalidated book-detail lease must not force light status icons onto sheet',
    );
    sheetOverStale.release();
    staleDetail.release();
  } finally {
    ReaderWindowCoordinator.detach();
    if (prevAppStorage === undefined) {
      delete (globalThis as Record<string, unknown>)['AppStorage'];
    } else {
      (globalThis as Record<string, unknown>)['AppStorage'] = prevAppStorage;
    }
  }
});

test('X-P1-1: all 4 night themes provide readable selection contrast and ReaderPageInteractionLayer cancels selection on tap without turning pages', async () => {
  const nightIds = ['night', 'warmNight', 'paperNight', 'greenNight'];
  for (const id of nightIds) {
    const def = READER_THEME_DEFINITIONS.find((theme) => theme.id === id);
    assert.ok(def, `missing night theme ${id}`);
    const paper = hexToRgb(def.paperStart);
    const ink = hexToRgb(def.ink);
    const blended = blendOver(def.paperStart, def.selection);
    const selVsPaper = contrastRatio(blended, paper);
    const inkVsSel = contrastRatio(ink, blended);
    assert.ok(
      selVsPaper >= 1.8,
      `${id} selection (${def.selection} -> ${blended.join(',')}) vs paper ${def.paperStart} contrast ${selVsPaper.toFixed(2)} must be >= 1.8`,
    );
    assert.ok(
      inkVsSel >= 4.5,
      `${id} ink ${def.ink} vs selection (${def.selection}) contrast ${inkVsSel.toFixed(2)} must be >= 4.5`,
    );
  }

  const interaction = await readFile(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderPageInteractionLayer.ets', import.meta.url),
    'utf8',
  );
  assert.match(interaction, /@Prop(?:\s+@Watch\('[^']+'\))?\s+textSelectionActive:\s*boolean\s*=\s*false;/);
  assert.match(interaction, /onClearTextSelection:\s*\(\)\s*=>\s*void/);
  const handleTouchStart = interaction.indexOf('private handleTouch(');
  const handleTouchEnd = interaction.indexOf('private startRawPointer(');
  assert.ok(handleTouchStart >= 0 && handleTouchEnd > handleTouchStart, 'handleTouch block must exist');
  assert.match(
    interaction.slice(handleTouchStart, handleTouchEnd),
    /if\s*\(!this\.acceptCurrentInput\(\)\)\s*\{[\s\S]*?return;\s*\}\s*if\s*\(this\.textSelectionActive\)\s*\{\s*this\.handleSelectionClearTouch\(event\);\s*return;\s*\}/,
    'handleTouch must check acceptCurrentInput() before routing active selection to handleSelectionClearTouch',
  );
  assert.match(
    interaction,
    /private handleSelectionClearTouch\([\s\S]*?this\.selectionClearMoved[\s\S]*?if\s*\(shouldClear\s*&&\s*this\.canClearTextSelectionNow\(\)\)\s*\{\s*this\.onClearTextSelection\(\);/,
    'handleSelectionClearTouch must distinguish stationary blank tap from handle drag before clearing selection',
  );
  const rawTapStart = interaction.indexOf('private handleRawTap(');
  const rawTapEnd = interaction.indexOf('private targetExtent(');
  assert.ok(rawTapStart >= 0 && rawTapEnd > rawTapStart, 'handleRawTap block must exist');
  assert.match(
    interaction.slice(rawTapStart, rawTapEnd),
    /if\s*\(this\.textSelectionActive\)\s*\{\s*this\.onClearTextSelection\(\);\s*return;\s*\}\s*if\s*\(!this\.interactionEnabled\)/,
    'handleRawTap must clear selection before gating on interactionEnabled',
  );
  const deferredStart = interaction.indexOf('private finishDeferredPointer(');
  const deferredEnd = interaction.indexOf('private cancelPan(');
  assert.ok(deferredStart >= 0 && deferredEnd > deferredStart, 'finishDeferredPointer block must exist');
  assert.match(
    interaction.slice(deferredStart, deferredEnd),
    /if\s*\(this\.textSelectionActive\)\s*\{\s*this\.resolveDeferredSegment\(undefined\);/,
    'finishDeferredPointer must suppress turn and release deferred segment while textSelectionActive is true',
  );
});

test('F2-Manga: resolveMangaRetryTargetTile hits non-displayedOrdinal failing tile and shouldClearMangaExplicitContinuousPage handles 1..4vp scroll-back', async () => {
  const { resolveMangaRetryTargetTile, resolveVisibleMangaFailedTiles, shouldClearMangaExplicitContinuousPage } = await import(
    '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts'
  );

  // 1. Continuous mode: displayedOrdinal is 2, activeTiles only has healthy page 2, visibleRowKeys has failing page 3 region 1.
  const targetFromVisibleRow = resolveMangaRetryTargetTile({
    continuous: true,
    displayedOrdinal: 2,
    firstVisiblePage: 2,
    lastVisiblePage: 3,
    failedTileKeys: [],
    activeTileKeys: ['2:0'],
    preferredTile: { page: 2, region: 0 },
    visibleRowKeys: [
      { page: 2, region: 0 },
      { page: 3, region: 0 },
      { page: 3, region: 1 },
    ],
    tileErrorOf: (page: number, region: number) => (page === 3 && region === 1 ? 'MANGA_TILE_FAILED' : ''),
  });
  assert.deepEqual(
    targetFromVisibleRow,
    { page: 3, region: 1 },
    'banner retry in continuous mode must target failing visible row on page 3 even when displayedOrdinal is 2 and page 3 is absent from activeTiles',
  );

  // 2. failedTileKeys takes priority when inside visible range.
  const targetFromFailedKey = resolveMangaRetryTargetTile({
    continuous: true,
    displayedOrdinal: 2,
    firstVisiblePage: 2,
    lastVisiblePage: 3,
    failedTileKeys: ['3:0'],
    activeTileKeys: ['2:0', '3:0'],
    preferredTile: { page: 2, region: 0 },
    visibleRowKeys: [{ page: 2, region: 0 }, { page: 3, region: 0 }],
    tileErrorOf: () => '',
  });
  assert.deepEqual(targetFromFailedKey, { page: 3, region: 0 });

  // 3. Stale failedTileKeys outside visible range are ignored in favor of active visible error or preferredTile.
  const targetIgnoringStaleKey = resolveMangaRetryTargetTile({
    continuous: true,
    displayedOrdinal: 2,
    firstVisiblePage: 2,
    lastVisiblePage: 3,
    failedTileKeys: ['0:0'],
    activeTileKeys: ['2:0'],
    preferredTile: { page: 2, region: 0 },
    visibleRowKeys: [{ page: 2, region: 0 }, { page: 3, region: 0 }],
    tileErrorOf: () => '',
  });
  assert.deepEqual(targetIgnoringStaleKey, { page: 2, region: 0 });

  // 4. Multiple simultaneous page-scoped failures ignore stale entries and pick earliest visible (page, region).
  const firstMultiFailure = resolveMangaRetryTargetTile({
    continuous: true,
    displayedOrdinal: 2,
    firstVisiblePage: 2,
    lastVisiblePage: 3,
    failedTileKeys: ['0:0', '3:1', '3:0'],
    activeTileKeys: ['2:0', '3:0', '3:1'],
    preferredTile: { page: 2, region: 0 },
    visibleRowKeys: [{ page: 2, region: 0 }, { page: 3, region: 0 }, { page: 3, region: 1 }],
    tileErrorOf: () => '',
  });
  assert.deepEqual(firstMultiFailure, { page: 3, region: 0 });

  const remainingMultiFailure = resolveMangaRetryTargetTile({
    continuous: true,
    displayedOrdinal: 2,
    firstVisiblePage: 2,
    lastVisiblePage: 3,
    failedTileKeys: ['0:0', '3:1'],
    activeTileKeys: ['2:0', '3:0', '3:1'],
    preferredTile: { page: 2, region: 0 },
    visibleRowKeys: [{ page: 2, region: 0 }, { page: 3, region: 0 }, { page: 3, region: 1 }],
    tileErrorOf: () => '',
  });
  assert.deepEqual(remainingMultiFailure, { page: 3, region: 1 });

  // Visible-failure filter keeps banner active while another visible tile remains failed,
  // but ignores stale offscreen entries so retrying the visible failure can clear the banner.
  assert.deepEqual(
    resolveVisibleMangaFailedTiles({
      continuous: true,
      displayedOrdinal: 2,
      firstVisiblePage: 2,
      lastVisiblePage: 3,
      failedTileKeys: ['0:0', '3:1'],
      activeTileKeys: ['2:0', '3:0', '3:1'],
    }),
    [{ page: 3, region: 1 }],
  );
  assert.deepEqual(
    resolveVisibleMangaFailedTiles({
      continuous: true,
      displayedOrdinal: 2,
      firstVisiblePage: 2,
      lastVisiblePage: 3,
      failedTileKeys: ['0:0'],
      activeTileKeys: ['2:0', '3:0', '3:1'],
    }),
    [],
  );

  // 4b. Same-page different-strip valid green control: when only active strip 2:6 failed alongside healthy 2:5,
  // retry hits { page: 2, region: 6 } instead of preferredTile { page: 2, region: 5 }.
  // Discriminating NEW-A2-M7 red probes (offscreen same-page strip 2:0 shadowing active 2:6, and
  // ensureUpcomingContinuousFacts dropping a second viewport range) live in
  // tests/probes/manga-strip-and-facts-refetch.probe.ts. Native rendering/touch remain UNVERIFIED.
  assert.deepEqual(
    resolveMangaRetryTargetTile({
      continuous: true,
      displayedOrdinal: 2,
      firstVisiblePage: 2,
      lastVisiblePage: 2,
      failedTileKeys: ['2:6'],
      activeTileKeys: ['2:5', '2:6'],
      preferredTile: { page: 2, region: 5 },
      visibleRowKeys: [{ page: 2, region: 5 }, { page: 2, region: 6 }],
      tileErrorOf: (page: number, region: number) => (page === 2 && region === 6 ? 'MANGA_TILE_FAILED' : ''),
    }),
    { page: 2, region: 6 },
    'same-page active failing strip 2:6 must be selected over healthy preferredTile 2:5',
  );

  // 5. Short chapter (maxScrollExtent = 2vp): partial scroll-back from 2vp -> 1vp must clear explicitContinuousPage.
  assert.equal(
    shouldClearMangaExplicitContinuousPage({
      firstVisiblePage: 0,
      lastVisiblePage: 1,
      explicitPage: 1,
      explicitScrollY: 2,
      yOffset: 1,
      isAtEnd: false,
      pendingAnchorRestore: false,
      maxScrollExtent: 2,
    }),
    true,
    'short chapter (1..4vp) partial scroll-back 2vp -> 1vp must clear explicitContinuousPage',
  );
  // Short chapter sub-pixel jitter (<= 0.2vp) must NOT falsely clear.
  assert.equal(
    shouldClearMangaExplicitContinuousPage({
      firstVisiblePage: 0,
      lastVisiblePage: 1,
      explicitPage: 1,
      explicitScrollY: 2,
      yOffset: 1.8,
      isAtEnd: false,
      pendingAnchorRestore: false,
      maxScrollExtent: 2,
    }),
    false,
    'sub-pixel layout jitter on short chapter must not prematurely clear explicitContinuousPage',
  );
  // Short chapter forward scroll 0vp -> 2vp at end must clear explicitContinuousPage = 0.
  assert.equal(
    shouldClearMangaExplicitContinuousPage({
      firstVisiblePage: 0,
      lastVisiblePage: 1,
      explicitPage: 0,
      explicitScrollY: 0,
      yOffset: 2,
      isAtEnd: true,
      pendingAnchorRestore: false,
      maxScrollExtent: 2,
    }),
    true,
    'short chapter scroll 0vp -> 2vp to end must clear explicitContinuousPage',
  );
  // Normal chapter (> 4vp) keeps 4vp jitter guard.
  assert.equal(
    shouldClearMangaExplicitContinuousPage({
      firstVisiblePage: 0,
      lastVisiblePage: 2,
      explicitPage: 1,
      explicitScrollY: 100,
      yOffset: 97,
      isAtEnd: false,
      pendingAnchorRestore: false,
      maxScrollExtent: undefined,
    }),
    false,
    'normal chapter <= 4vp layout drift must preserve explicitContinuousPage',
  );
});
