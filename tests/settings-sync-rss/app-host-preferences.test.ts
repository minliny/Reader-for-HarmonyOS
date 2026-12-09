import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import {
  persistedPreferenceMap,
  resetStrictHarmonyPreferences,
  simulatePreferencesProcessRestart,
  STRICT_HARMONY_PREFERENCES_STUB,
} from '../helpers/strict-harmony-preferences-stub.ts';

const appStorageValues = new Map<string, unknown>();
Object.assign(globalThis, {
  AppStorage: {
    get: (key: string) => appStorageValues.get(key),
    setOrCreate: (key: string, value: unknown) => {
      appStorageValues.set(key, value);
    },
  },
});

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.AbilityKit': 'export const common = {}; export default {};',
    '@kit.PerformanceAnalysisKit': 'export const hilog = { warn() {}, info() {}, error() {}, debug() {} };',
  },
  suffixes: {
    '/ReaderThemeHost': `
      export class ReaderThemeHost {
        static async prepareUserChange() {
          globalThis.__appPrefsBarrierCalls = (globalThis.__appPrefsBarrierCalls || 0) + 1;
          if (globalThis.__appPrefsThrowBarrier) {
            throw new Error('PRE_SAVE_BARRIER_ERROR');
          }
        }
      }
    `,
  },
});

const {
  openReaderApplicationPreferences,
  openReaderHostPreferences,
  removeReaderHostPreferencesFromCache,
} = await import('../../entry/src/main/ets/app/ReaderHostPreferences.ts');
const { ReaderAppearancePreferences } =
  await import('../../entry/src/main/ets/app/ReaderAppearancePreferences.ts');
const { ReaderControlPlacementPreferences } =
  await import('../../entry/src/main/ets/app/ReaderControlPlacementPreferences.ts');
const {
  NAVIGATION_APPEARANCE_SAVE_PENDING_KEY,
  NAVIGATION_APPEARANCE_STORAGE_KEY,
  ReaderNavigationAppearancePreferences,
} = await import('../../entry/src/main/ets/app/ReaderNavigationAppearancePreferences.ts');
const { ReaderSmartGesturePreferences } =
  await import('../../entry/src/main/ets/app/ReaderSmartGesturePreferences.ts');
const {
  readerSystemMigrationIncludesOriginals,
  setReaderSystemMigrationIncludesOriginals,
} = await import('../../entry/src/main/ets/app/ReaderSystemMigrationPreferences.ts');
const {
  ReaderTtsPrivacyPreferences,
  TTS_HIDE_LOCK_SCREEN_TITLE_KEY,
} = await import('../../entry/src/main/ets/app/ReaderTtsPrivacyPreferences.ts');
const { createDefaultReaderAppearanceSnapshot } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts');
const { DEFAULT_READER_SMART_GESTURES } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderSmartGesturePolicy.ts');
hooks.deregister();

function resetAllTestState(): void {
  resetStrictHarmonyPreferences();
  appStorageValues.clear();
  const globals = globalThis as Record<string, unknown>;
  delete globals['__strictPrefsTest'];
  globals['__appPrefsBarrierCalls'] = 0;
  globals['__appPrefsThrowBarrier'] = false;
  ReaderControlPlacementPreferences.detach();
  ReaderNavigationAppearancePreferences.detach();
  ReaderSmartGesturePreferences.detach();
  ReaderTtsPrivacyPreferences.detach();
}

