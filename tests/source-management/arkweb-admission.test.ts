import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ArkWebJobQueue, ArkWebProxyAdmission } from '../../entry/src/main/ets/platform/network/ArkWebAdmission.ts';

test('interactive login is admitted ahead of pending checks after the current browser releases', async () => {
  const queue = new ArkWebJobQueue<void>();
  const activeJob = Promise.withResolvers<void>();
  const started: string[] = [];
  const active = queue.submit(false, async () => {
    started.push('active check');
    await activeJob.promise;
    started.push('released');
  });
  const pending = queue.submit(false, async () => { started.push('pending check'); });
  const login = queue.submit(true, async () => { started.push('login'); });

  await Promise.resolve();
  assert.deepEqual(started, ['active check']);
  activeJob.resolve();
  await Promise.all([active, pending, login]);
  assert.deepEqual(started, ['active check', 'released', 'login', 'pending check']);
});

test('missing proxy acknowledgements permit retry and cannot acknowledge a newer restoration', () => {
  const admission = new ArkWebProxyAdmission();
  const configure = admission.configuration;
  assert.equal(admission.fail(configure), true);
  assert.equal(admission.phase, 'failed');
  const firstRestore = admission.beginRestore();
  assert.ok(firstRestore);
  assert.equal(admission.acknowledge(configure), false);
  assert.equal(admission.fail(firstRestore), true);
  assert.equal(admission.phase, 'failed');
  const retry = admission.beginRestore();
  assert.ok(retry);
  assert.equal(admission.acknowledge(firstRestore), false);
  assert.equal(admission.phase, 'removing');
  assert.equal(admission.acknowledge(retry), true);
  assert.equal(admission.phase, 'retired');
});

test('P0-B2: queued background jobs in ArkWebJobQueue honor cancellation and deadline while an interactive job occupies the executor', async () => {
  const queue = new ArkWebJobQueue<string>();
  const interactiveGate = Promise.withResolvers<void>();
  const started: string[] = [];

  const interactive = queue.submit(true, async () => {
    started.push('interactive-start');
    await interactiveGate.promise;
    started.push('interactive-done');
    return 'interactive-ok';
  });

  // 1. Queued background job with short deadline rejects while interactive job is still open.
  const timedOut = queue.submit(
    false,
    async () => {
      started.push('timed-out-should-not-run');
      return 'unexpected';
    },
    undefined,
    {
      key: 9101,
      deadlineAt: Date.now() + 40,
      onTimeout: () => ({ code: 'TIMEOUT', message: 'queued timeout' }),
    },
  );
  try {
    await Promise.race([
      assert.rejects(timedOut, (err: { code?: string }) => err?.code === 'TIMEOUT'),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('QUEUE_TIMEOUT_STALLED')), 250)),
    ]);

    // 2. Queued background job cancelled before interactive job exits rejects immediately.
    const cancelled = queue.submit(
      false,
      async () => {
        started.push('cancelled-should-not-run');
        return 'unexpected';
      },
      undefined,
      {
        key: 9102,
        deadlineAt: Date.now() + 30_000,
        onTimeout: () => ({ code: 'TIMEOUT', message: 'unexpected' }),
      },
    );
    const cancelAccepted = (queue as unknown as { cancelQueued?: (k: unknown, e: unknown) => boolean }).cancelQueued?.(
      9102,
      { code: 'CANCELLED', message: 'queued cancel' },
    );
    assert.equal(cancelAccepted, true);
    await Promise.race([
      assert.rejects(cancelled, (err: { code?: string }) => err?.code === 'CANCELLED'),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('QUEUE_CANCEL_STALLED')), 250)),
    ]);

    // 3. A third queued job that is neither timed out nor cancelled still runs after interactive completes.
    const survivor = queue.submit(
      false,
      async () => {
        started.push('survivor-run');
        return 'survivor-ok';
      },
      undefined,
      { key: 9103, deadlineAt: Date.now() + 30_000 },
    );

    interactiveGate.resolve();
    assert.equal(await interactive, 'interactive-ok');
    assert.equal(await survivor, 'survivor-ok');
    assert.deepEqual(started, ['interactive-start', 'interactive-done', 'survivor-run']);
  } finally {
    interactiveGate.resolve();
    await interactive.catch(() => undefined);
    await timedOut.catch(() => undefined);
  }
});
