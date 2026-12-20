import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatWebDavBackupDisplayTime,
  normalizeWebDavAutoBackupFrequency,
  selectWebDavAutoBackupPruneTargets,
  shouldRunWebDavAutoBackup,
  WEBDAV_AUTO_BACKUP_DAILY_MS,
  WEBDAV_AUTO_BACKUP_DEBOUNCE_MS,
  webDavAutoBackupLabel,
} from '../../entry/src/main/ets/features/sync/application/WebDavAutoBackupPolicy.ts';

test('WebDAV backup display preserves legacy local timestamps and localizes UTC timestamps', (t) => {
  const previousZone = process.env.TZ;
  process.env.TZ = 'Asia/Shanghai';
  t.after(() => {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  });
  assert.equal(formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57.zip'), '2026-11-29 01:35:57');
  assert.equal(formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57_123.zip'), '2026-11-29 01:35:57.123');
  assert.equal(formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57Z.zip'), '2026-11-29 09:35:57');
  assert.equal(formatWebDavBackupDisplayTime('reader-backup-2026-11-29_23-35-57_123Z.zip'), '2026-11-30 07:35:57.123');
  assert.equal(formatWebDavBackupDisplayTime('invalid.zip'), 'invalid.zip');
});

test('N08 WebDAV backup display time keeps same-second millisecond backups distinguishable', (t) => {
  const previousZone = process.env.TZ;
  process.env.TZ = 'Asia/Shanghai';
  t.after(() => {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  });
  const first = formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57_001Z.zip');
  const second = formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57_250Z.zip');
  assert.equal(first, '2026-11-29 09:35:57.001');
  assert.equal(second, '2026-11-29 09:35:57.250');
  assert.notEqual(first, second);
  assert.equal(formatWebDavBackupDisplayTime('reader-backup-2026-11-29_01-35-57_5Z.zip'), '2026-11-29 09:35:57.005');
});

test('WebDAV auto-backup frequency normalizes safely and formats user labels', () => {
  assert.equal(normalizeWebDavAutoBackupFrequency('daily'), 'daily');
  assert.equal(normalizeWebDavAutoBackupFrequency('onBackground'), 'onBackground');
  assert.equal(normalizeWebDavAutoBackupFrequency('unknown'), 'off');
  assert.equal(webDavAutoBackupLabel('off'), '关闭');
  assert.equal(webDavAutoBackupLabel('daily'), '每天');
  assert.equal(webDavAutoBackupLabel('onBackground'), '切后台时');
});

test('WebDAV auto-backup trigger obeys off, daily, onBackground, and debounce rules', () => {
  const now = 1_764_350_000_000;
  assert.equal(shouldRunWebDavAutoBackup('background', {
    frequency: 'off', lastAttemptAt: 0, lastSuccessAt: 0, lastPackageSha256: '',
  }, now), false);

  assert.equal(shouldRunWebDavAutoBackup('foreground', {
    frequency: 'onBackground', lastAttemptAt: 0, lastSuccessAt: 0, lastPackageSha256: '',
  }, now), false);

  assert.equal(shouldRunWebDavAutoBackup('background', {
    frequency: 'onBackground', lastAttemptAt: 0, lastSuccessAt: 0, lastPackageSha256: '',
  }, now), true);

  assert.equal(shouldRunWebDavAutoBackup('background', {
    frequency: 'onBackground', lastAttemptAt: now - (WEBDAV_AUTO_BACKUP_DEBOUNCE_MS - 1000),
    lastSuccessAt: 0, lastPackageSha256: '',
  }, now), false);

  assert.equal(shouldRunWebDavAutoBackup('foreground', {
    frequency: 'daily', lastAttemptAt: 0, lastSuccessAt: now - (WEBDAV_AUTO_BACKUP_DAILY_MS - 60_000),
    lastPackageSha256: '',
  }, now), false);

  assert.equal(shouldRunWebDavAutoBackup('foreground', {
    frequency: 'daily', lastAttemptAt: 0, lastSuccessAt: now - WEBDAV_AUTO_BACKUP_DAILY_MS,
    lastPackageSha256: '',
  }, now), true);
});

test('WebDAV auto-backup retention selects owned auto archives beyond latest 10 newest-first and protects unowned/manual/legacy points', () => {
  const owner = { libraryId: 'lib-b', writerInstanceId: 'writer-b-1' };
  const entries = Array.from({ length: 12 }, (_, idx) => ({
    fileName: `reader-backup-2026-11-29_01-${String(20 - idx).padStart(2, '0')}-00.zip`,
    libraryId: 'lib-b',
    writerInstanceId: 'writer-b-1',
    backupKind: 'auto',
  }));
  const pruned = selectWebDavAutoBackupPruneTargets(entries, owner, 10);
  assert.deepEqual(pruned, entries.slice(10).map((entry) => entry.fileName));
  assert.deepEqual(selectWebDavAutoBackupPruneTargets(entries.slice(0, 10), owner, 10), []);
  const mixed = [
    ...entries.slice(0, 10),
    { fileName: 'reader-backup-2026-11-29_00-00-01Z.zip', libraryId: 'lib-a', writerInstanceId: 'writer-a-1', backupKind: 'auto' },
    { fileName: 'reader-backup-2026-11-29_00-00-02Z.zip', libraryId: 'lib-b', writerInstanceId: 'writer-b-2', backupKind: 'auto' },
    { fileName: 'reader-backup-2026-11-29_00-00-03Z.zip', libraryId: 'lib-b', writerInstanceId: 'writer-b-1', backupKind: 'manual' },
    { fileName: 'reader-backup-2026-11-29_00-00-04Z.zip', libraryId: 'lib-b', writerInstanceId: 'writer-b-1' },
    { fileName: 'reader-backup-2026-11-29_00-00-05Z.zip' },
  ];
  assert.deepEqual(selectWebDavAutoBackupPruneTargets(mixed, owner, 10), []);
});

test('a foreground upload keeps its background delay and retries only its interrupted attempt timestamp', async () => {
  const { ReaderForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const { ReaderAutoBackupLifecycle } = await import('../../entry/src/main/ets/common/ReaderAutoBackupLifecycle.ts');
  for (const trigger of ['foreground', 'background'] as const) {
    const work = new ReaderForegroundWork();
    const entered = Promise.withResolvers<void>();
    const end = Promise.withResolvers<void>();
    let valid = () => false;
    let expired = () => {};
    let requested = 0;
    const cancelled: number[] = [];
    const attempts: unknown[] = [];
    const now = 1000;
    const status = {
      frequency: trigger === 'background' ? 'onBackground' as const : 'daily' as const,
      lastAttemptAt: 0, lastSuccessAt: 0, lastPackageSha256: '',
    };
    const owner = new ReaderAutoBackupLifecycle(work, {
      request(_reason, callback) { expired = callback; return ++requested; },
      cancel(id) { cancelled.push(id); },
    }, error => { throw error; }, () => true, async (action, current, retryAt, recordAttempt) => {
      assert.equal(shouldRunWebDavAutoBackup(action, status, now + attempts.length, retryAt), true);
      attempts.push([action, retryAt]);
      if (attempts.length === 2) return 'exported';
      status.lastAttemptAt = now;
      recordAttempt(now);
      valid = current;
      entered.resolve();
      await end.promise;
      return current() ? 'exported' : 'skipped';
    });
    try {
      owner.setForeground(trigger === 'foreground');
      await entered.promise;
      if (trigger === 'foreground') {
        assert.equal(requested, 0);
        owner.setForeground(false);
      }
      assert.equal(requested, 1);
      assert.equal(valid(), true);
      expired();
      assert.equal(valid(), false);
      owner.setForeground(true);
      assert.equal(valid(), false);
      assert.equal(shouldRunWebDavAutoBackup(trigger, status, now + 1, now - 1), false);
      end.resolve();
      await owner.waitForIdle();
      assert.deepEqual(attempts, [[trigger, undefined], [trigger, now]]);
      assert.deepEqual(cancelled, [1]);
    } finally { end.resolve(); owner.close(); }
  }
});

test('background trigger queued behind a skipped foreground check runs once with the same suspend delay', async () => {
  const { ReaderForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const { ReaderAutoBackupLifecycle } = await import('../../entry/src/main/ets/common/ReaderAutoBackupLifecycle.ts');
  const work = new ReaderForegroundWork();
  const foregroundEntered = Promise.withResolvers<void>();
  const settleForeground = Promise.withResolvers<void>();
  const calls: string[] = [];
  const cancelled: number[] = [];
  let requested = 0;
  const lifecycle = new ReaderAutoBackupLifecycle(work, {
    request() { return ++requested; },
    cancel(id) { cancelled.push(id); },
  }, error => { throw error; }, () => true, async (trigger, current, retryAt) => {
    calls.push(trigger);
    assert.equal(current(), true);
    assert.equal(retryAt, undefined);
    if (trigger === 'foreground') {
      foregroundEntered.resolve();
      await settleForeground.promise;
      return 'skipped';
    }
    return 'exported';
  });
  try {
    lifecycle.setForeground(true);
    await foregroundEntered.promise;
    lifecycle.setForeground(false);
    lifecycle.setForeground(false);
    assert.deepEqual(calls, ['foreground']);
    assert.equal(requested, 1);
    settleForeground.resolve();
    await lifecycle.waitForIdle();
    assert.deepEqual(calls, ['foreground', 'background']);
    assert.equal(requested, 1);
    assert.deepEqual(cancelled, [1]);
  } finally { settleForeground.resolve(); lifecycle.close(); }
});

test('a WebDAV attempt preference flush failure surfaces and preserves the exact retry timestamp', async t => {
  const { registerStrictHarmonyHooks, STRICT_PERFORMANCE_KIT_STUB, STRICT_ABILITY_KIT_STUB,
    STRICT_OHOS_UTIL_STUB, STRICT_OHOS_URL_STUB } = await import('../helpers/strict-harmony-hooks.ts');
  const { STRICT_HARMONY_PREFERENCES_STUB, persistedPreferenceMap } = await import('../helpers/strict-harmony-preferences-stub.ts');
  const { STRICT_HARMONY_FS_STUB } = await import('../helpers/atomic-file-fs-stub.ts');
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
      '../../../platform/network/HttpExecuteHost': 'export class HttpExecuteHost {}',
      '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner.live; } }',
    },
  });
  t.after(() => hooks.deregister());
  const { SyncLibraryBackupCoordinator } =
    await import('../../entry/src/main/ets/features/sync/application/SyncLibraryBackupCoordinator.ts');
  const { readWebDavAutoBackupState, setWebDavAutoBackupFrequency } =
    await import('../../entry/src/main/ets/features/sync/application/WebDavAutoBackupPreferences.ts');
  const { ReaderAutoBackupLifecycle } = await import('../../entry/src/main/ets/common/ReaderAutoBackupLifecycle.ts');
  const { ReaderForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
  const filesDir = '/reader-webdav-attempt-flush-regression';
  const prefsName = 'reader_webdav_auto_backup_v1';
  const context = { filesDir } as never;
  const owner = { live: true, getUIAbilityContext: () => ({ getApplicationContext: () => context }) };
  const credentials = { async loadSerializedState() { return {
    config: { backupPassword: 'backup-test' }, saveOperationId: 'a'.repeat(36), savePayloadHash: 'b'.repeat(64),
  }; } };
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, credentials as never);
  const globals = globalThis as Record<string, unknown>;
  t.after(() => { delete globals.__strictPrefsTest; persistedPreferenceMap(filesDir, prefsName).clear(); });
  for (const interrupted of [true, false]) {
    await t.test(interrupted ? 'suspend delay expires during flush' : 'flush rejects with a valid suspend delay', async () => {
      delete globals.__strictPrefsTest;
      await setWebDavAutoBackupFrequency(context, 'onBackground');
      persistedPreferenceMap(filesDir, prefsName).delete('last_attempt_at');
      const flushFailure = new Error('attempt preference flush failed after put');
      const failures: Error[] = [];
      const retryTimes: Array<number | undefined> = [];
      const timestamps: number[] = [];
      let expire = () => {};
      const lifecycle = new ReaderAutoBackupLifecycle(new ReaderForegroundWork(), {
        request(_reason, expired) { expire = expired; return 1; }, cancel() {},
      }, error => failures.push(error), () => true, async (trigger, current, retryAt, record) => {
        retryTimes.push(retryAt);
        return coordinator.runAutoLibraryBackup(trigger, {} as never, current, retryAt, at => {
          timestamps.push(at);
          record(at);
        });
      });
      globals.__strictPrefsTest = {
        onFlush(key: string) {
          if (key !== `${filesDir}::${prefsName}`) return;
          if (interrupted && timestamps.length === 1) {
            expire();
            lifecycle.setForeground(true);
          }
          throw flushFailure;
        },
      };
      try {
        lifecycle.setForeground(false);
        await lifecycle.waitForIdle();
        if (!interrupted) {
          assert.deepEqual(failures, [flushFailure]);
          assert.equal(timestamps.length, 1, 'the failure must wait for another lifecycle trigger');
          assert.equal((await readWebDavAutoBackupState(context)).lastAttemptAt, timestamps[0]);
          lifecycle.setForeground(true);
          await lifecycle.waitForIdle();
        }
        assert.equal(timestamps.length, 2);
        assert.deepEqual(retryTimes, [undefined, timestamps[0]]);
        assert.deepEqual(failures, [flushFailure, flushFailure]);
        assert.equal((await readWebDavAutoBackupState(context)).lastAttemptAt, timestamps[1]);
      } finally { lifecycle.close(); }
    });
  }
});
