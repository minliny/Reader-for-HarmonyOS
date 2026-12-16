import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SourceCheckOutcome, SourceImportCandidate } from '../../entry/src/main/ets/common/SourceContracts.ts';
import { sourceCheckRows } from '../../entry/src/main/ets/features/source/application/SourceCheckRows.ts';
import { SourceImportPreview } from '../../entry/src/main/ets/features/source/application/SourceImportPreview.ts';
import { buildGroupedImportOutcome, prepareGroupedSourceDocument } from '../../entry/src/main/ets/features/source/application/SourceWire.ts';

function candidates(firstName = 'A'): SourceImportCandidate[] {
  return prepareGroupedSourceDocument(JSON.stringify([
    { bookSourceName: firstName, bookSourceUrl: 'https://a.example.test', bookSourceType: 0 },
    { bookSourceName: 'B', bookSourceUrl: 'https://b.example.test', bookSourceType: 2 },
    { bookSourceName: 'unsupported', bookSourceUrl: 'https://c.example.test', bookSourceType: 1 },
  ]), value => new URL(value)).items;
}

function passed(row: SourceImportCandidate): SourceCheckOutcome {
  return { sourceId: row.sourceId, traceId: row.name, available: true, levelsPassed: ['L1', 'L2'],
    logs: [], durationMs: 7, hostEvidenceCount: 0 };
}

test('changing selected rows retires diagnostics even when reselected, without requiring a check to import', async () => {
  const preview = new SourceImportPreview();
  preview.replace(candidates());
  assert.deepEqual(preview.includedRows, [0, 1]);
  assert.equal(preview.canImport(), true);
  preview.toggle(preview.generation, 2);
  preview.toggle(preview.generation, 1);
  assert.deepEqual(preview.includedRows, [0]);
  await preview.check(() => true, async row => passed(row));
  const reports = () => sourceCheckRows([], [], preview.reports).map(row => row.text);
  assert.deepEqual(reports(), ['https://a.example.test']);
  preview.toggle(preview.generation, 0);
  assert.equal(preview.canImport(), false);
  assert.deepEqual(reports(), []);
  preview.toggle(preview.generation, 1);
  assert.equal(preview.canImport(), true);
  assert.deepEqual(preview.includedRows, [1]);
  assert.deepEqual(reports(), []);
  preview.toggle(preview.generation, 1);
  preview.toggle(preview.generation, 0);
  assert.deepEqual(reports(), []);
});

test('a failed check is local to its selection and still allows import or a clean retry', async () => {
  const preview = new SourceImportPreview();
  preview.replace(candidates());
  const stages: string[] = [];
  await preview.check(() => true, async (row, current, stage) => {
    assert.equal(current(), true);
    stage('L1');
    stages.push(preview.stage);
    if (row.name === 'A') throw new Error('offline');
    return passed(row);
  });
  assert.match(preview.error, /a\.example\.test.*offline/);
  assert.equal(preview.canImport(), true);
  assert.deepEqual(preview.reports.map(r => r.traceId), ['B']);
  preview.toggle(preview.generation, 0);
  assert.equal(preview.error, '');
  assert.equal(preview.stage, '');
  assert.deepEqual(stages, ['1/2 · L1', '2/2 · L1']);
  await preview.check(() => true, async row => passed(row));
  assert.deepEqual(preview.reports.map(r => r.traceId), ['B']);
});

