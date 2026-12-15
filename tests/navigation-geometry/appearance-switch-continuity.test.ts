import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveReaderRouteChromePolicy } from '../../entry/src/main/ets/app/navigation/ReaderRouteChromePolicy.ts';
import {
  resolveReaderAppearanceTransitionTiming,
  resolveReaderToggleReconcile,
  type ReaderNavigationPreferences,
} from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';
import {
  APP_FLOATING_HEADER_BAR_HEIGHT,
  APP_FLOATING_HEADER_TOP_GAP,
} from '../../entry/src/main/ets/ui/foundation/ReaderHeaderMetrics.ts';
import { readerScaledBarHeight } from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import { READER_STANDARD_PAGE_CONTENT_GAP } from '../../entry/src/main/ets/ui/layout/ReaderPageShell.ts';
import {
  readerFloatingHeaderBarFallbackHeight,
  readerImmersiveTitleFallbackHeight,
  readerNativeSecondaryContentStartInset,
  resolveReaderNativeListScrollAnchor,
  resolveReaderStandardScrollAnchor,
} from '../../entry/src/main/ets/ui/layout/ReaderScrollLayout.ts';

function prefs(override: 'systemNative' | 'unset'): ReaderNavigationPreferences {
  return { override, renderMode: 'quality' };
}

test('secondary routes and narrow settings keep single-source safeTop without Index/child inverse flip', () => {
  const safeTop = 38;
  const routes = [
    'settings',
    'downloads',
    'rulesManagement',
    'sync',
    'source',
    'sourceTools',
    'bookshelfSettings',
    'bookshelfManagement',
    'bookshelfMultiSelect',
    'detail',
    'directory',
  ] as const;

  for (const route of routes) {
    const nativePolicy = resolveReaderRouteChromePolicy({
      route,
      navigationAppearance: prefs('systemNative'),
      statusBarTopInset: safeTop,
      expandedLayout: false,
      embeddedWide: false,
      mangaOwnsEdges: false,
      readerSessionActive: false,
      directoryReturnTarget: 'detail',
    });
    const classicPolicy = resolveReaderRouteChromePolicy({
      route,
      navigationAppearance: prefs('unset'),
      statusBarTopInset: safeTop,
      expandedLayout: false,
      embeddedWide: false,
      mangaOwnsEdges: false,
      readerSessionActive: false,
      directoryReturnTarget: 'detail',
    });

    assert.equal(nativePolicy.ownsEdgeTop, true, `${route} native ownsEdgeTop`);
    assert.equal(classicPolicy.ownsEdgeTop, true, `${route} classic ownsEdgeTop`);
    assert.equal(nativePolicy.indexTopSafeInset, 0, `${route} native indexTopSafeInset`);
    assert.equal(classicPolicy.indexTopSafeInset, 0, `${route} classic indexTopSafeInset`);
    assert.equal(nativePolicy.headerTopSafeInset, safeTop, `${route} native headerTopSafeInset`);
    assert.equal(classicPolicy.headerTopSafeInset, safeTop, `${route} classic headerTopSafeInset`);
    assert.equal(nativePolicy.nestedStackExtendsEdges, true, `${route} native nestedStackExtendsEdges`);
    assert.equal(classicPolicy.nestedStackExtendsEdges, true, `${route} classic nestedStackExtendsEdges`);
    assert.equal(nativePolicy.headerMode, 'nativeEdge');
    assert.equal(classicPolicy.headerMode, 'floatingPill');
  }
});

