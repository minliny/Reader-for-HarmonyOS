import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resetStrictHarmonyPreferences } from '../helpers/strict-harmony-preferences-stub.ts';
import {
  BookshelfViewModePreferences, SyncHostConfigurationGateway,
  globals, hostSelection, prefData, withFilesDir,
} from './webdav-restore-test-fixture.ts';

test('BookshelfViewModePreferences performs one-time legacy fallback read when unset and enforces restoreOperationId fence', async (t) => {
  resetStrictHarmonyPreferences();
  const filesDir = await withFilesDir(t);
  globals['__wvThemes'] = [];
  globals['AppStorage'] = { setOrCreate() {} };
  let legacyCalls = 0;
  const viewModeStore = new BookshelfViewModePreferences(async () => {
    legacyCalls += 1;
    return {
      url: 'https://backup.invalid',
      user: 'u',
      password: 'p',
      backupPassword: 'bp',
      directory: '/backup',
      bookshelfViewMode: 'cover',
    };
  });
  viewModeStore.attachContext({ filesDir } as never);

  // When allowMigration=false and unset, throws BOOKSHELF_VIEW_MODE_MISSING without falling back.
  await assert.rejects(() => viewModeStore.load(false), /BOOKSHELF_VIEW_MODE_MISSING/);
  assert.equal(legacyCalls, 0);

  // First load reads legacy WebDavConfiguration once and persists it locally.
  assert.equal(await viewModeStore.load(), 'cover');
  assert.equal(legacyCalls, 1);
  assert.equal(prefData(filesDir).get('bookshelfViewMode'), 'cover');
  assert.equal(prefData(filesDir).get('bookshelfConfigVersion'), 1);

  // Subsequent reload uses persisted preference without re-reading legacy WebDAV config.
  viewModeStore.attachContext({ filesDir } as never);
  assert.equal(await viewModeStore.load(), 'cover');
  assert.equal(legacyCalls, 1);

  // Pending restore blocks mismatched restoreOperationId while allowing matching restoreOperationId via SyncHostConfigurationGateway.
  const pendingAnchor = { version: 1, operationId: 'restore-fence-1', checksum: 'f'.repeat(64) };
  prefData(filesDir).set('webdavRestoreJournal', JSON.stringify(pendingAnchor));
  const hostConfig = new SyncHostConfigurationGateway(viewModeStore);
  await assert.rejects(
    () => hostConfig.apply(hostSelection as never, 'wrong-restore-id'),
    /本机配置恢复未完成，回退失败/,
  );
  assert.equal(prefData(filesDir).get('bookshelfViewMode'), 'cover');

  await hostConfig.apply({
    ...hostSelection,
    bookshelfViewMode: 'list',
  } as never, 'restore-fence-1');
  assert.equal(prefData(filesDir).get('bookshelfViewMode'), 'list');
});
