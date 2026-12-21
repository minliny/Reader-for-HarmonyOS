import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKTS_UTIL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  persistedPreferenceMap,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';

Object.assign(globalThis, {
  AppStorage: {
    get: () => undefined,
    setOrCreate: () => {},
  },
});

const resetCounts = new Map<string, number>();
let appearanceResetCount = 0;

class FakeAppearanceStore {
  private snapshot = {
    appThemeMode: 'system',
    activeTheme: 'paper',
    dayTheme: 'paper',
    nightTheme: 'ink',
    font: 'system',
  };
  current() { return this.snapshot; }
  async load() { return this.snapshot; }
  async flush() {}
  subscribe() { return () => {}; }
  async change(mutator: (cur: typeof this.snapshot) => typeof this.snapshot) {
    appearanceResetCount += 1;
    this.snapshot = mutator(this.snapshot);
    return { saved: Promise.resolve() };
  }
}

class FakeRuntimeOwner {
  static currentOwner: FakeRuntimeOwner | undefined;
  readonly filesDir: string;
  readonly appearanceStore = new FakeAppearanceStore();
  constructor(filesDir: string) {
    this.filesDir = filesDir;
    FakeRuntimeOwner.currentOwner = this;
  }
  static current() { return FakeRuntimeOwner.currentOwner!; }
  static isCurrent(owner: FakeRuntimeOwner) { return FakeRuntimeOwner.currentOwner === owner; }
  getUIAbilityContext() { return { filesDir: this.filesDir }; }
  getAppearanceStore() { return this.appearanceStore; }
  async waitForPredecessorClose() {}
}
Object.assign(globalThis, { __readerFakeOwnerClass: FakeRuntimeOwner, __readerResetCounts: resetCounts });

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export const ReaderRuntimeOwner = globalThis.__readerFakeOwnerClass;',
    '/ReaderWindowCoordinator': 'export class ReaderWindowChromeStyle { constructor(..._args) {} } export class ReaderWindowCoordinator { static updateAppChromeStyle() {} }',
    '/ReaderAppearanceStore': 'export class ReaderAppearanceCommit {} export class ReaderAppearanceSaveUnconfirmedError extends Error {} export class ReaderAppearanceStore {}',
    '/ReaderSettingsGateway': `export class ReaderSettingsGateway {
      async update() {
        const latch = globalThis.__readerSettingsLatch;
        if (typeof latch === 'function') await latch();
        const c = globalThis.__readerResetCounts;
        c.set('readerSettings', (c.get('readerSettings') ?? 0) + 1);
      }
    }`,
    '/ReaderTtsPreferencesGateway': `export class ReaderTtsPreferencesGateway {
      async update() {
        const fail = globalThis.__readerTtsFailUpdate;
        if (typeof fail === 'function') await fail();
        const c = globalThis.__readerResetCounts;
        c.set('ttsPreferences', (c.get('ttsPreferences') ?? 0) + 1);
      }
      dispose() {
        const c = globalThis.__readerResetCounts;
        c.set('ttsPreferencesDispose', (c.get('ttsPreferencesDispose') ?? 0) + 1);
      }
    }`,
    '/BookshelfFlowGateway': `export class BookshelfViewModeHost {
      static instance = new BookshelfViewModeHost();
      async resetDefaults() {
        const c = globalThis.__readerResetCounts;
        c.set('bookshelfViewMode', (c.get('bookshelfViewMode') ?? 0) + 1);
      }
    }`,
    '/ReadingLegacyOperationDrain': `export class ReadingOperationPendingError extends Error {}
    export class CacheClearOperationIntentStore {
      constructor(owner) { this.owner = owner; }
      pending() { return this.owner.legacyPending?.(); }
      reconcile(...args) { return this.owner.legacyReconcile?.(...args); }
    }`,
    '/BookCoverFailureCache': 'export class BookCoverFailureCache { static clear() {} }',
    '/DownloadCore': 'export function formatDownloadStorageBytes(b) { return String(b ?? 0) + " B"; }',
  },
});

const { ReaderThemeHost, createSingleFlightRecoveryGate, installReaderStartupThemeRecoveryBarrier } =
  await import('../../entry/src/main/ets/app/ReaderThemeHost.ts');
const { ReaderNavigationAppearancePreferences } =
  await import('../../entry/src/main/ets/app/ReaderNavigationAppearancePreferences.ts');
