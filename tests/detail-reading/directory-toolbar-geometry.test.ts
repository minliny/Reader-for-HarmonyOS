import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { DIRECTORY_CATALOG_SORT_PILL_WIDTH, DIRECTORY_SHEET_FIELD_HEIGHT, DIRECTORY_SHEET_SORT_PILL_WIDTH,
  DIRECTORY_SHEET_TOOL_GAP, DIRECTORY_SHEET_TOOL_SIZE,
  DIRECTORY_TOOL_GAP, DIRECTORY_TOOL_OUTSET, DIRECTORY_TOOL_SIZE, DIRECTORY_TOOL_TARGET,
  readerDirectorySheetToolbarBudget, readerDirectoryToolbarBudget,
  readerDirectoryNavigationRowKey, readerDirectoryNodeNeedsRebuild,
  resolveReaderDirectoryNavigationRowMetrics } from '../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryProjection.ts';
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

test('compact directory sheet budgets its 30vp field and sort pill', () => {
  assert.equal(DIRECTORY_SHEET_FIELD_HEIGHT, 30);
  assert.equal(DIRECTORY_SHEET_TOOL_SIZE, 28);
  assert.equal(DIRECTORY_SHEET_TOOL_GAP, 4);
  assert.deepEqual(readerDirectorySheetToolbarBudget(336, true, 30, 69),
    { stacked: false, height: 36, fieldMinimumWidth: 128, actionsWidth: DIRECTORY_SHEET_SORT_PILL_WIDTH });
  assert.equal(readerDirectorySheetToolbarBudget(336, false, 30, 69).actionsWidth, 0);
});

test('288vp at 2× stacks compact directory sheet sort pill while preserving a full IME line', () => {
  const fieldHeight = readerCompactSearchHeight(DIRECTORY_SHEET_FIELD_HEIGHT, 16, 2);
  const toolbar = readerDirectorySheetToolbarBudget(288, true, fieldHeight, 138);
  assert.equal(fieldHeight, 34);
  assert.equal(toolbar.fieldMinimumWidth, 197);
  assert.equal(toolbar.stacked, true);
  assert.equal(toolbar.height, 76);
});

test('folding retains the title and icon, while role, target and content changes refresh the directory row', () => {
  const group = { nodeId: 'group:1', title: '卷一', kind: 'group' as const, depth: 1, hasChildren: true, expanded: false };
  const target = { ...group, kind: 'target' as const, chapterIndex: 1 };
  for (const manga of [true, false]) {
    for (const node of [group, target]) {
      const expanded = { ...node, expanded: true };
      const key = readerDirectoryNavigationRowKey(manga, node.nodeId, node);
      assert.equal(readerDirectoryNavigationRowKey(manga, node.nodeId, expanded), key);
      assert.equal(readerDirectoryNodeNeedsRebuild(node, expanded), false);
      assert.equal(readerDirectoryNodeNeedsRebuild(expanded, node), false);
      assert.equal(readerDirectoryNodeNeedsRebuild(node, { ...expanded, title: '卷二' }), true);
      assert.equal(readerDirectoryNodeNeedsRebuild(node, { ...expanded, hasChildren: false }), true);
      assert.notEqual(readerDirectoryNavigationRowKey(manga, node.nodeId), key);
    }
    assert.notEqual(readerDirectoryNavigationRowKey(manga, group.nodeId, group),
      readerDirectoryNavigationRowKey(manga, target.nodeId, target));
    assert.equal(readerDirectoryNodeNeedsRebuild(group, target), true);
    assert.equal(readerDirectoryNodeNeedsRebuild(target, { ...target, chapterIndex: 2 }), true);
  }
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
  const drawer = read('features/manga/ui/MangaReadingSurface.ets');

  assert.match(page, /ReaderPageScaffold\(\{/);
  assert.match(page, /PageBackBar\(\{[^;]*centered: true,[^;]*balancedCenteredSlots: true, trailingWidthVp: 96/);
  assert.match(manga, /ReaderFullDirectory\(\{ manga: true,/);
  for (const shell of [page, control]) {
    assert.match(shell, /ReaderCatalogContent\(\{/);
    assert.match(shell, /onSelectTarget: this\.onSelectNavigationTarget/);
    assert.match(shell, /onSelectBookmark: this\.onSelectBookmark/);
  }
  assert.match(catalog, /ReaderDirectoryNavigationSurface\(\{/);
  assert.match(catalog, /this\.onSelectBookmark\(id, index, offset, scope\)/);
  assert.match(drawer, /ReaderDirectoryNavigationSurface\(\{[^;]*mangaDisplay: true,/);
  assert.match(drawer, /onSelectDirectoryTarget\(index, proof\)/);
});

test('manga catalog and drawer share Core navigation and can open chapter download actions', () => {
  const read = (path: string): string => fs.readFileSync(new URL(`../../entry/src/main/ets/${path}`, import.meta.url), 'utf8');
  const page = read('features/reading/ui/ReaderFullDirectory.ets');
  const catalog = read('features/reading/ui/ReaderCatalogContent.ets');
  const drawer = read('features/manga/ui/MangaReadingSurface.ets');
  const fallback = read('ui/patterns/MangaDirectoryEntryRow.ets');
  assert.match(page, /onDownloadChapter: \(index: number\)[^;]*[\s\S]*?this\.loadManga\(index\)/);
  assert.match(catalog, /chapterDownloadActionsEnabled: this\.manga && this\.downloadEnabled/);
  assert.match(drawer, /chapterDownloadActionsEnabled: this\.downloadEnabled/);
  assert.match(fallback, /mangaDirectoryDownloadStatusText\(entry\.downloadState, this\.downloadable\(index\)\)/);
  assert.match(fallback, /\.accessibilityText\(this\.live\(index\)\?\.downloadState === 'completed' \? '已下载' : '下载'\)/);
});

test('catalog action dock resolves a finite half-height capsule radius for both directory and bookmark docks', async () => {
  const { resolveReaderRaisedShape, resolveReaderCapsuleRadius } =
    await import('../../entry/src/main/ets/ui/layout/ReaderRaisedShape.ts');
  const directoryDock = resolveReaderRaisedShape('dock-dir', 336, 52, 999);
  assert.ok(directoryDock !== undefined);
  assert.equal(directoryDock.radius, 26);
  assert.equal(resolveReaderCapsuleRadius(directoryDock, 26), 26);

  const bookmarkDock = resolveReaderRaisedShape('dock-bookmark', 336, 50, 999);
  assert.ok(bookmarkDock !== undefined);
  assert.equal(bookmarkDock.radius, 25);
  assert.equal(resolveReaderCapsuleRadius(bookmarkDock, 25), 25);

  // Fallback without a measured shape must still remain finite (never 999)
  assert.equal(resolveReaderCapsuleRadius(undefined, 26), 26);
  assert.ok(resolveReaderCapsuleRadius(undefined, 999) <= 28);
});
