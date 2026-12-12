import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookSource, SourceCheckOutcome } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  buildSourceCheckSheetRows,
  classifySourceCheckItem,
  formatSourceCheckDuration,
  initCheckItems,
  mergeCheckItemsWithSources,
  resolveSourceCheckKeyword,
  runSourceCheckBatch,
  SOURCE_CHECK_BATCH_CONCURRENCY,
  SOURCE_CHECK_DEPTH_LEVELS,
  sourceCheckConfigSummary,
  sourceCheckLevelsForDepth,
  sourceCheckSheetRowChanged,
  sourceCheckSheetRowKey,
  summarizeSourceCheckItems,
  type SourceCheckItemState,
} from '../../entry/src/main/ets/features/source/application/SourceCheckSession.ts';

function makeSource(id: string, name: string, enabled: boolean = true): BookSource {
  return {
    sourceId: id,
    name,
    baseUrl: id,
    enabled,
    enabledExplore: true,
    category: 'novel',
  };
}

function makeOutcome(
  sourceId: string,
  available: boolean,
  steps: NonNullable<SourceCheckOutcome['report']>['steps'],
  logs: SourceCheckOutcome['logs'] = [],
  failureReason?: string,
): SourceCheckOutcome {
  return {
    sourceId,
    traceId: 'trace-' + sourceId,
    available,
    levelsPassed: steps.filter((s) => s.status === 'pass').map((s) => s.level),
    failureReason,
    durationMs: steps.reduce((sum, s) => sum + s.durationMs, 0) || 120,
    hostEvidenceCount: 0,
    logs,
    mode: 'search',
    requestedLevels: steps.filter((s) => s.requested).map((s) => s.level),
    report: {
      version: 2,
      mode: 'search',
      traceId: 'trace-' + sourceId,
      ruleDigest: 'a'.repeat(64),
      inputDigest: 'b'.repeat(64),
      steps,
    },
  };
}

test('5-tier check depths, keyword presets, and duration formatting stay consistent', () => {
  assert.equal(SOURCE_CHECK_DEPTH_LEVELS.length, 5);
  assert.deepEqual(sourceCheckLevelsForDepth(0), ['L1']);
  assert.deepEqual(sourceCheckLevelsForDepth(2), ['L1', 'L2', 'L3']);
  assert.deepEqual(sourceCheckLevelsForDepth(4), ['L1', 'L2', 'L3', 'L4', 'L5']);
  assert.deepEqual(sourceCheckLevelsForDepth(99), ['L1', 'L2', 'L3', 'L4', 'L5']);

  assert.equal(resolveSourceCheckKeyword('默认'), '');
  assert.equal(resolveSourceCheckKeyword('  斗破  '), '斗破');
  assert.equal(sourceCheckConfigSummary('search', 1, '默认'), '搜索 · L1–L2 · 默认关键词');
  assert.equal(sourceCheckConfigSummary('explore', 4, '斗破'), '发现 · L1–L5');
  assert.equal(formatSourceCheckDuration(320), '320ms');
  assert.equal(formatSourceCheckDuration(1540), '1.5s');
});

