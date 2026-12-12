import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readerLibrarySearchBarHeight,
  SEARCH_BAR_CLASSIC_HEIGHT,
  SEARCH_BAR_NATIVE_HEIGHT,
} from '../../entry/src/main/ets/ui/foundation/ReaderHeaderMetrics.ts';
import {
  readerCompactSearchHeight,
  readerSearchControlHeight,
  readerSearchControlVisualHeight,
  readerSearchHistoryChipMinHeight,
  readerSearchSubmitLabelFontScale,
  SEARCH_CAPSULE_HEIGHT,
  SEARCH_SUBMIT_MAX_WIDTH,
  SEARCH_SUBMIT_MIN_WIDTH,
} from '../../entry/src/main/ets/ui/foundation/ReaderSearchControlGeometry.ts';

test('single-row library search bar keeps concentric controls at standard text size', () => {
  const controlHeight = readerSearchControlHeight(1);
  const visualHeight = readerSearchControlVisualHeight(1);
  assert.equal(controlHeight, 44);
  assert.equal(visualHeight, 36);
  assert.equal(readerLibrarySearchBarHeight(true, 1), SEARCH_BAR_NATIVE_HEIGHT);
  assert.equal(readerLibrarySearchBarHeight(false, 1), SEARCH_BAR_CLASSIC_HEIGHT);
  assert.equal(readerLibrarySearchBarHeight(true, 1), 56);
  assert.equal(readerLibrarySearchBarHeight(false, 1), 52);
});

test('single-row search bar grows monotonically without 1.5x height inversion or 1.6x jump', () => {
  const scales = [1.0, 1.25, 1.5, 1.6, 1.75, 2.0];
  for (const nativeChrome of [true, false]) {
    let previous = 0;
    for (const scale of scales) {
      const barHeight = readerLibrarySearchBarHeight(nativeChrome, scale);
      const controlHeight = readerSearchControlHeight(scale);
      const visualHeight = readerSearchControlVisualHeight(scale);
      assert.ok(barHeight >= previous, `native=${nativeChrome} scale=${scale} regressed: ${barHeight} < ${previous}`);
      assert.ok(barHeight >= controlHeight + 8, `native=${nativeChrome} scale=${scale}: bar ${barHeight} < control ${controlHeight} + 8`);
      assert.equal(controlHeight - visualHeight, 8);
      previous = barHeight;
    }
  }
  // At 1.5x classic chrome used to stay at 52vp while controlHeight grew to 56vp.
  assert.equal(readerSearchControlHeight(1.5), 56);
  assert.equal(readerLibrarySearchBarHeight(false, 1.5), 64);
  assert.equal(readerLibrarySearchBarHeight(true, 1.5), 68);
  assert.equal(readerLibrarySearchBarHeight(false, 2.0), 76);
  assert.equal(readerLibrarySearchBarHeight(true, 2.0), 80);
});

test('320vp narrow single-row search bar caps submit button scale so input retains editing width', () => {
  assert.equal(readerSearchSubmitLabelFontScale(1.0), 1.0);
  assert.equal(readerSearchSubmitLabelFontScale(1.25), 1.25);
  assert.equal(readerSearchSubmitLabelFontScale(2.0), 1.35);

  const viewportWidth = 320;
  const nativeHorizontalPadding = 16 * 2;
  const backButtonWidth = 44;
  const gaps = 8 * 2;
  const remainingFieldWidth = viewportWidth - nativeHorizontalPadding - backButtonWidth - gaps - SEARCH_SUBMIT_MAX_WIDTH;
  assert.ok(remainingFieldWidth >= 140, `expected >= 140vp input width on 320vp@2x, got ${remainingFieldWidth}`);
  assert.ok(SEARCH_SUBMIT_MAX_WIDTH >= SEARCH_SUBMIT_MIN_WIDTH);
});

test('history chips and invalid font scales normalize safely', () => {
  assert.equal(readerSearchControlHeight(0), 44);
  assert.equal(readerSearchControlHeight(NaN), 44);
  assert.equal(readerLibrarySearchBarHeight(true, -1), 56);
  assert.equal(readerSearchHistoryChipMinHeight(1), 36);
  assert.equal(readerSearchHistoryChipMinHeight(1.5), 45);
  assert.equal(readerSearchHistoryChipMinHeight(2), 54);
  assert.equal(readerCompactSearchHeight(SEARCH_CAPSULE_HEIGHT, 20, 1), 36);
  assert.equal(readerCompactSearchHeight(SEARCH_CAPSULE_HEIGHT, 20, 2), 42);
  assert.equal(readerCompactSearchHeight(SEARCH_CAPSULE_HEIGHT, 18, 2), 38);
  assert.equal(readerCompactSearchHeight(40, 18, 1), 40);
  assert.equal(readerCompactSearchHeight(40, 18, 2), 40);
});