test('a replacement with the same source ID owns new diagnostics and rejects stale clicks and completions', async () => {
  const preview = new SourceImportPreview();
  preview.replace(candidates());
  const original = preview.generation;
  const old = Promise.withResolvers<SourceCheckOutcome>();
  let oldActive: () => boolean = () => false;
  let lateStage: (stage: string) => void = () => {};
  const sent: string[] = [];
  const previous = preview.check(() => true, async (row, current, stage) => {
    oldActive = current;
    lateStage = stage;
    sent.push(row.name);
    stage('L1');
    return old.promise;
  });
  assert.equal(preview.canImport(), false);
  preview.toggle(original, 0);
  assert.deepEqual(preview.includedRows, [0, 1]);
  preview.replace(candidates('A2'));
  assert.equal(oldActive(), false);
  preview.toggle(original, 1);
  assert.deepEqual(preview.includedRows, [0, 1]);
  assert.equal(preview.stage, '');
  preview.toggle(preview.generation, 1);
  const next = Promise.withResolvers<SourceCheckOutcome>();
  const current = preview.check(() => true, async (row, _active, stage) => {
    sent.push(row.name);
    stage('L2');
    return next.promise;
  });
  lateStage('stale');
  old.resolve(passed(candidates()[0]));
  await previous;
  assert.equal(preview.stage, '1/1 · L2');
  assert.equal(preview.checking, true);
  assert.deepEqual(preview.reports, []);
  assert.deepEqual(sent, ['A', 'A2']);
  next.resolve(passed(preview.candidates[0]));
  await current;
  assert.deepEqual(preview.reports.map(row => row.traceId), ['A2']);
  preview.replace(candidates('A3'));
  assert.deepEqual(preview.reports, []);
});

test('returning to the catalog invalidates checks before the outgoing pane unmounts', async () => {
  for (const failure of [false, true]) {
    let leaving = false;
    const preview = new SourceImportPreview();
    preview.replace(candidates());
    const gate = Promise.withResolvers<SourceCheckOutcome>();
    const started = Promise.withResolvers<void>();
    const sent: string[] = [];
    let active: () => boolean = () => false;
    const pending = preview.check(() => !leaving, async (row, current, stage) => {
      sent.push(row.name);
      active = current;
      stage('L1');
      if (row.name === 'A' && failure) return gate.promise;
      if (row.name === 'A') return passed(row);
      started.resolve();
      return gate.promise;
    });
    if (!failure) {
      await started.promise;
      assert.deepEqual(preview.reports.map(r => r.traceId), ['A']);
    }
    leaving = true;
    assert.equal(active(), false);
    if (failure) gate.reject(new Error('late'));
    else gate.resolve(passed(preview.candidates[1]));
    await pending;
    assert.deepEqual(sent, failure ? ['A'] : ['A', 'B']);
    assert.equal(preview.error, '');
    assert.deepEqual(preview.reports, []);
    assert.equal(preview.stage, '');
    assert.equal(preview.checking, false);
  }
});

test('old callbacks cannot publish after a row settles, a retry starts or the same page is reopened', async () => {
  const preview = new SourceImportPreview();
  preview.replace(candidates());
  let lateStage: (name: string) => void = () => {};
  let firstActive: () => boolean = () => false;
  const second = Promise.withResolvers<SourceCheckOutcome>();
  const dispatched = Promise.withResolvers<void>();
  const run = preview.check(() => true, async (row, active, stage) => {
    if (row.name === 'A') {
      lateStage = stage;
      firstActive = active;
      return passed(row);
    }
    stage('L2');
    dispatched.resolve();
    return second.promise;
  });
  await dispatched.promise;
  lateStage('stale');
  assert.equal(preview.stage, '2/2 · L2');
  assert.equal(firstActive(), false);
  second.resolve(passed(preview.candidates[1]));
  await run;
  const last = Promise.withResolvers<SourceCheckOutcome>();
  const sent: string[] = [];
  const pending = preview.check(() => true, async (row, _active, stage) => {
    sent.push(row.name);
    stage('L1');
    return last.promise;
  });
  lateStage('stale');
  assert.equal(preview.stage, '1/2 · L1');
  preview.replace([]);
  preview.replace(candidates('reopened'));
  last.reject(new Error('old page'));
  await pending;
  assert.deepEqual(sent, ['A']);
  assert.deepEqual(preview.reports, []);
  assert.equal(preview.error, '');
  assert.equal(preview.stage, '');
  assert.equal(preview.canImport(), true);
});

