import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decodeSourceList,
  encodeGroupMutation,
  prepareGroupedSourceDocument,
  prepareSubscriptionDocument,
} from '../../entry/src/main/ets/features/source/application/SourceWire.ts';

test('import preview preserves the exact rule DTO and reports invalid rows without losing selectable sources', () => {
  const document = [
    { bookSourceUrl: 'https://one.example/#provider', bookSourceName: 'Novel', bookSourceType: 0, bookSourceGroup: 'Shelf', ruleSearch: { name: 'title' } },
    { invalid: true },
    { bookSourceUrl: 'https://two.example/', bookSourceName: 'Comic', bookSourceType: 2 },
  ];
  const preview = prepareGroupedSourceDocument(JSON.stringify(document), (raw) => new URL(raw));
  assert.deepEqual(preview.items.map(({ sourceId, index }) => [sourceId, index]), [
    ['https://one.example/#provider', 0], ['https://two.example/', 2],
  ]);
  assert.deepEqual(preview.items[0].bookSource, document[0]);
  assert.deepEqual(preview.failures.map(({ index }) => index), [1]);
});

test('a malformed row in an online subscription cannot displace another source identity', () => {
  const correct = { bookSourceUrl: 'https://source.example/', bookSourceName: 'Novel' };
  const result = prepareSubscriptionDocument(JSON.stringify([
    { bookSourceUrl: '', bookSourceName: 'Rejected' }, correct,
  ]));
  assert.deepEqual(result.items, [{ index: 1, sourceId: correct.bookSourceUrl, bookSource: correct }]);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].index, 0);
});

test('source group assignment uses only the target and keeps an empty target for ungrouping', () => {
  const sourceIds = ['a'];
  // Same mutation payload as Core conformance valid-rules-source-group-assign.json.
  assert.deepEqual(encodeGroupMutation({
    expectedRevision: 0, action: 'assign', groupId: 'group-previous', targetGroupId: '', sourceIds,
  }), { expectedRevision: 0, action: 'assign', targetGroupId: '', sourceIds });
  assert.deepEqual(encodeGroupMutation({
    expectedRevision: 1, action: 'assign', targetGroupId: 'group-next', sourceIds,
  }), { expectedRevision: 1, action: 'assign', targetGroupId: 'group-next', sourceIds });
});