const { ReaderControlPlacementPreferences } =
  await import('../../entry/src/main/ets/app/ReaderControlPlacementPreferences.ts');
const { ReaderSmartGesturePreferences } =
  await import('../../entry/src/main/ets/app/ReaderSmartGesturePreferences.ts');
const { ReaderTtsPrivacyPreferences } =
  await import('../../entry/src/main/ets/app/ReaderTtsPrivacyPreferences.ts');
const {
  SettingsGateway, SettingsCacheCleanup, SettingsRestoreDefaultsCursor, RESTORE_DEFAULTS_STEPS,
  createDefaultSettingsSnapshot,
} = await import('../../entry/src/main/ets/features/settings/application/SettingsGateway.ts');
const { recoverInterruptedRestoreDefaults, buildRestoreDefaultsSteps } =
  await import('../../entry/src/main/ets/features/settings/presentation/SettingsRestoreDefaultsCoordinator.ts');
hooks.deregister();

async function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  const timeoutMs = 5000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function preferences() {
  const saved = new Map<string, boolean>();
  const working = new Map<string, boolean>();
  let fail = false;
  let beforeFlush: (() => Promise<void>) | undefined;
  let seenFile = '';
  const platform = {
    store(name: string) {
      seenFile = name;
      return {
        get: async (key: string, fallback: boolean) => working.get(key) ?? fallback,
        put: async (key: string, value: boolean) => { working.set(key, value); },
        async flush() {
          await beforeFlush?.();
          if (fail) throw new Error('flush interrupted');
          for (const [key, value] of working) saved.set(key, value);
        },
      };
    },
  };
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: (_ctx: unknown, name: string) => platform.store(name),
    },
  });
  const gateway = new SettingsGateway({ filesDir: path.join(os.tmpdir(), 'settings-contract') } as never);
  return { gateway, saved, name: () => seenFile, interrupt: (value: boolean) => { fail = value; },
    delayFlush: (before: () => Promise<void>) => { beforeFlush = before; } };
}

test('the settings reset flushes all defaults to the existing preferences file', async () => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const host = preferences();
  await host.gateway.set('autoCheckUpdate', false, () => true, new ReaderWriteEvidence());
  await host.gateway.set('reduceMotion', true, () => true, new ReaderWriteEvidence());
  await host.gateway.set('wideNavigationRail', true, () => true, new ReaderWriteEvidence());
  assert.equal(host.saved.get('autoCheckUpdate'), false);
  assert.equal(host.saved.get('reduceMotion'), true);
  assert.deepEqual(await host.gateway.reset(() => true), createDefaultSettingsSnapshot());
  assert.deepEqual(Object.fromEntries(host.saved), createDefaultSettingsSnapshot());
  assert.equal(host.name(), 'reader_settings_v1');
  assert.equal(host.gateway.pending(), false);
  delete (globalThis as Record<string, unknown>).__strictPrefsTest;
});

test('a failed preferences flush stays uncertain until the accepted choice is saved', async () => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const host = preferences();
  await host.gateway.reset(() => true);
  const saved: boolean[] = [];
  const unsubscribe = host.gateway.subscribe((snapshot) => saved.push(snapshot.reduceMotion));
  const evidence = new ReaderWriteEvidence();
  host.interrupt(true);
  try {
    await assert.rejects(host.gateway.set('reduceMotion', true, () => true, evidence), /flush interrupted/);
    assert.equal(evidence.confirmation(), 'unknown');
    assert.equal((await host.gateway.load()).reduceMotion, true);
    assert.equal(host.saved.get('reduceMotion'), false);
    assert.deepEqual(saved, []);
    host.interrupt(false);
    await host.gateway.retry(() => true, new ReaderWriteEvidence());
    assert.deepEqual(saved, [true]);
    assert.equal(host.gateway.pending(), false);
  } finally {
    unsubscribe();
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
  }
});

test('SettingsGateway removes crashLog and isolates state per instance', async () => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const defaults = createDefaultSettingsSnapshot();
  assert.equal('crashLog' in defaults, false);
  const first = preferences();
  const second = new SettingsGateway({ filesDir: path.join(os.tmpdir(), 'settings-isolated-2') } as never);
  await first.gateway.set('developerMode', true, () => true, new ReaderWriteEvidence());
  assert.equal(first.gateway.current()?.developerMode, true);
  assert.equal(second.current(), undefined);
  delete (globalThis as Record<string, unknown>).__strictPrefsTest;
});

