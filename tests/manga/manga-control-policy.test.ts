import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clampMangaPanAxis,
  clampMangaZoom,
  MangaScreenAwakeController,
  READER_CONTROL_SAFE_TOP_GAP,
  resolveMangaBackAction,
  resolveMangaBottomDockMaxHeight,
  resolveMangaBoundaryPullDirection,
  resolveMangaBoundaryPullOffset,
  resolveMangaBoundaryPullRatio,
  resolveMangaBoundaryPullThreshold,
  resolveMangaBoundaryTurnDirection,
  resolveMangaChapterStepAvailability,
  resolveMangaDockWidth,
  resolveMangaFeedbackBottomMargin,
  resolveMangaMoreMenuMaxHeight,
  resolveMangaPageIndicator,
  resolveMangaRecoveryBannerTop,
  resolveMangaScaledContentSize,
  resolveMangaScreenTimeout,
  resolveMangaSliderPageIndex,
  resolveMangaToolsPadding,
} from '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts';

test('MANGA-05 Back precedence dismisses layers strictly from topmost to exit', () => {
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: true,
      more: true,
      modeSheet: true,
      settingsSheet: true,
      directory: true,
      downloads: true,
      controls: true,
      zoom: 2,
    }),
    'keyboard',
  );
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: true,
      modeSheet: true,
      settingsSheet: true,
      directory: true,
      downloads: true,
      controls: true,
      zoom: 2,
    }),
    'more',
  );
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: false,
      modeSheet: true,
      settingsSheet: false,
      directory: true,
      downloads: true,
      controls: true,
      zoom: 2,
    }),
    'modeSheet',
  );
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: false,
      modeSheet: false,
      settingsSheet: true,
      directory: true,
      downloads: true,
      controls: true,
      zoom: 2,
    }),
    'settingsSheet',
  );
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: false,
      directory: true,
      downloads: true,
      controls: true,
      zoom: 2,
    }),
    'downloads',
  );
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: false,
      directory: true,
      downloads: false,
      controls: true,
      zoom: 2,
    }),
    'directory',
  );
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: false,
      directory: false,
      downloads: true,
      controls: true,
      zoom: 2,
    }),
    'downloads',
  );
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: false,
      directory: false,
      downloads: false,
      controls: true,
      zoom: 2,
    }),
    'controls',
  );
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: false,
      directory: false,
      downloads: false,
      controls: false,
      zoom: 2,
    }),
    'resetZoom',
  );
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: false,
      directory: false,
      downloads: false,
      controls: false,
      zoom: 1,
    }),
    'exit',
  );
  // Error screen pins controls open, so back exits instead of silently flipping controls.
  assert.equal(
    resolveMangaBackAction({
      keyboardOpen: false,
      more: false,
      directory: false,
      downloads: false,
      controls: true,
      zoom: 1,
      errorActive: true,
    }),
    'exit',
  );
});

