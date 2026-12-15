import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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
  constructor(filesDir: string) {
    this.filesDir = filesDir;
    FakeRuntimeOwner.currentOwner = ownerOrSelf(this);
  }
  static current() { return FakeRuntimeOwner.currentOwner!; }
  static isCurrent(owner: FakeRuntimeOwner) { return FakeRuntimeOwner.currentOwner === owner; }
  getUIAbilityContext() { return { filesDir: this.filesDir }; }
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
