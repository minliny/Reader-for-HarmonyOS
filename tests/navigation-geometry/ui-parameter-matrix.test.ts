import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READER_CONTROL_REGULAR_DOCK_HEIGHT, sampleReaderControlMotionComposition,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { ReaderPageSettlementTimeline } from '../../entry/src/main/ets/features/reading/application/ReadingPageTurnCoordinator.ts';
import { buildReaderSessionLaunchGeometry, sampleReaderSessionLaunch }
  from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchPresentation.ts';
import { readerSessionCapsuleColor } from '../../entry/src/main/ets/features/reading/ui/ReaderSessionCapsuleModel.ts';
import {
  createReaderTransientToastState,
  invokeReaderTransientAction,
  READER_FEEDBACK_ACTION_LONG_MS,
  READER_FEEDBACK_ACTION_MS,
  READER_FEEDBACK_BRIEF_MS,
  READER_FEEDBACK_DEDUPE_MS,
  READER_FEEDBACK_EXTENDED_MS,
  READER_TRANSIENT_HOST_STORAGE_KEY,
  READER_TRANSIENT_TOAST_STORAGE_KEY,
  ReaderTransientFeedback,
  registerReaderTransientHost,
  retireReaderTransientToast,
  unregisterReaderTransientHost,
  type ReaderTransientToastState,
}
  from '../../entry/src/main/ets/ui/feedback/ReaderTransientFeedback.ts';
import { readerAvailableWindowHeight, readerDynamicSurfaceWidth, readerExpandedVerticalTouchBounds, readerReadableFontScale, readerScaledBarHeight,
  readerScaledControlHeight, readerSurfaceMaxHeight } from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import { ReaderInsetsVp, ReaderRectVp, ReaderWindowMetricsSnapshot,
  readerStableContentSafeTop, readerStableInteractiveSafeBottom, readerStableInteractiveSafeTop }
  from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import { readerAppColor } from '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';
import { readerIsExpandedWidth, readerWidthClass } from '../../entry/src/main/ets/ui/foundation/ReaderWidthClass.ts';
import { readerFrameStyle, type ReaderFooterMode } from '../../entry/src/main/ets/ui/layout/ReaderFrameStyle.ts';
import { applyReaderPageChromeFooter, isReaderSolidFooterMode, readerActionTrayViewportHeight,
  readerTrayBorder, readerTrayScrollLimit, readerTrayMeasuredHeight } from '../../entry/src/main/ets/ui/layout/ReaderPageGeometry.ts';
import { readerExpandedLayout } from '../../entry/src/main/ets/ui/layout/ReaderLayoutCapability.ts';
import { ReaderPageGeometry, ReaderPageGeometryInput, resolveReaderPageGeometry } from '../../entry/src/main/ets/ui/layout/ReaderPageGeometry.ts';
import { readerFloatingBarBottomInset, readerFloatingTabOccupiedHeight } from
  '../../entry/src/main/ets/ui/layout/ReaderFloatingBarMetrics.ts';
import { readerStandardPageContentEndInset, readerStandardPageResolvedContentEndInset }
  from '../../entry/src/main/ets/ui/layout/ReaderPageShell.ts';
import { captureDownloadScroll, downloadScrollLayoutKey, downloadScrollRestoreDelta }
  from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts';
import { readerScrollBottomPadding, readerScrollDistanceFromTop, readerScrollEndOffset, readerScrollHeaderScrolled,
  readerScrollLayout, readerScrollRawOffsetForDistance, readerScrollStartOffset, readerScrollTopPadding,
  readerFloatingFooterVeilPaint, readerHomeScrollRestore, readerTopFadeProgress,
  readerTopGradientBlurOptions, readerTopPaperVeilStops }
  from '../../entry/src/main/ets/ui/layout/ReaderScrollLayout.ts';
import { resolveReaderCustomSurfacePaint, type ReaderSurfaceMaterialRole } from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';

function approx(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) <= 1e-6, `expected ${expected}, received ${actual}`);
}

function expectFiniteFrame(value: object, path: string): void {
  for (const [key, item] of Object.entries(value)) {
    const member = `${path}.${key}`;
    if (typeof item === 'number') assert.ok(Number.isFinite(item), `${member} must be finite`);
    else if (item !== null && typeof item === 'object') expectFiniteFrame(item, member);
  }
}

function windowMetrics(width: number, height: number = 844, safeTop: number = 32, safeBottom: number = 20): ReaderWindowMetricsSnapshot {
  const window = new ReaderRectVp(0, 0, width, height);
  return new ReaderWindowMetricsSnapshot(window, window, new ReaderInsetsVp(0, safeTop, 0, safeBottom));
}

test('ordinary footer coordinates and scroll tail agree on the first frame and after system bars return', () => {
  const readingToDetail = windowMetrics(320, 710, 32, 0);
  readingToDetail.stableSafeBottom = 32;
  const steadyDetail = windowMetrics(320, 710, 32, 32);
  for (const metrics of [readingToDetail, steadyDetail]) {
    const detail = new ReaderPageGeometryInput(metrics);
    detail.footerHeight = 68;
    detail.footerBottom = readerFloatingBarBottomInset(metrics, 0) + 12;
    detail.contentEndInset = detail.footerHeight + detail.footerBottom + 24;
    const geometry = resolveReaderPageGeometry(detail);
    assert.equal(geometry.footer.top, 598);
    assert.equal(geometry.content.endInset, 136);
    const measuredTabs = readerFloatingTabOccupiedHeight(metrics);
    assert.equal(measuredTabs, 90);
    assert.equal(readerStandardPageContentEndInset('settingsHome', metrics), 106);
    assert.equal(readerStandardPageContentEndInset('settingsHome', metrics, measuredTabs), 106);
  }
});

