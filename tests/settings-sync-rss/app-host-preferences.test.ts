import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  registerStrictHarmonyHooks,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_SHA256_CRYPTO_STUB,
} from '../helpers/strict-harmony-hooks.ts';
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
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static currentOwner = undefined;
        static current() { return ReaderRuntimeOwner.currentOwner; }
        static isCurrent(owner) { return owner !== undefined && ReaderRuntimeOwner.currentOwner === owner; }
      }
    `,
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
const {
  readWebDavAutoBackupState,
  readWebDavIncludeOriginals,
  recordWebDavAutoBackupAttempt,
  recordWebDavAutoBackupSuccess,
  setWebDavAutoBackupFrequency,
  setWebDavIncludeOriginals,
} = await import('../../entry/src/main/ets/features/sync/application/WebDavAutoBackupPreferences.ts');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
const { ReaderSettingsGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderSettingsGateway.ts');
const { ReaderTtsPreferencesGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderTtsPreferencesGateway.ts');
const { createDefaultReaderSettingsSnapshot } =
  await import('../../entry/src/main/ets/common/reading/ReaderSettingsState.ts');
const { createDefaultReaderAppearanceSnapshot } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts');
const { DEFAULT_READER_SMART_GESTURES } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderSmartGesturePolicy.ts');
const { flushRuntimeCloseResets } =
  await import('../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

function resetAllTestState(): void {
  resetStrictHarmonyPreferences();
  appStorageValues.clear();
  const globals = globalThis as Record<string, unknown>;
  delete globals['__strictPrefsTest'];
  globals['__appPrefsBarrierCalls'] = 0;
  globals['__appPrefsThrowBarrier'] = false;
  ReaderControlPlacementPreferences.detach();
  ReaderSmartGesturePreferences.detach();
  ReaderTtsPrivacyPreferences.detach();
}

function barrierCalls(): number {
  return Number((globalThis as Record<string, unknown>)['__appPrefsBarrierCalls'] ?? 0);
}

test('ReaderHostPreferences opens ability-scoped and app-scoped stores and manages cache removal', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-host-prefs-gateway');
  const abilityCtx = { filesDir } as never;
  const appCtxWithoutFilesDir = {} as never;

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

  // openReaderApplicationPreferences must not require context.filesDir.
  const appStore = await openReaderApplicationPreferences(appCtxWithoutFilesDir, 'app_probe_v1');
  await appStore.put('enabled', true);
  await appStore.flush();
  assert.equal(persistedPreferenceMap('', 'app_probe_v1').get('enabled'), true);
  assert.equal(await appStore.get('enabled', false), true);
});

test('ReaderAppearancePreferences persists snapshot, handles non-string/corrupt payloads, and guards put/flush failures', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-appearance-prefs');
  const ctx = { filesDir } as never;
  const prefs = new ReaderAppearancePreferences(ctx);

  assert.equal(prefs.hasUnconfirmedSave(), false);
  assert.deepEqual(await prefs.load(), createDefaultReaderAppearanceSnapshot());

  // Non-string and corrupt JSON payloads under 'snapshot' fall back to default snapshot.
  persistedPreferenceMap(filesDir, 'reader_appearance_v1').set('snapshot', 123);
  assert.deepEqual(await new ReaderAppearancePreferences(ctx).load(), createDefaultReaderAppearanceSnapshot());
  persistedPreferenceMap(filesDir, 'reader_appearance_v1').set('snapshot', '{bad');
  assert.deepEqual(await new ReaderAppearancePreferences(ctx).load(), createDefaultReaderAppearanceSnapshot());

  const custom = { ...createDefaultReaderAppearanceSnapshot(), activeTheme: 'green', dayTheme: 'green' };
  await prefs.save(custom);
  assert.equal(prefs.hasUnconfirmedSave(), false);
  const rawSaved = persistedPreferenceMap(filesDir, 'reader_appearance_v1').get('snapshot');
  assert.equal(typeof rawSaved, 'string');
  assert.equal((JSON.parse(rawSaved as string) as { activeTheme: string }).activeTheme, 'green');

  simulatePreferencesProcessRestart();
  const reloaded = new ReaderAppearancePreferences(ctx);
  assert.equal((await reloaded.load()).activeTheme, 'green');

  // Both put() rejection and flush() rejection leave unconfirmedSave=true and load() serves unconfirmedSnapshot.
  const globals = globalThis as Record<string, unknown>;
  let failPut = true;
  let failFlush = false;
  globals['__strictPrefsTest'] = {
    storeOverride: () => ({
      get: async (key: string, fallback: unknown) =>
        persistedPreferenceMap(filesDir, 'reader_appearance_v1').get(key) ?? fallback,
      put: async () => {
        if (failPut) throw new Error('PUT_ERR');
      },
      flush: async () => {
        if (failFlush) throw new Error('DISK_FULL');
      },
    }),
  };
  const failingPutPrefs = new ReaderAppearancePreferences(ctx);
  const unconfirmedPut = { ...custom, activeTheme: 'night', nightTheme: 'night' };
  await assert.rejects(() => failingPutPrefs.save(unconfirmedPut), /PUT_ERR/);
  assert.equal(failingPutPrefs.hasUnconfirmedSave(), true);
  assert.equal((await failingPutPrefs.load()).activeTheme, 'night');

  failPut = false;
  failFlush = true;
  const unconfirmedFlush = { ...custom, activeTheme: 'paper', dayTheme: 'paper' };
  await assert.rejects(() => failingPutPrefs.save(unconfirmedFlush), /DISK_FULL/);
  assert.equal(failingPutPrefs.hasUnconfirmedSave(), true);
  assert.equal((await failingPutPrefs.load()).activeTheme, 'paper');

  // A subsequent successful save clears the unconfirmed flag.
  failFlush = false;
  await failingPutPrefs.save(unconfirmedFlush);
  assert.equal(failingPutPrefs.hasUnconfirmedSave(), false);
});

test('ReaderControlPlacementPreferences persists alignment under reader_control_placement_v1 and handles pending retries', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-control-placement');
  const ctx = { filesDir } as never;

  await ReaderControlPlacementPreferences.install(ctx, () => true);
  assert.equal(appStorageValues.get('readerControlAlignment'), 'center');

  const beforeBarrier = barrierCalls();
  assert.equal(await ReaderControlPlacementPreferences.select('left', () => true), 'confirmed');
  assert.equal(barrierCalls(), beforeBarrier + 1);
  assert.equal(appStorageValues.get('readerControlAlignment'), 'left');
  assert.equal(persistedPreferenceMap(filesDir, 'reader_control_placement_v1').get('alignment'), 'left');

  // Barrier rejection prevents store writes.
  const globals = globalThis as Record<string, unknown>;
  globals['__appPrefsThrowBarrier'] = true;
  await assert.rejects(() => ReaderControlPlacementPreferences.select('right', () => true), /PRE_SAVE_BARRIER_ERROR/);
  assert.equal(persistedPreferenceMap(filesDir, 'reader_control_placement_v1').get('alignment'), 'left');
  globals['__appPrefsThrowBarrier'] = false;

  // Simulate flush failure -> pending generation recorded, retry confirms once I/O recovers.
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

  // Re-install against the real preferences stub before resetDefaults so reset persists directly to STRICT_HARMONY_PREFERENCES_STUB.
  delete globals['__strictPrefsTest'];
  ReaderControlPlacementPreferences.detach(ctx);
  await ReaderControlPlacementPreferences.install(ctx, () => true);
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
  try {
  const beforeBarrier = barrierCalls();
  await ReaderNavigationAppearancePreferences.save({ override: 'unset', renderMode: 'performance' });
  assert.equal(barrierCalls(), beforeBarrier + 1);
  assert.deepEqual(appStorageValues.get(NAVIGATION_APPEARANCE_STORAGE_KEY), {
    override: 'unset',
    renderMode: 'performance',
  });
  const storedRaw = persistedPreferenceMap(filesDir, 'reader_navigation_appearance_v1').get('snapshot') as string;
  assert.deepEqual(JSON.parse(storedRaw), { override: 'unset', renderMode: 'performance' });

  // Barrier rejection prevents store mutation.
  const globals = globalThis as Record<string, unknown>;
  globals['__appPrefsThrowBarrier'] = true;
  await assert.rejects(
    () => ReaderNavigationAppearancePreferences.save({ override: 'systemNative' }),
    /PRE_SAVE_BARRIER_ERROR/,
  );
  assert.equal(persistedPreferenceMap(filesDir, 'reader_navigation_appearance_v1').get('snapshot'), storedRaw);
  globals['__appPrefsThrowBarrier'] = false;

  // Simulate flush failure -> pending key stays true and retry commits original change.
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
  ReaderNavigationAppearancePreferences.detach(ctx);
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

  // Re-attach against real preferences stub before resetDefaults and verify persisted default snapshot.
  delete globals['__strictPrefsTest'];
  ReaderNavigationAppearancePreferences.detach(ctx);
  ReaderNavigationAppearancePreferences.attach(ctx);
  await ReaderNavigationAppearancePreferences.resetDefaults(() => true);
  const expectedDefaults = { override: 'systemNative', renderMode: 'quality' };
  assert.deepEqual(appStorageValues.get(NAVIGATION_APPEARANCE_STORAGE_KEY), expectedDefaults);
  const resetRaw = persistedPreferenceMap(filesDir, 'reader_navigation_appearance_v1').get('snapshot') as string;
  assert.deepEqual(JSON.parse(resetRaw), expectedDefaults);
  } finally {
    ReaderNavigationAppearancePreferences.detach(ctx);
  }
});

test('ReaderNavigationAppearancePreferences preserves original AppStorage appearance on barrier/put/flush failures in both directions', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-nav-appearance-rollback');
  const ctx = { filesDir } as never;
  const globals = globalThis as Record<string, unknown>;

  ReaderNavigationAppearancePreferences.attach(ctx);
  try {
  await ReaderNavigationAppearancePreferences.save({ override: 'systemNative', renderMode: 'quality' });
  assert.deepEqual(appStorageValues.get(NAVIGATION_APPEARANCE_STORAGE_KEY), {
    override: 'systemNative',
    renderMode: 'quality',
  });

  // 1. Barrier failure when switching systemNative -> unset leaves systemNative intact.
  globals['__appPrefsThrowBarrier'] = true;
  await assert.rejects(
    () => ReaderNavigationAppearancePreferences.save({ override: 'unset' }),
    /PRE_SAVE_BARRIER_ERROR/,
  );
  globals['__appPrefsThrowBarrier'] = false;
  assert.deepEqual(appStorageValues.get(NAVIGATION_APPEARANCE_STORAGE_KEY), {
    override: 'systemNative',
    renderMode: 'quality',
  });
  assert.equal(appStorageValues.get(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY), false);

  // 2. Flush failure when switching systemNative -> unset preserves systemNative in AppStorage and marks pending.
  let failFlush = true;
  const staged = new Map<string, unknown>([
    ['snapshot', persistedPreferenceMap(filesDir, 'reader_navigation_appearance_v1').get('snapshot')],
  ]);
  globals['__strictPrefsTest'] = {
    storeOverride: () => ({
      get: async (k: string, fallback: unknown) => (staged.has(k) ? staged.get(k) : fallback),
      put: async (k: string, v: unknown) => { staged.set(k, v); },
      flush: async () => {
        if (failFlush) throw new Error('MODE_SWITCH_FLUSH_ERR');
        persistedPreferenceMap(filesDir, 'reader_navigation_appearance_v1').set('snapshot', staged.get('snapshot'));
      },
    }),
  };
  ReaderNavigationAppearancePreferences.detach(ctx);
  ReaderNavigationAppearancePreferences.attach(ctx);
  await assert.rejects(() => ReaderNavigationAppearancePreferences.save({ override: 'unset' }), /MODE_SWITCH_FLUSH_ERR/);
  assert.equal(appStorageValues.get(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY), true);
  assert.deepEqual(appStorageValues.get(NAVIGATION_APPEARANCE_STORAGE_KEY), {
    override: 'systemNative',
    renderMode: 'quality',
  });

  // 3. Rejects a conflicting save() while an unconfirmed write is pending rather than silently succeeding.
  await assert.rejects(
    () => ReaderNavigationAppearancePreferences.save({ override: 'systemNative' }),
    /NAVIGATION_PREFERENCES_PENDING/,
  );

  // 4. Retry succeeds cleanly and clears pending.
  failFlush = false;
  await ReaderNavigationAppearancePreferences.retry();
  assert.equal(appStorageValues.get(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY), false);
  assert.deepEqual(appStorageValues.get(NAVIGATION_APPEARANCE_STORAGE_KEY), {
    override: 'unset',
    renderMode: 'quality',
  });
  } finally {
    ReaderNavigationAppearancePreferences.detach(ctx);
  }
});

test('ReaderSmartGesturePreferences and ReaderTtsPrivacyPreferences persist, reload deterministically after restart, and gate on barrier', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-gesture-tts-prefs');
  const ctx = { filesDir } as never;
  const globals = globalThis as Record<string, unknown>;

  ReaderSmartGesturePreferences.attach(ctx);
  const gestureBarrierBefore = barrierCalls();
  await ReaderSmartGesturePreferences.select({ enabled: true, tapAction: 'toggleControls' }, () => true);
  assert.equal(barrierCalls(), gestureBarrierBefore + 1);
  const gestureJson = persistedPreferenceMap(filesDir, 'reader_smart_gestures_v1').get('settings') as string;
  assert.deepEqual(JSON.parse(gestureJson), { enabled: true, tapAction: 'toggleControls' });
  assert.deepEqual(appStorageValues.get('readerSmartGestureSettings'), { enabled: true, tapAction: 'toggleControls' });

  // Barrier rejection prevents SmartGesture store write.
  globals['__appPrefsThrowBarrier'] = true;
  await assert.rejects(
    () => ReaderSmartGesturePreferences.select({ enabled: false, tapAction: 'next' }, () => true),
    /PRE_SAVE_BARRIER_ERROR/,
  );
  assert.equal(persistedPreferenceMap(filesDir, 'reader_smart_gestures_v1').get('settings'), gestureJson);
  globals['__appPrefsThrowBarrier'] = false;

  // Deterministic restart reload via deferred store get() completion instead of timer sleep.
  simulatePreferencesProcessRestart();
  ReaderSmartGesturePreferences.detach();
  let resolveGestureReload!: () => void;
  const gestureReloaded = new Promise<void>((resolve) => { resolveGestureReload = resolve; });
  globals['__strictPrefsTest'] = {
    storeOverride: () => ({
      get: async (k: string, fallback: unknown) => {
        const value = persistedPreferenceMap(filesDir, 'reader_smart_gestures_v1').get(k) ?? fallback;
        queueMicrotask(() => resolveGestureReload());
        return value;
      },
      put: async (k: string, v: unknown) => { persistedPreferenceMap(filesDir, 'reader_smart_gestures_v1').set(k, v); },
      flush: async () => {},
    }),
  };
  ReaderSmartGesturePreferences.attach(ctx);
  await gestureReloaded;
  await Promise.resolve();
  assert.deepEqual(appStorageValues.get('readerSmartGestureSettings'), { enabled: true, tapAction: 'toggleControls' });

  delete globals['__strictPrefsTest'];
  ReaderSmartGesturePreferences.detach();
  ReaderSmartGesturePreferences.attach(ctx);
  await ReaderSmartGesturePreferences.resetDefaults(() => true);
  assert.deepEqual(appStorageValues.get('readerSmartGestureSettings'), DEFAULT_READER_SMART_GESTURES);
  assert.deepEqual(
    JSON.parse(persistedPreferenceMap(filesDir, 'reader_smart_gestures_v1').get('settings') as string),
    DEFAULT_READER_SMART_GESTURES,
  );

  const observed: boolean[] = [];
  const unsubThrowing = ReaderTtsPrivacyPreferences.subscribe(() => {
    throw new Error('LISTENER_FAILURE');
  });
  const unsubValid = ReaderTtsPrivacyPreferences.subscribe((hidden: boolean) => {
    observed.push(hidden);
  });

  ReaderTtsPrivacyPreferences.attach(ctx);
  const ttsBarrierBefore = barrierCalls();
  await ReaderTtsPrivacyPreferences.setHidden(true, () => true);
  assert.equal(barrierCalls(), ttsBarrierBefore + 1);
  assert.equal(ReaderTtsPrivacyPreferences.isHidden(), true);
  assert.equal(appStorageValues.get(TTS_HIDE_LOCK_SCREEN_TITLE_KEY), true);
  assert.equal(persistedPreferenceMap(filesDir, 'reader_tts_privacy_v1').get('hideLockScreenBookTitle'), true);
  assert.equal(observed[observed.length - 1], true);

  // Barrier rejection prevents TTS privacy write.
  globals['__appPrefsThrowBarrier'] = true;
  await assert.rejects(() => ReaderTtsPrivacyPreferences.setHidden(false, () => true), /PRE_SAVE_BARRIER_ERROR/);
  assert.equal(persistedPreferenceMap(filesDir, 'reader_tts_privacy_v1').get('hideLockScreenBookTitle'), true);
  globals['__appPrefsThrowBarrier'] = false;

  // Restart reload for ReaderTtsPrivacyPreferences: reloads hideLockScreenBookTitle=true and notifies subscriber.
  simulatePreferencesProcessRestart();
  ReaderTtsPrivacyPreferences.detach();
  observed.length = 0;
  let resolveTtsReload!: () => void;
  const ttsReloaded = new Promise<void>((resolve) => { resolveTtsReload = resolve; });
  const unsubAwaitReload = ReaderTtsPrivacyPreferences.subscribe(() => { resolveTtsReload(); });
  ReaderTtsPrivacyPreferences.attach(ctx);
  await ttsReloaded;
  unsubAwaitReload();
  assert.equal(ReaderTtsPrivacyPreferences.isHidden(), true);
  assert.equal(appStorageValues.get(TTS_HIDE_LOCK_SCREEN_TITLE_KEY), true);
  assert.deepEqual(observed, [true]);

  await ReaderTtsPrivacyPreferences.resetDefaults(() => true);
  assert.equal(ReaderTtsPrivacyPreferences.isHidden(), false);
  assert.equal(observed[observed.length - 1], false);
  unsubThrowing();
  unsubValid();
});

test('ReaderSystemMigrationPreferences uses application-scoped reader_system_migration_v1 without requiring filesDir and confirms flushes', async () => {
  resetAllTestState();
  // Context lacking filesDir proves openReaderApplicationPreferences does not read context.filesDir.
  const appCtxNoDir = {} as never;

  const seenNames: string[] = [];
  const globals = globalThis as Record<string, unknown>;
  const data = new Map<string, unknown>();
  let dropPut = false;
  let failFlush = false;
  let flushCount = 0;
  globals['__strictPrefsTest'] = {
    storeOverride: (_ctx: unknown, name: string) => {
      seenNames.push(name);
      return {
        get: async (k: string, fallback: unknown) => (data.has(k) ? data.get(k) : fallback),
        put: async (k: string, v: unknown) => {
          if (!dropPut) data.set(k, v);
        },
        flush: async () => {
          flushCount += 1;
          if (failFlush) throw new Error('MIGRATION_FLUSH_ERR');
        },
      };
    },
  };

  assert.equal(await readerSystemMigrationIncludesOriginals(appCtxNoDir), false);
  await setReaderSystemMigrationIncludesOriginals(appCtxNoDir, true);
  assert.deepEqual(seenNames, ['reader_system_migration_v1', 'reader_system_migration_v1']);
  assert.equal(flushCount, 1);
  assert.equal(data.get('include_originals'), true);
  assert.equal(appStorageValues.get('readerSystemMigrationOriginals'), true);

  // Flush failure propagates and leaves AppStorage untouched.
  failFlush = true;
  await assert.rejects(
    () => setReaderSystemMigrationIncludesOriginals(appCtxNoDir, false),
    /MIGRATION_FLUSH_ERR/,
  );
  assert.equal(flushCount, 2);
  assert.equal(appStorageValues.get('readerSystemMigrationOriginals'), true);

  // Unconfirmed read-back after flush throws and leaves AppStorage untouched.
  failFlush = false;
  data.set('include_originals', true);
  dropPut = true;
  await assert.rejects(
    () => setReaderSystemMigrationIncludesOriginals(appCtxNoDir, false),
    /SYSTEM_MIGRATION_PREFERENCE_UNCONFIRMED/,
  );
  assert.equal(flushCount, 3);
  assert.equal(appStorageValues.get('readerSystemMigrationOriginals'), true);
});

test('WebDavAutoBackupPreferences persists application-scoped reader_webdav_auto_backup_v1 without requiring filesDir', async () => {
  resetAllTestState();
  const appCtxNoDir = {} as never;
  const sha = 'a'.repeat(64);
  const digest = 'b'.repeat(64);

  const initial = await readWebDavAutoBackupState(appCtxNoDir);
  assert.equal(initial.frequency, 'off');
  assert.equal(await readWebDavIncludeOriginals(appCtxNoDir), false);

  await setWebDavAutoBackupFrequency(appCtxNoDir, 'daily');
  await setWebDavIncludeOriginals(appCtxNoDir, true);
  await recordWebDavAutoBackupAttempt(appCtxNoDir, 1000.9);
  await recordWebDavAutoBackupSuccess(appCtxNoDir, 2000.7, sha, 'provider-1', digest, true);

  simulatePreferencesProcessRestart();
  const persisted = persistedPreferenceMap('', 'reader_webdav_auto_backup_v1');
  assert.equal(persisted.get('frequency'), 'daily');
  assert.equal(persisted.get('include_originals'), true);
  assert.equal(persisted.get('last_attempt_at'), 2000);
  assert.equal(persisted.get('last_success_at'), 2000);
  assert.equal(persisted.get('last_package_sha256'), sha);
  assert.equal(persisted.get('last_provider_identity'), 'provider-1');
  assert.equal(persisted.get('last_business_digest'), digest);
  assert.equal(persisted.get('last_include_originals'), true);

  const reloaded = await readWebDavAutoBackupState(appCtxNoDir);
  assert.equal(reloaded.frequency, 'daily');
  assert.equal(reloaded.lastAttemptAt, 2000);
  assert.equal(reloaded.lastSuccessAt, 2000);
  assert.equal(reloaded.lastPackageSha256, sha);
  assert.equal(reloaded.lastProviderIdentity, 'provider-1');
  assert.equal(reloaded.lastBusinessDigest, digest);
  assert.equal(reloaded.lastIncludeOriginals, true);
  assert.equal(await readWebDavIncludeOriginals(appCtxNoDir), true);
});

test('manga admission shares the startup settings retry after a failed read and retires a replaced owner', async () => {
  resetAllTestState();
  const owner = { getUIAbilityContext: () => ({ filesDir: join(tmpdir(), 'reader-manga-startup-prefs') }) };
  const currentOwner = ReaderRuntimeOwner as unknown as { currentOwner: unknown };
  currentOwner.currentOwner = owner;
  const readStarted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<string>();
  let reads = 0;
  (globalThis as Record<string, unknown>)['__strictPrefsTest'] = {
    storeOverride: () => ({ get: async () => {
      reads += 1;
      if (reads === 1) throw new Error('settings temporarily unavailable');
      readStarted.resolve();
      return release.promise;
    } }),
  };
  const startup = new ReaderSettingsGateway(owner as never);
  const reader = new ReaderSettingsGateway(owner as never);
  const failedLoad = startup.loadAfterConfigurationRecovery(() => currentOwner.currentOwner === owner);
  await assert.rejects(failedLoad, /settings temporarily unavailable/);
  const load = startup.loadAfterConfigurationRecovery(() => currentOwner.currentOwner === owner);
  assert.notEqual(load, failedLoad);
  assert.equal(startup.loadAfterConfigurationRecovery(() => true), load);
  let admitted = false;
  const active = reader.waitForMangaSettings(() => true).then(ready => { admitted = ready; return ready; });
  let replacementCurrent = true;
  const superseded = reader.waitForMangaSettings(() => replacementCurrent);
  await readStarted.promise;
  assert.equal(admitted, false);
  assert.equal(reader.current(), undefined);
  replacementCurrent = false;
  release.resolve(JSON.stringify({ ...createDefaultReaderSettingsSnapshot(), mangaDirection: 'horizontal' }));
  assert.equal(await active, true);
  assert.equal(await superseded, false);
  assert.equal(reader.current()?.mangaDirection, 'horizontal');
  assert.equal(startup.loadAfterConfigurationRecovery(() => true), load);
  assert.equal(reads, 2);
  assert.equal(barrierCalls(), 0);
  currentOwner.currentOwner = undefined;
  assert.equal(await reader.waitForMangaSettings(() => true), false);
});

test('ReaderSettingsGateway persists snapshot under reader_reading_settings_v1 and reconciles failed flushes via retryAccepted', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-settings-gw-prefs');
  const owner = { getUIAbilityContext: () => ({ filesDir }) };
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = owner;

  const gw = new ReaderSettingsGateway(owner as never);
  const initial = await gw.load();
  assert.equal(initial.version, 5);

  const next = { ...createDefaultReaderSettingsSnapshot(), hideStatusBar: true };
  await gw.update(next);
  await gw.updateMangaPreferences({ mangaDirection: 'horizontal', mangaPageNumbers: true });
  const persistedRaw = persistedPreferenceMap(filesDir, 'reader_reading_settings_v1').get('snapshot') as string;
  const persisted = JSON.parse(persistedRaw) as { hideStatusBar: boolean; mangaDirection: string; mangaPageNumbers: boolean };
  assert.equal(persisted.hideStatusBar, true);
  assert.equal(persisted.mangaDirection, 'horizontal');
  assert.equal(persisted.mangaPageNumbers, true);

  const globals = globalThis as Record<string, unknown>;
  let failFlush = true;
  const staged = new Map<string, unknown>([['snapshot', persistedRaw]]);
  globals['__strictPrefsTest'] = {
    storeOverride: () => ({
      get: async (k: string, fallback: unknown) => (staged.has(k) ? staged.get(k) : fallback),
      put: async (k: string, v: unknown) => { staged.set(k, v); },
      flush: async () => {
        if (failFlush) throw new Error('SETTINGS_FLUSH_ERR');
        persistedPreferenceMap(filesDir, 'reader_reading_settings_v1').set('snapshot', staged.get('snapshot'));
      },
    }),
  };
  const failingGw = new ReaderSettingsGateway(owner as never);
  await assert.rejects(() => failingGw.update({ ...next, hideNavigationBar: true }), /SETTINGS_FLUSH_ERR/);
  assert.equal(failingGw.writeFacts().pendingReconciliation, true);

  failFlush = false;
  const retried = await failingGw.retryAccepted();
  assert.equal(retried.hideNavigationBar, true);
  assert.equal(failingGw.writeFacts().pendingReconciliation, false);
});

test('ReaderTtsPreferencesGateway persists snapshot under reader_tts_preferences_v1 and reconciles failed flushes via retryAccepted', async () => {
  resetAllTestState();
  const filesDir = join(tmpdir(), 'reader-tts-gw-prefs');
  const owner = { getUIAbilityContext: () => ({ filesDir }) };
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = owner;

  const gw = new ReaderTtsPreferencesGateway(owner as never);
  const initial = await gw.load();
  assert.equal(initial.version, 1);

  await gw.patch({ backgroundPlayback: true, keepScreenOn: true });
  const persistedRaw = persistedPreferenceMap(filesDir, 'reader_tts_preferences_v1').get('snapshot') as string;
  const persisted = JSON.parse(persistedRaw) as { backgroundPlayback: boolean; keepScreenOn: boolean };
  assert.equal(persisted.backgroundPlayback, true);
  assert.equal(persisted.keepScreenOn, true);

  const globals = globalThis as Record<string, unknown>;
  let failFlush = true;
  const staged = new Map<string, unknown>([['snapshot', persistedRaw]]);
  globals['__strictPrefsTest'] = {
    storeOverride: () => ({
      get: async (k: string, fallback: unknown) => (staged.has(k) ? staged.get(k) : fallback),
      put: async (k: string, v: unknown) => { staged.set(k, v); },
      flush: async () => {
        if (failFlush) throw new Error('TTS_FLUSH_ERR');
        persistedPreferenceMap(filesDir, 'reader_tts_preferences_v1').set('snapshot', staged.get('snapshot'));
      },
    }),
  };
  const failingGw = new ReaderTtsPreferencesGateway(owner as never);
  await assert.rejects(() => failingGw.patch({ followHighlight: false }), /TTS_FLUSH_ERR/);
  assert.equal(failingGw.writeFacts().pendingReconciliation, true);

  failFlush = false;
  const retried = await failingGw.retryAccepted();
  assert.equal(retried.followHighlight, false);
  assert.equal(failingGw.writeFacts().pendingReconciliation, false);
});

test('H4: ReaderAppearancePreferences, ReaderSettingsGateway, and ReaderTtsPreferencesGateway isolate state by filesDir and reset on close', async () => {
  resetAllTestState();
  const dirA = join(tmpdir(), 'h4-prefs-iso-a');
  const dirB = join(tmpdir(), 'h4-prefs-iso-b');
  const ctxA = { filesDir: dirA } as never;
  const ctxB = { filesDir: dirB } as never;
  const ownerA = { getUIAbilityContext: () => ctxA };
  const ownerB = { getUIAbilityContext: () => ctxB };
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = ownerA;

  // 1. ReaderAppearancePreferences: failed save in dirA does not bleed into dirB and clearForContext resets dirA only.
  const globals = globalThis as Record<string, unknown>;
  let failFlushDirA = true;
  globals['__strictPrefsTest'] = {
    storeOverride: (ctx: { filesDir: string }) => ({
      get: async (k: string, fallback: unknown) => persistedPreferenceMap(ctx.filesDir, 'reader_appearance_v1').get(k) ?? fallback,
      put: async () => {},
      flush: async () => {
        if (ctx.filesDir === dirA && failFlushDirA) throw new Error('DIR_A_FLUSH_ERR');
      },
    }),
  };
  const appA = new ReaderAppearancePreferences(ctxA);
  const appB = new ReaderAppearancePreferences(ctxB);
  const customA = { ...createDefaultReaderAppearanceSnapshot(), activeTheme: 'night', nightTheme: 'night' };
  await assert.rejects(() => appA.save(customA), /DIR_A_FLUSH_ERR/);
  assert.equal(appA.hasUnconfirmedSave(), true);
  assert.equal(appB.hasUnconfirmedSave(), false);
  assert.equal((await appB.load()).activeTheme, createDefaultReaderAppearanceSnapshot().activeTheme);

  ReaderAppearancePreferences.clearForContext(ctxA);
  assert.equal(new ReaderAppearancePreferences(ctxA).hasUnconfirmedSave(), false);
  delete globals['__strictPrefsTest'];

  // 2. ReaderSettingsGateway & ReaderTtsPreferencesGateway: isolated per filesDir and reset via flushRuntimeCloseResets.
  const settingsA = new ReaderSettingsGateway(ownerA as never);
  await settingsA.update({ ...createDefaultReaderSettingsSnapshot(), hideStatusBar: true });
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = ownerB;
  const settingsB = new ReaderSettingsGateway(ownerB as never);
  assert.equal(settingsB.current(), undefined);
  assert.equal((await settingsB.load()).hideStatusBar, false);

  const ttsB = new ReaderTtsPreferencesGateway(ownerB as never);
  await ttsB.patch({ keepScreenOn: true });
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = ownerA;
  const ttsA = new ReaderTtsPreferencesGateway(ownerA as never);
  assert.equal(ttsA.writeFacts().accepted, undefined);
  assert.equal((await ttsA.load()).keepScreenOn, false);

  // Close ownerA via flushRuntimeCloseResets -> clears dirA's cached gateway states while keeping dirB intact.
  flushRuntimeCloseResets(ownerA);
  assert.equal(new ReaderSettingsGateway(ownerA as never).current(), undefined);
  assert.equal(new ReaderSettingsGateway(ownerA as never).writeFacts().acceptedRevision, 0);
  assert.equal(new ReaderTtsPreferencesGateway(ownerA as never).writeFacts().accepted, undefined);
  assert.equal(settingsB.current()?.hideStatusBar, false);
  assert.equal(ttsB.writeFacts().accepted?.keepScreenOn, true);
});

test('H4: multi-ability context-matched detach and TTS privacy publish snapshot-iteration preserve surviving ability', async () => {
  resetAllTestState();
  const dir = join(tmpdir(), 'h4-multi-ability');
  const ctxA = { filesDir: dir } as never;
  const ctxB = { filesDir: dir } as never;

  // Listener snapshot iteration: first listener unsubscribes itself and second listener during publish().
  const seen: boolean[] = [];
  let unsubSelf: (() => void) | undefined;
  let unsubSecond: (() => void) | undefined;
  unsubSelf = ReaderTtsPrivacyPreferences.subscribe((hidden: boolean) => {
    seen.push(hidden);
    unsubSelf?.();
    unsubSecond?.();
  });
  unsubSecond = ReaderTtsPrivacyPreferences.subscribe((hidden: boolean) => {
    seen.push(hidden);
  });

  ReaderTtsPrivacyPreferences.attach(ctxA);
  ReaderSmartGesturePreferences.attach(ctxA);
  let aliveA = true;
  let aliveB = true;
  await ReaderControlPlacementPreferences.install(ctxA, () => aliveA);

  // Attach second ability B, then destroy A: B must survive.
  ReaderTtsPrivacyPreferences.attach(ctxB);
  ReaderSmartGesturePreferences.attach(ctxB);
  await ReaderControlPlacementPreferences.install(ctxB, () => aliveB);

  aliveA = false;
  ReaderTtsPrivacyPreferences.detach(ctxA);
  ReaderSmartGesturePreferences.detach(ctxA);
  ReaderControlPlacementPreferences.detach(ctxA);

  await ReaderTtsPrivacyPreferences.setHidden(true, () => true);
  assert.equal(ReaderTtsPrivacyPreferences.isHidden(), true);
  assert.equal(seen.length, 2); // Both listeners from initial snapshot ran despite self/sibling unsubscribe.
  await ReaderSmartGesturePreferences.select({ enabled: true, tapAction: 'menu' }, () => true);
  assert.equal(await ReaderControlPlacementPreferences.select('right', () => true), 'confirmed');

  // Re-attach A, then destroy B (last attached): surviving A must remain active without pinning dead ctxB.
  aliveA = true;
  await ReaderControlPlacementPreferences.install(ctxA, () => aliveA);
  ReaderTtsPrivacyPreferences.attach(ctxA);
  ReaderSmartGesturePreferences.attach(ctxA);
  ReaderTtsPrivacyPreferences.attach(ctxB);
  ReaderSmartGesturePreferences.attach(ctxB);
  await ReaderControlPlacementPreferences.install(ctxB, () => aliveB);

  aliveB = false;
  ReaderTtsPrivacyPreferences.detach(ctxB);
  ReaderSmartGesturePreferences.detach(ctxB);
  ReaderControlPlacementPreferences.detach(ctxB);

  await ReaderTtsPrivacyPreferences.setHidden(false, () => true);
  assert.equal(ReaderTtsPrivacyPreferences.isHidden(), false);
  await ReaderSmartGesturePreferences.select({ enabled: false, tapAction: 'next' }, () => true);
  assert.equal(await ReaderControlPlacementPreferences.select('left', () => true), 'confirmed');

  // Destroy final surviving A -> everything detaches cleanly.
  aliveA = false;
  ReaderTtsPrivacyPreferences.detach(ctxA);
  ReaderSmartGesturePreferences.detach(ctxA);
  ReaderControlPlacementPreferences.detach(ctxA);
  assert.equal(await ReaderControlPlacementPreferences.select('right', () => true), 'ignored');
});

test('H4: BookshelfViewModePreferences, WebDavConfiguration, BookshelfViewModeHost, and ReaderThemeHost detach/context-generation lifecycle', async () => {
  resetAllTestState();
  const h4Hooks = registerStrictHarmonyHooks({
    loadEts: true,
    stripEtsDecorators: true,
    specifiers: {
      ...READING_COMMON_SPECIFIERS,
      '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
      '@ohos.app.ability.common': 'export default {};',
      '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
      '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
      '@ohos.util': STRICT_OHOS_UTIL_STUB,
      '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
      '@ohos.security.asset': 'export default { async query() { return []; }, async add() {}, async update() {}, async remove() {} };',
    },
    suffixes: {
      '/ReaderRuntimeOwner': `
        export class ReaderRuntimeOwner {
          static current() { return globalThis.__h4FakeOwner; }
          static isCurrent(owner) { return owner !== undefined && owner === globalThis.__h4FakeOwner; }
        }
      `,
      '/ReaderWindowCoordinator': 'export class ReaderWindowChromeStyle { constructor() {} } export class ReaderWindowCoordinator { static updateAppChromeStyle() {} }',
      '/ReaderAppearanceStore': 'export class ReaderAppearanceCommit {} export class ReaderAppearanceSaveUnconfirmedError extends Error {} export class ReaderAppearanceStore {}',
      '/LocalBookImportGateway': 'export class LocalBookImportGateway {}',
      '/SourceGateway': 'export class SourceGateway {}',
      '/BundledBookSourceSupply': 'export async function sha256Hex() { return "0".repeat(64); }',
    },
  });
  try {
    const { BookshelfViewModePreferences } =
      await import('../../entry/src/main/ets/app/BookshelfViewModePreferences.ts?h4=1');
    const { WebDavConfiguration } =
      await import('../../entry/src/main/ets/features/sync/application/WebDavConfiguration.ts?h4=1');
    const { BookshelfViewModeHost } =
      await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts?h4=1');
    const { ReaderThemeHost } =
      await import('../../entry/src/main/ets/app/ReaderThemeHost.ts?h4=1');

    const dir = join(tmpdir(), 'h4-viewmode-webdav');
    const ctx1 = { filesDir: dir } as never;
    const ctx2 = { filesDir: dir } as never;

    // 1. WebDavConfiguration.detachContext only detaches matching context.
    const webdav = new WebDavConfiguration();
    webdav.attachContext(ctx1);
    webdav.detachContext(ctx2); // mismatch -> no-op
    assert.equal(await webdav.loadRestoreJournal(), undefined);
    webdav.detachContext(ctx1); // match -> clears context
    await assert.rejects(() => webdav.loadRestoreJournal(), /本机配置尚未就绪/);

    // 2. BookshelfViewModePreferences.detachContext & BookshelfViewModeHost contextGeneration invalidation.
    const viewPrefs = new BookshelfViewModePreferences(async () => null);
    viewPrefs.attachContext(ctx1);
    viewPrefs.detachContext(ctx2); // mismatch -> keeps ctx1
    assert.equal(await viewPrefs.load(), 'list');
    viewPrefs.detachContext(ctx1); // match -> clears ctx1
    await assert.rejects(() => viewPrefs.load(), /本机配置尚未就绪/);

    // Simulate unknown save receipt in contextGeneration N, then attach ctx2 (N+1) -> stale 'unknown' must be discarded.
    let failFlush = true;
    let contextGen = 1;
    let storedMode: 'cover' | 'list' = 'list';
    const fakePort = {
      current: () => storedMode,
      contextGeneration: () => contextGen,
      load: async () => storedMode,
      save: async (mode: 'cover' | 'list', options?: { observation?: { dispatched: () => void; confirmed: () => void } }) => {
        options?.observation?.dispatched();
        if (failFlush) throw new Error('VIEWMODE_FLUSH_ERR');
        storedMode = mode;
        options?.observation?.confirmed();
      },
    };
    const fakeOwner = {};
    (globalThis as Record<string, unknown>)['__h4FakeOwner'] = fakeOwner;
    const host = new BookshelfViewModeHost(fakePort as never, async () => {});

    const failedSnap = await host.save('cover', () => true);
    assert.equal(failedSnap?.receipt?.receipt.confirmation, 'unknown');

    // Without context change, another save returns the existing unknown receipt.
    const blockedSnap = await host.save('cover', () => true);
    assert.equal(blockedSnap?.receipt?.receipt.confirmation, 'unknown');

    // Context generation advances -> stale unknown snapshot/receipt is discarded and save succeeds!
    contextGen = 2;
    failFlush = false;
    const recoveredSnap = await host.save('cover', () => true);
    assert.equal(recoveredSnap?.canonical, 'cover');
    assert.equal(recoveredSnap?.receipt?.receipt.confirmation, 'confirmed');

    // 3. ReaderThemeHost tracks appliedColorMode on ReaderThemeHostState and resets on detach().
    assert.equal(ReaderThemeHost.appliedColorMode(), 'system');
    ReaderThemeHost.setAppliedColorMode('night');
    assert.equal(ReaderThemeHost.appliedColorMode(), 'night');
    ReaderThemeHost.detach();
    assert.equal(ReaderThemeHost.appliedColorMode(), 'system');
  } finally {
    delete (globalThis as Record<string, unknown>)['__h4FakeOwner'];
    h4Hooks.deregister();
  }
});
