import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  ReaderFirstPageMeasurementLease, ReaderFirstPagePlan, ReaderMeasuredProgressGateway,
  ReaderOrdinaryFirstPageReceipt,
} from '../../entry/src/main/ets/features/reading/application/ReadingFirstPageOpening.ts';
import { CoreReadingAnchor, createCoreReadingLayout } from '../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts';
import { readingPlaybackChapterDisposition, type ReadingPlaybackChapterSelection } from
  '../../entry/src/main/ets/features/reading/application/ReadingAuxiliaryFlowBridge.ts';
import { ReaderProgressProducerHost, type ReaderProgressProducerIntent } from '../../entry/src/main/ets/features/reading/application/ReadingProgressCoordinator.ts';
import type { ReadingSessionCommittedProgress } from '../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: READING_COMMON_SPECIFIERS,
  suffixes: READING_COMMON_SUFFIXES,
});
const {
  completeReaderFirstPage, persistReaderMeasuredProgress, ReaderOrdinaryFirstPagePersistence,
} = await import('../../entry/src/main/ets/features/reading/application/ReadingFirstPageOpening.ts');
hooks.deregister();

const anchor = new CoreReadingAnchor(7, 25, 0.25, 'body', 'processing');
const layout = createCoreReadingLayout(400, 800, 1.5, 36);
const stored: ReadingSessionCommittedProgress = {
  ...anchor, bookId: 'book', updatedAt: 100, sourceSwitchTransactionId: 'switch',
};

function measuredPage() {
  const calls: string[] = [];
  const write = Promise.withResolvers<ReadingSessionCommittedProgress>();
  const state = { measurement: true, selection: true, candidate: false, layoutSignature: 'measured' };
  let admission: (() => boolean) | undefined;
  const lease: ReaderFirstPageMeasurementLease = {
    isCurrent: () => state.measurement,
    liveLayoutSignature: () => state.layoutSignature,
    resumeSuperseded: signature => {
      if (!state.selection || signature === state.layoutSignature) return false;
      if (state.measurement) calls.push('remeasure');
      return true;
    },
    hasCurrentControlCandidate: () => state.selection && state.candidate,
    fail: error => { calls.push('fail:' + error.message); },
  };
  const plan = (signature: string): ReaderFirstPagePlan => {
    assert.equal(signature, 'measured');
    calls.push('capture');
    return {
      kind: 'durable',
      persist: check => { admission = check; calls.push('write'); return write.promise; },
      matchesAnchor: result => {
        calls.push('anchor');
        return result.chapterIndex === anchor.chapterIndex && result.chapterOffset === anchor.chapterOffset;
      },
      admitSavedProgress: result => { assert.equal(result, stored); calls.push('admit'); },
      present: result => { assert.equal(result, stored); calls.push('present'); },
    };
  };
  return { calls, write, state, lease, plan, isAdmitted: () => admission?.() };
}

test('a retired measurement reaches neither chapter capture nor presentation', async () => {
  const fixture = measuredPage();
  fixture.state.measurement = false;
  await completeReaderFirstPage(fixture.lease, fixture.plan);
  assert.deepEqual(fixture.calls, []);
});

test('ordinary publication is synchronous while its save is pending', async () => {
  const fixture = measuredPage();
  const persistence = Promise.withResolvers<void>();
  const completion = completeReaderFirstPage(fixture.lease, signature => {
    assert.equal(signature, 'measured');
    return { kind: 'ordinary', present: () => { fixture.calls.push('input-ready'); return persistence.promise; } };
  });
  assert.deepEqual(fixture.calls, ['input-ready']);
  persistence.resolve();
  await completion;
  assert.deepEqual(fixture.calls, ['input-ready']);
});

test('a canonical page waits for the exact durable receipt', async () => {
  const fixture = measuredPage();
  const completion = completeReaderFirstPage(fixture.lease, fixture.plan);
  assert.deepEqual(fixture.calls, ['capture', 'write']);
  assert.equal(fixture.isAdmitted(), true);
  fixture.write.resolve(stored);
  await completion;
  assert.deepEqual(fixture.calls, ['capture', 'write', 'anchor', 'present']);
});

