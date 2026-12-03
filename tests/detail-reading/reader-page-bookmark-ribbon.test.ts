import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READER_BOOKMARK_MAX_PULL_VP,
  READER_BOOKMARK_RIBBON_HEIGHT,
  READER_BOOKMARK_RIBBON_HIDDEN_Y,
  READER_BOOKMARK_RIBBON_REST_Y,
  READER_BOOKMARK_RIBBON_WIDTH,
  READER_BOOKMARK_TRIGGER_VP,
  readerBookmarkHintAlpha,
  readerBookmarkRibbonPull,
  readerBookmarkRibbonRest,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderPageBookmarkModel.ts';

test('resting bookmark ribbon geometry exposes 24vp when bookmarked and hides cleanly otherwise', () => {
  assert.equal(READER_BOOKMARK_RIBBON_WIDTH, 20);
  assert.equal(READER_BOOKMARK_RIBBON_HEIGHT, 40);
  assert.equal(READER_BOOKMARK_RIBBON_REST_Y, -16);
  assert.equal(READER_BOOKMARK_RIBBON_HIDDEN_Y, -40);

  const active = readerBookmarkRibbonRest(true);
  assert.equal(active.y, -16);
  assert.equal(active.fillHeight, 40);
  assert.equal(active.opacity, 1);
  assert.equal(active.stretchY, 1);

  const inactive = readerBookmarkRibbonRest(false);
  assert.equal(inactive.y, -40);
  assert.equal(inactive.fillHeight, 0);
  assert.equal(inactive.opacity, 0);
  assert.equal(inactive.stretchY, 1);
});

test('unbookmarked pull reveals fill from claim offset, reaches full ribbon at trigger, and caps over-pull stretch at 1.05', () => {
  const claim = readerBookmarkRibbonPull(16.2, false, false);
  const claimVisibleTop = Math.max(0, -claim.y);
  const claimVisibleFill = claim.fillHeight - claimVisibleTop;
  assert.ok(claim.y > READER_BOOKMARK_RIBBON_HIDDEN_Y);
  assert.ok(claimVisibleFill > 0, `expected visible fill at claim offset, got ${claimVisibleFill}`);
  assert.equal(claim.stretchY, 1);

  const mid = readerBookmarkRibbonPull(30, false, false);
  const midVisibleTop = Math.max(0, -mid.y);
  assert.ok(mid.fillHeight - midVisibleTop > claimVisibleFill);
  assert.equal(mid.stretchY, 1);

  const trigger = readerBookmarkRibbonPull(READER_BOOKMARK_TRIGGER_VP, false, false);
  assert.equal(trigger.y, 0);
  assert.equal(trigger.fillHeight, READER_BOOKMARK_RIBBON_HEIGHT);
  assert.equal(trigger.opacity, 1);
  assert.equal(trigger.stretchY, 1);

  const maxPull = readerBookmarkRibbonPull(READER_BOOKMARK_MAX_PULL_VP, false, false);
  assert.equal(maxPull.y, 0);
  assert.equal(maxPull.fillHeight, READER_BOOKMARK_RIBBON_HEIGHT);
  assert.ok(maxPull.stretchY > 1);
  assert.ok(maxPull.stretchY <= 1.05);
});

test('bookmarked pull keeps at least 18vp visible at trigger and drains visible fill monotonically', () => {
  const rest = readerBookmarkRibbonPull(0, true, false);
  const mid = readerBookmarkRibbonPull(READER_BOOKMARK_TRIGGER_VP / 2, true, false);
  const trigger = readerBookmarkRibbonPull(READER_BOOKMARK_TRIGGER_VP, true, false);

  const visibleFill = (frame: { y: number; fillHeight: number }): number =>
    frame.fillHeight - Math.max(0, -frame.y);

  assert.ok(READER_BOOKMARK_RIBBON_HEIGHT + trigger.y >= 18);
  assert.ok(visibleFill(rest) > visibleFill(mid));
  assert.ok(visibleFill(mid) > visibleFill(trigger));
  assert.equal(visibleFill(trigger), 0);
  assert.equal(trigger.stretchY, 1);
});

test('reduceMotion keeps ribbon anchored at restY without stretch and hint alpha ramps to 0.92', () => {
  const reducedAdd = readerBookmarkRibbonPull(READER_BOOKMARK_MAX_PULL_VP, false, true);
  assert.equal(reducedAdd.y, READER_BOOKMARK_RIBBON_REST_Y);
  assert.equal(reducedAdd.fillHeight, 0);
  assert.equal(reducedAdd.stretchY, 1);

  const reducedRemove = readerBookmarkRibbonPull(READER_BOOKMARK_MAX_PULL_VP, true, true);
  assert.equal(reducedRemove.y, READER_BOOKMARK_RIBBON_REST_Y);
  assert.equal(reducedRemove.fillHeight, READER_BOOKMARK_RIBBON_HEIGHT);
  assert.equal(reducedRemove.stretchY, 1);

  assert.equal(readerBookmarkHintAlpha(0), 0);
  assert.equal(readerBookmarkHintAlpha(10), 0);
  assert.ok(readerBookmarkHintAlpha(22) > 0 && readerBookmarkHintAlpha(22) < 0.92);
  assert.equal(readerBookmarkHintAlpha(READER_BOOKMARK_TRIGGER_VP), 0.92);
});
