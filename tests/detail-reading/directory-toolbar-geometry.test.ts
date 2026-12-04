import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { DIRECTORY_CATALOG_SORT_PILL_WIDTH, DIRECTORY_SHEET_FIELD_HEIGHT, DIRECTORY_SHEET_SORT_PILL_WIDTH,
  DIRECTORY_SHEET_TOOL_GAP, DIRECTORY_SHEET_TOOL_SIZE,
  DIRECTORY_TOOL_GAP, DIRECTORY_TOOL_OUTSET, DIRECTORY_TOOL_SIZE, DIRECTORY_TOOL_TARGET,
  readerDirectorySheetToolbarBudget, readerDirectoryToolbarBudget,
  resolveReaderDirectoryNavigationRowMetrics } from '../../entry/src/main/ets/features/reading/presentation/ReaderFullDirectoryBudget.ts';
import { resolveReaderControlDirectoryGeometry } from '../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryGeometry.ts';
import { readerCompactSearchHeight } from '../../entry/src/main/ets/ui/foundation/ReaderSearchControlGeometry.ts';

test('catalog and reader directory spend 36vp per icon with adjacent 44vp response regions', () => {
  assert.equal(DIRECTORY_TOOL_SIZE + 2 * DIRECTORY_TOOL_OUTSET, DIRECTORY_TOOL_TARGET);
  assert.equal(DIRECTORY_TOOL_GAP, 2 * DIRECTORY_TOOL_OUTSET);
  assert.deepEqual(readerDirectoryToolbarBudget(320, true, 36, 78, 0, true),
    { stacked: false, height: 44, fieldMinimumWidth: 146,
      actionsWidth: DIRECTORY_TOOL_SIZE + DIRECTORY_TOOL_GAP + DIRECTORY_CATALOG_SORT_PILL_WIDTH });
  assert.deepEqual(readerDirectoryToolbarBudget(320, true, 36, 78, 0, true, false),
    { stacked: false, height: 44, fieldMinimumWidth: 146, actionsWidth: DIRECTORY_CATALOG_SORT_PILL_WIDTH });
  const chapterActionsWidth = 2 * DIRECTORY_TOOL_SIZE + DIRECTORY_CATALOG_SORT_PILL_WIDTH + 2 * DIRECTORY_TOOL_GAP;
  assert.deepEqual(readerDirectoryToolbarBudget(320, true, 36, 78),
    { stacked: true, height: 88, fieldMinimumWidth: 142, actionsWidth: chapterActionsWidth });
  assert.deepEqual(readerDirectoryToolbarBudget(360, true, 36, 78),
    { stacked: false, height: 44, fieldMinimumWidth: 142, actionsWidth: chapterActionsWidth });
  assert.equal(readerDirectoryToolbarBudget(320, false, 36, 78).actionsWidth, 0);
});

test('compact directory sheet uses 30vp input and explicit sort pill with 38vp tab/row/footer rhythm', () => {
  assert.equal(DIRECTORY_SHEET_FIELD_HEIGHT, 30);
  assert.equal(DIRECTORY_SHEET_TOOL_SIZE, 28);
  assert.equal(DIRECTORY_SHEET_TOOL_GAP, 4);
  assert.deepEqual(readerDirectorySheetToolbarBudget(336, true, 30, 69),
    { stacked: false, height: 36, fieldMinimumWidth: 128, actionsWidth: DIRECTORY_SHEET_SORT_PILL_WIDTH });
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

test('288vp at 2× stacks compact directory sheet sort pill while preserving a full IME line and Quick–Full interpolation', () => {
  const fieldHeight = readerCompactSearchHeight(DIRECTORY_SHEET_FIELD_HEIGHT, 16, 2);
  const toolbar = readerDirectorySheetToolbarBudget(288, true, fieldHeight, 138);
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

test('all directory route owners dispatch through the shared catalog and exact Core target proof', () => {
  const read = (path: string): string => fs.readFileSync(new URL(`../../entry/src/main/ets/${path}`, import.meta.url), 'utf8');
  const page = read('features/reading/ui/ReaderFullDirectory.ets');
  const manga = read('features/reading/ui/BookDirectoryPage.ets');
  const control = read('features/reading/ui/ReaderControlDirectoryContent.ets');
  const catalog = read('features/reading/ui/ReaderCatalogContent.ets');
  const surface = read('features/reading/ui/ReaderDirectoryNavigationSurface.ets');
  const drawer = read('features/manga/ui/MangaReadingSurface.ets');

  assert.match(page, /ReaderPageScaffold\(\{/);
  assert.match(manga, /ReaderFullDirectory\(\{ manga: true,/);
  for (const shell of [page, control]) {
    assert.match(shell, /ReaderCatalogContent\(\{/);
    assert.match(shell, /onSelectTarget: this\.onSelectNavigationTarget/);
    assert.match(shell, /onSelectBookmark: this\.onSelectBookmark/);
  }
  assert.match(catalog, /ReaderDirectoryNavigationSurface\(\{/);
  assert.match(catalog, /directoryPublication: this\.directoryPublication, directoryEntriesRevision: this\.directoryEntriesRevision/);
  assert.match(catalog, /this\.onSelectBookmark\(id, index, offset, scope\)/);
  assert.match(surface, /onSelectTarget: this\.onSelectTarget/);
  assert.match(drawer, /ReaderDirectoryNavigationSurface\(\{[^;]*mangaDisplay: true,/);
  assert.match(drawer, /onSelectDirectoryTarget\(index, proof\)/);
});

test('manga catalog and drawer share Core navigation and can open chapter download actions', () => {
  const read = (path: string): string => fs.readFileSync(new URL(`../../entry/src/main/ets/${path}`, import.meta.url), 'utf8');
  const page = read('features/reading/ui/ReaderFullDirectory.ets');
  const catalog = read('features/reading/ui/ReaderCatalogContent.ets');
  const drawer = read('features/manga/ui/MangaReadingSurface.ets');
  const fallback = read('features/manga/ui/MangaDirectoryEntryRow.ets');
  const tree = read('features/reading/ui/ReaderDirectoryNavigationList.ets');
  assert.match(page, /onDownloadChapter: \(index: number\)[^;]*[\s\S]*?this\.loadManga\(index\)/);
  assert.match(catalog, /chapterDownloadActionsEnabled: this\.manga && this\.downloadEnabled/);
  assert.match(drawer, /chapterDownloadActionsEnabled: this\.downloadEnabled/);
  assert.match(fallback, /mangaDirectoryDownloadStatusText\(entry\.downloadState, this\.downloadable\(index\)\)/);
  assert.match(fallback, /Button\(this\.live\(index\)\?\.downloadState === 'completed' \? '已下载' : '下载'\)\s*\.height\(44\)/);
  assert.match(tree, /this\.canDownloadTargetVisual\(item.node\)[\s\S]*?controlHeight: 44,[\s\S]*?this\.downloadTarget\(this\.currentPaintNode\(item.node\)\)/);
});
