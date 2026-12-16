import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  SourceCheckOutcome,
  SourceGroupedImportOutcome,
  SourceImportCandidate,
} from '../../entry/src/main/ets/common/SourceContracts.ts';
import { projectGroupedImportDetailRows as projectFromCatalogPolicy } from '../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts';
import { SourceImportPreview } from '../../entry/src/main/ets/features/source/application/SourceImportPreview.ts';
import {
  projectGroupedImportDetailRows,
  projectSourceImportCandidateRows,
  projectSourceImportDetailRows,
  projectSourceImportResult,
  sourceImportCandidateRowChanged,
  sourceImportCandidateRowKey,
  sourceImportResultRowChanged,
  sourceImportResultRowKey,
} from '../../entry/src/main/ets/features/source/application/SourceImportPresentation.ts';
import {
  buildGroupedImportOutcome,
  prepareGroupedSourceDocument,
} from '../../entry/src/main/ets/features/source/application/SourceWire.ts';

function candidates(firstName = 'A'): SourceImportCandidate[] {
  return prepareGroupedSourceDocument(JSON.stringify([
    { bookSourceName: firstName, bookSourceUrl: 'https://a.example.test', bookSourceType: 0 },
    { bookSourceName: 'B', bookSourceUrl: 'https://b.example.test', bookSourceType: 2 },
    { bookSourceName: 'unsupported', bookSourceUrl: 'https://c.example.test', bookSourceType: 1 },
  ]), value => new URL(value)).items;
}

function baseline() {
  return {
    revision: 4,
    listReadFailed: false,
    catalog: {
      version: 1 as const,
      revision: 9,
      groups: [],
      memberships: [
        { sourceId: 'https://a.example.test', groupId: '', locallyAssigned: false },
      ],
    },
    sources: [{
      sourceId: 'https://a.example.test',
      name: 'Old A',
      baseUrl: 'https://a.example.test',
      enabled: true,
      enabledExplore: false,
      category: 'novel' as const,
      sourceVersion: 'a'.repeat(64),
    }],
  };
}

test('candidate presentation owns overwrite hint, selection and unsupported skip reason for the pane', () => {
  const preview = new SourceImportPreview();
  preview.replace(candidates(), baseline());
  const rows = projectSourceImportCandidateRows(preview);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => [row.label, row.accessibilityText, row.supported, row.included, row.overwrite, row.skipReason]), [
    ['A · 将覆盖已有书源', 'A · 将覆盖已有书源', true, true, true, ''],
    ['B', 'B', true, true, false, ''],
    ['unsupported · 不支持', 'unsupported', false, false, false, '不支持'],
  ]);
  assert.deepEqual(rows.map(row => row.generation), [preview.generation, preview.generation, preview.generation]);
  assert.deepEqual(rows.map(sourceImportCandidateRowKey), [
    'candidate:0:https://a.example.test',
    'candidate:1:https://b.example.test',
    'candidate:2:https://c.example.test',
  ]);
  assert.equal(sourceImportCandidateRowChanged(rows[0], { ...rows[0] }), false);

  preview.toggle(preview.generation, 0);
  const selected = projectSourceImportCandidateRows(preview);
  assert.deepEqual(selected.map(row => row.included), [false, true, false]);
  assert.equal(sourceImportCandidateRowChanged(rows[0], selected[0]), true);
  preview.toggle(preview.generation, 2);
  assert.deepEqual(preview.includedRows, [1]);
});

