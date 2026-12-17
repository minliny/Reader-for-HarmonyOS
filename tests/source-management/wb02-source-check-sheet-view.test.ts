import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import type { BookSource, SourceCheckOutcome } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  emptySourceCheckSheetView,
  projectSourceCheckSheetView,
  resolveSourceCheckEmptyState,
  SourceCheckSession,
  type SourceCheckRunContext,
  type SourceCheckRunner,
  type SourceCheckSessionSnapshot,
  sourceCheckFailureBreakdownText,
  type SourceCheckItemState,
} from '../../entry/src/main/ets/features/source/application/SourceCheckSession.ts';

function makeSource(
  id: string,
  name: string,
  enabled: boolean = true,
  sourceVersion: string = 'a'.repeat(64),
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

function makeOutcome(
  sourceId: string,
  available: boolean,
  steps: NonNullable<SourceCheckOutcome['report']>['steps'],
  failureReason?: string,
  sourceVersion: string = 'a'.repeat(64),
): SourceCheckOutcome {
  return {
    sourceId,
    traceId: `trace-${sourceId}`,
    available,
    levelsPassed: steps.filter((step) => step.status === 'pass').map((step) => step.level),
    failureReason,
    durationMs: steps.reduce((sum, step) => sum + step.durationMs, 0) || 120,
    hostEvidenceCount: 0,
    logs: [],
    mode: 'search',
    requestedLevels: steps.filter((step) => step.requested).map((step) => step.level),
    report: {
      version: 2,
      mode: 'search',
      traceId: `trace-${sourceId}`,
      ruleDigest: sourceVersion,
      inputDigest: 'b'.repeat(64),
      steps,
    },
  };
}

function passOutcome(sourceId: string, sourceVersion: string = 'a'.repeat(64)): SourceCheckOutcome {
  return makeOutcome(sourceId, true, [
    { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 20 },
    { level: 'L2', requested: true, executed: true, status: 'pass', durationMs: 20 },
  ], undefined, sourceVersion);
}

function ruleFailureOutcome(sourceId: string, sourceVersion: string = 'a'.repeat(64)): SourceCheckOutcome {
  return makeOutcome(sourceId, false, [
    { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 20 },
    { level: 'L2', requested: true, executed: true, status: 'fail', reason: 'missing_rule', durationMs: 20 },
  ], 'L2: missing search rule', sourceVersion);
}

interface PendingCheck {
  readonly source: BookSource;
  readonly context: SourceCheckRunContext;
  readonly resolve: (outcome?: SourceCheckOutcome) => void;
  readonly reject: (error: Error) => void;
}

function createControlledRunner(): { runner: SourceCheckRunner; pending: PendingCheck[]; startedIds: string[] } {
  const pending: PendingCheck[] = [];
  const startedIds: string[] = [];
  const runner: SourceCheckRunner = {
    checkSource: (source, _options, context): Promise<SourceCheckOutcome | undefined> =>
      new Promise<SourceCheckOutcome | undefined>((resolve, reject): void => {
        startedIds.push(source.sourceId);
        pending.push({ source, context, resolve, reject });
      }),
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

test('WB02 sheet view projection stays consistent with the session snapshot across single, batch, filter and config states', async () => {
  const a = makeSource('https://view-a.example/', 'ViewA');
  const b = makeSource('https://view-b.example/', 'ViewB');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  assert.deepEqual(projectSourceCheckSheetView(session.snapshot()), emptySourceCheckSheetView());

  session.open([a.sourceId], [a]);
  session.attachView();
  const idleSingle = session.snapshot();
  const idleSingleView = projectSourceCheckSheetView(idleSingle);
  assert.equal(idleSingleView.batchMode, false);
  assert.equal(idleSingleView.visibleRowCount, 3);
  assert.equal(idleSingleView.headerAccessoryText, '');
  assert.equal(idleSingleView.configEditable, true);
  assert.equal(idleSingleView.hasCustomConfig, false);
  assert.deepEqual(idleSingleView.footerState, idleSingle.footerState);
  assert.deepEqual(idleSingleView.summary, idleSingle.summary);
  assert.deepEqual(
    idleSingleView.emptyState,
    resolveSourceCheckEmptyState(idleSingle.view.filter, idleSingle.summary, idleSingle.running, idleSingle.recheckingId),
  );
  assert.equal(idleSingleView.failureBreakdownText, sourceCheckFailureBreakdownText(idleSingle.summary));

  session.setConfig({ mode: 'explore', depthIndex: 2, keyword: '斗破' });
  const customView = projectSourceCheckSheetView(session.snapshot());
  assert.equal(customView.mode, 'explore');
  assert.equal(customView.depthIndex, 2);
  assert.equal(customView.keyword, '斗破');
  assert.equal(customView.hasCustomConfig, true);
  assert.equal(customView.configEditable, true);

  const singleRun = session.start();
  const singleDispatch = await waitForPending(ctrl.pending, a.sourceId);
  const runningSingleView = projectSourceCheckSheetView(session.snapshot());
  assert.equal(runningSingleView.running, true);
  assert.equal(runningSingleView.configEditable, false);
  assert.equal(runningSingleView.headerAccessoryText, '检测中');
  singleDispatch.resolve(passOutcome(a.sourceId));
  await singleRun;
  const doneSingle = session.snapshot();
  const doneSingleView = projectSourceCheckSheetView(doneSingle);
  assert.equal(doneSingleView.running, false);
  assert.equal(doneSingleView.configEditable, true);
  assert.equal(doneSingleView.headerAccessoryText, doneSingle.rows[0]?.durationText ?? '');
  assert.ok(doneSingleView.headerAccessoryText.length > 0);

  session.setFilter('fail');
  const emptyFiltered = session.snapshot();
  const emptyFilteredView = projectSourceCheckSheetView(emptyFiltered);
  assert.equal(emptyFilteredView.filter, 'fail');
  assert.equal(emptyFilteredView.visibleRowCount, emptyFiltered.rows.length);
  assert.equal(emptyFiltered.rows.length, 5);
  assert.deepEqual(
    emptyFilteredView.emptyState,
    resolveSourceCheckEmptyState('fail', emptyFiltered.summary, emptyFiltered.running, emptyFiltered.recheckingId),
  );

  session.open([a.sourceId, b.sourceId], [a, b]);
  const idleBatch = session.snapshot();
  const idleBatchView = projectSourceCheckSheetView(idleBatch);
  assert.equal(idleBatchView.batchMode, true);
  assert.equal(idleBatchView.visibleRowCount, 2);
  assert.equal(idleBatchView.headerAccessoryText, `0/${idleBatch.summary.total}`);

  const batchRun = session.start();
  const dispatchA = await waitForPending(ctrl.pending, a.sourceId, 2);
  const dispatchB = await waitForPending(ctrl.pending, b.sourceId, 1);
  dispatchA.resolve(ruleFailureOutcome(a.sourceId));
  await setImmediate();
  const partialView = projectSourceCheckSheetView(session.snapshot());
  assert.equal(partialView.running, true);
  assert.equal(partialView.headerAccessoryText, `1/${partialView.summary.total}`);
  assert.equal(partialView.configEditable, false);
  assert.equal(partialView.failureBreakdownText, sourceCheckFailureBreakdownText(session.snapshot().summary));
  dispatchB.resolve(passOutcome(b.sourceId));
  await batchRun;
  const doneBatch = session.snapshot();
  const doneBatchView = projectSourceCheckSheetView(doneBatch);
  assert.equal(doneBatchView.running, false);
  assert.equal(doneBatchView.summary.failed, 1);
  assert.equal(doneBatchView.failureBreakdownText.length > 0, true);
  assert.deepEqual(doneBatchView.footerState, doneBatch.footerState);
  assert.equal(doneBatchView.configEditable, true);
  assert.deepEqual(doneBatchView.summary.recommendedDisableIds, [a.sourceId]);
});

test('WB02 updateSources restores a missing target and re-imported single source without reopening the session', async () => {
  const sV1 = makeSource('https://wb02-reimport.example/', 'ReimportV1', true, 'v1');
  const sV2 = makeSource('https://wb02-reimport.example/', 'ReimportV2', true, 'v2');
  const other = makeSource('https://wb02-other.example/', 'Other');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  session.open([sV1.sourceId, other.sourceId], [other]);
  assert.deepEqual(session.snapshot().items.map((item) => item.source.sourceId), [other.sourceId]);
  session.updateSources([sV1, other]);
  const restoredTarget = session.snapshot();
  assert.deepEqual(restoredTarget.items.map((item) => item.source.sourceId), [sV1.sourceId, other.sourceId]);
  assert.equal(restoredTarget.items[0].outcome, undefined);
  assert.equal(restoredTarget.items[0].error, undefined);

  session.open([sV1.sourceId], [sV1]);
  session.attachView();
  const firstRun = session.start();
  const firstDispatch = await waitForPending(ctrl.pending, sV1.sourceId);
  firstDispatch.resolve(ruleFailureOutcome(sV1.sourceId, 'v1'));
  await firstRun;
  assert.deepEqual(session.snapshot().summary.recommendedDisableIds, [sV1.sourceId]);

  session.updateSources([]);
  assert.equal(session.snapshot().items.length, 0);
  const emptyView = projectSourceCheckSheetView(session.snapshot());
  assert.equal(emptyView.visibleRowCount, 0);
  assert.equal(session.snapshot().lastRunDisposition, 'idle');

  session.updateSources([sV2]);
  const reimported = session.snapshot();
  assert.equal(reimported.items.length, 1);
  assert.equal(reimported.items[0].source.sourceVersion, 'v2');
  assert.equal(reimported.items[0].source.name, 'ReimportV2');
  assert.equal(reimported.items[0].outcome, undefined);
  assert.equal(reimported.items[0].error, undefined);
  assert.equal(reimported.items[0].active, false);
  assert.deepEqual(reimported.summary.recommendedDisableIds, []);
  assert.equal(reimported.lastRunDisposition, 'idle');

  const secondRun = session.start();
  const secondDispatch = await waitForPending(ctrl.pending, sV1.sourceId, 2);
  assert.equal(secondDispatch.source.sourceVersion, 'v2');
  secondDispatch.resolve(passOutcome(sV1.sourceId, 'v2'));
  await secondRun;
  assert.equal(session.snapshot().summary.passed, 1);
});

test('WB02 updateSources fences a late result across delete and re-import of the same ID', async () => {
  const sV1 = makeSource('https://wb02-fence.example/', 'FenceV1', true, 'v1');
  const sV2 = makeSource('https://wb02-fence.example/', 'FenceV2', true, 'v2');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  session.open([sV1.sourceId], [sV1]);
  session.attachView();
  const run = session.start();
  const staleDispatch = await waitForPending(ctrl.pending, sV1.sourceId);
  session.updateSources([]);
  session.updateSources([sV2]);
  assert.equal(staleDispatch.context.isCurrent(), false);

  staleDispatch.resolve(passOutcome(sV1.sourceId, 'v1'));
  await run;
  const after = session.snapshot();
  assert.equal(after.items.length, 1);
  assert.equal(after.items[0].source.sourceVersion, 'v2');
  assert.equal(after.items[0].outcome, undefined);
  assert.equal(after.items[0].error, undefined);
  assert.equal(after.items[0].active, false);
  assert.equal(after.runError, '');
  assert.equal(after.running, false);

  const retry = session.start();
  const freshDispatch = await waitForPending(ctrl.pending, sV1.sourceId, 2);
  assert.equal(freshDispatch.context.isCurrent(), true);
  freshDispatch.resolve(passOutcome(sV1.sourceId, 'v2'));
  await retry;
  assert.equal(session.snapshot().summary.passed, 1);
});

test('WB02 retired session snapshot clears the sheet view and a successor session projects the reopened sheet', () => {
  const a = makeSource('https://wb02-retire.example/', 'RetireA');
  const b = makeSource('https://wb02-retire-b.example/', 'RetireB');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  const observed: Array<{ retired: boolean; rows: number; running: boolean }> = [];
  const listener = (snap: SourceCheckSessionSnapshot): void => {
    const view = projectSourceCheckSheetView(snap);
    observed.push({ retired: snap.retired, rows: view.visibleRowCount, running: view.running });
  };

  session.open([a.sourceId, b.sourceId], [a, b]);
  session.attachView(listener);
  assert.equal(observed.at(-1)?.rows, 2);
  session.setFilter('pass');
  assert.equal(observed.at(-1)?.rows, 0);

  session.retire('retired');
  assert.equal(observed.at(-1)?.retired, true);
  assert.equal(observed.at(-1)?.rows, 0);
  assert.equal(observed.at(-1)?.running, false);
  const retiredView = projectSourceCheckSheetView(session.snapshot());
  assert.equal(retiredView.visibleRowCount, 0);
  assert.equal(retiredView.batchMode, false);
  assert.equal(retiredView.filter, 'all');
  assert.equal(retiredView.emptyState.title, emptySourceCheckSheetView().emptyState.title);

  const countAfterRetire = observed.length;
  session.open([a.sourceId, b.sourceId], [a, b]);
  session.setFilter('fail');
  assert.equal(observed.length, countAfterRetire);

  const successor = new SourceCheckSession({ runner: ctrl.runner });
  successor.open([a.sourceId, b.sourceId], [a, b]);
  successor.attachView(listener);
  const reopened = successor.snapshot();
  const reopenedView = projectSourceCheckSheetView(reopened);
  assert.equal(observed.length, countAfterRetire + 1);
  assert.equal(observed.at(-1)?.retired, false);
  assert.equal(observed.at(-1)?.rows, 2);
  assert.equal(reopenedView.batchMode, true);
  assert.equal(reopenedView.filter, 'all');
  assert.equal(reopenedView.visibleRowCount, 2);
  assert.deepEqual(
    reopenedView.emptyState,
    resolveSourceCheckEmptyState(reopened.view.filter, reopened.summary, reopened.running, reopened.recheckingId),
  );
});

test('WB02 explicit stop freezes the sheet view and fences late results after stop', async () => {
  const a = makeSource('https://wb02-stop-a.example/', 'StopA');
  const b = makeSource('https://wb02-stop-b.example/', 'StopB');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open([a.sourceId, b.sourceId], [a, b]);
  session.attachView();
  const run = session.start();
  const dispatchA = await waitForPending(ctrl.pending, a.sourceId);
  const dispatchB = await waitForPending(ctrl.pending, b.sourceId);
  dispatchA.resolve(passOutcome(a.sourceId));
  await setImmediate();
  const runningView = projectSourceCheckSheetView(session.snapshot());
  assert.equal(runningView.running, true);
  assert.equal(runningView.headerAccessoryText, `1/${runningView.summary.total}`);
  assert.equal(runningView.configEditable, false);

  session.stop();
  const stopped = session.snapshot();
  const stoppedView = projectSourceCheckSheetView(stopped);
  assert.equal(stoppedView.running, false);
  assert.equal(stoppedView.configEditable, true);
  assert.equal(stoppedView.summary.done, 1);
  assert.equal(stoppedView.summary.passed, 1);
  assert.equal(stoppedView.visibleRowCount, 2);
  assert.equal(stoppedView.headerAccessoryText, `1/${stoppedView.summary.total}`);
  assert.equal(stoppedView.footerState.phase, 'done');
  assert.equal(stoppedView.footerState.primaryLabel, '重新检测');
  assert.equal(dispatchB.context.isCurrent(), false);

  dispatchB.resolve(passOutcome(b.sourceId));
  await run;
  const afterLate = session.snapshot();
  const afterLateView = projectSourceCheckSheetView(afterLate);
  assert.equal(afterLateView.running, false);
  assert.equal(afterLateView.summary.done, 1);
  assert.equal(afterLateView.summary.passed, 1);
  assert.equal(afterLateView.visibleRowCount, 2);
  assert.equal(afterLateView.headerAccessoryText, `1/${afterLateView.summary.total}`);
  assert.equal(afterLateView.footerState.primaryLabel, '重新检测');
  assert.equal(afterLate.runError, '');
});

test('WB02 recheckOne keeps config locked through the projection while the single recheck is in flight', async () => {
  const a = makeSource('https://wb02-recheck.example/', 'RecheckA');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open([a.sourceId], [a]);
  session.attachView();
  const run = session.start();
  const first = await waitForPending(ctrl.pending, a.sourceId);
  first.resolve(passOutcome(a.sourceId));
  await run;

  const recheck = session.recheckOne(a.sourceId);
  const recheckDispatch = await waitForPending(ctrl.pending, a.sourceId, 2);
  const recheckingView = projectSourceCheckSheetView(session.snapshot());
  assert.equal(recheckingView.recheckingId, a.sourceId);
  assert.equal(recheckingView.running, false);
  assert.equal(recheckingView.configEditable, false);
  const items: SourceCheckItemState[] = session.snapshot().items;
  assert.equal(items[0]?.active, true);

  recheckDispatch.resolve(passOutcome(a.sourceId));
  await recheck;
  const doneView = projectSourceCheckSheetView(session.snapshot());
  assert.equal(doneView.recheckingId, '');
  assert.equal(doneView.configEditable, true);
  assert.equal(doneView.running, false);
});
