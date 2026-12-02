import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ReaderRectVp,
  ReaderWindowMetricsSnapshot,
  readerVerticalFoldCrease,
  readerWideSettingsFoldSplitLayout,
} from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import { resolveReaderReadingLayout, READER_FACING_CHAPTER_GAP_VP } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import {
  READER_HAPTIC_EFFECT_CLOCK_TIMER,
  READER_HAPTIC_EFFECT_HARD,
  READER_HAPTIC_EFFECT_SOFT,
  resolveReaderHapticCommand,
} from '../../entry/src/main/ets/ui/controls/ReaderTouchHapticPolicy.ts';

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

test('resolveReaderReadingLayout widens spread facing gutter to clear a centered vertical fold crease', () => {
  const noCrease = makeWindowMetrics(800, 900, false, 'unknown', []);
  const baseline = resolveReaderReadingLayout(800, 900, true, noCrease, false, undefined, 0, 0, 'spread');
  assert.equal(baseline.facingChapterGap, READER_FACING_CHAPTER_GAP_VP);
  assert.ok(baseline.facingChapterWidth > 0);

  const foldedCrease = makeWindowMetrics(800, 900, true, 'expanded', [new ReaderRectVp(388, 0, 24, 900)]);
  const adjusted = resolveReaderReadingLayout(800, 900, true, foldedCrease, false, undefined, 0, 0, 'spread');
  assert.ok(adjusted.facingChapterGap >= 48);
  assert.ok(adjusted.facingChapterWidth > 0);
  const gutterLeft = adjusted.contentLeft + adjusted.bodyWidth();
  const gutterRight = gutterLeft + adjusted.facingChapterGap;
  assert.ok(gutterLeft <= 388);
  assert.ok(gutterRight >= 412);
});

test('resolveReaderHapticCommand selects tiered presets with clean duration fallback', () => {
  const allSupported = (): boolean => true;
  const noneSupported = (): boolean => false;
  assert.deepEqual(resolveReaderHapticCommand('tap', allSupported),
    { type: 'preset', effectId: READER_HAPTIC_EFFECT_SOFT, count: 1, intensity: 70 });
  assert.deepEqual(resolveReaderHapticCommand('tick', allSupported),
    { type: 'preset', effectId: READER_HAPTIC_EFFECT_CLOCK_TIMER, count: 1, intensity: 50 });
  assert.deepEqual(resolveReaderHapticCommand('boundary', allSupported),
    { type: 'preset', effectId: READER_HAPTIC_EFFECT_HARD, count: 1, intensity: 80 });

  assert.deepEqual(resolveReaderHapticCommand('tap', noneSupported), { type: 'time', duration: 10 });
  assert.deepEqual(resolveReaderHapticCommand('tick', noneSupported), { type: 'time', duration: 6 });
  assert.deepEqual(resolveReaderHapticCommand('boundary', noneSupported), { type: 'time', duration: 12 });
});
