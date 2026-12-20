import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readerForegroundWork } from '../../entry/src/main/ets/common/ReaderForegroundWork.ts';
import { ReaderAutoBackupLifecycle } from '../../entry/src/main/ets/common/ReaderAutoBackupLifecycle.ts';

test('B3-C item 1: ReaderAutoBackupLifecycle.beginDrain keeps suspend delay alive across teardown even when state is closing and localWork is temporarily 0', async () => {
  const work = readerForegroundWork({});
  const lease = {};
  work.registerAbility(lease);
  work.setAbilityForeground(lease, true);

  let activeCalls = 0;
  const cancelled: number[] = [];
  let requested = 0;
  let acceptsNewWork = true;
  const activeBackup = Promise.withResolvers<'skipped'>();

  const lifecycle = new ReaderAutoBackupLifecycle(
    work,
    {
      request() { return ++requested; },
      cancel(id) { cancelled.push(id); },
    },
    () => {},
    () => acceptsNewWork,
    async () => {
      activeCalls += 1;
      return activeBackup.promise;
    },
  );

  // Start teardown drain before releasing the final Ability lease (matching ReaderRuntimeOwner.release).
  lifecycle.beginDrain();

  // Simulate Ability lease release -> foreground transitions to false while localWork is 0.
  work.releaseAbility(lease);
  assert.equal(work.isForeground(), false);
  assert.equal(requested, 1, 'beginDrain must acquire suspend delay when transitioning to background');
  assert.equal(cancelled.length, 0, 'suspend delay must remain active during teardown drain');

  // Even after runtime flips acceptsNewWork=false (state === 'closing'), drain must keep the delay alive.
  acceptsNewWork = false;
  const flushDone = Promise.withResolvers<void>();
  const flushTask = work.trackLocal(() => flushDone.promise);
  assert.equal(cancelled.length, 0, 'suspend delay must stay active while closing flush runs');

  // No new backup attempt should start during drain.
  await Promise.resolve();
  assert.equal(activeCalls, 0, 'beginDrain must not start new backups on visibility change');

  flushDone.resolve();
  await flushTask;
  assert.equal(cancelled.length, 0, 'suspend delay must wait for explicit close() after teardown finishes');

  lifecycle.close();
  assert.deepEqual(cancelled, [1], 'close() must cancel the suspend delay once teardown completes');
  activeBackup.resolve('skipped');
});

test('B3-C item 1: trackLocal holds suspend delay when auto-backup returns skipped immediately on backgrounding', async () => {
  const work = readerForegroundWork({});
  const lease = {};
  work.registerAbility(lease);
  work.setAbilityForeground(lease, true);

  let requested = 0;
  const cancelled: number[] = [];
  let backupFinished = false;
  const lifecycle = new ReaderAutoBackupLifecycle(
    work,
    {
      request() { return ++requested; },
      cancel(id) { cancelled.push(id); },
    },
    () => {},
    () => true,
    async () => {
      backupFinished = true;
      return 'skipped';
    },
  );

  const flushDone = Promise.withResolvers<void>();
  const flushTask = work.trackLocal(() => flushDone.promise);
  work.setAbilityForeground(lease, false);
  assert.equal(requested, 1);

  // Let auto-backup microtask finish with 'skipped'.
  await lifecycle.waitForIdle();
  assert.equal(backupFinished, true);
  assert.equal(cancelled.length, 0, 'suspend delay must stay held after auto-backup skips while local flush is in flight');

  flushDone.resolve();
  await flushTask;
  assert.deepEqual(cancelled, [1], 'suspend delay must cancel once local flush finishes');
  lifecycle.close();
});
