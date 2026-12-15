import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  flushRegisteredLibraryCaches,
  flushRuntimeCloseResets,
  ReaderLibraryActivationScope,
} from '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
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

Object.assign(globalThis, {
  AppStorage: {
    get: () => undefined,
    setOrCreate: () => {},
  },
});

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
    this.snapshot = mutator(this.snapshot);
    return { saved: Promise.resolve() };
  }
}

class FakeRuntimeOwner {
  static currentOwner: FakeRuntimeOwner | undefined;
  readonly filesDir: string;
  readonly activation = new ReaderLibraryActivationScope();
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
  currentLibraryActivationChecker() { return this.activation.current(); }
}
Object.assign(globalThis, { __settingsA02FakeOwner: FakeRuntimeOwner });

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.BasicServicesKit': 'export const pasteboard = {}; export default {};',
    '@ohos.app.ability.common': 'export default {};',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export const ReaderRuntimeOwner = globalThis.__settingsA02FakeOwner;',
    '/ReaderWindowCoordinator': 'export class ReaderWindowChromeStyle { constructor(..._args) {} } export class ReaderWindowCoordinator { static updateAppChromeStyle() {} }',
    '/ReaderAppearanceStore': 'export class ReaderAppearanceCommit {} export class ReaderAppearanceSaveUnconfirmedError extends Error {} export class ReaderAppearanceStore {}',
    '/ReaderNavigationAppearancePreferences': 'export class ReaderNavigationAppearancePreferences { static async resetDefaults() {} }',
    '/ReaderControlPlacementPreferences': 'export class ReaderControlPlacementPreferences { static async resetDefaults() {} }',
    '/ReaderSmartGesturePreferences': 'export class ReaderSmartGesturePreferences { static async resetDefaults() {} }',
    '/ReaderTtsPrivacyPreferences': 'export class ReaderTtsPrivacyPreferences { static async resetDefaults() {} }',
    '/ReaderSettingsGateway': 'export class ReaderSettingsGateway { async update() {} }',
    '/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway { async update() {} dispose() {} }',
    '/BookshelfFlowGateway': 'export class BookshelfViewModeHost { static instance = { resetDefaults: async () => {} }; }',
    '/ReadingLegacyOperationDrain': 'export class ReadingOperationPendingError extends Error {} export class CacheClearOperationIntentStore {}',
    '/BookCoverFailureCache': 'export class BookCoverFailureCache { static clear() {} }',
    '/DownloadCore': 'export function formatDownloadStorageBytes(b) { return String(b ?? 0) + " B"; }',
    '/ReaderProductScope': 'export function effectiveReaderWideNavigationRail(v) { return Boolean(v); } export function isReaderProductSurfaceEnabled() { return true; }',
    '/ReaderMotionPolicy': 'export const READER_REDUCE_MOTION_STORAGE_KEY = "reduceMotion"; export const READER_SYSTEM_REDUCE_MOTION_STORAGE_KEY = "systemReduceMotion";',
    '/ReaderSystemReduceMotion': 'export function watchReaderSystemReduceMotion() { return () => {}; }',
  },
});

const { ReaderThemeHost } = await import('../../entry/src/main/ets/app/ReaderThemeHost.ts');
const { SettingsGateway, SettingsRestoreDefaultsCursor, createDefaultSettingsSnapshot } = await import(
  '../../entry/src/main/ets/features/settings/application/SettingsGateway.ts'
);
const { recoverInterruptedRestoreDefaults } = await import(
  '../../entry/src/main/ets/features/settings/presentation/SettingsRestoreDefaultsCoordinator.ts'
);
const { SettingsPresentation } = await import(
  '../../entry/src/main/ets/features/settings/presentation/SettingsPresentation.ets'
);
const { readerRecoveryView } = await import(
  '../../entry/src/main/ets/app/ReaderRecoveryProjection.ts'
);
hooks.deregister();

