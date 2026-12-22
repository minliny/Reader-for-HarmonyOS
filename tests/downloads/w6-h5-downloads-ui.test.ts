import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readerScaledControlHeight } from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';

const ETS_ROOT = fileURLToPath(new URL('../../entry/src/main/ets', import.meta.url));

function readEts(relative: string): string {
  return fs.readFileSync(path.join(ETS_ROOT, relative), 'utf8');
}

test('W6-H5 #8: download book covers share the cover failure cache and paint a placeholder under the image', () => {
  const bookRow = readEts('features/downloads/ui/SharedDownloadBookRow.ets');
  assert.match(bookRow, /import\s*\{\s*BookCoverFailureCache\s*\}\s*from\s*'\.\.\/\.\.\/\.\.\/app\/library\/BookCoverFailureCache';/);
  assert.match(bookRow, /BookCoverFailureCache\.snapshotUrls\(\)\.includes\(url\)/,
    'Known failed cover URLs must short-circuit directly to NoCoverCover');
  assert.match(bookRow, /BookCoverFailureCache\.recordFailure\(url\)/,
    'Cover load errors must be written into the shared failure cache');
  assert.match(bookRow, /\.autoResize\(true\)/,
    'Download cover images must opt into auto resize decoding');
  assert.match(bookRow, /\.sourceSize\(\{\s*width:\s*48,\s*height:\s*66\s*\}\)/,
    'Download cover images must decode at the 48x66vp display size');
  assert.match(bookRow, /\.onError\(\(\):\s*void\s*=>\s*\{\s*this\.recordFailure\(\);\s*\}\)/,
    'Image onError must record the failure through the shared cache');
  assert.match(bookRow, /\.width\(48\)\s*\.height\(66\)\s*\.backgroundColor\(readerAppColor\('app\.cover\.placeholder',\s*this\.scheme\)\)\s*\.id\('reader-download:book-cover:' \+ this\.model\.key\)/,
    'The painted cover stack must carry the row-scoped audit ID');
});