test('the floating footer veil is opt-in and needs a valid floating footer height', () => {
  const input = new ReaderPageGeometryInput(windowMetrics(390));
  input.footerSafeBottom = 20;
  const disabled = { height: 0, colors: [] };
  for (const mode of ['floating', 'floatingActionBar', 'solid'] as const) {
    applyReaderPageChromeFooter(input, mode, 44);
    const footer = resolveReaderPageGeometry(input).footer;
    assert.deepEqual(readerFloatingFooterVeilPaint(footer, 'day'), disabled);
    assert.deepEqual(readerFloatingFooterVeilPaint(footer, 'day', false), disabled);
    assert.equal(readerFloatingFooterVeilPaint(footer, 'day', true).height, mode === 'solid' ? 0 : 88);
  }
  applyReaderPageChromeFooter(input, 'floating', 44);
  const footer = resolveReaderPageGeometry(input).footer;
  for (const invalidHeight of [0, -1, NaN, Infinity]) {
    footer.height = invalidHeight;
    assert.deepEqual(readerFloatingFooterVeilPaint(footer, 'day', true), disabled);
  }
});

test('the paper veil fades across the dock and safe area without taking any scroll clearance', () => {
  const input = new ReaderPageGeometryInput(windowMetrics(390));
  input.footerSafeBottom = 20;
  applyReaderPageChromeFooter(input, 'floating', 44);
  const geometry = resolveReaderPageGeometry(input);
  for (const [scheme, alphaStops] of [
    ['day', ['#00', '#47', '#94', '#C2', '#E0']],
    ['night', ['#00', '#57', '#A8', '#D1', '#EB']],
  ] as const) {
    const paint = readerFloatingFooterVeilPaint(geometry.footer, scheme, true);
    const paper = readerAppColor('TOK_PAPER', scheme).slice(-6);
    assert.equal(paint.height, 88);
    assert.deepEqual(paint.colors, [
      [alphaStops[0] + paper, 0],
      [alphaStops[1] + paper, 24 / 88],
      [alphaStops[2] + paper, 46 / 88],
      [alphaStops[3] + paper, 68 / 88],
      [alphaStops[4] + paper, 1],
    ]);
  }
  assert.equal(geometry.footer.height, 44);
  assert.equal(geometry.footer.top, 780);
  assert.equal(geometry.content.endInset, 64);
  assert.equal(geometry.content.nativeEndInset, 0);
  assert.equal(readerScrollBottomPadding(readerScrollLayout(geometry)), 64);
});

test('ordinary top coordinates and available height agree on the first frame from reading and after the status bar returns', () => {
  const readingToBookshelf = windowMetrics(390, 844, 0, 0);
  readingToBookshelf.stableVisualSafeTop = 42;
  readingToBookshelf.stableSafeTop = 42;
  const steadyBookshelf = windowMetrics(390, 844, 42, 28);
  for (const metrics of [readingToBookshelf, steadyBookshelf]) {
    assert.equal(readerStableContentSafeTop(metrics), 42);
    assert.equal(readerStableInteractiveSafeTop(metrics), 42);
    assert.equal(readerAvailableWindowHeight(metrics, 0), 802);
  }
});

test('equal outer widths can resolve different list row widths as the pane moves past a cutout', () => {
  const window = new ReaderRectVp(0, 0, 900, 800);
  const metrics = new ReaderWindowMetricsSnapshot(window, window, new ReaderInsetsVp(0, 24, 0, 0),
    new ReaderInsetsVp(30, 0, 0, 0));
  const page = new ReaderPageGeometryInput(metrics);
  page.viewportWidth = 400;
  page.contentHorizontalPadding = 12;
  page.originX = 0;
  const atCutout = resolveReaderPageGeometry(page).content.frame.width;
  page.originX = 30;
  const clearOfCutout = resolveReaderPageGeometry(page).content.frame.width;
  assert.equal(atCutout, 358);
  assert.equal(clearOfCutout, 376);
});

const linear = (progress: number): number => progress;

test('both reader capsule actors keep their original theme roles and explicit paint overrides', () => {
  for (const scheme of ['day', 'night']) {
    assert.equal(readerSessionCapsuleColor('surface', scheme), readerAppColor('app.sessionCapsule.surface', scheme));
    assert.equal(readerSessionCapsuleColor('border', scheme), readerAppColor('app.sessionCapsule.border', scheme));
    assert.equal(readerSessionCapsuleColor('ink', scheme), readerAppColor('app.sessionCapsule.ink', scheme));
    assert.equal(readerSessionCapsuleColor('primary', scheme), readerAppColor('TOK_READ_PRIMARY', scheme));
    assert.equal(readerSessionCapsuleColor('onPrimary', scheme), readerAppColor('app.sessionCapsule.onPrimary', scheme));
    for (const role of ['surface', 'border', 'ink', 'primary', 'onPrimary'] as const) {
      assert.equal(readerSessionCapsuleColor(role, scheme, '#FFAABBCC'), '#FFAABBCC');
    }
  }
});

test('the width class switches at 600vp and treats unknown widths as compact', () => {
  assert.equal(readerWidthClass(0), 'compact');
  assert.equal(readerWidthClass(320), 'compact');
  assert.equal(readerWidthClass(599), 'compact');
  assert.equal(readerWidthClass(600), 'expanded');
  assert.equal(readerWidthClass(800), 'expanded');
  assert.equal(readerIsExpandedWidth(Number.NaN), false);
});

test('window metrics admit the expanded layout at 600vp', () => {
  assert.equal(readerExpandedLayout(windowMetrics(599)), false);
  assert.equal(readerExpandedLayout(windowMetrics(600)), true);
  assert.equal(readerExpandedLayout(windowMetrics(1024, 768)), true);
  assert.equal(readerExpandedLayout(windowMetrics(Number.NaN)), false);
});

test('controls and bars scale up to accommodate readable text', () => {
  assert.equal(readerReadableFontScale(0.8), 1);
  assert.equal(readerReadableFontScale(1.5), 1.5);
  assert.equal(readerReadableFontScale(Number.NaN), 1);
  assert.equal(readerScaledControlHeight(44, 20, 1), 44);
  assert.equal(readerScaledControlHeight(44, 20, 1.5), 54);
  assert.equal(readerScaledControlHeight(44, 20, 2), 64);
  assert.equal(readerScaledControlHeight(44, 20, 0.8), 44);
  assert.equal(readerScaledBarHeight(58, 19.5, 2, 6), 58);
  assert.equal(readerScaledBarHeight(58, 19.5, 3, 6), 71);
});