test('SettingsCacheCleanup recovers undispatched and pending v2 journals without looping or stale receipts', async () => {
  let journal: { version: 2; scope: 'text'; phase: string; operationId?: string; hasMore?: boolean; result?: unknown } | undefined =
    { version: 2, scope: 'text', phase: 'confirmed', result: { removedContentBytes: 99, deletedBytes: 0, deletedFiles: 0 } };
  let failClear = true;
  let continueCalls = 0;
  let passivePendingHasMore = false;
  const owner = {
    downloads: {
      readSettingsTextCleanup: async () => journal,
      clearTextRebuildableCache: async (evidence: ReaderWriteEvidence) => {
        if (failClear) throw new Error('network unavailable before dispatch');
        evidence.dispatched();
        evidence.confirmed();
        return { removedContentBytes: 42, deletedBytes: 8, deletedFiles: 1 };
      },
      reconcileSettingsTextCleanup: async (_current: () => boolean, continuePending?: boolean) => {
        if (continuePending) {
          continueCalls += 1;
          journal = { version: 2, scope: 'text', phase: 'confirmed', result: { removedContentBytes: 12, deletedBytes: 2, deletedFiles: 1 } };
          return journal.result;
        }
        if (passivePendingHasMore) {
          passivePendingHasMore = false;
          journal = { version: 2, scope: 'text', phase: 'host_completed', hasMore: true };
          return { removedContentBytes: 10, deletedBytes: 2, deletedFiles: 1, cleanupError: 'TEXT_CACHE_CLEANUP_PARTIAL' };
        }
        return undefined;
      },
    },
  };
  const cleanup = SettingsCacheCleanup.use(owner as never);
  const failed = await cleanup.run(true, () => true, () => {});
  assert.equal(failed.confirmation, 'undispatched');
  assert.equal(failed.canContinueOriginal, true);
  const settledIdle = await cleanup.run(false, () => true, () => {}, false);
  assert.equal(settledIdle.operation.fact, 'idle');
  assert.equal(settledIdle.operation.canRetry, false);

  await cleanup.run(true, () => true, () => {});
  failClear = false;
  const retried = await cleanup.run(false, () => true, () => {}, true);
  assert.equal(retried.confirmation, 'confirmed');
  assert.equal(retried.operation.value?.removedContentBytes, 42);

  journal = { version: 2, scope: 'text', phase: 'pending' };
  const pendingCheck = await cleanup.run(false, () => true, () => {}, false);
  assert.equal(pendingCheck.confirmation, 'unknown');
  assert.equal(pendingCheck.canContinueOriginal, true);
  const continued = await cleanup.run(false, () => true, () => {}, true);
  assert.equal(continueCalls, 1);
  assert.equal(continued.confirmation, 'confirmed');
  assert.equal(continued.operation.value?.removedContentBytes, 12);

  // R15: passive check (continuing=false) on a pending journal whose Core receipt interrupted with hasMore=true must keep canContinueOriginal=true so batch 2 can continue.
  journal = { version: 2, scope: 'text', phase: 'pending', operationId: 'op-r15-gw/1' };
  passivePendingHasMore = true;
  const partialCheck = await cleanup.run(false, () => true, () => {}, false);
  assert.equal(partialCheck.confirmation, 'confirmed');
  assert.equal(partialCheck.canContinueOriginal, true);
  const continuedR15 = await cleanup.run(false, () => true, () => {}, true);
  assert.equal(continueCalls, 2);
  assert.equal(continuedR15.confirmation, 'confirmed');
  assert.equal(continuedR15.canContinueOriginal, false);

  let legacyPending = {
    version: 1, method: 'cache.clear', params: { scope: 'cache' }, context: { sourceId: 'cache', bookId: 'global-text' },
  };
  const legacyOwner = {
    legacyPending: async () => legacyPending,
    legacyReconcile: async () => undefined,
    downloads: owner.downloads,
  };
  journal = undefined;
  const legacyCleanup = SettingsCacheCleanup.use(legacyOwner as never);
  const cleared = await legacyCleanup.run(true, () => true, () => {});
  assert.equal(cleared.confirmation, 'confirmed');
  assert.equal(cleared.operation.value?.removedContentBytes, 42);
  legacyPending = { ...legacyPending, context: { sourceId: 'other', bookId: 'other-book' } };
  let legacyQueries = 0;
  legacyOwner.legacyReconcile = async () => { legacyQueries += 1; return undefined; };
  await legacyCleanup.run(false, () => true, () => {});
  assert.equal(legacyQueries, 0);

});

