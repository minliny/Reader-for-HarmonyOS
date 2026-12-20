import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';
import {
  STRICT_ABILITY_KIT_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictPerformanceKitStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { SyncGateway } from '../../entry/src/main/ets/features/sync/application/SyncGateway.ts';

const hilogWarnings: string[] = [];
(globalThis as Record<string, unknown>)['__webdavPanelHilogWarn'] = hilogWarnings;
const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': createStrictPerformanceKitStub({ warnSpyGlobal: '__webdavPanelHilogWarn' }),
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
});
const { WebDavLibraryPanelController } = await import(
  '../../entry/src/main/ets/features/sync/presentation/WebDavLibraryPanelController.ts'
);
hooks.deregister();

interface LibraryHarness {
  configError?: Error;
  config: Record<string, unknown>;
  archives: Array<{ providerIdentity: string; fileName: string; canDelete: boolean }>;
  removeResult?: { state: string };
  restoreResult?: { state: 'restored' | 'restoredHistorical' };
  listError?: Error;
  listResult?: { state: string; archives?: Array<{ providerIdentity: string; fileName: string; canDelete: boolean }> };
  backupCalls: Array<{ includeOriginals: boolean }>;
  includeOriginalsWrites: boolean[];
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
    backupCalls: [],
    includeOriginalsWrites: [],
    feedbackMessages: [],
  };

  const gateway = {
    library: {
      async libraryBackupConfiguration() {
        if (harness.configError) throw harness.configError;
        return { ...harness.config };
      },
      async setLibraryIncludeOriginals(value: boolean) {
        harness.includeOriginalsWrites.push(value);
        harness.config.includeOriginals = value;
        return true;
      },
      async backupLibrary(_recovery: unknown, includeOriginals: boolean) {
        harness.backupCalls.push({ includeOriginals });
        return { state: 'exported' };
      },
      async sweepLibraryPayloads() {
        return 'done';
      },
      cancelLibraryPreview() {},
      async previewLibraryBackup() { return { state: 'preview' }; },
      async restoreLibraryBackup() { return harness.restoreResult; },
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

test('WebDAV feedback distinguishes historical receipts and clears the preview after either terminal state', async () => {
  const { harness, gateway } = createHarness();
  let refreshes = 0;
  const controller = new WebDavLibraryPanelController({
    gateway, recovery: {} as never,
    isInputAllowed: () => true, isExternalBusy: () => false,
    onNotice: message => harness.feedbackMessages.push(message),
    onRestoreStateChanged: () => { refreshes += 1; },
    onConfigurationChanged: () => {}, onRetireAlert: () => {}, onResetFeedback: () => {},
    onSyncState: () => {}, onOpenConfig: () => false,
  });
  controller.mounted = true;
  await controller.load(controller.opening);
  for (const state of ['restoredHistorical', 'restored'] as const) {
    harness.restoreResult = { state };
    await controller.run('inspect');
    assert.equal(controller.preview?.state, 'preview');
    assert.equal(controller.requestInFlight(), false);
    assert.equal(controller.canAct(), true);
    await controller.run('apply');
    assert.equal(controller.preview, undefined);
  }
  assert.deepEqual(harness.feedbackMessages, ['这次恢复已被后续操作替代。', '阅读库已恢复']);
  assert.equal(refreshes, 2);
});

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
  assert.ok(hilogWarnings.some((line) => line.includes('WEBDAV_LIBRARY_PANEL_LOAD_FAIL') &&
    line.includes('library_configuration_read') && line.includes('TRANSIENT_READ_ERR')),
    'load() failure must record a real hilog.warn with the reason and error detail');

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

test('WP-0A3: manual export blocks stale display config after config readback failure and uses latest confirmed preference after readback success', async (t) => {
  for (const original of [true, false]) {
    for (const next of [true, false]) {
      for (const readbackFails of [true, false]) {
        await t.test(`original=${String(original)} next=${String(next)} readbackFails=${String(readbackFails)}`, async () => {
          const { harness, gateway } = createHarness();
          harness.config.includeOriginals = original;
          const controller = new WebDavLibraryPanelController({
            gateway, recovery: {} as never,
            isInputAllowed: () => true, isExternalBusy: () => false,
            onNotice: message => harness.feedbackMessages.push(message),
            onRestoreStateChanged: () => {},
            onConfigurationChanged: () => {}, onRetireAlert: () => {}, onResetFeedback: () => {},
            onSyncState: () => {}, onOpenConfig: () => false,
          });
          controller.mounted = true;
          await controller.load(controller.opening);
          assert.equal(controller.configReadError, false);
          assert.equal(controller.config?.includeOriginals, original);

          if (readbackFails) harness.configError = new Error('READBACK_FAILED');
          await controller.setAutoBackup(next);

          assert.deepEqual(harness.includeOriginalsWrites, [next], 'saved preference must be persisted');
          assert.equal(harness.config.includeOriginals, next);
          assert.equal(controller.configReadError, readbackFails);
          assert.equal(controller.config?.includeOriginals, readbackFails ? original : next,
            readbackFails
              ? 'display config must remain available for display after readback failure'
              : 'display config must refresh after readback success');

          harness.feedbackMessages.length = 0;
          await controller.run('export');

          if (readbackFails) {
            assert.equal(harness.backupCalls.length, 0,
              'manual export must not run with unconfirmed stale config when config readback failed');
            assert.ok(harness.feedbackMessages.some(message =>
              message.includes('刷新') || message.includes('确认')),
            `manual export block must explain that config refresh is required, got ${JSON.stringify(harness.feedbackMessages)}`);
          } else {
            assert.equal(harness.backupCalls.length, 1, 'manual export must proceed after successful readback');
            assert.equal(harness.backupCalls[0].includeOriginals, next,
              'manual export must use the latest confirmed includeOriginals preference');
          }
        });
      }
    }
  }
});

test('WP-0A3: SyncLibraryBackupCoordinator.backupLibrary uses persisted includeOriginals instead of stale caller argument and fails closed when preference is unreadable', async (t) => {
  const hooks = registerStrictHarmonyHooks({
    specifiers: {
      '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
      '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
      '@ohos.util': STRICT_OHOS_UTIL_STUB,
      '@ohos.url': STRICT_OHOS_URL_STUB,
      '@ohos.app.ability.common': 'export default {};',
      '@ohos.file.picker': 'export default {};',
      '@ohos.file.statvfs': 'export default {};',
      '@ohos.security.cryptoFramework': 'export default {};',
      '@ohos.zlib': 'export default {};',
      '../../../platform/network/HttpExecuteHost': 'export class HttpExecuteHost {}',
      '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner.live; } }',
    },
  });
  t.after(() => hooks.deregister());
  resetStrictHarmonyPreferences();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-wp-0a3-manual-pref-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>)['__strictPrefsTest'];
    await rm(filesDir, { recursive: true, force: true });
  });
  const { SyncLibraryBackupCoordinator } = await import(
    '../../entry/src/main/ets/features/sync/application/SyncLibraryBackupCoordinator.ts'
  );
  const { setWebDavIncludeOriginals } = await import(
    '../../entry/src/main/ets/features/sync/application/WebDavAutoBackupPreferences.ts'
  );
  const appContext = { filesDir } as never;
  const owner = {
    live: true,
    getUIAbilityContext: () => ({ filesDir, getApplicationContext: () => appContext }),
  };
  const credentials = {
    async requireConfigSettled() {},
    async loadSerializedState() {
      return {
        config: {
          url: 'https://dav.invalid',
          directory: '/ReaderBackup',
          user: 'u',
          password: 'p',
          backupPassword: 'backup-secret-passphrase',
          allowInsecureTls: false,
        },
        saveOperationId: 'a'.repeat(36),
        savePayloadHash: 'b'.repeat(64),
      };
    },
  };
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, credentials as never);
  const capturedIncludeOriginals: boolean[] = [];
  const recovery = {
    async captureForWebDav(_password: string, includeOriginals: boolean) {
      capturedIncludeOriginals.push(includeOriginals);
      return { state: 'cancelled' as const };
    },
  };

  await setWebDavIncludeOriginals(appContext, false);
  await coordinator.backupLibrary(recovery as never, true, () => true);
  await setWebDavIncludeOriginals(appContext, true);
  await coordinator.backupLibrary(recovery as never, false, () => true);
  assert.deepEqual(capturedIncludeOriginals, [false, true],
    'manual backup must read the authoritative persisted includeOriginals preference, not the caller argument');

  const globals = globalThis as Record<string, unknown>;
  globals['__strictPrefsTest'] = {
    storeOverride: () => ({
      async has() { throw new Error('PREF_READ_FAILED'); },
      async get() { throw new Error('PREF_READ_FAILED'); },
      async put() { throw new Error('PREF_READ_FAILED'); },
      async delete() { throw new Error('PREF_READ_FAILED'); },
      async flush() { throw new Error('PREF_READ_FAILED'); },
    }),
  };
  const blocked = await coordinator.backupLibrary(recovery as never, true, () => true);
  assert.equal(blocked.state, 'failed', 'unreadable preference must fail closed instead of trusting stale caller argument');
  assert.deepEqual(capturedIncludeOriginals, [false, true],
    'manual backup must not capture with stale argument when preference cannot be read');
});
