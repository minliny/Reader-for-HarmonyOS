import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookSource, SourceCheckOutcome } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  buildSourceCheckSheetRows,
  initCheckItems,
  projectSourceCheckSheet,
  resolveSourceCheckEmptyState,
  resolveSourceCheckFooterState,
  SourceCheckSession,
  type SourceCheckRunContext,
  sourceCheckFailureBreakdownText,
  sourceCheckSheetRowChanged,
  summarizeSourceCheckItems,
} from '../../entry/src/main/ets/features/source/application/SourceCheckSession.ts';
import { sourceCheckChanged, sourceCheckRows } from '../../entry/src/main/ets/features/source/application/SourceCheckRows.ts';
import { readSourceCheckResults } from '../../entry/src/main/ets/features/source/application/SourceWire.ts';

function makeSource(sourceId: string, enabled = true): BookSource {
  return {
    sourceId,
    name: `Source ${sourceId}`,
    baseUrl: `https://${sourceId}.example.com`,
    enabled,
    contentKind: 'novel',
    group: '',
    order: 0,
    capabilities: { hasSearch: true, hasExplore: true },
  } as unknown as BookSource;
}

test('SourceCheckSheet presentation keeps summary/step/log row contracts deterministic', () => {
  const sources = [makeSource('s1', true), makeSource('s2', false)];
  const items = initCheckItems(['s1', 's2'], sources);
  assert.equal(summarizeSourceCheckItems(items).done, 0);

  const outcome: SourceCheckOutcome = {
    sourceId: 's2',
    traceId: 'trace-1',
    available: false,
    levelsPassed: [],
    failureReason: '正文规则未匹配',
    durationMs: 12,
    hostEvidenceCount: 0,
    mode: 'search',
    requestedLevels: ['L1'],
    logs: [{ state: -1, message: 'start check', timestampMs: 10, step: 'L1', errorKind: 'rule_syntax' }],
    report: {
      version: 2,
      mode: 'search',
      traceId: 'trace-1',
      ruleDigest: 'a'.repeat(64),
      inputDigest: 'b'.repeat(64),
      steps: [{ level: 'L1', requested: true, executed: true, status: 'fail', durationMs: 12, reason: 'rule_syntax' }],
    },
  };

  const updated = items.map(item => (item.source.sourceId === 's2' ? { ...item, outcome } : item));
  const sheetRows = buildSourceCheckSheetRows({
    batch: true,
    items: updated,
    mode: 'search',
    requestedLevels: ['L1'],
    filter: 'all',
    expandedId: 's2',
    logsExpandedId: '',
    currentStage: '',
  });
  const summaryRow = sheetRows.find(row => row.kind === 'summary' && row.sourceId === 's2');
  assert.ok(summaryRow);
  assert.equal(summaryRow.enabled, false);
  assert.equal(summaryRow.done, true);
  assert.equal(summaryRow.status, 'rule');

  const flatRows = sourceCheckRows(sources, ['s1', 's2'], [outcome]);
  assert.equal(flatRows[0]?.kind, 'source');
  const reportRow = flatRows.find(row => row.kind === 'report');
  assert.ok(reportRow);
  assert.equal(reportRow.status, 'fail');
  assert.equal(reportRow.detail, '正文规则未匹配');
  assert.equal(sourceCheckChanged(reportRow, { ...reportRow }), false);
  assert.equal(sourceCheckChanged(reportRow, { ...reportRow, status: 'pass' }), true);
});

test('resolveSourceCheckFooterState keeps a single footer dock contract across idle, running, and done phases', () => {
  const idle = resolveSourceCheckFooterState({
    running: false, rechecking: false, toggling: false, busy: false, batchMode: true,
    total: 3, done: 0, recheckCount: 0,
  });
  assert.equal(idle.primaryLabel, '开始检测');
  assert.equal(idle.primaryIcon, 'play');
  assert.equal(idle.primaryTone, 'primary');
  assert.equal(idle.primaryEnabled, true);
  assert.equal(idle.secondaryLabel, '');
  assert.equal(idle.secondaryEnabled, false);

  const running = resolveSourceCheckFooterState({
    running: true, rechecking: false, toggling: false, busy: false, batchMode: true,
    total: 3, done: 1, recheckCount: 0,
  });
  assert.equal(running.primaryLabel, '停止检测');
  assert.equal(running.primaryIcon, 'stop');
  assert.equal(running.primaryTone, 'danger');
  assert.equal(running.primaryEnabled, true);
  assert.equal(running.secondaryLabel, '');

  const runningWhileToggling = resolveSourceCheckFooterState({
    running: true, rechecking: false, toggling: true, busy: false, batchMode: true,
    total: 3, done: 1, recheckCount: 0,
  });
  assert.equal(runningWhileToggling.primaryEnabled, false);

  const doneWithFailures = resolveSourceCheckFooterState({
    running: false, rechecking: false, toggling: false, busy: false, batchMode: true,
    total: 3, done: 3, recheckCount: 2,
  });
  assert.equal(doneWithFailures.primaryLabel, '重新检测');
  assert.equal(doneWithFailures.primaryIcon, 'refresh');
  assert.equal(doneWithFailures.primaryTone, 'primary');
  assert.equal(doneWithFailures.secondaryLabel, '重测失败 (2)');
  assert.equal(doneWithFailures.secondaryEnabled, true);

  const doneSingle = resolveSourceCheckFooterState({
    running: false, rechecking: false, toggling: false, busy: false, batchMode: false,
    total: 1, done: 1, recheckCount: 1,
  });
  assert.equal(doneSingle.primaryLabel, '重新检测');
  assert.equal(doneSingle.secondaryLabel, '');
});

