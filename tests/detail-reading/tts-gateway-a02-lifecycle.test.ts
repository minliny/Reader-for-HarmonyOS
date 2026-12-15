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
import { createDefaultReaderTtsPreferencesSnapshot } from '../../entry/src/main/ets/common/tts/ReaderTtsPreferencesState.ts';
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
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';

Object.assign(globalThis, {
  AppStorage: {
    get: () => undefined,
    setOrCreate: () => {},
  },
});

class FakeRuntimeOwner {
  static currentOwner: FakeRuntimeOwner | undefined;
  readonly filesDir: string;
  readonly activation = new ReaderLibraryActivationScope();
  contextCalls: number = 0;
  constructor(filesDir: string) {
    this.filesDir = filesDir;
    FakeRuntimeOwner.currentOwner = ownerOrSelf(this);
  }
  static current() { return FakeRuntimeOwner.currentOwner!; }
  static isCurrent(owner: FakeRuntimeOwner) { return FakeRuntimeOwner.currentOwner === owner; }
  getUIAbilityContext() {
    this.contextCalls += 1;
    return { filesDir: this.filesDir };
  }
  getAppearanceStore() {
    return {
      current: () => ({ appThemeMode: 'system', activeTheme: 'paper', dayTheme: 'paper', nightTheme: 'ink', font: 'system' }),
      load: async () => ({ appThemeMode: 'system', activeTheme: 'paper', dayTheme: 'paper', nightTheme: 'ink', font: 'system' }),
      flush: async () => {},
      subscribe: () => () => {},
    };
  }
  async waitForPredecessorClose() {}
  currentLibraryActivationChecker() { return this.activation.current(); }
}
function ownerOrSelf<T>(o: T): T { return o; }

Object.assign(globalThis, { __ttsA02FakeOwner: FakeRuntimeOwner });

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export const ReaderRuntimeOwner = globalThis.__ttsA02FakeOwner;',
    '/ReaderWindowCoordinator': 'export class ReaderWindowChromeStyle { constructor(..._args) {} } export class ReaderWindowCoordinator { static updateAppChromeStyle() {} }',
    '/ReaderAppearanceStore': 'export class ReaderAppearanceCommit {} export class ReaderAppearanceSaveUnconfirmedError extends Error {} export class ReaderAppearanceStore {}',
  },
});

const { ReaderThemeHost } = await import('../../entry/src/main/ets/app/ReaderThemeHost.ts');
const { ReaderTtsPreferencesGateway } = await import(
  '../../entry/src/main/ets/features/reading/application/ReaderTtsPreferencesGateway.ts'
);
const { ReaderTtsPreferenceHost } = await import(
  '../../entry/src/main/ets/features/reading/application/ReaderTtsPreferenceHost.ts'
);
hooks.deregister();