test('the measured keyboard-resized page takes priority over the safe viewport fallback', () => {
  const phone = windowMetrics(390, 844, 32, 20);
  assert.equal(readerAvailableWindowHeight(phone, 0), 812);
  assert.equal(readerAvailableWindowHeight(phone, 700), 700, 'keyboard-resized measured page wins');
  assert.equal(readerAvailableWindowHeight(phone, -1), 812);
  assert.equal(readerAvailableWindowHeight(phone, Number.NaN), 812);
});

test('the resolved surface stays within its available width and height budgets', () => {
  assert.equal(readerSurfaceMaxHeight(812, 200), 612);
  assert.equal(readerSurfaceMaxHeight(200, 320), 0, 'reserved content cannot expand the available height');
  assert.equal(readerSurfaceMaxHeight(100, 200), 0);
  assert.equal(readerSurfaceMaxHeight(Number.NaN, 20), 0);
  assert.equal(readerDynamicSurfaceWidth(640, 390), 390);
  assert.equal(readerDynamicSurfaceWidth(640, 800), 640);
  assert.equal(readerDynamicSurfaceWidth(640, 200), 200, 'the available width is a hard boundary');
  assert.equal(readerDynamicSurfaceWidth(Number.NaN, 390), 0);
});

test('scroll padding and content offsets consume the same insets without double counting', () => {
  const geometry = new ReaderPageGeometry();
  geometry.content.startInset = 98;
  geometry.content.endInset = 66;
  const padding = readerScrollLayout(geometry);
  assert.equal(padding.mode, 'padding');
  assert.equal(padding.startInset, 98);
  assert.equal(padding.endInset, 66);
  assert.equal(readerScrollTopPadding(padding), 98);
  assert.equal(readerScrollBottomPadding(padding), 66);
  assert.equal(readerScrollStartOffset(padding), 0);
  assert.equal(readerScrollEndOffset(padding), 0);
  const offset = readerScrollLayout(geometry, { mode: 'contentOffset', extraEndInset: 10 });
  assert.equal(offset.mode, 'contentOffset');
  assert.equal(offset.endInset, 76);
  assert.equal(readerScrollTopPadding(offset), 0);
  assert.equal(readerScrollBottomPadding(offset), 0);
  assert.equal(readerScrollStartOffset(offset), 98);
  assert.equal(readerScrollEndOffset(offset), 76);
});

test('list scroll distance and header state use the inset-adjusted top', () => {
  const inset = 96;
  assert.equal(readerScrollDistanceFromTop(-inset, inset), 0);
  assert.equal(readerScrollDistanceFromTop(-inset - 3, inset), -3);
  assert.equal(readerScrollDistanceFromTop(0, inset), inset);
  assert.equal(readerScrollDistanceFromTop(undefined, inset), 0);
  assert.equal(readerScrollDistanceFromTop(Number.NaN, inset), 0);
  assert.equal(readerScrollHeaderScrolled(-inset, inset), false);
  assert.equal(readerScrollHeaderScrolled(-inset + 4, inset), false);
  assert.equal(readerScrollHeaderScrolled(-inset + 5, inset), true);
  assert.equal(readerScrollHeaderScrolled(-inset + 5, inset, 10), false);
  assert.equal(readerScrollHeaderScrolled(undefined, inset, 4, 1), true);
  assert.equal(readerScrollHeaderScrolled(undefined, inset, 4, 0), false);
});

test('saved list distance restores signed offsets and survives a changing inset', () => {
  const inset = 96;
  const resizedInset = 120;
  for (const raw of [-inset, -70, 0, 20]) {
    const saved = Math.max(0, readerScrollDistanceFromTop(raw, inset));
    assert.equal(readerScrollRawOffsetForDistance(saved, inset), raw);
    const restored = readerScrollRawOffsetForDistance(saved, resizedInset);
    assert.equal(readerScrollDistanceFromTop(restored, resizedInset), saved);
  }
});

test('download restoration uses the saved distance only for nonempty rows in the same layout', () => {
  const layout = downloadScrollLayoutKey(400, 1, false, true);
  const narrower = downloadScrollLayoutKey(350, 1, false, true);
  const defaultSort = downloadScrollLayoutKey(400, 1, false, false);
  const inset = 80;
  const updatedInset = 100;
  for (const raw of [-50, 0, 30]) {
    const saved = captureDownloadScroll(raw, inset, layout, 12);
    assert.ok(saved);
    const currentRaw = 5;
    const delta = downloadScrollRestoreDelta(saved, currentRaw, updatedInset, layout, 12);
    assert.equal(delta, raw + inset - updatedInset - currentRaw);
    assert.equal(downloadScrollRestoreDelta(saved, currentRaw, updatedInset, narrower, 12), undefined);
    assert.equal(downloadScrollRestoreDelta(saved, currentRaw, updatedInset, defaultSort, 12), undefined);
    assert.equal(downloadScrollRestoreDelta(saved, currentRaw, updatedInset, layout, 0), undefined);
  }
  const atTop = captureDownloadScroll(-inset, inset, layout, 12);
  assert.ok(atTop);
  assert.equal(downloadScrollRestoreDelta(atTop, 5, updatedInset, layout, 12), undefined);
  assert.equal(captureDownloadScroll(30, inset, layout, 0)?.distance, 0);
  assert.equal(captureDownloadScroll(30, inset, '', 12), undefined);
});

