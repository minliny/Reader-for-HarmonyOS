import assert from 'node:assert/strict';
import test from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { LocalReadingProgress } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import { ReaderPreparedPageSettlement } from '../../entry/src/main/ets/features/reading/application/ReaderPreparedPageSettlement.ts';
import {
  ReadingPageTurnCoordinator, type ReaderPageTurnNativeEvidence, type ReaderPreparedNeighbourIdentity,
  type ReaderPreparedNeighbourOwner, type ReaderRapidPageTurnHost,
} from '../../entry/src/main/ets/features/reading/application/ReadingPageTurnCoordinator.ts';
import {
  createReaderPageGestureState,
  finishReaderPagePan,
  readerPageGestureAdmission,
  startReaderPagePan,
  updateReaderPagePanInPlace,
  type ReaderPageTurnDirection,
} from '../../entry/src/main/ets/features/reading/ui/ReaderPageGestureState.ts';
import {
  readerBookmarkCommittedHint,
  readerBookmarkGestureMatchesRelease,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderBookmarkProjection.ts';
import { readerPageTurnPages } from '../../entry/src/main/ets/features/reading/presentation/ReaderPageChromeModel.ts';

function fixture() {
  const destination: ReaderPreparedNeighbourIdentity = {
    generation: 12, originChapterIndex: 7, originPageStartScalar: 260,
    key: { sourceId: 'remote:origin', bookId: 'book:1', chapterIndex: 8, layoutSignature: 'phone:0', contentVersion: 'body:8' },
    context: { contentVersion: 'body:8' },
  };
  const receipt: LocalReadingProgress = {
    bookId: 'book:1', chapterIndex: 8, chapterOffset: 0, chapterProgress: 0, updatedAt: 14, locationRevision: 'chapter8:0',
  };
  const events: string[] = [];
  let writeReturn: (stored: LocalReadingProgress) => void = () => { throw Error('write was not requested'); };
  let visibleChapter = 7;
  let open = true;
  let layout = 'phone:0';
  let version = 'body:8';
  const origin: ReaderPreparedNeighbourOwner = {
    mounted: () => open, generation: () => 12, visibleChapter: () => visibleChapter, visiblePageStart: () => 260,
    sourceId: () => 'remote:origin', bookId: () => 'book:1', layoutSignature: () => layout,
    contentVersion: (chapterIndex) => chapterIndex === 8 ? version : undefined,
  };
  const settlement = new ReaderPreparedPageSettlement<ReaderPreparedNeighbourIdentity>({
    current: (candidate, lifecycle, generation) => open && candidate === destination && lifecycle === 3 && generation === 5,
    canPresent: () => false,
    persistPresented: async () => { throw new Error('presented-only write would skip durable admission'); },
    write: (_candidate, current) => {
      assert.equal(current(), true);
      events.push('write');
      return new Promise((resolve) => { writeReturn = resolve; });
    },
    acquireWrite: () => {
      events.push('acquire');
      return () => { events.push('release'); };
    },
    gateway: () => ({
      runProgressCommitSerial: async (operation) => operation(),
      loadProgress: async () => ({ kind: 'missing' }),
      handoffPendingProgress: () => { events.push('handoff'); },
    }),
    bookId: () => 'book:1',
    position: (candidate) => ({ chapterIndex: candidate.key.chapterIndex, chapterOffset: 0 }),
    origin: () => undefined,
    releaseUnknownInput: () => { open = false; },
    finish: (generation) => { events.push(`receipt:${generation}`); },
    reportFailure: (error) => { throw error; },
  }, { set: () => 0, clear: () => undefined });
  const coordinator = new ReadingPageTurnCoordinator<ReaderPreparedNeighbourIdentity,
    string, string, string>(settlement);
  const fresh = (candidate: ReaderPreparedNeighbourIdentity) => coordinator.freshPrepared(candidate, origin);
  return {
    coordinator, settlement, destination, receipt, events, origin, fresh,
    writeReturned: () => writeReturn(receipt),
    changeLayout: () => { layout = 'phone:1'; },
    replaceContent: () => { version = 'body:8:updated'; },
    replaceChapter: () => { visibleChapter = 9; },
  };
}

test('continuous rapid input consumes the signed backlog without preparing a page', () => {
  const { coordinator } = fixture();
  const starts: ReaderPageTurnDirection[] = [];
  const host: ReaderRapidPageTurnHost = {
    invalidateSpeechFollow: () => undefined, lifecycleActive: () => true, interactionEnabled: () => true,
    controlVisible: () => false, directBoundary: () => undefined, finishDirectGesture: () => undefined,
    pointerHeld: () => false, workInFlight: () => false, openControl: () => assert.fail('control has no intent'),
    canTurnPage: () => false, continuous: () => true, requiresPreparedPage: () => true,
    prepared: () => assert.fail('continuous does not inspect the paged neighbor'),
    prepare: () => assert.fail('continuous has no offscreen page preparation'),
    prioritize: () => undefined,
    perform: (direction) => { starts.push(direction); return { kind: 'started' }; },
    recordStarted: () => undefined,
  };
  assert.equal(coordinator.request('next', host).kind, 'started');
  assert.equal(coordinator.request('next', host).kind, 'busy');
  assert.equal(coordinator.request('next', host).kind, 'busy');
  assert.equal(coordinator.request('previous', host).kind, 'busy');
  coordinator.completeRapid('previous');
  assert.equal(coordinator.inFlightDirection, 'next');
  coordinator.completeRapid('next');
  assert.equal(coordinator.drain(host).kind, 'started');
  coordinator.completeRapid('next');
  assert.deepEqual(starts, ['next', 'next']);
  assert.equal(coordinator.hasRapidWork(), false);
});

function pagedHost(run: ReturnType<typeof fixture>) {
  const starts: ReaderPreparedNeighbourIdentity[] = [];
  const preparations: ReaderPageTurnDirection[] = [];
  const host: ReaderRapidPageTurnHost = {
    invalidateSpeechFollow: () => undefined, lifecycleActive: () => true, interactionEnabled: () => true,
    controlVisible: () => false, directBoundary: () => undefined, finishDirectGesture: () => undefined,
    pointerHeld: () => false, workInFlight: () => false, openControl: () => assert.fail('control has no intent'),
    canTurnPage: () => true, continuous: () => false, requiresPreparedPage: () => true,
    prepared: (direction) => run.coordinator.preparedPageTurn(direction, false, run.origin) !== undefined,
    prepare: (direction) => { preparations.push(direction); },
    prioritize: () => undefined,
    perform: (direction) => {
      const candidate = run.coordinator.preparedPageTurn(direction, false, run.origin);
      assert.ok(candidate, 'the paged writer only starts for an admitted neighbour');
      starts.push(candidate);
      return { kind: 'started' };
    },
    recordStarted: () => undefined,
  };
  return { host, starts, preparations };
}

test('repeated paged next drains behind the current turn and then requires the new layout neighbour', () => {
  const run = fixture();
  const { coordinator, destination } = run;
  const { host, starts, preparations } = pagedHost(run);
  assert.equal(coordinator.request('next', host).kind, 'preparing');
  coordinator.setNeighbour('next', destination);
  assert.equal(coordinator.drain(host).kind, 'started');
  assert.equal(coordinator.request('next', host).kind, 'busy');
  assert.equal(coordinator.request('next', host).kind, 'busy');
  run.changeLayout();
  coordinator.completeRapid('next');
  assert.equal(coordinator.drain(host).kind, 'preparing');
  const replacement = { ...destination, key: { ...destination.key, layoutSignature: 'phone:1' } };
  coordinator.setNeighbour('next', replacement);
  assert.equal(coordinator.drain(host).kind, 'started');
  coordinator.cancelRapid();
  coordinator.completeRapid('next');
  assert.equal(coordinator.drain(host).kind, 'busy');
  assert.deepEqual(preparations, ['next', 'next']);
  assert.deepEqual(starts, [destination, replacement]);
  assert.equal(coordinator.hasRapidWork(), false);
});

test('a deferred pointer release only replays paged requests that survive cancellation', () => {
  const run = fixture();
  const { coordinator, destination } = run;
  const { host, starts, preparations } = pagedHost(run);
  coordinator.setNeighbour('next', destination);
  assert.equal(coordinator.reserveDeferredPointer(), true);
  assert.equal(coordinator.request('next', host).kind, 'busy');
  coordinator.cancelRapid();
  coordinator.releaseDeferredPointer();
  assert.equal(coordinator.drain(host).kind, 'busy');
  assert.equal(coordinator.reserveDeferredPointer(), true);
  assert.equal(coordinator.request('next', host).kind, 'busy');
  coordinator.releaseDeferredPointer();
  assert.equal(coordinator.drain(host).kind, 'started');
  coordinator.completeRapid('next');
  assert.deepEqual(starts, [destination]);
  assert.deepEqual(preparations, []);
  assert.equal(coordinator.hasRapidWork(), false);
});

test('cancelled or replaced slide frame callbacks cannot settle the next generation', () => {
  const { coordinator } = fixture();
  const frames: Array<() => void> = [];
  const offsets: number[] = [];
  const finished: number[] = [];
  let now = 0;
  const host = {
    mounted: () => true, generation: () => coordinator.generation, now: () => now,
    publishOffset: (offset: number) => { offsets.push(offset); },
    postFrame: (run: () => void) => { frames.push(run); },
    finished: (generation: number) => { finished.push(generation); },
  };
  coordinator.generation = 4;
  coordinator.startSlide(-400, 4, { offset: -30, width: 400, velocity: 0, gestureUndecided: true }, host);
  const oldFrame = frames.shift()!;
  coordinator.cancelSlide();
  coordinator.generation = 5;
  coordinator.startSlide(0, 5, { offset: -30, width: 400, velocity: 0, gestureUndecided: false }, host);
  now = 500;
  oldFrame();
  assert.deepEqual(offsets, [-30, -30]);
  assert.deepEqual(finished, []);
  frames.shift()!();
  assert.deepEqual(offsets, [-30, -30, 0]);
  assert.deepEqual(finished, [5]);
  assert.equal(coordinator.hasSlide(), false);
});

test('stage reuses neighbours only for matching page and bookmark revisions', () => {
  const read = (value: string) => () => value;
  const unexpected = () => assert.fail('cache hits and hidden pages must not read providers');
  const initial = readerPageTurnPages<string>(undefined, 11, 2, '', read('origin'), () => undefined, read('destination'));
  const same = readerPageTurnPages(initial, 11, 2, '', unexpected, unexpected, unexpected);
  assert.equal(same.next, 'destination');
  assert.equal(same.current, 'origin');
  const changed = readerPageTurnPages(same, 12, 2, '', read('destination'), read('origin'), () => undefined);
  assert.equal(changed.next, undefined);
  assert.equal(changed.current, 'destination');
  assert.equal(changed.previous, 'origin');
  const bookmarked = readerPageTurnPages(changed, 12, 3, '', read('starred'), () => undefined, read('new'));
  assert.equal(bookmarked.current, 'starred');
  assert.equal(bookmarked.previous, undefined);
  assert.equal(bookmarked.next, 'new');
  const hidden = readerPageTurnPages(bookmarked, -1, 3, '', unexpected, unexpected, unexpected);
  assert.equal(hidden.current, '');
  assert.equal(hidden.next, undefined);
});

test('a mounted gesture retains its measured neighbor across layout reflow but rejects replacement body or origin', () => {
  const { coordinator, destination, origin, fresh, changeLayout, replaceContent, replaceChapter } = fixture();
  assert.equal(fresh(destination), true);
  coordinator.setNeighbour('next', destination);
  coordinator.admitPrepared(destination);
  changeLayout();
  assert.equal(fresh(destination), false);
  assert.equal(coordinator.preparedPageTurn('next', true, origin), destination);
  assert.equal(coordinator.preparedPageTurn('next', false, origin), undefined);
  assert.equal(coordinator.preparedPageTurn('previous', true, origin), undefined);
  coordinator.setNeighbour('next', { ...destination });
  assert.equal(coordinator.preparedPageTurn('next', true, origin), undefined);
  coordinator.setNeighbour('next', destination);
  coordinator.clearUnprotectedNeighbours(destination);
  assert.equal(coordinator.neighbour('next'), destination);
  replaceContent();
  assert.equal(coordinator.preparedPageTurn('next', true, origin), undefined);
  replaceChapter();
  assert.equal(coordinator.preparedPageTurn('next', true, origin), undefined);
  coordinator.clearAdmittedPrepared();
  assert.equal(coordinator.admittedPrepared(), undefined);
});

test('only a current visual endpoint can start the cross-chapter write, and a matching durable receipt permits promotion', async () => {
  const { coordinator, settlement, destination, receipt, events, fresh, writeReturned } = fixture();
  coordinator.generation = 5;
  settlement.stage(destination);
  let autoPending = true;
  const evidence: ReaderPageTurnNativeEvidence = {
    mounted: () => true, surfaceMounted: () => true, simulation: () => true, active: () => true,
    surfaceGeneration: () => 5, automaticStartPending: () => autoPending, awaitingSlots: () => false, phase: () => 'settling',
  };
  assert.equal(coordinator.nativeEvent('commitEndpoint', 5, evidence), undefined);
  autoPending = false;
  assert.equal(coordinator.canRetireAutomaticTurn(true, 'autoTimer', 'autoTimer'), true);
  assert.equal(coordinator.canRetireAutomaticTurn(true, 'ttsFollow', 'ttsFollow'), true);
  assert.equal(coordinator.canRetireAutomaticTurn(true, 'autoTimer', 'ttsFollow'), false);
  assert.equal(coordinator.canRetireAutomaticTurn(true, 'manual'), false);
  assert.equal(coordinator.nativeEvent('commitEndpoint', 4, evidence), undefined);
  coordinator.recordVisualEndpoint(4, 3);
  assert.deepEqual(events, []);
  assert.equal(coordinator.nativeEvent('commitEndpoint', 5, evidence), 'commitEndpoint');
  coordinator.recordVisualEndpoint(5, 3);
  coordinator.recordVisualEndpoint(5, 3);
  assert.equal(coordinator.canRetireAutomaticTurn(true, 'autoTimer', 'autoTimer'), false);
  assert.deepEqual(events, ['acquire', 'write']);
  assert.deepEqual(coordinator.joinPersistence(5, false, fresh), { action: 'wait' });
  writeReturned();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['acquire', 'write', 'release', 'receipt:5']);
  assert.deepEqual(coordinator.joinPersistence(4, false, fresh), { action: 'wait' });
  assert.deepEqual(coordinator.joinPersistence(5, false, fresh), { action: 'promote', prepared: destination, stored: receipt });
});

