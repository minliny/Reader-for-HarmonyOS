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

test('W6-H5 #9: every download filter/storage option group receives the sheet available width', () => {
  const sheet = readEts('features/downloads/ui/SharedDownloadSheetContent.ets');
  assert.match(sheet, /@Prop\s+availableWidth:\s*number\s*=\s*0;/);
  const starts = Array.from(sheet.matchAll(/ReaderOptionGroup\(\{/g), match => match.index ?? -1);
  assert.equal(starts.length, 4, 'Download sheet must keep exactly four ReaderOptionGroup instances');
  for (let index = 0; index < starts.length; index += 1) {
    const end = index + 1 < starts.length ? starts[index + 1] : sheet.length;
    const group = sheet.slice(starts[index], end);
    assert.match(group, /availableWidth:\s*this\.availableWidth/,
      `ReaderOptionGroup #${index + 1} must receive availableWidth`);
  }
  const scene = readEts('features/downloads/ui/SharedDownloadScene.ets');
  assert.match(scene, /SharedDownloadSheetContent\(\{[\s\S]*?availableWidth:\s*this\.sheetContentWidth\(\)/,
    'Download scene must pass the resolved sheet content width into the sheet');
});

test('W6-H5 #10: download scene uses single-layer footer, edit icon, and capsule header actions', () => {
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
  assert.doesNotMatch(dockBody, /\.padding\(\{\s*left:\s*16,\s*right:\s*16\s*\}\)/,
    'selectionDockContent must not duplicate horizontal padding owned by ReaderFooterHost');
  assert.match(dockBody, /\.width\('100%'\)\.constraintSize\(\{\s*maxWidth:\s*420\s*\}\)/);

  const headerStart = scene.indexOf('private headerActions()');
  const headerEnd = scene.indexOf('@Builder', headerStart);
  const headerActions = scene.slice(headerStart, headerEnd);
  assert.match(headerActions, /readerUiSymbol\('edit'\)/,
    'Download manage header action must use the edit (square_and_pencil) symbol');
  assert.doesNotMatch(headerActions, /readerUiSymbol\('check'\)/,
    'Download manage header action must not use the checkmark symbol');
  assert.doesNotMatch(headerActions, /borderless\s*:\s*true/,
    'Selecting-state header actions must use the shared capsule outline instead of borderless: true');
  assert.match(scene, /footerMode:\s*this\.view\.detailKey\.length === 0 && this\.selecting \? 'floatingActionBar' : 'floating'/,
    'ReaderStandardPage footer host must own the selecting-state floating action bar');
});