function importBaseline() {
  return {
    revision: 4, listReadFailed: false,
    catalog: { version: 1 as const, revision: 9, groups: [], memberships: [
      { sourceId: 'https://a.example.test', groupId: '', locallyAssigned: false },
    ] },
    sources: [{ sourceId: 'https://a.example.test', name: 'Old A', baseUrl: 'https://a.example.test',
      enabled: true, enabledExplore: false, category: 'novel' as const, sourceVersion: 'a'.repeat(64) }],
  };
}

test('import binds versions at preview publication, even when toggled back without checking', () => {
  const baseline = importBaseline();
  const preview = new SourceImportPreview();
  preview.replace(candidates(), baseline);
  baseline.sources[0].sourceVersion = 'b'.repeat(64);
  baseline.catalog.revision++;
  baseline.revision++;
  preview.toggle(preview.generation, 0);
  preview.toggle(preview.generation, 0);
  const request = preview.commitRequest({ strategy: 'preserve' });
  assert.equal(request.expectedListRevision, 4);
  assert.equal(request.expectedCatalogRevision, 9);
  assert.deepEqual(request.expectedSourceVersions, { 'https://a.example.test': 'a'.repeat(64) });
  assert.deepEqual(request.includedIndexes, [1, 0]);
  assert.equal(preview.willOverwrite('https://a.example.test'), true);
  assert.equal(preview.willOverwrite('https://b.example.test'), false);
  preview.replace(candidates('new A'), baseline);
  assert.equal(preview.commitRequest({ strategy: 'preserve' }).expectedSourceVersions?.['https://a.example.test'], 'b'.repeat(64));
});

test('unknown versions, an incomplete read and inconsistent memberships do not become unconditional imports', () => {
  for (const state of ['blank', 'malformed', 'absent from list', 'absent from catalog', 'read failure', 'no preview']) {
    const baseline = importBaseline();
    if (state === 'blank') baseline.sources[0].sourceVersion = '';
    if (state === 'malformed') baseline.sources[0].sourceVersion = 'not-a-hash';
    if (state === 'absent from list') baseline.sources = [];
    if (state === 'absent from catalog') baseline.catalog.memberships = [];
    if (state === 'read failure') baseline.listReadFailed = true;
    const preview = new SourceImportPreview();
    preview.replace(candidates(), state === 'no preview' ? undefined : baseline);
    assert.throws(() => preview.commitRequest({ strategy: 'preserve' }), /重新/, state);
    if (state === 'read failure' || state === 'no preview') continue;
    preview.toggle(preview.generation, 0);
    assert.deepEqual(preview.commitRequest({ strategy: 'preserve' }).includedIndexes, [1]);
  }
});

test('partial confirmation retains only rejected original indexes until an explicit new preview', () => {
  const preview = new SourceImportPreview();
  const rows = candidates();
  rows[1].index = 7;
  preview.replace(rows, importBaseline());
  const rejected = { index: 7, sourceId: rows[1].sourceId, status: 'failed' as const, error: 'changed' };
  const mixed = {
    revision: 10, addedCount: 0, updatedCount: 1, failedCount: 1,
    sourceIds: [rows[0].sourceId],
    results: [{ index: 0, sourceId: rows[0].sourceId, status: 'imported' as const }, rejected],
    failures: [{ index: 7, sourceId: rows[1].sourceId, message: 'changed' }],
  };
  assert.equal(preview.resultTitle(mixed, false), '部分书源导入失败');
  preview.retainFailures(mixed);
  assert.deepEqual(preview.includedRows, [7]);
  assert.deepEqual(preview.candidates.map(row => row.name), ['B']);
  assert.throws(() => preview.commitRequest({ strategy: 'preserve' }), /重新/);
  preview.replace(preview.candidates, importBaseline());
  const reviewed = preview.commitRequest({ strategy: 'preserve' });
  assert.deepEqual(reviewed.includedIndexes, [7]);
  assert.deepEqual(reviewed.candidates.map(row => row.sourceId), [rows[1].sourceId]);
  const failed = { ...mixed, updatedCount: 0, sourceIds: [], results: [rejected] };
  assert.equal(preview.resultTitle(failed, false), '未导入书源');
  assert.equal(preview.resultTitle(failed, true), '未创建书源');
  preview.retainFailures(failed);
  assert.deepEqual(preview.includedRows, [7]);
  const success = { ...mixed, failedCount: 0, failures: [], results: [mixed.results[0]] };
  assert.equal(preview.resultTitle(success, false), '导入完成');
  preview.retainFailures(success);
  assert.deepEqual(preview.includedRows, []);
});