test('frame defaults clip solid footers and preserve explicit reading safe-area settings', () => {
  const style = readerFrameStyle({
    backgroundColor: '#fffdf8', headerBackground: '#eee9df', headerTransparent: true,
    footerBackground: '#fffdf8', footerSolid: true,
  });
  assert.equal(style.alignment, 'topStart');
  assert.equal(style.safeArea, 'none');
  assert.equal(style.clip, true);
  assert.equal(style.header.transparent, true);
  assert.equal(style.header.clip, false);
  assert.equal(style.footer.solid, true);
  assert.equal(style.footer.clip, true);
  const reading = readerFrameStyle({
    backgroundColor: '#1c1e1a', clip: false, alignment: 'top', safeArea: 'systemCutoutAll',
    headerBackground: '#1c1e1a', headerTransparent: true, footerBackground: '#1c1e1a',
  });
  assert.equal(reading.clip, false);
  assert.equal(reading.alignment, 'top');
  assert.equal(reading.safeArea, 'systemCutoutAll');
});

test('page settlement finishes at its destination within its movement duration', () => {
  const normal = new ReaderPageSettlementTimeline(0, 100, 390, 0, 0);
  assert.ok(normal.durationMs > 80 && normal.durationMs < 320);
  assert.equal(normal.position(0), 0);
  assert.equal(normal.position(normal.durationMs), 100);
  assert.equal(normal.finished(normal.durationMs), true);
  assert.equal(new ReaderPageSettlementTimeline(0, 0, 390, 0, 0).durationMs, 0);
  assert.equal(new ReaderPageSettlementTimeline(0, 100, 390, 0, 0, true).durationMs, 30);
  assert.equal(new ReaderPageSettlementTimeline(0, 1000, 1, 0, 0).durationMs, 320);
});

test('the reading session launch releases its controls and source before settling in 500ms', () => {
  const geometry = buildReaderSessionLaunchGeometry({
    source: {
      kind: 'quickAutoPage', left: 20, top: 300, width: 286, height: 196, revision: 1,
      actorId: 'matrix-source', visibleLeft: 0, visibleTop: 0, visibleRight: 286,
      visibleBottom: 196, cornerRadius: 8,
    },
    targetLeft: 10, targetTop: 20, capsuleWidth: 96,
    topBarExitDistance: 52, dockExitDistance: 348.557,
  });
  assert.ok(geometry);
  const curves = { flight: linear, controlsExit: linear, expand: linear, easeOut: linear };
  const sample = (timeMs: number, reducedMotion: boolean = false) => sampleReaderSessionLaunch(timeMs, geometry, curves, reducedMotion);

  const start = sample(0);
  assert.equal(start.phase, 'flight');
  assert.equal(start.finished, false);
  assert.equal(start.settled, false);
  assert.equal(start.sourceNeeded, true);
  assert.equal(start.controlsPresented, true);
  assert.equal(start.flight, 0);
  assert.equal(start.expansion, 0);
  assert.equal(start.leadingOpacity, 0);
  assert.equal(start.pauseOpacity, 0);
  assert.deepEqual([start.proxyLeft, start.proxyTop, start.proxyWidth, start.proxyHeight], [20, 300, 286, 196]);
  assert.equal(start.sharpOpacity, 1);
  assert.equal(start.canonicalSurfaceOpacity, 0);
  expectFiniteFrame(start, 'launch.start');

  const controlsTail = sample(199);
  assert.equal(controlsTail.phase, 'flight');
  assert.equal(controlsTail.controlsPresented, true);
  assert.equal(controlsTail.sourceNeeded, true);

  const controlsReleased = sample(200);
  assert.equal(controlsReleased.phase, 'flight');
  assert.equal(controlsReleased.controlsPresented, false);
  assert.equal(controlsReleased.sourceNeeded, true);

  const preHandoff = sample(279);
  assert.equal(preHandoff.phase, 'flight');
  assert.equal(preHandoff.expansion, 0);
  assert.equal(preHandoff.controlsPresented, false);
  assert.equal(preHandoff.sourceNeeded, true);
  assert.equal(preHandoff.pauseOpacity, 0);

  const dot = sample(280);
  assert.equal(dot.phase, 'dot');
  assert.equal(dot.controlsPresented, false);
  assert.equal(dot.sourceNeeded, false);
  assert.equal(dot.flight, 1);
  assert.equal(dot.expansion, 0);
  assert.equal(dot.pauseOpacity, 0);
  assert.deepEqual([dot.proxyLeft, dot.proxyTop, dot.proxyWidth, dot.proxyHeight], [82, 20, 24, 24]);
  assert.equal(dot.finished, false);

  const expandStart = sample(340);
  assert.equal(expandStart.phase, 'expand');
  assert.equal(expandStart.leadingOpacity, 1);
  assert.equal(expandStart.pauseOpacity, 1);
  assert.equal(expandStart.expansion, 0);
  assert.deepEqual([expandStart.proxyLeft, expandStart.proxyTop, expandStart.proxyWidth, expandStart.proxyHeight], [82, 20, 24, 24]);

  const midExpand = sample(420);
  assert.equal(midExpand.phase, 'expand');
  assert.equal(midExpand.flight, 1);
  assert.ok(midExpand.expansion > 0 && midExpand.expansion < 1);
  assert.ok(Math.abs((midExpand.proxyLeft + midExpand.proxyWidth) - (10 + 96)) < 1e-6);
  assert.equal(sample(499).settled, false);

  const end = sample(500);
  assert.equal(end.phase, 'settled');
  assert.equal(end.finished, true);
  assert.equal(end.settled, true);
  assert.equal(end.sourceNeeded, false);
  assert.equal(end.controlsPresented, false);
  assert.equal(end.flight, 1);
  assert.equal(end.expansion, 1);
  assert.equal(end.leadingOpacity, 1);
  assert.deepEqual([end.proxyLeft, end.proxyTop, end.proxyWidth, end.proxyHeight], [10, 20, 96, 24]);
  assert.equal(end.footerTranslateX, 0);
  expectFiniteFrame(end, 'launch.end');

  assert.deepEqual(sample(600), end, 'once settled, the sample stays at the final pose');
  assert.deepEqual(sample(0, true), end, 'reduced motion uses the same final pose immediately');
});

