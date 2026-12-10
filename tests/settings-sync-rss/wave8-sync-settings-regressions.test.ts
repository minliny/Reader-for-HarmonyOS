import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ABILITY_KIT_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';

const secrets = new Map<string, Uint8Array>();
const removedAliases: string[] = [];
(globalThis as Record<string, unknown>).__wave8Secrets = secrets;
(globalThis as Record<string, unknown>).__wave8RemovedAliases = removedAliases;

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.BasicServicesKit': 'export const pasteboard = {}; export default {};',
    '@ohos.app.ability.common': 'export default {};',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.security.asset': `
      const Tag = { ALIAS: 'ALIAS', SECRET: 'SECRET', ACCESSIBILITY: 'ACCESSIBILITY', CONFLICT_RESOLUTION: 'CONFLICT_RESOLUTION', RETURN_TYPE: 'RETURN_TYPE' };
      const ErrorCode = { NOT_FOUND: 24000002, DUPLICATED: 24000003 };
      const Accessibility = { DEVICE_POWERED_ON: 1 };
      const ConflictResolution = { THROW_ERROR: 1 };
      const ReturnType = { ALL: 1 };
      export default {
        Tag, ErrorCode, Accessibility, ConflictResolution, ReturnType,
        async query(tags) {
          const alias = new globalThis.TextDecoder().decode(tags.get('ALIAS'));
          const secret = globalThis.__wave8Secrets.get(alias);
          if (!secret) { const err = new Error('NOT_FOUND'); err.code = 24000002; throw err; }
          return [new Map([['SECRET', secret]])];
        },
        async add(tags) {
          const alias = new globalThis.TextDecoder().decode(tags.get('ALIAS'));
          globalThis.__wave8Secrets.set(alias, tags.get('SECRET'));
        },
        async remove(tags) {
          const forcedErr = globalThis.__wave8AssetRemoveError;
          if (forcedErr) throw forcedErr;
          const alias = new globalThis.TextDecoder().decode(tags.get('ALIAS'));
          globalThis.__wave8RemovedAliases.push(alias);
          globalThis.__wave8Secrets.delete(alias);
        },
      };
    `,
  },
  suffixes: {
    '/ReaderThemeHost': 'export class ReaderThemeHost { static async prepareUserChange() { globalThis.__wave8BarrierCalls = (globalThis.__wave8BarrierCalls || 0) + 1; if (globalThis.__wave8ThrowBarrier) throw new Error("PRE_SAVE_BARRIER_ERROR"); } }',
    '/SettingsRestoreDefaultsCoordinator': `
      export class SettingsRestoreDefaultsCursor {
        async read() { globalThis.__wave8CursorReads = (globalThis.__wave8CursorReads || 0) + 1; globalThis.__wave8OnCursorRead?.(); return undefined; }
        async runSteps() { throw new Error('unused'); }
      }
      export function buildRestoreDefaultsSteps() { return []; }
      export function resetBookshelfAppStorageFilters() {}
      export async function awaitPendingRestoreDefaultsRecovery() { globalThis.__wave8BarrierCalls = (globalThis.__wave8BarrierCalls || 0) + 1; }
    `,
    '/LocalRecoveryFile': 'export const LOCAL_RECOVERY_MAX_BYTES = 1024; export function recoveryUtf8(t) { return new globalThis.TextEncoder().encode(t); } export function recoveryText(b) { return new globalThis.TextDecoder().decode(b); } export async function recoveryDigest() { return "0".repeat(64); } export async function recoveryOutput() {} export async function recoveryRead() { return new Uint8Array(0); } export async function recoveryReserve() {} export async function recoveryVisitFile() { return "0".repeat(64); } export async function recoveryWithFile() {} export async function compressToZip() {} export async function decompressFromZip() {} export async function openRecoveryFile() {} export async function sealRecoveryFile() {} export function zipOriginalSize() { return 0; }',
    '/HttpExecuteHost': `
      export class HttpExecuteHost {
        static instance = {
          async executeWebDav(_base, descriptor) {
            if (descriptor.method === 'MKCOL') return { status: 403, bytes: new Uint8Array(0), headers: {}, finalUrl: '' };
            return { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: '' };
          },
        };
      }
    `,
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static currentOwner = undefined; static current() { return ReaderRuntimeOwner.currentOwner; } static isCurrent(o) { return o === ReaderRuntimeOwner.currentOwner; } }',
    '/SettingsGateway': `
      export function createDefaultSettingsSnapshot() {
        return { autoCheckUpdate: true, tapBottomScrollTop: true, reduceMotion: false, developerMode: false, wideNavigationRail: false };
      }
      export function settingsAfterToggle(s, k, v) { return { ...s, [k]: v }; }
      export class SettingsCacheCleanup {
        static use() { return { snapshot: { operation: { generation: 1 } }, run: async () => undefined }; }
      }
      export async function awaitPendingRestoreDefaultsRecovery() { globalThis.__wave8BarrierCalls = (globalThis.__wave8BarrierCalls || 0) + 1; }
      export class SettingsRestoreDefaultsCursor {
        async read() { globalThis.__wave8CursorReads = (globalThis.__wave8CursorReads || 0) + 1; globalThis.__wave8OnCursorRead?.(); return undefined; }
        async runSteps() { throw new Error('WAVE8_SENTINEL_RESET_FAIL'); }
      }
      export class SettingsGateway {
        async load() { return createDefaultSettingsSnapshot(); }
        async loadBookSettings() { return {}; }
        async loadTtsSpeechRates() { return {}; }
        async loadReadingToggles() { return {}; }
        async save() {}
        pending() { return false; }
        current() { return undefined; }
        subscribe() { return () => {}; }
        dispose() {}
      }
    `,
    '/ReaderBookshelfFilterState': 'export function resetBookshelfAppStorageFilters() {}',
    '/ReaderProductScope': 'export function effectiveReaderWideNavigationRail() { return false; } export function isReaderProductSurfaceEnabled() { return true; }',
    '/ReaderMotionPolicy': 'export const READER_REDUCE_MOTION_STORAGE_KEY = "reduceMotion"; export const READER_SYSTEM_REDUCE_MOTION_STORAGE_KEY = "systemReduceMotion";',
    '/ReaderSystemReduceMotion': 'export function watchReaderSystemReduceMotion() { return () => {}; }',
  },
});

Object.assign(globalThis, { AppStorage: { get: () => false, setOrCreate: () => {} } });

const { WebDavLibraryBackup } = await import('../../entry/src/main/ets/features/sync/application/WebDavLibraryBackup.ts');
const { WebDavCredentialStore, webDavUtf8 } = await import('../../entry/src/main/ets/features/sync/application/WebDavCredentialStore.ts');
const { ReaderSmartGesturePreferences } = await import('../../entry/src/main/ets/app/ReaderSmartGesturePreferences.ts');
const { ReaderTtsPrivacyPreferences } = await import('../../entry/src/main/ets/app/ReaderTtsPrivacyPreferences.ts');
const { SettingsPresentation } = await import('../../entry/src/main/ets/features/settings/presentation/SettingsPresentation.ets');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

test('H-4171-3: WebDavLibraryBackup treats MKCOL 403 as missing rather than readOnly', async () => {
  const backup = new WebDavLibraryBackup(
    {
      request: async (_method: string, params: Record<string, unknown>) => ({
        data: {
          request: {
            method: 'PROPFIND',
            url: `${params['baseUrl']}${params['directory'] === '/' ? '' : params['directory']}`,
          },
        },
      }),
    } as never,
    { url: 'https://dav.jianguoyun.test', directory: '/Reader/sub', allowInsecureTls: false } as never,
    undefined,
    async () => {},
    () => false,
  );
  await assert.rejects(() => (backup as unknown as { ensureDirectory(subDir?: string): Promise<void> }).ensureDirectory(), (err: unknown) => {
    assert.equal((err as { reason?: string }).reason, 'missing');
    return true;
  });
});

test('H-4171-10: WebDavCredentialStore.remove sweeps sparse orphaned chunks across full MAX_CHUNKS and surfaces non-NOT_FOUND asset errors', async () => {
  secrets.clear();
  removedAliases.length = 0;
  const store = new WebDavCredentialStore((alias) => `scoped.${alias}`);
  secrets.set('scoped.webdav.cfg.chunk.0', webDavUtf8('deadbeef'));
  // Corrupt/empty chunk alias must still be removed directly without query()-failing.
  secrets.set('scoped.webdav.cfg.chunk.5', new Uint8Array(0));
  secrets.set('scoped.webdav.cfg', webDavUtf8('{corrupt-json'));

  await store.remove('webdav.cfg');
  assert.equal(secrets.size, 0);
  assert.ok(removedAliases.includes('scoped.webdav.cfg.chunk.0'));
  assert.ok(removedAliases.includes('scoped.webdav.cfg.chunk.5'));

  // With a corrupt manifest, sweepOrphans = true removes chunk.0 first; non-NOT_FOUND asset error propagates from inside sweepOrphans.
  secrets.set('scoped.webdav.cfg', webDavUtf8('{corrupt-json'));
  const nonNotFound = Object.assign(new Error('ASSET_LOCKED'), { code: 24000010 });
  (globalThis as Record<string, unknown>).__wave8AssetRemoveError = nonNotFound;
  try {
    await assert.rejects(() => store.remove('webdav.cfg'), /ASSET_LOCKED/);
  } finally {
    delete (globalThis as Record<string, unknown>).__wave8AssetRemoveError;
  }
});

test('H-4167-6: ReaderSmartGesturePreferences and ReaderTtsPrivacyPreferences lazily recover store on write after transient attach failure', { timeout: 5000 }, async () => {
  resetStrictHarmonyPreferences();
  let failPrefs = true;
  let failedOpens = 0;
  const bothOpensFailed = Promise.withResolvers<void>();
  const ctx = {
    get filesDir(): string {
      if (failPrefs) {
        failedOpens += 1;
        if (failedOpens === 2) bothOpensFailed.resolve();
        throw new Error('TRANSIENT_PREFS_ERR');
      }
      return join(tmpdir(), 'wave8-prefs');
    },
  };

  ReaderSmartGesturePreferences.attach(ctx as never);
  ReaderTtsPrivacyPreferences.attach(ctx as never);
  await bothOpensFailed.promise;

  failPrefs = false;
  await ReaderSmartGesturePreferences.select({ enabled: true, tapAction: 'menu' }, () => true);
  await ReaderTtsPrivacyPreferences.setHidden(true, () => true);

  ReaderSmartGesturePreferences.detach();
  ReaderTtsPrivacyPreferences.detach();

  // Hold the native open across detach, then drain the preference lane with a user write.
  const openEntered = Promise.withResolvers<void>();
  const nativeOpen = Promise.withResolvers<{ get: () => Promise<string> }>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => {
        openEntered.resolve();
        return nativeOpen.promise;
      },
    },
  });
  try {
    ReaderSmartGesturePreferences.attach(ctx as never);
    await openEntered.promise;
    ReaderSmartGesturePreferences.detach();
    nativeOpen.resolve({ get: async () => '' });
    await assert.rejects(
      () => ReaderSmartGesturePreferences.resetDefaults(() => true),
      /SMART_GESTURE_PREFERENCES_(?:RETIRED|UNAVAILABLE)/,
    );
  } finally {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
  }
});

test('H-4122-4: SettingsPresentation.resumeInterruptedRestoreDefaults fast-paths cursor absence and retry never classifies failure as undispatched', { timeout: 5000 }, async (t) => {
  const rt = {
    getUIAbilityContext: () => ({ filesDir: join(tmpdir(), 'wave8-settings') }),
    getAppearanceStore: () => ({
      current: () => ({ appThemeMode: 'system', activeTheme: 'paper', dayTheme: 'paper', nightTheme: 'ink', font: 'system' }),
      subscribe: () => () => {},
    }),
  };
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = rt;
  (globalThis as Record<string, unknown>).__wave8BarrierCalls = 0;
  (globalThis as Record<string, unknown>).__wave8CursorReads = 0;
  (globalThis as Record<string, unknown>).__wave8ThrowBarrier = false;

  const presentation = new SettingsPresentation();
  t.after(() => presentation.dispose());
  presentation.mount(rt as never, () => {});
  const startupCursorRead = Promise.withResolvers<void>();
  (globalThis as Record<string, unknown>).__wave8OnCursorRead = startupCursorRead.resolve;
  t.after(() => { delete (globalThis as Record<string, unknown>).__wave8OnCursorRead; });
  presentation.open(rt as never, 'settings', 'settings-1', () => true);
  await startupCursorRead.promise;
  const beforeBarriers = Number((globalThis as Record<string, unknown>).__wave8BarrierCalls ?? 0);
  const res = await presentation.resumeInterruptedRestoreDefaults('settings-1');
  assert.equal(res, undefined);
  assert.equal(Number((globalThis as Record<string, unknown>).__wave8BarrierCalls ?? 0), beforeBarriers);

  // Trigger a reset failure first so `operation.receipt` has a retryable reset generation,
  // then fail pre-save in `'retry'` mode and verify confirmation is `'unknown'` (never `'undispatched'`).
  await presentation.restoreDefaults('settings-1');
  const gen = presentation.operation.receipt?.facts.generation ?? 0;
  assert.ok(gen > 0);
  assert.equal(presentation.operation.receipt?.receipt.confirmation, 'unknown');
  assert.match(presentation.operation.receipt?.refreshError ?? '', /WAVE8_SENTINEL_RESET_FAIL/);
  (globalThis as Record<string, unknown>).__wave8ThrowBarrier = true;
  presentation.reconcile('settings-1', gen, true);
  const expires = Date.now() + 3000;
  while ((presentation.operation.receipt?.facts.generation ?? 0) <= gen) {
    assert.ok(Date.now() < expires, 'retry must publish a fresh failed receipt');
    await nextTurn();
  }
  (globalThis as Record<string, unknown>).__wave8ThrowBarrier = false;
  assert.equal(presentation.operation.receipt?.receipt.confirmation, 'unknown');
});
