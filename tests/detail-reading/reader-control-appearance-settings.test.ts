import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READER_APPEARANCE_DEFAULT_FONT_ORDER,
  moveReaderAppearanceFontSlot,
  quickReaderAppearanceFontSlots,
  type ReaderAppearanceFontSlot,
} from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import {
  READER_CONTROL_REGULAR_DOCK_HEIGHT,
  ReaderControlMotionFrameCache,
  resolveReaderAppearanceFontGridLayout,
  resolveReaderAppearancePaperColumns,
  resolveReaderControlMoreSheetBudget,
  resolveReaderFontDragTarget,
  resolveReaderPanelControlMetrics,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { resolveReaderControlLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { readerExpandedVerticalTouchBounds } from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import {
  ReaderInsetsVp,
  ReaderRectVp,
  ReaderWindowMetricsSnapshot,
} from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';

function makeMetrics(width: number, height: number, fontScale: number): ReaderWindowMetricsSnapshot {
  return new ReaderWindowMetricsSnapshot(
    new ReaderRectVp(0, 0, width, height),
    new ReaderRectVp(0, 0, width, height),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    3,
    fontScale,
    1,
    true,
    0,
    new ReaderRectVp(0, 0, width, 0),
  );
}

test('font grid column and slot widths stay synchronized with Batch 3 content widths across viewports and scales', () => {
  const frameCache = new ReaderControlMotionFrameCache();
  const viewports = [
    { width: 320, height: 640, expanded: false },
    { width: 365.7, height: 808, expanded: false },
    { width: 390, height: 844, expanded: false },
    { width: 820, height: 844, expanded: true },
  ];
  const scales = [1.0, 1.3, 1.6, 2.0];

  for (const vp of viewports) {
    for (const scale of scales) {
      const metrics = makeMetrics(vp.width, vp.height, scale);
      const layout = resolveReaderControlLayout(vp.width, vp.height, vp.expanded, metrics, 0, undefined, true);
      const dockWidth = layout.dockWidth > 0 ? layout.dockWidth : layout.fullPanelWidth;
      const frame = frameCache.sample(
        1, 0, dockWidth, READER_CONTROL_REGULAR_DOCK_HEIGHT, layout.dockBottomGap,
        READER_CONTROL_REGULAR_DOCK_HEIGHT, layout.contentBudget, 'module', false,
      );

      // Quick-island width (horizontal inset 24vp = card 12+12, outer 0).
      const quickGrid = resolveReaderAppearanceFontGridLayout(frame.content.width, 0, -1, 24, scale);
      assert.equal(quickGrid.gridWidth, frame.content.width - 24);
      assert.ok(
        quickGrid.columns * quickGrid.itemWidth + (quickGrid.columns - 1) * quickGrid.gap <= quickGrid.gridWidth,
        `quick overflow at ${vp.width}x${vp.height} @ ${scale}x`,
      );
      assert.ok(quickGrid.itemHeight >= 44);
      if (vp.width >= 365.7) {
        assert.ok(quickGrid.columns >= 2, `expected >= 2 columns for J11 at ${vp.width} @ ${scale}x`);
      }

      // MoreDetailsSheet width (horizontal inset 24vp = card 12+12 inside MoreDetailsModuleContent).
      const sheetBudget = resolveReaderControlMoreSheetBudget(layout, metrics, 64, 16);
      const sheetGrid = resolveReaderAppearanceFontGridLayout(sheetBudget.initialNetWidth, 0, -1, 24, scale);
      assert.equal(sheetGrid.gridWidth, sheetBudget.initialNetWidth - 24);
      assert.ok(
        sheetGrid.columns * sheetGrid.itemWidth + (sheetGrid.columns - 1) * sheetGrid.gap <= sheetGrid.gridWidth,
        `sheet overflow at ${vp.width}x${vp.height} @ ${scale}x`,
      );
    }
  }

  // Live onAreaChange width overrides pre-layout estimate only while availableWidth matches; stale width resets on resize.
  const live = resolveReaderAppearanceFontGridLayout(338, 314, 338, 24, 1.0);
  assert.equal(live.gridWidth, 314);
  const resized = resolveReaderAppearanceFontGridLayout(420, 314, 338, 24, 1.0);
  assert.equal(resized.gridWidth, 420 - 24);
});

test('quickReaderAppearanceFontSlots keeps top 4 selectable fonts without import and preserves custom slot order', () => {
  const defaultQuick = quickReaderAppearanceFontSlots(READER_APPEARANCE_DEFAULT_FONT_ORDER);
  assert.deepEqual(defaultQuick, ['system', 'serif', 'sans', 'kai']);

  const withImportFirst: ReaderAppearanceFontSlot[] = [
    'import', 'custom', 'lxgwWenKai', 'serif', 'system', 'sans', 'kai', 'fangSong', 'mono', 'sourceHanSerif',
  ];
  assert.deepEqual(quickReaderAppearanceFontSlots(withImportFirst), ['custom', 'lxgwWenKai', 'serif', 'system']);
});

test('resolveReaderFontDragTarget reorders valid drops and cancels out-of-bounds, partial-row empty, and import drops', () => {
  const fullOrder = READER_APPEARANCE_DEFAULT_FONT_ORDER.slice();
  const quickSlots = quickReaderAppearanceFontSlots(fullOrder);
  const quickLayout = resolveReaderAppearanceFontGridLayout(338, 302, 338, 36, 1.0);
  assert.equal(quickLayout.columns, 4);
  const colStep = quickLayout.itemWidth + quickLayout.gap;
  const rowStep = quickLayout.itemHeight + quickLayout.gap;

  // Valid horizontal neighbor drag in quick-island: 0 -> 1.
  const neighbor = resolveReaderFontDragTarget(0, quickSlots, fullOrder, quickLayout, colStep, 0);
  assert.deepEqual(neighbor, { inBounds: true, visibleTargetIndex: 1, targetSlotIndex: 1 });
  assert.deepEqual(
    moveReaderAppearanceFontSlot(fullOrder, 0, neighbor.targetSlotIndex).slice(0, 4),
    ['serif', 'system', 'sans', 'kai'],
  );

  // Small sub-threshold jitter stays on source slot (no-op).
  const jitter = resolveReaderFontDragTarget(1, quickSlots, fullOrder, quickLayout, 8, 4);
  assert.deepEqual(jitter, { inBounds: true, visibleTargetIndex: 1, targetSlotIndex: 1 });

  // Out-of-bounds drag in quick-island (above, below single row, left, right) cancels cleanly.
  assert.equal(resolveReaderFontDragTarget(0, quickSlots, fullOrder, quickLayout, -quickLayout.itemWidth, 0).inBounds, false);
  assert.equal(resolveReaderFontDragTarget(0, quickSlots, fullOrder, quickLayout, colStep * 4.5, 0).inBounds, false);
  assert.equal(resolveReaderFontDragTarget(0, quickSlots, fullOrder, quickLayout, 0, -rowStep).inBounds, false);
  assert.equal(resolveReaderFontDragTarget(0, quickSlots, fullOrder, quickLayout, 0, rowStep).inBounds, false);

  // Full MoreDetailsSheet grid (9 slots, 4 cols -> 3 rows, 'import' at index 8; slots 9..11 empty).
  const sheetLayout = resolveReaderAppearanceFontGridLayout(334, 294, 334, 40, 1.0);
  assert.equal(sheetLayout.columns, 4);
  const sheetColStep = sheetLayout.itemWidth + sheetLayout.gap;
  const sheetRowStep = sheetLayout.itemHeight + sheetLayout.gap;

  // Vertical drag from row 0 col 1 ('serif', index 1) to row 1 col 1 ('mono', index 5).
  const vertical = resolveReaderFontDragTarget(1, fullOrder, fullOrder, sheetLayout, 0, sheetRowStep);
  assert.deepEqual(vertical, { inBounds: true, visibleTargetIndex: 5, targetSlotIndex: 5 });

  // Dropping onto 'import' (row 2 col 0, index 8) or empty trailing slot (row 2 col 1, index 9) is rejected.
  const ontoImport = resolveReaderFontDragTarget(4, fullOrder, fullOrder, sheetLayout, 0, sheetRowStep);
  assert.equal(ontoImport.inBounds, false);
  const ontoEmpty = resolveReaderFontDragTarget(5, fullOrder, fullOrder, sheetLayout, 0, sheetRowStep);
  assert.equal(ontoEmpty.inBounds, false);
  // Attempting to drag 'import' itself is rejected.
  const dragImport = resolveReaderFontDragTarget(8, fullOrder, fullOrder, sheetLayout, sheetColStep, 0);
  assert.equal(dragImport.inBounds, false);
});

test('large font scales (1.3x-2.0x) expand control heights without clipping text or breaking dock BLOCK bounds', () => {
  const frameCache = new ReaderControlMotionFrameCache();
  for (const scale of [1.0, 1.3, 1.6, 2.0]) {
    const metrics = resolveReaderPanelControlMetrics(scale);
    assert.ok(metrics.choiceTouchMinHeight >= 44);
    assert.ok(metrics.choiceVisualMinHeight >= Math.ceil(17 * scale + 10));
    assert.ok(metrics.moreTouchMinHeight >= 44);
    assert.ok(metrics.morePillMinHeight >= Math.ceil(16 * scale + 10));
    assert.ok(metrics.paperTileMinHeight >= 44);
    assert.ok(metrics.switchRowMinHeight >= 44);
    assert.ok(metrics.switchRowMinHeight >= Math.ceil(18 * scale + 12));
    assert.ok(metrics.metricValueMinWidth >= Math.ceil(46 * scale));

    const grid = resolveReaderAppearanceFontGridLayout(338, 0, -1, 36, scale);
    const touchBounds = readerExpandedVerticalTouchBounds(grid.itemHeight, 44);
    assert.ok(touchBounds.height >= Math.max(44, grid.itemHeight));
    assert.ok(grid.itemHeight >= Math.ceil(18 * scale + 12));

    // Dock height remains strictly within design-size-contract.json [326, 334] and dead gap <= 26.
    const layout = resolveReaderControlLayout(390, 844, false, makeMetrics(390, 844, scale), 0, undefined, true);
    const dockFrame = frameCache.sample(
      1, 0, layout.dockWidth, READER_CONTROL_REGULAR_DOCK_HEIGHT, layout.dockBottomGap,
      READER_CONTROL_REGULAR_DOCK_HEIGHT, layout.contentBudget, 'module', false,
    );
    assert.ok(dockFrame.shell.height >= 326 && dockFrame.shell.height <= 334);
    const deadGap = dockFrame.navigation.y - (dockFrame.content.y + dockFrame.content.height);
    assert.ok(deadGap <= 26);
  }

  assert.equal(resolveReaderAppearancePaperColumns(338, 1.0), 4);
  assert.equal(resolveReaderAppearancePaperColumns(338, 1.3), 4);
  assert.equal(resolveReaderAppearancePaperColumns(268, 1.3), 2);
  assert.equal(resolveReaderAppearancePaperColumns(338, 1.6), 2);
  assert.equal(resolveReaderAppearancePaperColumns(338, 2.0), 2);
});

test('consecutive font drag-reorders resolve target font keys accurately without stale visible-index drift', () => {
  const quickLayout = resolveReaderAppearanceFontGridLayout(338, 302, 338, 36, 1.0);
  const colStep = quickLayout.itemWidth + quickLayout.gap;

  // First drag: move 'system' (visible index 0) onto 'serif' (visible index 1).
  const initialOrder = READER_APPEARANCE_DEFAULT_FONT_ORDER.slice();
  const quickBefore = quickReaderAppearanceFontSlots(initialOrder);
  const drag1 = resolveReaderFontDragTarget(quickBefore.indexOf('system'), quickBefore, initialOrder, quickLayout, colStep, 0);
  assert.equal(drag1.inBounds, true);
  assert.equal(quickBefore[drag1.visibleTargetIndex], 'serif');

  const orderAfterDrag1 = moveReaderAppearanceFontSlot(
    initialOrder,
    initialOrder.indexOf('system'),
    drag1.targetSlotIndex,
  );
  const quickAfterDrag1 = quickReaderAppearanceFontSlots(orderAfterDrag1);
  assert.deepEqual(quickAfterDrag1, ['serif', 'system', 'sans', 'kai']);

  // Second drag: drag 'sans' (visible index 2) leftwards onto 'system' (now at visible index 1).
  // Resolving target by visible key must select 'system' (not 'serif', which previously held index 1).
  const drag2 = resolveReaderFontDragTarget(
    quickAfterDrag1.indexOf('sans'),
    quickAfterDrag1,
    orderAfterDrag1,
    quickLayout,
    -colStep,
    0,
  );
  assert.equal(drag2.inBounds, true);
  assert.equal(drag2.visibleTargetIndex, 1);
  assert.equal(quickAfterDrag1[drag2.visibleTargetIndex], 'system');

  const orderAfterDrag2 = moveReaderAppearanceFontSlot(
    orderAfterDrag1,
    orderAfterDrag1.indexOf('sans'),
    drag2.targetSlotIndex,
  );
  assert.deepEqual(quickReaderAppearanceFontSlots(orderAfterDrag2), ['serif', 'sans', 'system', 'kai']);
});
