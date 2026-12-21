import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import {
  commitReaderControlPendingProgress, createReaderControlPendingProgressState,
  createReaderControlProgressHapticState, createReaderControlProgressSliderState,
  effectiveReaderControlProgressPercent, READER_CONTROL_PROGRESS_HAPTIC_MIN_INTERVAL_MS,
  ReaderControlCatalogRouting, ReaderControlSelectionObservations,
  readerControlBookmarkPosition, readerControlStepAnchorChapterIndex,
  reconcileReaderControlPendingProgress, reduceReaderControlProgressHaptic,
  reduceReaderControlProgressSlider, resolveReaderControlCatalogSelection,
  resolveReaderControlProgressChapterPreview,
  type ReaderControlCatalogTarget, type ReaderControlObservedCommit, type ReaderControlProgressChapterLookup,
  type ReaderDirectorySelectionFacts, type ReaderQuickSearchSelectionFacts,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlSelectionRouting.ts';
import { ReaderDirectoryDataPublication } from
  '../../entry/src/main/ets/common/reading/ReaderDirectoryDataSnapshot.ts';
import type { ReaderControlSelectionOwner, ReaderControlSelectionTicket } from
  '../../entry/src/main/ets/features/reading/application/ReaderControlSelectionTransaction.ts';
import type { ReaderDirectoryTargetProof } from '../../entry/src/main/ets/common/reading/ReaderDirectoryTargetProof.ts';
import type { LocalReadingContentMetrics, LocalReadingTocEntry } from
  '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import { ReaderControlBookmarkRead, readerBookmarkReadFailureSuperseded, type ReaderControlBookmarkReadIntent } from
  '../../entry/src/main/ets/features/reading/presentation/ReaderBookmarkProjection.ts';
import {
  READER_HAPTIC_EFFECT_CLOCK_TIMER, READER_HAPTIC_EFFECT_HARD, READER_HAPTIC_EFFECT_SOFT,
  resolveReaderHapticCommand,
} from '../../entry/src/main/ets/ui/controls/ReaderTouchHapticPolicy.ts';

const scope = { sourceId: 'remote', bookId: 'book', chapterIndex: 5, bodyVersion: 'body', processingVersion: 'rules' };

function catalogFixture() {
  const state = { enabled: true, pending: true, owner: 0, adjacent: undefined as number | undefined,
    metrics: undefined as LocalReadingContentMetrics | undefined, length: 2 };
  const deferred: Array<ReturnType<typeof Promise.withResolvers<void>>> = [];
  const targets: ReaderControlCatalogTarget[] = [];
  const warnings: string[] = [];
  const host = new ReaderControlCatalogRouting({
    canDispatch: () => state.enabled,
    isCatalogPending: () => state.pending,
    captureControlOwner: () => { const owner = state.owner; return () => owner === state.owner && state.enabled; },
    hydrate: () => { const operation = Promise.withResolvers<void>(); deferred.push(operation); return operation.promise; },
    findAdjacent: () => state.adjacent,
    metrics: () => state.metrics,
    catalogLength: () => state.length,
    dispatch: target => targets.push(target),
    warn: (action, error) => warnings.push(`${action}:${error.message}`),
  });
  return { host, state, deferred, targets, warnings };
}

test('a known adjacent chapter dispatches immediately while an incomplete catalogue can still be pending', () => {
  const reader = catalogFixture();
  reader.state.adjacent = 5;
  reader.host.step(0);
  reader.host.seek(NaN);
  reader.host.step(1);
  assert.deepEqual(reader.targets, [{ kind: 'head', chapterIndex: 5 }]);
  assert.deepEqual(reader.deferred, []);
});

test('catalogue completion only dispatches the latest seek and projects its exact stored scalar', async () => {
  const reader = catalogFixture();
  reader.host.step(-1);
  reader.host.seek(25);
  reader.state.metrics = { bookId: 'book', totalScalarLength: 100, chapters: [
    { chapterIndex: 2, scalarLength: 20, cumulativeStart: 0, cumulativeEnd: 20 },
    { chapterIndex: 5, scalarLength: 80, cumulativeStart: 20, cumulativeEnd: 100 },
  ] };
  reader.state.adjacent = 3;
  reader.state.pending = false;
  reader.deferred[0].resolve();
  reader.deferred[1].resolve();
  await setImmediate();
  assert.deepEqual(reader.targets, [{ kind: 'exact', chapterIndex: 5, chapterOffset: 5 }]);
  reader.state.metrics = { bookId: 'book', totalScalarLength: 0, chapters: [] };
  reader.host.seek(50);
  assert.equal(reader.targets.length, 1);
  reader.state.metrics = undefined;
  reader.host.seek(100);
  assert.deepEqual(reader.targets[1], { kind: 'approximate', position: 1, chapterProgress: 1 });
});

test('a changed control owner and an unloaded catalogue retire continuations without re-queuing', async () => {
  const reader = catalogFixture();
  reader.host.step(1);
  reader.state.owner += 1;
  reader.state.pending = false;
  reader.state.adjacent = 2;
  reader.deferred[0].resolve();
  await setImmediate();
  assert.deepEqual(reader.targets, []);
  reader.state.pending = true;
  reader.host.seek(25);
  reader.deferred[1].resolve();
  await setImmediate();
  assert.equal(reader.deferred.length, 2);
  assert.deepEqual(reader.targets, []);
});

test('explicit chapter selection shares the generation while retaining its own owner check and diagnostics', async () => {
  const reader = catalogFixture();
  let dispatches = 0;
  reader.host.seek(30);
  const firstOwner = reader.state.owner;
  reader.host.deferSelection(() => ({
    isCurrent: () => firstOwner === reader.state.owner && reader.state.enabled,
    dispatch: () => { dispatches += 1; },
  }));
  reader.deferred[0].reject(new Error('transport lost'));
  reader.deferred[1].resolve();
  await setImmediate();
  assert.equal(dispatches, 1);
  assert.deepEqual(reader.targets, []);
  assert.deepEqual(reader.warnings, ['seek:transport lost']);
  const retiredOwner = reader.state.owner;
  reader.host.deferSelection(() => ({
    isCurrent: () => retiredOwner === reader.state.owner && reader.state.enabled,
    dispatch: () => assert.fail('retired generation'),
  }));
  reader.host.invalidate();
  reader.deferred[2].resolve();
  await setImmediate();
});

test('an explicitly deferred selection whose own current check fails does not dispatch in the same generation', async () => {
  const reader = catalogFixture();
  let dispatches = 0;
  reader.host.deferSelection(() => ({ isCurrent: () => false, dispatch: () => { dispatches += 1; } }));
  reader.deferred[0].resolve();
  await setImmediate();
  assert.equal(dispatches, 0);
  const owner = reader.state.owner;
  reader.host.deferSelection(() => ({
    isCurrent: () => owner === reader.state.owner && reader.state.enabled,
    dispatch: () => { dispatches += 1; },
  }));
  reader.deferred[1].resolve();
  await setImmediate();
  assert.equal(dispatches, 1);
  assert.deepEqual(reader.warnings, []);
});

test('an explicitly deferred selection alone retires when its owner changes in the same generation', async () => {
  const reader = catalogFixture();
  let dispatches = 0;
  reader.host.deferSelection(() => {
    const owner = reader.state.owner;
    return {
      isCurrent: () => owner === reader.state.owner && reader.state.enabled,
      dispatch: () => { dispatches += 1; },
    };
  });
  reader.state.owner += 1;
  reader.deferred[0].resolve();
  await setImmediate();
  assert.equal(dispatches, 0);
  assert.deepEqual(reader.targets, []);
  assert.deepEqual(reader.warnings, []);
});

test('bookmark and search offsets retain independent body proof and catalogue ownership', () => {
  const target: ReaderDirectoryTargetProof = { sourceId: 'remote', bookId: 'book', catalogRevision: 'catalog',
    structureRevision: 'directories', nodeId: 'chapter-5', chapterIndex: 5, url: 'https://example.test/chapter' };
  const request = { sourceId: 'remote', bookId: 'book', local: false, chapterIndex: 5, chapterOffset: 13 };
  assert.throws(() => readerControlBookmarkPosition({ ...request, directoryTargetProof: target }), /READING_POSITION_SCOPE_UNAVAILABLE/);
  assert.throws(() => readerControlBookmarkPosition({ ...request, positionScope: { ...scope, chapterIndex: 6 } }), /READING_POSITION_SCOPE_MISMATCH/);
  assert.deepEqual(readerControlBookmarkPosition({ ...request, positionScope: scope, directoryTargetProof: target }), {
    bodyVersion: scope.bodyVersion, processingVersion: scope.processingVersion,
    anchors: [{ id: 'requested', offset: 13 }], directoryTargetProof: target,
  });
  assert.deepEqual(readerControlBookmarkPosition({ ...request, chapterOffset: 0, directoryTargetProof: target }),
    { anchors: [], directoryTargetProof: target });
  assert.throws(() => readerControlBookmarkPosition({ ...request, positionScope: scope,
    directoryTargetProof: { ...target, bookId: 'other' } }), /DIRECTORY_SCOPE_CHANGED/);
  assert.equal(readerControlBookmarkPosition({ ...request, sourceId: 'local', local: true }), undefined);
});

function observationFixture() {
  const owner: ReaderControlSelectionOwner = { sourceId: 'local', bookId: 'book', lifecycleToken: 2,
    selectionToken: 4, controlOpenRevision: 7, mounted: true, exitRequested: false, controlVisible: true, controlClosing: false };
  const state = { reading: 'reading', ticket: undefined as ReaderControlSelectionTicket | undefined };
  const reports: Array<[string, ReaderQuickSearchSelectionFacts | ReaderDirectorySelectionFacts]> = [];
  const host = new ReaderControlSelectionObservations({ selectionToken: () => owner.selectionToken,
    ticket: () => state.ticket, owner: () => owner, readingIdentity: () => state.reading,
    publishQuick: (stage, facts) => reports.push([stage, facts]),
    publishDirectory: (stage, facts) => reports.push([stage, facts]),
  });
  const dispatch = (chapterIndex: number) => {
    owner.selectionToken += 1;
    const ticket: ReaderControlSelectionTicket = { sourceId: owner.sourceId, bookId: owner.bookId,
      lifecycleToken: owner.lifecycleToken, selectionToken: owner.selectionToken,
      controlOpenRevision: owner.controlOpenRevision, targetChapterIndex: chapterIndex };
    state.ticket = ticket;
    return ticket;
  };
  const committed = (): ReaderControlObservedCommit => ({ phaseReady: true,
    materializedSelectionToken: owner.selectionToken, visibleSelectionToken: owner.selectionToken,
    visibleChapterIndex: 5, storedChapterIndex: 5, storedChapterOffset: 10, pageStartScalar: 10, pageEndScalar: 20 });
  return { host, state, owner, reports, dispatch, committed };
}

test('quick search captures the actual dispatched anchor and only acknowledges a committed half-open page range', () => {
  const reader = observationFixture();
  const target = { sourceId: 'local', bookId: 'book', bookName: 'Book', chapterIndex: 5, chapterOffset: 5,
    matchLength: 1, snippetStart: 4, chapterTitle: 'Chapter', snippet: 'text' };
  reader.host.observeQuick({ readingId: 'reading', scope: 3, ordinal: 2, epoch: 9, target }, () => {
    target.chapterOffset = 19;
    reader.dispatch(5);
  });
  target.chapterOffset = 20;
  assert.ok(reader.state.ticket);
  reader.host.complete(reader.state.ticket, reader.owner, reader.committed);
  reader.host.complete(reader.state.ticket, reader.owner, () => assert.fail('receipt already consumed'));
  assert.deepEqual(reader.reports, [
    ['selection-admitted', { scope: 3, ordinal: 2, form: 'quick', epoch: 9 }],
    ['selection-committed', { scope: 3, ordinal: 2, form: 'quick', epoch: 9, matchingChapter: true, containsTarget: true }],
  ]);
  reader.host.observeQuick({ readingId: 'reading', scope: 3, ordinal: 2, epoch: 9, target }, () => reader.dispatch(5));
  assert.ok(reader.state.ticket);
  reader.host.complete(reader.state.ticket, reader.owner, reader.committed);
  assert.equal((reader.reports.at(-1)?.[1] as ReaderQuickSearchSelectionFacts).containsTarget, false);
});

test('directory effects require a newer actual ticket, use its captured opening and retire with observation identity', () => {
  const reader = observationFixture();
  let epoch = 9;
  const input = { readingId: 'reading', fromChapterIndex: 2, chapterIndex: 5, readEpoch: () => epoch };
  reader.host.observeDirectory(input, () => {});
  assert.equal(reader.reports.length, 0);
  reader.host.observeDirectory(input, () => { epoch = 10; reader.dispatch(5); });
  reader.owner.controlOpenRevision += 1;
  assert.ok(reader.state.ticket);
  reader.host.complete(reader.state.ticket, reader.owner, () => ({ ...reader.committed(), storedChapterOffset: 0, pageStartScalar: 0 }));
  assert.deepEqual(reader.reports, [
    ['selection-admitted', { fromChapterIndex: 2, chapterIndex: 5, selectionToken: 5, openRevision: 7, epoch: 10 }],
    ['selection-committed', { fromChapterIndex: 2, chapterIndex: 5, selectionToken: 5, openRevision: 7, epoch: 10,
      matchingChapter: true, chapterStart: true }],
  ]);
  reader.host.observeDirectory(input, () => reader.dispatch(5));
  assert.ok(reader.state.ticket);
  reader.state.reading = 'new observation';
  reader.host.complete(reader.state.ticket, reader.owner, () => assert.fail('retired observation cannot read native page'));
  assert.equal(reader.reports.length, 3);
});

test('bookmark panel and chapter refresh share one generation while preserving scheduling and failure ownership', async () => {
  const host = new ReaderControlBookmarkRead();
  const list = Promise.withResolvers<void>();
  const refresh = Promise.withResolvers<void>();
  const calls: string[] = [];
  let listCurrent: (() => boolean) | undefined;
  const open = (owns: () => boolean): ReaderControlBookmarkReadIntent => ({ isCurrent: owns,
    load: current => { listCurrent = current; calls.push('list'); return list.promise; },
    failed: () => assert.fail('old panel request cannot report failure') });
  host.read('opening', open, () => calls.push(`reset:${host.isPending()}`));
  assert.deepEqual(calls, ['reset:false']);
  await setImmediate();
  assert.equal(listCurrent?.(), true);
  host.read('refresh', owns => ({ isCurrent: owns, load: () => { calls.push('refresh'); return refresh.promise; },
    failed: error => calls.push(error.message) }), () => calls.push(`reset:${host.isPending()}`));
  assert.equal(listCurrent?.(), false);
  list.reject(new Error('old list'));
  await setImmediate();
  assert.equal(host.isPending(), true);
  refresh.reject(new Error('this refresh'));
  await setImmediate();
  assert.equal(host.isPending(), false);
  assert.deepEqual(calls, ['reset:false', 'list', 'reset:true', 'refresh', 'this refresh']);
  assert.equal(host.admitNotice('book failure'), true);
  assert.equal(host.admitNotice('book failure'), false);
  host.clearNotice();
  assert.equal(host.admitNotice('book failure'), true);
});

test('only a new and complete bookmark projection can suppress an older observation failure', () => {
  const start: LocalReadingTocEntry[] = [{ index: 5, title: 'Chapter', downloadState: 'unknown' }];
  const complete: LocalReadingTocEntry[] = [{ ...start[0], bookmarks: [] }];
  assert.equal(readerBookmarkReadFailureSuperseded('', start, complete), true);
  assert.equal(readerBookmarkReadFailureSuperseded('', start, start), false);
  assert.equal(readerBookmarkReadFailureSuperseded('', start, [{ ...start[0] }]), false);
  assert.equal(readerBookmarkReadFailureSuperseded('same canonical error', start, complete), false);
});

test('catalog step and seek targets resolve with closeControlOnCommit disabled', () => {
  const toc: LocalReadingTocEntry[] = [
    { index: 2, title: 'Chapter 2', downloadState: 'unknown' },
    { index: 7, title: 'Chapter 7', downloadState: 'unknown' },
  ];
  assert.deepEqual(resolveReaderControlCatalogSelection({ kind: 'head', chapterIndex: 7 }, toc), {
    chapterIndex: 7, chapterOffset: 0, requireChapterStart: true, requestedProgress: undefined, closeControlOnCommit: false,
  });
  assert.deepEqual(resolveReaderControlCatalogSelection({ kind: 'exact', chapterIndex: 7, chapterOffset: 42 }, toc), {
    chapterIndex: 7, chapterOffset: 42, requireChapterStart: false, requestedProgress: undefined, closeControlOnCommit: false,
  });
  assert.deepEqual(resolveReaderControlCatalogSelection({ kind: 'approximate', position: 1, chapterProgress: 0.35 }, toc), {
    chapterIndex: 7, chapterOffset: undefined, requireChapterStart: false, requestedProgress: 0.35, closeControlOnCommit: false,
  });
  assert.equal(resolveReaderControlCatalogSelection({ kind: 'approximate', position: 5, chapterProgress: 0.5 }, toc), undefined);
});

test('continuous chapter stepping anchors on active in-flight selection target and falls back when stale', () => {
  const owner: ReaderControlSelectionOwner = { sourceId: 'local', bookId: 'book', lifecycleToken: 2,
    selectionToken: 5, controlOpenRevision: 7, mounted: true, exitRequested: false, controlVisible: true, controlClosing: false };
  const activeTicket: ReaderControlSelectionTicket = { sourceId: 'local', bookId: 'book', lifecycleToken: 2,
    selectionToken: 5, controlOpenRevision: 7, targetChapterIndex: 8, closeOnCommit: false };
  assert.equal(readerControlStepAnchorChapterIndex(4, activeTicket, owner), 8);
  assert.equal(readerControlStepAnchorChapterIndex(4, undefined, owner), 4);
  assert.equal(readerControlStepAnchorChapterIndex(4, { ...activeTicket, selectionToken: 4 }, owner), 4);
  assert.equal(readerControlStepAnchorChapterIndex(4, { ...activeTicket, bookId: 'other' }, owner), 4);
  assert.equal(readerControlStepAnchorChapterIndex(4, activeTicket, { ...owner, mounted: false }), 4);
});

test('progress slider reduction handles drag, track click, deduplicated end, repeated taps and clamping', () => {
  let state = createReaderControlProgressSliderState();
  const begin = reduceReaderControlProgressSlider(state, 12, 'begin', 0, 100);
  state = begin.state;
  assert.deepEqual(begin, { state: { previewPercent: 12, clickCommittedPercent: -1 }, commitPercent: undefined, inputActivity: true });

  const moving = reduceReaderControlProgressSlider(state, 34, 'moving', 0, 100);
  state = moving.state;
  assert.deepEqual(moving, { state: { previewPercent: 34, clickCommittedPercent: -1 }, commitPercent: undefined, inputActivity: false });

  const end = reduceReaderControlProgressSlider(state, 48, 'end', 0, 100);
  state = end.state;
  assert.deepEqual(end, { state: { previewPercent: -1, clickCommittedPercent: -1 }, commitPercent: 48, inputActivity: true });

  const click = reduceReaderControlProgressSlider(state, 62, 'click', 0, 100);
  state = click.state;
  assert.deepEqual(click, { state: { previewPercent: -1, clickCommittedPercent: 62 }, commitPercent: 62, inputActivity: true });

  const trailingEnd = reduceReaderControlProgressSlider(state, 62, 'end', 0, 100);
  state = trailingEnd.state;
  assert.deepEqual(trailingEnd, { state: { previewPercent: -1, clickCommittedPercent: -1 }, commitPercent: undefined, inputActivity: false });

  const sameTap = reduceReaderControlProgressSlider(state, 62, 'click', 0, 100);
  state = sameTap.state;
  assert.equal(sameTap.commitPercent, 62);
  state = reduceReaderControlProgressSlider(state, 62, 'end', 0, 100).state;

  const beginThenClick = reduceReaderControlProgressSlider(state, 20, 'begin', 0, 100);
  state = beginThenClick.state;
  const clickAfterBegin = reduceReaderControlProgressSlider(state, 75, 'click', 0, 100);
  state = clickAfterBegin.state;
  assert.equal(clickAfterBegin.commitPercent, 75);
  const endAfterBeginClick = reduceReaderControlProgressSlider(state, 75, 'end', 0, 100);
  state = endAfterBeginClick.state;
  assert.equal(endAfterBeginClick.commitPercent, undefined);

  const clamped = reduceReaderControlProgressSlider(state, 150, 'click', 0, 100);
  assert.equal(clamped.commitPercent, 100);
  assert.deepEqual(reduceReaderControlProgressSlider(state, Number.NaN, 'end', 0, 100), {
    state, commitPercent: undefined, inputActivity: false,
  });
  assert.deepEqual(reduceReaderControlProgressSlider(state, 50, 'other', 0, 100), {
    state, commitPercent: undefined, inputActivity: false,
  });
});

test('progress slider haptic reduction emits semantic effects for begin, ticks, boundary entry, and click', () => {
  let state = createReaderControlProgressHapticState();
  const begin = reduceReaderControlProgressHaptic(state, 10.2, 'begin', 0, 100, 1000);
  assert.equal(begin.effect, 'tap');
  state = begin.state;

  // Same integer bucket inside or outside cooldown does not re-trigger.
  const sameBucket = reduceReaderControlProgressHaptic(state, 10.4, 'moving', 0, 100, 1100);
  assert.equal(sameBucket.effect, 'none');
  state = sameBucket.state;

  // New integer bucket inside cooldown window does not trigger.
  const tooSoon = reduceReaderControlProgressHaptic(state, 11.2, 'moving', 0, 100,
    1000 + READER_CONTROL_PROGRESS_HAPTIC_MIN_INTERVAL_MS - 1);
  assert.equal(tooSoon.effect, 'none');
  state = tooSoon.state;

  // New integer bucket after cooldown triggers tick and updates lastBucket/lastHapticMs.
  const tick = reduceReaderControlProgressHaptic(state, 12.1, 'moving', 0, 100,
    1000 + READER_CONTROL_PROGRESS_HAPTIC_MIN_INTERVAL_MS);
  assert.equal(tick.effect, 'tick');
  state = tick.state;

  // Entering min/max boundary triggers boundary immediately even inside cooldown.
  const hitMax = reduceReaderControlProgressHaptic(state, 100, 'moving', 0, 100,
    tick.state.lastHapticMs + 5);
  assert.equal(hitMax.effect, 'boundary');
  state = hitMax.state;

  // Staying at max boundary does not re-trigger.
  const stayMax = reduceReaderControlProgressHaptic(state, 105, 'moving', 0, 100,
    hitMax.state.lastHapticMs + 100);
  assert.equal(stayMax.effect, 'none');
  state = stayMax.state;

  // Leaving boundary then entering min boundary triggers tick then boundary immediately.
  const mid = reduceReaderControlProgressHaptic(state, 50, 'moving', 0, 100,
    hitMax.state.lastHapticMs + 200);
  assert.equal(mid.effect, 'tick');
  const hitMin = reduceReaderControlProgressHaptic(mid.state, 0, 'moving', 0, 100,
    mid.state.lastHapticMs + 5);
  assert.equal(hitMin.effect, 'boundary');

  // Release resets state without firing.
  const end = reduceReaderControlProgressHaptic(hitMin.state, 0, 'end', 0, 100, 2000);
  assert.equal(end.effect, 'none');
  assert.deepEqual(end.state, createReaderControlProgressHapticState());

  // Track click triggers tap once and trailing end does not fire.
  const click = reduceReaderControlProgressHaptic(end.state, 65, 'click', 0, 100, 2100);
  assert.equal(click.effect, 'tap');
  const trailingEnd = reduceReaderControlProgressHaptic(click.state, 65, 'end', 0, 100, 2110);
  assert.equal(trailingEnd.effect, 'none');

  // Invalid inputs and 'other' mode are no-ops.
  assert.deepEqual(reduceReaderControlProgressHaptic(trailingEnd.state, Number.NaN, 'begin', 0, 100, 2200), {
    state: trailingEnd.state, effect: 'none',
  });
  assert.deepEqual(reduceReaderControlProgressHaptic(trailingEnd.state, 70, 'other', 0, 100, 2300), {
    state: trailingEnd.state, effect: 'none',
  });
});

test('touch haptic command resolver prefers preset effects and falls back gracefully', () => {
  const allSupported = (): boolean => true;
  assert.deepEqual(resolveReaderHapticCommand('tick', allSupported), {
    type: 'preset', effectId: READER_HAPTIC_EFFECT_CLOCK_TIMER, count: 1, intensity: 50,
  });
  assert.deepEqual(resolveReaderHapticCommand('tap', allSupported), {
    type: 'preset', effectId: READER_HAPTIC_EFFECT_SOFT, count: 1, intensity: 70,
  });
  assert.deepEqual(resolveReaderHapticCommand('boundary', allSupported), {
    type: 'preset', effectId: READER_HAPTIC_EFFECT_HARD, count: 1, intensity: 80,
  });

  const softOnly = (effectId: string): boolean => effectId === READER_HAPTIC_EFFECT_SOFT;
  assert.deepEqual(resolveReaderHapticCommand('tick', softOnly), {
    type: 'preset', effectId: READER_HAPTIC_EFFECT_SOFT, count: 1, intensity: 45,
  });
  assert.deepEqual(resolveReaderHapticCommand('tap', softOnly), {
    type: 'preset', effectId: READER_HAPTIC_EFFECT_SOFT, count: 1, intensity: 70,
  });
  assert.deepEqual(resolveReaderHapticCommand('boundary', softOnly), {
    type: 'preset', effectId: READER_HAPTIC_EFFECT_SOFT, count: 1, intensity: 90,
  });

  const noneSupported = (): boolean => false;
  assert.deepEqual(resolveReaderHapticCommand('tick', noneSupported), { type: 'time', duration: 6 });
  assert.deepEqual(resolveReaderHapticCommand('tap', noneSupported), { type: 'time', duration: 10 });
  assert.deepEqual(resolveReaderHapticCommand('boundary', noneSupported), { type: 'time', duration: 12 });
});

test('pending progress retention holds committed percent across async load until selection settles', () => {
  let pending = createReaderControlPendingProgressState();
  assert.equal(pending.committedPercent, -1);

  pending = commitReaderControlPendingProgress(72.5);
  assert.deepEqual(pending, { committedPercent: 72.5, observedPending: false });

  // Before chapterSelectionPending becomes true, committed percent remains held.
  pending = reconcileReaderControlPendingProgress(pending, false);
  assert.deepEqual(pending, { committedPercent: 72.5, observedPending: false });

  // While async chapter selection is in flight, committed percent remains held and observedPending flips true.
  pending = reconcileReaderControlPendingProgress(pending, true);
  assert.deepEqual(pending, { committedPercent: 72.5, observedPending: true });
  assert.equal(effectiveReaderControlProgressPercent(-1, pending.committedPercent, 0, 0, 100), 72.5);

  // Active drag preview always takes precedence over committed and document progress.
  assert.equal(effectiveReaderControlProgressPercent(30, pending.committedPercent, 10, 0, 100), 30);

  // Once chapterSelectionPending returns to false, pending progress clears and falls back to document progress.
  pending = reconcileReaderControlPendingProgress(pending, false);
  assert.deepEqual(pending, { committedPercent: -1, observedPending: false });
  assert.equal(effectiveReaderControlProgressPercent(-1, pending.committedPercent, 73.1, 0, 100), 73.1);
  assert.equal(effectiveReaderControlProgressPercent(-1, -1, Number.NaN, 0, 100), 0);
});

test('progress chapter preview resolves complete online and local catalogs without premature body loading', () => {
  const entries: LocalReadingTocEntry[] = [
    { index: 0, title: 'Volume 1', navigable: false, downloadState: 'unknown' },
    { index: 1, title: 'Chapter 1', navigable: true, downloadState: 'unknown' },
    { index: 2, title: '', displayTitle: 'Chapter 2 Display', navigable: true, downloadState: 'unknown' },
    { index: 3, title: 'Chapter 3', navigable: true, downloadState: 'unknown' },
  ];
  const pub = new ReaderDirectoryDataPublication();
  const rev = pub.publish(entries, 1);
  const readableToc = pub.readableEntriesAt(rev);
  assert.deepEqual(readableToc.map((item: LocalReadingTocEntry): number => item.index), [1, 2, 3]);

  // Incomplete catalog never guesses preview chapter titles.
  assert.equal(resolveReaderControlProgressChapterPreview(50, false, readableToc), undefined);
  assert.equal(resolveReaderControlProgressChapterPreview(Number.NaN, true, readableToc), undefined);
  assert.equal(resolveReaderControlProgressChapterPreview(50, true, []), undefined);

  // Online / no-metrics complete catalog maps uniformly across readable entries.
  assert.deepEqual(resolveReaderControlProgressChapterPreview(0, true, readableToc), {
    chapterIndex: 1, chapterTitle: 'Chapter 1', readableChapterPosition: 0,
  });
  assert.deepEqual(resolveReaderControlProgressChapterPreview(50, true, readableToc), {
    chapterIndex: 2, chapterTitle: 'Chapter 2 Display', readableChapterPosition: 1,
  });
  assert.deepEqual(resolveReaderControlProgressChapterPreview(100, true, readableToc), {
    chapterIndex: 3, chapterTitle: 'Chapter 3', readableChapterPosition: 2,
  });

  // Local / exact-metrics complete catalog uses wholeBookAnchorForPercent + publication lookup or scan fallback.
  const metrics: LocalReadingContentMetrics = {
    totalScalarLength: 1000,
    chapters: [
      { chapterIndex: 1, scalarLength: 100, cumulativeStart: 0, cumulativeEnd: 100 },
      { chapterIndex: 2, scalarLength: 700, cumulativeStart: 100, cumulativeEnd: 800 },
      { chapterIndex: 3, scalarLength: 200, cumulativeStart: 800, cumulativeEnd: 1000 },
    ],
  };
  const lookup = (chapterIndex: number): ReaderControlProgressChapterLookup | undefined => {
    const entry = pub.entryAt(rev, chapterIndex);
    const readablePosition = pub.readableRankAt(rev, chapterIndex);
    return entry !== undefined && readablePosition !== undefined ? { entry, readablePosition } : undefined;
  };
  assert.deepEqual(resolveReaderControlProgressChapterPreview(20, true, readableToc, metrics, lookup), {
    chapterIndex: 2, chapterTitle: 'Chapter 2 Display', readableChapterPosition: 1,
  });
  assert.deepEqual(resolveReaderControlProgressChapterPreview(90, true, readableToc, metrics), {
    chapterIndex: 3, chapterTitle: 'Chapter 3', readableChapterPosition: 2,
  });
});
