import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { DIRECTORY_SHEET_FIELD_HEIGHT, DIRECTORY_SHEET_TOOL_GAP, DIRECTORY_SHEET_TOOL_SIZE,
  DIRECTORY_TOOL_GAP, DIRECTORY_TOOL_OUTSET, DIRECTORY_TOOL_SIZE, DIRECTORY_TOOL_TARGET,
  readerDirectorySheetToolbarBudget, readerDirectoryToolbarBudget,
  resolveReaderDirectoryNavigationRowMetrics } from '../../entry/src/main/ets/features/reading/presentation/ReaderFullDirectoryBudget.ts';
import { resolveReaderControlDirectoryGeometry } from '../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryGeometry.ts';
import { readerCompactSearchHeight } from '../../entry/src/main/ets/ui/foundation/ReaderSearchControlGeometry.ts';

test('catalog and reader directory spend 36vp per icon with adjacent 44vp response regions', () => {
  assert.equal(DIRECTORY_TOOL_SIZE + 2 * DIRECTORY_TOOL_OUTSET, DIRECTORY_TOOL_TARGET);
  assert.equal(DIRECTORY_TOOL_GAP, 2 * DIRECTORY_TOOL_OUTSET);
  assert.deepEqual(readerDirectoryToolbarBudget(320, true, 36, 78, 0, true),
    { stacked: false, height: 44, fieldMinimumWidth: 146, actionsWidth: 80 });
  assert.deepEqual(readerDirectoryToolbarBudget(320, true, 36, 78),
    { stacked: false, height: 44, fieldMinimumWidth: 142, actionsWidth: 124 });
  assert.equal(readerDirectoryToolbarBudget(320, false, 36, 78).actionsWidth, 0);
});

test('compact directory sheet uses 30vp input and 28vp outlined tools with 38vp tab/row/footer rhythm', () => {
  assert.equal(DIRECTORY_SHEET_FIELD_HEIGHT, 30);
  assert.equal(DIRECTORY_SHEET_TOOL_SIZE, 28);
  assert.equal(DIRECTORY_SHEET_TOOL_GAP, 4);
  assert.deepEqual(readerDirectorySheetToolbarBudget(336, true, 30, 69),
    { stacked: false, height: 36, fieldMinimumWidth: 128, actionsWidth: 92 });
  assert.equal(readerDirectorySheetToolbarBudget(336, false, 30, 69).actionsWidth, 0);

  const fullCompact = resolveReaderControlDirectoryGeometry(1, 'directory', 300, 38, 38, undefined, 37);
  assert.equal(fullCompact.tabTop, 8);
  assert.equal(fullCompact.tabBottom, 46);
  assert.equal(fullCompact.toolbarTop, 52);
  assert.equal(fullCompact.toolbarHeight, 37);
  assert.equal(fullCompact.nominalListTop, 91);
  assert.equal(fullCompact.footerViewportHeight, 38);
  assert.equal(fullCompact.footerReservation, 39);
  assert.equal(fullCompact.toolbarComplete, true);
});

test('318vp at 2× stacks compact directory sheet tools while preserving a full IME line and Quick–Full interpolation', () => {
  const fieldHeight = readerCompactSearchHeight(DIRECTORY_SHEET_FIELD_HEIGHT, 16, 2);
  const toolbar = readerDirectorySheetToolbarBudget(318, true, fieldHeight, 138);
  const height = toolbar.height + 1;
  assert.equal(fieldHeight, 34);
  assert.equal(toolbar.fieldMinimumWidth, 197);
  assert.equal(toolbar.stacked, true);
  assert.equal(height, 77);
  const quick = resolveReaderControlDirectoryGeometry(0, 'directory', 300, 31, 32, undefined, height);
  const middle = resolveReaderControlDirectoryGeometry(.5, 'directory', 300, 34.5, 35, undefined, height);
  const full = resolveReaderControlDirectoryGeometry(1, 'directory', 300, 38, 38, undefined, height);
  assert.equal(quick.nominalListTop, 48);
  assert.equal(middle.nominalListTop, (quick.nominalListTop + full.nominalListTop) / 2);
  assert.equal(full.nominalListTop - (full.toolbarTop + full.toolbarHeight), 2);
  assert.equal(full.toolbarComplete, true);
});

test('directory tree handoff keeps single-line rhythm and owner rowHeight without API 24 jump', () => {
  assert.deepEqual(resolveReaderDirectoryNavigationRowMetrics(32, false, true), { rowHeight: 32, titleMaxLines: 1 });
  assert.deepEqual(resolveReaderDirectoryNavigationRowMetrics(38, false, true), { rowHeight: 38, titleMaxLines: 1 });
  assert.deepEqual(resolveReaderDirectoryNavigationRowMetrics(44, false, true), { rowHeight: 44, titleMaxLines: 1 });

  assert.deepEqual(resolveReaderDirectoryNavigationRowMetrics(44, false, false), { rowHeight: 44, titleMaxLines: 1 });
  assert.deepEqual(resolveReaderDirectoryNavigationRowMetrics(50, false, false), { rowHeight: 50, titleMaxLines: 1 });

  assert.deepEqual(resolveReaderDirectoryNavigationRowMetrics(58, true, false), { rowHeight: 58, titleMaxLines: 1 });

  const surfaceSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets', import.meta.url),
    'utf8',
  );
  assert.equal(surfaceSource.includes('readerHarmonyApi24'), false);
  assert.equal(surfaceSource.includes('resolveReaderDirectoryNavigationRowMetrics'), true);
});
