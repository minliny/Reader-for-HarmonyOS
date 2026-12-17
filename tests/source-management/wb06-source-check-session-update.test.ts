import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import type { BookSource, SourceCheckOutcome } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  SourceCheckSession,
  type SourceCheckRunContext,
  type SourceCheckRunner,
} from '../../entry/src/main/ets/features/source/application/SourceCheckSession.ts';

function makeSource(
  id: string,
  name: string,
  enabled: boolean = true,
  sourceVersion: string = 'v1',
): BookSource {
  return {
    sourceId: id,
    name,
    baseUrl: id,
    enabled,
    enabledExplore: true,
    sourceVersion,
    category: 'novel',
  };
}

function passOutcome(sourceId: string, sourceVersion: string = 'v1'): SourceCheckOutcome {
  return {
    sourceId,
    traceId: `trace-${sourceId}-${sourceVersion}`,
    available: true,
    levelsPassed: ['L1', 'L2'],
    durationMs: 40,
    hostEvidenceCount: 0,
    logs: [],
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    report: {
      version: 2,
      mode: 'search',
      traceId: `trace-${sourceId}-${sourceVersion}`,
      ruleDigest: sourceVersion,
      inputDigest: 'b'.repeat(64),
      steps: [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 20 },
        { level: 'L2', requested: true, executed: true, status: 'pass', durationMs: 20 },
      ],
    },
  };
}

interface PendingCheck {
  readonly source: BookSource;
  readonly context: SourceCheckRunContext;
  readonly resolve: (outcome?: SourceCheckOutcome) => void;
  readonly reject: (error: Error) => void;
}

function createControlledRunner(options: { failOnRunCompleted?: string } = {}): {
  runner: SourceCheckRunner;
  pending: PendingCheck[];
  startedIds: string[];
} {
  const pending: PendingCheck[] = [];
  const startedIds: string[] = [];
  const runner: SourceCheckRunner = {
    checkSource: (source, _options, context): Promise<SourceCheckOutcome | undefined> =>
      new Promise<SourceCheckOutcome | undefined>((resolve, reject): void => {
        startedIds.push(source.sourceId);
        pending.push({ source, context, resolve, reject });
      }),
    onRunCompleted: options.failOnRunCompleted === undefined
      ? undefined
      : (): void => {
        throw new Error(options.failOnRunCompleted);
      },
  };
  return { runner, pending, startedIds };
}

async function waitForPending(
  pending: PendingCheck[],
  sourceId: string,
  count: number = 1,
): Promise<PendingCheck> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const matches = pending.filter((entry) => entry.source.sourceId === sourceId);
    if (matches.length >= count) return matches[count - 1];
    await setImmediate();
  }
  throw new Error(`check for ${sourceId} #${count} was not dispatched`);
}

test('WB06 updateSources preserves failed run disposition and runError across live source updates while targets survive', async () => {
  const a = makeSource('https://wb06-fail-a.example/', 'FailA');
  const bV1 = makeSource('https://wb06-fail-b.example/', 'FailBV1', true, 'v1');
  const bV2 = makeSource('https://wb06-fail-b.example/', 'FailBV2', true, 'v2');
  const ctrl = createControlledRunner({ failOnRunCompleted: 'source.list failed after check' });
  const session = new SourceCheckSession({ runner: ctrl.runner });

  session.open([a.sourceId, bV1.sourceId], [a, bV1]);
  session.attachView();
  const run = session.start();
  const dA = await waitForPending(ctrl.pending, a.sourceId);
  const dB = await waitForPending(ctrl.pending, bV1.sourceId);
  dA.resolve(passOutcome(a.sourceId));
  dB.resolve(passOutcome(bV1.sourceId));
  await run;

  const failed = session.snapshot();
  assert.equal(failed.runError, 'source.list failed after check');
  assert.equal(failed.lastRunDisposition, 'failed');
  assert.equal(failed.summary.done, 2);
  assert.equal(failed.summary.passed, 2);

  // Live update drops B's outcome through a version drift, but A still survives with its outcome.
  session.updateSources([a, bV2]);
  const afterVersionDrift = session.snapshot();
  assert.equal(afterVersionDrift.items.length, 2);
  assert.equal(afterVersionDrift.items[0].outcome?.traceId, passOutcome(a.sourceId).traceId);
  assert.equal(afterVersionDrift.items[1].outcome, undefined);
  assert.equal(afterVersionDrift.runError, 'source.list failed after check');
  assert.equal(afterVersionDrift.lastRunDisposition, 'failed');

  // Deleting the now-inactive B still leaves surviving A with an outcome: runError must not be cleared.
  session.updateSources([a]);
  const afterDelete = session.snapshot();
  assert.equal(afterDelete.items.length, 1);
  assert.equal(afterDelete.items[0].outcome?.traceId, passOutcome(a.sourceId).traceId);
  assert.equal(afterDelete.runError, 'source.list failed after check');
  assert.equal(afterDelete.lastRunDisposition, 'failed');
});

