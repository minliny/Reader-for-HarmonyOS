import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readerSecondaryChromeRoute } from '../../entry/src/main/ets/app/navigation/ReaderRouteChromePolicy.ts';

test('full-window secondary destinations have stable chrome ownership', () => {
  const destinations = [
    'detail', 'directory', 'bookshelfMultiSelect', 'bookshelfManagement', 'bookshelfSettings',
    'rulesManagement', 'sync', 'downloads', 'source', 'sourceTools',
    'settings-general', 'settings-backup', 'settings-webdav-config', 'settings-about', 'settings-licenses', 'settings-license',
  ];
  for (const route of destinations) {
    assert.equal(readerSecondaryChromeRoute(route, true), true, route);
    assert.equal(readerSecondaryChromeRoute(route, false), false, route + ' embedded');
  }
});

test('root tabs, search, reading controls and unknown routes keep their own chrome', () => {
  for (const route of ['bookshelf', 'settings', 'settings-home', 'discover', 'search', 'reading', 'unknown']) {
    assert.equal(readerSecondaryChromeRoute(route, true), false, route);
  }
});
