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
import { readerAvailableWindowHeight, readerDynamicSurfaceWidth, readerReadableFontScale, readerScaledBarHeight,
  readerScaledControlHeight, readerSurfaceMaxHeight } from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import { ReaderInsetsVp, ReaderRectVp, ReaderWindowMetricsSnapshot,
  readerStableContentSafeTop, readerStableInteractiveSafeTop }
  from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import { readerAppColor } from '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';
import { readerIsExpandedWidth, readerWidthClass } from '../../entry/src/main/ets/ui/foundation/ReaderWidthClass.ts';
import { readerFrameStyle, type ReaderFooterMode } from '../../entry/src/main/ets/ui/layout/ReaderFrameStyle.ts';
import { applyReaderPageChromeFooter, isReaderSolidFooterMode } from '../../entry/src/main/ets/ui/layout/ReaderPageGeometry.ts';
import { readerExpandedLayout } from '../../entry/src/main/ets/ui/layout/ReaderLayoutCapability.ts';
import { ReaderPageGeometry, ReaderPageGeometryInput, resolveReaderPageGeometry } from '../../entry/src/main/ets/ui/layout/ReaderPageGeometry.ts';
import { readerFloatingBarBottomInset, readerFloatingTabOccupiedHeight } from
  '../../entry/src/main/ets/ui/layout/ReaderFloatingBarMetrics.ts';
import { readerStandardPageContentEndInset } from '../../entry/src/main/ets/ui/layout/ReaderPageShell.ts';
import { captureDownloadScroll, downloadScrollLayoutKey, downloadScrollRestoreDelta }
  from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts';
import { readerScrollBottomPadding, readerScrollDistanceFromTop, readerScrollEndOffset, readerScrollHeaderScrolled,
  readerScrollLayout, readerScrollRawOffsetForDistance, readerScrollStartOffset, readerScrollTopPadding,
  readerHomeScrollRestore, readerTopFadeProgress, readerTopGradientBlurOptions, readerTopPaperVeilStops }
  from '../../entry/src/main/ets/ui/layout/ReaderScrollLayout.ts';
import { resolveReaderCustomSurfacePaint, type ReaderSurfaceMaterialRole } from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

test('the mounted top blur modifier only clears a previously attached filter', async () => {
  const hooks = registerStrictHarmonyHooks({ loadEts: true });
  try {
    const { ReaderTopBlurAttachment, ReaderTopBlurModifier } = await import(
      '../../entry/src/main/ets/ui/layout/ReaderPageNativeAttributes.ets'
    );
    const attachment = new ReaderTopBlurAttachment();
    const calls: unknown[][] = [];
    const attributes = { linearGradientBlur: (...args: unknown[]): void => { calls.push(args); } };
    const blur = readerTopGradientBlurOptions(700, 30, 1);
    assert.ok(blur);
    new ReaderTopBlurModifier(undefined, attachment).applyNormalAttribute(attributes);
    assert.deepEqual(calls, []);
    new ReaderTopBlurModifier(blur, attachment).applyNormalAttribute(attributes);
    assert.deepEqual(calls, [[blur.radius, blur.options]]);
    new ReaderTopBlurModifier(undefined, attachment).applyNormalAttribute(attributes);
    assert.deepEqual(calls, [[blur.radius, blur.options], [undefined, undefined]]);
    new ReaderTopBlurModifier(undefined, attachment).applyNormalAttribute(attributes);
    assert.deepEqual(calls, [[blur.radius, blur.options], [undefined, undefined]]);
  } finally {
    hooks.deregister();
  }
});

test('the background modifier disables system adaptation only when it applies a real effect', async () => {
  const hooks = registerStrictHarmonyHooks({ loadEts: true });
  try {
    const { ReaderBackgroundEffectModifier, READER_EFFECT_SYS_OPTIONS } = await import(
      '../../entry/src/main/ets/ui/layout/ReaderPageNativeAttributes.ets'
    );
    const calls: unknown[][] = [];
    const attributes = {
      backgroundColor(color: string) { calls.push(['color', color]); return this; },
      backgroundEffect(...args: unknown[]) { calls.push(['effect', ...args]); return this; },
    };
    const effect = { radius: 24 };
    new ReaderBackgroundEffectModifier('#00000000', effect).applyNormalAttribute(attributes);
    new ReaderBackgroundEffectModifier(readerAppColor('TOK_SURFACE_SOLID', 'day'), undefined).applyNormalAttribute(attributes);
    assert.deepEqual(calls, [['color', '#00000000'], ['effect', effect, READER_EFFECT_SYS_OPTIONS],
      ['color', '#FFFFFDF9'], ['effect', undefined]]);
  } finally {
    hooks.deregister();
  }
});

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

test('the reading session launch releases its controls and source before settling in 380ms', () => {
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
  const curves = { flight: linear, expand: linear, easeOut: linear };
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
  assert.deepEqual([start.proxyLeft, start.proxyTop, start.proxyWidth, start.proxyHeight], [20, 300, 286, 196]);
  assert.equal(start.sourceSurfaceOpacity, 1);
  expectFiniteFrame(start, 'launch.start');

  assert.equal(sample(159).controlsPresented, true);
  const overlap = sample(160);
  assert.equal(overlap.phase, 'overlap');
  assert.equal(overlap.controlsPresented, false);
  assert.equal(overlap.sourceNeeded, true);
  assert.equal(sample(219).sourceNeeded, true);

  const expansion = sample(220);
  assert.equal(expansion.phase, 'expand');
  assert.equal(expansion.sourceNeeded, false);
  assert.equal(expansion.flight, 1);
  assert.equal(expansion.finished, false);
  assert.equal(sample(379).settled, false);

  const end = sample(380);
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

  assert.deepEqual(sample(400), end, 'once settled, the sample stays at the final pose');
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
  assert.equal(quick.navigation.y, 659);
  assert.equal(quick.navigation.opacity, 1);
  assert.equal(quick.brightness.width, 38);
  approx(bounds.width - quick.brightness.x - quick.brightness.width, 13.56);
  assert.equal(quick.brightness.y, 435);

  assert.equal(full.shell.y, 0);
  assert.equal(full.content.height, 666);
  assert.equal(full.content.width, 364);
  assert.equal(full.content.y, 57);
  assert.equal(full.navigation.y, 679);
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
});

test('Settings Home restores its offset only when returning to the same title layout', () => {
  for (const nativeTitle of [false, true]) {
    const saved = { offsetY: 23, nativeTitle };
    assert.equal(readerHomeScrollRestore(saved, nativeTitle), 23);
    assert.equal(readerHomeScrollRestore(saved, !nativeTitle), 0);
  }
  assert.equal(readerHomeScrollRestore(undefined, true), 0);
});
