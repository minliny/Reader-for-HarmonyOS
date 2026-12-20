import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { parseReaderCoreEvent, ReaderCoreRequestError } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { projectSourceCatalog, sourceCheckTone, sourceStatusCounts } from '../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts';
import type { BookSource, SourceCheckOutcome } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  applyCheckItemResult,
  buildSourceCheckSheetRows,
  classifySourceCheckItem,
  classifySourceCheckOutcome,
  collectDisableExpectedVersions,
  formatSourceCheckDuration,
  initCheckItems,
  isCheckOutcomeCurrent,
  mergeCheckItemsWithSources,
  resolveSourceCheckEmptyState,
  resolveSourceCheckKeyword,
  runSourceCheckBatch,
  SOURCE_CHECK_BATCH_CONCURRENCY,
  SOURCE_CHECK_DEPTH_LEVELS,
  SourceCheckSession,
  type SourceCheckRunContext,
  type SourceCheckRunOptions,
  type SourceCheckSessionSnapshot,
  sourceCheckConfigSummary,
  sourceCheckFailureCategoryLabel,
  sourceCheckLevelsForDepth,
  sourceCheckSheetRowChanged,
  sourceCheckSheetRowKey,
  summarizeSourceCheckItems,
  type SourceCheckItemState,
} from '../../entry/src/main/ets/features/source/application/SourceCheckSession.ts';
import { sourceCheckRows } from '../../entry/src/main/ets/features/source/application/SourceCheckRows.ts';
import {
  decodeSourceList,
  readSourceCheckResults,
} from '../../entry/src/main/ets/features/source/application/SourceWire.ts';

type CheckStep = NonNullable<SourceCheckOutcome['report']>['steps'][number];

type ReceiptVariant =
  | 'pass'
  | 'network'
  | 'rule'
  | 'cancelled'
  | 'notSupported'
  | 'versionDrift';

function receiptStep(
  level: string,
  status: CheckStep['status'],
  options: { requested?: boolean; executed?: boolean; durationMs?: number; reason?: string } = {},
): CheckStep {
  return {
    level,
    requested: options.requested ?? true,
    executed: options.executed ?? true,
    status,
    durationMs: options.durationMs ?? (options.executed === false ? 0 : 10),
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
  };
}

// Builds a Core-shaped v2 source.check.run receipt and passes it through the
// real SourceWire parser so session/rows tests consume the same outcome
// contract as SourceGateway instead of a hand-authored shortcut.
function syntheticCheckOutcome(
  sourceId: string,
  variant: ReceiptVariant,
  sourceVersion: string = 'a'.repeat(64),
): SourceCheckOutcome {
  const traceId = `trace-${sourceId}-${variant}`;
  const inputDigest = 'b'.repeat(64);
  const optionsDigest = 'c'.repeat(64);
  const selectedLevels = ['L1', 'L2', 'L3', 'L4', 'L5'];
  let steps: CheckStep[];
  let levelsPassed: string[];
  let failureReason: string | undefined;
  let contentKind: string | undefined;
  let log: Record<string, unknown>;
  let available = false;

  if (variant === 'pass') {
    available = true;
    steps = selectedLevels.map((level) => receiptStep(level, 'pass'));
    levelsPassed = selectedLevels.slice();
    log = { state: 1, msg: 'check completed', timestampMs: 1, step: 'search' };
  } else if (variant === 'network') {
    steps = [
      receiptStep('L1', 'pass'),
      receiptStep('L2', 'fail', { reason: 'network', durationMs: 20 }),
      ...['L3', 'L4', 'L5'].map((level) => receiptStep(level, 'blocked', { executed: false })),
    ];
    levelsPassed = ['L1'];
    failureReason = 'L2: host HTTP failed: timeout';
    log = { state: -1, msg: 'L2 timeout', timestampMs: 2, step: 'search', errorKind: 'network' };
  } else if (variant === 'rule') {
    steps = [
      receiptStep('L1', 'pass'),
      receiptStep('L2', 'fail', { reason: 'missing_rule', durationMs: 20 }),
      ...['L3', 'L4', 'L5'].map((level) => receiptStep(level, 'blocked', { executed: false })),
    ];
    levelsPassed = ['L1'];
    failureReason = 'L2: missing search rule';
    log = { state: -1, msg: 'L2 missing rule', timestampMs: 2, step: 'search', errorKind: 'missing_rule' };
  } else if (variant === 'cancelled') {
    steps = [
      receiptStep('L1', 'pass'),
      receiptStep('L2', 'cancelled', { executed: false }),
      ...['L3', 'L4', 'L5'].map((level) => receiptStep(level, 'blocked', { executed: false })),
    ];
    levelsPassed = ['L1'];
    failureReason = 'L2: cancelled';
    log = { state: 1, msg: 'check cancelled', timestampMs: 2, step: 'search' };
  } else if (variant === 'notSupported') {
    steps = [
      ...['L1', 'L2', 'L3', 'L4'].map((level) => receiptStep(level, 'pass')),
      receiptStep('L5', 'not_supported', { reason: 'parse', durationMs: 20 }),
    ];
    levelsPassed = ['L1', 'L2', 'L3', 'L4'];
    failureReason = 'L5: unsupported content kind image; not verified as readable text';
    contentKind = 'image';
    log = { state: -1, msg: 'L5 unsupported', timestampMs: 2, step: 'content', errorKind: 'parse' };
  } else {
    steps = [
      receiptStep('L1', 'pass'),
      receiptStep('L2', 'fail', { reason: 'source_version_changed', durationMs: 20 }),
      ...['L3', 'L4', 'L5'].map((level) => receiptStep(level, 'blocked', { executed: false })),
    ];
    levelsPassed = ['L1'];
    failureReason = 'L2: source version changed';
    log = { state: -1, msg: 'source changed', timestampMs: 2, step: 'search', errorKind: 'source_version_changed' };
  }

  const report: Record<string, unknown> = {
    version: 2,
    mode: 'search',
    traceId,
    ruleDigest: sourceVersion,
    inputDigest,
    executionOptions: { timeoutMs: 180000 },
    executionOptionsDigest: optionsDigest,
    steps,
  };
  if (contentKind !== undefined) report['contentKind'] = contentKind;
  const rawData: Record<string, unknown> = {
    traceId,
    results: [{
      sourceId,
      available,
      levelsPassed,
      ...(failureReason !== undefined ? { failureReason } : {}),
      durationMs: 100,
      report,
      debugLogs: [log],
    }],
  };
  return readSourceCheckResults(rawData, 1, [], [sourceId], 'search', selectedLevels, 180000, 2)[0];
}

// Core always reports L1..L5. Requested levels after the failing one are never
// executed and keep the initial `blocked` status without a reason, matching
// `source_check_report::start` + `source_check_report::record`.
const CORE_LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5'] as const;

function coreSteps(
  failing?: { level: string; status: 'fail' | 'not_supported' | 'cancelled'; reason?: string },
  requestedThrough: string = 'L5',
): CheckStep[] {
  const failIndex = failing === undefined ? CORE_LEVELS.length : CORE_LEVELS.indexOf(failing.level as (typeof CORE_LEVELS)[number]);
  return CORE_LEVELS.map((level, index): CheckStep => {
    if (index > CORE_LEVELS.indexOf(requestedThrough as (typeof CORE_LEVELS)[number])) {
      return { level, requested: false, executed: false, status: 'not_requested', durationMs: 0 };
    }
    if (index < failIndex) {
      return { level, requested: true, executed: true, status: 'pass', durationMs: 20 };
    }
    if (index === failIndex && failing !== undefined) {
      return { level, requested: true, executed: true, status: failing.status, durationMs: 300, reason: failing.reason };
    }
    return { level, requested: true, executed: false, status: 'blocked', durationMs: 0 };
  });
}

/** Core `source_check_run_failure_kind` vocabulary + definite rule reasons. */
type CoreFailureKind = 'network' | 'login' | 'storage' | 'request' | 'rule_syntax' | 'missing_rule' | 'parse_unknown' | 'source_version_changed';

function coreFailureOutcome(sourceId: string, level: string, kind: CoreFailureKind, failureReason: string): SourceCheckOutcome {
  const outcome = makeOutcome(sourceId, false, coreSteps({ level, status: 'fail', reason: kind }), [
    { state: 1, message: 'L1 书源已从持久化存储加载', timestampMs: 12, step: 'import' },
    { state: -1, message: failureReason, timestampMs: 312, step: 'content', errorKind: kind },
  ], failureReason);
  return outcome;
}

function coreNotSupportedOutcome(sourceId: string, contentKind: 'image' | 'url_only'): SourceCheckOutcome {
  const outcome = makeOutcome(sourceId, false, coreSteps({ level: 'L5', status: 'not_supported', reason: 'parse' }), [
    { state: -1, message: `L5: unsupported content kind ${contentKind}; not verified as readable text`, timestampMs: 912, step: 'content', errorKind: 'parse' },
  ], `L5: unsupported content kind ${contentKind}; not verified as readable text`);
  outcome.report!.contentKind = contentKind;
  return outcome;
}