test('Audit A02: ReaderTtsPreferencesGateway handles dispose(), same-library close/rebuild, library switch, hook re-registration, and late-load epoch fencing', async (t) => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dirA = await mkdtemp(join(tmpdir(), 'reader-tts-a02-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'reader-tts-a02-b-'));
  t.after(async () => {
    ReaderThemeHost.detach();
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  });

  const ownerA1 = new FakeRuntimeOwner(dirA);
  const gwA1 = new ReaderTtsPreferencesGateway(ownerA1 as never);
  const sharedStates = (ReaderTtsPreferencesGateway as unknown as {
    sharedStates: Map<string, { epoch: number; retired: boolean; activeInstances: number }>;
  }).sharedStates;
  const keyPrefixA = `${dirA}\u0000`;
  assert.equal(Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefixA)), true);

  // Hold a slow load on gwA1 across same-library runtime close & rebuild -> late load must reject with TTS_PREFERENCE_OWNER_SUPERSEDED.
  const readEntered = Promise.withResolvers<void>();
  const releaseRead = Promise.withResolvers<void>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(_key: string, fallback: string) {
          readEntered.resolve();
          await releaseRead.promise;
          return JSON.stringify({ ...createDefaultReaderTtsPreferencesSnapshot(), keepScreenOn: true }) || fallback;
        },
        async put() {},
        async flush() {},
      }),
    },
  });

  const lateLoad = gwA1.load();
  await readEntered.promise;

  // Close ownerA1 -> sharedStates entry must be evicted and retired.
  const stateA1 = Array.from(sharedStates.entries()).find(([k]) => k.startsWith(keyPrefixA))?.[1];
  assert.ok(stateA1);
  flushRuntimeCloseResets(ownerA1);
  assert.equal(stateA1.retired, true);
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefixA)),
    false,
    'closing runtime must evict ReaderTtsPreferencesGateway.sharedStates entry for dirA',
  );

  // Rebuild ownerA2 on same dirA and resolve late read from ownerA1.
  delete (globalThis as Record<string, unknown>).__strictPrefsTest;
  const ownerA2 = new FakeRuntimeOwner(dirA);
  const gwA2 = new ReaderTtsPreferencesGateway(ownerA2 as never);
  releaseRead.resolve();
  await assert.rejects(lateLoad, /TTS_PREFERENCE_OWNER_SUPERSEDED/);
  assert.equal(gwA2.writeFacts().accepted, undefined, 'late load from retired ownerA1 must not pollute ownerA2');

  // Library switch (in-place flushRegisteredLibraryCaches) resets accepted/saved & increments epoch.
  await gwA2.patch({ backgroundPlayback: true });
  assert.equal(gwA2.writeFacts().accepted?.backgroundPlayback, true);
  const stateA2 = Array.from(sharedStates.entries()).find(([k]) => k.startsWith(keyPrefixA))?.[1];
  assert.ok(stateA2);
  const prevEpoch = stateA2.epoch;
  flushRegisteredLibraryCaches(undefined, ownerA2);
  assert.equal(stateA2.epoch, prevEpoch + 1);
  assert.equal(gwA2.writeFacts().accepted, undefined);
  assert.equal(gwA2.writeFacts().saved, undefined);

  // In-flight patch() across library switch must reject on flush settlement and must not update saved/savedRevision.
  const flushEntered = Promise.withResolvers<void>();
  const releaseFlush = Promise.withResolvers<void>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get() { return JSON.stringify(createDefaultReaderTtsPreferencesSnapshot()); },
        async put() {},
        async flush() {
          flushEntered.resolve();
          await releaseFlush.promise;
        },
      }),
    },
  });
  const gwA2Late = new ReaderTtsPreferencesGateway(ownerA2 as never);
  const midSwitchPatch = gwA2Late.patch({ pauseOnInterruption: false });
  await flushEntered.promise;
  flushRegisteredLibraryCaches(undefined, ownerA2);
  releaseFlush.resolve();
  await assert.rejects(midSwitchPatch, /TTS_PREFERENCE_OWNER_SUPERSEDED/);
  assert.equal(gwA2Late.writeFacts().saved, undefined);
  assert.equal(gwA2Late.writeFacts().savedRevision, 0);
  gwA2Late.dispose();
  delete (globalThis as Record<string, unknown>).__strictPrefsTest;

  // dispose() decrements activeInstances and retires sharedStates when last instance disposes.
  gwA2.dispose();
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefixA)),
    false,
    'dispose() on last instance must retire and delete sharedStates entry',
  );

  // Re-creating a gateway for the SAME ownerA2 after dispose()/clearForContext() must still register reset hooks!
  const gwA2Reborn = new ReaderTtsPreferencesGateway(ownerA2 as never);
  await gwA2Reborn.patch({ keepScreenOn: true });
  assert.equal(gwA2Reborn.writeFacts().accepted?.keepScreenOn, true);
  flushRegisteredLibraryCaches(undefined, ownerA2);
  assert.equal(gwA2Reborn.writeFacts().accepted, undefined, 're-created gateway on same owner must still receive library activation reset');
  flushRuntimeCloseResets(ownerA2);
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefixA)),
    false,
    're-created gateway on same owner must still receive runtime close reset',
  );

  // Different library dirB is isolated and disposes cleanly.
  const ownerB = new FakeRuntimeOwner(dirB);
  const gwB = new ReaderTtsPreferencesGateway(ownerB as never);
  await gwB.patch({ followHighlight: false });
  assert.equal(gwB.writeFacts().accepted?.followHighlight, false);
  gwB.dispose();
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(`${dirB}\u0000`)),
    false,
  );
});