test('ReaderHostPreferences opens ability-scoped and app-scoped stores and manages cache removal', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-host-prefs-gateway');
  const abilityCtx = { filesDir } as never;
  const appCtx = {} as never;

  const hostStore = await openReaderHostPreferences(abilityCtx, 'gateway_probe_v1');
  assert.equal(await hostStore.has('k1'), false);
  assert.equal(await hostStore.get('k1', 'fallback'), 'fallback');
  await hostStore.put('k1', 'v1');
  await hostStore.put('k2', 42);
  await hostStore.flush();
  assert.equal(await hostStore.has('k1'), true);
  assert.equal(persistedPreferenceMap(filesDir, 'gateway_probe_v1').get('k1'), 'v1');

  // Un-flushed put is dropped when cache is removed, while flushed data survives.
  await hostStore.put('k1', 'unflushed');
  await hostStore.delete('k2');
  await removeReaderHostPreferencesFromCache(abilityCtx, 'gateway_probe_v1');
  const reopenedHost = await openReaderHostPreferences(abilityCtx, 'gateway_probe_v1');
  assert.equal(await reopenedHost.get('k1', ''), 'v1');
  assert.equal(await reopenedHost.get('k2', 0), 42);

  const appStore = await openReaderApplicationPreferences(appCtx, 'app_probe_v1');
  await appStore.put('enabled', true);
  await appStore.flush();
  assert.equal(persistedPreferenceMap('', 'app_probe_v1').get('enabled'), true);
  assert.equal(await appStore.get('enabled', false), true);
});

test('ReaderAppearancePreferences persists snapshot under reader_appearance_v1 and preserves unconfirmed-save guard', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-appearance-prefs');
  const ctx = { filesDir } as never;
  const prefs = new ReaderAppearancePreferences(ctx);

  assert.equal(prefs.hasUnconfirmedSave(), false);
  assert.deepEqual(await prefs.load(), createDefaultReaderAppearanceSnapshot());

  const custom = { ...createDefaultReaderAppearanceSnapshot(), activeTheme: 'green', dayTheme: 'green' };
  await prefs.save(custom);
  assert.equal(prefs.hasUnconfirmedSave(), false);
  const rawSaved = persistedPreferenceMap(filesDir, 'reader_appearance_v1').get('snapshot');
  assert.equal(typeof rawSaved, 'string');
  assert.equal((JSON.parse(rawSaved as string) as { activeTheme: string }).activeTheme, 'green');

  simulatePreferencesProcessRestart();
  const reloaded = new ReaderAppearancePreferences(ctx);
  assert.equal((await reloaded.load()).activeTheme, 'green');

  // Failed flush leaves unconfirmedSave=true and load() serves the unconfirmed snapshot.
  const globals = globalThis as Record<string, unknown>;
  let failFlush = true;
  globals['__strictPrefsTest'] = {
    storeOverride: () => ({
      get: async (key: string, fallback: unknown) =>
        persistedPreferenceMap(filesDir, 'reader_appearance_v1').get(key) ?? fallback,
      put: async () => {},
      flush: async () => {
        if (failFlush) throw new Error('DISK_FULL');
      },
    }),
  };
  const failingPrefs = new ReaderAppearancePreferences(ctx);
  const unconfirmed = { ...custom, activeTheme: 'night', nightTheme: 'night' };
  await assert.rejects(() => failingPrefs.save(unconfirmed), /DISK_FULL/);
  assert.equal(failingPrefs.hasUnconfirmedSave(), true);
  assert.equal((await failingPrefs.load()).activeTheme, 'night');

  // A subsequent successful save clears the unconfirmed flag.
  failFlush = false;
  await failingPrefs.save(unconfirmed);
  assert.equal(failingPrefs.hasUnconfirmedSave(), false);
});