test('secondary page scroll anchor compensates 16vp/22vp startInset delta across 1.0x..2.4x font scales', () => {
  const safeTop = 38;
  const lineHeight = 24; // TYPE_PAGE_TITLE.lineHeightFp
  const cases: ReadonlyArray<[number, number]> = [
    [1.0, 16],
    [1.3, 16],
    [1.6, 16],
    [2.0, 16],
    [2.4, 22],
  ];

  for (const [scale, expectedDelta] of cases) {
    const nativeStartInset = readerNativeSecondaryContentStartInset(safeTop);
    const classicBarHeight = readerScaledBarHeight(APP_FLOATING_HEADER_BAR_HEIGHT, lineHeight, scale, 0);
    const classicStartInset = safeTop + APP_FLOATING_HEADER_TOP_GAP + classicBarHeight + READER_STANDARD_PAGE_CONTENT_GAP;
    assert.equal(classicStartInset - nativeStartInset, expectedDelta, `scale=${scale} delta`);

    // Native -> Classic preserves exact screen Y for scrolled item
    const toClassic = resolveReaderStandardScrollAnchor({
      previousStartInset: nativeStartInset,
      nextStartInset: classicStartInset,
      previousImmersiveTitleHeight: 0,
      nextImmersiveTitleHeight: 0,
      currentOffsetY: 200,
      chromeChanged: true,
    });
    assert.equal(toClassic.compensate, true, `scale=${scale} native->classic compensate`);
    assert.equal(toClassic.deltaY, expectedDelta);
    assert.equal(toClassic.targetOffsetY, 200 + expectedDelta);
    assert.equal(classicStartInset - toClassic.targetOffsetY, nativeStartInset - 200);

    // Classic -> Native reverses the exact delta back to 200
    const toNative = resolveReaderStandardScrollAnchor({
      previousStartInset: classicStartInset,
      nextStartInset: nativeStartInset,
      previousImmersiveTitleHeight: 0,
      nextImmersiveTitleHeight: 0,
      currentOffsetY: toClassic.targetOffsetY,
      chromeChanged: true,
    });
    assert.equal(toNative.compensate, true, `scale=${scale} classic->native compensate`);
    assert.equal(toNative.deltaY, -expectedDelta);
    assert.equal(toNative.targetOffsetY, 200);

    // At top (offset === 0): stays at 0 without forcing scrollEdge(Edge.Top)
    const atTop = resolveReaderStandardScrollAnchor({
      previousStartInset: nativeStartInset,
      nextStartInset: classicStartInset,
      previousImmersiveTitleHeight: 0,
      nextImmersiveTitleHeight: 0,
      currentOffsetY: 0,
      chromeChanged: true,
    });
    assert.equal(atTop.compensate, false);
    assert.equal(atTop.targetOffsetY, 0);
  }
});

test('settings home immersive title switch preserves scroll anchor instead of resetting to top', () => {
  const safeTop = 38;
  const nativeStartInset = safeTop;
  const classicStartInset = safeTop + APP_FLOATING_HEADER_TOP_GAP + APP_FLOATING_HEADER_BAR_HEIGHT + READER_STANDARD_PAGE_CONTENT_GAP;
  const toClassic = resolveReaderStandardScrollAnchor({
    previousStartInset: nativeStartInset,
    nextStartInset: classicStartInset,
    previousImmersiveTitleHeight: 52,
    nextImmersiveTitleHeight: 0,
    currentOffsetY: 180,
    chromeChanged: true,
  });
  assert.equal(toClassic.compensate, true);
  assert.equal(toClassic.deltaY, 16);
  assert.equal(toClassic.targetOffsetY, 196);

  const toNative = resolveReaderStandardScrollAnchor({
    previousStartInset: classicStartInset,
    nextStartInset: nativeStartInset,
    previousImmersiveTitleHeight: 0,
    nextImmersiveTitleHeight: 52,
    currentOffsetY: 196,
    chromeChanged: true,
  });
  assert.equal(toNative.compensate, true);
  assert.equal(toNative.deltaY, -16);
  assert.equal(toNative.targetOffsetY, 180);
});

test('ReaderToggle reconciliation avoids 3-stage snap-back while saving and rolls back on failure/rejection', () => {
  // Async save in flight: stays at pending value without incrementing nativeRevision back to old value
  assert.equal(
    resolveReaderToggleReconcile({
      ownerValue: true,
      pendingValue: false,
      isBusy: true,
      settleCheck: false,
    }),
    'none',
  );
  assert.equal(
    resolveReaderToggleReconcile({
      ownerValue: true,
      pendingValue: false,
      isBusy: true,
      settleCheck: true,
    }),
    'none',
  );

  // Async save succeeded and owner published new value: clear pending without recreating toggle
  assert.equal(
    resolveReaderToggleReconcile({
      ownerValue: false,
      pendingValue: false,
      isBusy: false,
      settleCheck: true,
    }),
    'clearPending',
  );

  // Async save failed (even when control disabled while cooling down): snap back to ownerValue
  assert.equal(
    resolveReaderToggleReconcile({
      ownerValue: true,
      pendingValue: false,
      isBusy: false,
      settleCheck: true,
    }),
    'resetToOwner',
  );
});