test('Audit A02: overlapping runtime close on same filesDir preserves successor owner2 live state, and ReaderTtsPreferenceHost.dispose() retires activeInstances cleanly', async (t) => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = await mkdtemp(join(tmpdir(), 'reader-tts-a02-overlap-'));
  t.after(async () => {
    ReaderThemeHost.detach();
    await rm(dir, { recursive: true, force: true });
  });

  const sharedStates = (ReaderTtsPreferencesGateway as unknown as {
    sharedStates: Map<string, {
      epoch: number;
      retired: boolean;
      activeInstances: number;
      owner: unknown;
      owners: WeakSet<object>;
    }>;
  }).sharedStates;
  const keyPrefix = `${dir}\u0000`;

  // 1. Overlapping runtimes: owner1 creates gw1, then successor owner2 opens gw2 BEFORE owner1 closes (without gw1.dispose()).
  const owner1 = new FakeRuntimeOwner(dir);
  const gw1 = new ReaderTtsPreferencesGateway(owner1 as never);
  await gw1.patch({ keepScreenOn: true });

  const owner2 = new FakeRuntimeOwner(dir);
  const gw2 = new ReaderTtsPreferencesGateway(owner2 as never);
  await gw2.patch({ backgroundPlayback: true });

  const liveEntry = Array.from(sharedStates.entries()).find(([k]) => k.startsWith(keyPrefix))?.[1];
  assert.ok(liveEntry);
  assert.equal(liveEntry.owner, owner2);
  assert.equal(liveEntry.owners.has(owner1), true);
  assert.equal(liveEntry.owners.has(owner2), true);

  // Closing owner1 prematurely must NOT retire or evict active owner2's live state!
  flushRuntimeCloseResets(owner1);
  assert.equal(liveEntry.retired, false, 'closing predecessor owner1 must not retire active successor owner2 state');
  assert.equal(liveEntry.owners.has(owner1), false, 'closing predecessor owner1 must remove owner1 from owners');
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)),
    true,
    'sharedStates entry for active owner2 must remain live after owner1 closes',
  );
  assert.equal(gw2.writeFacts().accepted?.backgroundPlayback, true);

  // Closing owner2 later retires and removes the sharedStates entry cleanly.
  flushRuntimeCloseResets(owner2);
  assert.equal(liveEntry.retired, true);
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)),
    false,
    'closing active owner2 must retire and remove sharedStates entry',
  );

  // 2. ReaderTtsPreferenceHost.dispose() calls store.dispose(), decrementing activeInstances to 0 so library switch evicts cleanly.
  const owner3 = new FakeRuntimeOwner(dir);
  const gw3 = new ReaderTtsPreferencesGateway(owner3 as never);
  const prefHost = new ReaderTtsPreferenceHost(gw3, {
    captureOwner: () => () => true,
    voices: () => [],
    publishVoices: () => {},
    admit: () => {},
    notice: () => {},
    log: () => {},
  });
  await gw3.patch({ followHighlight: false });
  const entry3 = Array.from(sharedStates.entries()).find(([k]) => k.startsWith(keyPrefix))?.[1];
  assert.ok(entry3);
  assert.equal(entry3.activeInstances, 1);

  (prefHost as unknown as { dispose: () => void }).dispose();
  assert.equal(entry3.activeInstances, 0, 'ReaderTtsPreferenceHost.dispose() must decrement gateway activeInstances to 0');
  assert.equal(entry3.retired, true);
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)),
    false,
    'disposing last ReaderTtsPreferenceHost must retire sharedStates entry without leak',
  );
});