test('old candidate generation and in-flight checks cannot be selected through the preview consumer', async () => {
  const preview = new SourceImportPreview();
  preview.replace(candidates());
  const oldRows = projectSourceImportCandidateRows(preview);
  const oldGeneration = oldRows[0].generation;
  preview.replace(candidates('A2'));
  const nextRows = projectSourceImportCandidateRows(preview);
  assert.equal(nextRows[0].generation, oldGeneration + 1);
  assert.equal(sourceImportCandidateRowChanged(oldRows[0], nextRows[0]), true);
  assert.equal(preview.canSelect(oldGeneration, oldRows[0].supported), false);
  assert.equal(preview.canSelect(nextRows[0].generation, nextRows[0].supported), true);
  preview.toggle(oldGeneration, 0);
  assert.deepEqual(preview.includedRows, [0, 1]);

  const gate = Promise.withResolvers<SourceCheckOutcome>();
  let active: () => boolean = () => false;
  const checking = preview.check(() => true, async (row, current) => {
    active = current;
    return gate.promise;
  });
  assert.equal(preview.checking, true);
  assert.equal(preview.canSelect(preview.generation, true), false);
  assert.deepEqual(projectSourceImportCandidateRows(preview).map(row => row.included), [true, true, false]);
  preview.toggle(preview.generation, 0);
  assert.deepEqual(preview.includedRows, [0, 1]);
  assert.equal(active(), true);
  gate.resolve({
    sourceId: nextRows[0].sourceId,
    traceId: 'A2',
    available: true,
    levelsPassed: ['L1'],
    logs: [],
    durationMs: 1,
    hostEvidenceCount: 0,
  });
  await checking;
  assert.equal(preview.checking, false);
  assert.equal(preview.canSelect(preview.generation, true), true);
});

test('duplicate source IDs keep distinct candidate and result rows by index', () => {
  const rows = prepareGroupedSourceDocument(JSON.stringify([
    { bookSourceName: 'First', bookSourceUrl: 'https://dup.example.test', bookSourceType: 0 },
    { bookSourceName: 'Second', bookSourceUrl: 'https://dup.example.test', bookSourceType: 0 },
  ]), value => new URL(value)).items;
  assert.deepEqual(rows.map(row => [row.index, row.sourceId]), [
    [0, 'https://dup.example.test'],
    [1, 'https://dup.example.test'],
  ]);
  const stored = {
    revision: 1,
    listReadFailed: false,
    catalog: {
      version: 1 as const,
      revision: 2,
      groups: [],
      memberships: [{ sourceId: 'https://dup.example.test', groupId: '', locallyAssigned: false }],
    },
    sources: [{
      sourceId: 'https://dup.example.test',
      name: 'Stored',
      baseUrl: 'https://dup.example.test',
      enabled: true,
      enabledExplore: false,
      category: 'novel' as const,
      sourceVersion: 'c'.repeat(64),
    }],
  };
  const preview = new SourceImportPreview();
  preview.replace(rows, stored);
  const projected = projectSourceImportCandidateRows(preview);
  assert.deepEqual(projected.map(row => row.label), ['First · 将覆盖已有书源', 'Second · 将覆盖已有书源']);
  assert.deepEqual(projected.map(row => row.overwrite), [true, true]);
  assert.deepEqual(projected.map(sourceImportCandidateRowKey), [
    'candidate:0:https://dup.example.test',
    'candidate:1:https://dup.example.test',
  ]);
  preview.toggle(preview.generation, 0);
  assert.deepEqual(preview.includedRows, [1]);
  assert.deepEqual(projectSourceImportCandidateRows(preview).map(row => row.included), [false, true]);

  const outcome: SourceGroupedImportOutcome = {
    revision: 3,
    addedCount: 1,
    updatedCount: 0,
    failedCount: 1,
    sourceIds: ['https://dup.example.test'],
    results: [
      { index: 0, sourceId: 'https://dup.example.test', status: 'failed', error: 'changed' },
      { index: 1, sourceId: 'https://dup.example.test', status: 'imported', name: 'Second', groupId: '', locallyAssigned: false },
    ],
    failures: [{ index: 0, sourceId: 'https://dup.example.test', message: 'changed' }],
  };
  const detailRows = projectSourceImportDetailRows(preview, outcome, false, true, 11);
  assert.deepEqual(detailRows.map(row => [row.index, row.sourceId, row.title, row.statusLabel, row.failed]), [
    [0, 'https://dup.example.test', 'https://dup.example.test', 'changed', true],
    [1, 'https://dup.example.test', 'Second', '已导入', false],
  ]);
  assert.deepEqual(detailRows.map(sourceImportResultRowKey), [
    'result:0:https://dup.example.test',
    'result:1:https://dup.example.test',
  ]);
  assert.equal(sourceImportResultRowChanged(detailRows[0], { ...detailRows[0] }), false);
  assert.equal(sourceImportResultRowChanged(detailRows[0], { ...detailRows[0], generation: 12 }), true);
  assert.equal(sourceImportResultRowChanged(detailRows[0], { ...detailRows[0], statusLabel: 'other' }), true);
  const presentation = projectSourceImportResult(preview, outcome, false, true);
  assert.equal(presentation?.showDetails, true);
  assert.equal(presentation?.detailCount, 2);
  assert.equal(presentation?.failed, true);
  assert.equal(presentation?.title, '部分书源导入失败');

  const duplicateNames = prepareGroupedSourceDocument(JSON.stringify([
    { bookSourceName: 'Dup', bookSourceUrl: 'https://dup.example.test', bookSourceType: 0 },
    { bookSourceName: 'Dup', bookSourceUrl: 'https://dup.example.test', bookSourceType: 0 },
  ]), value => new URL(value)).items;
  preview.replace(duplicateNames, stored);
  const beforeRegeneration = projectSourceImportCandidateRows(preview);
  assert.equal(beforeRegeneration.length, 2);
  assert.equal(beforeRegeneration[1].label, beforeRegeneration[0].label);
  assert.equal(beforeRegeneration[1].accessibilityText, beforeRegeneration[0].accessibilityText);
  assert.equal(beforeRegeneration[1].sourceId, beforeRegeneration[0].sourceId);
  assert.notEqual(beforeRegeneration[1].index, beforeRegeneration[0].index);
  preview.replace(duplicateNames, stored);
  const afterRegeneration = projectSourceImportCandidateRows(preview);
  assert.equal(afterRegeneration[1].generation, beforeRegeneration[1].generation + 1);
  assert.deepEqual({ ...beforeRegeneration[1], generation: afterRegeneration[1].generation }, afterRegeneration[1]);
  assert.equal(sourceImportCandidateRowKey(beforeRegeneration[1]), sourceImportCandidateRowKey(afterRegeneration[1]));
  assert.equal(sourceImportCandidateRowChanged(beforeRegeneration[1], afterRegeneration[1]), true);
  assert.equal(sourceImportCandidateRowChanged(beforeRegeneration[1], { ...beforeRegeneration[1] }), false);
});