test('decodeSourceList aligns persisted checkState and lastCheckSummary with fail > cancelled > not_supported and stale', () => {
  const version = 'a'.repeat(64);
  const oldVersion = 'c'.repeat(64);
  const digest = 'b'.repeat(64);
  const optionsDigest = 'd'.repeat(64);

  function rawReport(
    steps: Array<{ level: string; requested: boolean; executed: boolean; status: string; durationMs: number; reason?: string }>,
    ruleDigest: string = version,
  ) {
    return {
      version: 2,
      mode: 'search',
      traceId: 'trace-1',
      ruleDigest,
      inputDigest: digest,
      executionOptions: { timeoutMs: 15000 },
      executionOptionsDigest: optionsDigest,
      steps,
    };
  }

  function makeSteps(override: Record<string, { status: string; executed: boolean; durationMs: number; reason?: string }>) {
    return ['L1', 'L2', 'L3', 'L4', 'L5'].map((level) => {
      const custom = override[level];
      if (custom !== undefined) {
        return { level, requested: true, ...custom };
      }
      return { level, requested: true, executed: true, status: 'pass', durationMs: 10 };
    });
  }

  const rawSources = [
    {
      sourceId: 'https://pass.example/',
      name: 'Pass',
      baseUrl: 'https://pass.example/',
      enabled: true,
      enabledExplore: false,
      sourceVersion: version,
      checkReports: [{ checkedAtMs: 1000, stale: false, report: rawReport(makeSteps({})) }],
    },
    {
      sourceId: 'https://fail.example/',
      name: 'Fail',
      baseUrl: 'https://fail.example/',
      enabled: true,
      enabledExplore: false,
      sourceVersion: version,
      checkReports: [{
        checkedAtMs: 1000,
        stale: false,
        report: rawReport(makeSteps({
          L2: { executed: true, status: 'fail', durationMs: 20, reason: 'parse' },
          L3: { executed: false, status: 'blocked', durationMs: 0 },
          L4: { executed: false, status: 'blocked', durationMs: 0 },
          L5: { executed: false, status: 'blocked', durationMs: 0 },
        })),
      }],
    },
    {
      sourceId: 'https://unsupported.example/',
      name: 'Unsupported',
      baseUrl: 'https://unsupported.example/',
      enabled: true,
      enabledExplore: false,
      sourceVersion: version,
      checkReports: [{
        checkedAtMs: 1000,
        stale: false,
        report: rawReport(makeSteps({
          L5: { executed: true, status: 'not_supported', durationMs: 15, reason: 'parse' },
        })),
      }],
    },
    {
      sourceId: 'https://cancelled.example/',
      name: 'Cancelled',
      baseUrl: 'https://cancelled.example/',
      enabled: true,
      enabledExplore: false,
      sourceVersion: version,
      checkReports: [{
        checkedAtMs: 1000,
        stale: false,
        report: rawReport(makeSteps({
          L2: { executed: false, status: 'cancelled', durationMs: 0 },
          L3: { executed: false, status: 'blocked', durationMs: 0 },
          L4: { executed: false, status: 'blocked', durationMs: 0 },
          L5: { executed: false, status: 'blocked', durationMs: 0 },
        })),
      }],
    },
    {
      sourceId: 'https://blocked.example/',
      name: 'Blocked',
      baseUrl: 'https://blocked.example/',
      enabled: true,
      enabledExplore: false,
      sourceVersion: version,
      checkReports: [{
        checkedAtMs: 1000,
        stale: false,
        report: rawReport(makeSteps({
          L2: { executed: false, status: 'blocked', durationMs: 0 },
          L3: { executed: false, status: 'blocked', durationMs: 0 },
          L4: { executed: false, status: 'blocked', durationMs: 0 },
          L5: { executed: false, status: 'blocked', durationMs: 0 },
        })),
      }],
    },
    {
      sourceId: 'https://stale.example/',
      name: 'Stale',
      baseUrl: 'https://stale.example/',
      enabled: true,
      enabledExplore: false,
      sourceVersion: version,
      checkReports: [{
        checkedAtMs: 1000,
        stale: true,
        report: rawReport(makeSteps({
          L2: { executed: true, status: 'fail', durationMs: 20, reason: 'parse' },
          L3: { executed: false, status: 'blocked', durationMs: 0 },
          L4: { executed: false, status: 'blocked', durationMs: 0 },
          L5: { executed: false, status: 'blocked', durationMs: 0 },
        }), oldVersion),
      }],
    },
  ];

  const decoded = decodeSourceList(rawSources, true, 2, false, true);
  assert.equal(decoded[0].checkState, 'passed');
  assert.match(decoded[0].lastCheckSummary ?? '', /^历史 · 搜索 L1、L2、L3、L4、L5 通过/);

  assert.equal(decoded[1].checkState, 'failed');
  assert.match(decoded[1].lastCheckSummary ?? '', /^历史 · 搜索 L1、L2、L3、L4、L5 未通过/);

  assert.equal(decoded[2].checkState, 'unchecked');
  assert.match(decoded[2].lastCheckSummary ?? '', /^历史 · 搜索 L1、L2、L3、L4、L5 能力不支持/);

  assert.equal(decoded[3].checkState, 'unchecked');
  assert.match(decoded[3].lastCheckSummary ?? '', /^历史 · 搜索 L1、L2、L3、L4、L5 未完成/);

  assert.equal(decoded[4].checkState, 'unchecked');
  assert.match(decoded[4].lastCheckSummary ?? '', /^历史 · 搜索 L1、L2、L3、L4、L5 未完成/);

  assert.equal(decoded[5].checkState, undefined);
  assert.match(decoded[5].lastCheckSummary ?? '', /^已过期 · 搜索 L1、L2、L3、L4、L5 未通过/);
});