test('MANGA-05 prohibits vertical pull-down previous chapter while keeping pull-up next chapter and horizontal/intra-chapter turns', () => {
  // Vertical at top of chapter first page (yOffset <= 1, pageIndex = 0): strictly prohibited.
  const startTopFirstPage = resolveMangaBoundaryPullDirection({
    horizontal: false,
    isAtEnd: false,
    yOffset: 0,
    pageIndex: 0,
    totalPages: 5,
    zoom: 1,
  });
  assert.equal(startTopFirstPage, 0);
  assert.equal(
    resolveMangaBoundaryPullRatio({
      horizontal: false,
      boundaryDirection: startTopFirstPage,
      distance: 96,
      pageIndex: 0,
      totalPages: 5,
      zoom: 1,
    }),
    0,
  );
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: -1, // Even if forced, pageIndex=0 must never turn(-1).
      distance: 120,
      pageIndex: 0,
      totalPages: 5,
      zoom: 1,
    }),
    0,
  );

  // Vertical intra-chapter previous page (pageIndex > 0, yOffset <= 1) remains intact without chapter banner.
  const startTopSecondPage = resolveMangaBoundaryPullDirection({
    horizontal: false,
    isAtEnd: false,
    yOffset: 1,
    pageIndex: 1,
    totalPages: 5,
    zoom: 1,
  });
  assert.equal(startTopSecondPage, -1);
  assert.equal(
    resolveMangaBoundaryPullRatio({
      horizontal: false,
      boundaryDirection: startTopSecondPage,
      distance: 80,
      pageIndex: 1,
      totalPages: 5,
      zoom: 1,
    }),
    0,
  );
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: startTopSecondPage,
      distance: 80,
      pageIndex: 1,
      totalPages: 5,
      zoom: 1,
    }),
    -1,
  );

  // Vertical pull-up at bottom (isAtEnd = true) on last page: calibrated to max(120, min(180, viewportHeight * 0.2)).
  const startBottomLastPage = resolveMangaBoundaryPullDirection({
    horizontal: false,
    isAtEnd: true,
    yOffset: 1200,
    pageIndex: 4,
    totalPages: 5,
    zoom: 1,
  });
  assert.equal(startBottomLastPage, 1);
  assert.equal(resolveMangaBoundaryPullThreshold(500), 120);
  assert.equal(resolveMangaBoundaryPullThreshold(809), 161.8);
  assert.equal(resolveMangaBoundaryPullThreshold(1200), 180);
  assert.equal(
    resolveMangaBoundaryPullRatio({
      horizontal: false,
      boundaryDirection: startBottomLastPage,
      distance: -80.9,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
      viewportHeight: 809,
    }),
    0.5,
  );
  assert.equal(
    resolveMangaBoundaryPullRatio({
      horizontal: false,
      boundaryDirection: startBottomLastPage,
      distance: -180,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
      viewportHeight: 809,
    }),
    1,
  );
  assert.equal(
    resolveMangaBoundaryPullRatio({
      horizontal: false,
      boundaryDirection: startBottomLastPage,
      distance: -60,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
    }),
    0.5,
  );
  for (const below of [-63, -64, -120, -161]) {
    assert.equal(
      resolveMangaBoundaryTurnDirection({
        horizontal: false,
        boundaryDirection: startBottomLastPage,
        distance: below,
        pageIndex: 4,
        totalPages: 5,
        zoom: 1,
        viewportHeight: 809,
      }),
      0,
    );
  }
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: startBottomLastPage,
      distance: -162,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
      viewportHeight: 809,
    }),
    1,
  );
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: startBottomLastPage,
      distance: -119,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
    }),
    0,
  );
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: startBottomLastPage,
      distance: -120,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
    }),
    1,
  );
  const dampedShort = resolveMangaBoundaryPullOffset(-60, startBottomLastPage, false, 1, true);
  const dampedLong = resolveMangaBoundaryPullOffset(-200, startBottomLastPage, false, 1, true);
  assert.ok(dampedShort < 0 && dampedLong < dampedShort && dampedLong > -86);
  assert.equal(resolveMangaBoundaryPullOffset(-200, startBottomLastPage, true, 1, true), 0);
  assert.equal(resolveMangaBoundaryPullOffset(-200, startBottomLastPage, false, 1.5, true), 0);
  assert.equal(resolveMangaBoundaryPullOffset(-200, startBottomLastPage, false, 1, false), 0);
  assert.equal(resolveMangaBoundaryPullOffset(60, startBottomLastPage, false, 1, true), 0);

  // Horizontal mode keeps both swipe directions intact.
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: true,
      boundaryDirection: 1,
      distance: -70,
      pageIndex: 0,
      totalPages: 5,
      zoom: 1,
    }),
    1,
  );
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: true,
      boundaryDirection: 1,
      distance: 70,
      pageIndex: 0,
      totalPages: 5,
      zoom: 1,
    }),
    -1,
  );

  // Zoomed > 1 never triggers boundary pull or page/chapter turn.
  assert.equal(
    resolveMangaBoundaryPullDirection({
      horizontal: false,
      isAtEnd: true,
      yOffset: 1200,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1.5,
    }),
    0,
  );
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: true,
      boundaryDirection: 1,
      distance: -120,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1.5,
    }),
    0,
  );
});

