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

test('FullDirectoryPanel geometry spec is strictly acyclic across base, measured, and standaloneShort layers', () => {
  const panelSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/FullDirectoryPanel.ets', import.meta.url),
    'utf8',
  );
  const modelSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/FullDirectoryPanelModel.ets', import.meta.url),
    'utf8',
  );
  const baseBlock = panelSource.match(/private baseGeometrySpec\(\): FullDirectoryBaseGeometrySpec \{[\s\S]*?\n  \}/);
  const fullBlock = panelSource.match(/private geometrySpec\(\): FullDirectoryGeometrySpec \{[\s\S]*?\n  \}/);
  assert.ok(baseBlock, 'FullDirectoryPanel must define baseGeometrySpec()');
  assert.ok(fullBlock, 'FullDirectoryPanel must define geometrySpec()');

  for (const forbidden of ['toolbarInputMinimumWidth', 'standaloneShort', 'standaloneBookmarkSize', 'geometrySpec(']) {
    assert.equal(baseBlock[0].includes(forbidden), false, `baseGeometrySpec must not call ${forbidden}`);
  }
  assert.equal(fullBlock[0].includes('this.baseGeometrySpec()'), true);
  assert.equal(fullBlock[0].includes('computeInnerWidth(base)'), true);
  assert.equal(fullBlock[0].includes('computeBookmarkRowWidth(base)'), true);
  assert.equal(fullBlock[0].includes('resolveFullDirectoryGeometrySpec('), true);
  assert.equal(fullBlock[0].includes('this.standaloneShort('), false);

  for (const getter of ['panelWidth', 'innerWidth', 'panelHeight', 'directoryRowHeight', 'bookmarkRowWidth']) {
    const match = panelSource.match(new RegExp(`private ${getter}\\(\\): number \\{[^}]+\\}`));
    assert.ok(match, `missing getter ${getter}`);
    assert.equal(match[0].includes('this.baseGeometrySpec()'), true, `${getter} must use baseGeometrySpec()`);
    assert.equal(match[0].includes('this.geometrySpec()'), false, `${getter} must not call geometrySpec()`);
  }

  assert.equal(modelSource.includes('export function computeStandaloneShort('), true);
  assert.equal(modelSource.includes('export function resolveFullDirectoryGeometrySpec('), true);
});

test('full directory pages align top bar, toolbar visible top inset, bottom fade and single-line dock', () => {
  const bookDirectorySource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/BookDirectoryPage.ets', import.meta.url),
    'utf8',
  );
  const fullDirectorySource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderFullDirectory.ets', import.meta.url),
    'utf8',
  );
  const pageBackBarSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/ui/chrome/PageBackBar.ets', import.meta.url),
    'utf8',
  );
  const quickActionsSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryQuickActions.ets', import.meta.url),
    'utf8',
  );
  const navListSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationList.ets', import.meta.url),
    'utf8',
  );

  // PageBackBar supports subtitle in standard chrome; BookDirectoryPage adopts standard chrome with title + subtitle.
  assert.equal(/@Prop\s+subtitle:\s*string\s*=\s*''/.test(pageBackBarSource), true);
  assert.equal(bookDirectorySource.includes("variant: 'mangaDirectory'"), false);
  assert.equal(bookDirectorySource.includes("title: '目录', subtitle: this.mangaHeaderSubtitle()"), true);
  assert.equal(fullDirectorySource.includes("title: '目录', subtitle: this.detailHeaderSubtitle()"), true);

  // Manga toolbar top clearance: mangaVisibleTopInset accounts for toolbar height (content.startInset), and toolbar has bottom hairline.
  assert.match(bookDirectorySource, /private mangaVisibleTopInset\(\): number \{\s*return this\.mangaFlowFooter\(\) \? this\.geometry\.header\.bottom : this\.geometry\.content\.startInset;/);
  assert.equal(bookDirectorySource.includes("readerAppColor('app.detail.footerFadeSolid'"), false);
  assert.equal(navListSource.includes('if (this.nativeHeaderCount() === 0 && this.mangaContentStartOffset() > 0)'), true);

  // Floating quick actions dock uses compact 52vp single-line height formula at 1x font scale.
  assert.equal(quickActionsSource.includes('return Math.max(40, Math.ceil((showPosition ? 28 : 16) * fontScale) + 12) + 12;'), true);

  // Novel reader drawer footer locates current chapter without jumping to a separate directory page.
  const controlContentSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryContent.ets', import.meta.url),
    'utf8',
  );
  assert.equal(controlContentSource.includes('locateCurrentChapter('), true);
  assert.equal(controlContentSource.includes("Text('在读：' + this.displaySnapshot().currentTitle)"), true);
});

test('manga directory keeps download metadata and row height consistent between fallback and tree list', () => {
  const surfaceSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets', import.meta.url),
    'utf8',
  );
  const drawerSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaDirectoryDrawer.ets', import.meta.url),
    'utf8',
  );
  const fallbackRowSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaDirectoryEntryRow.ets', import.meta.url),
    'utf8',
  );
  const treeRowSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryMangaViews.ets', import.meta.url),
    'utf8',
  );

  assert.match(surfaceSource, /chapterEntries:\s*this\.chapterEntries,\s*directoryPublication:\s*this\.directoryPublication,\s*directoryEntriesRevision:\s*this\.directoryEntriesRevision,/);
  assert.match(drawerSource, /directoryPublication:\s*host\.directoryPublication,\s*directoryEntriesRevision:\s*host\.directoryEntriesRevision\(\),/);
  assert.equal(fallbackRowSource.includes('this.facts(entry)?.group === true ? 0 : { top: 8, bottom: 8 }'), true);
  assert.match(fallbackRowSource, /top:\s*this\.facts\(entry\)\?\.group === true \? MANGA_DIRECTORY_VISUAL\.groupPaddingY : 0,\s*bottom:\s*this\.facts\(entry\)\?\.group === true \? MANGA_DIRECTORY_VISUAL\.groupPaddingY : 0/);
  assert.equal(treeRowSource.includes('{ top: 8, bottom: 8 }'), true);
  assert.match(treeRowSource, /top:\s*this\.nodeKind === 'group' \? this\.visual\.groupPaddingY : 0,\s*bottom:\s*this\.nodeKind === 'group' \? this\.visual\.groupPaddingY : 0/);

  const fallbackSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingDirectoryFallback.ets', import.meta.url),
    'utf8',
  );
  const controlContentSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryContent.ets', import.meta.url),
    'utf8',
  );
  assert.match(surfaceSource, /this\.mangaFontsReady = mangaSheetFontsReady\(\);/);
  assert.match(fallbackSource, /@Prop @Watch\('onLayoutInputsChanged'\) initialViewportWidth: number = 0;/);
  assert.match(fallbackSource, /private effectiveViewportWidth\(\): number \{/);
  assert.match(fallbackSource, /listPaddingBottom:\s*this\.mangaCatalogDisplay \? 18 : 66 \+ visual\.quickScrollBottom/);
  assert.match(drawerSource, /initialViewportWidth:\s*host\.directoryInitialWidth\(catalog\),/);
  assert.match(treeRowSource, /Stack\(\{ alignContent: Alignment\.TopEnd \}\)/);
  assert.equal(treeRowSource.includes('{ left: this.visual.gridPaddingX, right: this.visual.gridPaddingX }'), true);
  assert.match(controlContentSource, /directoryPublication:\s*this\.directoryPublication \?\? this\.fallbackDirectory,/);
});