test('old native rollback and slot receipts cannot settle the current owner', () => {
  const { coordinator } = fixture();
  coordinator.generation = 9;
  const oldSurface: ReaderPageTurnNativeEvidence = {
    mounted: () => true, surfaceMounted: () => true, simulation: () => true, active: () => true,
    surfaceGeneration: () => 8, automaticStartPending: () => false, awaitingSlots: () => true, phase: () => 'rollback',
  };
  assert.equal(coordinator.nativeEvent('rollbackComplete', 8, oldSurface), undefined);
  assert.equal(coordinator.nativeEvent('slotsCommitted', 9, oldSurface), undefined);
  const currentSurface: ReaderPageTurnNativeEvidence = { ...oldSurface, surfaceGeneration: () => 9 };
  assert.equal(coordinator.nativeEvent('rollbackComplete', 9, currentSurface), 'rollbackComplete');
  assert.equal(coordinator.nativeEvent('slotsCommitted', 9, currentSurface), 'slotsCommitted');
});

test('the terminal sheet is released only for matching native and ArkUI stage revisions', () => {
  const { coordinator } = fixture();
  coordinator.generation = 5;
  const evidence = {
    active: true, simulation: true, surfaceGeneration: 5, awaitingSlots: false,
    expectedRevision: 7, readyRevision: 7, scheduledRevision: 7, phase: 'logicalPromoted' as const,
  };
  assert.equal(coordinator.confirmFrame(4, evidence), false);
  assert.equal(coordinator.confirmFrame(5, { ...evidence, awaitingSlots: true }), false);
  assert.equal(coordinator.confirmFrame(5, { ...evidence, scheduledRevision: 6 }), false);
  assert.equal(coordinator.confirmFrame(5, { ...evidence, readyRevision: 6 }), false);
  assert.equal(coordinator.confirmFrame(5, { ...evidence, phase: 'surfaceHidden' }), false);
  assert.equal(coordinator.confirmFrame(5, evidence), true);
});