test('structured failure classification distinguishes incomplete, network, auth, and rule failures and recomputes disable eligibility', () => {
  const sPass = makeSource('https://pass.example/', 'Pass');
  const sNetwork = makeSource('https://net.example/', 'Net');
  const sAuth = makeSource('https://auth.example/', 'Auth');
  const sRule = makeSource('https://rule.example/', 'Rule');
  const sIncomplete = makeSource('https://inc.example/', 'Incomplete');
  const sCancelled = makeSource('https://cancel.example/', 'Cancelled');
  const sRuleDisabled = makeSource('https://disabled.example/', 'RuleDisabled', false);

  const items: SourceCheckItemState[] = [
    {
      source: sPass,
      active: false,
      outcome: makeOutcome(sPass.sourceId, true, [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 20 },
        { level: 'L2', requested: true, executed: true, status: 'pass', durationMs: 200 },
      ]),
    },
    {
      source: sNetwork,
      active: false,
      outcome: makeOutcome(sNetwork.sourceId, false, [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
        { level: 'L2', requested: true, executed: true, status: 'fail', durationMs: 3000, reason: 'network' },
      ], [], '请求超时'),
    },
    {
      source: sAuth,
      active: false,
      outcome: makeOutcome(sAuth.sourceId, false, [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
        { level: 'L2', requested: true, executed: true, status: 'blocked', durationMs: 50, reason: 'auth' },
      ]),
    },
    {
      source: sRule,
      active: false,
      outcome: makeOutcome(sRule.sourceId, false, [
        { level: 'L1', requested: true, executed: true, status: 'fail', durationMs: 5, reason: 'rule_syntax' },
      ]),
    },
    {
      source: sIncomplete,
      active: false,
      error: '未取得有效检测报告',
    },
    {
      source: sCancelled,
      active: false,
      outcome: makeOutcome(sCancelled.sourceId, false, [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 5 },
        { level: 'L2', requested: true, executed: false, status: 'cancelled', durationMs: 0 },
      ]),
    },
    {
      source: sRuleDisabled,
      active: false,
      outcome: makeOutcome(sRuleDisabled.sourceId, false, [
        { level: 'L1', requested: true, executed: true, status: 'fail', durationMs: 5, reason: 'parse' },
      ]),
    },
  ];

  assert.equal(classifySourceCheckItem(items[0]), 'passed');
  assert.equal(classifySourceCheckItem(items[1]), 'network');
  assert.equal(classifySourceCheckItem(items[2]), 'auth');
  assert.equal(classifySourceCheckItem(items[3]), 'rule');
  assert.equal(classifySourceCheckItem(items[4]), 'incomplete');
  assert.equal(classifySourceCheckItem(items[5]), 'incomplete');

  const summary = summarizeSourceCheckItems(items);
  assert.equal(summary.total, 7);
  assert.equal(summary.done, 7);
  assert.equal(summary.passed, 1);
  assert.equal(summary.failed, 6);
  assert.equal(summary.network, 1);
  assert.equal(summary.auth, 1);
  assert.equal(summary.rule, 2);
  assert.equal(summary.incomplete, 2);
  // Incomplete items are never eligible for batch disable; already-disabled sources are excluded.
  assert.deepEqual(summary.recommendedDisableIds, [sRule.sourceId]);
  assert.deepEqual(summary.allFailedEnabledIds, [sNetwork.sourceId, sAuth.sourceId, sRule.sourceId]);
  assert.deepEqual(summary.recheckIds, [
    sNetwork.sourceId,
    sAuth.sourceId,
    sRule.sourceId,
    sIncomplete.sourceId,
    sCancelled.sourceId,
    sRuleDisabled.sourceId,
  ]);

  // If the rule source passes after single-item recheck, its disable eligibility drops immediately.
  const rechecked = items.slice();
  rechecked[3] = {
    source: sRule,
    active: false,
    outcome: makeOutcome(sRule.sourceId, true, [
      { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
    ]),
  };
  const afterRecheck = summarizeSourceCheckItems(rechecked);
  assert.deepEqual(afterRecheck.recommendedDisableIds, []);
  assert.equal(afterRecheck.passed, 2);
});

test('single-source flat row projection renders 5-tier steps, fail · network detail, and flat virtualized logs', () => {
  const src = makeSource('https://v9-import.reader-journeys.invalid', 'ReaderJourneyImportV9');
  const outcome = makeOutcome(
    src.sourceId,
    false,
    [
      { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 12 },
      { level: 'L2', requested: true, executed: true, status: 'fail', durationMs: 40, reason: 'network' },
      { level: 'L3', requested: false, executed: false, status: 'not_requested', durationMs: 0 },
    ],
    [{ state: -1, message: 'L2 GET https://v9-import.reader-journeys.invalid → PUBLIC_FIXTURE_NETWORK_DISABLED', timestampMs: 100 }],
  );

  const runningRows = buildSourceCheckSheetRows({
    batch: false,
    items: [{ source: src, active: true }],
    mode: 'search',
    requestedLevels: ['L1', 'L2', 'L3'],
    filter: 'all',
    expandedId: '',
    logsExpandedId: '',
    currentStage: 'L2',
  });
  assert.equal(runningRows.filter((r) => r.kind === 'step').map((r) => r.status).join(','), 'pass,running,pending');

  const doneRows = buildSourceCheckSheetRows({
    batch: false,
    items: [{ source: src, outcome, active: false }],
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    filter: 'all',
    expandedId: '',
    logsExpandedId: '',
    currentStage: '',
  });
  const stepDetails = doneRows.filter((r) => r.kind === 'step').map((r) => r.detail);
  assert.ok(stepDetails.includes('fail · network'));
  const logRows = doneRows.filter((r) => r.kind === 'log');
  assert.equal(logRows.length, 1);
  assert.match(logRows[0].title, /PUBLIC_FIXTURE_NETWORK_DISABLED$/);
  assert.equal(doneRows.some((r) => r.kind === 'actions'), true);
});