test('control expansion moves the brightness rail offscreen and hides it in full mode', () => {
  assert.equal(READER_CONTROL_REGULAR_DOCK_HEIGHT, 330);
  const bounds = { width: 390, fullHeight: 736, quickHeight: READER_CONTROL_REGULAR_DOCK_HEIGHT, bottomGap: 0 };
  const quick = sampleReaderControlMotionComposition(
    { expansionProgress: 0, visibilityProgress: 1 }, bounds);
  const full = sampleReaderControlMotionComposition(
    { expansionProgress: 1, visibilityProgress: 1 }, bounds);
  const half = sampleReaderControlMotionComposition(
    { expansionProgress: 0.5, visibilityProgress: 1 }, bounds);

  assert.equal(quick.shell.y, 406);
  assert.equal(quick.content.height, 190);
  assert.equal(quick.content.width, 316);
  assert.equal(quick.content.y, 435);
  assert.equal(quick.contentSurface.y, 463);
  assert.equal(quick.contentSurface.height, 666);
  assert.equal(quick.navigation.y, 645);
  assert.equal(quick.navigation.opacity, 1);
  assert.equal(quick.brightness.width, 38);
  approx(bounds.width - quick.brightness.x - quick.brightness.width, 13);
  assert.equal(quick.brightness.y, 435);

  assert.equal(full.shell.y, 0);
  assert.equal(full.content.height, 666);
  assert.equal(full.content.width, 364);
  assert.equal(full.content.y, 57);
  assert.equal(full.navigation.y, 665);
  assert.equal(full.navigation.opacity, 0);
  assert.equal(full.brightness.x, bounds.width);
  assert.equal(full.brightness.y, 29, 'brightness rail keeps its fixed full-content top');
  assert.equal(full.brightness.opacity, 0);
  assert.equal(half.content.height, 428);
  assert.ok(half.content.y > full.content.y && half.content.y < quick.content.y);
  expectFiniteFrame(quick, 'control.quick');
  expectFiniteFrame(full, 'control.full');
  expectFiniteFrame(half, 'control.half');

  const hidden = sampleReaderControlMotionComposition(
    { expansionProgress: 0, visibilityProgress: 0 }, bounds);
  assert.equal(hidden.topBar.translateY, -8);
  assert.equal(hidden.dock.translateY, 18);
  assert.equal(hidden.topBar.opacity, 0);
  assert.equal(hidden.dock.opacity, 0);
});


test('transient feedback uses the brief duration by default and keeps its dedupe window', () => {
  assert.equal(READER_FEEDBACK_BRIEF_MS, 2000);
  assert.equal(READER_FEEDBACK_EXTENDED_MS, 2200);
  assert.equal(READER_FEEDBACK_ACTION_MS, 5000);
  assert.equal(READER_FEEDBACK_ACTION_LONG_MS, 6000);
  assert.equal(READER_FEEDBACK_DEDUPE_MS, 2000);
  assert.equal(createReaderTransientToastState().duration, READER_FEEDBACK_BRIEF_MS);
});

test('transient feedback action registration fires once for active host/generation and retires stale callbacks', () => {
  const store = new Map<string, unknown>();
  const globalObj = globalThis as Record<string, unknown>;
  const prevAppStorage = globalObj['AppStorage'];
  globalObj['AppStorage'] = {
    get: (key: string) => store.get(key),
    setOrCreate: (key: string, value: unknown) => { store.set(key, value); },
  };
  let hostId = -1;
  try {
    store.set('readerAppForeground', true);
    hostId = registerReaderTransientHost(20);
    const feedback = new ReaderTransientFeedback();
    let undoCalls = 0;
    const shown = feedback.show(
      () => ({}),
      {
        message: '已禁用 3 个书源',
        tone: 'success',
        mark: '✓',
        key: 'disable-3',
        action: {
          label: '撤销',
          onAction: () => {
            undoCalls += 1;
            feedback.show(() => ({}), { message: '已恢复启用 3 个书源', tone: 'success', key: 'undo-3' }, () => true);
          },
        },
      },
      () => true,
    );
    assert.equal(shown, true);
    const first = store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as ReaderTransientToastState;
    assert.equal(first.visible, true);
    assert.equal(first.duration, READER_FEEDBACK_ACTION_MS);
    assert.equal(first.actionLabel, '撤销');
    assert.equal(first.mark, '✓');

    // Wrong host or stale generation is rejected without firing.
    assert.equal(invokeReaderTransientAction(first.generation + 1, hostId), false);
    assert.equal(invokeReaderTransientAction(first.generation, hostId + 99), false);
    assert.equal(undoCalls, 0);

    // Valid click fires once, retires first generation, and allows follow-up toast to stay visible.
    assert.equal(invokeReaderTransientAction(first.generation, hostId), true);
    assert.equal(undoCalls, 1);
    assert.equal(invokeReaderTransientAction(first.generation, hostId), false);
    const followUp = store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as ReaderTransientToastState;
    assert.equal(followUp.visible, true);
    assert.equal(followUp.message, '已恢复启用 3 个书源');
    assert.equal(followUp.actionLabel, '');
    assert.ok(followUp.generation > first.generation);

    // Retiring/resetting clears action registration so stale callback cannot fire later.
    let staleCalls = 0;
    feedback.show(
      () => ({}),
      { message: 'test retire', key: 'test-retire', action: { label: '重试', onAction: () => { staleCalls += 1; } } },
      () => true,
    );
    const retiredTarget = store.get(READER_TRANSIENT_TOAST_STORAGE_KEY) as ReaderTransientToastState;
    retireReaderTransientToast(retiredTarget.generation);
    assert.equal(invokeReaderTransientAction(retiredTarget.generation, hostId), false);
    assert.equal(staleCalls, 0);
    assert.equal(store.get(READER_TRANSIENT_HOST_STORAGE_KEY), hostId);
  } finally {
    if (hostId > 0) unregisterReaderTransientHost(hostId);
    if (prevAppStorage === undefined) delete globalObj['AppStorage'];
    else globalObj['AppStorage'] = prevAppStorage;
  }
});