test('the raw UP acknowledged by native never enters the rapid queue as a second turn', () => {
  const run = fixture();
  const { coordinator } = run;
  const { host } = pagedHost(run);
  coordinator.acknowledgeNativePointerTurn('next');
  assert.deepEqual(coordinator.request('next', host, true), { kind: 'started' });
  assert.equal(coordinator.pendingDelta, 0);
  assert.equal(coordinator.inFlightDirection, undefined);
  coordinator.request('next', host, true);
  assert.equal(coordinator.pendingDelta, 1);
});

test('deferred window/chapter work is drained once, with requested chapter ahead of speculative replacements', () => {
  const { coordinator } = fixture();
  coordinator.deferRequestedChapter();
  coordinator.deferContentProjection(5);
  coordinator.deferReplaceReload();
  coordinator.deferChapterSelection('old tts');
  coordinator.discardDeferredSelectionIf((selection) => selection === 'old tts');
  coordinator.deferChapterSelection('manual');
  coordinator.deferViewport(390, 710);
  coordinator.deferAppearance('compact');
  assert.equal(coordinator.takeDeferredWork(true, true), undefined);
  assert.equal(coordinator.takeDeferredWork(false, false), undefined);
  const work = coordinator.takeDeferredWork(false, true)!;
  assert.equal(coordinator.deferredChapterAction(work), 'requested');
  assert.deepEqual(work.viewport, { width: 390, height: 710 });
  assert.equal(work.appearance, 'compact');
  assert.equal(work.selection, 'manual');
  const followUp = coordinator.takeDeferredWork(false, true)!;
  assert.equal(coordinator.deferredChapterAction(followUp), 'none');
  assert.equal(followUp.viewport, undefined);
});