test('batch flat row projection filters results, splices expanded steps/logs, and detects keyed changes', () => {
  const s1 = makeSource('https://one.example/', 'One');
  const s2 = makeSource('https://two.example/', 'Two');
  const items = initCheckItems([s1.sourceId, s2.sourceId], [s1, s2]);
  items[0] = {
    source: s1,
    active: false,
    outcome: makeOutcome(s1.sourceId, true, [
      { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 15 },
    ]),
  };
  items[1] = {
    source: s2,
    active: false,
    outcome: makeOutcome(
      s2.sourceId,
      false,
      [{ level: 'L1', requested: true, executed: true, status: 'fail', durationMs: 80, reason: 'network' }],
      [
        { state: 1, message: 'log line 1', timestampMs: 1 },
        { state: -1, message: 'log line 2', timestampMs: 2 },
      ],
    ),
  };

  const failOnly = buildSourceCheckSheetRows({
    batch: true,
    items,
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    filter: 'fail',
    expandedId: s2.sourceId,
    logsExpandedId: '',
    currentStage: '',
  });
  assert.deepEqual(
    failOnly.map((r) => r.kind),
    ['summary', 'step', 'log-toggle', 'actions'],
  );

  const withLogs = buildSourceCheckSheetRows({
    batch: true,
    items,
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    filter: 'fail',
    expandedId: s2.sourceId,
    logsExpandedId: s2.sourceId,
    currentStage: '',
  });
  assert.deepEqual(
    withLogs.map((r) => r.kind),
    ['summary', 'step', 'log-toggle', 'log', 'log', 'actions'],
  );
  assert.equal(sourceCheckSheetRowKey(withLogs[0]), 'batch-summary:https://two.example/');
  assert.equal(sourceCheckSheetRowChanged(failOnly[2], withLogs[2]), true);
  assert.deepEqual(sourceCheckLevelsForDepth(Number.NaN), ['L1', 'L2']);

  const darkRows = buildSourceCheckSheetRows({
    batch: true,
    items,
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    filter: 'fail',
    expandedId: s2.sourceId,
    logsExpandedId: '',
    currentStage: '',
    scheme: 'night',
    actionBusy: true,
  });
  const idleAction = failOnly.find((r) => r.kind === 'actions')!;
  const busyDarkAction = darkRows.find((r) => r.kind === 'actions')!;
  assert.equal(sourceCheckSheetRowChanged(idleAction, busyDarkAction), true);

  const merged = mergeCheckItemsWithSources(items, [{ ...s1 }, { ...s2, enabled: false }]);
  assert.equal(merged[1].source.enabled, false);
  assert.equal(merged[1].outcome?.traceId, items[1].outcome?.traceId);
});

test('runSourceCheckBatch caps concurrency, isolates single-source errors, and honors cancellation', async () => {
  const sources = ['a', 'b', 'c', 'd'].map((id) => makeSource(`https://${id}.example/`, id));
  let inFlight = 0;
  let maxInFlight = 0;
  const started: string[] = [];
  const finished: Array<{ id: string; ok: boolean; error?: string }> = [];

  await runSourceCheckBatch(
    sources,
    SOURCE_CHECK_BATCH_CONCURRENCY,
    () => true,
    async (source) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight -= 1;
      if (source.sourceId === 'https://b.example/') {
        throw new Error('boom on b');
      }
      return makeOutcome(source.sourceId, true, [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
      ]);
    },
    (id) => started.push(id),
    (source, outcome, error) => finished.push({ id: source.sourceId, ok: outcome?.available === true, error }),
  );

  assert.equal(maxInFlight, 2);
  assert.equal(started.length, 4);
  assert.equal(finished.length, 4);
  assert.deepEqual(
    finished.find((f) => f.id === 'https://b.example/'),
    { id: 'https://b.example/', ok: false, error: 'boom on b' },
  );
  assert.equal(finished.filter((f) => f.ok).length, 3);

  let active = true;
  const cancelledStarted: string[] = [];
  const cancelledFinished: string[] = [];
  await runSourceCheckBatch(
    sources,
    SOURCE_CHECK_BATCH_CONCURRENCY,
    () => active,
    async (source) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      active = false;
      return makeOutcome(source.sourceId, true, [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
      ]);
    },
    (id) => cancelledStarted.push(id),
    (source) => cancelledFinished.push(source.sourceId),
  );
  assert.deepEqual(cancelledStarted, ['https://a.example/', 'https://b.example/']);
  assert.deepEqual(cancelledFinished, []);
});