test('R18: SettingsRestoreDefaultsCursor persists per-step progress, requires beforeClear, and ignores removed legacy marker', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-r18-restore-'));
  try {
    const calls = new Map<string, number>();
    const failOnce = new Set<string>(['readerSettings']);
    const persistentFail = new Set<string>(['ttsPreferences']);
    const cursorPath = path.join(dir, 'reader-restore-defaults-v1.json');

    const makeSteps = () => ({
      general: async () => { calls.set('general', (calls.get('general') ?? 0) + 1); },
      readerSettings: async () => {
        calls.set('readerSettings', (calls.get('readerSettings') ?? 0) + 1);
        if (failOnce.delete('readerSettings')) throw new Error('interrupted after general at readerSettings');
      },
      ttsPreferences: async () => {
        calls.set('ttsPreferences', (calls.get('ttsPreferences') ?? 0) + 1);
        if (persistentFail.has('ttsPreferences')) throw new Error('persistent failure at ttsPreferences');
      },
      bookshelfViewMode: async () => { calls.set('bookshelfViewMode', (calls.get('bookshelfViewMode') ?? 0) + 1); },
      themeAppearance: async () => { calls.set('themeAppearance', (calls.get('themeAppearance') ?? 0) + 1); },
      navigationAppearance: async () => { calls.set('navigationAppearance', (calls.get('navigationAppearance') ?? 0) + 1); },
      controlPlacement: async () => { calls.set('controlPlacement', (calls.get('controlPlacement') ?? 0) + 1); },
      smartGesture: async () => { calls.set('smartGesture', (calls.get('smartGesture') ?? 0) + 1); },
      ttsPrivacy: async () => { calls.set('ttsPrivacy', (calls.get('ttsPrivacy') ?? 0) + 1); },
    });

    const firstRun = await new SettingsRestoreDefaultsCursor({ filesDir: dir }).runSteps(makeSteps(), () => true);
    assert.equal(firstRun.failedStep, 'readerSettings');
    assert.deepEqual(firstRun.completed, ['general']);
    const saved1 = JSON.parse(await readFile(cursorPath, 'utf8')) as { completedSteps: string[] };
    assert.deepEqual(saved1.completedSteps, ['general']);

    const secondRun = await new SettingsRestoreDefaultsCursor({ filesDir: dir }).runSteps(makeSteps(), () => true);
    assert.equal(secondRun.failedStep, 'ttsPreferences');
    assert.match(secondRun.error?.message ?? '', /persistent failure at ttsPreferences/);
    assert.deepEqual(secondRun.completed, ['general', 'readerSettings']);
    assert.equal(calls.get('general'), 1);

    persistentFail.clear();
    let failBeforeClear = true;
    const failedBeforeClear = await new SettingsRestoreDefaultsCursor({ filesDir: dir }).runSteps(makeSteps(), () => true, () => {
      if (failBeforeClear) throw new Error('AppStorage reset interrupted');
    });
    assert.match(failedBeforeClear.error?.message ?? '', /AppStorage reset interrupted/);
    assert.ok(await new SettingsRestoreDefaultsCursor({ filesDir: dir }).read() !== undefined);

    failBeforeClear = false;
    let beforeClearRan = false;
    const finalRun = await new SettingsRestoreDefaultsCursor({ filesDir: dir }).runSteps(makeSteps(), () => true, () => {
      beforeClearRan = true;
    });
    assert.equal(finalRun.failedStep, undefined);
    assert.equal(finalRun.error, undefined);
    assert.equal(beforeClearRan, true);
    assert.deepEqual(finalRun.completed, [...RESTORE_DEFAULTS_STEPS]);
    assert.equal(await new SettingsRestoreDefaultsCursor({ filesDir: dir }).read(), undefined);

    // Removed legacy Preferences fallback must never trigger recovery.
    const legacyDir = await mkdtemp(path.join(os.tmpdir(), 'reader-r18-no-legacy-'));
    try {
      Object.assign(globalThis, {
        __strictPrefsTest: {
          storeOverride: (_ctx: unknown, name: string) =>
            name === 'reader_configuration_reset_v1'
              ? {
                get: async () => 'interface-and-reading-settings-v1',
                put: async () => {},
                flush: async () => {},
              }
              : undefined,
        },
      });
      assert.equal(await new SettingsRestoreDefaultsCursor({ filesDir: legacyDir }).read(), undefined);
    } finally {
      delete (globalThis as Record<string, unknown>).__strictPrefsTest;
      await rm(legacyDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R18: real ReaderThemeHost recovery barrier executes recoverInterruptedRestoreDefaults without deadlocking and gates the 4 preference stores', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-r18-barrier-'));
  const owner = new FakeRuntimeOwner(dir);
  const context = { filesDir: dir } as never;
  resetCounts.clear();
  appearanceResetCount = 0;
  try {
    await ReaderThemeHost.install(owner as never, 'day');
    ReaderNavigationAppearancePreferences.attach(context);
    await ReaderControlPlacementPreferences.install(context, () => true);
    ReaderSmartGesturePreferences.attach(context);
    ReaderTtsPrivacyPreferences.attach(context);

    // Seed an interrupted cursor after 'general' already finished.
    const cursor = new SettingsRestoreDefaultsCursor({ filesDir: dir });
    await cursor.markCompleted(await cursor.begin(), 'general');

    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
    let barrierCallCount = 0;
    let waitingWrites = 0;
    let barrierCurrent = true;
    const allWritesAtBarrier = Promise.withResolvers<void>();
    installReaderStartupThemeRecoveryBarrier({
      awaitReady: () => {
        waitingWrites += 1;
        if (waitingWrites === 4) allWritesAtBarrier.resolve();
        return gate;
      },
      isCurrent: () => barrierCurrent,
      recoverSync: async () => false,
      recoverRestoreDefaults: () => {
        barrierCallCount += 1;
        return recoverInterruptedRestoreDefaults(owner as never, () => true);
      },
    });

    // Trigger concurrent user writes on all 4 newly-gated stores while the recovery barrier is still held.
    let navSaved = false;
    let controlSaved = false;
    let gestureSaved = false;
    let privacySaved = false;
    const userNav = ReaderNavigationAppearancePreferences.save({ override: 'systemNative' }).then(() => { navSaved = true; });
    const userControl = ReaderControlPlacementPreferences.select('left', () => true).then(() => { controlSaved = true; });
    const userGesture = ReaderSmartGesturePreferences.select({ enabled: true, tapAction: 'next' }, () => true).then(() => { gestureSaved = true; });
    const userPrivacy = ReaderTtsPrivacyPreferences.setHidden(true, () => true).then(() => { privacySaved = true; });

    await withTimeout(allWritesAtBarrier.promise, 'all user writes entering the startup barrier');
    assert.equal(navSaved, false, 'navigation appearance user write must wait on recovery barrier');
    assert.equal(controlSaved, false, 'control placement user write must wait on recovery barrier');
    assert.equal(gestureSaved, false, 'smart gesture user write must wait on recovery barrier');
    assert.equal(privacySaved, false, 'tts privacy user write must wait on recovery barrier');

    // Release startup readiness -> barrier runs recoverInterruptedRestoreDefaults (including resetDefaults on all 4 stores) without deadlocking!
    releaseGate();
    await withTimeout(Promise.all([userNav, userControl, userGesture, userPrivacy]), 'all 4 user preference writes + recovery barrier');

    assert.equal(barrierCallCount, 4, 'real ReaderThemeHost recovery barrier invoked cleanly for concurrent prepareUserChange callers');
    assert.equal(await cursor.read(), undefined, 'interrupted cursor must be cleared after barrier recovery completes');
    assert.equal(resetCounts.get('readerSettings'), 1);
    assert.equal(resetCounts.get('ttsPreferences'), 1);
    assert.equal(resetCounts.get('bookshelfViewMode'), 1);
    assert.ok(appearanceResetCount >= 1);
    // Notice user privacy write ran AFTER recovery reset (hidden = false) and set hidden = true!
    assert.equal(persistedPreferenceMap(dir, 'reader_tts_privacy_v1').get('hideLockScreenBookTitle'), true);
    barrierCurrent = false;
    await assert.rejects(() => ReaderThemeHost.prepareUserChange(), /CONFIGURATION_OWNER_CHANGED/);
    assert.equal(barrierCallCount, 4, 'a retired barrier owner alone cannot rerun restore-defaults recovery');
  } finally {
    ReaderNavigationAppearancePreferences.detach(context);
    ReaderControlPlacementPreferences.detach(context);
    ReaderSmartGesturePreferences.detach();
    ReaderTtsPrivacyPreferences.detach();
    ReaderThemeHost.detach();
    await rm(dir, { recursive: true, force: true });
  }
});

