import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeasuredReadingLine, ParagraphRange, reverseReadingBatchStart } from
  '../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts';
import { ReadingChapterWindow } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import { ReadingPaginationPrefix, type ReadingPaginationKey } from '../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts';
import { admittedMeasuredPageCapacity, ReaderPhysicalPaginationOwner,
  type ReaderMeasuredPageEndInput } from '../../entry/src/main/ets/features/reading/ui/ReaderPhysicalPaginationOwner.ts';

function measuredLine(index: number, startScalar: number, endScalar: number): MeasuredReadingLine {
  return new MeasuredReadingLine(index, startScalar, endScalar, startScalar, endScalar, 10);
}

function paginationKey(): ReadingPaginationKey {
  return { sourceId: 'local', bookId: 'book', chapterIndex: 5, layoutSignature: 'layout', contentVersion: 'version' };
}

test('an unindexed previous-chapter tail backtracks its own pages before moving across the TOC', () => {
  const owner = new ReaderPhysicalPaginationOwner<number>();
  const window = new ReadingChapterWindow();
  window.configure('local', 'book', [90, 5, 12]);
  const page = { chapterIndex: 5, startScalar: 118, endScalar: 150, window,
    currentKey: paginationKey, chapterKey: () => undefined, lastVisibleScalar: () => 149 };
  assert.equal(owner.unindexedPreviousChapter(page, 0), 5);
  assert.equal(owner.unindexedPreviousChapter({ ...page, startScalar: 20 }, undefined), 5);
  assert.equal(owner.unindexedPreviousChapter({ ...page, startScalar: 0 }, 0), 90);
});

test('reverse shaping batches multiple tail paragraphs and keeps a pending image in the unconsumed suffix', () => {
  const ranges = Array.from({ length: 12 }, (_, index) =>
    new ParagraphRange(String(index), index * 10, (index + 1) * 10, index * 10, (index + 1) * 10));
  const first = reverseReadingBatchStart(ranges, ranges.length - 1);
  assert.equal(first, 4);
  const giant = [...ranges, new ParagraphRange('large', 120, 20000, 120, 20000)];
  assert.equal(reverseReadingBatchStart(giant, 12), 12);
  const batch = ranges.slice(first).reverse();
  const read: string[] = [];
  const owner = new ReaderPhysicalPaginationOwner<ParagraphRange>();
  let imageSettled = false;
  owner.endScalar = 120;
  const host = {
    paragraphStart: (range: ParagraphRange) => range.startScalar,
    knownEnd: () => undefined,
    consumeParagraph: (range: ParagraphRange): 'continue' | 'waiting' | 'page-ready' => {
      read.push(range.id);
      if (range.id === '9' && !imageSettled) return 'waiting';
      if (range.id === '7') return 'page-ready';
      owner.prependFragments([range], range.startScalar, 1, 0);
      return 'continue';
    },
    releaseMeasurement: () => assert.fail('a full page stops within this measured batch'),
    prepareNextBatch: () => assert.fail('a full page does not measure any earlier batch'),
  };
  assert.equal(owner.advanceMeasuredReadingBatch(batch, host), 'waiting');
  imageSettled = true;
  assert.equal(owner.advanceMeasuredReadingBatch(batch, host), 'page-ready');
  assert.deepEqual(read, ['11', '10', '9', '9', '8', '7']);
  assert.deepEqual(owner.fragments.map(range => range.id), ['8', '9', '10', '11']);
  assert.equal(owner.startScalar, 80);
  assert.equal(owner.endScalar, 120);
});

test('a complete page stops before touching the native paragraph at a known end', () => {
  const owner = new ReaderPhysicalPaginationOwner<number>();
  const batch = [0, 10, 20];
  const calls: string[] = [];
  assert.equal(owner.advanceMeasuredReadingBatch(batch, {
    paragraphStart: value => value,
    knownEnd: () => 10,
    consumeParagraph: value => { calls.push('consume:' + value); return 'continue'; },
    releaseMeasurement: () => assert.fail('early stop does not release'),
    prepareNextBatch: () => assert.fail('early stop does not prepare'),
  }), 'page-ready');
  assert.deepEqual(calls, ['consume:0']);
  assert.deepEqual(batch, [0, 10, 20]);
  assert.equal(owner.endScalar, 10);
});