test('bookmark rollback does not ask the horizontal renderer to acquire or settle a sheet', () => {
  const { coordinator } = fixture();
  const gesture = { ...createReaderPageGestureState(), phase: 'settling', settleTarget: 'rollback' } as const;
  const guardedRenderer = {
    simulation: () => assert.fail('bookmark keeps native surface out of rebound'),
    slide: () => assert.fail('bookmark keeps flat slide out of rebound'),
  };
  assert.equal(coordinator.gestureAction({ ...gesture, owner: 'bookmark' }, guardedRenderer), 'bookmark');
  const slideRenderer = { simulation: () => false, slide: () => true };
  assert.equal(coordinator.gestureAction({ ...gesture, owner: 'horizontalPage' }, slideRenderer), 'rollback');
  assert.equal(coordinator.gesturePresentationPhase('idle', false, true), undefined);
});

test('native animateOffset skips postFrame polling, exposes live slidePosition, and fences stale completions', () => {
  const { coordinator } = fixture();
  const postFrames: Array<() => void> = [];
  const offsets: number[] = [];
  const finished: number[] = [];
  const nativeCalls: Array<{ target: number; durationMs: number; onFinish: () => void; cancelled: boolean }> = [];
  let now = 100;
  const host = {
    mounted: () => true,
    generation: () => coordinator.generation,
    now: () => now,
    publishOffset: (offset: number) => { offsets.push(offset); },
    postFrame: (run: () => void) => { postFrames.push(run); },
    finished: (generation: number) => { finished.push(generation); },
    animateOffset: (target: number, durationMs: number, onFinish: () => void) => {
      const record = { target, durationMs, onFinish, cancelled: false };
      nativeCalls.push(record);
      return () => { record.cancelled = true; };
    },
  };

  coordinator.generation = 7;
  coordinator.startSlide(-400, 7, { offset: -40, width: 400, velocity: 0, gestureUndecided: false }, host);
  assert.equal(postFrames.length, 0);
  assert.equal(nativeCalls.length, 1);
  assert.equal(nativeCalls[0].target, -400);
  assert.ok(nativeCalls[0].durationMs > 0);
  assert.equal(coordinator.hasSlide(), true);

  now = 100 + nativeCalls[0].durationMs / 2;
  const mid = coordinator.slidePosition(now);
  assert.ok(mid !== undefined && mid < -40 && mid > -400);

  coordinator.cancelSlide();
  assert.equal(nativeCalls[0].cancelled, true);
  assert.equal(coordinator.hasSlide(), false);

  coordinator.generation = 8;
  coordinator.startSlide(0, 8, { offset: mid!, width: 400, velocity: 0, gestureUndecided: false }, host);
  nativeCalls[0].onFinish();
  assert.deepEqual(finished, []);
  nativeCalls[1].onFinish();
  assert.deepEqual(finished, [8]);
  assert.equal(coordinator.hasSlide(), false);
  assert.deepEqual(offsets, []);
});