test('a commit result belongs only to the request and preview that submitted it', () => {
  const rows = candidates();
  const preview = new SourceImportPreview();
  preview.replace(rows, importBaseline());
  const first = preview.commitRequest({ strategy: 'preserve' });
  assert.equal(preview.ownsGeneration(preview.generation), true);
  assert.equal(preview.ownsGeneration(preview.generation - 1), false);
  assert.equal(preview.ownsRecovery(undefined), false);
  const result = {
    outcome: {
      revision: 10, addedCount: 0, updatedCount: 1, failedCount: 1,
      sourceIds: [rows[0].sourceId],
      results: [{ index: 0, sourceId: rows[0].sourceId, status: 'imported' as const },
        { index: 1, sourceId: rows[1].sourceId, status: 'failed' as const, error: 'changed' }],
      failures: [{ index: 1, sourceId: rows[1].sourceId, message: 'changed' }],
    },
  };
  // A toggled row retires the submission before its late result arrives.
  preview.toggle(preview.generation, 1);
  assert.equal(preview.acceptResult(first, result), false);
  assert.deepEqual(preview.candidates.map(row => row.name), ['A', 'B', 'unsupported']);

  // Another submission on the same preview cannot inherit the older result.
  preview.replace(rows, importBaseline());
  const older = preview.commitRequest({ strategy: 'preserve' });
  const newer = preview.commitRequest({ strategy: 'preserve' });
  assert.equal(preview.acceptResult(older, result), false);
  assert.deepEqual(preview.candidates.map(row => row.name), ['A', 'B', 'unsupported']);
  assert.equal(preview.acceptResult(newer, result), true);
  assert.deepEqual(preview.candidates.map(row => row.name), ['B']);
  assert.equal(preview.acceptResult(newer, result), false);

  // A replacement preview retires the request as well.
  preview.replace(rows, importBaseline());
  const stale = preview.commitRequest({ strategy: 'preserve' });
  preview.replace(rows, importBaseline());
  assert.equal(preview.acceptResult(stale, result), false);
  assert.deepEqual(preview.candidates.map(row => row.name), ['A', 'B', 'unsupported']);
});