test('WB06 updateSources preserves explicit user_stop while targets survive and resets only on explicit reopen or full clear', async () => {
  const a = makeSource('https://wb06-stop-a.example/', 'StopA');
  const b = makeSource('https://wb06-stop-b.example/', 'StopB');

  const liveCtrl = createControlledRunner();
  const liveSession = new SourceCheckSession({ runner: liveCtrl.runner });
  liveSession.open([a.sourceId, b.sourceId], [a, b]);
  liveSession.attachView();
  const liveRun = liveSession.start();
  const liveA = await waitForPending(liveCtrl.pending, a.sourceId);
  const liveB = await waitForPending(liveCtrl.pending, b.sourceId);
  liveSession.stop();
  assert.equal(liveSession.snapshot().lastRunDisposition, 'stopped');
  assert.equal(liveSession.snapshot().lastStopReason, 'user_stop');

  // B is dropped by a live update; A survives fresh and inactive. The explicit stop must survive.
  liveSession.updateSources([a]);
  const afterLiveUpdate = liveSession.snapshot();
  assert.equal(afterLiveUpdate.items.length, 1);
  assert.equal(afterLiveUpdate.items[0].active, false);
  assert.equal(afterLiveUpdate.items[0].outcome, undefined);
  assert.equal(afterLiveUpdate.lastRunDisposition, 'stopped');
  assert.equal(afterLiveUpdate.lastStopReason, 'user_stop');
  assert.equal(afterLiveUpdate.runError, '');
  liveA.resolve(passOutcome(a.sourceId));
  liveB.resolve(passOutcome(b.sourceId));
  await liveRun;

  // Full clear is the only live-update path that falls back to idle.
  liveSession.updateSources([]);
  const cleared = liveSession.snapshot();
  assert.equal(cleared.items.length, 0);
  assert.equal(cleared.lastRunDisposition, 'idle');
  assert.equal(cleared.lastStopReason, undefined);
  assert.equal(cleared.runError, '');

  // Explicit reopen (same checkIds) may reset when all surviving items are fresh.
  const reopenCtrl = createControlledRunner();
  const reopenSession = new SourceCheckSession({ runner: reopenCtrl.runner });
  reopenSession.open([a.sourceId, b.sourceId], [a, b]);
  reopenSession.attachView();
  const reopenRun = reopenSession.start();
  const reopenA = await waitForPending(reopenCtrl.pending, a.sourceId);
  const reopenB = await waitForPending(reopenCtrl.pending, b.sourceId);
  reopenSession.stop();
  const reopened = reopenSession.open([a.sourceId, b.sourceId], [a]);
  assert.equal(reopened.items.length, 1);
  assert.equal(reopened.lastRunDisposition, 'idle');
  assert.equal(reopened.lastStopReason, undefined);
  assert.equal(reopened.runError, '');
  reopenA.resolve(passOutcome(a.sourceId));
  reopenB.resolve(passOutcome(b.sourceId));
  await reopenRun;
});

test('WB06 explicit reopen never pairs a failed disposition with an empty runError while outcomes survive', async () => {
  const a = makeSource('https://wb06-reopen-a.example/', 'ReopenA');
  const b = makeSource('https://wb06-reopen-b.example/', 'ReopenB');
  const ctrl = createControlledRunner({ failOnRunCompleted: 'source.list failed after check' });
  const session = new SourceCheckSession({ runner: ctrl.runner });

  session.open([a.sourceId, b.sourceId], [a, b]);
  session.attachView();
  const run = session.start();
  const dA = await waitForPending(ctrl.pending, a.sourceId);
  const dB = await waitForPending(ctrl.pending, b.sourceId);
  dA.resolve(passOutcome(a.sourceId));
  dB.resolve(passOutcome(b.sourceId));
  await run;
  assert.equal(session.snapshot().runError, 'source.list failed after check');
  assert.equal(session.snapshot().lastRunDisposition, 'failed');

  // Same-key reopen without any target change keeps run-level facts untouched.
  const unchanged = session.open([a.sourceId, b.sourceId], [a, b]);
  assert.equal(unchanged.runError, 'source.list failed after check');
  assert.equal(unchanged.lastRunDisposition, 'failed');

  // Same-key reopen that drops inactive B still leaves surviving A with an outcome.
  const dropped = session.open([a.sourceId, b.sourceId], [a]);
  assert.equal(dropped.items.length, 1);
  assert.equal(dropped.items[0].outcome?.traceId, passOutcome(a.sourceId).traceId);
  assert.equal(dropped.runError, 'source.list failed after check');
  assert.equal(dropped.lastRunDisposition, 'failed');
});