test('MANGA-05 zoomed 2D pan clamps to scaled overflow bounds and resets at zoom=1', () => {
  assert.equal(clampMangaZoom(0.5), 1);
  assert.equal(clampMangaZoom(2.25), 2.25);
  assert.equal(clampMangaZoom(5), 3);

  assert.equal(clampMangaPanAxis(120, 1, 390), 0);
  assert.equal(clampMangaPanAxis(500, 2, 400), 200);
  assert.equal(clampMangaPanAxis(-500, 2, 400), -200);

  // At zoom=1, pan resets to (0, 0) regardless of input offset.
  assert.equal(clampMangaPanAxis(120, 1, 390, 390), 0);
  assert.equal(clampMangaPanAxis(-80, 1, 844, 844), 0);

  // Default content size = viewport * zoom -> +/- viewport * (zoom - 1) / 2.
  assert.equal(clampMangaPanAxis(500, 2, 400), 200);
  assert.equal(clampMangaPanAxis(-900, 2, 800), -400);
  assert.equal(clampMangaPanAxis(-120, 2, 400), -120);
  assert.equal(clampMangaPanAxis(150, 2, 800), 150);

  // Fit=contain content narrower than viewport clamps panX to 0 until scaled width exceeds viewportWidth.
  const fitAt15 = resolveMangaScaledContentSize(400, 1600, 400, 800, true, 1.5);
  assert.deepEqual(fitAt15, { width: 300, height: 1200 });
  assert.equal(clampMangaPanAxis(80, 1.5, 400, fitAt15.width), 0);
  assert.equal(clampMangaPanAxis(300, 1.5, 800, fitAt15.height), 200);
});

test('dock width grows monotonically across 320/390/590/600/820vp and respects landscape safe-area insets', () => {
  const widths = [320, 390, 590, 600, 820];
  const noInsets = widths.map((w) => resolveMangaDockWidth(w, 0, 0));
  assert.deepEqual(noInsets, [296, 366, 440, 560, 560]);
  for (let i = 1; i < noInsets.length; i += 1) {
    assert.ok(noInsets[i] >= noInsets[i - 1], `Expected monotonic dock width at ${widths[i]}`);
  }

  const landscapeInsets = widths.map((w) => resolveMangaDockWidth(w, 44, 44));
  assert.deepEqual(landscapeInsets, [208, 278, 440, 488, 560]);
  for (let i = 1; i < landscapeInsets.length; i += 1) {
    assert.ok(landscapeInsets[i] >= landscapeInsets[i - 1], `Expected monotonic dock width with insets at ${widths[i]}`);
  }

  // Asymmetric cutout inset never exceeds available safe width.
  assert.equal(resolveMangaDockWidth(600, 48, 0), 528);

  // Tools padding respects left, right, and Math.max(19, top + READER_CONTROL_SAFE_TOP_GAP).
  assert.equal(READER_CONTROL_SAFE_TOP_GAP, 10);
  assert.deepEqual(resolveMangaToolsPadding(0, 0, 0), { left: 8, right: 8, top: 19 });
  assert.deepEqual(resolveMangaToolsPadding(38, 44, 12), { left: 52, right: 20, top: 48 });

  // Recovery banner clears the 54vp top bar when tools are visible and sits in safe top when hidden.
  assert.equal(resolveMangaRecoveryBannerTop(0, false), 19);
  assert.equal(resolveMangaRecoveryBannerTop(38, false), 48);
  assert.ok(resolveMangaRecoveryBannerTop(0, true) >= resolveMangaToolsPadding(0).top + 54 + 10);
  assert.ok(resolveMangaRecoveryBannerTop(38, true) >= resolveMangaToolsPadding(38).top + 54 + 10);
  assert.ok(resolveMangaRecoveryBannerTop(38, true, 78) >= resolveMangaToolsPadding(38).top + 78 + 10);

  // Short/landscape viewport bounds keep moreMenuPopover and bottomDock clear of top bar and safe insets.
  assert.equal(resolveMangaMoreMenuMaxHeight(360, 0, 0, 54), 265);
  assert.equal(resolveMangaBottomDockMaxHeight(360, 0, 0, 54), 261);
  assert.ok(resolveMangaBottomDockMaxHeight(360, 38, 28, 78) >= 120);

  // Feedback bars clear bottomDock when controls are visible and clear pageBadge when hidden.
  assert.equal(resolveMangaFeedbackBottomMargin(0, true, 180, false, 26), 208);
  assert.equal(resolveMangaFeedbackBottomMargin(12, true, 180, true, 26), 214);
  assert.equal(resolveMangaFeedbackBottomMargin(0, false, 180, true, 26), 52);
  assert.equal(resolveMangaFeedbackBottomMargin(0, false, 180, false, 26), 20);
});