async function waitUntil(predicate: () => boolean, label: string, maxTurns: number = 200): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn += 1) {
    if (predicate()) return;
    await nextTurn();
  }
  assert.fail(`Timed out after ${maxTurns} turns waiting for: ${label}`);
}

test('Audit A 6.1 & DS-6: SettingsPresentation transitions confirmedRefreshing to recoverable refreshFailed when write succeeds and readback fails, keeping writeCount === 1', async (t) => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = await mkdtemp(join(tmpdir(), 'reader-settings-ds6-'));
  t.after(async () => {
    ReaderThemeHost.detach();
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(dir, { recursive: true, force: true });
  });

  let putCalls = 0;
  let flushCalls = 0;
  let getCalls = 0;
  let failFlush = false;
  let failReadAfterNextFlush = false;
  let failReadAfterWrite = false;
  const persisted = new Map<string, boolean>();
  const staged = new Map<string, boolean>();

  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(key: string, fallback: boolean) {
          getCalls += 1;
          if (failReadAfterWrite) throw new Error('READBACK_IO_ERROR');
          return staged.has(key) ? staged.get(key) : fallback;
        },
        async put(key: string, value: boolean) {
          putCalls += 1;
          staged.set(key, value);
        },
        async flush() {
          flushCalls += 1;
          if (failFlush) throw new Error('REAL_FLUSH_FAILURE');
          for (const [k, v] of staged.entries()) persisted.set(k, v);
          if (failReadAfterNextFlush) {
            failReadAfterNextFlush = false;
            failReadAfterWrite = true;
          }
        },
      }),
    },
  });

  const owner = new FakeRuntimeOwner(dir);
  const presentation = new SettingsPresentation();
  t.after(() => presentation.dispose());
  presentation.mount(owner as never, () => {});
  presentation.open(owner as never, 'settings', 'settings-main', () => true);
  await waitUntil(
    () => presentation.operation.readFacts?.fact !== 'loading' && presentation.operation.readFacts?.fact !== 'refreshing',
    'initial settings load to settle',
  );

  // Confirmed write followed by readback failure.
  failReadAfterNextFlush = true;
  const flushesBeforeToggle = flushCalls;
  presentation.toggle('settings-main', 'reduceMotion', true);
  await waitUntil(
    () =>
      presentation.operation.receipt !== undefined &&
      presentation.operation.readFacts !== undefined &&
      presentation.operation.readFacts.fact !== 'loading' &&
      presentation.operation.readFacts.fact !== 'refreshing',
    'toggle save + readback failure to settle',
  );

  assert.equal(flushCalls, flushesBeforeToggle + 1, 'write must execute exactly once');
  assert.equal(persisted.get('reduceMotion'), true);
  assert.equal(presentation.snapshot.reduceMotion, true, 'confirmed value must be preserved');
  assert.notEqual(presentation.operation.receipt?.receipt.fact, 'confirmedRefreshing');
  assert.equal(presentation.operation.receipt?.receipt.fact, 'confirmedRefreshFailed');
  assert.equal(presentation.operation.receipt?.facts.canRetry, true);
  assert.equal(presentation.operation.canRetryAccepted, false);

  const recovery = readerRecoveryView(presentation.operation.receipt, presentation.operation.readFacts);
  assert.equal(recovery.visible, true);
  assert.equal(recovery.canRetry, true);

  // In-page read-only retry recovers without re-writing!
  failReadAfterWrite = false;
  const getsBeforeRetry = getCalls;
  const putsBeforeRetry = putCalls;
  presentation.reconcile('settings-main', recovery.generation, false);
  await waitUntil(
    () =>
      presentation.operation.readFacts?.fact !== 'loading' &&
      presentation.operation.readFacts?.fact !== 'refreshing',
    'read-only retry to settle',
  );

  assert.equal(flushCalls, flushesBeforeToggle + 1, 'read retry must not re-dispatch write');
  assert.equal(putCalls, putsBeforeRetry, 'read retry must not call put');
  assert.ok(getCalls > getsBeforeRetry, 'read retry must re-read from store');
  assert.equal(presentation.snapshot.reduceMotion, true);
  assert.equal(presentation.operation.receipt?.receipt.fact, 'confirmedCurrent');
  assert.equal(readerRecoveryView(presentation.operation.receipt, presentation.operation.readFacts).visible, false);

  // Also verify DS-6 real write failure, retry, reopen, and late-read fencing:
  // 1. Real write failure -> confirmation='unknown', canRetryAccepted=true, snapshot retains confirmed value; retry persists cleanly.
  failFlush = true;
  presentation.toggle('settings-main', 'developerMode', true);
  await waitUntil(
    () => presentation.operation.receipt !== undefined && presentation.operation.receipt.receipt.readback !== 'reading',
    'failed flush receipt',
  );
  assert.equal(presentation.operation.receipt?.receipt.confirmation, 'unknown');
  assert.equal(presentation.operation.canRetryAccepted, true);
  assert.equal(presentation.snapshot.developerMode, false, 'failed flush must not show unconfirmed toggle as active');
  failFlush = false;
  presentation.reconcile('settings-main', presentation.operation.receipt!.facts.generation, true);
  await waitUntil(
    () =>
      presentation.operation.receipt?.receipt.confirmation === 'confirmed' &&
      presentation.operation.receipt?.receipt.readback !== 'reading',
    'retry after flush failure to confirm',
  );
  assert.equal(presentation.snapshot.developerMode, true);
  assert.equal(presentation.operation.receipt?.receipt.fact, 'confirmedCurrent');

  // 2. Retire + reopen after confirmed write + readback failure settles cleanly on reopen.
  failReadAfterNextFlush = true;
  presentation.toggle('settings-main', 'autoCheckUpdate', false);
  await waitUntil(
    () =>
      presentation.operation.receipt !== undefined &&
      presentation.operation.readFacts !== undefined &&
      presentation.operation.readFacts.fact !== 'loading' &&
      presentation.operation.readFacts.fact !== 'refreshing',
    'second readback failure to settle',
  );
  assert.equal(presentation.operation.receipt?.receipt.fact, 'confirmedRefreshFailed');
  presentation.retire();
  failReadAfterWrite = false;
  presentation.open(owner as never, 'settings', 'settings-reopened', () => true);
  await waitUntil(
    () => presentation.operation.readFacts?.fact !== 'loading' && presentation.operation.readFacts?.fact !== 'refreshing',
    'reopened load to settle',
  );
  assert.equal(presentation.snapshot.autoCheckUpdate, false);
  assert.equal(presentation.operation.receipt?.receipt.fact, 'confirmedCurrent');
});

