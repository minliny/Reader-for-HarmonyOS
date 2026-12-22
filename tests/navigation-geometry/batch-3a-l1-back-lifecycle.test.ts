import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ReaderNavigation,
  SourceBackPreviewState,
  TokenBackStack,
  buildBackGesturePreviewContext,
  classifyBackGesturePreview,
  resolvePreviewTargetVisitId,
  retainedReaderRoute,
  type BackGesturePreviewContext,
  type ReaderBackTarget,
} from '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';

function fakeOwner(label: string): ReaderRuntimeOwner {
  return { label } as unknown as ReaderRuntimeOwner;
}

// ① D1-A2: sourceTools opens a modal; stale source unmount emits blocked=false without releasing live guard.
test('Batch 3A / D1-A2: stale source unmount false does not clear live sourceTools back-preview block', () => {
  const state = new SourceBackPreviewState();
  const sourceId = 'source:1:1';
  const toolsId = 'sourceTools:2:1';

  // Live source page initially blocked, then sourceTools opens a modal on its own opening identity.
  assert.equal(state.setBlocked('source', sourceId, true, true, true), true);
  assert.equal(state.setBlocked('sourceTools', toolsId, true, true, true), true);
  assert.equal(state.isBlocked('sourceTools', toolsId), true);

  // Old source page disappears and emits onBackPreviewBlocked(false).
  assert.equal(state.setBlocked('source', sourceId, false, false, false), true);
  assert.equal(state.isBlocked('source', sourceId), false);
  // Live sourceTools block MUST remain intact!
  assert.equal(state.isBlocked('sourceTools', toolsId), true);

  // Stale opening attempting to set blocked=true must be rejected strictly (no !blocked || identityCurrent loophole).
  assert.equal(state.setBlocked('sourceTools', 'sourceTools:stale:1', true, true, false), false);
  assert.equal(state.setBlocked('sourceTools', 'sourceTools:stale:2', true, false, true), false);
  assert.equal(state.isBlocked('sourceTools', 'sourceTools:stale:1'), false);
  assert.equal(state.isBlocked('sourceTools', 'sourceTools:stale:2'), false);

  // Only matching (route, openingIdentity) clear unlocks sourceTools.
  assert.equal(state.setBlocked('sourceTools', 'sourceTools:other:1', false, true, true), false);
  assert.equal(state.isBlocked('sourceTools', toolsId), true);
  assert.equal(state.setBlocked('sourceTools', toolsId, false, true, true), true);
  assert.equal(state.isBlocked('sourceTools', toolsId), false);
});

// ② D1-A6: LocalBookDetail moreSheet + coverSheet + coverUrlDialog stacked during close animation.
test('Batch 3A / D1-A6: TokenBackStack preserves LIFO order across overlapping detail sheets and late unmounts', () => {
  const stack = new TokenBackStack();
  const events: string[] = [];
  let moreOpen = true;
  let coverSheetOpen = false;
  let coverUrlDialogOpen = false;

  // 1. moreSheet opens.
  stack.set('detail:1', (): boolean => {
    if (moreOpen) {
      moreOpen = false;
      events.push('close-more');
      return true;
    }
    return false;
  });

  // 2. moreSheet starts closing animation (moreOpen=false, token still mounted) while coverSheet opens on top.
  moreOpen = false;
  coverSheetOpen = true;
  coverUrlDialogOpen = true;
  stack.set('cover-sheet:detail:1', (): boolean => {
    if (coverUrlDialogOpen) {
      coverUrlDialogOpen = false;
      events.push('close-cover-url');
      return true;
    }
    if (coverSheetOpen) {
      coverSheetOpen = false;
      events.push('close-cover-sheet');
      return true;
    }
    return false;
  });

  // Late finishMoreSheet() unregisters moreSheet's token: coverSheet MUST remain on top!
  stack.set('detail:1', undefined);
  assert.equal(stack.hasAny(), true);

  // First Back closes coverUrlDialog (topmost layer).
  assert.equal(stack.consume(), true);
  assert.deepEqual(events, ['close-cover-url']);

  // Second Back closes coverSheet.
  assert.equal(stack.consume(), true);
  assert.deepEqual(events, ['close-cover-url', 'close-cover-sheet']);

  // Unregister coverSheet now leaves stack empty.
  stack.set('cover-sheet:detail:1', undefined);
  assert.equal(stack.hasAny(), false);
  assert.equal(stack.consume(), false);
});

