import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readerForegroundWork, ReaderSuspendDelay } from '../../entry/src/main/ets/common/ReaderForegroundWork.ts';

test('an in-flight local operation holds one delay until its failing work settles', async () => {
  const work = readerForegroundWork({});
  const pending = Promise.withResolvers<void>();
  const cancelled: number[] = [];
  const failures: unknown[] = [];
  let requests = 0;
  const delay = new ReaderSuspendDelay({
    request() { return ++requests; },
    cancel(id) { cancelled.push(id); },
  }, error => failures.push(error));
  const observe = work.observe(() => {
    if (!work.isForeground() && work.hasLocalWork()) delay.acquire();
    else delay.finish();
  });
  const job = work.trackLocal(() => pending.promise);
  assert.equal(requests, 0);
  work.setForeground(false);
  assert.equal(requests, 1);
  const active = delay.acquire();
  assert.equal(active?.(), true);
  assert.equal(requests, 1);
  pending.reject(new Error('write failed'));
  await assert.rejects(job, /write failed/);
  assert.equal(active?.(), false);
  assert.deepEqual(cancelled, [1]);
  assert.deepEqual(failures, []);
  observe();
});

test('expiry, foreground, failed acquisition and reentrant expiration keep native releases paired', () => {
  let expire: (() => void) | undefined;
  const cancelled: number[] = [];
  const failures: unknown[] = [];
  let mode = 'normal';
  const delay = new ReaderSuspendDelay({
    request(_reason, expired) {
      if (mode === 'fail') throw new Error('quota unavailable');
      if (mode === 'immediate') { expired(); return 2; }
      expire = expired;
      return 1;
    },
    cancel(id) { cancelled.push(id); },
  }, error => failures.push(error));
  const lease = delay.acquire();
  expire?.();
  expire?.();
  assert.equal(lease?.(), false);
  assert.equal(delay.acquire(), undefined);
  delay.foreground();
  mode = 'fail';
  assert.equal(delay.acquire(), undefined);
  assert.equal(failures.length, 1);
  mode = 'immediate';
  assert.equal(delay.acquire(), undefined);
  delay.finish();
  assert.deepEqual(cancelled, [1, 2]);
});

test('foreground resumes queued work for its runtime and retirement releases old waiters', async () => {
  const liveScope = {};
  const live = readerForegroundWork(liveScope);
  assert.equal(readerForegroundWork(liveScope), live);
  const retired = readerForegroundWork({});
  live.setForeground(false);
  retired.setForeground(false);
  const admitted = live.waitForForeground(() => true);
  const obsolete = retired.waitForForeground(() => true);
  let started = false;
  void admitted.then(value => { started = value; });
  await Promise.resolve();
  assert.equal(started, false);
  retired.close();
  assert.equal(await obsolete, false);
  live.setForeground(true);
  assert.equal(await admitted, true);
});
