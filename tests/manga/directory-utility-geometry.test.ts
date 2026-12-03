import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { MANGA_DIRECTORY_UTILITY_ACTION_LINE, mangaDirectoryUtilityGeometry } from '../../entry/src/main/ets/features/manga/ui/MangaDirectoryUtilityGeometry.ts';

test('manga directory preserves the line-box gap and disjoint targets at normal and large type', () => {
  const normal = mangaDirectoryUtilityGeometry(1);
  assert.equal(normal.searchHeight, 36);
  assert.equal(normal.actionHeight, 30);
  assert.equal(normal.height, 84);
  for (const scale of [1, 1.5, 2]) {
    const geometry = mangaDirectoryUtilityGeometry(scale);
    const searchBottom = geometry.searchHeight + Math.max(0, 44 - geometry.searchHeight) / 2;
    const actionsTop = geometry.searchHeight + geometry.gap + geometry.actionResponseY;
    assert.ok(searchBottom <= actionsTop);
    assert.ok(geometry.actionResponseHeight >= 44);
    assert.equal(actionsTop + geometry.actionResponseHeight, geometry.height);
    assert.equal(geometry.gap + (geometry.actionHeight - MANGA_DIRECTORY_UTILITY_ACTION_LINE * scale) / 2, 12);
  }
});

test('manga reader drawer is self-contained with floating bottom shortcuts and zero full-directory jump', () => {
  const drawerSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaDirectoryDrawer.ets', import.meta.url),
    'utf8',
  );
  const fallbackSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingDirectoryFallback.ets', import.meta.url),
    'utf8',
  );
  const footerSource = fs.readFileSync(
    new URL('../../entry/src/main/ets/features/manga/ui/MangaDirectoryCurrentFooter.ets', import.meta.url),
    'utf8',
  );

  assert.equal(drawerSource.includes('完整目录'), false);
  assert.equal(drawerSource.includes('openDirectoryDestination'), false);
  assert.equal(fallbackSource.includes('打开完整目录'), false);

  assert.equal(drawerSource.includes('directoryListScroller'), true);
  assert.equal(drawerSource.includes('onLocateCurrent:'), true);
  assert.equal(drawerSource.includes('onTop:'), true);
  assert.equal(drawerSource.includes('onBottom:'), true);
  assert.equal(footerSource.includes("readerAppColor('app.directory.edgeFade'"), false);
});