test('solid footerSurface reserves clearance in nativeEndInset without double-deducting content.endInset', () => {
  const input = new ReaderPageGeometryInput();
  input.viewportWidth = 390;
  input.viewportHeight = 844;
  input.footerHeight = 56;
  input.footerBottom = 16;
  input.footerSurface = 'solid';
  input.contentEndInset = 48;
  const solid = resolveReaderPageGeometry(input);
  assert.equal(solid.content.nativeEndInset, 72);
  assert.equal(solid.content.endInset, 0);

  input.footerSurface = 'transparent';
  input.contentEndInset = 72;
  const floating = resolveReaderPageGeometry(input);
  assert.equal(floating.content.nativeEndInset, 0);
  assert.equal(floating.content.endInset, 72);
});

test('three-state ReaderFooterMode enforces single-source solid vs floating/floatingActionBar geometry and frame style', () => {
  for (const mode of ['floating', 'floatingActionBar', 'solid'] as const) {
    const input = new ReaderPageGeometryInput();
    input.viewportWidth = 390;
    input.viewportHeight = 844;
    input.footerSafeBottom = 16;
    applyReaderPageChromeFooter(input, mode, 56, 20);
    const geometry = resolveReaderPageGeometry(input);
    const frame = readerFrameStyle({
      backgroundColor: '#FFFDF8',
      headerBackground: '#FFFDF8',
      headerTransparent: true,
      footerBackground: '#FFFDF8',
      footerMode: mode,
      footerTopBorderColor: '#11223344',
    });
    assert.equal(frame.footer.mode, mode);
    assert.equal(geometry.footer.mode, mode);
    assert.equal(geometry.footer.safeBottom, 16);
    assert.equal(geometry.footer.keyboardLift, 0);
    if (isReaderSolidFooterMode(mode)) {
      assert.equal(input.footerSurface, 'solid');
      assert.equal(geometry.content.nativeEndInset, 72);
      assert.equal(geometry.content.endInset, 0);
      assert.equal(frame.footer.solid, true);
      assert.equal(frame.footer.clip, true);
      assert.equal(frame.footer.topBorderColor, '#11223344');
    } else {
      assert.equal(input.footerSurface, 'transparent');
      assert.equal(geometry.content.nativeEndInset, 0);
      assert.equal(geometry.content.endInset, 92);
      assert.equal(frame.footer.solid, false);
      assert.equal(frame.footer.clip, false);
      assert.equal(frame.footer.topBorderColor, '');
    }
  }
});

test('every standard-page variant keeps max(authored bottom, measured footer reserve) unless the footer is solid', () => {
  const metrics = windowMetrics(390, 844, 32, 28);
  const variants = ['management', 'settings', 'tools', 'sync', 'sourceManagement', 'settingsHome', 'settingsGeneral'] as const;
  const modes = ['floating', 'floatingActionBar', 'solid'] as const;
  for (const variant of variants) {
    for (const mode of modes) {
      for (const footerHeight of [0, 56, 120]) {
        const reserved = mode === 'solid' ? 0 :
          footerHeight + (mode === 'floatingActionBar' ? readerStableInteractiveSafeBottom(metrics) : 0);
        const actual = readerStandardPageResolvedContentEndInset(variant, metrics, mode, footerHeight, reserved);
        if (mode === 'solid') {
          assert.equal(actual, 0, `${variant}/${mode} must use nativeEndInset`);
        } else {
          assert.equal(actual, Math.max(readerStandardPageContentEndInset(variant, metrics, footerHeight), reserved),
            `${variant}/${mode}/${footerHeight} must preserve both budgets`);
          assert.ok(actual >= readerStandardPageContentEndInset(variant, metrics, footerHeight));
          assert.ok(actual >= reserved);
        }
      }
    }
    assert.equal(readerStandardPageResolvedContentEndInset(variant, metrics, 'floating', 56, 200, 48), 48,
      `${variant} must honor an explicit contentEndInset`);
  }
});

test('action tray bounds wrap independently of the last measurement, even in landscape with a lifted keyboard', () => {
  for (const scale of [1, 1.6, 1.8, 2]) {
    const input = new ReaderPageGeometryInput();
    input.viewportWidth = 320;
    input.viewportHeight = 360;
    input.headerHeight = readerScaledControlHeight(52, 24, scale);
    input.contentGap = 8;
    input.footerSafeBottom = 24;
    for (const keyboard of [0, 100, 240, 360]) {
      input.footerKeyboardLift = keyboard;
      const bottom = Math.max(24, keyboard);
      const available = Math.max(0, 360 - input.headerHeight - 8 - bottom);
      applyReaderPageChromeFooter(input, 'floatingActionBar', 0);
      const budget = resolveReaderPageGeometry(input).footer.actionViewportHeight;
      assert.ok(budget <= available);
      if (available >= 90) assert.ok(readerTrayScrollLimit(budget) >= 44 && available - budget >= 44);
      applyReaderPageChromeFooter(input, 'floatingActionBar', 4 * readerScaledControlHeight(44, 20, scale));
      const wrapped = resolveReaderPageGeometry(input);
      assert.equal(wrapped.footer.actionViewportHeight, budget);
      assert.equal(wrapped.footer.bottom, bottom);
      applyReaderPageChromeFooter(input, 'floating', 56);
      assert.equal(resolveReaderPageGeometry(input).footer.actionViewportHeight, 0);
    }
  }
});

test('the tray measurement limit tracks same-width resizes and late header receipts independently of its own height', () => {
  const input = new ReaderPageGeometryInput(windowMetrics(320, 640));
  input.viewportWidth = 320;
  input.footerSafeBottom = 24;
  input.headerTop = 8;
  input.contentGap = 8;
  for (const [height, header, expected] of [[360, 44, 138], [640, 44, 278], [640, 68, 266], [108, 68, 0], [360, 44, 138]]) {
    input.viewportHeight = height;
    input.headerHeight = header;
    const limit = readerActionTrayViewportHeight(input);
    assert.equal(limit, expected);
    for (const measured of [0, 60, 420]) {
      applyReaderPageChromeFooter(input, 'floatingActionBar', measured);
      assert.equal(readerActionTrayViewportHeight(input), limit);
      assert.equal(resolveReaderPageGeometry(input).footer.actionViewportHeight, limit);
    }
  }
});