test('appearance transition timing enforces 180-220ms total fade and direct switch in reduced motion', () => {
  const normal = resolveReaderAppearanceTransitionTiming(false);
  assert.equal(normal.reducedMotion, false);
  assert.ok(normal.totalMs >= 180 && normal.totalMs <= 220, `totalMs=${normal.totalMs}`);
  assert.ok(normal.outgoingDurationMs >= 80 && normal.outgoingDurationMs <= 120, `out=${normal.outgoingDurationMs}`);
  assert.ok(normal.incomingDurationMs >= 120 && normal.incomingDurationMs <= 180, `in=${normal.incomingDurationMs}`);
  assert.equal(normal.incomingDelayMs + normal.incomingDurationMs, normal.totalMs);

  const reduced = resolveReaderAppearanceTransitionTiming(true);
  assert.equal(reduced.reducedMotion, true);
  assert.equal(reduced.totalMs, 0);
  assert.equal(reduced.outgoingDurationMs, 0);
  assert.equal(reduced.incomingDelayMs, 0);
  assert.equal(reduced.incomingDurationMs, 0);
});

test('native-list scroll anchor keeps top resting flush below header and avoids shifting scrolled items', () => {
  const safeTop = 38;
  const lineHeight = 24;
  for (const scale of [1.0, 1.3, 1.6, 2.0, 2.4]) {
    const nativeStartInset = readerNativeSecondaryContentStartInset(safeTop);
    const classicBarHeight = readerScaledBarHeight(APP_FLOATING_HEADER_BAR_HEIGHT, lineHeight, scale, 0);
    const classicStartInset = safeTop + APP_FLOATING_HEADER_TOP_GAP + classicBarHeight + READER_STANDARD_PAGE_CONTENT_GAP;

    // Resting at top in Native -> Classic: re-anchors to -classicStartInset so pill doesn't overlap item 0
    const atTopToClassic = resolveReaderNativeListScrollAnchor({
      previousStartInset: nativeStartInset,
      nextStartInset: classicStartInset,
      rawOffsetY: -nativeStartInset,
      chromeChanged: true,
    });
    assert.equal(atTopToClassic.restingAtTop, true);
    assert.equal(atTopToClassic.compensate, true);
    assert.equal(atTopToClassic.targetOffsetY, -classicStartInset);

    // Scrolled deep down (rawOffsetY > 0): item 0 screen Y is independent of contentStartOffset, no compensation needed
    const scrolled = resolveReaderNativeListScrollAnchor({
      previousStartInset: nativeStartInset,
      nextStartInset: classicStartInset,
      rawOffsetY: 160,
      chromeChanged: true,
    });
    assert.equal(scrolled.restingAtTop, false);
    assert.equal(scrolled.compensate, false);
    assert.equal(scrolled.targetOffsetY, 160);

    // Shallow scroll (10vp past Classic pill) switching Classic -> Native: clamps to -nativeStartInset
    const shallowToNative = resolveReaderNativeListScrollAnchor({
      previousStartInset: classicStartInset,
      nextStartInset: nativeStartInset,
      rawOffsetY: 10 - classicStartInset,
      chromeChanged: true,
    });
    assert.equal(shallowToNative.restingAtTop, false);
    assert.equal(shallowToNative.compensate, true);
    assert.equal(shallowToNative.targetOffsetY, -nativeStartInset);
  }
});