function makeSource(id: string, name: string, enabled: boolean = true, sourceVersion: string | undefined = 'a'.repeat(64)): BookSource {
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
        { level: 'L2', requested: true, executed: true, status: 'fail', durationMs: 50, reason: 'login' },
        { level: 'L3', requested: true, executed: false, status: 'blocked', durationMs: 0 },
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
        { level: 'L1', requested: true, executed: true, status: 'fail', durationMs: 5, reason: 'rule_syntax' },
      ]),
    },
  ];

  assert.equal(classifySourceCheckItem(items[0]), 'passed');
  assert.equal(classifySourceCheckItem(items[1]), 'network');
  assert.equal(classifySourceCheckItem(items[2]), 'auth');
  assert.equal(classifySourceCheckItem(items[3]), 'rule');
  assert.equal(classifySourceCheckItem(items[4]), 'other');
  assert.equal(classifySourceCheckItem(items[5]), 'incomplete');

  const summary = summarizeSourceCheckItems(items);
  assert.equal(summary.total, 7);
  assert.equal(summary.done, 7);
  assert.equal(summary.passed, 1);
  assert.equal(summary.failed, 5);
  assert.equal(summary.network, 1);
  assert.equal(summary.auth, 1);
  assert.equal(summary.rule, 2);
  assert.equal(summary.other, 1);
  assert.equal(summary.incomplete, 1);
  // Error/incomplete items are never eligible for batch disable; already-disabled sources are excluded.
  // Cancelled ('incomplete') items are excluded from failed and recheckIds.
  assert.deepEqual(summary.recommendedDisableIds, [sRule.sourceId]);
  assert.deepEqual(summary.recheckIds, [
    sNetwork.sourceId,
    sAuth.sourceId,
    sRule.sourceId,
    sIncomplete.sourceId,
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

test('single-source flat row projection renders 5-tier steps, plain-Chinese details, and folded technical logs', () => {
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
  assert.ok(stepDetails.includes('失败 · 网络请求失败'));
  const errorRow = doneRows.find((r) => r.kind === 'error');
  assert.ok(errorRow);
  assert.doesNotMatch(errorRow.detail, /^\[Core\]|^L[1-5]:|PUBLIC_FIXTURE_NETWORK_DISABLED/);
  assert.equal(doneRows.filter((r) => r.kind === 'log').length, 0);
  const toggleRow = doneRows.find((r) => r.kind === 'log-toggle');
  assert.ok(toggleRow);
  assert.match(toggleRow.title, /^展开技术细节 \(\d+\)$/);
  const expandedRows = buildSourceCheckSheetRows({
    batch: false,
    items: [{ source: src, outcome, active: false }],
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    filter: 'all',
    expandedId: '',
    logsExpandedId: src.sourceId,
    currentStage: '',
  });
  const logRows = expandedRows.filter((r) => r.kind === 'log');
  assert.ok(logRows.some((r) => /PUBLIC_FIXTURE_NETWORK_DISABLED$/.test(r.title)));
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
    ['summary', 'step', 'error', 'log-toggle', 'actions'],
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
    ['summary', 'step', 'error', 'log-toggle', 'log', 'log', 'actions'],
  );
  assert.equal(sourceCheckSheetRowKey(withLogs[0]), 'batch-summary:https://two.example/');
  assert.equal(sourceCheckSheetRowChanged(failOnly[3], withLogs[3]), true);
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

test('classification follows the Core step.reason vocabulary instead of guessing rule failures', () => {
  const cases: Array<{ id: string; outcome: SourceCheckOutcome; source?: BookSource; expected: ReturnType<typeof classifySourceCheckItem>; label: string }> = [
    { id: 'login', outcome: coreFailureOutcome('https://login.example/', 'L2', 'login', 'L2: source login required'), expected: 'auth', label: '需要登录' },
    { id: 'auth-alias', outcome: coreFailureOutcome('https://auth-alias.example/', 'L3', 'auth' as CoreFailureKind, 'L3: auth alias'), expected: 'auth', label: '需要登录' },
    { id: 'network', outcome: coreFailureOutcome('https://network.example/', 'L2', 'network', 'L2: host HTTP failed: connection reset'), expected: 'network', label: '网络异常' },
    { id: 'storage', outcome: coreFailureOutcome('https://storage.example/', 'L1', 'storage', 'L1: source not found (https://storage.example/)'), expected: 'storage', label: '存储异常' },
    { id: 'request', outcome: coreFailureOutcome('https://request.example/', 'L2', 'request', 'L2: cannot build search request: missing url'), expected: 'request', label: '请求构建失败' },
    { id: 'rule_syntax', outcome: coreFailureOutcome('https://rule-syntax.example/', 'L4', 'rule_syntax', 'L4: invalid selector syntax'), expected: 'rule', label: '规则失效' },
    { id: 'missing_rule', outcome: coreFailureOutcome('https://missing-rule.example/', 'L2', 'missing_rule', 'L2: missing search rule'), expected: 'rule', label: '规则失效' },
    { id: 'parse_unknown', outcome: coreFailureOutcome('https://parse-unknown.example/', 'L4', 'parse_unknown', 'L4: runtime JS error'), expected: 'other', label: '未通过' },
    { id: 'not-supported-image', outcome: coreNotSupportedOutcome('https://comic.example/', 'image'), expected: 'notSupported', label: '能力不支持' },
    { id: 'not-supported-url-only', outcome: coreNotSupportedOutcome('https://urlonly.example/', 'url_only'), expected: 'notSupported', label: '能力不支持' },
    {
      id: 'cancelled',
      outcome: makeOutcome('https://cancelled.example/', false, coreSteps({ level: 'L2', status: 'cancelled' }, 'L2'), [], 'L2: cancelled'),
      expected: 'incomplete',
      label: '检测未完成',
    },
    {
      id: 'pass',
      outcome: makeOutcome('https://pass.example/', true, coreSteps(undefined, 'L2'), [
        { state: 1000, message: '真实检测完成（220ms）', timestampMs: 220, step: 'search' },
      ]),
      expected: 'passed',
      label: '通过',
    },
  ];

  for (const testCase of cases) {
    const item: SourceCheckItemState = { source: makeSource(testCase.id, testCase.id), outcome: testCase.outcome, active: false };
    assert.equal(classifySourceCheckItem(item), testCase.expected, testCase.id);
    assert.equal(sourceCheckFailureCategoryLabel(classifySourceCheckItem(item)), testCase.label, testCase.id);
  }

  // An unknown/future Core reason is never promoted to "规则失效".
  const unknown = coreFailureOutcome('https://unknown.example/', 'L3', 'quantum_flux' as CoreFailureKind, 'L3: quantum_flux');
  const unknownItem: SourceCheckItemState = { source: makeSource('https://unknown.example/', 'Unknown'), outcome: unknown, active: false };
  assert.equal(classifySourceCheckItem(unknownItem), 'other');
  assert.equal(sourceCheckFailureCategoryLabel('other'), '未通过');
});

test('batch disable recommendation is a strict whitelist of enabled, confirmed rule failures', () => {
  const network = makeSource('https://b-network.example/', 'BNetwork');
  const login = makeSource('https://b-login.example/', 'BLogin');
  const storage = makeSource('https://b-storage.example/', 'BStorage');
  const request = makeSource('https://b-request.example/', 'BRequest');
  const rule = makeSource('https://b-rule.example/', 'BRule');
  const ruleDisabled = makeSource('https://b-rule-disabled.example/', 'BRuleDisabled', false);
  const notSupported = makeSource('https://b-comic.example/', 'BComic');
  const unknown = makeSource('https://b-unknown.example/', 'BUnknown');
  const passed = makeSource('https://b-pass.example/', 'BPass');

  const itemOf = (source: BookSource, outcome: SourceCheckOutcome): SourceCheckItemState => ({ source, outcome, active: false });
  const networkItems = [itemOf(network, coreFailureOutcome(network.sourceId, 'L2', 'network', 'L2: host HTTP failed: timeout'))];
  const loginItems = [itemOf(login, coreFailureOutcome(login.sourceId, 'L2', 'login', 'L2: source login required'))];
  const mixedItems = [
    itemOf(network, coreFailureOutcome(network.sourceId, 'L2', 'network', 'L2: host HTTP failed: timeout')),
    itemOf(login, coreFailureOutcome(login.sourceId, 'L2', 'login', 'L2: source login required')),
    itemOf(storage, coreFailureOutcome(storage.sourceId, 'L1', 'storage', `L1: source not found (${storage.sourceId})`)),
    itemOf(request, coreFailureOutcome(request.sourceId, 'L2', 'request', 'L2: cannot build search request: missing url')),
    itemOf(rule, coreFailureOutcome(rule.sourceId, 'L2', 'rule_syntax', 'L2: invalid search rule syntax')),
    itemOf(ruleDisabled, coreFailureOutcome(ruleDisabled.sourceId, 'L2', 'missing_rule', 'L2: missing required search rule')),
    itemOf(notSupported, coreNotSupportedOutcome(notSupported.sourceId, 'image')),
    itemOf(unknown, coreFailureOutcome(unknown.sourceId, 'L3', 'quantum_flux' as CoreFailureKind, 'L3: quantum_flux')),
    itemOf(passed, makeOutcome(passed.sourceId, true, coreSteps(undefined, 'L5'), [])),
  ];

  // Pure network failure: nothing is recommended for disabling.
  const pureNetwork = summarizeSourceCheckItems(networkItems);
  assert.equal(pureNetwork.failed, 1);
  assert.equal(pureNetwork.network, 1);
  assert.deepEqual(pureNetwork.recommendedDisableIds, []);

  // Pure login-required failure: nothing is recommended for disabling.
  const pureLogin = summarizeSourceCheckItems(loginItems);
  assert.equal(pureLogin.failed, 1);
  assert.equal(pureLogin.auth, 1);
  assert.deepEqual(pureLogin.recommendedDisableIds, []);

  // Mixed batch: only the enabled source with a confirmed `rule_syntax`/`missing_rule` failure is listed.
  // `notSupported` counts in `done` + `notSupported` only, never in `failed` or `recheckIds`.
  const mixed = summarizeSourceCheckItems(mixedItems);
  assert.equal(mixed.total, 9);
  assert.equal(mixed.done, 9);
  assert.equal(mixed.passed, 1);
  assert.equal(mixed.failed, 7);
  assert.equal(mixed.network, 1);
  assert.equal(mixed.auth, 1);
  assert.equal(mixed.storage, 1);
  assert.equal(mixed.request, 1);
  assert.equal(mixed.rule, 2);
  assert.equal(mixed.notSupported, 1);
  assert.equal(mixed.other, 1);
  assert.equal(mixed.incomplete, 0);
  assert.deepEqual(mixed.recommendedDisableIds, [rule.sourceId]);
  assert.deepEqual(mixed.recheckIds, [
    network.sourceId,
    login.sourceId,
    storage.sourceId,
    request.sourceId,
    rule.sourceId,
    ruleDisabled.sourceId,
    unknown.sourceId,
  ]);

  // The whitelist is recomputed from live enabled state after a manual toggle.
  const afterDisable = summarizeSourceCheckItems(mixedItems.map((item) =>
    item.source.sourceId === rule.sourceId ? { ...item, source: { ...item.source, enabled: false } } : item));
  assert.deepEqual(afterDisable.recommendedDisableIds, []);
  // ... and a previously disabled rule-failure source joins it once the user re-enables it.
  const afterEnable = summarizeSourceCheckItems(mixedItems.map((item) =>
    item.source.sourceId === ruleDisabled.sourceId ? { ...item, source: { ...item.source, enabled: true } } : item));
  assert.deepEqual(afterEnable.recommendedDisableIds, [rule.sourceId, ruleDisabled.sourceId]);

  // `filter: 'fail'` excludes `notSupported` as well as `passed`.
  const rows = buildSourceCheckSheetRows({
    batch: true,
    items: mixedItems,
    mode: 'search',
    requestedLevels: ['L1', 'L2', 'L3', 'L4', 'L5'],
    filter: 'fail',
    expandedId: '',
    logsExpandedId: '',
    currentStage: '',
  });
  const summaryRows = rows.filter((row) => row.kind === 'summary');
  assert.deepEqual(
    summaryRows.map((row) => `${row.title}=${row.status}/${row.detail}`),
    [
      'BNetwork=network/网络异常',
      'BLogin=auth/需要登录',
      'BStorage=storage/存储异常',
      'BRequest=request/请求构建失败',
      'BRule=rule/规则失效',
      'BRuleDisabled=rule/规则失效',
      'BUnknown=other/未通过',
    ],
  );
  // `notSupported` stays visible under `filter: 'all'`, without turning its step or logs red.
  const allRows = buildSourceCheckSheetRows({
    batch: true,
    items: mixedItems,
    mode: 'search',
    requestedLevels: ['L1', 'L2', 'L3', 'L4', 'L5'],
    filter: 'all',
    expandedId: notSupported.sourceId,
    logsExpandedId: notSupported.sourceId,
    currentStage: '',
  });
  assert.equal(allRows.some((row) => row.kind === 'summary' && row.title === 'BComic' && row.status === 'notSupported'), true);
  assert.equal(allRows.find((row) => row.id === `batch-step:${notSupported.sourceId}:L5`)?.detail, '暂不支持自动校验');
  assert.equal(allRows.find((row) => row.id === `batch-log:${notSupported.sourceId}:0`)?.status, '');
  // Every failed row keeps its own manual actions (recheck / disable / re-enable) when expanded.
  for (const item of mixedItems) {
    if (item.source.sourceId === passed.sourceId) continue;
    const expanded = buildSourceCheckSheetRows({
      batch: true,
      items: mixedItems,
      mode: 'search',
      requestedLevels: ['L1', 'L2', 'L3', 'L4', 'L5'],
      filter: item.source.sourceId === notSupported.sourceId ? 'all' : 'fail',
      expandedId: item.source.sourceId,
      logsExpandedId: '',
      currentStage: '',
    }).filter((row) => row.sourceId === item.source.sourceId);
    const actions = expanded.filter((row) => row.kind === 'actions');
    assert.equal(actions.length, 1, item.source.sourceId);
    assert.equal(actions[0].enabled, item.source.enabled, item.source.sourceId);
    assert.equal(actions[0].actionBlocked, false, item.source.sourceId);
    assert.equal(expanded.filter((row) => row.kind === 'step').length > 0, true, item.source.sourceId);
  }
});

test('verdict precedence: a failed step beats a later cancellation and unfinished rows never join the disable whitelist', () => {
  const itemOf = (source: BookSource, steps: CheckStep[], logs: SourceCheckOutcome['logs'] = [], failureReason?: string): SourceCheckItemState => ({
    source,
    outcome: makeOutcome(source.sourceId, false, steps, logs, failureReason),
    active: false,
  });

  // A network failure at L2 with a requested L3 that was cancelled: the failure wins, matching the
  // Android / iOS order (fail before cancelled).
  const failThenCancelled = coreSteps({ level: 'L2', status: 'fail', reason: 'network' });
  failThenCancelled[2] = { ...failThenCancelled[2], status: 'cancelled' };
  const sNetworkCancelled = makeSource('https://net-cancel.example/', 'NetCancel');
  assert.equal(classifySourceCheckItem(itemOf(sNetworkCancelled, failThenCancelled)), 'network');

  // A Host HTTP failure is reported by the HarmonyOS Host producer as a `HOST_HTTP` log
  // (SourceWire), without any step reason: it stays a network failure.
  const sHostHttp = makeSource('https://host-http.example/', 'HostHttp');
  const hostHttp = itemOf(sHostHttp, coreSteps({ level: 'L2', status: 'fail' }), [
    { state: -1, message: 'L2 GET https://host-http.example/ → PUBLIC_FIXTURE_NETWORK_DISABLED', timestampMs: 100, step: 'search', errorKind: 'HOST_HTTP' },
  ], 'L2 GET failed');
  assert.equal(classifySourceCheckItem(hostHttp), 'network');

  // L1 passed and L2 was requested but never executed: no failure reason anywhere. This row is not a
  // confirmed rule failure, so it is an ordinary failure outside the whitelist.
  const sInterrupted = makeSource('https://interrupted.example/', 'Interrupted');
  const interrupted = itemOf(sInterrupted, [
    { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
    { level: 'L2', requested: true, executed: false, status: 'blocked', durationMs: 0 },
  ], [], undefined);
  assert.equal(classifySourceCheckItem(interrupted), 'other');

  const summary = summarizeSourceCheckItems([hostHttp, interrupted]);
  assert.equal(summary.failed, 2);
  assert.equal(summary.network, 1);
  assert.equal(summary.other, 1);
  assert.equal(summary.rule, 0);
  assert.deepEqual(summary.recommendedDisableIds, []);
});

test('two-phase outcome classification closes blocked, log-fallback, and requested=false loopholes and aligns SourceCheckRows', () => {
  // fail(rule_syntax) + cancelled -> 'rule' (fail beats cancelled)
  const failParseCancelled = coreSteps({ level: 'L2', status: 'fail', reason: 'rule_syntax' });
  failParseCancelled[2] = { ...failParseCancelled[2], status: 'cancelled' };
  const outcomeFailCancelled = makeOutcome('https://fail-cancel.example/', false, failParseCancelled, [], 'L2 failed');
  assert.equal(classifySourceCheckOutcome(outcomeFailCancelled), 'rule');

  // fail(unknown) + not_supported + parse log -> 'other' (never promoted to 'rule')
  const failUnknownUnsupported = coreSteps({ level: 'L2', status: 'fail', reason: 'quantum_flux' });
  failUnknownUnsupported[4] = { level: 'L5', requested: true, executed: true, status: 'not_supported', durationMs: 10, reason: 'parse' };
  const outcomeUnknownUnsupported = makeOutcome('https://unknown-unsupported.example/', false, failUnknownUnsupported, [
    { state: -1, message: 'parse error log', timestampMs: 10, step: 'content', errorKind: 'parse' },
  ], 'L2: quantum_flux');
  assert.equal(classifySourceCheckOutcome(outcomeUnknownUnsupported), 'other');

  // fail(no reason) + not_supported + parse log -> 'other' (blocked log-fallback when not_supported exists)
  const failNoReasonUnsupported = coreSteps({ level: 'L2', status: 'fail' });
  failNoReasonUnsupported[4] = { level: 'L5', requested: true, executed: true, status: 'not_supported', durationMs: 10, reason: 'parse' };
  const outcomeNoReasonUnsupported = makeOutcome('https://noreason-unsupported.example/', false, failNoReasonUnsupported, [
    { state: -1, message: 'L5 unsupported', timestampMs: 10, step: 'content', errorKind: 'parse' },
  ], 'L5 unsupported');
  assert.equal(classifySourceCheckOutcome(outcomeNoReasonUnsupported), 'other');

  // fail(no reason) + parse log -> 'other' (log-level fallback must NOT promote to 'rule' or disable)
  const outcomeNoReasonRuleLog = makeOutcome('https://noreason-rule.example/', false, coreSteps({ level: 'L2', status: 'fail' }), [
    { state: -1, message: 'L2 parse failed', timestampMs: 10, step: 'search', errorKind: 'parse' },
  ], 'L2 parse failed');
  assert.equal(classifySourceCheckOutcome(outcomeNoReasonRuleLog), 'other');

  // not_supported(image / url_only) with parse log -> 'notSupported'
  for (const kind of ['image', 'url_only'] as const) {
    const unsupported = coreNotSupportedOutcome(`https://${kind}.example/`, kind);
    assert.equal(classifySourceCheckOutcome(unsupported), 'notSupported', kind);
    // Single-source sheet: L5 step detail does not append `· parse`, log status is not `'fail'`.
    const singleRows = buildSourceCheckSheetRows({
      batch: false,
      items: [{ source: makeSource(`https://${kind}.example/`, kind), outcome: unsupported, active: false }],
      mode: 'search',
      requestedLevels: ['L1', 'L2', 'L3', 'L4', 'L5'],
      filter: 'all',
      expandedId: '',
      logsExpandedId: '',
      currentStage: '',
    });
    assert.equal(singleRows.find((r) => r.id.endsWith(':L5'))?.detail, '暂不支持自动校验');
    assert.equal(singleRows.find((r) => r.kind === 'log'), undefined);
    const expandedSingleRows = buildSourceCheckSheetRows({
      batch: false,
      items: [{ source: makeSource(`https://${kind}.example/`, kind), outcome: unsupported, active: false }],
      mode: 'search',
      requestedLevels: ['L1', 'L2', 'L3', 'L4', 'L5'],
      filter: 'all',
      expandedId: '',
      logsExpandedId: `https://${kind}.example/`,
      currentStage: '',
    });
    assert.equal(expandedSingleRows.find((r) => r.kind === 'log')?.status, '');
  }

  // requested=false with not_supported -> not treated as requested not_supported
  const unrequestedUnsupported = makeOutcome('https://unrequested.example/', false, [
    { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
    { level: 'L5', requested: false, executed: true, status: 'not_supported', durationMs: 0, reason: 'parse' },
  ], [], 'unrequested');
  assert.equal(classifySourceCheckOutcome(unrequestedUnsupported), 'other');

  // blocked(parse) without fail step -> 'other' (blocked cannot trigger rule classification)
  const blockedParse = makeOutcome('https://blocked-parse.example/', false, [
    { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
    { level: 'L2', requested: true, executed: false, status: 'blocked', durationMs: 0, reason: 'parse' },
  ], [], 'blocked');
  assert.equal(classifySourceCheckOutcome(blockedParse), 'other');

  // SourceCheckRows aligns with classifySourceCheckOutcome and strips `· parse` on not_supported
  const sComic = makeSource('https://comic-rows.example/', 'ComicRows');
  const sCancel = makeSource('https://cancel-rows.example/', 'CancelRows');
  const comicOutcome = coreNotSupportedOutcome(sComic.sourceId, 'image');
  const cancelOutcome = makeOutcome(sCancel.sourceId, false, coreSteps({ level: 'L2', status: 'cancelled' }, 'L2'), [], 'L2: cancelled');
  const flatRows = sourceCheckRows([sComic, sCancel], [sComic.sourceId, sCancel.sourceId], [comicOutcome, cancelOutcome]);
  const comicReportRow = flatRows.find((r) => r.kind === 'report' && r.text === sComic.sourceId);
  const comicL5Step = flatRows.find((r) => r.kind === 'step' && r.text === 'L5' && r.id.includes(sComic.sourceId));
  const cancelReportRow = flatRows.find((r) => r.kind === 'report' && r.text === sCancel.sourceId);
  assert.equal(comicReportRow?.status, 'not_supported');
  assert.equal(comicL5Step?.detail, '暂不支持自动校验');
  assert.equal(cancelReportRow?.status, 'cancelled');
});

test('no_results/parse_unknown/source_version_changed/missing-digest and version-drifted outcomes stay excluded from recommendedDisableIds', () => {
  const sNoResults = makeSource('https://no-results.example/', 'NoResults', true, 'v1');
  const sNoMatch = makeSource('https://no-match.example/', 'NoMatch', true, 'v1');
  const sParseUnknown = makeSource('https://parse-unknown.example/', 'ParseUnknown', true, 'v1');
  const sRuntimeChanged = makeSource('https://runtime-changed.example/', 'RuntimeChanged', true, 'v1');
  const sVersionDrifted = makeSource('https://drifted.example/', 'Drifted', true, 'v2');
  const sNoDigest = makeSource('https://nodigest.example/', 'NoDigest', true, 'v1');
  const sInfoLogRule = makeSource('https://info-log.example/', 'InfoLog', true, 'v1');
  const sInterruptedParseLog = makeSource('https://interrupted-parse.example/', 'InterruptedParse', true, 'v1');
  const sCurrentRule = makeSource('https://current-rule.example/', 'CurrentRule', true, 'v1');

  const noResultsOutcome = makeOutcome(sNoResults.sourceId, false, coreSteps({ level: 'L2', status: 'fail', reason: 'no_results' }), [
    { state: -1, message: 'L2: no results for keyword', timestampMs: 20, step: 'search', errorKind: 'no_results' },
  ], 'L2: no results');
  noResultsOutcome.report!.ruleDigest = 'v1';

  const noMatchOutcome = makeOutcome(sNoMatch.sourceId, false, coreSteps({ level: 'L2', status: 'fail', reason: 'no_match' }), [], 'L2: no match');
  noMatchOutcome.report!.ruleDigest = 'v1';

  const parseUnknownOutcome = coreFailureOutcome(sParseUnknown.sourceId, 'L2', 'parse_unknown', 'L2: JS TypeError');
  parseUnknownOutcome.report!.ruleDigest = 'v1';

  const runtimeChangedOutcome = coreFailureOutcome(sRuntimeChanged.sourceId, 'L2', 'source_version_changed', 'L2: source version changed mid-run');
  runtimeChangedOutcome.report!.ruleDigest = 'v1';

  // Outcome was recorded against ruleDigest v1, but sourceVersion has drifted to v2.
  const driftedOutcome = coreFailureOutcome(sVersionDrifted.sourceId, 'L2', 'rule_syntax', 'L2: syntax error');
  driftedOutcome.report!.ruleDigest = 'v1';

  // Empty ruleDigest cannot prove report version matches current rule -> excluded from disable.
  const noDigestOutcome = coreFailureOutcome(sNoDigest.sourceId, 'L2', 'rule_syntax', 'L2: syntax error');
  noDigestOutcome.report!.ruleDigest = '';

  // Informational (state >= 0) network log must NOT override an executed fail(rule_syntax) step.
  const infoLogOutcome = makeOutcome(sInfoLogRule.sourceId, false, coreSteps({ level: 'L2', status: 'fail', reason: 'rule_syntax' }), [
    { state: 1, message: 'retry succeeded', timestampMs: 10, step: 'search', errorKind: 'network' },
  ], 'L2: syntax error');
  infoLogOutcome.report!.ruleDigest = 'v1';

  // No executed fail step (only blocked) + parse error log must NOT promote to 'rule'.
  const interruptedParseOutcome = makeOutcome(sInterruptedParseLog.sourceId, false, [
    { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
    { level: 'L2', requested: true, executed: false, status: 'blocked', durationMs: 0 },
  ], [
    { state: -1, message: 'stale parse log', timestampMs: 10, step: 'search', errorKind: 'parse' },
  ]);
  interruptedParseOutcome.report!.ruleDigest = 'v1';

  const currentRuleOutcome = coreFailureOutcome(sCurrentRule.sourceId, 'L2', 'missing_rule', 'L2: missing search rule');
  currentRuleOutcome.report!.ruleDigest = 'v1';

  const items: SourceCheckItemState[] = [
    { source: sNoResults, outcome: noResultsOutcome, active: false },
    { source: sNoMatch, outcome: noMatchOutcome, active: false },
    { source: sParseUnknown, outcome: parseUnknownOutcome, active: false },
    { source: sRuntimeChanged, outcome: runtimeChangedOutcome, active: false },
    { source: sVersionDrifted, outcome: driftedOutcome, active: false },
    { source: sNoDigest, outcome: noDigestOutcome, active: false },
    { source: sInfoLogRule, outcome: infoLogOutcome, active: false },
    { source: sInterruptedParseLog, outcome: interruptedParseOutcome, active: false },
    { source: sCurrentRule, outcome: currentRuleOutcome, active: false },
  ];

  assert.equal(classifySourceCheckItem(items[0]), 'noResults');
  assert.equal(sourceCheckFailureCategoryLabel('noResults'), '无搜索结果');
  assert.equal(classifySourceCheckItem(items[1]), 'noResults');
  assert.equal(classifySourceCheckItem(items[2]), 'other');
  assert.equal(classifySourceCheckItem(items[3]), 'incomplete');
  assert.equal(isCheckOutcomeCurrent(items[4]), false);
  assert.deepEqual(summarizeSourceCheckItems([items[5]]).recommendedDisableIds, []);
  assert.equal(classifySourceCheckItem(items[6]), 'rule');
  assert.equal(classifySourceCheckItem(items[7]), 'other');
  assert.equal(isCheckOutcomeCurrent(items[8]), true);

  const summary = summarizeSourceCheckItems(items);
  assert.equal(summary.noResults, 2);
  assert.deepEqual(summary.recommendedDisableIds, [sInfoLogRule.sourceId, sCurrentRule.sourceId]);
  assert.equal(summary.recommendedDisableIds.includes(sNoResults.sourceId), false);
  assert.equal(summary.recommendedDisableIds.includes(sNoMatch.sourceId), false);
  assert.equal(summary.recommendedDisableIds.includes(sParseUnknown.sourceId), false);
  assert.equal(summary.recommendedDisableIds.includes(sRuntimeChanged.sourceId), false);
  assert.equal(summary.recommendedDisableIds.includes(sVersionDrifted.sourceId), false);
  assert.equal(summary.recommendedDisableIds.includes(sNoDigest.sourceId), false);
  assert.equal(summary.recommendedDisableIds.includes(sInterruptedParseLog.sourceId), false);
  assert.deepEqual(collectDisableExpectedVersions(items, summary.recommendedDisableIds), {
    [sInfoLogRule.sourceId]: 'v1',
    [sCurrentRule.sourceId]: 'v1',
  });

  // mergeCheckItemsWithSources drops deleted inactive sources, keeps deleted active sources,
  // and clears stale outcome/error when sourceVersion changes.
  const activeDeleted = { source: makeSource('https://active-del.example/', 'ActiveDel', true, 'v1'), active: true };
  const merged = mergeCheckItemsWithSources(
    [items[0], items[8], activeDeleted],
    [{ ...sCurrentRule, sourceVersion: 'v2', enabled: false }],
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].source.sourceId, sCurrentRule.sourceId);
  assert.equal(merged[0].source.enabled, false);
  assert.equal(merged[0].outcome, undefined);
  assert.equal(merged[0].error, undefined);
  assert.equal(merged[1].source.sourceId, activeDeleted.source.sourceId);

  // applyCheckItemResult preserves latest existing.source flags and discards outcome if sourceVersion drifted mid-check.
  const inFlight: SourceCheckItemState[] = [
    { source: { ...sCurrentRule, sourceVersion: 'v2', enabled: false }, active: true },
  ];
  const applied = applyCheckItemResult(inFlight, sCurrentRule.sourceId, sCurrentRule, currentRuleOutcome);
  assert.equal(applied[0].source.enabled, false);
  assert.equal(applied[0].source.sourceVersion, 'v2');
  assert.equal(applied[0].outcome, undefined);
});

test('retest-failed keeps pending retest rows visible and never reports all passed when running or stopped early', () => {
  const sA = makeSource('https://a-retest.example/', 'SourceA');
  const sB = makeSource('https://b-retest.example/', 'SourceB');
  const passA = makeOutcome(sA.sourceId, true, coreSteps(undefined, 'L2'));

  // Counterexample: total=2, done=1, pass=1, fail=0 while retesting B under filter='fail'.
  const runningItems: SourceCheckItemState[] = [
    { source: sA, outcome: passA, active: false },
    { source: sB, active: true },
  ];
  const runningSummary = summarizeSourceCheckItems(runningItems);
  assert.equal(runningSummary.total, 2);
  assert.equal(runningSummary.done, 1);
  assert.equal(runningSummary.passed, 1);
  assert.equal(runningSummary.failed, 0);

  const runningFailRows = buildSourceCheckSheetRows({
    batch: true,
    items: runningItems,
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    filter: 'fail',
    expandedId: '',
    logsExpandedId: '',
    currentStage: '',
    retestingIds: [sA.sourceId, sB.sourceId],
  });
  assert.equal(runningFailRows.length, 1);
  assert.equal(runningFailRows[0].sourceId, sB.sourceId);
  assert.equal(runningFailRows[0].status, 'running');

  const runningEmpty = resolveSourceCheckEmptyState('fail', runningSummary, true, '');
  assert.equal(runningEmpty.title, '正在重测未通过书源…');
  assert.equal(runningEmpty.message.includes('都已通过'), false);

  // Counterexample: user stops early when total=2, done=1, pass=1, fail=0.
  const stoppedItems: SourceCheckItemState[] = [
    { source: sA, outcome: passA, active: false },
    { source: sB, active: false },
  ];
  const stoppedSummary = summarizeSourceCheckItems(stoppedItems);
  assert.equal(stoppedSummary.total, 2);
  assert.equal(stoppedSummary.done, 1);
  assert.equal(stoppedSummary.passed, 1);
  assert.equal(stoppedSummary.failed, 0);

  const stoppedEmpty = resolveSourceCheckEmptyState('fail', stoppedSummary, false, '');
  assert.equal(stoppedEmpty.message, '检测已停止，仍有未完成书源');
  assert.equal(stoppedEmpty.message.includes('都已通过'), false);

  // Only when finished (done === total > 0 && failed === 0 && !running) does it report all passed.
  const allPassedItems: SourceCheckItemState[] = [
    { source: sA, outcome: passA, active: false },
    { source: sB, outcome: makeOutcome(sB.sourceId, true, coreSteps(undefined, 'L2')), active: false },
  ];
  const allPassedSummary = summarizeSourceCheckItems(allPassedItems);
  const doneEmpty = resolveSourceCheckEmptyState('fail', allPassedSummary, false, '');
  assert.equal(doneEmpty.title, '没有未通过的书源');
  assert.equal(doneEmpty.message, '本轮检测的书源都已通过');
});

interface DeferredCheck {
  readonly source: BookSource;
  readonly options: SourceCheckRunOptions;
  readonly context: SourceCheckRunContext;
  readonly resolve: (outcome: SourceCheckOutcome | undefined) => void;
  readonly reject: (error: Error) => void;
  readonly settled: Promise<void>;
}

function createControlledRunner() {
  const startedIds: string[] = [];
  const inFlight = new Map<string, DeferredCheck[]>();
  const completedRuns: Array<'single' | 'batch' | 'recheckOne'> = [];
  const waiters: Array<{ sourceId: string; count: number; notify: () => void }> = [];

  const notifyWaiters = (): void => {
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const w = waiters[i];
      if ((inFlight.get(w.sourceId)?.length ?? 0) >= w.count) {
        waiters.splice(i, 1);
        w.notify();
      }
    }
  };

  const waitForDispatch = (sourceId: string, occurrence: number = 1): Promise<DeferredCheck> => {
    const existing = inFlight.get(sourceId);
    if (existing !== undefined && existing.length >= occurrence) {
      return Promise.resolve(existing[occurrence - 1]);
    }
    return new Promise<DeferredCheck>((resolve) => {
      waiters.push({
        sourceId,
        count: occurrence,
        notify: () => {
          const list = inFlight.get(sourceId)!;
          resolve(list[occurrence - 1]);
        },
      });
    });
  };

  const runner = {
    checkSource: (
      source: BookSource,
      options: SourceCheckRunOptions,
      context: SourceCheckRunContext,
    ): Promise<SourceCheckOutcome | undefined> => {
      startedIds.push(source.sourceId);
      let resolveFn!: (outcome: SourceCheckOutcome | undefined) => void;
      let rejectFn!: (error: Error) => void;
      const promise = new Promise<SourceCheckOutcome | undefined>((resolve, reject) => {
        resolveFn = resolve;
        rejectFn = reject;
      });
      let notifySettled!: () => void;
      const settled = new Promise<void>((resolve) => {
        notifySettled = resolve;
      });
      const entry: DeferredCheck = {
        source,
        options,
        context,
        resolve: (outcome) => {
          resolveFn(outcome);
          notifySettled();
        },
        reject: (error) => {
          rejectFn(error);
          notifySettled();
        },
        settled,
      };
      const list = inFlight.get(source.sourceId) ?? [];
      list.push(entry);
      inFlight.set(source.sourceId, list);
      notifyWaiters();
      return promise;
    },
    onRunCompleted: (kind: 'single' | 'batch' | 'recheckOne'): void => {
      completedRuns.push(kind);
    },
  };

  return { runner, startedIds, inFlight, completedRuns, waitForDispatch };
}

test('U05: closing/hiding SourceCheckSheet keeps batch checks dispatching and reopening restores exact live state', async () => {
  const sources = ['s1', 's2', 's3', 's4'].map((id) => makeSource(`https://${id}.example/`, id.toUpperCase()));
  const ids = sources.map((s) => s.sourceId);
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  const emittedSnapshots: SourceCheckSessionSnapshot[] = [];
  session.open(ids, sources);
  const attached = session.attachView((snap) => emittedSnapshots.push(snap));
  assert.equal(attached.presentationAttached, true);
  assert.equal(attached.items.length, 4);
  assert.equal(attached.footerState.phase, 'idle');

  const runPromise = session.start();
  const d1 = await ctrl.waitForDispatch(ids[0]);
  const d2 = await ctrl.waitForDispatch(ids[1]);
  assert.deepEqual(ctrl.startedIds, [ids[0], ids[1]]);
  assert.equal(session.snapshot().running, true);
  assert.equal(session.snapshot().items[0].active, true);
  assert.equal(session.snapshot().items[1].active, true);

  // s1 completes before closing sheet
  d1.resolve(makeOutcome(ids[0], true, coreSteps(undefined, 'L2')));
  const d3 = await ctrl.waitForDispatch(ids[2]);
  assert.equal(session.snapshot().summary.done, 1);
  assert.equal(session.snapshot().summary.passed, 1);

  // Close/hide the sheet while s2 and s3 are in-flight and s4 is still pending
  session.detachView();
  assert.equal(session.snapshot().presentationAttached, false);
  assert.equal(session.snapshot().running, true);
  assert.equal(d2.context.isCurrent(), true);
  assert.equal(d3.context.isCurrent(), true);

  // s2 fails with network while sheet is closed; s4 must dispatch immediately while closed
  d2.resolve(coreFailureOutcome(ids[1], 'L2', 'network', 'L2: timeout'));
  const d4 = await ctrl.waitForDispatch(ids[3]);
  assert.deepEqual(ctrl.startedIds, [ids[0], ids[1], ids[2], ids[3]]);
  assert.equal(d4.context.isCurrent(), true);

  // Reopen sheet with the same checkIds while s3 and s4 are still running
  const reopened = session.open(ids, sources);
  session.attachView();
  const restored = session.snapshot();
  assert.equal(reopened.items.length, 4);
  assert.equal(restored.presentationAttached, true);
  assert.equal(restored.running, true);
  assert.equal(restored.summary.total, 4);
  assert.equal(restored.summary.done, 2);
  assert.equal(restored.summary.passed, 1);
  assert.equal(restored.summary.failed, 1);
  assert.equal(restored.items[0].outcome?.available, true);
  assert.equal(classifySourceCheckItem(restored.items[1]), 'network');
  assert.equal(restored.items[2].active, true);
  assert.equal(restored.items[3].active, true);
  assert.equal(restored.footerState.phase, 'running');
  assert.equal(restored.footerState.primaryLabel, '停止检测');
  assert.equal(restored.rows.filter((r) => r.kind === 'summary').length, 4);

  // Finish s3 and s4 while reopened
  d3.resolve(coreFailureOutcome(ids[2], 'L2', 'rule_syntax', 'L2: syntax error'));
  d4.resolve(makeOutcome(ids[3], true, coreSteps(undefined, 'L2')));
  await runPromise;

  const finalSnap = session.snapshot();
  assert.equal(finalSnap.running, false);
  assert.equal(finalSnap.summary.done, 4);
  assert.equal(finalSnap.summary.passed, 2);
  assert.equal(finalSnap.summary.failed, 2);
  assert.deepEqual(finalSnap.summary.recommendedDisableIds, [ids[2]]);
  assert.equal(finalSnap.footerState.phase, 'done');
  assert.equal(finalSnap.footerState.secondaryLabel, '重测失败 (2)');
  assert.deepEqual(ctrl.completedRuns, ['batch']);
});

test('U05: single check, recheckFailed, and recheckOne continue across sheet hide/reopen and restore stage/retest/recheck state', async () => {
  // Part 1: single check preserves currentStage across hide/reopen
  const sSingle = makeSource('https://single.example/', 'Single');
  const singleCtrl = createControlledRunner();
  const singleSession = new SourceCheckSession({ runner: singleCtrl.runner });
  singleSession.open([sSingle.sourceId], [sSingle]);
  singleSession.attachView();
  singleSession.setConfig({ depthIndex: 2 }); // L1, L2, L3

  const singlePromise = singleSession.start();
  const dSingle = await singleCtrl.waitForDispatch(sSingle.sourceId);
  dSingle.context.onStage('L2');
  assert.equal(singleSession.snapshot().currentStage, 'L2');

  singleSession.detachView();
  dSingle.context.onStage('L3');
  assert.equal(singleSession.snapshot().currentStage, 'L3');
  assert.equal(singleSession.snapshot().running, true);

  singleSession.open([sSingle.sourceId], [sSingle]);
  singleSession.attachView();
  const restoredSingle = singleSession.snapshot();
  assert.equal(restoredSingle.currentStage, 'L3');
  assert.equal(restoredSingle.running, true);
  assert.equal(
    restoredSingle.rows.filter((r) => r.kind === 'step').map((r) => r.status).join(','),
    'pass,pass,running',
  );

  dSingle.resolve(makeOutcome(sSingle.sourceId, true, coreSteps(undefined, 'L3')));
  await singlePromise;
  assert.equal(singleSession.snapshot().running, false);
  assert.equal(singleSession.snapshot().currentStage, '');
  assert.equal(singleSession.snapshot().items[0].outcome?.available, true);

  // Part 2: batch recheckFailed and recheckOne preserve retestIds / recheckingId across hide/reopen
  const sA = makeSource('https://retest-a.example/', 'RetestA');
  const sB = makeSource('https://retest-b.example/', 'RetestB');
  const batchCtrl = createControlledRunner();
  const batchSession = new SourceCheckSession({ runner: batchCtrl.runner });
  batchSession.open([sA.sourceId, sB.sourceId], [sA, sB]);
  batchSession.attachView();

  const firstBatch = batchSession.start();
  (await batchCtrl.waitForDispatch(sA.sourceId, 1)).resolve(makeOutcome(sA.sourceId, true, coreSteps(undefined, 'L2')));
  (await batchCtrl.waitForDispatch(sB.sourceId, 1)).resolve(coreFailureOutcome(sB.sourceId, 'L2', 'network', 'L2: timeout'));
  await firstBatch;

  batchSession.setFilter('fail');
  const recheckFailedPromise = batchSession.recheckFailed();
  const dB2 = await batchCtrl.waitForDispatch(sB.sourceId, 2);
  batchSession.detachView();
  assert.deepEqual(batchSession.snapshot().retestIds, [sB.sourceId]);
  assert.equal(batchSession.snapshot().running, true);

  batchSession.open([sA.sourceId, sB.sourceId], [sA, sB]);
  batchSession.attachView();
  const restoredRecheck = batchSession.snapshot();
  assert.deepEqual(restoredRecheck.retestIds, [sB.sourceId]);
  assert.equal(restoredRecheck.rows.length, 1);
  assert.equal(restoredRecheck.rows[0].sourceId, sB.sourceId);
  assert.equal(restoredRecheck.rows[0].status, 'running');

  dB2.resolve(coreFailureOutcome(sB.sourceId, 'L2', 'network', 'L2: still timeout'));
  await recheckFailedPromise;

  // recheckOne while hidden
  const recheckOnePromise = batchSession.recheckOne(sB.sourceId);
  const dB3 = await batchCtrl.waitForDispatch(sB.sourceId, 3);
  assert.equal(batchSession.snapshot().rechecking, true);
  assert.equal(batchSession.snapshot().recheckingId, sB.sourceId);
  assert.equal(batchSession.snapshot().running, false);
  batchSession.detachView();

  batchSession.open([sA.sourceId, sB.sourceId], [sA, sB]);
  batchSession.attachView();
  assert.equal(batchSession.snapshot().rechecking, true);
  assert.equal(batchSession.snapshot().recheckingId, sB.sourceId);
  assert.equal(batchSession.snapshot().footerState.phase, 'running');

  dB3.resolve(makeOutcome(sB.sourceId, true, coreSteps(undefined, 'L2')));
  await recheckOnePromise;
  assert.equal(batchSession.snapshot().rechecking, false);
  assert.equal(batchSession.snapshot().recheckingId, '');
  assert.equal(batchSession.snapshot().view.expandedId, sB.sourceId);
  assert.equal(batchSession.snapshot().summary.passed, 2);
});

test('U05: explicit stop() bumps generation, blocks new dispatches, cancels in-flight checks, and discards late results without mutating items or runError', async () => {
  const sources = ['a', 'b', 'c', 'd'].map((id) => makeSource(`https://stop-${id}.example/`, id.toUpperCase()));
  const ids = sources.map((s) => s.sourceId);
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open(ids, sources);
  session.attachView();

  const runPromise = session.start();
  const dA = await ctrl.waitForDispatch(ids[0], 1);
  const dB = await ctrl.waitForDispatch(ids[1], 1);
  const genBeforeStop = session.snapshot().runGeneration;

  // a finishes, c starts in-flight; b and c are in-flight, d has not dispatched
  dA.resolve(makeOutcome(ids[0], true, coreSteps(undefined, 'L2')));
  const dC = await ctrl.waitForDispatch(ids[2], 1);
  assert.deepEqual(ctrl.startedIds, [ids[0], ids[1], ids[2]]);

  // Explicit user stop()
  const stoppedSnap = session.stop();
  assert.equal(stoppedSnap.runGeneration, genBeforeStop + 1);
  assert.equal(stoppedSnap.running, false);
  assert.equal(stoppedSnap.rechecking, false);
  assert.equal(stoppedSnap.currentStage, '');
  assert.deepEqual(stoppedSnap.retestIds, []);
  assert.equal(stoppedSnap.lastRunDisposition, 'stopped');
  assert.equal(stoppedSnap.lastStopReason, 'user_stop');
  assert.equal(stoppedSnap.inFlightCancelledCount, 2);
  assert.equal(dB.context.isCurrent(), false);
  assert.equal(dC.context.isCurrent(), false);
  assert.equal(stoppedSnap.items[0].outcome?.available, true);
  assert.equal(stoppedSnap.items[1].active, false);
  assert.equal(stoppedSnap.items[1].outcome, undefined);
  assert.equal(stoppedSnap.items[1].error, undefined);
  assert.equal(stoppedSnap.items[2].active, false);
  assert.equal(stoppedSnap.items[2].outcome, undefined);
  assert.equal(stoppedSnap.items[2].error, undefined);
  assert.equal(stoppedSnap.items[3].active, false);

  // Late results & late rejections after stop() NEVER mutate items or runError, and d is never dispatched
  dB.resolve(makeOutcome(ids[1], true, coreSteps(undefined, 'L2')));
  dC.reject(new Error('late socket error after stop'));
  await runPromise;

  assert.deepEqual(ctrl.startedIds, [ids[0], ids[1], ids[2]]);
  assert.deepEqual(ctrl.completedRuns, []);
  const afterLate = session.snapshot();
  assert.equal(afterLate.runError, '');
  assert.equal(afterLate.items[0].outcome?.available, true);
  assert.equal(afterLate.items[1].outcome, undefined);
  assert.equal(afterLate.items[1].error, undefined);
  assert.equal(afterLate.items[2].outcome, undefined);
  assert.equal(afterLate.items[2].error, undefined);
  assert.equal(afterLate.items[3].outcome, undefined);
  assert.equal(afterLate.discardedLateResultCount, 2);
  assert.equal(resolveSourceCheckEmptyState('fail', afterLate.summary, afterLate.running, '').message, '检测已停止，仍有未完成书源');

  // Starting a new run immediately after stop() before another in-flight promise settles also isolates generations
  const run2Promise = session.start();
  const dA2 = await ctrl.waitForDispatch(ids[0], 2);
  const dB2 = await ctrl.waitForDispatch(ids[1], 2);
  assert.equal(session.snapshot().runGeneration, genBeforeStop + 2);
  assert.equal(session.snapshot().running, true);

  // Stop run 2 while dA2 and dB2 are in-flight, immediately start run 3, then settle run 2 late
  session.stop();
  const run3Promise = session.start();
  const dA3 = await ctrl.waitForDispatch(ids[0], 3);
  const dB3 = await ctrl.waitForDispatch(ids[1], 3);

  dA2.reject(new Error('stale run2 crash'));
  dB2.resolve(coreFailureOutcome(ids[1], 'L2', 'rule_syntax', 'stale run2 rule error'));
  await run2Promise;

  // Run 3 must remain clean and unaffected by Run 2 late settlements
  assert.equal(session.snapshot().running, true);
  assert.equal(session.snapshot().runError, '');
  assert.equal(session.snapshot().items[0].active, true);
  assert.equal(session.snapshot().items[0].error, undefined);
  assert.equal(session.snapshot().items[1].active, true);
  assert.equal(session.snapshot().items[1].outcome, undefined);

  dA3.resolve(makeOutcome(ids[0], true, coreSteps(undefined, 'L2')));
  dB3.resolve(makeOutcome(ids[1], true, coreSteps(undefined, 'L2')));
  (await ctrl.waitForDispatch(ids[2], 2)).resolve(makeOutcome(ids[2], true, coreSteps(undefined, 'L2')));
  (await ctrl.waitForDispatch(ids[3], 1)).resolve(makeOutcome(ids[3], true, coreSteps(undefined, 'L2')));
  await run3Promise;
  assert.equal(session.snapshot().summary.passed, 4);
});

test('U05: changed targets, retire(), shutdown(), and host invalidation stop previous run and prevent stale writes', async () => {
  const s1 = makeSource('https://old-1.example/', 'Old1');
  const s2 = makeSource('https://old-2.example/', 'Old2');
  const s3 = makeSource('https://new-3.example/', 'New3');
  const s4 = makeSource('https://new-4.example/', 'New4');
  const allSources = [s1, s2, s3, s4];
  const ctrl = createControlledRunner();
  let hostCurrent = true;
  const session = new SourceCheckSession({
    runner: ctrl.runner,
    isHostCurrent: () => hostCurrent,
  });

  // 1) Open with [s1, s2], start run, then open with changed target IDs [s3, s4]
  session.open([s1.sourceId, s2.sourceId], allSources);
  const oldRun = session.start();
  const d1 = await ctrl.waitForDispatch(s1.sourceId, 1);
  const d2 = await ctrl.waitForDispatch(s2.sourceId, 1);

  const switched = session.open([s3.sourceId, s4.sourceId], allSources);
  assert.equal(switched.running, false);
  assert.deepEqual(switched.targetIds, [s3.sourceId, s4.sourceId]);
  assert.equal(d1.context.isCurrent(), false);
  assert.equal(d2.context.isCurrent(), false);

  d1.resolve(makeOutcome(s1.sourceId, true, coreSteps(undefined, 'L2')));
  d2.reject(new Error('old target crash'));
  await oldRun;
  assert.deepEqual(session.snapshot().items.map((i) => i.source.sourceId), [s3.sourceId, s4.sourceId]);
  assert.equal(session.snapshot().runError, '');

  // 2) retire() on library switch clears state, cancels in-flight, and blocks future starts/late writes
  const retiredRun = session.start();
  const d3 = await ctrl.waitForDispatch(s3.sourceId, 1);
  const d4 = await ctrl.waitForDispatch(s4.sourceId, 1);
  const retiredSnap = session.retire();
  assert.equal(retiredSnap.retired, true);
  assert.equal(retiredSnap.running, false);
  assert.equal(retiredSnap.items.length, 0);
  assert.equal(d3.context.isCurrent(), false);
  assert.equal(d4.context.isCurrent(), false);

  d3.reject(new Error('late error after retire'));
  d4.resolve(makeOutcome(s4.sourceId, true, coreSteps(undefined, 'L2')));
  await retiredRun;
  assert.equal(session.snapshot().items.length, 0);
  assert.equal(session.snapshot().runError, '');

  // Attempting to reopen or restart a retired session is a fail-closed no-op
  session.open([s3.sourceId], allSources);
  await session.start();
  assert.equal(session.snapshot().retired, true);
  assert.equal(session.snapshot().items.length, 0);
  assert.equal(session.snapshot().running, false);

  // 3) shutdown() and hostCurrent=false runtime replacement prevent stale writes
  const ctrl2 = createControlledRunner();
  const session2 = new SourceCheckSession({
    runner: ctrl2.runner,
    isHostCurrent: () => hostCurrent,
  });
  session2.open([s1.sourceId, s2.sourceId], allSources);
  const run2 = session2.start();
  const d1b = await ctrl2.waitForDispatch(s1.sourceId, 1);
  const d2b = await ctrl2.waitForDispatch(s2.sourceId, 1);
  hostCurrent = false;
  assert.equal(d1b.context.isCurrent(), false);
  assert.equal(d2b.context.isCurrent(), false);
  d1b.resolve(makeOutcome(s1.sourceId, true, coreSteps(undefined, 'L2')));
  d2b.reject(new Error('late error after hostCurrent false'));
  await run2;
  assert.equal(session2.snapshot().items[0].outcome, undefined);
  assert.equal(session2.snapshot().running, false);

  const shutSnap = session2.shutdown();
  assert.equal(shutSnap.retired, true);
  assert.equal(shutSnap.lastStopReason, 'shutdown');
});

test('U05: live sources updates merge cleanly while sheet is hidden without dropping valid outcomes or retaining drifted ones', async () => {
  const s1 = makeSource('https://merge-1.example/', 'Merge1', true, 'v1');
  const s2 = makeSource('https://merge-2.example/', 'Merge2', true, 'v1');
  const s3 = makeSource('https://merge-3.example/', 'Merge3', true, 'v1');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  session.open([s1.sourceId, s2.sourceId, s3.sourceId], [s1, s2, s3]);
  session.attachView();
  const runPromise = session.start();

  const d1 = await ctrl.waitForDispatch(s1.sourceId, 1);
  const d2 = await ctrl.waitForDispatch(s2.sourceId, 1);

  // s1 completes with rule failure against v1; s2 is in-flight; s3 is pending
  const s1RuleFail = coreFailureOutcome(s1.sourceId, 'L2', 'rule_syntax', 'L2: invalid rule');
  s1RuleFail.report!.ruleDigest = 'v1';
  d1.resolve(s1RuleFail);
  const d3 = await ctrl.waitForDispatch(s3.sourceId, 1);

  // Hide sheet and push live source updates:
  // - s1 was disabled (same version v1 -> keep outcome, update enabled=false)
  // - s2 drifted to v2 while in-flight (keep active=true, update sourceVersion='v2')
  // - s3 was deleted while active (keep active=true until done, or merge keeps active deleted)
  session.detachView();
  session.updateSources([
    { ...s1, enabled: false, sourceVersion: 'v1' },
    { ...s2, sourceVersion: 'v2' },
  ]);

  const hiddenSnap = session.snapshot();
  assert.equal(hiddenSnap.items.length, 3);
  assert.equal(hiddenSnap.items[0].source.enabled, false);
  assert.equal(hiddenSnap.items[0].outcome?.traceId, s1RuleFail.traceId);
  assert.deepEqual(hiddenSnap.summary.recommendedDisableIds, []);
  assert.equal(hiddenSnap.items[1].source.sourceVersion, 'v2');
  assert.equal(hiddenSnap.items[1].active, true);

  // s2 resolves with stale v1 outcome -> applyCheckItemResult discards stale outcome
  const s2StaleV1 = makeOutcome(s2.sourceId, true, coreSteps(undefined, 'L2'));
  s2StaleV1.report!.ruleDigest = 'v1';
  d2.resolve(s2StaleV1);
  d3.resolve(makeOutcome(s3.sourceId, true, coreSteps(undefined, 'L2')));
  await runPromise;

  // Another source list update after completion drops deleted inactive s3
  session.updateSources([
    { ...s1, enabled: false, sourceVersion: 'v1' },
    { ...s2, sourceVersion: 'v2' },
  ]);

  session.attachView();
  const reopened = session.snapshot();
  assert.equal(reopened.items.length, 2);
  assert.equal(reopened.items[0].source.enabled, false);
  assert.equal(reopened.items[0].outcome?.traceId, s1RuleFail.traceId);
  assert.equal(reopened.items[1].source.sourceVersion, 'v2');
  assert.equal(reopened.items[1].outcome, undefined);
});

test('U05: onRunCompleted rejection in startSingle and recheckOne preserves confirmed item outcome', async () => {
  const s1 = makeSource('https://single-reload-fail.example/', 'SingleReloadFail');
  const s2 = makeSource('https://batch-reload-fail.example/', 'BatchReloadFail');

  let failReload = true;
  const singleCtrl = createControlledRunner();
  const singleSession = new SourceCheckSession({
    runner: {
      checkSource: singleCtrl.runner.checkSource,
      onRunCompleted: () => {
        if (failReload) throw new Error('source.list failed after check');
      },
    },
  });
  singleSession.open([s1.sourceId], [s1]);
  const singleRun = singleSession.start();
  const singleDispatch = await singleCtrl.waitForDispatch(s1.sourceId, 1);
  const confirmedSingle = makeOutcome(s1.sourceId, true, coreSteps(undefined, 'L2'));
  singleDispatch.resolve(confirmedSingle);
  await singleRun;

  const singleSnap = singleSession.snapshot();
  assert.equal(singleSnap.items[0].outcome?.traceId, confirmedSingle.traceId);
  assert.equal(singleSnap.items[0].error, undefined);
  assert.equal(singleSnap.runError, 'source.list failed after check');
  assert.equal(singleSnap.lastRunDisposition, 'failed');

  const batchCtrl = createControlledRunner();
  const batchSession = new SourceCheckSession({
    runner: {
      checkSource: batchCtrl.runner.checkSource,
      onRunCompleted: () => {
        if (failReload) throw new Error('recheck reload failed');
      },
    },
  });
  batchSession.open([s1.sourceId, s2.sourceId], [s1, s2]);
  failReload = false;
  const initRun = batchSession.start();
  (await batchCtrl.waitForDispatch(s1.sourceId, 1)).resolve(makeOutcome(s1.sourceId, true, coreSteps(undefined, 'L2')));
  (await batchCtrl.waitForDispatch(s2.sourceId, 1)).resolve(coreFailureOutcome(s2.sourceId, 'L2', 'network', 'timeout'));
  await initRun;

  failReload = true;
  const recheckRun = batchSession.recheckOne(s2.sourceId);
  const recheckDispatch = await batchCtrl.waitForDispatch(s2.sourceId, 2);
  const confirmedRecheck = makeOutcome(s2.sourceId, true, coreSteps(undefined, 'L2'));
  recheckDispatch.resolve(confirmedRecheck);
  await recheckRun;

  const recheckSnap = batchSession.snapshot();
  assert.equal(recheckSnap.items[1].outcome?.traceId, confirmedRecheck.traceId);
  assert.equal(recheckSnap.items[1].error, undefined);
  assert.equal(recheckSnap.runError, 'recheck reload failed');
  assert.equal(recheckSnap.lastRunDisposition, 'failed');
});

test('U05: host invalidation mid-flight during startSingle and recheckOne still runs finishRunGeneration via finally', async () => {
  const s1 = makeSource('https://host-drop-1.example/', 'HostDrop1');
  const s2 = makeSource('https://host-drop-2.example/', 'HostDrop2');

  let singleAlive = true;
  const singleCtrl = createControlledRunner();
  const singleSession = new SourceCheckSession({
    runner: singleCtrl.runner,
    isHostCurrent: () => singleAlive,
  });
  singleSession.open([s1.sourceId], [s1]);
  const singleRun = singleSession.start();
  const d1 = await singleCtrl.waitForDispatch(s1.sourceId, 1);
  singleAlive = false;
  d1.resolve(makeOutcome(s1.sourceId, true, coreSteps(undefined, 'L2')));
  await singleRun;
  const afterSingle = singleSession.snapshot();
  assert.equal(afterSingle.running, false);
  assert.equal(afterSingle.lastRunDisposition, 'stopped');
  assert.equal(afterSingle.lastStopReason, 'retired');
  assert.equal(afterSingle.items[0].active, false);

  let batchAlive = true;
  const batchCtrl = createControlledRunner();
  const batchSession = new SourceCheckSession({
    runner: batchCtrl.runner,
    isHostCurrent: () => batchAlive,
  });
  batchSession.open([s1.sourceId, s2.sourceId], [s1, s2]);
  const batchRun = batchSession.start();
  (await batchCtrl.waitForDispatch(s1.sourceId, 1)).resolve(makeOutcome(s1.sourceId, true, coreSteps(undefined, 'L2')));
  (await batchCtrl.waitForDispatch(s2.sourceId, 1)).resolve(coreFailureOutcome(s2.sourceId, 'L2', 'network', 'timeout'));
  await batchRun;

  const recheckRun = batchSession.recheckOne(s2.sourceId);
  const dRecheck = await batchCtrl.waitForDispatch(s2.sourceId, 2);
  batchAlive = false;
  dRecheck.reject(new Error('late error after host loss'));
  await recheckRun;
  const afterRecheck = batchSession.snapshot();
  assert.equal(afterRecheck.rechecking, false);
  assert.equal(afterRecheck.recheckingId, '');
  assert.equal(afterRecheck.lastRunDisposition, 'stopped');
  assert.equal(afterRecheck.lastStopReason, 'retired');
  assert.equal(afterRecheck.items[1].active, false);
});

test('Spec #4: single target deleted and re-imported with same ID refreshes item and allows re-run', async () => {
  const sV1 = makeSource('https://reimport-single.example/', 'SingleSource', true, 'v1');
  const sV2 = makeSource('https://reimport-single.example/', 'SingleSourceV2', true, 'v2');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  // 1. Open [S(v1)], run, finish with rule failure -> recommendedDisableIds=['S'].
  session.open([sV1.sourceId], [sV1]);
  session.attachView();
  const run1 = session.start();
  const d1 = await ctrl.waitForDispatch(sV1.sourceId, 1);
  const failV1 = coreFailureOutcome(sV1.sourceId, 'L2', 'rule_syntax', 'L2: v1 rule broken');
  failV1.report!.ruleDigest = 'v1';
  d1.resolve(failV1);
  await run1;
  assert.deepEqual(session.snapshot().summary.recommendedDisableIds, [sV1.sourceId]);

  // 2. Detach, delete S -> items becomes [].
  session.detachView();
  session.updateSources([]);
  assert.equal(session.snapshot().items.length, 0);

  // 3. Re-import S(v2) and reopen ['S'] -> item refreshed as v2 with zero stale outcome/disable recommendation.
  const reopened = session.open([sV2.sourceId], [sV2]);
  assert.equal(reopened.items.length, 1);
  assert.equal(reopened.items[0].source.sourceVersion, 'v2');
  assert.equal(reopened.items[0].source.name, 'SingleSourceV2');
  assert.equal(reopened.items[0].outcome, undefined);
  assert.equal(reopened.items[0].error, undefined);
  assert.deepEqual(reopened.summary.recommendedDisableIds, []);
  assert.equal(reopened.lastRunDisposition, 'idle');

  // 4. Explicit start() dispatches checkSource 1 time against v2.
  const run2 = session.start();
  const d2 = await ctrl.waitForDispatch(sV2.sourceId, 2);
  assert.equal(d2.source.sourceVersion, 'v2');
  const passV2 = makeOutcome(sV2.sourceId, true, coreSteps(undefined, 'L2'));
  passV2.report!.ruleDigest = 'v2';
  d2.resolve(passV2);
  await run2;
  assert.equal(ctrl.startedIds.length, 2);
  assert.equal(session.snapshot().summary.passed, 1);
});

test('Spec #4: batch target deleted never resurrects while absent, and re-imported target restores fresh without old outcomes', async () => {
  const aV1 = makeSource('https://batch-a.example/', 'BatchA', true, 'va1');
  const bV1 = makeSource('https://batch-b.example/', 'BatchB', true, 'vb1');
  const bV2 = makeSource('https://batch-b.example/', 'BatchBV2', true, 'vb2');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  session.open([aV1.sourceId, bV1.sourceId], [aV1, bV1]);
  session.attachView();
  const run1 = session.start();
  const dA = await ctrl.waitForDispatch(aV1.sourceId, 1);
  const dB = await ctrl.waitForDispatch(bV1.sourceId, 1);
  const passA = makeOutcome(aV1.sourceId, true, coreSteps(undefined, 'L2'));
  passA.report!.ruleDigest = 'va1';
  dA.resolve(passA);
  const failB = coreFailureOutcome(bV1.sourceId, 'L2', 'rule_syntax', 'L2: b v1 broken');
  failB.report!.ruleDigest = 'vb1';
  dB.resolve(failB);
  await run1;

  // Expand B and inspect its logs before deleting B.
  session.toggleExpanded(bV1.sourceId);
  session.toggleLogsExpanded(bV1.sourceId);
  assert.deepEqual(session.snapshot().summary.recommendedDisableIds, [bV1.sourceId]);

  // Detach and delete B.
  session.detachView();
  session.updateSources([aV1]);

  // Reopen [A, B] while ONLY [A(v1)] exists -> must NOT restore missing B.
  const whileAbsent = session.open([aV1.sourceId, bV1.sourceId], [aV1]);
  assert.deepEqual(whileAbsent.items.map((i) => i.source.sourceId), [aV1.sourceId]);
  assert.equal(whileAbsent.items[0].outcome?.traceId, passA.traceId);
  assert.deepEqual(whileAbsent.summary.recommendedDisableIds, []);
  assert.equal(whileAbsent.view.expandedId, '');
  assert.equal(whileAbsent.view.logsExpandedId, '');

  // Now re-import B(v2) and reopen [A, B] with [A(v1), B(v2)] -> A preserved, B(v2) fresh.
  session.detachView();
  const afterReimport = session.open([aV1.sourceId, bV1.sourceId], [aV1, bV2]);
  assert.deepEqual(afterReimport.items.map((i) => i.source.sourceId), [aV1.sourceId, bV2.sourceId]);
  assert.equal(afterReimport.items[0].outcome?.traceId, passA.traceId);
  assert.equal(afterReimport.items[1].source.sourceVersion, 'vb2');
  assert.equal(afterReimport.items[1].outcome, undefined);
  assert.equal(afterReimport.items[1].error, undefined);
  assert.deepEqual(afterReimport.summary.recommendedDisableIds, []);
});

test('Spec #4: reopening same targets while task is running in background reattaches live task without duplicate dispatch', async () => {
  const s1 = makeSource('https://live-reopen.example/', 'LiveReopen', true, 'v1');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  session.open([s1.sourceId], [s1]);
  session.attachView();
  const runPromise = session.start();
  const d1 = await ctrl.waitForDispatch(s1.sourceId, 1);

  // Close sheet while running, then reopen with same target and version.
  session.detachView();
  const reopened = session.open([s1.sourceId], [s1]);
  session.attachView();
  assert.equal(reopened.running, true);
  assert.equal(reopened.items.length, 1);
  assert.equal(reopened.items[0].active, true);
  assert.equal(ctrl.startedIds.length, 1);

  const passS1 = makeOutcome(s1.sourceId, true, coreSteps(undefined, 'L2'));
  passS1.report!.ruleDigest = 'v1';
  d1.resolve(passS1);
  await runPromise;
  assert.equal(session.snapshot().running, false);
  assert.equal(session.snapshot().summary.passed, 1);
  assert.equal(ctrl.startedIds.length, 1);
});

test('Spec #4b: explicit stop and retire after delete-reimport-reopen fence late results cleanly', async () => {
  const sV1 = makeSource('https://fence-reimport.example/', 'FenceSource', true, 'v1');
  const sV2 = makeSource('https://fence-reimport.example/', 'FenceSourceV2', true, 'v2');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  session.open([sV1.sourceId], [sV1]);
  session.attachView();
  session.detachView();
  session.updateSources([]);

  const reopened = session.open([sV2.sourceId], [sV2]);
  assert.equal(reopened.items.length, 1);
  const run = session.start();
  const d1 = await ctrl.waitForDispatch(sV2.sourceId, 1);
  const stopped = session.stop();
  assert.equal(stopped.running, false);
  assert.equal(stopped.lastStopReason, 'user_stop');
  assert.equal(d1.context.isCurrent(), false);

  const passLate = makeOutcome(sV2.sourceId, true, coreSteps(undefined, 'L2'));
  passLate.report!.ruleDigest = 'v2';
  d1.resolve(passLate);
  await run;
  assert.equal(session.snapshot().items[0].outcome, undefined);
  assert.equal(session.snapshot().discardedLateResultCount, 1);

  const retired = session.retire('retired');
  assert.equal(retired.retired, true);
  assert.equal(retired.items.length, 0);
});

for (const path of ['single', 'recheck', 'batch'] as const) {
  test(`stale ${path} settlements cannot attach errors or missing reports to a newly imported source`, async () => {
    const old = makeSource('https://retiring.example/', 'Old', true, 'v1');
    const replacement = makeSource(old.sourceId, 'Replacement', true, 'v2');
    const others = path === 'batch' ? [makeSource('https://stable.example/', 'Stable')] : [];
    const ids = [old, ...others].map(item => item.sourceId);
    for (const kind of ['error', 'noReport', 'success']) {
      const ctrl = createControlledRunner();
      const session = new SourceCheckSession({ runner: ctrl.runner });
      session.open(ids, [old, ...others]);
      session.attachView();
      const run = path === 'recheck' ? session.recheckOne(old.sourceId) : session.start();
      const prior = await ctrl.waitForDispatch(old.sourceId);
      session.detachView();
      session.updateSources(others);
      session.updateSources([replacement, ...others]);
      session.open(ids, [replacement, ...others]);
      session.attachView();
      prior.context.onStage('obsolete');
      if (kind === 'error') prior.reject(new Error('obsolete-v1 timeout'));
      else if (kind === 'noReport') prior.resolve(undefined);
      else prior.resolve(makeOutcome(old.sourceId, true, coreSteps(undefined, 'L2')));
      if (others.length > 0) (await ctrl.waitForDispatch(others[0].sourceId)).reject(new Error('current failure'));
      await run;
      const snapshot = session.snapshot();
      assert.equal(snapshot.items[0].source.sourceVersion, 'v2');
      assert.equal(snapshot.items[0].error, undefined);
      assert.equal(snapshot.items[0].outcome, undefined);
      assert.equal(snapshot.items[0].active, false);
      assert.equal(snapshot.runError, '');
      assert.equal(snapshot.running, false);
      assert.equal(snapshot.recheckingId, '');
      assert.equal(snapshot.summary.failed, others.length);
      assert.deepEqual(snapshot.summary.recheckIds, ids.slice(1));
      assert.deepEqual(snapshot.summary.recommendedDisableIds, []);
      assert.deepEqual(ctrl.completedRuns, path === 'batch' ? ['batch'] : []);
      assert.equal(prior.context.isCurrent(), false);

      const retry = session.recheckOne(replacement.sourceId);
      (await ctrl.waitForDispatch(replacement.sourceId, 2)).reject(new Error('current-v2'));
      await retry;
      assert.equal(session.snapshot().items[0].error, 'current-v2');
      assert.equal(ctrl.startedIds.filter(id => id === old.sourceId).length, 2);
    }
  });
}

test('a deleted in-flight target and a changed waiting target cannot enter the batch failure count', async () => {
  const sources = ['first', 'second', 'waiting'].map(id => makeSource(id, id, true, 'v1'));
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open(sources.map(s => s.sourceId), sources);
  const run = session.start();
  const first = await ctrl.waitForDispatch('first');
  const second = await ctrl.waitForDispatch('second');
  session.updateSources([sources[1], { ...sources[2], sourceVersion: 'v2' }]);
  assert.equal(first.context.isCurrent(), false);
  assert.equal(second.context.isCurrent(), true);
  first.reject(new Error('deleted failure'));
  second.reject(new Error('retained failure'));
  await run;
  const state = session.snapshot();
  assert.deepEqual(ctrl.startedIds, ['first', 'second']);
  assert.deepEqual(state.items.map(it => it.source.sourceId), ['second', 'waiting']);
  assert.equal(state.items[1].active, false);
  assert.equal(state.items[1].error, undefined);
  assert.deepEqual(state.summary.recheckIds, ['second']);
  assert.deepEqual(state.summary.recommendedDisableIds, []);
});

for (const path of ['single', 'recheck', 'batch'] as const) {
  test(path + ' cannot publish an obsolete report after a rule changes and its digest returns', async () => {
    const original = makeSource('source', 'Source', true, 'v1');
    const ctrl = createControlledRunner();
    const session = new SourceCheckSession({ runner: ctrl.runner });
    const others = path === 'batch' ? [makeSource('other', 'Other', true, 'v1')] : [];
    const ids = [original, ...others].map(s => s.sourceId);
    session.open(ids, [original, ...others]);
    const run = path === 'recheck' ? session.recheckOne('source') : session.start();
    const old = await ctrl.waitForDispatch('source');
    session.updateSources([{ ...original, sourceVersion: 'v2' }, ...others]);
    assert.equal(old.context.isCurrent(), false);
    session.updateSources([original, ...others]);
    session.open(ids, [{ ...original }, ...others]);
    assert.equal(session.snapshot().items[0].active, true);
    old.context.onStage('obsolete stage');
    const before = session.snapshot();
    const oldIsCurrent = old.context.isCurrent();
    if (path === 'single') old.reject(new Error('obsolete timeout'));
    else old.resolve(makeOutcome('source', true, coreSteps(undefined, 'L2')));
    if (others.length > 0) (await ctrl.waitForDispatch('other')).reject(new Error('live failure'));
    await run;
    assert.equal(oldIsCurrent, false);
    assert.notEqual(before.currentStage, 'obsolete stage');
    const after = session.snapshot();
    assert.equal(after.items[0].active, false);
    assert.equal(after.items[0].error, undefined);
    assert.equal(after.items[0].outcome, undefined);
    assert.equal(after.runError, '');
    assert.deepEqual(after.summary.recheckIds, ids.slice(1));
    assert.deepEqual(ctrl.completedRuns, path === 'batch' ? ['batch'] : []);
    const retry = session.recheckOne('source');
    const fresh = await ctrl.waitForDispatch('source', 2);
    assert.equal(fresh.context.isCurrent(), true);
    fresh.reject(new Error('new failure'));
    await retry;
    assert.equal(session.snapshot().items[0].error, 'new failure');
  });
}

test('a waiting batch target cannot regain its dispatch on a matching digest after replacement', async () => {
  const ids = ['first', 'second', 'changed', 'removed', 'untouched'];
  const sources = ids.map(id => makeSource(id, id, true, 'v1'));
  const ctrl = createControlledRunner();
  const dispatched: string[] = [];
  const session = new SourceCheckSession({ runner: {
    checkSource: async (source, options, context) => {
      dispatched.push(source.sourceId);
      if (dispatched.length <= 2) return ctrl.runner.checkSource(source, options, context);
      return makeOutcome(source.sourceId, true, coreSteps(undefined, 'L2'));
    },
  } });
  session.open(ids, sources);
  const run = session.start();
  const first = await ctrl.waitForDispatch('first');
  const second = await ctrl.waitForDispatch('second');
  session.updateSources([sources[0], sources[1], { ...sources[2], sourceVersion: 'v2' }, sources[4]]);
  session.open(ids, sources.map(s => ({ ...s })));
  first.resolve(undefined);
  second.resolve(undefined);
  await run;
  assert.deepEqual(dispatched, ['first', 'second', 'untouched']);
  assert.deepEqual(session.snapshot().summary.recheckIds, ['first', 'second']);
});

test('an in-flight check cannot publish a timeout after a direct source revision change without deleting the row', async () => {
  const original = makeSource('source', 'Source', true, 'v1');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open(['source'], [original]);
  const run = session.start();
  const old = await ctrl.waitForDispatch('source');
  session.updateSources([{ ...original, sourceVersion: 'v2' }]);
  old.context.onStage('v1 late stage');
  assert.notEqual(session.snapshot().currentStage, 'v1 late stage');
  old.reject(new Error('late timeout'));
  await run;
  const state = session.snapshot();
  assert.equal(state.items[0].active, false);
  assert.equal(state.items[0].error, undefined);
  assert.equal(state.runError, '');
  assert.deepEqual(state.summary.recheckIds, []);
  assert.equal(state.lastRunDisposition, 'idle');
});

test('batch session consumes synthetic diagnostic outcomes out of order and keeps rows, filters, summary, actions, footer and reports view aligned', async () => {
  const version = 'a'.repeat(64);
  const variants: Array<[string, ReceiptVariant]> = [
    ['pass', 'pass'],
    ['network', 'network'],
    ['rule', 'rule'],
    ['cancelled', 'cancelled'],
    ['unsupported', 'notSupported'],
    ['drift', 'versionDrift'],
  ];
  const sources = variants.map(([id]) => makeSource(`https://receipt-${id}.example/`, id, true, version));
  const ids = sources.map((source) => source.sourceId);
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open(ids, sources);
  session.attachView();
  session.setConfig({ depthIndex: 4 });
  const run = session.start();

  const d0 = await ctrl.waitForDispatch(ids[0], 1);
  const d1 = await ctrl.waitForDispatch(ids[1], 1);
  assert.deepEqual(ctrl.startedIds, [ids[0], ids[1]]);

  // Running phase: rows, footer, and fail-filter visibility come from the session projection.
  let snap = session.snapshot();
  assert.equal(snap.running, true);
  assert.equal(snap.summary.done, 0);
  assert.equal(snap.footerState.phase, 'running');
  assert.equal(snap.footerState.primaryLabel, '停止检测');
  assert.equal(snap.footerState.primaryIcon, 'stop');
  assert.equal(snap.footerState.primaryTone, 'danger');
  assert.equal(snap.footerState.primaryEnabled, true);
  assert.deepEqual(
    snap.rows.filter((row) => row.kind === 'summary').map((row) => row.status),
    ['running', 'running', 'pending', 'pending', 'pending', 'pending'],
  );
  assert.equal(snap.rows.some((row) => row.kind === 'actions'), false);
  session.setFilter('fail');
  snap = session.snapshot();
  assert.deepEqual(
    snap.rows.filter((row) => row.kind === 'summary').map((row) => `${row.sourceId}=${row.status}`),
    [`${ids[0]}=running`, `${ids[1]}=running`],
  );
  session.setFilter('all');

  const outcomesBySource = new Map<string, SourceCheckOutcome>();
  const networkOutcome = syntheticCheckOutcome(ids[1], 'network', version);
  outcomesBySource.set(ids[1], networkOutcome);
  // Second dispatched source settles before the first one: receipts arrive out of order.
  d1.resolve(networkOutcome);
  const d2 = await ctrl.waitForDispatch(ids[2], 1);
  session.toggleExpanded(ids[1]);
  session.toggleLogsExpanded(ids[1]);
  snap = session.snapshot();
  assert.equal(snap.summary.done, 1);
  assert.equal(snap.summary.failed, 1);
  assert.equal(snap.summary.network, 1);
  assert.equal(snap.items[1].outcome?.traceId, networkOutcome.traceId);
  assert.equal(snap.rows.find((row) => row.id === `batch-summary:${ids[1]}`)?.status, 'network');
  assert.equal(snap.rows.find((row) => row.id === `batch-summary:${ids[1]}`)?.detail, '网络异常');
  assert.equal(snap.rows.find((row) => row.id === `batch-step:${ids[1]}:L2`)?.detail, '失败 · 网络请求失败');
  assert.equal(snap.rows.find((row) => row.id === `batch-error:${ids[1]}`)?.detail, '连接目标站点超时或被拒绝');
  assert.equal(snap.rows.find((row) => row.id === `batch-log:${ids[1]}:raw`)?.title, '原始信息：L2: host HTTP failed: timeout');
  assert.equal(snap.rows.find((row) => row.id === `batch-log:${ids[1]}:0`)?.status, 'fail');
  const busyActions = snap.rows.find((row) => row.id === `batch-actions:${ids[1]}`);
  assert.ok(busyActions);
  assert.equal(busyActions.status, 'network');
  assert.equal(busyActions.actionBusy, true);
  assert.equal(busyActions.actionBlocked, false);

  for (const [index, variant] of [
    [2, 'rule'],
    [3, 'cancelled'],
    [4, 'notSupported'],
    [5, 'versionDrift'],
  ] as const) {
    const dispatch = index === 2 ? d2 : await ctrl.waitForDispatch(ids[index], 1);
    const outcome = syntheticCheckOutcome(ids[index], variant, version);
    outcomesBySource.set(ids[index], outcome);
    dispatch.resolve(outcome);
  }
  await setImmediate();
  assert.deepEqual(ctrl.startedIds, ids);
  snap = session.snapshot();
  assert.equal(snap.running, true);
  assert.equal(snap.summary.done, 5);
  assert.equal(snap.items[0].active, true);
  assert.equal(snap.items[0].outcome, undefined);
  assert.equal(snap.items[1].outcome?.traceId, networkOutcome.traceId);
  assert.equal(snap.items[2].outcome?.sourceId, ids[2]);
  assert.equal(snap.items[3].outcome?.sourceId, ids[3]);
  assert.equal(snap.items[4].outcome?.sourceId, ids[4]);
  assert.equal(snap.items[5].outcome?.sourceId, ids[5]);

  const passOutcome = syntheticCheckOutcome(ids[0], 'pass', version);
  outcomesBySource.set(ids[0], passOutcome);
  d0.resolve(passOutcome);
  await run;

  snap = session.snapshot();
  assert.equal(snap.running, false);
  assert.equal(snap.footerState.phase, 'done');
  assert.equal(snap.footerState.primaryLabel, '重新检测');
  assert.equal(snap.footerState.secondaryLabel, '重测失败 (2)');
  assert.equal(snap.footerState.secondaryEnabled, true);
  assert.equal(snap.summary.total, 6);
  assert.equal(snap.summary.done, 6);
  assert.equal(snap.summary.passed, 1);
  assert.equal(snap.summary.failed, 2);
  assert.equal(snap.summary.network, 1);
  assert.equal(snap.summary.rule, 1);
  assert.equal(snap.summary.incomplete, 2);
  assert.equal(snap.summary.notSupported, 1);
  assert.equal(snap.summary.other, 0);
  assert.deepEqual(snap.summary.recheckIds, [ids[1], ids[2]]);
  assert.deepEqual(snap.summary.recommendedDisableIds, [ids[2]]);
  assert.deepEqual(collectDisableExpectedVersions(snap.items, snap.summary.recommendedDisableIds), {
    [ids[2]]: version,
  });
  assert.deepEqual(
    snap.rows.filter((row) => row.kind === 'summary').map((row) => `${row.sourceId}=${row.status}/${row.detail}`),
    [
      `${ids[0]}=pass/通过`,
      `${ids[1]}=network/网络异常`,
      `${ids[2]}=rule/规则失效`,
      `${ids[3]}=incomplete/检测未完成`,
      `${ids[4]}=notSupported/能力不支持`,
      `${ids[5]}=incomplete/检测未完成`,
    ],
  );

  session.toggleExpanded(ids[2]);
  session.toggleLogsExpanded(ids[2]);
  snap = session.snapshot();
  assert.equal(snap.rows.find((row) => row.id === `batch-summary:${ids[2]}`)?.expanded, true);
  assert.equal(snap.rows.find((row) => row.id === `batch-step:${ids[2]}:L2`)?.detail, '失败 · 缺少对应规则');
  assert.equal(snap.rows.find((row) => row.id === `batch-error:${ids[2]}`)?.title, '规则失效');
  assert.equal(snap.rows.find((row) => row.id === `batch-error:${ids[2]}`)?.detail, '规则缺少必要字段或语法存在问题');
  assert.equal(snap.rows.find((row) => row.id === `batch-log:${ids[2]}:raw`)?.title, '原始信息：L2: missing search rule');
  assert.equal(snap.rows.find((row) => row.id === `batch-log:${ids[2]}:0`)?.status, 'fail');
  const ruleActions = snap.rows.find((row) => row.id === `batch-actions:${ids[2]}`);
  assert.ok(ruleActions);
  assert.equal(ruleActions.status, 'rule');
  assert.equal(ruleActions.enabled, true);
  assert.equal(ruleActions.actionBusy, false);
  assert.equal(ruleActions.actionBlocked, false);

  session.setFilter('fail');
  assert.deepEqual(
    session.snapshot().rows.filter((row) => row.kind === 'summary').map((row) => row.sourceId),
    [ids[1], ids[2]],
  );
  session.setFilter('pass');
  assert.deepEqual(
    session.snapshot().rows.filter((row) => row.kind === 'summary').map((row) => row.sourceId),
    [ids[0]],
  );
  session.setFilter('all');

  const resolutionOrder = [ids[1], ids[2], ids[3], ids[4], ids[5], ids[0]];
  const reports = resolutionOrder.map((id) => outcomesBySource.get(id)!);
  const flatRows = sourceCheckRows(sources, ids, reports);
  assert.deepEqual(
    flatRows.filter((row) => row.kind === 'source').map((row) => row.id),
    ids.map((id) => `source:${id}`),
  );
  const reportRowOf = (id: string) => flatRows.find((row) => row.kind === 'report' && row.text === id)!;
  assert.equal(reportRowOf(ids[0]).status, 'pass');
  assert.equal(reportRowOf(ids[1]).status, 'fail');
  assert.equal(reportRowOf(ids[1]).detail, 'L2: host HTTP failed: timeout');
  assert.equal(reportRowOf(ids[2]).status, 'fail');
  assert.equal(reportRowOf(ids[3]).status, 'cancelled');
  assert.equal(reportRowOf(ids[4]).status, 'not_supported');
  assert.equal(reportRowOf(ids[5]).detail, 'L2: source version changed');
  assert.ok(reportRowOf(ids[5]).id.includes(JSON.stringify(ids[5])));
  assert.equal(
    flatRows.find((row) => row.kind === 'step' && row.id === `${reportRowOf(ids[2]).id}:step:1`)?.detail,
    snap.rows.find((row) => row.id === `batch-step:${ids[2]}:L2`)?.detail,
  );
});

test('an outcome with a stale ruleDigest is fenced before rows, summary, actions and disable recommendations', async () => {
  const source = makeSource('https://stale-receipt.example/', 'StaleReceipt', true, 'a'.repeat(64));
  const stale = syntheticCheckOutcome(source.sourceId, 'rule', 'b'.repeat(64));
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open([source.sourceId], [source]);
  session.attachView();
  session.setConfig({ depthIndex: 4 });
  const run = session.start();
  const dispatch = await ctrl.waitForDispatch(source.sourceId, 1);
  dispatch.resolve(stale);
  await run;

  const snap = session.snapshot();
  assert.equal(snap.items[0].active, false);
  assert.equal(snap.items[0].outcome, undefined);
  assert.equal(snap.items[0].error, undefined);
  assert.equal(snap.summary.done, 0);
  assert.equal(snap.summary.failed, 0);
  assert.deepEqual(snap.summary.recheckIds, []);
  assert.deepEqual(snap.summary.recommendedDisableIds, []);
  assert.deepEqual(
    snap.rows.map((row) => `${row.kind}:${row.status}`),
    ['summary:pending', 'step:pending', 'step:pending', 'step:pending', 'step:pending', 'step:pending'],
  );
  assert.equal(snap.footerState.phase, 'idle');
  assert.equal(snap.footerState.primaryLabel, '开始检测');
  assert.equal(snap.lastRunDisposition, 'idle');
});

// Unmodified terminal events from Reader-Core ddfaaf692 Runtime::send, using an
// isolated source. Hold the L2 http.execute, cancel one run, change the name
// during the second, then restore the exact definition and complete a third
// run with HTTP 503. Each source.list includes v2 history.
const wire = JSON.parse(readFileSync(new URL('./fixtures/source-check-core-wire.json', import.meta.url), 'utf8'));

function checkResult(event: unknown) {
  const parsed = parseReaderCoreEvent(JSON.stringify(event));
  assert.equal(parsed.type, 'result');
  return parsed;
}

function checkCatalog(event: unknown): BookSource[] {
  return decodeSourceList(checkResult(event).data['sources'], true, 2, false, true);
}

function failedSelection(sources: BookSource[]) {
  return projectSourceCatalog(sources, undefined, { query: '', group: '', type: 0, status: 3, adding: false },
    sources.map(source => source.sourceId), true, false, false, 'day');
}

async function replayCheck(event: unknown) {
  const [source] = checkCatalog(wire.start);
  const result = checkResult(event);
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open([source.sourceId], [source]);
  session.setConfig({ depthIndex: 4 });
  const run = session.start();
  const dispatch = await ctrl.waitForDispatch(source.sourceId, 1);
  dispatch.resolve(readSourceCheckResults(result.data, result.requestId, [], [source.sourceId],
    'search', ['L1', 'L2', 'L3', 'L4', 'L5'], 180000, 2)[0]);
  await run;
  const snap = session.snapshot();
  const outcome = snap.items[0].outcome!;
  const flatRows = sourceCheckRows([source], [source.sourceId], [outcome]);
  return { source, snap, outcome, flatRows };
}

test('a source changed during L2 stays incomplete after restoring the same definition and loading its saved history', async () => {
  const { source, snap, outcome, flatRows } = await replayCheck(wire.changedDuringSearch);
  assert.equal(classifySourceCheckOutcome(outcome), 'incomplete');
  assert.equal(snap.summary.done, 1);
  assert.equal(snap.summary.incomplete, 1);
  assert.equal(snap.summary.failed, 0);
  assert.deepEqual(snap.summary.recheckIds, []);
  assert.deepEqual(snap.summary.recommendedDisableIds, []);
  assert.equal(snap.rows.find(row => row.kind === 'summary')?.status, 'incomplete');
  const report = flatRows.find(row => row.kind === 'report')!;
  assert.notEqual(report.status, 'fail');
  assert.equal(report.detail, outcome.failureReason);
  // The stage failed its version check. That diagnostic must remain intact even
  // though it cannot establish a failure of the restored source.
  const step = flatRows.find(row => row.kind === 'step' && row.text === 'L2')!;
  assert.equal(step.status, 'fail');
  assert.equal(step.detail, '失败 · 检测期间规则已变更');
  assert.equal(snap.rows.find(row => row.kind === 'step' && row.subtitle === 'L2')?.detail, step.detail);

  const [changed] = checkCatalog(wire.beforeRestore);
  assert.notEqual(changed.sourceVersion, source.sourceVersion);
  assert.equal(changed.checkReports?.[0].stale, true);
  assert.equal(changed.checkState, undefined);
  const restored = checkCatalog(wire.afterRestore);
  assert.equal(restored[0].sourceVersion, source.sourceVersion);
  assert.equal(restored[0].checkReports?.[0].stale, false);
  assert.deepEqual(restored[0].checkReports?.[0].report, outcome.report);
  assert.equal(restored[0].checkState, 'unchecked');
  assert.match(restored[0].lastCheckSummary ?? '', /^历史 · 搜索 L1、L2、L3、L4、L5 未完成/);
  assert.match(changed.lastCheckSummary ?? '', /^已过期 · 搜索 L1、L2、L3、L4、L5 未完成/);
  assert.equal(sourceCheckTone(restored[0]), 'unchecked');
  assert.equal(sourceStatusCounts(restored, undefined, '', 0, '', false).error, 0);
  const failed = failedSelection(restored);
  assert.deepEqual(failed.rows, []);
  assert.deepEqual(failed.selected, []);
  assert.deepEqual(failed.disable, []);
});

test('an in-flight Core cancellation is an error event with no terminal report or failed selection', async () => {
  const [source] = checkCatalog(wire.start);
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open([source.sourceId], [source]);
  session.setConfig({ depthIndex: 4 });
  const run = session.start();
  const dispatch = await ctrl.waitForDispatch(source.sourceId, 1);
  dispatch.context.onStage('L2');
  session.stop();
  const event = parseReaderCoreEvent(JSON.stringify(wire.cancelled));
  assert.equal(event.type, 'error');
  assert.equal(event.error.code, 'CANCELLED');
  dispatch.reject(new ReaderCoreRequestError(event));
  await run;
  const snap = session.snapshot();
  assert.equal(snap.lastRunDisposition, 'stopped');
  assert.equal(snap.items[0].outcome, undefined);
  assert.equal(snap.summary.done, 0);
  assert.equal(snap.summary.failed, 0);
  assert.deepEqual(snap.summary.recheckIds, []);
  assert.deepEqual(snap.summary.recommendedDisableIds, []);
  const reports = snap.items.flatMap(item => item.outcome ? [item.outcome] : []);
  assert.deepEqual(sourceCheckRows([source], [source.sourceId], reports).map(row => row.kind), ['source']);
  const saved = checkCatalog(wire.afterCancel);
  assert.deepEqual(saved[0].checkReports, []);
  assert.equal(saved[0].checkState, undefined);
  assert.equal(sourceCheckTone(saved[0]), 'unchecked');
  assert.deepEqual(failedSelection(saved).rows, []);
});

test('a real L2 HTTP failure with blocked downstream steps remains a failure in session, history and selection', async () => {
  const { source, snap, outcome, flatRows } = await replayCheck(wire.unavailable);
  assert.equal(snap.summary.network, 1);
  assert.equal(snap.summary.failed, 1);
  assert.deepEqual(snap.summary.recheckIds, [source.sourceId]);
  assert.deepEqual(snap.summary.recommendedDisableIds, []);
  assert.equal(flatRows.find(row => row.kind === 'report')?.status, 'fail');
  assert.deepEqual(flatRows.filter(row => row.kind === 'step').map(row => row.status),
    ['pass', 'fail', 'blocked', 'blocked', 'blocked']);
  const saved = checkCatalog(wire.afterUnavailable);
  assert.deepEqual(saved[0].checkReports?.[0].report, outcome.report);
  assert.equal(saved[0].checkState, 'failed');
  assert.match(saved[0].lastCheckSummary ?? '', /未通过/);
  assert.equal(sourceStatusCounts(saved, undefined, '', 0, '', false).error, 1);
  assert.deepEqual(failedSelection(saved).selected, [source.sourceId]);
});

test('real session fences a late receipt after target version update and keeps rows, summary, actions and disable versions aligned', async () => {
  const sA = makeSource('https://version-a.example/', 'VersionA', true, 'v1');
  const sB = makeSource('https://version-b.example/', 'VersionB', true, 'v1');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open([sA.sourceId, sB.sourceId], [sA, sB]);
  session.attachView();
  const run = session.start();
  const dA = await ctrl.waitForDispatch(sA.sourceId, 1);
  const dB = await ctrl.waitForDispatch(sB.sourceId, 1);

  // B drifts to v2 while its v1 check is still in flight; A stays on v1.
  session.updateSources([sA, { ...sB, sourceVersion: 'v2' }]);
  const updated = session.snapshot();
  assert.deepEqual(
    updated.rows.filter((row) => row.kind === 'summary').map((row) => `${row.id}=${row.status}/${row.detail}`),
    [`batch-summary:${sA.sourceId}=running/检测中`, `batch-summary:${sB.sourceId}=running/检测中`],
  );
  assert.equal(updated.summary.total, 2);
  assert.equal(updated.summary.done, 0);

  const staleB = coreFailureOutcome(sB.sourceId, 'L2', 'rule_syntax', 'L2: stale v1 rule failure');
  staleB.report!.ruleDigest = 'v1';
  dB.resolve(staleB);
  const ruleA = coreFailureOutcome(sA.sourceId, 'L2', 'rule_syntax', 'L2: v1 rule failure');
  ruleA.report!.ruleDigest = 'v1';
  dA.resolve(ruleA);
  await run;

  const projection = { scheme: 'night', reduceMotion: true, actionBlocked: true };
  const snap = session.snapshot(projection);
  assert.equal(snap.discardedLateResultCount, 1);
  assert.equal(snap.summary.total, 2);
  assert.equal(snap.summary.done, 1);
  assert.equal(snap.summary.failed, 1);
  assert.equal(snap.summary.rule, 1);
  assert.deepEqual(snap.summary.recheckIds, [sA.sourceId]);
  assert.deepEqual(snap.summary.recommendedDisableIds, [sA.sourceId]);
  const itemB = snap.items.find((item) => item.source.sourceId === sB.sourceId);
  assert.ok(itemB);
  assert.equal(itemB.source.sourceVersion, 'v2');
  assert.equal(itemB.active, false);
  assert.equal(itemB.outcome, undefined);
  assert.equal(itemB.error, undefined);
  assert.deepEqual(collectDisableExpectedVersions(snap.items, snap.summary.recommendedDisableIds), {
    [sA.sourceId]: 'v1',
  });
  assert.deepEqual(
    snap.rows.filter((row) => row.kind === 'summary').map((row) => `${row.id}=${row.status}/${row.detail}`),
    [`batch-summary:${sA.sourceId}=rule/规则失效`, `batch-summary:${sB.sourceId}=pending/待检`],
  );
  assert.equal(snap.rows.every((row) => row.scheme === 'night' && row.reduceMotion === true), true);
  assert.equal(snap.rows.some((row) => row.kind === 'actions'), false);
  assert.equal(snap.footerState.phase, 'done');
  assert.equal(snap.footerState.primaryLabel, '重新检测');
  assert.equal(snap.footerState.secondaryLabel, '重测失败 (1)');
  assert.equal(snap.footerState.secondaryEnabled, true);

  session.toggleExpanded(sA.sourceId);
  const expanded = session.snapshot(projection);
  const ruleStep = expanded.rows.find((row) => row.id === `batch-step:${sA.sourceId}:L2`);
  assert.ok(ruleStep);
  assert.equal(ruleStep.detail, '失败 · 规则语法有误');
  const actions = expanded.rows.find((row) => row.id === `batch-actions:${sA.sourceId}`);
  assert.ok(actions);
  assert.equal(actions.status, 'rule');
  assert.equal(actions.enabled, true);
  assert.equal(actions.actionBusy, false);
  assert.equal(actions.actionBlocked, true);
  assert.equal(sourceCheckSheetRowChanged(actions, { ...actions, actionBlocked: false }), true);
  const idleProjection = session.snapshot({ scheme: 'night', reduceMotion: true, actionBlocked: false });
  const idleActions = idleProjection.rows.find((row) => row.id === `batch-actions:${sA.sourceId}`);
  assert.ok(idleActions);
  assert.equal(idleActions.actionBlocked, false);

  // Once A's sourceVersion also drifts, the old outcome is cleared and disable eligibility disappears.
  session.updateSources([{ ...sA, sourceVersion: 'v2' }, { ...sB, sourceVersion: 'v2' }]);
  const drifted = session.snapshot();
  assert.deepEqual(drifted.summary.recommendedDisableIds, []);
  assert.equal(drifted.summary.done, 0);
  assert.equal(drifted.items[0].outcome, undefined);
  assert.equal(drifted.footerState.phase, 'idle');
  assert.equal(drifted.footerState.primaryLabel, '开始检测');
  assert.equal(drifted.footerState.primaryEnabled, true);
  assert.deepEqual(
    drifted.rows.filter((row) => row.kind === 'summary').map((row) => `${row.id}=${row.status}/${row.detail}`),
    [`batch-summary:${sA.sourceId}=pending/待检`, `batch-summary:${sB.sourceId}=pending/待检`],
  );
});

test('real session filter, collapsed logs, single retry, and empty-result state follow the stateless sheet projection', async () => {
  const sPass = makeSource('https://retry-pass.example/', 'RetryPass', true, 'v1');
  const sNet = makeSource('https://retry-net.example/', 'RetryNet', true, 'v1');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });
  session.open([sPass.sourceId, sNet.sourceId], [sPass, sNet]);
  session.attachView();
  session.setConfig({ depthIndex: 2 });
  const run = session.start();
  const dPass = await ctrl.waitForDispatch(sPass.sourceId, 1);
  const dNet = await ctrl.waitForDispatch(sNet.sourceId, 1);

  const passOutcome = makeOutcome(sPass.sourceId, true, coreSteps(undefined, 'L3'));
  passOutcome.report!.ruleDigest = 'v1';
  const netOutcome = makeOutcome(
    sNet.sourceId,
    false,
    coreSteps({ level: 'L2', status: 'fail', reason: 'network' }, 'L3'),
    [
      { state: 1, message: 'check started', timestampMs: 1, step: 'search' },
      { state: -1, message: 'L2 timeout', timestampMs: 2, step: 'search', errorKind: 'network' },
    ],
    'L2: host HTTP failed: timeout',
  );
  netOutcome.report!.ruleDigest = 'v1';
  dPass.resolve(passOutcome);
  dNet.resolve(netOutcome);
  await run;

  let snap = session.snapshot();
  assert.equal(snap.summary.total, 2);
  assert.equal(snap.summary.passed, 1);
  assert.equal(snap.summary.failed, 1);
  assert.equal(snap.summary.network, 1);
  assert.deepEqual(snap.summary.recheckIds, [sNet.sourceId]);
  assert.deepEqual(snap.summary.recommendedDisableIds, []);

  session.setFilter('fail');
  snap = session.snapshot();
  assert.deepEqual(snap.rows.map((row) => row.kind), ['summary']);
  assert.equal(snap.rows[0].id, `batch-summary:${sNet.sourceId}`);
  assert.equal(snap.rows[0].status, 'network');
  assert.equal(snap.rows[0].detail, '网络异常');
  assert.equal(snap.rows[0].expanded, false);

  session.toggleExpanded(sNet.sourceId);
  snap = session.snapshot();
  assert.deepEqual(snap.rows.map((row) => row.id), [
    `batch-summary:${sNet.sourceId}`,
    `batch-step:${sNet.sourceId}:L1`,
    `batch-step:${sNet.sourceId}:L2`,
    `batch-step:${sNet.sourceId}:L3`,
    `batch-error:${sNet.sourceId}`,
    `batch-log-toggle:${sNet.sourceId}`,
    `batch-actions:${sNet.sourceId}`,
  ]);
  const collapsedToggle = snap.rows.find((row) => row.id === `batch-log-toggle:${sNet.sourceId}`);
  assert.ok(collapsedToggle);
  assert.equal(collapsedToggle.title, '展开技术细节 (3)');
  assert.equal(collapsedToggle.expanded, false);
  assert.equal(snap.rows.some((row) => row.kind === 'log'), false);

  session.toggleLogsExpanded(sNet.sourceId);
  snap = session.snapshot();
  const openToggle = snap.rows.find((row) => row.id === `batch-log-toggle:${sNet.sourceId}`);
  assert.ok(openToggle);
  assert.equal(openToggle.title, '收起技术细节');
  assert.equal(openToggle.expanded, true);
  assert.deepEqual(
    snap.rows.filter((row) => row.kind === 'log').map((row) => `${row.id}=${row.status}`),
    [`batch-log:${sNet.sourceId}:raw=fail`, `batch-log:${sNet.sourceId}:0=`, `batch-log:${sNet.sourceId}:1=fail`],
  );
  assert.equal(snap.rows.find((row) => row.id === `batch-log:${sNet.sourceId}:1`)?.title, 'L2 timeout');

  // Single retry while the fail filter is active: only one dispatch for the retried target.
  const retry = session.recheckOne(sNet.sourceId);
  const dRetry = await ctrl.waitForDispatch(sNet.sourceId, 2);
  const runningRetry = session.snapshot();
  assert.equal(runningRetry.rechecking, true);
  assert.equal(runningRetry.recheckingId, sNet.sourceId);
  assert.equal(runningRetry.running, false);
  assert.equal(runningRetry.footerState.phase, 'running');
  assert.equal(runningRetry.footerState.primaryLabel, '停止检测');
  assert.equal(runningRetry.footerState.primaryEnabled, true);
  assert.deepEqual(
    runningRetry.rows.map((row) => `${row.id}=${row.status}/${row.detail}`),
    [`batch-summary:${sNet.sourceId}=running/检测中`],
  );
  // An unknown target is a no-op and cannot start or replace the in-flight single retry.
  await session.recheckOne('https://missing-retry.example/');
  assert.equal(session.snapshot().recheckingId, sNet.sourceId);
  assert.equal(session.snapshot().footerState.phase, 'running');
  assert.deepEqual(ctrl.startedIds, [sPass.sourceId, sNet.sourceId, sNet.sourceId]);

  const retryPass = makeOutcome(sNet.sourceId, true, coreSteps(undefined, 'L3'));
  retryPass.report!.ruleDigest = 'v1';
  dRetry.resolve(retryPass);
  await retry;

  snap = session.snapshot();
  assert.equal(snap.summary.passed, 2);
  assert.equal(snap.summary.failed, 0);
  assert.deepEqual(snap.summary.recheckIds, []);
  assert.deepEqual(snap.summary.recommendedDisableIds, []);
  assert.equal(snap.view.filter, 'fail');
  assert.equal(snap.view.expandedId, sNet.sourceId);
  assert.deepEqual(snap.rows, []);
  const empty = resolveSourceCheckEmptyState(snap.view.filter, snap.summary, snap.running, snap.recheckingId);
  assert.equal(empty.title, '没有未通过的书源');
  assert.equal(empty.message, '本轮检测的书源都已通过');
  assert.equal(snap.footerState.phase, 'done');
  assert.equal(snap.footerState.primaryLabel, '重新检测');
  assert.equal(snap.footerState.secondaryLabel, '');
  assert.equal(snap.footerState.secondaryEnabled, false);

  session.setFilter('all');
  snap = session.snapshot();
  assert.deepEqual(
    snap.rows.filter((row) => row.kind === 'summary').map((row) => `${row.id}=${row.status}/${row.detail}`),
    [`batch-summary:${sPass.sourceId}=pass/通过`, `batch-summary:${sNet.sourceId}=pass/通过`],
  );
  const retriedActions = snap.rows.find((row) => row.id === `batch-actions:${sNet.sourceId}`);
  assert.ok(retriedActions);
  assert.equal(retriedActions.status, 'passed');
  assert.equal(retriedActions.enabled, true);
  assert.equal(retriedActions.actionBusy, false);
  assert.equal(retriedActions.actionBlocked, false);
  assert.equal(snap.rows.some((row) => row.kind === 'step' && row.sourceId === sNet.sourceId), true);
});

test('empty and missing targets keep the sheet projection empty, idle, and non-runnable', async () => {
  const s = makeSource('https://empty-target.example/', 'EmptyTarget', true, 'v1');
  const ctrl = createControlledRunner();
  const session = new SourceCheckSession({ runner: ctrl.runner });

  const emptyOpen = session.open([], [s]);
  assert.deepEqual(emptyOpen.targetIds, []);
  assert.equal(emptyOpen.batchMode, false);
  assert.deepEqual(emptyOpen.rows, []);
  assert.equal(emptyOpen.summary.total, 0);
  assert.equal(emptyOpen.footerState.phase, 'idle');
  assert.equal(emptyOpen.footerState.primaryLabel, '开始检测');
  assert.equal(emptyOpen.footerState.primaryEnabled, false);
  assert.equal(
    resolveSourceCheckEmptyState(emptyOpen.view.filter, emptyOpen.summary, emptyOpen.running, emptyOpen.recheckingId).title,
    '没有可检测的书源',
  );

  const missing = session.open(['https://missing-target.example/'], [s]);
  assert.deepEqual(missing.targetIds, ['https://missing-target.example/']);
  assert.equal(missing.batchMode, false);
  assert.deepEqual(missing.items, []);
  assert.deepEqual(missing.rows, []);
  assert.equal(missing.summary.total, 0);
  assert.equal(missing.footerState.phase, 'idle');
  assert.equal(missing.footerState.primaryEnabled, false);
  await session.start();
  assert.deepEqual(ctrl.startedIds, []);
  assert.equal(session.snapshot().running, false);
  assert.equal(session.snapshot().footerState.phase, 'idle');
});