test('the tray measurement adds both native borders exactly once and excludes the system inset', () => {
  const input = new ReaderPageGeometryInput(windowMetrics(320, 640));
  input.footerSafeBottom = 24;
  const limit = readerActionTrayViewportHeight(input);
  assert.equal(readerTrayBorder(limit), 1);
  assert.equal(readerTrayScrollLimit(limit), limit - 2);
  applyReaderPageChromeFooter(input, 'floatingActionBar', readerTrayMeasuredHeight(limit, 60));
  const geo = resolveReaderPageGeometry(input);
  assert.equal(geo.footer.height, 62);
  assert.equal(geo.footer.top, 640 - 86);
  assert.equal(geo.content.endInset, 86);
  for (const budget of [0, 1, 2, 3, 38, 46, 138]) {
    const inner = readerTrayScrollLimit(budget);
    assert.ok(inner >= 0);
    assert.equal(inner + 2 * readerTrayBorder(budget), budget);
    assert.equal(readerTrayMeasuredHeight(budget, 500), budget);
    assert.equal(readerTrayMeasuredHeight(budget, inner), budget);
  }
});

test('action tray clips a previously measured padded surface as keyboard clearance shrinks to zero', () => {
  const input = new ReaderPageGeometryInput(windowMetrics(320, 360));
  input.headerTop = 8;
  input.headerHeight = 44;
  input.contentGap = 8;
  input.footerSafeBottom = 24;
  for (const [lift, budget] of [[0, 138], [240, 46], [262, 38], [300, 0], [310, 0], [0, 138]]) {
    input.footerKeyboardLift = lift;
    const padded = 1 + 10 + 44 + (lift > 0 ? 10 : 6) + 1;
    const expected = Math.min(padded, budget);
    for (const measurement of [padded, expected]) {
      applyReaderPageChromeFooter(input, 'floatingActionBar', measurement, 4);
      const geometry = resolveReaderPageGeometry(input);
      assert.equal(geometry.footer.actionViewportHeight, budget);
      assert.equal(geometry.footer.height, expected);
      assert.equal(geometry.footer.top, 360 - Math.max(lift, 24) - expected);
      assert.equal(geometry.content.endInset, Math.max(lift, 24) + expected + 4);
      assert.equal(geometry.content.nativeEndInset, 0);
    }
  }
});

test('continue-reading visual height and centered hit bounds fit a paid carrier across font scales', () => {
  for (const scale of [1, 1.3, 1.6, 2]) {
    const paint = readerScaledControlHeight(36, 16, scale);
    const target = readerExpandedVerticalTouchBounds(paint);
    assert.equal(target.height, Math.max(44, paint));
    assert.equal(target.y + (target.height - paint) / 2, 0);
    if (scale === 1) assert.equal(target.y, -4);
  }
});

test('footerSafeBottom, footerKeyboardLift and contentTrailingGap stay separated without double-counting', () => {
  const closed = new ReaderPageGeometryInput();
  closed.viewportWidth = 390;
  closed.viewportHeight = 844;
  closed.footerSafeBottom = 20;
  closed.footerKeyboardLift = 0;
  applyReaderPageChromeFooter(closed, 'floatingActionBar', 60, 18);
  const closedGeo = resolveReaderPageGeometry(closed);
  assert.equal(closedGeo.footer.bottom, 20);
  assert.equal(closedGeo.footer.safeBottom, 20);
  assert.equal(closedGeo.footer.keyboardLift, 0);
  assert.equal(closedGeo.footer.top, 844 - 60 - 20);
  assert.equal(closedGeo.content.endInset, 60 + 20 + 18);

  const keyboardOpen = new ReaderPageGeometryInput();
  keyboardOpen.viewportWidth = 390;
  keyboardOpen.viewportHeight = 844;
  keyboardOpen.footerSafeBottom = 20;
  keyboardOpen.footerKeyboardLift = 280;
  applyReaderPageChromeFooter(keyboardOpen, 'floatingActionBar', 60, 18);
  const openGeo = resolveReaderPageGeometry(keyboardOpen);
  assert.equal(openGeo.footer.bottom, 280);
  assert.equal(openGeo.footer.safeBottom, 20);
  assert.equal(openGeo.footer.keyboardLift, 280);
  assert.equal(openGeo.footer.top, 844 - 60 - 280);
  assert.equal(openGeo.content.endInset, 60 + 280 + 18);
});

test('resolveReaderCustomSurfacePaint derives custom container paint without dead native flags', () => {
  const roles: ReaderSurfaceMaterialRole[] = [
    'floatingDock', 'chromeBar', 'controlPanel', 'sessionCapsule', 'modalSheet', 'popoverMenu',
  ];
  for (const role of roles) {
    const nativeFrosted = resolveReaderCustomSurfacePaint(role, { override: 'systemNative', renderMode: 'quality' });
    assert.deepEqual(nativeFrosted, { role, frosted: true, performanceMode: false });
    assert.equal('native' in nativeFrosted, false);

    const nativePerf = resolveReaderCustomSurfacePaint(role, { override: 'systemNative', renderMode: 'performance' });
    assert.deepEqual(nativePerf, { role, frosted: false, performanceMode: true });

    const unified = resolveReaderCustomSurfacePaint(role, { override: 'unset', renderMode: 'quality' });
    assert.deepEqual(unified, { role, frosted: false, performanceMode: false });
  }
});

