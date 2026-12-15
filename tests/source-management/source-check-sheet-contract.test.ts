import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookSource, SourceCheckOutcome } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  buildSourceCheckSheetRows,
  initCheckItems,
  resolveSourceCheckFooterState,
  summarizeSourceCheckItems,
} from '../../entry/src/main/ets/features/source/application/SourceCheckSession.ts';
import { sourceCheckChanged, sourceCheckRows } from '../../entry/src/main/ets/features/source/application/SourceCheckRows.ts';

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
    passed: false,
    failureCategory: 'rule',
    failureReason: '正文规则未匹配',
    logs: [{ level: 'info', message: 'start check', timestampMs: 10 }],
    report: {
      steps: [{ level: 'L1', status: 'fail', durationMs: 12, summary: 'rule empty' }],
    },
  } as unknown as SourceCheckOutcome;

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