test('failed grouped outcomes drive retry and expanded detail rows through the preview consumer', () => {
  const rows = candidates();
  const preview = new SourceImportPreview();
  preview.replace(rows, baseline());
  const beforeRows = projectSourceImportCandidateRows(preview);
  const oldGeneration = preview.generation;
  const request = preview.commitRequest({ strategy: 'preserve' });
  const imported = {
    index: 0,
    sourceId: rows[0].sourceId,
    status: 'imported' as const,
    name: rows[0].name,
    groupId: '',
    locallyAssigned: false,
  };
  const rejected = { index: 1, sourceId: rows[1].sourceId, status: 'failed' as const, error: 'changed' };
  const partial = buildGroupedImportOutcome({
    params: { expectedRevision: 9, items: [{ sourceId: rows[0].sourceId }, { sourceId: rows[1].sourceId }] },
    items: rows.slice(0, 2),
    existingSourceIds: [rows[0].sourceId],
  }, { version: 1, revision: 10, importedCount: 1, failedCount: 1, results: [imported, rejected] });

  assert.equal(preview.acceptResult(request, { outcome: partial }), true);
  const afterRows = projectSourceImportCandidateRows(preview);
  assert.deepEqual(afterRows.map(row => [row.index, row.sourceId, row.included]), [[1, rows[1].sourceId, true]]);
  assert.equal(afterRows[0].generation, oldGeneration + 1);
  assert.equal(preview.canSelect(oldGeneration, beforeRows[1].supported), false);
  assert.equal(preview.canSelect(afterRows[0].generation, afterRows[0].supported), true);
  preview.toggle(oldGeneration, 1);
  assert.deepEqual(preview.includedRows, [1]);

  const partialView = projectSourceImportResult(preview, partial, false, true);
  assert.deepEqual(partialView, {
    title: '部分书源导入失败',
    failed: true,
    retryable: true,
    hasDetails: true,
    expandDetails: true,
    offerSearch: true,
    icon: 'info',
    detailCount: 2,
    showDetails: true,
    secondaryLabel: '重新预览失败项',
    secondaryIcon: 'refresh',
    secondaryAction: 'retry',
  });
  assert.deepEqual({
    title: partialView?.title,
    failed: partialView?.failed,
    retryable: partialView?.retryable,
    hasDetails: partialView?.hasDetails,
    expandDetails: partialView?.expandDetails,
    offerSearch: partialView?.offerSearch,
  }, preview.resultView(partial, false));
  assert.equal(projectSourceImportResult(preview, partial, false, false)?.showDetails, false);
  assert.deepEqual(projectSourceImportDetailRows(preview, partial, false, false, 9), []);

  const details = projectSourceImportDetailRows(preview, partial, false, true, 9);
  assert.deepEqual(details, projectGroupedImportDetailRows(partial, 9));
  assert.deepEqual(details, projectFromCatalogPolicy(partial, 9));
  assert.deepEqual(details.map(row => [row.index, row.title, row.statusLabel, row.failed, row.generation]), [
    [0, 'A', '已导入', false, 9],
    [1, rows[1].sourceId, 'changed', true, 9],
  ]);
});