test('R18: startup recovery barrier rejects a stale owner after awaitReady before any recovery hook runs', async () => {
  ReaderThemeHost.detach();
  const counts = { awaitReady: 0, sync: 0, restore: 0 };
  try {
    installReaderStartupThemeRecoveryBarrier({
      awaitReady: async () => { counts.awaitReady += 1; },
      isCurrent: () => false,
      recoverSync: async () => { counts.sync += 1; return false; },
      recoverRestoreDefaults: async () => { counts.restore += 1; return false; },
    });
    await assert.rejects(() => ReaderThemeHost.prepareUserChange(), /CONFIGURATION_OWNER_CHANGED/);
    assert.deepEqual(counts, { awaitReady: 1, sync: 0, restore: 0 });
    await assert.rejects(() => ReaderThemeHost.prepareUserChange(), /CONFIGURATION_OWNER_CHANGED/);
    assert.deepEqual(counts, { awaitReady: 2, sync: 0, restore: 0 });
  } finally {
    ReaderThemeHost.detach();
  }
});

test('R18: startup recovery barrier rejects a stale owner after recoverSync before restore-defaults recovery runs', async () => {
  ReaderThemeHost.detach();
  const counts = { awaitReady: 0, sync: 0, restore: 0 };
  let current = true;
  try {
    installReaderStartupThemeRecoveryBarrier({
      awaitReady: async () => { counts.awaitReady += 1; },
      isCurrent: () => current,
      recoverSync: async () => { counts.sync += 1; current = false; return false; },
      recoverRestoreDefaults: async () => { counts.restore += 1; return false; },
    });
    await assert.rejects(() => ReaderThemeHost.prepareUserChange(), /CONFIGURATION_OWNER_CHANGED/);
    assert.deepEqual(counts, { awaitReady: 1, sync: 1, restore: 0 });
  } finally {
    ReaderThemeHost.detach();
  }
});