test('Batch 3A / D1-A6: popping top sheet restores previous live sheet underneath', () => {
  const stack = new TokenBackStack();
  const events: string[] = [];

  stack.set('detail:1', (): boolean => { events.push('more'); return true; });
  stack.set('cover-sheet:detail:1', (): boolean => { events.push('cover'); return true; });

  assert.equal(stack.consume(), true);
  assert.deepEqual(events, ['cover']);

  stack.set('cover-sheet:detail:1', undefined);
  assert.equal(stack.hasAny(), true);
  assert.equal(stack.consume(), true);
  assert.deepEqual(events, ['cover', 'more']);
});

// ③ X-P2-4 (D1-B1): Dual temporary Back registrations on the same route, reverse unregister preserves outer hook.
test('Batch 3A / X-P2-4: temporaryBackLeases LIFO stack keeps outer hook on inner unregister and prunes on visit pop', () => {
  const nav = new ReaderNavigation();
  const owner = fakeOwner('runtime-1');
  nav.show('source', 'push');
  const gen = nav.snapshot().generation;
  const events: string[] = [];

  // Register outer then inner temporary Back on the same route/generation.
  nav.setTemporaryBack('source', gen, owner, (): boolean => {
    events.push('outer');
    return true;
  }, 'outer-panel', (): boolean => true);

  nav.setTemporaryBack('source', gen, owner, (): boolean => {
    events.push('inner');
    return true;
  }, 'inner-dialog');

  // Settings switch remains blocked because outer lease still blocks it even while inner is on top.
  assert.equal(nav.canSwitchSettingsPane(owner), false);

  // Back hits inner first (LIFO).
  assert.equal(nav.consumeTemporaryBack((o): boolean => o === owner, (): void => {}), true);
  assert.deepEqual(events, ['inner']);

  // Unregister inner by token; outer MUST survive!
  nav.setTemporaryBack('source', gen, owner, undefined, 'inner-dialog');
  assert.equal(nav.canSwitchSettingsPane(owner), false);
  assert.equal(nav.consumeTemporaryBack((o): boolean => o === owner, (): void => {}), true);
  assert.deepEqual(events, ['inner', 'outer']);

  // Push a child visit ('sourceTools'): outer lease on 'source' is not active on 'sourceTools'.
  nav.show('sourceTools', 'push');
  assert.equal(nav.consumeTemporaryBack((o): boolean => o === owner, (): void => {}), false);
  assert.equal(nav.canSwitchSettingsPane(owner), true);

  // Pop back to 'source': outer lease still present on surviving visit.
  nav.show('source', 'pop');
  assert.equal(nav.canSwitchSettingsPane(owner), false);

  // Pop back to 'bookshelf': 'source' visit is removed, so its lease is automatically pruned!
  nav.show('bookshelf', 'pop');
  assert.equal(nav.canSwitchSettingsPane(owner), true);
  assert.equal(nav.consumeTemporaryBack((o): boolean => o === owner, (): void => {}), false);
});

// ④ D1-B2: Host rebuild old ArkWeb unmount must not clear live handler or input capture.
test('Batch 3A / D1-B2: ArkWeb Back stack isolates host rebuilds', () => {
  const webStack = new TokenBackStack();
  const calls: string[] = [];
  webStack.set('arkweb-host:1', (): boolean => { calls.push('old-host'); return true; });
  webStack.set('arkweb-host:2', (): boolean => { calls.push('live-host'); return true; });

  // Old host unmounts after new host mounted.
  webStack.set('arkweb-host:1', undefined);
  assert.equal(webStack.consume(), true);
  assert.deepEqual(calls, ['live-host']);

  // Live host unmount clears the stack completely.
  webStack.set('arkweb-host:2', undefined);
  assert.equal(webStack.hasAny(), false);
  assert.equal(webStack.consume(), false);
});