function networkReceipt(sourceId: string, sourceVersion: string): SourceCheckOutcome {
  const traceId = `trace-sheet-${sourceId}`;
  const steps = [
    { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 10 },
    { level: 'L2', requested: true, executed: true, status: 'fail', durationMs: 20, reason: 'network' },
    { level: 'L3', requested: true, executed: false, status: 'blocked', durationMs: 0 },
    { level: 'L4', requested: false, executed: false, status: 'not_requested', durationMs: 0 },
    { level: 'L5', requested: false, executed: false, status: 'not_requested', durationMs: 0 },
  ];
  const rawData = {
    traceId,
    results: [{
      sourceId,
      available: false,
      levelsPassed: ['L1'],
      failureReason: 'L2: host HTTP failed: timeout',
      durationMs: 100,
      report: {
        version: 2,
        mode: 'search',
        traceId,
        ruleDigest: sourceVersion,
        inputDigest: 'b'.repeat(64),
        executionOptions: { timeoutMs: 180000 },
        executionOptionsDigest: 'c'.repeat(64),
        steps,
      },
      debugLogs: [{ state: -1, msg: 'L2 timeout', timestampMs: 2, step: 'search', errorKind: 'network' }],
    }],
  };
  return readSourceCheckResults(rawData, 1, [], [sourceId], 'search', ['L1', 'L2', 'L3'], 180000, 2)[0];
}