test('boundary pull-up is suppressed when controls are visible and slider index rounds instead of truncating', () => {
  assert.equal(
    resolveMangaBoundaryPullDirection({
      horizontal: false,
      isAtEnd: true,
      yOffset: 1200,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
      controlsVisible: true,
    }),
    0,
  );
  assert.equal(
    resolveMangaBoundaryPullRatio({
      horizontal: false,
      boundaryDirection: 1,
      distance: -162,
      pageIndex: 4,
      totalPages: 5,
      zoom: 1,
      viewportHeight: 809,
      controlsVisible: true,
    }),
    0,
  );

  assert.equal(resolveMangaSliderPageIndex(4.999, 10), 4);
  assert.equal(resolveMangaSliderPageIndex(5.0, 10), 4);
  assert.equal(resolveMangaSliderPageIndex(1.2, 10), 0);
  assert.equal(resolveMangaSliderPageIndex(99, 10), 9);
  assert.equal(resolveMangaSliderPageIndex(3, 1), 0);
});

test('MANGA-05 explicit prev/next chapter availability and 0-page safe indicator formatting', () => {
  const toc = [
    { index: 0, navigable: false }, // Volume header
    { index: 1, navigable: true },
    { index: 2, navigable: false }, // Volume header between chapters
    { index: 3, navigable: true },
    { index: 4, navigable: true, url: '' }, // Non-navigable empty url
    { index: 5, navigable: true, url: 'https://example.invalid/ch5' },
  ];

  assert.deepEqual(resolveMangaChapterStepAvailability(toc, -1), {
    hasPrevious: false,
    hasNext: false,
    previousIndex: undefined,
    nextIndex: undefined,
  });
  assert.deepEqual(resolveMangaChapterStepAvailability(toc, 99), {
    hasPrevious: false,
    hasNext: false,
    previousIndex: undefined,
    nextIndex: undefined,
  });
  assert.deepEqual(resolveMangaChapterStepAvailability(toc, 1), {
    hasPrevious: false,
    hasNext: true,
    previousIndex: undefined,
    nextIndex: 3,
  });
  assert.deepEqual(resolveMangaChapterStepAvailability(toc, 3), {
    hasPrevious: true,
    hasNext: true,
    previousIndex: 1,
    nextIndex: 5,
  });
  assert.deepEqual(resolveMangaChapterStepAvailability(toc, 5), {
    hasPrevious: true,
    hasNext: false,
    previousIndex: 3,
    nextIndex: undefined,
  });

  // 0-page guard: never displays "1 / 0" and keeps slider bounds valid and disabled.
  assert.deepEqual(resolveMangaPageIndicator(0, 0), {
    current: 0,
    total: 0,
    text: '0 / 0',
    sliderValue: 1,
    sliderMin: 1,
    sliderMax: 2,
    sliderEnabled: false,
    canPreviousPage: false,
    canNextPage: false,
  });
  assert.deepEqual(resolveMangaPageIndicator(-1, Number.NaN), {
    current: 0,
    total: 0,
    text: '0 / 0',
    sliderValue: 1,
    sliderMin: 1,
    sliderMax: 2,
    sliderEnabled: false,
    canPreviousPage: false,
    canNextPage: false,
  });

  // Single-page and multi-page formatting + ordinal clamping.
  assert.deepEqual(resolveMangaPageIndicator(0, 1), {
    current: 1,
    total: 1,
    text: '1 / 1',
    sliderValue: 1,
    sliderMin: 1,
    sliderMax: 2,
    sliderEnabled: false,
    canPreviousPage: false,
    canNextPage: false,
  });
  assert.deepEqual(resolveMangaPageIndicator(2, 5), {
    current: 3,
    total: 5,
    text: '3 / 5',
    sliderValue: 3,
    sliderMin: 1,
    sliderMax: 5,
    sliderEnabled: true,
    canPreviousPage: true,
    canNextPage: true,
  });
  assert.equal(resolveMangaPageIndicator(99, 5).text, '5 / 5');
  assert.equal(resolveMangaPageIndicator(-5, 5).text, '1 / 5');
});