test('result presentation derives retry, expansion, icons and search offer from grouped outcomes', () => {
  const preview = new SourceImportPreview();
  const rows = candidates();
  preview.replace(rows);
  assert.equal(projectSourceImportResult(preview, undefined, false, true), undefined);
  assert.deepEqual(projectSourceImportDetailRows(preview, undefined, false, true, 1), []);

  const imported = { index: 0, sourceId: rows[0].sourceId, status: 'imported' as const, name: rows[0].name,
    groupId: '', locallyAssigned: false };
  const rejected = { index: 1, sourceId: rows[1].sourceId, status: 'failed' as const, error: 'changed' };
  const partial = buildGroupedImportOutcome({
    params: { expectedRevision: 9, items: [{ sourceId: rows[0].sourceId }, { sourceId: rows[1].sourceId }] },
    items: rows.slice(0, 2),
    existingSourceIds: [rows[0].sourceId],
  }, { version: 1, revision: 10, importedCount: 1, failedCount: 1, results: [imported, rejected] });

  const failed = { ...partial, updatedCount: 0, sourceIds: [], results: [partial.results[1]] };
  assert.deepEqual(projectSourceImportResult(preview, failed, false, true), {
    title: '未导入书源',
    failed: true,
    retryable: true,
    hasDetails: true,
    expandDetails: true,
    offerSearch: false,
    icon: 'info',
    detailCount: 1,
    showDetails: true,
    secondaryLabel: '重新预览失败项',
    secondaryIcon: 'refresh',
    secondaryAction: 'retry',
  });
  assert.equal(projectSourceImportResult(preview, failed, true, true)?.title, '未创建书源');

  const success = { ...partial, failedCount: 0, failures: [], results: [partial.results[0]] };
  assert.deepEqual(projectSourceImportResult(preview, success, false, false), {
    title: '导入完成',
    failed: false,
    retryable: false,
    hasDetails: true,
    expandDetails: false,
    offerSearch: true,
    icon: 'check',
    detailCount: 1,
    showDetails: false,
    secondaryLabel: '继续导入',
    secondaryIcon: 'plus',
    secondaryAction: 'reset',
  });
  const created = buildGroupedImportOutcome({
    params: { expectedRevision: 9, items: [{ sourceId: rows[0].sourceId }] },
    items: [rows[0]],
    existingSourceIds: [],
  }, { version: 1, revision: 10, importedCount: 1, failedCount: 0, results: [imported] });
  assert.equal(projectSourceImportResult(preview, created, true, false)?.title, '创建完成');

  const empty: SourceGroupedImportOutcome = {
    revision: 10,
    addedCount: 0,
    updatedCount: 0,
    failedCount: 0,
    sourceIds: [],
    results: [],
    failures: [],
  };
  assert.deepEqual(projectSourceImportResult(preview, empty, false, true), {
    title: '未导入书源',
    failed: false,
    retryable: false,
    hasDetails: false,
    expandDetails: false,
    offerSearch: false,
    icon: 'check',
    detailCount: 0,
    showDetails: false,
    secondaryLabel: '继续导入',
    secondaryIcon: 'plus',
    secondaryAction: 'reset',
  });
});