test('Audit A 6.1: SettingsGateway.save does not mark accepted before flush() succeeds, and load() does not short-circuit to stale current()', async (t) => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = await mkdtemp(join(tmpdir(), 'reader-settings-flush-'));
  t.after(async () => {
    ReaderThemeHost.detach();
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(dir, { recursive: true, force: true });
  });

  const owner = new FakeRuntimeOwner(dir);
  const ctx = owner.getUIAbilityContext();
  let failFlush = false;
  let failPut = false;
  const persisted = persistedPreferenceMap(dir, 'reader_settings_v1');

  // Seed persisted state first.
  const gw = new SettingsGateway(ctx as never, owner as never);
  t.after(() => gw.dispose());
  await gw.load();
  assert.equal(gw.current()?.reduceMotion, false);

  const staged = new Map<string, unknown>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(key: string, fallback: unknown) {
          return staged.has(key) ? staged.get(key) : (persisted.has(key) ? persisted.get(key) : fallback);
        },
        async put(key: string, value: unknown) {
          if (failPut) throw new Error('PUT_FAILED');
          staged.set(key, value);
        },
        async flush() {
          if (failFlush) throw new Error('FLUSH_FAILED');
          for (const [k, v] of staged.entries()) persisted.set(k, v);
        },
      }),
    },
  });

  // 1. Failing flush must NOT update current() (accepted) before flush succeeds.
  failFlush = true;
  const ev = new ReaderWriteEvidence();
  await assert.rejects(() => gw.set('reduceMotion', true, () => true, ev), /FLUSH_FAILED/);
  assert.equal(ev.confirmation(), 'unknown');
  assert.equal(gw.pending(), true);
  assert.equal(gw.current()?.reduceMotion, false, 'current() must retain last confirmed value before flush succeeds');

  // 2. If staged cache was cleared (e.g., process/store reload) while pending, load() reads persisted store instead of stale in-memory current().
  staged.clear();
  persisted.set('developerMode', true);
  const loaded = await gw.load();
  assert.equal(loaded.developerMode, true, 'load() must read from store rather than short-circuiting to stale current()');
  assert.equal(loaded.reduceMotion, false);

  // 3. Put failure also keeps current() unchanged, and retry() commits pending choice once flush recovers.
  failFlush = false;
  failPut = true;
  await assert.rejects(() => gw.set('tapBottomScrollTop', false, () => true, new ReaderWriteEvidence()), /PUT_FAILED/);
  assert.equal(gw.current()?.tapBottomScrollTop, true);
  failPut = false;
  const retried = await gw.retry(() => true, new ReaderWriteEvidence());
  assert.equal(retried.tapBottomScrollTop, false);
  assert.equal(gw.current()?.tapBottomScrollTop, false);
  assert.equal(gw.pending(), false);
  assert.equal(createDefaultSettingsSnapshot().autoCheckUpdate, true);
});