test('shared gestureState mutated in-place to dragging is still admitted by coordinator', () => {
  const { coordinator } = fixture();
  const baseGate = {
    ready: true,
    loadingChapter: false,
    hasCurrentPage: true,
    selectionPublished: true,
    writeActive: false,
    preparing: false,
    inputEnabled: true,
    windowPolicyPending: false,
    settlementActive: false,
  };
  const shared = startReaderPagePan(400, 300, 500, 100, 800);
  coordinator.gesture = shared;
  assert.equal(coordinator.canAdmitPageTurn(baseGate), true);

  updateReaderPagePanInPlace(shared, -18, 0, -600, 282, 500, 0, 140);
  assert.equal(shared.owner, 'horizontalPage');
  assert.equal(shared.phase, 'dragging');
  assert.strictEqual(coordinator.gesture, shared);

  const admission = readerPageGestureAdmission(
    shared,
    () => coordinator.canAdmitPageTurn(baseGate),
    () => coordinator.canAdmitPageTurn({ ...baseGate, preparing: false }),
  );
  assert.equal(admission, 'admitted');
  assert.equal(coordinator.canAdmitPageTurn({ ...baseGate, preparing: true }), false);
  assert.equal(coordinator.canAdmitPageTurn({ ...baseGate, settlementActive: true }), false);
  assert.equal(coordinator.canAdmitPageTurn({ ...baseGate, windowPolicyPending: true }), false);
});