test('ReaderControlPlacementPreferences persists alignment under reader_control_placement_v1 and handles pending retries', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-control-placement');
  const ctx = { filesDir } as never;

  await ReaderControlPlacementPreferences.install(ctx, () => true);
  assert.equal(appStorageValues.get('readerControlAlignment'), 'center');

  assert.equal(await ReaderControlPlacementPreferences.select('left', () => true), 'confirmed');
  assert.equal(appStorageValues.get('readerControlAlignment'), 'left');
  assert.equal(persistedPreferenceMap(filesDir, 'reader_control_placement_v1').get('alignment'), 'left');

  // Simulate flush failure -> pending generation recorded, retry confirms once I/O recovers.
  const globals = globalThis as Record<string, unknown>;
  let failFlush = true;
  const stagedPlacement = new Map<string, unknown>();
  globals['__strictPrefsTest'] = {
    storeOverride: () => ({
      get: async (_k: string, fallback: unknown) =>
        persistedPreferenceMap(filesDir, 'reader_control_placement_v1').get('alignment') ?? fallback,
      put: async (k: string, v: unknown) => { stagedPlacement.set(k, v); },
      flush: async () => {
        if (failFlush) throw new Error('IO_ERR');
        for (const [k, v] of stagedPlacement) {
          persistedPreferenceMap(filesDir, 'reader_control_placement_v1').set(k, v);
        }
      },
    }),
  };
  ReaderControlPlacementPreferences.detach(ctx);
  await ReaderControlPlacementPreferences.install(ctx, () => true);
  assert.equal(await ReaderControlPlacementPreferences.select('right', () => true), 'pending');
  const pendingGen = appStorageValues.get('readerControlPlacementPendingGeneration') as number;
  assert.ok(pendingGen > 0);

  failFlush = false;
  assert.equal(await ReaderControlPlacementPreferences.retry(pendingGen, () => true), 'confirmed');
  assert.equal(appStorageValues.get('readerControlPlacementPendingGeneration'), 0);
  assert.equal(appStorageValues.get('readerControlAlignment'), 'right');

  delete globals['__strictPrefsTest'];
  await ReaderControlPlacementPreferences.resetDefaults();
  assert.equal(appStorageValues.get('readerControlAlignment'), 'center');
  assert.equal(persistedPreferenceMap(filesDir, 'reader_control_placement_v1').get('alignment'), 'center');

  ReaderControlPlacementPreferences.detach(ctx);
  assert.equal(await ReaderControlPlacementPreferences.select('left', () => true), 'ignored');
});

test('ReaderNavigationAppearancePreferences persists snapshot under reader_navigation_appearance_v1 and retries failed writes', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-nav-appearance');
  const ctx = { filesDir } as never;

  ReaderNavigationAppearancePreferences.attach(ctx);
  await ReaderNavigationAppearancePreferences.save({ override: 'unset', renderMode: 'performance' });
  assert.deepEqual(appStorageValues.get(NAVIGATION_APPEARANCE_STORAGE_KEY), {
    override: 'unset',
    renderMode: 'performance',
  });
  const storedRaw = persistedPreferenceMap(filesDir, 'reader_navigation_appearance_v1').get('snapshot') as string;
  assert.deepEqual(JSON.parse(storedRaw), { override: 'unset', renderMode: 'performance' });

  // Simulate flush failure -> pending key stays true and retry commits original change.
  const globals = globalThis as Record<string, unknown>;
  let failFlush = true;
  const staged = new Map<string, unknown>([['snapshot', storedRaw]]);
  globals['__strictPrefsTest'] = {
    storeOverride: () => ({
      get: async (k: string, fallback: unknown) => (staged.has(k) ? staged.get(k) : fallback),
      put: async (k: string, v: unknown) => { staged.set(k, v); },
      flush: async () => {
        if (failFlush) throw new Error('FLUSH_ERR');
        persistedPreferenceMap(filesDir, 'reader_navigation_appearance_v1').set('snapshot', staged.get('snapshot'));
      },
    }),
  };
  ReaderNavigationAppearancePreferences.detach();
  ReaderNavigationAppearancePreferences.attach(ctx);
  await assert.rejects(() => ReaderNavigationAppearancePreferences.save({ override: 'systemNative' }), /FLUSH_ERR/);
  assert.equal(appStorageValues.get(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY), true);

  failFlush = false;
  await ReaderNavigationAppearancePreferences.retry();
  assert.equal(appStorageValues.get(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY), false);
  assert.deepEqual(appStorageValues.get(NAVIGATION_APPEARANCE_STORAGE_KEY), {
    override: 'systemNative',
    renderMode: 'performance',
  });

  delete globals['__strictPrefsTest'];
  await ReaderNavigationAppearancePreferences.resetDefaults(() => true);
  assert.deepEqual(appStorageValues.get(NAVIGATION_APPEARANCE_STORAGE_KEY), {
    override: 'systemNative',
    renderMode: 'quality',
  });
});

