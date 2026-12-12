import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cancelReaderPagePan,
  completeReaderPageGestureSettlement,
  finishReaderPagePan,
  READER_PAGE_GESTURE_BOOKMARK_SLOP,
  READER_PAGE_GESTURE_FLICK_VELOCITY_VP_PER_SEC,
  readerPageDragStartOrigin,
  readerPageDragVisualOffset,
  readerPageGestureCanTap,
  readerPageHorizontalCommitThreshold,
  ReaderPageVelocityTracker,
  startReaderPagePan,
  updateReaderPagePanInPlace,
  type ReaderPageGestureState,
} from '../../entry/src/main/ets/features/reading/ui/ReaderPageGestureState.ts';

function move(state: ReaderPageGestureState, dx: number, dy: number, elapsedMs = 40, vx = 0, vy = 0): ReaderPageGestureState {
  return updateReaderPagePanInPlace(state, dx, dy, vx, state.startLocalX + dx, state.startLocalY + dy, vy,
    state.startEventTimeMs + elapsedMs);
}

test('thumb arcs at 0, 35, 45, 55 degrees and downward 64 degrees claim horizontal turn and commit on flick or distance', () => {
  for (const angle of [0, 35, 45, 55, 64]) {
    for (const horizontalSign of [-1, 1]) {
      for (const verticalSign of (angle > 55 ? [1] : [-1, 1])) {
        const direction = horizontalSign < 0 ? 'next' : 'previous';
        const start = startReaderPagePan(400, 200, 500, 100, 800);
        const dx = horizontalSign * 12;
        const dy = verticalSign * 12 * Math.tan(angle * Math.PI / 180);
        const arc = `${angle} degrees, dx=${dx}, dy=${dy}`;
        assert.strictEqual(move(start, dx, dy), start, arc);
        assert.equal(start.owner, 'horizontalPage', arc);
        assert.equal(start.phase, 'dragging', arc);
        assert.equal(start.direction, direction, arc);
        assert.equal(start.verticalPrevious, false, arc);
        const flickRelease = finishReaderPagePan(start, dx * 2, dy * 2, horizontalSign * 600);
        assert.equal(flickRelease.direction, direction, arc);
        assert.equal(flickRelease.state.settleTarget, 'commit', arc);

        const slowShort = startReaderPagePan(400, 200, 500, 100, 800);
        move(slowShort, dx, dy);
        assert.equal(finishReaderPagePan(slowShort, dx * 2, dy * 2, 0).direction, undefined, arc);
        assert.equal(finishReaderPagePan(slowShort, horizontalSign * 64, dy * 2, 0).direction, direction, arc);
      }
    }
  }
});

test('a slightly downward arc at the horizontal threshold claims the page and avoids bookmark hijack', () => {
  const state = startReaderPagePan(400);
  move(state, -11.9, 16);
  assert.equal(state.owner, 'undecided');
  move(state, -12, 16);
  assert.equal(state.owner, 'horizontalPage');
  assert.equal(finishReaderPagePan(state, -32, 25, -600).direction, 'next');

  for (const firstMove of [[-10, 23.9], [-10, 24], [-10, 25], [-10, -25], [-14, 24]] as const) {
    const arc = startReaderPagePan(400);
    move(arc, firstMove[0], firstMove[1]);
    move(arc, -120, 30);
    assert.equal(arc.owner, 'horizontalPage', `firstMove=${firstMove.join(',')}`);
    const release = finishReaderPagePan(arc, -120, 30, 0);
    assert.equal(release.direction, 'next', `firstMove=${firstMove.join(',')}`);
    assert.equal(release.bookmarkChanged, false);
  }
});