test('settlement tapOnlyInput protects active turns and deferred pointer promotion releases pendingPointer', () => {
  const run = fixture();
  const { coordinator, settlement, destination } = run;
  const { host, starts } = pagedHost(run);
  coordinator.setNeighbour('next', destination);

  assert.equal(coordinator.isTapOnlyInput(true, false, false), false);
  assert.equal(coordinator.isTapOnlyInput(false, false, false), true);
  assert.equal(coordinator.isTapOnlyInput(true, false, true), true);
  assert.equal(coordinator.isTapOnlyInput(true, true, false), true);
  settlement.stage(destination);
  assert.equal(coordinator.isTapOnlyInput(true, false, false), true);
  settlement.discardDestination();

  assert.equal(coordinator.reserveDeferredPointer(), true);
  assert.equal(coordinator.request('next', host).kind, 'busy');
  // Promoting a deferred pointer to a live regrab must release pendingPointer so drain proceeds on release.
  coordinator.releaseDeferredPointer();
  assert.equal(coordinator.drain(host).kind, 'started');
  assert.deepEqual(starts, [destination]);
  coordinator.completeRapid('next');
});

test('completeGestureSettlement clears lingering settling phase back to idle', () => {
  const { coordinator } = fixture();
  const gesture = startReaderPagePan(400, 200, 300, 100, 800);
  updateReaderPagePanInPlace(gesture, -80, 0, -800, 120, 300, 0, 160);
  const decision = finishReaderPagePan(gesture, -80, 0, -800, 120, 300, 0, 160);
  coordinator.gesture = decision.state;
  assert.equal(coordinator.phase(false, coordinator.gesture.phase), 'settling');

  coordinator.completeGestureSettlement();
  assert.equal(coordinator.gesture.phase, 'idle');
  assert.equal(coordinator.phase(false, coordinator.gesture.phase), 'idle');
});

test('bookmark release validation guards stale content/status and committed hints match initial status', () => {
  const ticket = {
    anchor: 'local:book:1:0:100',
    chapterIndex: 1,
    contentVersion: 'v1',
    initialStatus: 'empty' as const,
  };
  const matching = {
    mounted: true,
    anchor: 'local:book:1:0:100',
    chapterIndex: 1,
    contentVersion: 'v1',
    currentStatus: 'empty' as const,
  };
  assert.equal(readerBookmarkGestureMatchesRelease(ticket, matching), true);
  assert.equal(readerBookmarkGestureMatchesRelease(ticket, { ...matching, mounted: false }), false);
  assert.equal(readerBookmarkGestureMatchesRelease(ticket, { ...matching, anchor: 'local:book:1:100:200' }), false);
  assert.equal(readerBookmarkGestureMatchesRelease(ticket, { ...matching, chapterIndex: 2 }), false);
  assert.equal(readerBookmarkGestureMatchesRelease(ticket, { ...matching, contentVersion: 'v2' }), false);
  assert.equal(readerBookmarkGestureMatchesRelease(ticket, { ...matching, currentStatus: 'bookmarked' }), false);

  assert.deepEqual(readerBookmarkCommittedHint('empty'), { text: '已夹入书签', tone: 'primary' });
  assert.deepEqual(readerBookmarkCommittedHint('bookmarked'), { text: '已移出书签', tone: 'accent' });
});