test('immersive large title fallback height scales deterministically across 1.0x..2.4x for settings-home switch', () => {
  const expected: ReadonlyArray<[number, number]> = [
    [1.0, 52],
    [1.3, 52],
    [1.6, 64],
    [2.0, 80],
    [2.4, 96],
  ];
  for (const [scale, height] of expected) {
    assert.equal(readerImmersiveTitleFallbackHeight(scale), height, `scale=${scale}`);
  }

  // At 2.4x font scale, settings-home Classic->Native switch predicts 96vp large title immediately even if unmounted
  const safeTop = 38;
  const classicBarHeight = readerScaledBarHeight(APP_FLOATING_HEADER_BAR_HEIGHT, 24, 2.4, 0);
  const classicStartInset = safeTop + APP_FLOATING_HEADER_TOP_GAP + classicBarHeight + READER_STANDARD_PAGE_CONTENT_GAP; // 38 + 74 = 112
  const toNative24 = resolveReaderStandardScrollAnchor({
    previousStartInset: classicStartInset,
    nextStartInset: safeTop,
    previousImmersiveTitleHeight: 0,
    nextImmersiveTitleHeight: readerImmersiveTitleFallbackHeight(2.4),
    currentOffsetY: 200,
    chromeChanged: true,
  });
  assert.equal(toNative24.deltaY, safeTop + 96 - classicStartInset); // +22vp
  assert.equal(toNative24.compensate, true);
  assert.equal(toNative24.targetOffsetY, 200 + (safeTop + 96 - classicStartInset));
});

test('ReaderCatalogContent inset anchor request handles both Native->Classic and Classic->Native negative deltas', () => {
  const safeTop = 38;
  const cases: ReadonlyArray<[number, number]> = [
    [1.0, 16],
    [1.3, 16],
    [1.6, 16],
    [2.0, 16],
    [2.4, 22],
  ];
  for (const [scale, delta] of cases) {
    const nativeStartInset = readerNativeSecondaryContentStartInset(safeTop);
    const classicBarHeight = readerScaledBarHeight(APP_FLOATING_HEADER_BAR_HEIGHT, 24, scale, 0);
    const classicStartInset = safeTop + APP_FLOATING_HEADER_TOP_GAP + classicBarHeight + READER_STANDARD_PAGE_CONTENT_GAP;

    const toClassic = resolveReaderStandardScrollAnchor({
      previousStartInset: nativeStartInset,
      nextStartInset: classicStartInset,
      previousImmersiveTitleHeight: 0,
      nextImmersiveTitleHeight: 0,
      currentOffsetY: 300,
      chromeChanged: true,
    });
    assert.equal(toClassic.compensate, true);
    assert.equal(toClassic.deltaY, delta);
    assert.equal(toClassic.targetOffsetY, 300 + delta);

    const toNative = resolveReaderStandardScrollAnchor({
      previousStartInset: classicStartInset,
      nextStartInset: nativeStartInset,
      previousImmersiveTitleHeight: 0,
      nextImmersiveTitleHeight: 0,
      currentOffsetY: toClassic.targetOffsetY,
      chromeChanged: true,
    });
    assert.equal(toNative.compensate, true);
    assert.equal(toNative.deltaY, -delta);
    assert.equal(toNative.targetOffsetY, 300);
  }
});

test('ReaderFullDirectory floating fallback bar height scales at 2.4x so Native->Classic uses 22vp immediately', () => {
  const safeTop = 38;
  assert.equal(readerFloatingHeaderBarFallbackHeight(1.0, 24, false), 52);
  assert.equal(readerFloatingHeaderBarFallbackHeight(2.0, 24, false), 52);
  assert.equal(readerFloatingHeaderBarFallbackHeight(2.4, 24, false), 58);
  assert.equal(readerFloatingHeaderBarFallbackHeight(2.4, 24, true), Math.ceil(35 * 2.4) + 12);

  const nativeStartInset = readerNativeSecondaryContentStartInset(safeTop);
  const classicStart24 = safeTop + APP_FLOATING_HEADER_TOP_GAP +
    readerFloatingHeaderBarFallbackHeight(2.4, 24, false) + READER_STANDARD_PAGE_CONTENT_GAP;
  assert.equal(classicStart24 - nativeStartInset, 22);
});