test('Spec #6 & Standards #3: pending write survives last dispose() on same runtime, serializes across dispose/reopen, cleans up on library switch, and deduplicates close registration', async (t) => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = await mkdtemp(join(tmpdir(), 'reader-tts-spec6-'));
  t.after(async () => {
    ReaderThemeHost.detach();
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(dir, { recursive: true, force: true });
  });

  const sharedStates = (ReaderTtsPreferencesGateway as unknown as {
    sharedStates: Map<string, {
      epoch: number;
      retired: boolean;
      activeInstances: number;
      owner: unknown;
      owners: WeakSet<object>;
    }>;
  }).sharedStates;
  const keyPrefix = `${dir}\u0000`;

  // 1. store.put rejects -> dispose() -> same-runtime reopen preserves pendingReconciliation + accepted -> retryAccepted() succeeds -> clean dispose() reclaims state.
  const owner1 = new FakeRuntimeOwner(dir);
  let failPut = true;
  let failFlush = false;
  const persisted = new Map<string, string>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(k: string, fallback: unknown) { return persisted.has(k) ? persisted.get(k) : fallback; },
        async put(k: string, v: string) {
          if (failPut) throw new Error('PUT_FAILED');
          persisted.set(k, v);
        },
        async flush() {
          if (failFlush) throw new Error('FLUSH_FAILED');
        },
      }),
    },
  });

  const gw1 = new ReaderTtsPreferencesGateway(owner1 as never);
  await assert.rejects(() => gw1.patch({ keepScreenOn: true }), /PUT_FAILED/);
  assert.equal(gw1.writeFacts().pendingReconciliation, true);
  gw1.dispose();
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)),
    true,
    'state with pendingReconciliation must survive last dispose() in same runtime',
  );

  const gw2 = new ReaderTtsPreferencesGateway(owner1 as never);
  assert.equal(gw2.writeFacts().pendingReconciliation, true);
  assert.equal(gw2.writeFacts().accepted?.keepScreenOn, true);
  assert.equal((await gw2.load()).keepScreenOn, true);

  failPut = false;
  const retried = await gw2.retryAccepted();
  assert.equal(retried.keepScreenOn, true);
  assert.equal(gw2.writeFacts().pendingReconciliation, false);
  gw2.dispose();
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)),
    false,
    'clean dispose() after retryAccepted() must reclaim idle sharedStates entry',
  );

  // 2. flush throws -> pendingReconciliation survives dispose() + reopen (via ReaderTtsPreferenceHost) -> retryAccepted settles cleanly.
  failFlush = true;
  const gwFlush1 = new ReaderTtsPreferencesGateway(owner1 as never);
  await assert.rejects(() => gwFlush1.patch({ backgroundPlayback: true }), /FLUSH_FAILED/);
  assert.equal(gwFlush1.writeFacts().pendingReconciliation, true);
  gwFlush1.dispose();

  failFlush = false;
  const notices: Array<{ message: string; canRetry: boolean; busy: boolean }> = [];
  const gwFlush2 = new ReaderTtsPreferencesGateway(owner1 as never);
  const hostFlush2 = new ReaderTtsPreferenceHost(gwFlush2, {
    captureOwner: () => () => true,
    voices: () => [],
    publishVoices: () => {},
    admit: () => {},
    notice: (message, canRetry, busy = false) => { notices.push({ message, canRetry, busy }); },
    log: () => {},
  });
  await hostFlush2.refreshMetadata(() => true, async () => {}, async () => [], () => {});
  // Wait for retryPending's unawaited retryAccepted promise chain to settle and publish final non-busy notice.
  for (let i = 0; i < 100 && !(notices.length >= 2 && notices.at(-1)?.busy === false && notices.at(-1)?.message === ''); i += 1) {
    await nextTurn();
  }
  assert.equal(gwFlush2.writeFacts().pendingReconciliation, false);
  assert.equal(gwFlush2.writeFacts().saved?.backgroundPlayback, true);
  assert.equal(notices.at(-1)?.canRetry, false);
  assert.equal(notices.at(-1)?.busy, false);
  assert.equal(notices.at(-1)?.message, '');
  hostFlush2.dispose();
  assert.equal(Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)), false);

  // 3. Hanging put(true) -> dispose() -> reopen & patch(false) -> release put(true) -> backing store AND writeFacts().saved must BOTH be false!
  persisted.set('snapshot', JSON.stringify({ ...createDefaultReaderTtsPreferencesSnapshot(), keepScreenOn: false }));
  const putEntered = Promise.withResolvers<void>();
  const releaseFirstPut = Promise.withResolvers<void>();
  let putCount = 0;
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(k: string, fallback: unknown) { return persisted.has(k) ? persisted.get(k) : fallback; },
        async put(k: string, v: string) {
          putCount += 1;
          if (putCount === 1) {
            putEntered.resolve();
            await releaseFirstPut.promise;
          }
          persisted.set(k, v);
        },
        async flush() {},
      }),
    },
  });

  const gwHang1 = new ReaderTtsPreferencesGateway(owner1 as never);
  const hangingPatch = gwHang1.patch({ keepScreenOn: true });
  await putEntered.promise;
  gwHang1.dispose();

  const gwHang2 = new ReaderTtsPreferencesGateway(owner1 as never);
  const secondPatch = gwHang2.patch({ keepScreenOn: false });
  releaseFirstPut.resolve();

  await assert.rejects(hangingPatch, /TTS_PREFERENCE_OWNER_SUPERSEDED/);
  const secondResult = await secondPatch;
  assert.equal(secondResult.keepScreenOn, false);
  assert.equal(gwHang2.writeFacts().saved?.keepScreenOn, false);
  assert.equal(gwHang2.writeFacts().accepted?.keepScreenOn, false);
  assert.equal(gwHang2.writeFacts().pendingReconciliation, false);
  assert.equal(JSON.parse(persisted.get('snapshot')!).keepScreenOn, false);
  gwHang2.dispose();
  assert.equal(Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)), false);

  // 3b. Hanging put(true) -> dispose() with NO new writer -> when put(true)+flush() settles, activeWrites drops to 0 and idle state auto-retires.
  const putEnteredSolo = Promise.withResolvers<void>();
  const releaseSoloPut = Promise.withResolvers<void>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(k: string, fallback: unknown) { return persisted.has(k) ? persisted.get(k) : fallback; },
        async put(k: string, v: string) {
          putEnteredSolo.resolve();
          await releaseSoloPut.promise;
          persisted.set(k, v);
        },
        async flush() {},
      }),
    },
  });
  const gwSolo = new ReaderTtsPreferencesGateway(owner1 as never);
  const soloPatch = gwSolo.patch({ keepScreenOn: true });
  await putEnteredSolo.promise;
  gwSolo.dispose();
  assert.equal(Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)), true, 'retained while activeWrites > 0');
  releaseSoloPut.resolve();
  await assert.rejects(soloPatch, /TTS_PREFERENCE_OWNER_SUPERSEDED/);
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)),
    false,
    'state must auto-retire once settled background write leaves activeInstances=0, activeWrites=0, pendingReconciliation=false',
  );

  // 4. Library switch (flushRegisteredLibraryCaches) clears and evicts pending state after dispose(); successor owner2 survives owner1 close.
  failPut = true;
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(k: string, fallback: unknown) { return persisted.has(k) ? persisted.get(k) : fallback; },
        async put() { throw new Error('PUT_FAIL_SWITCH'); },
        async flush() {},
      }),
    },
  });
  const gwPending = new ReaderTtsPreferencesGateway(owner1 as never);
  await assert.rejects(() => gwPending.patch({ followHighlight: false }), /PUT_FAIL_SWITCH/);
  gwPending.dispose();
  assert.equal(Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)), true);
  flushRegisteredLibraryCaches(undefined, owner1);
  assert.equal(
    Array.from(sharedStates.keys()).some(k => k.startsWith(keyPrefix)),
    false,
    'library switch must evict retained pending state when activeInstances === 0',
  );

  delete (globalThis as Record<string, unknown>).__strictPrefsTest;
  const gwOwner1 = new ReaderTtsPreferencesGateway(owner1 as never);
  const owner2 = new FakeRuntimeOwner(dir);
  const gwOwner2 = new ReaderTtsPreferencesGateway(owner2 as never);
  await gwOwner2.patch({ keepScreenOn: true });
  flushRuntimeCloseResets(owner1);
  assert.equal(gwOwner2.writeFacts().saved?.keepScreenOn, true);
  gwOwner1.dispose();
  gwOwner2.dispose();
  flushRuntimeCloseResets(owner2);

  // 5. 20x repeated create/dispose cycles on same ReaderRuntimeOwner must NOT accumulate runtimeCloseResets or activation closures.
  const ownerCycle = new FakeRuntimeOwner(dir);
  for (let i = 0; i < 20; i += 1) {
    const gw = new ReaderTtsPreferencesGateway(ownerCycle as never);
    await gw.patch({ keepScreenOn: i % 2 === 0 });
    gw.dispose();
  }
  const gwActiveForCycle = new ReaderTtsPreferencesGateway(ownerCycle as never);
  const stateCycle = Array.from(sharedStates.entries()).find(([k]) => k.startsWith(keyPrefix))?.[1];
  assert.ok(stateCycle);
  const epochBefore = stateCycle.epoch;
  flushRegisteredLibraryCaches(undefined, ownerCycle);
  assert.equal(stateCycle.epoch, epochBefore + 1, 'activation reset must fire once, not 20 times');

  ownerCycle.contextCalls = 0;
  flushRuntimeCloseResets(ownerCycle);
  assert.equal(ownerCycle.contextCalls, 1, 'registerRuntimeCloseReset must register at most once per ReaderRuntimeOwner');
  gwActiveForCycle.dispose();
});

