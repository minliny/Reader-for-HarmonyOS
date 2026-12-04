import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_FLOATING_HEADER_BAR_HEIGHT, BOOKSHELF_HEADER_TITLE_LINE_HEIGHT,
  resolveSearchHeaderField, SEARCH_HEADER_BAR_VERTICAL_PADDING }
  from '../../entry/src/main/ets/ui/foundation/ReaderHeaderMetrics.ts';
import { readerLibraryHeaderContentHeight } from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import { readerCompactSearchHeight, readerSearchActionWidth, readerSearchControlHeight,
  readerSearchControlVisualHeight, SEARCH_CAPSULE_EMPTY_CHROME, SEARCH_CAPSULE_HEIGHT }
  from '../../entry/src/main/ets/ui/foundation/ReaderSearchControlGeometry.ts';

test('at standard text size both enclosing borders count towards the authored shelf height', () => {
  for (const border of [0, 1, 2]) {
    const content = readerLibraryHeaderContentHeight(APP_FLOATING_HEADER_BAR_HEIGHT, BOOKSHELF_HEADER_TITLE_LINE_HEIGHT, 1, border);
    assert.equal(content + 2 * border, 52);
  }
});

test('at standard text size the search capsule stays concentric during the 52vp shelf transition', () => {
  const border = 1;
  const controlHeight = readerSearchControlHeight(1);
  const visualHeight = readerSearchControlVisualHeight(1);
  const expanded = controlHeight + 2 * SEARCH_HEADER_BAR_VERTICAL_PADDING;
  const inset = border + SEARCH_HEADER_BAR_VERTICAL_PADDING + (controlHeight - visualHeight) / 2;
  assert.equal(controlHeight, 44);
  assert.equal(visualHeight, 36);
  assert.equal(inset, 8);
  for (const progress of [0, .5, 1]) {
    const height = readerLibraryHeaderContentHeight(APP_FLOATING_HEADER_BAR_HEIGHT,
      BOOKSHELF_HEADER_TITLE_LINE_HEIGHT, 1, border, expanded, progress) + 2 * border;
    assert.equal(height, 52);
    assert.equal(visualHeight / 2 + inset, height / 2);
  }
});

test('shelf search expands smoothly to the control lane plus the search header padding', () => {
  const fontScale = 2;
  const border = 1;
  const expanded = readerSearchControlHeight(fontScale) + 2 * SEARCH_HEADER_BAR_VERTICAL_PADDING;
  const render = (progress: number) => readerLibraryHeaderContentHeight(APP_FLOATING_HEADER_BAR_HEIGHT,
    BOOKSHELF_HEADER_TITLE_LINE_HEIGHT, fontScale, border, expanded, progress);
  assert.equal(render(0), 56);
  assert.equal(render(.5), 65);
  assert.equal(render(1), 74);
});

test('shelf search wraps its action only when the compact query prompt no longer fits', () => {
  const compactLane = 320 - 2 * 16 - 2 - 49 - 7;
  assert.deepEqual(resolveSearchHeaderField(compactLane, readerSearchActionWidth(false, 1),
    SEARCH_CAPSULE_EMPTY_CHROME, 14), { width: 166, stacked: false, shortPlaceholder: false });
  assert.deepEqual(resolveSearchHeaderField(compactLane, readerSearchActionWidth(false, 2),
    SEARCH_CAPSULE_EMPTY_CHROME, 28), { width: 230, stacked: true, shortPlaceholder: true });
  assert.deepEqual(resolveSearchHeaderField(340, readerSearchActionWidth(false, 2),
    SEARCH_CAPSULE_EMPTY_CHROME, 28), { width: 250, stacked: false, shortPlaceholder: false });
});

test('compact search border boxes grow only as needed for the full scaled line', () => {
  assert.equal(readerCompactSearchHeight(SEARCH_CAPSULE_HEIGHT, 20, 1), 36);
  assert.equal(readerCompactSearchHeight(SEARCH_CAPSULE_HEIGHT, 20, 2), 42);
  assert.equal(readerCompactSearchHeight(SEARCH_CAPSULE_HEIGHT, 18, 2), 38);
  assert.equal(readerCompactSearchHeight(40, 18, 1), 40);
  assert.equal(readerCompactSearchHeight(40, 18, 2), 40);
});