test('session-driven single-sheet rows keep running stages, error/log rows, actions, and keyed change contracts', async () => {
  const version = 'a'.repeat(64);
  const source = makeSource('https://sheet-session.example/', true);
  source.name = 'SheetSession';
  source.sourceVersion = version;
  let context: SourceCheckRunContext | undefined;
  let settle!: (outcome: SourceCheckOutcome | undefined) => void;
  const session = new SourceCheckSession({
    runner: {
      checkSource: (_target, _options, runContext) => {
        context = runContext;
        return new Promise<SourceCheckOutcome | undefined>((resolve) => { settle = resolve; });
      },
    },
  });
  session.open([source.sourceId], [source]);
  session.attachView();
  session.setConfig({ depthIndex: 2 });
  const run = session.start();
  assert.ok(context);
  context.onStage('L2');
  const running = session.snapshot();
  assert.equal(running.running, true);
  assert.equal(running.footerState.phase, 'running');
  assert.deepEqual(
    running.rows.filter((row) => row.kind === 'step').map((row) => `${row.id}=${row.status}`),
    [
      `single-step:${source.sourceId}:L1=pass`,
      `single-step:${source.sourceId}:L2=running`,
      `single-step:${source.sourceId}:L3=pending`,
    ],
  );
  assert.equal(running.rows[0]?.status, 'running');
  assert.equal(running.rows[0]?.detail, '检测中');
  assert.equal(running.rows.some((row) => row.kind === 'actions'), false);

  settle(networkReceipt(source.sourceId, version));
  await run;
  const done = session.snapshot();
  assert.equal(done.running, false);
  assert.equal(done.footerState.phase, 'done');
  assert.equal(done.summary.failed, 1);
  assert.equal(done.summary.network, 1);
  assert.deepEqual(done.rows.map((row) => `${row.id}=${row.status}`), [
    `single-summary:${source.sourceId}=network`,
    `single-step:${source.sourceId}:L1=pass`,
    `single-step:${source.sourceId}:L2=fail`,
    `single-step:${source.sourceId}:L3=blocked`,
    `single-error:${source.sourceId}=network`,
    `single-log-toggle:${source.sourceId}=`,
    `single-actions:${source.sourceId}=network`,
  ]);
  assert.equal(new Set(done.rows.map((row) => row.id)).size, done.rows.length);
  assert.equal(done.rows.find((row) => row.id === `single-summary:${source.sourceId}`)?.detail, '网络异常');
  assert.equal(done.rows.find((row) => row.id === `single-step:${source.sourceId}:L2`)?.detail, '失败 · 网络请求失败');
  assert.equal(done.rows.find((row) => row.id === `single-error:${source.sourceId}`)?.detail, '连接目标站点超时或被拒绝');
  assert.equal(done.rows.find((row) => row.id === `single-log-toggle:${source.sourceId}`)?.title, '展开技术细节 (2)');
  session.toggleLogsExpanded(source.sourceId);
  const doneWithLogs = session.snapshot();
  assert.equal(doneWithLogs.rows.find((row) => row.id === `single-log:${source.sourceId}:raw`)?.title, '原始信息：L2: host HTTP failed: timeout');
  assert.equal(doneWithLogs.rows.find((row) => row.id === `single-log:${source.sourceId}:0`)?.title, '[Core] L2 timeout');
  const actions = done.rows.find((row) => row.id === `single-actions:${source.sourceId}`);
  assert.ok(actions);
  assert.equal(actions.enabled, true);
  assert.equal(actions.actionBusy, false);
  assert.equal(actions.actionBlocked, false);
  assert.equal(sourceCheckSheetRowChanged(actions, { ...actions }), false);
  assert.equal(sourceCheckSheetRowChanged(actions, { ...actions, actionBusy: true }), true);
  assert.equal(sourceCheckSheetRowChanged(actions, { ...actions, actionBlocked: true }), true);
  assert.equal(sourceCheckSheetRowChanged(actions, { ...actions, expanded: false }), true);

  const flatRows = sourceCheckRows([source], [source.sourceId], [done.items[0]!.outcome!]);
  const reportRow = flatRows.find((row) => row.kind === 'report');
  assert.equal(reportRow?.status, 'fail');
  assert.equal(reportRow?.detail, 'L2: host HTTP failed: timeout');
  assert.equal(
    flatRows.find((row) => row.kind === 'step' && row.text === 'L2')?.detail,
    done.rows.find((row) => row.id === `single-step:${source.sourceId}:L2`)?.detail,
  );

  // Single mode keeps its single row visible regardless of the batch filter chip state.
  session.setFilter('fail');
  assert.equal(session.snapshot().rows[0]?.id, `single-summary:${source.sourceId}`);
});

test('stateless sheet projection derives summary, rows, footer, and failure breakdown from immutable facts', () => {
  assert.equal(sourceCheckFailureBreakdownText(summarizeSourceCheckItems([])), '');

  const source = makeSource('https://pure-rule.example/', true);
  const outcome: SourceCheckOutcome = {
    sourceId: source.sourceId,
    traceId: 'trace-pure',
    available: false,
    levelsPassed: ['L1'],
    failureReason: 'L2 rule broken',
    durationMs: 12,
    hostEvidenceCount: 0,
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    logs: [{ state: -1, message: 'rule failed', timestampMs: 1, step: 'L2', errorKind: 'rule_syntax' }],
    report: {
      version: 2,
      mode: 'search',
      traceId: 'trace-pure',
      inputDigest: 'b'.repeat(64),
      steps: [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 5 },
        { level: 'L2', requested: true, executed: true, status: 'fail', durationMs: 7, reason: 'rule_syntax' },
      ],
    },
  };
  const items = [{ source, outcome, active: false }];
  const summary = summarizeSourceCheckItems(items);
  assert.equal(summary.failed, 1);
  assert.equal(summary.rule, 1);
  assert.equal(sourceCheckFailureBreakdownText(summary), '规则失效 1');

  const projection = projectSourceCheckSheet({
    batchMode: true,
    items,
    mode: 'search',
    depthIndex: 1,
    filter: 'all',
    expandedId: source.sourceId,
    logsExpandedId: '',
    currentStage: '',
    running: false,
    recheckingId: '',
    retestIds: [],
    projection: { scheme: 'night', reduceMotion: true, actionBlocked: true, toggling: false, busy: false },
  });
  assert.deepEqual(projection.summary, summary);
  assert.equal(projection.footerState.phase, 'done');
  assert.equal(projection.footerState.primaryLabel, '重新检测');
  assert.equal(projection.footerState.secondaryLabel, '重测失败 (1)');
  assert.equal(projection.footerState.secondaryEnabled, true);
  assert.deepEqual(
    projection.rows.map((row) => row.id),
    [
      `batch-summary:${source.sourceId}`,
      `batch-step:${source.sourceId}:L1`,
      `batch-step:${source.sourceId}:L2`,
      `batch-error:${source.sourceId}`,
      `batch-log-toggle:${source.sourceId}`,
      `batch-actions:${source.sourceId}`,
    ],
  );
  assert.equal(projection.rows.every((row) => row.scheme === 'night' && row.reduceMotion === true), true);
  const actions = projection.rows.find((row) => row.id === `batch-actions:${source.sourceId}`);
  assert.ok(actions);
  assert.equal(actions.status, 'rule');
  assert.equal(actions.actionBlocked, true);
  assert.equal(actions.actionBusy, false);

  const busyProjection = projectSourceCheckSheet({
    batchMode: true,
    items,
    mode: 'search',
    depthIndex: 1,
    filter: 'all',
    expandedId: source.sourceId,
    logsExpandedId: '',
    currentStage: '',
    running: false,
    recheckingId: source.sourceId,
    retestIds: [],
    projection: { toggling: true },
  });
  assert.equal(busyProjection.footerState.phase, 'running');
  assert.equal(busyProjection.footerState.primaryLabel, '停止检测');
  assert.equal(busyProjection.footerState.primaryEnabled, false);
  assert.equal(busyProjection.footerState.secondaryLabel, '');
  assert.equal(busyProjection.footerState.secondaryEnabled, false);
  const busyActions = busyProjection.rows.find((row) => row.id === `batch-actions:${source.sourceId}`);
  assert.ok(busyActions);
  assert.equal(busyActions.actionBusy, true);
});