test('import step and result view derive preview, partial success and retryable failures for the page', () => {
  const preview = new SourceImportPreview();
  const rows = candidates();
  assert.equal(preview.importStep(undefined), 1);
  assert.equal(preview.resultView(undefined, false), undefined);
  preview.replace(rows);
  assert.equal(preview.importStep(undefined), 2);

  const imported = { index: 0, sourceId: rows[0].sourceId, status: 'imported', name: rows[0].name,
    groupId: '', locallyAssigned: false };
  const rejected = { index: 1, sourceId: rows[1].sourceId, status: 'failed', error: 'changed' };
  const partial = buildGroupedImportOutcome({
    params: { expectedRevision: 9, items: [{ sourceId: rows[0].sourceId }, { sourceId: rows[1].sourceId }] },
    items: rows.slice(0, 2), existingSourceIds: [rows[0].sourceId],
  }, { version: 1, revision: 10, importedCount: 1, failedCount: 1, results: [imported, rejected] });
  assert.equal(preview.importStep(partial), 3);
  assert.deepEqual(preview.resultView(partial, false), {
    title: '部分书源导入失败', failed: true, retryable: true,
    hasDetails: true, expandDetails: true, offerSearch: true,
  });

  const failed = { ...partial, updatedCount: 0, sourceIds: [], results: [partial.results[1]] };
  assert.deepEqual(preview.resultView(failed, false), {
    title: '未导入书源', failed: true, retryable: true,
    hasDetails: true, expandDetails: true, offerSearch: false,
  });
  assert.equal(preview.resultView(failed, true)?.title, '未创建书源');

  const success = { ...partial, failedCount: 0, failures: [], results: [partial.results[0]] };
  assert.deepEqual(preview.resultView(success, false), {
    title: '导入完成', failed: false, retryable: false,
    hasDetails: true, expandDetails: false, offerSearch: true,
  });
  const created = buildGroupedImportOutcome({
    params: { expectedRevision: 9, items: [{ sourceId: rows[0].sourceId }] },
    items: [rows[0]], existingSourceIds: [],
  }, { version: 1, revision: 10, importedCount: 1, failedCount: 0, results: [imported] });
  assert.deepEqual([created.addedCount, created.updatedCount, created.sourceIds], [1, 0, [rows[0].sourceId]]);
  assert.deepEqual(preview.resultView(created, true), {
    title: '创建完成', failed: false, retryable: false,
    hasDetails: true, expandDetails: false, offerSearch: true,
  });
  assert.deepEqual(preview.resultView({
    revision: 10, addedCount: 0, updatedCount: 0, failedCount: 0,
    sourceIds: [], results: [], failures: [],
  }, false), {
    title: '未导入书源', failed: false, retryable: false,
    hasDetails: false, expandDetails: false, offerSearch: false,
  });

  preview.replace([]);
  assert.equal(preview.importStep(undefined), 1);
});

test('a grouped receipt belongs only to its pending operation and unchanged preview', () => {
  const rows = candidates();
  const receipt = {
    operationId: 'import-1',
    outcome: {
      revision: 10, addedCount: 1, updatedCount: 0, failedCount: 1, sourceIds: [rows[1].sourceId],
      results: [{index: 0, sourceId: rows[0].sourceId, status: 'failed' as const, error: 'changed'},
        {index: 1, sourceId: rows[1].sourceId, status: 'imported' as const}],
      failures: [{index: 0, sourceId: rows[0].sourceId, message: 'changed'}],
    },
  };
  for (const mode of ['same', 'replacement', 'back', 'late', 'retired', 'reopened', 'another request']) {
    const preview = new SourceImportPreview();
    preview.replace(rows, importBaseline());
    const request = preview.commitRequest({strategy: 'preserve'});
    if (mode !== 'late') request.onPending?.(receipt.operationId);
    if (mode === 'replacement' || mode === 'late') preview.replace(candidates('new A'), importBaseline());
    if (mode === 'late') request.onPending?.(receipt.operationId);
    if (mode === 'back') {
      preview.toggle(preview.generation, 1);
      preview.toggle(preview.generation, 1);
    }
    if (mode === 'another request') preview.commitRequest({strategy: 'preserve'}).onPending?.('import-2');
    if (mode === 'retired' || mode === 'reopened') preview.replace([]);
    if (mode === 'reopened') preview.replace(rows, importBaseline());
    const before = preview.candidates.slice();
    assert.equal(preview.acceptRecovery({...receipt, operationId: 'unrelated'}), false);
    assert.equal(preview.acceptRecovery(receipt), mode === 'same', mode);
    assert.deepEqual(preview.candidates, mode === 'same' ? [rows[0]] : before, mode);
    assert.equal(preview.acceptRecovery(receipt), false);
  }
});