test('ReaderSmartGesturePreferences and ReaderTtsPrivacyPreferences persist exact keys, notify listeners, and reset cleanly', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-gesture-tts-prefs');
  const ctx = { filesDir } as never;

  ReaderSmartGesturePreferences.attach(ctx);
  await ReaderSmartGesturePreferences.select({ enabled: true, tapAction: 'toggleControls' }, () => true);
  const gestureJson = persistedPreferenceMap(filesDir, 'reader_smart_gestures_v1').get('settings') as string;
  assert.deepEqual(JSON.parse(gestureJson), { enabled: true, tapAction: 'toggleControls' });
  assert.deepEqual(appStorageValues.get('readerSmartGestureSettings'), { enabled: true, tapAction: 'toggleControls' });

  simulatePreferencesProcessRestart();
  ReaderSmartGesturePreferences.detach();
  ReaderSmartGesturePreferences.attach(ctx);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(appStorageValues.get('readerSmartGestureSettings'), { enabled: true, tapAction: 'toggleControls' });

  await ReaderSmartGesturePreferences.resetDefaults(() => true);
  assert.deepEqual(appStorageValues.get('readerSmartGestureSettings'), DEFAULT_READER_SMART_GESTURES);

  const observed: boolean[] = [];
  const unsubThrowing = ReaderTtsPrivacyPreferences.subscribe(() => {
    throw new Error('LISTENER_FAILURE');
  });
  const unsubValid = ReaderTtsPrivacyPreferences.subscribe((hidden: boolean) => {
    observed.push(hidden);
  });

  ReaderTtsPrivacyPreferences.attach(ctx);
  await ReaderTtsPrivacyPreferences.setHidden(true, () => true);
  assert.equal(ReaderTtsPrivacyPreferences.isHidden(), true);
  assert.equal(appStorageValues.get(TTS_HIDE_LOCK_SCREEN_TITLE_KEY), true);
  assert.equal(persistedPreferenceMap(filesDir, 'reader_tts_privacy_v1').get('hideLockScreenBookTitle'), true);
  assert.equal(observed[observed.length - 1], true);

  await ReaderTtsPrivacyPreferences.resetDefaults(() => true);
  assert.equal(ReaderTtsPrivacyPreferences.isHidden(), false);
  assert.equal(observed[observed.length - 1], false);
  unsubThrowing();
  unsubValid();
});

test('ReaderSystemMigrationPreferences uses application-scoped reader_system_migration_v1 and confirms writes', async () => {
  resetAllTestState();
  const appCtxA = { filesDir: join(tmpdir(), 'app-a') } as never;
  const appCtxB = { filesDir: join(tmpdir(), 'app-b') } as never;

  // Note: STRICT_HARMONY_PREFERENCES_STUB keys stores by `${context.filesDir ?? ''}::${name}`,
  // while on HarmonyOS applicationContext points to the shared app preferences directory.
  // Verify the store name passed to @ohos.data.preferences is exact (`reader_system_migration_v1`).
  const seenNames: string[] = [];
  const globals = globalThis as Record<string, unknown>;
  const data = new Map<string, unknown>();
  let dropPut = false;
  globals['__strictPrefsTest'] = {
    storeOverride: (_ctx: unknown, name: string) => {
      seenNames.push(name);
      return {
        get: async (k: string, fallback: unknown) => (data.has(k) ? data.get(k) : fallback),
        put: async (k: string, v: unknown) => {
          if (!dropPut) data.set(k, v);
        },
        flush: async () => {},
      };
    },
  };

  assert.equal(await readerSystemMigrationIncludesOriginals(appCtxA), false);
  await setReaderSystemMigrationIncludesOriginals(appCtxA, true);
  assert.deepEqual(seenNames, ['reader_system_migration_v1', 'reader_system_migration_v1']);
  assert.equal(data.get('include_originals'), true);
  assert.equal(appStorageValues.get('readerSystemMigrationOriginals'), true);
  assert.equal(await readerSystemMigrationIncludesOriginals(appCtxB), true);

  dropPut = true;
  await assert.rejects(
    () => setReaderSystemMigrationIncludesOriginals(appCtxA, false),
    /SYSTEM_MIGRATION_PREFERENCE_UNCONFIRMED/,
  );
  // AppStorage was not mutated to false after unconfirmed check failed.
  assert.equal(appStorageValues.get('readerSystemMigrationOriginals'), true);
});
