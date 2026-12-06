import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LocalReadingBookmark } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import {
  READER_BOOKMARK_MAX_PULL_VP,
  READER_BOOKMARK_RIBBON_HEIGHT,
  READER_BOOKMARK_RIBBON_HIDDEN_Y,
  READER_BOOKMARK_RIBBON_REMOVE_LIFT_VP,
  READER_BOOKMARK_RIBBON_REST_Y,
  READER_BOOKMARK_RIBBON_WIDTH,
  READER_BOOKMARK_TRIGGER_VP,
  readerBookmarkHintAlpha,
  readerBookmarkMatchesChapter,
  readerBookmarkPageStatus,
  readerBookmarkRibbonPull,
  readerBookmarkRibbonRest,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderBookmarkProjection.ts';

test('resting spine bookmark ribbon geometry exposes 28vp when bookmarked and hides cleanly otherwise', () => {
  assert.equal(READER_BOOKMARK_RIBBON_WIDTH, 18);
  assert.equal(READER_BOOKMARK_RIBBON_HEIGHT, 28);
  assert.equal(READER_BOOKMARK_RIBBON_REST_Y, 0);
  assert.equal(READER_BOOKMARK_RIBBON_HIDDEN_Y, -28);
  assert.equal(READER_BOOKMARK_RIBBON_REMOVE_LIFT_VP, 8);

  const active = readerBookmarkRibbonRest(true);
  assert.equal(active.y, 0);
  assert.equal(active.fillHeight, 28);
  assert.equal(active.opacity, 1);
  assert.equal(active.stretchY, 1);

  const inactive = readerBookmarkRibbonRest(false);
  assert.equal(inactive.y, -28);
  assert.equal(inactive.fillHeight, 0);
  assert.equal(inactive.opacity, 0);
  assert.equal(inactive.stretchY, 1);
});

test('unbookmarked pull starts smoothly from 0, aligns emergence and fill at 46vp, and caps over-pull stretch at 1.05', () => {
  const visibleFill = (frame: { y: number; fillHeight: number }): number =>
    frame.fillHeight - Math.max(0, -frame.y);
  const visibleExposed = (frame: { y: number }): number =>
    READER_BOOKMARK_RIBBON_HEIGHT - Math.max(0, -frame.y);

  const early = readerBookmarkRibbonPull(1, false, false);
  assert.ok(early.y > READER_BOOKMARK_RIBBON_HIDDEN_Y);
  assert.ok(visibleFill(early) > 0, `expected smooth visible fill at 1vp, got ${visibleFill(early)}`);
  assert.equal(early.stretchY, 1);

  const half = readerBookmarkRibbonPull(READER_BOOKMARK_TRIGGER_VP / 2, false, false);
  assert.equal(half.y, -14);
  assert.equal(visibleExposed(half), 14);
  assert.equal(visibleFill(half), 7);
  assert.equal(half.stretchY, 1);

  const beforeTrigger = readerBookmarkRibbonPull(36, false, false);
  assert.ok(beforeTrigger.y < 0, 'ribbon must not reach full extension before trigger');
  assert.ok(beforeTrigger.fillHeight < READER_BOOKMARK_RIBBON_HEIGHT);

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

test('bookmarked pull keeps at least 20vp visible at trigger and drains visible fill monotonically', () => {
  const rest = readerBookmarkRibbonPull(0, true, false);
  const mid = readerBookmarkRibbonPull(READER_BOOKMARK_TRIGGER_VP / 2, true, false);
  const trigger = readerBookmarkRibbonPull(READER_BOOKMARK_TRIGGER_VP, true, false);

  const visibleFill = (frame: { y: number; fillHeight: number }): number =>
    frame.fillHeight - Math.max(0, -frame.y);

  assert.equal(READER_BOOKMARK_RIBBON_HEIGHT + trigger.y, 20);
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

test('bookmark paint waits for known rows and checks the exact visible range and body version', () => {
  const chapter = { sourceId: 'source:catalog', bookId: 'book', chapterIndex: 2, bodyVersion: 'body', processingVersion: 'text' };
  const mark = { time: 42, chapterIndex: 2, chapterOffset: 18, chapterTitle: 'Chapter', content: '', positionScope: chapter };
  const onChapter = (candidate: LocalReadingBookmark): boolean => readerBookmarkMatchesChapter(candidate, chapter);

  assert.equal(readerBookmarkPageStatus(undefined, 1, 21, onChapter), 'unknown');
  assert.equal(readerBookmarkPageStatus([mark], 1, 18, onChapter), 'empty');
  assert.equal(readerBookmarkPageStatus([mark], 18, 18, onChapter), 'bookmarked');
  assert.equal(readerBookmarkPageStatus([mark], 18, 21, onChapter), 'bookmarked');
  assert.equal(readerBookmarkPageStatus([{ ...mark, positionScope: { ...chapter, bodyVersion: 'previous' } }], 18, 21, onChapter), 'empty');
});