test('Audit A02: SettingsGateway.sharedStates handles same-library rebuild, library switch, unsubscribe cleanup, and late-result fencing without Map leaks', async (t) => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dirA = await mkdtemp(join(tmpdir(), 'reader-settings-a02-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'reader-settings-a02-b-'));
  t.after(async () => {
    ReaderThemeHost.detach();
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  });

  const ownerA1 = new FakeRuntimeOwner(dirA);
  const gwA1 = new SettingsGateway(ownerA1.getUIAbilityContext() as never, ownerA1 as never);
  const sharedStates = (SettingsGateway as unknown as { sharedStates: Map<string, unknown> }).sharedStates;
  assert.equal(sharedStates.size >= 1, true);

  const eventsA1: boolean[] = [];
  const unsubA1 = gwA1.subscribe((snap) => eventsA1.push(snap.developerMode));
  await gwA1.set('developerMode', true, () => true, new ReaderWriteEvidence());
  assert.deepEqual(eventsA1, [true]);

  // Unsubscribe must immediately stop future notifications.
  unsubA1();
  await gwA1.set('developerMode', false, () => true, new ReaderWriteEvidence());
  assert.deepEqual(eventsA1, [true]);

  // Hold a slow load on gwA1 across same-library runtime close & rebuild -> late result must not bleed into ownerA2 or notify stale listeners.
  const readEntered = Promise.withResolvers<void>();
  const releaseRead = Promise.withResolvers<void>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(key: string, fallback: boolean) {
          if (key === 'autoCheckUpdate') {
            readEntered.resolve();
            await releaseRead.promise;
          }
          return key === 'developerMode' ? true : fallback;
        },
        async put() {},
        async flush() {},
      }),
    },
  });

  const staleEvents: boolean[] = [];
  gwA1.subscribe((snap) => staleEvents.push(snap.developerMode));
  const lateLoad = gwA1.load();
  await readEntered.promise;

  // Same-library close/rebuild: close ownerA1 and verify sharedStates entry is removed!
  flushRuntimeCloseResets(ownerA1);
  const keyPrefixA = `${dirA}\u0000`;
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefixA)),
    false,
    'closing runtime must evict SettingsGateway.sharedStates entry for dirA',
  );

  // Rebuild ownerA2 on same dirA and resolve late read from ownerA1.
  delete (globalThis as Record<string, unknown>).__strictPrefsTest;
  const ownerA2 = new FakeRuntimeOwner(dirA);
  const gwA2 = new SettingsGateway(ownerA2.getUIAbilityContext() as never, ownerA2 as never);
  t.after(() => gwA2.dispose());
  releaseRead.resolve();
  await assert.rejects(lateLoad, /设置入口已关闭/);
  assert.deepEqual(staleEvents, [], 'retired listener must not receive late read result');
  assert.equal(gwA2.current(), undefined, 'late read from ownerA1 must not pollute rebuilt ownerA2');

  // Library switch (in-place flushRegisteredLibraryCaches) resets accepted & fences in-flight reads without cross-library bleed.
  await gwA2.set('reduceMotion', true, () => true, new ReaderWriteEvidence());
  assert.equal(gwA2.current()?.reduceMotion, true);
  flushRegisteredLibraryCaches(undefined, ownerA2);
  assert.equal(gwA2.current(), undefined, 'library activation cache reset must clear accepted state');

  // Different library dirB is isolated and cleans up on dispose().
  const ownerB = new FakeRuntimeOwner(dirB);
  const gwB = new SettingsGateway(ownerB.getUIAbilityContext() as never, ownerB as never);
  await gwB.set('wideNavigationRail', true, () => true, new ReaderWriteEvidence());
  assert.equal(gwB.current()?.wideNavigationRail, true);
  assert.equal(gwA2.current(), undefined);
  gwB.dispose();
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(`${dirB}\u0000`)),
    false,
    'dispose() on last instance must remove sharedStates entry for dirB',
  );
});

