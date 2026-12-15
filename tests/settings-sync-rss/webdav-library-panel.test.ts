import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

interface LibraryHarness {
  configError?: Error;
  config: Record<string, unknown>;
  archives: Array<{ providerIdentity: string; fileName: string; canDelete: boolean }>;
  removeResult?: { state: string };
  listError?: Error;
  listResult?: { state: string; archives?: Array<{ providerIdentity: string; fileName: string; canDelete: boolean }> };
  feedbackMessages: string[];
}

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

(globalThis as Record<string, unknown>).__webdavPanelTest = harness;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/LocalRecoveryGateway': 'export class LocalRecoveryGateway {}',
    '/ReaderButton': 'export function ReaderButton() {}',
    '/ReaderFormRow': 'export function ReaderFormRow() {}',
    '/ReaderToggle': 'export function ReaderToggle() {}',
    '/ReaderControlSpecs': 'export function resolveReaderButtonMatrixPaint() { return { surface: "", ink: "" }; }',
    '/ReaderPageState': 'export function ReaderPageState() {}',
    '/ReaderRecoveryNotice': 'export function ReaderRecoveryNotice() {}',
    '/ReaderTransientFeedback': 'export class ReaderTransientFeedback { show() {} reset() {} }',
    '/ReaderKeyedListDiffArkUI': 'export class ReaderArrayDataSource {}',
    '/ReaderThemeRegistry': 'export function readerAppColor() { return "#000000"; }',
    '/ReaderTokens': 'export const TOK_SPACE_SM = 8;',
    '/ReaderWindowEnvironment': 'export function readerWindowMetrics() { return { windowRect: { width: 390, height: 844 } }; }',
    '/ReaderSurfaceResolvers': 'export function readerDynamicSurfaceWidth() { return 360; }',
    '/ReaderPageShell': 'export function readerPageAreaLength(v) { return Number(v); }',
    '/CategorySection': 'export function CategorySection() {}',
    '/ReaderNativeAlertOwner': 'export class ReaderNativeAlertOwner {}',
    '/ReaderBottomSheet': 'export function ReaderBottomSheet() {}',
    '/ReaderBoundedSurfaceHeader': 'export function ReaderBoundedSurfaceHeader() {}',
    '/ReaderWebDavConfigPage': 'export function WebDavConfigurationForm() {}',
    '/WebDavAutoBackupPolicy': 'export function formatWebDavBackupDisplayTime(n) { return n; } export function webDavAutoBackupLabel(o) { return String(o); }',
    '/SyncGateway': `
      export class SyncGateway {
        library = {
          async libraryBackupConfiguration() {
            const h = globalThis.__webdavPanelTest;
            if (h.configError) throw h.configError;
            return { ...h.config };
          },
          async sweepLibraryPayloads() { return 'done'; },
          cancelLibraryPreview() {},
          async listLibraryArchives() {
            const h = globalThis.__webdavPanelTest;
            if (h.listError) throw h.listError;
            if (h.listResult) return h.listResult;
            return { state: 'listed', archives: h.archives.slice() };
          },
          async removeLibraryArchive(row) {
            const h = globalThis.__webdavPanelTest;
            if (h.removeResult) return h.removeResult;
            h.archives = h.archives.filter(a => a.fileName !== row.fileName);
            return { state: 'retirementCompleted' };
          },
        };
      }
    `,
  },
  load(url) {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === 'file:' && parsedUrl.pathname.endsWith('/ReaderWebDavLibraryPanel.ets')) {
      let source = readFileSync(fileURLToPath(parsedUrl), 'utf8');
      const componentIdx = source.indexOf('@Component');
      if (componentIdx >= 0) {
        source = source.slice(0, componentIdx);
      }
      return {
        format: 'module',
        source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsedUrl.href }),
        shortCircuit: true,
      };
    }
    return undefined;
  },
});

const { SyncGateway } = await import('../../entry/src/main/ets/features/sync/application/SyncGateway.ts');
const { WebDavLibraryPanelController } = await import('../../entry/src/main/ets/features/sync/ui/ReaderWebDavLibraryPanel.ets');
hooks.deregister();

test('Audit A 7.3/7.4/7.5: WebDavLibraryPanelController preserves prior valid config on load() failure and isolates delete ACK from listLibraryArchives() failure', async () => {
  harness.configError = undefined;
  harness.listError = undefined;
  harness.listResult = undefined;
  harness.removeResult = undefined;
  harness.feedbackMessages.length = 0;
  harness.archives = [
    { providerIdentity: 'prov-1', fileName: 'archive-1.zip', canDelete: true },
    { providerIdentity: 'prov-1', fileName: 'archive-2.zip', canDelete: true },
  ];

  const controller = new WebDavLibraryPanelController({
    gateway: new SyncGateway(),
    recovery: {} as never,
    isInputAllowed: () => true,
    isExternalBusy: () => false,
    onNotice: (message) => harness.feedbackMessages.push(message),
    onResetFeedback: () => {},
    onRetireAlert: () => {},
    onRestoreStateChanged: () => {},
    onConfigurationChanged: () => {},
    onSyncState: () => {},
    onEditInline: () => {},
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
});