// ⑤ Edge-back 6 exact classification categories + cancel zero mutation + unified synchronous boolean chain.
test('Batch 3A / L1: classifyBackGesturePreview covers all 6 categories accurately', () => {
  const base: BackGesturePreviewContext = {
    targetVisitExists: true,
    libraryCurrent: true,
    blockedByExitOrModal: false,
    targetRequiresReload: false,
    targetReady: true,
    sharedPresentationOverwritten: false,
    liveInstanceMatches: true,
    hasReliableReadonlySnapshot: false,
  };

  // 1. Live instance matches -> interactive preview allowed + commit allowed.
  assert.deepEqual(classifyBackGesturePreview(base), {
    kind: 'liveInstancePreview',
    allowInteractivePreview: true,
    allowCommit: true,
  });

  // 2. Reliable readonly snapshot when live instance not matched.
  assert.deepEqual(classifyBackGesturePreview({
    ...base,
    liveInstanceMatches: false,
    hasReliableReadonlySnapshot: true,
  }), {
    kind: 'readonlySnapshotPreview',
    allowInteractivePreview: true,
    allowCommit: true,
  });

  // 3. Shared presentation overwritten -> backGestureCommitOnly (no interactive preview, commit allowed).
  assert.deepEqual(classifyBackGesturePreview({
    ...base,
    sharedPresentationOverwritten: true,
  }), {
    kind: 'backGestureCommitOnly',
    allowInteractivePreview: false,
    allowCommit: true,
  });

  // 4. Target requires reload and is not ready -> wait, no preview, no commit.
  assert.deepEqual(classifyBackGesturePreview({
    ...base,
    targetRequiresReload: true,
    targetReady: false,
  }), {
    kind: 'awaitTargetReady',
    allowInteractivePreview: false,
    allowCommit: false,
  });

  // 5. Blocked by exit save / modal / local edit -> consume current layer, never penetrate.
  assert.deepEqual(classifyBackGesturePreview({
    ...base,
    blockedByExitOrModal: true,
  }), {
    kind: 'blockedByActiveLayer',
    allowInteractivePreview: false,
    allowCommit: false,
  });

  // 6. Target visit removed or library switched -> reject preview and return.
  assert.deepEqual(classifyBackGesturePreview({
    ...base,
    targetVisitExists: false,
  }), {
    kind: 'targetInvalid',
    allowInteractivePreview: false,
    allowCommit: false,
  });
  assert.deepEqual(classifyBackGesturePreview({
    ...base,
    libraryCurrent: false,
  }), {
    kind: 'targetInvalid',
    allowInteractivePreview: false,
    allowCommit: false,
  });
});

test('Batch 3A / L1: dispatchBack follows fixed synchronous boolean order', () => {
  const nav = new ReaderNavigation();
  const owner = fakeOwner('runtime-order');
  nav.show('settings', 'push');
  const gen = nav.snapshot().generation;
  const order: string[] = [];

  nav.setTemporaryBack('settings', gen, owner, (): boolean => {
    order.push('local-state');
    return false;
  }, 'temp-1');

  const consumed = nav.dispatchBack({
    nativeSurface: (): boolean => { order.push('native'); return false; },
    bookshelfGroup: (): boolean => { order.push('overlay'); return false; },
    temporaryOwner: (): ReaderRuntimeOwner | undefined => owner,
    onTemporaryFailure: (): void => {},
    exitAdmission: (): boolean => { order.push('exit-admission'); return false; },
    destination: (target: ReaderBackTarget): void => { order.push(`destination:${target}`); },
  });

  assert.equal(consumed, true);
  assert.deepEqual(order, ['native', 'overlay', 'local-state', 'exit-admission', 'destination:bookshelf']);
});