test('R18: startup recovery single-flight coalesces recovery probes without swallowing subsequent explicit resets', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-r18-singleflight-'));
  const owner = new FakeRuntimeOwner(dir);
  const context = { filesDir: dir } as never;
  resetCounts.clear();
  try {
    await ReaderThemeHost.install(owner as never, 'day');
    ReaderNavigationAppearancePreferences.attach(context);
    await ReaderControlPlacementPreferences.install(context, () => true);
    ReaderSmartGesturePreferences.attach(context);
    ReaderTtsPrivacyPreferences.attach(context);

    // Seed an interrupted cursor so recovery runs real steps, held at readerSettings via dependency latch.
    const cursor = new SettingsRestoreDefaultsCursor({ filesDir: dir });
    await cursor.markCompleted(await cursor.begin(), 'general');
    let notifyEntered!: () => void;
    const entered = new Promise<void>(resolve => { notifyEntered = resolve; });
    let releaseFirst!: () => void;
    const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
    let holdFirst = true;
    Object.assign(globalThis, {
      __readerSettingsLatch: async () => {
        if (!holdFirst) return;
        holdFirst = false;
        notifyEntered();
        await gate;
      },
    });

    const p1 = recoverInterruptedRestoreDefaults(owner as never, () => true);
    await entered;
    const secondProbeEntered = Promise.withResolvers<void>();
    const p2 = recoverInterruptedRestoreDefaults(owner as never, () => {
      secondProbeEntered.resolve();
      return true;
    });
    await withTimeout(secondProbeEntered.promise, 'second recovery probe entering while reset is held');
    assert.equal(resetCounts.get('readerSettings') ?? 0, 0, 'concurrent callers must wait on the single held execution');
    releaseFirst();
    const [r1, r2] = await withTimeout(Promise.all([p1, p2]), 'startup recovery coalescing');
    assert.equal(r1, true);
    assert.equal(r2, true);
    assert.equal(resetCounts.get('readerSettings'), 1);
    assert.equal(await cursor.read(), undefined);

    // Subsequent explicit reset after recovery settles still runs independently.
    const explicitSteps = {
      ...buildRestoreDefaultsSteps(owner as never, {} as never, () => true),
      general: async () => { resetCounts.set('general', (resetCounts.get('general') ?? 0) + 1); },
    };
    const explicitOutcome = await withTimeout(
      new SettingsRestoreDefaultsCursor({ filesDir: dir }).runSteps(explicitSteps, () => true),
      'explicit reset after recovery',
    );
    assert.equal(explicitOutcome.error, undefined);
    assert.equal(resetCounts.get('readerSettings'), 2);
  } finally {
    delete (globalThis as Record<string, unknown>).__readerSettingsLatch;
    ReaderNavigationAppearancePreferences.detach(context);
    ReaderControlPlacementPreferences.detach(context);
    ReaderSmartGesturePreferences.detach();
    ReaderTtsPrivacyPreferences.detach();
    ReaderThemeHost.detach();
    await rm(dir, { recursive: true, force: true });
  }
});