test('failPreparation stops retry storms and falls back to direct chapter navigation for explicit turns', () => {
  const { coordinator } = fixture();
  let preparedNext = false;
  let prepareCalls = 0;
  let performCalls: ReaderPageTurnDirection[] = [];
  let recordedStarts = 0;
  const host: ReaderRapidPageTurnHost = {
    invalidateSpeechFollow: () => undefined,
    lifecycleActive: () => true,
    interactionEnabled: () => true,
    controlVisible: () => false,
    directBoundary: () => undefined,
    finishDirectGesture: () => undefined,
    pointerHeld: () => false,
    workInFlight: () => false,
    openControl: () => assert.fail('control should not open'),
    canTurnPage: () => true,
    continuous: () => false,
    requiresPreparedPage: () => true,
    prepared: (direction) => direction === 'next' ? preparedNext : false,
    prepare: () => { prepareCalls += 1; },
    prioritize: () => undefined,
    perform: (direction) => {
      performCalls.push(direction);
      return { kind: 'preparing' };
    },
    recordStarted: () => { recordedStarts += 1; },
  };

  assert.equal(coordinator.request('next', host).kind, 'preparing');
  assert.equal(coordinator.pendingDelta, 1);
  assert.equal(prepareCalls, 1);

  // Adjacent preparation fails: clears rapidDelta so prepare() is never re-entered
  // in an infinite loop, and falls back directly to host.perform('next').
  const recovered = coordinator.failPreparation('next', host);
  assert.equal(recovered.kind, 'preparing');
  assert.equal(coordinator.pendingDelta, 0);
  assert.equal(coordinator.hasRapidWork(), false);
  assert.equal(prepareCalls, 1);
  assert.deepEqual(performCalls, ['next']);
  assert.equal(recordedStarts, 0);

  // Speculative background preparation failure without pending user turn does NOT trigger navigation.
  const idleOutcome = coordinator.failPreparation('next', host);
  assert.equal(idleOutcome.kind, 'busy');
  assert.deepEqual(performCalls, ['next']);
  assert.equal(prepareCalls, 1);
});

test('failPreparation in non-requested direction preserves user reverse or control intent', () => {
  const { coordinator } = fixture();
  let prepareCalls: ReaderPageTurnDirection[] = [];
  let openedControl = false;
  const host: ReaderRapidPageTurnHost = {
    invalidateSpeechFollow: () => undefined,
    lifecycleActive: () => true,
    interactionEnabled: () => true,
    controlVisible: () => false,
    directBoundary: () => undefined,
    finishDirectGesture: () => undefined,
    pointerHeld: () => false,
    workInFlight: () => false,
    openControl: () => { openedControl = true; },
    canTurnPage: () => true,
    continuous: () => false,
    requiresPreparedPage: () => true,
    prepared: () => false,
    prepare: (direction) => { prepareCalls.push(direction); },
    prioritize: () => undefined,
    perform: () => assert.fail('perform should not run when preparing opposite direction'),
    recordStarted: () => undefined,
  };

  assert.equal(coordinator.request('previous', host).kind, 'preparing');
  assert.equal(coordinator.pendingDelta, -1);
  assert.deepEqual(prepareCalls, ['previous']);

  // An unrelated 'next' prefetch failure must keep the user's 'previous' intent.
  const previousOutcome = coordinator.failPreparation('next', host);
  assert.equal(previousOutcome.kind, 'preparing');
  assert.equal(coordinator.pendingDelta, -1);
  assert.deepEqual(prepareCalls, ['previous', 'previous']);

  // When controlRequested is active, failing 'next' still clears matching rapidDelta and opens control.
  coordinator.cancelRapid();
  assert.equal(coordinator.request('next', host).kind, 'preparing');
  coordinator.requestControl();
  const controlOutcome = coordinator.failPreparation('next', host);
  assert.equal(controlOutcome.kind, 'blocked');
  assert.equal(openedControl, true);
  assert.equal(coordinator.pendingDelta, 0);
});

