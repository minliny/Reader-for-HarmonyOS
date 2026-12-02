import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ReaderRectVp,
  ReaderWindowMetricsSnapshot,
  readerVerticalFoldCrease,
  readerWideSettingsFoldSplitLayout,
} from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';

function makeWindowMetrics(
  width: number,
  height: number,
  foldable: boolean,
  foldStatus: 'unknown' | 'expanded' | 'folded' | 'halfFolded',
  foldCreaseRects: ReaderRectVp[],
): ReaderWindowMetricsSnapshot {
  return new ReaderWindowMetricsSnapshot(
    new ReaderRectVp(0, 0, width, height),
    new ReaderRectVp(0, 0, width, height),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    3,
    1,
    1,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    foldable,
    foldStatus,
    foldCreaseRects,
  );
}

test('readerVerticalFoldCrease detects an unfolded vertical hinge band and ignores folded or horizontal creases', () => {
  const unfolded = makeWindowMetrics(800, 900, true, 'expanded', [new ReaderRectVp(390, 0, 20, 900)]);
  assert.deepEqual(readerVerticalFoldCrease(unfolded), { left: 390, right: 410, width: 20 });

  const folded = makeWindowMetrics(400, 900, true, 'folded', [new ReaderRectVp(190, 0, 20, 900)]);
  assert.equal(readerVerticalFoldCrease(folded), undefined);

  const horizontalHinge = makeWindowMetrics(800, 900, true, 'halfFolded', [new ReaderRectVp(0, 440, 800, 20)]);
  assert.equal(readerVerticalFoldCrease(horizontalHinge), undefined);
});

test('readerWideSettingsFoldSplitLayout moves the rail or expands the gutter to keep off a vertical fold crease', () => {
  // Default expanded rail on width=800 is 200vp, from x=14..214. A crease at 195..215 overlaps the rail edge.
  const overlapped = makeWindowMetrics(800, 900, true, 'expanded', [new ReaderRectVp(195, 0, 20, 900)]);
  const split = readerWideSettingsFoldSplitLayout(overlapped, false, 14, 10);
  assert.equal(split.railWidth, 181); // 195 - 14
  assert.ok(14 + split.railWidth + split.gap >= 219);

  // When the hinge sits completely beyond the rail + gutter (e.g. 390..410), keep standard geometry.
  const clear = makeWindowMetrics(800, 900, true, 'expanded', [new ReaderRectVp(390, 0, 20, 900)]);
  assert.deepEqual(readerWideSettingsFoldSplitLayout(clear, false, 14, 10), { railWidth: 200, gap: 10 });

  // When the hinge sits right at the gutter boundary, expand the gutter so the content pane clears the hinge.
  const gutterTouch = makeWindowMetrics(800, 900, true, 'halfFolded', [new ReaderRectVp(216, 0, 18, 900)]);
  const gutterSplit = readerWideSettingsFoldSplitLayout(gutterTouch, false, 14, 10);
  assert.equal(gutterSplit.railWidth, 200);
  assert.ok(14 + gutterSplit.railWidth + gutterSplit.gap >= 238);
});