test('W6-H5 #9 + W7-H2 #13: every download filter/storage option group receives the sheet available width and compact chips', () => {
  const sheet = readEts('features/downloads/ui/SharedDownloadSheetContent.ets');
  assert.match(sheet, /@Prop\s+availableWidth:\s*number\s*=\s*0;/);
  const starts = Array.from(sheet.matchAll(/ReaderOptionGroup\(\{/g), match => match.index ?? -1);
  assert.equal(starts.length, 4, 'Download sheet must keep exactly four ReaderOptionGroup instances');
  for (let index = 0; index < starts.length; index += 1) {
    const end = index + 1 < starts.length ? starts[index + 1] : sheet.length;
    const group = sheet.slice(starts[index], end);
    assert.match(group, /availableWidth:\s*this\.availableWidth/,
      `ReaderOptionGroup #${index + 1} must receive availableWidth`);
    assert.match(group, /compact:\s*true/,
      `ReaderOptionGroup #${index + 1} must opt into compact content-sized chips`);
  }
  const scene = readEts('features/downloads/ui/SharedDownloadScene.ets');
  assert.match(scene, /SharedDownloadSheetContent\(\{[\s\S]*?availableWidth:\s*this\.sheetContentWidth\(\)/,
    'Download scene must pass the resolved sheet content width into the sheet');
  assert.match(sheet, /const STORAGE_LIMIT_CHOICES:\s*ReaderOptionChoice\[\]\s*=\s*\[256,\s*512,\s*1024,\s*2048\]/,
    'Storage limit chips must include 2048 MB (2 GB) to match and restore the MANGA-02 default');
});

test('W6-H5 #10 + W7-H2 #11: download scene uses single-layer footer, icon editing header, and direct batch actions', () => {
  const scene = readEts('features/downloads/ui/SharedDownloadScene.ets');
  assert.equal(scene.includes('ReaderBottomActionDock'), false,
    'SharedDownloadScene must delegate floating action bar chrome to ReaderFooterHost only');
  const footerStart = scene.indexOf('private pageFooter()');
  const footerEnd = scene.indexOf('private hasVisibleListRefreshRecovery()', footerStart);
  assert.ok(footerStart > 0 && footerEnd > footerStart);
  const pageFooter = scene.slice(footerStart, footerEnd);
  assert.match(pageFooter, /this\.selectionDockContent\(\)/);
  assert.doesNotMatch(pageFooter, /ReaderBottomActionDock/);

  const dockStart = scene.indexOf('private selectionDockContent()');
  const dockBody = scene.slice(dockStart, footerStart);
  assert.match(dockBody, /\.padding\(\{\s*left:\s*16,\s*right:\s*16\s*\}\)/,
    'selectionDockContent must restore its own horizontal inset because ReaderFooterHost inset is zero');
  assert.match(dockBody, /\.width\('100%'\)[\s\S]*?\.constraintSize\(\{\s*maxWidth:\s*420\s*\}\)/);
  assert.match(dockBody, /label:\s*'暂停'/);
  assert.match(dockBody, /label:\s*row\.label/);
  assert.match(dockBody, /label:\s*'删除'/);
  assert.match(dockBody, /this\.requestSelectedBooksDelete\(\)/,
    'Delete dock action must open the existing batch delete confirmation flow directly');
  assert.equal(dockBody.includes("label: '操作'"), false, 'The secondary 操作 sheet button must be removed');
  assert.equal(dockBody.includes('dock-actions'), false, 'The secondary 操作 dock button must be removed');

  assert.match(scene, /private dockDeleteEnabled\(\): boolean \{\s*return !this\.primaryActionBusy && this\.visibleSelectedBookCount\(\) > 0 && this\.actionCapabilities\(\)\.canDelete;/);
  assert.match(scene, /private dockPauseEnabled\(\): boolean \{\s*return !this\.primaryActionBusy && this\.actionCapabilities\(\)\.canPause;/);
  assert.match(dockBody, /focusId: 'reader-download:dock-pause'[\s\S]*?actionEnabled: this\.dockPauseEnabled\(\)[\s\S]*?onAction: \(\): void => \{ void this\.performDockAction\('pause'\); \}/);
  assert.match(dockBody, /focusId:\s*`reader-download:dock-\$\{row\.action\}`[\s\S]*?actionEnabled:\s*this\.dockPrimaryEnabled\(row\.action\)[\s\S]*?onAction:[\s\S]*?this\.performDockAction\(row\.action\)/);

  assert.match(scene, /label: '管理', id: 'reader-download:manage', symbol: readerUiSymbol\('edit'\)/);
  assert.match(scene, /label:\s*this\.selectAllLabel\(\), id:\s*'reader-download:select-all',\s*symbol:\s*readerUiSymbol\(this\.allVisibleSelected\(\) \? 'minus' : 'check'\),\s*enabled:\s*this\.selectAllActionEnabled\(\),\s*onAction:\s*\(\): void => \{ if \(this\.current\(\) && this\.selecting\) this\.toggleSelectAllBooks\(\); \}/);
  assert.match(scene, /private toggleSelectAllBooks\(\): void \{[\s\S]*?const next = toggleVisibleSelectAllBookKeys\(keys, this\.selectedBooks\);[\s\S]*?this\.selectedBooks = next;/);
  assert.match(scene, /ReaderSecondaryActionGroup\(\{ actions: this\.headerActions\(\), widthLimit: 44,\s*nativeTitle: false, active: this\.active && !this\.covered && this\.sheet\.length === 0 \}\)/);
  assert.doesNotMatch(scene, /focusId:\s*'reader-download:manage'/,
    'classic/wide non-selecting header must render the edit icon action instead of a text button');
  const secondary = readEts('ui/chrome/ReaderSecondaryChrome.ets');
  const iconOptions = secondary.match(/ReaderFloatingGlassButton\(\{([^{}]*\bidentity: this\.action\.id,[^{}]*)\}\)/)?.[1];
  assert.ok(iconOptions, 'the title action must use the shared icon button');
  assert.match(iconOptions, /\binNativeTitleBar: this\.nativeTitle\s*,/,
    'the select-all icon must inherit the host material');
  const floating = readEts('ui/controls/ReaderFloatingGlassButton.ets');
  assert.match(floating, /\.responseRegion\(\{[^{}]*\bwidth: READER_CIRCULAR_ACTION_TARGET_VP, height: READER_CIRCULAR_ACTION_TARGET_VP \}\)/);
  assert.match(readEts('ui/foundation/ReaderSurfaceResolvers.ts'),
    /export const READER_CIRCULAR_ACTION_TARGET_VP = 44;/);
  assert.match(scene, /private pageTitle\(\): string \{\s*if \(this\.listSelecting\(\)\) return `已选择 \$\{this\.visibleSelectedBookCount\(\)\} 项`;/);
  assert.match(scene, /backFocusId:\s*this\.listSelecting\(\) \? 'reader-download:manage-cancel' : 'reader-download:page-back'[\s\S]*?backSymbol:\s*this\.listSelecting\(\) \? 'close' : 'back',[\s\S]*?backLabel:\s*this\.listSelecting\(\) \? '关闭' : '返回'/);

  assert.match(scene, /private sheetWidth\(\): number \{[\s\S]*?readerDynamicSurfaceWidth\(resolveSheetSpec\('download-sheet'\)\.maxWidth,/);
  assert.equal(scene.includes('readerDynamicSurfaceWidth(460'), false,
    'Download sheet must use the shared download-sheet maxWidth instead of a 460vp cap');
  assert.match(scene, /footerMode:\s*this\.view\.detailKey\.length === 0 && this\.selecting \? 'floatingActionBar' : 'floating'/,
    'ReaderStandardPage footer host must own the selecting-state floating action bar');
});

test('download edit dock does not overlap button hit targets when its 320vp action row wraps', () => {
  const scene = readEts('features/downloads/ui/SharedDownloadScene.ets');
  const dock = scene.slice(scene.indexOf('private selectionDockContent()'), scene.indexOf('private pageFooter()'));
  assert.match(dock, /wrap: FlexWrap.Wrap/);
  const [, horizontalGap, verticalGap] = dock.match(/main: LengthMetrics.vp\((\d+)\), cross: LengthMetrics.vp\((\d+)\)/)!;
  assert.equal((dock.match(/visualSize: 'small'/g) ?? []).length, 3);
  const size = readEts('ui/controls/ReaderControlSpecs.ets').match(
    /'small': \{ height: (\d+), horizontalPadding: (\d+), fontSize: (\d+), lineHeight: (\d+) \}/)!;
  const [baseHeight, padding, fontSize, lineHeight] = size.slice(1).map(Number);
  const button = readEts('ui/controls/ReaderButton.ets');
  assert.match(button, /\.responseRegion\(readerUnionTouchRegion\('100%', this.matrixVisualHeight\(\)\)\)/);
  assert.match(button, /return readerScaledControlHeight\(baseHeight, this.matrixSize\(\).lineHeight, this.fontScale\(\)\)/);
  const availableWidth = 320 - 2 * 16;
  for (const fontScale of [1, 1.6, 2]) {
    const height = readerScaledControlHeight(baseHeight, lineHeight, fontScale);
    const extension = Math.max(0, (44 - height) / 2);
    assert.ok(Number(verticalGap) >= 2 * extension, `wrapped hit regions overlap at ${fontScale}x`);
    const width = Math.max(44, 2 * padding + 2 * fontSize * fontScale);
    assert.ok(2 * width + Number(horizontalGap) <= availableWidth, `each row fits two actions at ${fontScale}x`);
  }
});

test('W7-H2 #12: download list cards use a 10vp native list rhythm with a flush header and rounded borders', () => {
  const standardPage = readEts('ui/layout/ReaderStandardPage.ets');
  assert.match(standardPage, /@Prop\s+nativeListSpace:\s*number\s*=\s*0;/);
  assert.match(standardPage, /List\(\{\s*scroller:\s*this\.scroller,\s*space:\s*this\.nativeListSpace\s*\}\)/);

  const scene = readEts('features/downloads/ui/SharedDownloadScene.ets');
  assert.match(scene, /ReaderStandardPage\(\{[\s\S]*?nativeListSpace:\s*this\.view\.detailKey\.length === 0 \? 10 : 0,/);
  const listStart = scene.indexOf('listItems()');
  const headerEnd = scene.indexOf('}.transition(TransitionEffect.OPACITY);', listStart);
  assert.ok(listStart > 0 && headerEnd > listStart);
  const listHeader = scene.slice(listStart, headerEnd);
  assert.equal(listHeader.includes('.padding({ bottom: 8 })'), false,
    'Download list header must not duplicate the list rhythm with its own bottom padding');

  const bookRow = readEts('features/downloads/ui/SharedDownloadBookRow.ets');
  assert.match(bookRow, /\.border\(\{ width: TOK_BORDER_W, color: readerAppColor\(this\.isSelectionRow\(\) && this\.selected \? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this\.scheme\) \}\)\s*\.borderRadius\(14\)/,
    'Download card stroke must follow the 14vp card corner radius');
});

test('W7-H2 #6: local downloads skip cache status and cold-start hydration uses foreground batches without fake 0% progress', () => {
  const core = readEts('features/downloads/application/DownloadCore.ts');
  const rowsStart = core.indexOf('async rows(input: ShelfBook');
  const rowsEnd = core.indexOf('export class DownloadChapter', rowsStart);
  const rows = core.slice(rowsStart, rowsEnd);
  const localBranch = rows.indexOf("if (book.sourceId === 'local')");
  const statusCall = rows.indexOf('const status = await this.status(book, current, background);');
  assert.ok(localBranch > 0 && statusCall > localBranch,
    'Local books must return before cache.book.status is requested');

  const presentation = readEts('features/downloads/presentation/SharedDownloadPresentation.ets');
  assert.match(presentation, /const foregroundLimit = foregroundFirstBatch \? Math\.min\(8, queue\.length\) : 0;/);
  assert.match(presentation, /const workerCount = Math\.min\(foregroundFirstBatch \? 8 : 4, queue\.length\);/);
  assert.match(presentation, /const flushBatchSize = foregroundFirstBatch \? 2 : 4;/);
  assert.match(presentation, /const foreground = index < foregroundLimit;/);
  assert.match(presentation, /this\.qualifiedRow\(opening\.core, target\.book, current, priorByKey\.get\(target\.key\),\s*target\.key === detailKey && target\.book\.addedAt !== 0, undefined, !foreground\)/);
  assert.match(presentation, /return await core\.rows\(target, current, background, targeted\);/);

  const bookRow = readEts('features/downloads/ui/SharedDownloadBookRow.ets');
  assert.match(bookRow, /if \(downloadBookRowHasTrack\(this\.model\.sourceId, this\.model\.contentKind\)\) \{[\s\S]*?if \(this\.trackPhase\(\) === 'placeholder'\)/,
    'Cold-start rows must reserve a static placeholder track instead of rendering a misleading 0% Progress before the first ready hydration');
  assert.match(bookRow, /@ObjectLink\s+@Watch\('syncReadyReveal'\)\s+model:\s*DownloadBookRowModel;/);
  assert.match(bookRow, /enableSmoothEffect:\s*!this\.reduceMotion && this\.smoothProgress/,
    'First false -> true hydration must disable Progress smoothing to avoid a 0% -> 100% jump');
});

test('B3-B: download row primary button executes directly, more icon opens sheet, retention dialog is distinct, and detail uses navigable total()', () => {
  const scene = readEts('features/downloads/ui/SharedDownloadScene.ets');
  assert.match(scene, /onPrimaryAction:\s*\(\):\s*void\s*=>\s*this\.performBookRowPrimaryAction\(row\.key\)/,
    'clicking trailing pause/resume/retry button must execute the labeled action directly');
  assert.match(scene, /确认解除长期保留/);
  assert.match(scene, /确认删除内容/);
  assert.match(scene, /转为普通阅读缓存/);
  assert.match(scene, /recheckRetention:/);
  assert.doesNotMatch(scene, /book\.chapters\.length/,
    'detailSavedSummary must use book.total() instead of book.chapters.length');

  const bookRowFile = readEts('features/downloads/ui/SharedDownloadBookRow.ets');
  const rowStart = bookRowFile.indexOf('export struct SharedDownloadBookRow');
  assert.ok(rowStart > 0);
  const coverStruct = bookRowFile.slice(0, rowStart);
  const bookRow = bookRowFile.slice(rowStart);
  assert.doesNotMatch(coverStruct, /trailingActionRow|showsStackedActions|showsInlineActions/,
    'SharedDownloadBookCover must not contain row action builders');
  assert.match(bookRow, /reader-download:book-more:/, 'book row must expose an explicit more icon button');
  assert.match(bookRow, /reader-download:book-action:/, 'direct primary action must use a distinct focusId from book-menu');
  assert.match(bookRow, /this\.systemFontScale >= 1\.3/, 'book row must stack trailing actions at enlarged font scales to prevent 320vp squeeze');
  assert.match(bookRow, /resolveDownloadBookRowStatusLine\(/, 'book row must use the split queued/inProgress status helper');
  assert.match(bookRow, /resolveDownloadBookRowTrailingAction\(/, 'book row must use the WYSIWYG trailing action helper');
  assert.doesNotMatch(bookRow, /variant:\s*this\.model\.jobStatus === 'failed' \? 'danger'/);

  const sheet = readEts('features/downloads/ui/SharedDownloadSheetContent.ets');
  assert.match(sheet, /'releaseRetention'[\s\S]*?'解除长期保留'/);
  assert.match(sheet, /'deleteLocal'[\s\S]*?'删除下载内容'/);
});