test('bookmark claims at 36 vp in the tightened vertical cone and rejects wide horizontal exits', () => {
  const state = startReaderPagePan(400);
  move(state, 10, 35.9);
  assert.equal(state.owner, 'undecided');
  move(state, 10, 36);
  assert.equal(state.owner, 'bookmark');
  assert.equal(state.bookmarkOffsetY, 0);
  assert.equal(state.bookmarkPreviewChanged, false);

  move(state, 10, 37);
  assert.ok(state.bookmarkOffsetY > 0 && state.bookmarkOffsetY < 2);
  assert.equal(state.bookmarkPreviewChanged, false);

  move(state, 35, 126);
  assert.ok(state.bookmarkOffsetY >= 46);
  assert.equal(state.bookmarkPreviewChanged, true);
  const release = finishReaderPagePan(state, 35, 126);
  assert.equal(release.bookmarkChanged, true);
  assert.equal(release.direction, undefined);
  assert.equal(release.state.settleTarget, 'commit');

  move(state, 90, 126);
  assert.equal(state.owner, 'bookmark');
  assert.equal(state.bookmarkPreviewChanged, false);
  assert.equal(finishReaderPagePan(state, 90, 126).state.settleTarget, 'rollback');
  assert.equal(cancelReaderPagePan(state).settleTarget, 'rollback');

  // Predominantly horizontal exits must never commit bookmark add/delete even after early vertical claim.
  for (const [endX, endY] of [[-150, 115], [-150, 140], [-173, 115]] as const) {
    const diagonalExit = startReaderPagePan(400);
    move(diagonalExit, -10, 36);
    assert.equal(diagonalExit.owner, 'bookmark');
    const exitRelease = finishReaderPagePan(diagonalExit, endX, endY);
    assert.equal(exitRelease.bookmarkChanged, false);
    assert.equal(exitRelease.direction, undefined);
    assert.equal(exitRelease.state.settleTarget, 'rollback');
  }
});

test('cone boundary belongs to the bookmark and terminal samples use the tightened 56 vp threshold', () => {
  const coneY = 20 * 2.2;
  const below = startReaderPagePan(400);
  assert.equal(move(below, -20, coneY - 0.1).owner, 'horizontalPage');
  const on = startReaderPagePan(400);
  assert.equal(move(on, -20, coneY).owner, 'bookmark');

  const terminal = startReaderPagePan(400);
  assert.equal(finishReaderPagePan(terminal, -8, -14, -600).direction, 'next');
  assert.equal(finishReaderPagePan(terminal, 0, READER_PAGE_GESTURE_BOOKMARK_SLOP - 0.1).state.owner, 'undecided');
  const bookmark = finishReaderPagePan(terminal, 0, READER_PAGE_GESTURE_BOOKMARK_SLOP);
  assert.equal(bookmark.state.owner, 'bookmark');
  assert.equal(bookmark.bookmarkChanged, false);
  assert.equal(finishReaderPagePan(terminal, 0, 126).bookmarkChanged, true);
});

test('steep upward swipes leave the page and tap actions idle', () => {
  for (const [dx, dy] of [[0, -35], [-20, -38], [20, -36], [1, -10], [0, -8]]) {
    const state = startReaderPagePan(400);
    move(state, dx, dy);
    assert.equal(state.owner, 'undecided');
    assert.equal(state.verticalPrevious, false);
    assert.equal(readerPageGestureCanTap(state, 40), false);
    const release = finishReaderPagePan(state, dx, dy);
    assert.equal(release.direction, undefined);
    assert.equal(release.bookmarkChanged, false);
  }
});

test('small upward jitter stays eligible for a tap', () => {
  for (const [dx, dy] of [[0, -0.5], [1, -2], [0, -2], [-1, -3]]) {
    const state = startReaderPagePan(400);
    move(state, dx, dy);
    assert.equal(readerPageGestureCanTap(state, 40), true, `dx=${dx}, dy=${dy}`);
  }
});

test('Option A horizontal release combines flick velocity, slow distance threshold, and reverse flick cancel', () => {
  assert.equal(readerPageHorizontalCommitThreshold(400), 64);
  assert.equal(readerPageHorizontalCommitThreshold(240), 48);
  assert.equal(readerPageHorizontalCommitThreshold(50), 12);

  // Fast forward flick commits from >= 8 vp even below stationary distance threshold.
  const flick = startReaderPagePan(400);
  move(flick, -36, -10);
  assert.equal(flick.owner, 'horizontalPage');
  assert.equal(finishReaderPagePan(flick, -8, -80, -READER_PAGE_GESTURE_FLICK_VELOCITY_VP_PER_SEC).direction, 'next');
  assert.equal(finishReaderPagePan(flick, -7.9, -80, -5000).state.settleTarget, 'rollback');

  // Slow drag below min(64, 0.2*width) rolls back (peek & release), at/above commits.
  const slowPeek = startReaderPagePan(400);
  move(slowPeek, -40, 0);
  assert.equal(finishReaderPagePan(slowPeek, -40, 0, 0).direction, undefined);
  assert.equal(finishReaderPagePan(slowPeek, -63.9, 0, 0).direction, undefined);
  assert.equal(finishReaderPagePan(slowPeek, -64, 0, 0).direction, 'next');

  // Fast reverse flick cancels turn even when remaining displacement is > 64 vp.
  const pullBack = startReaderPagePan(400);
  move(pullBack, -100, 0);
  const cancelled = finishReaderPagePan(pullBack, -70, 0, 800);
  assert.equal(cancelled.direction, undefined);
  assert.equal(cancelled.state.settleTarget, 'rollback');

  // Reversing across start also rolls back regardless of speed.
  const reversed = finishReaderPagePan(pullBack, 12, -80, 5000);
  assert.equal(reversed.state.reversed, true);
  assert.equal(reversed.direction, undefined);
  assert.equal(reversed.state.settleTarget, 'rollback');
});

