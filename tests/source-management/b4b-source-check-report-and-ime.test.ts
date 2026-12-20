import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookSource, SourceCheckOutcome } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  buildSourceCheckSheetRows,
  resolveSourceCheckSheetChrome,
  sanitizeSourceCheckDisplayReason,
  sourceCheckStepDetail,
} from '../../entry/src/main/ets/features/source/application/SourceCheckSheetProjection.ts';
import { ReaderRectVp, ReaderWindowMetricsSnapshot } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';

const source: BookSource = {
  sourceId: 's1',
  name: '测试书源',
  baseUrl: 'https://example.test',
  enabled: true,
  enabledExplore: true,
  sourceVersion: 'a'.repeat(64),
  category: 'novel',
};

const failedOutcome: SourceCheckOutcome = {
  sourceId: 's1',
  traceId: 't1',
  available: false,
  levelsPassed: ['L1'],
  failureReason: 'L2: [Core] missing_rule: search list rule missing',
  durationMs: 120,
  hostEvidenceCount: 0,
  logs: [{ state: -1, message: '[Core] L2 missing_rule raw trace', step: 'L2', errorKind: 'missing_rule' }],
  mode: 'search',
  requestedLevels: ['L1', 'L2'],
  report: {
    version: 2,
    mode: 'search',
    traceId: 't1',
    ruleDigest: 'a'.repeat(64),
    inputDigest: 'b'.repeat(64),
    steps: [
      { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 20 },
      { level: 'L2', requested: true, executed: true, status: 'fail', reason: 'missing_rule', durationMs: 100 },
    ],
  },
};

test('U11: sourceCheckStepDetail shows plain Chinese instead of raw English status/reason codes', () => {
  const detail = sourceCheckStepDetail({
    level: 'L2',
    requested: true,
    executed: true,
    status: 'fail',
    reason: 'missing_rule',
    durationMs: 100,
  });
  assert.doesNotMatch(detail, /missing_rule|fail\s*·/);
  assert.match(detail, /缺少|规则/);

  const unsupported = sourceCheckStepDetail({
    level: 'L2',
    requested: true,
    executed: false,
    status: 'not_supported',
    durationMs: 0,
  });
  assert.doesNotMatch(unsupported, /not_supported/);
  assert.match(unsupported, /不支持/);
});

test('U11: single-source first screen deduplicates L2/[Core]/raw codes and folds technical logs behind toggle', () => {
  const collapsedRows = buildSourceCheckSheetRows({
    batch: false,
    items: [{ source, outcome: failedOutcome, active: false }],
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    filter: 'all',
    expandedId: 's1',
    logsExpandedId: '',
    currentStage: '',
  });
  const errorRow = collapsedRows.find(row => row.kind === 'error');
  assert.ok(errorRow, 'error row should exist');
  assert.doesNotMatch(errorRow.detail, /\[Core\]|\bL2\b|missing_rule/, `raw tech leak: ${errorRow.detail}`);
  assert.ok(errorRow.subtitle.length > 0, 'error row should suggest a next step in subtitle');

  const rawLogsOnFirstScreen = collapsedRows.filter(row => row.kind === 'log');
  assert.equal(rawLogsOnFirstScreen.length, 0, 'raw technical logs must be collapsed by default');
  const toggleRow = collapsedRows.find(row => row.kind === 'log-toggle');
  assert.ok(toggleRow, 'technical detail toggle row should exist');

  const expandedRows = buildSourceCheckSheetRows({
    batch: false,
    items: [{ source, outcome: failedOutcome, active: false }],
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    filter: 'all',
    expandedId: 's1',
    logsExpandedId: 's1',
    currentStage: '',
  });
  assert.ok(expandedRows.some(row => row.kind === 'log'), 'expanding technical details reveals raw logs');
});

test('SourceCheckSheet IME: landscape/large-font with open keyboard caps height and unpins footer without double-deduction', () => {
  const metrics = new ReaderWindowMetricsSnapshot();
  metrics.ready = true;
  metrics.windowRect = new ReaderRectVp(0, 0, 844, 390);
  metrics.keyboardInsets = { left: 0, top: 0, right: 0, bottom: 180 };
  metrics.keyboardArea = {
    available: true,
    visible: true,
    rects: [new ReaderRectVp(0, 210, 844, 180)],
  };
  const openChrome = resolveSourceCheckSheetChrome(metrics, 1.6, true);
  assert.equal(openChrome.keyboardActive, true);
  assert.equal(openChrome.pinFooter, false);
  assert.equal(openChrome.scrollableConfig, true);
  assert.ok(openChrome.maxSurfaceHeight <= 210, `maxSurfaceHeight=${openChrome.maxSurfaceHeight} exceeds 210`);

  const collapsedConfigOpenKeyboard = resolveSourceCheckSheetChrome(metrics, 1.0, false);
  assert.equal(collapsedConfigOpenKeyboard.keyboardActive, true);
  assert.equal(collapsedConfigOpenKeyboard.fillSurfaceHeight, false);
  assert.equal(collapsedConfigOpenKeyboard.scrollableConfig, true);

  assert.equal(sanitizeSourceCheckDisplayReason('[Core] L2: 规则解析失败 timeout', 'rule'), '规则解析失败');

  const closedMetrics = new ReaderWindowMetricsSnapshot();
  closedMetrics.ready = true;
  closedMetrics.windowRect = new ReaderRectVp(0, 0, 390, 844);
  closedMetrics.keyboardArea = { available: true, visible: false, rects: [] };
  const idleChrome = resolveSourceCheckSheetChrome(closedMetrics, 1.0, false);
  assert.equal(idleChrome.keyboardActive, false);
  assert.equal(idleChrome.pinFooter, true);
  assert.equal(idleChrome.scrollableConfig, false);
});