test('Batch 3A / X-P2-4: consumeTemporaryBack snapshots candidates so self-removal does not skip outer leases', () => {
  const nav = new ReaderNavigation();
  const owner = fakeOwner('runtime-snapshot');
  nav.show('source', 'push');
  const gen = nav.snapshot().generation;
  const events: string[] = [];

  nav.setTemporaryBack('source', gen, owner, (): boolean => {
    events.push('outer');
    return true;
  }, 'outer-1');

  nav.setTemporaryBack('source', gen, owner, (): boolean => {
    events.push('middle-removed');
    return true;
  }, 'middle-2');

  nav.setTemporaryBack('source', gen, owner, (): boolean => {
    events.push('top-removes-middle');
    // Removing an entry at index < i before returning false must not skip 'outer-1' or go out of bounds.
    nav.setTemporaryBack('source', gen, owner, undefined, 'middle-2');
    return false;
  }, 'top-3');

  const consumed = nav.consumeTemporaryBack((o): boolean => o === owner, (): void => {});
  assert.equal(consumed, true);
  assert.deepEqual(events, ['top-removes-middle', 'outer']);
});

test('Batch 3A / L1: shared-presentation commitOnly never previews, and active reader detail blocks both preview and commit', () => {
  const nav = new ReaderNavigation();
  nav.show('downloads', 'push');
  assert.equal(nav.underlyingVisitSharesPresentation(), false);

  // Nested same-route shared presentation: classify as commitOnly (no interactive preview, commit allowed).
  const sharedDecision = classifyBackGesturePreview({
    targetVisitExists: true,
    libraryCurrent: true,
    blockedByExitOrModal: false,
    targetRequiresReload: false,
    targetReady: true,
    sharedPresentationOverwritten: true,
    liveInstanceMatches: false,
    hasReliableReadonlySnapshot: false,
  });
  assert.equal(sharedDecision.kind, 'backGestureCommitOnly');
  assert.equal(sharedDecision.allowInteractivePreview, false);
  assert.equal(sharedDecision.allowCommit, true);

  // Active reader detail/downloads overlay (blockedByExitOrModal=true) MUST reject both preview and commit-only.
  const overlayBlocked = classifyBackGesturePreview({
    targetVisitExists: true,
    libraryCurrent: true,
    blockedByExitOrModal: true,
    targetRequiresReload: false,
    targetReady: true,
    sharedPresentationOverwritten: true,
    liveInstanceMatches: false,
    hasReliableReadonlySnapshot: false,
  });
  assert.equal(overlayBlocked.kind, 'blockedByActiveLayer');
  assert.equal(overlayBlocked.allowInteractivePreview, false);
  assert.equal(overlayBlocked.allowCommit, false);
});

// [P0-1] Real ReaderNavigation root visitId survives push->push->pop->back and advance().
test('Batch 3A / P0-1: resolvePreviewTargetVisitId uses tracked rootVisitId across push->push->pop and advance', () => {
  const nav = new ReaderNavigation();
  const rootId = nav.rootVisitId();
  assert.ok(rootId > 0);

  nav.show('settings', 'push');
  const settingsVisitId = nav.snapshot().visitId ?? 0;
  nav.show('source', 'push');
  const sourceVisitId = nav.snapshot().visitId ?? 0;
  nav.show('settings', 'pop');
  nav.advance();

  // Single destination above root: MUST resolve to rootId, never a stale fromVisitId (sourceVisitId).
  assert.equal(resolvePreviewTargetVisitId(1, [settingsVisitId], nav.rootVisitId()), rootId);
  assert.notEqual(resolvePreviewTargetVisitId(1, [settingsVisitId], nav.rootVisitId()), sourceVisitId);

  // Two destinations above root: MUST resolve to the underlying destination visitId.
  assert.equal(resolvePreviewTargetVisitId(2, [settingsVisitId, sourceVisitId], nav.rootVisitId()), settingsVisitId);
});