test('claim and commit distances stay in physical vp when stage coordinates are scaled', () => {
  const state = startReaderPagePan(600, 300, 300);
  updateReaderPagePanInPlace(state, -6, 30, 0, 294, 330, 0, 40, -12, 16);
  assert.equal(state.owner, 'horizontalPage');
  assert.equal(finishReaderPagePan(state, -4, 60, -600, 296, 360, 0, 50, -8, 32).direction, 'next');
  assert.equal(finishReaderPagePan(state, -3.95, 60, -600, 296.05, 360, 0, 50, -7.9, 32).direction, undefined);
});

test('long press locks at 500 ms only when selection is allowed', () => {
  const selecting = startReaderPagePan(400, 200, 500, 100, 800);
  assert.equal(move(selecting, 3, 2, 499).owner, 'undecided');
  assert.equal(readerPageGestureCanTap(selecting, 599), true);
  assert.equal(move(selecting, 3, 2, 500).owner, 'longPress');
  assert.equal(readerPageGestureCanTap(selecting, 600), false);
  assert.equal(move(selecting, -40, -22, 550).owner, 'longPress');
  assert.equal(finishReaderPagePan(selecting, -55, -35, -600).direction, undefined);

  const moved = startReaderPagePan(400, 200, 500, 100, 800, true);
  move(moved, 5, 7, 200);
  assert.equal(move(moved, 0, 0, 500).owner, 'undecided');
  assert.equal(move(moved, -12, 0, 550).owner, 'horizontalPage');

  const resting = startReaderPagePan(400, 200, 500, 100, 800, false);
  assert.equal(move(resting, 1, 2, 600).owner, 'undecided');
  assert.equal(readerPageGestureCanTap(resting, 700), false);
  assert.equal(move(resting, -12, -14, 650).owner, 'horizontalPage');
  assert.equal(finishReaderPagePan(resting, -24, -30, -600).direction, 'next');
});

test('velocity tracker preserves pre-lift flick velocity across duplicate final UP and decays on genuine pause', () => {
  const tracker = new ReaderPageVelocityTracker();
  tracker.reset(300, 400, 100);
  tracker.addSample(284, 400, 116);
  tracker.addSample(260, 400, 132);
  assert.ok(tracker.velocityX() < -1200);

  // Hardware TouchType.Up often emits the exact same coordinates within a few ms.
  tracker.addSample(260, 400, 140, true);
  assert.ok(tracker.velocityX() < -1200);

  // A genuine pause >= 80ms before UP decays velocity to 0.
  tracker.addSample(260, 400, 225, true);
  assert.equal(tracker.velocityX(), 0);
});

test('drag visual origin deducts confirmation slop without snapping and settles cleanly back to idle', () => {
  const originNext = readerPageDragStartOrigin('next', -18, 0);
  assert.equal(originNext, -12);
  assert.equal(readerPageDragVisualOffset('next', -18, originNext), -6);
  assert.equal(readerPageDragVisualOffset('next', -6, originNext), 0);
  assert.equal(readerPageDragStartOrigin('next', -18, -45), 0);

  const settling = finishReaderPagePan(move(startReaderPagePan(400), -80, 0), -80, 0, -800).state;
  assert.equal(settling.phase, 'settling');
  assert.equal(completeReaderPageGestureSettlement(settling).phase, 'idle');
});