test('a pending paragraph leaves the original suffix and a complete batch releases before preparing another', () => {
  const owner = new ReaderPhysicalPaginationOwner<number>();
  const batch = [0, 10, 20];
  const calls: string[] = [];
  assert.equal(owner.advanceMeasuredReadingBatch(batch, {
    paragraphStart: value => value, knownEnd: () => undefined,
    consumeParagraph: value => {
      calls.push('consume:' + value);
      return value === 10 ? 'waiting' : 'continue';
    },
    releaseMeasurement: () => assert.fail('waiting does not release'),
    prepareNextBatch: () => assert.fail('waiting does not prepare'),
  }), 'waiting');
  assert.deepEqual(batch, [10, 20]);
  assert.equal(owner.advanceMeasuredReadingBatch(batch, {
    paragraphStart: value => value,
    knownEnd: () => undefined,
    consumeParagraph: value => { calls.push('resume:' + value); return 'continue'; },
    releaseMeasurement: () => { assert.deepEqual(batch, [10, 20]); calls.push('release'); },
    prepareNextBatch: () => { assert.deepEqual(batch, []); calls.push('prepare'); return true; },
  }), 'next-batch');
  assert.deepEqual(calls, ['consume:0', 'consume:10', 'resume:10', 'resume:20', 'release', 'prepare']);
});

test('the forward lane admits span-height differences and never transfers a line beyond capacity', () => {
  const owner = new ReaderPhysicalPaginationOwner<number>();
  const lines = [measuredLine(0, 0, 3), measuredLine(1, 3, 6), measuredLine(2, 6, 9)];
  const calls: Array<string> = [];
  assert.equal(owner.admitForwardMeasuredLines(lines, {
    knownEnd: undefined, isParagraphStart: true,
    capacity: () => 23, paragraphSpacing: () => 4,
    spanHeight: (first, last) => { calls.push('measure:' + first + ':' + last); return 10 + last * 12; },
    appendLine: (line, height, paragraphStart, first) => {
      calls.push('append:' + line.lineIndex + ':' + height + ':' + paragraphStart + ':' + first);
      owner.appendFragment(line.lineIndex, line.startScalar, line.endScalar, height, paragraphStart, 4);
    },
  }), 'page-ready');
  assert.deepEqual(calls, ['measure:0:0', 'append:0:10:true:true', 'measure:0:1',
    'append:1:12:false:false', 'measure:0:2']);
  assert.deepEqual(owner.fragments, [0, 1]);
  assert.equal(owner.endScalar, 6);
});

test('the exact end and crossing checks happen before any native line sizing', () => {
  const owner = new ReaderPhysicalPaginationOwner<number>();
  const input = {
    knownEnd: 4, isParagraphStart: false,
    capacity: (): number => assert.fail('known end wins'),
    paragraphSpacing: (): number => assert.fail('known end wins'),
    spanHeight: (): number => assert.fail('known end wins'),
    appendLine: (): void => assert.fail('known end wins'),
  };
  assert.equal(owner.admitForwardMeasuredLines([measuredLine(1, 4, 8)], input), 'page-ready');
  assert.equal(owner.endScalar, 4);
  assert.throws(() => owner.admitForwardMeasuredLines([measuredLine(1, 3, 8)], input),
    /PAGINATION_KNOWN_PAGE_BOUNDARY_CHANGED/);
  assert.throws(() => admittedMeasuredPageCapacity(Number.POSITIVE_INFINITY), /PAGINATION_SURFACE_HEIGHT_INVALID/);
  assert.throws(() => admittedMeasuredPageCapacity(0), /PAGINATION_SURFACE_HEIGHT_INVALID/);
});