test('a retired speech chapter stops an in-flight first-page write from presenting or replacing its visible predecessor', async () => {
  const fixture = measuredPage();
  let speechGeneration = 2;
  const playback: ReadingPlaybackChapterSelection = {
    lifecycle: 6, selection: 9, request: { owner: 'speech', current: () => speechGeneration === 2 },
  };
  const current = () => readingPlaybackChapterDisposition(playback, true, false, 9, 6, false) === 'current';
  const completion = completeReaderFirstPage({ ...fixture.lease, isCurrent: current }, fixture.plan);
  assert.equal(fixture.isAdmitted(), true);
  speechGeneration += 1;
  assert.equal(fixture.isAdmitted(), false);
  assert.equal(readingPlaybackChapterDisposition(playback, true, false, 9, 6, false), 'restore');
  assert.equal(readingPlaybackChapterDisposition(playback, true, false, 9, 6, true), 'retire');
  assert.equal(readingPlaybackChapterDisposition(playback, true, false, 10, 6, false), 'retire');
  fixture.write.resolve(stored);
  await completion;
  assert.deepEqual(fixture.calls, ['capture', 'write']);
});

test('reflow admits a fresh measurement of the same owned playback chapter and ignores the old receipt', async () => {
  const old = measuredPage();
  const reflowed = measuredPage();
  let layoutGeneration = 1;
  const playback: ReadingPlaybackChapterSelection = {
    lifecycle: 6, selection: 9, request: { owner: 'speech', current: () => true },
  };
  const isCurrent = (generation: number) => () => layoutGeneration === generation &&
    readingPlaybackChapterDisposition(playback, true, false, 9, 6, false) === 'current';
  const oldCompletion = completeReaderFirstPage({ ...old.lease, isCurrent: isCurrent(1) }, old.plan);
  layoutGeneration += 1;
  assert.equal(old.isAdmitted(), false);
  const newCompletion = completeReaderFirstPage({ ...reflowed.lease, isCurrent: isCurrent(2) }, reflowed.plan);
  assert.equal(reflowed.isAdmitted(), true);
  old.write.resolve(stored);
  reflowed.write.resolve(stored);
  await Promise.all([oldCompletion, newCompletion]);
  assert.deepEqual(old.calls, ['capture', 'write']);
  assert.deepEqual(reflowed.calls, ['capture', 'write', 'anchor', 'present']);
});

test('a layout change before dispatch restarts measurement without writing', async () => {
  const fixture = measuredPage();
  await completeReaderFirstPage(fixture.lease, signature => {
    fixture.state.layoutSignature = 'next';
    return fixture.plan(signature);
  });
  assert.deepEqual(fixture.calls, ['capture', 'remeasure']);
});

test('an exact receipt after reflow admits only saved progress and restarts measurement', async () => {
  const fixture = measuredPage();
  const completion = completeReaderFirstPage(fixture.lease, fixture.plan);
  fixture.state.layoutSignature = 'next';
  assert.equal(fixture.isAdmitted(), false);
  fixture.write.resolve(stored);
  await completion;
  assert.deepEqual(fixture.calls, ['capture', 'write', 'anchor', 'admit', 'remeasure']);
});

test('a wrong canonical anchor is still an integrity failure during reflow', async () => {
  const fixture = measuredPage();
  const completion = completeReaderFirstPage(fixture.lease, fixture.plan);
  fixture.state.layoutSignature = 'next';
  fixture.write.resolve({ ...stored, chapterOffset: 26 });
  await completion;
  assert.deepEqual(fixture.calls, ['capture', 'write', 'anchor', 'fail:READING_INITIAL_PROGRESS_ANCHOR_MISMATCH']);
});

