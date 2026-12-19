import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
  },
});

const { createDefaultReaderSettingsSnapshot } = await import(
  '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts'
);
const { READER_BOOKMARK_RIBBON_WIDTH } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReaderBookmarkProjection.ts'
);
const { createReaderControlSessionState, openReaderControlSession } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts'
);
const { readerStatusBarTemporarilyVisible } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReaderPagePresentationModels.ets'
);
const {
  READER_PAGE_CHROME_BATTERY_GAP,
  READER_PAGE_CHROME_BATTERY_HEIGHT,
  READER_PAGE_CHROME_BATTERY_WIDTH,
  readerEffectiveHideStatusBar,
  readerPageChromeHasBattery,
  resolveReaderPageChromeTopEndSize,
} = await import('../../entry/src/main/ets/features/reading/ui/ReaderPageChromeLayout.ts');
const {
  ReaderPageGeometryHost,
  readerBookmarkFeedbackTopBoundary,
  readerBookmarkRibbonSuppressed,
} = await import('../../entry/src/main/ets/features/reading/ui/ReaderPageGeometryHost.ets');
const { ReadingChromeState, ReadingOverlayState } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets'
);
const { ReaderInsetsVp, ReaderRectVp, ReaderWindowMetricsSnapshot } = await import(
  '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts'
);

test.after(() => {
  hooks.deregister();
});

function makeStatusMetrics(width: number = 390, height: number = 844, statusHeight: number = 38) {
  return new ReaderWindowMetricsSnapshot(
    new ReaderRectVp(0, 0, width, height),
    new ReaderRectVp(0, 0, width, height),
    new ReaderInsetsVp(statusHeight, 0, 0, 0),
    new ReaderInsetsVp(0, 0, 0, 0),
    new ReaderInsetsVp(0, 0, 0, 0),
    new ReaderInsetsVp(0, 0, 0, 0),
    new ReaderInsetsVp(0, 0, 0, 0),
    3,
    1,
    1,
    true,
    statusHeight,
    new ReaderRectVp(0, 0, width, statusHeight),
    new ReaderRectVp(0, 0, 0, 0),
  );
}

function makeFakeUiContext() {
  return {
    px2vp: (px: number): number => px,
    fp2px: (fp: number): number => fp,
    getMeasureUtils: () => ({
      measureText: (options: { textContent: string }): number => options.textContent.length * 8,
      measureTextSize: (options: { textContent: string }) => ({
        width: options.textContent.length * 8,
        height: 16,
      }),
    }),
  };
}

test('runtime effective status bar visibility respects hideStatusBar at rest and reveals when controls open', () => {
  assert.equal(readerEffectiveHideStatusBar(false, false), false);
  assert.equal(readerEffectiveHideStatusBar(false, true), false);
  assert.equal(readerEffectiveHideStatusBar(true, false), true);
  assert.equal(readerEffectiveHideStatusBar(true, true), false);

  assert.equal(readerPageChromeHasBattery(-1), false);
  assert.equal(readerPageChromeHasBattery(Number.NaN), false);
  assert.equal(readerPageChromeHasBattery(0), true);
  assert.equal(readerPageChromeHasBattery(82), true);

  const clockOnly = resolveReaderPageChromeTopEndSize('11:45', 40, 16, -1);
  assert.deepEqual(clockOnly, { width: 40, height: 16 });
  const clockAndBattery = resolveReaderPageChromeTopEndSize('11:45', 40, 16, 82);
  assert.deepEqual(clockAndBattery, {
    width: 40 + READER_PAGE_CHROME_BATTERY_GAP + READER_PAGE_CHROME_BATTERY_WIDTH,
    height: Math.max(16, READER_PAGE_CHROME_BATTERY_HEIGHT),
  });
  const batteryOnly = resolveReaderPageChromeTopEndSize('', 0, 0, 82);
  assert.deepEqual(batteryOnly, {
    width: READER_PAGE_CHROME_BATTERY_WIDTH,
    height: READER_PAGE_CHROME_BATTERY_HEIGHT,
  });
});

