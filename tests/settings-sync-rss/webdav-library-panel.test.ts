import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SyncGateway } from '../../entry/src/main/ets/features/sync/application/SyncGateway.ts';
import { WebDavLibraryPanelController } from '../../entry/src/main/ets/features/sync/presentation/WebDavLibraryPanelController.ts';

interface LibraryHarness {
  configError?: Error;
  config: Record<string, unknown>;
  archives: Array<{ providerIdentity: string; fileName: string; canDelete: boolean }>;
  removeResult?: { state: string };
  listError?: Error;
  listResult?: { state: string; archives?: Array<{ providerIdentity: string; fileName: string; canDelete: boolean }> };
  feedbackMessages: string[];
}

function createHarness(): { harness: LibraryHarness; gateway: SyncGateway } {
  const harness: LibraryHarness = {
    config: {
      url: 'https://dav.example',
      user: 'reader',
      directory: '/Backup',
      allowInsecureTls: false,
      autoBackupFrequency: 'off',
      includeOriginals: false,
      configured: true,
      backupPasswordMissing: false,
      providerIdentity: 'prov-1',
    },
    archives: [
      { providerIdentity: 'prov-1', fileName: 'archive-1.zip', canDelete: true },
      { providerIdentity: 'prov-1', fileName: 'archive-2.zip', canDelete: true },
    ],
    feedbackMessages: [],
  };

  const gateway = {
    library: {
      async libraryBackupConfiguration() {
        if (harness.configError) throw harness.configError;
        return { ...harness.config };
      },
      async sweepLibraryPayloads() {
        return 'done';
      },
      cancelLibraryPreview() {},
      async listLibraryArchives() {
        if (harness.listError) throw harness.listError;
        if (harness.listResult) return harness.listResult;
        return { state: 'listed', archives: harness.archives.slice() };
      },
      async removeLibraryArchive(row: { fileName: string }) {
        if (harness.removeResult) return harness.removeResult;
        harness.archives = harness.archives.filter(a => a.fileName !== row.fileName);
        return { state: 'retirementCompleted' };
      },
    },
  } as unknown as SyncGateway;

  return { harness, gateway };
}

test('Audit A 7.3/7.4/7.5: WebDavLibraryPanelController preserves prior valid config on load() failure and isolates delete ACK from listLibraryArchives() failure', async () => {
  const { harness, gateway } = createHarness();
  let openConfigCalls = 0;
  let openConfigHandled = true;
  let syncCalls = 0;

  const controller = new WebDavLibraryPanelController({
    gateway,
    recovery: {} as never,
    isInputAllowed: () => true,
    isExternalBusy: () => false,
    onNotice: (message) => harness.feedbackMessages.push(message),
    onResetFeedback: () => {},
    onRetireAlert: () => {},
    onRestoreStateChanged: () => {},
    onConfigurationChanged: () => {},
    onSyncState: () => { syncCalls += 1; },
    onOpenConfig: () => {
      if (!openConfigHandled) return false;
      openConfigCalls += 1;
      return true;
    },
  });
  controller.mounted = true;

  await controller.load(controller.opening);
  assert.equal(controller.config?.url, 'https://dav.example');

  // 1. Subsequent load() failure must NOT wipe prior valid config.
  harness.configError = new Error('TRANSIENT_READ_ERR');
  await controller.load(controller.opening);
  assert.equal(controller.config?.url, 'https://dav.example', 'prior valid config must remain intact on load() catch');
  assert.equal(controller.configReadError, true, 'explicit read error flag must be surfaced');

  // Recovery load() clears read error cleanly.
  harness.configError = undefined;
  await controller.load(controller.opening);
  assert.equal(controller.configReadError, false);

  // 2. List archives, then delete archive-1 while listLibraryArchives() throws.
  await controller.run('list');
  assert.equal(controller.archives.length, 2);

  harness.listError = new Error('POST_DELETE_LIST_FAILED');
  await controller.run('remove', harness.archives[0]);

  // Deleted row must be removed immediately on ACK, and delete success toast must NOT be clobbered.
  assert.deepEqual(controller.archives.map(a => a.fileName), ['archive-2.zip']);
  assert.deepEqual(harness.feedbackMessages, ['所选旧备份已清理']);
  assert.equal(controller.archiveRefreshError, true);

  // 3. Also when listLibraryArchives() returns a failed state (archives: undefined), keep pruned archives and don't clobber.
  harness.listError = undefined;
  harness.listResult = { state: 'failed' };
  harness.feedbackMessages.length = 0;
  await controller.run('remove', controller.archives[0]);
  assert.deepEqual(controller.archives.map(a => a.fileName), []);
  assert.deepEqual(harness.feedbackMessages, ['所选旧备份已清理']);
  assert.equal(controller.archiveRefreshError, true);

  // 4. edit() delegates to onOpenConfig when handled, or flips editing inline + syncs when unhandled.
  controller.edit();
  assert.equal(openConfigCalls, 1);
  assert.equal(controller.editing, false);

  openConfigHandled = false;
  const beforeSyncCalls = syncCalls;
  controller.edit();
  assert.equal(controller.editing, true);
  assert.equal(syncCalls > beforeSyncCalls, true);
});