test('a newer measurement suppresses a settled old receipt and changed-layout rejection', async () => {
  for (const result of ['receipt', 'rejection']) {
    const fixture = measuredPage();
    const completion = completeReaderFirstPage(fixture.lease, fixture.plan);
    fixture.state.measurement = false;
    fixture.state.layoutSignature = 'next';
    fixture.state.candidate = true;
    assert.equal(fixture.isAdmitted(), false);
    if (result === 'receipt') fixture.write.resolve(stored);
    else fixture.write.reject(new Error('WRITE_FAILED'));
    await completion;
    assert.deepEqual(fixture.calls, ['capture', 'write']);
  }
});

test('only a still-selected pending control candidate can fail after its measurement is retired', async () => {
  for (const selection of [true, false]) {
    const fixture = measuredPage();
    const completion = completeReaderFirstPage(fixture.lease, fixture.plan);
    fixture.state.measurement = false;
    fixture.state.candidate = true;
    fixture.state.selection = selection;
    fixture.write.reject(new Error('WRITE_FAILED'));
    await completion;
    assert.deepEqual(fixture.calls, selection ? ['capture', 'write', 'fail:WRITE_FAILED'] : ['capture', 'write']);
  }
});

test('pagination only remeasures a current failed write after reflow', async () => {
  for (const outcome of ['saved', 'failed', 'retired', 'wrong-anchor']) {
    const fixture = measuredPage();
    fixture.lease.resumeSuperseded = undefined;
    fixture.lease.hasCurrentControlCandidate = undefined;
    fixture.lease.remeasureFailedPage = () => fixture.calls.push('remeasure');
    fixture.lease.diagnose = error => fixture.calls.push('diagnose:' + error.message);
    const completion = completeReaderFirstPage(fixture.lease, fixture.plan);
    fixture.state.layoutSignature = 'next';
    if (outcome === 'retired') fixture.state.measurement = false;
    const mismatch = 'READING_INITIAL_PROGRESS_ANCHOR_MISMATCH';
    switch (outcome) {
      case 'saved': fixture.write.resolve(stored); break;
      case 'wrong-anchor': fixture.write.resolve({ ...stored, chapterOffset: 26 }); break;
      default: fixture.write.reject(new Error('WRITE_FAILED')); break;
    }
    await completion;
    const expected = {
      saved: ['anchor', 'admit'],
      failed: ['remeasure'],
      retired: ['diagnose:WRITE_FAILED'],
      'wrong-anchor': ['anchor', 'diagnose:' + mismatch, 'fail:' + mismatch],
    };
    assert.deepEqual(fixture.calls, ['capture', 'write', ...expected[outcome]], outcome);
  }
});

test('the measured progress route passes the unchanged receipt and guard to the existing durable owner', async () => {
  const calls: string[] = [];
  const isAdmitted = () => true;
  let pendingSwitch = false;
  const args = ['book', 'title', anchor, layout, isAdmitted];
  let transferOnHandoff = true;
  const gateway: ReaderMeasuredProgressGateway = {
    hasPendingSourceSwitch: () => pendingSwitch,
    persistPresentedProgress: async (...actual) => {
      assert.deepEqual(actual, [...args, transferOnHandoff]);
      calls.push('presented');
      return stored;
    },
    persistCanonicalProgress: async (...actual) => {
      assert.deepEqual(actual, [...args, transferOnHandoff]);
      calls.push('canonical');
      return stored;
    },
  };
  assert.equal(await persistReaderMeasuredProgress(() => gateway, 'book', 'title', anchor, layout, isAdmitted), stored);
  pendingSwitch = true;
  assert.equal(await persistReaderMeasuredProgress(() => gateway, 'book', 'title', anchor, layout, isAdmitted), stored);
  transferOnHandoff = false;
  pendingSwitch = false;
  assert.equal(await persistReaderMeasuredProgress(() => gateway, 'book', 'title', anchor, layout, isAdmitted, false), stored);
  assert.deepEqual(calls, ['presented', 'canonical', 'presented']);
});

