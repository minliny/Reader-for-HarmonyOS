import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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
  assert.match(bookRow, /\.width\(48\)\s*\.height\(66\)\s*\.backgroundColor\(readerAppColor\('app\.cover\.placeholder',\s*this\.scheme\)\)/,
    'The cover stack must paint a placeholder background while loading');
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
});

test('W6-H5 #10 + W7-H2 #11: download scene uses single-layer footer, text select-all header, and direct batch actions', () => {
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
  assert.match(dockBody, /label:\s*this\.dockResumeLabel\(\)/);
  assert.match(dockBody, /label:\s*'删除'/);
  assert.match(dockBody, /this\.requestSelectedBooksDelete\(\)/,
    'Delete dock action must open the existing batch delete confirmation flow directly');
  assert.equal(dockBody.includes("label: '操作'"), false, 'The secondary 操作 sheet button must be removed');
  assert.equal(dockBody.includes('dock-actions'), false, 'The secondary 操作 dock button must be removed');

  assert.match(scene, /private dockResumeLabel\(\): string \{\s*const capabilities = this\.actionCapabilities\(\);\s*return !capabilities\.canResume && capabilities\.canDownload \? '下载' : '继续';/);
  assert.match(scene, /private dockResumeEnabled\(\): boolean \{\s*const capabilities = this\.actionCapabilities\(\);\s*return !capabilities\.canResume && capabilities\.canDownload \? capabilities\.canDownload : capabilities\.canResume;/);
  assert.match(scene, /private dockDeleteEnabled\(\): boolean \{\s*return this\.visibleSelectedBookCount\(\) > 0 && this\.actionCapabilities\(\)\.canDelete;/);

  const headerStart = scene.indexOf('private headerActions()');
  const headerEnd = scene.indexOf('private dockResumeLabel()', headerStart);
  const headerActions = scene.slice(headerStart, headerEnd);
  assert.match(headerActions, /readerUiSymbol\('edit'\)/,
    'Download manage header action must use the edit (square_and_pencil) symbol');
  assert.doesNotMatch(headerActions, /readerUiSymbol\('check'\)/,
    'Download manage header action must not use the checkmark symbol');
  assert.match(headerActions, /borderless:\s*true/,
    'Selecting-state select-all header action must be a borderless pure text action');
  assert.doesNotMatch(headerActions, /manage-cancel/,
    'Cancel moved to the PageBackBar leading text action instead of the trailing slot');

  assert.match(scene, /private pageTitle\(\): string \{\s*if \(this\.listSelecting\(\)\) return `已选择 \$\{this\.visibleSelectedBookCount\(\)\} 项`;/);
  assert.match(scene, /leadingActionLabel:\s*this\.listSelecting\(\) \? '取消' : ''/,
    'Selecting-state PageBackBar leading action must be the 取消 text action');
  assert.match(scene, /@Builder\s+private selectAllTextButton\(\)[\s\S]*?\.backgroundColor\(Color\.Transparent\)/,
    'Trailing select-all must be a borderless pure text button');
  const trailingStart = scene.indexOf('private headerTrailing()');
  const trailingEnd = scene.indexOf('private startSelection()', trailingStart);
  const headerTrailing = scene.slice(trailingStart, trailingEnd);
  assert.match(headerTrailing, /this\.selectAllTextButton\(\)/);
  assert.equal(headerTrailing.includes("label: '取消'"), false,
    'Selecting-state trailing slot must not duplicate the cancel button');

  assert.match(scene, /private sheetWidth\(\): number \{[\s\S]*?readerDynamicSurfaceWidth\(resolveSheetSpec\('download-sheet'\)\.maxWidth,/);
  assert.equal(scene.includes('readerDynamicSurfaceWidth(460'), false,
    'Download sheet must use the shared download-sheet maxWidth instead of a 460vp cap');
  assert.match(scene, /footerMode:\s*this\.view\.detailKey\.length === 0 && this\.selecting \? 'floatingActionBar' : 'floating'/,
    'ReaderStandardPage footer host must own the selecting-state floating action bar');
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
  assert.match(bookRow, /\.border\(\{ width: TOK_BORDER_W, color: readerAppColor\(this\.selecting && this\.selected \? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this\.scheme\) \}\)\s*\.borderRadius\(14\)/,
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
  assert.match(bookRow, /if \(this\.model\.ready && downloadBookRowHasTrack\(this\.model\.sourceId, this\.model\.contentKind\)\)/,
    'Cold-start rows must not render a misleading 0% track before the first ready hydration');
  assert.match(bookRow, /@ObjectLink\s+@Watch\('syncReadyReveal'\)\s+model:\s*DownloadBookRowModel;/);
  assert.match(bookRow, /enableSmoothEffect:\s*!this\.reduceMotion && this\.smoothProgress/,
    'First false -> true hydration must disable Progress smoothing to avoid a 0% -> 100% jump');
});