test('H-4167-5 & H-4171-6: unified barrier supports optional hooks and shared SettingsGateway state never resurrects pre-reset flags', async () => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-h4171-6-'));
  const files: string[] = [];
  const storeData = new Map<string, unknown>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(key: string, fallback: unknown) { return storeData.has(key) ? storeData.get(key) : fallback; },
        async put(key: string, value: unknown) { storeData.set(key, value); },
        async flush() {},
      }),
    },
  });
  try {
    let barrierReadyResolves = 0;
    let barrierCurrent = true;
    installReaderStartupThemeRecoveryBarrier({
      awaitReady: async () => { barrierReadyResolves += 1; },
      isCurrent: () => barrierCurrent,
    });
    const ctx = { filesDir: dir } as never;
    const presentationGateway = new SettingsGateway(ctx);
    await presentationGateway.set('reduceMotion', true, () => true, new ReaderWriteEvidence());
    await presentationGateway.set('developerMode', true, () => true, new ReaderWriteEvidence());
    assert.equal(barrierReadyResolves, 2);

    // Simulate recoverInterruptedRestoreDefaults creating a second SettingsGateway on the same filesDir and resetting.
    const recoveryGateway = new SettingsGateway(ctx);
    await recoveryGateway.reset(() => true);
    assert.equal(presentationGateway.current()?.reduceMotion, false);
    assert.equal(presentationGateway.current()?.developerMode, false);

    // Toggling one setting through presentationGateway must keep developerMode reset to false (never resurrecting true).
    const updated = await presentationGateway.set('reduceMotion', true, () => true, new ReaderWriteEvidence());
    assert.equal(updated.reduceMotion, true);
    assert.equal(updated.developerMode, false);
    assert.equal(storeData.get('developerMode'), false);
    void files;
  } finally {
    ReaderThemeHost.detach();
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(dir, { recursive: true, force: true });
  }
});

test('R07: createSingleFlightRecoveryGate allows clean single-flight retries after transient failure and settles permanently once succeeded', async () => {
  ReaderThemeHost.detach();
  let attempts = 0;
  let failAttempt = true;
  let releaseSecond!: () => void;
  const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve; });
  const secondAttemptEntered = Promise.withResolvers<void>();
  const gate = createSingleFlightRecoveryGate(async () => {
    attempts += 1;
    if (attempts === 1 && failAttempt) {
      throw new Error('TRANSIENT_STARTUP_RECOVERY_ERROR');
    }
    if (attempts === 2) {
      secondAttemptEntered.resolve();
      await secondGate;
    }
  });
  let barrierCurrent = true;
  installReaderStartupThemeRecoveryBarrier({
    awaitReady: gate,
    isCurrent: () => barrierCurrent,
  });
  try {
    await assert.rejects(() => ReaderThemeHost.prepareUserChange(), /TRANSIENT_STARTUP_RECOVERY_ERROR/);
    assert.equal(attempts, 1);

    failAttempt = false;
    const p1 = ReaderThemeHost.prepareUserChange();
    const p2 = ReaderThemeHost.prepareUserChange();
    await withTimeout(secondAttemptEntered.promise, 'second single-flight attempt entering');
    assert.equal(attempts, 2, 'concurrent retries must coalesce onto a single recovery attempt');
    releaseSecond();
    await Promise.all([p1, p2]);

    await ReaderThemeHost.prepareUserChange();
    assert.equal(attempts, 2, 'subsequent barrier checks must not re-run completed startup recovery');
    barrierCurrent = false;
    await assert.rejects(() => ReaderThemeHost.prepareUserChange(), /CONFIGURATION_OWNER_CHANGED/);
    assert.equal(attempts, 2, 'a retired owner cannot re-enter completed startup recovery');
  } finally {
    ReaderThemeHost.detach();
  }
});

