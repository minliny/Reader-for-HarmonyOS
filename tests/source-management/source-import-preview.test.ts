import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SourceCheckOutcome, SourceImportCandidate } from '../../entry/src/main/ets/common/SourceContracts.ts';
import { sourceCheckRows } from '../../entry/src/main/ets/features/source/application/SourceCheckRows.ts';
import { SourceImportPreview } from '../../entry/src/main/ets/features/source/application/SourceImportPreview.ts';
import { prepareGroupedSourceDocument } from '../../entry/src/main/ets/features/source/application/SourceWire.ts';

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