// [P0-2] 6-class preview decision inspects the UNDERLYING/PARENT visit, not the current route.
test('Batch 3A / P0-2: bookshelf -> reading(inactive) -> downloads classifies parent reading as awaitTargetReady', () => {
  const nav = new ReaderNavigation();
  nav.show('reading', 'push');
  nav.show('downloads', 'push');

  const parent = nav.parentVisit();
  assert.equal(parent?.route, 'reading');
  const targetRequiresReload = parent !== undefined &&
    retainedReaderRoute(parent.route, parent.directoryReturnTarget) !== undefined;
  assert.equal(targetRequiresReload, true);

  const sessionActive = false;
  const decision = classifyBackGesturePreview({
    targetVisitExists: parent !== undefined,
    libraryCurrent: true,
    blockedByExitOrModal: false,
    targetRequiresReload,
    targetReady: !targetRequiresReload || sessionActive,
    sharedPresentationOverwritten: nav.underlyingVisitSharesPresentation(),
    liveInstanceMatches: parent !== undefined && (!targetRequiresReload || sessionActive) && !nav.underlyingVisitSharesPresentation(),
    hasReliableReadonlySnapshot: false,
  });
  assert.equal(decision.kind, 'awaitTargetReady');
  assert.equal(decision.allowInteractivePreview, false);
  assert.equal(decision.allowCommit, false);
});

// [P0-3] Real non-adjacent shared presentation D1 -> reading(B) -> D2 triggers underlyingVisitSharesPresentation() === true.
test('Batch 3A / P0-3: D1 -> reading(B) -> D2 detects shared presentation overwrite', () => {
  const nav = new ReaderNavigation();
  nav.show('reading', 'push');
  nav.show('downloads', 'push'); // D1
  assert.equal(nav.underlyingVisitSharesPresentation(), false);

  nav.show('reading', 'push');   // reading(B)
  nav.show('downloads', 'push'); // D2 (non-adjacent duplicate 'downloads')
  assert.equal(nav.underlyingVisitSharesPresentation(), true);
});

// [P1-1] Unregistering temporaryBack after child push / generation advance removes zombie lease.
test('Batch 3A / P1-1: setTemporaryBack(..., undefined) removes lease even after child push and generation advance', () => {
  const nav = new ReaderNavigation();
  const owner = fakeOwner('runtime-zombie');
  nav.show('source', 'push');
  const sourceGen = nav.snapshot().generation;

  nav.setTemporaryBack('source', sourceGen, owner, (): boolean => true, 'zombie-lease', (): boolean => true);
  assert.equal(nav.canSwitchSettingsPane(owner), false);

  // Push child route so current.route !== 'source' and advance generation.
  nav.show('sourceTools', 'push');
  nav.advance();

  // Unregister original 'source' lease MUST succeed despite route & generation change.
  nav.setTemporaryBack('source', sourceGen, owner, undefined, 'zombie-lease');

  // Pop back to 'source': lease MUST be gone (no zombie!).
  nav.show('source', 'pop');
  assert.equal(nav.canSwitchSettingsPane(owner), true);
  assert.equal(nav.consumeTemporaryBack((o): boolean => o === owner, (): void => {}), false);
});

// [P1-2] TokenBackStack.consume() handles re-entrant remove/clear safely without throwing or skipping.
test('Batch 3A / P1-2: TokenBackStack.consume snapshots candidates against re-entrant remove and clear', () => {
  const stack = new TokenBackStack();
  const events: string[] = [];

  stack.set('a', (): boolean => { events.push('a'); return true; });
  stack.set('b', (): boolean => { events.push('b'); return true; });
  stack.set('c', (): boolean => {
    events.push('c');
    stack.remove('b');
    return false;
  });

  assert.equal(stack.consume(), true);
  assert.deepEqual(events, ['c', 'a']);

  // Re-entrant clear inside handler stops safely without invoking stale entries.
  const events2: string[] = [];
  stack.clear();
  stack.set('x', (): boolean => { events2.push('x'); return true; });
  stack.set('y', (): boolean => {
    events2.push('y');
    stack.clear();
    return false;
  });
  assert.equal(stack.consume(), false);
  assert.deepEqual(events2, ['y']);
});

// [P1-4] Empty token rejection + multi-instance isolation in TokenBackStack.
test('Batch 3A / P1-4: empty mount token is rejected and multi-instance tokens stay isolated', () => {
  const stack = new TokenBackStack();
  const calls: string[] = [];

  stack.set('', (): boolean => { calls.push('empty'); return true; });
  assert.equal(stack.hasAny(), false);

  stack.set('arkweb-host:1:1', (): boolean => { calls.push('h1'); return true; });
  stack.set('arkweb-host:1:2', (): boolean => { calls.push('h2'); return true; });
  stack.set('', undefined);
  assert.equal(stack.consume(), true);
  assert.deepEqual(calls, ['h2']);
});