test('manga screenTimeout handles system, alwaysOn, timed expiry, interaction re-arm, and background release', () => {
  assert.deepEqual(resolveMangaScreenTimeout('system', true), { kind: 'none', keepScreenOn: false, durationMs: 0 });
  assert.deepEqual(resolveMangaScreenTimeout(undefined, true), { kind: 'none', keepScreenOn: false, durationMs: 0 });
  assert.deepEqual(resolveMangaScreenTimeout('alwaysOn', false), { kind: 'none', keepScreenOn: false, durationMs: 0 });
  assert.deepEqual(resolveMangaScreenTimeout('alwaysOn', true), { kind: 'always', keepScreenOn: true, durationMs: 0 });
  assert.deepEqual(resolveMangaScreenTimeout('oneMinute', true), { kind: 'timed', keepScreenOn: true, durationMs: 60_000 });
  assert.deepEqual(resolveMangaScreenTimeout('fiveMinutes', true), { kind: 'timed', keepScreenOn: true, durationMs: 300_000 });
  assert.deepEqual(resolveMangaScreenTimeout('tenMinutes', true), { kind: 'timed', keepScreenOn: true, durationMs: 600_000 });

  let nextTimerId = 1;
  const scheduled: Array<{ id: number; delayMs: number; callback: () => void }> = [];
  const cancelled: number[] = [];
  const controller = new MangaScreenAwakeController({
    schedule: (callback: () => void, delayMs: number): number => {
      const id = nextTimerId++;
      scheduled.push({ id, delayMs, callback });
      return id;
    },
    cancel: (timerId: number): void => {
      cancelled.push(timerId);
    },
  });

  let expirations = 0;
  // 'system' never keeps screen on or schedules timers.
  assert.equal(controller.sync('system', true, () => { expirations++; }), false);
  assert.equal(scheduled.length, 0);

  // 'alwaysOn' keeps screen on without scheduling a timer; background releases it; foreground restores it.
  assert.equal(controller.sync('alwaysOn', true, () => { expirations++; }), true);
  assert.equal(scheduled.length, 0);
  assert.equal(controller.sync('alwaysOn', false, () => { expirations++; }), false);
  assert.equal(controller.isKeepScreenOn(), false);
  assert.equal(controller.sync('alwaysOn', true, () => { expirations++; }), true);

  // Timed option ('oneMinute'): sync arms timer once; subsequent sync with same key does not reset it.
  assert.equal(controller.sync('oneMinute', true, () => { expirations++; }), true);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].delayMs, 60_000);
  assert.equal(controller.sync('oneMinute', true, () => { expirations++; }), true);
  assert.equal(scheduled.length, 1);

  // Interaction re-arm cancels prior timer and schedules a fresh one; stale callback is ignored.
  assert.equal(controller.rearm('oneMinute', true, () => { expirations++; }), true);
  assert.deepEqual(cancelled, [1]);
  assert.equal(scheduled.length, 2);
  scheduled[0].callback();
  assert.equal(controller.isKeepScreenOn(), true);
  assert.equal(expirations, 0);

  // Active timer expiry releases keepScreenOn and invokes onExpire; same-key sync keeps it off until re-armed.
  scheduled[1].callback();
  assert.equal(controller.isKeepScreenOn(), false);
  assert.equal(expirations, 1);
  assert.equal(controller.sync('oneMinute', true, () => { expirations++; }), false);

  // Re-arming after expiry restores keepScreenOn; backgrounding cancels timer and releases lease.
  assert.equal(controller.rearm('fiveMinutes', true, () => { expirations++; }), true);
  assert.equal(scheduled.length, 3);
  assert.equal(scheduled[2].delayMs, 300_000);
  assert.equal(controller.sync('fiveMinutes', false, () => { expirations++; }), false);
  assert.deepEqual(cancelled, [1, 3]);
  assert.equal(controller.isKeepScreenOn(), false);
  scheduled[2].callback();
  assert.equal(expirations, 1);
});
