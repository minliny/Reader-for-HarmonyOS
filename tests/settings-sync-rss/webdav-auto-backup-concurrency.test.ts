import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.file.picker': 'export default {};',
    '@ohos.file.statvfs': 'export default {};',
    '@ohos.security.cryptoFramework': 'export default {};',
    '@ohos.zlib': 'export default {};',
    '../../../platform/network/HttpExecuteHost': 'export class HttpExecuteHost { static instance = {}; }',
    '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner.live; } }',
  },
});

const {
  readWebDavAutoBackupState,
  recordWebDavAutoBackupAttempt,
  recordWebDavAutoBackupSuccess,
  setWebDavAutoBackupFrequency,
  setWebDavIncludeOriginals,
} = await import('../../entry/src/main/ets/features/sync/application/WebDavAutoBackupPreferences.ts');
const { WebDavConfiguration } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavConfiguration.ts');
const { SyncLibraryBackupCoordinator } =
  await import('../../entry/src/main/ets/features/sync/application/SyncLibraryBackupCoordinator.ts');
hooks.deregister();

test('WebDavAutoBackupPreferences serializes concurrent read/modify/write/flush sequences per store', async (t) => {
  resetStrictHarmonyPreferences();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-webdav-prefs-serial-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const context = { filesDir } as never;
  const firstPutEntered = Promise.withResolvers<void>();
  const releaseFirstPut = Promise.withResolvers<void>();
  let putCount = 0;
  const staged = new Map<string, unknown>();
  const persisted = new Map<string, unknown>();

  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(key: string, fallback: unknown) {
          return staged.has(key) ? staged.get(key) : fallback;
        },
        async put(key: string, value: unknown) {
          putCount += 1;
          if (putCount === 1) {
            firstPutEntered.resolve();
            await releaseFirstPut.promise;
          }
          staged.set(key, value);
        },
        async flush() {
          for (const [k, v] of staged.entries()) persisted.set(k, v);
        },
      }),
    },
  });

  // Concurrent frequency changes must serialize instead of failing readback confirmation.
  const first = setWebDavAutoBackupFrequency(context, 'daily');
  await firstPutEntered.promise;
  const second = setWebDavAutoBackupFrequency(context, 'off');
  releaseFirstPut.resolve();

  await Promise.all([first, second]);
  assert.equal((await readWebDavAutoBackupState(context)).frequency, 'off');

  // Concurrent success(at=2000) and attempt(at=1000) must run in strict FIFO order without torn writes.
  putCount = 0;
  const successPaused = Promise.withResolvers<void>();
  const releaseSuccess = Promise.withResolvers<void>();
  Object.assign(globalThis, {
    __strictPrefsTest: {
      storeOverride: () => ({
        async get(key: string, fallback: unknown) {
          return persisted.has(key) ? persisted.get(key) : fallback;
        },
        async put(key: string, value: unknown) {
          putCount += 1;
          if (putCount === 1) {
            successPaused.resolve();
            await releaseSuccess.promise;
          }
          staged.set(key, value);
        },
        async flush() {
          for (const [k, v] of staged.entries()) persisted.set(k, v);
        },
      }),
    },
  });

  const successWrite = recordWebDavAutoBackupSuccess(
    context,
    2000,
    'a'.repeat(64),
    'prov-1',
    'b'.repeat(64),
    true,
  );
  await successPaused.promise;
  const attemptWrite = recordWebDavAutoBackupAttempt(context, 1000);
  releaseSuccess.resolve();

  await Promise.all([successWrite, attemptWrite]);
  const state = await readWebDavAutoBackupState(context);
  assert.equal(state.lastSuccessAt, 2000);
  assert.equal(state.lastAttemptAt, 1000, 'queued second operation must execute cleanly after first finishes');
});