// [P1-5] dispatchBack short-circuit per stage + consumeTemporaryBack exception keeps Back inside page.
test('Batch 3A / L1: dispatchBack short-circuits at first consuming stage and keeps exceptions inside foreground page', () => {
  const nav = new ReaderNavigation();
  const owner = fakeOwner('runtime-exc');
  nav.show('settings', 'push');
  const gen = nav.snapshot().generation;
  const failures: string[] = [];
  let destCalled = false;

  nav.setTemporaryBack('settings', gen, owner, (): boolean => {
    throw new Error('boom');
  }, 'throwing-temp');

  const consumed = nav.dispatchBack({
    nativeSurface: (): boolean => false,
    bookshelfGroup: (): boolean => false,
    temporaryOwner: (): ReaderRuntimeOwner | undefined => owner,
    onTemporaryFailure: (error: Error): void => { failures.push(error.message); },
    destination: (): void => { destCalled = true; },
  });

  assert.equal(consumed, true);
  assert.deepEqual(failures, ['boom']);
  assert.equal(destCalled, false);

  // Native surface short-circuits all lower stages.
  let overlayCalled = false;
  const nativeConsumed = nav.dispatchBack({
    nativeSurface: (): boolean => true,
    bookshelfGroup: (): boolean => { overlayCalled = true; return true; },
    temporaryOwner: (): ReaderRuntimeOwner | undefined => owner,
    onTemporaryFailure: (): void => {},
    destination: (): void => { destCalled = true; },
  });
  assert.equal(nativeConsumed, true);
  assert.equal(overlayCalled, false);
  assert.equal(destCalled, false);
});

// [Final P0] Shared root lane: bookshelf(1) -> search(2) -> detail(3) / source(3) hits search's visitId.
test('Batch 3A / Final P0: rootLaneVisitId resolves search visitId for bookshelf -> search -> detail/source', () => {
  const nav = new ReaderNavigation();
  const bookshelfVisitId = nav.rootVisitId();
  nav.show('search', 'push');
  const searchVisitId = nav.snapshot().visitId ?? 0;
  assert.notEqual(searchVisitId, bookshelfVisitId);

  nav.show('detail', 'push');
  const detailVisitId = nav.snapshot().visitId ?? 0;
  assert.equal(nav.rootLaneVisitId(), searchVisitId);
  assert.equal(resolvePreviewTargetVisitId(1, [detailVisitId], nav.rootLaneVisitId()), searchVisitId);

  nav.show('search', 'pop');
  nav.show('source', 'push');
  const sourceVisitId = nav.snapshot().visitId ?? 0;
  assert.equal(nav.rootLaneVisitId(), searchVisitId);
  assert.equal(resolvePreviewTargetVisitId(1, [sourceVisitId], nav.rootLaneVisitId()), searchVisitId);
});

// [Final P1] Release build detail sheet (moreSheet/coverSheet) blocks edge-back even when debug layout modals are empty.
test('Batch 3A / Final P1: buildBackGesturePreviewContext blocks edge-back when detail has active sheet', () => {
  const nav = new ReaderNavigation();
  nav.show('detail', 'push');
  const context = buildBackGesturePreviewContext({
    route: 'detail',
    parentVisit: nav.parentVisit(),
    detailPresented: false,
    hasDetailBack: true,
    detailPopping: false,
    recoveryInputAllowed: true,
    routeModalPresented: false,
    awaitingBookshelfPreparationExit: false,
    libraryCurrent: true,
    readingSessionActive: false,
    sharedPresentationOverwritten: false,
  });
  assert.equal(context.blockedByExitOrModal, true);
  assert.deepEqual(classifyBackGesturePreview(context), {
    kind: 'blockedByActiveLayer',
    allowInteractivePreview: false,
    allowCommit: false,
  });
});