test('session-driven projection options gate footer buttons and row actions without mutating check facts', async () => {
  const version = 'a'.repeat(64);
  const source = makeSource('https://sheet-options.example/', true);
  source.sourceVersion = version;
  let settle!: (outcome: SourceCheckOutcome | undefined) => void;
  const session = new SourceCheckSession({
    runner: {
      checkSource: () => new Promise<SourceCheckOutcome | undefined>((resolve) => { settle = resolve; }),
    },
  });
  session.open([source.sourceId], [source]);
  session.attachView();
  session.setConfig({ depthIndex: 2 });
  const run = session.start();
  settle(networkReceipt(source.sourceId, version));
  await run;

  const done = session.snapshot();
  assert.equal(done.footerState.phase, 'done');
  assert.equal(done.footerState.primaryLabel, '重新检测');
  assert.equal(done.footerState.primaryEnabled, true);
  const doneActions = done.rows.find((row) => row.id === `single-actions:${source.sourceId}`);
  assert.ok(doneActions);
  assert.equal(doneActions.actionBusy, false);
  assert.equal(doneActions.actionBlocked, false);

  const blocked = session.attachView(undefined, {
    scheme: 'night', reduceMotion: true, actionBlocked: true, toggling: true, busy: false,
  });
  assert.equal(blocked.footerState.phase, 'done');
  assert.equal(blocked.footerState.primaryEnabled, false);
  assert.equal(blocked.rows.every((row) => row.scheme === 'night' && row.reduceMotion === true), true);
  const blockedActions = blocked.rows.find((row) => row.id === `single-actions:${source.sourceId}`);
  assert.ok(blockedActions);
  assert.equal(blockedActions.actionBusy, true);
  assert.equal(blockedActions.actionBlocked, true);
  assert.equal(sourceCheckSheetRowChanged(doneActions, blockedActions), true);
  // Explicit snapshot arguments are independent from the last view projection.
  assert.equal(session.snapshot().footerState.primaryEnabled, true);

  session.detachView();
  const detached = session.attachView(undefined, {
    scheme: 'day', reduceMotion: false, actionBlocked: false, toggling: false, busy: false,
  });
  const detachedActions = detached.rows.find((row) => row.id === `single-actions:${source.sourceId}`);
  assert.ok(detachedActions);
  assert.equal(detachedActions.actionBusy, false);
  assert.equal(detachedActions.actionBlocked, false);
  assert.equal(detached.footerState.primaryEnabled, true);

  const empty = session.open(['https://missing-sheet-target.example/'], [source]);
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.summary.total, 0);
  assert.equal(empty.footerState.phase, 'idle');
  assert.equal(empty.footerState.primaryLabel, '开始检测');
  assert.equal(empty.footerState.primaryEnabled, false);
  const emptyState = resolveSourceCheckEmptyState(empty.view.filter, empty.summary, empty.running, empty.recheckingId);
  assert.equal(emptyState.title, '没有可检测的书源');
  assert.equal(emptyState.message, '检测完成后会显示在这里');
});
