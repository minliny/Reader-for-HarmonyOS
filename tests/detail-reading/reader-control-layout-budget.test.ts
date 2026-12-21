import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ReaderControlGeometryHost,
  ReaderControlPanelLayoutGeometry,
  resolveReaderControlMoreSheetBudget,
  resolveReaderPanelControlMetrics,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { resolveReaderControlLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import {
  createReaderControlSessionState,
  enterReaderControlModule,
  openReaderControlSession,
  readerControlContentLocation,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import { bindReaderWindowMetricsSource } from '../../entry/src/main/ets/ui/foundation/ReaderWindowEnvironment.ts';
import {
  ReaderInsetsVp,
  ReaderRectVp,
  ReaderWindowMetricsSnapshot,
  createDefaultReaderWindowMetrics,
} from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import { readerBottomSheetBottomPadding, readerBottomSheetViewport } from '../../entry/src/main/ets/ui/layout/ReaderOverlayGeometry.ts';

let liveMetrics: ReaderWindowMetricsSnapshot = createDefaultReaderWindowMetrics();
bindReaderWindowMetricsSource((): ReaderWindowMetricsSnapshot => liveMetrics);

function makeMetrics(
  width: number,
  height: number,
  options?: {
    systemFontScale?: number;
    safeTop?: number;
    safeBottom?: number;
    statusBarHeight?: number;
  },
): ReaderWindowMetricsSnapshot {
  const safeTop = options?.safeTop ?? 0;
  const safeBottom = options?.safeBottom ?? 0;
  const statusBarHeight = options?.statusBarHeight ?? safeTop;
  return new ReaderWindowMetricsSnapshot(
    new ReaderRectVp(0, 0, width, height),
    new ReaderRectVp(0, 0, width, height),
    new ReaderInsetsVp(0, safeTop, 0, safeBottom),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    3,
    options?.systemFontScale ?? 1,
    1,
    true,
    statusBarHeight,
    new ReaderRectVp(0, 0, width, statusBarHeight),
  );
}

function makeGeometryHost(
  readWidth: () => number,
  readHeight: () => number,
  readExpanded: () => boolean,
  readDirectSheet?: () => boolean,
): ReaderControlGeometryHost {
  const session = openReaderControlSession(createReaderControlSessionState(), 0);
  return new ReaderControlGeometryHost(
    {
      width: readWidth,
      height: readHeight,
      expanded: readExpanded,
      directSheet: readDirectSheet,
      controlInputEnabled: (): boolean => true,
      motionSession: () => session,
    },
    {
      publishTemporaryLayer: (): void => {},
      publishTemporaryDismiss: (): void => {},
      publishTemporaryRetire: (): void => {},
    },
    {
      dismissFromBackdrop: (): void => {},
    },
  );
}

test('ReaderControlGeometryHost.layout() produces unified topBarWidth, dockWidth, directSheet fullPanelWidth, and 1.0x contentBudget across viewports', () => {
  const cases = [
    { width: 390, height: 844, expanded: false, topBarWidth: 364, dockWidth: 364, directWidth: 390, fixedWidth: 364 },
    { width: 427, height: 932, expanded: false, topBarWidth: 401, dockWidth: 364, directWidth: 427, fixedWidth: 1196 / 3 },
    { width: 590, height: 400, expanded: false, topBarWidth: 560, dockWidth: 364, directWidth: 590, fixedWidth: 364 },
    { width: 820, height: 844, expanded: true, topBarWidth: 702, dockWidth: 356, directWidth: 348, fixedWidth: 356 },
  ];
  let viewportWidth = 390;
  let viewportHeight = 844;
  let expanded = false;
  let directSheet = true;
  let revision = 0;
  const host = makeGeometryHost(
    (): number => viewportWidth,
    (): number => viewportHeight,
    (): boolean => expanded,
    (): boolean => directSheet,
  );

  try {
    for (const c of cases) {
      viewportWidth = c.width;
      viewportHeight = c.height;
      expanded = c.expanded;
      liveMetrics = makeMetrics(c.width, c.height);

      directSheet = true;
      const directLayout = host.layout(++revision);
      assert.equal(directLayout.topBarWidth, c.topBarWidth, `${c.width}x${c.height} direct topBarWidth`);
      assert.equal(directLayout.dockWidth, c.dockWidth, `${c.width}x${c.height} direct dockWidth`);
      assert.equal(directLayout.fullPanelWidth, c.directWidth, `${c.width}x${c.height} direct fullPanelWidth`);
      assert.equal(directLayout.contentBudget?.navigationHeightVp, 78);
      assert.equal(directLayout.contentBudget?.headerHeightVp, 30);

      directSheet = false;
      const fixedLayout = host.layout(++revision);
      assert.equal(fixedLayout.topBarWidth, c.topBarWidth, `${c.width}x${c.height} fixed topBarWidth`);
      assert.equal(fixedLayout.fullPanelWidth, c.fixedWidth, `${c.width}x${c.height} fixed fullPanelWidth`);
      assert.equal(fixedLayout.contentBudget?.navigationHeightVp, 78);
      assert.equal(fixedLayout.contentBudget?.headerHeightVp, 30);
    }
    viewportWidth = 390;
    viewportHeight = 844;
    expanded = false;
    directSheet = true;
    liveMetrics = makeMetrics(390, 844);
    const phone = host.layout(++revision);
    assert.equal(phone.quickPanelHeight, 330);
    assert.equal(phone.topBarHeight, 54);
    assert.equal(phone.topBarVisible, true);
  } finally {
    liveMetrics = createDefaultReaderWindowMetrics();
  }
});

test('ReaderControlGeometryHost.layout() scales topBarHeight, navigationHeightVp, and headerHeightVp at 2.0x systemFontScale', () => {
  const host = makeGeometryHost((): number => 390, (): number => 844, (): boolean => false);
  try {
    liveMetrics = makeMetrics(390, 844, { systemFontScale: 2.0 });
    const scaled = host.layout(10);
    assert.equal(scaled.topBarHeight, 82);
    assert.ok(scaled.topBarHeight > 54);
    assert.equal(scaled.contentBudget?.navigationHeightVp, 79);
    assert.equal(scaled.contentBudget?.headerHeightVp, 52);
    assert.equal(scaled.fullPanelTop, 109);
    assert.equal(scaled.fullPanelHeight, 715);
    assert.equal(scaled.quickPanelHeight, 330);
    assert.equal(scaled.contentBudget?.quickContentHeightVp, 330 - (25 + 10 + 79 + 25));
    assert.equal(scaled.contentBudget?.fullContentHeightVp, 715 - (19 + 52 + 8 + 13));
  } finally {
    liveMetrics = createDefaultReaderWindowMetrics();
  }
});

test('ReaderControlGeometryHost.layout() applies the short-window topBarVisible feasibility threshold consistently', () => {
  let width = 580;
  let height = 360;
  const host = makeGeometryHost((): number => width, (): number => height, (): boolean => false);
  try {
    // Under height - max(88, topBarTop + topBarHeight + 8) - max(20, dockBottomGap) >= 184:
    // At 580x360 with zero safe insets and 1.0x font scale: 360 - 88 - 20 = 252 >= 184.
    liveMetrics = makeMetrics(580, 360);
    const shortLandscape = host.layout(1);
    assert.equal(shortLandscape.topBarVisible, true);
    assert.equal(shortLandscape.fullPanelHeight, 252);

    // At 580x360 when system bars + 2.0x font scale push remaining height below 184 (360 - 144 - 34 = 182 < 184):
    liveMetrics = makeMetrics(580, 360, { systemFontScale: 2.0, safeTop: 44, safeBottom: 34 });
    const scaledShortWindow = host.layout(2);
    assert.equal(scaledShortWindow.topBarVisible, false);
    assert.equal(scaledShortWindow.fullPanelTop, 54);

    // At 580x280 with zero insets and 1.0x font scale: 280 - 88 - 20 = 172 < 184.
    height = 280;
    liveMetrics = makeMetrics(580, 280);
    const ultraShort = host.layout(3);
    assert.equal(ultraShort.topBarVisible, false);
    assert.equal(ultraShort.fullPanelTop, ultraShort.topBarTop);
    assert.equal(ultraShort.fullPanelHeight, 280 - 19 - 20);
  } finally {
    liveMetrics = createDefaultReaderWindowMetrics();
  }
});

test('directSheetContentEditingHeight() deducts safeBottom at most once for 0, 24, and 48vp', () => {
  const session = openReaderControlSession(createReaderControlSessionState(), 0);
  const directory = enterReaderControlModule(session, 'directory', 0);
  try {
    for (const safeBottom of [0, 24, 48]) {
      liveMetrics = makeMetrics(390, 844, { safeBottom });
      const layout = resolveReaderControlLayout(390, 844, false, liveMetrics, 0, undefined, true);
      const geometry = new ReaderControlPanelLayoutGeometry({
        layout: (): typeof layout => layout,
        visualVisibilityProgress: (): number => 1,
        visualExpansionProgress: (): number => 1,
        visualDirectSheet: (): boolean => true,
        controlPresented: (): boolean => true,
        directSheetEnabled: (): boolean => true,
        reduceMotion: (): boolean => false,
        dockAlignment: (): 'center' => 'center',
        directSheetTranslateY: (): number => 0,
        dockTranslateY: (): number => 0,
        editingOffset: (): number => 0,
        contentLocation: () => readerControlContentLocation(directory),
        baseContentLocation: () => readerControlContentLocation(session),
        rootScreenX: (): number => 0,
        rootScreenY: (): number => 0,
        nativeMotionActive: (): boolean => false,
        launchActive: (): boolean => false,
        launchFrame: () => assert.fail('unexpected launch frame'),
      });
      const expected = 844 * 0.78 - 70 - safeBottom;
      assert.ok(Math.abs(geometry.directSheetContentEditingHeight() - expected) < 0.001,
        `safeBottom=${safeBottom}: expected ${expected}, got ${geometry.directSheetContentEditingHeight()}`);
    }
  } finally {
    liveMetrics = createDefaultReaderWindowMetrics();
  }
});

test('resolveReaderControlMoreSheetBudget() keeps initial net slot dimensions within clipped ReaderBottomSheet bounds', () => {
  const scenarios = [
    { width: 390, height: 844, expanded: false, safeBottom: 0, scale: 1 },
    { width: 390, height: 844, expanded: false, safeBottom: 24, scale: 1 },
    { width: 390, height: 844, expanded: false, safeBottom: 48, scale: 2.0 },
    { width: 580, height: 360, expanded: false, safeBottom: 24, scale: 1 },
    { width: 820, height: 844, expanded: true, safeBottom: 24, scale: 2.0 },
  ];
  for (const s of scenarios) {
    const metrics = makeMetrics(s.width, s.height, { systemFontScale: s.scale, safeBottom: s.safeBottom });
    const layout = resolveReaderControlLayout(s.width, s.height, s.expanded, metrics, 0, undefined, true);
    const headerHeight = 10 + 4 + 7 + Math.max(44, Math.ceil(24 * s.scale));
    const contentBottomInset = 16;
    const budget = resolveReaderControlMoreSheetBudget(layout, metrics, headerHeight, contentBottomInset);
    const sheetVp = readerBottomSheetViewport(metrics);
    const clippedSheetHeight = Math.min(sheetVp.viewport.height, budget.maxSurfaceHeight);
    const bottomPadding = readerBottomSheetBottomPadding(sheetVp.bottomSafeInset, contentBottomInset);
    const clippedSlotHeight = Math.max(0, clippedSheetHeight - headerHeight - bottomPadding);
    const clippedSlotWidth = Math.min(sheetVp.viewport.width, budget.surfaceWidth);

    assert.ok(budget.initialNetWidth <= clippedSlotWidth - 32,
      `netWidth ${budget.initialNetWidth} > ${clippedSlotWidth - 32}`);
    assert.ok(budget.initialNetHeight <= Math.max(1, clippedSlotHeight),
      `netHeight ${budget.initialNetHeight} > ${clippedSlotHeight}`);
    assert.equal(budget.initialNetHeight, Math.max(1, clippedSlotHeight),
      `netHeight ${budget.initialNetHeight} must equal clippedSlotHeight ${clippedSlotHeight}`);
  }
});

test('ReaderControlPanelLayoutGeometry.dockBounds() stays synchronized across dockAlignment and editingOffset changes', () => {
  const session = openReaderControlSession(createReaderControlSessionState(), 0);
  try {
    liveMetrics = makeMetrics(820, 844);
    const layout = resolveReaderControlLayout(820, 844, true, liveMetrics, 0, undefined, true);
    let alignment: 'left' | 'center' | 'right' = 'center';
    let editingOffset = 0;
    const geometry = new ReaderControlPanelLayoutGeometry({
      layout: (): typeof layout => layout,
      visualVisibilityProgress: (): number => 1,
      visualExpansionProgress: (): number => 0,
      visualDirectSheet: (): boolean => false,
      controlPresented: (): boolean => true,
      directSheetEnabled: (): boolean => true,
      reduceMotion: (): boolean => false,
      dockAlignment: () => alignment,
      directSheetTranslateY: (): number => 0,
      dockTranslateY: (): number => 0,
      editingOffset: (): number => editingOffset,
      contentLocation: () => readerControlContentLocation(session),
      baseContentLocation: () => readerControlContentLocation(session),
      rootScreenX: (): number => 0,
      rootScreenY: (): number => 0,
      nativeMotionActive: (): boolean => false,
      launchActive: (): boolean => false,
      launchFrame: () => assert.fail('unexpected launch frame'),
    });

    const centerBounds = geometry.dockBounds(0);
    assert.equal(centerBounds.width, 356);
    assert.equal(centerBounds.x, (820 - 356) / 2);

    alignment = 'left';
    const leftBounds = geometry.dockBounds(0);
    assert.equal(leftBounds.x, layout.fullPanelLeftGap);

    alignment = 'right';
    const rightBounds = geometry.dockBounds(0);
    assert.equal(rightBounds.x, 820 - 356 - layout.fullPanelRightGap);

    editingOffset = -30;
    const liftedBounds = geometry.dockBounds(0);
    assert.equal(liftedBounds.y, rightBounds.y - 30);
    assert.equal(liftedBounds.x, rightBounds.x);
  } finally {
    liveMetrics = createDefaultReaderWindowMetrics();
  }
});

test('ReaderControlGeometryHost.layout() scales consistently across 390x844, 427x932, 590x400, 580x360 and font scales 1.0, 1.3, 1.6, 2.0', () => {
  const viewports = [
    { width: 390, height: 844, expanded: false },
    { width: 427, height: 932, expanded: false },
    { width: 590, height: 400, expanded: false },
    { width: 580, height: 360, expanded: false },
  ];
  const scales = [1.0, 1.3, 1.6, 2.0];
  let viewportWidth = 390;
  let viewportHeight = 844;
  let expanded = false;
  let revision = 0;
  const host = makeGeometryHost(
    (): number => viewportWidth,
    (): number => viewportHeight,
    (): boolean => expanded,
    (): boolean => false,
  );

  try {
    for (const vp of viewports) {
      viewportWidth = vp.width;
      viewportHeight = vp.height;
      expanded = vp.expanded;
      let prevNav = 0;
      let prevHeader = 0;
      let prevAuto = 0;
      let prevTopBar = 0;

      for (const scale of scales) {
        liveMetrics = makeMetrics(vp.width, vp.height, { systemFontScale: scale });
        const snap = host.layout(++revision);
        assert.ok(snap.contentBudget !== undefined, `${vp.width}x${vp.height}@${scale} must have contentBudget`);
        const budget = snap.contentBudget!;
        assert.ok(snap.topBarWidth > 0 && snap.topBarWidth <= vp.width);
        assert.ok(snap.dockWidth > 0 && snap.dockWidth <= vp.width);
        assert.ok(snap.fullPanelWidth > 0 && snap.fullPanelWidth <= vp.width);
        assert.ok(snap.topBarHeight >= prevTopBar, `${vp.width}x${vp.height}@${scale} topBarHeight monotonic`);
        assert.ok(budget.navigationHeightVp >= prevNav && budget.navigationHeightVp >= 78);
        assert.ok(budget.headerHeightVp >= prevHeader && budget.headerHeightVp >= 30);
        assert.ok(budget.brightnessAutoHeightVp >= prevAuto && budget.brightnessAutoHeightVp >= 20);
        assert.equal(budget.brightnessAutoWidthVp, budget.brightnessAutoHeightVp);
        assert.ok(budget.quickContentHeightVp >= 0 && budget.quickContentHeightVp <= snap.quickPanelHeight!);
        assert.ok(budget.fullContentHeightVp > 0 && budget.fullContentHeightVp <= snap.fullPanelHeight);
        if (vp.height <= 360 && scale >= 2.0) {
          assert.equal(snap.topBarVisible, true);
        }
        prevTopBar = snap.topBarHeight;
        prevNav = budget.navigationHeightVp;
        prevHeader = budget.headerHeightVp;
        prevAuto = budget.brightnessAutoHeightVp;
      }

      // With safe insets at 580x360 and 2.0x scale, topBarVisible flips cleanly to false.
      if (vp.width === 580 && vp.height === 360) {
        liveMetrics = makeMetrics(vp.width, vp.height, { systemFontScale: 2.0, safeTop: 44, safeBottom: 34 });
        const tight = host.layout(++revision);
        assert.equal(tight.topBarVisible, false);
        assert.equal(tight.fullPanelTop, tight.topBarTop);
      }
    }
  } finally {
    liveMetrics = createDefaultReaderWindowMetrics();
  }
});

test('settings quick-island budget at 390x844 @ 1.0x uses 192vp outer slot with >= 44vp touch targets inside Scroll', () => {
  const metrics = makeMetrics(390, 844, { systemFontScale: 1.0 });
  const layout = resolveReaderControlLayout(390, 844, false, metrics, 0, undefined, true);
  const quickViewportHeight = layout.contentBudget?.quickContentHeightVp ?? 0;
  assert.equal(quickViewportHeight, 192);

  const controls = resolveReaderPanelControlMetrics(1.0);
  assert.ok(controls.choiceTouchMinHeight >= 44);
  assert.ok(controls.switchRowMinHeight >= 44);
  assert.ok(controls.moreTouchMinHeight >= 44);

  // Single-card settings quick-island height breakdown at 1.0x (preserving >=44vp accessibility targets):
  // card vertical padding (4 + 4) + 3 gaps (3 * 2 = 6) + label (18) +
  // page-turn row (44) + 2 switch rows with divider (44 + 1 + 44) + more row (44).
  const settingsQuickContentHeight = 8 + 6 + 18 + controls.choiceTouchMinHeight +
    (2 * controls.switchRowMinHeight + 1) + controls.moreTouchMinHeight;
  // Scroll viewport sits inside the 1vp outer border (192vp net); content genuinely overflows by 17vp and scrolls cleanly.
  assert.ok(
    settingsQuickContentHeight > quickViewportHeight - 2,
    `expected settings quick-island (${settingsQuickContentHeight}vp) to scroll inside ${quickViewportHeight - 2}vp`,
  );
  assert.equal(settingsQuickContentHeight, 209);
});

test('expanded directSheet respects statusBarRect, interactive safe margins, and dockAlignment', () => {
  const session = openReaderControlSession(createReaderControlSessionState(), 0);
  const directory = enterReaderControlModule(session, 'directory', 0);
  try {
    const metrics = makeMetrics(900, 720, { safeTop: 10, safeBottom: 16 });
    metrics.statusBarRect = new ReaderRectVp(0, 6, 900, 28);
    metrics.statusBarHeight = 28;
    metrics.gestureInsets = new ReaderInsetsVp(18, 0, 24, 28);
    liveMetrics = metrics;

    const layout = resolveReaderControlLayout(900, 720, true, liveMetrics, 0, undefined, true);
    let alignment: 'left' | 'center' | 'right' = 'right';
    const geometry = new ReaderControlPanelLayoutGeometry({
      layout: (): typeof layout => layout,
      visualVisibilityProgress: (): number => 1,
      visualExpansionProgress: (): number => 1,
      visualDirectSheet: (): boolean => true,
      controlPresented: (): boolean => true,
      directSheetEnabled: (): boolean => true,
      reduceMotion: (): boolean => false,
      dockAlignment: () => alignment,
      directSheetTranslateY: (): number => 0,
      dockTranslateY: (): number => 0,
      editingOffset: (): number => 0,
      contentLocation: () => readerControlContentLocation(directory),
      baseContentLocation: () => readerControlContentLocation(session),
      rootScreenX: (): number => 0,
      rootScreenY: (): number => 0,
      nativeMotionActive: (): boolean => false,
      launchActive: (): boolean => false,
      launchFrame: () => assert.fail('unexpected launch frame'),
    });

    assert.equal(geometry.directSheetBottom(), 28);
    assert.equal(geometry.directSheetHeight(), 720 - 28 - (6 + 28));
    assert.equal(geometry.directSheetLeft(), 900 - layout.fullPanelWidth - 24);

    alignment = 'left';
    assert.equal(geometry.directSheetLeft(), 18);

    alignment = 'center';
    assert.equal(geometry.directSheetLeft(), (900 - layout.fullPanelWidth) / 2);
  } finally {
    liveMetrics = createDefaultReaderWindowMetrics();
  }
});