test('ReaderPageTurnController.resolveDeferred("control") during settlement queues requestControl() and opens on settle', async () => {
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    stripEtsDecorators: true,
    specifiers: {
      ...READING_COMMON_SPECIFIERS,
      '@ohos.url': STRICT_OHOS_URL_STUB,
      '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
      '@ohos.file.fs': createStrictHarmonyFsStub(),
      '@kit.ArkUI': STRICT_ARKUI_FRAME_CALLBACK_STUB,
      '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
      '@ohos.animator': 'export class AnimatorResult {}',
      '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (x) => x }), springMotion: () => ({}) };',
      '../../../app/ReaderWindowCoordinator':
        'export class ReaderWindowCoordinator { static metrics() { return { viewportWidth: 360, viewportHeight: 800, densityPixels: 3, scaledDensity: 3 }; } }',
      '../../../ui/foundation/ReaderMotionPolicy':
        'export function readerMotionReducedFadeParam() { return {}; } export function readerMotionAnimateParam() { return {}; }',
      '../../../ui/foundation/MotionSpec':
        'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
      './ReaderAppearanceRenderStyle':
        'export function readerAppearanceSnapshotFontFamily() { return ""; } export function readerAppearanceChromeTone() { return "day"; }',
      './BookTurnNativeBridge':
        'export const BOOK_TURN_PROFILE_AUTOMATIC = 0; export const BOOK_TURN_PROFILE_MANUAL = 1; export const BOOK_TURN_PROFILE_RAPID = 2; ' +
        'export class BookTurnNativeBridge { session = { isReady: () => false }; scheduleTextures() {} surfaceLoaded() {} onNativeEvent() {} } export class BookTurnNativeEvent {} ' +
        'export function beginBookTurnMotion() {} export function bookTurnInput() { return {}; } ' +
        'export function stopBookTurnMotion() {} export function updateBookTurnMotionInPlace() {}',
      './ReaderPageGeometryHost': 'export function firstReaderParagraphStart() { return 0; }',
      './ReaderUIFrameCallback': 'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } }',
    },
    suffixes: {
      ...READING_COMMON_SUFFIXES,
      '/ReaderRuntimeOwner':
        'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
    },
  });
  try {
    const { ReadingRenderState } = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
    const { ReaderPageTurnController } = await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
    const renderState = new ReadingRenderState();
    renderState.published.mounted = true;
    renderState.published.exiting = false;
    renderState.published.ready = true;
    renderState.session.mounted = true;
    renderState.session.exitRequested = false;
    renderState.pageTurn.pageTurnSettlementActive = true;
    const route = {
      sourceId: () => 'local',
      bookId: () => 'book-1',
      appForeground: () => true,
      windowChromeActive: () => true,
      interactionBlocked: () => false,
      controlObscured: () => false,
      externalInputCurrent: () => true,
      chapterSelectionToken: () => 1,
      reduceMotion: () => true,
    };
    let openControlCalls = 0;
    let controller: InstanceType<typeof ReaderPageTurnController>;
    controller = new ReaderPageTurnController(
      {
        route,
        renderState,
        shared: {
          transientFeedback: { show: () => undefined },
          exitProgress: { writeActive: false },
          autoPage: {
            pageCommitted: () => undefined,
            resumePendingTurn: () => undefined,
            snapshot: () => ({ generation: 1, status: 'stopped' }),
          },
        },
      } as never,
      () => undefined,
      () => undefined,
      () => undefined,
      {
        session: () => ({} as never),
        handoffPendingProgress: () => undefined,
        onProgressConfirmed: () => undefined,
        onChapterCommitted: () => undefined,
        requestCatalog: () => undefined,
        openNextChapter: () => undefined,
        retireChapterPlayback: () => undefined,
        requestExit: () => undefined,
        applyRequestedChapter: () => undefined,
        applyDeferredChapterSelection: () => undefined,
        renderPage: () => ({} as never),
        scheduleSpeechFollow: () => undefined,
        invalidateSpeechFollow: () => undefined,
        onPageTurnCommitted: () => undefined,
        openControl: () => {
          if (controller.beginControlOpen()) {
            openControlCalls += 1;
          }
        },
        stepContinuous: () => ({ kind: 'ignored' } as never),
        discardAdjacentMeasurement: () => undefined,
        publishDestination: () => undefined,
        prepareNeighbour: () => undefined,
        measurePreviousChapter: () => undefined,
        measurePageAt: () => undefined,
        observeChapterTransition: () => undefined,
        flushDeferredImages: () => undefined,
        resumeDeferredMeasurement: () => undefined,
        reprojectChapter: () => undefined,
      },
    );

    assert.equal(controller.reserveDeferred(), true);
    controller.resolveDeferred('control');
    assert.equal(openControlCalls, 0);
    assert.equal(controller.drain().kind, 'busy');

    // Settling completes -> completeDirectTurn() / drain() opens controls once.
    renderState.pageTurn.pageTurnSettlementActive = false;
    controller.completeDirectTurn();
    assert.equal(openControlCalls, 1);
    controller.drain();
    assert.equal(openControlCalls, 1);
  } finally {
    hooks.deregister();
  }
});
