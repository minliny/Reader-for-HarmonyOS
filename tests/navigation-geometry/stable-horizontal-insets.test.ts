import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ReaderInsetsVp,
  ReaderRectVp,
  ReaderWindowMetricsSnapshot,
  readerContentSafeHorizontal,
  readerStableContentSafeHorizontal,
  readerStableVisualSafeLeft,
  readerStableVisualSafeRight,
  readerWindowRevisionChanges,
} from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import { resolveReaderReadingLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { ReaderHorizontalSafeAreaMeasurement } from '../../entry/src/main/ets/app/ReaderHorizontalSafeAreaMeasurement.ts';

const empty = { system: 0, cutout: 0, gesture: 0, navigation: 0 };

test('X-P1-2: landscape side navigation bar hide/reveal preserves left/right safe-area baselines', () => {
  const measurement = new ReaderHorizontalSafeAreaMeasurement();
  const visibleLeft = { system: 36, cutout: 0, gesture: 36, navigation: 36 };
  const visibleRight = { system: 0, cutout: 0, gesture: 16, navigation: 0 };
  const base = measurement.observe('display-land', true, visibleLeft, visibleRight, 'stable');
  assert.deepEqual(base, {
    visualLeft: 36,
    interactiveLeft: 36,
    visualRight: 0,
    interactiveRight: 16,
    restored: true,
  });
  for (const phase of ['hidden', 'revealing'] as const) {
    assert.deepEqual(measurement.observe('display-land', true, empty, empty, phase), {
      visualLeft: 36,
      interactiveLeft: 36,
      visualRight: 0,
      interactiveRight: 16,
      restored: false,
    });
  }
  assert.deepEqual(measurement.observe('display-land', true, visibleLeft, visibleRight, 'revealing'), base);
});

test('X-P1-2: resolveReaderReadingLayout locks landscape bodyWidth against systemInsets.left/right collapse', () => {
  const rect = new ReaderRectVp(0, 0, 844, 390);
  const shown = new ReaderWindowMetricsSnapshot(
    rect,
    rect,
    new ReaderInsetsVp(36, 0, 0, 0),
    new ReaderInsetsVp(0, 0, 0, 0),
    new ReaderInsetsVp(36, 0, 16, 0),
    new ReaderInsetsVp(36, 0, 0, 0),
    new ReaderInsetsVp(),
    3,
    1,
    1,
    true,
    0,
    new ReaderRectVp(),
    new ReaderRectVp(),
    undefined,
    undefined,
    undefined,
    0,
    0,
    0,
    0,
    false,
    'unknown',
    [],
    36,
    36,
    16,
    0,
  );
  const hidden = new ReaderWindowMetricsSnapshot(
    rect,
    rect,
    new ReaderInsetsVp(0, 0, 0, 0),
    new ReaderInsetsVp(0, 0, 0, 0),
    new ReaderInsetsVp(0, 0, 0, 0),
    new ReaderInsetsVp(0, 0, 0, 0),
    new ReaderInsetsVp(),
    3,
    1,
    2,
    true,
    0,
    new ReaderRectVp(),
    new ReaderRectVp(),
    undefined,
    undefined,
    undefined,
    0,
    0,
    0,
    0,
    false,
    'unknown',
    [],
    36,
    36,
    16,
    0,
  );

  assert.equal(readerContentSafeHorizontal(hidden), 0);
  assert.equal(readerStableVisualSafeLeft(hidden), 36);
  assert.equal(readerStableVisualSafeRight(hidden), 0);
  assert.equal(readerStableContentSafeHorizontal(hidden), 36);

  const layoutShown = resolveReaderReadingLayout(844, 390, true, shown);
  const layoutHidden = resolveReaderReadingLayout(844, 390, true, hidden);
  assert.equal(
    layoutHidden.bodyWidth(),
    layoutShown.bodyWidth(),
    'hiding landscape side navigation bar must not widen body and trigger text reflow',
  );
  assert.equal(layoutHidden.contentLeft, layoutShown.contentLeft);
  assert.equal(layoutHidden.contentRight, layoutShown.contentRight);
  assert.equal(readerWindowRevisionChanges(shown, { ...hidden, systemInsets: shown.systemInsets, gestureInsets: shown.gestureInsets, navigationInsets: shown.navigationInsets, stableSafeLeft: 0 } as ReaderWindowMetricsSnapshot).avoidance, true);
});

test('X-P1-2: delayed side inset restoration keeps reveal phase holding baseline after top/bottom already restored', () => {
  const measurement = new ReaderHorizontalSafeAreaMeasurement();
  const visibleLeft = { system: 36, cutout: 0, gesture: 36, navigation: 36 };
  const visibleRight = { system: 0, cutout: 0, gesture: 16, navigation: 0 };
  measurement.observe('display-land', true, visibleLeft, visibleRight, 'stable');

  // Top/bottom bars finished revealing, horizontal reveal pending stays 'revealing' while live side inset is still 0.
  let horizontalRevealPending = true;
  const stillZero = measurement.observe('display-land', true, empty, empty, horizontalRevealPending ? 'revealing' : 'stable');
  assert.equal(stillZero.restored, false);
  assert.equal(stillZero.visualLeft, 36);
  if (stillZero.restored) horizontalRevealPending = false;
  assert.equal(horizontalRevealPending, true, 'pending flag must remain set until horizontal inset actually restores');

  // Next frame reports full side insets again -> restored flips true and clears pending flag.
  const restored = measurement.observe('display-land', true, visibleLeft, visibleRight, horizontalRevealPending ? 'revealing' : 'stable');
  assert.equal(restored.restored, true);
  assert.equal(restored.visualLeft, 36);
  if (restored.restored) horizontalRevealPending = false;
  assert.equal(horizontalRevealPending, false);
});