test('Spec Blocker: recoverInterruptedRestoreDefaults passes owner, registers reset hooks, and disposes SettingsGateway cleanly', async (t) => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = await mkdtemp(join(tmpdir(), 'reader-restore-recover-a02-'));
  const owner = new FakeRuntimeOwner(dir);
  await ReaderThemeHost.install(owner as never, 'day');
  t.after(async () => {
    flushRuntimeCloseResets(owner);
    ReaderThemeHost.detach();
    SettingsGateway.clearForContext(owner.getUIAbilityContext() as never);
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(dir, { recursive: true, force: true });
  });

  const cursor = new SettingsRestoreDefaultsCursor(owner.getUIAbilityContext());
  await cursor.begin(true);

  const flushEntered = Promise.withResolvers<void>();
  const releaseFlush = Promise.withResolvers<void>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(_key: string, fallback: boolean) { return fallback; },
        async put() {},
        async flush() {
          flushEntered.resolve();
          await releaseFlush.promise;
        },
      }),
    },
  });

  const sharedStates = (SettingsGateway as unknown as {
    sharedStates: Map<string, { activeInstances: number; owners: WeakSet<object>; retired: boolean }>;
  }).sharedStates;
  const keyPrefix = `${dir}\u0000`;

  const recovery = recoverInterruptedRestoreDefaults(owner as never, () => true);
  await flushEntered.promise;

  // While in flight, sharedStates entry exists, tracks owner (so runtime close / library reset hooks apply), and has activeInstances === 1.
  const inFlightEntry = Array.from(sharedStates.entries()).find(([k]) => k.startsWith(keyPrefix))?.[1];
  assert.ok(inFlightEntry, 'recoverInterruptedRestoreDefaults should have created SettingsGateway state');
  assert.equal(inFlightEntry.activeInstances, 1);
  assert.equal(
    inFlightEntry.owners.has(owner),
    true,
    'SettingsRestoreDefaultsCoordinator must pass owner into new SettingsGateway(context, owner)',
  );

  // Release flush so recovery completes cleanly; finally must dispose gateway and retire sharedStates entry.
  releaseFlush.resolve();
  const recovered = await recovery;
  assert.equal(recovered, true);
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)),
    false,
    'recoverInterruptedRestoreDefaults must dispose SettingsGateway so sharedStates retires without leaking activeInstances',
  );
});