test('primary top effects use ten steps of normalized scroll distance and clamp at both edges', () => {
  assert.equal(readerTopFadeProgress(-4), 0);
  assert.equal(readerTopFadeProgress(0), 0);
  assert.equal(readerTopFadeProgress(2), 0);
  assert.equal(readerTopFadeProgress(3), 0.1);
  assert.equal(readerTopFadeProgress(22), 0.5);
  assert.equal(readerTopFadeProgress(44), 1);
  assert.equal(readerTopFadeProgress(900), 1);
  assert.equal(readerTopFadeProgress(30, 60), 0.5);
  assert.equal(readerTopFadeProgress(4, 0), 0);
  assert.equal(readerTopFadeProgress(NaN), 0);
});

test('native primary blur uses four ordered stops and skips inactive or short viewports', () => {
  const full = readerTopGradientBlurOptions(400, 28, 1)!;
  assert.equal(full.radius, 28);
  assert.equal(full.options.direction, 3); // The SDK's GradientDirection.Bottom.
  assert.deepEqual(full.options.fractionStops, [[1, 0], [0.72, 28 / 400], [0.28, 84 / 400], [0, 112 / 400]]);
  const noSafeInset = readerTopGradientBlurOptions(400, 0, 0.5)!;
  assert.equal(noSafeInset.radius, 14);
  assert.deepEqual(noSafeInset.options.fractionStops, [[1, 0], [0.28, 56 / 400], [0, 84 / 400]]);
  for (const blur of [full, noSafeInset]) {
    let previous = -1;
    for (const [, stop] of blur.options.fractionStops) {
      assert.ok(stop > previous && stop >= 0 && stop <= 1);
      previous = stop;
    }
  }
  for (const height of [0, 50, 112, NaN, Infinity]) {
    assert.equal(readerTopGradientBlurOptions(height, 28, 1), undefined);
  }
  assert.equal(readerTopGradientBlurOptions(400, 28, 0), undefined);
  assert.equal(readerTopGradientBlurOptions(400, 28, 1, 0), undefined);
  assert.equal(readerTopGradientBlurOptions(400, 28, 1, 56, 0), undefined);

  const bottomOnly = readerTopGradientBlurOptions(800, 28, 0, 56, 28, 84)!;
  assert.equal(bottomOnly.radius, 28);
  assert.deepEqual(bottomOnly.options.fractionStops, [
    [0, 0],
    [0, (800 - 84 - 24) / 800],
    [0.32, (800 - 84) / 800],
    [0.78, (800 - 84 * 0.65) / 800],
    [1, 1],
  ]);

  const dualEnd = readerTopGradientBlurOptions(800, 28, 0.5, 56, 28, 84)!;
  assert.equal(dualEnd.radius, 28);
  assert.deepEqual(dualEnd.options.fractionStops, [
    [0.5, 0],
    [0.36, 28 / 800],
    [0.14, 84 / 800],
    [0, 112 / 800],
    [0, (800 - 84 - 24) / 800],
    [0.32, (800 - 84) / 800],
    [0.78, (800 - 84 * 0.65) / 800],
    [1, 1],
  ]);
  for (const blur of [bottomOnly, dualEnd]) {
    let previous = -1;
    for (const [, stop] of blur.options.fractionStops) {
      assert.ok(stop > previous && stop >= 0 && stop <= 1);
      previous = stop;
    }
  }

  const tightViewport = readerTopGradientBlurOptions(200, 28, 1, 56, 28, 84)!;
  assert.equal(tightViewport.radius, 28);
  assert.deepEqual(tightViewport.options.fractionStops, [
    [1, 0], [0.72, 28 / 200], [0.28, 84 / 200], [0, 112 / 200],
  ]);
});

test('primary veil maintains the real paper RGB at each day and night ramp stop', () => {
  assert.deepEqual(readerTopPaperVeilStops('day', 28, 112, 1),
    [['#B8ECE5D8', 0], ['#66ECE5D8', 0.25], ['#00ECE5D8', 1]]);
  assert.deepEqual(readerTopPaperVeilStops('night', 28, 112, 1),
    [['#D10F1110', 0], ['#8C0F1110', 0.25], ['#000F1110', 1]]);
  assert.deepEqual(readerTopPaperVeilStops('night', 28, 112, 0.5),
    [['#690F1110', 0], ['#460F1110', 0.25], ['#000F1110', 1]]);
  assert.deepEqual(readerTopPaperVeilStops('day', 28, 112, 0),
    [['#00ECE5D8', 0], ['#00ECE5D8', 0.25], ['#00ECE5D8', 1]]);
  assert.deepEqual(readerTopPaperVeilStops('night', 0, 84, 1), [['#D10F1110', 0], ['#000F1110', 1]]);
  assert.deepEqual(readerTopPaperVeilStops('day', 28, 112, 1, true),
    [['#57ECE5D8', 0], ['#2BECE5D8', 0.25], ['#00ECE5D8', 1]]);
  assert.deepEqual(readerTopPaperVeilStops('night', 28, 112, 1, true),
    [['#7A0F1110', 0], ['#400F1110', 0.25], ['#000F1110', 1]]);
});

test('Settings Home restores its offset only when returning to the same title layout', () => {
  for (const nativeTitle of [false, true]) {
    const saved = { offsetY: 23, nativeTitle };
    assert.equal(readerHomeScrollRestore(saved, nativeTitle), 23);
    assert.equal(readerHomeScrollRestore(saved, !nativeTitle), 0);
  }
  assert.equal(readerHomeScrollRestore(undefined, true), 0);
});

test('wide detail standard page honors explicit 880vp contentMaxWidth and shrinks inside safe insets', () => {
  const tablet = new ReaderPageGeometryInput(windowMetrics(1200, 800, 32, 20));
  tablet.contentMaxWidth = 880;
  tablet.contentHorizontalPadding = 16;
  assert.equal(resolveReaderPageGeometry(tablet).content.frame.width, 880);

  const narrowSplit = new ReaderPageGeometryInput(windowMetrics(1200, 800, 32, 20));
  narrowSplit.viewportWidth = 700;
  narrowSplit.contentMaxWidth = 880;
  narrowSplit.contentHorizontalPadding = 16;
  assert.equal(resolveReaderPageGeometry(narrowSplit).content.frame.width, 700 - 32);
});
