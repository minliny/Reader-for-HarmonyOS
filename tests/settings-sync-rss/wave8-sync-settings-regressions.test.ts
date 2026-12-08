import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';

const etsHooks = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.ets')) {
      const source = readFileSync(fileURLToPath(url), 'utf8').replace(/^@(?:Observed|Track|State)\b[^\n]*\n/gm, '');
      return { format: 'module', source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: url }), shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const secrets = new Map<string, Uint8Array>();
const removedAliases: string[] = [];
(globalThis as Record<string, unknown>).__wave8Secrets = secrets;
(globalThis as Record<string, unknown>).__wave8RemovedAliases = removedAliases;

let barrierCalls = 0;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.file.fs': 'export default {};',
    '@kit.AbilityKit': 'export const common = {}; export const bundleManager = {}; export default {};',
    '@kit.BasicServicesKit': 'export const pasteboard = {}; export default {};',
    '@ohos.app.ability.common': 'export default {};',
    '@kit.PerformanceAnalysisKit': 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };',
    '@ohos.url': 'class HarmonyURL extends URL { static parseURL(raw, base) { return new HarmonyURL(raw, base); } } export default { URL: HarmonyURL };',
    '@ohos.util': 'export default { TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } }, TextDecoder: { create(e = "utf-8", o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } } };',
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
        async read() { globalThis.__wave8CursorReads = (globalThis.__wave8CursorReads || 0) + 1; return undefined; }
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
        async read() { globalThis.__wave8CursorReads = (globalThis.__wave8CursorReads || 0) + 1; return undefined; }
        async runSteps() { throw new Error('unused'); }
      }
      export class SettingsGateway {
        async load() { return createDefaultSettingsSnapshot(); }
        async loadBookSettings() { return {}; }
        async loadTtsSpeechRates() { return {}; }
        async loadReadingToggles() { return {}; }
        async save() {}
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
etsHooks.deregister();
void barrierCalls;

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
  secrets.set('scoped.webdav.cfg.chunk.5', webDavUtf8('cafebabe'));
  secrets.set('scoped.webdav.cfg', webDavUtf8('{corrupt-json'));

  await store.remove('webdav.cfg');
  assert.equal(secrets.size, 0);
  assert.ok(removedAliases.includes('scoped.webdav.cfg.chunk.0'));
  assert.ok(removedAliases.includes('scoped.webdav.cfg.chunk.5'));

  const nonNotFound = Object.assign(new Error('ASSET_LOCKED'), { code: 24000010 });
  (globalThis as Record<string, unknown>).__wave8AssetRemoveError = nonNotFound;
  try {
    await assert.rejects(() => store.remove('webdav.cfg'), /ASSET_LOCKED/);
  } finally {
    delete (globalThis as Record<string, unknown>).__wave8AssetRemoveError;
  }
});

test('H-4167-6: ReaderSmartGesturePreferences and ReaderTtsPrivacyPreferences lazily recover store on write after transient attach failure', async () => {
  resetStrictHarmonyPreferences();
  let failPrefs = true;
  const ctx = {
    get filesDir(): string {
      if (failPrefs) throw new Error('TRANSIENT_PREFS_ERR');
      return '/tmp/wave8-prefs';
    },
  };

  ReaderSmartGesturePreferences.attach(ctx as never);
  ReaderTtsPrivacyPreferences.attach(ctx as never);
  await new Promise((r) => setTimeout(r, 20));

  failPrefs = false;
  await ReaderSmartGesturePreferences.select({ enabled: true, tapAction: 'menu' }, () => true);
  await ReaderTtsPrivacyPreferences.setHidden(true, () => true);

  ReaderSmartGesturePreferences.detach();
  ReaderTtsPrivacyPreferences.detach();

  // Detach while openStore is in flight must not resurrect store after detach().
  ReaderSmartGesturePreferences.attach(ctx as never);
  ReaderSmartGesturePreferences.detach();
  await new Promise((r) => setTimeout(r, 20));
  await assert.rejects(
    () => ReaderSmartGesturePreferences.resetDefaults(() => true),
    /SMART_GESTURE_PREFERENCES_(?:RETIRED|UNAVAILABLE)/,
  );
});

test('H-4122-4: SettingsPresentation.resumeInterruptedRestoreDefaults fast-paths cursor absence and retry never classifies failure as undispatched', async () => {
  const rt = {
    getUIAbilityContext: () => ({ filesDir: '/tmp/wave8-settings' }),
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
  presentation.mount(rt as never, () => {});
  presentation.open(rt as never, 'settings', 'settings-1', () => true);
  await new Promise((r) => setTimeout(r, 20));
  const beforeBarriers = Number((globalThis as Record<string, unknown>).__wave8BarrierCalls ?? 0);
  const res = await presentation.resumeInterruptedRestoreDefaults('settings-1');
  assert.equal(res, undefined);
  assert.equal(Number((globalThis as Record<string, unknown>).__wave8BarrierCalls ?? 0), beforeBarriers);

  // Trigger a reset failure first so `operation.receipt` has a retryable reset generation,
  // then fail pre-save in `'retry'` mode and verify confirmation is `'unknown'` (never `'undispatched'`).
  await presentation.restoreDefaults('settings-1');
  const gen = presentation.operation.receipt?.facts.generation ?? 0;
  assert.ok(gen > 0);
  (globalThis as Record<string, unknown>).__wave8ThrowBarrier = true;
  presentation.reconcile('settings-1', gen, true);
  await new Promise((r) => setTimeout(r, 30));
  (globalThis as Record<string, unknown>).__wave8ThrowBarrier = false;
  assert.equal(presentation.operation.receipt?.receipt.confirmation, 'unknown');
  presentation.dispose();
});