function ordinaryPage() {
  const calls: string[] = [];
  const write = Promise.withResolvers<ReadingSessionCommittedProgress>();
  const state = { mounted: true, positionCurrent: true, layoutCurrent: true, producerCurrent: true };
  const owner = new ReaderOrdinaryFirstPagePersistence();
  const producer = new ReaderProgressProducerHost();
  const intent: ReaderProgressProducerIntent = {
    sourceId: 'source', bookId: 'book', title: 'title', anchor, layout,
    gateway: {
      runProgressCommitSerial: () => assert.fail('first-page producer uses the Gateway write owner'),
      persistPresentedProgress: (...args) => {
        assert.deepEqual(args, ['book', 'title', anchor, layout, intent.isCurrent]);
        calls.push('dispatch');
        return write.promise;
      },
      loadProgress: () => assert.fail('receipt observation cannot read or retry progress'),
    },
    isOwner: () => state.producerCurrent,
    isCurrent: () => state.producerCurrent,
    committed: () => undefined,
    publish: result => { assert.equal(result, stored); calls.push('admit'); },
  };
  const receipt: ReaderOrdinaryFirstPageReceipt = {
    traceIfReaderCurrent: () => {
      if (!state.mounted) return false;
      calls.push('trace');
      return true;
    },
    isPresentationCurrent: () => { calls.push('visible-guard'); return state.positionCurrent; },
    layoutIsCurrent: () => state.layoutCurrent,
    requestRemeasurement: () => { calls.push('remeasure'); },
    ready: () => { calls.push('ready'); },
    failed: error => { calls.push('log:' + error.message); },
  };
  return { calls, write, state, owner, run: (presentedTurn = false) => owner.persist(producer, () => intent, presentedTurn, receipt) };
}

test('the ordinary first paint observes the producer receipt using the separate visible-page guard', async () => {
  const fixture = ordinaryPage();
  fixture.state.producerCurrent = false;
  const observed = fixture.run();
  assert.ok(fixture.owner.pending());
  assert.deepEqual(fixture.calls, ['dispatch']);
  fixture.write.resolve(stored);
  await observed;
  assert.deepEqual(fixture.calls, ['dispatch', 'trace', 'visible-guard', 'visible-guard', 'ready']);
  fixture.owner.release();
  assert.equal(fixture.owner.pending(), undefined);
});

test('a normal turn never releases first-paint callbacks, and a first-paint reflow only requests measurement', async () => {
  for (const presentedTurn of [true, false]) {
    const fixture = ordinaryPage();
    fixture.state.layoutCurrent = false;
    const observed = fixture.run(presentedTurn);
    fixture.write.resolve(stored);
    await observed;
    const common = ['dispatch', 'admit', 'trace', 'visible-guard', 'visible-guard'];
    assert.deepEqual(fixture.calls, presentedTurn ? common : [...common, 'remeasure']);
  }
});

test('ordinary save failure remains observable to mutation even while UI only logs it', async () => {
  const fixture = ordinaryPage();
  const observed = fixture.run();
  const pending = fixture.owner.pending();
  assert.ok(pending);
  const rejected = assert.rejects(pending, /READING_INITIAL_PROGRESS_ANCHOR_MISMATCH/);
  fixture.write.resolve({ ...stored, bodyVersion: 'other-body' });
  await rejected;
  await observed;
  assert.equal(fixture.owner.pending(), pending);
  assert.deepEqual(fixture.calls, ['dispatch', 'log:READING_INITIAL_PROGRESS_ANCHOR_MISMATCH']);
});

test('an ordinary receipt leaves unmounted and replaced presentations alone', async () => {
  for (const mounted of [true, false]) {
    const fixture = ordinaryPage();
    const observed = fixture.run();
    fixture.state.mounted = mounted;
    fixture.state.positionCurrent = false;
    fixture.state.producerCurrent = false;
    fixture.state.layoutCurrent = false;
    fixture.write.resolve(stored);
    await observed;
    assert.deepEqual(fixture.calls, mounted ? ['dispatch', 'trace', 'visible-guard'] : ['dispatch']);
  }
});