for (const phase of ['put', 'flush'] as const) {
  test(`Closing a runtime during ${phase} keeps file ordering across a same-directory successor`, async (t) => {
    resetStrictHarmonyPreferences();
    ReaderThemeHost.detach();
    const dir = await mkdtemp(join(tmpdir(), 'reader-tts-predecessor-'));
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const events: string[] = [];
    let disk = '';
    t.after(async () => {
      resume.resolve();
      delete (globalThis as Record<string, unknown>).__strictPrefsTest;
      await rm(dir, { recursive: true, force: true });
    });
    Object.assign(globalThis, { __strictPrefsTest: {
      storeOverride: () => {
        let pending = '';
        return {
          async get(_k: string, fallback: string) { return disk || fallback; },
          async put(_k: string, value: string) {
            pending = value;
            events.push('put:' + JSON.parse(value).keepScreenOn);
            if (phase === 'put' && events.length === 1) {
              entered.resolve();
              await resume.promise;
            }
          },
          async flush() {
            if (phase === 'flush' && events.length === 1) {
              entered.resolve();
              await resume.promise;
            }
            disk = pending;
            events.push('flush:' + JSON.parse(disk).keepScreenOn);
          },
        };
      },
    } });
    const oldOwner = new FakeRuntimeOwner(dir);
    const old = new ReaderTtsPreferencesGateway(oldOwner as never);
    const obsolete = assert.rejects(old.patch({ keepScreenOn: true }), /TTS_PREFERENCE_OWNER_SUPERSEDED/);
    await entered.promise;
    old.dispose();
    flushRuntimeCloseResets(oldOwner);

    const successor = new FakeRuntimeOwner(dir);
    const transient = new ReaderTtsPreferencesGateway(successor as never);
    assert.equal(transient.writeFacts().accepted, undefined);
    transient.dispose();
    const live = new ReaderTtsPreferencesGateway(successor as never);
    const changed = live.patch({ keepScreenOn: false });
    await nextTurn();
    resume.resolve();
    await Promise.all([obsolete, changed]);
    assert.deepEqual(events, ['put:true', 'flush:true', 'put:false', 'flush:false']);
    assert.equal(live.writeFacts().saved?.keepScreenOn, false);
    assert.equal(live.writeFacts().pendingReconciliation, false);
    live.dispose();
    flushRuntimeCloseResets(successor);
    const coldOwner = new FakeRuntimeOwner(dir);
    const cold = new ReaderTtsPreferencesGateway(coldOwner as never);
    assert.equal((await cold.load()).keepScreenOn, false);
    cold.dispose();
    flushRuntimeCloseResets(coldOwner);
  });
}

