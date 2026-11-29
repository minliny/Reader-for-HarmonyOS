import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ETS_ROOT = fileURLToPath(new URL('../../entry/src/main/ets', import.meta.url));

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ETS_ROOT, relPath), 'utf8');
}

test('feature shells and secondary pages adopt ReaderPageChromeFrame instead of ad-hoc chrome offsets', () => {
  for (const rel of [
    'features/shell/MainTabShell.ets',
    'features/source/ui/SourceManagementPage.ets',
    'features/source/ui/SourceV9GroupsPage.ets',
    'features/source/ui/SourceV9TransferPage.ets',
    'features/downloads/ui/SharedDownloadPage.ets',
    'features/reading/ui/ReaderFullDirectory.ets',
  ]) {
    const content = readEts(rel);
    assert.match(
      content,
      /ReaderPageChromeFrame/,
      `${rel} must adopt ReaderPageChromeFrame helpers`,
    );
  }

  const indexSource = readEts('pages/Index.ets');
  assert.match(indexSource, /resolveReaderRouteChromePolicy\b/);
  assert.match(
    indexSource,
    /private appRouteSafeTop\(route: ReaderRoute\): number\s*\{\s*return this\.chromePolicy\(route\)\.indexTopSafeInset;/,
    'Index.ets appRouteSafeTop must delegate directly to ReaderRouteChromePolicy indexTopSafeInset',
  );
});

test('manga wide panels and toggles do not block child hit-testing with HitTestMode.Block', () => {
  const chrome = readEts('features/manga/ui/MangaReaderChrome.ets');
  const drawer = readEts('features/manga/ui/MangaDirectoryDrawer.ets');
  assert.equal(
    /hitTestBehavior\([^)]*HitTestMode\.Block/.test(chrome),
    false,
    'MangaReaderChrome.ets must not swallow panel/row clicks with HitTestMode.Block',
  );
  assert.equal(
    /hitTestBehavior\([^)]*HitTestMode\.Block/.test(drawer),
    false,
    'MangaDirectoryDrawer.ets must not swallow directory clicks with HitTestMode.Block',
  );

  const surface = readEts('features/manga/ui/MangaReadingSurface.ets');
  const rowIndex = surface.indexOf('Row() {');
  const overlayIndex = surface.indexOf('MangaPanelOverlay(');
  assert.ok(rowIndex >= 0 && overlayIndex > rowIndex);
  const sliceBetween = surface.slice(rowIndex, overlayIndex);
  assert.match(
    sliceBetween,
    /\.onAreaChange\(/,
    'MangaPanelOverlay must be hoisted outside Row() in MangaReadingSurface.ets so scrim covers tablet sidebar',
  );
});

test('book cover surfaces convert logical dimensions to physical pixels via vp2px in Image.sourceSize', () => {
  for (const rel of [
    'features/reading/ui/LocalBookDetail.ets',
    'features/bookshelf/ui/BookshelfContinueCard.ets',
    'features/bookshelf/ui/BookshelfPage.ets',
    'features/downloads/ui/SharedDownloadBookCover.ets',
  ]) {
    const content = readEts(rel);
    const matches = content.match(/\.sourceSize\(\{[\s\S]*?\}\)/g) ?? [];
    assert.ok(matches.length > 0, `${rel} should declare Image.sourceSize`);
    for (const block of matches) {
      assert.match(block, /vp2px\(/, `${rel} Image.sourceSize must convert vp to physical pixels via vp2px(): ${block}`);
    }
  }
});

test('full-screen modal scrims acquire and release app overlay chrome leases', () => {
  for (const rel of [
    'ui/surfaces/ReaderBottomSheet.ets',
    'app/composition/JsonImportDialog.ets',
    'features/bookshelf/ui/BookshelfGroupDialog.ets',
    'features/bookshelf/ui/LocalImportDialog.ets',
    'features/bookshelf/ui/LocalRecoveryPanel.ets',
    'features/settings/ui/SettingsPage.ets',
    'features/settings/ui/RulesManagementPage.ets',
    'features/settings/ui/SettingsSelectOverlay.ets',
    'features/source/ui/SourceJourneySurface.ets',
    'features/source/ui/SourceV9TransferPage.ets',
    'features/source/ui/SourceV9CheckDialog.ets',
    'features/source/ui/SourceV9GroupsPage.ets',
    'features/bookshelf/ui/BookshelfPage.ets',
    'features/bookshelf/ui/BookshelfShell.ets',
    'features/search/ui/SearchPage.ets',
    'features/search/ui/ReaderLibrarySearchSurface.ets',
    'features/downloads/ui/SharedDownloadSheets.ets',
  ]) {
    const content = readEts(rel);
    assert.match(
      content,
      /acquireAppOverlayChrome\s*\(/,
      `${rel} must acquire overlay chrome via acquireAppOverlayChrome`,
    );
    assert.match(
      content,
      /\.release\(/,
      `${rel} must release overlay chrome via lease handle .release()`,
    );
  }
});

test('ReaderSurfaceMaterial wires real scrim backdropBlur policy without stubbing blur radius to zero', () => {
  const materialSource = readEts('ui/surfaces/ReaderSurfaceMaterial.ets');
  assert.match(materialSource, /\.backdropBlur\s*\(/);
  assert.match(materialSource, /readerSheetBackdropBlur[\s\S]*READER_MODAL_BLUR_RADIUS_VP/);
});