test('bookmarkCornerLayout uses hasBattery() rather than clockText presence and aligns resting ribbon top to topAccessoryY', () => {
  const host = new ReaderPageGeometryHost();
  const metrics = makeStatusMetrics(390, 844, 38);
  const settings = { ...createDefaultReaderSettingsSnapshot(), hideStatusBar: true };
  const context = makeFakeUiContext();
  const layout = host.readingLayout(
    390,
    844,
    metrics,
    false,
    settings,
    0,
    () => 24,
    () => context as never,
    () => '12:00',
  );

  const noBattery = host.bookmarkCornerLayout(layout, context as never, '测试书名', '12:00', settings, -1);
  const withBattery = host.bookmarkCornerLayout(layout, context as never, '测试书名', '12:00', settings, 65);
  assert.equal(
    noBattery.topEndX - withBattery.topEndX,
    READER_PAGE_CHROME_BATTERY_GAP + READER_PAGE_CHROME_BATTERY_WIDTH,
    'battery width must only be reserved when batteryPercent >= 0',
  );
  assert.equal(
    noBattery.topAccessoryX - withBattery.topAccessoryX,
    READER_PAGE_CHROME_BATTERY_GAP + READER_PAGE_CHROME_BATTERY_WIDTH,
  );

  const restingPaperTop = host.bookmarkRibbonPaperTop(layout, true, withBattery);
  assert.equal(restingPaperTop, Math.max(layout.pageChromeVisualSafeTop, withBattery.topAccessoryY));
  assert.ok(restingPaperTop < readerBookmarkFeedbackTopBoundary(layout));

  // Pull-down paper clip top boundary must stay at pageChromeVisualSafeTop when hideStatusBar === true
  // so dragging the page down does not clip the book title (~2vp above topAccessoryY) or misplace the paper edge.
  const pullClipTopAtRest = host.bookmarkPullPaperTop(layout, true);
  assert.equal(pullClipTopAtRest, layout.pageChromeVisualSafeTop);
  assert.ok(pullClipTopAtRest <= restingPaperTop);
  assert.equal(host.bookmarkPullHintTopInset(layout, true), 0);

  // When controls reveal the system status bar, effective hideStatusBar becomes false:
  // resting ribbon Y, pull clip boundary, and ribbon X all clear the system status bar region.
  const revealedPaperTop = host.bookmarkRibbonPaperTop(layout, false, withBattery);
  const pullClipTopRevealed = host.bookmarkPullPaperTop(layout, false);
  assert.equal(revealedPaperTop, readerBookmarkFeedbackTopBoundary(layout));
  assert.equal(pullClipTopRevealed, readerBookmarkFeedbackTopBoundary(layout));
  assert.ok(revealedPaperTop >= metrics.statusBarRect.top + metrics.statusBarRect.height);

  const revealedX = host.bookmarkRibbonX(withBattery, layout, false);
  const restingX = host.bookmarkRibbonX(withBattery, layout, true);
  assert.equal(revealedX, layout.viewportWidth - Math.max(layout.contentLeft, layout.pageChromeVisualSafeLeft) - READER_BOOKMARK_RIBBON_WIDTH);
  assert.notEqual(revealedX, restingX);

  // Page-owned ribbon inside ReadingSurface is suppressed while topInfoSuppressed is active in hideStatusBar mode,
  // and stays visible when positioned below the status bar (hideStatusBar === false).
  assert.equal(readerBookmarkRibbonSuppressed(false, restingPaperTop, layout), false);
  assert.equal(readerBookmarkRibbonSuppressed(true, restingPaperTop, layout), true);
  assert.equal(readerBookmarkRibbonSuppressed(true, revealedPaperTop, layout), false);
});

test('toggling control bar never mutates readingLayout().contentTop or sessionPaginationLayoutSignature()', () => {
  const host = new ReaderPageGeometryHost();
  const metrics = makeStatusMetrics(390, 844, 38);
  const context = makeFakeUiContext();
  const chrome = new ReadingChromeState();
  chrome.viewportWidth = 390;
  chrome.viewportHeight = 844;
  chrome.pageChromeClockText = '12:00';
  chrome.pageChromeBatteryPercent = 80;
  chrome.readerSettingsSnapshot = { ...createDefaultReaderSettingsSnapshot(), hideStatusBar: true };

  const route = {
    sourceId: () => 'source-a',
    bookId: () => 'book-a',
    expandedLayout: () => false,
    paneWidthHint: () => 390,
    paneHeightHint: () => 844,
    uiContext: () => context as never,
  };

  chrome.windowControlsPresented = false;
  chrome.controlSession = createReaderControlSessionState();
  const closedLayout = host.sessionLayout(chrome, route as never, metrics);
  const closedSig = host.sessionPaginationLayoutSignature(chrome, route as never, metrics);

  chrome.windowControlsPresented = true;
  chrome.controlSession = openReaderControlSession(chrome.controlSession, { showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0 });
  const openLayout = host.sessionLayout(chrome, route as never, metrics);
  const openSig = host.sessionPaginationLayoutSignature(chrome, route as never, metrics);

  assert.equal(openLayout.contentTop, closedLayout.contentTop);
  assert.equal(openSig, closedSig);
});