test('the reverse lane sizes candidates in native order, preserves chronological lines, and stops on overflow', () => {
  const owner = new ReaderPhysicalPaginationOwner<number>();
  const lines = [measuredLine(4, 12, 15), measuredLine(3, 9, 12), measuredLine(2, 6, 9), measuredLine(1, 3, 6)];
  const calls: string[] = [];
  const result = owner.selectReverseMeasuredLines(lines,
    (first, last) => { calls.push('measure:' + first + ':' + last); return (last - first + 1) * 11; },
    start => { calls.push('capacity:' + start); return 25; }, () => 3);
  assert.equal(result.full, true);
  assert.deepEqual(result.lines.map(line => line.lineIndex), [3, 4]);
  assert.equal(result.height, 22);
  assert.deepEqual(calls, ['measure:4:4', 'capacity:12', 'measure:3:4', 'capacity:9', 'measure:2:4', 'capacity:6']);
});

test('a measured page expands an incomplete tail, admits exact whitespace, and rejects a nonempty gap', () => {
  const owner = new ReaderPhysicalPaginationOwner<number>();
  const base: ReaderMeasuredPageEndInput = {
    residentRange: () => ({ startScalar: 0, endScalar: 8, totalScalars: 16 }),
    isReverse: () => false, knownEnd: () => 10,
    gapText: () => assert.fail('unresident gap is not read'),
    lastMeasurable: () => assert.fail('exact end takes precedence'),
  };
  assert.equal(owner.admitMeasuredPageEnd({ ...base, residentRange: () => assert.fail('empty page') }), 'empty');
  owner.appendFragment(1, 0, 6, 10, true, 0);
  assert.equal(owner.admitMeasuredPageEnd(base), 'expand-after');
  assert.equal(owner.endScalar, 6);
  assert.throws(() => owner.admitMeasuredPageEnd({ ...base, residentRange: () => undefined, gapText: () => 'body' }),
    /PAGINATION_KNOWN_PAGE_BOUNDARY_CHANGED/);
  assert.equal(owner.admitMeasuredPageEnd({ ...base, residentRange: () => undefined, gapText: (start, end) => {
    assert.deepEqual([start, end], [6, 10]);
    return ' \r\n';
  } }), 'ready');
  assert.equal(owner.endScalar, 10);
  assert.equal(owner.admitMeasuredPageEnd({ ...base, knownEnd: () => undefined, lastMeasurable: () => 7 }), 'expand-after');
  assert.equal(owner.admitMeasuredPageEnd({ ...base, isReverse: () => true, knownEnd: () => assert.fail('reverse') }), 'ready');
});

test('canonical remeasurement preserves white-space intervals and exact measured or unresolved anchors', () => {
  const owner = new ReaderPhysicalPaginationOwner<number>();
  const key = paginationKey();
  const prefix = new ReadingPaginationPrefix(key, { requestScalar: 0, startScalar: 2, endScalarExclusive: 6 });
  assert.equal(prefix.admit({ requestScalar: 6, startScalar: 8, endScalarExclusive: 12 }), true);
  const start = (): number => 0;
  owner.draft = prefix;
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, start, 7), { offset: 2, unresolvedAnchor: -1 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, start, 12), { offset: 12, unresolvedAnchor: 12 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest({ ...key, layoutSignature: 'stale' }, start, 8),
    { offset: 0, unresolvedAnchor: 8 });
  owner.index.recordChapter({ key, contentScalarLength: 18, pageStartScalars: [0, 6, 12] });
  owner.draft = undefined;
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, start, 11), { offset: 6, unresolvedAnchor: -1 });
});

test('forward line admission packs fitting first lines down to bodyCapacity to avoid bottom voids', () => {
  const owner = new ReaderPhysicalPaginationOwner<number>();
  owner.appendFragment(0, 0, 5, 20, true, 0);
  const multiLines = [measuredLine(0, 5, 10), measuredLine(1, 10, 15)];
  const calls: string[] = [];
  assert.equal(owner.admitForwardMeasuredLines(multiLines, {
    knownEnd: undefined, isParagraphStart: true,
    capacity: () => 36, paragraphSpacing: () => 4,
    spanHeight: (first, last) => { calls.push(`${first}:${last}`); return (last - first + 1) * 10; },
    appendLine: (line, height, paragraphStart) => owner.appendFragment(line.lineIndex, line.startScalar, line.endScalar, height, paragraphStart, 4),
  }), 'page-ready');
  assert.deepEqual(calls, ['0:0', '0:1']);
  assert.equal(owner.endScalar, 10);
});