test('M31: SettingsRestoreDefaultsCursor.runSteps preserves prior progress when fresh=false and restarts from scratch when fresh=true', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-m31-cursor-'));
  try {
    const cursor = new SettingsRestoreDefaultsCursor({ filesDir: dir });
    const executed: string[] = [];
    const buildSteps = (failOn?: string) => {
      const steps: Record<string, () => Promise<void>> = {};
      for (const step of RESTORE_DEFAULTS_STEPS) {
        steps[step] = async () => {
          executed.push(step);
          if (step === failOn) throw new Error(`INJECTED_FAIL_${step}`);
        };
      }
      return steps as never;
    };

    const failStep = RESTORE_DEFAULTS_STEPS[2];
    const interrupted = await cursor.runSteps(buildSteps(failStep), () => true, undefined, false);
    assert.equal(interrupted.failedStep, failStep);
    const completedBeforeResume = executed.slice();

    // Resuming (fresh=false) must NOT re-run previously completed steps.
    executed.length = 0;
    const resumed = await cursor.runSteps(buildSteps(), () => true, undefined, false);
    assert.equal(resumed.error, undefined);
    assert.deepEqual(executed, RESTORE_DEFAULTS_STEPS.slice(completedBeforeResume.length - 1));

    // Seed another partial cursor, then invoke explicit fresh=true runSteps -> re-runs EVERY step from step 0.
    const partial = await cursor.runSteps(buildSteps(failStep), () => true, undefined, false);
    assert.equal(partial.failedStep, failStep);
    executed.length = 0;
    const explicitFresh = await cursor.runSteps(buildSteps(), () => true, undefined, true);
    assert.equal(explicitFresh.error, undefined);
    assert.deepEqual(executed, [...RESTORE_DEFAULTS_STEPS]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('foreground settings reads return the accepted snapshot while its durable flush is blocked', async () => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const host = preferences();
  await host.gateway.reset(() => true);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  host.delayFlush(async () => { entered.resolve(); await release.promise; });
  const update = host.gateway.set('reduceMotion', true, () => true, new ReaderWriteEvidence());
  try {
    await entered.promise;
    const loaded = host.gateway.load().then(snapshot => snapshot.reduceMotion);
    assert.equal(await Promise.race([loaded, new Promise(resolve => setTimeout(resolve, 250, false))]), true);
    assert.equal(host.saved.get('reduceMotion'), false);
  } finally {
    release.resolve();
    await update;
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
  }
});

test('SettingsRestoreDefaultsCoordinator ttsPreferences step disposes ReaderTtsPreferencesGateway on both success and failure', async (t) => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-tts-restore-dispose-'));
  const owner = new FakeRuntimeOwner(dir);
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__readerTtsFailUpdate;
    await rm(dir, { recursive: true, force: true });
  });

  const counts = (globalThis as Record<string, unknown>).__readerResetCounts as Map<string, number>;
  counts.clear();
  const steps = buildRestoreDefaultsSteps(owner as never, {} as never, () => true);

  await steps.ttsPreferences();
  assert.equal(counts.get('ttsPreferences'), 1);
  assert.equal(counts.get('ttsPreferencesDispose'), 1, 'ttsPreferences step must dispose gateway after success');

  (globalThis as Record<string, unknown>).__readerTtsFailUpdate = async () => {
    throw new Error('TTS_RESTORE_WRITE_FAILED');
  };
  await assert.rejects(() => steps.ttsPreferences(), /TTS_RESTORE_WRITE_FAILED/);
  assert.equal(counts.get('ttsPreferencesDispose'), 2, 'ttsPreferences step must dispose gateway in finally when update throws');
});