test('native pagination uses a hanging-punctuation signature only when a shaped em fits the right margin', () => {
  const host = new ReaderPageGeometryHost(true);
  const chrome = new ReadingChromeState();
  chrome.viewportWidth = 390;
  chrome.viewportHeight = 844;
  const metrics = makeStatusMetrics(390, 844, 38);
  const context = makeFakeUiContext();
  const route = {
    expandedLayout: () => false,
    paneWidthHint: () => 390,
    paneHeightHint: () => 844,
    uiContext: () => context as never,
  };
  const withRoom = host.sessionPaginationLayoutSignature(chrome, route as never, metrics);
  assert.match(withRoom, /\|punctuation-overflow\|/u);
  context.fp2px = fp => fp * 3;
  const oversized = host.sessionPaginationLayoutSignature(chrome, route as never, metrics);
  assert.doesNotMatch(oversized, /\|punctuation-overflow\|/u);
  assert.notEqual(oversized, withRoom);
  const single = host.sessionLayout(chrome, route as never, metrics);
  assert.deepEqual(host.bodyTextHorizontalGeometry(single, 22, context as never), {
    punctuationOverflow: false, rightPaintOutsetVp: single.contentRight - single.pageChromeVisualSafeRight,
  });
  const unsupported = new ReaderPageGeometryHost();
  assert.doesNotMatch(unsupported.sessionPaginationLayoutSignature(chrome, route as never, metrics),
    /\|punctuation-overflow\|/u);
  context.fp2px = fp => fp;
  chrome.viewportWidth = 1200;
  chrome.readerSettingsSnapshot = { ...createDefaultReaderSettingsSnapshot(), widePageLayout: 'spread' };
  const expandedRoute = { ...route, expandedLayout: () => true };
  const expandedMetrics = makeStatusMetrics(1200, 844, 38);
  const spread = host.sessionLayout(chrome, expandedRoute as never, expandedMetrics);
  assert.ok(spread.facingChapterWidth > 0);
  assert.deepEqual(host.bodyTextHorizontalGeometry(spread, 22, context as never), {
    punctuationOverflow: false, rightPaintOutsetVp: spread.facingChapterGap / 2,
  });
  assert.doesNotMatch(host.sessionPaginationLayoutSignature(chrome, expandedRoute as never, expandedMetrics),
    /\|punctuation-overflow\|/u);
});

test('canonical readerStatusBarTemporarilyVisible reveals status bar during stageFlying even when hideStatusBar is enabled', () => {
  const closedSession = createReaderControlSessionState();
  const openSession = openReaderControlSession(closedSession, {
    showDurationMs: 0, dismissDurationMs: 0, morphDurationMs: 0, navigateDurationMs: 0,
  });
  const overlay = new ReadingOverlayState();
  assert.equal(overlay.launchRenderWorkBlocked(), false);
  assert.equal(readerStatusBarTemporarilyVisible({
    controlSession: closedSession,
    sessionControlClosing: false,
    launchRenderWorkBlocked: overlay.launchRenderWorkBlocked(),
    windowControlsPresented: false,
  }), false);
  assert.equal(readerEffectiveHideStatusBar(true, false), true);

  overlay.sessionLaunch = {
    ownership: 'stage',
    sample: { finished: false },
  } as never;
  assert.equal(overlay.launchRenderWorkBlocked(), true);
  const visibleDuringStageFlying = readerStatusBarTemporarilyVisible({
    controlSession: closedSession,
    sessionControlClosing: false,
    launchRenderWorkBlocked: overlay.launchRenderWorkBlocked(),
    windowControlsPresented: false,
  });
  assert.equal(visibleDuringStageFlying, true);
  assert.equal(readerEffectiveHideStatusBar(true, visibleDuringStageFlying), false);

  overlay.sessionLaunch = {
    ownership: 'stage',
    sample: { finished: true },
  } as never;
  assert.equal(overlay.launchRenderWorkBlocked(), false);
  assert.equal(readerStatusBarTemporarilyVisible({
    controlSession: closedSession,
    sessionControlClosing: false,
    launchRenderWorkBlocked: overlay.launchRenderWorkBlocked(),
    windowControlsPresented: false,
  }), false);

  assert.equal(readerStatusBarTemporarilyVisible({
    controlSession: openSession,
    sessionControlClosing: false,
    launchRenderWorkBlocked: false,
  }), true);
  assert.equal(readerStatusBarTemporarilyVisible({
    controlSession: closedSession,
    sessionControlClosing: true,
    launchRenderWorkBlocked: false,
  }), true);
  assert.equal(readerStatusBarTemporarilyVisible({
    controlSession: closedSession,
    sessionControlClosing: false,
    launchRenderWorkBlocked: false,
    windowControlsPresented: true,
  }), true);
});
