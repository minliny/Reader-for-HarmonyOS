import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READER_CONTROL_DIRECTORY_TAB_GAP,
  READER_CONTROL_SEARCH_ROW_HEIGHT,
  readerControlDirectoryCatalogViewportHeight,
  readerControlReplaceEndpoint,
  resolveReaderControlSearchEditingContext,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryGeometry.ts';
import { readerControlCandidateWidths } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { ReaderInsetsVp, ReaderRectVp, ReaderWindowMetricsSnapshot } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';

test('readerControlCandidateWidths returns bounded quick and full widths at 320vp, 390vp, and 590x400', () => {
  for (const [width, height] of [[320, 680], [390, 844], [590, 400]] as const) {
    const viewport = new ReaderRectVp(0, 0, width, height);
    const metrics = new ReaderWindowMetricsSnapshot(viewport, viewport, new ReaderInsetsVp(0, 0, 0, 0));
    const widths = readerControlCandidateWidths(width, height, false, metrics);
    assert.ok(widths.length > 0, `${width}x${height} must yield at least one candidate`);
    for (const candidate of widths) {
      assert.ok(candidate.panelWidthVp > 0 && candidate.panelWidthVp <= width);
      assert.ok(candidate.fullContentWidthVp > 0 && candidate.fullContentWidthVp < candidate.panelWidthVp);
      assert.ok(candidate.quickContentWidthVp > 0 && candidate.quickContentWidthVp < candidate.fullContentWidthVp);
    }
    const direct = readerControlCandidateWidths(width, height, false, metrics, true);
    assert.equal(direct.length, 1);
    assert.equal(direct[0].panelWidthVp, width);
  }
});

test('resolveReaderControlSearchEditingContext preserves intrinsic reveal bounds across scales and keyboard caps', () => {
  const field = new ReaderRectVp(24, 180, 290, 36);
  const idleContext = resolveReaderControlSearchEditingContext(field, 320, false, 1.0, 400);
  const withResults = resolveReaderControlSearchEditingContext(field, 320, true, 1.0, 400);
  assert.equal(idleContext.left, 18);
  assert.equal(idleContext.top, 174);
  assert.equal(idleContext.width, 308);
  assert.ok(withResults.height > idleContext.height);
  assert.equal(withResults.height, 48 + READER_CONTROL_SEARCH_ROW_HEIGHT + 6);

  const scaled = resolveReaderControlSearchEditingContext(field, 320, false, 2.0, 400);
  assert.ok(scaled.height > idleContext.height);

  const capped = resolveReaderControlSearchEditingContext(field, 320, true, 1.0, 80);
  assert.equal(capped.height, 64);

  const floorCapped = resolveReaderControlSearchEditingContext(field, 320, true, 1.0, 20);
  assert.equal(floorCapped.height, 48);
});

test('readerControlDirectoryCatalogViewportHeight and readerControlReplaceEndpoint enforce exact thresholds', () => {
  assert.equal(READER_CONTROL_DIRECTORY_TAB_GAP, 6);
  assert.equal(readerControlDirectoryCatalogViewportHeight(500, 38), 500 - 50 - 6);
  assert.equal(readerControlDirectoryCatalogViewportHeight(500, 20), 500 - 44 - 6);
  assert.equal(readerControlDirectoryCatalogViewportHeight(30, 38), 0);

  assert.equal(readerControlReplaceEndpoint(0, true), 'quick');
  assert.equal(readerControlReplaceEndpoint(1, true), 'full');
  assert.equal(readerControlReplaceEndpoint(0.5, true), 'none');
  assert.equal(readerControlReplaceEndpoint(0, false), 'none');
  assert.equal(readerControlReplaceEndpoint(1, false), 'none');
  assert.equal(readerControlReplaceEndpoint(Number.NaN, true), 'quick');
});