test('SyncLibraryBackupCoordinator.runAutoLibraryBackup serializes single-flight admission and re-checks frequency=off / includeOriginals inside guard', async (t) => {
  resetStrictHarmonyPreferences();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-webdav-auto-guard-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const appContext = { filesDir } as never;
  const owner = {
    live: true,
    getUIAbilityContext: () => ({
      filesDir,
      getApplicationContext: () => appContext,
    }),
  };

  await setWebDavAutoBackupFrequency(appContext, 'onBackground');
  await setWebDavIncludeOriginals(appContext, false);

  const loadEntered = Promise.withResolvers<void>();
  const releaseLoad = Promise.withResolvers<void>();
  let loadCalls = 0;

  const credentials = {
    async requireConfigSettled() {},
    async loadSerializedState() {
      loadCalls += 1;
      if (loadCalls === 1) {
        loadEntered.resolve();
        await releaseLoad.promise;
      }
      return {
        config: {
          url: 'https://dav.example',
          directory: '/ReaderBackup',
          user: 'u',
          password: 'p',
          backupPassword: 'secret',
          allowInsecureTls: false,
        },
        saveOperationId: 'a'.repeat(36),
        savePayloadHash: 'b'.repeat(64),
      };
    },
  };

  const coordinator = new SyncLibraryBackupCoordinator(owner as never, credentials as never);

  const attempts: number[] = [];
  const capturedIncludeOriginals: boolean[] = [];
  const recovery = {
    async captureForWebDav(_password: string, includeOriginals: boolean) {
      capturedIncludeOriginals.push(includeOriginals);
      return { state: 'cancelled' as const };
    },
  };

  // 1. Two concurrent runAutoLibraryBackup triggers: only winner enters; loser must NOT write KEY_LAST_ATTEMPT_AT.
  const firstRun = coordinator.runAutoLibraryBackup('background', recovery as never, () => true, undefined, at => {
    attempts.push(at);
  });
  await loadEntered.promise;
  assert.equal(SyncLibraryBackupCoordinator.isOperationActive(owner as never), true);

  const secondRun = coordinator.runAutoLibraryBackup('background', recovery as never, () => true, undefined, at => {
    attempts.push(at);
  });
  assert.equal(await secondRun, 'skipped', 'concurrent loser must immediately skip before passing shouldRunWebDavAutoBackup');
  assert.equal(attempts.length, 0, 'concurrent loser must not write KEY_LAST_ATTEMPT_AT');

  // While firstRun is still paused inside loadSerializedState, flip includeOriginals=true and frequency='off'!
  assert.equal(await coordinator.setLibraryIncludeOriginals(true), true);
  assert.equal(await coordinator.setLibraryAutoBackupFrequency('off'), true);
  releaseLoad.resolve();

  assert.equal(await firstRun, 'skipped', 're-checking frequency=off inside guard must skip without capture');
  assert.equal(capturedIncludeOriginals.length, 0, 'captureForWebDav must not run once frequency becomes off');
  assert.equal(attempts.length, 0, 'must not record attempt after frequency switched to off');

  // 2. Concurrent setLibraryIncludeOriginals(true) while runCapture is starting must be picked up before captureForWebDav.
  await setWebDavAutoBackupFrequency(appContext, 'onBackground');
  await setWebDavIncludeOriginals(appContext, false);
  let settleCount = 0;
  const settleEntered = Promise.withResolvers<void>();
  const releaseSettle = Promise.withResolvers<void>();
  const credentialsRace = {
    async requireConfigSettled() {
      settleCount += 1;
      if (settleCount === 1) {
        settleEntered.resolve();
        await releaseSettle.promise;
      }
    },
    async loadSerializedState() {
      return credentials.loadSerializedState();
    },
  };
  const coordinator2 = new SyncLibraryBackupCoordinator(owner as never, credentialsRace as never);
  const raceRun = coordinator2.runAutoLibraryBackup('background', recovery as never, () => true);
  await settleEntered.promise;
  assert.equal(await coordinator2.setLibraryIncludeOriginals(true), true);
  releaseSettle.resolve();
  await raceRun;
  assert.deepEqual(capturedIncludeOriginals, [true], 'runCapture must observe updated includeOriginals=true');
});

test('WebDavAutoBackupPreferences shares WebDavConfiguration.instance localLane via runLocalPreferenceOperation without module-level lane map', async (t) => {
  resetStrictHarmonyPreferences();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-webdav-shared-lane-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const context = { filesDir } as never;
  const order: string[] = [];
  const laneEntered = Promise.withResolvers<void>();
  const releaseLane = Promise.withResolvers<void>();

  const laneHolder = WebDavConfiguration.instance.runLocalPreferenceOperation(async () => {
    order.push('localLane:enter');
    laneEntered.resolve();
    await releaseLane.promise;
    order.push('localLane:exit');
  });

  await laneEntered.promise;
  const prefWrite = setWebDavAutoBackupFrequency(context, 'daily').then(() => {
    order.push('prefs:done');
  });

  await Promise.resolve();
  assert.deepEqual(order, ['localLane:enter'], 'preference write must wait on WebDavConfiguration.instance localLane');

  releaseLane.resolve();
  await Promise.all([laneHolder, prefWrite]);
  assert.deepEqual(order, ['localLane:enter', 'localLane:exit', 'prefs:done']);
  assert.equal((await readWebDavAutoBackupState(context)).frequency, 'daily');
});
