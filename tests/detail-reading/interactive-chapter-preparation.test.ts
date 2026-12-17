import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReadingChapterWindow, type ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import { ReadingPaginationPrefix, type ReadingPaginationKey } from '../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts';
import { ReaderPhysicalPaginationOwner, type ReaderAdjacentPageEvidence } from '../../entry/src/main/ets/features/reading/ui/ReaderPhysicalPaginationOwner.ts';

function chapter(chapterIndex: number): ReadingSessionChapter {
  return { sourceId: 'source', bookId: 'book', chapterIndex, chapterTitle: 'chapter', chapterUrl: 'url',
    content: 'body', contentVersion: 'v', extractionVia: 'local', images: [] };
}

function chapterWindow(indexes = [10, 20, 30, 40, 50, 60, 70], current = 40): ReadingChapterWindow {
  const window = new ReadingChapterWindow();
  window.configure('source', 'book', indexes);
  window.setCurrent(chapter(current));
  return window;
}

function key(chapterIndex: number): ReadingPaginationKey {
  return { sourceId: 'source', bookId: 'book', chapterIndex, layoutSignature: 'layout', contentVersion: 'v' };
}

function adjacentEvidence(window: ReadingChapterWindow, chapterIndex: number,
  startScalar: number, endScalar: number, lastVisibleScalar: number): ReaderAdjacentPageEvidence {
  return { window, chapterIndex, startScalar, endScalar, currentKey: () => key(chapterIndex), chapterKey: key,
    lastVisibleScalar: () => lastVisibleScalar };
}

test('page targets use a matching measured prefix first and require an exact physical predecessor at a chapter boundary', () => {
  const physical = new ReaderPhysicalPaginationOwner<never>();
  const window = chapterWindow([10, 20, 30], 20);
  const page = adjacentEvidence(window, 20, 2, 5, 9);
  physical.draft = new ReadingPaginationPrefix(key(20), { requestScalar: 0, startScalar: 2, endScalarExclusive: 6 });
  assert.equal(physical.draft.admit({ requestScalar: 6, startScalar: 7, endScalarExclusive: 10 }), true);
  assert.equal(physical.adjacentTarget('next', { ...page, lastVisibleScalar: () => assert.fail('exact prefix owns target') })?.chapterOffset, 6);
  assert.equal(physical.adjacentTarget('previous', adjacentEvidence(window, 20, 7, 10, 9))?.chapterOffset, 0);
  physical.draft = undefined;
  physical.index.recordChapter({ key: key(10), contentScalarLength: 10, pageStartScalars: [0, 4, 8] });
  physical.index.recordChapter({ key: key(20), contentScalarLength: 10, pageStartScalars: [0, 5] });
  const previous = physical.adjacentTarget('previous', adjacentEvidence(window, 20, 0, 5, 9));
  assert.equal(previous?.chapterIndex, 10);
  assert.equal(previous?.chapterOffset, 8);
  assert.equal(physical.adjacentTarget('previous', adjacentEvidence(window, 20, 0, 6, 9)), undefined);
  assert.equal(physical.adjacentTarget('next', adjacentEvidence(window, 20, 5, 10, 9))?.chapterIndex, 30);
});

test('adjacentTarget returns undefined instead of throwing when previousChapterKey has a stale layoutSignature', () => {
  const physical = new ReaderPhysicalPaginationOwner<never>();
  const window = chapterWindow([10, 20], 20);
  physical.index.recordChapter({ key: key(20), contentScalarLength: 10, pageStartScalars: [0, 5] });
  const staleEvidence: ReaderAdjacentPageEvidence = {
    window,
    chapterIndex: 20,
    startScalar: 0,
    endScalar: 5,
    currentKey: () => key(20),
    chapterKey: (chapterIndex: number) => ({ ...key(chapterIndex), layoutSignature: 'stale-layout' }),
    lastVisibleScalar: () => 9,
  };
  assert.equal(physical.adjacentTarget('previous', staleEvidence), undefined);
});

test('book-edge decisions distinguish exact admitted pages, unmeasured prefixes and the next chapter', () => {
  const physical = new ReaderPhysicalPaginationOwner<never>();
  const window = chapterWindow([10, 20], 10);
  const first = adjacentEvidence(window, 10, 0, 5, 9);
  assert.equal(physical.knownBoundary('previous', first, () => 0), 'start');
  assert.equal(physical.knownBoundary('previous', first, () => undefined), undefined);
  physical.index.recordChapter({ key: key(10), contentScalarLength: 10, pageStartScalars: [0, 5] });
  assert.equal(physical.knownBoundary('previous', first, () => assert.fail('index proves the start')), 'start');
  assert.equal(physical.knownBoundary('next', adjacentEvidence(window, 10, 5, 10, 9), () => undefined), undefined);
  assert.equal(physical.knownBoundary('next', adjacentEvidence(window, 20, 5, 10, 9), () => undefined), 'end');
});
