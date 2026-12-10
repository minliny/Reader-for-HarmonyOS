import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  persistedPreferenceMap,
} from '../helpers/strict-harmony-preferences-stub.ts';

const PREF_STORE_NAME = 'reader_webdav_local_v1';

async function withFilesDir(t: TestContext, close?: () => Promise<void>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'webdav-cross-version-'));
  t.after(async () => {
    try {
      await close?.();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  return dir;
}

function prefData(filesDir: string): Map<string, unknown> {
  return persistedPreferenceMap(filesDir, PREF_STORE_NAME);
}

const hooks = registerStrictHarmonyHooks({
  suffixes: {
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return globalThis.__wvOwner; } static isCurrent(c) { return c === globalThis.__wvOwner; } }',
    '/ReaderThemeHost': `export class ReaderThemeHost {
      static async durableBackup() { return { appMode: 'day', reader: { id: 'day', scheme: 'day' }, defaultDayReaderId: 'day', defaultNightReaderId: 'night' }; }
      static observedSystemScheme() { return 'day'; }
      static async restore(v) { globalThis.__wvThemes.push(v.appMode); return ''; }
    }`,
    '/ReaderThemeSelection':
      'export function migrateLegacyReaderThemeSelection(v) { return v; } export function restoreReaderThemeSelection(v) { return v; }',
    '/HttpExecuteHost': 'export class HttpExecuteHost {}',
    '/HttpExecuteCodec': 'export function buildResponse() { return {}; }',
    '/LocalRecoveryGateway': 'export class LocalRecoveryGateway {} export class LocalRecoveryClient extends LocalRecoveryGateway {}',
    '/SyncLibraryBackupCoordinator': 'export class SyncLibraryBackupCoordinator { constructor() {} }',
  },
  specifiers: new Map<string, string>([
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@ohos.hilog', STRICT_HILOG_STUB],
    ['@ohos.url', STRICT_OHOS_URL_STUB],
    ['@ohos.file.fs', ATOMIC_FILE_FS_STUB],
    ['@ohos.data.preferences', STRICT_HARMONY_PREFERENCES_STUB],
    ['@ohos.security.asset', `
      export default {
        Tag: { ALIAS: 1, SECRET: 2, ACCESSIBILITY: 3, CONFLICT_RESOLUTION: 4, RETURN_TYPE: 5 },
        Accessibility: { DEVICE_POWERED_ON: 0 }, ConflictResolution: { THROW_ERROR: 0 }, ReturnType: { ALL: 0 },
        ErrorCode: { NOT_FOUND: 24000002, DUPLICATED: 24000003 },
        async query() { const err = new Error('NOT_FOUND'); err.code = 24000002; throw err; },
        async add() {}, async remove() { const err = new Error('NOT_FOUND'); err.code = 24000002; throw err; },
      };
    `],
    ['@ohos.security.cryptoFramework', 'export default { createMd() { return { async update() {}, async digest() { return { data: new Uint8Array(32) }; } }; } };'],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB],
  ]),
});

const globals = globalThis as Record<string, unknown>;

const { WebDavConfiguration } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavConfiguration.ts');
const { BookshelfViewModePreferences } =
  await import('../../entry/src/main/ets/app/BookshelfViewModePreferences.ts');
const { SyncGateway } =
  await import('../../entry/src/main/ets/features/sync/application/SyncGateway.ts');
const { SyncHostConfigurationGateway } =
  await import('../../entry/src/main/ets/features/sync/application/SyncHostConfiguration.ts');
hooks.deregister();

const hostSelection = { version: 1, bookshelfViewMode: 'cover', themeSelection: {
  version: 1, appMode: 'night', reader: { id: 'night', scheme: 'night' },
  defaultDayReaderId: 'day', defaultNightReaderId: 'night',
} };

export {
  BookshelfViewModePreferences,
  SyncGateway,
  SyncHostConfigurationGateway,
  WebDavConfiguration,
  globals,
  hostSelection,
  prefData,
  withFilesDir,
};
