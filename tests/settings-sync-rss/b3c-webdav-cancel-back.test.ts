import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { SyncGateway } from '../../entry/src/main/ets/features/sync/application/SyncGateway.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
});
const { WebDavLibraryPanelController } = await import(
  '../../entry/src/main/ets/features/sync/presentation/WebDavLibraryPanelController.ts'
);
hooks.deregister();

test('B3-C item 4: refreshing after cancelling export/inspect restores confirmedIncludeOriginals and B1-B flags so retry succeeds', async () => {
  const notices: string[] = [];
  let preferencesReadError = false;
  let backupCalls = 0;
  let pendingExport = Promise.withResolvers<{ state: 'exported' }>();
  let exportCurrent: (() => boolean) | undefined;
  let listCurrent: (() => boolean) | undefined;
  let inspectCurrent: (() => boolean) | undefined;
  const pendingList = Promise.withResolvers<{ state: 'listed'; archives: Array<{ providerIdentity: string; fileName: string; canDelete: boolean }> }>();
  const pendingInspect = Promise.withResolvers<{ state: 'preview' }>();

  const gateway = {
    library: {
      async libraryBackupConfiguration() {
        return {
          url: 'https://dav.example',
          user: 'reader',
          directory: '/Backup',
          allowInsecureTls: false,
          autoBackupFrequency: 'off',
          includeOriginals: true,
          preferencesReadError,
          configured: true,
          backupPasswordMissing: false,
          providerIdentity: 'prov-1',
        };
      },
      async sweepLibraryPayloads() {
        return 'done';
      },
      cancelLibraryPreview() {},
      async backupLibrary(_recovery: unknown, includeOriginals: boolean, current: () => boolean) {
        backupCalls += 1;
        assert.equal(includeOriginals, true, 'subsequent export must retain confirmed includeOriginals=true');
        exportCurrent = current;
        return pendingExport.promise;
      },
      async listLibraryArchives(current: () => boolean) {
        listCurrent = current;
        return pendingList.promise;
      },
      async previewLibraryBackup(_recovery: unknown, current: () => boolean, _row: unknown) {
        inspectCurrent = current;
        return pendingInspect.promise;
      },
    },
  } as unknown as SyncGateway;

  const controller = new WebDavLibraryPanelController({
    gateway,
    recovery: {} as never,
    isInputAllowed: () => true,
    isExternalBusy: () => false,
    onNotice: (message) => notices.push(message),
    onResetFeedback: () => {},
    onRetireAlert: () => {},
    onRestoreStateChanged: () => {},
    onConfigurationChanged: () => {},
    onSyncState: () => {},
    onOpenConfig: () => false,
  });
  controller.mounted = true;
  await controller.load(controller.opening);
  assert.equal(controller.canAct(), true);

  const flushAsync = (): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve));

  // Cancel in-flight export via refresh() (matching ReaderWebDavLibraryPanel.cancelActiveOperation).
  const firstExport = controller.run('export');
  assert.equal(controller.action, 'export');
  assert.equal(exportCurrent?.(), true);
  controller.refresh();
  assert.equal(exportCurrent?.(), false, 'refresh must cancel active export token');
  pendingExport.resolve({ state: 'exported' });
  await firstExport;
  await flushAsync();
  assert.equal(controller.loading, false);
  assert.deepEqual(notices, [], 'late cancelled export must not publish a completion notice');

  // Re-running export after cancel MUST succeed (confirmedIncludeOriginals was reloaded, not wiped).
  pendingExport = Promise.withResolvers<{ state: 'exported' }>();
  const secondExport = controller.run('export');
  assert.equal(controller.action, 'export');
  assert.equal(backupCalls, 2, 'retry export after cancel must dispatch instead of failing SCOPE_UNVERIFIED');
  pendingExport.resolve({ state: 'exported' });
  await secondExport;
  assert.equal(notices.at(-1), '新备份已上传并完成校验，旧备份已保留');

  // Cancel inspect and ensure B1-B preferencesReadError stays preserved after refresh reload.
  notices.length = 0;
  preferencesReadError = true;
  const inspectTask = controller.run('inspect', { providerIdentity: 'prov-1', fileName: 'old.zip', canDelete: true });
  assert.equal(inspectCurrent?.(), true);
  controller.refresh();
  assert.equal(inspectCurrent?.(), false, 'refresh must cancel active inspect token');
  pendingInspect.resolve({ state: 'preview' });
  await inspectTask;
  await flushAsync();
  assert.equal(controller.preview, undefined, 'late cancelled inspect must not install preview');
  assert.equal(controller.preferencesReadError, true, 'B1-B preferencesReadError must survive cancel refresh');

  // Stop waiting on list; late resolution cannot overwrite archives.
  preferencesReadError = false;
  await controller.load(controller.opening);
  const listTask = controller.run('list');
  assert.equal(listCurrent?.(), true);
  controller.refresh();
  assert.equal(listCurrent?.(), false);
  pendingList.resolve({ state: 'listed', archives: [{ providerIdentity: 'prov-1', fileName: 'stale.zip', canDelete: true }] });
  await listTask;
  await flushAsync();
  assert.deepEqual(controller.archives, [], 'late cancelled list must not overwrite archives');
});