test('An overlapping successor never adopts old pending facts and cannot be reset by its predecessor', async t => {
  resetStrictHarmonyPreferences();
  ReaderThemeHost.detach();
  const dir = await mkdtemp(join(tmpdir(), 'reader-tts-overlap-'));
  const blocked = Promise.withResolvers<void>();
  const unblock = Promise.withResolvers<void>();
  t.after(async () => {
    unblock.resolve();
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(dir, { recursive: true, force: true });
  });
  let disk = '';
  Object.assign(globalThis, { __strictPrefsTest: {
    storeOverride: () => ({
      async get(_name: string, fallback: string) { return disk || fallback; },
      async put(_name: string, value: string) {
        blocked.resolve();
        await unblock.promise;
        disk = value;
      },
      async flush() {},
    }),
  } });
  const before = new FakeRuntimeOwner(dir);
  const previous = new ReaderTtsPreferencesGateway(before as never);
  const oldWrite = previous.patch({ keepScreenOn: true });
  await blocked.promise;
  const after = new FakeRuntimeOwner(dir);
  const next = new ReaderTtsPreferencesGateway(after as never);
  const inherited = next.writeFacts().accepted;
  const newWrite = next.patch({ keepScreenOn: false });
  unblock.resolve();
  await assert.rejects(oldWrite, /TTS_PREFERENCE_OWNER_SUPERSEDED/);
  await newWrite;
  assert.equal(inherited, undefined);
  assert.equal(previous.writeFacts().accepted, undefined);
  assert.throws(() => new ReaderTtsPreferencesGateway(before as never), /TTS_PREFERENCE_OWNER_SUPERSEDED/);
  assert.equal(next.writeFacts().saved?.keepScreenOn, false);
  assert.equal((await next.load()).keepScreenOn, false);
  flushRegisteredLibraryCaches(undefined, before);
  flushRuntimeCloseResets(before);
  assert.equal(next.writeFacts().saved?.keepScreenOn, false);
  assert.equal(JSON.parse(disk).keepScreenOn, false);
  previous.dispose();
  next.dispose();
  flushRuntimeCloseResets(after);
});
